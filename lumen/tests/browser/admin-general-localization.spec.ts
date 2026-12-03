import { expect, test } from '@playwright/test';
import { openPhoneSections } from './phoneSections';

const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const locale = process.env.LUMEN_ADMIN_GENERAL_LOCALE ?? 'en';
const baseline = process.env.LUMEN_ADMIN_GENERAL_BASELINE === '1';
const labels = {
  en: {
    title: 'General Settings',
    back: 'Administration',
    requestDefaults: 'Request Defaults',
    requestRules: 'Request Rules & Defaults',
    users: 'Users',
    mediaCategories: 'Media Categories',
    field: 'Application Title',
    interface: 'Default Interface',
    save: 'Save Application Settings',
    spotifyId: 'Spotify Client ID',
    spotifySecret: 'Spotify Client Secret',
    spotifySave: 'Save Spotify Credentials',
    mappingsLabel: 'Library Path Mappings',
    mappingsSave: 'Save Library Path Mappings',
    mappingsSaved: 'Library path mappings saved.',
    mappingsError: 'Enter a JSON array with at most 100 path mappings.',
    enable4k: 'Enable 4K',
    requestSettingsSave: 'Save Instance Request Settings',
    requestSettingsSaved: 'Instance request settings saved.',
    apiKeyTitle: 'Application API Key',
    revealKey: 'Reveal Key',
    regenerateKey: 'Regenerate Key',
    keepKey: 'Keep Current Key',
    confirmApiKey: 'Regenerate the application API key?',
    quotaCategory: 'Quota Media Type',
    requestLimit: 'Request Limit',
    quotaDays: 'Quota Days',
    saveQuota: 'Save Default Quota',
    quotaSaved: 'Default request quota saved.',
    permissionRequest: 'Request',
    savePermissions: 'Save Default Permissions',
    confirmPermissions: 'Save Default Permissions?',
    editPermissions: 'Edit Default Permissions',
    permissionGroup: 'Default Permissions',
    saved: 'Application settings saved.',
    failure: 'The server had a problem. Try again in a moment.',
    confirmFailure: 'Could not confirm the saved application settings.',
  },
  fr: {
    title: 'Paramètres généraux',
    back: 'Administration',
    requestDefaults: 'Paramètres par défaut des demandes',
    requestRules: 'Règles de demande et valeurs par défaut',
    users: 'Utilisateurs',
    mediaCategories: 'Catégories de médias',
    field: 'Titre de l’application',
    interface: 'Interface par défaut',
    save: 'Enregistrer les paramètres de l’application',
    spotifyId: 'Spotify ID client',
    spotifySecret: 'Code secret client Spotify',
    spotifySave: 'Enregistrer les identifiants Spotify',
    mappingsLabel: 'Mappages des chemins de bibliothèque',
    mappingsSave: 'Enregistrer',
    mappingsSaved: 'Mappages des chemins de bibliothèque enregistrés.',
    mappingsError:
      'Saisissez un tableau JSON contenant au maximum 100 mappages de chemins.',
    enable4k: 'Activer le 4K',
    requestSettingsSave: 'Enregistrer les règles de demande',
    requestSettingsSaved: 'Paramètres de demande de l’instance enregistrés.',
    apiKeyTitle: 'Clé API de l’application',
    revealKey: 'Afficher la clé',
    regenerateKey: 'Régénérer la clé',
    keepKey: 'Conserver la clé actuelle',
    confirmApiKey: 'Régénérer la clé API de l’application ?',
    quotaCategory: 'Type de média du quota',
    requestLimit: 'Limite de demandes',
    quotaDays: 'Jours du quota',
    saveQuota: 'Enregistrer le quota par défaut',
    quotaSaved: 'Quota de demande par défaut enregistré.',
    permissionRequest: 'Demander',
    savePermissions: 'Enregistrer les autorisations par défaut',
    confirmPermissions: 'Enregistrer les autorisations par défaut ?',
    editPermissions: 'Modifier les autorisations par défaut',
    permissionGroup: 'Autorisations par défaut',
    saved: 'Paramètres de l’application enregistrés.',
    failure: 'Le serveur a rencontré un problème. Réessayez dans un instant.',
    confirmFailure:
      'Impossible de confirmer l’enregistrement des paramètres de l’application.',
  },
  ar: {
    title: 'الإعدادات العامة',
    back: 'الإدارة',
    requestDefaults: 'إعدادات الطلبات الافتراضية',
    requestRules: 'قواعد الطلب والافتراضيات',
    users: 'المستخدمون',
    mediaCategories: 'فئات الوسائط',
    field: 'عنوان التطبيق',
    interface: 'الواجهة الافتراضية',
    save: 'حفظ إعدادات التطبيق',
    spotifyId: 'معرف العميل Spotify',
    spotifySecret: 'Spotify سر العميل',
    spotifySave: 'حفظ بيانات اعتماد Spotify',
    mappingsLabel: 'تعيينات مسارات المكتبة',
    mappingsSave: 'حفظ المسارات',
    mappingsSaved: 'تم حفظ تعيينات مسارات المكتبة.',
    mappingsError: 'أدخل مصفوفة JSON تضم 100 تعيين مسار كحد أقصى.',
    enable4k: 'تفعيل 4K',
    requestSettingsSave: 'حفظ إعدادات الطلب',
    requestSettingsSaved: 'تم حفظ إعدادات الطلب.',
    apiKeyTitle: 'مفتاح واجهة برمجة التطبيقات للتطبيق',
    revealKey: 'إظهار المفتاح',
    regenerateKey: 'إعادة إنشاء المفتاح',
    keepKey: 'الاحتفاظ بالمفتاح الحالي',
    confirmApiKey: 'هل تريد إعادة إنشاء مفتاح API للتطبيق؟',
    quotaCategory: 'نوع الوسائط للحصة',
    requestLimit: 'حد الطلبات',
    quotaDays: 'أيام الحصة',
    saveQuota: 'حفظ الحصة الافتراضية',
    quotaSaved: 'تم حفظ حصة الطلب الافتراضية.',
    permissionRequest: 'طلب',
    savePermissions: 'حفظ الأذونات الافتراضية',
    confirmPermissions: 'هل تريد حفظ الأذونات الافتراضية؟',
    editPermissions: 'تحرير الأذونات الافتراضية',
    permissionGroup: 'الأذونات الافتراضية',
    saved: 'تم حفظ إعدادات التطبيق.',
    failure: 'حدثت مشكلة في الخادم. حاول مجددًا بعد قليل.',
    confirmFailure: 'تعذر تأكيد حفظ إعدادات التطبيق.',
  },
} as const;

