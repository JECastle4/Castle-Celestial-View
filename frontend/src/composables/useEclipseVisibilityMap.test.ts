import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ref, nextTick, defineComponent } from 'vue';
import { mount } from '@vue/test-utils';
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
  beforeEach(() => { getMap.mockReset(); });

  it('builds the backend event id from the UTC event date', () => {
    expect(eventMapId({ date: '2024-04-08 18:21:00.000' })).toBe('solar-2024-04-08');
    expect(eventMapId({ date: '2025-03-14 06:55:00.000', is_lunar: true })).toBe('lunar-2025-03-14');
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

  it('treats a request timeout as unavailable and an unknown error as failed', async () => {
    getMap.mockRejectedValueOnce(new Error('Request timeout')).mockRejectedValueOnce(new Error('boom'));
    const a = setup();
    await flush();
    expect(a.errorKind.value).toBe('unavailable');
    const b = setup();
    await flush();
    expect(b.errorKind.value).toBe('failed');
  });

  it('reload re-requests the map and recovers from an error', async () => {
    getMap.mockRejectedValueOnce(new ApiError(503, 'x', '{}')).mockResolvedValueOnce(getFixtureMapResponse('solar-2024-04-08'));
    const m = setup();
    await flush();
    expect(m.state.value).toBe('error');
    await m.reload();
    expect(m.state.value).toBe('ready');
    expect(m.errorKind.value).toBeNull();
  });

  it('gives up with an error when the 409 retry is also rejected', async () => {
    getMap
      .mockRejectedValueOnce(new ApiError(409, 'Conflict', 'not json'))
      .mockRejectedValueOnce(new ApiError(409, 'Conflict', 'not json'));
    const m = setup('solar-2024-04-08', 'r1');
    await flush();
    await flush();
    expect(m.state.value).toBe('error');
  });

  it('reloads when the event id changes', async () => {
    getMap.mockResolvedValue(getFixtureMapResponse('solar-2024-04-08'));
    const id = ref('solar-2024-04-08');
    useEclipseVisibilityMap(id, ref(undefined));
    await flush();
    id.value = 'solar-2026-08-12';
    await flush();
    expect(getMap).toHaveBeenCalledTimes(2);
  });

  it('aborts the in-flight request when unmounted', async () => {
    let signal: AbortSignal | undefined;
    getMap.mockImplementation((_id: string, o?: { signal: AbortSignal }) => {
      signal = o?.signal;
      return new Promise((_resolve, reject) => o?.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    const wrapper = mount(defineComponent({ setup() { setup(); return () => null; } }));
    await nextTick();
    wrapper.unmount();
    expect(signal?.aborted).toBe(true);
  });

  it('serves fixtures in mock mode, and 404s for unknown events', async () => {
    vi.stubEnv('VITE_ECLIPSE_MAP_MOCK', 'true');
    try {
      const a = setup('solar-2026-08-12');
      await flush();
      expect(a.state.value).toBe('ready');
      const b = setup('solar-1999-01-01');
      await flush();
      expect(b.errorKind.value).toBe('notFound');
      expect(getMap).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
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
