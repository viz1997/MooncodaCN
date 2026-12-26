import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildAdminDesignRows,
  countOverrides,
  type DesignDefaultRef,
  toAdminDesignRow,
  toAdminOverrideValues,
} from "@/features/storefront/admin/design-types";
import {
  applyDesignConfig,
  buildCatalogSource,
  buildDesignConfigs,
  isDesignActive,
  sortCatalogItems,
} from "@/features/storefront/lib/catalog-apply";
import type {
  StorefrontDesignConfig,
  StorefrontDesignRow,
} from "@/features/storefront/lib/catalog-source-types";
import { MOCK_PRODUCTS } from "@/features/storefront/lib/mock-catalog";
import type { StorefrontProduct } from "@/features/storefront/types";

/**
 * 商城「设计级」资料读后台(2026-12-08)
 *
 * 工作室报的:**「商城产品没有使用后台管理的对应商品」**。
 *
 * 根因:后台一直只管 `product` 表(**6 个型号**),而商城卖的是 **12 件设计**。
 * 型号级的 `name` / `description` / `cover_url` 盖到设计级上会把 4 件设计变成
 * 同一张图 / 同一段文案 ⇒ `applyCatalogConfig()` **刻意不盖**那几个字段。
 *
 * ⇒ 新增 `storefront_design` 表(键 = handle),补上型号级管不到的**设计级**那一层。
 *
 * ## 这个文件守住什么
 *
 * 1. **纯函数** —— 归一化 / 上架判定 / 逐字段兜底 / 设计级排序 / 后台视图模型
 * 2. **扫描式守卫** —— 装配顺序、服务端读失败不拖累价、`"use server"` 文件
 *    不 re-export 类型、迁移脚本不播种、i18n 键集一致
 *
 * 全部是文件扫描 + 纯函数 —— 不需要 DB / 网络 / 浏览器。
 */

/** 仓库根目录 */
const ROOT = resolve(process.cwd());

/** 读文件(不存在就抛 —— 路径写错了要立刻炸,不是静默跳过) */
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

/** 把注释去掉 —— 注释里写着「以前读常量」不算违规 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*(\*|\/\/)/.test(line))
    .join("\n");
}

/** 递归收集一个对象里所有 key(用 `.` 连接) */
function collectKeys(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [prefix];
  }
  const out: string[] = [];
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    const next = prefix ? `${prefix}.${key}` : key;
    out.push(...collectKeys(child, next));
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  夹具                                                                       */
/* -------------------------------------------------------------------------- */

/** 一件设计的最小夹具 —— 只填跟这次改动有关的字段 */
function design(
  handle: string,
  productTypeCode: string,
  seriesId: string,
  overrides: Partial<StorefrontProduct> = {}
): StorefrontProduct {
  const base = MOCK_PRODUCTS[0];
  return {
    ...base,
    id: `prod_${handle}`,
    handle,
    productTypeCode: productTypeCode as StorefrontProduct["productTypeCode"],
    seriesId,
    title: "代码标题",
    titleEn: "Code Title",
    subtitle: "代码副标题",
    subtitleEn: "Code Subtitle",
    description: "代码描述",
    thumbnail: "https://cdn.test/default.png",
    images: ["https://cdn.test/a.png", "https://cdn.test/b.png"],
    originalPhoto: "https://cdn.test/cover.png",
    badge: "热卖",
    leadTimeDays: 5,
    ...overrides,
  } as StorefrontProduct;
}

/** 一份 DB 行 —— 只填这次用得到的列 */
function row(
  handle: string,
  overrides: Partial<StorefrontDesignRow> = {}
): StorefrontDesignRow {
  return {
    handle,
    title: null,
    titleEn: null,
    subtitle: null,
    subtitleEn: null,
    description: null,
    thumbnail: null,
    coverUrl: null,
    images: null,
    badge: null,
    leadTimeDays: null,
    isActive: null,
    sortOrder: null,
    ...overrides,
  };
}

