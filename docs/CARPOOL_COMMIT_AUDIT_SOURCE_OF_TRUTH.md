# Carpool commit-by-commit audit

This document is the source of truth for carpool compatibility work. It must be followed before another release build is recommended.

## Objective

Preserve every behavior introduced or improved since Ask carpool maps were introduced. The audit must catch small UI, map, timing, state, API, and styling changes—not only large features.

## Required process

### 1. Inspect every relevant commit

For every commit from the Ask-map foundation through the current release candidate:

- Read the complete patch with `git show`, not only the commit title.
- Record every changed file, function, condition, API field, database field, UI prop, constant, timer, cache rule, marker property, and test.
- Identify later commits that modify, replace, or remove the same code.
- Do not assume a later implementation preserved an earlier behavior.

### 2. Build a behavior inventory

Convert each code change into a user-visible or system behavior. Examples include:

- An accepted same-day ride appears before the driver starts.
- Future accepted rides remain scheduled.
- Map padding keeps labels and buttons visible.
- The FairFares car marker appears without an extra blue location pin.
- Driver GPS moves the car marker on the rider map.
- Stale GPS does not replace a fresh position.
- A route refreshes after app resume.
- Pickup and drop-off queues advance in the correct order.
- Driver/rider no-show deadlines appear at the correct time.
- Selected address labels remain separate from stored coordinates.
- Activity, Ask, and past rides show the same ride state.

Each inventory row must be marked:

- `PRESERVED_AND_TESTED`
- `PRESERVED_UNTESTED`
- `CHANGED`
- `MISSING`
- `NOT_APPLICABLE`

### 3. Trace the complete call path

For every behavior, trace and record:

```text
UI action or state
→ mobile function
→ API request
→ backend handler
→ database read/write
→ response fields
→ UI/map rendering
```

The behavior is not considered verified if any link is inferred rather than observed in source or test output.

### 4. Protect each behavior

For every `MISSING` or `PRESERVED_UNTESTED` behavior:

- Restore or implement the smallest compatible change.
- Add a focused regression test where a test harness exists.
- Record a manual simulator/device scenario where automated UI testing is unavailable.
- Re-run affected tests before moving to the next commit.

### 5. Test in layers

Required automated checks include:

- Mobile TypeScript compilation.
- Focused queue, no-show, route, GPS, and map tests.
- Carpool API integration tests.
- Activity summary/detail contract tests.
- Notification and ETA tests.
- Full backend test suite.

Automated success does not prove physical map rendering, GPS movement, push delivery, or button taps. Those require explicit simulator/device verification steps.

## Release rule

Do not recommend an archive or TestFlight upload until:

- Every relevant commit has been inspected.
- Every behavior has an inventory status.
- No behavior is marked `MISSING`.
- Any `PRESERVED_UNTESTED` item has a documented manual test.
- All automated suites pass.
- Build/version changes are checked separately from functional changes.

## Current audit baseline

- Ask-map foundation: `2a049a8e` / `66270ed4`.
- Current release candidate must be identified by commit, not inferred from an App Store build number.
- The audit must include all relevant commits between those points, including test-only and styling commits when they affect behavior or coverage.

## Evidence standard

If a behavior cannot be proven from a patch, current call path, test, or manual scenario, report it as unverified. Never describe it as complete based only on a commit title, a passing unrelated test, or an assumption about how the UI should work.

## Audited ledger (working record)

### `5469346f` — unavailable-driver map fallback

- Introduced a rider fallback card when a live driver coordinate was absent.
- The fallback deliberately suppressed the embedded route map until driver GPS existed.
- Current code no longer has that suppression: `CommunityScreen.tsx` permits the stored driver-start/route coordinates and passes `preview={!hasActiveRideDriverLocation}` to `EmbeddedRideMap`.
- Status: `CHANGED` and currently preserved as immediate route preview; physical rider-device rendering remains `PRESERVED_UNTESTED`.
- Required manual check: accepted same-day ride, driver not started, rider opens Ask and Activity; map and pickup route must be visible, with no “driver location unavailable” replacement unless coordinates are genuinely absent.

### `b1293a1e` — Activity grouping and active-trip priority

- Changed the Ask active-trip read to start immediately, while rental and housing activity remain deferred.
- Added current-ride filtering, driver-listing/request grouping, cancellation warnings, and activity-role routing.
- Current code still uses `rideActivityRows`, `isCurrentCommunityRide`, `isPendingDriverRequest`, and the listing/request route in `CommunityScreen.tsx`.
- Status: `PRESERVED_UNTESTED` for the complete UI path; backend coverage does not prove the Ask card, Activity card, or button navigation.
- Required manual checks: accepted same-day rider ride; driver pending request; multiple same-day driver rides; cancelled/expired ride; Activity → route, message, cancel, and request details.

### `18067ec7` — lifecycle, GPS, sharing, and Live Activity foundation

- Added background location task handling, stale-location rejection, a dedicated ride-share write limit, route-cache keying by dispatch and rider destination, trip-share storage, and Live Activity target wiring.
- Current background task rejects location samples older than 60 seconds and clears only the matching ride on terminal authorization errors.
- Status: `PRESERVED_UNTESTED` for background delivery, push/Live Activity updates, and physical marker movement. These cannot be certified from the backend suite alone.
- Required manual checks: driver foreground GPS movement; driver background/locked-screen movement; rider map marker update; 10/5-minute ETA notifications; app resume; cancellation/completion stopping location sharing; multiple same-day rides not sharing the wrong cache or marker.

### `371e68cd` — booking retries, seat inventory, route alerts, and location inputs

- Added explicit `booking_kind` classification so saved-search matches and explicit booking requests cannot be confused during retry.
- Added transactional availability checks, duplicate-request handling, seat-full/started/expired errors, and `/api/mobile/rides/availability` inventory reads.
- Added same-day route-corridor and direction validation for saved matches, plus `live_dispatch_current` checks so stale dispatches do not power maps or notifications.
- Current code contains the database column/index, helper functions, endpoint, client reader, and UI handling for `availableSeats`, `bookingClosed`, and `alreadyRequested`.
- Status: `PRESERVED_AND_TESTED` for backend booking/inventory contracts; `PRESERVED_UNTESTED` for rapid double-tap retry, simultaneous seat race, and rider UI recovery after a 409 response.
- Required manual checks: two riders requesting the last seat; repeated Book tap during loading; saved match becoming invalid after edit/cancel; same-day offer after it starts; Activity and Chitthi showing the same request state.

### `3c527c15` — one departure date for search and booking

- Search now uses `pickup_date` with the legacy `start_date` fallback, and carpool creation normalizes `start_date` to the selected pickup day.
- Booking rejects a selected offer when its effective departure date differs from the requested date, with a specific correction message.
- Regression coverage includes an offer whose legacy `start_date` is stale but whose pickup date is authoritative.
- Status: `PRESERVED_AND_TESTED` at the API level. UI date-field display and the user-visible recovery after the 409 remain `PRESERVED_UNTESTED`.
- Required manual check: search the same route on the old start date and pickup date; only the pickup date returns the offer, and booking the wrong date leaves the form usable.

### `0e1733d0` — private trip feedback, pickup safety, and ETA presentation

- Added private pickup-coordinate precision controls (`privatePoints`) and preserves them when offers are cloned or edited; public payloads round protected coordinates while authorized trip payloads retain precision.
- Added explicit public-review consent (`publicComment`) and separated private trip notes from profile-visible feedback.
- Changed completion to close a driver offer only after all passenger dispatches finish, preventing one passenger from ending a multi-rider trip for everyone.
- Added shared pickup/ETA helpers and iOS Live Activity ETA synchronization; current code still contains `ridePickup.ts`, `tripEta.ts`, `RiderFeedback`, and the public-review flag path.
- Status: `PRESERVED_AND_TESTED` for private-point/public-review backend contracts and utility scripts; `PRESERVED_UNTESTED` for actual iOS Dynamic Island updates, protected-coordinate rendering, and multi-passenger completion on device.
- Required manual checks: private pickup selected and shared only with the matched rider; completed ride with two riders; rating with public checkbox off/on; driver ETA changes while the app is backgrounded; pickup PIN and map labels remain usable.

### `5298fc68` — GPS capture times and tracking through stops

- Driver GPS uploads now include the device capture timestamp; the server rejects fixes older than 90 seconds or more than 30 seconds in the future and ignores out-of-order fixes.
- Foreground and background tracking share `driverFix.ts` options, re-register location updates on handoff, and keep updates running through multi-stop transitions.
- Current code contains `publishDriverPosition`, timestamped `updateRideDriverLocation`, and the stale/out-of-order server guard.
- Status: `PRESERVED_AND_TESTED` for server timestamp acceptance/rejection; `PRESERVED_UNTESTED` for OS background delivery and stop-handoff behavior.
- Required manual checks: stale fix does not move the map car; a fresh fix does; driver reaches one stop and continues to the next without tracking stopping; background/locked device continues sharing when permission allows.

### `7c27da43` — live-trip reliability, rider route framing, and server capacity

