"""
Main FastAPI application for Astronomy API
"""
import asyncio
import logging
import time
import os

from astropy.utils import iers
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from slowapi.errors import RateLimitExceeded
from starlette.requests import ClientDisconnect

from api.cache import get_cache_stats
from api.i18n import SUPPORTED_LOCALES, normalize_locale, set_request_locale
from api.metrics import get_metrics
from api.middleware.request_lifecycle import (
    BackgroundRequests,
    disconnected_before_response,
    stream_failure_handled,
)
from api.middleware.streaming_registry import StreamingMetadata
from api.rate_limiter import limiter, rate_limit_exception_handler, get_rate_limit_stats
from api.rate_limiter import MockLimiter
from api.routes import router
from api.routes.metrics import router as metrics_router
from api.timeout_logic import calculate_adaptive_timeout, record_request_completion

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

TIMEOUT_RESPONSE_SEND_SECONDS = 1.0

# Disable astropy's automatic IERS data download.  CI runners typically have
# no outbound network access, causing every request to block for the full
# timeout before falling back to the bundled IERS-A table anyway.  The bundled
# data is accurate enough for all calculations this API performs.
# auto_max_age=None suppresses the "predictive values > 30 days old" error
# that astropy raises when auto_download is False and the bundled table ages.
iers.conf.auto_download = False
iers.conf.auto_max_age = None

# Note: API version is independent from the release version
# (pyproject.toml + frontend/package.json).
# The API version reflects breaking changes to the API contract;
# many releases may have no API changes.
app = FastAPI(
    title="Astronomy API",
    description=(
        "API for astronomical calculations including day of week, "
        "sun/moon/Venus positions, and more"
    ),
    version="0.2.0",
)


def _verify_ephemeris_on_startup():
    """Fail fast if the DE440s kernel is missing or corrupt (no fallback ephemeris)."""
    from api.services.eclipse_ephemeris_kernel import verify_kernel  # pylint: disable=import-outside-toplevel
    verify_kernel()


app.router.on_startup.append(_verify_ephemeris_on_startup)

# Allowlist of known first-segment values for /api/v1/ endpoints
# Used by _get_pre_route_label() to prevent cardinality explosion in metrics
# Maps to body-position, event-detection, and batch-observation endpoints
ALLOWED_API_V1_SEGMENTS = {
    "day-of-week",
    "sun-position",
    "moon-position",
    "venus-position",
    "mercury-position",
    "mars-position",
    "jupiter-position",
    "saturn-position",
    "uranus-position",
    "neptune-position",
    "moon-phase",
    "astronomical-events",
    "astronomical-events-stream",
    "batch-earth-observations",
    "batch-earth-observations-stream",
}

# Attach rate limiter to app (Phase 3.1: DDoS Protection)
app.state.limiter = limiter

# Add exception handler for rate limit exceeded (only if using real limiter, not mock)
if not isinstance(limiter, MockLimiter):
    app.add_exception_handler(RateLimitExceeded, rate_limit_exception_handler)

# Configure CORS with environment-specific settings
# For production, set ALLOWED_ORIGINS environment variable to comma-separated list of domains
# Example: ALLOWED_ORIGINS="https://yourdomain.com,https://www.yourdomain.com"
allowed_origins = [
    origin.strip()
    for origin in os.getenv(
        "ALLOWED_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,"
        "http://localhost:5174,http://127.0.0.1:5174,"
        "http://localhost:4173,http://127.0.0.1:4173"  # 4173 = vite preview
    ).split(",")
    if origin.strip()  # Filter out empty strings
]

# Validate CORS origins in production
if os.getenv("ALLOWED_ORIGINS"):
    # Check for insecure HTTP origins
    http_origins = [origin for origin in allowed_origins if origin.startswith("http://")]
    if http_origins:
        logger.warning(
            "⚠️ SECURITY WARNING: CORS configured with insecure HTTP origins: %s. "
            "Use HTTPS for production deployments.",
            http_origins
        )

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=False,  # No authentication required
    allow_methods=["GET", "POST"],  # Only methods used by the API
    allow_headers=["Content-Type", "Accept"],
)

# Request size limit middleware to prevent DOS attacks
# Default: 5 MB (configurable via MAX_REQUEST_SIZE_MB environment variable)
MAX_REQUEST_SIZE_BYTES = int(os.getenv("MAX_REQUEST_SIZE_MB", "5")) * 1024 * 1024


