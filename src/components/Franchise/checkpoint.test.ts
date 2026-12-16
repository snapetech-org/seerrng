import { it, expect } from 'vitest';
import { nextStep } from './checkpoint';
it('uses only documented, dated links and the earliest group checkpoint', () => {
  const step = { verified: true, confidence: 'high', year: 2001, href: 'a' };
  const items = [
    { ...step, href: 'b', year: 2003 },
    {
      ...step,
      href: 'unverified',
      verified: false,
      confidence: 'low',
      year: 2000,
    },
    step,
    { ...step, href: 'unknown', year: undefined },
  ];
  expect(nextStep(items, ['a']).next.href).toBe('b');
  expect(nextStep(items, ['a'], 0).next.href).toBe('a');
  expect(nextStep(items, ['a', 'b']).next).toBeUndefined();
  expect(
    nextStep([{ ...step, href: 'new', year: 1998 }, ...items], ['a']).next.href
  ).toBe('new');
});
