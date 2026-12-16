"use client";

/**
 * 设计「详情图」多图管理（2026-12-08）
 *
 * 商城设计以前只有「一行一个 URL」的文本框 —— 美术馆/商品后台那种成熟的
 * 图片管理应该是：缩略图一眼看得见、能上传 / 拖拽 / 从资产库选、能增删、
 * 能排序。
 *
 * 这里**不另写上传逻辑** —— 直接复用后台已经在用的 `ImageUploadInput`
 * （上传 / 拖拽 / 资产库选择 / 手动改 URL / 移除都是它）。本组件只负责
 * 「一串 URL」的增删排序 + 受控值（`value` / `onChange`，能直接放进 antd
 * `Form.Item`）。
 *
 * 上传目录固定 `product-images` —— 商品图在 R2 有个专门文件夹。
 */

import { Button, Input } from "antd";
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2 } from "lucide-react";
import { useState } from "react";

import { ImageUploadInput } from "@/features/image-gen/admin/components/image-upload-input";

export interface DesignImagesInputProps {
  value?: string[];
  onChange?: (value: string[]) => void;
}

export function DesignImagesInput({ value, onChange }: DesignImagesInputProps) {
  const images = Array.isArray(value) ? value : [];
  const [manualUrl, setManualUrl] = useState("");

  const update = (next: string[]) => onChange?.(next);

  const add = (url: string) => {
    const trimmed = (url ?? "").trim();
    if (!trimmed) return;
    update([...images, trimmed]);
  };

  const removeAt = (index: number) => {
    update(images.filter((_, i) => i !== index));
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= images.length) return;
    const next = [...images];
    const current = next[index];
    const swapped = next[target];
    // `noUncheckedIndexedAccess` 下这两个是 `string | undefined` —— 上面
    // 的边界判断保证了它们存在，这里再挡一次，避免用 `!`/`as`。
    if (current === undefined || swapped === undefined) return;
    next[index] = swapped;
    next[target] = current;
    update(next);
  };

  return (
    <div className="space-y-3">
      {images.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
          还没有详情图 —— 用下面任一方式添加（上传 / 拖拽 / 资产库 / 贴 URL）。
        </p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {images.map((url, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: 顺序就是后台排的顺序
              key={`${url}-${index}`}
              className="flex items-start gap-2 rounded-md border bg-muted/20 p-2"
            >
              {/* biome-ignore lint/performance/noImgElement: R2 远程图，next/image 无法优化 */}
              <img
                src={url}
                alt={`详情图 ${index + 1}`}
                className="h-16 w-16 shrink-0 rounded border object-cover"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <p
                  className="truncate font-mono text-[10px] text-muted-foreground"
                  title={url}
                >
                  {url}
                </p>
                <div className="flex items-center gap-1">
                  <Button
                    size="small"
                    type="text"
                    title="上移"
                    aria-label="上移"
                    icon={<ArrowUp className="h-3.5 w-3.5" />}
                    disabled={index === 0}
                    onClick={() => move(index, -1)}
                  />
                  <Button
                    size="small"
                    type="text"
                    title="下移"
                    aria-label="下移"
                    icon={<ArrowDown className="h-3.5 w-3.5" />}
                    disabled={index === images.length - 1}
                    onClick={() => move(index, 1)}
                  />
                  <Button
                    size="small"
                    type="text"
                    danger
                    title="删除"
                    aria-label="删除"
                    icon={<Trash2 className="h-3.5 w-3.5" />}
                    onClick={() => removeAt(index)}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-md border border-dashed p-2.5">
        <p className="mb-1.5 flex items-center gap-1.5 text-xs font-medium">
          <ImagePlus className="h-3.5 w-3.5" />
          添加详情图
        </p>
        <ImageUploadInput
          folder="product-images"
          label="详情图"
          value=""
          onChange={(url) => {
            if (url) add(url);
          }}
        />
        <div className="mt-2 flex items-center gap-2">
          <Input
            size="small"
            placeholder="也可以直接粘贴图片 URL"
            value={manualUrl}
            onChange={(e) => setManualUrl(e.target.value)}
            onPressEnter={() => {
              add(manualUrl);
              setManualUrl("");
            }}
          />
          <Button
            size="small"
            icon={<Plus className="h-3.5 w-3.5" />}
            onClick={() => {
              add(manualUrl);
              setManualUrl("");
            }}
          >
            添加
          </Button>
        </div>
      </div>
    </div>
  );
}
