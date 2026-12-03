import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPERIENCE_REQUEST_TYPE_KEYS,
  getEffectiveProfileContentRating,
  isRequestTypeAllowedByExperience,
  makeTemplateFeatures,
  mediaTypeToExperienceRequestType,
  resolveLumenExperienceForUser,
  strictestMovieRatingLimit,
  strictestTvRatingLimit,
  validateAndNormalizeLumenExperience,
  type LumenExperienceConfig,
} from './lumenExperience';
import { Permission } from './permissions';

const member = (id: number) => ({ id, permissions: Permission.REQUEST });
const admin = { id: 1, permissions: Permission.ADMIN };

const kidsFeatures = makeTemplateFeatures('kids');
kidsFeatures.requestTypes.music = false;
kidsFeatures.requestTypes.magazine = false;
const teenFeatures = makeTemplateFeatures('standard');
teenFeatures.contentRating = { maxMovie: 'PG-13', maxTv: 'TV-14' };
teenFeatures.requestTypes.adult = false;
teenFeatures.requestTypes.software = false;

const sampleConfig: LumenExperienceConfig = {
  profiles: [
    {
      id: 'kids-p',
      name: 'Kids',
      basedOn: 'kids',
      features: kidsFeatures,
      settings: { hidden: [], defaults: {} },
    },
    {
      id: 'teen-p',
      name: 'Teen',
      basedOn: 'standard',
      features: teenFeatures,
      settings: { hidden: [], defaults: {} },
    },
  ],
  defaultProfileId: 'teen-p',
  assignments: {
    '2': { profileId: 'kids-p', source: 'invite' },
    '4': { profileId: 'kids' },
  },
};

test('strictest rating helpers pick the lowest ceiling and ignore unset or unknown values', () => {
  assert.equal(strictestMovieRatingLimit('PG-13', 'PG'), 'PG');
  assert.equal(strictestMovieRatingLimit('PG', 'R'), 'PG');
  assert.equal(strictestMovieRatingLimit(null, 'G'), 'G');
  assert.equal(strictestMovieRatingLimit('PG-13', undefined), 'PG-13');
  assert.equal(strictestMovieRatingLimit('XYZ', 'R'), 'R');
  assert.equal(strictestMovieRatingLimit(null, null), null);

  assert.equal(strictestTvRatingLimit('TV-14', 'TV-PG'), 'TV-PG');
  assert.equal(strictestTvRatingLimit('TV-Y7', 'TV-MA'), 'TV-Y7');
  assert.equal(strictestTvRatingLimit(undefined, 'TV-G'), 'TV-G');
  assert.equal(strictestTvRatingLimit('TV-14', null), 'TV-14');
  assert.equal(strictestTvRatingLimit(null, null), null);
});

test('the Kids template limits ratings and blocks adult, sports and software requests', () => {
  const kids = makeTemplateFeatures('kids');
  assert.deepEqual(kids.contentRating, { maxMovie: 'PG', maxTv: 'TV-PG' });
  assert.equal(kids.requestTypes.adult, false);
  assert.equal(kids.requestTypes.sports, false);
  assert.equal(kids.requestTypes.software, false);
  assert.equal(kids.requestTypes.movie, true);
  assert.equal(kids.requestTypes.tv, true);
  // Kids starts from the Simple menu
  const simple = makeTemplateFeatures('simple');
  assert.deepEqual(kids.menu, simple.menu);
  // Simple keeps today's behaviour: no rating limit, every type allowed
  assert.deepEqual(simple.contentRating, {});
  for (const key of EXPERIENCE_REQUEST_TYPE_KEYS) {
    assert.equal(simple.requestTypes[key], true);
  }
});

