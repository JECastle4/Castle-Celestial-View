"""Supported-date policy and Delta T (TT-UT1) model for eclipse calculations.

Observed values come from the IERS-B table bundled with astropy (no downloads).
Beyond the last observation the Espenak/Meeus polynomial is used, anchored to
the last observed value so the series has no jump. Before 1962 the same
polynomial is used and labelled ``historical_model``.
"""

# astropy's IERS table type is not understood by pylint's inference.
# pylint: disable=unsubscriptable-object
import threading
from dataclasses import dataclass
from functools import lru_cache
from typing import Literal

import numpy as np
from astropy.time import Time
import astropy.units as u
from astropy.utils import iers

from api.metrics import record_delta_t_safe

SUPPORTED_START_ISO = "1900-01-01T00:00:00"
SUPPORTED_END_ISO = "2100-12-31T23:59:59"
DELTA_T_MODEL = "iers-b-observed+espenak-meeus-anchored-v1"
TT_MINUS_TAI_SECONDS = 32.184

DeltaTSource = Literal["observed", "predicted", "historical_model"]
SupportStatus = Literal["supported", "unsupported_before", "unsupported_after"]

# Policy uncertainties (seconds, 1 sigma-like bounds), not IERS products.
HISTORICAL_UNCERTAINTY_SECONDS = 0.5
PREDICTION_START_UNCERTAINTY_SECONDS = 0.1
PREDICTION_END_UNCERTAINTY_SECONDS = 6.0

_LOCK = threading.Lock()


class UnsupportedDateError(ValueError):
    """Raised when a date is outside the supported eclipse range."""

    def __init__(self, status):
        super().__init__(
            f"Date is outside the supported range {SUPPORTED_START_ISO[:10]} "
            f"to {SUPPORTED_END_ISO[:10]} ({status})"
        )
        self.status = status


@dataclass(frozen=True)
class DeltaT:
    """Delta T = TT - UT1 with provenance."""

    seconds: float
    source: DeltaTSource
    uncertainty_seconds: float
    model: str = DELTA_T_MODEL


def _supported_bounds():
    return Time(SUPPORTED_START_ISO, scale="utc"), Time(SUPPORTED_END_ISO, scale="utc")


def support_status(time_obj) -> SupportStatus:
    """Return whether a scalar time lies inside the supported date range."""
    start, end = _supported_bounds()
    if time_obj < start:
        return "unsupported_before"
    if time_obj > end:
        return "unsupported_after"
    return "supported"


def require_supported(time_obj):
    """Raise UnsupportedDateError when the time is outside the supported range."""
    status = support_status(time_obj)
    if status != "supported":
        raise UnsupportedDateError(status)


def _decimal_year(time_obj):
    """Return the Espenak/Meeus decimal year (month midpoint convention)."""
    utc = time_obj.utc
    year, month = int(utc.datetime.year), int(utc.datetime.month)
    return year + (month - 0.5) / 12.0


def _polynomial(y):  # pylint: disable=too-many-return-statements
    """Espenak & Meeus (2006) Delta T polynomial, seconds, for 1900-2150."""
    if y < 1920:
        t = y - 1900
        return (-2.79 + 1.494119 * t - 0.0598939 * t ** 2
                + 0.0061966 * t ** 3 - 0.000197 * t ** 4)
    if y < 1941:
        t = y - 1920
        return 21.20 + 0.84493 * t - 0.076100 * t ** 2 + 0.0020936 * t ** 3
    if y < 1961:
        t = y - 1950
        return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547
    if y < 1986:
        t = y - 1975
        return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718
    if y < 2005:
        t = y - 2000
        return (63.86 + 0.3345 * t - 0.060374 * t ** 2 + 0.0017275 * t ** 3
                + 0.000651814 * t ** 4 + 0.00002373599 * t ** 5)
    if y < 2050:
        t = y - 2000
        return 62.92 + 0.32217 * t + 0.005589 * t ** 2
    return -20 + 32 * ((y - 1820) / 100) ** 2 - 0.5628 * (2150 - y)


@lru_cache(maxsize=1)
def _iers_b():
    with _LOCK:
        return iers.IERS_B.open()


def _tt_minus_utc_seconds(time_obj):
    tt, utc = time_obj.tt, time_obj.utc
    return float(((tt.jd1 - utc.jd1) + (tt.jd2 - utc.jd2)) * 86400.0)


def _observed_delta_t(time_obj):
    table = _iers_b()
    ut1_utc = float(u.Quantity(table.ut1_utc(time_obj.utc.jd1, time_obj.utc.jd2)).to_value(u.s))
    return _tt_minus_utc_seconds(time_obj) - ut1_utc


def _observed_range_mjd():
    mjd = _iers_b()["MJD"]
    return float(mjd[0].value), float(mjd[-1].value) - 1e-4  # stay inside the interpolation edge


def _observed_uncertainty(time_obj):
    table = _iers_b()
    mjd = np.asarray(table["MJD"].value, dtype=float)
    index = int(np.clip(np.searchsorted(mjd, time_obj.utc.mjd), 0, len(mjd) - 1))
    sigma = float(u.Quantity(table["e_UT1_UTC"][index]).to_value(u.s))
    return sigma if np.isfinite(sigma) else 0.001


@lru_cache(maxsize=1)
def _anchor():
    """Return (last observed time, its decimal year, its observed Delta T)."""
    _, last_mjd = _observed_range_mjd()
    last = Time(last_mjd, format="mjd", scale="utc")
    return last, _decimal_year(last), _observed_delta_t(last)


def delta_t(time_obj) -> DeltaT:
    """Return Delta T (TT-UT1) with source and uncertainty for a scalar time."""
    if not time_obj.isscalar:
        raise ValueError("delta_t requires a scalar time")
    try:
        require_supported(time_obj)
    except UnsupportedDateError as error:
        record_delta_t_safe(error.status)
        raise
    result = _delta_t_supported(time_obj)
    record_delta_t_safe(result.source)
    return result


def _delta_t_supported(time_obj) -> DeltaT:
    first_mjd, last_mjd = _observed_range_mjd()
    mjd = float(time_obj.utc.mjd)
    if first_mjd <= mjd <= last_mjd:
        return DeltaT(_observed_delta_t(time_obj), "observed",
                      _observed_uncertainty(time_obj))
    year = _decimal_year(time_obj)
    if mjd < first_mjd:
        return DeltaT(_polynomial(year), "historical_model",
                      HISTORICAL_UNCERTAINTY_SECONDS)
    _, anchor_year, anchor_value = _anchor()
    seconds = anchor_value + _polynomial(year) - _polynomial(anchor_year)
    span = max(2100.99 - anchor_year, 1e-9)
    fraction = min(max((year - anchor_year) / span, 0.0), 1.0)
    uncertainty = (PREDICTION_START_UNCERTAINTY_SECONDS
                   + (PREDICTION_END_UNCERTAINTY_SECONDS
                      - PREDICTION_START_UNCERTAINTY_SECONDS) * fraction ** 2)
    return DeltaT(float(seconds), "predicted", float(uncertainty))
