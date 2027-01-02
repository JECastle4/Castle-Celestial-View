import { test, expect, Page, BrowserContext } from '@playwright/test';

/**
 * E2E tests for the solar eclipse visibility map (Issue 245).
 *
 * Runs the full stack (Vue -> FastAPI -> DE440s). Basemap tile requests (OSM and
 * NASA GIBS) are answered with a flat image so screenshots are deterministic and
 * never depend on third-party servers; the eclipse geometry itself is real.
 *
 * 2026-08-12 (total, crosses the Arctic) covers the World and Arctic views;
 * 2027-02-06 (annular, southern hemisphere) covers the World and Antarctic views.
 * Lunar maps (Issue 323) reuse the same views for 2026-03-03 (total) and 2026-08-28 (partial).
 */

const FLAT_TILE = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEUlEQVR4nGOYe/gZHDEQxwEArZEkYZM8STYAAAAASUVORK5CYII=',
  'base64'
);

test.use({ locale: 'en-GB', timezoneId: 'UTC' });

async function mockBasemaps(target: Page | BrowserContext) {
  await target.route(/tile\.openstreetmap\.org|gibs\.earthdata\.nasa\.gov/, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: FLAT_TILE })
  );
}

async function openMap(page: Page, eventId: string, view: string) {
  await mockBasemaps(page);
  await page.goto(`/en-GB/events/${eventId}/map?view=${view}`);
  await expect(page.locator('.status.error')).toHaveCount(0);
  await expect(page.getByTestId('eclipse-map').locator('canvas')).toBeVisible({ timeout: 90000 });
  await expect(page.getByRole('group', { name: /map view/i }).getByRole('button', { pressed: true })).toHaveCount(1);
  // Let the fit settle and the flat basemap tiles load before capturing.
  await page.waitForLoadState('networkidle');
}

async function expectMapScreenshot(page: Page, name: string) {
  // Same convention as the other visual tests: pixel comparison is local only,
  // because CI fonts differ from the committed baselines.
  if (!process.env.CI || process.env.SNAPSHOT_UPDATE) {
    await expect(page.locator('.map-content')).toHaveScreenshot(name);
  }
}

const cases = [
  { eventId: 'solar-2026-08-12', view: 'world', label: 'World' },
  { eventId: 'solar-2026-08-12', view: 'arctic', label: 'Arctic' },
  { eventId: 'solar-2027-02-06', view: 'world', label: 'World' },
  { eventId: 'solar-2027-02-06', view: 'antarctic', label: 'Antarctic' },
  // Lunar: 2026-03-03 is total, 2026-08-28 is partial (no totality layer).
  { eventId: 'lunar-2026-03-03', view: 'world', label: 'World' },
  { eventId: 'lunar-2026-08-28', view: 'world', label: 'World' },
  { eventId: 'lunar-2026-08-28', view: 'arctic', label: 'Arctic' },
];

