package com.madiba.sfa;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

public class FieldTrackingService extends Service {
    private static final String TAG = "MadibaFieldTracking";

    public static final String ACTION_START = "com.madiba.sfa.action.START_TRACKING";
    public static final String ACTION_STOP = "com.madiba.sfa.action.STOP_TRACKING";
    public static final String ACTION_PING = "com.madiba.sfa.action.PING_NOW";

    public static final String EXTRA_TOKEN = "token";
    public static final String EXTRA_API_URL = "apiUrl";
    public static final String EXTRA_INTERVAL_MS = "intervalMs";

    private static final String PREFS_NAME = "madiba_native_gps_prefs";
    private static final String KEY_RUNNING = "running";
    private static final String KEY_TOKEN = "token";
    private static final String KEY_API_URL = "api_url";
    private static final String KEY_INTERVAL_MS = "interval_ms";
    private static final String KEY_LAST_PING_MS = "last_ping_ms";

    private static final String CHANNEL_ID = "madiba-field-tracking";
    private static final int NOTIFICATION_ID = 1001;
    private static final int ALARM_REQUEST_CODE = 10015;
    private static final long DEFAULT_INTERVAL_MS = 15L * 60L * 1000L;
    private static final long MIN_INTERVAL_MS = 5L * 60L * 1000L;
    private static final long MAX_LAST_KNOWN_AGE_MS = 10L * 60L * 1000L;
    /** Shortest delay before the next alarm; avoids a tight loop if a cycle runs long. */
    private static final long MIN_RESCHEDULE_MS = 30_000L;
    /** A failed cycle (no GPS fix, no network, HTTP error) is retried this soon instead of waiting a full interval. */
    private static final long RETRY_DELAY_MS = 2L * 60L * 1000L;
    /** After this many failed retries in a row, fall back to the normal interval so a dead phone does not drain battery. */
    private static final int MAX_CONSECUTIVE_RETRIES = 5;
    /** Location lookup (up to ~40 s) plus HTTP (up to ~30 s) must fit inside the wake lock. */
    private static final long WAKE_LOCK_MS = 100_000L;

    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private final AtomicBoolean pingInFlight = new AtomicBoolean(false);
    private int consecutiveFailures = 0;

    public static SharedPreferences getPrefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    /**
     * Exact alarms keep the 15-minute rhythm on idle phones. Android 12+ needs the user to allow
     * "Alarms & reminders" (SCHEDULE_EXACT_ALARM); without it the service falls back to inexact
     * alarms that Android may delay by several minutes.
     */
    public static boolean canScheduleExactAlarms(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        AlarmManager alarmManager = (AlarmManager) context.getApplicationContext()
            .getSystemService(Context.ALARM_SERVICE);
        return alarmManager != null && alarmManager.canScheduleExactAlarms();
    }

    public static boolean isRunning(Context context) {
        return getPrefs(context).getBoolean(KEY_RUNNING, false);
    }

    public static long getLastPingMs(Context context) {
        return getPrefs(context).getLong(KEY_LAST_PING_MS, 0L);
    }

    public static long getIntervalMs(Context context) {
        return getPrefs(context).getLong(KEY_INTERVAL_MS, DEFAULT_INTERVAL_MS);
    }

