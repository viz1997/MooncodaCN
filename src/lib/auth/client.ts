"use client";

import { phoneNumberClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/**
 * 认证 API 的 base URL —— **浏览器里一律用当前源**
 *
 * ## 为什么不是 `NEXT_PUBLIC_APP_URL`
 *
 * 那个变量是**构建期内联**的。构建机上的值一旦跟用户实际访问的域名不一致
 * (线上真踩过:构建时配的是另一个域名,而实际访问的是 `https://aimake3d.com`),
 * 浏览器就会把 `get-session` 打到那个域名上:
 *
 * - 那个域名可能根本没解析 ⇒ `net::ERR_NAME_NOT_RESOLVED`(会话永远拿不到)
 * - 就算解析了,cookie 也是种在那个域名下的 ⇒ 当前站收不到,登录了还是访客
 *
 * 会话 cookie 本来就是**当前域名**的,所以认证请求必须同源。
 * `window.location.origin` 永远是准的 —— 预览部署、IP 访问、自定义域名都对。
 *
 * SSR 阶段还没有 `window`(这里的 `useSession` 只是给个 pending 初值,
 * 不会真的发请求),用 `NEXT_PUBLIC_APP_URL` 兜底即可。
 */
function resolveAuthApiBaseURL(): string {
  if (typeof window !== "undefined") {
    return `${window.location.origin}/api/auth`;
  }
  return `${process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000"}/api/auth`;
}

/**
 * 拼一个认证 API 的完整地址 —— 跟 `authClient` 用**同一个** base URL。
 * 别再在下面几个 fetch helper 里各写一遍 `NEXT_PUBLIC_APP_URL`。
 */
function authApiUrl(path: string): string {
  return `${resolveAuthApiBaseURL()}${path}`;
}

/**
 * Better Auth 客户端配置
 *
 * 此客户端用于在 React 组件中进行认证操作:
 * - 社交登录 (GitHub, Google)
 * - 邮箱密码登录
 * - 手机号 + 密码登录（2026-09-16）—— phoneNumberClient 暴露 authClient.phoneNumber.* + authClient.signIn.phoneNumber
 * - 会话管理
 * - 登出
 */
export const authClient = createAuthClient({
  /**
   * 认证 API 基础 URL —— 同源(见 `resolveAuthApiBaseURL` 的注释)
   */
  baseURL: resolveAuthApiBaseURL(),
  plugins: [phoneNumberClient()],
});

/**
 * 导出常用的认证方法，便于在组件中使用
 */
export const {
  // 会话相关
  useSession, // Hook: 获取当前会话状态
  getSession, // 函数: 获取会话 (非 Hook)

  // 登录方法
  signIn, // 登录 (邮箱密码或社交)

  // 登出方法
  signOut, // 登出当前会话

  // 注册方法
  signUp, // 注册新用户 (邮箱密码)
} = authClient;

/**
 * 发送密码重置邮件
 * 通过调用 Better Auth API 端点发送重置链接
 * @param email - 用户邮箱
 * @param redirectTo - 重置链接的跳转地址
 */
export async function forgetPassword(
  email: string,
  redirectTo = "/reset-password"
) {
  const response = await fetch(authApiUrl("/forget-password"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      redirectTo,
    }),
  });

  if (!response.ok) {
    throw new Error("Failed to send reset email");
  }

  return response.json();
}

/**
 * 重置密码
 * @param newPassword - 新密码
 * @param token - 重置令牌 (从 URL 获取)
 */
export async function resetPassword(newPassword: string, token: string) {
  const response = await fetch(authApiUrl("/reset-password"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      newPassword,
      token,
    }),
  });

  if (!response.ok) {
    throw new Error("Failed to reset password");
  }

  return response.json();
}

/**
 * 社交登录辅助函数
 */

/**
 * 使用 GitHub 登录
 * @param callbackURL - 登录成功后的跳转地址
 */
export async function signInWithGitHub(callbackURL = "/dashboard") {
  return signIn.social({
    provider: "github",
    callbackURL,
  });
}

