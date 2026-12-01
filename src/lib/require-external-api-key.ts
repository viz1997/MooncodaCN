/**
 * 外部 API Key 鉴权统一 helper
 *
 * 2026-10-13：从 /api/public/generate 抽出,让 /api/public/prompt-templates
 * (及未来同类 public 路由) 复用同一套鉴权 + 拒绝语义 + 限流 headers + 埋点。
 *
 * 2026-10-14：扩展已登录 demo 流放行 —— `/image-gen` 页面强制 BA 登录,
 * 但页面 fetch 的还是同一组 /api/image-gen/* 路由,如果不放行,已登录用户
 * 调这些路由会被 401(因为他们没 x-api-key)。三档鉴权优先级:
 *
 *   1) dev 模式(EXTERNAL_API_KEY_REQUIRED=false) → verify=null,跳过
 *   2) BA session 命中(headers 里带登录 cookie) → verify=null,跳过
 *      - 仅适用 demo 流;合作伙伴路径走 x-api-key 仍是必填
 *   3) 否则校验 x-api-key / Authorization: Bearer
 *      - 校验失败 → 返 errorResponse + 埋点
 *      - 校验成功 → 返 verify(调用方按需用 allowedMasks / 配额)
 *
 * 调用方语义保持向后兼容:verify=null 仍意味着「不需要走 key 白名单 / 配额
 * 逻辑」,无论是 dev 跳过还是 BA session 跳过。submit / templates 等路由无
 * 需感知是哪种 null。
 *
 * 外部 Key 通道内部优先级: x-api-key > Authorization: Bearer <key>
 * (同源策略避免 mp 错把 BA session token 当外部 key 透传,需要走 Authorization
 * 通道时主动 unset Bearer)
 *
 * ## 2026-12-01：代理商 id 也算一把凭据 + 「显式凭据优先于 session」
 *
 * 免登录生图页 `/ext/<代理商id>` 用的就是 `external_api_key.id`（`eak_…`）。
 * 于是外部凭据有两种：`mk_pub_…`（API Key 明文，强凭据）+ `eak_…`
 * （代理商 id，弱凭据 —— 它出现在 URL 里）。两条路径**共用同一份判定**
 * （service 的 resolveVerifyFromRow）⇒ 白名单 / 月配额 / 调用计数完全一致。
 *
 * **顺序改了**：原来是「session 优先 → 再看 x-api-key」，现在是
 * **「带得-recognized 外部凭据 ⇒ 先校验它」**，校验不过就直接拒；
 * 只有**根本没带外部凭据**（或带的前缀不认得）才轮到 BA session 那条。
 *
 * 为什么这么改：免登录页的访客可能恰好带着工作室的登录 cookie（同一个浏览器
 * 登过后台）。如果 session 优先，他会绕过代理商的**模板白名单 + 月配额** ——
 * 白名单和配额都能被绕开，等于配额形同虚设。
 *
 * 零回归：
 * - `/image-gen` demo 页**不带头** ⇒ 仍走 session 分支；
 * - 小程序只带 `mk_pub_…` key 或 `Authorization: Bearer <token>`；
 *   后者不是外部凭据（不认得前缀）⇒ 仍走原来的 session → key 判定顺序，
 *   行为不变；
 * - 真正带 `mk_pub_…` / `eak_…` 的调用 ⇒ 现在按代理商计费（本来就是它想要的）。
 */

import { headers } from "next/headers";
import { type NextRequest, NextResponse } from "next/server";
import { logImageGen } from "@/features/image-gen";
import {
  classifyExternalCredential,
  type ExternalCredentialKind,
  isExternalApiKeyRequired,
  type VerifyRejectReason,
  verifyExternalApiKey,
  verifyExternalApiKeyById,
} from "@/features/image-gen/lib/external-api-key-service";
import { auth } from "@/lib/auth";
import { getRateLimitHeaders, type RateLimitResult } from "@/lib/rate-limit";

/** verify 完整 ok 结果的 type alias(便于多处复用) */
type KeyVerifyResult = Awaited<ReturnType<typeof verifyExternalApiKey>>;

