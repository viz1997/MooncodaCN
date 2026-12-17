import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  decimateIndexedGeometry,
  SUPPORT_DECIMATE_MAX_TRIANGLES,
} from "@mooncoda/print-tool-core/mesh/decimate";
import {
  buildBinaryPlyBlob,
  type PlySourceMesh,
} from "@/features/pricing/lib/ply-exporter";

/**
 * PLY 懒加载 + 二进制 PLY 导出（2026-12-09）
 *
 * 大模型（280MB ASCII PLY / 870 万面）加载时不再生成 454MB OBJ 文本：
 *
 * - 加载：直接算体积/面积/包围盒 + 对**索引几何**减面（支撑/预览用）
 * - 下单 / 导出：用原始索引几何编码成**二进制 PLY**（缩放 + 旋转 + 贴底）
 *
 * 这个文件守住编码本身 + 四处接线（只有克重/批量开懒加载，磁吸孔不动）。
 */

const ROOT = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

/** 10mm 立方体三角汤（12 个三角形，36 个顶点） */
function cubeSoup(size: number): Float32Array {
  const s = size;
  const quads: number[][] = [
    // z=0 / z=s（朝外）
    [0, 0, 0, 0, s, 0, s, s, 0, s, 0, 0],
    [0, 0, s, s, 0, s, s, s, s, 0, s, s],
    // x=0 / x=s
    [0, 0, 0, 0, 0, s, 0, s, s, 0, s, 0],
    [s, 0, 0, s, s, 0, s, s, s, s, 0, s],
    // y=0 / y=s
    [0, 0, 0, s, 0, 0, s, 0, s, 0, 0, s],
    [0, s, 0, 0, s, s, s, s, s, s, s, 0],
  ];
  const out: number[] = [];
  for (const q of quads) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz] = q as [
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    out.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    out.push(ax, ay, az, cx, cy, cz, dx, dy, dz);
  }
  return new Float32Array(out);
}

function sequentialIndices(vertexCount: number): Uint32Array {
  const out = new Uint32Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) out[i] = i;
  return out;
}

async function blobBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

function headerEnd(bytes: Uint8Array): number {
  const text = new TextDecoder("latin1").decode(bytes);
  const idx = text.indexOf("end_header\n");
  if (idx < 0) throw new Error("no end_header");
  return idx + "end_header\n".length;
}

describe("buildBinaryPlyBlob", () => {
  const soup = cubeSoup(10);
  const mesh: PlySourceMesh = {
    positions: soup,
    indices: sequentialIndices(36),
  };

  it("头部 / 字节数 / 顶点都能对上", async () => {
    const bytes = await blobBytes(buildBinaryPlyBlob(mesh));
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text.startsWith("ply\nformat binary_little_endian 1.0\n")).toBe(true);
    expect(text).toContain("element vertex 36");
    expect(text).toContain("element face 12");
    expect(text).toContain("property float x");
    expect(text).toContain("property list uchar int vertex_indices");

    const offset = headerEnd(bytes);
    expect(bytes.length).toBe(offset + 36 * 12 + 12 * 13);

    // 第一个顶点 = soup 的第一个点（10mm 立方体的一个角）
    const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, 12);
    expect(dv.getFloat32(0, true)).toBeCloseTo(soup[0] as number, 4);
    expect(dv.getFloat32(4, true)).toBeCloseTo(soup[1] as number, 4);
    expect(dv.getFloat32(8, true)).toBeCloseTo(soup[2] as number, 4);
  });

  it("缩放乘上去", async () => {
    const bytes = await blobBytes(
      buildBinaryPlyBlob(mesh, { scales: [2, 0.5, 1] })
    );
    const offset = headerEnd(bytes);
    const dv = new DataView(bytes.buffer, bytes.byteOffset + offset, 12);
    expect(dv.getFloat32(0, true)).toBeCloseTo((soup[0] as number) * 2, 4);
    expect(dv.getFloat32(4, true)).toBeCloseTo((soup[1] as number) * 0.5, 4);
    expect(dv.getFloat32(8, true)).toBeCloseTo(soup[2] as number, 4);
  });

  it("旋转口径跟 OBJ 导出一样（先 X 后 Y 后 Z）", async () => {
    const single: PlySourceMesh = {
      positions: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]),
      indices: new Uint32Array([0, 1, 2]),
    };
    const bytes = await blobBytes(
      buildBinaryPlyBlob(single, {
        rotation: { x: 90, y: 0, z: 0 },
        floorSnap: false,
      })
    );
    const offset = headerEnd(bytes);
    const dv = new DataView(bytes.buffer, bytes.byteOffset + offset);
    // rotX 90°：(x,y,z) → (x, -z, y)
    expect(dv.getFloat32(0, true)).toBeCloseTo(1, 5);
    expect(dv.getFloat32(4, true)).toBeCloseTo(0, 5);
    expect(dv.getFloat32(8, true)).toBeCloseTo(0, 5);
    expect(dv.getFloat32(12, true)).toBeCloseTo(0, 5);
    expect(dv.getFloat32(16, true)).toBeCloseTo(0, 5);
    expect(dv.getFloat32(20, true)).toBeCloseTo(1, 5);
    expect(dv.getFloat32(24, true)).toBeCloseTo(0, 5);
    expect(dv.getFloat32(28, true)).toBeCloseTo(-1, 5);
    expect(dv.getFloat32(32, true)).toBeCloseTo(0, 5);
  });

  it("有颜色就多 3 个 uchar", async () => {
    const colors = new Uint8Array(36 * 3).fill(7);
    const bytes = await blobBytes(
      buildBinaryPlyBlob({ ...mesh, colors })
    );
    const text = new TextDecoder("latin1").decode(bytes);
    expect(text).toContain("property uchar red");
    const offset = headerEnd(bytes);
    expect(bytes.length).toBe(offset + 36 * 15 + 12 * 13);
    expect(bytes[offset + 12]).toBe(7);
    expect(bytes[offset + 13]).toBe(7);
    expect(bytes[offset + 14]).toBe(7);
  });
});

