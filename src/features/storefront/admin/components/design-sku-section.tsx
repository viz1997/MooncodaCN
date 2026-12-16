"use client";

/**
 * 设计 → 所属型号的 SKU 价格（2026-12-08）
 *
 * 商城卖的是 **12 件设计**，但 SKU（尺寸 / 配件矩阵）和价格是 **6 个型号**
 * 的属性 —— 4 件手办共用 `M` 型号那一套 SKU。所以这里**不另造一套 SKU 编辑器**，
 * 直接复用商品后台已经在用的 action：
 *
 * - `getProductAdminAction` —— 读该型号的资料 + SKU 行
 * - `updateProductAdminAction` —— 改**基础价**（服务端会自动重算 SKU 绝对价）
 * - `bulkUpdateProductVariantsAction` —— 切 SKU 上下架
 *
 * 完整维护（尺寸 / 配件字典 / 补齐缺失 SKU）去 `/admin/products/[code]` ——
 * 这里给一个显眼的入口，不重复那套表格。
 *
 * ⚠️ **型号级**：这里改基础价，同型号的**所有设计**一起变。界面必须说清楚。
 */

import { App, Button, InputNumber, Switch, Tag } from "antd";
import { ExternalLink, RefreshCw } from "lucide-react";
import { useAction } from "next-safe-action/hooks";
import { useCallback, useEffect, useState } from "react";

import {
  bulkUpdateProductVariantsAction,
  getProductAdminAction,
  updateProductAdminAction,
} from "@/features/image-gen/admin/actions";
import type {
  AdminProduct,
  AdminProductVariant,
} from "@/features/image-gen/lib/db-products";
import { Link } from "@/i18n/routing";
import { formatCents } from "@/lib/money";

export interface DesignSkuSectionProps {
  /** 这件设计所属的型号（R / A / P / RM / LB / M） */
  productTypeCode: string;
}

export function DesignSkuSection({ productTypeCode }: DesignSkuSectionProps) {
  const { message } = App.useApp();

  const [product, setProduct] = useState<AdminProduct | null>(null);
  const [variants, setVariants] = useState<AdminProductVariant[]>([]);
  const [loading, setLoading] = useState(true);
  const [basePriceYuan, setBasePriceYuan] = useState<number | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getProductAdminAction({ code: productTypeCode });
      const data = res?.data;
      if (data?.product) {
        setProduct(data.product);
        setVariants(data.variants ?? []);
        setBasePriceYuan(data.product.basePriceCents / 100);
      } else {
        setProduct(null);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : "读不到这个型号的 SKU");
    } finally {
      setLoading(false);
    }
  }, [message, productTypeCode]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const { execute: saveBasePrice, isPending: isSavingBasePrice } = useAction(
    updateProductAdminAction,
    {
      onSuccess: ({ data }) => {
        const recomputed = data?.recomputedVariants ?? 0;
        message.success(
          recomputed > 0
            ? `基础价已保存，${recomputed} 个 SKU 的价已按新基础价重算`
            : "基础价已保存（这个型号还没有 SKU 行）"
        );
        void reload();
      },
      onError: ({ error }) => {
        message.error(error.serverError ?? "保存基础价失败");
      },
    }
  );

  const { execute: bulkUpdate } = useAction(bulkUpdateProductVariantsAction, {
    onSuccess: () => {
      setTogglingId(null);
      void reload();
    },
    onError: ({ error }) => {
      setTogglingId(null);
      message.error(error.serverError ?? "保存 SKU 状态失败");
    },
  });

  const handleSaveBasePrice = () => {
    if (
      basePriceYuan === null ||
      !Number.isFinite(basePriceYuan) ||
      basePriceYuan < 0
    ) {
      return;
    }
    saveBasePrice({
      code: productTypeCode,
      updates: { basePriceCents: Math.round(basePriceYuan * 100) },
    });
  };

  const handleToggle = (v: AdminProductVariant, next: boolean) => {
    setTogglingId(v.id);
    bulkUpdate({
      productCode: productTypeCode,
      updates: [{ id: v.id, isActive: next }],
    });
  };

  const prices = variants.map((v) => v.priceCents);
  const activeCount = variants.filter((v) => v.isActive).length;

  return (
    <section className="rounded-lg border bg-card p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold">
            SKU 价格设置
            <Tag bordered={false} className="font-mono">
              {productTypeCode}
            </Tag>
          </h3>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            这是**型号级**的价 —— 同型号下所有设计共用。单价 =
            基础价 + 尺寸阶梯 + 配件加价（自动算）。改基础价会重算该型号全部
            SKU；尺寸 / 配件字典去完整页维护。
          </p>
        </div>
        <Link
          href={`/admin/products/${productTypeCode}`}
          className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline"
        >
          打开完整 SKU / 字典页
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>

      {loading ? (
        <p className="text-xs text-muted-foreground">正在读 SKU…</p>
      ) : !product ? (
        <p className="text-xs text-muted-foreground">
          这个型号在商品表里找不到（可能在 /admin/products 被删了）。
        </p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs">
              <span className="mb-1 block font-medium">基础价（元）</span>
              <InputNumber
                min={0}
                step={1}
                precision={2}
                className="w-36"
                value={basePriceYuan ?? null}
                onChange={(v) =>
                  setBasePriceYuan(typeof v === "number" ? v : null)
                }
              />
            </label>
            <Button
              type="primary"
              loading={isSavingBasePrice}
              onClick={handleSaveBasePrice}
            >
              保存基础价
            </Button>
            <Button
              icon={<RefreshCw className="h-3.5 w-3.5" />}
              onClick={() => void reload()}
            >
              重载
            </Button>
            <span className="text-[11px] text-muted-foreground">
              在售 {activeCount} / 共 {variants.length}
              {prices.length > 0
                ? ` · 单价 ${formatCents(Math.min(...prices))} ~ ${formatCents(
                    Math.max(...prices)
                  )}`
                : ""}
            </span>
          </div>

          {variants.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              这个型号还没有 SKU 行 —— 去完整 SKU 页点「补齐缺失 SKU」。
            </p>
          ) : (
            <div className="max-h-72 overflow-auto rounded-md border">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-muted/60">
                  <tr className="text-left">
                    <th className="px-2 py-1.5 font-medium text-muted-foreground">
                      SKU
                    </th>
                    <th className="px-2 py-1.5 font-medium text-muted-foreground">
                      规格
                    </th>
                    <th className="px-2 py-1.5 text-right font-medium text-muted-foreground">
                      单价（自动算）
                    </th>
                    <th className="px-2 py-1.5 text-center font-medium text-muted-foreground">
                      在售
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {variants.map((v) => (
                    <tr key={v.id} className="border-t">
                      <td className="whitespace-nowrap px-2 py-1 font-mono">
                        {v.sku}
                      </td>
                      <td className="whitespace-nowrap px-2 py-1 text-muted-foreground">
                        {v.label}
                      </td>
                      <td className="px-2 py-1 text-right font-mono tabular-nums">
                        {formatCents(v.priceCents)}
                      </td>
                      <td className="px-2 py-1 text-center">
                        <Switch
                          size="small"
                          checked={v.isActive}
                          loading={togglingId === v.id}
                          onChange={(next) => handleToggle(v, next)}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
