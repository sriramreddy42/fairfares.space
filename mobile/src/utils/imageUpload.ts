import * as ImageManipulator from "expo-image-manipulator";
import * as ImagePicker from "expo-image-picker";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system/legacy";
import Constants from "expo-constants";
import { createVideoPlayer } from "expo-video";
import { Alert, Platform } from "react-native";
import { FairFaresCrypto } from "../../modules/fairfares-crypto/src";
import { manipulateImageSafely } from "./imageManipulation";

// The thumbnail stays inside the per-device end-to-end encrypted descriptor;
// it is never stored as a public image. Start at a useful chat-bubble
// resolution and progressively reduce it only when a detailed frame would
// exceed the encrypted-envelope allowance. Fine text in screenshots needs a
// larger preview than ordinary photos, so use the native-safe 32 KB ceiling.
const CHAT_THUMBNAIL_MAX_BYTES = 32_000;
const IS_EXPO_GO = Constants.appOwnership === "expo";
let mediaLibraryPickerActive = false;
function isDetachedAndroidPicker(error: unknown): boolean {
  if (Platform.OS !== "android") return false;
  const candidates: unknown[] = [error];
  const visited = new Set<unknown>();
  while (candidates.length) {
    const candidate = candidates.shift();
    if (candidate == null || visited.has(candidate)) continue;
    visited.add(candidate);
    if (/unregistered\s+ActivityResultLauncher/i.test(String(candidate))) return true;
    if (typeof candidate === "object") {
      const record = candidate as Record<string, unknown>;
      candidates.push(record.message, record.stack, record.cause, record.nativeStackAndroid, record.userInfo);
      try {
        if (/unregistered\s+ActivityResultLauncher/i.test(JSON.stringify(record))) return true;
      } catch {
        // Native error objects can be cyclic; the explicit fields above still
        // cover Expo's Error and CodedError shapes.
      }
    }
  }
  return false;
}

async function launchAndroidMediaProvider(options: ImagePicker.ImagePickerOptions): Promise<ImagePicker.ImagePickerResult> {
  const requestedMedia = Array.isArray(options.mediaTypes) ? options.mediaTypes : [options.mediaTypes];
  const acceptsVideo = requestedMedia.includes("videos");
  const fallback = await DocumentPicker.getDocumentAsync({
    type: acceptsVideo ? ["image/*", "video/*"] : "image/*",
    multiple: Boolean(options.allowsMultipleSelection),
    copyToCacheDirectory: true
  });
  if (fallback.canceled) return { canceled: true, assets: null };
  return {
    canceled: false,
    assets: fallback.assets.map((asset) => {
      const videoByName = /\.(?:mp4|mov|m4v|webm|3gp|mkv)$/i.test(asset.name || "");
      const isVideo = asset.mimeType?.startsWith("video/") || (!asset.mimeType && videoByName);
      return {
        uri: asset.uri,
        width: 0,
        height: 0,
        type: isVideo ? "video" as const : "image" as const,
        fileName: asset.name,
        fileSize: asset.size,
        mimeType: asset.mimeType || (isVideo ? "video/mp4" : "image/jpeg")
      };
    })
  };
}

async function launchPrivateMediaPicker(options: ImagePicker.ImagePickerOptions): Promise<ImagePicker.ImagePickerResult> {
  // A fast double tap can otherwise attempt to present two PHPicker/activity
  // controllers at once. Treat the duplicate tap like a cancellation instead
  // of leaking a native presentation error into the upload UI.
  if (mediaLibraryPickerActive) return { canceled: true, assets: null };
  mediaLibraryPickerActive = true;
  try {
    // Expo Image Picker's Android ActivityResultLauncher can become detached
    // after activity recreation, navigation, or an over-the-air JS reload.
    // Android's system document/photo provider owns its launcher lifecycle and
    // grants access only to selected files, so use it as the primary path.
    if (Platform.OS === "android") return await launchAndroidMediaProvider(options);
    try {
      return await ImagePicker.launchImageLibraryAsync(options);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      // PHPicker normally needs no broad library permission. A few iOS
      // versions/devices can nevertheless route through the legacy picker
      // after permission state or an app upgrade changes. Recover once by
      // requesting access instead of surfacing a dead-end native error.
      if (isDetachedAndroidPicker(error)) {
        return await launchAndroidMediaProvider(options);
      }
      if (Platform.OS !== "ios" || !/permission|photo(?: library)? access|rejected/i.test(reason)) throw error;
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync(false);
      if (permission.granted || permission.accessPrivileges === "limited") {
        return await ImagePicker.launchImageLibraryAsync(options);
      }
      throw new Error("PHOTO_LIBRARY_SETTINGS_REQUIRED");
    }
  } finally {
    mediaLibraryPickerActive = false;
  }
}

