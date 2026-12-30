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

export function EmbeddedRideMap({ origin, destination, routeCoordinates, originLabel = "Pickup", destinationLabel = "Destination", originMarker = "pin", destinationMarker = "pin", originPhotoUrl, destinationPhotoUrl, waypoints = [], preview = false, tight = false, interactive = true, headingUp = false }: { origin: RideMapPoint; destination: RideMapPoint; routeCoordinates?: RideMapPoint[]; originLabel?: string; destinationLabel?: string; originMarker?: RideMapMarkerKind; destinationMarker?: RideMapMarkerKind; originPhotoUrl?: string; destinationPhotoUrl?: string; waypoints?: Array<RideMapPoint & { label?: string }>; preview?: boolean; tight?: boolean; interactive?: boolean; headingUp?: boolean }) {
  const mapRef = useRef<MapView>(null);
  const framedRef = useRef<"preview" | "route" | null>(null);
  const headingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const singleStop = !waypoints.length && origin.latitude === destination.latitude && origin.longitude === destination.longitude;
  // A driver who has arrived shares the pickup coordinate with the rider.
  // Keep both role markers visible instead of hiding the car as a duplicate.
  const hideOriginMarker = singleStop && originMarker === destinationMarker;

  // Frame the saved route immediately and allow one adjustment for the
  // first driver fix. Subsequent GPS polls must not reset the camera.
  const frameRoute = () => {
    if (singleStop || !mapRef.current || framedRef.current === "route" || (preview && framedRef.current)) return;
    framedRef.current = preview ? "preview" : "route";
    mapRef.current.fitToCoordinates([origin, ...(routeCoordinates || []), ...waypoints, destination], {
      // The active-trip header and bottom stop metadata sit over the map.
      // Reserve space for both so endpoint markers are not hidden underneath.
      // The compact active-trip map has a status banner at the top and route
      // metadata at the bottom. Keep both endpoint markers outside those
      // overlays instead of allowing the camera to bury a pin underneath.
      edgePadding: tight ? { top: 104, right: 28, bottom: 112, left: 28 } : { top: 112, right: 48, bottom: 104, left: 48 },
      animated: false
    });
  };

  useEffect(() => {
    if (!preview) framedRef.current = null;
    const timer = setTimeout(frameRoute, 120);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview, singleStop, routeCoordinates?.length]);

  useEffect(() => {
    if (!headingUp || !mapRef.current || !routeCoordinates?.length) return;
    mapRef.current.animateCamera({
      center: origin,
      heading: routeHeading(routeCoordinates, origin, destination),
    }, { duration: 350 });
  }, [headingUp, origin.latitude, origin.longitude, destination.latitude, destination.longitude, routeCoordinates]);

  useEffect(() => () => {
    if (headingTimerRef.current) clearTimeout(headingTimerRef.current);
  }, []);

  const handleMapReady = () => {
    frameRoute();
    if (headingUp && routeCoordinates?.length) {
      // fitToCoordinates can restore a north-up camera. Apply the navigation
      // heading after the map is ready so the driver view stays heading-up.
      if (headingTimerRef.current) clearTimeout(headingTimerRef.current);
      headingTimerRef.current = setTimeout(() => {
        mapRef.current?.animateCamera({
          center: origin,
          heading: routeHeading(routeCoordinates, origin, destination),
        }, { duration: 350 });
      }, 80);
    }
  };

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
      onMapReady={handleMapReady}
      showsUserLocation={false}
      showsMyLocationButton={false}
      toolbarEnabled={false}
      scrollEnabled={interactive}
      zoomEnabled={interactive}
      rotateEnabled={interactive || headingUp}
      pitchEnabled={interactive}
    >
      {!hideOriginMarker && <RideMarker coordinate={origin} title={originLabel} kind={originMarker} color="#14c98b" heading={routeHeading(routeCoordinates, origin, destination)} photoUrl={originPhotoUrl} />}
      {waypoints.map((waypoint, index) => <Marker key={`${waypoint.latitude}:${waypoint.longitude}:${index}`} coordinate={waypoint} title={waypoint.label || `Pickup ${index + 1}`} pinColor="#b184ff" />)}
      <RideMarker coordinate={destination} title={destinationLabel} kind={destinationMarker} color="#4d7cff" photoUrl={destinationPhotoUrl} />
      {!singleStop && <Polyline coordinates={routeCoordinates?.length ? routeCoordinates : [origin, ...waypoints, destination]} strokeColor="#171717" strokeWidth={5} lineDashPattern={routeCoordinates?.length ? undefined : [12, 8]} />}
    </MapView>
  );
}

function RideMarker({ coordinate, title, kind, color, heading, photoUrl }: { coordinate: RideMapPoint; title: string; kind: RideMapMarkerKind; color: string; heading?: number; photoUrl?: string }) {
  if (kind === "pin") return <Marker coordinate={coordinate} title={title} pinColor={color} zIndex={1} />;
  if (kind === "driver") {
    return (
      <Marker coordinate={coordinate} title={title} zIndex={10} anchor={{ x: 0.5, y: 0.5 }} rotation={heading || 0} flat>
        <Image source={require("../../assets/fairfares-driver-car.png")} style={styles.driverCarIcon} resizeMode="contain" />
      </Marker>
    );
  }
  return (
    <Marker coordinate={coordinate} title={title} zIndex={5}>
      <View style={[styles.roleMarker, { backgroundColor: "#ffffff", borderColor: "#111111" }]}>
        {photoUrl ? <Image source={{ uri: photoUrl }} style={styles.roleMarkerPhoto} /> : <Text style={[styles.roleMarkerGlyph, { color: "#111111" }]}>●</Text>}
      </View>
    </Marker>
  );
}

function routeHeading(route: RideMapPoint[] | undefined, origin: RideMapPoint, destination: RideMapPoint): number {
  let next = destination;
  if (route && route.length > 1) {
    let nearestIndex = 0;
    let nearestDistance = Number.POSITIVE_INFINITY;
    route.forEach((point, index) => {
      const distance = (point.latitude - origin.latitude) ** 2 + (point.longitude - origin.longitude) ** 2;
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearestIndex = index;
      }
    });
    next = route[Math.min(nearestIndex + 1, route.length - 1)];
    if (next.latitude === origin.latitude && next.longitude === origin.longitude && nearestIndex > 0) next = route[nearestIndex - 1];
  }
  const lat1 = origin.latitude * Math.PI / 180;
  const lat2 = next.latitude * Math.PI / 180;
  const deltaLng = (next.longitude - origin.longitude) * Math.PI / 180;
  const y = Math.sin(deltaLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

const styles = StyleSheet.create({
  roleMarker: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", borderWidth: 2, borderColor: "#ffffff", shadowColor: "#001b12", shadowOpacity: 0.3, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 5 },
  roleMarkerGlyph: { fontSize: 21, textAlign: "center" },
  roleMarkerPhoto: { width: 34, height: 34, borderRadius: 17 },
  driverCarIcon: { width: 34, height: 34 },
});
