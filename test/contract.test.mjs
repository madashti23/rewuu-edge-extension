import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const STORE = path.join(ROOT, 'store-assets');

async function readText(file) {
  return readFile(file, 'utf8');
}

/** PNG width and height, read from the IHDR chunk. */
async function pngSize(file) {
  const bytes = await readFile(file);
  const signature = bytes.subarray(0, 8).toString('hex');
  assert.equal(signature, '89504e470d0a1a0a', `${file} is not a PNG`);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

async function listFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full)));
    else files.push(full);
  }
  return files;
}

/* ---------- manifest: Microsoft Edge Add-ons Manifest V3 ---------- */

test('manifest.json is valid JSON with the required Manifest V3 fields', async () => {
  const manifest = JSON.parse(await readText(path.join(SRC, 'manifest.json')));

  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'Rewuu Feedback Forms');
  assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
  assert.equal(manifest.version, '1.0.0');
  assert.equal(typeof manifest.description, 'string');
  assert.ok(manifest.description.length > 0 && manifest.description.length <= 132, 'description must fit the store short-description limit');
  assert.equal(typeof manifest.action?.default_popup, 'string');
  assert.equal(manifest.action.default_title, 'Rewuu Feedback Forms');
});

test('permissions are minimal: storage only, and host access only to rewuu.com', async () => {
  const manifest = JSON.parse(await readText(path.join(SRC, 'manifest.json')));

  assert.deepEqual(manifest.permissions, ['storage']);
  assert.deepEqual(manifest.host_permissions, ['https://rewuu.com/*']);
  assert.equal(manifest.optional_permissions, undefined);
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.equal(manifest.tabs, undefined, 'the tabs permission must not be requested');
  assert.equal(manifest.cookies, undefined);
  assert.equal(manifest.webRequest, undefined);
  assert.equal(manifest.history, undefined);
  assert.equal(manifest.bookmarks, undefined);
  assert.equal(manifest.downloads, undefined);
  assert.equal(manifest.clipboardWrite, undefined);
  assert.equal(manifest.management, undefined);
});

test('no background worker, content scripts, or remotely hosted code are declared', async () => {
  const manifest = JSON.parse(await readText(path.join(SRC, 'manifest.json')));

  assert.equal(manifest.background, undefined);
  assert.equal(manifest.service_worker, undefined);
  assert.equal(manifest.content_scripts, undefined);
  assert.equal(manifest.sandbox, undefined);
  assert.equal(manifest.externally_connectable, undefined);
  assert.equal(manifest.update_url, undefined);
  assert.equal(manifest.web_accessible_resources, undefined);

  if (manifest.content_security_policy !== undefined) {
    const policy = manifest.content_security_policy.extension_pages ?? '';
    assert.equal(/https?:\/\//i.test(policy), false, 'extension pages must not load remote scripts');
  }
});

test('action and manifest icons exist for 16, 32, 48 and 128 px and match their sizes', async () => {
  const manifest = JSON.parse(await readText(path.join(SRC, 'manifest.json')));
  const sizes = ['16', '32', '48', '128'];

  for (const size of sizes) {
    assert.ok(manifest.icons?.[size], `manifest icons.${size} is missing`);
    assert.ok(manifest.action?.default_icon?.[size], `action.default_icon.${size} is missing`);
    assert.equal(manifest.icons[size], `icons/icon-${size}.png`);
    assert.equal(manifest.action.default_icon[size], `icons/icon-${size}.png`);

    const file = path.join(SRC, manifest.icons[size]);
    await stat(file);
    assert.deepEqual(await pngSize(file), { width: Number(size), height: Number(size) });
  }
});

test('the store icon is a 300x300 PNG', async () => {
  const file = path.join(STORE, 'icon-300x300.png');
  await stat(file);
  assert.deepEqual(await pngSize(file), { width: 300, height: 300 });
});

/* ---------- popup: local code only ---------- */

test('popup.html loads only local scripts and styles, with no inline script', async () => {
  const html = await readText(path.join(SRC, 'popup.html'));

  const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map((match) => match[0]);
  assert.equal(scripts.length, 1, 'exactly one script tag is expected');
  assert.match(scripts[0], /\bsrc="popup\.js"/);
  assert.match(scripts[0], /\btype="module"/);
  const inlineScripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)];
  assert.equal(inlineScripts.length, 1);
  assert.equal(inlineScripts[0][1].trim(), '', 'the script tag must be empty');

  for (const match of html.matchAll(/\b(?:src|href)="([^"]+)"/gi)) {
    const value = match[1];
    if (value.startsWith('#')) continue;
    if (value.startsWith('https://rewuu.com/')) continue;
    assert.equal(/^[a-z]+:/i.test(value), false, `unexpected remote or non-local resource: ${value}`);
  }

  assert.match(html, /<link rel="stylesheet" href="popup\.css"/);
  assert.match(html, /<img[^>]*src="icons\/icon-48\.png"/);
});

