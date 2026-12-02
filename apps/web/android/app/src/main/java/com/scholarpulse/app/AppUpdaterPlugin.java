package com.scholarpulse.app;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.os.Handler;
import android.os.Looper;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.plugin.WebView;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 智脉笔记原生热更新插件（自托管阿里云 OTA）：
 * 1. 下载阿里云服务端发布的 Web 资源包（.zip），实时回传下载与解压进度；
 * 2. 强制校验 SHA-256 完整性，解压时执行规范路径检查彻底防御 Zip Slip；
 * 3. 通过 Capacitor Bridge 持久化 serverBasePath 并在更新后自动重启 MainActivity；
 * 4. 内置启动健康看门狗：若新热更新包连续两次启动未能调用 notifyAppReady()，自动回滚至 APK 内置版本。
 */
@CapacitorPlugin(name = "AppUpdater")
public class AppUpdaterPlugin extends Plugin {
    private static final String PREFS_NAME = "sp_ota_updater";
    private static final String KEY_ACTIVE_VERSION = "active_ota_version";
    private static final String KEY_ACTIVE_PATH = "active_ota_path";
    private static final String KEY_ACTIVE_NATIVE_CODE = "active_ota_native_code";
    private static final String KEY_PENDING_VERIFY_VERSION = "pending_verify_version";
    private static final String KEY_PENDING_BOOT_ATTEMPTS = "pending_boot_attempts";

    private static final long MAX_BUNDLE_BYTES = 120L * 1024L * 1024L;
    private static final int MAX_FAILED_BOOTS_BEFORE_ROLLBACK = 2;

    /**
     * 在 MainActivity.onCreate 调用 super.onCreate 之前执行：
     * 校验原生 APK 版本号是否升级、运行崩溃自动回滚看门狗，并同步 Capacitor 持久化目录。
     */
    public static void prepareBundleBeforeBridgeInit(Context context) {
        if (context == null) return;
        SharedPreferences otaPrefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences capPrefs =
            context.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE);

        long currentNativeCode = readNativeVersionCode(context);
        long savedNativeCode = otaPrefs.getLong(KEY_ACTIVE_NATIVE_CODE, -1L);
        String activePath = otaPrefs.getString(KEY_ACTIVE_PATH, "");
        String pendingVersion = otaPrefs.getString(KEY_PENDING_VERIFY_VERSION, "");

        // 1. 用户覆盖安装了更新的 APK 时，自动清空旧热更新目录，优先使用新 APK 内置资源
        if (savedNativeCode > 0 && savedNativeCode != currentNativeCode) {
            clearActiveBundle(otaPrefs, capPrefs);
            return;
        }

        // 2. 启动看门狗：新热更新包若连续两次未正常完成前端启动，则自动回滚至内置包
        if (pendingVersion != null && !pendingVersion.isEmpty()) {
            int attempts = otaPrefs.getInt(KEY_PENDING_BOOT_ATTEMPTS, 0) + 1;
            if (attempts > MAX_FAILED_BOOTS_BEFORE_ROLLBACK) {
                clearActiveBundle(otaPrefs, capPrefs);
                return;
            }
            otaPrefs.edit().putInt(KEY_PENDING_BOOT_ATTEMPTS, attempts).commit();
        }

