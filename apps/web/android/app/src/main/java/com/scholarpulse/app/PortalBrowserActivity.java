package com.scholarpulse.app;

import android.annotation.SuppressLint;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.os.Message;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.text.InputType;
import android.text.TextUtils;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.JsResult;
import android.webkit.SslErrorHandler;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONObject;

public class PortalBrowserActivity extends AppCompatActivity {
    public static final String EXTRA_TIMETABLE = "scholarpulse.TIMETABLE";
    public static final String EXTRA_UA_MODE = "scholarpulse.UA_MODE";
    public static final String EXTRA_CUSTOM_UA = "scholarpulse.CUSTOM_UA";
    public static final String EXTRA_TITLE = "scholarpulse.TITLE";
    public static final String EXTRA_SYSTEM_TYPE = "scholarpulse.SYSTEM_TYPE";

    private static final String DESKTOP_UA =
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36";
    private static final String MOBILE_UA =
        "Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36";
    private static final String VAULT_PREFS = "sp_portal_vault_v1";
    private static final String KEYSTORE_ALIAS = "sp_portal_vault_aes";

    private WebView browser;
    private ProgressBar progress;
    private TextView titleView;
    private Button uaButton;
    private String uaMode = "desktop";
    private String customUa = "";
    private final Set<String> sslApprovedHosts = new HashSet<>();
    private float currentZoom = 1.0f;

    /** 生命周期/回调：创建初始化。 */
    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boolean isNight =
            (getResources().getConfiguration().uiMode
                    & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                == android.content.res.Configuration.UI_MODE_NIGHT_YES;
        int canvasColor = isNight ? 0xFF0F172A : 0xFFF8FAFC;
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(canvasColor));
        androidx.core.view.WindowInsetsControllerCompat insetsCtrl =
            androidx.core.view.WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        if (insetsCtrl != null) {
            insetsCtrl.setAppearanceLightStatusBars(!isNight);
            insetsCtrl.setAppearanceLightNavigationBars(!isNight);
        }