class RequestSizeLimitMiddleware:  # pylint: disable=too-few-public-methods
    """ASGI middleware to enforce request body size limits at the stream level.

    Protects against DOS attacks from:
    - Clients with false Content-Length headers (understated)
    - Clients using chunked transfer encoding
    - Clients omitting the Content-Length header entirely

    Strategy:
    1. Validate Content-Length header upfront (if present) before invoking app
       - If oversized, send 413 immediately and return without calling app
    2. For streaming bodies without Content-Length, wrap receive() to monitor bytes
       - If size exceeded during streaming, return http.disconnect to abort body reading
       - This prevents the app from receiving more body data

    Ensures exactly one HTTP response is sent by rejecting oversized requests before
    the downstream app executes.

    In production with a reverse proxy (nginx, HAProxy, etc.), proxy-level size
    limits provide additional defense-in-depth.

    Responds with HTTP 413 (Payload Too Large) if body exceeds MAX_REQUEST_SIZE_BYTES.
    """

    def __init__(self, asgi_app):
        self.asgi_app = asgi_app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.asgi_app(scope, receive, send)
            return

        # Check Content-Length header upfront (if present)
        # This allows us to reject oversized requests BEFORE invoking the app
        headers = scope.get("headers", [])
        for header_name, header_value in headers:
            if header_name.lower() == b"content-length":
                try:
                    content_length = int(header_value.decode())
                    if content_length > MAX_REQUEST_SIZE_BYTES:
                        client_host = scope.get("client", ("unknown", 0))[0]
                        logger.warning(
                            "Request rejected: Content-Length %d bytes exceeds "
                            "limit of %d bytes from %s",
                            content_length,
                            MAX_REQUEST_SIZE_BYTES,
                            client_host
                        )
                        # Send 413 response BEFORE calling app
                        await send({
                            "type": "http.response.start",
                            "status": 413,
                            "headers": [
                                [b"content-type", b"application/json"],
                            ],
                        })
                        await send({
                            "type": "http.response.body",
                            "body": b"",
                        })
                        return  # Do not invoke app
                except (ValueError, UnicodeDecodeError):
                    pass
                break

        # For requests without Content-Length header, wrap receive() to enforce limit
        # during streaming. This catches clients using chunked transfer encoding
        # or omitting the Content-Length header.
        bytes_received = 0
        original_receive = receive
        middleware_sent_response = False

        async def size_limited_receive():
            """Intercept ASGI receive() to enforce request body size limit during streaming."""
            nonlocal bytes_received, middleware_sent_response

            message = await original_receive()

            # Only count body chunks, not headers or other metadata
            if message["type"] == "http.request":
                chunk_size = len(message.get("body", b""))
                bytes_received += chunk_size

                if bytes_received > MAX_REQUEST_SIZE_BYTES:
                    # Size limit exceeded during streaming
                    # Send 413 response to the client before signaling disconnect
                    client_host = scope.get("client", ("unknown", 0))[0]
                    logger.warning(
                        "Request rejected: Body size %d bytes exceeds limit of %d bytes from %s",
                        bytes_received,
                        MAX_REQUEST_SIZE_BYTES,
                        client_host
                    )

                    # Send 413 response to the client
                    response_body = b"Payload Too Large"
                    await size_limited_send({
                        "type": "http.response.start",
                        "status": 413,
                        "headers": [
                            [b"content-type", b"text/plain"],
                            [b"content-length", str(len(response_body)).encode()],
                        ],
                    })
                    await size_limited_send({
                        "type": "http.response.body",
                        "body": response_body,
                        "more_body": False
                    })
                    middleware_sent_response = True

                    # Return http.disconnect to abort body reading and signal connection closure
                    # The app will receive this when it tries to read the next body chunk
                    return {"type": "http.disconnect"}

            return message

        async def size_limited_send(message):
            """Wrap send() to prevent app from sending response after middleware sends 413."""
            # If middleware has already sent a response (413), reject ALL downstream messages
            # to prevent ASGI protocol violation and framing violations (extra body chunks)
            if middleware_sent_response:
                logger.warning(
                    "Rejected downstream message after middleware already sent 413 response: %s",
                    message.get("type")
                )
                return  # Silently drop all messages
            await send(message)

        # Pass the wrapped receive and send to the app
        await self.asgi_app(scope, size_limited_receive, size_limited_send)


