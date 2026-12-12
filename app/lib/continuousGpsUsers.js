export const CONTINUOUS_GPS_USER_IDS = new Set([
  "22c23484-4bb5-413d-9038-77690b334629", // AHMED NABIL
  "34cf89cb-7526-498d-b735-d23f8d09496e", // sohail (SM005)
  "00d5223b-348a-429f-ba2e-942250040bf6", // ABDUL REHMAN
  "8eeeffe7-8af7-4326-84cd-267f30921ea0", // FAZLUR RAHMAN
].map((id) => id.toLowerCase()));

export const CONTINUOUS_GPS_START_HOUR_KSA = 8;  // 08:00 KSA
export const CONTINUOUS_GPS_END_HOUR_KSA = 22;   // 22:00 KSA (10:00 PM)
export const CONTINUOUS_GPS_TOKEN_TTL_MS = 100 * 365 * 24 * 60 * 60 * 1000; // effectively unlimited (100 years)

export function isContinuousGpsUser(userId) {
  return CONTINUOUS_GPS_USER_IDS.has(String(userId || "").trim().toLowerCase());
}

export function getKsaHour(now = new Date()) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    hour12: false,
  });
  const hourPart = formatter.formatToParts(now).find((p) => p.type === "hour")?.value;
  const hour = Number(hourPart) % 24;
  return Number.isFinite(hour) ? hour : 0;
}

export function isWithinContinuousGpsWindow(now = new Date()) {
  const hour = getKsaHour(now);
  return hour >= CONTINUOUS_GPS_START_HOUR_KSA && hour < CONTINUOUS_GPS_END_HOUR_KSA;
}
