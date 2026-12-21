/**
 * 「复制」功能共用的副本名生成（2026-12-21）
 *
 * 后台的模板 / 效果 / 商品 / 产品线都要支持「复制一份再改」，
 * 副本的名字要一眼看出是副本 —— 中文语境下「XX 副本」比 "XX copy" 好认。
 *
 * 规则：
 * - 第一个副本叫「XX 副本」
 * - 已经有「XX 副本」了 ⇒ 叫「XX 副本 2」「XX 副本 3」…
 * - 兜底：连撞 99 次（不可能）⇒ 拼一个随机尾巴，保证不重名
 *
 * 纯函数，不碰 DB —— 「哪些名字已被占用」由调用方查库后传进来。
 */
export function nextCopyName(
  taken: Iterable<string>,
  baseName: string
): string {
  const used = new Set(taken);
  const root = `${baseName.trim()} 副本`;
  if (!used.has(root)) return root;
  for (let i = 2; i <= 99; i++) {
    const candidate = `${root} ${i}`;
    if (!used.has(candidate)) return candidate;
  }
  return `${root} ${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}
