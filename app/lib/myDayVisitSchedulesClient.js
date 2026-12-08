export async function fetchMyDayVisitSchedules(accessToken, customerCodes = []) {
  const token = String(accessToken || "").trim();
  if (!token) throw new Error("Not authenticated");

  const codes = [...new Set(
    (customerCodes || [])
      .map((code) => String(code || "").trim().toUpperCase())
      .filter(Boolean),
  )];

  const response = await fetch("/api/my-day/visit-schedules", {
    method: "POST",
    cache: "no-store",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ customerCodes: codes }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.success) {
    throw new Error(payload.error || "Unable to load visit schedules.");
  }
  return Array.isArray(payload.schedules) ? payload.schedules : [];
}
