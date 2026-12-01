"use client";

export interface Point2D {
  /** 归一化坐标 [0, 1] */
  x: number;
  y: number;
}

export type QuadCorners = [Point2D, Point2D, Point2D, Point2D]; // [TL, TR, BR, BL]
export type BoardEnhanceMode = "original" | "auto" | "whiteboard" | "blackboard";

export interface BoardInspectStats {
  avgBrightness: number;
  glareRatio: number;
  detectedBoardType: "whiteboard" | "blackboard";
}

export const DEFAULT_BOARD_CORNERS: QuadCorners = [
  { x: 0.05, y: 0.06 },
  { x: 0.95, y: 0.06 },
  { x: 0.95, y: 0.94 },
  { x: 0.05, y: 0.94 },
];

/** 处理clamp01。 */
function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

/** 边界限幅byte。 */
function clampByte(value: number): number {
  return value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
}

/**
 * 分析图像亮度与反光比例，并自动区分黑板/白板。
 */
export function inspectBoardImage(canvas: HTMLCanvasElement): BoardInspectStats {
  const maxDim = 320;
  const scale = Math.min(1, maxDim / Math.max(1, canvas.width, canvas.height));
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = Math.max(1, Math.round(canvas.height * scale));
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return { avgBrightness: 140, glareRatio: 0, detectedBoardType: "whiteboard" };
  }
  ctx.drawImage(canvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);
  const total = w * h;
  let lumSum = 0;
  let glarePixels = 0;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    lumSum += lum;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    // 高亮低饱和区域（典型日光灯/投影仪反光斑）
    if (lum > 236 && maxC - minC < 26) {
      glarePixels += 1;
    }
  }
  const avgBrightness = total > 0 ? lumSum / total : 140;
  const glareRatio = total > 0 ? glarePixels / total : 0;
  return {
    avgBrightness: Number(avgBrightness.toFixed(1)),
    glareRatio: Number(glareRatio.toFixed(4)),
    detectedBoardType: avgBrightness < 122 ? "blackboard" : "whiteboard",
  };
}

/**
 * 基于边缘梯度分布的轻量端侧板书四角初定位（纯 JS，耗时 < 15ms）。
 * 总是返回有效凸四边形，用户可在界面中拖拽微调四角。
 */
