import { after } from "next/server";
import { getTranslations } from "next-intl/server";

import { PetProfileView } from "@/features/nfc-pet/components/pet-profile-view";
import { normalizePetCode } from "@/features/nfc-pet/lib/pet-code";
import {
  getPetByCode,
  isPetOwnerForCode,
  recordPetScan,
} from "@/features/nfc-pet/lib/pet-store";
import { getCurrentUser } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

/**
 * NFC 宠物吊牌公开页（2026-12-13）
 *
 * - **免登录**：碰一碰直接看（丢了/捡到的人不一定有账号）
 * - `noindex`：私人页面，不进搜索引擎
 * - 扫码计数在 `after()` 里做，不拖慢首屏
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  const t = await getTranslations({ locale, namespace: "NfcPet" });
  let name = t("meta.title");
  try {
    const pet = await getPetByCode(code);
    if (pet?.status === "active" && pet.name) {
      name = `${pet.name} · ${t("meta.title")}`;
    }
  } catch {
    // 库还没迁移时也别让 metadata 把页面带崩
  }
  return {
    title: name,
    robots: { index: false, follow: false },
  };
}

export default async function PetPublicPage({
  params,
}: {
  params: Promise<{ locale: string; code: string }>;
}) {
  const { locale, code } = await params;
  const t = await getTranslations({ locale, namespace: "NfcPet" });
  const normalized = normalizePetCode(code);

  if (!normalized) {
    return (
      <Notice title={t("missing.title")} body={t("missing.description")} />
    );
  }

  let pet = null;
  try {
    pet = await getPetByCode(normalized);
  } catch (error) {
    console.error("[pet] 读取档案失败:", error);
    return <Notice title={t("error.title")} body={t("error.description")} />;
  }

  if (!pet) {
    return (
      <Notice title={t("missing.title")} body={t("missing.description")} />
    );
  }

  if (pet.status === "active") {
    const profileId = pet.id;
    after(() => recordPetScan(profileId).catch(() => undefined));
  }

  /*
   * 「编辑」入口（2026-12-13）
   *
   * 页面本身**不要求登录**；只有已经登录、而且确实是这只宠物的主人（或
   * 管理员）才会看到编辑按钮。未登录时 `getCurrentUser()` 拿不到会话，
   * 不会多查库。
   */
  const user = await getCurrentUser();
  const isOwner =
    user && pet.status === "active"
      ? await isPetOwnerForCode(normalized, user.id)
      : false;
  const editHref = isOwner
    ? `/${locale}/pet/${encodeURIComponent(pet.code)}/edit`
    : null;
  const adminHref =
    user?.role === "admin"
      ? `/${locale}/admin/pet-tags?code=${encodeURIComponent(pet.code)}`
      : null;

  return (
    <PetProfileView
      pet={pet}
      locale={locale}
      editHref={editHref}
      adminHref={adminHref}
      isOwner={isOwner}
    />
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="min-h-dvh bg-[#f7f3ec] px-5 py-16 text-[#3d352c]">
      <div className="mx-auto max-w-md text-center">
        <div className="mx-auto mb-5 flex size-14 items-center justify-center rounded-full bg-[#e8dfd1] text-2xl">
          🐾
        </div>
        <h1 className="font-serif text-2xl font-semibold">{title}</h1>
        <p className="mt-3 text-sm leading-relaxed text-[#7a6f62]">{body}</p>
      </div>
    </main>
  );
}
