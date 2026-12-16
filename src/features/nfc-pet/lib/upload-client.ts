"use client";

/**
 * 宠物照片上传（2026-12-13）
 *
 * 复用 `/api/image/upload`（R2 预签名直传，key 落在 `user-uploads/<userId>/`）——
 * 不新开上传通道，限流 / 归属 / 大小校验都是现成的。
 */

const EXT_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/jpg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export const PET_PHOTO_MAX_BYTES = 5 * 1024 * 1024;

export async function uploadPetImage(
  file: File
): Promise<{ objectKey: string; publicUrl: string }> {
  if (!EXT_BY_TYPE[file.type]) {
    throw new Error("INVALID_TYPE");
  }
  if (file.size > PET_PHOTO_MAX_BYTES) {
    throw new Error("FILE_TOO_LARGE");
  }

  const presignRes = await fetch("/api/image/upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contentType: file.type,
      size: file.size,
      ext: EXT_BY_TYPE[file.type],
    }),
  });
  const presign = (await presignRes.json()) as {
    success?: boolean;
    error?: string;
    uploadUrl?: string;
    objectKey?: string;
    publicUrl?: string;
    headers?: Record<string, string>;
  };
  if (!presignRes.ok || !presign.success || !presign.uploadUrl) {
    throw new Error(presign.error ?? "PRESIGN_FAILED");
  }

  const put = await fetch(presign.uploadUrl, {
    method: "PUT",
    headers: presign.headers ?? { "Content-Type": file.type },
    body: file,
  });
  if (!put.ok) throw new Error("UPLOAD_FAILED");

  return {
    objectKey: presign.objectKey ?? "",
    publicUrl: presign.publicUrl ?? "",
  };
}
