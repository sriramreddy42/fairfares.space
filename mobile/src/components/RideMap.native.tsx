import React, { useEffect, useRef } from "react";
import { Image, Platform, StyleSheet, Text, View } from "react-native";
import MapView, { Marker, Polyline, PROVIDER_GOOGLE } from "react-native-maps";

export type RideMapPoint = {
  latitude: number;
  longitude: number;
};

type RideMapMarkerKind = "pin" | "driver" | "you";

const LIGHT_RIDE_MAP_STYLE = [
  { elementType: "geometry", stylers: [{ color: "#f7f7f5" }] },
  { elementType: "labels.text.fill", stylers: [{ color: "#555555" }] },
  { elementType: "labels.text.stroke", stylers: [{ color: "#ffffff" }] },
  { featureType: "road", elementType: "geometry", stylers: [{ color: "#ffffff" }] },
  { featureType: "road.arterial", elementType: "geometry", stylers: [{ color: "#e3e3e0" }] },
  { featureType: "road.highway", elementType: "geometry", stylers: [{ color: "#d3d3d0" }] },
  { featureType: "water", elementType: "geometry", stylers: [{ color: "#dcecf5" }] },
];

export function EmbeddedRideMap({ origin, destination, routeCoordinates, originLabel = "Pickup", destinationLabel = "Destination", originMarker = "pin", destinationMarker = "pin", waypoints = [], preview = false, tight = false, interactive = true }: { origin: RideMapPoint; destination: RideMapPoint; routeCoordinates?: RideMapPoint[]; originLabel?: string; destinationLabel?: string; originMarker?: RideMapMarkerKind; destinationMarker?: RideMapMarkerKind; waypoints?: Array<RideMapPoint & { label?: string }>; preview?: boolean; tight?: boolean; interactive?: boolean }) {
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
      customMapStyle={LIGHT_RIDE_MAP_STYLE}
      style={StyleSheet.absoluteFillObject}
      initialRegion={{
        latitude: (origin.latitude + destination.latitude) / 2,
        longitude: (origin.longitude + destination.longitude) / 2,
        latitudeDelta: Math.max(Math.abs(origin.latitude - destination.latitude) * 1.5, 0.08),
        longitudeDelta: Math.max(Math.abs(origin.longitude - destination.longitude) * 1.5, 0.08)
      }}
      onMapReady={frameRoute}
      showsUserLocation={false}
      showsMyLocationButton={false}
      toolbarEnabled={false}
      scrollEnabled={interactive}
      zoomEnabled={interactive}
      rotateEnabled={interactive}
      pitchEnabled={interactive}
    >
      {!singleStop && <RideMarker coordinate={origin} title={originLabel} kind={originMarker} color="#14c98b" />}
      {waypoints.map((waypoint, index) => <Marker key={`${waypoint.latitude}:${waypoint.longitude}:${index}`} coordinate={waypoint} title={waypoint.label || `Pickup ${index + 1}`} pinColor="#b184ff" />)}
      <RideMarker coordinate={destination} title={destinationLabel} kind={destinationMarker} color="#4d7cff" />
      {!singleStop && <Polyline coordinates={routeCoordinates?.length ? routeCoordinates : [origin, ...waypoints, destination]} strokeColor="#171717" strokeWidth={5} lineDashPattern={routeCoordinates?.length ? undefined : [12, 8]} />}
    </MapView>
  );
}

function RideMarker({ coordinate, title, kind, color }: { coordinate: RideMapPoint; title: string; kind: RideMapMarkerKind; color: string }) {
  if (kind === "pin") return <Marker coordinate={coordinate} title={title} pinColor={color} />;
  if (kind === "driver") {
    return (
      <Marker coordinate={coordinate} title={title} anchor={{ x: 0.5, y: 0.5 }}>
        <Image source={require("../../assets/fairfares-driver-car.png")} style={styles.driverCarIcon} resizeMode="contain" />
      </Marker>
    );
  }
  return (
    <Marker coordinate={coordinate} title={title}>
      <View style={[styles.roleMarker, { backgroundColor: "#ffffff", borderColor: "#111111" }]}>
        <Text style={[styles.roleMarkerGlyph, { color: "#111111" }]}>●</Text>
      </View>
    </Marker>
  );
}

const styles = StyleSheet.create({
  roleMarker: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#ffffff", shadowColor: "#001b12", shadowOpacity: 0.3, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 5 },
  roleMarkerGlyph: { fontSize: 21, textAlign: "center" },
  driverCarIcon: { width: 34, height: 34 },
});
