package app.bandwidth.tasks;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Sideload-only APK self-updater. Compiled exclusively into the `sideload` product flavor.
 */
final class SelfUpdater {

    private static final AtomicBoolean IS_DOWNLOADING_APK = new AtomicBoolean(false);
    private static final long MAX_APK_BYTES = 100L * 1024L * 1024L; // 100 MB safety cap

    private SelfUpdater() {}

    static boolean isSupported() {
        return BuildConfig.SELF_UPDATE;
    }

    private static boolean isAllowedReleaseUrl(URL url) {
        if (url == null || !"https".equalsIgnoreCase(url.getProtocol())) {
            return false;
        }
        String host = url.getHost();
        if (host == null) return false;
        String lower = host.toLowerCase(Locale.US);
        return "github.com".equals(lower)
            || lower.endsWith(".github.com")
            || lower.endsWith(".githubusercontent.com");
    }

    static void downloadAndInstall(Context activityCtx, String downloadUrl, PluginCall call) {
        if (downloadUrl == null || downloadUrl.isEmpty()) {
            call.reject("Missing APK download URL");
            return;
        }
        final Context appCtx = activityCtx.getApplicationContext();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !appCtx.getPackageManager().canRequestPackageInstalls()) {
            Intent permIntent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + appCtx.getPackageName())
            );
            permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            appCtx.startActivity(permIntent);
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("needsPermission", true);
            call.resolve(res);
            return;
        }

        if (!IS_DOWNLOADING_APK.compareAndSet(false, true)) {
            call.reject("An update download is already in progress");
            return;
        }

        new Thread(() -> {
            HttpURLConnection conn = null;
            try {
                URL url = new URL(downloadUrl);
                if (!isAllowedReleaseUrl(url)) {
                    call.reject("Blocked untrusted update URL");
                    return;
                }

                int redirects = 0;
                while (true) {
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
                        conn = null;
                        if (next == null || next.isEmpty()) {
                            call.reject("Redirect missing Location header");
                            return;
                        }
                        redirects++;
                        if (redirects > 6) {
                            call.reject("Too many redirects while downloading update");
                            return;
                        }
                        url = new URL(url, next);
                        if (!isAllowedReleaseUrl(url)) {
                            call.reject("Blocked redirect to untrusted host");
                            return;
                        }
                    } else {
                        break;
                    }
                }

                if (conn == null || conn.getResponseCode() != HttpURLConnection.HTTP_OK) {
                    int status = conn != null ? conn.getResponseCode() : 0;
                    call.reject("Download failed with status " + status);
                    return;
                }

                File updatesDir = new File(appCtx.getCacheDir(), "updates");
                if (!updatesDir.exists() && !updatesDir.mkdirs()) {
                    call.reject("Could not prepare update cache directory");
                    return;
                }

                File tmpFile = new File(updatesDir, "bandwidth-update.tmp");
                File outFile = new File(updatesDir, "bandwidth-update.apk");
                long totalBytes = 0;

                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(tmpFile)) {
                    byte[] buf = new byte[8192];
                    int len;
                    while ((len = in.read(buf)) != -1) {
                        totalBytes += len;
                        if (totalBytes > MAX_APK_BYTES) {
                            throw new IllegalStateException("APK exceeds maximum allowed size");
                        }
                        out.write(buf, 0, len);
                    }
                    out.flush();
                }

                PackageInfo archiveInfo = appCtx.getPackageManager().getPackageArchiveInfo(
                    tmpFile.getAbsolutePath(),
                    0
                );
                if (archiveInfo == null || !appCtx.getPackageName().equals(archiveInfo.packageName)) {
                    tmpFile.delete();
                    call.reject("Downloaded APK failed package verification");
                    return;
                }

                if (outFile.exists()) {
                    outFile.delete();
                }
                if (!tmpFile.renameTo(outFile)) {
                    call.reject("Could not finalize downloaded APK");
                    return;
                }

                Uri apkUri = FileProvider.getUriForFile(
                    appCtx,
                    appCtx.getPackageName() + ".fileprovider",
                    outFile
                );

                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                appCtx.startActivity(installIntent);

                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                call.reject("Could not download update: " + e.getMessage());
            } finally {
                if (conn != null) conn.disconnect();
                IS_DOWNLOADING_APK.set(false);
            }
        }).start();
    }
}
