"use client";

import { Capacitor } from "@capacitor/core";
import { Camera, CameraResultType, CameraSource } from "@capacitor/camera";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { Network } from "@capacitor/network";
import {
  checkNativeDevicePermissions,
  hasNativePortalBrowser,
  openNativeAppSettings,
  requestNativeDevicePermissions,
} from "./in-app-browser";

/**
 * 统一设备服务：业务组件只依赖本文件，不直接导入插件。
 * 插件以静态导入方式打包（构建器可解析），仅在原生平台调用；
 * 浏览器继续使用文件选择与 online/offline 事件。
 */

export type PhotoSource = "native" | "input";

export type PhotoResult =
  | { status: "ok"; blob: Blob; source: PhotoSource }
  | { status: "cancelled" }
  | { status: "denied"; message: string }
  | { status: "unavailable"; message: string }
  | { status: "error"; message: string };

export type PhonePermissionStatus = "granted" | "prompt" | "denied" | "limited" | "unsupported";

export interface PhonePermissionItem {
  key: "microphone" | "camera" | "photos" | "audioFiles" | "notifications" | "wakeLock";
  label: string;
  description: string;
  status: PhonePermissionStatus;
  detail?: string;
}

let latestNetwork: boolean | null = null;

/** 判断是否原生端。 */
export function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** 查询browser系统权限。 */
async function queryBrowserPermission(name: string): Promise<PhonePermissionStatus> {
  if (typeof navigator === "undefined" || !navigator.permissions?.query) return "prompt";
  try {
    const res = await navigator.permissions.query({ name: name as PermissionName });
    if (res.state === "granted" || res.state === "denied" || res.state === "prompt") {
      return res.state;
    }
    return "prompt";
  } catch {
    return "prompt";
  }
}

/** 处理describemicrophone错误。 */
export function describeMicrophoneError(caught: unknown): string {
  const errName =
    caught && typeof caught === "object" && "name" in caught
      ? String((caught as { name?: unknown }).name ?? "")
      : "";
  const rawMessage = caught instanceof Error ? caught.message : String(caught ?? "");

  if (errName === "NotAllowedError" || errName === "PermissionDeniedError" || /permission|denied|not allowed/i.test(rawMessage)) {
    return "麦克风权限被拒绝，请在手机系统设置或浏览器地址栏权限中允许访问麦克风。";
  }
  if (errName === "NotFoundError" || errName === "DevicesNotFoundError") {
    return "未检测到可用麦克风设备，可使用「导入音频」导入录音文件。";
  }
  if (errName === "NotReadableError" || errName === "TrackStartError") {
    return "麦克风正被其他应用占用（如通话/语音输入），请关闭后重试。";
  }
  if (errName === "SecurityError") {
    return "当前页面非 HTTPS 安全连接，手机浏览器已禁止访问麦克风，请使用 HTTPS 或客户端应用。";
  }
  if (rawMessage && /[\u4e00-\u9fa5]/.test(rawMessage)) {
    return rawMessage;
  }
  return `无法开启麦克风：${rawMessage || "请检查设备与应用权限设置"}`;
}

/** 申请microphone流式读取。 */
export async function requestMicrophoneStream(): Promise<MediaStream> {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    throw new Error("当前环境不支持麦克风录音");
  }
  if (!isNative() && window.isSecureContext === false) {
    throw new Error("当前网址为非加密 HTTP 连接，手机浏览器会禁止开启麦克风；请改用 HTTPS、本机访问或客户端 App。");
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("当前浏览器或系统 WebView 不支持麦克风采集，请尝试系统浏览器或改用「导入音频」。");
  }

  if (hasNativePortalBrowser()) {
    const permSnap = await requestNativeDevicePermissions(["microphone"]);
    if (permSnap && permSnap.microphone === "denied") {
      throw new Error("安卓系统已拒绝麦克风权限，请前往手机「应用信息 → 权限」开启麦克风后重试。");
    }
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err) {
    const errName =
      err && typeof err === "object" && "name" in err
        ? String((err as { name?: unknown }).name ?? "")
        : "";
    if (errName === "OverconstrainedError" || errName === "TypeError") {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch (fallbackErr) {
        throw new Error(describeMicrophoneError(fallbackErr));
      }
    }
    throw new Error(describeMicrophoneError(err));
  }
}

