# MADIBA SFA â€” Internal Android APK

This repo includes a **Capacitor Android shell** that loads the live MADIBA web app from Vercel. Field UI updates deploy instantly through the website; rebuild and publish to Play Store (or sideload APK) only when native settings or permissions change.

**Production URL (default):** https://madiba-sfa.vercel.app

---

## Build APK without Android Studio (easiest)

Use GitHub Actions â€” builds in the cloud on Googleâ€™s servers. No Android Studio, emulator, or Java needed on your PC.

1. Push this repo to GitHub (or merge the `android/` folder to `main`)
2. Open GitHub â†’ **Actions** â†’ **Android APK** â†’ **Run workflow**
3. When the job finishes, download artifact **madiba-sfa-release-apk**
4. Unzip â†’ share `app-release.apk` with salesmen (same release signing key as Google Play internal testing)

The workflow also runs automatically when `android/` or Capacitor config changes on `main`. Each signed build on `main` is also published as a GitHub release, and https://madiba-sfa.vercel.app/apk always downloads the latest one.

### After installing the APK (required once per phone)

1. **Allow location â†’ All the time** for MADIBA SFA
2. **Allow notifications** when prompted
3. **Battery â†’ Unrestricted** for MADIBA SFA â€” **required before login**; the app blocks sign-in and morning attendance until this is set
4. Complete **morning attendance** â€” this starts the native field-tracking notification
5. **Alarms & reminders -> Allow** for MADIBA SFA (Android 12+). MADIBA opens this screen by itself after the first native start (at most 3 times, a day apart). Without it Android delays the 15-minute ping by several minutes on an idle phone.

While logged in during an active work session, the app will:

- Show a persistent **“MADIBA field tracking active”** notification (Android foreground service `FieldTrackingService`)
- Wake every **15 minutes** natively via `AlarmManager` (even when the screen is locked or the app is minimized), fetch GPS via Android `LocationManager`, and post a `GPS_PING` during the active work session (requires **Battery → Unrestricted** and **Location → Allow all the time**; older APKs fall back to the WebView JS loop)
- Native service timing (APK `FieldTrackingService`): the alarm is **exact** (`setExactAndAllowWhileIdle`) when **Alarms & reminders** is allowed, otherwise inexact and Android may delay it several minutes. The next ping is timed from when the previous cycle **started** (no drift from slow GPS/upload). A cycle that fails (no GPS fix, no network, HTTP error) is **retried after 2 minutes**, up to 5 times, then the normal interval resumes. `BootReceiver` restarts tracking after a phone reboot or an app update if tracking was running before.
- Show a **lock-screen alert** if no visit/order/collection is recorded for 45 minutes (repeats every 15 minutes while still idle)

**Important:** Android may pause JavaScript timers when the screen is off or another app is in front. For reliable tracking, keep MADIBA open or return to it periodically, set **Battery â†’ Unrestricted**, and grant **Location â†’ Allow all the time**. Pings are also paused during **lunch break** (between Lunch out and Lunch in).

Active sessions follow attendance logs: **login â†’ lunch break out**, then **lunch break in â†’ logout**. Nothing runs during lunch or after end-of-day. If lunch lasts more than **3 hours**, a one-time reminder push is sent (English or Arabic).

---

## Firebase push notifications (lock screen when app is closed)

Push alerts to salesmen (even when the app is not open) require Firebase Cloud Messaging.

1. Create a Firebase project â†’ add Android app `com.madiba.sfa`
2. Download **`google-services.json`** â†’ place in `android/app/google-services.json`
3. Run these SQL migrations in Supabase:
   - `supabase/migrations/20260822120000_device_push_tokens.sql`
   - `supabase/migrations/20260822153000_push_notification_log.sql`
   - `supabase/migrations/20260822160000_push_notification_reference_key.sql`
4. In Firebase â†’ **Project settings â†’ Service accounts** â†’ **Generate new private key**
5. In Vercel â†’ **Environment variables** â†’ add `FIREBASE_SERVICE_ACCOUNT_JSON` (paste the full JSON on one line)
6. Ensure `CRON_SECRET` is set in Vercel (same value as GitHub Actions secret)
7. Rebuild the APK (Actions â†’ **Android APK** â†’ **Run workflow**)
8. Reinstall on phones â€” login registers the device token automatically

