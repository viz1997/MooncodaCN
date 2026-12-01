/**
 * 代理商 id 也是一把外部凭据（2026-12-01）
 *
 * 工作室的原话：「增加一个不需要登录的，因为链接有了 id 其实就已经是代理商 id 了」
 *
 * 这一组守住三件事：
 *
 * 1. **分流** —— `classifyExternalCredential` 把凭据分成两种：
 *    `mk_pub_…`（API Key 明文，强凭据）/ `eak_…`（代理商 id，弱凭据 ——
 *    它出现在 URL 里）。不认得的前缀一律 null（调用方按 missing / malformed 处理）。
 *
 * 2. **两条路径共用同一份判定** —— `resolveVerifyFromRow` 是纯函数：
 *    状态 → 月配额 → 白名单解析。API Key 明文那条（`verifyExternalApiKey`）
 *    和代理商 id 那条（`verifyExternalApiKeyById`）都调它 ⇒ 白名单和配额
 *    对两种凭据完全一致（否则「走链接就绕过了配额」）。
 *
 * 3. **凭据优先于 session** —— `requireExternalApiKey` 里先问「带了
 *    认得出的外部凭据没」，带了就按凭据判定，**不查 session**。
 *    免登录页的访客可能恰好带着工作室的登录 cookie；session 优先 ⇒
 *    他会绕过代理商的模板白名单 + 月配额 ⇒ 配额形同虚设。
 *    零回归：`/image-gen` demo 页不带头 ⇒ 仍走 session 分支；
 *    小程序只带 `mk_pub_…` ⇒ 跟改动前一致。
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  AGENT_ID_PREFIX,
  API_KEY_PREFIX,
  classifyExternalCredential,
  resolveVerifyFromRow,
  verifyExternalApiKeyById,
} from "@/features/image-gen/lib/external-api-key-service";

// ============================================
// db mock —— verifyExternalApiKeyById 走 DB
// ============================================

const dbState = {
  rows: new Map<string, Record<string, unknown>>(),
  /** 最近一次 findFirst 拿到的 where 判定值（用来断言「查的是 id 还是 hash」） */
  lastLookup: null as string | null,
};

vi.mock("drizzle-orm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("drizzle-orm")>();
  return {
    ...actual,
    // 只换判定表达式的构造 —— 让 mock 能读到「查的是哪个值」。
    // and/eq/isNull 换成纯对象（真解 drizzle 表达式太重，也没必要）。
    eq: (_column: unknown, value: unknown) => ({ __eq: value }),
    isNull: (_column: unknown) => ({ __isNull: true }),
    and: (...args: unknown[]) => ({ __and: args }),
  };
});

vi.mock("@/db", () => ({
  db: {
    query: {
      externalApiKey: {
        findFirst: vi.fn(async ({ where }: { where: unknown }) => {
          const parts =
            (where as { __and?: Array<Record<string, unknown>> }).__and ?? [];
          const eqPart = parts.find((p) => p && "__eq" in p);
          const wanted = eqPart?.__eq;
          dbState.lastLookup = typeof wanted === "string" ? wanted : null;
          for (const row of dbState.rows.values()) {
            if (row.deletedAt) continue;
            // id 和 hash 都试 —— 两条凭据路径共用这一个 mock
            if (row.id === wanted || row.keyHash === wanted) return row;
          }
          return undefined;
        }),
      },
    },
    insert: vi.fn(),
    update: vi.fn(),
    execute: vi.fn(async (sqlText: string) => ({ sql: sqlText })),
  },
}));

/** 造一行 external_api_key */
type MakeRowOverrides = {
  status?: "active" | "disabled";
  monthlyQuota?: number;
  monthlyCalls?: number;
  monthlyCallsResetAt?: Date;
  allowedMasks?: string;
  deletedAt?: Date | null;
};

function makeRow(overrides: MakeRowOverrides = {}) {
  return {
    id: `${AGENT_ID_PREFIX}0123456789abcdef`,
    name: "华东代理",
    status: "active" as const,
    keyHash: "hash-of-raw-key",
    monthlyQuota: 100,
    monthlyCalls: 3,
    monthlyCallsResetAt: new Date("2026-12-01T00:00:00Z"),
    allowedMasks: JSON.stringify(["mask-a", "mask-b"]),
    createdAt: new Date("2026-11-01T00:00:00Z"),
    updatedAt: new Date("2026-11-01T00:00:00Z"),
    deletedAt: null as Date | null,
    ...overrides,
  };
}