/** 检查移动端系统权限。 */
export async function checkPhonePermissions(): Promise<PhonePermissionItem[]> {
  const items: PhonePermissionItem[] = [];
  if (typeof window === "undefined") return items;

  const nativePlatform = isNative();
  const nativeSnap = await checkNativeDevicePermissions();
  let camPerm: PhonePermissionStatus = nativeSnap?.camera ?? (nativePlatform ? "prompt" : await queryBrowserPermission("camera"));
  let photoPerm: PhonePermissionStatus = nativeSnap?.photos ?? (nativePlatform ? "prompt" : "limited");

  if (nativePlatform && !nativeSnap) {
    try {
      const capPerms = await Camera.checkPermissions();
      if (capPerms.camera === "granted" || capPerms.camera === "denied" || capPerms.camera === "prompt" || capPerms.camera === "limited") {
        camPerm = capPerms.camera as PhonePermissionStatus;
      }
      if (capPerms.photos === "granted" || capPerms.photos === "denied" || capPerms.photos === "prompt" || capPerms.photos === "limited") {
        photoPerm = capPerms.photos as PhonePermissionStatus;
      }
    } catch {
      /* keep current */
    }
  }

  const secureMic = nativePlatform || (window.isSecureContext !== false && Boolean(navigator.mediaDevices?.getUserMedia));
  const micPerm: PhonePermissionStatus = !secureMic
    ? "unsupported"
    : nativeSnap?.microphone ?? (await queryBrowserPermission("microphone"));

  const notifPerm: PhonePermissionStatus = nativeSnap?.notifications
    ? nativeSnap.notifications
    : typeof Notification === "undefined"
      ? "unsupported"
      : Notification.permission === "granted"
        ? "granted"
        : Notification.permission === "denied"
          ? "denied"
          : "prompt";

  const wakeSupported = typeof navigator !== "undefined" && "wakeLock" in navigator;

  items.push(
    {
      key: "microphone",
      label: "麦克风录音",
      description: "课堂录记、会议纪要与实时语音转写所需权限",
      status: micPerm,
      detail: !secureMic
        ? "当前页面非 HTTPS/本机环境，浏览器限制访问麦克风"
        : undefined,
    },
    {
      key: "camera",
      label: "相机拍照",
      description: "课堂拍板书、作业解题拍照识别",
      status: camPerm,
    },
    {
      key: "photos",
      label: "相册与图片",
      description: "从手机相册导入板书照片或习题截图",
      status: photoPerm,
      detail: !nativePlatform ? "按次调用系统选择器选取，无需提前常驻授权" : undefined,
    },
    {
      key: "audioFiles",
      label: "本地媒体与文档",
      description: "导入本地 .ppt/.pptx/.pdf 课件及录音音频",
      status: nativeSnap?.audioFiles ?? (nativePlatform ? "prompt" : typeof document !== "undefined" ? "limited" : "unsupported"),
      detail: !nativePlatform ? "通过系统文件选择器按次导入，不读取其他目录" : undefined,
    },
    {
      key: "notifications",
      label: "通知提醒",
      description: "后台录音状态与复习任务提醒",
      status: notifPerm,
    },
    {
      key: "wakeLock",
      label: "录课屏幕常亮",
      description: "长时录课期间避免自动熄屏中断采集",
      status: wakeSupported ? "limited" : "unsupported",
      detail: wakeSupported ? "浏览器支持防熄屏，开始录课时将自动启用" : "当前浏览器暂不支持防熄屏接口",
    },
  );
  return items;
}

