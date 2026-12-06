"""
Prometheus metrics collection for API monitoring.

Provides MetricsCollector singleton that tracks:
- HTTP request latency/throughput (via middleware)
- Response cache hits/misses, retained size estimates, entries, evictions, and expirations
- Rate limiting statistics
- Astropy computation metrics
- Bounded error categories emitted by HTTP middleware
- Work completing after a deadline or observed client disconnect

Metrics are process-local; duration measurements are wall-clock time, not CPU time.
"""

from typing import Optional
from prometheus_client import (
    Counter, Histogram, Gauge, REGISTRY, generate_latest
)

_HTTP_METHODS = frozenset({
    'CONNECT', 'DELETE', 'GET', 'HEAD', 'OPTIONS', 'PATCH', 'POST', 'PUT', 'TRACE',
})


class MetricsCollector:  # pylint: disable=too-many-instance-attributes
    """
    Singleton metrics collector using prometheus_client.

    Tracks request-level HTTP metrics via middleware, cache performance from the
    response cache decorator, rate limiting hits, and computation metrics from
    service functions.
    """

    _instance: Optional['MetricsCollector'] = None
    _initialized: bool = False

    def __new__(cls) -> 'MetricsCollector':
        """Singleton pattern - return existing instance or create new one."""
        if cls._instance is None:
            cls._instance = super().__new__(cls)
        return cls._instance

    def __init__(self):
        """Initialize metrics (only once per singleton)."""
        if MetricsCollector._initialized:
            return
        MetricsCollector._initialized = True

        # Request-level metrics (HTTP middleware)
        self.http_request_duration = Histogram(
            'http_request_duration_seconds',
            'HTTP request duration in seconds',
            labelnames=['endpoint', 'method', 'status'],
            buckets=(
                0.1, 0.5, 1, 2, 5, 10, 30, 60, 90, 120, 150, 180, 210, 240,
                270, 300, 360, 600
            ),
        )

        self.http_requests_total = Counter(
            'http_requests_total',
            'Total HTTP requests',
            labelnames=['endpoint', 'method', 'status'],
        )

        self.http_requests_in_progress = Gauge(
            'http_requests_in_progress',
            'HTTP requests currently in progress',
            labelnames=['endpoint'],
        )

        # Response-cache metrics use endpoint function names, not request keys.
        self.cache_hits_total = Counter(
            'cache_hits_total',
            'Total cache hits',
            labelnames=['endpoint'],
        )

        self.cache_misses_total = Counter(
            'cache_misses_total',
            'Total cache misses',
            labelnames=['endpoint'],
        )

        self.cache_memory_bytes = Gauge(
            'cache_memory_bytes',
            'Estimated retained response size in bytes (not process RSS)',
            labelnames=['endpoint'],
        )

        self.cache_entry_count = Gauge(
            'cache_entry_count',
            'Number of entries in cache',
            labelnames=['endpoint'],
        )

        self.cache_evictions_total = Counter(
            'cache_evictions_total',
            'Total cache evictions (LRU)',
            labelnames=['endpoint'],
        )

        self.cache_expirations_total = Counter(
            'cache_expirations_total',
            'Total expired cache entries removed',
            labelnames=['endpoint'],
        )

        # Rate limiting metrics
        self.rate_limit_exceeded_total = Counter(
            'rate_limit_exceeded_total',
            'Total rate limit exceeded responses (429)',
            labelnames=['endpoint'],
        )

        # Astropy computation metrics
        self.astropy_calls_total = Counter(
            'astropy_calls_total',
            'Total astropy function calls',
            labelnames=['endpoint', 'operation'],
        )

        # Eclipse ephemeris kernel and Delta T provenance
        self.ephemeris_kernel_verifications_total = Counter(
            'ephemeris_kernel_verifications_total',
            'DE440s kernel verification attempts',
            labelnames=['outcome'],
        )
        self.ephemeris_kernel_ready = Gauge(
            'ephemeris_kernel_ready',
            '1 when the DE440s kernel last verified successfully, else 0',
        )
        self.ephemeris_kernel_verification_seconds = Histogram(
            'ephemeris_kernel_verification_seconds',
            'DE440s kernel verification duration',
        )
        self.delta_t_evaluations_total = Counter(
            'delta_t_evaluations_total',
            'Delta T evaluations by source or unsupported status',
            labelnames=['source'],
        )

        self.visibility_map_compute_seconds = Histogram(
            'visibility_map_compute_seconds',
            'Eclipse visibility-map computation time on cache miss',
            labelnames=['map_status', 'kind'],
            buckets=(0.5, 1, 2, 3, 4, 5, 7.5, 10, 20, 60),
        )

        # Event processing metrics (for streaming/batch endpoints)
        self.events_processed_total = Counter(
            'events_processed_total',
            'Total events processed',
            labelnames=['endpoint', 'event_type'],
        )

        # HTTP middleware owns classification and exactly-once error recording.
        self.errors_total = Counter(
            'errors_total',
            'Total errors by type',
            labelnames=['endpoint', 'error_type', 'status'],
        )

        # Timeout metrics (Phase 3.3 - graceful degradation)
        self.timeout_exceeded_total = Counter(
            'timeout_exceeded_total',
            'Total requests that exceeded timeout due to load',
            labelnames=['endpoint'],
        )
        self.abandoned_work_total = Counter(
            'abandoned_work_total',
            'Completed work after a timeout or observed client disconnect',
            labelnames=['endpoint', 'reason'],
        )
        self.abandoned_work_duration = Histogram(
            'abandoned_work_duration_seconds',
            'Total wall-clock duration of completed abandoned work (not CPU time)',
            labelnames=['endpoint'],
            buckets=(0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 240, 300, 600),
        )
        self.abandoned_work_in_progress = Gauge(
            'abandoned_work_in_progress',
            'Non-streaming requests still running after their response deadline',
            labelnames=['endpoint'],
        )

    def record_request(
        self,
        endpoint: str,
        method: str,
        status_code: int,
        duration_seconds: float,
    ) -> None:
        """Record HTTP request metrics."""
        status = str(status_code)
        if method not in _HTTP_METHODS:
            method = 'OTHER'
        self.http_request_duration.labels(
            endpoint=endpoint, method=method, status=status
        ).observe(duration_seconds)
        self.http_requests_total.labels(
            endpoint=endpoint, method=method, status=status
        ).inc()

    def record_request_start(self, endpoint: str) -> None:
        """Increment in-progress request counter."""
        self.http_requests_in_progress.labels(endpoint=endpoint).inc()

    def record_request_end(self, endpoint: str) -> None:
        """Decrement in-progress request counter."""
        self.http_requests_in_progress.labels(endpoint=endpoint).dec()

    def record_cache_hit(self, endpoint: str) -> None:
        """Record cache hit."""
        self.cache_hits_total.labels(endpoint=endpoint).inc()

    def record_cache_miss(self, endpoint: str) -> None:
        """Record cache miss."""
        self.cache_misses_total.labels(endpoint=endpoint).inc()

    def record_cache_memory(self, endpoint: str, bytes_used: int, entry_count: int) -> None:
        """Update retained response size estimates (not RSS) and entry count."""
        self.cache_memory_bytes.labels(endpoint=endpoint).set(bytes_used)
        self.cache_entry_count.labels(endpoint=endpoint).set(entry_count)

    def record_cache_eviction(self, endpoint: str) -> None:
        """Record cache eviction event."""
        self.cache_evictions_total.labels(endpoint=endpoint).inc()

    def record_cache_expiration(self, endpoint: str) -> None:
        """Record an expired entry when it is removed, not when its TTL elapses."""
        self.cache_expirations_total.labels(endpoint=endpoint).inc()

    def record_rate_limit_exceeded(self, endpoint: str) -> None:
        """Record rate limit exceeded (429 response)."""
        self.rate_limit_exceeded_total.labels(endpoint=endpoint).inc()

    def record_astropy_call(self, endpoint: str, operation: str, count: int = 1) -> None:
        """Record astropy function call."""
        self.astropy_calls_total.labels(endpoint=endpoint, operation=operation).inc(count)

    def record_ephemeris_kernel(self, ready: bool, seconds: float) -> None:
        """Record a DE440s kernel verification."""
        self.ephemeris_kernel_verifications_total.labels(
            outcome='ok' if ready else 'failed').inc()
        self.ephemeris_kernel_ready.set(1 if ready else 0)
        self.ephemeris_kernel_verification_seconds.observe(seconds)

    def record_delta_t(self, source: str) -> None:
        """Record a Delta T evaluation source or unsupported status."""
        self.delta_t_evaluations_total.labels(source=source).inc()

    def record_visibility_map_compute(self, map_status: str, seconds: float,
                                      kind: str = 'solar') -> None:
        """Record visibility-map compute time by bounded map status and event kind."""
        self.visibility_map_compute_seconds.labels(
            map_status=map_status, kind=kind).observe(seconds)

    def record_event_processed(self, endpoint: str, event_type: str, count: int = 1) -> None:
        """Record event processing."""
        self.events_processed_total.labels(endpoint=endpoint, event_type=event_type).inc(count)

    def record_error(
        self,
        endpoint: str,
        error_type: str,
        status_code: int = 500,
    ) -> None:
        """Record error occurrence."""
        status = str(status_code)
        self.errors_total.labels(
            endpoint=endpoint, error_type=error_type, status=status
        ).inc()

    def record_abandoned_work(self, endpoint: str, reason: str, duration: float) -> None:
        """Record completed abandoned work; callers supply bounded endpoint/reason labels."""
        self.abandoned_work_total.labels(endpoint=endpoint, reason=reason).inc()
        self.abandoned_work_duration.labels(endpoint=endpoint).observe(duration)

    def record_timeout_exceeded(self, endpoint: str) -> None:
        """Record request timeout due to load (Phase 3.3 graceful degradation)."""
        self.timeout_exceeded_total.labels(endpoint=endpoint).inc()

    def get_metrics_text(self) -> bytes:
        """Return metrics in Prometheus text format."""
        return generate_latest(REGISTRY)


