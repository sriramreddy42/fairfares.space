# Activity and Carpool Performance Playbook

This document records the Activity/car-pool changes made during the incremental performance work. It is intended for debugging, release review, and safe rollback when one part of the migration behaves unexpectedly.

## Why this work was needed

The original Activity path combined too much work in one request. A cache miss could load the user's rides, incoming rider requests, dispatch state, ratings, vehicle details, itinerary data, expiration rules, route metadata, and live-trip context together. Multiple users opening Activity at the same time could contend on SQLite and produce slow responses.

The observed symptoms were:

- Activity requests taking several seconds.
- Accepted same-day rider requests disappearing from the driver listing view.
- Full Activity reloads after a single accept/arrival/completion action.
- Map and live-location work being coupled too closely to Activity reads.

The target design is incremental: fast summary reads, targeted detail reads, local state updates, push refreshes, and the legacy endpoint retained as a fallback until every caller is migrated.

## Changes completed

### 1. Accepted-request visibility fix

The listing-focused UI previously filtered requests to pending states only. After acceptance, the backend correctly changed the request to `ACCEPTED`, but the UI removed it.

The listing workspace now preserves:

```text
PENDING, ACCEPTED, EN_ROUTE, ARRIVED, IN_PROGRESS
```

This keeps accepted riders, dispatch controls, and the accepted pickup-map action visible.

### 2. Activity timing diagnostics

`app.py` now records timing stages for Activity cache misses:

- `own_rows`
- `incoming_rows`
- `total`

Slow requests emit a `ride_activity_timing` event. These timings should be used before making further query or indexing changes.

### 3. Targeted dispatch card updates

After accept, decline, cancel, arrival, completion, or no-show actions, the client updates the affected Activity card from the mutation response instead of reloading the entire Activity feed.

The full Activity refresh remains available as a recovery path.

### 4. Activity pagination

The Activity API accepts:

```text
GET /api/mobile/rides/activity?limit=20&offset=0
```

The response includes `pagination.limit`, `offset`, `returned`, `hasMore`, and `nextOffset`.

The Housing Activity workspace loads the first 20 rows and can load older rows separately.

### 5. Summary Activity endpoint

Added:

```text
GET /api/mobile/rides/activity/summary?limit=20&offset=0
```

This returns lightweight rows containing IDs, role, status, route labels, dates, matched ride IDs, and timestamps. It does not intentionally load ratings, vehicle details, live location, or route calculations.

Housing Activity uses summary-first loading for the normal workspace.

### 6. Single-ride detail endpoint

Added:

```text
GET /api/mobile/rides/activity/detail?rideId=<id>
```

The endpoint requires authentication and permits only the rider or matched driver. It returns one ride's route, coordinates, dispatch state, participant identity fields, and matched ride information.

Messenger uses this targeted detail request when a ride ID is present.

### 7. Active-trip state endpoint

Added:

```text
GET /api/mobile/rides/active-state
```

It returns only active dispatches in `ACCEPTED`, `EN_ROUTE`, `ARRIVED`, or `IN_PROGRESS`, including route coordinates, driver coordinates, timestamps, and pickup ETA.

The endpoint is ready for future Dashboard and Community migration. Those screens still use the legacy full Activity response because they require additional fields.

### 8. Foreground push refresh

Foreground notification handling now reacts to:

```text
CARPOOL_STATUS
CARPOOL_ETA
CARPOOL_DRIVER_ARRIVAL_CHECK
CARPOOL_INSTANT_BOOKING
```

The push triggers a refresh path. The API remains the source of truth, and polling remains the recovery mechanism for missed pushes.

### 9. Background location cleanup

The background driver-location worker no longer fetches the entire Activity feed merely to refresh an unused cache entry. It uses the targeted driver-location endpoint instead.

## What is intentionally not finished

Current implementation status:

| Area | Status | Notes |
| --- | --- | --- |
| Summary-first/AJAX-style Activity loading | Complete | Summary, pagination, and targeted detail requests are in use. |
| Targeted card mutation updates | Complete | Accept, decline, arrival, completion, cancellation, and no-show update local state. |
| Same-day accepted-request visibility | Complete | Accepted riders remain visible with dispatch and map actions. |
| Push-driven ride status updates | Partial | Foreground push refresh is wired; fully push-driven synchronization is still pending. |
| Map/ETA separation | Partial | Active-state and driver-location reads are separate, but some legacy flows still carry extra fields. |
| Legacy full Activity endpoint removal | Pending | Existing Dashboard, Community, Store Review, and fallback callers still depend on it. |

