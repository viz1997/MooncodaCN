import { eq } from "drizzle-orm";
import { redirect } from "next/navigation";
import { AntdLayoutShell } from "@/components/antd-layout-shell";
import { db } from "@/db";
import { user } from "@/db/schema";
import {
  DashboardMainWrapper,
  DashboardSidebar,
} from "@/features/dashboard/components";
import { SidebarProvider } from "@/features/dashboard/context";
import { getServerSession } from "@/lib/auth/server";

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // 服务端会话校验（防御纵深）
  // middleware 仅做 cookie 存在性检查（可被伪造），此处用 Better Auth 做
  // 真正的 DB 会话校验，确保所有 /dashboard 子页面都受到强制保护。
  const session = await getServerSession();
  if (!session?.user) {
    redirect("/sign-in");
  }

  /**
   * 2026-12-08：**商城用户不能进控制台**。
   *
   * 新注册用户默认 `audience = "storefront"`（商城用户），控制台权限由后台
   * 「用户管理 → 控制台」手动开通（改成 `console`）。管理员不受限制。
   *
   * ⚠️ 查询放在 try/catch 里，`redirect()` 放在外面 —— Next 的 `redirect()`
   * 是抛一个特殊错误，被 catch 吞掉就跳不走了。
   * 迁移还没跑（缺 `audience` 列）时查询会报错 ⇒ 记一条日志、维持旧行为，
   * 不让整个控制台 500。
   */
  let role: string | null = null;
  let audience: string | null = null;
  try {
    const [row] = await db
      .select({ role: user.role, audience: user.audience })
      .from(user)
      .where(eq(user.id, session.user.id))
      .limit(1);
    role = row?.role ?? null;
    audience = row?.audience ?? null;
  } catch (error) {
    console.error(
      "[dashboard] 读取用户类型失败（迁移未跑？）—— 暂不拦截:",
      error
    );
  }

  if (role !== "admin" && audience !== null && audience !== "console") {
    // 商城用户：回商城首页（不是弹错，是不给进控制台）
    redirect("/");
  }

  return (
    <AntdLayoutShell>
      <SidebarProvider>
        <div className="min-h-screen bg-muted/40">
          <DashboardSidebar />
          <DashboardMainWrapper>{children}</DashboardMainWrapper>
        </div>
      </SidebarProvider>
    </AntdLayoutShell>
  );
}
