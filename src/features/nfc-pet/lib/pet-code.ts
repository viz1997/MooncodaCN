/**
 * 吊牌短码（2026-12-13）
 *
 * ## 为什么不用标签 UID
 *
 * - UID 可以被克隆 / 伪造，**不能当鉴权**；
 * - 写卡之前就得先有码（先建档案、后写卡），UID 那时还不知道；
 * - 换一张标签要能继续用同一份档案 ⇒ 码必须存在**数据库**里，而不是只在卡里。
 *
 * ## 编码
 *
 * Crockford base32（去掉容易看错的 I / L / O / U），10 位 ≈ **50 bit**
 * 随机空间，肉眼也能从吊牌上读出来报给客服。
 *
 * 这个文件是纯函数（零 import）⇒ 能进 vitest 的 `unit` project。
 */

/** 字母表：Crockford base32（去掉 I / L / O / U） */
export const PET_CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 码长 */
export const PET_CODE_LENGTH = 10;

/**
 * 合法码的正则 —— `0-9 A-H J-K M-N P-T V-Z`，正好 10 位
 *
 * （从字母表生成，改字母表时正则跟着变，不会漂）
 */
export const PET_CODE_RE = new RegExp(
  `^[${"0-9A-HJKMNP-TV-Z"}]{${PET_CODE_LENGTH}}$`
);

/** 安全随机整数（0 ≤ n < max）；max 为 32 的倍数时没有取模偏差 */
function secureRandomInt(max: number): number {
  const buf = new Uint32Array(1);
  globalThis.crypto.getRandomValues(buf);
  return (buf[0] ?? 0) % max;
}

/**
 * 生成一个短码
 *
 * @param randomInt 注入随机源（单测用），默认走 `crypto.getRandomValues`
 */
export function generatePetCode(
  randomInt: (max: number) => number = secureRandomInt
): string {
  let out = "";
  for (let i = 0; i < PET_CODE_LENGTH; i++) {
    out += PET_CODE_ALPHABET[randomInt(PET_CODE_ALPHABET.length)] ?? "0";
  }
  return out;
}

/**
 * 归一化用户输入 / 标签上读到的码：
 *
 * - 转大写
 * - 去掉空格、连字符、其它符号
 * - Crockford 的易混字符映射：`O → 0`、`I/L → 1`
 */
export function normalizePetCode(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
}

/** 是不是合法的短码（归一化之后） */
export function isValidPetCode(raw: string): boolean {
  return PET_CODE_RE.test(normalizePetCode(raw));
}

/** 站内路径：`/pet/<code>` */
export function petPath(code: string): string {
  return `/pet/${encodeURIComponent(code)}`;
}

/** 写进标签的完整 URL：`<base>/pet/<code>` */
export function tagUrl(baseUrl: string, code: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${petPath(code)}`;
}

/** 认领路径：`/pet/claim/<token>` */
export function claimPath(token: string): string {
  return `/pet/claim/${encodeURIComponent(token)}`;
}
