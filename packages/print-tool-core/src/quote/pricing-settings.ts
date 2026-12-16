/**
 * 打印定价设置 —— **纯逻辑**(不碰 DB、不碰网络)
 *
 * ## 这份设置是什么
 *
 * 打印服务所有跟「钱」和「工艺」有关的参数,现在由工作室在
 * `/admin/print-pricing` 自己配:
 *
 * - **计价基础** —— 密度、单价、后处理费
 * - **支撑加价规则** —— 自支撑阈值 + **分段**(1:1~1:2 一档,超 1:2 另一档)
 * - **交期三档比例** —— 标准 0 / 加急 / 特急,按小计的百分比收
 * - **配送方式三档运费** —— 顺丰到付 ¥0 / 顺丰标快 ¥18 / 顺丰空运 ¥22(按单收)
 * - **支撑几何参数** —— 托底高度、底板留边
 * - **访客可见计价** —— 2026-11-07 加的开关:未登录的人能不能看到报价
 *
 * ## 生效值的回退链(逐字段取第一个非空)
 *
 * ```
 * DB 配置行 → PRINT_* 环境变量 → DEFAULT_CONFIG / DEFAULT_DELIVERY_RATES
 * ```
 *
 * 保留环境变量这一环,是为了**迁移那一刻不让线上价格静默变掉**:
 * 迁移脚本只建表,不写配置行 —— 配置行为空时一切照旧走环境变量,
 * 等工作室在后台第一次点保存,才把「当前生效值」固化进 DB。
 *
 * ## 为什么这个文件是纯的
 *
 * 它被服务端(报价引擎)和客户端(工具页)同时 import,所以**不能**在这里
 * import 任何服务端模块(数据库模块会把 Node 代码拖进客户端 bundle)。
 * 连库那一半在 `pricing-store.ts`。
 *
 * 纯的另一个好处:能进 `unit` project 跑单测(`src/test/` 下的 `pure` 目录),
 * 那里没有 DB。
 */

import { DEFAULT_CONFIG } from "../pricing/pricing-engine";

import { DEFAULT_DELIVERY_RATES, type DeliveryRates } from "./delivery-tier";
import { DEFAULT_SHIPPING_FEES, type ShippingFees } from "./shipping-option";

/* -------------------------------------------------------------------------- */
/*  类型                                                                       */
/* -------------------------------------------------------------------------- */

/** 材料类别 —— 模型本体 / 支撑 */
export type PrintMaterialKind = "model" | "support";

/**
 * 材料库的一行(只要报价用得到的那几个字段)
 *
 * 刻意不直接用 `PrintMaterialRow` —— 那是 Drizzle 的行类型,带 `Date`,
 * 客户端不需要。纯类型在这里定义,客户端和服务端共用一份。
 */
export type PrintMaterialLite = {
  id: string;
  code: string;
  name: string;
  kind: PrintMaterialKind;
  /** 密度 g/cm³ */
  density: number;
  /**
   * 单价 分/g
   *
   * **只有模型材料用得上** —— 支撑材料的加价走的是「分段规则」
   * (阈值 + 两档单价,见 `PrintPricingSettings`),不是材料的每克价。
   * 支撑材料行这里留 null。
   */
  unitPriceCentsPerGram: number | null;
  isActive: boolean;
  sortOrder: number;
};

/**
 * 计价设置那一行(同样只留用得到的字段)
 *
 * `modelMaterialId` / `supportMaterialId` 可空 —— null = 没指定哪一档,
 * 走环境变量 / 默认值那条路。
 */
