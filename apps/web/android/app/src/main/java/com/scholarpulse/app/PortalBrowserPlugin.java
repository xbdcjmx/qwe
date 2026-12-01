package com.scholarpulse.app;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONException;

@CapacitorPlugin(name = "PortalBrowser")
public class PortalBrowserPlugin extends Plugin {
    private static final String PERM_PREFS = "sp_device_perm_prefs";
    private ActivityResultLauncher<String[]> devicePermLauncher;
    private PluginCall pendingPermCall;

    /** 加载load。 */
    @Override
    public void load() {
        super.load();
        devicePermLauncher = bridge.registerForActivityResult(
            new ActivityResultContracts.RequestMultiplePermissions(),
            result -> resolvePendingPermissionCall()
        );
    }

    /** 打开open。 */
    @PluginMethod
    public void open(PluginCall call) {
        Intent intent = buildPortalIntent(call, false);
        if (intent == null) return;
        getActivity().startActivity(intent);
        call.resolve();
    }

    /** 处理collectfrom教务门户。 */
    @PluginMethod
    public void collectFromPortal(PluginCall call) {
        Intent intent = buildPortalIntent(call, true);
        if (intent == null) return;
        startActivityForResult(call, intent, "portalResult");
    }

    /** 检查devicepermissions。 */
    @PluginMethod
    public void checkDevicePermissions(PluginCall call) {
        call.resolve(buildPermissionSnapshot());
    }

    /** 申请devicepermissions。 */
    @PluginMethod
    public void requestDevicePermissions(PluginCall call) {
        List<String> requestedScopes = readRequestedScopes(call);
        String[] perms = permissionsForScopes(requestedScopes);
        if (perms.length == 0 || devicePermLauncher == null) {
            call.resolve(buildPermissionSnapshot());
            return;
        }

        SharedPreferences prefs = getContext().getSharedPreferences(PERM_PREFS, Context.MODE_PRIVATE);
        SharedPreferences.Editor editor = prefs.edit();
        List<String> missing = new ArrayList<>();
        for (String perm : perms) {
            editor.putBoolean(perm, true);
            if (ContextCompat.checkSelfPermission(getContext(), perm) != PackageManager.PERMISSION_GRANTED) {
                missing.add(perm);
            }
        }
        editor.apply();

        if (missing.isEmpty()) {
            call.resolve(buildPermissionSnapshot());
            return;
        }

        if (pendingPermCall != null) {
            pendingPermCall.release(getBridge());
            pendingPermCall = null;
        }
        call.setKeepAlive(true);
        pendingPermCall = call;
        devicePermLauncher.launch(missing.toArray(new String[0]));
    }