After deploy, MADIBA automatically sends **45-minute inactivity push alerts**, repeating every **15 minutes** while still idle, during each user's active work session (login â†’ lunch out, lunch in â†’ logout) via `/api/cron/inactivity-push` (GitHub Actions workflow **Inactivity Push**). Alerts use each user's selected language (English or Arabic). The same cron also emails the user and every boss in **Salesman Hierarchy** every **100 minutes** while there is no visit, order, or collection â€” only from **8:30 AM to 10:00 PM KSA, Saturday to Thursday**, skipping lunch break and ended workdays. If a salesman or collector has **not logged in by 11:00 KSA**, the same cron emails the user and hierarchy bosses **every 30 minutes** until they log in or **10:00 PM** (skipped on Friday).

Submitted orders from **September 2026 onward** with **no invoice uploaded after 1 hour** are emailed every **15 minutes** during **India back-office hours (Saturdayâ€“Thursday, 9:00 AMâ€“8:00 PM IST)** via `/api/cron/missing-invoice-email`. Supabase `pg_cron` is the primary trigger; the GitHub Actions workflow **Missing Invoice Email** remains a backup. Digests are suppressed for **12 minutes** after a successful send so the two schedulers cannot double-mail. Recipients are the invoice-ops list, with **jenil.modi@noorshukran.com** on CC. Friday is a holiday. Credit-approval, stock-unavailable, test-customer, and **Rejected by management** orders are excluded.

At **08:30 KSA, Saturday–Thursday**, GitHub Actions workflow **Daily Supplier Order Email** calls `/api/cron/daily-supplier-order-email` for the previous KSA day: each salesman receives all orders they raised (every invoice status) with **no hierarchy CCs**; each reporting-chain boss gets **one consolidated team digest** (orders sectioned by salesman); invoice-ops still receive the combined all-salesmen digest. Older orders still waiting on billing stay on the list. Values are **including VAT**, with colorful status badges and a **total row**. Friday follows the visit-report holiday skip. The same email also runs after each **sales Excel upload**.

At **08:30 KSA, Saturday–Thursday**, GitHub Actions workflow **Outstanding Without GPS Email** calls `/api/cron/outstanding-no-gps-email`: each salesman receives their customers who have an **outstanding balance and no saved GPS** on the customer master (Zia, Asrar Ahmed, and legal transfers excluded), with **hierarchy bosses on CC**. The email asks them to visit those customers and update GPS from Customer Master. Friday is skipped like other salesman emails. Optional management digest addresses can be set via `OUTSTANDING_NO_GPS_EMAIL_TO` / `OUTSTANDING_NO_GPS_EMAIL_CC`.

Every field transaction (visit, order, collection, prospect, attendance, etc.) also sends **push alerts up the reporting chain** â€” each boss in **Salesman Hierarchy** receives the alert, and if that boss also has a head, the alert continues to the top.

Admins can also send a manual push:

```bash
curl -X POST "https://madiba-sfa.vercel.app/api/admin/push-notifications" \
  -H "Authorization: Bearer YOUR_ADMIN_ACCESS_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"userId":"USER_UUID","title":"MADIBA SFA","body":"Please check in with your next customer."}'
```

Without `google-services.json` and `FIREBASE_SERVICE_ACCOUNT_JSON`, background GPS and local inactivity alerts still work; **remote push from the server does not**.

---

## What you need on your PC (only if building locally)

1. **Node.js 20+** (already used for this repo)
2. **Android Studio** â€” https://developer.android.com/studio
   - During setup, install **Android SDK**, **SDK Platform Tools**, and **Android SDK Build-Tools**
3. **Java 17** â€” usually bundled with Android Studio

