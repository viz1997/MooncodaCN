"use client";

/**
 * 报价弹窗 —— 打印前工作台里「报价」那颗按钮点开的那一层(2026-11-09)
 *
 * ## 为什么是弹窗
 *
 * 工作室的原话:**「报价不放在右侧了,直接在区域内用一个报价按钮,点击后显示
 * 报价弹窗,弹窗里面去下单」**。
 *
 * 以前是右栏一整列(288px 的「提交打印订单」卡片)—— 那一列把 3D 视口挤到
 * 只剩 ~500px(工作室的原话:「把预览区挤到了左边」)。现在:
 *
 * ```
 * /tools/workbench
 *   → 量好模型 → 视口底下那条控制条上点「报价」
 *   → 弹窗:下单表单 + 预估报价(服务端算的,**在下单按钮之前**)
 *   → 提交 → 服务端重算报价 + 建一张 print_order
 *   → 跳 /account/print-orders/{orderNo} —— 钱在那儿付
 * ```
 *
 * ## 弹窗里摆什么
 *
 * - **下单表单**(`PrintServiceOrderForm`)—— 称呼 / 电话 / 备注 / 收货地址 /
 *   交期 / 优惠码 / 支付方式 + 提交
 * - **预估报价**(`PrintServiceQuotePreview`)—— 问服务端要的(`POST
 *   /api/print-quote`),不是本地算的;访客能不能看由后台 `/admin/print-pricing`
 *   的「访客可见计价」开关决定。**摆在弹窗最下面**(2026-12-09 工作室要求):
 *   先填表,最后看总额。
 *
 * 没登录时**不摆表单** —— 工单要挂在账号名下,模型文件也落到用户自己的 R2
 * 分区里。但这一格**不是**一个把人赶走的「去登录」按钮,而是**就地登录**
 * (`PrintServiceInlineSignIn`):访客可以先量(检查 / 克重 / 预估报价都不用
 * 登录),点「报价」时在这里登录一下,登录完这一格自己变成下单表单 ——
 * **模型还在内存里**(2026-11-16)。
 *
 * 底下那条「去登录」是给「手机号 + 验证码」和「忘了密码」用的 —— 那两条只能
 * 走完整登录页(那一跳会离开这一页)。
 *
 * ## 报价状态住在这一层
 *
 * 报价 / 交期比例 / 优惠码的结果都在弹窗里 —— **外面不留一份旧的**。留着就会
 * 出现「弹窗里摆的是上一次的价」那种不一致(改完尺寸再打开,总额还是旧的)。
 *
 * 重算期间(`input` 变了 → 重新问服务端)报价是 `null`:表单里不摆总额、提交
 * 按钮置灰。**交期比例不跟着清空** —— 它是服务端的配置,清空了整块交期选择
 * 器会闪一下。
 *
 * ## 弹窗的配色挂在 `.atelier-root` 上
 *
 * atelier 路由组把颜色 token 重定义在 `.atelier-root` 子树上,Radix 的 Dialog
 * 默认 portal 到 `document.body` —— 落在子树外面就是全站默认主题(Spruce +
 * 1.25rem 圆角),跟页面不是一个产品。所以 portal 指回 `.atelier-root`
 * (`useAtelierContainer`)。
 */

import type {
  DeliveryRates,
  DeliveryTierId,
} from "@mooncoda/print-tool-core/quote/delivery-tier";
import type {
  ShippingFees,
  ShippingOptionId,
} from "@mooncoda/print-tool-core/quote/shipping-option";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { AddressView } from "@/features/address/types";
import type {
  CouponErrorCode,
  CouponView,
} from "@/features/coupon/lib/coupon-calc";
import { PrintServiceInlineSignIn } from "@/features/print-quote/components/print-service-inline-sign-in";
import type { PrintServiceOrderValues } from "@/features/print-quote/components/print-service-order-form";
import { PrintServiceOrderForm } from "@/features/print-quote/components/print-service-order-form";
import { PrintServiceQuotePreview } from "@/features/print-quote/components/print-service-quote-preview";
import type {
  PrintQuoteInput,
  PublicPrintQuote,
} from "@/features/print-quote/lib/quote-types";
import { useAtelierContainer } from "@/features/storefront/hooks/use-atelier-container";
import { Link } from "@/i18n/routing";

