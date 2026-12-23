import { wrapShareText } from "./catalogueShareCard.js";
import { normalizeWhatsappNumber } from "./paymentCollections.js";
import { normalizeWhatsappSummaryText } from "./whatsappText.js";

export { normalizeWhatsappSummaryText } from "./whatsappText.js";

export function buildWhatsappShareUrl(text, phoneNumber = "") {
  const message = normalizeWhatsappSummaryText(text).trim();
  if (!message) return "";

  const encoded = encodeURIComponent(message);
  const normalizedPhone = normalizeWhatsappNumber(phoneNumber);
  if (normalizedPhone) {
    return `https://wa.me/${normalizedPhone}?text=${encoded}`;
  }

  return `https://api.whatsapp.com/send?text=${encoded}`;
}

export function buildWhatsappAppUrl(text) {
  const message = normalizeWhatsappSummaryText(text).trim();
  if (!message) return "";
  return `whatsapp://send?text=${encodeURIComponent(message)}`;
}

function openUrlWithoutLeaving(url) {
  if (!url || typeof window === "undefined") {
    return { success: false, reason: "unavailable" };
  }

  try {
    const opened = window.open(url, "_blank");
    if (opened) {
      return { success: true, method: "whatsapp-url" };
    }
  } catch {
    // Fall through to an anchor click, which iOS allows from a tap.
  }

  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    anchor.style.display = "none";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    return { success: true, method: "whatsapp-url" };
  } catch {
    return { success: false, reason: "unavailable" };
  }
}

function logWhatsappShareResult(result, context = "whatsapp-share") {
  if (!result || typeof console === "undefined") return result;
  try {
    const detail = {
      context,
      success: Boolean(result.success),
      method: result.method || null,
      reason: result.reason || null,
      fallback: Boolean(result.fallback),
      textCopied: Boolean(result.textCopied),
      embeddedSummary: Boolean(result.embeddedSummary),
      filesDownloaded: Boolean(result.filesDownloaded),
      textFollowUp: result.textFollowUp == null ? null : Boolean(result.textFollowUp),
    };
    if (result.success) {
      console.info("[whatsapp-share]", detail);
    } else {
      console.warn("[whatsapp-share]", detail);
    }
  } catch {
    // Logging must never break share.
  }
  return result;
}

export function openWhatsappDirect(text, options = {}) {
  const message = normalizeWhatsappSummaryText(text).trim();
  if (!message) {
    return logWhatsappShareResult({ success: false, reason: "empty" }, "open-direct");
  }
  if (typeof window === "undefined") {
    return logWhatsappShareResult({ success: false, reason: "unavailable" }, "open-direct");
  }

  const phoneNumber = options.shareComposerOnly
    ? ""
    : String(options.phoneNumber || process.env.NEXT_PUBLIC_COLLECTION_WHATSAPP_NUMBER || "").trim();
  const appUrl = buildWhatsappAppUrl(message);
  const webUrl = buildWhatsappShareUrl(message, phoneNumber);
  const launched = openUrlWithoutLeaving(appUrl);
  if (launched.success) {
    return logWhatsappShareResult(launched, "open-direct-app");
  }
  return logWhatsappShareResult(openUrlWithoutLeaving(webUrl), "open-direct-web");
}

export async function isNativeMobilePlatform() {
  if (typeof window === "undefined") return false;

  try {
    const { Capacitor } = await import("@capacitor/core");
    const platform = Capacitor.getPlatform();
    return Capacitor.isNativePlatform() && (platform === "android" || platform === "ios");
  } catch {
    return false;
  }
}

export function toWhatsappShareFile(file, fallbackName = "attachment.jpg") {
  if (!(file instanceof Blob)) return null;
  if (typeof File !== "undefined" && file instanceof File && String(file.name || "").trim()) {
    return file;
  }

  const type = String(file.type || "image/jpeg").trim() || "image/jpeg";
  const ext = type.includes("pdf") ? "pdf" : type.includes("png") ? "png" : "jpg";
  const rawName = String(file.name || fallbackName || `attachment.${ext}`).trim() || `attachment.${ext}`;
  const name = rawName.replace(/[^\w.-]+/g, "_");
  if (typeof File === "undefined") return file;
  return new File([file], name, { type, lastModified: Date.now() });
}

function normalizeShareFiles(files = []) {
  return (files || [])
    .map((file, index) => toWhatsappShareFile(file, `attachment-${index + 1}.jpg`))
    .filter(Boolean);
}

