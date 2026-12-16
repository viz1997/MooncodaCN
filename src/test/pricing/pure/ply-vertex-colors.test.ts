import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  decimateIndexedGeometry,
  decimateTriangleSoup,
} from "@mooncoda/print-tool-core/mesh/decimate";
import {
  expandPlyColorsToSoup,
  plyVertexColorsToLinear,
  SRGB8_TO_LINEAR,
} from "@/features/pricing/lib/ply-colors";

/**
 * PLY 顶点颜色 → 预览颜色（2026-12-11）
 *
 * 工作室报的是「PLY 格式的模型没有渲染顶点颜色」—— PLY 自带颜色，但预览
 * 一直是灰模。这个文件守住两件事：
 *
 * 1. **颜色换算**：sRGB 8bit → 线性 0~1（three.js 的顶点色口径），三角汤
 *    展开后与 `indexedToSoup` 逐顶点对应。
 * 2. **接线**：解析阶段把颜色放进 `parseResult.vertexColors`，视口真的拿它
 *    当基色（检查视角里问题诊断色仍然优先）。
 */

const ROOT = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("SRGB8_TO_LINEAR", () => {
  it("0 → 0，255 → 1", () => {
    expect(SRGB8_TO_LINEAR[0]).toBeCloseTo(0, 6);
    expect(SRGB8_TO_LINEAR[255]).toBeCloseTo(1, 6);
  });

  it("中间值按 sRGB 曲线走（128 ≈ 0.2159，不是 128/255）", () => {
    expect(SRGB8_TO_LINEAR[128]).toBeCloseTo(0.21586, 4);
    // 直接拿 128/255 当线性 = 0.502 —— 那样画面会发灰发白
    expect(SRGB8_TO_LINEAR[128]).toBeLessThan(0.25);
  });

  it("单调递增", () => {
    for (let i = 1; i < 256; i++) {
      expect(SRGB8_TO_LINEAR[i]!).toBeGreaterThanOrEqual(
        SRGB8_TO_LINEAR[i - 1]!
      );
    }
  });
});

describe("expandPlyColorsToSoup", () => {
  it("按索引展开，每三角形 9 个 float", () => {
    // 3 个顶点：红 / 绿 / 蓝
    const colors = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255]);
    const indices = new Uint32Array([0, 1, 2]);
    const soup = expandPlyColorsToSoup(colors, indices);
    expect(soup).toHaveLength(9);
    expect(soup[0]).toBeCloseTo(1, 6); // 顶点 0（红）
    expect(soup[1]).toBeCloseTo(0, 6);
    expect(soup[4]).toBeCloseTo(1, 6); // 顶点 1（绿）
    expect(soup[8]).toBeCloseTo(1, 6); // 顶点 2（蓝）
  });

  it("下标复用：同一个顶点出现两次 → 颜色一致", () => {
    const colors = new Uint8Array([10, 20, 30]);
    const soup = expandPlyColorsToSoup(
      colors,
      new Uint32Array([0, 0, 0])
    );
    expect(soup[0]).toBeCloseTo(soup[3]!, 6);
    expect(soup[0]).toBeCloseTo(soup[6]!, 6);
    expect(soup[1]).toBeCloseTo(soup[7]!, 6);
  });

  it("坏下标不越界（留在黑色）", () => {
    const colors = new Uint8Array([255, 255, 255]);
    const soup = expandPlyColorsToSoup(
      colors,
      new Uint32Array([0, 9, 99])
    );
    expect(soup[3]).toBe(0);
    expect(soup[7]).toBe(0);
  });
});

describe("plyVertexColorsToLinear", () => {
  it("逐顶点转线性（长度 3×顶点数，跟查表一致）", () => {
    const colors = new Uint8Array([255, 0, 0, 0, 128, 0]);
    const out = plyVertexColorsToLinear(colors, 2);
    expect(out).toHaveLength(6);
    expect(out[0]).toBeCloseTo(1, 6);
    expect(out[4]).toBeCloseTo(SRGB8_TO_LINEAR[128] as number, 6);
  });

  it("顶点数比颜色多时，缺的部分留 0（不越界）", () => {
    const out = plyVertexColorsToLinear(new Uint8Array([255, 255, 255]), 3);
    expect(out).toHaveLength(9);
    expect(out[3]).toBe(0);
    expect(out[8]).toBe(0);
  });
});

