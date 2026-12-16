import { redirect } from "@/i18n/routing";
import { SignUpForm } from "@/features/auth/components/sign-up-form";
import { getServerSession } from "@/lib/auth/server";

/**
 * 注册页面
 * 路由: /sign-up
 *
 * 2026-12-11：同登录页 —— 校验 session 后再跳 dashboard，
 * 不再依赖中间件「看到 cookie 就跳」（失效 cookie 会造成重定向死循环）。
 */
export default async function SignUpPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  const session = await getServerSession();
  if (session?.user) {
    redirect({ href: "/dashboard", locale });
  }

  return <SignUpForm />;
}
