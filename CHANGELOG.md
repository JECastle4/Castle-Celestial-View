# Changelog

All notable changes to Castle Celestial View are documented here.

Format based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/). Versions follow [Semantic Versioning](https://semver.org/) — see [VERSIONING.md](docs/VERSIONING.md).

---

## [Unreleased]

### Changed
- Lunar eclipse magnitudes and contact times now use the Herald & Sinnott shadow model, validated against 228 EclipseWise pages (contacts within 1.6 s, or 7.6 s for grazing penumbral eclipses; magnitudes within 0.0002), with Moon light-time added. Values on lunar event cards change slightly, and the lunar classification revision is now `lunar-shadow-v3-herald-sinnott-de440s` (#323).
- Node.js: the minimum supported version is now 22.22.2 (`vue-i18n` and its dependencies require Node 22+) and CI and release builds use Node 24 LTS. Validated the frontend type-check, a11y lint, unit tests and build on Node 22 and 24 (#321).
- Gunicorn: validated 27.0.1 (UvicornWorker behind nginx in Docker: routes, SSE streams, chunked bodies, `TimeoutMiddleware` 503 and stream cut-off) with the same results as 26.0.0, so production can move to 27. The requirement is now capped at `<28` (floor stays `>=23.0.0`) until newer majors are validated (#321).
- Updated frontend dependencies, including Vue, Vue Router, vue-i18n, Three.js and flag-icons, plus Playwright, TypeScript tooling and other development dependencies.
- Raised Python dependency floors for Pillow, idna, Starlette and the pip development tool.
- CI now caches Playwright browsers by version and retries timed-out browser installation (#328).
- Refactored request metrics and timeout middleware to reduce complexity without intentionally changing their behavior.

### Fixed
- Penumbral lunar eclipses were missing from the Events calendar (for example 2016-09-16): the node pre-filter used the umbral limit (12.25°) and hid 99 of the 457 catalogued eclipses. It is now 18.8°, so the calendar lists more penumbral eclipses (#323).
- The 2016-08-18 lunar reference case was recorded as an eclipse but is a near-miss; the fixture is corrected (#323).
- Eclipse map: regions that contain a pole no longer show a stray vertical outline from the pole down into the map (the pole closure now lies on the antimeridian), and the Delta T uncertainty is rounded to two significant figures in the locale's number format instead of printing the raw value (e.g. "0.10011907516773394 s") (#323).
- Eclipse map: the greatest-eclipse location now reads as localised "12.3° N, 45.6° E" instead of signed decimals, the map refits to the data on small screens and when the device is rotated (until the user pans or zooms), and each map page sets its own title, description, canonical and hreflang (invalid event ids are `noindex`). Per-event map deep links are deliberately not added to the sitemap.
- Lunar eclipse map: the yellow markers on the sub-lunar track are now labelled P1, U1, U2, U3, U4 and P4 on the map, and the legend explains each contact present (for example, a penumbral eclipse lists only P1 and P4) with its UTC time (#323).
- Development `xx-reverse` locale: the eclipse map title, description, lunar summary, greatest-eclipse location and magnitude strings had reversed `{placeholders}` (or were truncated), so values were not filled in; a new locale test checks that en-GB, en-US and `xx-reverse` share keys and placeholders and that `xx-reverse` stays an exact reversal. The build and deployment docs now describe the current sitemap (Home, Events and body pages) (#323).
- Eclipse visibility map (#245): umbral and partial-region edges at sunrise/sunset now follow the true horizon, holes that cross a polar-view clipping boundary become notches instead of stray outlines, the Events date picker limits dates to the supported 1900-2100 range (the bounds are optional picker props, so the Sun/Moon scene is unaffected), concave footprints clipped in the World view split into separate polygons (each hole notch goes to its own piece), polygon outlines skip artificial antimeridian cut edges, and the release verifier fetches the DE440s kernel before starting the API.
- Visibility-map rate limit (8/min/IP) is now shared across event ids; previously each distinct `event_id` URL got its own bucket, so varying the id bypassed the limit.
- The API again reports version 0.2.0 in `/docs`, `/openapi.json` and the `/` endpoint (the metadata had fallen back to FastAPI's default 0.1.0), and the World map can now zoom out far enough to fit the whole eclipse footprint on a phone-width screen.
- An unreadable DE440s kernel is now reported as `ephemeris_unavailable` and counted in the failed-verification metric; the README quick start and deployment guide now include the kernel download (with an explicit path and permissions for manual or wheel-only installs).
- Importing pytest outside an active test no longer suppresses API metrics.

### Added
- Lunar eclipse visibility map (#323): a "Show map of lunar eclipse" link on lunar eclipse details opens a map of where the Moon is above the horizon (any time, the whole eclipse, the umbral phase and totality), with the Moon-on-the-horizon line at each contact, the sub-lunar track and the greatest-eclipse point, in the World, Arctic and Antarctic views. The map page also lists the umbral and penumbral magnitudes and states the geometric-horizon assumption.
- `GET /api/v1/astronomical-events/{event_id}/visibility-map` now accepts `lunar-YYYY-MM-DD` ids (additive, `schema_version` 1) with the new layers `lunar_any_visible`, `lunar_all_visible`, `lunar_umbral_visible`, `lunar_totality_visible`, `moonrise_moonset_at_contacts` and `sublunar_track`, plus `horizon_model`, magnitudes, gamma and contacts. Contract in `docs/ECLIPSE_VISIBILITY_MAP.md`. The `kind` label is added to the visibility-map metrics.
- Lunar shadow model research (Danjon vs Herald & Sinnott) and the EclipseWise validation data are kept in `scripts/research/lunar_shadow_model/`.
- About page and NOTICE credit the lunar eclipse sources: the Herald & Sinnott (2014) shadow model, NASA's lunar eclipse catalogue ("Eclipse Predictions by Fred Espenak and Jean Meeus (NASA's GSFC)") and EclipseWise ("Eclipse Predictions by Fred Espenak, www.EclipseWise.com"), as their reuse terms require. They also now list PyERFA (derived from IAU SOFA) and SciPy, which the eclipse code imports directly, and NOTICE now matches the About page library list (#323).
- Eclipse boundary accuracy tests (#245): the umbra, limits, central line, penumbra and greatest-eclipse point are checked against NASA Besselian elements (`tests/fixtures/nasa_besselian_elements.json`, built by `scripts/build_nasa_besselian_fixtures.py`) through an independent oracle for 10 events, including 2027-02-06, a non-central total and a partial eclipse.
- About page credits the new libraries (Shapely, jplephem, proj4js) and the data and imagery sources (JPL DE440s, NASA GIBS, OpenStreetMap, NASA eclipse path tables) (#245).
- Solar eclipse visibility map (#245): a "Show where visible" link on solar eclipse details opens a map with a World (EPSG:3857) view plus Arctic (EPSG:3413) and Antarctic (EPSG:3031) polar views, showing the central line, northern/southern limits, umbral path, partial envelope and greatest-eclipse point, with a legend and loading, error, unsupported and no-eclipse states. Polar views use NASA GIBS imagery (attribution shown). Set `VITE_ECLIPSE_MAP_MOCK=true` to use bundled fixtures without the backend.
- `GET /api/v1/astronomical-events/{event_id}/visibility-map`: EPSG:4326 GeoJSON visibility layers for solar eclipses (central line, left/right umbral limits, umbral path including non-central footprints, partial-visibility envelope, greatest eclipse), antimeridian- and pole-safe, cached by revision and in the expensive rate-limit/timeout tier. Contract in `docs/ECLIPSE_VISIBILITY_MAP.md`. Adds the `shapely` dependency (#245).
- Eclipse calculations now use the JPL DE440s ephemeris (fetched by `scripts/fetch_de440s.py`, verified at startup, no fallback) and an explicit Delta T policy (IERS-B observed values, then an anchored Espenak/Meeus prediction with source and uncertainty). Supported dates are 1900-2100; dates beyond kernel coverage are rejected. Classification revision is now `wgs84-finite-distance-cones-v5-de440s`, with kernel and Delta T metrics (#245).
- Hidden easter eggs on every body information page, each revealed by a query-string trigger and labelled by kind (fiction, real science, history, myth or culture) with sources. The existing Earth egg now shares the same mechanism (#304-#312).

### Fixed
- `deploy-nginx-config.sh` now rolls back every change on any failure (new site file, the `sites-enabled` symlink it created, and any legacy site) and re-checks `nginx -t`, so a failed deploy can no longer leave a dangling symlink that breaks nginx.
- `deploy-nginx-config.sh` detects a hand-installed legacy `celestial-view` site, backs it up with a timestamp in `/var/backups/castle-celestial-nginx`, disables it and replaces it, leaving a single enabled site (avoids "duplicate default server"). Set `NGINX_MIGRATE_LEGACY=false` to abort before changing anything; `LEGACY_SITE_NAME` overrides the legacy name.

### Security
- `gunicorn` (non-Windows) and `uvicorn[standard]` are now declared as runtime dependencies with minimum versions (`>=23.0.0` and `>=0.34.0`) in `requirements.txt` and `pyproject.toml`, so they are installed and audited like the rest of the production stack (`gunicorn -k uvicorn.workers.UvicornWorker`). Gunicorn was previously an unversioned dev-only dependency. These are floors, not exact pins.
- Frontend dependencies updated and `npm audit fix` applied, clearing the critical `cross-spawn` and high `ws` advisories (dev-only; production dependencies report 0 vulnerabilities).
- New `scripts/harden-ssh.sh` (idempotent): disables SSH password login and root login through a `00-castle-hardening.conf` drop-in that overrides the provider's `50-cloud-init.conf`, removes stray `PermitRootLogin yes`, verifies with `sshd -t`/`sshd -T`, rolls back on failure, refuses to run without a valid `deployuser` public key, requires confirmation of key login, evaluates `Match` blocks and keyboard-interactive auth in its checks, refuses any address/host/user-scoped `Match` block (including via `Include`d files) that re-enables password, keyboard-interactive or root login, honours `SSHD_CONFIG`, and can lock the root password. Documented in `docs/DEPLOYMENT_GUIDE.md` with an optional cloud-init user-data template; audit log updated.
- nginx catch-all `default_server` 443 block now sets the same `ssl_protocols`, `ssl_ciphers` (AEAD-only) and `ssl_prefer_server_ciphers` as the main server block, so legacy TLS 1.2 suites (CBC-SHA, CAMELLIA, ARIA, AES-CCM_8) are no longer offered on it (#295).

### Fixed
- `deploy-nginx-config.sh` retries its smoke tests for up to 10 seconds after reloading nginx, so old workers still answering during the reload no longer cause a false failure and rollback.

### Fixed
- `deploy-production-release.sh` prerequisite check no longer reports existing systemd services (including nginx) as missing: it uses `systemctl cat` instead of `list-unit-files | grep -q`, which failed under `pipefail` when `systemctl` was killed by SIGPIPE.

## [1.3.0] - 2026-12-01

**Deployment:** requires updating `deploy-production-release.sh` on the server
before deploying, and installs the new nginx config (body-page redirects, 404 for
unknown bodies) via the new `deploy-nginx-config.sh` — see docs/DEPLOYMENT_GUIDE.md.

### Changed
- Deploy script rolls back automatically: it snapshots the whole API venv and frontend, stops the API first, checks every step, handles first-time installs, rejects symlinked venv/frontend paths, runs cleanup on INT/TERM/HUP and disarms rollback once services are verified. It also removes the legacy `astronomy-tools` distribution left by the package rename.
- Routine dependency updates (vue-i18n 11.4.24, vue-router and Vue ecosystem, dev-dependencies group); `jest-axe` `toHaveNoViolations` type augmentation for Vitest.
- Documented the v1.2.0 external penetration test results in the security audit log.
- Refreshed README and CONTRIBUTING; added issue forms, PR template, Code of Conduct, SECURITY, SUPPORT, CODEOWNERS and AI agent guidance (AGENTS.md, CLAUDE.md, Copilot instructions). Moved guides and historical reports from the repository root into `docs/`, and renamed the Python package to `castle-celestial-view`.

### Added
- Google Search Console ownership verification file served at
  `/googlefcc1289a3c92f432.html` (follow-up to #216).
- Bing Webmaster Tools ownership verification file served at
  `/BingSiteAuth.xml`.
- Body information pages (#204): an "{body} info" link in the side panel opens a new tab at `/{locale}/bodies/{slug}` with sourced, dated and status-labelled facts, defining features, notable moons, disputes and image credits for the Sun, Moon and eight planets, plus an index at `/{locale}/bodies`. Data lives in `frontend/src/data/bodies/`, prose under `bodyInfo` in en-GB, en-US and xx-reverse, and ten locally stored NASA images are credited in `frontend/src/data/bodies/images.json` and `docs/IMAGE_CREDITS.md`.
- `scripts/deploy-nginx-config.sh` installs the nginx config from a release tag with backup, `nginx -t`, reload, smoke tests and automatic restore on failure; `deploy-production-release.sh` now runs it (`NGINX_CONFIG_UPDATE=true`) so the config deploys with the frontend. Body URLs now redirect to canonical forms and unknown body slugs return 404.

## [1.2.0] - 2026-11-27

### Added
- Regional landing pages with `en-GB` and `en-US` locales, crawler-readable pages,
  sharing cards, `robots.txt`/`sitemap.xml` and legacy redirects (#282).
  **Requires a manual nginx config update** — see docs/DEPLOYMENT_GUIDE.md.
- Eclipse detection and the events calendar (#223).

### Fixed
- Keyboard focus loss (#222).
- Review findings: locale refresh during exports, event summary layout,
  locale/timezone/accessibility regressions (#273).

### Changed
- Code complexity refactor (#246).
- Routine dependency updates (frontend, Python, Playwright base image).
- Document timeout/disconnect behaviour, duplicate-work risk on retries, and the
  distinction between rate limiting, HTTP requests in progress and running background work.
- Nginx API inactivity timeouts aligned with the backend's maximum adaptive budget
  (also needs the manual nginx update).

### Added
- Runtime response-cache entry, estimated-memory, eviction and expiration metrics,
  bounded HTTP error categories, and abandoned-work counters, duration and in-progress metrics.
- Eclipse events report `global_eclipse_type`, `maximum_eclipse_phase` and
  `classification_revision`; hybrid eclipses retain `HYBRID` in API data (#275).

### Fixed
- Classify solar eclipses by the strongest phase anywhere on Earth, so the calendar
  shows Total/Annular for hybrid and non-central events instead of the geocentric
  phase; solar contact times are global shadow-footprint crossings (#275).
- Streaming eclipse calculation failures end with a safe `calculation-error` event
  and are counted once as `stream_error`; unexpected errors are not masked.
- Enforce adaptive response deadlines while synchronous calculations continue in the
  background; preserve cache population and observe late failures.
- Cancel individual contact-time subscribers without disrupting other callers sharing
  the request; abort HTTP only when no subscribers remain.
- Align supplied nginx API inactivity timeouts with the backend's maximum adaptive budget.
- Preserve included-router prefixes in HTTP metric labels so completion samples
  feed the same endpoint's adaptive timeout tracker.

## [1.1.1] - 2026-08-01

### Added
- **Validation Layer**: Date/time format validators in Pydantic models (YYYY-MM-DD, HH:MM:SS with bounds checking)
- **Business Logic Validation**: TimeRange model ensures start_dt < end_dt (rejects equal or inverted times)
- **Error Handling**: ValidationError caught at route layer, returns 422 status code instead of crashes
- **Stability Audit Toolkit**: 5 comprehensive test modules (68 tests total, 100% pass rate)
  - test-boundaries.py: Coordinate/date/frame count edge cases (17 tests)
  - test-error-handling.py: Malformed requests, graceful degradation (12 tests)
  - test-resource-safety.py: Memory/connection leaks, cleanup verification (5 tests)
  - test-concurrency.py: Parallel requests, race conditions, idempotency (4 tests)
  - test-astropy-limits.py: IERS date coverage, precision, performance scaling (5 tests)
  - test-validation-fixes.py: Unit tests for all validators (25 tests)

### Fixed
- **Critical**: Connection crashes (WinError 10054) eliminated — invalid dates/times now return 422 instead of crashing
- **Critical**: Same start/end timestamp validation — rejected with 422 instead of accepted
- **Critical**: Inverted time range validation — caught early, returns 422 instead of passing to astropy
- **Important**: Frame count out-of-range — validated against 2-10000 bounds
- **Important**: Latitude/longitude out-of-range — validated against ±90/±180 bounds
- All validation issues fixed with zero API crashes

### Testing
- 25 unit tests for date/time/range validation (all passing)
- 68 total tests across 5 stability audit modules (all passing)
- Frame counts: 2-500 tested successfully; 10000+ identified as timeout limit
- Date ranges: 1900-2100 covered; IERS data accessible
- Concurrency: 10 parallel requests, 30 mixed load requests validated
- Resource safety: 100 sequential requests show <100MB memory growth, proper connection cleanup

### QA Attestation
- **Unit tests**: 25/25 PASS ✓
- **Boundary tests**: 17/17 PASS ✓
- **Error handling tests**: 12/12 PASS ✓
- **Resource safety tests**: 5/5 PASS ✓
- **Concurrency tests**: 4/4 PASS ✓
- **Astropy limits tests**: 5/5 PASS ✓
- **Overall pass rate**: 68/68 (100%) ✓
- **API crashes**: 0 ✓
- **Validation coverage**: Date format, time format, time range, coordinates, frame count ✓

### Performance Notes
- Frame count scaling: 10-500 frames complete within acceptable time; 1000+ may timeout
- Memory usage: Stable across 100 sequential requests
- Connection pool: Properly recovers after stress testing
- Date precision: Maintained for all dates 1900-2100

## [1.1.0] - 2026-07-31

### Added
- Mercury: API endpoint and frontend animation with live position data
- Venus: API endpoint and frontend animation with live position and glare magnitude data
- Mars: API endpoint and frontend animation with live position and orbital phase data
- Outer planets: Full support for Jupiter, Saturn, Uranus, and Neptune with API endpoints and frontend animations
- Camera control system: Named camera positions for each celestial object with zoom and pan capabilities
- Enhanced test coverage: E2E tests for all camera view positions and transitions

### Changed
- Refactored: Eliminated duplicate code blocks across planet/sun/moon astronomy services for improved maintainability
- Reorganized: Research and development scripts moved to dedicated `research/` folder, excluded from coverage calculations
- Improved: Test robustness against browser quirks (Firefox/WebKit) and timing-dependent snapshot tests
- Updated: Python requirement from 3.11 to 3.14
- Updated: Starlette requirement from >=1.0.1 to >=1.3.1
- Updated: Numerous frontend dependencies and GitHub Actions versions

### Fixed
- E2E tests: Fixed reset animation state issues and improved frame synchronization for reliable screenshot captures
- CI workflow: Corrected YAML encoding issues (em-dash, comparison operator symbols)
- TypeScript: Resolved @typescript-eslint/parser peer dependency conflicts
- Frontend: Fixed button ordering in header and A11y translation issues
- Pylint: Moved `sys` import to module toplevel and corrected line length violations

### Chores
- Established pytest coverage threshold at 90% (`fail_under`) as hard minimum for code quality
- Added comprehensive type hints and improved API documentation
- Dependency management: Regular updates via Dependabot for npm, pip, and GitHub Actions

### QA Attestation
- **Automated tests**: All unit, integration, and E2E tests pass
- **Security scan**: Bandit + pip-audit + npm audit — no known vulnerabilities
- **Accessibility audit**: Manual and automated checks pass
- **Licence audit**: No incompatible changes
- **Production build verification**: Artifacts verified clean

## [1.0.2] - 2026-05-31

### Added
- Language selection in the footer; support for en-UK and en-US
- Recentre button: returns to the default camera position with toast message
- Date range is centered at the bottom; map fits the view; animation canvas adjusted to fit view
- HTTPS configuration and hosting information

### Changed
- Solar System objects are now proportioned closer to real life; Sun, Moon, and Earth sizes improved
- Button style in footer is consistent; text is white; favicon added to About button
- Language support moved to resource files

### Fixed
- Fixed API proxy and gunicorn config

### Security
- Updated idna requirement from >=3.15 to >=3.16

### QA Attestation
- **Automated tests**: All unit, integration, and E2E tests pass
- **Security scan**: Bandit + pip-audit + npm audit — no known vulnerabilities
- **Accessibility audit**: Manual and automated checks pass
- **Licence audit**: No incompatible changes
- **Production build verification**: Artifacts verified clean

## [1.0.1] - 2026-05-22

### Changed
- Refactored: Moved jd_to_weekday from root-level script to utils.py for proper API packaging and reuse.
- Updated: All imports and tests now reference api.utils.jd_to_weekday.

### Fixed
- E2E: Playwright tests now robust against Firefox/WebKit quirks (removed networkidle waits, fixed date input handling, increased timeout for slowest test).
- E2E: Date range test now reliably targets the correct input fields, preventing accidental long-range API calls.

### Security
- Added: Explicit pins for idna>=3.15 and starlette>=1.0.1 in requirements.txt to address CVE-2026-45409 and PYSEC-2026-161.
- Upgraded: All Python dependencies to latest secure versions.

### QA Attestation
- **Automated tests**: All unit, integration, and E2E tests pass.
- **Security scan**: Bandit + pip-audit + npm audit — no known vulnerabilities.
- **Accessibility audit**: Manual and automated checks pass.
- **Licence audit**: No incompatible changes.
- **Production build verification**: Artifacts verified clean.

## [1.0.0] - 2026-05-11

### Added
- Sun position calculation from observer location and date/time
- Moon phase, position, rise and set time calculations
- Solar system animation
- Sun and moon animation and plot views
- Day of the week calculator
- FastAPI REST API with i18n support (`en` locale)
- Vue 3 frontend with Three.js 3D animations
- Responsive base map view
- Production build pipeline (API wheel + frontend static dist)
- GitHub Actions CI workflow with Python tests, security scans, and code quality checks
- Accessibility audit completed for all primary views
- Third-party licence audit completed; attributions in [NOTICE](NOTICE)

### QA Attestation
- **Automated tests**: CI run — _[link to passing CI run]_
- **Security scan**: Bandit + pip-audit + npm audit — _[link to CI run or scan output]_
- **Accessibility audit**: _[link to screenshots/recordings]_
- **Licence audit**: _[link to licence report]_
- **Production build verification**: Wheel and dist confirmed clean of dev-only files
