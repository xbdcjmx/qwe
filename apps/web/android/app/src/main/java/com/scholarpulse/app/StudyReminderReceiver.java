package com.scholarpulse.app;

import android.Manifest;
import android.app.AlarmManager;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 原生 Android 课前上课 / 作业截止 / 每日复习本地定时提醒接收器。
 * - 支持 AlarmManager 后台触发（兼容 Android 12+ 精确/非精确降级，绝不抛 SecurityException）
 * - 支持设备重启（BOOT_COMPLETED）与覆盖安装（MY_PACKAGE_REPLACED）后自动恢复未来提醒
 * - 点击通知直接深链跳转回 MainActivity 指定路由（/capture、/homework、/review）
 */
public class StudyReminderReceiver extends BroadcastReceiver {
    public static final String ACTION_FIRE_REMINDER = "com.scholarpulse.app.action.FIRE_STUDY_REMINDER";

    public static final String EXTRA_REMINDER_ID = "reminderId";
    public static final String EXTRA_REMINDER_KIND = "reminderKind";
    public static final String EXTRA_REMINDER_TITLE = "reminderTitle";
    public static final String EXTRA_REMINDER_BODY = "reminderBody";
    public static final String EXTRA_REMINDER_ROUTE = "reminderRoute";

    public static final String PREFS_NAME = "sp_reminders_widget_store";
    public static final String KEY_SCHEDULED_REMINDERS = "scheduled_reminders_json";
    public static final String KEY_SCHEDULED_CODES = "scheduled_request_codes_json";

    public static final String CHANNEL_CLASS = "sp_class_reminders";
    public static final String CHANNEL_DEADLINE = "sp_deadline_reminders";
    public static final String CHANNEL_REVIEW = "sp_review_reminders";

    private static final int MAX_ALARMS = 48;

