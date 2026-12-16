"use client";

/**
 * 「今天的心情」选择器（2026-12-13 情绪化改版）
 *
 * 只有主人看得到。选一个就写库（`mood` + `mood_day`），页面第二天自动
 * 不再显示 —— 不需要定时任务。
 */

import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";

import { useRouter } from "@/i18n/routing";

import { setPetMoodAction } from "../actions/pet-actions";
import { PET_MOOD_EMOJI, PET_MOODS, type PetMood } from "../lib/pet-moments";
import { type PetThemeId, petThemeTokens } from "../lib/pet-theme";

export function PetMoodPicker({
  profileId,
  mood,
  theme,
}: {
  profileId: string;
  mood: PetMood | null;
  theme: PetThemeId;
}) {
  const t = useTranslations("NfcPet");
  const router = useRouter();
  const tokens = petThemeTokens(theme);

  const { execute, isPending } = useAction(setPetMoodAction, {
    onSuccess: ({ data }) => {
      if (data?.ok) router.refresh();
    },
  });

  return (
    <div>
      <p className="text-[12px] font-medium" style={{ color: tokens.muted }}>
        {t("mood.title")}
      </p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {PET_MOODS.map((id) => {
          const active = id === mood;
          return (
            <button
              key={id}
              type="button"
              disabled={isPending}
              aria-pressed={active}
              onClick={() => execute({ profileId, mood: active ? null : id })}
              className="rounded-full px-3 py-1.5 text-[12px] transition-colors disabled:opacity-50"
              style={{
                background: active ? tokens.ink : tokens.tint,
                color: active ? tokens.paper : tokens.ink,
              }}
            >
              {PET_MOOD_EMOJI[id]} {t(`mood.options.${id}`)}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-[11px]" style={{ color: tokens.faint }}>
        {t("mood.hint")}
      </p>
    </div>
  );
}
