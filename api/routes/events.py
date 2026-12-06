"""
API routes for eclipse and astronomical event predictions.
"""
import json
import logging
import time
from typing import Optional

from fastapi import APIRouter, Body, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse

from api.cache import _response_cache, cache_response
from api.i18n import normalize_locale
from api.metrics import (
    record_cache_hit_safe,
    record_cache_miss_safe,
    record_visibility_map_compute_safe,
)
from api.middleware.request_lifecycle import mark_stream_failure
from api.models_visibility_map import EclipseVisibilityMapResponse
from api.models import (
    AstronomicalEventsRequest,
    AstronomicalEventsResponse,
    EclipseContactTimesRequest,
    EclipseContactTimesResponse,
)
from api.rate_limiter import (
    LIMIT_CONTACT_TIMES,
    LIMIT_EXPENSIVE_EVENTS,
    LIMIT_STREAM_EVENTS,
    limiter,
)
from api.services.astronomical_events import (
    get_astronomical_events,
    get_contact_times_for_event,
    stream_astronomical_events,
    validate_date_range,
)
from api.services.eclipse_errors import EclipseCalculationError
from api.services.eclipse_ephemeris_kernel import EphemerisUnavailableError
from api.services.eclipse_visibility_map import (
    EventIdError,
    EventNotFoundError,
    compute_visibility_map,
    current_revision,
    event_kind,
)

from .helpers import handle_route_errors, validate_request_model


router = APIRouter(tags=["astronomical-events"])
logger = logging.getLogger(__name__)


@router.post(
    "/astronomical-events",
    response_model=AstronomicalEventsResponse,
    summary="Find new/full moons and eclipses in a date range",
    description="""
    Finds all new and full moons within a date range and classifies each as an
    eclipse (TOTAL, PARTIAL, ANNULAR, or PENUMBRAL) where applicable, using the
    lunar-node proximity as a fast pre-filter and finite-distance shadow cones
    over the daylight WGS84 surface for solar whole-event classification.
    The calendar label describes the maximum phase anywhere; hybrids retain
    their machine-readable HYBRID classification and display Total.

    Global (not observer-specific). Eclipse contact times, when computed,
    describe when the eclipse begins/ends as seen from somewhere on Earth (solar)
    or the penumbral/umbral shadow boundary crossings (lunar) - not times for a
    specific observer location.

    - **start_date** / **end_date**: Date range (YYYY-MM-DD), inclusive
    - **page** / **page_size**: Pagination controls
    - **include_contact_times**: Whether to compute eclipse contact times
    - **event_types**: Optional filter - 'new_moon', 'full_moon', or omit for both
    """
)
@limiter.limit(LIMIT_EXPENSIVE_EVENTS)  # DDoS protection: 15 req/min per IP
@cache_response(ttl=600)
@handle_route_errors("calculating astronomical events")
def get_astronomical_events_route(
    request: Request,  # pylint: disable=unused-argument
    events_request: AstronomicalEventsRequest = Body(...),  # For caching and validation
    lang: Optional[str] = Query(None)
) -> AstronomicalEventsResponse:
    """Find new/full moons and classify eclipses within a date range."""
    normalized_locale = normalize_locale(lang) if lang else None
    result = get_astronomical_events(
        start_date_str=events_request.start_date,
        end_date_str=events_request.end_date,
        page=events_request.page,
        page_size=events_request.page_size,
        include_contact_times=events_request.include_contact_times,
        event_types=events_request.event_types,
        locale=normalized_locale,
    )
    return AstronomicalEventsResponse(**result)


@router.get(
    "/astronomical-events-stream",
    tags=["sse"],
    summary="Stream new/full moons and eclipses in a date range (SSE)",
    description="""
    Streams the same search as POST /astronomical-events using Server-Sent Events
    (SSE), so a client can show live progress instead of waiting for the entire
    date range to be processed. Results are paginated as in the POST endpoint;
    each page is sent as a separate 'page' SSE event, followed by a final
    'metadata' event with pagination totals.

    - **start_date** / **end_date**: Date range (YYYY-MM-DD), inclusive
    - **page_size**: Number of events per page (1-100)
    - **include_contact_times**: Whether to compute eclipse contact times
    - **event_types**: Optional filter - 'new_moon', 'full_moon', repeat param for both
    """
)
@limiter.limit(LIMIT_STREAM_EVENTS)  # DDoS protection: 10 req/min per IP
@handle_route_errors("streaming astronomical events")
def stream_astronomical_events_route(
    request: Request,
    start_date: str = Query(...),
    end_date: str = Query(...),
    page_size: int = Query(10, ge=1, le=100),
    include_contact_times: bool = Query(False),
    event_types: Optional[list[str]] = Query(None),
    lang: Optional[str] = Query(None),
):
    """Stream new/full moon events with eclipse classification via SSE."""
    # Validate input the same way as the POST endpoint (raises
    # ValidationError -> 422), plus the date-range-size check (raises
    # ValueError -> 400), before the stream starts - so bad requests fail
    # fast instead of erroring out mid-stream.
    validate_request_model(
        AstronomicalEventsRequest,
        start_date=start_date,
        end_date=end_date,
        page_size=page_size,
        include_contact_times=include_contact_times,
        event_types=event_types,
    )
    validate_date_range(start_date, end_date)

    # pylint: disable=duplicate-code
    # Similar SSE streaming pattern in batch.py is intentional:
    # Each endpoint has domain-specific generator logic (idx-based vs
    # content-based event type detection) coupled to its service function.
    # Extracting would reduce readability without practical benefit.
    normalized_locale = normalize_locale(lang) if lang else None

    def event_generator():
        gen = stream_astronomical_events(
            start_date_str=start_date,
            end_date_str=end_date,
            page_size=page_size,
            include_contact_times=include_contact_times,
            event_types=event_types,
            locale=normalized_locale,
        )
        try:
            for item in gen:
                if 'events' in item:
                    yield f"event: page\ndata: {json.dumps(item)}\n\n"
                else:
                    yield f"event: metadata\ndata: {json.dumps(item)}\n\n"
        except EclipseCalculationError:
            # HTTP 200 is already committed: send a safe terminal event and let
            # metrics count the stream as failed. Other errors and cancellation
            # propagate to the middleware boundary unchanged.
            logger.exception("Calculation failed while streaming astronomical events")
            mark_stream_failure(request.scope)
            yield 'event: calculation-error\ndata: {"detail": "Eclipse calculation failed"}\n\n'

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "X-Accel-Buffering": "no",  # Disable buffering in nginx / proxy layers
        },
    )


