"use client";

/**
 * 商品详情图文块编辑（2026-12-25）
 *
 * 每件商品自己的详情图文区：一组「图片 + 标题 + 描述」的块，数组顺序 =
 * 详情页展示顺序。支持增删、上移下移。
 *
 * 图片复用后台已经在用的 `ImageUploadInput`（上传 / 拖拽 / 资产库 / 贴 URL），
 * 上传目录固定 `product-images`。受控组件（`value` / `onChange`）⇒ 直接放进
 * antd `Form.Item`。
 */

import { Button, Input } from "antd";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";

import { ImageUploadInput } from "@/features/image-gen/admin/components/image-upload-input";

export interface DetailBlockDraft {
  image?: string | null;
  title?: string | null;
  description?: string | null;
}

export interface DesignDetailBlocksInputProps {
  value?: DetailBlockDraft[] | null;
  onChange?: (value: DetailBlockDraft[]) => void;
}

export function DesignDetailBlocksInput({
  value,
  onChange,
}: DesignDetailBlocksInputProps) {
  const blocks = Array.isArray(value) ? value : [];

  const update = (next: DetailBlockDraft[]) => onChange?.(next);

  const updateAt = (index: number, patch: Partial<DetailBlockDraft>) => {
    update(
      blocks.map((block, i) => (i === index ? { ...block, ...patch } : block))
    );
  };

  const removeAt = (index: number) => {
    update(blocks.filter((_, i) => i !== index));
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= blocks.length) return;
    const next = [...blocks];
    const current = next[index];
    const swapped = next[target];
    if (current === undefined || swapped === undefined) return;
    next[index] = swapped;
    next[target] = current;
    update(next);
  };

  return (
    <div className="space-y-3">
      {blocks.length === 0 ? (
        <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
          还没有详情图文 —— 点下面「添加图文块」，上传图片并填写标题 / 描述。
          留空 = 详情页不显示详情图文区。
        </p>
      ) : (
        <div className="space-y-3">
          {blocks.map((block, index) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: 顺序就是详情页展示顺序
              key={index}
              className="space-y-2 rounded-md border bg-muted/20 p-2.5"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  图文块 {index + 1}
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
                    disabled={index === blocks.length - 1}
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

              <ImageUploadInput
                folder="product-images"
                label="详情图"
                value={block.image ?? ""}
                onChange={(url) => updateAt(index, { image: url })}
              />

              <Input
                size="small"
                placeholder="标题（可选，例如：尺寸与材质 / 定制流程）"
                value={block.title ?? ""}
                onChange={(e) => updateAt(index, { title: e.target.value })}
              />

              <Input.TextArea
                rows={2}
                placeholder="描述 / 卖点说明（可选）"
                value={block.description ?? ""}
                onChange={(e) =>
                  updateAt(index, { description: e.target.value })
                }
              />
            </div>
          ))}
        </div>
      )}

      <Button
        size="small"
        type="dashed"
        block
        icon={<Plus className="h-3.5 w-3.5" />}
        onClick={() =>
          update([...blocks, { image: "", title: "", description: "" }])
        }
      >
        添加图文块
      </Button>
    </div>
  );
}
