# Carpool map: current behavior and phased test plan

## Scope

This document records the current implementation before changing the active-trip map. It covers the rider and driver map in `mobile/src/screens/CommunityScreen.tsx` and the native map renderer in `mobile/src/components/RideMap.native.tsx`.

## Current behavior found in code

### Trip phases

The app reads `dispatchPhase` and distinguishes:

- `PICKUP`: the rider has not been picked up.
- `ONBOARD`: the rider is in the vehicle.
- `DROPOFF`: the rider is being taken to the destination.

`ONBOARD` and `DROPOFF` are currently treated as the destination phase.

### Rider map

The rider route helper chooses the driver’s current location when available. Before pickup it targets the rider pickup; after pickup it targets the rider destination.

However, `CommunityScreen` can set `showPlannedRoute` and fall back to the full planned origin-to-destination route. That is the primary scope bug: a rider can see the driver’s whole trip instead of only the operational leg relevant to that rider.

### Driver map

The driver receives a server-ordered remaining-stop list. Completed pickup/drop-off stops are filtered out. Remaining pickup and drop-off markers are sent as waypoints, so the driver view is intentionally multi-stop.

### Route drawing

`RideMap.native.tsx` currently draws a `Polyline` through the supplied endpoints and waypoints. It is a straight point-to-point line, not road geometry.

### Markers and privacy

The native renderer currently uses generic map markers. It does not yet distinguish the driver car from the rider’s “You” marker. Rider-specific map data must not expose other riders’ private pickup or destination points.

## Target behavior

| Viewer | Phase | Visible route | Visible stops |
| --- | --- | --- | --- |
| Rider | Before pickup | Driver location → this rider’s pickup | This rider’s pickup only |
| Rider | Onboard/drop-off | Driver location → this rider’s destination | This rider’s destination only |
| Driver | Active trip | Driver location → next operational stop | Remaining ordered stops |
| Any viewer | Search/preview | No live routing request | Endpoint preview only |

The full trip overview may be offered as an explicit driver action, but it must not be the default rider map.

## Phased implementation and tests

### Phase 1: route scope

Tests:

- Rider in `PICKUP` targets their own pickup.
- Rider in `ONBOARD` targets their own destination.
- Rider never receives another rider’s stop list.
- Driver receives remaining stops in server order.
- Completed stops are absent from the driver route.
- A rider map never falls back to the full planned route while the trip is active.

### Phase 2: markers

Tests:

- Driver location renders as a car marker.
- Rider’s own pickup/destination renders as a “You” marker.
- Other riders’ private points are not rendered on the rider map.
- Marker labels change correctly between pickup and destination phases.

### Phase 3: road geometry

Tests:

- A route response contains road-following geometry when the provider is available.
- Provider failure falls back to the endpoint line without blocking the trip screen.
- Geometry is requested only for the active operational leg.
- Search and inactive screens do not request routing geometry.

### Phase 4: scoped caching

Cache identity must include ride, viewer, role, phase, target stop, and a coarse driver-location cell.

Tests:

- One rider cannot receive another rider’s cached route.
- Pickup and destination phases never share a cache entry.
- A stop transition invalidates the old route.
- A meaningful driver movement refreshes the route.
- A completed/cancelled trip cannot reuse an active route.

### Phase 5: release validation

- Run focused unit tests.
- Run the carpool matching and trip-push suites.
- Test two riders with different pickups and destinations.
- Test pickup, onboard, drop-off, cancellation, and driver no-show transitions.
- Verify the map visually on iOS and Android.
- Report any unresolved release warnings separately from upload status.

