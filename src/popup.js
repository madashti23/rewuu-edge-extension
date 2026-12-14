import {
  RewuuApi,
  RewuuApiError,
  errorMessage,
  normalizeApiKey,
  safeRewuuUrl,
  formStatusLabel,
  conversationTitle,
  latestCustomerMessage,
  scopeLabels,
  REWUU_DASHBOARD_URL,
} from './api.js';

const STORAGE = {
  apiKey: 'rewuuApiKey',
  business: 'rewuuBusiness',
  scopes: 'rewuuScopes',
};

const state = {
  apiKey: '',
  business: null,
  scopes: [],
  forms: null,
  formsError: null,
  formsLoading: false,
  conversations: null,
  conversationsError: null,
  conversationsLoading: false,
  filterFormId: '',
  view: 'connect',
  tab: 'forms',
  sessionExpired: false,
};

const $ = (id) => document.getElementById(id);

/* ---------- small DOM + formatting helpers ---------- */

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function showInlineError(node, message) {
  node.textContent = message;
  node.hidden = false;
}

function hideInlineError(node) {
  node.textContent = '';
  node.hidden = true;
}

function setButtonBusy(button, busy, busyLabel) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = busyLabel || 'Working…';
    button.disabled = true;
  } else {
    if (button.dataset.label) button.textContent = button.dataset.label;
    delete button.dataset.label;
    button.disabled = false;
  }
}

let toastTimer = null;

function toast(message, { error = false } = {}) {
  const node = $('toast');
  node.textContent = message;
  node.classList.toggle('error', error);
  node.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    node.hidden = true;
  }, error ? 4200 : 2400);
}

