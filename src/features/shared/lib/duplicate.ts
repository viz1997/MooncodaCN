/**
 * 后台「复制」的公共口径(2026-12-21)
 *
 * 商品管理那几个后台实体(提示词模板 / 效果模板 / 商品 / 产品线 / 生图模型 /
 * 3D 引擎 / 案例展示 / 商城风格模板)都支持「复制一份再改」—— 名字统一加
 * ` (副本)` 后缀,让用户一眼看出这是复制出来的。
 *
 * 纯函数、零依赖,单测能直接喂脏输入。各实体自己的唯一键(code / handle /
 * slug)不能简单加后缀,那些由各自的 action 生成。
 */

/** 复制后缀(半角括号,跟工作室给的口径一致) */
export const DUPLICATE_NAME_SUFFIX = " (副本)";

/**
 * 给复制出来的记录起名字
 *
 * - 原名 trim 后为空 → 用「未命名」兜底,不产出只有后缀的名字
 * - 超过 maxLength 时截断原名,**保留后缀** —— 否则多个副本看起来跟原件一样
 * - maxLength 非法时给一个宽松上限,不抛错
 */
export function duplicateName(name: string, maxLength = 200): string {
  const raw = typeof name === "string" ? name.trim() : "";
  const base = raw.length > 0 ? raw : "未命名";
  const limit =
    Number.isFinite(maxLength) && maxLength > DUPLICATE_NAME_SUFFIX.length
      ? Math.floor(maxLength)
      : 200;

  if (base.length + DUPLICATE_NAME_SUFFIX.length <= limit) {
    return `${base}${DUPLICATE_NAME_SUFFIX}`;
  }
  return `${base.slice(0, limit - DUPLICATE_NAME_SUFFIX.length)}${DUPLICATE_NAME_SUFFIX}`;
}
