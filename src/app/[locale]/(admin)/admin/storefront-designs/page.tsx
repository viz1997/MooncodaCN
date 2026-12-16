/**
 * /admin/storefront-designs 商城设计资料后台(2026-12-08)
 *
 * RSC:仅渲染客户端组件 <StorefrontDesignsAdminView />。
 *
 * RBAC:由父 layout `src/app/[locale]/(admin)/admin/layout.tsx` 的 `checkAdmin()`
 * 守卫;非 admin 自动 redirect 到 `/`。本页不重复校验。
 *
 * ## 这一页管什么
 *
 * 工作室报的「商城产品没有使用后台管理的对应商品」。根因:后台一直只管
 * **6 个型号**(`product` 表),商城卖的是 **12 件设计**;型号级的资料盖到设计级
 * 上会把 4 件设计变成同一张图 / 同一段文案,所以那几个字段**刻意不盖**
 * (`applyCatalogConfig()`)—— 工作室在后台改了型号的封面,商城那几件设计纹丝
 * 不动。
 *
 * 这一页补的就是那一层:**按 handle 改每一件设计自己的资料**(`storefront_design`
 * 表)。留空 = 用代码默认(`mock-catalog.ts`),跑完迁移线上行为一个字节都不变。
 *
 * 数据不在 RSC 里取:这一页要能「改完立刻看到生效值」,所以由客户端组件自己
 * 去调 admin action 拉,保存后原地刷新。
 */

import { StorefrontDesignsAdminView } from "@/features/storefront/admin/components/storefront-designs-admin-view";

export default function AdminStorefrontDesignsPage() {
  return <StorefrontDesignsAdminView />;
}