- Added `riderMapRoute` so an accepted/pre-start rider sees the agreed trip preview, while an active rider sees driver-start or live-driver → own pickup/drop-off rather than another passenger's stop.
- Added the `driverFix` publisher to suppress stale/duplicate foreground/background uploads without stopping native location delivery at a stop.
- Added a bounded HTTP worker pool, tracking-connection reuse, chat wait-slot protection, and jittered retries for transient live-location responses.
- Current code contains `plannedTripMap`, `riderMapRoute`, `createDriverPublisher`, `tracking_db`, and the live-location retry path.
- Status: `PRESERVED_AND_TESTED` for route/publisher utility scripts and server capacity tests; `PRESERVED_UNTESTED` for native map framing, marker movement, and real background retry behavior.
- Required manual checks: rider sees route before driver starts; rider sees only their own operational leg; driver marker moves without a second blue user pin; GPS continues through a stop; temporary 503 does not permanently stop sharing; chat remains responsive during GPS load.

### `f6e92610` — push-driven trip status and platform live updates

- Added trip push-device registration, server-side push subscriptions, cached ETA reuse, iOS ActivityKit token retries, and Android Live Update registration.
- Unified active-trip stage selection (`ARRIVED`, `EN_ROUTE`, `IN_PROGRESS`, pickup vs. drop-off) through `liveTripStage`.
- Location permission now requires precise location where the platform exposes approximate/coarse mode, with a settings recovery prompt.
- Current code contains `/api/mobile/trip-push`, `registerTripUpdates`, `liveTripStage`, and precise-permission handling.
- Status: `PRESERVED_AND_TESTED` for backend push/auth contracts and ETA utility behavior; `PRESERVED_UNTESTED` for APNs/FCM delivery, token rotation, and actual lock-screen/Dynamic Island rendering.
- Required manual checks: accept ride, background both devices, observe status transition without reopening Activity; token denial/retry; iOS Dynamic Island and Android Live Update; approximate Android permission rejected with clear settings path; completion clears the update.

### `1148323a` — confirmed-trip maps, stale GPS retention, and saved-match isolation

- Confirmed rides always get a route preview from agreed coordinates; active riders switch to the operational live leg only when the phase and ride match.
- Transient location failures retain the last marker but clear its ETA and mark it stale; terminal client errors clear the marker.
- Saved-search match notifications are excluded from the driver's request list and do not send an unwanted driver push; explicit bookings remain visible.
- Identical route endpoints skip unnecessary routing work.
- Status: `PRESERVED_AND_TESTED` for backend saved-match isolation and route utility behavior; `PRESERVED_UNTESTED` for stale-marker visual state and confirmed-map rendering on both rider and driver devices.
- Required manual checks: accepted same-day rider sees route immediately; temporary GPS/API failure leaves a last-known marker with no false ETA; saved match does not appear as a driver request; explicit booking still appears; identical endpoints do not trigger a route request.

### `10c4d113` — personalized multi-stop progress and private ETAs

- Added server-provided `stopsBefore`/`pickingUp` progress so a later rider can see “pickup(s) before you” without receiving another rider's raw GPS.
- Multi-stop ETA routing now includes the complete planned route and keys its cache by the stop plan, preventing an earlier stop's ETA from leaking into the next stop.
- ActivityKit/lock-screen labels update when progress text changes, not only when status changes.
- Current code contains `progressLabel`, `tripHeading`, `tripEta`, `stopsBefore`, and plan-aware route caching.
- Status: `PRESERVED_AND_TESTED` for waiting-rider API/ETA contracts; `PRESERVED_UNTESTED` for rider UI progress presentation and lock-screen label refresh.
- Required manual checks: second rider sees their own countdown and “pickup before you”; first rider does not see unrelated stop data; route advances after pickup; ETA cache changes when the next stop becomes active; lock screen updates its label.

### `fe825d66` — private stops, public-stop caching, and carpool search protection

- Added private-coordinate masking for recognizable street addresses, so public search/activity data cannot expose exact private pickup points.
- Added reviewed public-stop indexing, vote thresholding, signed selection tokens, 30-day cache expiry, and provider request caps.
- Added ride selection helpers and kept provider text search separate from keystroke autocomplete; later commits must be checked carefully because this is a likely source of “no suggestion” regressions.
- Current code contains `personalStops`, public-stop cache tables, private-point masking, and ride-selection utilities. Existing location-search tests cover provider/catalog behavior, but not every mobile suggestion rendering path.
- Status: `PRESERVED_AND_TESTED` for privacy/cache backend contracts; `PRESERVED_UNTESTED` for broad address suggestion UX, including house numbers and uncommon train/locality names.
- Required manual checks: exact house address remains selectable but is not exposed publicly; selected label remains unchanged while coordinates power the map; uncommon queries such as `11554 Tyrolite Train` show provider/catalog suggestions; recent selections reappear; no result is not incorrectly shown while a provider request is pending.

### `2de82cb9` — city bias without fencing valid carpool searches

- Added carpool-only alias normalization for JBS/Bus Station terms.
- Device/feed city is now an autocomplete preference, not a hard geographic filter; explicitly named cities/stops remain constrained.
- Provider and cached suggestions are merged as fallback when a fresh search has no result, while named-stop queries are not widened incorrectly.
- Status: `PRESERVED_AND_TESTED` for JBS alias, city-priority, and cache behavior in location-search tests; `PRESERVED_UNTESTED` for arbitrary house/train/locality queries in the mobile suggestion list.
- Required manual checks: type `JBS`, `JBS Bus Stand`, `11554 Tyrolite Train`, a full house address, and a cross-city stop; verify suggestions appear, selected label is retained, and coordinates are stored separately.

### `21a77f11` — preserve typed address labels after broad geocoding

- When a geocoder resolves a specific typed address only to a broad municipality, the member’s typed label is preserved while the resolved coordinates remain available for routing and map matching.
- This prevents Activity, past rides, next-stop cards, and maps from replacing the user’s selected label with an unrelated broad result.
- Status: `PRESERVED_AND_TESTED` at the backend label-resolution function level; `PRESERVED_UNTESTED` across every mobile display surface.
- Required manual check: select a numbered address whose provider response is only a city; confirm the exact typed label appears in search confirmation, booking, Activity, past rides, upcoming rides, next rider/drop-off, and map labels while coordinates still place the pin correctly.

### `43966682` — numbered apartment address resolution

- Recognized numbered apartment/residential/complex/unit inputs as direct geocoding queries, even without a conventional street suffix.
- Added Geoapify fallback for exact address resolution when the primary provider has no usable coordinates.
- Status: `PRESERVED_AND_TESTED` for the backend resolver and carpool matching test; `PRESERVED_UNTESTED` for provider response variation and mobile suggestion display.
- Required manual check: enter numbered apartment, unit, building, and house addresses with and without the city; verify a selectable suggestion, preserved typed label, valid coordinates, and correct map pin.

### `07c33d14` — complete street-address suggestions

- Complete numbered street addresses are resolved as one query once the input is sufficiently specific, rather than being treated as a broad place-name search.
- The direct path is limited to non-city-only searches and avoids provider calls for partial typeahead text.
- Status: `PRESERVED_AND_TESTED` at the resolver level; `PRESERVED_UNTESTED` for provider coverage and mobile debounce/loading behavior.
- Required manual check: type a complete address slowly and quickly; confirm suggestions appear after the debounce, the UI does not prematurely say “address not found,” and the selected label/coordinates survive booking and Activity.

### `d81750a7` — broader street suffix recognition

- Expanded direct-address detection to include trail, terrace, place, parkway, and highway variants in addition to common street suffixes.
- Status: `PRESERVED_AND_TESTED` by the resolver condition; `PRESERVED_UNTESTED` for provider/mobile presentation.
- Required manual check: test numbered addresses using `Trail`, `Terrace`, `Place`, `Parkway`, and `Highway`; verify they follow the exact-resolution path and retain label plus coordinates.

### `72f031fb` — use the selected suggestion label

- Changed mobile selection behavior so tapping a suggestion uses that provider/catalog label as the visible and submitted label, while retaining its coordinates for routing.
- Before selection, the text field remains exactly what the member typed; after selection, the clicked suggestion label is expected in the form and downstream ride records.
- Status: `PRESERVED_AND_TESTED` by current `HousingScreen` selection code; `PRESERVED_UNTESTED` across Activity, past rides, upcoming rides, next-stop cards, and map annotations.
- Required manual check: click a suggestion, submit a ride, and verify the clicked label—not a later broad reverse-geocoded label—appears in search results, booking confirmation, Activity, past/upcoming rides, and map stop labels.

### `8fdc14ca` — automatic provider fallback

- When scoped suggestions contain no usable place, the mobile screen automatically expands the search instead of requiring a separate “search more places” tap.
- The explicit secondary search row was removed, reducing the chance that valid provider results remain hidden behind an extra action.
- Status: `PRESERVED_AND_TESTED` by current `HousingScreen` control flow; `PRESERVED_UNTESTED` for loading/error timing and provider latency.
- Required manual check: enter an uncommon address and wait through the fallback; verify the list expands automatically, shows a usable suggestion, and does not display “address not found” before both scoped and fallback requests finish.

### `2c8420b3` — faster local suggestions and paged ride search

