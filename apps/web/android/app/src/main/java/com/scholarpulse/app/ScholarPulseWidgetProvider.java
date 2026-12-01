package com.scholarpulse.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.widget.RemoteViews;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 智脉笔记 Android 桌面小组件（4×2 智脉课表脉搏）：
 * 1. 基于本地保存的今日课程时间戳实时重算上课状态与倒计时，离线不过期；
 * 2. 右上角独立 ↻ 按钮支持后台异步直连服务端静默拉取最新课表与待办（goAsync）；
 * 3. 每个快捷入口均使用独立 Action + URI 深链，彻底避免国产 ROM 合并 PendingIntent；
 * 4. 原生适配系统浅色 / 深色模式（res/values + res/values-night）。
 */
public class ScholarPulseWidgetProvider extends AppWidgetProvider {
    public static final String KEY_WIDGET_SNAPSHOT = "widget_snapshot_json";
    public static final String KEY_WIDGET_API_BASE = "widget_api_base_url";
    public static final String KEY_WIDGET_AUTH_TOKEN = "widget_auth_token";

    public static final String ACTION_REFRESH = "com.scholarpulse.app.ACTION_WIDGET_REFRESH";
    public static final String ACTION_WIDGET_PINNED = "com.scholarpulse.app.ACTION_WIDGET_PINNED";

    private static final int RC_OPEN_PRIMARY = 61001;
    private static final int RC_OPEN_REVIEW = 61002;
    private static final int RC_OPEN_HOMEWORK = 61003;
    private static final int RC_OPEN_CAPTURE = 61004;
    private static final int RC_OPEN_TIMETABLE = 61005;
    private static final int RC_REFRESH = 61009;

    /** 接收小组件手动刷新与固定添加成功广播。 */
    @Override
    public void onReceive(Context context, Intent intent) {
        super.onReceive(context, intent);
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (ACTION_WIDGET_PINNED.equals(action)) {
            updateAllWidgets(context, false);
            return;
        }
        if (ACTION_REFRESH.equals(action)) {
            // 先立即展示“同步中…”并重算本地倒计时，提供即时交互反馈
            updateAllWidgets(context, true);
            final PendingResult pendingResult = goAsync();
            final Context appCtx = context.getApplicationContext();
            Thread worker = new Thread(() -> {
                try {
                    refreshFromBackendSync(appCtx);
                } catch (Exception ignore) {
                    // 断网或未配置服务器地址时，优雅降级为本地实时重算
                } finally {
                    updateAllWidgets(appCtx, false);
                    if (pendingResult != null) {
                        pendingResult.finish();
                    }
                }
            }, "sp-widget-refresh");
            worker.setDaemon(true);
            worker.start();
        }
    }

    /** 系统周期刷新回调：实时重算本地课表倒计时并渲染所有小组件。 */
    @Override
    public void onUpdate(Context context, AppWidgetManager appWidgetManager, int[] appWidgetIds) {
        if (appWidgetIds == null || appWidgetIds.length == 0) return;
        JSONObject snapshot = readSnapshot(context);
        for (int widgetId : appWidgetIds) {
            RemoteViews views = buildRemoteViews(context, snapshot, false);
            appWidgetManager.updateAppWidget(widgetId, views);
        }
    }

    /** 保存前端同步来的小组件快照以及后端地址与凭据，随后刷新全部桌面小组件。 */
    public static void saveSnapshotAndUpdate(
        Context context,
        JSONObject snapshot,
        String apiBaseUrl,
        String authToken
    ) {
        if (context == null) return;
        SharedPreferences prefs =
            context.getSharedPreferences(StudyReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        if (snapshot != null) {
            editor.putString(KEY_WIDGET_SNAPSHOT, snapshot.toString());
        }
        if (apiBaseUrl != null && !apiBaseUrl.trim().isEmpty()) {
            editor.putString(KEY_WIDGET_API_BASE, apiBaseUrl.trim());
        }
        if (authToken != null) {
            editor.putString(KEY_WIDGET_AUTH_TOKEN, authToken.trim());
        }
        editor.apply();
        updateAllWidgets(context, false);
    }

    /** 兼容旧签名：保存快照并刷新全部小组件。 */
    public static void saveSnapshotAndUpdate(Context context, JSONObject snapshot) {
        saveSnapshotAndUpdate(context, snapshot, null, null);
    }

    /** 读取本地持久化的小组件 JSON 快照。 */
    public static JSONObject readSnapshot(Context context) {
        SharedPreferences prefs =
            context.getSharedPreferences(StudyReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_WIDGET_SNAPSHOT, "");
        if (raw != null && !raw.trim().isEmpty()) {
            try {
                return new JSONObject(raw);
            } catch (JSONException ignore) {
                // 解析失败时回退到空快照
            }
        }
        return new JSONObject();
    }

    /** 查询当前桌面已添加的智脉小组件实例数。 */
    public static int getActiveWidgetCount(Context context) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        if (mgr == null) return 0;
        int[] ids = mgr.getAppWidgetIds(new ComponentName(context, ScholarPulseWidgetProvider.class));
        return ids != null ? ids.length : 0;
    }

