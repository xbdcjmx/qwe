export interface ImageQuality {
  blurScore: number;
  brightness: number;
  warning: string | null;
}

/** 合并float32。 */
export function mergeFloat32(chunks: Float32Array[]): Float32Array {
  const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
  const merged = new Float32Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

/** 处理resample。 */
export function resample(input: Float32Array, fromRate: number, toRate = 16000): Float32Array {
  if (fromRate === toRate || input.length === 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Float32Array(outputLength);
  for (let index = 0; index < outputLength; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(input.length - 1, left + 1);
    const fraction = position - left;
    output[index] = input[left] * (1 - fraction) + input[right] * fraction;
  }
  return output;
}

/** 处理float32int16。 */
export function float32ToInt16(input: Float32Array): Int16Array {
  const output = new Int16Array(input.length);
  for (let index = 0; index < input.length; index += 1) {
    const sample = Math.max(-1, Math.min(1, input[index]));
    output[index] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return output;
}

/** 编码WAV音频。 */
export function encodeWav(chunks: Float32Array[], sourceRate: number, targetRate = 16000): Blob {
  const merged = mergeFloat32(chunks);
  const resampled = resample(merged, sourceRate, targetRate);
  const pcm = float32ToInt16(resampled);
  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);

  const writeText = (offset: number, text: string) => {
    for (let index = 0; index < text.length; index += 1) {
      view.setUint8(offset + index, text.charCodeAt(index));
    }
  };

  writeText(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeText(8, "WAVE");
  writeText(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetRate, true);
  view.setUint32(28, targetRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeText(36, "data");
  view.setUint32(40, pcm.length * 2, true);

  for (let index = 0; index < pcm.length; index += 1) {
    view.setInt16(44 + index * 2, pcm[index], true);
  }
  return new Blob([view], { type: "audio/wav" });
}

/** 计算rms。 */
export function computeRms(buffer: Float32Array): number {
  let sum = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    sum += buffer[index] * buffer[index];
  }
  return Math.sqrt(sum / Math.max(1, buffer.length));
}

/** 处理analyze图像。 */
export function analyzeImage(canvas: HTMLCanvasElement): ImageQuality {
  const width = Math.min(640, canvas.width);
  const height = Math.max(1, Math.round((canvas.height / canvas.width) * width));
  const scratch = document.createElement("canvas");
  scratch.width = width;
  scratch.height = height;
  const context = scratch.getContext("2d", { willReadFrequently: true });
  if (!context) {
    return { blurScore: 0, brightness: 0, warning: null };
  }
  context.drawImage(canvas, 0, 0, width, height);
  const { data } = context.getImageData(0, 0, width, height);
  const gray = new Float32Array(width * height);
  let brightness = 0;
  for (let index = 0; index < width * height; index += 1) {
    const offset = index * 4;
    const value = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    gray[index] = value;
    brightness += value;
  }
  brightness /= width * height;

  let sum = 0;
  let sumSquares = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const index = y * width + x;
      const laplacian =
        gray[index - width] +
        gray[index - 1] -
        4 * gray[index] +
        gray[index + 1] +
        gray[index + width];
      sum += laplacian;
      sumSquares += laplacian * laplacian;
      count += 1;
    }
  }
  const mean = count ? sum / count : 0;
  const variance = count ? sumSquares / count - mean * mean : 0;

  let warning: string | null = null;
  if (variance < 90) warning = "画面可能模糊，建议对准板书重新拍摄。";
  else if (brightness < 45) warning = "光线偏暗，公式区域可能难以识别。";
  else if (brightness > 228) warning = "画面过曝，反光区域可能丢失笔画。";
  return { blurScore: Number(variance.toFixed(1)), brightness: Number(brightness.toFixed(1)), warning };
}

/** 处理drawwaveform。 */
export function drawWaveform(
  canvas: HTMLCanvasElement,
  analyser: AnalyserNode | null,
  active: boolean,
  fallbackAmplitude?: number,
): void {
  const context = canvas.getContext("2d");
  if (!context) return;
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  context.fillStyle = "#FBF9F5";
  context.fillRect(0, 0, width, height);

  context.strokeStyle = "rgba(27,26,23,0.12)";
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(0, height / 2);
  context.lineTo(width, height / 2);
  context.stroke();

  if (!active) {
    context.fillStyle = "rgba(27,26,23,0.22)";
    context.font = "12px Inter, sans-serif";
    context.fillText("等待录音…", 16, height / 2 - 10);
    return;
  }

  const center = height / 2;
  if (!analyser) {
    // 原生 Android 后台保活录音模式：使用原生 PCM 实时 RMS 振幅驱动流畅多柱声波
    const level = Math.max(0.06, Math.min(1, (fallbackAmplitude ?? 0.08) * 3.2));
    const phase = Date.now() / 160;
    const barCount = 42;
    const gap = width / barCount;
    const barWidth = Math.max(2.5, gap * 0.55);
    for (let i = 0; i < barCount; i += 1) {
      const env = Math.sin((i / (barCount - 1)) * Math.PI);
      const wave = 0.45 + 0.55 * Math.abs(Math.sin(phase + i * 0.42));
      const amp = Math.max(2.5, env * wave * level * center * 0.88);
      const x = i * gap + (gap - barWidth) / 2;
      const gradient = context.createLinearGradient(0, center - amp, 0, center + amp);
      gradient.addColorStop(0, "rgba(16,185,129,0.88)");
      gradient.addColorStop(1, "rgba(37,99,235,0.34)");
      context.fillStyle = gradient;
      context.fillRect(x, center - amp, barWidth, amp * 2);
    }
    return;
  }

  const data = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(data);
  const barWidth = Math.max(2, Math.floor(width / (data.length / 4)));

  for (let index = 0; index < data.length; index += 4) {
    const value = (data[index] - 128) / 128;
    const amplitude = Math.abs(value) * center * 0.9;
    const x = (index / data.length) * width;
    const gradient = context.createLinearGradient(0, center - amplitude, 0, center + amplitude);
    gradient.addColorStop(0, "rgba(36,71,184,0.85)");
    gradient.addColorStop(1, "rgba(36,71,184,0.28)");
    context.fillStyle = gradient;
    context.fillRect(x, center - amplitude, barWidth, Math.max(1, amplitude * 2));
  }
}

/** 处理truncate。 */
export function truncate(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}…`;
}

/** 解码课堂录音WAV音频音频切片。 */
export async function decodeAudioToWavChunks(
  file: File,
  chunkSeconds = 20,
): Promise<Array<{ blob: Blob; startMs: number; endMs: number }>> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error("当前浏览器不支持音频解码");
  }
  const ctx = new AudioCtx();
  try {
    const buffer = await ctx.decodeAudioData(await file.arrayBuffer());
    const length = buffer.length;
    const sampleRate = buffer.sampleRate || 16000;
    const channels = Math.max(1, buffer.numberOfChannels);
    const mono = new Float32Array(length);
    for (let ch = 0; ch < channels; ch += 1) {
      const channelData = buffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        mono[i] += channelData[i] / channels;
      }
    }
    const samplesPerChunk = Math.max(sampleRate, Math.floor(sampleRate * chunkSeconds));
    const chunks: Array<{ blob: Blob; startMs: number; endMs: number }> = [];
    for (let offset = 0; offset < length; offset += samplesPerChunk) {
      const endOffset = Math.min(length, offset + samplesPerChunk);
      const slice = mono.subarray(offset, endOffset);
      const blob = encodeWav([slice], sampleRate, 16000);
      chunks.push({
        blob,
        startMs: Math.round((offset / sampleRate) * 1000),
        endMs: Math.round((endOffset / sampleRate) * 1000),
      });
    }
    return chunks;
  } finally {
    await ctx.close().catch(() => null);
  }
}