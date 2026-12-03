import type { MediaCategoryKey } from '@server/constants/mediaCategories';
import {
  isRequestTypeAllowedByExperience,
  type ExperienceRequestTypeKey,
} from '@server/lib/lumenExperience';
import { getSettings } from '@server/lib/settings';

// Request types per experience profile are a server-enforced restriction on
// top of permissions. They can only refuse, never grant, and administrators
// are never restricted (see isRequestTypeAllowedByExperience). Every request or
// acquisition path that does not go through MediaRequest.request calls this.

type GateUser = { id: number; permissions: number } | null | undefined;

// One whole sentence per type, so each one can be translated.
export const requestTypeBlockedMessage = (
  type: ExperienceRequestTypeKey
): string => {
  switch (type) {
    case 'movie':
      return 'Your profile does not allow requesting movies.';
    case 'tv':
      return 'Your profile does not allow requesting TV shows.';
    case 'music':
      return 'Your profile does not allow requesting music.';
    case 'book':
      return 'Your profile does not allow requesting books or audiobooks.';
    case 'comic':
      return 'Your profile does not allow requesting comics.';
    case 'magazine':
      return 'Your profile does not allow requesting magazines.';
    case 'sports':
      return 'Your profile does not allow requesting sports.';
    case 'adult':
      return 'Your profile does not allow requesting adult content.';
    case 'software':
      return 'Your profile does not allow requesting games or software.';
  }
};

export const isRequestTypeBlockedForUser = (
  user: GateUser,
  type: ExperienceRequestTypeKey
): boolean =>
  !isRequestTypeAllowedByExperience(getSettings().lumenExperience, user, type);

/** The plain refusal message when the user's profile blocks this type. */
export const requestTypeBlockedReason = (
  user: GateUser,
  type: ExperienceRequestTypeKey
): string | undefined =>
  isRequestTypeBlockedForUser(user, type)
    ? requestTypeBlockedMessage(type)
    : undefined;

export const mediaCategoryToExperienceRequestType = (
  category: MediaCategoryKey
): ExperienceRequestTypeKey => {
  switch (category) {
    case 'movie':
    case 'tv':
    case 'music':
    case 'comic':
    case 'magazine':
    case 'adult':
    case 'sports':
      return category;
    case 'ebook':
    case 'audiobook':
      return 'book';
    case 'retro':
    case 'modern':
    case 'game':
      return 'software';
  }
};
