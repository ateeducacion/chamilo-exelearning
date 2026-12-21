import './exe-external-media-host.min.js';
import { PREVIEW_SANDBOX, renderPackage } from './package-reader.min.js';

async function request(url) {
  const response = await fetch(url, { credentials: 'same-origin', mode: 'same-origin' });
  if (!response.ok) throw new Error('Package resource unavailable');
  return response;
}

async function start(frame) {
  const child = await (await request(new URL('./exe-external-media-child.min.js', import.meta.url))).text();
  const input = await load(frame);
  if (!frame.isConnected) return;
  frame.setAttribute('sandbox', PREVIEW_SANDBOX);
  const media = window.exeExternalMediaHost.attach(frame, { inline: true, policy: { strict: true } });
  try {
    const dispose = renderPackage(frame, input, { root: '', child });
    const observer = new MutationObserver(() => {
      if (frame.isConnected) return;
      observer.disconnect();
      dispose();
      media.detach();
    });
    observer.observe(document.body, { childList: true, subtree: true });
  } catch (error) {
    media.detach();
    throw error;
  }
}

for (const frame of document.querySelectorAll('iframe[data-exe-reader]')) {
  start(frame).catch(() => {
    const notice = document.createElement('p');
    notice.setAttribute('role', 'alert');
    notice.textContent = frame.dataset.error || 'Unable to load the package.';
    frame.replaceWith(notice);
  });
}

async function load(frame) {
  const url = new URL(frame.dataset.exeReader, document.baseURI);
  url.searchParams.set('manifest', '1');
  const paths = await (await request(url)).json();
  const entries = new Map();
  async function next() {
    while (paths.length) {
      const path = paths.pop();
      const parts = path.split('/');
      if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('Invalid path');
      const resource = new URL(parts.map(encodeURIComponent).join('/'), url);
      entries.set(path, new Uint8Array(await (await request(resource)).arrayBuffer()));
    }
  }
  await Promise.all(Array.from({ length: 6 }, next));
  return { entries, indexEntry: 'index.html', filename: frame.title };
}
