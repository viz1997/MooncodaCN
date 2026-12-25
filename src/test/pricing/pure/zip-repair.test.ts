import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";

import { WORKER_SOURCE } from "@/features/pricing/lib/obj-worker-client";
import { extractZip } from "@/features/pricing/lib/zip-extractor";
import { repairZipCentralDirectoryOffset } from "@/features/pricing/lib/zip-repair";

/**
 * ZIP 中央目录偏移容错（2026-12-25）
 *
 * 线上有人上传的 zip 报：
 *   Corrupted zip or bug: expected 3 records in central dir, got 0
 * 原因是 EOCD 里的 centralDirectoryOffset 没指向真正的中央目录起点。
 * 修复函数按「EOCD 位置 - 中央目录大小」找回起点并修正偏移。
 */

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;

class InProcessWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  terminate() {}
  postMessage(data: unknown) {
    const scope = {
      onmessage: null as null | ((e: { data: unknown }) => void),
      postMessage: (msg: { type: string }) => {
        if (msg.type === "result" || msg.type === "error") {
          this.onmessage?.({ data: msg });
        }
      },
    };
    const factory = new Function("self", `${WORKER_SOURCE}\nreturn self;`);
    const instance = factory(scope) as typeof scope;
    instance.onmessage?.({ data });
  }
}

beforeAll(() => {
  (globalThis as { Worker?: unknown }).Worker = InProcessWorker;
});

async function makeZipBytes(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file("model.obj", "v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n");
  return zip.generateAsync({ type: "uint8array" });
}

function findEocd(view: DataView, length: number): number {
  for (let i = length - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) return i;
  }
  throw new Error("no eocd");
}

function corruptCentralOffset(
  bytes: Uint8Array,
  newOffset: number
): Uint8Array {
  const out = bytes.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const eocd = findEocd(view, out.length);
  view.setUint32(eocd + 16, newOffset, true);
  return out;
}

function corruptEocdAndLocalOffsets(bytes: Uint8Array): Uint8Array {
  const out = bytes.slice();
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const eocd = findEocd(view, out.length);
  const records = view.getUint16(eocd + 10, true);
  const centralSize = view.getUint32(eocd + 12, true);
  const centralStart = eocd - centralSize;
  let pos = centralStart;
  for (let i = 0; i < records; i++) {
    expect(view.getUint32(pos, true)).toBe(CENTRAL_SIG);
    const localOffset = view.getUint32(pos + 42, true);
    view.setUint32(pos + 42, localOffset + 7, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    pos += 46 + nameLen + extraLen + commentLen;
  }
  // 顺便把 EOCD 里的中央目录偏移也按同一个差值改错
  view.setUint32(eocd + 16, centralStart + 7, true);
  return out;
}

describe("repairZipCentralDirectoryOffset", () => {
  it("正常 zip 不需要修", async () => {
    const bytes = await makeZipBytes();
    expect(repairZipCentralDirectoryOffset(bytes)).toBeNull();
  });

  it("EOCD 中央目录偏移写错时，修回实际中央目录起点", async () => {
    const healthy = await makeZipBytes();
    const corrupted = corruptCentralOffset(healthy, 0);

    await expect(JSZip.loadAsync(corrupted)).rejects.toThrow(
      /central dir|Corrupted zip/i
    );

    const repaired = repairZipCentralDirectoryOffset(corrupted);
    expect(repaired).not.toBeNull();
    const zip = await JSZip.loadAsync(repaired!);
    const obj = await zip.file("model.obj")?.async("string");
    expect(obj).toContain("f 1 2 3");
  });

  it("中央目录里 Local File Header 偏移跟着错了，也一起修", async () => {
    const healthy = await makeZipBytes();
    const corrupted = corruptEocdAndLocalOffsets(healthy);

    const repaired = repairZipCentralDirectoryOffset(corrupted);
    expect(repaired).not.toBeNull();
    const zip = await JSZip.loadAsync(repaired!);
    const obj = await zip.file("model.obj")?.async("string");
    expect(obj).toContain("v 1 0 0");
  });

  it("不是 zip / 真损坏的输入返回 null，不瞎改", async () => {
    const garbage = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(repairZipCentralDirectoryOffset(garbage)).toBeNull();
  });
});

describe("extractZip 自动使用修复后的 zip", () => {
  it("EOCD 偏移写错的 zip 仍能解压出模型", async () => {
    const bytes = corruptCentralOffset(await makeZipBytes(), 0);
    const buffer = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(buffer).set(bytes);
    const file = new File([buffer], "broken-offset.zip", {
      type: "application/zip",
    });

    const result = await extractZip(file);
    expect(result.error).toBeUndefined();
    expect(result.model?.name).toBe("model");
    expect(result.model?.objText).toContain("f 1 2 3");
    expect(result.allFiles.map((f) => f.name)).toContain("model.obj");
  });
});
