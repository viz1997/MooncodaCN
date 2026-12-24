"use client";

/**
 * AiPreviewGallery —— 「我的 AI 预览」（2026-12-09）
 *
 * ## 为什么有这一页
 *
 * 定制工坊生成的预览原来只存在浏览器内存里：生成完**不小心关掉窗口**，
 * 那张图就找不回来了。服务端现在每次生成都写一条 `ai_preview`，这一页
 * 把它列出来 —— 可以重新下载，也可以点回那件商品继续定制。
 *
 * ## 还在生成中的怎么办
 *
 * 用户关窗口时 apimart 的任务可能还在跑（实测 4~5 分钟）。只要列表里
 * 还有 `processing` 的行，就每 8 秒打一次 `/api/account/ai-previews` ——
 * 那个接口内部会顺手查一次上游，出图了就补落库。
 *
 * 生成中的卡片先摆**原图** + 一层「生成中」的遮罩，用户至少知道自己
 * 传的是哪张。
 *
 * ## 版式跟商城一致
 *
 * 跟 `/account/orders` 一个骨架（`features/shared/components/atelier-page`）。
 */

import { Download, Loader2, RefreshCw, Sparkles, Wand2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  AtelierEmptyState,
  AtelierPageHeader,
  AtelierPageShell,
} from "@/features/shared/components/atelier-page";
import { Link } from "@/i18n/routing";
import { cn } from "@/lib/utils";

import { useStorefrontModal } from "../hooks/use-storefront-modal";
import type { AiPreviewView } from "../lib/ai-preview-store";
import type { StorefrontProduct } from "../types";

/** 只要还有生成中的行，就按这个间隔刷新 */
const POLL_INTERVAL_MS = 8000;

const STATUS_CHIP: Record<AiPreviewView["status"], string> = {
  processing: "bg-amber-100 text-amber-800 border-amber-200",
  completed: "bg-emerald-100 text-emerald-800 border-emerald-200",
  failed: "bg-red-100 text-red-800 border-red-200",
};

