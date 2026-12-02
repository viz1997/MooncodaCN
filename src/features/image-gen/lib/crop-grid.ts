/**
 * 宫格图「分格」—— 识别实际分镜位置并裁出局部（2026-12-02 升级）
 *
 * 早期版本按「图片宽高 ÷ N」等分裁切。真实模型出的宫格图经常带：
 *   - 外边距（白边 / 底色边）
 *   - 分镜之间的间隔条（gutter）
 *   - 轻微偏移（不是精确的 1/2、1/3 切分）
 * 等分裁出来就会把隔壁分镜切进来、或者带一条白边。
 *
 * 现在：
 *   1. **智能识别**（`detectGridCells`）—— 纯函数，输入 RGBA 像素：
 *      - 从图片四边估出背景色；
 *      - 按列 / 行算「背景色覆盖率」，找出每条预期分界附近的**整列/整行
 *        背景带**（真实的间隔条 / 白边）；
 *      - 用这些带定位每个分镜的实际矩形；
 *      - 识别不出来 / 结果不合理 ⇒ 退回等分（confidence = 0）。
 *   2. **按矩形裁**（`cropGridRegion`）—— 预览用 CSS background 按同一个
 *      矩形取景，下载用 canvas 按同一个矩形裁剪。两边口径完全一致。
 *
 * ## 为什么走同源代理
 *
 * R2 公网 URL 没配 `Access-Control-Allow-Origin` ⇒ 直接画到 canvas 会污染，
 * `toDataURL()` / `getImageData()` 抛 SecurityError；加 `crossOrigin="anonymous"`
 * 又直接 onerror。远程 URL 一律走 `/api/image-gen/thumbnail` 同源代理 → blob
 * URL → 画图，双向同源，不污染。
 *
 * 纯浏览器工具（document / canvas）⇒ 只能在客户端用；`detectGridCells`
 * 是零依赖纯函数，可以进单元测试。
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
  /** 原图宽高（像素） */
  width: number;
  height: number;
  /** 每个分镜的实际矩形（row-major） */
  cells: GridRect[];
  /** 0..1 —— 识别到的分隔边比例；0 = 退回等分 */
  confidence: number;
}

/** 候选数 → 行列布局（跟 QuadrantGridPicker 的 layoutOf 同一口径） */
export function gridLayoutOf(
  candidateCount: number
): { cols: number; rows: number } | null {
  if (candidateCount === 2) return { cols: 2, rows: 1 };
  if (candidateCount === 4) return { cols: 2, rows: 2 };
  if (candidateCount === 9) return { cols: 3, rows: 3 };
  return null;
}

/** 等分矩形 —— 识别失败时的兜底 */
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

/** 从图片四边估算背景色（宫格外边距 / 间隔条的常见颜色） */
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

/** 每一列 / 每一行的「背景色覆盖率」（0..1） */
function computeBgScores(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  bg: BackgroundEstimate,
  tolerance: number
): { cols: Float32Array; rows: Float32Array } {
  const tol2 = tolerance * tolerance;
  const cols = new Float32Array(width);
  const rows = new Float32Array(height);

  const isBg = (x: number, y: number): boolean => {
    const i = (y * width + x) * 4;
    const dr = (pixels[i] ?? 0) - bg.r;
    const dg = (pixels[i + 1] ?? 0) - bg.g;
    const db = (pixels[i + 2] ?? 0) - bg.b;
    return dr * dr + dg * dg + db * db <= tol2;
  };

  const stepY = Math.max(1, Math.floor(height / 240));
  for (let x = 0; x < width; x += 1) {
    let hits = 0;
    let total = 0;
    for (let y = 0; y < height; y += stepY) {
      if (isBg(x, y)) hits += 1;
      total += 1;
    }
    cols[x] = total > 0 ? hits / total : 0;
  }

  const stepX = Math.max(1, Math.floor(width / 240));
  for (let y = 0; y < height; y += 1) {
    let hits = 0;
    let total = 0;
    for (let x = 0; x < width; x += stepX) {
      if (isBg(x, y)) hits += 1;
      total += 1;
    }
    rows[y] = total > 0 ? hits / total : 0;
  }

  return { cols, rows };
}

