import { afterEach, expect, it, vi } from 'vitest';

const render = vi.hoisted(() => vi.fn());
vi.mock('../../resources/js/reader/exe-external-media-host.min.js', () => ({}));
vi.mock('../../resources/js/reader/package-reader.min.js', () => ({
  PREVIEW_SANDBOX: 'allow-scripts',
  renderPackage: render,
}));

afterEach(() => {
  document.body.replaceChildren();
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
