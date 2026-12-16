"use client";

/**
 * 「悄悄话」墙（2026-12-13 情绪化改版，Apple 式排版）
 *
 * 主人写给宠物的一句话，低门槛的表达出口。默认只有主人自己看得到。
 * 写 / 删之后 `router.refresh()` 拿服务端最新的一份。
 */

import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";

import { useRouter } from "@/i18n/routing";

import {
  addPetWhisperAction,
  deletePetWhisperAction,
} from "../actions/pet-actions";
import { type PetThemeId, petThemeTokens } from "../lib/pet-theme";
import type { PetErrorCode, PetWhisperView } from "../lib/types";

/** ISO 时间 → `2026.12.13`（只切字符串，服务端 / 客户端算出来一样） */
function shortDate(iso: string): string {
  return iso.slice(0, 10).replaceAll("-", ".");
}

export function PetWhisperWall({
  profileId,
  name,
  whispers,
  theme,
}: {
  profileId: string;
  name: string;
  whispers: PetWhisperView[];
  theme: PetThemeId;
}) {
  const t = useTranslations("NfcPet");
  const router = useRouter();
  const tokens = petThemeTokens(theme);
  const [content, setContent] = useState("");
  const [error, setError] = useState<string | null>(null);

  const { execute: add, isPending: saving } = useAction(addPetWhisperAction, {
    onSuccess: ({ data }) => {
      if (!data || data.ok === false) {
        setError(t(`errors.${(data?.code ?? "SAVE_FAILED") as PetErrorCode}`));
        return;
      }
      setContent("");
      setError(null);
      router.refresh();
    },
    onError: () => setError(t("errors.SAVE_FAILED")),
  });

  const { execute: remove } = useAction(deletePetWhisperAction, {
    onSuccess: () => router.refresh(),
    onError: () => setError(t("errors.SAVE_FAILED")),
  });

  return (
    <div>
      <p className="text-[12px] font-medium" style={{ color: tokens.muted }}>
        {t("whispers.title")}
      </p>

      <form
        className="mt-2.5"
        onSubmit={(event) => {
          event.preventDefault();
          const trimmed = content.trim();
          if (!trimmed) return;
          setError(null);
          add({ profileId, content: trimmed });
        }}
      >
        <textarea
          value={content}
          rows={2}
          maxLength={500}
          placeholder={t("whispers.placeholder", { name })}
          onChange={(event) => setContent(event.target.value)}
          className="w-full resize-none rounded-[14px] px-3.5 py-2.5 text-[13px] outline-none"
          style={{
            background: tokens.tint,
            color: tokens.ink,
          }}
        />
        <div className="mt-2 flex items-center justify-between gap-2">
          <span className="text-[11px]" style={{ color: tokens.faint }}>
            {t("whispers.private")}
          </span>
          <button
            type="submit"
            disabled={saving || !content.trim()}
            className="rounded-full px-4 py-1.5 text-[12px] font-medium disabled:opacity-40"
            style={{ background: tokens.ink, color: tokens.paper }}
          >
            {saving ? t("whispers.saving") : t("whispers.submit")}
          </button>
        </div>
      </form>

      {error && (
        <p className="mt-2 rounded-[12px] bg-red-50 px-3 py-2 text-xs text-red-700">
          {error}
        </p>
      )}

      {whispers.length === 0 ? (
        <p
          className="mt-4 rounded-[14px] px-4 py-5 text-center text-[12px]"
          style={{ background: tokens.tint, color: tokens.faint }}
        >
          {t("whispers.empty")}
        </p>
      ) : (
        <ul className="mt-2">
          {whispers.map((whisper, index) => (
            <li
              key={whisper.id}
              className="group py-3"
              style={{
                borderTop:
                  index === 0 ? undefined : `1px solid ${tokens.border}`,
              }}
            >
              <p
                className="whitespace-pre-line text-[13.5px] leading-relaxed"
                style={{ color: tokens.ink }}
              >
                {whisper.content}
              </p>
              <div className="mt-1 flex items-center gap-2">
                <span
                  className="text-[10.5px] tabular-nums"
                  style={{ color: tokens.faint }}
                >
                  {shortDate(whisper.createdAt)}
                </span>
                <button
                  type="button"
                  onClick={() => remove({ profileId, whisperId: whisper.id })}
                  className="text-[10.5px] opacity-0 transition-opacity group-hover:opacity-100"
                  style={{ color: tokens.faint }}
                >
                  {t("whispers.delete")}
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
