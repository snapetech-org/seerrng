import TheMovieDb from '@server/api/themoviedb';
import { MediaType } from '@server/constants/media';
import type { MediaCategoryKey } from '@server/constants/mediaCategories';
import {
  isExperienceUserAdmin,
  isRequestTypeAllowedByExperience,
  mediaTypeToExperienceRequestType,
  type ExperienceRequestTypeKey,
} from '@server/lib/lumenExperience';
import { getSettings } from '@server/lib/settings';
import { doesUserAllowVideo } from '@server/lib/videoMaturityPolicy';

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

/** Recheck a persisted acquisition against the owner's current policy. */
export const existingRequestExperienceBlock = async (
  owner: NonNullable<GateUser>,
  actor: GateUser,
  mediaType: MediaType,
  tmdbId?: number | null
): Promise<string | undefined> => {
  // An administrator explicitly approving, requesting, or retrying on
  // behalf of a member may override that member's profile.
  if (isExperienceUserAdmin(actor)) return undefined;
  const type = mediaTypeToExperienceRequestType(mediaType);
  const blocked = type && requestTypeBlockedReason(owner, type);
  if (blocked) return blocked;
  if (mediaType !== MediaType.MOVIE && mediaType !== MediaType.TV) {
    return undefined;
  }
  if (
    !(await doesUserAllowVideo(
      new TheMovieDb(),
      owner.id,
      mediaType,
      tmdbId ?? 0
    ))
  ) {
    return 'This title exceeds the selected user’s maturity limit or has no recognized US rating.';
  }
  return undefined;
};
