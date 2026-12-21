/**
 * 手办风格提示词模板 → `prompt_template` 行的**纯映射**(2026-12-21)
 *
 * ## 为什么单独一个文件
 *
 * 这批模板来自商城那套「风格模板」数据(字段是 id / name / description /
 * prompt / category / effectSpec / status)。本仓库的真理源是自己的
 * `prompt_template` 表 —— 两者字段对不上,需要一层映射。
 *
 * 映射规则放在**零 DB 依赖**的纯文件里,好处:
 * - 单测能直接喂手写数据,不起数据库
 * - seed 脚本只负责「读文件 + 写库」,不掺业务口径
 *
 * ## 几个字段怎么落
 *
 * | 源字段 | 落点 | 说明 |
 * |---|---|---|
 * | `id` | `id` | **原样保留** —— 按 id upsert,改完再跑不会建重复行 |
 * | `name` | `name` | 原样 |
 * | `description` | `description` | 源数据为空,把 `category` 填进去,免得分类信息丢掉 |
 * | `prompt` | `prompt` | 原样(不 trim,保留排版) |
 * | `effectSpec: "1x1"` | `size = "1024x1024"` | 方图 |
 * | `status: "active"` | `isActive = true` | 其余状态一律不当启用 |
 * | — | `outputMode = "separate"` | **关键** —— 提示词反复强调「single subject / no duplicate」, |
 * |   |   |   `grid` 模式会在末尾追加宫格指令,把单主体变成四宫格 ⇒ 必须 separate |
 * | — | `model = "apimart_gpt_image"` | 这批都是「基于上传参考图」的图生图,走当前默认模型 |
 * | — | `productTypeCode = null` | 不绑商品型号,免得工作台凭空多出规格表单 |
 *
 * `category` / `effectSpec` 在 `prompt_template` 表里没有对应列 —— category 塞进
 * description,effectSpec 折算成 size。**不为此加新列**:老模板一行不动,迁移成本
 * 为零。
 */

/** 源数据一行(商城「风格模板」的形状,字段都是字符串) */
export interface FigurineTemplateSeedSource {
  id: string;
  name: string;
  description: string;
  prompt: string;
  category: string;
  effectSpec: string;
  status: string;
}

/** `prompt_template` 的插入形状(只列本 seed 要写的列) */
export interface FigurinePromptTemplateRow {
  id: string;
  name: string;
  description: string;
  prompt: string;
  size: string;
  candidateCount: number;
  coverUrl: null;
  referenceImageUrl: null;
  isActive: boolean;
  outputMode: "separate";
  variables: never[];
  model: string;
  price: number;
  productTypeCode: null;
}

/** 这批模板统一走的生图模型 —— 支持「上传参考图 → 图生图」 */
export const FIGURINE_TEMPLATE_MODEL = "apimart_gpt_image";

/** 单主体提示词不能走 grid:grid 会追加四宫格指令,跟「no duplicate」冲突 */
export const FIGURINE_TEMPLATE_OUTPUT_MODE = "separate" as const;

/**
 * effectSpec → size —— 这批模板全是 `1x1`(方图),统一落 `1024x1024`。
 * 未来若出现 2x2 / 3x3,那时再决定要不要换成对应的宽高比,现在不做猜测。
 */
export const FIGURINE_TEMPLATE_SIZE = "1024x1024";

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

/**
 * 单条模板 → `prompt_template` 行
 *
 * 脏数据返回 `null`(脚本会跳过并打日志),不猜。
 * 必填:id / name / prompt。description 为空时用 category 兜底;
 * category 也为空时用一句固定中文,保证 description 非空(跟后台表单一致)。
 */
export function mapFigurineTemplateToPromptTemplate(
  raw: unknown
): FigurinePromptTemplateRow | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;

  const item = raw as Record<string, unknown>;
  const id = asString(item.id).trim();
  const name = asString(item.name).trim();
  const prompt = asString(item.prompt);
  if (!id || !name || !prompt) return null;

  const descriptionRaw = asString(item.description).trim();
  const category = asString(item.category).trim();
  const description =
    descriptionRaw || category || "手办风格模板（中国朝代服饰）";

  return {
    id,
    name,
    description,
    prompt,
    size: FIGURINE_TEMPLATE_SIZE,
    candidateCount: 4,
    coverUrl: null,
    referenceImageUrl: null,
    // 只认 active —— 未知状态不当启用(跟 shop-masks 的 normalize 同一个口径)
    isActive: asString(item.status).trim() === "active",
    outputMode: FIGURINE_TEMPLATE_OUTPUT_MODE,
    variables: [],
    model: FIGURINE_TEMPLATE_MODEL,
    price: 0,
    productTypeCode: null,
  };
}

/** 一批模板 → 行数组(丢弃脏数据) */
export function mapFigurineTemplateList(
  data: unknown
): FigurinePromptTemplateRow[] {
  if (!Array.isArray(data)) return [];
  return data
    .map(mapFigurineTemplateToPromptTemplate)
    .filter((row): row is FigurinePromptTemplateRow => row !== null);
}