/** 「现在」—— 固定在 2026-12-15，让跨月判定可复现 */
const NOW = new Date("2026-12-15T00:00:00Z");

beforeEach(() => {
  dbState.rows.clear();
  dbState.lastLookup = null;
});

// ============================================
// 1. classifyExternalCredential —— 分流
// ============================================

describe("classifyExternalCredential", () => {
  it("mk_pub_ 前缀 ⇒ key（API Key 明文，强凭据）", () => {
    expect(classifyExternalCredential(`${API_KEY_PREFIX}abc123`)).toBe("key");
  });

  it("eak_ 前缀 ⇒ agent_id（代理商 id，弱凭据）", () => {
    expect(classifyExternalCredential(`${AGENT_ID_PREFIX}abc123`)).toBe(
      "agent_id"
    );
  });

  it("前后空白先 trim 再判定", () => {
    expect(classifyExternalCredential(`  ${AGENT_ID_PREFIX}abc123  `)).toBe(
      "agent_id"
    );
    expect(classifyExternalCredential(`\t${API_KEY_PREFIX}abc\n`)).toBe("key");
  });

  it("空 / null / undefined ⇒ null（调用方按 missing 处理）", () => {
    expect(classifyExternalCredential(null)).toBeNull();
    expect(classifyExternalCredential(undefined)).toBeNull();
    expect(classifyExternalCredential("")).toBeNull();
    expect(classifyExternalCredential("   ")).toBeNull();
  });

  it("不认得的前缀 ⇒ null（调用方按 malformed 处理）", () => {
    expect(classifyExternalCredential("sb_live_xxx")).toBeNull();
    expect(classifyExternalCredential("Bearer eyJhbGci")).toBeNull();
    expect(classifyExternalCredential("mk_pub")).toBeNull();
    expect(classifyExternalCredential("eak")).toBeNull();
  });

  it("两个前缀不互相误认", () => {
    expect(classifyExternalCredential(AGENT_ID_PREFIX)).toBe("agent_id");
    expect(classifyExternalCredential(API_KEY_PREFIX)).toBe("key");
  });
});

// ============================================
// 2. resolveVerifyFromRow —— 两条凭据路径共用的判定
// ============================================

describe("resolveVerifyFromRow", () => {
  it("active + 配额没满 ⇒ ok（带上白名单）", () => {
    const res = resolveVerifyFromRow(makeRow(), NOW);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.keyId).toBe(makeRow().id);
    expect(res.name).toBe("华东代理");
    expect(res.monthlyQuota).toBe(100);
    expect(res.monthlyCalls).toBe(3);
    expect(res.allowedMasks).toEqual(["mask-a", "mask-b"]);
  });

  it("停用 ⇒ disabled", () => {
    const res = resolveVerifyFromRow(makeRow({ status: "disabled" }), NOW);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("disabled");
  });

  it("配额用满 ⇒ quota_exceeded（拒绝文案带用量 / 上限）", () => {
    const res = resolveVerifyFromRow(
      makeRow({ monthlyQuota: 3, monthlyCalls: 3 }),
      NOW
    );
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("quota_exceeded");
    expect(res.message).toContain("3/3");
  });

  it("monthlyQuota ≤ 0 ⇒ 不限次（永远不判超）", () => {
    const res = resolveVerifyFromRow(
      makeRow({ monthlyQuota: 0, monthlyCalls: 9999 }),
      NOW
    );
    expect(res.ok).toBe(true);
  });

  it("跨月 ⇒ 计数归零（不按上个月的用量判超）", () => {
    const res = resolveVerifyFromRow(
      makeRow({
        monthlyQuota: 5,
        monthlyCalls: 5,
        // 上个月 ⇒ 跨月
        monthlyCallsResetAt: new Date("2026-11-01T00:00:00Z"),
      }),
      NOW
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.monthlyCalls).toBe(0);
  });

  it("allowedMasks 是坏 JSON ⇒ 兜底空数组（= 不限制）", () => {
    const res = resolveVerifyFromRow(
      makeRow({ allowedMasks: "{不是 JSON" }),
      NOW
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.allowedMasks).toEqual([]);
  });

  it("allowedMasks 不是字符串数组 ⇒ 兜底空数组", () => {
    const res = resolveVerifyFromRow(
      makeRow({ allowedMasks: JSON.stringify([1, 2, 3]) }),
      NOW
    );
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.allowedMasks).toEqual([]);
  });
});

// ============================================
// 3. verifyExternalApiKeyById —— 按 id 查行
// ============================================

