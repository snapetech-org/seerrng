import { expect, test } from '@playwright/test';
import { suggestFixtures } from './searchFixtures';
import { testAppPath } from './testAppPath';

test.describe('search suggestions in the top search box', () => {
  test.skip(
    ({ viewport }) => (viewport?.width ?? 0) < 1040,
    'the top search box is the desktop search; phones use the Search page box'
  );

  test('suggests while typing, moves with the keyboard and searches the pick', async ({
    page,
  }, info) => {
    const asked: string[] = [];
    await suggestFixtures(page, asked);
    await page.goto(testAppPath('/discover'));
    const box = page.locator('#tq');
    await box.click();
    await box.pressSequentially('nate st', { delay: 20 });
    const list = page.getByRole('listbox', { name: 'Search suggestions' });
    await expect(list).toBeVisible();
    await expect(box).toHaveAttribute(
      'aria-controls',
      (await list.getAttribute('id')) as string
    );
    const intent = list.getByRole('option', {
      name: /Nate Bargatze stand-up specials/,
    });
    await expect(intent).toBeVisible();
    await expect(
      list.locator('[role="option"][data-group="people"]', {
        hasText: 'Nate Bargatze',
      })
    ).toBeVisible();
    await expect(list.getByText('In library')).toBeVisible();
    // typing quickly asks once for the finished word, not for every letter
    expect(asked.length).toBeLessThan(4);
    expect(asked.at(-1)).toBe('nate st');
    await page.screenshot({ path: info.outputPath('suggest-desktop.png') });

    await box.press('ArrowDown');
    await expect(intent).toHaveAttribute('aria-selected', 'true');
    await expect(box).toHaveAttribute(
      'aria-activedescendant',
      (await intent.getAttribute('id')) as string
    );
    await box.press('Enter');
    await expect(page).toHaveURL(
      /\/search\?q=Nate\+Bargatze\+stand-up\+specials/
    );
    await expect(list).toBeHidden();
  });

  test('opens a person with a click and closes on Escape', async ({ page }) => {
    await suggestFixtures(page);
    await page.goto(testAppPath('/discover'));
    const box = page.locator('#tq');
    await box.click();
    await box.fill('nate barg');
    const list = page.getByRole('listbox', { name: 'Search suggestions' });
    await expect(list).toBeVisible();
    await box.press('Escape');
    await expect(list).toBeHidden();
    await box.press('ArrowDown');
    await expect(list).toBeVisible();
    await list.locator('[role="option"][data-group="people"]').click();
    await expect(page).toHaveURL(/\/person\/1000001$/);
  });

  test('offers a spelling correction', async ({ page }) => {
    await suggestFixtures(page);
    await page.goto(testAppPath('/discover'));
    const box = page.locator('#tq');
    await box.click();
    await box.fill('bergatze');
    const correction = page.getByRole('option', {
      name: /Did you mean bargatze/,
    });
    await expect(correction).toBeVisible();
    await correction.click();
    await expect(page).toHaveURL(/\/search\?q=bargatze/);
  });
});
