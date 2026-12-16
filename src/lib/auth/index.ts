import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { admin } from "better-auth/plugins";
import { phoneNumber } from "better-auth/plugins/phone-number";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import * as schema from "@/db/schema";
import { user } from "@/db/schema";
import {
  ResetPasswordEmail,
  VerifyEmailEmail,
} from "@/features/mail/templates/primary-action-email";
import { sendEmail } from "@/features/mail/utils";
import { sendOTP } from "@/features/sms";
import { consumeWechatOtp, hasWechatOtp } from "@/features/wechat";

/**
 * 微信小程序登录 · magic code
 *
 * `/api/auth/wechat-phone-login` 路由把 code2Session 结果 put 到 otp-store 后，
 * 调 `auth.api.verifyPhoneNumber({ phoneNumber, code: "WECHAT_VERIFIED" })`。
 * 收到这个 magic code 的 verifyOTP 钩子就在 otp-store 查对应 phone 是否有
 * 待消费的 payload —— 没有就返 false 拒绝。
 *
 * 安全性靠 otp-store 的 5 分钟 TTL + 单一 phoneNumber 绑定（见
 * `src/features/wechat/otp-store.ts`）；伪造 magic code 但没对应 phone
 * payload 会被 hasWechatOtp 拦下。
 */
const WECHAT_VERIFIED_MAGIC_CODE = "WECHAT_VERIFIED";

export const isResendConfigured = Boolean(process.env.RESEND_API_KEY);

/**
 * Better Auth 服务端配置
 *
 * 此文件配置 Better Auth 的核心功能:
 * - 数据库适配器 (Drizzle + PostgreSQL)
 * - OAuth 提供商 (GitHub, Google)
 * - 会话配置
 * - 用户自定义字段
 */
/**
 * 受信任来源（2026-12-11）
 *
 * 正式站点 + 备案期间常用的直连地址（`IP:3303` / localhost）。
 * 额外来源走 `BETTER_AUTH_TRUSTED_ORIGINS`（逗号分隔），不用改代码。
 *
 * 背景：只信任 `NEXT_PUBLIC_APP_URL` 时，用 `http://<IP>:3303` 打开站点
 * 登录会被 Better Auth 判 `Invalid origin` 回 403。
 */