# Insert the ASGI middleware at the beginning (before other middleware)
# This ensures size limits are enforced before any request processing
app.add_middleware(RequestSizeLimitMiddleware)


def _parse_accept_language_tags(header: str) -> list[tuple[float, str]]:
    """Parse Accept-Language header into sorted (q-value, tag) tuples.

    Higher q values appear first; equal-q entries retain original order.
    Skips q=0 entries per RFC 9110 §12.4.2.
    """
    tags: list[tuple[float, str]] = []
    for part in header.split(","):
        segments = part.strip().split(";")
        tag = segments[0].strip().lower()
        q = 1.0
        for segment in segments[1:]:
            segment = segment.strip()
            if segment.lower().startswith("q="):
                try:
                    q = float(segment[2:])
                except ValueError:
                    q = 0.0  # invalid q — treat as "not acceptable"
                else:
                    q = max(0.0, min(1.0, q))  # clamp to [0, 1] per RFC 9110
                break
        # q=0 means "not acceptable" per RFC 9110 §12.4.2; skip these entirely.
        if tag and q > 0.0:
            tags.append((q, tag))
    # Higher q first; equal-q entries retain their original (left-to-right) order.
    tags.sort(key=lambda x: x[0], reverse=True)
    return tags


def _match_supported_locale(tag: str) -> str | None:
    """Find matching supported locale for language tag.

    Returns exact match if available, otherwise language-prefix match,
    otherwise None.
    """
    tag = normalize_locale(tag)
    if tag in SUPPORTED_LOCALES:
        return tag
    prefix = tag.split("-")[0]
    if prefix in SUPPORTED_LOCALES:
        return prefix
    return None


def _resolve_accept_language(header: str) -> str:
    """Select the best supported locale from an Accept-Language header value.

    Parses all language-ranges (including q= weights), sorts by preference
    (highest q first, original order preserved for equal q), and returns the
    first tag that matches a supported locale — exact match first, then
    language-prefix match (e.g. 'en-US' → 'en').  Falls back to 'en' if
    nothing matches.
    """
    if not header:
        return 'en'
    tags = _parse_accept_language_tags(header)
    for _, tag in tags:
        matched = _match_supported_locale(tag)
        if matched:
            return matched
    return 'en'

# Route template carries a path parameter; metrics use one bounded label so
# completion samples, timeout lookup and ENDPOINT_COSTS agree.
VISIBILITY_MAP_ROUTE_TEMPLATE = "/api/v1/astronomical-events/{event_id}/visibility-map"
VISIBILITY_MAP_LABEL = "/api/v1/astronomical-events/visibility-map"


def _get_route_label(request: Request) -> str:
    """Extract matched route label for Prometheus metrics (cardinality safety).

    Returns the matched route's path pattern (template) if available, which is
    bounded and consistent. Falls back to "unknown" for unmatched routes (404)
    instead of using the raw URL path.

    Using the raw URL path as a label would allow attackers to create unbounded
    cardinality in Prometheus by sending requests to arbitrary unknown paths,
    causing time-series/memory exhaustion in monitoring.

    Args:
        request: The HTTP request object (after route matching via call_next)

    Returns:
        Route path pattern (e.g. "/api/v1/bodies") or "unknown" for 404s
    """
    try:
        # After call_next, the matched route is stored in request.scope
        route = request.scope.get('route')
        # Newer FastAPI keeps included-router prefixes in the effective context,
        # while scope["route"] refers to the original unprefixed route.
        effective = request.scope.get('fastapi', {}).get('effective_route_context')
        if effective is not None:
            route = effective
        if route and isinstance(getattr(route, 'path', None), str):
            if route.path == VISIBILITY_MAP_ROUTE_TEMPLATE:
                return VISIBILITY_MAP_LABEL
            return route.path
    except (AttributeError, KeyError, TypeError):  # Best-effort route extraction
        # Ignore errors accessing request.scope or route attributes
        pass

    # Fallback for unmatched routes (404) or any access errors
    # "unknown" is a bounded label that prevents cardinality explosion
    return "unknown"