/** 代码默认值(后台视图模型吃的) */
function defaultRef(
  handle: string,
  overrides: Partial<DesignDefaultRef> = {}
): DesignDefaultRef {
  return {
    handle,
    productTypeCode: "R",
    title: "代码标题",
    titleEn: "Code Title",
    subtitle: "代码副标题",
    subtitleEn: "Code Subtitle",
    description: "代码描述",
    thumbnail: "https://cdn.test/default.png",
    coverUrl: "https://cdn.test/cover.png",
    images: ["https://cdn.test/a.png"],
    badge: "热卖",
    leadTimeDays: 5,
    typeLabel: "钥匙扣",
    typeLabelEn: "Keychain",
    seriesName: "钥匙扣",
    seriesNameEn: "Keychain",
    ...overrides,
  };
}

/* -------------------------------------------------------------------------- */
/*  buildDesignConfigs —— 归一化                                                */
/* -------------------------------------------------------------------------- */

describe("归一化 —— `buildDesignConfigs`", () => {
  it("空串 / 空白 ⇒ `null`(= 没配 ⇒ 回退代码默认)", () => {
    const configs = buildDesignConfigs([
      row("keychain-pet-portrait", {
        title: "  ",
        titleEn: "",
        subtitle: "\n\t ",
        description: "",
      }),
    ]);
    const config = configs.get("keychain-pet-portrait");
    expect(config?.title).toBeNull();
    expect(config?.titleEn).toBeNull();
    expect(config?.subtitle).toBeNull();
    expect(config?.description).toBeNull();
  });

  it("有值 ⇒ 原样保留(去掉首尾空白)", () => {
    const configs = buildDesignConfigs([
      row("keychain-pet-portrait", { title: "  我的标题  " }),
    ]);
    expect(configs.get("keychain-pet-portrait")?.title).toBe("我的标题");
  });

  it("图片列表:去空串 / 全空 ⇒ null", () => {
    const configs = buildDesignConfigs([
      row("a", { images: ["https://x.test/1.png", "  ", ""] }),
      row("b", { images: [] }),
      row("c", { images: ["   "] }),
    ]);
    expect(configs.get("a")?.images).toEqual(["https://x.test/1.png"]);
    expect(configs.get("b")?.images).toBeNull();
    expect(configs.get("c")?.images).toBeNull();
  });

  it("非有限数字 ⇒ null(NaN / Infinity 不当成「配了」)", () => {
    const configs = buildDesignConfigs([
      row("a", {
        leadTimeDays: Number.NaN,
        sortOrder: Number.POSITIVE_INFINITY,
      }),
    ]);
    expect(configs.get("a")?.leadTimeDays).toBeNull();
    expect(configs.get("a")?.sortOrder).toBeNull();
  });

  it("`isActive` 只认布尔 —— `null` 保留成「没配」", () => {
    const configs = buildDesignConfigs([
      row("a", { isActive: false }),
      row("b", { isActive: true }),
      row("c", { isActive: null }),
    ]);
    expect(configs.get("a")?.isActive).toBe(false);
    expect(configs.get("b")?.isActive).toBe(true);
    expect(configs.get("c")?.isActive).toBeNull();
  });

  it('没有 handle 的行直接跳过(不会挂到键 `""` 上)', () => {
    const configs = buildDesignConfigs([row("", { title: "野行" })]);
    expect(configs.size).toBe(0);
  });
});

/* -------------------------------------------------------------------------- */
/*  isDesignActive —— 设计级上架                                                */
/* -------------------------------------------------------------------------- */

describe("设计级上架 —— `isDesignActive`", () => {
  it("没有这一行 ⇒ 上架(后台没管过它)", () => {
    const source = buildCatalogSource([]);
    expect(isDesignActive("keychain-pet-portrait", source)).toBe(true);
  });

  it("整个 designs 表不存在(老调用点)⇒ 上架", () => {
    const source = buildCatalogSource([]);
    expect(source.designs).toBeUndefined();
    expect(isDesignActive("keychain-pet-portrait", source)).toBe(true);
  });

  it("`isActive` 是 null ⇒ 上架(回退代码默认)", () => {
    const source = buildCatalogSource(
      [],
      false,
      null,
      buildDesignConfigs([row("a", { isActive: null })])
    );
    expect(isDesignActive("a", source)).toBe(true);
  });

  it("`isActive === true` ⇒ 上架", () => {
    const source = buildCatalogSource(
      [],
      false,
      null,
      buildDesignConfigs([row("a", { isActive: true })])
    );
    expect(isDesignActive("a", source)).toBe(true);
  });

  it("`isActive === false` ⇒ **下架**", () => {
    const source = buildCatalogSource(
      [],
      false,
      null,
      buildDesignConfigs([row("a", { isActive: false })])
    );
    expect(isDesignActive("a", source)).toBe(false);
  });

  it("**只管自己那一个 handle** —— 下架 a 不影响 b", () => {
    const source = buildCatalogSource(
      [],
      false,
      null,
      buildDesignConfigs([
        row("a", { isActive: false }),
        row("b", { isActive: true }),
      ])
    );
    expect(isDesignActive("a", source)).toBe(false);
    expect(isDesignActive("b", source)).toBe(true);
  });
});

