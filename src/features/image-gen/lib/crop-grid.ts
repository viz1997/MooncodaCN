/**
 * 宫格图「分格」—— 识别每个分镜的实际内容区域（2026-12-02 重写）
 *
 * ## 为什么又重写
 *
 * 前两版分别按「等分」和「背景色分隔带」切，真实效果图里还是会切到内容：
 *   - 分镜是圆形徽章 / 主体，外圈有柔和阴影，背景色带并不干净；
 *   - 模型有时**根本没出宫格**（一整张单图），任何切分都会把画面切成局部。
 *
 * 现在的口径：
 *
 * 1. **先判断这张图到底是不是宫格**
 *    - 估背景色（图片四边的众数颜色）；
 *    - 在每个名义单元格里找「强内容」（与背景色差 > 60）；
 *    - 检查内部边界两侧：如果两侧都是强内容、且颜色接近（同一个物体跨过
 *      边界），说明是一整张单图 ⇒ **不分割**，整张显示；
 *    - 边框颜色不统一 / 某些格子没有内容 ⇒ 也不猜，整张显示。
 * 2. **是宫格才切，且切的是「内容包围盒」**
 *    - 每个名义单元格里，取所有内容像素的 bbox（用更宽松的阈值，把阴影/
 *      浅色边缘也算进去 —— 宁可多留一点背景，也不切内容）；
 *    - bbox 外扩一点 padding 再裁；预览和下载用**同一个矩形**。
 *
 * 识别不出来 / 不是宫格时：`isGrid = false`，`cells = [整张图]`，页面整张
 * 显示（可下载 / 引用 / 下单），不会再切成局部。
 *
 * ## 为什么走同源代理
 *
 * R2 公网 URL 没配 `Access-Control-Allow-Origin` ⇒ canvas 会被污染，
 * `getImageData()` / `toDataURL()` 抛 SecurityError。远程图统一走
 * `/api/image-gen/thumbnail` 同源代理 → blob URL → 画图。
 *
 * `detectGridCells` 是零依赖纯函数，可以进单元测试。
 */

import { loadImageElement } from "@/features/canvas/lib/stitch-images";

/** 一个分镜在原图里的实际矩形（像素） */
export interface GridRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 宫格识别结果 */
export interface GridDetection {
  width: number;
  height: number;
  /** 分镜矩形；**不是宫格时只有一个 = 整张图** */
  cells: GridRect[];
  /** 0..1 —— 宫格判定的置信度 */
  confidence: number;
  /** 这张图是不是可分割的宫格 */
  isGrid: boolean;
}

/** 候选数 → 行列布局 */
export function gridLayoutOf(
  candidateCount: number
): { cols: number; rows: number } | null {
  if (candidateCount === 2) return { cols: 2, rows: 1 };
  if (candidateCount === 4) return { cols: 2, rows: 2 };
  if (candidateCount === 9) return { cols: 3, rows: 3 };
  return null;
}

/** 等分矩形 —— 仅作为测试 / 兜底参考 */
export function equalGridRects(
  width: number,
  height: number,
  candidateCount: number
): GridRect[] {
  const layout = gridLayoutOf(candidateCount);
  if (!layout) return [];
  const cellW = width / layout.cols;
  const cellH = height / layout.rows;
  const out: GridRect[] = [];
  for (let row = 0; row < layout.rows; row += 1) {
    for (let col = 0; col < layout.cols; col += 1) {
      out.push({
        x: Math.round(col * cellW),
        y: Math.round(row * cellH),
        width: Math.round(cellW),
        height: Math.round(cellH),
      });
    }
  }
  return out;
}

/** 背景色估计结果 */
interface BackgroundEstimate {
  r: number;
  g: number;
  b: number;
  /** 边框采样里落在主色上的比例（0..1） */
  dominance: number;
}

