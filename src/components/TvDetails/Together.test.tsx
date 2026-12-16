import { JSDOM } from 'jsdom';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import Together, { useTogether } from './Together';
afterEach(() => vi.unstubAllGlobals());
it('blocks a cancelled play, preserves the reminder and isolates profiles', async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'https://example.org',
  });
  for (const key of ['window', 'document', 'localStorage', 'FormData'] as const)
    vi.stubGlobal(key, dom.window[key]);
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const confirm = vi.fn(() => false);
  dom.window.confirm = confirm;
  const start = vi.fn();
  const root = createRoot(document.getElementById('root')!);
  function Page({ person }: { person: number }) {
    const plan = useTogether(person, 43);
    return (
      <>
        <Together key={plan.identity} plan={plan} />
        <div onClickCapture={plan.warn}>
          <button id="play" onClick={start}>
            Play
          </button>
        </div>
      </>
    );
  }
  const click = (selector: string) =>
    act(() => {
      (document.querySelector(selector) as HTMLElement).click();
    });
  await act(async () => root.render(<Page person={1} />));
  (document.querySelector('input[name=name]') as HTMLInputElement).value =
    'Partner';
  await click('button[type=submit]');
  await click('#play');
  expect(confirm.mock.calls).toHaveLength(1);
  expect(start).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await click('#play');
  expect(start).toHaveBeenCalledTimes(1);
  await act(async () => root.render(<Page person={2} />));
  await click('#play');
  expect(confirm.mock.calls).toHaveLength(2);
  expect(start).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount());
  dom.window.close();
});

it('warns from a shared checkpoint and drops it when the partner leaves', async () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'https://example.org',
  });
  for (const k of ['window', 'document', 'localStorage', 'FormData'] as const)
    vi.stubGlobal(k, dom.window[k]);
  vi.stubGlobal('React', React);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let active = true;
  const client = async () =>
    active
      ? {
          status: 'paired' as const,
          revision: 'a'.repeat(32),
          season: 4,
          episode: 7,
        }
      : { status: 'none' as const };
  const confirm = vi.fn(() => false);
  dom.window.confirm = confirm;
  const start = vi.fn();
  const root = createRoot(document.getElementById('root')!);
  function Page() {
    const plan = useTogether(2, 43, client);
    return (
      <>
        <Together plan={plan} lumen />
        <div onClickCapture={plan.warn}>
          <button id="play" onClick={start}>
            Play
          </button>
        </div>
      </>
    );
  }
  await act(async () => root.render(<Page />));
  const play = document.getElementById('play')!;
  expect(document.querySelector('summary')!.textContent).toContain('S4 E7');
  await act(async () => play.click());
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('S4 E7'));
  expect(start).not.toHaveBeenCalled();
  active = false;
  const refresh = Array.from(document.querySelectorAll('button')).find(
    (el) => el.textContent === 'Refresh'
  )!;
  await act(async () => refresh.click());
  await act(async () => play.click());
  expect(start).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
  dom.window.close();
});
