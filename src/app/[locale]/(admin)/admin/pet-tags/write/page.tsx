import { adminListTags } from "@/features/nfc-pet/lib/pet-store";
import { PetTagWriter } from "@/features/nfc-pet/admin/components/pet-tag-writer";
import type { AdminTagRow } from "@/features/nfc-pet/lib/types";

export const dynamic = "force-dynamic";

/**
 * 写卡页（2026-12-13）—— 安卓 Chrome 的 Web NFC，零散补卡用。
 * 桌面批量写卡走后台导出的 CSV + 读卡器。
 */
export default async function PetTagWritePage() {
  let tags: AdminTagRow[] = [];
  let failed = false;
  try {
    tags = (await adminListTags()).filter(
      (tag) => tag.tagStatus !== "locked" && tag.tagStatus !== "retired"
    );
  } catch (error) {
    console.error("[admin/pet-tags/write] 读取失败:", error);
    failed = true;
  }

  if (failed) {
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

  return <PetTagWriter tags={tags} />;
}