After Android Studio installs, set environment variable (Windows PowerShell example):

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:Path += ";$env:ANDROID_HOME\platform-tools;$env:ANDROID_HOME\tools"
```

---

## Sync Capacitor after config changes

From the repo root:

```bash
npm run cap:sync
```

This copies web assets and updates the native Android project.

---

## Open the Android project

```bash
npm run cap:open:android
```

Android Studio opens the `android/` folder.

---

## Build a test APK (debug)

In Android Studio:

1. Wait for Gradle sync to finish
2. **Build â†’ Build Bundle(s) / APK(s) â†’ Build APK(s)**
3. When done, click **locate** in the notification

Output file:

```
android/app/build/outputs/apk/debug/app-debug.apk
```

Share this APK internally (Drive, WhatsApp, etc.) for testing.

---

## Build a signed release APK (field rollout)

Do this once to create your company keystore, then reuse it for every release.

### 1. Create keystore (one-time)

In Android Studio: **Build â†’ Generate Signed App Bundle / APK â†’ APK â†’ Create new...**

Or from terminal:

```bash
keytool -genkeypair -v -keystore madiba-sfa-release.keystore -alias madiba -keyalg RSA -keysize 2048 -validity 10000
```

**Store the keystore file and passwords safely.** If lost, you cannot update the same APK install on phones.

### 2. Configure signing

Create `android/keystore.properties` (do **not** commit this file):

```properties
storeFile=../madiba-sfa-release.keystore
storePassword=YOUR_STORE_PASSWORD
keyAlias=madiba
keyPassword=YOUR_KEY_PASSWORD
```

### 3. Build release APK

In Android Studio: **Build â†’ Generate Signed App Bundle / APK â†’ APK â†’ release**

Output:

```
android/app/build/outputs/apk/release/app-release.apk
```

---

## Install on salesman phones

1. Send the APK file (Google Drive link is more reliable than WhatsApp for large APKs)
2. On the phone: download the APK
3. Android may ask to allow **Install unknown apps** for Chrome / Files / Drive â€” allow once
4. Tap the APK â†’ **Install**
5. Open **MADIBA SFA** from the app drawer (not Chrome)

### If install fails ("Installation failed â€” Please try again")

| Cause | Fix |
| --- | --- |
| **Different signing key** (old debug APK on phone, new release APK shared) | Uninstall **MADIBA SFA** completely, then install the new APK |
| **Older APK version** (phone already has 1.0.30, shared file is 1.0.28) | Share the **latest** APK from GitHub Actions (higher version number) |
| **Corrupted WhatsApp transfer** | Re-download from Google Drive or GitHub artifact; avoid forwarding APK in chat |
| **Play Store copy already installed** | Use Play Store internal testing update, or uninstall Play copy first then sideload |

Android only shows a generic error for all of these. When in doubt: **uninstall MADIBA SFA â†’ install the newest release APK**.

### Recommended phone settings

| Setting | Value |
| --- | --- |
| Location â†’ MADIBA SFA | **Allow all the time** |
| Battery â†’ MADIBA SFA | **Unrestricted** |
| Notifications | Allow (needed for future push alerts) |

---

## Staging / local APK

To point the Capacitor shell at your **local** Next.js server (or another non-production host) instead of production:

```powershell
$env:CAPACITOR_SERVER_URL = "http://YOUR-LAN-IP:3000"
npm run cap:sync
npm run cap:open:android
```

Use HTTPS for any non-local host. Cleartext to a LAN IP may require Android cleartext / network-security config; prefer a local tunnel with HTTPS when possible.

Rebuild the APK after changing the URL. Do not point local debug builds at production Supabase credentials.

---

## NPM scripts

| Script | Purpose |
| --- | --- |
| `npm run cap:sync` | Sync Capacitor + Android project |
| `npm run cap:open:android` | Open Android Studio |
| `npm run cap:run:android` | Run on connected device/emulator (needs Android Studio + device) |

---

## How it works

```
Android APK (Capacitor)
  â””â”€â”€ WebView â†’ https://madiba-sfa.vercel.app
        â”œâ”€â”€ Same login, My Day, Collections, offline queue
        â”œâ”€â”€ Native foreground service â†’ GPS pings while logged in
        â”œâ”€â”€ Local notifications â†’ inactivity alerts on lock screen
        â””â”€â”€ Firebase push â†’ remote alerts (after google-services.json)
