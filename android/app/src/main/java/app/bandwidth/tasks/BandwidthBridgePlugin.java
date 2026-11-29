package app.bandwidth.tasks;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "BandwidthBridge",
    permissions = {
        @Permission(
            alias = "notifications",
            strings = { Manifest.permission.POST_NOTIFICATIONS }
        )
    }
)
public class BandwidthBridgePlugin extends Plugin {

    private static BandwidthBridgePlugin activeInstance;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
        if (QuickAddNotificationHelper.isEnabled(getContext())) {
            QuickAddNotificationHelper.show(getContext());
        }
    }

    public static void dispatchQuickAction(String action) {
        if (activeInstance != null && action != null && !action.isEmpty()) {
            JSObject payload = new JSObject();
            payload.put("action", action);
            activeInstance.notifyListeners("quickAction", payload, true);
        }
    }

    @PluginMethod
    public void syncWidgetData(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        SharedPreferences.Editor editor = prefs.edit();

        if (call.hasOption("metricLabel")) {
            editor.putString(
                BandwidthWidgetProvider.KEY_METRIC_LABEL,
                call.getString("metricLabel", "Bandwidth")
            );
        }
        if (call.hasOption("usedPercent")) {
            editor.putInt(
                BandwidthWidgetProvider.KEY_USED_PERCENT,
                call.getInt("usedPercent", 0)
            );
        }
        if (call.hasOption("capacityPercent")) {
            editor.putInt(
                BandwidthWidgetProvider.KEY_CAPACITY_PERCENT,
                call.getInt("capacityPercent", 100)
            );
        }
        if (call.hasOption("alphaPercent")) {
            int alpha = Math.max(25, Math.min(100, call.getInt("alphaPercent", 88)));
            editor.putInt(BandwidthWidgetProvider.KEY_ALPHA_PERCENT, alpha);
        }
        if (call.hasOption("darkMode")) {
            editor.putBoolean(
                BandwidthWidgetProvider.KEY_DARK_MODE,
                call.getBoolean("darkMode", true)
            );
        }
        if (call.hasOption("tasks")) {
            JSArray tasks = call.getArray("tasks");
            editor.putString(
                BandwidthWidgetProvider.KEY_TASKS_JSON,
                tasks != null ? tasks.toString() : "[]"
            );
        }
        editor.apply();

        BandwidthWidgetProvider.updateAllWidgets(ctx);
        if (QuickAddNotificationHelper.isEnabled(ctx)) {
            QuickAddNotificationHelper.show(ctx);
        }

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void setQuickAddNotification(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        if (enabled && Build.VERSION.SDK_INT >= 33) {
            if (getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "notificationsPermsCallback");
                return;
            }
        }
        QuickAddNotificationHelper.setEnabled(getContext(), enabled);
        JSObject res = new JSObject();
        res.put("enabled", enabled);
        call.resolve(res);
    }

    @PermissionCallback
    private void notificationsPermsCallback(PluginCall call) {
        if (getPermissionState("notifications") == PermissionState.GRANTED) {
            QuickAddNotificationHelper.setEnabled(getContext(), true);
            JSObject res = new JSObject();
            res.put("enabled", true);
            call.resolve(res);
        } else {
            QuickAddNotificationHelper.setEnabled(getContext(), false);
            call.reject("Notification permission denied");
        }
    }

    @PluginMethod
    public void showNotification(PluginCall call) {
        Context ctx = getContext();
        String title = call.getString("title", "Bandwidth");
        String body = call.getString("body", "");

        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.GRANTED) {
            JSObject res = new JSObject();
            res.put("ok", false);
            call.resolve(res);
            return;
        }

        String channelId = "bandwidth_alerts_channel";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                channelId,
                "Task Assignments & Completions",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("Alerts when tasks are assigned to you or watched tasks are completed");
            NotificationManager mgr = ctx.getSystemService(NotificationManager.class);
            if (mgr != null) {
                mgr.createNotificationChannel(channel);
            }
        }

        Intent openIntent = new Intent(ctx, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingOpen = PendingIntent.getActivity(
            ctx,
            300,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(ctx, channelId)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(pendingOpen);

        NotificationManager mgr = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (mgr != null) {
            mgr.notify((int) (System.currentTimeMillis() % 100000), builder.build());
        }

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void getNativeSettings(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        JSObject res = new JSObject();
        res.put("isAndroid", true);
        res.put("widgetAlpha", prefs.getInt(BandwidthWidgetProvider.KEY_ALPHA_PERCENT, 88));
        res.put("quickAddNotificationEnabled", QuickAddNotificationHelper.isEnabled(ctx));
        call.resolve(res);
    }

    @PluginMethod
    public void consumeQuickAction(PluginCall call) {
        String action = MainActivity.consumePendingQuickAction();
        JSObject res = new JSObject();
        res.put("action", action);
        call.resolve(res);
    }
}