interface BoundaryBand {
  start: number;
  end: number;
  detected: boolean;
}

/**
 * 在预期分界附近找一条「整列 / 整行都是背景色」的带。
 *
 * 找到的是间隔条（gutter）或白边的**整段范围**；裁剪时左格止于带起点、
 * 右格始于带终点，间隔条就被排除掉了。
 */
function findBoundaryBand(
  scores: Float32Array,
  expected: number,
  search: number,
  strong: number,
  maxTrim: number
): BoundaryBand {
  const lo = Math.max(0, Math.round(expected - search));
  const hi = Math.min(scores.length - 1, Math.round(expected + search));

  let best: { start: number; end: number; dist: number } | null = null;
  let runStart = -1;
  for (let i = lo; i <= hi + 1; i += 1) {
    const on = i <= hi && (scores[i] ?? 0) >= strong;
    if (on && runStart < 0) runStart = i;
    if (!on && runStart >= 0) {
      const start = runStart;
      const end = i - 1;
      const center = (start + end) / 2;
      const dist = Math.abs(center - expected);
      if (
        !best ||
        dist < best.dist ||
        (dist === best.dist && end - start > best.end - best.start)
      ) {
        best = { start, end, dist };
      }
      runStart = -1;
    }
  }

  if (!best) {
    return {
      start: Math.round(expected),
      end: Math.round(expected),
      detected: false,
    };
  }

  // 背景带可能一路延伸进「本身也是白底」的分镜里 —— 用 maxTrim 限制裁剪量，
  // 宁可多留一点边，也不要把分镜内容切掉。
  const start = Math.max(best.start, Math.round(expected - maxTrim));
  const end = Math.min(best.end, Math.round(expected + maxTrim));
  if (end < start) {
    return {
      start: Math.round(expected),
      end: Math.round(expected),
      detected: false,
    };
  }
  return { start, end, detected: true };
}

/** 从图片边缘往里数「连续背景列 / 行」的宽度（外边距） */
function outerMargin(
  scores: Float32Array,
  fromStart: boolean,
  limit: number,
  strong: number
): number {
  const max = Math.min(Math.max(0, limit), scores.length);
  let count = 0;
  for (let k = 0; k < max; k += 1) {
    const idx = fromStart ? k : scores.length - 1 - k;
    if ((scores[idx] ?? 0) >= strong) count += 1;
    else break;
  }
  return count;
}

/**
 * 智能识别宫格分镜位置（纯函数）。
 *
 * @param pixels          RGBA 像素（长度 = width * height * 4）
 * @param width           图片宽（分析用分辨率）
 * @param height          图片高
 * @param candidateCount  2 / 4 / 9
 */
