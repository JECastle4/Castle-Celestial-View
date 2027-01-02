import { ref, watch, onBeforeUnmount, type Ref } from 'vue';
import { ApiError, astronomyApi } from '@/services/api';
import { getFixtureMapResponse } from '@/data/eclipseMapFixtures';
import type { AstronomicalEvent } from '@/types/api.types';
import type { EclipseVisibilityMapResponse } from '@/types/eclipseMap.types';

export type VisibilityMapState = 'loading' | 'ready' | 'unsupported' | 'notEclipse' | 'error';
// Stable kinds so the UI can translate the failure.
export type VisibilityMapErrorKind = 'rateLimited' | 'unavailable' | 'notFound' | 'failed';

// Set VITE_ECLIPSE_MAP_MOCK=true to serve fixture data without the backend endpoint.
const useMock = () => import.meta.env.VITE_ECLIPSE_MAP_MOCK === 'true';

/** Backend event id: "solar-" or "lunar-" plus the UTC date of the new or full moon event. */
export function eventMapId(event: Pick<AstronomicalEvent, 'date'> & { is_lunar?: boolean }): string {
  return `${event.is_lunar ? 'lunar' : 'solar'}-${event.date.slice(0, 10)}`;
}

function errorDetail(error: ApiError): { code?: string; current_revision?: string } {
  try {
    const parsed = JSON.parse(error.message);
    return parsed?.detail && typeof parsed.detail === 'object' ? parsed.detail : {};
  } catch {
    return {};
  }
}

function errorKind(e: unknown): VisibilityMapErrorKind {
  if (e instanceof ApiError) {
    if (e.status === 429) return 'rateLimited';
    if (e.status === 503) return 'unavailable';
    if (e.status === 404 || e.status === 422) return 'notFound';
  } else if (e instanceof Error && e.message === 'Request timeout') {
    return 'unavailable';
  }
  return 'failed';
}

async function fetchMap(
  eventId: string,
  revision: string | undefined,
  signal: AbortSignal
): Promise<EclipseVisibilityMapResponse> {
  if (useMock()) {
    const fixture = getFixtureMapResponse(eventId);
    if (!fixture) throw new ApiError(404, 'Not Found', JSON.stringify({ detail: { code: 'event_not_found' } }));
    return fixture;
  }
  return astronomyApi.getVisibilityMap(eventId, { revision, signal });
}

export function useEclipseVisibilityMap(eventId: Ref<string>, revision: Ref<string | undefined>) {
  const state = ref<VisibilityMapState>('loading');
  const response = ref<EclipseVisibilityMapResponse | null>(null);
  const errorKindRef = ref<VisibilityMapErrorKind | null>(null);
  const revisionRefreshed = ref(false);
  let controller: AbortController | null = null;

  async function load(overrideRevision?: string) {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    state.value = 'loading';
    errorKindRef.value = null;
    response.value = null;
    revisionRefreshed.value = overrideRevision !== undefined;
    try {
      const result = await fetchMap(eventId.value, overrideRevision ?? revision.value, current.signal);
      if (current.signal.aborted) return;
      response.value = result;
      state.value =
        result.map_status === 'unsupported' ? 'unsupported'
        : result.map_status === 'not_eclipse' ? 'notEclipse'
        : 'ready';
    } catch (e) {
      if (current.signal.aborted) return;
      if (e instanceof ApiError && e.status === 409 && overrideRevision === undefined) {
        // The calendar's revision is stale: deliberately reload against the current one.
        await load(errorDetail(e).current_revision ?? '');
        return;
      }
      state.value = 'error';
      errorKindRef.value = errorKind(e);
    }
  }

  watch([eventId, revision], () => load(), { immediate: true });
  onBeforeUnmount(() => controller?.abort());

  return { state, response, errorKind: errorKindRef, revisionRefreshed, reload: () => load() };
}
