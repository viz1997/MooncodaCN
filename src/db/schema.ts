import { desc, relations, sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  json,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * Better Auth 核心表 Schema
 *
 * 这些表是 Better Auth 认证系统所必需的核心表结构
 * 参考: https://www.better-auth.com/docs/concepts/database
 */

// ============================================
// 用户角色枚举
// ============================================

/**
 * 用户角色枚举
 */
export const userRoleEnum = pgEnum("user_role", ["user", "admin"]);

// ============================================
// 用户表 (User)
// ============================================
/**
 * 用户表 - 存储用户基本信息
 *
 * @field id - 用户唯一标识符
 * @field name - 用户显示名称
 * @field email - 用户邮箱 (唯一)
 * @field emailVerified - 邮箱是否已验证
 * @field image - 用户头像 URL
 * @field role - 用户角色 (user/admin)
 * @field banned - 是否被封禁
 * @field bannedReason - 封禁原因
 * @field needsVerification - 是否需要邮箱验证（管理员手动创建时指定；无密码账户必须为 true）
 * @field customerId - 支付提供商客户 ID (Creem)
 * @field agentId - 2026-09-03 起：代理商账号所属代理商（null = 普通用户）。
 *   userAgentId IS NOT NULL 即为代理商；走 `(agent)` route group 与 agentAction 中间件。
 *   agent 删除时 set null（agent 退出不影响该 user 继续用 ToC 业务）
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const user = pgTable(
  "user",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull().unique(),
    emailVerified: boolean("email_verified").notNull().default(false),
    image: text("image"),
    role: userRoleEnum("role").notNull().default("user"),
    /**
     * 用户类型（2026-12-08）：
     *
     * - `storefront` —— **商城用户**（默认）：能在商城下单 / 看自己的订单，
     *   **不能进控制台**（`/dashboard/**`）。
     * - `console`    —— **控制台用户**：可以使用 AI 工具控制台。
     *
     * 新注册默认 `storefront`；控制台权限由后台「用户管理」手动开通。
     * 迁移把**已有用户**回填成 `console`（维持现状），随后把列默认值改成
     * `storefront`（新用户）。
     */
    audience: text("audience", { enum: ["storefront", "console"] })
      .notNull()
      .default("storefront"),
    banned: boolean("banned").notNull().default(false),
    bannedReason: text("banned_reason"),
    needsVerification: boolean("needs_verification").notNull().default(false),
    customerId: text("customer_id").unique(),
    /**
     * 2026-09-03：代理商归属（ToB 自下单用）。
     * null = 普通 ToC 用户；非空 = 该 user 是 agent.{id} 下的代理商员工/管理员。
     * 不放在 userRoleEnum 是为了保持 role 枚举简洁（"user"/"admin" 两档够用）。
     */
    agentId: text("agent_id").references(() => agent.id, {
      onDelete: "set null",
    }),
    /**
     * 2026-09-16：手机号 + 密码登录（Better Auth phoneNumber 插件）。
     * phone_number 存 E.164 格式（+8613800138000）；unique 允许多个 NULL。
     * 手机号用户首次 OTP 注册时，email 字段被占位为 `${phoneDigits}@noreply.${APP_DOMAIN}`
     * —— 见 src/lib/auth/index.ts 的 signUpOnVerification.getTempEmail。
     */
    phoneNumber: text("phone_number").unique(),
    phoneNumberVerified: boolean("phone_number_verified")
      .notNull()
      .default(false),
    /**
     * 2026-09-16：微信小程序登录。
     * wechat_openid 唯一（小程序单 AppID 下唯一标识），unique 允许多 NULL（绝大多数用户不走微信）。
     * wechat_unionid 同一微信开放平台下多端打通（小程序 + 公众号 + APP）时用。
     * 写入路径：/api/auth/wechat-phone-login 端点调 code2Session 后通过 BA
     * callbackOnVerification 钩子写回（src/lib/auth/index.ts）。
     */
    wechatOpenid: text("wechat_openid").unique(),
    wechatUnionid: text("wechat_unionid"),
    /**
     * Sellbase 订单 customer 关联（2026-11-04，Medusa → Sellbase 换名）。
     * 仅在用户首次下单时按需创建 Sellbase Customer 然后回填 —— 多数用户为 NULL。
     * 与 user.customerId（Creem 支付 customer）分开，避免命名冲突。
     *
     * 注意：Sellbase 侧的 customer 是**按 email upsert** 的（真正的 join key
     * 是 email），`auth_user_id` 字段没有 API 能写。所以这一列只是加速用的
     * 指针（想查这个人的 Sellbase 订单史时省一次 email 查表），**不是**关联的
     * 唯一依据。
     */
    sellbaseCustomerId: text("sellbase_customer_id"),
    /**
     * 2026-09-16：最近一次成功登录时间（含微信 / 邮箱 / 手机号 / OAuth）。
     * 用户中心 + admin 活跃度分析用。
     */
    lastLoginAt: timestamp("last_login_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 代理商账号列表（按代理商过滤）：WHERE agent_id = ?
    index("user_agent_id_idx").on(t.agentId),
    // 微信 unionid 索引：WHERE wechat_unionid = ?
    index("user_wechat_unionid_idx").on(t.wechatUnionid),
    // Sellbase customer 索引：WHERE sellbase_customer_id = ?
    index("user_sellbase_customer_id_idx").on(t.sellbaseCustomerId),
  ]
);

// ============================================
// 会话表 (Session)
// ============================================
/**
 * 会话表 - 存储用户登录会话
 *
 * @field id - 会话唯一标识符
 * @field expiresAt - 会话过期时间
 * @field token - 会话令牌 (用于验证)
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 * @field ipAddress - 登录 IP 地址
 * @field userAgent - 用户代理 (浏览器信息)
 * @field userId - 关联的用户 ID
 */
export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

// ============================================
// 账户表 (Account)
// ============================================
/**
 * 账户表 - 存储 OAuth 提供商关联信息
 *
 * 当用户使用 GitHub、Google 等第三方登录时，
 * 此表存储该提供商的账户信息
 *
 * @field id - 账户唯一标识符
 * @field accountId - 提供商返回的账户 ID
 * @field providerId - 提供商标识符 (如 "github", "google")
 * @field userId - 关联的用户 ID
 * @field accessToken - 访问令牌
 * @field refreshToken - 刷新令牌
 * @field idToken - ID 令牌 (OpenID Connect)
 * @field accessTokenExpiresAt - 访问令牌过期时间
 * @field refreshTokenExpiresAt - 刷新令牌过期时间
 * @field scope - 授权范围
 * @field password - 密码哈希 (用于邮箱密码登录)
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at"),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 验证表 (Verification)
// ============================================
/**
 * 验证表 - 存储邮箱验证和密码重置令牌
 *
 * @field id - 验证记录唯一标识符
 * @field identifier - 标识符 (通常是邮箱地址)
 * @field value - 验证值/令牌
 * @field expiresAt - 过期时间
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 订阅表 (Subscription)
// ============================================
/**
 * 订阅表 - 存储用户的订阅信息
 *
 * @field id - 订阅记录唯一标识符
 * @field userId - 关联的用户 ID
 * @field subscriptionId - 支付提供商订阅 ID (唯一)
 * @field priceId - 支付提供商价格/产品 ID
 * @field status - 订阅状态 (active, canceled, past_due, etc.)
 * @field currentPeriodStart - 当前计费周期开始时间
 * @field currentPeriodEnd - 当前计费周期结束时间
 * @field cancelAtPeriodEnd - 是否在周期结束时取消
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const subscription = pgTable("subscription", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  subscriptionId: text("subscription_id").notNull().unique(),
  priceId: text("price_id").notNull(),
  status: text("status").notNull().default("incomplete"),
  currentPeriodStart: timestamp("current_period_start"),
  currentPeriodEnd: timestamp("current_period_end"),
  cancelAtPeriodEnd: boolean("cancel_at_period_end").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 类型导出
// ============================================
/**
 * 从 Schema 推断的类型
 * 用于在应用中保持类型安全
 */
export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;

export type Session = typeof session.$inferSelect;
export type NewSession = typeof session.$inferInsert;

export type Account = typeof account.$inferSelect;
export type NewAccount = typeof account.$inferInsert;

export type Verification = typeof verification.$inferSelect;
export type NewVerification = typeof verification.$inferInsert;

export type Subscription = typeof subscription.$inferSelect;
export type NewSubscription = typeof subscription.$inferInsert;

// ============================================
// 积分系统枚举
// ============================================

/**
 * 积分账户状态枚举
 */
export const creditsBalanceStatusEnum = pgEnum("credits_balance_status", [
  "active",
  "frozen",
]);

/**
 * 积分批次状态枚举
 */
export const creditsBatchStatusEnum = pgEnum("credits_batch_status", [
  "active",
  "consumed",
  "expired",
]);

/**
 * 积分批次来源类型枚举
 */
export const creditsBatchSourceEnum = pgEnum("credits_batch_source", [
  "purchase",
  "subscription",
  "bonus",
  "refund",
]);

/**
 * 积分交易类型枚举
 */
export const creditsTransactionTypeEnum = pgEnum("credits_transaction_type", [
  "purchase",
  "consumption",
  "monthly_grant",
  "registration_bonus",
  "admin_grant",
  "expiration",
  "refund",
]);

// ============================================
// 积分余额表 (Credits Balances)
// ============================================
/**
 * 积分余额表 - 存储用户的积分账户信息
 *
 * 采用预计算余额模式，避免每次查询都需要聚合计算
 *
 * @field id - 记录唯一标识符
 * @field userId - 关联的用户 ID（唯一）
 * @field balance - 当前可用积分余额
 * @field totalEarned - 累计获得积分
 * @field totalSpent - 累计消费积分
 * @field status - 账户状态（active/frozen）
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const creditsBalance = pgTable("credits_balance", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .unique()
    .references(() => user.id, { onDelete: "cascade" }),
  balance: integer("balance").notNull().default(0),
  totalEarned: integer("total_earned").notNull().default(0),
  totalSpent: integer("total_spent").notNull().default(0),
  status: creditsBalanceStatusEnum("status").notNull().default("active"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 积分批次表 (Credits Batches)
// ============================================
/**
 * 积分批次表 - 积分库存管理
 *
 * 每次获得积分都会创建一个批次记录
 * 用于实现 FIFO (先进先出) 过期机制
 *
 * @field id - 批次唯一标识符
 * @field userId - 关联的用户 ID
 * @field amount - 原始积分数量
 * @field remaining - 剩余积分数量
 * @field issuedAt - 发放时间
 * @field expiresAt - 过期时间（可为空，表示永不过期）
 * @field status - 批次状态（active/consumed/expired）
 * @field sourceType - 来源类型（purchase/subscription/bonus/refund）
 * @field sourceRef - 来源引用（如订单ID、订阅ID等）
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const creditsBatch = pgTable("credits_batch", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  amount: integer("amount").notNull(),
  remaining: integer("remaining").notNull(),
  issuedAt: timestamp("issued_at").notNull().defaultNow(),
  expiresAt: timestamp("expires_at"),
  status: creditsBatchStatusEnum("status").notNull().default("active"),
  sourceType: creditsBatchSourceEnum("source_type").notNull(),
  sourceRef: text("source_ref"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 积分交易表 (Credits Transactions)
// ============================================
/**
 * 积分交易表 - 双重记账账本
 *
 * 记录所有积分变动，采用借贷记账法
 * 每笔交易都有明确的借方(debit)和贷方(credit)账户
 *
 * @field id - 交易唯一标识符
 * @field userId - 关联的用户 ID
 * @field type - 交易类型
 * @field amount - 交易积分数量（始终为正数）
 * @field debitAccount - 借方账户（资金来源）
 * @field creditAccount - 贷方账户（资金去向）
 * @field description - 交易描述
 * @field metadata - 扩展元数据（JSON）
 * @field createdAt - 创建时间
 */
