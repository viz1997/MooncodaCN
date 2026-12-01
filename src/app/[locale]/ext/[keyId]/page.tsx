/**
 * 代理商免登录生图页 —— `/[locale]/ext/[keyId]`
 *
 * 2026-12-01 新增。工作室的原话:
 * 「增加一个不需要登录的,因为链接有了 id 其实就已经是代理商 id 了」
 *
 * ## 为什么不需要登录
 *
 * 路径里的 `keyId` 就是 `external_api_key.id`（`eak_` + 16 位 hex）—— 代理商
 * 那一行的主键。服务端拿它去查那一行(未软删),然后跟 API Key 明文那把凭据
 * **共用同一份判定**(`resolveVerifyFromRow`):状态 / 月配额 / 模板白名单
 * 全部一致 ⇒ 这条链接天然带着「这个代理商能用什么模板、能用多少次」的约束。
 *
 * ## 为什么住在路由组外面
 *
 * 这是**全屏工具页**(自带一条顶栏),跟 `/image-gen` 同一个待遇。
 * ⚠️ **别**把它复制进 `(marketing-atelier)`:同一个 URL 挂两条路由,
 * Next.js 直接报路由冲突。路由组只影响 layout,不影响 URL。
 *
 * ## 鉴权口径
 *
 * 这一页**不走** `requireExternalApiKey`(那是给 API 路由用的),而是直接调
 * `verifyExternalApiKeyById` —— 因为页面本身必须**逐个代理商严格校验**:
 * dev 模式(`EXTERNAL_API_KEY_REQUIRED=0`)也不该把这一页放开。
 *
 * ⚠️ 代理商 id 是**弱凭据**(它出现在 URL 里 ⇒ 会进浏览器历史 / referrer /
 * 访问日志)。真正的强凭据仍是 API Key 明文(`mk_pub_…`)。停用那一行
 * (status = disabled)会同时作废链接和 API Key。
 */

import { AlertCircle, Sparkles } from "lucide-react";

import type { PromptVariable } from "@/db/image-gen-types";
import { ExtImageGenView } from "@/features/image-gen/components/ext-image-gen-view";
import { getEffects } from "@/features/image-gen/lib/effects-store";
import { verifyExternalApiKeyById } from "@/features/image-gen/lib/external-api-key-service";

// 读库(校验代理商 + 读模板变量)⇒ 这一页不能静态预渲染
export const dynamic = "force-dynamic";

/** 不进搜索索引 —— 链接里带凭据 */
export const metadata = {
  robots: { index: false, follow: false },
};

/** 顶部失败提示 —— 形状跟成功页的顶栏一致 */
function ExtNotice({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="min-h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950">
      <header className="h-14 shrink-0 border-b border-zinc-200/80 dark:border-zinc-800 bg-white/90 dark:bg-zinc-900/90 backdrop-blur flex items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center shadow-sm shadow-violet-500/30">
            <Sparkles className="h-4 w-4 text-white" />
          </div>
          <span className="font-semibold text-sm tracking-tight">Mooncoda</span>
        </div>
      </header>
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-6 text-center shadow-sm">
          <AlertCircle className="h-8 w-8 mx-auto text-amber-500" />
          <h1 className="mt-3 text-sm font-semibold">{title}</h1>
          <p className="mt-2 text-xs text-zinc-500 dark:text-zinc-400 leading-relaxed">
            {detail}
          </p>
        </div>
      </main>
    </div>
  );
}

/**
 * 按代理商的白名单挑出「必填变量表」
 *
 * 只留 `required: true` 的变量 —— 服务端 submit 会 400 `MISSING_PARAM`
 * 的正是它们(有 defaultValue 的也能过,客户端会预填)。
 *
 * ⚠️ **不改 `/api/image-gen/templates` 的响应体** —— 那条接口是小程序 SDK
 * 的契约,一个字都不能动 ⇒ 变量表走 RSC 当 props 传下去。
 */
async function buildVariablesByMaskId(
  allowedMasks: string[]
): Promise<Record<string, PromptVariable[]>> {
  const whitelist = allowedMasks.length > 0 ? new Set(allowedMasks) : null;
  const effects = await getEffects();

  const out: Record<string, PromptVariable[]> = {};
  for (const effect of effects) {
    // 跟 templates 路由同一口径:只认上架模板
    if (effect.status !== "active") continue;
    // 白名单非空时只留白名单内的
    if (whitelist && !whitelist.has(effect.maskId)) continue;
    const required = (effect.variables ?? []).filter((v) => v.required);
    if (required.length > 0) {
      out[effect.maskId] = required;
    }
  }
  return out;
}

export default async function ExtImageGenPage({
  params,
}: {
  params: Promise<{ locale: string; keyId: string }>;
}) {
  const { keyId } = await params;

  let verify: Awaited<ReturnType<typeof verifyExternalApiKeyById>>;
  try {
    verify = await verifyExternalApiKeyById(keyId);
  } catch {
    // 读库失败 —— 不把内部错误摆给访客
    return (
      <ExtNotice
        title="暂时无法打开这个链接"
        detail="请稍后重试,或者联系工作室重新获取链接。"
      />
    );
  }

  if (!verify.ok) {
    if (verify.reason === "quota_exceeded") {
      return (
        <ExtNotice
          title="本月配额已用尽"
          detail={verify.message || "本月调用次数已用完,下月 1 号自动重置。"}
        />
      );
    }
    if (verify.reason === "disabled") {
      return (
        <ExtNotice
          title="链接已停用"
          detail="这个链接对应的账号已被停用,请联系工作室重新开通。"
        />
      );
    }
    return (
      <ExtNotice
        title="链接无效"
        detail="这个链接不存在或者已经失效,请向工作室索取新的链接。"
      />
    );
  }

  let variablesByMaskId: Record<string, PromptVariable[]> = {};
  try {
    variablesByMaskId = await buildVariablesByMaskId(verify.allowedMasks);
  } catch {
    // 读模板失败不该让整页打不开 —— 没有变量表只是不能填模板参数
    variablesByMaskId = {};
  }

  return (
    <ExtImageGenView
      agentId={keyId}
      agentName={verify.name}
      variablesByMaskId={variablesByMaskId}
    />
  );
}