/** 申请移动端系统权限。 */
export async function requestPhonePermissions(): Promise<{
  items: PhonePermissionItem[];
  message: string;
}> {
  if (typeof window === "undefined") {
    return { items: [], message: "仅可在浏览器或手机端检测权限。" };
  }

  if (hasNativePortalBrowser()) {
    await requestNativeDevicePermissions(["microphone", "camera", "photos", "audioFiles", "notifications"]);
    try {
      await Camera.requestPermissions({ permissions: ["camera", "photos"] });
    } catch {
      /* keep going */
    }
    const items = await checkPhonePermissions();
    const denied = items.filter((item) => item.status === "denied");
    return {
      items,
      message:
        denied.length > 0
          ? `仍有 ${denied.map((d) => d.label).join("、")} 被系统拒绝，可点击下方「前往系统设置」手动开启。`
          : "已完成手机系统权限申请。",
    };
  }

  const notes: string[] = [];
  if (isNative()) {
    try {
      await Camera.requestPermissions({ permissions: ["camera", "photos"] });
    } catch {
      /* ignore */
    }
  }

  if (window.isSecureContext !== false && navigator.mediaDevices?.getUserMedia) {
    try {
      const micStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStream.getTracks().forEach((track) => track.stop());
    } catch (err) {
      notes.push(describeMicrophoneError(err));
    }
  } else {
    notes.push("非 HTTPS 安全连接下浏览器无法弹出麦克风授权窗");
  }

  if (typeof Notification !== "undefined" && Notification.permission === "default") {
    try {
      await Notification.requestPermission();
    } catch {
      /* ignore */
    }
  }

  const items = await checkPhonePermissions();
  return {
    items,
    message: notes.length > 0 ? notes[0] : "权限状态已更新。",
  };
}

/** 申请single移动端系统权限。 */
export async function requestSinglePhonePermission(
  key: PhonePermissionItem["key"],
): Promise<{
  items: PhonePermissionItem[];
  message: string;
}> {
  if (typeof window === "undefined") {
    return { items: [], message: "仅可在浏览器或手机端申请权限。" };
  }

  let note = "";

  if (key === "microphone") {
    if (hasNativePortalBrowser()) {
      await requestNativeDevicePermissions(["microphone"]);
    } else if (window.isSecureContext !== false && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        stream.getTracks().forEach((track) => track.stop());
        note = "麦克风权限已开启。";
      } catch (err) {
        note = describeMicrophoneError(err);
      }
    } else {
      note = "当前非 HTTPS 安全连接，浏览器限制弹出麦克风授权窗；使用 HTTPS 或客户端 App 即可直接授权。";
    }
  } else if (key === "camera") {
    if (hasNativePortalBrowser()) {
      await requestNativeDevicePermissions(["camera"]);
    }
    if (isNative()) {
      try {
        await Camera.requestPermissions({ permissions: ["camera"] });
      } catch {
        /* ignore */
      }
    } else if (window.isSecureContext !== false && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        stream.getTracks().forEach((track) => track.stop());
        note = "相机权限已开启。";
      } catch {
        note = "未能获取相机授权，请在浏览器地址栏或手机系统设置中允许相机权限。";
      }
    } else {
      note = "当前环境无法直接拉起相机权限，可在拍照上传时由系统弹窗授权。";
    }
  } else if (key === "photos" || key === "audioFiles") {
    if (hasNativePortalBrowser()) {
      await requestNativeDevicePermissions([key]);
    }
    if (key === "photos" && isNative()) {
      try {
        await Camera.requestPermissions({ permissions: ["photos"] });
      } catch {
        /* ignore */
      }
    }
    note = key === "photos" ? "已发起相册读取授权请求。" : "已发起本地文件与媒体授权请求。";
  } else if (key === "notifications") {
    if (hasNativePortalBrowser()) {
      await requestNativeDevicePermissions(["notifications"]);
    } else if (typeof Notification !== "undefined") {
      try {
        const res = await Notification.requestPermission();
        note = res === "granted" ? "通知权限已开启。" : "通知权限未开启，可在系统设置中修改。";
      } catch {
        note = "当前环境暂不支持通知弹窗授权。";
      }
    } else {
      note = "当前环境不支持系统通知权限。";
    }
  } else if (key === "wakeLock") {
    note = "录课屏幕常亮将在开始录音时自动启用，无需额外手动授权。";
  }

  const items = await checkPhonePermissions();
  const target = items.find((item) => item.key === key);
  if (!note && target) {
    if (target.status === "granted" || target.status === "limited") {
      note = `${target.label}已开启。`;
    } else if (target.status === "denied") {
      note = `${target.label}被系统拒绝，可前往手机系统设置中手动开启。`;
    } else {
      note = `已更新${target.label}状态。`;
    }
  }
  return { items, message: note || "权限状态已更新。" };
}

