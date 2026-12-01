#!/usr/bin/env -S npx tsx

/**
 * 应用「代理商免登录订单归属」schema(2026-12-01)
 *
 * - `prompt_order.external_key_id` —— 订单归属的代理商(`external_api_key.id`,可空)
 * - `prompt_order_external_key_idx` —— 代理商订单查询用的索引
 *
 * ## 要补的是哪一件事
 *
 * 代理商链接 `/ext/<代理商id>` 本身就是身份 ⇒ 允许免登录提交订单。
 * 这种订单没有浏览器 session ⇒ `created_by` 为 null，归属靠这一列。
 *
 * 值 = `external_api_key.id`（`eak_…`）。跟 `image_job.external_key_id` 一个口径：
 * 两种外部凭据（`mk_pub_…` 明文 key / `eak_…` 代理商 id）共用同一个 keyId。
 *
 * ## 这一列**可空**
 *
 * - 普通登录用户 / 老订单没有这一列（NULL）
 * - **老订单不会被回填** —— 迁移前没有记录过外部凭据归属，补不出来
 *
 * ## 不加外键
 *
 * 跟 `agent_id` 一个待遇 —— `external_api_key` 那一行可以被软删
 * (`deleted_at`)，但**订单要留痕**。加了外键就会级联把订单带走。
 *
 * ## 幂等
 *
 * `ALTER TABLE … ADD COLUMN IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`
 * —— 跑几遍都安全。
 *
 * ## 用法
 *
 * ```bash
 * # 只打印 SQL,不连库
 * pnpm tsx scripts/apply-prompt-order-external-key-schema.ts --dry-run
 *
 * # 真跑
 * pnpm tsx scripts/apply-prompt-order-external-key-schema.ts
 * pnpm migrate:apply-prompt-order-external-key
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

/** `--dry-run` —— 只打印 SQL,不连库 */
const DRY_RUN = process.argv.includes("--dry-run");

/** 每条语句:一个标签 + 一段 SQL */
const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "ALTER TABLE prompt_order ADD COLUMN external_key_id",
    query: `ALTER TABLE "prompt_order"
      ADD COLUMN IF NOT EXISTS "external_key_id" text;`,
  },
  {
    label: "CREATE INDEX prompt_order_external_key_idx",
    query: `CREATE INDEX IF NOT EXISTS "prompt_order_external_key_idx"
      ON "prompt_order" ("external_key_id", "created_at" DESC);`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log(
      "[apply-prompt-order-external-key] --dry-run:只打印 SQL,不连库\n"
    );
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log(
      "[apply-prompt-order-external-key] dry-run 结束 —— 去掉 --dry-run 才会真的执行"
    );
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-prompt-order-external-key] 缺少 DATABASE_URL");
    process.exit(1);
  }

  // 先说「连的是哪个库」—— 跑错库跟跑成功在输出里长得一模一样(2026-11-19)
  printDatabaseTarget("apply-prompt-order-external-key");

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

  /** 回读一次 —— 确认列和索引真的在。老订单一个字节都不动。 */
  const check = await client.query<{
    column_present: string;
    index_present: string;
    total_orders: string;
    agent_orders: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'prompt_order' AND column_name = 'external_key_id')
        AS column_present,
      (SELECT count(*)::text FROM pg_indexes
        WHERE tablename = 'prompt_order'
          AND indexname = 'prompt_order_external_key_idx')
        AS index_present,
      (SELECT count(*)::text FROM "prompt_order")
        AS total_orders,
      (SELECT count(*)::text FROM "prompt_order"
        WHERE "external_key_id" IS NOT NULL)
        AS agent_orders;`
  );

  const row = check.rows[0];
  /** 「在」就是 1 */
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");

  console.log("");
  console.log("[apply-prompt-order-external-key] 回读:");
  console.log(`  ${yes(row?.column_present)} external_key_id 列在`);
  console.log(
    `  ${yes(row?.index_present)} 索引在(external_key_id + created_at)`
  );
  console.log(
    `  现有 ${row?.total_orders ?? 0} 个订单,其中 ${row?.agent_orders ?? 0} 个带代理商归属(老订单不带 —— 脚本不回填)`
  );

  await client.end();
  console.log(
    "\n[apply-prompt-order-external-key] 完成 —— 代理商订单从这条路归属"
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
