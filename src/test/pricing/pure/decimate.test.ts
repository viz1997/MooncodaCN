import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  decimateTriangleSoup,
  packCellKey,
  SUPPORT_APPROX_SAFETY,
  SUPPORT_DECIMATE_MAX_TRIANGLES,
} from "@mooncoda/print-tool-core/mesh/decimate";
import { prepareSupportModel } from "@mooncoda/print-tool-core/mesh/support-shell";
import { computeSupportAtPose } from "@mooncoda/print-tool-core/pricing/angle-optimizer";

/**
 * 大模型减面（2026-12-09）
 *
 * 工作室给了一个 280MB / 870 万三角形的 PLY：解析能过，但焊接 + 支撑的
 * 拓扑分析会把浏览器标签页撑爆（4GB / 6GB 都 OOM）。
 *
 * 口径：**体积 / 表面积 / 包围盒仍按原始模型算**，只有「支撑 / 预览」用
 * 减面后的网格，并且支撑克重上浮 5%（不会少收）。
 */

const ROOT = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

/** 生成一个「细分立方体」三角汤：体积精确 = size³ */
function subdividedCube(size: number, segments: number): Float32Array {
  const out: number[] = [];
  const s = size;
  const step = s / segments;
  const pushQuad = (
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number]
  ) => {
    out.push(...a, ...b, ...c, ...a, ...c, ...d);
  };
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < segments; j++) {
      const u0 = i * step;
      const u1 = u0 + step;
      const v0 = j * step;
      const v1 = v0 + step;
      // 前后 (z=0 / z=s) —— 绕序朝外
      pushQuad([u0, v0, 0], [u0, v1, 0], [u1, v1, 0], [u1, v0, 0]);
      pushQuad([u0, v0, s], [u1, v0, s], [u1, v1, s], [u0, v1, s]);
      // 左右 (x=0 / x=s)
      pushQuad([0, u0, v0], [0, u0, v1], [0, u1, v1], [0, u1, v0]);
      pushQuad([s, u0, v0], [s, u1, v0], [s, u1, v1], [s, u0, v1]);
      // 上下 (y=0 / y=s)
      pushQuad([u0, 0, v0], [u1, 0, v0], [u1, 0, v1], [u0, 0, v1]);
      pushQuad([u0, s, v0], [u0, s, v1], [u1, s, v1], [u1, s, v0]);
    }
  }
  return new Float32Array(out);
}

function supportVolume(positions: Float32Array): number {
  const model = prepareSupportModel(positions, { fileName: "cube" });
  return computeSupportAtPose(model, 0, 0, 0, undefined, {
    withShell: false,
  }).supportVolumeMM3;
}

function bbox(positions: Float32Array): { min: number[]; max: number[] } {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i + 2 < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k] as number;
      if (v < (min[k] as number)) min[k] = v;
      if (v > (max[k] as number)) max[k] = v;
    }
  }
  return { min, max };
}

describe("decimateTriangleSoup", () => {
  it("面数没超上限 ⇒ 不动它（返回 null）", () => {
    const cube = subdividedCube(10, 4); // 6 * 2 * 16 = 192 三角形
    expect(decimateTriangleSoup(cube, 1_000)).toBeNull();
  });

  it("超上限 ⇒ 减到上限以内，支撑克重误差 < 5%", () => {
    const cube = subdividedCube(10, 60); // 43,200 三角形
    const beforeSupport = supportVolume(cube);

    const result = decimateTriangleSoup(cube, 30_000);
    expect(result).not.toBeNull();
    expect(result!.triangleCount).toBeLessThanOrEqual(30_000);
    expect(result!.triangleCount).toBeGreaterThan(10_000);
    expect(result!.vertexCount).toBeGreaterThan(0);
    expect(result!.sourceTriangleCount).toBe(cube.length / 9);
    expect(result!.cellSizeMM).toBeGreaterThan(0);

    // 支撑体积跟原始网格对得上（实测真实模型的波动约 ±3%）
    const afterSupport = supportVolume(result!.positions);
    expect(Math.abs(afterSupport / beforeSupport - 1)).toBeLessThan(0.05);

    // 聚类只把顶点吸附到已有顶点上 —— 包围盒不会变大；**最多缩一个格子**
    // （代表点是格子里第一个顶点）。这条同时守住「打包键碰撞」那类 bug：
    // 碰撞会把远处的格子并成一个点，包围盒会缩掉好几个格子。
    const beforeBox = bbox(cube);
    const afterBox = bbox(result!.positions);
    const tol = result!.cellSizeMM * 1.05;
    for (let k = 0; k < 3; k++) {
      // 代表点是**真实顶点** ⇒ 包围盒不会变大
      expect(afterBox.min[k] as number).toBeGreaterThanOrEqual(
        (beforeBox.min[k] as number) - 1e-6
      );
      expect(afterBox.max[k] as number).toBeLessThanOrEqual(
        (beforeBox.max[k] as number) + 1e-6
      );
      // 但极端那一格的代表点可能比边界往里缩一格
      expect(afterBox.min[k] as number).toBeLessThanOrEqual(
        (beforeBox.min[k] as number) + tol
      );
      expect(afterBox.max[k] as number).toBeGreaterThanOrEqual(
        (beforeBox.max[k] as number) - tol
      );
    }
  });

  it("确定性：同一个输入两次结果一样", () => {
    const cube = subdividedCube(10, 40);
    const a = decimateTriangleSoup(cube, 5_000);
    const b = decimateTriangleSoup(cube, 5_000);
    expect(a!.triangleCount).toBe(b!.triangleCount);
    expect(a!.cellSizeMM).toBe(b!.cellSizeMM);
    expect(Array.from(a!.positions.slice(0, 90))).toEqual(
      Array.from(b!.positions.slice(0, 90))
    );
  });

  it("坏输入不崩：空 / 上限非法 / 全 NaN", () => {
    expect(decimateTriangleSoup(new Float32Array(0), 100)).toBeNull();
    expect(decimateTriangleSoup(subdividedCube(10, 4), 0)).toBeNull();
    expect(decimateTriangleSoup(subdividedCube(10, 4), -1)).toBeNull();
    expect(decimateTriangleSoup(subdividedCube(10, 4), Number.NaN)).toBeNull();
    const nan = new Float32Array(9 * 10).fill(Number.NaN);
    expect(decimateTriangleSoup(nan, 1)).toBeNull();
  });

  it("常量口径", () => {
    expect(SUPPORT_DECIMATE_MAX_TRIANGLES).toBe(1_200_000);
    // 上浮 —— 只往上，不会少收
    expect(SUPPORT_APPROX_SAFETY).toBeGreaterThan(1);
    expect(SUPPORT_APPROX_SAFETY).toBe(1.05);
  });

  it("格子键不会碰撞（别再用 32 位位移：`1 << 34` 等于 4）", () => {
    // 32 位位移的经典塌法：ix=1 / iz=4 会跟 (0,0,0) 撞在一起
    expect(packCellKey(1, 0, 0)).not.toBe(packCellKey(0, 0, 4));
    expect(packCellKey(0, 0, 4)).not.toBe(packCellKey(0, 0, 0));

    const keys = new Set<number>();
    for (let ix = 0; ix <= 300; ix += 3) {
      for (let iy = 0; iy <= 300; iy += 7) {
        for (let iz = 0; iz <= 300; iz += 11) {
          keys.add(packCellKey(ix, iy, iz));
        }
      }
    }
    expect(keys.size).toBe(
      Math.ceil(301 / 3) * Math.ceil(301 / 7) * Math.ceil(301 / 11)
    );
    // 键仍落在 double 的安全整数区间
    expect(packCellKey(131071, 131071, 131071)).toBeLessThan(
      Number.MAX_SAFE_INTEGER
    );
  });
});

