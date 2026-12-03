import {
  TunerrError,
  type TunerrRecordingRule,
  type TunerrRuleHistoryMatch,
} from '@server/api/tunerr';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import RecordingRequest, {
  ACTIVE_RECORDING_STATUSES,
  type RecordingRequestKind,
} from '@server/entity/RecordingRequest';
import { User } from '@server/entity/User';
import { requestTypeBlockedReason } from '@server/lib/experienceRequestGate';
import {
  findProgrammeInSnapshot,
  guideIndex,
  normalizeGuideTitle,
} from '@server/lib/liveTv/guideIndex';
import {
  createLiveTvProvider,
  type LiveTvProvider,
} from '@server/lib/liveTv/provider';
import type { GuideProgramme } from '@server/lib/liveTv/xmltv';
import { isExperienceUserAdmin } from '@server/lib/lumenExperience';
import { Permission } from '@server/lib/permissions';
import { getSettings, type TunerrSettings } from '@server/lib/settings';
import {
  areVideoRatingsWithinLimit,
  getUserVideoMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import logger from '@server/logger';
import { In, IsNull } from 'typeorm';

/** Start-time tolerance for matching one airing. */
const AIRING_START_TOLERANCE_MS = 2 * 60 * 1000;
/** How long after an airing ends SeerrNG waits for Tunerr to finish. */
const AIRING_FINISH_GRACE_MS = 30 * 60 * 1000;
export const MAX_ACTIVE_RECORDINGS_PER_USER = 25;

export class RecordingRequestError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 403 | 404 | 409 | 502 | 503,
    public readonly messageKey?: string,
    public readonly messageParams?: Record<string, string>,
    public readonly messageOrigin: 'app' | 'opaque' = 'app'
  ) {
    super(message);
    this.name = 'RecordingRequestError';
  }
}

export const tunerrRuleId = (requestId: number) => `seerrng-${requestId}`;

export const isTunerrConfigured = (
  settings: TunerrSettings = getSettings().tunerr
) => settings.enabled && !!settings.hostname;

/** Builds the Tunerr rule for a request. Exposed for tests. */
export const buildTunerrRule = (
  request: Pick<
    RecordingRequest,
    'id' | 'kind' | 'title' | 'channelId' | 'startsAt'
  >
): TunerrRecordingRule => {
  const rule: TunerrRecordingRule = {
    id: tunerrRuleId(request.id),
    name: `SeerrNG #${request.id}: ${request.title}`.slice(0, 200),
    enabled: true,
    title_equals: [request.title],
    // Older Tunerr versions ignore title_equals; this keeps any accidental
    // match narrow. SeerrNG refuses to schedule against those versions.
    title_contains: [request.title],
  };
  if (request.channelId) {
    rule.include_guide_numbers = [request.channelId];
  }
  if (request.kind === 'airing' && request.startsAt) {
    const start = new Date(request.startsAt).getTime();
    rule.start_after = new Date(
      start - AIRING_START_TOLERANCE_MS
    ).toISOString();
    rule.start_before = new Date(
      start + AIRING_START_TOLERANCE_MS
    ).toISOString();
  }
  return rule;
};

export interface RecordingStatusUpdate {
  status?: RecordingRequest['status'];
  completedCount: number;
  failedCount: number;
  lastError?: string | null;
  lastErrorMessageKey?: string | null;
  lastErrorMessageParams?: Record<string, string> | null;
  removeRule: boolean;
}

/**
 * Decides the next status from Tunerr's per-rule history. Exposed for tests.
 */
