/**
 * 代理商免登录生图页（2026-12-01）
 *
 * 工作室的原话：「增加一个不需要登录的，因为链接有了 id 其实就已经是代理商 id 了」
 *
 * 这一组是**结构性**守卫 —— 免登录这件事一旦破了，后果是「代理商的模板白名单
 * 和月配额被绕过」，所以每一处都钉死：
 *
 * 1. **页面真的不要求登录** —— 不重定向到 `/sign-in`、不走 `permanentRedirect`
 *    桩页、`/ext` 不在 `proxy.ts` 的 `protectedRoutes` 里。
 * 2. **住在路由组外面** —— 全屏工具页(自带顶栏)。⚠️ `(marketing-atelier)/ext`
 *    **不许存在**：同一个 URL 挂两条路由，Next.js 直接报路由冲突。
 * 3. **两种提示词模式都在** —— 不选模板 ⇒「提示词」必填；选模板 ⇒「追加提示词」
 *    可空(服务端拼在模板提示词之后)。没有模板时提示词为空 ⇒ 不许提交。
 * 4. **请求头带 `x-api-key`** —— 那是代理商 id；**不发 `size` / `model`**
 *    (服务端默认，别让客户端那一份漂了)。
 * 5. **后台那条链接真的摆出来了**，且过时的「不再有公开的生图页面」文案已删。
 */

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function exists(rel: string): boolean {
  return existsSync(join(ROOT, rel));
}