export type PrintServiceQuoteDialogProps = {
  /** 弹窗开着没有 */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * 当前量着的几何 —— 服务端按这组数报价
   *
   * null = 还没有模型(弹窗里什么都不摆)。
   */
  input: PrintQuoteInput | null;
  /** 选中的交期档位 —— 要带进报价 */
  deliveryTier: DeliveryTierId;
  onDeliveryTierChange: (tier: DeliveryTierId) => void;
  /**
   * 打印件数(2026-11-17)
   *
   * 「同一模型打印多件」—— 克重费 / 后处理费 / 支撑加价都按件放大,
   * **运费不乘**。
   */
  quantity: number;
  onQuantityChange: (quantity: number) => void;
  /**
   * 配送方式(2026-11-17)
   *
   * **跟交期档位是两个正交的轴** —— 交期管「多快做好」,配送方式管「怎么寄、
   * 运费多少」。运费**按单收**。
   */
  shippingOption: ShippingOptionId;
  onShippingOptionChange: (option: ShippingOptionId) => void;
  /** 地址簿(服务端查好传进来) */
  addresses: AddressView[];
  /** 选中的地址 id */
  addressId: string | null;
  onAddressChange: (addressId: string) => void;
  /** 当前登录用户 —— 称呼预填,邮箱只读展示 */
  user: { name: string; email: string };
  /** 模型文件名(下单时上传的那个) */
  modelName: string;
  /** 提交进度 */
  phase: "idle" | "submitting";
  /** 上一次失败的文案 */
  error: string | null;
  /**
   * 分片上传进度(0-100)—— null = 没在传(2026-12-09)
   *
   * 170MB 的模型要传几分钟,只摆一个「提交中…」用户会以为卡死了。
   */
  uploadPercent?: number | null | undefined;
  /** 选中的收款通道 —— null = 让服务端挑第一个可用的 */
  channel: string | null;
  onChannelChange: (channel: string) => void;
  /** 登录了吗 —— 没登录不能建工单 */
  isLoggedIn: boolean;
  /** 登录链接(带 callbackUrl,登录完回到工具页) */
  signInUrl: string;
  /** 提交 —— 父组件负责算支撑 + 上传 + 建单 */
  onSubmit: (values: PrintServiceOrderValues) => void;
};