@router.post(
    "/astronomical-events/contact-times",
    response_model=EclipseContactTimesResponse,
    summary="Get eclipse contact times for a specific event",
    description="""
    Fetches the contact times (penumbral/umbral or global shadow boundary crossings)
    for a specific eclipse event. This is a separate endpoint to support lazy-loading:
    initial search returns events without contact times (fast), then individual events
    can fetch their contact times on-demand (when user expands the card).

    Response is cached for performance; repeat queries for the same event_date/is_lunar
    are served from cache.

    - **event_date**: ISO datetime from AstronomicalEvent.date (YYYY-MM-DD HH:MM:SS.sss)
    - **is_lunar**: true for lunar/full-moon events, false for solar/new-moon events
    """
)
@limiter.limit(LIMIT_CONTACT_TIMES)  # DDoS protection: 30 req/min per IP
@cache_response(ttl=600)
@handle_route_errors("calculating contact times")
def get_contact_times_route(
    request: Request,  # pylint: disable=unused-argument
    contact_times_request: EclipseContactTimesRequest = Body(...),  # For caching and validation
    _lang: Optional[str] = Query(None)
) -> EclipseContactTimesResponse:
    """Fetch eclipse contact times for a specific event."""
    contact_times = get_contact_times_for_event(
        event_date_iso=contact_times_request.event_date,
        is_lunar=contact_times_request.is_lunar,
    )
    return EclipseContactTimesResponse(contact_times=contact_times)


VISIBILITY_MAP_CACHE_TTL = 3600


@router.get(
    "/astronomical-events/{event_id}/visibility-map",
    response_model=EclipseVisibilityMapResponse,
    summary="Solar or lunar eclipse visibility map (GeoJSON)",
    description="""
    Returns EPSG:4326 GeoJSON layers for one eclipse event.

    - Solar (`solar-YYYY-MM-DD`): central line, left/right limits, umbral path,
      partial envelope, greatest eclipse point.
    - Lunar (`lunar-YYYY-MM-DD`): where the Moon is above the horizon during the
      eclipse (any time, throughout, umbral phase, totality), horizon lines at each
      contact, the sub-lunar track and the greatest-eclipse sub-lunar point.
    - **event_id**: the id's date is the UTC date of the new moon (solar) or full moon (lunar)
    - **revision**: optional classification revision of the event's kind; 409 if it is
      not the current one

    `map_status` is `ready`, `not_eclipse` or `unsupported`; `geometry` is null unless ready.
    """,
    responses={
        404: {"description": "event_not_found"},
        409: {"description": "event_revision_unavailable (detail.current_revision)"},
        422: {"description": "invalid_event_id"},
        503: {"description": "ephemeris_unavailable"},
    },
)
# Shared scope: SlowAPI keys buckets by URL path, and event_id varies per request.
@limiter.shared_limit(LIMIT_EXPENSIVE_EVENTS, scope="visibility-map")
def get_visibility_map_route(
    request: Request,  # pylint: disable=unused-argument
    response: Response,
    event_id: str,
    revision: Optional[str] = Query(None, max_length=64),
) -> EclipseVisibilityMapResponse:
    """Compute or fetch the cached visibility map for a solar or lunar eclipse."""
    kind = event_kind(event_id)
    current = current_revision(kind)
    if revision is not None and revision != current:
        raise HTTPException(status_code=409, detail={
            "code": "event_revision_unavailable", "current_revision": current})
    key = ("visibility_map", event_id, current)
    cached = _response_cache.get(key)
    if cached is not None:
        record_cache_hit_safe("/api/v1/astronomical-events/visibility-map")
        result = cached
    else:
        record_cache_miss_safe("/api/v1/astronomical-events/visibility-map")
        started = time.perf_counter()
        try:
            result = compute_visibility_map(event_id)
        except EventIdError as exc:
            raise HTTPException(status_code=422, detail={"code": "invalid_event_id"}) from exc
        except EventNotFoundError as exc:
            raise HTTPException(status_code=404, detail={"code": "event_not_found"}) from exc
        except EphemerisUnavailableError as exc:
            logger.error("Ephemeris unavailable for visibility map: %s", exc)
            raise HTTPException(status_code=503, detail={"code": "ephemeris_unavailable"}) from exc
        except EclipseCalculationError as exc:
            logger.error("Visibility map calculation failed", exc_info=True)
            raise HTTPException(status_code=500, detail={"code": "calculation_failed"}) from exc
        record_visibility_map_compute_safe(result.map_status, time.perf_counter() - started, kind)
        _response_cache.set(key, result, ttl=VISIBILITY_MAP_CACHE_TTL,
                            endpoint="/api/v1/astronomical-events/visibility-map")
    response.headers["Cache-Control"] = f"public, max-age={VISIBILITY_MAP_CACHE_TTL}"
    return result
