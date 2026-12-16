#!/usr/bin/env -S npx tsx

/**
 * 应用「NFC 宠物吊牌」schema（2026-12-13）
 *
 * 建五张表：
 *
 * | 表 | 干什么 |
 * |---|---|
 * | `pet_profile` | 宠物档案（NFC 页面看到的内容） |
 * | `pet_photo` | 照片墙 |
 * | `pet_health_record` | 疫苗 / 健康记录（访客也看得到） |
 * | `pet_link` | 网盘链接（宠物页不托管相册 / 视频 / 音频） |
 * | `pet_whisper` | 主人写给宠物的「悄悄话」（老表，页面已不再展示） |
 * | `nfc_tag` | 实体吊牌（code / UID / 状态 / 绑定哪份档案） |
 * | `pet_scan_daily` | 扫码统计（按天聚合，不存 IP/UA） |
 *
 * ## 幂等
 *
 * `CREATE TABLE IF NOT EXISTS` + `CREATE INDEX IF NOT EXISTS` —— 跑几遍都安全。
 *
 * ## 不播种
 *
 * 不写任何一行数据。跑完线上行为一个字节都不变；工作室在
 * `/admin/pet-tags` 生成吊牌之后才会有记录。
 *
 * ## 用法
 *
 * ```bash
 * pnpm tsx scripts/apply-nfc-pet-schema.ts --dry-run
 * pnpm migrate:apply-nfc-pet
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

printDatabaseTarget("apply-nfc-pet-schema");

const DRY_RUN = process.argv.includes("--dry-run");

const STATEMENTS: Array<{ label: string; query: string }> = [
  {
    label: "CREATE TABLE pet_profile",
    query: `CREATE TABLE IF NOT EXISTS "pet_profile" (
      "id" text PRIMARY KEY,
      "code" text NOT NULL,
      "owner_user_id" text REFERENCES "user"("id") ON DELETE SET NULL,
      "name" text NOT NULL DEFAULT '',
      "species" text NOT NULL DEFAULT 'other',
      "breed" text,
      "gender" text NOT NULL DEFAULT 'unknown',
      "birthday" text,
      "adopted_at" text,
      "traits" text,
      "bio" text,
      "avatar_key" text,
      "cover_key" text,
      "lost_mode" boolean NOT NULL DEFAULT true,
      "lost_note" text,
      "contact_phone" text,
      "contact_wechat" text,
      "status" text NOT NULL DEFAULT 'draft',
      "claim_token" text,
      "claim_expires_at" timestamp,
      "created_at" timestamp NOT NULL DEFAULT now(),
      "updated_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "UNIQUE pet_profile.code",
    query: `CREATE UNIQUE INDEX IF NOT EXISTS "pet_profile_code_uniq"
      ON "pet_profile" ("code");`,
  },
  {
    label: "INDEX pet_profile.owner_user_id",
    query: `CREATE INDEX IF NOT EXISTS "pet_profile_owner_idx"
      ON "pet_profile" ("owner_user_id");`,
  },
  {
    label: "INDEX pet_profile.claim_token",
    query: `CREATE INDEX IF NOT EXISTS "pet_profile_claim_token_idx"
      ON "pet_profile" ("claim_token");`,
  },
  {
    label: "ALTER pet_profile ADD traits",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "traits" text;`,
  },
  {
    label: "ALTER pet_profile ADD theme",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "theme" text NOT NULL DEFAULT 'cream';`,
  },
  {
    label: "ALTER pet_profile ADD mood",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "mood" text;`,
  },
  {
    label: "ALTER pet_profile ADD mood_day",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "mood_day" text;`,
  },
  {
    label: "ALTER pet_profile ADD habits",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "habits" text;`,
  },
  {
    label: "ALTER pet_profile ADD weight_kg",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "weight_kg" text;`,
  },
  {
    label: "ALTER pet_profile ADD neutered",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "neutered" boolean;`,
  },
  {
    label: "ALTER pet_profile ADD vaccinated",
    query: `ALTER TABLE "pet_profile" ADD COLUMN IF NOT EXISTS "vaccinated" boolean;`,
  },
  {
    label: "CREATE TABLE pet_photo",
    query: `CREATE TABLE IF NOT EXISTS "pet_photo" (
      "id" text PRIMARY KEY,
      "profile_id" text NOT NULL REFERENCES "pet_profile"("id") ON DELETE CASCADE,
      "object_key" text NOT NULL,
      "caption" text,
      "sort_order" integer NOT NULL DEFAULT 0,
      "created_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "INDEX pet_photo.profile_id",
    query: `CREATE INDEX IF NOT EXISTS "pet_photo_profile_idx"
      ON "pet_photo" ("profile_id", "sort_order");`,
  },
  {
    label: "CREATE TABLE nfc_tag",
    query: `CREATE TABLE IF NOT EXISTS "nfc_tag" (
      "id" text PRIMARY KEY,
      "code" text NOT NULL,
      "tag_uid" text,
      "status" text NOT NULL DEFAULT 'blank',
      "profile_id" text REFERENCES "pet_profile"("id") ON DELETE SET NULL,
      "order_item_id" text,
      "note" text,
      "written_at" timestamp,
      "locked_at" timestamp,
      "created_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "UNIQUE nfc_tag.code",
    query: `CREATE UNIQUE INDEX IF NOT EXISTS "nfc_tag_code_uniq"
      ON "nfc_tag" ("code");`,
  },
  {
    label: "INDEX nfc_tag.status",
    query: `CREATE INDEX IF NOT EXISTS "nfc_tag_status_idx"
      ON "nfc_tag" ("status");`,
  },
  {
    label: "INDEX nfc_tag.profile_id",
    query: `CREATE INDEX IF NOT EXISTS "nfc_tag_profile_idx"
      ON "nfc_tag" ("profile_id");`,
  },
  {
    label: "CREATE TABLE pet_scan_daily",
    query: `CREATE TABLE IF NOT EXISTS "pet_scan_daily" (
      "profile_id" text NOT NULL REFERENCES "pet_profile"("id") ON DELETE CASCADE,
      "day" text NOT NULL,
      "count" integer NOT NULL DEFAULT 0,
      PRIMARY KEY ("profile_id", "day")
    );`,
  },
  {
    label: "CREATE TABLE pet_whisper",
    query: `CREATE TABLE IF NOT EXISTS "pet_whisper" (
      "id" text PRIMARY KEY,
      "profile_id" text NOT NULL REFERENCES "pet_profile"("id") ON DELETE CASCADE,
      "content" text NOT NULL,
      "is_public" boolean NOT NULL DEFAULT false,
      "created_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "INDEX pet_whisper.profile_id",
    query: `CREATE INDEX IF NOT EXISTS "pet_whisper_profile_idx"
      ON "pet_whisper" ("profile_id", "created_at");`,
  },
  {
    label: "CREATE TABLE pet_health_record",
    query: `CREATE TABLE IF NOT EXISTS "pet_health_record" (
      "id" text PRIMARY KEY,
      "profile_id" text NOT NULL REFERENCES "pet_profile"("id") ON DELETE CASCADE,
      "kind" text NOT NULL DEFAULT 'health',
      "title" text NOT NULL,
      "recorded_at" text NOT NULL,
      "next_due_at" text,
      "note" text,
      "sort_order" integer NOT NULL DEFAULT 0,
      "created_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "INDEX pet_health_record.profile_id",
    query: `CREATE INDEX IF NOT EXISTS "pet_health_record_profile_idx"
      ON "pet_health_record" ("profile_id", "kind", "recorded_at");`,
  },
  {
    label: "CREATE TABLE pet_link",
    query: `CREATE TABLE IF NOT EXISTS "pet_link" (
      "id" text PRIMARY KEY,
      "profile_id" text NOT NULL REFERENCES "pet_profile"("id") ON DELETE CASCADE,
      "title" text NOT NULL DEFAULT '',
      "url" text NOT NULL,
      "sort_order" integer NOT NULL DEFAULT 0,
      "created_at" timestamp NOT NULL DEFAULT now()
    );`,
  },
  {
    label: "INDEX pet_link.profile_id",
    query: `CREATE INDEX IF NOT EXISTS "pet_link_profile_idx"
      ON "pet_link" ("profile_id", "sort_order");`,
  },
];

async function main() {
  if (DRY_RUN) {
    console.log("[apply-nfc-pet] --dry-run:只打印 SQL,不连库\n");
    for (const { label, query } of STATEMENTS) {
      console.log(`-- ${label}`);
      console.log(`${query}\n`);
    }
    console.log("[apply-nfc-pet] dry-run 结束 —— 去掉 --dry-run 才会真的执行");
    return;
  }

  if (!process.env.DATABASE_URL) {
    console.error("[apply-nfc-pet] 缺少 DATABASE_URL");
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
    profiles: string;
    photos: string;
    records: string;
    links: string;
    whispers: string;
    tags: string;
    scans: string;
  }>(
    `SELECT
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'pet_profile') AS profiles,
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'pet_photo') AS photos,
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'pet_health_record') AS records,
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'pet_link') AS links,
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'pet_whisper') AS whispers,
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'nfc_tag') AS tags,
      (SELECT count(*)::text FROM information_schema.tables
        WHERE table_name = 'pet_scan_daily') AS scans;`
  );

  const row = check.rows[0];
  const yes = (v: string | undefined) => (v === "1" ? "✓" : "✗");
  console.log("");
  console.log("[apply-nfc-pet] 回读:");
  console.log(`  ${yes(row?.profiles)} pet_profile`);
  console.log(`  ${yes(row?.photos)} pet_photo`);
  console.log(`  ${yes(row?.records)} pet_health_record`);
  console.log(`  ${yes(row?.links)} pet_link`);
  console.log(`  ${yes(row?.whispers)} pet_whisper`);
  console.log(`  ${yes(row?.tags)} nfc_tag`);
  console.log(`  ${yes(row?.scans)} pet_scan_daily`);

  await client.end();
  console.log(
    "\n[apply-nfc-pet] 完成 —— 到 /admin/pet-tags 生成吊牌 / 导出写卡清单"
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