describe("减面也要带颜色", () => {
  /** 平面网格三角汤（每格 2 个三角形），颜色按 x 做红色渐变（线性 0~1） */
  function planeSoup(segments: number): {
    positions: Float32Array;
    colors: Float32Array;
  } {
    const step = 10 / segments;
    const pos: number[] = [];
    const col: number[] = [];
    const push = (x: number, y: number): void => {
      pos.push(x, y, 0);
      const t = x / 10;
      col.push(t, 0, 0);
    };
    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < segments; j++) {
        const x0 = i * step;
        const x1 = (i + 1) * step;
        const y0 = j * step;
        const y1 = (j + 1) * step;
        push(x0, y0);
        push(x1, y0);
        push(x1, y1);
        push(x0, y0);
        push(x1, y1);
        push(x0, y1);
      }
    }
    return {
      positions: new Float32Array(pos),
      colors: new Float32Array(col),
    };
  }

  it("decimateTriangleSoup：颜色长度跟 positions 一致，且渐变还在", () => {
    const { positions, colors } = planeSoup(60); // 7200 三角形
    const result = decimateTriangleSoup(positions, 2_000, colors);
    expect(result).not.toBeNull();
    expect(result!.colors).toBeDefined();
    expect(result!.colors!.length).toBe(result!.positions.length);
    // 颜色是按顶点记的 → 拿到的每个值都在 0~1
    let min = 1;
    let max = 0;
    for (const c of result!.colors!) {
      if (c < min) min = c;
      if (c > max) max = c;
    }
    expect(min).toBeGreaterThanOrEqual(0);
    expect(max).toBeLessThanOrEqual(1);
    expect(max).toBeGreaterThan(min);
  });

  it("decimateIndexedGeometry：按顶点色带过去（大 PLY 也有颜色）", () => {
    const segments = 60;
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    const step = 10 / segments;
    for (let i = 0; i <= segments; i++) {
      for (let j = 0; j <= segments; j++) {
        positions.push(i * step, j * step, 0);
        colors.push((i * step) / 10, 0, 0);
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
    const result = decimateIndexedGeometry(
      new Float32Array(positions),
      new Uint32Array(indices),
      2_000,
      new Float32Array(colors)
    );
    expect(result).not.toBeNull();
    expect(result!.colors).toBeDefined();
    expect(result!.colors!.length).toBe(result!.positions.length);
    // 红色分量有变化（不是全 0）
    let max = 0;
    for (let k = 0; k < result!.colors!.length; k += 3) {
      max = Math.max(max, result!.colors![k] ?? 0);
    }
    expect(max).toBeGreaterThan(0.1);
  });

  it("不给颜色就不产出颜色字段", () => {
    const { positions } = planeSoup(60);
    const result = decimateTriangleSoup(positions, 2_000);
    expect(result).not.toBeNull();
    expect(result!.colors).toBeUndefined();
  });
});

describe("GLB：COLOR_0 顶点色 + Kd 不再转换两次", () => {
  const EXTRACTOR = read("src/features/pricing/lib/zip-extractor.ts");

  it("GLB 的顶点色会带到 parseResult.vertexColors（跟 PLY 同一套渲染）", () => {
    // 读 COLOR_0
    expect(EXTRACTOR).toContain("geo.attributes.color");
    // 按 OBJ 的三角形顺序收集
    expect(EXTRACTOR).toContain("colorSoup");
    // 挂到 parseResult
    expect(EXTRACTOR).toContain(
      "parseResult.vertexColors = assets.vertexColors"
    );
  });

  it("写 MTL 的 Kd 之前转成 sRGB（GLTFLoader 给的是线性值）", () => {
    expect(EXTRACTOR).toContain(
      "color.getRGB(srgbScratch, THREE.SRGBColorSpace)"
    );
  });
});