function decodedBase64Size(value: string) {
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor(value.length * 3 / 4) - padding);
}

export async function createLightweightChatThumbnail(uri: string) {
  let width = 720;
  let quality = 0.88;
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const thumbnail = await manipulateImageSafely(uri, width, {
      base64: true,
      compress: quality,
      format: ImageManipulator.SaveFormat.JPEG
    });
    try {
      const base64 = thumbnail.base64 || "";
      if (base64 && decodedBase64Size(base64) <= CHAT_THUMBNAIL_MAX_BYTES) return base64;
    } finally {
      if (Platform.OS !== "web" && thumbnail.uri && thumbnail.uri !== uri) {
        await FileSystem.deleteAsync(thumbnail.uri, { idempotent: true }).catch(() => undefined);
      }
    }
    width = Math.max(192, Math.round(width * 0.88));
    quality = Math.max(0.48, quality - 0.055);
  }
  // A thumbnail is an optimization, never a reason to block the attachment.
  return "";
}

export async function createLightweightVideoThumbnail(uri: string) {
  // Expo Go is a generic native host and does not provide a stable lifecycle
  // for expo-video SharedRef thumbnail extraction on every iOS runtime. Keep
  // video selection usable there; embedded thumbnails are generated by the
  // linked native module in FairFares development and production builds.
  if (Platform.OS === "web" || IS_EXPO_GO) return "";
  const nativeThumbnail = await FairFaresCrypto.generateVideoThumbnail(uri, CHAT_THUMBNAIL_MAX_BYTES).catch(() => "");
  if (nativeThumbnail) return nativeThumbnail;
  if (Platform.OS === "ios") {
    // Thumbnail extraction is optional. Never fall through to an expo-video
    // player on iOS: creating a SharedRef player while the picker-owned asset
    // is being handed across JSI can abort the process (rather than throw),
    // especially for larger files or codecs without an early decodable frame.
    // The composer and message bubble already provide a safe placeholder.
    return nativeThumbnail;
  }
  const player = createVideoPlayer(uri);
  let frames: Awaited<ReturnType<typeof player.generateThumbnailsAsync>> = [];
  try {
    // The native player decodes only a small frame near the start. Passing the
    // resulting SharedRef straight to ImageManipulator avoids a full video read
    // or a JS pixel-buffer copy.
    // Some encoders have no decodable sample at 100 ms. Try the first frame,
    // then two nearby timestamps instead of treating that codec detail as a
    // thumbnail failure.
    for (const time of [0, 0.1, 1]) {
      try {
        frames = await player.generateThumbnailsAsync(time, { maxWidth: 640, maxHeight: 640 });
        if (frames[0]) break;
      } catch {
        frames.forEach((candidate) => candidate.release());
        frames = [];
      }
    }
    const frame = frames[0];
    if (!frame) return "";
    let width = 720;
    let quality = 0.88;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      const context = ImageManipulator.ImageManipulator.manipulate(frame);
      let rendered: Awaited<ReturnType<typeof context.renderAsync>> | undefined;
      let savedUri = "";
      try {
        rendered = await context.resize({ width }).renderAsync();
        const saved = await rendered.saveAsync({
          base64: true,
          compress: quality,
          format: ImageManipulator.SaveFormat.JPEG
        });
        savedUri = saved.uri;
        const base64 = saved.base64 || "";
        if (base64 && decodedBase64Size(base64) <= CHAT_THUMBNAIL_MAX_BYTES) return base64;
      } finally {
        rendered?.release();
        context.release();
        if (savedUri) await FileSystem.deleteAsync(savedUri, { idempotent: true }).catch(() => undefined);
      }
      width = Math.max(192, Math.round(width * 0.88));
      quality = Math.max(0.48, quality - 0.055);
    }
    return "";
  } finally {
    frames.forEach((frame) => frame.release());
    player.release();
  }
}