    /** 立即刷新桌面上全部智脉小组件实例。 */
    public static void updateAllWidgets(Context context) {
        updateAllWidgets(context, false);
    }

    /** 内部刷新入口：支持标记同步中态。 */
    private static void updateAllWidgets(Context context, boolean syncing) {
        AppWidgetManager mgr = AppWidgetManager.getInstance(context);
        if (mgr == null) return;
        ComponentName component = new ComponentName(context, ScholarPulseWidgetProvider.class);
        int[] ids = mgr.getAppWidgetIds(component);
        if (ids == null || ids.length == 0) return;
        JSONObject snapshot = readSnapshot(context);
        for (int widgetId : ids) {
            mgr.updateAppWidget(widgetId, buildRemoteViews(context, snapshot, syncing));
        }
    }

    /** 后台线程直连后端 `/reminders/feed` 拉取最新小组件快照。 */
    private static void refreshFromBackendSync(Context context) throws Exception {
        SharedPreferences prefs =
            context.getSharedPreferences(StudyReminderReceiver.PREFS_NAME, Context.MODE_PRIVATE);
        String apiBase = prefs.getString(KEY_WIDGET_API_BASE, "");
        if (apiBase == null || !(apiBase.startsWith("http://") || apiBase.startsWith("https://"))) {
            return;
        }
        String trimmedBase = apiBase.endsWith("/") ? apiBase.substring(0, apiBase.length() - 1) : apiBase;
        String apiPrefix =
            (trimmedBase.endsWith("/api/v1") || trimmedBase.endsWith("/api"))
                ? trimmedBase
                : (trimmedBase + "/api/v1");
        String endpoint = apiPrefix + "/reminders/feed?days=3";
        String token = prefs.getString(KEY_WIDGET_AUTH_TOKEN, "");

        HttpURLConnection conn = (HttpURLConnection) new URL(endpoint).openConnection();
        conn.setRequestMethod("GET");
        conn.setConnectTimeout(5000);
        conn.setReadTimeout(8000);
        conn.setRequestProperty("Accept", "application/json");
        if (token != null && !token.isEmpty()) {
            conn.setRequestProperty("Authorization", "Bearer " + token);
        }
        try {
            int code = conn.getResponseCode();
            if (code < 200 || code >= 300) return;
            StringBuilder sb = new StringBuilder();
            try (BufferedReader reader =
                new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    sb.append(line);
                }
            }
            JSONObject root = new JSONObject(sb.toString());
            JSONObject latestSnap = root.optJSONObject("widgetSnapshot");
            if (latestSnap != null) {
                prefs.edit().putString(KEY_WIDGET_SNAPSHOT, latestSnap.toString()).apply();
            }
        } finally {
            conn.disconnect();
        }
    }

    /** 结合当前系统时间实时重算今日课程倒计时，构建小组件 RemoteViews。 */
    private static RemoteViews buildRemoteViews(Context context, JSONObject snap, boolean syncing) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_scholarpulse);

        String weekLabel = snap.optString("weekLabel", "智脉笔记 · 课表脉搏");
        String countdown = snap.optString("countdownLabel", "今日");
        String headline = snap.optString("headline", "打开智脉笔记同步课表");
        String subline = snap.optString("subline", "支持实时倒计时与深浅色自适应");
        String primaryRoute = snap.optString("primaryRoute", "/timetable");
        int dueFlashcards = Math.max(0, snap.optInt("dueFlashcardCount", 0));
        int openHomework = Math.max(0, snap.optInt("openHomeworkCount", 0));
        int todayClassCount = Math.max(0, snap.optInt("todayClassCount", 0));

        // 实时本地重算：避免倒计时停滞在几个小时前
        String dayDate = snap.optString("dayDate", "");
        String todayStr = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        JSONArray todaySlots = snap.optJSONArray("todaySlots");
        long nowMs = System.currentTimeMillis();

        if (!dayDate.isEmpty() && !todayStr.equals(dayDate)) {
            weekLabel = "智脉笔记 · " + new SimpleDateFormat("M月d日", Locale.CHINA).format(new Date());
            countdown = "点 ↻ 同步";
            headline = "今日课表待刷新";
            subline = "轻点右上角 ↻ 或进入智脉笔记自动同步今日排课";
            primaryRoute = "/timetable";
        } else if (todaySlots != null && todaySlots.length() > 0) {
            todayClassCount = todaySlots.length();
            JSONObject curSlot = null;
            JSONObject nextSlot = null;
            for (int i = 0; i < todaySlots.length(); i++) {
                JSONObject item = todaySlots.optJSONObject(i);
                if (item == null) continue;
                long startMs = item.optLong("startEpochMs", 0L);
                long endMs = item.optLong("endEpochMs", 0L);
                if (startMs <= 0L || endMs <= 0L) continue;
                if (nowMs >= startMs - 10 * 60_000L && nowMs <= endMs) {
                    curSlot = item;
                    break;
                }
                if (startMs > nowMs && nextSlot == null) {
                    nextSlot = item;
                }
            }

            if (curSlot != null) {
                String cName = curSlot.optString("courseName", "当前课程");
                String loc = curSlot.optString("location", "").trim();
                String sTime = curSlot.optString("startTime", "");
                String eTime = curSlot.optString("endTime", "");
                String slotId = curSlot.optString("slotId", "");
                headline = "正在上课 · " + cName;
                subline = (sTime + "-" + eTime) + (loc.isEmpty() ? "" : " · " + loc);
                countdown = "上课中";
                primaryRoute = slotId.isEmpty() ? "/capture" : ("/capture?slotId=" + slotId);
            } else if (nextSlot != null) {
                String cName = nextSlot.optString("courseName", "下节课程");
                String loc = nextSlot.optString("location", "").trim();
                String sTime = nextSlot.optString("startTime", "");
                String eTime = nextSlot.optString("endTime", "");
                long startMs = nextSlot.optLong("startEpochMs", nowMs);
                long minsLeft = Math.max(1L, (long) Math.ceil((startMs - nowMs) / 60_000.0));
                headline = "下节 · " + cName;
                subline = (sTime + "-" + eTime) + (loc.isEmpty() ? "" : " · " + loc);
                if (minsLeft < 60) {
                    countdown = minsLeft + " 分钟后";
                } else {
                    long hrs = minsLeft / 60;
                    long rem = minsLeft % 60;
                    countdown = rem > 0 ? (hrs + "小时" + rem + "分后") : (hrs + " 小时后");
                }
                primaryRoute = "/timetable";
            } else {
                headline = "今日课程已结束";
                subline = (dueFlashcards > 0 || openHomework > 0)
                    ? ("待复习 " + dueFlashcards + " 张闪卡 · 待交 " + openHomework + " 项作业")
                    : "适合复盘课堂笔记与巩固重点公式";
                countdown = "课余复盘";
                primaryRoute = dueFlashcards > 0 ? "/review" : "/notes";
            }
        }

        if (syncing) {
            countdown = "同步中…";
        }

        views.setTextViewText(R.id.widget_week_label, weekLabel);
        views.setTextViewText(R.id.widget_countdown_badge, countdown);
        views.setTextViewText(R.id.widget_headline, headline);
        views.setTextViewText(R.id.widget_subline, subline);
        views.setTextViewText(R.id.widget_review_count, String.valueOf(dueFlashcards));
        views.setTextViewText(R.id.widget_homework_count, String.valueOf(openHomework));
        views.setTextViewText(R.id.widget_today_count, todayClassCount + "节");

        views.setOnClickPendingIntent(
            R.id.widget_header_area,
            createRouteIntent(context, primaryRoute, RC_OPEN_PRIMARY)
        );
        views.setOnClickPendingIntent(
            R.id.widget_week_label,
            createRouteIntent(context, "/timetable", RC_OPEN_TIMETABLE)
        );
        views.setOnClickPendingIntent(
            R.id.widget_refresh_btn,
            createRefreshIntent(context)
        );
        views.setOnClickPendingIntent(
            R.id.widget_metric_review,
            createRouteIntent(context, "/review", RC_OPEN_REVIEW)
        );
        views.setOnClickPendingIntent(
            R.id.widget_metric_homework,
            createRouteIntent(context, "/homework", RC_OPEN_HOMEWORK)
        );
        views.setOnClickPendingIntent(
            R.id.widget_metric_capture,
            createRouteIntent(context, "/capture", RC_OPEN_CAPTURE)
        );
        views.setOnClickPendingIntent(
            R.id.widget_metric_timetable,
            createRouteIntent(context, "/timetable", RC_OPEN_TIMETABLE)
        );
        return views;
    }

    /** 为每个快捷按钮构建唯一 Action + URI 深链的 PendingIntent，避免 ROM 折叠覆盖 Extras。 */
    private static PendingIntent createRouteIntent(Context context, String route, int requestCode) {
        String safeRoute = (route != null && route.startsWith("/")) ? route : "/";
        Intent intent = new Intent(context, MainActivity.class);
        intent.setAction("com.scholarpulse.app.WIDGET_ROUTE_" + requestCode);
        intent.setData(Uri.parse("scholarpulse://widget" + safeRoute));
        intent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        intent.putExtra(BackgroundRecordingService.EXTRA_OPEN_ROUTE, safeRoute);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(context, requestCode, intent, flags);
    }

    /** 构建右上角 ↻ 按钮的广播刷新意图。 */
    private static PendingIntent createRefreshIntent(Context context) {
        Intent intent = new Intent(context, ScholarPulseWidgetProvider.class);
        intent.setAction(ACTION_REFRESH);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getBroadcast(context, RC_REFRESH, intent, flags);
    }
}
