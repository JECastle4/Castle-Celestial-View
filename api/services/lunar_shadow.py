"""Lunar eclipse shadow model (Herald & Sinnott 2014), as used by EclipseWise.

Earth's umbra and penumbra are elliptical: the effective radius of the atmosphere-
inflated Earth depends on the position angle (psi) of the Moon from the shadow axis.

    R(psi) = 1 + h - f * sin^2(psi) * cos^2(delta_sun + g * sin(psi))
    umbra    = R_u * pi_m - s_s + pi_s
    penumbra = R_p * pi_m + s_s + pi_s

h is the height of the shadow-forming layer (87 km), f the flattening term, pi_m and
pi_s the equatorial horizontal parallaxes of the Moon and Sun, and s_s the Sun's
semi-diameter. Psi and the Sun's declination are taken in the true equator of date.

Two further conventions are needed to reproduce the published contact times:
  * the Moon is retarded by one light-time, and
  * the Moon's distance from the shadow axis is the orthographic (planar) distance
    sin(theta), not the angle theta.

Validated against 228 EclipseWise eclipses for 2001-2100 (see
scripts/research/lunar_shadow_model/README.md). Quantities here are angular, in radians.
"""

import math
from dataclasses import dataclass

import erfa
import numpy as np
import astropy.units as u

from api.services import eclipse_ephemeris_kernel as eclipse_kernel

SHADOW_MODEL_ID = "herald-sinnott-2014"

AU_KM = 149597870.7
EARTH_EQUATORIAL_RADIUS_KM = 6378.137
EARTH_FLATTENING_TERM = 0.003353
SHADOW_LAYER_HEIGHT = 87.0 / EARTH_EQUATORIAL_RADIUS_KM
MOON_RADIUS_RATIO = 0.2725076
ARCSEC_RAD = math.pi / (180 * 3600)
SOLAR_PARALLAX_1AU_RAD = 8.794148 * ARCSEC_RAD
SOLAR_SEMI_DIAMETER_1AU_RAD = 959.63 * ARCSEC_RAD


@dataclass(frozen=True)
class LunarShadowGeometry:
    """Shadow radii and the Moon's offset from the shadow axis at one instant."""

    axis_distance: float          # sin(theta) (2 - sin(theta) sunward of 90 deg), planar distance
    separation: float             # theta, true Moon-to-axis angle (radians)
    penumbral_radius: float
    umbral_radius: float
    moon_semi_diameter: float
    gamma: float                  # signed axis distance in Earth radii; physical only near full moon
    position_angle_deg: float     # Moon's position angle from the axis, from north through east

    @property
    def penumbral_margin(self):
        """Positive while the Moon's disc overlaps the penumbra."""
        return self.penumbral_radius + self.moon_semi_diameter - self.axis_distance

    @property
    def umbral_margin(self):
        """Positive while the Moon's disc overlaps the umbra."""
        return self.umbral_radius + self.moon_semi_diameter - self.axis_distance

    @property
    def total_margin(self):
        """Positive while the Moon's disc is entirely inside the umbra."""
        return self.umbral_radius - self.moon_semi_diameter - self.axis_distance

    @property
    def penumbral_magnitude(self):
        return self.penumbral_margin / (2 * self.moon_semi_diameter)

    @property
    def umbral_magnitude(self):
        return self.umbral_margin / (2 * self.moon_semi_diameter)


def _earth_radius(psi, sun_dec, tilt_sign, parallax_sign, solar_semi_diameter, solar_parallax):
    radius = 1 + SHADOW_LAYER_HEIGHT
    for _ in range(2):
        shift = tilt_sign * (solar_semi_diameter + parallax_sign * radius * solar_parallax)
        radius = (1 + SHADOW_LAYER_HEIGHT
                  - EARTH_FLATTENING_TERM * math.sin(psi) ** 2
                  * math.cos(sun_dec + shift * math.sin(psi)) ** 2)
    return radius


def lunar_shadow_geometry(time_obj):
    """Evaluate the shadow model at a scalar astropy Time."""
    sun = eclipse_kernel.sun(time_obj).cartesian.xyz.to_value(u.km)
    moon = eclipse_kernel.moon_light_time(time_obj).cartesian.xyz.to_value(u.km)

    tt = time_obj.tt
    rotation = erfa.pnm06a(tt.jd1, tt.jd2)  # GCRS -> true equator and equinox of date
    sun, moon = rotation @ sun, rotation @ moon
    sun_distance = float(np.linalg.norm(sun))
    moon_distance = float(np.linalg.norm(moon))

    axis = -sun / sun_distance
    moon_unit = moon / moon_distance
    axis_ra = math.atan2(axis[1], axis[0])
    axis_dec = math.asin(axis[2])
    east = np.array([-math.sin(axis_ra), math.cos(axis_ra), 0.0])
    north = np.array([-math.sin(axis_dec) * math.cos(axis_ra),
                      -math.sin(axis_dec) * math.sin(axis_ra),
                      math.cos(axis_dec)])
    x_offset = float(moon_unit @ east)
    y_offset = float(moon_unit @ north)
    separation = math.atan2(float(np.linalg.norm(np.cross(moon_unit, axis))), float(moon_unit @ axis))
    psi = math.atan2(y_offset, x_offset)

    moon_parallax = math.asin(EARTH_EQUATORIAL_RADIUS_KM / moon_distance)
    solar_parallax = SOLAR_PARALLAX_1AU_RAD * AU_KM / sun_distance
    solar_semi_diameter = SOLAR_SEMI_DIAMETER_1AU_RAD * AU_KM / sun_distance
    sun_dec = -axis_dec

    umbral_earth = _earth_radius(psi, sun_dec, 1, -1, solar_semi_diameter, solar_parallax)
    penumbral_earth = _earth_radius(psi, sun_dec, -1, 1, solar_semi_diameter, solar_parallax)
    # sin(theta) is also near zero at new moon; on the sunward side continue it as
    # 2 - sin(theta), which stays continuous and monotonic and never re-enters the shadow.
    axis_distance = math.sin(separation) if separation <= math.pi / 2 else 2 - math.sin(separation)

    return LunarShadowGeometry(
        axis_distance=axis_distance,
        separation=separation,
        penumbral_radius=penumbral_earth * moon_parallax + solar_semi_diameter + solar_parallax,
        umbral_radius=umbral_earth * moon_parallax - solar_semi_diameter + solar_parallax,
        moon_semi_diameter=math.asin(MOON_RADIUS_RATIO * EARTH_EQUATORIAL_RADIUS_KM / moon_distance),
        gamma=math.copysign(axis_distance * moon_distance / EARTH_EQUATORIAL_RADIUS_KM, y_offset),
        position_angle_deg=math.degrees(math.atan2(x_offset, y_offset)) % 360,
    )
