import { afterEach, describe, it, expect, vi } from 'vitest';
import { createEditorController } from '../../resources/js/editor.js';

const origin = 'https://lms.example';
const accepted = { ok: true, id: 1, hash: 'h2' };
const response = (result = accepted, status = 200) => ({ ok: status === 200, status, json: async () => result });

function setup(packageId = 1) {
  vi.useFakeTimers();
  const postMessage = vi.fn();
  const frame = { contentWindow: { postMessage } };
  const listeners = {};
  const win = {
    addEventListener: (type, fn) => { listeners[type] = fn; },
    removeEventListener: (type) => { delete listeners[type]; },
    setTimeout, clearTimeout, confirm: vi.fn(() => false),
    location: { origin, assign: vi.fn() },
  };
  vi.stubGlobal('window', win);
  const ui = { status: vi.fn(), setDisabled: vi.fn(), title: () => 'New title', sync: vi.fn() };
  const fetchFn = vi.fn(async () => response());
  const config = {
    saveUrl: '/save.php', returnUrl: '/start.php', packageId, expectedHash: packageId ? 'h1' : '',
    tokenName: 'exelearning_sec_token', token: 'tok',
    i18n: { saved: 'saved', saveFailed: 'failed', loadFailed: 'load', conflict: 'conflict',
      unknown: 'unknown', pending: 'pending', saving: 'saving', unsaved: 'unsaved' },
  };
  const controller = createEditorController({ frame, config, ui, fetchFn });
  const send = (data, source = frame.contentWindow, from = origin) => listeners.message({ data, source, origin: from });
  const sent = () => postMessage.mock.lastCall[0];
  const start = () => {
    send({ type: 'EXELEARNING_READY', capabilities: ['CONFIRM_SAVE'] });
    send({ type: 'DOCUMENT_LOADED', projectImported: packageId > 0 });
    return controller.ready;
  };
  const file = (requestId = sent().requestId) => ({ type: 'SAVE_FILE', requestId, bytes: new Uint8Array([5, 6]) });
  const dirty = () => send({ type: 'EXELEARNING_EVENT', event: 'PROJECT_DIRTY' });
  return { ...controller, ui, fetchFn, postMessage, listeners, win, send, sent, start, file, dirty };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('editor controller', () => {
  it('only accepts the editor window and site origin, and requires a confirmed import', async () => {
    const t = setup();
    t.send({ type: 'EXELEARNING_READY' }, {});
    t.send({ type: 'EXELEARNING_READY' }, undefined, 'https://other.example');
    for (const data of ['SAVE_FILE', { type: 1 }, null]) t.send(data);
    expect(await t.save()).toBe(false);
    expect(t.postMessage).not.toHaveBeenCalled();
    t.send({ type: 'EXELEARNING_READY' });
    expect(t.postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'CONFIGURE' }), origin, []);
    t.send({ type: 'DOCUMENT_LOADED' });
    await t.ready;
    expect(await t.save()).toBe(false);
    expect(t.ui.status).toHaveBeenCalledWith('load', 'error');
  });

  it.each([0, 1])('confirms the saved bytes after PHP accepts them, packageId %i', async (id) => {
    const t = setup(id);
    await t.start();
    t.dirty();
    const saving = t.save();
    const request = t.sent();
    expect(request).toMatchObject({ type: 'REQUEST_SAVE', data: { confirmSave: true } });
    t.send(t.file('stale'));
    t.send(t.file(), {});
    t.send(t.file(), undefined, 'https://other.example');
    expect(await t.save()).toBe(false);
    expect(t.fetchFn).not.toHaveBeenCalled();
    t.send(t.file());
    await vi.advanceTimersByTimeAsync(0);
    const [url, init] = t.fetchFn.mock.calls[0];
    expect(url).toBe('/save.php');
    expect(init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(init.body.get('package').size).toBe(2);
    expect(init.body.get('exelearning_sec_token')).toBe('tok');
    expect(init.body.get('expected_hash')).toBe(id ? 'h1' : '');
    expect(init.body.get('id')).toBe(String(id));
    expect(t.sent()).toEqual({ type: 'CONFIRM_SAVE', requestId: request.requestId });
    t.send({ type: 'STATE', requestId: request.requestId, isDirty: false });
    expect(await saving).toBe(true);
    expect(t.state).toMatchObject({ packageId: 1, expectedHash: 'h2', dirty: false });
    expect(t.ui.status).toHaveBeenLastCalledWith('saved', 'success');
  });

  it.each(['change', 'pending', 'lost'])('keeps new changes or a lost confirmation dirty (%s)', async (mode) => {
    const t = setup();
    await t.start();
    const saved = t.save();
    t.send(t.file());
    if (mode === 'change') t.dirty();
    await vi.advanceTimersByTimeAsync(0);
    if (mode === 'lost') await vi.advanceTimersByTimeAsync(15001);
    else t.send({ type: 'STATE', requestId: t.sent().requestId, isDirty: mode === 'pending' });
    expect(await saved).toBe(true);
    expect(t.state).toMatchObject({ dirty: true, expectedHash: 'h2' });
    expect(t.ui.status).toHaveBeenLastCalledWith('pending', 'info');
  });

  it.each(['EXELEARNING_READY', 'DOCUMENT_LOAD_ERROR'])('invalidates pending saves on %s', async (type) => {
    const t = setup();
    await t.start();
    const saving = t.save();
    const late = t.file();
    t.send({ type });
    t.send(late);
    expect(await saving).toBe(false);
    expect(await t.save()).toBe(false);
    expect(t.ui.setDisabled).toHaveBeenLastCalledWith(true);
    expect(t.fetchFn).not.toHaveBeenCalled();
  });

  it('unblocks a timed-out export, ignores late files and rejects empty replies', async () => {
    const t = setup();
    await t.start();
    t.send({ type: 'SAVE_SHORTCUT' });
    const late = t.file();
    await vi.advanceTimersByTimeAsync(60001);
    expect(t.state.saving).toBe(false);
    expect(t.ui.status).toHaveBeenLastCalledWith('failed', 'error');
    expect(t.ui.setDisabled).toHaveBeenLastCalledWith(false);
    const retry = t.save();
    t.send(late);
    t.send({ ...t.file(), bytes: new ArrayBuffer(0) });
    expect(await retry).toBe(false);
    const rejected = t.save();
    t.send({ type: 'REQUEST_SAVE_ERROR', requestId: t.sent().requestId });
    expect(await rejected).toBe(false);
    expect(t.fetchFn).not.toHaveBeenCalled();
  });

  it.each([409, 422])('keeps the previous revision after HTTP %i', async (status) => {
    const t = setup();
    await t.start();
    t.dirty();
    t.fetchFn.mockResolvedValue(response({ ok: false, error: 'invalid' }, status));
    const saving = t.save();
    t.send(t.file());
    expect(await saving).toBe(false);
    expect(t.ui.status).toHaveBeenLastCalledWith(status === 409 ? 'conflict' : 'invalid', 'error');
    expect(t.state).toMatchObject({ expectedHash: 'h1', dirty: true, loaded: true });
  });

  it.each(['invalid', 'timeout', 'not-json'])('prevents a duplicate write on an ambiguous upload (%s)', async (mode) => {
    const t = setup(0);
    await t.start();
    if (mode === 'timeout') {
      t.fetchFn.mockImplementation((_, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', reject)));
    } else if (mode === 'invalid') t.fetchFn.mockResolvedValue(response({ ok: true }));
    else t.fetchFn.mockResolvedValue({ ok: false, status: 413, json: async () => { throw new Error('html'); } });
    const saving = t.save();
    t.send(t.file());
    await vi.advanceTimersByTimeAsync(120001);
    expect(await saving).toBe(false);
    expect(t.ui.status).toHaveBeenLastCalledWith('unknown', 'error');
    expect(await t.save()).toBe(false);
    expect(t.fetchFn).toHaveBeenCalledOnce();
  });

  it('warns on navigation and asks before discarding changes', async () => {
    const t = setup();
    await t.start();
    const event = { preventDefault: vi.fn() };
    t.listeners.beforeunload(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
    t.dirty();
    t.listeners.beforeunload(event);
    expect(event.preventDefault).toHaveBeenCalledOnce();
    expect(t.close()).toBe(false);
    t.win.confirm.mockReturnValue(true);
    expect(t.close()).toBe(true);
    expect(t.win.location.assign).toHaveBeenCalledWith('/start.php');
    expect(t.listeners.beforeunload).toBeUndefined();
  });
});
