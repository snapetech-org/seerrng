import { expect, it } from 'vitest';
import { nonce, reveal, seal, shelf } from './pick-swap';
it('binds both partners, the index and the exact shortlist before revealing', async () => {
  const mine = { session: nonce(), games: ['A', 'B'] };
  const friend = { session: nonce(), games: ['C', 'D'] };
  const choice = {
    from: friend.session,
    to: mine.session,
    index: 1,
    salt: nonce(),
  };
  const digest = await seal(choice, mine);
  expect(await reveal(JSON.stringify(choice), digest, mine, friend)).toBe('B');
  await expect(
    reveal(JSON.stringify({ ...choice, index: 0 }), digest, mine, friend)
  ).rejects.toThrow();
  await expect(
    reveal(
      JSON.stringify(choice),
      digest,
      { ...mine, games: ['B', 'A'] },
      friend
    )
  ).rejects.toThrow();
  expect(() => shelf(JSON.stringify({ ...mine, games: ['A', 'A'] }))).toThrow();
});
