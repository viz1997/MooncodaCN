/**
 * 宫格智能识别（2026-12-02）
 *
 * 工作室的要求：「宫格图分割要按照实际位置，把图片局部给裁剪，需要智能识别」+
 * 「还是会分割到效果图内容导致局部」。
 *
 * 判定口径（第二次修正后）：
 *   - 切点放在**背景带的正中间** ⇒ 切点永远落在背景像素上，不会切进分镜内容；
 *   - 外边距不往里收 ⇒ 宁可多留白，也不切内容；
 *   - 识别不出来（边框颜色不统一 / 纯色图）⇒ 退回等分。
 *
 * 这一组用合成图验证：实际矩形、偏移间隔条、内容完整性、兜底。
 */

import { describe, expect, it } from "vitest";

import {
  detectGridCells,
  equalGridRects,
  type GridRect,
} from "@/features/image-gen/lib/crop-grid";

type Rgb = [number, number, number];

interface CellSpec {
  x: number;
  y: number;
  w: number;
  h: number;
  color: Rgb;
}

function makeImage(
  width: number,
  height: number,
  background: Rgb,
  cells: CellSpec[]
): Uint8ClampedArray {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = background[0];
    data[i * 4 + 1] = background[1];
    data[i * 4 + 2] = background[2];
    data[i * 4 + 3] = 255;
  }
  for (const cell of cells) {
    for (let y = cell.y; y < cell.y + cell.h; y += 1) {
      for (let x = cell.x; x < cell.x + cell.w; x += 1) {
        const i = (y * width + x) * 4;
        data[i] = cell.color[0];
        data[i + 1] = cell.color[1];
        data[i + 2] = cell.color[2];
      }
    }
  }
  return data;
}

const WHITE: Rgb = [255, 255, 255];
const RED: Rgb = [200, 30, 30];
const GREEN: Rgb = [30, 160, 60];
const BLUE: Rgb = [40, 70, 200];
const YELLOW: Rgb = [220, 190, 40];
const PURPLE: Rgb = [150, 50, 180];
const CYAN: Rgb = [30, 170, 190];
const ORANGE: Rgb = [230, 120, 30];
const PINK: Rgb = [220, 90, 150];
const TEAL: Rgb = [40, 130, 120];

function expectClose(actual: number, expected: number, tolerance = 3): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(tolerance);
}

/** 分镜矩形**完整包含**原始内容（不能切到内容） */
function expectContains(
  cell: GridRect,
  content: { x: number; y: number; w: number; h: number }
): void {
  expect(cell.x).toBeLessThanOrEqual(content.x);
  expect(cell.y).toBeLessThanOrEqual(content.y);
  expect(cell.x + cell.width).toBeGreaterThanOrEqual(content.x + content.w);
  expect(cell.y + cell.height).toBeGreaterThanOrEqual(content.y + content.h);
}

describe("detectGridCells", () => {
  it("2×2：切点落在背景带中间，四格内容都完整", () => {
    // 400×400：外边距 20，间隔条 20，每格 170
    const content = [
      { x: 20, y: 20, w: 170, h: 170 },
      { x: 210, y: 20, w: 170, h: 170 },
      { x: 20, y: 210, w: 170, h: 170 },
      { x: 210, y: 210, w: 170, h: 170 },
    ];
    const colors = [RED, GREEN, BLUE, YELLOW];
    const data = makeImage(
      400,
      400,
      WHITE,
      content.map((c, i) => ({ ...c, color: colors[i]! }))
    );

    const result = detectGridCells(data, 400, 400, 4);
    expect(result.cells).toHaveLength(4);
    expect(result.confidence).toBeGreaterThan(0);

    // 竖切在 200、横切在 200（间隔条 190..209 / 190..209 的中点附近）
    expectClose(result.cells[0]!.x + result.cells[0]!.width, 200);
    expectClose(result.cells[0]!.y + result.cells[0]!.height, 200);

    result.cells.forEach((cell, i) => {
      expectContains(cell, content[i]!);
    });
  });

  it("3×3：九格内容都完整，切点在间隔条里", () => {
    // 300×300：外边距 15，间隔条 12，每格 82
    const xs = [15, 109, 203];
    const ys = [15, 109, 203];
    const colors = [RED, GREEN, BLUE, YELLOW, PURPLE, CYAN, ORANGE, PINK, TEAL];
    const content: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        content.push({ x: xs[col]!, y: ys[row]!, w: 82, h: 82 });
      }
    }
    const data = makeImage(
      300,
      300,
      WHITE,
      content.map((c, i) => ({ ...c, color: colors[i]! }))
    );

    const result = detectGridCells(data, 300, 300, 9);
    expect(result.cells).toHaveLength(9);
    expect(result.confidence).toBeGreaterThan(0);

    // 竖切 ≈ 103 / 197（间隔条 97..108、191..202 的中点）
    expectClose(result.cells[0]!.width, 103, 4);
    expectClose(result.cells[1]!.width, 94, 4);

    result.cells.forEach((cell, i) => {
      expectContains(cell, content[i]!);
    });
  });

  it("间隔条偏移：切点跟着实际位置走，仍然不切内容", () => {
    // 500×500：左内容 20..259，间隔条 260..279，右内容 280..479
    const left = { x: 20, y: 20, w: 240, h: 460 };
    const right = { x: 280, y: 20, w: 200, h: 460 };
    const data = makeImage(500, 500, WHITE, [
      { ...left, color: RED },
      { ...right, color: GREEN },
    ]);

    const result = detectGridCells(data, 500, 500, 2);
    expect(result.cells).toHaveLength(2);
    expect(result.confidence).toBeGreaterThan(0);

    // 切点必须在两段内容之间（260..279），不能落进任一侧内容
    const cut = result.cells[0]!.x + result.cells[0]!.width;
    expect(cut).toBeGreaterThan(left.x + left.w - 1);
    expect(cut).toBeLessThan(right.x + 1);
    expectClose(cut, 270, 6);

    expectContains(result.cells[0]!, left);
    expectContains(result.cells[1]!, right);
  });

  it("没有边距 / 边框颜色不统一 ⇒ 退回等分（不猜）", () => {
    // 四块直接铺满，边框是四种颜色 ⇒ 分不清背景
    const data = makeImage(200, 200, WHITE, [
      { x: 0, y: 0, w: 100, h: 100, color: RED },
      { x: 100, y: 0, w: 100, h: 100, color: GREEN },
      { x: 0, y: 100, w: 100, h: 100, color: BLUE },
      { x: 100, y: 100, w: 100, h: 100, color: YELLOW },
    ]);

    const result = detectGridCells(data, 200, 200, 4);
    expect(result.confidence).toBe(0);
    expect(result.cells).toEqual(equalGridRects(200, 200, 4));
  });

  it("整张图都是同一个颜色 ⇒ 退回等分", () => {
    const data = makeImage(200, 200, WHITE, []);
    const result = detectGridCells(data, 200, 200, 4);
    expect(result.confidence).toBe(0);
    expect(result.cells).toEqual(equalGridRects(200, 200, 4));
  });
});

describe("equalGridRects", () => {
  it("2 / 4 / 9 的等分兜底", () => {
    expect(equalGridRects(400, 400, 2)).toEqual([
      { x: 0, y: 0, width: 200, height: 400 },
      { x: 200, y: 0, width: 200, height: 400 },
    ]);
    expect(equalGridRects(400, 400, 4)).toHaveLength(4);
    expect(equalGridRects(300, 300, 9)).toHaveLength(9);
  });
});
