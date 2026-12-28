import {
  APP_ONLY_POLICY_SETTING_KEY,
  APP_ONLY_RELEASE_API_URL,
  parseAppOnlyPolicy,
  requiredVersionFromRelease,
  resolveAppOnlyRequiredVersion,
} from "./appOnlyAccess.js";

const RELEASE_CACHE_MS = 10 * 60 * 1000;
let releaseCache = { versionCode: 0, at: 0 };

async function loadReleaseRequiredVersion(now = Date.now()) {
  if (releaseCache.at && now - releaseCache.at < RELEASE_CACHE_MS) return releaseCache.versionCode;
  releaseCache = { ...releaseCache, at: now };
  try {
    const response = await fetch(APP_ONLY_RELEASE_API_URL, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "madiba-sfa" },
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    if (response.ok) {
      const versionCode = requiredVersionFromRelease(await response.json());
      if (versionCode) releaseCache = { versionCode, at: now };
    }
  } catch {
    // Keep the last known required build when GitHub is unreachable.
  }
  return releaseCache.versionCode;
}

export async function loadAppOnlyPolicy(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", APP_ONLY_POLICY_SETTING_KEY)
    .maybeSingle();
  if (error) throw error;

  const policy = parseAppOnlyPolicy(data?.setting_value);
  const releaseVersionCode = await loadReleaseRequiredVersion();

  if (releaseVersionCode > policy.requiredVersionCode) {
    await admin.from("system_settings").upsert({
      setting_key: APP_ONLY_POLICY_SETTING_KEY,
      setting_value: JSON.stringify({
        enabled: policy.enabled,
        requiredVersionCode: releaseVersionCode,
        ...(policy.overrideVersionCode ? { overrideVersionCode: policy.overrideVersionCode } : {}),
      }),
    }, { onConflict: "setting_key" });
  }

  return {
    enabled: policy.enabled,
    requiredVersionCode: resolveAppOnlyRequiredVersion(policy, releaseVersionCode),
  };
}
