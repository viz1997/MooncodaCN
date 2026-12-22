/**
 * 后台「复制」能力(2026-12-21)
 *
 * 商品管理下的 8 类实体都支持复制一份再改:
 * 提示词模板 / 效果模板 / 商品(商城设计) / 产品线 / 生图模型 / 3D 引擎 /
 * 案例展示 / 商城风格模板。
 *
 * 用源码扫描守住「action 在、按钮在、复制出来的名字带 (副本)」,
 * 不依赖数据库。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

describe("后台复制 —— 有持久化的实体", () => {
  const entities: {
    name: string;
    actionsFile: string;
    actionName: string;
    viewFile: string;
  }[] = [
    {
      name: "提示词模板",
      actionsFile: "src/features/gpt-image/actions/templates.ts",
      actionName: "duplicateTemplateAction",
      viewFile:
        "src/features/gpt-image/admin/components/templates-admin-view.tsx",
    },
    {
      name: "效果模板",
      actionsFile: "src/features/image-gen/admin/actions.ts",
      actionName: "duplicateProductEffectAdminAction",
      viewFile:
        "src/features/image-gen/admin/components/product-effects-admin-view.tsx",
    },
    {
      name: "产品线",
      actionsFile: "src/features/image-gen/admin/actions.ts",
      actionName: "duplicateProductLineAdminAction",
      viewFile:
        "src/features/image-gen/admin/components/product-lines-admin-view.tsx",
    },
    {
      name: "商品目录",
      actionsFile: "src/features/image-gen/admin/actions.ts",
      actionName: "duplicateProductAdminAction",
      viewFile:
        "src/features/image-gen/admin/components/products-admin-view.tsx",
    },
    {
      name: "商城设计",
      actionsFile: "src/features/storefront/admin/design-actions.ts",
      actionName: "adminCopyStorefrontDesignAction",
      viewFile:
        "src/features/storefront/admin/components/storefront-designs-admin-view.tsx",
    },
    {
      name: "案例展示",
      actionsFile: "src/features/showcase/admin/actions.ts",
      actionName: "adminDuplicateShowcaseCaseAction",
      viewFile:
        "src/features/showcase/admin/components/showcases-admin-view.tsx",
    },
    {
      name: "商城风格模板",
      actionsFile: "src/features/shop-masks/admin/actions.ts",
      actionName: "adminDuplicateShopMaskAction",
      viewFile:
        "src/features/shop-masks/admin/components/shop-masks-admin-view.tsx",
    },
  ];

  for (const entity of entities) {
    it(`${entity.name}:action 已导出`, () => {
      const src = read(entity.actionsFile);
      expect(src).toContain(`export const ${entity.actionName}`);
    });

    it(`${entity.name}:视图里有复制入口`, () => {
      const src = read(entity.viewFile);
      expect(src).toContain(entity.actionName);
    });
  }

  it("复制出来的名字统一走副本命名 helper(撞名自动编号)", () => {
    // 上游四件套(nextCopyName: XX 副本 / XX 副本 2)
    expect(read("src/features/gpt-image/lib/admin-services.ts")).toContain(
      "nextCopyName("
    );
    expect(read("src/features/image-gen/lib/db-effects.ts")).toContain(
      "nextCopyName("
    );
    expect(read("src/features/image-gen/lib/db-lines.ts")).toContain(
      "nextCopyName("
    );
    expect(read("src/features/image-gen/lib/db-products.ts")).toContain(
      "nextCopyName("
    );
    // 我们补的实体(duplicateName: XX (副本))
    expect(read("src/features/showcase/admin/actions.ts")).toContain(
      "duplicateName("
    );
    expect(read("src/features/shop-masks/admin/actions.ts")).toContain(
      "duplicateName("
    );
  });

  it("提示词模板复制整行照抄(含 allowedSizes / styles)并一起复制价格规则", () => {
    const src = read("src/features/gpt-image/lib/admin-services.ts");
    expect(src).toContain("...src,");
    expect(src).toContain("promptTemplatePrice");
  });

  it("商城风格模板复制不带 id(让 Go 后端分配新 id)", () => {
    const src = read("src/features/shop-masks/admin/actions.ts");
    expect(src).toContain("不带 id");
    expect(src).not.toContain("id: parsedInput.id,\n          name:");
  });

  it("商城设计复制到目标 handle 时禁止复制给自己", () => {
    const src = read("src/features/storefront/admin/design-actions.ts");
    expect(src).toContain("fromHandle === parsedInput.toHandle");
  });
});

describe("后台复制 —— 静态配置(生图模型 / 3D 引擎)", () => {
  it("两个视图都有「复制配置」到剪贴板", () => {
    const models = read(
      "src/features/image-gen/admin/components/image-models-admin-view.tsx"
    );
    expect(models).toContain("复制配置");
    expect(models).toContain("navigator.clipboard.writeText");

    const providers = read(
      "src/features/image-gen/admin/components/providers-3d-admin-view.tsx"
    );
    expect(providers).toContain("复制配置");
    expect(providers).toContain("navigator.clipboard.writeText");
  });
});

describe("后台复制 —— 中英文 i18n 键", () => {
  it("AdminStorefrontDesigns 与 AdminShowcase 有复制相关键", () => {
    const zh = JSON.parse(read("messages/zh.json")) as {
      AdminStorefrontDesigns: {
        actions: Record<string, string>;
        messages: Record<string, string>;
      };
      AdminShowcase: {
        actions: Record<string, string>;
        messages: Record<string, string>;
      };
    };
    const en = JSON.parse(read("messages/en.json")) as typeof zh;

    for (const loc of [zh, en]) {
      expect(typeof loc.AdminStorefrontDesigns.actions.copyTo).toBe("string");
      expect(typeof loc.AdminStorefrontDesigns.messages.copySuccess).toBe(
        "string"
      );
      expect(typeof loc.AdminShowcase.actions.duplicate).toBe("string");
      expect(typeof loc.AdminShowcase.messages.duplicateSuccess).toBe("string");
    }
  });
});
