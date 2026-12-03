import { expect, test } from '@playwright/test';
import { openPhoneSections } from './phoneSections';
import { testAppPath } from './testAppPath';

const locale = (process.env.LUMEN_CARD_TITLE_LOCALE ?? 'en') as
  'en' | 'fr' | 'ar';

const description = {
  en: 'Show titles under posters for movies, series, music and books. Account Settings has a choice per type.',
  fr: 'Afficher les titres sous les affiches de films, séries, musique et livres. Les paramètres du compte permettent de choisir pour chaque type.',
  ar: 'اعرض العناوين أسفل ملصقات الأفلام والمسلسلات والموسيقى والكتب. يمكنك اختيار إعداد مستقل لكل نوع من إعدادات الحساب.',
} as const;

test('account title-view switch explains its shared preference in the saved locale', async ({
  page,
}, info) => {
  const captureDir = process.env.LUMEN_VISUAL_CAPTURE_DIR;
  await page.route('**/lumen-config.json', (route) =>
    route.fulfill({ json: {} })
  );
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: {
          id: 1,
          displayName: 'Fixture User',
          permissions: 2,
          settings: { cardTextVisibilityMovie: 'always' },
        },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    if (path === '/settings/public')
      return route.fulfill({ json: { applicationTitle: 'SeerrNG' } });
    return route.fulfill({ json: [] });
  });

  await page.goto(testAppPath('/me'));
  await openPhoneSections(page);
  await openPhoneSections(page);
  const expected = description[locale];
  // the explanation is the shared setting row's help line (settings overhaul
  // step 5), right under the switch's label
  const row = page.locator('.setting-row', { hasText: expected });
  const toggle = row.getByRole('switch');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await expect(row.locator('.setting-row-help')).toHaveText(expected);
  if (captureDir && ['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: `${captureDir}/${locale}/account-title-view-${info.project.name}.png`,
      fullPage: true,
      animations: 'disabled',
    });
});