test('effective profile rating resolves assigned, template-assigned and default profiles; admins are unrestricted', () => {
  assert.deepEqual(getEffectiveProfileContentRating(sampleConfig, member(2)), {
    maxMovie: 'PG',
    maxTv: 'TV-PG',
  });
  assert.deepEqual(getEffectiveProfileContentRating(sampleConfig, member(3)), {
    maxMovie: 'PG-13',
    maxTv: 'TV-14',
  });
  assert.deepEqual(getEffectiveProfileContentRating(sampleConfig, member(4)), {
    maxMovie: 'PG',
    maxTv: 'TV-PG',
  });
  assert.deepEqual(getEffectiveProfileContentRating(sampleConfig, admin), {});
  const view = resolveLumenExperienceForUser(sampleConfig, member(4));
  assert.equal(view.profileId, 'kids');
  assert.equal(view.profileName, 'Kids');
});

test('request types are enforced for members and never for admins', () => {
  assert.equal(EXPERIENCE_REQUEST_TYPE_KEYS.length, 9);
  const allowed = (key: (typeof EXPERIENCE_REQUEST_TYPE_KEYS)[number]) =>
    isRequestTypeAllowedByExperience(sampleConfig, member(2), key);
  assert.equal(allowed('movie'), true);
  assert.equal(allowed('tv'), true);
  assert.equal(allowed('book'), true);
  assert.equal(allowed('music'), false);
  assert.equal(allowed('magazine'), false);
  assert.equal(allowed('sports'), false);
  assert.equal(allowed('adult'), false);
  assert.equal(allowed('software'), false);
  assert.equal(
    isRequestTypeAllowedByExperience(sampleConfig, member(3), 'sports'),
    true
  );
  for (const key of EXPERIENCE_REQUEST_TYPE_KEYS) {
    assert.equal(
      isRequestTypeAllowedByExperience(sampleConfig, admin, key),
      true
    );
  }
  // No profiles configured: nothing is blocked
  assert.equal(
    isRequestTypeAllowedByExperience(
      { profiles: [], defaultProfileId: '', assignments: {} },
      member(2),
      'adult'
    ),
    true
  );
  assert.equal(mediaTypeToExperienceRequestType('tv' as never), 'tv');
});

test('validation keeps assignment source and uses fixed allow-lists for ratings, request types and sources', () => {
  const profile = {
    id: 'kids-p',
    name: 'Kids',
    basedOn: 'kids',
    features: makeTemplateFeatures('kids'),
    settings: { hidden: [], defaults: {} },
  };
  const users = new Set([2, 3]);
  const saved = validateAndNormalizeLumenExperience(
    {
      profiles: [profile],
      defaultProfileId: 'kids-p',
      assignments: {
        '2': { profileId: 'kids-p', source: 'invite' },
        '3': { profileId: 'simple', source: 'admin' },
      },
    },
    users
  );
  assert.equal(saved.assignments['2'].source, 'invite');
  assert.equal(saved.assignments['3'].source, 'admin');
  assert.deepEqual(saved.profiles[0].features.contentRating, {
    maxMovie: 'PG',
    maxTv: 'TV-PG',
  });

  type Body = {
    profiles: {
      features: {
        contentRating: Record<string, unknown>;
        requestTypes: Record<string, unknown>;
      };
    }[];
    assignments: Record<string, Record<string, unknown>>;
  };
  const reject = (mutate: (body: Body) => void) => {
    const body = structuredClone({
      profiles: [profile],
      defaultProfileId: 'kids-p',
      assignments: { '2': { profileId: 'kids-p' } },
    }) as unknown as Body;
    mutate(body);
    assert.throws(() => validateAndNormalizeLumenExperience(body, users));
  };
  reject((body) => {
    body.assignments['2'].source = 'perm-sync';
  });
  reject((body) => {
    body.profiles[0].features.contentRating.maxMovie = 'NC-99';
  });
  reject((body) => {
    body.profiles[0].features.contentRating.maxTv = 'R';
  });
  reject((body) => {
    body.profiles[0].features.contentRating.maxAnime = 'PG';
  });
  reject((body) => {
    body.profiles[0].features.requestTypes.games = false;
  });
  reject((body) => {
    body.profiles[0].features.requestTypes.movie = 'no';
  });
});
