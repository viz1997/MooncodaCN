#!/usr/bin/env -S npx tsx

/**
 * 商城接入设置 schema（2026-12-02）
 *
 * - `shop_admin_setting` —— 键值对（`api_base` / `admin_token`）
 *
 * 本站后台「生图记录」要实时查商城后端（Mooncada / Go）的只读后台接口，
 * 需要后端地址和平台管理员 token。放在 DB 里 ⇒ 后台改完即时生效，
 * 不用为了改一个地址重新部署。
 *
 * ## 幂等
 *
 * `CREATE TABLE IF NOT EXISTS` —— 跑几遍都安全。
 *
 * ## 不播种
 *
 * 脚本**不写任何一行** —— 跑完线上行为一个字节都不变（继续走环境变量
 * 兜底）。工作室在后台第一次保存，才把值固化进 DB。
 *
 * ## 用法
 *
 * ```bash
 * pnpm tsx scripts/apply-shop-admin-setting-schema.ts --dry-run
 * pnpm tsx scripts/apply-shop-admin-setting-schema.ts
 * pnpm migrate:apply-shop-admin-setting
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
    label: "CREATE TABLE shop_admin_setting",
    query: `CREATE TABLE IF NOT EXISTS "shop_admin_setting" (
      "key" text PRIMARY KEY NOT NULL,
      "value" text NOT NULL,
      "updated_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log("[apply-shop-admin-setting] --dry-run:只打印 SQL,不连库\n");
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log(
      "[apply-shop-admin-setting] dry-run 结束 —— 去掉 --dry-run 才会真的执行"
    );
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-shop-admin-setting] 缺少 DATABASE_URL");
    process.exit(1);
  }

  printDatabaseTarget("apply-shop-admin-setting");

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

  const check = await client.query<{ total: string }>(
    `SELECT count(*)::text AS total FROM "shop_admin_setting";`
  );
  console.log("");
  console.log("[apply-shop-admin-setting] 回读:");
  console.log(`  现有 ${check.rows[0]?.total ?? "0"} 行配置（应为 0）`);

  await client.end();
  console.log("\n[apply-shop-admin-setting] 完成");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
