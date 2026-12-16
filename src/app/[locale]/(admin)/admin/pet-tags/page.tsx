import { NFC_TAG_BASE_URL } from "@/config/nfc-tag";
import { PetTagsAdminView } from "@/features/nfc-pet/admin/components/pet-tags-admin-view";
import type { AdminTagRow } from "@/features/nfc-pet/lib/types";
import { adminListTags } from "@/features/nfc-pet/lib/pet-store";

export const dynamic = "force-dynamic";

/**
 * `/admin/pet-tags` —— NFC 吊牌制卡台（2026-12-13）
 *
 * RBAC 由父 layout 的 `checkAdmin()` 守，页面不重复检查。
 */
export default async function AdminPetTagsPage({
  searchParams,
}: {
  searchParams: Promise<{ code?: string }>;
}) {
  const { code } = await searchParams;
  let rows: AdminTagRow[] = [];
  let migrationMissing = false;
  try {
    rows = await adminListTags();
  } catch (error) {
    console.error("[admin/pet-tags] 读取失败:", error);
    migrationMissing = true;
  }

  if (migrationMissing) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
        数据库还没升级（缺 NFC 吊牌的表）。请先跑
        <code className="mx-1 rounded bg-white px-1 py-0.5">
          pnpm migrate:apply-nfc-pet
        </code>
        ，再刷新这一页。
      </div>
    );
  }

  return (
    <PetTagsAdminView
      rows={rows}
      baseUrl={NFC_TAG_BASE_URL}
      initialQuery={code ?? ""}
    />
  );
}
