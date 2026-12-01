package com.scholarpulse.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.widget.Toast;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 原生 Android 后台保活录音前台服务（FOREGROUND_SERVICE_MICROPHONE）。
 * - 使用 16kHz / 16bit / 单声道 AudioRecord 直接分段写入标准 WAV（每 120 秒自动切段，防长课丢片/OOM）。
 * - 持有 PARTIAL_WAKE_LOCK，息屏、切换微信/浏览器、打开系统相机拍板书均不中断录音。
 * - 通知栏常驻计时器（setUsesChronometer）+ 快捷「记疑问」按钮 + 「停止录音」按钮。
 * - 待上传分段与通知栏疑问持久化至 SharedPreferences，即便 WebView 被系统回收也可在重开后自动恢复入队。
 */
public class BackgroundRecordingService extends Service {
    private static final String TAG = "SPBgRecorderService";

    public static final String ACTION_START = "com.scholarpulse.app.action.BG_REC_START";
    public static final String ACTION_STOP = "com.scholarpulse.app.action.BG_REC_STOP";
    public static final String ACTION_MARK_DOUBT = "com.scholarpulse.app.action.BG_REC_MARK_DOUBT";

    public static final String EXTRA_SESSION_ID = "sessionId";
    public static final String EXTRA_COURSE_NAME = "courseName";
    public static final String EXTRA_SESSION_TITLE = "sessionTitle";
    public static final String EXTRA_OFFSET_MS = "offsetMs";
    public static final String EXTRA_DOUBT_LABEL = "doubtLabel";
    public static final String EXTRA_OPEN_ROUTE = "openRoute";

    private static final String CHANNEL_ID = "scholarpulse_bg_recording";
    private static final int NOTIFICATION_ID = 41021;
    private static final int SAMPLE_RATE = 16000;
    private static final int CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO;
    private static final int AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT;
    private static final int BYTES_PER_SECOND = SAMPLE_RATE * 2; // 16kHz * 16bit mono = 32,000 B/s
    private static final int SEGMENT_SECONDS = 120;
    private static final long SEGMENT_MAX_BYTES = (long) BYTES_PER_SECOND * SEGMENT_SECONDS;
    private static final long WAKE_LOCK_TIMEOUT_MS = 4L * 60L * 60L * 1000L; // 4 hours safety cap

    private static final String PREFS_NAME = "sp_bg_recorder_queue";
    private static final String KEY_PENDING_SEGMENTS = "pending_segments";
    private static final String KEY_PENDING_DOUBTS = "pending_doubts";

    public interface ServiceEventListener {
        void onTick(String sessionId, long elapsedMs, double amplitude, int doubtCount);
        void onDoubtMarked(String sessionId, long atMs, long createdAtMs, String label, int doubtCount);
        void onSegmentReady(JSONObject segmentJson);
        void onStopped(String sessionId, long totalDurationMs, JSONArray segments, JSONArray doubts, String reason);
        void onError(String sessionId, String message);
    }

    private static final Object STATE_LOCK = new Object();
    private static volatile ServiceEventListener listener;
    private static volatile boolean active = false;
    private static volatile String activeSessionId = "";
    private static volatile String activeCourseName = "";
    private static volatile String activeSessionTitle = "";
    private static volatile long activeOffsetMs = 0L;
    private static volatile long startWallMs = 0L;
    private static volatile long startElapsedRealtimeMs = 0L;
    private static volatile long recordedPcmBytes = 0L;
    private static volatile int doubtCount = 0;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private volatile boolean captureRunning = false;
    private Thread captureThread;
    private PowerManager.WakeLock wakeLock;
    private int segmentIndex = 0;

    /** 设置eventlistener。 */
    public static void setEventListener(@Nullable ServiceEventListener eventListener) {
        listener = eventListener;
    }

    /** 判断是否active。 */
    public static boolean isActive() {
        return active;
    }

    /** 处理currentrecordeddurationms。 */
    public static long currentRecordedDurationMs() {
        if (!active) return 0L;
        long fromBytes = (recordedPcmBytes * 1000L) / BYTES_PER_SECOND;
        if (fromBytes > 0L) return fromBytes;
        return Math.max(0L, SystemClock.elapsedRealtime() - startElapsedRealtimeMs);
    }

