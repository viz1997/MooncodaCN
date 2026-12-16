import { redirect } from "@/i18n/routing";
import { SignInForm } from "@/features/auth/components/sign-in-form";
import { getServerSession } from "@/lib/auth/server";

/**
 * 登录页面
 * 路由: /sign-in
 *
 * 2026-12-11：已登录用户在这里**校验 session** 后再跳 dashboard。
 *
 * 以前这一步在中间件里做，但中间件只能看到「cookie 存不存在」，看不到
 * token 还有没有效 —— 浏览器里留一条过期 cookie 时会出现
 * `/sign-in → /dashboard → /sign-in` 的死循环（ERR_TOO_MANY_REDIRECTS）。
 * 现在登录页自己校验：有效才跳，无效就正常渲染表单，让用户重新登录覆盖旧 cookie。
 */
export default async function SignInPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ callbackUrl?: string }>;
}) {
  const { locale } = await params;
  const { callbackUrl } = await searchParams;

  const session = await getServerSession();
  if (session?.user) {
    const isSafePath =
      typeof callbackUrl === "string" &&
      callbackUrl.startsWith("/") &&
      !callbackUrl.startsWith("//") &&
      !callbackUrl.startsWith("/\\");
    const target = isSafePath ? callbackUrl : "/dashboard";
    // next-intl 的 redirect 会自己加语言前缀 —— 先把已有的 /en|/zh 去掉
    redirect({
      href: target.replace(/^\/(en|zh)(?=\/|$)/, "") || "/dashboard",
      locale,
    });
  }

  return <SignInForm />;
}