/** verify reject reason → HTTP status code */
const API_KEY_REJECT_STATUS: Record<VerifyRejectReason, number> = {
  missing: 401,
  malformed: 401,
  not_found: 401,
  disabled: 403,
  quota_exceeded: 429,
};

/** 从请求头提取 raw API key。trim 后空串视作未传。 */
function extractApiKeyFromHeaders(req: NextRequest): string | null {
  const xApiKey = req.headers.get("x-api-key");
  if (xApiKey) {
    const trimmed = xApiKey.trim();
    if (trimmed) return trimmed;
  }
  const auth = req.headers.get("authorization");
  if (auth) {
    const match = /^Bearer\s+(.+)$/i.exec(auth);
    if (match?.[1]) {
      const trimmed = match[1].trim();
      if (trimmed) return trimmed;
    }
  }
  return null;
}

/**
 * 按凭据类型分流校验 —— 两种凭据共用 service 层那份判定口径
 *
 * - "key"      → API Key 明文（mk_pub_…）→ 按 hash 查表
 * - "agent_id" → 代理商 id（eak_…）→ 按主键查行
 */
async function verifyExternalCredential(
  raw: string,
  kind: "key" | "agent_id"
): Promise<KeyVerifyResult> {
  return kind === "key"
    ? verifyExternalApiKey(raw)
    : verifyExternalApiKeyById(raw);
}

/** 校验失败 ⇒ 埋点 + 构造统一的错误响应（码 / status / 限流头） */
function rejectCredential(
  failure: { ok: false; reason: VerifyRejectReason; message: string },
  ip: string | undefined,
  rl: RateLimitResult,
  credentialKind: ExternalCredentialKind | null
): {
  verify: null;
  errorResponse: NextResponse;
  credentialKind: ExternalCredentialKind | null;
  sessionUserId: null;
} {
  logImageGen({
    event: "submit",
    outcome: "failed",
    source: "public",
    model: "unknown",
    errorCode: `API_KEY_${failure.reason.toUpperCase()}`,
    errorMessage: failure.message,
    ip,
  });
  return {
    verify: null,
    errorResponse: NextResponse.json(
      {
        success: false,
        error: failure.message,
        code: `API_KEY_${failure.reason.toUpperCase()}`,
      },
      {
        status: API_KEY_REJECT_STATUS[failure.reason]!,
        headers: getRateLimitHeaders(rl),
      }
    ),
    credentialKind,
    sessionUserId: null,
  };
}

/**
 * 统一 API Key 校验(供 /api/public/** 路由调用)
 *
 * @param req       NextRequest
 * @param ip        客户端 IP(用于埋点 + 限流)
 * @param rl        限流结果(用于响应 headers)
 * @returns         verify + 失败时 errorResponse + credentialKind + sessionUserId
 *
 * 用法:
 *   const { verify, errorResponse } = await requireExternalApiKey(req, ip, rl);
 *   if (errorResponse) return errorResponse;
 *   // verify?.ok ? key 已校验:走白名单逻辑
 *
 * `credentialKind` 是 2026-12-01 加的：告诉调用方「本次请求带的**显式**外部
 * 凭据是哪种」。调用方（如 submit / poll）据此决定**要不要认这个浏览器的
 * 登录 cookie** ——
 *   - 显式带了 `mk_pub_…` / `eak_…` ⇒ 请求人是「以某个代理商身份」来的，
 *     浏览器碰巧登着后台账号不该改变这个身份（否则白名单 + 配额被绕过，
 *     job 归属也会串）。
 *   - 没带（null）⇒ 才是「登录用户 / 普通访客」那一路。
 *
 * `sessionUserId` 是同一次查出来的登录身份（没登录 = null）。**调用方不要
 * 再自己查一遍 session** —— 一次请求一次查库，别把 BA session 查询做两遍。
 *
 * ⚠️ 向后兼容：所有既有调用方只解构 `{ verify, errorResponse }` ⇒ 多两个字段
 * 不影响它们。
 */
