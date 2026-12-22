/**
 * 商品目录数据库访问层
 *
 * 2026-10-21 新增：product + product_variant 两张表的 CRUD，
 * 供 /admin/products 后台使用。风格照 db-lines.ts —— mapper 把 DB 行转成
 * 运行时对象（时间戳转 ISO 字符串，方便过 next-safe-action 的 JSON 序列化）。
 *
 * 注意：本模块只管「商品资料 + SKU 价」。尺寸清单 / 配件清单现在住在
 * **DB 字典**（`product_size` / `product_accessory` / `product_accessory_option`，
 * 见 `catalog-dictionary.ts`），代码常量 `PRODUCT_TYPES` 只是**兜底**。
 *
 * ⇒ 新建型号**不再**被 `PRODUCT_TYPES` 硬闸挡住（2026-11-14）——
 * 尺寸 / 配件既然已经是 DB 字典，新型号就该能自由创建。
 * 「生成 SKU」那一步仍然要求这个型号在字典里**至少有一档尺寸**：
 * 没有尺寸 ⇒ 组合是空的 ⇒ 一个 SKU 都生成不出来。
 */

import { asc, eq, inArray } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db } from "@/db";
import type {
  NewProductRow,
  NewProductVariantRow,
  ProductRow,
  ProductVariantRow,
} from "@/db/schema";
import {
  product,
  productAccessoryOption,
  productAccessoryVariant,
  productSize,
  productVariant,
} from "@/db/schema";
import { getProductType } from "@/features/gpt-image/lib/product-catalog";
import type {
  ProductArtStyle,
  ProductComposition,
  ProductStyleKind,
  ProductTheme,
} from "@/features/image-gen/lib/product-style";
import { nextCopyName } from "@/features/shared/lib/duplicate-name";
import {
  type CatalogDictionary,
  CatalogDictionaryUserError,
  sizeCodesForType,
} from "./catalog-dictionary";
import { getCatalogDictionary } from "./catalog-dictionary-store";
import {
  buildAllVariantSeeds,
  recodedSku,
  recomputeVariantPrices,
  variantIdFromSku,
} from "./product-variant-sku";

/* -------------------------------------------------------------------------- */
/*  运行时类型（时间戳转 ISO，给 client component / server action 用）          */
/* -------------------------------------------------------------------------- */