export const nextRecordingStatus = (
  request: Pick<RecordingRequest, 'kind' | 'status' | 'endsAt'>,
  match: TunerrRuleHistoryMatch | undefined,
  now: Date
): RecordingStatusUpdate => {
  const completedCount = match?.completed_count ?? 0;
  const failedCount = match?.failed_count ?? 0;
  const active = (match?.active_count ?? 0) > 0;

  if (request.kind === 'series') {
    return {
      status: active ? 'recording' : 'scheduled',
      completedCount,
      failedCount,
      removeRule: false,
    };
  }

  if (completedCount > 0 && !active) {
    return {
      status: 'completed',
      completedCount,
      failedCount,
      lastError: null,
      lastErrorMessageKey: null,
      lastErrorMessageParams: null,
      removeRule: true,
    };
  }
  if (active) {
    return {
      status: 'recording',
      completedCount,
      failedCount,
      removeRule: false,
    };
  }
  const endsAt = request.endsAt ? new Date(request.endsAt).getTime() : 0;
  if (endsAt && now.getTime() > endsAt + AIRING_FINISH_GRACE_MS) {
    return {
      status: 'failed',
      completedCount,
      failedCount,
      lastError:
        failedCount > 0
          ? 'Tunerr could not record this airing.'
          : 'Tunerr did not record this airing. Check that its recorder is running with recording rules enabled.',
      lastErrorMessageKey:
        failedCount > 0 ? 'mcb116fdee8c92888f9f3' : 'mf36dca3f014e54d23ebc',
      lastErrorMessageParams: null,
      removeRule: true,
    };
  }
  return {
    status: request.status,
    completedCount,
    failedCount,
    removeRule: false,
  };
};

const canAutoApprove = (user: User) =>
  user.hasPermission([Permission.MANAGE_REQUESTS, Permission.AUTO_APPROVE], {
    type: 'or',
  });

export interface CreateRecordingInput {
  kind: RecordingRequestKind;
  title: string;
  channel?: string;
  start?: string;
  mediaType?: 'movie' | 'tv';
  tmdbId?: number;
}

const apiFor = (): LiveTvProvider => createLiveTvProvider(getSettings().tunerr);

const ensureTunerrSupportsRules = async (api: LiveTvProvider) => {
  const ruleset = await api.getRules();
  const missing = api.missingFeatures(ruleset);
  if (missing.length > 0) {
    throw new RecordingRequestError(
      `This Tunerr version cannot record SeerrNG requests (missing: ${missing.join(', ')}). Update Tunerr.`,
      503,
      'm34fc2ad115ae06832eb3',
      { value0: missing.join(', ') }
    );
  }
};

/** Creates the Tunerr rule and marks the request scheduled. */
export const scheduleRecording = async (
  request: RecordingRequest,
  approver: User,
  admission?: { programmes: GuideProgramme[]; sports: boolean }
): Promise<RecordingRequest> => {
  if (!isExperienceUserAdmin(approver)) {
    const owner = await getRepository(User).findOneBy({
      id: request.requestedById,
    });
    if (!owner) throw unverifiableRecording();
    let programmes = admission?.programmes;
    if (!programmes) {
      const snapshot = await guideIndex.get();
      if (!snapshot) throw unverifiableRecording();
      programmes = (
        snapshot.byTitle.get(normalizeGuideTitle(request.title)) ?? []
      ).filter(
        (programme) =>
          programme.title === request.title &&
          (!request.channelId || programme.channel === request.channelId) &&
          (!request.startsAt ||
            Math.abs(
              programme.start.getTime() - new Date(request.startsAt).getTime()
            ) <= AIRING_START_TOLERANCE_MS)
      );
      if (!programmes.length) throw unverifiableRecording();
    }
    await assertRecordingAllowedForUser(
      owner,
      programmes,
      request.kind,
      admission?.sports === true
    );
  }
  const api = apiFor();
  try {
    await ensureTunerrSupportsRules(api);
    const rule = buildTunerrRule(request);
    await api.upsertRule(rule);
    request.tunerrRuleId = rule.id;
    request.status = 'scheduled';
    request.lastError = null;
    request.lastErrorMessageKey = null;
    request.lastErrorMessageParams = null;
  } catch (error) {
    if (error instanceof RecordingRequestError) throw error;
    throw new RecordingRequestError(
      error instanceof TunerrError
        ? error.message
        : 'Tunerr could not be reached to schedule the recording.',
      502,
      error instanceof TunerrError ? undefined : 'm484187190108c50c01d2',
      undefined,
      error instanceof TunerrError ? 'opaque' : 'app'
    );
  }
  request.modifiedBy = approver;
  return getRepository(RecordingRequest).save(request);
};

