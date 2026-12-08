#!/usr/bin/env node
/**
 * Inspect Play tracks and promote the newest eligible release to production.
 *
 * Env:
 *   PLAY_STORE_SERVICE_ACCOUNT_JSON — full service-account JSON
 *   PLAY_PACKAGE_NAME — default com.madiba.sfa
 *   PLAY_PROMOTE_STATUS — draft | completed (default draft)
 *   PLAY_SOURCE_TRACK — optional force source track (internal | alpha | beta)
 *   PLAY_DRY_RUN — if "1", only print track status
 */
import { google } from "googleapis";

const PACKAGE_NAME = String(process.env.PLAY_PACKAGE_NAME || "com.madiba.sfa").trim();
const STATUS = String(process.env.PLAY_PROMOTE_STATUS || "draft").trim();
const FORCE_SOURCE = String(process.env.PLAY_SOURCE_TRACK || "").trim();
const DRY_RUN = String(process.env.PLAY_DRY_RUN || "").trim() === "1";

const SOURCE_ORDER = ["alpha", "internal", "beta"];

function loadCredentials() {
  const raw = process.env.PLAY_STORE_SERVICE_ACCOUNT_JSON;
  if (!raw) {
    throw new Error("PLAY_STORE_SERVICE_ACCOUNT_JSON is not set");
  }
  return JSON.parse(raw);
}

function releaseVersionCodes(track) {
  const releases = Array.isArray(track?.releases) ? track.releases : [];
  const codes = [];
  for (const release of releases) {
    for (const code of release.versionCodes || []) {
      codes.push(Number(code));
    }
  }
  return codes.filter((n) => Number.isFinite(n));
}

function summarizeTrack(track) {
  const releases = Array.isArray(track?.releases) ? track.releases : [];
  return {
    track: track?.track,
    releases: releases.map((r) => ({
      name: r.name || null,
      status: r.status || null,
      userFraction: r.userFraction ?? null,
      versionCodes: (r.versionCodes || []).map(Number),
    })),
  };
}

function pickSourceTrack(tracks) {
  if (FORCE_SOURCE) {
    const forced = tracks.find((t) => t.track === FORCE_SOURCE);
    if (!forced || releaseVersionCodes(forced).length === 0) {
      throw new Error(`Forced source track "${FORCE_SOURCE}" has no version codes`);
    }
    return forced;
  }

  let best = null;
  let bestCode = -1;
  for (const preferred of SOURCE_ORDER) {
    const track = tracks.find((t) => t.track === preferred);
    if (!track) continue;
    const codes = releaseVersionCodes(track);
    if (!codes.length) continue;
    const maxCode = Math.max(...codes);
    if (maxCode > bestCode) {
      best = track;
      bestCode = maxCode;
    }
  }
  if (!best) {
    throw new Error("No internal/alpha/beta release with version codes found to promote");
  }
  return best;
}

async function main() {
  if (!["draft", "completed"].includes(STATUS)) {
    throw new Error(`PLAY_PROMOTE_STATUS must be draft or completed (got ${STATUS})`);
  }

  const credentials = loadCredentials();
  const auth = new google.auth.GoogleAuth({
    credentials,
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });
  const androidpublisher = google.androidpublisher({ version: "v3", auth });

  const edit = await androidpublisher.edits.insert({ packageName: PACKAGE_NAME });
  const editId = edit.data.id;
  if (!editId) throw new Error("Play edits.insert returned no edit id");

  try {
    const listed = await androidpublisher.edits.tracks.list({
      packageName: PACKAGE_NAME,
      editId,
    });
    const tracks = listed.data.tracks || [];
    const summary = tracks.map(summarizeTrack);
    console.log(JSON.stringify({ packageName: PACKAGE_NAME, dryRun: DRY_RUN, tracks: summary }, null, 2));

    if (DRY_RUN) {
      console.log("Dry run only — no promote.");
      return;
    }

    const source = pickSourceTrack(tracks);
    const versionCodes = [...new Set(releaseVersionCodes(source))].sort((a, b) => a - b);
    const maxCode = Math.max(...versionCodes);
    const releaseName = `1.0.${maxCode}`;

    console.log(
      JSON.stringify(
        {
          promotingFrom: source.track,
          versionCodes,
          releaseName,
          productionStatus: STATUS,
        },
        null,
        2,
      ),
    );

    await androidpublisher.edits.tracks.update({
      packageName: PACKAGE_NAME,
      editId,
      track: "production",
      requestBody: {
        track: "production",
        releases: [
          {
            name: releaseName,
            status: STATUS,
            versionCodes: versionCodes.map(String),
          },
        ],
      },
    });

    const committed = await androidpublisher.edits.commit({
      packageName: PACKAGE_NAME,
      editId,
    });

    console.log(
      JSON.stringify(
        {
          ok: true,
          committedEditId: committed.data.id || editId,
          productionStatus: STATUS,
          versionCodes,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    try {
      await androidpublisher.edits.delete({ packageName: PACKAGE_NAME, editId });
    } catch {
      // ignore cleanup failures
    }
    const apiMessage =
      error?.response?.data?.error?.message ||
      error?.errors?.[0]?.message ||
      error?.message ||
      String(error);
    console.error(apiMessage);
    if (error?.response?.data) {
      console.error(JSON.stringify(error.response.data, null, 2));
    }
    process.exitCode = 1;
  }
}

main();
