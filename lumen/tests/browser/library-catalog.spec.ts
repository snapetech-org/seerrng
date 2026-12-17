import { expect, test } from '@playwright/test';
const mount = process.env.LUMEN_TEST_MOUNT === '/lumen' ? '/lumen' : '';
const previous = process.env.SEERR_CATALOG_BASELINE === 'true';
for (const width of [390, 1440]) {
  test(`Connected libraries and catalog metadata at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 900 });
    const capture = async (name: string) => {
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth)
      ).toBeLessThanOrEqual(width);
      if (process.env.SEERR_CATALOG_CAPTURE || name === 'audio')
        await page.screenshot({
          path: info.outputPath(name + '.png'),
          animations: 'disabled',
        });
    };
    const book = {
      id: 'OL11W',
      title: 'The First Volume',
      author: 'Anna Writer',
      mediaType: 'book',
      authorId: 'OL42A',
      narrators: ['Jane Reader'],
      audiobookDuration: 7380,
    };
    const sources = ['Games', 'Archive'].map((label, index) => ({
      id: '00000000-0000-4000-8000-00000000000' + index,
      label,
      provider: 'folder',
      category: 'game',
    }));
    await page.route('**/api/v1/**', (route) => {
      const url = new URL(route.request().url());
      const path = decodeURIComponent(url.pathname.slice(7));
      const send = (json: unknown, status = 200) =>
        route.fulfill({ json, status });
      if (path === '/auth/me') return send({ id: 1, permissions: 2 });
      if (path === '/settings/public' || path === '/user/1/settings/main')
        return send({
          enabledMediaCategories: { audiobook: true, game: true },
        });
      if (path === '/library-sources') return send(sources);
      if (path.startsWith('/library-sources/')) {
        const source = sources.find(
          (s) => path === '/library-sources/' + s.id + '/items'
        );
        const query = url.searchParams.get('query');
        if (query === '')
          return send(
            { message: "Empty value found for query parameter 'query'" },
            400
          );
        return send({
          items: [{ id: '1', title: source?.label + ' ' + (query ?? 'shelf') }],
          hasMore: false,
        });
      }
      if (path === '/author/OL42A') {
        const offset = Number(url.searchParams.get('offset'));
        return send({
          id: 'OL42A',
          name: 'Anna Writer',
          biography: 'An author of mysteries.',
          links: [
            { name: 'Hardcover', url: 'https://hardcover.app/authors/anna' },
          ],
          works: [
            offset ? { ...book, id: 'OL22W', title: 'The Last Volume' } : book,
          ],
          pagination: { limit: 20, offset, totalItems: 21 },
        });
      }
      if (path === '/book/OL11W') return send(book);
      if (path.startsWith('/editions/')) return send({ editions: [] });
      return send({});
    });
    await page.goto(mount + '/library-sources');
    if (previous) {
      await expect(page.getByText(/Empty value found/).first()).toBeVisible();
      await capture('library');
    } else {
      await expect(page.getByText('Games shelf')).toBeVisible();
      await capture('library');
      const search = page.getByLabel('Search Connected Library');
      for (const value of [' A & B ', '   ']) {
        await search.fill(value);
        await search.press('Enter');
        await expect(
          page.getByText('Games ' + (value.trim() || 'shelf'))
        ).toBeVisible();
      }
      await page
        .getByLabel('Library Source', { exact: false })
        .selectOption({ label: 'Archive' });
      await expect(page.getByText('Archive shelf')).toBeVisible();
    }
    await page.goto(mount + '/author/OL42A');
    await expect(
      page.getByText('An author of mysteries.').first()
    ).toBeVisible();
    await expect(
      page.locator('a[href="https://hardcover.app/authors/anna"]')
    ).toHaveCount(previous ? 0 : 1);
    await capture('author');
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(
      page.getByRole('link', { name: /The Last Volume/ }).first()
    ).toBeVisible();
    await page.goto(mount + '/book/OL11W?f=audio');
    await expect(
      page.getByRole('heading', { name: book.title }).first()
    ).toBeVisible();
    if (!previous) {
      await expect(page.getByText(/2h 3m listen/).first()).toBeVisible();
      await expect(page.getByText(/Jane Reader/).first()).toBeVisible();
      await expect(
        page.getByText(/This listing has no narrator details/)
      ).toHaveCount(0);
    }
    await capture('audio');
  });
}
