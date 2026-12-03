// Server refusals that members can meet in Lumen. The server sends one fixed English
// sentence for each (server/lib/experienceRequestGate.ts and the maturity checks), so
// Lumen shows the translated sentence instead. tests/serverRefusals.test.mjs checks
// that every sentence still matches the server source.
import { liveT } from './i18n/liveMessages.ts';

export const SERVER_REFUSALS: Readonly<Record<string, string>> = {
  'Your profile does not allow requesting movies.': 'lumen.refusal.movie',
  'Your profile does not allow requesting TV shows.': 'lumen.refusal.tv',
  'Your profile does not allow requesting music.': 'lumen.refusal.music',
  'Your profile does not allow requesting books or audiobooks.':
    'lumen.refusal.book',
  'Your profile does not allow requesting comics.': 'lumen.refusal.comic',
  'Your profile does not allow requesting magazines.': 'lumen.refusal.magazine',
  'Your profile does not allow requesting sports.': 'lumen.refusal.sports',
  'Your profile does not allow requesting adult content.':
    'lumen.refusal.adult',
  'Your profile does not allow requesting games or software.':
    'lumen.refusal.software',
  'This recording is above the age rating allowed for your account, or its rating could not be checked.':
    'lumen.refusal.recordingRating',
  'This title exceeds the selected user’s maturity limit or has no recognized US rating.':
    'lumen.refusal.maturity',
};

/** The message in the member's language when it is a known refusal; otherwise unchanged. */
export function localizeServerMessage(message: string): string {
  const id = SERVER_REFUSALS[message.trim()];
  return id ? liveT(id, message) : message;
}