/* -------------------------------------------------------------------------- */
/*  applyDesignConfig —— 逐字段兜底                                            */
/* -------------------------------------------------------------------------- */

/** 造一份只带 designs 的目录来源 */
function sourceWith(rows: StorefrontDesignRow[]) {
  return buildCatalogSource([], false, null, buildDesignConfigs(rows));
}

describe("设计级覆盖 —— `applyDesignConfig`", () => {
  it("有值的字段 ⇒ 覆盖", () => {
    const item = design("a", "R", "s_keychain");
    const out = applyDesignConfig(
      item,
      sourceWith([
        row("a", {
          title: "新标题",
          titleEn: "New Title",
          subtitle: "新副标题",
          subtitleEn: "New Subtitle",
          description: "新描述",
          thumbnail: "https://cdn.test/new.png",
          coverUrl: "https://cdn.test/new-cover.png",
          images: ["https://cdn.test/n1.png", "https://cdn.test/n2.png"],
          badge: "新品",
          leadTimeDays: 9,
        }),
      ])
    );

    expect(out.title).toBe("新标题");
    expect(out.titleEn).toBe("New Title");
    expect(out.subtitle).toBe("新副标题");
    expect(out.subtitleEn).toBe("New Subtitle");
    expect(out.description).toBe("新描述");
    expect(out.thumbnail).toBe("https://cdn.test/new.png");
    // coverUrl 落到 originalPhoto
    expect(out.originalPhoto).toBe("https://cdn.test/new-cover.png");
    expect(out.images).toEqual([
      "https://cdn.test/n1.png",
      "https://cdn.test/n2.png",
    ]);
    expect(out.badge).toBe("新品");
    expect(out.leadTimeDays).toBe(9);
  });

  it("null 的字段 ⇒ **逐字段**用回代码默认(不是整条丢弃)", () => {
    const item = design("a", "R", "s_keychain");
    const out = applyDesignConfig(
      item,
      sourceWith([row("a", { title: "只改了标题" })])
    );

    expect(out.title).toBe("只改了标题");
    expect(out.subtitle).toBe("代码副标题");
    expect(out.description).toBe("代码描述");
    expect(out.thumbnail).toBe("https://cdn.test/default.png");
    expect(out.originalPhoto).toBe("https://cdn.test/cover.png");
    expect(out.images).toEqual(item.images);
    expect(out.badge).toBe("热卖");
    expect(out.leadTimeDays).toBe(5);
  });

  it("没有这一行 ⇒ 原样返回(同一个引用)", () => {
    const item = design("a", "R", "s_keychain");
    expect(applyDesignConfig(item, sourceWith([]))).toBe(item);
  });

  it("有行但全是 null ⇒ 没变 ⇒ 原样返回(同一个引用)", () => {
    const item = design("a", "R", "s_keychain");
    const out = applyDesignConfig(item, sourceWith([row("a")]));
    expect(out).toBe(item);
  });

  it("`images` 覆盖时**复制一份**(不把内部数组漏出去)", () => {
    const item = design("a", "R", "s_keychain");
    const config: StorefrontDesignConfig = {
      handle: "a",
      title: null,
      titleEn: null,
      subtitle: null,
      subtitleEn: null,
      description: null,
      thumbnail: null,
      coverUrl: null,
      images: ["https://cdn.test/x.png"],
      badge: null,
      leadTimeDays: null,
      isActive: null,
      sortOrder: null,
    };
    const source = buildCatalogSource(
      [],
      false,
      null,
      new Map([["a", config]])
    );
    const out = applyDesignConfig(item, source);
    expect(out.images).not.toBe(config.images);
    expect(out.images).toEqual(["https://cdn.test/x.png"]);
  });
});

