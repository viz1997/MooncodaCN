/**
 * 二进制 PLY 导出（2026-12-09）
 *
 * ## 为什么不再导出 OBJ
 *
 * 大模型（280MB ASCII PLY / 870 万面）转成 OBJ 文本要 **454MB**：
 *
 *   - 拼 1300 万行字符串 + 一次 `join` —— 峰值 1–2GB
 *   - 这份文本还要**一直留在内存里**（下单上传要用）
 *
 * 二进制 PLY 是同一份几何（顶点 + 颜色 + 三角形），但可以**直接写
 * TypedArray**：没有字符串、没有逐行拼接，133MB 左右、1 秒内写完。
 * 服务器 / 工作室那边 PLY 也是标准格式（Blender 直接打开）。
 *
 * ## 口径跟 OBJ 导出一致
 *
 * - **缩放**先乘（X/Y/Z 三档）
 * - 再**旋转**（先 X 后 Y 后 Z，跟 `obj-exporter.rotateVertex` 同一个公式）
 * - 有旋转时**贴底**（最低点压到 z=0）
 *
 * 不旋转时跟 OBJ 导出一样**不贴底**（避免缩放把模型整体挪位）。
 */

/** 下单 / 导出用的原始网格（索引几何） */
export type PlySourceMesh = {
  /** 3 floats per vertex */
  positions: Float32Array;
  /** 3 indices per triangle */
  indices: Uint32Array;
  /** 3 bytes (r,g,b) per vertex —— 可选 */
  colors?: Uint8Array | null | undefined;
};

export type BinaryPlyOptions = {
  /** 三档缩放（默认 1） */
  scales?: [number, number, number] | undefined;
  /** 旋转角度（度）—— 跟 OBJ 导出口径一样：先 X 后 Y 后 Z */
  rotation?: { x: number; y: number; z: number } | undefined;
  /**
   * 有旋转时是否把最低点压到 z=0（默认 **true**，跟 OBJ 导出一样）
   *
   * 下单上传时传的是 `rotation = 0` —— 那条路本来就不贴底。
   */
  floorSnap?: boolean | undefined;
};

/** 跟 `obj-exporter.rotateVertex` 逐字一致 */
function rotateVertex(
  x: number,
  y: number,
  z: number,
  rotXDeg: number,
  rotYDeg: number,
  rotZDeg: number
): [number, number, number] {
  const totalRotX = (rotXDeg * Math.PI) / 180;
  const cosX = Math.cos(totalRotX);
  const sinX = Math.sin(totalRotX);
  const y1 = y * cosX - z * sinX;
  const z1 = y * sinX + z * cosX;

  const ry = (rotYDeg * Math.PI) / 180;
  const cosY = Math.cos(ry);
  const sinY = Math.sin(ry);
  const x2 = x * cosY + z1 * sinY;
  const z2 = -x * sinY + z1 * cosY;

  if (rotZDeg !== 0) {
    const rz = (rotZDeg * Math.PI) / 180;
    const cosZ = Math.cos(rz);
    const sinZ = Math.sin(rz);
    const x3 = x2 * cosZ - y1 * sinZ;
    const y3 = x2 * sinZ + y1 * cosZ;
    return [x3, y3, z2];
  }
  return [x2, y1, z2];
}

function buildHeader(
  vertexCount: number,
  triangleCount: number,
  withColor: boolean
): string {
  const lines = [
    "ply",
    "format binary_little_endian 1.0",
    "comment Mooncoda binary PLY export",
    `element vertex ${vertexCount}`,
    "property float x",
    "property float y",
    "property float z",
  ];
  if (withColor) {
    lines.push(
      "property uchar red",
      "property uchar green",
      "property uchar blue"
    );
  }
  lines.push(
    `element face ${triangleCount}`,
    "property list uchar int vertex_indices",
    "end_header",
    ""
  );
  return lines.join("\n");
}

/**
 * 把索引几何写成**二进制 PLY** Blob（可带缩放 / 旋转 / 贴底）。
 *
 * 内存：顶点缓冲 + 面缓冲两份 TypedArray（133MB 级的模型大约 180MB），
 * **不会**拼出大字符串。
 */
export function buildBinaryPlyBlob(
  mesh: PlySourceMesh,
  options: BinaryPlyOptions = {}
): Blob {
  const { positions, indices } = mesh;
  const vertexCount = Math.floor(positions.length / 3);
  const triangleCount = Math.floor(indices.length / 3);
  const [sx, sy, sz] = options.scales ?? [1, 1, 1];
  const rot = options.rotation ?? { x: 0, y: 0, z: 0 };
  const hasRotation = rot.x !== 0 || rot.y !== 0 || rot.z !== 0;
  const withColor =
    !!mesh.colors && mesh.colors.length >= vertexCount * 3;
  const stride = withColor ? 15 : 12;

  const vertexBuffer = new ArrayBuffer(vertexCount * stride);
  const dv = new DataView(vertexBuffer);
  let minZ = Infinity;

  for (let i = 0; i < vertexCount; i++) {
    const x = (positions[i * 3] as number) * sx;
    const y = (positions[i * 3 + 1] as number) * sy;
    const z = (positions[i * 3 + 2] as number) * sz;
    let ox = x;
    let oy = y;
    let oz = z;
    if (hasRotation) {
      const r = rotateVertex(x, y, z, rot.x, rot.y, rot.z);
      ox = r[0];
      oy = r[1];
      oz = r[2];
    }
    if (oz < minZ) minZ = oz;
    const offset = i * stride;
    dv.setFloat32(offset, ox, true);
    dv.setFloat32(offset + 4, oy, true);
    dv.setFloat32(offset + 8, oz, true);
    if (withColor) {
      const c = mesh.colors as Uint8Array;
      dv.setUint8(offset + 12, c[i * 3] as number);
      dv.setUint8(offset + 13, c[i * 3 + 1] as number);
      dv.setUint8(offset + 14, c[i * 3 + 2] as number);
    }
  }

  // 有旋转时贴底（跟 OBJ 导出一致；不旋转时不动，避免缩放整体挪位）
  if (hasRotation && (options.floorSnap ?? true) && Number.isFinite(minZ)) {
    for (let i = 0; i < vertexCount; i++) {
      const offset = i * stride + 8;
      dv.setFloat32(offset, (dv.getFloat32(offset, true) as number) - minZ, true);
    }
  }

  const faceBuffer = new ArrayBuffer(triangleCount * 13);
  const fv = new DataView(faceBuffer);
  for (let t = 0; t < triangleCount; t++) {
    const offset = t * 13;
    fv.setUint8(offset, 3);
    fv.setInt32(offset + 1, indices[t * 3] as number, true);
    fv.setInt32(offset + 5, indices[t * 3 + 1] as number, true);
    fv.setInt32(offset + 9, indices[t * 3 + 2] as number, true);
  }

  return new Blob(
    [buildHeader(vertexCount, triangleCount, withColor), vertexBuffer, faceBuffer],
    { type: "application/octet-stream" }
  );
}

/** 浏览器里下载一个 Blob（导出模型按钮用） */
export function downloadBlobFile(blob: Blob, fileName: string): void {
  if (typeof document === "undefined") return;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 给浏览器一点时间开始下载再回收
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}
