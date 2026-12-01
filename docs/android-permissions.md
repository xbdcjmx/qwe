# Android Packaging, Native Plugins & Runtime Permissions

> Updated: 2026-11-28 (Capacitor 7 · Static Export · Android Foreground Recording & Share Intent)

ScholarPulse packages its Next.js 15 frontend via **static export (`CAPACITOR_BUILD=1`)** into the Capacitor 7 Android wrapper (`apps/web/android`, `appId = com.scholarpulse.app`).

## 1. Manifest Permissions (`apps/web/android/app/src/main/AndroidManifest.xml`)

| Permission | Purpose |
| --- | --- |
| `INTERNET`, `ACCESS_NETWORK_STATE` | API/WebSocket sync, online/offline detection |
| `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` | Classroom & group meeting recording |
| `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MICROPHONE`, `WAKE_LOCK` | Keep-alive background recording via `BackgroundRecordingService` when screen is locked, switched to background, or taking board photos |
| `POST_NOTIFICATIONS` | Persistent recording notification with elapsed timer and quick "记疑问" / "停止录音" actions (Android 13+ runtime prompt) |
| `CAMERA` | Board photo capture (optional hardware feature; file-picker fallback retained) |

## 2. Registered Native Plugins (`com.scholarpulse.app`)

1. **`BackgroundRecorderPlugin` + `BackgroundRecordingService`**: Android foreground `microphone` recording service writing chunked WAV segments, maintaining wake lock, emitting ticks/segments/doubts to JS (`capture/page.tsx` and `meetings/page.tsx`).
2. **`ShareIntentPlugin`**: Handles `ACTION_SEND` / `ACTION_SEND_MULTIPLE` for PDF, PPT/PPTX, images, audio, and plain text shared from WeChat, QQ, browsers, or system file managers directly into Courseware, active Classroom session, or AI Agent.
3. **`PortalBrowserPlugin` + `PortalBrowserActivity`**: Isolated local WebView for university timetable portal import; credentials stay strictly on-device and are never transmitted to the ScholarPulse backend.

## 3. Build & Sync Commands

```powershell
# 1) Static export build (produces apps/web/out with all 32 static routes)
$env:CAPACITOR_BUILD = "1"
$env:NEXT_PUBLIC_API_BASE_URL = "https://api.your-domain.example"
$env:NEXT_PUBLIC_WS_BASE = "wss://api.your-domain.example"
$env:NEXT_PUBLIC_WEB_BASE_URL = "https://app.your-domain.example"
npm --prefix apps/web run build

# 2) Sync web bundle & plugins into Android project
npm --prefix apps/web run cap:sync

# 3) Build Debug or Release APK (requires JDK 21 + Android SDK Platform 35)
Set-Location apps/web/android
.\gradlew.bat assembleDebug
# For signed Release builds, configure apps/web/android/keystore.properties (see keystore.properties.example)
# or SCHOLARPULSE_KEYSTORE_* environment variables, then run:
.\gradlew.bat assembleRelease
```

## 4. Verification Status

- `CAPACITOR_BUILD=1 npm --prefix apps/web run build`: **Passed (32/32 static pages exported)**.
- `gradle assembleDebug` (JDK 21 + Android SDK + Gradle 8.11.1): **`BUILD SUCCESSFUL`** (all 6 Java classes compiled, `app-debug.apk` generated).
- Runtime physical-device installation (`adb install`) remains environment-dependent when no handset/emulator is attached.