def _get_pre_route_label(request: Request) -> str:
    """Derive a bounded endpoint label from the raw request path.

    Used before route matching (call_next) for adaptive timeout classification.
    Extracts route-like labels from known API prefixes to prevent cardinality
    explosion while enabling per-endpoint timeout tracking.

    Only returns labels from an explicit allowlist; maps all other first segments
    to 'unknown' to prevent cardinality explosion from arbitrary paths.

    Returns a bounded label based on the request path structure:
    - "/api/v1/astronomical-events" → "/api/v1/astronomical-events"
    - "/api/v1/astronomical-events/contact-times" (separate endpoint)
    - "/api/v1/batch-earth-observations" → "/api/v1/batch-earth-observations"
    - "/api/v1/random-nonce" → "unknown" (not in allowlist)
    - "/api/metrics" → "/api/metrics"
    - "/unknown/path" → "unknown" (bounded)

    Args:
        request: HTTP request (before route matching)

    Returns:
        Bounded endpoint label (e.g., "/api/v1/astronomical-events") or "unknown"
    """
    path = request.url.path

    # Strip query parameters if present (defensive; shouldn't be in request.url.path)
    if "?" in path:
        path = path.split("?")[0]

    # Known full-path endpoints (preserve as-is before generic grouping)
    # astronomical-events/contact-times is a per-endpoint route with separate timeout config
    if path.startswith("/api/v1/astronomical-events/contact-times"):
        return "/api/v1/astronomical-events/contact-times"

    # Per-event visibility maps share one bounded label (event ids are unbounded)
    if path.startswith("/api/v1/astronomical-events/") and path.endswith("/visibility-map"):
        return VISIBILITY_MAP_LABEL

    # API v1 endpoints: extract and validate the first path segment
    # Only return labels for allowlisted segments; map others to "unknown"
    if path.startswith("/api/v1/"):
        relative = path[8:]  # Remove "/api/v1/" prefix
        first_segment = relative.split("/")[0]
        # Unknown or malicious first segments get the bounded label
        return f"/api/v1/{first_segment}" if first_segment in ALLOWED_API_V1_SEGMENTS else "unknown"

    # Known utility endpoints
    if path in ("/", "/health", "/cache-stats", "/rate-limit-stats"):
        return path

    # Metrics endpoint (mounted with /api prefix)
    if path.startswith("/api/metrics"):
        return "/api/metrics"

    # Unbounded/unknown path - return bounded label to prevent cardinality explosion
    return "unknown"

@app.middleware("http")
async def locale_middleware(request: Request, call_next):
    """Read locale from the request and set the request-scoped locale.

    Priority:
    1. ?lang= query parameter (explicit per-request override; used by SSE/EventSource
       which cannot set custom headers)
    2. Accept-Language header — all language-ranges are parsed in q-value order,
       with exact and prefix matching against SUPPORTED_LOCALES
    3. 'en' default

    Falls back to 'en' for any unsupported locale.
    """
    lang_param = request.query_params.get("lang", "")
    if lang_param:
        # ?lang= is an explicit per-request override used by SSE
        # (EventSource cannot set custom headers, so the frontend appends ?lang=).
        tag = normalize_locale(lang_param)
        if tag in SUPPORTED_LOCALES:
            locale = tag
        else:
            prefix = tag.split("-")[0]
            locale = prefix if prefix in SUPPORTED_LOCALES else 'en'
    else:
        # Parse the full Accept-Language header respecting q-values.
        locale = _resolve_accept_language(request.headers.get("accept-language", ""))
    set_request_locale(locale)
    return await call_next(request)


def _is_streaming_response_asgi(headers: list[tuple[bytes, bytes]]) -> bool:
    """Detect if ASGI response will be streamed based on response headers.

    A response is considered streaming if:
    1. No Content-Length header (response size unknown)
    2. Transfer-Encoding: chunked
    3. Content-Type indicates streaming (text/event-stream, etc.)

    Args:
        headers: ASGI response headers (list of 2-tuples of byte strings)

    Returns:
        True if response appears to be streaming; False for regular responses
    """
    has_content_length = False
    for header_name, header_value in headers:
        name_lower = header_name.lower()
        if name_lower == b"content-length":
            has_content_length = True
            break
        if name_lower == b"transfer-encoding":
            if b"chunked" in header_value.lower():
                return True
        if name_lower == b"content-type":
            if b"event-stream" in header_value.lower():
                return True
    # No Content-Length = streaming (unknown size, sent incrementally)
    return not has_content_length


