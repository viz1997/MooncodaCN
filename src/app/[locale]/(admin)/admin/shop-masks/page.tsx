/**
 * /admin/shop-masks —— 商城风格模板管理（Go 后端 `masks`，2026-12-02）
 *
 * RSC 只渲染客户端视图；RBAC 由父 layout 的 `checkAdmin()` 守卫。
 */

import { ShopMasksAdminView } from "@/features/shop-masks/admin/components/shop-masks-admin-view";

export default function AdminShopMasksPage() {
  return <ShopMasksAdminView />;
}