const unverifiableRecording = () =>
  new RecordingRequestError(
    'This recording is above the age rating allowed for your account, or its rating could not be checked.',
    403
  );

const movieGuideCategories = /^(movie|film|feature film)$/i;
const tvGuideCategories =
  /^(series|tv series|tv show|television|sitcom|soap opera)$/i;
const sportsGuideCategories = /^(sports?|sports? event)$/i;
const movieGuideRatingSystem = /^(mpaa|mpa)$/i;
const tvGuideRatingSystem = /^(vchip|tv parental guidelines|us tv)$/i;

function guideRequestType(programme: GuideProgramme) {
  const movie =
    programme.categories.some((category) =>
      movieGuideCategories.test(category)
    ) ||
    programme.ratings?.some(({ system }) =>
      movieGuideRatingSystem.test(system)
    );
  const tv =
    programme.season !== undefined ||
    programme.episode !== undefined ||
    programme.categories.some((category) => tvGuideCategories.test(category)) ||
    programme.ratings?.some(({ system }) => tvGuideRatingSystem.test(system));
  const sports = programme.categories.some((category) =>
    sportsGuideCategories.test(category)
  );
  if (movie && !tv && !sports) return 'movie';
  if (tv && !movie && !sports) return 'tv';
  if (sports && !movie && !tv) return 'sports';
  return undefined;
}

const assertRecordingAllowedForUser = async (
  user: User,
  programmes: GuideProgramme[],
  kind: RecordingRequestKind,
  sports: boolean
) => {
  if (isExperienceUserAdmin(user)) return;

  if (sports) {
    const blocked = requestTypeBlockedReason(user, 'sports');
    if (blocked) throw new RecordingRequestError(blocked, 403);
    return;
  }

  const policy = await getUserVideoMaturityPolicy(user.id);
  // A repeating title rule can match future programmes with no verified rating.
  const candidates = kind === 'airing' ? programmes : [];
  const types = candidates.map(guideRequestType);
  if (!types.length || types.includes(undefined)) {
    for (const type of ['movie', 'tv', 'sports'] as const) {
      const blocked = requestTypeBlockedReason(user, type);
      if (blocked) throw new RecordingRequestError(blocked, 403);
    }
    if (policy.movie || policy.tv || policy.regionalAgeGate) {
      throw unverifiableRecording();
    }
  }

  for (const [index, programme] of candidates.entries()) {
    const type = types[index];
    if (!type) continue;
    const blocked = requestTypeBlockedReason(user, type);
    if (blocked) throw new RecordingRequestError(blocked, 403);
    if (type === 'sports') continue;
    // The guide's US rating is authoritative for this airing. A regional
    // requirement needs country-specific evidence that the guide does not supply.
    if (policy.regionalAgeGate) throw unverifiableRecording();
    const limit = policy[type];
    if (!limit) continue;
    const ratingSystem =
      type === 'movie' ? movieGuideRatingSystem : tvGuideRatingSystem;
    const ratings = (programme.ratings ?? [])
      .filter(({ system }) => ratingSystem.test(system))
      .map(({ value }) => value);
    const mediaType = type === 'movie' ? MediaType.MOVIE : MediaType.TV;
    if (!areVideoRatingsWithinLimit(ratings, limit, mediaType)) {
      throw unverifiableRecording();
    }
  }
};

