/**
 * NFC 吊牌 URL 的基地址（2026-12-13）
 *
 * ## 为什么要单独一个地址
 *
 * 标签是**只读**的 —— 写进去的 URL 十年内不能变。所以它必须跟主站**解耦**：
 *
 * - 主站换域名 / 换部署，吊牌还能 301 过去；
 * - 这个地址本身要长期持有、已备案、境内可访问。
 *
 * 地址由环境变量给：`NFC_TAG_BASE_URL`（服务端）或
 * `NEXT_PUBLIC_NFC_TAG_BASE_URL`（构建期内联），都没配时退回官方域名。
 *
 * > 注意：**改这个变量只影响之后写的新卡** —— 老卡里的地址是写死的。
 */

/** 没配环境变量时的兜底（官方域名） */
export const NFC_TAG_BASE_URL_FALLBACK = "https://aimake3d.com";

/**
 * 归一化基地址：
 * - 只接受 http / https
 * - 去掉末尾斜杠
 * - 解析失败 / 非法协议 → 退回兜底
 */
export function resolveNfcTagBaseUrl(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return NFC_TAG_BASE_URL_FALLBACK;
  try {
    const url = new URL(value);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return NFC_TAG_BASE_URL_FALLBACK;
    }
    const base = `${url.origin}${url.pathname}`.replace(/\/+$/, "");
    return base || url.origin;
  } catch {
    return NFC_TAG_BASE_URL_FALLBACK;
  }
}

/** 当前生效的基地址（服务端读环境变量；客户端 bundle 里读不到就用兜底） */
export const NFC_TAG_BASE_URL = resolveNfcTagBaseUrl(
  process.env.NFC_TAG_BASE_URL ??
    process.env.NEXT_PUBLIC_NFC_TAG_BASE_URL ??
    null
);
