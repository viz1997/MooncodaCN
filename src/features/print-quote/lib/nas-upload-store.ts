/**
 * NAS 上传会话 —— 浏览器分片先落到**本站服务器的临时文件**，再转存 NAS
 * (2026-12-09)
 *
 * ## 为什么要有会话
 *
 * 170MB 的模型一次请求传不完（Cloudflare 100MB / 链路重置）。客户端按
 * 8MB 一片 PUT 到 `/api/print-orders/upload-chunk`，服务端按偏移写进同一个
 * 临时文件；全部到齐后再转存 NAS。
 *
 * ## 状态住哪儿
 *
 * **进程内 `Map`** —— 本仓库是单实例自托管（一个 app 容器），够用。
 * 进程重启会丢掉「传了一半」的会话（用户重传即可）；已经转存完的订单不受
 * 影响（模型在 NAS 上，链接是 HMAC token）。
 *
 * 临时文件在 `os.tmpdir()/mooncoda-nas-uploads/`，完成 / 失败 / 超时都会删。
 */

import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  MULTIPART_PART_SIZE_BYTES,
  planMultipartParts,
  type MultipartPartPlan,
} from "@/features/print-quote/lib/upload-limits";
import {
  getNasModelUrl,
  uploadFileToNas,
} from "@/features/print-quote/lib/nas-storage";

export type NasUploadStatus =
  | "receiving"
  | "transferring"
  | "done"
  | "failed";

export type NasUploadSession = {
  id: string;
  userId: string;
  objectKey: string;
  size: number;
  partSize: number;
  parts: MultipartPartPlan[];
  tempPath: string;
  received: Set<number>;
  status: NasUploadStatus;
  publicUrl: string | null;
  error: string | null;
  createdAt: number;
};

const TTL_MS = 3 * 60 * 60 * 1000;
const sessions = new Map<string, NasUploadSession>();

function uploadDir(): string {
  // 生产容器 /tmp 可能很小（或 tmpfs）—— 允许用环境变量指到数据盘
  const override = process.env.NAS_UPLOAD_TMP_DIR?.trim();
  return override || join(tmpdir(), "mooncoda-nas-uploads");
}

function isExpired(session: NasUploadSession): boolean {
  return Date.now() - session.createdAt > TTL_MS;
}

async function removeSession(session: NasUploadSession): Promise<void> {
  sessions.delete(session.id);
  await fs.unlink(session.tempPath).catch(() => {});
}

async function cleanupExpired(): Promise<void> {
  for (const session of Array.from(sessions.values())) {
    if (isExpired(session)) {
      await removeSession(session);
    }
  }
}

/**
 * 清掉进程重启后遗留的临时文件（内存里的会话没了，文件还在）。
 *
 * 只删超过 TTL 的 —— 刚建的会话可能正在接收分片。
 */
async function cleanupStaleFiles(): Promise<void> {
  try {
    const entries = await fs.readdir(uploadDir());
    const now = Date.now();
    await Promise.all(
      entries.map(async (name) => {
        const full = join(uploadDir(), name);
        try {
          const info = await fs.stat(full);
          if (now - info.mtimeMs > TTL_MS) await fs.unlink(full);
        } catch {
          // 读不到 / 已被别人删掉 —— 跳过
        }
      })
    );
  } catch {
    // 目录还不存在 —— 正常
  }
}

/** 建一个 NAS 上传会话（预分配临时文件，按偏移写分片） */
export async function createNasUploadSession(input: {
  userId: string;
  objectKey: string;
  size: number;
  contentType?: string;
  partSize?: number;
}): Promise<NasUploadSession> {
  await cleanupExpired();
  void cleanupStaleFiles();
  const id = `nu_${randomBytes(10).toString("hex")}`;
  const parts = planMultipartParts(input.size, input.partSize);
  if (parts.length === 0) throw new Error("文件大小不合法");

  await fs.mkdir(uploadDir(), { recursive: true });
  const tempPath = join(uploadDir(), `${id}.bin`);
  await fs.writeFile(tempPath, Buffer.alloc(0));
  await fs.truncate(tempPath, input.size);

  const session: NasUploadSession = {
    id,
    userId: input.userId,
    objectKey: input.objectKey,
    size: input.size,
    partSize: input.partSize ?? MULTIPART_PART_SIZE_BYTES,
    parts,
    tempPath,
    received: new Set<number>(),
    status: "receiving",
    publicUrl: null,
    error: null,
    createdAt: Date.now(),
  };
  sessions.set(id, session);
  return session;
}

/** 取会话（归属校验在这里） */
export function getNasUploadSession(
  id: string,
  userId: string
): NasUploadSession | null {
  const session = sessions.get(id);
  if (!session || session.userId !== userId) return null;
  if (isExpired(session)) {
    void removeSession(session);
    return null;
  }
  return session;
}

/** 写一片（按 partNumber 算偏移，并发写不同位置是安全的） */
export async function writeNasUploadPart(
  session: NasUploadSession,
  partNumber: number,
  data: Buffer
): Promise<void> {
  if (session.status !== "receiving") throw new Error("上传会话不在接收状态");
  const part = session.parts.find((p) => p.partNumber === partNumber);
  if (!part) throw new Error("分片编号不合法");
  if (data.length !== part.size) {
    throw new Error(`分片大小不对: 期望 ${part.size}, 实际 ${data.length}`);
  }

  const handle = await fs.open(session.tempPath, "r+");
  try {
    await handle.write(data, 0, data.length, part.start);
  } finally {
    await handle.close();
  }
  session.received.add(partNumber);
}

/** 所有分片都到齐了？ */
export function isNasUploadComplete(session: NasUploadSession): boolean {
  return session.received.size === session.parts.length;
}

/**
 * 转存到 NAS（后台跑）—— 完成后 status=done + publicUrl；失败 status=failed。
 *
 * 不抛给调用方：`upload-complete` 立刻返回 `transferring`，客户端轮询
 * `/api/print-orders/upload-status`。
 */
export async function transferNasUpload(session: NasUploadSession): Promise<void> {
  if (session.status === "transferring" || session.status === "done") return;
  session.status = "transferring";
  try {
    await uploadFileToNas(session.objectKey, session.tempPath);
    const publicUrl = getNasModelUrl(session.objectKey);
    if (!publicUrl) throw new Error("NAS 下载链接生成失败（缺签名密钥）");
    session.publicUrl = publicUrl;
    session.status = "done";
  } catch (err) {
    session.status = "failed";
    session.error = err instanceof Error ? err.message : "转存 NAS 失败";
  } finally {
    await fs.unlink(session.tempPath).catch(() => {});
  }
}

/** 放弃一个会话（客户端失败 / 取消） */
export async function abortNasUploadSession(
  session: NasUploadSession
): Promise<void> {
  await removeSession(session);
}