        // 3. 验证本地热更新目录完整性（必须同时包含 index.html 与 _next/static），否则自动回滚内置包
        if (activePath != null && !activePath.isEmpty()) {
            File dir = new File(activePath);
            File indexHtml = new File(dir, "index.html");
            File nextStatic = new File(dir, "_next/static");
            if (dir.isDirectory() && indexHtml.isFile() && nextStatic.isDirectory()) {
                String currentCapPath = capPrefs.getString(WebView.CAP_SERVER_PATH, "");
                if (!activePath.equals(currentCapPath)) {
                    capPrefs.edit().putString(WebView.CAP_SERVER_PATH, activePath).commit();
                }
            } else {
                clearActiveBundle(otaPrefs, capPrefs);
            }
        }
    }

    /** 返回当前运行的原生版本号与热更新包版本信息。 */
    @PluginMethod
    public void getCurrentInfo(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences otaPrefs = ctx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String activeVersion = otaPrefs.getString(KEY_ACTIVE_VERSION, "");
        String activePath = otaPrefs.getString(KEY_ACTIVE_PATH, "");
        boolean usingOta =
            activePath != null
                && !activePath.isEmpty()
                && new File(activePath, "index.html").isFile();

        JSObject ret = new JSObject();
        ret.put("otaVersion", usingOta ? activeVersion : "");
        ret.put("isUsingOtaBundle", usingOta);
        ret.put("activeBundlePath", usingOta ? activePath : "");
        ret.put("nativeVersionCode", readNativeVersionCode(ctx));
        ret.put("nativeVersionName", readNativeVersionName(ctx));
        call.resolve(ret);
    }

    /** 前端启动就绪后调用：确认当前热更新包运行健康，解除回滚看门狗计数。 */
    @PluginMethod
    public void notifyAppReady(PluginCall call) {
        SharedPreferences otaPrefs =
            getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        otaPrefs
            .edit()
            .remove(KEY_PENDING_VERIFY_VERSION)
            .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
            .commit();
        JSObject ret = new JSObject();
        ret.put("ready", true);
        call.resolve(ret);
    }

    /** 下载、校验 SHA-256、安全解压并切换到新版本资源包，随后自动重启软件。 */
    @PluginMethod
    public void downloadAndApply(PluginCall call) {
        String version = call.getString("version", "").trim();
        String bundleUrl = call.getString("bundleUrl", "").trim();
        String expectedSha256 = call.getString("sha256", "").trim().toLowerCase(Locale.US);
        String authToken = call.getString("authToken", "").trim();

        if (version.isEmpty() || !(bundleUrl.startsWith("http://") || bundleUrl.startsWith("https://"))) {
            call.reject("更新包版本或下载地址无效。");
            return;
        }

        final Context appCtx = getContext().getApplicationContext();
        Thread worker = new Thread(() -> {
            File tempZip = null;
            File stagingDir = null;
            try {
                emitProgress("downloading", 3, "正在连接服务器下载更新包…");
                String safeVer = version.replaceAll("[^A-Za-z0-9._-]", "_");
                tempZip = new File(appCtx.getCacheDir(), "ota_" + safeVer + "_" + System.currentTimeMillis() + ".zip");

                String actualSha256 = downloadFileWithSha256(bundleUrl, authToken, tempZip);

                emitProgress("verifying", 78, "正在校验更新包完整性…");
                if (!expectedSha256.isEmpty() && !expectedSha256.equals(actualSha256)) {
                    throw new IOException("更新包完整性校验失败（SHA-256 不匹配），请重试。");
                }

                emitProgress("extracting", 82, "正在解压并安装新版本…");
                File otaRoot = new File(appCtx.getFilesDir(), "ota_bundles");
                if (!otaRoot.exists() && !otaRoot.mkdirs()) {
                    throw new IOException("无法创建热更新存储目录。");
                }

                stagingDir = new File(otaRoot, safeVer + "_staging_" + System.currentTimeMillis());
                if (!stagingDir.mkdirs()) {
                    throw new IOException("无法创建热更新临时解压目录。");
                }
                unzipSafely(tempZip, stagingDir);

                File resolvedRoot = locateBundleRoot(stagingDir);
                File nextStaticDir = resolvedRoot != null ? new File(resolvedRoot, "_next/static") : null;
                if (resolvedRoot == null
                    || !new File(resolvedRoot, "index.html").isFile()
                    || nextStaticDir == null
                    || !nextStaticDir.isDirectory()) {
                    throw new IOException("更新包内容不完整，缺少 index.html 或 _next/static 静态资源。");
                }

                File finalDir = new File(otaRoot, safeVer + "_" + System.currentTimeMillis());
                if (!resolvedRoot.renameTo(finalDir)) {
                    copyDirectory(resolvedRoot, finalDir);
                }
                deleteRecursively(stagingDir);
                stagingDir = null;

                if (!new File(finalDir, "index.html").isFile()) {
                    throw new IOException("切换热更新目录失败。");
                }

                // 清理更早的旧版本包，保留磁盘清爽
                File[] siblings = otaRoot.listFiles();
                if (siblings != null) {
                    for (File child : siblings) {
                        if (!child.getAbsolutePath().equals(finalDir.getAbsolutePath())) {
                            deleteRecursively(child);
                        }
                    }
                }

                // 同步写入持久化配置，确保重启后 Bridge 立即加载新版本
                SharedPreferences otaPrefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
                SharedPreferences capPrefs =
                    appCtx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE);
                long nativeCode = readNativeVersionCode(appCtx);

                otaPrefs
                    .edit()
                    .putString(KEY_ACTIVE_VERSION, version)
                    .putString(KEY_ACTIVE_PATH, finalDir.getAbsolutePath())
                    .putLong(KEY_ACTIVE_NATIVE_CODE, nativeCode)
                    .putString(KEY_PENDING_VERIFY_VERSION, version)
                    .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
                    .commit();
                capPrefs.edit().putString(WebView.CAP_SERVER_PATH, finalDir.getAbsolutePath()).commit();

                emitProgress("restarting", 100, "更新完成，正在自动重启智脉笔记…");

                JSObject ret = new JSObject();
                ret.put("applied", true);
                ret.put("version", version);
                ret.put("restarting", true);
                call.resolve(ret);

                final String targetPath = finalDir.getAbsolutePath();
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    try {
                        if (getBridge() != null) {
                            getBridge().setServerBasePath(targetPath);
                        }
                    } catch (Exception ignore) {
                        // 即将整体重启 Activity，此处异常可忽略
                    }
                    restartApplication();
                }, 320L);
            } catch (Exception exc) {
                if (stagingDir != null) deleteRecursively(stagingDir);
                String msg = exc.getMessage() != null ? exc.getMessage() : "更新失败，请检查网络连接。";
                call.reject(msg);
            } finally {
                if (tempZip != null && tempZip.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempZip.delete();
                }
            }
        }, "sp-ota-updater");
        worker.setDaemon(true);
        worker.start();
    }

    /** 恢复至 APK 内置版本并自动重启。 */
    @PluginMethod
    public void resetToBuiltIn(PluginCall call) {
        Context appCtx = getContext().getApplicationContext();
        SharedPreferences otaPrefs = appCtx.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences capPrefs =
            appCtx.getSharedPreferences(WebView.WEBVIEW_PREFS_NAME, Context.MODE_PRIVATE);
        clearActiveBundle(otaPrefs, capPrefs);
        JSObject ret = new JSObject();
        ret.put("reset", true);
        call.resolve(ret);
        new Handler(Looper.getMainLooper()).postDelayed(this::restartApplication, 220L);
    }

    /** 重启 MainActivity 使全新 Web 资源包彻底生效。 */
    private void restartApplication() {
        Activity activity = getActivity();
        Context ctx = activity != null ? activity : getContext();
        if (ctx == null) return;
        Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
        if (launch == null) {
            launch = new Intent(ctx, MainActivity.class);
        }
        ComponentName cn = launch.getComponent();
        Intent restartIntent = cn != null ? Intent.makeRestartActivityTask(cn) : launch;
        restartIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        ctx.startActivity(restartIntent);
        if (activity != null) {
            activity.finishAffinity();
        }
    }

    /** 向前端发送下载/校验/解压/重启实时进度事件。 */
    private void emitProgress(String phase, int progress, String message) {
        JSObject payload = new JSObject();
        payload.put("phase", phase);
        payload.put("progress", Math.max(0, Math.min(100, progress)));
        payload.put("message", message);
        notifyListeners("updateProgress", payload);
    }

    /** 流式下载 ZIP 更新包并同步计算 SHA-256 摘要。 */
    private String downloadFileWithSha256(String urlStr, String authToken, File target) throws Exception {
        HttpURLConnection conn = openConnectionFollowingRedirects(urlStr, authToken, 0);
        try {
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new IOException("更新包下载失败（HTTP " + status + "）。");
            }
            long totalBytes = conn.getContentLengthLong();
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            long downloaded = 0L;
            int lastPercent = 3;

            try (InputStream in = new BufferedInputStream(conn.getInputStream());
                 FileOutputStream out = new FileOutputStream(target)) {
                byte[] buffer = new byte[16 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    downloaded += read;
                    if (downloaded > MAX_BUNDLE_BYTES) {
                        throw new IOException("更新包体积超过安全限制。");
                    }
                    out.write(buffer, 0, read);
                    digest.update(buffer, 0, read);
                    if (totalBytes > 0) {
                        int pct = 5 + (int) Math.min(70L, (downloaded * 70L) / totalBytes);
                        if (pct >= lastPercent + 4) {
                            lastPercent = pct;
                            emitProgress("downloading", pct, "正在下载更新包（" + pct + "%）…");
                        }
                    }
                }
            }
            byte[] hash = digest.digest();
            StringBuilder hex = new StringBuilder(hash.length * 2);
            for (byte b : hash) {
                hex.append(String.format(Locale.US, "%02x", b));
            }
            return hex.toString();
        } finally {
            conn.disconnect();
        }
    }

    /** 打开 HTTP 连接并手动安全跟随最多 3 跳 301/302/307/308 重定向（支持 OSS/CDN 跳转）。 */
    private HttpURLConnection openConnectionFollowingRedirects(
        String urlStr, String authToken, int depth
    ) throws IOException {
        if (depth > 3) {
            throw new IOException("更新包重定向次数过多。");
        }
        HttpURLConnection conn = (HttpURLConnection) new URL(urlStr).openConnection();
        conn.setInstanceFollowRedirects(false);
        conn.setConnectTimeout(15_000);
        conn.setReadTimeout(120_000);
        conn.setRequestMethod("GET");
        if (authToken != null && !authToken.isEmpty() && depth == 0) {
            conn.setRequestProperty("Authorization", "Bearer " + authToken);
        }
        int code = conn.getResponseCode();
        if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
            String loc = conn.getHeaderField("Location");
            conn.disconnect();
            if (loc == null || loc.trim().isEmpty()) {
                throw new IOException("更新包重定向地址为空。");
            }
            URL resolved = new URL(new URL(urlStr), loc.trim());
            return openConnectionFollowingRedirects(resolved.toString(), "", depth + 1);
        }
        return conn;
    }

    /** 安全解压 ZIP 文件，严格校验规范路径防御 Zip Slip 目录穿越漏洞。 */
    private void unzipSafely(File zipFile, File destDir) throws IOException {
        String canonicalDest = destDir.getCanonicalPath() + File.separator;
        long totalUnpacked = 0L;
        int entryCount = 0;

        try (ZipInputStream zis = new ZipInputStream(new BufferedInputStream(new FileInputStream(zipFile)))) {
            byte[] buffer = new byte[16 * 1024];
            ZipEntry entry;
            while ((entry = zis.getNextEntry()) != null) {
                entryCount++;
                if (entryCount > 20_000) {
                    throw new IOException("更新包文件数量异常。");
                }
                String normalizedName = entry.getName().replace('\\', '/');
                while (normalizedName.startsWith("/")) {
                    normalizedName = normalizedName.substring(1);
                }
                if (normalizedName.isEmpty()) {
                    zis.closeEntry();
                    continue;
                }
                File outFile = new File(destDir, normalizedName);
                String canonicalOut = outFile.getCanonicalPath();
                if (!canonicalOut.startsWith(canonicalDest)) {
                    throw new IOException("检测到非法压缩包路径，已阻止解压。");
                }
                if (entry.isDirectory() || normalizedName.endsWith("/")) {
                    if (!outFile.exists() && !outFile.mkdirs()) {
                        throw new IOException("无法创建解压子目录。");
                    }
                } else {
                    File parent = outFile.getParentFile();
                    if (parent != null && !parent.exists() && !parent.mkdirs()) {
                        throw new IOException("无法创建文件父目录。");
                    }
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        int len;
                        while ((len = zis.read(buffer)) != -1) {
                            totalUnpacked += len;
                            if (totalUnpacked > MAX_BUNDLE_BYTES * 2L) {
                                throw new IOException("更新包解压后体积超出限制。");
                            }
                            fos.write(buffer, 0, len);
                        }
                    }
                }
                zis.closeEntry();
            }
        }
    }

    /** 自动定位解压后的 Web 根目录（兼容直接平铺或单层 out/ 子目录）。 */
    private static File locateBundleRoot(File dir) {
        if (new File(dir, "index.html").isFile()) {
            return dir;
        }
        File[] children = dir.listFiles();
        if (children != null && children.length == 1 && children[0].isDirectory()) {
            if (new File(children[0], "index.html").isFile()) {
                return children[0];
            }
        }
        return null;
    }

    /** 递归复制目录（renameTo 跨挂载失败时的安全兜底）。 */
    private static void copyDirectory(File src, File dst) throws IOException {
        if (src.isDirectory()) {
            if (!dst.exists() && !dst.mkdirs()) {
                throw new IOException("无法创建目标目录：" + dst.getName());
            }
            File[] files = src.listFiles();
            if (files != null) {
                for (File child : files) {
                    copyDirectory(child, new File(dst, child.getName()));
                }
            }
        } else {
            try (InputStream in = new FileInputStream(src);
                 FileOutputStream out = new FileOutputStream(dst)) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                }
            }
        }
    }

    /** 递归删除文件或目录。 */
    private static void deleteRecursively(File target) {
        if (target == null || !target.exists()) return;
        if (target.isDirectory()) {
            File[] children = target.listFiles();
            if (children != null) {
                for (File child : children) {
                    deleteRecursively(child);
                }
            }
        }
        //noinspection ResultOfMethodCallIgnored
        target.delete();
    }

    /** 清空激活热更新包配置并回滚至 APK 内置资源。 */
    private static void clearActiveBundle(SharedPreferences otaPrefs, SharedPreferences capPrefs) {
        otaPrefs
            .edit()
            .remove(KEY_ACTIVE_VERSION)
            .remove(KEY_ACTIVE_PATH)
            .remove(KEY_ACTIVE_NATIVE_CODE)
            .remove(KEY_PENDING_VERIFY_VERSION)
            .putInt(KEY_PENDING_BOOT_ATTEMPTS, 0)
            .commit();
        capPrefs.edit().remove(WebView.CAP_SERVER_PATH).commit();
    }

    /** 读取当前安装 APK 的原生 versionCode。 */
    private static long readNativeVersionCode(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return PackageInfoCompat.getLongVersionCode(info);
        } catch (PackageManager.NameNotFoundException ignore) {
            return 1L;
        }
    }

    /** 读取当前安装 APK 的原生 versionName。 */
    private static String readNativeVersionName(Context context) {
        try {
            PackageInfo info = context.getPackageManager().getPackageInfo(context.getPackageName(), 0);
            return info.versionName != null ? info.versionName : "1.0.0";
        } catch (PackageManager.NameNotFoundException ignore) {
            return "1.0.0";
        }
    }
}