export const createRecordingRequest = async (
  user: User,
  input: CreateRecordingInput,
  options: { sports?: boolean } = {}
): Promise<RecordingRequest> => {
  if (!isTunerrConfigured()) {
    throw new RecordingRequestError(
      'Live TV recording is not set up.',
      404,
      'm401a86ba5d7a9107ce9a'
    );
  }
  const snapshot = await guideIndex.get();
  if (!snapshot) {
    throw new RecordingRequestError(
      'The Live TV guide is not available yet. Try again shortly.',
      503,
      'md229ab75270903b9c485'
    );
  }

  const repository = getRepository(RecordingRequest);
  const activeCount = await repository.count({
    where: {
      requestedById: user.id,
      status: In(ACTIVE_RECORDING_STATUSES),
    },
  });
  if (activeCount >= MAX_ACTIVE_RECORDINGS_PER_USER) {
    throw new RecordingRequestError(
      `You can have up to ${MAX_ACTIVE_RECORDINGS_PER_USER} active recordings.`,
      409,
      'm05f73fd10a09b2ff6f16',
      { value0: String(MAX_ACTIVE_RECORDINGS_PER_USER) }
    );
  }

  const request = new RecordingRequest({
    requestedBy: user,
    requestedById: user.id,
    kind: input.kind,
    status: 'pending',
    mediaType: input.mediaType ?? null,
    tmdbId: input.tmdbId ?? null,
  });

  let programmes: GuideProgramme[];
  if (input.kind === 'airing') {
    const start = input.start ? new Date(input.start) : undefined;
    if (!input.channel || !start || Number.isNaN(start.getTime())) {
      throw new RecordingRequestError(
        'Choose an airing to record.',
        400,
        'me772cafb6f8e1371bf0e'
      );
    }
    const programme = findProgrammeInSnapshot(snapshot, input.channel, start);
    if (!programme || programme.stop <= new Date()) {
      throw new RecordingRequestError(
        'That airing is no longer in the guide.',
        404,
        'm4ae5c7ac2383d51a63ef'
      );
    }
    programmes = (
      snapshot.byTitle.get(normalizeGuideTitle(programme.title)) ?? []
    ).filter(
      (candidate) =>
        candidate.channel === programme.channel &&
        candidate.title === programme.title &&
        Math.abs(candidate.start.getTime() - programme.start.getTime()) <=
          AIRING_START_TOLERANCE_MS
    );
    if (!programmes.includes(programme)) programmes.push(programme);
    Object.assign(request, {
      title: programme.title,
      subTitle: programme.subTitle ?? null,
      channelId: programme.channel,
      channelName: snapshot.channelNames.get(programme.channel) ?? null,
      startsAt: programme.start,
      endsAt: programme.stop,
    });
  } else {
    const key = normalizeGuideTitle(input.title);
    const airings = snapshot.byTitle.get(key) ?? [];
    if (!key || airings.length === 0) {
      throw new RecordingRequestError(
        'That title is not in the Live TV guide.',
        404,
        'm48356a50c2e77acc3180'
      );
    }
    const channel = input.channel?.trim() || null;
    if (channel && !airings.some((airing) => airing.channel === channel)) {
      throw new RecordingRequestError(
        'That title does not air on the chosen channel.',
        400,
        'm9bdb1d27c069a1abd2af'
      );
    }
    programmes = airings.filter(
      (airing) => !channel || airing.channel === channel
    );
    Object.assign(request, {
      // Use the guide's own spelling so Tunerr's exact match succeeds.
      title: airings[0].title,
      channelId: channel,
      channelName: channel
        ? (snapshot.channelNames.get(channel) ?? null)
        : null,
    });
  }

  await assertRecordingAllowedForUser(
    user,
    programmes,
    input.kind,
    options.sports === true
  );
  const duplicate = await repository.findOne({
    where: {
      requestedById: user.id,
      kind: request.kind,
      title: request.title,
      channelId: request.channelId ?? IsNull(),
      status: In(ACTIVE_RECORDING_STATUSES),
      startsAt: request.startsAt ?? IsNull(),
    },
  });
  if (duplicate) {
    throw new RecordingRequestError(
      'You already requested this recording.',
      409,
      'm6ced96813d4150a75669'
    );
  }

  const saved = await repository.save(request);
  if (canAutoApprove(user)) {
    try {
      return await scheduleRecording(saved, user, {
        programmes,
        sports: options.sports === true,
      });
    } catch (error) {
      saved.lastError =
        error instanceof Error ? error.message.slice(0, 500) : null;
      saved.lastErrorMessageKey =
        error instanceof RecordingRequestError
          ? (error.messageKey ?? null)
          : null;
      saved.lastErrorMessageParams =
        error instanceof RecordingRequestError
          ? (error.messageParams ?? null)
          : null;
      await repository.save(saved);
      throw error;
    }
  }
  return saved;
};