test('popup.js and api.js contain no inline event handlers, eval, or remote code', async () => {
  const files = [path.join(SRC, 'popup.js'), path.join(SRC, 'api.js')];
  for (const file of files) {
    const text = await readText(file);
    assert.equal(/\beval\s*\(/.test(text), false, `${path.basename(file)} must not use eval`);
    assert.equal(/new\s+Function\s*\(/.test(text), false, `${path.basename(file)} must not build functions from strings`);
    assert.equal(/<script/i.test(text), false, `${path.basename(file)} must not inject script tags`);
    assert.equal(/importScripts\s*\(/.test(text), false, `${path.basename(file)} must not import remote scripts`);
  }

  const html = await readText(path.join(SRC, 'popup.html'));
  assert.equal(/\son[a-z]+\s*=/i.test(html), false, 'popup.html must not use inline event handlers');
});

test('src contains only the extension files the package expects', async () => {
  const files = (await listFiles(SRC)).map((file) => path.relative(SRC, file)).sort();
  assert.deepEqual(files, [
    'api.js',
    'icons/icon-128.png',
    'icons/icon-16.png',
    'icons/icon-32.png',
    'icons/icon-48.png',
    'manifest.json',
    'popup.css',
    'popup.html',
    'popup.js',
  ]);
});

/* ---------- public wording contract ---------- */

const BANNED_PATTERNS = [
  { label: 'interview', pattern: /\binterview(?:s|ed|ing|er|ers)?\b/i },
  { label: 'AI survey generator', pattern: /\bai\s+survey\s+generator\b/i },
  { label: 'CSAT', pattern: /\bcsat\b/i },
  { label: 'NPS', pattern: /\bnps\b/i },
  { label: 'ratings', pattern: /\brankings\b|\bratings?\b/i },
  { label: 'feedback analytics', pattern: /\bfeedback\s+analytics\b/i },
  { label: 'analytics', pattern: /\banalytics\b/i },
  { label: 'survey', pattern: /\bsurveys?\b/i },
  { label: 'internal model or prompt details', pattern: /\b(?:llm|large language model|language model|prompt engineering|system prompt)\b/i },
];

const COMPETITORS = [
  'typeform',
  'surveymonkey',
  'google forms',
  'jotform',
  'qualtrics',
  'delighted',
  'asknicely',
  'nicereply',
  'retently',
  'zonka',
  'formsort',
  'formspree',
];

async function publicFiles() {
  const files = [
    ...(await listFiles(SRC)),
    ...(await listFiles(STORE)),
    path.join(ROOT, 'README.md'),
  ];
  return files.filter((file) => /\.(?:js|mjs|json|html|css|md)$/i.test(file));
}

test('no banned wording appears in the extension, store listing, or README', async () => {
  const findings = [];
  for (const file of await publicFiles()) {
    const text = await readText(file);
    for (const { label, pattern } of BANNED_PATTERNS) {
      if (pattern.test(text)) findings.push(`${path.relative(ROOT, file)}: ${label}`);
    }
    for (const name of COMPETITORS) {
      const pattern = new RegExp(`\\b${name.replace(/\s+/g, '\\s+')}\\b`, 'i');
      if (pattern.test(text)) findings.push(`${path.relative(ROOT, file)}: competitor name "${name}"`);
    }
  }
  assert.deepEqual(findings, []);
});

test('public wording uses the agreed company, product and category names', async () => {
  const manifest = JSON.parse(await readText(path.join(SRC, 'manifest.json')));
  assert.equal(manifest.name, 'Rewuu Feedback Forms');

  const listing = await readText(path.join(STORE, 'STORE_LISTING.md'));
  assert.match(listing, /Rewuu Feedback Forms/);
  assert.match(listing, /\bRewuu\b/);
  assert.match(listing, /AI customer feedback software/);
  assert.match(listing, /https:\/\/rewuu\.com/);
  assert.match(listing, /https:\/\/rewuu\.com\/privacy/);
  assert.match(listing, /https:\/\/rewuu\.com\/docs/);
});

test('store listing covers every Partner Center field and permission justification', async () => {
  const listing = await readText(path.join(STORE, 'STORE_LISTING.md'));
  for (const heading of [
    'Title',
    'Short description',
    'Full description',
    'Publisher website',
    'Privacy policy',
    'Support',
    'Category',
    'Permission justifications',
    'Certification testing notes',
  ]) {
    assert.match(listing, new RegExp(`^#{1,4}\\s+.*${heading}`, 'im'), `store listing is missing: ${heading}`);
  }
  assert.match(listing, /"storage"/);
  assert.match(listing, /host_permissions/);
  assert.match(listing, /https:\/\/rewuu\.com\/\*/);
});

test('README documents install, test, package, and the real API endpoints', async () => {
  const readme = await readText(path.join(ROOT, 'README.md'));
  assert.match(readme, /manifest\.json/i);
  assert.match(readme, /node --test/);
  assert.match(readme, /https:\/\/rewuu\.com\/api\/rest\/v1/);
  assert.match(readme, /Authorization: Bearer/);
  assert.match(readme, /GET \/me/);
  assert.match(readme, /GET \/forms/);
  assert.match(readme, /POST \/forms/);
  assert.match(readme, /GET \/conversations/);
  assert.match(readme, /POST \/events\/bulk/);
});
