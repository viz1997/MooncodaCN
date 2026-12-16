"use client";

/**
 * 打印服务的下单表单 —— 住在**报价弹窗**里(2026-11-09)
 *
 * ## 它现在住在哪儿
 *
 * ```
 * /tools/workbench → 视口底下那条控制条上点「报价」
 *   → 弹窗:预估报价 + 这张表单 → 提交 → 服务端重算报价 + 建工单
 * ```
 *
 * 以前它在工作台**下面**展开(右栏那张 288px 的卡里装不下这么多字段)。
 * 现在整块搬进报价弹窗 —— 工作室的原话:「点击后显示报价弹窗,弹窗里面去
 * 下单」。
 *
 * ## 表单自己不碰网络
 *
 * 收集 + 校验而已。提交时把值交给父组件(父组件负责算支撑 → 打包模型 → 直传
 * R2 → 建工单)。这里**不自己算价**,也不自己上传。
 *
 * ## 收货地址是**必填**
 *
 * 工作室照着单子寄出去 —— 没有收货地址的单子没法开工(2026-11-06 工作室自己
 * 提的:旧那条路只收称呼 + 电话,「照着单子寄不出去」)。
 *
 * **只把地址 id 交上去** —— 地址内容由服务端从地址簿解析,归属校验在数据
 * 层(`address/queries.ts` 的 `getUserAddress` 按 userId 过滤)。客户端带来
 * 什么地址内容都不采信。
 *
 * ## 交期加价:比例由服务端给
 *
 * 三档的比例在报价里带回来(`quote.deliveryRates`),前端不自己认一份 ——
 * 服务端的比例可以用环境变量改,两边各认一份就会出现「页面写 +¥20.65、实际
 * 收 ¥19.85」。选档位之后要**重新去服务端报价**(父组件做)。
 *
 * ## 件数 + 配送方式(2026-11-17)
 *
 * 工作室的两条:
 *
 * > 同一模型打印多件;后处理按件计,不重复收起步价。
 * > 配送方式 运费按单收取 顺丰到付…顺丰标快 ¥18…顺丰空运 ¥22
 *
 * **两个正交的轴**:
 *
 * | 轴 | 影响什么 |
 * |---|---|
 * | **件数** | 克重费 / 后处理费 / 支撑加价 —— **都 × N** |
 * | **配送方式** | 只影响**运费**,而且运费**不乘件数**(按单收) |
 *
 * 改任何一个都要**重新去服务端报价**(父组件做)—— 价永远在服务端算。
 *
 * ## ⚠️ 加价的基数里**不能有运费**
 *
 * 引擎的加价基数是三项:`克重费 + 后处理费 + 支撑加价`。运费是**另一件事**
 * (寄出去要钱,不是干活要钱)—— 拿它当加价的基数就是「运费也加急一次」,
 * **多收钱**。所以小计要把运费**一起扣掉**:
 *
 * ```
 * 小计 = 合计 − 交期加价 − 运费
 * ```
 */