        Uri initial = getIntent().getData();
        if (!isHttpUrl(initial)) {
            finish();
            return;
        }
        String passedMode = getIntent().getStringExtra(EXTRA_UA_MODE);
        if (passedMode != null && !passedMode.isEmpty()) {
            uaMode = passedMode;
        }
        String passedCustom = getIntent().getStringExtra(EXTRA_CUSTOM_UA);
        if (passedCustom != null) {
            customUa = passedCustom;
        }
        String fallbackTitle = getIntent().getStringExtra(EXTRA_TITLE);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.WHITE);

        // Top Bar
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(0xFFF8FAFC);
        int pad = dp(8);
        topBar.setPadding(pad, pad, pad, pad);

        titleView = new TextView(this);
        titleView.setSingleLine(true);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleView.setTextColor(0xFF0F172A);
        titleView.setTextSize(14);
        titleView.setTypeface(null, Typeface.BOLD);
        titleView.setText(fallbackTitle != null && !fallbackTitle.isEmpty() ? fallbackTitle : initial.getHost());

        topBar.addView(makeTopBtn("← 返回", v -> {
            if (browser.canGoBack()) browser.goBack();
            else finish();
        }));
        topBar.addView(titleView, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        uaButton = makeTopBtn(uaLabel(), v -> toggleUserAgent());
        topBar.addView(uaButton);
        topBar.addView(makeTopBtn("网址?", v -> showUrlCorrectionDialog()));
        topBar.addView(makeTopBtn("关闭", v -> finish()));

        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal);
        progress.setMax(100);
        progress.setVisibility(View.GONE);

        browser = new WebView(this);
        configureWebView(browser);

        root.addView(topBar);
        root.addView(progress, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(3)));
        root.addView(browser, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));

        // Bottom 5-Key Floating Action Bar
        if (getIntent().getBooleanExtra(EXTRA_TIMETABLE, false)) {
            LinearLayout bottomBar = new LinearLayout(this);
            bottomBar.setOrientation(LinearLayout.HORIZONTAL);
            bottomBar.setGravity(Gravity.CENTER_VERTICAL);
            bottomBar.setBackgroundColor(0xFFF8FAFC);
            bottomBar.setPadding(dp(6), dp(8), dp(6), dp(8));

            bottomBar.addView(makeBottomBtn("页面缩小", false, v -> applyZoom(-0.15f)));
            bottomBar.addView(makeBottomBtn("页面放大", false, v -> applyZoom(0.15f)));
            bottomBar.addView(makeBottomBtn("识别导课", true, this::collectTimetable));
            bottomBar.addView(makeBottomBtn("快速填充", false, v -> openCredentialVaultDialog()));
            bottomBar.addView(makeBottomBtn("帮助教程", false, v -> showHelpDialog()));

            root.addView(bottomBar, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        }

        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> {
            androidx.core.graphics.Insets safeTop = insets.getInsets(
                WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout());
            androidx.core.graphics.Insets nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
            androidx.core.graphics.Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
            view.setBackgroundColor(0xFFF8FAFC);
            view.setPadding(
                Math.max(safeTop.left, nav.left),
                safeTop.top,
                Math.max(safeTop.right, nav.right),
                Math.max(nav.bottom, ime.bottom)
            );
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(root);
        setContentView(root);

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            /** 处理生命周期/回调：返回键按压事件。 */
            @Override
            public void handleOnBackPressed() {
                if (browser.canGoBack()) browser.goBack();
                else finish();
            }
        });

        if (savedInstanceState != null) browser.restoreState(savedInstanceState);
        if (browser.getUrl() == null) browser.loadUrl(initial.toString());
    }

    /** 处理configurewebview。 */
    @SuppressLint("SetJavaScriptEnabled")
    private void configureWebView(WebView webView) {
        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setSupportMultipleWindows(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportZoom(true);
        settings.setBuiltInZoomControls(true);
        settings.setDisplayZoomControls(false);
        settings.setLoadWithOverviewMode(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        applyUserAgentSettings(settings);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.setWebChromeClient(new WebChromeClient() {
            /** 生命周期/回调：加载进度changed。 */
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progress.setVisibility(newProgress < 100 ? View.VISIBLE : View.GONE);
                progress.setProgress(newProgress);
            }

            /** 生命周期/回调：receivedtitle。 */
            @Override
            public void onReceivedTitle(WebView view, String title) {
                if (title != null && !title.trim().isEmpty()) {
                    titleView.setText(title.trim());
                }
            }

            /** 生命周期/回调：创建初始化window。 */
            @Override
            public boolean onCreateWindow(WebView view, boolean isDialog, boolean isUserGesture, Message resultMsg) {
                if (resultMsg == null || !(resultMsg.obj instanceof WebView.WebViewTransport)) {
                    return false;
                }
                WebView child = new WebView(view.getContext());
                child.setWebViewClient(new WebViewClient() {
                    /** 处理shouldoverride网址loading。 */
                    @Override
                    public boolean shouldOverrideUrlLoading(WebView childView, WebResourceRequest request) {
                        Uri target = request.getUrl();
                        if (isHttpUrl(target)) {
                            browser.loadUrl(target.toString());
                        }
                        return true;
                    }
                });
                WebView.WebViewTransport transport = (WebView.WebViewTransport) resultMsg.obj;
                transport.setWebView(child);
                resultMsg.sendToTarget();
                return true;
            }

            /** 生命周期/回调：JavaScript交互弹窗提示。 */
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(PortalBrowserActivity.this)
                    .setTitle("页面提示")
                    .setMessage(message != null ? message : "")
                    .setPositiveButton("确定", (d, w) -> result.confirm())
                    .setOnCancelListener(d -> result.cancel())
                    .show();
                return true;
            }

            /** 生命周期/回调：JavaScript交互确认弹窗。 */
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                new AlertDialog.Builder(PortalBrowserActivity.this)
                    .setTitle("页面确认")
                    .setMessage(message != null ? message : "")
                    .setPositiveButton("确定", (d, w) -> result.confirm())
                    .setNegativeButton("取消", (d, w) -> result.cancel())
                    .setOnCancelListener(d -> result.cancel())
                    .show();
                return true;
            }
        });

        webView.setWebViewClient(new WebViewClient() {
            /** 处理shouldoverride网址loading。 */
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri target = request.getUrl();
                if (isHttpUrl(target)) return false;
                String scheme = target != null && target.getScheme() != null
                    ? target.getScheme().toLowerCase(Locale.ROOT)
                    : "";
                // 拦截危险协议，防止外部教务页面探测本地文件或触发任意脚本
                if (scheme.isEmpty() || "file".equals(scheme) || "content".equals(scheme)
                    || "javascript".equals(scheme) || "data".equals(scheme) || "intent".equals(scheme)) {
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, target));
                } catch (Exception ignored) {}
                return true;
            }

            /** 生命周期/回调：receivedSSL证书错误。 */
            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                String urlStr = error != null ? error.getUrl() : "";
                String host = "";
                try {
                    host = Uri.parse(urlStr).getHost();
                } catch (Exception ignored) {}
                String normalizedHost = host != null ? host.toLowerCase(Locale.ROOT) : "";
                if (!normalizedHost.isEmpty() && sslApprovedHosts.contains(normalizedHost)) {
                    handler.proceed();
                    return;
                }
                new AlertDialog.Builder(PortalBrowserActivity.this)
                    .setTitle("校园站点证书安全提示")
                    .setMessage("服务器证书未能通过系统根证书校验（部分高校内网/自签证书常见）。是否确认继续访问 " + (normalizedHost.isEmpty() ? urlStr : normalizedHost) + "？")
                    .setPositiveButton("信任并继续", (d, w) -> {
                        if (!normalizedHost.isEmpty()) sslApprovedHosts.add(normalizedHost);
                        handler.proceed();
                    })
                    .setNegativeButton("停止加载", (d, w) -> handler.cancel())
                    .setOnCancelListener(d -> handler.cancel())
                    .show();
            }

            /** 生命周期/回调：主框架网络加载失败时提示用户核对地址或切换 UA。 */
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request != null && request.isForMainFrame()) {
                    Toast.makeText(
                        PortalBrowserActivity.this,
                        "页面加载受阻，可点击「手机/电脑UA」或右上角「网址有误?」核对",
                        Toast.LENGTH_LONG
                    ).show();
                }
            }

            /** 生命周期/回调：receivedHTTP响应错误。 */
            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (request != null && request.isForMainFrame() && errorResponse != null && errorResponse.getStatusCode() >= 500) {
                    Toast.makeText(
                        PortalBrowserActivity.this,
                        "教务系统返回 HTTP " + errorResponse.getStatusCode() + "，请稍后重试",
                        Toast.LENGTH_SHORT
                    ).show();
                }
            }

            /** 生命周期/回调：页面加载完成。 */
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                CookieManager.getInstance().flush();
                String t = view.getTitle();
                if (t != null && !t.trim().isEmpty()) titleView.setText(t.trim());
                view.evaluateJavascript(readRawScript(R.raw.portal_timetable), null);
                applyZoomCss();
            }
        });
    }

    /** 应用useragentsettings。 */
    private void applyUserAgentSettings(WebSettings settings) {
        if ("mobile".equals(uaMode)) {
            settings.setUserAgentString(MOBILE_UA);
            settings.setUseWideViewPort(false);
        } else if ("custom".equals(uaMode) && customUa != null && !customUa.trim().isEmpty()) {
            settings.setUserAgentString(customUa.trim());
            settings.setUseWideViewPort(true);
        } else {
            settings.setUserAgentString(DESKTOP_UA);
            settings.setUseWideViewPort(true);
        }
    }

    /** 处理User-Agent标识label。 */
    private String uaLabel() {
        if ("mobile".equals(uaMode)) return "手机UA";
        if ("custom".equals(uaMode)) return "自定义UA";
        return "电脑UA";
    }

    private void toggleUserAgent() {
        uaMode = "mobile".equals(uaMode) ? "desktop" : "mobile";
        applyUserAgentSettings(browser.getSettings());
        uaButton.setText(uaLabel());
        browser.reload();
        Toast.makeText(this, "已切换为" + uaLabel(), Toast.LENGTH_SHORT).show();
    }

    private void applyZoom(float delta) {
        currentZoom = Math.max(0.4f, Math.min(2.0f, currentZoom + delta));
        applyZoomCss();
        Toast.makeText(this, String.format(Locale.US, "缩放 %.0f%%", currentZoom * 100f), Toast.LENGTH_SHORT).show();
    }

    private void applyZoomCss() {
        String z = String.format(Locale.US, "%.2f", currentZoom);
        browser.evaluateJavascript("if(document.body){document.body.style.zoom='" + z + "';}", null);
    }

    /** 处理collecttimetable。 */
    private void collectTimetable(View button) {
        button.setEnabled(false);
        String hookScript = readRawScript(R.raw.portal_timetable);
        browser.evaluateJavascript(
            hookScript + "; window.__scholarpulseCollectTimetable ? window.__scholarpulseCollectTimetable() : ''",
            value -> {
                button.setEnabled(true);
                String payload = decodeJsString(value);
                if (payload.trim().isEmpty()) {
                    Toast.makeText(this, "未采集到课表结构，请确认已打开「我的课表」页面", Toast.LENGTH_LONG).show();
                    return;
                }
                setResult(RESULT_OK, new Intent().putExtra(EXTRA_TIMETABLE, payload));
                finish();
            }
        );
    }

    /** 展示网址correctiondialog。 */
    private void showUrlCorrectionDialog() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(12), dp(20), dp(4));

        EditText urlInput = new EditText(this);
        urlInput.setHint("输入新的教务系统网址 (https://...)");
        urlInput.setText(browser.getUrl() != null ? browser.getUrl() : "");
        urlInput.setSingleLine(true);
        box.addView(urlInput);

        new AlertDialog.Builder(this)
            .setTitle("网址纠错与缓存管理")
            .setMessage("若当前学校入口失效或页面白屏，可直接输入正确教务网址加载，或清除页面缓存后重试。")
            .setView(box)
            .setPositiveButton("加载新网址", (d, w) -> {
                String raw = urlInput.getText().toString().trim();
                Uri parsed = Uri.parse(raw);
                if (!isHttpUrl(parsed)) {
                    Toast.makeText(this, "请输入有效的 http:// 或 https:// 网址（不可含凭据）", Toast.LENGTH_SHORT).show();
                    return;
                }
                browser.loadUrl(parsed.toString());
            })
            .setNeutralButton("清除Cookie缓存", (d, w) -> {
                CookieManager.getInstance().removeAllCookies(null);
                CookieManager.getInstance().flush();
                browser.clearCache(true);
                browser.reload();
                Toast.makeText(this, "已清除页面缓存与 Cookie", Toast.LENGTH_SHORT).show();
            })
            .setNegativeButton("取消", null)
            .show();
    }

    private void showHelpDialog() {
        new AlertDialog.Builder(this)
            .setTitle("导课帮助教程")
            .setMessage(
                "1. 在内置浏览器中登录教务门户，进入「个人课表 / 本学期课表」页面。\n\n" +
                "2. 如遇到排版错乱或空白，点击顶部「电脑UA / 手机UA」切换视图。\n\n" +
                "3. 点击「快速填充」可仅在本地保存并自动填入当前站点账密，绝不上传云端。\n\n" +
                "4. 确认课表完整渲染后点击底部居中「识别导课」。"
            )
            .setPositiveButton("知道了", null)
            .show();
    }

    private void openCredentialVaultDialog() {
        String currentUrl = browser.getUrl() != null ? browser.getUrl() : "";
        Uri parsed = Uri.parse(currentUrl);
        String scope = parsed.getHost() != null ? parsed.getHost() : "default-portal";

        String[] existing = loadLocalCredential(scope);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(12), dp(20), dp(4));

        EditText userEt = new EditText(this);
        userEt.setHint("学号 / 教务账号（仅本机加密保存）");
        userEt.setText(existing[0]);
        userEt.setSingleLine(true);

        EditText passEt = new EditText(this);
        passEt.setHint("教务密码（绝不上传云端）");
        passEt.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        passEt.setText(existing[1]);
        passEt.setSingleLine(true);

        box.addView(userEt);
        box.addView(passEt);

        new AlertDialog.Builder(this)
            .setTitle("快速填充账密（仅本机保存）")
            .setView(box)
            .setPositiveButton("保存并填充", (d, w) -> {
                String u = userEt.getText().toString().trim();
                String p = passEt.getText().toString();
                if (!u.isEmpty() || !p.isEmpty()) {
                    saveLocalCredential(scope, u, p);
                }
                injectCredentialFill(u, p);
            })
            .setNeutralButton("清空本机记录", (d, w) -> {
                deleteLocalCredential(scope);
                Toast.makeText(this, "已清除该站点本地保存的凭据", Toast.LENGTH_SHORT).show();
            })
            .setNegativeButton("取消", null)
            .show();
    }

    private void injectCredentialFill(String username, String password) {
        String js = "(function(){try{var u=" + JSONObject.quote(username) + ";var p=" + JSONObject.quote(password) +
            ";function fire(el,v){var desc=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value');" +
            "if(desc&&desc.set)desc.set.call(el,v);else el.value=v;" +
            "el.dispatchEvent(new Event('input',{bubbles:true}));" +
            "el.dispatchEvent(new Event('change',{bubbles:true}));}" +
            "function walk(d){var all=[].slice.call(d.querySelectorAll('input')).filter(function(el){" +
            "var t=(el.type||'text').toLowerCase();return t!=='hidden'&&t!=='submit'&&t!=='button'&&!el.disabled;});" +
            "all.filter(function(el){return (el.type||'').toLowerCase()==='password';}).forEach(function(pwd){" +
            "if(p)fire(pwd,p);var idx=all.indexOf(pwd);for(var i=idx-1;i>=0;i--){" +
            "var t=(all[i].type||'text').toLowerCase();if(t==='text'||t==='email'||t==='tel'){if(u)fire(all[i],u);break;}}});" +
            "[].slice.call(d.querySelectorAll('iframe')).forEach(function(f){try{if(f.contentDocument)walk(f.contentDocument);}catch(e){}});" +
            "}walk(document);}catch(e){}})();";
        browser.evaluateJavascript(js, null);
    }

    /** 获取or创建初始化keystorekey。 */
    private SecretKey getOrCreateKeystoreKey() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEYSTORE_ALIAS)) {
            KeyGenerator kg = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            kg.init(new KeyGenParameterSpec.Builder(KEYSTORE_ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build());
            kg.generateKey();
        }
        return (SecretKey) ks.getKey(KEYSTORE_ALIAS, null);
    }

    /** 保存localcredential。 */
    private void saveLocalCredential(String scope, String user, String pass) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("u", user);
            obj.put("p", pass);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKeystoreKey());
            byte[] iv = cipher.getIV();
            byte[] enc = cipher.doFinal(obj.toString().getBytes(StandardCharsets.UTF_8));
            SharedPreferences prefs = getSharedPreferences(VAULT_PREFS, MODE_PRIVATE);
            prefs.edit()
                .putString(scope + "_iv", Base64.encodeToString(iv, Base64.NO_WRAP))
                .putString(scope + "_ct", Base64.encodeToString(enc, Base64.NO_WRAP))
                .apply();
        } catch (Exception e) {
            Toast.makeText(this, "本机加密保存失败", Toast.LENGTH_SHORT).show();
        }
    }

    private String[] loadLocalCredential(String scope) {
        try {
            SharedPreferences prefs = getSharedPreferences(VAULT_PREFS, MODE_PRIVATE);
            String ivB64 = prefs.getString(scope + "_iv", null);
            String ctB64 = prefs.getString(scope + "_ct", null);
            if (ivB64 == null || ctB64 == null) return new String[] { "", "" };
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            GCMParameterSpec spec = new GCMParameterSpec(128, Base64.decode(ivB64, Base64.NO_WRAP));
            cipher.init(Cipher.DECRYPT_MODE, getOrCreateKeystoreKey(), spec);
            byte[] dec = cipher.doFinal(Base64.decode(ctB64, Base64.NO_WRAP));
            JSONObject obj = new JSONObject(new String(dec, StandardCharsets.UTF_8));
            return new String[] { obj.optString("u", ""), obj.optString("p", "") };
        } catch (Exception e) {
            return new String[] { "", "" };
        }
    }

    /** 删除localcredential。 */
    private void deleteLocalCredential(String scope) {
        SharedPreferences prefs = getSharedPreferences(VAULT_PREFS, MODE_PRIVATE);
        prefs.edit().remove(scope + "_iv").remove(scope + "_ct").apply();
    }

    /** 生成topbtn。 */
    private Button makeTopBtn(String label, View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(12);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        b.setPadding(dp(8), dp(4), dp(8), dp(4));
        b.setOnClickListener(listener);
        return b;
    }

    /** 生成bottombtn。 */
    private Button makeBottomBtn(String label, boolean primary, View.OnClickListener listener) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(12);
        b.setMinWidth(0);
        b.setMinimumWidth(0);
        if (primary) {
            b.setBackgroundColor(0xFF0EA5E9);
            b.setTextColor(Color.WHITE);
            b.setTypeface(null, Typeface.BOLD);
        }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
            0, LinearLayout.LayoutParams.WRAP_CONTENT, primary ? 1.4f : 1.0f);
        lp.setMargins(dp(3), 0, dp(3), 0);
        b.setLayoutParams(lp);
        b.setOnClickListener(listener);
        return b;
    }

    /** 生命周期/回调：保存instance状态数据。 */
    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        if (browser != null) browser.saveState(outState);
    }

    /** 判断是否HTTP响应网址。 */
    private static boolean isHttpUrl(Uri uri) {
        if (uri == null) return false;
        String s = uri.getScheme();
        boolean validScheme = "http".equalsIgnoreCase(s) || "https".equalsIgnoreCase(s);
        boolean noCreds = uri.getUserInfo() == null || uri.getUserInfo().isEmpty();
        return validScheme && noCreds;
    }

    /** 读取rawscript。 */
    private String readRawScript(int resId) {
        try (InputStream stream = getResources().openRawResource(resId);
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[2048];
            int n;
            while ((n = stream.read(buf)) >= 0) out.write(buf, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return "";
        }
    }

    /** 解码JavaScript交互string。 */
    private static String decodeJsString(String raw) {
        if (raw == null || "null".equals(raw)) return "";
        try {
            return new JSONObject("{\"v\":" + raw + "}").getString("v");
        } catch (Exception e) {
            return "";
        }
    }

    /** 处理dp。 */
    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
