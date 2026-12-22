import './exe-external-media-host.min.js';
import { PREVIEW_SANDBOX, renderPackage } from './package-reader.min.js';

const INDEX = 'index.html';
const MEDIA = /\.(?:mp3|m4a|ogg|oga|opus|wav|aac|flac|mp4|m4v|webm|ogv|mov|avi|mkv)$/i;
const HTML = /\.x?html?$/i;

async function request(url, options) {
  const response = await fetch(url, { credentials: 'same-origin', mode: 'same-origin', ...options });
  if (!response.ok) throw new Error('Package resource unavailable');
  return response;
}

async function start(frame) {
  const notice = document.createElement('p');
  notice.className = 'exelearning-status';
  notice.setAttribute('role', 'status');
  frame.before(notice);
  const say = (text = '') => { notice.textContent = text; };
  say(frame.dataset.loading);
  try {
    await mount(frame, say);
  } catch (error) {
    notice.remove();
    throw error;
  }
}

async function mount(frame, say) {
  const child = await (await request(new URL('./exe-external-media-child.min.js', import.meta.url))).text();
  const course = await load(frame);
  const input = { entries: course.entries, indexEntry: INDEX, filename: frame.title };
  if (!frame.isConnected) return;
  frame.setAttribute('sandbox', PREVIEW_SANDBOX);
  const media = window.exeExternalMediaHost.attach(frame, { inline: true, policy: { strict: true } });
  const storage = {};
  let dispose;
  let loading;
  let rendered;

  // The current page stays usable until the next one has its media. Only the last request is shown.
  async function open(initial) {
    loading?.abort();
    const { signal } = loading = new AbortController();
    say(frame.dataset.loading);
    const complete = await course.loadMedia(initial.path, signal);
    if (signal.aborted || !frame.isConnected) return;
    say();
    // The reader copies the entries it is given. Only media that arrived since needs a new one.
    if (dispose && rendered === course.entries.size) {
      dispose.navigate(initial);
    } else {
      dispose?.();
      dispose = undefined;
      dispose = renderPackage(frame, input, {
        root: '', child, initial, storage, onMissing: () => say(frame.dataset.missing),
        onDownload: () => download(frame, say),
        onNavigate: position => open(position).catch(() => say(frame.dataset.error)),
      });
      rendered = course.entries.size;
    }
    // The package may have been replaced, or the session may have ended, since it was opened.
    if (!complete) say(frame.dataset.media);
  }
  function close() {
    observer.disconnect();
    loading?.abort();
    dispose?.();
    media.detach();
  }

  const observer = new MutationObserver(() => {
    if (!frame.isConnected) close();
  });
  observer.observe(document.body, { childList: true, subtree: true });
  try {
    await open({ path: INDEX });
  } catch (error) {
    close();
    throw error;
  }
}

// Only users who may edit get a link to the original package.
function download(frame, say) {
  if (!frame.dataset.download) {
    say(frame.dataset.downloadDenied);
    return;
  }
  const link = document.createElement('a');
  link.href = frame.dataset.download;
  link.download = '';
  link.click();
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

  async function fetchEntries(pending, signal) {
    let complete = true;
    async function next() {
      while (pending.length && !signal?.aborted) {
        const path = pending.pop();
        const parts = path.split('/');
        if (parts.some(part => !part || part === '.' || part === '..')) continue;
        const resource = new URL(parts.map(encodeURIComponent).join('/'), url);
        try {
          const response = await request(resource, { signal });
          const content = MEDIA.test(path) ? await response.blob() : new Uint8Array(await response.arrayBuffer());
          // The reader cannot show an empty page. Report it as missing.
          if (content.byteLength !== 0 || !HTML.test(path)) entries.set(path, content);
        } catch (error) {
          if (path === INDEX) throw error;
          complete = false;
          // The course works without a secondary file. Media is requested again on the next visit.
        }
      }
    }
    await Promise.all(Array.from({ length: 6 }, next));
    return complete;
  }

  await fetchEntries(paths.filter(path => !MEDIA.test(path)));
  if (!entries.has(INDEX)) throw new Error('Missing first page');

  return {
    entries,
    async loadMedia(page, signal) {
      const missing = paths.filter(path => MEDIA.test(path) && !entries.has(path));
      if (!missing.length) return true;
      const html = pageSource(entries, page);
      return fetchEntries(missing.filter(path => html.includes(path.split('/').pop().toLowerCase())), signal);
    },
  };
}

// Lowercase source of a page, of its scripts and of the websites it embeds, which open their own
// pages without telling the host. File names are matched as text because activities also keep
// them in JSON.
function pageSource(entries, page) {
  const pages = new Set([page]);
  const scripts = new Set();
  const text = path => new TextDecoder().decode(entries.get(path));
  // Adds the package files an attribute names. The parsed document is inert.
  const linked = (from, selector, add) => {
    const parsed = new DOMParser().parseFromString(text(from), 'text/html');
    for (const element of parsed.querySelectorAll(selector)) {
      const src = element.getAttribute('src');
      let url;
      try {
        url = new URL(src, 'https://package.invalid/' + from);
      } catch {
        continue;
      }
      const path = decode(url.pathname.slice(1));
      if (entries.has(path) && !MEDIA.test(path)) add(path);
    }
  };
  linked(page, 'iframe[src]', path => {
    pages.add(path);
    const directory = path.slice(0, path.lastIndexOf('/') + 1);
    if (page.startsWith(directory)) return;
    for (const name of entries.keys()) if (name.startsWith(directory) && HTML.test(name)) pages.add(name);
  });
  for (const path of pages) if (HTML.test(path)) linked(path, 'script[src]', script => scripts.add(script));
  return decode(entities([...pages, ...scripts].map(text).join('\n'))).toLowerCase();
}

// The characters a file name may have escaped in HTML.
function entities(text) {
  const names = { amp: '&', quot: '"', apos: "'" };
  return text.replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|(amp|quot|apos));/gi, (_, decimal, hex, name) => (
    name ? names[name.toLowerCase()] : String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16))
  ));
}

function decode(text) {
  return text.replace(/(?:%[0-9a-f]{2})+/gi, escaped => {
    try {
      return decodeURIComponent(escaped);
    } catch {
      return escaped;
    }
  });
}
