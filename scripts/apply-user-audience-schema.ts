#!/usr/bin/env -S npx tsx

/**
 * 用户类型（商城 / 控制台）迁移（2026-12-08）
 *
 * 工作室要求：**商城用户不能进控制台**。
 *
 * - 新注册用户默认 `audience = 'storefront'`（商城用户，`/dashboard/**` 被挡）
 * - 控制台权限由后台「用户管理 → 控制台」手动开通（改成 `console`）
 *
 * ## 已有用户回填成 `console`
 *
 * 迁移第一步用 `DEFAULT 'console'` 加列 ⇒ **已有用户全部保留控制台权限**
 * （维持现状）。第二步把列默认值改成 `'storefront'` ⇒ **之后新注册的用户**
 * 默认是商城用户。两步都幂等。
 *
 * ## 不播种、不改别的表
 *
 * ```bash
 * pnpm tsx scripts/apply-user-audience-schema.ts --dry-run
 * pnpm migrate:apply-user-audience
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

printDatabaseTarget("apply-user-audience-schema");

const DRY_RUN = process.argv.includes("--dry-run");

const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    // 已有用户回填成 console（维持现状）；新列 NOT NULL 必须有默认值
    label: "ALTER TABLE user ADD COLUMN audience (default console)",
    query: `ALTER TABLE "user"
      ADD COLUMN IF NOT EXISTS "audience" text NOT NULL DEFAULT 'console';`,
  },
  {
    // 之后新注册的用户默认是商城用户
    label: "ALTER TABLE user audience default storefront",
    query: `ALTER TABLE "user"
      ALTER COLUMN "audience" SET DEFAULT 'storefront';`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log("[apply-user-audience] --dry-run:只打印 SQL,不连库\n");
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-user-audience] 缺少 DATABASE_URL");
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

  const check = await client.query<{
    has_column: string;
    console_count: string;
    storefront_count: string;
    column_default: string | null;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'user' AND column_name = 'audience')
        AS has_column,
      (SELECT count(*)::text FROM "user" WHERE "audience" = 'console')
        AS console_count,
      (SELECT count(*)::text FROM "user" WHERE "audience" = 'storefront')
        AS storefront_count,
      (SELECT column_default FROM information_schema.columns
        WHERE table_name = 'user' AND column_name = 'audience')
        AS column_default;`
  );

  const row = check.rows[0];
  console.log("");
  console.log("[apply-user-audience] 回读:");
  console.log(`  ${row?.has_column === "1" ? "✓" : "✗"} user.audience 列在`);
  console.log(`  控制台用户 ${row?.console_count ?? 0} 个（含已有用户）`);
  console.log(`  商城用户 ${row?.storefront_count ?? 0} 个`);
  console.log(`  列默认值: ${row?.column_default ?? "—"}（新用户）`);

  await client.end();
  console.log("\n[apply-user-audience] 完成");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
