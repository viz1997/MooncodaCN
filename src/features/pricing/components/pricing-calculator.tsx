"use client";

import { SUPPORT_DECIMATE_MAX_TRIANGLES } from "@mooncoda/print-tool-core/mesh/decimate";
import type { MeshCheckSummary } from "@mooncoda/print-tool-core/mesh/summary";
import {
  SUPPORT_BASE_MARGIN_MM,
  SUPPORT_LIFT_MM,
  SUPPORT_RELIEF_LIFT_MM,
} from "@mooncoda/print-tool-core/mesh/support-shell";
import type {
  OptimalAngle,
  SupportParams,
  SupportPoseResult,
} from "@mooncoda/print-tool-core/pricing/angle-optimizer";
import {
  comparePoseSupport,
  describePose,
  weightPanelNumbers,
} from "@mooncoda/print-tool-core/pricing/pose-comparison";
import {
  detectReliefKind,
  type ReliefMode,
  reliefLiftMm,
  resolveReliefKind,
} from "@mooncoda/print-tool-core/pricing/relief-detect";
import { supportCacheKey } from "@mooncoda/print-tool-core/pricing/support-cache-key";
import type { ClientPrintConfig } from "@mooncoda/print-tool-core/quote/pricing-settings";
import {
  computeMaterialWeight,
  DEFAULT_MATERIAL_DENSITY,
  DEFAULT_SUPPORT_DENSITY,
} from "@mooncoda/print-tool-core/weight/material-weight";
import {
  detectModelUnitScale,
  type ModelUnitCheck,
} from "@mooncoda/print-tool-core/weight/model-units";
import { estimateEnvelopeGeometry } from "@mooncoda/print-tool-core/weight/pricing-geometry";
import {
  AlertCircle,
  Beaker,
  Box,
  Calculator,
  Compass,
  Download,
  FileArchive,
  ListChecks,
  Loader2,
  MoveDown,
  Package,
  Pencil,
  RotateCcw,
  Scale,
  Shell,
  UploadCloud,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
/**
 * 移植自 wjp-source-code/src/app/page.tsx —— 3D 打印克重计算器主组件。
 *
 * ## 边界
 *
 * **只算不存**：所有解析 / 摆盘 / 克重计算都在浏览器本地完成，模型文件不上传服务器，
 * 计算结果不写数据库。
 *
 * **材料参数跟随后台，访客改不了**（2026-11-06）：密度 / 支撑几何由工作室在
 * `/admin/print-pricing` 配好，页面的 RSC 读出来当 `clientConfig` prop 传下来。
 * 原来那条「密码解锁 → 改密度」的路（`/api/image-gen/pricing/materials-auth`）
 * 整个退役了 —— 访客改密度只会让「工具页看到的克重」跟「打印单上的价」对不上。
 *
 * **只展示克重**：页面对外只呈现体积 / 表面积 / 本体克重 / 支撑克重 / 摆盘角度，
 * 不呈现任何价格。
 *
 * **这个组件不 import 计价引擎**（2026-11-16）——
 * 工作室的原话:「不要展示 4.5 元/g 这种单价，避免暴露我们的成本」。
 * 「不展示」不够:只要客户端 bundle 里还留着那个字面量，看页面源码就能翻出来。
 * 所以这里 import 的是**客户端安全**的两块:
 *
 * | 模块 | 干什么 |
 * |---|---|
 * | `pricing-geometry.ts` | 体积 / 表面积 / 尺寸(纯几何) |
 * | `material-weight.ts` | 体积 × 密度 ⇒ 耗材克重 |
 *
 * 引擎(`pricing-engine.ts`,里面有单价)只在**服务端**跑 ——
 * `src/test/print-quote/pure/quote-public.test.ts` 扫全仓守这条线。
 * 以前这个组件 import 过引擎 —— 界面上虽然一个价都不摆，字面量照样进了 bundle。
 *
 * **预估报价不是这里算的**（2026-11-07）：「提交打印订单」那张卡上会摆一个
 * 预估报价 —— 那是**问服务端要的**（`POST /api/print-quote`），访客也能看
 * （后台 `/admin/print-pricing` 一个开关管着）。计算器自己依然不碰价格:
 * 客户端算的价不能信。
 *
 * ## 与源实现的差异
 *
 *  - 「模型设置」从弹窗改成**页面内的一张卡**（`ModelSettingsPanel`，见该文件
 *    说明）：结果卡与模型设置卡合并成同一张 —— 头部是文件身份 + 几何标签，
 *    左栏 3D 预览，右栏克重 + 摆盘结果 + 尺寸调节；
 *  - 材料参数密码校验改为服务端环境变量（源实现把哈希硬编码在客户端），
 *    2026-11-06 起进一步改成**后台统一配置**、访客只读；
 *  - 文案全部改为 t() 调用（i18n）。
 */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { BatchModeSection } from "@/features/pricing/components/batch-mode-section";

import {
  type DimMode,
  type LoadStatus,
  type ModelGeometry,
  ModelSettingsPanel,
  type WorkspaceTab,
} from "@/features/pricing/components/model-settings-panel";
import { ObjThumbnail } from "@/features/pricing/components/obj-thumbnail";
import type {
  EnsureSupportFn,
  PricingModelPayload,
} from "@/features/pricing/components/pricing-calculator-types";
import {
  type InfoDialogKind,
  PricingInfoDialogs,
} from "@/features/pricing/components/pricing-info-dialogs";
import {
  DimInput,
  fmt,
  PRODUCT_TYPES,
  SOLID_PRESETS,
  scaleGeometryXYZ,
} from "@/features/pricing/components/shared";
import { TextureDiagnosticNote } from "@/features/pricing/components/texture-diagnostic";
import { AngleOptimizerClient } from "@/features/pricing/lib/angle-optimizer-client";
import {
  type BatchItem,
  type BatchOptions,
  initBatch,
  processBatch,
} from "@/features/pricing/lib/batch-processor";
import {
  downloadModelZip,
  downloadObjFile,
  exportRotatedObj,
} from "@/features/pricing/lib/obj-exporter";
import {
  buildBinaryPlyBlob,
  downloadBlobFile,
} from "@/features/pricing/lib/ply-exporter";
import {
  extractModelFiles,
  type ModelFile,
  revokeModelTextureUrls,
} from "@/features/pricing/lib/zip-extractor";
import type { PrintQuoteInput } from "@/features/print-quote/lib/quote-types";
import { useDropZone } from "@/features/shared/hooks/use-drop-zone";
import {
  MeshCheckBadge,
  MeshCheckIssues,
} from "@/features/tools/components/mesh-check-badge";
import { parseModelPackage } from "@/lib/model-package";

/** 页面可以有的三个模式 —— 打印工作台只开「上传」 */
export type Mode = "upload" | "manual" | "batch";

/**
 * 模型载荷的类型定义在 `pricing-calculator-types.ts` —— 从这里再导出一次,
 * 免得每个调用方都要知道它住在哪个文件。
 */
export type { PricingModelPayload };

const yieldToUI = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

/**
 * 支撑重算的**防抖** —— 拖旋转控制器 / 拖尺寸滑块时用的
 *
 * 工作室 2026-11-07 的口径:「支撑不要跟随变化实时变化」—— 数字别一直跳,
 * Worker 队列别一直满。所以「改尺寸 / 转姿态」之后等 400ms 安静下来再算。
 *
 * 400ms 是「人停下来看一眼」的时间 —— 不长不短。
 */
const SUPPORT_RECALC_DEBOUNCE_MS = 400;
const MODEL_UPLOAD_ACCEPT =
  ".zip,.rar,.cbr,.odm,.obj,.mtl,.stl,.ply,.glb,.gltf,.png,.jpg,.jpeg,.bmp,.tga,.tif,.tiff,.webp";

/**
 * 托底档位的三个选项(2026-11-15)
 *
 * 「自动」= 按几何判定(扁平板 ⇒ 浮雕 ⇒ 托底 1mm);「浮雕」/「手办」= 手动指定。
 *
 * **「浮雕」那一项在几何判定是手办时是禁用的** —— 让用户手动挑浮雕就是
 * 「手动少付支撑费」那个旋钮(托底 1mm ⇒ 支撑少 ⇒ 支撑费低)。服务端那道
 * 自洽性闸也只挡这一个方向(409 `RELIEF_TIER_MISMATCH`)。
 */
const RELIEF_MODE_OPTIONS: readonly {
  value: ReliefMode;
  labelKey: "relief.auto" | "relief.relief" | "relief.figurine";
}[] = [
  { value: "auto", labelKey: "relief.auto" },
  { value: "relief", labelKey: "relief.relief" },
  { value: "figurine", labelKey: "relief.figurine" },
];

export function PricingCalculator({
  showChrome = true,
  modes,
  onQuoteInput,
  quoteActionSlot,
  onModelChange,
  onEnsureSupport,
  clientConfig,
}: {
  /**
   * 是否渲染工具自带的页头 / 页脚。
   *
   * true  —— 独立成页（源项目的形态），自带 header + footer。
   * false —— 挂在站点自己的 layout 里（公开页 `/tools/workbench`）：页头 / 页脚 /
   *         标题块 / 工具按钮一律不渲染，避免双 Header 双 Footer 和页面里
   *         重复出现一遍标题。
   */
  showChrome?: boolean;

  /**
   * 这个页面**开放哪几个模式** —— 2026-11-10
   *
   * 默认三个全开(上传 / 手动尺寸 / 批量克重)。**打印工作台只开「上传」** ——
   *
   * - 「手动尺寸」是**死路**:手动模式**没有模型文件**,而打印工单必须上传
   *   模型文件到 R2 —— 它永远走不到下单。
   * - 「批量克重」是**另一个工具**(批量量重),没有下单出口。
   *
   * 只剩一个模式时**整段模式切换不渲染** —— 一颗只有一个选项的切换器是噪音。
   * 代码不删(`batch-mode-section.tsx` / `batch-processor.ts` 原样留在树里),
   * 想恢复只要把模式放回这个数组。
   */
  modes?: Mode[];

  /**
   * 几何变化回调 —— 把「几何 + 支撑」抛给父组件。
   *
   * 传 null 表示「当前没有模型」。父组件拿它去建打印工单(体积 / 表面积 /
   * 尺寸 / 支撑克重)—— 服务端按这组数重算报价。
   *
   * **这里只抛输入,不抛价格** —— 价格必须服务端算(客户端能改)。
   */
  onQuoteInput?: (input: PrintQuoteInput | null) => void;

  /**
   * 工作台区域里的**报价入口** —— 2026-11-09
   *
   * 渲染在**左栏底部的固定条**上（`ModelSettingsPanel` 的 `primaryAction`
   * 插槽）。`/tools/workbench` 挂的是「报价」那颗按钮 —— 点一下弹报价弹窗,
   * 弹窗里下单。
   *
   * **以前是右栏一整列**（288px 的「提交打印订单」卡片）—— 那一列把 3D
   * 视口挤到只剩 ~500px（工作室的原话：「把预览区挤到了左边」）。
   * 再后来挂在浮层药丸的尾巴上 —— 埋得太深(工作室 2026-11-10 的原话:
   * 「主出口被埋」)。现在是左栏底部固定条:**每个视角都在**,一眼能找到。
   *
   * 传了才渲染,不传就是空的。
   */
  quoteActionSlot?: ReactNode;

  /**
   * 模型就绪回调 —— 父组件要用模型文件本体时用它。
   *
   * 下单时要按用户调过的尺寸重新打包模型上传,不带 `scales` 的话
   * 工作室拿到的文件尺寸和报价单上的尺寸对不上。
   */
  onModelChange?: (payload: PricingModelPayload | null) => void;

  /**
   * 「按当前姿态把支撑算出来」的入口 —— 父组件拿它去补支撑克重
   *
   * 支撑**不跟随角度实时重算**(工作室 2026-11-07 的口径):用户把角度摆定
   * 之后点「包裹支撑」才算一次。但「提交打印订单」必须带上支撑克重 ——
   * 服务端按它重算报价,少了它支撑费会算成 0(收少了钱)。用户没点过那颗
   * 按钮时,这里现算一次。
   *
   * 回调收到的是那个函数本身,父组件把它存起来,在提交之前 await 一下。
   */
  onEnsureSupport?: (ensure: EnsureSupportFn) => void;

  /**
   * 后台配的材料参数 —— **只读**,访客改不了
   *
   * 密度、支撑几何都跟随后台(`/admin/print-pricing`),RSC 读好当 prop
   * 传下来。不传就用引擎的默认值(组件单独用的时候)。
   *
   * 这里只有**几何和密度**,没有价格 —— 价格是服务端算的。
   */
  clientConfig?: ClientPrintConfig;
}) {
  const t = useTranslations("MaterialPricing");

  /**
   * 这个页面**开放哪几个模式**
   *
   * 默认三个全开;打印工作台只开「上传」(见 `modes` 那个 prop 的说明)。
   */
  const availableModes = useMemo(
    () => modes ?? (["upload", "manual", "batch"] as Mode[]),
    [modes]
  );
  const [mode, setMode] = useState<Mode>(availableModes[0] ?? "upload");
  /**
   * 当前模式被藏起来了 → 回到第一个开放的模式
   *
   * 不然一个用户看不见的模式还活着(页面上没有按钮能切出去)。
   */
  useEffect(() => {
    if (availableModes.includes(mode)) return;
    setMode(availableModes[0] ?? "upload");
  }, [availableModes, mode]);
  const [infoDialog, setInfoDialog] = useState<InfoDialogKind>(null);
  /**
   * 工作台视角 —— 检查 / 克重
   *
   * 两个视角看的是**同一个**模型。默认落在「克重」上 —— 工作室的主路径是
   * 「量克重 → 加进打印单」,检查是可选的一步。
   *
   * 以前还有第三个「摆盘」视角 —— 2026-11-07 **并进克重栏**了(摆盘结果
   * 本来就跟克重是一件事,拆两栏要用户自己把两个数对上)。
   */
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>("weight");

  // ---- 模型 ----
  const [model, setModel] = useState<ModelFile | null>(null);
  const [loadStatus, setLoadStatus] = useState<LoadStatus>("idle");
  const [loadProgress, setLoadProgress] = useState("");
  const [loadPercent, setLoadPercent] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  /** 正在解析的文件名 —— 解析完成前 `model` 还是 null，头部要靠它显示文件名 */
  const [fileName, setFileName] = useState<string | null>(null);
  /**
   * 支撑 / 预览用的是**减面后**的网格（大模型，2026-12-09）
   *
   * 头部会挂一枚徽标、克重栏会挂一条提示 —— 数字是估算的要让用户知道。
   */
  const supportApprox = model?.parseResult.supportApprox ?? null;
  /**
   * 网格自检摘要 —— **焊接的时候顺手算出来的**
   *
   * 摆盘 Worker 焊接模型时本来就要建完整拓扑,摘要吃的就是那份拓扑 ——
   * 不多焊一次。头部那枚「打印前检查」徽标吃它。
   */
  const [meshSummary, setMeshSummary] = useState<MeshCheckSummary | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modelLoadVersionRef = useRef(0);

  // ---- 手动模式尺寸 ----
  const [length, setLength] = useState(68.3);
  const [width, setWidth] = useState(80);
  const [height, setHeight] = useState(43.6);

  // ---- 尺寸调节（页面内直接改，改完即生效）----
  const [dimMode, setDimMode] = useState<DimMode>("original");
  const [uniformScale, setUniformScale] = useState(true);
  const [scaleFactor, setScaleFactor] = useState(1);
  const [scaleX, setScaleX] = useState(1);
  const [scaleY, setScaleY] = useState(1);
  const [scaleZ, setScaleZ] = useState(1);
  /**
   * 单位判定结果 —— 文件坐标不是毫米时才有值
   *
   * 判出来的横幅要在尺寸面板上摆出来(「这个文件的坐标不是毫米」),
   * 用户得知道工具替他把尺寸换算过了。
   */
  const [unitCheck, setUnitCheck] = useState<ModelUnitCheck | null>(null);

  /**
   * 浮雕 / 手办 —— **托底高度分两档**(2026-11-15)
   *
   * 工作室的原话:「克重工具中浮雕模型不需要像手办模型5mm底部支撑，只需要1mm支撑」。
   *
   * - `auto` —— **按几何自动判定**(默认):扁平板状(薄)⇒ 浮雕 ⇒ 1mm
   * - `relief` / `figurine` —— 用户手动指定
   *
   * 手动指定只往**保守**那一档走(手办):浮雕那档托底薄、支撑少、支撑费低 ——
   * 用户自己挑「浮雕」少付支撑费,服务端那道闸会挡(见 `relief-detect.ts`
   * 的 `checkReliefTier`)。所以界面上的「浮雕」那一档**在几何不支持时是
   * 禁用的**。
   */
  const [reliefMode, setReliefMode] = useState<ReliefMode>("auto");

  // ---- 计算参数 ----
  const [solidRatio, setSolidRatio] = useState(30);
  /**
   * 材料密度 —— **跟随后台,访客改不了**
   *
   * `clientConfig` 是 RSC 从 `/admin/print-pricing` 读出来的生效设置。
   * 访客侧的「材料参数」弹窗是只读的 —— 密度改了,支撑克重就是假的,
   * 而服务端报价按自己那份密度算,两边对不上。
   */
  const materialDensity =
    clientConfig?.modelDensity ?? DEFAULT_MATERIAL_DENSITY;
  /**
   * 支撑材料密度 (g/cm³) —— 支撑跟模型**不是**一种材料
   *
   * 工作室用的是水溶性支撑(PVA/BVOH,约 1.13~1.30 g/cm³),模型是光敏树脂。
   * 所以支撑克重按**支撑密度**算,不能拿模型密度乘:
   *
   *   耗材克重 = 模型体积 × 模型密度
   *   支撑克重 = 支撑体积 × 支撑密度
   *   总克重   = 耗材克重 + 支撑克重
   */
  const supportDensity =
    clientConfig?.supportDensity ?? DEFAULT_SUPPORT_DENSITY;

  // ---- 智能摆盘 ----
  const [optimalAngle, setOptimalAngle] = useState<OptimalAngle | null>(null);
  const [angleOptimizing, setAngleOptimizing] = useState(false);
  const [angleProgress, setAngleProgress] = useState(0);
  /**
   * **当前尺寸 + 当前姿态**的包裹支撑数据
   *
   * 2026-11-10:支撑改成**自动计算** —— 模型一进来就算一次,改尺寸、转姿态
   * 之后自动重算(400ms 防抖)。以前是「点「包裹支撑」才算」,模型刚进来时
   * 三个克重数里有两个是「—」(工作室点名的那条)。
   *
   * 这份结果是「**某一组尺寸 + 某一个姿态**」算出来的 —— 配一个**缓存键**
   * (`supportKey`,见下面)记下它是按哪一组参数算的:
   *
   * - 键对得上 ⇒ 这份数就是当前尺寸 / 当前姿态的数 ⇒ 可以直接用
   * - 键对不上 ⇒ 这是**旧参数**的数 ⇒ 读数摆「更新中…」,报价输入里的
   *   支撑克重摆 `null`(**不许**拿旧数当新的用)
   */
  const [poseSupport, setPoseSupport] = useState<SupportPoseResult | null>(
    null
  );
  /**
   * 这份 `poseSupport` 是按**哪一组参数**算出来的 —— 缓存键
   *
   * null = 还没算过。键对不上当前的那把 ⇒ 这份结果是旧的。
   */
  const [supportKey, setSupportKey] = useState<string | null>(null);
  /**
   * 模型已经进了摆盘客户端(可以开始算姿态了)
   *
   * 不管是进了 Worker 还是退回主线程算的,都算「就绪」——
   * 支撑克重不能因为 Worker 掉链子就永远是「—」。
   */
  const [supportModelReady, setSupportModelReady] = useState(false);
  /**
   * 焊接(Worker 加载模型)的 promise —— 拿来**等**它
   *
   * 模型刚解析完的时候焊接还在跑(大模型好几秒)。用户要是这时候就点
   * 「提交打印订单」,算支撑得先等焊接完 —— 不然算不出支撑,单子就少了
   * 支撑费(服务端按 `supportWeightG ?? 0` 算)。
   */
  const supportLoadRef = useRef<Promise<unknown> | null>(null);
  /** 支撑算不出来时的原因(页面上一行小字提示,别让用户对着「—」猜) */
  const [supportError, setSupportError] = useState<string | null>(null);
  /**
   * 画不画那圈支撑 —— **默认不画**
   *
   * 2026-11-10:这颗开关**只管画不画**,不再管「算不算」——
   * 支撑改成自动计算了(模型一进来就有三个数),外壳本来就在**同一次**
   * 计算里带回来了,所以「画不画」跟「算不算」分开了。
   *
   * 支撑外壳是这一页最贵的一块几何(外壳 + 顶面 + 外壁 + 底板留边,一次
   * 姿态算下来要好几百毫秒)—— 默认不画,用户想看那圈支撑时自己点。
   */
  const [showSupport, setShowSupport] = useState(false);
  /**
   * 「置于平面」的触发令牌 —— 逼着支撑**重算一遍**
   *
   * 「置于平面」要做的事是「按当前姿态落座 + 重算支撑」。光把 `showSupport`
   * 打开**不一定**会重算 —— 下面那个算支撑的 effect 只在依赖变了的时候才跑。
   * 这两种情况下依赖没变:
   * - 开关本来就开着(用户没转过模型)→ 已经在算了;
   * - 上一次算失败(Worker 报错)→ 用户想重试,但依赖也没变。
   *
   * 所以另备一个令牌:点一次 +1,effect 的依赖里带着它 —— **一定会重算**。
   */
  const [supportRecalcToken, setSupportRecalcToken] = useState(0);
  /**
   * 3D 预览是否显示模型自带的贴图 —— 与检测工具的「显示贴图」开关同一套行为。
   * 关掉就是纯色(MTL 的 `Kd` 本色)视图,方便看模型本体形状。
   */
  const [showTexture, setShowTexture] = useState(true);
  /**
   * 灯光模式（2026-12-11）
   *
   * `lit` = 真实光照 + 环境反射（更接近实物）；`unlit` = 无灯光纯色。
   * 只是**看**的开关，不影响任何几何 / 克重 / 报价。
   */
  const [lighting, setLighting] = useState<"lit" | "unlit">("lit");
  const [viewerRotX, setViewerRotX] = useState(0);
  const [viewerRotY, setViewerRotY] = useState(0);
  const [viewerRotZ, setViewerRotZ] = useState(0);
  const [manualRotX, setManualRotX] = useState(0);
  const [manualRotY, setManualRotY] = useState(0);
  const [manualRotZ, setManualRotZ] = useState(0);
  /**
   * 当前姿态 —— 给「现算一次支撑」的入口用
   *
   * 支撑**不跟随角度实时重算**(工作室 2026-11-07 的口径):用户把角度摆定
   * 之后点「包裹支撑」才算一次。所以「算支撑」这个动作发生在**事件回调**
   * 里(点按钮 / 提交),那会儿拿不到最新的 state —— 用这个 ref 兜住。
   *
   * 在渲染期同步(ref 就是「此刻的值」,不是「上一次渲染的值」)。
   */
  const manualRotRef = useRef({ x: 0, y: 0, z: 0 });
  manualRotRef.current = { x: manualRotX, y: manualRotY, z: manualRotZ };
  /**
   * 摆盘 Worker 客户端 —— 焊接 + 625 个候选姿态的支撑搜索都在 Worker 里跑,
   * 主线程只发指令收结果(摆盘期间页面照样能点能拖)。
   */
  const angleClientRef = useRef<AngleOptimizerClient | null>(null);
  useEffect(() => {
    const client = new AngleOptimizerClient();
    angleClientRef.current = client;
    return () => {
      client.dispose();
      angleClientRef.current = null;
    };
  }, []);
  /**
   * 原始姿态(0°,0°)的支撑克重 —— **智能摆盘自己算好带回来**
   *
   * 摆盘的候选姿态里就包含原始姿态,所以「省 X%」那个对比不需要另算一次。
   */

  // ---- 批量 ----
  const [batchItems, setBatchItems] = useState<BatchItem[]>([]);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchConcurrency, setBatchConcurrency] = useState(4);
  const [batchApplyAngle, setBatchApplyAngle] = useState(true);
  const batchFileInputRef = useRef<HTMLInputElement>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  /** 当前已应用的缩放因子（XYZ） */
  const appliedScales = useMemo((): [number, number, number] => {
    if (dimMode !== "custom") return [1, 1, 1];
    if (uniformScale) return [scaleFactor, scaleFactor, scaleFactor];
    return [scaleX, scaleY, scaleZ];
  }, [dimMode, uniformScale, scaleFactor, scaleX, scaleY, scaleZ]);

  /**
   * 成品几何 —— **毫米**
   *
   * 「上传」模式从解析结果来,「手动尺寸」模式从输入框来。
   *
   * ⚠️ **单位已经归一化过了** —— AI 导出的模型坐标常常是归一化的(±1),
   * 载入时 `detectModelUnitScale()` 判过一次,判成「不是毫米」就
   * `dimMode="custom"` + 缩放因子 ⇒ 这里的 `dims` **已经是毫米**。
   * 浮雕判定跟服务端**看的是同一组数**。
   *
   * (这段原来在下面 —— 挪上来是因为浮雕判定要用它,而托底高度要喂给
   * `supportParams`,那个在更上面。)
   */
  const geometry = useMemo((): ModelGeometry | null => {
    if (mode === "upload") {
      if (!model) return null;
      const r = model.parseResult;
      // 坐标系约定：X=长, Y=宽, Z=高（与 OBJ 原始坐标一致）
      const origDims: [number, number, number] = [
        r.boundingBox.size.x,
        r.boundingBox.size.y,
        r.boundingBox.size.z,
      ];
      const [sx, sy, sz] = appliedScales;
      const scaled = scaleGeometryXYZ(
        r.volumeCM3,
        r.surfaceAreaCM2,
        origDims,
        sx,
        sy,
        sz
      );
      return {
        volumeCM3: scaled.volumeCM3,
        surfaceAreaCM2: scaled.surfaceAreaCM2,
        dims: scaled.dims,
        originalDims: origDims,
      };
    }
    const env = estimateEnvelopeGeometry(length, width, height, solidRatio);
    return {
      volumeCM3: env.volumeCM3,
      surfaceAreaCM2: env.surfaceAreaCM2,
      dims: env.dims,
      originalDims: [length, width, height] as [number, number, number],
    };
  }, [mode, model, length, width, height, solidRatio, appliedScales]);

  /**
   * 几何**自己**判出来的那一档 —— 用户选的那一档之外
   *
   * 界面用它决定「浮雕」那一档**能不能选**:几何明显不是浮雕的时候,
   * 让用户手动挑浮雕 = 让他自己少付支撑费 ⇒ 服务端会挡(409)。
   * 所以那一档直接**禁用**,用户点不着。
   */
  const detectedReliefKind = useMemo(
    () => detectReliefKind(geometry?.dims),
    [geometry?.dims]
  );

  /**
   * 手动挑的「浮雕」在几何不再像浮雕时**作废**(2026-11-15)
   *
   * 用户挑「浮雕」之后又改了尺寸 —— 改厚了就不再是浮雕了,那个手动选择
   * 得退回「自动」(自动会按新几何判定)。
   *
   * 这是**渲染期**的状态调整(React 官方推荐的「adjusting state when props
   * change」那一套)—— 不用 effect:effect 要多跑一帧,那一帧里用的还是
   * 旧的档位。改完 state 之后条件就不成立了(不会再循环)。
   */
  if (reliefMode === "relief" && detectedReliefKind !== "relief") {
    setReliefMode("auto");
  }

  /**
   * 这一件是**浮雕**还是**手办** —— 决定托底高度(2026-11-15)
   *
   * 工作室的原话:「克重工具中浮雕模型不需要像手办模型5mm底部支撑，只需要1mm支撑」。
   *
   * 判定在 `pricing/lib/relief-detect.ts`(纯几何、零依赖):
   * **扁平板状** ⇒ 浮雕 ⇒ 托底 1mm;其余 ⇒ 手办 ⇒ 托底 5mm。
   *
   * 用户手动指定(`reliefMode`)优先 —— 但**手动只能往更保守的方向走**
   * (`resolveReliefKind` 里写死了:几何判定是手办时,手动挑浮雕会退化回手办)。
   */
  const reliefKind = useMemo(
    () => resolveReliefKind(reliefMode, geometry?.dims),
    [reliefMode, geometry?.dims]
  );

  /**
   * 生效中的托底高度 mm
   *
   * 两档的**高度本身**跟随后台(`/admin/print-pricing`):手办那档
   * `support_lift_mm`(默认 5mm)、浮雕那档 `support_relief_lift_mm`
   * (默认 1mm)。访客改不了。
   *
   * 托底**算进支撑体积** ⇒ 托底变了,支撑克重就变了 ⇒ 缓存键里带着它
   * (见 `pricing/lib/support-cache-key.ts`)。
   */
  const effectiveLiftMm = useMemo(
    () =>
      reliefLiftMm(reliefKind, {
        figurineLiftMm: clientConfig?.supportLiftMm ?? SUPPORT_LIFT_MM,
        reliefLiftMm:
          clientConfig?.supportReliefLiftMm ?? SUPPORT_RELIEF_LIFT_MM,
      }),
    [reliefKind, clientConfig?.supportLiftMm, clientConfig?.supportReliefLiftMm]
  );

  // ---- 支撑计算参数 ----
  /**
   * 支撑克重 = 支撑体积 × **支撑密度**(支撑是另一种材料,水溶性支撑)
   *
   * 体积还是那个几何算出来的包裹支撑体积(跟检测工具同一块);
   * 密度是支撑材料自己的 —— 模型密度只用来算耗材克重。
   *
   * 托底高度 / 底板留边也跟随后台 —— 几何参数变了,支撑克重跟着变,
   * 3D 预览画的那层托底用的是同一组数(画面跟报价对得上)。
   *
   * 托底高度是**两档里挑一档**(`effectiveLiftMm`)—— 浮雕 1mm、手办 5mm。
   */
  const supportParams = useMemo<SupportParams>(
    () => ({
      modelDensity: materialDensity,
      supportDensity,
      liftMm: effectiveLiftMm,
      baseMarginMm: clientConfig?.supportBaseMarginMm,
    }),
    [
      materialDensity,
      supportDensity,
      effectiveLiftMm,
      clientConfig?.supportBaseMarginMm,
    ]
  );

  /**
   * 最新生效的缩放因子 —— 摆盘是异步的(好几秒),完成时要用「此刻」的尺寸,
   * 不然摆出来的支撑克重跟页面上显示的尺寸对不上。
   */
  const scalesRef = useRef(appliedScales);
  useEffect(() => {
    scalesRef.current = appliedScales;
  }, [appliedScales]);

  /**
   * 模型进页面 → 把几何交给摆盘 Worker(焊接 + 拓扑在 Worker 里做,主线程不卡)
   *
   * 几何是解析阶段就带出来的(`parseResult.positions`),不用再解析一遍 OBJ。
   */
  useEffect(() => {
    const client = angleClientRef.current;
    const positions = model?.parseResult.positions;
    if (!client || !positions) {
      setSupportModelReady(false);
      setPoseSupport(null);
      // 换模型 → 缓存键也清掉(不然旧模型的键还挂着,新的那把算出来之前
      // 「新鲜度」判断会误判)
      setSupportKey(null);
      supportLoadRef.current = null;
      return;
    }
    let cancelled = false;
    setSupportModelReady(false);
    // 换模型 → 旧模型的支撑数据作废
    setPoseSupport(null);
    // 换模型 → 缓存键清空 —— 新模型焊好后**立刻**算一次(不等 400ms)
    setSupportKey(null);
    setSupportError(null);
    // 换模型 → 旧模型的自检结论作废(新模型还没焊)
    setMeshSummary(null);
    // 焊接的 promise 存一份 —— 「提交打印订单」那会儿模型可能**还没焊完**,
    // 那时算支撑得先等它(见下面 `ensureSupport`)
    const loading = client.load("main", positions, fileName ?? undefined, {
      supportApprox: model?.parseResult.supportApprox != null,
    });
    supportLoadRef.current = loading;
    loading
      .then((summary) => {
        if (cancelled) return;
        setSupportModelReady(true);
        // 焊接时顺带算出来的自检摘要 —— 头部那枚徽标吃它
        setMeshSummary(summary);
      })
      .catch((err) => {
        console.error("摆盘 Worker 加载模型失败:", err);
        if (!cancelled) {
          setSupportError(err instanceof Error ? err.message : String(err));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [model, fileName]);

  /**
   * 当前尺寸 + 当前姿态 + 当前托底 的**缓存键**
   *
   * 支撑克重是「某一组尺寸 + 某一个姿态 + 某一档托底」算出来的结果 ——
   * 键变了就说明手上那份是**旧参数**的数(改完尺寸 / 转完模型 / 换了档位)。
   *
   * 纯函数在 `pricing/lib/support-cache-key.ts`。姿态用 `manualRot*`(打印
   * 姿态),**不是** `viewerRot*`(相机)—— 转相机不该重算支撑。
   *
   * 托底(`effectiveLiftMm`)也在键里 —— 浮雕 1mm 和手办 5mm 是**两个不同的
   * 支撑克重**,不换键就会拿上一档的数当这一档的用 ⇒ **按错的数收钱**。
   */
  const currentSupportKey = useMemo(
    () =>
      supportCacheKey(
        { x: manualRotX, y: manualRotY, z: manualRotZ },
        appliedScales,
        effectiveLiftMm
      ),
    [manualRotX, manualRotY, manualRotZ, appliedScales, effectiveLiftMm]
  );
  /**
   * 活的键 —— 给事件回调里的异步代码读
   *
   * `ensureSupport()` 是提交时调用的(事件回调),那会儿拿不到最新的 state ——
   * 用这个 ref 兜住。
   */
  const currentSupportKeyRef = useRef(currentSupportKey);
  currentSupportKeyRef.current = currentSupportKey;
  /**
   * 这份 `poseSupport` 是按**哪一把键**算出来的
   *
   * 跟 `supportKey` 同步 —— 给 `ensureSupport()` 的事件回调读(它拿不到
   * state)。
   */
  const supportKeyRef = useRef<string | null>(null);
  supportKeyRef.current = supportKey;

  /**
   * **防抖后**的请求键 —— 算支撑那个 effect 的唯一触发条件
   *
   * 拖旋转控制器的时候每帧都在变 —— 直接拿活的键去触发 effect,等于
   * 「实时重算」(工作室 2026-11-07 明说要的:数字别跳、Worker 队列别满)。
   *
   * 所以分两级:
   * - 活的键 `currentSupportKey` 变了 → 这里等 400ms 安静下来
   * - 安静下来了 → 写 `supportRequestKey` → 算支撑的 effect 才跑
   *
   * **第一次不等** —— 模型刚进来,三个克重数要立刻齐全。
   */
  const [supportRequestKey, setSupportRequestKey] = useState<string | null>(
    null
  );

  /**
   * 支撑计算 —— **自动算**(尺寸 / 姿态变了就重算)
   *
   * 工作室 2026-11-07 的口径是「支撑不跟随角度实时变化」—— 那时候支撑要
   * 用户点「包裹支撑」才算,模型刚进来三个克重数里有两个是「—」(工作室
   * 2026-11-10 点名的那条)。
   *
   * 现在改成**自动算**:
   *
   * - 模型焊好(首次)→ **立刻**算一次 —— 三个数立刻齐全
   * - 改尺寸 / 转姿态 → 400ms 防抖后算一次 —— 「改尺寸要重算」不是
   *   「实时重算」(尺寸变了,支撑克重就是另一个数,不重算就是把旧尺寸的
   *   支撑费按新尺寸的单子收 —— **少收钱**)
   * - 点「置于平面」→ 令牌 +1 → **立刻**重算一次
   *
   * 「显示支撑」那颗开关**只管画不画** —— 外壳本来就在**同一次**计算里
   * 带回来了(数字跟画出来的那圈必须是同一块几何,CLAUDE.md 的硬口径)。
   *
   * 依赖里有 `supportRequestKey`(防抖后的键),**没有角度** —— 拖一下
   * 控制器不会重跑这个 effect(只重跑防抖那个),Worker 队列不会满。
   */
  // biome-ignore lint/correctness/useExhaustiveDependencies: 依赖就是触发条件 —— 防抖键 + 「置于平面」令牌 +1 就重算,effect 体里不用读它们
  useEffect(() => {
    if (!supportRequestKey) return;
    const client = angleClientRef.current;
    if (!client || !supportModelReady) return;
    const [sx, sy, sz] = appliedScales;
    // 这次用的键 —— 算完写回时对照,用户算的过程中又动了就丢掉这份
    const usedKey = supportRequestKey;
    let cancelled = false;
    void (async () => {
      try {
        const pose = await client.pose("main", {
          rotX: manualRotRef.current.x,
          rotY: manualRotRef.current.y,
          rotZ: manualRotRef.current.z,
          scales: [sx, sy, sz],
          params: supportParams,
          // 顺带回传**画出来的**那块支撑几何 —— 3D 预览画的那圈支撑
          // 必须跟算克重的是同一块(外壳在算体积的同一次调用里建出来)。
          withShell: true,
        });
        if (cancelled) return;
        // 算的过程中用户又动了(改了尺寸 / 转了姿态)→ 这份结果过期,丢掉。
        // 新的那一次请求 400ms 后会来。
        if (usedKey !== currentSupportKeyRef.current) return;
        setPoseSupport(pose);
        setSupportKey(usedKey);
        setSupportError(null);
      } catch (err) {
        console.error("支撑计算失败:", err);
        if (!cancelled) {
          setSupportError(err instanceof Error ? err.message : String(err));
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [
    supportRequestKey,
    appliedScales,
    supportParams,
    supportModelReady,
    supportRecalcToken,
  ]);

  /**
   * 防抖 —— 活的键变了就等 400ms 安静下来再触发计算
   *
   * **第一次不等**:模型刚进来(还没算过)→ 立刻算,三个克重数立刻齐全。
   */
  useEffect(() => {
    if (!model) {
      setSupportRequestKey(null);
      return;
    }
    // 还没算过 → 立刻算一次(不用等 400ms)
    if (supportKey === null) {
      setSupportRequestKey(currentSupportKey);
      return;
    }
    const timer = setTimeout(() => {
      setSupportRequestKey(currentSupportKey);
    }, SUPPORT_RECALC_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [currentSupportKey, model, supportKey]);

  /**
   * 手上这份支撑是**当前**尺寸 + 当前姿态的吗?
   *
   * 不是 ⇒ 屏幕上摆的是旧参数的结果 ⇒ 读数摆「更新中…」,报价输入里的
   * 支撑克重摆 `null`(**不许**拿旧数当新的用 —— 那会让预估价偏低、
   * 让提交上去的工单少收支撑费)。
   */
  const supportFresh = supportKey !== null && supportKey === currentSupportKey;

  /**
   * 「置于平面」—— 按当前姿态把模型放到打印平台上(工作室 2026-11-07)
   *
   * 一颗按钮把三件事串成**一步**:
   *
   * 1. **支撑按当前姿态重算一次** —— 走的就是上面那个 effect
   *    (`withShell: true`,画出来的那圈支撑跟算克重的是同一块几何);
   * 2. **平台平面按这个姿态重摆** —— 视口拿这块外壳自己的 `groundZ` 摆
   *    平台(姿态对不上才不认,见 `shellMatchesPose`),模型因此坐在托底上,
   *    **不会低过平面**;
   * 3. **支撑克重 / 总克重同时刷新** —— 三样东西来自**同一次**计算。
   *
   * 跟「包裹支撑」那颗的区别:那颗是**开关**(按一下算、再按一下不画),
   * 这颗是**动作**(永远算一次、永远把模型放在平台上)。用户转完模型点这颗
   * 就齐活了,不用先点「包裹支撑」。
   */
  const placeOnPlane = useCallback(() => {
    setShowSupport(true);
    setSupportRecalcToken((t) => t + 1);
    // 立刻按**当前**尺寸与姿态重算一次 —— 令牌只管「重算」,
    // 键得是最新的那把(用户可能刚改完尺寸,防抖还没到)。
    setSupportRequestKey(currentSupportKeyRef.current);
  }, []);

  /**
   * 当前尺寸 + 当前姿态的支撑克重 + 支撑比例(支撑克重 / 模型克重)
   *
   * 支撑数据来自 Worker 算出来的 —— **自动算**(模型焊好就算一次,改尺寸 /
   * 转姿态之后防抖 400ms 再算一次,见上面那两个 effect)。
   */
  const supportStats = useMemo(() => {
    if (!poseSupport || !model) return { weightG: 0, ratio: 0 };
    const [sx, sy, sz] = appliedScales;
    const modelWeightG =
      model.parseResult.volumeCM3 * sx * sy * sz * materialDensity;
    return {
      weightG: poseSupport.supportWeightG,
      ratio: modelWeightG > 0 ? poseSupport.supportWeightG / modelWeightG : 0,
    };
  }, [poseSupport, model, appliedScales, materialDensity]);

  /**
   * 当前姿态的支撑结果 —— 给「现算一次」的入口判断用
   *
   * 它在**事件回调**里被调用,拿不到最新的 state,所以用 ref 兜住。
   */
  const poseSupportRef = useRef<SupportPoseResult | null>(null);
  poseSupportRef.current = poseSupport;
  /**
   * 最近一次抛给父组件的输入 —— 已经算过支撑时直接给出去,不用重算
   */
  const quoteInputRef = useRef<PrintQuoteInput | null>(null);

  /**
   * 「按当前姿态把支撑算出来」—— 外面(提交打印订单)要支撑克重时用它
   *
   * ## 为什么要有这个入口
   *
   * 「提交打印订单」**必须带上支撑克重** —— 服务端按这组数重算报价
   * (`quote-server.ts` 的 `input.supportWeightG ?? 0`),少了它支撑费会算成 0,
   * 收少了钱。所以提交那一刻现算一次(自动算的那次可能还没落地)。
   *
   * ## 三点讲究
   *
   * 1. **缓存键对得上才算过** —— 光看「有没有算过」不够:改完尺寸,
   *    手上那份是**旧尺寸**的支撑克重,发去下单就是**少收支撑费**。
   *    所以要 `supportKeyRef.current === currentSupportKeyRef.current`。
   * 2. **只要数,不要几何** —— 提交要的是支撑克重,那块最贵的外壳不用建。
   * 3. **不写 `poseSupport`** —— 显示状态由「自动算」那个 effect 独家管。
   *    这里算出来的是**无外壳**的结果,写进去会把用户正在看的那圈支撑擦掉。
   */
  const ensureSupport =
    useCallback(async (): Promise<PrintQuoteInput | null> => {
      /**
       * 缓存键对得上 ⇒ 当前尺寸 + 姿态已经算过 ⇒ 把现成的给出去
       *
       * 三个条件都要成立:
       *
       * 1. `poseSupportRef.current` —— 有算过的结果
       * 2. `quoteInputRef.current.supportWeightG !== null` —— 那份输入里**真的
       *    带上了**支撑克重(少了这一条,缓存可能拿着「未计入」的那份)
       * 3. `supportKeyRef.current === currentSupportKeyRef.current` —— 键对得上
       *    **当前**的尺寸与姿态
       *
       * 第 3 条是**钱的守卫**:改完尺寸直接提交,发上去的必须是**新尺寸**的
       * 支撑克重 —— 旧尺寸那个数会让服务端按 `input.supportWeightG ?? 0`
       * **少收支撑费**。
       */
      if (
        poseSupportRef.current &&
        quoteInputRef.current &&
        quoteInputRef.current.supportWeightG !== null &&
        supportKeyRef.current === currentSupportKeyRef.current
      ) {
        return quoteInputRef.current;
      }
      const client = angleClientRef.current;
      if (!client || !model || !geometry) return null;
      /**
       * 模型还没焊完 → **等它**
       *
       * 用户刚拖进模型就点「提交打印订单」是常事,而焊接大模型要好几秒。
       * 这时候算支撑得先等焊接完 —— 不然算不出来,提交那一条就带着
       * `supportWeightG` 缺失过去,服务端的 `input.supportWeightG ?? 0` 会把
       * 支撑费算成 0(收少了钱)。
       */
      if (!supportModelReady) {
        const loading = supportLoadRef.current;
        if (!loading) return null;
        try {
          await loading;
        } catch (err) {
          console.error("模型焊接失败:", err);
          setSupportError(err instanceof Error ? err.message : String(err));
          return null;
        }
      }
      const [sx, sy, sz] = appliedScales;
      const modelWeightG =
        model.parseResult.volumeCM3 * sx * sy * sz * materialDensity;
      try {
        const pose = await client.pose("main", {
          rotX: manualRotRef.current.x,
          rotY: manualRotRef.current.y,
          rotZ: manualRotRef.current.z,
          scales: [sx, sy, sz],
          params: supportParams,
          // 只要数,不要那块几何 —— 提交要的是支撑克重
          withShell: false,
        });
        setSupportError(null);
        return {
          volumeCM3: geometry.volumeCM3,
          surfaceAreaCM2: geometry.surfaceAreaCM2,
          dims: geometry.dims,
          supportWeightG: Math.ceil(pose.supportWeightG),
          selfSupportRatio:
            modelWeightG > 0 ? pose.supportWeightG / modelWeightG : 0,
          // 托底档位 —— 服务端拿它跟它自己按尺寸判的那一档对一下(自洽性检查)
          reliefKind,
        };
      } catch (err) {
        console.error("支撑计算失败:", err);
        setSupportError(err instanceof Error ? err.message : String(err));
        return null;
      }
    }, [
      supportModelReady,
      model,
      geometry,
      appliedScales,
      supportParams,
      materialDensity,
      reliefKind,
    ]);

  /**
   * 把「现算支撑」的入口交给父组件
   *
   * 父组件(提交打印订单那张卡)在提交之前会 await 它 —— 服务端重算报价要那个
   * 支撑克重,少了它支撑费会算成 0。
   */
  useEffect(() => {
    onEnsureSupport?.(ensureSupport);
  }, [ensureSupport, onEnsureSupport]);

  /**
   * 几何 + 耗材克重 —— **这一栏只到克重为止,不碰钱**
   *
   * 以前这里是 `calculatePrice()`(整条计价链)。现在只算:
   *
   * ```
   * 耗材克重 = 体积 × 材料密度
   * ```
   *
   * 守卫跟服务端 `calculatePrice()` **同一个口径**(体积 ≤ 0 / 密度 ≤ 0 ⇒
   * 算不出来)—— 两边不一致的话,页面上的克重跟工单上的对不上。
   *
   * ⚠️ **单价不进这个文件**(2026-11-16)—— 界面不摆价还不够,客户端 bundle
   * 里也不能有那个字面量。详见文件头。
   */
  const calc = useMemo(() => {
    if (!geometry) return null;
    const materialWeight = computeMaterialWeight(
      geometry.volumeCM3,
      materialDensity
    );
    if (materialWeight === null) return null;
    return {
      materialWeight,
      volumeCM3: geometry.volumeCM3,
      surfaceAreaCM2: geometry.surfaceAreaCM2,
    };
  }, [geometry, materialDensity]);

  // ---- 把几何交给父组件 ----
  //
  // 只抛**输入**（几何 + 支撑），不抛价格 —— 价格必须服务端算，客户端
  // 算的价不能信（见 print-quote/lib/quote-server.ts 的说明）。
  //
  // 回调放进 ref：父组件每次渲染都会新建这个函数，直接进依赖数组会让
  // 这个 effect 每渲染一次就跑一次，父组件 setState → 再渲染 → 死循环。
  const onQuoteInputRef = useRef(onQuoteInput);
  useEffect(() => {
    onQuoteInputRef.current = onQuoteInput;
  }, [onQuoteInput]);

  useEffect(() => {
    const notify = onQuoteInputRef.current;
    if (!notify) return;
    if (!geometry) {
      quoteInputRef.current = null;
      notify(null);
      return;
    }
    const input: PrintQuoteInput = {
      volumeCM3: geometry.volumeCM3,
      surfaceAreaCM2: geometry.surfaceAreaCM2,
      dims: geometry.dims,
      /**
       * 支撑克重**只在新鲜的时候**给
       *
       * 不新鲜 = 手上那份是**旧尺寸 / 旧姿态**的结果。拿它去报价,弹窗里的
       * 预估价会**偏低**(服务端按这组数算)—— 所以不新鲜就摆 `null`
       * (界面摆「未计入」),由 `ensureSupport()` 在提交那一刻现算。
       */
      supportWeightG:
        supportFresh && poseSupport
          ? Math.ceil(poseSupport.supportWeightG)
          : null,
      selfSupportRatio: supportFresh && poseSupport ? supportStats.ratio : null,
      /**
       * 托底档位 —— 客户端用的哪一档(浮雕 1mm / 手办 5mm)
       *
       * 服务端拿它跟「按尺寸判定的那一档」对一下 —— 对不上就挡下来
       * (只挡「报浮雕、判成手办」那个**少收钱**的方向)。
       */
      reliefKind,
    };
    // 存一份 —— 「已经算过了就别重算」判断要用
    quoteInputRef.current = input;
    notify(input);
  }, [geometry, poseSupport, supportStats, supportFresh, reliefKind]);

  // 模型本体也要抛给父组件 —— 下单时要把文件打包上传到 R2
  const onModelChangeRef = useRef(onModelChange);
  useEffect(() => {
    onModelChangeRef.current = onModelChange;
  }, [onModelChange]);

  useEffect(() => {
    const notify = onModelChangeRef.current;
    if (!notify) return;
    notify(model ? { model, scales: appliedScales } : null);
  }, [model, appliedScales]);

  // ---- 文件上传 ----
  /**
   * 载入模型文件 —— 拖拽 / 选择文件都走这里
   *
   * ## 为什么是**一组**文件
   *
   * 带贴图的 OBJ 在工作室手上常常就是三件散着的:`model.obj` +
   * `model.mtl` + `texture.png`。以前这里只取**第一个**,而直接拖 `.obj`
   * 那条路又把 MTL / 贴图丢掉了 —— 想带贴图只能先自己打个 zip。
   *
   * 现在多选 / 一起拖进来:`.obj` 当模型,`.mtl` 与贴图按 OBJ 的 `mtllib`
   * / MTL 的 `map_Kd` 配对(`extractModelFiles()`)。只选一个文件时行为
   * 跟以前完全一样。
   */
  const loadFiles = useCallback(
    async (files: File[], assetPaths?: ReadonlyMap<File, string>) => {
      const first = files[0];
      if (!first) return;
      const loadVersion = ++modelLoadVersionRef.current;
      setUploadError(null);
      // 多个文件时先摆 OBJ 的名字顶一下 —— 解析完 `model.name` 才是真名
      setFileName(
        files.length > 1
          ? (files.find((f) => f.name.toLowerCase().endsWith(".obj"))?.name ??
              `${files.length} 个文件`)
          : first.name
      );
      setLoadPercent(0);
      setDimMode("original");
      setScaleFactor(1);
      setUniformScale(true);
      setScaleX(1);
      setScaleY(1);
      setScaleZ(1);
      setOptimalAngle(null);
      setViewerRotX(0);
      setViewerRotY(0);
      setViewerRotZ(0);
      setManualRotX(0);
      setManualRotY(0);
      setManualRotZ(0);
      // 换模型 → 支撑数据作废(新模型要重新焊接 + 重算)
      setPoseSupport(null);
      // 换模型 → 缓存键清空(新模型焊好后立刻算一次,不等 400ms 防抖)
      setSupportKey(null);
      // 换模型 → 自检结论作废(新模型还没焊)
      setMeshSummary(null);
      // 换模型 → 贴图开关复位(新模型可能压根没有贴图)
      setShowTexture(true);
      setLoadStatus("uploading");
      setLoadProgress(t("upload.reading"));
      await yieldToUI();
      try {
        setLoadStatus("parsing");
        setLoadProgress(t("upload.parsing"));
        setLoadPercent(10);
        await yieldToUI();
        const supportedUpload = files.find((file) => /\.odm$/i.test(file.name));
        if (supportedUpload) {
          const parsed = await parseModelPackage(supportedUpload);
          if (loadVersion !== modelLoadVersionRef.current) {
            revokeModelTextureUrls(parsed);
            return;
          }
          if (!parsed)
            throw new Error("模型物料包清单、文件对照关系或文件校验值无效");
          setModel(parsed);
          setLoadStatus("loading-3d");
          setLoadPercent(95);
          return;
        }
        const result = await extractModelFiles(
          files,
          (p) => {
            setLoadProgress(
              p.phase === "unzip"
                ? t("upload.extracting")
                : `${t("upload.parsingProgress")} ${p.percent}%`
            );
            setLoadPercent(p.percent);
          },
          // 大模型自动减面 + PLY 懒加载：支撑 / 预览用减面网格，
          // 体积 / 面积仍按原始模型算；PLY 不再生成 454MB OBJ 文本
          {
            maxSupportTriangles: SUPPORT_DECIMATE_MAX_TRIANGLES,
            deferObjText: true,
            assetPaths,
          }
        );
        if (loadVersion !== modelLoadVersionRef.current) {
          revokeModelTextureUrls(result.model);
          return;
        }
        if (result.error) {
          setUploadError(result.error);
          // 解析失败也要把上一个模型的贴图 URL 回收掉(否则 blob 一直占着)
          revokeModelTextureUrls(model);
          setModel(null);
          setLoadStatus("error");
          setLoadProgress("");
          setLoadPercent(0);
        } else if (result.model) {
          revokeModelTextureUrls(model);
          setModel(result.model);
          setLoadStatus("loading-3d");
          setLoadProgress(t("upload.rendering"));
          setLoadPercent(95);

          /**
           * 单位判定 —— 文件坐标不是毫米(AI 生成 / Blender 默认导出)就自动归一化
           *
           * 归一化走的是「自选尺寸」那条**已有的**路:缩放因子一填,几何、支撑
           * 几何、3D 预览一起进毫米空间重算(托底 5mm 也就落在正确的位置)。
           *
           * 不这么做的话,平台会被拉到模型下面 5 个**单位**(托底是固定毫米值),
           * 支撑比模型本身还高 3.5 倍,支撑比例算出来是几万倍 —— 报价全错。
           * 详见 `model-units.ts` 的文件头。
           */
          const check = detectModelUnitScale(
            result.model.parseResult.boundingBox.size
          );
          setUnitCheck(check.normalized ? check : null);
          if (check.normalized) {
            setDimMode("custom");
            setUniformScale(true);
            setScaleFactor(check.scale);
          }
        }
      } catch (err) {
        if (loadVersion !== modelLoadVersionRef.current) return;
        revokeModelTextureUrls(model);
        setModel(null);
        setUploadError(
          `${t("upload.failed")}${err instanceof Error ? err.message : String(err)}`
        );
        setLoadStatus("error");
        setLoadProgress("");
        setLoadPercent(0);
      }
    },
    [model, t]
  );

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    const assetPaths = new Map(
      files.map((file) => [file, file.webkitRelativePath || file.name])
    );
    void loadFiles(files, assetPaths);
    // 同一个文件再选一次也要能重新触发 change
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  /**
   * 拖文件进上传卡 —— **用共享的那一套**
   *
   * 以前这里是 `onDragOver` → true / `onDragLeave` → false:指针从卡上移到
   * 里面的图标上时 `dragleave` 会冒上来,边框颜色跟着闪一下。
   * 计数版的口径见 `features/shared/hooks/use-drop-zone.ts`。
   */
  const handleDroppedFiles = useCallback(
    (files: File[]) => {
      if (files.length > 0) {
        const assetPaths = new Map(
          files.map((file) => [file, file.webkitRelativePath || file.name])
        );
        void loadFiles(files, assetPaths);
      }
    },
    [loadFiles]
  );
  const { isDragOver, dropHandlers } =
    useDropZone<HTMLDivElement>(handleDroppedFiles);

  /**
   * 「在检查工具里看详情」—— **切到「检查」视角**,不跳页
   *
   * 2026-11-07:模型检查工具并进了这个页面(两个工具页合成一个工作台),
   * 所以这里不用再跳 —— 直接把视角切过去,模型是**同一个**,不用再拖一次、
   * 也不用再解压一次。
   */
  const openModelCheck = useCallback(() => {
    setWorkspaceTab("check");
  }, []);

  /**
   * 切换工作台视角
   *
   * 两个视角**共用一个展示区域**(同一个 `ModelViewport`,永远挂在左栏),
   * 切视角只换喂进去的数据 —— 视口不卸载,相机不动。
   *
   * 「检查」那一栏的视口数据由分析器回话才有 —— 切过去时预览的「就绪」
   * 状态要照旧置上,否则「导出模型」那几颗按钮会一直灰着。
   */
  const handleTabChange = useCallback(
    (next: WorkspaceTab) => {
      setWorkspaceTab(next);
      if (next === "check" && loadStatus === "loading-3d") {
        setLoadStatus("ready");
        setLoadPercent(100);
      }
    },
    [loadStatus]
  );

  const clearModel = () => {
    modelLoadVersionRef.current += 1;
    revokeModelTextureUrls(model);
    setModel(null);
    setUploadError(null);
    setFileName(null);
    setLoadStatus("idle");
    setLoadProgress("");
    setLoadPercent(0);
    setDimMode("original");
    setScaleFactor(1);
    setUniformScale(true);
    setScaleX(1);
    setScaleY(1);
    setScaleZ(1);
    setUnitCheck(null);
    setOptimalAngle(null);
    setPoseSupport(null);
    // 换模型 → 自检结论作废(新模型还没焊)
    setMeshSummary(null);
    // 换模型 → 回到「克重」视角(检查面板要重新分析新模型)
    setWorkspaceTab("weight");
  };

  /**
   * 「改回原始尺寸」—— 用户坚持把文件里的数字当毫米
   *
   * 工具替人换算过尺寸,得给人一个反悔的机会(万一这个文件本来就是毫米,
   * 只是特别小)。点了就回到「原始尺寸」,横幅也撤掉。
   */
  const revertToOriginalUnits = () => {
    setUnitCheck(null);
    setDimMode("original");
    setUniformScale(true);
    setScaleFactor(1);
    setScaleX(1);
    setScaleY(1);
    setScaleZ(1);
  };

  /**
   * 应用一个产品预设 —— 只取**实心率**
   *
   * 预设里的「覆盖率」那一栏是给报价那套用的(算「涂了光油的面积」)——
   * 这一栏不摆价格,也就没有那回事了(2026-11-16 把计价状态清干净时
   * 一起删的)。预设点一下只改实心率。
   */
  const applyProduct = (id: string) => {
    const p = PRODUCT_TYPES.find((x) => x.id === id);
    if (!p) return;
    setSolidRatio(p.solidRatio);
  };

  // ---- 智能摆盘 ----
  /**
   * 智能摆盘 —— 搜索支撑克重最小的姿态
   *
   * 搜索跑在 Worker 里(625 个候选姿态 × 支撑体积),主线程只发一条指令 ——
   * 摆盘那几秒页面照样能点能拖,不会卡死。
   */
  const optimizeAngle = async (_pendingScales: [number, number, number]) => {
    const client = angleClientRef.current;
    if (!model || !client) return;
    setAngleOptimizing(true);
    setAngleProgress(0);
    await yieldToUI();
    try {
      // 摆盘要跑好几秒,期间用户可能又改了尺寸 —— 用**完成时**的尺寸算,
      // 免得摆出来的支撑克重跟页面上显示的尺寸对不上
      const [sx, sy, sz] = scalesRef.current;
      const modelVolumeCM3 = model.parseResult.volumeCM3 * sx * sy * sz;
      const modelWeightG = modelVolumeCM3 * materialDensity;
      const result = await client.search(
        "main",
        {
          scales: [sx, sy, sz],
          maxHeightMM: 50,
          modelWeightG,
          params: supportParams,
        },
        (p) => setAngleProgress(p)
      );
      setOptimalAngle(result);
      setViewerRotX(result.rotX);
      setViewerRotY(result.rotY);
      setViewerRotZ(0);
      setManualRotX(result.rotX);
      setManualRotY(result.rotY);
      setManualRotZ(0);
    } catch (err) {
      console.error("Angle optimization failed:", err);
    } finally {
      setAngleOptimizing(false);
    }
  };

  const resetAngle = () => {
    setOptimalAngle(null);
    setViewerRotX(0);
    setViewerRotY(0);
    setViewerRotZ(0);
    setManualRotX(0);
    setManualRotY(0);
    setManualRotZ(0);
  };

  /**
   * 手动调整角度 —— 支撑克重由下面的 effect 重算(角度变了 → 重算)
   */
  const handleManualAngleChange = (
    axis: "X" | "Y" | "Z",
    value: number,
    _scales: [number, number, number]
  ) => {
    if (!model) return;
    if (axis === "X") {
      setManualRotX(value);
      setViewerRotX(value);
    } else if (axis === "Y") {
      setManualRotY(value);
      setViewerRotY(value);
    } else {
      setManualRotZ(value);
      setViewerRotZ(value);
    }
  };

  /**
   * 在 3D 预览里**转模型** —— 改的是打印姿态,不是相机
   *
   * 触发方式是**拖旋转控制器**(三轴彩色圆环,业界主流那套)—— 视口那边
   * 每转一下就回调一次新姿态。
   *
   * ## 姿态**不**触发支撑重算(工作室 2026-11-07 的口径)
   *
   * 转模型的时候**什么都不算** —— 支撑不跟随角度实时变化。画面上那圈支撑
   * 撤掉、支撑克重回到「—」,用户把角度摆定之后点「包裹支撑」再算一次。
   *
   * 所以这里**不需要节流**:以前要节流是因为每个事件都要往 Worker 发一条
   * 指令(`AngleOptimizerClient.pose()` 没有请求合并,发满了页面反而更卡),
   * 现在不发指令了,直接改 state 就完事。
   */
  const handlePoseChange = useCallback(
    (next: { rotX: number; rotY: number; rotZ: number }) => {
      // 画面立刻跟着转(只是姿态组的 rotation,几何不重建)
      setViewerRotX(next.rotX);
      setViewerRotY(next.rotY);
      setViewerRotZ(next.rotZ);
      // 姿态本身**立刻**跟上 —— 用户点「包裹支撑」时拿到的必须是最新角度
      setManualRotX(next.rotX);
      setManualRotY(next.rotY);
      setManualRotZ(next.rotZ);
    },
    []
  );

  // ---- 导出 ----
  const exportRotatedModel = (scales: [number, number, number]) => {
    if (!model) return;
    const [sx, sy, sz] = scales;
    const useRotX = viewerRotX;
    const useRotY = viewerRotY;
    const useRotZ = viewerRotZ;
    const isUniform = sx === sy && sy === sz;
    const hasRotation = useRotX !== 0 || useRotY !== 0 || useRotZ !== 0;
    const scaleSuffix = isUniform
      ? Math.abs(sx - 1) > 0.001
        ? `_s${sx.toFixed(3)}`
        : ""
      : `_sX${sx.toFixed(2)}_Y${sy.toFixed(2)}_Z${sz.toFixed(2)}`;
    const zSuffix = useRotZ !== 0 ? `_Z${useRotZ}` : "";
    const rotSuffix = hasRotation
      ? `_rotated_X${useRotX}_Y${useRotY}${zSuffix}`
      : "";
    const baseName = `${model.name}${rotSuffix}${scaleSuffix}`;

    /*
     * PLY 懒加载（2026-12-09）：加载时没生成 OBJ 文本 —— 这里直接出
     * **二进制 PLY**（缩放 + 旋转 + 贴底），不拼 454MB 字符串。
     */
    if (model.sourceMesh) {
      const blob = buildBinaryPlyBlob(model.sourceMesh, {
        scales: [sx, sy, sz],
        rotation: { x: useRotX, y: useRotY, z: useRotZ },
      });
      downloadBlobFile(blob, `${baseName}.ply`);
      return;
    }

    const hasMtlOrTextures =
      !!model.mtlText || (model.textureBlobs && model.textureBlobs.length > 0);

    const objText = exportRotatedObj(
      model.objText,
      { rotX: useRotX, rotY: useRotY, rotZ: useRotZ },
      {
        scaleX: sx,
        scaleY: sy,
        scaleZ: sz,
        comment: `WJP${hasRotation ? " laid-out" : ""} export · ${model.name} · X=${useRotX}° Y=${useRotY}° Z=${useRotZ}° · ${isUniform ? `scale=${sx.toFixed(3)}` : `scaleX=${sx.toFixed(3)} Y=${sy.toFixed(3)} Z=${sz.toFixed(3)}`}`,
      }
    );

    if (hasMtlOrTextures) {
      downloadModelZip(
        objText,
        model.mtlText,
        model.textureBlobs,
        model.objFileName,
        model.mtlFileName,
        baseName
      );
    } else {
      downloadObjFile(objText, baseName);
    }
  };

  // ---- 批量 ----
  const handleBatchFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const arr = Array.from(files);
    setBatchItems((prev) => [...prev, ...initBatch(arr)]);
    if (batchFileInputRef.current) batchFileInputRef.current.value = "";
  };

  const stopBatch = () => {
    const controller = batchAbortRef.current;
    batchAbortRef.current = null;
    controller?.abort();
    setBatchRunning(false);
  };

  const runBatch = async () => {
    const pending = batchItems.filter(
      (i) => i.status === "pending" || i.status === "error"
    );
    if (pending.length === 0) return;

    // 上一次可能还在收尾 —— 先把它掐掉,避免两个批次同时跑
    batchAbortRef.current?.abort();
    const resetItems = batchItems.map((i) =>
      i.status === "error"
        ? {
            ...i,
            status: "pending" as const,
            progress: 0,
            error: undefined,
            message: undefined,
            result: undefined,
          }
        : i
    );
    setBatchItems(resetItems);
    const snapshot = resetItems.filter(
      (i) => i.status === "pending" || i.status === "error"
    );
    if (snapshot.length === 0) return;

    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatchRunning(true);

    const options: BatchOptions = {
      concurrency: batchConcurrency,
      // 材料参数跟随后台 —— 批量跟单件同一口径
      materialDensity,
      supportDensity,
      supportLiftMm: clientConfig?.supportLiftMm,
      // 浮雕那档的托底(2026-11-15)—— 批量里**逐个文件**判定浮雕还是手办
      supportReliefLiftMm: clientConfig?.supportReliefLiftMm,
      supportBaseMarginMm: clientConfig?.supportBaseMarginMm,
      optimizeAngle: batchApplyAngle,
      onItemUpdate: (id, patch) => {
        setBatchItems((prev) =>
          prev.map((it) => (it.id === id ? { ...it, ...patch } : it))
        );
      },
      signal: controller.signal,
    };

    try {
      await processBatch(snapshot, options);
    } finally {
      // 只有「还是自己这一轮」才清状态 —— 取消 / 重开之后别把新一轮的
      // running 给关掉
      if (batchAbortRef.current === controller) {
        batchAbortRef.current = null;
        setBatchRunning(false);
      }
    }
  };

  const cancelBatch = () => {
    stopBatch();
  };

  const clearBatch = () => {
    stopBatch();
    setBatchItems([]);
  };

  const removeBatchItem = (id: string) => {
    const target = batchItems.find((it) => it.id === id);
    if (
      target &&
      target.status !== "pending" &&
      target.status !== "done" &&
      target.status !== "error" &&
      target.status !== "skipped"
    ) {
      // 正在处理的条目被移除 ⇒ 它手里的 Worker 没有别的机会被打断
      stopBatch();
    }
    setBatchItems((prev) => prev.filter((it) => it.id !== id));
  };

  const exportBatchItem = (item: BatchItem) => {
    if (!item.result) return;
    const angle = item.result.optimalAngle;
    if (!angle) return;
    const fileName = item.result.exportFileName || item.name;
    // PLY 懒加载：直接出二进制 PLY（不拼 OBJ 文本）
    if (item.result.sourceMesh) {
      const blob = buildBinaryPlyBlob(item.result.sourceMesh, {
        rotation: { x: angle.rotX, y: angle.rotY, z: 0 },
      });
      downloadBlobFile(
        blob,
        `${fileName}_rotated_X${angle.rotX}_Y${angle.rotY}.ply`
      );
      return;
    }
    if (!item.result.objText) return;
    const objText = exportRotatedObj(
      item.result.objText,
      { rotX: angle.rotX, rotY: angle.rotY },
      {
        comment: `WJP batch export · ${fileName} · X=${angle.rotX}° Y=${angle.rotY}°`,
      }
    );
    downloadObjFile(
      objText,
      `${fileName}_rotated_X${angle.rotX}_Y${angle.rotY}.obj`
    );
  };

  const reset = () => {
    stopBatch();
    clearModel();
    setLength(68.3);
    setWidth(80);
    setHeight(43.6);
    setSolidRatio(30);
    setShowTexture(true);
    setMode("upload");
    setDimMode("original");
    setScaleFactor(1);
    setUniformScale(true);
    setScaleX(1);
    setScaleY(1);
    setScaleZ(1);
    // 托底档位回到「自动」—— 新模型按几何重新判
    setReliefMode("auto");
    setInfoDialog(null);
    setBatchItems([]);
  };

  // 组件卸载时回收 blob URL(缩略图 + 各材质贴图)
  // 依赖 [model] —— 换模型时旧模型的 URL 也会被这一轮的 cleanup 回收掉
  useEffect(() => {
    return () => {
      revokeModelTextureUrls(model);
    };
  }, [model]);

  // 组件卸载时把还在跑的批量任务停掉 —— 不然 Worker / 摆盘客户端会在后台
  // 继续占内存
  useEffect(() => {
    return () => {
      const controller = batchAbortRef.current;
      batchAbortRef.current = null;
      controller?.abort();
    };
  }, []);

  const titleBlock = (
    <div className="flex items-center gap-3">
      <div className="size-10 rounded-xl bg-gradient-to-br from-amber-500 to-orange-600 flex items-center justify-center shadow-sm">
        <Scale className="size-5 text-white" />
      </div>
      <div>
        <h1 className="text-base sm:text-lg font-semibold tracking-tight">
          {t("header.title")}
        </h1>
        <p className="text-xs text-zinc-400">{t("header.subtitle")}</p>
      </div>
    </div>
  );

  const toolbar = (
    <div className="flex items-center gap-1.5">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setInfoDialog("algorithm")}
            className="size-8 text-zinc-400 hover:text-amber-400"
            title={t("info.algorithm.title")}
          >
            <Calculator className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="border-zinc-700 bg-zinc-900 text-zinc-100 [&>svg]:bg-zinc-900 [&>svg]:fill-zinc-900">
          {t("info.algorithm.title")}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setInfoDialog("products")}
            className="size-8 text-zinc-400 hover:text-amber-400"
            title={t("info.products.title")}
          >
            <Box className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="border-zinc-700 bg-zinc-900 text-zinc-100 [&>svg]:bg-zinc-900 [&>svg]:fill-zinc-900">
          {t("info.products.title")}
        </TooltipContent>
      </Tooltip>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon"
            onClick={() => setInfoDialog("materials")}
            className="size-8 text-zinc-400 hover:text-amber-400"
            title={t("info.materials.title")}
          >
            <Beaker className="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent className="border-zinc-700 bg-zinc-900 text-zinc-100 [&>svg]:bg-zinc-900 [&>svg]:fill-zinc-900">
          {t("info.materials.title")}
        </TooltipContent>
      </Tooltip>
      <Button
        variant="ghost"
        size="sm"
        onClick={reset}
        className="text-zinc-400 hover:text-zinc-100"
      >
        <RotateCcw className="size-4" />
        <span className="hidden sm:inline">{t("common.reset")}</span>
      </Button>
    </div>
  );

  /**
   * 卡片头部 —— 文件身份（缩略图 / 名称 / 几何标签）+ 操作按钮。
   *
   * 这是整页唯一的「模型身份」出口：体积 / 表面积 / 顶点 / 三角面 四个数
   * 以**标签**形式各出现一次，别的面板不再重复。
   */
  const modelHeader = (
    <div className="flex items-start justify-between gap-3">
      <div className="flex items-start gap-3 flex-1 min-w-0">
        {model && (
          <ObjThumbnail
            objText={model.objText}
            positions={model.parseResult.positions}
            colors={model.parseResult.vertexColors}
            size={80}
          />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-zinc-100 flex items-center gap-2">
            <Box className="size-4 text-amber-400 shrink-0" />
            <span className="truncate">{model?.name ?? fileName ?? ""}</span>
          </h3>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs">
            {geometry && (
              <Badge
                variant="outline"
                className="font-mono border-zinc-700 bg-zinc-900 text-zinc-300"
              >
                {fmt(geometry.dims[0], 1)} × {fmt(geometry.dims[1], 1)} ×{" "}
                {fmt(geometry.dims[2], 1)} mm
              </Badge>
            )}
            {geometry && (
              <Badge
                variant="outline"
                className="font-mono border-zinc-700 bg-zinc-900 text-zinc-300"
              >
                {t("stats.realVolume")} {fmt(geometry.volumeCM3, 2)} cm³
              </Badge>
            )}
            {geometry && (
              <Badge
                variant="outline"
                className="font-mono border-zinc-700 bg-zinc-900 text-zinc-300"
              >
                {t("stats.surfaceArea")} {fmt(geometry.surfaceAreaCM2, 2)} cm²
              </Badge>
            )}
            {model && (
              <Badge
                variant="outline"
                className="font-mono border-zinc-700 bg-zinc-900 text-zinc-300"
              >
                {t("stats.vertexCount")}{" "}
                {model.parseResult.vertexCount.toLocaleString()}
              </Badge>
            )}
            {model && (
              <Badge
                variant="outline"
                className="font-mono border-zinc-700 bg-zinc-900 text-zinc-300"
              >
                {t("stats.triangleCount")}{" "}
                {model.parseResult.triangleCount.toLocaleString()}
              </Badge>
            )}
            {dimMode === "custom" && (
              <Badge
                variant="outline"
                className="font-mono border-amber-500/40 text-amber-300 bg-amber-500/10"
              >
                {t("upload.scaledBy", { k: fmt(scaleFactor, 3) })}
              </Badge>
            )}
            {/* 打印前检查 —— 焊接时顺手算出来的,跟检查工具同一套判定 */}
            <MeshCheckBadge summary={meshSummary} />
            {/* 大模型减面 —— 支撑是估算的，头里挂个徽标让人一眼看见 */}
            {supportApprox ? (
              <Badge
                variant="outline"
                className="font-mono border-amber-500/40 text-amber-300 bg-amber-500/10"
              >
                {t("stats.decimatedBadge", {
                  used: supportApprox.usedTriangleCount,
                })}
              </Badge>
            ) : null}
          </div>
          {/* 有问题才渲染 —— 摆结论 + 一个「去检查工具看详情」入口 */}
          <MeshCheckIssues summary={meshSummary} onInspect={openModelCheck} />
          {/* 贴图没解析出来时,把断点摆出来(全正常时不渲染) */}
          <TextureDiagnosticNote diagnostics={model?.textureDiagnostics} />
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        {loadStatus === "ready" && optimalAngle && (
          <Button
            variant="outline"
            size="sm"
            onClick={resetAngle}
            className="border-zinc-700 bg-zinc-900 text-violet-300 hover:bg-zinc-800 hover:text-violet-200"
          >
            <RotateCcw className="size-3.5" />
            {t("angle.resetAngle")}
          </Button>
        )}
        {loadStatus === "ready" && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => exportRotatedModel(appliedScales)}
            className="border-zinc-700 bg-zinc-900 text-emerald-300 hover:bg-zinc-800 hover:text-emerald-200"
            title={
              optimalAngle
                ? t("dialog.exportRotatedTitle")
                : t("dialog.exportPlainTitle")
            }
          >
            <Download className="size-3.5" />
            {optimalAngle ? t("dialog.exportRotated") : t("dialog.exportModel")}
          </Button>
        )}
        {model && (
          <>
            <Button
              variant="outline"
              size="sm"
              onClick={() => fileInputRef.current?.click()}
              className="border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-zinc-100"
            >
              <UploadCloud className="size-3.5" />
              <span className="hidden sm:inline">{t("upload.reupload")}</span>
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={clearModel}
              className="text-zinc-500 hover:text-red-400 hover:bg-red-500/10"
              title={t("upload.removeModel")}
            >
              <X className="size-4" />
            </Button>
          </>
        )}
      </div>
    </div>
  );

  /**
   * 摆盘结果里的对比:初始角度 (0°,0°) vs 当前姿态
   *
   * `originalWeight` 是**初始角度 (0°,0°)** 的支撑克重(只跟尺寸 / 材料
   * 密度有关,跟当前角度无关),`totalSupportWeight` 是当前姿态的。
   * 省得不多(<1%)就不显示「省 X%」徽标 —— 省 0% 没意义;但两个克重
   * 数字一直摆出来(见下面的对比行)。
   */
  const poseCompare = optimalAngle
    ? comparePoseSupport(
        optimalAngle.originalWeight,
        optimalAngle.totalSupportWeight
      )
    : null;
  const savingPct = poseCompare?.savingPct ?? 0;

  /**
   * 当前姿态 —— 支撑克重标的是**这个姿态**的数
   *
   * 只看姿态本身是不是 (0°,0°,0°),不看跑没跑过智能摆盘:手动拖了角度
   * 之后摆盘结果还是空的,但姿态已经不是初始角度了,标错的话用户会以为
   * 支撑克重跟角度没关系。
   */
  const poseLabel = describePose(manualRotX, manualRotY, manualRotZ);

  /**
   * 克重栏的三个数 —— 必须能对上
   *
   * 各自向上取整(0.4 g 也显示 1 g,别显示 0 g),总克重用**两个显示值相加**,
   * 而不是 `ceil(耗材 + 支撑)` —— 后者会出现「43 + 53 = 96,总克重却写 95」
   * 这种对不上的情况,用户一算就觉得错。
   */
  const weights = weightPanelNumbers(
    calc?.materialWeight ?? 0,
    poseSupport?.supportWeightG ?? 0
  );
  const materialWeightG = weights.material;
  const supportWeightG = weights.support;

  /**
   * 右栏「克重」视角 —— 三个数(耗材 / 支撑 / 总)。
   *
   * 克重是这一页的主角:耗材克重大字号,支撑克重次一级。
   * 其余数字(体积 / 表面积 / 顶点 / 三角面)都在头部以标签出现,这里不重复。
   *
   * 2026-11-01:从右栏顶部挪到底部。克重是尺寸调的**结论**,尺寸是**输入** ——
   * 放在上面时,读者先看到两个大数字,再往下找才能改尺寸,真正要操作的
   * 输入被压在视线之外。现在顺序是「调尺寸 → 看克重」。
   *
   * 2026-11-07:摆盘结果并进这一栏(`weightColumn`)—— 摆盘跟克重本来就是
   * 一件事,拆成两栏要用户自己把两个数对上。
   */
  /**
   * 支撑那格的**四态**
   *
   * - `computing` —— 还没算出来(模型刚进来 / 正在焊)
   * - `updating` —— 算过,但**键对不上**(用户刚改了尺寸 / 转了姿态,新的
   *   还在路上)
   * - `ready` —— 新鲜
   * - `error` —— 算失败了
   *
   * 「—」不再是常态 —— 工作室 2026-11-10 点名的那条:模型刚进来三个克重数
   * 里有两个是「—」,用户以为工具坏了。现在自动算,数会自己出来。
   */
  const supportState: "computing" | "updating" | "ready" | "error" =
    supportError
      ? "error"
      : supportFresh
        ? "ready"
        : poseSupport
          ? "updating"
          : "computing";

  const weightReadout = calc ? (
    <>
      {/*
        三个数排成**一格一格**的(格子之间有分隔线),不是三个 flex 块
        挤在一起 —— 挤在一起时,支撑克重底下多一行「初始角度 0°,0°」,
        三个数字的**基线就错开了**(耗材 15 g 沉底、支撑 21 g 浮在上面、
        总克重 36 g 又落到中间),看着像没对齐。

        所以:标签一行、数一行(固定高度 + 底对齐)、注解一行(固定高度),
        三格结构完全一样 → 数字必然对齐。注解行留空也是占位,
        高度不变,三个数字不会因为谁多一行注解而错位。

        **三个数还得是同一个字号**(2026-11-12)—— 底对齐只对齐了**盒子**的
        底,不对齐**基线**:字号大一号,基线就低几像素(30px 的数比 24px 的
        低下 6px)。以前耗材克重是 `text-3xl`、另外两个是 `text-2xl`,
        三格结构一样也照样看着没对齐 —— 现在三个都是 `text-2xl`。
      */}
      <div className="rounded-lg border border-zinc-800 bg-zinc-900 overflow-hidden">
        <div className="grid grid-cols-3 divide-x divide-zinc-800">
          <div className="px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <Scale className="size-3.5 shrink-0" />
              <span className="truncate">{t("stats.materialWeight")}</span>
            </div>
            <div className="mt-1 flex h-9 items-end">
              <span className="font-mono text-2xl font-semibold leading-none tracking-tight text-amber-400">
                {materialWeightG} g
              </span>
            </div>
            {/* 体积 —— **只摆体积,不摆密度**(2026-11-16)

                工作室的要求:「不要显示具体数值」。密度跟单价是**同一类**
                东西:密度 × 体积 = 克重,克重跟工单上的克重费一比,单价就
                能被反推出来 ⇒ 访客侧一律不摆密度数值。

                体积本身留着 —— 它对访客有意义(他知道自己下单的东西有多大),
                要藏的是密度那半边。 */}
            <div className="mt-1 h-4 truncate font-mono text-[10px] text-zinc-500">
              {fmt(calc.volumeCM3, 2)}cm³
            </div>
          </div>

          <div className="px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <Compass className="size-3.5 shrink-0" />
              <span className="truncate">{t("stats.supportWeight")}</span>
            </div>
            <div className="mt-1 flex h-9 items-end">
              <span className="font-mono text-2xl font-semibold leading-none tracking-tight text-zinc-200">
                {supportState === "ready" ? (
                  `${supportWeightG} g`
                ) : supportState === "error" ? (
                  "—"
                ) : (
                  <span className="text-base font-normal text-zinc-500">
                    {supportState === "updating"
                      ? t("stats.supportUpdating")
                      : t("stats.supportComputing")}
                  </span>
                )}
              </span>
            </div>
            {/*
              这个数对应的是**哪个姿态** —— 初始角度 (0°,0°) 还是当前姿态。
              不标出来的话,用户会以为支撑克重跟角度没关系(其实改角度就改
              这个数)。跑没跑过摆盘不算数,只看姿态本身。
            */}
            <div className="mt-1 h-4 truncate text-[10px] text-zinc-500">
              {supportState === "ready"
                ? poseLabel.isInitial
                  ? t("stats.poseInitial")
                  : t("stats.poseCurrent", {
                      x: poseLabel.x,
                      y: poseLabel.y,
                      z: poseLabel.z,
                    })
                : supportState === "updating"
                  ? t("stats.supportPendingHint")
                  : supportState === "error"
                    ? t("stats.supportWeightError", {
                        reason: supportError ?? "",
                      })
                    : t("stats.supportWeightHint")}
            </div>
          </div>

          {/* 总克重 = 耗材克重 + 支撑克重 —— 打印出来还没洗支撑时，整块的重量 */}
          <div className="bg-zinc-950/60 px-3 py-2.5">
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              <Package className="size-3.5 shrink-0" />
              <span className="truncate">{t("stats.totalWeight")}</span>
            </div>
            <div className="mt-1 flex h-9 items-end">
              <span className="font-mono text-2xl font-semibold leading-none tracking-tight text-zinc-100">
                {supportState === "ready" ? (
                  `${weights.total} g`
                ) : supportState === "error" ? (
                  "—"
                ) : (
                  <span className="text-base font-normal text-zinc-500">
                    {supportState === "updating"
                      ? t("stats.supportUpdating")
                      : t("stats.supportComputing")}
                  </span>
                )}
              </span>
            </div>
            <div className="mt-1 h-4 truncate text-[10px] text-zinc-500">
              {supportState === "ready" ? t("stats.totalWeightNote") : null}
            </div>
          </div>
        </div>
      </div>

      {supportApprox ? (
        <p className="mt-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1.5 text-[10px] leading-relaxed text-amber-300">
          {t("stats.supportApproxNotice", {
            source: supportApprox.sourceTriangleCount,
            used: supportApprox.usedTriangleCount,
          })}
        </p>
      ) : null}

      {supportError && supportState === "error" && (
        <p className="mt-1 text-[11px] text-red-400">
          {t("stats.supportWeightError", { reason: supportError })}
        </p>
      )}
    </>
  ) : null;

  /**
   * 摆盘结果 —— 智能摆盘跑出来的「最佳姿态 / 省了多少料」
   *
   * 跑过摆盘才摆得出「最佳姿态 / 省了多少料」;没跑过就摆**当前姿态**
   * (初始角度 0°,0°)的样子 + 一句提示 —— 这一块空着的话,用户会以为
   * 摆盘坏了。
   *
   * 2026-11-07:从独立的一栏**并进克重栏**(见 `weightColumn`)。
   */
  const posePanel = (
    <>
      {optimalAngle ? (
        <div className="rounded-lg border border-violet-500/30 bg-violet-500/10 p-2.5">
          <div className="flex items-center gap-2 flex-wrap">
            <Compass className="size-3.5 text-violet-400" />
            <span className="text-xs text-zinc-300">
              {t("angle.best", {
                x: optimalAngle.rotX,
                y: optimalAngle.rotY,
                z: 0,
              })}
            </span>
            <Badge
              variant="outline"
              className="text-[10px] font-mono border-violet-500/40 text-violet-300 bg-violet-500/10"
            >
              {t("angle.selfSupport", {
                ratio: fmt(optimalAngle.selfSupportRatio * 100, 0),
              })}
            </Badge>
            <Badge
              variant="outline"
              className="text-[10px] font-mono border-zinc-700 bg-zinc-900 text-zinc-300"
            >
              {t("angle.supportWeight", {
                weight: Math.ceil(optimalAngle.totalSupportWeight),
              })}
            </Badge>
            <Badge
              variant="outline"
              className="text-[10px] font-mono border-zinc-700 bg-zinc-900 text-zinc-300"
            >
              {t("angle.height", {
                h: fmt(optimalAngle.rotatedHeight, 0),
              })}
            </Badge>
            {optimalAngle.laidFlat && (
              <Badge className="text-[10px] border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/10">
                {t("angle.laidFlat")}
              </Badge>
            )}
            {savingPct >= 1 && (
              <Badge
                variant="outline"
                className="text-[10px] font-mono border-emerald-500/40 text-emerald-300 bg-emerald-500/10"
                title={t("angle.savingTitle", {
                  before: Math.ceil(optimalAngle.originalWeight ?? 0),
                  after: Math.ceil(optimalAngle.totalSupportWeight),
                  pct: savingPct,
                })}
              >
                {t("angle.savingBadge", { pct: savingPct })}
              </Badge>
            )}
          </div>

          {/*
            初始角度 vs 当前姿态 —— 把两个克重直接摆出来。
            「省 X%」徽标只在省得明显(≥1%)时出现,这里始终给数字:
            省得不多的时候,用户还是要知道原本要多少支撑。
          */}
          {poseCompare && poseCompare.initialWeightG !== null && (
            <div className="mt-1 text-[10px] text-zinc-400">
              {t("angle.compareSupport", {
                initial: Math.ceil(poseCompare.initialWeightG),
                current: Math.ceil(poseCompare.currentWeightG),
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-2.5">
          <div className="flex items-center gap-2 text-xs text-zinc-300">
            <Compass className="size-3.5 text-violet-400" />
            {t("angle.currentPose", {
              x: poseLabel.x,
              y: poseLabel.y,
              z: poseLabel.z,
            })}
          </div>
          {poseSupport && (
            <p className="mt-1 font-mono text-[11px] text-zinc-400">
              {t("angle.currentSupport", {
                weight: Math.ceil(poseSupport.supportWeightG),
                ratio: fmt(supportStats.ratio * 100, 0),
              })}
            </p>
          )}
          <p className="mt-1 text-[11px] text-zinc-400">
            {t("angle.noResultHint")}
          </p>
        </div>
      )}
    </>
  );

  /**
   * **姿态与支撑卡** —— 2026-11-10
   *
   * 以前「跟姿态有关」的东西散在**三处**:智能摆盘在视口顶栏、包裹支撑 /
   * 置于平面在浮层药丸、支撑状态文字也在药丸里。药丸上挤着七样东西,
   * 用户得满屏找 —— 工作室的原话:「浮层药丸混语义 + 会换行」。
   *
   * 现在归一处 —— 克重侧栏的这一张卡:
   *
   * - **智能摆盘**(搜一个省料的角度)
   * - **当前姿态读数**(X° Y° Z°)
   * - **画出支撑**(只管画不画)+ **置于平面**(落座 + 重算)
   * - **支撑状态**(比例 · 克重 / 计算中… / 更新中… / 失败)
   * - **摆盘结果**(原来那块 `posePanel`)
   *
   * 浮层药丸从此**只管「看图」**(显示贴图 / 重置视角)。
   */
  const poseSupportCard = (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-zinc-300">
          <Compass className="size-3.5 text-violet-400" />
          {t("preview.poseAndSupport")}
        </span>
        {/* 智能摆盘 —— 从视口顶栏搬过来(所有跟姿态有关的归一处) */}
        <button
          type="button"
          onClick={() => void optimizeAngle(appliedScales)}
          disabled={angleOptimizing || !supportModelReady}
          className="text-[10px] text-violet-300 hover:text-violet-200 flex items-center gap-1 px-2 py-0.5 rounded border border-violet-400/40 bg-white/10 hover:bg-white/20 disabled:opacity-50"
        >
          {angleOptimizing ? (
            <Loader2 className="size-3 animate-spin" />
          ) : (
            <Compass className="size-3" />
          )}
          {angleOptimizing ? `${angleProgress}%` : t("angle.optimize")}
        </button>
      </div>

      {/* 当前姿态 —— 跟视口顶上那条角度条是同一份 */}
      <p className="mt-1.5 font-mono text-[11px] text-zinc-400">
        {t("angle.currentPose", {
          x: poseLabel.x,
          y: poseLabel.y,
          z: poseLabel.z,
        })}
      </p>

      {/* 两个动作 —— 一个是开关(画不画),一个是动作(落座 + 重算) */}
      <div className="mt-2 flex items-center gap-1.5">
        <button
          type="button"
          aria-pressed={showSupport}
          title={t("preview.supportTitle")}
          onClick={() => setShowSupport((s) => !s)}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-xs transition-colors ${
            showSupport
              ? "bg-amber-500/15 text-amber-300"
              : "text-zinc-500 hover:text-zinc-300"
          }`}
        >
          <Shell className="size-3.5" />
          {t("preview.support")}
        </button>
        <button
          type="button"
          title={t("preview.placeOnPlaneTitle")}
          onClick={placeOnPlane}
          className="flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-zinc-500 transition-colors hover:text-zinc-300"
        >
          <MoveDown className="size-3.5" />
          {t("preview.placeOnPlane")}
        </button>
      </div>

      {/* 支撑状态 —— 跟上面那个支撑克重是同一件事 */}
      <p className="mt-1.5 text-[11px] text-zinc-400">
        {supportState === "ready" ? (
          <span className="font-mono text-zinc-400">
            {t("preview.supportInfo", {
              ratio: Math.round(supportStats.ratio * 100),
              weight: Math.ceil(poseSupport?.supportWeightG ?? 0),
            })}
          </span>
        ) : supportState === "updating" ? (
          t("preview.supportPending")
        ) : supportState === "error" ? (
          <span className="text-red-400">
            {t("stats.supportWeightError", { reason: supportError ?? "" })}
          </span>
        ) : (
          t("preview.supportComputing")
        )}
      </p>
      <p className="mt-0.5 text-[10px] text-zinc-500">
        {t("stats.supportAutoHint")}
      </p>

      {/*
        **托底档位** —— 浮雕 1mm / 手办 5mm(2026-11-15)

        工作室的原话:「克重工具中浮雕模型不需要像手办模型5mm底部支撑，只需要1mm支撑」。

        托底**算进支撑体积** ⇒ 这一格改的是**钱**(支撑克重 → 支撑加价)。
        所以摆出来:生效的托底高度 + 判成了哪一档 + 怎么改。
      */}
      <div className="mt-2 border-t border-zinc-800 pt-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] text-zinc-500">{t("relief.label")}</span>
          <div className="flex items-center gap-1">
            {RELIEF_MODE_OPTIONS.map((opt) => {
              // 「浮雕」在几何不像浮雕时禁用 —— 见 RELIEF_MODE_OPTIONS 的注释
              const disabled =
                opt.value === "relief" && detectedReliefKind !== "relief";
              const active = reliefMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  disabled={disabled}
                  title={disabled ? t("relief.reliefDisabled") : undefined}
                  onClick={() => setReliefMode(opt.value)}
                  className={`rounded px-1.5 py-0.5 text-[10px] transition-colors ${
                    active
                      ? "bg-amber-500/15 text-amber-300"
                      : "text-zinc-500 hover:text-zinc-300"
                  } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-zinc-500`}
                >
                  {t(opt.labelKey)}
                </button>
              );
            })}
          </div>
        </div>
        <p className="mt-1 text-[10px] text-zinc-500">
          {t("relief.hint", {
            kind:
              reliefKind === "relief"
                ? t("relief.relief")
                : t("relief.figurine"),
            lift: effectiveLiftMm,
          })}
        </p>
      </div>

      {/* 摆盘结果 */}
      {posePanel}
    </div>
  );

  /**
   * 克重栏的内容 —— **三个克重数 + 姿态与支撑**
   *
   * 2026-11-07:摆盘从独立的一栏**并进克重栏**(工作台只剩「检查 / 克重」
   * 两个视角)。摆盘结果(最优姿态 / 自支撑比例 / 省 X%)本来就是克重的一
   * 部分 —— 支撑克重摆到哪个姿态最省,拆成两栏要用户自己把两个数对上。
   *
   * 顺序:三个克重数在上(这一栏的主菜),姿态与支撑卡在下。
   */
  const weightColumn = (
    <>
      {weightReadout}
      {poseSupportCard}
    </>
  );

  return (
    <TooltipProvider delayDuration={200}>
      {/*
        **整页一张脸(深色)** —— 2026-11-10

        以前上半截是浅色 stone(介绍段 + 模式切换),下半截是深色应用 ——
        工作室的原话:「页面两张脸」。现在整个外壳都是 `bg-zinc-950
        text-zinc-100`,深色那块工作台落在一块同色的底上,只剩一条边框。
      */}
      <div className="bg-zinc-950 text-zinc-100 min-h-full">
        {/* ---------- 顶部工具条 ---------- */}
        {showChrome && (
          <header className="border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur sticky top-0 z-10">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
              {titleBlock}
              {toolbar}
            </div>
          </header>
        )}

        {/* 容器封顶 1600px(2026-11-09)
            —— 以前是 1280px。右边多了一张「提交打印订单」卡(320px)之后,
            3D 视口只剩 `1280 − 48 − 336 − 400 ≈ 496px` —— 挤得没法看。 */}
        <main className="flex-1 max-w-[1600px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-10">
          {/*
            **介绍段删掉了**(2026-11-10)

            那一大段 h2 + p 是「克重计算器」独立首页的自我介绍,挂在打印
            工作台上是噪音 —— 而且它是**浅色**的,正是「两张脸」的来源。
            算法细节本来就在「克重算法」弹窗里(`info.algorithm.*`),不丢信息。

            页脚被 `showChrome={false}` 挡着,所以 `footer.tagline` 那句
            「计算在本地浏览器完成」得**在这里**单独摆一次 —— 打印服务最需要
            让用户知道的就是「模型不上传」。
          */}
          {!showChrome && (
            <p className="mb-4 max-w-[1600px] mx-auto text-xs text-zinc-500">
              {t("footer.tagline")}
            </p>
          )}

          {/* ---------- 模式切换 ----------
           **只有一个模式就不摆**(一颗只有一个选项的切换器是噪音)。 */}
          {availableModes.length > 1 && (
            <section className="mb-6 max-w-[1280px] mx-auto">
              <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-1">
                {availableModes.includes("upload") && (
                  <button
                    type="button"
                    onClick={() => setMode("upload")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors ${mode === "upload" ? "bg-amber-500 text-white shadow-sm" : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"}`}
                  >
                    <UploadCloud className="size-4" />
                    {t("modes.upload")}
                  </button>
                )}
                {availableModes.includes("manual") && (
                  <button
                    type="button"
                    onClick={() => setMode("manual")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors ${mode === "manual" ? "bg-amber-500 text-white shadow-sm" : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"}`}
                  >
                    <Pencil className="size-4" />
                    {t("modes.manual")}
                  </button>
                )}
                {availableModes.includes("batch") && (
                  <button
                    type="button"
                    onClick={() => setMode("batch")}
                    className={`flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors ${mode === "batch" ? "bg-amber-500 text-white shadow-sm" : "text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800"}`}
                  >
                    <ListChecks className="size-4" />
                    {t("modes.batch")}
                  </button>
                )}
              </div>
            </section>
          )}

          {/* ---------- 上传模式 ---------- */}
          {mode === "upload" && (
            <section className="mb-6">
              {!model && loadStatus === "idle" ? (
                /* ---------- 空状态也是深色的 ----------
                   以前那个模型检查工具**从第一屏就是深色的** —— 拖放区在
                   那一块深色面板里面。现在工作台统一用那个设计,空状态
                   也得是深色的:拖完文件之后整块不换脸。 */
                <Card
                  className={`border-2 border-dashed transition-colors cursor-pointer bg-zinc-950 text-zinc-100 ${isDragOver ? "border-amber-500 bg-amber-500/10 ring-2 ring-amber-500/30" : "border-zinc-700 hover:border-amber-500/60"}`}
                  onClick={() => fileInputRef.current?.click()}
                  {...dropHandlers}
                >
                  <CardContent className="p-10 flex flex-col items-center text-center">
                    <div
                      className={`size-16 rounded-full flex items-center justify-center mb-4 transition-colors ${isDragOver ? "bg-amber-500/20" : "bg-zinc-900"}`}
                    >
                      <UploadCloud
                        className={`size-8 ${isDragOver ? "text-amber-400" : "text-zinc-400"}`}
                      />
                    </div>
                    <h3 className="text-base font-semibold text-zinc-100 mb-1">
                      {isDragOver ? t("upload.dropNow") : t("upload.dropTitle")}
                    </h3>
                    <p className="text-sm text-zinc-400 max-w-md">
                      {isDragOver ? t("upload.dropSoon") : t("upload.dropHint")}
                    </p>
                    {uploadError && (
                      <div className="mt-3 flex items-center gap-2 text-sm text-red-300 bg-red-500/15 border border-red-500/40 px-3 py-2 rounded-md">
                        <AlertCircle className="size-4 shrink-0" />
                        <span>{uploadError}</span>
                      </div>
                    )}
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={MODEL_UPLOAD_ACCEPT}
                      multiple
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    <label className="mt-2 cursor-pointer text-xs text-zinc-300 underline underline-offset-4 hover:text-amber-300">
                      {t("upload.pickFolder")}
                      <input
                        type="file"
                        className="hidden"
                        multiple
                        {...{ webkitdirectory: "" }}
                        onChange={handleFileChange}
                      />
                    </label>
                    {!isDragOver && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-4 border-zinc-700 bg-zinc-900 text-zinc-200 hover:bg-zinc-800 hover:text-zinc-100"
                        onClick={(e) => {
                          e.stopPropagation();
                          fileInputRef.current?.click();
                        }}
                      >
                        <FileArchive className="size-4" />
                        {t("upload.pickFile")}
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ) : (
                <>
                  <ModelSettingsPanel
                    model={model}
                    loadStatus={loadStatus}
                    loadProgress={loadProgress}
                    loadPercent={loadPercent}
                    uploadError={uploadError}
                    header={modelHeader}
                    weight={weightColumn}
                    tab={workspaceTab}
                    onTabChange={handleTabChange}
                    primaryAction={quoteActionSlot}
                    dimMode={dimMode}
                    uniformScale={uniformScale}
                    scaleFactor={scaleFactor}
                    scaleX={scaleX}
                    scaleY={scaleY}
                    scaleZ={scaleZ}
                    onDimModeChange={setDimMode}
                    onUniformScaleChange={setUniformScale}
                    onScaleFactorChange={setScaleFactor}
                    onScaleXChange={setScaleX}
                    onScaleYChange={setScaleY}
                    onScaleZChange={setScaleZ}
                    unitCheck={unitCheck}
                    onRevertUnitScale={revertToOriginalUnits}
                    geometry={geometry}
                    poseSupport={poseSupport}
                    viewerRotX={viewerRotX}
                    viewerRotY={viewerRotY}
                    viewerRotZ={viewerRotZ}
                    manualRotX={manualRotX}
                    manualRotY={manualRotY}
                    manualRotZ={manualRotZ}
                    onManualAngleChange={handleManualAngleChange}
                    onPoseChange={handlePoseChange}
                    onResetAngle={resetAngle}
                    showSupport={showSupport}
                    supportLiftMm={effectiveLiftMm}
                    supportBaseMarginMm={clientConfig?.supportBaseMarginMm}
                    showTexture={showTexture}
                    onToggleTexture={() => setShowTexture((s) => !s)}
                    lighting={lighting}
                    onToggleLighting={() =>
                      setLighting((v) => (v === "lit" ? "unlit" : "lit"))
                    }
                    onFiles={handleDroppedFiles}
                    onClearModel={clearModel}
                    onViewerReady={() => {
                      setLoadStatus("ready");
                      setLoadPercent(100);
                    }}
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={MODEL_UPLOAD_ACCEPT}
                    multiple
                    onChange={handleFileChange}
                    className="hidden"
                  />
                </>
              )}
            </section>
          )}

          {/* ---------- 手动模式 ----------
              **深色**(2026-11-14)

              2026-11-10 之前这三个标签是藏着的,所以这一栏**从来没跟着改深色**
              —— 它一直是浅色的 stone 卡片。现在标签放回来了,而整个页面的外壳
              是 `bg-zinc-950`(工作室 2026-11-10 的「页面两张脸」那一条),
              浅色卡片落在深色底上就是**第二张脸**。

              ⇒ **内容一个字没动**(三个尺寸格 / 实心比例滑块 / 五个预设 /
              支撑提示 / 预估克重),只把配色换成深色那一套。 */}
          {mode === "manual" && (
            <Card className="border-zinc-800 bg-zinc-900">
              <CardContent className="pt-5 space-y-4">
                <div className="space-y-2">
                  <Label className="text-xs font-medium text-zinc-400">
                    {t("manual.dimsLabel")}
                  </Label>
                  <div className="grid grid-cols-3 gap-2">
                    <DimInput
                      label={t("axis.lengthFull")}
                      value={length}
                      onChange={setLength}
                    />
                    <DimInput
                      label={t("axis.widthFull")}
                      value={width}
                      onChange={setWidth}
                    />
                    <DimInput
                      label={t("axis.heightFull")}
                      value={height}
                      onChange={setHeight}
                    />
                  </div>
                </div>

                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <Label className="text-xs font-medium text-zinc-400">
                      {t("manual.solidRatio")}
                    </Label>
                    <span className="text-xs font-mono font-semibold text-amber-300 bg-amber-500/15 px-2 py-0.5 rounded border border-amber-500/30">
                      {solidRatio}%
                    </span>
                  </div>
                  <Slider
                    value={[solidRatio]}
                    min={1}
                    max={100}
                    step={1}
                    onValueChange={(v) => setSolidRatio(v[0] ?? 30)}
                    className="[&_[data-slot=slider-range]]:bg-amber-500 [&_[data-slot=slider-thumb]]:border-amber-500"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    {SOLID_PRESETS.map((p) => (
                      <button
                        key={p.labelKey}
                        type="button"
                        onClick={() => setSolidRatio(p.ratio)}
                        className={`text-[11px] px-2 py-0.5 rounded-full border transition-colors ${solidRatio === p.ratio ? "bg-amber-500 text-white border-amber-500" : "bg-zinc-900 text-zinc-400 border-zinc-800 hover:border-amber-500/60"}`}
                      >
                        {t(p.labelKey)} {p.ratio}%
                      </button>
                    ))}
                  </div>
                </div>

                {/* 支撑克重 —— 手动模式没有模型，支撑要上传模型后由智能摆盘算出 */}
                <div className="flex items-center justify-between rounded-lg border border-zinc-800 bg-zinc-950/60 p-2.5">
                  <div className="flex items-center gap-2">
                    <Compass className="size-3.5 text-zinc-500" />
                    <span className="text-sm text-zinc-100">
                      {t("stats.supportWeight")}
                    </span>
                    <span className="text-xs text-zinc-500">
                      {t("stats.supportNeedsModel")}
                    </span>
                  </div>
                </div>

                {/* 预估克重 —— 手动模式原本只显示总价，去掉价格后改为只给克重 */}
                {calc && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-medium text-zinc-100">
                        {t("manual.weightTitle")}
                      </span>
                      <span className="text-3xl font-bold tracking-tight text-amber-300 font-mono">
                        {Math.ceil(calc.materialWeight)} g
                      </span>
                    </div>
                    {/* 次要数据 —— 体积 / 表面积 收成一行小字 */}
                    <p className="text-[11px] text-zinc-500">
                      {t("stats.realVolume")} {fmt(calc.volumeCM3, 2)} cm³ ·{" "}
                      {t("stats.surfaceArea")} {fmt(calc.surfaceAreaCM2, 2)} cm²
                    </p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}

          {/* ---------- 批量模式 ---------- */}
          {mode === "batch" && (
            <BatchModeSection
              batchItems={batchItems}
              batchRunning={batchRunning}
              batchConcurrency={batchConcurrency}
              batchApplyAngle={batchApplyAngle}
              batchFileInputRef={batchFileInputRef}
              onPickFiles={() => batchFileInputRef.current?.click()}
              onFilesChange={handleBatchFiles}
              onRun={runBatch}
              onCancel={cancelBatch}
              onClear={clearBatch}
              onRemoveItem={removeBatchItem}
              onExportItem={exportBatchItem}
              onConcurrencyChange={setBatchConcurrency}
              onApplyAngleChange={setBatchApplyAngle}
              onDropFiles={(files) => {
                setBatchItems((prev) => [...prev, ...initBatch(files)]);
              }}
              solidRatio={solidRatio}
            />
          )}
        </main>

        {/* ---------- 说明弹窗 ---------- */}
        <PricingInfoDialogs
          infoDialog={infoDialog}
          onInfoDialogChange={setInfoDialog}
          supportLiftMm={effectiveLiftMm}
          supportBaseMarginMm={
            clientConfig?.supportBaseMarginMm ?? SUPPORT_BASE_MARGIN_MM
          }
          onApplyProduct={applyProduct}
        />

        {showChrome && (
          <footer className="border-t border-zinc-800 bg-zinc-950/60 backdrop-blur mt-auto">
            <div className="max-w-[1280px] mx-auto px-4 sm:px-6 py-5 flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-zinc-500">
              <span>{t("footer.tagline")}</span>
              <span className="font-mono">{t("footer.version")}</span>
            </div>
          </footer>
        )}
      </div>
    </TooltipProvider>
  );
}
