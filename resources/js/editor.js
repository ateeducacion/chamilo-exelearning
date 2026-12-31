import { EmbeddingClient } from '../vendor/EmbeddingClient.js';

export function createEditorController({ frame, config, ui, fetchFn = fetch }) {
  const state = { loaded: false, dirty: false, saving: false, packageId: config.packageId, expectedHash: config.expectedHash };
  const editor = new EmbeddingClient(frame);
  const { i18n } = config;

  function sync() {
    ui.setDisabled(!state.loaded || state.saving);
    ui.sync(state);
  }

  function invalidate(message = i18n.loadFailed) {
    state.loaded = false;
    ui.status(message, 'error');
    sync();
  }

  editor.onMessage((message) => {
    if (message.type === 'EXELEARNING_READY') {
      if (state.loaded) return invalidate();
      editor.configure({ hideUI: { fileMenu: true, saveButton: true, userMenu: true } });
    } else if (message.type === 'DOCUMENT_LOAD_ERROR') {
      invalidate();
    } else if (message.type === 'EXELEARNING_EVENT' && message.event === 'PROJECT_DIRTY') {
      state.dirty = true;
      sync();
    } else if (message.type === 'SAVE_SHORTCUT') {
      save();
    }
  });

  // An existing package must never be replaced with a blank startup document.
  const allowBlank = config.packageId === 0;
  const ready = editor.ready('DOCUMENT_LOADED', { allowBlank }).then((message) => {
    if (message.projectImported !== (config.packageId > 0)) return invalidate();
    state.loaded = true;
    state.dirty ||= message.isDirty === true;
    ui.status('');
    sync();
  }, () => invalidate());

  async function upload(bytes) {
    const body = new FormData();
    body.append('package', new Blob([bytes], { type: 'application/zip' }), 'package.elpx');
    body.append('id', String(state.packageId));
    body.append('expected_hash', state.expectedHash || '');
    body.append('title', ui.title());
    body.append(config.tokenName, config.token);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 120000);
    try {
      const response = await fetchFn(config.saveUrl, {
        method: 'POST', body, credentials: 'same-origin', signal: controller.signal,
      });
      const result = await response.json();
      if (response.status === 409 || result?.ok === false) {
        ui.status(response.status === 409 ? i18n.conflict : result.error || i18n.saveFailed, 'error');
        return false;
      }
      if (response.ok && result?.ok === true && Number.isInteger(result.id) && result.id > 0
          && (!state.packageId || state.packageId === result.id) && typeof result.hash === 'string' && result.hash) {
        state.packageId = result.id;
        state.expectedHash = result.hash;
        return true;
      }
    } catch {
      // The server might already have stored the new package. Never submit it twice.
    } finally {
      window.clearTimeout(timeout);
    }
    invalidate(i18n.unknown);
    return false;
  }

  async function save() {
    if (!state.loaded || state.saving) return false;
    state.saving = true;
    sync();
    ui.status(i18n.saving, 'info');
    try {
      const file = await editor.requestSave();
      if (!state.loaded || !(await upload(file.bytes))) return false;
      state.dirty = !(await file.confirm().catch(() => false));
      if (state.loaded) ui.status(state.dirty ? i18n.pending : i18n.saved, state.dirty ? 'info' : 'success');
      return true;
    } catch {
      if (state.loaded) ui.status(i18n.saveFailed, 'error');
      return false;
    } finally {
      state.saving = false;
      sync();
    }
  }

  function close() {
    if ((state.dirty || state.saving) && !window.confirm(i18n.unsaved)) return false;
    window.removeEventListener('beforeunload', warn);
    window.location.assign(config.returnUrl);
    return true;
  }

  function warn(event) {
    if (!state.dirty && !state.saving) return;
    event.preventDefault();
    event.returnValue = '';
  }
  window.addEventListener('beforeunload', warn);

  return { state, ready, save, close };
}

function init() {
  const root = document.querySelector('[data-exelearning-editor]');
  if (!root) return;

  const config = JSON.parse(root.dataset.config);
  const frame = root.querySelector('iframe');
  const saveButton = root.querySelector('[data-exelearning-save]');
  const status = root.querySelector('[data-exelearning-status]');
  const title = root.querySelector('[data-exelearning-title]');

  const controller = createEditorController({
    frame,
    config,
    ui: {
      status(text, kind) {
        status.textContent = text;
        status.dataset.state = kind;
      },
      setDisabled(disabled) {
        saveButton.disabled = disabled;
      },
      title: () => (title ? title.value : ''),
      sync(state) {
        root.dataset.dirty = String(state.dirty);
        root.dataset.loaded = String(state.loaded);
      },
    },
  });

  frame.src = frame.dataset.src;
  saveButton.addEventListener('click', () => controller.save());
  root.querySelector('[data-exelearning-close]').addEventListener('click', () => controller.close());
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      controller.save();
    }
  });
}

if (typeof document !== 'undefined') {
  init();
}
