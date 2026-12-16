"use client";

/**
 * 丢失模式下的联系方式卡（2026-12-13）
 *
 * 唯一需要客户端 JS 的地方：**复制微信号**（`navigator.clipboard`）。
 * 拨号是普通的 `tel:` 链接，不需要 JS。
 *
 * 配色跟着宠物页的风格模板走（`pet-theme.ts`）；**橘色只留在这里**，
 * 因为「丢失」是最该被看见的一件事。
 */

import { useTranslations } from "next-intl";
import { useState } from "react";

import { type PetThemeId, petThemeTokens } from "../lib/pet-theme";

/** 丢失模式的橘色 —— 五套模板都一样（它是信号，不是装饰） */
const LOST_ORANGE = "#E07A2F";

export function PetContactCard({
  phone,
  wechat,
  note,
  theme,
}: {
  phone: string | null;
  wechat: string | null;
  note: string | null;
  theme: PetThemeId;
}) {
  const t = useTranslations("NfcPet");
  const tokens = petThemeTokens(theme);
  const [copied, setCopied] = useState(false);

  const copy = async () => {
    if (!wechat) return;
    try {
      await navigator.clipboard.writeText(wechat);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // 复制失败就退回「长按选中」—— 文本本身一直可长按复制
    }
  };

  return (
    <section
      id="contact"
      className="mx-4 mt-3 rounded-[18px] p-4"
      style={{
        background: tokens.surface,
        boxShadow: `0 0 0 1px ${tokens.border}`,
      }}
    >
      <p
        className="flex items-center gap-2 text-[14px] font-medium"
        style={{ color: tokens.ink }}
      >
        <span
          className="flex size-6 items-center justify-center rounded-full text-[12px]"
          style={{ background: "rgba(224, 122, 47, 0.16)" }}
          aria-hidden="true"
        >
          🚨
        </span>
        {t("contact.title")}
      </p>
      {note && (
        <p
          className="mt-1.5 text-[13px] leading-relaxed"
          style={{ color: tokens.muted }}
        >
          {note}
        </p>
      )}

      <div className="mt-3 space-y-2">
        {phone && (
          <a
            href={`tel:${phone.replace(/[^\d+]/g, "")}`}
            className="flex w-full items-center justify-center gap-2 rounded-[14px] px-4 py-3 text-[15px] font-semibold text-white shadow-sm transition-opacity active:opacity-80"
            style={{ background: LOST_ORANGE }}
          >
            <span aria-hidden="true">📞</span>
            {t("contact.call")} {phone}
          </a>
        )}
        {wechat && (
          <div
            className="flex items-center gap-2 rounded-[14px] px-3 py-2"
            style={{ background: tokens.tint }}
          >
            <div className="min-w-0 flex-1">
              <p className="text-[11px]" style={{ color: tokens.faint }}>
                {t("contact.wechatLabel")}
              </p>
              <p
                className="truncate text-[15px] font-medium select-all"
                style={{ color: tokens.ink }}
              >
                {wechat}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void copy()}
              className="shrink-0 rounded-full px-3 py-1.5 text-xs font-medium"
              style={{ background: tokens.ink, color: tokens.paper }}
            >
              {copied ? t("contact.copied") : t("contact.copy")}
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