```

---

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Blank white screen | Confirm phone has internet on first launch; check Vercel URL opens in Chrome |
| Gradle sync failed | Open SDK Manager in Android Studio; install latest SDK Platform + Build Tools |
| Location/camera blocked | App info â†’ Permissions â†’ allow Location + Camera |
| File picker says no files are available | For customer or prospect documents, use **Take Photo** to capture the document, or download the file to an Android Files provider and use **Choose File / PDF**. |
| `"Filesystem" plugin is not implemented on android` on Generate PDF / WhatsApp share | The phone is on an APK built before Filesystem/Share were synced into the native shell (or without `cap sync`). Install the latest **madiba-sfa-release-apk** from Actions / Play internal. After the web fallback deploys, PDF still downloads without the error, but the native share sheet needs the new APK. |
| Collection WhatsApp opens text only / asks to attach photos manually | Force-close and reopen so the phone loads the latest site. Android shares one JPEG with the receipt/payment photo and the visit summary printed under it. The summary is also copied if you want a text caption. A manual-attach warning means file share itself failed. |
| Old UI after deploy | Force-close app and reopen; web updates come from Vercel automatically |
| APK install failed | Uninstall old MADIBA SFA first; use latest **madiba-sfa-release-apk** (not an old debug build) |

---

## Next phase (optional)

- Admin UI button to send push from User Activity screen

---

## Google Play â€” internal testing (recommended for field rollout)

Use **Google Play internal testing** so salesmen install and update MADIBA from the Play Store instead of sideloading APK files. The app still loads the live Vercel site; Play Store updates only the native Android shell (GPS, push, permissions).

### What updates where

| Change | How salesmen get it |
| --- | --- |
| UI, orders, collections, APIs | Vercel deploy â€” force-close and reopen the app |
| Native Android (GPS service, push, permissions) | New Play Store internal release |

### One-time setup (about 30â€“60 minutes)

#### 1. Google Play Developer account

1. Open [Google Play Console](https://play.google.com/console)
2. Pay the **one-time $25** registration fee (company account recommended)
3. Create a new app â†’ name **MADIBA SFA** â†’ default language **English**

#### 2. Create the app listing (minimum for internal testing)

In Play Console, complete these sections (required even for internal track):

| Section | What to enter |
| --- | --- |
| **App access** | All functionality available without special access |
| **Ads** | No, app does not contain ads |
| **Content rating** | Complete the questionnaire (business/productivity app) |
| **Target audience** | 18+ (field staff) |
| **Data safety** | Declare location collection (field tracking), data encrypted in transit |
| **Privacy policy** | Public URL (required because the app uses location) |
| **Store listing** | App name, short description, 512Ã—512 icon, 2+ phone screenshots |

Package name must be **`com.madiba.sfa`** (matches this repo).

#### 3. Create an upload keystore (one-time â€” keep safe)

From any machine with Java installed:

```bash
keytool -genkeypair -v \
  -keystore madiba-sfa-upload.keystore \
  -alias madiba-upload \
  -keyalg RSA -keysize 2048 -validity 10000
```

Store the `.keystore` file and passwords securely. If lost, you cannot publish updates to the same Play listing.

For local release builds, copy `android/keystore.properties.example` â†’ `android/keystore.properties` and point `storeFile` at your keystore.

#### 4. Link a Google Cloud service account (for GitHub uploads)

1. Play Console â†’ **Setup â†’ API access** â†’ link or create a Google Cloud project
2. **Create new service account** â†’ open Google Cloud Console
3. Grant the service account **Service Account User** (if prompted)
4. Back in Play Console â†’ **Grant access** to the service account â†’ role **Release manager** (or Admin for first setup)
5. In Google Cloud â†’ **IAM â†’ Service account â†’ Keys** â†’ **Add key â†’ JSON** â†’ download the JSON file

#### 5. Add GitHub repository secrets

In GitHub â†’ **Settings â†’ Secrets and variables â†’ Actions**, add:

| Secret | Value |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64 of `madiba-sfa-upload.keystore` (see below) |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | `madiba-upload` |
| `ANDROID_KEY_PASSWORD` | Key password |
| `PLAY_STORE_SERVICE_ACCOUNT_JSON` | Full contents of the service account JSON file |

Encode the keystore for GitHub (PowerShell):

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("madiba-sfa-upload.keystore")) | Set-Clipboard
```

