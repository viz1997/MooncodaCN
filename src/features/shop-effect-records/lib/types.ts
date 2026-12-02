/**
 * 商城后端（Mooncada / Go）2D 生图记录的视图类型
 *
 * 2026-12-02 新增。这一页**只查、只下**，不导入数据：
 *
 * - 记录还在对方项目的 MongoDB `2d_effects` 集合里（Go 服务读它）
 * - 本站后台通过对方的 `GET /v1/effect/admin/list` / `detail` **实时查询**
 * - 结果图 / 原图走对方的带签名地址，再经本站 `/api/admin/shop-effect-records/image`
 *   代理给浏览器（下载也走这条路由）
 *
 * ⇒ 本站数据库**不新增**任何表，也不需要 Mongo 驱动。
 */

/** 上游记录（已经过 normalize） */
export interface ShopEffectRecord {
  /** 对方 `2d_effects._id` 的 hex */
  id: string;
  /** 商城用户 ID */
  userId: string;
  /** 商城用户名 */
  username: string;
  /** 原图 ID（对方 VFS 的 `_id` hex） */
  photoId: string;
  /** 模板 ID */
  maskId: string;
  /** 模板名（上游批量补齐） */
  maskName: string;
  /** 同一次请求生成的一批记录的公共 ID */
  batchId: string;
  /** pending / processing / completed / failed */
  status: string;
  /** 使用的 AI 模型 ID */
  modelId: string;
  /** 实际使用的提示词 */
  promptUsed: string;
  /** 随机种子 */
  seed: number | null;
  /** 生成耗时（毫秒） */
  generationTime: number;
  /** 上游 API 调用次数 */
  apiCallCount: number;
  /** 稳定错误码 */
  errorCode: string;
  /** 错误信息 */
  errorMsg: string;
  /** 结果图在对方 VFS 中的 fileId 列表 */
  effectFileIds: string[];
  /** 子切片记录 hex（仅父记录有值） */
  subEffectIds: string[];
  /** 是否切片子记录 */
  isSlice: boolean;
  /** 所属父记录 hex（切片时有值） */
  parentId: string;
  /** 同组切片数量 */
  sliceCount: number;
  /** 创建时间（ISO8601） */
  createdAt: string;
  /** 更新时间（ISO8601） */
  updatedAt: string;
  /**
   * 原图的**本站代理地址**（`/api/admin/shop-effect-records/image?path=...`）。
   *
   * 不是对方原始 URL —— 原始 URL 只在服务端拼，浏览器拿不到对方的域名 /
   * 管理员 token。没有可用地址时是 `null`。
   */
  photoUrl: string | null;
  /** 结果图的**本站代理地址**（多张，按上游顺序） */
  imageUrls: string[];
}

/** 列表筛选条件（全部可选，page/pageSize 由服务端兜底） */
export interface ShopEffectListParams {
  page?: number | undefined;
  pageSize?: number | undefined;
  userId?: string | undefined;
  username?: string | undefined;
  maskId?: string | undefined;
  photoId?: string | undefined;
  status?: string | undefined;
  batchId?: string | undefined;
  /** effectId 精确命中 或 prompt 片段模糊匹配 */
  keyword?: string | undefined;
  /** 起始时间（RFC3339） */
  from?: string | undefined;
  /** 结束时间（RFC3339） */
  to?: string | undefined;
}

export interface ShopEffectListResult {
  records: ShopEffectRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ShopEffectDetailResult {
  record: ShopEffectRecord | null;
  /** 同组记录（父 + 全部切片） */
  group: ShopEffectRecord[];
}

/** 后台页 / action 的错误码 */
export type ShopEffectErrorCode =
  | "NOT_CONFIGURED"
  | "NO_PERMISSION"
  | "INVALID_INPUT"
  | "TIMEOUT"
  | "UPSTREAM_ERROR"
  | "BAD_RESPONSE"
  | "INVALID_URL"
  | "SAVE_FAILED"
  | "MIGRATION_MISSING";
