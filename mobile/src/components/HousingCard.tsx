import React, { useState } from "react";
import { BlurView } from "expo-blur";
import { ActivityIndicator, Image, Platform, StyleSheet, Text, TextInput, TouchableOpacity, useColorScheme, View } from "react-native";
import { absoluteAssetUrl } from "../api/client";
import { appAssets } from "../assets";
import { isLightAppearance, theme } from "../theme";
import { HousingPost } from "../types";
import { shareHousingListing } from "../utils/listingShare";
import { housingMessageRecipientLabel, suggestedHousingMessage } from "../utils/housingMessage";

type Props = {
  post: HousingPost;
  onMessage: (post: HousingPost) => void;
  onOpen?: (post: HousingPost) => void;
  distanceLabel?: string;
  width?: number;
  height?: number;
  compact?: boolean;
  messageSent?: boolean;
  onSendMessage?: (post: HousingPost, message: string) => Promise<void>;
  onSeeConversation?: (post: HousingPost) => void;
  ownListing?: boolean;
};

export function HousingCard({ post, onMessage, onOpen, distanceLabel, width, height, compact = false, messageSent = false, onSendMessage, onSeeConversation, ownListing = false }: Props) {
  const isLight = isLightAppearance(useColorScheme());
  const isAskCommunityOffer = post.sourceKind === "ASK_COMMUNITY";
  const [draft, setDraft] = useState(() => suggestedHousingMessage(post));
  const [sending, setSending] = useState(false);
  const postImages = post.images?.length ? post.images : post.imageUrl ? [post.imageUrl] : [];
  const imageUrl = absoluteAssetUrl(postImages[0] || "");
  const fallbackTitle = post.roommateIntent
    ? "Need roommate"
    : post.mode === "NEED_PLACE"
      ? "Need a place"
      : "Place photos";
  const fallbackCopy = post.roommateIntent
    ? "Photos optional"
    : post.mode === "NEED_PLACE"
      ? "Details first"
      : "Coming soon";
  return (
    <View style={[styles.cardShell, isLight && styles.cardShellLight, width ? { width, marginRight: 0 } : null, height ? { height } : null]}>
    <TouchableOpacity style={[styles.card, isLight && styles.cardLight]} activeOpacity={0.9} onPress={() => onOpen?.(post)}>
      <View style={[styles.imageWrap, compact && styles.imageWrapCompact]}>
        {imageUrl ? (
          <Image source={{ uri: imageUrl }} style={styles.image} />
        ) : (
          <View style={styles.fallback}>
            <Text style={[styles.fallbackIcon, compact && styles.fallbackIconCompact]}>{post.roommateIntent ? "👥" : post.mode === "NEED_PLACE" ? "🏠" : "🛏️"}</Text>
            <Text style={[styles.fallbackTitle, compact && styles.fallbackTitleCompact]}>{fallbackTitle}</Text>
            <Text style={[styles.fallbackCopy, compact && styles.fallbackCopyCompact]}>{fallbackCopy}</Text>
          </View>
        )}
        <Text style={[styles.badge, compact && styles.badgeCompact]}>{post.modeLabel}</Text>
        {postImages.length > 1 ? <Text style={styles.imageCount}>1/{Math.min(postImages.length, 4)}</Text> : null}
      </View>
      <View style={[styles.body, compact && styles.bodyCompact]}>
        <Text numberOfLines={2} style={[styles.title, compact && styles.titleCompact]}>
          {post.title}
        </Text>
        <Text numberOfLines={2} style={[styles.meta, compact && styles.metaCompact]}>{post.addressLabel || post.location}</Text>
        <View style={styles.pillRow}>
          <Text numberOfLines={1} style={[styles.infoPill, compact && styles.infoPillCompact]}>{post.categoryLabel}</Text>
          <Text numberOfLines={1} style={[styles.infoPill, compact && styles.infoPillCompact]}>{post.genderPreference || "Open"}</Text>
        </View>
        <Text numberOfLines={1} style={[styles.meta, compact && styles.metaCompact]}>{post.bathroomType || "Bath open"} · {post.leaseTerm || "Flexible"}</Text>
        <Text numberOfLines={1} style={[styles.meta, compact && styles.metaCompact]}>{post.moveIn || "Date open"}</Text>
        {post.posterName ? (
          <View style={styles.posterRow}>
            <Text style={styles.poster} numberOfLines={1}>Posted by {post.posterName}</Text>
            {post.ratingSummary?.count ? <Text style={styles.ratingBadge}>⭐ {post.ratingSummary.label}</Text> : null}
          </View>
        ) : null}
        <View style={styles.pillRow}>
          {post.locationApproximate ? (
            <Text numberOfLines={1} style={[styles.distance, isLight && styles.distanceLight, compact && styles.distanceCompact]}>
              ⌖ Approximate location{distanceLabel ? ` near ${distanceLabel}` : ""}
            </Text>
          ) : post.distanceMiles !== null ? (
            <Text numberOfLines={1} style={[styles.distance, isLight && styles.distanceLight, compact && styles.distanceCompact]}>
              ⌖ {post.country === "IN" ? (post.distanceMiles * 1.609344).toFixed(1) + " km" : post.distanceMiles + " mi"}{distanceLabel ? ` from ${distanceLabel}` : " away"}
            </Text>
          ) : null}
        </View>
      </View>
      <View style={[styles.footer, compact && styles.footerCompact]}>
        <View style={styles.priceBlock}>
          <Text numberOfLines={2} style={[styles.rent, compact && styles.rentCompact]}>{post.rent || "Rent open"}</Text>
          <Text style={styles.expiry}>{post.expiryLabel}</Text>
        </View>
        {!post.sample ? (
          <TouchableOpacity
            style={styles.shareButton}
            onPress={(event) => {
              event.stopPropagation();
              void shareHousingListing(post);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Share ${post.title}`}
          >
            <Text style={styles.shareGlyph}>↗</Text>
            <Text style={styles.shareText}>Share</Text>
          </TouchableOpacity>
        ) : null}
      </View>
      {!post.sample ? (
        <View style={[styles.inlineMessageCard, isLight && styles.inlineMessageCardLight]}>
          <BlurView
            pointerEvents="none"
          tint={isLight ? "light" : "dark"}
          intensity={isLight ? 8 : 38}
            experimentalBlurMethod="dimezisBlurView"
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={styles.inlineMessageGlassHighlight} />
          {ownListing ? (
            <View style={styles.ownListingRow}>
              <View style={styles.ownListingCheck}><Text style={styles.ownListingCheckText}>✓</Text></View>
              <View style={styles.ownListingCopy}><Text style={styles.ownListingTitle}>{isAskCommunityOffer ? "Your Ask offer" : "Your listing"}</Text><Text style={styles.ownListingHint}>{isAskCommunityOffer ? "Manage it in Ask" : "Manage it from Activity"}</Text></View>
            </View>
          ) : messageSent ? (
            <>
              <View style={styles.sentHeading}>
                <View style={styles.sentCheck}><Text style={styles.sentCheckText}>✓</Text></View>
                <Text style={styles.sentTitle} numberOfLines={1}>Message sent to {housingMessageRecipientLabel(post)}</Text>
              </View>
              <TouchableOpacity style={styles.seeConversation} onPress={() => (onSeeConversation || onMessage)(post)}><Text style={styles.seeConversationText}>See conversation</Text></TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.inlineMessageHeading}>
                <View style={styles.inlineMessageMascotWrap}>
                  <Image source={appAssets.chittiMascot} style={styles.inlineMessageMascot} resizeMode="contain" />
                </View>
                <View style={styles.inlineMessageHeadingCopy}>
                  <Text style={[styles.inlineMessageTitle, isLight && styles.inlineMessageTitleLight]}>Message {housingMessageRecipientLabel(post)}</Text>
                  <Text style={styles.inlineMessageHint}>Start a private Chitthi</Text>
                </View>
              </View>
              <View style={[styles.inlineMessageRow, isLight && styles.inlineMessageRowLight, sending && styles.inlineMessageRowBusy]}>
                <View style={styles.inlineMessageInputClip}>
                  <TextInput value={draft} onChangeText={setDraft} style={[styles.inlineMessageInput, isLight && styles.inlineMessageInputLight]} placeholder="Write a message" placeholderTextColor="#667085" editable={!sending} returnKeyType="send" onSubmitEditing={() => { if (draft.trim() && onSendMessage) void (async () => { setSending(true); try { await onSendMessage(post, draft.trim()); } finally { setSending(false); } })(); }} />
                </View>
                <TouchableOpacity style={[styles.inlineSend, (sending || !draft.trim()) && styles.inlineSendDisabled]} disabled={sending || !draft.trim() || !onSendMessage} onPress={() => { if (!onSendMessage) return; void (async () => { setSending(true); try { await onSendMessage(post, draft.trim()); } finally { setSending(false); } })(); }}>{sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.inlineSendText}>Send</Text>}</TouchableOpacity>
              </View>
            </>
          )}
        </View>
      ) : null}
    </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  cardShell: {
    width: 286,
    marginRight: theme.spacing.md,
    alignSelf: "flex-start",
    borderRadius: theme.radius.lg
  },
  cardShellLight: {
    shadowColor: "#1c2735",
    shadowOpacity: Platform.OS === "android" ? 0 : 0.16,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 9 },
    elevation: Platform.OS === "android" ? 0 : 7
  },
  card: {
    width: "100%",
    height: "100%",
    backgroundColor: theme.colors.panel,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    borderColor: theme.colors.line,
    overflow: "hidden",
    alignSelf: "flex-start"
  },
  cardLight: { backgroundColor: "rgba(255,255,255,0.92)", borderWidth: 1, borderColor: "rgba(255,255,255,0.78)", borderRadius: 22 },
  imageWrap: {
    height: 148,
    backgroundColor: theme.colors.panel2
  },
  imageWrapCompact: { height: 178 },
  image: {
    width: "100%",
    height: "100%"
  },
  fallback: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.panel2,
    gap: 5,
    paddingHorizontal: 14
  },
  fallbackIcon: { fontSize: 34, lineHeight: 38 },
  fallbackIconCompact: { fontSize: 27, lineHeight: 31 },
  fallbackTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "900", textAlign: "center" },
  fallbackTitleCompact: { fontSize: 14, lineHeight: 18 },
  fallbackCopy: { color: theme.colors.muted, fontSize: 12, fontWeight: "800", textAlign: "center" },
  fallbackCopyCompact: { fontSize: 10, lineHeight: 13 },
  posterRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  poster: { flex: 1, color: theme.colors.soft, fontSize: 11, fontWeight: "500" },
  ratingBadge: { color: "#8b5a00", backgroundColor: "rgba(255,191,0,0.18)", borderRadius: 999, overflow: "hidden", paddingHorizontal: 7, paddingVertical: 3, fontSize: 10, lineHeight: 12, fontWeight: "900" },
  badge: {
    position: "absolute",
    top: 12,
    left: 12,
    backgroundColor: theme.colors.accent,
    color: theme.colors.text,
    borderRadius: theme.radius.sm,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 5,
    fontWeight: "900"
  },
  badgeCompact: { top: 9, left: 9, paddingHorizontal: 8, paddingVertical: 4, fontSize: 11 },
  imageCount: {
    position: "absolute",
    right: 12,
    bottom: 12,
    backgroundColor: "rgba(0,0,0,0.68)",
    color: theme.colors.text,
    borderRadius: theme.radius.pill,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 5,
    fontWeight: "900"
  },
  body: {
    flex: 1,
    padding: theme.spacing.md,
    gap: 8
  },
  bodyCompact: { padding: 11, gap: 5, minHeight: 214 },
  title: {
    color: theme.colors.text,
    fontSize: 19,
    fontWeight: "900"
  },
  titleCompact: { fontSize: 15, lineHeight: 19 },
  meta: {
    color: theme.colors.muted,
    fontSize: 15,
    fontWeight: "700"
  },
  metaCompact: { fontSize: 12, lineHeight: 16, fontWeight: "600" },
  pillRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7
  },
  infoPill: {
    color: theme.colors.soft,
    backgroundColor: theme.colors.panel2,
    borderRadius: theme.radius.pill,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 5,
    fontSize: 13,
    fontWeight: "900"
  },
  infoPillCompact: { paddingHorizontal: 7, paddingVertical: 4, fontSize: 10, maxWidth: "100%" },
  distance: {
    color: theme.colors.green,
    backgroundColor: "#173820",
    borderRadius: theme.radius.pill,
    overflow: "hidden",
    paddingHorizontal: 10,
    paddingVertical: 5,
    fontSize: 15,
    fontWeight: "900"
  },
  distanceLight: {
    color: "#087a55",
    backgroundColor: "rgba(214,248,233,0.96)",
    borderWidth: 1,
    borderColor: "rgba(15,157,105,0.28)",
    fontWeight: "900"
  },
  distanceCompact: { paddingHorizontal: 7, paddingVertical: 4, fontSize: 11, maxWidth: "100%" },
  footer: {
    borderTopWidth: 1,
    borderTopColor: theme.colors.line,
    padding: theme.spacing.md,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  footerCompact: { minHeight: 72, padding: 11, gap: 6 },
  priceBlock: {
    flex: 1,
    minHeight: 47,
    justifyContent: "center"
  },
  rent: {
    color: theme.colors.green,
    fontSize: 18,
    fontWeight: "900",
    flex: 1
  },
  rentCompact: { fontSize: 14, lineHeight: 18 },
  expiry: {
    color: theme.colors.muted,
    fontSize: 12,
    fontWeight: "800",
    marginTop: 3
  },
  shareButton: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, borderWidth: 1, borderColor: theme.colors.blue, borderRadius: theme.radius.pill, paddingHorizontal: 12 },
  shareGlyph: { color: theme.colors.text, fontSize: 17, fontWeight: "900" },
  shareText: { color: theme.colors.text, fontSize: 12, fontWeight: "900" },
  respond: {
    borderWidth: 1,
    borderColor: theme.colors.blue,
    borderRadius: theme.radius.pill,
    paddingHorizontal: 16,
    paddingVertical: 9
  },
  respondCompact: { paddingHorizontal: 10, paddingVertical: 7 },
  respondText: {
    color: theme.colors.text,
    fontWeight: "900"
  },
  respondSent: { borderColor: theme.colors.green, backgroundColor: "rgba(34,197,94,0.12)" },
  respondTextSent: { color: theme.colors.green },
  respondDisabled: { borderColor: theme.colors.line, backgroundColor: theme.colors.panel2 },
  respondTextDisabled: { color: theme.colors.muted, fontWeight: "600" },
  inlineMessageCard: { minHeight: 94, borderTopWidth: 1, borderTopColor: "rgba(117,217,173,0.38)", paddingHorizontal: 10, paddingTop: 10, paddingBottom: 12, gap: 10, justifyContent: "center", backgroundColor: "rgba(18,42,33,0.7)", overflow: "hidden" },
  inlineMessageCardLight: { backgroundColor: "rgba(248,250,252,0.88)", borderTopColor: "rgba(148,163,184,0.22)" },
  inlineMessageGlassHighlight: { position: "absolute", top: 0, left: 12, right: 12, height: 1, backgroundColor: "rgba(255,255,255,0.3)" },
  inlineMessageHeading: { flexDirection: "row", alignItems: "center", gap: 7 },
  inlineMessageMascotWrap: { width: 29, height: 29, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: "#10281C", borderWidth: 1, borderColor: "rgba(210,167,89,0.42)", shadowColor: "#000", shadowOpacity: Platform.OS === "android" ? 0 : 0.3, shadowRadius: 5, shadowOffset: { width: 0, height: 3 }, elevation: Platform.OS === "android" ? 0 : 3 },
  inlineMessageMascot: { width: 24, height: 24 },
  inlineMessageHeadingCopy: { flex: 1, minWidth: 0 },
  inlineMessageTitle: { color: theme.colors.text, fontSize: 12, lineHeight: 15, fontWeight: "900" },
  inlineMessageTitleLight: { color: "#17202d" },
  inlineMessageHint: { color: theme.colors.muted, fontSize: 9, lineHeight: 12, fontWeight: "700" },
  inlineMessageRow: { height: 40, flexDirection: "row", alignItems: "center", gap: 6, paddingLeft: 12, paddingRight: 3, paddingVertical: 3, borderRadius: 20, borderWidth: 1, borderColor: "rgba(255,255,255,0.2)", backgroundColor: "rgba(255,255,255,0.08)", overflow: "hidden" },
  inlineMessageRowLight: { borderColor: "rgba(148,163,184,0.34)", backgroundColor: "rgba(255,255,255,0.90)" },
  inlineMessageRowBusy: { opacity: 0.8 },
  inlineMessageInputClip: { flex: 1, minWidth: 0, height: 34, overflow: "hidden" },
  inlineMessageInput: { width: "100%", height: 34, color: theme.colors.text, paddingHorizontal: 0, paddingVertical: 6, fontSize: 12, lineHeight: 16, fontWeight: "600" },
  inlineMessageInputLight: { color: "#17202d" },
  inlineSend: { width: 59, height: 34, flexShrink: 0, borderRadius: 17, backgroundColor: theme.colors.green, alignItems: "center", justifyContent: "center" },
  inlineSendDisabled: { backgroundColor: "#3A5742", opacity: 0.62 },
  inlineSendText: { color: "#0C1A10", fontSize: 12, fontWeight: "900" },
  sentHeading: { minHeight: 29, flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 1 },
  sentCheck: { width: 25, height: 25, borderRadius: 13, backgroundColor: "rgba(94,196,122,0.18)", borderWidth: 1, borderColor: "rgba(94,196,122,0.56)", alignItems: "center", justifyContent: "center" },
  sentCheckText: { color: theme.colors.green, fontSize: 14, lineHeight: 17, fontWeight: "900" },
  sentTitle: { flex: 1, minWidth: 0, color: theme.colors.text, fontSize: 12, lineHeight: 16, fontWeight: "900" },
  seeConversation: { height: 38, borderRadius: 19, backgroundColor: "rgba(94,196,122,0.14)", borderWidth: 1, borderColor: "rgba(94,196,122,0.42)", alignItems: "center", justifyContent: "center" },
  seeConversationText: { color: theme.colors.green, fontSize: 12, lineHeight: 16, fontWeight: "900" },
  ownListingRow: { minHeight: 40, flexDirection: "row", alignItems: "center", gap: 8 },
  ownListingCheck: { width: 27, height: 27, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(94,196,122,0.14)", borderWidth: 1, borderColor: "rgba(94,196,122,0.4)" },
  ownListingCheckText: { color: theme.colors.green, fontSize: 14, fontWeight: "900" },
  ownListingCopy: { flex: 1, minWidth: 0 },
  ownListingTitle: { color: theme.colors.text, fontSize: 12, lineHeight: 16, fontWeight: "900" },
  ownListingHint: { color: theme.colors.muted, fontSize: 9, lineHeight: 12, fontWeight: "600" }
});