function resolveTrustedOrigins(): string[] {
  const extra = (process.env.BETTER_AUTH_TRUSTED_ORIGINS ?? "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
  const origins = [
    process.env.NEXT_PUBLIC_APP_URL,
    process.env.BETTER_AUTH_URL,
    ...extra,
    "http://localhost:3000",
    "http://localhost:3303",
    "http://127.0.0.1:3000",
    "http://127.0.0.1:3303",
  ].filter((origin): origin is string => Boolean(origin && origin.length > 0));
  return Array.from(new Set(origins));
}

export const auth = betterAuth({
  /**
   * 基础 URL 配置
   * 用于 OAuth 回调和邮件链接
   */
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",

  /**
   * 信任的来源
   * 允许从这些来源发起认证请求
   */
  trustedOrigins: resolveTrustedOrigins(),

  /**
   * Cookie 安全属性（2026-12-11）
   *
   * 默认按 `baseURL` 是 https ⇒ cookie 带 `Secure`。备案期间用
   * `http://IP:3303` 访问时浏览器不会保存 `Secure` cookie ⇒ 登录成功但
   * 会话不持久。临时用 `BETTER_AUTH_INSECURE_COOKIES=true` 关掉；
   * 备案通过、只用 https 域名后把这个环境变量删掉。
   */
  advanced: {
    useSecureCookies: process.env.BETTER_AUTH_INSECURE_COOKIES !== "true",
  },

  /**
   * 数据库配置
   * 使用 Drizzle 适配器连接 PostgreSQL
   *
   * 启用 experimental.joins 后，Better Auth 会走
   * db.query.<model>.findFirst({ with: ... }) 路径，
   * 避免 fallback join（两次查询 + catch 后吞错日志）。
   * 前提是 schema 里给 auth 表配好 relations() —— 见 src/db/schema.ts。
   */
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: schema.user,
      session: schema.session,
      account: schema.account,
      verification: schema.verification,
    },
  }),

  /**
   * 实验特性
   *
   * experimental.joins: true
   * - findSession 等带 join 的查询改用 Drizzle relational query（单 SQL）
   * - 替代 fallback join（双查询 + 静默吞错）
   * - 需要 schema.ts 中已为 user/session/account/verification 声明 relations()
   */
  experimental: {
    joins: true,
  },

  /**
   * 用户自定义字段配置
   * 将 role, banned, bannedReason, needsVerification 字段包含在会话用户中
   */
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: false, // 用户不能通过注册/更新设置此字段
      },
      banned: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false, // 用户不能通过注册/更新设置此字段
      },
      bannedReason: {
        type: "string",
        required: false,
        input: false, // 用户不能通过注册/更新设置此字段
      },
      needsVerification: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false, // 仅管理员创建时设置
      },
      phoneNumber: {
        type: "string",
        required: false,
        input: false, // 通过 OTP 端点修改（plugin phoneNumber）
      },
      phoneNumberVerified: {
        type: "boolean",
        required: false,
        defaultValue: false,
        input: false,
      },
    },
  },

  /**
   * 邮箱密码认证配置
   */
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: isResendConfigured,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Reset your password - Mooncoda",
        react: ResetPasswordEmail({
          resetUrl: url,
          name: user.name || "there",
        }),
      });
    },
  },

  /**
   * 邮箱验证配置
   */
  ...(isResendConfigured
    ? {
        emailVerification: {
          sendOnSignUp: true,
          sendVerificationEmail: async ({ user, url }) => {
            // 2026-09-16：手机号注册用户的占位邮箱（${phone}@noreply.${APP_DOMAIN}）
            // 不应该真发邮件 —— Resend 会 550 bounce。直接 return。
            if (user.email.includes("@noreply.")) return;
            await sendEmail({
              to: user.email,
              subject: "Verify your email - Mooncoda",
              react: VerifyEmailEmail({
                verifyUrl: url,
                name: user.name || "there",
              }),
            });
          },
        },
      }
    : {}),

  /**
   * 手机号 + 密码登录（Better Auth phoneNumber 插件，2026-09-16）
   *
   * 与 emailAndPassword 共存：同一 user 可同时绑邮箱 + 手机号，
   * account 表 providerId="credential" 的 password 哈希被两条路径共用。
   *
   * 关键决策：
   *   - requireVerification: true —— 新用户必须先 OTP 验证才能用密码登录
   *   - signUpOnVerification: 手机号首次注册自动 createUser；email 用占位 ${phoneDigits}@noreply.${APP_DOMAIN}
   *   - phoneNumberValidator: E.164 正则，存储格式规范
   *   - sendOTP: 调 src/features/sms/utils.sendOTP（dev console.log / prod Inngest / fallback 阿里云）
   *   - sendPasswordResetOTP: 复用 sendOTP，template 切 "reset"
   *
   * 关联：drizzle/0041_phone_auth.sql 已加 user.phone_number / user.phone_number_verified 列
   */
  plugins: [
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
    }),
    phoneNumber({
      sendOTP: async ({ phoneNumber: phone, code }) => {
        await sendOTP({ phoneNumber: phone, code, template: "login" });
      },
      sendPasswordResetOTP: async ({ phoneNumber: phone, code }) => {
        await sendOTP({ phoneNumber: phone, code, template: "reset" });
      },
      phoneNumberValidator: (phone) => /^\+\d{8,15}$/.test(phone),
      signUpOnVerification: {
        getTempEmail: (phone) =>
          `${phone.replace(/\D/g, "")}@noreply.${process.env.NEXT_PUBLIC_APP_DOMAIN ?? "mooncoda.com"}`,
        // getTempName 缺省默认就是 phoneNumber 本身
      },
      requireVerification: true,
      otpLength: 6,
      expiresIn: 300, // 5 分钟
      allowedAttempts: 5,
      // 2026-09-16：微信小程序登录 —— `/api/auth/wechat-phone-login` 路由把
      // code2Session 结果 put 到 wechatOtpStore 后调 verifyPhoneNumber
      // { code: "WECHAT_VERIFIED" }。这里只信任这个 code，其他 OTP 流不受影响
      // （sendOTP 仍是真实 6 位数字）。
      verifyOTP: async ({ phoneNumber, code }) => {
        if (code !== WECHAT_VERIFIED_MAGIC_CODE) return false;
        return await hasWechatOtp(phoneNumber);
      },
      // 2026-09-16：验证成功后（无论是 OTP 流还是微信流），把 otp-store 里
      // 的微信 payload 写回 user 表的 wechat_openid / unionid 字段。
      // 微信流程：consume 拿 payload → UPDATE user SET wechat_openid=...
      // 常规 OTP 流：otp-store 没东西 → 直接略过，user.wechat_openid 保持 NULL
      callbackOnVerification: async ({ phoneNumber, user: createdUser }) => {
        const payload = await consumeWechatOtp(phoneNumber);
        if (!payload?.openid) return;
        await db
          .update(user)
          .set({
            wechatOpenid: payload.openid,
            wechatUnionid: payload.unionid ?? null,
            lastLoginAt: new Date(),
          })
          .where(eq(user.id, createdUser.id));
      },
    }),
  ],

  /**
   * OAuth 社交登录提供商配置
   * 目前仅支持邮箱密码登录，Google 登录已禁用
   */
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID || "",
      clientSecret: process.env.GITHUB_CLIENT_SECRET || "",
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID || "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
    },
  },

  /**
   * 会话配置
   */
  session: {
    // 会话过期时间: 7 天
    expiresIn: 60 * 60 * 24 * 7,
    // 刷新阈值: 1 天 (会话剩余不足 1 天时自动刷新)
    updateAge: 60 * 60 * 24,
    // 使用 Cookie 存储会话
    cookieCache: {
      enabled: true,
      maxAge: 60 * 5, // 5 分钟缓存
    },
  },
});

/**
 * 导出类型以供其他模块使用
 */
export type Auth = typeof auth;