/** 去掉注释 —— 扫「文案有没有删」时,注释里提到旧文案不算数 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !/^\s*(\*|\/\/)/.test(line))
    .join("\n");
}

const PAGE = "src/app/[locale]/ext/[keyId]/page.tsx";
const VIEW = "src/features/image-gen/components/ext-image-gen-view.tsx";
const ADMIN_VIEW =
  "src/features/image-gen/admin/components/external-api-keys-admin-view.tsx";
const CARD = "src/features/image-gen/components/external-image-gen-card.tsx";

// ============================================
// 1. 页面 —— 存在、不跳登录、住对地方
// ============================================

describe("免登录页路由", () => {
  it("页面存在", () => {
    expect(exists(PAGE)).toBe(true);
  });

  it("**不是** 308 / 307 桩（页面本身在那儿）", () => {
    const src = read(PAGE);
    expect(src).not.toContain("permanentRedirect");
    expect(src).not.toContain("redirect(");
  });

  it("**不重定向到登录**", () => {
    const src = read(PAGE);
    expect(src).not.toContain("sign-in");
    expect(src).not.toContain("getServerSession");
    expect(src).not.toContain("auth.api");
  });

  it("读库 ⇒ 强制动态渲染", () => {
    expect(read(PAGE)).toContain('export const dynamic = "force-dynamic"');
  });

  it("不进搜索索引（链接里带凭据）", () => {
    expect(read(PAGE)).toContain("robots");
  });

  it("服务端按代理商 id 校验（不是按 API Key 明文）", () => {
    const src = read(PAGE);
    expect(src).toContain("verifyExternalApiKeyById");
    expect(src).toContain("agentId={keyId}");
  });

  it("三种失败各有话说（配额 / 停用 / 无效）", () => {
    const src = read(PAGE);
    expect(src).toContain("quota_exceeded");
    expect(src).toContain("disabled");
    expect(src).toContain("链接无效");
  });

  it("住在路由组**外面** —— (marketing-atelier)/ext 不存在", () => {
    expect(exists("src/app/[locale]/(marketing-atelier)/ext")).toBe(false);
    expect(exists("src/app/[locale]/ext")).toBe(true);
  });

  it("/ext 不在 proxy 的 protectedRoutes 里（免登录不被中间件拦）", () => {
    const proxy = read("src/proxy.ts");
    const line = proxy
      .split("\n")
      .find((l) => l.includes("const protectedRoutes"));
    expect(line).toBeTruthy();
    expect(line).not.toContain("/ext");
    expect(line).toContain("/dashboard");
    expect(line).toContain("/admin");
  });

  it("不进 sitemap（每个代理商一条 URL，不能全进索引）", () => {
    expect(read("src/app/sitemap.ts")).not.toContain("/ext");
  });
});

// ============================================
// 2. 客户端组件 —— 两种提示词模式 + 请求头
// ============================================

describe("免登录页组件", () => {
  it("两种提示词模式都在（追加 / 必填）", () => {
    const src = read(VIEW);
    expect(src).toContain('"追加提示词"');
    expect(src).toContain('"提示词"');
    // 选了模板 ⇒ 占位符写明「追加在模板提示词之后」
    expect(src).toContain("选填 · 会追加在模板提示词之后");
    // 没选模板 ⇒ 占位符写明必填
    expect(src).toContain("描述你想要的画面（必填）");
  });

  it("不选模板 ⇒ 提示词为空不许生成", () => {
    expect(read(VIEW)).toContain(
      "if (!selectedMask && !prompt.trim()) return false;"
    );
  });

  it("请求头带代理商 id（x-api-key）", () => {
    expect(read(VIEW)).toContain('"x-api-key": agentId');
  });

  it("提交体：maskId / prompt 按需带，不发 size / model", () => {
    const src = read(VIEW);
    expect(src).toContain("body.maskId = selectedMask");
    // 2026-12-01：prompt 先过宫格后缀（appendGridPrompt），再按需带上
    expect(src).toContain("body.prompt = userPromptBlock");
    // 尺寸和模型由服务端定（模板推荐 + 白名单兜底）
    expect(src).not.toContain("body.size");
    expect(src).not.toContain("body.model");
  });

  it("复用现成接口 + 历史接口（2026-12-01 新增）", () => {
    const src = read(VIEW);
    expect(src).toContain("/api/image-gen/templates");
    expect(src).toContain("/api/image-gen/submit");
    expect(src).toContain("/api/image-gen/quota");
    expect(src).toContain("/api/image-gen/jobs/");
    expect(src).toContain("/api/image-gen/jobs?limit=");
    expect(src).toContain("/api/image-gen/orders");
    expect(src).toContain("/api/public/upload");
  });

  it("不碰工单 / 报价 / 积分那条链路", () => {
    const src = read(VIEW);
    expect(src).not.toContain("/api/print-orders");
    expect(src).not.toContain("/api/store/checkout");
    expect(src).not.toContain("/api/print-quote");
  });
});

// ============================================
// 3. 后台 —— 链接摆出来了，过时文案删了
// ============================================

describe("后台的免登录链接", () => {
  it("admin 视图里有那条链接（按代理商 id 拼路径）", () => {
    const src = read(ADMIN_VIEW);
    expect(src).toContain("extPath");
    expect(src).toContain("/ext/");
    expect(src).toContain("免登录");
  });

  it("origin 只在点击时取（渲染期不读 window）", () => {
    const src = read(ADMIN_VIEW);
    // origin 在复制那个点击处理器里取
    const handlerAt = src.indexOf("const handleCopyExtLink");
    expect(handlerAt).toBeGreaterThan(-1);
    expect(src.slice(handlerAt, handlerAt + 400)).toContain(
      "window.location.origin"
    );
    // 渲染期拼路径的那一行不碰 window —— locale 走 next-intl 的 useLocale()
    const extPathLine = src
      .split("\n")
      .find((l) => l.includes("const extPath"));
    expect(extPathLine).toBeTruthy();
    expect(extPathLine).not.toContain("window");
  });

  it("过时的「不再有公开的生图页面」文案已删", () => {
    expect(read(ADMIN_VIEW)).not.toContain("不再有公开的生图页面");
  });

  it("使用流程写的是新页面的真实步骤", () => {
    const src = read(ADMIN_VIEW);
    expect(src).toContain("打开专属链接");
    expect(src).toContain("免登录，直接进");
    expect(src).toContain("选模板（可选）");
  });
});

// ============================================
// 4. 改名 + 模板卡排版（2026-12-01）
// ============================================

describe("代理商管理（改名）", () => {
  it("后台侧边栏标题改成「代理商管理」", () => {
    expect(read("src/config/nav.ts")).toContain("代理商管理");
    expect(read("src/config/nav.ts")).not.toContain('title: "外部生图"');
    expect(read("src/features/admin/components/admin-sidebar.tsx")).toContain(
      "代理商管理:"
    );
    expect(read("messages/zh.json")).toContain(
      '"externalApiKeys": "代理商管理"'
    );
    expect(read("messages/en.json")).toContain(
      '"externalApiKeys": "Agent Management"'
    );
  });

  it("没有封面的模板不留占位图（纯文字卡）", () => {
    const src = read(VIEW);
    expect(src).toContain("handleCoverError");
    expect(src).toContain("onError={() => handleCoverError(t.id)}");
    // 旧的灰色占位方块已经删了
    expect(src).not.toContain("aspect-square rounded bg-zinc-100");
  });
});

describe("工作台那张入口卡片", () => {
  it("不再声称这一条是「免登录 · 分享给合作伙伴」", () => {
    // 注释里提到旧文案不算数 —— 只看真正渲染出来的那份
    expect(stripComments(read(CARD))).not.toContain("分享给合作伙伴");
  });

  it("指到正确的地方：免登录链接在后台生成", () => {
    const src = stripComments(read(CARD));
    expect(src).toContain("后台 → 代理商管理");
    expect(src).toContain("需登录");
  });
});
