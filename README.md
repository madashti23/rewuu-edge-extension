# Rewuu Feedback Forms — Microsoft Edge Add-ons extension

A Manifest V3 extension for **Rewuu** that keeps feedback forms and customer conversations one click away from the browser toolbar.

- **Company:** Rewuu
- **Product:** Rewuu Feedback Forms
- **Category:** AI customer feedback software

The extension is zero-dependency, uses no remote code, no background service worker, no content scripts, and requests only the permissions it needs: `storage` and host access to `https://rewuu.com/*`.

## What it does

- **Connect / Settings** — paste a Rewuu API key (`rwu_…`). The key is validated against Rewuu's account endpoint, stored in `chrome.storage.local`, and can be removed with **Disconnect**.
- **Forms tab** — lists the workspace's feedback forms newest first, copies a form's public link in one click, creates a new form (`name` and `purpose`), and creates an extra share link for an active form.
- **Conversations tab** — shows recent customer conversations, filters them by form, and opens the full conversation in Rewuu.

A read-only key can read forms and conversations. Creating forms and share links needs a full-access key.

## API endpoints used

Base URL: `https://rewuu.com/api/rest/v1`
Auth header: `Authorization: Bearer rwu_…`
Error shape: `{ "error": { "code": "...", "message": "..." } }`

| Action | Request | Notes |
| --- | --- | --- |
| Validate the key and read the workspace | `GET /me` | Returns `{ business: { id, name }, scopes }` |
| List forms | `GET /forms?limit=100` | Returns `{ data, next_cursor }`; each form includes `link`, `status`, `purpose`, `created_at` |
| Read one form | `GET /forms/{id}` | Implemented in `api.js` |
| Create a form | `POST /forms` | Body `{ name, purpose }` plus an `Idempotency-Key` UUID; returns the new form with its `link` |
| List conversations | `GET /conversations?limit=25&form_id=…` | Returns `{ data, next_cursor }`; `form_id` is optional |
| Read one conversation | `GET /conversations/{id}` | Implemented in `api.js` |
| Create a share link | `POST /events/bulk` | Body `{ form_id, batch_id, kind: "general", entries: [{ id }] }`; returns `{ batch_id, results: [{ id, status, link }] }` |
| Read a link batch while it is pending | `GET /events/bulk/{batch_id}` | Available for 24 hours |

These paths and shapes come from Rewuu's live REST API source (`server/src/controllers/integrationApiRoutes.ts` and the services behind it), not from guesses. Rewuu answers a refusal in one shape, so the popup shows Rewuu's own message with a readable status fallback.

## Project layout

```
rewuu-edge-extension/
├── src/                         # Everything that ships in the extension package
│   ├── manifest.json
│   ├── popup.html
│   ├── popup.css
│   ├── popup.js
│   ├── api.js                   # REST client (also importable from Node tests)
│   └── icons/
│       ├── icon-16.png
│       ├── icon-32.png
│       ├── icon-48.png
│       └── icon-128.png
├── store-assets/
│   ├── icon-300x300.png
│   └── STORE_LISTING.md         # Ready-to-paste Microsoft Partner Center fields
├── test/
│   ├── api.test.mjs
│   └── contract.test.mjs
├── dist/                        # Packaged zip output
├── package.json
└── README.md
```

## Load it in Microsoft Edge (unpacked, for QA)

1. Open `edge://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select the `src/` folder.
4. Pin **Rewuu Feedback Forms** to the toolbar and open it.
5. Paste a Rewuu API key from **Settings → Integrations → API keys**:
   <https://rewuu.com/dashboard/settings?section=integrations&view=keys>

## Tests

Node 20+ is required (the tests use `node --test`).

```sh
node --test
# or
npm test
```

- `test/api.test.mjs` covers the REST client: auth headers, real endpoint paths, request bodies, idempotency keys, response shapes, empty states, error mapping, network failures, and URL safety.
- `test/contract.test.mjs` covers the Manifest V3 package and the public wording contract: valid manifest JSON, minimal permissions, icon files and dimensions, no remote or inline code, the exact shipped file list, and zero banned terms.

## Package for the store

The zip must have `manifest.json` at its root (the contents of `src/`, not the `src/` folder itself):

```sh
cd src
zip -r ../dist/rewuu-feedback-forms-edge-1.0.0.zip . -x '.*' -x '__MACOSX/*'
cd ..
unzip -l dist/rewuu-feedback-forms-edge-1.0.0.zip
```

The store listing text, permission justifications, and certification testing notes are in [`store-assets/STORE_LISTING.md`](store-assets/STORE_LISTING.md).

## Privacy and permissions

- `storage` — keeps the API key and workspace name in this browser so the key does not need to be pasted again. `chrome.storage.local` is not synced.
- `https://rewuu.com/*` — allows the popup to call Rewuu's REST API. No other host is contacted.
- The extension has no tracking, no advertising, and no remote code. The API key is sent only to `rewuu.com`.

## Brand icon

The icons are rendered from Rewuu's official favicon mark (`client/public/favicon.svg` in the Rewuu repository): a `#08090A` rounded tile with the white `r` and `#8A8F98` dot, matching Rewuu's brand.
