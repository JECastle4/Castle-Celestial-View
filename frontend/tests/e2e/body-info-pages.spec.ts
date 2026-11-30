import { test, expect } from '@playwright/test';

test.describe('body pages without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  for (const locale of ['en-GB', 'en-US']) {
    test(`${locale} Mars page is prerendered with metadata`, async ({ page }) => {
      const response = await page.goto(`/${locale}/bodies/mars`);
      expect(response?.status()).toBe(200);
      await expect(page.locator('link[rel="canonical"]'))
        .toHaveAttribute('href', `https://castlecelestialview.net/${locale}/bodies/mars`);
      await expect(page.locator('main h2')).toHaveText('Mars');
      await expect(page.locator('main')).toContainText('Facts, defining features and sources for Mars');
    });
  }

  test('index page links to every body', async ({ page }) => {
    await page.goto('/en-GB/bodies');
    await expect(page.locator('main a[href^="/en-GB/bodies/"]')).toHaveCount(10);
  });
});

test.describe('body pages with JavaScript', () => {
  test('shows facts, status and sources', async ({ page }) => {
    await page.goto('/en-GB/bodies/jupiter');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Jupiter');
    await expect(page.getByRole('table').first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Sources' })).toBeVisible();
  });

  test('shows the fiction note on Earth only with answer=42', async ({ page }) => {
    await page.goto('/en-GB/bodies/earth');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Earth');
    await expect(page.getByText('Mostly harmless')).toHaveCount(0);
    await page.goto('/en-GB/bodies/earth?answer=42');
    await expect(page.getByText('Mostly harmless')).toBeVisible();
    await expect(page.locator('a[href*="hitchhikers"]')).toBeVisible();
  });

  test('unknown body shows a not-found state', async ({ page }) => {
    const response = await page.goto('/en-GB/bodies/pluto');
    expect(response?.status()).toBe(404);
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  });
});

test('sitemap lists body pages', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  expect(sitemap).toContain('https://castlecelestialview.net/en-GB/bodies/mars');
  expect(sitemap).toContain('https://castlecelestialview.net/en-US/bodies');
});
