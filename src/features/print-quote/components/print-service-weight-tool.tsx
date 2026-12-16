"use client";

/**
 * 打印前工作台 —— `/tools/workbench`
 *
 * ## 它是打印服务的**第一步**
 *
 * 工作室的流程(2026-11-09 改):
 *
 *   /tools/workbench(量重量的工具,公开)
 *     → 量好 → 左栏底部固定条上点「报价」
 *     → 弹窗:服务端算的预估价 + 下单表单
 *     → 提交 → 服务端重算报价 + 建工单
 *     → 跳 `/account/print-orders/{orderNo}` —— 钱在那儿付
 *
 * 报价台(`/quote`)2026-11-06 整页删掉 —— 它跟工具页用的是**同一个**克重
 * 计算器,重复了一份「报价 + 交期 + 下单」的下单控件。
 *
 * ## 打印服务**不进商城购物袋**(2026-11-08)
 *
 * 工作室的原话:**「不要放入购物车,放在这里 account/print-orders」**。
 *
 * 商城购物袋只装**目录商品**;打印服务是**另一条线**:工单自己建、自己收款。
 * 2026-11-08 之前那一版是「打印服务并进商城购物袋」—— 那条路整个退回去了。
 *
 * | 页面 | 是什么 | 出口 |
 * |---|---|---|
 * | `/tools/workbench` | **工具**:只算不存;区域内一颗「报价」按钮 | 点「报价」→ 弹窗里填单 → 提交 |
 * | `/account/print-orders` | **我的打印订单**:工单列表 | 详情页付款 / 看进度 |
 *
 * ## 两条边界照旧
 *
 * - **工具页不自己算价** —— 价格是服务端算的,工具页只出几何
 * - **模型不上传** —— 上传是**提交订单**的一部分,不是量重量的副产品
 *
 * ## 访客可以先量(2026-11-16)
 *
 * 工作室的要求:**「用户不登陆也可以使用工具检测模型、克重等等,但是用户
 * 点击报价下单需要引导用户登录」**。
 *
 * - **检查 / 克重 / 预估报价** —— 不用登录(访客可见计价由后台
 *   `/admin/print-pricing` 的开关管着)
 * - **下单** —— 要账号(工单挂在账号名下,模型落到用户自己的 R2 分区)
 *
 * 登录在报价弹窗里**就地**完成 —— 不是整页跳转 ⇒ **量好的模型不会丢**。
 * 详见 `print-service-inline-sign-in.tsx`。
 *
 * ## 为什么在商城路由组里
 *
 * `/tools/workbench` 在 `(marketing-atelier)` 下 —— 那一组挂着商城头部。
 * 工具页自己不卖东西,但商城里能一键跳过去量。
 */

import {
  DEFAULT_DELIVERY_TIER,
  type DeliveryTierId,
} from "@mooncoda/print-tool-core/quote/delivery-tier";
import type { ClientPrintConfig } from "@mooncoda/print-tool-core/quote/pricing-settings";
import {
  DEFAULT_SHIPPING_OPTION,
  type ShippingOptionId,
} from "@mooncoda/print-tool-core/quote/shipping-option";
import { Receipt } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { AddressView } from "@/features/address/types";
import { PricingCalculator } from "@/features/pricing/components/pricing-calculator";
import type {
  EnsureSupportFn,
  PricingModelPayload,
} from "@/features/pricing/components/pricing-calculator-types";
import type { PrintServiceOrderValues } from "@/features/print-quote/components/print-service-order-form";
import { PrintServiceQuoteDialog } from "@/features/print-quote/components/print-service-quote-dialog";
import { printOrderErrorMessageKey } from "@/features/print-quote/lib/print-order-error";
import type { PrintQuoteInput } from "@/features/print-quote/lib/quote-types";
import { computeModelUploadCacheKey } from "@/features/print-quote/lib/upload-cache";
import {
  type PrintModelAssets,
  type UploadedModelFile,
  uploadModelFile,
} from "@/features/print-quote/lib/upload-model";
import {
  PRINT_ASSET_CONTENT_TYPES,
  PRINT_MODEL_CONTENT_TYPE,
} from "@/features/print-quote/lib/upload-limits";
import { createPrintModelAssets } from "@/features/print-quote/lib/upload-materials";
import {
  exportRotatedObj,
  prepareModelPackage,
} from "@/features/pricing/lib/obj-exporter";
import {
  RequestError,
  toRequestError,
} from "@/features/shared/lib/request-error";
import { useRouter } from "@/i18n/routing";