- Coordinate-bearing local prefix suggestions return immediately instead of waiting for a remote geocoder on every keystroke.
- Ride search now performs geometry/ranking before expensive profile/trust enrichment and enriches only the requested page, reducing database fan-out for large result sets.
- Status: `PRESERVED_AND_TESTED` for the backend search path; `PRESERVED_UNTESTED` for mobile debounce, empty-state timing, and preserving result ordering across pages.
- Required manual checks: type a known local prefix and an uncommon provider address; confirm fast local results, automatic fallback, no premature empty state, stable ranking, and correct pagination with 500/1000 ride records.

### `69e1b347` — restore automatic address fallback

- Restored automatic expansion when the fast local/provider search returns no usable places.
- This preserves the intended behavior that a valid address should not depend on the member discovering a separate “Search more places” action.
- Status: `PRESERVED_AND_TESTED` by current `HousingScreen` flow; `PRESERVED_UNTESTED` for race conditions between the initial and expanded requests.
- Required manual check: type an address that is absent from the local catalog; ensure the expanded request runs once, stale earlier results cannot overwrite it, and the user gets a suggestion or a truthful final empty state only after both paths finish.

### `a1b6892c` — show unresolved typed addresses safely

- Keeps a typed-address row visible while broader provider resolution is still running, but prevents unresolved text from entering route matching without coordinates.
- Submission explicitly warns when the label exists but coordinates are unavailable instead of silently creating a ride with an unusable map point.
- Status: `PRESERVED_AND_TESTED` in current mobile selection/submission flow; `PRESERVED_UNTESTED` for the exact loading race between local, provider, and fallback results.
- Required manual check: type a valid-looking but temporarily unresolved address; confirm it remains visible while loading, cannot be submitted as a coordinate-less route, and can be retried after provider resolution.

### `46ce7207` / `447a9d23` — preserved workspace snapshot and rollback boundary

- `46ce7207` is primarily a preserved workspace/artifact snapshot, not a single production behavior change; its relevant carpool additions are the queue/no-show utilities and audit evidence later restored in `1496d087`.
- `447a9d23` preserves the pre-rollback mobile/server snapshot containing map padding/marker changes, Activity route wiring, and additional carpool regression coverage. It is the source snapshot used for the current restoration, not an App Store build identifier.
- Status: `PRESERVED_AND_TESTED` for the restored queue/no-show utilities and backend tests; `PRESERVED_UNTESTED` for exact native map padding/marker rendering.
- Required manual check: compare the restored map against the prior device screenshots for car marker, route framing, pickup/drop-off labels, and Activity details before archiving.

### Native map comparison: `66270ed4` → `447a9d23`

- The restored map adds FairFares car markers, rider photo/role markers, route geometry, heading-up driver mode, preview framing, and separate tight/non-tight padding.
- Native user-location rendering is explicitly disabled, so the blue system location dot should not compete with the FairFares car marker.
- Current padding is `tight: top 72/right 28/bottom 82/left 28`; normal mode is `top 112/right 48/bottom 104/left 48`. This is an intentional overlay-safe change from the original `84/48/72/48` framing and must be checked visually.
- Status: `PRESERVED_UNTESTED` for native rendering. Source wiring is present; no code claim can prove that the map actually appeared in build 113/118 on the user’s device.
- Required manual checks: rider before driver starts, rider en route, rider arrived, driver en route, driver arrived, multiple stops, stale GPS, and no duplicate blue location pin.

### `1f275b28` — active road routes and route-cache isolation

- Added authenticated `/api/mobile/ride-route`, phase/participant/target-stop validation, Geoapify road geometry, and a bounded 45-second route-geometry cache keyed by ride, phase, and endpoints.
- Mobile route selection now targets the rider’s own pickup/drop-off or the driver’s next stop, refreshes while active, and passes road geometry into the native map.
- Ride labels preserve exactly what the member entered or selected; geocoding remains for coordinates/routing only.
- Status: `PRESERVED_AND_TESTED` for route authorization/cache tests and route utility checks; `PRESERVED_UNTESTED` for actual road-polyline rendering and refresh during GPS movement.
- Required manual checks: route appears immediately after acceptance; road polyline replaces straight-line fallback; next-stop transition changes target; outsider/other-rider destination is never shown; identical route cache does not cross rides.

### `a95253d3` — retain road geometry through transient failures

- Added route identity tracking so geometry is cleared only when the active ride/phase/target actually changes.
- Provider, network, or temporary GPS failures retain the last successful road polyline instead of visibly falling back to a misleading straight line.
- Status: `PRESERVED_AND_TESTED` by current route-fetch control flow; `PRESERVED_UNTESTED` for visual continuity during real network loss.
- Required manual check: load a road route, interrupt network briefly, move through a transient GPS failure, and confirm the last road geometry remains until the operational stop changes.

### `3594ffb4` — movement-based route recalculation

- Removed unconditional 15-second route recalculation. A route refresh now occurs only for a new ride/phase/target or after the driver moves at least 0.1 miles.
- This reduces provider/database work while retaining the last successful geometry between meaningful movements.
- Status: `PRESERVED_AND_TESTED` by current route-fetch control flow; `PRESERVED_UNTESTED` for refresh timing during slow movement and app resume.
- Required manual check: hold the driver stationary, move less than 0.1 miles, then cross the threshold; verify no unnecessary route calls before the threshold and a fresh route after it.

### `0c47fbcd` — one route request per active leg

- Simplified active-leg route fetching to one request per ride/phase/target identity, avoiding repeated provider calls while the same leg is active.
- This commit intentionally traded continuous geometry refresh for lower contention; later commits must be checked for any explicit resume/location-refresh mechanism that restores freshness safely.
- Status: `CHANGED` in history and `PRESERVED_UNTESTED` in the current combined implementation; route freshness must be verified together with later resume/GPS commits, not inferred from this patch alone.
- Required manual check: verify the route does not disappear or become stale after a transient failure, app resume, or next-stop transition, while unchanged legs do not repeatedly call the provider.

### `2aab0637` — light route-map styling and marker contrast

- Added a light native map style, dark road polyline, and higher-contrast driver/rider marker treatment for route readability.
- Status: `PRESERVED_AND_TESTED` in native source wiring; `PRESERVED_UNTESTED` for actual Apple Maps/Google Maps contrast and marker rendering on device.
- Required manual check: inspect light/dark system modes, road visibility, car marker contrast, rider marker contrast, route labels, and map attribution on iPhone and Android.

### `6b064e21` — branded FairFares driver car marker

- Replaced the generic driver glyph with `mobile/assets/fairfares-driver-car.png`, centered on the driver coordinate.
- Rider marker remains a separate role marker; the native system user-location layer remains disabled.
- Status: `PRESERVED_AND_TESTED` by asset import and native marker source; `PRESERVED_UNTESTED` for asset visibility, anchor, rotation, and duplicate-pin behavior on device.
- Required manual check: rider map and driver map each show the branded car at the live driver coordinate, with no extra blue system pin and no offset from the road route.

### `78b96fb4` — car marker as the sole live-location indicator

- Disabled `showsUserLocation` and `showsMyLocationButton` so the native blue user dot cannot compete with or contradict the FairFares driver car marker.
- Status: `PRESERVED_AND_TESTED` in native source; `PRESERVED_UNTESTED` for actual iOS map rendering and permission/location edge cases.
- Required manual check: enable location permission, open rider and driver maps before and during movement, and confirm only the intended branded car marker represents live trip location; normal map interaction must still work.

### `56828620` — rotate the car along the route

- Added route-heading calculation and applied it to the flat FairFares car marker, using the next road point when available and the destination as fallback.
- Status: `PRESERVED_AND_TESTED` by native source wiring; `PRESERVED_UNTESTED` for heading accuracy across route turns and platform marker rendering.
- Required manual check: drive through a route with turns and verify the car rotates toward the road direction without flipping, drifting, or rotating rider/pin markers.

### `25fe8489` — keep route endpoints clear of overlays

- Camera framing now includes road geometry and reserves top/bottom space for the active-trip header and stop metadata.
- Tight maps use `72/28/82/28` padding; normal maps use `112/48/104/48`, and the camera avoids repeated resets during GPS polling.
- Status: `PRESERVED_AND_TESTED` in native source; `PRESERVED_UNTESTED` for endpoint visibility on actual screen sizes and safe-area layouts.
- Required manual check: verify pickup, destination, car, route labels, and map controls remain visible on small and large iPhones in both rider and driver views.

### `60a06b33` — heading-up active driver map

- Added `headingUp` camera mode for the active driver route, enabling map rotation and animating the camera heading from road geometry.
- Rider maps remain north-up; only the driver’s active route requests heading-up behavior.
- Status: `PRESERVED_AND_TESTED` in current source wiring; `PRESERVED_UNTESTED` for camera animation and heading behavior on iOS/Android.
- Required manual check: driver active route rotates with the road, rider route does not rotate unexpectedly, and map overlays remain aligned after camera animation.

### `715e0f54` — center heading-up camera on the driver

- Heading-up camera updates now set both the route heading and camera center to the current driver origin, keeping the moving car in view rather than rotating around a stale center.
- Status: `PRESERVED_AND_TESTED` in native source; `PRESERVED_UNTESTED` for camera smoothness and edge-of-map behavior on device.
- Required manual check: move the driver along a long route and confirm the car remains centered while the heading changes, without repeated camera jumps or hiding the next stop.