test('general application settings localize and recover failed saves', async ({
  page,
}) => {
  const text = labels[locale as keyof typeof labels] ?? labels.en;
  let failOnce = true;
  let staleReadbackOnce = false;
  let title = 'SeerrNG';
  let defaultFrontend: 'native' | 'lumen' | 'external' = 'native';
  let enforceDefaultFrontend = false;
  let lockLumenForNonAdmins = false;
  let lumenPublicUrl = '';
  let spotifyClientId = '';
  let spotifyClientSecret = '';
  let downloadPathMappings: Record<string, unknown>[] = [];
  let apiKey = 'initial-test-api-key';
  const publicSettings: Record<string, unknown> = {
    personMovieBulkRequestsEnabled: false,
    enable4k: true,
    partialRequestsEnabled: true,
    enableSpecialEpisodes: false,
    trackEpisodeAvailability: false,
    tvSeasonWatchGateEnabled: false,
  };
  let defaultQuotas: Record<string, { quotaLimit: number; quotaDays: number }> =
    {
      movie: { quotaLimit: 2, quotaDays: 30 },
      tv: { quotaLimit: 4, quotaDays: 30 },
    };
  let defaultPermissions = 32;
  const writes: Record<string, unknown>[] = [];
  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname
      .replace(/^\/lumen/, '')
      .replace(/^\/api\/v1/, '');
    if (path === '/auth/me')
      return route.fulfill({
        json: { id: 1, permissions: 2, displayName: 'Admin' },
      });
    if (path === '/user/1/settings/main')
      return route.fulfill({ json: { locale } });
    if (path === '/settings/public') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        writes.push(body);
        Object.assign(publicSettings, body);
      }
      return route.fulfill({ json: publicSettings });
    }
    if (path === '/settings/main/regenerate') {
      apiKey = 'replacement-test-api-key';
      return route.fulfill({ json: { apiKey } });
    }
    if (path === '/settings/main') {
      if (request.method() === 'POST') {
        const body = request.postDataJSON() as Record<string, unknown>;
        writes.push(body);
        if (failOnce) {
          failOnce = false;
          return route.fulfill({ status: 503, json: { message: 'offline' } });
        }
        if (typeof body.applicationTitle === 'string')
          title = body.applicationTitle;
        if (
          body.defaultFrontend === 'native' ||
          body.defaultFrontend === 'lumen' ||
          body.defaultFrontend === 'external'
        )
          defaultFrontend = body.defaultFrontend;
        if (typeof body.enforceDefaultFrontend === 'boolean')
          enforceDefaultFrontend = body.enforceDefaultFrontend;
        if (typeof body.lockLumenForNonAdmins === 'boolean')
          lockLumenForNonAdmins = body.lockLumenForNonAdmins;
        if (typeof body.lumenPublicUrl === 'string')
          lumenPublicUrl = body.lumenPublicUrl;
        if (typeof body.spotifyClientId === 'string')
          spotifyClientId = body.spotifyClientId;
        if (typeof body.spotifyClientSecret === 'string')
          spotifyClientSecret = body.spotifyClientSecret;
        if (Array.isArray(body.downloadPathMappings))
          downloadPathMappings = body.downloadPathMappings as Record<
            string,
            unknown
          >[];
        if (typeof body.enable4k === 'boolean')
          Object.assign(publicSettings, { enable4k: body.enable4k });
        if (body.defaultQuotas && typeof body.defaultQuotas === 'object')
          defaultQuotas = { ...defaultQuotas, ...body.defaultQuotas };
        if (typeof body.defaultPermissions === 'number')
          defaultPermissions = body.defaultPermissions;
      }
      let responseTitle = title;
      if (request.method() === 'GET' && staleReadbackOnce) {
        staleReadbackOnce = false;
        responseTitle = 'SeerrNG';
      }
      return route.fulfill({
        json: {
          ...publicSettings,
          applicationTitle: responseTitle,
          spotifyClientId,
          spotifyClientSecret,
          downloadPathMappings,
          apiKey,
          defaultQuotas,
          defaultPermissions,
          applicationUrl: 'https://seerr.example.test',
          youtubeUrl: '',
          cacheImages: true,
          versionCheck: true,
          defaultFrontend,
          enforceDefaultFrontend,
          lockLumenForNonAdmins,
          lumenPublicUrl,
          localLogin: true,
          mediaServerLogin: true,
          newPlexLogin: true,
          jellyfinQuickConnectOnly: false,
          otherUsersAvailability: 'show',
          mediaServerType: 2,
        },
      });
    }
    return route.fulfill({ json: {} });
  });

  await page.goto(`${mount}/admin/general`);
  await openPhoneSections(page);
  await expect(page.getByRole('heading', { name: text.title })).toBeVisible();
  const adminLinkLabel = baseline ? 'Administration' : text.back;
  const requestDefaultsLabel = baseline
    ? 'Request Defaults'
    : text.requestDefaults;
  await expect(
    page
      .locator('header.ph')
      .getByRole('link', { name: adminLinkLabel, exact: true })
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: requestDefaultsLabel, exact: true })
  ).toBeVisible();
  const usersLinkLabel = baseline ? 'Users' : text.users;
  const categoriesLinkLabel = baseline
    ? 'Media Categories'
    : text.mediaCategories;
  await expect(page.getByLabel(text.field, { exact: true })).toHaveValue(
    'SeerrNG'
  );
  await expect(page.locator('html')).toHaveAttribute('lang', locale);
  await expect(page.locator('html')).toHaveAttribute(
    'dir',
    locale === 'ar' ? 'rtl' : 'ltr'
  );
  if (process.env.LUMEN_ADMIN_GENERAL_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_ADMIN_GENERAL_CAPTURE}-${page.viewportSize()!.width}.png`,
      fullPage: true,
    });
  }
  await page
    .getByRole('link', { name: requestDefaultsLabel, exact: true })
    .click();
  // the linked page is the one home for request rules (settings overhaul 3b)
  await expect(
    page.getByRole('heading', { name: text.requestRules, exact: true })
  ).toBeVisible();
  await expect(
    page
      .locator('header.ph')
      .getByRole('link', { name: adminLinkLabel, exact: true })
  ).toBeVisible();
  // related pages are one "Related:" line under the section (settings round 6)
  const related = page.locator('#streaming-request-policy .setting-related');
  await expect(
    related.getByRole('link', { name: usersLinkLabel, exact: true })
  ).toHaveAttribute('href', `${mount}/admin/users#users-list`);
  await expect(
    related.getByRole('link', { name: categoriesLinkLabel, exact: true })
  ).toHaveAttribute('href', `${mount}/admin/categories#available-categories`);
  if (process.env.LUMEN_ADMIN_REQUEST_DEFAULTS_CAPTURE) {
    await page.screenshot({
      path: `${process.env.LUMEN_ADMIN_REQUEST_DEFAULTS_CAPTURE}-${page.viewportSize()!.width}.png`,
      fullPage: false,
    });
  }
  await page.goto(`${mount}/admin/general`);
  await openPhoneSections(page);

  const field = page.getByLabel(text.field, { exact: true });
  await field.fill('Household SeerrNG');
  const save = page.getByRole('button', { name: text.save, exact: true });
  await save.click();
  await expect(page.getByRole('alert')).toContainText(text.failure);
  await expect(field).toHaveValue('Household SeerrNG');
  await save.click();
  await expect(page.getByText(text.saved, { exact: true })).toBeVisible();
  expect(writes.slice(0, 2)).toEqual([
    { applicationTitle: 'Household SeerrNG' },
    { applicationTitle: 'Household SeerrNG' },
  ]);
  staleReadbackOnce = true;
  await field.fill('Readback verified title');
  await save.click();
  await expect(page.getByRole('alert')).toContainText(text.confirmFailure);
  await expect(field).toHaveValue('Readback verified title');
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText(text.saved, { exact: true })).toBeVisible();
  expect(writes.slice(2, 4)).toEqual([
    { applicationTitle: 'Readback verified title' },
    { applicationTitle: 'Readback verified title' },
  ]);
  await page
    .getByRole('textbox', { name: text.spotifyId })
    .fill('spotify-client');
  await page
    .getByRole('textbox', { name: text.spotifySecret })
    .fill('spotify-secret');
  await page
    .getByRole('button', { name: text.spotifySave, exact: true })
    .click();
  await expect(
    page.getByText(
      locale === 'fr'
        ? 'Identifiants Spotify enregistrés.'
        : locale === 'ar'
          ? 'تم حفظ بيانات اعتماد Spotify.'
          : 'Spotify credentials saved.',
      { exact: true }
    )
  ).toBeVisible();
  expect(writes[4]).toMatchObject({
    spotifyClientId: 'spotify-client',
    spotifyClientSecret: 'spotify-secret',
  });
  await page
    .getByRole('textbox', { name: text.mappingsLabel })
    .fill(
      '[{"serviceType":"radarr","remoteRoot":"/remote","localRoot":"/media"}]'
    );
  await page
    .getByRole('button', { name: text.mappingsSave, exact: true })
    .click();
  await expect(
    page.getByText(text.mappingsSaved, { exact: true })
  ).toBeVisible();
  expect(writes[5]).toMatchObject({
    downloadPathMappings: [
      {
        serviceType: 'radarr',
        remoteRoot: '/remote',
        localRoot: '/media',
      },
    ],
  });
  await page
    .getByRole('textbox', { name: text.mappingsLabel })
    .fill('not JSON');
  await page
    .getByRole('button', { name: text.mappingsSave, exact: true })
    .click();
  await expect(page.getByRole('alert')).toContainText(text.mappingsError);
  expect(writes).toHaveLength(6);
  await page
    .getByRole('link', { name: requestDefaultsLabel, exact: true })
    .click();
  await page.getByRole('checkbox', { name: text.enable4k }).uncheck();
  await page
    .getByRole('button', { name: text.requestSettingsSave, exact: true })
    .click();
  await expect(
    page.getByText(text.requestSettingsSaved, { exact: true })
  ).toBeVisible();
  expect(writes[6]).toEqual({ enable4k: false });
  const permissions = page.locator('#default-user-permissions');
  await permissions.getByText(text.editPermissions, { exact: true }).click();
  await expect(
    permissions.getByRole('group', { name: text.permissionGroup })
  ).toBeVisible();
  await permissions.getByText(text.permissionRequest, { exact: true }).click();
  await permissions
    .getByRole('button', { name: text.savePermissions, exact: true })
    .click();
  const permissionConfirm = page.getByRole('alertdialog', {
    name: text.confirmPermissions,
  });
  await expect(permissionConfirm).toBeVisible();
  await permissionConfirm
    .getByRole('button', { name: text.savePermissions, exact: true })
    .click();
  await expect(
    page.getByText(
      locale === 'fr'
        ? 'Autorisations par défaut enregistrées.'
        : locale === 'ar'
          ? 'تم حفظ الأذونات الافتراضية.'
          : 'Default permissions saved.',
      { exact: true }
    )
  ).toBeVisible();
  expect(writes[7]).toEqual({ defaultPermissions: 0 });
  // default quotas have one home, Request Limits (settings overhaul step 3b)
  await page.goto(`${mount}/admin/request-limits`);
  await page.getByLabel(text.requestLimit, { exact: true }).fill('3');
  await page.getByRole('button', { name: text.saveQuota, exact: true }).click();
  await expect(page.getByText(text.quotaSaved, { exact: true })).toBeVisible();
  expect(writes[8]).toEqual({
    defaultQuotas: { movie: { quotaLimit: 3 } },
  });
  await page.goto(`${mount}/admin/general`);
  await openPhoneSections(page);
  const apiKeyPanel = page.locator('#apiKey');
  await expect(
    apiKeyPanel.getByRole('heading', { name: text.apiKeyTitle })
  ).toBeVisible();
  await apiKeyPanel.getByRole('button', { name: text.revealKey }).click();
  await expect(apiKeyPanel.locator('input')).toHaveValue(apiKey);
  await apiKeyPanel.getByRole('button', { name: text.regenerateKey }).click();
  await expect(
    page.getByText(text.confirmApiKey, { exact: true })
  ).toBeVisible();
  await page.getByRole('button', { name: text.keepKey, exact: true }).click();
  await expect(page.getByText(text.confirmApiKey, { exact: true })).toHaveCount(
    0
  );
  await apiKeyPanel.getByRole('button', { name: text.regenerateKey }).click();
  await page
    .getByRole('button', { name: text.regenerateKey, exact: true })
    .last()
    .click();
  await expect(
    page.getByText(
      locale === 'fr'
        ? 'Clé API de l’application régénérée.'
        : locale === 'ar'
          ? 'تمت إعادة إنشاء مفتاح API للتطبيق.'
          : 'Application API key regenerated.',
      { exact: true }
    )
  ).toBeVisible();
  await expect(apiKeyPanel.locator('input')).toHaveValue('••••••••••••••••');

  const defaultInterface = page.getByLabel(text.interface, { exact: true });
  const saveApplication = page.getByRole('button', {
    name: text.save,
    exact: true,
  });
  await defaultInterface.selectOption('external');
  await page
    .locator('input[type="url"][required]')
    .fill('https://lumen.example.test');
  await page
    .getByRole('checkbox', {
      name:
        locale === 'fr'
          ? 'Imposer l’interface par défaut'
          : locale === 'ar'
            ? 'فرض الواجهة الافتراضية'
            : 'Enforce Default Interface',
    })
    .check();
  await saveApplication.click();
  await expect(page.getByText(text.saved, { exact: true })).toBeVisible();
  expect(writes[9]).toEqual({
    defaultFrontend: 'external',
    enforceDefaultFrontend: true,
    lumenPublicUrl: 'https://lumen.example.test',
  });

  await defaultInterface.selectOption('lumen');
  await page
    .getByRole('checkbox', {
      name:
        locale === 'fr'
          ? 'Conserver Lumen pour les non-administrateurs'
          : locale === 'ar'
            ? 'إبقاء غير المسؤولين في Lumen'
            : 'Keep Non-Administrators in Lumen',
    })
    .check();
  await saveApplication.click();
  await expect(page.getByText(text.saved, { exact: true })).toBeVisible();
  expect(writes[10]).toEqual({
    defaultFrontend: 'lumen',
    lockLumenForNonAdmins: true,
  });

  await defaultInterface.selectOption('native');
  await saveApplication.click();
  await expect(page.getByText(text.saved, { exact: true })).toBeVisible();
  expect(writes[11]).toEqual({
    defaultFrontend: 'native',
    lockLumenForNonAdmins: false,
  });
  const widths = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: document.documentElement.clientWidth,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport);
});