export function PrintServiceWeightTool({
  isLoggedIn,
  signInUrl,
  clientConfig,
  addresses,
  user,
}: {
  /** 登录了吗 —— 没登录不能建工单(工单要挂在账号名下) */
  isLoggedIn: boolean;
  /** 登录链接(带 callbackUrl,登录完回到工具页) */
  signInUrl: string;
  /**
   * 生效中的打印定价设置(密度 / 支撑几何)
   *
   * **访客改不了** —— 由页面的 RSC 从后台 `/admin/print-pricing` 读出来
   * (兜底 `PRINT_*` 环境变量)传下来。工具页的克重是本地算的,价格一律
   * 服务端算(这张配置里没有单价 / 后处理 / 阈值 / 交期比例)。
   */
  clientConfig: ClientPrintConfig;
  /** 地址簿(服务端查好传进来)—— 下单要选收货地址 */
  addresses: AddressView[];
  /** 当前用户 —— 称呼预填,邮箱只读展示 */
  user: { name: string; email: string };
}) {
  const t = useTranslations("PrintQuote");
  const locale = useLocale();
  const router = useRouter();

  /**
   * 当前量着的模型 —— 提交订单时要按它打包上传
   *
   * 计算器在两种场合都会抛这个:模型换了几何变了(缩放改了)都会更新。
   */
  const [model, setModel] = useState<PricingModelPayload | null>(null);

  /**
   * 当前几何 + 支撑 —— 服务端按这组数重算报价
   *
   * 计算器本地算出来的(体积 / 表面积 / 尺寸 / 支撑克重),**不是价格**。
   * 价格一律服务端算(见 `print-quote/lib/quote-server.ts`)。
   */
  const [input, setInput] = useState<PrintQuoteInput | null>(null);

  /* ------------------------------------------------------------------ */
  /*  下单状态                                                            */
  /* ------------------------------------------------------------------ */

  /**
   * 报价弹窗开着没有 —— 2026-11-09
   *
   * 「报价」那颗按钮在**工作台区域内**(左栏底部的固定条上,两个视角都在)——
   * 点一下弹这个窗,弹窗里是服务端算的预估价 + 下单表单。
   */
  const [quoteOpen, setQuoteOpen] = useState(false);

  /** 交期档位 —— 默认标准档,加价由服务端按比例算 */
  const [deliveryTier, setDeliveryTier] = useState<DeliveryTierId>(
    DEFAULT_DELIVERY_TIER
  );

  /**
   * 打印件数(2026-11-17)
   *
   * 工作室的原话「同一模型打印多件」—— 克重费 / 后处理费 / 支撑加价按件放大,
   * **运费不乘**(按单收)。
   */
  const [quantity, setQuantity] = useState(1);

  /**
   * 配送方式(2026-11-17)
   *
   * 默认**顺丰到付**(¥0)—— 工作室写在最前面的那一档。
   */
  const [shippingOption, setShippingOption] = useState<ShippingOptionId>(
    DEFAULT_SHIPPING_OPTION
  );

  /** 选中的收货地址 */
  const [addressId, setAddressId] = useState<string | null>(
    addresses[0]?.id ?? null
  );

  /**
   * 地址自动选中(2026-11-16)
   *
   * 访客在报价弹窗里**就地登录**之后,页面那层的 RSC 会重跑一遍 ⇒
   * 地址簿**这时候才到**(`addresses` 从空变成有值)。而 `addressId` 是本
   * 组件的 state —— 它的初始值 `addresses[0]?.id ?? null` 是在「还是访客」
   * 的时候算的 ⇒ null。
   *
   * 不补这一下的话:登录完了表单里「收货地址」是空的,用户以为地址簿里没有
   * 地址,其实**有**,只是没选中。
   */
  useEffect(() => {
    if (addressId) return;
    const first = addresses[0]?.id;
    if (first) setAddressId(first);
  }, [addresses, addressId]);

  /** 选中的收款通道 —— null = 让服务端挑第一个「开放了而且配好了」的 */
  const [channel, setChannel] = useState<string | null>(null);

  /** 提交进度 / 上一次失败的话 */
  const [phase, setPhase] = useState<"idle" | "submitting">("idle");
  const [error, setError] = useState<string | null>(null);
  /** 分片上传进度(0-100)—— null = 没在传 */
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);

  const handleModelChange = useCallback(
    (payload: PricingModelPayload | null) => {
      setModel(payload);
      uploadCacheRef.current = null;
    },
    []
  );

  const handleQuoteInput = useCallback((next: PrintQuoteInput | null) => {
    setInput(next);
  }, []);

  /**
   * 「按当前姿态算支撑」的入口 —— 提交订单之前要 await 它
   *
   * 支撑**按当前尺寸与姿态自动算**(2026-11-10 改的):模型一焊好就算一次,
   * 改尺寸 / 转姿态之后防抖 400ms 再算一次。所以正常情况下这里拿到的是
   * **现成的**那份。
   *
   * 但提交订单**必须**带上支撑克重 —— 服务端按它重算报价,少了它支撑费会
   * 算成 0(收少了钱)。所以这里仍然 await 一次:计算器那边有**新鲜**的
   * (尺寸 + 姿态的缓存键对得上)就直接给现成的,没有就现算一次。
   *
   * 拿不到就**不提交**(见 `handleSubmit`)。
   */
  const ensureSupportRef = useRef<EnsureSupportFn | null>(null);
  const handleEnsureSupport = useCallback((ensure: EnsureSupportFn) => {
    ensureSupportRef.current = ensure;
  }, []);
  const ensureSupport = useCallback(async () => {
    return (await ensureSupportRef.current?.()) ?? null;
  }, []);

  /**
   * **上传结果缓存**(2026-11-16)
   *
   * ## 为什么要有
   *
   * 建单幂等(服务端那层)挡住了「建出两张工单」,但**上传**在它**前面**:
   *
   * ```
   * 点提交 → ① 打包模型 → ② 直传 R2 → ③ POST /api/print-orders
   * ```
   *
   * ② 每次都产生**一个新的 R2 对象** ⇒ 重复提交(网络卡了重试 / 手抖双击)
   * 会**上传好几次**,前几次传上去的对象**留在桶里没人管**。
   *
   * 而工作室的桶**锁着对象**(`ObjectLockedByBucketPolicy` ⇒ 删不掉)⇒
   * 孤儿文件**永久留在桶里**。⇒ 要**尽量不产生**。
   *
   * ## 缓存什么
   *
   * 上传**结果**(`publicUrl` / `objectKey` / `size` / `fileName`),**不是**
   * 那个预签名 PUT URL —— 签名 10 分钟就过期,而 `publicUrl` 是**永久**地址
   * ⇒ 缓存不会因为签名过期而失效。
   *
   * ## 键 = 「这份 zip 的内容」的指纹
   *
   * 见 `print-quote/lib/upload-cache.ts`(纯函数,能进 unit project 跑单测)。
   * 换模型 / 改尺寸 ⇒ 键变 ⇒ 重新上传;**只是重试** ⇒ 键没变 ⇒ 复用。
   */
  const uploadCacheRef = useRef<{
    key: string;
    result: UploadedModelFile;
  } | null>(null);

  /** 每次提交冻结模型、尺寸、MTL、原始贴图字节；上传失败重试复用同一批资产。 */
  const createModelAssets = useCallback(async (
    payload: PricingModelPayload
  ): Promise<PrintModelAssets> => {
    if (payload.model.sourceMesh) {
      // PLY 保留原有二进制懒加载路径，不构造 OBJ 文本。
      return { cacheKey: "", publish: async (progress) => {
        const result = await uploadModelFile(payload, progress);
        return { url: result.url, objectKey: result.objectKey, size: result.size, fileName: result.fileName, storage: result.storage };
      } };
    }
    const objText = exportRotatedObj(
      payload.model.objText,
      { rotX: 0, rotY: 0, rotZ: 0 },
      { scaleX: payload.scales[0], scaleY: payload.scales[1], scaleZ: payload.scales[2] }
    );
    const pkg = prepareModelPackage(
      objText,
      payload.model.mtlText,
      payload.model.textureBlobs,
      payload.model.objFileName,
      payload.model.mtlFileName
    );
    return createPrintModelAssets(
      Object.entries(pkg.entries).map(([name, blob]) => ({ name, blob })),
      `${payload.model.name || "model"}.odm`,
      {
        uploadBlob: async (blob, name, progress) => {
          const ext = name.split(".").pop()?.toLowerCase() ?? "";
          const contentType = Object.hasOwn(PRINT_ASSET_CONTENT_TYPES, ext)
            ? PRINT_ASSET_CONTENT_TYPES[ext]
            : PRINT_MODEL_CONTENT_TYPE;
          const response = await fetch("/api/print-orders/upload-url", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fileName: name, size: blob.size, contentType }),
          });
          const body = await response.json().catch(() => null);
          if (!response.ok) throw toRequestError(body, response.status);
          if (body?.mode === "single" && body.uploadUrl) {
            const put = await fetch(body.uploadUrl, { method: "PUT", headers: body.headers, body: blob });
            if (!put.ok) throw new RequestError(`上传模型失败：HTTP ${put.status}`, put.status);
            progress?.(blob.size, blob.size);
            return { url: body.publicUrl, objectKey: body.objectKey, size: blob.size, fileName: name, storage: body.storage };
          }
          if (body?.mode === "multipart" && body.uploadId && Array.isArray(body.parts) && body.parts.length > 0 && (body.storage === "r2" || body.storage === "nas")) {
            let done = 0;
            let cursor = 0;
            const uploadPart = async () => {
              for (;;) {
                const part = body.parts[cursor++];
                if (!part) return;
                if (!part.url || !Number.isInteger(part.partNumber) || !Number.isInteger(part.start) || !Number.isInteger(part.size)
                  || part.partNumber < 1 || part.start < 0 || part.size < 1 || part.start + part.size > blob.size) {
                  throw new RequestError("上传分片签名不完整", 500);
                }
                for (let attempt = 1; attempt <= 3; attempt++) {
                  const res = await fetch(part.url, {
                    method: "PUT",
                    headers: { "Content-Type": PRINT_MODEL_CONTENT_TYPE },
                    body: blob.slice(part.start, part.start + part.size),
                  });
                  if (res.ok) break;
                  if (attempt === 3 || (res.status >= 400 && res.status < 500 && ![408, 429].includes(res.status))) {
                    throw new RequestError(`模型分片上传失败：HTTP ${res.status}`, res.status);
                  }
                }
                done += part.size;
                progress?.(done, blob.size);
              }
            };
            await Promise.all(Array.from({ length: Math.min(3, body.parts.length) }, () => uploadPart()));
            const complete = await fetch("/api/print-orders/upload-complete", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ storage: body.storage, objectKey: body.objectKey, uploadId: body.uploadId }),
            });
            const result = await complete.json().catch(() => null);
            if (!complete.ok) throw toRequestError(result, complete.status);
            if (body.storage === "nas" || result?.status === "transferring") {
              const deadline = Date.now() + 30 * 60 * 1000;
              while (Date.now() < deadline) {
                await new Promise((resolve) => setTimeout(resolve, 2000));
                const statusResponse = await fetch(`/api/print-orders/upload-status?uploadId=${encodeURIComponent(body.uploadId)}`);
                const statusBody = await statusResponse.json().catch(() => null);
                if (!statusResponse.ok) throw toRequestError(statusBody, statusResponse.status);
                if (statusBody?.status === "done" && statusBody.publicUrl) {
                  progress?.(blob.size, blob.size);
                  return { url: statusBody.publicUrl, objectKey: body.objectKey, size: statusBody.size ?? blob.size, fileName: name, storage: "nas" };
                }
                if (statusBody?.status === "failed") throw new RequestError(statusBody.error ?? "转存 NAS 失败", 502);
              }
              throw new RequestError("转存 NAS 超时", 504);
            }
            progress?.(blob.size, blob.size);
            return { url: result?.publicUrl ?? body.publicUrl ?? "", objectKey: result?.objectKey ?? body.objectKey, size: result?.size ?? blob.size, fileName: name, storage: "r2" };
          }
          throw new RequestError("服务端没有返回上传计划", 500);
        },
      }
    );
  }, []);

  /**
   * 打包 + 直传 R2 —— **同一个模型不传第二遍**
   *
   * ⚠️ 命中缓存时**不会**再走一遍「打包 ⇒ 问预签名 ⇒ PUT」⇒ 不会产生
   * 第二个 R2 对象。
   */
  const uploadModelFileCached = useCallback(
    async (
      payload: PricingModelPayload,
      onProgress?: (uploadedBytes: number, totalBytes: number) => void
    ): Promise<UploadedModelFile> => {
      const assets = await createModelAssets(payload);
      const key = computeModelUploadCacheKey(payload, assets);
      const cached = uploadCacheRef.current;
      if (cached && cached.key === key) return cached.result;

      const result = await uploadModelFile(payload, onProgress, assets);
      uploadCacheRef.current = { key: computeModelUploadCacheKey(payload, assets), result };
      return result;
    },
    [createModelAssets]
  );

  /**
   * 提交订单
   *
   * 四步:① 算支撑 → ② 打包模型直传 R2 → ③ 服务端重算报价 + 建工单
   * → ④ 跳工单详情页(钱在那儿付)。
   *
   * **服务端重算** —— 客户端带来的价一律不信(工具页本来就不算价,这里传的
   * 只是几何)。
   */
  const handleSubmit = useCallback(
    async (values: PrintServiceOrderValues) => {
      if (!model) {
        setError(t("entry.errors.noModel"));
        return;
      }
      setError(null);
      setPhase("submitting");

      try {
        /**
         * 支撑克重 —— 服务端重算报价要这个数
         *
         * 支撑按当前尺寸与姿态自动算(2026-11-10),但用户完全可能刚拖完
         * 尺寸滑块就点了提交(防抖还没到)。这里 await 一次 —— 计算器那边
         * 有新鲜的直接给现成的,没有就现算一次。
         *
         * **算不出来就不提交** —— 宁可让用户重试一次,也不能收少了钱。
         */
        const fresh = await ensureSupport();
        if (!fresh) {
          setError(t("printOrder.errors.supportUnavailable"));
          setPhase("idle");
          return;
        }

        // 模型文件在这里才离开浏览器 —— 量重量的过程一个字节都没传
        // (重试时**不重传** —— 同一个模型复用上一次的上传结果,不留孤儿文件)
        setUploadPercent(0);
        const uploaded = await uploadModelFileCached(model, (done, total) => {
          setUploadPercent(total > 0 ? Math.min(100, Math.round((done / total) * 100)) : null);
        });
        setUploadPercent(null);

        const response = await fetch("/api/print-orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            quote: {
              ...fresh,
              deliveryTier: values.deliveryTier,
              // 件数 + 配送方式(2026-11-17)—— 价由服务端按这两项重算,
              // 客户端报上来的数一律不信
              quantity: values.quantity,
              shippingOption: values.shippingOption,
            },
            modelFileName: uploaded.fileName,
            objectKey: uploaded.objectKey,
            modelUrl: uploaded.url,
            modelSizeBytes: uploaded.size,
            // 文件落在哪(r2 / nas)—— 服务端按它校验归属与存在性
            storage: uploaded.storage,
            contactName: values.contactName,
            contactPhone: values.contactPhone || null,
            note: values.note || null,
            addressId: values.addressId,
            locale,
            channel: values.channel,
            // 优惠码 —— 只传**码**,折扣由服务端算(见 `evaluateCoupon`)
            couponCode: values.couponCode || null,
          }),
        });

        if (!response.ok) {
          const body = await response.json().catch(() => null);
          // 带上 code —— 界面据此摆具体的话(「收货地址不存在」而不是
          // 「请稍后重试」)
          throw toRequestError(body, response.status);
        }

        const created = (await response.json()) as { orderNo: string };
        // 跳工单详情页 —— 付款入口在那儿(工单自己收款)
        router.push(`/account/print-orders/${created.orderNo}`);
      } catch (err) {
        console.error("[PrintOrder] 提交打印订单失败", err);
        setUploadPercent(null);
        setError(describeFailure(err, t));
        setPhase("idle");
      }
    },
    [model, ensureSupport, uploadModelFileCached, locale, router, t]
  );

  return (
    <>
      {/*
        **三个模式都开**(2026-11-14)

        2026-11-10 只留了「上传」这一个 —— 那时候的理由是「手动尺寸对打印服务
        是死路」(手动模式没有模型文件,而打印工单必须把模型上传到 R2),
        「批量克重」是另一个工具。工作室 2026-11-14 把三个标签要回去了:
        「tools/workbench 工具页面先显示之前的 tab,上传模型计算 / 手动估算 /
        批量报价和之前的 ui」。

        ⇒ **不传 `modes`** —— 默认就是三个全开(`Mode = "upload" | "manual" |
        "batch"`)。

        ⚠️ **手动 / 批量两栏没有下单出口** —— `quoteActionSlot` 只挂在上传模式
        那一块(`ModelSettingsPanel` 的 `primaryAction` 插槽)。那两栏是
        「量重量的工具」,不是「下单的入口」—— 工单还是得先上传一个模型。
      */}
      <PricingCalculator
        showChrome={false}
        clientConfig={clientConfig}
        onModelChange={handleModelChange}
        onQuoteInput={handleQuoteInput}
        onEnsureSupport={handleEnsureSupport}
        quoteActionSlot={<QuoteButton onClick={() => setQuoteOpen(true)} />}
      />

      {/*
        报价弹窗 —— 预估价 + 下单表单都在里面(2026-11-09)

        报价 / 交期比例 / 优惠码的结果**住在弹窗里** —— 外面不留一份旧的,
        免得弹窗里摆着上一次的价。
      */}
      <PrintServiceQuoteDialog
        open={quoteOpen}
        onOpenChange={(next) => {
          setQuoteOpen(next);
          if (!next) setError(null);
        }}
        input={input}
        deliveryTier={deliveryTier}
        onDeliveryTierChange={setDeliveryTier}
        quantity={quantity}
        onQuantityChange={setQuantity}
        shippingOption={shippingOption}
        onShippingOptionChange={setShippingOption}
        addresses={addresses}
        addressId={addressId}
        onAddressChange={setAddressId}
        user={user}
        modelName={model?.model?.name ?? ""}
        phase={phase}
        error={error}
        uploadPercent={uploadPercent}
        channel={channel}
        onChannelChange={setChannel}
        isLoggedIn={isLoggedIn}
        signInUrl={signInUrl}
        onSubmit={handleSubmit}
      />
    </>
  );
}