/** 从图片四边估算背景色 */
function estimateBackground(
  pixels: Uint8ClampedArray,
  width: number,
  height: number
): BackgroundEstimate | null {
  const bins = new Uint32Array(4096);
  const sumR = new Float64Array(4096);
  const sumG = new Float64Array(4096);
  const sumB = new Float64Array(4096);

  let samples = 0;
  const addPixel = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    const r = pixels[i] ?? 0;
    const g = pixels[i + 1] ?? 0;
    const b = pixels[i + 2] ?? 0;
    const bin = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    bins[bin] = (bins[bin] ?? 0) + 1;
    sumR[bin] = (sumR[bin] ?? 0) + r;
    sumG[bin] = (sumG[bin] ?? 0) + g;
    sumB[bin] = (sumB[bin] ?? 0) + b;
    samples += 1;
  };

  const stepX = Math.max(1, Math.floor(width / 160));
  const stepY = Math.max(1, Math.floor(height / 160));
  for (let x = 0; x < width; x += stepX) {
    addPixel(x, 0);
    addPixel(x, height - 1);
  }
  for (let y = 0; y < height; y += stepY) {
    addPixel(0, y);
    addPixel(width - 1, y);
  }
  if (samples === 0) return null;

  let bestBin = 0;
  let bestCount = 0;
  for (let i = 0; i < bins.length; i += 1) {
    const count = bins[i] ?? 0;
    if (count > bestCount) {
      bestCount = count;
      bestBin = i;
    }
  }
  if (bestCount === 0) return null;

  return {
    r: (sumR[bestBin] ?? 0) / bestCount,
    g: (sumG[bestBin] ?? 0) / bestCount,
    b: (sumB[bestBin] ?? 0) / bestCount,
    dominance: bestCount / samples,
  };
}

const STRONG_TOLERANCE = 60;
const BBOX_TOLERANCE = 38;
const BG_MIN_DOMINANCE = 0.5;
const CELL_MIN_CONTENT_RATIO = 0.005;
const CONTINUITY_LIMIT = 0.2;

/**
 * 判断这张图是不是宫格、以及每个宫格的实际内容矩形（纯函数）。
 */
