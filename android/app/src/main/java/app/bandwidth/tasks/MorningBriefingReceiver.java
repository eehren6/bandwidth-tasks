package app.bandwidth.tasks;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * Receives the daily Morning Briefing alarm (and BOOT_COMPLETED to restore the
 * alarm after device reboot).
 */
public class MorningBriefingReceiver extends BroadcastReceiver {

    public static final String ACTION_MORNING_BRIEFING = "app.bandwidth.tasks.ACTION_MORNING_BRIEFING";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)) {
            MorningBriefingHelper.scheduleNext(context, false);
            return;
        }
        if (ACTION_MORNING_BRIEFING.equals(action)) {
            MorningBriefingHelper.showHeadlineNotification(context);
            MorningBriefingHelper.scheduleNext(context, true);
        }
    }
}
