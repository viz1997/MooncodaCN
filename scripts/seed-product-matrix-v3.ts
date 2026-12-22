#!/usr/bin/env -S npx tsx

/**
 * 手办矩阵第三轮播种（2026-12-22）—— **类型从商品变成商品内的选择项**
 *
 * ## 用户诉求
 *
 * > 「手办里面增加类型（单人、双人、一人一宠）给用户选择，类型不再作为单独产品」
 *
 * ⇒ 商城里的手办从 **12 个独立商品**（3 款式 × 4 类型）改成 **3 个商品**：
 *
 * | handle          | 款式       | 型号 | 基础价 |
 * |-----------------|------------|------|--------|
 * | `figure-full`   | 全身手办   | `M`  | 19900  |
 * | `figure-bust`   | 半身胸像   | `H`  | 14900  |
 * | `figure-keychain` | 钥匙扣手办 | `K`  | 5900  |
 *
 * 每个商品 **72 个风格**（4 类型 × 2 画风 × 9 主题），风格带**类型归属**
 * （`figureType`）⇒ 前端按类型分组显示。
 *
 * ## 这一轮**只重新分组**，不新建效果
 *
 * - `MASK_MX_<4位码>` 效果模板（v2 + 中国古装主题）已全部 active ⇒ 一行不动。
 * - 96 个矩阵商品行（inactive）不动。
 * - 241 个提示词模板不动。
 *
 * ## 写什么
 *
 * 1. `storefront_design` upsert **3 行**（`figure-full` / `figure-bust` /
 *    `figure-keychain`），每行 `styles` 由 code 里的矩阵生成（当前 72 条）：
 *    `{ id: "sty_mx_<4位码>", name, nameEn, surchargeCents: 0, maskId: "MASK_MX_<4位码>", figureType }`
 * 2. 旧的 12 行（`figure-{full,bust,keychain}-{single,couple,human-pet,pet}`）**下线**。
 *
 * ## 风格 id / maskId 跟代码完全一致
 *
 * 两者都由 `src/features/storefront/lib/figure-matrix.ts` 推导（纯代码，无随机），
 * mock 目录与 DB 拿到的是**同一个 id** ⇒ 结算按 `aiStyleId` 找风格两边都对得上。
 *
 * ## 幂等 + 备份 + 校验
 *
 * - upsert（`ON CONFLICT (handle) DO UPDATE`）⇒ 跑几次结果一样
 * - 写库前把 `storefront_design` 全表备份到
 *   `C:/Users/Admin1/AppData/Local/Temp/opencode/backup-storefront-design-v3.json`
 * - 事务内校验失败 ⇒ 回滚
 *
 * ## 用法
 *
 * ```bash
 * pnpm exec tsx scripts/seed-product-matrix-v3.ts --dry-run
 * pnpm exec tsx scripts/seed-product-matrix-v3.ts
 * ```
 */

import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { config as dotenvConfig } from "dotenv";
import { expand as dotenvExpand } from "dotenv-expand";
import { Client } from "pg";

import {
  buildFigureStyles,
  type FigureKindKey,
  figureMaskId,
  figureMatrixCode,
} from "@/features/storefront/lib/figure-matrix";

dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env.local") }));
dotenvExpand(dotenvConfig({ path: resolve(process.cwd(), ".env") }));

const url = process.env.DATABASE_URL as string;
const DRY_RUN = process.argv.includes("--dry-run");

const BACKUP_PATH =
  "C:/Users/Admin1/AppData/Local/Temp/opencode/backup-storefront-design-v3.json";

/* -------------------------------------------------------------------------- */
/*  三个新商品                                                                  */
/* -------------------------------------------------------------------------- */

interface DesignPlan {
  handle: string;
  title: string;
  /** 款式 key（`figure-matrix.ts` 的维度） */
  kind: FigureKindKey;
}

const DESIGN_PLANS: DesignPlan[] = [
  { handle: "figure-full", title: "全身手办", kind: "full_figure" },
  { handle: "figure-bust", title: "半身胸像", kind: "half_bust" },
  { handle: "figure-keychain", title: "钥匙扣手办", kind: "keychain_figure" },
];

/**
 * 旧的 12 行 —— 这次下线
 *
 * 只删这 12 个精确的 handle，别的设计（`keychain-pet-portrait` 等）一行不动。
 */
