"use client";

/** ODM 重新导入：同一个浏览器渲染器按清单还原 OBJ / MTL / 贴图引用与字节校验。 */
import { type ModelFile, extractModelFiles } from "@/features/pricing/lib/zip-extractor";
import { PRINT_MODEL_DELIVERY_FORMAT } from "@/features/print-quote/lib/upload-limits";

type PackageManifest = { version: number; format: string; mtl?: string | null; files: { name: string; size: number; sha256: string }[] };

export async function parseModelPackage(file: File): Promise<ModelFile | null> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength > 64 * 1024) return null;
  let manifest: PackageManifest;
  try {
    manifest = JSON.parse(decoder.decode(bytes)) as PackageManifest;
  } catch {
    return null;
  }
  if (manifest?.version !== 1 || manifest.format !== PRINT_MODEL_DELIVERY_FORMAT || !Array.isArray(manifest.files) || manifest.files.length < 1) return null;
  const seen = new Set<string>();
  const assets: File[] = [];
  for (const member of manifest.files) {
    if (!member || typeof member.name !== "string" || !member.name || /[\\/]/.test(member.name) || member.name === "." || member.name === ".."
      || seen.has(member.name.toLowerCase()) || !Number.isSafeInteger(member.size) || member.size < 1 || member.size > 300 * 1024 * 1024
      || !/^[a-f0-9]{64}$/.test(member.sha256 ?? "")) return null;
    seen.add(member.name.toLowerCase());
    const baseHref = typeof location !== "undefined" && location.href
      ? location.href
      : "http://localhost/";
    const blob = await fetch(new URL(`./${encodeURIComponent(member.name)}`, baseHref).href).then((response) => {
      if (!response.ok) throw new Error(`无法读取模型物料 ${member.name}`);
      return response.blob();
    }).catch(() => null);
    if (!blob || blob.size !== member.size) throw new Error(`模型物料大小不匹配：${member.name}`);
    const digest = await crypto.subtle.digest("SHA-256", await blob.arrayBuffer());
    const actual = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    if (actual !== member.sha256) throw new Error(`模型物料校验失败：${member.name}`);
    assets.push(new File([blob], member.name));
  }
  const obj = assets.filter((entry) => entry.name.toLowerCase().endsWith(".obj"));
  const mtl = assets.filter((entry) => entry.name.toLowerCase().endsWith(".mtl"));
  if (obj.length !== 1 || manifest.mtl && !mtl.some((entry) => entry.name === manifest.mtl)) return null;
  // 其余贴图也交给同一个解析器，按已校验的 OBJ/MTL 引用挑选实际使用的那几张。
  return (await extractModelFiles(assets, undefined, { assetPaths: new Map(assets.map((entry) => [entry, entry.name])) })).model;
}
