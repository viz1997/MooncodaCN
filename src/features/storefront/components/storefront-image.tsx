"use client";

/**
 * 商城图片统一入口 —— 缩略图 / 弹窗 / 详情图文都从这里走（2026-12-26）
 *
 * ## 为什么需要它
 *
 * 商品图大多存在 R2 公网域（`pub-*.r2.dev`），原图动辄几百 KB 甚至几 MB。
 * 商城卡片、详情页缩略图、瀑布流图文直接用 `<img src=原图>` 时，浏览器
 * 会把整张原图下载下来再自己缩放 —— 首屏加载慢、手机流量也浪费。
 *
 * 现在：
 * - 命中白名单（R2 公网域 / Unsplash 种子图）的地址交给 `next/image`
 *   → 服务端 sharp 按 `sizes` 自动生成多档小图（webp）+ 长缓存；
 *   浏览器只下当前容器真正需要的那一档。
 * - 白名单外的地址（后台手工粘贴的其他域名 / 相对路径）退回普通 `<img>`，
 *   不让 `next/image` 的 remotePatterns 拦成破图。
 *
 * 服务端需要 `next.config.mjs` 的 `images.remotePatterns` 同步放行同样的域名。
 */

import Image from "next/image";

const OPTIMIZABLE_HOSTS = ["images.unsplash.com", "plus.unsplash.com"] as const;

/** 这个地址能不能走 Next 图片优化（服务端缩略图 + webp + 缓存） */
export function canOptimizeStorefrontImage(src: string): boolean {
  if (!src) return false;
  try {
    const url = new URL(src);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    if (OPTIMIZABLE_HOSTS.some((allowed) => host === allowed)) return true;
    return host === "r2.dev" || host.endsWith(".r2.dev");
  } catch {
    return false;
  }
}

export interface StorefrontFillImageProps {
  src: string;
  alt: string;
  /** 告诉浏览器渲染尺寸 —— 决定 Next 生成哪一档缩略图 */
  sizes: string;
  className?: string;
  /** 首屏主图：提前加载 */
  preload?: boolean;
  loading?: "eager" | "lazy";
}

/**
 * 铺满父容器的图片（父容器需要 `relative` + 明确宽高 / aspect-ratio）
 *
 * 对应原来的 `absolute inset-0 h-full w-full object-cover` 写法。
 */
export function StorefrontFillImage({
  src,
  alt,
  sizes,
  className = "",
  preload = false,
  loading,
}: StorefrontFillImageProps) {
  if (!src) return null;

  if (canOptimizeStorefrontImage(src)) {
    return (
      <Image
        src={src}
        alt={alt}
        fill
        sizes={sizes}
        className={className}
        {...(preload ? { preload: true } : {})}
        {...(loading ? { loading } : {})}
      />
    );
  }

  return (
    // biome-ignore lint/performance/noImgElement: 白名单外的远程地址直接加载，不经 next/image
    <img
      src={src}
      alt={alt}
      className={`absolute inset-0 h-full w-full ${className}`}
      loading={preload || loading === "eager" ? "eager" : "lazy"}
      decoding="async"
    />
  );
}

export interface StorefrontIntrinsicImageProps {
  src: string;
  alt: string;
  /**
   * Next Image 需要的占位尺寸（实际高度由 CSS `h-auto` 按原图比例撑开）
   *
   * 详情图文瀑布流图片比例不固定，给一个正方形占位即可 —— 现代浏览器在图片
   * 加载完成后按固有比例展示，占位只影响加载前的一瞬间。
   */
  width: number;
  height: number;
  sizes: string;
  className?: string;
  loading?: "eager" | "lazy";
}

/** 按原始比例展示的图片（详情图文瀑布流等） */
export function StorefrontIntrinsicImage({
  src,
  alt,
  width,
  height,
  sizes,
  className = "",
  loading = "lazy",
}: StorefrontIntrinsicImageProps) {
  if (!src) return null;

  if (canOptimizeStorefrontImage(src)) {
    return (
      <Image
        src={src}
        alt={alt}
        width={width}
        height={height}
        sizes={sizes}
        className={className}
        loading={loading}
      />
    );
  }

  return (
    // biome-ignore lint/performance/noImgElement: 白名单外的远程地址直接加载，不经 next/image
    <img
      src={src}
      alt={alt}
      className={className}
      loading={loading}
      decoding="async"
    />
  );
}