export type PrintPricingConfigLite = {
  id: string;
  modelMaterialId: string | null;
  supportMaterialId: string | null;
  varnishFeeCents: number;
  varnishEnabled: boolean;
  /** 自支撑比例阈值(1 = 1:1)—— 低于它不收支撑费 */
  supportThreshold: number;
  /** 第一档上界(2 = 1:2)—— 超过这一档进第二档 */
  supportTier1Ratio: number;
  /** 第一档单价 分/g(1:1~1:2 那段) */
  supportTier1PriceCentsPerGram: number;
  /** 第二档单价 分/g(超过 1:2 那段) */
  supportTier2PriceCentsPerGram: number;
  supportEnabled: boolean;
  supportLiftMm: number;
  /**
   * 浮雕那档的托底高度 mm(2026-11-15)
   *
   * 工作室的原话:「克重工具中浮雕模型不需要像手办模型5mm底部支撑,只需要
   * 1mm支撑」—— 浮雕背面是平的,1mm 就够。
   *
   * 跟 `supportLiftMm`(手办那档,默认 5mm)**分两档**。
   */
  supportReliefLiftMm: number;
  supportBaseMarginMm: number;
  /** 加急(72h)比例 0~1 */
  deliveryExpressRate: number;
  /** 特急(48h)比例 0~1 */
  deliveryUrgentRate: number;
  /**
   * 顺丰到付 运费 分(2026-11-17)
   *
   * 到付 = 收件人付运费 ⇒ 我们这一档是 **¥0**。
   */
  shippingCodCents: number;
  /** 顺丰标快 运费 分(默认 1800 = ¥18) */
  shippingStandardCents: number;
  /** 顺丰空运 运费 分(默认 2200 = ¥22) */
  shippingAirCents: number;
  /**
   * 访客能不能看到计价(2026-11-07)
   *
   * 工作室的原话:「现在不登录也允许计价显示」—— 工具页的「提交打印订单」
   * 那张卡上摆出预估报价,没登录也摆。
   *
   * 关掉的话,未登录的人看不到金额(**登录后照常看得到** —— 登录了就能下单,
   * 价必须看得到)。这只管**访客**,不管已登录用户。
   */
  allowGuestPricing: boolean;
};

/**
 * 生效中的打印定价设置
 *
 * **报价引擎只认这一个形状** —— 它的输入是纯数据,不含任何「从哪儿来」
 * 的痕迹。这样引擎能被单测直接喂一份手写的设置。
 */
export type PrintPricingSettings = {
  /** 生效的模型材料 id(null = 走兜底) */
  modelMaterialId: string | null;
  /** 生效的模型材料名 —— 给界面显示 */
  modelMaterialName: string;
  /** 模型材料密度 g/cm³ —— 耗材克重按它算 */
  modelDensity: number;
  /** 模型材料单价 分/g */
  unitPriceCentsPerGram: number;
  /** 生效的支撑材料 id(null = 走兜底) */
  supportMaterialId: string | null;
  /** 生效的支撑材料名 —— 给界面显示 */
  supportMaterialName: string;
  /** 支撑材料密度 g/cm³ —— 支撑克重按它算 */
  supportDensity: number;
  /**
   * 自支撑比例阈值(1 = 1:1)—— 低于它不收支撑费
   *
   * 「本体支撑比例」= 支撑克重 ÷ 耗材克重。
   */
  supportThreshold: number;
  /**
   * 第一档上界(2 = 1:2)
   *
   * 工作室的规则(原文):「模型支撑超过 1:1 的多的支撑按照 0.5 元一克,
   * 1:2 的多的支撑按照 1 元一克」。所以超出阈值的部分分两段收:
   *
   * ```
   * r ≤ 1         不收钱
   * 1 < r ≤ 2     超出部分 × 第一档单价(0.5 元/g)
   * r > 2         再超出部分 × 第二档单价(1 元/g)
   * ```
   */
  supportTier1Ratio: number;
  /** 第一档单价 分/g —— 1:1~1:2 那段 */
  supportTier1PriceCentsPerGram: number;
  /** 第二档单价 分/g —— 超过 1:2 那段 */
  supportTier2PriceCentsPerGram: number;
  /** 支撑加价总开关 */
  supportEnabled: boolean;
  /** 后处理 / 光油固定费 分 */
  varnishFeeCents: number;
  /** 后处理是否计入报价 */
  varnishEnabled: boolean;
  /** 托底高度 mm —— 手办那档(默认 5) */
  supportLiftMm: number;
  /**
   * 浮雕那档的托底高度 mm(默认 1)
   *
   * 工作室 2026-11-15:「浮雕模型不需要像手办模型5mm底部支撑,只需要1mm支撑」。
   * 浮雕背面是平的 —— 5mm 的托底是浪费,那 5mm **是算进支撑体积的**
   * (= 占地 × 高度),也就是算进支撑克重、算进支撑加价。
   *
   * 哪一档生效由 `pricing/lib/relief-detect.ts` 判(浮雕 / 手办),
   * 用户也可以在工具页手动改。
   */
  supportReliefLiftMm: number;
  /** 底板留边 mm */
  supportBaseMarginMm: number;
  /** 各档交期加价比例(标准档恒为 0) */
  deliveryRates: DeliveryRates;
  /**
   * 各档运费 分(2026-11-17)
   *
   * 工作室的原话:「配送方式 运费按单收取 顺丰到付…顺丰标快 ¥18…顺丰空运
   * ¥22」。
   *
   * ⚠️ **跟 `deliveryRates`(交期加价比例)是两回事** —— 交期加价是**比例**
   * (按小计算),运费是**绝对金额**(按单收)。两个字段各管各的。
   */
  shippingFees: ShippingFees;
  /**
   * 访客可见计价(2026-11-07)
   *
   * 关掉的话,`POST /api/print-quote` 对未登录的人回 403
   * (`GUEST_PRICING_DISABLED`),工具页那张卡就摆「登录后可见报价」。
   *
   * **登录了的人不受影响** —— 能下单就能看价。
   */
  allowGuestPricing: boolean;
};