### `997f55d8` — refresh route after app resume

- Added a refresh-key boundary that invalidates the one-request-per-leg guard when the app resumes or location refreshes, forcing the active route to be fetched again.
- This preserves low request volume while recovering route geometry after backgrounding or a stale screen.
- Status: `PRESERVED_AND_TESTED` in current dependency wiring; `PRESERVED_UNTESTED` for actual app-resume timing and background-to-foreground map repaint.
- Required manual check: background the app during an active ride, move the driver, resume, and confirm the map refreshes to the current route/marker without losing the prior route during transient failure.

### `290a3ba6` — restore active ride from a short-lived local snapshot

- Stores the latest active ride activity per user and paints it immediately on cold start while the authoritative network read runs.
- Snapshots expire after 30 minutes, are filtered through current-ride rules, and are replaced by the network response; corrupt snapshots are ignored.
- Status: `PRESERVED_AND_TESTED` in current source flow; `PRESERVED_UNTESTED` for cold-start race behavior and stale snapshot replacement on device.
- Required manual check: cold-start with network delayed; map/activity should appear from the recent snapshot, then update from server without resurrecting a cancelled/completed ride.

### `7dbf9395` — keep Activity reads free of dispatch reconciliation

- Removed expiration/reconciliation writes from the interactive Activity read path; the push worker owns reconciliation while Activity performs a read-only filtered query.
- This directly reduces SQLite write contention when multiple users open Activity together and protects the AJAX-style loading path from a blocking maintenance scan.
- Status: `PRESERVED_AND_TESTED` by current backend path and full backend suite; `PRESERVED_UNTESTED` for concurrent Activity opens under production load.
- Required stress check: open Activity concurrently for 500/1000 simulated clients while dispatch expiry runs; verify low read latency, no stale active rides, and no write-lock cascade.

### `560eb130` — short Activity cache and separate feed cache lifetimes

- Split mobile cache TTLs: bootstrap 120 seconds, community feed 60 seconds, Activity 10 seconds.
- Activity therefore remains cache-assisted for speed but refreshes much more frequently than general feed data, reducing stale ride/map status.
- Status: `PRESERVED_AND_TESTED` by current backend cache wiring; `PRESERVED_UNTESTED` for client-visible freshness during rapid accept/start/arrival transitions.
- Required manual check: accept, start, arrive, cancel, and complete a ride while repeatedly opening Activity; verify the 10-second cache does not delay a push-driven update and force-refresh bypasses it when required.

### `49268fde` — Activity summary/detail split and targeted active state

- Added paginated Activity summary/detail endpoints and a separate `/api/mobile/rides/active-state` endpoint for the live ride surface.
- Mobile activity reads support page keys, generation invalidation, force refresh, and no longer reload the complete Activity feed from the background GPS worker.
- Server timing instrumentation records Activity stages and total latency; summary/detail responses use no-store headers.
- Current code contains `getRideActivitySummary`, `getRideActivityDetail`, `getActiveRideState`, and targeted location persistence.
- Status: `PRESERVED_AND_TESTED` for Activity API pagination/detail contracts; `PRESERVED_UNTESTED` for every UI consumer migration and live map repaint after targeted active-state updates.
- Required manual checks: Activity summary opens quickly, detail shows requests/status/map data, active Ask map updates without full Activity reload, pagination has no duplicate rows, and Chitthi/housing/rental screens remain unaffected.

### `40600a65` — remove legacy full Activity reads from mobile flows

- Removed the legacy `getRideActivity` client call and migrated Community, Dashboard, Housing, Profile, and store-review paths to summary/detail APIs.
- Ride edits now request only the selected Activity detail; list refreshes use bounded summary pages.
- Status: `PRESERVED_AND_TESTED` for source-level call migration and Activity API tests; `PRESERVED_UNTESTED` for UI completeness when a ride is beyond the first summary page.
- Required checks: `rg` must find no production call to the removed full endpoint; edit/view/cancel/accept flows must load the correct detail; Activity pagination must expose older rides without silently losing them; map data must still come from detail/active-state endpoints.

### `7b3144f3` — avoid external routing inside explicit booking writes

- Explicitly selected ride bookings no longer hold the database transaction open for two external road-route calls; they use the bounded local corridor check already used by search.
- Automatic driver matching may still use the provider route path when no offer was explicitly selected.
- Status: `PRESERVED_AND_TESTED` by current backend booking path; `PRESERVED_UNTESTED` for real provider latency and rapid booking UI feedback.
- Required manual check: select a visible offer and book it while routing provider latency is high; booking should complete without waiting on unrelated external calls, while route safety validation remains enforced.

### `acecf3db` — remove the legacy full Activity server route

- Removed the `/api/mobile/rides/activity` legacy handler registration; current production routes are summary, detail, and active-state endpoints.
- A source scan confirms no current production `getRideActivity()` caller or legacy route registration remains.
- Status: `PRESERVED_AND_TESTED` for source-level removal and migrated API tests; `PRESERVED_UNTESTED` for stale installed clients that may still request the removed endpoint.
- Required check: verify the current mobile build never requests the legacy path, and decide/document the intended response for an old client still using it before release.

### `4038d47d` — delete unreachable legacy Activity handler

- Removed the obsolete 395-line server implementation after all mobile callers had migrated to summary/detail/active-state routes.
- This removes duplicate SQL/payload logic and prevents future fixes from being applied to a dead endpoint.
- Status: `PRESERVED_AND_TESTED` by source scan and Activity API tests; `PRESERVED_UNTESTED` for stale-client compatibility, which must be handled as an explicit release policy.
- Required check: compare summary/detail payload fields against every current Activity/map UI consumer so deletion did not remove a field that only a hidden path used.

### `c2066909` — single-flight route geometry requests

- Added per-route locks so simultaneous map opens, Activity refreshes, and foreground trip updates share one uncached provider request rather than multiplying route calls.
- Cache eviction remains bounded and only completed geometry is stored.
- Status: `PRESERVED_AND_TESTED` by current backend route-cache logic; `PRESERVED_UNTESTED` for lock contention and provider failure under concurrent load.
- Required stress check: request the same uncached active route from many clients simultaneously; verify one provider call, all callers receive the same geometry, failures release the lock, and a later retry works.

### `f93004e1` — complete Activity detail contract migration

- Activity detail now starts from the shared `mobile_ride_payload` contract, then overlays dispatch-specific fields, preventing summary/detail field drift.
- This preserves coordinates, labels, owner/profile data, vehicle data, status, phase, and map-relevant fields consistently for rider and driver views.
- Status: `PRESERVED_AND_TESTED` by the detail contract test path; `PRESERVED_UNTESTED` for every UI field consumer and older summary rows that require detail hydration.
- Required checks: open Activity detail as rider and driver; verify label, coordinates, driver/rider photo, vehicle, status, phase, pickup/drop-off, route, PIN/no-show fields, and action buttons all match the same source contract.

### `4effebf9` — complete live Activity-card detail fields

- Driver detail receives matched route coordinates; rider detail receives driver photo/name, no-show deadline, stop progress, and review identity when applicable.
- Inactive matched driver offers are excluded from incoming driver Activity rows unless they are an explicit active booking.
- Status: `PRESERVED_AND_TESTED` for the detail payload contract; `PRESERVED_UNTESTED` for rider/driver card rendering and no-show action visibility.
- Required checks: rider sees driver photo and correct route; driver sees rider request and matched route; no-show controls appear only after the deadline; completed rides expose the correct review target.

### `73f494a0` — migrate Activity dispatch fields

- Added dispatch notification ID, request group, itinerary pickup/drop-off, and vehicle details to Activity detail responses.
- Completed detail responses identify the correct review viewer and preserve dispatch-specific state needed by map and action controls.
- Status: `PRESERVED_AND_TESTED` in the detail payload path; `PRESERVED_UNTESTED` for UI use of itinerary and request-group fields.
- Required checks: multi-stop driver Activity shows itinerary order; rider Activity shows its own pickup/drop-off; request group actions, vehicle details, rating, and map route use the correct dispatch record.

### `7b6c7500` — finish Activity contract test migration

- Activity detail now joins vehicle fields from the matched driver offer and restores the arrival PIN for accepted rider views.
- Contract tests tolerate provider coordinate precision differences while still asserting the correct route values.
- Status: `PRESERVED_AND_TESTED` for the tested detail contract; `PRESERVED_UNTESTED` for actual PIN display and vehicle-card rendering.
- Required checks: accepted rider sees the correct driver vehicle and pickup PIN; driver/rider coordinates remain tied to the selected route, not rounded or replaced by a different stop.

### `b6488787` — limit stale filtering to pending requests

- Changed Activity filtering so an inactive driver offer can be excluded only while its dispatch is still `PENDING`; accepted/en-route/arrived trips remain visible even if the underlying offer status has changed.
- Status: `PRESERVED_AND_TESTED` by the Activity query condition; `PRESERVED_UNTESTED` for same-day accepted rider visibility through the mobile UI.
- Required check: make an offer inactive after acceptance and confirm the rider’s accepted Activity/map remains visible, while an unaccepted pending request is removed.

