/**
 * /admin/shop-effect-records —— 商城（Mooncada / Go）生图记录
 *
 * 2026-12-02 新增。工作室要「在这个项目里查询 / 下载商城的生图记录，不用去
 * 那个项目」。这一页**只读**：记录仍然在对方的 MongoDB，本站不导入数据，
 * 查询与图片下载都是实时转给对方服务 / 代理回来。
 *
 * RBAC：由父 layout `src/app/[locale]/(admin)/admin/layout.tsx` 的
 * `checkAdmin()` 守卫，本页不重复校验。
 */

import { ShopEffectRecordsAdminView } from "@/features/shop-effect-records/admin/components/shop-effect-records-admin-view";

export default function AdminShopEffectRecordsPage() {
  return <ShopEffectRecordsAdminView />;
}
