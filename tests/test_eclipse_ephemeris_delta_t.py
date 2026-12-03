"""DE440s kernel policy, Delta T model and classifier parity (issue #245, step 1)."""
import json
from pathlib import Path
from unittest.mock import patch

import pytest
from astropy.time import Time

from api.services import eclipse_ephemeris_kernel as kernel
from api.services import eclipse_time_model as tm
from api.services.eclipse_classification import (
    MODEL_METADATA, MODEL_REVISION, classify_solar_eclipse)

BASELINE = json.loads(
    (Path(__file__).parent / "fixtures" / "eclipse_builtin_baseline.json").read_text("utf-8"))


@pytest.fixture(autouse=True)
def _reset_kernel():
    kernel.reset_verification()
    yield
    kernel.reset_verification()


def test_delta_t_observed_2024():
    result = tm.delta_t(Time("2024-04-08T18:00", scale="utc"))
    assert result.source == "observed"
    assert 69.0 < result.seconds < 69.4


def test_delta_t_prediction_is_anchored_without_jump():
    last_mjd = tm._observed_range_mjd()[1]  # pylint: disable=protected-access
    last = Time(last_mjd, format="mjd", scale="utc")
    before = tm.delta_t(Time(last_mjd - 1, format="mjd", scale="utc"))
    after = tm.delta_t(Time(last_mjd + 30, format="mjd", scale="utc"))
    assert before.source == "observed"
    assert after.source == "predicted"
    assert abs(after.seconds - before.seconds) < 0.5
    far = tm.delta_t(Time("2100-06-01", scale="utc"))
    assert far.source == "predicted"
    assert far.uncertainty_seconds > after.uncertainty_seconds
    assert last.mjd == last_mjd


def test_delta_t_before_iers_uses_historical_model():
    assert tm.delta_t(Time("1920-01-01", scale="utc")).source == "historical_model"


@pytest.mark.parametrize("iso,status", [
    ("1899-12-31", "unsupported_before"), ("1900-06-01", "supported"),
    ("2100-06-01", "supported"), ("2101-01-01", "unsupported_after")])
def test_support_status(iso, status):
    assert tm.support_status(Time(iso, scale="utc")) == status


def test_unsupported_dates_are_rejected():
    with pytest.raises(tm.UnsupportedDateError) as info:
        tm.require_supported(Time("1850-01-01", scale="utc"))
    assert info.value.status == "unsupported_before"


def test_missing_kernel_fails_fast(tmp_path, monkeypatch):
    monkeypatch.setenv("CCV_DE440S_PATH", str(tmp_path / "missing.bsp"))
    with pytest.raises(kernel.EphemerisUnavailableError):
        kernel.verify_kernel()


def test_corrupt_kernel_fails_checksum(tmp_path, monkeypatch):
    bad = tmp_path / "de440s.bsp"
    bad.write_bytes(b"not a kernel")
    monkeypatch.setenv("CCV_DE440S_PATH", str(bad))
    with pytest.raises(kernel.EphemerisUnavailableError, match="(?i)sha|checksum"):
        kernel.verify_kernel()


def test_unreadable_kernel_is_unavailable_and_counted(tmp_path, monkeypatch):
    locked = tmp_path / "de440s.bsp"
    locked.write_bytes(b"x")
    monkeypatch.setenv("CCV_DE440S_PATH", str(locked))
    with patch.object(kernel, "_sha256", side_effect=PermissionError("denied")), \
            patch.object(kernel, "record_ephemeris_kernel_safe") as record:
        with pytest.raises(kernel.EphemerisUnavailableError, match="unreadable"):
            kernel.verify_kernel()
    assert record.call_args.args[0] is False


def test_kernel_metrics_are_recorded():
    with patch.object(kernel, "record_ephemeris_kernel_safe") as record:
        kernel.verify_kernel()
        kernel.verify_kernel()
    record.assert_called_once()
    assert record.call_args.args[0] is True


def test_beyond_kernel_coverage_is_unsupported():
    with pytest.raises(tm.UnsupportedDateError):
        kernel.moon(Time("2185-07-26", scale="utc"))


def test_model_revision_and_metadata():
    assert MODEL_REVISION.endswith("v5-de440s")
    assert MODEL_METADATA["ephemeris"] == "de440s"
    assert MODEL_METADATA["delta_t"] == tm.DELTA_T_MODEL


@pytest.mark.parametrize("case_id", sorted(BASELINE["cases"]))
def test_classification_parity_with_builtin_baseline(case_id):
    expected = BASELINE["cases"][case_id]
    result = classify_solar_eclipse(Time(expected["seed"], scale="utc"))
    assert result.global_type == expected["global_type"]
    assert result.maximum_phase == expected["maximum_phase"]
    assert result.central_path.central == expected["central"]
    assert result.central_path.hybrid_sequence == expected["hybrid_sequence"]
    shift = abs((result.greatest_eclipse_time
                 - Time(expected["greatest_eclipse_utc"], scale="utc")).to_value("sec"))
    assert shift < 120
    assert abs(result.size_ratio - expected["size_ratio"]) < 0.002