export function detectGridCells(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  candidateCount: number
): GridDetection {
  const whole: GridRect = { x: 0, y: 0, width, height };
  const fallback: GridDetection = {
    width,
    height,
    cells: [whole],
    confidence: 0,
    isGrid: false,
  };

  const layout = gridLayoutOf(candidateCount);
  if (!layout || width < 16 || height < 16) return fallback;

  const background = estimateBackground(pixels, width, height);
  if (!background || background.dominance < BG_MIN_DOMINANCE) return fallback;

  const distSq = (x: number, y: number): number => {
    const i = (y * width + x) * 4;
    const dr = (pixels[i] ?? 0) - background.r;
    const dg = (pixels[i + 1] ?? 0) - background.g;
    const db = (pixels[i + 2] ?? 0) - background.b;
    return dr * dr + dg * dg + db * db;
  };
  const strongTol2 = STRONG_TOLERANCE * STRONG_TOLERANCE;
  const bboxTol2 = BBOX_TOLERANCE * BBOX_TOLERANCE;
  const isStrong = (x: number, y: number) => distSq(x, y) > strongTol2;
  const isContent = (x: number, y: number) => distSq(x, y) > bboxTol2;

  const nominal = equalGridRects(width, height, candidateCount);
  const cellW = width / layout.cols;
  const sampleStep = Math.max(1, Math.floor(Math.min(width, height) / 200));

  // 1) 每个格子都要有足够多的强内容；否则不像宫格
  for (const cell of nominal) {
    let strongCount = 0;
    let total = 0;
    for (let y = cell.y; y < cell.y + cell.height; y += sampleStep) {
      for (let x = cell.x; x < cell.x + cell.width; x += sampleStep) {
        if (isStrong(x, y)) strongCount += 1;
        total += 1;
      }
    }
    if (total > 0 && strongCount / total < CELL_MIN_CONTENT_RATIO) {
      return fallback;
    }
  }

  // 2) 内部边界两侧如果是「同一块内容」⇒ 这是单图，不是宫格
  const d = Math.max(2, Math.round(cellW * 0.01));
  const colorDistSq = (
    ax: number,
    ay: number,
    bx: number,
    by: number
  ): number => {
    const ai = (ay * width + ax) * 4;
    const bi = (by * width + bx) * 4;
    const dr = (pixels[ai] ?? 0) - (pixels[bi] ?? 0);
    const dg = (pixels[ai + 1] ?? 0) - (pixels[bi + 1] ?? 0);
    const db = (pixels[ai + 2] ?? 0) - (pixels[bi + 2] ?? 0);
    return dr * dr + dg * dg + db * db;
  };
  const similarTol2 = 60 * 60;

  for (let k = 1; k < layout.cols; k += 1) {
    const cut = Math.round((width * k) / layout.cols);
    let total = 0;
    let similar = 0;
    for (let y = 0; y < height; y += sampleStep) {
      total += 1;
      if (
        isStrong(cut - d, y) &&
        isStrong(cut + d, y) &&
        colorDistSq(cut - d, y, cut + d, y) <= similarTol2
      ) {
        similar += 1;
      }
    }
    if (total > 0 && similar / total > CONTINUITY_LIMIT) return fallback;
  }
  for (let k = 1; k < layout.rows; k += 1) {
    const cut = Math.round((height * k) / layout.rows);
    let total = 0;
    let similar = 0;
    for (let x = 0; x < width; x += sampleStep) {
      total += 1;
      if (
        isStrong(x, cut - d) &&
        isStrong(x, cut + d) &&
        colorDistSq(x, cut - d, x, cut + d) <= similarTol2
      ) {
        similar += 1;
      }
    }
    if (total > 0 && similar / total > CONTINUITY_LIMIT) return fallback;
  }

  // 3) 每个格子的内容包围盒（**只在名义单元格内部找**，不抢隔壁内容）
  const boxes: GridRect[] = [];
  for (const cell of nominal) {
    const x0 = cell.x;
    const y0 = cell.y;
    const x1 = cell.x + cell.width;
    const y1 = cell.y + cell.height;
    let minX = x1;
    let maxX = x0 - 1;
    let minY = y1;
    let maxY = y0 - 1;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        if (!isContent(x, y)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < minX || maxY < minY) return fallback;
    boxes.push({
      x: minX,
      y: minY,
      width: maxX - minX + 1,
      height: maxY - minY + 1,
    });
  }

  // 四个 / 九个格子的大小应该在同一量级，否则不像宫格
  const areas = boxes.map((b) => b.width * b.height);
  const maxArea = Math.max(...areas);
  const minArea = Math.max(1, Math.min(...areas));
  if (maxArea / minArea > 4) return fallback;

  // 4) padding 只能往里给，**绝不越过名义单元格边界** ——
  //    否则上一格的裁切会带进下一格的内容（截图里看到的「下一行徽章顶部」）。
  const cells = boxes.map((box, i) => {
    const nominalCell = nominal[i]!;
    const pad = Math.max(
      2,
      Math.round(Math.min(box.width, box.height) * 0.015)
    );
    const x = Math.max(nominalCell.x, box.x - pad);
    const y = Math.max(nominalCell.y, box.y - pad);
    const right = Math.min(
      nominalCell.x + nominalCell.width,
      box.x + box.width + pad
    );
    const bottom = Math.min(
      nominalCell.y + nominalCell.height,
      box.y + box.height + pad
    );
    return { x, y, width: right - x, height: bottom - y };
  });

  return { width, height, cells, confidence: 1, isGrid: true };
}

// ============================================
// 浏览器侧：加载图片 / 识别 / 裁剪（带缓存）
// ============================================

const imageCache = new Map<string, Promise<HTMLImageElement>>();
const detectionCache = new Map<string, Promise<GridDetection>>();
const ANALYSIS_MAX = 512;

function loadCachedImage(url: string): Promise<HTMLImageElement> {
  let pending = imageCache.get(url);
  if (!pending) {
    pending = loadImageElement(url);
    imageCache.set(url, pending);
    pending.catch(() => imageCache.delete(url));
  }
  return pending;
}