export function shouldOmitAndroidShareCaption(userAgent = "") {
  return /android/i.test(String(userAgent || ""));
}

function shareDelay(ms) {
  const waitMs = Math.max(0, Number(ms) || 0);
  if (waitMs === 0) return Promise.resolve();
  return new Promise((resolve) => {
    const host = typeof window !== "undefined" ? window : globalThis;
    const timer = typeof host.setTimeout === "function" ? host.setTimeout.bind(host) : setTimeout;
    timer(resolve, waitMs);
  });
}

function isShareDocumentHidden() {
  return typeof document !== "undefined" && document.visibilityState === "hidden";
}

/**
 * Android WhatsApp keeps the receipt only when the file is shared without a
 * caption. Combined photo+caption shares on some phones (Moinudin / 1426) drop
 * every line break and show the riyal sign as %EF%B7%BC. After the photo share
 * returns, wait until MADIBA is in front again so the summary can open as its
 * own WhatsApp message with %0A line breaks.
 */
export async function waitForAndroidShareReturn(options = {}) {
  const settleMs = options.androidFollowUpDelayMs == null
    ? 450
    : Math.max(0, Number(options.androidFollowUpDelayMs) || 0);
  const timeoutMs = options.androidFollowUpTimeoutMs == null
    ? 180000
    : Math.max(1, Number(options.androidFollowUpTimeoutMs) || 1);

  await shareDelay(settleMs);

  if (!isShareDocumentHidden() && settleMs > 0) {
    // The chooser can resolve just before WhatsApp takes the foreground.
    await shareDelay(Math.min(settleMs, 800));
  }

  if (isShareDocumentHidden()) {
    await new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (settled) return;
        settled = true;
        if (typeof document !== "undefined" && typeof document.removeEventListener === "function") {
          document.removeEventListener("visibilitychange", onChange);
        }
        resolve();
      };
      const onChange = () => {
        if (!isShareDocumentHidden()) finish();
      };
      if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
        document.addEventListener("visibilitychange", onChange);
      }
      const host = typeof window !== "undefined" ? window : globalThis;
      const timer = typeof host.setTimeout === "function" ? host.setTimeout.bind(host) : setTimeout;
      timer(finish, timeoutMs);
    });
  }

  await shareDelay(settleMs > 0 ? 250 : 0);
}

async function shareAndroidSummaryFollowUp(text, options = {}) {
  const message = normalizeWhatsappSummaryText(text).trim();
  if (!message) {
    return { success: false, reason: "empty" };
  }

  await waitForAndroidShareReturn(options);

  // Click-to-chat keeps LF as %0A. A second native share sheet can still smash
  // the caption on the same Android WhatsApp builds that flatten the photo share.
  const direct = openWhatsappDirect(message, { shareComposerOnly: true });
  if (direct?.success) return direct;

  return shareTextOnWhatsapp(message, {
    ...options,
    preferWhatsappUrl: true,
  });
}

export function whatsappCacheFileName(file, index = 0) {
  const type = String(file?.type || "").toLowerCase();
  const name = String(file?.name || "").toLowerCase();
  const ext = type.includes("pdf") || name.endsWith(".pdf")
    ? "pdf"
    : type.includes("png") || name.endsWith(".png")
      ? "png"
      : type.includes("webp") || name.endsWith(".webp")
        ? "webp"
        : "jpg";
  return `attachment-${index + 1}.${ext}`;
}

function isWhatsappImageFile(file) {
  const type = String(file?.type || "").toLowerCase();
  const name = String(file?.name || "").toLowerCase();
  return type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif)$/.test(name);
}

function bytesToBase64(bytes) {
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const slice = bytes.subarray(index, Math.min(index + chunkSize, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

async function blobToBase64(blob) {
  if (typeof FileReader !== "undefined") {
    try {
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error || new Error("file-read-failed"));
        reader.readAsDataURL(blob);
      });
      const comma = dataUrl.indexOf(",");
      const encoded = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
      if (encoded) return encoded;
    } catch {
      // Fall through to the chunked encoder.
    }
  }

  const bytes = new Uint8Array(await blob.arrayBuffer());
  return bytesToBase64(bytes);
}

