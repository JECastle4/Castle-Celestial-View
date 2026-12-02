"""JPL DE440s kernel location, verification and scoped body positions.

The kernel is a deployment artifact fetched by ``scripts/fetch_de440s.py`` and
located through ``CCV_DE440S_PATH`` (default ``data/ephemeris/de440s.bsp``).
There is no fallback ephemeris: a missing, corrupt or too-narrow kernel raises
``EphemerisUnavailableError``. The kernel path is passed to Astropy per call, so
no global ephemeris state is changed for non-eclipse services.
"""

import hashlib
import os
import threading
import time
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from jplephem.exceptions import OutOfRangeError
from astropy.coordinates import (
    GCRS, CartesianRepresentation, SkyCoord, get_body_barycentric,
)
from astropy.time import Time, TimeDelta
import astropy.units as u

from api.metrics import record_ephemeris_kernel_safe
from api.services.eclipse_time_model import (
    SUPPORTED_END_ISO, SUPPORTED_START_ISO, UnsupportedDateError)

EPHEMERIS_ID = "de440s"
C_KM_S = 299792.458
KERNEL_ENV_VAR = "CCV_DE440S_PATH"
DEFAULT_KERNEL_PATH = Path(__file__).resolve().parents[2] / "data" / "ephemeris" / "de440s.bsp"
KERNEL_URL = "https://naif.jpl.nasa.gov/pub/naif/generic_kernels/spk/planets/de440s.bsp"
KERNEL_SHA256 = "c1c7feeab882263fc493a9d5a5b2ddd71b54826cdf65d8d17a76126b260a49f2"

_STATE = {"path": None}
_LOCK = threading.Lock()


class EphemerisUnavailableError(RuntimeError):
    """The pinned DE440s kernel is missing, altered or does not cover the range."""


@dataclass(frozen=True)
class KernelInfo:
    """Identity of the verified kernel."""

    ephemeris: str
    sha256: str
    path: str


def kernel_path():
    """Return the configured kernel path."""
    return Path(os.environ.get(KERNEL_ENV_VAR) or DEFAULT_KERNEL_PATH)


def _sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def _check_coverage(path):
    from jplephem.spk import SPK  # pylint: disable=import-outside-toplevel
    start = Time(SUPPORTED_START_ISO, scale="utc").tdb.jd
    end = Time(SUPPORTED_END_ISO, scale="utc").tdb.jd
    kernel = SPK.open(str(path))
    try:
        for segment in kernel.segments:
            if segment.start_jd > start or segment.end_jd < end:
                raise EphemerisUnavailableError(
                    "DE440s kernel does not cover 1900-2100")
    finally:
        kernel.close()


def _verify(path):
    if not path.is_file():
        raise EphemerisUnavailableError(
            f"DE440s kernel not found at {path}; run scripts/fetch_de440s.py "
            f"or set {KERNEL_ENV_VAR}")
    if _sha256(path) != KERNEL_SHA256:
        raise EphemerisUnavailableError(f"DE440s kernel at {path} failed SHA-256 check")
    try:
        _check_coverage(path)
    except ImportError as error:
        raise EphemerisUnavailableError("jplephem is not installed") from error
    except EphemerisUnavailableError:
        raise
    except Exception as error:  # corrupt/unreadable kernel
        raise EphemerisUnavailableError(f"DE440s kernel unreadable: {error}") from error


def verify_kernel() -> KernelInfo:
    """Verify (once per path) and return the kernel identity; raise if unusable."""
    path = kernel_path()
    with _LOCK:
        if _STATE["path"] != str(path):
            started = time.perf_counter()
            try:
                _verify(path)
            except EphemerisUnavailableError:
                record_ephemeris_kernel_safe(False, time.perf_counter() - started)
                raise
            record_ephemeris_kernel_safe(True, time.perf_counter() - started)
            _STATE["path"] = str(path)
    return KernelInfo(EPHEMERIS_ID, KERNEL_SHA256, str(path))


def reset_verification():
    """Forget the verification result (tests)."""
    with _LOCK:
        _STATE["path"] = None


def _barycentric_km(name, time_obj, path):
    try:
        return get_body_barycentric(name, time_obj, ephemeris=path).xyz.to_value(u.km)
    except OutOfRangeError as exc:
        raise UnsupportedDateError("outside_kernel_coverage") from exc


def _gcrs(vectors_km, time_obj):
    cartesian = CartesianRepresentation(
        vectors_km[0] * u.km, vectors_km[1] * u.km, vectors_km[2] * u.km)
    return SkyCoord(GCRS(cartesian, obstime=time_obj))


def sun(time_obj):
    """Geocentric Sun at light-retarded emission time, from DE440s.

    The Sun is evaluated at the time its light left it, so the Sun-Moon axis is
    the physical shadow axis (planetary aberration included); the Moon is not
    retarded because the shadow forms where the Moon is at the instant.
    """
    path = verify_kernel().path
    earth = _barycentric_km("earth", time_obj, path)
    retarded = time_obj
    for _ in range(3):
        sun_vector = _barycentric_km("sun", retarded, path) - earth
        light_time = np.linalg.norm(sun_vector, axis=0) / C_KM_S
        retarded = time_obj - TimeDelta(light_time, format="sec")
    return _gcrs(sun_vector, time_obj)


def moon(time_obj):
    """Geometric geocentric Moon at the instant, from DE440s."""
    path = verify_kernel().path
    return _gcrs(_barycentric_km("moon", time_obj, path)
                 - _barycentric_km("earth", time_obj, path), time_obj)
