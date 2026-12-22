#!/usr/bin/env -S npx tsx

/**
 * 应用「效果模板风格」schema（2026-12-21）
 *
 * 给 `product_effect` 表加 4 列，与 `product` 表同名同取值：
 *
 * | 列 | 取值 | 默认 |
 * | --- | --- | --- |
 * | `style_kind` | 全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣 | `''`（未设置） |
 * | `art_style` | 写实 / Q版 | `''`（未设置） |
 * | `theme` | 普通 / 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞节 / 搞怪 | `'normal'` |
 * | `composition` | 单人 / 双人 / 人宠 | `'single'` |
 *
 * 迁移只加列不写数据 —— 老效果模板默认值为未设置 / 普通 / 单人，
 * 线上行为不变。数据回填由 scripts/seed-product-matrix.ts 幂等完成。
 *
 * 幂等：ALTER TABLE … ADD COLUMN IF NOT EXISTS。
 *
 * 用法：
 *   pnpm exec tsx scripts/apply-product-effect-style-schema.ts --dry-run
 *   pnpm exec tsx scripts/apply-product-effect-style-schema.ts
 */

import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";
import { Client } from "pg";
import { printDatabaseTarget } from "./lib/print-db-target";

dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env.local") }));
dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env") }));

printDatabaseTarget("apply-product-effect-style-schema");

const DRY_RUN = process.argv.includes("--dry-run");

const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "ADD COLUMN product_effect.style_kind",
    query: `ALTER TABLE "product_effect"
      ADD COLUMN IF NOT EXISTS "style_kind" text NOT NULL DEFAULT '';`,
  },
  {
    label: "ADD COLUMN product_effect.art_style",
    query: `ALTER TABLE "product_effect"
      ADD COLUMN IF NOT EXISTS "art_style" text NOT NULL DEFAULT '';`,
  },
  {
    label: "ADD COLUMN product_effect.theme",
    query: `ALTER TABLE "product_effect"
      ADD COLUMN IF NOT EXISTS "theme" text NOT NULL DEFAULT 'normal';`,
  },
  {
    label: "ADD COLUMN product_effect.composition",
    query: `ALTER TABLE "product_effect"
      ADD COLUMN IF NOT EXISTS "composition" text NOT NULL DEFAULT 'single';`,
  },
];

async function main(): Promise<void> {
  console.log(
    "[apply-product-effect-style] 效果模板风格 schema（2026-12-21）\n" +
      "  加列:product_effect.style_kind / art_style / theme / composition\n"
  );

  if (DRY_RUN) {
    for (const statement of STATEMENTS) {
      console.log(`-- ${statement.label}`);
      console.log(statement.query);
      console.log("");
    }
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error(
      "[apply-product-effect-style] DATABASE_URL 没配 —— 先配好再跑。"
    );
    process.exit(1);
  }

  const client = new Client({
    connectionString: databaseUrl,
    ssl: databaseUrl.includes("sslmode")
      ? undefined
      : { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    for (const statement of STATEMENTS) {
      try {
        await client.query(statement.query);
        console.log(`✓ ${statement.label}`);
      } catch (error) {
        console.error(`✗ ${statement.label}`);
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
        return;
      }
    }

    const check = await client.query<{
      style_kind: string;
      art_style: string;
      theme: string;
      composition: string;
      total: string;
    }>(
      `SELECT
         (SELECT count(*)::text FROM information_schema.columns
           WHERE table_name = 'product_effect' AND column_name = 'style_kind') AS style_kind,
         (SELECT count(*)::text FROM information_schema.columns
           WHERE table_name = 'product_effect' AND column_name = 'art_style') AS art_style,
         (SELECT count(*)::text FROM information_schema.columns
           WHERE table_name = 'product_effect' AND column_name = 'theme') AS theme,
         (SELECT count(*)::text FROM information_schema.columns
           WHERE table_name = 'product_effect' AND column_name = 'composition') AS composition,
         (SELECT count(*)::text FROM "product_effect") AS total;`
    );
    const row = check.rows[0];
    const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");
    console.log("");
    console.log("[apply-product-effect-style] 回读:");
    console.log(`  ${yes(row?.style_kind)} product_effect.style_kind 列在`);
    console.log(`  ${yes(row?.art_style)} product_effect.art_style 列在`);
    console.log(`  ${yes(row?.theme)} product_effect.theme 列在`);
    console.log(`  ${yes(row?.composition)} product_effect.composition 列在`);
    console.log(`  现有效果模板 ${row?.total ?? 0} 行`);
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
