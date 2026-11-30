package app.bandwidth.tasks;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

/**
 * Persistent ("hanging") Quick-Add Notification helper.
 * Keeps a silent, ongoing notification in the Android notification shade
 * with 1-tap "+ Task" and "+ Note" buttons.
 */
public class QuickAddNotificationHelper {

    public static final String LEGACY_CHANNEL_ID = "bandwidth_quick_add_channel";
    public static final String CHANNEL_ID = "bandwidth_quick_add_channel_v2";
    public static final int NOTIFICATION_ID = 4201;
    public static final String KEY_ENABLED = "quick_add_notif_enabled";

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager mgr = context.getSystemService(NotificationManager.class);
            if (mgr == null) return;
            mgr.deleteNotificationChannel(LEGACY_CHANNEL_ID);
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Quick Add Bar",
                NotificationManager.IMPORTANCE_HIGH
            );
            channel.setDescription("Pinned notification for 1-tap task and note capture");
            channel.setSound(null, null);
            channel.enableVibration(false);
            channel.setShowBadge(false);
            mgr.createNotificationChannel(channel);
        }
    }

    public static void show(Context context) {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        ensureChannel(context);
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        String metricLabel = prefs.getString(BandwidthWidgetProvider.KEY_METRIC_LABEL, "Bandwidth");
        int used = prefs.getInt(BandwidthWidgetProvider.KEY_USED_PERCENT, 0);
        int cap = prefs.getInt(BandwidthWidgetProvider.KEY_CAPACITY_PERCENT, 100);

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent openPending = PendingIntent.getActivity(
            context,
            200,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent addTaskIntent = new Intent(context, MainActivity.class);
        addTaskIntent.putExtra(MainActivity.EXTRA_QUICK_ACTION, "new_task");
        addTaskIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent addTaskPending = PendingIntent.getActivity(
            context,
            201,
            addTaskIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        Intent addNoteIntent = new Intent(context, MainActivity.class);
        addNoteIntent.putExtra(MainActivity.EXTRA_QUICK_ACTION, "new_note");
        addNoteIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent addNotePending = PendingIntent.getActivity(
            context,
            202,
            addNoteIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_input_add)
            .setContentTitle(metricLabel + " · " + used + "% / " + cap + "%")
            .setContentText("Quick capture a task or note anytime")
            .setOngoing(true)
            .setAutoCancel(false)
            .setSilent(true)
            .setOnlyAlertOnce(true)
            .setPriority(NotificationCompat.PRIORITY_MAX)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setSortKey("0000")
            .setContentIntent(openPending)
            .addAction(0, "+ Task", addTaskPending)
            .addAction(0, "+ Note", addNotePending);

        NotificationManager mgr = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (mgr != null) {
            mgr.notify(NOTIFICATION_ID, builder.build());
        }
    }

    public static void cancel(Context context) {
        NotificationManager mgr = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (mgr != null) {
            mgr.cancel(NOTIFICATION_ID);
        }
    }

    public static boolean isEnabled(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        return prefs.getBoolean(KEY_ENABLED, false);
    }

    public static void setEnabled(Context context, boolean enabled) {
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit().putBoolean(KEY_ENABLED, enabled).apply();
        if (enabled) {
            show(context);
        } else {
            cancel(context);
        }
    }
}
