package app.bandwidth.tasks;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.widget.Toast;

import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;

import java.io.File;
import java.io.FileOutputStream;
import java.lang.ref.WeakReference;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicInteger;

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

    private static WeakReference<BandwidthBridgePlugin> activeInstanceRef = new WeakReference<>(null);
    private static final AtomicInteger ALERT_NOTIFICATION_ID = new AtomicInteger(50000);

    @Override
    public void load() {
        super.load();
        activeInstanceRef = new WeakReference<>(this);
        if (QuickAddNotificationHelper.isEnabled(getContext())) {
            QuickAddNotificationHelper.show(getContext());
        }
    }

    @Override
    protected void handleOnDestroy() {
        BandwidthBridgePlugin current = activeInstanceRef.get();
        if (current == this) {
            activeInstanceRef.clear();
        }
        super.handleOnDestroy();
    }

    public static boolean dispatchQuickAction(String action) {
        BandwidthBridgePlugin instance = activeInstanceRef.get();
        if (instance != null && action != null && !action.isEmpty()) {
            JSObject payload = new JSObject();
            payload.put("action", action);
            instance.notifyListeners("quickAction", payload, true);
            return true;
        }
        return false;
    }

    public static boolean dispatchSharePayload(JSObject payload) {
        BandwidthBridgePlugin instance = activeInstanceRef.get();
        if (instance != null && payload != null) {
            instance.notifyListeners("shareReceived", payload, true);
            return true;
        }
        return false;
    }

    public static boolean dispatchVoicePayload(JSObject payload) {
        BandwidthBridgePlugin instance = activeInstanceRef.get();
        if (instance != null && payload != null) {
            instance.notifyListeners("voiceTranscript", payload, true);
            return true;
        }
        return false;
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
        if (call.hasOption("widgetTitle")) {
            String titleVal = call.getString("widgetTitle", "");
            editor.putString(
                BandwidthWidgetProvider.KEY_WIDGET_TITLE,
                titleVal != null ? titleVal : ""
            );
        }
        if (call.hasOption("widgetListId")) {
            String listIdVal = call.getString("widgetListId", "");
            editor.putString(
                BandwidthWidgetProvider.KEY_WIDGET_LIST_ID,
                listIdVal != null ? listIdVal : ""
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
            boolean isDark = Boolean.TRUE.equals(call.getBoolean("darkMode", true));
            editor.putBoolean(BandwidthWidgetProvider.KEY_DARK_MODE, isDark);
            MainActivity.applySystemBarAppearance(getActivity(), isDark);
        }
        if (call.hasOption("tasks")) {
            JSArray tasks = call.getArray("tasks");
            editor.putString(
                BandwidthWidgetProvider.KEY_TASKS_JSON,
                tasks != null ? tasks.toString() : "[]"
            );
        }
        if (call.hasOption("notes")) {
            JSArray notes = call.getArray("notes");
            editor.putString(
                NoteWidgetProvider.KEY_NOTES_JSON,
                notes != null ? notes.toString() : "[]"
            );
        }
        editor.apply();

        BandwidthWidgetProvider.updateAllWidgets(ctx);
        NoteWidgetProvider.updateAllWidgets(ctx);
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

    @PluginMethod
    public void clearNativeState(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences prefs = ctx.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit()
            .remove(BandwidthWidgetProvider.KEY_TASKS_JSON)
            .remove(NoteWidgetProvider.KEY_NOTES_JSON)
            .remove(BandwidthWidgetProvider.KEY_USED_PERCENT)
            .remove(BandwidthWidgetProvider.KEY_CAPACITY_PERCENT)
            .apply();

        MorningBriefingHelper.syncSchedule(ctx, false, "09:00", "", "");
        NotificationManager mgr = ctx.getSystemService(NotificationManager.class);
        if (mgr != null) {
            mgr.cancel(MorningBriefingHelper.NOTIFICATION_ID);
            mgr.cancel(QuickAddNotificationHelper.NOTIFICATION_ID);
        }

        BandwidthWidgetProvider.updateAllWidgets(ctx);
        NoteWidgetProvider.updateAllWidgets(ctx);
        MainActivity.consumePendingVoicePayload();

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void syncMorningBriefing(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        boolean requestPerm = Boolean.TRUE.equals(call.getBoolean("requestPermission", false));
        if (enabled && requestPerm && Build.VERSION.SDK_INT >= 33) {
            if (getPermissionState("notifications") != PermissionState.GRANTED) {
                requestPermissionForAlias("notifications", call, "morningBriefingPermsCallback");
                return;
            }
        }
        String time = call.getString("time", "09:00");
        String title = call.getString("title", "Good morning!");
        String body = call.getString("body", "Tap to view your daily briefing.");
        MorningBriefingHelper.syncSchedule(getContext(), enabled, time, title, body);
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PermissionCallback
    private void morningBriefingPermsCallback(PluginCall call) {
        boolean granted = getPermissionState("notifications") == PermissionState.GRANTED;
        String time = call.getString("time", "09:00");
        String title = call.getString("title", "Good morning!");
        String body = call.getString("body", "Tap to view your daily briefing.");
        MorningBriefingHelper.syncSchedule(getContext(), granted, time, title, body);
        JSObject res = new JSObject();
        res.put("ok", granted);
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
        int notifId = ALERT_NOTIFICATION_ID.getAndIncrement();
        PendingIntent pendingOpen = PendingIntent.getActivity(
            ctx,
            notifId,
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
            mgr.notify(notifId, builder.build());
        }

        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void downloadAndInstallUpdate(PluginCall call) {
        String downloadUrl = call.getString("url", "");
        SelfUpdater.downloadAndInstall(getContext(), downloadUrl, call);
    }

    @PluginMethod
    public void openExternalUrl(PluginCall call) {
        String url = call.getString("url", "");
        if (url == null || url.isEmpty()) {
            call.reject("Missing URL");
            return;
        }
        try {
            Uri parsed = Uri.parse(url);
            String scheme = parsed.getScheme() != null ? parsed.getScheme().toLowerCase(Locale.US) : "";
            if (!"https".equals(scheme) && !"http".equals(scheme) && !"mailto".equals(scheme) && !"tel".equals(scheme)) {
                call.reject("Unsupported URL scheme");
                return;
            }
            String action = "tel".equals(scheme) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW;
            Intent intent = new Intent(action, parsed);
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
    public void shareText(PluginCall call) {
        String title = call.getString("title", "Bandwidth");
        String text = call.getString("text", "");
        if (text == null || text.trim().isEmpty()) {
            call.reject("Nothing to share");
            return;
        }
        try {
            Intent sendIntent = new Intent(Intent.ACTION_SEND);
            sendIntent.setType("text/plain");
            sendIntent.putExtra(Intent.EXTRA_SUBJECT, title != null ? title : "Bandwidth");
            sendIntent.putExtra(Intent.EXTRA_TEXT, text);
            Intent chooser = Intent.createChooser(sendIntent, title != null && !title.isEmpty() ? title : "Share");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not open share sheet: " + e.getMessage());
        }
    }

    @PluginMethod
    public void shareCsvFile(PluginCall call) {
        String rawFilename = call.getString("filename", "bandwidth-export.csv");
        String content = call.getString("content", "");
        if (content == null) content = "";
        String safeName = rawFilename != null
            ? rawFilename.replaceAll("[^a-zA-Z0-9._-]", "_")
            : "bandwidth-export.csv";
        if (!safeName.toLowerCase(Locale.US).endsWith(".csv")) {
            safeName = safeName + ".csv";
        }
        try {
            Context appCtx = getContext().getApplicationContext();
            File exportsDir = new File(appCtx.getCacheDir(), "exports");
            if (!exportsDir.exists() && !exportsDir.mkdirs()) {
                call.reject("Could not prepare export directory");
                return;
            }
            File outFile = new File(exportsDir, safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(content.getBytes("UTF-8"));
                fos.flush();
            }
            Uri fileUri = FileProvider.getUriForFile(
                appCtx,
                appCtx.getPackageName() + ".fileprovider",
                outFile
            );
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("text/csv");
            shareIntent.putExtra(Intent.EXTRA_STREAM, fileUri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(shareIntent, "Export CSV");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not export CSV: " + e.getMessage());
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
        res.put("voiceLauncherEnabled", VoiceCaptureActivity.isLauncherEnabled(ctx));
        res.put("voiceSaveMode", VoiceCaptureActivity.getVoiceSaveMode(ctx));
        res.put("selfUpdateSupported", SelfUpdater.isSupported());
        call.resolve(res);
    }

    @PluginMethod
    public void setVoiceLauncherEnabled(PluginCall call) {
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        boolean actual = VoiceCaptureActivity.setLauncherEnabled(getContext(), enabled);
        JSObject res = new JSObject();
        res.put("enabled", actual);
        call.resolve(res);
    }

    @PluginMethod
    public void setVoiceSaveMode(PluginCall call) {
        String rawMode = call.getString("mode", VoiceCaptureActivity.MODE_KEYWORD);
        String saved = VoiceCaptureActivity.setVoiceSaveMode(getContext(), rawMode);
        JSObject res = new JSObject();
        res.put("mode", saved);
        call.resolve(res);
    }

    @PluginMethod
    public void pinVoiceShortcut(PluginCall call) {
        boolean ok = VoiceCaptureActivity.pinHomeShortcut(getContext());
        JSObject res = new JSObject();
        res.put("ok", ok);
        call.resolve(res);
    }

    @PluginMethod
    public void startVoiceCapture(PluginCall call) {
        Context ctx = getContext();
        Intent voiceIntent = new Intent(ctx, VoiceCaptureActivity.class);
        voiceIntent.putExtra(VoiceCaptureActivity.EXTRA_LAUNCHED_EXTERNALLY, false);
        voiceIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            ctx.startActivity(voiceIntent);
            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            call.reject("Could not start voice capture: " + e.getMessage());
        }
    }

    @PluginMethod
    public void completeVoiceAutoSave(PluginCall call) {
        String message = call.getString("message", "");
        boolean closeApp = Boolean.TRUE.equals(call.getBoolean("closeApp", false));
        final Context appCtx = getContext().getApplicationContext();
        Handler mainHandler = new Handler(Looper.getMainLooper());
        mainHandler.post(() -> {
            if (message != null && !message.trim().isEmpty()) {
                Toast.makeText(appCtx, message.trim(), Toast.LENGTH_SHORT).show();
            }
            if (closeApp && getActivity() != null) {
                mainHandler.postDelayed(() -> {
                    Activity a = getActivity();
                    if (a != null && !a.isFinishing() && !a.isDestroyed()) {
                        a.moveTaskToBack(true);
                    }
                }, 250);
            }
        });
        JSObject res = new JSObject();
        res.put("ok", true);
        call.resolve(res);
    }

    @PluginMethod
    public void consumeQuickAction(PluginCall call) {
        String action = MainActivity.consumePendingQuickAction();
        JSObject res = new JSObject();
        res.put("action", action);
        call.resolve(res);
    }

    @PluginMethod
    public void consumeSharePayload(PluginCall call) {
        JSObject pending = MainActivity.consumePendingSharePayload();
        JSObject res = new JSObject();
        res.put("hasShare", pending != null);
        if (pending != null) {
            res.put("title", pending.getString("title", ""));
            res.put("text", pending.getString("text", ""));
            res.put("images", pending.optJSONArray("images"));
        }
        call.resolve(res);
    }

    @PluginMethod
    public void consumeVoicePayload(PluginCall call) {
        JSObject pending = MainActivity.consumePendingVoicePayload();
        JSObject res = new JSObject();
        res.put("hasVoice", pending != null);
        if (pending != null) {
            res.put("transcript", pending.getString("transcript", ""));
            res.put("launchedExternally", pending.optBoolean("launchedExternally", true));
            res.put(
                "saveMode",
                VoiceCaptureActivity.normalizeVoiceSaveMode(
                    pending.getString("saveMode", VoiceCaptureActivity.MODE_KEYWORD)
                )
            );
        }
        call.resolve(res);
    }
}