function loadShareImage(file) {
  return new Promise((resolve, reject) => {
    if (typeof Image === "undefined" || typeof URL === "undefined") {
      reject(new Error("image-unavailable"));
      return;
    }
    const url = URL.createObjectURL(file);
    const image = new Image();
    const timer = setTimeout(() => {
      URL.revokeObjectURL(url);
      reject(new Error("image-load-timeout"));
    }, 8000);
    image.onload = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      clearTimeout(timer);
      URL.revokeObjectURL(url);
      reject(new Error("image-load-failed"));
    };
    image.src = url;
  });
}

const SUMMARY_FONT_FAMILY = '"Segoe UI", "Noto Naskh Arabic", "Noto Sans Arabic", Tahoma, Arial, sans-serif';
const SUMMARY_LINE_HEIGHT = 34;
const SUMMARY_FONT_SIZE = 28;
const SUMMARY_SIDE_PAD = 36;
const SUMMARY_TOP_PAD = 28;
const SUMMARY_MAX_LINES = 48;
const SHARE_IMAGE_MAX_WIDTH = 1400;
const SHARE_IMAGE_MAX_HEIGHT = 6000;

export function wrapWhatsappSummaryLines(text, maxWidth, measure) {
  const width = Number(maxWidth);
  const paragraphs = String(text || "").replace(/\r\n/g, "\n").split("\n");
  const lines = [];
  for (const paragraph of paragraphs) {
    const trimmed = paragraph.trimEnd();
    if (!trimmed.trim()) {
      lines.push("");
      continue;
    }
    const wrapped = wrapShareText(trimmed.trim(), width, measure);
    if (wrapped.length) lines.push(...wrapped);
    else lines.push(trimmed.trim());
  }
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines;
}

function canvasToJpegFile(canvas, fileName) {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(null);
        return;
      }
      resolve(new File([blob], fileName, {
        type: "image/jpeg",
        lastModified: Date.now(),
      }));
    }, "image/jpeg", 0.84);
  });
}

async function stackShareImages(files, {
  document: doc = globalThis.document,
  loadImage = loadShareImage,
  maxWidth = SHARE_IMAGE_MAX_WIDTH,
  maxHeight = SHARE_IMAGE_MAX_HEIGHT,
  gap = 12,
} = {}) {
  if (!doc?.createElement || !files?.length) return null;
  const images = [];
  for (const file of files) {
    images.push(await loadImage(file));
  }

  const targetWidth = Math.max(
    1,
    ...images.map((image) => Math.min(maxWidth, image.width || maxWidth)),
  );
  const heights = images.map((image) => {
    const scale = targetWidth / Math.max(image.width || targetWidth, 1);
    return Math.max(1, Math.round((image.height || targetWidth) * scale));
  });
  let totalHeight = heights.reduce((sum, height) => sum + height, 0) + gap * Math.max(0, images.length - 1);
  let scaleDown = 1;
  if (totalHeight > maxHeight) {
    scaleDown = maxHeight / totalHeight;
    totalHeight = maxHeight;
  }

  const canvas = doc.createElement("canvas");
  canvas.width = Math.max(1, Math.round(targetWidth * scaleDown));
  canvas.height = Math.max(1, Math.round(totalHeight));
  const context = canvas.getContext("2d");
  if (!context) return null;
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);

  let offsetY = 0;
  images.forEach((image, index) => {
    const height = Math.max(1, Math.round(heights[index] * scaleDown));
    context.drawImage(image, 0, offsetY, canvas.width, height);
    offsetY += height + Math.round(gap * scaleDown);
  });

  return { canvas, context, width: canvas.width, height: canvas.height };
}

async function combineImageFilesForWhatsapp(files, options = {}) {
  if (files.length < 2) return files[0] || null;
  try {
    const stacked = await stackShareImages(files, options);
    if (!stacked?.canvas) return null;
    return canvasToJpegFile(stacked.canvas, "collection-attachments.jpg");
  } catch {
    return null;
  }
}

/**
 * Build one JPEG with receipt/payment photos and the visit summary underneath.
 * Android WhatsApp often drops either the file or the caption when both are
 * shared separately; embedding the summary keeps them in one message.
 */