# Singleton instance
_METRICS_INSTANCE = None


def get_metrics() -> MetricsCollector:
    """Get or create the metrics collector singleton."""
    global _METRICS_INSTANCE  # pylint: disable=global-statement
    if _METRICS_INSTANCE is None:
        _METRICS_INSTANCE = MetricsCollector()
    return _METRICS_INSTANCE


# Helper for test mode detection (consistent with rate_limiter.py)
def _is_test_mode() -> bool:
    """Detect pytest without treating dependency imports as test execution."""
    import sys  # pylint: disable=import-outside-toplevel
    return 'pytest' in sys.modules


# Shared metric recording helpers to avoid code duplication


def record_cache_hit_safe(endpoint: str) -> None:
    """Safely record cache hit metric (Phase 3.2 monitoring)."""
    if _is_test_mode():
        return
    try:
        get_metrics().record_cache_hit(endpoint)
    except ImportError:
        pass


def record_cache_miss_safe(endpoint: str) -> None:
    """Safely record cache miss metric (Phase 3.2 monitoring)."""
    if _is_test_mode():
        return
    try:
        get_metrics().record_cache_miss(endpoint)
    except ImportError:
        pass


def record_cache_lifecycle_safe(
    event: str, endpoint: str, bytes_used: int, entry_count: int,
) -> None:
    """Safely publish response-cache state and capacity/expiration removals."""
    if _is_test_mode():
        return
    try:
        metrics = get_metrics()
        metrics.record_cache_memory(endpoint, bytes_used, entry_count)
        if event == 'eviction':
            metrics.record_cache_eviction(endpoint)
        elif event == 'expiration':
            metrics.record_cache_expiration(endpoint)
    except ImportError:
        pass


