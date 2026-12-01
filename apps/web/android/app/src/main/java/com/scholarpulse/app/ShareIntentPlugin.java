package com.scholarpulse.app;

import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.util.Log;
import android.webkit.MimeTypeMap;
import androidx.annotation.Nullable;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Capacitor 插件：接收 Android 系统级分享（ACTION_SEND / ACTION_SEND_MULTIPLE）。
 * 支持从微信、QQ、系统浏览器、文件管理器把 PPT / PPTX / PDF / 图片 / 音频 / 文本分享直接导入课件仓库或当前课堂。
 */
@CapacitorPlugin(name = "ShareIntent")
public class ShareIntentPlugin extends Plugin {
    private static final String TAG = "SPShareIntentPlugin";
    private static final long MAX_SINGLE_FILE_BYTES = 100L * 1024L * 1024L; // 100 MB
    private static final long MAX_BASE64_BYTES = 25L * 1024L * 1024L; // 25 MB fallback cap
    private static final int MAX_FILES_PER_BATCH = 20;

    private static final ExecutorService COPY_EXECUTOR = Executors.newSingleThreadExecutor();
    private static final Object PENDING_LOCK = new Object();
    private static volatile ShareIntentPlugin activeInstance;
    private static volatile JSONObject pendingBatch;
    private static volatile Future<?> inflightTask;

    /** 加载load。 */
    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    /** 处理生命周期/回调：销毁清理。 */
    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    /** 处理incoming系统意图。 */
    public static void handleIncomingIntent(Context context, @Nullable Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return;
        }

        final Context appContext = context.getApplicationContext();
        final String intentMime = intent.getType() != null ? intent.getType() : "";
        final String sharedText = intent.getStringExtra(Intent.EXTRA_TEXT);
        final String sharedSubject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
        final List<Uri> uris = extractSharedUris(intent, action);

        if (uris.isEmpty() && (sharedText == null || sharedText.trim().isEmpty())) {
            return;
        }

