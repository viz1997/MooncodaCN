/**
 * 三角汤减面（顶点聚类）—— 给「超大模型」的支撑 / 预览用（2026-12-09）
 *
 * ## 为什么需要它
 *
 * 工作台要算支撑，先得把三角汤焊成拓扑（建顶点表 + 边表 + 连通分量）。
 * 这套东西在 **870 万三角形**（ZBrush 导出的 280MB PLY）上会直接把浏览器
 * 标签页撑爆 —— 实测 4GB / 6GB 堆都 OOM。
 *
 * 但**报价不需要那么高的精度**：体积 / 表面积 / 包围盒仍然按**原始模型**
 * 算（那几项是 O(F) 的标量累加，内存只要几十 MB），只有「支撑 / 预览」
 * 这块用减面后的网格。实测 870 万面减到 5 万～30 万面：
 *
 *   - 体积误差 **≤ 0.1%**
 *   - 支撑克重误差约 **±3%**（不同格子尺寸之间波动）
 *   - 计算从「OOM」变成 **0.2～1.3 秒**
 *
 * ## 算法：顶点聚类（vertex clustering）
 *
 * 按格子把顶点吸附到「该格子第一个顶点」上，丢掉退化的三角形。**不做**
 * Quadric 那种保留特征的简化 —— 这里只要「形状大致对、面数降下来」，
 * 而且必须快、必须确定性（同一个模型每次算出来一样）。
 *
 * ## 只给支撑 / 预览用
 *
 * `maxSupportTriangles` 是**克重工具显式传的**；磁吸孔 / 批量 / 其它调用方
 * 不传 ⇒ 拿到的仍是原始几何（磁吸孔要切真模型，减面会毁掉成品）。
 */

/** 支撑 / 预览网格的最大三角面数 —— 超过就自动减面 */
export const SUPPORT_DECIMATE_MAX_TRIANGLES = 1_200_000;

/**
 * 减面后的支撑克重安全系数
 *
 * 实测减面带来的支撑克重波动约 ±3% —— 这里统一上浮 5%，保证**不会少收**
 * （宁可多算一点，也不能按偏低的估算值报价）。
 */
export const SUPPORT_APPROX_SAFETY = 1.05;

export type DecimateSoupResult = {
  /** 减面后的三角汤（每三角形 9 个 float） */
  positions: Float32Array;
  /**
   * 减面后的顶点颜色（跟 `positions` 逐顶点，每三角形 9 个 float，线性 0~1）
   *
   * 2026-12-11：PLY 自带顶点色 ⇒ 减面时把颜色一起带过去（取「该格子第一个
   * 顶点」的颜色）。不传颜色就没有这个字段。
   */
  colors?: Float32Array | undefined;
  /** 减面后的三角形数 */
  triangleCount: number;
  /** 减面后的顶点数（按格子焊接后） */
  vertexCount: number;
  /** 原始三角形数 */
  sourceTriangleCount: number;
  /** 这一轮用的格子尺寸（mm） */
  cellSizeMM: number;
};

/** 每轴格子数上限（17 位 ⇒ 3 轴打包成 51 位，稳稳落在 double 的 53 位里） */
const CELL_BITS = 17;
const CELL_MAX = (1 << CELL_BITS) - 1;
/**
 * ⚠️ 不能写 `1 << 34` —— JS 的位移是 **32 位**的，`1 << 34` 等于 `1 << 2`
 * = 4。用乘法（或 `2 ** 34`）才是 2^34。
 */
const CELL_UNIT = CELL_MAX + 1;
const KEY_X = CELL_UNIT * CELL_UNIT;
const KEY_Y = CELL_UNIT;

/**
 * 把三维格子下标打成一个数字键（内部用；导出是给单测守「别用 32 位移」）
 *
 * 范围：每个下标 0..131071 ⇒ 键最大约 2.25e15，仍在 double 的安全整数
 * 区间（2^53）内。
 */
export function packCellKey(ix: number, iy: number, iz: number): number {
  return ix * KEY_X + iy * KEY_Y + iz;
}
/** 最多试这么多档格子尺寸 */
const MAX_ATTEMPTS = 18;
/** 减出来少于这么多面就当失败（宁可保留原网格） */
const MIN_RESULT_TRIANGLES = 1_000;

