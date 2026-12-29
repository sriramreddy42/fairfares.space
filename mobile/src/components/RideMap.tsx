import React from "react";

export type RideMapPoint = {
  latitude: number;
  longitude: number;
};

// TypeScript and non-native platforms resolve this fallback. Metro selects
// RideMap.native.tsx for iOS and Android production builds.
export function EmbeddedRideMap(_: { origin: RideMapPoint; destination: RideMapPoint; routeCoordinates?: RideMapPoint[]; originLabel?: string; destinationLabel?: string; originMarker?: "pin" | "driver" | "you"; destinationMarker?: "pin" | "driver" | "you"; originPhotoUrl?: string; destinationPhotoUrl?: string; waypoints?: Array<RideMapPoint & { label?: string }>; preview?: boolean; tight?: boolean; interactive?: boolean; headingUp?: boolean }) {
  return null;
}
