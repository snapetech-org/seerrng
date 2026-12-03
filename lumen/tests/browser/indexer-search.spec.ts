import { expect, test } from '@playwright/test';
import { openMainNavigation } from './mainNavigation';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const appPath = (path: string) => `${mount}${path}`;
const introByLocale = {
  en: 'Search releases in your Prowlarr indexers across every SeerrNG media category.',
  fr: 'Recherchez des sorties dans vos indexeurs Prowlarr, dans toutes les catégories de médias de SeerrNG.',
  ar: 'ابحث عن إصدارات في مواقع الفهرسة لديك على Prowlarr ضمن جميع فئات الوسائط في SeerrNG.',
} as const;
const categoryEmptyByLocale = {
  en: 'No enabled media categories are available to this account.',
  fr: 'Aucune catégorie de média activée n’est disponible pour ce compte.',
  ar: 'لا تتوفر لهذا الحساب فئات وسائط مفعّلة.',
} as const;
const indexerMenuByLocale = {
  en: 'Indexer Search',
  fr: 'Recherche d’indexeurs',
  ar: 'البحث عن المفهرسات',
} as const;
const moreNavigationByLocale = {
  en: 'More navigation',
  fr: 'Plus de navigation',
  ar: 'المزيد من عناصر التنقل',
} as const;
const openIndexerByLocale = {
  en: 'Open Indexer Search',
  fr: 'Ouvrir Recherche d’indexeurs',
  ar: 'فتح البحث عن المفهرسات',
} as const;
const savedLocale = ['en', 'fr', 'ar'].includes(
  process.env.LUMEN_INDEXER_LOCALE ?? ''
)
  ? (process.env.LUMEN_INDEXER_LOCALE as keyof typeof introByLocale)
  : 'en';

test('Indexer Search is reachable from the permission-aware mobile You menu', async ({
  page,
}) => {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    return route.fulfill({
      json:
        path === '/auth/me'
          ? { id: 1, displayName: 'Operator', permissions: 16 }
          : path === '/user/1/settings/main'
            ? { locale: savedLocale }
            : path === '/settings/public'
              ? { mediaServerType: 1 }
              : path === '/indexer-search/configuration'
                ? { configured: true, categories: [] }
                : {},
    });
  });

  // tool shortcuts left the You page (settings overhaul step 4): the
  // permission-aware main navigation (sidebar, or the More tab on phones and
  // tablets) keeps Indexer Search one tap away
  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await expect(
    page.getByRole('link', {
      name: openIndexerByLocale[savedLocale],
      exact: true,
    })
  ).toHaveCount(0);
  const link = (
    await openMainNavigation(page, moreNavigationByLocale[savedLocale])
  ).getByRole('link', {
    name: indexerMenuByLocale[savedLocale],
    exact: true,
  });
  await expect(link).toBeVisible();
  await link.click();
  await expect(page).toHaveURL(/\/indexer-search$/);
  await expect(
    page.getByText(categoryEmptyByLocale[savedLocale], { exact: true })
  ).toBeVisible();
  if (process.env.LUMEN_CAPTURE_MODE !== 'baseline')
    await expect(
      page.getByText(introByLocale[savedLocale], { exact: true })
    ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
  const captureDir = process.env.LUMEN_VISUAL_CAPTURE_DIR;
  if (captureDir && ['desktop', 'iphone'].includes(test.info().project.name))
    await page.screenshot({
      path: `${captureDir}/indexer-no-categories-${process.env.LUMEN_CAPTURE_MODE === 'baseline' ? 'baseline' : 'candidate'}-${test.info().project.name}.png`,
      fullPage: true,
    });
});

test('Indexer Search is absent from the You menu without permission', async ({
  page,
}) => {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) =>
    route.fulfill({
      json: new URL(route.request().url()).pathname.endsWith('/auth/me')
        ? { id: 1, displayName: 'Viewer', permissions: 32 }
        : {},
    })
  );

  await page.goto(appPath('/me'));
  await openPhoneSections(page);
  await expect(
    page.getByRole('link', { name: 'Open Indexer Search', exact: true })
  ).toHaveCount(0);
});

