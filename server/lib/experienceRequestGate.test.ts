import { MediaType } from '@server/constants/media';
import { MEDIA_CATEGORY_KEYS } from '@server/constants/mediaCategories';
import {
  existingRequestExperienceBlock,
  isRequestTypeBlockedForUser,
  mediaCategoryToExperienceRequestType,
  requestTypeBlockedMessage,
  requestTypeBlockedReason,
} from '@server/lib/experienceRequestGate';
import {
  EXPERIENCE_REQUEST_TYPE_KEYS,
  makeTemplateFeatures,
} from '@server/lib/lumenExperience';
import { Permission } from '@server/lib/permissions';
import { getSettings } from '@server/lib/settings';
import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';

let previous: ReturnType<typeof getSettings>['lumenExperience'];

beforeEach(() => {
  previous = getSettings().lumenExperience;
  const kids = makeTemplateFeatures('kids');
  kids.requestTypes.music = false;
  getSettings().lumenExperience = {
    profiles: [
      {
        id: 'kids-p',
        name: 'Kids',
        basedOn: 'kids',
        features: kids,
        settings: { hidden: [], defaults: {} },
      },
    ],
    defaultProfileId: 'kids-p',
    assignments: {},
  };
});

afterEach(() => {
  getSettings().lumenExperience = previous;
});

test('the gate refuses blocked types for members with a plain message and never for admins', () => {
  const member = { id: 5, permissions: Permission.REQUEST };
  const admin = { id: 1, permissions: Permission.ADMIN };

  assert.equal(
    requestTypeBlockedReason(member, 'music'),
    'Your profile does not allow requesting music.'
  );
  assert.equal(
    requestTypeBlockedReason(member, 'software'),
    'Your profile does not allow requesting games or software.'
  );
  assert.equal(isRequestTypeBlockedForUser(member, 'sports'), true);
  assert.equal(requestTypeBlockedReason(member, 'movie'), undefined);
  assert.equal(requestTypeBlockedReason(member, 'book'), undefined);
  for (const key of EXPERIENCE_REQUEST_TYPE_KEYS) {
    assert.equal(requestTypeBlockedReason(admin, key), undefined);
    assert.match(requestTypeBlockedMessage(key), /^Your profile does not/);
  }
  // signed-out callers are refused elsewhere; the gate never grants
  assert.equal(requestTypeBlockedReason(undefined, 'adult'), undefined);
});

test('every media category maps to a request type', () => {
  for (const category of MEDIA_CATEGORY_KEYS) {
    assert.ok(
      EXPERIENCE_REQUEST_TYPE_KEYS.includes(
        mediaCategoryToExperienceRequestType(category)
      )
    );
  }
  assert.equal(mediaCategoryToExperienceRequestType('audiobook'), 'book');
  assert.equal(mediaCategoryToExperienceRequestType('ebook'), 'book');
  assert.equal(mediaCategoryToExperienceRequestType('retro'), 'software');
  assert.equal(mediaCategoryToExperienceRequestType('adult'), 'adult');
});

test('persisted work honors owner restrictions unless an administrator authorizes it', async () => {
  const member = { id: 5, permissions: Permission.REQUEST };
  const manager = { id: 6, permissions: Permission.MANAGE_REQUESTS };
  const admin = { id: 1, permissions: Permission.ADMIN };
  assert.equal(
    await existingRequestExperienceBlock(member, manager, MediaType.MUSIC),
    requestTypeBlockedMessage('music')
  );
  assert.equal(
    await existingRequestExperienceBlock(member, admin, MediaType.MUSIC),
    undefined
  );
});