export const declineRecording = async (
  request: RecordingRequest,
  manager: User
) => {
  if (request.status !== 'pending') {
    throw new RecordingRequestError(
      'Only pending recordings can be declined.',
      409,
      'm1de79f3bc0de64ba4afe'
    );
  }
  request.status = 'declined';
  request.modifiedBy = manager;
  return getRepository(RecordingRequest).save(request);
};

export const cancelRecording = async (
  request: RecordingRequest,
  user: User
) => {
  if (!ACTIVE_RECORDING_STATUSES.includes(request.status)) {
    throw new RecordingRequestError(
      'This recording is no longer active.',
      409,
      'm0e5a66a83359829dcc09'
    );
  }
  if (request.tunerrRuleId) {
    try {
      await apiFor().deleteRule(request.tunerrRuleId);
    } catch (error) {
      throw new RecordingRequestError(
        error instanceof TunerrError
          ? error.message
          : 'Tunerr could not be reached to cancel the recording.',
        502,
        error instanceof TunerrError ? undefined : 'm14033cffcb159b9f43be',
        undefined,
        error instanceof TunerrError ? 'opaque' : 'app'
      );
    }
  }
  request.status = 'cancelled';
  request.modifiedBy = user;
  return getRepository(RecordingRequest).save(request);
};

let syncing = false;

/**
 * Updates scheduled recordings from Tunerr's rule history, re-creates rules
 * removed in Tunerr, and removes rules for finished single airings.
 */
export const syncRecordings = async (): Promise<void> => {
  if (syncing || !isTunerrConfigured()) return;
  syncing = true;
  try {
    const repository = getRepository(RecordingRequest);
    const requests = await repository.find({
      where: { status: In(['scheduled', 'recording']) },
    });
    if (requests.length === 0) return;

    const api = apiFor();
    const [ruleset, history] = await Promise.all([
      api.getRules(),
      api.getRuleHistory(),
    ]);
    const ruleIds = new Set(ruleset.rules.map((rule) => rule.id));
    const now = new Date();

    for (const request of requests) {
      const ruleId = request.tunerrRuleId ?? tunerrRuleId(request.id);
      const match = history.matches.find((entry) => entry.rule_id === ruleId);
      const update = nextRecordingStatus(request, match, now);

      if (!update.removeRule && !ruleIds.has(ruleId)) {
        await api.upsertRule(buildTunerrRule(request));
      }
      if (update.removeRule && ruleIds.has(ruleId)) {
        await api.deleteRule(ruleId);
      }

      request.status = update.status ?? request.status;
      request.completedCount = update.completedCount;
      request.failedCount = update.failedCount;
      if (update.lastError !== undefined) request.lastError = update.lastError;
      if (update.lastErrorMessageKey !== undefined) {
        request.lastErrorMessageKey = update.lastErrorMessageKey;
      }
      if (update.lastErrorMessageParams !== undefined) {
        request.lastErrorMessageParams = update.lastErrorMessageParams;
      }
      request.lastCheckedAt = now;
      await repository.save(request);
    }
  } catch (error) {
    logger.warn('Live TV recording sync failed', {
      label: 'Live TV',
      errorMessage: error instanceof Error ? error.message : String(error),
    });
  } finally {
    syncing = false;
  }
};