    public static void stopTracking(Context context) {
        Context appCtx = context.getApplicationContext();
        AlarmManager alarmManager = (AlarmManager) appCtx.getSystemService(Context.ALARM_SERVICE);
        if (alarmManager != null) {
            Intent pingIntent = new Intent(appCtx, FieldTrackingService.class);
            pingIntent.setAction(ACTION_PING);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? PendingIntent.getForegroundService(appCtx, ALARM_REQUEST_CODE, pingIntent, flags)
                : PendingIntent.getService(appCtx, ALARM_REQUEST_CODE, pingIntent, flags);
            alarmManager.cancel(pi);
        }
        getPrefs(appCtx).edit()
            .putBoolean(KEY_RUNNING, false)
            .remove(KEY_TOKEN)
            .apply();
        appCtx.stopService(new Intent(appCtx, FieldTrackingService.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;

        if (ACTION_STOP.equals(action)) {
            stopTrackingInternal();
            return START_NOT_STICKY;
        }

        SharedPreferences prefs = getPrefs(this);

        if (ACTION_START.equals(action) && intent != null) {
            String token = intent.getStringExtra(EXTRA_TOKEN);
            String apiUrl = intent.getStringExtra(EXTRA_API_URL);
            long intervalMs = intent.getLongExtra(EXTRA_INTERVAL_MS, DEFAULT_INTERVAL_MS);
            if (intervalMs < MIN_INTERVAL_MS) intervalMs = DEFAULT_INTERVAL_MS;

            if (token == null || token.trim().isEmpty() || apiUrl == null || apiUrl.trim().isEmpty()) {
                // Started via startForegroundService: must call startForeground before stopping.
                startInForeground();
                stopTrackingInternal();
                return START_NOT_STICKY;
            }

            prefs.edit()
                .putBoolean(KEY_RUNNING, true)
                .putString(KEY_TOKEN, token.trim())
                .putString(KEY_API_URL, apiUrl.trim())
                .putLong(KEY_INTERVAL_MS, intervalMs)
                .apply();

            startInForeground();

            long lastPing = prefs.getLong(KEY_LAST_PING_MS, 0L);
            long now = System.currentTimeMillis();
            if (lastPing == 0L || now - lastPing >= intervalMs) {
                triggerBackgroundPing();
            } else {
                long remaining = Math.max(60_000L, intervalMs - (now - lastPing));
                scheduleNextAlarm(remaining);
            }
            return START_STICKY;
        }

        // ACTION_PING (alarm, boot, app update) or START_STICKY restart (null intent).
        // Alarm and boot starts use startForegroundService, so startForeground must run first.
        startInForeground();
        boolean running = prefs.getBoolean(KEY_RUNNING, false);
        String token = prefs.getString(KEY_TOKEN, "");
        String apiUrl = prefs.getString(KEY_API_URL, "");
        if (!running || token == null || token.isEmpty() || apiUrl == null || apiUrl.isEmpty()) {
            stopTrackingInternal();
            return START_NOT_STICKY;
        }

        if (ACTION_PING.equals(action)) {
            triggerBackgroundPing();
        } else {
            // Restarted by Android after the process was killed: ping now if one is already due.
            long intervalMs = prefs.getLong(KEY_INTERVAL_MS, DEFAULT_INTERVAL_MS);
            long lastPing = prefs.getLong(KEY_LAST_PING_MS, 0L);
            long age = System.currentTimeMillis() - lastPing;
            if (lastPing == 0L || age >= intervalMs - MIN_RESCHEDULE_MS) {
                triggerBackgroundPing();
            } else {
                scheduleNextAlarm(intervalMs - age);
            }
        }
        return START_STICKY;
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Field tracking",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Shows when MADIBA is tracking field location during the workday.");
            channel.setShowBadge(false);
            manager.createNotificationChannel(channel);
        }
    }

