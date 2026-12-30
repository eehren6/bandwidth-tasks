package app.bandwidth.tasks;

import android.content.Context;

import com.getcapacitor.PluginCall;

/**
 * Play Store stub: updates are distributed exclusively through Google Play.
 * Contains no package-installer code or permissions.
 */
final class SelfUpdater {

    private SelfUpdater() {}

    static boolean isSupported() {
        return false;
    }

    static void downloadAndInstall(Context activityCtx, String downloadUrl, PluginCall call) {
        call.reject("App updates are managed through Google Play.");
    }
}
