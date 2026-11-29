package app.bandwidth.tasks;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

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
    public void downloadAndInstallUpdate(PluginCall call) {
        String downloadUrl = call.getString("url", "");
        if (downloadUrl == null || downloadUrl.isEmpty()) {
            call.reject("Missing APK download URL");
            return;
        }
        Context ctx = getContext();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !ctx.getPackageManager().canRequestPackageInstalls()) {
            Intent permIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + ctx.getPackageName())
            );
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(permIntent);
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("needsPermission", true);
            call.resolve(res);
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                String currentUrl = downloadUrl;
                int redirects = 0;
                while (redirects < 6) {
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("User-Agent", "Bandwidth-Android-Updater");
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == HttpURLConnection.HTTP_SEE_OTHER
                        || code == 307
                        || code == 308) {
                        String next = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (next == null || next.isEmpty()) break;
                        currentUrl = next;
                        redirects++;
                    } else {
                        break;
                    }
                }

                if (conn == null || conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                    call.reject("Download failed with status " + (conn != null ? conn.getResponseCode() : 0));
                    return;
                }

                File outFile = new File(ctx.getCacheDir(), "bandwidth-update.apk");
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(outFile)) {
                    byte[] buf = new byte[8192];
                    int len;
                    while ((len = in.read(buf)) != -1) {
                        out.write(buf, 0, len);
                    }
                    out.flush();
                }

                Uri apkUri = FileProvider.getUriForFile(
                    ctx,
                    ctx.getPackageName() + ".fileprovider",
                    outFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(installIntent);

                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Could not download update: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
            }
        }).start();
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.reject("Missing URL");
            return;
        }
        try {
            Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(intent);
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not open URL: " + e.getMessage());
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
