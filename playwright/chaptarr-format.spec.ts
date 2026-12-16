import { expect, test } from '@playwright/test';

for (const width of [390, 1440]) {
  test(`Chaptarr format switches invalidate previous profiles at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const auth = await page.request.post('/api/v1/auth/local', {
      data: { email: 'admin@seerr.dev', password: 'test1234' },
    });
    expect(auth.status()).toBe(200);
    const formats: string[] = [];
    await page.route('**/api/v1/settings/readarr/test', (route) => {
      const format = route.request().postDataJSON().serviceType;
      formats.push(format);
      const id = format === 'ebook' ? 1 : 2;
      return route.fulfill({
        json: {
          profiles: [{ id, name: format + ' quality' }],
          metadataProfiles: [{ id, name: format + ' metadata' }],
          rootFolders: [{ id, path: '/' + format + 's' }],
          tags: [],
        },
      });
    });
    await page.goto('/settings/services');
    await page
      .getByRole('button', { name: 'Audiobooks & Books', exact: true })
      .click();
    await page
      .getByRole('button', { name: 'Add ChaptarrNG Server', exact: true })
      .click();
    await page.locator('#hostname').fill('fixture.invalid');
    await page.locator('#apiKey').fill('synthetic-key');
    const testConnection = page.getByTestId('modal-secondary-button');
    const fields = [
      '#activeProfileId',
      '#rootFolder',
      '#activeMetadataProfileId',
    ].map((id) => page.locator(id));
    await testConnection.click();
    for (const [i, field] of fields.entries())
      await field.selectOption(i === 1 ? '/ebooks' : '1');
    await page.locator('#serviceType').selectOption('audiobook');
    const baseline = process.env.SEERR_CHAPTARR_BASELINE === 'true';
    for (const [i, field] of fields.entries()) {
      if (baseline) {
        await expect(field).toBeEnabled();
        await expect(field).toHaveValue(i === 1 ? '/ebooks' : '1');
      } else {
        await expect(field).toBeDisabled();
        await expect(field).toHaveValue('');
        await expect(field.locator('option')).toHaveCount(1);
      }
    }
    const capture = async (state: string) => {
      await fields[1].evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await page.screenshot({
        path: info.outputPath(state + '.png'),
        animations: 'disabled',
      });
    };
    await capture('format-changed');
    await testConnection.click();
    for (const [i, field] of fields.entries()) {
      await field.selectOption(i === 1 ? '/audiobooks' : '2');
      await expect(field.locator('option:checked')).toContainText('audiobook');
    }
    expect(formats).toEqual(['ebook', 'audiobook']);
    await capture('audio-verified');
  });
}