test.describe('Eclipse visibility map', () => {
  for (const { eventId, view, label } of cases) {
    test(`${eventId} renders in the ${label} view`, async ({ page }) => {
      await openMap(page, eventId, view);

      await expect(page.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
      await expect(page.getByRole('button', { name: label, pressed: true })).toBeVisible();
      await expect(page.locator('.map-side')).toBeVisible();

      await expectMapScreenshot(page, `eclipse-map-${eventId}-${view}.png`);
    });
  }

  test('the Details panel link opens the map in a new tab', async ({ page, context }) => {
    await page.goto('/en-GB/events');
    await page.locator('.date-range-picker input[type="date"]').first().fill('2026-08-01');
    await page.locator('.date-range-picker input[type="date"]').nth(1).fill('2026-09-30');
    await page.getByRole('button', { name: /Apply/i }).click();
    await page.locator('.search-btn').click();

    const solarItem = page.locator('.event-item').filter({ hasText: 'Solar Total' });
    await expect(solarItem).toBeVisible({ timeout: 90000 });
    await solarItem.getByRole('button').first().click();

    const link = solarItem.getByRole('link', { name: /map of eclipse/i });
    await expect(link).toHaveAttribute('target', '_blank');

    await mockBasemaps(context);
    const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await expect(popup).toHaveURL(/\/events\/solar-2026-08-12\/map/);
    await expect(popup.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
  });

  test('the lunar Details panel link opens the lunar map in a new tab', async ({ page, context }) => {
    await page.goto('/en-GB/events');
    await page.locator('.date-range-picker input[type="date"]').first().fill('2026-08-01');
    await page.locator('.date-range-picker input[type="date"]').nth(1).fill('2026-09-30');
    await page.getByRole('button', { name: /Apply/i }).click();
    await page.locator('.search-btn').click();

    const lunarItem = page.locator('.event-item').filter({ hasText: 'Lunar' }).filter({ hasText: 'Partial' });
    await expect(lunarItem).toBeVisible({ timeout: 90000 });
    await lunarItem.getByRole('button').first().click();

    const link = lunarItem.getByRole('link', { name: /map of lunar eclipse/i });
    await expect(link).toHaveAttribute('target', '_blank');

    await mockBasemaps(context);
    const [popup] = await Promise.all([context.waitForEvent('page'), link.click()]);
    await expect(popup).toHaveURL(/\/events\/lunar-2026-08-28\/map/);
    await expect(popup.getByRole('main').getByRole('heading', { level: 1 })).toBeVisible();
    await expect(popup.getByTestId('map-horizon-note')).toBeVisible({ timeout: 90000 });
  });
});

async function fittedExtents(page: Page) {
  const map = page.getByTestId('eclipse-map');
  const read = async (name: string) => JSON.parse((await map.getAttribute(name)) || 'null') as number[] | null;
  return { data: await read('data-data-extent'), visible: await read('data-visible-extent') };
}

function expectInside(data: number[], visible: number[]) {
  expect(data[0]).toBeGreaterThanOrEqual(visible[0]);
  expect(data[1]).toBeGreaterThanOrEqual(visible[1]);
  expect(data[2]).toBeLessThanOrEqual(visible[2]);
  expect(data[3]).toBeLessThanOrEqual(visible[3]);
}

test.describe('Eclipse visibility map on a phone', () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test('fits the page and keeps the map controls apart', async ({ page }) => {
    await openMap(page, 'solar-2026-08-12', 'world');

    const noScroll = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(noScroll).toBe(true);

    const frame = await page.locator('.map-frame').boundingBox();
    expect(frame!.width).toBeLessThanOrEqual(375);
    expect(frame!.height).toBeGreaterThanOrEqual(320);
    expect(frame!.height).toBeLessThanOrEqual(667);

    const zoom = await page.locator('.ol-zoom').boundingBox();
    const views = await page.locator('.ol-view-tool').boundingBox();
    expect(zoom!.x + zoom!.width).toBeLessThanOrEqual(views!.x);
    expect(views!.x + views!.width).toBeLessThanOrEqual(frame!.x + frame!.width);
  });

  for (const { eventId, view } of [
    { eventId: 'solar-2026-08-12', view: 'world' },
    { eventId: 'solar-2026-08-12', view: 'arctic' },
    { eventId: 'solar-2027-02-06', view: 'antarctic' },
  ]) {
    test(`keeps the ${eventId} data inside the ${view} view`, async ({ page }) => {
      await openMap(page, eventId, view);
      const { data, visible } = await fittedExtents(page);
      expect(data).not.toBeNull();
      expectInside(data!, visible!);
    });
  }

  test('refits the data inside the map when the screen is rotated', async ({ page }) => {
    await openMap(page, 'solar-2026-08-12', 'world');
    const before = await fittedExtents(page);
    await page.setViewportSize({ width: 667, height: 375 });
    await expect.poll(async () => (await fittedExtents(page)).visible).not.toEqual(before.visible);

    const { data, visible } = await fittedExtents(page);
    expectInside(data!, visible!);
    const canvas = await page.locator('.eclipse-map canvas').boundingBox();
    const frame = await page.locator('.map-frame').boundingBox();
    expect(canvas!.width).toBeLessThanOrEqual(frame!.width);
  });
});