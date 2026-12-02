#!/usr/bin/env -S npx tsx

/**
 * 代理商免登录页「资产库」schema（2026-12-02）
 *
 * - `external_reference_image` —— 代理商上传 / 引用过的参考图
 * - `external_prompt` —— 代理商保存的常用提示词
 *
 * 两张表都按 `external_key_id`（`external_api_key.id`，`eak_…`）归属。
 * 页面上的「历史参考图」和「常用提示词」直接读这两张表，代理商不用每次
 * 重复上传 / 重写。
 *
 * ## 幂等
 *
 * `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`
 * —— 跑几遍都安全。
 *
 * ## 不播种
 *
 * 只建表 / 索引，不写任何一行数据 —— 跑完线上行为一个字节都不变。
 *
 * ## 用法
 *
 * ```bash
 * pnpm tsx scripts/apply-external-library-schema.ts --dry-run
 * pnpm tsx scripts/apply-external-library-schema.ts
 * pnpm migrate:apply-external-library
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
    label: "CREATE TABLE external_reference_image",
    query: `CREATE TABLE IF NOT EXISTS "external_reference_image" (
      "id" text PRIMARY KEY NOT NULL,
      "external_key_id" text NOT NULL,
      "url" text NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL
    );`,
  },
  {
    label: "CREATE INDEX external_reference_image_key_idx",
    query: `CREATE INDEX IF NOT EXISTS "external_reference_image_key_idx"
      ON "external_reference_image" ("external_key_id", "created_at" DESC);`,
  },
  {
    label: "CREATE UNIQUE INDEX external_reference_image_key_url_uniq",
    query: `CREATE UNIQUE INDEX IF NOT EXISTS "external_reference_image_key_url_uniq"
      ON "external_reference_image" ("external_key_id", "url");`,
  },
  {
    label: "CREATE TABLE external_prompt",
    query: `CREATE TABLE IF NOT EXISTS "external_prompt" (
      "id" text PRIMARY KEY NOT NULL,
      "external_key_id" text NOT NULL,
      "title" text DEFAULT '' NOT NULL,
      "content" text NOT NULL,
      "content_hash" text NOT NULL,
      "created_at" timestamp DEFAULT now() NOT NULL,
      "updated_at" timestamp DEFAULT now() NOT NULL
    );`,
  },
  {
    label: "CREATE INDEX external_prompt_key_idx",
    query: `CREATE INDEX IF NOT EXISTS "external_prompt_key_idx"
      ON "external_prompt" ("external_key_id", "updated_at" DESC);`,
  },
  {
    label: "CREATE UNIQUE INDEX external_prompt_key_hash_uniq",
    query: `CREATE UNIQUE INDEX IF NOT EXISTS "external_prompt_key_hash_uniq"
      ON "external_prompt" ("external_key_id", "content_hash");`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log("[apply-external-library] --dry-run:只打印 SQL,不连库\n");
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log(
      "[apply-external-library] dry-run 结束 —— 去掉 --dry-run 才会真的执行"
    );
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-external-library] 缺少 DATABASE_URL");
    process.exit(1);
  }

  printDatabaseTarget("apply-external-library");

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
    image_table: string;
    prompt_table: string;
    image_rows: string;
    prompt_rows: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'external_reference_image') AS image_table,
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'external_prompt') AS prompt_table,
      (SELECT count(*)::text FROM "external_reference_image") AS image_rows,
      (SELECT count(*)::text FROM "external_prompt") AS prompt_rows;`
  );

  const row = check.rows[0];
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");

  console.log("");
  console.log("[apply-external-library] 回读:");
  console.log(`  ${yes(row?.image_table)} external_reference_image 表在`);
  console.log(`  ${yes(row?.prompt_table)} external_prompt 表在`);
  console.log(
    `  现有 ${row?.image_rows ?? 0} 张参考图 / ${row?.prompt_rows ?? 0} 条常用提示词`
  );

  await client.end();
  console.log("\n[apply-external-library] 完成");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