export function detectBoardCorners(canvas: HTMLCanvasElement): QuadCorners {
  const maxDim = 220;
  const scale = Math.min(1, maxDim / Math.max(1, canvas.width, canvas.height));
  const w = Math.max(16, Math.round(canvas.width * scale));
  const h = Math.max(16, Math.round(canvas.height * scale));
  const tmp = document.createElement("canvas");
  tmp.width = w;
  tmp.height = h;
  const ctx = tmp.getContext("2d", { willReadFrequently: true });
  if (!ctx) return DEFAULT_BOARD_CORNERS;
  ctx.drawImage(canvas, 0, 0, w, h);
  const { data } = ctx.getImageData(0, 0, w, h);

  const gray = new Float32Array(w * h);
  for (let i = 0; i < w * h; i += 1) {
    const p = i * 4;
    gray[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  }

  // 计算梯度幅值并提取强边缘点的四个极端角（x+y 最小/最大、x-y 最大/最小）
  let gradSum = 0;
  const grad = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y += 1) {
    for (let x = 1; x < w - 1; x += 1) {
      const idx = y * w + x;
      const gx = gray[idx + 1] - gray[idx - 1];
      const gy = gray[idx + w] - gray[idx - w];
      const mag = Math.hypot(gx, gy);
      grad[idx] = mag;
      gradSum += mag;
    }
  }
  const threshold = Math.max(26, (gradSum / Math.max(1, w * h)) * 2.4);

  let tl: Point2D | null = null;
  let tr: Point2D | null = null;
  let br: Point2D | null = null;
  let bl: Point2D | null = null;
  let minSum = Infinity;
  let maxSum = -Infinity;
  let maxDiff = -Infinity;
  let minDiff = Infinity;
  let strongCount = 0;

  const padX = Math.max(2, Math.floor(w * 0.02));
  const padY = Math.max(2, Math.floor(h * 0.02));

  for (let y = padY; y < h - padY; y += 1) {
    for (let x = padX; x < w - padX; x += 1) {
      if (grad[y * w + x] < threshold) continue;
      strongCount += 1;
      const s = x + y;
      const d = x - y;
      if (s < minSum) {
        minSum = s;
        tl = { x: x / w, y: y / h };
      }
      if (s > maxSum) {
        maxSum = s;
        br = { x: x / w, y: y / h };
      }
      if (d > maxDiff) {
        maxDiff = d;
        tr = { x: x / w, y: y / h };
      }
      if (d < minDiff) {
        minDiff = d;
        bl = { x: x / w, y: y / h };
      }
    }
  }

  if (strongCount < 40 || !tl || !tr || !br || !bl) {
    return DEFAULT_BOARD_CORNERS;
  }

  // 验证四边形面积足够且未退化（至少占画幅 18%）
  const area =
    0.5 *
    Math.abs(
      tl.x * tr.y -
        tr.x * tl.y +
        tr.x * br.y -
        br.x * tr.y +
        br.x * bl.y -
        bl.x * br.y +
        bl.x * tl.y -
        tl.x * bl.y,
    );
  if (area < 0.18 || tl.x >= tr.x - 0.12 || bl.x >= br.x - 0.12 || tl.y >= bl.y - 0.12 || tr.y >= br.y - 0.12) {
    return DEFAULT_BOARD_CORNERS;
  }

  return [
    { x: clamp01(tl.x), y: clamp01(tl.y) },
    { x: clamp01(tr.x), y: clamp01(tr.y) },
    { x: clamp01(br.x), y: clamp01(br.y) },
    { x: clamp01(bl.x), y: clamp01(bl.y) },
  ];
}

/**
 * 求解 8×8 线性方程组（列主元高斯消去），返回 3×3 单应性矩阵（h22 = 1）。
 * 将 dst 四角映射至 src 四角（用于无空洞逆向透视重采样）。
 */
export function computeHomography(
  src: [Point2D, Point2D, Point2D, Point2D],
  dst: [Point2D, Point2D, Point2D, Point2D],
): Float64Array | null {
  const A: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i += 1) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;
    A.push([dx, dy, 1, 0, 0, 0, -dx * sx, -dy * sx]);
    b.push(sx);
    A.push([0, 0, 0, dx, dy, 1, -dx * sy, -dy * sy]);
    b.push(sy);
  }

  const n = 8;
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    let maxVal = Math.abs(A[col][col]);
    for (let row = col + 1; row < n; row += 1) {
      const val = Math.abs(A[row][col]);
      if (val > maxVal) {
        maxVal = val;
        pivot = row;
      }
    }
    if (maxVal < 1e-10) return null;
    if (pivot !== col) {
      [A[col], A[pivot]] = [A[pivot], A[col]];
      [b[col], b[pivot]] = [b[pivot], b[col]];
    }
    const diag = A[col][col];
    for (let j = col; j < n; j += 1) A[col][j] /= diag;
    b[col] /= diag;

    for (let row = 0; row < n; row += 1) {
      if (row === col) continue;
      const factor = A[row][col];
      if (Math.abs(factor) < 1e-12) continue;
      for (let j = col; j < n; j += 1) {
        A[row][j] -= factor * A[col][j];
      }
      b[row] -= factor * b[col];
    }
  }

  return new Float64Array([b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], 1]);
}

/**
 * 端侧四角透视拉平（双线性插值），自动按原始边缘比例计算拉平画布尺寸。
 */
