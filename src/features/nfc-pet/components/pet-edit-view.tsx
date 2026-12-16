"use client";

/**
 * 独立编辑页的外壳（2026-12-13）
 *
 * `/pet/<code>/edit` —— **没有商城头尾**，跟宠物页同一套手账风格。
 * 保存完跳回宠物页，用户能立刻看到改完的样子。
 *
 * 外壳的颜色跟着**当前已保存的模板**走（`pet.theme`）：
 * 选模板本身在编辑器里（`PetThemePicker`），保存之后回来就是新的样子。
 */

import { useTranslations } from "next-intl";

import { Link } from "@/i18n/routing";

import { petThemeTokens } from "../lib/pet-theme";
import type { PetOwnerView } from "../lib/types";
import { PetEditor } from "./pet-manager";

const SANS = "var(--font-atelier-inter), system-ui, -apple-system, sans-serif";

export function PetEditView({ pet }: { pet: PetOwnerView }) {
  const t = useTranslations("NfcPet");
  const tokens = petThemeTokens(pet.theme);

  return (
    <main
      className="min-h-dvh sm:px-6 sm:py-10"
      style={{ background: tokens.desk, fontFamily: SANS }}
    >
      {/* 跟宠物页一样：桌面端居中一张「纸」，手机端满屏 */}
      <div
        className="mx-auto w-full max-w-md overflow-hidden px-5 py-7 sm:rounded-[26px] sm:px-7 sm:py-8"
        style={{
          background: tokens.paper,
          color: tokens.ink,
          boxShadow: `0 0 0 1px ${tokens.border}, 0 30px 70px -40px rgba(80, 58, 35, 0.55)`,
        }}
      >
        <Link
          href={`/pet/${pet.code}`}
          className="inline-flex items-center gap-1 text-xs"
          style={{ color: tokens.muted }}
        >
          ← {t("edit.back")}
        </Link>
        <h1
          className="mt-3 text-[28px] font-semibold tracking-[-0.02em]"
          style={{ color: tokens.ink }}
        >
          {t("edit.title")}
        </h1>
        <p
          className="mt-1 text-xs leading-relaxed"
          style={{ color: tokens.muted }}
        >
          {t("edit.description", { code: pet.code })}
        </p>

        <div className="mt-6">
          <PetEditor pet={pet} redirectTo={`/pet/${pet.code}`} />
        </div>
      </div>
    </main>
  );
}