The complete backend test suite currently passes: **735 tests, 0 failures, 0 errors**.
The 100-, 500-, and 1000-user live-ride stress tests also pass functionally.

The legacy `/api/mobile/rides/activity` endpoint remains because these callers still depend on its full `RidePost` payload:

- Dashboard
- Community active-trip flows
- Store-review eligibility checks
- Some recovery and fallback paths

Do not remove the legacy endpoint until these callers have dedicated contracts and regression coverage.

Full map/ETA separation is partially complete. Summary reads avoid map/ETA work and live driver location is separate, but some full-detail and legacy flows still carry more data than necessary.

## Validation completed

- Python syntax validation passed.
- `git diff --check` passed.
- Mobile TypeScript checks passed during the implemented blocks.
- Focused ride tests passed.
- 100-user live-ride stress test passed with zero failures.
- 500-user live-ride stress test passed with zero failures.
- 1000-user live-ride stress test passed with zero failures.

Stress results:

| Tier | Phase p95 values | Failures |
| --- | --- | ---: |
| 100 users | 0.549s, 0.875s, 0.691s, 0.452s, 0.213s | 0 |
| 500 users | 0.515s, 1.628s, 1.025s, 1.010s, 0.573s | 0 |
| 1000 users | 1.051s, 2.127s, 2.180s, 2.002s, 0.902s | 0 |

The 500- and 1000-user runs passed functionally, but latency rises under
concurrency. The 1000-user middle phases exceed a one-second p95 target and
should be treated as an optimization signal, not as evidence that the system
has unlimited capacity.

## Failure symptoms and fixes

### Accepted request disappears

Check:

1. `/api/mobile/rides/activity` contains the row.
2. `activityRole` is `DRIVER_NOTIFICATION`.
3. `dispatchStatus` is `ACCEPTED`, `EN_ROUTE`, `ARRIVED`, or `IN_PROGRESS`.
4. The listing's `matchedRideId` matches the focused listing ID.

If the API contains the row but the screen does not, inspect the listing-focused status filter in `HousingScreen.tsx`.

### Activity is slow

Search logs for:

```text
ride_activity_timing
```

Compare `own_rows`, `incoming_rows`, and `total`.

- Slow `own_rows`: inspect user ride indexes and row count.
- Slow `incoming_rows`: inspect dispatch indexes and incoming request count.
- Both fast but `total` slow: inspect payload construction, ratings, routing, or itinerary work.

Do not reintroduce reconciliation into the interactive Activity read. Reconciliation belongs to the worker.

### New status does not appear immediately

Check:

1. The dispatch mutation returned HTTP 200.
2. The client applied the returned ride to local state.
3. The status push payload has one of the supported carpool types.
4. Cache invalidation ran after the mutation.

Use a forced Activity read as a recovery action. Do not make every screen permanently use forced reads.

### Map or ETA is missing

Check the ride state:

- `ACCEPTED`: pickup navigation should be available, but live driver GPS may not exist yet.
- `EN_ROUTE`: driver location and ETA can be requested.
- `ARRIVED`: pickup PIN/arrival controls should be available.
- `IN_PROGRESS`: drop-off route/state should be used.

Check that latitude/longitude values are valid and that the user is an authorized participant.

### Push is missed

The API remains authoritative. Refresh the affected ride detail or active-state endpoint. Polling should recover the state when the app returns to the foreground.

## Safe rollback boundaries

The changes can be rolled back in this order:

1. Stop using summary-first loading in Housing; keep the summary endpoint deployed.
2. Stop using single-ride detail in Messenger; restore the full Activity read.
3. Disable foreground push refresh; retain polling.
4. Keep targeted local dispatch updates; they are independent and reduce load.
5. Do not remove pagination or the new endpoints unless a compatibility issue is confirmed.

Avoid reverting the accepted-request status filter; that was the original visibility bug.

## Next work when resumed

1. Add a Dashboard-specific summary contract.
2. Add a Community active-trip contract covering PIN, stop sequencing, and no-show state.
3. Add a completed-history contract for Store Review.
4. Migrate those callers one at a time.
5. Run focused tests and 100/250/500-user stress tiers after each migration.
6. Remove the legacy Activity endpoint only after `rg "getRideActivity" mobile/src` shows no detail-dependent callers.