/**
 * 使用 Google 登录
 * @param callbackURL - 登录成功后的跳转地址
 */
export async function signInWithGoogle(callbackURL = "/dashboard") {
  return signIn.social({
    provider: "google",
    callbackURL,
  });
}

/**
 * 邮箱密码登录
 * @param email - 用户邮箱
 * @param password - 用户密码
 * @param callbackURL - 登录成功后的跳转地址
 */
export async function signInWithEmail(
  email: string,
  password: string,
  callbackURL = "/dashboard"
) {
  return signIn.email({
    email,
    password,
    callbackURL,
  });
}

// ───────────────────────────────────────────────────────────────────────────
// 就地登录(2026-11-16)
// ───────────────────────────────────────────────────────────────────────────

/**
 * 就地登录用的**第二个**客户端 —— 懒创建
 *
 * ## 为什么单独一个(2026-11-16)
 *
 * 当时上面那个 `authClient` 的 `baseURL` 直接读 `NEXT_PUBLIC_APP_URL`:
 *
 * - 环境变量没配 ⇒ 退成 `http://localhost:3000`(部署到别处就全错)
 * - 配了但指向正式站 ⇒ 在预览部署里请求打到正式站,**cookie 种在正式站的
 *   域名上**,当前站收不到 ⇒ 登录「成功」了但还是访客
 *
 * 就地登录必须在**当前这个源**上跑 —— cookie 得种在当前域名下。
 * ⇒ `window.location.origin` 永远是准的。
 *
 * > 2026-11-20:上面那个 `authClient` 也改成同源了(线上真踩过 —— 构建期
 * > 烤进去的域名没配 DNS,`get-session` 直接 `ERR_NAME_NOT_RESOLVED`)。
 * > 这个就地客户端保留懒创建:它只在**点击那一刻**需要,SSR 阶段不该碰 `window`。
 *
 * ## 为什么懒创建
 *
 * `"use client"` 的模块在 SSR 时**也会**跑一遍模块体 —— 模块顶层读
 * `window` 会炸。放进函数里,就只在**点击那一刻**(浏览器里)执行。
 */
let inPlaceAuthClient: ReturnType<typeof createAuthClient> | null = null;

function getInPlaceAuthClient() {
  if (!inPlaceAuthClient) {
    inPlaceAuthClient = createAuthClient({
      baseURL: `${window.location.origin}/api/auth`,
    });
  }
  return inPlaceAuthClient;
}

/**
 * 就地登录 —— **不传 callbackURL**
 *
 * ## 为什么不传 callbackURL(这一条是整个「访客可先量」的关键)
 *
 * Better Auth 的 `/sign-in/email` 端点,body 里看到 `callbackURL` 就会:
 *
 * 1. 回一个 `Location` 头 + `{ redirect: true, url }`
 * 2. 客户端插件看到 `data.redirect` ⇒ `window.location.href = data.url`
 *
 * ⇒ **整页跳转**。整页跳转会冲掉浏览器内存里的模型 —— 用户量了半天的
 * 尺寸、姿态、支撑克重全没了(登录往返这种「接力」扛不住,仓库里那两个
 * 模型接力模块就是这么删掉的)。
 *
 * 不传 `callbackURL` 的话:服务端**照样**种会话 cookie(那一步跟
 * callbackURL 无关),但**不**触发跳转。cookie 种下之后由调用方决定怎么
 * 继续 —— 打印工作台那边是 `router.refresh()`:让页面的 RSC 重跑一遍,新的
 * 登录态 / 地址簿流下来,弹窗自己换成下单表单,**模型还在内存里**。
 *
 * @param email - 用户邮箱
 * @param password - 用户密码
 */
export async function signInWithEmailInPlace(email: string, password: string) {
  const client = getInPlaceAuthClient();
  const result = await client.signIn.email({ email, password });
  if (result.error) return result;

  // 会话 cookie 已经种下 —— 再确认一次(同源,不受 NEXT_PUBLIC_APP_URL 影响)
  try {
    await client.getSession();
  } catch {
    // 拿不到不算失败 —— 下一步 `router.refresh()` 会让服务端重读 cookie
  }
  return result;
}

