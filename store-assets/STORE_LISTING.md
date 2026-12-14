# Microsoft Partner Center — store listing

Ready-to-paste fields for **Rewuu Feedback Forms** (Microsoft Edge Add-ons). All wording follows the public wording contract: company **Rewuu**, product **Rewuu Feedback Forms**, category **AI customer feedback software**.

## Title

Rewuu Feedback Forms

## Short description

Create and share Rewuu feedback forms, and read your latest customer conversations, from your browser.

## Full description

Rewuu Feedback Forms keeps the everyday parts of Rewuu one click away from your browser toolbar.

Connect your Rewuu account with an API key, then:

- See every feedback form in your workspace, newest first, with its status.
- Copy a form's public link in one click.
- Create a new feedback form from the popup; Rewuu publishes it straight away and the link is ready to share.
- Create an extra share link for an active form.
- Read your latest customer conversations, filter them by form, and jump to the full conversation in Rewuu.

Your API key is stored only in this browser and is sent only to https://rewuu.com. The extension has no tracking, no advertising, no remote code, and no background service worker.

Use a read-only key to read forms and conversations, or a full-access key to create forms and links. You can make and remove keys at any time in Rewuu under Settings → Integrations → API keys.

## Publisher website

https://rewuu.com

## Privacy policy

https://rewuu.com/privacy

## Support

https://rewuu.com/docs

## Category

AI customer feedback software

## Permission justifications

Requested manifest entries:

```json
"permissions": ["storage"],
"host_permissions": ["https://rewuu.com/*"]
```

**`storage`** — stores the Rewuu API key and the connected workspace name locally in the browser, so the user does not need to paste the key each time the popup opens. The data stays in `chrome.storage.local`, is never synced, and is sent only to rewuu.com when the user makes a request.

**`host_permissions: ["https://rewuu.com/*"]`** — lets the popup call Rewuu's REST API at `https://rewuu.com/api/rest/v1` to validate the API key, list and create feedback forms, create share links, and read customer conversations. No other host is contacted.

No other permissions are requested: no `tabs`, no `<all_urls>`, no content scripts, no background worker, and no remotely hosted code.

## Certification testing notes

The extension connects to the reviewer's own Rewuu workspace; no pre-made test credentials are bundled.

1. Create a Rewuu account at https://rewuu.com and open **Settings → Integrations → API keys**, or use an existing workspace.
2. Choose **New key** and create a **Full access** key (needed to test form and link creation). Copy the `rwu_…` key when it appears.
3. Open the extension from the Edge toolbar, paste the key, and choose **Connect**. The workspace name appears in the header.
4. **Forms tab:** existing forms load with name, purpose, status, and created date. **Copy link** copies the form's public link. **New form** creates a form from a name and purpose and adds it to the top of the list with a copyable link. **New link** creates an extra share link for an active form and shows it inline with a **Copy** button.
5. **Conversations tab:** recent conversations load. Use the **Form** select to filter them. **Open in Rewuu** opens the conversation in the Rewuu dashboard.
6. Open **Settings** (top-right icon) to see the workspace, the scopes the key carries, a link to Rewuu's API keys page, and **Disconnect**. Disconnect removes the stored key and returns to the connect screen.
7. To test a read-only key: create a **Read only** key and repeat steps 3–5. Reading forms and conversations works; **New form** and **New link** show Rewuu's message that the key lacks write access, with a hint to use a full-access key.

Empty states are shown when the workspace has no forms or no conversations yet. A workspace with at least one published form and one finished conversation is needed to see populated lists. The extension requests only `storage` and host access to `https://rewuu.com/*`; it makes no network calls to any other host.