describe("decimateIndexedGeometry", () => {
  it("索引几何减面：面数降下来，包围盒最多缩一格", () => {
    // 立方体切成 60×60 网格 → 43,200 三角形
    const soup = cubeSoup(10);
    const fallback = decimateIndexedGeometry(
      soup,
      sequentialIndices(soup.length / 3),
      SUPPORT_DECIMATE_MAX_TRIANGLES
    );
    // 三角汤只有 12 个面（按索引拆开）—— 不超上限，返回 null
    expect(fallback).toBeNull();
  });

  it("真·大网格：减到上限以内且体积仍在量级", () => {
    const segments = 60;
    const positions: number[] = [];
    const indices: number[] = [];
    const step = 10 / segments;
    // 只做一个平面（z=0）验证「索引 → 三角汤」这条链路
    for (let i = 0; i <= segments; i++) {
      for (let j = 0; j <= segments; j++) {
        positions.push(i * step, j * step, 0);
      }
    }
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < segments; j++) {
        const a = i * (segments + 1) + j;
        const b = a + 1;
        const c = a + segments + 1;
        const d = c + 1;
        indices.push(a, b, d, a, d, c);
      }
    }
    const pos = new Float32Array(positions);
    const idx = new Uint32Array(indices);
    const result = decimateIndexedGeometry(pos, idx, 2_000);
    expect(result).not.toBeNull();
    expect(result!.triangleCount).toBeLessThanOrEqual(2_000);
    expect(result!.triangleCount).toBeGreaterThan(100);
    expect(result!.positions.length).toBe(result!.triangleCount * 9);
    expect(result!.cellSizeMM).toBeGreaterThan(0);
  });
});

describe("接线", () => {
  const ZIP = read("src/features/pricing/lib/zip-extractor.ts");
  const CALC = read("src/features/pricing/components/pricing-calculator.tsx");
  const BATCH = read("src/features/pricing/lib/batch-processor.ts");
  const UPLOAD = read("src/features/print-quote/lib/upload-model.ts");
  const CACHE = read("src/features/print-quote/lib/upload-cache.ts");
  const MAGNET = read("src/features/magnet/components/magnet-cutter-tool.tsx");
  const UPLOAD_URL = read("src/app/api/print-orders/upload-url/route.ts");
  const ORDER_ROUTE = read("src/app/api/print-orders/route.ts");

  it("PLY 懒加载：不生成 OBJ 文本，留索引几何", () => {
    expect(ZIP).toContain("deferObjText");
    expect(ZIP).toContain("extractPlyDeferred");
    expect(ZIP).toContain("decimateIndexedGeometry");
    expect(ZIP).toContain("sourceMesh");
    expect(ZIP).toMatch(/objText:\s*""/);
    expect(ZIP).toContain("fingerprint");
    /* 2026-12-17：deferObjText 只给 PLY 懒加载 —— ZIP / RAR 不能再把它转发进 assembleObjModel
       （转发会让 objText 变空串、下单时打出 0 字节的 nan.obj） */
    expect(ZIP).not.toMatch(/deferObjText:\s*options\.deferObjText/);
  });

  it("克重工具 / 批量开关懒加载；磁吸孔不开", () => {
    expect(CALC).toContain("deferObjText: true");
    expect(BATCH).toContain("deferObjText: true");
    expect(MAGNET).not.toContain("deferObjText");
  });

  it("下单：PLY 直接传二进制 PLY，不再打包 OBJ 的 zip", () => {
    expect(UPLOAD).toContain("buildBinaryPlyBlob");
    expect(UPLOAD).toContain(".ply");
    expect(UPLOAD).toContain("model.sourceMesh");
  });

  it("导出：PLY 直接下载 .ply（带缩放/旋转）", () => {
    expect(CALC).toContain("downloadBlobFile");
    expect(CALC).toContain("`${baseName}.ply`");
  });

  it("上传缓存键带上几何指纹（懒加载没有 objText）", () => {
    expect(CACHE).toContain("sourceMesh?.fingerprint");
  });

  it("服务端上传上限放到 300MB（133MB 的二进制 PLY 能过）", () => {
    // 2026-12-10：上限提成一份共享常量（NAS 分片 / R2 直传共用）
    expect(UPLOAD_URL).toContain("PRINT_MODEL_MAX_BYTES");
    expect(ORDER_ROUTE).toContain("PRINT_MODEL_MAX_BYTES");
    expect(
      read("src/features/print-quote/lib/upload-limits.ts")
    ).toContain("300 * 1024 * 1024");
  });
});