/**
 * 客户端需要的子集
 *
 * 工具页的**克重**是本地算的 —— 所以它只要密度和支撑几何。
 * 单价 / 后处理 / 阈值 / 交期比例**一律服务端算**,不往浏览器里发
 * (那张卡上的预估价是问服务端要的,不是本地算的)。
 */
export type ClientPrintConfig = {
  /** 模型材料密度 g/cm³ */
  modelDensity: number;
  /** 支撑材料密度 g/cm³ */
  supportDensity: number;
  /** 托底高度 mm —— 手办那档(默认 5) */
  supportLiftMm: number;
  /**
   * 浮雕那档的托底高度 mm(默认 1)
   *
   * 工具页按几何判出「这是浮雕还是手办」,再挑对应的那一档
   * (见 `pricing/lib/relief-detect.ts`)。两档都发过去 —— 判定发生在浏览器里。
   */
  supportReliefLiftMm: number;
  /** 底板留边 mm */
  supportBaseMarginMm: number;
};

/** 从生效设置里挑出客户端要的那几个数 */
export function toClientPrintConfig(
  settings: PrintPricingSettings
): ClientPrintConfig {
  return {
    modelDensity: settings.modelDensity,
    supportDensity: settings.supportDensity,
    supportLiftMm: settings.supportLiftMm,
    supportReliefLiftMm: settings.supportReliefLiftMm,
    supportBaseMarginMm: settings.supportBaseMarginMm,
  };
}

/* -------------------------------------------------------------------------- */
/*  取值与夹取                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * 读一个环境变量 —— **浏览器安全**
 *
 * 这个包要在**浏览器**里跑(工具页就在浏览器里算),而**纯浏览器环境里
 * `process` 压根不存在** ⇒ 直接 `process.env[name]` 会抛 `ReferenceError`。
 *
 * ⇒ 一律走这个 helper:有 `process` 才读,没有就当「没配」。
 *
 * ⚠️ 这**不是**「SSR / 客户端渲染出两样东西」那类分支 —— `PRINT_*` 那些
 * 变量**不是** `NEXT_PUBLIC_*`,打包器不会内联进浏览器包 ⇒ 浏览器里
 * 读到的本来就是 `undefined`,跟这里的兜底一致。
 */
function readEnv(name: string): string | undefined {
  if (typeof process === "undefined") return undefined;
  return process.env?.[name];
}