export interface AdminProduct {
  code: string;
  name: string;
  nameEn: string;
  category: string;
  description: string;
  coverUrl: string;
  basePriceCents: number;
  leadTimeDays: number;
  accent: string;
  status: "active" | "inactive";
  sortOrder: number;
  /** 款式（全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣）；空串 = 未设置 */
  styleKind: ProductStyleKind | "";
  /** 画风（写实 / Q版）；空串 = 未设置 */
  artStyle: ProductArtStyle | "";
  /** 主题（常规 / 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞节 / 搞怪） */
  theme: ProductTheme;
  /** 构图类型（单人 / 双人 / 人宠） */
  composition: ProductComposition;
  /** 关联的效果模板 id（= product_effect.id / maskId）；null = 未关联 */
  effectTemplateId: string | null;
  /** 该商品在 product_accessory_variant 里的行数（admin 侧展示用） */
  accessoryVariantCount: number;
  /** 在售 SKU 数 */
  activeSkuCount: number;
  /** SKU 总数（含已下架） */
  totalSkuCount: number;
  /** 价格区间（分）；无 SKU 时 null。用于列表页「¥19 ~ ¥128」 */
  priceRangeCents: { min: number; max: number } | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminProductVariant {
  id: string;
  productCode: string;
  sku: string;
  sizeCode: string;
  accessoryCode: string;
  variantCode: string;
  priceCents: number;
  isActive: boolean;
  sortOrder: number;
  /** 中文可读标签，如 "6cm · 棕色皮革"；admin 列表直接显示，省得前端拼 */
  label: string;
  updatedAt: string;
}

/* -------------------------------------------------------------------------- */
/*  Mapper                                                                     */
/* -------------------------------------------------------------------------- */

function mapProductRow(
  row: ProductRow,
  stats: { accessoryVariantCount: number; variants: ProductVariantRow[] }
): AdminProduct {
  const prices = stats.variants.map((v) => v.priceCents);
  return {
    code: row.code,
    name: row.name,
    nameEn: row.nameEn,
    category: row.category,
    description: row.description,
    coverUrl: row.coverUrl,
    basePriceCents: row.basePriceCents,
    leadTimeDays: row.leadTimeDays,
    accent: row.accent,
    status: row.status,
    sortOrder: row.sortOrder,
    styleKind: row.styleKind as ProductStyleKind | "",
    artStyle: row.artStyle as ProductArtStyle | "",
    theme: row.theme as ProductTheme,
    composition: row.composition as ProductComposition,
    effectTemplateId: row.effectTemplateId,
    accessoryVariantCount: stats.accessoryVariantCount,
    totalSkuCount: stats.variants.length,
    activeSkuCount: stats.variants.filter((v) => v.isActive).length,
    priceRangeCents:
      prices.length > 0
        ? { min: Math.min(...prices), max: Math.max(...prices) }
        : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** 变体行的可读标签：优先用 product_accessory_variant 的中文名 */
function variantLabel(
  row: ProductVariantRow,
  accessoryNames: Map<string, string>,
  sizeUnit: string
): string {
  const parts: string[] = [];
  if (row.sizeCode && row.sizeCode !== "N-A") {
    parts.push(`${row.sizeCode}${sizeUnit}`);
  }
  if (row.accessoryCode && row.accessoryCode !== "N-A") {
    const accName = accessoryNames.get(row.variantCode);
    parts.push(accName ?? row.accessoryCode);
  }
  return parts.join(" · ") || "默认";
}

function mapVariantRow(
  row: ProductVariantRow,
  accessoryNames: Map<string, string>,
  sizeUnit: string
): AdminProductVariant {
  return {
    id: row.id,
    productCode: row.productCode,
    sku: row.sku,
    sizeCode: row.sizeCode,
    accessoryCode: row.accessoryCode,
    variantCode: row.variantCode,
    priceCents: row.priceCents,
    isActive: row.isActive,
    sortOrder: row.sortOrder,
    label: variantLabel(row, accessoryNames, sizeUnit),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/**
 * 取 product_accessory_variant 的 variantCode → 中文名映射。
 * 变体的 label 要说人话（「棕色皮革」而不是「leather_brown」）。
 */
async function getAccessoryVariantNames(): Promise<Map<string, string>> {
  const rows = await db
    .select({
      variantCode: productAccessoryVariant.variantCode,
      name: productAccessoryVariant.name,
    })
    .from(productAccessoryVariant);
  return new Map(rows.map((r) => [r.variantCode, r.name]));
}

/* -------------------------------------------------------------------------- */
/*  查询                                                                       */
/* -------------------------------------------------------------------------- */

/** 商品列表（含 SKU / 配件变体的统计），按 sortOrder → code 升序 */
export async function getProductsFromDb(): Promise<AdminProduct[]> {
  const [rows, variants, accessoryVariantRows] = await Promise.all([
    db.query.product.findMany({
      orderBy: [asc(product.sortOrder), asc(product.code)],
    }),
    db.select().from(productVariant),
    db
      .select({ productTypeCode: productAccessoryVariant.productTypeCode })
      .from(productAccessoryVariant),
  ]);

  const variantsByCode = new Map<string, ProductVariantRow[]>();
  for (const v of variants) {
    const arr = variantsByCode.get(v.productCode) ?? [];
    arr.push(v);
    variantsByCode.set(v.productCode, arr);
  }

  const accCountByCode = new Map<string, number>();
  for (const r of accessoryVariantRows) {
    accCountByCode.set(
      r.productTypeCode,
      (accCountByCode.get(r.productTypeCode) ?? 0) + 1
    );
  }

  return rows.map((row) =>
    mapProductRow(row, {
      accessoryVariantCount: accCountByCode.get(row.code) ?? 0,
      variants: variantsByCode.get(row.code) ?? [],
    })
  );
}

/** 单个商品；查不到返 undefined */
export async function findProductInDb(
  code: string
): Promise<AdminProduct | undefined> {
  const row = await db.query.product.findFirst({
    where: eq(product.code, code),
  });
  if (!row) return undefined;

  const [variants, accessoryVariantRows] = await Promise.all([
    db
      .select()
      .from(productVariant)
      .where(eq(productVariant.productCode, code)),
    db
      .select({ id: productAccessoryVariant.id })
      .from(productAccessoryVariant)
      .where(eq(productAccessoryVariant.productTypeCode, code)),
  ]);

  return mapProductRow(row, {
    accessoryVariantCount: accessoryVariantRows.length,
    variants,
  });
}

/** 某商品的 SKU 行（含已下架），按 sortOrder → sku 升序 */
export async function getVariantsFromDb(
  productCode: string
): Promise<AdminProductVariant[]> {
  const [rows, names] = await Promise.all([
    db
      .select()
      .from(productVariant)
      .where(eq(productVariant.productCode, productCode))
      .orderBy(asc(productVariant.sortOrder), asc(productVariant.sku)),
    getAccessoryVariantNames(),
  ]);
  const unit = getProductType(productCode)?.unit ?? "";
  return rows.map((r) => mapVariantRow(r, names, unit));
}

/** 全部商品的 SKU 行（admin 全局搜索 / 导出用） */
export async function getAllVariantsFromDb(): Promise<AdminProductVariant[]> {
  const [rows, names] = await Promise.all([
    db.select().from(productVariant).orderBy(asc(productVariant.sku)),
    getAccessoryVariantNames(),
  ]);
  return rows.map((r) =>
    mapVariantRow(r, names, getProductType(r.productCode)?.unit ?? "")
  );
}

/* -------------------------------------------------------------------------- */
/*  写入                                                                       */
/* -------------------------------------------------------------------------- */

/** 可编辑字段（admin 表单能改的） */
export interface ProductInput {
  code: string;
  name: string;
  // 可选字段显式带 `| undefined` —— 调用方是 zod 推断出来的 partial，
  // exactOptionalPropertyTypes 下不接受「属性存在但值为 undefined」。
  nameEn?: string | undefined;
  category?: string | undefined;
  description?: string | undefined;
  coverUrl?: string | undefined;
  basePriceCents?: number | undefined;
  leadTimeDays?: number | undefined;
  accent?: string | undefined;
  status?: "active" | "inactive" | undefined;
  sortOrder?: number | undefined;
  /** 款式（全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣）；空串 = 未设置 */
  styleKind?: ProductStyleKind | "" | undefined;
  /** 画风（写实 / Q版）；空串 = 未设置 */
  artStyle?: ProductArtStyle | "" | undefined;
  /** 主题（常规 / 生日 / …） */
  theme?: ProductTheme | undefined;
  /** 构图类型（单人 / 双人 / 人宠） */
  composition?: ProductComposition | undefined;
  /** 关联的效果模板 id（= product_effect.id）；null = 解除关联 */
  effectTemplateId?: string | null | undefined;
}

/**
 * 新建商品；code 已存在则返回 undefined（调用方决定是否 upsert）
 *
 * ## code **不再**必须在 `PRODUCT_TYPES` 里（2026-11-14）
 *
 * 尺寸 / 配件清单搬进 DB 字典之后，新型号就该能自由创建 ——
 * 以前那道闸逼着工作室改代码常量才能加一个型号。
 *
 * ⚠️ 但**没有尺寸就生成不出 SKU** —— 那一道闸挪到
 * `generateVariantsForProductInDb`（那儿会说出人话）。
 */
export async function createProductInDb(
  input: ProductInput
): Promise<AdminProduct | undefined> {
  const now = new Date();
  const row: NewProductRow = {
    code: input.code,
    name: input.name,
    nameEn: input.nameEn ?? "",
    category: input.category ?? "keychain",
    description: input.description ?? "",
    coverUrl: input.coverUrl ?? "",
    basePriceCents: input.basePriceCents ?? 0,
    leadTimeDays: input.leadTimeDays ?? 7,
    accent: input.accent ?? "",
    status: input.status ?? "active",
    sortOrder: input.sortOrder ?? 0,
    styleKind: input.styleKind ?? "",
    artStyle: input.artStyle ?? "",
    theme: input.theme ?? "normal",
    composition: input.composition ?? "single",
    effectTemplateId: input.effectTemplateId ?? null,
    createdAt: now,
    updatedAt: now,
  };
  await db
    .insert(product)
    .values(row)
    .onConflictDoNothing({ target: product.code });
  return findProductInDb(input.code);
}

/** 更新商品资料；只覆盖显式传入的字段（undefined = 不动） */
/**
 * 商品可改字段 —— `ProductInput` 去掉主键 code。
 *
 * 不用 `Omit<ProductInput, "code">`：omitted 之后再套 Partial，
 * exactOptionalPropertyTypes 会把「属性在但值为 undefined」判成不合法。
 * 这里每项显式带 `| undefined`，兼容 zod `.partial()` 的推断。
 */
export type ProductUpdates = {
  [K in Exclude<keyof ProductInput, "code">]?: ProductInput[K] | undefined;
};

export async function updateProductInDb(
  code: string,
  updates: ProductUpdates
): Promise<AdminProduct | undefined> {
  const existing = await db.query.product.findFirst({
    where: eq(product.code, code),
  });
  if (!existing) return undefined;

  const data: Partial<ProductRow> = { updatedAt: new Date() };
  if (updates.name !== undefined) data.name = updates.name;
  if (updates.nameEn !== undefined) data.nameEn = updates.nameEn;
  if (updates.category !== undefined) data.category = updates.category;
  if (updates.description !== undefined) data.description = updates.description;
  if (updates.coverUrl !== undefined) data.coverUrl = updates.coverUrl;
  if (updates.basePriceCents !== undefined)
    data.basePriceCents = updates.basePriceCents;
  if (updates.leadTimeDays !== undefined)
    data.leadTimeDays = updates.leadTimeDays;
  if (updates.accent !== undefined) data.accent = updates.accent;
  if (updates.status !== undefined) data.status = updates.status;
  if (updates.sortOrder !== undefined) data.sortOrder = updates.sortOrder;
  if (updates.styleKind !== undefined) data.styleKind = updates.styleKind;
  if (updates.artStyle !== undefined) data.artStyle = updates.artStyle;
  if (updates.theme !== undefined) data.theme = updates.theme;
  if (updates.composition !== undefined) data.composition = updates.composition;
  if (updates.effectTemplateId !== undefined)
    data.effectTemplateId = updates.effectTemplateId ?? null;

  await db.update(product).set(data).where(eq(product.code, code));
  return findProductInDb(code);
}

/**
 * 删除商品 + 其全部 SKU 行。
 *
 * 没有 DB FK，所以变体行必须显式删 —— 留着会让 /admin/products/[code] 的
 * 变体查询在商品重建后串到新商品上。
 */
export async function deleteProductInDb(code: string): Promise<boolean> {
  await db.delete(productVariant).where(eq(productVariant.productCode, code));
  const result = await db
    .delete(product)
    .where(eq(product.code, code))
    .returning();
  return result.length > 0;
}

/**
 * 批量改上下架。
 *
 * **这里没有「改价」** —— SKU 的绝对价由**基础价**决定(工作室 2026-11-08
 * 拍板:基础价是唯一的价源)。要改价就改商品的基础价,那一行 SKU 的价
 * 由 `recomputeProductVariantPricesInDb()` 自动跟着走。
 *
 * 留着「批量改价」就是留了个后门:管理员能再把 SKU 价改成跟基础价不一致,
 * 小程序按 SKU 拿到的绝对价就跟商城对不上 —— 又是一轮「改了不生效」。
 *
 * 一行一变体的 UPDATE 在 Neon 上往返太多,按「同一组 isActive 值」合并成
 * 一条 SQL —— 整页只改上下架是最常见的情况,别让它变成上百条往返。
 */
export async function bulkUpdateVariantsInDb(
  updates: Array<{
    id: string;
    // 显式带 `| undefined`：调用方来自 zod 推断，可选字段天然含 undefined，
    // 而 exactOptionalPropertyTypes 下 `isActive?: boolean` 不接受它。
    isActive?: boolean | undefined;
  }>
): Promise<number> {
  const actionable = updates.filter((u) => u.isActive !== undefined);
  if (actionable.length === 0) return 0;

  const groups = new Map<string, { ids: string[]; isActive: boolean }>();
  for (const u of actionable) {
    if (u.isActive === undefined) continue;
    const key = u.isActive ? "1" : "0";
    const g = groups.get(key) ?? { ids: [], isActive: u.isActive };
    g.ids.push(u.id);
    groups.set(key, g);
  }

  for (const g of groups.values()) {
    await db
      .update(productVariant)
      .set({ isActive: g.isActive, updatedAt: new Date() })
      .where(inArray(productVariant.id, g.ids));
  }
  return actionable.length;
}

/**
 * 按**新的基础价**重算某个商品已有 SKU 行的绝对价。
 *
 * 基础价改了,SKU 的绝对价必须跟着改 —— 否则小程序按 SKU 拿到的价跟商城
 * 的价对不上。算式在 `product-variant-sku.ts` 的 `recomputeVariantPrices()`
 * (纯函数),这里只管「读出来 → 算 → 写回去」。
 *
 * **只改 `price_cents`** —— `sellbase_variant_id` / `is_active` /
 * `sort_order` 一个都不动(重新播种会把那些弄丢)。
 *
 * @returns 实际改动的行数
 */
export async function recomputeProductVariantPricesInDb(
  code: string,
  basePriceCents: number,
  /**
   * 字典 —— **可选**
   *
   * ⚠️ **后台改完字典那条路必须把「新鲜的」那份传进来** ——
   * `getCatalogDictionary()` 是 React `cache()` 包着的,**请求级**:
   * 同一个请求里刚写完字典再读,拿到的还是**改之前**那份。
   * 不传 ⇒ 用缓存那份 ⇒ **拿旧加价去重算** ⇒ 改了加价,SKU 的价还是老的。
   *
   * 不传 = 常规读路径(不是「刚写完」的那种场景)。
   */
  dictionary?: CatalogDictionary
): Promise<number> {
  // 尺寸加价从**字典**来(DB 优先,代码常量兜底)—— 不再按下标算
  const dict = dictionary ?? (await getCatalogDictionary());
  if (!dict.typeOrder.includes(code)) {
    throw new Error(`未知的产品码 ${code}`);
  }

  const [existingRows, accessoryRows] = await Promise.all([
    db
      .select({
        id: productVariant.id,
        sizeCode: productVariant.sizeCode,
        accessoryCode: productVariant.accessoryCode,
        variantCode: productVariant.variantCode,
        priceCents: productVariant.priceCents,
      })
      .from(productVariant)
      .where(eq(productVariant.productCode, code)),
    db
      .select()
      .from(productAccessoryVariant)
      .where(eq(productAccessoryVariant.productTypeCode, code)),
  ]);
  if (existingRows.length === 0) return 0;

  const recomputed = recomputeVariantPrices({
    basePriceCents,
    productCode: code,
    dictionary: dict,
    accessoryVariants: accessoryRows.map((r) => ({
      accessoryCode: r.accessoryCode,
      variantCode: r.variantCode,
      priceDeltaCents: r.priceDeltaCents,
      sortOrder: r.sortOrder,
    })),
    existingRows: existingRows.map((r) => ({
      id: r.id,
      sizeCode: r.sizeCode,
      accessoryCode: r.accessoryCode,
      variantCode: r.variantCode,
    })),
  });

  // 价相同的行合成一条 UPDATE —— 改基础价通常整组行的价都一样(没配件的
  // 那些),按价分组能把几十条往返压成几条。
  const byPrice = new Map<number, string[]>();
  for (const r of recomputed) {
    const ids = byPrice.get(r.priceCents) ?? [];
    ids.push(r.id);
    byPrice.set(r.priceCents, ids);
  }

  let changed = 0;
  for (const [priceCents, ids] of byPrice) {
    // 价没变的行不必写 —— 少一次写 = 少一次 updatedAt 抖动
    const stale = ids.filter((id) => {
      const row = existingRows.find((r) => r.id === id);
      return row ? row.priceCents !== priceCents : false;
    });
    if (stale.length === 0) continue;
    await db
      .update(productVariant)
      .set({ priceCents, updatedAt: new Date() })
      .where(inArray(productVariant.id, stale));
    changed += stale.length;
  }
  return changed;
}

/**
 * 按当前字典重新生成某商品的 SKU 行（幂等）。
 *
 * 只 INSERT 不 UPDATE —— 运营改过的价不能被「重新生成」冲掉。已有 SKU
 * 的行会因 product_variant_uniq_idx 冲突被跳过，运营想回到字典价得自己
 * 去后台逐条改，或者手动清表重跑 seed 脚本。
 *
 * @returns 新增行数
 */
export async function generateVariantsForProductInDb(
  code: string,
  /**
   * 字典 —— **可选**
   *
   * ⚠️ 同 `recomputeProductVariantPricesInDb`:后台「刚改完字典就补齐 SKU」
   * 那条路必须传**新鲜的**那份,否则生成出来的 SKU 用的是**旧**加价。
   */
  dictionary?: CatalogDictionary
): Promise<number> {
  // 尺寸 / 配件清单从**字典**来(DB 优先,代码常量兜底)
  const dict = dictionary ?? (await getCatalogDictionary());

  // ⚠️ 新型号不再被 `PRODUCT_TYPES` 硬闸挡住（2026-11-14）——
  // 但**至少要有一档尺寸**：没有尺寸 ⇒ 组合是空的 ⇒ 一个 SKU 都生成不出来。
  //
  // `sizeCodesForType` 只给**启用中**的尺寸（停用的被 merge 过滤掉了）⇒
  // 「全停用了」跟「从来没有」是同一个结论：生成不出 SKU。
  if (sizeCodesForType(dict, code).length === 0) {
    throw new CatalogDictionaryUserError(
      `型号 ${code} 在目录字典里没有尺寸 —— 先在「目录字典 → 尺寸字典」里加至少一档尺寸，再生成 SKU`
    );
  }

  const [productRow, accessoryRows] = await Promise.all([
    db.query.product.findFirst({ where: eq(product.code, code) }),
    db
      .select()
      .from(productAccessoryVariant)
      .where(eq(productAccessoryVariant.productTypeCode, code)),
  ]);
  if (!productRow) throw new Error(`商品 ${code} 不存在`);

  const seeds = buildAllVariantSeeds({
    basePrices: { [code]: productRow.basePriceCents },
    accessoryVariants: accessoryRows.map((r) => ({
      productTypeCode: r.productTypeCode,
      accessoryCode: r.accessoryCode,
      variantCode: r.variantCode,
      priceDeltaCents: r.priceDeltaCents,
      sortOrder: r.sortOrder,
    })),
    dictionary: dict,
    // 只生成这一个产品
    productCodes: [code],
  });

  const rows: NewProductVariantRow[] = seeds.map((s) => ({
    ...s,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  if (rows.length === 0) return 0;

  await db.insert(productVariant).values(rows).onConflictDoNothing();
  return rows.length;
}

/* -------------------------------------------------------------------------- */
/*  复制（2026-12-21）                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 找一个没被占用的商品码。
 *
 * 商品码是主键，同时是 SKU 的前缀（`RCOPY-6-LEATHER-BROWN`），
 * 还被字典表（尺寸 / 配件归属）当作外键语义用 ⇒ 必须全局唯一。
 *
 * 规则：`R` ⇒ `RCOPY` ⇒ `RCOPY2` ⇒ …
 * （产品码只允许大写字母和数字 —— 见 productFormSchema 的正则）
 */
async function nextProductCode(baseCode: string): Promise<string> {
  const rows = await db.select({ code: product.code }).from(product);
  const taken = new Set(rows.map((r) => r.code));
  const root = `${baseCode}COPY`;
  if (!taken.has(root)) return root;
  for (let i = 2; i <= 99; i++) {
    const candidate = `${root}${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${root}${Date.now().toString(36).toUpperCase()}`;
}

/**
 * 把一个 SKU 改成新商品码的版本（复制商品时用）
 *
 * 优先「只换掉第一段」（`R-6-LEATHER-BROWN` ⇒ `RCOPY-6-LEATHER-BROWN`）：
 * 原 SKU 是库里唯一且已人工校对过的，按原样换前缀最保险 ——
 * 用 `buildSku` 重拼的话，配件变体段的「冗余前缀掐除」规则可能把两行
 * 拼成同一个 SKU（撞全局唯一索引）。
 *
 * 原 SKU 不是以商品码开头（手工改过的）⇒ 退回 `buildSku` 规范拼法。
 */
function reSkuForProduct(
  srcSku: string,
  srcCode: string,
  newCode: string,
  row: Pick<ProductVariantRow, "sizeCode" | "accessoryCode" | "variantCode">
): string {
  return recodedSku(srcSku, srcCode, newCode, {
    sizeCode: row.sizeCode,
    accessoryCode: row.accessoryCode,
    variantCode: row.variantCode,
  });
}

/**
 * 复制商品（2026-12-21）
 *
 * 运营的动作是「拿现有型号改一版」（改价 / 改文案 / 换个封面），
 * 逐个字段重填太慢 ⇒ 一键复制一份再改。
 *
 * ## 一起复制的
 *
 * - 商品资料（名称 / 描述 / 封面 / 基础价 / 交期 …）
 * - 尺寸字典行（`product_size`）—— 不复制 ⇒ 副本没有尺寸，商城拼不出价
 * - 配件归属行（`product_accessory_option`）—— 同上
 * - SKU 行（`product_variant`）—— SKU 按新商品码重拼（`buildSku`）
 *
 * ## **不**复制的
 *
 * - `product_accessory_variant`（配件的「颜色 / 尺寸」变体）：
 *   `variantCode` 是**全局唯一**的（`pav_variant_code_uniq_idx`），
 *   复制一份会撞唯一索引 ⇒ 副本的配件变体要在后台自己配一遍。
 * - `sellbaseVariantId`：那是 Sellbase 那边「这个 SKU 对应哪个商品」的外部
 *   对应关系，复制过来会让一个 Sellbase 变体指向两个商品。
 *
 * ## 副本默认下架
 *
 * 副本是拿来接着改的草稿 —— 下架状态不会立刻对外卖。
 */
export async function duplicateProductInDb(code: string): Promise<{
  product: AdminProduct;
  newCode: string;
  variantsCopied: number;
}> {
  const src = await db.query.product.findFirst({
    where: eq(product.code, code),
  });
  if (!src) throw new Error("商品不存在");

  const names = await db.select({ name: product.name }).from(product);
  const name = nextCopyName(
    names.map((n) => n.name),
    src.name
  );

  const newCode = await nextProductCode(src.code);
  const now = new Date();

  // 1. 商品资料
  //    `...src` 把款式 / 画风 / 主题 / 构图 / 关联效果模板一起带过去 ——
  //    副本是「同一款的另一个 SKU 集合」，风格定位当然一样。
  //    （关联的效果模板**可以**被多个商品引用 —— 它是引用不是拷贝。）
  await db.insert(product).values({
    ...src,
    code: newCode,
    name,
    status: "inactive",
    createdAt: now,
    updatedAt: now,
  } satisfies NewProductRow);

  // 2. 尺寸字典 + 配件归属（跟着换商品码）
  const sizeRows = await db
    .select()
    .from(productSize)
    .where(eq(productSize.productTypeCode, code));
  if (sizeRows.length > 0) {
    await db.insert(productSize).values(
      sizeRows.map((r) => ({
        ...r,
        id: nanoid(),
        productTypeCode: newCode,
        createdAt: now,
        updatedAt: now,
      }))
    );
  }

  const optionRows = await db
    .select()
    .from(productAccessoryOption)
    .where(eq(productAccessoryOption.productTypeCode, code));
  if (optionRows.length > 0) {
    await db.insert(productAccessoryOption).values(
      optionRows.map((r) => ({
        ...r,
        id: nanoid(),
        productTypeCode: newCode,
        createdAt: now,
        updatedAt: now,
      }))
    );
  }

  // 3. SKU 行（SKU 按新商品码重拼，id 跟着 SKU 走）
  const variantRows = await db
    .select()
    .from(productVariant)
    .where(eq(productVariant.productCode, code));
  let variantsCopied = 0;
  if (variantRows.length > 0) {
    const rows: NewProductVariantRow[] = variantRows.map((r) => {
      const sku = reSkuForProduct(r.sku, src.code, newCode, r);
      return {
        id: variantIdFromSku(sku),
        productCode: newCode,
        sku,
        sizeCode: r.sizeCode,
        accessoryCode: r.accessoryCode,
        variantCode: r.variantCode,
        priceCents: r.priceCents,
        isActive: r.isActive,
        sortOrder: r.sortOrder,
        // Sellbase 的变体对应关系不复制（见上方注释）
        sellbaseVariantId: null,
        createdAt: now,
        updatedAt: now,
      };
    });
    const inserted = await db
      .insert(productVariant)
      .values(rows)
      .onConflictDoNothing()
      .returning({ id: productVariant.id });
    variantsCopied = inserted.length;
  }

  const created = await findProductInDb(newCode);
  if (!created) throw new Error("复制商品失败");
  return { product: created, newCode, variantsCopied };
}