export function warpPerspectiveCanvas(
  source: HTMLCanvasElement,
  corners: QuadCorners,
  maxSide = 1600,
): HTMLCanvasElement {
  const sw = source.width;
  const sh = source.height;
  const srcPts: [Point2D, Point2D, Point2D, Point2D] = [
    { x: clamp01(corners[0].x) * (sw - 1), y: clamp01(corners[0].y) * (sh - 1) },
    { x: clamp01(corners[1].x) * (sw - 1), y: clamp01(corners[1].y) * (sh - 1) },
    { x: clamp01(corners[2].x) * (sw - 1), y: clamp01(corners[2].y) * (sh - 1) },
    { x: clamp01(corners[3].x) * (sw - 1), y: clamp01(corners[3].y) * (sh - 1) },
  ];

  const topWidth = Math.hypot(srcPts[1].x - srcPts[0].x, srcPts[1].y - srcPts[0].y);
  const bottomWidth = Math.hypot(srcPts[2].x - srcPts[3].x, srcPts[2].y - srcPts[3].y);
  const leftHeight = Math.hypot(srcPts[3].x - srcPts[0].x, srcPts[3].y - srcPts[0].y);
  const rightHeight = Math.hypot(srcPts[2].x - srcPts[1].x, srcPts[2].y - srcPts[1].y);

  let outW = Math.max(64, Math.round(Math.max(topWidth, bottomWidth)));
  let outH = Math.max(64, Math.round(Math.max(leftHeight, rightHeight)));
  const scale = Math.min(1, maxSide / Math.max(outW, outH));
  outW = Math.max(64, Math.round(outW * scale));
  outH = Math.max(64, Math.round(outH * scale));

  const dstPts: [Point2D, Point2D, Point2D, Point2D] = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];

  const H = computeHomography(srcPts, dstPts);
  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext("2d");
  const srcCtx = source.getContext("2d", { willReadFrequently: true });
  if (!H || !outCtx || !srcCtx) {
    outCtx?.drawImage(source, 0, 0, outW, outH);
    return outCanvas;
  }

  const srcData = srcCtx.getImageData(0, 0, sw, sh).data;
  const outImg = outCtx.createImageData(outW, outH);
  const dstData = outImg.data;

  const h0 = H[0], h1 = H[1], h2 = H[2];
  const h3 = H[3], h4 = H[4], h5 = H[5];
  const h6 = H[6], h7 = H[7];

  for (let y = 0; y < outH; y += 1) {
    const rowOff = y * outW * 4;
    const h1y2 = h1 * y + h2;
    const h4y5 = h4 * y + h5;
    const h7y1 = h7 * y + 1;
    for (let x = 0; x < outW; x += 1) {
      const denom = h6 * x + h7y1;
      const sx = (h0 * x + h1y2) / denom;
      const sy = (h3 * x + h4y5) / denom;
      const di = rowOff + x * 4;

      if (sx < 0 || sy < 0 || sx >= sw - 1 || sy >= sh - 1) {
        const cx = Math.max(0, Math.min(sw - 1, Math.round(sx)));
        const cy = Math.max(0, Math.min(sh - 1, Math.round(sy)));
        const si = (cy * sw + cx) * 4;
        dstData[di] = srcData[si];
        dstData[di + 1] = srcData[si + 1];
        dstData[di + 2] = srcData[si + 2];
        dstData[di + 3] = 255;
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const fx = sx - x0;
      const fy = sy - y0;
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const i00 = (y0 * sw + x0) * 4;
      const i10 = i00 + 4;
      const i01 = i00 + sw * 4;
      const i11 = i01 + 4;

      dstData[di] = srcData[i00] * w00 + srcData[i10] * w10 + srcData[i01] * w01 + srcData[i11] * w11;
      dstData[di + 1] =
        srcData[i00 + 1] * w00 + srcData[i10 + 1] * w10 + srcData[i01 + 1] * w01 + srcData[i11 + 1] * w11;
      dstData[di + 2] =
        srcData[i00 + 2] * w00 + srcData[i10 + 2] * w10 + srcData[i01 + 2] * w01 + srcData[i11 + 2] * w11;
      dstData[di + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * O(N) 可分离滑动箱式模糊，用于估计低频光照背景场以消除日光灯反光与不均阴影。
 */
function boxBlurChannel(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const temp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const r = Math.max(1, radius);

  // Horizontal pass
  for (let y = 0; y < h; y += 1) {
    const row = y * w;
    let sum = 0;
    let count = 0;
    for (let x = 0; x <= Math.min(w - 1, r); x += 1) {
      sum += src[row + x];
      count += 1;
    }
    for (let x = 0; x < w; x += 1) {
      temp[row + x] = sum / count;
      const nextRight = x + r + 1;
      if (nextRight < w) {
        sum += src[row + nextRight];
        count += 1;
      }
      const dropLeft = x - r;
      if (dropLeft >= 0) {
        sum -= src[row + dropLeft];
        count -= 1;
      }
    }
  }

  // Vertical pass
  for (let x = 0; x < w; x += 1) {
    let sum = 0;
    let count = 0;
    for (let y = 0; y <= Math.min(h - 1, r); y += 1) {
      sum += temp[y * w + x];
      count += 1;
    }
    for (let y = 0; y < h; y += 1) {
      out[y * w + x] = sum / count;
      const nextBottom = y + r + 1;
      if (nextBottom < h) {
        sum += temp[nextBottom * w + x];
        count += 1;
      }
      const dropTop = y - r;
      if (dropTop >= 0) {
        sum -= temp[dropTop * w + x];
        count -= 1;
      }
    }
  }

  return out;
}

/**
 * 教室黑白板去反光与字迹增强：
 * - whiteboard：局部背景除法去除光照阴影与灯管反光，拉白底色并加深马克笔字迹（保留红/蓝/黑原色）。
 * - blackboard：局部高光压制消除日光灯发雾反光，将底板压实为深墨绿/墨黑并提亮粉笔公式笔迹。
 */
export function enhanceBoardCanvas(
  source: HTMLCanvasElement,
  mode: BoardEnhanceMode,
): { canvas: HTMLCanvasElement; appliedMode: Exclude<BoardEnhanceMode, "auto"> } {
  const out = document.createElement("canvas");
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext("2d", { willReadFrequently: true });
  if (!ctx) return { canvas: out, appliedMode: "original" };
  ctx.drawImage(source, 0, 0);

  if (mode === "original") {
    return { canvas: out, appliedMode: "original" };
  }

  const stats = inspectBoardImage(out);
  const resolved: "whiteboard" | "blackboard" =
    mode === "auto" ? stats.detectedBoardType : mode;

  const w = out.width;
  const h = out.height;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // 在 1/4 缩放尺度估计低频光照背景，速度提升 16x 且更平滑无字迹光晕
  const dsW = Math.max(24, Math.round(w / 4));
  const dsH = Math.max(24, Math.round(h / 4));
  const smallCanvas = document.createElement("canvas");
  smallCanvas.width = dsW;
  smallCanvas.height = dsH;
  const smallCtx = smallCanvas.getContext("2d", { willReadFrequently: true });
  if (!smallCtx) return { canvas: out, appliedMode: resolved };
  smallCtx.drawImage(out, 0, 0, dsW, dsH);
  const smallData = smallCtx.getImageData(0, 0, dsW, dsH).data;

  const rChan = new Float32Array(dsW * dsH);
  const gChan = new Float32Array(dsW * dsH);
  const bChan = new Float32Array(dsW * dsH);
  for (let i = 0; i < dsW * dsH; i += 1) {
    const p = i * 4;
    rChan[i] = smallData[p];
    gChan[i] = smallData[p + 1];
    bChan[i] = smallData[p + 2];
  }

  const blurRadius = Math.max(6, Math.round(Math.min(dsW, dsH) * 0.08));
  const bgR = boxBlurChannel(rChan, dsW, dsH, blurRadius);
  const bgG = boxBlurChannel(gChan, dsW, dsH, blurRadius);
  const bgB = boxBlurChannel(bChan, dsW, dsH, blurRadius);

  const scaleX = (dsW - 1) / Math.max(1, w - 1);
  const scaleY = (dsH - 1) / Math.max(1, h - 1);

  for (let y = 0; y < h; y += 1) {
    const by = Math.min(dsH - 1, Math.round(y * scaleY));
    const bRow = by * dsW;
    const rowOff = y * w * 4;

    for (let x = 0; x < w; x += 1) {
      const bx = Math.min(dsW - 1, Math.round(x * scaleX));
      const bi = bRow + bx;
      const di = rowOff + x * 4;

      const sr = data[di];
      const sg = data[di + 1];
      const sb = data[di + 2];
      const lr = Math.max(24, bgR[bi]);
      const lg = Math.max(24, bgG[bi]);
      const lb = Math.max(24, bgB[bi]);

      if (resolved === "whiteboard") {
        // 局部光照除法：去阴影 + 去灯管反光 + 漂白底色 + 压深彩笔
        let nr = (sr / lr) * 250;
        let ng = (sg / lg) * 250;
        let nb = (sb / lb) * 250;
        // S 曲线对比度拉伸：浅底趋近纯白，字迹更清晰锐利
        const lum = 0.299 * nr + 0.587 * ng + 0.114 * nb;
        if (lum > 224) {
          const lift = Math.min(1, (lum - 224) / 26);
          nr = nr + (254 - nr) * lift;
          ng = ng + (254 - ng) * lift;
          nb = nb + (254 - nb) * lift;
        } else {
          // 压深字迹并略增色彩饱和度（保留红蓝公式标注）
          const gain = 1.28;
          nr = 248 - (248 - nr) * gain;
          ng = 248 - (248 - ng) * gain;
          nb = 248 - (248 - nb) * gain;
        }
        data[di] = clampByte(nr);
        data[di + 1] = clampByte(ng);
        data[di + 2] = clampByte(nb);
      } else {
        // 黑板/绿板模式：扣除局部日光灯泛白反光层，恢复深底并放大粉笔高通信号
        const dr = sr - lr;
        const dg = sg - lg;
        const db = sb - lb;
        const chalkDelta = 0.299 * dr + 0.587 * dg + 0.114 * db;
        // 将任意亮度的反光黑板基底归一化至护眼深绿黑（R24, G34, B30）
        const baseR = 24;
        const baseG = 34;
        const baseB = 30;
        if (chalkDelta > 6) {
          // 粉笔笔迹：提亮并保持彩粉笔色相
          const boost = 2.35;
          data[di] = clampByte(baseR + dr * boost + 28);
          data[di + 1] = clampByte(baseG + dg * boost + 28);
          data[di + 2] = clampByte(baseB + db * boost + 28);
        } else {
          // 压制板面反光与噪点
          const damp = 0.45;
          data[di] = clampByte(baseR + dr * damp);
          data[di + 1] = clampByte(baseG + dg * damp);
          data[di + 2] = clampByte(baseB + db * damp);
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return { canvas: out, appliedMode: resolved };
}

/**
 * 一步完成：从源 Canvas 透视拉平 + 去反光增强并编码为高质量 JPEG Blob。
 */
export async function processBoardRectifyAndEnhance(options: {
  sourceCanvas: HTMLCanvasElement;
  corners: QuadCorners;
  mode: BoardEnhanceMode;
  maxSide?: number;
}): Promise<{
  canvas: HTMLCanvasElement;
  blob: Blob;
  appliedMode: Exclude<BoardEnhanceMode, "auto">;
}> {
  const warped = warpPerspectiveCanvas(options.sourceCanvas, options.corners, options.maxSide ?? 1600);
  const { canvas, appliedMode } = enhanceBoardCanvas(warped, options.mode);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => (result ? resolve(result) : reject(new Error("图像编码失败"))),
      "image/jpeg",
      0.92,
    );
  });
  return { canvas, blob, appliedMode };
}