### `cf48e0e7` — complete Activity detail test migration

- Added stop order/drop-off order, itinerary fields, current user rating, and pending offer IDs to the detail contract.
- Updated tests to use the migrated detail/summary paths and the current stop-order semantics.
- Status: `PRESERVED_AND_TESTED` for these detail fields in API tests; `PRESERVED_UNTESTED` for UI display and action routing.
- Required checks: multi-stop Activity displays pickup/drop-off order, completed ride shows the user’s rating, pending offers open the correct request, and rider/driver map targets match the dispatch order.

### `549fa99d` — iOS share CTA goes directly to the App Store

- Removed the iOS universal-link target from the share landing CTA; iOS now links directly to the configured App Store URL, while Android retains its configured app link/store behavior.
- This prevents an iPhone share CTA from looping back to the website when the app is unavailable or the universal link is not recognized.
- Status: `PRESERVED_AND_TESTED` in the generated target-selection code; `PRESERVED_UNTESTED` for Safari/iOS tap behavior and all share types.
- Required manual checks: carpool, housing, rental, and Ask share links on iPhone and Android; confirm the CTA opens the correct store, while installed-app deep-link behavior remains intentional.

### `c31309aa` — housing and carpool landing store targets

- Corrected the landing-page CTA so housing and carpool shares use the iOS App Store URL on iPhone and the Android app link on Android instead of the website/universal link.
- Status: `PRESERVED_AND_TESTED` in generated HTML target selection; `PRESERVED_UNTESTED` for browser-specific tap behavior.
- Required checks: open housing, carpool, rental, and Ask share URLs in iPhone Safari and Android Chrome; verify each CTA target and installed-app behavior separately.

### `edb415db` — remove website-first install CTAs

- Added a final generated-HTML replacement guard so share landing CTAs cannot retain the universal website link as the install target.
- iOS fallback is forced to the configured App Store URL in the generated landing pages.
- Status: `PRESERVED_AND_TESTED` by source generation logic; `PRESERVED_UNTESTED` for deployed-cache behavior.
- Required check: deploy the generated landing page, inspect the served HTML—not only source—and click every CTA on iPhone/Android to confirm the deployed target is correct.

### `ef34177e` — store-first CTA before JavaScript

- The rendered anchor already points to the App Store before JavaScript executes; Android may override it after user-agent detection.
- This protects iOS Safari when scripts are delayed, blocked, or cached.
- Status: `PRESERVED_AND_TESTED` in generated HTML logic; `PRESERVED_UNTESTED` in deployed browser behavior.
- Required check: disable JavaScript and open each share landing; the CTA must still target the App Store on iPhone, with Android behavior verified separately.

### `46ab2ef7` — mobile carpool shares redirect directly to stores

- Mobile carpool share requests reaching the web handler redirect immediately to the iOS App Store or Google Play based on user agent, with no second website page.
- Installed apps should claim the associated link before the web handler; browser fallback is store-first.
- Status: `PRESERVED_AND_TESTED` in server redirect logic; `PRESERVED_UNTESTED` for installed-app association and browser redirect behavior.
- Required checks: cold iPhone/Android browser, installed app, app-uninstalled state, desktop browser, and housing/rental share URLs to confirm only carpool mobile shares use this redirect.

### `f0ad5d7a` — centralize all mobile share-store redirects

- Centralized the iOS/Android store redirect helper and applied it to all share landing handlers, not only carpool.
- Desktop requests continue to render the landing page; mobile browser requests go directly to the platform store.
- Status: `PRESERVED_AND_TESTED` in server helper wiring; `PRESERVED_UNTESTED` for deployed route/cache behavior and installed-app universal-link claims.
- Required checks: housing, carpool, rental, and Ask share URLs on mobile and desktop; ensure mobile always reaches the correct store while desktop still displays the share page.

### `fa3ed32c` — driver active-ride journey strip

- Added a driver-facing remaining pickup/drop-off strip sourced from the server’s fixed stop plan, including rider name, photo, location, order, and current-stop highlighting.
- Status: `PRESERVED_AND_TESTED` by current journey data wiring; `PRESERVED_UNTESTED` for horizontal layout and current-stop highlighting on device.
- Required check: driver with multiple riders sees ordered pickup/drop-off cards, correct rider images/initials, next stop, and no duplicate or stale stop after progression.

### `aebc9e0d` — Activity history and same-day accepted ride visibility

- Retained resolved driver requests in Past activity, separated active/scheduled/past states, added future accepted ride preview, and expanded the driver journey rail with fixed controls and contact actions.
- Same-day accepted rides become operational active rides; future accepted rides remain scheduled until their day.
- Status: `PRESERVED_AND_TESTED` for backend status retention and current same-day utility; `PRESERVED_UNTESTED` for complete Activity/Ask UI placement and journey rail interaction.
- Required checks: accepted same-day rider sees map before driver starts; future ride stays scheduled; completed/cancelled/no-show rides remain in Past; driver’s multi-stop rail advances correctly; call/message buttons target the correct rider.

### `aad2b2aa` — deletion cache generation and local tombstone

- Added per-key Activity cache generations so an in-flight pre-delete read cannot repopulate deleted data; the owner UI also keeps a local removed-ride tombstone while deletion is pending.
- Status: `PRESERVED_AND_TESTED` in client cache invalidation paths; `PRESERVED_UNTESTED` for an actual slow in-flight read racing a delete on device.
- Required check: start Activity load, delete the listing before the response returns, and verify the deleted card never flashes back; failed deletion must restore the card.

### `56d467e5` — persistent deletion verification

- The server now verifies the owner row became `DELETED` before acknowledging success; the client rejects a non-OK response and invalidates Activity only after success. A focused persistence test was added.
- Status: `PRESERVED_AND_TESTED` by backend test and current endpoint; `PRESERVED_UNTESTED` for the mobile error alert and retry experience.
- Required check: delete an unbooked listing, confirm it disappears from owner Activity and rider search, and verify a confirmed ride is blocked with the correct cancellation instruction.

### `ed821418` — idempotent deletion and stale-response protection

- Repeated/late deletion requests now return an idempotent success for an already absent/deleted row; update/delete failures are surfaced; deletion logs include outcome and request timing; search cache is invalidated.
- Status: `PRESERVED_AND_TESTED` for endpoint semantics and cache invalidation; `PRESERVED_UNTESTED` for duplicate taps/network timeout behavior on iOS and Android.
- Required check: double-tap/retry deletion, timeout then retry, edit then reopen Activity, and ensure no deleted route returns through an older response.

### `33e6cfad` — confirmed deletion flow and search removal

- Moved deletion work into the confirmation callback, removes the card optimistically, restores it on failure, and leaves it removed after server confirmation; added a rider-search removal test.
- Status: `PRESERVED_AND_TESTED` by current flow/test; `PRESERVED_UNTESTED` for native Alert confirmation, accessibility, and simultaneous owner/rider sessions.
- Required check: confirm deletion, cancel the confirmation, reject deletion for an active rider, and verify another account’s search no longer returns the deleted listing after refresh.

### `be43b0e8` — active lifecycle and chat ride panel hardening

- Added owner-scoped ride lookup, excluded terminal/expired rides from the Ask active card/map, and tightened active ride/chat panel lifecycle handling.
- Status: `PRESERVED_AND_TESTED` in current source paths; `PRESERVED_UNTESTED` for cross-account cache isolation and native chat-panel interaction.
- Required check: owner Activity/Ask, rider Activity/Ask, and Chitthi each show only the correct active ride; deleted/completed rides never retain map controls.

### `bf97cb3d` — aligned driver/rider no-show windows

- Rider driver-no-show becomes eligible ten minutes after the rider’s scheduled pickup regardless of driver sharing state; driver rider-no-show becomes eligible ten minutes after driver arrival. UI suppresses the no-show action before the deadline.
- Status: `PRESERVED_AND_TESTED` by current deadline utilities/tests; `PRESERVED_UNTESTED` for device clock skew, timezone boundaries, and exact map-card visibility.
- Required check: ACCEPTED, EN_ROUTE, and ARRIVED at pickup; before/at/after +10 minutes; driver and rider on both sides; verify no premature report and correct terminal transition.

### `8f8d8749` — no-show warning and recent notice

- Server push text now warns the reported party about repeated missed pickups; the Ask action notice shows a recent no-show once, while old Past records do not repeatedly alert.
- Status: `PRESERVED_AND_TESTED` in server/status wiring; `PRESERVED_UNTESTED` for push delivery and notification rendering on iOS/Android.
- Required check: rider reports driver, driver reports rider, both receive only the appropriate warning, and reopening the app after fifteen minutes does not replay the old notice.

### `d6171a7c` — actionable rider no-show map state

- The rider’s active map status becomes a confirmation action after eligibility, with a keep-waiting option and a destructive report option; the normal pre-start hint remains before eligibility.
- Status: `PRESERVED_AND_TESTED` in current UI branch; `PRESERVED_UNTESTED` for touch target/accessibility and map overlay behavior on native devices.
- Required check: same-day accepted ride before driver starts, at +10 minutes, report/cancel paths, and verify map disappears only after the server confirms the no-show.

