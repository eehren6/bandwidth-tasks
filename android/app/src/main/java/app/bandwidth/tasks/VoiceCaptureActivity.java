package app.bandwidth.tasks;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.speech.RecognizerIntent;
import android.widget.Toast;

import androidx.core.content.pm.ShortcutInfoCompat;
import androidx.core.content.pm.ShortcutManagerCompat;
import androidx.core.graphics.drawable.IconCompat;

import java.util.ArrayList;
import java.util.Locale;

/**
 * Lightweight translucent Activity that immediately opens Android's system speech recognizer
 * and forwards the spoken transcript into MainActivity for Bandwidth task creation.
 *
 * Exposed in the app drawer via the toggleable {@code .BandwidthVoiceLauncher} activity-alias
 * (labeled "Bandwidth Voice") so users can invoke it with a single tap or via
 * "Hey Google, open Bandwidth Voice".
 */
public class VoiceCaptureActivity extends Activity {

    public static final String LAUNCHER_ALIAS_CLASS = "app.bandwidth.tasks.BandwidthVoiceLauncher";
    public static final String PREFS_KEY_VOICE_SAVE_MODE = "voice_save_mode";
    public static final String MODE_REVIEW = "review";
    public static final String MODE_KEYWORD = "keyword";
    public static final String MODE_AUTO = "auto";
    public static final String EXTRA_LAUNCHED_EXTERNALLY = "voice_launched_externally";

    private static final int REQUEST_CODE_SPEECH = 7101;
    private static final String PINNED_SHORTCUT_ID = "bandwidth_voice_capture";

    private boolean launchedExternally = true;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Intent intent = getIntent();
        if (intent != null && intent.hasExtra(EXTRA_LAUNCHED_EXTERNALLY)) {
            launchedExternally = intent.getBooleanExtra(EXTRA_LAUNCHED_EXTERNALLY, true);
        } else {
            launchedExternally = true;
        }

        if (savedInstanceState == null) {
            launchSpeechRecognizer();
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        if (intent != null && intent.hasExtra(EXTRA_LAUNCHED_EXTERNALLY)) {
            launchedExternally = intent.getBooleanExtra(EXTRA_LAUNCHED_EXTERNALLY, true);
        } else {
            launchedExternally = true;
        }
        launchSpeechRecognizer();
    }

    private void launchSpeechRecognizer() {
        String mode = getVoiceSaveMode(this);
        String prompt;
        if (MODE_KEYWORD.equals(mode)) {
            prompt = "Speak your task (end with \"save\" to auto-save)";
        } else if (MODE_AUTO.equals(mode)) {
            prompt = "Speak your task (auto-saves immediately)";
        } else {
            prompt = "Speak your task for Bandwidth";
        }

        Intent speechIntent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        speechIntent.putExtra(
            RecognizerIntent.EXTRA_LANGUAGE_MODEL,
            RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
        );
        speechIntent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, Locale.getDefault().toLanguageTag());
        speechIntent.putExtra(RecognizerIntent.EXTRA_PROMPT, prompt);
        speechIntent.putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1);

        try {
            startActivityForResult(speechIntent, REQUEST_CODE_SPEECH);
        } catch (ActivityNotFoundException e) {
            Toast.makeText(
                getApplicationContext(),
                "Voice input is not available on this device",
                Toast.LENGTH_SHORT
            ).show();
            finish();
            overridePendingTransition(0, 0);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQUEST_CODE_SPEECH && resultCode == RESULT_OK && data != null) {
            ArrayList<String> results = data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if (results != null && !results.isEmpty()) {
                String raw = results.get(0);
                String transcript = raw != null ? raw.trim() : "";
                if (!transcript.isEmpty()) {
                    MainActivity.stageVoicePayload(
                        transcript,
                        launchedExternally,
                        getVoiceSaveMode(getApplicationContext())
                    );
                    Intent mainIntent = new Intent(this, MainActivity.class);
                    mainIntent.putExtra(MainActivity.EXTRA_VOICE_WAKEUP, true);
                    mainIntent.addFlags(
                        Intent.FLAG_ACTIVITY_NEW_TASK
                            | Intent.FLAG_ACTIVITY_CLEAR_TOP
                            | Intent.FLAG_ACTIVITY_SINGLE_TOP
                    );
                    startActivity(mainIntent);
                }
            }
        }
        finish();
        overridePendingTransition(0, 0);
    }

    public static boolean isLauncherEnabled(Context ctx) {
        if (ctx == null) return false;
        PackageManager pm = ctx.getPackageManager();
        ComponentName component = new ComponentName(ctx.getPackageName(), LAUNCHER_ALIAS_CLASS);
        int state = pm.getComponentEnabledSetting(component);
        return state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED;
    }

    public static boolean setLauncherEnabled(Context ctx, boolean enabled) {
        if (ctx == null) return false;
        PackageManager pm = ctx.getPackageManager();
        ComponentName component = new ComponentName(ctx.getPackageName(), LAUNCHER_ALIAS_CLASS);
        int newState = enabled
            ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
            : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        pm.setComponentEnabledSetting(component, newState, PackageManager.DONT_KILL_APP);
        return isLauncherEnabled(ctx);
    }

    public static String normalizeVoiceSaveMode(String rawMode) {
        if (MODE_REVIEW.equals(rawMode) || MODE_KEYWORD.equals(rawMode) || MODE_AUTO.equals(rawMode)) {
            return rawMode;
        }
        return MODE_KEYWORD;
    }

    public static String getVoiceSaveMode(Context ctx) {
        if (ctx == null) return MODE_KEYWORD;
        SharedPreferences prefs = ctx.getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        return normalizeVoiceSaveMode(prefs.getString(PREFS_KEY_VOICE_SAVE_MODE, MODE_KEYWORD));
    }

    public static String setVoiceSaveMode(Context ctx, String rawMode) {
        String normalized = normalizeVoiceSaveMode(rawMode);
        if (ctx != null) {
            SharedPreferences prefs = ctx.getSharedPreferences(
                BandwidthWidgetProvider.PREFS_NAME,
                Context.MODE_PRIVATE
            );
            prefs.edit().putString(PREFS_KEY_VOICE_SAVE_MODE, normalized).apply();
        }
        return normalized;
    }

    public static boolean pinHomeShortcut(Context ctx) {
        if (ctx == null || !ShortcutManagerCompat.isRequestPinShortcutSupported(ctx)) {
            return false;
        }
        Intent launchIntent = new Intent(ctx, VoiceCaptureActivity.class);
        launchIntent.setAction(Intent.ACTION_VIEW);
        launchIntent.putExtra(EXTRA_LAUNCHED_EXTERNALLY, true);

        ShortcutInfoCompat shortcut = new ShortcutInfoCompat.Builder(ctx, PINNED_SHORTCUT_ID)
            .setShortLabel("Bandwidth Voice")
            .setLongLabel("Bandwidth Voice Task")
            .setIcon(IconCompat.createWithResource(ctx, R.mipmap.ic_launcher))
            .setIntent(launchIntent)
            .build();

        return ShortcutManagerCompat.requestPinShortcut(ctx, shortcut, null);
    }
}
