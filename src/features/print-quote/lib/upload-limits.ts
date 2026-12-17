/**
 * 打印模型上传的**共用口径**(2026-12-09)
 *
 * 服务端(签 URL / 完成分片)和客户端(切分片)读同一份 —— 门限、分片大小、
 * 允许的格式、最大字节数各写一遍迟早会漂。
 */

/** 单个模型文件的上限(300MB) */
export const PRINT_MODEL_MAX_BYTES = 300 * 1024 * 1024;

/** 允许的模型格式(与克重工具的上传 accept 一致) */
export const PRINT_MODEL_ALLOWED_EXTENSIONS = [
  "zip",
  "rar",
  "cbr",
  "7z",
  "odm",
  "obj",
  "mtl",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "bmp",
  "tga",
  "tif",
  "tiff",
  "stl",
  "ply",
  "glb",
  "gltf",
] as const;

export type PrintModelExtension =
  (typeof PRINT_MODEL_ALLOWED_EXTENSIONS)[number];

export function isAllowedPrintModelExtension(
  ext: string
): ext is PrintModelExtension {
  return (PRINT_MODEL_ALLOWED_EXTENSIONS as readonly string[]).includes(ext);
}

/**
 * 统一 Content-Type —— 它参与 R2 签名，客户端必须原样带回。
 *
 * 不同浏览器对 `.obj` / `.ply` 给的 mime 并不一致，固定成一个值最省事。
 */
export const PRINT_MODEL_CONTENT_TYPE = "application/octet-stream";

/** 纯文本 ODM 清单格式；成员单独上传，不是压缩包。 */
export const PRINT_MODEL_DELIVERY_FORMAT = "application/vnd.mooncoda+odm";

/** 独立资源上传的 MIME 白名单，与工作台 accept 一致。 */
export const PRINT_ASSET_CONTENT_TYPES: Record<string, string> = {
  obj: "text/plain;charset=utf-8",
  mtl: "text/plain;charset=utf-8",
  odm: "text/plain;charset=utf-8",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  bmp: "image/bmp",
  tga: "image/x-tga",
  tif: "image/tiff",
  tiff: "image/tiff",
};
export function isAllowedPrintAssetContentType(ext: string, contentType?: string): boolean {
  return !contentType || PRINT_ASSET_CONTENT_TYPES[ext] === contentType;
}

/**
 * 超过这个大小就走**分片上传**(2026-12-09)
 *
 * Cloudflare 对**单次请求**的上传有 100MB 的限制(免费 / Pro)，而打印模型
 * 经常 100MB+（这份 870 万面的 PLY 导出二进制 PLY 是 170MB）。单次 PUT 一旦
 * 超过限制或中途抖一下，浏览器只看到 `net::ERR_CONNECTION_CLOSED`。
 *
 * 80MB 留一点余量，低于它的仍走单次 PUT（少一次建任务 / 完成的开销）。
 */
export const MULTIPART_THRESHOLD_BYTES = 80 * 1024 * 1024;

/**
 * 每个分片 8MB
 *
 * - 远低于 Cloudflare 的 100MB 单次限制
 * - 断了只重传这一片
 * - 170MB ⇒ 22 片，进度和重试都够细
 */
export const MULTIPART_PART_SIZE_BYTES = 8 * 1024 * 1024;

/** 分片预签名 URL 的有效期(秒)—— 大文件慢链路留足 1 小时 */
export const MULTIPART_PARTS_EXPIRES_SECONDS = 3_600;

export type MultipartPartPlan = {
  /** 从 1 开始 */
  partNumber: number;
  /** 在整个文件里的起始字节 */
  start: number;
  /** 这一片的字节数(最后一片可能小于 partSize) */
  size: number;
};

/**
 * 把总字节数切成若干片。
 *
 * - 空文件 / 非法大小 ⇒ 空数组(调用方拒掉)
 * - 最后一片可以小于 partSize(S3 允许)
 */
export function planMultipartParts(
  totalBytes: number,
  partSize: number = MULTIPART_PART_SIZE_BYTES
): MultipartPartPlan[] {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return [];
  if (!Number.isFinite(partSize) || partSize <= 0) return [];
  const parts: MultipartPartPlan[] = [];
  for (let start = 0; start < totalBytes; start += partSize) {
    parts.push({
      partNumber: parts.length + 1,
      start,
      size: Math.min(partSize, totalBytes - start),
    });
  }
  return parts;
}

/** 这个大小要不要走分片上传 */
export function shouldUseMultipart(sizeBytes: number): boolean {
  return sizeBytes > MULTIPART_THRESHOLD_BYTES;
}
