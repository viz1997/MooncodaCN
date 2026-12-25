#!/usr/bin/env -S npx tsx

/**
 * 应用「商城设计级资料」schema(2026-12-08)
 *
 * - `storefront_design` —— 按 handle 存**设计级**商品资料(标题 / 副标题 /
 *   描述 / 图 / 封面 / 徽章 / 工期 / 上架 / 排序)
 *
 * ## 为什么需要这张表
 *
 * 工作室报的:**「商城产品没有使用后台管理的对应商品」**。
 *
 * 后台一直管的只有 `product` 表(**6 个型号**:R / A / P / RM / LB / M),而商城
 * 卖的是 **12 件设计**(4 钥匙扣 + 4 手办 + 4 冰箱贴)。型号级的 `name` /
 * `description` / `cover_url` 盖到设计级上会把 4 件设计变成同一张图 / 同一段
 * 文案 —— 所以 `applyCatalogConfig()` **刻意不盖**这几个字段 ⇒ 工作室在后台
 * 改了型号的封面,商城那几件设计**纹丝不动**。
 *
 * ⇒ 这张表补上**设计级**那一层,键 = handle(`mock-catalog.ts` 的
 * `SEEDS[].handle` = `storefront_order_item.product_handle`)。
 *
 * ## 这个脚本做什么、不做什么
 *
 * **做**:建表 + 建索引。
 *
 * **不做**:
 *
 * - **不播种任何一行** —— 每一列都可空,`null` 回退到代码常量。跑完迁移
 *   线上行为**一个字节都不变**(12 件设计照常显示、照常能下单),直到工作室
 *   在后台第一次点「保存」。
 * - **不改任何别的表** —— 价 / 上架 / 型号级配置一个字都不动。
 *
 * ## 幂等
 *
 * `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS` —— 跑几遍都安全。
 *
 * ## 用法
 *
 * ```bash
 * # 只打印 SQL,不连库
 * pnpm tsx scripts/apply-storefront-design-schema.ts --dry-run
 *
 * # 真跑
 * pnpm tsx scripts/apply-storefront-design-schema.ts
 * pnpm migrate:apply-storefront-design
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

// 先说「连的是哪个库」—— 跑错库跟跑成功在输出里长得一模一样(2026-11-19)
printDatabaseTarget("apply-storefront-design-schema");

/** `--dry-run` —— 只打印 SQL,不连库 */
const DRY_RUN = process.argv.includes("--dry-run");

/**
 * 每条语句:一个标签 + 一段 SQL
 *
 * 标签会打印出来 —— 工作室跑完脚本能在输出里对一遍「建了什么」。
 *
 * ⚠️ **每一列都可空** —— 这是「留空 = 用代码默认」的基础。别给任何一列加
 * `NOT NULL` / `DEFAULT`(除了时间戳)—— 加了就等于「跑完迁移线上行为变了」。
 */
const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "CREATE TABLE storefront_design",
    query: `CREATE TABLE IF NOT EXISTS "storefront_design" (
      "handle" text PRIMARY KEY,
      "title" text,
      "title_en" text,
      "subtitle" text,
      "subtitle_en" text,
      "description" text,
      "thumbnail" text,
      "cover_url" text,
      "images" jsonb,
      "badge" text,
      "lead_time_days" integer,
      "is_active" boolean,
      "sort_order" integer,
      "mask_id" text,
      "style_masks" jsonb,
      "styles" jsonb,
      "detail_blocks" jsonb,
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "CREATE INDEX storefront_design_active_idx",
    query: `CREATE INDEX IF NOT EXISTS "storefront_design_active_idx"
      ON "storefront_design" ("is_active");`,
  },
  {
    // 2026-12-08：生图定制用的效果模板(maskId)。幂等补列 —— 老库跑这条。
    label: "ALTER TABLE storefront_design ADD COLUMN mask_id",
    query: `ALTER TABLE "storefront_design"
      ADD COLUMN IF NOT EXISTS "mask_id" text;`,
  },
  {
    // 2026-12-08：逐风格的效果模板（写实 / Q版 各一个）。幂等补列。
    label: "ALTER TABLE storefront_design ADD COLUMN style_masks",
    query: `ALTER TABLE "storefront_design"
      ADD COLUMN IF NOT EXISTS "style_masks" jsonb;`,
  },
  {
    // 2026-12-09：每件设计自己的风格列表（风格名 + 效果模板，可增删）。
    // null / 空数组 = 用全局默认风格列表。幂等补列。
    label: "ALTER TABLE storefront_design ADD COLUMN styles",
    query: `ALTER TABLE "storefront_design"
      ADD COLUMN IF NOT EXISTS "styles" jsonb;`,
  },
  {
    // 2026-12-25：商品详情图文块（图片 + 标题 + 描述，可增删排序）。
    // null / 空数组 = 不显示详情图文区。幂等补列。
    label: "ALTER TABLE storefront_design ADD COLUMN detail_blocks",
    query: `ALTER TABLE "storefront_design"
      ADD COLUMN IF NOT EXISTS "detail_blocks" jsonb;`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log("[apply-storefront-design] --dry-run:只打印 SQL,不连库\n");
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log(
      "[apply-storefront-design] dry-run 结束 —— 去掉 --dry-run 才会真的执行"
    );
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-storefront-design] 缺少 DATABASE_URL");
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

  /**
   * 回读一次 —— 确认表和关键列都在。
   *
   * **行数必须是 0** —— 脚本不播种(见文件头)。要是这里有行,说明工作室已经
   * 在后台配过了,那是正常的;首次跑完这里应该是 0。
   */
  const check = await client.query<{
    table_exists: string;
    row_count: string;
    has_handle_column: string;
    has_images_column: string;
    has_is_active_column: string;
    has_sort_order_column: string;
    has_mask_id_column: string;
    has_detail_blocks_column: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'storefront_design')
        AS table_exists,
      (SELECT count(*)::text FROM "storefront_design")
        AS row_count,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'storefront_design' AND column_name = 'handle')
        AS has_handle_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'storefront_design' AND column_name = 'images')
        AS has_images_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'storefront_design' AND column_name = 'is_active')
        AS has_is_active_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'storefront_design' AND column_name = 'sort_order')
        AS has_sort_order_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'storefront_design' AND column_name = 'mask_id')
        AS has_mask_id_column,
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'storefront_design' AND column_name = 'detail_blocks')
        AS has_detail_blocks_column;`
  );

  const row = check.rows[0];
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");

  console.log("");
  console.log("[apply-storefront-design] 回读:");
  console.log(`  ${yes(row?.table_exists)} storefront_design 表在`);
  console.log(`  ${yes(row?.has_handle_column)} storefront_design.handle`);
  console.log(`  ${yes(row?.has_images_column)} storefront_design.images`);
  console.log(
    `  ${yes(row?.has_is_active_column)} storefront_design.is_active`
  );
  console.log(
    `  ${yes(row?.has_sort_order_column)} storefront_design.sort_order`
  );
  console.log(`  ${yes(row?.has_mask_id_column)} storefront_design.mask_id`);
  console.log(
    `  ${yes(row?.has_detail_blocks_column)} storefront_design.detail_blocks`
  );
  console.log(
    `  现有 ${row?.row_count ?? 0} 行(脚本不播种 —— 工作室自己在后台填)`
  );

  await client.end();
  console.log(
    "\n[apply-storefront-design] 完成 —— 到 /admin/storefront-designs 改设计资料"
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
