package com.madiba.sfa;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "NativeGpsTracker")
public class NativeGpsTrackerPlugin extends Plugin {

    @PluginMethod
    public void start(PluginCall call) {
        String token = call.getString("token", "");
        String apiUrl = call.getString("apiUrl", "");
        Integer intervalMs = call.getInt("intervalMs", 15 * 60 * 1000);

        if (token == null || token.trim().isEmpty()) {
            call.reject("token is required");
            return;
        }
        if (apiUrl == null || apiUrl.trim().isEmpty()) {
            call.reject("apiUrl is required");
            return;
        }

        Context context = getContext();
        Intent intent = new Intent(context, FieldTrackingService.class);
        intent.setAction(FieldTrackingService.ACTION_START);
        intent.putExtra(FieldTrackingService.EXTRA_TOKEN, token.trim());
        intent.putExtra(FieldTrackingService.EXTRA_API_URL, apiUrl.trim());
        intent.putExtra(FieldTrackingService.EXTRA_INTERVAL_MS, intervalMs != null ? intervalMs.longValue() : 15L * 60L * 1000L);

        ContextCompat.startForegroundService(context, intent);

        JSObject ret = new JSObject();
        ret.put("started", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void stop(PluginCall call) {
        FieldTrackingService.stopTracking(getContext());

        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Context context = getContext();
        JSObject ret = new JSObject();
        ret.put("running", FieldTrackingService.isRunning(context));
        ret.put("lastPingAtMs", FieldTrackingService.getLastPingMs(context));
        ret.put("intervalMs", FieldTrackingService.getIntervalMs(context));
        ret.put("exactAlarmAllowed", FieldTrackingService.canScheduleExactAlarms(context));
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    /** Opens Android's "Alarms & reminders" screen for this app (Android 12+). */
    @PluginMethod
    public void openExactAlarmSettings(PluginCall call) {
        Context context = getContext();
        boolean opened = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                && !FieldTrackingService.canScheduleExactAlarms(context)) {
            try {
                Intent intent = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                intent.setData(Uri.fromParts("package", context.getPackageName(), null));
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(intent);
                opened = true;
            } catch (Exception ignored) {
                // Some OEM builds do not expose this screen; the service falls back to inexact alarms.
            }
        }

        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    @PluginMethod
    public void getBackgroundLocationStatus(PluginCall call) {
        Context context = getContext();
        boolean fineGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean coarseGranted = ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
        boolean foregroundGranted = fineGranted || coarseGranted;
        boolean backgroundGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.Q
                ? foregroundGranted
                : ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                    == PackageManager.PERMISSION_GRANTED;

        JSObject ret = new JSObject();
        ret.put("granted", foregroundGranted && backgroundGranted);
        ret.put("fineGranted", fineGranted);
        ret.put("backgroundGranted", backgroundGranted);
        ret.put("sdkInt", Build.VERSION.SDK_INT);
        call.resolve(ret);
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Context context = getContext();
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", context.getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        context.startActivity(intent);

        JSObject ret = new JSObject();
        ret.put("opened", true);
        call.resolve(ret);
    }
}
