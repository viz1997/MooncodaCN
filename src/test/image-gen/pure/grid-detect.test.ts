/**
 * 宫格识别（2026-12-02 重写）
 *
 * 工作室反复报「切到了效果图内容」「单图被切成局部」。现在的判定：
 *
 *   1. **先判断是不是宫格** —— 每个名义格子都要有强内容；内部边界两侧
 *      如果是同一块内容（颜色连续），说明是一整张单图 ⇒ 不分割；
 *   2. **是宫格才切内容包围盒** —— 每个格子取实际内容 bbox，外扩一点点，
 *      预览和下载用同一个矩形；
 *   3. 不是宫格 / 识别不了 ⇒ `isGrid = false`，cells = 整张图，页面整张显示。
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

const BEIGE: Rgb = [230, 220, 210];
const RED: Rgb = [200, 30, 30];
const GREEN: Rgb = [30, 160, 60];
const BLUE: Rgb = [40, 70, 200];
const YELLOW: Rgb = [220, 190, 40];
const PURPLE: Rgb = [150, 50, 180];
const CYAN: Rgb = [30, 170, 190];
const ORANGE: Rgb = [230, 120, 30];
const PINK: Rgb = [220, 90, 150];
const TEAL: Rgb = [40, 130, 120];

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
  it("2×2：认出是宫格，每格内容完整", () => {
    const content = [
      { x: 30, y: 30, w: 130, h: 130 },
      { x: 240, y: 30, w: 130, h: 130 },
      { x: 30, y: 240, w: 130, h: 130 },
      { x: 240, y: 240, w: 130, h: 130 },
    ];
    const colors = [RED, GREEN, BLUE, YELLOW];
    const data = makeImage(
      400,
      400,
      BEIGE,
      content.map((c, i) => ({ ...c, color: colors[i]! }))
    );

    const result = detectGridCells(data, 400, 400, 4);
    expect(result.isGrid).toBe(true);
    expect(result.cells).toHaveLength(4);

    result.cells.forEach((cell, i) => {
      expectContains(cell, content[i]!);
      // 不应该把整张图切成四等份 —— 每格要贴着内容
      expect(cell.width).toBeLessThan(220);
      expect(cell.height).toBeLessThan(220);
    });
  });

  it("3×3：认出九格，内容完整", () => {
    const xs = [20, 120, 220];
    const ys = [20, 120, 220];
    const colors = [RED, GREEN, BLUE, YELLOW, PURPLE, CYAN, ORANGE, PINK, TEAL];
    const content: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 3; col += 1) {
        content.push({ x: xs[col]!, y: ys[row]!, w: 60, h: 60 });
      }
    }
    const data = makeImage(
      300,
      300,
      BEIGE,
      content.map((c, i) => ({ ...c, color: colors[i]! }))
    );

    const result = detectGridCells(data, 300, 300, 9);
    expect(result.isGrid).toBe(true);
    expect(result.cells).toHaveLength(9);
    result.cells.forEach((cell, i) => {
      expectContains(cell, content[i]!);
    });
  });

  it("一整张单图跨过中线 ⇒ 不分割，返回整张", () => {
    // 一个 200×200 的大色块，正好跨过 x=200 / y=200
    const data = makeImage(400, 400, BEIGE, [
      { x: 100, y: 100, w: 200, h: 200, color: RED },
    ]);

    const result = detectGridCells(data, 400, 400, 4);
    expect(result.isGrid).toBe(false);
    expect(result.cells).toEqual([{ x: 0, y: 0, width: 400, height: 400 }]);
  });

  it("整张图都是同一个颜色 ⇒ 不分割", () => {
    const data = makeImage(200, 200, BEIGE, []);
    const result = detectGridCells(data, 200, 200, 4);
    expect(result.isGrid).toBe(false);
    expect(result.cells).toHaveLength(1);
  });

  it("边框颜色不统一（分不清背景）⇒ 不分割", () => {
    const data = makeImage(200, 200, BEIGE, [
      { x: 0, y: 0, w: 100, h: 100, color: RED },
      { x: 100, y: 0, w: 100, h: 100, color: GREEN },
      { x: 0, y: 100, w: 100, h: 100, color: BLUE },
      { x: 100, y: 100, w: 100, h: 100, color: YELLOW },
    ]);
    const result = detectGridCells(data, 200, 200, 4);
    expect(result.isGrid).toBe(false);
    expect(result.cells).toHaveLength(1);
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
