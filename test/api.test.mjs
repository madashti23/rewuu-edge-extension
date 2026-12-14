import test from 'node:test';
import assert from 'node:assert/strict';

import {
  RewuuApi,
  RewuuApiError,
  DEFAULT_BASE_URL,
  REWUU_DASHBOARD_URL,
  normalizeApiKey,
  normalizeBaseUrl,
  isUuid,
  safeRewuuUrl,
  formStatusLabel,
  conversationTitle,
  latestCustomerMessage,
  errorMessage,
  scopeLabels,
} from '../src/api.js';

const KEY = 'rwu_test_0123456789abcdef0123456789abcdef0123';
const BASE = 'https://rewuu.com/api/rest/v1';

function jsonResponse(status, body) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  };
}

function textResponse(status, text) {
  return { ok: status >= 200 && status < 300, status, text: async () => text };
}

/** A fetch stand-in that records every call's URL, method, headers and JSON body. */
function mockFetch(responder) {
  const calls = [];
  const fetch = async (url, init) => {
    const call = {
      url,
      method: init.method,
      headers: { ...init.headers },
      rawBody: init.body,
      body: init.body === undefined ? undefined : JSON.parse(init.body),
    };
    calls.push(call);
    return responder(call, calls.length);
  };
  return { calls, fetch };
}

function apiWith(responder, apiKey = KEY) {
  const mock = mockFetch(responder);
  const api = new RewuuApi(apiKey, { fetch: mock.fetch });
  return { api, ...mock };
}

/* ---------- GET /me ---------- */

