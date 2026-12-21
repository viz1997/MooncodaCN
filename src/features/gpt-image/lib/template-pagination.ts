/**
 * 提示词模板管理页的分页口径(纯函数,零 import)
 *
 * 管理端模板数量越来越多(2026-12-21 一次就加了 80 条),而每条的 prompt
 * 有几 KB —— 一次性把全表吐给浏览器既慢又占内存。所以列表改服务端分页:
 * 接口收 page / pageSize,只回当页的行 + 总数。
 *
 * 口径放在零依赖的纯文件里,单测能直接喂脏输入,不用起数据库。
 */

/** 每页默认卡片数(网格是 2 列,6 行一页) */
export const TEMPLATE_PAGE_SIZE_DEFAULT = 12;

/** 每页上限 —— 防止一个超大 pageSize 把全表又拉回来 */
export const TEMPLATE_PAGE_SIZE_MAX = 100;

export interface TemplatePagination {
  page: number;
  pageSize: number;
}

function toPositiveInt(value: unknown, fallback: number): number {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.floor(value);
  }
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.floor(parsed);
  }
  return fallback;
}

/**
 * 把 URL 上的 page / pageSize 收敛到合法范围
 *
 * - 缺省 / NaN / 非法字符串 → 默认值
 * - page 至少 1
 * - pageSize 夹在 [1, 100]
 */
export function normalizeTemplatePage(
  rawPage: unknown,
  rawPageSize: unknown = TEMPLATE_PAGE_SIZE_DEFAULT
): TemplatePagination {
  return {
    page: Math.max(1, toPositiveInt(rawPage, 1)),
    pageSize: Math.min(
      TEMPLATE_PAGE_SIZE_MAX,
      Math.max(1, toPositiveInt(rawPageSize, TEMPLATE_PAGE_SIZE_DEFAULT))
    ),
  };
}

/** 总页数(空列表也算 1 页,避免前端出现 0 页的怪状态) */
export function templatePageCount(total: number, pageSize: number): number {
  if (!Number.isFinite(total) || total <= 0) return 1;
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}
