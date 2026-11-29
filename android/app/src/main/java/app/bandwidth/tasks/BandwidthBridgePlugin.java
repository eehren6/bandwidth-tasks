package app.bandwidth.tasks;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;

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