test('unconfigured Prowlarr state exposes settings only to administrators', async ({
  page,
}, info) => {
  const baseline = process.env.LUMEN_CAPTURE_MODE === 'baseline';
  const locale = ['en', 'fr', 'ar'].includes(
    process.env.LUMEN_INDEXER_LOCALE ?? ''
  )
    ? (process.env.LUMEN_INDEXER_LOCALE as 'en' | 'fr' | 'ar')
    : 'en';
  const configureLabels = {
    en: 'Open Prowlarr settings',
    fr: 'Ouvrir les paramètres Prowlarr',
    ar: 'افتح إعدادات Prowlarr',
  } as const;
  const connectionLabels = {
    en: 'Prowlarr is not connected.',
    fr: "Prowlarr n'est pas connecté.",
    ar: 'Prowlarr غير متصل.',
  } as const;
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Administrator', permissions: 2 },
      });
    if (path === '/indexer-search/configuration')
      return route.fulfill({ json: { configured: false, categories: [] } });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/indexer-search'));
  await expect(
    page.getByText(connectionLabels[locale], { exact: true })
  ).toBeVisible();
  await expect(
    page.getByText(introByLocale[locale], { exact: true })
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
  const settingsLink = page.getByRole('link', {
    name: configureLabels[locale],
    exact: true,
  });
  if (baseline) await expect(settingsLink).toHaveCount(0);
  else {
    await expect(settingsLink).toBeVisible();
    await expect(settingsLink).toHaveAttribute(
      'href',
      appPath('/admin/prowlarr')
    );
  }
  const captureDir = process.env.LUMEN_VISUAL_CAPTURE_DIR;
  if (captureDir && ['desktop', 'iphone'].includes(info.project.name))
    await page.screenshot({
      path: `${captureDir}/indexer-unconfigured-${baseline ? 'baseline' : 'candidate'}-${info.project.name}.png`,
      fullPage: true,
    });
});

test('Indexer Search does not expose Prowlarr settings to request managers', async ({
  page,
}) => {
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Requester', permissions: 16 },
      });
    if (path === '/indexer-search/configuration')
      return route.fulfill({ json: { configured: false, categories: [] } });
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/indexer-search'));
  await expect(
    page.getByText('Prowlarr is not connected.', { exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', {
      name:
        process.env.LUMEN_INDEXER_LOCALE === 'fr'
          ? 'Ouvrir les paramètres Prowlarr'
          : process.env.LUMEN_INDEXER_LOCALE === 'ar'
            ? 'افتح إعدادات Prowlarr'
            : 'Open Prowlarr settings',
      exact: true,
    })
  ).toHaveCount(0);
});