function preferredImageEncoding() {
  const webp = Platform.OS !== "ios";
  return {
    format: webp ? ImageManipulator.SaveFormat.WEBP : ImageManipulator.SaveFormat.JPEG,
    extension: webp ? "webp" : "jpg",
    mimeType: webp ? "image/webp" : "image/jpeg"
  };
}

type PreparedChatMedia = {
  imagePrepared?: boolean;
  uri: string;
  blob?: Blob;
  name: string;
  mimeType: string;
  size: number;
  thumbnailBase64: string;
  imageWidth?: number;
  imageHeight?: number;
  pickerAssetId?: string;
  ownedCacheFile: boolean;
  kind: "IMAGE" | "VIDEO";
};

// The picker can return the original image immediately so the review surface
// opens without waiting for resize/compression. `preparation` resolves to the
// encrypted-upload-safe derivative and is intentionally omitted from the
// final attachment descriptor.
export type PickedChatMedia = PreparedChatMedia & {
  preparation?: Promise<PreparedChatMedia>;
  cancelPreparation?: () => void;
};

async function compressedUpload(asset: ImagePicker.ImagePickerAsset, index: number, prefix: string, maxWidth: number, quality: number, maxBytes = 0) {
  const encoding = preferredImageEncoding();
  let currentWidth = maxWidth;
  let currentQuality = quality;
  let best = {
    uri: asset.uri,
    blob: undefined as Blob | undefined,
    size: Number(asset.fileSize || 0)
  };
  for (let attempt = 0; attempt < 5; attempt += 1) {
    // Android's Storage Access Framework does not always report dimensions.
    // Unknown dimensions must be treated as potentially full-resolution;
    // otherwise fallback-selected camera photos bypass resizing entirely.
    const actions = !asset.width || asset.width > currentWidth ? [{ resize: { width: currentWidth } }] : [];
    const compressed = await manipulateImageSafely(asset.uri, actions.length ? currentWidth : null, {
      base64: false,
      compress: currentQuality,
      format: encoding.format
    });
    const blob = Platform.OS === "web" ? await fetch(compressed.uri).then((response) => response.blob()) : undefined;
    const info = Platform.OS === "web" ? null : await FileSystem.getInfoAsync(compressed.uri);
    const previousGeneratedUri = best.uri !== asset.uri ? best.uri : "";
    best = {
      uri: compressed.uri,
      blob,
      size: blob?.size || (info?.exists && "size" in info ? Number(info.size || 0) : 0)
    };
    if (Platform.OS !== "web" && previousGeneratedUri && previousGeneratedUri !== best.uri) {
      await FileSystem.deleteAsync(previousGeneratedUri, { idempotent: true }).catch(() => undefined);
    }
    if (!maxBytes || best.size <= maxBytes || currentWidth <= 720) break;
    currentWidth = Math.max(720, Math.round(currentWidth * 0.82));
    currentQuality = Math.max(0.42, currentQuality - 0.1);
  }
  const thumbnailBase64 = await createLightweightChatThumbnail(best.uri).catch(() => "");
  return {
    uri: best.uri,
    blob: best.blob,
    name: `${prefix}-${Date.now()}-${index + 1}.${encoding.extension}`,
    mimeType: encoding.mimeType,
    size: best.size,
    imageWidth: Number(asset.width || 0),
    imageHeight: Number(asset.height || 0),
    thumbnailBase64,
    ownedCacheFile: Platform.OS !== "web",
    imagePrepared: true,
    kind: "IMAGE" as const
  };
}

export async function prepareSavedChatImage(media: { uri: string; size: number; imageWidth?: number; imageHeight?: number }) {
  return compressedUpload({ uri: media.uri, fileSize: media.size, width: media.imageWidth || 0, height: media.imageHeight || 0 }, 0, "chitthi", 1280, 0.62, 350_000);
}

