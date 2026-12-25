/**
 * CustomWorkshop —— 1:1 移植自 atelier custom-workshop.tsx
 *
 * 4 阶段:Upload → Style → Configure → Review
 *  - Upload:drag-drop / click 上传图片,验证 image/* + ≤10MB
 *  - Style:选尺寸 + 选 AI 风格(Original / Q-Version / Anime / Watercolor /
 *    Line Art / Realistic),点风格只选中,底栏 CTA 统一提交,
 *    调 /api/store/ai/transform(委托 lingting/wellapi),返回 R2 URL
 *  - Configure:选材质(按 productType 过滤)
 *    + 配件(底座 / 玻璃罩 / 皮套 / 编织绳)+ 刻字(按型号能力开合)+ 加急 + 数量
 *  - Review:Before/After 对比 + spec 摘要 + 服务端定价 + Add to Bag
 *
 * 适配差异:
 *  - useCartStore → useStorefrontModal + useCart
 *  - /api/ai/transform → /api/store/ai/transform(委托 lingting,输出 R2 URL)
 *  - /api/pricing/calculate → /api/store/pricing/calculate
 *  - addItem → useCart.addLineItem.mutate
 *  - 中文化文案 + CNY
 *  - 用 shadcn Dialog 而非 raw framer-motion
 *
 * 服务端定价权威:cart 存 server 算的 unitPriceCents,client 不自己算。
 *
 * ── 2026-11-02 规格屏改版 ──────────────────────────────────────────
 *  - 左预览图 / 右规格(桌面端并排,手机端上下)
 *  - 尺寸 chip 改胶囊 + 选中态填色,第二行显示英寸(不再显示尺寸加价)
 *  - 默认选中「标准款」(product.defaultSizeCm),不再是列表第一项
 *  - 材质只有一种时内联展示,不再占半格空网格
 *  - 新增配件选择器(按 product.accessoryGroups,组内单选)
 *  - 新增加急开关(+¥15,发货天数减半)
 *  - 刻字输入框按 product.canEngrave 开合(手办 / 冰箱贴不刻字)
 *  - 数量 / 单价 / 合计 / CTA 收进底部固定条,规格区独立滚动
 *
 * ── 2026-12-22 尺寸移回规格步骤 ──────────────────────────────────────
 * 第 2 步改名「风格」并去掉尺寸选择与「当前组合」卡片;尺寸选择放进
 * 第 3 步「规格」。规格步骤顶部仍保留风格摘要 + 「修改」回跳第 2 步。
 *
 * ── 2026-11-02 尺寸与风格前置 ──────────────────────────────────────
 * 用户诉求:「上传图片后选择尺寸和风格,风格不应该和原图放在一起」。
 *
 *  - 第 2 步改名「尺寸与风格」:尺寸从第 3 步搬上来,跟风格一屏选完
 *  - 原图从「左半屏大图」退成一行小缩略图条(缩略图 + 文件名 + 换一张),
 *    不再和风格网格并排 —— 风格网格现在占满整宽
 *  - 风格从竖排列表改成 2/3 列卡片网格(色卡 + 名字 + 预计耗时)
 *  - 点风格**只选中**,不再立刻发 AI 请求(18–35s);底栏 CTA 统一提交
 *  - CTA 三态:生成预览 / 重新生成预览 / 继续
 *
 * 关键不变式:**能进第 3 步 ⟺ 有预览图,且 previewStyleId === aiStyle.id**。
 * 「进第 3 步」的唯一入口是第 2 步的 CTA(stepper 只允许往回点),
 * CTA 按 styleStale 分支,所以图和风格 id 永远配对,不会写错购物袋。
 *
 * ── 2026-11-02 生图要登录 ───────────────────────────────────────────
 * `/api/store/ai/transform` 现在缺会话一律 401。入口(商品卡 / 品类层 /
 * 详情页 / 快速预览)在开工作台之前就拦一道(`use-require-sign-in.ts`),
 * 这里再兜一层底:发请求前看会话、收到 401 也送登录页。
 */

"use client";

import {
  Check,
  History,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  Sparkles,
  Upload,
  Wand2,
  X,
  Zap,
  ZoomIn,
} from "lucide-react";
import * as React from "react";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";
import { Link, useRouter } from "@/i18n/routing";
import { useSession } from "@/lib/auth/client";
import { formatCents } from "@/lib/money";

import { useAtelierContainer } from "../hooks/use-atelier-container";
import { useCart, useCartUi } from "../hooks/use-cart";
import { useSignInUrl } from "../hooks/use-require-sign-in";
import { useStorefrontModal } from "../hooks/use-storefront-modal";
import {
  figureAxisOptions,
  filterStylesByType,
  findFigureStyleByAxes,
  parseFigureStyleAxes,
} from "../lib/figure-matrix";
import {
  ImageNormalizeError,
  normalizeUploadImage,
} from "../lib/image-normalize";
import { PRICING_CONSTANTS } from "../lib/pricing-constants";
import { formatInches, formatSizeWithInches } from "../lib/size-format";
import type {
  AccessoryGroup,
  AiStyle,
  CustomizationSpec,
  PricingResult,
  StorefrontProduct,
} from "../types";

type Phase = "upload" | "style" | "configure" | "review";

/**
 * 取某个类型下的第一个风格(2026-12-22)
 *
 * 类型切换 ⇒ 必须换风格 id ⇒ 预览自动作废(`styleStale`)。
 * 类型只有一种 / 风格没有类型归属时,退回列表第一个。
 */
function pickStyleForType(
  product: StorefrontProduct,
  type: string | null
): AiStyle | null {
  if (!type) return product.aiStyles[0] ?? null;
  return (
    product.aiStyles.find((style) => style.figureType === type) ??
    product.aiStyles[0] ??
    null
  );
}

/**
 * 「类型 + 风格 + 款式」三层定位到一个风格(2026-12-22)
 *
 * 两层选择器(风格 / 款式)加上商品内的类型选择器,
 * 三者一起决定最终那一张效果模板(`MASK_MX_<4位码>`)⇒
 * **不需要为任何新组合写 AI 风格 / 提示词**。
 *
 * 找不到精确组合(理论上不会发生 —— 矩阵是完整的)⇒ 退回该类型下的第一个。
 */
function resolveFigureStyle(
  product: StorefrontProduct,
  type: string | null,
  art: string | null,
  theme: string | null
): AiStyle | null {
  return findFigureStyleByAxes(product.aiStyles, { type, art, theme });
}

/**
 * 从选中的风格反推「风格 / 款式」两层当前值
 *
 * 回写是为了保证 chip 高亮跟真正生效的那张图永远一致 ——
 * 万一某层组合不存在(老数据 / 自定义 id),回退到的风格也得把 UI 拉回来。
 */
function axesOfStyle(style: AiStyle | null): {
  art: string | null;
  theme: string | null;
} {
  const parsed = style ? parseFigureStyleAxes(style.id) : null;
  return {
    art: parsed?.art ?? null,
    theme: parsed?.theme ?? null,
  };
}

interface TransformResponse {
  previewImageUrl: string;
  originalImageUrl: string;
  aiStyleId: string;
  estimatedLatencyMs: number;
  /** apimart 异步任务：提交后先回 processing + taskId，客户端轮询 */
  status?: "processing" | "completed";
  taskId?: string;
  model?: string;
  /** 轮询/失败时的提示 */
  message?: string;
}

interface PricingResponse {
  pricing: PricingResult;
}

const STEPS: { id: Phase; label: string; num: string }[] = [
  // 生图流程:先选风格,再上传照片(2026-12-25)
  { id: "style", label: "风格", num: "01" },
  { id: "upload", label: "上传", num: "02" },
  { id: "configure", label: "规格", num: "03" },
  { id: "review", label: "确认", num: "04" },
];

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB
const ENGRAVING_MAX_LENGTH = 30;
const MAX_QUANTITY = 100;

/** 刻字输入的防抖 —— 每敲一个字都打一次定价接口没必要 */
const ENGRAVING_DEBOUNCE_MS = 300;

/**
 * AI 预览轮询（2026-12-09 改 apimart 异步）
 *
 * 上游（apimart）只回 task_id，实测 4~5 分钟出图 ⇒ 前端 3 秒一轮、最多 8 分钟。
 * 超时/失败都抛错，由 `handleTransform` 统一提示。
 */
const TRANSFORM_POLL_INTERVAL_MS = 3000;
const TRANSFORM_POLL_TIMEOUT_MS = 8 * 60 * 1000;