export function PrintServiceQuoteDialog({
  open,
  onOpenChange,
  input,
  deliveryTier,
  onDeliveryTierChange,
  quantity,
  onQuantityChange,
  shippingOption,
  onShippingOptionChange,
  addresses,
  addressId,
  onAddressChange,
  user,
  modelName,
  phase,
  error,
  channel,
  onChannelChange,
  isLoggedIn,
  signInUrl,
  onSubmit,
  uploadPercent,
}: PrintServiceQuoteDialogProps) {
  const t = useTranslations("PrintQuote");
  const container = useAtelierContainer();

  /**
   * 服务端报价 —— **只在这一层**
   *
   * null = 正在重新问价(或者还没问)⇒ 表单里不摆总额、提交按钮置灰。
   *
   * **对外形状** —— 没有单价(工作室 2026-11-16 的要求:别暴露成本)。
   */
  const [quote, setQuote] = useState<PublicPrintQuote | null>(null);

  /**
   * 三档的加价比例 —— 服务端报价里带回来的
   *
   * **重算期间不清空** —— 比例是服务端的配置,清空了整块交期选择器会闪一下。
   */
  const [rates, setRates] = useState<DeliveryRates | null>(null);

  /**
   * 三档运费 —— 服务端报价里带回来的(2026-11-17)
   *
   * **跟交期比例一样:重算期间不清空** —— 运费表是服务端的配置,清空了
   * 整块配送方式选择器会闪一下。
   *
   * 前端不自己认一份价:后台 `/admin/print-pricing` 能改运费,两边各认一份
   * 就会出现「页面写 ¥18、实际收 ¥0」。
   */
  const [shippingFees, setShippingFees] = useState<ShippingFees | null>(null);

  /**
   * 优惠码(2026-11-08)
   *
   * - `couponCode` —— 用户输的码(只是**码**,不带钱)
   * - `coupon` —— 服务端算好的优惠快照(减了多少)
   * - `couponError` —— 券不可用的精确原因码
   *
   * **折扣金额是服务端算的** —— 客户端一个加法都不做(能被改)。
   */
  const [couponCode, setCouponCode] = useState<string | null>(null);
  const [coupon, setCoupon] = useState<CouponView | null>(null);
  const [couponError, setCouponError] = useState<CouponErrorCode | null>(null);

  /**
   * 报价到了 —— 抬给这一层
   *
   * `null` = 正在重新问价 —— **总额要跟着清空**,不然弹窗里会摆着上一次的
   * 价(改完尺寸再打开,总额还是旧的)。
   */
  const handleQuote = useCallback((next: PublicPrintQuote | null) => {
    setQuote(next);
    // 交期比例 / 运费表只在报价到了的时候更新
    if (next) {
      setRates(next.deliveryRates);
      setShippingFees(next.shippingFees);
    }
  }, []);

  /** 优惠结果 —— 预览组件问价时顺带带回来的 */
  const handleCoupon = useCallback(
    (nextCoupon: CouponView | null, nextError: CouponErrorCode | null) => {
      setCoupon(nextCoupon);
      setCouponError(nextError);
    },
    []
  );

  /**
   * 应用 / 摘掉优惠码
   *
   * **只是把码记下来** —— 真正算钱的是预览组件那一次问价(服务端算)。
   * 码一变,预览组件的 effect 重跑一次,新的优惠结果就回来了。
   *
   * 空串 = 摘掉。
   */
  const handleApplyCoupon = useCallback((code: string) => {
    const trimmed = code.trim();
    if (!trimmed) {
      setCouponCode(null);
      setCoupon(null);
      setCouponError(null);
      return;
    }
    setCouponCode(trimmed);
    // 上一次的结果作废 —— 新码还没问过价
    setCoupon(null);
    setCouponError(null);
  }, []);

  /**
   * 预估报价那一块 —— 两个位置(2026-12-09)
   *
   * - **已登录**：塞进下单表单的 `beforeActions` —— 在**提交按钮之前**
   *   (工作室的要求:「位置错了,应该在下单之前」)
   * - **未登录**：没有表单,摆在就地登录框下面
   */
  const quotePreview = (
    <PrintServiceQuotePreview
      input={input}
      deliveryTier={deliveryTier}
      quantity={quantity}
      shippingOption={shippingOption}
      couponCode={couponCode}
      onQuote={handleQuote}
      onCoupon={handleCoupon}
    />
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        portalContainer={container}
        className="max-h-[90vh] w-full max-w-2xl overflow-y-auto"
      >
        <DialogHeader>
          <DialogTitle>{t("entry.quoteDialogTitle")}</DialogTitle>
          <DialogDescription>
            {isLoggedIn ? t("entry.quoteDialogDesc") : t("entry.descSignIn")}
          </DialogDescription>
        </DialogHeader>

        {/*
         * 2026-12-09:预估报价跟着表单走 —— 已登录时塞进表单的
         * `beforeActions`(**提交按钮之前**);未登录时摆在登录框下面。
         * 表单里 `showTotal={false}`(总额只在这个块里摆一次)。
         */}
        {isLoggedIn ? (
          <PrintServiceOrderForm
            className="mt-0 rounded-none border-0 bg-transparent p-0 shadow-none"
            // 总额在表单下面那块**预估报价**里已经摆着(提交按钮之前) ——
            // 表单头再摆一遍,两个大字号金额摞在一屏里,用户会以为算了两遍
            showTotal={false}
            quote={quote}
            rates={rates}
            deliveryTier={deliveryTier}
            onDeliveryTierChange={onDeliveryTierChange}
            quantity={quantity}
            onQuantityChange={onQuantityChange}
            shippingOption={shippingOption}
            onShippingOptionChange={onShippingOptionChange}
            shippingFees={shippingFees}
            addresses={addresses}
            addressId={addressId}
            onAddressChange={onAddressChange}
            user={user}
            modelName={modelName}
            phase={phase}
            uploadPercent={uploadPercent}
            error={error}
            channel={channel}
            onChannelChange={onChannelChange}
            couponCode={couponCode}
            coupon={coupon}
            couponError={couponError}
            onApplyCoupon={handleApplyCoupon}
            onSubmit={onSubmit}
            onCancel={() => onOpenChange(false)}
            // 预估报价 —— 在「提交 / 取消」按钮**之前**(不是弹窗最底下)
            beforeActions={quotePreview}
          />
        ) : (
          /*
           * 没登录 —— 不摆表单(工单要挂在账号名下),但**把登录摆在这一格**
           *
           * 2026-11-16:访客可以先量(检查 / 克重 / 预估报价都不用登录),
           * 只有下单那一步要账号。所以这一格给的是**就地登录** —— 登录完
           * 这一格自己变成下单表单,**模型还在内存里**。
           *
           * 底下那条「去登录」是给「手机号 + 验证码」和「忘了密码」用的
           * —— 那两条只能走完整登录页(那一跳会离开这一页,弹窗里写清楚)。
           */
          <div className="rounded-lg border border-border bg-muted/40 p-4">
            <PrintServiceInlineSignIn />

            <div className="mt-4 border-t border-border pt-3">
              <Link
                href={signInUrl}
                className="inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-3 py-1.5 text-sm font-medium transition-opacity hover:opacity-90"
              >
                {t("entry.signInCta")}
                <ArrowRight className="size-4" />
              </Link>
              <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                {t("entry.signIn.altHint")}
              </p>
            </div>
          </div>
        )}

        {/* 未登录 —— 没有表单,报价摆在就地登录框下面 */}
        {!isLoggedIn ? <div className="mt-4">{quotePreview}</div> : null}
      </DialogContent>
    </Dialog>
  );
}
