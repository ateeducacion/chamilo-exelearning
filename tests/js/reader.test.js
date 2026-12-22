import { afterEach, expect, it, vi } from 'vitest';

const render = vi.hoisted(() => vi.fn());
vi.mock('../../resources/js/reader/exe-external-media-host.min.js', () => ({}));
vi.mock('../../resources/js/reader/package-reader.min.js', () => ({
  PREVIEW_SANDBOX: 'allow-scripts',
  renderPackage: render,
}));

afterEach(() => {
  document.body.replaceChildren();
  render.mockReset();
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('loads published files and disposes the isolated reader on removal', async () => {
  const detach = vi.fn();
  const dispose = vi.fn();
  render.mockReturnValue(dispose);
  vi.stubGlobal('exeExternalMediaHost', { attach: () => ({ detach }) });
  vi.stubGlobal('fetch', vi.fn(async url => new Response(String(url).includes('?manifest')
    ? JSON.stringify(['index.html', 'a b.png']) : 'data')));
  document.body.innerHTML = '<iframe data-exe-reader="https://example.org/course/index.html"></iframe>';
  await import('../../resources/js/reader/view.js');
  await vi.waitFor(() => expect(render).toHaveBeenCalled());
  const [frame, input] = render.mock.calls[0];
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  expect(input.entries.size).toBe(2);
  frame.remove();
  await vi.waitFor(() => expect(dispose).toHaveBeenCalled());
  expect(detach).toHaveBeenCalled();
});

it('reports a failed request without mounting a course', async () => {
  vi.stubGlobal('fetch', async () => new Response('', { status: 403 }));
  document.body.innerHTML = '<iframe data-exe-reader="/index.html"></iframe>';
  await import('../../resources/js/reader/view.js');
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')).toBeTruthy());
});

// Serves the given files; a function value controls its own response.
async function open(files, attributes = '') {
  const attach = vi.fn(() => ({ detach: vi.fn() }));
  const disposes = [];
  render.mockImplementation(() => {
    disposes.push(Object.assign(vi.fn(), { navigate: vi.fn() }));
    return disposes.at(-1);
  });
  const requested = [];
  vi.stubGlobal('exeExternalMediaHost', { attach });
  vi.stubGlobal('fetch', vi.fn(async (url, options) => {
    if (String(url).includes('?manifest')) return new Response(JSON.stringify(Object.keys(files)));
    if (!String(url).includes('/course/')) return new Response('child');
    const path = decodeURIComponent(String(url).split('/course/')[1]);
    requested.push(path);
    const body = files[path];
    if (typeof body === 'function') return body(options);
    return body === null ? new Response('', { status: 500 }) : new Response(body);
  }));
  document.body.innerHTML = `<iframe data-exe-reader="https://example.org/course/index.html" ${attributes}></iframe>`;
  await import('../../resources/js/reader/view.js');
  return { attach, disposes, requested };
}
const calls = count => vi.waitFor(() => expect(render).toHaveBeenCalledTimes(count));
const status = () => document.querySelector('[role=status]').textContent;

it('requests audio and video only for the page that uses them', async () => {
  const { attach, disposes, requested } = await open({
    'index.html': '<a href="html/two.html">Two</a>',
    'html/two.html': '<video src="../content/resources/A%20%26%20b.MP4"></video>',
    'content/resources/A & b.MP4': 'video',
    'content/resources/unused.mp3': 'audio',
  });
  await calls(1);
  expect(requested.sort()).toEqual(['html/two.html', 'index.html']);
  const position = { path: 'html/two.html', search: '?q=x', hash: '#here' };
  render.mock.calls[0][2].onNavigate(position);
  await calls(2);
  const [, input, options] = render.mock.calls[1];
  expect(options.initial).toEqual(position);
  expect(input.entries.get('content/resources/A & b.MP4')).toBeInstanceOf(Blob);
  expect(requested).not.toContain('content/resources/unused.mp3');
  expect(disposes[0].mock.invocationCallOrder[0]).toBeLessThan(render.mock.invocationCallOrder[1]);
  expect(attach).toHaveBeenCalledTimes(1);

  // Loaded media is kept for the next visit, and so is the reader that already has it.
  render.mock.calls[1][2].onNavigate(position);
  await vi.waitFor(() => expect(disposes[1].navigate).toHaveBeenCalledWith(position));
  expect(requested.filter(path => path.endsWith('MP4'))).toHaveLength(1);
  expect(render).toHaveBeenCalledTimes(2);
  expect(disposes[1]).not.toHaveBeenCalled();
});

it('revisits a page with cached iframe media while another file is still unloaded', async () => {
  const { disposes, requested } = await open({
    'index.html': '<iframe src="clip.mp4"></iframe>',
    'other.html': 'Other',
    'clip.mp4': 'video',
    'unused.mp3': 'audio',
  }, 'data-error="Failed"');
  await calls(1);
  const { onNavigate } = render.mock.calls[0][2];
  await onNavigate({ path: 'other.html' });
  await onNavigate({ path: 'index.html' });
  expect(status()).toBe('');
  expect(disposes[0].navigate.mock.calls).toEqual([[{ path: 'other.html' }], [{ path: 'index.html' }]]);
  expect(requested.sort()).toEqual(['clip.mp4', 'index.html', 'other.html']);
});

it('includes the media of a website embedded in the page', async () => {
  vi.stubGlobal('URL', class extends URL { static canParse = undefined; });
  const { requested } = await open({
    'index.html': '<iframe src="content/resources/site/start.html"></iframe>',
    'content/resources/site/start.html': '<a href="more.html">More</a>',
    'content/resources/site/more.html': '<audio src="voice.mp3"></audio>',
    'content/resources/site/voice.mp3': 'audio',
  });
  await calls(1);
  expect(requested).toContain('content/resources/site/voice.mp3');
});

it('opens the course without the secondary files that fail', async () => {
  await open({
    'index.html': '<audio src="a.mp3"></audio>', 'a.mp3': null, 'html/two.html': null, 'empty.html': '', 'logo.png': null,
  }, 'data-missing="Not here"');
  await calls(1);
  const [, input, { onMissing }] = render.mock.calls[0];
  expect([...input.entries.keys()]).toEqual(['index.html']);
  expect(status()).toBe('');
  onMissing();
  expect(status()).toBe('Not here');
});

it('needs the first page', async () => {
  await open({ 'index.html': null, 'logo.png': 'x' }, 'data-error="Failed"');
  await vi.waitFor(() => expect(document.querySelector('[role=alert]')?.textContent).toBe('Failed'));
  expect(render).not.toHaveBeenCalled();
});

it('shows the last page requested while media is still loading', async () => {
  let signal;
  const { disposes } = await open({
    'index.html': 'x', 'slow.html': '<video src="slow.mp4"></video>', 'fast.html': 'fast',
    'slow.mp4': options => new Promise((resolve, reject) => {
      signal = options.signal;
      signal.addEventListener('abort', () => reject(signal.reason));
    }),
  }, 'data-loading="Loading"');
  await calls(1);
  const { onNavigate } = render.mock.calls[0][2];
  onNavigate({ path: 'slow.html' });
  await vi.waitFor(() => expect(signal).toBeDefined());
  expect(status()).toBe('Loading');
  onNavigate({ path: 'fast.html' });
  await vi.waitFor(() => expect(disposes[0].navigate).toHaveBeenCalledTimes(1));
  expect(signal.aborted).toBe(true);
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(render).toHaveBeenCalledTimes(1);
  expect(disposes[0].navigate).toHaveBeenCalledExactlyOnceWith({ path: 'fast.html' });
  expect(status()).toBe('');
});

it.each([
  ['data-download="/download.php?id=1"', 1, ''],
  ['data-download-denied="Ask your teacher"', 0, 'Ask your teacher'],
])('handles the package download button with %s', async (attribute, clicks, text) => {
  await open({ 'index.html': 'x' }, attribute);
  await calls(1);
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  render.mock.calls[0][2].onDownload();
  expect(click).toHaveBeenCalledTimes(clicks);
  expect(status()).toBe(text);
  click.mockRestore();
});

it.each([
  ['an entity', '<audio src="l&#039;air.mp3"></audio>', "l'air.mp3"],
  ['an iframe whose folder has an apostrophe', '<iframe src="Tom&#39;s/a.html"></iframe>', "Tom's/v.mp3"],
  ['a linked script', '<script src="js/snd.js"></script>', 'beep.mp3'],
])('finds media named through %s', async (_, html, media) => {
  const { requested } = await open({
    'index.html': html,
    "Tom's/a.html": '<audio src="v.mp3"></audio>',
    'js/snd.js': "fetch('beep.mp3')",
    "l'air.mp3": 'a', "Tom's/v.mp3": 'a', 'beep.mp3': 'a',
  });
  await calls(1);
  expect(requested.filter(path => path.endsWith('.mp3'))).toEqual([media]);
});

it('opens a page with an address that is not valid', async () => {
  await open({ 'index.html': '<iframe src="https://"></iframe>', 'unused.mp3': 'audio' });
  await calls(1);
});

it('says so when the media of a page cannot be loaded', async () => {
  await open({ 'index.html': '<audio src="a.mp3"></audio>', 'a.mp3': null }, 'data-media="Reload"');
  await calls(1);
  await vi.waitFor(() => expect(status()).toBe('Reload'));
});

it('says so when the next page cannot be shown', async () => {
  const { disposes } = await open({ 'index.html': 'x', 'two.html': 'y' }, 'data-error="Failed"');
  await calls(1);
  const { onNavigate } = render.mock.calls[0][2];
  disposes[0].navigate.mockImplementation(() => { throw new Error('Empty course page'); });
  onNavigate({ path: 'two.html' });
  await vi.waitFor(() => expect(status()).toBe('Failed'));
});