    /** 构建状态snapshot。 */
    public static JSONObject buildStatusSnapshot(Context context) {
        JSONObject status = new JSONObject();
        synchronized (STATE_LOCK) {
            try {
                status.put("active", active);
                status.put("sessionId", activeSessionId);
                status.put("courseName", activeCourseName);
                status.put("sessionTitle", activeSessionTitle);
                status.put("offsetMs", activeOffsetMs);
                status.put("elapsedMs", active ? currentRecordedDurationMs() : 0L);
                status.put("startWallMs", startWallMs);
                status.put("doubtCount", doubtCount);
                status.put("pendingSegments", readStoredArray(context, KEY_PENDING_SEGMENTS));
                status.put("pendingDoubts", readStoredArray(context, KEY_PENDING_DOUBTS));
            } catch (JSONException ignore) {
                // unreachable for primitive keys
            }
        }
        return status;
    }

    /** 处理drain待处理segments。 */
    public static JSONArray drainPendingSegments(Context context) {
        synchronized (STATE_LOCK) {
            JSONArray arr = readStoredArray(context, KEY_PENDING_SEGMENTS);
            writeStoredArray(context, KEY_PENDING_SEGMENTS, new JSONArray());
            return arr;
        }
    }

    /** 处理drain待处理doubts。 */
    public static JSONArray drainPendingDoubts(Context context) {
        synchronized (STATE_LOCK) {
            JSONArray arr = readStoredArray(context, KEY_PENDING_DOUBTS);
            writeStoredArray(context, KEY_PENDING_DOUBTS, new JSONArray());
            return arr;
        }
    }

    /** 删除cached文件。 */
    public static boolean deleteCachedFile(Context context, String filePath) {
        if (filePath == null || filePath.trim().isEmpty()) return false;
        try {
            File target = new File(filePath).getCanonicalFile();
            File recDir = new File(context.getCacheDir(), "recordings").getCanonicalFile();
            if (!target.getPath().startsWith(recDir.getPath() + File.separator)) {
                return false;
            }
            return target.exists() && target.delete();
        } catch (IOException ignore) {
            return false;
        }
    }

    /** 生命周期/回调：服务绑定。 */
    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** 生命周期/回调：创建初始化。 */
    @Override
    public void onCreate() {
        super.onCreate();
        ensureNotificationChannel();
    }

    /** 生命周期/回调：启动服务命令。 */
    @Override
    public int onStartCommand(@Nullable Intent intent, int flags, int startId) {
        String action = intent != null ? intent.getAction() : null;
        if (ACTION_START.equals(action)) {
            String sid = intent.getStringExtra(EXTRA_SESSION_ID);
            String course = intent.getStringExtra(EXTRA_COURSE_NAME);
            String title = intent.getStringExtra(EXTRA_SESSION_TITLE);
            long offset = Math.max(0L, intent.getLongExtra(EXTRA_OFFSET_MS, 0L));
            startCaptureInternal(
                sid != null ? sid : "",
                course != null ? course : "当前课堂",
                title != null ? title : "随堂录音",
                offset
            );
            return START_STICKY;
        }
        if (ACTION_MARK_DOUBT.equals(action)) {
            String label = intent.getStringExtra(EXTRA_DOUBT_LABEL);
            handleMarkDoubt(label != null && !label.trim().isEmpty() ? label.trim() : "通知栏快捷疑问");
            return START_STICKY;
        }
        if (ACTION_STOP.equals(action)) {
            stopCaptureInternal("user");
            return START_NOT_STICKY;
        }
        return START_NOT_STICKY;
    }

    /** 生命周期/回调：销毁清理。 */
    @Override
    public void onDestroy() {
        if (captureRunning || active) {
            stopCaptureInternal("service_destroy");
        }
        releaseWakeLock();
        super.onDestroy();
    }