describe("接线", () => {
  const ZIP = read("src/features/pricing/lib/zip-extractor.ts");
  const CALC = read("src/features/pricing/components/pricing-calculator.tsx");
  const CLIENT = read("src/features/pricing/lib/angle-optimizer-client.ts");
  const BATCH = read("src/features/pricing/lib/batch-processor.ts");
  const MAGNET = read("src/features/magnet/components/magnet-cutter-tool.tsx");
  const ZH = JSON.parse(read("messages/zh.json")) as {
    MaterialPricing: { stats: Record<string, string> };
  };
  const EN = JSON.parse(read("messages/en.json")) as {
    MaterialPricing: { stats: Record<string, string> };
  };

  it("extractModelZip 支持上限参数，只换 positions + 打标记", () => {
    expect(ZIP).toContain("decimateTriangleSoup");
    expect(ZIP).toContain("maxSupportTriangles");
    expect(ZIP).toContain("supportApprox");
    expect(ZIP).toContain("sourceTriangleCount");
    // 只改 positions，指标不动（体积 / 面积 / 包围盒 / 面数是原始模型的）
    expect(ZIP).not.toMatch(/volumeMM3:\s*decimated/);
    expect(ZIP).not.toMatch(/surfaceAreaMM2:\s*decimated/);
  });

  it("克重工具传上限、把 supportApprox 告诉摆盘客户端", () => {
    expect(CALC).toContain("SUPPORT_DECIMATE_MAX_TRIANGLES");
    expect(CALC).toContain("supportApprox:");
    expect(CALC).toContain("supportApproxNotice");
    expect(CALC).toContain("decimatedBadge");
  });

  it("批量克重也走减面（它只算重量，不切模型）", () => {
    expect(BATCH).toContain("SUPPORT_DECIMATE_MAX_TRIANGLES");
    expect(BATCH).toContain("supportApprox");
  });

  it("磁吸孔**不传**减面上限（要切原始几何）", () => {
    const calls = MAGNET.match(/extractModelZip\([\s\S]{0,400}?\)/g) ?? [];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(call).not.toContain("maxSupportTriangles");
    }
  });

  it("摆盘客户端按 5% 上浮减面模型的支撑（worker / 主线程两条路都上浮）", () => {
    expect(CLIENT).toContain("SUPPORT_APPROX_SAFETY");
    expect(CLIENT).toContain("scalePoseApprox");
    expect(CLIENT).toContain("scaleOptimalApprox");
    // pose 的两个返回口都被包了
    const poseApprox = CLIENT.match(/scalePoseApprox\(/g) ?? [];
    expect(poseApprox.length).toBeGreaterThanOrEqual(2);
  });

  it("中英文文案都在", () => {
    for (const stats of [ZH.MaterialPricing.stats, EN.MaterialPricing.stats]) {
      expect(typeof stats.supportApproxNotice).toBe("string");
      expect(typeof stats.decimatedBadge).toBe("string");
    }
  });
});
