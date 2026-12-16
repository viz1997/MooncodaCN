/**
 * 文本 / 贴图的独立上传及清单绑定。
 * 沿用已有上传通道，不要求打包 ZIP。成员成功后才交付清单；失败重试只补缺失成员。
 */

import { PRINT_MODEL_DELIVERY_FORMAT } from "@/features/print-quote/lib/upload-limits";

export { PRINT_MODEL_DELIVERY_FORMAT };

// 清单只在全部成员成功后命名，成员内容指纹决定是否复用。

export type PrintAsset = { name: string; blob: Blob };
export type UploadedAsset = {
  url: string;
  objectKey: string;
  size: number;
  fileName: string;
  storage: "r2" | "nas";
};
type Progress = (done: number, total: number) => void;
export type PrintAssetTransport = {
  uploadBlob: (blob: Blob, name: string, onProgress?: Progress) => Promise<UploadedAsset>;
};
export type PrintModelAssets = {
  cacheKey: string;
  publish: (onProgress?: Progress) => Promise<UploadedAsset>;
};

const encoder = new TextEncoder();
export const MAX_PRINT_ASSET_BYTES = 300 * 1024 * 1024;
const TEXT_MIME = "text/plain;charset=utf-8";

async function sha256(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("当前环境需要 HTTPS 才能校验上传文件");
  const digest = await subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function createPrintModelAssets(
  entries: PrintAsset[],
  fileName: string,
  transport: PrintAssetTransport
): Promise<PrintModelAssets> {
  if (!fileName || /[\\/]/.test(fileName) || !fileName.toLowerCase().endsWith(".odm") || entries.length === 0) {
    throw new Error("模型资源清单无效");
  }
  const files = await Promise.all(entries.map(async (entry) => ({
    ...entry,
    size: entry.blob.size,
    digest: await sha256(new Uint8Array(await entry.blob.arrayBuffer())),
  })));
  if (files.length > 127) throw new Error("模型、材质与贴图合计不能超过 127 个文件");
  if (!files.some(({ name }) => name.toLowerCase().endsWith(".obj"))) throw new Error("资源清单缺少 OBJ");
  for (const [index, entry] of files.entries()) {
    if (
      !entry.name || entry.name.length > 255 || /[\\/]/.test(entry.name)
      || entry.name === "." || entry.name === ".."
      || files.findIndex(({ name }) => name.toLowerCase() === entry.name.toLowerCase()) !== index
    ) {
      throw new Error(`模型资源名无效或重名：${entry.name}`);
    }
    if (entry.size <= 0) throw new Error(`模型资源为空：${entry.name}`);
  }
  if (files.reduce((sum, file) => sum + file.size, 0) > MAX_PRINT_ASSET_BYTES) {
    throw new Error("模型和材质合计不能超过 300MB");
  }
  files.sort((a, b) => a.name.localeCompare(b.name));
  const cacheKey = await sha256(encoder.encode(
    `${PRINT_MODEL_DELIVERY_FORMAT}|${fileName}|` + files.map((file) =>
      `${JSON.stringify(file.name)}:${file.size}:${file.digest}`
    ).join("|")
  ));
  const uploaded: (UploadedAsset | undefined)[] = files.map(() => undefined);
  const manifest = `${JSON.stringify({
    version: 1,
    format: PRINT_MODEL_DELIVERY_FORMAT,
    name: fileName.slice(0, -4),
    mtl: files.find(({ name }) => name.toLowerCase().endsWith(".mtl"))?.name ?? null,
    files: files.map(({ name, size, digest }) => ({ name, size, sha256: digest })),
  }, null, 2)}\n`;
  const published = new Map<string, UploadedAsset>();
  let finished = 0;
  const publish = async (onProgress: Progress = () => {}): Promise<UploadedAsset> => {
    // 已真实交付的引用仅对完全相同的成员字节复用；替换贴图就是新指纹。
    const ready = published.get(cacheKey);
    if (ready) {
      // 已交付的同一份资产直接复用，不重传、不生成多余对象。
      const finishedSize = files.reduce((sum, entry) => sum + entry.size, 0) + ready.size;
      onProgress?.(finishedSize, finishedSize);
      return ready;
    }
    const manifestSize = encoder.encode(manifest).byteLength;
    const total = files.reduce((sum, entry) => sum + entry.size, 0) + manifestSize;
    for (const [i, entry] of files.entries()) {
      if (uploaded[i]) continue;
      const uploadedPart = await transport.uploadBlob(entry.blob, entry.name, (progress) => {
        onProgress(finished + progress, total);
      });
      if (
        uploadedPart.size !== entry.size || !uploadedPart.url || !uploadedPart.objectKey
        || (uploadedPart.fileName && uploadedPart.fileName !== entry.name)
      ) {
        throw new Error(`上传返回的文件大小或标识不一致：${entry.name}`);
      }
      uploaded[i] = { ...uploadedPart, fileName: entry.name };
      finished += entry.size;
      onProgress(finished, total);
    }
    const manifestPart = await transport.uploadBlob(
      new Blob([manifest], { type: TEXT_MIME }), fileName, (progress) => onProgress(finished + progress, total)
    );
    if (
      manifestPart.size !== manifestSize || !manifestPart.url || !manifestPart.objectKey
      || (manifestPart.fileName && manifestPart.fileName !== fileName)
    ) {
      throw new Error("上传返回的清单大小或标识不一致");
    }
    const delivery = { ...manifestPart, fileName, size: manifestSize };
    published.set(cacheKey, delivery);
    finished += manifestSize;
    onProgress(finished, total);
    return delivery;
  };
  return { cacheKey, publish };
}