### `6a4d7b27` — clearer no-show confirmation copy

- Rider and driver confirmation alerts now explicitly say the report was recorded and the ride moved to Past activity; the driver’s arrival modal uses the rider-no-show action instead of generic cancellation.
- Status: `PRESERVED_AND_TESTED` in current action handlers; `PRESERVED_UNTESTED` for translated native alert rendering.
- Required check: rider no-show and driver no-show from Ask, Activity, and the driver arrival modal, including the resulting Past entry.

### `cbf0af87` — notify reporter and reported party

- A no-show now sends a confirmation push to the reporter and a policy-warning push to the reported party, with one shared terminal status payload; ordinary status updates retain their prior recipient behavior.
- Status: `PRESERVED_AND_TESTED` in server dispatch wiring; `PRESERVED_UNTESTED` for APNs/FCM delivery, duplicate suppression, and localized notification display.
- Required check: rider reports driver and driver reports rider; verify each user receives only the correct message and both Activity views reconcile to Past.

### `561bbc71` — one-time rider no-show prompt scheduler

- Added a durable `rider_no_show_prompt_notified_at` field and server prompt logic after the pickup grace window; the UI keeps the action available at the same boundary and removes the normal arrival cancellation option.
- Status: `PRESERVED_AND_TESTED` in schema/deadline source; `PRESERVED_UNTESTED` for scheduler execution, one-time idempotency, and migration on an existing database.
- Required check: GPS absent, stale, and fresh; prompt at +10 minutes only once; verify driver-arrival reminder and rider no-show prompt do not repeat on every refresh.

### `de06b613` — replace post-arrival cancellation with rider no-show

- Once a driver has marked pickup arrival, the UI replaces generic cancellation with “Rider didn’t arrive” across Ask, Activity, and the arrival modal; before ten minutes it explains the waiting rule rather than permitting cancellation.
- Status: `PRESERVED_AND_TESTED` in current UI branches; `PRESERVED_UNTESTED` for every platform/layout variant and the exact post-arrival state refresh.
- Required check: driver ARRIVED/PICKUP in Ask and Activity, before and after +10 minutes, drop-off phase, pickup PIN modal, and verify ordinary cancellation is not offered in the arrival state.

### `c77e9ab9` — expose driver no-show state on the map

- Driver ARRIVED/PICKUP now shows the rider-no-show action directly in the map status overlay, while drop-off and non-arrived states retain their normal controls.
- Status: `PRESERVED_AND_TESTED` in source conditions; `PRESERVED_UNTESTED` for overlay hit testing and map readability on small screens.
- Required check: driver map before/after the ten-minute deadline, rider map unaffected, and no-show action remains available in Activity as fallback.

### `7845bc8a` — tolerate both arrival timestamp response shapes

- Rider no-show deadline resolution accepts either raw `responded_at` or the API’s `dispatch_responded_at`; client fallback derives the deadline from the authoritative arrival timestamp when the explicit deadline is absent.
- Status: `PRESERVED_AND_TESTED` by current utility logic; `PRESERVED_UNTESTED` for old cached payloads and timezone-less timestamps from production data.
- Required check: Activity payload, dispatch action response, missing explicit deadline, UTC timestamp, and local-device timestamp all produce the same +10-minute result.

### `e2063de6` — refresh before driver no-show action

- Before sending `DRIVER_NO_SHOW`, Ask forces an Activity refresh and refuses the action unless the latest server state is ARRIVED; successful no-show stops active location sharing.
- Status: `PRESERVED_AND_TESTED` in current call path; `PRESERVED_UNTESTED` for refresh failure, concurrent status changes, and a driver tapping during network loss.
- Required check: stale ACCEPTED/EN_ROUTE screen, server already ARRIVED, server no longer ARRIVED, refresh timeout, and verify no incorrect no-show is submitted.

### `2accf972` — preserve no-show outcome and exclude it from Upcoming

- Activity now returns cancellation reason/by-user fields; Past labels distinguish rider no-show from driver no-show, and terminal dispatches are excluded from active Upcoming grouping.
- Status: `PRESERVED_AND_TESTED` in current response/status branches; `PRESERVED_UNTESTED` for old rows missing the new fields and mixed repeated-date groups.
- Required check: rider/driver no-show labels, owner listing grouping, repeated rides, and no terminal ride appearing in Upcoming after refresh.

### `8ebf6eff` — preserve per-rider no-show reason

- The dispatch action response carries the submitted no-show reason so the immediately updated card has the same outcome label as a subsequent Activity read.
- Status: `PRESERVED_AND_TESTED` in response construction; `PRESERVED_UNTESTED` for simultaneous riders and stale client merges.
- Required check: one rider no-show in a multi-rider trip must not change another rider’s status or label.

### `f577f1e2` — refresh the next pickup after no-show

- After a driver no-show action, Ask force-refreshes Activity so the server-promoted next accepted stop appears immediately; the same refresh pattern is retained for PIN-based start transitions.
- Status: `PRESERVED_AND_TESTED` in the current action path; `PRESERVED_UNTESTED` for refresh failure and multi-stop UI focus/scroll behavior.
- Required check: two accepted riders, first rider no-show, next pickup immediately visible with correct map, rider identity, route, and contact actions.

### `3c2488a8` — promote the next stop after any resolved pickup

- Replanning now promotes the next stop after CANCELLED or NO_SHOW from ACCEPTED, EN_ROUTE, or ARRIVED, and a focused backend test confirms one rider’s no-show does not alter another rider’s dispatch.
- Status: `PRESERVED_AND_TESTED` by `test_rider_no_show_promotes_next_pickup_without_touching_other_riders`; `PRESERVED_UNTESTED` for native driver journey rendering after promotion.
- Required check: resolve first stop from each allowed state and verify only the next stop becomes EN_ROUTE/PICKUP, with no duplicate push or stale map.

### `6a14dc6a` — reconcile time-sensitive no-shows when Activity opens

- Activity runs no-show prompt reconciliation and stale-dispatch expiry before serving its short cache, preventing an accepted/arrived card from remaining indefinitely in the wrong state.
- Status: `PRESERVED_AND_TESTED` in endpoint ordering; `PRESERVED_UNTESTED` for slow reconciliation and cache-hit behavior under concurrent opens.
- Required check: open Activity after the deadline with worker idle, verify reconciliation occurs before the returned card; accepted trips remain visible and are not treated as listing expiry.

### `e9f3fe77` — per-rider route ETA no-show windows

- Added persisted per-dispatch pickup ETA fields, route-based ETA refresh from the driver’s latest GPS, five-minute GPS freshness, safe scheduled-time fallback, and protection for later stops while an earlier pickup remains unresolved.
- No-show resolution force-replans remaining riders from the last driver location; Activity exposes `pickupEtaAt` and per-rider deadline fields.
- Status: `PRESERVED_AND_TESTED` in current server wiring; `PRESERVED_UNTESTED` for routing-provider failure, GPS staleness, timezone conversion, and real multi-stop movement.
- Required checks: one/two/three riders; fresh GPS, stale GPS, route-provider failure; earlier rider unresolved; no-show promotion; verify each rider’s own ETA/deadline and correct notification timing.

### `3f699f6e` — late cancellation before boarding

- A rider or driver may cancel after the scheduled time but before boarding; the UI explains the late-cancellation impact and the server remains authoritative. Pre-EN_ROUTE GPS cannot alter the rider no-show clock.
- Status: `PRESERVED_AND_TESTED` in current cancellation/deadline paths; `PRESERVED_UNTESTED` for exact account-impact recording and simultaneous late cancellation/no-show requests.
- Required check: accepted, en-route, arrived, expired, and already-boarded states; verify cancellation is allowed only before boarding and no-show timing is not moved by pre-trip GPS.

### `57b1d73e` — shared-pickup ETA synchronization

- Riders within 0.05 miles of one another share one physical stop and ETA; deterministic dispatch ordering uses dispatch IDs when coordinates are unavailable; Activity can show “Time pending” instead of inventing a pickup time before GPS ETA exists.
- Status: `PRESERVED_AND_TESTED` in route/ordering source; `PRESERVED_UNTESTED` for geocoder jitter, provider failure, and visual time formatting on both platforms.
- Required check: same building/station with slightly different coordinates, missing coordinates, multiple stops, and route-provider failure; verify no duplicate road leg and no false ETA.

### `7d2ca12d` — retry arrival prompts from stored location

- Arrival reminders can retry using the last stored driver location when a fresh GPS callback is unavailable, so proximity prompting is not lost solely because the foreground update paused.
- Status: `PRESERVED_UNTESTED` pending source-level test of stored-location retry and device background behavior.
- Required check: fresh location, stored recent location, no stored location, and stale stored location; verify one-time prompt semantics.

### `89ed56d8` — reject stale GPS for arrival retries

- Stored-location retry is restricted by freshness so an old driver position cannot trigger a false arrival reminder.
- Status: `PRESERVED_UNTESTED` for actual age-boundary behavior and timezone parsing.
- Required check: location just inside/outside freshness threshold and a driver far from pickup with stale coordinates.

### `92225fcc` — direct drop-off completion action

