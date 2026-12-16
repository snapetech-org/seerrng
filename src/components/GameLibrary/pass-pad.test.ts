import { JSDOM } from 'jsdom';
import { expect, it, vi } from 'vitest';
import { mountPad, standings, turnFor } from './pass-pad';

it('rotates the first player, accounts for handicaps and accepts lower times', () => {
  expect(Array.from({ length: 6 }, (_, n) => turnFor(n, 3))).toEqual([
    0, 1, 2, 1, 2, 0,
  ]);
  const players = [
    { name: 'One', offset: -3 },
    { name: 'Two', offset: 0 },
  ];
  expect(standings(players, [10, 8, 8, 10], true)[0]).toEqual({
    name: 'One',
    turns: 2,
    total: 14,
    best: 10,
  });
});

it('resumes a game in this tab and recalculates the winner after undo', () => {
  const dom = new JSDOM('<div id="root"></div>', {
    url: 'https://example.org',
  });
  try {
    for (const k of ['document', 'sessionStorage', 'window'] as const)
      vi.stubGlobal(k, dom.window[k]);
    const root = document.getElementById('root')!;
    const submit = (value: string) => {
      root.querySelector<HTMLInputElement>('input[type=number]')!.value = value;
      root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    };
    mountPad(root, 'Test');
    submit('1');
    submit('4');
    mountPad(root, 'Test');
    submit('8');
    expect(root.textContent).toContain('Winner · Player 2');
    root.querySelector('button')!.click();
    submit('1');
    expect(root.textContent).toContain('Winner · Player 1');
  } finally {
    vi.unstubAllGlobals();
    dom.window.close();
  }
});
