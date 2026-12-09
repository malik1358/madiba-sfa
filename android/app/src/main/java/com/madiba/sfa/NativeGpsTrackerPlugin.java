package com.madiba.sfa;

import android.content.Context;
import android.content.Intent;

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
        call.resolve(ret);
    }
}
