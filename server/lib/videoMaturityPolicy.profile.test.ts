import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';

import type TheMovieDb from '@server/api/themoviedb';
import type { TmdbMovieDetails } from '@server/api/themoviedb/interfaces';
import { MediaType } from '@server/constants/media';
import { getRepository } from '@server/datasource';
import { User } from '@server/entity/User';
import { UserSettings } from '@server/entity/UserSettings';
import { getContentRestriction } from '@server/lib/contentRestriction';
import { makeTemplateFeatures } from '@server/lib/lumenExperience';
import { getSettings } from '@server/lib/settings';
import {
  filterVideoResultsByMaturityPolicy,
  getUserVideoMaturityPolicy,
  isVideoAllowedByMaturityPolicy,
} from '@server/lib/videoMaturityPolicy';
import { setupTestDb } from '@server/test/db';

const ratedMovie = (certification: string) =>
  ({
    release_dates: {
      results: [{ iso_3166_1: 'US', release_dates: [{ certification }] }],
    },
  }) as TmdbMovieDetails;

describe('effective age rating with experience profiles', () => {
  setupTestDb();
  let previousExperience: ReturnType<typeof getSettings>['lumenExperience'];
  let previousAgeGate: ReturnType<typeof getSettings>['main']['ageGate'];
  let member: User;
  let admin: User;

  const useKidsProfile = () => {
    getSettings().lumenExperience = {
      profiles: [
        {
          id: 'kids-p',
          name: 'Kids',
          basedOn: 'kids',
          features: makeTemplateFeatures('kids'),
          settings: { hidden: [], defaults: {} },
        },
      ],
      defaultProfileId: 'kids-p',
      assignments: {},
    };
  };

  beforeEach(async () => {
    previousExperience = getSettings().lumenExperience;
    previousAgeGate = getSettings().main.ageGate;
    member = await getRepository(User).findOneByOrFail({
      email: 'friend@seerr.dev',
    });
    admin = await getRepository(User).findOneByOrFail({
      email: 'admin@seerr.dev',
    });
  });

  afterEach(() => {
    getSettings().lumenExperience = previousExperience;
    getSettings().main.ageGate = previousAgeGate;
  });

  it('applies the profile limit to members and never to admins', async () => {
    useKidsProfile();
    assert.deepEqual(await getUserVideoMaturityPolicy(member.id), {
      movie: 'PG',
      tv: 'TV-PG',
    });
    assert.deepEqual(await getUserVideoMaturityPolicy(admin.id), {
      movie: null,
      tv: null,
    });
    assert.deepEqual(
      getContentRestriction(member)?.maxMovieCertification,
      'PG'
    );
    assert.equal(getContentRestriction(admin), undefined);
  });

  it('uses the strictest of the age gate, the personal limit and the profile', async () => {
    useKidsProfile();
    const settingsRepository = getRepository(UserSettings);
    const stored =
      (await settingsRepository.findOne({
        where: { user: { id: member.id } },
      })) ?? new UserSettings({ user: member });
    const previousMovie = stored.movieMaturityRatingLimit;
    stored.movieMaturityRatingLimit = 'G';
    await settingsRepository.save(stored);
    try {
      const policy = await getUserVideoMaturityPolicy(member.id);
      assert.equal(policy.movie, 'G');
      assert.equal(policy.tv, 'TV-PG');
    } finally {
      stored.movieMaturityRatingLimit = previousMovie ?? null;
      await settingsRepository.save(stored);
    }

    getSettings().lumenExperience = {
      profiles: [],
      defaultProfileId: '',
      assignments: {},
    };
    getSettings().main.ageGate = {
      defaultRestricted: true,
      maxMovieCertification: 'PG-13',
      maxTvCertification: 'TV-Y7',
      certificationCountry: 'US',
    };
    assert.deepEqual(await getUserVideoMaturityPolicy(member.id), {
      movie: 'PG-13',
      tv: 'TV-Y7',
    });
    // a looser profile never loosens the age gate
    const loose = makeTemplateFeatures('standard');
    loose.contentRating = { maxMovie: 'NC-17', maxTv: 'TV-MA' };
    getSettings().lumenExperience = {
      profiles: [
        {
          id: 'loose',
          name: 'Loose',
          basedOn: 'standard',
          features: loose,
          settings: { hidden: [], defaults: {} },
        },
      ],
      defaultProfileId: 'loose',
      assignments: {},
    };
    assert.deepEqual(await getUserVideoMaturityPolicy(member.id), {
      movie: 'PG-13',
      tv: 'TV-Y7',
    });
  });

  it('keeps regional age ratings separate from US maturity limits', async () => {
    getSettings().main.ageGate = {
      defaultRestricted: true,
      maxMovieCertification: 'PG',
      maxTvCertification: 'TV-PG',
      certificationCountry: 'CA',
    };
    const canadianMovie = {
      release_dates: {
        results: [
          { iso_3166_1: 'CA', release_dates: [{ certification: 'PG' }] },
        ],
      },
    } as TmdbMovieDetails;
    const regional = await getUserVideoMaturityPolicy(member.id);
    assert.equal(regional.movie, null);
    assert.equal(regional.regionalAgeGate?.certificationCountry, 'CA');
    assert.equal(
      isVideoAllowedByMaturityPolicy(canadianMovie, MediaType.MOVIE, regional),
      true
    );

    useKidsProfile();
    const combined = await getUserVideoMaturityPolicy(member.id);
    assert.equal(combined.movie, 'PG');
    assert.equal(
      isVideoAllowedByMaturityPolicy(canadianMovie, MediaType.MOVIE, combined),
      false
    );
  });

  it('leaves titles above the profile limit out of lists for members', async () => {
    useKidsProfile();
    const tmdb = {
      getMovie: async ({ movieId }: { movieId: number }) =>
        ratedMovie(movieId === 1 ? 'PG' : 'R'),
    } as unknown as TheMovieDb;
    const items = [{ id: 1 }, { id: 2 }];
    assert.deepEqual(
      await filterVideoResultsByMaturityPolicy(
        tmdb,
        await getUserVideoMaturityPolicy(member.id),
        MediaType.MOVIE,
        items
      ),
      [{ id: 1 }]
    );
    assert.deepEqual(
      await filterVideoResultsByMaturityPolicy(
        tmdb,
        await getUserVideoMaturityPolicy(admin.id),
        MediaType.MOVIE,
        items
      ),
      items
    );
  });
});