export async function pickCompressedImages(limit = 4, maxWidth = 1280, quality = 0.72) {
  const remaining = Math.max(1, Math.min(limit, 4));
  // The system photo picker grants access only to the items the user selects.
  // It does not require broad Photo Library permission on supported iOS and
  // Android versions. Requesting that permission first incorrectly locked out
  // people who had denied full-library access even though the private picker
  // remained available.
  const result = await launchPrivateMediaPicker({
    allowsMultipleSelection: remaining > 1,
    base64: false,
    mediaTypes: ["images"],
    quality,
    selectionLimit: remaining
  });
  if (result.canceled) {
    return [];
  }
  const images: string[] = [];
  for (const asset of result.assets.slice(0, remaining)) {
    const encoding = preferredImageEncoding();
    let currentWidth = maxWidth;
    let currentQuality = quality;
    let accepted = "";
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const actions = !asset.width || asset.width > currentWidth ? [{ resize: { width: currentWidth } }] : [];
      const compressed = await manipulateImageSafely(asset.uri, actions.length ? currentWidth : null, {
        base64: true,
        compress: currentQuality,
        format: encoding.format
      });
      try {
        const candidate = compressed.base64 ? `data:${encoding.mimeType};base64,${compressed.base64}` : "";
        // Stay below the server's 2.5M-character ceiling with room for form
        // encoding and request metadata. This makes group/profile uploads
        // deterministic even for high-detail photos from the SAF fallback.
        if (candidate && candidate.length <= 2_300_000) {
          accepted = candidate;
          break;
        }
      } finally {
        if (Platform.OS !== "web" && compressed.uri && compressed.uri !== asset.uri) {
          await FileSystem.deleteAsync(compressed.uri, { idempotent: true }).catch(() => undefined);
        }
      }
      currentWidth = Math.max(360, Math.round(currentWidth * 0.78));
      currentQuality = Math.max(0.36, currentQuality - 0.1);
    }
    if (!accepted) throw new Error("This image could not be reduced to a safe upload size. Choose a smaller photo.");
    images.push(accepted);
  }
  return images;
}

/** A small, camera-only data URL for private identity-review evidence. */
export async function takeCompressedCameraImage(maxWidth = 1280, quality = 0.72) {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error(permission.canAskAgain ? "Allow camera access to take a selfie." : "CAMERA_SETTINGS_REQUIRED");
  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    allowsEditing: false,
    base64: false,
    quality,
  });
  if (result.canceled || !result.assets.length) return "";
  const asset = result.assets[0];
  const encoding = preferredImageEncoding();
  let width = maxWidth;
  let compression = quality;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const image = await manipulateImageSafely(asset.uri, !asset.width || asset.width > width ? width : null, {
      base64: true,
      compress: compression,
      format: encoding.format,
    });
    try {
      const value = image.base64 ? `data:${encoding.mimeType};base64,${image.base64}` : "";
      if (value && value.length <= 2_300_000) return value;
    } finally {
      if (Platform.OS !== "web" && image.uri && image.uri !== asset.uri) {
        await FileSystem.deleteAsync(image.uri, { idempotent: true }).catch(() => undefined);
      }
    }
    width = Math.max(360, Math.round(width * 0.78));
    compression = Math.max(0.36, compression - 0.1);
  }
  throw new Error("This selfie could not be reduced to a safe upload size. Please retake it.");
}

export type CommunityVideoFile = { uri: string; name: string; mimeType: string; temporary?: boolean };

/** Select the original video without a picker-side transcode. */
export async function pickCommunityVideo(): Promise<CommunityVideoFile | null> {
  const result = await launchPrivateMediaPicker({
    allowsMultipleSelection: false,
    base64: false,
    mediaTypes: ["videos"],
    selectionLimit: 1,
    // Re-encoding here makes the native picker appear frozen for large clips.
    // Upload the original file and show upload progress in the composer.
    videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
  });
  if (result.canceled || !result.assets.length) return null;
  const asset = result.assets[0];
  const mimeType = asset.mimeType === "video/quicktime" || asset.mimeType === "video/webm" ? asset.mimeType : "video/mp4";
  const name = asset.fileName || `fairfares-video.${mimeType === "video/quicktime" ? "mov" : mimeType === "video/webm" ? "webm" : "mp4"}`;
  return { uri: asset.uri, name, mimeType };
}

/**
 * Community posts always render in a mixed SDR/HDR feed. Re-export iOS clips
 * as H.264 SDR so HDR/Dolby Vision metadata cannot make a post look blown out
 * on a different member's screen. The native exporter keeps audio and makes a
 * network-friendly MP4; it is intentionally visible to the member as a
 * preparation step rather than hidden in the picker.
 */
