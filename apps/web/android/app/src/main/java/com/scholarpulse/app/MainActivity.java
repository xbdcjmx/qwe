package com.scholarpulse.app;

import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
  /** 生命周期/回调：创建初始化。 */
  @Override
  public void onCreate(Bundle savedInstanceState) {
    AppUpdaterPlugin.prepareBundleBeforeBridgeInit(this);
    registerPlugin(PortalBrowserPlugin.class);
    registerPlugin(BackgroundRecorderPlugin.class);
    registerPlugin(ShareIntentPlugin.class);
    registerPlugin(StudyReminderWidgetPlugin.class);
    registerPlugin(AppUpdaterPlugin.class);
    super.onCreate(savedInstanceState);

    ShareIntentPlugin.handleIncomingIntent(this, getIntent());
    BackgroundRecorderPlugin.handleNavigationIntent(getIntent());

    boolean isNight =
        (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK)
            == Configuration.UI_MODE_NIGHT_YES;
    int canvasColor = Color.parseColor(isNight ? "#0B0F1A" : "#F4F6FB");

    WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
    getWindow().setStatusBarColor(Color.TRANSPARENT);
    getWindow().setNavigationBarColor(Color.TRANSPARENT);
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      getWindow().setStatusBarContrastEnforced(false);
      getWindow().setNavigationBarContrastEnforced(false);
    }
    getWindow().setBackgroundDrawable(new ColorDrawable(canvasColor));

    WindowInsetsControllerCompat insetsController =
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
    if (insetsController != null) {
      insetsController.setAppearanceLightStatusBars(!isNight);
      insetsController.setAppearanceLightNavigationBars(!isNight);
    }

    View content = findViewById(android.R.id.content);
    if (content != null) {
      content.setBackgroundColor(canvasColor);
      ViewCompat.setOnApplyWindowInsetsListener(
          content,
          (v, windowInsets) -> {
            Insets statusCutout =
                windowInsets.getInsets(
                    WindowInsetsCompat.Type.statusBars() | WindowInsetsCompat.Type.displayCutout());
            Insets navBars = windowInsets.getInsets(WindowInsetsCompat.Type.navigationBars());
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());
            int left = Math.max(statusCutout.left, navBars.left);
            int right = Math.max(statusCutout.right, navBars.right);
            int bottom = Math.max(navBars.bottom, ime.bottom);
            v.setPadding(left, statusCutout.top, right, bottom);
            return WindowInsetsCompat.CONSUMED;
          });
      ViewCompat.requestApplyInsets(content);
    }
  }

  /** 生命周期/回调：新意图系统意图。 */
  @Override
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    ShareIntentPlugin.handleIncomingIntent(this, intent);
    BackgroundRecorderPlugin.handleNavigationIntent(intent);
  }
}