export const creditsTransaction = pgTable("credits_transaction", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  type: creditsTransactionTypeEnum("type").notNull(),
  amount: integer("amount").notNull(),
  debitAccount: text("debit_account").notNull(),
  creditAccount: text("credit_account").notNull(),
  description: text("description"),
  metadata: json("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ============================================
// 积分系统类型导出
// ============================================

export type CreditsBalance = typeof creditsBalance.$inferSelect;
export type NewCreditsBalance = typeof creditsBalance.$inferInsert;

export type CreditsBatch = typeof creditsBatch.$inferSelect;
export type NewCreditsBatch = typeof creditsBatch.$inferInsert;

export type CreditsTransaction = typeof creditsTransaction.$inferSelect;
export type NewCreditsTransaction = typeof creditsTransaction.$inferInsert;

/** 积分账户状态类型 */
export type CreditsBalanceStatus =
  (typeof creditsBalanceStatusEnum.enumValues)[number];

/** 积分批次状态类型 */
export type CreditsBatchStatus =
  (typeof creditsBatchStatusEnum.enumValues)[number];

/** 积分批次来源类型 */
export type CreditsBatchSource =
  (typeof creditsBatchSourceEnum.enumValues)[number];

/** 积分交易类型 */
export type CreditsTransactionType =
  (typeof creditsTransactionTypeEnum.enumValues)[number];

// ============================================
// Newsletter 订阅表
// ============================================
/**
 * Newsletter 订阅者表 - 存储邮件订阅信息
 *
 * @field id - 记录唯一标识符
 * @field email - 订阅者邮箱 (唯一)
 * @field isSubscribed - 是否订阅中 (用于取消订阅而不删除记录)
 * @field subscribedAt - 订阅时间
 * @field unsubscribedAt - 取消订阅时间 (可为空)
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const newsletterSubscriber = pgTable("newsletter_subscriber", {
  id: text("id").primaryKey(),
  email: text("email").notNull().unique(),
  isSubscribed: boolean("is_subscribed").notNull().default(true),
  subscribedAt: timestamp("subscribed_at").notNull().defaultNow(),
  unsubscribedAt: timestamp("unsubscribed_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// Newsletter 类型导出
// ============================================

export type NewsletterSubscriber = typeof newsletterSubscriber.$inferSelect;
export type NewNewsletterSubscriber = typeof newsletterSubscriber.$inferInsert;

// ============================================
// 工单系统枚举
// ============================================

/**
 * 工单类别枚举
 */
export const ticketCategoryEnum = pgEnum("ticket_category", [
  "billing",
  "technical",
  "bug",
  "feature",
  "other",
]);

/**
 * 工单优先级枚举
 */
export const ticketPriorityEnum = pgEnum("ticket_priority", [
  "low",
  "medium",
  "high",
]);

/**
 * 工单状态枚举
 */
export const ticketStatusEnum = pgEnum("ticket_status", [
  "open",
  "in_progress",
  "resolved",
  "closed",
]);

// ============================================
// 工单表 (Tickets)
// ============================================
/**
 * 工单表 - 存储用户支持工单
 *
 * @field id - 工单唯一标识符
 * @field userId - 创建工单的用户 ID
 * @field subject - 工单主题
 * @field category - 工单类别 (billing/technical/bug/feature/other)
 * @field priority - 优先级 (low/medium/high)
 * @field status - 状态 (open/in_progress/resolved/closed)
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const ticket = pgTable("ticket", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  subject: text("subject").notNull(),
  category: ticketCategoryEnum("category").notNull().default("other"),
  priority: ticketPriorityEnum("priority").notNull().default("medium"),
  status: ticketStatusEnum("status").notNull().default("open"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 工单消息表 (Ticket Messages)
// ============================================
/**
 * 工单消息表 - 存储工单对话记录
 *
 * @field id - 消息唯一标识符
 * @field ticketId - 关联的工单 ID
 * @field userId - 发送者用户 ID
 * @field content - 消息内容
 * @field isAdminResponse - 是否为管理员回复 (用于 UI 样式区分)
 * @field createdAt - 创建时间
 */
export const ticketMessage = pgTable("ticket_message", {
  id: text("id").primaryKey(),
  ticketId: text("ticket_id")
    .notNull()
    .references(() => ticket.id, { onDelete: "cascade" }),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  content: text("content").notNull(),
  isAdminResponse: boolean("is_admin_response").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ============================================
// 工单系统类型导出
// ============================================

export type Ticket = typeof ticket.$inferSelect;
export type NewTicket = typeof ticket.$inferInsert;

export type TicketMessage = typeof ticketMessage.$inferSelect;
export type NewTicketMessage = typeof ticketMessage.$inferInsert;

/** 用户角色类型 */
export type UserRole = (typeof userRoleEnum.enumValues)[number];

/** 工单类别类型 */
export type TicketCategory = (typeof ticketCategoryEnum.enumValues)[number];

/** 工单优先级类型 */
export type TicketPriority = (typeof ticketPriorityEnum.enumValues)[number];

/** 工单状态类型 */
export type TicketStatus = (typeof ticketStatusEnum.enumValues)[number];

// ============================================
// 生图系统枚举
// ============================================

/**
 * 生图任务状态枚举
 */
export const imageJobStatusEnum = pgEnum("image_job_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

/**
 * 生图生成模式枚举
 */
export const generationModeEnum = pgEnum("generation_mode", [
  "text_to_image",
  "image_to_image",
  "image_editing",
  "inpainting",
  "upscaling",
]);

/**
 * 资产来源枚举（photo 表）
 *
 * - upload: 用户本地上传（createPhotoAction 写入）
 * - generation: 生图结果入库（saveGenerationResultsAsAssets 写入，
 *   2026-08-23 起由 generation-service.ts 在生图完成回调里自动落库）
 *
 * 之所以不另开"asset"表直接合并 imageJob.resultUrls —— 后者是生图任务的
 * 状态机权威来源，resultUrls JSON 数组是它的产物；photo 只是资产索引，
 * 拆表 + source 区分是最低耦合的方案。
 */
export const photoSourceEnum = pgEnum("photo_source", ["upload", "generation"]);

/**
 * 画布内置渠道生成任务状态枚举
 *
 * Phase 4 起，`/api/canvas/generate` 对 image/audio 改异步 send + 轮询，
 * 任务状态持久化在本表里供前端 GET /api/canvas/poll/[jobId] 查。
 *
 * 状态机：
 *   pending → processing → completed
 *                    \    → failed
 *
 * - `pending`：路由已写 job 行、inngest.send 已发出，Inngest 函数还没接管
 * - `processing`：Inngest 函数已 step.run("generate")，正在调上游 + R2
 * - `completed`：items 已落库 + R2 永久 URL 已写入 result
 * - `failed`：上游失败，积分已 refund，error 字段已写入
 */
export const canvasRemoteJobStatusEnum = pgEnum("canvas_remote_job_status", [
  "pending",
  "processing",
  "completed",
  "failed",
]);

/**
 * 画布内置渠道 capability 枚举
 *
 * 与 `CanvasCapability` 类型（src/features/canvas/services/canvas-credit-cost.ts）
 * 保持一致：image / video / audio / text / image-to-3d。video 当前仍走 VIDEO_JOBS Map，
 * 本表预留；text 在 route 层 400 拒绝，本表预留。
 *
 * 2026-09-15：新增 'image-to-3d' —— 画布内 Meshy Image-to-3D 集成，源 image 节点
 * → 插件节点，扣用户 200 积分生成 GLB 模型并落 R2。drizzle/0018 添加枚举值，
 * TS enum literal union 同步更新。
 *
 * 2026-09-16：新增 'multi-image-to-3d' —— 画布内 Meshy Multi-Image to 3D 集成，
 * 2-4 张图合并转 GLB 模型，扣 400 积分（单图 200 的 2 倍）。节点层复用
 * meshy-3d:model3d，metadata.sourceImageUrls 扩展。drizzle/0019 添加枚举值，
 * TS enum literal union 同步更新。
 */
export const canvasRemoteCapabilityEnum = pgEnum("canvas_remote_capability", [
  "image",
  "video",
  "audio",
  "text",
  "image-to-3d",
  "multi-image-to-3d",
]);

// ============================================
// 照片表 (Photo)
// ============================================

/**
 * 产品效果状态枚举（保留：/admin/product-effects 与 productEffect 表未退役，作为 image-gen 工作台的旧数据源回退）
 */
export const productEffectStatusEnum = pgEnum("product_effect_status", [
  "active",
  "inactive",
]);

/**
 * 提示词场景枚举（保留：productEffect.scene 字段依赖）
 */
export const promptSceneEnum = pgEnum("prompt_scene", [
  "generate_2d",
  "generate_3d",
  "translate",
  "stylize",
  "enhance",
  "custom",
]);

/**
 * 照片表 - 用户上传的参考图
 *
 * @field id - 照片唯一标识符
 * @field userId - 关联的用户 ID
 * @field fileName - 原始文件名
 * @field fileUrl - 文件公共访问 URL
 * @field thumbnailUrl - 缩略图 URL
 * @field md5 - 文件 MD5（去重）
 * @field width - 宽度
 * @field height - 高度
 * @field format - 图片格式
 * @field fileSize - 文件大小（字节）
 * @field createdAt - 创建时间
 */
export const photo = pgTable("photo", {
  id: text("id").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  // 2026-08-23：资产统一为 photo 表，加 source 区分"本地上传"和"生图结果"
  source: photoSourceEnum("source").notNull().default("upload"),
  // source=generation 时关联的生图任务；onDelete: "set null" 防止 imageJob 误删连带删资产
  // 用 AnyPgColumn 打破 photo ↔ imageJob 的循环 FK 推导（Drizzle 官方推荐做法）
  imageJobId: text("image_job_id").references((): AnyPgColumn => imageJob.id, {
    onDelete: "set null",
  }),
  // 生图时的 prompt / model（source=upload 时为 null）
  prompt: text("prompt"),
  model: text("model"),
  fileName: text("file_name").notNull(),
  fileUrl: text("file_url").notNull(),
  thumbnailUrl: text("thumbnail_url"),
  md5: text("md5"),
  width: integer("width"),
  height: integer("height"),
  format: text("format"),
  fileSize: integer("file_size"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

// ============================================
// 生图任务表 (ImageJob)
// ============================================
/**
 * 生图任务表 - 持久化生图任务与历史
 *
 * 记录每次生图请求的输入参数、状态、结果与计费
 *
 * @field id - 任务唯标识符
 * @field userId - 关联的用户 ID
 * @field photoId - 关联的参考照片 ID（可空，纯文生图时为空）
 * @field maskId - 关联的产品效果 ID（可空，自定义提示词时为空）
 * @field externalKeyId - 归属的代理商（`external_api_key.id`，可空，普通登录用户为 null）
 * @field model - 生图模型 id（doubao/flux1 等）
 * @field mode - 生成模式
 * @field prompt - 实际发送给模型的提示词（已渲染变量）
 * @field negativePrompt - 反向提示词
 * @field imageUrl - 输入参考图 URL
 * @field size - 输出尺寸
 * @field batchSize - 生成数量
 * @field seed - 随机种子
 * @field guidanceScale - 引导系数
 * @field numInferenceSteps - 推理步数
 * @field status - 任务状态
 * @field resultUrls - 生成结果图 URL 数组（JSON）
 * @field revisedPrompt - 模型重写的提示词（DALL-E 3 特性）
 * @field errorMsg - 失败原因
 * @field generateDuration - 生成耗时（ms）
 * @field cost - 生成成本
 * @field currency - 成本币种
 * @field creditsConsumed - 本次消耗的积分
 * @field taskId - 异步任务 id（异步模型用）
 * @field createdAt - 创建时间
 * @field completedAt - 完成时间
 */
export const imageJob = pgTable("image_job", {
  id: text("id").primaryKey(),
  // 2026-10-13：/api/public/generate 改异步后,匿名 / 外部 API Key 调用方
  // 没有 BA session,userId 改 nullable。onDelete 改 set null —— 匿名任务
  // 生命周期里 userId 永远 null,cascade 会让匿名任务被误删,set null 才安全。
  // 已有数据全 NOT NULL,迁移用默认值 '' + 移除 NOT NULL 一步完成。
  userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
  photoId: text("photo_id").references((): AnyPgColumn => photo.id, {
    onDelete: "set null",
  }),
  maskId: text("mask_id"),
  // 2026-12-01：外部生图（免登录页 `/ext/<代理商id>`）的任务归属。
  //
  // 代理商的任务是**匿名 job**（userId = null）—— 免登录页的访客可能恰好带着
  // 工作室的登录 cookie，把 job 挂到那个账号名下会串号（见 submit 路由的
  // 「凭据优先于 session」）。
  //
  // ⇒ 归属靠这一列：值 = external_api_key.id（`eak_…`）。两种凭据
  // （`mk_pub_…` 明文 key / `eak_…` 代理商 id）都归到同一行 ⇒ 都写到同一个值。
  //
  // **可空**：普通登录用户的任务没有这一列（NULL）—— 老任务也不会被回填。
  // **不加外键**：跟 mask_id 一个待遇（外部凭据可以被软删，但任务要留痕）。
  externalKeyId: text("external_key_id"),
  model: text("model").notNull(),
  mode: generationModeEnum("mode").notNull(),
  prompt: text("prompt").notNull(),
  negativePrompt: text("negative_prompt"),
  imageUrl: text("image_url"),
  size: text("size").notNull().default("1024x1024"),
  batchSize: integer("batch_size").notNull().default(1),
  seed: integer("seed"),
  guidanceScale: integer("guidance_scale"),
  numInferenceSteps: integer("num_inference_steps"),
  status: imageJobStatusEnum("status").notNull().default("pending"),
  resultUrls: json("result_urls").$type<string[]>().notNull().default([]),
  revisedPrompt: text("revised_prompt"),
  errorMsg: text("error_msg"),
  generateDuration: integer("generate_duration"),
  cost: integer("cost"),
  currency: text("currency"),
  creditsConsumed: integer("credits_consumed"),
  taskId: text("task_id"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  completedAt: timestamp("completed_at"),
});

// ============================================
// 产品效果表 (ProductEffect)
// ============================================
/**
 * 产品效果表 - AI 效果模版（提示词 + 变量 + 关联生图模型）
 *
 * Phase C 起 image-gen 工作台主数据源已切到 promptTemplate 表；本表保留作为
 * legacy —— /admin/product-effects 仍可访问，generateImageJob.imageJob.maskId
 * 列仍接受两种来源的 id。
 *
 * @field id - 效果唯一标识符（maskId，如 MASK_001）
 * @field name - 效果名称
 * @field category - 分类
 * @field description - 描述
 * @field previewUrl - 预览图 URL
 * @field prompt - 提示词（支持 {{变量}} 占位符）
 * @field variables - 提示词变量定义（JSON）
 * @field model - 推荐生图模型 id
 * @field config - 配置（风格/颜色/材质，JSON）
 * @field price - 价格
 * @field status - 状态
 * @field author - 创建者
 * @field createdAt - 创建时间
 * @field updatedAt - 更新时间
 */
export const productEffect = pgTable("product_effect", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  category: text("category").notNull().default("其他"),
  description: text("description").notNull().default(""),
  previewUrl: text("preview_url").notNull(),
  prompt: text("prompt").notNull(),
  variables: json("variables")
    .$type<import("./image-gen-types").PromptVariable[]>()
    .notNull()
    .default([]),
  model: text("model").notNull().default("qwen"),
  config: json("config")
    .$type<{
      style: string;
      color?: string;
      material?: string;
    }>()
    .notNull()
    .default({ style: "custom" }),
  scene: promptSceneEnum("scene").notNull().default("generate_2d"),
  // 2026-09-10：引用 prompt_template.id（gpt-image 模块的提示词模板表）
  // 可空：NULL = 用本地 prompt 字段（非空 = 优先用 promptTemplate.prompt）
  // 不加 DB FK，与现有 product_line_ids json 一致（应用层校验合法性）
  promptTemplateId: text("prompt_template_id"),
  versions: json("versions")
    .$type<import("./image-gen-types").PromptVersion[]>()
    .notNull()
    .default([]),
  price: integer("price").notNull().default(0),
  status: productEffectStatusEnum("status").notNull().default("active"),
  usageCount: integer("usage_count").notNull().default(0),
  successRate: integer("success_rate").notNull().default(0),
  avgDuration: integer("avg_duration").notNull().default(0),
  author: text("author").notNull().default("admin"),
  productLineIds: json("product_line_ids")
    .$type<string[]>()
    .notNull()
    .default([]),
  /**
   * 2026-09-09：/image-gen 升级为下单工作台后，前端 SpecStep 渲染
   * productSize/accessoryCode/engraving 表单时要按这个 code 查 PRODUCT_TYPES 字典。
   * promptTemplate.productTypeCode 通过 sync-from-promptTemplate 同步到此处；
   * admin 手工录入的 productEffect 仍可空（兼容旧数据）。
   */
  productTypeCode: text("product_type_code"),
  /**
   * 2026-09-10：该模板允许的尺寸子集（JSON 字符串数组，单位 cm 数字字符串）。
   * - null/[] → 不限制，按 productTypeCode 对应 PRODUCT_TYPES 字典里的 sizes 全量提供
   * - ["6"] → 只允许 6cm，下单时 SpecModal 仅渲染这一个选项
   *
   * 为什么允许子集：同一个产品型号（如 R = 钥匙扣）可以多个 productEffect 共用
   * （「复古钥匙扣」「简约钥匙扣」），但每个效果图只展示部分尺寸 + 配件，避免
   * 客户选了 4cm 钥匙扣效果图后弹规格窗却看到 8cm（冰箱贴尺寸）的尴尬。
   */
  allowedSizes: text("allowed_sizes"),
  /**
   * 2026-09-10：该模板允许的配件子集（JSON 字符串数组，code 字符串）。
   * - null/[] → 不限制，按 productTypeCode 对应字典里的 accessories 全量提供
   * - ["leather"] → 只允许皮套
   */
  allowedAccessories: text("allowed_accessories"),
  // ============================================
  // 2026-09-10：模板级 capability 覆盖 + 皮革色子集（仅 productEffect 表）
  // ============================================
  /**
   * 模板级 capability 覆盖（JSON 字符串，Partial<ProductCapabilities>）。
   * - null → 继承 catalog 默认（productType.capabilities）
   * - 非 null → 仅对 override 里出现的 key 应用；canEngrave 不在覆盖范围
   *   （沿用 catalog，避免和现有刻字字段冲突）
   * 例子：{"canLeatherColor":true,"canPvcProtection":true}
   * → admin 关掉 canLeatherExposed / canHaveRemarks，保留 canLeatherColor / canPvcProtection。
   */
  allowedCapabilities: text("allowed_capabilities"),
  /**
   * 皮革颜色子集（JSON 字符串数组，code 字符串）。
   * - null/[] → LEATHER_COLORS 全展示
   * - ["brown","black"] → 只允许棕/黑
   */
  allowedColors: text("allowed_colors"),
  /**
   * 2026-12-21：效果模板对应的商品风格四维（与 product 表同名字段取值一致）。
   * 空串 / 默认值 = 未设置，老效果模板迁移后行为不变。
   * - styleKind: 全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣
   * - artStyle: 写实 / Q版
   * - theme: 默认 normal（普通）
   * - composition: 默认 single（单人）
   */
  styleKind: text("style_kind").notNull().default(""),
  artStyle: text("art_style").notNull().default(""),
  theme: text("theme").notNull().default("normal"),
  composition: text("composition").notNull().default("single"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 生图系统类型导出
// ============================================

export type Photo = typeof photo.$inferSelect;
export type NewPhoto = typeof photo.$inferInsert;

export type ImageJob = typeof imageJob.$inferSelect;
export type NewImageJob = typeof imageJob.$inferInsert;

export type ProductEffectRow = typeof productEffect.$inferSelect;
export type NewProductEffectRow = typeof productEffect.$inferInsert;

// 2026-09-10：产品线独立表（替代 productEffect.product_line_ids JSON 列做关联）
// productLineId 用业务主键 text，不用 uuid（便于 seed/迁移对齐 MOCK_PRODUCT_LINES.id）
// spec / pricing 用 JSON 字符串列（沿用 db-effects.ts 解析模式）
// status enum 复用 active / inactive / draft 三态（与 productEffect 一致）
// 不加 DB FK，应用层校验合法性
export const productLine = pgTable(
  "product_line",
  {
    productLineId: text("product_line_id").primaryKey(),
    name: text("name").notNull(),
    category: text("category").notNull(),
    description: text("description").notNull().default(""),
    coverUrl: text("cover_url").notNull().default(""),
    spec: text("spec").notNull().default(""),
    pricing: text("pricing").notNull().default(""),
    status: text("status", {
      enum: ["active", "inactive", "draft"],
    })
      .notNull()
      .default("active"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    statusIdx: index("product_line_status_idx").on(t.status),
  })
);

export type ProductLineRow = typeof productLine.$inferSelect;
export type NewProductLineRow = typeof productLine.$inferInsert;

/** 生图任务状态类型 */
export type ImageJobStatus = (typeof imageJobStatusEnum.enumValues)[number];

/** 生图生成模式类型 */
export type GenerationMode = (typeof generationModeEnum.enumValues)[number];

/** 产品效果状态类型 */
export type ProductEffectStatus =
  (typeof productEffectStatusEnum.enumValues)[number];

/** 提示词场景类型 */
export type PromptScene = (typeof promptSceneEnum.enumValues)[number];

// ============================================
// GPT-Image-2 提示词生图业务
// ============================================

/**
 * 提示词订单状态枚举
 *
 * 状态机：PENDING → GENERATING → CANDIDATES_READY → (SELECTED | CANCELLED | FAILED)
 * 允许从 CANDIDATES_READY / FAILED 重新追加原图回到 GENERATING（增量追加）
 */
export const promptOrderStatusEnum = pgEnum("prompt_order_status", [
  "PENDING",
  "GENERATING",
  "CANDIDATES_READY",
  "SELECTED",
  "CANCELLED",
  "FAILED",
]);

/**
 * 效果图历史快照触发原因枚举
 *
 * 标识这一轮快照是因为什么 destructive 写入而创建的：
 * - regenerate_single：单图"重新生成"前
 * - regenerate_all：批量重跑 / FAILED 一键重试前
 * - failed_reupload：FAILED 状态下重传图片前
 * - restore：用户主动"恢复历史版本"前（先归档当前再恢复）
 */
export const promptOrderHistoryTriggerEnum = pgEnum(
  "prompt_order_history_trigger",
  ["regenerate_single", "regenerate_all", "failed_reupload", "restore"]
);

/**
 * 订单来源平台枚举（历史遗留，未挂任何列）
 *
 * 2026-09-11：平台字典从 5 项扩到 8 项（移至 src/features/gpt-image/lib/
 * product-catalog.ts 的 PLATFORMS / PlatformCode）。prompt_order 表的
 * platform 列是 text（无 CHECK），DB 端不再绑 enum。
 *
 * 此处仅保留历史 enum 定义以便老 migrate 不报错；PromptOrderPlatform
 * type alias 已删除（无人引用）。
 */
export const promptOrderPlatformEnum = pgEnum("prompt_order_platform", [
  "taobao",
  "douyin",
  "xiaohongshu",
  "kol",
  "partner",
]);

// ============================================
// 提示词模板表 (PromptTemplate)
// ============================================
/**
 * 提示词模板 - 每条模板对应一种生图场景，prompt 对用户端隐藏
 *
 * @field id - 模板唯一标识符
 * @field name - 模板名称（管理端可见）
 * @field description - 模板描述（用户端可见，不含提示词内容）
 * @field prompt - 隐藏的提示词内容（用户端不展示）
 * @field size - 默认图片尺寸（WxH 字符串）
 * @field candidateCount - 单次生图候选数（1/2/4/9）
 * @field coverUrl - 模板封面图
 * @field isActive - 是否启用（停用后不能创建新订单）
 */
export const promptTemplate = pgTable("prompt_template", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  prompt: text("prompt").notNull(),
  /**
   * 提示词变量定义（JSON）。
   * 支持模板里 {{key}} 占位符 —— 与 image-gen 工作台共用同一份 schema，
   * 让 image-gen 和 gpt-image 都消费同一张表，不再维护两份模板。
   */
  variables: json("variables")
    .$type<import("./image-gen-types").PromptVariable[]>()
    .notNull()
    .default([]),
  /**
   * 推荐生图模型 id（如 qwen / gpt_image_2 / nano_banana2）。
   * image-gen 工作台选中模板时会锁定这个模型；为空时允许用户在 UI 里手动选。
   * 2026-09-11：精简后仅这三个值，旧 doubao 已下线。
   */
  model: text("model").default("qwen"),
  /**
   * 模板价格（分）。仅作展示用，单位元，0 = 免费。
   */
  price: integer("price").notNull().default(0),
  size: text("size").notNull().default("1024x1024"),
  candidateCount: integer("candidate_count").notNull().default(4),
  coverUrl: text("cover_url"),
  /**
   * 2026-12-02：模板自带的默认参考图。
   *
   * 生成时会**自动带上**这张图（用户自己传的参考图排在它后面）—— 让 AI
   * 参考工作室提供的效果图。可空 = 不带默认参考图。
   *
   * 只存 URL（R2 公开域）；后台通过 `/api/public/upload` 上传。
   */
  referenceImageUrl: text("reference_image_url"),
  isActive: boolean("is_active").notNull().default(true),
  /**
   * 2026-09-01：候选输出模式。两种都保留，让模板作者按风格选：
   * - "grid"（默认，兼容旧模板）：n=1 + prompt 末尾追加宫格指令，
   *   让 Lingting 一次返 1 张拼接图，candidates[imageIdx] = [compositeUrl]，
   *   UI 用 QuadrantGrid CSS overlay 切分候选
   * - "separate"：n=candidateCount + 不追加指令，让 Lingting 一次返 N 张独立图，
   *   candidates[imageIdx] = [url1, ..., urlN]，UI 直接遍历渲染
   *
   * 加列默认值 "grid"，老模板一行不动；新建模板时可在 admin UI 切到 separate。
   * 详见 [[gpt-image-output-mode]]
   */
  outputMode: text("output_mode").notNull().default("grid"),
  /**
   * 2026-09-07：关联商品类别（与 PRODUCT_TYPES 字典对齐，运行时校验）。
   * agent workbench 流程里模板即商品类别：模板选完后产品型号由本字段决定，
   * SpecSelectStep 据此渲染 productSize / accessoryCode / engraving 等表单。
   * nullable 允许 admin 临时创建"未绑定商品"的模板（workbench 不可用但 ToC 仍可用）。
   */
  productTypeCode: text("product_type_code"),
  /**
   * 2026-09-10：该模板允许的尺寸子集（JSON 字符串数组，单位 cm 数字字符串）。
   * - null/[] → 不限制，按 productTypeCode 对应 PRODUCT_TYPES 字典里的 sizes 全量提供
   * - ["6"] → 只允许 6cm，下单时 SpecModal 仅渲染这一个选项
   *
   * 为什么允许子集：同一个产品型号（如 R = 钥匙扣）可以多个 productEffect 共用
   * （「复古钥匙扣」「简约钥匙扣」），但每个效果图只展示部分尺寸 + 配件，避免
   * 客户选了 4cm 钥匙扣效果图后弹规格窗却看到 8cm（冰箱贴尺寸）的尴尬。
   */
  allowedSizes: text("allowed_sizes"),
  /**
   * 2026-09-10：该模板允许的配件子集（JSON 字符串数组，code 字符串）。
   * - null/[] → 不限制，按 productTypeCode 对应字典里的 accessories 全量提供
   * - ["leather"] → 只允许皮套
   */
  allowedAccessories: text("allowed_accessories"),
  /**
   * 2026-10-16 v1.5.0：模板视觉风格（JSON 数组，每个 TemplateStyle 一项）。
   * - 空数组 / null → 该模板无样式选项，小程序 SDK 不渲染风格 chip
   * - 非空 → 用户在生图页可选；提交时 aiStyleId 必须命中本数组之一
   *
   * 与 productEffect.config.style（工艺风格）正交：前者存「关键提示词」
   * （Q 版 / 写实 / 动漫），后者存「工艺类型」（浮雕 / 雕刻 / 注塑）。
   *
   * 字段类型从 image-gen-types 导入，保持 TypeScript strict 下 schema
   * 字段类型与持久化类型一致（避免手写 struct drift）。
   */
  styles: json("styles")
    .$type<import("./image-gen-types").TemplateStyle[]>()
    .notNull()
    .default([]),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

// ============================================
// 提示词订单表 (PromptOrder)
// ============================================
/**
 * 提示词订单 - 关联模板与指定用户，通过 token 公开访问
 *
 * @field id - 订单唯一标识符
 * @field orderNo - 业务唯一订单号
 * @field templateId - 关联模板
 * @field recipientName - 接收用户标识（仅展示用，非登录用户）
 * @field token - 访问令牌（防止 orderNo 被枚举；32 字符 hex）
 * @field status - 当前状态
 * @field uploadedImages - 已上传原图（dataUrl 字符串数组，JSON）
 * @field uploadCount - 用户可上传的批次次数（默认 1）。每批最多 imagesPerUpload 张参考图，总容量 = uploadCount × imagesPerUpload
 * @field imagesPerUpload - 每批上传的原图参考图数量（1-3，默认 3）
 * @field regenerateLimit - 每批效果图可重新生成的次数上限（默认 5）。
 *   按批次独立计数：5 个效果图的订单下单时设为 5，每批都有 5 次重新
 *   生成机会，互不挤占；批量重跑 / FAILED 一键重试不计。
 * @field candidates - 效果图（嵌套数组 [[b64,...],[b64,...]]，外层索引 = 原图索引）
 * @field selectedIndex - 兼容字段（旧模型：取 selections[0]）
 * @field selections - 每张原图的候选选择（长度 = uploadedImages.length，未选为 null）
 * @field errorMessage - 失败原因
 */
export const promptOrder = pgTable(
  "prompt_order",
  {
    id: text("id").primaryKey(),
    /**
     * 业务唯一订单号。
     * schema 这里丢了 .unique()（drizzle/0001_orange_joystick.sql 行 21-22
     * 仍带 prompt_order_order_no_unique UNIQUE 约束）—— 顺手补回避免
     * drizzle-kit generate 误删 DB 端的唯一性。
     */
    orderNo: text("order_no").notNull().unique(),
    templateId: text("template_id")
      .notNull()
      .references(() => promptTemplate.id, { onDelete: "restrict" }),
    // 接收用户标识，可空（创建订单时选填）。旧记录可能为空字符串。
    recipientName: text("recipient_name").notNull().default(""),
    /**
     * 2026-09-11：订单来源平台（仅 LB 皮革徽章能力门控；业务侧 ToB 渠道归因）。
     * 存 PLATFORMS 字典里的 code（taobao / xiaohongshu / douyin / independent_site /
     * domestic_influencer / foreign_influencer / partner / marketing）。
     * null = 未知 / 用户未选；admin 复盘 + 活动结算按这个 group by。
     *
     * 列类型是 text 而非 prompt_order_platform enum —— 历史 enum 5 项
     * （taobao/douyin/xiaohongshu/kol/partner）已废弃，新字典 8 项直接走
     * 应用层 PLATFORMS 校验。drizzle/0012_prompt_order_platform.sql 已加 text 列。
     */
    platform: text("platform"),
    /**
     * 2026-09-11：渠道订单号（仅 LB 皮革徽章能力门控；与 platform 配对）。
     * 用户在淘宝 / 小红书 / 抖音 / 独立站 / 国内红人 / 国外红人 / 合作方 /
     * 营销推广 等渠道下单时填入的"渠道侧订单号"，用于代理商对账。
     *
     * 字段语义：
     *   - text：跨平台编号体系（淘宝 15~18 位数字 / 小红书字母数字混合 /
     *     抖音 ID 等），不强制结构化
     *   - nullable：null = 用户未选 platform / 渠道订单号不知道 / 单纯走代理商统计
     *   - capability-gated：canPlatform=false 的型号此列保持 null
     *
     * 与 platform 字段的关系：platform 是"哪来的"（字典 code），platform_order_no
     * 是"在那边的具体订单号"（free text）。可以 platform=null 但 platform_order_no
     * 有值（理论上不该发生，但 server 端不强行绑死）。
     *
     * 列类型是 text 而非独立 enum —— 渠道订单号是异构字符串（数字 / 字母 /
     * 横线 / 时间戳），上 enum 不合理。应用层只在 LB canPlatform=true 且
     * platform 有值时建议填，不强校验格式。
     */
    platformOrderNo: text("platform_order_no"),
    token: text("token").notNull().unique(),
    status: promptOrderStatusEnum("status").notNull().default("PENDING"),
    uploadedImages: text("uploaded_images"),
    /** 用户可上传的批次次数（默认 1）。总容量 = uploadCount × imagesPerUpload */
    uploadCount: integer("upload_count").notNull().default(1),
    /**
     * 每批上传的原图参考图数量（1-3，默认 3）。
     * 一次上传会话内用户最多塞 imagesPerUpload 张参考图，全部塞进去
     * 才算占满一批；总容量 = uploadCount × imagesPerUpload。
     */
    imagesPerUpload: integer("images_per_upload").notNull().default(3),
    /**
     * 每批效果图可主动"重新生成"的次数上限（默认 5）。
     * 按批次独立计数：每个 batchIdx 都有 N 次机会，互不挤占。
     * 仅 imageIdx 传入（即 batchIdx）的单批路径计数（trigger=regenerate_single）；
     * 批量重跑（regenerate_all / FAILED 重试）不消耗次数。
     * 实际已用次数 = promptOrderHistory 中 trigger='regenerate_single'
     * AND imageIdx=batchIdx 的行数。
     */
    regenerateLimit: integer("regenerate_limit").notNull().default(5),
    candidates: text("candidates"),
    selectedIndex: integer("selected_index"),
    selections: text("selections"),
    errorMessage: text("error_message"),
    // 2026-09-12：本单实际扣减的积分（basePrice + Σ(matching rule.delta)）。
    // 对账核心字段：代理商想知道"这条订单到底扣了多少积分"，写死 promptTemplate.price
    // 只能给基础价，看不到加价明细。null = 老订单 / 免扣（price=0），新建订单非空。
    creditsCharged: integer("credits_charged"),
    /**
     * 2026-09-12：本单扣减明细（JSON：[{ specKey, label, delta }]）。
     * 用途：代理商对账 + admin UI 单卡展示「基础价 + 各规格加价」。
     *   - 数组按 specKey 字母序排序，便于跨订单对比
     *   - 单条最少字段 { specKey, delta }；label 来自 prompt_template_price.label
     *     或运行时从字典组装（如 "6cm + 30"）
     *   - null = 老订单无明细（fallback 用 basePrice 展示）
     * 不参与生图 / 不进交易逻辑（creditsTransaction.metadata 有镜像）。
     */
    creditsBreakdown: text("credits_breakdown"),
    // 2026-08-23：代理商业务（飞书 docx "链接生成管理系统"）—— promptOrder
    // 区分 ToC 店铺单 / ToB 代理商单。ToC 用 platform 字段标识淘宝/小红书/
    // 抖店；ToB 用 agentId 关联 agent 表。互斥：agentId 优先，platform 仅
    // 用于 ToC。isAgentOrder 视图层根据 agentId 是否 null 计算。
    //
    // 为什么不在 platform enum 加 'agent'：platform 语义是"订单从哪个分发
    // 渠道来"（外部渠道），代理商是内部角色，不是渠道。混在一起后期统计
    // "各平台来源订单数"会被污染。
    //
    // onDelete: "set null" —— 删代理商时保留历史订单，但 UI 显示"已删除代理"
    productTypeCode: text("product_type_code"),
    productSize: text("product_size"),
    accessoryCode: text("accessory_code"),
    // ============================================
    // 2026-09-07：终端用户定制（/p/[token] 上由用户填）
    // 2 个字段全部 nullable：
    // - ToC 订单（无 productTypeCode）：始终 null
    // - 产品 capabilities 不支持刻字的型号：始终 null（例如冰箱贴 P）
    // - 用户没填：null
    // 与 capabilities 的联动校验在 /api/orders/[token]/configure 路由
    // + promptOrderCreateSchema 同步处理。
    //
    // 历史：初版还有 has_leather_badge 字段 + R 钥匙扣的 hasLeatherBadge
    // capability；同日下午重构为 LB（皮革徽章）独立产品型号，已删除。
    // ============================================
    /** 刻字内容（仅 canEngrave=true 的型号可填） */
    engravingText: text("engraving_text"),
    /** 刻字是否外露（与 engravingText 独立 boolean，按用户决定） */
    engravingExposed: boolean("engraving_exposed"),
    // ============================================
    // 2026-09-10：LB 皮革徽章扩展定制（capability-gated，其他型号保持 null）
    // 4 个字段全部 nullable：
    // - 非 LB 型号：始终 null（capability 在 /configure 路由被静默 collapse）
    // - LB 但用户没填：null
    // 与 capabilities 的联动校验在 /api/orders/[token]/configure 路由同步处理。
    //
    // 与 engravingExposed 独立语义：leatherExposed = "皮革实物是否外露"，
    // engravingExposed = "刻字文字是否外露"，两者解耦。
    // ============================================
    /** 皮革颜色 code（仅 canLeatherColor=true 可填，对应 LEATHER_COLORS 字典） */
    leatherColor: text("leather_color"),
    /** 皮革实物是否外露（与 engravingExposed 独立） */
    leatherExposed: boolean("leather_exposed"),
    /** 是否带 PVC 透明保护膜 */
    pvcProtection: boolean("pvc_protection"),
    /** 备注（仅内部沟通，不参与生图；服务端 max 500） */
    remarks: text("remarks"),
    // platform 字段在表头 recipientName 后已声明（text 类型），见 line ~1089。
    agentId: text("agent_id").references((): AnyPgColumn => agent.id, {
      onDelete: "set null",
    }),
    /**
     * 2026-12-01：代理商免登录页（`/ext/<代理商id>`）提交的订单归属。
     *
     * 值 = `external_api_key.id`（`eak_…`）。这种订单没有浏览器 session ⇒
     * `created_by` 为 null，归属靠这一列（跟 `image_job.external_key_id` 同一口径）。
     * **可空**：普通登录用户 / 老订单没有这一列。
     * **不加外键**：外部凭据可以软删，但订单要留痕。
     */
    externalKeyId: text("external_key_id"),
    /**
     * 本轮生图的 Lingting 任务态（JSON，见 features/gpt-image/lib/generation-task.ts）。
     * null = 无进行中任务。服务端只做 submit 拿 task_id 存这里，
     * 轮询由前端调 /api/orders/[token]/poll 驱动（Serverless 无长时后台）。
     */
    generationTask: text("generation_task"),
    uploadedAt: timestamp("uploaded_at"),
    generatedAt: timestamp("generated_at"),
    selectedAt: timestamp("selected_at"),
    cancelledAt: timestamp("cancelled_at"),
    /**
     * 订单创建者 —— 关联 user.id。
     * 可空：迁移前的老订单没有归属记录，创建时由服务端从 session 写入。
     * 列表接口按 createdBy 过滤，每个登录用户只能看到自己创建的订单。
     */
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("prompt_order_template_idx").on(t.templateId),
    index("prompt_order_status_idx").on(t.status),
    index("prompt_order_created_by_idx").on(t.createdBy),
    // 2026-09-03：代理商订单查询加速（agent 维度过滤）。
    // WHERE agent_id = ? ORDER BY created_at DESC 走 (agentId) 索引。
    index("prompt_order_agent_id_idx").on(t.agentId),
    // 2026-12-01：外部生图订单查询加速（external_key_id 维度）。
    index("prompt_order_external_key_idx").on(
      t.externalKeyId,
      desc(t.createdAt)
    ),
    // 2026-09-10：/image-gen/orders 无限滚动 keyset cursor 索引。
    // 排序规则 (created_at DESC, id DESC) 走索引直接定位，无需 filesort。
    // - 全部：WHERE created_by = ? AND (created_at < ? OR (created_at = ? AND id < ?))
    // - 过滤状态：WHERE created_by = ? AND status = ? AND (same cursor expr)
    index("prompt_order_cursor_idx").on(
      t.createdBy,
      desc(t.createdAt),
      desc(t.id)
    ),
    index("prompt_order_cursor_status_idx").on(
      t.createdBy,
      t.status,
      desc(t.createdAt),
      desc(t.id)
    ),
    // 2026-09-18：/admin/orders 全局视角无限滚动 keyset cursor 索引。
    // 0006 的索引开头是 created_by，对 admin skipCreatorFilter=true 场景无用。
    // - 状态过滤：WHERE status = ? AND (created_at < ? OR (created_at = ? AND id < ?))
    //   ORDER BY created_at DESC, id DESC → 走 prompt_order_admin_cursor_idx
    // - 无状态：WHERE (created_at < ? OR (created_at = ? AND id < ?))
    //   ORDER BY created_at DESC, id DESC → 走 prompt_order_admin_all_cursor_idx
    // 对应 migration 见 drizzle/0043_admin_prompt_order_indexes.sql。
    index("prompt_order_admin_cursor_idx").on(
      t.status,
      desc(t.createdAt),
      desc(t.id)
    ),
    index("prompt_order_admin_all_cursor_idx").on(
      desc(t.createdAt),
      desc(t.id)
    ),
  ]
);

// ============================================
// GPT-Image 业务类型导出
// ============================================

export type PromptTemplate = typeof promptTemplate.$inferSelect;
export type NewPromptTemplate = typeof promptTemplate.$inferInsert;

// ============================================
// 2026-09-12：提示词模板按规格定价表 (PromptTemplatePrice)
// ============================================
//
// 历史：之前 promptTemplate.price 是单一固定值（积分单位），同模板所有规格组合
// 扣一样积分。对账痛点：代理商想知道"6cm + 皮套 + 黑 + PVC"这种规格组合 vs
// "4cm + 棕"各扣了多少积分，固定价对不上账。
//
// 设计：
// - basePrice 复用 promptTemplate.price（保留不动）
// - 加价规则存本表：每行 = (templateId, specKey, priceDelta, label)
// - 本单总价 = basePrice + Σ(matching rule.delta)
// - 同一 template 下 (templateId, specKey) 唯一约束防重复录入
//
// specKey 命名规范（与 product-catalog 字典对齐）：
//   size:4 / size:6 / size:8 / size:11
//   accessory:leather / accessory:pvc / accessory:bracket
//   leather_color:natural / leather_color:brown / leather_color:black /
//                  leather_color:red / leather_color:navy
//   protection:exposed / protection:pvc
//
// priceDelta 可负数（减价场景）；0 允许（仅占位 / label 展示）。
// onDelete cascade：模板删 → 价格规则一起删（template 已死规则无意义）。
// ============================================
export const promptTemplatePrice = pgTable(
  "prompt_template_price",
  {
    id: text("id").primaryKey(),
    templateId: text("template_id")
      .notNull()
      .references(() => promptTemplate.id, { onDelete: "cascade" }),
    /**
     * 规格 key。格式 "dimension:value"。
     * 字典：见 prompt_template_price_spec_key.sql 末尾注释 + product-catalog.ts。
     */
    specKey: text("spec_key").notNull(),
    /**
     * 加价积分（可负）。本单总价 = promptTemplate.price + Σ(matching.delta)
     * 「匹配」规则：specKey 命中当前订单选中的规格项
     *   - size:6  → 选了 productSize=6
     *   - accessory:leather → 选了 accessoryCode=leather
     *   - leather_color:brown → 选了 leatherColor=brown
     *   - protection:exposed → leatherExposed=true（PVC 保护互斥不命中）
     */
    priceDelta: integer("price_delta").notNull().default(0),
    /**
     * 给人看的标签（可选）。如「6cm 加 30 积分」「黑色 +15」。
     * 不参与计算；admin UI 表格展示 + 对账汇总易读。
     */
    label: text("label").notNull().default(""),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 同一模板同一 specKey 唯一约束（admin 防重复录入）
    uniqueIndex("ptp_template_spec_unique").on(t.templateId, t.specKey),
    // 按 template 查全部规则走索引
    index("ptp_template_idx").on(t.templateId),
  ]
);

export type PromptTemplatePriceRow = typeof promptTemplatePrice.$inferSelect;
export type NewPromptTemplatePriceRow = typeof promptTemplatePrice.$inferInsert;

export type PromptOrder = typeof promptOrder.$inferSelect;
export type NewPromptOrder = typeof promptOrder.$inferInsert;

/** 提示词订单状态类型 */
export type PromptOrderStatus =
  (typeof promptOrderStatusEnum.enumValues)[number];

// ============================================
// 效果图历史快照表 (PromptOrderHistory)
// ============================================
/**
 * 效果图历史快照 —— 每次 destructive 写入前自动归档
 *
 * 用户在右栏点缩略图就能恢复那一轮的"原图 + 候选集 + 已选候选"。
 * 一次 destructive 写入 = 一条快照；round 每订单独立递增。
 *
 * @field id - 快照唯一标识符（nanoid）
 * @field orderId - 关联订单（级联删除）
 * @field round - 每订单递增 1..N；与 orderId 组成唯一索引
 * @field trigger - 触发原因（regenerate_single/regenerate_all/failed_reupload/restore）
 * @field imageIdx - 归档聚焦的原图索引（批量归档时取 0）
 * @field candidateIdx - 归档时该原图已选候选；恢复时一并选中
 * @field candidates - 不可变嵌套候选 URL 数组（与 promptOrder 同步语义）
 * @field selections - 不可变选择数组（可能为 null 表示从未选过）
 * @field uploadedImages - 不可变已上传原图 URL 数组
 * @field templateId - 当时使用的模板 id（兼容性检查用）
 * @field candidateCount - 当时每张原图的候选数（兼容性检查用）
 * @field imageCount - 当时已上传原图张数（兼容性检查用）
 * @field size - 当时使用的输出尺寸（兼容性检查用）
 * @field generatedAt - 当时的生成时间戳（用于 restore 时回填）
 * @field createdAt - 快照创建时间（默认 now）
 */
export const promptOrderHistory = pgTable(
  "prompt_order_history",
  {
    id: text("id").primaryKey(),
    orderId: text("order_id")
      .notNull()
      .references(() => promptOrder.id, { onDelete: "cascade" }),
    round: integer("round").notNull(),
    trigger: promptOrderHistoryTriggerEnum("trigger").notNull(),
    imageIdx: integer("image_idx"),
    candidateIdx: integer("candidate_idx").notNull().default(0),
    candidates: text("candidates").notNull(),
    selections: text("selections"),
    uploadedImages: text("uploaded_images").notNull(),
    templateId: text("template_id").notNull(),
    candidateCount: integer("candidate_count").notNull(),
    imageCount: integer("image_count").notNull(),
    size: text("size").notNull(),
    generatedAt: timestamp("generated_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => ({
    orderRoundUnique: uniqueIndex("poh_order_round_unique").on(
      t.orderId,
      t.round
    ),
    orderCreatedAtIdx: index("poh_order_created_at_idx").on(
      t.orderId,
      t.createdAt
    ),
    // 2026-09-03：按 batchIdx 重新生成次数查询用。
    // WHERE orderId=? AND trigger='regenerate_single' AND imageIdx=?
    // → 命中 (orderId, trigger, imageIdx) 前缀；GROUP BY imageIdx 也走索引。
    orderTriggerImageIdxIdx: index("poh_order_trigger_image_idx_idx").on(
      t.orderId,
      t.trigger,
      t.imageIdx
    ),
  })
);

export type PromptOrderHistory = typeof promptOrderHistory.$inferSelect;
export type NewPromptOrderHistory = typeof promptOrderHistory.$inferInsert;

/** 效果图历史快照触发原因类型 */
export type PromptOrderHistoryTrigger =
  (typeof promptOrderHistoryTriggerEnum.enumValues)[number];

// ============================================
// 代理商表 (Agent) —— 飞书 docx「链接生成管理系统」ToB 业务
// ============================================
//
// ⚠️ 2026-09-08：(agent) 业务已砍掉，以下表 / 列保留**仅为历史数据可查**，
// 业务代码不再读也不再写。后续清理（DROP 表 / 列）放到 schema cleanup PR。
//   - agent
//   - agentPromptTemplate (M2M：代理商 ↔ 模板)
//   - agentCreditTransaction + agentCreditTxnTypeEnum
//   - user.agentId
//   - promptOrder.agentId
//
// 2026-09-03 改造（ToB 业务独立化）：
// 代理商从「admin 替代理商店代下单」演化为「代理商自己登录 + 自下单 +
// 自己上传参考图 + 自己挑候选」。新建 (agent) route group + agentAction
// 中间件 + /agent/orders 新建入口，详见 `crystalline-cooking-flask.md`。
// user.agentId 字段承担"账号属于哪个代理商"的归属关系；userRoleEnum 不
// 扩展，靠 agentId IS NOT NULL 判断代理商身份。
//
// 历史背景（2026-08-23 起）：代理商档案表，没有登录态；
// admin 在 /admin/prompt-orders 替代理商店发链接、user 在 /p/[token] 上传
// 参考图。本轮把 agent 用户化、portal 化。
//
// 字段：
// - id: 业务可读 ID（A001 / zhangsan 都行，nanoid 生成也行）
// - name: 代理商名称（管理端 / 链接生成管理后台显示）
// - contact / phone / email: 联系信息，订单链接分发用
// - isActive: 停用后不能再被新订单选择（已有订单不受影响）
// - remark: 内部备注
//
// 与 user 的关系（userAgentId 字段）：FK set null —— 删代理商时把该代理
// 商下的 user.agentId 清空（user 本身不删，转为普通 ToC 账号）。一对多
// agent → users 走 agentRelations.users。
export const agent = pgTable("agent", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  contact: text("contact"),
  phone: text("phone"),
  email: text("email"),
  remark: text("remark"),
  isActive: boolean("is_active").notNull().default(true),
  /**
   * 2026-09-07：代理商 workbench 入口 token。
   * URL = /p/agent/{imageGenToken}，per-agent 持久 token，admin 可在
   * agent 编辑页查看 / 复制链接发给代理商。迁移时用 nanoid 回填已存在的
   * active agent。nullable 允许"暂未发放"的代理商暂时无链接。
   */
  imageGenToken: text("image_gen_token").unique(),
  /**
   * 2026-09-07：代理商专属账本余额（与 user 账本物理隔离）。
   * 单位"元"，与 promptTemplate.price 同单位。workbench 提交订单时按
   * template.price 一次性扣减；不足则拒绝提交。
   * 不使用双表账本（FIFO 批次 / 过期），依赖 agent_credit_transaction
   * 追加日志做审计对账。top-up / 手动调整走 admin 端 action。
   */
  creditBalance: integer("credit_balance").notNull().default(0),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type Agent = typeof agent.$inferSelect;
export type NewAgent = typeof agent.$inferInsert;

// ============================================
// 2026-09-07：代理商专属账本 —— agent ↔ promptTemplate 多对多 + 流水日志
// ============================================
//
// agentPromptTemplate：代理商可服务的"商品类别"白名单。
// - 与 promptOrder.agentId 的区别：promptOrder.agentId 记录"这单归哪个代理
//   商"，本表记录"这个代理商能服务哪些模板"。前者是订单归属，后者是能力授予。
// - onDelete: cascade：删 agent / 删 template 时中间表行失去意义。
//
// agentCreditTransaction：账本流水日志。
// - amount 字段带符号：topup 写正数，debit 写负数；求和即可对账。
// - orderId 可选：topup 时为 null，debit 时指向对应订单。
// - 不做双表镜像（不引入 FIFO 批次 / 过期）：代理商无套餐过期业务。
// ============================================

/**
 * 代理商 ↔ 提示词模板 多对多中间表。
 * 物理意义：代理商"代理的商品类别"白名单。
 * 决策记录：见 [[agent-workbench-plan]]。
 */
export const agentPromptTemplate = pgTable(
  "agent_prompt_template",
  {
    agentId: text("agent_id")
      .notNull()
      .references((): AnyPgColumn => agent.id, { onDelete: "cascade" }),
    promptTemplateId: text("prompt_template_id")
      .notNull()
      .references(() => promptTemplate.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.agentId, t.promptTemplateId] }),
    agentIdx: index("apt_agent_idx").on(t.agentId),
    templateIdx: index("apt_template_idx").on(t.promptTemplateId),
  })
);

export type AgentPromptTemplate = typeof agentPromptTemplate.$inferSelect;
export type NewAgentPromptTemplate = typeof agentPromptTemplate.$inferInsert;

/**
 * 账本流水类型枚举：topup（充值）/ debit（消费）。
 * amount 字段带符号：topup 存正整数，debit 存负整数；
 * 对账时 SUM(amount) WHERE agent_id = ? 应等于当前 creditBalance。
 */
export const agentCreditTxnTypeEnum = pgEnum("agent_credit_txn_type", [
  "topup",
  "debit",
]);

/**
 * 代理商账本流水日志。
 *
 * @field id - 流水 ID（nanoid）
 * @field agentId - 归属代理商（FK，级联删）
 * @field type - topup / debit
 * @field amount - 金额（topup 正数 / debit 负数）
 * @field orderId - 关联订单（可选，topup 时为 null）
 * @field note - 备注（充值时 admin 填的备注 / 消费时为模板名）
 * @field createdAt - 流水时间
 */
export const agentCreditTransaction = pgTable(
  "agent_credit_transaction",
  {
    id: text("id").primaryKey(),
    agentId: text("agent_id")
      .notNull()
      .references((): AnyPgColumn => agent.id, { onDelete: "cascade" }),
    type: agentCreditTxnTypeEnum("type").notNull(),
    amount: integer("amount").notNull(),
    /**
     * 关联订单。可空：topup 时无订单归属。
     * onDelete set null：订单删除后保留审计流水但解除关联。
     */
    orderId: text("order_id").references(() => promptOrder.id, {
      onDelete: "set null",
    }),
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("act_agent_created_idx").on(t.agentId, t.createdAt),
    index("act_order_idx").on(t.orderId),
  ]
);

export type AgentCreditTransaction = typeof agentCreditTransaction.$inferSelect;
export type NewAgentCreditTransaction =
  typeof agentCreditTransaction.$inferInsert;

/** 代理商账本流水类型 */
export type AgentCreditTxnType =
  (typeof agentCreditTxnTypeEnum.enumValues)[number];

// ============================================
// 画布内置渠道生成任务表 (CanvasRemoteJob)
// ============================================
//
// Phase 4 起 `/api/canvas/generate` 对 image/audio 走 Inngest send + 轮询，
// job 状态持久化在本表里。video 仍走 VIDEO_JOBS Map（向后兼容），
// 后续可统一迁过来。
//
// 设计要点：
// - payload 存完整 `CanvasRemoteGenerateInput`（含 references/mask data URL）
//   Inngest 函数直接拿 payload 调 generateOnServerSync，无需再回前端取
// - result 存 `{url, storageKey, mimeType, bytes}[]`，前端 poll 拿到后直接渲染
// - creditsConsumed + transactionId 由 Inngest 函数写回（与 generateOnServerSync
//   的 consumeCredits 返回值对齐），失败时由 service 内的 safeRefund 兜底，
//   本表只记"花出去了多少"用于审计
// - error 字段存失败原因（最多 1000 字符）
// - `providerJobId` 预留：video 若迁过来存 OpenAI `/v1/videos` 返的 id；当前 image
//   不用
// - `inngestEventId` 预留：用于 reconcile cron 排查"事件已发但函数没跑"的情况

export const canvasRemoteJob = pgTable(
  "canvas_remote_job",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    capability: canvasRemoteCapabilityEnum("capability").notNull(),
    mode: text("mode").notNull(), // "generation" | "edit" | "text"
    payload: json("payload").$type<unknown>().notNull(),
    status: canvasRemoteJobStatusEnum("status").notNull().default("pending"),
    result:
      json("result").$type<
        Array<{
          url: string;
          storageKey: string;
          mimeType: string;
          width?: number;
          height?: number;
          bytes: number;
        }>
      >(),
    error: text("error"),
    creditsConsumed: integer("credits_consumed"),
    transactionId: text("transaction_id"),
    providerJobId: text("provider_job_id"),
    inngestEventId: text("inngest_event_id"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    completedAt: timestamp("completed_at"),
  },
  (t) => [
    index("crj_user_created_idx").on(t.userId, t.createdAt),
    index("crj_status_idx").on(t.status),
  ]
);

export type CanvasRemoteJob = typeof canvasRemoteJob.$inferSelect;
export type NewCanvasRemoteJob = typeof canvasRemoteJob.$inferInsert;
export type CanvasRemoteJobStatus =
  (typeof canvasRemoteJobStatusEnum.enumValues)[number];
export type CanvasRemoteCapability =
  (typeof canvasRemoteCapabilityEnum.enumValues)[number];

// ============================================
// Better Auth 关联关系（启用 experimental.joins 后必填）
// ============================================
//
// 这些 relations 让 Better Auth 的 drizzle 适配器走
// db.query.<model>.findFirst({ with: ... }) 路径，
// 否则 findSession 等带 join 的查询会走"fallback join"二次查询，
// 并把内部失败吞成日志噪音（Failed to query fallback join for model user）。

export const userRelations = relations(user, ({ many, one }) => ({
  sessions: many(session),
  accounts: many(account),
  subscriptions: many(subscription),
  creditsBalances: many(creditsBalance),
  creditsBatches: many(creditsBatch),
  creditsTransactions: many(creditsTransaction),
  photos: many(photo),
  imageJobs: many(imageJob),
  canvasRemoteJobs: many(canvasRemoteJob),
  tickets: many(ticket),
  ticketMessages: many(ticketMessage),
  // 2026-09-03：代理商归属（ToB 自下单 / (agent) route group）
  agent: one(agent, {
    fields: [user.agentId],
    references: [agent.id],
  }),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

// verification 表没有 userId 外键；保留空 relations 让 Drizzle
// 把 verification 注册到 db.query，避免 experimental.joins 报错。
export const verificationRelations = relations(verification, () => ({}));

// ============================================
// GPT-Image 业务关联关系（用于 db.query 嵌套 with）
// ============================================

export const promptTemplateRelations = relations(
  promptTemplate,
  ({ many }) => ({
    orders: many(promptOrder),
    // 2026-09-12：模板价格规则（按规格加价）
    prices: many(promptTemplatePrice),
  })
);

// 2026-09-12：价格规则反向引用模板（用于 db.query 嵌套 with: prices）
export const promptTemplatePriceRelations = relations(
  promptTemplatePrice,
  ({ one }) => ({
    template: one(promptTemplate, {
      fields: [promptTemplatePrice.templateId],
      references: [promptTemplate.id],
    }),
  })
);

// ============================================
// 2026-09-13：代理商 demo 流「分享给客户预览」独立凭证表 (PreviewShare)
// ============================================
//
// 分享链接 ≠ 下单。本表承载「分享链接」实体，**不**污染 promptOrder 列表。
// 之前用 promptOrder.isPreviewShare=true + status=CANDIDATES_READY 共用
// promptOrder 表达分享链接语义，但 promptOrder 是订单实体（SELECTED 后走
// 生产排期、占用订单号、扣 credit），混进 promptOrder 会让 /image-gen/orders
// 列表看到一堆「待确认」凭证而非真实订单。本表专为「分享链接」设计：
//
// 状态机：PENDING → CONFIRMED（客人主动确认 / 关联 promptOrder）→ linkedOrderId
//        写入；PENDING → EXPIRED（cron 清理 expires_at < now）
//
// 与 promptOrder 的关系：CONFIRMED 后 guest-submit 路由 NEW INSERT
// promptOrder(status='SELECTED') 并 UPDATE preview_share.linkedOrderId
// 反指新建订单。客人后续再访问 /p/{token} 时按 linkedOrderId 跳转 SELECTED 视图。
//
// 字段语义：
//   - token：访问 token（与 promptOrder.token 同生成器 randomBytes(16).hex）
//   - candidates：[[demoPreviewUrl]] 嵌套数组，与 promptOrder.candidates 对齐，
//     /api/orders/[token]/candidates/[imageIdx]/[candIdx] 路由按 token 查
//     preview_share 返图
//   - selectedCell：客人最终选的分镜（0..N-1），CONFIRMED 时写入；PENDING 时 null
//   - creditsCharged / creditsBreakdown：创建时由 price-calculator 提前算好
//     写入，避免客人确认时重算导致预览价 / 实际价漂移
//   - linkedOrderId：confirmed 时指向新建 promptOrder.id（nullable）
//   - confirmedByIp：客人确认时的 IP（防滥用 / 审计）
//   - expiresAt：默认 now + 7 天，超时未确认 → 状态置 expired
//
// FK 关系：
//   - templateId → promptTemplate.id ON DELETE RESTRICT（模板不能删）
//   - createdBy → user.id ON DELETE SET NULL（删代理商保留审计）
//   - linkedOrderId：文字字段不绑 FK（promptOrder 与 previewShare 互相反指会
//     形成循环 FK；删 promptOrder 时由应用层清 preview_share.linked_order_id）
// ============================================
// 2026-09-14：preview 流升级为 6 步工作台，扩 status 至 9 态。
//
// 状态机：
//   pending → uploaded → generating → candidates_ready → selected → confirmed
//   任意状态可逃逸到 failed / cancelled / expired
// 保留 pending / confirmed / expired 与现有凭证兼容。
//
// 实现为 TS literal union（不挂 PG enum 类型）—— 历史原因：0016_preview_share.sql
// 用 "status" text NOT NULL DEFAULT 'pending' 直接建 text 列，没创建
// preview_share_status PG enum 类型；后续 ALTER TYPE 加值会撞 "type does not exist"。
// status 在 schema.ts 改为 text + 应用层 enumValues 校验更稳。
export const previewShareStatusValues = [
  "pending",
  "uploaded",
  "generating",
  "candidates_ready",
  "selected",
  "confirmed",
  "expired",
  "failed",
  "cancelled",
] as const;
export type PreviewShareStatus = (typeof previewShareStatusValues)[number];

export const previewShare = pgTable(
  "preview_share",
  {
    id: text("id").primaryKey(),
    /** 凭证号 IG-YYYYMMDD-XXXXXX（与 promptOrder.orderNo 同生成器 IG-XXXXXX 格式）。
     * 用于代理商「我的分享凭证」列表 + 客人侧 TopBar 展示，与 promptOrder.orderNo
     * 同语义（业务唯一凭证号），但语义是"分享凭证"而非"订单"。 */
    orderNo: text("order_no").notNull().unique(),
    /** 分享链接 token（randomBytes(16).hex，与 promptOrder.token 同生成器） */
    token: text("token").notNull().unique(),
    templateId: text("template_id")
      .notNull()
      .references(() => promptTemplate.id, { onDelete: "restrict" }),
    /** 原图 R2 URL（demo 阶段用户上传的参考图，仅展示用） */
    referenceImageUrl: text("reference_image_url").notNull(),
    /** 效果图 R2 URL（demo 阶段生成的结果，作为 preview 凭证的预览图） */
    demoPreviewUrl: text("demo_preview_url").notNull(),
    /**
     * 候选集（[[demoPreviewUrl]] 嵌套数组，与 promptOrder.candidates 对齐）。
     * 写入时 JSON.stringify([[demoPreviewUrl]])。
     */
    candidates: text("candidates").notNull(),
    /** 客人最终选的分镜（0..N-1），CONFIRMED 时由 guest-submit 路由写入 */
    selectedCell: integer("selected_cell"),
    /**
     * 创建时算好的应扣积分（创建时不扣，CONFIRMED 时扣）。
     * 0 = 免费模板（preview 凭证创建时不再额外收费）。
     */
    creditsCharged: integer("credits_charged").notNull().default(0),
    /** 加价明细 JSON（与 promptOrder.creditsBreakdown 同结构） */
    creditsBreakdown: text("credits_breakdown"),
    // ---- 规格字段（与 promptOrder 对齐，CONFIRMED 时镜像写入新建 promptOrder） ----
    productTypeCode: text("product_type_code"),
    productSize: text("product_size"),
    accessoryCode: text("accessory_code"),
    /** 刻字内容（capability-gated，非 LB 型号始终 null） */
    engravingText: text("engraving_text"),
    /** 刻字是否外露（与 engravingText 独立 boolean） */
    engravingExposed: boolean("engraving_exposed"),
    // ---- 2026-09-10：LB 皮革徽章扩展定制 ----
    leatherColor: text("leather_color"),
    leatherExposed: boolean("leather_exposed"),
    pvcProtection: boolean("pvc_protection"),
    /** 备注（仅内部沟通，不参与生图；服务端 max 500） */
    remarks: text("remarks"),
    // ---- 2026-09-11：订单来源平台（PLATFORMS 字典 code） ----
    platform: text("platform"),
    platformOrderNo: text("platform_order_no"),
    /** 状态机：9 态（见 previewShareStatusValues literal union）。text 列而非 PG enum —— 见上方注释 */
    status: text("status").notNull().default("pending"),
    /** 创建人（代理商 userId）。删代理商保留审计（set null） */
    createdBy: text("created_by").references(() => user.id, {
      onDelete: "set null",
    }),
    /**
     * CONFIRMED 后指向新建 promptOrder.id（nullable）。
     * 文字字段不绑 FK —— promptOrder ↔ previewShare 互指会循环；删 promptOrder
     * 时由应用层清理 preview_share.linked_order_id。
     */
    linkedOrderId: text("linked_order_id"),
    /** CONFIRMED 时刻（nullable；PENDING 时 null） */
    confirmedAt: timestamp("confirmed_at"),
    /** CONFIRMED 时客人 IP（防滥用 / 审计） */
    confirmedByIp: text("confirmed_by_ip"),
    /** 过期时刻（默认 now + 7 天），超时未确认 → 状态置 expired */
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    // ---- 2026-09-14：preview 流升级为 6 步工作台（上传→生成→选 cell→重生成→确认） ----
    /** 客人上传的原图 R2 URL 列表（JSON: ["url1","url2"]）。与 promptOrder.uploadedImages 同结构。 */
    uploadedImages: text("uploaded_images"),
    /** 每批参考图张数（preview 流硬编码 1，单张图）。与 promptOrder.imagesPerUpload 对齐。 */
    imagesPerUpload: integer("images_per_upload").notNull().default(1),
    /** 已上传批次数（preview 流永远 1）。与 promptOrder.uploadCount 对齐。 */
    uploadCount: integer("upload_count").notNull().default(1),
    /** 上传时刻（与 promptOrder.uploadedAt 镜像） */
    uploadedAt: timestamp("uploaded_at"),
    /** 首次生成完成时刻（与 promptOrder.generatedAt 镜像） */
    generatedAt: timestamp("generated_at"),
    /** 客人每批选的 cell 索引（JSON: {[fromIdx]:selectedIdx}）。镜像 promptOrder.selections。 */
    selections: text("selections"),
    /** 第一个锁定批的 candIdx（订单级最终选择）。镜像 promptOrder.selectedIndex。 */
    selectedIndex: integer("selected_index"),
    /** 终态确认时刻（与 promptOrder.selectedAt 镜像）。注意与 confirmedAt 不冲突：
     * selectedAt 是「客人按 6 步走完 SELECTED 状态」的时刻；confirmedAt 是「preview 流状态机终结点」 */
    selectedAt: timestamp("selected_at"),
    /** 已选批数（派字段，避免每次 length(JSON)）。镜像 promptOrder.selectedBatchCount。 */
    selectedBatchCount: integer("selected_batch_count").notNull().default(0),
    /** Lingting 任务态（JSON: {tasks:[{imageIdx,taskId,submittedAt}],total}）。与 promptOrder.generationTask 同结构。 */
    generationTask: text("generation_task"),
    /** 生成失败原因（前端 FailureNotice 展示）。镜像 promptOrder.errorMessage。 */
    errorMessage: text("error_message"),
    /** 客人取消时刻（status='cancelled' 时写入） */
    cancelledAt: timestamp("cancelled_at"),
    /** 代理商 credit 锁定总额 = totalCredits × (1 + regenerateLimit)。创建时预扣，终态释放多余。 */
    creditsLocked: integer("credits_locked").notNull().default(0),
    /** credit 锁定时刻 */
    creditsLockedAt: timestamp("credits_locked_at"),
    /** 整张凭证可重新生成次数上限（preview 流硬编码默认 3）。MVP 不暴露给代理商配置。 */
    regenerateLimit: integer("regenerate_limit").notNull().default(3),
    /** 已使用重新生成次数。confirm 时不再增加。 */
    usedRegenerateCount: integer("used_regenerate_count").notNull().default(0),
  },
  (t) => [
    // 按 createdBy + createdAt 倒序：代理商「我的分享凭证」列表
    index("preview_share_creator_created_idx").on(
      t.createdBy,
      desc(t.createdAt)
    ),
    // cron 清理 expired 凭证：WHERE status='pending' AND expires_at < now()
    index("preview_share_status_expires_idx").on(t.status, t.expiresAt),
    // 客人确认后跳 SELECTED 视图：WHERE linked_order_id = ? 反查 promptOrder
    index("preview_share_linked_order_idx").on(t.linkedOrderId),
    // 6 步工作台：/status + /poll 路由按 token + status 查
    index("preview_share_uploads_idx").on(t.token, t.status),
  ]
);

export type PreviewShare = typeof previewShare.$inferSelect;
export type NewPreviewShare = typeof previewShare.$inferInsert;

export const promptOrderRelations = relations(promptOrder, ({ one, many }) => ({
  template: one(promptTemplate, {
    fields: [promptOrder.templateId],
    references: [promptTemplate.id],
  }),
  history: many(promptOrderHistory),
  agent: one(agent, {
    fields: [promptOrder.agentId],
    references: [agent.id],
  }),
}));

// 2026-09-13：preview_share ↔ promptTemplate / user 关联。
// linkedOrderId 不绑 relation（避免循环 FK + 用 application layer 维护一致性）。
export const previewShareRelations = relations(previewShare, ({ one }) => ({
  template: one(promptTemplate, {
    fields: [previewShare.templateId],
    references: [promptTemplate.id],
  }),
  creator: one(user, {
    fields: [previewShare.createdBy],
    references: [user.id],
  }),
}));

export const agentRelations = relations(agent, ({ many }) => ({
  orders: many(promptOrder),
  // 2026-09-03：反向 user → 代理商下挂的所有账号（按 agentId 过滤）
  users: many(user),
  // 2026-09-03：可选归属账号（agent 表的 owner 概念，nullable）
  // 当前不启用，先把 relations 留位以免后续添加时 relation 找不到 user 表
  // owner: one(user, { fields: [agent.ownerUserId], references: [user.id] }),
}));

export const promptOrderHistoryRelations = relations(
  promptOrderHistory,
  ({ one }) => ({
    order: one(promptOrder, {
      fields: [promptOrderHistory.orderId],
      references: [promptOrder.id],
    }),
  })
);

export const canvasRemoteJobRelations = relations(
  canvasRemoteJob,
  ({ one }) => ({
    user: one(user, {
      fields: [canvasRemoteJob.userId],
      references: [user.id],
    }),
  })
);

// ============================================
// 外部生图 API Key 表 (External API Keys) - 2026-10-12
// ============================================
/**
 * 外部生图 API Key —— 给小程序 / 浏览器访客 / 第三方合作伙伴调用
 * /api/public/generate 时使用的服务端预配置 Key。
 *
 * 设计要点：
 * - 安全：DB 只存 SHA-256(keyHash)，明文 rawKey 仅在 admin 新建时一次性返回，
 *   之后任何 UI / API 都只能看脱敏 keyPrefix（首 4 + 尾 4）。
 * - 独立配额：monthlyQuota + monthlyCalls + monthlyCallsResetAt，每月 1 号自动重置
 *   （由 service 层在 verify 时按需触发，不是 cron 依赖）。
 * - 允许效果：allowedMasks（JSON 字符串数组）。空数组 = 不允许任何 mask，只走默认 prompt 流；
 *   实际业务中 admin 通常给合作伙伴白名单几个效果以收敛风格。
 * - status 软删除：admin 调 disable 时改 status="disabled"，不全删以便审计。
 *
 * 索引：keyHash 必须 unique（验证时按 hash 查）；userId 列冗余索引便于排查；
 * status + deletedAt 复合索引利于按状态过滤（admin 列表按 active 排序时常用）。
 */
export const externalApiKeyStatusEnum = pgEnum("external_api_key_status", [
  "active",
  "disabled",
]);

export const externalApiKey = pgTable(
  "external_api_key",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    // SHA-256(rawKey) 64 字符 hex —— 用于 verifyExternalApiKey 时按 hash 查
    keyHash: text("key_hash").notNull(),
    // 脱敏显示：首 4 + "****" + 尾 4，例如 "mk_p****abcd"
    keyPrefix: text("key_prefix").notNull(),
    status: externalApiKeyStatusEnum("status").notNull().default("active"),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    // 月配额：≤0 视为无限配额（service 层处理）
    monthlyQuota: integer("monthly_quota").notNull().default(100),
    // 当月已调用次数；跨月时 service 层按 monthlyCallsResetAt 触发重置
    monthlyCalls: integer("monthly_calls").notNull().default(0),
    monthlyCallsResetAt: timestamp("monthly_calls_reset_at")
      .notNull()
      .defaultNow(),
    // 累计调用：永远累加，只增不减
    totalCalls: integer("total_calls").notNull().default(0),
    lastUsedAt: timestamp("last_used_at"),
    // 允许使用的 maskId 列表（JSON 字符串数组）；空数组 = 不限制（全部 active 模板）
    allowedMasks: text("allowed_masks").notNull().default("[]"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    // 软删除：admin "删除" 时不真删，标记 deletedAt 便于审计
    deletedAt: timestamp("deleted_at"),
  },
  (table) => ({
    keyHashUnique: uniqueIndex("external_api_key_hash_unique").on(
      table.keyHash
    ),
    statusIdx: index("external_api_key_status_idx").on(
      table.status,
      table.deletedAt
    ),
  })
);

export type ExternalApiKey = typeof externalApiKey.$inferSelect;
export type NewExternalApiKey = typeof externalApiKey.$inferInsert;

// ============================================
// 代理商免登录页的「资产库」—— 参考图 + 常用提示词（2026-12-02）
// ============================================
/**
 * 代理商上传 / 引用过的参考图。
 *
 * - 归属：`external_key_id`（`external_api_key.id`，`eak_…`）
 * - 同一个 key 下同一张图只存一行（unique key+url）
 * - 页面上「历史参考图」按这张表展示，点一下直接复用，不用重新上传
 */
export const externalReferenceImage = pgTable(
  "external_reference_image",
  {
    id: text("id").primaryKey(),
    externalKeyId: text("external_key_id").notNull(),
    url: text("url").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => ({
    keyCreatedIdx: index("external_reference_image_key_idx").on(
      table.externalKeyId,
      desc(table.createdAt)
    ),
    keyUrlUnique: uniqueIndex("external_reference_image_key_url_uniq").on(
      table.externalKeyId,
      table.url
    ),
  })
);

export type ExternalReferenceImage = typeof externalReferenceImage.$inferSelect;
export type NewExternalReferenceImage =
  typeof externalReferenceImage.$inferInsert;

/**
 * 代理商保存的常用提示词。
 *
 * - `contentHash` = sha256(content)：唯一索引放 hash 而不是整段文本
 *   （提示词可能很长，直接索引 text 会超 btree 限制）
 * - 同一 key + 同一内容只存一行；再次保存会刷新 title / updatedAt
 */
export const externalPrompt = pgTable(
  "external_prompt",
  {
    id: text("id").primaryKey(),
    externalKeyId: text("external_key_id").notNull(),
    title: text("title").notNull().default(""),
    content: text("content").notNull(),
    contentHash: text("content_hash").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => ({
    keyUpdatedIdx: index("external_prompt_key_idx").on(
      table.externalKeyId,
      desc(table.updatedAt)
    ),
    keyHashUnique: uniqueIndex("external_prompt_key_hash_uniq").on(
      table.externalKeyId,
      table.contentHash
    ),
  })
);

export type ExternalPrompt = typeof externalPrompt.$inferSelect;
export type NewExternalPrompt = typeof externalPrompt.$inferInsert;

// ============================================
// 产品配件变体表 (ProductAccessoryVariant) — 2026-10-18 v1.6.0
// ============================================
//
// 用途：每个 (productTypeCode, accessoryCode) 下挂一组变体 —— 例如
// R + leather 挂 5 色（棕/黑/红/白/原色），R + braided_rope 挂 8 色，
// M + glass_cover 挂 3 个尺寸。供 /api/image-gen/products 接口暴露给
// 小程序 / 网页端做配置 UI；价格按 priceDeltaCents 累加。
//
// 与硬编码字典的关系：
// - 硬编码字典（PRODUCT_TYPES / ACCESSORIES）存「哪些产品码 + 哪些配件
//   code」是合法组合 —— 应用层校验用。
// - 本表存「配件 code 下面挂哪些变体」—— UI 渲染 + 价差展示用。
// - 无变体的配件（pvc / bracket / metal / magnet）不在本表里，调用方按
//   「variants: []」语义处理。
//
// 设计要点：
// - (productTypeCode, accessoryCode, variantCode) 复合 unique 防重复 seed
// - isActive=false 用于软下架某个变体（不删行）
// - swatch 可空 —— 尺寸类变体（如 glass_4）无颜色 hex
// - sortOrder 用于 UI 顺序展示
// - 不加 DB FK（productTypeCode / accessoryCode 都是 string code，与
//   现有 productEffect.productTypeCode / allowedAccessories JSON 列模式
//   一致）
//
export const productAccessoryVariant = pgTable(
  "product_accessory_variant",
  {
    id: text("id").primaryKey(),
    /** 产品码（R / A / P / RM / LB / M），与 PRODUCT_TYPES.code 对齐 */
    productTypeCode: text("product_type_code").notNull(),
    /** 配件 code（leather / braided_rope / glass_cover 等），与 ACCESSORIES 对齐 */
    accessoryCode: text("accessory_code").notNull(),
    /** 变体 code，如 "leather_brown" / "rope_red" / "glass_4" */
    variantCode: text("variant_code").notNull(),
    /** 中文名 */
    name: text("name").notNull(),
    /** 英文名 */
    nameEn: text("name_en").notNull(),
    /** 颜色 hex（如 "#C0392B"），尺寸类变体可空 */
    swatch: text("swatch"),
    /** 加价（分）；0 = 不加价 */
    priceDeltaCents: integer("price_delta_cents").notNull().default(0),
    /**
     * 适用尺寸（cm）—— JSON 数组字符串：`"[]"` = 全部适用，`"[4]"` = 只配 4cm
     *
     * 2026-11-14：这一列原先**只存在于代码常量**
     * （`src/features/gpt-image/lib/product-accessory-variants.ts` 的
     * `appliesToSizesCm`），但 `src/features/storefront/lib/pricing.ts` 和
     * `custom-workshop.tsx` **都在读它**（玻璃罩 4cm 罩只配 4cm 主体）
     * ⇒ DB 里没有它，后台就配不了「这个变体只适用于这些尺寸」。
     *
     * 存**字符串**而不是 integer[] —— 跟仓库里其它 JSON 列
     * （`allowedSizes` / `allowedAccessories`）一个口径，读的时候
     * `parseJsonStringArray` 解析。
     */
    appliesToSizesCm: text("applies_to_sizes_cm").notNull().default("[]"),
    /** UI 排序；asc */
    sortOrder: integer("sort_order").notNull().default(0),
    /** 软下架（false = 隐藏） */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 同 (productTypeCode, accessoryCode, variantCode) 唯一
    uniqueIndex("pav_uniq_idx").on(
      t.productTypeCode,
      t.accessoryCode,
      t.variantCode
    ),
    // 路由层按 (productTypeCode, accessoryCode, isActive) 查，加速
    index("pav_lookup_idx").on(t.productTypeCode, t.accessoryCode, t.isActive),
    // 2026-11-14：variantCode **全局唯一**
    //
    // 商城是拿 `acc_${variantCode}` 当键的（`price-source.ts` /
    // `mock-catalog.ts`）⇒ 同一个 variantCode 出现在两个型号下，加价就变成
    // 「取到哪个算哪个」—— 而且**不报错**，只在对账时炸。
    //
    // ⚠️ 迁移脚本（`scripts/apply-catalog-dictionary-schema.ts`）建这个索引
    // **之前**会先查一遍有没有重复，有就**打印出来并中止**，不硬加。
    uniqueIndex("pav_variant_code_uniq_idx").on(t.variantCode),
  ]
);

export type ProductAccessoryVariantRow =
  typeof productAccessoryVariant.$inferSelect;
export type NewProductAccessoryVariantRow =
  typeof productAccessoryVariant.$inferInsert;

// ============================================================================
//  商品目录（2026-10-21）
//
//  背景：/api/image-gen/products 原本的商品资料（名称 / 描述 / 封面 / 基础价）
//  全部来自 product-catalog.ts 的硬编码常量 PRODUCT_META / BASE_PRICE_CENTS，
//  运营改价要发版。现在搬到 DB，由 /admin/products 管理。
//
//  与 productAccessoryVariant 的分工：
//  - product_accessory_variant = 「某产品的某配件有哪些颜色/尺寸变体」
//    （偏 AI 生图的规格枚举）
//  - product_variant          = 「可售 SKU」，带绝对价 + 上下架
//    （偏 commerce）
//  两者共用 productTypeCode 作为外键语义，都是 code 字符串，不加 DB FK。
//
//  设计要点：
//  - 主键复用 productTypeCode（R / A / P / RM / LB / M），与 productEffect
//    .productTypeCode、product_accessory_variant.product_type_code 天然对齐，
//    不再引入中间层 id 映射
//  - 金额统一「分」，与 productEffect.price / promptTemplate.price 一致
//  - status=inactive = 整个产品从对外接口下线；productVariant.isActive=false
//    = 单个 SKU 下架（软删，不丢行）
//  - 新增 code 目前仍需改 product-catalog.ts 的 PRODUCT_TYPES（尺寸 / 配件
//    清单还是代码常量），但资料和价格不再需要发版
// ============================================================================

/**
 * 商品主表
 */
export const product = pgTable(
  "product",
  {
    /** 产品码（R / A / P / RM / LB / M），= productTypeCode */
    code: text("code").primaryKey(),
    /** 中文名（对外 displayName） */
    name: text("name").notNull(),
    /** 英文名 */
    nameEn: text("name_en").notNull().default(""),
    /** 分类（keychain / figure / magnet，对齐 ProductCategory） */
    category: text("category").notNull().default("keychain"),
    /** 商品描述（对外 description） */
    description: text("description").notNull().default(""),
    /** 封面图 URL；空字符串时对外接口回退到首个模板的封面 */
    coverUrl: text("cover_url").notNull().default(""),
    /** 基础价（分）；对外 ProductCapability.basePriceCents */
    basePriceCents: integer("base_price_cents").notNull().default(0),
    /** 交期（天），对外商品卡展示 */
    leadTimeDays: integer("lead_time_days").notNull().default(7),
    /** 主题色（hex），营销页卡片用 */
    accent: text("accent").notNull().default(""),
    /**
     * 款式（2026-12-21）：全身手办 / 半身胸像 / 全身钥匙扣 / 半身钥匙扣
     *
     * 取值见 `src/features/image-gen/lib/product-style.ts` 的
     * `PRODUCT_STYLE_KINDS`。空串 =「未设置」——
     * 早期商品（钥匙扣 / 冰箱贴 / 相框）本来就没有这个维度。
     */
    styleKind: text("style_kind").notNull().default(""),
    /**
     * 画风（2026-12-21）：写实 / Q版
     *
     * 取值见 `PRODUCT_ART_STYLES`。空串 =「未设置」。
     */
    artStyle: text("art_style").notNull().default(""),
    /**
     * 主题（2026-12-21）：普通（默认）/ 生日 / 职业 / 毕业 / 婚礼 / 新年 / 圣诞节 / 搞怪
     *
     * 取值见 `PRODUCT_THEMES`。
     */
    theme: text("theme").notNull().default("normal"),
    /**
     * 构图类型（2026-12-21）：单人（默认）/ 双人 / 人宠
     *
     * 取值见 `PRODUCT_COMPOSITIONS`。
     */
    composition: text("composition").notNull().default("single"),
    /**
     * 关联效果模板（2026-12-21）：= product_effect.id（maskId）
     *
     * 效果模板自己再关联一个提示词模板（`product_effect.prompt_template_id`），
     * 所以这一列等于「这个商品用哪套 效果模板 → 提示词模板」。
     *
     * 不加 DB FK —— 与 `product_effect.prompt_template_id` 一致，
     * 引用合法性在应用层校验（避免删模板时被 FK 锁死）。
     */
    effectTemplateId: text("effect_template_id"),
    /** active = 上架；inactive = 整个产品从对外接口下线 */
    status: text("status", { enum: ["active", "inactive"] })
      .notNull()
      .default("active"),
    /** UI 排序；asc */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => ({
    statusIdx: index("product_status_idx").on(t.status),
  })
);

export type ProductRow = typeof product.$inferSelect;
export type NewProductRow = typeof product.$inferInsert;

/**
 * 可售 SKU 变体
 *
 * 四元组 (productCode, sizeCode, accessoryCode, variantCode) 唯一。
 * 由 seed-products.ts 按 PRODUCT_TYPES.sizes × accessories ×
 * product_accessory_variant 笛卡尔积生成，运营在 /admin/products/[code] 改价。
 */
export const productVariant = pgTable(
  "product_variant",
  {
    id: text("id").primaryKey(),
    /** 商品码，= product.code */
    productCode: text("product_code").notNull(),
    /** SKU 编码，如 "R-6-LEATHER-BROWN"；无配件的段用 "N-A" */
    sku: text("sku").notNull(),
    /** 尺寸 code（"6"），无尺寸概念时用 "N-A" */
    sizeCode: text("size_code").notNull(),
    /** 配件 code（leather / braided_rope …），无配件时用 "N-A" */
    accessoryCode: text("accessory_code").notNull(),
    /** 配件下的具体变体 code（leather_brown …），无变体时用 "N-A" */
    variantCode: text("variant_code").notNull(),
    /** 绝对价（分），不是价差 */
    priceCents: integer("price_cents").notNull(),
    /**
     * Sellbase 侧的变体 id（uuid）
     *
     * 2026-11-04：由 `scripts/sync-sellbase-catalog.ts` 写入（目录同步时
     * 拿到的 Sellbase variant id 回填）。
     *
     * 这一列在 Sellbase 集成里的角色是**载体**：建单时每行商品都要填一个
     * 合法的 `variant_id`，但真正的价格永远走 `items[].unit_price_amount`
     * （本仓库算出来的价）。Sellbase 那边只拿这个 id 当「这单是哪个商品」
     * 的标签用。
     *
     * NULL = 还没同步过 —— 建单时会报错提示先跑同步脚本。
     */
    sellbaseVariantId: text("sellbase_variant_id"),
    /** 软下架（false = 不进对外接口） */
    isActive: boolean("is_active").notNull().default(true),
    /** UI 排序；asc */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("product_variant_uniq_idx").on(
      t.productCode,
      t.sizeCode,
      t.accessoryCode,
      t.variantCode
    ),
    // 接口层按 productCode + isActive 查
    index("product_variant_lookup_idx").on(t.productCode, t.isActive),
    // SKU 全局唯一（防手工改坏编码）
    uniqueIndex("product_variant_sku_uniq_idx").on(t.sku),
  ]
);

export type ProductVariantRow = typeof productVariant.$inferSelect;
export type NewProductVariantRow = typeof productVariant.$inferInsert;

/**
 * 商品 → 淘宝链接(2026-11-17)
 *
 * ## 为什么单独一张表,不挂在 `product` 上
 *
 * `product` 表是**型号**级的(6 行:R / A / P / RM / LB / M),而商城卖的是
 * **12 件设计**(4 钥匙扣 + 4 手办 + 4 冰箱贴)—— 一件设计挂在某个型号下面。
 * ⇒ 一个型号对应 1~4 件设计,淘宝那边**每个设计一个链接** ⇒ 挂型号上必然
 * 对不上(买家点了会落到别的设计)。
 *
 * ⇒ 这张表按 **handle**(商城那件设计的 id,`mock-catalog.ts` 的 `SEEDS[].handle`)
 * 存 —— 跟 `storefront_order_item.product_handle` / `sku` 是同一个字符串。
 *
 * ## 这张表干什么
 *
 * 买家在结算页选「淘宝下单」⇒ 跳到这件设计对应的淘宝商品页 ⇒ 在淘宝付款。
 * 工作室在淘宝后台看到钱到了,再回本仓库把那一单**手工标成已收款**
 * (见 `storefront_order.external_paid_cents`)。
 *
 * ## 为什么是「普通淘宝链接」而不是淘宝客
 *
 * 普通 `item.taobao.com/item.htm?id=…` 链接**不是淘宝客** ⇒ 没有佣金、
 * 没有归因期、不受《推广者管理规范》约束 ⇒ 不需要推广位 / PID。
 * 反过来说:**这一行摆着自己的微信号 / 二维码就是「诱导第三方」**
 * (淘宝 2025-06-09 版罚则 A2~A6 + ¥1000 违约金)—— 页面里不放。
 */
export const productTaobaoLink = pgTable(
  "product_taobao_link",
  {
    id: text("id").primaryKey(),
    /**
     * 商城那件设计的 handle(主键)
     *
     * = `mock-catalog.ts` 的 `SEEDS[].handle`,也等于
     * `storefront_order_item.product_handle`。
     */
    productHandle: text("product_handle").notNull(),
    /**
     * 淘宝商品链接
     *
     * 收 `https://item.taobao.com/item.htm?id=…` / `https://detail.tmall.com/…`
     * 这类形状。**校验在服务端**(域名必须是 taobao / tmall),
     * 见 `src/features/taobao/lib/taobao-link.ts`。
     */
    url: text("url").notNull(),
    /** 淘宝商品 id —— 从链接里抠出来的,方便工作室肉眼核对 */
    itemId: text("item_id"),
    /** 备注(工作室自己看的,比如「这是改过的链接」) */
    note: text("note"),
    /**
     * 「本站尺寸 id → 淘宝 skuId」的映射(2026-11-18)
     *
     * 淘宝那边卖的是**具体规格**(skuId),本站卖的是**尺寸**(4cm / 6cm …)——
     * 两边不是一套编号 ⇒ 工作室在后台按尺寸填淘宝的 skuId,跳过去时才能
     * **预选好规格**。
     *
     * 键 = 本站的尺寸 id(`size_R_4` 那种),值 = 淘宝的 skuId(纯数字)。
     * 空对象 = 没配 ⇒ 跳过去只带「商品 + 数量」,规格由买家自己挑。
     *
     * 归一化和校验在 `features/taobao/lib/taobao-order-link.ts`
     * (`checkTaobaoSkuMap()`)—— **纯函数**,前端和服务端用同一份。
     */
    skuMap: json("sku_map")
      .$type<Record<string, string>>()
      .notNull()
      .default({}),
    /**
     * 「直接下单」开关(2026-11-18)
     *
     * 开(默认)= 跳到淘宝的**下单确认页**(`buyParam` 带商品 + 数量 + 规格),
     * 买家不用自己点「立即购买」;关 = 跳到普通的商品页,买家自己从头来。
     *
     * ⚠️ **默认是开的** —— 工作室报的是「用户跳到淘宝后没有自动创建订单」,
     * 跑完迁移就自动修好了。关掉它 = 退回老行为(后台每条链接都有这颗开关,
     * 一键切回)。
     */
    directOrder: boolean("direct_order").notNull().default(true),
    /**
     * 停用而不是删
     *
     * 停用之后这个设计**不再能选淘宝下单** —— 链接留着,历史单还能查。
     */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 一个设计一条链接
    uniqueIndex("product_taobao_link_handle_uniq_idx").on(t.productHandle),
    // 结算时按 handle 查「这个设计能不能走淘宝」
    index("product_taobao_link_active_idx").on(t.productHandle, t.isActive),
  ]
);

export type ProductTaobaoLinkRow = typeof productTaobaoLink.$inferSelect;
export type NewProductTaobaoLinkRow = typeof productTaobaoLink.$inferInsert;

/**
 * 商城「设计级」商品资料(2026-12-08)
 *
 * ## 为什么要有这张表
 *
 * 后台一直管的只有 `product` 表(**6 个型号**:R / A / P / RM / LB / M),
 * 而商城卖的是**12 件设计**(4 钥匙扣 + 4 手办 + 4 冰箱贴)。荣号级的
 * `name` / `description` / `cover_url` 盖到设计级上会把 4 件设计变成同一张图 /
 * 同一段文案(`applyCatalogConfig()` 因此**刻意不盖**这几个字段)⇒ 工作室在
 * 后台改了型号的封面,商城那几件设计**纹丝不动** —— 工作室报的
 * 「商城产品没有使用后台管理的对应商品」就是这么来的。
 *
 * ⇒ 这张表按 **handle** 存**设计级**的资料(`mock-catalog.ts` 的
 * `SEEDS[].handle`,也是 `storefront_order_item.product_handle` 那个字符串)。
 *
 * ## 每一列都可空 —— null = 用代码常量
 *
 * **不播种**(迁移脚本一行都不写)⇒ 跑完迁移线上行为一个字节都不变。
 * 工作室第一次在后台保存某个字段,那一列才有值;没配的列一律回退到
 * `mock-catalog.ts` 的代码常量。**逐字段兜底**,不是整行兜底。
 *
 * ## 为什么 key 是 handle 而不是 id
 *
 * 商城那 12 件设计的**唯一稳定标识**就是 handle(URL 里也是它)。用一个
 * 自增 / nanoid 的 id 当主键,后台跟代码里的 12 件设计就对不上了。
 */
export const storefrontDesign = pgTable(
  "storefront_design",
  {
    /**
     * 商城那件设计的 handle(主键)
     *
     * = `mock-catalog.ts` 的 `SEEDS[].handle`,
     * = `storefront_order_item.product_handle`。
     */
    handle: text("handle").primaryKey(),
    /** 设计标题(中文)—— null = 用代码常量 */
    title: text("title"),
    /** 设计标题(英文)—— null = 用代码常量 */
    titleEn: text("title_en"),
    /** 副标题(中文)—— null = 用代码常量 */
    subtitle: text("subtitle"),
    /** 副标题(英文)—— null = 用代码常量 */
    subtitleEn: text("subtitle_en"),
    /** 详情描述 —— null = 用代码常量 */
    description: text("description"),
    /** 主图(网格里的封面图)—— null = 用代码常量 */
    thumbnail: text("thumbnail"),
    /**
     * 渲染前原图(定制流程的 cover)—— null = 用代码常量
     *
     * 对应 `StorefrontProduct.originalPhoto`(种子里的 `cover`)。
     */
    coverUrl: text("cover_url"),
    /** gallery 图列表 —— null = 用代码常量 */
    images: json("images").$type<string[] | null>(),
    /** 徽章(New / Best Seller / Limited)—— null = 用代码常量 */
    badge: text("badge"),
    /** 制作天数 —— null = 用代码常量 */
    leadTimeDays: integer("lead_time_days"),
    /**
     * 设计级上架开关
     *
     * - `null` = 没配 ⇒ **上架**(回退代码默认)
     * - `true` = 上架
     * - `false` = **下架** ⇒ 这件设计从商城消失(型号级 `product.status` 之外
     *   多一层更细的闸门)
     */
    isActive: boolean("is_active"),
    /**
     * 设计级排序 —— **系列之内**的先后
     *
     * 系列之间的顺序仍然是 `WJP_SERIES` 代码常量(那是营销资产,后台管不了)。
     * null = 没配 ⇒ 排在配过的后面(同组内保持代码原序)。
     */
    sortOrder: integer("sort_order"),
    /**
     * 生图定制用的 maskId（= `product_effect.id`，2026-12-08）
     *
     * 定制生成时按它去取对应的**提示词模板**（`product_effect.promptTemplateId`
     * → `prompt_template.prompt`）。null = 不指定（用商品自带的 AI 风格 prompt）。
     */
    maskId: text("mask_id"),
    /**
     * 逐风格的**效果模板**：`{ [styleId]: maskId }`（2026-12-08）
     *
     * 手办有「写实 / Q版」等风格，每个风格对应不同的提示词 ⇒ 分别配效果模板。
     * null = 没配（用商品级 `maskId` 或旧的 AI 风格 prompt）。
     */
    styleMasks: json("style_masks").$type<Record<string, string> | null>(),
    /**
     * 设计级的**风格列表**（2026-12-09）
     *
     * 每件商品有自己的风格：`[{ id, name?, surchargeCents?, maskId? }]`，
     * **数组顺序 = 商城展示顺序**（2026-12-09 改成**自由填写**）。
     *
     * - `id` = 稳定标识（自定义风格 `sty_…`；老数据 = 字典 id）。
     * - `name` / `surchargeCents` = 后台自己填的**显示名 + 加价** ——
     *   结算按这里算钱，不再依赖全局字典。
     * - `maskId` = 这个风格用哪个效果模板（`product_effect.id`）；
     *   空 = 用设计级默认 `maskId`。
     * - null / 空数组 = 没配 ⇒ 用全局默认风格列表（所有设计同一套）。
     */
    styles: json("styles").$type<
      | {
          /** 稳定 id（自定义风格 `sty_…`；老数据 = 字典 id） */
          id?: string | null;
          /** 老字段（2026-12-08）：字典 id */
          styleId?: string | null;
          name?: string | null;
          nameEn?: string | null;
          /** 加价（分）—— 结算按它算钱 */
          surchargeCents?: number | null;
          maskId?: string | null;
          /**
           * 类型归属（2026-12-22）—— `single` / `couple` / `human_pet` / `pet_only`
           *
           * 手办商品里「类型」是**商品内的选择项**，前端按这一维把风格分组。
           * 空 = 没有类型归属（老数据 / 非手办商品）。
           */
          figureType?: string | null;
        }[]
      | null
    >(),
    /**
     * 商品详情图文块（2026-12-25）
     *
     * 每件商品自己的详情图文区：`[{ image, title?, description? }]`，
     * **数组顺序 = 详情页展示顺序**。null / 空数组 = 没配（不显示详情图文区）。
     */
    detailBlocks: json("detail_blocks").$type<
      | {
          image?: string | null;
          title?: string | null;
          description?: string | null;
        }[]
      | null
    >(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 目录里按上架状态过滤
    index("storefront_design_active_idx").on(t.isActive),
  ]
);

export type StorefrontDesignRow = typeof storefrontDesign.$inferSelect;
export type NewStorefrontDesignRow = typeof storefrontDesign.$inferInsert;

// ============================================================================
//  商品目录字典（2026-11-14）
//
//  背景：尺寸清单、配件清单、配件归属、配件变体的「适用尺寸」原先全在
//  代码常量里（`src/features/gpt-image/lib/product-catalog.ts` 的
//  `PRODUCT_TYPES` / `ACCESSORY_META`、
//  `src/features/image-gen/lib/product-accessory-variants.ts` 的
//  `appliesToSizesCm`）⇒ 工作室在后台**改不了**、也**加不了新 SKU**。
//
//  这一组三张表把那份字典搬进 DB。
//
//  ## 尺寸加价为什么必须**显式存**
//
//  今天的尺寸加价是**位置算**出来的：`idx * 500`（第一档 +0、第二档 +¥5 …），
//  而且散在**四个地方**各算一遍：
//  - `src/features/storefront/lib/mock-catalog.ts`（商城显示）
//  - `src/features/image-gen/lib/product-variant-sku.ts` ×2（生成 / 重算）
//  - `src/features/image-gen/lib/product-capability.ts`（对外商品接口）
//
//  ⇒ **在尺寸数组中间插一档，后面每一档的价会静默全变**（而且商城显示的价
//  跟 SKU 表里真实的价会对不上）。
//  ⇒ DB 里存**显式的 `priceDeltaCents`**，四个地方统一读它。
//
//  ## 逐型号兜底
//
//  某个型号在 DB 有行 ⇒ 用 DB 的；没有 ⇒ 用代码常量兜底（行为一个字节不变）。
//  **逐型号**兜底，不是整份兜底 —— 后台只配了 R，不该把 M 也拖下水。
//
//  ## 为什么 `product_accessory_option` 不能省
//
//  `metal` / `magnet` / `bracket` / `stand` 这些配件**没有任何**
//  `product_accessory_variant` 行（它们不是「有变体的配件」）⇒ 从变体表
//  反推不出「哪个型号能配哪些配件」⇒ 必须单独一张表。
// ============================================================================

/**
 * 尺寸字典 —— **显式加价**
 *
 * 一行 = 「某个型号下的某个尺寸档」，带**绝对加价**（分）。
 */
export const productSize = pgTable(
  "product_size",
  {
    id: text("id").primaryKey(),
    /** 产品码（R / A / P / RM / LB / M），= product.code */
    productTypeCode: text("product_type_code").notNull(),
    /** 尺寸 code（"4" / "6" / "11" …） */
    sizeCode: text("size_code").notNull(),
    /**
     * 加价（分）—— **显式值**，不是下标算出来的
     *
     * 0 = 不加价。改动它 ⇒ 对应型号的 SKU 绝对价要重算。
     */
    priceDeltaCents: integer("price_delta_cents").notNull().default(0),
    /** UI 排序；asc */
    sortOrder: integer("sort_order").notNull().default(0),
    /** 软下架（false = 不进对外接口） */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 同 (productTypeCode, sizeCode) 唯一
    uniqueIndex("product_size_uniq_idx").on(t.productTypeCode, t.sizeCode),
    // 读字典按 (productTypeCode, isActive, sortOrder) 查
    index("product_size_lookup_idx").on(
      t.productTypeCode,
      t.isActive,
      t.sortOrder
    ),
  ]
);

export type ProductSizeRow = typeof productSize.$inferSelect;
export type NewProductSizeRow = typeof productSize.$inferInsert;

/**
 * 配件字典 —— 取代代码常量 `ACCESSORY_META`
 *
 * 一行 = 一个配件（leather / metal / magnet / …），带中英名 + 分类。
 */
export const productAccessory = pgTable(
  "product_accessory",
  {
    /** 配件 code（leather / braided_rope / glass_cover …） */
    code: text("code").primaryKey(),
    /** 中文名 */
    name: text("name").notNull(),
    /** 英文名 */
    nameEn: text("name_en").notNull().default(""),
    /**
     * 分类：material / protection / mount / decor
     *
     * 对齐 `ACCESSORY_META[].category`，跟
     * `src/db/image-gen-types.ts` 的 `AccessoryCategory` 一个口径。
     */
    category: text("category").notNull().default("material"),
    /** UI 排序；asc */
    sortOrder: integer("sort_order").notNull().default(0),
    /** 软下架（false = 不进对外接口） */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [index("product_accessory_lookup_idx").on(t.isActive, t.sortOrder)]
);

export type ProductAccessoryRow = typeof productAccessory.$inferSelect;
export type NewProductAccessoryRow = typeof productAccessory.$inferInsert;

/**
 * 配件归属 —— 「哪个型号能配哪些配件」
 *
 * 取代代码常量 `PRODUCT_TYPES[].accessories`。
 */
export const productAccessoryOption = pgTable(
  "product_accessory_option",
  {
    id: text("id").primaryKey(),
    /** 产品码，= product.code */
    productTypeCode: text("product_type_code").notNull(),
    /** 配件 code，= product_accessory.code */
    accessoryCode: text("accessory_code").notNull(),
    /** UI 排序；asc */
    sortOrder: integer("sort_order").notNull().default(0),
    /** 软下架（false = 不进对外接口） */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 同 (productTypeCode, accessoryCode) 唯一
    uniqueIndex("product_accessory_option_uniq_idx").on(
      t.productTypeCode,
      t.accessoryCode
    ),
    index("product_accessory_option_lookup_idx").on(
      t.productTypeCode,
      t.isActive,
      t.sortOrder
    ),
  ]
);

export type ProductAccessoryOptionRow =
  typeof productAccessoryOption.$inferSelect;
export type NewProductAccessoryOptionRow =
  typeof productAccessoryOption.$inferInsert;

// ============================================
// 打印服务订单 (PrintOrder)
// ============================================

/**
 * 打印订单状态
 *
 * - PENDING       —— 用户刚下单,待工作室确认(确认前报价可能因人工复核调整)
 * - CONFIRMED     —— 工作室已确认报价与工期
 * - IN_PRODUCTION —— 生产中
 * - SHIPPED       —— 已发货
 * - COMPLETED     —— 已签收
 * - CANCELLED     —— 已取消
 */
export const printOrderStatusEnum = pgEnum("print_order_status", [
  "PENDING",
  "CONFIRMED",
  "IN_PRODUCTION",
  "SHIPPED",
  "COMPLETED",
  "CANCELLED",
]);

/**
 * 收货地址(快照)
 *
 * 地址簿本身在 `address` 表(用户可维护),但订单里存的是**当时的快照** ——
 * 用户后来改地址簿,历史工单的收货地址不该跟着变。
 *
 * 字段跟国内快递单一致:省 / 市 / 区 / 详细地址。
 */
export interface ShippingAddressSnapshot {
  /** 收件人 */
  recipientName: string;
  /** 手机号 */
  phone: string;
  /** 省 / 直辖市 */
  province: string;
  /** 市 */
  city: string;
  /** 区 / 县 */
  district: string;
  /** 详细地址(街道门牌) */
  detail: string;
}

/**
 * 打印服务订单(克重报价 → 下单)
 *
 * ## 这张表为什么在本仓库而不是 Sellbase
 *
 * Sellbase 管的是「成品商品」的购物车 / 订单 / 支付:价格来自 SKU 目录,买什么
 * 是确定的。而打印服务是**来料加工**——用户自带 3D 模型,按克重计价,SKU 目录
 * 里没有对应商品,Sellbase 的 variant 模型套不上(没有对应的 variant 可填)。
 * 所以这条链路在自己的表里落一份「工单」:模型文件 + 几何 + 克重 + 报价明细。
 *
 * ## 支付
 *
 * 2026-11-04:工单接上了 Sellbase 收银台 —— 建单时在 Sellbase 侧建一个
 * 「打印服务」载体变体的订单(价格用 `unit_price_amount` 覆盖),拿回支付链接,
 * 钱由 Stripe 收,状态由 webhook 回写到本表。
 *
 * 但**工单的详情仍然只存在本仓库** —— Sellbase 那边只有一个壳(一行载体变体
 * + 一个金额 + 一个备注)。工作室要看克重、几何、模型文件,还是看这张表。
 *
 * 线下收款(工作室转账)也能走:`payment_channel = "offline"`,后台「标记已收款」。
 * 这种单**不建** Sellbase 订单 —— 建了会让两边的订单数对不上。
 *
 * ## 金额单位
 *
 * 全部用**分**(integer),跟 `product.basePriceCents` / `product_variant.priceCents`
 * 一致。克重用 numeric(浮点克重四舍五入到分会有累积误差)。
 *
 * ## 订单归属
 *
 * 2026-11-01:改成**登录后下单** —— 每张工单都挂在 `user_id` 下,用户在自己的
 * dashboard 页看进度。之前是匿名下单 + 订单号/令牌双因子查单,订单不归属任何人,
 * 换设备就查不到,工作室也没法从工单回到客户。
 */
export const printOrder = pgTable(
  "print_order",
  {
    id: text("id").primaryKey(),
    /** 业务订单号,用户可见,如 "PO-20261101-3F7K2A" */
    orderNo: text("order_no").notNull().unique(),
    /**
     * 下单人 —— 订单挂在账号名下
     *
     * 删账号时工单一并删掉(onDelete cascade):工单是这次交易的从属记录,
     * 主体没了它就没有意义了。
     */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /**
     * **建单幂等键**(2026-11-16)
     *
     * 内容哈希 —— 哈希的是「除了上传产物以外的一切下单意图」
     * (见 `src/features/print-quote/lib/idempotency.ts`)。
     *
     * ## 为什么要有这一列
     *
     * 重复提交会建出**两张工单**,两张各有各的付款入口 ⇒ **用户可能付两次钱**。
     * 客户端那道软闸(禁用按钮 + 限流 3 次/分钟)挡不住(网络卡了重试 / 双击)。
     *
     * ⇒ 服务端按 `(user_id, idempotency_key)` 查:命中 ⇒ 直接返回**第一次建的
     * 那张单**(不重复发邮件、不重复记用券、不重建微信 Native 会话)。
     *
     * ## 为什么是**可空**
     *
     * - **老单没有这一列** —— 迁移脚本**不播种任何一行**(跑完线上行为一个字节
     *   都不变)
     * - PostgreSQL 的唯一索引里 **NULL 互不相同** ⇒ 老的 `NULL` 行**不受**
     *   新索引约束 ⇒ 加索引不会因为历史数据而失败
     * - `null` 也表示「这一单不是走幂等建起来的」(比如旧路从商城结账带出来的)
     *
     * ## 按用户隔离
     *
     * 键是内容哈希 ⇒ **两个不同的用户**算出同一份意图会得到**同一把键** ⇒
     * 索引必须是 `(user_id, idempotency_key)` 复合的,不能只索引键本身。
     */
    idempotencyKey: text("idempotency_key"),
    status: printOrderStatusEnum("status").notNull().default("PENDING"),
    /** 模型文件名(用户上传时的原名) */
    modelFileName: text("model_file_name").notNull(),
    /** 模型文件在 R2 上的永久 URL —— 工作室按这个链接取件 */
    modelUrl: text("model_url").notNull(),
    /** 模型文件字节数 */
    modelSizeBytes: integer("model_size_bytes"),
    // ---- 几何(客户端解析 + 尺寸调整后的结果)----
    /** 体积 cm³ */
    volumeCM3: numeric("volume_cm3", { precision: 12, scale: 4 }).notNull(),
    /** 表面积 cm² */
    surfaceAreaCM2: numeric("surface_area_cm2", {
      precision: 12,
      scale: 4,
    }).notNull(),
    /** 成品尺寸 mm:X=长 Y=宽 Z=高 */
    dimX: numeric("dim_x", { precision: 12, scale: 3 }).notNull(),
    dimY: numeric("dim_y", { precision: 12, scale: 3 }).notNull(),
    dimZ: numeric("dim_z", { precision: 12, scale: 3 }).notNull(),
    // ---- 克重 ----
    /** 耗材克重 g */
    materialWeightG: numeric("material_weight_g", {
      precision: 12,
      scale: 3,
    }).notNull(),
    /** 支撑克重 g(未跑智能摆盘时为 null) */
    supportWeightG: numeric("support_weight_g", { precision: 12, scale: 3 }),
    /**
     * 打印件数(2026-11-17)
     *
     * 工作室的原话:「同一模型打印多件」—— 同一个模型一次印多件。
     *
     * **下面这一整套克重和钱都是整单的**(已经乘过件数):
     * `material_weight_g` / `support_weight_g` / `weight_fee_cents` /
     * `varnish_fee_cents` / `support_fee_cents`。
     *
     * 界面上的「克重」和「克重费」必须对得上 —— 一边单件一边整单会被误解。
     * 运费**不乘件数**(工作室原话「运费按单收取」)。
     */
    quantity: integer("quantity").notNull().default(1),
    // ---- 报价(分)----
    /** 材料密度 g/cm³,下单时的取值(留档,防止日后改参数对不上账) */
    materialDensity: numeric("material_density", {
      precision: 8,
      scale: 4,
    }).notNull(),
    /** 单价 分/g */
    unitPriceCentsPerGram: integer("unit_price_cents_per_gram").notNull(),
    /** 克重费 = 克重 × 单价 */
    weightFeeCents: integer("weight_fee_cents").notNull(),
    /** 光油 / 后处理固定费 */
    varnishFeeCents: integer("varnish_fee_cents").notNull(),
    /** 超出 1:1 阈值的支撑加价 */
    supportFeeCents: integer("support_fee_cents").notNull(),
    /**
     * 交期档位(2026-11-05)
     *
     * - standard —— 96 小时,不额外收费(默认值)
     * - express  —— 72 小时,按小计的 10% 加收
     * - urgent   —— 48 小时,按小计的 37% 加收
     *
     * 加价是**比例**不是固定金额 —— 比例见
     * `@mooncoda/print-tool-core/quote/delivery-tier.ts`。
     */
    deliveryTier: text("delivery_tier", {
      enum: ["standard", "express", "urgent"],
    })
      .notNull()
      .default("standard"),
    /** 交期加价(分)—— 按小计的比例收,标准档是 0 */
    deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
    /**
     * 配送方式(2026-11-17)
     *
     * - yto      —— 圆通快递(¥4,默认)
     * - standard —— 顺丰快递(¥18)
     * - cod      —— 到付(运费 ¥0,收件人付)
     *
     * ⚠️ **别把这一列跟 `delivery_tier` 混进同一个枚举** —— 交期档位管
     * 「多快发货」(按小计的**比例**加钱),配送方式管「怎么寄」(**按单收**
     * 绝对金额)。两个**正交的**轴,两列分开。
     */
    shippingOption: text("shipping_option", {
      enum: ["yto", "standard", "cod"],
    })
      .notNull()
      .default("yto"),
    /**
     * 运费(分)—— **按单收**,不乘件数
     *
     * 工作室的原话:「配送方式 运费按单收取」。
     *
     * ⚠️ **跟 `delivery_fee_cents`(交期加价)不是一回事** —— 一个是寄件费,
     * 一个是加急费。两个都存,因为是两个不同的概念、两个不同的钱。
     */
    shippingFeeCents: integer("shipping_fee_cents").notNull().default(0),
    /**
     * 优惠码(2026-11-08)
     *
     * 大写归一化后的码。下单那一刻**重新校验过**。
     */
    couponCode: text("coupon_code"),
    /**
     * 优惠码减掉的金额(分)—— 正数
     *
     * 打折基数是 `总报价 − 交期加价 − 运费`(交期加价是加急费、运费是寄件费,
     * 都不是货款,优惠不碰它们 —— 跟商城「运费不参与满减」一个口径)。
     */
    couponDiscountCents: integer("coupon_discount_cents").notNull().default(0),
    /**
     * 应付净额(分)
     *
     * ```
     * total_price_cents = weight_fee + varnish_fee + support_fee
     *                  + delivery_fee + shipping_fee - coupon_discount_cents
     * ```
     *
     * 上面五个费用列存的是**折前**的,这一列存的是**要收的**。
     *
     * **为什么不另加一列「应付」** —— 代码里有一堆地方把 `total_price_cents`
     * 当成「用户要付多少」显示(工单邮件 / 列表 / 详情页 / 后台)。要是同时
     * 存在两个金额列,任何一个读成折前总额,用户就会看到「邮件里写 ¥74.82、
     * 实际收 ¥69.82」—— 正是「逐分相等」要防的那种不一致。
     */
    totalPriceCents: integer("total_price_cents").notNull(),
    // ---- 联系方式 ----
    contactName: text("contact_name").notNull(),
    contactEmail: text("contact_email").notNull(),
    contactPhone: text("contact_phone"),
    /** 用户留言(材质、颜色、特殊要求…) */
    note: text("note"),
    /**
     * 订单语言 —— 决定这单的邮件通知用中文还是英文
     *
     * 落库而不是取「当前请求的 locale」:改状态的邮件是**工作室**触发的,
     * 那时请求 locale 是 admin 的语言,不是下单用户的语言。`user` 表又
     * 没有 locale 列可以反推,所以语言偏好钉在**订单**上 —— 用户之后
     * 改语言,不应该改写历史工单该用哪种语言通知。
     *
     * 默认 'zh':站点默认 locale 就是 zh,老订单(加列之前下的)也是中文单。
     */
    locale: text("locale").notNull().default("zh"),
    // ---- 支付(2026-11-04)----
    /**
     * 支付状态
     *
     * 枚举值跟 Sellbase 的 `payment_status` **同名**(小写),免一层映射表。
     *
     * - unpaid   —— 还没收到钱(刚建单 / 支付链接还没付)
     * - paid     —— 钱到账了(线上走 webhook,线下走后台「标记已收款」)
     * - refunded —— 退过款
     * - failed   —— 支付失败(Stripe 那边失败了)
     */
    paymentStatus: text("payment_status", {
      enum: ["unpaid", "paid", "refunded", "failed"],
    })
      .notNull()
      .default("unpaid"),
    /**
     * 收款渠道
     *
     * - wechat  —— 微信支付(Native 扫码)
     * - alipay  —— 支付宝(电脑网站支付)
     * - shopify —— Shopify 草稿订单的付款页
     * - stripe  —— 旧路:Sellbase + Stripe(**过渡期并行**,跑通新通道后拆)
     * - offline —— 线下转账,工作室后台手动标
     * - taobao  —— 淘宝下单(2026-11-17)—— **只有商城订单走这条路**;
     *   打印工单不走(它的规格没法在淘宝上表达)
     *
     * NULL = 还没开始收款(刚建单、支付通道那边还没建出订单)。
     */
    paymentChannel: text("payment_channel", {
      enum: ["wechat", "alipay", "shopify", "stripe", "offline", "taobao"],
    }),
    /**
     * Sellbase 订单 id —— webhook 反查用
     *
     * 唯一索引:webhook 会重投,靠这个唯一 + 「已是目标状态就 no-op」实现幂等,
     * 不另建去重表。
     */
    sellbaseOrderId: text("sellbase_order_id"),
    /**
     * 支付平台侧的订单号(2026-11-05)
     *
     * - 微信 —— `out_trade_no`(其实就是我们自己的订单号)
     * - 支付宝 —— `trade_no`
     * - Shopify —— 草稿单的 gid
     *
     * 跟 `sellbase_order_id` 分开:那条是旧路的,这条是新三个通道的。
     * 回调里认订单时先认这一列,认不到再走旧路。
     */
    providerOrderId: text("provider_order_id"),
    /**
     * 关联的商城订单(2026-11-05)
     *
     * 打印服务进了商城购物车之后,**一张 Sellbase 订单里可能同时有**
     * 「打印服务行」和「普通商品行」。而 `sellbase_order_id` 是唯一索引 ——
     * 同一张 Sellbase 订单不能挂到多条工单上。
     *
     * 所以走商城那条路的工单改挂**商城订单**:webhook 收到 `order.paid` →
     * 反查 `storefront_order` → 把 `storefront_order_id` 指向它的那些工单
     * 一并标 paid。走独立下单那条路的工单这一列是 null,仍然靠
     * `sellbase_order_id` 反查 —— 两条路互不干扰。
     */
    storefrontOrderId: text("storefront_order_id"),
    /** Stripe 支付链接(用户点「去支付」跳的就是它) */
    paymentUrl: text("payment_url"),
    /**
     * 微信扫码用的 `code_url`(2026-11-05)
     *
     * 微信 Native 的付款方式不是跳转,是**扫码** —— 二维码的内容就是这一列。
     * 存下来是为了用户从「我的订单」里还能再看到码(不用重新下单)。
     */
    paymentQrCodeUrl: text("payment_qr_code_url"),
    /** 收款时间 */
    paidAt: timestamp("paid_at"),
    /**
     * 收货地址**快照**
     *
     * 存快照而不是外键:地址是订单事实的一部分,用户后来改地址簿不该改写
     * 历史工单的收货地址。
     */
    shippingAddress: json(
      "shipping_address"
    ).$type<ShippingAddressSnapshot | null>(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("print_order_no_uniq_idx").on(t.orderNo),
    // 后台列表按状态 + 时间倒序翻页
    index("print_order_status_idx").on(t.status),
    index("print_order_created_at_idx").on(t.createdAt),
    // 用户侧「我的打印订单」按 user_id 过滤 + 时间倒序
    index("print_order_user_id_idx").on(t.userId),
    // webhook 按 sellbase_order_id 反查工单
    uniqueIndex("print_order_sellbase_order_id_uniq_idx").on(t.sellbaseOrderId),
    // 新的三个通道:回调按平台侧单号反查工单
    index("print_order_provider_order_id_idx").on(t.providerOrderId),
    // 走商城那条路的工单:webhook 标 paid 时按商城订单反查
    index("print_order_storefront_order_id_idx").on(t.storefrontOrderId),
    // 建单幂等:同一用户 + 同一把键 ⇒ 只允许一张工单(2026-11-16)
    //
    // ⚠️ 复合索引(带 `user_id`)—— 键是内容哈希,不同用户可能算出同一把
    // ⚠️ 老单那一列是 NULL —— PG 唯一索引里 NULL 互不相同 ⇒ 不受影响
    uniqueIndex("print_order_idempotency_key_uniq_idx").on(
      t.userId,
      t.idempotencyKey
    ),
  ]
);

export type PrintOrderRow = typeof printOrder.$inferSelect;
export type NewPrintOrderRow = typeof printOrder.$inferInsert;

/**
 * 工单事件的操作者
 *
 * - user   —— 用户下单 / 用户自己取消
 * - admin  —— 工作室改状态
 * - system —— 预留(自动超时取消之类),当前没有用到
 */
export const printOrderEventActorEnum = pgEnum("print_order_event_actor", [
  "user",
  "admin",
  "system",
]);

/**
 * 打印工单事件(时间线)
 *
 * 每一次状态变化写一行 —— 用户侧工单详情页按时间顺序渲染它,后台详情
 * 弹窗也看它。`print_order.status` 只记**当前**状态,记不住过程:用户问
 * 「我上周那单改到哪了」,光看当前值是答不上来的。
 *
 * ## 为什么单独一张表而不是在 print_order 上挂个 jsonb
 *
 * 时间线是**只追加**的:查的时候按 (order_id, created_at) 顺序读,写的时候
 * 只 INSERT。jsonb 数组每次改状态都要「读出来 → 改 → 写回去」,两笔并发
 * 的状态变更会互相覆盖。行式存储天然没这个问题。
 *
 * ## from_status 可空
 *
 * 创建事件没有「原状态」—— from_status = NULL,to_status = 'PENDING'。
 *
 * ## 系统句子不落库
 *
 * 库里只存**人工写的自由文本**(note)。「工作室把工单从待确认改成了已确认」
 * 这种句子由前端按 (actor, from, to) 用 i18n 现场渲染 —— 库里不存需要
 * 翻译的字符串,用户中途切语言,老事件也能正确显示。
 */
export const printOrderEvent = pgTable(
  "print_order_event",
  {
    id: text("id").primaryKey(),
    /**
     * 所属工单 —— 引用**内部主键**而不是 order_no
     *
     * 跟 `prompt_order_history.order_id` 一个口径:order_no 是给用户看的
     * 业务号(会被截图、会被转发),不适合当外键。
     */
    orderId: text("order_id")
      .notNull()
      .references(() => printOrder.id, { onDelete: "cascade" }),
    /** 原状态;创建事件为 null */
    fromStatus: printOrderStatusEnum("from_status"),
    /** 新状态 */
    toStatus: printOrderStatusEnum("to_status").notNull(),
    /** 谁改的 */
    actor: printOrderEventActorEnum("actor").notNull(),
    /** 人工备注;回退时必填 */
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 时间线读取模式:WHERE order_id = ? ORDER BY created_at —— 一条索引全覆盖
    index("print_order_event_order_created_idx").on(t.orderId, t.createdAt),
  ]
);

export type PrintOrderEventRow = typeof printOrderEvent.$inferSelect;
export type NewPrintOrderEventRow = typeof printOrderEvent.$inferInsert;

// ============================================
// 2026-11-06：打印定价后台（材料库 + 计价设置）
// ============================================
//
// 工作室要求「在后台设置克重的计算和计价、材料、计算逻辑」。改之前这些
// 口径全在代码 / 环境变量里：
//   - 密度 / 单价 / 后处理 / 支撑阈值 → `PRINT_*` 环境变量（quote-server.ts）
//   - 交期三档比例                     → `PRINT_DELIVERY_*_RATE` 环境变量
//   - 支撑几何参数（托底 / 留边）      → `support-shell.ts` 里的**常量**
//
// 现在搬进两张表：材料**多档**放一张表，计价设置是**单行**。
//
// ## 为什么**模型**材料的单价跟着材料走
//
// 「密度 1.2 的树脂，单价 450 分/g」是**同一个材料**的属性 —— 换一种树脂
// 密度和单价一起变。拆成两处就会漂移(密度改了单价忘了改)。所以配置行
// 只存「当前生效的是哪一档材料」，单价从材料行读。
//
// ## 为什么**支撑**的价在配置行上，不在材料行上
//
// 支撑的加价是一条**规则**，不是材料的每克价 —— 工作室说的是
// 「超过 1:1 的多的支撑按 0.5 元/g，1:2 的多的按 1 元/g」：同一卷支撑，
// 挂得越多单价越贵。所以整条规则(阈值 + 第一档上界 + 两档单价)都在
// 配置行上，材料行只管**密度**(支撑克重 = 支撑体积 × 支撑密度)。
//
// ## 为什么配置行是单行
//
// 打印服务只有一套定价口径(不像商城有多个商品各自定价)。单行 = 不用
// 「哪一行是当前行」这种判断,读的时候按 `id = "default"` 取。
// ============================================

/**
 * 打印材料库 —— 多档可选(2026-11-06)
 *
 * 一行 = 一种材料。模型材料(`kind = "model"`)和支撑材料
 * (`kind = "support"`)分开 —— 支撑是水溶性的(PVA/BVOH),跟模型树脂
 * 不是一种材料,密度也不一样。
 *
 * ## 停用而不是删
 *
 * `is_active = false` 是「这档不用了」。真删掉的话,引用过它的配置行会
 * 悬空 —— 配置行里的 `model_material_id` 找不到材料,报价就退回环境变量
 * 那条路,工作室会看到「我明明选了 X,怎么算出来是 Y」。
 */
export const printMaterial = pgTable(
  "print_material",
  {
    id: text("id").primaryKey(),
    /**
     * 稳定标识 —— 后台用它做「选哪一档」的引用,改名不影响引用
     *
     * 唯一。出厂预置是 `builtin-model` / `builtin-support`。
     */
    code: text("code").notNull(),
    /** 材料名 —— 后台列表显示,打印单上也显示(「材料:光敏树脂」) */
    name: text("name").notNull(),
    /**
     * 材料类别
     *
     * - `model`   —— 模型本体材料(树脂)。耗材克重按它的密度算。
     * - `support` —— 支撑材料。支撑克重按它的密度算。
     */
    kind: text("kind", { enum: ["model", "support"] }).notNull(),
    /** 密度 g/cm³ */
    density: numeric("density", { precision: 8, scale: 4 }).notNull(),
    /**
     * 单价 分/g
     *
     * **整数分** —— 全仓库的金额口径(`src/config/currency.ts` 是人民币)。
     * 450 = 4.5 元/g。
     *
     * **只有模型材料用得上** —— 支撑材料的加价走的是「分段规则」
     * (阈值 + 两档单价,在 `print_pricing_config` 上),不是材料的每克价。
     * 支撑材料行这里留 null。
     */
    unitPriceCentsPerGram: integer("unit_price_cents_per_gram"),
    /** 停用而不是删(见文件头) */
    isActive: boolean("is_active").notNull().default(true),
    /** 后台列表排序 */
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("print_material_code_uniq_idx").on(t.code),
    // 后台按类别筛 + 只看启用的
    index("print_material_kind_active_idx").on(t.kind, t.isActive),
  ]
);

export type PrintMaterialRow = typeof printMaterial.$inferSelect;
export type NewPrintMaterialRow = typeof printMaterial.$inferInsert;

/**
 * 打印计价设置 —— **单行**(2026-11-06)
 *
 * `id` 恒为 `"default"`。读的时候按这个 id 取,写的时候 upsert。
 *
 * ## 这里的值是「兜底链」的第二环
 *
 * 生效值 = DB 这一行 → `PRINT_*` 环境变量 → `DEFAULT_CONFIG`
 * (逐字段取第一个非空)。所以**这一行不存在**时,一切照旧走环境变量 ——
 * 迁移脚本跑完不会让线上价格静默变掉,直到工作室在后台第一次点保存。
 *
 * ## 交期比例存的是小数
 *
 * `0.37` = 37%。后台界面用百分比输入框(填 37),存进来是小数 ——
 * 跟 `delivery-tier.ts` 里 `computeDeliveryFeeCents()` 用的口径一致。
 * 标准档恒为 0,不落列。
 */
export const printPricingConfig = pgTable("print_pricing_config", {
  id: text("id").primaryKey(),
  /**
   * 当前生效的**模型**材料 —— 密度和单价都从它读
   *
   * null = 没指定 → 走环境变量 / 默认值那条路。
   */
  modelMaterialId: text("model_material_id").references(
    () => printMaterial.id,
    {
      onDelete: "set null",
    }
  ),
  /** 当前生效的**支撑**材料 —— 同上 */
  supportMaterialId: text("support_material_id").references(
    () => printMaterial.id,
    { onDelete: "set null" }
  ),
  /** 后处理 / 光油固定费 分 —— 默认 1000(10 元) */
  varnishFeeCents: integer("varnish_fee_cents").notNull().default(1000),
  /** 后处理是否计入报价 —— 默认计入 */
  varnishEnabled: boolean("varnish_enabled").notNull().default(true),
  /**
   * 自支撑比例阈值(1 = 1:1)—— 低于它不收支撑费
   *
   * 「本体支撑比例」= 支撑克重 ÷ 耗材克重。默认 1.0。
   */
  supportThreshold: numeric("support_threshold", {
    precision: 8,
    scale: 4,
  })
    .notNull()
    .default("1.0"),
  /**
   * 支撑加价**第一档的上界**(2 = 1:2)—— 默认 2.0
   *
   * 工作室的规则(2026-11-06 原文):「模型支撑超过 1:1 的多的支撑按照
   * 0.5 元一克,1:2 的多的支撑按照 1 元一克」。也就是超阈值的那部分**分两段**收:
   *
   * ```
   * r ≤ 1         不收钱
   * 1 < r ≤ b     超出部分 × 第一档单价   (b = 本列,默认 2 = 1:2)
   * r > b         再超出部分 × 第二档单价
   * ```
   */
  supportTier1Ratio: numeric("support_tier1_ratio", {
    precision: 8,
    scale: 4,
  })
    .notNull()
    .default("2.0000"),
  /**
   * 第一档单价 分/g —— 默认 50(0.5 元/g)
   *
   * 1:1~1:2 之间那部分支撑按这个价收。
   */
  supportTier1PriceCentsPerGram: integer("support_tier1_price_cents_per_gram")
    .notNull()
    .default(50),
  /**
   * 第二档单价 分/g —— 默认 100(1 元/g)
   *
   * 超过 1:2 那部分支撑按这个价收。
   */
  supportTier2PriceCentsPerGram: integer("support_tier2_price_cents_per_gram")
    .notNull()
    .default(100),
  /**
   * 支撑加价总开关 —— **默认关**
   *
   * 默认开的话每一单都会悄悄多收一笔支撑费,而克重工具那边从不收这个钱,
   * 两边对不上。
   */
  supportEnabled: boolean("support_enabled").notNull().default(false),
  /**
   * 托底高度 mm —— 支撑在平台上先长一层托住模型
   *
   * 工作室的工艺参数。改了之后 3D 预览里模型离平台的高度也跟着变 ——
   * 计算和画面必须用**同一个**值。
   */
  supportLiftMm: numeric("support_lift_mm", { precision: 8, scale: 2 })
    .notNull()
    .default("5.00"),
  /**
   * 浮雕那档的托底高度 mm(2026-11-15)
   *
   * 工作室的原话:「克重工具中浮雕模型不需要像手办模型5mm底部支撑,只需要
   * 1mm支撑」—— 浮雕背面是平的,5mm 的托底是浪费。
   *
   * 那 5mm **是算进支撑体积的**(占地 × 高度)⇒ 算进支撑克重 ⇒ 算进支撑加价,
   * 所以浮雕那档的托底高度**直接影响收多少钱**。
   *
   * 跟 `supportLiftMm`(手办那档)**分两档**,不是一列。
   */
  supportReliefLiftMm: numeric("support_relief_lift_mm", {
    precision: 8,
    scale: 2,
  })
    .notNull()
    .default("1.00"),
  /** 底板留边 mm —— 底板比模型轮廓四周各留一圈(默认 5mm) */
  supportBaseMarginMm: numeric("support_base_margin_mm", {
    precision: 8,
    scale: 2,
  })
    .notNull()
    .default("5.00"),
  /** 72 小时档加价比例(0~1)—— 默认 0.1 */
  deliveryExpressRate: numeric("delivery_express_rate", {
    precision: 6,
    scale: 4,
  })
    .notNull()
    .default("0.1000"),
  /** 48 小时档加价比例(0~1)—— 默认 0.37 */
  deliveryUrgentRate: numeric("delivery_urgent_rate", {
    precision: 6,
    scale: 4,
  })
    .notNull()
    .default("0.3700"),
  /**
   * 配送方式三档运费(2026-11-17)—— 单位:分
   *
   * 工作室的原话:「配送方式 运费按单收取 顺丰到付…顺丰标快 ¥18…顺丰空运
   * ¥22」。
   *
   * ⚠️ **运费按单收,不乘件数** —— 三档都是**绝对金额**,不是比例
   * (跟 `delivery_express_rate` / `delivery_urgent_rate` 那两个**比例**列
   * 不是一个东西)。
   */
  /** 到付(收件人付)—— 默认 0 */
  shippingCodCents: integer("shipping_cod_cents").notNull().default(0),
  /** 顺丰快递 —— 默认 1800(¥18) */
  shippingStandardCents: integer("shipping_standard_cents")
    .notNull()
    .default(1800),
  /**
   * 圆通快递 —— 默认 400(¥4)
   *
   * ⚠️ 列名沿用历史的 `shipping_air_cents`(原「顺丰空运」)—— 2026-12-08
   * 改成圆通后**复用这一列**,免得再走一次加列迁移。后台标签已改成圆通。
   */
  shippingAirCents: integer("shipping_air_cents").notNull().default(400),
  /**
   * 访客可见计价 —— **默认开**(2026-11-07)
   *
   * 工作室的原话:「现在不登录也允许计价显示」—— 工具页的「提交打印订单」
   * 那张卡上摆出预估报价,没登录也摆。
   *
   * 关掉的话,未登录的人看不到金额(登录后照常看得到)。**这只管访客** ——
   * 已登录用户能下单,价必须看得到。
   */
  allowGuestPricing: boolean("allow_guest_pricing").notNull().default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type PrintPricingConfigRow = typeof printPricingConfig.$inferSelect;
export type NewPrintPricingConfigRow = typeof printPricingConfig.$inferInsert;

export const printOrderRelations = relations(printOrder, ({ many }) => ({
  events: many(printOrderEvent),
}));

export const printOrderEventRelations = relations(
  printOrderEvent,
  ({ one }) => ({
    order: one(printOrder, {
      fields: [printOrderEvent.orderId],
      references: [printOrder.id],
    }),
  })
);

/**
 * 打印定价设置的关系(2026-11-06)
 *
 * 配置行指向两档生效材料。反向关系也声明上 —— 后台列表要显示
 * 「当前模型材料是哪一档」时,顺着 `printPricingConfig.modelMaterialId`
 * 直接查就行,不用在应用层手工 join。
 */
export const printPricingConfigRelations = relations(
  printPricingConfig,
  ({ one }) => ({
    modelMaterial: one(printMaterial, {
      fields: [printPricingConfig.modelMaterialId],
      references: [printMaterial.id],
    }),
    supportMaterial: one(printMaterial, {
      fields: [printPricingConfig.supportMaterialId],
      references: [printMaterial.id],
    }),
  })
);

// ============================================
// 商城订单 (StorefrontOrder)
// ============================================

/**
 * 商城订单状态
 *
 * - unpaid    —— 刚建单,等 Stripe 收款(webhook 还没来)
 * - paid      —— 钱到账了
 * - fulfilled —— 已发货
 * - cancelled —— 已取消
 *
 * 退款**不进**这个状态机 —— 退款是**支付状态**,记在 `payment_status` 上。
 * 一单退了款,单子本身还在(用户查得到、能看历史),只是钱退了;塞进订单
 * 状态的话退款就会把单子变成「已取消」,用户看着像没买过。
 */
export const storefrontOrderStatusEnum = pgEnum("storefront_order_status", [
  "unpaid",
  "paid",
  "fulfilled",
  "cancelled",
]);

/**
 * 商城订单
 *
 * ## 为什么要自己一张表
 *
 * Sellbase 那边也有订单 —— 但那边只有「一行载体变体 + 一个金额 + 一个备注」,
 * 工作室在后台看不到用户选了哪个尺寸、刻了什么字、AI 预览图是哪张。**订单事实
 * 存在本仓库**,Sellbase 只负责收钱。
 *
 * ## 金额
 *
 * 全部**分**(integer),跟 `product.basePriceCents` 一致。结算页显示时才转成
 * 「¥123.45」。
 */
export const storefrontOrder = pgTable(
  "storefront_order",
  {
    id: text("id").primaryKey(),
    /** 业务订单号,用户可见,如 "SO-20261104-3F7K2A" */
    orderNo: text("order_no").notNull().unique(),
    /**
     * 下单人 —— 商城结算必须登录
     *
     * 匿名购物车(还没登录时的 `wjp_cart_id` cookie)在结算时会要求先登录,
     * 登录后把游客购物车的行挂到这个 user 上。
     */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 下单邮箱 —— Sellbase 按 email upsert customer,所以这一列是 join key */
    email: text("email").notNull(),
    status: storefrontOrderStatusEnum("status").notNull().default("unpaid"),
    /**
     * 支付状态
     *
     * 跟 `print_order.payment_status` 同一个口径 —— 两条支付链共用同一个
     * webhook,数据模型也得一样,不然改一处忘一处。
     *
     * - unpaid   —— 还没收到钱
     * - paid     —— 钱到账了(webhook 标的)
     * - refunded —— 退过款(`refund.created` 事件标的)
     * - failed   —— 支付失败
     *
     * ## 为什么单独一列,而不是塞进 `status`
     *
     * `status` 说的是「这单走到哪一步了」,支付状态说的是「钱怎么样了」。
     * 两者会分叉:
     *
     * - 退款之后单子还在,只是钱退了 → `status` 保持 `paid`,
     *   `payment_status` 变 `refunded`
     * - 迟到的 `order.paid`(webhook 重投)不能把退过款的单改回「已支付」
     *   → 靠 `payment_status === "refunded"` 挡住
     */
    paymentStatus: text("payment_status", {
      enum: ["unpaid", "paid", "refunded", "failed"],
    })
      .notNull()
      .default("unpaid"),
    /** 小计(分)—— 折扣前的金额 */
    subtotalCents: integer("subtotal_cents").notNull(),
    /** 阶梯折扣(分)—— 数量折扣,正数 */
    discountCents: integer("discount_cents").notNull().default(0),
    /** 运费(分)—— 满 ¥99 免运费,否则 ¥8 */
    shippingCents: integer("shipping_cents").notNull().default(0),
    /**
     * 优惠码(2026-11-08)
     *
     * 大写归一化后的码。下单那一刻**重新校验过**(车上的旧结果不算数),
     * 存下来是为了订单详情页能显示「用了什么码」。
     */
    couponCode: text("coupon_code"),
    /**
     * 优惠码减掉的金额(分)—— 正数
     *
     * **跟 `discount_cents` 分开** —— `discount_cents` 是**数量阶梯折扣**
     * (折在单价上),优惠码是**订单级**的,两码事,两列。
     *
     * 合计恒等式:
     * `total_cents = subtotal_cents - discount_cents - coupon_discount_cents + shipping_cents`
     */
    couponDiscountCents: integer("coupon_discount_cents").notNull().default(0),
    /**
     * 合计(分) = subtotal - discount - coupon_discount + shipping
     *
     * 免运费券不体现在这一列里 —— 它减的是 `shipping_cents`。
     */
    totalCents: integer("total_cents").notNull(),
    /** 币种(iso 大写);本轮全链路 CNY */
    currency: text("currency").notNull().default("CNY"),
    /**
     * Sellbase 订单 id —— webhook 反查用
     *
     * 唯一索引:webhook 会重投,靠这个唯一 + 「已是目标状态就 no-op」实现幂等。
     */
    sellbaseOrderId: text("sellbase_order_id"),
    /**
     * 收款渠道(2026-11-05)
     *
     * 跟 `print_order.payment_channel` 同一个口径 —— 两条链共用一套枚举,
     * 免得改一处忘一处。
     *
     * `taobao` = 买家跳去淘宝拍下这一单(2026-11-17)。钱进的是**淘宝那个
     * 账户**,不在本仓库的收钱链路里 ⇒ 本仓库这边的金额只是**参考价**,
     * 真正收了多少由工作室在淘宝后台看、再手工标(见 `external_paid_cents`)。
     */
    paymentChannel: text("payment_channel", {
      enum: ["wechat", "alipay", "shopify", "stripe", "offline", "taobao"],
    }),
    /**
     * 支付平台侧的订单号(2026-11-05)
     *
     * 微信 = `out_trade_no`(我们自己的订单号)、支付宝 = `trade_no`、
     * Shopify = 草稿单 gid。回调反查用。
     */
    providerOrderId: text("provider_order_id"),
    /** 支付链接(支付宝 / Shopify 的跳转地址;微信存的是扫码用的 `code_url`) */
    paymentUrl: text("payment_url"),
    /**
     * 微信扫码用的 `code_url`(2026-11-05)
     *
     * 微信 Native 的付款方式不是跳转,是**扫码** —— 二维码的内容就是这一列。
     * 存下来是为了用户从「我的订单」里还能再看到码(不用重新下单)。
     */
    paymentQrCodeUrl: text("payment_qr_code_url"),
    /** 收款时间 */
    paidAt: timestamp("paid_at"),
    /**
     * **外部渠道**实收金额(分)—— 2026-11-17 起为「淘宝下单」那条路而设
     *
     * 淘宝那一单的钱**不进本仓库的收钱链路**:买家在淘宝拍下、在淘宝付款,
     * 钱进的是淘宝那个账户。本仓库这边的 `total_cents` 只是**参考价**
     * (淘宝那边的价、运费模板、优惠券都是它自己那套)。
     *
     * ⇒ 对账靠这一列:工作室在淘宝后台看到实收多少,手工填进来。
     * **NULL = 还没填**(还没标收款,或者标了但没记金额)。
     *
     * ⚠️ **只有 `taobao` 通道用这一列** —— 微信 / 支付宝的实收金额就是
     * `total_cents`(「逐分相等」),不另存一份。
     */
    externalPaidCents: integer("external_paid_cents"),
    /** 收货地址**快照** —— 用户后来改地址簿不改写历史订单 */
    shippingAddress: json(
      "shipping_address"
    ).$type<ShippingAddressSnapshot | null>(),
    /** 用户留言 */
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("storefront_order_no_uniq_idx").on(t.orderNo),
    // webhook 按 sellbase_order_id 反查订单
    uniqueIndex("storefront_order_sellbase_id_uniq_idx").on(t.sellbaseOrderId),
    // 新的三个通道:回调按平台侧单号反查订单
    index("storefront_order_provider_order_id_idx").on(t.providerOrderId),
    // 用户侧「我的订单」按 user_id 过滤 + 时间倒序
    index("storefront_order_user_idx").on(t.userId),
  ]
);

export type StorefrontOrderRow = typeof storefrontOrder.$inferSelect;
export type NewStorefrontOrderRow = typeof storefrontOrder.$inferInsert;

/**
 * 商城订单行
 *
 * ## 为什么把规格也存一份
 *
 * 规格(尺寸 / 材质 / AI 风格 / 配件 / 刻字文字 / 预览图)放在 `metadata` 里 ——
 * 整个 JSON 存一份,不做列拆分:这些字段是**组合出来**的,拆成列就得跟着
 * 定价维度一起加列,加一个 AI 风格就得改一次表。
 *
 * `metadata` 存的是**下单那一刻**的规格 —— 商品目录后来改了,历史订单不受影响。
 */
export const storefrontOrderItem = pgTable(
  "storefront_order_item",
  {
    id: text("id").primaryKey(),
    /** 所属订单 */
    orderId: text("order_id")
      .notNull()
      .references(() => storefrontOrder.id, { onDelete: "cascade" }),
    /** 商品 id(本仓库 mock 目录里的商品 id) */
    productId: text("product_id").notNull(),
    /** 商品 handle —— 便于拼回详情页链接 */
    productHandle: text("product_handle").notNull(),
    /** 商品名(下单时的快照) */
    productTitle: text("product_title").notNull(),
    /** 商品封面(下单时的快照) */
    productThumbnail: text("product_thumbnail"),
    /** Sellbase 载体变体 id —— 建单时填进 items[].variant_id */
    variantId: text("variant_id"),
    /** 本仓库 SKU —— 对账用 */
    sku: text("sku"),
    /** 原价(分)—— 折扣前的单价 */
    unitPriceCents: integer("unit_price_cents").notNull(),
    /**
     * 折后单价(分)—— 阶梯折扣后的单价
     *
     * 这才是 Sellbase `items[].unit_price_amount` 里填的数:Sellbase 的行合计
     * = `unit_price_amount × quantity`,所以**先折单价再乘数量**才能跟本仓库
     * 逐分相等(见 `pricing.ts` 的阶梯折扣口径)。
     */
    discountedUnitPriceCents: integer("discounted_unit_price_cents").notNull(),
    /** 数量 */
    quantity: integer("quantity").notNull(),
    /** 行合计(分) = discountedUnitPriceCents × quantity */
    lineTotalCents: integer("line_total_cents").notNull(),
    /** 规格快照(尺寸 / 材质 / 风格 / 配件 / 刻字 / 预览图) */
    metadata: json("metadata").$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("storefront_order_item_order_idx").on(t.orderId)]
);

export type StorefrontOrderItemRow = typeof storefrontOrderItem.$inferSelect;
export type NewStorefrontOrderItemRow = typeof storefrontOrderItem.$inferInsert;

// ============================================
// 购物车 (Cart)
// ============================================

/**
 * 购物车
 *
 * 2026-11-04:从**进程内 Map** 挪到 DB(`cart-store.ts` 之前是
 * `const CARTS = new Map<string, Cart>()`)。Map 版的三个毛病:重启即丢、
 * 多实例部署各算各的、没法在后台看「有谁在买什么」。
 *
 * ## 为什么 `userId` 可空
 *
 * 没登录也能加购(游客购物车)。结算时才要求登录 —— 登录后把游客购物车的
 * 行合并到账号购物车下。
 *
 * ## `regionId`
 *
 * 先留着 —— 现在只有「中国大陆」一个区域,运费规则写死在
 * `pricing-constants.ts`。以后要按地区分运费,这列就是那个开关。
 */
export const cart = pgTable(
  "cart",
  {
    id: text("id").primaryKey(),
    /** 登录用户;游客购物车为 null */
    userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
    /** 币种(iso 大写) */
    currencyCode: text("currency_code").notNull().default("CNY"),
    /** 区域 —— 运费规则的分区键 */
    regionId: text("region_id").notNull().default("china"),
    /**
     * 车上的优惠码(2026-11-08)
     *
     * **只存码,不存折扣金额** —— 折扣每次读车时**现算**:车里的行数会变,
     * 存的金额会过期。折扣是**订单级**的,不属于任何一行。
     *
     * 存的是**大写归一化后**的码(用户输入不区分大小写)。
     */
    couponCode: text("coupon_code"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 登录用户查自己的购物车:WHERE user_id = ?
    index("cart_user_id_idx").on(t.userId),
  ]
);

export type CartRow = typeof cart.$inferSelect;
export type NewCartRow = typeof cart.$inferInsert;

/**
 * 购物车行
 *
 * ## `specHash`
 *
 * 同一「规格」的行要合并数量 —— 之前在内存里靠 `sameAccessories()` 逐字段比,
 * 落库后改成算一个稳定 hash 当唯一键(`(cart_id, spec_hash)` 唯一)。
 *
 * hash 的输入是参与「同 spec 合并」判断的那几个字段(商品 / 材质 / 尺寸 /
 * AI 风格 / 刻字 / 加急 / **排序后**的配件 / 预览图),见
 * `src/features/storefront/lib/cart-spec.ts` 的 `computeSpecHash`。
 *
 * 配件要**排序**再进 hash —— 配件数组的顺序不影响商品本身,但 hash 必须一样,
 * 否则「加购顺序不同」会变成两行。
 */
export const cartItem = pgTable(
  "cart_item",
  {
    id: text("id").primaryKey(),
    /** 所属购物车 */
    cartId: text("cart_id")
      .notNull()
      .references(() => cart.id, { onDelete: "cascade" }),
    /** 商品 id */
    productId: text("product_id").notNull(),
    /** 商品 handle */
    productHandle: text("product_handle").notNull(),
    /** 商品名(快照) */
    productTitle: text("product_title").notNull(),
    /** 商品封面(快照) */
    productThumbnail: text("product_thumbnail"),
    /**
     * 单价(分)—— 只是**缓存**
     *
     * 读购物车时会按 metadata 重算单价(存的这个当缓存)。落库后购物车能活过
     * 一次部署,定价源改了的话存量行会带旧价 —— 重算一遍才对。
     */
    unitPriceCents: integer("unit_price_cents").notNull(),
    /** 数量 */
    quantity: integer("quantity").notNull(),
    /** 规格(尺寸 / 材质 / 风格 / 配件 / 刻字 / 预览图) */
    metadata: json("metadata").$type<Record<string, unknown>>().notNull(),
    /** 规格 hash —— 同 spec 合并的判据 */
    specHash: text("spec_hash").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 同 spec 合并数量:撞上就 +quantity,而不是插第二行
    uniqueIndex("cart_item_cart_spec_uniq_idx").on(t.cartId, t.specHash),
    index("cart_item_cart_id_idx").on(t.cartId),
  ]
);

export type CartItemRow = typeof cartItem.$inferSelect;
export type NewCartItemRow = typeof cartItem.$inferInsert;

// ============================================
// 收货地址 (Address)
// ============================================

/**
 * 收货地址簿
 *
 * ## 为什么地址簿留在本仓库
 *
 * Sellbase 的 `customer.addresses` 是**只读**的 —— 没有创建地址的路由,
 * 地址建在本仓库再同步过去是死路。所以地址簿整个在本仓库,下单时把快照
 * 一起发给 Sellbase(它只当一个字段存着)。
 *
 * ## 一个用户几个地址
 *
 * 可以有多个,`isDefault` 标记默认那个(结算页预选它)。不加「唯一默认地址」
 * 的约束 —— 那个约束在并发下很难做对,而默认地址选错的后果很轻(用户能改)。
 */
export const address = pgTable(
  "address",
  {
    id: text("id").primaryKey(),
    /** 所属用户 */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** 收件人 */
    recipientName: text("recipient_name").notNull(),
    /** 手机号 */
    phone: text("phone").notNull(),
    /** 省 / 直辖市 */
    province: text("province").notNull(),
    /** 市 */
    city: text("city").notNull(),
    /** 区 / 县 */
    district: text("district").notNull(),
    /** 详细地址(街道门牌) */
    detail: text("detail").notNull(),
    /** 默认地址 —— 结算页预选它 */
    isDefault: boolean("is_default").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 地址簿列表:WHERE user_id = ? ORDER BY is_default DESC
    index("address_user_id_idx").on(t.userId),
  ]
);

export type AddressRow = typeof address.$inferSelect;
export type NewAddressRow = typeof address.$inferInsert;

export const storefrontOrderRelations = relations(
  storefrontOrder,
  ({ many }) => ({
    items: many(storefrontOrderItem),
  })
);

export const storefrontOrderItemRelations = relations(
  storefrontOrderItem,
  ({ one }) => ({
    order: one(storefrontOrder, {
      fields: [storefrontOrderItem.orderId],
      references: [storefrontOrder.id],
    }),
  })
);

export const cartRelations = relations(cart, ({ many }) => ({
  items: many(cartItem),
}));

export const cartItemRelations = relations(cartItem, ({ one }) => ({
  cart: one(cart, {
    fields: [cartItem.cartId],
    references: [cart.id],
  }),
}));

// ============================================
// 优惠码 (Coupon) —— 2026-11-08
// ============================================

/**
 * 优惠码(订单级)
 *
 * 工作室要的是**订单级**的优惠码 —— 跟已有的「数量阶梯折扣」是两码事:
 * 阶梯折扣折在**单价**上(先折单价再乘数量),优惠码减的是**整单**。
 *
 * ## 三种类型 + 一个修饰
 *
 * | kind | 折扣 | 封顶 |
 * |---|---|---|
 * | `amount` | 减固定金额 | 天然封顶在小计里 |
 * | `percent` | 按比例减 | `max_discount_cents` |
 * | `free_shipping` | 商品不打折,运费置 0 | — |
 *
 * 「**新人首单券**」不是第四种类型 —— 它是 `first_order_only = true`
 * 这个**布尔修饰**,可以叠在任意一种 `kind` 上面。
 *
 * ## 金额一律整数分
 *
 * 全仓库的钱都是整数分(`src/config/currency.ts` 是人民币)。
 * `discount_rate` 是**比例**(0.15 = 减 15%),后台界面用百分比输入框。
 */
export const coupon = pgTable(
  "coupon",
  {
    id: text("id").primaryKey(),
    /**
     * 优惠码 —— **大写归一化后存**(用户输入不区分大小写)
     *
     * 唯一。归一化规则:`trim()` → 转大写。
     */
    code: text("code").notNull(),
    /** 名称 —— 后台列表显示(「双十一满减」);用户侧显示的是 `kind` 算出来的文案 */
    name: text("name").notNull(),
    /**
     * 优惠类型
     *
     * - `amount`        —— 满减(减固定金额)
     * - `percent`       —— 百分比折扣
     * - `free_shipping` —— 免运费
     */
    kind: text("kind", {
      enum: ["amount", "percent", "free_shipping"],
    }).notNull(),
    /** 面额(分)—— `kind = "amount"` 时用;其它类型为 null */
    amountCents: integer("amount_cents"),
    /**
     * 折扣率(0~1)—— `kind = "percent"` 时用
     *
     * 0.15 = 减 15%。**小数**,不是百分比(后台界面用百分比输入框,
     * 提交时换算)。
     */
    discountRate: numeric("discount_rate", { precision: 6, scale: 4 }),
    /** 折扣封顶(分)—— `kind = "percent"` 时用;null = 不封顶 */
    maxDiscountCents: integer("max_discount_cents"),
    /** 满多少才用(分)—— 跟**折后小计**比(用户看得见的那个数);0 = 没门槛 */
    minAmountCents: integer("min_amount_cents").notNull().default(0),
    /**
     * 适用范围
     *
     * - `mall`  —— 只能用于商城订单
     * - `print` —— 只能用于打印工单
     * - `both`  —— 两个都行
     *
     * **免运费券只能是 `mall`** —— 打印工单没有运费行,它的
     * `delivery_fee_cents` 是**交期加价**(加急费),不是运费。
     */
    scope: text("scope", { enum: ["mall", "print", "both"] })
      .notNull()
      .default("both"),
    /**
     * 新人首单券 —— 叠加在任意 `kind` 上的修饰
     *
     * 判定「首单」:商城订单和打印工单**两边都查**,任一有记录就不是新人。
     * 待付款的单**也算**下过单(不然能同一张卡无限次占券)。
     */
    firstOrderOnly: boolean("first_order_only").notNull().default(false),
    /** 总次数上限 —— null = 不限 */
    usageLimit: integer("usage_limit"),
    /** 每人限用次数 —— null = 不限 */
    perUserLimit: integer("per_user_limit"),
    /** 已用次数 —— 建单成功时 +1 */
    usedCount: integer("used_count").notNull().default(0),
    /** 生效时间 —— null = 立即生效 */
    startsAt: timestamp("starts_at"),
    /** 失效时间 —— null = 永不过期 */
    endsAt: timestamp("ends_at"),
    /** 停用而不是删(工单留档要引得到) */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("coupon_code_uniq_idx").on(t.code),
    // 后台列表:只看在用的 + 按创建时间倒序
    index("coupon_active_created_idx").on(t.isActive, t.createdAt),
  ]
);

export type CouponRow = typeof coupon.$inferSelect;
export type NewCouponRow = typeof coupon.$inferInsert;

/**
 * 优惠码使用记录
 *
 * 记录「谁在哪个单上用了哪个码,减了多少」。
 *
 * ## 唯一索引是 `(order_kind, order_id)`
 *
 * 幂等性要的是「**一单只记一次**」—— 建单请求重投不能把 `used_count` 加两遍。
 * `coupon_id` **不进唯一键**,因为一单只可能用一个码。
 */
export const couponRedemption = pgTable(
  "coupon_redemption",
  {
    id: text("id").primaryKey(),
    /** 用的哪个码 */
    couponId: text("coupon_id")
      .notNull()
      .references(() => coupon.id, { onDelete: "cascade" }),
    /** 谁用的 —— 游客券(免运费券)用不了,所以这里一定非空 */
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /**
     * 订单种类
     *
     * - `storefront` —— 商城订单(`storefront_order.id`)
     * - `print`     —— 打印工单(`print_order.id`)
     */
    orderKind: text("order_kind", { enum: ["storefront", "print"] }).notNull(),
    /** 对应订单的 id —— 不加外键(两张表都存得下,而且删了单不该留记录) */
    orderId: text("order_id").notNull(),
    /** 这一单优惠了多少(分) */
    discountCents: integer("discount_cents").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 幂等:一单只记一次
    uniqueIndex("coupon_redemption_order_uniq_idx").on(t.orderKind, t.orderId),
    // 「这个人用过这个码几次」—— 每人限用次数的判定靠它
    index("coupon_redemption_coupon_user_idx").on(t.couponId, t.userId),
    // 按码查用量
    index("coupon_redemption_coupon_created_idx").on(t.couponId, t.createdAt),
  ]
);

export type CouponRedemptionRow = typeof couponRedemption.$inferSelect;
export type NewCouponRedemptionRow = typeof couponRedemption.$inferInsert;

export const couponRelations = relations(coupon, ({ many }) => ({
  redemptions: many(couponRedemption),
}));

export const couponRedemptionRelations = relations(
  couponRedemption,
  ({ one }) => ({
    coupon: one(coupon, {
      fields: [couponRedemption.couponId],
      references: [coupon.id],
    }),
  })
);

/* -------------------------------------------------------------------------- */
/*  站点设置                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 站点设置 —— **键值对**(2026-11-11)
 *
 * 「后台能改、不用重新部署」的站点级设置都住这儿。第一项是**海外独立站的
 * 顾客访问地址**(`international_store_url`)—— 工作室 2026-11-11 的要求是
 * **「不需要环境变量,在后台设置」**。
 *
 * ## 为什么不再只靠环境变量
 *
 * `NEXT_PUBLIC_*` 是**构建期内联**的 ⇒ 改完环境变量要**重新部署**才生效。
 * 真理源搬到这张表,环境变量退成**兜底**。
 *
 * ## 回退链(逐键)
 *
 * ```
 * DB 那一行 → NEXT_PUBLIC_SHOPIFY_STOREFRONT_URL → 空(不显示入口)
 * ```
 *
 * **逐键**取,不是「有一行就全走 DB」—— 以后加第二个键,前一个键的兜底
 * 不该跟着一起没。
 *
 * ⚠️ **DB 里存了空串 = 明确关掉** —— 不是「没配」。所以后台能把入口关掉,
 * 哪怕环境变量还配着(那正是「在后台设置」的意义)。
 */
export const siteSetting = pgTable("site_setting", {
  /** 键 —— 见 `features/site-settings/lib/site-setting.ts` 的 SITE_SETTING_KEYS */
  key: text("key").primaryKey(),
  /** 值 —— 字符串(地址、开关都存字符串) */
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type SiteSettingRow = typeof siteSetting.$inferSelect;
export type NewSiteSettingRow = typeof siteSetting.$inferInsert;

/* -------------------------------------------------------------------------- */
/*  支付设置                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 支付设置 —— **键值对**(2026-11-13)
 *
 * 工作室 2026-11-13 的要求:**「支付宝、微信支付先用沙盒测试验证」** + 补一句
 * **「可以后台配置」**。
 *
 * ## 这张表装什么
 *
 * **沙箱**那一套东西:两个通道的开关、端点、凭据。
 *
 * | 键 | 装什么 |
 * |---|---|
 * | `wechat_sandbox_enabled` / `alipay_sandbox_enabled` | 模式开关(`true` = 沙箱) |
 * | `wechat_sandbox_api_base` / `wechat_sandbox_native_path` | 微信沙箱端点 |
 * | `alipay_sandbox_gateway` | 支付宝沙箱网关(新旧两个沙箱 APPID 不通用) |
 * | `*_sandbox_mch_id` / `*_sandbox_app_id` / `*_sandbox_api_v3_key` … | 沙箱凭据 |
 * | `*_sandbox_private_key` / `*_sandbox_public_key` | 沙箱私钥 / 公钥(PEM) |
 *
 * 键名表在 `features/payments/lib/sandbox.ts` 的 `PAYMENT_SETTING_KEYS`。
 *
 * ## 跟 `site_setting` 一样是**键值对**,但**独立一张表**
 *
 * 支付设置跟站点设置是两码事 —— 后台也是两个页面。而且这一张表里会存
 * **私钥**,不该跟站点设置混在一张表里。
 *
 * ## 正式凭据**不在**这张表里
 *
 * 正式凭据继续走**环境变量**(`WECHAT_PAY_*` / `ALIPAY_*`),一个字都不改。
 * 两套命名空间完全不相干 —— 半配置不会变成「一半沙箱一半正式」的混合签名。
 *
 * ⚠️ **迁移脚本不写任何一行** —— 跑完迁移线上行为**一个字都不变**(默认
 * 走正式通道)。工作室在 `/admin/payment-settings` 里自己填、自己拨开关。
 */
export const paymentSetting = pgTable("payment_setting", {
  /** 键 —— 见 `features/payments/lib/sandbox.ts` 的 PAYMENT_SETTING_KEYS */
  key: text("key").primaryKey(),
  /** 值 —— 字符串(开关、端点、凭据都存字符串) */
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type PaymentSettingRow = typeof paymentSetting.$inferSelect;
export type NewPaymentSettingRow = typeof paymentSetting.$inferInsert;

/* -------------------------------------------------------------------------- */
/*  商城接入（Mooncada / Go 生图记录的只读查询）                                  */
/* -------------------------------------------------------------------------- */

/**
 * 商城接入设置 —— **键值对**（2026-12-02）
 *
 * 工作室要「在本站查询 / 下载商城的生图记录，不用去那个项目」。
 * 那个后端（Mooncada / Go）有自己的一套管理员鉴权 ⇒ 本站要访问它，
 * 需要两个值：
 *
 * | 键 | 装什么 |
 * |---|---|
 * | `api_base` | 商城后端地址（http/https，可带子路径） |
 * | `admin_token` | 平台管理员 token（对方的 `Token` 头） |
 *
 * ## 为什么放 DB，而不是环境变量
 *
 * 跟支付设置 / 站点设置同一个理由：**改一次不用重新部署**。而且 token
 * 是敏感值 —— 后台只回显「已配置（…abcd）」，原文只在服务端读。
 *
 * ## 回退链（逐字段）
 *
 * `DB 这一行 → 环境变量 SHOP_ADMIN_API_BASE / SHOP_ADMIN_TOKEN → 未配置`
 *
 * 一行**存了**（哪怕是空串）就赢过环境变量；**没有这一行**才看环境变量。
 * 后台「删除配置」= 把两行都删掉 ⇒ 回退环境变量。
 */
export const shopAdminSetting = pgTable("shop_admin_setting", {
  /** 键 —— 见 `features/shop-effect-records/lib/settings.ts` */
  key: text("key").primaryKey(),
  /** 值 —— 地址 / token 都存字符串 */
  value: text("value").notNull(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

export type ShopAdminSettingRow = typeof shopAdminSetting.$inferSelect;
export type NewShopAdminSettingRow = typeof shopAdminSetting.$inferInsert;

/* -------------------------------------------------------------------------- */
/*  物流                                                                        */
/* -------------------------------------------------------------------------- */

/**
 * 物流 —— 一个订单可以拆多个包裹(2026-11-13)
 *
 * 工作室的诉求就一句:**「东西寄出去了,买家知道」**。全库此前**零运单号列**
 * —— 商城订单和打印工单都落了收货地址快照,但买家侧一处都没渲染过,后台也
 * 没有任何地方能填「顺丰 SF1234」。
 *
 * ## 为什么物流**独立成表**,不塞进订单的 `status`
 *
 * 物流状态跟订单状态是**正交的两个维度**:
 *
 * - 退过款的单照样发货
 * - 没付钱的单已经寄出
 * - 打印件「生产完成但快递还没揽收」
 *
 * 这跟仓库已有的 `status` / `payment_status` 分列是同一个道理 ——
 * `storefront_order.status` 说的是「这单走到哪一步」,`payment_status` 说的是
 * 「钱到没到」,物流说的是「东西在哪」。三个维度各走各的。
 *
 * ## 状态用**小写**
 *
 * `payment_status`(`unpaid`/`paid`/`refunded`)、`delivery_tier`
 * (`standard`/`express`/`urgent`)、`payment_channel`(`wechat`/`alipay`)全是
 * 小写,新表跟着走。
 *
 * ⚠️ **跟 `print_order.status` 的 `SHIPPED`(大写)是两回事**:那个是「制作
 * 进度」(打印件做到哪一步了),这个是「物流事实」(快递到哪了)。
 *
 * ## 为什么用 `text(..., { enum })` 而不是 `pgEnum`
 *
 * 物流状态是**外部概念**,将来大概率要加「已揽收」「派送中」。`text + enum`
 * 加值只改 TS 一行,不用再写一次迁移脚本让工作室跑。仓库里 `payment_status` /
 * `delivery_tier` / `order_kind` 都是这个路子。
 *
 * ## 迁移脚本
 *
 * `scripts/apply-shipment-schema.ts`(幂等,**不播种任何一行**)。
 */
export const shipment = pgTable(
  "shipment",
  {
    id: text("id").primaryKey(),
    /**
     * 商城订单 / 打印工单
     *
     * 两张订单表的 id 不通用,所以物流行必须带这个维度才能定位到是哪一单。
     */
    orderKind: text("order_kind", {
      enum: ["storefront", "print"],
    }).notNull(),
    /**
     * 订单 id —— **不加外键**
     *
     * 它可能指 `storefront_order.id` 也可能指 `print_order.id`,加外键只能选
     * 一张表,另一种就挂不上。归属校验靠**查询时带 `order_kind`**。
     * (两张订单表都只有「取消」没有「删除」,孤儿行风险低。)
     */
    orderId: text("order_id").notNull(),
    /**
     * 第几个包裹 —— 一个订单可以拆多个包裹(补发 / 分开发)
     *
     * 第一个包裹 = 1。服务端在事务里算「现有最大 + 1」,客户端不传。
     */
    packageIndex: integer("package_index").notNull().default(1),
    /** 物流状态 —— 小写,跟 `payment_status` 一个口径 */
    status: text("status", {
      enum: ["shipped", "delivered", "returned"],
    }).notNull(),
    /** 快递公司代码(清单在 `features/shipment/lib/carriers.ts`) */
    shippingCompany: text("shipping_company").notNull(),
    /** 选了「其它」时工作室自己填的名字(code = `other` 时才有值) */
    shippingCompanyLabel: text("shipping_company_label"),
    /** 运单号(入库前已归一化:全角→半角、去空白、转大写) */
    trackingNumber: text("tracking_number").notNull(),
    /** 备注 —— 异常原因 / 撤销原因 */
    note: text("note"),
    /**
     * 发货时间 —— 建行那一刻定下,**回退不重置**
     *
     * 那是「实际寄出去」的时刻,跟状态回退无关。
     */
    shippedAt: timestamp("shipped_at").notNull().defaultNow(),
    /** 签收时间(null = 还没签收) */
    deliveredAt: timestamp("delivered_at"),
    /** 异常 / 退回时间(null = 没发生过) */
    returnedAt: timestamp("returned_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 查「这个订单的物流」—— 后台发货台 + 买家侧详情页都走它
    index("shipment_order_idx").on(t.orderKind, t.orderId),
    // 同一个订单里第 N 个包裹只能有一个 —— 并发点两次「发货」也不会裂成两条
    uniqueIndex("shipment_order_package_uq").on(
      t.orderKind,
      t.orderId,
      t.packageIndex
    ),
    // 发货台按状态筛
    index("shipment_status_idx").on(t.status),
  ]
);

export type ShipmentRow = typeof shipment.$inferSelect;
export type NewShipmentRow = typeof shipment.$inferInsert;

/**
 * 物流时间线 —— 每次状态变更留一条(2026-11-13)
 *
 * ## 为什么是**行式**不是 jsonb 数组
 *
 * 跟 `print_order_event` 一个口径:时间线是**只追加**的,写的时候只 INSERT。
 * jsonb 数组每次改状态都要「读出来 → 改 → 写回去」,两笔并发的状态变更会
 * 互相覆盖。
 *
 * ## 系统句子不落库
 *
 * 库里只存**人工写的自由文本**(note)。「工作室把这单标成了已签收」由前端按
 * (actor, from, to) 用 i18n 现场渲染 —— 库里不存需要翻译的字符串。
 */
export const shipmentEvent = pgTable(
  "shipment_event",
  {
    id: text("id").primaryKey(),
    shipmentId: text("shipment_id")
      .notNull()
      .references(() => shipment.id, { onDelete: "cascade" }),
    /** 原状态;创建事件为 null */
    fromStatus: text("from_status", {
      enum: ["shipped", "delivered", "returned"],
    }),
    /** 新状态 */
    toStatus: text("to_status", {
      enum: ["shipped", "delivered", "returned"],
    }).notNull(),
    /** 谁改的 —— 一期只有后台和系统 */
    actor: text("actor", { enum: ["admin", "system"] }).notNull(),
    /** 人工备注;回退 / 异常时必填 */
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 时间线读取模式:WHERE shipment_id = ? ORDER BY created_at —— 一条索引全覆盖
    index("shipment_event_shipment_created_idx").on(t.shipmentId, t.createdAt),
  ]
);

export type ShipmentEventRow = typeof shipmentEvent.$inferSelect;
export type NewShipmentEventRow = typeof shipmentEvent.$inferInsert;

/**
 * 物流的关系
 *
 * `shipment` **不跟订单建关系** —— 它可以挂在两种订单上,建关系就得选一张表,
 * 另一种就挂不上(见上面 `orderId` 的注释)。查订单的物流靠
 * `(order_kind, order_id)` 这对索引。
 */
export const shipmentRelations = relations(shipment, ({ many }) => ({
  events: many(shipmentEvent),
}));

export const shipmentEventRelations = relations(shipmentEvent, ({ one }) => ({
  shipment: one(shipment, {
    fields: [shipmentEvent.shipmentId],
    references: [shipment.id],
  }),
}));

/**
 * 退款申请(2026-11-14)
 *
 * ## 为什么是**独立的表**
 *
 * 用户反馈的是「订单支付后无法申请退款」—— 而这个功能**从来没存在过**:
 * 买家侧没有入口、后端没有退款能力、`payment_status = "refunded"` 只有
 * Shopify 和 Sellbase 两个 webhook 会写,而那两条路 2026-11-05 就下线了。
 *
 * 退款**不是订单状态** —— 它是「订单旁边的一条申请」,跟物流一个口径:
 *
 * - `storefront_order.payment_status` 说「钱到没到、退没退」(退过款 ⇒ `refunded`)
 * - `refund_request` 说「买家申请了没有、工作室处理到哪一步」
 *
 * 两个维度各走各的:工作室点「标记已退款」只改 `payment_status`(**绝不动
 * `status`** —— 退过款的单仍然是「已付款」那一列,不是「已取消」)。
 *
 * ## 状态用小写
 *
 * `pending` / `approved` / `refunded` / `rejected` —— 跟 `shipment.status` /
 * `payment_status` 一个口径(`print_order.status` 的大写是「制作进度」,
 * 那是另一回事)。
 *
 * ## 为什么用 `text(..., { enum })` 而不是 `pgEnum`
 *
 * 加一个状态只改 TS 一行,不用再写一次迁移脚本让工作室跑。
 *
 * ## 迁移脚本
 *
 * `scripts/apply-refund-schema.ts`(幂等,**不播种任何一行**)。
 */
export const refundRequest = pgTable(
  "refund_request",
  {
    id: text("id").primaryKey(),
    /**
     * 商城订单 / 打印工单
     *
     * 两张订单表的 id 不通用,所以申请行必须带这个维度才能定位到是哪一单。
     */
    orderKind: text("order_kind", {
      enum: ["storefront", "print"],
    }).notNull(),
    /**
     * 订单 id —— **不加外键**
     *
     * 它可能指 `storefront_order.id` 也可能指 `print_order.id`,加外键只能选
     * 一张表,另一种就挂不上。归属校验靠**查询时带 `order_kind`**。
     */
    orderId: text("order_id").notNull(),
    /** 订单号 —— 冗余一份,后台列表和邮件不用 join */
    orderNo: text("order_no").notNull(),
    /** 申请人(买家) */
    userId: text("user_id").notNull(),
    /**
     * **申请**金额 = 整单总额(分)
     *
     * 退款粒度是**整单退** —— 不做部分退款。工作室实际退多少由工作室在
     * 支付平台那边决定,系统只记「已退款」,实际金额记在 `refundedCents`。
     */
    amountCents: integer("amount_cents").notNull(),
    /** 买家填的原因(≤500 字) */
    reason: text("reason").notNull(),
    /** 申请状态 */
    status: text("status", {
      enum: ["pending", "approved", "refunded", "rejected"],
    })
      .notNull()
      .default("pending"),
    /** 工作室实际退的金额(可能 < `amountCents`) */
    refundedCents: integer("refunded_cents"),
    /** 这单走的收款通道(`wechat` / `alipay`)—— 工作室去哪个平台退钱靠它 */
    paymentChannel: text("payment_channel"),
    /**
     * 平台侧的退款单号
     *
     * 微信 = `refund_id`,支付宝 = `trade_no` + `out_request_no`。
     * **有值就别再发起第二次退款** —— 平台的退款接口是**幂等**的
     * (`out_refund_no` / `out_request_no` 重复提交返回同一笔),但重复调一次
     * 仍是白跑一趟网络,还可能因为余额/限额被拒,让工作室以为退失败了。
     */
    providerRefundId: text("provider_refund_id"),
    /**
     * 平台给的退款状态 —— **平台的原文,原样存**
     *
     * 微信:`SUCCESS` / `CLOSED` / `PROCESSING` / `ABNORMAL`;
     * 支付宝:`fund_change=Y` / `fund_change=N`(它那边根本没有「状态」这个字段,
     * 只有「这次有没有发生资金变动」)。
     *
     * ⚠️ **列是普通 `text`,不是枚举** —— 两个平台的词表根本不一样
     * (支付宝压根没有「状态」),写成枚举就有一边塞不进去。
     *
     * `PROCESSING` = **钱还在路上** —— 这时候本地状态**不能**写 `refunded`,
     * 得等平台的异步通知(或后台再点一次「查询/确认」)。
     */
    providerRefundStatus: text("provider_refund_status"),
    /** 退款失败的原因 —— 平台回的原文(工作室要照着它去平台后台看) */
    refundError: text("refund_error"),
    /** 工作室处理备注 */
    note: text("note"),
    /** 处理人(admin 用户 id) */
    reviewedBy: text("reviewed_by"),
    /** 处理时间 */
    reviewedAt: timestamp("reviewed_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 查「这个订单的退款申请」—— 后台列表 + 买家侧详情页都走它
    index("refund_request_order_idx").on(t.orderKind, t.orderId),
    /**
     * **一个订单同时只能有一条进行中的申请**
     *
     * 部分唯一索引 —— 只有 `pending` 的行受约束,所以被拒之后可以再申请一条,
     * 但「点两下提交」不会裂成两条。
     */
    uniqueIndex("refund_request_pending_uq")
      .on(t.orderKind, t.orderId)
      .where(sql`${t.status} = 'pending'`),
    // 后台按状态筛
    index("refund_request_status_idx").on(t.status),
  ]
);

export type RefundRequestRow = typeof refundRequest.$inferSelect;
export type NewRefundRequestRow = typeof refundRequest.$inferInsert;

/**
 * 退款申请时间线 —— 每次状态变更留一条
 *
 * 跟 `shipment_event` 一个口径:**行式、只追加**。系统句子不落库 —— 「工作室
 * 同意了这笔退款」由前端按 (actor, from, to) 用 i18n 现场渲染,库里只存
 * 人工写的 note。
 */
export const refundRequestEvent = pgTable(
  "refund_request_event",
  {
    id: text("id").primaryKey(),
    refundRequestId: text("refund_request_id")
      .notNull()
      .references(() => refundRequest.id, { onDelete: "cascade" }),
    /** 原状态;创建事件为 null */
    fromStatus: text("from_status", {
      enum: ["pending", "approved", "refunded", "rejected"],
    }),
    /** 新状态 */
    toStatus: text("to_status", {
      enum: ["pending", "approved", "refunded", "rejected"],
    }).notNull(),
    /** 谁改的 —— 买家申请 / 工作室处理 */
    actor: text("actor", { enum: ["user", "admin"] }).notNull(),
    /** 人工备注;拒绝时必填 */
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // 时间线读取模式:WHERE refund_request_id = ? ORDER BY created_at
    index("refund_request_event_request_created_idx").on(
      t.refundRequestId,
      t.createdAt
    ),
  ]
);

export type RefundRequestEventRow = typeof refundRequestEvent.$inferSelect;
export type NewRefundRequestEventRow = typeof refundRequestEvent.$inferInsert;

/**
 * 退款申请的关系
 *
 * `refund_request` **不跟订单建关系** —— 它可以挂在两种订单上,建关系就得选
 * 一张表,另一种就挂不上(跟 `shipment` 一个道理)。
 */
export const refundRequestRelations = relations(refundRequest, ({ many }) => ({
  events: many(refundRequestEvent),
}));

export const refundRequestEventRelations = relations(
  refundRequestEvent,
  ({ one }) => ({
    refundRequest: one(refundRequest, {
      fields: [refundRequestEvent.refundRequestId],
      references: [refundRequest.id],
    }),
  })
);

/* -------------------------------------------------------------------------- */
/*  真实案例                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 真实案例 —— 工作室实拍的成品照片(2026-11-16)
 *
 * 工作室的要求:**「电商平台需要增加案例来展示我们实际打印的效果」**。
 *
 * ## 为什么要有这张表
 *
 * 商城页面上「真实照片。真实礼物。」那两块(首页 `CraftGallery` /
 * 作品集页 `CommunityWall`)以前喂的是**代码常量**
 * (`wjp-store-data.ts` 的 `WJP_COMMUNITY_POSTS`)—— 里头是 Unsplash 的图库
 * 照片和**编出来的**点赞数(1280 / 956 / …)。那不是工作室印出来的东西。
 *
 * ⇒ 这张表是那些照片的**真理源**:工作室自己在后台传真图、排序、上下架。
 *
 * ## 图片列存的是「引用」,不是完整的 URL
 *
 * `cover_url` / `before_image_url` 两列,每格装的是**两种东西之一**:
 *
 * - 一个完整的 `https://…` 外链(工作室自己的 CDN / 微信相册);
 * - 一个 **R2 对象键**(`showcases/2026-11-16/abc.webp`)。
 *
 * 渲染时再解析成能用的地址 —— 这样 CDN 域名换了**不用改库**。
 * 解析在 `features/showcase/lib/case-image.ts`。
 *
 * ## 「下架」而不是「删」
 *
 * 跟仓库里其它后台一致(订单行留着、案例是营销资产)。下架之后前台不摆,
 * 后台还能看见、还能重新上架。
 *
 * ## 迁移脚本
 *
 * `scripts/apply-showcase-schema.ts`(幂等,**不播种任何一行**)。
 */
export const storefrontCase = pgTable(
  "storefront_case",
  {
    id: text("id").primaryKey(),
    /** 标题(中文) */
    title: text("title").notNull(),
    /** 标题(英文)—— 空 ⇒ 用中文那份 */
    titleEn: text("title_en"),
    /** 一句话说明(中文)—— 案例图下面那行字 */
    description: text("description"),
    /** 一句话说明(英文) */
    descriptionEn: text("description_en"),
    /**
     * 成品图 —— **外链或 R2 对象键**
     *
     * notNull:没有图的案例在案例墙上是一个空盒子,没有意义 ⇒ 后台**必填**。
     */
    coverUrl: text("cover_url").notNull(),
    /** 原图 —— 可空;没有它就没有 before/after 翻转 */
    beforeImageUrl: text("before_image_url"),
    /** 作者名(顾客昵称 / 「工作室实拍」) */
    authorName: text("author_name").notNull().default(""),
    /** 商品型号(R/A/P/RM/LB/M)—— 案例角上的那个小徽标 */
    productTypeCode: text("product_type_code"),
    /** 关联商品(handle)—— 点了能跳到那件商品;空 = 不跳 */
    productHandle: text("product_handle"),
    /** 点赞数 —— 工作室自己填(0 = 不显示) */
    likes: integer("likes").notNull().default(0),
    /** 排序 —— 小的在前 */
    sortOrder: integer("sort_order").notNull().default(0),
    /** 上架 / 下架 */
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 前台只读上架的,按 sort_order 排 —— 一条索引全覆盖
    index("storefront_case_active_sort_idx").on(t.isActive, t.sortOrder),
  ]
);

export type StorefrontCaseRow = typeof storefrontCase.$inferSelect;
export type NewStorefrontCaseRow = typeof storefrontCase.$inferInsert;

// ============================================
// 2026-12-09：商城 AI 预览记录（关掉窗口也能找回来）
// ============================================
//
// 商城定制页的 AI 预览原来**只存在浏览器内存里**（`previewUrl` 是一个
// React state）—— 用户生成完不小心关掉窗口 / 换台设备，那张图就再也找不
// 回来了：R2 上明明有，但没有任何一条记录指向它。
//
// 这张表按**用户**存下每次生成：原图 / 效果图 / 风格 / 商品。
//   - 列表页 `/account/ai-previews` 读它
//   - 工作台在生成完成时写一条
//
// ## 为什么把 task_id 也存下来
//
// apimart 是**异步**的（实测 4~5 分钟出图）。用户可能等不及关掉窗口 ——
// 那时任务还在上游跑。列表页拿这个 task_id 去查单，出了图就补落库，
// 用户不用重新生成一次（也不用再花一次上游的钱）。
//
// ## 名字是**快照**
//
// `style_name` / `product_title` 存的是**生成当时**的名字 —— 后台后来把
// 风格改名了，历史记录仍显示当时那个名字（跟订单里的商品标题一个道理）。
//
// ## 迁移
//
// `scripts/apply-ai-preview-schema.ts`（幂等，**不播种任何一行**）。

/** 商城 AI 预览的状态 —— 跟 apimart 的异步任务对齐 */
export const aiPreviewStatusValues = [
  "processing",
  "completed",
  "failed",
] as const;
export type AiPreviewStatus = (typeof aiPreviewStatusValues)[number];

export const aiPreview = pgTable(
  "ai_preview",
  {
    id: text("id").primaryKey(),
    /** 归属用户 —— 列表只查自己的 */
    userId: text("user_id").notNull(),
    status: text("status", { enum: ["processing", "completed", "failed"] })
      .notNull()
      .default("processing"),
    /** 上游异步任务号（`ai_original` 这种不调上游的是 null） */
    taskId: text("task_id"),
    /** 上游模型 id —— 查单要用（`apimart_gpt_image` 等） */
    model: text("model"),
    /** 商品 handle —— 点了能回到那件商品 */
    productHandle: text("product_handle"),
    /** 商品标题**快照** */
    productTitle: text("product_title"),
    /** 风格 id（全局字典或这件商品自定义的） */
    styleId: text("style_id"),
    /** 风格名**快照** */
    styleName: text("style_name"),
    /** 上传的原图（R2 永久地址） */
    originalImageUrl: text("original_image_url").notNull(),
    /** 生成的效果图（R2 永久地址）—— 没出图之前是 null */
    previewImageUrl: text("preview_image_url"),
    /** 失败原因（给用户看的简述） */
    error: text("error"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    /**
     * 最后一次**变动**时间。
     *
     * 查单兜底会用它做节流：`processing` 的行 20 秒内不重复打上游
     * （付款成功页那种轮询会把这个接口打很多次）。
     */
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    // 列表：WHERE user_id = ? ORDER BY created_at DESC
    index("ai_preview_user_created_idx").on(t.userId, t.createdAt),
    // 查单：WHERE task_id = ?
    index("ai_preview_task_id_idx").on(t.taskId),
  ]
);

export type AiPreviewRow = typeof aiPreview.$inferSelect;
export type NewAiPreviewRow = typeof aiPreview.$inferInsert;

/* -------------------------------------------------------------------------- */
/*  NFC 宠物吊牌（2026-12-13）                                                  */
/* -------------------------------------------------------------------------- */

/**
 * 宠物档案 —— NFC 吊牌点开看到的**内容**
 *
 * ## 内容与卡分离
 *
 * `code` 是写进标签（NDEF URI）的短码，档案内容改多少次、换几张贴纸都不动它。
 * 标签坏了换一张、写**同一个 code**，页面内容照旧。
 *
 * ## 认领
 *
 * 工作室先建档案（`status = "draft"`，name 可以是占位空串），把
 * `/pet/claim/<claimToken>` 发给客户；客户登录后认领，`ownerUserId` 填上、
 * `status` 变 `active`。淘宝单 / 线下单走同一条路。
 */
export const petProfile = pgTable(
  "pet_profile",
  {
    id: text("id").primaryKey(),
    /** 写进标签的短码（大写 Crockford base32，10 位） */
    code: text("code").notNull(),
    /** 归属用户 —— null = 工作室代建 / 未认领 */
    ownerUserId: text("owner_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
    /** 名字（draft 时可以是空串） */
    name: text("name").notNull().default(""),
    /** 物种：dog / cat / other */
    species: text("species", { enum: ["dog", "cat", "other"] })
      .notNull()
      .default("other"),
    breed: text("breed"),
    /** 性别：male / female / unknown */
    gender: text("gender", { enum: ["male", "female", "unknown"] })
      .notNull()
      .default("unknown"),
    /** 生日（YYYY-MM-DD）—— 用文本避开时区 */
    birthday: text("birthday"),
    /** 到家日（YYYY-MM-DD） */
    adoptedAt: text("adopted_at"),
    /**
     * 性格标签 —— **逗号分隔**（最多 6 个，每个 ≤8 字）
     *
     * 公开页把它们摆成名字下面的一排小胶囊（2026-12-13 版式重做时加的）。
     * 存字符串而不是数组：标签本来就少，逗号分隔在后台 / 迁移里都更好改。
     */
    traits: text("traits"),
    /**
     * 今天的心情（`pet-moments.ts` 的 `PET_MOODS` 之一，可空）
     *
     * **只在 `moodDay` 是今天（北京时间）时显示** —— 隔天自动「过期」，
     * 不需要定时任务去清。情绪化改版（2026-12-13）加的。
     */
    mood: text("mood"),
    /** 心情是哪天设的（YYYY-MM-DD，北京时间） */
    moodDay: text("mood_day"),
    /**
     * 小习惯标签墙 —— **逗号分隔**（跟 `traits` 同一个存储口径）
     *
     * 「爱趴键盘」「听到零食袋就飞奔」这种只属于这只宠物的细节，页面上
     * 是散落的彩色贴纸。
     */
    habits: text("habits"),
    /**
     * 体重（自由文本，比如「28」或「4.5kg」）
     *
     * 不强行换算单位 —— 有人填公斤、有人填斤，填什么显示什么。
     */
    weightKg: text("weight_kg"),
    /** 是否绝育（null = 没填，页面上就不显示这个徽标） */
    neutered: boolean("neutered"),
    /** 是否接种过疫苗（null = 没填） */
    vaccinated: boolean("vaccinated"),
    bio: text("bio"),
    /**
     * 页面风格模板 id（见 `features/nfc-pet/lib/pet-theme.ts`）
     *
     * 版式只有一份，换的是**一组颜色 token**。老档案 / 非法值一律按 `cream`
     * 渲染（`normalizePetTheme()` 兜底），所以这一列用普通 text、给个默认值就够。
     */
    theme: text("theme").notNull().default("cream"),
    /** R2 object key（不是完整 URL —— 换 bucket / 域名时还能用） */
    avatarKey: text("avatar_key"),
    coverKey: text("cover_key"),
    /**
     * 丢失模式 —— **默认开**（工作室 2026-12-13 定的：「要」）
     *
     * 开着才在公开页显示联系方式；没填联系方式时横幅也不出现。
     */
    lostMode: boolean("lost_mode").notNull().default(true),
    /** 丢失时的一句备注（「他叫豆豆，怕生」） */
    lostNote: text("lost_note"),
    contactPhone: text("contact_phone"),
    contactWechat: text("contact_wechat"),
    /** draft = 还没认领；active = 正常；disabled = 已停用（售后追溯用） */
    status: text("status", { enum: ["draft", "active", "disabled"] })
      .notNull()
      .default("draft"),
    /** 认领 token（一次性，7 天过期） */
    claimToken: text("claim_token"),
    claimExpiresAt: timestamp("claim_expires_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("pet_profile_code_uniq").on(t.code),
    index("pet_profile_owner_idx").on(t.ownerUserId),
    index("pet_profile_claim_token_idx").on(t.claimToken),
  ]
);

export type PetProfileRow = typeof petProfile.$inferSelect;
export type NewPetProfileRow = typeof petProfile.$inferInsert;

/** 宠物照片墙（封面 / 头像另存在 profile 上） */
export const petPhoto = pgTable(
  "pet_photo",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => petProfile.id, { onDelete: "cascade" }),
    /** R2 object key */
    objectKey: text("object_key").notNull(),
    caption: text("caption"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("pet_photo_profile_idx").on(t.profileId, t.sortOrder)]
);

export type PetPhotoRow = typeof petPhoto.$inferSelect;

/**
 * 疫苗 / 健康记录（2026-12-13 第五版之后加的）
 *
 * 取代原来的「小习惯贴纸墙 / 本月报告 / 心情 / 悄悄话」那一套情感化内容 ——
 * 国内宠物主更在意的是「打没打疫苗」「上次体检是什么时候」，而且这些是
 * **访客也看得到**的硬信息（约等于宠物医院的病历本）。
 *
 * `kind` 只有两种：
 * - `vaccine` —— 疫苗（标题 = 疫苗名，`nextDueAt` = 下次到期日）
 * - `health`  —— 健康记录（体检 / 驱虫 / 就诊，`nextDueAt` 一般不用）
 */
export const petHealthRecord = pgTable(
  "pet_health_record",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => petProfile.id, { onDelete: "cascade" }),
    /** vaccine / health */
    kind: text("kind", { enum: ["vaccine", "health"] })
      .notNull()
      .default("health"),
    /** 标题：疫苗名 / 体检 / 驱虫 / 就诊 … */
    title: text("title").notNull(),
    /** 发生日期（YYYY-MM-DD）—— 文本避开时区 */
    recordedAt: text("recorded_at").notNull(),
    /** 下次到期日（YYYY-MM-DD，可空；疫苗用来提醒下一针） */
    nextDueAt: text("next_due_at"),
    note: text("note"),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("pet_health_record_profile_idx").on(
      t.profileId,
      t.kind,
      t.recordedAt
    ),
  ]
);

export type PetHealthRecordRow = typeof petHealthRecord.$inferSelect;
export type NewPetHealthRecordRow = typeof petHealthRecord.$inferInsert;

/**
 * 网盘链接（2026-12-13）
 *
 * 宠物页不托管相册 / 视频 / 音频 —— 主人把自己的网盘分享链接填在这里，
 * 页面只渲染成外链（`rel="noopener noreferrer nofollow"`）。
 *
 * 域名白名单在 `features/nfc-pet/lib/netdisk.ts`（只认常见网盘）。
 */
export const petLink = pgTable(
  "pet_link",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => petProfile.id, { onDelete: "cascade" }),
    /** 链接标题（空串 = 用网盘平台名兜底） */
    title: text("title").notNull().default(""),
    /** 已经校验 + 规范化的网盘地址 */
    url: text("url").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("pet_link_profile_idx").on(t.profileId, t.sortOrder)]
);

export type PetLinkRow = typeof petLink.$inferSelect;
export type NewPetLinkRow = typeof petLink.$inferInsert;

/**
 * 「悄悄话」—— 主人写给宠物的那些话（2026-12-13 情绪化改版）
 *
 * 默认**只有主人自己看得到**（`isPublic = false`）。页面上按时间倒序摆成
 * 时间轴，是「表达」而不是「展示」。
 */
export const petWhisper = pgTable(
  "pet_whisper",
  {
    id: text("id").primaryKey(),
    profileId: text("profile_id")
      .notNull()
      .references(() => petProfile.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    /** 主人选择公开时，拜访者也能看到（目前页面只给主人看） */
    isPublic: boolean("is_public").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [index("pet_whisper_profile_idx").on(t.profileId, t.createdAt)]
);

export type PetWhisperRow = typeof petWhisper.$inferSelect;

/**
 * 实体吊牌 —— 一张卡一行
 *
 * 卡上只写 `code` 对应的 URL；`tagUid` 只用于**对账 / 防重复写**，
 * **不做鉴权**（UID 可被克隆）。
 */
export const nfcTag = pgTable(
  "nfc_tag",
  {
    id: text("id").primaryKey(),
    code: text("code").notNull(),
    /** 标签 UID（写卡时回填） */
    tagUid: text("tag_uid"),
    /** blank = 还没写；written = 已写；locked = 已锁；retired = 报废 */
    status: text("status", { enum: ["blank", "written", "locked", "retired"] })
      .notNull()
      .default("blank"),
    /** 绑定的档案 —— 一张卡一个档案；换卡时把新卡指到同一个档案 */
    profileId: text("profile_id").references(() => petProfile.id, {
      onDelete: "set null",
    }),
    /** 关联的商城订单行（可选，方便售后对账） */
    orderItemId: text("order_item_id"),
    note: text("note"),
    writtenAt: timestamp("written_at"),
    lockedAt: timestamp("locked_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("nfc_tag_code_uniq").on(t.code),
    index("nfc_tag_status_idx").on(t.status),
    index("nfc_tag_profile_idx").on(t.profileId),
  ]
);

export type NfcTagRow = typeof nfcTag.$inferSelect;
export type NewNfcTagRow = typeof nfcTag.$inferInsert;

/** 扫码统计（只按天聚合，不存 IP / UA） */
export const petScanDaily = pgTable(
  "pet_scan_daily",
  {
    profileId: text("profile_id")
      .notNull()
      .references(() => petProfile.id, { onDelete: "cascade" }),
    /** YYYY-MM-DD（北京时间） */
    day: text("day").notNull(),
    count: integer("count").notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.profileId, t.day] })]
);
