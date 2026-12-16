"use client";

/**
 * 封面图上传输入框（2026-12-02）
 *
 * 后台的「提示词模板 / 效果模板 / 商品 / 产品线」封面以前只能粘 URL。
 * 现在支持：
 *   - 点击上传（走 `/api/public/upload`，multipart → R2）
 *   - 直接拖图片进框里
 *   - 仍然可以手动改 / 粘贴 URL
 *   - 已选图片显示缩略图，可一键移除
 *
 * `value` / `onChange` 跟 antd `Form.Item` 的受控契约一致 ⇒ 既能放进
 * `<Form.Item name="coverUrl">`，也能直接当受控组件用。
 */

import { App, Button, Input } from "antd";
import { FolderOpen, ImagePlus, Trash2, Upload } from "lucide-react";
import { useRef, useState } from "react";

import { AdminAssetPickerDialog } from "@/features/image-gen/admin/components/admin-asset-picker-dialog";
import { useDropZone } from "@/features/shared/hooks/use-drop-zone";
import type { UploadFolder } from "@/features/shared/lib/upload-folder";
import { cn } from "@/lib/utils";

const ACCEPT = "image/jpeg,image/png,image/webp";
const MAX_BYTES = 5 * 1024 * 1024;

export interface ImageUploadInputProps {
  value?: string | null;
  onChange?: (value: string) => void;
  placeholder?: string;
  /** 用于 alt / 上传成功提示 */
  label?: string;
  hint?: string;
  /**
   * 上传到 R2 的哪个目录（默认 `public-uploads`）。
   *
   * 商品图（详情图 / 缩略图 / 封面）传 `product-images` —— 后台文件管理里
   * 有一个专门文件夹，不跟顾客的参考图混在一起。
   */
  folder?: UploadFolder;
}

export function ImageUploadInput({
  value,
  onChange,
  placeholder = "https://...",
  label = "封面图",
  hint = "支持 JPG / PNG / WebP，≤5MB；点击上传或拖入",
  folder,
}: ImageUploadInputProps) {
  const { message } = App.useApp();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const current = (value ?? "").trim();

  const uploadFile = async (file: File) => {
    if (!ACCEPT.split(",").includes(file.type)) {
      message.error("只支持 JPG / PNG / WebP");
      return;
    }
    if (file.size > MAX_BYTES) {
      message.error("图片不能超过 5MB");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      // 目录字段放在文件前面 —— multer 流式解析时先有 body.folder 更稳
      if (folder) form.append("folder", folder);
      form.append("file", file);
      const res = await fetch("/api/public/upload", {
        method: "POST",
        body: form,
      });
      const json = (await res.json()) as {
        success?: boolean;
        url?: string;
        error?: string;
      };
      if (!res.ok || !json.success || !json.url) {
        throw new Error(json.error ?? "上传失败");
      }
      onChange?.(json.url);
      message.success(`${label}已上传`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploading(false);
    }
  };

  const { isDragOver, dropHandlers } = useDropZone<HTMLDivElement>((files) => {
    const file = files[0];
    if (file) void uploadFile(file);
  });

  return (
    <div className="space-y-1.5">
      <div
        {...dropHandlers}
        className={cn(
          "relative flex items-center gap-3 rounded-lg border border-dashed p-2.5 transition-colors",
          isDragOver
            ? "border-violet-500 bg-violet-500/5"
            : "border-zinc-300 dark:border-zinc-700"
        )}
      >
        {current ? (
          // biome-ignore lint/performance/noImgElement: 远程封面图，next/image 无法优化
          <img
            src={current}
            alt={label}
            className="h-16 w-16 shrink-0 rounded-md border border-zinc-200 object-cover dark:border-zinc-700"
          />
        ) : (
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-zinc-100 text-zinc-400 dark:bg-zinc-800">
            <ImagePlus className="h-5 w-5" />
          </div>
        )}

        <div className="min-w-0 flex-1 space-y-1.5">
          <Input
            size="small"
            value={current}
            onChange={(e) => onChange?.(e.target.value)}
            placeholder={placeholder}
            allowClear
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="small"
              onClick={() => inputRef.current?.click()}
              loading={uploading}
              icon={<Upload className="h-3.5 w-3.5" />}
            >
              上传图片
            </Button>
            <Button
              size="small"
              onClick={() => setPickerOpen(true)}
              icon={<FolderOpen className="h-3.5 w-3.5" />}
            >
              从资产库选择
            </Button>
            {current ? (
              <Button
                size="small"
                type="text"
                danger
                onClick={() => onChange?.("")}
                icon={<Trash2 className="h-3.5 w-3.5" />}
              >
                移除
              </Button>
            ) : null}
            <span className="text-[10px] text-zinc-400">{hint}</span>
          </div>
        </div>

        {isDragOver ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-lg bg-violet-500/10 text-xs font-medium text-violet-600">
            松开以上传
          </div>
        ) : null}
      </div>

      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void uploadFile(file);
          if (inputRef.current) inputRef.current.value = "";
        }}
      />

      <AdminAssetPickerDialog
        open={pickerOpen}
        initialPrefix={folder ? `${folder}/` : ""}
        onClose={() => setPickerOpen(false)}
        onPick={(url) => {
          onChange?.(url);
          message.success(`已从资产库选择${label}`);
        }}
      />
    </div>
  );
}