function formatDate(value) {
  if (typeof value !== 'string' || value === '') return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function truncate(text, max) {
  const value = String(text ?? '');
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ---------- storage ---------- */

function storageGet(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.get(keys, (items) => {
      if (chrome.runtime?.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(items ?? {});
    });
  });
}

function storageSet(items) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.set(items, () => {
      if (chrome.runtime?.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

function storageRemove(keys) {
  return new Promise((resolve, reject) => {
    chrome.storage.local.remove(keys, () => {
      if (chrome.runtime?.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve();
    });
  });
}

/* ---------- API + session ---------- */

function getApi() {
  return new RewuuApi(state.apiKey);
}

function authMessage() {
  return 'That API key was not accepted. Enter a current key to reconnect.';
}

async function clearConnection() {
  try {
    await storageRemove([STORAGE.apiKey, STORAGE.business, STORAGE.scopes]);
  } catch {
    // The in-memory state is still cleared below.
  }
  state.apiKey = '';
  state.business = null;
  state.scopes = [];
  state.forms = null;
  state.formsError = null;
  state.conversations = null;
  state.conversationsError = null;
  state.filterFormId = '';
  state.tab = 'forms';
  resetFormFilter();
  closeNewForm();
  $('apiKeyInput').value = '';
  $('openSettings').hidden = true;
}

/** The key stopped working while the popup was open. */
async function authExpired() {
  if (state.sessionExpired) return;
  state.sessionExpired = true;
  await clearConnection();
  showView('connect');
  showInlineError($('connectError'), authMessage());
  $('apiKeyInput').focus();
}

async function disconnect() {
  await clearConnection();
  showView('connect');
  hideInlineError($('connectError'));
  $('apiKeyInput').focus();
}

function writeErrorText(error) {
  if (error instanceof RewuuApiError && error.status === 403) {
    return `${error.message} Use a full-access key to create forms and links.`;
  }
  return errorMessage(error);
}

async function loadEverything({ refreshAll = true } = {}) {
  if (state.apiKey === '') return;

  try {
    const me = await getApi().me();
    state.business = me.business ?? state.business;
    state.scopes = Array.isArray(me.scopes) ? me.scopes : state.scopes;
    await storageSet({
      [STORAGE.business]: state.business,
      [STORAGE.scopes]: state.scopes,
    });
  } catch (error) {
    if (error instanceof RewuuApiError && error.status === 401) {
      await authExpired();
      return;
    }
    // A network problem shows on each panel's error state below.
  }

  renderWorkspace();
  if (refreshAll) {
    await Promise.all([loadForms(), loadConversations()]);
  }
}

/* ---------- views ---------- */

function showView(name) {
  state.view = name;
  $('connectView').hidden = name !== 'connect';
  $('mainView').hidden = name !== 'main';
  $('settingsView').hidden = name !== 'settings';
  $('openSettings').hidden = name === 'connect';
}

function renderWorkspace() {
  const name = state.business?.name?.trim() || 'Rewuu';
  $('workspaceName').textContent = name;
  $('settingsWorkspace').textContent = name;
}

function renderSettings() {
  renderWorkspace();
  const key = state.apiKey;
  $('settingsKeyHint').textContent = key.length >= 4 ? `Key ending in ${key.slice(-4)}` : 'Key on file';
  const chips = $('settingsScopes');
  chips.replaceChildren();
  const labels = scopeLabels(state.scopes);
  if (labels.length === 0) {
    const chip = el('span', 'chip', 'No scopes reported');
    chips.append(chip);
    return;
  }
  for (const label of labels) chips.append(el('span', 'chip', label));
}

/* ---------- tabs ---------- */

function switchTab(tab) {
  state.tab = tab;
  const formsActive = tab === 'forms';
  $('formsPanel').hidden = !formsActive;
  $('conversationsPanel').hidden = formsActive;
  for (const button of [$('tabForms'), $('tabConversations')]) {
    const active = button.dataset.tab === tab;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
  }
}

/* ---------- forms ---------- */

function updateFormsCount() {
  const count = Array.isArray(state.forms) ? state.forms.length : 0;
  const badge = $('formsCount');
  if (state.forms === null || count === 0) {
    badge.hidden = true;
  } else {
    badge.textContent = String(count);
    badge.hidden = false;
  }
}

function resetFormFilter() {
  const select = $('formFilter');
  select.replaceChildren();
  const all = el('option', '', 'All forms');
  all.value = '';
  select.append(all);
  select.value = '';
}

function populateFormFilter() {
  const select = $('formFilter');
  const current = state.filterFormId;
  select.replaceChildren();
  const all = el('option', '', 'All forms');
  all.value = '';
  select.append(all);
  for (const form of state.forms ?? []) {
    const option = el('option', '', form.name || 'Untitled form');
    option.value = form.id;
    select.append(option);
  }
  select.value = (state.forms ?? []).some((form) => form.id === current) ? current : '';
  if (select.value !== current) state.filterFormId = select.value;
}

function stateBlock(title, body, { error = false, actionLabel, onAction } = {}) {
  const box = el('div', `state${error ? ' error' : ''}`);
  box.append(el('p', 'state-title', title));
  if (body) box.append(el('p', 'state-body', body));
  if (actionLabel) {
    const button = el('button', 'button secondary small', actionLabel);
    button.type = 'button';
    button.addEventListener('click', onAction);
    box.append(button);
  }
  return box;
}

function loadingBlock(label) {
  const box = el('div', 'state');
  const title = el('p', 'state-title');
  const spinner = el('span', 'spinner');
  spinner.setAttribute('aria-hidden', 'true');
  title.append(spinner, document.createTextNode(label));
  box.append(title);
  return box;
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fall through to the selection-based copy below.
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}

async function copyLink(text, button) {
  const ok = await copyText(text);
  if (!ok) {
    toast('Could not copy. Select the link and copy it manually.', { error: true });
    return;
  }
  const original = button.textContent;
  button.textContent = 'Copied';
  setTimeout(() => {
    if (button.textContent === 'Copied') button.textContent = original;
  }, 1300);
  toast('Link copied.');
}

function showShareResult(card, link) {
  const previous = card.querySelector('.share-result');
  if (previous) previous.remove();

  const box = el('div', 'share-result');
  const text = el('span', 'share-link', link);
  text.title = link;

  const copy = el('button', 'button quiet small', 'Copy');
  copy.type = 'button';
  copy.addEventListener('click', () => copyLink(link, copy));

  const close = el('button', 'icon-button', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Hide link');
  close.title = 'Hide link';
  close.addEventListener('click', () => box.remove());

  box.append(text, copy, close);
  card.append(box);
}

function formCard(form) {
  const card = el('article', 'form-item');

  const head = el('div', 'item-head');
  head.append(el('h3', 'item-title', form.name || 'Untitled form'));
  const status = form.status || 'archived';
  head.append(el('span', `badge ${status}`, formStatusLabel(status)));
  card.append(head);

  if (typeof form.purpose === 'string' && form.purpose.trim() !== '') {
    card.append(el('p', 'item-sub', form.purpose.trim()));
  }

  const created = formatDate(form.created_at);
  const meta = el('p', 'item-meta', created ? `Created ${created}` : 'Feedback form');
  card.append(meta);

  const link = safeRewuuUrl(form.link);
  const actions = el('div', 'item-actions');

  const copy = el('button', 'button quiet small', 'Copy link');
  copy.type = 'button';
  if (link) {
    copy.addEventListener('click', () => copyLink(link, copy));
  } else {
    copy.disabled = true;
    copy.title = 'This form has no public link yet.';
  }

  const newLink = el('button', 'button secondary small', 'New link');
  newLink.type = 'button';
  if (!link) {
    newLink.disabled = true;
    newLink.title = 'Publish the form first to create a link.';
  } else {
    newLink.addEventListener('click', () => createShareLink(form, newLink, card));
  }

  actions.append(copy, newLink);
  card.append(actions);
  return card;
}

async function createShareLink(form, button, card) {
  setButtonBusy(button, true, 'Creating…');
  try {
    const api = getApi();
    let batch = await api.createShareLink({ formId: form.id });
    let result = batch?.results?.[0];

    let attempts = 0;
    while (result && result.status === 'pending' && attempts < 4) {
      await delay(900);
      attempts += 1;
      const refreshed = await api.getShareBatch(batch.batch_id);
      result = refreshed?.results?.[0];
    }

    if (!result || !result.link) {
      toast('Rewuu is still preparing this link. Try again in a moment.', { error: true });
      return;
    }
    const safe = safeRewuuUrl(result.link);
    if (!safe) {
      toast('Rewuu returned a link that cannot be opened from here.', { error: true });
      return;
    }
    showShareResult(card, safe);
    toast('Share link ready.');
  } catch (error) {
    if (error instanceof RewuuApiError && error.status === 401) {
      await authExpired();
      return;
    }
    toast(writeErrorText(error), { error: true });
  } finally {
    setButtonBusy(button, false);
  }
}

function renderForms() {
  const list = $('formsList');
  list.replaceChildren();

  if (state.formsLoading) {
    list.append(loadingBlock('Loading forms…'));
    return;
  }
  if (state.formsError) {
    list.append(
      stateBlock('Forms could not load', state.formsError, {
        error: true,
        actionLabel: 'Try again',
        onAction: () => {
          loadForms();
          loadConversations();
        },
      }),
    );
    return;
  }
  if (!Array.isArray(state.forms) || state.forms.length === 0) {
    list.append(
      stateBlock(
        'No forms yet',
        'Create your first feedback form; its link is ready to share right away.',
        { actionLabel: 'New form', onAction: openNewForm },
      ),
    );
    return;
  }
  for (const form of state.forms) list.append(formCard(form));
}

async function loadForms() {
  state.formsLoading = true;
  state.formsError = null;
  renderForms();
  try {
    const page = await getApi().listForms({ limit: 100 });
    state.forms = page.data;
  } catch (error) {
    if (error instanceof RewuuApiError && error.status === 401) {
      await authExpired();
      return;
    }
    state.formsError = errorMessage(error);
  } finally {
    state.formsLoading = false;
    renderForms();
    updateFormsCount();
    populateFormFilter();
  }
}

function openNewForm() {
  const form = $('newFormForm');
  form.hidden = false;
  hideInlineError($('newFormError'));
  $('newFormName').focus();
}

function closeNewForm() {
  const form = $('newFormForm');
  if (!form) return;
  form.hidden = true;
  form.reset();
  hideInlineError($('newFormError'));
}

async function handleCreateForm(event) {
  event.preventDefault();
  const name = $('newFormName').value.trim();
  const purpose = $('newFormPurpose').value.trim();
  const errorNode = $('newFormError');
  hideInlineError(errorNode);

  if (name === '') {
    showInlineError(errorNode, 'Give the form a name.');
    $('newFormName').focus();
    return;
  }
  if (purpose === '') {
    showInlineError(errorNode, 'Add a short purpose so Rewuu knows what to ask about.');
    $('newFormPurpose').focus();
    return;
  }

  const button = $('createFormButton');
  setButtonBusy(button, true, 'Creating…');
  try {
    const form = await getApi().createForm({ name, purpose });
    state.forms = [form, ...(state.forms ?? [])];
    closeNewForm();
    renderForms();
    updateFormsCount();
    populateFormFilter();
    toast('Form created. Its link is ready to copy.');
  } catch (error) {
    if (error instanceof RewuuApiError && error.status === 401) {
      await authExpired();
      return;
    }
    showInlineError(errorNode, writeErrorText(error));
  } finally {
    setButtonBusy(button, false);
  }
}

/* ---------- conversations ---------- */

function conversationCard(conversation) {
  const card = el('article', 'conversation-item');

  const head = el('div', 'item-head');
  head.append(el('h3', 'item-title', conversationTitle(conversation)));

  const finished = conversation.status === 'finished';
  head.append(el('span', `badge ${finished ? 'finished' : 'unfinished'}`, finished ? 'Finished' : 'Unfinished'));
  card.append(head);

  const formName = conversation.form?.name?.trim() || 'Feedback form';
  const when = formatDate(conversation.submitted_at);
  card.append(el('p', 'item-meta', when ? `${formName} · ${when}` : formName));

  const preview = latestCustomerMessage(conversation);
  if (preview !== '') {
    card.append(el('p', 'conversation-preview', truncate(preview, 170)));
  }

  const actions = el('div', 'conversation-actions');
  const anchor = el('a', 'button quiet small', 'Open in Rewuu');
  anchor.href = safeRewuuUrl(conversation.url) || REWUU_DASHBOARD_URL;
  anchor.target = '_blank';
  anchor.rel = 'noopener noreferrer';
  actions.append(anchor);
  card.append(actions);

  return card;
}

function renderConversations() {
  const list = $('conversationsList');
  list.replaceChildren();

  if (state.conversationsLoading) {
    list.append(loadingBlock('Loading conversations…'));
    return;
  }
  if (state.conversationsError) {
    list.append(
      stateBlock('Conversations could not load', state.conversationsError, {
        error: true,
        actionLabel: 'Try again',
        onAction: () => loadConversations(),
      }),
    );
    return;
  }
  if (!Array.isArray(state.conversations) || state.conversations.length === 0) {
    const filtered = state.filterFormId !== '';
    list.append(
      stateBlock(
        'No conversations yet',
        filtered
          ? 'This form has not brought in a conversation yet.'
          : 'When customers finish a feedback form, their conversation appears here.',
      ),
    );
    return;
  }
  for (const conversation of state.conversations) list.append(conversationCard(conversation));
}

async function loadConversations() {
  state.conversationsLoading = true;
  state.conversationsError = null;
  renderConversations();
  try {
    const page = await getApi().listConversations({
      formId: state.filterFormId || undefined,
      limit: 25,
    });
    state.conversations = page.data;
  } catch (error) {
    if (error instanceof RewuuApiError && error.status === 401) {
      await authExpired();
      return;
    }
    state.conversationsError = errorMessage(error);
  } finally {
    state.conversationsLoading = false;
    renderConversations();
  }
}

/* ---------- connect ---------- */

async function handleConnect(event) {
  event.preventDefault();
  const errorNode = $('connectError');
  hideInlineError(errorNode);
  const key = normalizeApiKey($('apiKeyInput').value);
  if (key === '') {
    showInlineError(errorNode, 'Paste a Rewuu API key to connect.');
    $('apiKeyInput').focus();
    return;
  }

  const button = $('connectButton');
  setButtonBusy(button, true, 'Connecting…');
  try {
    const api = new RewuuApi(key);
    const me = await api.me();
    const business = me.business ?? null;
    const scopes = Array.isArray(me.scopes) ? me.scopes : [];

    await storageSet({
      [STORAGE.apiKey]: key,
      [STORAGE.business]: business,
      [STORAGE.scopes]: scopes,
    });

    state.apiKey = key;
    state.business = business;
    state.scopes = scopes;
    state.sessionExpired = false;
    state.forms = null;
    state.formsError = null;
    state.conversations = null;
    state.conversationsError = null;
    state.filterFormId = '';
    state.formsLoading = true;
    state.conversationsLoading = true;
    $('apiKeyInput').value = '';

    showView('main');
    renderWorkspace();
    switchTab('forms');
    renderForms();
    renderConversations();
    updateFormsCount();
    resetFormFilter();
    await loadEverything({ refreshAll: true });
  } catch (error) {
    let message = errorMessage(error);
    if (error instanceof RewuuApiError && error.status === 401) {
      message = authMessage();
    }
    showInlineError(errorNode, message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function handleRefresh() {
  const button = $('refreshButton');
  setButtonBusy(button, true, 'Refreshing…');
  try {
    await loadEverything({ refreshAll: true });
  } finally {
    setButtonBusy(button, false);
  }
}

async function handleRefreshConversations() {
  const button = $('refreshConversations');
  setButtonBusy(button, true, 'Refreshing…');
  try {
    await loadConversations();
  } finally {
    setButtonBusy(button, false);
  }
}

/* ---------- wiring ---------- */

function wireEvents() {
  $('connectForm').addEventListener('submit', handleConnect);
  $('openSettings').addEventListener('click', () => {
    renderSettings();
    showView('settings');
  });
  $('backButton').addEventListener('click', () => {
    showView('main');
    if (state.tab === 'forms') renderForms();
    else renderConversations();
  });
  $('disconnectButton').addEventListener('click', () => {
    disconnect();
  });
  $('refreshButton').addEventListener('click', handleRefresh);
  $('refreshConversations').addEventListener('click', handleRefreshConversations);

  $('tabForms').addEventListener('click', () => switchTab('forms'));
  $('tabConversations').addEventListener('click', () => switchTab('conversations'));

  $('newFormButton').addEventListener('click', openNewForm);
  $('cancelNewForm').addEventListener('click', closeNewForm);
  $('newFormForm').addEventListener('submit', handleCreateForm);

  $('formFilter').addEventListener('change', (event) => {
    state.filterFormId = event.target.value;
    loadConversations();
  });

  $('apiKeyInput').addEventListener('input', () => hideInlineError($('connectError')));
}

async function boot() {
  wireEvents();
  let stored = {};
  try {
    stored = await storageGet([STORAGE.apiKey, STORAGE.business, STORAGE.scopes]);
  } catch {
    stored = {};
  }

  state.apiKey = normalizeApiKey(stored[STORAGE.apiKey]);
  if (state.apiKey === '') {
    showView('connect');
    $('apiKeyInput').focus();
    return;
  }

  state.business = stored[STORAGE.business] ?? null;
  state.scopes = Array.isArray(stored[STORAGE.scopes]) ? stored[STORAGE.scopes] : [];
  state.sessionExpired = false;
  state.formsLoading = true;
  state.conversationsLoading = true;

  showView('main');
  renderWorkspace();
  switchTab('forms');
  renderForms();
  renderConversations();
  updateFormsCount();
  resetFormFilter();
  await loadEverything({ refreshAll: true });
  renderSettings();
}

boot();