/** 加载图片 → 缩到分析分辨率 → 识别 → 矩形换算回原图坐标 */
export function detectGridFromUrl(
  url: string,
  candidateCount: 4 | 9
): Promise<GridDetection> {
  const key = `${candidateCount}|${url}`;
  let pending = detectionCache.get(key);
  if (!pending) {
    pending = (async () => {
      const img = await loadCachedImage(url);
      const width = img.naturalWidth || img.width;
      const height = img.naturalHeight || img.height;
      if (width < 1 || height < 1) throw new Error("图片尺寸异常");

      const scale = Math.min(1, ANALYSIS_MAX / Math.max(width, height));
      const aw = Math.max(1, Math.round(width * scale));
      const ah = Math.max(1, Math.round(height * scale));

      const canvas = document.createElement("canvas");
      canvas.width = aw;
      canvas.height = ah;
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (!ctx) throw new Error("无法创建 canvas 2d context");
      ctx.drawImage(img, 0, 0, aw, ah);
      const imageData = ctx.getImageData(0, 0, aw, ah).data;

      const detected = detectGridCells(imageData, aw, ah, candidateCount);
      const inverse = 1 / scale;
      return {
        width,
        height,
        confidence: detected.confidence,
        isGrid: detected.isGrid,
        cells: detected.cells.map((rect) => ({
          x: Math.round(rect.x * inverse),
          y: Math.round(rect.y * inverse),
          width: Math.round(rect.width * inverse),
          height: Math.round(rect.height * inverse),
        })),
      };
    })();
    detectionCache.set(key, pending);
    pending.catch(() => detectionCache.delete(key));
  }
  return pending;
}

/** 按矩形裁出一块（返回 PNG dataURL） */
export async function cropGridRegion(
  url: string,
  rect: GridRect
): Promise<string> {
  const img = await loadCachedImage(url);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  const x = Math.min(Math.max(0, Math.round(rect.x)), Math.max(0, iw - 1));
  const y = Math.min(Math.max(0, Math.round(rect.y)), Math.max(0, ih - 1));
  const w = Math.min(Math.max(1, Math.round(rect.width)), iw - x);
  const h = Math.min(Math.max(1, Math.round(rect.height)), ih - y);

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建 canvas 2d context");
  ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
  return canvas.toDataURL("image/png");
}

/**
 * 老接口：按等分裁第 `cellIdx` 格。
 *
 * @deprecated 页面现在用 `detectGridFromUrl` + `cropGridRegion`；保留给测试/兜底。
 */
export async function cropGridCell(
  url: string,
  candidateCount: number,
  cellIdx: number
): Promise<string> {
  const layout = gridLayoutOf(candidateCount);
  if (!layout) throw new Error("这个候选数不支持分格");
  if (!Number.isInteger(cellIdx) || cellIdx < 0 || cellIdx >= candidateCount) {
    throw new Error("分镜索引超出范围");
  }
  const img = await loadCachedImage(url);
  const rects = equalGridRects(
    img.naturalWidth || img.width,
    img.naturalHeight || img.height,
    candidateCount
  );
  const rect = rects[cellIdx];
  if (!rect) throw new Error("分镜索引超出范围");
  return cropGridRegion(url, rect);
}

/**
 * 按**相对坐标**（0..1）裁一块 —— 给「手动框选」用。
 *
 * 用户在效果图上拖出的矩形存成比例，跟展示尺寸无关；真正下载 / 引用时
 * 再换算成原图像素。
 */
export async function cropImageRegionByRatio(
  url: string,
  region: { x: number; y: number; width: number; height: number }
): Promise<string> {
  const img = await loadCachedImage(url);
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  return cropGridRegion(url, {
    x: region.x * iw,
    y: region.y * ih,
    width: region.width * iw,
    height: region.height * ih,
  });
}

/** 触发浏览器下载一个 dataURL */
export function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