/** 打开移动端系统权限设置。 */
export async function openPhonePermissionSettings(): Promise<boolean> {
  return await openNativeAppSettings();
}

/** 处理pickinput。 */
function pickWithInput(input?: HTMLInputElement | null, capture = false): Promise<PhotoResult> {
  if (typeof document === "undefined") return Promise.resolve({ status: "unavailable", message: "当前环境不支持文件选择。" });

  const element = input ?? document.createElement("input");
  const ownsElement = !input;
  element.type = "file";
  element.accept = "image/*";
  if (capture) element.setAttribute("capture", "environment");
  else element.removeAttribute("capture");

  return new Promise<PhotoResult>((resolve) => {
    let settled = false;
    const finish = (value: PhotoResult) => {
      if (settled) return;
      settled = true;
      element.removeEventListener("change", onChange);
      element.removeEventListener("cancel", onCancel);
      if (ownsElement) {
        element.remove();
      } else {
        element.value = "";
      }
      resolve(value);
    };
    const onChange = () => {
      const file = element.files?.[0];
      if (!file) {
        finish({ status: "cancelled" });
        return;
      }
      const normalized = file.type
        ? file
        : new File([file], file.name || "capture.jpg", { type: "image/jpeg" });
      finish({ status: "ok", blob: normalized, source: "input" });
    };
    const onCancel = () => finish({ status: "cancelled" });

    element.addEventListener("change", onChange);
    element.addEventListener("cancel", onCancel);
    if (ownsElement) {
      element.style.position = "fixed";
      element.style.left = "-9999px";
      document.body.appendChild(element);
    }
    element.click();
  });
}

/** 确保初始化原生端媒体资源系统权限。 */
async function ensureNativeMediaPermission(kind: "camera" | "photos"): Promise<boolean> {
  try {
    const current = await Camera.checkPermissions();
    const state = current[kind];
    if (state === "granted" || state === "limited") return true;
    const requested = await Camera.requestPermissions({ permissions: [kind] });
    const nextState = requested[kind];
    if (nextState === "granted" || nextState === "limited") return true;
    if (hasNativePortalBrowser()) {
      const snap = await requestNativeDevicePermissions([kind]);
      const nativeState = snap?.[kind];
      return nativeState === "granted" || nativeState === "limited";
    }
    return nextState !== "denied";
  } catch {
    return true;
  }
}

/** 处理采集页pick原生端。 */
async function captureOrPickNative(
  source: CameraSource.Camera | CameraSource.Photos,
  kind: "camera" | "photos",
  deniedMsg: string,
): Promise<PhotoResult | null> {
  const allowed = await ensureNativeMediaPermission(kind);
  if (!allowed) {
    return { status: "denied", message: deniedMsg };
  }
  try {
    const photo = await Camera.getPhoto({
      quality: 90,
      resultType: CameraResultType.Uri,
      source,
      correctOrientation: true,
      saveToGallery: false,
      width: 1920,
    });
    const uri = photo.webPath ?? (photo.path ? Capacitor.convertFileSrc(photo.path) : "");
    if (uri) {
      const response = await fetch(uri);
      if (response.ok) {
        const blob = await response.blob();
        return { status: "ok", blob, source: "native" };
      }
    }
    return null;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/cancel/i.test(message)) return { status: "cancelled" };
    if (/permission|denied|not allowed/i.test(message)) {
      return { status: "denied", message: deniedMsg };
    }
    console.warn(`[device] Native ${kind} fallback to input:`, message);
    return null;
  }
}

