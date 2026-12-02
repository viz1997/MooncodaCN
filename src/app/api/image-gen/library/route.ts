/**
 * 代理商免登录页的「资产库」—— 历史参考图 + 常用提示词（2026-12-02）
 *
 * GET  /api/image-gen/library —— 列出当前代理商保存的参考图和提示词
 * POST /api/image-gen/library —— 保存一张参考图 / 一条常用提示词
 *
 * 归属：`external_key_id`（`external_api_key.id`，`eak_…`）。同一代理商
 * 在链接 / API Key 两条路下看到的是同一份资产库。
 *
 * 鉴权：只认显式外部凭据（跟 submit / orders / jobs 同一口径），
 * 没凭据或校验不过 ⇒ 401。
 *
 * 去重：
 *   - 参考图：unique(key, url)
 *   - 提示词：unique(key, sha256(content)) —— 提示词可能很长，索引放 hash
 *
 * maxDuration = 30s：DB 读写，无上游。
 */

import { createHash } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { type NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/db";
import { externalPrompt, externalReferenceImage } from "@/db/schema";
import { getClientIp } from "@/features/image-gen";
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

const IMAGE_LIMIT = 60;
const PROMPT_LIMIT = 50;

const postSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("image"),
    url: z
      .string()
      .url()
      .refine((v) => v.startsWith("http://") || v.startsWith("https://"), {
        message: "只接受 http(s) 图片地址",
      }),
  }),
  z.object({
    kind: z.literal("prompt"),
    content: z.string().trim().min(1).max(4000),
  }),
]);

/** 统一解析外部凭据 → keyId；失败直接返回 401 Response */
async function resolveKeyId(
  req: NextRequest,
  ip: string | undefined,
  rl: Awaited<ReturnType<typeof checkRateLimit>>
): Promise<
  | { keyId: string; error?: undefined }
  | { keyId?: undefined; error: NextResponse }
> {
  const { verify, errorResponse } = await requireExternalApiKey(req, ip, rl);
  if (errorResponse) return { error: errorResponse };
  const keyId = verify?.ok
    ? verify.keyId
    : await resolveExternalCredentialKeyId(req);
  if (!keyId) {
    return {
      error: NextResponse.json(
        { success: false, error: "需要代理商凭据", code: "AUTH_REQUIRED" },
        { status: 401 }
      ),
    };
  }
  return { keyId };
}

async function getHandler(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(ip ?? "unknown", "ai");
  if (!rl.success) return createRateLimitResponse(rl);

  const auth = await resolveKeyId(req, ip, rl);
  if (auth.error) return auth.error;
  const keyId = auth.keyId;

  try {
    const [images, prompts] = await Promise.all([
      db
        .select({
          id: externalReferenceImage.id,
          url: externalReferenceImage.url,
          createdAt: externalReferenceImage.createdAt,
        })
        .from(externalReferenceImage)
        .where(eq(externalReferenceImage.externalKeyId, keyId))
        .orderBy(desc(externalReferenceImage.createdAt))
        .limit(IMAGE_LIMIT),
      db
        .select({
          id: externalPrompt.id,
          title: externalPrompt.title,
          content: externalPrompt.content,
          updatedAt: externalPrompt.updatedAt,
        })
        .from(externalPrompt)
        .where(eq(externalPrompt.externalKeyId, keyId))
        .orderBy(desc(externalPrompt.updatedAt))
        .limit(PROMPT_LIMIT),
    ]);

    return NextResponse.json(
      {
        success: true,
        images,
        prompts,
      },
      { headers: getRateLimitHeaders(rl) }
    );
  } catch (error) {
    console.error("[image-gen library] 读取失败", error);
    return NextResponse.json(
      { success: false, error: "读取资产库失败", code: "LIBRARY_READ_FAILED" },
      { status: 500 }
    );
  }
}

async function postHandler(req: NextRequest) {
  const ip = getClientIp(req.headers);
  const rl = await checkRateLimit(ip ?? "unknown", "ai");
  if (!rl.success) return createRateLimitResponse(rl);

  const auth = await resolveKeyId(req, ip, rl);
  if (auth.error) return auth.error;
  const keyId = auth.keyId;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "请求体不是合法 JSON", code: "INVALID_INPUT" },
      { status: 400 }
    );
  }
  const parsed = postSchema.safeParse(body);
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

  try {
    if (parsed.data.kind === "image") {
      await db
        .insert(externalReferenceImage)
        .values({
          id: nanoid(),
          externalKeyId: keyId,
          url: parsed.data.url,
        })
        .onConflictDoNothing({
          target: [
            externalReferenceImage.externalKeyId,
            externalReferenceImage.url,
          ],
        });
      return NextResponse.json(
        { success: true },
        { headers: getRateLimitHeaders(rl) }
      );
    }

    const content = parsed.data.content;
    const contentHash = createHash("sha256").update(content).digest("hex");
    const title =
      content.split("\n")[0]?.trim().slice(0, 40) || content.slice(0, 40);
    const now = new Date();

    await db
      .insert(externalPrompt)
      .values({
        id: nanoid(),
        externalKeyId: keyId,
        title,
        content,
        contentHash,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [externalPrompt.externalKeyId, externalPrompt.contentHash],
        set: { title, updatedAt: now },
      });

    return NextResponse.json(
      { success: true },
      { headers: getRateLimitHeaders(rl) }
    );
  } catch (error) {
    console.error("[image-gen library] 保存失败", error);
    return NextResponse.json(
      { success: false, error: "保存失败", code: "LIBRARY_WRITE_FAILED" },
      { status: 500 }
    );
  }
}

export const GET = withApiLogging(getHandler);
export const POST = withApiLogging(postHandler);