export async function buildReceiptSummaryShareImage(files, summaryText, options = {}) {
  const message = String(summaryText || "").trim();
  const imageFiles = normalizeShareFiles(files).filter(isWhatsappImageFile);
  if (!message || imageFiles.length === 0) return null;

  const doc = options.document || globalThis.document;
  if (!doc?.createElement) return null;

  try {
    const stacked = await stackShareImages(imageFiles, {
      document: doc,
      loadImage: options.loadImage || loadShareImage,
      maxWidth: options.maxWidth || SHARE_IMAGE_MAX_WIDTH,
      maxHeight: Math.max(1200, (options.maxHeight || SHARE_IMAGE_MAX_HEIGHT) - 800),
      gap: 12,
    });
    if (!stacked?.canvas) return null;

    const measureCanvas = doc.createElement("canvas");
    const measure = measureCanvas.getContext("2d");
    if (!measure) return null;
    measure.font = `500 ${SUMMARY_FONT_SIZE}px ${SUMMARY_FONT_FAMILY}`;
    const textWidth = Math.max(120, stacked.width - SUMMARY_SIDE_PAD * 2);
    let lines = wrapWhatsappSummaryLines(message, textWidth, (value) => measure.measureText(value).width);
    if (lines.length > SUMMARY_MAX_LINES) {
      lines = lines.slice(0, SUMMARY_MAX_LINES);
      lines[SUMMARY_MAX_LINES - 1] = `${String(lines[SUMMARY_MAX_LINES - 1] || "").replace(/[.\s…]+$/g, "")}…`;
    }

    const footerHeight = SUMMARY_TOP_PAD
      + (lines.length * SUMMARY_LINE_HEIGHT)
      + SUMMARY_TOP_PAD;
    const canvas = doc.createElement("canvas");
    canvas.width = stacked.width;
    canvas.height = stacked.height + footerHeight;
    const context = canvas.getContext("2d");
    if (!context) return null;

    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(stacked.canvas, 0, 0);
    context.fillStyle = "#0f4c5c";
    context.fillRect(0, stacked.height, canvas.width, footerHeight);
    context.fillStyle = "#ffffff";
    context.font = `500 ${SUMMARY_FONT_SIZE}px ${SUMMARY_FONT_FAMILY}`;
    context.textAlign = "left";
    context.textBaseline = "top";
    context.direction = "ltr";
    let y = stacked.height + SUMMARY_TOP_PAD;
    for (const line of lines) {
      if (line) context.fillText(line, SUMMARY_SIDE_PAD, y);
      y += SUMMARY_LINE_HEIGHT;
    }

    return canvasToJpegFile(canvas, "collection-receipt-summary.jpg");
  } catch {
    return null;
  }
}

async function filesForNativeWhatsappShare(files, options = {}) {
  const { keepSeparateFiles = false, ...stackOptions } = options;
  if (keepSeparateFiles || files.length <= 1 || !files.every(isWhatsappImageFile)) return files;
  try {
    const combined = await combineImageFilesForWhatsapp(files, stackOptions);
    return combined ? [combined] : files;
  } catch {
    return files;
  }
}

/**
 * Share the receipt photo as an image and the visit summary as text.
 * Several photos are stacked into one JPEG so Android WhatsApp does not drop them,
 * unless keepSeparateFiles is set (catalogue Export needs one photo per product).
 */
export async function prepareWhatsappAttachmentShare(text, files = [], options = {}) {
  const message = String(text || "").trim();
  const shareFiles = normalizeShareFiles(files);

  return {
    message,
    files: shareFiles.length <= 1
      ? shareFiles
      : await filesForNativeWhatsappShare(shareFiles, options),
    embeddedSummary: false,
    textCopied: false,
  };
}

async function canUseNativeFileShare() {
  if (!(await isNativeMobilePlatform())) return false;

  try {
    const { Capacitor } = await import("@capacitor/core");
    return Capacitor.isPluginAvailable("Filesystem") && Capacitor.isPluginAvailable("Share");
  } catch {
    return false;
  }
}

async function shareFilesViaCapacitor(files, text, dialogTitle, title) {
  const { Filesystem, Directory } = await import("@capacitor/filesystem");
  const { Share } = await import("@capacitor/share");
  const uris = [];

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    const fileName = whatsappCacheFileName(file, index);
    const path = `whatsapp-share/${Date.now()}-${fileName}`;
    const written = await Filesystem.writeFile({
      path,
      data: await blobToBase64(file),
      directory: Directory.Cache,
      recursive: true,
    });
    let uri = String(written?.uri || "");
    if (!uri.startsWith("file:")) {
      const located = await Filesystem.getUri({
        path,
        directory: Directory.Cache,
      });
      uri = String(located?.uri || "");
    }
    if (!uri.startsWith("file:")) {
      throw new Error("share-uri-unavailable");
    }
    uris.push(uri);
  }

  const shareText = String(text || "").trim();
  await Share.share({
    title: String(title || "Collection visit").trim(),
    ...(shareText ? { text: shareText } : {}),
    dialogTitle,
    files: uris,
  });
}