import type {
  DeliveryRates,
  DeliveryTierId,
} from "@mooncoda/print-tool-core/quote/delivery-tier";
import {
  MAX_QUANTITY,
  MIN_QUANTITY,
} from "@mooncoda/print-tool-core/quote/quantity";
import type {
  ShippingFees,
  ShippingOptionId,
} from "@mooncoda/print-tool-core/quote/shipping-option";
import { AlertCircle, Loader2, Lock, Package, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { AddressSection } from "@/features/address/components/address-section";
import type { AddressView } from "@/features/address/types";
import type {
  CouponErrorCode,
  CouponView,
} from "@/features/coupon/lib/coupon-calc";
import { PaymentChannelPicker } from "@/features/payments/components/payment-channel-picker";
import { DeliveryTierPicker } from "@/features/print-quote/components/delivery-tier-picker";
import { ShippingOptionPicker } from "@/features/print-quote/components/shipping-option-picker";
import { formatCents } from "@/features/print-quote/lib/format";
import type { PublicPrintQuote } from "@/features/print-quote/lib/quote-types";
import { Link } from "@/i18n/routing";

/** 表单收集到的那些值 */
export type PrintServiceOrderValues = {
  contactName: string;
  contactPhone: string;
  note: string;
  addressId: string;
  deliveryTier: DeliveryTierId;
  channel: string | null;
  /**
   * 优惠码(2026-11-08)
   *
   * 只传**码** —— 折扣是服务端算的(能被改)。空 = 不用券。
   */
  couponCode: string;
  /**
   * 打印件数(2026-11-17)
   *
   * 工作室的原话「同一模型打印多件」—— 克重费 / 后处理费 / 支撑加价都 × N,
   * 运费不乘(按单收)。
   */
  quantity: number;
  /**
   * 配送方式(2026-11-17)
   *
   * 只传**档位 id**,不传金额 —— 金额永远由服务端按后台配置算。
   */
  shippingOption: ShippingOptionId;
};

export type PrintServiceOrderFormProps = {
  /**
   * 服务端算的报价 —— null = 还没报价
   *
   * **对外形状**(`PublicPrintQuote`)—— 没有单价。
   */
  quote: PublicPrintQuote | null;
  /** 三档的加价比例 —— 服务端报价里带回来的 */
  rates: DeliveryRates | null;
  /** 选中的交期档位 */
  deliveryTier: DeliveryTierId;
  onDeliveryTierChange: (tier: DeliveryTierId) => void;
  /**
   * 打印件数(2026-11-17)
   *
   * 状态住在**父组件**(报价弹窗那一层)—— 报价预览也要用它重新问价,
   * 两处各存一份会漂。
   */
  quantity: number;
  onQuantityChange: (quantity: number) => void;
  /**
   * 选中的配送方式(2026-11-17)
   */
  shippingOption: ShippingOptionId;
  onShippingOptionChange: (option: ShippingOptionId) => void;
  /**
   * 三档运费(分)—— 服务端报价里带回来的
   *
   * null = 还没报价 ⇒ 摆不出价(不拿猜的价占位)。
   */
  shippingFees: ShippingFees | null;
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
  /**
   * 分片上传进度(0-100)—— null = 没在传
   *
   * 大模型上传要几分钟,按钮上带个百分比,用户知道还在动。
   */
  uploadPercent?: number | null | undefined;
  /** 上一次失败的文案 */
  error: string | null;
  /** 选中的收款通道 —— null = 让服务端挑第一个可用的 */
  channel: string | null;
  onChannelChange: (channel: string) => void;
  /**
   * 优惠码(2026-11-08)—— 用户输的码
   *
   * null = 还没输 / 摘掉了。
   */
  couponCode: string | null;
  /**
   * 优惠效果 —— **服务端算好的快照**
   *
   * null = 没有码,或者券不可用。
   */
  coupon: CouponView | null;
  /**
   * 券不可用的精确原因码 —— null = 没有码,或者券完全可用
   */
  couponError: CouponErrorCode | null;
  /**
   * 应用 / 摘掉优惠码 —— 父组件去问服务端要新的报价
   *
   * 传空串 = 摘掉。
   */
  onApplyCoupon: (code: string) => void;
  /** 提交 —— 父组件负责算支撑 + 上传 + 建单 */
  onSubmit: (values: PrintServiceOrderValues) => void;
  /** 收起表单 */
  onCancel: () => void;
  /**
   * 「点下单之前」那一块 —— 报价弹窗把**预估报价**塞这里(2026-12-09)
   *
   * 位置在「打印须知」之后、提交 / 取消按钮**之前**:用户看完表单和总额,
   * 再点提交。访客(还没登录、没有表单)那条路由弹窗自己摆在登录框下面。
   */
  beforeActions?: ReactNode;
  /**
   * 外壳的 className —— 2026-11-09
   *
   * 默认是一张**卡片**(以前展开在工作台下面)。现在这张表单住在**报价弹窗**
   * 里(`print-service-quote-dialog.tsx`),弹窗自己就是一层壳,再套一张
   * 带边框的卡片会变成「框里套框」—— 所以那边传的是去掉边框的 className。
   */
  className?: string;
  /**
   * 表单头上那个总额要不要摆 —— 2026-11-09
   *
   * **默认摆**。报价弹窗里传 `false` —— 弹窗上方那块**预估报价**已经摆着
   * 同一个数(应付净额 = 报价合计 − 服务端算的优惠),两个大字号金额摞在
   * 一屏里,用户会以为算了两遍。
   */
  showTotal?: boolean;
};

export function PrintServiceOrderForm({
  quote,
  rates,
  deliveryTier,
  onDeliveryTierChange,
  quantity,
  onQuantityChange,
  shippingOption,
  onShippingOptionChange,
  shippingFees,
  addresses,
  addressId,
  onAddressChange,
  user,
  modelName,
  phase,
  uploadPercent,
  error,
  channel,
  onChannelChange,
  couponCode,
  coupon,
  couponError,
  onApplyCoupon,
  onSubmit,
  onCancel,
  beforeActions,
  className = "mt-6 rounded-xl border border-border bg-card p-5 shadow-sm",
  showTotal = true,
}: PrintServiceOrderFormProps) {
  const t = useTranslations("PrintQuote");

  // 称呼预填账号名(用户可以改),邮箱用账号邮箱且**不可改** ——
  // 服务端也只认账号邮箱,这里只是让用户看清工单会发到哪。
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState("");
  const [note, setNote] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  /**
   * 优惠码输入框里的内容(2026-11-08)
   *
   * **只是输入框里的字** —— 真正的码在父组件那儿(`couponCode`),折扣是
   * 服务端算的。点「应用」才把它交上去。
   */
  const [couponInput, setCouponInput] = useState(couponCode ?? "");
  /**
   * 件数输入框里的内容(2026-11-17)
   *
   * **是字符串,不是数字** —— 用户敲到一半(把「1」改成「12」)的时候,直接
   * 把数字绑上去会把「1」夹回最小值,数字根本改不了。跟仓库里那个「数字
   * 输入框存字符串,失焦时归一化」是同一套做法。
   */
  const [quantityInput, setQuantityInput] = useState(String(quantity));

  // 父组件改了件数(重新报价后归位等)→ 输入框跟着走。
  // 输入框里那个数(夹过)跟父组件一样 ⇒ **保留用户正在敲的那串**;
  // 不一样(比如用户敲了「0」,夹完是 1)⇒ 保留草稿,失焦时再归一化。
  useEffect(() => {
    setQuantityInput((prev) => {
      const parsed = Number(prev);
      if (prev.trim() !== "" && Number.isFinite(parsed)) {
        const clamped = Math.min(
          Math.max(Math.trunc(parsed), MIN_QUANTITY),
          MAX_QUANTITY
        );
        if (clamped === quantity) return prev;
      }
      return String(quantity);
    });
  }, [quantity]);

  const busy = phase !== "idle";

  // 下单前该读的几份 —— 打印须知 / 设计规范 / 下单提示 / 售后
  const policies = [
    { href: "/legal/print-notice", label: t("order.policyPrintNotice") },
    { href: "/legal/design-spec", label: t("order.policyDesignSpec") },
    { href: "/legal/print-order-notice", label: t("order.policyOrderNotice") },
    { href: "/legal/after-sales", label: t("order.policyAfterSales") },
  ] as const;

  /**
   * 报价小计 —— 加价的基数
   *
   * 交期加价按**小计**的比例收(不是合计 —— 拿合计当基数就是「加价里套加
   * 价」)。小计 = 合计 − 交期加价 **− 运费**。
   *
   * ⚠️ **运费必须一起扣掉**(2026-11-17 修)—— 引擎的加价基数只有三项:
   * `克重费 + 后处理费 + 支撑加价`。运费是「寄出去要钱」,不是「干活要钱」
   * —— 拿它当加价的基数就是**运费也加急一次**,**多收钱**。
   *
   * 扣掉运费之后小计跟交期档位无关(运费不随加急变)⇒ 切档位时这个数不动,
   * 跟引擎算出来的那一份一致。
   */
  const subtotalCents = quote
    ? quote.totalPriceCents - quote.deliveryFeeCents - quote.shippingFeeCents
    : null;

  /**
   * 应付净额(2026-11-08)
   *
   * 报价合计 − 优惠。**折扣是服务端算的**(`coupon.discountCents`),
   * 客户端只做这一个减法 —— 减的是服务端给的数,不是自己算的价。
   */
  const couponDiscountCents = coupon?.discountCents ?? 0;
  const payableCents = quote
    ? Math.max(0, quote.totalPriceCents - couponDiscountCents)
    : null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;

    if (!name.trim()) {
      setFieldError(t("order.errors.name"));
      return;
    }
    if (!addressId) {
      setFieldError(t("order.errors.address"));
      return;
    }
    setFieldError(null);
    onSubmit({
      contactName: name.trim(),
      contactPhone: phone.trim(),
      note: note.trim(),
      addressId,
      deliveryTier,
      channel,
      couponCode: couponCode ?? "",
      quantity,
      shippingOption,
    });
  };

  return (
    <form onSubmit={handleSubmit} className={className}>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-foreground">
            {t("order.formTitle")}
          </h3>
          <p className="mt-1 text-xs text-muted-foreground">
            {t("order.formSubtitle")}
          </p>
        </div>
        {quote && showTotal && (
          <div className="text-right">
            <p className="text-[11px] text-muted-foreground">
              {t("quote.total")}
            </p>
            <p className="font-mono text-lg font-semibold text-foreground">
              {formatCents(payableCents ?? quote.totalPriceCents)}
            </p>
            {couponDiscountCents > 0 ? (
              <p className="font-mono text-[11px] text-muted-foreground">
                {t("coupon.row")} -{formatCents(couponDiscountCents)}
              </p>
            ) : null}
          </div>
        )}
      </div>

      {/*
        优惠码(2026-11-08)—— **就地展开,不开弹窗**
        - 输入框 + 「应用」/「去掉」
        - 服务端算好的折扣 / 用不了的原因,直接摆在下面
      */}
      <div className="mb-4 rounded-lg border border-border bg-muted/40 p-3">
        <label
          htmlFor="pq-coupon"
          className="mb-1.5 block text-xs font-medium text-foreground"
        >
          {t("coupon.label")}
        </label>
        <div className="flex gap-2">
          <input
            id="pq-coupon"
            type="text"
            value={couponInput}
            onChange={(e) => setCouponInput(e.target.value)}
            maxLength={64}
            disabled={busy}
            placeholder={t("coupon.placeholder")}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm uppercase outline-none transition-colors focus:border-foreground disabled:bg-muted/40"
          />
          {couponCode ? (
            <button
              type="button"
              onClick={() => {
                setCouponInput("");
                onApplyCoupon("");
              }}
              disabled={busy}
              className="shrink-0 rounded-md border border-border px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted/40 disabled:opacity-50"
            >
              {t("coupon.remove")}
            </button>
          ) : null}
          <button
            type="button"
            onClick={() => onApplyCoupon(couponInput)}
            disabled={busy || !couponInput.trim()}
            className="shrink-0 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {t("coupon.apply")}
          </button>
        </div>
        {couponError ? (
          <p className="mt-1.5 text-[11px] text-destructive">
            {t(`coupon.errors.${couponError}`)}
          </p>
        ) : coupon ? (
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {t("coupon.applied", { code: coupon.code })}
            {coupon.discountCents > 0
              ? ` · ${t("coupon.row")} -${formatCents(coupon.discountCents)}`
              : ""}
          </p>
        ) : (
          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {t("coupon.hint")}
          </p>
        )}
      </div>

      {/* 模型文件 —— 让用户看清楚要上传的是什么 */}
      <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-border bg-muted/40 p-3">
        <Package className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-foreground">
            {modelName}
          </p>
          <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
            {t("order.modelUploadHint")}
          </p>
        </div>
      </div>

      {/*
        打印件数(2026-11-17)—— 工作室的原话「同一模型打印多件」
        **按件的活**乘 N(克重 / 后处理 / 支撑),**按单的活**不乘(运费)。
      */}
      <div className="mb-4">
        <div className="flex items-baseline justify-between gap-2">
          <label
            htmlFor="pq-quantity"
            className="text-xs font-medium text-foreground"
          >
            {t("quantity.label")}
          </label>
          <span className="text-[10px] text-muted-foreground">
            {t("quantity.hint")}
          </span>
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <input
            id="pq-quantity"
            type="number"
            inputMode="numeric"
            min={MIN_QUANTITY}
            max={MAX_QUANTITY}
            step={1}
            value={quantityInput}
            onChange={(e) => {
              const raw = e.target.value;
              setQuantityInput(raw);
              // 敲到一半(空的 / "-")不推 —— 那样服务端会拿到一个非法值
              const parsed = Number(raw);
              if (raw.trim() === "" || !Number.isFinite(parsed)) return;
              onQuantityChange(
                Math.min(
                  Math.max(Math.trunc(parsed), MIN_QUANTITY),
                  MAX_QUANTITY
                )
              );
            }}
            onBlur={() => {
              const parsed = Number(quantityInput);
              const normalized =
                quantityInput.trim() === "" || !Number.isFinite(parsed)
                  ? quantity
                  : Math.min(
                      Math.max(Math.trunc(parsed), MIN_QUANTITY),
                      MAX_QUANTITY
                    );
              setQuantityInput(String(normalized));
              onQuantityChange(normalized);
            }}
            disabled={busy}
            className="w-24 rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-foreground disabled:bg-muted/40"
          />
          <span className="text-xs text-muted-foreground">
            {t("quantity.unit")}
          </span>
        </div>
      </div>

      {/* 交期 —— 三档的加价直接摆出来,用户确认的是「这个交期、这个价」 */}
      {rates && (
        <div className="mb-4">
          <DeliveryTierPicker
            value={deliveryTier}
            rates={rates}
            subtotalCents={subtotalCents}
            onChange={onDeliveryTierChange}
            disabled={busy}
          />
        </div>
      )}

      {/*
        配送方式(2026-11-17)—— 三档运费直接摆出来
        **跟交期是两个正交的轴**:加急不改变运费,空运也不改变加急费。
      */}
      {shippingFees && (
        <div className="mb-4">
          <ShippingOptionPicker
            value={shippingOption}
            fees={shippingFees}
            onChange={onShippingOptionChange}
            disabled={busy}
          />
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <Field id="pq-name" label={t("order.name")} required>
          <input
            id="pq-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={60}
            disabled={busy}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-foreground disabled:bg-muted/40"
          />
        </Field>

        <Field id="pq-email" label={t("order.email")}>
          <div className="relative">
            <input
              id="pq-email"
              type="email"
              value={user.email}
              readOnly
              disabled={busy}
              className="w-full rounded-md border border-border bg-muted/40 px-3 py-2 pr-9 text-sm text-muted-foreground outline-none"
            />
            <Lock
              aria-hidden
              className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">
            {t("order.emailLockedHint")}
          </p>
        </Field>

        <Field id="pq-phone" label={t("order.phone")}>
          <input
            id="pq-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            maxLength={40}
            disabled={busy}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-foreground disabled:bg-muted/40"
          />
        </Field>

        <Field id="pq-note" label={t("order.note")}>
          <input
            id="pq-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            disabled={busy}
            placeholder={t("order.notePlaceholder")}
            className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus:border-foreground disabled:bg-muted/40"
          />
        </Field>
      </div>

      {/* 收货地址 —— 必填,归属校验在服务端数据层 */}
      <div className="mt-5">
        <p className="mb-2 text-xs font-medium text-foreground">
          {t("order.addressLabel")}
          <span className="ml-0.5 text-destructive">*</span>
        </p>
        <AddressSection
          addresses={addresses}
          value={addressId}
          onChange={onAddressChange}
        />
      </div>

      {(fieldError || error) && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-destructive">
          <AlertCircle className="mt-px size-3.5 shrink-0" />
          {fieldError ?? error}
        </p>
      )}

      {/* 支付方式 —— 没配好的通道不显示 */}
      <PaymentChannelPicker
        value={channel}
        onChange={onChannelChange}
        disabled={busy}
      />

      {/* 下单前的须知 —— 打印服务的硬性要求,不合规的模型会被退回来返工 */}
      <div className="mt-5 rounded-lg border border-amber-200 bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-900">
        <p className="flex items-start gap-1.5">
          <ShieldAlert className="mt-px size-3.5 shrink-0" />
          <span>{t("order.policyNotice")}</span>
        </p>
        <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 pl-5">
          {policies.map((policy) => (
            <Link
              key={policy.href}
              href={policy.href}
              className="underline underline-offset-2 hover:no-underline"
            >
              {policy.label}
            </Link>
          ))}
        </p>
      </div>

      {/* 「点下单之前」那一块 —— 报价弹窗把预估报价塞在这里(2026-12-09) */}
      {beforeActions ? <div className="mt-4">{beforeActions}</div> : null}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={busy || !quote}
          className="inline-flex items-center gap-2 rounded-md bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
        >
          {phase === "submitting" ? (
            <>
              <Loader2 className="size-4 animate-spin" />
              {t("order.submitting")}
              {uploadPercent != null ? ` ${uploadPercent}%` : ""}
            </>
          ) : (
            <>
              <Package className="size-4" />
              {t("order.submit")}
            </>
          )}
        </button>
        <button
          type="button"
          onClick={onCancel}
          disabled={busy}
          className="rounded-md border border-border px-4 py-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted/40 disabled:opacity-50"
        >
          {t("order.cancel")}
        </button>
        <p className="text-[11px] text-muted-foreground">
          {t("order.payHint")}
        </p>
      </div>
    </form>
  );
}

/**
 * 带标签的表单字段
 *
 * label 用 `htmlFor` 显式关联输入框(而不是把 input 塞进 label 里)——
 * 读屏软件认的是显式关联,点标签也能聚焦。
 */
function Field({
  id,
  label,
  required,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="block">
      <label
        htmlFor={id}
        className="mb-1.5 block text-xs font-medium text-muted-foreground"
      >
        {label}
        {required && <span className="ml-0.5 text-destructive">*</span>}
      </label>
      {children}
    </div>
  );
}
