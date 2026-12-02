/**
 * 代理商免登录页：宫格 + 提交订单（2026-12-01）
 *
 * 工作室的两条要求：
 *   1. 「只做宫格」—— 4 / 9 宫格模板要能生成拼接大图、分格下载
 *   2. 「代理商链接其实已经相当于身份，因为带有 id，所以允许提交订单」
 *
 * 这一组守住四件事：
 *
 *   1. **一份措辞** —— 宫格后缀只在 `lib/grid-prompt.ts` 里，工作台与 /ext 共用
 *   2. **宫格入口** —— /ext 读 template 的 outputMode / candidateCount，出图后
 *      把拼接大图切成可见的分镜卡，能裁单格 / 全部下载（历史记录里也能切）
 *   3. **下单入口** —— SpecModal + POST /api/image-gen/orders（走外部凭据，
 *      不要求登录）
 *   4. **订单归属** —— `prompt_order.external_key_id` + `created_by = null`，
 *      不扣个人积分（外部代理商没有 credits）
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { gridLayoutOf } from "@/features/image-gen/lib/crop-grid";
import {
  appendGridPrompt,
  isGridCompositeCandidateCount,
} from "@/features/image-gen/lib/grid-prompt";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function exists(rel: string): boolean {
  return existsSync(join(ROOT, rel));
}

const VIEW = "src/features/image-gen/components/ext-image-gen-view.tsx";
const WORKBENCH =
  "src/features/image-gen/components/generate-workbench-view.tsx";
const GRID_PROMPT = "src/features/image-gen/lib/grid-prompt.ts";
const ORDER_ROUTE = "src/app/api/image-gen/orders/route.ts";
const SCHEMA = "src/db/schema.ts";
const MIGRATION = "scripts/apply-prompt-order-external-key-schema.ts";

// ============================================
// 1. 宫格 prompt —— 纯函数 + 一份措辞
// ============================================

describe("宫格 prompt 后缀", () => {
  it("只有 4 / 9 才算宫格拼接", () => {
    expect(isGridCompositeCandidateCount(4)).toBe(true);
    expect(isGridCompositeCandidateCount(9)).toBe(true);
    expect(isGridCompositeCandidateCount(1)).toBe(false);
    expect(isGridCompositeCandidateCount(2)).toBe(false);
  });

  it("4 宫格 / 9 宫格各自追加对应布局指令", () => {
    const four = appendGridPrompt("一只猫", 4);
    expect(four).toContain("一只猫");
    expect(four).toContain("2×2 四宫格布局");

    const nine = appendGridPrompt("一只猫", 9);
    expect(nine).toContain("3×3 九宫格布局");
  });

  it("非 4/9 原样返回（不改一个字）", () => {
    expect(appendGridPrompt("一只猫", 1)).toBe("一只猫");
    expect(appendGridPrompt("一只猫", 2)).toBe("一只猫");
  });

  it("空 prompt + 4/9 ⇒ 只剩后缀（服务端拼在模板 prompt 后面）", () => {
    const out = appendGridPrompt("", 4);
    expect(out.startsWith("，")).toBe(true);
    expect(out).toContain("四宫格");
  });

  it("措辞只有一份 —— 工作台 import 它，不再自己写死", () => {
    expect(read(WORKBENCH)).toContain("appendGridPrompt");
    expect(read(WORKBENCH)).not.toContain("2×2 四宫格布局");
    expect(read(GRID_PROMPT)).toContain("2×2 四宫格布局");
    expect(read(GRID_PROMPT)).toContain("3×3 九宫格布局");
  });
});

describe("宫格分格（crop-grid）", () => {
  it("2 / 4 / 9 的行列布局", () => {
    expect(gridLayoutOf(2)).toEqual({ cols: 2, rows: 1 });
    expect(gridLayoutOf(4)).toEqual({ cols: 2, rows: 2 });
    expect(gridLayoutOf(9)).toEqual({ cols: 3, rows: 3 });
    expect(gridLayoutOf(1)).toBeNull();
    expect(gridLayoutOf(3)).toBeNull();
  });
});

// ============================================
// 2. /ext 页 —— 宫格入口
// ============================================

describe("/ext 的宫格入口", () => {
  it("模板读 outputMode / candidateCount", () => {
    const src = read(VIEW);
    expect(src).toContain("outputMode?:");
    expect(src).toContain("candidateCount?:");
    expect(src).toContain("gridCountOf");
  });

  it("宫格指令 + 用户输入放到模板前面（promptFirst，避免被截断）", () => {
    const src = read(VIEW);
    expect(src).toContain("buildGridInstruction(gridCount");
    expect(src).toContain("body.prompt = userPromptBlock");
    expect(src).toContain("body.promptFirst = true");
    // 服务端真的支持前置
    const route = read("src/app/api/image-gen/submit/route.ts");
    expect(route).toContain("promptFirst?: boolean");
    expect(route).toContain("body.promptFirst");
  });

  it("没有自动分镜 / 自动切割 —— 只显示整张效果图", () => {
    const src = read(VIEW);
    expect(src).not.toContain("GridCellCard");
    expect(src).not.toContain("detectGridFromUrl");
    expect(src).not.toContain("stageIsGrid");
    expect(src).not.toContain("分镜 {index + 1}");
  });

  it("支持在效果图上手动拖拽框选（虚拟选区）", () => {
    const src = read(VIEW);
    expect(src).toContain("cropAreaRef");
    expect(src).toContain("handleCropPointerDown");
    expect(src).toContain("handleCropPointerMove");
    expect(src).toContain("handleCropPointerUp");
    expect(src).toContain("setCropRect");
    expect(src).toContain("拖拽框选");
  });

  it("选区可以下载 / 引用为参考图", () => {
    const src = read(VIEW);
    expect(src).toContain("handleDownloadCrop");
    expect(src).toContain("handleQuoteCrop");
    expect(src).toContain("cropImageRegionByRatio");
    expect(src).toContain("uploadReferenceBlob");
    expect(src).toContain("/api/public/upload");
  });

  it("操作条跟着选区走（下载 / 引用 / 下单）", () => {
    const src = read(VIEW);
    expect(src).toContain("cropToolbarStyle");
    expect(src).toContain("cropRect && !cropDragging");
    expect(src).toContain("handleDownloadCrop");
    expect(src).toContain("handleQuoteCrop");
    expect(src).toContain("handleOrderCrop");
    expect(src).toContain("清除选区");
  });

  it("点裁剪区以外会收起选区", () => {
    const src = read(VIEW);
    expect(src).toContain('document.addEventListener("pointerdown"');
    expect(src).toContain("area.contains(event.target)");
    expect(src).toContain("setCropRect(null)");
  });

  it("历史记录改成右上角图标 + 弹窗，不再堆在页面里", () => {
    const src = read(VIEW);
    expect(src).not.toContain(
      "shrink-0 border-t border-zinc-200 dark:border-zinc-800 bg-white/90"
    );
    expect(src).toContain('setPicker("history")');
    expect(src).toContain('picker === "history"');
  });

  it("模板改成横向滚动的小卡片", () => {
    const src = read(VIEW);
    expect(src).toContain("flex gap-2 overflow-x-auto");
    expect(src).toContain("w-24 shrink-0");
  });

  it("效果图按 AI 返回原样展示（不自动裁切，多张都显示）", () => {
    const src = read(VIEW);
    // 主图不裁切（原始像素尺寸摆进画布，不 object-fit: cover）
    expect(src).toContain('maxWidth: "none"');
    expect(src).not.toContain('objectFit: "cover"');

    // AI 返回的其余结果图也整张展示
    expect(src).toContain("stageUrls.slice(1)");
    // 历史缩略图不裁切内容
    expect(src).toContain("aspect-square w-full object-contain");
  });

  it("历史记录点缩略图载入舞台后同样能手动框选", () => {
    const src = read(VIEW);
    expect(src).toContain("setActiveHistory(isCurrent ? null : item)");
    expect(src).toContain("activeHistory ? activeHistory.urls : results");
    expect(src).toContain("stageComposite");
  });
});

// ============================================
// 3. /ext 页 —— 下单入口
// ============================================

describe("/ext 的下单入口", () => {
  it("结果卡上有「选择此效果下单」+ SpecModal", () => {
    const src = read(VIEW);
    expect(src).toContain("选择此效果下单");
    expect(src).toContain("SpecModal");
    expect(src).toContain("handleConfirmOrder");
  });

  it("下单针对整张效果图（selectedCell 传 0）", () => {
    expect(read(VIEW)).toContain("selectedCell: 0");
  });

  it("刷新页面后仍能从历史记录下单（不依赖当前结果）", () => {
    const src = read(VIEW);
    expect(src).toContain("OrderContext");
    expect(src).toContain("orderContext");
    expect(src).toContain("maskId: ctx.template.id");
    expect(src).toContain("demoPreviewUrl: ctx.previewUrl");
    expect(src).toContain("selectedCell: ctx.selectedCell");
    expect(src).toContain("setActiveHistory(isCurrent ? null : item)");
    expect(src).toContain("选择此效果下单");
  });

  it("提交到 /api/image-gen/orders，带代理商凭据头", () => {
    const src = read(VIEW);
    expect(src).toContain('fetch("/api/image-gen/orders"');
    expect(src).toContain('...authHeaders, "content-type": "application/json"');
  });

  it("提交成功后显示订单号", () => {
    const src = read(VIEW);
    expect(src).toContain("订单已提交");
    expect(src).toContain("orderNo");
  });
});

describe("/ext 的历史即时性与参考图", () => {
  it("新生成的结果立刻出现在历史条里（并标记「当前」）", () => {
    const src = read(VIEW);
    expect(src).toContain(`current:\${jobId}`);
    expect(src).toContain("isCurrent");
    expect(src).toContain("当前结果");
    expect(src).toContain("当前");
  });

  it("支持整张引用 + 选区引用", () => {
    const src = read(VIEW);
    expect(src).toContain("handleQuoteStageOriginal");
    expect(src).toContain("addReferenceUrl(stageComposite)");
    expect(src).toContain("引用整张原图");
    expect(src).toContain("handleQuoteCrop");
    expect(src).toContain("uploadReferenceBlob");
  });

  it("参考图支持拖拽上传", () => {
    const src = read(VIEW);
    expect(src).toContain("useDropZone");
    expect(src).toContain("dropHandlers");
    expect(src).toContain("松开以添加参考图");
  });

  it("参考图可以点开放大预览", () => {
    const src = read(VIEW);
    expect(src).toContain("setPreviewUrl(url)");
    expect(src).toContain("previewUrl");
    expect(src).toContain("关闭预览");
  });

  it("参考图最多 3 张，界面上有计数", () => {
    const src = read(VIEW);
    expect(src).toContain("const MAX_REF_IMAGES = 3");
    expect(src).toContain("{refImages.length}/{MAX_REF_IMAGES}");
    // 服务端也挡一道，防止绕过界面
    const route = read("src/app/api/image-gen/submit/route.ts");
    expect(route).toContain("TOO_MANY_REFERENCE_IMAGES");
    // 文案按当前通道的上限拼（外部 3 / 登录 10）
    expect(route).toContain(`参考图最多 \${maxUserRefs} 张`);
  });

  it("不再有顶部 header，品牌放进左侧面板；历史走右上角图标", () => {
    const src = read(VIEW);
    expect(src).not.toContain("<header");
    expect(src).toContain("品牌 / 配额");
    expect(src).toContain('setPicker("history")');
    expect(src).toContain("返回当前");
  });

  it("右侧复用画布模块的 InfiniteCanvas（不是自己写的一套缩放容器）", () => {
    const src = read(VIEW);
    expect(src).toContain("InfiniteCanvas");
    expect(src).toContain('tool="pan"');
    expect(src).toContain("onViewportChange={setViewport}");
    // 不再有自己那套 viewerRef / setZoom / 滚动平移
    expect(src).not.toContain("viewerRef");
    expect(src).not.toContain("handlePanPointerDown");
    expect(src).not.toContain("m-auto shrink-0");
  });

  it("画布区域占满剩余高度、没有边框盒子", () => {
    const src = read(VIEW);
    expect(src).toContain(
      'className="relative min-h-[320px] w-full flex-1 overflow-hidden"'
    );
    expect(src).not.toContain("max-h-[70vh] overflow-auto");
    expect(src).not.toContain(
      "rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900 p-4 sm:p-5 shadow-sm"
    );
  });

  it("操作按钮全在最上面：canvas 之前就已经是按钮区", () => {
    const src = read(VIEW);
    const actionAt = src.indexOf("选择此效果下单");
    const canvasAt = src.indexOf("<InfiniteCanvas");
    expect(actionAt).toBeGreaterThan(-1);
    expect(canvasAt).toBeGreaterThan(actionAt);
    // 其余结果图悬浮在画布底部，不占布局高度
    expect(src).toContain("其余结果图 —— 悬浮在画布底部");
    expect(src).toContain('className="absolute bottom-3 left-1/2 z-30');
  });

  it("100% = contain 居中（整张图完整显示，不撑出滚动条）", () => {
    const src = read(VIEW);
    expect(src).toContain("handleImageLoad");
    expect(src).toContain("naturalWidth");
    expect(src).toContain("naturalHeight");
    expect(src).toContain("const [fitScale, setFitScale] = useState(1)");
    expect(src).toContain("Math.min(");
    expect(src).toContain("(canvasSize.width - naturalSize.width * fit) / 2");
  });

  it("缩放 / 平移走画布 viewport，百分比按「装得下」算", () => {
    const src = read(VIEW);
    expect(src).toContain("const [viewport, setViewport]");
    expect(src).toContain("const zoomPercent =");
    expect(src).toContain("applyZoomPercent");
    expect(src).toContain("resetZoom");
    expect(src).toContain("ZoomIn");
    expect(src).toContain("ZoomOut");
    // 百分比按钮定宽，缩放时不挤动旁边按钮
    expect(src).toContain("w-11");
  });

  it("裁剪是显式开启的（默认只缩放 / 平移画面）", () => {
    const src = read(VIEW);
    expect(src).toContain("const [cropMode, setCropMode] = useState(false)");
    expect(src).toContain('cropMode ? "退出裁剪" : "裁剪"');
    expect(src).toContain("toggleCropMode");
    // 各项裁剪操作文案都带「裁剪」
    expect(src).toContain('"裁剪下载"');
    expect(src).toContain('"裁剪引用"');
    expect(src).toContain('"裁剪下单"');
  });

  it("裁剪操作条是屏幕坐标、固定大小，并且夹在画布内", () => {
    const src = read(VIEW);
    expect(src).toContain("const cropScreenRect = useMemo");
    expect(src).toContain("const barWidth = 280");
    expect(src).toContain("Math.min(Math.max(8, left), maxLeft)");
    expect(src).toContain("Math.min(Math.max(8, cropScreenRect.top), maxTop)");
    // 不在被缩放的层里画操作条
    expect(src).not.toContain('transform: "translate(8px, -50%)"');
  });

  it("平移 / 滚轮缩放交给画布工具（点「裁剪」才进框选）", () => {
    const src = read(VIEW);
    expect(src).toContain("滚轮缩放、拖动平移");
    expect(src).toContain("点「裁剪」可框选");
    // 选区在独立的裁剪层里（不跟画布一起放大）
    expect(src).toContain("absolute inset-0 z-20 cursor-crosshair");
  });
});

// ============================================
// 4. 订单接口 —— 只认外部凭据，归属写 external_key_id
// ============================================

describe("POST /api/image-gen/orders", () => {
  it("路由存在，显式声明 runtime / maxDuration", () => {
    expect(exists(ORDER_ROUTE)).toBe(true);
    const src = read(ORDER_ROUTE);
    expect(src).toContain('export const runtime = "nodejs"');
    expect(src).toContain("export const maxDuration");
  });

  it("链接即身份 —— 只认外部凭据，不要 session", () => {
    const src = read(ORDER_ROUTE);
    expect(src).toContain("requireExternalApiKey");
    expect(src).toContain("resolveExternalCredentialKeyId");
    expect(src).toContain("AUTH_REQUIRED");
  });

  it("归属写 external_key_id，createdBy 置 null", () => {
    const src = read(ORDER_ROUTE);
    expect(src).toContain("externalKeyId: keyId");
    expect(src).toContain("createdBy: null");
  });

  it("外部代理商没有 credits —— 不扣分（线下结算）", () => {
    const src = read(ORDER_ROUTE);
    expect(src).toContain("creditsCharged: 0");
    expect(src).not.toContain("consumeCredits");
  });

  it("订单形状跟 demo 流一致（composite + 分镜索引）", () => {
    const src = read(ORDER_ROUTE);
    expect(src).toContain(
      "candidates: JSON.stringify([[input.demoPreviewUrl]])"
    );
    expect(src).toContain("selections: JSON.stringify([finalSelectedCell])");
    expect(src).toContain('status: "SELECTED"');
  });

  it("宫格 selectedCell 校验（缺失 / 越界都拒）", () => {
    const src = read(ORDER_ROUTE);
    expect(src).toContain("请先在效果图上选一个分镜");
    expect(src).toContain("超出范围");
  });

  it("模板白名单仍然生效", () => {
    expect(read(ORDER_ROUTE)).toContain(
      "verify.allowedMasks.includes(input.maskId)"
    );
  });
});

// ============================================
// 5. schema / 迁移
// ============================================

describe("订单归属列", () => {
  it("prompt_order 有 external_key_id（可空）", () => {
    const src = read(SCHEMA);
    const start = src.indexOf("export const promptOrder = pgTable");
    const next = src.indexOf("\nexport const", start + 10);
    const block = src.slice(start, next > 0 ? next : undefined);
    const line = block
      .split("\n")
      .find((l) => l.includes('externalKeyId: text("external_key_id")'));
    expect(line).toBeTruthy();
    expect(line).not.toContain("notNull");
  });

  it("迁移脚本幂等 + dry-run + 不回填", () => {
    expect(exists(MIGRATION)).toBe(true);
    const src = read(MIGRATION);
    expect(src).toContain("ADD COLUMN IF NOT EXISTS");
    expect(src).toContain("CREATE INDEX IF NOT EXISTS");
    expect(src).toContain("--dry-run");
    expect(src).not.toMatch(/UPDATE\s+"?prompt_order"?/i);
  });

  it("package.json 登记了迁移命令", () => {
    expect(read("package.json")).toContain(
      "migrate:apply-prompt-order-external-key"
    );
  });

  it("schema-drift 知道这一列该跑哪条命令", () => {
    expect(read("src/features/shared/lib/schema-drift.ts")).toContain(
      '"prompt_order.external_key_id"'
    );
  });
});
