/**
 * 手办风格提示词模板种子脚本(2026-12-21)
 *
 * ## 干什么
 *
 * 把 `src/scripts/data/figurine-prompt-templates.json` 里那 12 条
 * 「中国朝代服饰 / 羊眼钉」手办风格模板写进本仓库的 `prompt_template` 表。
 * **不走外部 Go 后端** —— 真理源就是这张表。
 *
 * ## 幂等:按原 id upsert
 *
 * - 表里**没有**这个 id ⇒ insert(原 id 原样保留)
 * - 表里**已有**这个 id ⇒ update(只更新本脚本管的那几列 + updatedAt)
 *
 * 重复跑不会建重复行。⚠️ 跟 `seed-prompt-templates.ts` 一样,Admin 后台手工改过的
 * prompt 会被这里的值覆盖 —— 这批是新 id,正常只跑一次。
 *
 * ## 运行
 *
 * ```bash
 * pnpm seed:figurine-templates --dry-run   # 只打印,不写库
 * pnpm seed:figurine-templates             # 真写库
 * ```
 *
 * 要写线上库就把线上的 `DATABASE_URL` export 到 shell(不要用改 .env.local 的方式),
 * 脚本开头会打印它连的是哪个库。**用户自己跑**,不代跑。
 */

import "../../scripts/lib/load-env";

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { eq } from "drizzle-orm";

// `db` 故意不在顶层 import:`src/db/index.ts` 在模块求值时就检查 DATABASE_URL,
// 而 `--dry-run` 根本不连库。移到 main() 里按需加载,dry-run 才能独立跑。
import { promptTemplate } from "@/db/schema";
import { mapFigurineTemplateList } from "@/features/image-gen/lib/figurine-template-seed";

import { printDatabaseTarget } from "../../scripts/lib/print-db-target";

const DATA_FILE = resolve(
  process.cwd(),
  "src/scripts/data/figurine-prompt-templates.json"
);

async function main() {
  const dryRun = process.argv.includes("--dry-run");

  // 只有真写库才强制要 DATABASE_URL —— dry-run 不连库
  if (!dryRun && !process.env.DATABASE_URL) {
    console.error("❌ 没有 DATABASE_URL —— 先配好再跑");
    process.exit(1);
  }
  // 配了就报一下目标库(密码不打出来)。dry-run 也一样,方便确认「这是我要写的那个库」
  if (process.env.DATABASE_URL) {
    printDatabaseTarget("seed-figurine-prompt-templates");
  }

  const raw = JSON.parse(readFileSync(DATA_FILE, "utf8")) as unknown;
  const rows = mapFigurineTemplateList(raw);
  if (rows.length === 0) {
    console.error(`❌ ${DATA_FILE} 里没有可用模板`);
    process.exit(1);
  }

  // id 重复就直接停 —— 不然两行会互相覆盖,而且 upsert 结果取决于顺序
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) {
      console.error(`❌ 数据文件里 id 重复:${row.id}`);
      process.exit(1);
    }
    seen.add(row.id);
  }

  console.log(`准备 upsert ${rows.length} 条 promptTemplate(保留原 id)...`);
  for (const row of rows) {
    console.log(`  ${row.id}  ${row.name}  (${row.description})`);
  }

  if (dryRun) {
    console.log("\n--dry-run —— 只打印,没写库。");
    process.exit(0);
  }

  const { db } = await import("@/db");

  let created = 0;
  let updated = 0;
  for (const row of rows) {
    const existing = await db
      .select({ id: promptTemplate.id })
      .from(promptTemplate)
      .where(eq(promptTemplate.id, row.id))
      .limit(1);

    const values = {
      id: row.id,
      name: row.name,
      description: row.description,
      prompt: row.prompt,
      size: row.size,
      candidateCount: row.candidateCount,
      coverUrl: row.coverUrl,
      referenceImageUrl: row.referenceImageUrl,
      isActive: row.isActive,
      outputMode: row.outputMode,
      variables: row.variables,
      model: row.model,
      price: row.price,
      productTypeCode: row.productTypeCode,
      updatedAt: new Date(),
    };

    await db
      .insert(promptTemplate)
      .values(values)
      .onConflictDoUpdate({
        target: promptTemplate.id,
        set: {
          name: values.name,
          description: values.description,
          prompt: values.prompt,
          size: values.size,
          candidateCount: values.candidateCount,
          coverUrl: values.coverUrl,
          referenceImageUrl: values.referenceImageUrl,
          isActive: values.isActive,
          outputMode: values.outputMode,
          variables: values.variables,
          model: values.model,
          price: values.price,
          productTypeCode: values.productTypeCode,
          updatedAt: values.updatedAt,
        },
      });

    if (existing.length > 0) updated += 1;
    else created += 1;
  }

  console.log(`\n完成:新建 ${created} 条,更新 ${updated} 条。`);
  process.exit(0);
}

main().catch((error) => {
  console.error("种子脚本失败:", error);
  process.exit(1);
});
