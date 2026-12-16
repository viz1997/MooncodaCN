/**
 * PLY 顶点颜色 → 3D 预览的三角汤颜色（2026-12-11）
 *
 * ## 为什么需要这一层
 *
 * PLY（ZBrush / Meshy / Blender 导出）经常**自带顶点颜色**，而 OBJ 没有
 * 标准的顶点色写法 —— 以前 PLY 一律被转成纯几何，预览里就只剩灰模
 * （工作室报的「PLY 格式的模型没有渲染顶点颜色」）。
 *
 * ## 两个口径
 *
 * 1. **颜色是 sRGB，three.js 要线性** —— `PLYLoader` 把 uchar 颜色归一化成
 *    0~1 的 **sRGB** 值；three.js 的 `color` 顶点属性按**线性工作空间**解释。
 *    直接拿 sRGB 当线性用会发灰 / 发白，所以这里过一张 256 项查表。
 * 2. **输出跟三角汤逐顶点对应** —— 每个三角形 9 个 float（RGB × 3 个顶点），
 *    跟 `indexedToSoup(positions, indices)` 的顺序一致，视口可以直接挂到
 *    `geometry.setAttribute("color", …)`。
 *
 * 这个文件**零 import** —— 能进 vitest 的 `unit` project 直接测。
 */

/**
 * sRGB 8bit → 线性 0~1 查表
 *
 * 公式与 three.js 的 `SRGBToLinear` 一致：
 * `c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4`
 */
export const SRGB8_TO_LINEAR: Float32Array = (() => {
  const lut = new Float32Array(256);
  for (let i = 0; i < 256; i++) {
    const c = i / 255;
    lut[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

/**
 * 顶点色（sRGB uchar）→ 每个顶点 3 个线性 float
 *
 * 减面那条路**按顶点**带颜色（索引几何的顶点表），所以先转成逐顶点的
 * 线性数组，再交给 `decimateIndexedGeometry(..., colors)`。
 */
export function plyVertexColorsToLinear(
  colors: Uint8Array,
  vertexCount: number
): Float32Array {
  const out = new Float32Array(vertexCount * 3);
  const count = Math.min(vertexCount, Math.floor(colors.length / 3));
  for (let i = 0; i < count; i++) {
    const b = i * 3;
    out[b] = SRGB8_TO_LINEAR[colors[b] ?? 0] as number;
    out[b + 1] = SRGB8_TO_LINEAR[colors[b + 1] ?? 0] as number;
    out[b + 2] = SRGB8_TO_LINEAR[colors[b + 2] ?? 0] as number;
  }
  return out;
}

/**
 * 索引几何的顶点色 → 三角汤颜色
 *
 * @param colors 每个顶点 3 个 uchar（RGB，sRGB）
 * @param indices 三角形顶点下标（每 3 个一个三角形）
 * @returns 每个三角形 9 个 float（RGB × 3 顶点，**线性** 0~1）
 */
export function expandPlyColorsToSoup(
  colors: Uint8Array,
  indices: Uint32Array
): Float32Array {
  const out = new Float32Array(indices.length * 3);
  const vertexCount = Math.floor(colors.length / 3);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i] ?? 0;
    if (v < 0 || v >= vertexCount) continue; // 坏下标 → 留在黑色，绝不越界
    const base = v * 3;
    out[i * 3] = SRGB8_TO_LINEAR[colors[base] ?? 0] as number;
    out[i * 3 + 1] = SRGB8_TO_LINEAR[colors[base + 1] ?? 0] as number;
    out[i * 3 + 2] = SRGB8_TO_LINEAR[colors[base + 2] ?? 0] as number;
  }
  return out;
}