Paste the clipboard into the `ANDROID_KEYSTORE_BASE64` secret.

#### 6. First release to internal testing

1. GitHub â†’ **Actions** â†’ **Play Store Internal** â†’ **Run workflow** (branch `main`, deploy = true)
2. Wait for the job to finish (builds signed AAB + uploads to internal track)
3. In Play Console â†’ **Testing â†’ Internal testing** â†’ confirm the release is active

If the upload fails on the very first release, open Play Console once and accept **Google Play App Signing** when prompted, then re-run the workflow.

### Add salesmen as internal testers

1. Play Console â†’ **Testing â†’ Internal testing â†’ Testers**
2. Create an email list (Google accounts used on their phones)
3. Copy the **opt-in link** and send it to each salesman (WhatsApp / email)
4. Each tester opens the link â†’ **Become a tester** â†’ installs **MADIBA SFA** from the Play Store

They only need the opt-in link **once**. After that, updates arrive through the Play Store like any other app.

### Publishing updates

| Trigger | What happens |
| --- | --- |
| Push to `main` (android / native files change) | Workflow builds AAB and uploads to **internal** automatically |
| Manual | Actions â†’ **Play Store Internal** â†’ **Run workflow** |

Each build gets `versionCode = GitHub run number` and `versionName = 1.0.<run number>`. Play Store requires a higher `versionCode` on every upload â€” the workflow handles this.

### Require the latest APK before login

The web app can block outdated Android APK builds at login. Set the minimum required build in **either** place:

1. **Supabase** `system_settings` key `android_apk_min_version_v1`:

```json
{
  "minVersionCode": 200,
  "minVersionName": "1.0.200",
  "downloadUrl": "https://your-apk-link.example/app-debug.apk",
  "messageEn": "Install the latest MADIBA APK from admin, then sign in again.",
  "messageAr": "Ø«Ø¨Ù‘Øª Ø£Ø­Ø¯Ø« APK Ù…Ù† Ø§Ù„Ù…Ø³Ø¤ÙˆÙ„ Ø«Ù… Ø³Ø¬Ù‘Ù„ Ø§Ù„Ø¯Ø®ÙˆÙ„ Ù…Ø±Ø© Ø£Ø®Ø±Ù‰."
}
```

2. **Vercel env vars** (optional fallback / override):

- `MIN_ANDROID_APK_VERSION_CODE`
- `MIN_ANDROID_APK_VERSION_NAME`
- `ANDROID_APK_DOWNLOAD_URL`

The server uses the **higher** of the Supabase and env build numbers. Set `minVersionCode` to `0` (or leave unset) to disable the check.

After you publish a new APK, update `minVersionCode` to that build's GitHub run number so older APKs cannot sign in.

Edit release notes before a rollout in:

```
android/play-whatsnew/en-US/whatsnew
```

### Troubleshooting

| Problem | Fix |
| --- | --- |
| Upload failed: version code already used | Re-run workflow (run number increments) |
| Upload failed: package not found | Create the app in Play Console with package `com.madiba.sfa` first |
| Upload failed: API access | Re-check service account has Release manager in Play Console |
| Production upload: **Precondition check failed** | AAB uploaded but production track commit blocked — finish store listing, screenshots, Data safety, content rating, countries, and App access in Play Console, then **Promote** the latest internal release to production (or re-run the production workflow) |
| Production + Internal ran together | Wait for one job to finish; Play allows only one Console edit at a time |
| Tester cannot see the app | They must open the opt-in link with the same Google account on their phone |
| App not updating | Play Store â†’ MADIBA SFA â†’ check for update; or wait a few hours for rollout |

---

## Google Play — closed testing (required before production)

