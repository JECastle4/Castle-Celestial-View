# Eclipse boundary accuracy

Evidence for issue #245 that the solar eclipse visibility map boundaries agree with a primary source.

## Method

- **Primary source:** NASA GSFC/Espenak Besselian elements (VSOP87/ELP2000-85, mean lunar radius, no limb profile), fetched by `scripts/build_nasa_besselian_fixtures.py` into `tests/fixtures/nasa_besselian_elements.json` (10 events, including an annular, a non-central total and a partial).
- **Oracle:** `tests/besselian_oracle.py` evaluates those elements independently of our DE440s code. Its convention (Earth-fixed hour angle = mu - 0.00417807 x delta T + longitude) reproduces NASA's own published limit rows to about 0.04 km.
- **Checks:** `tests/test_eclipse_boundary_accuracy.py` (run in CI with the rest of `tests/`) compares our central line, limits, umbral and partial regions and the greatest-eclipse point with the oracle. Grid mismatches are judged by ground distance to our own boundary, because the fundamental-plane margin overstates distance near the horizon.
- **Rerun the table:** `$env:PYTHONPATH="."; python scripts/eclipse_boundary_accuracy_report.py` (about 3 minutes; needs the DE440s kernel).

## Results (measured 2026-12-03)

| Event | NASA dT s | Central line km (median / max) | North limit km (median / max) | South limit km (median / max) | Umbra grid mismatch (fraction / p95 km) | Penumbra grid mismatch (fraction / p95 km) |
|---|---|---|---|---|---|---|
| 2024-04-08 | 70.6 | 0.82 / 0.88 | 0.44 / 0.49 | 0.52 / 55.39 | 0.03% / 0.42 | 1.97% / 228.11 |
| 2023-04-20 | 70.3 | 3.06 / 4.52 | 0.46 / 3.68 | 0.19 / 3.54 | 0.00% / 0.51 | 0.26% / 45.37 |
| 2023-10-14 | 70.5 | 0.57 / 0.65 | 0.22 / 10.29 | 0.28 / 96.63 | 0.01% / 0.19 | 0.75% / 54.97 |
| 2026-08-12 | 71.4 | 1.49 / 1.51 | 0.07 / 1.97 | 0.08 / 6.58 | 0.04% / 4.23 | 0.14% / 25.37 |
| 2021-12-04 | 69.8 | 2.54 / 2.83 | 0.67 / 7.65 | 0.57 / 1.02 | 0.23% / 11.41 | 0.13% / 24.39 |
| 2021-06-10 | 69.7 | 3.84 / 4.34 | 0.11 / 4.72 | 0.18 / 19.50 | 0.02% / 10.92 | 0.12% / 27.04 |
| 2027-02-06 | 71.6 | 2.31 / 2.86 | 0.28 / 64.50 | 0.26 / 44.31 | 0.03% / 3.71 | 0.44% / 35.12 |
| 2043-04-09 | 86.4 | - | - | 0.18 / 0.92 | 0.86% / 7.21 | 0.17% / 29.41 |
| 2025-03-29 | 71.0 | - | - | - | - | 0.31% / 50.19 |
| 2017-08-21 | 68.4 | 1.30 / 1.38 | 0.17 / 2.21 | 0.19 / 3.15 | 0.00% / 0.00 | 0.33% / 64.24 |

## Assessment

- The umbra, central line and limit lines agree with NASA to within a few kilometres (limit medians under 0.7 km). Our delta T is a prediction a few seconds below NASA's for future dates (about 2 s in 2026, 5 s in 2043), worth roughly 1 km per 2 s along the track; neither model includes the lunar limb profile or refraction.
- Known defects: isolated limit-line stub vertices (up to 97 km on 2023-10-14 south and 64 km on 2027-02-06 north) and a penumbra over-extension on 2024-04-08 (about 230 km at the 95th percentile). The tests record these as measured tolerances.