    private void startInForeground() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("MADIBA field tracking active")
            .setContentText("Location is updated every 15 minutes during your workday.")
            .setSmallIcon(R.mipmap.ic_launcher)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(contentIntent)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    private PendingIntent buildAlarmPendingIntent() {
        Intent pingIntent = new Intent(this, FieldTrackingService.class);
        pingIntent.setAction(ACTION_PING);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return PendingIntent.getForegroundService(this, ALARM_REQUEST_CODE, pingIntent, flags);
        }
        return PendingIntent.getService(this, ALARM_REQUEST_CODE, pingIntent, flags);
    }

    private void scheduleNextAlarm(long delayMs) {
        AlarmManager alarmManager = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (alarmManager == null) return;
        long triggerAt = SystemClock.elapsedRealtime() + Math.max(MIN_RESCHEDULE_MS, delayMs);
        PendingIntent pendingIntent = buildAlarmPendingIntent();
        alarmManager.cancel(pendingIntent);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            if (canScheduleExactAlarms(this)) {
                try {
                    alarmManager.setExactAndAllowWhileIdle(
                        AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
                    return;
                } catch (SecurityException e) {
                    // Permission revoked between the check and the call: use the inexact alarm below.
                    Log.w(TAG, "Exact alarm denied, falling back to inexact: " + e.getMessage());
                }
            }
            alarmManager.setAndAllowWhileIdle(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
        } else {
            alarmManager.set(AlarmManager.ELAPSED_REALTIME_WAKEUP, triggerAt, pendingIntent);
        }
    }

    private void cancelAlarm() {
        AlarmManager alarmManager = (AlarmManager) getSystemService(Context.ALARM_SERVICE);
        if (alarmManager != null) {
            alarmManager.cancel(buildAlarmPendingIntent());
        }
    }

    private void triggerBackgroundPing() {
        if (!pingInFlight.compareAndSet(false, true)) {
            return;
        }

        // The next ping is timed from when this cycle STARTED, so slow GPS fixes or uploads do not
        // push every later ping further back.
        final long cycleStartedAt = SystemClock.elapsedRealtime();

        executor.execute(() -> {
            PowerManager.WakeLock wakeLock = null;
            boolean shouldReschedule = true;
            boolean cycleFailed = false;
            long intervalMs = getIntervalMs(this);
            try {
                PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) {
                    wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "madiba:FieldTrackingPing");
                    wakeLock.setReferenceCounted(false);
                    wakeLock.acquire(WAKE_LOCK_MS);
                }

                SharedPreferences prefs = getPrefs(this);
                if (!prefs.getBoolean(KEY_RUNNING, false)) {
                    shouldReschedule = false;
                    return;
                }

                String token = prefs.getString(KEY_TOKEN, "");
                String apiUrl = prefs.getString(KEY_API_URL, "");
                intervalMs = prefs.getLong(KEY_INTERVAL_MS, DEFAULT_INTERVAL_MS);

                if (token == null || token.isEmpty() || apiUrl == null || apiUrl.isEmpty()) {
                    shouldReschedule = false;
                    stopTrackingInternal();
                    return;
                }

                Location location = fetchBestLocation();
                if (location != null) {
                    PingResult result = postLocation(apiUrl, token, location);
                    if (result.shouldStopService) {
                        shouldReschedule = false;
                        stopTrackingInternal();
                        return;
                    }
                    if (result.saved) {
                        prefs.edit().putLong(KEY_LAST_PING_MS, System.currentTimeMillis()).apply();
                    }
                    cycleFailed = result.failed;
                } else {
                    Log.w(TAG, "Location unavailable during background ping cycle.");
                    cycleFailed = true;
                }
            } catch (Exception e) {
                Log.w(TAG, "Background GPS ping error: " + e.getMessage());
                cycleFailed = true;
            } finally {
                pingInFlight.set(false);
                if (shouldReschedule && isRunning(this)) {
                    long delayMs;
                    if (cycleFailed && consecutiveFailures < MAX_CONSECUTIVE_RETRIES) {
                        // No GPS fix / no network / server error: try again soon, not in 15 minutes.
                        consecutiveFailures++;
                        delayMs = RETRY_DELAY_MS;
                    } else {
                        consecutiveFailures = 0;
                        long cycleElapsed = SystemClock.elapsedRealtime() - cycleStartedAt;
                        delayMs = Math.max(MIN_RESCHEDULE_MS, intervalMs - cycleElapsed);
                    }
                    scheduleNextAlarm(delayMs);
                }
                if (wakeLock != null && wakeLock.isHeld()) {
                    try {
                        wakeLock.release();
                    } catch (Exception ignored) {
                    }
                }
            }
        });
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    @SuppressLint("MissingPermission")
    @Nullable
    private Location fetchBestLocation() {
        if (!hasLocationPermission()) {
            Log.w(TAG, "Location permission missing.");
            return null;
        }

        LocationManager lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return null;

        Location loc = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            loc = requestCurrentLocationApi30(lm, LocationManager.FUSED_PROVIDER, 15);
        }
        if (loc == null && isProviderSafeEnabled(lm, LocationManager.GPS_PROVIDER)) {
            loc = requestCurrentLocation(lm, LocationManager.GPS_PROVIDER, 15);
        }
        if (loc == null && isProviderSafeEnabled(lm, LocationManager.NETWORK_PROVIDER)) {
            loc = requestCurrentLocation(lm, LocationManager.NETWORK_PROVIDER, 8);
        }
        if (loc == null) {
            loc = getRecentLastKnown(lm);
        }
        return loc;
    }

    private boolean isProviderSafeEnabled(LocationManager lm, String provider) {
        try {
            return lm.isProviderEnabled(provider);
        } catch (Exception e) {
            return false;
        }
    }

    @SuppressLint("MissingPermission")
    @Nullable
    private Location requestCurrentLocation(LocationManager lm, String provider, int timeoutSeconds) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return requestCurrentLocationApi30(lm, provider, timeoutSeconds);
        }
        return requestSingleUpdateLegacy(lm, provider, timeoutSeconds);
    }

    @SuppressLint("MissingPermission")
    @Nullable
    private Location requestCurrentLocationApi30(LocationManager lm, String provider, int timeoutSeconds) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return null;
        final AtomicReference<Location> ref = new AtomicReference<>(null);
        final CountDownLatch latch = new CountDownLatch(1);
        final CancellationSignal cancelSignal = new CancellationSignal();
        try {
            lm.getCurrentLocation(provider, cancelSignal, ContextCompat.getMainExecutor(this), location -> {
                ref.set(location);
                latch.countDown();
            });
            boolean finished = latch.await(timeoutSeconds, TimeUnit.SECONDS);
            if (!finished) {
                cancelSignal.cancel();
            }
        } catch (Exception e) {
            cancelSignal.cancel();
        }
        return ref.get();
    }

    @SuppressLint("MissingPermission")
    @Nullable
    private Location requestSingleUpdateLegacy(LocationManager lm, String provider, int timeoutSeconds) {
        final AtomicReference<Location> ref = new AtomicReference<>(null);
        final CountDownLatch latch = new CountDownLatch(1);
        final LocationListener listener = new LocationListener() {
            @Override
            public void onLocationChanged(Location location) {
                ref.set(location);
                latch.countDown();
            }

            @Override
            public void onStatusChanged(String p, int status, Bundle extras) {}

            @Override
            public void onProviderEnabled(String p) {}

            @Override
            public void onProviderDisabled(String p) {}
        };
        try {
            lm.requestSingleUpdate(provider, listener, Looper.getMainLooper());
            latch.await(timeoutSeconds, TimeUnit.SECONDS);
        } catch (Exception ignored) {
        } finally {
            try {
                lm.removeUpdates(listener);
            } catch (Exception ignored) {
            }
        }
        return ref.get();
    }

    @SuppressLint("MissingPermission")
    @Nullable
    private Location getRecentLastKnown(LocationManager lm) {
        Location best = null;
        long now = System.currentTimeMillis();
        String[] providers = new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER };
        for (String p : providers) {
            try {
                Location candidate = lm.getLastKnownLocation(p);
                if (candidate == null) continue;
                if (now - candidate.getTime() > MAX_LAST_KNOWN_AGE_MS) continue;
                if (best == null || candidate.getTime() > best.getTime()) {
                    best = candidate;
                }
            } catch (Exception ignored) {
            }
        }
        return best;
    }

    private static class PingResult {
        final boolean saved;
        final boolean shouldStopService;
        /** True when the ping did not reach the server (HTTP error); the cycle is retried soon. */
        final boolean failed;

        PingResult(boolean saved, boolean shouldStopService) {
            this(saved, shouldStopService, false);
        }

        PingResult(boolean saved, boolean shouldStopService, boolean failed) {
            this.saved = saved;
            this.shouldStopService = shouldStopService;
            this.failed = failed;
        }
    }

    private PingResult postLocation(String apiUrl, String token, Location location) throws Exception {
        HttpURLConnection conn = null;
        try {
            URL url = new URL(apiUrl);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(15_000);
            conn.setReadTimeout(15_000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("Content-Type", "application/json");

            JSONObject body = new JSONObject();
            body.put("latitude", location.getLatitude());
            body.put("longitude", location.getLongitude());
            if (location.hasAccuracy()) {
                body.put("accuracy", location.getAccuracy());
            }
            body.put("source", "native_android_service");
            body.put("platform", "android");

            byte[] bytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }

            int status = conn.getResponseCode();
            InputStream stream = status >= 400 ? conn.getErrorStream() : conn.getInputStream();
            String responseText = "";
            if (stream != null) {
                try (BufferedReader reader = new BufferedReader(new InputStreamReader(stream, StandardCharsets.UTF_8))) {
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = reader.readLine()) != null) {
                        sb.append(line);
                    }
                    responseText = sb.toString();
                }
            }

            if (status == 401) {
                Log.i(TAG, "Native GPS token rejected (401); stopping service.");
                return new PingResult(false, true);
            }

            if (status >= 200 && status < 300) {
                try {
                    JSONObject json = new JSONObject(responseText);
                    String reason = json.optString("reason", "");
                    if ("workday_ended".equals(reason)
                        || "user_inactive".equals(reason)
                        || "role_exempt".equals(reason)) {
                        Log.i(TAG, "Stopping service due to server reason: " + reason);
                        return new PingResult(false, true);
                    }
                    boolean skipped = json.optBoolean("skipped", false);
                    return new PingResult(!skipped, false);
                } catch (Exception ignored) {
                    return new PingResult(true, false);
                }
            }

            Log.w(TAG, "GPS ping HTTP " + status + ": " + responseText);
            return new PingResult(false, false, true);
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
    }

    private void stopTrackingInternal() {
        cancelAlarm();
        getPrefs(this).edit()
            .putBoolean(KEY_RUNNING, false)
            .remove(KEY_TOKEN)
            .apply();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
        stopSelf();
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        executor.shutdownNow();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
