# Lunar shadow model research (issue #323, Phase 0)

## Question

Which lunar shadow model should the API use so that eclipse types, magnitudes, contact times and durations match published references, and how closely?

## Two published references, two conventions

The two catalogs below are both Fred Espenak's, but they use different shadow rules.

- **NASA Five Millennium Canon/Catalog** (eclipse.gsfc.nasa.gov, LEcat5) uses the **Danjon** rule.
  - Rp = 1.01·πm + πs + Ss
  - Ru = 1.01·πm + πs − Ss
  - The 1.01 factor already folds in the 45° oblateness term (1 + 1/85 − 1/594).
  - The shadows are circular.
- **EclipseWise / 21st Century Canon of Lunar Eclipses** (Espenak 2014) uses **Herald & Sinnott (2014)**, abbreviated H&S below.
  - ru = R⊕·πm − Ss + πs
  - R⊕ = 1 + h − 0.003353·sin²ψ·cos²(δs + f·sinψ)
  - h = 87 km / 6378.137 km is the height of a notional eclipse-forming layer.
  - ψ is the position angle of the contact point, measured from east–west and positive to the north. This makes the shadow elliptical.
  - H&S fitted this model to 22,539 crater timings from 94 eclipses. It is the most observation-based model available.
- The issue's "1.015 matches NASA" finding was really the proof of concept matching **EclipseWise** durations. Its factor was inflated because it applied the oblateness correction twice (1.01·0.99834·πm).

## Sources and acknowledgements

Both sites allow their predictions to be reproduced only with an acknowledgement. The lines below must stay with the data files (they are also in the repository `NOTICE` and on the About page).

