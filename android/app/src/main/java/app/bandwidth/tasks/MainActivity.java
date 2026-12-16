package app.bandwidth.tasks;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.Uri;
import android.os.Bundle;
import android.util.Base64;
import android.view.View;
import android.view.Window;

import androidx.core.content.IntentCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;

public class MainActivity extends BridgeActivity {

    public static final String EXTRA_QUICK_ACTION = "quick_action";
    public static final String EXTRA_VOICE_WAKEUP = "voice_wakeup";
    private static final AtomicReference<String> PENDING_QUICK_ACTION = new AtomicReference<>(null);
    private static final AtomicReference<JSObject> PENDING_SHARE_PAYLOAD = new AtomicReference<>(null);
    private static final AtomicReference<JSObject> PENDING_VOICE_PAYLOAD = new AtomicReference<>(null);
    private static final ExecutorService SHARE_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final int MAX_SHARED_IMAGES = 4;
    private static final int MAX_IMAGE_BYTES = 12 * 1024 * 1024; // 12 MB safety cap per shared image
    private static final int MAX_IMAGE_DIMENSION = 960;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BandwidthBridgePlugin.class);
        super.onCreate(savedInstanceState);

        setupEdgeToEdgeInsets();

        SharedPreferences prefs = getSharedPreferences(
            BandwidthWidgetProvider.PREFS_NAME,
            Context.MODE_PRIVATE
        );
        boolean darkMode = prefs.getBoolean(BandwidthWidgetProvider.KEY_DARK_MODE, false);
        applySystemBarAppearance(this, darkMode);

        handleIncomingIntent(getIntent(), false);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent, true);
    }

    private void setupEdgeToEdgeInsets() {
        Window window = getWindow();
        if (window != null) {
            WindowCompat.setDecorFitsSystemWindows(window, false);
        }
        View content = findViewById(android.R.id.content);
        if (content != null) {
            ViewCompat.setOnApplyWindowInsetsListener(content, (v, windowInsets) -> {
                Insets insets = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                        | WindowInsetsCompat.Type.displayCutout()
                );
                v.setPadding(insets.left, insets.top, insets.right, insets.bottom);
                return WindowInsetsCompat.CONSUMED;
            });
            ViewCompat.requestApplyInsets(content);
        }
    }

    public static void applySystemBarAppearance(Activity activity, boolean darkMode) {
        if (activity == null) return;
        activity.runOnUiThread(() -> {
            Window window = activity.getWindow();
            if (window == null) return;
            int barBg = darkMode ? 0xFF121316 : 0xFFF2F5FA;
            View content = activity.findViewById(android.R.id.content);
            if (content != null) {
                content.setBackgroundColor(barBg);
            }
            window.setStatusBarColor(barBg);
            window.setNavigationBarColor(barBg);
            WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(
                window,
                window.getDecorView()
            );
            if (controller != null) {
                controller.setAppearanceLightStatusBars(!darkMode);
                controller.setAppearanceLightNavigationBars(!darkMode);
            }
        });
    }

    private void handleIncomingIntent(Intent intent, boolean notifyNow) {
        if (intent == null) return;

        // 1. Quick-Add notification or widget shortcut action
        String quickAction = intent.getStringExtra(EXTRA_QUICK_ACTION);
        if (quickAction != null && !quickAction.isEmpty()) {
            intent.removeExtra(EXTRA_QUICK_ACTION);
            if (!notifyNow || !BandwidthBridgePlugin.dispatchQuickAction(quickAction)) {
                PENDING_QUICK_ACTION.set(quickAction);
            }
            return;
        }

        // 1b. Bandwidth Voice Capture in-process staged transcript handoff
        // Payload is staged in-process by VoiceCaptureActivity so external apps cannot spoof tasks via exported Intent extras.
        if (intent.getBooleanExtra(EXTRA_VOICE_WAKEUP, false)) {
            intent.removeExtra(EXTRA_VOICE_WAKEUP);
            JSObject stagedVoice = PENDING_VOICE_PAYLOAD.get();
            if (stagedVoice != null && notifyNow) {
                if (BandwidthBridgePlugin.dispatchVoicePayload(stagedVoice)) {
                    PENDING_VOICE_PAYLOAD.compareAndSet(stagedVoice, null);
                }
            }
            return;
        }

        // 2. Standard Android Share / Send-to intent (text, URLs, or images)
        String intentAction = intent.getAction();
        String mimeType = intent.getType();
        if (mimeType == null) return;

        boolean isSingleSend = Intent.ACTION_SEND.equals(intentAction);
        boolean isMultiSend = Intent.ACTION_SEND_MULTIPLE.equals(intentAction);
        if (!isSingleSend && !isMultiSend) return;

        String rawSubject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        if (rawSubject == null || rawSubject.trim().isEmpty()) {
            rawSubject = intent.getStringExtra(Intent.EXTRA_TITLE);
        }
        String rawText = intent.getStringExtra(Intent.EXTRA_TEXT);

        final List<Uri> imageUris = new ArrayList<>();
        if (mimeType.startsWith("image/")) {
            if (isSingleSend) {
                Uri streamUri = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri.class);
                if (streamUri != null) {
                    imageUris.add(streamUri);
                }
            } else {
                ArrayList<Uri> multiUris = IntentCompat.getParcelableArrayListExtra(
                    intent,
                    Intent.EXTRA_STREAM,
                    Uri.class
                );
                if (multiUris != null) {
                    for (int i = 0; i < multiUris.size() && imageUris.size() < MAX_SHARED_IMAGES; i++) {
                        Uri u = multiUris.get(i);
                        if (u != null) imageUris.add(u);
                    }
                }
            }
        }

        // Clear share extras so orientation change / recents resume does not re-fire
        intent.setAction(Intent.ACTION_MAIN);
        intent.removeExtra(Intent.EXTRA_SUBJECT);
        intent.removeExtra(Intent.EXTRA_TITLE);
        intent.removeExtra(Intent.EXTRA_TEXT);
        intent.removeExtra(Intent.EXTRA_STREAM);

        final String subjectFinal = rawSubject != null ? rawSubject.trim() : "";
        final String textFinal = rawText != null ? rawText.trim() : "";
        final Context appCtx = getApplicationContext();

        if (imageUris.isEmpty()) {
            if (subjectFinal.isEmpty() && textFinal.isEmpty()) return;
            JSObject payload = new JSObject();
            payload.put("title", subjectFinal);
            payload.put("text", textFinal);
            payload.put("images", new JSArray());
            deliverSharePayload(payload);
            return;
        }

        SHARE_EXECUTOR.execute(() -> {
            JSArray imagesArray = new JSArray();
            for (Uri uri : imageUris) {
                String dataUrl = readAndCompressSharedImage(appCtx, uri);
                if (dataUrl != null) {
                    imagesArray.put(dataUrl);
                }
            }
            if (subjectFinal.isEmpty() && textFinal.isEmpty() && imagesArray.length() == 0) {
                return;
            }
            JSObject payload = new JSObject();
            payload.put("title", subjectFinal);
            payload.put("text", textFinal);
            payload.put("images", imagesArray);
            runOnUiThread(() -> deliverSharePayload(payload));
        });
    }

    private static void deliverSharePayload(JSObject payload) {
        if (!BandwidthBridgePlugin.dispatchSharePayload(payload)) {
            PENDING_SHARE_PAYLOAD.set(payload);
        }
    }

    private static String readAndCompressSharedImage(Context ctx, Uri uri) {
        try (InputStream in = ctx.getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[16 * 1024];
            int total = 0;
            int read;
            while ((read = in.read(chunk)) != -1) {
                total += read;
                if (total > MAX_IMAGE_BYTES) {
                    return null;
                }
                buffer.write(chunk, 0, read);
            }
            byte[] rawBytes = buffer.toByteArray();

            BitmapFactory.Options boundsOpts = new BitmapFactory.Options();
            boundsOpts.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, boundsOpts);
            if (boundsOpts.outWidth <= 0 || boundsOpts.outHeight <= 0) {
                return null;
            }

            int sampleSize = 1;
            int maxSide = Math.max(boundsOpts.outWidth, boundsOpts.outHeight);
            while (maxSide / sampleSize > MAX_IMAGE_DIMENSION * 2) {
                sampleSize *= 2;
            }

            BitmapFactory.Options decodeOpts = new BitmapFactory.Options();
            decodeOpts.inSampleSize = sampleSize;
            Bitmap decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length, decodeOpts);
            if (decoded == null) return null;

            Bitmap scaled = decoded;
            int w = decoded.getWidth();
            int h = decoded.getHeight();
            if (Math.max(w, h) > MAX_IMAGE_DIMENSION) {
                float ratio = (float) MAX_IMAGE_DIMENSION / (float) Math.max(w, h);
                int nw = Math.max(1, Math.round(w * ratio));
                int nh = Math.max(1, Math.round(h * ratio));
                scaled = Bitmap.createScaledBitmap(decoded, nw, nh, true);
                if (scaled != decoded) {
                    decoded.recycle();
                }
            }

            ByteArrayOutputStream jpegOut = new ByteArrayOutputStream();
            scaled.compress(Bitmap.CompressFormat.JPEG, 74, jpegOut);
            scaled.recycle();

            String base64 = Base64.encodeToString(jpegOut.toByteArray(), Base64.NO_WRAP);
            return "data:image/jpeg;base64," + base64;
        } catch (Exception e) {
            return null;
        }
    }

    public static String consumePendingQuickAction() {
        return PENDING_QUICK_ACTION.getAndSet(null);
    }

    public static JSObject consumePendingSharePayload() {
        return PENDING_SHARE_PAYLOAD.getAndSet(null);
    }

    static void stageVoicePayload(String transcript, boolean launchedExternally, String saveMode) {
        if (transcript == null || transcript.trim().isEmpty()) return;
        JSObject voicePayload = new JSObject();
        voicePayload.put("transcript", transcript.trim());
        voicePayload.put("launchedExternally", launchedExternally);
        voicePayload.put("saveMode", VoiceCaptureActivity.normalizeVoiceSaveMode(saveMode));
        PENDING_VOICE_PAYLOAD.set(voicePayload);
    }

    public static JSObject consumePendingVoicePayload() {
        return PENDING_VOICE_PAYLOAD.getAndSet(null);
    }
}