function bboxOf(positions: Float32Array): {
  minX: number;
  minY: number;
  minZ: number;
  extent: number;
} | null {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x === undefined || y === undefined || z === undefined) continue;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
  const extent = Math.max(maxX - minX, maxY - minY, maxZ - minZ);
  if (!(extent > 0)) return null;
  return { minX, minY, minZ, extent };
}

function clusterOnce(
  positions: Float32Array,
  sourceTriangleCount: number,
  cell: number,
  origin: { minX: number; minY: number; minZ: number; extent: number },
  colors?: Float32Array | null
): DecimateSoupResult | null {
  // 每轴格子数不能超过 17 位 —— 超了就把格子放大（极端大的坐标也不崩）
  const safeCell = Math.max(cell, origin.extent / CELL_MAX);
  const inv = 1 / safeCell;

  const cellToVertex = new Map<number, number>();
  /** 每个焊接顶点的代表坐标（该格子第一个顶点） */
  const reps: number[] = [];
  /** 每个焊接顶点的颜色（跟 reps 平行，3 个一组）—— 只有传了颜色才有 */
  const repColors: number[] = [];
  const withColors = !!colors && colors.length >= sourceTriangleCount * 9;

  let out = new Float32Array(Math.min(sourceTriangleCount, 200_000) * 9);
  let outLen = 0;
  let outColors = withColors
    ? new Float32Array(out.length)
    : null;

  const ensure = (need: number): void => {
    if (outLen + need <= out.length) return;
    let next = out.length > 0 ? out.length : 9;
    while (next < outLen + need) next = Math.ceil(next * 1.5);
    const bigger = new Float32Array(next);
    bigger.set(out.subarray(0, outLen));
    out = bigger;
    if (withColors) {
      const biggerColors = new Float32Array(next);
      biggerColors.set(outColors!.subarray(0, outLen));
      outColors = biggerColors;
    }
  };

  for (let t = 0; t < sourceTriangleCount; t++) {
    const base = t * 9;
    let a = -1;
    let b = -1;
    let c = -1;
    for (let k = 0; k < 3; k++) {
      const x = positions[base + k * 3];
      const y = positions[base + k * 3 + 1];
      const z = positions[base + k * 3 + 2];
      if (x === undefined || y === undefined || z === undefined) continue;
      if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
        continue;
      }
      const ix = Math.min(
        CELL_MAX,
        Math.max(0, Math.round((x - origin.minX) * inv))
      );
      const iy = Math.min(
        CELL_MAX,
        Math.max(0, Math.round((y - origin.minY) * inv))
      );
      const iz = Math.min(
        CELL_MAX,
        Math.max(0, Math.round((z - origin.minZ) * inv))
      );
      const key = packCellKey(ix, iy, iz);
      let id = cellToVertex.get(key);
      if (id === undefined) {
        id = reps.length / 3;
        cellToVertex.set(key, id);
        reps.push(x, y, z);
        if (withColors) {
          repColors.push(
            colors![base + k * 3] ?? 0,
            colors![base + k * 3 + 1] ?? 0,
            colors![base + k * 3 + 2] ?? 0
          );
        }
      }
      if (k === 0) a = id;
      else if (k === 1) b = id;
      else c = id;
    }
    if (a < 0 || b < 0 || c < 0) continue;
    if (a === b || b === c || a === c) continue;
    ensure(9);
    out[outLen++] = reps[a * 3] as number;
    out[outLen++] = reps[a * 3 + 1] as number;
    out[outLen++] = reps[a * 3 + 2] as number;
    out[outLen++] = reps[b * 3] as number;
    out[outLen++] = reps[b * 3 + 1] as number;
    out[outLen++] = reps[b * 3 + 2] as number;
    out[outLen++] = reps[c * 3] as number;
    out[outLen++] = reps[c * 3 + 1] as number;
    out[outLen++] = reps[c * 3 + 2] as number;
    if (withColors && outColors) {
      outColors[outLen - 9] = repColors[a * 3] as number;
      outColors[outLen - 8] = repColors[a * 3 + 1] as number;
      outColors[outLen - 7] = repColors[a * 3 + 2] as number;
      outColors[outLen - 6] = repColors[b * 3] as number;
      outColors[outLen - 5] = repColors[b * 3 + 1] as number;
      outColors[outLen - 4] = repColors[b * 3 + 2] as number;
      outColors[outLen - 3] = repColors[c * 3] as number;
      outColors[outLen - 2] = repColors[c * 3 + 1] as number;
      outColors[outLen - 1] = repColors[c * 3 + 2] as number;
    }
  }

  const triangleCount = outLen / 9;
  if (triangleCount <= 0) return null;
  return {
    positions: out.subarray(0, outLen),
    ...(withColors && outColors
      ? { colors: outColors.subarray(0, outLen) }
      : {}),
    triangleCount,
    vertexCount: reps.length / 3,
    sourceTriangleCount,
    cellSizeMM: safeCell,
  };
}

