import { isAdministrator } from './auth';

// Following needs a request permission: the general one or any per-kind one
// (movies, series, music, books, comics, magazines, sports). Invited members
// only ever get per-kind permissions, as SeerrNG checks the same list.
const FOLLOW_PERMISSIONS =
  32n |
  262144n |
  524288n |
  4294967296n |
  34359738368n |
  274877906944n |
  2199023255552n |
  35184372088832n;

export const canViewFollowing = (permissions: unknown): boolean =>
  isAdministrator(permissions) ||
  (typeof permissions === 'number' &&
    Number.isSafeInteger(permissions) &&
    permissions >= 0 &&
    (BigInt(permissions) & FOLLOW_PERMISSIONS) !== 0n);