/* -------------------------------------------------------------------------- */
/*  商品详情图文块(2026-12-25)                                                  */
/* -------------------------------------------------------------------------- */

describe("商品详情图文块 —— 归一化 / 覆盖 / 后台视图", () => {
  it("`buildDesignConfigs` 去空图块、去首尾空白;全空 ⇒ null", () => {
    const configs = buildDesignConfigs([
      row("a", {
        detailBlocks: [
          { image: " https://x.test/1.png ", title: " 标题 ", description: "" },
          { image: "   ", title: "没图的块" },
          { image: "", title: "", description: "" },
        ],
      }),
      row("b", { detailBlocks: [] }),
      row("c", { detailBlocks: [{ image: "  " }] }),
    ]);
    expect(configs.get("a")?.detailBlocks).toEqual([
      {
        image: "https://x.test/1.png",
        title: "标题",
        description: null,
      },
    ]);
    expect(configs.get("b")?.detailBlocks).toBeNull();
    expect(configs.get("c")?.detailBlocks).toBeNull();
  });

  it("`applyDesignConfig` 覆盖详情图文块(复制一份,不漏内部数组)", () => {
    const item = design("a", "R", "s_keychain");
    const source = sourceWith([
      row("a", {
        detailBlocks: [
          { image: "https://x.test/1.png", title: "尺寸", description: "说明" },
          { image: "https://x.test/2.png" },
        ],
      }),
    ]);
    const out = applyDesignConfig(item, source);
    expect(out.detailBlocks).toEqual([
      { image: "https://x.test/1.png", title: "尺寸", description: "说明" },
      { image: "https://x.test/2.png", title: null, description: null },
    ]);
    const config = source.designs?.get("a");
    expect(out.detailBlocks).not.toBe(config?.detailBlocks);
  });

  it("没配 detailBlocks ⇒ 保留商品原有值(逐字段兜底)", () => {
    const item = design("a", "R", "s_keychain", {
      detailBlocks: [
        { image: "https://x.test/orig.png", title: null, description: null },
      ],
    });
    const out = applyDesignConfig(
      item,
      sourceWith([row("a", { title: "只改标题" })])
    );
    expect(out.detailBlocks).toEqual(item.detailBlocks);
  });

  it("后台视图模型:详情图文块归一化 + 计入已改项 + 有效值", () => {
    const values = toAdminOverrideValues({
      handle: "a",
      title: null,
      titleEn: null,
      subtitle: null,
      subtitleEn: null,
      description: null,
      thumbnail: null,
      coverUrl: null,
      images: null,
      badge: null,
      leadTimeDays: null,
      isActive: null,
      sortOrder: null,
      detailBlocks: [
        { image: "https://x.test/1.png", title: " 标题 " },
        { image: "" },
      ],
      updatedAt: null,
    });
    expect(values.detailBlocks).toEqual([
      { image: "https://x.test/1.png", title: "标题", description: null },
    ]);
    expect(countOverrides(values)).toBe(1);

    const adminRow = toAdminDesignRow(defaultRef("a"), {
      handle: "a",
      title: null,
      titleEn: null,
      subtitle: null,
      subtitleEn: null,
      description: null,
      thumbnail: null,
      coverUrl: null,
      images: null,
      badge: null,
      leadTimeDays: null,
      isActive: null,
      sortOrder: null,
      detailBlocks: [{ image: "https://x.test/1.png", title: "标题" }],
      updatedAt: null,
    });
    expect(adminRow.detailBlocks).toEqual([
      { image: "https://x.test/1.png", title: "标题", description: null },
    ]);

    const emptyRow = toAdminDesignRow(defaultRef("a"), null);
    expect(emptyRow.detailBlocks).toEqual([]);
  });
});

/* -------------------------------------------------------------------------- */
/*  设计级排序                                                                  */
/* -------------------------------------------------------------------------- */

