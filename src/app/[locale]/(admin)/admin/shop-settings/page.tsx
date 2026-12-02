/**
 * /admin/shop-settings —— 商城接入设置（2026-12-02）
 *
 * 地址 + 平台管理员 token 存本站 `shop_admin_setting` 表 ⇒ 后台改完即时
 * 生效，不用重新部署。RBAC 由父 layout 的 `checkAdmin()` 守卫。
 */

import { ShopAdminSettingsView } from "@/features/shop-effect-records/admin/components/shop-admin-settings-view";

export default function AdminShopSettingsPage() {
  return <ShopAdminSettingsView />;
}