Play Console may require a **closed test** before production is unlocked (“You must run a closed test before you can apply to publish … to production”). Closed testing is still invite-only (email list), not public.

### First closed release (Console)

1. Testing → **Closed testing** → **Create closed testing release**.
2. Prefer **Add from library** and pick the latest internal AAB (e.g. `1.0.26`), **or** upload  
   `Downloads\madiba-sfa-closed-testing\app-release.aab` (same signed build from GitHub Actions).
3. Save → **Preview and confirm** → start rollout to closed track.
4. Testers → add a Google-account email list → copy the **opt-in link** to salesmen (once each).
5. After the closed release is active long enough for Google’s checks, production becomes available to apply for.

### Later closed uploads (GitHub)

Actions → **Play Store Closed** (`.github/workflows/play-store-closed.yml`) → Run workflow.  
Uploads to the default closed track (`alpha`). `versionCode` is `50000 + run_number`. Do not run this at the same time as Internal or Production uploads.

---

## Google Play — production (public)

Production makes **MADIBA SFA** installable from the public Play Store (no internal-tester opt-in). Login remains company-only. Prefer keeping **internal testing** for staged native checks; use production when every salesman should install from Play without an invite list. Complete **closed testing** first if Console still blocks production.

### Repo support

| Piece | Location |
| --- | --- |
| Listing copy + icon/feature graphic | `android/play-store-listing/` |
| Manual production AAB upload | GitHub Actions → **Play Store Production** (`.github/workflows/play-store-production.yml`) |
| Automatic native updates | Still **Play Store Internal** only — production is never auto-pushed |

### Console checklist (do once before first public release)

1. Open [Play Console](https://play.google.com/console) → **MADIBA SFA** (`com.madiba.sfa`).
2. **Store listing** — paste text from `android/play-store-listing/en-US/`, upload `play-icon-512.png`, `play-feature-1024x500.png`, and **at least 2 phone screenshots**.
3. **Privacy policy** — `https://madiba-sfa.vercel.app/privacy`.
4. **App access** — restricted (company login). Provide a reviewer demo account, or a clear note that access is employer-issued and how Play can review.
5. **Ads** — No.
6. **Content rating** — complete the questionnaire.
7. **Target audience** — 18+.
8. **Data safety** — declare precise/background location, photos/files, account info; encrypted in transit; not sold; work/business purpose.
9. Confirm countries (Saudi Arabia at minimum) and contact email.

### First production upload (draft)

1. Finish the Console checklist above (and complete **closed testing** if Console still requires it).
2. Prefer GitHub → **Actions** → **Play Store Promote Production**:
   - first `mode=dry_run` to inspect tracks
   - then `mode=promote`, `status=draft` to assign the newest alpha/internal release to production as a draft
3. Or upload a new AAB via **Play Store Production** (`status=draft`).
4. In Play Console → **Production** → open the draft → **Send for review**.
5. After Google approves, the app becomes publicly installable.

Store listing / Data safety / screenshots / reviewer access cannot be completed by the service account API — those stay Console UI steps.

### Later production updates

1. Prefer promoting a known-good **internal** build in Console when possible.
2. Or run **Play Store Production** again:
   - first upload with `status=draft`, review in Console, then publish; **or**
   - `status=completed` and type **`PUBLISH`** in `confirm_public` only when you intentionally want an immediate completed production release.

Production `versionCode` is `100000 +` the production workflow run number (e.g. first successful run → `100001`) so it stays above internal testing codes. Do not run **Play Store Production** and **Play Store Internal** at the same time — Play allows only one Console edit; concurrent jobs fail with “edit has expired” / precondition errors.

**Easiest first public release:** in Play Console, open the latest **internal** release and **Promote to production** after the listing checklist is complete (no new AAB needed).

### After public launch

- Salesmen install from Play Store search (**MADIBA SFA**) or a direct listing link — no opt-in list.
- Web/UI updates still come from Vercel (force-close and reopen).
- Raise `android_apk_min_version_v1` / `MIN_ANDROID_APK_VERSION_CODE` when you need to block old sideloaded APKs.