describe("灯光 / 无灯光 + 环境反射", () => {
  const PREVIEW = read(
    "src/features/shared/components/obj-preview/obj-preview.tsx"
  );
  const MATERIALS = read(
    "src/features/shared/components/obj-preview/materials.ts"
  );
  const VIEWPORT = read(
    "src/features/shared/components/model-viewport/model-viewport.tsx"
  );
  const PANEL = read("src/features/pricing/components/model-settings-panel.tsx");
  const CALC = read("src/features/pricing/components/pricing-calculator.tsx");

  it("环境反射：RoomEnvironment + PMREM，不依赖外部 HDR 文件", () => {
    expect(PREVIEW).toContain("RoomEnvironment");
    expect(PREVIEW).toContain("PMREMGenerator");
    expect(PREVIEW).toContain("scene.environment = envTarget.texture");
    expect(PREVIEW).toContain("envTarget.dispose()");
  });

  it("色调映射用 Neutral（保色，比 ACES 更接近实物）", () => {
    expect(PREVIEW).toContain("NeutralToneMapping");
  });

  it("无灯光 = MeshBasicMaterial（不受光照 / 环境反射影响）", () => {
    expect(MATERIALS).toContain("unlit");
    expect(MATERIALS).toContain("MeshBasicMaterial");
    // PBR 那条路带环境反射强度
    expect(MATERIALS).toContain("envMapIntensity");
  });

  it("切换灯光只换材质，不重建几何（相机不会跳）", () => {
    expect(VIEWPORT).toContain("materialRebuildRef");
    expect(VIEWPORT).toContain('lighting === "unlit"');
    expect(VIEWPORT).toContain("mesh.material = next");
    // 重建几何那个 effect 的依赖里**不能**有 lighting（有就会 fitCamera）
    const buildDeps = VIEWPORT.match(
      /\}, \[previewCtx, result, meshPositions, meshColors, textures, [^\]]*\]\);/
    )?.[0];
    expect(buildDeps).toBeTruthy();
    expect(buildDeps).not.toContain("lighting");
  });

  it("药丸上有「灯光 / 无灯光」开关，并把模式传给视口", () => {
    expect(PANEL).toContain("onToggleLighting");
    expect(PANEL).toContain('t("preview.lightingTitle")');
    expect(PANEL).toContain("lighting={lighting}");
    expect(CALC).toContain('useState<"lit" | "unlit">("lit")');
  });

  it("中英文文案都齐", () => {
    const zh = JSON.parse(read("messages/zh.json")) as {
      MaterialPricing: { preview: Record<string, string> };
    };
    const en = JSON.parse(read("messages/en.json")) as {
      MaterialPricing: { preview: Record<string, string> };
    };
    for (const key of ["lighting", "lightingOff", "lightingTitle"]) {
      expect(zh.MaterialPricing.preview[key]).toBeTruthy();
      expect(en.MaterialPricing.preview[key]).toBeTruthy();
    }
  });
});

describe("接线", () => {
  const EXTRACTOR = read("src/features/pricing/lib/zip-extractor.ts");
  const VIEWPORT = read(
    "src/features/shared/components/model-viewport/model-viewport.tsx"
  );
  const PANEL = read("src/features/pricing/components/model-settings-panel.tsx");
  const THUMB = read("src/features/pricing/components/obj-thumbnail.tsx");
  const CALC = read("src/features/pricing/components/pricing-calculator.tsx");

  it("PLY 解析：顶点色进 parseResult.vertexColors（减面那条路也跟着带）", () => {
    expect(EXTRACTOR).toContain("plyVertexColorsToLinear");
    expect(EXTRACTOR).toContain("expandPlyColorsToSoup");
    expect(EXTRACTOR).toContain("vertexColors: previewColors");
    // 减面时把颜色一起传给减面器（大模型也要有颜色）
    expect(EXTRACTOR).toMatch(
      /decimateIndexedGeometry\(\s*positions,\s*trimmedIndices,\s*cap,\s*vertexLinear/
    );
    expect(EXTRACTOR).toContain("vertexColors: decimated.colors");
  });

  it("视口接受 meshColors 并把它当基色", () => {
    expect(VIEWPORT).toContain("meshColors");
    expect(VIEWPORT).toContain("modelColorsRef");
    // 问题诊断色仍然优先：只有 faceColor 判定为「干净面」才用模型颜色
    expect(VIEWPORT).toContain("perVertex");
  });

  it("工作台把 vertexColors 传给视口和缩略图", () => {
    expect(PANEL).toContain("meshColors={model?.parseResult.vertexColors");
    expect(CALC).toContain("colors={model.parseResult.vertexColors}");
    expect(THUMB).toContain("vertexColors: useColors");
  });
});
