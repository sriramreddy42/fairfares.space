import React, { useEffect, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import MapView, { Marker, PROVIDER_GOOGLE } from "react-native-maps";
import type { PeopleMapMember, PeopleMapProps, PeopleMapRegion } from "./PeopleMap";
import { UserAvatar } from "./UserAvatar";

export function PeopleMap({ members, focus, focusSelected, followFocus = true, onMemberPress, onAreaPress, onUserPanStart, onRegionChangeComplete }: PeopleMapProps) {
  const mapRef = useRef<MapView>(null);
  const programmaticRegionUntilRef = useRef(0);
  const [mapReady, setMapReady] = useState(false);
  const [mapLongitudeDelta, setMapLongitudeDelta] = useState(.36);
  const [companyLabelsHidden, setCompanyLabelsHidden] = useState(false);
  const [lastRegion, setLastRegion] = useState<PeopleMapRegion | null>(null);
  const points = useMemo(() => members.filter((member) => Number.isFinite(member.latitude) && Number.isFinite(member.longitude) && !(member.latitude === 0 && member.longitude === 0)), [members]);
  // Each person gets their own pin, but every pin is deliberately offset around
  // the city centre. This gives a useful visual spread without representing an
  // address, device position, or exact neighbourhood.
  const markers = useMemo(() => {
    const groups = new Map<string, PeopleMapMember[]>();
    points.forEach((member) => {
      // Nearby cities such as Denver, Aurora, and Parker must share a single
      // layout cluster. Otherwise each city independently places its first
      // pin close to the same metro centre and their labels collide. A stable
      // half-degree grid keeps metro placement deterministic without exposing
      // any precise member location.
      const metroLatitude = (Math.round(member.latitude * 2) / 2).toFixed(1);
      const metroLongitude = (Math.round(member.longitude * 2) / 2).toFixed(1);
      const cityKey = `${metroLatitude},${metroLongitude}`;
      groups.set(cityKey, [...(groups.get(cityKey) || []), member]);
    });
    return [...groups.entries()].flatMap(([cityKey, cityMembers]) => {
      // Work from one metro centre, not each member's incoming coordinate.
      // These positions are deliberately approximate: their only job is to
      // make city-level discovery readable without implying an address.
      const cityCenter = cityMembers.reduce((center, member) => ({
        latitude: center.latitude + member.latitude / cityMembers.length,
        longitude: center.longitude + member.longitude / cityMembers.length,
      }), { latitude: 0, longitude: 0 });
      const longitudeScale = Math.max(.55, Math.cos(cityCenter.latitude * Math.PI / 180));
      type Box = { left: number; right: number; top: number; bottom: number };
      const overlaps = (left: Box, right: Box) => left.left < right.right && left.right > right.left && left.top < right.bottom && left.bottom > right.top;
      const boxesFor = (x: number, y: number, companyOnLeft: boolean, hasCompany: boolean): Box[] => {
        // These are the actual visual reservations: avatar/status, the side
        // company pill, and the housing pill below. They are intentionally
        // more generous than the rendered views so labels never touch.
        const avatar = { left: x - .15, right: x + .15, top: y - .15, bottom: y + .15 };
        const housing = { left: x - .28, right: x + .28, top: y - .49, bottom: y - .25 };
        if (!hasCompany) return [avatar, housing];
        const company = companyOnLeft
          ? { left: x - .55, right: x - .17, top: y - .12, bottom: y + .12 }
          : { left: x + .17, right: x + .55, top: y - .12, bottom: y + .12 };
        return [avatar, housing, company];
      };
      const reserved: Box[] = [];
      const placed: Array<PeopleMapMember & { key: string; latitude: number; longitude: number; layoutRadius: number; companyOnLeft: boolean; showCompanyName: boolean }> = [];
      const ordered = [...cityMembers].sort((left, right) => Number(Boolean(right.isViewer)) - Number(Boolean(left.isViewer)) || left.id - right.id);
      const columns = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(ordered.length))));
      const candidates: Array<{ x: number; y: number }> = [];
      // A stable, staggered lattice gives each person an explicit label-sized
      // cell. It is expanded only when all existing cells are occupied.
      for (let row = -5; row <= 5; row += 1) {
        for (let column = -5; column <= 5; column += 1) {
          candidates.push({ x: column * .64 + (Math.abs(row) % 2 ? .08 : 0), y: row * .58 });
        }
      }
      candidates.sort((left, right) => left.x * left.x + left.y * left.y - (right.x * right.x + right.y * right.y) || left.y - right.y || left.x - right.x);
      ordered.forEach((member) => {
        const hasCompany = Boolean(String(member.companyName || "").trim());
        let selected: { x: number; y: number; companyOnLeft: boolean; boxes: Box[] } | null = null;
        for (const candidate of candidates) {
          // Put pills toward the outside first; try the opposite side only
          // when its full reserved rectangle is also clear.
          const preferredLeft = candidate.x <= 0;
          for (const companyOnLeft of [preferredLeft, !preferredLeft]) {
            const boxes = boxesFor(candidate.x, candidate.y, companyOnLeft, hasCompany);
            if (!boxes.some((box) => reserved.some((occupied) => overlaps(box, occupied)))) {
              selected = { ...candidate, companyOnLeft, boxes };
              break;
            }
          }
          if (selected) break;
        }
        // The lattice has ample capacity, but retain a deterministic safe
        // fallback rather than allowing a collision if a city grows unusually.
        const safe = selected || { x: placed.length * .72, y: Math.ceil(placed.length / columns) * .66, companyOnLeft: false, boxes: [] };
        reserved.push(...safe.boxes);
        const radius = Math.max(Math.abs(safe.x), Math.abs(safe.y)) + .58;
        placed.push({
          ...member,
          key: `${member.id}-${cityKey}`,
          latitude: cityCenter.latitude + safe.y,
          longitude: cityCenter.longitude + safe.x / longitudeScale,
          layoutRadius: radius,
          companyOnLeft: safe.companyOnLeft,
          showCompanyName: hasCompany,
        });
      });
      return placed;
    });
  }, [points]);
  const selectedRegionDelta = useMemo(() => {
    // Do not zoom a small group unnecessarily. As a city gets denser, widen
    // the visible city region only enough to keep the deliberately spread
    // pins and their company labels readable.
    const outerRadius = markers.reduce((largest, marker) => Math.max(largest, marker.layoutRadius || 0), 0);
    if (outerRadius <= .2) return .36;
    // Larger dense-city rings deliberately zoom out enough to preserve the
    // clearance above. This is city-level placement, never a live location.
    return Math.min(4.4, Math.max(.72, outerRadius * 2.15 + .48));
  }, [markers]);
  // An affiliation-only search has no chosen city. At that level, show one
  // marker per city with a member count; individual pins appear after a city
  // is selected. This keeps a nationwide/company result legible.
  const areaMarkers = useMemo(() => [...new Map(points.map((member) => [member.city.trim().toLocaleLowerCase(), member])).entries()].map(([key, representative]) => ({
    key,
    city: representative.city,
    latitude: representative.latitude,
    longitude: representative.longitude,
    count: points.filter((member) => member.city.trim().toLocaleLowerCase() === key).length,
  })), [points]);
  const isAreaOverview = !focusSelected;
  // Switch map instances only when changing between the city overview and
  // individual people. Keeping the same instance while new city pins arrive
  // prevents the map from bouncing back mid-pan.
  const mapContentKey = isAreaOverview ? "areas" : "people";

  useEffect(() => { setCompanyLabelsHidden(false); }, [mapContentKey]);

  useEffect(() => {
    if (!mapReady) return;
    const timer = setTimeout(() => {
      if (followFocus && focusSelected && focus && Number.isFinite(focus.latitude) && Number.isFinite(focus.longitude)) {
        programmaticRegionUntilRef.current = Date.now() + 900;
        mapRef.current?.animateToRegion({ ...focus, latitudeDelta: selectedRegionDelta, longitudeDelta: selectedRegionDelta }, 300);
        return;
      }
      // A user-driven pan may load another city and change the pin dataset.
      // Do not then fit or animate the map: their chosen viewport is retained
      // through the existing native map viewport.
      if (focusSelected && !followFocus) return;
      if (points.length) {
        if ((isAreaOverview ? areaMarkers : markers).length === 1) {
          const marker = (isAreaOverview ? areaMarkers : markers)[0];
          mapRef.current?.animateToRegion({ latitude: marker.latitude, longitude: marker.longitude, latitudeDelta: .36, longitudeDelta: .36 }, 300);
          return;
        }
        mapRef.current?.fitToCoordinates(points.map((member) => ({ latitude: member.latitude, longitude: member.longitude })), {
          edgePadding: { top: 70, right: 42, bottom: 74, left: 42 },
          animated: false,
        });
        return;
      }
      if (focus && Number.isFinite(focus.latitude) && Number.isFinite(focus.longitude)) {
        mapRef.current?.animateToRegion({ latitude: focus.latitude, longitude: focus.longitude, latitudeDelta: .34, longitudeDelta: .34 }, 250);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [areaMarkers, focus, focusSelected, followFocus, isAreaOverview, markers, points, mapReady, selectedRegionDelta]);

  const center = (focusSelected ? focus : null) || points[0] || focus || { latitude: 20, longitude: 0 };
  return <MapView
    key={mapContentKey}
    ref={mapRef}
    onMapReady={() => setMapReady(true)}
    provider={Platform.OS === "android" ? PROVIDER_GOOGLE : undefined}
    // Muted Standard keeps roads and parkland legible on iOS without competing
    // with member pins, housing labels, and the map controls.
    mapType={Platform.OS === "ios" ? "mutedStandard" : "standard"}
    userInterfaceStyle="light"
    style={StyleSheet.absoluteFillObject}
    initialRegion={lastRegion || { latitude: center.latitude, longitude: center.longitude, latitudeDelta: focus || points.length ? selectedRegionDelta : 100, longitudeDelta: focus || points.length ? selectedRegionDelta : 100 }}
    toolbarEnabled={false}
    showsCompass={false}
    scrollEnabled
    zoomEnabled
    rotateEnabled
    pitchEnabled
    zoomTapEnabled
    moveOnMarkerPress={false}
    onPanDrag={() => {
      // Cancel a queued focus animation the moment the user takes control,
      // rather than waiting for `onRegionChangeComplete` after the gesture.
      programmaticRegionUntilRef.current = 0;
      onUserPanStart?.();
    }}
    onRegionChangeComplete={(region) => {
      setLastRegion(region);
      setMapLongitudeDelta((current) => Math.abs(current - region.longitudeDelta) > .002 ? region.longitudeDelta : current);
      const isProgrammatic = Date.now() <= programmaticRegionUntilRef.current;
      if (!isProgrammatic) {
        setCompanyLabelsHidden(region.longitudeDelta > selectedRegionDelta * 1.16);
        onRegionChangeComplete?.(region);
      }
    }}
  >
    {isAreaOverview
      ? areaMarkers.map((area) => <PeopleMapAreaPin key={area.key} city={area.city} latitude={area.latitude} longitude={area.longitude} count={area.count} onPress={onAreaPress} />)
      : markers.map((member) => <PeopleMapPersonPin
        key={member.key}
        member={member}
        showCompanyLabels={!companyLabelsHidden}
        onPress={onMemberPress}
      />)}
  </MapView>;
}

function PeopleMapAreaPin({ city, latitude, longitude, count, onPress }: { city: string; latitude: number; longitude: number; count: number; onPress?: (city: string) => void }) {
  return <Marker coordinate={{ latitude, longitude }} onPress={() => onPress?.(city)} tracksViewChanges={false}>
    <View style={styles.areaPin}><Text style={styles.areaPinCount}>{count}</Text><Text style={styles.areaPinCity} numberOfLines={1}>{city.split(",")[0]}</Text></View>
  </Marker>;
}

function stableHash(value: string) {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619);
  return hash >>> 0;
}

function PeopleMapPersonPin({ member, showCompanyLabels = true, onPress }: { member: PeopleMapMember & { latitude: number; longitude: number; companyOnLeft?: boolean; showCompanyName?: boolean }; showCompanyLabels?: boolean; onPress?: (member: PeopleMapMember) => void }) {
  const isExternalContact = member.source === "EXTERNAL_CONTACT" || member.isExternalContact;
  const isContact = member.source === "CONTACT" || member.source === "SAVED_CONTACT" || isExternalContact;
  const hasCompanyMatch = Boolean(member.boosted);
  const demandScale = member.housingIntent === "NEED_PLACE" ? 1.2 : 1;
  // Emphasise the person, never the attached text. Scaling the whole marker
  // made a matched member's company pill much wider than its reserved space.
  const avatarScale = (hasCompanyMatch ? 1.16 : 1) * demandScale;
  const intentStyle = member.housingIntent === "HAVE_PLACE"
    ? { halo: styles.pinHaloHavePlace, marker: styles.markerHavePlace, status: styles.pinStatusHavePlace }
    : member.housingIntent === "NEED_ROOMMATE"
      ? { halo: styles.pinHaloNeedRoommate, marker: styles.markerNeedRoommate, status: styles.pinStatusNeedRoommate }
      : { halo: styles.pinHaloNeedPlace, marker: styles.markerNeedPlace, status: styles.pinStatusNeedPlace };
  const housingLabel = member.housingIntent === "HAVE_PLACE"
    ? "Room available"
    : member.housingIntent === "NEED_ROOMMATE"
      ? "Need roommate"
      : member.housingIntent === "NEED_PLACE" ? "Need place" : "";
  // The map is a spatial overview. Rent stays in the member/listing card
  // after a tap; repeating it beside every pin makes dense cities unreadable.
  const housingCallout = housingLabel;
  const rawCompanyName = String(member.companyName || "").trim();
  const companyName = rawCompanyName && showCompanyLabels && member.showCompanyName !== false ? (member.isViewer ? `You · ${rawCompanyName}` : rawCompanyName) : "";
  const companyOnLeft = member.companyOnLeft ?? (stableHash(`${member.id}:${companyName}`) % 2 === 0);

  return <Marker
    onPress={() => onPress?.(member)}
    coordinate={{ latitude: member.latitude, longitude: member.longitude }}
    anchor={{ x: .5, y: housingCallout ? .34 : .52 }}
    // Custom marker subviews are static. Tracking their React updates is the
    // iOS AIRMap crash path; imagery loads correctly on the next map remount.
    tracksViewChanges={false}
  >
    <View style={styles.pinWrap}>
      <View style={styles.pinMarkerStage}>
        <View style={[styles.pinHalo, intentStyle.halo, isContact && styles.pinHaloContact, isExternalContact && styles.pinHaloExternalContact, hasCompanyMatch && styles.pinHaloBoosted, member.isViewer && styles.pinHaloViewer, { transform: [{ scale: avatarScale }] }]} />
        <View style={styles.pinMarkerRow}>
          <View style={[styles.pinCompanySlot, styles.pinCompanySlotLeft]}>{companyName && companyOnLeft ? <View style={[styles.pinCompanySide, member.isViewer && styles.pinCompanySideViewer]}><Text style={[styles.pinCompanySideText, member.isViewer && styles.pinCompanySideTextViewer]} numberOfLines={1}>{companyName}</Text></View> : null}</View>
          <View style={[styles.marker, intentStyle.marker, isContact && styles.markerContact, isExternalContact && styles.markerExternalContact, hasCompanyMatch && styles.markerBoosted, member.isViewer && styles.markerViewer, { transform: [{ scale: avatarScale }] }]}>
            <UserAvatar
              photoUrl={member.photoUrl}
              style={styles.markerImage}
              imageStyle={styles.markerImage}
              fallback={<Text style={styles.markerInitial}>{member.name.slice(0, 1).toUpperCase()}</Text>}
            />
            <View style={[styles.pinStatus, intentStyle.status, isContact && styles.pinStatusContact, isExternalContact && styles.pinStatusExternalContact, hasCompanyMatch && styles.pinStatusBoosted, member.isViewer && styles.pinStatusViewer]}><Text style={styles.pinStatusText}>{member.isViewer ? "•" : isExternalContact ? "+" : isContact ? "✓" : "✦"}</Text></View>
          </View>
          <View style={[styles.pinCompanySlot, styles.pinCompanySlotRight]}>{companyName && !companyOnLeft ? <View style={[styles.pinCompanySide, member.isViewer && styles.pinCompanySideViewer]}><Text style={[styles.pinCompanySideText, member.isViewer && styles.pinCompanySideTextViewer]} numberOfLines={1}>{companyName}</Text></View> : null}</View>
        </View>
      </View>
      {housingCallout ? <View style={[styles.pinHousingCallout, member.housingIntent === "HAVE_PLACE" ? styles.pinHousingCalloutHavePlace : member.housingIntent === "NEED_ROOMMATE" ? styles.pinHousingCalloutNeedRoommate : styles.pinHousingCalloutNeedPlace]}><Text style={styles.pinHousingCalloutText} numberOfLines={1}>{housingCallout}</Text></View> : null}
    </View>
  </Marker>;
}

const styles = StyleSheet.create({
  areaPin: { minWidth: 58, paddingHorizontal: 9, paddingVertical: 7, alignItems: "center", borderRadius: 18, borderWidth: 2, borderColor: "#c78300", backgroundColor: "#fff8df", shadowColor: "#573a00", shadowOpacity: .25, shadowRadius: 6, shadowOffset: { width: 0, height: 3 }, elevation: 5 },
  areaPinCount: { color: "#9b6200", fontSize: 20, fontWeight: "900", lineHeight: 22 },
  areaPinCity: { maxWidth: 94, color: "#263e35", fontSize: 9, fontWeight: "900", marginTop: 1 },
  pinWrap: { width: 198, alignItems: "center", paddingVertical: 4 },
  pinMarkerStage: { position: "relative", width: "100%", height: 54, alignItems: "center" },
  pinMarkerRow: { width: "100%", height: 54, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  pinHalo: { position: "absolute", top: 0, width: 54, height: 54, borderRadius: 27, backgroundColor: "rgba(114, 137, 255, .18)", borderWidth: 1, borderColor: "rgba(94, 117, 231, .38)" },
  pinHaloContact: { backgroundColor: "rgba(32, 201, 149, .18)", borderColor: "rgba(13, 148, 105, .38)" },
  pinHaloExternalContact: { backgroundColor: "rgba(111, 136, 255, .12)", borderColor: "rgba(96, 121, 239, .36)" },
  pinHaloHavePlace: { backgroundColor: "rgba(32, 201, 149, .18)", borderColor: "rgba(13, 148, 105, .42)" },
  pinHaloNeedPlace: { backgroundColor: "rgba(114, 137, 255, .18)", borderColor: "rgba(94, 117, 231, .42)" },
  pinHaloNeedRoommate: { backgroundColor: "rgba(255, 168, 51, .20)", borderColor: "rgba(218, 126, 17, .44)" },
  pinHaloBoosted: { backgroundColor: "rgba(255, 190, 43, .24)", borderColor: "#e9a810" },
  pinHaloViewer: { backgroundColor: "rgba(19, 192, 135, .22)", borderColor: "#0da875", borderWidth: 2 },
  marker: { width: 45, height: 45, borderRadius: 23, padding: 3, borderWidth: 2.5, borderColor: "#7189ff", backgroundColor: "#ffffff", shadowColor: "#0a1f19", shadowOpacity: .28, shadowRadius: 7, shadowOffset: { width: 0, height: 4 }, elevation: 6 },
  markerContact: { borderColor: "#20c995" },
  markerExternalContact: { borderColor: "#7189ff", borderStyle: "dashed" },
  markerHavePlace: { borderColor: "#18ad7a" },
  markerNeedPlace: { borderColor: "#7189ff" },
  markerNeedRoommate: { borderColor: "#e18a13" },
  markerBoosted: { borderColor: "#e9a810", borderWidth: 3 },
  markerViewer: { borderColor: "#0da875", borderWidth: 3 },
  markerImage: { width: 33, height: 33, borderRadius: 17, backgroundColor: "#d8f7e8" },
  markerInitial: { flex: 1, color: "#087254", fontSize: 15, fontWeight: "900", textAlign: "center", textAlignVertical: "center" },
  pinStatus: { position: "absolute", right: -4, bottom: -3, minWidth: 18, paddingHorizontal: 4, height: 18, borderRadius: 9, alignItems: "center", justifyContent: "center", borderWidth: 1.5, borderColor: "#ffffff", backgroundColor: "#6f88ff" },
  pinStatusContact: { backgroundColor: "#12a876" },
  pinStatusExternalContact: { backgroundColor: "#6079ef" },
  pinStatusHavePlace: { backgroundColor: "#12a876" },
  pinStatusNeedPlace: { backgroundColor: "#6079ef" },
  pinStatusNeedRoommate: { backgroundColor: "#d87e0c" },
  pinStatusBoosted: { backgroundColor: "#dc9700" },
  pinStatusViewer: { backgroundColor: "#087d59" },
  pinStatusText: { color: "#ffffff", fontSize: 10, lineHeight: 12, fontWeight: "900" },
  pinCompanySlot: { width: 72, height: 54, justifyContent: "center" },
  pinCompanySlotLeft: { alignItems: "flex-end", paddingRight: 4 },
  pinCompanySlotRight: { alignItems: "flex-start", paddingLeft: 4 },
  // Every FairFares member with a saved company or school gets the same
  // readable affiliation pill. Only the viewer adds the “You ·” prefix.
  pinCompanySide: { maxWidth: 76, minHeight: 22, justifyContent: "center", borderRadius: 11, borderWidth: 1, borderColor: "rgba(255,255,255,.92)", paddingHorizontal: 8, backgroundColor: "#075e47", shadowColor: "#102a21", shadowOpacity: .24, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  pinCompanySideText: { color: "#ffffff", fontSize: 9, lineHeight: 11, fontWeight: "900", textAlign: "center" },
  // Keep the viewer's pin compact too. It remains identifiable by its green
  // ring/status badge, without forcing a larger footprint for every city pin.
  pinCompanySideViewer: { maxWidth: 84, minHeight: 22, paddingHorizontal: 8, borderRadius: 11, borderWidth: 1.5, borderColor: "#ffffff", shadowOpacity: .26, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  pinCompanySideTextViewer: { color: "#ffffff", fontSize: 9, lineHeight: 11, fontWeight: "900" },
  pinViewerCompanyTop: { position: "absolute", bottom: 49, maxWidth: 88, minHeight: 22, justifyContent: "center", borderRadius: 11, borderWidth: 1.5, borderColor: "#ffffff", paddingHorizontal: 8, backgroundColor: "#075e47", shadowColor: "#102a21", shadowOpacity: .26, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 4 },
  // Leave a clear vertical lane below the pin. The status badge occupies the
  // lower-right edge of the avatar, so a tight callout margin causes both
  // affordances to collide even when city pins are well spaced.
  pinHousingCallout: { maxWidth: 96, minHeight: 19, marginTop: 15, justifyContent: "center", borderRadius: 10, borderWidth: 1, paddingHorizontal: 7, shadowColor: "#102a21", shadowOpacity: .18, shadowRadius: 4, shadowOffset: { width: 0, height: 2 }, elevation: 3 },
  pinHousingCalloutHavePlace: { borderColor: "#18ad7a", backgroundColor: "rgba(239,255,247,.97)" },
  pinHousingCalloutNeedPlace: { borderColor: "#7189ff", backgroundColor: "rgba(246,248,255,.97)" },
  pinHousingCalloutNeedRoommate: { borderColor: "#e18a13", backgroundColor: "rgba(255,249,238,.97)" },
  pinHousingCalloutText: { color: "#173b31", fontSize: 8, lineHeight: 10, fontWeight: "900", textAlign: "center" },
});
