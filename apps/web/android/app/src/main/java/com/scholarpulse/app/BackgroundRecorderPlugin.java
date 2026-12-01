package com.scholarpulse.app;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Capacitor 插件：桥接原生 BackgroundRecordingService 前台保活录音服务。
 */
@CapacitorPlugin(name = "BackgroundRecorder")
public class BackgroundRecorderPlugin extends Plugin implements BackgroundRecordingService.ServiceEventListener {
    private static volatile BackgroundRecorderPlugin activeInstance;
    private static volatile String pendingOpenRoute;
    private static volatile String pendingOpenSessionId;

    private ActivityResultLauncher<String[]> permissionLauncher;
    private PluginCall pendingStartCall;

    /** 加载load。 */
    @Override
    public void load() {
        super.load();
        activeInstance = this;
        BackgroundRecordingService.setEventListener(this);
        permissionLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            result -> {
                PluginCall call = pendingStartCall;
                pendingStartCall = null;
                if (call == null) return;
                if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.RECORD_AUDIO)
                    != PackageManager.PERMISSION_GRANTED) {
                    call.reject("未授予麦克风权限，无法开始后台保活录音。");
                    call.release(getBridge());
                    return;
                }
                launchForegroundService(call);
                call.release(getBridge());
            }
        );
    }

    /** 处理生命周期/回调：销毁清理。 */
    @Override
    protected void handleOnDestroy() {
        if (activeInstance == this) {
            activeInstance = null;
        }
        super.handleOnDestroy();
    }

    /** 解析小组件或通知栏传入的深链路由（同时兼容 Extra 与 scholarpulse://widget URI）。 */
    public static void handleNavigationIntent(Intent intent) {
        if (intent == null) return;
        String route = intent.getStringExtra(BackgroundRecordingService.EXTRA_OPEN_ROUTE);
        if ((route == null || route.trim().isEmpty()) && intent.getData() != null) {
            android.net.Uri data = intent.getData();
            if ("scholarpulse".equals(data.getScheme()) && "widget".equals(data.getHost())) {
                String path = data.getPath();
                String query = data.getEncodedQuery();
                if (path != null && !path.isEmpty()) {
                    route = (query != null && !query.isEmpty()) ? (path + "?" + query) : path;
                }
            }
        }
        if (route == null || route.trim().isEmpty()) return;
        String sessionId = intent.getStringExtra(BackgroundRecordingService.EXTRA_SESSION_ID);
        pendingOpenRoute = route;
        pendingOpenSessionId = sessionId != null ? sessionId : "";
        BackgroundRecorderPlugin plugin = activeInstance;
        if (plugin != null) {
            JSObject payload = new JSObject();
            payload.put("route", route);
            payload.put("sessionId", pendingOpenSessionId);
            plugin.notifyListeners("openRouteRequested", payload);
        }
    }

    /** 消费并返回冷启动期间缓存的小组件/通知栏跳转路由，避免前端未就绪前丢弃点击。 */
    @PluginMethod
    public void consumePendingOpenRoute(PluginCall call) {
        JSObject out = new JSObject();
        if (pendingOpenRoute != null && !pendingOpenRoute.isEmpty()) {
            out.put("route", pendingOpenRoute);
            out.put("sessionId", pendingOpenSessionId != null ? pendingOpenSessionId : "");
            pendingOpenRoute = null;
            pendingOpenSessionId = null;
        } else {
            out.put("route", "");
            out.put("sessionId", "");
        }
        call.resolve(out);
    }

    /** 启动start。 */
    @PluginMethod
    public void start(PluginCall call) {
        Context ctx = getContext();
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.RECORD_AUDIO);
        }
        if (Build.VERSION.SDK_INT >= 33
            && ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.POST_NOTIFICATIONS);
        }

        if (!needed.isEmpty() && permissionLauncher != null) {
            if (pendingStartCall != null) {
                pendingStartCall.release(getBridge());
                pendingStartCall = null;
            }
            call.setKeepAlive(true);
            pendingStartCall = call;
            permissionLauncher.launch(needed.toArray(new String[0]));
            return;
        }

        if (ContextCompat.checkSelfPermission(ctx, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            call.reject("未授予麦克风权限，无法开始后台保活录音。");
            return;
        }

        launchForegroundService(call);
    }

    /** 处理launchforegroundservice。 */
    private void launchForegroundService(PluginCall call) {
        Context ctx = getContext();
        String sessionId = call.getString("sessionId", "");
        String courseName = call.getString("courseName", "当前课堂");
        String sessionTitle = call.getString("sessionTitle", "课堂录音");
        long offsetMs = call.getData() != null ? Math.max(0L, call.getData().optLong("offsetMs", 0L)) : 0L;

        Intent intent = new Intent(ctx, BackgroundRecordingService.class);
        intent.setAction(BackgroundRecordingService.ACTION_START);
        intent.putExtra(BackgroundRecordingService.EXTRA_SESSION_ID, sessionId);
        intent.putExtra(BackgroundRecordingService.EXTRA_COURSE_NAME, courseName);
        intent.putExtra(BackgroundRecordingService.EXTRA_SESSION_TITLE, sessionTitle);
        intent.putExtra(BackgroundRecordingService.EXTRA_OFFSET_MS, offsetMs);
        ContextCompat.startForegroundService(ctx, intent);

        boolean notificationsGranted = Build.VERSION.SDK_INT < 33
            || ContextCompat.checkSelfPermission(ctx, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;

        JSObject out = new JSObject();
        out.put("started", true);
        out.put("sessionId", sessionId);
        out.put("notificationsGranted", notificationsGranted);
        call.resolve(out);
    }

    /** 停止stop。 */
    @PluginMethod
    public void stop(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, BackgroundRecordingService.class);
        intent.setAction(BackgroundRecordingService.ACTION_STOP);
        ctx.startService(intent);
        call.resolve(new JSObject().put("stopping", true));
    }

    /** 标记课堂疑问点。 */
    @PluginMethod
    public void markDoubt(PluginCall call) {
        if (!BackgroundRecordingService.isActive()) {
            call.resolve(new JSObject().put("marked", false));
            return;
        }
        String label = call.getString("label", "课堂疑问");
        Intent intent = new Intent(getContext(), BackgroundRecordingService.class);
        intent.setAction(BackgroundRecordingService.ACTION_MARK_DOUBT);
        intent.putExtra(BackgroundRecordingService.EXTRA_DOUBT_LABEL, label);
        getContext().startService(intent);
        call.resolve(new JSObject().put("marked", true));
    }

    /** 获取状态。 */
    @PluginMethod
    public void getStatus(PluginCall call) {
        JSONObject snap = BackgroundRecordingService.buildStatusSnapshot(getContext());
        JSObject out = toJSObject(snap);
        if (pendingOpenRoute != null && !pendingOpenRoute.isEmpty()) {
            out.put("pendingOpenRoute", pendingOpenRoute);
            out.put("pendingOpenSessionId", pendingOpenSessionId != null ? pendingOpenSessionId : "");
            pendingOpenRoute = null;
            pendingOpenSessionId = null;
        }
        call.resolve(out);
    }

    /** 处理drain待处理。 */
    @PluginMethod
    public void drainPending(PluginCall call) {
        JSONArray segments = BackgroundRecordingService.drainPendingSegments(getContext());
        JSONArray doubts = BackgroundRecordingService.drainPendingDoubts(getContext());
        JSObject out = new JSObject();
        out.put("segments", toJSArray(segments));
        out.put("doubts", toJSArray(doubts));
        call.resolve(out);
    }

    /** 删除segment文件。 */
    @PluginMethod
    public void deleteSegmentFile(PluginCall call) {
        String filePath = call.getString("filePath", "");
        boolean deleted = BackgroundRecordingService.deleteCachedFile(getContext(), filePath);
        call.resolve(new JSObject().put("deleted", deleted));
    }

    /** 生命周期/回调：tick。 */
    @Override
    public void onTick(String sessionId, long elapsedMs, double amplitude, int doubtCount) {
        JSObject data = new JSObject();
        data.put("sessionId", sessionId);
        data.put("elapsedMs", elapsedMs);
        data.put("amplitude", amplitude);
        data.put("doubtCount", doubtCount);
        notifyListeners("recordingTick", data);
    }

    /** 生命周期/回调：课堂疑问点marked。 */
    @Override
    public void onDoubtMarked(String sessionId, long atMs, long createdAtMs, String label, int doubtCount) {
        JSObject data = new JSObject();
        data.put("sessionId", sessionId);
        data.put("atMs", atMs);
        data.put("createdAtMs", createdAtMs);
        data.put("label", label);
        data.put("doubtCount", doubtCount);
        notifyListeners("doubtMarked", data);
    }

    /** 生命周期/回调：segmentready。 */
    @Override
    public void onSegmentReady(JSONObject segmentJson) {
        notifyListeners("segmentReady", toJSObject(segmentJson));
    }

    /** 生命周期/回调：stopped。 */
    @Override
    public void onStopped(String sessionId, long totalDurationMs, JSONArray segments, JSONArray doubts, String reason) {
        JSObject data = new JSObject();
        data.put("sessionId", sessionId);
        data.put("totalDurationMs", totalDurationMs);
        data.put("segments", toJSArray(segments));
        data.put("doubts", toJSArray(doubts));
        data.put("reason", reason);
        notifyListeners("recordingStopped", data);
    }

    /** 生命周期/回调：错误。 */
    @Override
    public void onError(String sessionId, String message) {
        JSObject data = new JSObject();
        data.put("sessionId", sessionId);
        data.put("message", message);
        notifyListeners("recordingError", data);
    }

    /** 处理tojsobject。 */
    private static JSObject toJSObject(JSONObject src) {
        try {
            return JSObject.fromJSONObject(src);
        } catch (JSONException ignore) {
            return new JSObject();
        }
    }

    /** 处理tojsarray。 */
    private static JSArray toJSArray(JSONArray src) {
        try {
            return new JSArray(src.toString());
        } catch (JSONException ignore) {
            return new JSArray();
        }
    }
}