export async function prepareCommunityVideoForFeed(
  video: CommunityVideoFile,
  onProgress?: (progress: number) => void,
): Promise<CommunityVideoFile> {
  if (Platform.OS !== "ios" || !FairFaresCrypto.videoPreparationAvailable || !FileSystem.cacheDirectory) return video;
  const stem = video.name.replace(/\.[^.]+$/, "") || "community-video";
  // Keep the 1080p SDR export for consistent color and feed quality. Community
  // videos upload directly to R2, so this conversion is not constrained by
  // Render's former 100 MB request-body ceiling.
  const destination = `${FileSystem.cacheDirectory}chitthi-prepared/community-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`;
  const prepared = await FairFaresCrypto.prepareVideo(video.uri, destination, "hd", onProgress);
  if (!prepared.outputSize) {
    await FileSystem.deleteAsync(destination, { idempotent: true }).catch(() => undefined);
    throw new Error("The video could not be prepared for posting.");
  }
  return { uri: destination, name: `${stem}.mp4`, mimeType: prepared.mimeType || "video/mp4", temporary: true };
}

export async function removePreparedCommunityVideo(video: CommunityVideoFile | null) {
  if (!video?.temporary) return;
  try { await FileSystem.deleteAsync(video.uri, { idempotent: true }); }
  catch { /* Cache cleanup must never hide the result of a post attempt. */ }
}

export async function pickChatImages(limit = 4, maxWidth = 1280, quality = 0.62, maxBytes = 350_000) {
  const selectionLimit = Math.max(1, Math.min(limit, 4));
  const result = await launchPrivateMediaPicker({
    allowsMultipleSelection: selectionLimit > 1,
    base64: false,
    mediaTypes: ["images"],
    quality,
    selectionLimit
  });
  if (result.canceled || !result.assets.length) return [];
  return await Promise.all(result.assets.slice(0, selectionLimit).map((asset, index) =>
    compressedUpload(asset, index, "chitthi", maxWidth, quality, maxBytes)
  ));
}

export async function pickChatMedia(limit = 4, maxWidth = 1280, quality = 0.62, maxBytes = 350_000, maxVideoBytes = 100_000_000, deferImagePreparation = false) {
  // A batch cap protects the native picker and low-memory phones without
  // imposing the old one-video/four-item product restriction. People can send
  // another batch immediately; the composer processes this batch serially.
  const selectionLimit = Math.max(1, Math.min(limit, 20));
  const result = await launchPrivateMediaPicker({
    allowsMultipleSelection: selectionLimit > 1,
    base64: false,
    mediaTypes: ["images", "videos"],
    quality,
    selectionLimit,
    videoMaxDuration: 120,
    // Keep selection lightweight and preserve the user's Original choice.
    // Data Saver performs one explicit, observable native export later; forcing
    // an export here caused a hidden double transcode and iOS cancellations.
    videoExportPreset: ImagePicker.VideoExportPreset.Passthrough,
    videoQuality: ImagePicker.UIImagePickerControllerQualityType.High
  });
  if (result.canceled || !result.assets.length) return [];
  const selectedAssets = result.assets.slice(0, selectionLimit);
  const videoLimit = Math.max(1_000_000, Math.min(100_000_000, maxVideoBytes));
  const prepared: PickedChatMedia[] = [];
  let firstFailure: unknown = null;
  // Give React Native one event-loop turn to mount the review surface before
  // the first native image manipulation begins. Without this yield, a large
  // first photo can start resizing in the same microtask as picker return and
  // make an otherwise immediate preview feel delayed.
  let imagePreparationQueue: Promise<void> = new Promise((resolve) => setTimeout(resolve, 0));
  // Do not decode/compress a large batch concurrently. Sequential preparation
  // keeps memory bounded and preserves exactly the order chosen by the user.
  for (const [index, asset] of selectedAssets.entries()) {
    try {
      if (asset.type !== "video") {
        if (!deferImagePreparation) {
          prepared.push(await compressedUpload(asset, index, "chitthi", maxWidth, quality, maxBytes));
          continue;
        }
        const encoding = preferredImageEncoding();
        let preparationCancelled = false;
        const preparation = imagePreparationQueue.then(
          () => {
            if (preparationCancelled) throw new Error("CHITTHI_IMAGE_PREPARATION_CANCELLED");
            return compressedUpload(asset, index, "chitthi", maxWidth, quality, maxBytes);
          },
          () => {
            if (preparationCancelled) throw new Error("CHITTHI_IMAGE_PREPARATION_CANCELLED");
            return compressedUpload(asset, index, "chitthi", maxWidth, quality, maxBytes);
          }
        );
        // Keep each image preparation serial to protect low-memory devices,
        // while allowing the picker UI and preview to return immediately.
        imagePreparationQueue = preparation.then(() => undefined, () => undefined);
        prepared.push({
          uri: asset.uri,
          name: asset.fileName || `chitthi-${Date.now()}-${index + 1}.${encoding.extension}`,
          mimeType: asset.mimeType || encoding.mimeType,
          size: Number(asset.fileSize || 0),
          imageWidth: Number(asset.width || 0),
          imageHeight: Number(asset.height || 0),
          thumbnailBase64: "",
          // The original picker grant can disappear after a cancelled review;
          // do not race a background compressor by deleting it ourselves.
          ownedCacheFile: false,
          kind: "IMAGE",
          preparation,
          cancelPreparation: () => { preparationCancelled = true; }
        });
        continue;
      }
      const blob = Platform.OS === "web" ? await fetch(asset.uri).then((response) => response.blob()) : undefined;
      const info = Platform.OS === "web" ? null : await FileSystem.getInfoAsync(asset.uri);
      const size = blob?.size || (info?.exists && "size" in info ? Number(info.size || 0) : Number(asset.fileSize || 0));
      if (!size) throw new Error("Could not determine the selected video size.");
      if (size > videoLimit) throw new Error(`This video is larger than the ${Math.round(videoLimit / 1_000_000)} MB encrypted-transfer limit currently enabled for your account.`);
      const mimeType = asset.mimeType || "video/mp4";
      prepared.push({
        uri: asset.uri,
        blob,
        name: asset.fileName || `chitthi-video-${Date.now()}-${index + 1}${mimeType === "video/quicktime" ? ".mov" : ".mp4"}`,
        mimeType,
        size,
        thumbnailBase64: "",
        pickerAssetId: asset.assetId || undefined,
        ownedCacheFile: Platform.OS !== "web",
        kind: "VIDEO" as const
      });
    } catch (error) {
      firstFailure ||= error;
      if (Platform.OS !== "web") await FileSystem.deleteAsync(asset.uri, { idempotent: true }).catch(() => undefined);
    }
  }
  if (!prepared.length && firstFailure) throw firstFailure;
  if (firstFailure) Alert.alert("Some media could not be selected", `${selectedAssets.length - prepared.length} item(s) could not be added. ${firstFailure instanceof Error ? firstFailure.message : "Please select them again."}`);
  return prepared;
}