- Drop-off completion now uses the direct completion transition across Ask, Activity, and the server response instead of routing through pickup-style controls; pickup PIN/cancel controls remain scoped to pickup.
- Status: `PRESERVED_AND_TESTED` in current handlers; `PRESERVED_UNTESTED` for multi-stop UI placement and completion push delivery.
- Required check: pickup start, drop-off arrival, complete drop-off, next destination promotion, and final trip completion.

### `04f8fae0` — readable departure time

- Expanded the ride time block so provider departure times remain readable beside route details.
- Status: `PRESERVED_UNTESTED` for narrow screens, Telugu, long labels, and dynamic font sizes.
- Required check: iPhone narrow width, Android narrow width, flexible-time search, fixed-time search, and long address labels.

### `b1417e65` — trip status, pickup ETA, and Chitthi updates

- Added pickup ETA display per rider, driver listing pickup schedules, corrected UTC timestamp parsing, restricted rider no-show action to eligible states, and made Chitthi wait for device registration before decrypting messages. Also changed iOS project/build metadata.
- Status: `PRESERVED_AND_TESTED` in current source wiring; `PRESERVED_UNTESTED` for native encrypted-chat first-open, APNs/FCM, and release-build metadata validation.
- Required check: driver with multiple accepted riders sees each rider’s ETA/order; rider sees local-time ETA; Chitthi first open succeeds without a second tap; verify the iOS release checklist and dSYM warning separately before archive/upload.

### `163291bf` — show all future accepted rides

- The Ask/community card changed from one future accepted ride to all future accepted rides, each opening the matching Activity item.
- Status: `PRESERVED_AND_TESTED` in current filtering/sorting; `PRESERVED_UNTESTED` for many rides, long routes, and scroll/layout limits.
- Required check: multiple future dates, same-day operational ride plus future rides, duplicate rows, and correct Activity target per card.

### `3a383208` — current ride offer in direct Chitthi

- Direct ride conversations can fall back to the member’s current active offer when the linked historical ride is resolved, keeping the Book ride panel available.
- Status: `PRESERVED_UNTESTED` for stale IDs, multiple active offers, and permission/ownership boundaries.
- Required check: active offer, resolved linked offer, no linked ID, multiple offers, full seats, and another user’s offer must not appear.

### `562f59fb` — resilient Chitthi ride-booking fallback

- A stale linked-ride lookup failure no longer hides a valid current offer; mobile build metadata also changed.
- Status: `PRESERVED_UNTESTED` for first-open network failure and release metadata consistency.
- Required check: linked lookup 404/timeout with current offer available, no offer, full offer, and both iOS/Android version/build values.

### `6d8d4196` — accepted trips remain actionable after pickup date

- Search expiry now blocks only pending requests; accepted trips remain actionable until completion, cancellation, or no-show, preventing late EN_ROUTE/ARRIVED actions from appearing expired.
- Status: `PRESERVED_AND_TESTED` in server transition guard; `PRESERVED_UNTESTED` for stale mobile Activity cache.
- Required check: accepted ride after midnight/pickup time, pending request after expiry, late driver status update, and terminal outcome.

### `df12fa23` — preserve typed carpool addresses

- Specific typed labels are kept visible/submitted while resolved coordinates remain separate; broad autocomplete results cannot silently replace a numbered street, airport, apartment, station, or colony address. Submit-time exact resolution is retried when needed.
- Status: `PRESERVED_AND_TESTED` in current form flow; `PRESERVED_UNTESTED` across provider responses and every Activity/map label consumer.
- Required check: `11554 Tyrolite Train`, numbered house, apartment, airport, station, colony, international route, selected suggestion, and unresolved coordinates; verify label remains typed while pin uses resolved coordinates.

### `d739ce51` — cancel stale pickup GPS lookup

- Editing origin increments the pickup revision, clears the in-flight lookup, and prevents a pending current-location result from overwriting newly typed/selected text.
- Status: `PRESERVED_UNTESTED` for rapid typing, selection, and permission-denial races.
- Required check: start current-location lookup, type/select a different origin, and verify the old lookup cannot replace the new label or coordinates.

### `6bb3fc10` — responsive ride suggestions

- Suggestions remain visible while the next request is pending, debounce drops to 300 ms, and valid results from configured providers are accepted instead of filtering one provider out.
- Status: `PRESERVED_UNTESTED` for slow provider responses, out-of-order responses, and “more places” pagination.
- Required check: slow search, rapid query changes, Geoapify/Google fallback, no-coordinate result, and exact typed address.

### `27e45a28` — freeze rider search map coordinates

- Rider search stores the submitted route coordinates separately so autocomplete changes during the result request cannot move the result map to stale/intermediate points.
- Status: `PRESERVED_UNTESTED` for search cancellation, repeated searches, and selected-offer override.
- Required check: search, edit fields while loading, search again, open a selected offer, and verify map pin/route coordinates match the submitted search.

### `00d88778` / `9ba2b2b8` — privacy-safe live map labels

- Driver map stops use Rider N pickup/drop-off labels rather than exposing private address text in navigation waypoints; live driver marker text distinguishes live location from last known location.
- Status: `PRESERVED_AND_TESTED` in current rendering conditions; `PRESERVED_UNTESTED` for native marker accessibility and external Maps label behavior.
- Required check: driver map with multiple stops, rider map with live/stale location, external route opening, and verify no private stop label leaks.

### `aeb00e05` — avoid duplicate active pickup waypoint

- The active map no longer passes the current operational stop both as destination and waypoint, preventing duplicate pickup pins/routes; future stops remain available through next-pickup navigation.
- Status: `PRESERVED_AND_TESTED` in current map props; `PRESERVED_UNTESTED` for native route rendering and external navigation.
- Required check: one pickup, multiple pickups, current stop promotion, driver/rider map, and route cache hit/miss.

### `f32a8e97` — short mobile bootstrap cache

- Bootstrap responses are cached briefly per user/city/area and return cache headers, reducing repeated startup SQL while keeping private data keyed by user.
- Status: `PRESERVED_UNTESTED` for mutation invalidation, account switching, and stale unread-count/housing data.
- Required check: guest, signed-in user, logout/login as another user, housing mutation followed by bootstrap, and cache hit/miss timing.

### `bae7a8fd` / `a1bcff7f` / `b7dbebe9` — background location guidance

- Foreground GPS continues without repeatedly blocking ride start when Always/background permission is unavailable; a Settings explanation is shown with a one-day cooldown.
- Status: `PRESERVED_UNTESTED` for iOS permission states, Android permission states, app restart persistence, and live GPS continuing after dismissing the prompt.
- Required check: foreground-only, Always granted, denied, restricted, locked phone, app switch, and repeated rides within/outside the cooldown.

### `ea6c7f9c` / `c87029d1` — community request deduplication and short cache

- Identical in-flight community reads are shared on mobile; server community responses are cached by viewer and query so private feeds do not cross users.
- Status: `PRESERVED_UNTESTED` for mutation invalidation, guest-token changes, pagination, and concurrent user/account transitions.
- Required check: simultaneous identical reads, different filters/pages, guest versus signed-in feed, post creation followed by refresh, and two accounts on one device.

### `c9fcd62e` / `222c6e16` — bootstrap, housing, and rental read deduplication/cache

- Mobile bootstrap/housing calls deduplicate in flight; rental bookings are briefly cached per user. This reduces duplicate startup and tab-read contention.
- Status: `PRESERVED_UNTESTED` for booking/post mutation invalidation, account switching, and stale state after booking/canceling.
- Required check: concurrent tabs, repeated Activity/Housing/Rental opens, mutation then immediate reopen, logout/login, and cache headers.

### `535f39af` — Chitthi read deduplication

- Chat community, device-key, envelope, and preview-envelope reads share identical in-flight requests, reducing first-open contention without deduplicating writes.
- Status: `PRESERVED_UNTESTED` for key rotation, failed request cleanup, concurrent conversation switches, and first-open decryption.
- Required check: rapid open/switch/reopen, duplicate key requests, message send during read, and encrypted thread hydration.

### `add576e8` — ride-place request deduplication

- Identical non-cancellable address searches share one request; cancellable typeahead searches stay independent so an aborted old query cannot cancel a newer one.
- Status: `PRESERVED_UNTESTED` for abort cleanup and same-query concurrent callers.
- Required check: repeated exact query, rapid typing, “more places,” provider failure, and retry after abort.

### `d3f3b28b` / `fa8b1c74` / `f418610a` — fast cancellable address search

- Debounce was reduced to 180 ms; each typeahead has an AbortController; request cancellation is passed to fetch, is not retried, and is not logged as a timeout. Previous suggestions remain visible until replacement results arrive.
- Status: `PRESERVED_UNTESTED` for out-of-order provider responses, Android abort semantics, and stale “more places” callbacks.
- Required check: rapid input, erase/retype, screen unmount, provider timeout, abort then retry, and exact suggestion display.

### `813b38c8` — nonblocking Activity read

- Removed synchronous no-show prompt reconciliation from the interactive Activity request because it scanned dispatches and sent pushes while holding the read path; the push worker remains responsible for prompts, while Activity still performs stale-dispatch expiry.
- Status: `CHANGED` relative to `6a14dc6a`; `PRESERVED_AND_TESTED` for the intended latency improvement, but `PRESERVED_UNTESTED` for worker availability and prompt freshness.
- Required check: Activity under database contention, worker stopped/delayed, deadline crossed, accepted ride visibility, and no-show prompt delivery. This is a deliberate tradeoff requiring monitoring.

