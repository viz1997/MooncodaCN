/**
 * POST /api/image-gen/orders —— 代理商免登录页提交订单（2026-12-01）
 *
 * ## 为什么链接能下单
 *
 * `/ext/<代理商id>` 的路径里就是 `external_api_key.id`（`eak_…`）——
 * **链接本身就是身份**（跟生图 / 历史同一条口径）。所以这一条订单接口
 * 不要求浏览器 session，只认显式外部凭据。
 *
 * ## 跟登录用户的 demo 下单有什么不同
 *
 * 复用 `submit-image-gen-demo` 的**同一个订单形状**（prompt_order / SELECTED /
 * 单候选 / 宫格 selections），但不扣个人积分：
 *
 * - 外部代理商没有 credits 余额（`external_api_key` 只有调用配额）
 * - `creditsCharged` 写 **0**，`createdBy` 写 **null**
 * - 归属写 `prompt_order.external_key_id = <keyId>`
 * - 结算由工作室线下跟代理商处理（跟淘宝那条路一个语义）
 *
 * ## 宫格
 *
 * 模板 `outputMode = "grid"` + `candidateCount > 1` 时，客户端必须传
 * `selectedCell`（0..N-1）；订单按 demo 流的口径写
 * `candidates = [[compositeUrl]]` + `selections = [selectedCell]`。
 *
 * ## 鉴权
 *
 * 只认显式外部凭据（`x-api-key` / `Authorization: Bearer` 里的 `eak_…` /
 * `mk_pub_…`）。没有凭据或校验不过 ⇒ 401。
 *
 * maxDuration = 30s：DB 读 + 写，无上游。
 */

import { eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/db";
import { promptOrder, promptTemplate } from "@/db/schema";
import { generateOrderToken } from "@/features/gpt-image/lib/generation-service";
import { getClientIp } from "@/features/image-gen";
import { getCatalogDictionary } from "@/features/image-gen/lib/catalog-dictionary-store";
import { findEffect } from "@/features/image-gen/lib/effects-store";
import {
  fillDefaultsByTemplate,
  generatePreviewOrderNo,
} from "@/features/image-gen/lib/preview-helpers";
import { withApiLogging } from "@/lib/api-logger";
import {
  checkRateLimit,
  createRateLimitResponse,
  getRateLimitHeaders,
} from "@/lib/rate-limit";
import {
  requireExternalApiKey,
  resolveExternalCredentialKeyId,
} from "@/lib/require-external-api-key";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * 下单入参 —— 与 SpecSelection（SpecModal 的 onConfirm 输出）对齐。
 * productTypeCode 由服务端从模板取，客户端不传（模板是真理源）。
 */
const createOrderSchema = z.object({
  /** productEffect.id（maskId） */
  maskId: z.string().min(1),
  /** 生成结果图 URL（宫格时是拼接大图） */
  demoPreviewUrl: z.string().url(),
  /** 用户上传的参考图（原图），最多 10 张 */
  referenceImageUrls: z.array(z.string().url()).max(10).optional().default([]),
  /** 宫格模板必填：0..N-1 */
  selectedCell: z.number().int().min(0).max(8).nullable().optional(),
  productSize: z.string().min(1).max(8).nullable().optional(),
  accessoryCode: z.string().min(1).max(16).nullable().optional(),
  engravingText: z.string().trim().max(40).nullable().optional(),
  leatherColor: z.string().min(1).max(32).nullable().optional(),
  leatherExposed: z.boolean().nullable().optional(),
  pvcProtection: z.boolean().nullable().optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
  platform: z.string().min(1).max(32).nullable().optional(),
  platformOrderNo: z.string().trim().max(64).nullable().optional(),
});

async function postHandler(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(ip ?? "unknown", "ai");
  if (!rl.success) {
    return createRateLimitResponse(rl);
  }

  // 显式外部凭据优先 —— 免登录访客可能带着工作室的登录 cookie，不能让
  // session 改变订单归属。
  const { verify, errorResponse } = await requireExternalApiKey(req, ip, rl);
  if (errorResponse) return errorResponse;

  // 生产路径 verify 已严格校验；dev 模式(EXTERNAL_API_KEY_REQUIRED=0)下
  // verify 为 null，再按显式凭据解析一次 —— 归属是事实，不是放行开关。
  const keyId = verify?.ok
    ? verify.keyId
    : await resolveExternalCredentialKeyId(req);
  if (!keyId) {
    return NextResponse.json(
      { success: false, error: "需要代理商凭据", code: "AUTH_REQUIRED" },
      { status: 401, headers: getRateLimitHeaders(rl) }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "请求体不是合法 JSON", code: "INVALID_INPUT" },
      { status: 400 }
    );
  }

  const parsed = createOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: parsed.error.issues[0]?.message ?? "参数不合法",
        code: "INVALID_INPUT",
      },
      { status: 400 }
    );
  }
  const input = parsed.data;

  // ---------------------------------------------------------------- 校验 ---
  // 这一段抛的都是「客户端能改」的错误 ⇒ 400；订单还没落库。
  let order: Omit<typeof promptOrder.$inferInsert, "id">;
  try {
    const mask = await findEffect(input.maskId);
    if (!mask || mask.status !== "active") {
      throw new Error("效果不存在或已下架");
    }
    if (!mask.promptTemplateId) {
      throw new Error("模板未关联提示词模板，请联系管理员");
    }
    // 白名单：跟 submit / templates 同一口径（dev 模式 verify=null 不限制）
    if (
      verify?.ok &&
      verify.allowedMasks.length > 0 &&
      !verify.allowedMasks.includes(input.maskId)
    ) {
      throw new Error(`当前代理商无权访问该效果（${input.maskId}）`);
    }

    const template = await db.query.promptTemplate.findFirst({
      where: eq(promptTemplate.id, mask.promptTemplateId),
      columns: {
        id: true,
        name: true,
        price: true,
        candidateCount: true,
        size: true,
        allowedSizes: true,
        allowedAccessories: true,
        outputMode: true,
        isActive: true,
      },
    });
    if (!template || !template.isActive) {
      throw new Error("模板不存在或已停用");
    }

    // 规格校验 / 默认值（与 demo 下单同一个 helper —— 字典合法性、模板子集、
    // capability 门控、革色 / 平台 / 备注互斥全在里面）
    const filled = fillDefaultsByTemplate(
      {
        allowedSizes: template.allowedSizes,
        allowedAccessories: template.allowedAccessories,
      },
      {
        productTypeCode: mask.productTypeCode ?? null,
        productSize: input.productSize ?? null,
        accessoryCode: input.accessoryCode ?? null,
        engravingText: input.engravingText ?? null,
        engravingExposed: null,
        leatherColor: input.leatherColor ?? null,
        leatherExposed: input.leatherExposed ?? null,
        pvcProtection: input.pvcProtection ?? null,
        remarks: input.remarks ?? null,
        platform: input.platform ?? null,
        platformOrderNo: input.platformOrderNo ?? null,
      },
      await getCatalogDictionary()
    );

    // 宫格 selectedCell 校验（与 demo 下单同一套规则）
    const candidateCount = template.candidateCount ?? 1;
    const outputMode = (template.outputMode ?? "grid") as "grid" | "separate";
    let finalSelectedCell: number;
    if (candidateCount <= 1) {
      finalSelectedCell = 0;
    } else if (outputMode === "separate") {
      finalSelectedCell = input.selectedCell ?? 0;
    } else {
      if (input.selectedCell === null || input.selectedCell === undefined) {
        throw new Error("请先在效果图上选一个分镜");
      }
      if (input.selectedCell >= candidateCount) {
        throw new Error(
          `所选分镜索引 ${input.selectedCell} 超出范围（候选数 ${candidateCount}）`
        );
      }
      finalSelectedCell = input.selectedCell;
    }

    order = {
      orderNo: generatePreviewOrderNo(),
      // 外键指向 prompt_template.id（不是 productEffect.id）
      templateId: template.id,
      token: generateOrderToken(),
      status: "SELECTED",
      uploadCount: 1,
      imagesPerUpload: 1,
      regenerateLimit: 5,
      uploadedImages: JSON.stringify(input.referenceImageUrls),
      uploadedAt: new Date(),
      generatedAt: new Date(),
      // 单候选 + 宫格 cell 索引 —— 与 demo 流同一形状
      candidates: JSON.stringify([[input.demoPreviewUrl]]),
      selections: JSON.stringify([finalSelectedCell]),
      selectedAt: new Date(),
      selectedIndex: 0,
      // 免登录订单：没有 session 归属，归属靠 external_key_id
      createdBy: null,
      externalKeyId: keyId,
      // 老代理商表（已下线）不参与
      agentId: null,
      productTypeCode: mask.productTypeCode ?? null,
      productSize: filled.finalProductSize,
      accessoryCode: filled.finalAccessoryCode,
      engravingText: filled.finalEngravingText,
      leatherColor: filled.finalLeatherColor,
      leatherExposed: filled.finalLeatherExposed,
      pvcProtection: filled.finalPvcProtection,
      remarks: filled.finalRemarks,
      platform: filled.finalPlatform,
      platformOrderNo: filled.finalPlatformOrderNo,
      // 外部代理商没有 credits 余额 —— 不扣分，线下结算
      creditsCharged: 0,
      creditsBreakdown: null,
    };
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : "订单参数不合法",
        code: "INVALID_ORDER",
      },
      { status: 400, headers: getRateLimitHeaders(rl) }
    );
  }

  // ---------------------------------------------------------------- 落库 ---
  try {
    const [created] = await db
      .insert(promptOrder)
      .values({ id: nanoid(), ...order })
      .returning({ id: promptOrder.id, orderNo: promptOrder.orderNo });

    if (!created) throw new Error("创建订单失败");

    return NextResponse.json(
      {
        success: true,
        orderId: created.id,
        orderNo: created.orderNo,
      },
      { headers: getRateLimitHeaders(rl) }
    );
  } catch (error) {
    console.error("[image-gen orders] 创建订单失败", error);
    return NextResponse.json(
      {
        success: false,
        error: "订单创建失败，请稍后重试",
        code: "CREATE_ORDER_FAILED",
      },
      { status: 500 }
    );
  }
}

export const POST = withApiLogging(postHandler);
