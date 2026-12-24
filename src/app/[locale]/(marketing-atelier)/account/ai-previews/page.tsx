/**
 * /account/ai-previews —— 「我的 AI 预览」（2026-12-09）
 *
 * ## 为什么有这一页
 *
 * 商城的定制工坊是**弹窗**，AI 预览只存在弹窗的 React state 里 —— 用户
 * 生成完（或正在生成时）不小心关掉窗口，那张图就再也找不回来了。服务端
 * 现在每次生成都写一条 `ai_preview`，这一页把它列出来。
 *
 * ## 鉴权
 *
 * 跟 `/account/orders` 一个口径：这一组是公开组（匿名访客要能逛首页），
 * 所以鉴权在这一页自己做 —— `getServerSession()` 查不到就跳登录页。
 *
 * ## 首屏 RSC，后续轮询
 *
 * 首屏直接查库（`listUserAiPreviews`）。只要列表里还有生成中的行，
 * 客户端组件会每 8 秒打一次 `/api/account/ai-previews`（那个接口内部
 * 顺手查上游，出图了补落库）。
 */

import { redirect } from "next/navigation";

import { AiPreviewGallery } from "@/features/storefront/components/ai-preview-gallery";
import { listUserAiPreviews } from "@/features/storefront/lib/ai-preview-store";
import { getStorefrontProducts } from "@/features/storefront/lib/storefront-catalog";
import { getServerSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export default async function AccountAiPreviewsPage() {
  const session = await getServerSession();
  if (!session?.user) {
    redirect("/sign-in?callbackUrl=/account/ai-previews");
  }

  const [previews, products] = await Promise.all([
    listUserAiPreviews(session.user.id, 30),
    getStorefrontProducts(),
  ]);

  return <AiPreviewGallery initialPreviews={previews} products={products} />;
}