describe("设计级排序 —— `sortCatalogItems`", () => {
  it("**空设计表 ⇒ 顺序一个字节都不变**(退化成型号级 + 代码原序)", () => {
    const source = buildCatalogSource([]);
    const before = MOCK_PRODUCTS.map((p) => p.handle);
    const after = sortCatalogItems(MOCK_PRODUCTS, source).map((p) => p.handle);
    expect(after).toEqual(before);
  });

  it("**系列之内**按设计级 `sortOrder` 升序", () => {
    const source = sourceWith([
      row("r1", { sortOrder: 99 }),
      row("r2", { sortOrder: 1 }),
    ]);
    const items = [
      design("r1", "R", "s_keychain"),
      design("r2", "R", "s_keychain"),
    ];
    const out = sortCatalogItems(items, source);
    expect(out.map((i) => i.handle)).toEqual(["r2", "r1"]);
  });

  it("**设计级排在型号级前面** —— 配过 sortOrder 的跑到那组最前", () => {
    // A 型号的型号级 sortOrder 更小(1),但 R 的设计配了设计级 0
    const source = buildCatalogSource(
      [
        {
          code: "R",
          name: "钥匙扣",
          nameEn: "Keychain",
          status: "active",
          sortOrder: 99,
          accent: "",
        },
        {
          code: "A",
          name: "钥匙扣",
          nameEn: "Keychain",
          status: "active",
          sortOrder: 1,
          accent: "",
        },
      ],
      false,
      null,
      buildDesignConfigs([row("r", { sortOrder: 0 })])
    );
    const items = [
      design("a", "A", "s_keychain"),
      design("r", "R", "s_keychain"),
    ];
    const out = sortCatalogItems(items, source);
    expect(out.map((i) => i.handle)).toEqual(["r", "a"]);
  });

  it("没有设计级 sortOrder ⇒ 排最后(退到型号级 + 原序)", () => {
    const source = sourceWith([row("r2", { sortOrder: 5 })]);
    const items = [
      design("r1", "R", "s_keychain"),
      design("r2", "R", "s_keychain"),
      design("r3", "R", "s_keychain"),
    ];
    const out = sortCatalogItems(items, source);
    // r2 排到最前;r1 / r3 没有 sortOrder ⇒ 保持原序
    expect(out.map((i) => i.handle)).toEqual(["r2", "r1", "r3"]);
  });

  it("同一个设计级 sortOrder ⇒ 保持原序(稳定)", () => {
    const source = sourceWith([
      row("r1", { sortOrder: 5 }),
      row("r2", { sortOrder: 5 }),
    ]);
    const items = [
      design("r1", "R", "s_keychain"),
      design("r2", "R", "s_keychain"),
    ];
    const out = sortCatalogItems(items, source);
    expect(out.map((i) => i.handle)).toEqual(["r1", "r2"]);
  });

  it("**系列之间仍是 `WJP_SERIES`** —— 设计级排序跨不过系列", () => {
    const source = sourceWith([
      row("m", { sortOrder: 0 }),
      row("k", { sortOrder: 100 }),
    ]);
    const items = [
      design("m", "P", "s_magnet"),
      design("k", "R", "s_keychain"),
    ];
    const out = sortCatalogItems(items, source);
    expect(out.map((i) => i.seriesId)).toEqual(["s_keychain", "s_magnet"]);
  });
});

/* -------------------------------------------------------------------------- */
/*  后台视图模型                                                                */
/* -------------------------------------------------------------------------- */