/**
 * 读一个非负数字环境变量;非法或缺失时用 fallback。
 *
 * 不合法的值静默退回默认值而不是抛错 —— 报价服务挂掉比用错价格更糟,
 * 但「配置写错了」应该被看见,所以这里把 fallback 的来源写清楚。
 *
 * (这段是从 `quote-server.ts` 搬过来的 —— 那边现在只负责算价。)
 */
function envNumber(name: string, fallback: number): number {
  const raw = readEnv(name);
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return fallback;
  return value;
}

/**
 * 读一个 0~1 之间的比例环境变量;越界 / 非法时用 fallback。
 *
 * 比例必须夹在 [0, 1] —— 加价超过 100% 是配置写错了(不是「加两倍」),
 * 这种值静默生效会让用户看到离谱的报价,比退回默认值危险。
 */
function envRate(name: string, fallback: number): number {
  const raw = readEnv(name);
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) return fallback;
  return value;
}

/** 密度必须 > 0 —— 0 算不出克重,负数是荒谬的 */
function positiveOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** 金额 / 长度可以是 0,但不能是负数 */
function nonNegativeOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

/** 比例必须落在 0~1 */
function rateOr(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : fallback;
}

/* -------------------------------------------------------------------------- */
/*  兜底值(env + 默认)                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 环境变量 + `DEFAULT_CONFIG` 那一档 —— 回退链的最后一环
 *
 * ## 环境变量清单
 *
 * 全部可选,不配就用 `pricing-engine.ts` 里 `DEFAULT_CONFIG` 的默认值:
 *
 * | 环境变量 | 含义 | 默认 |
 * |---|---|---|
 * | `PRINT_MATERIAL_DENSITY` | 模型材料密度 g/cm³ | 1.2 |
 * | `PRINT_UNIT_PRICE_CENTS_PER_GRAM` | 模型单价 分/g | 450(4.5 元/g) |
 * | `PRINT_SUPPORT_DENSITY` | 支撑材料密度 g/cm³ | 1.28 |
 * | `PRINT_VARNISH_FEE_CENTS` | 后处理固定费 分 | 1000(10 元) |
 * | `PRINT_VARNISH_ENABLED` | 后处理是否计入(`"false"` 才关) | 计入 |
 * | `PRINT_SUPPORT_THRESHOLD` | 自支撑比例阈值(1 = 1:1) | 1 |
 * | `PRINT_SUPPORT_TIER1_RATIO` | 支撑加价第一档上界(2 = 1:2) | 2 |
 * | `PRINT_SUPPORT_TIER1_PRICE_CENTS_PER_GRAM` | 第一档单价 分/g | 50(0.5 元/g) |
 * | `PRINT_SUPPORT_TIER2_PRICE_CENTS_PER_GRAM` | 第二档单价 分/g | 100(1 元/g) |
 * | `PRINT_SUPPORT_PRICE_CENTS_PER_GRAM` | **第二档单价的旧名字**(优先用上面那个) | 100 |
 * | `PRINT_SUPPORT_ENABLED` | 支撑加价总开关(`"true"` 才开) | 关 |
 * | `PRINT_SUPPORT_LIFT_MM` | 托底高度 mm(手办那档) | 5 |
 * | `PRINT_SUPPORT_RELIEF_LIFT_MM` | 托底高度 mm(**浮雕**那档,2026-11-15) | 1 |
 * | `PRINT_SUPPORT_BASE_MARGIN_MM` | 底板留边 mm | 5 |
 * | `PRINT_DELIVERY_EXPRESS_RATE` | 72 小时档加价比例(0~1) | 0.1 |
 * | `PRINT_DELIVERY_URGENT_RATE` | 48 小时档加价比例(0~1) | 0.37 |
 * | `PRINT_SHIPPING_COD_CENTS` | 顺丰到付 运费 分(2026-11-17) | 0 |
 * | `PRINT_SHIPPING_STANDARD_CENTS` | 顺丰标快 运费 分 | 1800(¥18) |
 * | `PRINT_SHIPPING_AIR_CENTS` | 顺丰空运 运费 分 | 2200(¥22) |
 * | `PRINT_ALLOW_GUEST_PRICING` | 访客可见计价(`"false"` 才关) | 开 |
 *
 * 注意:本仓库的 `.gitignore` 把 `.env*` 整个排掉了(`.env.example` 也一样),
 * 所以这份说明放在代码里 —— 环境变量的名字跟着代码走,不会因为
 * 「文档在一个没人能看到的文件里」而丢失。
 *
 * **2026-11-06 起这些变量是「兜底」,不是「唯一的调价手段」** ——
 * 后台(`/admin/print-pricing`)配过之后以后台为准。
 */
