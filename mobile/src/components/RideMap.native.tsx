import React, { useEffect, useRef } from "react";
import { Platform, StyleSheet } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";

export type RideMapPoint = {
  latitude: number;
  longitude: number;
};

export function EmbeddedRideMap({ origin, destination, originLabel = "Pickup", destinationLabel = "Destination", waypoints = [], preview = false, tight = false, interactive = true }: { origin: RideMapPoint; destination: RideMapPoint; originLabel?: string; destinationLabel?: string; waypoints?: Array<RideMapPoint & { label?: string }>; preview?: boolean; tight?: boolean; interactive?: boolean }) {
  const mapRef = useRef<MapView>(null);
  const framedRef = useRef<"preview" | "route" | null>(null);
  const singleStop = !waypoints.length && origin.latitude === destination.latitude && origin.longitude === destination.longitude;

  // Frame the saved route immediately and allow one adjustment for the
  // first driver fix. Subsequent GPS polls must not reset the camera.
  const frameRoute = () => {
    if (singleStop || !mapRef.current || framedRef.current === "route" || (preview && framedRef.current)) return;
    framedRef.current = preview ? "preview" : "route";
    mapRef.current.fitToCoordinates([origin, ...waypoints, destination], {
      edgePadding: tight ? { top: 28, right: 28, bottom: 28, left: 28 } : { top: 84, right: 48, bottom: 72, left: 48 },
      animated: false
    });
  };

  useEffect(() => {
    const timer = setTimeout(frameRoute, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, singleStop]);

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
      {!singleStop && <Marker coordinate={origin} title={originLabel} pinColor="#14c98b" />}
      {waypoints.map((waypoint, index) => <Marker key={`${waypoint.latitude}:${waypoint.longitude}:${index}`} coordinate={waypoint} title={waypoint.label || `Pickup ${index + 1}`} pinColor="#b184ff" />)}
      <Marker coordinate={destination} title={destinationLabel} pinColor="#4d7cff" />
      {!singleStop && <Polyline coordinates={[origin, ...waypoints, destination]} strokeColor="#4d7cff" strokeWidth={5} lineDashPattern={[12, 8]} />}
    </MapView>
  );
}
