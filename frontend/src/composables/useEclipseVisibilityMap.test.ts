import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref, nextTick } from 'vue';
import { ApiError, astronomyApi } from '@/services/api';
import { useEclipseVisibilityMap, eventMapId } from './useEclipseVisibilityMap';
import { getFixtureMapResponse } from '@/data/eclipseMapFixtures';

vi.mock('@/services/api', async (orig) => {
  const actual = await orig<typeof import('@/services/api')>();
  return { ...actual, astronomyApi: { getVisibilityMap: vi.fn() } };
});

const getMap = astronomyApi.getVisibilityMap as unknown as ReturnType<typeof vi.fn>;
const flush = async () => { await vi.waitFor(() => {}); for (let i = 0; i < 10; i++) await Promise.resolve(); await nextTick(); };

function setup(id = 'solar-2024-04-08', revision?: string) {
  return useEclipseVisibilityMap(ref(id), ref(revision));
}

describe('useEclipseVisibilityMap', () => {
  beforeEach(() => getMap.mockReset());

  it('builds the backend event id from the UTC event date', () => {
    expect(eventMapId({ date: '2024-04-08 18:21:00.000' })).toBe('solar-2024-04-08');
  });

  it('becomes ready with a ready response', async () => {
    getMap.mockResolvedValue(getFixtureMapResponse('solar-2024-04-08'));
    const m = setup();
    await flush();
    expect(m.state.value).toBe('ready');
  });

  it('maps unsupported and not_eclipse statuses', async () => {
    getMap.mockResolvedValueOnce(getFixtureMapResponse('solar-2150-01-01'));
    const a = setup();
    await flush();
    expect(a.state.value).toBe('unsupported');

    getMap.mockResolvedValueOnce({ ...getFixtureMapResponse('solar-2024-04-08'), map_status: 'not_eclipse', geometry: null });
    const b = setup();
    await flush();
    expect(b.state.value).toBe('notEclipse');
  });

  it('retries once with current_revision on 409', async () => {
    getMap
      .mockRejectedValueOnce(new ApiError(409, 'Conflict', JSON.stringify({ detail: { code: 'event_revision_unavailable', current_revision: 'r2' } })))
      .mockResolvedValueOnce(getFixtureMapResponse('solar-2024-04-08'));
    const m = setup('solar-2024-04-08', 'r1');
    await flush();
    await flush();
    expect(getMap).toHaveBeenLastCalledWith('solar-2024-04-08', expect.objectContaining({ revision: 'r2' }));
    expect(m.state.value).toBe('ready');
    expect(m.revisionRefreshed.value).toBe(true);
  });

  it.each([
    [429, 'rateLimited'],
    [503, 'unavailable'],
    [404, 'notFound'],
    [422, 'notFound'],
    [500, 'failed'],
  ])('maps HTTP %i to %s', async (status, kind) => {
    getMap.mockRejectedValueOnce(new ApiError(status, 'x', '{}'));
    const m = setup();
    await flush();
    expect(m.state.value).toBe('error');
    expect(m.errorKind.value).toBe(kind);
  });
});
