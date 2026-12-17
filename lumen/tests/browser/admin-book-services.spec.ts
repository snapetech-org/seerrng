import { expect, test } from '@playwright/test';
import { openPhoneSections } from './phoneSections';
import { testAppPath } from './testAppPath';

for (const backend of [
  'readarr',
  'bindery',
  'bookorbit',
  'lazylibrarian',
] as const) {
  test(`book services save ${backend} with the correct request defaults`, async ({
    page,
  }, info) => {
    const writes: Record<string, unknown>[] = [];
    let services: unknown[] = [];
    const diagnosticCalls: unknown[] = [];
    const endpoint = '/api/v1/settings/readarr';
    const serviceName =
      backend === 'readarr'
        ? 'Home Chaptarr'
        : backend === 'bindery'
          ? 'Home Bindery'
          : backend === 'lazylibrarian'
            ? 'Home LazyLibrarian'
            : 'Home BookOrbit';
    await page.route('https://**/*', (route) => route.abort());
    await page.route('**/lumen-config.json', (route) =>
      route.fulfill({ json: {} })
    );
    await page.route('**/api/v1/**', (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname;
      if (path.endsWith('/auth/me'))
        return route.fulfill({ json: { id: 1, permissions: 2 } });
      if (path === endpoint + '/diagnose') {
        diagnosticCalls.push(req.postDataJSON());
        if (diagnosticCalls.length === 1)
          return route.fulfill({
            status: 502,
            json: { message: 'Could not reach the metadata provider.' },
          });
        return route.fulfill({
          json: {
            ok: true,
            message: 'Bookshelf lookup returned usable metadata.',
            provider: 'hardcover',
            metadataSource: 'https://metadata.example',
          },
        });
      }
      if (path !== endpoint && path !== endpoint + '/test')
        return route.fulfill({ json: {} });
      if (req.method() === 'GET') return route.fulfill({ json: services });
      const body = req.postDataJSON();
      writes.push(body);
      if (path.endsWith('/test'))
        return route.fulfill({
          json:
            backend === 'readarr'
              ? {
                  profiles: [{ id: 7, name: 'Standard' }],
                  metadataProfiles: [{ id: 8, name: 'Books' }],
                  rootFolders: [{ id: 3, path: '/books' }],
                  tags: [],
                }
              : { backend, system: { version: '1.0' } },
        });
      const result = { ...body, apiKey: '[REDACTED]', id: 0 };
      services = [result];
      return route.fulfill({ json: result });
    });
    await page.goto(testAppPath('/admin'));
    await openPhoneSections(page);
    await page
      .getByRole('link', { name: 'Open Book and Audiobook Services' })
      .click();
    await page.getByRole('button', { name: 'Add Book and Audiobook' }).click();
    await page.getByRole('combobox', { name: 'Backend' }).selectOption(backend);
    await page
      .getByRole('combobox', { name: 'Book Format' })
      .selectOption(backend === 'readarr' ? 'audiobook' : 'both');
    await page.getByLabel('Service Name').fill(serviceName);
    await page.getByLabel('Hostname').fill(`${backend}.internal`);
    await page
      .getByLabel(
        backend === 'bookorbit' ? 'BookOrbit Password or API Key' : 'API Key'
      )
      .fill(backend === 'bookorbit' ? 'bok_' + 'A'.repeat(49) : 'fixture-key');
    await page.getByRole('button', { name: 'Test Book and Audiobook' }).click();
    await expect(
      page.getByText('Book and Audiobook connection verified.')
    ).toBeVisible();
    if (backend === 'readarr') {
      await page
        .getByRole('combobox', { name: 'Quality Profile' })
        .selectOption('7');
      await page
        .getByRole('combobox', { name: 'Root Folder' })
        .selectOption('/books');
      await page
        .getByRole('combobox', { name: 'Metadata Profile' })
        .selectOption('8');
    } else {
      await expect(
        page.getByRole('combobox', { name: 'Quality Profile' })
      ).toHaveCount(0);
    }
    if (backend === 'bindery')
      await page.getByLabel('Bindery User Mappings (JSON)').fill('{"23":42}');
    if (process.env.LUMEN_CAPTURE_BOOK_SERVICES) {
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: 'instant' })
      );
      await page.screenshot({
        path: info.outputPath(`${backend}.png`),
        fullPage: true,
      });
    }
    const diagnose = page.getByRole('button', {
      name: 'Run Metadata Diagnostic',
    });
    if (backend === 'readarr') {
      await diagnose.click();
      await expect(page.getByRole('alert')).toContainText(
        'Could not reach the metadata provider.'
      );
      await diagnose.click();
      await expect(page.getByText('Provider: hardcover')).toBeVisible();
      expect(diagnosticCalls).toHaveLength(2);
      expect(diagnosticCalls[1]).toMatchObject({
        backend,
        serviceType: 'audiobook',
        activeDirectory: '/books',
        activeProfileId: 7,
        activeMetadataProfileId: 8,
        term: 'isbn:9780547928227',
      });
      if (process.env.LUMEN_CAPTURE_BOOK_SERVICES)
        await page.screenshot({
          path: info.outputPath('diagnostic.png'),
          fullPage: true,
        });
    } else {
      await expect(diagnose).toHaveCount(0);
    }
    await page.getByRole('button', { name: 'Save Book and Audiobook' }).click();
    await expect(
      page.getByRole('button', { name: `Edit ${serviceName}` })
    ).toBeVisible();
    expect(writes[0]).toMatchObject({
      backend,
      serviceType: backend === 'readarr' ? 'audiobook' : 'both',
    });
    expect(writes[1]).toMatchObject({
      backend,
      activeProfileId: backend === 'readarr' ? 7 : 0,
      activeDirectory: backend === 'readarr' ? '/books' : '/',
      ...(backend === 'readarr'
        ? { activeMetadataProfileId: 8, activeMetadataProfileName: 'Books' }
        : backend === 'bindery'
          ? { binderyUserMappings: { '23': 42 } }
          : backend === 'lazylibrarian'
            ? { port: 5299, activeMetadataProfileName: 'LazyLibrarian managed' }
            : { bookorbitUsername: '' }),
    });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth)
    ).toBeLessThanOrEqual(page.viewportSize()!.width);
  });
}