def _error_category(status: int, timed_out: bool) -> str | None:
    """Classify response failures without unbounded exception/message labels."""
    if timed_out:
        return "timeout"
    if status >= 500:
        return "server_error"
    return {
        400: "invalid_input", 413: "payload_too_large",
        422: "request_validation", 429: "rate_limited",
    }.get(status)


class _RequestMetricsTracker:  # pylint: disable=too-many-instance-attributes
    """Per-request metrics state and recording for MetricsMiddleware."""

    def __init__(self, scope):
        self.scope = scope
        self.start_time = time.perf_counter()
        self.metrics = get_metrics()
        self.method = scope.get("method", "GET")
        self.request_obj = Request(scope)
        # Use bounded pre-route label for in-progress tracking
        self.pre_route_endpoint = _get_pre_route_label(self.request_obj)
        self.metrics.record_request_start(self.pre_route_endpoint)

        self.status_code = 500
        self.response_started = False
        self.error_recorded = False
        self.is_streaming = False
        self.endpoint = None
        self.streaming_metadata = None
        self.streaming_finalized = False

    @property
    def timeout_generated(self):
        """Whether TimeoutMiddleware generated this response."""
        return self.scope.get("_timeout_middleware_generated", False)

    async def on_response_start(self, message, receive, send):
        """Record status and either record or defer metrics for the response."""
        streaming = _is_streaming_response_asgi(message.get("headers", []))
        disconnected = (
            not streaming
            and not self.timeout_generated
            and await disconnected_before_response(receive)
        )
        await send(message)
        self.response_started = True
        self.status_code = message.get("status", 500)
        self.is_streaming = streaming
        self.endpoint = _get_route_label(self.request_obj)

        if streaming:
            self._defer_streaming_metrics()
        else:
            self._record_non_streaming(disconnected)

        # Track 429 rate limit responses
        if self.status_code == 429:
            self.metrics.record_rate_limit_exceeded(self.endpoint)

    def _defer_streaming_metrics(self):
        self.streaming_metadata = StreamingMetadata(
            endpoint=self.endpoint,
            method=self.method,
            status_code=self.status_code,
            deferred=True,
            pre_route_endpoint=self.pre_route_endpoint,
            start_time=self.start_time
        )
        # Store on scope for iterator wrapper to retrieve
        self.scope.setdefault("state", {})["streaming_metadata"] = self.streaming_metadata

    def _record_non_streaming(self, disconnected):
        if disconnected:
            self.metrics.record_abandoned_work(
                self.endpoint, "client_disconnect", time.perf_counter() - self.start_time
            )
        duration = time.perf_counter() - self.start_time
        self.metrics.record_request(self.endpoint, self.method, self.status_code, duration)
        is_timeout_generated = self.timeout_generated
        record_request_completion(self.endpoint, duration, is_timeout=is_timeout_generated)
        category = _error_category(self.status_code, is_timeout_generated)
        if category:
            self.metrics.record_error(self.endpoint, category, self.status_code)
            self.error_recorded = True

    async def on_response_body(self, message, send):
        """Record timeout errors and finalize streaming metrics on the last chunk."""
        await send(message)
        if self.timeout_generated and not self.error_recorded:
            self.metrics.record_error(self.endpoint, "timeout", self.status_code)
            self.error_recorded = True
        if (
            self.is_streaming
            and not message.get("more_body", False)
            and self.streaming_metadata
        ):
            self._finalize_streaming()

    def _finalize_streaming(self):
        duration = time.perf_counter() - self.start_time
        is_timeout_generated = self.timeout_generated
        self.metrics.record_request(
            self.streaming_metadata.endpoint,
            self.streaming_metadata.method,
            self.status_code,
            duration
        )
        record_request_completion(
            self.endpoint,
            duration,
            # Preserve the existing exclusion of streaming 503s from p95.
            is_timeout=is_timeout_generated or self.status_code == 503
        )
        category = _error_category(self.status_code, is_timeout_generated) or (
            "stream_error" if stream_failure_handled(self.scope) else None
        )
        if category and not self.error_recorded:
            self.metrics.record_error(self.endpoint, category, self.status_code)
            self.error_recorded = True
        self.metrics.record_request_end(self.pre_route_endpoint)
        self.streaming_finalized = True

    async def on_exception(self, receive):
        """Record metrics for a request whose application raised."""
        self.endpoint = _get_route_label(self.request_obj)
        is_timeout = self.timeout_generated
        if not self.response_started or (self.is_streaming and not self.streaming_finalized):
            duration = time.perf_counter() - self.start_time
            if (
                not self.response_started
                and not is_timeout
                and await disconnected_before_response(receive)
            ):
                self.metrics.record_abandoned_work(self.endpoint, "client_disconnect", duration)
            self.metrics.record_request(self.endpoint, self.method, self.status_code, duration)
            record_request_completion(self.endpoint, duration, is_timeout=is_timeout)
        if not self.error_recorded:
            category = "timeout" if is_timeout else (
                "stream_error" if self.is_streaming else "unhandled_exception"
            )
            self.metrics.record_error(self.endpoint, category, self.status_code)
            self.error_recorded = True

    def finish(self):
        """Record late stream failures and always release the in-progress gauge."""
        if self.is_streaming and not self.error_recorded and stream_failure_handled(self.scope):
            category = "timeout" if self.timeout_generated else "stream_error"
            self.metrics.record_error(self.endpoint, category, self.status_code)
        # Streaming metrics are finalized on the last body chunk; if the client
        # disconnects or the generator raises first, the gauge is released here.
        if not self.is_streaming or not self.streaming_finalized:
            self.metrics.record_request_end(self.pre_route_endpoint)