export function AiPreviewGallery({
  initialPreviews,
  products,
}: {
  initialPreviews: AiPreviewView[];
  products: StorefrontProduct[];
}) {
  const t = useTranslations("StorefrontAiPreview");
  const locale = useLocale();
  const resumeCustomize = useStorefrontModal((s) => s.resumeCustomize);
  const [previews, setPreviews] = React.useState(initialPreviews);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [downloadingId, setDownloadingId] = React.useState<string | null>(null);

  const hasProcessing = previews.some((p) => p.status === "processing");

  const refresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      const res = await fetch("/api/account/ai-previews", {
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { previews?: AiPreviewView[] };
      if (Array.isArray(data.previews)) {
        setPreviews(data.previews);
      }
      setError(null);
    } catch {
      setError(t("loadFailed"));
    } finally {
      setRefreshing(false);
    }
  }, [t]);

  React.useEffect(() => {
    if (!hasProcessing) return;
    const timer = setInterval(() => {
      void refresh();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [hasProcessing, refresh]);

  // 时间固定按北京时间渲染 —— 服务端 / 客户端算出来同一个字符串，
  // 不会 hydration mismatch（`toLocaleString()` 会跟机器的时区走）。
  const formatTime = React.useCallback(
    (iso: string) =>
      new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: "Asia/Shanghai",
      }).format(new Date(iso)),
    [locale]
  );

  /** 「继续定制」—— 带着这张预览直接回到定制弹窗的「规格」步骤 */
  const handleResume = (preview: AiPreviewView, product: StorefrontProduct) => {
    if (!preview.previewImageUrl) return;
    resumeCustomize(product, {
      uploadedImage: preview.originalImageUrl,
      originalImageUrl: preview.originalImageUrl,
      previewImageUrl: preview.previewImageUrl,
      styleId: preview.styleId,
    });
  };

  const handleDownload = async (preview: AiPreviewView) => {
    const url = preview.previewImageUrl ?? preview.originalImageUrl;
    setDownloadingId(preview.id);
    try {
      // R2 的地址是跨域的 —— `<a download>` 对跨域地址不生效，先取回
      // blob 再造一个本地的 object URL。
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = `mooncoda-${preview.id}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      // 取不回来就新窗口打开 —— 至少用户能看到 / 右键保存
      window.open(url, "_blank", "noopener,noreferrer");
    } finally {
      setDownloadingId(null);
    }
  };

  if (previews.length === 0) {
    return (
      <AtelierEmptyState
        icon={Wand2}
        title={t("list.emptyTitle")}
        description={t("list.emptyDescription")}
        action={
          <Button asChild className="rounded-full px-7">
            <Link href="/products">{t("list.emptyAction")}</Link>
          </Button>
        }
      />
    );
  }

  return (
    <AtelierPageShell>
      <AtelierPageHeader
        title={t("list.title")}
        description={t("list.description")}
        action={
          <Button
            variant="outline"
            onClick={() => void refresh()}
            disabled={refreshing}
            className="rounded-full"
            type="button"
          >
            <RefreshCw
              className={cn("size-4 mr-2", refreshing && "animate-spin")}
            />
            {t("list.refresh")}
          </Button>
        }
      />

      {error ? <p className="mb-4 text-sm text-destructive">{error}</p> : null}

      {hasProcessing ? (
        <p className="mb-4 text-sm text-muted-foreground">
          {t("processingHint")}
        </p>
      ) : null}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
        {previews.map((preview) => {
          const imageUrl =
            preview.previewImageUrl ?? preview.originalImageUrl ?? null;
          const busy = preview.status === "processing";
          const product = preview.productHandle
            ? (products.find((item) => item.handle === preview.productHandle) ??
              null)
            : null;
          const canResume =
            preview.status === "completed" &&
            Boolean(preview.previewImageUrl) &&
            Boolean(product);
          return (
            <div
              key={preview.id}
              className="overflow-hidden rounded-md border bg-card"
            >
              <div className="relative aspect-square bg-secondary">
                {imageUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={imageUrl}
                    alt={preview.styleName ?? t("styleFallback")}
                    className={cn(
                      "size-full object-cover",
                      preview.status !== "completed" && "opacity-40"
                    )}
                    loading="lazy"
                  />
                ) : (
                  <div className="flex size-full items-center justify-center">
                    <Sparkles className="size-8 text-muted-foreground" />
                  </div>
                )}

                {busy ? (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background/50">
                    <Loader2 className="size-6 animate-spin text-muted-foreground" />
                    <span className="text-[11px] text-muted-foreground">
                      {t("status.processing")}
                    </span>
                  </div>
                ) : null}

                <span
                  className={cn(
                    "absolute left-2 top-2 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                    STATUS_CHIP[preview.status]
                  )}
                >
                  {t(`status.${preview.status}`)}
                </span>
              </div>

              <div className="space-y-1 p-3">
                <p className="truncate text-sm font-medium">
                  {preview.styleName ?? t("styleFallback")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {preview.productTitle ?? "—"}
                </p>
                <p className="text-[11px] text-muted-foreground">
                  {formatTime(preview.createdAt)}
                </p>
                {preview.status === "failed" ? (
                  <p className="text-[11px] text-destructive">
                    {preview.error ?? t("failedHint")}
                  </p>
                ) : null}

                <div className="flex items-center gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full"
                    onClick={() => void handleDownload(preview)}
                    disabled={
                      downloadingId === preview.id ||
                      preview.status === "processing"
                    }
                    type="button"
                  >
                    {downloadingId === preview.id ? (
                      <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Download className="size-3.5 mr-1.5" />
                    )}
                    {t("list.download")}
                  </Button>
                  {preview.productHandle ? (
                    canResume && product ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="rounded-full"
                        onClick={() => handleResume(preview, product)}
                        type="button"
                      >
                        {t("list.openProduct")}
                      </Button>
                    ) : (
                      <Button
                        asChild
                        size="sm"
                        variant="ghost"
                        className="rounded-full"
                      >
                        <Link href={`/product/${preview.productHandle}`}>
                          {t("list.openProduct")}
                        </Link>
                      </Button>
                    )
                  ) : null}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </AtelierPageShell>
  );
}