        // 在调用线程尽早打开或消费 URI，确保临时读权限在复制期间有效
        final Future<?> task = COPY_EXECUTOR.submit(() -> {
            JSONObject batch = buildBatchFromShare(appContext, uris, intentMime, sharedText, sharedSubject);
            if (batch == null) return;
            synchronized (PENDING_LOCK) {
                pendingBatch = batch;
            }
            ShareIntentPlugin plugin = activeInstance;
            if (plugin != null) {
                plugin.notifyListeners("shareReceived", toJSObject(batch));
            }
        });
        synchronized (PENDING_LOCK) {
            inflightTask = task;
        }
    }

    /** 获取待处理系统分享内容。 */
    @PluginMethod
    public void getPendingShare(PluginCall call) {
        COPY_EXECUTOR.submit(() -> {
            Future<?> pending = inflightTask;
            if (pending != null && !pending.isDone()) {
                try {
                    pending.get(15, TimeUnit.SECONDS);
                } catch (Exception ignore) {
                    // proceed with whatever is available
                }
            }
            JSONObject snapshot;
            synchronized (PENDING_LOCK) {
                snapshot = pendingBatch;
            }
            if (snapshot == null) {
                JSObject empty = new JSObject();
                empty.put("batchId", JSONObject.NULL);
                empty.put("items", new JSArray());
                call.resolve(empty);
                return;
            }
            call.resolve(toJSObject(snapshot));
        });
    }

    /** 清空待处理系统分享内容。 */
    @PluginMethod
    public void clearPendingShare(PluginCall call) {
        String targetBatchId = call.getString("batchId", "");
        JSONObject toDelete = null;
        synchronized (PENDING_LOCK) {
            if (pendingBatch != null) {
                String currentId = pendingBatch.optString("batchId", "");
                if (targetBatchId.isEmpty() || targetBatchId.equals(currentId)) {
                    toDelete = pendingBatch;
                    pendingBatch = null;
                }
            }
        }
        if (toDelete != null) {
            cleanupBatchFiles(getContext(), toDelete);
        }
        call.resolve(new JSObject().put("cleared", true));
    }

    /** 读取shared文件base64。 */
    @PluginMethod
    public void readSharedFileBase64(PluginCall call) {
        String filePath = call.getString("filePath", "");
        if (filePath == null || filePath.trim().isEmpty()) {
            call.reject("缺少 filePath 参数");
            return;
        }
        COPY_EXECUTOR.submit(() -> {
            try {
                File target = new File(filePath).getCanonicalFile();
                File shareDir = new File(getContext().getCacheDir(), "shared_imports").getCanonicalFile();
                if (!target.getPath().startsWith(shareDir.getPath() + File.separator) || !target.exists()) {
                    call.reject("分享缓存文件不存在或已清理");
                    return;
                }
                if (target.length() > MAX_BASE64_BYTES) {
                    call.reject("文件超过 Base64 回退读取限制");
                    return;
                }
                try (FileInputStream fis = new FileInputStream(target);
                     ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
                    byte[] buf = new byte[16384];
                    int read;
                    while ((read = fis.read(buf)) != -1) {
                        bos.write(buf, 0, read);
                    }
                    String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                    JSObject out = new JSObject();
                    out.put("base64", b64);
                    out.put("sizeBytes", target.length());
                    call.resolve(out);
                }
            } catch (IOException ex) {
                call.reject("读取分享文件失败：" + ex.getMessage());
            }
        });
    }

    @SuppressWarnings("deprecation")
    private static List<Uri> extractSharedUris(Intent intent, String action) {
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(action)) {
            Uri single = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (single != null) {
                uris.add(single);
            }
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> multiple = Build.VERSION.SDK_INT >= 33
                ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri.class)
                : intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (multiple != null) {
                for (Uri u : multiple) {
                    if (u != null) {
                        uris.add(u);
                        if (uris.size() >= MAX_FILES_PER_BATCH) break;
                    }
                }
            }
        }
        return uris;
    }

    /** 将系统分享传入的多个 URI 或纯文本汇总构建为待前端消费的导入批次 JSON。 */
    @Nullable
    private static JSONObject buildBatchFromShare(
        Context context,
        List<Uri> uris,
        String intentMime,
        @Nullable String sharedText,
        @Nullable String sharedSubject
    ) {
        File shareDir = new File(context.getCacheDir(), "shared_imports");
        if (!shareDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            shareDir.mkdirs();
        }

        String batchId = UUID.randomUUID().toString();
        JSONArray items = new JSONArray();
        ContentResolver resolver = context.getContentResolver();

        for (int idx = 0; idx < uris.size(); idx++) {
            Uri uri = uris.get(idx);
            try {
                JSONObject copied = copySharedUri(resolver, shareDir, batchId, idx, uri, intentMime);
                if (copied != null) {
                    items.put(copied);
                }
            } catch (Exception ex) {
                Log.w(TAG, "Failed to copy shared URI: " + uri, ex);
            }
        }

        if (items.length() == 0 && sharedText != null && !sharedText.trim().isEmpty()) {
            JSONObject textItem = new JSONObject();
            try {
                textItem.put("id", batchId + "-text");
                textItem.put("kind", "text");
                textItem.put("fileName", sharedSubject != null && !sharedSubject.trim().isEmpty() ? sharedSubject.trim() : "分享文本内容");
                textItem.put("mimeType", "text/plain");
                textItem.put("sizeBytes", sharedText.getBytes().length);
                textItem.put("text", sharedText.trim());
                items.put(textItem);
            } catch (JSONException ignore) {
                // unreachable
            }
        }

        if (items.length() == 0) {
            return null;
        }

        JSONObject batch = new JSONObject();
        try {
            batch.put("batchId", batchId);
            batch.put("receivedAtMs", System.currentTimeMillis());
            batch.put("subject", sharedSubject != null ? sharedSubject.trim() : "");
            batch.put("items", items);
        } catch (JSONException ignore) {
            return null;
        }
        return batch;
    }

    /** 将外部 Content URI 指向的分享文件安全复制到应用缓存目录并返回元信息 JSON。 */
    @Nullable
    private static JSONObject copySharedUri(
        ContentResolver resolver,
        File shareDir,
        String batchId,
        int index,
        Uri uri,
        String fallbackMime
    ) throws IOException {
        String displayName = queryDisplayName(resolver, uri);
        String resolvedMime = resolver.getType(uri);
        if (resolvedMime == null || resolvedMime.trim().isEmpty() || "application/octet-stream".equalsIgnoreCase(resolvedMime)) {
            if (fallbackMime != null && !fallbackMime.trim().isEmpty() && !"*/*".equals(fallbackMime)) {
                resolvedMime = fallbackMime;
            }
        }

        displayName = ensureFileNameAndExtension(displayName, resolvedMime, index);
        resolvedMime = refineMimeByFileName(displayName, resolvedMime);
        String kind = classifyKind(displayName, resolvedMime);

        String safeFileName = displayName.replaceAll("[\\\\/:*?\"<>|\\s]+", "_");
        if (safeFileName.length() > 96) {
            int dot = safeFileName.lastIndexOf('.');
            String ext = dot > 0 ? safeFileName.substring(dot) : "";
            safeFileName = safeFileName.substring(0, Math.min(80, safeFileName.length())) + ext;
        }
        File outFile = new File(shareDir, batchId.substring(0, 8) + "_" + index + "_" + safeFileName);

        long totalBytes = 0L;
        try (InputStream in = resolver.openInputStream(uri)) {
            if (in == null) return null;
            try (FileOutputStream out = new FileOutputStream(outFile)) {
                byte[] buffer = new byte[16384];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    totalBytes += read;
                    if (totalBytes > MAX_SINGLE_FILE_BYTES) {
                        out.close();
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                        throw new IOException("分享文件超过 100MB 限制");
                    }
                    out.write(buffer, 0, read);
                }
            }
        }

        JSONObject item = new JSONObject();
        try {
            item.put("id", batchId + "-" + index);
            item.put("filePath", outFile.getAbsolutePath());
            item.put("fileName", displayName);
            item.put("mimeType", resolvedMime);
            item.put("sizeBytes", totalBytes);
            item.put("kind", kind);
        } catch (JSONException ignore) {
            return null;
        }
        return item;
    }

    /** 处理querydisplayname。 */
    private static String queryDisplayName(ContentResolver resolver, Uri uri) {
        if (ContentResolver.SCHEME_CONTENT.equalsIgnoreCase(uri.getScheme())) {
            try (Cursor cursor = resolver.query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
                if (cursor != null && cursor.moveToFirst()) {
                    int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                    if (idx >= 0) {
                        String name = cursor.getString(idx);
                        if (name != null && !name.trim().isEmpty()) {
                            return name.trim();
                        }
                    }
                }
            } catch (Exception ignore) {
                // fallback to path segment
            }
        }
        String last = uri.getLastPathSegment();
        if (last != null && !last.trim().isEmpty()) {
            int slash = last.lastIndexOf('/');
            return slash >= 0 ? last.substring(slash + 1) : last;
        }
        return "";
    }

    /** 确保初始化文件nameandextension。 */
    private static String ensureFileNameAndExtension(String rawName, @Nullable String mime, int index) {
        String name = rawName == null ? "" : rawName.trim();
        if (name.isEmpty()) {
            name = "shared_file_" + (index + 1);
        }
        if (name.contains(".")) {
            return name;
        }
        String ext = null;
        if (mime != null) {
            String low = mime.toLowerCase(Locale.US);
            if (low.contains("pdf")) ext = "pdf";
            else if (low.contains("presentationml")) ext = "pptx";
            else if (low.contains("ms-powerpoint")) ext = "ppt";
            else if (low.equals("image/jpeg") || low.equals("image/jpg")) ext = "jpg";
            else if (low.equals("image/png")) ext = "png";
            else if (low.equals("image/webp")) ext = "webp";
            else if (low.startsWith("image/")) ext = "jpg";
            else if (low.equals("audio/wav") || low.equals("audio/x-wav")) ext = "wav";
            else if (low.equals("audio/mpeg")) ext = "mp3";
            else if (low.contains("mp4") || low.contains("m4a")) ext = "m4a";
            else ext = MimeTypeMap.getSingleton().getExtensionFromMimeType(low);
        }
        return ext != null && !ext.isEmpty() ? name + "." + ext : name;
    }

    /** 处理refineMIME类型by文件name。 */
    private static String refineMimeByFileName(String fileName, @Nullable String currentMime) {
        String low = fileName.toLowerCase(Locale.US);
        if (low.endsWith(".pdf")) return "application/pdf";
        if (low.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
        if (low.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
        if (low.endsWith(".png")) return "image/png";
        if (low.endsWith(".jpg") || low.endsWith(".jpeg")) return "image/jpeg";
        if (low.endsWith(".webp")) return "image/webp";
        if (low.endsWith(".wav")) return "audio/wav";
        if (low.endsWith(".mp3")) return "audio/mpeg";
        if (low.endsWith(".m4a")) return "audio/mp4";
        if (low.endsWith(".aac")) return "audio/aac";
        if (low.endsWith(".ogg")) return "audio/ogg";
        if (low.endsWith(".flac")) return "audio/flac";
        return currentMime != null && !currentMime.trim().isEmpty() ? currentMime : "application/octet-stream";
    }

    /** 处理classifykind。 */
    private static String classifyKind(String fileName, String mime) {
        String lowName = fileName.toLowerCase(Locale.US);
        String lowMime = mime.toLowerCase(Locale.US);
        if (lowName.endsWith(".pptx") || lowName.endsWith(".ppt") || lowMime.contains("powerpoint") || lowMime.contains("presentation")) {
            return "ppt";
        }
        if (lowName.endsWith(".pdf") || lowMime.contains("pdf")) {
            return "pdf";
        }
        if (lowMime.startsWith("image/") || lowName.endsWith(".png") || lowName.endsWith(".jpg") || lowName.endsWith(".jpeg") || lowName.endsWith(".webp")) {
            return "image";
        }
        if (lowMime.startsWith("audio/") || lowName.endsWith(".wav") || lowName.endsWith(".mp3") || lowName.endsWith(".m4a") || lowName.endsWith(".aac") || lowName.endsWith(".ogg") || lowName.endsWith(".flac")) {
            return "audio";
        }
        if (lowMime.startsWith("text/")) {
            return "text";
        }
        return "other";
    }

    /** 处理cleanupbatchfiles。 */
    private static void cleanupBatchFiles(Context context, JSONObject batch) {
        JSONArray items = batch.optJSONArray("items");
        if (items == null) return;
        try {
            File shareDir = new File(context.getCacheDir(), "shared_imports").getCanonicalFile();
            for (int i = 0; i < items.length(); i++) {
                JSONObject item = items.optJSONObject(i);
                if (item == null) continue;
                String path = item.optString("filePath", "");
                if (path.isEmpty()) continue;
                File f = new File(path).getCanonicalFile();
                if (f.getPath().startsWith(shareDir.getPath() + File.separator) && f.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
            }
        } catch (IOException ignore) {
            // best effort
        }
    }

    /** 处理tojsobject。 */
    private static JSObject toJSObject(JSONObject src) {
        try {
            return JSObject.fromJSONObject(src);
        } catch (JSONException ignore) {
            return new JSObject();
        }
    }
}