class MetricsMiddleware:  # pylint: disable=too-few-public-methods
    """Pure ASGI middleware for recording HTTP request metrics (Phase 3.2).

    Tracks request duration, count, status, and in-progress requests per endpoint.
    Uses matched route template as label (not raw URL path) to prevent cardinality
    explosion from requests to unknown paths.
    Ensures cleanup (record_request_end) is called even if outer middleware cancels
    the request (e.g., due to timeout), preventing leaked in-progress request counts.

    Implemented as pure ASGI middleware (not BaseHTTPMiddleware) to properly detect
    streaming responses: checks response headers instead of isinstance(), avoiding
    the issue where BaseHTTPMiddleware returns internal _StreamingResponse objects
    that don't match public StreamingResponse type checks.
    """

    def __init__(self, asgi_app):
        self.asgi_app = asgi_app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.asgi_app(scope, receive, send)
            return

        tracker = _RequestMetricsTracker(scope)

        async def send_with_metrics(message):
            """Wrap send to track status and detect streaming responses."""
            if message["type"] == "http.response.start":
                await tracker.on_response_start(message, receive, send)
            elif message["type"] == "http.response.body":
                await tracker.on_response_body(message, send)
            else:
                await send(message)

        try:
            await self.asgi_app(scope, receive, send_with_metrics)
        except ClientDisconnect:
            raise
        except Exception:
            await tracker.on_exception(receive)
            raise
        finally:
            tracker.finish()



def _record_streaming_timeout_metrics(
    metadata: StreamingMetadata | None,
    endpoint: str,
    elapsed: float,
    timeout_seconds: float
) -> None:
    """Record metrics for streaming response timeout.

    Args:
        metadata: Streaming metadata from registry, or None if not available
        endpoint: Endpoint label for logging/metrics
        elapsed: Elapsed time in seconds
        timeout_seconds: Timeout budget in seconds
    """
    # Record timeout duration for adaptive timeout tracker (p95 calculation)
    # Mark as timeout so timeout samples don't skew p95 and cause oscillation
    record_request_completion(endpoint, elapsed, is_timeout=True)

    metrics = get_metrics()
    metrics.record_timeout_exceeded(endpoint)
    logger.warning(
        "Streaming timeout on %s after %.2f seconds (timeout: %.2f seconds)",
        endpoint,
        elapsed,
        timeout_seconds,
    )
    if metadata:
        metrics.record_request(metadata.endpoint, metadata.method, 503, elapsed)
        metrics.record_request_end(metadata.pre_route_endpoint)


def _record_streaming_completion_metrics(
    metadata: StreamingMetadata | None,
    endpoint: str,
    elapsed: float
) -> None:
    """Record metrics for successfully completed streaming response.

    Args:
        metadata: Streaming metadata from registry
        endpoint: Endpoint label for metrics
        elapsed: Total elapsed time in seconds
    """
    record_request_completion(endpoint, elapsed)
    if metadata:
        metrics = get_metrics()
        metrics.record_request(metadata.endpoint, metadata.method, metadata.status_code, elapsed)
        metrics.record_request_end(metadata.pre_route_endpoint)


