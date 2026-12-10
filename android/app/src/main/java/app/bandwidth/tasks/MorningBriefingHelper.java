package app.bandwidth.tasks;

import android.Manifest;
import android.app.AlarmManager;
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

import java.util.Calendar;

/**
 * Daily Morning Briefing scheduler & headline notification helper.
 * Schedules an inexact wake-safe daily alarm at the user's preferred local time
 * (default 09:00) and displays a compact headline notification that opens the
 * full in-app Morning Briefing dialog when tapped.
 */
public class MorningBriefingHelper {

    public static final String CHANNEL_ID = "bandwidth_morning_briefing_channel";
    public static final int NOTIFICATION_ID = 20000;
    private static final int ALARM_REQUEST_CODE = 20001;

    private static final String KEY_ENABLED = "morning_briefing_enabled";
    private static final String KEY_TIME = "morning_briefing_time";
    private static final String KEY_TITLE = "morning_briefing_title";
    private static final String KEY_BODY = "morning_briefing_body";

    public static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager mgr = context.getSystemService(NotificationManager.class);
            if (mgr == null) return;
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Daily Morning Briefing",
                NotificationManager.IMPORTANCE_DEFAULT
            );
            channel.setDescription("Once-a-day headline recap of yesterday and today's tasks");
            mgr.createNotificationChannel(channel);
        }
    }

    public static void syncSchedule(Context context, boolean enabled, String timeHHmm, String title, String body) {
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        prefs.edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putString(KEY_TIME, timeHHmm != null && !timeHHmm.isEmpty() ? timeHHmm : "09:00")
            .putString(KEY_TITLE, title != null && !title.isEmpty() ? title : "Good morning! Your daily briefing is ready")
            .putString(KEY_BODY, body != null ? body : "Tap to view today's plan and yesterday's recap.")
            .apply();

        if (enabled) {
            scheduleNext(context, false);
        } else {
            cancelAlarm(context);
        }
    }

    public static void scheduleNext(Context context, boolean forceTomorrow) {
        SharedPreferences prefs = context.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        if (!prefs.getBoolean(KEY_ENABLED, false)) {
            cancelAlarm(context);
            return;
        }

        String time = prefs.getString(KEY_TIME, "09:00");
        int hour = 9;
        int minute = 0;
        if (time != null && time.contains(":")) {
            String[] parts = time.split(":");
            try {
                hour = Math.max(0, Math.min(23, Integer.parseInt(parts[0].trim())));
                minute = Math.max(0, Math.min(59, Integer.parseInt(parts[1].trim())));
            } catch (NumberFormatException ignored) {
                hour = 9;
                minute = 0;
            }
        }

        Calendar cal = Calendar.getInstance();
        cal.set(Calendar.HOUR_OF_DAY, hour);
        cal.set(Calendar.MINUTE, minute);
        cal.set(Calendar.SECOND, 0);
        cal.set(Calendar.MILLISECOND, 0);

        long now = System.currentTimeMillis();
        if (forceTomorrow || cal.getTimeInMillis() <= now) {
            cal.add(Calendar.DAY_OF_YEAR, 1);
        }

        AlarmManager alarmMgr = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmMgr == null) return;

        PendingIntent pi = buildAlarmPendingIntent(context);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            alarmMgr.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), pi);
        } else {
            alarmMgr.set(AlarmManager.RTC_WAKEUP, cal.getTimeInMillis(), pi);
        }
    }

    public static void cancelAlarm(Context context) {
        AlarmManager alarmMgr = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarmMgr == null) return;
        alarmMgr.cancel(buildAlarmPendingIntent(context));
    }

    private static PendingIntent buildAlarmPendingIntent(Context context) {
        Intent intent = new Intent(context, MorningBriefingReceiver.class);
        intent.setAction(MorningBriefingReceiver.ACTION_MORNING_BRIEFING);
        return PendingIntent.getBroadcast(
            context,
            ALARM_REQUEST_CODE,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    public static void showHeadlineNotification(Context context) {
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
        String title = prefs.getString(KEY_TITLE, "Good morning! Your daily briefing is ready");
        String body = prefs.getString(KEY_BODY, "Tap to view today's tasks and yesterday's recap.");

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.putExtra(MainActivity.EXTRA_QUICK_ACTION, "morning_briefing");
        openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pendingIntent = PendingIntent.getActivity(
            context,
            ALARM_REQUEST_CODE + 1,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setContentIntent(pendingIntent);

        NotificationManager mgr = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (mgr != null) {
            mgr.notify(NOTIFICATION_ID, builder.build());
        }
    }
}
