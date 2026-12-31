"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAppPopup } from "./AppPopupProvider";
import GenerateOrderLinkButton from "./GenerateOrderLinkButton";
import ExpandableSearch from "./ExpandableSearch";
import SkeletonHandoff, { CardListSkeleton } from "./SkeletonHandoff";
import { friendlyErrorMessage } from "../lib/abortError";
import { fetchJsonWithTimeout, getSessionWithTimeout } from "../lib/authSession";
import { buildCatalogueShareFiles } from "../lib/catalogueShareCanvas";
import {
  buildCatalogueShareLines, CATALOGUE_CAROUSEL_MS, catalogueShareLatinWords, catalogueShareTextFromDictionary,
  catalogueShareUnknownWords, nextCataloguePhotoIndex, translateCatalogueShareText,
} from "../lib/catalogueShareCard";
import { getSupabaseClient } from "../lib/supabase";
import {
  catalogueCardPrice, catalogueFrontPhoto, catalogueItemGroups, catalogueItemsWithPhotos, hasCataloguePacking, hasCataloguePrice, normalizeCatalogueCode, validateCataloguePhoto,
} from "../lib/productCatalogue";
import {
  attachCataloguePhotoUrls, catalogueOfflineNotice, cataloguePhotoIds, cataloguePhotoSyncInFlight,
  readCatalogueOffline, readCataloguePhotoBlob, writeCataloguePhotoBlob,
} from "../lib/catalogueOffline";
import { CATALOGUE_PHOTO_SYNC_EVENT, startCataloguePhotoSync } from "../lib/catalogueOfflineClient";
import {
  formatDiscountPercent,
  formatMoneyAmount,
  lookupDiscountRate,
  lookupValueDiscountSlabs,
  normalizePaymentType,
  pricingRegionLabel,
  VALUE_DISCOUNT_SLABS,
} from "../lib/regionalPricing";
import {
  countryEodStockDisplayQty,
  countryEodStockQty,
  filterItemsWithPositiveCountryEodStock,
  formatEodStockAvailableLabel,
  isEodStockQtyOverAvailable,
} from "../lib/eodStock.js";
import {
  catalogueBaseUnitRate,
  catalogueOrderUnitOptions,
  orderQtyInUnit,
  orderQtyToMaster,
  orderRateInUnit,
  pickOrderUnit,
  stepOrderQtyInUnit,
} from "../lib/masterUnitQty.js";
import { shareTextAndFilesOnWhatsapp } from "../lib/whatsappShare";
import MultiSelectDropdown from "./MultiSelectDropdown";
import styles from "./ProductCatalogue.module.css";

const PAGE_SIZE = 24;
const SWIPE_THRESHOLD_PX = 48;

function PhotoLightbox({ photos, index, name, language, onClose, onIndexChange }) {
  const ar = language === "ar";
  const touchStartX = useRef(null);
  const current = photos[index % Math.max(photos.length, 1)];
  const hasMany = photos.length > 1;

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function onKey(event) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (!hasMany) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        onIndexChange((value) => (value - 1 + photos.length) % photos.length);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        onIndexChange((value) => (value + 1) % photos.length);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [hasMany, onClose, onIndexChange, photos.length]);

  function onTouchStart(event) {
    touchStartX.current = event.changedTouches?.[0]?.clientX ?? null;
  }

  function onTouchEnd(event) {
    const startX = touchStartX.current;
    touchStartX.current = null;
    if (startX == null || !hasMany) return;
    const endX = event.changedTouches?.[0]?.clientX;
    if (endX == null) return;
    const delta = endX - startX;
    if (Math.abs(delta) < SWIPE_THRESHOLD_PX) return;
    // Finger moving left → next; right → previous (same in LTR/RTL viewers).
    if (delta < 0) onIndexChange((value) => (value + 1) % photos.length);
    else onIndexChange((value) => (value - 1 + photos.length) % photos.length);
  }

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className={styles.lightbox}
      role="dialog"
      aria-modal="true"
      aria-label={ar ? `عرض صورة ${name}` : `Full screen photo: ${name}`}
      onClick={onClose}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      <button
        type="button"
        className={styles.lightboxClose}
        aria-label={ar ? "إغلاق" : "Close"}
        onClick={(event) => {
          event.stopPropagation();
          onClose();
        }}
      >
        ×
      </button>
      {hasMany && (
        <button
          type="button"
          className={`${styles.lightboxNav} ${styles.lightboxPrev}`}
          aria-label={ar ? "الصورة السابقة" : "Previous photo"}
          onClick={(event) => {
            event.stopPropagation();
            onIndexChange((value) => (value - 1 + photos.length) % photos.length);
          }}
        >
          {ar ? ">" : "<"}
        </button>
      )}
      {current?.url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={current.url}
          className={styles.lightboxImage}
          src={current.url}
          alt={name}
          onClick={(event) => event.stopPropagation()}
          draggable={false}
        />
      ) : null}
      {hasMany && (
        <button
          type="button"
          className={`${styles.lightboxNav} ${styles.lightboxNext}`}
          aria-label={ar ? "الصورة التالية" : "Next photo"}
          onClick={(event) => {
            event.stopPropagation();
            onIndexChange((value) => (value + 1) % photos.length);
          }}
        >
          {ar ? "<" : ">"}
        </button>
      )}
      {hasMany && (
        <span className={styles.lightboxCounter} onClick={(event) => event.stopPropagation()}>
          {(index % photos.length) + 1} / {photos.length}
        </span>
      )}
    </div>,
    document.body,
  );
}

