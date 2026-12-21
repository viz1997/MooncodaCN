import { describe, expect, it } from "vitest";
import { nextCopyName } from "@/features/shared/lib/duplicate-name";

/**
 * 「复制」共用的副本名生成 —— 2026-12-21
 *
 * 纯函数，不碰 DB。
 */
describe("nextCopyName", () => {
  it("没人用过时叫「XX 副本」", () => {
    expect(nextCopyName([], "复古钥匙扣")).toBe("复古钥匙扣 副本");
  });

  it("已经有「XX 副本」就往后排", () => {
    expect(nextCopyName(["复古钥匙扣", "复古钥匙扣 副本"], "复古钥匙扣")).toBe(
      "复古钥匙扣 副本 2"
    );
  });

  it("连着撞多个就继续往后排", () => {
    expect(
      nextCopyName(
        ["复古钥匙扣 副本", "复古钥匙扣 副本 2", "复古钥匙扣 副本 3"],
        "复古钥匙扣"
      )
    ).toBe("复古钥匙扣 副本 4");
  });

  it("名字后面多余的空白先去掉", () => {
    expect(nextCopyName([], "  复古钥匙扣  ")).toBe("复古钥匙扣 副本");
  });

  it("原名本身带「副本」也不打架", () => {
    expect(nextCopyName(["A 副本"], "A 副本")).toBe("A 副本 副本");
  });

  it("撞满 99 次也有兜底名字（不会跟已占用的名字重复）", () => {
    const taken = new Set<string>(["X 副本"]);
    for (let i = 2; i <= 200; i++) {
      taken.add(`X 副本 ${i}`);
    }
    const name = nextCopyName(taken, "X");
    expect(name).not.toBe("X 副本");
    expect(taken.has(name)).toBe(false);
  });
});