describe("后台视图模型 —— `design-types`", () => {
  it("有效值 = 覆盖 ?? 默认", () => {
    const adminRow = toAdminDesignRow(defaultRef("a"), {
      handle: "a",
      title: "覆盖标题",
      titleEn: null,
      subtitle: null,
      subtitleEn: null,
      description: null,
      thumbnail: null,
      coverUrl: null,
      images: null,
      badge: null,
      leadTimeDays: 8,
      isActive: null,
      sortOrder: null,
      updatedAt: null,
    });

    expect(adminRow.title).toBe("覆盖标题");
    expect(adminRow.titleEn).toBe("Code Title");
    expect(adminRow.leadTimeDays).toBe(8);
    expect(adminRow.hasOverride).toBe(true);
  });

  it("没有行 ⇒ 全用默认 + `hasOverride === false` + `isActive === true`", () => {
    const adminRow = toAdminDesignRow(defaultRef("a"), null);
    expect(adminRow.title).toBe("代码标题");
    expect(adminRow.hasOverride).toBe(false);
    expect(adminRow.isActive).toBe(true);
    expect(adminRow.overriddenFieldCount).toBe(0);
    expect(adminRow.updatedAt).toBeNull();
  });

  it("`isActive === false` ⇒ 表格显示已下架", () => {
    const adminRow = toAdminDesignRow(defaultRef("a"), {
      handle: "a",
      title: null,
      titleEn: null,
      subtitle: null,
      subtitleEn: null,
      description: null,
      thumbnail: null,
      coverUrl: null,
      images: null,
      badge: null,
      leadTimeDays: null,
      isActive: false,
      sortOrder: null,
      updatedAt: null,
    });
    expect(adminRow.isActive).toBe(false);
    // 下架也算「改了一项」
    expect(adminRow.overriddenFieldCount).toBe(1);
  });

  it("`updatedAt` 转 ISO 字符串", () => {
    const at = new Date("2026-12-08T01:02:03.000Z");
    const adminRow = toAdminDesignRow(defaultRef("a"), {
      handle: "a",
      title: "x",
      titleEn: null,
      subtitle: null,
      subtitleEn: null,
      description: null,
      thumbnail: null,
      coverUrl: null,
      images: null,
      badge: null,
      leadTimeDays: null,
      isActive: null,
      sortOrder: null,
      updatedAt: at,
    });
    expect(adminRow.updatedAt).toBe(at.toISOString());
  });

  it("空串覆盖归一化成 null(不把空串当成「配了」)", () => {
    const values = toAdminOverrideValues({
      handle: "a",
      title: "   ",
      titleEn: "",
      subtitle: null,
      subtitleEn: null,
      description: null,
      thumbnail: null,
      coverUrl: null,
      images: [],
      badge: null,
      leadTimeDays: Number.NaN,
      isActive: null,
      sortOrder: Number.POSITIVE_INFINITY,
      updatedAt: null,
    });
    expect(values.title).toBeNull();
    expect(values.titleEn).toBeNull();
    expect(values.images).toBeNull();
    expect(values.leadTimeDays).toBeNull();
    expect(values.sortOrder).toBeNull();
    expect(countOverrides(values)).toBe(0);
  });

  it("`buildAdminDesignRows` 只列目录里有的设计(表里的野行不出现)", () => {
    const rows = buildAdminDesignRows(
      [defaultRef("a"), defaultRef("b")],
      [
        {
          handle: "a",
          title: "A 的覆盖",
          titleEn: null,
          subtitle: null,
          subtitleEn: null,
          description: null,
          thumbnail: null,
          coverUrl: null,
          images: null,
          badge: null,
          leadTimeDays: null,
          isActive: null,
          sortOrder: null,
          updatedAt: null,
        },
        {
          handle: "ghost",
          title: "野行",
          titleEn: null,
          subtitle: null,
          subtitleEn: null,
          description: null,
          thumbnail: null,
          coverUrl: null,
          images: null,
          badge: null,
          leadTimeDays: null,
          isActive: null,
          sortOrder: null,
          updatedAt: null,
        },
      ]
    );
    expect(rows.map((r) => r.handle)).toEqual(["a", "b"]);
    expect(rows[0]?.title).toBe("A 的覆盖");
    expect(rows[1]?.hasOverride).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*  扫描式守卫                                                                  */
/* -------------------------------------------------------------------------- */

const CATALOG_APPLY = "src/features/storefront/lib/catalog-apply.ts";
const STOREFRONT_CATALOG = "src/features/storefront/lib/storefront-catalog.ts";
const PRICE_SOURCE = "src/features/storefront/lib/price-source.ts";
const DESIGN_TYPES = "src/features/storefront/admin/design-types.ts";
const DESIGN_ACTIONS = "src/features/storefront/admin/design-actions.ts";
const DESIGN_STORE = "src/features/storefront/admin/design-store.ts";
const STORE_ORDERS_ACTIONS = "src/features/storefront/admin/actions.ts";
const STORE_ORDERS_TYPES = "src/features/storefront/admin/types.ts";
const MIGRATION = "scripts/apply-storefront-design-schema.ts";
const ADMIN_PAGE = "src/app/[locale]/(admin)/admin/storefront-designs/page.tsx";

describe("设计级读后台 —— 扫描式守卫", () => {
  it("① `catalog-apply.ts` 是**纯函数** —— 不碰 DB", () => {
    const code = stripComments(read(CATALOG_APPLY));
    expect(code).not.toContain("@/db");
    expect(code).not.toContain("server-only");
  });

  it("② `design-types.ts` 是**纯文件** —— 不碰 DB / 网络", () => {
    const code = stripComments(read(DESIGN_TYPES));
    expect(code).not.toContain("@/db");
    expect(code).not.toContain("server-only");
    expect(code).not.toContain("next/server");
  });

  it("③ 装配顺序:`applyDesignConfig` 是**最后**一层", () => {
    const code = stripComments(read(STOREFRONT_CATALOG));
    // decorate 的返回体是 applyDesignConfig( applyCatalogConfig( ... ) )
    // —— 设计级那层**包在**型号级外面(盖完型号名再盖设计资料)
    expect(code).toMatch(/return applyDesignConfig\(\s*applyCatalogConfig\(/);
  });

  it("④ 目录 / 详情都过滤**设计级**下架", () => {
    const code = stripComments(read(STOREFRONT_CATALOG));
    // activeItems 里带 isDesignActive
    expect(code).toContain("isDesignActive(item.handle, catalog)");
    // getStorefrontProduct 里下架 ⇒ null
    expect(code).toContain(
      "if (!isDesignActive(item.handle, resolved.catalog)) return null;"
    );
  });

  it("⑤ `price-source.ts` 的设计级读**单独 try/catch**,失败返 undefined", () => {
    const code = stripComments(read(PRICE_SOURCE));
    expect(code).toContain("async function readDesignOverrides");
    // 单独 catch:失败只丢设计级覆盖
    expect(code).toContain("return undefined;");
    // 先读设计级,再进大 try 读价 / 型号
    expect(code).toContain("const designs = await readDesignOverrides();");
    expect(code).toContain("buildDesignConfigs(rows)");
  });

  it('⑥ `design-actions.ts` 是 `"use server"`,且**不 re-export 类型**', () => {
    const raw = read(DESIGN_ACTIONS);
    expect(/^\s*"use server";/.test(raw)).toBe(true);

    const code = stripComments(raw);
    // 没有 `export type` / `export interface`
    expect(code).not.toMatch(/export\s+type\s/);
    expect(code).not.toMatch(/export\s+interface\s/);
    // 三个 action 都在
    expect(code).toContain("adminListStorefrontDesignsAction");
    expect(code).toContain("adminSaveStorefrontDesignAction");
    expect(code).toContain("adminResetStorefrontDesignAction");
    // 类型从 design-types import
    expect(code).toContain('from "./design-types"');
  });

  it("⑦ `design-store.ts` 按 handle 读写 + 重置是**删行**", () => {
    const code = stripComments(read(DESIGN_STORE));
    expect(code).toContain("storefrontDesign");
    expect(code).toContain("onConflictDoUpdate");
    expect(code).toContain("delete(storefrontDesign)");
  });

  it("⑧ 商城订单那套 action / type **没被覆盖**(仍是原生那两份)", () => {
    const actions = stripComments(read(STORE_ORDERS_ACTIONS));
    expect(actions).toContain("adminListStoreOrdersAction");
    expect(actions).toContain("adminMarkStoreOrderPaidAction");

    const types = stripComments(read(STORE_ORDERS_TYPES));
    expect(types).toContain("AdminStoreOrderRow");
    expect(types).toContain("toAdminStoreOrderRow");
  });

  it("⑨ 迁移脚本:幂等 + 不播种 + 可 `--dry-run` + 打印目标库", () => {
    const code = stripComments(read(MIGRATION));
    expect(code).toContain("CREATE TABLE IF NOT EXISTS");
    expect(code).toContain("CREATE INDEX IF NOT EXISTS");
    expect(code).toContain("--dry-run");
    expect(code).toContain("printDatabaseTarget(");
    // 一行都不写(除了 CREATE TABLE / CREATE INDEX 的 DDL)
    expect(code).not.toMatch(/INSERT\s+INTO/i);
    // 只有时间戳是 NOT NULL,其它列都可空
    expect(code).toContain('"created_at" timestamp NOT NULL');
    expect(code).not.toMatch(/"title"\s+text\s+NOT NULL/);
    expect(code).not.toMatch(/"is_active"\s+boolean\s+NOT NULL/);
  });

  it("⑩ 路由页在(`/admin/storefront-designs`)", () => {
    const code = stripComments(read(ADMIN_PAGE));
    expect(code).toContain("StorefrontDesignsAdminView");
  });

  it("⑪ 侧边栏「商品」直接是 12 件商城设计(统一入口)", () => {
    const nav = read("src/config/nav.ts");
    expect(nav).toContain('title: "商品"');
    expect(nav).toContain('href: "/admin/storefront-designs"');
    // 不再单独挂一个「商城设计」入口 —— 统一进「商品」
    expect(nav).not.toContain('title: "商城设计"');
    const sidebar = read("src/features/admin/components/admin-sidebar.tsx");
    expect(sidebar).toContain('商品: t("nav.products")');
  });

  it("⑬ 商品详情图文块接线:后台表单 / 保存 / 商城详情页 / 迁移脚本", () => {
    const adminView = read(
      "src/features/storefront/admin/components/storefront-designs-admin-view.tsx"
    );
    expect(adminView).toContain("DesignDetailBlocksInput");
    expect(adminView).toContain('name="detailBlocks"');

    const detailInput = read(
      "src/features/storefront/admin/components/detail-blocks-input.tsx"
    );
    expect(detailInput).toContain("ImageUploadInput");
    expect(detailInput).toContain("添加图文块");

    const actions = stripComments(read(DESIGN_ACTIONS));
    expect(actions).toContain("detailBlocks");
    expect(actions).toContain("detailBlocksOrNull");

    const store = stripComments(read(DESIGN_STORE));
    expect(store).toContain("detailBlocks: storefrontDesign.detailBlocks");
    expect(store).toContain("detailBlocks: input.detailBlocks");

    const priceSource = stripComments(read(PRICE_SOURCE));
    expect(priceSource).toContain(
      "detailBlocks: storefrontDesign.detailBlocks"
    );

    const schema = stripComments(read("src/db/schema.ts"));
    expect(schema).toContain('detailBlocks: json("detail_blocks")');

    const migration = stripComments(read(MIGRATION));
    expect(migration).toContain('"detail_blocks" jsonb');
    expect(migration).toContain('ADD COLUMN IF NOT EXISTS "detail_blocks"');
    expect(migration).toContain("has_detail_blocks_column");

    const detail = read(
      "src/features/storefront/components/product-detail.tsx"
    );
    expect(detail).toContain("product.detailBlocks");
    expect(detail).toContain("block.image");
    expect(detail).toContain("block.title");
    expect(detail).toContain("block.description");
    // 详情图文用瀑布流（CSS 多列 + 块内不断裂）
    expect(detail).toContain("columns-1 gap-6 sm:columns-2 lg:columns-3");
    expect(detail).toContain("break-inside-avoid");
  });

  it("⑫ 中英文 i18n 键集完全一致(`AdminStorefrontDesigns` + `nav.storefrontDesigns`)", () => {
    const zh = JSON.parse(read("messages/zh.json")) as Record<string, unknown>;
    const en = JSON.parse(read("messages/en.json")) as Record<string, unknown>;

    expect(
      typeof (zh.AdminSidebar as Record<string, unknown>).nav === "object"
    ).toBe(true);
    const zhSidebarNav = (zh.AdminSidebar as Record<string, unknown>).nav as
      | Record<string, unknown>
      | undefined;
    const enSidebarNav = (en.AdminSidebar as Record<string, unknown>).nav as
      | Record<string, unknown>
      | undefined;
    expect(typeof zhSidebarNav?.storefrontDesigns).toBe("string");
    expect(typeof enSidebarNav?.storefrontDesigns).toBe("string");

    const zhKeys = collectKeys(zh.AdminStorefrontDesigns).sort();
    const enKeys = collectKeys(en.AdminStorefrontDesigns).sort();
    expect(enKeys).toEqual(zhKeys);

    // 四个错误码两种语言都得摆得上话
    const zhErrors = (zh.AdminStorefrontDesigns as Record<string, unknown>)
      .errors as Record<string, unknown>;
    const enErrors = (en.AdminStorefrontDesigns as Record<string, unknown>)
      .errors as Record<string, unknown>;
    for (const code of [
      "DESIGN_NOT_FOUND",
      "INVALID_FIELD",
      "MIGRATION_MISSING",
      "SAVE_FAILED",
    ]) {
      expect(typeof zhErrors[code]).toBe("string");
      expect(typeof enErrors[code]).toBe("string");
    }
  });
});
