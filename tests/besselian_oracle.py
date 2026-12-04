"""Independent Besselian-element oracle built from NASA's published elements.

It shares no code with the DE440s implementation: shadow geometry comes only from the
polynomial elements in ``tests/fixtures/nasa_besselian_elements.json`` (Espenak,
VSOP87/ELP2000-85, mean lunar radius, no limb profile). It answers "is this surface
point inside the umbra/penumbra at some time" and reports how far from the boundary
it is, as a margin in kilometres on the fundamental plane.
"""

import json
from pathlib import Path

import numpy as np

EARTH_EQ_KM = 6378.137
FLATTENING_RATIO = 0.99664719  # b/a used by Meeus/Espenak
EARTH_ROTATION_DEG_PER_S = 0.00417807
STEP_S = 10.0
ELEMENTS = json.loads(
    (Path(__file__).parent / "fixtures" / "nasa_besselian_elements.json").read_text(encoding="utf-8"))["events"]


def _poly(coefficients, t):
    return sum(c * t ** n for n, c in enumerate(coefficients))


class Besselian:
    """Shadow geometry for one eclipse; times are TDT hours."""

    def __init__(self, date, half_span_hours=3.0):
        data = ELEMENTS[date]
        self.data = data
        self.t0 = data["t0_tdt_hours"]
        self.tan_f1, self.tan_f2 = data["tan_f1"], data["tan_f2"]
        self.t = np.arange(-half_span_hours, half_span_hours + 1e-9, STEP_S / 3600.0)
        self.el = {name: _poly(coef, self.t) for name, coef in data["coefficients"].items()}

    def at(self, name, t):
        return _poly(self.data["coefficients"][name], t)

    @staticmethod
    def _observer(lat_deg, lon_east_deg):
        u = np.arctan(FLATTENING_RATIO * np.tan(np.radians(lat_deg)))
        return FLATTENING_RATIO * np.sin(u), np.cos(u), np.radians(lon_east_deg)

    def project(self, lat_deg, lon_east_deg):
        """(xi, eta, zeta) arrays shaped (points, times) in Earth radii."""
        rho_sin, rho_cos, lon = self._observer(np.atleast_1d(lat_deg)[:, None], np.atleast_1d(lon_east_deg)[:, None])
        d = np.radians(self.el["d"])[None, :]
        # Espenak: elements are tabulated in TDT, so the Earth-fixed hour angle drops ΔT of rotation.
        mu = self.el["mu"] - EARTH_ROTATION_DEG_PER_S * self.data["delta_t_seconds"]
        hour_angle = np.radians(mu)[None, :] + lon
        xi = rho_cos * np.sin(hour_angle)
        eta = rho_sin * np.cos(d) - rho_cos * np.sin(d) * np.cos(hour_angle)
        zeta = rho_sin * np.sin(d) + rho_cos * np.cos(d) * np.cos(hour_angle)
        return xi, eta, zeta

    def margins_km(self, lat_deg, lon_east_deg):
        """Best (over time) cone margins in km for each point: positive means inside.

        Returns (umbra, penumbra, sunlit_at_best) arrays. The margin is
        |L| - distance from the axis, measured on the fundamental plane.
        """
        xi, eta, zeta = self.project(lat_deg, lon_east_deg)
        rho = np.hypot(xi - self.el["x"][None, :], eta - self.el["y"][None, :])
        l1 = self.el["l1"][None, :] - zeta * self.tan_f1
        l2 = np.abs(self.el["l2"][None, :] - zeta * self.tan_f2)
        up = np.where(zeta > 0, (l2 - rho) * EARTH_EQ_KM, -1e9)
        pe = np.where(zeta > 0, (l1 - rho) * EARTH_EQ_KM, -1e9)
        up_idx, pe_idx = up.argmax(axis=1), pe.argmax(axis=1)
        rows = np.arange(len(up))
        return up[rows, up_idx], pe[rows, pe_idx], pe[rows, pe_idx] > -1e8

    def min_axis_distance_km(self, lat_deg, lon_east_deg):
        """Closest approach of the shadow axis to each point, in km on the fundamental plane."""
        xi, eta, _ = self.project(lat_deg, lon_east_deg)
        return np.hypot(xi - self.el["x"][None, :], eta - self.el["y"][None, :]).min(axis=1) * EARTH_EQ_KM
