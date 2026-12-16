import { getTranslations } from "next-intl/server";
import { redirect } from "next/navigation";

import { PetManager } from "@/features/nfc-pet/components/pet-manager";
import { listPetsForOwner } from "@/features/nfc-pet/lib/pet-store";
import {
  AtelierPageHeader,
  AtelierPageShell,
} from "@/features/shared/components/atelier-page";
import { getServerSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

/**
 * `/account/pets` —— 「我的宠物」（2026-12-13）
 *
 * 只是**列表入口**：每只宠物的编辑在独立页 `/pet/<code>/edit`（没有商城头尾）。
 * `(marketing-atelier)` 是公开组，鉴权在这里自己做。
 */
export default async function AccountPetsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const session = await getServerSession();
  if (!session?.user) {
    redirect("/sign-in?callbackUrl=/account/pets");
  }

  const [pets, t] = await Promise.all([
    listPetsForOwner(session.user.id),
    getTranslations({ locale, namespace: "NfcPet" }),
  ]);

  return (
    <AtelierPageShell>
      <AtelierPageHeader
        title={t("account.title")}
        description={t("account.description")}
      />
      <PetManager pets={pets} />
    </AtelierPageShell>
  );
}