/**
 * 「报价」那颗按钮 —— **左栏底部的固定条**上的主 CTA(2026-11-10)
 *
 * ## 为什么它长这样
 *
 * 工作室点了名的第一件事就是**「主出口被埋」**:这颗按钮以前挂在视口底下
 * 那条浮层药丸的**尾巴**上,跟「显示贴图」「重置视角」挤在一起,还是个
 * 不起眼的小白按钮 —— 一眼看不出它是这个工具唯一的出口。
 *
 * 现在它搬到**左栏底部的固定条**(两个视角都在,切 tab 不消失),整行宽、
 * 琥珀底 —— 一眼就找得到。
 *
 * 以前这一块是右栏一整列(288px 的「提交打印订单」卡片)—— 那一列把 3D 视口
 * 挤到只剩 ~500px(工作室的原话:「把预览区挤到了左边」)。
 *
 * ## 行为一个字没改
 *
 * 点开还是那个报价弹窗。弹窗里**未登录时摆就地登录**(工单要挂在账号
 * 名下),但**预估价照样看得见** —— 访客可见计价是后台 `/admin/print-pricing`
 * 的开关管着的,别在出口上把它掐掉。
 *
 * 2026-11-16:访客**可以先量** —— 检查 / 克重 / 预估报价都不用登录。登录是
 * 在**点「报价」之后**、在弹窗里**就地**完成的(不是整页跳转)⇒ 量好的模型
 * 还在内存里,不用重来。
 */
function QuoteButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("PrintQuote");

  return (
    <button
      type="button"
      onClick={onClick}
      title={t("entry.quoteTitle")}
      className="flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-zinc-950 shadow-sm transition-colors hover:bg-amber-400 active:bg-amber-600"
    >
      <Receipt className="size-4" />
      {t("entry.quote")}
    </button>
  );
}

/**
 * 把一次失败变成一句**用户看得懂**的话
 *
 * 服务端的失败都带稳定的 code —— 认得就摆具体的,认不出才退回笼统那句。
 * 映射表在 `print-quote/lib/print-order-error.ts`(纯文件,有单测守着)。
 *
 * 真实原因永远留在 console 里(`console.error`)—— 服务端的原始报错可能
 * 带着表结构这类内部信息,不该直接摆给访客。
 */
function describeFailure(err: unknown, t: (key: string) => string): string {
  const key = printOrderErrorMessageKey(err);
  if (key) return t(key);
  return t("printOrder.errors.addFailed");
}