    /** 启动captureinternal。 */
    private void startCaptureInternal(String sessionId, String courseName, String sessionTitle, long offsetMs) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            emitError(sessionId, "未获得麦克风权限，无法启动后台录音服务。");
            stopSelf();
            return;
        }

        if (active && captureRunning) {
            // 已经处于录课中：若是同一课堂则直接刷新通知；若切换课堂则先收尾旧录音
            if (sessionId.equals(activeSessionId)) {
                updateNotification();
                return;
            }
            stopCaptureInternal("switch");
        }

        synchronized (STATE_LOCK) {
            active = true;
            activeSessionId = sessionId;
            activeCourseName = courseName;
            activeSessionTitle = sessionTitle;
            activeOffsetMs = offsetMs;
            startWallMs = System.currentTimeMillis();
            startElapsedRealtimeMs = SystemClock.elapsedRealtime();
            recordedPcmBytes = 0L;
            doubtCount = 0;
            segmentIndex = 0;
        }

        Notification notification = buildNotification();
        try {
            int fgsType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                : 0;
            ServiceCompat.startForeground(this, NOTIFICATION_ID, notification, fgsType);
        } catch (RuntimeException ex) {
            Log.e(TAG, "Failed to enter foreground microphone service", ex);
            synchronized (STATE_LOCK) {
                active = false;
            }
            emitError(sessionId, "启动前台保活录音失败：" + ex.getMessage());
            stopSelf();
            return;
        }

        acquireWakeLock();
        captureRunning = true;
        captureThread = new Thread(this::runAudioCaptureLoop, "SP-BgAudioCapture");
        captureThread.start();
    }

    /** 处理标记课堂疑问点。 */
    private void handleMarkDoubt(String label) {
        if (!active) return;
        long atMs;
        long nowMs = System.currentTimeMillis();
        String sid;
        int currentCount;
        synchronized (STATE_LOCK) {
            sid = activeSessionId;
            atMs = activeOffsetMs + currentRecordedDurationMs();
            doubtCount += 1;
            currentCount = doubtCount;
            JSONObject item = new JSONObject();
            try {
                item.put("sessionId", sid);
                item.put("atMs", atMs);
                item.put("createdAtMs", nowMs);
                item.put("label", label);
            } catch (JSONException ignore) {
                // unreachable
            }
            appendStoredObject(this, KEY_PENDING_DOUBTS, item);
        }

        updateNotification();
        String clock = formatClockMs(atMs);
        mainHandler.post(() ->
            Toast.makeText(getApplicationContext(), "已记疑问 " + clock, Toast.LENGTH_SHORT).show()
        );

        ServiceEventListener currentListener = listener;
        if (currentListener != null) {
            currentListener.onDoubtMarked(sid, atMs, nowMs, label, currentCount);
        }
    }

    /** 停止captureinternal。 */
    private void stopCaptureInternal(String reason) {
        captureRunning = false;
        Thread worker = captureThread;
        captureThread = null;
        if (worker != null && worker != Thread.currentThread()) {
            try {
                worker.join(3000L);
            } catch (InterruptedException ignore) {
                Thread.currentThread().interrupt();
            }
        }

        String sid;
        long totalDurationMs;
        JSONArray segments;
        JSONArray doubts;
        synchronized (STATE_LOCK) {
            sid = activeSessionId;
            totalDurationMs = currentRecordedDurationMs();
            active = false;
            segments = readStoredArray(this, KEY_PENDING_SEGMENTS);
            doubts = readStoredArray(this, KEY_PENDING_DOUBTS);
        }

        releaseWakeLock();
        try {
            ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE);
        } catch (RuntimeException ignore) {
            // service may not be in foreground
        }

        ServiceEventListener currentListener = listener;
        if (currentListener != null && !sid.isEmpty()) {
            currentListener.onStopped(sid, totalDurationMs, segments, doubts, reason);
        }

        if (!"switch".equals(reason)) {
            stopSelf();
        }
    }

    /** 执行音频采集captureloop。 */
    private void runAudioCaptureLoop() {
        int minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT);
        if (minBuffer <= 0) {
            minBuffer = 4096;
        }
        int bufferBytes = Math.max(minBuffer * 2, 8192);
        AudioRecord recorder = createAudioRecord(bufferBytes);
        if (recorder == null) {
            emitError(activeSessionId, "初始化系统录音硬件失败，请检查麦克风是否被其他应用占用。");
            mainHandler.post(() -> stopCaptureInternal("hardware_error"));
            return;
        }

        File recDir = new File(getCacheDir(), "recordings");
        if (!recDir.exists()) {
            //noinspection ResultOfMethodCallIgnored
            recDir.mkdirs();
        }

        byte[] pcmBuffer = new byte[bufferBytes];
        File currentFile = null;
        FileOutputStream currentFos = null;
        long currentSegBytes = 0L;
        long currentSegStartMs = activeOffsetMs;
        long lastTickMs = 0L;

        try {
            recorder.startRecording();
            if (recorder.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) {
                emitError(activeSessionId, "麦克风启动录音失败，请重试。");
                return;
            }

            currentFile = openSegmentFile(recDir);
            currentFos = new FileOutputStream(currentFile);
            writePlaceholderWavHeader(currentFos);

            while (captureRunning) {
                int read = recorder.read(pcmBuffer, 0, pcmBuffer.length);
                if (read > 0) {
                    currentFos.write(pcmBuffer, 0, read);
                    currentSegBytes += read;
                    recordedPcmBytes += read;

                    long now = SystemClock.elapsedRealtime();
                    if (now - lastTickMs >= 200L) {
                        lastTickMs = now;
                        double amp = computeRmsAmplitude(pcmBuffer, read);
                        ServiceEventListener currentListener = listener;
                        if (currentListener != null) {
                            currentListener.onTick(activeSessionId, currentRecordedDurationMs(), amp, doubtCount);
                        }
                    }

                    if (currentSegBytes >= SEGMENT_MAX_BYTES) {
                        finalizeSegment(currentFos, currentFile, currentSegBytes, currentSegStartMs);
                        currentFos = null;
                        currentFile = null;

                        currentSegStartMs = activeOffsetMs + currentRecordedDurationMs();
                        currentSegBytes = 0L;
                        currentFile = openSegmentFile(recDir);
                        currentFos = new FileOutputStream(currentFile);
                        writePlaceholderWavHeader(currentFos);
                    }
                } else if (read == AudioRecord.ERROR_INVALID_OPERATION || read == AudioRecord.ERROR_BAD_VALUE) {
                    Log.w(TAG, "AudioRecord read error: " + read);
                    break;
                }
            }
        } catch (IOException ex) {
            Log.e(TAG, "IO failure during background recording", ex);
            emitError(activeSessionId, "录音文件写入失败：" + ex.getMessage());
        } finally {
            if (currentFos != null && currentFile != null) {
                finalizeSegment(currentFos, currentFile, currentSegBytes, currentSegStartMs);
            }
            try {
                if (recorder.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) {
                    recorder.stop();
                }
            } catch (RuntimeException ignore) {
                // ignore stop race
            }
            try {
                recorder.release();
            } catch (RuntimeException ignore) {
                // ignore release race
            }
        }
    }

    /** 创建音频采集record。 */
    @Nullable
    private AudioRecord createAudioRecord(int bufferBytes) {
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            return null;
        }
        int[] sources = new int[] {
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.MIC
        };
        for (int source : sources) {
            try {
                AudioRecord candidate = new AudioRecord(source, SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT, bufferBytes);
                if (candidate.getState() == AudioRecord.STATE_INITIALIZED) {
                    return candidate;
                }
                candidate.release();
            } catch (SecurityException | IllegalArgumentException ex) {
                Log.w(TAG, "AudioRecord init failed for source " + source, ex);
            }
        }
        return null;
    }

    /** 打开segment文件。 */
    private File openSegmentFile(File recDir) {
        segmentIndex += 1;
        String safeSession = activeSessionId.replaceAll("[^a-zA-Z0-9_-]", "");
        if (safeSession.isEmpty()) safeSession = "session";
        String name = String.format(
            Locale.US,
            "rec_%s_%03d_%d.wav",
            safeSession,
            segmentIndex,
            System.currentTimeMillis()
        );
        return new File(recDir, name);
    }

    /** 写入placeholderwavheader。 */
    private void writePlaceholderWavHeader(FileOutputStream fos) throws IOException {
        fos.write(new byte[44]);
    }

    /** 处理finalizesegment。 */
    private void finalizeSegment(FileOutputStream fos, File file, long pcmDataBytes, long segStartMs) {
        try {
            fos.flush();
            fos.close();
        } catch (IOException ignore) {
            // best effort
        }

        if (pcmDataBytes < 1600L) {
            // 少于 0.05 秒的无效空片直接丢弃
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            return;
        }

        try (RandomAccessFile raf = new RandomAccessFile(file, "rw")) {
            writeWavHeader(raf, pcmDataBytes, SAMPLE_RATE, 1, 16);
        } catch (IOException ex) {
            Log.e(TAG, "Failed writing WAV header", ex);
            return;
        }

        long durationMs = (pcmDataBytes * 1000L) / BYTES_PER_SECOND;
        long segEndMs = segStartMs + durationMs;
        JSONObject seg = new JSONObject();
        try {
            seg.put("sessionId", activeSessionId);
            seg.put("filePath", file.getAbsolutePath());
            seg.put("fileName", file.getName());
            seg.put("mimeType", "audio/wav");
            seg.put("startMs", segStartMs);
            seg.put("endMs", segEndMs);
            seg.put("durationMs", durationMs);
            seg.put("sizeBytes", file.length());
        } catch (JSONException ignore) {
            return;
        }

        synchronized (STATE_LOCK) {
            appendStoredObject(this, KEY_PENDING_SEGMENTS, seg);
        }

        ServiceEventListener currentListener = listener;
        if (currentListener != null) {
            currentListener.onSegmentReady(seg);
        }
    }

    /** 向 PCM 录音文件头部写入标准 44 字节 WAV RIFF 文件头。 */
    private static void writeWavHeader(RandomAccessFile out, long totalAudioLen, int sampleRate, int channels, int bitsPerSample)
        throws IOException {
        long totalDataLen = totalAudioLen + 36L;
        long byteRate = (long) sampleRate * channels * bitsPerSample / 8L;
        int blockAlign = channels * bitsPerSample / 8;

        byte[] header = new byte[44];
        header[0] = 'R';
        header[1] = 'I';
        header[2] = 'F';
        header[3] = 'F';
        header[4] = (byte) (totalDataLen & 0xff);
        header[5] = (byte) ((totalDataLen >> 8) & 0xff);
        header[6] = (byte) ((totalDataLen >> 16) & 0xff);
        header[7] = (byte) ((totalDataLen >> 24) & 0xff);
        header[8] = 'W';
        header[9] = 'A';
        header[10] = 'V';
        header[11] = 'E';
        header[12] = 'f';
        header[13] = 'm';
        header[14] = 't';
        header[15] = ' ';
        header[16] = 16;
        header[17] = 0;
        header[18] = 0;
        header[19] = 0;
        header[20] = 1; // PCM
        header[21] = 0;
        header[22] = (byte) channels;
        header[23] = 0;
        header[24] = (byte) (sampleRate & 0xff);
        header[25] = (byte) ((sampleRate >> 8) & 0xff);
        header[26] = (byte) ((sampleRate >> 16) & 0xff);
        header[27] = (byte) ((sampleRate >> 24) & 0xff);
        header[28] = (byte) (byteRate & 0xff);
        header[29] = (byte) ((byteRate >> 8) & 0xff);
        header[30] = (byte) ((byteRate >> 16) & 0xff);
        header[31] = (byte) ((byteRate >> 24) & 0xff);
        header[32] = (byte) blockAlign;
        header[33] = 0;
        header[34] = (byte) bitsPerSample;
        header[35] = 0;
        header[36] = 'd';
        header[37] = 'a';
        header[38] = 't';
        header[39] = 'a';
        header[40] = (byte) (totalAudioLen & 0xff);
        header[41] = (byte) ((totalAudioLen >> 8) & 0xff);
        header[42] = (byte) ((totalAudioLen >> 16) & 0xff);
        header[43] = (byte) ((totalAudioLen >> 24) & 0xff);

        out.seek(0L);
        out.write(header, 0, 44);
    }

    /** 处理computermsamplitude。 */
    private static double computeRmsAmplitude(byte[] pcmBytes, int length) {
        int sampleCount = length / 2;
        if (sampleCount <= 0) return 0.0;
        double sumSquares = 0.0;
        for (int i = 0; i + 1 < length; i += 2) {
            short sample = (short) ((pcmBytes[i] & 0xff) | (pcmBytes[i + 1] << 8));
            double norm = sample / 32768.0;
            sumSquares += norm * norm;
        }
        return Math.min(1.0, Math.sqrt(sumSquares / sampleCount));
    }

    /** 确保初始化常驻通知栏通知渠道。 */
    private void ensureNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager == null) return;
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "后台课堂录音",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("显示课堂录音常驻计时与快捷记疑问按钮，保障息屏与拍照不中断。");
            channel.setShowBadge(false);
            channel.enableVibration(false);
            channel.setSound(null, null);
            manager.createNotificationChannel(channel);
        }
    }

    /** 构建常驻通知栏。 */
    private Notification buildNotification() {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        openIntent.putExtra(EXTRA_OPEN_ROUTE, "/capture");
        openIntent.putExtra(EXTRA_SESSION_ID, activeSessionId);

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT
            | (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

        PendingIntent contentPending = PendingIntent.getActivity(this, 100, openIntent, piFlags);

        Intent doubtIntent = new Intent(this, BackgroundRecordingService.class);
        doubtIntent.setAction(ACTION_MARK_DOUBT);
        doubtIntent.putExtra(EXTRA_DOUBT_LABEL, "通知栏快捷疑问");
        PendingIntent doubtPending = PendingIntent.getService(this, 101, doubtIntent, piFlags);

        Intent stopIntent = new Intent(this, BackgroundRecordingService.class);
        stopIntent.setAction(ACTION_STOP);
        PendingIntent stopPending = PendingIntent.getService(this, 102, stopIntent, piFlags);

        String course = activeCourseName == null || activeCourseName.trim().isEmpty()
            ? "当前课堂"
            : activeCourseName.trim();
        String title = activeSessionTitle == null || activeSessionTitle.trim().isEmpty()
            ? "课堂录音中"
            : activeSessionTitle.trim();
        String subText = doubtCount > 0
            ? title + " · 已记 " + doubtCount + " 个疑问"
            : title + " · 后台/锁屏/拍板书不中断";

        return new NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("正在后台录课 · " + course)
            .setContentText(subText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setShowWhen(true)
            .setUsesChronometer(true)
            .setWhen(startWallMs > 0L ? startWallMs : System.currentTimeMillis())
            .setCategory(NotificationCompat.CATEGORY_SERVICE)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentIntent(contentPending)
            .addAction(android.R.drawable.ic_menu_help, "记疑问", doubtPending)
            .addAction(android.R.drawable.ic_media_pause, "停止录音", stopPending)
            .build();
    }

    private void updateNotification() {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager != null && active) {
            manager.notify(NOTIFICATION_ID, buildNotification());
        }
    }

    /** 获取唤醒锁。 */
    private void acquireWakeLock() {
        releaseWakeLock();
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        if (pm == null) return;
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ScholarPulse:BgRecordingWakeLock");
        wakeLock.setReferenceCounted(false);
        try {
            wakeLock.acquire(WAKE_LOCK_TIMEOUT_MS);
        } catch (RuntimeException ex) {
            Log.w(TAG, "Unable to acquire partial wake lock", ex);
        }
    }

    /** 释放唤醒锁。 */
    private void releaseWakeLock() {
        PowerManager.WakeLock lock = wakeLock;
        wakeLock = null;
        if (lock != null && lock.isHeld()) {
            try {
                lock.release();
            } catch (RuntimeException ignore) {
                // already released
            }
        }
    }

    /** 派发错误。 */
    private void emitError(String sessionId, String message) {
        ServiceEventListener currentListener = listener;
        if (currentListener != null) {
            currentListener.onError(sessionId, message);
        }
    }

    /** 格式化clockms。 */
    private static String formatClockMs(long ms) {
        long totalSec = Math.max(0L, ms / 1000L);
        long mins = totalSec / 60L;
        long secs = totalSec % 60L;
        return String.format(Locale.US, "%02d:%02d", mins, secs);
    }

    /** 读取storedarray。 */
    private static JSONArray readStoredArray(Context context, String key) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(key, "[]");
        try {
            return new JSONArray(raw != null ? raw : "[]");
        } catch (JSONException ignore) {
            return new JSONArray();
        }
    }

    /** 写入storedarray。 */
    private static void writeStoredArray(Context context, String key, JSONArray arr) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putString(key, arr.toString()).apply();
    }

    /** 处理appendstoredobject。 */
    private static void appendStoredObject(Context context, String key, JSONObject item) {
        JSONArray arr = readStoredArray(context, key);
        arr.put(item);
        writeStoredArray(context, key, arr);
    }
}