/**
 * 2026-12-16：反代 / 网关超时回的是 **HTML 504/502**（`<html> <h1>…`），
 * 直接 `res.json()` 会抛 `Unexpected token '<'` —— 用户只看到一串乱码。
 * 这里先看 content-type 再读：不是 JSON 就返回 null，由调用方按「服务繁忙」
 * 或「本轮轮询失败，下一轮重试」处理。
 */
async function readJsonSafely<T>(
  res: Response
): Promise<{ data: T | null; text: string }> {
  const raw = await res.text().catch(() => "");
  const contentType = res.headers.get("content-type") ?? "";
  const looksJson =
    contentType.toLowerCase().includes("json") ||
    raw.trimStart().startsWith("{") ||
    raw.trimStart().startsWith("[");
  if (!looksJson) return { data: null, text: raw };
  try {
    return { data: JSON.parse(raw) as T, text: raw };
  } catch {
    return { data: null, text: raw };
  }
}

/**
 * 把上传图来源转成 transform 接口要的 data URL
 *
 * 上传步骤产出的本来就是 data URL；从「我的 AI 预览 · 继续定制」恢复时
 * `uploadedImage` 是 R2 上的原图地址 —— 用户回退到风格步重新生成预览时，
 * 先把原图取回来转成 data URL 再提交。
 */
async function imageSourceToDataUrl(src: string): Promise<string> {
  if (src.startsWith("data:")) return src;
  const res = await fetch(src);
  if (!res.ok) throw new Error("读取原图失败，请重新上传图片");
  const blob = await res.blob();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("读取原图失败，请重新上传图片"));
    reader.readAsDataURL(blob);
  });
}

/** 规格区的小节标题 */
function SpecLabel({ children }: { children: React.ReactNode }) {
  return (
    <span className="text-[11px] uppercase tracking-[0.16em] font-medium block mb-2">
      {children}
    </span>
  );
}

