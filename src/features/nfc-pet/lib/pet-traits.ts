/**
 * 性格标签（2026-12-13）
 *
 * 库里存**逗号分隔的字符串**（后台 / 迁移好改），页面上要一排胶囊。
 * 纯函数，零 import —— 能进 vitest 的 `unit` project。
 */

/**
 * 拆标签
 *
 * - 中英文逗号、顿号、空格都算分隔符
 * - 去重、每个最多 8 个字、最多 6 个（摆太多会糊）
 */
export function parseTraits(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,，、\s]+/)) {
    const tag = part.trim().slice(0, 8);
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    out.push(tag);
    if (out.length >= 6) break;
  }
  return out;
}
