#!/usr/bin/env -S npx tsx

/**
 * 应用「外部生图任务归属」schema(2026-12-01)
 *
 * - `image_job.external_key_id` —— 任务归属的代理商(`external_api_key.id`,可空)
 * - `image_job_external_key_idx` —— 历史记录查询用的索引
 *
 * ## 要补的是哪一件事
 *
 * 工作室报的是:**「外部生图的历史记录怎么没有」**。
 *
 * 根因是一条链:
 *
 * 1. 免登录页 `/ext/<代理商id>` 提交的任务是**匿名 job**(`imageJob.userId = null`
 *    —— submit 路由里 `credentialKind ? null : sessionUserId`,显式外部凭据优先)
 * 2. `photo` 资产表**按设计只存「有归属用户」的生成结果**(`photo.user_id` 是
 *    NOT NULL FK)⇒ `generation-service.ts` 里那个 `if (jobRow?.userId)` 守卫
 *    把外部生图的每一次生成都跳过了 ⇒ **一条 photo 都没落**
 * 3. 唯一的列表接口 `GET /api/image-gen/photos/list` 是**登录态专属**
 *    (按 `photo.userId = session.user.id` 过滤)⇒ 外部生图就算落了 photo
 *    也列不出来
 *
 * ⇒ 历史**不能建在 photo 上**(那张表结构性装不下匿名任务)。
 *
 * ## 为什么靠这一列归属,而不是靠 userId
 *
 * `imageJob.resultUrls` 本身就存着生成结果的 URL ⇒ **历史可以从 job 列表出来**,
 * 根本不需要 photo。
 *
 * 而 job 的归属需要一个「代理商」维度的列:
 *
 * - `userId` 不行 —— 免登录页的访客可能恰好带着工作室的登录 cookie,
 *   挂到那个账号名下会串号
 * - `externalKeyId` 行 —— 值 = `external_api_key.id`(`eak_…`)。两种外部凭据
 *   (`mk_pub_…` 明文 key / `eak_…` 代理商 id)**共用同一个 keyId** ⇒
 *   同一个代理商用链接和用 API Key 生成的,历史在**同一个地方**
 *
 * ## 这一列**可空**
 *
 * - **普通登录用户的任务没有这一列**(NULL)—— 登录用户的历史走 photo 那条路
 * - **老任务不会被回填** —— 迁移前建的任务没有代理商归属,补也补不出来
 *   (那时的 job 没记过是谁提交的)
 *
 * ⇒ 回填是**多余的**,而且回填会把「不同代理商的任务」算成同一个人的。
 *
 * ## 不加外键
 *
 * 跟 `mask_id` 一个待遇 —— `external_api_key` 那一行可以被软删
 * (`deleted_at`),但**任务要留痕**(工作室要查「这个代理商那天生成了什么」)。
 * 加了外键就会级联把任务带走。
 *
 * ## 这个脚本做什么、不做什么
 *
 * **做**:加一列 + 建一个索引。
 *
 * **不做**:
 *
 * - **不播种任何一行** —— 跑完线上行为一个字节都不变(历史列表在迁移跑完
 *   之前是空的,因为老的外部任务本来就没归属)
 * - **不改任何历史任务** —— 一行都不动
 * - **不删任何东西** —— 加列 / 建索引都是纯增量
 *
 * ## 幂等
 *
 * `ALTER TABLE … ADD COLUMN IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS`
 * —— 跑几遍都安全。
 *
 * ## 为什么手写而不是 `db:generate`
 *
 * 这个仓库的迁移都是手写幂等脚本(见 `scripts/apply-*.ts`),跑几遍都安全,
 * 不会因为跟库里已有状态对不上而要人工调。
 *
 * ## 用法
 *
 * ```bash
 * # 只打印 SQL,不连库
 * pnpm tsx scripts/apply-image-job-external-key-schema.ts --dry-run
 *
 * # 真跑
 * pnpm tsx scripts/apply-image-job-external-key-schema.ts
 * pnpm migrate:apply-image-job-external-key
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

/**
 * 每条语句:一个标签 + 一段 SQL
 *
 * 标签会打印出来 —— 工作室跑完脚本能在输出里对一遍「建了什么」。
 */
const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "ALTER TABLE image_job ADD COLUMN external_key_id",
    query: `ALTER TABLE "image_job"
      ADD COLUMN IF NOT EXISTS "external_key_id" text;`,
  },
  {
    label: "CREATE INDEX image_job_external_key_idx",
    query: `CREATE INDEX IF NOT EXISTS "image_job_external_key_idx"
      ON "image_job" ("external_key_id", "created_at" DESC);`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log(
      "[apply-image-job-external-key] --dry-run:只打印 SQL,不连库\n"
    );
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log(
      "[apply-image-job-external-key] dry-run 结束 —— 去掉 --dry-run 才会真的执行"
    );
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-image-job-external-key] 缺少 DATABASE_URL");
    process.exit(1);
  }

  // 先说「连的是哪个库」—— 跑错库跟跑成功在输出里长得一模一样(2026-11-19)
  printDatabaseTarget("apply-image-job-external-key");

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
   * 回读一次 —— 确认列和索引真的在。
   *
   * ⚠️ **老任务一个字节都不动** —— 老任务的 `external_key_id` 是 NULL。
   */
  const check = await client.query<{
    column_present: string;
    index_present: string;
    total_jobs: string;
    jobs_with_key: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.columns
        WHERE table_name = 'image_job' AND column_name = 'external_key_id')
        AS column_present,
      (SELECT count(*)::text FROM pg_indexes
        WHERE tablename = 'image_job'
          AND indexname = 'image_job_external_key_idx')
        AS index_present,
      (SELECT count(*)::text FROM "image_job")
        AS total_jobs,
      (SELECT count(*)::text FROM "image_job"
        WHERE "external_key_id" IS NOT NULL)
        AS jobs_with_key;`
  );

  const row = check.rows[0];
  /** 「在」就是 1 */
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");

  console.log("");
  console.log("[apply-image-job-external-key] 回读:");
  console.log(`  ${yes(row?.column_present)} external_key_id 列在`);
  console.log(`  ${yes(row?.index_present)} 索引在(external_key_id + created_at)`);
  console.log(
    `  现有 ${row?.total_jobs ?? 0} 个生图任务,其中 ${row?.jobs_with_key ?? 0} 个带代理商归属(老任务不带 —— 脚本不回填)`
  );

  await client.end();
  console.log(
    "\n[apply-image-job-external-key] 完成 —— 外部生图的历史记录从这条路出来"
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
