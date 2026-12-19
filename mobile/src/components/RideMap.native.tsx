import React, { useEffect, useRef } from "react";
import { Platform, StyleSheet } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";

export type RideMapPoint = {
  latitude: number;
  longitude: number;
};

export function EmbeddedRideMap({ origin, destination, originLabel = "Pickup", destinationLabel = "Destination", waypoints = [], tight = false, interactive = true }: { origin: RideMapPoint; destination: RideMapPoint; originLabel?: string; destinationLabel?: string; waypoints?: Array<RideMapPoint & { label?: string }>; tight?: boolean; interactive?: boolean }) {
  const mapRef = useRef<MapView>(null);
  const framedRef = useRef(false);
  const coordinates = [origin, ...waypoints, destination];

  // Fit once when the compact map first appears. Driver coordinates can update
  // every few seconds; refitting the camera for every update makes the native
  // map visibly flash/reload for the rider even though only the driver pin moved.
  const frameRoute = () => {
    if (framedRef.current) return;
    framedRef.current = true;
    mapRef.current?.fitToCoordinates(coordinates, {
    edgePadding: tight ? { top: 28, right: 28, bottom: 28, left: 28 } : { top: 84, right: 48, bottom: 72, left: 48 },
    animated: false
    });
  };

  useEffect(() => {
    const timer = setTimeout(frameRoute, 120);
    return () => clearTimeout(timer);
  // Intentionally mount-only: marker coordinates update in place without a
  // camera reset. The component is remounted for a different trip.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <MapView
      ref={mapRef}
      provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
      style={StyleSheet.absoluteFillObject}
      initialRegion={{
        latitude: (origin.latitude + destination.latitude) / 2,
        longitude: (origin.longitude + destination.longitude) / 2,
        latitudeDelta: Math.max(Math.abs(origin.latitude - destination.latitude) * 1.5, 0.08),
        longitudeDelta: Math.max(Math.abs(origin.longitude - destination.longitude) * 1.5, 0.08)
      }}
      onMapReady={frameRoute}
      showsUserLocation
      showsMyLocationButton={interactive}
      toolbarEnabled={false}
      scrollEnabled={interactive}
      zoomEnabled={interactive}
      rotateEnabled={interactive}
      pitchEnabled={interactive}
    >
      <Marker coordinate={origin} title={originLabel} pinColor="#14c98b" />
      {waypoints.map((waypoint, index) => <Marker key={`${waypoint.latitude}:${waypoint.longitude}:${index}`} coordinate={waypoint} title={waypoint.label || `Pickup ${index + 1}`} pinColor="#b184ff" />)}
      <Marker coordinate={destination} title={destinationLabel} pinColor="#4d7cff" />
      <Polyline coordinates={coordinates} strokeColor="#4d7cff" strokeWidth={5} lineDashPattern={[12, 8]} />
    </MapView>
  );
}
