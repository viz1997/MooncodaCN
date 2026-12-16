#!/usr/bin/env -S npx tsx

/**
 * 应用「商城 AI 预览记录」schema（2026-12-09）
 *
 * - `ai_preview` —— 每一次商城定制预览的原图 / 效果图 / 风格 / 商品
 *
 * ## 为什么需要这张表
 *
 * 定制工坊的 AI 预览原来**只存在浏览器内存里**（React state）—— 用户
 * 生成完不小心关掉窗口，那张图就再也找不回来了（R2 上还在，但没有记录
 * 指向它）。这张表让「我的 AI 预览」页能把它们列出来。
 *
 * ## 这个脚本做什么、不做什么
 *
 * **做**：建表 + 两个索引。
 * **不做**：
 *
 * - **不播种任何一行** —— 跑完线上行为一个字节都不变（在用户下一次生成
 *   之前，列表页是空的）。
 * - **不改任何别的表**。
 *
 * ## 幂等
 *
 * `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS` —— 跑几遍
 * 都安全。
 *
 * ## 为什么手写而不是 `db:generate`
 *
 * 这个仓库的迁移都是手写幂等脚本（`scripts/apply-*.ts`）。
 *
 * ## 用法
 *
 * ```bash
 * # 只打印 SQL,不连库
 * pnpm tsx scripts/apply-ai-preview-schema.ts --dry-run
 *
 * # 真跑
 * pnpm tsx scripts/apply-ai-preview-schema.ts
 * pnpm migrate:apply-ai-preview
 * ```
 *
 * **不代跑** —— 工作室的库由工作室自己执行。
 */

import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";
import { printDatabaseTarget } from "./lib/print-db-target";

dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env.local") }));
dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env") }));

// 先说「连的是哪个库」—— 跑错库跟跑成功在输出里长得一模一样（2026-11-19）
printDatabaseTarget("apply-ai-preview-schema");

/** `--dry-run` —— 只打印 SQL,不连库 */
const DRY_RUN = process.argv.includes("--dry-run");

const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "CREATE TABLE ai_preview",
    query: `CREATE TABLE IF NOT EXISTS "ai_preview" (
      "id" text PRIMARY KEY,
      "user_id" text NOT NULL,
      "status" text NOT NULL DEFAULT 'processing',
      "task_id" text,
      "model" text,
      "product_handle" text,
      "product_title" text,
      "style_id" text,
      "style_name" text,
      "original_image_url" text NOT NULL,
      "preview_image_url" text,
      "error" text,
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "CREATE INDEX ai_preview_user_created_idx",
    query: `CREATE INDEX IF NOT EXISTS "ai_preview_user_created_idx"
      ON "ai_preview" ("user_id", "created_at");`,
  },
  {
    label: "CREATE INDEX ai_preview_task_id_idx",
    query: `CREATE INDEX IF NOT EXISTS "ai_preview_task_id_idx"
      ON "ai_preview" ("task_id");`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log("[apply-ai-preview] --dry-run:只打印 SQL,不连库\n");
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log(
      "[apply-ai-preview] dry-run 结束 —— 去掉 --dry-run 才会真的执行"
    );
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-ai-preview] 缺少 DATABASE_URL");
    process.exit(1);
  }

  const { Client } = await import("pg");
  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false },
  });
  await client.connect();

  for (const { label, query } of STATEMENTS) {
    try {
      await client.query(query);
      console.log(`✓ ${label}`);
    } catch (error) {
      console.error(`✗ ${label}`);
      console.error(error instanceof Error ? error.message : error);
      await client.end();
      process.exit(1);
    }
  }

  /* ------------------------------------------------------------ 回读验证 --- */

  const check = await client.query<{
    table_exists: string;
    row_count: string;
    has_preview_image_url: string;
    has_task_id: string;
    index_count: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'ai_preview')
        AS table_exists,
      (SELECT count(*)::text FROM "ai_preview")
        AS row_count,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'ai_preview' AND column_name = 'preview_image_url')
        AS has_preview_image_url,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'ai_preview' AND column_name = 'task_id')
        AS has_task_id,
      (SELECT count(*)::text FROM pg_indexes
        WHERE tablename = 'ai_preview')
        AS index_count;`
  );

  const row = check.rows[0];
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");

  console.log("");
  console.log("[apply-ai-preview] 回读:");
  console.log(`  ${yes(row?.table_exists)} ai_preview 表在`);
  console.log(`  ${yes(row?.has_preview_image_url)} ai_preview.preview_image_url`);
  console.log(`  ${yes(row?.has_task_id)} ai_preview.task_id`);
  console.log(`  索引 ${row?.index_count ?? 0} 个（含主键）`);
  console.log(
    `  现有 ${row?.row_count ?? 0} 行（脚本不播种 —— 用户下一次生成才会有记录）`
  );

  await client.end();
  console.log(
    "\n[apply-ai-preview] 完成 —— 商城定制工坊生成的预览会出现在 /account/ai-previews"
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
