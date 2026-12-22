/**
 * GPT-Image 业务服务层
 *
 * 供 Server Actions 与 Route Handler 共用。避免在两者之间重复业务逻辑。
 */

import { and, count, desc, eq, type SQL, sql } from "drizzle-orm";
import { nanoid } from "nanoid";

import { db } from "@/db";
import type { PromptOrderStatus } from "@/db/schema";
import { promptOrder, promptTemplate, promptTemplatePrice } from "@/db/schema";
import { getCatalogDictionary } from "@/features/image-gen/lib/catalog-dictionary-store";
import {
  defaultAccessoryForType,
  defaultSizeForType,
  validateProductSpecWithDictionary,
} from "@/features/image-gen/lib/catalog-dictionary-validate";
import { nextCopyName } from "@/features/shared/lib/duplicate-name";
import { generateOrderToken } from "./generation-service";
import {
  countCandidateGroups,
  countSelections,
  countUploadedImages,
  parseCandidates,
  parseSelections,
  parseUploadedImages,
} from "./order-helpers";
import { type PlatformCode, validatePlatform } from "./product-catalog";

// ============================================
// 模板服务
// ============================================

/** 订单数查询 —— 两处模板列表共用 */
function templateOrderCounts() {
  return db
    .select({
      templateId: promptOrder.templateId,
      n: sql<number>`count(*)::int`,
    })
    .from(promptOrder)
    .groupBy(promptOrder.templateId);
}

/** 模板行 → 后台视图 —— 两处列表共用一份字段映射,免得改一处忘一处 */
function toTemplateView(
  t: typeof promptTemplate.$inferSelect,
  countMap: Map<string, number>
) {
  return {
    id: t.id,
    name: t.name,
    description: t.description,
    prompt: t.prompt,
    size: t.size,
    candidateCount: t.candidateCount,
    coverUrl: t.coverUrl,
    referenceImageUrl: t.referenceImageUrl,
    isActive: t.isActive,
    // 2026-09-01：候选输出模式（grid 四宫格拼接 vs separate 独立候选）
    outputMode: (t.outputMode as "grid" | "separate") ?? "grid",
    // Phase A 起新增：image-gen 工作台与 gpt-image 共用表所需字段
    variables: t.variables,
    model: t.model,
    price: t.price,
    // 2026-09-07：商品类别（agent workbench 用）
    productTypeCode: t.productTypeCode,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
    orderCount: countMap.get(t.id) ?? 0,
  };
}

/** 全量模板 + 订单数(下单页的模板下拉等旧调用点仍用这个) */
export async function listTemplatesWithCounts() {
  const [templates, counts] = await Promise.all([
    db.query.promptTemplate.findMany({
      orderBy: [desc(promptTemplate.createdAt)],
    }),
    templateOrderCounts(),
  ]);

  const countMap = new Map(counts.map((c) => [c.templateId, c.n]));
  return templates.map((t) => toTemplateView(t, countMap));
}

/**
 * 管理端模板列表分页(2026-12-21)
 *
 * 每条模板的 prompt 有几 KB,一次把全表吐给浏览器又慢又占内存 ⇒ 只查当页。
 * 总数单独 count,前端用它算页数。
 */
export async function listTemplatesPage({
  page,
  pageSize,
}: {
  page: number;
  pageSize: number;
}) {
  const [templates, totalRows, counts] = await Promise.all([
    db.query.promptTemplate.findMany({
      orderBy: [desc(promptTemplate.createdAt)],
      limit: pageSize,
      offset: (page - 1) * pageSize,
    }),
    db.select({ n: count() }).from(promptTemplate),
    templateOrderCounts(),
  ]);

  const countMap = new Map(counts.map((c) => [c.templateId, c.n]));
  return {
    rows: templates.map((t) => toTemplateView(t, countMap)),
    total: totalRows[0]?.n ?? 0,
  };
}

/**
 * 列出所有 active 模板的最小字段（id/name/description/size/candidateCount/coverUrl/isActive）。
 * 给任何登录用户调用（创建订单时填充模板下拉），**不返回 prompt**——提示词对用户隐藏。
 * 列表本身不带 orderCount，避免把全表的订单计数暴露给普通用户。
 *
 * Phase A 起：同时返回 image-gen 工作台所需的 variables / model / price（不含 prompt 字段），
 * 让 image-gen 工作台也能从同一个查询复用模板数据。
 */