export function readPrintPricingFallback(): PrintPricingSettings {
  // 第二档单价:新名字优先,旧名字兜底(老部署上配的是那个)
  const supportTier2PriceCentsPerGram = Math.round(
    envNumber(
      "PRINT_SUPPORT_TIER2_PRICE_CENTS_PER_GRAM",
      envNumber(
        "PRINT_SUPPORT_PRICE_CENTS_PER_GRAM",
        DEFAULT_CONFIG.supportTier2Price * 100
      )
    )
  );

  return {
    modelMaterialId: null,
    modelMaterialName: "默认材料",
    modelDensity: envNumber(
      "PRINT_MATERIAL_DENSITY",
      DEFAULT_CONFIG.materialDensity
    ),
    unitPriceCentsPerGram: Math.round(
      envNumber(
        "PRINT_UNIT_PRICE_CENTS_PER_GRAM",
        DEFAULT_CONFIG.unitPrice * 100
      )
    ),
    supportMaterialId: null,
    supportMaterialName: "默认支撑",
    supportDensity: envNumber(
      "PRINT_SUPPORT_DENSITY",
      DEFAULT_CONFIG.supportDensity
    ),
    supportThreshold: envNumber(
      "PRINT_SUPPORT_THRESHOLD",
      DEFAULT_CONFIG.supportThreshold
    ),
    supportTier1Ratio: envNumber(
      "PRINT_SUPPORT_TIER1_RATIO",
      DEFAULT_CONFIG.supportTier1Ratio
    ),
    supportTier1PriceCentsPerGram: Math.round(
      envNumber(
        "PRINT_SUPPORT_TIER1_PRICE_CENTS_PER_GRAM",
        DEFAULT_CONFIG.supportTier1Price * 100
      )
    ),
    supportTier2PriceCentsPerGram: supportTier2PriceCentsPerGram,
    supportEnabled: readEnv("PRINT_SUPPORT_ENABLED") === "true",
    varnishFeeCents: Math.round(
      envNumber("PRINT_VARNISH_FEE_CENTS", DEFAULT_CONFIG.varnishFee * 100)
    ),
    varnishEnabled: readEnv("PRINT_VARNISH_ENABLED") !== "false",
    supportLiftMm: envNumber("PRINT_SUPPORT_LIFT_MM", 5),
    // 浮雕那档的托底(2026-11-15)—— 工作室:「浮雕模型不需要像手办模型5mm
    // 底部支撑,只需要1mm支撑」
    supportReliefLiftMm: envNumber("PRINT_SUPPORT_RELIEF_LIFT_MM", 1),
    supportBaseMarginMm: envNumber("PRINT_SUPPORT_BASE_MARGIN_MM", 5),
    deliveryRates: {
      standard: 0,
      express: envRate(
        "PRINT_DELIVERY_EXPRESS_RATE",
        DEFAULT_DELIVERY_RATES.express
      ),
      urgent: envRate(
        "PRINT_DELIVERY_URGENT_RATE",
        DEFAULT_DELIVERY_RATES.urgent
      ),
    },
    // 运费三档(2026-12-08)—— 圆通 ¥4(默认)/ 顺丰 ¥18 / 到付 ¥0；按单收,不乘件数
    shippingFees: {
      yto: Math.round(
        envNumber("PRINT_SHIPPING_YTO_CENTS", DEFAULT_SHIPPING_FEES.yto)
      ),
      standard: Math.round(
        envNumber(
          "PRINT_SHIPPING_STANDARD_CENTS",
          DEFAULT_SHIPPING_FEES.standard
        )
      ),
      cod: Math.round(
        envNumber("PRINT_SHIPPING_COD_CENTS", DEFAULT_SHIPPING_FEES.cod)
      ),
    },
    // 访客可见计价 —— **默认开**(工作室 2026-11-07:「现在不登录也允许
    // 计价显示」)。只有显式写 "false" 才关。
    allowGuestPricing: readEnv("PRINT_ALLOW_GUEST_PRICING") !== "false",
  };
}

