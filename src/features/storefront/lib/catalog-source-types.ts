/**
 * 商品目录的「后台配置」—— 纯类型
 *
 * ## 为什么要有这个类型
 *
 * 2026-11-08 那次把**价**接到了 DB(`price-source-types.ts`)。2026-11-14
 * 工作室要求把**目录本身**也接上 ——「电商产品获取后台配置管理好的产品」:
 * 后台 `/admin/products` 里把某个型号**下架**,商城就该看不到它;改了**名字**
 * / **排序**,商城就该跟着变。
 *
 * 这份类型说的是:**后台配置下来的那些东西**。
 *
 * ## 它跟 `PriceSource` 的关系
 *
 * 两份来源是**同一个 DB 读**里拿到的(`product` 表的两组列),但**口径不一样**:
 *
 * | | `PriceSource` | `CatalogSource`(本文件) |
 * |---|---|---|
 * | 键 | 型号 code | 型号 code |
 * | 值的粒度 | 价 | 上架状态 / 名字 / 排序 |
 * | 缺一行时 | 退回代码常量的价 | **当作上架**(回退代码默认) |
 * | 读失败时 | `degraded = true` | `degraded = true` |
 *
 * 两者**都不许加必填字段** —— `db-price.test.ts` 里的 `priceSourceWith()`
 * 手写了一个 `PriceSource` 字面量,加必填字段会当场编译不过。
 *
 * ## 为什么单独一个文件
 *
 * `price-source.ts` 要 import `@/db`(那是服务端的事)。这个文件是**纯类型**,
 * 客户端组件可以安全 `import type` —— 类型 import 在编译期就被抹掉,
 * 不会把 `@/db` 拖进任何客户端 bundle。
 */

/**
 * DB `product.status` 的取值
 *
 * ⚠️ **故意是 `string` 而不是 `"active" | "inactive"`** ——
 * Drizzle 的 `text(..., { enum })` 只在 TS 层收窄,**DB 里没有 CHECK 约束**
 * ⇒ 那一列可以是任意字符串。
 *
 * 判定口径见 `catalog-apply.ts` 的 `isCatalogTypeActive()`:
 * **只有 `status === "active"` 才上架**(跟小程序那条链路
 * `image-gen/lib/product-capability.ts` 一个口径 —— 它是
 * `status !== "active"` 就跳过)。
 */

/** DB 的一行 —— 只声明这个模块用得到的字段 */
export interface CatalogTypeRow {
  /** 型号 code(R / A / P / RM / LB / M)—— join key */
  readonly code: string;
  /** 型号名(中文) */
  readonly name: string;
  /** 型号名(英文) */
  readonly nameEn: string;
  /** 上架状态 —— 见上面那个说明 */
  readonly status: string;
  /** 数字越小越靠前(后台自己填) */
  readonly sortOrder: number;
  /** 强调色 */
  readonly accent: string;
}

/** 一个型号的后台配置 */
export interface CatalogTypeConfig {
  /** 型号 code */
  readonly code: string;
  /** 型号名(中文)—— **空 ⇒ 用代码常量**(`null` 表示「没配」) */
  readonly name: string | null;
  /** 型号名(英文)—— 同上 */
  readonly nameEn: string | null;
  /** 上架状态 —— 原样存,判定在 `isCatalogTypeActive()` */
  readonly status: string;
  /** 数字越小越靠前 */
  readonly sortOrder: number;
  /** 强调色 —— **空 ⇒ 用代码常量** */
  readonly accent: string | null;
}

/* -------------------------------------------------------------------------- */
/*  设计级(2026-12-08)                                                         */
/* -------------------------------------------------------------------------- */

/**
 * 设计级的**风格定义**（2026-12-09，2026-12-09 晚改成自由填写）
 *
 * 每件商品可以有自己的风格列表（后台「商品」里逐行增删），**风格名自由填写**，
 * 不再限制在固定字典里。
 *
 * - `id` —— 稳定标识（自定义风格用 `sty_…`；老数据 / 字典风格用字典 id）
 * - `surchargeCents` —— 这个风格的**加价**（分）。结算按它算钱，所以必须显式存。
 * - `maskId` —— 这个风格用哪个效果模板（`product_effect.id`）；空 = 用设计级默认。
 *
 * 老数据（2026-12-08 的 `{styleId, name?, maskId?}`）在归一化时兼容：
 * `id` 取 `styleId`，`surchargeCents` / `name` 缺失时回退到全局字典。
 */
export interface StorefrontStyleConfig {
  /** 稳定 id（自定义风格 `sty_…`；字典风格 = 字典 id） */
  readonly id: string;
  /** 展示名（自由填写）—— null = 用字典里的名字 */
  readonly name: string | null;
  readonly nameEn?: string | null;
  /** 加价（分）—— null = 用字典里的价（自定义风格没有字典 ⇒ 按 0） */
  readonly surchargeCents: number | null;
  /** 这个风格用哪个效果模板（`product_effect.id`）—— 空 = 用默认 */
  readonly maskId?: string | null;
  /**
   * **类型归属**(2026-12-22)—— `single` / `couple` / `human_pet` / `pet_only`。
   *
   * 手办类商品的一个商品有 4 个类型、每个类型 16 个风格 ⇒ 靠这个字段分组,
   * 前端的「类型」选择器按它过滤风格。null = 没分组(老数据)。
   */
  readonly figureType?: string | null;
}