describe("verifyExternalApiKeyById", () => {
  it("空 id ⇒ missing", async () => {
    const res = await verifyExternalApiKeyById("");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("missing");
  });

  it("空白 id ⇒ missing", async () => {
    const res = await verifyExternalApiKeyById("   ");
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("missing");
  });

  it("null / undefined ⇒ missing", async () => {
    expect((await verifyExternalApiKeyById(null)).ok).toBe(false);
    expect((await verifyExternalApiKeyById(undefined)).ok).toBe(false);
  });

  it("前缀不对 ⇒ malformed（不查库）", async () => {
    const res = await verifyExternalApiKeyById(`${API_KEY_PREFIX}abc`);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("malformed");
  });

  it("查得到 ⇒ ok，而且查的是 **id**（不是 hash）", async () => {
    const row = makeRow();
    dbState.rows.set(row.id, row);
    const res = await verifyExternalApiKeyById(row.id);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.keyId).toBe(row.id);
    expect(res.name).toBe("华东代理");
    // 查的值 = id 本身 ⇒ 走的是「按主键查」那条
    expect(dbState.lastLookup).toBe(row.id);
  });

  it("查不到 ⇒ not_found", async () => {
    const res = await verifyExternalApiKeyById(`${AGENT_ID_PREFIX}deadbeef`);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("not_found");
  });

  it("软删的行查不到 ⇒ not_found", async () => {
    const row = makeRow({ deletedAt: new Date("2026-12-01T00:00:00Z") });
    dbState.rows.set(row.id, row);
    const res = await verifyExternalApiKeyById(row.id);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("not_found");
  });

  it("查到了但已停用 ⇒ disabled", async () => {
    const row = makeRow({ status: "disabled" });
    dbState.rows.set(row.id, row);
    const res = await verifyExternalApiKeyById(row.id);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("disabled");
  });

  it("查到了但配额用满 ⇒ quota_exceeded", async () => {
    const row = makeRow({ monthlyQuota: 1, monthlyCalls: 1 });
    dbState.rows.set(row.id, row);
    const res = await verifyExternalApiKeyById(row.id);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.reason).toBe("quota_exceeded");
  });

  it("id 前后有空白 ⇒ trim 后再查", async () => {
    const row = makeRow();
    dbState.rows.set(row.id, row);
    const res = await verifyExternalApiKeyById(`  ${row.id}  `);
    expect(res.ok).toBe(true);
    expect(dbState.lastLookup).toBe(row.id);
  });
});

// ============================================
// 4. 源码扫描 —— requireExternalApiKey 的分流与顺序
// ============================================

describe("requireExternalApiKey 的分流与顺序（源码扫描）", () => {
  const src = readFileSync(
    join(process.cwd(), "src/lib/require-external-api-key.ts"),
    "utf8"
  );

  it("走 service 那份纯函数分流（不自己认前缀）", () => {
    expect(src).toContain("classifyExternalCredential");
    expect(src).toContain(
      "const credentialKind = classifyExternalCredential(rawKey)"
    );
  });

  it("eak_ 分支调 verifyExternalApiKeyById（按主键查行）", () => {
    expect(src).toContain("verifyExternalApiKeyById");
    expect(src).toContain("verifyExternalCredential");
    expect(src).toMatch(/verifyExternalApiKeyById\(raw\)/);
  });

  it("**凭据优先于 session** —— 判定在 getSession 之前", () => {
    const classifyAt = src.indexOf("classifyExternalCredential(rawKey)");
    const sessionAt = src.indexOf("auth.api.getSession");
    expect(classifyAt).toBeGreaterThan(-1);
    expect(sessionAt).toBeGreaterThan(-1);
    expect(classifyAt).toBeLessThan(sessionAt);
  });

  it("凭据那一支**不查 session**（sessionUserId 恒为 null）", () => {
    // 凭据分支里返回的 sessionUserId 必须是 null —— 浏览器登着谁与本次请求无关
    const branch = src.slice(
      src.indexOf("const credentialKind = classifyExternalCredential(rawKey)"),
      src.indexOf("auth.api.getSession")
    );
    expect(branch).toContain("sessionUserId: null");
    expect(branch).not.toContain("auth.api.getSession");
  });

  it("凭据校验不过直接拒（不退回 session 那条路）", () => {
    const branch = src.slice(
      src.indexOf("const credentialKind = classifyExternalCredential(rawKey)"),
      src.indexOf("auth.api.getSession")
    );
    expect(branch).toContain("rejectCredential");
  });
});