/**
 * 同步快照 —— 只走 env / 默认值那一档
 *
 * DB 读不到时的兜底,也是客户端拿不到设置时的兜底。
 */
export function getPrintPricingSettingsSnapshot(): PrintPricingSettings {
  return readPrintPricingFallback();
}

/* -------------------------------------------------------------------------- */
/*  回退链的解析                                                               */
/* -------------------------------------------------------------------------- */

/**
 * 把「DB 配置行 + 材料库」解析成一份生效设置
 *
 * **纯函数** —— 不读 `process.env`,不碰 DB。env 那一档由调用方以
 * `fallback` 的形式传进来(`readPrintPricingFallback()` 造)。
 *
 * ## 逐字段的优先级
 *
 * - 密度 / 模型单价:**生效材料**的行 → fallback
 *   (单价跟着材料走 —— 「密度 1.2 的树脂就是 450 分/g」是同一个材料的事)
 * - 支撑加价规则(阈值 / 两档上界 / 两档单价):**DB 配置行** → fallback
 *   —— 这是一条**规则**,不是某个材料的属性,所以整条都在配置行里
 * - 其余(后处理 / 开关 / 几何 / 交期比例):**DB 配置行** → fallback
 *
 * ## 夹取
 *
 * 每个值都要过一遍合法性检查:密度 > 0、单价 ≥ 0、比例 ∈ [0,1]、几何 ≥ 0。
 * 后台填了离谱的值(比例 5、密度 0)时**退回 fallback**,而不是把离谱的价
 * 收上去 —— 报价链路不能因为后台手滑就崩。
 */