test('me sends GET /me with the bearer token and Accept header', async () => {
  const payload = { business: { id: 'biz-1', name: 'Café Rewuu' }, scopes: ['forms:read', 'conversations:read'] };
  const { api, calls } = apiWith(() => jsonResponse(200, payload));

  const result = await api.me();

  assert.deepEqual(result, payload);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/me`);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].headers.Accept, 'application/json');
  assert.equal(calls[0].body, undefined);
});

test('the key is trimmed before it is sent', async () => {
  const { api, calls } = apiWith(() => jsonResponse(200, { business: null, scopes: [] }), `  ${KEY}  `);
  await api.me();
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.equal(normalizeApiKey(`  ${KEY} `), KEY);
  assert.equal(normalizeApiKey(undefined), '');
  assert.equal(normalizeApiKey(42), '');
});

test('a missing key is refused before any network call', async () => {
  const { api, calls } = apiWith(() => jsonResponse(200, {}), '   ');
  await assert.rejects(() => api.me(), (error) => {
    assert.ok(error instanceof RewuuApiError);
    assert.equal(error.code, 'missing_key');
    assert.equal(error.status, 0);
    return true;
  });
  assert.equal(calls.length, 0);
});

/* ---------- forms ---------- */

test('listForms reads page 1 with the default limit and follows a cursor', async () => {
  const forms = [
    {
      id: 'form-1',
      name: 'Café visits',
      purpose: 'How guests found their visit',
      link: 'https://rewuu.com/f/abc12345',
      status: 'active',
      created_at: '2026-12-01T10:00:00.000Z',
    },
  ];
  const { api, calls } = apiWith((call, count) => {
    if (count === 1) return jsonResponse(200, { data: forms, next_cursor: 'cur+/=' });
    return jsonResponse(200, { data: [], next_cursor: null });
  });

  const page = await api.listForms();
  assert.deepEqual(page, { data: forms, next_cursor: 'cur+/=' });
  assert.equal(calls[0].url, `${BASE}/forms?limit=100`);
  assert.equal(calls[0].method, 'GET');

  const second = await api.listForms({ cursor: 'cur+/=' });
  assert.deepEqual(second, { data: [], next_cursor: null });
  const url = new URL(calls[1].url);
  assert.equal(url.pathname, '/api/rest/v1/forms');
  assert.equal(url.searchParams.get('cursor'), 'cur+/=');
  assert.equal(url.searchParams.get('limit'), '100');
});

test('listForms returns empty data for an empty page or a malformed body', async () => {
  const { api } = apiWith(() => jsonResponse(200, { data: [] }));
  assert.deepEqual(await api.listForms(), { data: [], next_cursor: null });

  const second = apiWith(() => jsonResponse(200, { data: null }));
  assert.deepEqual(await second.api.listForms({ limit: 10 }), { data: [], next_cursor: null });
});

test('getForm encodes the form id in the path', async () => {
  const { api, calls } = apiWith(() => jsonResponse(200, { id: 'form/1', name: 'One' }));
  const form = await api.getForm('form/1');
  assert.equal(form.name, 'One');
  assert.equal(calls[0].url, `${BASE}/forms/form%2F1`);
});

test('createForm posts only name and purpose as JSON with an Idempotency-Key', async () => {
  const created = {
    id: 'form-2',
    name: 'Café visits',
    purpose: 'How guests found their visit',
    link: 'https://rewuu.com/f/abc12345',
    status: 'active',
  };
  const { api, calls } = apiWith(() => jsonResponse(201, created));
  const idempotencyKey = '3f1b7c2e-6a4d-4c1f-9b2e-5d8a7c6b4e10';

  const result = await api.createForm(
    { name: '  Café visits  ', purpose: '  How guests found their visit  ', extra: 'ignored' },
    { idempotencyKey },
  );

  assert.deepEqual(result, created);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, `${BASE}/forms`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  assert.equal(calls[0].headers['Idempotency-Key'], idempotencyKey);
  assert.deepEqual(calls[0].body, {
    name: 'Café visits',
    purpose: 'How guests found their visit',
  });
});

test('createForm generates a UUID Idempotency-Key when none is supplied', async () => {
  const { api, calls } = apiWith(() => jsonResponse(201, { id: 'form-3' }));
  await api.createForm({ name: 'One', purpose: 'Two' });
  assert.ok(isUuid(calls[0].headers['Idempotency-Key']));
  assert.equal(calls[0].headers['Idempotency-Key'].length, 36);
});

/* ---------- conversations ---------- */

test('listConversations sends form_id, limit and cursor, and omits an empty form filter', async () => {
  const conversations = [
    {
      id: 'conv-1',
      product: 'feedback',
      response_id: 'resp-1',
      form: { id: 'form-1', name: 'Café visits' },
      status: 'finished',
      submitted_at: '2026-12-10T09:00:00.000Z',
      customer: { name: 'Sam' },
      messages: [{ from: 'customer', text: 'Lovely morning.' }],
      url: 'https://rewuu.com/dashboard/private-feedback/resp-1',
    },
  ];
  const { api, calls } = apiWith(() => jsonResponse(200, { data: conversations, next_cursor: null }));

  const page = await api.listConversations({ formId: 'form-1', limit: 25, cursor: 'next', since: '2026-12-01T00:00:00Z' });
  assert.deepEqual(page, { data: conversations, next_cursor: null });
  const url = new URL(calls[0].url);
  assert.equal(url.pathname, '/api/rest/v1/conversations');
  assert.equal(url.searchParams.get('form_id'), 'form-1');
  assert.equal(url.searchParams.get('limit'), '25');
  assert.equal(url.searchParams.get('cursor'), 'next');
  assert.equal(url.searchParams.get('since'), '2026-12-01T00:00:00Z');

  await api.listConversations({ formId: '', limit: 20 });
  const second = new URL(calls[1].url);
  assert.equal(second.searchParams.has('form_id'), false);
  assert.equal(second.searchParams.get('limit'), '20');
});

test('listConversations returns an empty page when there are no conversations', async () => {
  const { api } = apiWith(() => jsonResponse(200, { data: [], next_cursor: null }));
  assert.deepEqual(await api.listConversations(), { data: [], next_cursor: null });
});

test('getConversation reads one conversation by id', async () => {
  const { api, calls } = apiWith(() => jsonResponse(200, { id: 'conv-1' }));
  const result = await api.getConversation('conv-1');
  assert.equal(result.id, 'conv-1');
  assert.equal(calls[0].url, `${BASE}/conversations/conv-1`);
  assert.equal(calls[0].method, 'GET');
});

/* ---------- share links (POST /events/bulk) ---------- */

test('createShareLink posts one general link request with UUIDs', async () => {
  const response = {
    batch_id: '6f1b7c2e-6a4d-4c1f-9b2e-5d8a7c6b4e10',
    results: [{ id: 'entry-1', status: 'general', link: 'https://rewuu.com/f/abc12345' }],
  };
  const { api, calls } = apiWith(() => jsonResponse(200, response));

  const result = await api.createShareLink({
    formId: 'form-1',
    batchId: '6f1b7c2e-6a4d-4c1f-9b2e-5d8a7c6b4e10',
    entryId: 'entry-1',
  });

  assert.deepEqual(result, response);
  assert.equal(calls[0].url, `${BASE}/events/bulk`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['Content-Type'], 'application/json');
  assert.equal(calls[0].headers.Authorization, `Bearer ${KEY}`);
  assert.deepEqual(calls[0].body, {
    form_id: 'form-1',
    batch_id: '6f1b7c2e-6a4d-4c1f-9b2e-5d8a7c6b4e10',
    kind: 'general',
    entries: [{ id: 'entry-1' }],
  });
});

test('createShareLink generates its own UUIDs when none are supplied', async () => {
  const { api, calls } = apiWith(() => jsonResponse(200, { batch_id: 'b', results: [] }));
  await api.createShareLink({ formId: 'form-1' });
  const body = calls[0].body;
  assert.ok(isUuid(body.batch_id));
  assert.equal(body.entries.length, 1);
  assert.ok(isUuid(body.entries[0].id));
  assert.equal(body.kind, 'general');
});

test('getShareBatch reads a link batch by id', async () => {
  const { api, calls } = apiWith(() => jsonResponse(200, { batch_id: 'batch-1', results: [] }));
  const result = await api.getShareBatch('batch-1');
  assert.equal(result.batch_id, 'batch-1');
  assert.equal(calls[0].url, `${BASE}/events/bulk/batch-1`);
  assert.equal(calls[0].method, 'GET');
});

/* ---------- errors ---------- */

test('a 401 keeps Rewuu’s error code and message, and the HTTP status', async () => {
  const { api } = apiWith(() => jsonResponse(401, { error: { code: 'unauthorized', message: 'The API key is not valid.' } }));
  await assert.rejects(() => api.me(), (error) => {
    assert.ok(error instanceof RewuuApiError);
    assert.equal(error.message, 'The API key is not valid.');
    assert.equal(error.code, 'unauthorized');
    assert.equal(error.status, 401);
    return true;
  });
});

test('a 403 keeps Rewuu’s explanation of what the key cannot do', async () => {
  const { api } = apiWith(() =>
    jsonResponse(403, { error: { code: 'forbidden', message: 'This API key cannot do that (needs forms:write).' } }),
  );
  await assert.rejects(() => api.createForm({ name: 'One', purpose: 'Two' }), (error) => {
    assert.equal(error.status, 403);
    assert.equal(error.code, 'forbidden');
    assert.match(error.message, /needs forms:write/);
    return true;
  });
});

test('a 403 from events:write is surfaced verbatim', async () => {
  const { api } = apiWith(() =>
    jsonResponse(403, { error: { code: 'forbidden', message: 'This API key cannot do that (needs events:write).' } }),
  );
  await assert.rejects(() => api.createShareLink({ formId: 'form-1' }), /needs events:write/);
});

test('a 429 keeps the rate-limit message and status', async () => {
  const { api } = apiWith(() =>
    jsonResponse(429, { error: { code: 'rate_limited', message: 'Too many requests. Try again shortly.' } }),
  );
  await assert.rejects(() => api.listForms(), (error) => {
    assert.equal(error.status, 429);
    assert.equal(error.code, 'rate_limited');
    assert.equal(error.message, 'Too many requests. Try again shortly.');
    return true;
  });
});

test('a non-JSON refusal falls back to a readable message for the status', async () => {
  const { api } = apiWith(() => textResponse(502, '<html>Bad gateway</html>'));
  await assert.rejects(() => api.me(), (error) => {
    assert.ok(error instanceof RewuuApiError);
    assert.equal(error.status, 502);
    assert.equal(error.code, 'http_error');
    assert.equal(error.message, 'Rewuu answered HTTP 502.');
    return true;
  });

  const second = apiWith(() => textResponse(500, 'not json'));
  await assert.rejects(() => second.api.me(), /Something went wrong in Rewuu/);
});

test('an error body with no message uses the status fallback', async () => {
  const { api } = apiWith(() => jsonResponse(400, { error: { code: 'invalid_request' } }));
  await assert.rejects(() => api.me(), (error) => {
    assert.equal(error.message, 'Rewuu refused the request.');
    assert.equal(error.code, 'invalid_request');
    return true;
  });
});

test('a network failure becomes a friendly RewuuApiError', async () => {
  const api = new RewuuApi(KEY, {
    fetch: async () => {
      throw new TypeError('Failed to fetch');
    },
  });
  await assert.rejects(() => api.me(), (error) => {
    assert.ok(error instanceof RewuuApiError);
    assert.equal(error.code, 'network_error');
    assert.equal(error.status, 0);
    assert.equal(error.message, 'Could not reach Rewuu. Check your connection and try again.');
    return true;
  });
});

test('an aborted request is passed through unchanged', async () => {
  const abort = new DOMException('The operation was aborted.', 'AbortError');
  const api = new RewuuApi(KEY, {
    fetch: async () => {
      throw abort;
    },
  });
  await assert.rejects(() => api.me(), (error) => error === abort);
});

test('an empty successful response resolves to an empty object', async () => {
  const { api } = apiWith(() => textResponse(204, ''));
  assert.deepEqual(await api.me(), {});
});

/* ---------- base URL ---------- */

test('the default base URL is Rewuu’s REST API, without a trailing slash', () => {
  assert.equal(DEFAULT_BASE_URL, 'https://rewuu.com/api/rest/v1');
  assert.equal(normalizeBaseUrl('https://rewuu.com/api/rest/v1/'), 'https://rewuu.com/api/rest/v1');
  assert.equal(normalizeBaseUrl('  '), DEFAULT_BASE_URL);
  assert.equal(normalizeBaseUrl(undefined), DEFAULT_BASE_URL);
});

test('a custom base URL is joined without a double slash', async () => {
  const mock = mockFetch(() => jsonResponse(200, {}));
  const api = new RewuuApi(KEY, { baseUrl: 'https://rewuu.com/api/rest/v1/', fetch: mock.fetch });
  await api.me();
  assert.equal(mock.calls[0].url, 'https://rewuu.com/api/rest/v1/me');
});

/* ---------- pure helpers ---------- */

test('safeRewuuUrl accepts only https://rewuu.com links', () => {
  assert.equal(safeRewuuUrl('https://rewuu.com/f/abc12345'), 'https://rewuu.com/f/abc12345');
  assert.equal(safeRewuuUrl('https://rewuu.com/dashboard/private-feedback/resp-1'), 'https://rewuu.com/dashboard/private-feedback/resp-1');
  assert.equal(safeRewuuUrl('http://rewuu.com/f/abc'), null);
  assert.equal(safeRewuuUrl('https://rewuu.com.evil.example/f/abc'), null);
  assert.equal(safeRewuuUrl('https://evil.example/?next=https://rewuu.com'), null);
  assert.equal(safeRewuuUrl('https://rewuu.com@evil.example/'), null);
  assert.equal(safeRewuuUrl('https://name@rewuu.com/f/abc'), null);
  assert.equal(safeRewuuUrl('javascript:alert(1)'), null);
  assert.equal(safeRewuuUrl(''), null);
  assert.equal(safeRewuuUrl(null), null);
  assert.equal(safeRewuuUrl('not a url'), null);
  assert.equal(REWUU_DASHBOARD_URL, 'https://rewuu.com/dashboard/private-feedback');
});

test('formStatusLabel names every form state and falls back safely', () => {
  assert.equal(formStatusLabel('active'), 'Active');
  assert.equal(formStatusLabel('paused'), 'Paused');
  assert.equal(formStatusLabel('scheduled'), 'Scheduled');
  assert.equal(formStatusLabel('expired'), 'Expired');
  assert.equal(formStatusLabel('archived'), 'Archived');
  assert.equal(formStatusLabel('something-new'), 'Unavailable');
  assert.equal(formStatusLabel(undefined), 'Unavailable');
});

test('conversationTitle prefers a customer name, then email, then phone, then Anonymous', () => {
  assert.equal(conversationTitle({ customer: { name: 'Sam', email: 'sam@example.com' } }), 'Sam');
  assert.equal(conversationTitle({ customer: { name: '  ', email: 'sam@example.com' } }), 'sam@example.com');
  assert.equal(conversationTitle({ customer: { phone: '+15550100' } }), '+15550100');
  assert.equal(conversationTitle({ customer: {} }), 'Anonymous customer');
  assert.equal(conversationTitle({ customer: null }), 'Anonymous customer');
  assert.equal(conversationTitle({}), 'Anonymous customer');
});

test('latestCustomerMessage picks the last customer message and ignores Rewuu’s turns', () => {
  const conversation = {
    messages: [
      { from: 'rewuu', text: 'How was your visit?' },
      { from: 'customer', text: 'Lovely, thank you.' },
      { from: 'rewuu', text: 'Anything else?' },
      { from: 'customer', text: '  The coffee was great.  ' },
      { from: 'rewuu', text: 'Thanks!' },
    ],
  };
  assert.equal(latestCustomerMessage(conversation), 'The coffee was great.');
  assert.equal(latestCustomerMessage({ messages: [{ from: 'rewuu', text: 'Hello' }] }), '');
  assert.equal(latestCustomerMessage({}), '');
  assert.equal(latestCustomerMessage(null), '');
});

test('errorMessage turns errors into display text', () => {
  assert.equal(errorMessage(new RewuuApiError('Nope', { status: 401 })), 'Nope');
  assert.equal(errorMessage(new Error('Offline')), 'Offline');
  assert.equal(errorMessage('unexpected'), 'Something went wrong. Try again.');
});

test('scopeLabels translates known scopes and keeps unknown ones', () => {
  assert.deepEqual(scopeLabels(['forms:read', 'forms:write', 'conversations:read', 'events:write']), [
    'Read forms',
    'Create forms',
    'Read conversations',
    'Create links',
  ]);
  assert.deepEqual(scopeLabels(['future:scope']), ['future:scope']);
  assert.deepEqual(scopeLabels(null), []);
});