class TimeoutMiddleware:  # pylint: disable=too-few-public-methods
    """Pure ASGI middleware for adaptive request timeouts (Phase 3.3).

    Calculates timeout based on observed p95 request duration. Under load, timeouts
    are reduced proportionally, allowing cheap requests to fail fast (DDoS protection)
    while preserving expensive requests when possible.

    Enforces an absolute response deadline even while a synchronous handler or
    streaming iterator is running in a worker thread. A 503 is sent before headers;
    an already-started stream is closed without changing its HTTP status.

    LIMITATION (Phase 4 - Load Balancing):
    A deadline does not interrupt CPU-bound Astropy calculations in worker threads.
    The application task is retained, its later response messages suppressed, and
    successful results still populate the response cache. Retrying before that
    work finishes may duplicate computation; 503 responses are not retried by the
    frontend queue. Additionally, fixed-window rate limiting
    ("N per minute") does NOT space requests evenly—all N can arrive in a burst.
    
    Combined effect under attack:
    - Batch requests (40s CPU each): 5/min limit = 200s CPU work if all arrive at once
    - 4 CPU cores need 50s to complete (all saturated)
    - Requests timeout after ~60s but work continues in background
    - Queue grows faster than it drains despite all requests timing out
    
    Conservative Phase 3 limits and frontend queue pacing (24 req/min) help
    but do NOT guarantee protection. True load shedding requires:
    - Admission control: Reject requests when in-flight work >= capacity threshold
    - Cancellable work: ProcessPoolExecutor with SIGTERM for genuine interruption
    - Per-endpoint tracking: Separate admission budgets for different CPU costs
    
    This approach is acceptable for single-instance if production load stays below
    capacity. Multi-instance deployments MUST implement Phase 4 admission control
    (reject before accepting) + cancellable work (interrupt via SIGTERM).

    See docs/LOAD_BALANCING_STRATEGY.md for Phase 4.1 (Admission Control) and Phase 4.2
    (Cancellable Work) design and dependencies.
    """

    def __init__(self, asgi_app):
        self.asgi_app = asgi_app
        self.background = BackgroundRequests()

    async def _handle_timeout_error(
        self, scope, send, endpoint, timeout_seconds, start_time, response_started
    ):
        """Bound delivery of a 503 or stream termination independently of computation."""
        scope["_timeout_middleware_generated"] = True
        get_metrics().record_timeout_exceeded(endpoint)
        if not response_started:
            # Response hasn't started yet; send proper 503
            logger.warning(
                "Request timeout on %s after %.2fs (load-based degradation)",
                endpoint,
                timeout_seconds
            )
            timeout_msg = (
                f'{{"error":"Request timeout",'
                f'"message":"Request exceeded {timeout_seconds:.1f}s timeout due to '
                f'system load","timeout_seconds":{timeout_seconds},'
                f'"endpoint":"{endpoint}"}}'
            ).encode()
            messages = [{
                "type": "http.response.start",
                "status": 503,
                "headers": [
                    [b"content-type", b"application/json"],
                    [b"content-length", str(len(timeout_msg)).encode()],
                ],
            }, {
                "type": "http.response.body",
                "body": timeout_msg,
                "more_body": False
            }]
        else:
            # Response already started; close body only
            elapsed = time.perf_counter() - start_time
            logger.warning(
                "Request timeout on %s after %.2fs (response started, stream cut off)",
                endpoint,
                elapsed
            )
            messages = [{
                "type": "http.response.body",
                "body": (
                    b'event: error\ndata: {"error": "timeout"}\n\n'
                    if scope.get("_response_is_sse", False) else b""
                ),
                "more_body": False
            }]
        try:
            async with asyncio.timeout(TIMEOUT_RESPONSE_SEND_SECONDS):
                for message in messages:
                    await send(message)
        except TimeoutError as exc:
            logger.warning(
                "Timeout response delivery failed on %s within %.2fs; failing response",
                endpoint, TIMEOUT_RESPONSE_SEND_SECONDS,
            )
            raise TimeoutError("Timeout response delivery exceeded its budget") from exc

    async def _handle_lifespan(self, scope, receive, send):
        async def receive_lifespan():
            message = await receive()
            if message["type"] == "lifespan.shutdown":
                await self.background.shutdown()
            return message
        await self.asgi_app(scope, receive_lifespan, send)

    def _handle_cancellation(self, task, endpoint, start_time):
        if not task.done():
            task.cancel()
            self.background.track(task, endpoint, start_time, reason=None)
        elif not task.cancelled():
            # Retrieve a failure racing with cancellation without replacing cancellation.
            exception = task.exception()
            if exception:
                logger.error("Request failed during cancellation on %s", endpoint,
                             exc_info=(type(exception), exception, exception.__traceback__))

    async def __call__(self, scope, receive, send):
        if scope["type"] == "lifespan":
            await self._handle_lifespan(scope, receive, send)
            return
        if scope["type"] != "http":
            await self.asgi_app(scope, receive, send)
            return

        # Derive bounded label from raw path BEFORE route matching
        endpoint = _get_pre_route_label(Request(scope))

        # Calculate adaptive timeout based on system performance
        timeout_seconds = calculate_adaptive_timeout(endpoint)

        # Track start time for timeout enforcement
        start_time = time.perf_counter()
        response_started = response_finished = detached = False
        active_send = None

        async def send_with_timeout(message):
            """The foreground owns send; detached work cannot write a late response."""
            nonlocal active_send
            if detached or response_finished:
                return

            async def forward():
                nonlocal response_started, response_finished
                await send(message)
                # Commit in the forwarding task, before the deadline waiter can resume.
                if message["type"] == "http.response.start":
                    response_started = True
                    scope["_response_is_sse"] = any(
                        name.lower() == b"content-type" and b"text/event-stream" in value.lower()
                        for name, value in message.get("headers", [])
                    )
                elif message["type"] == "http.response.body" and not message.get(
                    "more_body", False
                ):
                    response_finished = True

            active_send = asyncio.create_task(forward())
            try:
                await active_send
            finally:
                active_send = None

        async def receive_for_app():
            if detached:
                return {"type": "http.disconnect"}
            return await receive()

        task = asyncio.create_task(self.asgi_app(scope, receive_for_app, send_with_timeout))
        try:
            done, _ = await asyncio.wait({task}, timeout=timeout_seconds)
            if done:
                task.result()
                return
            detached = True
            if active_send is not None:
                active_send.cancel()
                await asyncio.gather(active_send, return_exceptions=True)
            if response_finished:
                # The response is complete, but teardown/dependencies are still running.
                self.background.track(task, endpoint, start_time, reason=None)
                return
            self.background.track(
                task, endpoint, start_time, reason=None if response_started else "timeout"
            )
            await self._handle_timeout_error(
                scope, send, endpoint, timeout_seconds, start_time, response_started
            )
        except asyncio.CancelledError:
            detached = True
            self._handle_cancellation(task, endpoint, start_time)
            raise