export function CustomWorkshop() {
  const { toast } = useToast();
  const product = useStorefrontModal((s) => s.customizeProduct);
  const customizeResume = useStorefrontModal((s) => s.customizeResume);
  const setCustomize = useStorefrontModal((s) => s.setCustomize);
  const openCart = useCartUi((s) => s.openCart);
  const { addLineItem } = useCart();
  // 2026-11-02:生图要登录 —— 兜底闸门。进工作台的入口已经拦了一道
  // (use-require-sign-in),这里防的是「会话过期」和「入口放行时 session 还在
  // pending 没查完」这两种漏网情况。
  const { data: session, isPending: sessionPending } = useSession();
  const router = useRouter();
  const signInUrl = useSignInUrl();
  // portal 指回 .atelier-root —— 否则工作台落在 atelier 的 token 子树外,
  // 配色和圆角退回全站默认主题(见 use-atelier-container.ts)
  const container = useAtelierContainer();

  const [phase, setPhase] = React.useState<Phase>("upload");
  const [uploadedImage, setUploadedImage] = React.useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = React.useState<string | null>(null);
  const [originalImageUrl, setOriginalImageUrl] = React.useState<string | null>(
    null
  );
  const [isDragging, setIsDragging] = React.useState(false);
  /** 点击图片放大预览(lightbox) */
  const [zoomImage, setZoomImage] = React.useState<string | null>(null);
  const [aiStyle, setAiStyle] = React.useState<AiStyle | null>(null);
  /**
   * 当前选中的**类型**(2026-12-22)
   *
   * 类型是商品内的选择项(单人 / 双人 / 一人一宠 / 宠物),不再单独当商品。
   * 切类型 ⇒ 风格列表换一组 ⇒ 风格 id 变 ⇒ 预览自动作废。
   */
  const [selectedFigureType, setSelectedFigureType] = React.useState<
    string | null
  >(null);
  /**
   * 当前选中的**风格**(画风:写实 / Q版)与**款式**(主题:生日 / 职业 / …)
   *
   * 2026-12-22:商品内的 AI 风格区从「64 个卡片平铺」拆成两层选择器 ——
   * 上面选风格(画风),下面选款式(主题),再叠上商品内的类型,
   * 三层一起定位到唯一的效果模板 ⇒ 不用新写任何 AI 风格。
   */
  const [selectedFigureArt, setSelectedFigureArt] = React.useState<
    string | null
  >(null);
  const [selectedFigureTheme, setSelectedFigureTheme] = React.useState<
    string | null
  >(null);
  /**
   * 当前预览图是用哪个风格生成的 —— 用户换风格后靠它判断预览是否过期。
   * 只存 id:风格字典是静态的,id 够用。
   */
  const [previewStyleId, setPreviewStyleId] = React.useState<string | null>(
    null
  );
  // 文件名不再显示(2026-12-22) —— setter 仍留给 handleFile 记录
  const [, setUploadedFileName] = React.useState<string | null>(null);
  const [isTransforming, setIsTransforming] = React.useState(false);
  const [transformError, setTransformError] = React.useState<string | null>(
    null
  );

  const [selectedMaterialId, setSelectedMaterialId] = React.useState<
    string | null
  >(null);
  const [selectedSizeId, setSelectedSizeId] = React.useState<string | null>(
    null
  );
  /** 选中的配件变体 id(组内单选、组间可多选) */
  const [selectedAccessoryIds, setSelectedAccessoryIds] = React.useState<
    string[]
  >([]);
  const [engraving, setEngraving] = React.useState("");
  const [debouncedEngraving, setDebouncedEngraving] = React.useState("");
  const [rushOrder, setRushOrder] = React.useState(false);
  const [qty, setQty] = React.useState(1);

  const [pricing, setPricing] = React.useState<PricingResult | null>(null);
  const [pricingLoading, setPricingLoading] = React.useState(false);
  const [pricingError, setPricingError] = React.useState<string | null>(null);

  const fileInputRef = React.useRef<HTMLInputElement>(null);
  /**
   * transform 请求序号 —— 生成途中关掉弹窗再开别的商品时,旧响应回来会把
   * 上一个商品的预览写进当前状态。发请求前自增,回来时对不上就丢弃。
   */
  const transformSeqRef = React.useRef(0);

  // 配件数组当依赖会每次渲染都变引用 —— 用 join 出来的字符串当 key
  const accessoryKey = selectedAccessoryIds.join("|");

  /** 有没有可用的预览图(原图 + 风格图都在 R2 上) */
  const hasPreview = Boolean(previewUrl && originalImageUrl);
  /**
   * 预览是用别的风格生成的 —— 用户换了风格但还没重新生成。
   * 换图时 previewUrl 被清空 → hasPreview 为 false → 这里的 false,
   * 所以「换图」和「换风格」两种失效共用这一个布尔量,不用第二个 flag。
   */
  const styleStale = hasPreview && previewStyleId !== aiStyle?.id;

  /**
   * 当前类型下能选的风格(2026-12-22)
   *
   * 没有类型(非手办商品)⇒ 就是全部风格,行为跟以前一样。
   */
  const visibleStyles = product
    ? filterStylesByType(product.aiStyles, selectedFigureType)
    : [];

  /**
   * 「风格」「款式」两层可选项(2026-12-22)
   *
   * 手办商品 ⇒ 从风格清单里解出来(切类型 ⇒ 两层选项一起换)。
   * 非手办商品 ⇒ 两层都是空数组 ⇒ 走老的平铺列表。
   */
  const figureAxes = React.useMemo(
    () =>
      product
        ? figureAxisOptions(product.aiStyles, selectedFigureType)
        : { arts: [], themes: [] },
    [product, selectedFigureType]
  );

  /**
   * 切换类型(2026-12-22)
   *
   * 切类型 ⇒ 换风格 id ⇒ `previewStyleId !== aiStyle.id`
   * ⇒ `styleStale` 为 true ⇒ 旧预览作废,用户必须重新生成。
   */
  const handleFigureTypeChange = (typeKey: string) => {
    if (!product) return;
    setSelectedFigureType(typeKey);
    const next = resolveFigureStyle(
      product,
      typeKey,
      selectedFigureArt,
      selectedFigureTheme
    );
    setAiStyle(next);
    const axes = axesOfStyle(next);
    setSelectedFigureArt(axes.art);
    setSelectedFigureTheme(axes.theme);
  };

  /**
   * 切换「风格」(写实 / Q版)(2026-12-22)
   *
   * 换风格 id ⇒ 旧预览作废(同切类型)。
   */
  const handleFigureArtChange = (artKey: string) => {
    if (!product) return;
    const next = resolveFigureStyle(
      product,
      selectedFigureType,
      artKey,
      selectedFigureTheme
    );
    setAiStyle(next);
    const axes = axesOfStyle(next);
    setSelectedFigureArt(axes.art ?? artKey);
    setSelectedFigureTheme(axes.theme);
  };

  /**
   * 切换「款式」(生日 / 职业 / 婚礼 …)(2026-12-22)
   */
  const handleFigureThemeChange = (themeKey: string) => {
    if (!product) return;
    const next = resolveFigureStyle(
      product,
      selectedFigureType,
      selectedFigureArt,
      themeKey
    );
    setAiStyle(next);
    const axes = axesOfStyle(next);
    setSelectedFigureArt(axes.art);
    setSelectedFigureTheme(axes.theme ?? themeKey);
  };

  /**
   * 某个步骤现在能不能进 —— stepper 点击和 CTA 都看它。
   *
   * 「规格」「确认」要求**预览图和当前风格对得上**,所以用户在第 2 步
   * 改了风格又没重新生成时,stepper 上的「03 规格」点不动:必须先重生成。
   */
  const stepReachable = (id: Phase): boolean => {
    // 风格、上传都可以先看/先选 —— 风格不需要先有图
    if (id === "style" || id === "upload") return true;
    return hasPreview && previewStyleId === aiStyle?.id;
  };

  // 初始化/重置:打开新 product 时
  React.useEffect(() => {
    if (!product) return;
    // 类型默认取第一个(手办有 4 种;其他商品没有 figureTypes ⇒ null)
    const firstType = product.figureTypes?.[0]?.key ?? null;
    // 默认选中「标准款」,不是列表第一项 —— 以前默认 4cm,跟文案说的
    // 8cm / 12cm 标准款对不上,用户一进来看到的价就是错的
    const defaultSize =
      product.sizes.find((s) => s.cm === product.defaultSizeCm) ??
      product.sizes[0];

    // 从「我的 AI 预览 · 继续定制」进来 —— 原图 / 预览图 / 风格都在记录里,
    // 直接恢复到「规格」步骤(选尺寸 / 配件等),不用重新上传和生成。
    if (customizeResume) {
      const resumedStyle =
        (customizeResume.styleId
          ? product.aiStyles.find(
              (style) => style.id === customizeResume.styleId
            )
          : undefined) ?? pickStyleForType(product, firstType);
      const resumedType = resumedStyle?.figureType ?? firstType;
      setSelectedFigureType(resumedType);
      setAiStyle(resumedStyle);
      // 「风格 / 款式」两层从恢复的风格反推(2026-12-22)
      const resumedAxes = axesOfStyle(resumedStyle);
      setSelectedFigureArt(resumedAxes.art);
      setSelectedFigureTheme(resumedAxes.theme);
      setTransformError(null);
      // 作废在飞的 transform —— 上一个商品的响应回来不能写进当前状态
      transformSeqRef.current += 1;
      setUploadedImage(customizeResume.uploadedImage);
      setUploadedFileName(null);
      setPreviewUrl(customizeResume.previewImageUrl);
      setOriginalImageUrl(customizeResume.originalImageUrl);
      setPreviewStyleId(customizeResume.styleId ?? resumedStyle?.id ?? null);
      setSelectedMaterialId(product.materials[0]?.id ?? null);
      setSelectedSizeId(defaultSize?.id ?? null);
      setSelectedAccessoryIds([]);
      setEngraving("");
      setDebouncedEngraving("");
      setRushOrder(false);
      setQty(1);
      setPricing(null);
      setPricingError(null);
      const styleMatches =
        Boolean(resumedStyle) &&
        (!customizeResume.styleId ||
          customizeResume.styleId === resumedStyle?.id);
      setPhase(styleMatches ? "configure" : "style");
      return;
    }

    setPhase("style");
    setUploadedImage(null);
    setUploadedFileName(null);
    setPreviewUrl(null);
    setOriginalImageUrl(null);
    setPreviewStyleId(null);
    setSelectedFigureType(firstType);
    const initialStyle = pickStyleForType(product, firstType);
    setAiStyle(initialStyle);
    // 「风格 / 款式」两层从选中的风格反推(2026-12-22)
    const initialAxes = axesOfStyle(initialStyle);
    setSelectedFigureArt(initialAxes.art);
    setSelectedFigureTheme(initialAxes.theme);
    setTransformError(null);
    // 作废在飞的 transform —— 上一个商品的响应回来不能写进当前状态
    transformSeqRef.current += 1;
    setSelectedMaterialId(product.materials[0]?.id ?? null);
    setSelectedSizeId(defaultSize?.id ?? null);
    setSelectedAccessoryIds([]);
    setEngraving("");
    setDebouncedEngraving("");
    setRushOrder(false);
    setQty(1);
    setPricing(null);
    setPricingError(null);
  }, [product, customizeResume]);

  // 刻字防抖:输入框每敲一下都触发定价请求,300ms 内的输入合并成一次
  React.useEffect(() => {
    const timer = setTimeout(
      () => setDebouncedEngraving(engraving),
      ENGRAVING_DEBOUNCE_MS
    );
    return () => clearTimeout(timer);
  }, [engraving]);

  // 尺寸变了,配不上的配件(玻璃罩按尺寸限定)自动摘掉
  React.useEffect(() => {
    if (!product || !selectedSizeId) return;
    const cm = product.sizes.find((s) => s.id === selectedSizeId)?.cm;
    if (cm == null) return;
    setSelectedAccessoryIds((prev) => {
      const next = prev.filter((id) => {
        const variant = product.accessoryGroups
          .flatMap((g) => g.variants)
          .find((v) => v.id === id);
        if (!variant) return false;
        return (
          variant.appliesToSizesCm.length === 0 ||
          variant.appliesToSizesCm.includes(cm)
        );
      });
      return next.length === prev.length ? prev : next;
    });
  }, [product, selectedSizeId]);

  // 调 pricing(进入 configure/review 时,spec 变化时也重算)
  React.useEffect(() => {
    if (!product) return;
    if (phase !== "configure" && phase !== "review") return;
    if (
      !selectedMaterialId ||
      !selectedSizeId ||
      !aiStyle ||
      !previewUrl ||
      !originalImageUrl
    ) {
      return;
    }
    // 防御:预览是旧风格生成的,aiStyle 却是新风格 —— 这种组合不该出现
    // (进第 3 步的唯一入口是第 2 步 CTA,CTA 保证两者一致),但真出现了
    // 就别拿它去算价,免得报一个用户看不懂的价
    if (previewStyleId !== aiStyle.id) return;

    const spec: CustomizationSpec = {
      productId: product.id,
      productHandle: product.handle,
      productTypeCode: product.productTypeCode,
      materialId: selectedMaterialId,
      sizeId: selectedSizeId,
      aiStyleId: aiStyle.id,
      engravingText: debouncedEngraving,
      rushOrder,
      accessoryVariantIds: accessoryKey ? accessoryKey.split("|") : [],
      quantity: qty,
      previewImageUrl: previewUrl,
      originalImageUrl,
    };

    let cancelled = false;
    setPricingLoading(true);
    setPricingError(null);

    fetch("/api/store/pricing/calculate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(spec),
    })
      .then(async (r) => {
        if (!r.ok) {
          const body = await r.json().catch(() => ({}));
          throw new Error(body?.message ?? `HTTP ${r.status}`);
        }
        return r.json() as Promise<PricingResponse>;
      })
      .then((data) => {
        if (cancelled) return;
        setPricing(data.pricing);
      })
      .catch((err: Error) => {
        if (cancelled) return;
        setPricingError(err.message);
        setPricing(null);
      })
      .finally(() => {
        if (!cancelled) setPricingLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    product,
    phase,
    selectedMaterialId,
    selectedSizeId,
    aiStyle,
    debouncedEngraving,
    rushOrder,
    accessoryKey,
    qty,
    previewUrl,
    originalImageUrl,
    previewStyleId,
  ]);

  /* --------------------------- File handlers --------------------------- */

  /** 清空一切跟「图」有关的 state —— 换图时调用 */
  const resetPreview = React.useCallback(() => {
    setPreviewUrl(null);
    setOriginalImageUrl(null);
    setPreviewStyleId(null);
    setTransformError(null);
  }, []);

  const handleFile = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      toast({
        title: "请上传图片",
        description: "支持 JPG / PNG / WebP",
        variant: "destructive",
      });
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      toast({
        title: "图片过大",
        description: "请上传 10MB 以内的图片",
        variant: "destructive",
      });
      return;
    }
    // 换图 = 在飞的 transform 立刻作废。它回来时会写 previewUrl /
    // originalImageUrl,那是**上一张图**的 R2 URL,留着会跟新图配错对
    // (原图 URL 也会指向旧照片)。序号对不上 → 响应被丢弃。
    transformSeqRef.current += 1;
    setIsTransforming(false);

    /**
     * 格式归一化（2026-12-22）—— 服务端只收 png/jpeg/jpg/webp，
     * 而 iPhone 的 HEIC / GIF / AVIF 会被服务端正则拒掉，回一句
     * 「imageDataUrl 必须 data URL …」的误导性 400。
     * 这里先转成 JPEG（或原样放行），再送。
     */
    let normalized: File = file;
    try {
      const result = await normalizeUploadImage(file);
      normalized = result.file;
    } catch (err) {
      toast({
        title: "图片格式不支持",
        description:
          err instanceof ImageNormalizeError
            ? err.userMessage
            : "请上传 JPG / PNG / WebP 图片",
        variant: "destructive",
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = (e) => {
      const result = e.target?.result as string;
      setUploadedImage(result);
      setUploadedFileName(normalized.name);
      // 换图 = 旧预览作废。旧 previewUrl / originalImageUrl 是上一张图的
      // R2 URL,留着会跟新图配错对(原图 URL 也会指向旧照片)。
      resetPreview();
      // 选完风格再上传照片:上传完停在本步(下方固定条点「生成预览」)
      setPhase("upload");
    };
    reader.readAsDataURL(normalized);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) handleFile(file);
  };

  /* --------------------------- Transform handlers --------------------------- */

  /**
   * 跑一次 AI 风格转换(用当前选中的风格)。返回是否成功。
   *
   * 注意这里**不再 setPhase("configure")** —— 前进只允许从第 2 步的 CTA 发生,
   * 保证「进第 3 步」这个动作一定经过 styleStale 判定。
   */
  const handleTransform = async (): Promise<boolean> => {
    if (!uploadedImage || !aiStyle) return false;
    const style = aiStyle;

    // 2026-11-02:生图要登录。会话已经查完且没有用户 → 直接送登录页,
    // 免得白跑一趟(照片还在内存里,登录后回来再传一次不现实,所以留在原地)
    if (!sessionPending && !session?.user) {
      toast({
        title: "请先登录",
        description: "登录后即可继续生成预览",
      });
      router.push(signInUrl);
      return false;
    }

    const seq = ++transformSeqRef.current;
    const startedAtMs = Date.now();
    setIsTransforming(true);
    setTransformError(null);

    try {
      const imageDataUrl = await imageSourceToDataUrl(uploadedImage);
      const res = await fetch("/api/store/ai/transform", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageDataUrl,
          aiStyleId: style.id,
          productTypeCode: product?.productTypeCode ?? "R",
          // 2026-12-09：自定义风格不在全局字典里，服务端要按 handle 找这件
          // 商品的 styles 才认得出来
          ...(product?.handle ? { productHandle: product.handle } : {}),
          // 这个风格配了效果模板（写实 / Q版 各一个）就用它；没配退到商品默认模板
          ...((style.maskId ?? product?.maskId)
            ? { maskId: style.maskId ?? product?.maskId }
            : {}),
        }),
      });

      // 401 = 会话没了(过期 / 被登出)。不当普通错误处理 —— 抛出去会弹一个
      // 「AI 转换失败」的红色 toast,吓人且没用。
      if (res.status === 401) {
        toast({
          title: "请先登录",
          description: "登录状态已失效,重新登录后即可继续生成预览",
        });
        router.push(signInUrl);
        return false;
      }

      const parsedTransform = await readJsonSafely<TransformResponse>(res);
      if (!parsedTransform.data) {
        // 反代超时 / 网关错误回的 HTML —— 别把 `<html>` 抛给用户看
        throw new Error(
          res.status >= 500
            ? "服务繁忙，请稍后重试"
            : `AI 转换失败（${res.status || "网络异常"}）`
        );
      }
      let data = parsedTransform.data;
      if (!res.ok) {
        throw new Error(data?.message ?? "AI 转换失败");
      }

      // apimart 是异步任务（提交只回 taskId）—— 轮询到出图
      if (data.status === "processing" && data.taskId) {
        const taskId = data.taskId;
        const model = data.model ?? "apimart_gpt_image";
        const deadline = Date.now() + TRANSFORM_POLL_TIMEOUT_MS;
        let previewImageUrl: string | null = null;
        while (Date.now() < deadline) {
          await new Promise((resolve) =>
            setTimeout(resolve, TRANSFORM_POLL_INTERVAL_MS)
          );
          // 用户换了商品 / 又点了一次 —— 放弃这一轮
          if (seq !== transformSeqRef.current) return false;

          const pollRes = await fetch("/api/store/ai/transform/poll", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ taskId, model }),
          });
          const parsedPoll = await readJsonSafely<{
            status?: string;
            previewImageUrl?: string;
            error?: string;
          }>(pollRes);
          const pollData = parsedPoll.data;
          // 非 JSON（504/502 的 HTML 页）或 5xx —— 本轮当没问到，下一轮继续；
          // 以前 await res.json() 直接抛 Unexpected token '<' 把轮询打断
          if (!pollData) {
            if (pollRes.status === 401)
              throw new Error("登录状态已失效，请重新登录");
            continue;
          }
          if (pollData.status === "completed" && pollData.previewImageUrl) {
            previewImageUrl = pollData.previewImageUrl;
            break;
          }
          if (pollData.status === "failed") {
            throw new Error(pollData.error ?? "AI 生成失败");
          }
        }
        if (!previewImageUrl) throw new Error("生成超时，请重试");
        data = {
          ...data,
          previewImageUrl,
          status: "completed",
          estimatedLatencyMs: Date.now() - startedAtMs,
        };
      }

      // 已经有更新的请求了(或者用户换商品了)—— 丢弃这次响应
      if (seq !== transformSeqRef.current) return false;

      const result = data as TransformResponse;
      setPreviewUrl(result.previewImageUrl);
      setOriginalImageUrl(result.originalImageUrl);
      // 记下这张预览是哪个风格生成的 —— 后面换风格时靠它判 stale
      setPreviewStyleId(result.aiStyleId ?? style.id);

      toast({
        title:
          style.id === "ai_original" ? "原图保留" : `${style.name} 应用成功`,
        description:
          style.id === "ai_original"
            ? "未应用 AI 风格,保留原始照片"
            : "预览生成完成,已保存到「我的 AI 预览」",
      });
      return true;
    } catch (err) {
      if (seq !== transformSeqRef.current) return false;
      const msg = err instanceof Error ? err.message : "网络错误";
      setTransformError(msg);
      toast({
        title: "AI 转换失败",
        description: msg,
        variant: "destructive",
      });
      return false;
    } finally {
      if (seq === transformSeqRef.current) setIsTransforming(false);
    }
  };

  /**
   * 第 2 步底部 CTA —— 三态:
   *   没有预览        → 生成预览(跑一次 AI)
   *   有预览但风格变了 → 重新生成预览
   *   有预览且风格没变 → 直接进第 3 步,不重跑 AI
   */
  const handleStyleCta = async () => {
    if (!aiStyle) return;
    if (hasPreview && !styleStale) {
      setPhase("configure");
      return;
    }
    const ok = await handleTransform();
    if (ok) setPhase("configure");
  };

  /* --------------------------- Spec handlers --------------------------- */

  // 配件组内单选:再点一次同一个 = 取消;换一款 = 顶掉同组的那款
  const toggleAccessory = React.useCallback(
    (group: AccessoryGroup, variantId: string) => {
      setSelectedAccessoryIds((prev) => {
        if (prev.includes(variantId)) {
          return prev.filter((id) => id !== variantId);
        }
        const groupVariantIds = new Set(group.variants.map((v) => v.id));
        return [...prev.filter((id) => !groupVariantIds.has(id)), variantId];
      });
    },
    []
  );

  /* --------------------------- Add to cart --------------------------- */

  const handleAddToBag = async () => {
    if (!product || !pricing || !previewUrl || !originalImageUrl) return;
    if (!selectedMaterialId || !selectedSizeId || !aiStyle) return;
    // 防御:预览是旧风格生成的,id 却是新风格 —— 写进购物袋就是错的
    if (styleStale) {
      toast({
        title: "请先生成预览",
        description: "风格已变更,需要重新生成预览后才能加入购物袋",
        variant: "destructive",
      });
      return;
    }

    try {
      await addLineItem.mutateAsync({
        productId: product.id,
        spec: {
          productId: product.id,
          productHandle: product.handle,
          productTitle: product.title,
          productThumbnail: product.thumbnail,
          materialId: selectedMaterialId,
          sizeId: selectedSizeId,
          sizeCm: product.sizes.find((s) => s.id === selectedSizeId)?.cm ?? 0,
          aiStyleId: aiStyle.id,
          engravingText: engraving,
          rushOrder,
          accessoryVariantIds: selectedAccessoryIds,
          previewImage: previewUrl,
          originalImage: originalImageUrl,
        },
        quantity: qty,
      });

      toast({
        title: "已加入购物袋",
        description: `${product.title} × ${qty}`,
      });
      setCustomize(null);
      openCart();
    } catch (err) {
      toast({
        title: "加入购物袋失败",
        description: err instanceof Error ? err.message : "未知错误",
        variant: "destructive",
      });
    }
  };

  // 放大预览打开时：Esc 只关预览，不关整个工作台
  React.useEffect(() => {
    if (!zoomImage) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
        setZoomImage(null);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [zoomImage]);

  if (!product) return null;

  const selectedSizeCm =
    product.sizes.find((s) => s.id === selectedSizeId)?.cm ?? 0;
  const selectedAccessories = product.accessoryGroups
    .flatMap((g) => g.variants.map((v) => ({ group: g, variant: v })))
    .filter(({ variant }) => selectedAccessoryIds.includes(variant.id));

  /** 刻字有防抖 —— 输入还没算完价时,屏幕上的单价是旧的,先别让人点下一步 */
  const pricingStale = engraving !== debouncedEngraving;

  const previewCtaButton = (
    <Button
      size="lg"
      onClick={handleStyleCta}
      disabled={isTransforming || !aiStyle}
      className="rounded-full px-7"
      type="button"
    >
      {isTransforming ? (
        <>
          <Loader2 className="mr-2 size-4 animate-spin" />
          生成中...
        </>
      ) : hasPreview && !styleStale ? (
        "继续"
      ) : hasPreview ? (
        <>
          <RefreshCw className="mr-2 size-4" />
          重新生成预览
        </>
      ) : (
        <>
          <Wand2 className="mr-2 size-4" />
          生成预览
        </>
      )}
    </Button>
  );

  return (
    <Dialog
      open={Boolean(product)}
      onOpenChange={(open) => !open && setCustomize(null)}
    >
      <DialogContent
        portalContainer={container}
        showCloseButton={false}
        // 生图流程里误点外面会直接关掉弹窗并丢掉上传/生成进度 ——
        // 只允许右上角的关闭按钮关闭,遮罩/外部点击和 Esc 都不关。
        onInteractOutside={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => event.preventDefault()}
        // 定制流程是多步表单,正文自带说明,没有独立的 Description 节点。
        aria-describedby={undefined}
        className="w-full sm:max-w-5xl max-h-[94vh] sm:max-h-[90vh] p-0 overflow-hidden flex flex-col sm:rounded-2xl"
      >
        <DialogTitle className="sr-only">定制 {product.title}</DialogTitle>

        {/*
          文件 input 挂在 DialogContent 顶层,不埋在上传步的 dropzone 里 ——
          第 2 步的「换一张」要能复用同一个 input(埋进去的话那一步
          DOM 里根本没有这个节点,fileInputRef.current 是 null)。
          sr-only + absolute,不吃布局。
        */}
        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) handleFile(file);
            e.target.value = ""; // 重置,允许重选同一文件
          }}
        />

        {/* Header + stepper */}
        <div className="shrink-0 border-b bg-[var(--card)]">
          <div className="flex items-start justify-between gap-4 px-5 pt-5 pb-4 sm:px-7">
            <div className="min-w-0 flex-1">
              <p className="inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.22em] text-accent">
                <Sparkles className="size-3" />
                {product.typeLabel} · Custom Workshop
              </p>
              <h2 className="mt-1 truncate font-serif text-xl tracking-tight sm:text-2xl">
                {product.title}
              </h2>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {/* 不要求先上传图片 —— 生成记录入口在任何步骤都看得到 */}
              <Button
                asChild
                variant="ghost"
                size="sm"
                className="rounded-full text-xs text-muted-foreground hover:text-foreground"
              >
                <Link
                  href="/account/ai-previews"
                  onClick={() => setCustomize(null)}
                >
                  <History className="mr-1.5 size-3.5" />
                  查看生成记录
                </Link>
              </Button>
              <Button
                variant="ghost"
                size="icon"
                onClick={() => setCustomize(null)}
                aria-label="关闭"
                className="size-9 shrink-0 rounded-full border border-border/70 bg-background hover:bg-secondary"
                type="button"
              >
                <X className="size-4" />
              </Button>
            </div>
          </div>

          <div className="px-5 pb-4 sm:px-7">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 sm:gap-2.5">
              {STEPS.map((s, i) => {
                const active = phase === s.id;
                const reachable = stepReachable(s.id);
                const done =
                  STEPS.findIndex((x) => x.id === phase) > i && reachable;
                return (
                  <React.Fragment key={s.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (active || !reachable) return;
                        // 只允许往回点;往前只放行到「风格」——
                        // 第 1 步已经有图了就能直接跳过去选风格
                        const idx = STEPS.findIndex((x) => x.id === phase);
                        if (idx > i || s.id === "style" || s.id === "upload") {
                          setPhase(s.id);
                        }
                      }}
                      aria-current={active ? "step" : undefined}
                      className={`flex shrink-0 items-center gap-2 rounded-full py-1.5 pl-1.5 pr-3.5 text-xs font-medium tracking-wide transition-colors ${
                        active
                          ? "bg-foreground text-background shadow-sm"
                          : done
                            ? "bg-secondary text-foreground hover:bg-secondary/80"
                            : "text-muted-foreground hover:bg-secondary/60"
                      }`}
                    >
                      <span
                        className={`flex size-6 items-center justify-center rounded-full text-[10px] font-semibold transition-colors ${
                          active
                            ? "bg-background text-foreground"
                            : done
                              ? "bg-accent text-accent-foreground"
                              : "border border-border bg-background"
                        }`}
                      >
                        {done ? <Check className="size-3" /> : s.num}
                      </span>
                      {s.label}
                    </button>
                    {i < STEPS.length - 1 && (
                      <span
                        aria-hidden
                        className={`h-px w-4 shrink-0 transition-colors sm:w-8 ${
                          done ? "bg-accent/60" : "bg-border"
                        }`}
                      />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto bg-secondary/10">
          {phase === "upload" && (
            <div className="px-5 py-8 sm:px-8 sm:py-12">
              <div className="mx-auto max-w-2xl">
                <div className="mb-6 text-center">
                  <p className="eyebrow mb-2 text-accent">第 2 步 · 上传</p>
                  <h3 className="font-serif text-2xl tracking-tight sm:text-3xl">
                    上传你的照片
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted-foreground text-pretty">
                    已选风格：{aiStyle?.name ?? "—"}
                    。我们会基于这张照片生成定制效果图。
                  </p>
                </div>

                <button
                  type="button"
                  onDrop={handleDrop}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  className={`group relative w-full rounded-2xl border-2 border-dashed px-6 py-14 text-center transition-all ${
                    isDragging
                      ? "scale-[1.01] border-accent bg-accent/10"
                      : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/40"
                  }`}
                >
                  <span className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-secondary transition-colors group-hover:bg-accent/10">
                    <Upload className="size-7 text-muted-foreground transition-colors group-hover:text-accent" />
                  </span>
                  <span className="mb-2 block font-serif text-xl">
                    点击或拖拽图片到这里
                  </span>
                  <span className="block text-sm text-muted-foreground">
                    JPG / PNG / WebP · 10MB 以内 · 建议人像清晰、主体居中
                  </span>
                </button>

                <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
                  上传即表示你同意我们将图片用于 AI 风格转换与定制预览。
                </p>

                {/* 照片已就绪 —— 在下方固定条点「生成预览」 */}
                {uploadedImage && (
                  <div className="mt-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border bg-background p-3 sm:p-4">
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setZoomImage(uploadedImage)}
                        aria-label="查看大图"
                        className="group relative size-16 shrink-0 overflow-hidden rounded-xl bg-muted"
                      >
                        <img
                          src={uploadedImage}
                          alt="当前图片"
                          className="h-full w-full object-cover transition-transform group-hover:scale-105"
                        />
                        <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/35 group-hover:opacity-100">
                          <ZoomIn className="size-5" />
                        </span>
                      </button>
                      <div className="min-w-0">
                        <p className="text-sm font-medium">当前图片已就绪</p>
                        <p className="text-[11px] text-muted-foreground">
                          点击缩略图查看大图，确认后点下方「生成预览」
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {phase === "style" && (
            <div className="px-5 py-6 sm:px-8 sm:py-8">
              <div className="mx-auto max-w-3xl space-y-5">
                {/* ---------- 原图条(上传过后回看/换图时才显示) ---------- */}
                {uploadedImage && (
                  <div className="flex items-center gap-3 rounded-2xl border bg-background p-3 sm:p-4">
                    <button
                      type="button"
                      onClick={() => setZoomImage(uploadedImage)}
                      aria-label="查看原图大图"
                      className="group relative size-16 shrink-0 overflow-hidden rounded-xl bg-muted"
                    >
                      <img
                        src={uploadedImage}
                        alt="原图"
                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/35 group-hover:opacity-100">
                        <ZoomIn className="size-5" />
                      </span>
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium leading-tight">
                        原图已上传
                      </p>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        点击图片可查看大图 · 需要的话可以「换一张」
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => fileInputRef.current?.click()}
                      className="shrink-0 rounded-full"
                      type="button"
                    >
                      <Upload className="mr-1 size-3.5" />
                      换一张
                    </Button>
                  </div>
                )}

                {/* ---------- 类型(商品内的选择项,2026-12-22) ---------- */}
                {product.figureTypes && product.figureTypes.length > 1 && (
                  <section className="rounded-2xl border bg-background p-4 sm:p-5">
                    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                      <h3 className="text-sm font-medium">类型</h3>
                      <p className="text-[11px] text-muted-foreground">
                        选定类型后，下面的风格 / 款式会换成这一类型的专属组合。
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {product.figureTypes.map((type) => {
                        const active = selectedFigureType === type.key;
                        return (
                          <button
                            key={type.key}
                            type="button"
                            onClick={() => handleFigureTypeChange(type.key)}
                            aria-pressed={active}
                            disabled={isTransforming}
                            className={`rounded-full border px-4 py-2 text-sm transition-all disabled:opacity-50 ${
                              active
                                ? "border-foreground bg-foreground text-background shadow-sm"
                                : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/60"
                            }`}
                          >
                            {type.name}
                          </button>
                        );
                      })}
                    </div>
                  </section>
                )}

                {/* ---------- AI 风格(风格 / 款式 两层) ---------- */}
                <section className="rounded-2xl border bg-background p-4 sm:p-5">
                  <div className="mb-4 flex items-center gap-2">
                    <span className="flex size-7 items-center justify-center rounded-full bg-accent/10 text-accent">
                      <Sparkles className="size-4" />
                    </span>
                    <h3 className="text-sm font-medium">AI 风格</h3>
                    {figureAxes.arts.length > 0 ? (
                      <span className="text-[11px] text-muted-foreground">
                        {figureAxes.arts.length} 种风格 ·{" "}
                        {figureAxes.themes.length} 款款式
                      </span>
                    ) : (
                      visibleStyles.length > 0 && (
                        <span className="text-[11px] text-muted-foreground">
                          {visibleStyles.length} 种
                        </span>
                      )
                    )}
                  </div>

                  {figureAxes.arts.length > 0 ? (
                    <div className="space-y-5">
                      {/* 风格(画风) */}
                      <div>
                        <SpecLabel>风格</SpecLabel>
                        <div className="flex flex-wrap gap-2">
                          {figureAxes.arts.map((art) => {
                            const active = selectedFigureArt === art.key;
                            return (
                              <button
                                key={art.key}
                                type="button"
                                onClick={() => handleFigureArtChange(art.key)}
                                aria-pressed={active}
                                disabled={isTransforming}
                                className={`rounded-full border px-4 py-2 text-sm transition-all disabled:opacity-50 ${
                                  active
                                    ? "border-foreground bg-foreground text-background shadow-sm"
                                    : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/60"
                                }`}
                              >
                                {art.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                      {/* 款式(主题) */}
                      <div>
                        <SpecLabel>款式</SpecLabel>
                        <div className="flex flex-wrap gap-2">
                          {figureAxes.themes.map((theme) => {
                            const active = selectedFigureTheme === theme.key;
                            return (
                              <button
                                key={theme.key}
                                type="button"
                                onClick={() =>
                                  handleFigureThemeChange(theme.key)
                                }
                                aria-pressed={active}
                                disabled={isTransforming}
                                className={`rounded-full border px-4 py-2 text-sm transition-all disabled:opacity-50 ${
                                  active
                                    ? "border-foreground bg-foreground text-background shadow-sm"
                                    : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/60"
                                }`}
                              >
                                {theme.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  ) : (
                    /* 点风格**只选中**,不发请求 —— 底栏 CTA 统一提交。 */
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {visibleStyles.map((style) => {
                        const active = aiStyle?.id === style.id;
                        return (
                          <button
                            key={style.id}
                            type="button"
                            onClick={() => setAiStyle(style)}
                            aria-pressed={active}
                            disabled={isTransforming}
                            className={`flex flex-col items-start gap-2 rounded-xl border p-3 text-left transition-all disabled:opacity-50 ${
                              active
                                ? "border-foreground bg-secondary/60 shadow-sm"
                                : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/40"
                            }`}
                          >
                            <span className="flex w-full items-center gap-2">
                              <span
                                className="size-8 shrink-0 rounded-full ring-2 ring-background"
                                style={{ backgroundColor: style.swatch }}
                              />
                              {active && (
                                <Check className="ml-auto size-4 shrink-0 text-foreground" />
                              )}
                            </span>
                            <span className="text-sm font-medium leading-tight">
                              {style.name}
                            </span>
                            {style.id === "ai_original" && (
                              <span className="text-[11px] leading-tight text-muted-foreground">
                                不应用 AI
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {isTransforming && (
                    <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" />
                      AI 转换中...
                    </div>
                  )}
                  {transformError && (
                    <div className="mt-4 rounded-xl bg-destructive/10 p-3 text-sm text-destructive">
                      {transformError}
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => handleTransform()}
                        disabled={isTransforming}
                        className="ml-2"
                        type="button"
                      >
                        <RefreshCw className="mr-1 size-3" />
                        重试
                      </Button>
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {phase === "configure" && (
            <div className="px-5 py-6 sm:px-8 sm:py-8">
              <div className="mx-auto grid max-w-4xl gap-6 lg:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] lg:gap-8">
                {/* 左:预览图(桌面端 sticky,滚动规格时不跟着跑) */}
                <div className="self-start lg:sticky lg:top-6">
                  <p className="mb-2 text-[11px] font-medium uppercase tracking-[0.16em] text-accent">
                    定制预览
                  </p>
                  {previewUrl && (
                    <button
                      type="button"
                      onClick={() => setZoomImage(previewUrl)}
                      aria-label="查看预览大图"
                      className="group relative mx-auto block aspect-square w-full max-w-[280px] overflow-hidden rounded-2xl border bg-muted lg:max-w-none"
                    >
                      <img
                        src={previewUrl}
                        alt="预览"
                        className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]"
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/35 group-hover:opacity-100">
                        <ZoomIn className="size-6" />
                      </span>
                    </button>
                  )}
                  <p className="mt-2.5 text-center text-[11px] leading-relaxed text-muted-foreground lg:text-left">
                    预览是 AI
                    生成的效果图，实物以收到的为准。点击图片可放大查看。
                  </p>
                </div>

                {/* 右:规格 */}
                <div className="overflow-hidden rounded-2xl border bg-background">
                  {/* 尺寸 —— 2026-12-22:从第 2 步搬进规格步骤 */}
                  <section className="border-b border-border/70 p-4 sm:p-5">
                    <SpecLabel>尺寸</SpecLabel>
                    <div className="flex flex-wrap gap-2">
                      {product.sizes.map((size) => {
                        const active = selectedSizeId === size.id;
                        return (
                          <button
                            key={size.id}
                            type="button"
                            onClick={() => setSelectedSizeId(size.id)}
                            aria-pressed={active}
                            className={`min-w-[4.5rem] rounded-xl border px-3 py-2 text-center text-sm transition-all ${
                              active
                                ? "border-foreground bg-foreground text-background shadow-sm"
                                : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/60"
                            }`}
                          >
                            <span className="block font-medium leading-tight">
                              {size.cm}cm
                            </span>
                            <span
                              className={`mt-0.5 block text-[10px] leading-tight ${
                                active
                                  ? "text-background/70"
                                  : "text-muted-foreground"
                              }`}
                            >
                              {formatInches(size.cm)}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </section>

                  {/* 风格摘要 —— 改风格回第 2 步 */}
                  <section className="flex flex-wrap items-center gap-3 border-b border-border/70 p-4 sm:p-5">
                    <div className="flex items-center gap-2 text-sm">
                      <span className="text-muted-foreground">风格</span>
                      <span className="font-medium">{aiStyle?.name}</span>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPhase("style")}
                      className="ml-auto rounded-full"
                      type="button"
                    >
                      修改
                    </Button>
                  </section>

                  {/* 材质 —— 只有一种时内联,不留半格空网格 */}
                  <section className="border-b border-border/70 p-4 sm:p-5">
                    <SpecLabel>材质</SpecLabel>
                    {product.materials.length === 1 ? (
                      <div className="inline-flex items-center gap-2 rounded-xl border border-border bg-secondary/40 px-3.5 py-2 text-sm">
                        <span className="font-medium">
                          {product.materials[0]?.name}
                        </span>
                      </div>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {product.materials.map((mat) => {
                          const active = selectedMaterialId === mat.id;
                          return (
                            <button
                              key={mat.id}
                              type="button"
                              onClick={() => setSelectedMaterialId(mat.id)}
                              aria-pressed={active}
                              className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm transition-all ${
                                active
                                  ? "border-foreground bg-foreground text-background shadow-sm"
                                  : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/60"
                              }`}
                            >
                              <span className="font-medium">{mat.name}</span>
                              {mat.surchargeCents > 0 && (
                                <span
                                  className={`text-[10px] ${
                                    active
                                      ? "text-background/70"
                                      : "text-muted-foreground"
                                  }`}
                                >
                                  +{formatCents(mat.surchargeCents)}
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </section>

                  {/* 配件 —— 底座 / 玻璃罩 / 皮套 / 编织绳 */}
                  {product.accessoryGroups.map((group) => {
                    // 玻璃罩这类按尺寸限定的变体,当前尺寸配不上就不显示
                    const available = group.variants.filter(
                      (v) =>
                        v.appliesToSizesCm.length === 0 ||
                        v.appliesToSizesCm.includes(selectedSizeCm)
                    );
                    if (available.length === 0) return null;
                    return (
                      <section
                        key={group.code}
                        className="border-b border-border/70 p-4 sm:p-5"
                      >
                        <SpecLabel>{group.name}</SpecLabel>
                        <div className="flex flex-wrap gap-2">
                          {available.map((variant) => {
                            const active = selectedAccessoryIds.includes(
                              variant.id
                            );
                            return (
                              <button
                                key={variant.id}
                                type="button"
                                onClick={() =>
                                  toggleAccessory(group, variant.id)
                                }
                                aria-pressed={active}
                                className={`inline-flex items-center gap-2 rounded-xl border px-3.5 py-2 text-sm transition-all ${
                                  active
                                    ? "border-foreground bg-foreground text-background shadow-sm"
                                    : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/60"
                                }`}
                              >
                                {variant.swatch && (
                                  <span
                                    className="size-3.5 shrink-0 rounded-full border border-black/10"
                                    style={{ backgroundColor: variant.swatch }}
                                  />
                                )}
                                <span className="font-medium leading-tight">
                                  {variant.name}
                                </span>
                                {variant.surchargeCents > 0 && (
                                  <span
                                    className={`text-[10px] ${
                                      active
                                        ? "text-background/70"
                                        : "text-muted-foreground"
                                    }`}
                                  >
                                    +{formatCents(variant.surchargeCents)}
                                  </span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}

                  {/* 刻字 —— 只给支持的型号(手办 / 冰箱贴不做表面刻字) */}
                  {product.canEngrave && (
                    <section className="border-b border-border/70 p-4 sm:p-5">
                      <label
                        htmlFor="engraving-input"
                        className="mb-2 block text-[11px] font-medium uppercase tracking-[0.16em]"
                      >
                        刻字(可选,≤{ENGRAVING_MAX_LENGTH} 字符)
                      </label>
                      <Input
                        id="engraving-input"
                        value={engraving}
                        onChange={(e) =>
                          setEngraving(
                            e.target.value.slice(0, ENGRAVING_MAX_LENGTH)
                          )
                        }
                        placeholder="Love U / 生日快乐 / 宝宝名"
                        maxLength={ENGRAVING_MAX_LENGTH}
                        className="rounded-xl"
                      />
                      <p className="mt-1.5 text-[11px] text-muted-foreground">
                        {engraving.length}/{ENGRAVING_MAX_LENGTH}
                        {engraving.length > 0 && (
                          <span className="ml-2 text-accent">
                            +
                            {formatCents(PRICING_CONSTANTS.ENGRAVING_FEE_CENTS)}
                          </span>
                        )}
                      </p>
                    </section>
                  )}

                  {/* 加急 */}
                  <section className="p-4 sm:p-5">
                    <SpecLabel>发货</SpecLabel>
                    <button
                      type="button"
                      onClick={() => setRushOrder((v) => !v)}
                      aria-pressed={rushOrder}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-3 text-left transition-all ${
                        rushOrder
                          ? "border-foreground bg-foreground text-background shadow-sm"
                          : "border-border bg-background hover:border-foreground/30 hover:bg-secondary/60"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <Zap className="size-4 shrink-0" />
                        <span className="min-w-0">
                          <span className="block text-sm font-medium">
                            加急制作
                          </span>
                          <span
                            className={`mt-0.5 block text-[11px] ${
                              rushOrder
                                ? "text-background/70"
                                : "text-muted-foreground"
                            }`}
                          >
                            加{" "}
                            {formatCents(
                              PRICING_CONSTANTS.RUSH_ORDER_FEE_CENTS
                            )}
                            ,发货天数减半
                          </span>
                        </span>
                      </span>
                      <span
                        className={`shrink-0 rounded-full px-2 py-1 text-[11px] ${
                          rushOrder
                            ? "bg-background/20"
                            : "bg-secondary text-muted-foreground"
                        }`}
                      >
                        {rushOrder ? "已选" : "选"}
                      </span>
                    </button>
                  </section>
                </div>
              </div>
            </div>
          )}

          {phase === "review" && previewUrl && originalImageUrl && (
            <div className="px-5 py-6 sm:px-8 sm:py-8">
              <div className="mx-auto max-w-4xl space-y-5">
                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
                      原图
                    </p>
                    <button
                      type="button"
                      onClick={() => setZoomImage(originalImageUrl)}
                      aria-label="查看原图大图"
                      className="group relative block aspect-square w-full overflow-hidden rounded-2xl border bg-muted"
                    >
                      <img
                        src={originalImageUrl}
                        alt="原图"
                        className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]"
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/35 group-hover:opacity-100">
                        <ZoomIn className="size-6" />
                      </span>
                    </button>
                  </div>
                  <div>
                    <p className="mb-2 text-[10px] font-medium uppercase tracking-[0.18em] text-accent">
                      定制预览
                    </p>
                    <button
                      type="button"
                      onClick={() => setZoomImage(previewUrl)}
                      aria-label="查看预览大图"
                      className="group relative block aspect-square w-full overflow-hidden rounded-2xl border bg-muted"
                    >
                      <img
                        src={previewUrl}
                        alt="预览"
                        className="h-full w-full object-cover transition-transform group-hover:scale-[1.02]"
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/0 text-white opacity-0 transition-all group-hover:bg-black/35 group-hover:opacity-100">
                        <ZoomIn className="size-6" />
                      </span>
                    </button>
                  </div>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div className="rounded-2xl border bg-background p-4 sm:p-5">
                    <p className="mb-3 text-[11px] font-medium uppercase tracking-[0.16em]">
                      定制规格
                    </p>
                    <dl className="space-y-2 text-sm">
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">产品</dt>
                        <dd className="text-right font-medium">
                          {product.title}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">尺寸</dt>
                        <dd className="text-right font-medium">
                          {formatSizeWithInches(selectedSizeCm)}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">材质</dt>
                        <dd className="text-right font-medium">
                          {
                            product.materials.find(
                              (m) => m.id === selectedMaterialId
                            )?.name
                          }
                        </dd>
                      </div>
                      {selectedAccessories.map(({ group, variant }) => (
                        <div
                          key={variant.id}
                          className="flex justify-between gap-4"
                        >
                          <dt className="text-muted-foreground">
                            {group.name}
                          </dt>
                          <dd className="text-right font-medium">
                            {variant.name}
                          </dd>
                        </div>
                      ))}
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">AI 风格</dt>
                        <dd className="text-right font-medium">
                          {aiStyle?.name}
                        </dd>
                      </div>
                      {engraving && (
                        <div className="flex justify-between gap-4">
                          <dt className="text-muted-foreground">刻字</dt>
                          <dd className="text-right font-medium">
                            &ldquo;{engraving}&rdquo;
                          </dd>
                        </div>
                      )}
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">发货</dt>
                        <dd className="text-right font-medium">
                          {rushOrder ? "加急(发货天数减半)" : "标准"}
                        </dd>
                      </div>
                      <div className="flex justify-between gap-4">
                        <dt className="text-muted-foreground">数量</dt>
                        <dd className="text-right font-medium">{qty}</dd>
                      </div>
                    </dl>
                  </div>

                  <div className="rounded-2xl border bg-background p-4 sm:p-5">
                    <p className="mb-3 text-[11px] font-medium uppercase tracking-[0.16em]">
                      费用明细
                    </p>
                    {pricing && (
                      <div className="space-y-1.5">
                        {pricing.breakdown.aiStyleCents > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">
                              AI 风格
                            </span>
                            <span>
                              +{formatCents(pricing.breakdown.aiStyleCents)}
                            </span>
                          </div>
                        )}
                        {pricing.breakdown.accessoryCents > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">配件</span>
                            <span>
                              +{formatCents(pricing.breakdown.accessoryCents)}
                            </span>
                          </div>
                        )}
                        {pricing.breakdown.engravingFeeCents > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">刻字</span>
                            <span>
                              +
                              {formatCents(pricing.breakdown.engravingFeeCents)}
                            </span>
                          </div>
                        )}
                        {pricing.breakdown.rushOrderCents > 0 && (
                          <div className="flex justify-between text-sm">
                            <span className="text-muted-foreground">加急</span>
                            <span>
                              +{formatCents(pricing.breakdown.rushOrderCents)}
                            </span>
                          </div>
                        )}
                        <div className="flex justify-between text-sm">
                          <span className="text-muted-foreground">单价</span>
                          <span>{formatCents(pricing.unitPriceCents)}</span>
                        </div>
                        {pricing.breakdown.quantityTierDiscountCents > 0 && (
                          <div className="flex justify-between text-sm text-accent">
                            <span>数量折扣</span>
                            <span>
                              -
                              {formatCents(
                                pricing.breakdown.quantityTierDiscountCents
                              )}
                            </span>
                          </div>
                        )}
                        <div className="mt-1 flex justify-between border-t pt-2.5 text-base font-medium">
                          <span>合计</span>
                          <span>{formatCents(pricing.totalPriceCents)}</span>
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap justify-center gap-3 pt-1">
                  <Button
                    variant="outline"
                    onClick={() => setPhase("configure")}
                    className="rounded-full"
                    type="button"
                  >
                    返回修改
                  </Button>
                  <Button
                    size="lg"
                    onClick={handleAddToBag}
                    disabled={
                      addLineItem.isPending ||
                      !pricing ||
                      pricingLoading ||
                      pricingStale
                    }
                    className="rounded-full px-7"
                    type="button"
                  >
                    {addLineItem.isPending ? (
                      <>
                        <Loader2 className="mr-2 size-4 animate-spin" />
                        加入中...
                      </>
                    ) : (
                      <>
                        <Wand2 className="mr-2 size-4" />
                        加入购物袋
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 底部固定条 —— 第 1 步:选风格;没有图时先去上传 */}
        {phase === "style" && (
          <div className="shrink-0 border-t bg-background/95 px-5 py-3.5 backdrop-blur sm:px-7">
            <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2">
              {uploadedImage ? (
                (() => {
                  const hint =
                    hasPreview && !styleStale
                      ? "预览已生成,风格没变 —— 直接继续,不用再等一次 AI。"
                      : aiStyle?.id === "ai_original"
                        ? "保留原图,不跑 AI。"
                        : null;
                  return hint ? (
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {hint}
                    </p>
                  ) : null;
                })()
              ) : (
                <p className="text-[11px] leading-relaxed text-muted-foreground">
                  先选好风格，下一步上传照片生成预览。
                </p>
              )}
              <div className="ml-auto flex items-center gap-3">
                <span className="max-w-[46vw] truncate text-sm text-muted-foreground sm:max-w-none">
                  {aiStyle?.name}
                </span>
                {uploadedImage ? (
                  previewCtaButton
                ) : (
                  <Button
                    size="lg"
                    onClick={() => setPhase("upload")}
                    disabled={!aiStyle}
                    className="rounded-full px-7"
                    type="button"
                  >
                    <Upload className="mr-2 size-4" />
                    下一步：上传照片
                  </Button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* 底部固定条 —— 第 2 步:照片上传完,提交生成预览 */}
        {phase === "upload" && uploadedImage && (
          <div className="shrink-0 border-t bg-background/95 px-5 py-3.5 backdrop-blur sm:px-7">
            <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-4 gap-y-2">
              {(() => {
                const hint =
                  hasPreview && !styleStale
                    ? "预览已生成,风格没变 —— 直接继续,不用再等一次 AI。"
                    : aiStyle?.id === "ai_original"
                      ? "保留原图,不跑 AI。"
                      : null;
                return hint ? (
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {hint}
                  </p>
                ) : null;
              })()}
              <div className="ml-auto flex items-center gap-3">
                <span className="max-w-[46vw] truncate text-sm text-muted-foreground sm:max-w-none">
                  {aiStyle?.name}
                </span>
                {previewCtaButton}
              </div>
            </div>
          </div>
        )}

        {/* 底部固定结算条 —— 只在规格这步,规格区独立滚动 */}
        {phase === "configure" && (
          <div className="shrink-0 border-t bg-background/95 px-5 py-3.5 backdrop-blur sm:px-7">
            <div className="mx-auto flex max-w-4xl flex-wrap items-center gap-4">
              {/* 数量 */}
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                  数量
                </span>
                <div className="flex items-center border rounded-full">
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setQty(Math.max(1, qty - 1))}
                    disabled={qty <= 1}
                    aria-label="减少数量"
                    className="size-9 rounded-l-full"
                    type="button"
                  >
                    <Minus className="size-3" />
                  </Button>
                  <span className="w-10 text-center text-sm font-medium">
                    {qty}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    onClick={() => setQty(Math.min(MAX_QUANTITY, qty + 1))}
                    disabled={qty >= MAX_QUANTITY}
                    aria-label="增加数量"
                    className="size-9 rounded-r-full"
                    type="button"
                  >
                    <Plus className="size-3" />
                  </Button>
                </div>
                {qty >= 10 && (
                  <span className="text-[11px] text-accent">
                    {qty >= 50 ? "20% off" : "10% off"}
                  </span>
                )}
              </div>

              {/* 价格 + CTA */}
              <div className="ml-auto flex items-end gap-5">
                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                    单价
                  </p>
                  {pricingLoading ? (
                    <Loader2 className="size-5 animate-spin text-muted-foreground mt-1" />
                  ) : pricingError ? (
                    <p className="text-sm text-destructive mt-1">
                      {pricingError}
                    </p>
                  ) : pricing ? (
                    <p className="font-serif text-xl leading-none mt-1">
                      {formatCents(pricing.unitPriceCents)}
                    </p>
                  ) : null}
                </div>
                {pricing && qty > 1 && (
                  <div className="text-right">
                    <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                      合计
                    </p>
                    <p className="font-serif text-xl leading-none mt-1">
                      {formatCents(pricing.totalPriceCents)}
                    </p>
                  </div>
                )}
                <div className="text-right">
                  <p className="text-[11px] uppercase tracking-[0.16em] text-muted-foreground">
                    预计发货
                  </p>
                  <p className="text-sm leading-none mt-1.5 whitespace-nowrap">
                    {pricing?.estimatedShipDays ?? product.leadTimeDays} 天
                  </p>
                </div>
                <Button
                  size="lg"
                  onClick={() => setPhase("review")}
                  disabled={!pricing || pricingLoading || pricingStale}
                  className="rounded-full px-7"
                  type="button"
                >
                  下一步:确认
                </Button>
              </div>
            </div>
          </div>
        )}
      </DialogContent>

      {/* 图片放大预览(lightbox) —— 点缩略图/预览图打开 */}
      {zoomImage ? (
        <DialogPortal container={container}>
          {/* biome-ignore lint/a11y/useKeyWithClickEvents: Esc 由上面的 keydown 监听统一处理 */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: 点击遮罩关闭 */}
          <div
            // 主弹窗是模态 Dialog(会给 body 设 pointer-events:none)——
            // 这层 lightbox 必须显式 pointer-events-auto 才能接住点击
            className="pointer-events-auto fixed inset-0 z-[70] flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm sm:p-8"
            role="dialog"
            aria-modal="true"
            aria-label="图片预览"
            onClick={() => setZoomImage(null)}
          >
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setZoomImage(null);
              }}
              aria-label="关闭预览"
              className="absolute right-4 top-4 z-10 flex size-10 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20 sm:right-6 sm:top-6"
            >
              <X className="size-5" />
            </button>
            <img
              src={zoomImage}
              alt="放大预览"
              onClick={(event) => event.stopPropagation()}
              className="max-h-[88vh] max-w-[92vw] rounded-lg object-contain shadow-2xl"
            />
          </div>
        </DialogPortal>
      ) : null}
    </Dialog>
  );
}
