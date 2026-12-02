/**
 * 宫格智能识别（2026-12-02）
 *
 * 工作室的要求：「宫格图分割要按照实际位置，把图片局部给裁剪，需要智能识别」。
 *
 * 模型出的宫格图经常不是精确等分：有外边距、分镜之间的间隔条、甚至偏移。
 * `detectGridCells` 会从像素里找这些分隔带，按**实际矩形**切分镜；识别不出来
 * 才退回等分。
 *
 * 这一组用合成图验证：
 *   1. 2×2（外边距 + 间隔条）→ 每个分镜的实际矩形
 *   2. 3×3 同理
 *   3. 间隔条不在正中 → 跟着实际位置走，而不是死按 1/2
 *   4. 没有边距 / 边框颜色不统一 → 退回等分（不猜）
 */

import { describe, expect, it } from "vitest";

import {
  detectGridCells,
  equalGridRects,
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

describe("detectGridCells", () => {
  it("2×2：按外边距 + 间隔条的实际位置切", () => {
    // 400×400：外边距 20，间隔条 20，每格 170
    const data = makeImage(400, 400, WHITE, [
      { x: 20, y: 20, w: 170, h: 170, color: RED },
      { x: 210, y: 20, w: 170, h: 170, color: GREEN },
      { x: 20, y: 210, w: 170, h: 170, color: BLUE },
      { x: 210, y: 210, w: 170, h: 170, color: YELLOW },
    ]);

    const result = detectGridCells(data, 400, 400, 4);
    expect(result.cells).toHaveLength(4);
    expect(result.confidence).toBeGreaterThan(0);

    const expected = [
      { x: 20, y: 20, w: 170, h: 170 },
      { x: 210, y: 20, w: 170, h: 170 },
      { x: 20, y: 210, w: 170, h: 170 },
      { x: 210, y: 210, w: 170, h: 170 },
    ];
    result.cells.forEach((cell, i) => {
      const want = expected[i]!;
      expectClose(cell.x, want.x);
      expectClose(cell.y, want.y);
      expectClose(cell.width, want.w);
      expectClose(cell.height, want.h);
    });
  });

  it("3×3：九格的实际矩形都识别得到", () => {
    // 300×300：外边距 15，间隔条 12，每格 82
    const data = makeImage(300, 300, WHITE, [
      { x: 15, y: 15, w: 82, h: 82, color: RED },
      { x: 109, y: 15, w: 82, h: 82, color: GREEN },
      { x: 203, y: 15, w: 82, h: 82, color: BLUE },
      { x: 15, y: 109, w: 82, h: 82, color: YELLOW },
      { x: 109, y: 109, w: 82, h: 82, color: PURPLE },
      { x: 203, y: 109, w: 82, h: 82, color: CYAN },
      { x: 15, y: 203, w: 82, h: 82, color: ORANGE },
      { x: 109, y: 203, w: 82, h: 82, color: PINK },
      { x: 203, y: 203, w: 82, h: 82, color: TEAL },
    ]);

    const result = detectGridCells(data, 300, 300, 9);
    expect(result.cells).toHaveLength(9);
    expect(result.confidence).toBeGreaterThan(0);

    const xs = [15, 109, 203];
    const ys = [15, 109, 203];
    result.cells.forEach((cell, i) => {
      expectClose(cell.x, xs[i % 3]!, 4);
      expectClose(cell.y, ys[Math.floor(i / 3)]!, 4);
      expectClose(cell.width, 82, 4);
      expectClose(cell.height, 82, 4);
    });
  });

  it("间隔条不在正中 ⇒ 跟着实际位置走", () => {
    // 400×400：左边 160、间隔条 40（180..219）、右边 160
    const data = makeImage(400, 400, WHITE, [
      { x: 20, y: 20, w: 160, h: 360, color: RED },
      { x: 220, y: 20, w: 160, h: 360, color: GREEN },
    ]);

    const result = detectGridCells(data, 400, 400, 2);
    expect(result.cells).toHaveLength(2);
    expectClose(result.cells[0]!.width, 160, 4);
    expectClose(result.cells[1]!.x, 220, 4);
    expectClose(result.cells[1]!.width, 159, 4);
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
