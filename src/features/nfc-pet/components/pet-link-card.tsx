"use client";

/**
 * 网盘资料里的一条（2026-12-14）
 *
 * 分两种形态：
 *
 * 1. **直链图片 / 视频** —— 直接画在页面上，不用点开（`netdiskMediaKind()`
 *    认扩展名和 OneDrive / Google Drive 的直出形态）；
 * 2. **分享页 / 其它链接** —— 一张可点的卡片，跳去网盘看。
 *
 * 为什么要有客户端那一点 JS：直链可能被网盘撤掉 / 防盗链拦下来，`<img>` /
 * `<video>` 加载失败时得**退回卡片**，而不是让访客看到一张破图。失败状态只
 * 存在这个组件的内存里，SSR 出来的 HTML 跟客户端首次渲染一模一样。
 */

import { useState } from "react";

import { netdiskMediaKind } from "../lib/netdisk";
import { type PetThemeId, petThemeTokens } from "../lib/pet-theme";
import type { PetLinkView } from "../lib/types";

/** 链接的「域名」一行（`https://pan.baidu.com/s/xx` → `pan.baidu.com`） */
function linkHost(url: string): string {
  return url.replace(/^https?:\/\//i, "").split("/")[0] ?? "";
}

const LINK_ATTRS = {
  target: "_blank",
  rel: "noopener noreferrer nofollow",
} as const;

export function PetLinkCard({
  link,
  theme,
  openLabel,
  untitledLabel,
}: {
  link: PetLinkView;
  theme: PetThemeId;
  openLabel: string;
  untitledLabel: string;
}) {
  const tokens = petThemeTokens(theme);
  const [failed, setFailed] = useState(false);

  const kind = failed ? null : netdiskMediaKind(link.url);
  const title = link.title || link.platform || untitledLabel;

  const frameStyle = {
    background: tokens.surface,
    boxShadow: `0 0 0 1px ${tokens.border}`,
  };

  if (kind === "image") {
    return (
      <figure className="overflow-hidden rounded-[16px]" style={frameStyle}>
        <a href={link.url} {...LINK_ATTRS} className="block">
          {/* biome-ignore lint/performance/noImgElement: 网盘直链在第三方主机上，next/image 的域名白名单收不下 */}
          <img
            src={link.url}
            alt={title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
            className="block max-h-[520px] w-full bg-black/5 object-contain"
          />
        </a>
        <figcaption className="flex items-center gap-2 px-3 py-2">
          <span
            className="min-w-0 flex-1 truncate text-[12.5px] font-medium"
            style={{ color: tokens.ink }}
          >
            {title}
          </span>
          <span
            className="shrink-0 text-[11px] font-medium"
            style={{ color: tokens.accent }}
          >
            {openLabel} ↗
          </span>
        </figcaption>
      </figure>
    );
  }

  if (kind === "video") {
    return (
      <figure className="overflow-hidden rounded-[16px]" style={frameStyle}>
        {/* biome-ignore lint/a11y/useMediaCaption: 网盘直链视频没有字幕轨可给，播放器只是转发 */}
        <video
          src={link.url}
          controls
          playsInline
          preload="metadata"
          onError={() => setFailed(true)}
          className="block max-h-[520px] w-full bg-black"
        >
          {title}
        </video>
        <figcaption className="flex items-center gap-2 px-3 py-2">
          <span
            className="min-w-0 flex-1 truncate text-[12.5px] font-medium"
            style={{ color: tokens.ink }}
          >
            {title}
          </span>
          <a
            href={link.url}
            {...LINK_ATTRS}
            className="shrink-0 text-[11px] font-medium"
            style={{ color: tokens.accent }}
          >
            {openLabel} ↗
          </a>
        </figcaption>
      </figure>
    );
  }

  return (
    <a
      href={link.url}
      {...LINK_ATTRS}
      className="flex items-center gap-3 rounded-[16px] px-4 py-3"
      style={frameStyle}
    >
      <span
        className="flex size-9 shrink-0 items-center justify-center rounded-full text-[15px]"
        style={{ background: tokens.tint }}
        aria-hidden="true"
      >
        ☁️
      </span>
      <span className="min-w-0 flex-1">
        <span
          className="block truncate text-[13.5px] font-medium"
          style={{ color: tokens.ink }}
        >
          {title}
        </span>
        <span
          className="block truncate text-[11px]"
          style={{ color: tokens.faint }}
        >
          {link.platform || linkHost(link.url)}
        </span>
      </span>
      <span
        className="shrink-0 text-[12px] font-medium"
        style={{ color: tokens.accent }}
      >
        {openLabel} ↗
      </span>
    </a>
  );
}