- `data/nasa_catalog.json` comes from the NASA Five Millennium Catalog of Lunar Eclipses (https://eclipse.gsfc.nasa.gov/LEcat5/LEcatalog.html): "Eclipse Predictions by Fred Espenak and Jean Meeus (NASA's GSFC)".
- `data/eclipsewise_contacts.json` and `tests/fixtures/eclipsewise_lunar_contacts.json` come from the EclipseWise prime pages (https://www.eclipsewise.com/): "Eclipse Predictions by Fred Espenak, www.EclipseWise.com".
- Shadow model: David Herald and Roger W. Sinnott, "Analysis of lunar crater timings, 1842–2011", *Journal of the British Astronomical Association* 124, 247 (2014), https://britastro.org/journal_contents_ite/analysis-of-lunar-crater-timings-1842-2011.

## Method

- Scripts live in this folder (research only; nothing here is imported by `api/`):
  - `fetch_sources.py` downloads the NASA and EclipseWise pages into `raw/` (git-ignored).
  - `parse_catalog.py` and `parse_eclipsewise.py` extract them into `data/nasa_catalog.json` and `data/eclipsewise_contacts.json`. These parsed files are committed, so the analysis can run without re-downloading.
  - `analyze_shadow_models.py` compares against NASA and writes `data/variants_report.json`.
  - `analyze_eclipsewise.py` compares against EclipseWise and writes `data/eclipsewise_report.json`. It holds the reference H&S implementation (`geometry`, `hs_factory`, `planar`, `evaluate`).
- To reproduce, from the repo root with the venv active (a full run takes a few minutes):

  ```powershell
  python scripts/fetch_de440s.py            # once, if no kernel is available
  $env:PYTHONPATH="." ; $env:CCV_DE440S_PATH="<path to de440s.bsp>"
  python -W ignore scripts/research/lunar_shadow_model/analyze_eclipsewise.py
  python -W ignore scripts/research/lunar_shadow_model/analyze_shadow_models.py
  ```

  Pass an integer argument to limit the number of eclipses for a quick check.
- Geometry comes from the app's own DE440s vectors (`eclipse_ephemeris_kernel.sun()`/`moon()`), in TT.
  - Every quantity compared here (TD contacts, durations, magnitudes, gamma) is independent of ΔT.
- Each eclipse is sampled every 60 s across ±4.5 h. Contacts are cubic-spline roots, and greatest eclipse is the minimum axis distance.
- Reference data:
  - NASA catalog, 1901–2100: 457 eclipses with durations rounded to 0.1 min.
  - EclipseWise prime pages, 2001–2100: 228 eclipses with every contact to 0.1 s TD, magnitudes to 1e-5 and position angles. They used DE430.
- For 2001–2100 the two catalogs list the same 228 eclipses with the same types.

## Results

### Against NASA (Danjon), 457 eclipses

Residual = computed − catalog.

| Model | Penumbral duration | Partial duration | Total duration | Magnitudes | Type errors |
|---|---|---|---|---|---|
| App today (6371 km sphere, no enlargement) | −251 s mean | −267 s | −290 s | −0.025 | 21 |
| Proof of concept (double oblateness) | −30 s | −34 s | −40 s | −0.003 | 2 |
| **Danjon + Moon light-time** | +2.5 s mean, 4.8 RMS | +0.8 s, 2.0 RMS, 4.3 max | −0.6 s, 1.9 RMS, 6.6 max | ±0.0003 | **0** |
| Chauvenet (Astronomical Almanac) | +263 s | +59 s | +64 s | +0.025 penumbral | 2 |

- For Danjon, greatest eclipse is −0.03 s mean (0.64 RMS) with Moon light-time, against −1.40 s without it.
- The durations sit within the catalog's ±3 s rounding.
- The largest penumbral miss (50 s) is 2027-07-18, a grazing penumbral eclipse with NASA (Danjon) penumbral magnitude 0.0014 (EclipseWise, H&S: 0.0032). There, duration varies roughly as √magnitude, so a 1e-4 magnitude difference moves the contacts by tens of seconds.

### Against EclipseWise (Herald & Sinnott), 228 eclipses, per-contact residuals (s)

| Model | Greatest | P1/P4 RMS (max) | U1/U4 RMS (max) | U2/U3 RMS (max) | Magnitudes |
|---|---|---|---|---|---|
| Danjon | −1.38 | 28 (213) | 24 (72) | 25 (94) | −0.0017 |
| H&S, elliptical umbra only | −1.38 | 32 (315) | 1.2–1.6 (2.6) | 1.3–1.5 (2.3) | penumbral +0.005 |
| H&S, both elliptical, + Moon light-time | −0.02 (max 0.09) | 2.1 (17) | 0.27–0.29 (1.2) | 0.17–0.20 (1.1) | ±0.0003 |
| **H&S, both elliptical, + light-time + planar distance** | **−0.02 (max 0.09)** | **0.70 (7.6)** | **0.39–0.42 (1.6)** | **0.10–0.12 (0.7)** | **±0.0002** |

- Gamma matches to 1e-4, and the position angle at greatest eclipse to 0.03°.
- Our ψ = 0 penumbral and umbral radii match EclipseWise's listed radii to within 0.03″ on average.
- With the planar model, the only penumbral contacts off by more than 2 s are on grazing penumbral eclipses (EclipseWise penumbral magnitudes): 2027-07-18 (0.0032), 2096-06-06 (0.0064) and 2060-11-08 (0.029).

## Findings that the implementation must reproduce

1. **Moon light-time.** Both catalogs use the apparent Moon (its position at t − d/c, about 1.28 s earlier). The app's `moon()` is geometric, which explains a uniform −1.4 s offset in greatest eclipse and contacts. Fix: evaluate the Moon at t − |r|/c, or equivalently shift the times. The Sun is already light-time corrected.
2. **Planar axis distance (EclipseWise only).** EclipseWise measures the Moon's offset from the shadow axis as sin θ, an orthographic projection onto the fundamental plane, rather than the true angle θ. At P1 and P4 (θ ≈ 1.5°) this makes a 0.66″ difference (θ³/6), about 1.5 s. The NASA Canon appears to use the angle: planar distance makes its penumbral durations worse (+6 s mean).
3. **Elliptical penumbra.** For H&S, the penumbra also needs the ψ-dependent R⊕; a circular penumbra misses by up to 5 minutes on grazing events. The sign of the small tilt term f = ±(Ss ± R⊕πs) is immaterial (below 0.1 s).
4. **Moon radius.** k = 0.2725076 for both shadows; it reproduces EclipseWise's Moon semi-diameter.
5. **Constants.**
   - Earth equatorial radius A = 6378.137 km; flattening term 0.003353.
   - πs = 8.794148″·(AU/ds) and Ss = 959.63″·(AU/ds).
   - πm = asin(A/dm), where dm is the Moon's geocentric distance.
   - ψ and δs are measured in the true equator of date (ERFA `pnm06a` rotation from GCRS).

## Fixture corrections found

- `lunar-penumbral-tiny-2016-08-18` is not an eclipse. Neither catalog lists it, and both models give a penumbral magnitude of about −0.008 with gamma 1.559. The case should become a NONE near-miss (or be removed), not have its `known_failure` cleared.
- `lunar-total-marginal-2015-04-04` comes out total under both models: umbral magnitude 1.0008 (NASA, Danjon) and 1.0019 (EclipseWise, H&S). The fixture's 1.0001 came from an older EclipseWise statistics page; it now uses the catalog value 1.0019.

## Recommendation

Adopt **Herald & Sinnott with an elliptical umbra and penumbra, Moon light-time and planar axis distance**, validated against EclipseWise. Reasons:

- It is the best observationally supported model, and the one the current Espenak canon (EclipseWise) uses.
- Contacts reproduce to 0.1–0.7 s RMS (within 1.6 s, except P1/P4 on grazing penumbral eclipses, up to 7.6 s). Magnitudes match to 2e-4, and types agree with both NASA and EclipseWise for all 228 eclipses in 2001–2100.
- Its magnitudes differ from the NASA Canon (Danjon) by only about 0.0017, and its contacts by about 20 s. We can document that difference rather than chase both references.
- The cost is a ψ-dependent radius. Contacts are still one-dimensional root finds; the radius simply varies with the Moon's direction. The map overlay can draw the shadow as an ellipse, or as a circle at the mean radius.

The alternative is **Danjon with Moon light-time**: circular shadows, simpler code, and an exact match to the NASA Canon (within its 0.1-minute rounding). Its contacts are about 20 s from EclipseWise, which is not observationally preferred.

## Proposed tolerances against EclipseWise, for the Phase 1 tests

| Quantity | Tolerance |
|---|---|
| Greatest eclipse | ≤ 1 s |
| U1–U4 contacts | ≤ 3 s |
| P1/P4 contacts, penumbral magnitude ≥ 0.05 | ≤ 3 s |
| P1/P4 contacts, grazing events | ≤ 15 s |
| Umbral and penumbral magnitude | ≤ 0.0005 |
| Gamma | ≤ 0.0002 |
| Type | Exact |

Fixture: a sample of about 15–20 EclipseWise events in a new file `tests/fixtures/eclipsewise_lunar_contacts.json`, recording its source, DE430 and the H&S rule. It should cover total, partial and penumbral cases, the 2006-03-14 total penumbral, the marginal total 2015-04-04, one grazing penumbral (2027-07-18), and 2025-09-07 and 2026-08-28.

## Production validation against EclipseWise, 228 eclipses

`analyze_eclipsewise.py` uses its own reference implementation. `validate_production.py` runs the code the API serves (`eclipse_detection` and `eclipse_contact_times`) over every EclipseWise prime page for 2001–2100 and writes `data/production_eclipsewise_report.json`:

```powershell
$env:PYTHONPATH="." ; $env:CCV_DE440S_PATH="<path to de440s.bsp>"
python -W ignore scripts/research/lunar_shadow_model/validate_production.py 4
```

Results (residual = production − EclipseWise):

| Quantity | RMS | Max |
|---|---|---|
| Greatest eclipse | 0.03 s | 0.09 s |
| U1–U4 contacts (454) | 0.33 s | 1.6 s |
| P1/P4 contacts, penumbral magnitude ≥ 0.05 (448) | 0.30 s | 1.4 s |
| P1/P4 contacts, grazing (8, four eclipses) | 4.8 s | 7.6 s (2027-07-18) |
| Umbral and penumbral magnitude | 0.0001 | 0.0002 |
| Gamma | 0.0001 | 0.0001 |

- Types, the set of contacts that occur, and the sign of gamma agree for all 228 eclipses.
- The grazing outliers are 2027-07-18 (EclipseWise penumbral magnitude 0.0032) and 2096-06-06 (0.0064). The Moon only just touches the penumbra, so a magnitude difference of about 1e-5 moves P1 and P4 by seconds. The tests allow 15 s for these.
- Gamma is the planar axis distance in Earth radii. It is physical only near full moon; on the sunward side the axis distance is continued as 2 − sin θ, so gamma is large there (about 112 at new moon) and the type is NONE.

## Visibility-map sweep (production audit)

`sweep_visibility_maps.py` builds the map for every NASA catalog eclipse from 1901 to 2100 (457) and checks:

- the type matches the catalog;
- every layer is a valid geometry inside the map, with no edge dropping from a pole away from the antimeridian;
- layers nest: all-visible within totality within umbral within any-visible;
- each event has 2, 4 or 6 contact markers and horizon lines (penumbral, partial, total);
- each contact marker is inside any-visible, the greatest-eclipse sub-lunar point is inside all-visible, and its antipode is outside any-visible.

Run it from the repo root (arguments: worker count, then an optional eclipse limit):

```powershell
$env:PYTHONPATH="." ; $env:CCV_DE440S_PATH="<path to de440s.bsp>"
python -W ignore scripts/research/lunar_shadow_model/sweep_visibility_maps.py 4
```

It writes `data/visibility_sweep_report.json`. Each map takes about 4 s (8 s at most).

Results:

- The first run found pole seams on 2040-05-26, 2046-01-22 and 2086-05-28. Simplifying dropped the antimeridian vertex beside a pole closure. `union_polygons` now snaps vertices within the simplification tolerance back onto ±180°.
- One expected type difference remains:
  - 1988-03-03 is PENUMBRAL in NASA (Danjon umbral magnitude −0.0017), but PARTIAL in H&S (+0.0004).
  - The gap matches the 0.0017 Danjon/H&S offset above.
  - The date is outside EclipseWise's range, so there is no H&S reference to check against.