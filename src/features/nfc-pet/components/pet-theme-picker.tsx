"use client";

/**
 * 页面风格选择器（2026-12-13）
 *
 * 五套模板共用一份版式，换的是 `pet-theme.ts` 里那一组颜色 token。这里只
 * 把每组模板的**真实颜色**摆成小样（纸底 / 墨色 / 强调点），点一下切换。
 *
 * 标签文案走 `NfcPet.theme.options.*`（zh / en 两边键集一致）。
 */

import { useTranslations } from "next-intl";

import { PET_THEMES, type PetThemeId } from "../lib/pet-theme";

export function PetThemePicker({
  value,
  onChange,
}: {
  value: PetThemeId;
  onChange: (theme: PetThemeId) => void;
}) {
  const t = useTranslations("NfcPet");

  return (
    <div>
      <p className="mb-1.5 text-xs text-[#8A7A6B]">{t("theme.label")}</p>
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
        {PET_THEMES.map((theme) => {
          const active = theme.id === value;
          const { tokens } = theme;
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => onChange(theme.id)}
              aria-pressed={active}
              className="rounded-xl border p-1.5 text-center transition-transform hover:-translate-y-0.5"
              style={{
                background: tokens.paper,
                borderColor: active ? tokens.accent : tokens.border,
                boxShadow: active ? `0 0 0 1.5px ${tokens.accent}` : undefined,
              }}
            >
              <span className="flex items-center justify-center gap-1">
                <span
                  className="size-3 rounded-full"
                  style={{
                    background: tokens.paper,
                    boxShadow: `inset 0 0 0 1px ${tokens.border}`,
                  }}
                />
                <span
                  className="size-3 rounded-full"
                  style={{ background: tokens.ink }}
                />
                <span
                  className="size-3 rounded-full"
                  style={{ background: tokens.accent }}
                />
              </span>
              <span
                className="mt-1 block text-[10px] font-medium leading-tight"
                style={{ color: tokens.ink }}
              >
                {t(`theme.options.${theme.id}`)}
              </span>
            </button>
          );
        })}
      </div>
      <p className="mt-1 text-[11px] text-[#A6957F]">{t("theme.hint")}</p>
    </div>
  );
}