### `f3bc4ae7` — five-minute arrival preparation notification

- Driver arrival-check notification changed from near-arrival to approximately five minutes before pickup/drop-off; it remains a one-shot reminder and never changes ride state automatically.
- Status: `PRESERVED_UNTESTED` for route ETA rounding, push delivery, and duplicate suppression.
- Required check: 10, 5, 1, and 0-minute ETA boundaries; pickup and drop-off; driver manually confirms arrival; no automatic arrival transition.

### `a0e71c20` / `6133adcc` — heading-up map readiness and timer cleanup

- Native map applies route heading after map readiness so `fitToCoordinates` cannot reset the driver view to north-up; delayed heading timers are cleared on replacement/unmount.
- Status: `PRESERVED_UNTESTED` for iOS/Android camera readiness, route changes, and unmount during the 80 ms delay.
- Required check: cold map, cached route, GPS route update, driver/rider mode, repeated map remount, and background/foreground transition.

### `d9ca9acc` / `1da8ee8c` — per-ride background-location guidance

- Background-location guidance changed from a global cooldown to one prompt per ride and was centralized for Community, Activity, and Housing. Foreground sharing continues after background failure.
- Status: `PRESERVED_UNTESTED` for storage cleanup, repeated ride IDs, settings deep link, and all permission states.
- Required check: same ride retry, new ride, completed ride then new ride, iOS Always/When-in-use, Android denied/granted notification permission.

### `6e805208` / `21937850` — Android notification permission and denial guidance

- Android runtime notification permission is requested for the foreground location service; denied permission produces one clear explanation while GPS sharing remains foreground-capable.
- Status: `PRESERVED_UNTESTED` for Android API levels, denied/permanently denied states, and native notification-channel behavior.
- Required check: Android 12/13+, first request, deny, deny permanently, settings recovery, active ride notification, and driver movement updates.

### `73af1936` — reduce mobile tab loading delays

- Community and Activity defer/parallelize secondary reads so the first tab shell is not blocked by housing/rental/chat work.
- Status: `PRESERVED_UNTESTED` for action-notice freshness and partial-read failures.
- Required check: cold launch, each tab first open, slow backend, failed secondary endpoint, accepted ride notice, housing post, rental booking, and Chitthi badge.

### `9f527e88` — local-first ride autocomplete

- Ride autocomplete checks FairFares-local results before remote/provider expansion, reducing latency while preserving provider fallback for missing places.
- Status: `PRESERVED_UNTESTED` for exact-address priority and remote fallback after a local near-match.
- Required check: known local city, unknown house address, international address, and provider failure.

### `c5a5a68d` / `9b7e2c99` — Activity tests and legacy references

- Tests and the Activity playbook now use summary/detail endpoints; stale test compatibility references to the removed full Activity endpoint were removed.
- Status: `PRESERVED_AND_TESTED` by source scan and updated tests; `PRESERVED_UNTESTED` for external scripts/old installed builds.
- Required check: source scan for legacy endpoint/caller names, summary/detail contract, and fresh install against current backend.

### `81562938` / `fe173d4d` — map single-flight and latency coverage

- Added tests proving concurrent identical route-geometry requests call the provider once and warm cache is faster than a cold provider miss.
- Status: `PRESERVED_AND_TESTED` by the focused tests; `PRESERVED_UNTESTED` for native map paint latency and provider outage behavior.
- Required check: concurrent driver/rider map opens, route cache miss/hit, provider timeout, and map rendering after cache recovery.

### `298a226c` — selected labels across Activity states

- Added a backend test proving selected typed origin/destination labels remain identical from current Activity through Past while coordinates remain stored separately.
- Status: `PRESERVED_AND_TESTED` by the focused test; `PRESERVED_UNTESTED` for every mobile card/map consumer.
- Required check: current, accepted, completed, cancelled, no-show, Past, route map, next-stop card, and search result.

### `bcae4b26` → `837804cb` — Activity summary/detail strategy

- `bcae4b26` first hydrated every summary row through parallel detail calls; `837804cb` immediately changed that to summary-only first load and detail-on-open to eliminate the N+1 burst.
- Current behavior: Activity opens quickly with summary data; a ride’s detail endpoint must be fetched when that ride is opened before relying on PIN/itinerary/rating fields.
- Status: `CHANGED` and intentionally superseded; `PRESERVED_AND_TESTED` for the current summary-first code path, `PRESERVED_UNTESTED` for every detail-opening trigger and partially failed detail reads.
- Required check: Activity first load with 20/50 rides, open current/accepted/past/no-show ride, PIN/route/rating/actions, rapid open/switch, detail timeout, and verify no full legacy endpoint is called.

### `1c5da2d7` / `7dbf9395` — Activity cache-path latency

- Activity cache reads were shortened and dispatch reconciliation was kept out of the interactive read path; Xcode project metadata changed in the same optimization commit.
- Status: `PRESERVED_AND_TESTED` in current server path; `PRESERVED_UNTESTED` for cache invalidation after every dispatch mutation and release-project consistency.
- Required check: cold/hot Activity, accepted/no-show/cancel mutation then reopen, worker delayed, and verify no stale card or stale build setting.

### `560eb130` — feed cache lifetime tuning

- Mobile feed cache lifetimes were adjusted to reduce repeated reads while retaining freshness boundaries.
- Status: `PRESERVED_UNTESTED` for exact TTLs, write invalidation, guest/private separation, and stale post visibility.
- Required check: feed cold/hot reads, post create/edit/delete, city change, account switch, and TTL expiry.

### `49268fde` — split Activity architecture and push refresh

- Introduced the summary/detail/active-state Activity architecture, targeted dispatch updates, push-driven refresh, release checklist, and documented the migration boundary.
- Status: `PRESERVED_AND_TESTED` in current endpoint/caller wiring; `PRESERVED_UNTESTED` for push delivery and native UI detail hydration.
- Required check: summary first load, detail-on-open, active-state refresh, push update, polling fallback, offline recovery, and all Activity action buttons.

### `2c8420b3` / `a2fd00de` — ride search performance and city scope

- Ride search/provider work was reduced and expanded-place search remains scoped to the pickup city while exact resolution can still resolve a specific typed address.
- Status: `PRESERVED_UNTESTED` for provider fallback, city ambiguity, international routes, and stale cache results.
- Required check: Colorado Springs, `11554 Tyrolite Train`, house/apartment/airport address, different-country origin/destination, and “more places.”

### `7b3144f3` — booking does not wait on route rendering

- Selected ride booking no longer blocks the booking mutation on route geometry/provider work; route rendering can complete independently.
- Status: `PRESERVED_UNTESTED` for booking confirmation under route-provider timeout and immediate Activity visibility.
- Required check: send request with cold route cache, provider timeout, duplicate tap, accepted response, and rider/driver Activity update.

### `c2066909` / `81562938` / `fe173d4d` — single-flight route geometry

- Route geometry cache now serializes identical in-flight provider calls; tests cover concurrent single-flight behavior and warm-cache latency.
- Status: `PRESERVED_AND_TESTED` by focused backend tests; `PRESERVED_UNTESTED` for native map rendering and cancellation while a provider call is pending.
- Required check: simultaneous Ask/Activity maps, cache miss/hit, different ride keys, provider failure, and retry.

### `56828620` / `b8350fe9` / `60a06b33` — route-following car rotation

- Native car markers rotate with route heading, using the nearest route segment rather than only origin/destination; heading-up mode is preserved.
- Status: `PRESERVED_AND_TESTED` in map source/tests; `PRESERVED_UNTESTED` for actual native marker animation, GPS jitter, and route reversal.
- Required check: straight route, turns, stale GPS, route update, driver/rider map, iOS and Android marker rotation.

### `25fe8489` — map overlay-safe framing

- Active route framing keeps endpoints clear of status/overlay UI while retaining tight route bounds.
- Status: `PRESERVED_UNTESTED` for small devices, safe-area insets, long routes, and map overlay expansion.
- Required check: iPhone small/large, Android small/large, pickup modal open, long route, and driver itinerary overlay.

### `042a0ea3` — preserve current-location route label

- Current-location origin text remains the route label while its coordinates remain the map/routing source.
- Status: `PRESERVED_UNTESTED` across search, Activity, Past, next-stop, and share payloads.
- Required check: current location selected, accepted ride, Past ride, driver next stop, map marker, and external navigation.

### `f93004e1` / `4effebf9` / `73f494a0` / `7b6c7500` / `b6488787` / `cf48e0e7` — Activity detail contract completion

- Completed detail response fields for live cards, migrated dispatch fields, updated contract tests, and restricted stale filtering to pending requests so accepted/current rides remain visible.
- Status: `PRESERVED_AND_TESTED` by current backend/tests; `PRESERVED_UNTESTED` for mobile consumers opening every detail state.
- Required check: pending, accepted same-day, future accepted, en-route, arrived, in-progress, completed, cancelled, no-show, and selected-label preservation.
