import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readYouPageSetting,
  seesWholeYouPage,
  YOU_SECTIONS,
  youPageSetting,
  youPageView,
} from '../src/youPage.ts';

const everything = Object.fromEntries(YOU_SECTIONS.map((s) => [s, true]));
const MEMBER = 32; // Request
const ADMIN = 2;
const MANAGE_SETTINGS = 4;

test('everything shows when the file says nothing', () => {
  for (const value of [undefined, null, {}, [], 'hide', 7])
    assert.deepEqual(youPageView(value, MEMBER), {
      page: true,
      sections: everything,
    });
});

test('people who are not admins lose only the hidden sections', () => {
  const view = youPageView(
    { hideSections: ['appearance', 'play', 'more'] },
    MEMBER
  );
  assert.equal(view.page, true);
  assert.deepEqual(view.sections, {
    ...everything,
    appearance: false,
    play: false,
    more: false,
  });
});

test('hiding the page hides it for people who are not admins', () => {
  assert.equal(youPageView({ hidePage: true }, MEMBER).page, false);
  assert.equal(youPageView({ hidePage: true }, undefined).page, false);
  // only a real true hides it
  assert.equal(youPageView({ hidePage: 'yes' }, MEMBER).page, true);
  assert.equal(youPageView({ hidePage: 1 }, MEMBER).page, true);
});

test('admins always see the whole page, while Manage Settings respects hidden sections', () => {
  const all = {
    hidePage: true,
    hideSections: [...YOU_SECTIONS],
  };
  for (const permissions of [ADMIN, ADMIN | MEMBER])
    assert.deepEqual(youPageView(all, permissions), {
      page: true,
      sections: everything,
    });
  for (const permissions of [
    MANAGE_SETTINGS,
    MANAGE_SETTINGS | MEMBER,
    MEMBER,
    0,
    8,
    -2,
    2.5,
    '2',
    null,
    undefined,
  ])
    assert.equal(seesWholeYouPage(permissions), false, String(permissions));
  // large permission sets keep the admin bit
  assert.equal(seesWholeYouPage(2 ** 40 + ADMIN), true);
});

test('unknown or malformed section names are ignored', () => {
  assert.deepEqual(
    readYouPageSetting({
      hideSections: ['requesting', 'nope', 3, null, 'requesting'],
    }),
    { hidePage: false, hideSections: ['requesting'] }
  );
  assert.deepEqual(readYouPageSetting({ hideSections: 'appearance' }), {
    hidePage: false,
    hideSections: [],
  });
});

test('the saved value is left out when everything shows', () => {
  assert.equal(youPageSetting(false, []), undefined);
  assert.deepEqual(youPageSetting(true, []), { hidePage: true });
  // saved in the page's order, once each
  assert.deepEqual(youPageSetting(false, ['more', 'appearance', 'more']), {
    hideSections: ['appearance', 'more'],
  });
  assert.deepEqual(youPageSetting(true, ['importLists']), {
    hidePage: true,
    hideSections: ['importLists'],
  });
  // what it saves reads back the same
  const saved = youPageSetting(true, ['play', 'requestLimits']);
  assert.deepEqual(readYouPageSetting(saved), {
    hidePage: true,
    hideSections: ['play', 'requestLimits'],
  });
});
