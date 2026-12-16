"use client";

/**
 * 「分享豆豆的可爱」（2026-12-13）
 *
 * 手机上有 Web Share 就用系统的分享面板，没有就把「一句话 + 链接」复制到
 * 剪贴板。链接在点击那一刻从 `window.location.href` 取（不在渲染期碰
 * `window`，SSR 和客户端渲染出来的 HTML 一模一样）。
 */

import { useTranslations } from "next-intl";
import { useState } from "react";

import { type PetThemeId, petThemeTokens } from "../lib/pet-theme";

export function PetShareButton({
  title,
  text,
  theme,
}: {
  title: string;
  text: string;
  theme: PetThemeId;
}) {
  const t = useTranslations("NfcPet");
  const tokens = petThemeTokens(theme);
  const [copied, setCopied] = useState(false);

  const onShare = async () => {
    const url = window.location.href;
    if (navigator.share) {
      try {
        await navigator.share({ title, text, url });
      } catch {
        // 用户取消分享面板不是错误
      }
      return;
    }
    try {
      await navigator.clipboard.writeText(`${text} ${url}`);
      setCopied(true);
    } catch {
      // 剪贴板被拒（非 https / 没权限）时什么也不做
    }
  };

  return (
    <button
      type="button"
      onClick={() => void onShare()}
      className="w-full rounded-full py-3 text-[13px] font-medium"
      style={{ background: tokens.ink, color: tokens.paper }}
    >
      {copied ? t("share.copied") : t("share.button", { name: title })}
    </button>
  );
}
