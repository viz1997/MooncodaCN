/**
 * NAS 存储（WebDAV）—— 模型文件的**服务器中转**目的地（2026-12-09）
 *
 * ## 为什么是「服务器中转」而不是浏览器直传
 *
 * NAS 只开了公网 WebDAV / SFTP。浏览器直传要：
 *   - 把 NAS 账号放进前端（F12 就能拿到，能删整个共享目录）
 *   - NAS 支持 CORS（大多数 WebDAV 不发 CORS 头）
 *   - NAS 直接暴露公网
 *
 * 所以链路是：**浏览器 → 本站服务器（分片）→ 服务器用 WebDAV 写 NAS**。
 * NAS 凭据只在本服务器的环境变量里。
 *
 * ## 环境变量
 *
 * - `NAS_WEBDAV_URL`        WebDAV 根地址（例：`https://nas.example.com/webdav`）
 * - `NAS_WEBDAV_USERNAME`   专用账号
 * - `NAS_WEBDAV_PASSWORD`   专用密码
 * - `NAS_MODEL_TOKEN_SECRET` 模型下载链接的签名密钥（可省，退回 `BETTER_AUTH_SECRET`）
 * - `NAS_MODEL_URL_BASE`    下载链接的站点前缀（可省）。不配 ⇒ 存**相对地址**
 *                           `/api/print-orders/model/<token>` —— 后台在哪个域名/端口
 *                           打开就解析到哪，备案被拦期间（只能用 IP:端口 访问）
 *                           也能下载。配了 ⇒ 用绝对地址（例：`https://aimake3d.com`）
 * - `NAS_UPLOAD_TMP_DIR`    服务器临时文件目录（可省，默认 `os.tmpdir()`）
 *
 * 没配 `NAS_WEBDAV_URL` ⇒ 整个 NAS 模式关闭，继续走 R2（零回归）。
 *
 * ## 模型下载链接
 *
 * NAS 上的文件不直接暴露给顾客/工作室 —— 走本站的
 * `/api/print-orders/model/<token>`，token = HMAC(对象键)。链接长期有效
 * （工作室可能过几天才下载），拿到链接的人才能下（跟 R2 公开链接同一个信任模型）。
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";

import { printOrderPrefix } from "@/features/print-quote/lib/upload-key";

function env(name: string): string {
  return process.env[name]?.trim() ?? "";
}

export function isNasStorageConfigured(): boolean {
  return Boolean(
    env("NAS_WEBDAV_URL") &&
      env("NAS_WEBDAV_USERNAME") &&
      env("NAS_WEBDAV_PASSWORD") &&
      nasTokenSecret()
  );
}

function nasTokenSecret(): string | null {
  const secret = env("NAS_MODEL_TOKEN_SECRET") || env("BETTER_AUTH_SECRET");
  return secret.length > 0 ? secret : null;
}

function appBaseUrl(): string {
  /*
   * 默认**相对地址**：备案被拦期间站点只能用 IP:端口 访问，写死
   * `https://aimake3d.com` 会让工作室点下载时打不开。相对地址跟着当前
   * 访问的源走，两种访问方式都能下载。要绝对地址就配 `NAS_MODEL_URL_BASE`。
   */
  return env("NAS_MODEL_URL_BASE").replace(/\/$/, "");
}

function webdavBase(): string {
  return env("NAS_WEBDAV_URL").replace(/\/$/, "");
}