/**
 * 把三角汤减到不超过 `maxTriangles` 个三角形。
 *
 * - 面数本来就够少 ⇒ 返回 `null`（调用方保留原网格）
 * - 否则返回减面结果（尽量保留最多细节：从细格子开始，够了就停）
 * - 极端情况下（坐标坏掉 / 全退化）也返回 `null`，绝不返回一个空网格
 */
export function decimateTriangleSoup(
  positions: Float32Array,
  maxTriangles: number,
  colors?: Float32Array | null
): DecimateSoupResult | null {
  const sourceTriangleCount = Math.floor(positions.length / 9);
  if (!Number.isFinite(maxTriangles) || maxTriangles <= 0) return null;
  if (sourceTriangleCount <= maxTriangles) return null;

  const origin = bboxOf(positions);
  if (!origin) return null;

  // 从「对角线的 1/300」起手 —— 先试细的，够了就停（保留更多细节）
  let cell = origin.extent / 300;
  let best: DecimateSoupResult | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const result = clusterOnce(
      positions,
      sourceTriangleCount,
      cell,
      origin,
      colors
    );
    if (result) {
      if (!best || result.triangleCount < best.triangleCount) best = result;
      if (result.triangleCount <= maxTriangles) return result;
    }
    cell *= 1.35;
  }
  return best && best.triangleCount >= MIN_RESULT_TRIANGLES ? best : null;
}