async function sharePreparedFilesOnWeb(files, { title, message, includeText }) {
  const payload = {
    title,
    files,
  };
  if (includeText && message) payload.text = message;

  if (typeof navigator.canShare === "function") {
    let filesOk = false;
    let payloadOk = false;
    try {
      filesOk = navigator.canShare({ files });
    } catch {
      filesOk = false;
    }
    try {
      payloadOk = navigator.canShare(payload);
    } catch {
      payloadOk = false;
    }
    if (!filesOk && !payloadOk) {
      throw new Error("files-not-supported");
    }
  }

  await navigator.share(payload);
}

export async function copyTextToClipboard(text) {
  const value = normalizeWhatsappSummaryText(text).trim();
  if (!value || typeof document === "undefined") return false;

  try {
    if (navigator?.clipboard?.writeText) {
      await Promise.race([
        navigator.clipboard.writeText(value),
        new Promise((_, reject) => {
          window.setTimeout(() => reject(new Error("clipboard timeout")), 1500);
        }),
      ]);
      return true;
    }
  } catch {
    // Fall back to execCommand below.
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "0";
    textarea.style.left = "0";
    textarea.style.width = "1px";
    textarea.style.height = "1px";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const copied = document.execCommand("copy");
    document.body.removeChild(textarea);
    return copied;
  } catch {
    return false;
  }
}

/**
 * Desktop browsers often cannot hand files to WhatsApp via Web Share.
 * Download each prepared attachment so the user can attach them manually.
 */
export async function downloadWhatsappShareFiles(files = [], options = {}) {
  if (typeof document === "undefined" || typeof URL === "undefined") return false;

  const shareFiles = normalizeShareFiles(files);
  if (!shareFiles.length) return false;

  const pauseMs = Math.max(0, Number(options.pauseMs ?? 250) || 0);
  const wait = typeof options.wait === "function"
    ? options.wait
    : (ms) => new Promise((resolve) => {
      if (typeof window !== "undefined" && typeof window.setTimeout === "function") {
        window.setTimeout(resolve, ms);
      } else {
        setTimeout(resolve, ms);
      }
    });

  try {
    for (let index = 0; index < shareFiles.length; index += 1) {
      const file = shareFiles[index];
      const url = URL.createObjectURL(file);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = String(file.name || `attachment-${index + 1}.jpg`).trim() || `attachment-${index + 1}.jpg`;
      anchor.rel = "noopener noreferrer";
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      if (pauseMs > 0 && index < shareFiles.length - 1) {
        await wait(pauseMs);
      }
    }
    return true;
  } catch {
    return false;
  }
}

export async function shareTextOnWhatsapp(text, options = {}) {
  const message = normalizeWhatsappSummaryText(text).trim();
  if (!message) {
    return logWhatsappShareResult({ success: false, reason: "empty" }, "share-text");
  }

  const phoneNumber = String(options.phoneNumber || process.env.NEXT_PUBLIC_COLLECTION_WHATSAPP_NUMBER || "").trim();
  const dialogTitle = String(options.dialogTitle || "Share collection visit on WhatsApp").trim();
  const preferWhatsappUrl = options.preferWhatsappUrl === true;

  if (!preferWhatsappUrl && typeof navigator !== "undefined" && typeof navigator.share === "function" && options.preferNativeShare !== false) {
    try {
      await navigator.share({
        title: String(options.title || "Collection visit").trim(),
        text: message,
      });
      return logWhatsappShareResult({ success: true, method: "web-share" }, "share-text");
    } catch (error) {
      if (error?.name === "AbortError") {
        return logWhatsappShareResult({ success: false, reason: "cancelled" }, "share-text");
      }
    }
  }

  if (!preferWhatsappUrl && await isNativeMobilePlatform()) {
    try {
      const { Capacitor } = await import("@capacitor/core");
      if (!Capacitor.isPluginAvailable("Share")) {
        throw new Error("\"Share\" plugin is not implemented on android");
      }
      const { Share } = await import("@capacitor/share");
      await Share.share({
        text: message,
        dialogTitle,
      });
      return logWhatsappShareResult({ success: true, method: "capacitor-share" }, "share-text");
    } catch (error) {
      const cancelled = String(error?.message || error || "").toLowerCase().includes("cancel");
      if (cancelled) {
        return logWhatsappShareResult({ success: false, reason: "cancelled" }, "share-text");
      }
    }
  }

  return openWhatsappDirect(message, { phoneNumber });
}