function basicAuth(): string {
  const user = env("NAS_WEBDAV_USERNAME");
  const pass = env("NAS_WEBDAV_PASSWORD");
  return `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
}

function encodePath(objectKey: string): string {
  return objectKey
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function objectUrl(objectKey: string): string {
  return `${webdavBase()}/${encodePath(objectKey)}`;
}

/* -------------------------------------------------------------------------- */
/* 模型下载 token                                                              */
/* -------------------------------------------------------------------------- */

function signObjectKey(secret: string, encodedKey: string): string {
  return createHmac("sha256", secret).update(encodedKey).digest("base64url");
}

/** 生成一个长期有效的模型下载 token（HMAC 对象键） */
export function createNasModelToken(objectKey: string): string | null {
  const secret = nasTokenSecret();
  if (!secret) return null;
  const encoded = Buffer.from(objectKey, "utf8").toString("base64url");
  return `${encoded}.${signObjectKey(secret, encoded)}`;
}

/** 校验 token → 对象键；伪造 / 篡改返回 null */
export function verifyNasModelToken(token: string): string | null {
  const secret = nasTokenSecret();
  if (!secret) return null;
  const dot = token.lastIndexOf(".");
  if (dot <= 0) return null;
  const encoded = token.slice(0, dot);
  const signature = token.slice(dot + 1);
  const expected = signObjectKey(secret, encoded);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    return Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return null;
  }
}

/** 站内下载地址（工作室 / 后台点它） */
export function getNasModelUrl(objectKey: string): string | null {
  const token = createNasModelToken(objectKey);
  if (!token) return null;
  return `${appBaseUrl()}/api/print-orders/model/${encodeURIComponent(token)}`;
}

/** 这个 modelUrl 是不是服务端给这个对象键签出来的 */
export function isOwnNasModelUrl(
  modelUrl: string,
  objectKey: string,
  userId: string
): boolean {
  if (!objectKey.startsWith(printOrderPrefix(userId))) return false;
  const rest = objectKey.slice(printOrderPrefix(userId).length);
  if (!/^[\w-]+\/[\w.-]+\.[a-z0-9]+$/.test(rest)) return false;
  const expected = getNasModelUrl(objectKey);
  return expected !== null && expected === modelUrl;
}

/* -------------------------------------------------------------------------- */
/* WebDAV 读写                                                                 */
/* -------------------------------------------------------------------------- */

async function ensureDirectories(objectKey: string): Promise<void> {
  const segments = objectKey.split("/").filter((s) => s.length > 0);
  // 最后一段是文件，其余是目录
  for (let i = 1; i < segments.length; i++) {
    const dirKey = segments.slice(0, i).join("/");
    const res = await fetch(objectUrl(dirKey), {
      method: "MKCOL",
      headers: { Authorization: basicAuth() },
      signal: AbortSignal.timeout(30_000),
    });
    // 201 建好 / 405 已存在 / 301 带斜杠 —— 都算可用
    if (
      !res.ok &&
      res.status !== 405 &&
      res.status !== 301 &&
      res.status !== 409
    ) {
      throw new Error(`NAS 建目录失败(${res.status}): ${dirKey}`);
    }
  }
}

/** 把服务器上的临时文件写到 NAS（大文件可能要几分钟） */
export async function uploadFileToNas(
  objectKey: string,
  tempPath: string
): Promise<void> {
  await ensureDirectories(objectKey);
  const info = await stat(tempPath);
  // 流式上传 —— 300MB 模型不能整个读进内存（服务器内存有限）
  const body = createReadStream(tempPath);
  const init: RequestInit & { duplex: "half" } = {
    method: "PUT",
    headers: {
      Authorization: basicAuth(),
      "Content-Type": "application/octet-stream",
      "Content-Length": String(info.size),
    },
    body: body as unknown as ReadableStream,
    duplex: "half",
    signal: AbortSignal.timeout(30 * 60_000),
  };
  const res = await fetch(objectUrl(objectKey), init);
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(
      `NAS 写入失败(${res.status})${text ? `: ${text.slice(0, 200)}` : ""}`
    );
  }
}

/** 对象在 NAS 上存不存在（建单时校验，工作室是照着这个链接去取件的） */
export async function nasObjectExists(objectKey: string): Promise<boolean> {
  try {
    const res = await fetch(objectUrl(objectKey), {
      method: "HEAD",
      headers: { Authorization: basicAuth() },
      signal: AbortSignal.timeout(30_000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** 从 NAS 读一个对象（下载代理用）；不存在 / 失败返回 null */
export async function fetchNasObject(
  objectKey: string
): Promise<Response | null> {
  try {
    const res = await fetch(objectUrl(objectKey), {
      method: "GET",
      headers: { Authorization: basicAuth() },
      signal: AbortSignal.timeout(15 * 60_000),
    });
    return res.ok ? res : null;
  } catch {
    return null;
  }
}