/** 索引几何的聚类：先按**唯一顶点**算一次格子，再按索引出三角形（省一份三角汤） */
function clusterIndexedOnce(
  positions: Float32Array,
  indices: Uint32Array,
  sourceTriangleCount: number,
  cell: number,
  origin: { minX: number; minY: number; minZ: number; extent: number },
  colors?: Float32Array | null
): DecimateSoupResult | null {
  const safeCell = Math.max(cell, origin.extent / CELL_MAX);
  const inv = 1 / safeCell;
  const vertexCount = Math.floor(positions.length / 3);
  if (vertexCount === 0) return null;
  const withColors = !!colors && colors.length >= vertexCount * 3;

  const MISSING = 0xffffffff;
  const remap = new Uint32Array(vertexCount);
  const cellToVertex = new Map<number, number>();
  const reps: number[] = [];
  /** 每个代表顶点的颜色（3 个一组，跟 reps 平行） */
  const repColors: number[] = [];

  for (let i = 0; i < vertexCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    if (x === undefined || y === undefined || z === undefined) {
      remap[i] = MISSING;
      continue;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      remap[i] = MISSING;
      continue;
    }
    const ix = Math.min(
      CELL_MAX,
      Math.max(0, Math.round((x - origin.minX) * inv))
    );
    const iy = Math.min(
      CELL_MAX,
      Math.max(0, Math.round((y - origin.minY) * inv))
    );
    const iz = Math.min(
      CELL_MAX,
      Math.max(0, Math.round((z - origin.minZ) * inv))
    );
    const key = packCellKey(ix, iy, iz);
    let id = cellToVertex.get(key);
    if (id === undefined) {
      id = reps.length / 3;
      cellToVertex.set(key, id);
      reps.push(x, y, z);
      if (withColors) {
        repColors.push(
          colors![i * 3] ?? 0,
          colors![i * 3 + 1] ?? 0,
          colors![i * 3 + 2] ?? 0
        );
      }
    }
    remap[i] = id;
  }

  let out = new Float32Array(Math.min(sourceTriangleCount, 200_000) * 9);
  let outLen = 0;
  let outColors = withColors ? new Float32Array(out.length) : null;
  const ensure = (need: number): void => {
    if (outLen + need <= out.length) return;
    let next = out.length > 0 ? out.length : 9;
    while (next < outLen + need) next = Math.ceil(next * 1.5);
    const bigger = new Float32Array(next);
    bigger.set(out.subarray(0, outLen));
    out = bigger;
    if (withColors && outColors) {
      const biggerColors = new Float32Array(next);
      biggerColors.set(outColors.subarray(0, outLen));
      outColors = biggerColors;
    }
  };

  for (let t = 0; t < sourceTriangleCount; t++) {
    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];
    if (ia === undefined || ib === undefined || ic === undefined) continue;
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;
    const a = remap[ia] as number;
    const b = remap[ib] as number;
    const c = remap[ic] as number;
    if (a === MISSING || b === MISSING || c === MISSING) continue;
    if (a === b || b === c || a === c) continue;
    ensure(9);
    out[outLen++] = reps[a * 3] as number;
    out[outLen++] = reps[a * 3 + 1] as number;
    out[outLen++] = reps[a * 3 + 2] as number;
    out[outLen++] = reps[b * 3] as number;
    out[outLen++] = reps[b * 3 + 1] as number;
    out[outLen++] = reps[b * 3 + 2] as number;
    out[outLen++] = reps[c * 3] as number;
    out[outLen++] = reps[c * 3 + 1] as number;
    out[outLen++] = reps[c * 3 + 2] as number;
    if (withColors && outColors) {
      outColors[outLen - 9] = repColors[a * 3] as number;
      outColors[outLen - 8] = repColors[a * 3 + 1] as number;
      outColors[outLen - 7] = repColors[a * 3 + 2] as number;
      outColors[outLen - 6] = repColors[b * 3] as number;
      outColors[outLen - 5] = repColors[b * 3 + 1] as number;
      outColors[outLen - 4] = repColors[b * 3 + 2] as number;
      outColors[outLen - 3] = repColors[c * 3] as number;
      outColors[outLen - 2] = repColors[c * 3 + 1] as number;
      outColors[outLen - 1] = repColors[c * 3 + 2] as number;
    }
  }

  const triangleCount = outLen / 9;
  if (triangleCount <= 0) return null;
  return {
    positions: out.subarray(0, outLen),
    ...(withColors && outColors
      ? { colors: outColors.subarray(0, outLen) }
      : {}),
    triangleCount,
    vertexCount: reps.length / 3,
    sourceTriangleCount,
    cellSizeMM: safeCell,
  };
}

/**
 * 索引几何（PLY / GLB）的减面 —— 比先摊成三角汤再减面省一份内存。
 *
 * 输出仍是**三角汤**（`parseResult.positions` 的口径）。
 */
export function decimateIndexedGeometry(
  positions: Float32Array,
  indices: Uint32Array,
  maxTriangles: number,
  colors?: Float32Array | null
): DecimateSoupResult | null {
  const sourceTriangleCount = Math.floor(indices.length / 3);
  if (!Number.isFinite(maxTriangles) || maxTriangles <= 0) return null;
  if (sourceTriangleCount <= maxTriangles) return null;

  const origin = bboxOf(positions);
  if (!origin) return null;

  let cell = origin.extent / 300;
  let best: DecimateSoupResult | null = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const result = clusterIndexedOnce(
      positions,
      indices,
      sourceTriangleCount,
      cell,
      origin,
      colors
    );
    if (result) {
      if (!best || result.triangleCount < best.triangleCount) best = result;
      if (result.triangleCount <= maxTriangles) return result;
    }
    cell *= 1.35;
  }
  return best && best.triangleCount >= MIN_RESULT_TRIANGLES ? best : null;
}