function PhotoCarousel({ photos, name, language, onRemove, busy, syncing }) {
  const [index, setIndex] = useState(0);
  const [failedUrl, setFailedUrl] = useState("");
  const [paused, setPaused] = useState(false);
  const [inView, setInView] = useState(true);
  const [timerGeneration, setTimerGeneration] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const frameRef = useRef(null);
  const photoKey = photos.map((photo) => photo.id).join("|");
  const current = photos[index % Math.max(photos.length, 1)];
  const ar = language === "ar";
  const canOpenLightbox = Boolean(current?.url && failedUrl !== current.url);

  useEffect(() => {
    setIndex((value) => (photos.length ? value % photos.length : 0));
  }, [photoKey, photos.length]);

  useEffect(() => {
    if (!photos.length && lightboxOpen) setLightboxOpen(false);
  }, [photos.length, lightboxOpen]);

  useEffect(() => {
    const node = frameRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return undefined;
    const observer = new IntersectionObserver(([entry]) => setInView(entry.isIntersecting), { threshold: 0.35 });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (photos.length < 2 || paused || lightboxOpen || !inView) return undefined;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
    const timer = window.setInterval(() => {
      setIndex((value) => nextCataloguePhotoIndex(value, photos.length));
    }, CATALOGUE_CAROUSEL_MS);
    return () => window.clearInterval(timer);
  }, [photos.length, paused, lightboxOpen, inView, timerGeneration]);

  return (
    <div
      ref={frameRef}
      className={styles.gallery}
      aria-label={`${ar ? "صور" : "Photos"}: ${name}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setPaused(false);
      }}
    >
      {canOpenLightbox ? (
        <button
          type="button"
          className={styles.photoOpen}
          aria-label={ar ? `عرض صورة ${name} بملء الشاشة` : `Open full screen photo of ${name}`}
          onClick={() => setLightboxOpen(true)}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img key={current.url} src={current.url} alt="" loading="lazy" onError={() => setFailedUrl(current.url)} />
        </button>
      ) : (
        <div className={styles.placeholder}>
          <svg width="52" height="52" viewBox="0 0 48 48" fill="none" aria-hidden="true">
            <rect x="5" y="8" width="38" height="32" rx="4" stroke="currentColor" strokeWidth="2" />
            <circle cx="16" cy="18" r="4" stroke="currentColor" strokeWidth="2" />
            <path d="m6 35 11-10 8 7 8-13 10 16" stroke="currentColor" strokeWidth="2" />
          </svg>
          <span>
            {current?.id && !current.url && syncing
              ? (ar ? "جاري حفظ الصورة على الجهاز..." : "Saving photo on this device...")
              : current
                ? (ar ? "تعذر عرض الصورة. حدّث الصور." : "Photo unavailable. Refresh photos.")
                : (ar ? "لا توجد صورة بعد" : "No photo yet")}
          </span>
        </div>
      )}
      {photos.length > 1 && (
        <div className={styles.carouselControls}>
          <button type="button" aria-label={ar ? "الصورة السابقة" : "Previous photo"} onClick={() => { setTimerGeneration((value) => value + 1); setIndex((value) => (value - 1 + photos.length) % photos.length); }}>&lt;</button>
          <span>{index % photos.length + 1} / {photos.length}</span>
          <button type="button" aria-label={ar ? "الصورة التالية" : "Next photo"} onClick={() => { setTimerGeneration((value) => value + 1); setIndex((value) => (value + 1) % photos.length); }}>&gt;</button>
        </div>
      )}
      {current && onRemove && (
        <button type="button" className={styles.removePhoto} disabled={busy} onClick={() => onRemove(current.id)}>{ar ? "حذف الصورة" : "Remove photo"}</button>
      )}
      {lightboxOpen && canOpenLightbox && (
        <PhotoLightbox
          photos={photos}
          index={index % photos.length}
          name={name}
          language={language}
          onClose={() => setLightboxOpen(false)}
          onIndexChange={setIndex}
        />
      )}
    </div>
  );
}

export default function ProductCatalogue({
  items, categories, search, onSearch, category, onCategory, quantities,
  onQty, onIncrease, onDecrease, eodStock = null, enforceEodStockCap = true, priceList, pricingRegion, language,
  selectedCustomer, customerSearch, onCustomerSearch, customerSuggestions, onCustomer,
  orderTotal, selectedCount, orderLines,
  pricingType, onPricingType, allowedPricingRegions, onPricingRegion, retailAvailable,
  nearestCustomers,
  paymentType, onPaymentType, cashDiscountMap, valueDiscountMap, schemeApplications,
  newItems, notBoughtRecently = [], buyingLess = [], historyMonthCount = 0, historyLoading, historyReady,
}) {
  const ar = language === "ar";
  const { showPopup } = useAppPopup();
  const [details, setDetails] = useState({});
  const [warnings, setWarnings] = useState([]);
  const [canManagePhotos, setCanManagePhotos] = useState(false);
  const [photosReady, setPhotosReady] = useState(false);
  const [loading, setLoading] = useState(true);
  const [savingPhotos, setSavingPhotos] = useState(false);
  const [offlineSaved, setOfflineSaved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [driveSyncing, setDriveSyncing] = useState(false);
  const [driveNotice, setDriveNotice] = useState("");
  const [sharingCode, setSharingCode] = useState("");
  const [orderUnitChoice, setOrderUnitChoice] = useState({});
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState("");
  const [page, setPage] = useState(0);
  const [customerSearchOpen, setCustomerSearchOpen] = useState(false);
  const customerPickLock = useRef(false);
  const writeInFlight = useRef(false);
  const mounted = useRef(false);
  const photoUrls = useRef(new Map());
  const metaRef = useRef(null);
  const hydrateGeneration = useRef(0);

  const request = useCallback(async (url = "/api/product-catalogue", options = {}, timeoutMs = 45000) => {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error("Supabase is not configured.");
    const session = await getSessionWithTimeout(supabase);
    if (!session?.access_token) throw new Error("Please login again.");
    const { response, payload } = await fetchJsonWithTimeout(url, {
      ...options, headers: { Authorization: `Bearer ${session.access_token}`, ...(options.headers || {}) },
    }, timeoutMs);
    if (!response.ok || !payload.success) throw new Error(payload.error || "Unable to load product photos.");
    return payload;
  }, []);

  const rememberPhotoUrl = useCallback((id, blob) => {
    if (!id || !blob) return "";
    const existing = photoUrls.current.get(id);
    if (existing) return existing;
    const url = URL.createObjectURL(blob);
    photoUrls.current.set(id, url);
    return url;
  }, []);

  const publishMeta = useCallback((meta) => {
    metaRef.current = meta;
    setDetails(attachCataloguePhotoUrls(meta, Object.fromEntries(photoUrls.current)));
    setWarnings(meta?.warnings || []);
    setPhotosReady(meta?.photosReady === true);
    setOfflineSaved(Boolean(meta?.details));
  }, []);

  const hydratePhotoUrls = useCallback(async (meta) => {
    const generation = hydrateGeneration.current + 1;
    hydrateGeneration.current = generation;
    const ids = cataloguePhotoIds(meta);
    await Promise.all(ids.map(async (id) => {
      if (photoUrls.current.has(id)) return;
      const blob = await readCataloguePhotoBlob(id);
      if (blob) rememberPhotoUrl(id, blob);
    }));
    if (!mounted.current || hydrateGeneration.current !== generation) return;
    for (const [id, url] of photoUrls.current) {
      if (ids.includes(id)) continue;
      URL.revokeObjectURL(url);
      photoUrls.current.delete(id);
    }
    publishMeta(meta);
  }, [publishMeta, rememberPhotoUrl]);

  const refresh = useCallback(async () => {
    const cached = await readCatalogueOffline();
    if (!mounted.current) return;
    if (cached) {
      setLoading(false);
      publishMeta(cached);
      void hydratePhotoUrls(cached);
    }
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    if (offline) {
      setLoading(false);
      setSavingPhotos(false);
      if (!cached) setError(catalogueOfflineNotice(true, false));
      return;
    }
    if (!cached) setLoading(true);
    setError("");
    setSavingPhotos(cataloguePhotoSyncInFlight());
    void startCataloguePhotoSync();
  }, [hydratePhotoUrls, publishMeta]);

  useEffect(() => {
    mounted.current = true;
    function onPhotoSync(event) {
      if (!mounted.current) return;
      const detail = event.detail || {};
      if (detail.type === "start") setSavingPhotos(true);
      if (detail.type === "meta" && detail.meta) {
        setCanManagePhotos(detail.canManagePhotos === true);
        setLoading(false);
        setError("");
        publishMeta(detail.meta);
        void hydratePhotoUrls(detail.meta);
      }
      if (detail.type === "photo" && detail.blob) {
        rememberPhotoUrl(detail.id, detail.blob);
        publishMeta(detail.meta || metaRef.current);
      }
      if (detail.type === "error" && !metaRef.current) {
        setLoading(false);
        setError(detail.message || "Unable to load photos and packing.");
      }
      if (detail.type === "done") {
        setSavingPhotos(false);
        setLoading(false);
      }
    }
    window.addEventListener(CATALOGUE_PHOTO_SYNC_EVENT, onPhotoSync);
    const onOnline = () => { void refresh(); };
    window.addEventListener("online", onOnline);
    setSavingPhotos(cataloguePhotoSyncInFlight());
    void refresh();
    return () => {
      mounted.current = false;
      window.removeEventListener(CATALOGUE_PHOTO_SYNC_EVENT, onPhotoSync);
      window.removeEventListener("online", onOnline);
      for (const url of photoUrls.current.values()) URL.revokeObjectURL(url);
      photoUrls.current.clear();
    };
  }, [hydratePhotoUrls, publishMeta, refresh, rememberPhotoUrl]);

  useEffect(() => { setPage(0); }, [search, category, pricingRegion, pricingType, selectedCustomer?.customer_code, eodStock]);

  async function upload(itemCode, file) {
    if (!file || !canManagePhotos || writeInFlight.current) return;
    setError("");
    try {
      validateCataloguePhoto(file);
    } catch (err) {
      setError(err.message || "Unable to upload this photo.");
      return;
    }
    writeInFlight.current = true;
    setBusy(itemCode);
    try {
      const form = new FormData();
      form.set("itemCode", itemCode);
      form.set("photo", file);
      await request("/api/product-catalogue", { method: "POST", body: form });
      await refresh();
    } catch (err) {
      setError(err.message || "Photo upload failed.");
    } finally {
      writeInFlight.current = false;
      setBusy("");
    }
  }

  async function remove(itemCode, photoId) {
    if (!canManagePhotos || writeInFlight.current) return;
    const choice = await showPopup({
      variant: "warning",
      message: ar ? "حذف هذه الصورة من كتالوج المنتجات؟" : "Remove this photo from the product catalogue?",
      choices: [{ id: "cancel", label: ar ? "إلغاء" : "Cancel" }, { id: "remove", label: ar ? "حذف" : "Remove" }],
    });
    if (choice !== "remove" || writeInFlight.current) return;
    writeInFlight.current = true;
    setBusy(itemCode);
    setError("");
    try {
      await request(`/api/product-catalogue?photoId=${encodeURIComponent(photoId)}`, { method: "DELETE" });
      await refresh();
    } catch (err) {
      setError(err.message || "Unable to remove photo.");
    } finally {
      writeInFlight.current = false;
      setBusy("");
    }
  }

  async function catalogueAccessToken() {
    const supabase = getSupabaseClient();
    if (!supabase) throw new Error(ar ? "الإعداد غير مكتمل." : "Supabase is not configured.");
    const session = await getSessionWithTimeout(supabase);
    if (!session?.access_token) throw new Error(ar ? "يرجى تسجيل الدخول مرة أخرى." : "Please login again.");
    return session.access_token;
  }

  async function loadSharePhoto(photo, accessToken) {
    const cached = await readCataloguePhotoBlob(photo?.id);
    if (cached) return cached;
    const token = accessToken || await catalogueAccessToken();
    const response = await fetch(`/api/product-catalogue?photoId=${encodeURIComponent(photo.id)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(ar ? "تعذر تحميل صورة المنتج." : "Unable to load the product photo.");
    const blob = await response.blob();
    if (photo?.id) await writeCataloguePhotoBlob(photo.id, blob);
    return blob;
  }
  async function mapWithLimit(list, limit, worker) {
    const results = new Array(list.length);
    let cursor = 0;
    async function run() {
      while (cursor < list.length) {
        const index = cursor;
        cursor += 1;
        results[index] = await worker(list[index], index);
      }
    }
    const workers = Math.min(Math.max(limit, 1), list.length || 1);
    await Promise.all(Array.from({ length: workers }, () => run()));
    return results;
  }

  async function translateSharePhrase(phrase) {
    const response = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: phrase, from: "en", to: "ar" }),
      signal: AbortSignal.timeout(12000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok || !payload.success) return "";
    return String(payload.translatedText || "").trim();
  }

  function pricedShareFields(item, includePrice, packing = "") {
    const price = Number(priceList[item.item_code]);
    const hasPrice = hasCataloguePrice(price);
    const qty = Number(quantities[item.item_code] || 0);
    const priced = catalogueCardPrice(item, {
      price, quantity: qty, paymentType, cashDiscountMap, valueDiscountMap, schemeApplications,
    });
    const discounted = hasPrice && priced.rate < price - 0.000001;
    const cashRate = lookupDiscountRate(cashDiscountMap, item.item_code);
    const valueSlabs = lookupValueDiscountSlabs(valueDiscountMap, item.item_code);
    const volumeSlabs = includePrice
      ? VALUE_DISCOUNT_SLABS
        .map((threshold) => ({
          threshold,
          rate: Number(valueSlabs[String(threshold)] || 0),
        }))
        .filter((slab) => slab.rate > 0)
      : [];
    // Match the on-screen card: master rate is main; piece rate only when packing is known.
    const baseUnitPrice = includePrice && hasPrice
      ? catalogueBaseUnitRate(priced.rate, eodStock?.masterUnits, item.item_code, packing)
      : null;
    return {
      priceAmount: includePrice && hasPrice ? formatMoneyAmount(priced.rate) : "",
      originalAmount: includePrice && discounted ? formatMoneyAmount(price) : "",
      baseUnitAmount: baseUnitPrice ? formatMoneyAmount(baseUnitPrice.rate) : "",
      baseUnitLabel: baseUnitPrice ? String(baseUnitPrice.label || "").trim() : "",
      cashDiscount: includePrice && discounted && priced.applied.cash,
      valueDiscount: includePrice && discounted && priced.applied.value,
      schemeDiscount: includePrice && discounted && priced.applied.scheme,
      cashDiscountRate: includePrice && cashRate > 0 ? cashRate : 0,
      volumeSlabs,
      paymentType: includePrice ? paymentType : "",
    };
  }

  function stockShareFields(item) {
    const availableStock = countryEodStockQty(eodStock, item.item_code);
    if (availableStock == null) {
      return { availableLabel: "", availableLabelArabic: "" };
    }
    return {
      // Same Available total + R/D/J breakdown as the card; omit over-stock (share has no order qty).
      availableLabel: formatEodStockAvailableLabel(availableStock, "en", null, eodStock, item.item_code),
      availableLabelArabic: formatEodStockAvailableLabel(availableStock, "ar", null, eodStock, item.item_code),
    };
  }

  async function shareLines(item, detail, includePrice, translate = translateSharePhrase) {
    const [nameArabic, packingArabic, unitArabic] = await Promise.all([
      translateCatalogueShareText(item.item_name, translate),
      translateCatalogueShareText(detail.packing, translate),
      translateCatalogueShareText(detail.sellingUnit, translate),
    ]);
    return buildCatalogueShareLines({
      name: item.item_name,
      nameArabic,
      code: item.item_code,
      packing: detail.packing,
      packingArabic,
      sellingUnit: detail.sellingUnit,
      unitArabic,
      includePrice,
      ...pricedShareFields(item, includePrice, detail.packing),
      ...stockShareFields(item),
      pricingType,
      region: pricingRegion,
    });
  }

  function itemDetail(item) {
    return details[item.item_code] || details[normalizeCatalogueCode(item.item_code)] || {};
  }

  async function shareItem(item, detail) {
    if (sharingCode || exporting) return;
    setSharingCode(item.item_code);
    setError("");
    let notice = null;
    try {
      const lines = await shareLines(item, detail, true);
      const dialogTitle = ar ? "مشاركة على واتساب" : "Share on WhatsApp";
      const token = await catalogueAccessToken();
      const files = await buildCatalogueShareFiles({
        photos: detail.photos || [],
        lines,
        loadPhoto: (photo) => loadSharePhoto(photo, token),
        fileCode: item.item_code,
      });
      const result = await shareTextAndFilesOnWhatsapp("", files, { title: item.item_name, dialogTitle });
      if (result.success || result.reason === "cancelled") return;
      notice = {
        variant: "info",
        message: ar
          ? "الصورة جاهزة وفيها التفاصيل بالإنجليزية والعربية. اضغط مشاركة على واتساب. لن يُرسل نص منفصل."
          : "The photo is ready with the details in English and Arabic. Tap Share on WhatsApp. No separate text is sent.",
        whatsappFiles: files,
      };
    } catch (err) {
      notice = {
        variant: "error",
        message: friendlyErrorMessage(
          err,
          ar ? "تعذر تجهيز صورة المشاركة." : "Unable to prepare the share image.",
        ),
      };
    } finally {
      setSharingCode("");
    }
    if (notice) await showPopup(notice);
  }

  const stockedItems = filterItemsWithPositiveCountryEodStock(items, eodStock);
  const pricedRecommendation = (list) => filterItemsWithPositiveCountryEodStock(
    (list || []).filter((item) => hasCataloguePrice(priceList[item.item_code])),
    eodStock,
  );
  const {
    recommended: recommendedItems,
    notBoughtRecently: staleItems,
    buyingLess: decliningItems,
    browse: browseItems,
  } = catalogueItemGroups(
    stockedItems,
    pricedRecommendation(newItems),
    historyReady,
    pricedRecommendation(notBoughtRecently),
    pricedRecommendation(buyingLess),
  );
  const filteredCodes = new Set(stockedItems.map((item) => normalizeCatalogueCode(item.item_code)));
  const recommendationRows = [...recommendedItems, ...staleItems, ...decliningItems];
  const catalogueExportCandidates = [
    ...recommendationRows.filter((item) => filteredCodes.has(normalizeCatalogueCode(item.item_code))),
    ...browseItems,
  ];
  const exportItems = catalogueItemsWithPhotos(catalogueExportCandidates, details);
  const unpricedCartCodes = Object.keys(quantities).filter((code) => Number(quantities[code]) > 0 && !hasCataloguePrice(priceList[code]));
  const lastPage = Math.max(0, Math.ceil(browseItems.length / PAGE_SIZE) - 1);
  const currentPage = Math.min(page, lastPage);
  const visible = browseItems.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const groups = [
    ...(historyReady ? [
      {
        key: "new",
        title: ar ? "أصناف جديدة" : "New Items",
        hint: ar ? "أصناف لم يشترها هذا العميل من قبل" : "Items this customer has never bought",
        empty: ar ? "لا توجد توصيات لأصناف جديدة لهذا العميل." : "No new item recommendations for this customer.",
        items: recommendedItems,
      },
      {
        key: "stale",
        title: ar ? "لم يُشترَ منذ فترة" : "Not Bought Since Long",
        hint: ar ? "أصناف اشتراها سابقاً وأقدمها شراءً" : "Previously purchased items with the oldest last purchase",
        empty: ar ? "لا توجد أصناف لم تُشترَ منذ فترة." : "No items are waiting since an old purchase.",
        items: staleItems,
      },
      {
        key: "less",
        title: ar ? "يشتري أقل" : "Buying Less",
        hint: ar ? "أصناف الكمية الحالية فيها أقل من المتوسط" : "Items currently buying below their historical average quantity",
        empty: historyMonthCount < 2
          ? (ar ? "يلزم سجل مشتريات لشهرين على الأقل." : "At least 2 months of purchase history are required.")
          : (ar ? "لا توجد أصناف يشتريها العميل أقل من المعتاد." : "No items are below this customer's usual quantity."),
        items: decliningItems,
      },
    ] : []),
    { key: "all", items: visible },
  ];

  async function exportCatalogue() {
    if (!catalogueExportCandidates.length || exporting || sharingCode) return;
    if (!exportItems.length) {
      await showPopup({
        title: ar ? "تصدير الكتالوج" : "Export catalogue",
        message: ar
          ? "لا توجد صور للمنتجات المطابقة. التصدير يرسل فقط المنتجات التي لها صور."
          : "None of the matching products have a photo. Export sends only products that have images.",
        choices: [{ id: "ok", label: ar ? "حسناً" : "OK" }],
      });
      return;
    }
    const choice = await showPopup({
      title: ar ? "تصدير الكتالوج" : "Export catalogue",
      message: ar
        ? `تجهيز صور المنتجات التي لها صور فقط (${exportItems.length})؟ المنتجات بدون صورة لن تُرسل.`
        : `Prepare WhatsApp photos for the ${exportItems.length} matching products that have images? Products without a photo are left out.`,
      choices: [
        { id: "cancel", label: ar ? "إلغاء" : "Cancel" },
        { id: "without", label: ar ? "بدون السعر" : "Without price" },
        { id: "yes", label: ar ? "مع السعر" : "With price" },
      ],
    });
    if (choice !== "yes" && choice !== "without") return;
    const includePrice = choice === "yes";
    setExporting(true);
    setExportProgress(ar ? "جاري الترجمة" : "Translating");
    setError("");
    const files = [];
    const skipped = [];
    let notice = null;
    try {
      const dictionary = new Map();
      const unknownWords = catalogueShareUnknownWords(exportItems.flatMap((item) => {
        const detail = itemDetail(item);
        return [item.item_name, detail.packing, detail.sellingUnit];
      }));
      let translatedCount = 0;
      await mapWithLimit(unknownWords, 6, async (word) => {
        const translated = await translateSharePhrase(word);
        if (translated && catalogueShareLatinWords(translated).length === 0) dictionary.set(word, translated);
        translatedCount += 1;
        setExportProgress(ar
          ? `ترجمة ${translatedCount} / ${unknownWords.length}`
          : `Translating ${translatedCount} / ${unknownWords.length}`);
      });
      const token = await catalogueAccessToken();
      let prepared = 0;
      const batches = await mapWithLimit(exportItems, 4, async (item) => {
        try {
          const detail = itemDetail(item);
          const lines = buildCatalogueShareLines({
            name: item.item_name,
            nameArabic: catalogueShareTextFromDictionary(item.item_name, dictionary),
            code: item.item_code,
            packing: detail.packing,
            packingArabic: catalogueShareTextFromDictionary(detail.packing, dictionary),
            sellingUnit: detail.sellingUnit,
            unitArabic: catalogueShareTextFromDictionary(detail.sellingUnit, dictionary),
            includePrice,
            ...pricedShareFields(item, includePrice, detail.packing),
            pricingType,
            region: pricingRegion,
          });
          const frontPhoto = catalogueFrontPhoto(detail.photos);
          const itemFiles = await buildCatalogueShareFiles({
            photos: frontPhoto ? [frontPhoto] : [],
            lines,
            loadPhoto: (photo) => loadSharePhoto(photo, token),
            fileCode: item.item_code,
            requirePhoto: true,
            limit: 1,
          });
          if (!itemFiles.length) {
            skipped.push(item.item_code);
            prepared += 1;
            setExportProgress(ar
              ? `الصور ${prepared} / ${exportItems.length}`
              : `Photos ${prepared} / ${exportItems.length}`);
            return [];
          }
          prepared += 1;
          setExportProgress(ar
            ? `الصور ${prepared} / ${exportItems.length}`
            : `Photos ${prepared} / ${exportItems.length}`);
          return itemFiles;
        } catch {
          skipped.push(item.item_code);
          prepared += 1;
          setExportProgress(ar
            ? `الصور ${prepared} / ${exportItems.length}`
            : `Photos ${prepared} / ${exportItems.length}`);
          return [];
        }
      });
      files.push(...batches.flat());
      if (!files.length) throw new Error(ar ? "تعذر تجهيز صور المنتجات." : "Unable to prepare the product photos.");
      const dialogTitle = ar ? "مشاركة على واتساب" : "Share on WhatsApp";
      const result = await shareTextAndFilesOnWhatsapp("", files, {
        title: ar ? "كتالوج المنتجات" : "Product catalogue",
        dialogTitle,
        keepSeparateFiles: true,
      });
      if (!(result.success || result.reason === "cancelled")) {
        notice = {
          variant: "info",
          message: ar
            ? "الصور جاهزة وفيها التفاصيل بالإنجليزية والعربية. اضغط مشاركة على واتساب. لن يُرسل نص منفصل."
            : "The photos are ready with the details in English and Arabic. Tap Share on WhatsApp. No separate text is sent.",
          whatsappFiles: files,
          whatsappKeepSeparateFiles: true,
        };
      }
    } catch (err) {
      notice = {
        variant: "error",
        message: friendlyErrorMessage(
          err,
          ar ? "تعذر تجهيز صور الكتالوج." : "Unable to prepare the catalogue photos.",
        ),
      };
    } finally {
      setExporting(false);
      setExportProgress("");
    }
    if (skipped.length) {
      setError(ar
        ? `تعذر تجهيز: ${skipped.join(", ")}`
        : `Unable to prepare: ${skipped.join(", ")}`);
    }
    if (notice) await showPopup(notice);
  }

  async function updateFromDrive() {
    if (!canManagePhotos || driveSyncing) return;
    setDriveSyncing(true);
    setError("");
    setDriveNotice(ar ? "جاري فحص صور جوجل درايف..." : "Checking Google Drive for new photos...");
    try {
      const payload = await request("/api/product-catalogue/drive-sync", { method: "POST" }, 240000);
      const added = Number(payload.added || 0);
      const updated = Number(payload.updated || 0);
      if (payload.alreadyRunning) {
        setDriveNotice(ar ? "تحديث الصور يعمل بالفعل." : "A photo update is already running.");
      } else if (added || updated) {
        setDriveNotice(payload.limited
          ? (ar ? `أُضيفت ${added} وحُدثت ${updated}. اضغط مرة أخرى لإكمال الباقي.` : `Added ${added} and updated ${updated}. Press again to bring in the rest.`)
          : (ar ? `أُضيفت ${added} وحُدثت ${updated} من درايف.` : `Added ${added} and updated ${updated} from Drive.`));
        await refresh();
      } else {
        setDriveNotice(ar ? "صور درايف محدّثة." : "Drive photos are already up to date.");
      }
    } catch (err) {
      setDriveNotice("");
      setError(err.message || (ar ? "تعذر تحديث الصور من درايف." : "Unable to update photos from Drive."));
    } finally {
      setDriveSyncing(false);
    }
  }

  return (
    <section className={`moduleSection ${styles.catalogue}`}>
      <div className="moduleSectionHeader">
        <h2>{ar ? "تصفح المنتجات" : "Shop the catalogue"}</h2>
        <span>{stockedItems.length} {ar ? "منتج" : "products"} · {pricingRegionLabel(pricingRegion)}</span>
      </div>
      {nearestCustomers}
      <div className={styles.customer} id="catalogue-customer">
        <label htmlFor="catalogue-order-customer">{ar ? "العميل للطلب" : "Order customer"}</label>
        <div className="moduleCustomerSearch"
          onFocus={() => setCustomerSearchOpen(true)}
          onBlur={(event) => {
            if (customerPickLock.current) return;
            if (!event.currentTarget.contains(event.relatedTarget)) setCustomerSearchOpen(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setCustomerSearchOpen(false);
            if (event.key === "Enter") {
              const typed = customerSearch.trim().toUpperCase();
              const exact = customerSuggestions.find((customer) => String(customer.customer_code || "").trim().toUpperCase() === typed);
              const pick = exact || (customerSuggestions.length === 1 ? customerSuggestions[0] : null);
              if (!pick) return;
              event.preventDefault();
              onCustomer(pick.customer_code, pick.customer_name);
              setCustomerSearchOpen(false);
            }
          }}>
          <ExpandableSearch id="catalogue-order-customer" inputClassName="moduleInput" type="search"
            placeholder={ar ? "ابحث عن العميل بالرمز أو الاسم" : "Search customer by code or name"}
            value={customerSearch} autoComplete="off" language={language}
            onChange={(event) => {
              onCustomerSearch(event.target.value);
              setCustomerSearchOpen(true);
            }} />
          {customerSearchOpen && customerSearch.trim() && (
            <div className="moduleCustomerSuggestions">
              {customerSuggestions.map((customer) => (
                <button
                  type="button"
                  key={customer.customer_code}
                  onMouseDown={(event) => event.preventDefault()}
                  onPointerDown={() => {
                    // iPhone Safari blurs the search box before click, which closed this list
                    // and dropped the tap. Select on pointer down so quantities unlock.
                    customerPickLock.current = true;
                    onCustomer(customer.customer_code, customer.customer_name);
                    setCustomerSearchOpen(false);
                    window.setTimeout(() => { customerPickLock.current = false; }, 0);
                  }}
                  onClick={() => {
                    onCustomer(customer.customer_code, customer.customer_name);
                    setCustomerSearchOpen(false);
                  }}
                >
                  <strong>{customer.customer_name}{customer.is_prospect ? (ar ? " (عميل محتمل)" : " (Prospect)") : ""}</strong>
                  <span>{customer.customer_code}</span>
                </button>
              ))}
              {customerSuggestions.length === 0 && <p role="status">{ar ? "لا يوجد عميل مطابق." : "No matching customers."}</p>}
            </div>
          )}
        </div>
        {selectedCustomer && <div className={styles.selectedCustomer}>
          <span>
            {ar ? "العميل المحدد:" : "Selected customer:"} {selectedCustomer.customer_code} - {selectedCustomer.customer_name}
            {selectedCustomer.is_prospect ? (ar ? " (عميل محتمل)" : " (Prospect)") : ""}
          </span>
          <div className={styles.selectedCustomerActions}>
            <GenerateOrderLinkButton
              key={selectedCustomer.customer_code}
              customerCode={selectedCustomer.customer_code}
              customerName={selectedCustomer.customer_name || ""}
              pricingRegion={pricingRegion}
              pricingType={pricingType}
              paymentType={paymentType}
              language={language}
              labelKey="sendCatalogue"
            />
            <button type="button" className="moduleInlineButton" onClick={() => {
              onCustomer("");
              onCustomerSearch("");
              setCustomerSearchOpen(false);
            }}>{ar ? "مسح العميل" : "Clear customer"}</button>
          </div>
        </div>}
      </div>
      <div className={styles.toolbar}>
        <label>{ar ? "طريقة الدفع" : "Payment type"}
          <select className="moduleInput" value={paymentType} onChange={(event) => onPaymentType(event.target.value)}>
            <option value="credit">{ar ? "آجل" : "Credit"}</option>
            <option value="cash">{ar ? "نقداً" : "Cash"}</option>
          </select>
        </label>
        <label>{ar ? "نوع التسعير" : "Pricing type"}
          <select className="moduleInput" value={pricingType} onChange={(event) => onPricingType(event.target.value)}>
            <option value="wholesale">{ar ? "الجملة" : "Wholesale"}</option>
            <option value="retail" disabled={!retailAvailable}>{ar ? "التجزئة" : "Retail"}</option>
          </select>
        </label>
        <label>{ar ? "مدينة التسعير" : "Pricing city"}
          <select className="moduleInput" value={pricingRegion} onChange={(event) => onPricingRegion(event.target.value)}>
            {allowedPricingRegions.map((region) => <option key={region} value={region}>{pricingRegionLabel(region)}</option>)}
          </select>
        </label>
        <label>{ar ? "البحث" : "Search"}
          <ExpandableSearch inputClassName="moduleInput" placeholder={ar ? "رمز الصنف أو الاسم أو الفئة" : "Item code, name, or category"} value={search} onChange={(event) => onSearch(event.target.value)} language={language} />
        </label>
        <label>{ar ? "الفئة" : "Category"}
          <MultiSelectDropdown
            label={ar ? "الفئة" : "Category"}
            allLabel={ar ? "كل الفئات" : "All categories"}
            language={ar ? "ar" : "en"}
            options={categories.filter((value) => value !== "ALL")}
            selected={category}
            onChange={onCategory}
          />
        </label>
        <button type="button" className="moduleInlineButton" disabled={Boolean(busy)} onClick={() => { void refresh(); }}>{ar ? "تحديث الصور" : "Refresh photos"}</button>
        {canManagePhotos && <button type="button" className="moduleInlineButton" disabled={Boolean(busy) || driveSyncing} onClick={() => { void updateFromDrive(); }}>{driveSyncing ? (ar ? "جاري التحديث من درايف" : "Updating from Drive") : (ar ? "تحديث من درايف" : "Update from Drive")}</button>}
        <button type="button" className="moduleInlineButton" disabled={loading || exporting || Boolean(sharingCode) || catalogueExportCandidates.length === 0} onClick={() => { void exportCatalogue(); }}>
          {exporting ? (exportProgress || (ar ? "جاري التجهيز" : "Preparing")) : (ar ? "تصدير" : "Export")}
        </button>
      </div>
      <p className="moduleHint">
        {ar ? "الأسعار قبل الضريبة. نوع التسعير والمدينة يطبقان على الطلب. كل بطاقة تعرض نسبة ومبلغ خصم النقد وخصم الكمية وإجمالي الصنف." : "Prices exclude VAT. Pricing type and city apply to your order. Each card shows cash and volume discount percent and amount, plus the item total."}
      </p>
      {!retailAvailable && <p className={styles.notice}>{ar ? "أسعار التجزئة غير متاحة لهذه المدينة. أعد المحاولة بعد مزامنة الأسعار." : "Retail prices are unavailable for this city. Retry after price sync."}</p>}
      {unpricedCartCodes.length > 0 && <p role="alert" className={styles.error}>
        {ar ? "بعض أصناف الطلب ليس لها سعر في المدينة ونوع التسعير المحددين. غيّر التسعير أو احذفها من مراجعة الطلب:" : "Some cart items have no price for this city and pricing type. Change pricing or remove them in order review:"} {unpricedCartCodes.join(", ")}
      </p>}
      {canManagePhotos && <p className="moduleHint">{ar ? "ارفع صور JPEG أو PNG أو WebP، بحد أقصى 3 ميجابايت للصورة. يمكن إضافة أكثر من صورة للصنف. تحديث من درايف يجلب الصور الجديدة كل 8 ساعات أيضاً." : "Upload JPEG, PNG, or WebP photos, up to 3 MB each. Add more than one photo per item for the carousel. Update from Drive also runs automatically every 8 hours."}</p>}
      {driveNotice && <p className="moduleHint" role="status">{driveNotice}</p>}
      {canManagePhotos && !photosReady && <p className={styles.notice}>{ar ? "تخزين الصور غير جاهز بعد. طبّق ترحيل الصور في Supabase." : "Photo storage is not ready yet. Apply the product catalogue photos migration in Supabase."}</p>}
      {loading && !offlineSaved && (
        <SkeletonHandoff loading skeleton={<CardListSkeleton cards={6} />} label={ar ? "جاري تحميل التعبئة..." : "Loading packing..."}>
          <p role="status">{ar ? "جاري تحميل التعبئة..." : "Loading packing..."}</p>
        </SkeletonHandoff>
      )}
      {offlineSaved && typeof navigator !== "undefined" && navigator.onLine === false && <p className="moduleHint">{ar ? "الصور والتعبئة محفوظة على هذا الجهاز." : "Photos and packing are saved on this device."}</p>}
      {error && <p role="alert" className={styles.error}>{error}</p>}
      {warnings.map((warning) => <p key={warning} className={styles.notice}>{warning}</p>)}
      {!selectedCustomer && <p className={styles.notice}><a href="#catalogue-customer">{ar ? "اختر العميل أدناه لإعداد الطلب." : "Choose a customer below to prepare an order."}</a> {ar ? "يمكنك تصفح جميع المنتجات الآن." : "You can browse all products now."}</p>}
      {selectedCustomer && historyLoading && <p role="status">{ar ? "جاري تحميل توصيات العميل..." : "Loading customer recommendations..."}</p>}
      {groups.map((group) => <section key={group.key}>
        {group.key === "all" ? <h3>{ar ? "جميع المنتجات" : "All products"}</h3> : <>
          <h3>{group.title}</h3>
          <p className="moduleHint">{group.hint}</p>
          {group.items.length === 0 && <p>{group.empty}</p>}
        </>}
        <div className={styles.grid}>
        {group.items.map((item) => {
          const detail = details[item.item_code] || {};
          const qty = Number(quantities[item.item_code] || 0);
          const price = Number(priceList[item.item_code]);
          const hasPrice = hasCataloguePrice(price);
          const priced = catalogueCardPrice(item, {
            price, quantity: qty, paymentType, cashDiscountMap, valueDiscountMap, schemeApplications,
          });
          const cashRate = lookupDiscountRate(cashDiscountMap, item.item_code);
          const isCashPayment = normalizePaymentType(paymentType) === "cash";
          const valueSlabs = lookupValueDiscountSlabs(valueDiscountMap, item.item_code);
          const volumeSlabRows = VALUE_DISCOUNT_SLABS
            .map((threshold) => ({
              threshold,
              rate: Number(valueSlabs[String(threshold)] || 0),
            }))
            .filter((slab) => slab.rate > 0);
          const showCashDiscountRow = cashRate > 0;
          const showVolumeDiscountRows = volumeSlabRows.length > 0;
          const discounted = priced.rate < price - 0.000001;
          const disabled = !selectedCustomer || !hasPrice;
          const availableStock = countryEodStockQty(eodStock, item.item_code);
          const availableDisplay = countryEodStockDisplayQty(eodStock, item.item_code);
          const availableLabel = formatEodStockAvailableLabel(availableStock, language, qty, eodStock, item.item_code);
          const overStock = isEodStockQtyOverAvailable(qty, availableDisplay);
          const stockCap = enforceEodStockCap ? availableDisplay : null;
          const packingKnown = hasCataloguePacking(detail.packing);
          const unitOptions = catalogueOrderUnitOptions(eodStock?.masterUnits, item.item_code, detail.packing);
          const unit = pickOrderUnit(unitOptions, orderUnitChoice[item.item_code]);
          const perMaster = unit?.perMaster || 1;
          const shownQty = unit ? orderQtyInUnit(qty, perMaster) : qty;
          // Piece rate only when packing is known — never invent from Tally alone.
          const baseUnitPrice = hasPrice && packingKnown && (!unit || unit.key === "master")
            ? catalogueBaseUnitRate(priced.rate, eodStock?.masterUnits, item.item_code, detail.packing)
            : null;
          const showLinePricing = hasPrice && (qty > 0 || showCashDiscountRow || showVolumeDiscountRows);
          const cashAmountLabel = !isCashPayment
            ? (ar ? " · نقداً فقط" : " · Cash only")
            : qty > 0
              ? ` · ${formatMoneyAmount(priced.cashDiscountAmount)} ﷼`
              : (ar ? " · أدخل الكمية" : " · enter qty");
          return (
            <article key={item.item_code} className={`${styles.card} ${qty > 0 ? styles.selected : ""}`}>
              <PhotoCarousel photos={detail.photos || []} name={item.item_name} language={language} busy={Boolean(busy)} syncing={savingPhotos}
                onRemove={canManagePhotos ? (id) => remove(item.item_code, id) : undefined} />
              <div className={styles.cardBody}>
                <span className={styles.category}>{item.category}</span>
                <h3>{item.item_name}</h3>
                <div className="moduleCode">{item.item_code}</div>
                <p className={styles.packing}>
                  <strong>{ar ? "التعبئة" : "Packing"}:</strong> {detail.packing || (ar ? "حجم العبوة غير متوفر" : "Pack size not available")}
                  {detail.sellingUnit && <span><strong>{ar ? "وحدة البيع" : "Selling unit"}:</strong> {detail.sellingUnit}</span>}
                </p>
                <div className={styles.priceRow}>
                  {discounted && <del className={styles.originalPrice}>{formatMoneyAmount(orderRateInUnit(price, perMaster))} ﷼</del>}
                  <strong className={styles.price}>{hasPrice ? `${formatMoneyAmount(orderRateInUnit(priced.rate, perMaster))} ﷼` : (ar ? "السعر غير متوفر" : "Price unavailable")}</strong>
                  {baseUnitPrice ? (
                    <span className={styles.baseUnitPrice}>
                      {formatMoneyAmount(baseUnitPrice.rate)} ﷼ {ar ? "لكل" : "per"} {baseUnitPrice.label}
                    </span>
                  ) : null}
                </div>
                {discounted && <span className={styles.discountLabel}>
                  {[
                    priced.applied.cash && `${ar ? "خصم نقدي" : "Cash discount"} ${formatDiscountPercent(cashRate)}`,
                    priced.applied.value && `${ar ? "خصم الكمية" : "Volume discount"} ${formatDiscountPercent(priced.valueDiscountRate)}`,
                    priced.applied.scheme && (ar ? "عرض" : "Scheme"),
                  ].filter(Boolean).join(" + ")}
                </span>}
                {showLinePricing && (
                  <div className={styles.linePricing} aria-live="polite">
                    {showCashDiscountRow && (
                      <div className={styles.linePricingRow}>
                        <span>{ar ? "خصم نقدي" : "Cash discount"}</span>
                        <span className={priced.applied.cash ? undefined : styles.linePricingMuted}>
                          {formatDiscountPercent(cashRate)}
                          {cashAmountLabel}
                        </span>
                      </div>
                    )}
                    {volumeSlabRows.map((slab) => {
                      const slabApplied = priced.applied.value
                        && Number(priced.valueDiscountRate) > 0
                        && Math.abs(Number(priced.valueDiscountRate) - slab.rate) < 0.000001;
                      const slabAmountLabel = qty <= 0
                        ? (ar ? " · أدخل الكمية" : " · enter qty")
                        : slabApplied
                          ? ` · ${formatMoneyAmount(priced.valueDiscountAmount)} ﷼`
                          : "";
                      return (
                        <div key={`volume-${slab.threshold}`} className={styles.linePricingRow}>
                          <span>
                            {ar ? "خصم الكمية" : "Volume"} ≥ {formatMoneyAmount(slab.threshold)}
                          </span>
                          <span className={slabApplied ? undefined : styles.linePricingMuted}>
                            {formatDiscountPercent(slab.rate)}
                            {slabAmountLabel}
                          </span>
                        </div>
                      );
                    })}
                    {qty > 0 && (
                      <div className={`${styles.linePricingRow} ${styles.linePricingTotal}`}>
                        <span>{ar ? "إجمالي الصنف" : "Item total"}</span>
                        <strong>{formatMoneyAmount(priced.lineValue)} ﷼</strong>
                      </div>
                    )}
                  </div>
                )}
                {hasPrice && unit ? (
                  <span className="moduleCode">{ar ? "لكل" : "per"} {unit.label}</span>
                ) : hasPrice && detail.sellingUnit ? (
                  <span className="moduleCode">{ar ? "لكل" : "per"} {detail.sellingUnit}</span>
                ) : null}
                <button
                  type="button"
                  className={styles.share}
                  disabled={Boolean(sharingCode) || Boolean(busy)}
                  onClick={() => { void shareItem(item, detail); }}
                >
                  {sharingCode === item.item_code
                    ? (ar ? "جاري تجهيز الصورة..." : "Preparing photo...")
                    : (ar ? "مشاركة واتساب" : "Share on WhatsApp")}
                </button>
                <div className={styles.qty}>
                  <button type="button" disabled={disabled || qty <= 0} aria-label={`${ar ? "تقليل" : "Decrease"} ${item.item_name}`} onClick={() => (unit ? onQty(item.item_code, stepOrderQtyInUnit(qty, perMaster, -1)) : onDecrease(item.item_code))}>-</button>
                  <input
                    type="number"
                    min="0"
                    max={stockCap == null ? undefined : (unit ? orderQtyInUnit(stockCap, perMaster) : stockCap)}
                    step="1"
                    disabled={disabled}
                    aria-label={`${ar ? "الكمية" : "Quantity"} ${item.item_name}`}
                    value={shownQty || ""}
                    onChange={(event) => onQty(item.item_code, unit ? orderQtyToMaster(event.target.value, perMaster) : event.target.value)}
                  />
                  <button
                    type="button"
                    disabled={disabled || (stockCap != null && qty >= stockCap)}
                    aria-label={`${ar ? "إضافة" : "Add"} ${item.item_name}`}
                    onClick={() => (unit ? onQty(item.item_code, stepOrderQtyInUnit(qty, perMaster, 1)) : onIncrease(item.item_code))}
                  >
                    +
                  </button>
                </div>
                {unit ? (
                  <select
                    className="moduleCode"
                    disabled={disabled}
                    aria-label={`${ar ? "الوحدة" : "Unit"} ${item.item_name}`}
                    value={unit.key}
                    onChange={(event) => setOrderUnitChoice((current) => ({ ...current, [item.item_code]: event.target.value }))}
                  >
                    {unitOptions.map((option) => (
                      <option key={option.key} value={option.key}>{option.label}</option>
                    ))}
                  </select>
                ) : null}
                {availableLabel ? (
                  <div className={`${styles.stockAvailable}${overStock ? ` ${styles.stockOver}` : ""}`}>{availableLabel}</div>
                ) : null}
                {canManagePhotos && (
                  <label className={styles.upload}>
                    {ar ? "رفع صورة" : "Upload photo"}
                    <input type="file" accept="image/jpeg,image/png,image/webp"
                      disabled={!photosReady || Boolean(busy)}
                      aria-label={`${ar ? "رفع صورة" : "Upload photo"} ${item.item_code}`}
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        void upload(item.item_code, file);
                      }} />
                  </label>
                )}
              </div>
            </article>
          );
        })}
        </div>
      </section>)}
      {stockedItems.length === 0 && <p>{ar ? "لا توجد منتجات تطابق البحث." : "No products match these filters."}</p>}
      {lastPage > 0 && <div className={styles.pagination}>
        <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>{ar ? "السابق" : "Previous"}</button>
        <span aria-live="polite">{currentPage + 1} / {lastPage + 1}</span>
        <button type="button" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)}>{ar ? "التالي" : "Next"}</button>
      </div>}
      <div className={styles.cart}>
        <div><strong>{selectedCount} {ar ? "صنف في الطلب" : "items in your order"}</strong><span>{formatMoneyAmount(orderTotal)} ﷼ {ar ? "شامل الضريبة" : "incl. VAT"}</span></div>
        <a className="modulePrimaryButton" href={selectedCustomer ? "#catalogue-order-review" : "#catalogue-customer"}>{ar ? "مراجعة الطلب" : "Review order"}</a>
      </div>
      {orderLines.length > 0 && <details className={styles.cartDetails}>
        <summary>{ar ? "الأصناف المختارة" : "Selected items"}</summary>
        {orderLines.map((line) => <div key={line.item_code}><span>{line.item_code} · {line.item_name}</span><strong>{quantities[line.item_code]} · {formatMoneyAmount(line.lineTotal)} ﷼</strong><button type="button" onClick={() => onQty(line.item_code, 0)}>{ar ? "إزالة" : "Remove"}</button></div>)}
      </details>}
    </section>
  );
}
