import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 效果模板管理页分页(2026-12-24)
 *
 * 效果模板有 192+ 条,一次全渲染成卡片网格又长又慢 —— 加客户端分页,
 * 跟提示词模板管理页同一个交互:页码 + 范围/总数文案,筛选条件变了回第一页。
 */

const ROOT = resolve(process.cwd());
const VIEW = readFileSync(
  join(
    ROOT,
    "src/features/image-gen/admin/components/product-effects-admin-view.tsx"
  ),
  "utf8"
);

describe("效果模板管理页分页", () => {
  it("使用 antd Pagination 并按页切片渲染", () => {
    expect(VIEW).toContain("Pagination");
    expect(VIEW).toMatch(/EFFECTS_PAGE_SIZE\s*=\s*20/);
    expect(VIEW).toContain("const [page, setPage] = useState(1)");
    expect(VIEW).toContain("filtered.slice(");
    expect(VIEW).toContain("pagedEffects.map(");
    expect(VIEW).toContain("<Pagination");
    expect(VIEW).toContain("showSizeChanger={false}");
    expect(VIEW).toContain("showTotal=");
    expect(VIEW).toContain("onChange={(p) => setPage(p)}");
  });

  it("筛选条件变化 / 复制新模板后回到第一页", () => {
    const searchBlock = VIEW.slice(
      VIEW.indexOf("onChange={(e) => {"),
      VIEW.indexOf('placeholder="搜索名称或ID..."')
    );
    expect(searchBlock).toContain("setSearch(e.target.value)");
    expect(searchBlock).toContain("setPage(1)");

    const categoryBlock = VIEW.slice(
      VIEW.indexOf("value={filterCategory}"),
      VIEW.indexOf('className="w-full sm:w-40"')
    );
    expect(categoryBlock).toContain("setFilterCategory(value)");
    expect(categoryBlock).toContain("setPage(1)");

    const lineBlock = VIEW.slice(
      VIEW.indexOf("value={selectedLineId}"),
      VIEW.indexOf("options={[", VIEW.indexOf("value={selectedLineId}"))
    );
    expect(lineBlock).toContain("setSelectedLineId(v as string)");
    expect(lineBlock).toContain("setPage(1)");

    const duplicateStart = VIEW.indexOf("onSuccess: ({ data }) => {");
    const duplicateBlock = VIEW.slice(
      duplicateStart,
      VIEW.indexOf("onError: ({ error }) => {", duplicateStart)
    );
    expect(duplicateBlock).toContain(
      "setEffects((prev) => [created, ...prev])"
    );
    expect(duplicateBlock).toContain("setPage(1)");
  });
});
