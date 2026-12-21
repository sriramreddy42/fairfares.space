import { useLanguage } from "../i18n";
import React, { useEffect, useMemo, useState } from "react";
import * as WebBrowser from "expo-web-browser";
import {
  Alert,
  Image,
  ImageSourcePropType,
  Linking,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useColorScheme,
  View
} from "react-native";
import {
  acceptRentalPickup,
  authenticatedAssetSource,
  createRentalSupportTicket,
  emailRentalDocuments,
  getRentalBookings,
  isAuthenticationRejection,
  requestRentalCancellation,
  requestRentalModification,
  rentalPickupEvidencePhotoUrl,
  startRentalIdentityVerification,
  setAuthToken,
  startRentalCheckout,
  startRentalSecurityDeposit,
} from "../api/client";
import { appAssets } from "../assets";
import { DateTimeField, todayLocalIso } from "../components/DateTimeField";
import { UserAvatar } from "../components/UserAvatar";
import { isLightAppearance, theme } from "../theme";
import { useResponsiveLayout } from "../utils/layout";
import { Car, FairFaresUser, RentalSearchInput, RentalServiceBooking, ServiceItem } from "../types";

export type ServiceKey = "cars" | "deals" | "housing" | "local";

type Props = {
  cars: Car[];
  services: ServiceItem[];
  user: FairFaresUser | null;
  selected: ServiceKey;
  onSelect: (service: ServiceKey) => void;
  onOpenHousing: () => void;
  onOpenRide: () => void;
  onOpenMessenger: () => void;
  onOpenActivity: () => void;
  onOpenProfile: () => void;
  onRequireLogin: () => void;
  onBookCar: (car: Car, details?: Partial<RentalSearchInput>, paymentOption?: "hold" | "full") => void;
  editBookingId?: string;
  editBookingAction?: "balance" | "deposit" | "extension" | "extendRequest" | "pickup" | "returnReview" | "manage";
  onEditBookingOpened?: () => void;
};

type ServiceAction = {
  label: string;
  icon: ImageSourcePropType;
  primary?: boolean;
  onPress: () => void;
};

type PanelMode = "modify" | "cancel" | "documents" | "details" | "support" | "pickupAcceptance" | "returnRecord" | null;
type ServicesView = "grid" | "rental";
type ServiceTile = {
  label: string;
  icon?: ImageSourcePropType;
  emoji?: string;
  profilePhotoUrl?: string;
  profileName?: string;
  badge?: string;
  badgeTone?: "red" | "green";
  onPress?: () => void;
};

function bookingTitle(booking: RentalServiceBooking | null) {
  if (!booking) return "Select rental booking";
  return `${booking.carName || "Rental car"} - ${booking.pickupDate || "Pickup pending"}`;
}

function selectedBookingCopy(booking: RentalServiceBooking | null, busy: boolean, user: FairFaresUser | null) {
  if (booking) return `${booking.statusLabel} - ${booking.totalLabel}`;
  if (busy) return "Loading bookings...";
  return user ? "No rental bookings found for this account yet." : "Login to view or manage rental bookings";
}

function mergeBooking(rows: RentalServiceBooking[], updated?: RentalServiceBooking) {
  if (!updated) return rows;
  return rows.map((booking) => (booking.id === updated.id ? updated : booking));
}