export function detectGridCells(
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
  candidateCount: number,
  opts: { tolerance?: number } = {}
): GridDetection {
  const fallback: GridDetection = {
    width,
    height,
    cells: equalGridRects(width, height, candidateCount),
    confidence: 0,
  };
  const layout = gridLayoutOf(candidateCount);
  if (!layout || width < 8 || height < 8) return fallback;

  const tolerance = opts.tolerance ?? 30;
  const background = estimateBackground(pixels, width, height);
  // 边框颜色不够统一 ⇒ 分不清「背景」和「内容」，不猜，退回等分
  if (!background || background.dominance < 0.35) return fallback;

  const { cols: colScores, rows: rowScores } = computeBgScores(
    pixels,
    width,
    height,
    background,
    tolerance
  );

  const strong = 0.9;
  const cellW = width / layout.cols;
  const cellH = height / layout.rows;
  const searchX = Math.max(3, Math.round(cellW * 0.18));
  const searchY = Math.max(3, Math.round(cellH * 0.18));
  const trimX = Math.max(2, Math.round(cellW * 0.12));
  const trimY = Math.max(2, Math.round(cellH * 0.12));
  const outerX = Math.max(2, Math.round(cellW * 0.2));
  const outerY = Math.max(2, Math.round(cellH * 0.2));

  // 整张图几乎全是背景色 ⇒ 没有内容可切，退回等分
  let allBgCols = true;
  for (let x = 0; x < width; x += Math.max(1, Math.floor(width / 200))) {
    if ((colScores[x] ?? 0) < strong - 0.05) {
      allBgCols = false;
      break;
    }
  }
  let allBgRows = true;
  for (let y = 0; y < height; y += Math.max(1, Math.floor(height / 200))) {
    if ((rowScores[y] ?? 0) < strong - 0.05) {
      allBgRows = false;
      break;
    }
  }
  if (allBgCols && allBgRows) return fallback;

  const xBands: BoundaryBand[] = [];
  let found = 0;
  for (let k = 1; k < layout.cols; k += 1) {
    const band = findBoundaryBand(
      colScores,
      (width * k) / layout.cols,
      searchX,
      strong,
      trimX
    );
    if (band.detected) found += 1;
    xBands.push(band);
  }
  const yBands: BoundaryBand[] = [];
  for (let k = 1; k < layout.rows; k += 1) {
    const band = findBoundaryBand(
      rowScores,
      (height * k) / layout.rows,
      searchY,
      strong,
      trimY
    );
    if (band.detected) found += 1;
    yBands.push(band);
  }

  const leftMargin = outerMargin(colScores, true, outerX, strong);
  const rightMargin = outerMargin(colScores, false, outerX, strong);
  const topMargin = outerMargin(rowScores, true, outerY, strong);
  const bottomMargin = outerMargin(rowScores, false, outerY, strong);

  const xEdges: number[] = [leftMargin];
  for (const band of xBands) xEdges.push(band.start, band.end + 1);
  xEdges.push(width - rightMargin);

  const yEdges: number[] = [topMargin];
  for (const band of yBands) yEdges.push(band.start, band.end + 1);
  yEdges.push(height - bottomMargin);

  const minCellW = Math.max(2, Math.floor(width / (layout.cols * 3)));
  const minCellH = Math.max(2, Math.floor(height / (layout.rows * 3)));

  const cells: GridRect[] = [];
  for (let row = 0; row < layout.rows; row += 1) {
    for (let col = 0; col < layout.cols; col += 1) {
      const x0 = xEdges[col * 2] ?? 0;
      const x1 = xEdges[col * 2 + 1] ?? width;
      const y0 = yEdges[row * 2] ?? 0;
      const y1 = yEdges[row * 2 + 1] ?? height;
      const w = x1 - x0;
      const h = y1 - y0;
      if (w < minCellW || h < minCellH) return fallback;
      cells.push({ x: x0, y: y0, width: w, height: h });
    }
  }

  const boundaries = layout.cols - 1 + layout.rows - 1;
  const confidence = boundaries > 0 ? found / boundaries : 0;
  return { width, height, cells, confidence };
}

// ============================================
// 浏览器侧：加载图片 / 识别 / 裁剪（带缓存）
// ============================================

const imageCache = new Map<string, Promise<HTMLImageElement>>();
const detectionCache = new Map<string, Promise<GridDetection>>();
const ANALYSIS_MAX = 1024;

function loadCachedImage(url: string): Promise<HTMLImageElement> {
  let pending = imageCache.get(url);
  if (!pending) {
    pending = loadImageElement(url);
    imageCache.set(url, pending);
    pending.catch(() => imageCache.delete(url));
  }
  return pending;
}

/**
 * 加载图片 → 缩到分析分辨率 → 智能识别 → 把矩形换算回原图坐标。
 * 同一个 URL + 候选数只算一次。
 */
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
 * @deprecated 页面现在用 `detectGridFromUrl` + `cropGridRegion` 按实际位置裁；
 * 这个保留给单元测试 / 兜底调用。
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

/** 触发浏览器下载一个 dataURL */
export function downloadDataUrl(dataUrl: string, filename: string): void {
  const a = document.createElement("a");
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}
