/**
 * 手办风格提示词模板 seed(2026-12-21)
 *
 * 守住三件事:
 * 1. 数据文件完整(12 条、id 不重复、提示词非空)
 * 2. 纯映射口径 —— 原 id 保留、category 不丢、单主体提示词必须走 separate
 * 3. seed 脚本按 id upsert + --dry-run + 打印目标库 + package.json 登记
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  FIGURINE_TEMPLATE_MODEL,
  FIGURINE_TEMPLATE_OUTPUT_MODE,
  FIGURINE_TEMPLATE_SIZE,
  mapFigurineTemplateList,
  mapFigurineTemplateToPromptTemplate,
} from "@/features/image-gen/lib/figurine-template-seed";

const ROOT = process.cwd();
const DATA_FILE = "src/scripts/data/figurine-prompt-templates.json";
const SCRIPT = "src/scripts/seed-figurine-prompt-templates.ts";

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

const rawData = JSON.parse(read(DATA_FILE)) as unknown;
const rows = mapFigurineTemplateList(rawData);
const source = rawData as Array<Record<string, unknown>>;
/** 数据文件非空由上面的用例守住,这里给 TS 一个明确的非空断言 */
const firstSource = source[0]!;

// ============================================
// 1. 数据文件
// ============================================

describe("手办模板数据文件", () => {
  it("80 条模板,id 全部唯一(upsert 才不会互相覆盖)", () => {
    expect(rows).toHaveLength(80);
    const ids = rows.map((row) => row.id);
    expect(new Set(ids).size).toBe(80);
    expect(ids).toContain("6b2265203053ab4876ab9ff2");
    expect(ids).toContain("6b2343ff3053ab4876aba00e");
    expect(ids).toContain("6b223d463053ab4876ab9fb6");
    expect(ids).toContain("6b216b673053ab4876ab9f65");
    expect(ids).toContain("6b223d073053ab4876ab9fb4");
  });

  it("每条都有非空的 name / prompt,且 effectSpec 是 1x1", () => {
    for (const item of source) {
      expect(typeof item.id).toBe("string");
      expect(String(item.name).length).toBeGreaterThan(0);
      expect(String(item.prompt).length).toBeGreaterThan(200);
      expect(item.effectSpec).toBe("1x1");
    }
  });

  it("提示词是「单主体 / no duplicate」那批,必须保留原文", () => {
    const first = source.find((item) => item.id === "6b2265203053ab4876ab9ff2");
    expect(String(first?.prompt)).toContain("Chinese dynasty costume");
    expect(String(first?.prompt)).toContain("ART-TOY HAIRSTYLE");
    expect(String(first?.prompt)).toContain("No：bust");
  });
});

// ============================================
// 2. 纯映射
// ============================================

describe("手办模板 → prompt_template 映射", () => {
  it("原 id 原样保留(name / prompt 也不改)", () => {
    const row = mapFigurineTemplateToPromptTemplate(firstSource);
    expect(row?.id).toBe(firstSource.id);
    expect(row?.name).toBe(firstSource.name);
    expect(row?.prompt).toBe(firstSource.prompt);
  });

  it("description 为空时用 category 兜底 —— 分类信息不丢", () => {
    const row = mapFigurineTemplateToPromptTemplate(firstSource);
    expect(firstSource.description).toBe("");
    expect(row?.description).toBe(firstSource.category);
    expect(row?.description).toBe("Q版全身");
  });

  it("category / description 都空时用固定中文兜底(后台表单要求非空)", () => {
    const row = mapFigurineTemplateToPromptTemplate({
      id: "x1",
      name: "测试",
      description: "",
      category: "",
      prompt: "prompt",
      effectSpec: "1x1",
      status: "active",
    });
    expect(row?.description).toBe("手办风格模板（中国朝代服饰）");
  });

  it("effectSpec 1x1 → 1024x1024 方图", () => {
    expect(FIGURINE_TEMPLATE_SIZE).toBe("1024x1024");
    expect(rows.every((row) => row.size === "1024x1024")).toBe(true);
  });

  it("status 只认 active —— 其余状态不当启用", () => {
    expect(rows.every((row) => row.isActive === true)).toBe(true);
    const inactive = mapFigurineTemplateToPromptTemplate({
      ...firstSource,
      status: "inactive",
    });
    expect(inactive?.isActive).toBe(false);
    const unknown = mapFigurineTemplateToPromptTemplate({
      ...firstSource,
      status: "weird",
    });
    expect(unknown?.isActive).toBe(false);
  });

  it("单主体提示词必须走 separate —— grid 会追加宫格指令,跟 no duplicate 冲突", () => {
    expect(FIGURINE_TEMPLATE_OUTPUT_MODE).toBe("separate");
    expect(rows.every((row) => row.outputMode === "separate")).toBe(true);
  });

  it("模型 / 价格 / 商品绑定 / 变量走固定值", () => {
    expect(FIGURINE_TEMPLATE_MODEL).toBe("apimart_gpt_image");
    for (const row of rows) {
      expect(row.model).toBe("apimart_gpt_image");
      expect(row.price).toBe(0);
      expect(row.productTypeCode).toBeNull();
      expect(row.variables).toEqual([]);
      expect(row.candidateCount).toBe(4);
      expect(row.coverUrl).toBeNull();
      expect(row.referenceImageUrl).toBeNull();
    }
  });

  it("脏数据丢掉,不猜", () => {
    expect(mapFigurineTemplateToPromptTemplate(null)).toBeNull();
    expect(mapFigurineTemplateToPromptTemplate([])).toBeNull();
    expect(mapFigurineTemplateToPromptTemplate({ id: "" })).toBeNull();
    expect(
      mapFigurineTemplateToPromptTemplate({ id: "a", name: "" })
    ).toBeNull();
    expect(
      mapFigurineTemplateToPromptTemplate({ id: "a", name: "n", prompt: "" })
    ).toBeNull();
    expect(mapFigurineTemplateList({ data: [] })).toEqual([]);
    expect(
      mapFigurineTemplateList([null, "x", { id: "ok", name: "n", prompt: "p" }])
    ).toHaveLength(1);
  });
});

// ============================================
// 3. seed 脚本
// ============================================

describe("seed 脚本", () => {
  it("按原 id upsert(已存在则更新,不建重复行)", () => {
    const script = read(SCRIPT);
    expect(script).toContain("onConflictDoUpdate");
    expect(script).toContain("target: promptTemplate.id");
    expect(script).toContain("id: row.id");
    expect(script).toContain("updatedAt: new Date()");
  });

  it("支持 --dry-run", () => {
    const script = read(SCRIPT);
    expect(script).toContain('process.argv.includes("--dry-run")');
  });

  it("dotenv 加载排第一个,并在打印目标库之前跑", () => {
    const script = read(SCRIPT);
    const loadAt = script.indexOf('import "../../scripts/lib/load-env"');
    const printAt = script.indexOf("printDatabaseTarget(");
    expect(loadAt).toBeGreaterThanOrEqual(0);
    expect(printAt).toBeGreaterThan(loadAt);
    expect(script).toContain('from "../../scripts/lib/print-db-target"');
  });

  it("id 重复会直接停", () => {
    const script = read(SCRIPT);
    expect(script).toContain("id 重复");
    expect(script).toContain("process.exit(1)");
  });

  it("package.json 登记了 seed:figurine-templates", () => {
    const pkg = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };
    expect(pkg.scripts["seed:figurine-templates"]).toContain(
      "seed-figurine-prompt-templates"
    );
  });
});
