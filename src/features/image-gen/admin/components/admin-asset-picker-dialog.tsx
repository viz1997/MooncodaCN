"use client";

/**
 * 资产库图片选择器（2026-12-02）
 *
 * 后台封面图可以从「文件管理」那个 R2 桶里直接挑一张图，不用先下载再上传。
 *
 * - 浏览目录（前缀 + `/` 分页）
 * - 只把图片文件摆出来给选（`isImage`）
 * - 选中后把公开 URL 回填给封面字段
 * - 桶没配公开域名时禁用选择（预览 / 引用链接打不开）
 */

import { Alert, Button, Empty, Modal, Spin } from "antd";
import { ArrowLeft, Folder, Image as ImageIcon } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { adminListFilesAction } from "@/features/storage/admin/actions";
import type { AdminFilesListing } from "@/features/storage/admin/types";

export interface AdminAssetPickerDialogProps {
  open: boolean;
  onClose: () => void;
  onPick: (url: string) => void;
  /** 打开时停在哪个目录（比如商品图停在 `product-images/`） */
  initialPrefix?: string;
}

const ERROR_TEXT: Record<string, string> = {
  R2_NOT_CONFIGURED: "R2 还没配置，暂时不能浏览资产",
  INVALID_PREFIX: "目录不存在",
  LIST_FAILED: "读取资产目录失败，请稍后重试",
};

export function AdminAssetPickerDialog({
  open,
  onClose,
  onPick,
  initialPrefix = "",
}: AdminAssetPickerDialogProps) {
  const [listing, setListing] = useState<AdminFilesListing | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (prefix: string, append = false, token?: string) => {
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await adminListFilesAction({
          prefix,
          ...(token ? { continuationToken: token } : {}),
        });
        const data = res?.data;
        if (!data) {
          setError("读取资产目录失败");
          return;
        }
        if (!data.ok) {
          setError(ERROR_TEXT[data.code] ?? "读取资产目录失败");
          return;
        }
        setListing((prev) =>
          append && prev && prev.prefix === data.listing.prefix
            ? {
                ...data.listing,
                folders: [...prev.folders, ...data.listing.folders],
                files: [...prev.files, ...data.listing.files],
              }
            : data.listing
        );
      } catch {
        setError("读取资产目录失败，请稍后重试");
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    []
  );

  useEffect(() => {
    if (!open) return;
    setListing(null);
    void load(initialPrefix);
  }, [open, load, initialPrefix]);

  const prefix = listing?.prefix ?? "";
  const segments = useMemo(() => prefix.split("/").filter(Boolean), [prefix]);
  const folders = listing?.folders ?? [];
  const images = (listing?.files ?? []).filter((f) => f.isImage);
  const publicReady = listing?.publicBaseConfigured ?? false;

  const goBack = () => {
    if (segments.length === 0) return;
    const parent = segments.slice(0, -1).join("/");
    void load(parent ? `${parent}/` : "");
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={860}
      title="从资产库选择封面图"
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          {segments.length > 0 ? (
            <Button
              size="small"
              type="text"
              icon={<ArrowLeft className="h-3.5 w-3.5" />}
              onClick={goBack}
            >
              上一级
            </Button>
          ) : null}
          <button
            type="button"
            className="rounded px-1.5 py-0.5 font-medium text-violet-600 hover:bg-violet-500/10"
            onClick={() => void load("")}
          >
            全部资产
          </button>
          {segments.map((seg, i) => {
            const target = `${segments.slice(0, i + 1).join("/")}/`;
            return (
              <span key={target} className="flex items-center gap-1">
                <span className="text-zinc-400">/</span>
                <button
                  type="button"
                  className="rounded px-1.5 py-0.5 font-medium text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                  onClick={() => void load(target)}
                >
                  {seg}
                </button>
              </span>
            );
          })}
        </div>

        {!publicReady && listing ? (
          <Alert
            type="warning"
            showIcon
            message="R2 没配公开域名（R2_PUBLIC_BASE_URL），选出来的链接在浏览器里打不开"
          />
        ) : null}

        {error ? (
          <Alert type="error" showIcon message={error} />
        ) : loading ? (
          <div className="flex justify-center py-16">
            <Spin />
          </div>
        ) : (
          <div className="space-y-4">
            {folders.length > 0 ? (
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {folders.map((folder) => (
                  <button
                    key={folder.prefix}
                    type="button"
                    onClick={() => void load(folder.prefix)}
                    className="flex items-center gap-2 rounded-md border border-zinc-200 px-2.5 py-2 text-left text-xs hover:border-violet-300 dark:border-zinc-800 dark:hover:border-violet-700"
                  >
                    <Folder className="h-4 w-4 shrink-0 text-amber-500" />
                    <span className="truncate">{folder.name || "/"}</span>
                  </button>
                ))}
              </div>
            ) : null}

            {images.length > 0 ? (
              <div className="grid max-h-[420px] grid-cols-3 gap-2 overflow-y-auto pr-1 sm:grid-cols-5">
                {images.map((file) => (
                  <button
                    key={file.key}
                    type="button"
                    disabled={!publicReady}
                    onClick={() => {
                      if (!publicReady) return;
                      onPick(file.publicUrl);
                      onClose();
                    }}
                    className="group overflow-hidden rounded-lg border border-zinc-200 text-left transition-colors hover:border-violet-400 disabled:cursor-not-allowed disabled:opacity-60 dark:border-zinc-800 dark:hover:border-violet-600"
                    title={file.key}
                  >
                    <div className="aspect-square overflow-hidden bg-zinc-100 dark:bg-zinc-800">
                      {/* biome-ignore lint/performance/noImgElement: R2 公开域，next/image 无法优化 */}
                      <img
                        src={file.publicUrl}
                        alt={file.name}
                        loading="lazy"
                        className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                      />
                    </div>
                    <div className="truncate px-1.5 py-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                      {file.name}
                    </div>
                  </button>
                ))}
              </div>
            ) : folders.length === 0 ? (
              <div className="py-10">
                <Empty description="这个目录里没有图片" />
              </div>
            ) : null}

            {listing?.isTruncated && listing.nextContinuationToken ? (
              <div className="flex justify-center">
                <Button
                  size="small"
                  loading={loadingMore}
                  onClick={() =>
                    void load(
                      listing.prefix,
                      true,
                      listing.nextContinuationToken ?? undefined
                    )
                  }
                >
                  加载更多
                </Button>
              </div>
            ) : null}
          </div>
        )}

        <div className="flex items-center justify-between text-[10px] text-zinc-400">
          <span className="flex items-center gap-1">
            <ImageIcon className="h-3 w-3" />
            只显示图片文件
          </span>
          <Button size="small" onClick={onClose}>
            取消
          </Button>
        </div>
      </div>
    </Modal>
  );
}