export async function listActiveTemplatesForOrderCreate() {
  const rows = await db
    .select({
      id: promptTemplate.id,
      name: promptTemplate.name,
      description: promptTemplate.description,
      size: promptTemplate.size,
      candidateCount: promptTemplate.candidateCount,
      coverUrl: promptTemplate.coverUrl,
      referenceImageUrl: promptTemplate.referenceImageUrl,
      isActive: promptTemplate.isActive,
      // 2026-09-01：候选输出模式
      outputMode: promptTemplate.outputMode,
      // Phase A 起新增：image-gen 工作台复用
      variables: promptTemplate.variables,
      model: promptTemplate.model,
      price: promptTemplate.price,
      // 2026-09-07：商品类别
      productTypeCode: promptTemplate.productTypeCode,
      createdAt: promptTemplate.createdAt,
      updatedAt: promptTemplate.updatedAt,
    })
    .from(promptTemplate)
    .where(eq(promptTemplate.isActive, true))
    .orderBy(desc(promptTemplate.createdAt));

  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    size: t.size,
    candidateCount: t.candidateCount,
    coverUrl: t.coverUrl,
    referenceImageUrl: t.referenceImageUrl,
    isActive: t.isActive,
    outputMode: (t.outputMode as "grid" | "separate") ?? "grid",
    // Phase A 起新增
    variables: t.variables,
    model: t.model,
    price: t.price,
    // 2026-09-07：商品类别
    productTypeCode: t.productTypeCode,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }));
}

/**
 * 列出所有 active 模板，**包含 prompt + image-gen 工作台全部元数据**。
 * 供 image-gen RSC（/dashboard/generate）使用 —— 该页面要求登录但不限管理员角色，
 * 用户在前端已经能选模板触发生图，必然能拿到 prompt，否则变量替换无意义。
 * 与 listActiveTemplatesForOrderCreate 的区别仅在于多返回 prompt 字段。
 */
export async function listActivePromptTemplatesForWorkbench() {
  const rows = await db
    .select({
      id: promptTemplate.id,
      name: promptTemplate.name,
      description: promptTemplate.description,
      prompt: promptTemplate.prompt,
      size: promptTemplate.size,
      candidateCount: promptTemplate.candidateCount,
      coverUrl: promptTemplate.coverUrl,
      referenceImageUrl: promptTemplate.referenceImageUrl,
      isActive: promptTemplate.isActive,
      outputMode: promptTemplate.outputMode,
      variables: promptTemplate.variables,
      model: promptTemplate.model,
      price: promptTemplate.price,
      // 2026-09-07：商品类别
      productTypeCode: promptTemplate.productTypeCode,
      createdAt: promptTemplate.createdAt,
      updatedAt: promptTemplate.updatedAt,
    })
    .from(promptTemplate)
    .where(eq(promptTemplate.isActive, true))
    .orderBy(desc(promptTemplate.createdAt));

  return rows.map((t) => ({
    id: t.id,
    name: t.name,
    description: t.description,
    prompt: t.prompt,
    size: t.size,
    candidateCount: t.candidateCount,
    coverUrl: t.coverUrl,
    referenceImageUrl: t.referenceImageUrl,
    isActive: t.isActive,
    outputMode: (t.outputMode as "grid" | "separate") ?? "grid",
    variables: t.variables,
    model: t.model,
    price: t.price,
    // 2026-09-07：商品类别
    productTypeCode: t.productTypeCode,
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }));
}

export async function createTemplate(input: {
  name: string;
  description: string;
  prompt: string;
  size: string;
  candidateCount: number;
  coverUrl: string | null;
  /** 2026-12-02：模板自带默认参考图，生成时自动带上 */
  referenceImageUrl?: string | null | undefined;
  isActive: boolean;
  // 2026-09-01：候选输出模式（默认 'grid' 兼容老模板）
  outputMode?: "grid" | "separate";
  // Phase A 起新增：image-gen 工作台复用
  variables?: import("@/db/image-gen-types").PromptVariable[];
  model?: string | null;
  price?: number;
  // 2026-09-07：关联商品类别（workbench 流程用）
  productTypeCode?: string | null;
}) {
  const [created] = await db
    .insert(promptTemplate)
    .values({
      id: nanoid(),
      name: input.name,
      description: input.description,
      prompt: input.prompt,
      size: input.size,
      candidateCount: input.candidateCount,
      coverUrl: input.coverUrl,
      referenceImageUrl: input.referenceImageUrl ?? null,
      isActive: input.isActive,
      outputMode: input.outputMode ?? "grid",
      variables: input.variables ?? [],
      model: input.model ?? "doubao",
      price: input.price ?? 0,
      productTypeCode: input.productTypeCode ?? null,
    })
    .returning();

  if (!created) throw new Error("创建模板失败");
  return created;
}

