import { randomUUID } from "node:crypto";
import {
  EXPECTED_STOCKED_SALES_CHANGE_EMAIL_KEY_PREFIX,
  EXPECTED_STOCKED_SALES_CHANGE_EMAIL_SNAPSHOT_KEY,
  EXPECTED_STOCKED_SALES_CHANGE_MONEY_EPS,
  buildExpectedStockedSalesChangeEmail,
  diffExpectedStockedSalesChange,
  expectedStockedSalesChangeEmailCc,
  expectedStockedSalesChangeEmailClaimKey,
  expectedStockedSalesChangeEmailRecipients,
  summarizeExpectedStockedChangeSnapshot,
} from "./expectedStockedSalesChangeEmail.js";
import {
  loadExpectedStockedSalesReport,
  loadExpectedStockedSalesReportComparison,
} from "./expectedStockedSalesServer.js";
import { getMailerConfig, isEmailConfigured, sendEmail } from "./mailer.js";
import { getKsaDateString, getKsaWeekdayIndex } from "./workdayActivity.js";

function truthyFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes";
}

function normalizeReportDate(value, now = new Date()) {
  const explicit = String(value || "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(explicit)) return explicit;
  return getKsaDateString(now);
}

export function resolveExpectedStockedSalesChangeEmailSchedule(now = new Date(), {
  date = "",
  force = false,
} = {}) {
  const reportDate = normalizeReportDate(date, now);
  if (force || String(date || "").trim()) {
    return { date: reportDate, skipped: false, reason: "" };
  }
  if (getKsaWeekdayIndex(now) === 5) {
    return { date: reportDate, skipped: true, reason: "friday_holiday" };
  }
  return { date: reportDate, skipped: false, reason: "" };
}

export function resolveExpectedStockedSalesChangeEmailRouteTrigger({
  date, force, to, trigger, sample,
} = {}) {
  if (String(trigger || "").trim()) return String(trigger).trim();
  if (
    String(to || "").trim()
    || truthyFlag(force)
    || truthyFlag(sample)
    || String(date || "").trim()
  ) {
    return "manual";
  }
  return "cron";
}

function parseSnapshot(value) {
  try {
    const parsed = typeof value === "string" ? JSON.parse(value || "null") : value;
    if (!parsed || typeof parsed !== "object") return null;
    const items = parsed.items && typeof parsed.items === "object" ? parsed.items : {};
    return {
      asOfDate: String(parsed.asOfDate || parsed.date || "").trim() || null,
      savedAt: String(parsed.savedAt || "").trim() || null,
      expectedSales: Number(parsed.expectedSales || 0) || 0,
      expectedProfit: Number(parsed.expectedProfit || 0) || 0,
      expectedGpPercent: parsed.expectedGpPercent == null
        ? null
        : Number(parsed.expectedGpPercent),
      itemCount: Number(parsed.itemCount || 0) || 0,
      seasonMonths: Array.isArray(parsed.seasonMonths) ? parsed.seasonMonths : [],
      items,
    };
  } catch {
    return null;
  }
}

export async function readExpectedStockedSalesChangeSnapshot(admin) {
  const { data, error } = await admin
    .from("system_settings")
    .select("setting_value")
    .eq("setting_key", EXPECTED_STOCKED_SALES_CHANGE_EMAIL_SNAPSHOT_KEY)
    .maybeSingle();
  if (error) throw error;
  return parseSnapshot(data?.setting_value);
}

export async function saveExpectedStockedSalesChangeSnapshot(admin, {
  date,
  report = {},
} = {}) {
  const snapshot = summarizeExpectedStockedChangeSnapshot({ asOfDate: date, report });
  const settingValue = JSON.stringify({
    ...snapshot,
    savedAt: new Date().toISOString(),
  });
  const { error } = await admin.from("system_settings").upsert({
    setting_key: EXPECTED_STOCKED_SALES_CHANGE_EMAIL_SNAPSHOT_KEY,
    setting_value: settingValue,
  }, { onConflict: "setting_key" });
  if (error) throw error;
  return snapshot;
}

export async function claimExpectedStockedSalesChangeEmail(admin, date) {
  const settingKey = `${EXPECTED_STOCKED_SALES_CHANGE_EMAIL_KEY_PREFIX}${date}`;
  const claim = JSON.stringify({
    status: "sending",
    token: randomUUID(),
    claimedAt: new Date().toISOString(),
  });
  const { error } = await admin.from("system_settings").insert({
    setting_key: settingKey,
    setting_value: claim,
  });
  if (error?.code === "23505") return null;
  if (error) throw error;
  return { settingKey, claim };
}

export async function finishExpectedStockedSalesChangeEmail(admin, claim, counts = {}) {
  const { error } = await admin.from("system_settings")
    .update({
      setting_value: JSON.stringify({
        status: "sent",
        sentAt: new Date().toISOString(),
        expectedSales: counts.expectedSales || 0,
        previousSales: counts.previousSales == null ? null : counts.previousSales,
        totalDelta: counts.totalDelta == null ? null : counts.totalDelta,
        direction: counts.direction || "flat",
        moverCount: counts.moverCount || 0,
      }),
    })
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function releaseExpectedStockedSalesChangeEmail(admin, claim) {
  const { error } = await admin.from("system_settings").delete()
    .eq("setting_key", claim.settingKey)
    .eq("setting_value", claim.claim);
  if (error) throw error;
}

export async function runExpectedStockedSalesChangeEmailCycle(admin, {
  now = new Date(),
  date = "",
  env = process.env,
  force = false,
  sample = false,
  importedBefore = "",
  previousAsOf = "",
  send = sendEmail,
  loadReport = loadExpectedStockedSalesReport,
  loadComparison = loadExpectedStockedSalesReportComparison,
  readSnapshot = readExpectedStockedSalesChangeSnapshot,
  saveSnapshot = saveExpectedStockedSalesChangeSnapshot,
  claimSend = claimExpectedStockedSalesChangeEmail,
  finishSend = finishExpectedStockedSalesChangeEmail,
  releaseSend = releaseExpectedStockedSalesChangeEmail,
} = {}) {
  const replayBefore = String(importedBefore || env.EXPECTED_STOCKED_SALES_CHANGE_REPLAY_BEFORE || "").trim();
  const replayAsOf = String(previousAsOf || env.EXPECTED_STOCKED_SALES_CHANGE_REPLAY_AS_OF || "").trim();
  const isReplay = Boolean(replayBefore);
  const forceSend = truthyFlag(force)
    || truthyFlag(sample)
    || isReplay
    || truthyFlag(env.EXPECTED_STOCKED_SALES_CHANGE_EMAIL_FORCE);
  const isSample = truthyFlag(sample)
    || truthyFlag(env.EXPECTED_STOCKED_SALES_CHANGE_EMAIL_SAMPLE);
  const schedule = resolveExpectedStockedSalesChangeEmailSchedule(now, {
    date,
    force: forceSend,
  });
  if (schedule.skipped) {
    return {
      date: schedule.date,
      skipped: true,
      reason: schedule.reason,
      sentCount: 0,
    };
  }

  const reportDate = schedule.date;
  const isTestSend = Boolean(
    String(env.EXPECTED_STOCKED_SALES_CHANGE_EMAIL_TEST_TO || "").trim()
    || String(env.EXPECTED_STOCKED_SALES_EMAIL_TEST_TO || "").trim(),
  );
  const to = expectedStockedSalesChangeEmailRecipients(env);
  const cc = expectedStockedSalesChangeEmailCc(env, to);
  if (!to.length) throw new Error("No Expected Stocked Sales change email recipients configured.");
  if (!isEmailConfigured(getMailerConfig(env))) throw new Error("Email is not configured on the server.");

  let claim = null;
  if (!forceSend && !isTestSend) {
    claim = await claimSend(admin, reportDate);
    if (!claim) {
      return {
        date: reportDate,
        skipped: true,
        reason: "already_claimed_or_sent",
        claimKey: expectedStockedSalesChangeEmailClaimKey(reportDate),
        sentCount: 0,
      };
    }
  }

  try {
    const reportNow = now instanceof Date ? now : new Date(now);
    let report;
    let previous;
    if (isReplay) {
      const pair = await loadComparison(admin, {
        now: reportNow,
        importedBefore: replayBefore,
      });
      report = pair?.current;
      previous = summarizeExpectedStockedChangeSnapshot({
        asOfDate: replayAsOf,
        report: pair?.previous || {},
      });
    } else {
      [report, previous] = await Promise.all([
        loadReport(admin, { now: reportNow }),
        readSnapshot(admin),
      ]);
    }
    const snapshot = summarizeExpectedStockedChangeSnapshot({
      asOfDate: reportDate,
      report,
    });
    const diff = diffExpectedStockedSalesChange({
      current: snapshot,
      previous,
      moneyEps: EXPECTED_STOCKED_SALES_CHANGE_MONEY_EPS,
    });

    // First successful cron establishes the baseline without mailing (unless sample/force).
    if (!previous && !forceSend && !isSample && !isTestSend) {
      await saveSnapshot(admin, { date: reportDate, report });
      if (claim) {
        await finishSend(admin, claim, {
          expectedSales: snapshot.expectedSales,
          previousSales: null,
          totalDelta: null,
          direction: "baseline",
          moverCount: 0,
        });
      }
      return {
        date: reportDate,
        skipped: true,
        reason: "baseline_saved",
        sentCount: 0,
        currentSales: snapshot.expectedSales,
        itemCount: snapshot.itemCount,
        hadPrevious: false,
      };
    }

    if (previous && !diff.totalChanged && !forceSend && !isSample && !isTestSend) {
      await saveSnapshot(admin, { date: reportDate, report });
      if (claim) {
        await finishSend(admin, claim, {
          expectedSales: snapshot.expectedSales,
          previousSales: previous.expectedSales,
          totalDelta: 0,
          direction: "flat",
          moverCount: 0,
        });
      }
      return {
        date: reportDate,
        skipped: true,
        reason: "unchanged",
        sentCount: 0,
        currentSales: snapshot.expectedSales,
        previousSales: previous.expectedSales,
        itemCount: snapshot.itemCount,
        hadPrevious: true,
      };
    }

    const message = buildExpectedStockedSalesChangeEmail({
      date: reportDate,
      snapshot,
      previous,
      diff,
      env,
      sample: isSample,
      corrected: isReplay,
    });
    if ((forceSend || isTestSend) && !isReplay && !isSample
      && !String(message.subject || "").startsWith("[TEST]")
      && !String(message.subject || "").startsWith("[SAMPLE]")) {
      message.subject = `[TEST] ${message.subject}`;
    }

    await send({
      subject: message.subject,
      html: message.html,
      text: message.text,
      to,
      ...(cc.length ? { cc } : {}),
    }, env);
    await saveSnapshot(admin, { date: reportDate, report });
    if (claim) {
      await finishSend(admin, claim, {
        expectedSales: message.currentSales,
        previousSales: message.previousSales,
        totalDelta: message.totalDelta,
        direction: message.direction,
        moverCount: message.moverCount,
      });
    }
    return {
      date: reportDate,
      sentCount: 1,
      to,
      cc,
      direction: message.direction,
      currentSales: message.currentSales,
      previousSales: message.previousSales,
      totalDelta: message.totalDelta,
      moverCount: message.moverCount,
      addedCount: message.addedCount,
      removedCount: message.removedCount,
      changedCount: message.changedCount,
      hadPrevious: Boolean(previous),
      forced: forceSend || isTestSend || isSample,
      sample: isSample,
    };
  } catch (error) {
    if (claim) await releaseSend(admin, claim);
    throw error;
  }
}
