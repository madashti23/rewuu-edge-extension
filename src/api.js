/**
 * Rewuu REST API client for the Rewuu Feedback Forms extension.
 *
 * Base URL: https://rewuu.com/api/rest/v1
 * Auth:     Authorization: Bearer rwu_…
 * Errors:   { "error": { "code": "...", "message": "..." } }
 *
 * This file has no extension-specific imports so it can be unit tested in Node.
 */

export const DEFAULT_BASE_URL = 'https://rewuu.com/api/rest/v1';
export const REWUU_ORIGIN = 'https://rewuu.com';
export const REWUU_DASHBOARD_URL = 'https://rewuu.com/dashboard/private-feedback';
export const REWUU_API_KEYS_URL = 'https://rewuu.com/dashboard/settings?section=integrations&view=keys';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const STATUS_MESSAGES = {
  400: 'Rewuu refused the request.',
  401: 'The API key is not valid.',
  403: 'This API key cannot do that.',
  404: 'Not found.',
  409: 'Rewuu could not complete that because of a conflict.',
  410: 'That is no longer available.',
  413: 'The request was too large.',
  415: 'Rewuu could only read JSON.',
  429: 'Too many requests. Try again shortly.',
  500: 'Something went wrong in Rewuu. Try again.',
  503: 'Rewuu is unavailable right now. Try again shortly.',
};

/** An error Rewuu (or the network) returned, with its public code and HTTP status when there is one. */
export class RewuuApiError extends Error {
  constructor(message, { code = null, status = 0 } = {}) {
    super(message);
    this.name = 'RewuuApiError';
    this.code = code;
    this.status = status;
  }
}

export function isUuid(value) {
  return typeof value === 'string' && UUID.test(value);
}

/** The key without surrounding space; empty when nothing usable was given. */
export function normalizeApiKey(value) {
  return typeof value === 'string' ? value.trim() : '';
}

/** The base URL without a trailing slash. */
export function normalizeBaseUrl(value) {
  const text = typeof value === 'string' && value.trim() !== '' ? value.trim() : DEFAULT_BASE_URL;
  return text.replace(/\/+$/, '');
}

/** A new random identifier for idempotency keys and link batches. */
export function generateId() {
  return crypto.randomUUID();
}

/** Only an https://rewuu.com address may be opened or copied as a Rewuu link. */
export function safeRewuuUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && url.hostname === 'rewuu.com' && url.username === '' && url.password === '') {
      return url.href;
    }
  } catch {
    // Not a URL.
  }
  return null;
}

/** How a form's status reads to a business owner. */
export function formStatusLabel(status) {
  const labels = {
    active: 'Active',
    paused: 'Paused',
    scheduled: 'Scheduled',
    expired: 'Expired',
    archived: 'Archived',
  };
  return labels[status] ?? 'Unavailable';
}

/** The name to show for who a conversation came from. */
export function conversationTitle(conversation) {
  const customer = conversation?.customer;
  if (customer) {
    if (typeof customer.name === 'string' && customer.name.trim() !== '') return customer.name.trim();
    if (typeof customer.email === 'string' && customer.email.trim() !== '') return customer.email.trim();
    if (typeof customer.phone === 'string' && customer.phone.trim() !== '') return customer.phone.trim();
  }
  return 'Anonymous customer';
}

/** The newest customer message, for a one-line preview. */
export function latestCustomerMessage(conversation) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : [];
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message && message.from === 'customer' && typeof message.text === 'string' && message.text.trim() !== '') {
      return message.text.trim();
    }
  }
  return '';
}

/** The parts of a list response the interface can rely on. */
function pageOf(payload) {
  const data = Array.isArray(payload?.data) ? payload.data : [];
  const nextCursor = typeof payload?.next_cursor === 'string' && payload.next_cursor !== '' ? payload.next_cursor : null;
  return { data, next_cursor: nextCursor };
}

export class RewuuApi {
  constructor(apiKey, options = {}) {
    this.apiKey = normalizeApiKey(apiKey);
    this.baseUrl = normalizeBaseUrl(options.baseUrl);
    this.fetch = options.fetch ?? globalThis.fetch?.bind(globalThis);
  }

