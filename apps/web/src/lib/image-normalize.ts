"use client";

import { isNativeApp } from "./native-capabilities";

/** 将任意手机相册图片/高分截图在客户端缩放并规范化为标准 JPEG，避免 HEIC/超大原图导致识图失败或超时。 */
export async function normalizeImageForVision(
  input: Blob,
  maxDimension = 2048,
): Promise<File> {
  const originalName = input instanceof File && input.name ? input.name : "timetable.jpg";
  const alreadyCompactSupported =
    (input.type === "image/jpeg" || input.type === "image/png" || input.type === "image/webp") &&
    input.size > 0 &&
    input.size <= 350 * 1024;
  if (alreadyCompactSupported) {
    const ext = input.type === "image/png" ? "png" : input.type === "image/webp" ? "webp" : "jpg";
    return input instanceof File
      ? input
      : new File([input], `timetable.${ext}`, { type: input.type });
  }

  if (typeof window === "undefined" || typeof document === "undefined") {
    return input instanceof File ? input : new File([input], originalName, { type: input.type || "image/jpeg" });
  }

  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("无法读取所选图片"));
      reader.readAsDataURL(input);
    });

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("图片解码失败"));
      el.src = dataUrl;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) {
      return input instanceof File ? input : new File([input], originalName, { type: input.type || "image/jpeg" });
    }

    const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement("canvas");
    canvas.width = dstW;
    canvas.height = dstH;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return input instanceof File ? input : new File([input], originalName, { type: input.type || "image/jpeg" });
    }
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(img, 0, 0, dstW, dstH);

    const jpegBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((blob) => resolve(blob), "image/jpeg", 0.88),
    );
    if (jpegBlob && jpegBlob.size > 0) {
      return new File([jpegBlob], "timetable.jpg", { type: "image/jpeg" });
    }
  } catch {
    // 浏览器无法 canvas 转码时回退原文件，交由服务端魔数校验
  }
  return input instanceof File ? input : new File([input], originalName, { type: input.type || "image/jpeg" });
}

/** 在原生安卓端调用系统相册/相机选择器获取课表图片；Web 端或取消时返回 null 并交由文件输入框处理。 */
export async function pickImageViaCapacitorCamera(): Promise<File | null> {
  if (!isNativeApp()) return null;
  try {
    const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
    const photo = await Camera.getPhoto({
      quality: 90,
      width: 2048,
      allowEditing: false,
      resultType: CameraResultType.DataUrl,
      source: CameraSource.Prompt,
      promptLabelHeader: "选择课表截图或拍照",
      promptLabelPhoto: "从相册选择截图",
      promptLabelPicture: "拍照识别纸质课表",
      promptLabelCancel: "取消",
    });
    if (!photo.dataUrl) return null;
    const res = await fetch(photo.dataUrl);
    const blob = await res.blob();
    return normalizeImageForVision(blob);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || "");
    if (/cancel|dismiss|user\s+denied/i.test(msg)) {
      return null;
    }
    throw err;
  }
}
