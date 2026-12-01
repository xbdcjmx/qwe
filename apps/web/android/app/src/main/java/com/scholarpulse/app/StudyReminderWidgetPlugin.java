package com.scholarpulse.app;

import android.Manifest;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Capacitor 插件：桥接原生上课/截止/复习定时提醒（AlarmManager）与安卓桌面小组件（AppWidget）。
 */
@CapacitorPlugin(name = "StudyReminderWidget")
public class StudyReminderWidgetPlugin extends Plugin {
    private ActivityResultLauncher<String> notifPermLauncher;
    private PluginCall pendingPermCall;

    /** 加载load。 */
    @Override
    public void load() {
        super.load();
        StudyReminderReceiver.ensureChannels(getContext());
        notifPermLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.RequestPermission(),
            granted -> {
                PluginCall call = pendingPermCall;
                pendingPermCall = null;
                if (call == null) return;
                JSObject ret = new JSObject();
                ret.put("granted", Boolean.TRUE.equals(granted) || StudyReminderReceiver.areNotificationsGranted(getContext()));
                call.resolve(ret);
                call.release(getBridge());
            }
        );
    }

    /** 获取状态。 */
    @PluginMethod
    public void getStatus(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        ret.put("notificationsGranted", StudyReminderReceiver.areNotificationsGranted(ctx));
        ret.put("exactAlarmAllowed", StudyReminderReceiver.canScheduleExact(ctx));
        ret.put("scheduledCount", StudyReminderReceiver.getScheduledCount(ctx));
        ret.put("widgetCount", ScholarPulseWidgetProvider.getActiveWidgetCount(ctx));
        boolean pinSupported = false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            pinSupported = mgr != null && mgr.isRequestPinAppWidgetSupported();
        }
        ret.put("pinWidgetSupported", pinSupported);
        call.resolve(ret);
    }

    /** 申请常驻通知栏系统权限。 */
    @PluginMethod
    public void requestNotificationPermission(PluginCall call) {
        Context ctx = getContext();
        if (StudyReminderReceiver.areNotificationsGranted(ctx) || Build.VERSION.SDK_INT < 33) {
            JSObject ret = new JSObject();
            ret.put("granted", StudyReminderReceiver.areNotificationsGranted(ctx));
            call.resolve(ret);
            return;
        }
        if (notifPermLauncher != null) {
            if (pendingPermCall != null) {
                pendingPermCall.release(getBridge());
                pendingPermCall = null;
            }
            call.setKeepAlive(true);
            pendingPermCall = call;
            notifPermLauncher.launch(Manifest.permission.POST_NOTIFICATIONS);
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", false);
        call.resolve(ret);
    }

    /** 同步学习提醒列表。 */
    @PluginMethod
    public void syncReminders(PluginCall call) {
        Context ctx = getContext();
        JSArray arr = call.getArray("reminders");
        JSONArray raw = arr != null ? arr : new JSONArray();
        int count = StudyReminderReceiver.scheduleAll(ctx, raw);
        JSObject ret = new JSObject();
        ret.put("scheduledCount", count);
        ret.put("notificationsGranted", StudyReminderReceiver.areNotificationsGranted(ctx));
        ret.put("exactAlarmAllowed", StudyReminderReceiver.canScheduleExact(ctx));
        call.resolve(ret);
    }

    /** 取消all学习提醒列表。 */
    @PluginMethod
    public void cancelAllReminders(PluginCall call) {
        StudyReminderReceiver.cancelAll(getContext());
        JSObject ret = new JSObject();
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    /** 发送test常驻通知栏。 */
    @PluginMethod
    public void sendTestNotification(PluginCall call) {
        Context ctx = getContext();
        String title = call.getString("title", "智脉笔记 · 提醒测试成功");
        String body = call.getString("body", "上课前与作业截止前将按你的设置准时通知，点击即可一键进入课堂。");
        String route = call.getString("route", "/");
        boolean posted = StudyReminderReceiver.postNotification(
            ctx,
            "sp-test-" + System.currentTimeMillis(),
            "class",
            title,
            body,
            route
        );
        JSObject ret = new JSObject();
        ret.put("posted", posted);
        ret.put("notificationsGranted", StudyReminderReceiver.areNotificationsGranted(ctx));
        call.resolve(ret);
    }

    /** 更新安卓桌面小组件并保存后端刷新地址与鉴权令牌。 */
    @PluginMethod
    public void updateWidget(PluginCall call) {
        Context ctx = getContext();
        JSObject snapshot = call.getObject("snapshot");
        JSONObject raw = snapshot != null ? snapshot : new JSONObject();
        String apiBaseUrl = call.getString("apiBaseUrl", null);
        String authToken = call.getString("authToken", null);
        ScholarPulseWidgetProvider.saveSnapshotAndUpdate(ctx, raw, apiBaseUrl, authToken);
        JSObject ret = new JSObject();
        ret.put("updated", true);
        ret.put("widgetCount", ScholarPulseWidgetProvider.getActiveWidgetCount(ctx));
        call.resolve(ret);
    }

    /** 申请固定添加安卓桌面小组件，添加成功后自动触发一次数据填充。 */
    @PluginMethod
    public void requestPinWidget(PluginCall call) {
        Context ctx = getContext();
        JSObject ret = new JSObject();
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            ret.put("supported", false);
            ret.put("requested", false);
            call.resolve(ret);
            return;
        }
        AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
        if (mgr == null || !mgr.isRequestPinAppWidgetSupported()) {
            ret.put("supported", false);
            ret.put("requested", false);
            call.resolve(ret);
            return;
        }
        ComponentName provider = new ComponentName(ctx, ScholarPulseWidgetProvider.class);
        Intent pinnedIntent = new Intent(ctx, ScholarPulseWidgetProvider.class);
        pinnedIntent.setAction(ScholarPulseWidgetProvider.ACTION_WIDGET_PINNED);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent successCallback = PendingIntent.getBroadcast(ctx, 61010, pinnedIntent, flags);
        boolean requested = mgr.requestPinAppWidget(provider, null, successCallback);
        ret.put("supported", true);
        ret.put("requested", requested);
        call.resolve(ret);
    }
}
