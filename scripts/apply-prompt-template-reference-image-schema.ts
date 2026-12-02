#!/usr/bin/env -S npx tsx

/**
 * 提示词模板「默认参考图」schema（2026-12-02）
 *
 * - `prompt_template.reference_image_url` —— 模板自带默认参考图
 *
 * 生成时服务端会自动把这张图放在参考图最前面（用户自己传的排在它后面），
 * 让 AI 参考工作室提供的效果图。
 *
 * ## 幂等
 *
 * `ALTER TABLE … ADD COLUMN IF NOT EXISTS` —— 跑几遍都安全。
 *
 * ## 不回填
 *
 * 老模板这一列是 NULL（不带默认参考图），脚本不写任何一行。
 *
 * ## 用法
 *
 * ```bash
 * pnpm tsx scripts/apply-prompt-template-reference-image-schema.ts --dry-run
 * pnpm tsx scripts/apply-prompt-template-reference-image-schema.ts
 * pnpm migrate:apply-prompt-template-reference-image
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

const DRY_RUN = process.argv.includes("--dry-run");

const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "ALTER TABLE prompt_template ADD COLUMN reference_image_url",
    query: `ALTER TABLE "prompt_template"
      ADD COLUMN IF NOT EXISTS "reference_image_url" text;`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log(
      "[apply-prompt-template-reference-image] --dry-run:只打印 SQL,不连库\n"
    );
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log(
      "[apply-prompt-template-reference-image] dry-run 结束 —— 去掉 --dry-run 才会真的执行"
    );
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-prompt-template-reference-image] 缺少 DATABASE_URL");
    process.exit(1);
  }

  printDatabaseTarget("apply-prompt-template-reference-image");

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

  const check = await client.query<{
    column_present: string;
    total: string;
    with_ref: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'prompt_template'
          AND column_name = 'reference_image_url') AS column_present,
      (SELECT count(*)::text FROM "prompt_template") AS total,
      (SELECT count(*)::text FROM "prompt_template"
        WHERE "reference_image_url" IS NOT NULL) AS with_ref;`
  );

  const row = check.rows[0];
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");

  console.log("");
  console.log("[apply-prompt-template-reference-image] 回读:");
  console.log(`  ${yes(row?.column_present)} reference_image_url 列在`);
  console.log(
    `  现有 ${row?.total ?? 0} 个模板,其中 ${row?.with_ref ?? 0} 个配置了默认参考图`
  );

  await client.end();
  console.log("\n[apply-prompt-template-reference-image] 完成");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
