import { CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM } from "./customerLocation.js";
import { haversineDistanceKm, hasGpsCoordinates } from "./geo.js";

export const COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS = Math.round(
  CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM * 1000,
);
export const COLLECTOR_LOGIN_NEAR_CUSTOMER_KM = CUSTOMER_LOCATION_DISTANCE_THRESHOLD_KM;
export const COLLECTOR_LOGIN_NEAR_CUSTOMER_POPUP_KEY = "madiba_collector_login_near_customer_popup";

export function collectorLoginNearCustomerPopupKey(userId, reportDate) {
  return `${COLLECTOR_LOGIN_NEAR_CUSTOMER_POPUP_KEY}:${String(reportDate || "").trim()}:${String(userId || "").trim()}`;
}

export function hasShownCollectorLoginNearCustomerPopup(userId, reportDate, storage = globalThis.localStorage) {
  if (!storage || !userId || !reportDate) return false;
  try {
    return storage.getItem(collectorLoginNearCustomerPopupKey(userId, reportDate)) === "1";
  } catch {
    return false;
  }
}

export function markCollectorLoginNearCustomerPopupShown(userId, reportDate, storage = globalThis.localStorage) {
  if (!storage || !userId || !reportDate) return;
  try {
    storage.setItem(collectorLoginNearCustomerPopupKey(userId, reportDate), "1");
  } catch {
    // Ignore storage failures; the warning can appear again later.
  }
}

export function customerGpsBoundingBox(latitude, longitude, meters = COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS) {
  const lat = Number(latitude);
  const lng = Number(longitude);
  const radius = Math.max(1, Number(meters) || COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;

  const latDelta = radius / 111320;
  const cos = Math.cos((lat * Math.PI) / 180);
  const lngDelta = radius / (111320 * Math.max(0.2, Math.abs(cos)));
  return {
    minLat: lat - latDelta,
    maxLat: lat + latDelta,
    minLng: lng - lngDelta,
    maxLng: lng + lngDelta,
  };
}

export function findNearestCustomerPinWithinMeters(
  customers,
  location,
  maxMeters = COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS,
) {
  if (!hasGpsCoordinates(location)) return null;
  const lat = Number(location.latitude);
  const lng = Number(location.longitude);
  const limitMeters = Math.max(1, Number(maxMeters) || COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS);
  let nearest = null;

  for (const customer of Array.isArray(customers) ? customers : []) {
    const customerLat = customer?.latitude ?? customer?.customer_latitude;
    const customerLng = customer?.longitude ?? customer?.customer_longitude;
    if (!hasGpsCoordinates({ latitude: customerLat, longitude: customerLng })) continue;

    const distanceKm = haversineDistanceKm(lat, lng, Number(customerLat), Number(customerLng));
    if (!Number.isFinite(distanceKm)) continue;
    const distanceMeters = distanceKm * 1000;
    if (distanceMeters > limitMeters) continue;
    if (!nearest || distanceMeters < nearest.distanceMeters) {
      nearest = {
        customerCode: String(customer.customer_code || customer.customerCode || "").trim().toUpperCase(),
        customerName: String(customer.customer_name || customer.customerName || "").trim(),
        distanceMeters: Math.round(distanceMeters),
      };
    }
  }

  return nearest;
}

export function isNearAnyCustomerPin(customers, location, maxMeters = COLLECTOR_LOGIN_NEAR_CUSTOMER_METERS) {
  return Boolean(findNearestCustomerPinWithinMeters(customers, location, maxMeters));
}

export function shouldWarnCollectorLoginAwayFromCustomer({
  collectionOnly = false,
  loginLocation = null,
  nearCustomer = null,
} = {}) {
  if (!collectionOnly) return false;
  if (!hasGpsCoordinates(loginLocation)) return false;
  return nearCustomer === false;
}

export function shouldKeepCollectorAwayFromCustomerBanner({
  collectionOnly = false,
  warningActive = false,
  currentlyNearCustomer = null,
} = {}) {
  if (!collectionOnly || !warningActive) return false;
  return currentlyNearCustomer !== true;
}

export function getCollectorLoginNearCustomerCopy() {
  return {
    titleEn: "Login away from customers",
    titleAr: "تسجيل الدخول بعيداً عن العملاء",
    bodyEn: "You logged in more than 500 m from any customer. This time will not be counted as time on field until you are near a client.",
    bodyAr: "سجّلت الدخول على بعد أكثر من 500 م من أي عميل. لن يُحتسب هذا الوقت كوقت في الميدان حتى تكون قريباً من عميل.",
    bannerEn: "Time on field is not counting yet. Move within 500 m of a client.",
    bannerAr: "الوقت في الميدان لا يُحتسب بعد. اقترب لمسافة 500 م من عميل.",
    okEn: "OK",
    okAr: "حسناً",
  };
}
