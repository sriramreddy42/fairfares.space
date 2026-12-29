import React from "react";

export type RideMapPoint = {
  latitude: number;
  longitude: number;
};

export function EmbeddedRideMap(_: { origin: RideMapPoint; destination: RideMapPoint; routeCoordinates?: RideMapPoint[]; originLabel?: string; destinationLabel?: string; originMarker?: "pin" | "driver" | "you"; destinationMarker?: "pin" | "driver" | "you"; originPhotoUrl?: string; destinationPhotoUrl?: string; preview?: boolean; tight?: boolean; interactive?: boolean; headingUp?: boolean }) {
  return null;
}