  /** One call to Rewuu. Every call carries the key as a bearer token. */
  async request(method, path, { query, body, headers, signal } = {}) {
    if (this.apiKey === '') {
      throw new RewuuApiError('Add a Rewuu API key first.', { code: 'missing_key' });
    }
    if (typeof this.fetch !== 'function') {
      throw new RewuuApiError('This browser cannot reach Rewuu.', { code: 'network_error' });
    }

    const url = new URL(`${this.baseUrl}${path}`);
    if (query) {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
      }
    }

    const requestHeaders = {
      Accept: 'application/json',
      ...(headers ?? {}),
      Authorization: `Bearer ${this.apiKey}`,
    };
    const init = { method, headers: requestHeaders };
    if (signal !== undefined) init.signal = signal;
    if (body !== undefined) {
      requestHeaders['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }

    let response;
    try {
      response = await this.fetch(url.toString(), init);
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      throw new RewuuApiError('Could not reach Rewuu. Check your connection and try again.', {
        code: 'network_error',
      });
    }

    const text = typeof response.text === 'function' ? await response.text() : '';
    let payload = null;
    if (text !== '') {
      try {
        payload = JSON.parse(text);
      } catch {
        payload = null;
      }
    }

    if (!response.ok) {
      const apiError = payload && typeof payload === 'object' ? payload.error : null;
      const message =
        typeof apiError?.message === 'string' && apiError.message.trim() !== ''
          ? apiError.message.trim()
          : STATUS_MESSAGES[response.status] ?? `Rewuu answered HTTP ${response.status}.`;
      const code = typeof apiError?.code === 'string' ? apiError.code : 'http_error';
      throw new RewuuApiError(message, { code, status: response.status });
    }

    return payload ?? {};
  }

  /** The business the key belongs to, and what the key may do. */
  me() {
    return this.request('GET', '/me');
  }

  /** The business's feedback forms, newest first. */
  async listForms({ limit = 100, cursor } = {}) {
    const payload = await this.request('GET', '/forms', { query: { limit, cursor } });
    return pageOf(payload);
  }

  getForm(formId) {
    return this.request('GET', `/forms/${encodeURIComponent(formId)}`);
  }

  /** Make and publish a feedback form; Rewuu returns it with its link. */
  createForm({ name, purpose }, { idempotencyKey = generateId() } = {}) {
    return this.request('POST', '/forms', {
      body: {
        name: String(name ?? '').trim(),
        purpose: String(purpose ?? '').trim(),
      },
      headers: { 'Idempotency-Key': idempotencyKey },
    });
  }

  /** The conversations that reached the business, newest first. */
  async listConversations({ formId, limit = 20, cursor, since } = {}) {
    const payload = await this.request('GET', '/conversations', {
      query: { form_id: formId, limit, cursor, since },
    });
    return pageOf(payload);
  }

  getConversation(conversationId) {
    return this.request('GET', `/conversations/${encodeURIComponent(conversationId)}`);
  }

  /**
   * Ask Rewuu for one share link for a form. Needs a full-access key.
   * The link is returned in `results[0].link`; while `status` is pending, read the batch again.
   */
  createShareLink({ formId, kind = 'general', entryId = generateId(), batchId = generateId() } = {}) {
    return this.request('POST', '/events/bulk', {
      body: {
        form_id: formId,
        batch_id: batchId,
        kind,
        entries: [{ id: entryId }],
      },
    });
  }

  /** Read a link batch made earlier (available for 24 hours). */
  getShareBatch(batchId) {
    return this.request('GET', `/events/bulk/${encodeURIComponent(batchId)}`);
  }
}

/** The message to show for a failed call. */
export function errorMessage(error) {
  if (error instanceof RewuuApiError) return error.message;
  if (error instanceof Error && error.message !== '') return error.message;
  return 'Something went wrong. Try again.';
}

/** A short, human list of what a key may do. */
export function scopeLabels(scopes) {
  const labels = {
    'forms:read': 'Read forms',
    'forms:write': 'Create forms',
    'conversations:read': 'Read conversations',
    'events:write': 'Create links',
    'webhooks:write': 'Manage webhooks',
    'rules:write': 'Manage rules',
  };
  if (!Array.isArray(scopes)) return [];
  return scopes.map((scope) => labels[scope] ?? String(scope));
}
