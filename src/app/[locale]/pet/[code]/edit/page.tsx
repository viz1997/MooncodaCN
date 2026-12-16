import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { PetEditView } from "@/features/nfc-pet/components/pet-edit-view";
import { normalizePetCode } from "@/features/nfc-pet/lib/pet-code";
import { getPetForOwnerByCode } from "@/features/nfc-pet/lib/pet-store";
import { getServerSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

/**
 * 独立编辑页 `/pet/<code>/edit`（2026-12-13）
 *
 * - **没有商城头尾**（放在路由组外面），跟宠物页同一套奶油手账风格
 * - 必须登录 + 必须是自己的宠物；保存完跳回宠物页
 */
export default async function PetEditPage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  const t = await getTranslations({ locale, namespace: "NfcPet" });
  const normalized = normalizePetCode(code);

  const session = await getServerSession();
  if (!session?.user) {
    redirect(
      `/${locale}/sign-in?callbackUrl=/pet/${encodeURIComponent(code)}/edit`
    );
  }

  let pet = null;
  try {
    pet = await getPetForOwnerByCode(session.user.id, normalized);
  } catch (error) {
    console.error("[pet/edit] 读取失败:", error);
  }

  if (!pet) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-[#FBF5EA] px-6 py-16">
        <div className="max-w-sm text-center">
          <div className="mx-auto mb-5 flex size-16 items-center justify-center rounded-3xl bg-[#F3E9D8] text-3xl">
            🐾
          </div>
          <h1 className="text-xl font-semibold text-[#3B2F26]">
            {t("edit.notOwner")}
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[#8A7A6B]">
            {t("edit.notOwnerHint")}
          </p>
          <a
            href={`/${locale}/pet/${encodeURIComponent(code)}`}
            className="mt-5 inline-block rounded-2xl bg-[#3B2F26] px-4 py-2.5 text-sm font-medium text-[#FFF8EC]"
          >
            {t("edit.back")}
          </a>
        </div>
      </main>
    );
  }

  return <PetEditView pet={pet} />;
}