/**
 * DB 里读出来的**原始**风格行（全部可空 —— 兼容 2026-12-08 的老形状）
 *
 * 归一化（补 id / name / surcharge）在 `catalog-apply.ts` 的 `normalizeStyles()`。
 */
export interface StorefrontStyleRowInput {
  readonly id?: string | null;
  /** 老字段（2026-12-08）：字典 id */
  readonly styleId?: string | null;
  readonly name?: string | null;
  readonly nameEn?: string | null;
  readonly surchargeCents?: number | null;
  readonly maskId?: string | null;
  /** 类型归属（2026-12-22）：single / couple / human_pet / pet_only */
  readonly figureType?: string | null;
}

/**
 * 商品详情图文块（2026-12-25）
 *
 * 每件商品自己的详情图文区：图片 + 标题 + 描述，数组顺序 = 详情页展示顺序。
 * `image` 必须有值（空图块在归一化时会被丢掉）；标题 / 描述可空。
 */
export interface StorefrontDetailBlock {
  readonly image: string;
  readonly title: string | null;
  readonly description: string | null;
}

/** DB 里读出来的**原始**详情图文行（宽松形状，兼容手改 / 老数据） */
export interface StorefrontDetailBlockInput {
  readonly image?: string | null;
  readonly title?: string | null;
  readonly description?: string | null;
}

/**
 * DB `storefront_design` 的一行 —— 只声明这个模块用得到的字段
 *
 * **每一列都可空** —— null / 空串 = 「没配」,回退到 `mock-catalog.ts` 的
 * 代码常量。`images` 是 jsonb,存 `string[] | null`。
 */
export interface StorefrontDesignRow {
  readonly handle: string;
  readonly title: string | null;
  readonly titleEn: string | null;
  readonly subtitle: string | null;
  readonly subtitleEn: string | null;
  readonly description: string | null;
  readonly thumbnail: string | null;
  readonly coverUrl: string | null;
  readonly images: string[] | null;
  readonly badge: string | null;
  readonly leadTimeDays: number | null;
  readonly isActive: boolean | null;
  readonly sortOrder: number | null;
  /** 生图定制用的 maskId（`product_effect.id`）—— 可空 */
  readonly maskId?: string | null;
  /** 逐风格的效果模板：styleId → maskId（2026-12-08，已被 `styles` 取代） */
  readonly styleMasks?: Record<string, string> | null;
  /** 设计级的风格列表（2026-12-09）—— **原始行**，归一化在 catalog-apply */
  readonly styles?: readonly StorefrontStyleRowInput[] | null;
  /** 商品详情图文块（2026-12-25）—— **原始行**，归一化在 catalog-apply */
  readonly detailBlocks?: readonly StorefrontDetailBlockInput[] | null;
}

/**
 * 一件设计的后台配置(归一化之后)
 *
 * 文本字段:空 ⇒ `null`(=「没配」,用代码常量)。
 */
export interface StorefrontDesignConfig {
  readonly handle: string;
  readonly title: string | null;
  readonly titleEn: string | null;
  readonly subtitle: string | null;
  readonly subtitleEn: string | null;
  readonly description: string | null;
  readonly thumbnail: string | null;
  readonly coverUrl: string | null;
  readonly images: readonly string[] | null;
  readonly badge: string | null;
  readonly leadTimeDays: number | null;
  readonly isActive: boolean | null;
  readonly sortOrder: number | null;
  /** 生图定制用的 maskId（`product_effect.id`）—— 可空 */
  readonly maskId?: string | null;
  /** 逐风格的效果模板：styleId → maskId（2026-12-08，已被 `styles` 取代） */
  readonly styleMasks?: Record<string, string> | null;
  /** 设计级的风格列表（2026-12-09）—— null / 空 = 用全局默认 */
  readonly styles?: readonly StorefrontStyleConfig[] | null;
  /** 商品详情图文块（2026-12-25）—— null / 空 = 不显示详情图文区 */
  readonly detailBlocks?: readonly StorefrontDetailBlock[] | null;
}

/** 商品目录的「后台配置」快照 */
export interface CatalogSource {
  /**
   * 型号 code → 后台配置
   *
   * **稀疏的** —— DB 里有的型号才有键。**没有键 = 这个型号没被后台管过**
   * ⇒ 一切按代码常量走(上架、原序、原名)。
   */
  readonly types: ReadonlyMap<string, CatalogTypeConfig>;
  /**
   * 设计 handle → 设计级配置(2026-12-08)
   *
   * **可选**(`?`):老调用点 / 单测手写的 `CatalogSource` 字面量可以不带它
   * ⇒ 不带 = 没有设计级覆盖(一切按代码常量走)。
   *
   * **稀疏的** —— DB 里有那件设计的行才有键。
   */
  readonly designs?: ReadonlyMap<string, StorefrontDesignConfig>;
  /**
   * DB **读失败**了 —— 这份配置可能不完整。
   *
   * 跟 `PriceSource.degraded` 一个口径:展示的地方可以降级,
   * **收钱的地方不许降级**(那一边看 `PriceSource`)。
   */
  readonly degraded: boolean;
  /** 读失败的原因(给日志 / 排查用);没失败是 null */
  readonly readError: string | null;
}