export async function shareTextAndFilesOnWhatsapp(text, files = [], options = {}) {
  const originalMessage = normalizeWhatsappSummaryText(text).trim();
  const incomingFiles = normalizeShareFiles(files);

  if (!originalMessage && incomingFiles.length === 0) {
    return logWhatsappShareResult({ success: false, reason: "empty" }, "share-text-files");
  }

  if (incomingFiles.length === 0) {
    return shareTextOnWhatsapp(originalMessage, options);
  }

  if (originalMessage) {
    await copyTextToClipboard(originalMessage);
  }

  const dialogTitle = String(options.dialogTitle || "Share receipt and summary on WhatsApp").trim();
  const title = String(options.title || "Collection visit").trim();
  const prepared = await prepareWhatsappAttachmentShare(originalMessage, incomingFiles, {
    keepSeparateFiles: Boolean(options.keepSeparateFiles),
  });
  const shareFiles = prepared.files;
  const shareMessage = prepared.message;

  function cancelledShare(error) {
    return String(error?.name || "") === "AbortError"
      || String(error?.message || error || "").toLowerCase().includes("cancel");
  }

  function successResult(method) {
    return logWhatsappShareResult({
      success: true,
      method,
      textCopied: Boolean(originalMessage),
      embeddedSummary: false,
    }, "share-text-files");
  }

  // Android WhatsApp often drops the file or smashes the caption when both are
  // shared together. Share the photo first, then send the summary as its own
  // WhatsApp message. iPhone keeps the photo and summary in one share.
  // Clipboard copy remains a backup if the Android follow-up cannot open.
  const omitShareText = shouldOmitAndroidShareCaption(
    typeof navigator !== "undefined" ? navigator.userAgent : "",
  );
  const fileShareText = omitShareText ? "" : shareMessage;

  async function completeFileShare(method) {
    if (!omitShareText || !originalMessage) {
      return successResult(method);
    }

    const followUp = await shareAndroidSummaryFollowUp(originalMessage, options);
    return logWhatsappShareResult({
      success: true,
      method,
      textCopied: true,
      embeddedSummary: false,
      textFollowUp: Boolean(followUp?.success),
      textFollowUpMethod: followUp?.method || null,
    }, "share-text-files");
  }

  if (await canUseNativeFileShare()) {
    try {
      await shareFilesViaCapacitor(
        shareFiles,
        fileShareText,
        dialogTitle,
        title,
      );
      return completeFileShare("capacitor-share-files");
    } catch (error) {
      if (cancelledShare(error)) {
        return logWhatsappShareResult({ success: false, reason: "cancelled" }, "share-text-files");
      }
      // Missing native Filesystem/Share (outdated APK) falls through to Web Share / WhatsApp URL.
    }
  }

  if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
    try {
      await sharePreparedFilesOnWeb(shareFiles, {
        title,
        message: shareMessage,
        includeText: Boolean(fileShareText),
      });
      return completeFileShare("web-share-files");
    } catch (error) {
      if (cancelledShare(error)) {
        return logWhatsappShareResult({ success: false, reason: "cancelled" }, "share-text-files");
      }
    }
  }

  // Native/Web Share could not attach files (outdated APK, desktop browser, etc.).
  // Download the prepared files so they can be attached in WhatsApp Web/desktop.
  const downloaded = await downloadWhatsappShareFiles(shareFiles);

  if (!originalMessage) {
    if (downloaded) {
      return logWhatsappShareResult({
        success: true,
        method: "download-files",
        fallback: true,
        reason: "files-not-supported",
        textCopied: false,
        embeddedSummary: false,
      }, "share-text-files");
    }
    return logWhatsappShareResult({ success: false, reason: "files-not-supported" }, "share-text-files");
  }

  const textResult = await shareTextOnWhatsapp(originalMessage, {
    ...options,
    preferNativeShare: false,
    preferWhatsappUrl: true,
  });

  if (!textResult.success) {
    return downloaded
      ? logWhatsappShareResult({
        success: true,
        method: "download-files",
        fallback: true,
        reason: "files-not-supported",
        textCopied: Boolean(originalMessage),
        embeddedSummary: false,
      }, "share-text-files")
      : textResult;
  }

  return logWhatsappShareResult({
    ...textResult,
    fallback: true,
    reason: "files-not-supported",
    filesDownloaded: downloaded,
  }, "share-text-files");
}