export function resolvePrintPricingSettings(input: {
  /** DB 里的配置行 —— 没有就是 null(还没在后台存过) */
  configRow: PrintPricingConfigLite | null | undefined;
  /** 材料库(可选,只用来找生效的那两档) */
  materials?: readonly PrintMaterialLite[];
  /** env + 默认值那一档 */
  fallback: PrintPricingSettings;
}): PrintPricingSettings {
  const { configRow, materials = [], fallback } = input;

  const findMaterial = (id: string | null | undefined) =>
    id ? (materials.find((m) => m.id === id) ?? null) : null;

  const modelMaterial = findMaterial(configRow?.modelMaterialId);
  const supportMaterial = findMaterial(configRow?.supportMaterialId);

  // 交期比例:标准档恒为 0(不落列),两档加急档从配置行读
  const deliveryRates: DeliveryRates = {
    standard: 0,
    express: rateOr(
      configRow?.deliveryExpressRate ?? fallback.deliveryRates.express,
      fallback.deliveryRates.express
    ),
    urgent: rateOr(
      configRow?.deliveryUrgentRate ?? fallback.deliveryRates.urgent,
      fallback.deliveryRates.urgent
    ),
  };

  // 第一档上界不能小于阈值 —— 否则第一档是空的,超出部分全进第二档
  const supportThreshold = positiveOr(
    configRow?.supportThreshold ?? fallback.supportThreshold,
    fallback.supportThreshold
  );
  const supportTier1Ratio = Math.max(
    supportThreshold,
    positiveOr(
      configRow?.supportTier1Ratio ?? fallback.supportTier1Ratio,
      fallback.supportTier1Ratio
    )
  );

  return {
    modelMaterialId: modelMaterial?.id ?? null,
    modelMaterialName: modelMaterial?.name ?? fallback.modelMaterialName,
    modelDensity: positiveOr(
      modelMaterial?.density ?? fallback.modelDensity,
      fallback.modelDensity
    ),
    unitPriceCentsPerGram: nonNegativeOr(
      modelMaterial?.unitPriceCentsPerGram ?? fallback.unitPriceCentsPerGram,
      fallback.unitPriceCentsPerGram
    ),
    supportMaterialId: supportMaterial?.id ?? null,
    supportMaterialName: supportMaterial?.name ?? fallback.supportMaterialName,
    supportDensity: positiveOr(
      supportMaterial?.density ?? fallback.supportDensity,
      fallback.supportDensity
    ),
    supportThreshold,
    supportTier1Ratio,
    supportTier1PriceCentsPerGram: nonNegativeOr(
      configRow?.supportTier1PriceCentsPerGram ??
        fallback.supportTier1PriceCentsPerGram,
      fallback.supportTier1PriceCentsPerGram
    ),
    supportTier2PriceCentsPerGram: nonNegativeOr(
      configRow?.supportTier2PriceCentsPerGram ??
        fallback.supportTier2PriceCentsPerGram,
      fallback.supportTier2PriceCentsPerGram
    ),
    supportEnabled: configRow?.supportEnabled ?? fallback.supportEnabled,
    varnishFeeCents: nonNegativeOr(
      configRow?.varnishFeeCents ?? fallback.varnishFeeCents,
      fallback.varnishFeeCents
    ),
    varnishEnabled: configRow?.varnishEnabled ?? fallback.varnishEnabled,
    supportLiftMm: nonNegativeOr(
      configRow?.supportLiftMm ?? fallback.supportLiftMm,
      fallback.supportLiftMm
    ),
    // 浮雕那档的托底(2026-11-15)—— 逐字段回退,跟手办那档一个口径
    supportReliefLiftMm: nonNegativeOr(
      configRow?.supportReliefLiftMm ?? fallback.supportReliefLiftMm,
      fallback.supportReliefLiftMm
    ),
    supportBaseMarginMm: nonNegativeOr(
      configRow?.supportBaseMarginMm ?? fallback.supportBaseMarginMm,
      fallback.supportBaseMarginMm
    ),
    deliveryRates,
    // 运费三档(2026-11-17)—— 逐字段回退,跟其余字段一个口径
    shippingFees: {
      // 圆通复用原来「空运」那一列（列名留历史，后台标签已改成圆通）
      yto: nonNegativeOr(
        configRow?.shippingAirCents ?? fallback.shippingFees.yto,
        fallback.shippingFees.yto
      ),
      standard: nonNegativeOr(
        configRow?.shippingStandardCents ?? fallback.shippingFees.standard,
        fallback.shippingFees.standard
      ),
      cod: nonNegativeOr(
        configRow?.shippingCodCents ?? fallback.shippingFees.cod,
        fallback.shippingFees.cod
      ),
    },
    // 访客可见计价 —— 配置行优先,没有就(env / 默认值)那一档
    allowGuestPricing:
      configRow?.allowGuestPricing ?? fallback.allowGuestPricing,
  };
}

/**
 * 后台表单用的「材料库 + 生效设置」
 *
 * 后台要同时看到「有哪些材料」和「现在生效的是哪几档」——
 * 两者是一个页面里的两块内容,一次返回省一次往返。
 */
export type PrintPricingOverview = {
  /** 生效设置 —— 表单初值 + 顶部「当前生效值」那张卡 */
  settings: PrintPricingSettings;
  /** 材料库(按 sortOrder 排) */
  materials: PrintMaterialLite[];
  /** 配置行存不存在 —— false = 还在走 env / 默认值 */
  hasConfigRow: boolean;
  /**
   * 读失败的原因(读成了才有)
   *
   * null = 读成了。**「没存过配置」和「表还没建」是两回事** —— 后者得先
   * 跑一次迁移脚本,不然后台每个写操作都会撞同一个错。所以读失败的原因
   * 要一路带到界面上,别让工作室对着「还没存过配置」的横幅发愣。
   */
  readError?: string | null;
};