/** 处理采集页photo。 */
export async function capturePhoto(input?: HTMLInputElement | null): Promise<PhotoResult> {
  if (typeof window === "undefined") {
    return { status: "unavailable", message: "当前环境不支持相机。" };
  }

  if (isNative()) {
    const nativeRes = await captureOrPickNative(
      CameraSource.Camera,
      "camera",
      "相机权限被拒绝，请在系统应用权限中允许相机后重试。",
    );
    if (nativeRes) return nativeRes;
  }

  return pickWithInput(input, true);
}

/** 处理pickphoto。 */
export async function pickPhoto(input?: HTMLInputElement | null): Promise<PhotoResult> {
  if (typeof window === "undefined") {
    return { status: "unavailable", message: "当前环境不支持图库选择。" };
  }

  if (isNative()) {
    const nativeRes = await captureOrPickNative(
      CameraSource.Photos,
      "photos",
      "相册权限被拒绝，请在系统应用权限中允许读取照片后重试。",
    );
    if (nativeRes) return nativeRes;
  }

  return pickWithInput(input);
}

/** 处理pickdocument。 */
export function pickDocument(accept = ".pdf,.ppt,.pptx"): Promise<File | null> {
  if (typeof document === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const el = document.createElement("input");
    el.type = "file";
    el.accept = accept;
    el.style.position = "fixed";
    el.style.left = "-9999px";
    document.body.appendChild(el);
    el.addEventListener(
      "change",
      () => {
        const file = el.files?.[0] || null;
        el.remove();
        resolve(file);
      },
      { once: true },
    );
    el.click();
  });
}

/** 判断是否online。 */
export function isOnline(): boolean {
  if (typeof navigator === "undefined") return true;
  if (latestNetwork !== null) return latestNetwork;
  return navigator.onLine;
}

/** 监听事件网络状态change。 */
export function onNetworkChange(callback: (online: boolean) => void): () => void {
  if (typeof window === "undefined") return () => undefined;

  latestNetwork = navigator.onLine;
  const browserHandler = () => {
    latestNetwork = navigator.onLine;
    callback(latestNetwork);
  };
  window.addEventListener("online", browserHandler);
  window.addEventListener("offline", browserHandler);

  let cancelled = false;
  let removeNative: (() => void) | null = null;

  void (async () => {
    if (!isNative()) return;
    try {
      const status = await Network.getStatus();
      if (!cancelled) {
        latestNetwork = status.connected;
        callback(status.connected);
      }
    } catch {
      /* 原生状态不可用时以浏览器事件为准 */
    }
    if (cancelled) return;
    try {
      const listener = await Network.addListener("networkStatusChange", (status) => {
        if (cancelled) return;
        latestNetwork = status.connected;
        callback(status.connected);
      });
      removeNative = () => {
        try {
          void listener.remove();
        } catch {
          /* listener already gone */
        }
      };
      // addListener 晚到时立即释放，避免页面卸载后的监听泄漏。
      if (cancelled) {
        removeNative();
        removeNative = null;
      }
    } catch {
      /* 插件缺失时静默 */
    }
  })();

  return () => {
    cancelled = true;
    window.removeEventListener("online", browserHandler);
    window.removeEventListener("offline", browserHandler);
    removeNative?.();
    removeNative = null;
  };
}

/** 触发震动反馈vibrate。 */
export function vibrate(durationMs = 18): void {
  if (typeof window === "undefined") return;
  if (isNative()) {
    void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {
      /* 触感为增强能力 */
    });
    return;
  }
  try {
    navigator.vibrate?.(durationMs);
  } catch {
    /* 触感为增强能力，缺失时静默 */
  }
}

if (typeof window !== "undefined" && isNative()) {
  void Network.getStatus()
    .then((status) => {
      latestNetwork = status.connected;
    })
    .catch(() => undefined);
}