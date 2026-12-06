# Eclipse visibility map API (issues #245 solar, #323 lunar)

`GET /api/v1/astronomical-events/{event_id}/visibility-map?revision=`

Synchronous, cached per `(event_id, revision)` for one hour, in the *expensive* rate-limit tier
(`LIMIT_EXPENSIVE_EVENTS`) and timeout tier. Responses are typed by
`api/models_visibility_map.py` (`EclipseVisibilityMapResponse`), visible in `/docs`.
The rest of this document describes the solar map; [Lunar eclipses](#lunar-eclipses-issue-323)
lists what differs.

- `event_id`: `solar-YYYY-MM-DD` (UTC date of the new moon) or `lunar-YYYY-MM-DD` (UTC date of the
  full moon), i.e. the calendar's event date.
- `revision` (optional): classification revision the client rendered its event card with
  (`MODEL_REVISION` for solar, `LUNAR_MODEL_REVISION` for lunar). A different value returns `409`;
  omit it to use the current revision.

## Errors

| Status | `detail` | Meaning |
|---|---|---|
| 409 | `{code: "event_revision_unavailable", current_revision}` | Refetch the event list, then retry. |
| 422 | `{code: "invalid_event_id"}` | Not `solar-YYYY-MM-DD` / `lunar-YYYY-MM-DD` or not a real date. |
| 404 | `{code: "event_not_found"}` | No new moon (solar) or full moon (lunar) on that UTC date. |
| 429 | rate limit | Standard slowapi response. |
| 503 | `{code: "ephemeris_unavailable"}` or timeout/capacity | Retry later. |
| 500 | generic | Unexpected failure. |

## 200 body

```jsonc
{
  "schema_version": 1,
  "map_status": "ready",              // ready | not_eclipse | unsupported
  "unsupported_reason": null,         // before_supported_range | after_supported_range
  "revision": "wgs84-finite-distance-cones-v5-de440s",
  "geometry_revision": "visibility-map-v1",
  "event": {"event_id": "solar-2024-04-08", "kind": "solar", "syzygy_utc": "...Z",
            "global_eclipse_type": "TOTAL", "maximum_phase": "TOTAL", "central": true,
            "greatest_eclipse_utc": "...Z", "greatest_eclipse": {"lon": -104.301, "lat": 25.3211}},
  "time_model": {"ephemeris": "de440s", "ephemeris_sha256": "...", "delta_t_seconds": 69.201,
                 "delta_t_source": "observed", "delta_t_uncertainty_seconds": 0.0,
                 "delta_t_model": "...", "supported_start": "1900-01-01", "supported_end": "2100-12-31"},
  "layers": [{"layer": "central_line", "available": true, "reason": null}],   // always all six
  "view_hints": {"focus": {"lon": 0, "lat": 0}, "extents": [[w, s, e, n]], "polar": null,
                 "contains_north_pole": false, "contains_south_pole": false},
  "summary": {"central_path_length_km": 0, "central_interval_utc": ["...Z", "...Z"],
              "hybrid_sequence": null, "size_ratio": null},
  "warnings": [{"code": "delta_t_predicted", "detail": {"uncertainty_seconds": 1.2}}],
  "geometry": {"type": "FeatureCollection", "features": [/* see below */]}   // null unless ready
}
```

`not_eclipse` (a new moon that is not a solar eclipse) and `unsupported` (outside 1900-2100) are
`200` responses with `geometry: null`; render the status, not an error.

## Geometry

GeoJSON, EPSG:4326, `[lon, lat]` in `[-180, 180]`, 4 decimals. Every feature has
`properties.layer`:

| `layer` | Geometry | Notes |
|---|---|---|
| `central_line` | LineString / MultiLineString | Central events only. |
| `northern_limit` | LineString / MultiLineString | `properties.side = "left"` of shadow motion (not mean latitude). |
| `southern_limit` | LineString / MultiLineString | `properties.side = "right"`. |
| `umbral_path` | Polygon / MultiPolygon | Umbral/antumbral footprint, also for non-central total/annular events. |
| `partial_envelope` | Polygon / MultiPolygon | Union of the penumbral footprint; may enclose a pole. |
| `greatest_eclipse` | Point | `properties.time_utc`, `properties.central`. |

A layer missing from `geometry.features` is explained by `layers[].reason`
(`no_central_path`, `no_umbra`, `limit_not_reached`; a limit can be absent for a non-central event).
Geometries crossing the antimeridian are split at ±180; polygons around a pole are closed along
the pole's latitude edge (`view_hints.contains_*_pole`). No magnitude bands yet.

Warning codes: `outside_supported_range`, `non_central_umbra`, `hybrid_eclipse`
(`detail.sequence`), `delta_t_predicted` / `delta_t_historical_model` (`detail.uncertainty_seconds`).

## Accuracy

Geometry is the canonical `eclipse_geometry` / `eclipse_classification` shadow axis (DE440s, with the
Sun taken as its astrometric, light-time corrected direction, as in Besselian elements). Against NASA
(Espenak) path tables the central line agrees to a median of about 2 km (tests enforce a median under
3 km and a maximum under 6 km), and the limits to a median under 3 km. Compute is about 0.3 s for geometry
plus classification (about 3 to 4 s cold); payloads are about 20 KiB.

## Lunar eclipses (issue #323)

`event_id` is `lunar-YYYY-MM-DD`; `event.kind` is `"lunar"` and `revision` is `LUNAR_MODEL_REVISION`
(`lunar-shadow-v3-herald-sinnott-de440s`), `geometry_revision` is `lunar-visibility-map-v1`. The
envelope, errors, caching and tiers are the same as for solar. `not_eclipse` is returned for a full
moon that is not an eclipse.

A lunar eclipse looks the same everywhere the Moon is up, so the map shows *where the Moon is above
the horizon*, not a shadow path. The shadow comes from the Herald & Sinnott (2014) enlargement model,
validated against 228 EclipseWise pages (contacts within 1.6 s, or 7.6 s for grazing penumbral
eclipses with penumbral magnitude below 0.05; magnitudes within 0.0002; see
`scripts/research/lunar_shadow_model/data/production_eclipsewise_report.json`); the
Moon is evaluated with light-time. `horizon_model` states the assumptions:
`{shadow_model: "herald-sinnott-2014", horizon: "moon_centre_geometric", refraction: "none", limb_profile: "none"}`.
Near the edges of a region the Moon is therefore very low (refraction would extend it slightly).

`event` additionally carries `umbral_magnitude`, `penumbral_magnitude`, `gamma` and `contacts`
(`p1, u1, u2, u3, u4, p4` as ISO 8601 UTC, null where a contact does not occur).
`event.greatest_eclipse` is the sub-lunar point at greatest eclipse. `summary` is empty and
`view_hints.polar` is always null; `contains_*_pole` comes from the any-visible region.

| `layer` | Geometry | Notes |
|---|---|---|
| `lunar_any_visible` | Polygon / MultiPolygon | Moon above the horizon at some time during the penumbral eclipse (P1 to P4). |
| `lunar_all_visible` | Polygon / MultiPolygon | Moon above the horizon for the whole eclipse. |
| `lunar_umbral_visible` | Polygon / MultiPolygon | Above the horizon at some time during the umbral phase (U1 to U4). |
| `lunar_totality_visible` | Polygon / MultiPolygon | Above the horizon at some time during totality (U2 to U3). |
| `moonrise_moonset_at_contacts` | MultiLineString | One feature per contact (`properties.contact`): where the Moon is on the horizon at that instant. |
| `sublunar_track` | LineString or MultiLineString, and Point | Path of the point where the Moon is overhead from P1 to P4, split into parts where it crosses the antimeridian. Point markers at each contact carry `properties.contact`. |
| `greatest_eclipse` | Point | The sub-lunar point at greatest eclipse. |

The horizon is a circle of about 90° radius on the globe, so the regions are very large and often
enclose a pole; rings are closed through the pole, as for the solar penumbra. Absent layers are
explained by `layers[].reason`: `no_umbral_phase` and `no_totality` (penumbral and partial eclipses),
`never_visible` and `no_common_visibility` (no place sees the Moon up for the whole eclipse).
Warning codes are the `delta_t_*` ones used by solar. Compute is about 5 to 7 s per event.

The calendar's lunar pre-filter (`LUNAR_ECLIPSE_NODE_LIMIT_DEG`) is 18.8°, so every penumbral
eclipse in the NASA catalogue (up to 18.42° from the node) is listed.