export function ServicesScreen({
  user,
  onRequireLogin,
  onOpenHousing,
  onOpenRide,
  onOpenMessenger,
  onOpenActivity,
  onOpenProfile,
  onSelect,
  editBookingId = "",
  editBookingAction = "manage",
  onEditBookingOpened,
}: Props) {
  const { t } = useLanguage();
  const isLight = isLightAppearance(useColorScheme());
  const layout = useResponsiveLayout();
  const [bookings, setBookings] = useState<RentalServiceBooking[]>([]);
  const [view, setView] = useState<ServicesView>("grid");
  const [selectedBookingId, setSelectedBookingId] = useState("");
  const [bookingMenuOpen, setBookingMenuOpen] = useState(false);
  const [panelMode, setPanelMode] = useState<PanelMode>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pickupLocation, setPickupLocation] = useState("");
  const [returnLocation, setReturnLocation] = useState("");
  const [pickupDate, setPickupDate] = useState("");
  const [returnDate, setReturnDate] = useState("");
  const [pickupTime, setPickupTime] = useState("");
  const [returnTime, setReturnTime] = useState("");
  const [modifyNote, setModifyNote] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [cancelNote, setCancelNote] = useState("");
  const [refundMethod, setRefundMethod] = useState("Original payment method");
  const [cancelConfirmed, setCancelConfirmed] = useState(false);
  const [documentEmail, setDocumentEmail] = useState("");
  const [selectedDocumentSetId, setSelectedDocumentSetId] = useState<number | null>(null);
  const [selectedDocName, setSelectedDocName] = useState("Invoice / Receipt");
  const [supportTopic, setSupportTopic] = useState("Rental support");
  const [supportMessage, setSupportMessage] = useState("");
  const [exportsInfoOpen, setExportsInfoOpen] = useState(false);
  const [pickupSignature, setPickupSignature] = useState("");
  const [pickupAccepted, setPickupAccepted] = useState(false);

  async function loadBookings() {
    if (!user) {
      setBookings([]);
      setSelectedBookingId("");
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const rows = await getRentalBookings();
      setBookings(rows);
      setSelectedBookingId((current) => current || rows[0]?.id || "");
    } catch (loadError) {
      const message = loadError instanceof Error ? loadError.message : "Could not load rental bookings.";
      if (isAuthenticationRejection(loadError)) {
        await setAuthToken("");
        setBookings([]);
        setSelectedBookingId("");
        setError("Login again to view and manage your rental bookings.");
        onRequireLogin();
      } else if (/could not connect|failed to fetch|network request failed/i.test(message)) {
        setBookings([]);
        setSelectedBookingId("");
        setError("Bookings could not be refreshed. Pull down or tap the selector to retry.");
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void loadBookings();
  }, [user?.id]);

  useEffect(() => {
    if (!editBookingId || !bookings.some((booking) => booking.id === editBookingId)) return;
    setSelectedBookingId(editBookingId);
    setView("rental");
    // Approved extension payments land on the selected booking's payment card.
    // A general active-rental prompt opens the extension request form instead.
    setPanelMode(editBookingAction === "pickup" ? "pickupAcceptance" : editBookingAction === "returnReview" ? "returnRecord" : editBookingAction === "extendRequest" ? "modify" : null);
    onEditBookingOpened?.();
  }, [bookings, editBookingAction, editBookingId]);

  const selectedBooking = useMemo(
    () => bookings.find((booking) => booking.id === selectedBookingId) || bookings[0] || null,
    [bookings, selectedBookingId]
  );

  useEffect(() => {
    if (!selectedBooking) return;
    setPickupLocation(selectedBooking.pickupLocation || "");
    setReturnLocation(selectedBooking.returnLocation || "");
    setPickupDate(selectedBooking.pickupDate || "");
    setReturnDate(selectedBooking.returnDate || "");
    setPickupTime(selectedBooking.pickupTime || "");
    setReturnTime(selectedBooking.returnTime || "");
    setCancelReason("Customer cancellation request");
    setCancelNote("");
    setRefundMethod("Original payment method");
    setCancelConfirmed(false);
    setDocumentEmail("");
    setSelectedDocumentSetId(selectedBooking.documents?.[0]?.id ?? null);
    setSelectedDocName("Invoice / Receipt");
    setModifyNote("");
    setSupportTopic("Rental support");
    setSupportMessage("");
  }, [selectedBooking?.id]);

  function requireBooking(action: (booking: RentalServiceBooking) => void) {
    if (!user) {
      onRequireLogin();
      return;
    }
    if (!selectedBooking) {
      Alert.alert("No rental bookings yet", "Book a rental car first, then your reservation tools will appear here.");
      return;
    }
    action(selectedBooking);
  }

  function openPanel(mode: PanelMode) {
    requireBooking(() => setPanelMode(mode));
  }

  function openRentalTools() {
    onSelect("cars");
    setPanelMode(null);
    setView("rental");
  }

  function openRentalPanel(mode: Exclude<PanelMode, null>) {
    openRentalTools();
    requireBooking(() => setPanelMode(mode));
  }

  async function submitModification() {
    if (!selectedBooking) return;
    setBusy(true);
    try {
      const result = await requestRentalModification(selectedBooking.id, {
        pickupLocation,
        returnLocation,
        pickupDate,
        returnDate,
        pickupTime,
        returnTime,
        note: modifyNote
      });
      setBookings((rows) => mergeBooking(rows, result.booking));
      setPanelMode("details");
      Alert.alert("Modification request", result.message || "Your modification request was saved.");
    } catch (modifyError) {
      Alert.alert("Could not modify", modifyError instanceof Error ? modifyError.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function submitCancellation() {
    if (!selectedBooking) return;
    if (!cancelConfirmed) {
      Alert.alert("Confirm cancellation", "Please confirm that this booking should be sent for cancellation approval.");
      return;
    }
    setBusy(true);
    try {
      const result = await requestRentalCancellation(
        selectedBooking.id,
        cancelReason || "Customer cancellation request",
        cancelNote,
        refundMethod
      );
      setBookings((rows) => mergeBooking(rows, result.booking));
      setPanelMode("details");
      Alert.alert("Cancellation request", result.message || "Request sent.");
    } catch (cancelError) {
      Alert.alert("Could not cancel", cancelError instanceof Error ? cancelError.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendDocuments() {
    if (!selectedBooking) return;
    if (selectedBooking.invoiceUrl) {
      await Linking.openURL(selectedBooking.invoiceUrl);
      return;
    }
    setBusy(true);
    try {
      const result = await emailRentalDocuments(String(selectedDocumentSetId || selectedBooking.id), documentEmail);
      Alert.alert("Rental documents", result.message || "Documents were emailed.");
    } catch (documentError) {
      Alert.alert("Documents unavailable", documentError instanceof Error ? documentError.message : "Try again after pickup is completed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSupportTicket(urgent = false) {
    if (!selectedBooking) return;
    setBusy(true);
    try {
      const result = await createRentalSupportTicket(
        selectedBooking.id,
        supportTopic || "Rental support",
        supportMessage || "Customer requested help from the FairFares mobile app.",
        urgent
      );
      setPanelMode("details");
      Alert.alert("Support ticket created", result.message || `Ticket ${result.ticketId} created.`);
    } catch (supportError) {
      Alert.alert("Could not create ticket", supportError instanceof Error ? supportError.message : "Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function acceptPickupCondition() {
    if (!selectedBooking) return;
    if (!pickupAccepted || !pickupSignature.trim()) { Alert.alert("Confirm pickup condition", "Confirm that you reviewed the vehicle condition and enter your signature."); return; }
    setBusy(true);
    try {
      const result = await acceptRentalPickup(selectedBooking.id, pickupSignature.trim());
      setBookings((rows) => mergeBooking(rows, result.booking));
      setPanelMode("details");
      Alert.alert("Pickup condition accepted", result.message);
    } catch (acceptError) { Alert.alert("Could not accept pickup", acceptError instanceof Error ? acceptError.message : "Try again."); }
    finally { setBusy(false); }
  }

  async function openRentalPayment(kind: "balance" | "deposit" | "extension") {
    if (!selectedBooking) return;
    setBusy(true);
    try {
      // A staff pickup submission can change a booking while this screen is
      // open. Refresh before opening the optional deposit so a renter never
      // reaches Stripe for a deposit that is no longer eligible.
      if (kind === "deposit") {
        const refreshedBookings = await getRentalBookings();
        setBookings(refreshedBookings);
        const refreshedBooking = refreshedBookings.find((booking) => booking.id === selectedBooking.id);
        if (!refreshedBooking || refreshedBooking.status !== "CONFIRMED" || refreshedBooking.paymentStatus !== "PAID") {
          const pickupReviewReady = refreshedBooking?.status === "PICKUP_SUBMITTED" && refreshedBooking.handoff?.pickupAcceptanceStatus === "PENDING";
          Alert.alert(
            "Deposit no longer available",
            pickupReviewReady
              ? "Staff has sent the pickup condition for your review. The optional deposit is not needed now—review and sign the pickup record instead."
              : "This booking is no longer at the deposit step. We refreshed it and now show the correct next step."
          );
          return;
        }
      }
      const returnUrls = {
        successUrl: "fairfares://payment/success",
        cancelUrl: "fairfares://payment/cancel"
      };
      const result = kind === "balance"
        ? await startRentalCheckout("full", selectedBooking.id, returnUrls)
        : kind === "extension"
          ? await startRentalCheckout("extension", selectedBooking.id, returnUrls)
          : await startRentalSecurityDeposit(selectedBooking.id, returnUrls);
      if (!result.url) throw new Error("Stripe checkout could not be opened on this device.");
      const checkout = await WebBrowser.openAuthSessionAsync(result.url, "fairfares://payment");
      if (checkout.type === "success" && checkout.url?.includes("payment/success")) {
        Alert.alert("Payment completed", "Stripe confirmed your payment. Your booking is updated in FairFares.");
        await loadBookings();
      }
    } catch (paymentError) {
      Alert.alert(
        kind === "deposit" ? "Deposit could not be opened" : "Payment could not be opened",
        paymentError instanceof Error ? paymentError.message : "Try again."
      );
    } finally {
      setBusy(false);
    }
  }

  async function completeRentalIdentityVerification() {
    if (!selectedBooking) return;
    setBusy(true);
    try {
      const result = await startRentalIdentityVerification(selectedBooking.id);
      if (result.verified) {
        Alert.alert("Identity verified", result.message);
        await loadBookings();
        return;
      }
      if (!result.url) throw new Error("Stripe did not return an identity verification link.");
      const verification = await WebBrowser.openAuthSessionAsync(result.url, "fairfares://identity");
      if (verification.type === "success") {
        Alert.alert("Verification submitted", "Stripe is processing your identity verification. FairFares will update this booking when it is complete.");
        await loadBookings();
      }
    } catch (identityError) {
      Alert.alert("Identity verification unavailable", identityError instanceof Error ? identityError.message : "Ask FairFares staff for help.");
    } finally {
      setBusy(false);
    }
  }

  const bookingIsPast = Boolean(selectedBooking && ["CANCELLED", "RETURNED", "EXPIRED_HOLD"].includes(selectedBooking.status));
  const bookingCanChange = Boolean(selectedBooking && ["CONFIRMED", "PICKED_UP"].includes(selectedBooking.status));
  const bookingCanCancel = Boolean(selectedBooking && ["CONFIRMED", "MODIFIED"].includes(selectedBooking.status));
  const bookingCanPay = Boolean(selectedBooking && selectedBooking.status === "CONFIRMED");
  const inProgressRental = selectedBooking?.status === "PICKED_UP";
  const handoffPhase = selectedBooking?.handoff?.phase || (selectedBooking?.paymentStatus === "PAID" ? "deposit" : "payment");
  const primaryStep = handoffPhase === "payment"
    ? { title: "Complete rental payment", copy: `Pay the remaining ${selectedBooking?.dueAtPickupLabel || "balance"} before pickup. After payment, you can optionally authorize the refundable deposit.`, label: "Pay rental balance", onPress: () => void openRentalPayment("balance") }
    : handoffPhase === "deposit"
      ? { title: "Optional refundable deposit", copy: `You may authorize the $${Number(selectedBooking?.depositAmount || 250).toFixed(2)} card hold. It does not replace rental payment, identity verification, or the staff pickup inspection.`, label: "Authorize optional deposit", onPress: () => void openRentalPayment("deposit") }
      : handoffPhase === "pickup"
        ? selectedBooking?.handoff?.identityStatus === "VERIFIED"
          ? { title: "Ready for staff pickup", copy: `Meet FairFares staff at ${selectedBooking?.pickupLocation || "the pickup location"}. Staff will record the vehicle inspection and release the vehicle.`, label: "View booking", onPress: () => setPanelMode("details" as PanelMode) }
          : selectedBooking?.handoff?.identityStatus && selectedBooking.handoff.identityStatus !== "NOT_STARTED"
            ? { title: "Complete identity verification", copy: selectedBooking.handoff.identityMessage || "Complete the secure driver license and selfie check on this phone before pickup.", label: "Verify identity", onPress: () => void completeRentalIdentityVerification() }
            : { title: "Identity verification pending", copy: selectedBooking?.handoff?.identityMessage || "FairFares staff will request your secure driver license and selfie check before pickup.", label: "View booking", onPress: () => setPanelMode("details" as PanelMode) }
        : handoffPhase === "pickup_review"
          ? selectedBooking?.handoff?.pickupAcceptanceStatus === "PENDING"
            ? { title: "Review pickup condition", copy: "Staff recorded the vehicle condition. Review the photos and e-sign before the vehicle is released.", label: "Review & sign", onPress: () => setPanelMode("pickupAcceptance" as PanelMode) }
            : { title: "Pickup condition accepted", copy: "FairFares staff will review the accepted record and release the vehicle.", label: "View booking", onPress: () => setPanelMode("details" as PanelMode) }
          : handoffPhase === "return"
            ? { title: "Return with FairFares staff", copy: `Meet staff by ${selectedBooking?.returnTime || "the scheduled time"} on ${selectedBooking?.returnDate || "the return date"}. Staff records the return inspection, photos, and deposit review.`, label: "View return instructions", onPress: () => setPanelMode("details" as PanelMode) }
            : handoffPhase === "return_review"
              ? selectedBooking?.handoff?.returnReviewStatus === "CHARGES_PENDING"
                ? { title: "Return review in progress", copy: "Staff recorded an issue. Your photos, notes, and deposit status are ready to review.", label: "View return status", onPress: () => setPanelMode("returnRecord" as PanelMode) }
                : { title: "Return awaiting staff review", copy: "FairFares staff is reviewing the return inspection and deposit outcome.", label: "View return status", onPress: () => setPanelMode("returnRecord" as PanelMode) }
              : handoffPhase === "change_review"
                ? { title: "Modification awaiting review", copy: "FairFares will notify you after availability and pricing are confirmed.", label: "View booking", onPress: () => setPanelMode("details" as PanelMode) }
                : handoffPhase === "cancellation_review"
                  ? { title: "Cancellation awaiting review", copy: "Your booking remains visible while refund and deposit details are reviewed.", label: "View booking", onPress: () => setPanelMode("details" as PanelMode) }
                  : handoffPhase === "closed"
                    ? { title: "Booking closed", copy: "This reservation is no longer active. Documents remain available when generated.", label: "Booking details", onPress: () => setPanelMode("details" as PanelMode) }
                  : { title: "Rental completed", copy: "Your return record, photos, and deposit outcome are ready.", label: "View return record", onPress: () => setPanelMode("returnRecord" as PanelMode) };
  const extensionPaymentDue = Boolean(inProgressRental && selectedBooking?.extensionPaymentStatus === "PENDING" && Number(selectedBooking?.extensionPaymentDue || 0) > 0);
  const actions: ServiceAction[] = [
    {
      label: inProgressRental ? "Extend Rental" : "Modify Reservation",
      icon: appAssets.serviceModify,
      onPress: () => openPanel("modify")
    },
    {
      label: "Cancel Reservation",
      icon: appAssets.serviceCancel,
      onPress: () => openPanel("cancel")
    },
    {
      label: "Documents & Receipt",
      icon: appAssets.serviceInvoice,
      primary: true,
      onPress: () => openPanel("documents")
    },
    {
      label: "Booking Details",
      icon: appAssets.serviceEye,
      onPress: () => openPanel("details")
    }
  ].filter((action) => !bookingIsPast || ["Documents & Receipt", "Booking Details"].includes(action.label))
    .filter((action) => bookingCanChange || !["Modify Reservation", "Extend Rental"].includes(action.label))
    .filter((action) => bookingCanCancel || action.label !== "Cancel Reservation");

  const selectedDocumentSet = selectedBooking?.documents?.find((item) => item.id === selectedDocumentSetId)
    || selectedBooking?.documents?.[0]
    || null;
  const selectedDocument = selectedDocumentSet?.docs?.[selectedDocName] || null;
  const fairFaresTiles: ServiceTile[] = [
    { label: "Housing", icon: appAssets.bed, badge: "Posts", badgeTone: "green", onPress: onOpenHousing },
    { label: "Carpool", icon: appAssets.ride, badge: "Carpool", onPress: onOpenRide },
    { label: "Rental Cars", icon: appAssets.carFallback, badge: "Bookings", onPress: openRentalTools },
    { label: "Chitthi", icon: appAssets.chittiMascot, onPress: onOpenMessenger },
    { label: "Exports & Imports", emoji: "📦", badge: "Coming soon", badgeTone: "green", onPress: () => setExportsInfoOpen(true) }
  ];
  const supportTiles: ServiceTile[] = [
    { label: "Invoices", icon: appAssets.serviceInvoice, badge: "Files", onPress: () => openRentalPanel("documents") },
    { label: "Rental Help", icon: appAssets.serviceSupport, onPress: () => openRentalPanel("support") },
    { label: "Activity", icon: appAssets.navActivity, onPress: onOpenActivity },
    {
      label: "Account",
      icon: appAssets.profile,
      profilePhotoUrl: user?.profilePhotoUrl,
      profileName: user?.name,
      onPress: onOpenProfile,
    }
  ];

  return (
    <>
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: layout.navClearance },
          layout.isTablet && { maxWidth: layout.contentMaxWidth, width: "100%", alignSelf: "center" }
        ]}
        showsVerticalScrollIndicator={false}
      >
        {view === "grid" ? (
          <>
            <View style={styles.header}>
              <Text style={styles.servicesTitle}>Services</Text>
            </View>
            <ServiceSection title="FairFares" tiles={fairFaresTiles} />
            <View style={styles.sectionDivider} />
            <ServiceSection title="Support & files" tiles={supportTiles} compact />
          </>
        ) : (
          <>
            <View style={styles.header}>
              <TouchableOpacity style={styles.backButton} onPress={() => setView("grid")} activeOpacity={0.82}>
                <Text style={styles.backButtonText}>‹ Services</Text>
              </TouchableOpacity>
              <Text style={styles.eyebrow}>Services</Text>
              <Text style={styles.title}>{t("carRental")}</Text>
              <Text style={[styles.subtitle, { color: isLight ? "#B91C1C" : "#FF7474" }]}>{t("rentalIndiaNotice")}</Text>
              <Text style={styles.subtitle}>Select a booking, then manage changes, cancellation, invoice, or trip details.</Text>
            </View>

            <View style={styles.bookingPanel}>
              <Text style={styles.fieldLabel}>Rental booking</Text>
              <TouchableOpacity
                style={styles.bookingSelect}
                onPress={() => {
                  if (!user) {
                    onRequireLogin();
                    return;
                  }
                  if (!bookings.length && !busy) void loadBookings();
                  setBookingMenuOpen((open) => !open);
                }}
                activeOpacity={0.82}
              >
                <View style={styles.bookingSelectText}>
                  <Text style={styles.bookingTitle} numberOfLines={1}>{bookingTitle(selectedBooking)}</Text>
                  <Text style={styles.bookingMeta} numberOfLines={1}>{selectedBookingCopy(selectedBooking, busy, user)}</Text>
                </View>
                <Text style={styles.chevron}>{bookingMenuOpen ? "⌃" : "⌄"}</Text>
              </TouchableOpacity>
              {bookingMenuOpen ? (
                <View style={styles.bookingMenu}>
                  {bookings.length ? bookings.map((booking) => (
                    <TouchableOpacity
                      key={booking.id}
                      style={[styles.bookingOption, selectedBooking?.id === booking.id && styles.selectedBookingOption]}
                      onPress={() => {
                        setSelectedBookingId(booking.id);
                        setBookingMenuOpen(false);
                      }}
                    >
                      <Text style={styles.bookingOptionTitle} numberOfLines={1}>{booking.carName}</Text>
                      <Text style={styles.bookingOptionMeta} numberOfLines={1}>{booking.pickupDate} - {booking.returnDate} · {booking.statusLabel}</Text>
                    </TouchableOpacity>
                  )) : (
                    <Text style={styles.emptyText}>{error || "No rental bookings found yet."}</Text>
                  )}
                </View>
              ) : null}
            </View>

            {selectedBooking ? (
              <View style={styles.nextStepCard}>
                <Text style={styles.nextStepEyebrow}>NEXT STEP</Text>
                <Text style={styles.nextStepTitle}>{primaryStep.title}</Text>
                <Text style={styles.nextStepCopy}>{primaryStep.copy}</Text>
                <PrimaryButton label={busy ? "Please wait..." : primaryStep.label} onPress={primaryStep.onPress} disabled={busy} />
              </View>
            ) : null}

            {selectedBooking && bookingCanPay ? (
              <View style={styles.paymentCard}>
                <View style={styles.paymentHeader}>
                  <View style={styles.paymentHeaderCopy}>
                    <Text style={styles.paymentEyebrow}>Payment &amp; refundable deposit</Text>
                    <Text style={styles.paymentTitle}>{selectedBooking.paymentLabel}</Text>
                  </View>
                  <Text style={styles.paymentAmount}>{selectedBooking.totalLabel}</Text>
                </View>
                {selectedBooking.paymentStatus === "HOLD_PAID" ? (
                  <>
                    <Text style={styles.paymentCopy}>Your booking is confirmed. Pay the remaining {selectedBooking.dueAtPickupLabel} rental balance before pickup; the optional refundable deposit becomes available after payment.</Text>
                    <TouchableOpacity style={styles.paymentButton} onPress={() => void openRentalPayment("balance")} disabled={busy}>
                      <Text style={styles.paymentButtonText}>{busy ? "Opening Stripe..." : `Pay remaining ${selectedBooking.dueAtPickupLabel}`}</Text>
                    </TouchableOpacity>
                  </>
                ) : null}
                {selectedBooking.paymentStatus === "PAID" ? (
                  <Text style={styles.paymentCopy}>Rental payment is complete. The refundable deposit is a card authorization—not an additional rental charge.</Text>
                ) : null}
                {selectedBooking.depositStatus === "AUTHORIZED" ? (
                  <View style={styles.depositReady}>
                    <Text style={styles.depositReadyTitle}>Deposit authorized</Text>
                    <Text style={styles.paymentCopy}>The {`$${Number(selectedBooking.depositAmount || 250).toFixed(2)}`} hold will be reviewed and released after an approved return.</Text>
                  </View>
                ) : selectedBooking.paymentStatus === "PAID" ? (
                  <TouchableOpacity style={styles.depositButton} onPress={() => void openRentalPayment("deposit")} disabled={busy}>
                    <Text style={styles.depositButtonText}>{busy ? "Opening Stripe..." : `Authorize refundable $${Number(selectedBooking.depositAmount || 250).toFixed(2)} deposit`}</Text>
                  </TouchableOpacity>
                ) : (
                  <Text style={styles.depositLocked}>Deposit authorization becomes available after the rental balance is paid in full.</Text>
                )}
              </View>
            ) : null}
            {selectedBooking && extensionPaymentDue ? (
              <View style={styles.paymentCard}>
                <View style={styles.paymentHeader}>
                  <View style={styles.paymentHeaderCopy}>
                    <Text style={styles.paymentEyebrow}>Approved rental extension</Text>
                    <Text style={styles.paymentTitle}>Payment required to complete extension</Text>
                  </View>
                  <Text style={styles.paymentAmount}>{selectedBooking.extensionPaymentDueLabel}</Text>
                </View>
                <Text style={styles.paymentCopy}>Your updated return window is reserved. Pay the approved extension amount to complete the change.</Text>
                <TouchableOpacity style={styles.paymentButton} onPress={() => void openRentalPayment("extension")} disabled={busy}>
                  <Text style={styles.paymentButtonText}>{busy ? "Opening Stripe..." : `Pay extension ${selectedBooking.extensionPaymentDueLabel}`}</Text>
                </TouchableOpacity>
              </View>
            ) : null}

            <Text style={styles.moreOptionsTitle}>More options</Text>
            <View style={styles.actionGrid}>
              {actions.map((action) => (
                <TouchableOpacity
                  key={action.label}
                  style={[styles.actionButton, action.primary && styles.primaryAction]}
                  onPress={action.onPress}
                  activeOpacity={0.78}
                >
                  <Image source={action.icon} style={styles.actionIcon} resizeMode="contain" />
                  <Text style={styles.actionLabel} numberOfLines={2}>{action.label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </>
        )}
      </ScrollView>

      <Modal visible={panelMode !== null} transparent animationType="fade" onRequestClose={() => setPanelMode(null)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.detailsCard}>
            <View style={styles.detailsHeader}>
              <Text style={styles.detailsTitle}>{panelTitle(panelMode)}</Text>
              <TouchableOpacity style={styles.closeButton} onPress={() => setPanelMode(null)}>
                <Text style={styles.closeText}>X</Text>
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={styles.panelContent} showsVerticalScrollIndicator={false}>
              {selectedBooking && panelMode === "modify" ? (
                <>
                  <Text style={styles.policyCopy}>{inProgressRental ? "Extend your return time before the current return deadline. Your vehicle and pickup details stay fixed; FairFares checks the added window before approval." : "Date and location changes are reviewed before they update your reservation."}</Text>
                  <View style={styles.detailSection}>
                    <Text style={styles.sectionTitle}>{inProgressRental ? "Extend return" : "Change dates"}</Text>
                    {!inProgressRental ? <View style={styles.twoColumn}>
                      <DateTimeField darkSurface style={{ flex: 1 }} label="Pickup date" value={pickupDate} mode="date" minimumDate={todayLocalIso()} onChange={setPickupDate} />
                      <DateTimeField darkSurface style={{ flex: 1 }} label="Pickup time" value={pickupTime} mode="time" onChange={setPickupTime} />
                    </View> : null}
                    <View style={styles.twoColumn}>
                      <DateTimeField darkSurface style={{ flex: 1 }} label="Return date" value={returnDate} mode="date" minimumDate={pickupDate || todayLocalIso()} onChange={setReturnDate} />
                      <DateTimeField darkSurface style={{ flex: 1 }} label="Return time" value={returnTime} mode="time" onChange={setReturnTime} />
                    </View>
                  </View>
                  {!inProgressRental ? <>
                  <View style={styles.detailSection}>
                    <Text style={styles.sectionTitle}>Change pickup location</Text>
                    <InputField label="Pickup location" value={pickupLocation} onChangeText={setPickupLocation} />
                    <InputField label="Return location" value={returnLocation} onChangeText={setReturnLocation} />
                    <View style={styles.chipWrap}>
                      {(selectedBooking.locations || []).slice(0, 6).map((location) => (
                        <TouchableOpacity key={location} style={styles.choiceChip} onPress={() => { setPickupLocation(location); setReturnLocation(location); }}>
                          <Text style={styles.choiceChipText}>{location}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>
                  <View style={styles.modifySummary}>
                    <AmountPill label="Vehicle" value={selectedBooking.carName} />
                    <AmountPill label="Current total" value={selectedBooking.totalLabel} />
                  </View>
                  </> : <View style={styles.modifySummary}>
                    <AmountPill label="Vehicle" value={selectedBooking.carName} />
                    <AmountPill label="Current total" value={selectedBooking.totalLabel} />
                  </View>}
                  <Text style={styles.detailsLine}>{inProgressRental ? "FairFares will reserve the added return window after approval, then show any extension amount for secure Stripe payment." : "Submitting a modification does not immediately charge or refund your card. FairFares reviews availability and any price difference before confirming the change."}</Text>
                  <InputField label="Notes for FairFares" value={modifyNote} onChangeText={setModifyNote} multiline placeholder="Tell us what changed." />
                  <View style={styles.inlineActions}>
                    <SecondaryButton label="Reset changes" onPress={() => {
                      setPickupLocation(selectedBooking.pickupLocation || "");
                      setReturnLocation(selectedBooking.returnLocation || "");
                      setPickupDate(selectedBooking.pickupDate || "");
                      setReturnDate(selectedBooking.returnDate || "");
                      setPickupTime(selectedBooking.pickupTime || "");
                      setReturnTime(selectedBooking.returnTime || "");
                      setModifyNote("");
                    }} />
                  </View>
                  <PrimaryButton label={busy ? "Saving..." : inProgressRental ? "Request rental extension" : "Submit modification request"} onPress={submitModification} disabled={busy} />
                </>
              ) : null}

              {selectedBooking && panelMode === "cancel" ? (
                <>
                  <View style={styles.greenNote}>
                    <Text style={styles.greenNoteTitle}>Cancellation approval required</Text>
                    <Text style={styles.greenNoteBody}>Eligible refunds return only to the original Stripe payment method. Any authorized security-deposit hold is released after cancellation is approved.</Text>
                  </View>
                  <Summary booking={selectedBooking} />
                  <Text style={styles.modalFieldLabel}>Cancellation reason</Text>
                  <View style={styles.chipWrap}>
                    {["Plans changed", "Found a better price", "Need a different vehicle", "Booked by mistake"].map((reason) => (
                      <TouchableOpacity key={reason} style={[styles.choiceChip, cancelReason === reason && styles.activeChoiceChip]} onPress={() => setCancelReason(reason)}>
                        <Text style={[styles.choiceChipText, cancelReason === reason && styles.activeChoiceChipText]}>{reason}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <Text style={styles.modalFieldLabel}>Refund destination</Text>
                  <View style={[styles.choiceChip, styles.activeChoiceChip]}>
                    <Text style={[styles.choiceChipText, styles.activeChoiceChipText]}>Original Stripe payment method</Text>
                  </View>
                  <InputField label="Optional note" value={cancelNote} onChangeText={setCancelNote} multiline placeholder="Add details for support" />
                  <View style={styles.refundBox}>
                    <Text style={styles.amountLabel}>Refund Amount (Est.)</Text>
                    <Text style={styles.refundAmount}>{selectedBooking.refund?.amountLabel || "$0.00"}</Text>
                    <Text style={styles.detailsLine}>{selectedBooking.refund?.note || "Admin will confirm refund details."}</Text>
                  </View>
                  <ToggleRow
                    label="I understand this sends the selected booking to admin for cancellation approval."
                    selected={cancelConfirmed}
                    onPress={() => setCancelConfirmed((value) => !value)}
                  />
                  <SecondaryButton label="Keep booking" onPress={() => setPanelMode(null)} />
                  <DangerButton label={busy ? "Sending..." : "Request cancellation"} onPress={submitCancellation} disabled={busy} />
                </>
              ) : null}

              {selectedBooking && panelMode === "documents" ? (
                <>
                  <View style={styles.greenNote}>
                    <Text style={styles.greenNoteTitle}>{selectedBooking.documentsLockedMessage || "Documents can be retrieved once pickup is completed."}</Text>
                  </View>
                  <InputField label="Send documents to" value={documentEmail} onChangeText={setDocumentEmail} placeholder="Email address" />
                  <Text style={styles.modalFieldLabel}>Choose booking documents</Text>
                  {(selectedBooking.documents || []).map((set) => (
                    <ChoiceRow
                      key={set.id}
                      label={`${set.statusLabel} - ${set.vehicle}`}
                      detail={`${set.dates}${set.locked ? " - Locked until pickup" : ""}`}
                      selected={(selectedDocumentSet?.id || 0) === set.id}
                      onPress={() => setSelectedDocumentSetId(set.id)}
                    />
                  ))}
                  <View style={styles.chipWrap}>
                    {["Invoice / Receipt", "Rental Agreement", "Taxes & Fees Breakdown"].map((name) => (
                      <TouchableOpacity key={name} style={[styles.choiceChip, selectedDocName === name && styles.activeChoiceChip]} onPress={() => setSelectedDocName(name)}>
                        <Text style={[styles.choiceChipText, selectedDocName === name && styles.activeChoiceChipText]}>{name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                  <View style={styles.documentBox}>
                    <Text style={styles.amountLabel}>{selectedDocument?.title || selectedDocName}</Text>
                    <Text style={styles.detailsLine}>{selectedDocument?.body || selectedBooking.invoiceNumber || "Documents are generated from admin booking records."}</Text>
                    <Text style={styles.detailsLine}>{selectedDocument?.status || (selectedDocumentSet?.locked ? selectedDocumentSet.lockMessage : "Ready when generated.")}</Text>
                  </View>
                  <PrimaryButton label={selectedBooking.invoiceUrl ? "Open invoice" : "Email rental documents"} onPress={sendDocuments} disabled={busy} />
                </>
              ) : null}

              {selectedBooking && panelMode === "pickupAcceptance" ? (
                <>
                  <View style={styles.greenNote}><Text style={styles.greenNoteTitle}>Review the pickup condition</Text><Text style={styles.greenNoteBody}>These staff-captured vehicle photos become the pickup record. Driver-license images remain private to FairFares staff.</Text></View>
                  <Summary booking={selectedBooking} />
                  <Text style={styles.sectionTitle}>Vehicle evidence</Text>
                  <View style={styles.pickupPhotoGrid}>
                    {[{ field: "pickup_front_image", label: "Front" }, { field: "pickup_back_image", label: "Rear" }, { field: "pickup_left_image", label: "Driver side" }, { field: "pickup_right_image", label: "Passenger side" }, { field: "pickup_odometer_image", label: "Odometer" }, { field: "pickup_fuel_image", label: "Fuel / charge" }, { field: "pickup_interior_front_image", label: "Front interior" }, { field: "pickup_interior_rear_image", label: "Rear / cargo" }].map(({ field, label }) => <View key={field} style={styles.pickupPhotoCard}><Image source={authenticatedAssetSource(rentalPickupEvidencePhotoUrl(selectedBooking.id, field))} style={styles.pickupPhoto} /><Text style={styles.pickupPhotoLabel}>{label}</Text></View>)}</View>
                  {selectedBooking.handoff?.pickupExistingDamageStatus === "RECORDED" ? <View style={styles.detailSection}><Text style={styles.sectionTitle}>Existing damage noted</Text><Text style={styles.detailsLine}>{selectedBooking.handoff?.pickupExistingDamageNotes || "Staff recorded existing vehicle condition."}</Text>{Array.from({ length: Math.min(10, Number(selectedBooking.handoff?.pickupExistingDamagePhotoCount || 0)) }, (_, index) => ({ field: `pickup_existing_damage_${index + 1}_image`, label: `Damage ${index + 1}` })).map(({ field, label }) => <View key={field} style={styles.pickupPhotoCard}><Image source={authenticatedAssetSource(rentalPickupEvidencePhotoUrl(selectedBooking.id, field))} style={styles.pickupPhoto} /><Text style={styles.pickupPhotoLabel}>{label}</Text></View>)}</View> : <View style={styles.detailSection}><Text style={styles.sectionTitle}>No existing damage noted</Text></View>}
                  <ToggleRow label="I reviewed the pickup condition and accept this vehicle record." selected={pickupAccepted} onPress={() => setPickupAccepted((value) => !value)} />
                  <InputField label="Your e-signature" value={pickupSignature} onChangeText={setPickupSignature} placeholder="Type your full name" />
                  <PrimaryButton label={busy ? "Saving..." : "Accept pickup condition"} onPress={acceptPickupCondition} disabled={busy} />
                </>
              ) : null}

              {selectedBooking && panelMode === "returnRecord" ? (
                <>
                  <View style={styles.greenNote}>
                    <Text style={styles.greenNoteTitle}>{selectedBooking.handoff?.returnReviewStatus === "CHARGES_PENDING" ? "Return review in progress" : "Return record"}</Text>
                    <Text style={styles.greenNoteBody}>{selectedBooking.handoff?.returnReviewStatus === "CHARGES_PENDING" ? "Staff recorded an issue. Your deposit remains on hold while FairFares reviews the evidence and any applicable charges." : "Staff completed the return inspection. Your deposit outcome is shown below."}</Text>
                  </View>
                  <Summary booking={selectedBooking} />
                  <View style={styles.detailSection}>
                    <Text style={styles.sectionTitle}>Return summary</Text>
                    <Text style={styles.detailsLine}>Returned: {selectedBooking.handoff?.actualReturnDate || selectedBooking.returnDate} at {selectedBooking.handoff?.actualReturnTime || selectedBooking.returnTime}</Text>
                    <Text style={styles.detailsLine}>Location: {selectedBooking.handoff?.actualReturnLocation || selectedBooking.returnLocation}</Text>
                    <Text style={styles.detailsLine}>Odometer: {selectedBooking.handoff?.returnOdometer || "Pending"}</Text>
                    <Text style={styles.detailsLine}>Fuel / charge: {selectedBooking.handoff?.returnFuelLevel || "Pending"}</Text>
                    <Text style={styles.detailsLine}>Keys / accessories: {(selectedBooking.handoff?.returnKeysConfirmed || "Pending").replaceAll("_", " ")}</Text>
                    <Text style={styles.detailsLine}>Cleanliness: {(selectedBooking.handoff?.returnCleanlinessStatus || "Pending").replaceAll("_", " ")}</Text>
                    <Text style={styles.detailsLine}>Smoking check: {(selectedBooking.handoff?.returnSmokingStatus || "Pending").replaceAll("_", " ")}</Text>
                    <Text style={styles.detailsLine}>Deposit: {selectedBooking.depositLabel || selectedBooking.handoff?.depositStatus || selectedBooking.depositStatus}</Text>
                  </View>
                  {(selectedBooking.handoff?.returnIssueTypes || []).length ? <View style={styles.detailSection}><Text style={styles.sectionTitle}>Items under review</Text><Text style={styles.detailsLine}>{(selectedBooking.handoff?.returnIssueTypes || []).map((item) => item.replaceAll("_", " ")).join(", ")}</Text><Text style={styles.detailsLine}>{selectedBooking.handoff?.returnIssueNotes || "Staff is reviewing the return evidence."}</Text></View> : null}
                  <Text style={styles.sectionTitle}>Return photos</Text>
                  <View style={styles.pickupPhotoGrid}>
                    {[{ field: "return_front_image", label: "Front" }, { field: "return_back_image", label: "Rear" }, { field: "return_left_image", label: "Driver side" }, { field: "return_right_image", label: "Passenger side" }, { field: "return_odometer_image", label: "Odometer" }, { field: "return_fuel_image", label: "Fuel / charge" }, { field: "return_interior_front_image", label: "Front interior" }, { field: "return_interior_rear_image", label: "Rear / cargo" }].map(({ field, label }) => <View key={field} style={styles.pickupPhotoCard}><Image source={authenticatedAssetSource(rentalPickupEvidencePhotoUrl(selectedBooking.id, field))} style={styles.pickupPhoto} /><Text style={styles.pickupPhotoLabel}>{label}</Text></View>)}
                    {Array.from({ length: Math.min(10, Number(selectedBooking.handoff?.returnDamagePhotoCount || 0)) }, (_, index) => ({ field: `return_damage_${index + 1}_image`, label: `Damage ${index + 1}` })).map(({ field, label }) => <View key={field} style={styles.pickupPhotoCard}><Image source={authenticatedAssetSource(rentalPickupEvidencePhotoUrl(selectedBooking.id, field))} style={styles.pickupPhoto} /><Text style={styles.pickupPhotoLabel}>{label}</Text></View>)}
                  </View>
                  <SecondaryButton label="Documents & receipt" onPress={() => setPanelMode("documents")} />
                  <SecondaryButton label="Contact support" onPress={() => setPanelMode("support")} />
                </>
              ) : null}

              {selectedBooking && panelMode === "details" ? (
                <>
                  <Text style={styles.sectionTitle}>Booking details</Text>
                  <Summary booking={selectedBooking} />
                  <View style={styles.greenNote}>
                    <Text style={styles.greenNoteTitle}>{selectedBooking.liveStatus?.title || selectedBooking.statusLabel}</Text>
                    <Text style={styles.greenNoteBody}>{selectedBooking.liveStatus?.body}</Text>
                  </View>
                  <View style={styles.detailSection}>
                    <Text style={styles.detailsLine}>Pickup: {selectedBooking.pickupDate} at {selectedBooking.pickupTime}</Text>
                    <Text style={styles.detailsLine}>{selectedBooking.pickupLocation}</Text>
                    <Text style={styles.detailsLine}>Return: {selectedBooking.returnDate} at {selectedBooking.returnTime}</Text>
                    <Text style={styles.detailsLine}>{selectedBooking.returnLocation}</Text>
                    <Text style={styles.detailsLine}>Payment: {selectedBooking.paymentLabel}</Text>
                    <Text style={styles.detailsLine}>Deposit: {selectedBooking.depositLabel || selectedBooking.depositStatus}</Text>
                    <Text style={styles.detailsLine}>Identity: {selectedBooking.handoff?.identityTitle || "Not requested"}</Text>
                    <Text style={styles.detailsLine}>{selectedBooking.liveStatus?.instructions}</Text>
                  </View>
                  <View style={styles.inlineActions}>
                    <SecondaryButton label="Support Center" onPress={() => setPanelMode("support")} />
                  </View>
                </>
              ) : null}

              {selectedBooking && panelMode === "support" ? (
                <>
                  <Text style={styles.policyCopy}>Create the same rental support ticket used by the web app. Urgent safety, pickup, lockout, or payment issues are escalated by priority.</Text>
                  <Summary booking={selectedBooking} />
                  <InputField label="Topic" value={supportTopic} onChangeText={setSupportTopic} />
                  <InputField label="Message" value={supportMessage} onChangeText={setSupportMessage} multiline placeholder="Tell us what you need help with." />
                  {(selectedBooking.supportTickets || []).length ? (
                    <View style={styles.detailSection}>
                      <Text style={styles.sectionTitle}>Recent support</Text>
                      {(selectedBooking.supportTickets || []).map((ticket) => (
                        <Text key={ticket.ticketId} style={styles.detailsLine}>{ticket.ticketId} - {ticket.status} - {ticket.topic}</Text>
                      ))}
                    </View>
                  ) : null}
                  <View style={styles.inlineActions}>
                    <PrimaryButton label={busy ? "Sending..." : "Create ticket"} onPress={() => submitSupportTicket(false)} disabled={busy} />
                    <DangerButton label="Urgent" onPress={() => submitSupportTicket(true)} disabled={busy} />
                  </View>
                </>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      <Modal visible={exportsInfoOpen} transparent animationType="fade" onRequestClose={() => setExportsInfoOpen(false)}>
        <View style={styles.exportsBackdrop}>
          <View style={styles.exportsModal}>
            <ScrollView contentContainerStyle={styles.exportsContent} showsVerticalScrollIndicator={false}>
              <View style={styles.exportsHeader}>
                <View style={styles.exportsHeaderCopy}>
                  <Text style={styles.exportsEyebrow}>Coming soon</Text>
                  <Text style={styles.exportsTitle}>Exports &amp; Imports</Text>
                </View>
                <TouchableOpacity accessibilityLabel="Close export and import information" style={styles.exportsClose} onPress={() => setExportsInfoOpen(false)}>
                  <Text style={styles.exportsCloseText}>×</Text>
                </TouchableOpacity>
              </View>
              <View style={styles.exportsImageFrame}>
                <Image source={appAssets.exportsImportsPromo} style={styles.exportsImage} resizeMode="contain" />
              </View>
              <Text style={styles.exportsLead}>We are exploring secure air, sea, and land shipping between India and international destinations.</Text>
              <View style={styles.exportsNotice}>
                <Text style={styles.exportsNoticeTitle}>Customs-accepted items only</Text>
                <Text style={styles.exportsBody}>Shipments would require item details and may need invoices, identity documents, permits, duties, or destination-specific paperwork. Final acceptance depends on customs, the carrier, and the destination country.</Text>
              </View>
              <Text style={styles.exportsSectionTitle}>Items commonly considered</Text>
              <Text style={styles.exportsBody}>• Clothing, books, household goods and personal belongings{`\n`}• Documents, gifts and packaged non-perishable products{`\n`}• Business samples, spare parts and approved commercial goods</Text>
              <Text style={styles.exportsSectionTitle}>Restricted or prohibited examples</Text>
              <Text style={styles.exportsBody}>Weapons, explosives, illegal substances, undeclared cash, hazardous chemicals, counterfeit goods, certain batteries, medicines, foods, plants, seeds and animal products may be restricted or prohibited.</Text>
              <Text style={styles.exportsFootnote}>This is an early service preview—not a quote or acceptance guarantee. Supported routes, item rules, pricing, insurance and customs requirements will be published before launch.</Text>
              <TouchableOpacity style={styles.exportsDone} onPress={() => setExportsInfoOpen(false)}>
                <Text style={styles.exportsDoneText}>Got it</Text>
              </TouchableOpacity>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

function ServiceSection({ title, tiles, compact }: { title: string; tiles: ServiceTile[]; compact?: boolean }) {
  const isLight = isLightAppearance(useColorScheme());
  return (
    <View style={styles.serviceSection}>
      <Text style={styles.serviceSectionTitle}>{title}</Text>
      <View style={styles.serviceTileGrid}>
        {tiles.map((tile) => (
          <TouchableOpacity
            key={tile.label}
            style={[styles.serviceTile, isLight && styles.serviceTileLight, compact && styles.compactServiceTile]}
            onPress={tile.onPress}
            disabled={!tile.onPress}
            activeOpacity={0.78}
          >
            {tile.badge ? (
              <View style={[styles.tileBadge, tile.badgeTone === "green" && styles.greenTileBadge]}>
                <Text style={styles.tileBadgeText}>{tile.badge}</Text>
              </View>
            ) : null}
            <View style={[styles.tileIconWell, isLight && styles.tileIconWellLight]}>
              {tile.profilePhotoUrl ? (
                <UserAvatar
                  photoUrl={tile.profilePhotoUrl}
                  style={[styles.serviceTileProfileAvatar, compact && styles.compactTileIcon]}
                  imageStyle={styles.serviceTileProfileAvatarImage}
                />
              ) : tile.icon ? (
                <Image source={tile.icon} style={[styles.serviceTileIcon, compact && styles.compactTileIcon, compact && isLight && styles.compactTileIconLight]} resizeMode="contain" />
              ) : (
                <Text style={[styles.serviceTileEmoji, compact && styles.compactTileEmoji]}>{tile.emoji}</Text>
              )}
            </View>
            <Text style={styles.serviceTileLabel} numberOfLines={1}>{tile.label}</Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

function panelTitle(mode: PanelMode) {
  if (mode === "modify") return "Modify reservation";
  if (mode === "cancel") return "Cancel reservation";
  if (mode === "documents") return "Invoice & documents";
  if (mode === "support") return "Support center";
  if (mode === "pickupAcceptance") return "Review pickup condition";
  return "Booking details";
}

function InputField({
  label,
  value,
  onChangeText,
  multiline,
  placeholder
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  multiline?: boolean;
  placeholder?: string;
}) {
  return (
    <View style={styles.inputGroup}>
      <Text style={styles.modalFieldLabel}>{label}</Text>
      <TextInput
        style={[styles.input, multiline && styles.multilineInput]}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor="rgba(255,255,255,0.48)"
        multiline={multiline}
      />
    </View>
  );
}

function PrimaryButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <TouchableOpacity style={[styles.panelButton, disabled && styles.disabledButton]} onPress={onPress} disabled={disabled} activeOpacity={0.82}>
      <Text style={styles.panelButtonText}>{label}</Text>
    </TouchableOpacity>
  );
}

function DangerButton({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <TouchableOpacity style={[styles.panelButton, styles.dangerButton, disabled && styles.disabledButton]} onPress={onPress} disabled={disabled} activeOpacity={0.82}>
      <Text style={styles.panelButtonText}>{label}</Text>
    </TouchableOpacity>
  );
}

function SecondaryButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.secondaryButton} onPress={onPress} activeOpacity={0.82}>
      <Text style={styles.secondaryButtonText}>{label}</Text>
    </TouchableOpacity>
  );
}

function Summary({ booking }: { booking: RentalServiceBooking }) {
  return (
    <View style={styles.summaryBox}>
      <Text style={styles.detailsCar}>{booking.carName}</Text>
      <Text style={styles.detailsLine}>Booking: {booking.id}</Text>
      <Text style={styles.detailsLine}>Status: {booking.statusLabel}</Text>
      <Text style={styles.detailsLine}>Payment: {booking.paymentLabel}</Text>
    </View>
  );
}

function AmountPill({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.amountPill}>
      <Text style={styles.amountLabel}>{label}</Text>
      <Text style={styles.amountValue}>{value}</Text>
    </View>
  );
}

function ChoiceRow({
  label,
  detail,
  selected,
  onPress
}: {
  label: string;
  detail: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity style={[styles.choiceRow, selected && styles.selectedChoiceRow]} onPress={onPress} activeOpacity={0.82}>
      <View style={styles.radioDot}>{selected ? <View style={styles.radioDotInner} /> : null}</View>
      <View style={styles.choiceRowCopy}>
        <Text style={styles.choiceRowLabel}>{label}</Text>
        <Text style={styles.choiceRowDetail}>{detail}</Text>
      </View>
    </TouchableOpacity>
  );
}

function ToggleRow({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.toggleRow} onPress={onPress} activeOpacity={0.82}>
      <View style={[styles.checkbox, selected && styles.checkedBox]}>{selected ? <Text style={styles.checkText}>✓</Text> : null}</View>
      <Text style={styles.toggleText}>{label}</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.bg
  },
  content: {
    padding: 14,
    paddingBottom: 116,
    gap: 16
  },
  header: {
    gap: 6
  },
  servicesTitle: {
    color: theme.colors.text,
    ...theme.typography.screenTitle
  },
  serviceSection: {
    gap: 14
  },
  serviceSectionTitle: {
    color: theme.colors.text,
    ...theme.typography.sectionTitle
  },
  serviceTileGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 14
  },
  serviceTile: {
    width: "48%",
    minHeight: 104,
    borderRadius: 18,
    backgroundColor: theme.colors.panel,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.10)",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingTop: 16,
    paddingBottom: 12,
    position: "relative",
    shadowColor: "#000000",
    shadowOpacity: 0.28,
    shadowRadius: 13,
    shadowOffset: { width: 0, height: 7 },
    elevation: 7
  },
  serviceTileLight: { backgroundColor: "#ffffff", borderColor: "#e1e5e8", shadowColor: "#19362e", shadowOpacity: 0.14, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 5 },
  compactServiceTile: {
    minHeight: 96
  },
  serviceTileIcon: {
    width: 38,
    height: 38
  },
  tileIconWell: { width: 54, height: 54, borderRadius: 18, alignItems: "center", justifyContent: "center", marginBottom: 9, backgroundColor: "rgba(255,255,255,0.07)", borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(255,255,255,0.10)" },
  tileIconWellLight: { backgroundColor: "#f4f7f6", borderColor: "#e4ebe8", shadowColor: "#24473b", shadowOpacity: 0.08, shadowRadius: 5, shadowOffset: { width: 0, height: 2 }, elevation: 2 },
  serviceTileProfileAvatar: {
    width: 38,
    height: 38,
    borderRadius: 19,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(236,190,103,0.72)",
  },
  serviceTileProfileAvatarImage: {
    width: "100%",
    height: "100%",
  },
  compactTileIcon: {
    width: 36,
    height: 36
  },
  compactTileIconLight: { tintColor: "#176b4a" },
  serviceTileEmoji: {
    fontSize: 30
  },
  compactTileEmoji: {
    fontSize: 27
  },
  serviceTileLabel: {
    color: theme.colors.soft,
    ...theme.typography.cardTitle,
    textAlign: "center"
  },
  tileBadge: {
    position: "absolute",
    top: -10,
    alignSelf: "center",
    minWidth: 44,
    minHeight: 27,
    borderRadius: 9,
    backgroundColor: "#ff2d16",
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 7,
    zIndex: 2,
    shadowColor: "#000",
    shadowOpacity: 0.18,
    shadowRadius: 5,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4
  },
  greenTileBadge: {
    backgroundColor: theme.colors.brand
  },
  exportsBackdrop: { flex: 1, backgroundColor: "#020805", padding: 18, alignItems: "center", justifyContent: "center" },
  exportsModal: { width: "100%", maxWidth: 560, height: "88%", borderRadius: 22, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "#071a12" },
  exportsContent: { padding: 18, gap: 13 },
  exportsHeader: { flexDirection: "row", alignItems: "center", gap: 10 },
  exportsHeaderCopy: { flex: 1, minWidth: 0 },
  exportsEyebrow: { color: "#ffc329", fontSize: 11, lineHeight: 14, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.7 },
  exportsTitle: { color: "#f8fafc", fontSize: 22, lineHeight: 27, fontWeight: "700" },
  exportsClose: { width: 38, height: 38, borderRadius: 19, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.08)" },
  exportsCloseText: { color: "#f8fafc", fontSize: 28, lineHeight: 30 },
  exportsImageFrame: { width: "100%", aspectRatio: 1936 / 813, borderRadius: 12, overflow: "hidden", backgroundColor: "#06351f" },
  exportsImage: { width: "100%", height: "100%" },
  exportsLead: { color: "#f8fafc", fontSize: 15, lineHeight: 22 },
  exportsNotice: { borderRadius: 14, padding: 13, gap: 5, backgroundColor: "rgba(255,190,0,0.10)", borderWidth: 1, borderColor: "rgba(255,190,0,0.38)" },
  exportsNoticeTitle: { color: "#ffc329", fontSize: 15, lineHeight: 19, fontWeight: "700" },
  exportsSectionTitle: { color: "#f8fafc", fontSize: 15, lineHeight: 19, fontWeight: "700", marginTop: 2 },
  exportsBody: { color: "#cbd5e1", fontSize: 13, lineHeight: 20 },
  exportsFootnote: { color: "#94a3b8", fontSize: 12, lineHeight: 18, borderTopWidth: 1, borderTopColor: "rgba(255,255,255,0.12)", paddingTop: 12 },
  exportsDone: { minHeight: 46, borderRadius: theme.radius.pill, backgroundColor: "#f3b900", alignItems: "center", justifyContent: "center", paddingHorizontal: 18 },
  exportsDoneText: { color: "#07150e", fontSize: 15, lineHeight: 19, fontWeight: "800" },
  tileBadgeText: {
    color: theme.colors.text,
    fontSize: 13,
    fontWeight: "900"
  },
  sectionDivider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 0,
    marginVertical: 4,
    backgroundColor: theme.colors.line
  },
  backButton: {
    alignSelf: "flex-start",
    minHeight: 38,
    borderRadius: theme.radius.pill,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    backgroundColor: "rgba(255,255,255,0.07)",
    justifyContent: "center",
    paddingHorizontal: 13
  },
  backButtonText: {
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: "900"
  },
  eyebrow: {
    color: theme.colors.accent,
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 2,
    textTransform: "uppercase"
  },
  title: {
    color: theme.colors.text,
    ...theme.typography.screenTitle
  },
  subtitle: {
    color: theme.colors.muted,
    ...theme.typography.body
  },
  bookingPanel: {
    ...theme.depth.card,
    padding: 14,
    gap: 10
  },
  fieldLabel: {
    color: theme.colors.muted,
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 0.8,
    textTransform: "uppercase"
  },
  modalFieldLabel: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "900",
    letterSpacing: 0.8,
    textTransform: "uppercase"
  },
  bookingSelect: {
    minHeight: 58,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "rgba(255,255,255,0.07)",
    paddingHorizontal: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  bookingSelectText: {
    flex: 1,
    gap: 4
  },
  bookingTitle: {
    color: theme.colors.text,
    ...theme.typography.cardTitle
  },
  bookingMeta: {
    color: theme.colors.muted,
    ...theme.typography.caption
  },
  chevron: {
    color: theme.colors.accent,
    fontSize: 13,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  bookingMenu: {
    borderRadius: 18,
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)"
  },
  bookingOption: {
    padding: 13,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderBottomWidth: 1,
    borderBottomColor: "rgba(255,255,255,0.08)",
    gap: 4
  },
  selectedBookingOption: {
    backgroundColor: "rgba(80,124,255,0.28)"
  },
  bookingOptionTitle: {
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: "900"
  },
  bookingOptionMeta: {
    color: theme.colors.muted,
    fontSize: 12,
    fontWeight: "800"
  },
  emptyText: {
    color: theme.colors.muted,
    fontSize: 14,
    fontWeight: "800",
    padding: 14
  },
  nextStepCard: { borderRadius: 22, borderWidth: 1, borderColor: "rgba(24,184,132,0.48)", backgroundColor: "rgba(24,184,132,0.10)", padding: 16, gap: 9, marginBottom: 16 },
  nextStepEyebrow: { color: theme.colors.brand, fontSize: 11, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.7 },
  nextStepTitle: { color: theme.colors.text, fontSize: 18, fontWeight: "900" },
  nextStepCopy: { color: theme.colors.muted, fontSize: 13, fontWeight: "700", lineHeight: 19 },
  moreOptionsTitle: { color: theme.colors.muted, fontSize: 12, fontWeight: "900", textTransform: "uppercase", letterSpacing: 0.7, marginBottom: 10 },
  actionGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "space-between",
    rowGap: 14
  },
  actionButton: {
    width: "48%",
    minHeight: 116,
    ...theme.depth.card,
    paddingHorizontal: 12,
    paddingVertical: 15,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    shadowOpacity: 0
  },
  primaryAction: {
    backgroundColor: theme.colors.accent,
    borderColor: "rgba(255,255,255,0.26)",
    shadowColor: theme.colors.accent,
    shadowOpacity: 0.52
  },
  paymentCard: { marginTop: 16, borderRadius: 22, borderWidth: 1, borderColor: "rgba(80,124,255,0.45)", backgroundColor: "#101827", padding: 16, gap: 12 },
  paymentHeader: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 12 },
  paymentHeaderCopy: { flex: 1, gap: 4 },
  paymentEyebrow: { color: "#8fb0ff", fontSize: 11, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.7 },
  paymentTitle: { color: "#f8fafc", fontSize: 18, fontWeight: "800" },
  paymentAmount: { color: "#4ade80", fontSize: 17, fontWeight: "800" },
  paymentCopy: { color: "#94a3b8", fontSize: 13, fontWeight: "600", lineHeight: 19 },
  paymentButton: { minHeight: 48, borderRadius: 15, backgroundColor: theme.colors.blue, alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  paymentButtonText: { color: "#fff", fontSize: 14, fontWeight: "800", textAlign: "center" },
  depositButton: { minHeight: 48, borderRadius: 15, borderWidth: 1, borderColor: "#4ade80", backgroundColor: "rgba(34,197,94,0.10)", alignItems: "center", justifyContent: "center", paddingHorizontal: 14 },
  depositButtonText: { color: "#86efac", fontSize: 14, fontWeight: "800", textAlign: "center" },
  depositLocked: { color: "#aab2c0", fontSize: 12, fontWeight: "600", lineHeight: 18 },
  depositReady: { borderRadius: 15, backgroundColor: "rgba(34,197,94,0.12)", padding: 12, gap: 4 },
  depositReadyTitle: { color: "#86efac", fontSize: 14, fontWeight: "800" },
  actionIcon: {
    width: 36,
    height: 36
  },
  actionLabel: {
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: "900",
    textAlign: "center"
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.72)",
    justifyContent: "center",
    padding: 18
  },
  detailsCard: {
    maxHeight: "88%",
    borderRadius: 28,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "rgba(17,24,39,0.96)",
    padding: 18,
    gap: 14
  },
  detailsHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12
  },
  detailsTitle: {
    color: "#f8fafc",
    flex: 1,
    fontSize: 21,
    fontWeight: "900"
  },
  closeButton: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center"
  },
  closeText: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "900"
  },
  panelContent: {
    gap: 12,
    paddingBottom: 4
  },
  policyCopy: {
    color: "#cbd5e1",
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 20
  },
  inputGroup: {
    flex: 1,
    gap: 7
  },
  input: {
    minHeight: 54,
    borderRadius: 17,
    backgroundColor: "rgba(255,255,255,0.08)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "800",
    paddingHorizontal: 14
  },
  multilineInput: {
    minHeight: 96,
    paddingTop: 14,
    textAlignVertical: "top"
  },
  summaryBox: {
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.07)",
    padding: 14,
    gap: 6
  },
  detailsCar: {
    color: "#f8fafc",
    fontSize: 20,
    fontWeight: "900"
  },
  detailsLine: {
    color: "#94a3b8",
    fontSize: 14,
    fontWeight: "700",
    lineHeight: 20
  },
  detailSection: {
    gap: 8,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 14
  },
  twoColumn: {
    flexDirection: "row",
    gap: 10
  },
  sectionTitle: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "900"
  },
  amountGrid: {
    flexDirection: "row",
    gap: 10,
    marginTop: 8
  },
  amountPill: {
    flex: 1,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.07)",
    padding: 12,
    gap: 4
  },
  amountLabel: {
    color: "#94a3b8",
    fontSize: 11,
    fontWeight: "900",
    textTransform: "uppercase"
  },
  amountValue: {
    color: "#f8fafc",
    fontSize: 16,
    fontWeight: "900"
  },
  modifySummary: {
    flexDirection: "row",
    gap: 10
  },
  choiceRow: {
    minHeight: 70,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12
  },
  selectedChoiceRow: {
    borderColor: theme.colors.blue,
    backgroundColor: "rgba(80,124,255,0.18)"
  },
  radioDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.64)",
    alignItems: "center",
    justifyContent: "center"
  },
  radioDotInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: theme.colors.blue
  },
  choiceRowCopy: {
    flex: 1,
    gap: 4
  },
  choiceRowLabel: {
    color: "#f8fafc",
    fontSize: 15,
    fontWeight: "900"
  },
  choiceRowDetail: {
    color: "#94a3b8",
    fontSize: 12,
    fontWeight: "800",
    lineHeight: 16
  },
  chipWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  choiceChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "rgba(255,255,255,0.05)",
    paddingHorizontal: 12,
    paddingVertical: 9
  },
  activeChoiceChip: {
    backgroundColor: "#f8fafc",
    borderColor: "#f8fafc"
  },
  choiceChipText: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900"
  },
  activeChoiceChipText: {
    color: "#05070d"
  },
  toggleRow: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10
  },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.5)",
    alignItems: "center",
    justifyContent: "center"
  },
  checkedBox: {
    backgroundColor: theme.colors.blue,
    borderColor: theme.colors.blue
  },
  checkText: {
    color: "#ffffff",
    fontWeight: "900"
  },
  toggleText: {
    color: "#f8fafc",
    flex: 1,
    fontSize: 14,
    fontWeight: "800",
    lineHeight: 19
  },
  greenNote: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(74,222,128,0.28)",
    backgroundColor: "rgba(34,197,94,0.12)",
    padding: 14,
    gap: 4
  },
  greenNoteTitle: {
    color: "#bbf7d0",
    fontSize: 15,
    fontWeight: "900"
  },
  greenNoteBody: {
    color: "#dcfce7",
    fontSize: 13,
    fontWeight: "700",
    lineHeight: 18
  },
  refundBox: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 14,
    gap: 5
  },
  refundAmount: {
    color: "#4ade80",
    fontSize: 24,
    fontWeight: "900"
  },
  photoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  photoButton: { width: "48%", minHeight: 74, borderRadius: 16, borderWidth: 1, borderColor: "rgba(255,255,255,0.18)", backgroundColor: "rgba(255,255,255,0.05)", alignItems: "center", justifyContent: "center", gap: 4, padding: 8 },
  photoButtonDone: { borderColor: "#4ade80", backgroundColor: "rgba(34,197,94,0.14)" },
  photoButtonIcon: { color: "#4ade80", fontSize: 22, fontWeight: "900" },
  photoButtonText: { color: "#f8fafc", fontSize: 12, fontWeight: "800", textAlign: "center" },
  detailTabs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8
  },
  detailTab: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.14)",
    paddingHorizontal: 12,
    paddingVertical: 9,
    backgroundColor: "rgba(255,255,255,0.05)"
  },
  activeDetailTab: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent
  },
  detailTabText: {
    color: "#f8fafc",
    fontSize: 12,
    fontWeight: "900"
  },
  activeDetailTabText: {
    color: "#ffffff"
  },
  countdownRow: {
    flexDirection: "row",
    gap: 8
  },
  documentBox: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.12)",
    backgroundColor: "rgba(255,255,255,0.05)",
    padding: 14,
    gap: 6
  },
  inlineActions: {
    flexDirection: "row",
    gap: 10,
    flexWrap: "wrap"
  },
  panelButton: {
    minHeight: 54,
    borderRadius: 18,
    backgroundColor: theme.colors.blue,
    paddingHorizontal: 18,
    alignItems: "center",
    justifyContent: "center",
    flex: 1
  },
  dangerButton: {
    backgroundColor: theme.colors.accent
  },
  disabledButton: {
    opacity: 0.58
  },
  panelButtonText: {
    color: "#ffffff",
    fontSize: 15,
    fontWeight: "900"
  },
  secondaryButton: {
    minHeight: 48,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.16)",
    backgroundColor: "rgba(255,255,255,0.07)",
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
    flex: 1
  },
  secondaryButtonText: {
    color: "#f8fafc",
    fontSize: 14,
    fontWeight: "900"
  },
  pickupPhotoGrid: { flexDirection: "row", flexWrap: "wrap", gap: 10 },
  pickupPhotoCard: { width: "47%", borderRadius: 12, overflow: "hidden", backgroundColor: theme.colors.panel2, borderWidth: 1, borderColor: theme.colors.line },
  pickupPhoto: { width: "100%", aspectRatio: 1.15, backgroundColor: theme.colors.panel2 },
  pickupPhotoLabel: { color: theme.colors.text, fontSize: 12, fontWeight: "700", padding: 8 }

});