test('indexer search honors enabled categories, submitted pagination and one-use handoff', async ({
  page,
}) => {
  const searches: unknown[] = [];
  const handoffs: unknown[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Operator', permissions: 16 },
      });
    if (path === '/indexer-search/configuration')
      return route.fulfill({
        json: {
          configured: true,
          showIndexerDetails: true,
          categories: [
            { category: 'ebook', categoryIds: [7020], enabled: true },
            { category: 'adult', categoryIds: [6000], enabled: false },
          ],
        },
      });
    if (path === '/indexer-search/search') {
      const body = route.request().postDataJSON();
      searches.push(body);
      return route.fulfill({
        json: {
          limit: 50,
          hasMore: body.offset === 0,
          results: [
            {
              title: body.offset ? 'Second Result' : 'First Result',
              indexer: 'Example Indexer',
              protocol: 'usenet',
              size: 512,
              infoUrl: 'https://example.test/info',
              grabs: body.offset ? null : 12,
              seeders: body.offset ? null : 3,
              leechers: body.offset ? null : 1,
              publishDate: body.offset ? null : '2026-11-01T00:00:00.000Z',
              categories: body.offset ? [] : [{ id: 7000, name: 'Books' }],
              grabId: body.offset
                ? null
                : 'df924acb-ad33-490f-a44e-150b0e7d6985',
            },
            ...(!body.offset
              ? [
                  {
                    title: 'Large Result',
                    indexer: 'Example Indexer',
                    protocol: 'usenet',
                    size: 1.5 * 1024 ** 3,
                    infoUrl: null,
                    grabs: null,
                    seeders: null,
                    leechers: null,
                    publishDate: null,
                    categories: [],
                    grabId: null,
                  },
                ]
              : []),
          ],
        },
      });
    }
    if (path === '/indexer-search/grab') {
      handoffs.push(route.request().postDataJSON());
      return route.fulfill({ status: 202, json: { submitted: true } });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/indexer-search?category=adult&query=Dune'));
  await expect(
    page.getByRole('combobox', { name: 'Media category' })
  ).toHaveValue('ebook');
  await expect(page.getByRole('option', { name: 'Adult' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Search indexers' }).click();
  await expect(page.getByText('First Result')).toBeVisible();
  await expect(page.getByRole('listitem').nth(0)).toContainText('512 B');
  await expect(page.getByRole('listitem').nth(1)).toContainText('1.5 GB');
  if (['iphone', 'android'].includes(test.info().project.name))
    expect(
      (await page.getByRole('listitem').nth(0).locator('b').boundingBox())
        ?.width ?? 0
    ).toBeGreaterThan(70);
  await expect(page.getByText('Example Indexer').first()).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Open indexer details' })
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);
  const captureDir = process.env.LUMEN_VISUAL_CAPTURE_DIR;
  if (captureDir && ['desktop', 'iphone'].includes(test.info().project.name))
    await page.screenshot({
      path: `${captureDir}/indexer-results-${test.info().project.name}.png`,
      fullPage: true,
    });
  const navClearance = await page.evaluate(() => {
    window.scrollTo(0, document.documentElement.scrollHeight);
    const action = [...document.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Load more results')
    );
    const nav = document.querySelector('.tabbar');
    return {
      scrollHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
      actionBottom: action?.getBoundingClientRect().bottom,
      navTop: nav?.getBoundingClientRect().top,
    };
  });
  if (['iphone', 'android'].includes(test.info().project.name))
    expect(
      navClearance.actionBottom ?? Number.POSITIVE_INFINITY
    ).toBeLessThanOrEqual(navClearance.navTop ?? -1);
  await page
    .getByRole('searchbox', { name: 'Search terms' })
    .fill('Next query');
  await page.getByRole('button', { name: 'Load more results' }).click();
  await expect(page.getByText('Second Result')).toBeVisible();
  expect(searches).toEqual([
    { category: 'ebook', query: 'Dune', offset: 0 },
    { category: 'ebook', query: 'Dune', offset: 50 },
  ]);
  await page.getByRole('button', { name: 'Send to downloader' }).click();
  await expect(
    page.getByText('Sent to Prowlarr’s configured download client.')
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Send to downloader' })
  ).toHaveCount(0);
  expect(handoffs).toEqual([
    { grabId: 'df924acb-ad33-490f-a44e-150b0e7d6985' },
  ]);
});

test('changing indexer category clears stale results and is disabled while searching', async ({
  page,
}) => {
  const searches: unknown[] = [];
  let completeSearch!: () => void;
  const searchGate = new Promise<void>((resolve) => {
    completeSearch = resolve;
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Operator', permissions: 16 },
      });
    if (path === '/indexer-search/configuration')
      return route.fulfill({
        json: {
          configured: true,
          categories: [
            { category: 'movie', categoryIds: [2000], enabled: true },
            { category: 'tv', categoryIds: [5000], enabled: true },
          ],
        },
      });
    if (path === '/indexer-search/search') {
      const body = route.request().postDataJSON();
      searches.push(body);
      if (body.category === 'movie') {
        await searchGate;
      }
      return route.fulfill({
        json: {
          limit: 50,
          hasMore: false,
          results: [
            {
              title: `${body.category} result`,
              protocol: 'usenet',
              size: null,
              seeders: null,
              leechers: null,
              grabs: null,
              publishDate: null,
              infoUrl: null,
              grabId: null,
              categories: [],
            },
          ],
        },
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/indexer-search'));
  const category = page.getByRole('combobox', { name: 'Media category' });
  await page.getByRole('searchbox', { name: 'Search terms' }).fill('Dune');
  await page.getByRole('button', { name: 'Search indexers' }).click();
  await expect(category).toBeDisabled();
  const query = page.getByRole('searchbox', { name: 'Search terms' });
  const baseline = process.env.LUMEN_CAPTURE_MODE === 'baseline';
  if (baseline) await expect(query).toBeEnabled();
  else await expect(query).toBeDisabled();
  const captureDir = process.env.LUMEN_VISUAL_CAPTURE_DIR;
  if (captureDir && ['desktop', 'iphone'].includes(test.info().project.name))
    await page.screenshot({
      path: `${captureDir}/indexer-searching-${baseline ? 'baseline' : 'candidate'}-${test.info().project.name}.png`,
      fullPage: true,
    });
  completeSearch();
  await expect(page.getByText('movie result')).toBeVisible();
  await expect(category).toBeEnabled();
  await expect(query).toBeEnabled();

  await category.selectOption('tv');
  await expect(page.getByText('movie result')).toHaveCount(0);
  await expect(page.getByText('Results returned by Prowlarr: 1.')).toHaveCount(
    0
  );
  await expect(
    page.getByRole('button', { name: 'Load more results' })
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Search indexers' }).click();
  await expect(page.getByText('tv result')).toBeVisible();
  expect(searches).toEqual([
    { category: 'movie', query: 'Dune', offset: 0 },
    { category: 'tv', query: 'Dune', offset: 0 },
  ]);
});

test('updated search links replace prefill and discard an in-flight search', async ({
  page,
}) => {
  const searches: { category: string; query: string }[] = [];
  let finishFirstSearch!: () => void;
  const firstSearchGate = new Promise<void>((resolve) => {
    finishFirstSearch = resolve;
  });
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Operator', permissions: 16 },
      });
    if (path === '/indexer-search/configuration')
      return route.fulfill({
        json: {
          configured: true,
          categories: [
            { category: 'movie', categoryIds: [2000], enabled: true },
            { category: 'tv', categoryIds: [5000], enabled: true },
          ],
        },
      });
    if (path === '/indexer-search/search') {
      const body = route.request().postDataJSON() as {
        category: string;
        query: string;
      };
      searches.push(body);
      if (body.query === 'Dune') await firstSearchGate;
      return route.fulfill({
        json: {
          limit: 50,
          hasMore: false,
          results: [
            {
              title: `${body.query} result`,
              protocol: 'usenet',
              size: null,
              seeders: null,
              leechers: null,
              grabs: null,
              publishDate: null,
              infoUrl: null,
              grabId: null,
              categories: [],
            },
          ],
        },
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(appPath('/indexer-search?category=movie&query=Dune'));
  await page.getByRole('button', { name: 'Search indexers' }).click();
  await expect(
    page.getByRole('combobox', { name: 'Media category' })
  ).toBeDisabled();
  await page.evaluate(
    (href) => {
      window.history.pushState({}, '', href);
      window.dispatchEvent(new PopStateEvent('popstate'));
    },
    `${appPath('/indexer-search')}?category=tv&query=Foundation`
  );
  await expect(
    page.getByRole('combobox', { name: 'Media category' })
  ).toHaveValue('tv');
  await expect(
    page.getByRole('searchbox', { name: 'Search terms' })
  ).toHaveValue('Foundation');
  await expect(
    page.getByRole('button', { name: 'Search indexers' })
  ).toBeEnabled();

  finishFirstSearch();
  await expect(page.getByText('Dune result')).toHaveCount(0);
  await page.getByRole('button', { name: 'Search indexers' }).click();
  await expect(page.getByText('Foundation result')).toBeVisible();
  expect(searches).toEqual([
    { category: 'movie', query: 'Dune', offset: 0 },
    { category: 'tv', query: 'Foundation', offset: 0 },
  ]);
});

test('indexer search rejects a direct route without Manage Requests', async ({
  page,
}) => {
  const indexerCalls: string[] = [];
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.includes('/indexer-search/')) indexerCalls.push(path);
    return route.fulfill({
      json: path.endsWith('/auth/me') ? { id: 2, permissions: 32 } : {},
    });
  });
  await page.goto(appPath('/indexer-search'));
  // members get the plain "for admins" page, not permission names
  await expect(page.getByTestId('admin-only')).toBeVisible();
  await expect(page.getByText(/Manage Requests permission/)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Indexer Search' })).toHaveCount(
    0
  );
  expect(indexerCalls).toEqual([]);
});

test('Indexer Search follows the saved locale and localizes results and handoff', async ({
  page,
}) => {
  const locale = ['en', 'fr', 'ar'].includes(
    process.env.LUMEN_INDEXER_LOCALE ?? ''
  )
    ? (process.env.LUMEN_INDEXER_LOCALE as 'en' | 'fr' | 'ar')
    : 'en';
  const labels = {
    en: {
      title: 'Indexer Search',
      search: 'Search indexers',
      category: 'Media category',
      query: 'Search terms',
      send: 'Send to downloader',
      sent: 'Sent to Prowlarr’s configured download client.',
      failure:
        'Handoff could not be confirmed. Check the client before searching and trying again.',
      requestPolicy:
        'Sending a result does not change a SeerrNG request. Prowlarr handles the handoff to its configured download client.',
    },
    fr: {
      title: 'Recherche d’indexeurs',
      search: 'Rechercher dans les indexeurs',
      category: 'Catégorie médias',
      query: 'Termes de recherche',
      send: 'Envoyer vers le téléchargeur',
      sent: 'Envoyé au client de téléchargement configuré par Prowlarr.',
      failure:
        'Le résultat a peut-être été envoyé. Vérifiez le client avant de rechercher ou de réessayer.',
      requestPolicy:
        'L’envoi d’un résultat ne modifie pas une demande SeerrNG. Prowlarr le transmet au client de téléchargement configuré.',
    },
    ar: {
      title: 'البحث عن المفهرسات',
      search: 'ابحث في مواقع الفهرسة',
      category: 'فئة وسائط الإعلام',
      query: 'مصطلحات البحث',
      send: 'إرسال إلى المُحمِّل',
      sent: 'تم الإرسال إلى عميل التحميل المُهيأ لدى Prowlarr.',
      failure:
        'تعذّر التأكد من إرسال النتيجة. تحقّق من عميل التنزيل قبل البحث أو إعادة المحاولة.',
      requestPolicy:
        'إرسال نتيجة لا يغيّر طلب SeerrNG. يتولى Prowlarr إرسال النتيجة إلى عميل التنزيل المُعدّ لديه.',
    },
  } as const;
  const expected =
    process.env.LUMEN_CAPTURE_MODE === 'baseline'
      ? {
          ...labels.en,
          search: 'Search Indexers',
          category: 'Media Category',
          query: 'Search Terms',
          send: 'Send to Downloader',
        }
      : labels[locale];
  let submitted: unknown;
  await page.route('https://**/*', (route) => route.abort());
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.slice(
      '/api/v1'.length
    );
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, displayName: 'Operator', permissions: 16 },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    if (path === '/indexer-search/configuration')
      return route.fulfill({
        json: {
          configured: true,
          showIndexerDetails: true,
          categories: [
            { category: 'movie', categoryIds: [2000], enabled: true },
          ],
        },
      });
    if (path === '/indexer-search/search') {
      submitted = route.request().postDataJSON();
      return route.fulfill({
        json: {
          limit: 50,
          hasMore: false,
          results: [
            {
              title: 'Fixture Release',
              indexer: 'Fixture Indexer',
              protocol: 'usenet',
              size: 1048576,
              infoUrl: null,
              grabs: 12,
              seeders: null,
              leechers: null,
              publishDate: '2026-11-19T00:00:00Z',
              categories: [],
              grabId: 'one-use-handle',
            },
            {
              title: 'Uncertain Fixture',
              indexer: 'Fixture Indexer',
              protocol: 'usenet',
              size: 1048576,
              infoUrl: null,
              grabs: null,
              seeders: null,
              leechers: null,
              publishDate: null,
              categories: [],
              grabId: 'uncertain-handle',
            },
          ],
        },
      });
    }
    if (path === '/indexer-search/grab') {
      return route.request().postDataJSON().grabId === 'uncertain-handle'
        ? route.fulfill({ status: 503, json: { submitted: false } })
        : route.fulfill({ status: 202, json: { submitted: true } });
    }
    return route.fulfill({ json: {} });
  });
  await page.goto(appPath('/indexer-search'));
  await expect(
    page.getByRole('heading', { name: expected.title })
  ).toBeVisible();
  await expect(
    page.getByRole('combobox', { name: expected.category })
  ).toBeVisible();
  await expect(
    page.getByRole('searchbox', { name: expected.query })
  ).toBeVisible();
  if (process.env.LUMEN_CAPTURE_MODE !== 'baseline')
    await expect(page.getByText(labels[locale].requestPolicy)).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute(
    'dir',
    locale === 'ar' ? 'rtl' : 'ltr'
  );
  await page.getByRole('searchbox', { name: expected.query }).fill('Dune');
  await page.getByRole('button', { name: expected.search }).click();
  await expect(page.getByText('Fixture Release')).toBeVisible();
  expect(submitted).toEqual({ category: 'movie', query: 'Dune', offset: 0 });
  const first = page
    .getByRole('listitem')
    .filter({ hasText: 'Fixture Release' });
  await expect(
    first.getByRole('button', { name: expected.send })
  ).toBeVisible();
  await first.getByRole('button', { name: expected.send }).click();
  await expect(first.getByRole('status')).toHaveText(expected.sent);
  const uncertain = page
    .getByRole('listitem')
    .filter({ hasText: 'Uncertain Fixture' });
  await uncertain.getByRole('button', { name: expected.send }).click();
  await expect(uncertain.getByRole('alert')).toHaveText(expected.failure);
  const dimensions = await page.locator('body').evaluate((element) => ({
    scroll: element.scrollWidth,
    client: document.documentElement.clientWidth,
  }));
  expect(dimensions.scroll).toBeLessThanOrEqual(dimensions.client);
  // only when a capture folder is given: unset, the path became "undefined/…" in the repo
  const captureDir = process.env.LUMEN_CAPTURE_DIR;
  if (captureDir)
    await page.screenshot({
      path: `${captureDir}/indexer-${locale}-${page.viewportSize()?.width}.png`,
      fullPage: true,
    });
});

for (const permissions of [16, 32]) {
  test(`movie shortcuts respect permission ${permissions} and never run search automatically`, async ({
    page,
  }) => {
    let searches = 0;
    await page.route('https://**/*', (route) => route.abort());
    await page.route('**/api/v1/**', (route) => {
      const path = new URL(route.request().url()).pathname.slice(
        '/api/v1'.length
      );
      if (path === '/auth/me')
        return route.fulfill({
          json: { id: 1, displayName: 'Viewer', permissions },
        });
      if (path === '/movie/20')
        return route.fulfill({
          json: { id: 20, title: ' Dune & Friends ', genres: [] },
        });
      if (path === '/indexer-search/configuration')
        return route.fulfill({
          json: {
            configured: true,
            showIndexerDetails: false,
            categories: [
              { category: 'movie', categoryIds: [2000], enabled: true },
            ],
          },
        });
      if (path === '/indexer-search/search') searches++;
      return route.fulfill({ json: { results: [] } });
    });
    await page.goto(appPath('/movie/20'));
    await expect(
      page.getByRole('heading', { name: 'Dune & Friends' })
    ).toBeVisible();
    const shortcut = page.getByRole('link', { name: 'Search Prowlarr' });
    if (permissions === 32) {
      await expect(shortcut).toHaveCount(0);
      return;
    }
    await shortcut.click();
    await expect(
      page.getByRole('searchbox', { name: 'Search terms' })
    ).toHaveValue('Dune & Friends');
    await expect(
      page.getByRole('combobox', { name: 'Media category' })
    ).toHaveValue('movie');
    expect(searches).toBe(0);
  });
}
