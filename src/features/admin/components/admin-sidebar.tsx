"use client";

/**
 * Admin 侧边栏组件
 *
 * 功能:
 * - Admin 专用导航菜单 (从配置读取)
 * - 用户信息弹出菜单
 * - 主题切换
 * - 返回用户端入口
 * - 登出功能
 *
 * 样式:
 * - 使用深色背景以区别于普通 Dashboard
 *
 * 2026-08-20：shadcn → antd 迁移（Phase 3.1）
 * - shadcn Avatar 切到 antd Avatar（src + size + className + children）
 * - shadcn Popover 切到 antd Popover（controlled + content）
 * - shadcn Separator 切到 antd Divider
 */

import { Avatar, Divider, Popover } from "antd";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  LogOut,
  Monitor,
  Moon,
  Sun,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { adminConfig, siteConfig } from "@/config";
import { Link, usePathname, useRouter } from "@/i18n/routing";
import { signOut, useSession } from "@/lib/auth/client";
import { cn } from "@/lib/utils";

type Theme = "light" | "dark" | "system";

export function AdminSidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const t = useTranslations("AdminSidebar");

  const getNavTitle = (title: string): string => {
    const titleMap: Record<string, string> = {
      管理中心: t("nav.controlPanel"),
      控制面板: t("nav.dashboard"),
      用户管理: t("nav.userManagement"),
      工单管理: t("nav.ticketManagement"),
      商品管理: t("nav.productManagement"),
      商品: t("nav.products"),
      // 2026-12-08：商城「设计级」资料（按 handle 改 12 件设计自己的标题/图/封面）
      商城设计: t("nav.storefrontDesigns"),
      效果模板: t("nav.productEffects"),
      案例展示: t("nav.showcases"),
      生图模型: t("nav.imageModels"),
      代理商管理: t("nav.externalApiKeys"),
      // 2026-12-02：商城后端（Mooncada / Go）的生图记录（只查 / 只下，不导入）
      生图记录: t("nav.shopEffectRecords"),
      产品线: t("nav.productLines"),
      "3D 引擎": t("nav.providers3d"),
      系统日志: t("nav.systemLogs"),
      "GPT-Image": t("nav.gptImage"),
      提示词模板: t("nav.gptImage"),
      // 2026-12-02：商城后端(Go)的风格模板（masks）
      商城风格模板: t("nav.shopMasks"),
      模板管理: t("nav.gptImageTemplates"),
      订单管理: t("nav.gptImageOrders"),
      打印订单: t("nav.printOrders"),
      // 2026-11-18:商城订单(storefront_order 表)—— 淘宝那一路要手工标已收款
      商城订单: t("nav.storeOrders"),
      打印定价: t("nav.printPricing"),
      文件管理: t("nav.files"),
      优惠码: t("nav.coupons"),
      // 2026-12-13：NFC 宠物吊牌制卡台
      "NFC 吊牌": t("nav.petTags"),
      设置: t("nav.settings"),
      站点设置: t("nav.siteSettings"),
      支付设置: t("nav.paymentSettings"),
      // 2026-11-18:淘宝链接 —— 结算页那条「淘宝下单」跳到哪儿,在这一页配
      淘宝链接: t("nav.taobaoLinks"),
      // 2026-12-02：商城后端（Mooncada / Go）的接入地址 + 管理员 token
      商城接入: t("nav.shopSettings"),
      发货管理: t("nav.shipments"),
      退款管理: t("nav.refunds"),
    };
    return titleMap[title] || title;
  };

  // 获取当前用户会话
  const { data: session } = useSession();
  const user = session?.user;

  // 主题状态 (简化版，实际应使用 next-themes)
  const [theme, setTheme] = useState<Theme>("system");

  // Popover 开关状态
  const [open, setOpen] = useState(false);

  // 子菜单展开 / 收起（默认展开；点右侧箭头收起）
  const [collapsedItems, setCollapsedItems] = useState<Record<string, boolean>>(
    {}
  );
  const toggleItem = (href: string) => {
    setCollapsedItems((prev) => ({ ...prev, [href]: !prev[href] }));
  };

  /**
   * 获取用户名首字母作为头像回退
   */
  const getInitials = (name: string) =>
    name
      .split(" ")
      .map((n) => n[0])
      .join("")
      .toUpperCase()
      .slice(0, 2);

  /**
   * 处理登出
   */
  const handleSignOut = async () => {
    setOpen(false);
    await signOut({
      fetchOptions: {
        onSuccess: () => {
          router.push("/");
        },
      },
    });
  };

  return (
    <aside className="fixed left-0 top-0 z-40 flex h-screen w-64 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
      {/* Logo - Admin 标识 */}
      <div className="flex h-14 items-center border-b border-sidebar-border px-4">
        <Link
          href="/admin"
          className="flex items-center gap-2 text-lg font-bold tracking-tight"
        >
          {/* biome-ignore lint/a11y/noSvgWithoutTitle: decorative logo */}
          <svg
            className="h-6 w-6 shrink-0 text-blue-400"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="5" y="2" width="14" height="17" rx="2" opacity="0.35" />
            <rect x="3" y="5" width="14" height="17" rx="2" />
            <path d="M7 18l3-8 3 8" />
            <path d="M8 16h4" />
          </svg>
          <span className="rounded bg-red-600 px-2 py-0.5 text-xs font-medium text-white">
            {t("badge")}
          </span>
          {siteConfig.name}
        </Link>
      </div>

      {/* 导航菜单 */}
      <nav className="flex-1 space-y-6 overflow-y-auto p-4">
        {adminConfig.sidebarNav.map((group) => (
          <div key={group.title}>
            <p className="mb-2 px-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
              {getNavTitle(group.title)}
            </p>
            <div className="space-y-1">
              {group.items.map((item) => {
                const isActive = pathname === item.href;
                const isChildActive =
                  item.children?.some(
                    (c) =>
                      pathname === c.href || pathname.startsWith(`${c.href}/`)
                  ) ?? false;
                const Icon = item.icon;
                const collapsed = collapsedItems[item.href] ?? false;
                const hasChildren = Boolean(item.children?.length);
                return (
                  <div key={item.href}>
                    <div className="flex items-center gap-1">
                      <Link
                        href={item.href}
                        className={cn(
                          "flex flex-1 items-center gap-3 rounded-md px-2 py-2 text-sm font-medium transition-colors",
                          isActive || isChildActive
                            ? "bg-sidebar-accent text-sidebar-accent-foreground"
                            : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                        )}
                      >
                        {Icon && <Icon className="h-4 w-4" />}
                        {getNavTitle(item.title)}
                      </Link>
                      {hasChildren ? (
                        <button
                          type="button"
                          onClick={() => toggleItem(item.href)}
                          aria-label={collapsed ? "展开子菜单" : "收起子菜单"}
                          aria-expanded={!collapsed}
                          className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                        >
                          {collapsed ? (
                            <ChevronRight className="h-4 w-4" />
                          ) : (
                            <ChevronDown className="h-4 w-4" />
                          )}
                        </button>
                      ) : null}
                    </div>
                    {hasChildren && !collapsed ? (
                      <div className="ml-4 mt-1 space-y-1 border-l border-sidebar-border pl-2">
                        {item.children?.map((child) => {
                          const childActive =
                            pathname === child.href ||
                            pathname.startsWith(`${child.href}/`);
                          const ChildIcon = child.icon;
                          return (
                            <Link
                              key={child.href}
                              href={child.href}
                              className={cn(
                                "flex items-center gap-2 rounded-md px-2 py-1.5 text-xs font-medium transition-colors",
                                childActive
                                  ? "bg-sidebar-accent text-sidebar-accent-foreground"
                                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                              )}
                            >
                              {ChildIcon && (
                                <ChildIcon className="h-3.5 w-3.5" />
                              )}
                              {getNavTitle(child.title)}
                            </Link>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))}

        {/* 返回用户端链接 */}
        <div className="pt-4 border-t border-sidebar-border">
          <Link
            href="/dashboard"
            className="flex items-center gap-3 rounded-md px-2 py-2 text-sm font-medium text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors"
          >
            <ArrowLeft className="h-4 w-4" />
            {t("returnToUser")}
          </Link>
        </div>
      </nav>

      {/* 用户信息区域 */}
      <div className="border-t border-sidebar-border p-4">
        {user ? (
          <Popover
            open={open}
            onOpenChange={setOpen}
            trigger="click"
            placement="topLeft"
            content={
              <div className="w-64">
                {/* 用户信息头部 */}
                <div className="flex items-center gap-3 p-4">
                  <Avatar
                    src={user.image || undefined}
                    alt={user.name}
                    size={40}
                    className="!bg-red-600 !text-white"
                  >
                    {getInitials(user.name)}
                  </Avatar>
                  <div className="flex-1 truncate">
                    <p className="font-medium">{user.name}</p>
                    <p className="truncate text-sm text-muted-foreground">
                      {user.email}
                    </p>
                  </div>
                </div>

                <Divider className="!my-0" />

                {/* 主题切换 */}
                <div className="flex items-center justify-center gap-1 p-3">
                  <button
                    type="button"
                    onClick={() => setTheme("light")}
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
                      theme === "light"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                    title={t("lightMode")}
                  >
                    <Sun className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme("dark")}
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
                      theme === "dark"
                        ? "bg-muted text-foreground"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                    title={t("darkMode")}
                  >
                    <Moon className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setTheme("system")}
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-md transition-colors",
                      theme === "system"
                        ? "bg-red-100 text-red-600 dark:bg-red-900 dark:text-red-300"
                        : "text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                    title={t("followSystem")}
                  >
                    <Monitor className="h-4 w-4" />
                  </button>
                </div>

                <Divider className="!my-0" />

                {/* 菜单项 */}
                <div className="p-2">
                  <button
                    type="button"
                    onClick={handleSignOut}
                    className="flex w-full items-center gap-3 rounded-md px-3 py-2 text-sm hover:bg-muted transition-colors"
                  >
                    <LogOut className="h-4 w-4" />
                    {t("signOut")}
                  </button>
                </div>
              </div>
            }
          >
            <button
              type="button"
              className="flex w-full items-center gap-3 rounded-md px-2 py-2 hover:bg-sidebar-accent transition-colors"
            >
              <Avatar
                src={user.image || undefined}
                alt={user.name}
                size={32}
                className="!bg-red-600 !text-white !text-xs"
              >
                {getInitials(user.name)}
              </Avatar>
              <div className="flex-1 truncate text-left">
                <div className="flex items-center gap-2">
                  <p className="text-sm font-medium text-sidebar-foreground">
                    {user.name}
                  </p>
                  <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">
                    {t("roleBadge")}
                  </span>
                </div>
                <p className="truncate text-xs text-muted-foreground">
                  {user.email}
                </p>
              </div>
              <ChevronsUpDown className="h-4 w-4 text-muted-foreground" />
            </button>
          </Popover>
        ) : (
          // 加载状态
          <div className="flex items-center gap-3 rounded-md px-2 py-2">
            <div className="h-8 w-8 animate-pulse rounded-full bg-sidebar-accent" />
            <div className="flex-1 space-y-1">
              <div className="h-4 w-20 animate-pulse rounded bg-sidebar-accent" />
              <div className="h-3 w-32 animate-pulse rounded bg-sidebar-accent" />
            </div>
          </div>
        )}
      </div>
    </aside>
  );
}