/**
 * 邮箱密码注册
 * @param email - 用户邮箱
 * @param password - 用户密码
 * @param name - 用户名称
 */
export async function signUpWithEmail(
  email: string,
  password: string,
  name: string
) {
  return signUp.email({
    email,
    password,
    name,
  });
}

/**
 * 修改密码（已登录用户）
 * @param currentPassword - 当前密码
 * @param newPassword - 新密码
 */
export async function changePassword(
  currentPassword: string,
  newPassword: string
) {
  const response = await fetch(authApiUrl("/change-password"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    credentials: "include",
    body: JSON.stringify({
      currentPassword,
      newPassword,
    }),
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data?.message || "Failed to change password");
  }

  return data;
}

/**
 * 重新发送邮箱验证邮件
 * @param email - 用户邮箱
 */
export async function resendVerificationEmail(email: string) {
  const response = await fetch(authApiUrl("/send-verification-email"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email }),
  });

  if (!response.ok) {
    throw new Error("Failed to send verification email");
  }

  return response.json();
}

/**
 * 刷新会话
 * 用于在会话数据更新后强制刷新客户端状态
 */
export async function reloadSession() {
  return getSession();
}

// ───────────────────────────────────────────────────────────────────────────
// 手机号登录 helpers（2026-09-16）
// 镜像 signInWithEmail 模式 + 服务端 phoneNumber 插件端点
// ───────────────────────────────────────────────────────────────────────────

/**
 * 手机号 + 密码登录。
 *
 * 边界：
 *   - 用户已 verify 后才能用密码登录（plugin.requireVerification: true）
 *   - 若返回 PHONE_NUMBER_NOT_VERIFIED → 前端应自动转 OTP 流程
 *   - 若返回 PHONE_NUMBER_NOT_EXIST → 用户首次注册要走 OTP（不是这个端点）
 *   - 登录成功后浏览器跳转到 caller 提供的 callbackURL（不在 BA 端点 body）
 */
export async function signInWithPhone(phoneNumber: string, password: string) {
  return signIn.phoneNumber({
    phoneNumber,
    password,
  });
}

/**
 * 发送手机号 OTP（登录 / 重置密码前调）。
 * 不区分场景 —— 服务端根据请求来源决定用途。
 */
export async function sendPhoneOtp(phoneNumber: string) {
  return authClient.phoneNumber.sendOtp({ phoneNumber });
}

/**
 * 验证 OTP：
 *   - disableSession: false（默认）→ 验证成功即建立 session
 *   - signUpOnVerification 自动创建新用户（首次注册）
 *   - updatePhoneNumber: true（已登录用户改绑手机号）需要单独传
 */
export async function verifyPhoneOtp(
  phoneNumber: string,
  code: string,
  options?: { updatePhoneNumber?: boolean; disableSession?: boolean }
) {
  return authClient.phoneNumber.verify({
    phoneNumber,
    code,
    ...(options?.updatePhoneNumber ? { updatePhoneNumber: true } : {}),
    ...(options?.disableSession !== undefined
      ? { disableSession: options.disableSession }
      : {}),
  });
}

/**
 * 请求密码重置 OTP（手机号用户忘了密码时走这条）。
 * 不需要当前密码 —— 服务端发 OTP 到该手机号。
 */
export async function requestPhonePasswordReset(phoneNumber: string) {
  return authClient.phoneNumber.requestPasswordReset({ phoneNumber });
}

/**
 * 用 OTP 重置密码（手机号路径）。
 * 成功后用户即可用新密码走 signInWithPhone。
 */
export async function resetPhonePassword(
  phoneNumber: string,
  otp: string,
  newPassword: string
) {
  return authClient.phoneNumber.resetPassword({
    phoneNumber,
    otp,
    newPassword,
  });
}