# Register pure ASGI middleware for metrics and timeout (after class definitions)
# These must be registered BEFORE the decorator-based @app.middleware middleware
# so they wrap the inner handlers first (LIFO: last-registered wraps innermost)
# Pure ASGI implementation properly detects streaming responses by checking headers,
# not relying on isinstance() which fails for BaseHTTPMiddleware's internal _StreamingResponse
app.add_middleware(TimeoutMiddleware)
app.add_middleware(MetricsMiddleware)


# Include the routes
app.include_router(router, prefix="/api/v1", tags=["astronomy"])
app.include_router(metrics_router, prefix="/api", tags=["monitoring"])


@app.get("/")
async def root():
    """Root endpoint with API information"""
    return {
        "message": "Astronomy API",
        "version": app.version,
        "docs": "/docs",
        "health": "ok"
    }


@app.get("/health")
async def health_check():
    """Health check endpoint"""
    return {"status": "healthy"}


@app.get("/cache-stats")
async def cache_statistics():
    """Cache statistics endpoint for monitoring response cache performance.

    Returns:
    - cached_entries: Number of active cache entries
    - max_size: Maximum cache capacity
    - utilization: Cache utilization percentage
    """
    return get_cache_stats()


@app.get("/rate-limit-stats")
async def rate_limit_statistics():
    """Rate limiting statistics endpoint for monitoring DDoS protection.

    Returns:
    - cached_entries: Number of active rate limit entries
    - storage_type: Storage backend used (memory for single instance)
    - enabled: Whether rate limiting is active
    - note: Information about multi-instance deployments
    """
    return get_rate_limit_stats()
