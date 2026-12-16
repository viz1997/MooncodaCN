import { getTranslations } from "next-intl/server";
import { PetClaimForm } from "@/features/nfc-pet/components/pet-claim-form";
import { getClaimableProfile } from "@/features/nfc-pet/lib/pet-store";
import { redirect } from "@/i18n/routing";
import { getServerSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

/**
 * 认领页（2026-12-13）
 *
 * 工作室把这条链接发给客户（或淘宝单的买家）。**必须登录** —— 认领 =
 * 把档案挂到账号上；未登录先送登录页，登录完回到这里。
 */
export default async function PetClaimPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  const t = await getTranslations({ locale, namespace: "NfcPet" });

  const session = await getServerSession();
  if (!session?.user) {
    redirect({
      href: `/sign-in?callbackUrl=/pet/claim/${encodeURIComponent(token)}`,
      locale,
    });
  }

  let claim = null;
  try {
    claim = await getClaimableProfile(token);
  } catch (error) {
    console.error("[pet/claim] 读取失败:", error);
  }

  if (!claim) {
    return <Notice title={t("claim.invalid")} body={t("claim.invalidHint")} />;
  }
  if (claim.used) {
    return <Notice title={t("claim.used")} body={t("claim.usedHint")} />;
  }
  if (claim.expired) {
    return <Notice title={t("claim.expired")} body={t("claim.expiredHint")} />;
  }

  return (
    <main className="min-h-dvh bg-[#f7f3ec] px-5 py-10 text-[#3d352c]">
      <div className="mx-auto max-w-md">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-[#e8dfd1] text-2xl">
            🐾
          </div>
          <h1 className="font-serif text-2xl font-semibold">
            {t("claim.title")}
          </h1>
          <p className="mt-2 text-sm text-[#7a6f62]">
            {t("claim.description")}
          </p>
        </div>
        <PetClaimForm token={token} initialName={claim.name} />
      </div>
    </main>
  );
}

function Notice({ title, body }: { title: string; body: string }) {
  return (
    <main className="min-h-dvh bg-[#f7f3ec] px-5 py-16 text-[#3d352c]">
      <div className="mx-auto max-w-md text-center">
        <h1 className="font-serif text-2xl font-semibold">{title}</h1>
        <p className="mt-3 text-sm leading-relaxed text-[#7a6f62]">{body}</p>
      </div>
    </main>
  );
}