export async function requireExternalApiKey(
  req: NextRequest,
  ip: string | undefined,
  rl: RateLimitResult
): Promise<{
  verify: KeyVerifyResult | null;
  errorResponse?: NextResponse;
  credentialKind: ExternalCredentialKind | null;
  sessionUserId: string | null;
}> {
  const rawKey = extractApiKeyFromHeaders(req);

  // 2026-12-01：显式外部凭据**优先于** BA session。
  //
  // 带得-recognized 的凭据（mk_pub_… / eak_…）⇒ 先校验它，校验不过直接拒。
  // 不能因为访客恰好带着登录 cookie 就放过 —— 那会绕过代理商的
  // **模板白名单 + 月配额**（配额形同虚设）。
  //
  // 这一支**不查 session**：凭据说了算，浏览器登着谁与本次请求无关。
  const credentialKind = classifyExternalCredential(rawKey);
  if (credentialKind && rawKey) {
    if (!isExternalApiKeyRequired()) {
      return { verify: null, credentialKind, sessionUserId: null };
    }
    const verify = await verifyExternalCredential(rawKey, credentialKind);
    if (!verify.ok) {
      return rejectCredential(verify, ip, rl, credentialKind);
    }
    return { verify, credentialKind, sessionUserId: null };
  }

  // 2026-10-14:已登录 demo 流放行 —— /image-gen 页面强制登录,fetch 同一组
  // 公共路由必须能跑通。BA session.user.id 存在则视为「已登录 demo 用户」,
  // 跳过 x-api-key 校验。BA session 缺失/过期/未登录,落到 x-api-key 校验
  // 路径(合作伙伴 / 小程序)。getSession 是 BA 标准用法,失败抛错也吞掉
  // —— 主流程继续走 key 校验,不让 session 抖动阻塞。
  //
  // ⚠️ 只有**没带外部凭据**才轮到这里。带了不认得的前缀（比如小程序透传的
  // `Authorization: Bearer <token>`）也走这条路 —— 它不是外部凭据，
  // 判定顺序跟改动前完全一致（session → 键校验）。
  let sessionUserId: string | null = null;
  try {
    const session = await auth.api.getSession({ headers: await headers() });
    if (session?.user?.id) sessionUserId = session.user.id;
  } catch {
    // session 取失败不阻塞,继续走 x-api-key 校验
  }

  if (!isExternalApiKeyRequired()) {
    return { verify: null, credentialKind: null, sessionUserId };
  }

  // 已登录 ⇒ 放行（verify=null = 不查白名单 / 不计外部 key 配额）
  if (sessionUserId) {
    return { verify: null, credentialKind: null, sessionUserId };
  }

  // 到这里 rawKey 可能是 null(没带)或前缀不认得 ⇒ missing / malformed
  const verify = await verifyExternalApiKey(rawKey);
  if (!verify.ok) {
    return rejectCredential(verify, ip, rl, null);
  }
  return { verify, credentialKind: null, sessionUserId: null };
}

/**
 * 只解析「显式外部凭据对应的 keyId」—— 给**归属 / 历史查询**用。
 *
 * 跟 `requireExternalApiKey` 的区别:
 *
 *   1. **不管 `EXTERNAL_API_KEY_REQUIRED`** —— 那个开关管的是「放不放行」,
 *      而 `external_key_id` 记的是「这一单是谁提交的」这个**事实**。
 *      dev 模式(`EXTERNAL_API_KEY_REQUIRED=0`)下 submit 的准入被放开,
 *      但归属不能因此丢掉 —— 否则本地用免登录页生成的任务永远进不了历史。
 *   2. **只认 `mk_pub_…` / `eak_…`** —— 没有 / 前缀不认得 ⇒ `null`。
 *   3. **校验不过 ⇒ `null`** —— 调用方自己决定怎么拒(历史接口回 401)。
 *
 * 生产路径上 `requireExternalApiKey` 已经严格校验过,调用方应当**先用它**的
 * 结果(`verify.keyId`),只在 `verify` 为 null 时把本函数当兜底 ——
 * 这样正常请求不会多查一次库。
 */
export async function resolveExternalCredentialKeyId(
  req: NextRequest
): Promise<string | null> {
  const rawKey = extractApiKeyFromHeaders(req);
  const kind = classifyExternalCredential(rawKey);
  if (!kind || !rawKey) return null;
  const verify = await verifyExternalCredential(rawKey, kind);
  return verify.ok ? verify.keyId : null;
}
