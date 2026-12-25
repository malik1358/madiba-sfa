package com.madiba.sfa;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import androidx.core.content.ContextCompat;

/**
 * Restarts the 15-minute field tracking service after a phone reboot or an app update, so
 * tracking does not stay dead until the user opens MADIBA again.
 */
public class BootReceiver extends BroadcastReceiver {
    private static final String TAG = "MadibaFieldTracking";

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent != null ? intent.getAction() : null;
        boolean restartAction = Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            || "android.intent.action.QUICKBOOT_POWERON".equals(action);
        if (!restartAction) return;

        // Only resume when tracking was on before the reboot/update (login started it, logout stopped it).
        if (!FieldTrackingService.isRunning(context)) return;

        try {
            Intent service = new Intent(context, FieldTrackingService.class);
            service.setAction(FieldTrackingService.ACTION_PING);
            ContextCompat.startForegroundService(context, service);
        } catch (Exception e) {
            Log.w(TAG, "Could not restart field tracking after " + action + ": " + e.getMessage());
        }
    }
}