export async function updateTemplate(
  id: string,
  data: Partial<{
    name: string | undefined;
    description: string | undefined;
    prompt: string | undefined;
    size: string | undefined;
    candidateCount: number | undefined;
    coverUrl: string | null | undefined;
    /** 2026-12-02：模板自带默认参考图，生成时自动带上 */
    referenceImageUrl: string | null | undefined;
    isActive: boolean | undefined;
    // 2026-09-01：候选输出模式
    outputMode?: "grid" | "separate" | undefined;
    // Phase A 起新增：image-gen 工作台复用
    variables?: import("@/db/image-gen-types").PromptVariable[] | undefined;
    model?: string | null | undefined;
    price?: number | undefined;
    // 2026-09-07：关联商品类别
    productTypeCode?: string | null | undefined;
  }>
) {
  if (Object.keys(data).length === 0) throw new Error("无字段需要更新");
  const [updated] = await db
    .update(promptTemplate)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(promptTemplate.id, id))
    .returning();
  if (!updated) throw new Error("模板不存在或更新失败");
  return updated;
}

export async function toggleTemplateActive(id: string, isActive: boolean) {
  const [updated] = await db
    .update(promptTemplate)
    .set({ isActive, updatedAt: new Date() })
    .where(eq(promptTemplate.id, id))
    .returning();
  if (!updated) throw new Error("模板不存在");
  return updated;
}

export async function deleteTemplate(id: string) {
  const used = await db.query.promptOrder.findFirst({
    where: eq(promptOrder.templateId, id),
    columns: { id: true },
  });
  if (used) throw new Error("该模板还有关联订单，无法删除");

  const [deleted] = await db
    .delete(promptTemplate)
    .where(eq(promptTemplate.id, id))
    .returning();
  if (!deleted) throw new Error("模板不存在或删除失败");
  return deleted;
}

/**
 * 复制模板（2026-12-21）
 *
 * ## 为什么要有这个
 *
 * 运营的实际动作是「拿现有模板改一版」（换个风格 / 换一组尺寸 / 改价格），
 * 逐字重填几千字的提示词太慢 ⇒ 一键复制一份再改。
 *
 * ## 复制的是**整行**
 *
 * 直接照抄 DB 行 ⇒ 以后给 `prompt_template` 加字段，副本自动带上，
 * 不用回来改这里（漏一个字段 = 副本少一项配置，比少复制一行更隐蔽）。
 *
 * ## 副本默认停用
 *
 * 副本是要接着改的草稿 —— 停用状态不会立刻对外接单。
 * （内部调用方 —— 「复制效果模板」—— 会显式传 isActive，
 *   因为效果模板生成时要求它绑的提示词模板是启用的。）
 *
 * ## 价格规则一起复制
 *
 * `prompt_template_price`（按规格定价）挂在模板上 ——
 * 只复制模板不复制规则 ⇒ 副本的价格规则全空，改价得从零再来一遍。
 */