const OLD_HANDLES = [
  "figure-full-single",
  "figure-full-couple",
  "figure-full-human-pet",
  "figure-full-pet",
  "figure-bust-single",
  "figure-bust-couple",
  "figure-bust-human-pet",
  "figure-bust-pet",
  "figure-keychain-single",
  "figure-keychain-couple",
  "figure-keychain-human-pet",
  "figure-keychain-pet",
];

/* -------------------------------------------------------------------------- */
/*  计划                                                                        */
/* -------------------------------------------------------------------------- */

interface StyleEntry {
  id: string;
  name: string;
  nameEn: string;
  surchargeCents: number;
  maskId: string;
  figureType: string;
}

interface DesignPlanFull {
  handle: string;
  title: string;
  /** 设计级默认效果模板（写实 · 普通 · 单人） */
  maskId: string;
  styles: StyleEntry[];
}

function buildPlans(): DesignPlanFull[] {
  return DESIGN_PLANS.map((plan) => {
    const entries = buildFigureStyles(plan.kind);
    // 设计级默认效果 = 该款式「写实 · 普通 · 单人」
    const defaultMaskId = figureMaskId(
      figureMatrixCode(plan.kind, "realistic", "normal", "single")
    );
    return {
      handle: plan.handle,
      title: plan.title,
      maskId: defaultMaskId,
      styles: entries.map((entry) => ({
        id: entry.id,
        name: entry.name,
        nameEn: entry.nameEn,
        surchargeCents: entry.surchargeCents,
        maskId: entry.maskId,
        figureType: entry.figureType,
      })),
    };
  });
}

/* -------------------------------------------------------------------------- */
/*  校验                                                                        */
/* -------------------------------------------------------------------------- */

