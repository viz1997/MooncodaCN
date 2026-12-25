/**
 * ZIP 容错修复（2026-12-25）
 *
 * 某些软件导出的 ZIP 里，End Of Central Directory 记录的
 * `centralDirectoryOffset` 跟实际位置对不上（或带了前缀却没算进偏移）。
 * JSZip 会因此在 `readCentralDir` 报：
 *   `Corrupted zip or bug: expected N records in central dir, got 0`
 *
 * 这个纯函数只干一件事：当 EOCD 里的中央目录偏移不指向 `PK\x01\x02`
 * 时，用 `EOCD 位置 - 中央目录大小` 找回真正的中央目录起点，修正偏移，
 * 并同步修正中央目录里指向 Local File Header 的偏移（如果它们也跟着错了）。
 *
 * 正常 ZIP / 无法修复的输入返回 `null`（调用方保留原错误）。
 */

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;
const SENTINEL_16 = 0xffff;
const SENTINEL_32 = 0xffffffff;

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function hasSig(view: DataView, offset: number, sig: number): boolean {
  return (
    offset >= 0 &&
    offset + 4 <= view.byteLength &&
    readU32(view, offset) === sig
  );
}

export function repairZipCentralDirectoryOffset(
  bytes: Uint8Array
): Uint8Array | null {
  if (bytes.length < 22) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // 找最后一个 EOCD（允许最多 65535 字节注释）
  const minEocd = Math.max(0, bytes.length - 22 - 0xffff);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (!hasSig(view, i, EOCD_SIG)) continue;
    const commentLen = view.getUint16(i + 20, true);
    if (i + 22 + commentLen <= bytes.length) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) return null;

  const records = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = readU32(view, eocdOffset + 12);
  const storedCentralDirOffset = readU32(view, eocdOffset + 16);

  // ZIP64：字段是哨兵值，交给 JSZip 原逻辑处理，这里不动
  if (
    records === SENTINEL_16 ||
    centralDirSize === SENTINEL_32 ||
    storedCentralDirOffset === SENTINEL_32
  ) {
    return null;
  }

  // 正常 ZIP：当前偏移已经指向中央目录头
  if (records === 0 || hasSig(view, storedCentralDirOffset, CENTRAL_SIG)) {
    return null;
  }

  const actualStart = eocdOffset - centralDirSize;
  if (actualStart < 0 || !hasSig(view, actualStart, CENTRAL_SIG)) {
    return null;
  }

  const patched = bytes.slice();
  const pview = new DataView(
    patched.buffer,
    patched.byteOffset,
    patched.byteLength
  );
  const delta = actualStart - storedCentralDirOffset;

  // 1. 修正 EOCD 里的中央目录偏移
  pview.setUint32(eocdOffset + 16, actualStart, true);

  // 2. 中央目录里的 Local File Header 偏移如果也跟着偏了，一起修
  let pos = actualStart;
  for (let i = 0; i < records; i++) {
    if (!hasSig(pview, pos, CENTRAL_SIG)) break;
    if (pos + 46 > patched.length) break;
    const nameLen = pview.getUint16(pos + 28, true);
    const extraLen = pview.getUint16(pos + 30, true);
    const commentLen = pview.getUint16(pos + 32, true);
    const localOffset = readU32(pview, pos + 42);

    if (localOffset !== SENTINEL_32 && !hasSig(pview, localOffset, LOCAL_SIG)) {
      const shifted = localOffset + delta;
      if (hasSig(pview, shifted, LOCAL_SIG)) {
        pview.setUint32(pos + 42, shifted, true);
      }
    }

    const next = pos + 46 + nameLen + extraLen + commentLen;
    if (next <= pos) break;
    pos = next;
  }

  return patched;
}