export async function duplicateTemplate(
  id: string,
  options?: { isActive?: boolean | undefined }
) {
  const src = await db.query.promptTemplate.findFirst({
    where: eq(promptTemplate.id, id),
  });
  if (!src) throw new Error("模板不存在");

  const names = await db
    .select({ name: promptTemplate.name })
    .from(promptTemplate);
  const name = nextCopyName(
    names.map((n) => n.name),
    src.name
  );

  const newId = nanoid();
  const now = new Date();

  const [created] = await db
    .insert(promptTemplate)
    .values({
      ...src,
      id: newId,
      name,
      isActive: options?.isActive ?? false,
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  if (!created) throw new Error("复制模板失败");

  // 价格规则（按规格定价）跟着复制
  const rules = await db
    .select()
    .from(promptTemplatePrice)
    .where(eq(promptTemplatePrice.templateId, id));
  if (rules.length > 0) {
    await db
      .insert(promptTemplatePrice)
      .values(rules.map((r) => ({ ...r, id: nanoid(), templateId: newId })));
  }

  return created;
}

// ============================================
// 订单服务
// ============================================

/**
 * 归一化 platform 字段：把任意 string 输入按 PLATFORMS 字典校验，
 * 字典外的静默归 null（admin 复盘用 unknown 兜底，不抛错）。
 * null / undefined 直接返回 null。
 */
function normalizePlatform(
  input: string | null | undefined
): PlatformCode | null {
  if (!input) return null;
  try {
    validatePlatform(input);
    return input as PlatformCode;
  } catch {
    return null;
  }
}

export async function createOrder(input: {
  orderNo: string;
  templateId: string;
  recipientName?: string | undefined;
  /**
   * 2026-09-11：订单来源平台（仅 LB 皮革徽章业务使用）。
   * 未指定 / 字典外的 code → 静默落 null（admin 复盘用 unknown 兜底）。
   */
  platform?: string | null | undefined;
  /**
   * 2026-09-11：渠道订单号（与 platform 配对；跨平台异构字符串）。
   * 未指定 / 空 → null；admin 编辑存量脏数据时允许任意字符串（不强制格式）。
   */
  platformOrderNo?: string | null | undefined;
  uploadCount: number;
  imagesPerUpload: number;
  regenerateLimit: number;
  /** 创建者用户 ID（由路由层从 session 注入） */
  createdBy?: string | undefined;
  /**
   * 替换已有订单 —— 复用其 id/token/状态/上传内容等生命周期数据，
   * 只覆盖 orderNo / recipientName / platform / uploadCount / imagesPerUpload / regenerateLimit。
   * 传 null/undefined 表示创建新订单。
   */
  replaceOrderId?: string | undefined;
  // ============================================
  // 2026-09-07：管理员创建订单时只挑产品型号，尺寸 + 配件由系统
  // 按"该型号首选项"自动填入（"链接创建时定死"）。admin 编辑对话框仍可手动改存量订单。
  // - productTypeCode 没传 → 三件套保持 null，不动
  // - productTypeCode 传了但 size 空 → 取 type.sizes[0]
  // - productTypeCode 传了但 accessory 空 → 取 type.accessories[0]（无配件则 null）
  // 2026-09-08：(agent) route group 已删，不再有"代理商选型号"的入口。
  // 管理员仍是唯一创建者，promptOrder.agentId 字段写 null。
  // ============================================
  productTypeCode?: string | undefined;
  productSize?: string | undefined;
  accessoryCode?: string | undefined;
}) {
  // 替换分支：用 updateOrder 同样的"业务字段"语义，只是不改 createdBy/templateId
  if (input.replaceOrderId) {
    return await updateOrder({
      id: input.replaceOrderId,
      orderNo: input.orderNo,
      recipientName: input.recipientName ?? "",
      platform: normalizePlatform(input.platform),
      platformOrderNo: input.platformOrderNo ?? null,
      uploadCount: input.uploadCount,
      imagesPerUpload: input.imagesPerUpload,
      regenerateLimit: input.regenerateLimit,
      productTypeCode: input.productTypeCode ?? null,
      productSize: input.productSize ?? null,
      accessoryCode: input.accessoryCode ?? null,
    });
  }

  const token = generateOrderToken();

  // 仅校验模板存在性；orderNo 不再做唯一性约束（同一用户可能复用）
  const template = await db.query.promptTemplate.findFirst({
    where: eq(promptTemplate.id, input.templateId),
    columns: {
      id: true,
      isActive: true,
      name: true,
      description: true,
      coverUrl: true,
      candidateCount: true,
      // 2026-09-01：orderView.template.outputMode 依赖
      outputMode: true,
    },
  });
  if (!template) throw new Error("模板不存在");

  const finalProductTypeCode = input.productTypeCode ?? null;
  let finalProductSize = input.productSize ?? null;
  let finalAccessoryCode = input.accessoryCode ?? null;

  // ⚠️ 尺寸 / 配件的合法性读**目录字典**(2026-11-14),不是代码常量 ——
  // 后台 `/admin/products/[code]` 新加的尺寸必须能被这条链路认,
  // 否则「后台能配 ≠ 服务端认」。
  //
  // 这一层是 `promptOrderCreateSchema` 的**唯一权威校验点**:
  // zod 那层(`validation.ts`)是**同步纯函数**,读不了 DB ⇒ 它只保留
  // 「没选型号却指定了尺寸 / 配件」这一条自洽性规则,型号 / 尺寸 / 配件
  // 的**字典归属**在这里判。
  const dictionary = await getCatalogDictionary();
  validateProductSpecWithDictionary(
    dictionary,
    finalProductTypeCode,
    finalProductSize,
    finalAccessoryCode
  );

  // 默认值也从字典取(第一个可用尺寸 / 第一个可用配件)—— 跟代码常量那边
  // `type.sizes[0]` / `type.accessories[0]` 一个口径,只是数据源换了。
  if (finalProductTypeCode) {
    if (!finalProductSize) {
      finalProductSize = defaultSizeForType(dictionary, finalProductTypeCode);
    }
    if (!finalAccessoryCode) {
      finalAccessoryCode = defaultAccessoryForType(
        dictionary,
        finalProductTypeCode
      );
    }
  }

  const [created] = await db
    .insert(promptOrder)
    .values({
      id: nanoid(),
      orderNo: input.orderNo,
      templateId: input.templateId,
      recipientName: input.recipientName ?? "",
      platform: normalizePlatform(input.platform),
      // 2026-09-11：渠道订单号。trim 后存；空串/null → null
      platformOrderNo: (() => {
        const raw = input.platformOrderNo;
        if (!raw) return null;
        const trimmed = raw.trim();
        return trimmed.length > 0 ? trimmed : null;
      })(),
      token,
      status: "PENDING",
      uploadCount: input.uploadCount,
      imagesPerUpload: input.imagesPerUpload,
      regenerateLimit: input.regenerateLimit,
      createdBy: input.createdBy ?? null,
      agentId: null,
      productTypeCode: finalProductTypeCode,
      productSize: finalProductSize,
      accessoryCode: finalAccessoryCode,
    })
    .returning();

  if (!created) throw new Error("创建订单失败");

  // 返回 OrderView 形态（含 template），客户端可直接乐观插入列表
  return {
    id: created.id,
    orderNo: created.orderNo,
    templateId: created.templateId,
    recipientName: created.recipientName,
    token: created.token,
    platform: (created.platform ?? null) as PlatformCode | null,
    // 2026-09-11：渠道订单号（与 platform 配对）
    platformOrderNo: created.platformOrderNo ?? null,
    status: created.status,
    uploadCount: created.uploadCount,
    imagesPerUpload: created.imagesPerUpload,
    regenerateLimit: created.regenerateLimit,
    selectedIndex: created.selectedIndex,
    errorMessage: created.errorMessage,
    uploadedAt: created.uploadedAt?.toISOString() ?? null,
    generatedAt: created.generatedAt?.toISOString() ?? null,
    selectedAt: created.selectedAt?.toISOString() ?? null,
    cancelledAt: created.cancelledAt?.toISOString() ?? null,
    createdAt: created.createdAt.toISOString(),
    updatedAt: created.updatedAt.toISOString(),
    productTypeCode: created.productTypeCode,
    productSize: created.productSize,
    accessoryCode: created.accessoryCode,
    // 2026-09-07：终端用户定制（刻字 / 外露）
    engravingText: created.engravingText ?? null,
    engravingExposed: created.engravingExposed ?? null,
    // 2026-09-10：LB 皮革徽章扩展定制（capability-gated）
    leatherColor: created.leatherColor ?? null,
    leatherExposed: created.leatherExposed ?? null,
    pvcProtection: created.pvcProtection ?? null,
    remarks: created.remarks ?? null,
    hasUploadedImage: false,
    uploadedImageCount: 0,
    candidateCount: 0,
    candidateGroups: 0,
    selections: null,
    selectionCount: 0,
    template: {
      id: template.id,
      name: template.name,
      description: template.description,
      coverUrl: template.coverUrl,
      candidateCount: template.candidateCount,
      // 2026-09-01：让 admin/user UI 可按模式分支渲染
      outputMode: (template.outputMode as "grid" | "separate") ?? "grid",
    },
  };
}

export async function listOrders(filters: {
  status?: PromptOrderStatus | undefined;
  templateId?: string | undefined;
  /**
   * 限定只查某个用户创建的订单。
   * 管理员可传 skipCreatorFilter=true 跳过此限制查看全部订单。
   */
  createdBy?: string | undefined;
  /** 管理员特权：true 时忽略 createdBy 过滤 */
  skipCreatorFilter?: boolean | undefined;
}) {
  // 显式 LEFT JOIN 一次往返，比 query.findMany({with:{template:true}}) 的
  // 关系查询少一次网络往返（关系查询在 Drizzle 里会拆成 2 条串行 SQL）。
  const conditions: SQL[] = [];
  const status = filters.status;
  const templateId = filters.templateId;
  if (status) conditions.push(eq(promptOrder.status, status));
  if (templateId) conditions.push(eq(promptOrder.templateId, templateId));
  // 非管理员必须按 createdBy 过滤；管理员显式传 skipCreatorFilter=true 才放行
  if (!filters.skipCreatorFilter && filters.createdBy) {
    conditions.push(eq(promptOrder.createdBy, filters.createdBy));
  }
  const where = conditions.length > 0 ? and(...conditions) : undefined;

  const rows = await db
    .select({
      // 订单字段
      id: promptOrder.id,
      orderNo: promptOrder.orderNo,
      templateId: promptOrder.templateId,
      recipientName: promptOrder.recipientName,
      platform: promptOrder.platform,
      // 2026-09-11：渠道订单号（与 platform 配对）
      platformOrderNo: promptOrder.platformOrderNo,
      token: promptOrder.token,
      status: promptOrder.status,
      uploadCount: promptOrder.uploadCount,
      imagesPerUpload: promptOrder.imagesPerUpload,
      regenerateLimit: promptOrder.regenerateLimit,
      uploadedImages: promptOrder.uploadedImages,
      candidates: promptOrder.candidates,
      selectedIndex: promptOrder.selectedIndex,
      selections: promptOrder.selections,
      errorMessage: promptOrder.errorMessage,
      uploadedAt: promptOrder.uploadedAt,
      generatedAt: promptOrder.generatedAt,
      selectedAt: promptOrder.selectedAt,
      cancelledAt: promptOrder.cancelledAt,
      createdAt: promptOrder.createdAt,
      updatedAt: promptOrder.updatedAt,
      // 产品三件套
      productTypeCode: promptOrder.productTypeCode,
      productSize: promptOrder.productSize,
      accessoryCode: promptOrder.accessoryCode,
      // 2026-09-07：终端用户定制（刻字 / 外露）
      engravingText: promptOrder.engravingText,
      engravingExposed: promptOrder.engravingExposed,
      // 模板字段（LEFT JOIN，可能为 null）
      tId: promptTemplate.id,
      tName: promptTemplate.name,
      tDescription: promptTemplate.description,
      tCoverUrl: promptTemplate.coverUrl,
      tCandidateCount: promptTemplate.candidateCount,
      // 2026-09-01：模板级候选输出模式
      tOutputMode: promptTemplate.outputMode,
    })
    .from(promptOrder)
    .leftJoin(promptTemplate, eq(promptOrder.templateId, promptTemplate.id))
    .where(where ?? sql`true`)
    .orderBy(desc(promptOrder.createdAt))
    .limit(100);

  return rows.map((o) => {
    const uploaded = parseUploadedImages(o.uploadedImages);
    const candidates = parseCandidates(o.candidates);
    const selections = parseSelections(o.selections);
    return {
      id: o.id,
      orderNo: o.orderNo,
      templateId: o.templateId,
      recipientName: o.recipientName,
      platform: (o.platform ?? null) as PlatformCode | null,
      // 2026-09-11：渠道订单号（与 platform 配对）
      platformOrderNo: o.platformOrderNo ?? null,
      token: o.token,
      status: o.status,
      uploadCount: o.uploadCount,
      imagesPerUpload: o.imagesPerUpload,
      regenerateLimit: o.regenerateLimit,
      selectedIndex: o.selectedIndex,
      errorMessage: o.errorMessage,
      uploadedAt: o.uploadedAt?.toISOString() ?? null,
      generatedAt: o.generatedAt?.toISOString() ?? null,
      selectedAt: o.selectedAt?.toISOString() ?? null,
      cancelledAt: o.cancelledAt?.toISOString() ?? null,
      createdAt: o.createdAt.toISOString(),
      updatedAt: o.updatedAt.toISOString(),
      productTypeCode: o.productTypeCode,
      productSize: o.productSize,
      accessoryCode: o.accessoryCode,
      // 2026-09-07：终端用户定制
      engravingText: o.engravingText ?? null,
      engravingExposed: o.engravingExposed ?? null,
      hasUploadedImage: uploaded.length > 0,
      uploadedImageCount: countUploadedImages(uploaded),
      candidateCount: countCandidateGroups(candidates),
      selections,
      selectionCount: countSelections(selections),
      template: {
        id: o.tId ?? o.templateId,
        name: o.tName ?? "（模板已删除）",
        description: o.tDescription ?? "",
        coverUrl: o.tCoverUrl,
        candidateCount: o.tCandidateCount ?? 4,
        // 2026-09-01：admin/user UI 按模式分支渲染
        outputMode: (o.tOutputMode as "grid" | "separate") ?? "grid",
      },
    };
  });
}

export async function deleteOrderById(id: string) {
  const [deleted] = await db
    .delete(promptOrder)
    .where(eq(promptOrder.id, id))
    .returning();
  if (!deleted) throw new Error("订单不存在");
  return deleted;
}

/**
 * 检测"同一创建者"的同 orderNo 冲突。
 *
 * 不强制 DB 唯一约束，但同一用户不应有重复订单号 —— 否则用户自己也分不清
 * 哪个链接给哪个收件人。返回最小信息供前端做"覆盖/取消"提示。
 */
export async function findOrderByOrderNoForCreator(
  orderNo: string,
  creatorId: string
): Promise<{
  id: string;
  orderNo: string;
  recipientName: string;
  templateName: string;
  createdAt: string;
} | null> {
  const rows = await db
    .select({
      id: promptOrder.id,
      orderNo: promptOrder.orderNo,
      recipientName: promptOrder.recipientName,
      createdAt: promptOrder.createdAt,
      tName: promptTemplate.name,
    })
    .from(promptOrder)
    .leftJoin(promptTemplate, eq(promptOrder.templateId, promptTemplate.id))
    .where(
      and(
        eq(promptOrder.orderNo, orderNo),
        eq(promptOrder.createdBy, creatorId)
      )
    )
    .limit(1);
  if (rows.length === 0) return null;
  const r = rows[0]!;
  return {
    id: r.id,
    orderNo: r.orderNo,
    recipientName: r.recipientName,
    templateName: r.tName ?? "（模板已删除）",
    createdAt: r.createdAt.toISOString(),
  };
}

/**
 * 编辑订单 —— 仅允许修改业务字段（orderNo / recipientName / platform / uploadCount / imagesPerUpload）。
 * 模板、token、状态、已上传图片均锁定，订单生命周期数据不能被覆盖。
 *
 * 返回最新的 OrderView（与 listOrders 同形），便于客户端乐观更新。
 *
 * 2026-09-08：(agent) 业务砍掉后只剩三件套字典校验（管理员编辑存量订单时仍可改）。
 */
export async function updateOrder(input: {
  id: string;
  orderNo: string;
  recipientName: string;
  platform: string | null;
  /**
   * 2026-09-11：渠道订单号（与 platform 配对）。undefined = 不改；null = 清空；
   * 字符串 = trim 后写入。
   */
  platformOrderNo?: string | null | undefined;
  uploadCount: number;
  imagesPerUpload: number;
  regenerateLimit: number;
  // 三件套字段（nullable = 清空该列；不传 undefined = 不改）
  productTypeCode?: string | null | undefined;
  productSize?: string | null | undefined;
  accessoryCode?: string | null | undefined;
}) {
  // 三件套字典校验：只有"要写"的字段才参与校验，
  // 场景：edit 对话框可能单独改 platform 而不动三件套。
  if (
    input.productTypeCode !== undefined ||
    input.productSize !== undefined ||
    input.accessoryCode !== undefined
  ) {
    // ⚠️ 走**目录字典**(2026-11-14)—— 后台 `/admin/products/[code]` 新加的
    // 尺寸 / 配件必须被服务端认,否则「后台能配 ≠ 服务端认」。
    validateProductSpecWithDictionary(
      await getCatalogDictionary(),
      input.productTypeCode ?? null,
      input.productSize ?? null,
      input.accessoryCode ?? null
    );
  }

  // 2026-09-11：渠道订单号联动处理（trim；空串 → null）。
  let normalizedPlatformOrderNo: string | null | undefined;
  if (input.platformOrderNo !== undefined) {
    const trimmed = input.platformOrderNo?.trim();
    normalizedPlatformOrderNo = trimmed && trimmed.length > 0 ? trimmed : null;
  }

  const [updated] = await db
    .update(promptOrder)
    .set({
      orderNo: input.orderNo,
      recipientName: input.recipientName,
      platform: normalizePlatform(input.platform),
      // 2026-09-11：渠道订单号（undefined 不写；非 undefined 写入 trim 后的值）
      ...(normalizedPlatformOrderNo !== undefined
        ? { platformOrderNo: normalizedPlatformOrderNo }
        : {}),
      uploadCount: input.uploadCount,
      imagesPerUpload: input.imagesPerUpload,
      regenerateLimit: input.regenerateLimit,
      // 三件套：undefined = 不改；null/值 = 写入
      ...(input.productTypeCode !== undefined
        ? { productTypeCode: input.productTypeCode }
        : {}),
      ...(input.productSize !== undefined
        ? { productSize: input.productSize }
        : {}),
      ...(input.accessoryCode !== undefined
        ? { accessoryCode: input.accessoryCode }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(promptOrder.id, input.id))
    .returning();
  if (!updated) throw new Error("订单不存在");

  // 重新拉模板信息，组装成 OrderView
  const template = await db.query.promptTemplate.findFirst({
    where: eq(promptTemplate.id, updated.templateId),
    columns: {
      id: true,
      name: true,
      description: true,
      coverUrl: true,
      candidateCount: true,
      // 2026-09-01：admin/user UI 按模式分支渲染
      outputMode: true,
    },
  });

  const uploaded = parseUploadedImages(updated.uploadedImages);
  const candidates = parseCandidates(updated.candidates);
  const selections = parseSelections(updated.selections);

  return {
    id: updated.id,
    orderNo: updated.orderNo,
    templateId: updated.templateId,
    recipientName: updated.recipientName,
    platform: (updated.platform ?? null) as PlatformCode | null,
    // 2026-09-11：渠道订单号（与 platform 配对）
    platformOrderNo: updated.platformOrderNo ?? null,
    token: updated.token,
    status: updated.status,
    uploadCount: updated.uploadCount,
    imagesPerUpload: updated.imagesPerUpload,
    regenerateLimit: updated.regenerateLimit,
    selectedIndex: updated.selectedIndex,
    errorMessage: updated.errorMessage,
    uploadedAt: updated.uploadedAt?.toISOString() ?? null,
    generatedAt: updated.generatedAt?.toISOString() ?? null,
    selectedAt: updated.selectedAt?.toISOString() ?? null,
    cancelledAt: updated.cancelledAt?.toISOString() ?? null,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
    productTypeCode: updated.productTypeCode,
    productSize: updated.productSize,
    accessoryCode: updated.accessoryCode,
    // 2026-09-07：终端用户定制
    engravingText: updated.engravingText ?? null,
    engravingExposed: updated.engravingExposed ?? null,
    // 2026-09-10：LB 皮革徽章扩展定制（capability-gated）
    leatherColor: updated.leatherColor ?? null,
    leatherExposed: updated.leatherExposed ?? null,
    pvcProtection: updated.pvcProtection ?? null,
    remarks: updated.remarks ?? null,
    hasUploadedImage: uploaded.length > 0,
    uploadedImageCount: countUploadedImages(uploaded),
    candidateCount: countCandidateGroups(candidates),
    candidateGroups: countCandidateGroups(candidates),
    selections,
    selectionCount: countSelections(selections),
    template: {
      id: template?.id ?? updated.templateId,
      name: template?.name ?? "（模板已删除）",
      description: template?.description ?? "",
      coverUrl: template?.coverUrl ?? null,
      candidateCount: template?.candidateCount ?? 4,
      // 2026-09-01：admin/user UI 按模式分支渲染
      outputMode: (template?.outputMode as "grid" | "separate") ?? "grid",
    },
  };
}
