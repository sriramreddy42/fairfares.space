# FairFares Android location service

Select **Location → Background location updates → User-initiated location sharing**.

## Feature and impact

For an accepted carpool, the driver starts sharing from the pickup screen. FairFares uses the location foreground service to update the matched rider’s map and arrival estimate while the driver switches to navigation or locks the phone. An ongoing “FairFares ride location” notification indicates sharing. Sharing stops when the trip ends or is cancelled. If updates are interrupted or deferred, the rider may see a stale driver position and miss the pickup.

## Demonstration for Google Play

Use a test trip on Android with notifications enabled. Keep personal details and trip links out of the recording.

1. Show the driver’s accepted trip and tap Start to pickup.
2. If prompted, grant precise location while using the app. Show the active trip map.
3. Go home and pull down the notification shade to show the FairFares ride location notification.
4. Return to the app and show the end of the test trip and the notification clearing.

Use a video link the reviewer can open without signing in. Verify the recording against the build being submitted.