def record_astropy_call_safe(endpoint: str, operation: str, count: int = 1) -> None:
    """Safely record astropy call metric (Phase 3.2 monitoring)."""
    if _is_test_mode():
        return
    try:
        get_metrics().record_astropy_call(endpoint, operation, count)
    except ImportError:
        pass


def record_ephemeris_kernel_safe(ready: bool, seconds: float) -> None:
    """Safely record a DE440s kernel verification."""
    if _is_test_mode():
        return
    try:
        get_metrics().record_ephemeris_kernel(ready, seconds)
    except ImportError:
        pass


def record_visibility_map_compute_safe(map_status: str, seconds: float,
                                       kind: str = 'solar') -> None:
    """Safely record visibility-map compute time."""
    if _is_test_mode():
        return
    try:
        get_metrics().record_visibility_map_compute(map_status, seconds, kind)
    except ImportError:
        pass


def record_delta_t_safe(source: str) -> None:
    """Safely record a Delta T evaluation source or unsupported status."""
    if _is_test_mode():
        return
    try:
        get_metrics().record_delta_t(source)
    except ImportError:
        pass


def record_event_processed_safe(endpoint: str, event_type: str, count: int = 1) -> None:
    """Safely record event processing metric (Phase 3.2 monitoring)."""
    if _is_test_mode():
        return
    try:
        get_metrics().record_event_processed(endpoint, event_type, count)
    except ImportError:
        pass