async function verify(c: Client, plans: DesignPlanFull[]): Promise<string[]> {
  const errors: string[] = [];

  // 1. 3 行都在
  const rows = await c.query(
    `SELECT handle, title, mask_id, styles FROM storefront_design
      WHERE handle = ANY($1)`,
    [plans.map((p) => p.handle)]
  );
  const byHandle = new Map(rows.rows.map((r) => [r.handle as string, r]));

  for (const plan of plans) {
    const row = byHandle.get(plan.handle);
    if (!row) {
      errors.push(`storefront_design 缺少 ${plan.handle}`);
      continue;
    }
    const actual = Array.isArray(row.styles)
      ? (row.styles as Array<Record<string, unknown>>)
      : [];
    if (actual.length !== plan.styles.length) {
      errors.push(
        `${plan.handle} 风格数应为 ${plan.styles.length}，实际 ${actual.length}`
      );
      continue;
    }
    // 逐条比对（jsonb 会重排对象键，不能直接比字符串）
    let ok = true;
    for (let i = 0; i < plan.styles.length; i += 1) {
      const expected = plan.styles[i];
      const entry = actual[i];
      if (
        entry?.id !== expected.id ||
        entry?.maskId !== expected.maskId ||
        entry?.figureType !== expected.figureType ||
        entry?.name !== expected.name
      ) {
        errors.push(
          `${plan.handle} 第 ${i + 1} 条风格不一致: ${JSON.stringify(entry)}`
        );
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (row.mask_id !== plan.maskId) {
      errors.push(
        `${plan.handle} 默认效果应为 ${plan.maskId}，实际 ${row.mask_id}`
      );
    }
  }

  // 2. 旧 12 行已下线
  const old = await c.query(
    `SELECT handle FROM storefront_design WHERE handle = ANY($1)`,
    [OLD_HANDLES]
  );
  if (old.rows.length > 0) {
    errors.push(`旧设计行仍存在: ${old.rows.map((r) => r.handle).join(", ")}`);
  }

  // 3. 引用的效果模板都存在且 active
  const allMaskIds = plans.flatMap((p) => p.styles.map((s) => s.maskId));
  const maskRes = await c.query(
    `SELECT id FROM product_effect WHERE id = ANY($1) AND status = 'active'`,
    [allMaskIds]
  );
  const active = new Set(maskRes.rows.map((r) => r.id as string));
  for (const id of allMaskIds) {
    if (!active.has(id)) {
      errors.push(`效果模板不存在或未上架: ${id}`);
    }
  }
  const expectedMaskCount = new Set(
    plans.flatMap((p) => p.styles.map((s) => s.maskId))
  ).size;
  if (new Set(allMaskIds).size !== expectedMaskCount) {
    errors.push(
      `引用的效果模板应为 ${expectedMaskCount} 个，实际 ${new Set(allMaskIds).size}`
    );
  }

  // 4. 风格 id 全局唯一（3 个商品合起来 72 × 3）
  const allStyleIds = plans.flatMap((p) => p.styles.map((s) => s.id));
  if (new Set(allStyleIds).size !== allStyleIds.length) {
    errors.push("风格 id 有重复");
  }

  return errors;
}

/* -------------------------------------------------------------------------- */
/*  主流程                                                                      */
/* -------------------------------------------------------------------------- */

async function main() {
  if (!url) throw new Error("DATABASE_URL 没配 —— 看 .env.local");

  const c = new Client({
    connectionString: url,
    ssl: url.includes("sslmode") ? undefined : { rejectUnauthorized: false },
  });
  await c.connect();

  try {
    const plans = buildPlans();

    console.log(
      `${DRY_RUN ? "[干跑] " : ""}计划：upsert ${plans.length} 个设计行（每行 ${
        plans[0]?.styles.length ?? 0
      } 个风格），下线 ${OLD_HANDLES.length} 个旧设计行。`
    );
    for (const plan of plans) {
      const types = new Set(plan.styles.map((s) => s.figureType));
      console.log(
        `  ${plan.handle} — ${plan.styles.length} 风格 / ${types.size} 类型 / 默认效果 ${plan.maskId}`
      );
    }

    if (DRY_RUN) {
      console.log("\n[干跑] 未写库。");
      return;
    }

    // ---- 备份（写库前）----
    const backupRows = await c.query(
      `SELECT handle, title, title_en, subtitle, subtitle_en, description,
              thumbnail, cover_url, images, badge, lead_time_days, is_active,
              sort_order, mask_id, style_masks, styles, created_at, updated_at
         FROM storefront_design`
    );
    writeFileSync(
      BACKUP_PATH,
      JSON.stringify(
        {
          savedAt: new Date().toISOString(),
          reason: "手办矩阵 v3：类型改为商品内选择项，12 行合并为 3 行",
          rows: backupRows.rows,
        },
        null,
        2
      ),
      "utf8"
    );
    console.log(`已备份 ${backupRows.rows.length} 行到 ${BACKUP_PATH}`);

    await c.query("BEGIN");
    try {
      for (const plan of plans) {
        await c.query(
          `INSERT INTO storefront_design (handle, title, mask_id, styles)
           VALUES ($1,$2,$3,$4::json)
           ON CONFLICT (handle) DO UPDATE
              SET title = EXCLUDED.title,
                  mask_id = EXCLUDED.mask_id,
                  styles = EXCLUDED.styles,
                  updated_at = now()`,
          [plan.handle, plan.title, plan.maskId, JSON.stringify(plan.styles)]
        );
      }
      // 下线旧的 12 行
      await c.query(`DELETE FROM storefront_design WHERE handle = ANY($1)`, [
        OLD_HANDLES,
      ]);

      const errors = await verify(c, plans);
      if (errors.length > 0) {
        console.error("校验失败（将回滚）：");
        for (const err of errors.slice(0, 30)) console.error(`  - ${err}`);
        throw new Error(`校验失败 ${errors.length} 项`);
      }
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK");
      throw e;
    }

    const errors = await verify(c, plans);
    if (errors.length > 0) {
      throw new Error(`提交后校验失败: ${errors.slice(0, 5).join("; ")}`);
    }

    const counts = await c.query(
      `SELECT
         (SELECT count(*)::int FROM storefront_design) AS designs,
         (SELECT count(*)::int FROM product_effect WHERE status = 'active') AS effects,
         (SELECT count(*)::int FROM prompt_template) AS templates`
    );
    console.log(
      `完成：storefront_design ${counts.rows[0]?.designs} 行 / active 效果 ${counts.rows[0]?.effects} / 提示词模板 ${counts.rows[0]?.templates}`
    );
  } finally {
    await c.end();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
