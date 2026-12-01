/**
 * 宫格图「分割」—— 把拼接大图裁成单个分镜（2026-12-01）
 *
 * 模板 `outputMode = "grid"` + `candidateCount = 4 / 9` 时，模型返的是一张
 * 内含 N 个候选的大图。代理商免登录页要能把其中一格**单独下载**（"分割"）。
 *
 * ## 为什么走同源代理
 *
 * R2 公网 URL 没配 `Access-Control-Allow-Origin` ⇒ 直接画到 canvas 会污染，
 * `toDataURL()` 抛 SecurityError；加 `crossOrigin="anonymous"` 又直接 onerror。
 * 唯一可行的方案跟 `stitch-images.ts` 一样：远程 URL 走 `/api/image-gen/thumbnail`
 * 同源代理 → blob URL → 画图。所以这里复用它的 `loadImageElement()`。
 *
 * 纯浏览器工具（document / canvas）⇒ 只能在客户端用；不碰 DB / 网络策略。
 */

import { loadImageElement } from "@/features/canvas/lib/stitch-images";

/** 候选数 → 行列布局（跟 QuadrantGridPicker 的 layoutOf 同一口径） */
export function gridLayoutOf(
  candidateCount: number
): { cols: number; rows: number } | null {
  if (candidateCount === 2) return { cols: 2, rows: 1 };
  if (candidateCount === 4) return { cols: 2, rows: 2 };
  if (candidateCount === 9) return { cols: 3, rows: 3 };
  return null;
}

/**
 * 裁出 composite 的第 `cellIdx` 格（row-major），返回 PNG dataURL。
 *
 * @throws 候选数不支持 / 索引越界 / 图片加载失败 / canvas 创建失败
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

  const img = await loadImageElement(url);
  const cellW = Math.floor(img.naturalWidth / layout.cols);
  const cellH = Math.floor(img.naturalHeight / layout.rows);
  if (cellW <= 0 || cellH <= 0) throw new Error("宫格图像素尺寸异常");

  const col = cellIdx % layout.cols;
  const row = Math.floor(cellIdx / layout.cols);

  const canvas = document.createElement("canvas");
  canvas.width = cellW;
  canvas.height = cellH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("无法创建 canvas 2d context");
  ctx.drawImage(
    img,
    col * cellW,
    row * cellH,
    cellW,
    cellH,
    0,
    0,
    cellW,
    cellH
  );
  return canvas.toDataURL("image/png");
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