export async function takeChatPhoto(maxWidth = 1280, quality = 0.64, maxBytes = 400_000) {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) throw new Error(permission.canAskAgain ? "Allow camera access to take a photo." : "CAMERA_SETTINGS_REQUIRED");
  let result: ImagePicker.ImagePickerResult;
  try {
    result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      allowsEditing: false,
      base64: false,
      quality
    });
  } catch (error) {
    if (!isDetachedAndroidPicker(error)) throw error;
    result = await launchPrivateMediaPicker({
      allowsMultipleSelection: false,
      base64: false,
      mediaTypes: ["images"],
      quality,
      selectionLimit: 1
    });
  }
  if (result.canceled || !result.assets.length) return null;
  const asset = result.assets[0];
  const encoding = preferredImageEncoding();
  return {
    uri: asset.uri,
    name: asset.fileName || `chitthi-camera-${Date.now()}.${encoding.extension}`,
    mimeType: asset.mimeType || encoding.mimeType,
    size: Number(asset.fileSize || 0),
    imageWidth: Number(asset.width || 0),
    imageHeight: Number(asset.height || 0),
    thumbnailBase64: "",
    ownedCacheFile: false,
    kind: "IMAGE" as const,
    preparation: new Promise<PreparedChatMedia>((resolve) => {
      setTimeout(() => {
        void compressedUpload(asset, 0, "chitthi-camera", maxWidth, quality, maxBytes)
          .then(resolve)
          .catch(() => resolve({
            uri: asset.uri,
            name: asset.fileName || `chitthi-camera-${Date.now()}.${encoding.extension}`,
            mimeType: asset.mimeType || encoding.mimeType,
            size: Number(asset.fileSize || 0),
            imageWidth: Number(asset.width || 0),
            imageHeight: Number(asset.height || 0),
            thumbnailBase64: "",
            ownedCacheFile: false,
            kind: "IMAGE" as const
          }));
      }, 0);
    })
  };
}