    /** 生命周期/回调：广播接收。 */
    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
            || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            reschedulePersisted(context);
            ScholarPulseWidgetProvider.updateAllWidgets(context);
            return;
        }
        if (ACTION_FIRE_REMINDER.equals(action)) {
            String id = intent.getStringExtra(EXTRA_REMINDER_ID);
            String kind = intent.getStringExtra(EXTRA_REMINDER_KIND);
            String title = intent.getStringExtra(EXTRA_REMINDER_TITLE);
            String body = intent.getStringExtra(EXTRA_REMINDER_BODY);
            String route = intent.getStringExtra(EXTRA_REMINDER_ROUTE);
            if (title == null || title.trim().isEmpty()) {
                title = "智脉笔记学习提醒";
            }
            if (body == null || body.trim().isEmpty()) {
                body = "打开智脉笔记查看你的课程与复习计划";
            }
            postNotification(
                context,
                id != null ? id : ("rem-" + System.currentTimeMillis()),
                kind != null ? kind : "class",
                title,
                body,
                route != null && !route.trim().isEmpty() ? route : "/"
            );
        }
    }

    /** 确保初始化channels。 */
    public static void ensureChannels(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel classCh = new NotificationChannel(
            CHANNEL_CLASS,
            "课前上课提醒",
            NotificationManager.IMPORTANCE_HIGH
        );
        classCh.setDescription("上课前提前提醒教室、节次与一键录课入口");
        nm.createNotificationChannel(classCh);

        NotificationChannel hwCh = new NotificationChannel(
            CHANNEL_DEADLINE,
            "作业截止提醒",
            NotificationManager.IMPORTANCE_HIGH
        );
        hwCh.setDescription("随堂作业与实验截止前的分层提醒");
        nm.createNotificationChannel(hwCh);

        NotificationChannel reviewCh = new NotificationChannel(
            CHANNEL_REVIEW,
            "每日复习提醒",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        reviewCh.setDescription("到期闪卡与记忆曲线最佳复习窗口提醒");
        nm.createNotificationChannel(reviewCh);
    }

    public static boolean canScheduleExact(Context context) {
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true;
        return am.canScheduleExactAlarms();
    }

    /** 处理arenotificationsgranted。 */
    public static boolean areNotificationsGranted(Context context) {
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    /** 调度all。 */
    public static int scheduleAll(Context context, JSONArray reminders) {
        ensureChannels(context);
        cancelAll(context);

        if (reminders == null || reminders.length() == 0) {
            return 0;
        }

        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return 0;

        long nowMs = System.currentTimeMillis();
        boolean exactAllowed = canScheduleExact(context);
        JSONArray kept = new JSONArray();
        JSONArray codes = new JSONArray();
        int scheduled = 0;

        for (int i = 0; i < reminders.length() && scheduled < MAX_ALARMS; i++) {
            JSONObject item = reminders.optJSONObject(i);
            if (item == null) continue;
            long triggerAtMs = item.optLong("triggerAtMs", 0L);
            if (triggerAtMs <= nowMs + 1000L) continue;

            String id = item.optString("id", "rem-" + i);
            String kind = item.optString("kind", "class");
            String title = item.optString("title", "学习提醒");
            String body = item.optString("body", "");
            String route = item.optString("route", "/");

            int reqCode = requestCodeForId(id);
            Intent fireIntent = new Intent(context, StudyReminderReceiver.class);
            fireIntent.setAction(ACTION_FIRE_REMINDER);
            fireIntent.putExtra(EXTRA_REMINDER_ID, id);
            fireIntent.putExtra(EXTRA_REMINDER_KIND, kind);
            fireIntent.putExtra(EXTRA_REMINDER_TITLE, title);
            fireIntent.putExtra(EXTRA_REMINDER_BODY, body);
            fireIntent.putExtra(EXTRA_REMINDER_ROUTE, route);

            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getBroadcast(context, reqCode, fireIntent, flags);

            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    if (exactAllowed) {
                        am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                    } else {
                        am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                    }
                } else {
                    am.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                }
                kept.put(item);
                codes.put(reqCode);
                scheduled++;
            } catch (SecurityException secEx) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pi);
                    kept.put(item);
                    codes.put(reqCode);
                    scheduled++;
                }
            }
        }

        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit()
            .putString(KEY_SCHEDULED_REMINDERS, kept.toString())
            .putString(KEY_SCHEDULED_CODES, codes.toString())
            .apply();

        return scheduled;
    }

    /** 取消all。 */
    public static void cancelAll(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String rawCodes = prefs.getString(KEY_SCHEDULED_CODES, "[]");
        AlarmManager am = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (am != null) {
            try {
                JSONArray codes = new JSONArray(rawCodes);
                int flags = PendingIntent.FLAG_NO_CREATE;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    flags |= PendingIntent.FLAG_IMMUTABLE;
                }
                for (int i = 0; i < codes.length(); i++) {
                    int reqCode = codes.optInt(i, 0);
                    if (reqCode == 0) continue;
                    Intent fireIntent = new Intent(context, StudyReminderReceiver.class);
                    fireIntent.setAction(ACTION_FIRE_REMINDER);
                    PendingIntent existing = PendingIntent.getBroadcast(context, reqCode, fireIntent, flags);
                    if (existing != null) {
                        am.cancel(existing);
                        existing.cancel();
                    }
                }
            } catch (JSONException ignore) {
                // ignore malformed stored codes
            }
        }
        prefs.edit()
            .putString(KEY_SCHEDULED_REMINDERS, "[]")
            .putString(KEY_SCHEDULED_CODES, "[]")
            .apply();
    }

    /** 重新调度persisted。 */
    public static void reschedulePersisted(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_SCHEDULED_REMINDERS, "[]");
        try {
            JSONArray persisted = new JSONArray(raw);
            scheduleAll(context, persisted);
        } catch (JSONException ignore) {
            // ignore
        }
    }

    /** 获取scheduledcount。 */
    public static int getScheduledCount(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
        String raw = prefs.getString(KEY_SCHEDULED_REMINDERS, "[]");
        long nowMs = System.currentTimeMillis();
        int count = 0;
        try {
            JSONArray arr = new JSONArray(raw);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item != null && item.optLong("triggerAtMs", 0L) > nowMs) {
                    count++;
                }
            }
        } catch (JSONException ignore) {
            return 0;
        }
        return count;
    }

    /** 校验通知权限后构建并投递本地学习提醒通知（点击后跳转至目标路由）。 */
    public static boolean postNotification(
        Context context,
        String id,
        String kind,
        String title,
        String body,
        String route
    ) {
        ensureChannels(context);
        if (!areNotificationsGranted(context)) {
            return false;
        }

        String channelId = CHANNEL_CLASS;
        int priority = NotificationCompat.PRIORITY_HIGH;
        if ("homework".equals(kind)) {
            channelId = CHANNEL_DEADLINE;
        } else if ("review".equals(kind)) {
            channelId = CHANNEL_REVIEW;
            priority = NotificationCompat.PRIORITY_DEFAULT;
        }

        Intent openIntent = new Intent(context, MainActivity.class);
        openIntent.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
        );
        openIntent.putExtra(BackgroundRecordingService.EXTRA_OPEN_ROUTE, route);

        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            piFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        int notifId = requestCodeForId(id);
        PendingIntent contentIntent = PendingIntent.getActivity(context, notifId, openIntent, piFlags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setPriority(priority)
            .setAutoCancel(true)
            .setContentIntent(contentIntent);

        try {
            NotificationManagerCompat.from(context).notify(notifId, builder.build());
            return true;
        } catch (SecurityException ignore) {
            return false;
        }
    }

    /** 申请codeforid。 */
    private static int requestCodeForId(String id) {
        int h = id == null ? 17 : id.hashCode();
        return 50000 + (Math.abs(h == Integer.MIN_VALUE ? 1 : h) % 40000);
    }
}
