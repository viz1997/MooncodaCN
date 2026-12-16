/**
 * 上传目录（2026-12-08）
 *
 * `/api/public/upload` 原来**写死**在 `public-uploads/{date}/`。商品图（详情图 /
 * 缩略图 / 封面）是**后台维护的资产**，跟顾客随手传的参考图不是一类东西 ⇒
 * 要有一个**专门文件夹**，文件管理页里一眼能找到。
 *
 * ## 为什么是白名单
 *
 * `folder` 是客户端提交的表单字段。**不加白名单**就等于让任何人把对象写到
 * 桶里任意前缀（`../../`、覆盖别的模块的目录）⇒ 这里只认下面这几个值，
 * 认不出来一律退回默认 `public-uploads`。
 *
 * ## 零 import
 *
 * 服务端（`/api/public/upload`）和客户端（`ImageUploadInput`）都要用 ⇒
 * 不能引 `@/db` / `server-only`。
 */

/** 允许的上传目录 */
export const UPLOAD_FOLDERS = ["public-uploads", "product-images"] as const;

export type UploadFolder = (typeof UPLOAD_FOLDERS)[number];

/** 没传 / 认不出来时的默认目录（跟改造前一个字节都不差） */
export const DEFAULT_UPLOAD_FOLDER: UploadFolder = "public-uploads";

/** 把客户端传来的值收敛成合法目录 */
export function normalizeUploadFolder(
  value: string | null | undefined
): UploadFolder {
  const trimmed = (value ?? "").trim();
  for (const folder of UPLOAD_FOLDERS) {
    if (folder === trimmed) return folder;
  }
  return DEFAULT_UPLOAD_FOLDER;
}