    /** 打开appsettings。 */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null)
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getActivity().startActivity(intent);
        call.resolve(new JSObject().put("opened", true));
    }

    /** 解析待处理系统权限call。 */
    private void resolvePendingPermissionCall() {
        PluginCall call = pendingPermCall;
        pendingPermCall = null;
        if (call == null) return;
        call.resolve(buildPermissionSnapshot());
        call.release(getBridge());
    }

    /** 读取requestedscopes。 */
    private List<String> readRequestedScopes(PluginCall call) {
        List<String> scopes = new ArrayList<>();
        JSArray arr = call.getArray("scopes");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                try {
                    String s = arr.getString(i);
                    if (s != null && !s.trim().isEmpty()) {
                        scopes.add(s.trim());
                    }
                } catch (JSONException ignore) {
                    // skip non-string items
                }
            }
        }
        if (scopes.isEmpty()) {
            scopes.add("microphone");
            scopes.add("camera");
            scopes.add("photos");
            scopes.add("audioFiles");
            scopes.add("notifications");
        }
        return scopes;
    }

    /** 处理permissionsforscopes。 */
    private String[] permissionsForScopes(List<String> scopes) {
        Set<String> perms = new LinkedHashSet<>();
        for (String scope : scopes) {
            switch (scope) {
                case "microphone":
                    perms.add(Manifest.permission.RECORD_AUDIO);
                    break;
                case "camera":
                    perms.add(Manifest.permission.CAMERA);
                    break;
                case "photos":
                    if (Build.VERSION.SDK_INT >= 33) {
                        perms.add(Manifest.permission.READ_MEDIA_IMAGES);
                        if (Build.VERSION.SDK_INT >= 34) {
                            perms.add("android.permission.READ_MEDIA_VISUAL_USER_SELECTED");
                        }
                    } else {
                        perms.add(Manifest.permission.READ_EXTERNAL_STORAGE);
                    }
                    break;
                case "audioFiles":
                    if (Build.VERSION.SDK_INT >= 33) {
                        perms.add(Manifest.permission.READ_MEDIA_AUDIO);
                    } else {
                        perms.add(Manifest.permission.READ_EXTERNAL_STORAGE);
                    }
                    break;
                case "notifications":
                    if (Build.VERSION.SDK_INT >= 33) {
                        perms.add(Manifest.permission.POST_NOTIFICATIONS);
                    }
                    break;
                default:
                    break;
            }
        }
        return perms.toArray(new String[0]);
    }

    /** 处理single系统权限状态数据。 */
    private String singlePermissionState(String perm) {
        Context ctx = getContext();
        if (ContextCompat.checkSelfPermission(ctx, perm) == PackageManager.PERMISSION_GRANTED) {
            return "granted";
        }
        SharedPreferences prefs = ctx.getSharedPreferences(PERM_PREFS, Context.MODE_PRIVATE);
        boolean askedBefore = prefs.getBoolean(perm, false);
        Activity activity = getActivity();
        if (askedBefore && activity != null && !ActivityCompat.shouldShowRequestPermissionRationale(activity, perm)) {
            return "denied";
        }
        return "prompt";
    }

    /** 处理photos系统权限状态数据。 */
    private String photosPermissionState() {
        if (Build.VERSION.SDK_INT >= 33) {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED) {
                return "granted";
            }
            if (
                Build.VERSION.SDK_INT >= 34 &&
                ContextCompat.checkSelfPermission(getContext(), "android.permission.READ_MEDIA_VISUAL_USER_SELECTED") == PackageManager.PERMISSION_GRANTED
            ) {
                return "limited";
            }
            return singlePermissionState(Manifest.permission.READ_MEDIA_IMAGES);
        }
        return singlePermissionState(Manifest.permission.READ_EXTERNAL_STORAGE);
    }

    /** 处理音频采集files系统权限状态数据。 */
    private String audioFilesPermissionState() {
        if (Build.VERSION.SDK_INT >= 33) {
            return singlePermissionState(Manifest.permission.READ_MEDIA_AUDIO);
        }
        return singlePermissionState(Manifest.permission.READ_EXTERNAL_STORAGE);
    }

    /** 处理notifications系统权限状态数据。 */
    private String notificationsPermissionState() {
        if (Build.VERSION.SDK_INT >= 33) {
            return singlePermissionState(Manifest.permission.POST_NOTIFICATIONS);
        }
        return "granted";
    }

    /** 构建系统权限snapshot。 */
    private JSObject buildPermissionSnapshot() {
        JSObject out = new JSObject();
        out.put("platform", "android");
        out.put("sdkInt", Build.VERSION.SDK_INT);
        out.put("microphone", singlePermissionState(Manifest.permission.RECORD_AUDIO));
        out.put("camera", singlePermissionState(Manifest.permission.CAMERA));
        out.put("photos", photosPermissionState());
        out.put("audioFiles", audioFilesPermissionState());
        out.put("notifications", notificationsPermissionState());
        return out;
    }

    /** 构建教务门户系统意图。 */
    private Intent buildPortalIntent(PluginCall call, boolean timetableMode) {
        Uri uri = parseUrl(call);
        if (uri == null) return null;
        Intent intent = new Intent(getActivity(), PortalBrowserActivity.class).setData(uri);
        intent.putExtra(PortalBrowserActivity.EXTRA_TIMETABLE, timetableMode);
        String uaMode = call.getString("userAgentMode", "desktop");
        String customUa = call.getString("customUserAgent", "");
        String title = call.getString("title", "");
        String systemType = call.getString("systemType", "generic");
        intent.putExtra(PortalBrowserActivity.EXTRA_UA_MODE, uaMode);
        intent.putExtra(PortalBrowserActivity.EXTRA_CUSTOM_UA, customUa);
        intent.putExtra(PortalBrowserActivity.EXTRA_TITLE, title);
        intent.putExtra(PortalBrowserActivity.EXTRA_SYSTEM_TYPE, systemType);
        return intent;
    }

    /** 处理教务门户回调结果。 */
    @ActivityCallback
    private void portalResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK) {
            call.reject("已取消课表采集");
            return;
        }
        Intent data = result.getData();
        String payload = data != null ? data.getStringExtra(PortalBrowserActivity.EXTRA_TIMETABLE) : null;
        call.resolve(new JSObject().put("payload", payload == null ? "" : payload));
    }

    /** 解析网址。 */
    private Uri parseUrl(PluginCall call) {
        String raw = call.getString("url", "");
        Uri uri = Uri.parse(raw == null ? "" : raw.trim());
        String scheme = uri.getScheme();
        if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
            call.reject("仅支持 http 或 https 教务系统网址");
            return null;
        }
        if (uri.getUserInfo() != null && !uri.getUserInfo().isEmpty()) {
            call.reject("网址中不可包含账号或密码凭据");
            return null;
        }
        return uri;
    }
}
