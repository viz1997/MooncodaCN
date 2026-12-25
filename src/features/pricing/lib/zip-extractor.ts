"use client";

import {
  decimateIndexedGeometry,
  decimateTriangleSoup,
} from "@mooncoda/print-tool-core/mesh/decimate";
import type {
  ObjParseResult,
  Vec3,
} from "@mooncoda/print-tool-core/parse/obj-parser";
import {
  decodeObjBytes,
  describeEmptyObjFile,
} from "@mooncoda/print-tool-core/parse/obj-text";
/**
 * 移植自 wjp-source-code/src/lib/zip-extractor.ts —— 耗材克重报价计算器（PolyJet 全彩打印）。
 *
 * 算法逻辑与源实现保持一致；移植时仅做类型严格化（noUncheckedIndexedAccess /
 * exactOptionalPropertyTypes）与 Biome 格式化调整，未改变任何数值行为。
 */
import JSZip from "jszip";
import { createExtractorFromData } from "node-unrar-js";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { PLYLoader } from "three/examples/jsm/loaders/PLYLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import {
  baseName,
  buildSlotTextureUrls,
  buildTextureUrlMap,
  combineObjSources,
  diagnoseMaterialTextures,
  matchMaterialTextures,
  normalizeAssetPath,
  parseMtl,
  parseMtllibNames,
  parseUsemtlNames,
  pickMtlFileName,
  pickPreviewTextureUrl,
  rewriteMtlTextureRefs,
  type TextureDiagnostic,
  type TextureUrlMap,
} from "./obj-materials";
import { type ObjWorkerResult, parseObjInWorker } from "./obj-worker-client";
import { expandPlyColorsToSoup, plyVertexColorsToLinear } from "./ply-colors";
import type { PlySourceMesh } from "./ply-exporter";
import { loadUnrarWasm } from "./unrar-wasm-loader";
import { repairZipCentralDirectoryOffset } from "./zip-repair";

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ModelFile = {
  name: string; // file name (without extension)
  objFileName: string;
  mtlFileName?: string | undefined;
  textureFileNames: string[];
  /**
   * OBJ 文本 —— 只有 OBJ / ZIP(OBJ) 这条路（以及磁吸孔）会有内容。
   *
   * **PLY 的克重路径是空串**（2026-12-09）：大模型转 OBJ 要 454MB 文本，
   * 加载时不再生成，改为留一份 `sourceMesh`，下单 / 导出时再编码成
   * **二进制 PLY**（见 `ply-exporter.ts`）。
   */
  objText: string;
  /**
   * 原始**索引几何**（PLY 懒加载路径）—— 下单 / 导出时才重新编码。
   *
   * `objText` 这时是空串。磁吸孔 / OBJ 路径不会设置它。
   */
  sourceMesh?: (PlySourceMesh & { fingerprint: string }) | undefined;
  mtlText?: string | undefined; // MTL file content (for 3D viewer)
  parseResult: ObjParseResult;
  /** 第一张 base color 贴图的 object URL（缩略图 / 单材质兜底） */
  previewUrl?: string | undefined;
  /** 所有纹理文件的 Blob（用于导出 ZIP 时保留原始纹理） */
  textureBlobs?: { name: string; blob: Blob }[] | undefined;
  /**
   * 每个材质槽位的贴图解析诊断 —— 白模时用来解释「贴图断在哪一步」。
   */
  textureDiagnostics?: TextureDiagnostic[] | undefined;
  /**
   * 材质名 → 该材质**自己**的贴图 object URL。
   *
   * 多材质模型每个材质挂各自的 `map_Kd` —— 匹配不上的材质不挂贴图,
   * 退回材质本色,绝不拿别的图顶替。
   */
  textureUrls?: TextureUrlMap | undefined;
};

/**
 * 回收一个模型占用的所有 blob URL（缩略图 + 各材质贴图）。
 *
 * 同一张图可能被多个材质引用 —— 用 Set 去重,避免重复 revoke。
 */
export function revokeModelTextureUrls(model: ModelFile | null | undefined) {
  if (!model) return;
  const urls = new Set<string>();
  if (model.previewUrl) urls.add(model.previewUrl);
  for (const entry of Object.values(model.textureUrls ?? {})) {
    if (entry.map) urls.add(entry.map);
    if (entry.specularMap) urls.add(entry.specularMap);
    if (entry.normalMap) urls.add(entry.normalMap);
  }
  for (const url of urls) {
    URL.revokeObjectURL(url);
  }
}

/** 压缩包里的贴图文件后缀白名单（ZIP / RAR 共用） */
const TEXTURE_EXTENSIONS = [
  ".png",
  ".jpg",
  ".jpeg",
  ".bmp",
  ".tga",
  ".tiff",
  ".tif",
  ".webp",
];

/** 是不是贴图文件 */
function isTextureName(lowerName: string): boolean {
  return TEXTURE_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
}

export type ZipExtractResult = {
  model: ModelFile | null;
  allFiles: { name: string; size: number }[];
  error?: string | undefined;
};

export type ExtractProgress = {
  /** 'unzip' = decompressing / reading file bytes; 'parse' = OBJ worker parsing */
  phase: "unzip" | "parse";
  /** 0-100 */
  percent: number;
};

// ---------------------------------------------------------------------------
// Internal: convert Worker output to existing ObjParseResult shape
// (page.tsx reads `parseResult.boundingBox.size.x/y/z`)
// ---------------------------------------------------------------------------

function workerResultToParseResult(r: ObjWorkerResult): ObjParseResult {
  const [sx, sy, sz] = r.boundingBox.size;
  const [mnX, mnY, mnZ] = r.boundingBox.min;
  const [mxX, mxY, mxZ] = r.boundingBox.max;

  const min: Vec3 = { x: mnX, y: mnY, z: mnZ };
  const max: Vec3 = { x: mxX, y: mxY, z: mxZ };
  const size: Vec3 = { x: sx, y: sy, z: sz };

  return {
    vertexCount: r.vertexCount,
    faceCount: r.faceCount,
    triangleCount: r.triangleCount,
    boundingBox: { min, max, size },
    volumeMM3: r.volumeMM3,
    volumeCM3: r.volumeCM3,
    surfaceAreaMM2: r.surfaceAreaMM2,
    surfaceAreaCM2: r.surfaceAreaCM2,
    // 智能摆盘 Worker 要几何:解析时就带上,别再解析一遍
    positions: r.positions,
    // 3D 预览要贴图 —— 同一个模型只解析一遍(见 ObjParseResult 上的说明)
    uvs: r.uvs,
    materialNames: r.materialNames,
    materialIndex: r.materialIndex,
    mtllibNames: r.mtllibNames,
    uvIndices: r.uvIndices,
    uvValues: r.uvValues,
  };
}

// Small helper: yield to the UI thread so progress callbacks can paint.
const yieldToUI = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

// ---------------------------------------------------------------------------
// Public: dispatch by file extension
// ---------------------------------------------------------------------------

export type ExtractOptions = {
  /**
   * 支撑 / 预览网格的三角面上限 —— 超过就自动减面（2026-12-09）
   *
   * **只有克重工具传这个**。磁吸孔必须拿**原始几何**去切（减面会毁掉成品），
   * 所以它不传 ⇒ 走原路径。批量克重也传（它只算重量，不切模型）。
   */
  maxSupportTriangles?: number | undefined;
  /**
   * **PLY 懒加载**：加载时不生成 454MB OBJ 文本，只留索引几何
   * （`sourceMesh`），下单 / 导出时再编码成二进制 PLY（2026-12-09）。
   *
   * 只有克重工具 / 批量克重传；磁吸孔不传（它要原始几何 + OBJ 文本）。
   */
  deferObjText?: boolean | undefined;
  /** 与 MTL / 贴图一起选择的文件路径，用于解析相对 mtllib / map_Kd 引用。 */
  assetPaths?: ReadonlyMap<File, string> | undefined;
};

/**
 * 解析上传的模型文件。
 *
 * 传了 `options.maxSupportTriangles` 且在超限时，返回的
 * `parseResult.positions` 是**减面后**的网格（用于支撑 / 预览），
 * 其它指标（体积 / 面积 / 包围盒 / 面数）仍按**原始模型**算。
 */
export async function extractModelZip(
  file: File,
  onProgress?: (p: ExtractProgress) => void,
  options: ExtractOptions = {}
): Promise<ZipExtractResult> {
  const result = await extractByExtension(file, onProgress, options);
  const cap = options.maxSupportTriangles;
  if (!cap || !result.model || !result.model.objText.trim()) return result;
  return withSupportDecimation(result, cap);
}

/**
 * 超过面上限时，把 `parseResult.positions` 换成减面后的网格。
 *
 * 只动 `positions` + 写一个 `supportApprox` 标记 —— 体积 / 面积 / 包围盒 /
 * 面数都是原始模型算的标量，**一个都不改**（耗材克重和基础价按原始算）。
 */
function withSupportDecimation(
  result: ZipExtractResult,
  maxTriangles: number
): ZipExtractResult {
  const model = result.model;
  const parseResult = model?.parseResult;
  const positions = parseResult?.positions;
  if (!model || !parseResult || !positions) return result;

  const decimated = decimateTriangleSoup(
    positions,
    maxTriangles,
    parseResult.vertexColors ?? null
  );
  if (!decimated) return result;

  return {
    ...result,
    model: {
      ...model,
      parseResult: {
        ...parseResult,
        positions: decimated.positions,
        /* 颜色跟着减面一起走（同一个格子取第一个顶点的颜色） */
        vertexColors: decimated.colors,
        supportApprox: {
          sourceTriangleCount: decimated.sourceTriangleCount,
          usedTriangleCount: decimated.triangleCount,
          cellSizeMM: decimated.cellSizeMM,
        },
      },
    },
  };
}

/**
 * Extract and parse an uploaded model file (by extension).
 *
 * Accepts:
 *   - `.zip` — looks for *.obj (required), *.mtl (optional), *.png/*.jpg/*.jpeg (textures)
 *   - `.rar` / `.cbr` — RAR archive (uses node-unrar-js, pure WASM, runs in browser)
 *   - `.obj` — reads text directly (no textures / MTL)
 *
 * Both branches parse the OBJ via a Web Worker (off the main thread) and
 * report progress through `onProgress`.
 */
async function extractByExtension(
  file: File,
  onProgress?: (p: ExtractProgress) => void,
  options: ExtractOptions = {}
): Promise<ZipExtractResult> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".obj")) {
    return extractDirectObj(file, onProgress);
  }
  if (lower.endsWith(".stl")) {
    return extractStl(file, onProgress);
  }
  if (lower.endsWith(".ply")) {
    return extractPly(file, onProgress, options);
  }
  if (lower.endsWith(".glb") || lower.endsWith(".gltf")) {
    return extractGlb(file, onProgress);
  }
  if (lower.endsWith(".zip")) {
    return extractZip(file, onProgress, options);
  }
  if (lower.endsWith(".rar") || lower.endsWith(".cbr")) {
    return extractRar(file, onProgress, options);
  }
  return {
    model: null,
    allFiles: [],
    error:
      "不支持的文件类型，请上传 .zip / .rar / .obj / .stl / .ply / .glb 文件",
  };
}

// ---------------------------------------------------------------------------
// Public helper: parse a direct .obj file
// ---------------------------------------------------------------------------

export async function extractDirectObj(
  file: File,
  onProgress?: (p: ExtractProgress) => void
): Promise<ZipExtractResult> {
  try {
    onProgress?.({ phase: "unzip", percent: 5 });

    /**
     * 读**字节**再自己解 —— 不用 `file.text()`
     *
     * `file.text()` 只给一段字符串,不告诉你文件多大、也不管编码:
     *
     * - 读出来是空的时候,页面只摆一句「空 OBJ 文本」,用户看着像**自己的
     *   模型坏了**(工作室 2026-11-10 报的就是这个:「实际不是空的」——
     *   其实浏览器拿到的就是个 0 字节的空壳:从压缩包里直接拖文件、云盘
     *   占位符没下载完,都会这样)。
     * - `File.text()` 永远按 UTF-8 解,Windows 工具导出的 **UTF-16** OBJ
     *   会解成一堆带 NUL 的乱码 —— worker 一个顶点都认不出来。
     *
     * 详见 `pricing/lib/obj-text.ts`。
     */
    const bytes = new Uint8Array(await file.arrayBuffer());
    const objText = decodeObjBytes(bytes);
    onProgress?.({ phase: "unzip", percent: 25 });

    if (!objText.trim()) {
      // 说清楚是「浏览器拿到的就是个空壳」还是「文件编码不对」
      return {
        model: null,
        allFiles: [{ name: file.name, size: file.size }],
        error: describeEmptyObjFile(file.size),
      };
    }

    // Yield so the UI can paint the "parsing…" state before we kick off the worker
    await yieldToUI();

    onProgress?.({ phase: "parse", percent: 30 });

    const workerResult = await parseObjInWorker(objText, {
      sendGeometry: true,
      onProgress: (wp) => {
        // Worker reports 0-95; remap to 30-95 for our overall progress
        const pct = 30 + Math.round((wp.percent / 95) * 65);
        onProgress?.({ phase: "parse", percent: pct });
      },
    });

    onProgress?.({ phase: "parse", percent: 100 });

    const parseResult = workerResultToParseResult(workerResult);

    if (parseResult.vertexCount === 0) {
      return {
        model: null,
        allFiles: [{ name: file.name, size: file.size }],
        error: "OBJ 文件解析失败，未找到顶点数据",
      };
    }

    const fileBaseName = file.name.split("/").pop() || file.name;
    const nameWithoutExt = fileBaseName.replace(/\.[^.]+$/, "");

    return {
      model: {
        name: nameWithoutExt,
        objFileName: file.name,
        textureFileNames: [],
        objText,
        parseResult,
      },
      allFiles: [{ name: file.name, size: file.size }],
    };
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `OBJ 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Public helper: convert STL / PLY / GLB to OBJ text, then parse
// ---------------------------------------------------------------------------

/**
 * 将 THREE.BufferGeometry 转换为 OBJ 格式文本
 *
 * 遍历所有三角面，输出 v (顶点) 和 f (面) 行。
 */
function geometryToObjText(geometry: THREE.BufferGeometry): string {
  const positions = geometry.attributes.position;
  if (!positions || positions.count === 0) return "";

  const index = geometry.index;
  const lines: string[] = [];

  // 输出所有顶点
  for (let i = 0; i < positions.count; i++) {
    lines.push(
      `v ${positions.getX(i)} ${positions.getY(i)} ${positions.getZ(i)}`
    );
  }

  // 输出面（三角形 fan 或 indexed）
  if (index) {
    for (let i = 0; i < index.count; i += 3) {
      const a = index.getX(i) + 1;
      const b = index.getX(i + 1) + 1;
      const c = index.getX(i + 2) + 1;
      lines.push(`f ${a} ${b} ${c}`);
    }
  } else {
    for (let i = 0; i < positions.count; i += 3) {
      lines.push(`f ${i + 1} ${i + 2} ${i + 3}`);
    }
  }

  return lines.join("\n");
}

/**
 * 通用：从 BufferGeometry 解析并返回 ModelFile
 */
async function geometryToModel(
  geometry: THREE.BufferGeometry,
  fileName: string,
  onProgress?: (p: ExtractProgress) => void
): Promise<ZipExtractResult> {
  try {
    // 确保 geometry 有 position 属性
    if (
      !geometry.attributes.position ||
      geometry.attributes.position.count === 0
    ) {
      return {
        model: null,
        allFiles: [],
        error: "模型几何体为空，未找到顶点数据",
      };
    }

    onProgress?.({ phase: "unzip", percent: 50 });

    // 转换为 OBJ 文本
    const objText = geometryToObjText(geometry);

    onProgress?.({ phase: "parse", percent: 60 });

    await yieldToUI();

    // 用 Worker 解析 OBJ 文本（获取体积、表面积、包围盒等）
    const workerResult = await parseObjInWorker(objText, {
      sendGeometry: true,
      onProgress: (wp) => {
        const pct = 60 + Math.round((wp.percent / 95) * 35);
        onProgress?.({ phase: "parse", percent: pct });
      },
    });

    onProgress?.({ phase: "parse", percent: 100 });

    const parseResult = workerResultToParseResult(workerResult);
    if (parseResult.vertexCount === 0) {
      return { model: null, allFiles: [], error: "解析失败，未找到顶点数据" };
    }

    const fileBaseName = fileName.split("/").pop() || fileName;
    const nameWithoutExt = fileBaseName.replace(/\.[^.]+$/, "");

    return {
      model: {
        name: nameWithoutExt,
        objFileName: fileName,
        textureFileNames: [],
        objText,
        parseResult,
      },
      allFiles: [{ name: fileName, size: 0 }],
    };
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 解析 STL 文件
 */
export async function extractStl(
  file: File,
  onProgress?: (p: ExtractProgress) => void
): Promise<ZipExtractResult> {
  try {
    onProgress?.({ phase: "unzip", percent: 10 });
    const arrayBuffer = await file.arrayBuffer();
    onProgress?.({ phase: "unzip", percent: 40 });

    const loader = new STLLoader();
    const geometry = loader.parse(arrayBuffer);

    return geometryToModel(geometry, file.name, onProgress);
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `STL 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 解析 PLY 文件
 *
 * - 默认路径：转 OBJ 文本 → worker 解析（磁吸孔 / 旧调用方）
 * - `deferObjText: true`：**懒加载**（2026-12-09）—— 直接算指标 + 减面，
 *   不生成 OBJ 文本；留一份索引几何，下单 / 导出时再编码成二进制 PLY。
 */
export async function extractPly(
  file: File,
  onProgress?: (p: ExtractProgress) => void,
  options: ExtractOptions = {}
): Promise<ZipExtractResult> {
  if (options.deferObjText) {
    return extractPlyDeferred(file, onProgress, options);
  }
  try {
    onProgress?.({ phase: "unzip", percent: 10 });
    const arrayBuffer = await file.arrayBuffer();
    onProgress?.({ phase: "unzip", percent: 40 });

    const loader = new PLYLoader();
    const geometry = loader.parse(arrayBuffer);

    return geometryToModel(geometry, file.name, onProgress);
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `PLY 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

function asFloat32Array(array: ArrayLike<number>): Float32Array {
  return array instanceof Float32Array ? array : Float32Array.from(array);
}

function asUint32Array(array: ArrayLike<number>): Uint32Array {
  return array instanceof Uint32Array ? array : Uint32Array.from(array);
}

function sequentialIndices(vertexCount: number): Uint32Array {
  const count = Math.floor(vertexCount / 3) * 3;
  const out = new Uint32Array(count);
  for (let i = 0; i < count; i++) out[i] = i;
  return out;
}

/** 索引几何 → 三角汤（3 个 float / 顶点，9 个 float / 三角形） */
function indexedToSoup(
  positions: Float32Array,
  indices: Uint32Array
): Float32Array {
  const out = new Float32Array(indices.length * 3);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i] as number;
    out[i * 3] = positions[v * 3] as number;
    out[i * 3 + 1] = positions[v * 3 + 1] as number;
    out[i * 3 + 2] = positions[v * 3 + 2] as number;
  }
  return out;
}

/** 从**原始索引几何**算体积 / 表面积 / 包围盒（口径跟 OBJ worker 一致） */
function computeIndexedMetrics(
  positions: Float32Array,
  indices: Uint32Array
): {
  vertexCount: number;
  triangleCount: number;
  boundingBox: { min: Vec3; max: Vec3; size: Vec3 };
  volumeMM3: number;
  surfaceAreaMM2: number;
} | null {
  const vertexCount = Math.floor(positions.length / 3);
  const triangleCount = Math.floor(indices.length / 3);
  if (vertexCount === 0 || triangleCount === 0) return null;

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i];
    const y = positions[i + 1];
    const z = positions[i + 2];
    if (x === undefined || y === undefined || z === undefined) continue;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      continue;
    }
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;

  let vol6 = 0;
  let area = 0;
  for (let t = 0; t < triangleCount; t++) {
    const ia = indices[t * 3];
    const ib = indices[t * 3 + 1];
    const ic = indices[t * 3 + 2];
    if (ia === undefined || ib === undefined || ic === undefined) continue;
    if (ia >= vertexCount || ib >= vertexCount || ic >= vertexCount) continue;
    const ax = positions[ia * 3] as number;
    const ay = positions[ia * 3 + 1] as number;
    const az = positions[ia * 3 + 2] as number;
    const bx = positions[ib * 3] as number;
    const by = positions[ib * 3 + 1] as number;
    const bz = positions[ib * 3 + 2] as number;
    const cx = positions[ic * 3] as number;
    const cy = positions[ic * 3 + 1] as number;
    const cz = positions[ic * 3 + 2] as number;
    vol6 +=
      ax * (by * cz - bz * cy) -
      ay * (bx * cz - bz * cx) +
      az * (bx * cy - by * cx);
    const e1x = bx - ax;
    const e1y = by - ay;
    const e1z = bz - az;
    const e2x = cx - ax;
    const e2y = cy - ay;
    const e2z = cz - az;
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    area += Math.hypot(nx, ny, nz) / 2;
  }

  const size: Vec3 = {
    x: Math.abs(maxX - minX),
    y: Math.abs(maxY - minY),
    z: Math.abs(maxZ - minZ),
  };
  return {
    vertexCount,
    triangleCount,
    boundingBox: {
      min: { x: minX, y: minY, z: minZ },
      max: { x: maxX, y: maxY, z: maxZ },
      size,
    },
    volumeMM3: Math.abs(vol6) / 6,
    surfaceAreaMM2: area,
  };
}

/** PLY 顶点颜色 → Uint8 rgb（三通道） */
function readPlyVertexColors(
  geometry: THREE.BufferGeometry,
  vertexCount: number
): Uint8Array | undefined {
  const attr = geometry.getAttribute("color");
  if (!attr || attr.count < vertexCount) return undefined;
  const array = attr.array as ArrayLike<number>;
  const stride = attr.itemSize;
  const isFloat = array instanceof Float32Array;
  const out = new Uint8Array(vertexCount * 3);
  for (let i = 0; i < vertexCount; i++) {
    for (let k = 0; k < 3; k++) {
      const raw = array[i * stride + k];
      const v = raw === undefined ? 0 : raw;
      out[i * 3 + k] = isFloat
        ? Math.max(0, Math.min(255, Math.round(v * 255)))
        : Math.max(0, Math.min(255, Math.round(v)));
    }
  }
  return out;
}

/**
 * sRGB 8bit → 线性 0~1 的查表 + 三角汤展开都在 `./ply-colors.ts`
 * （`expandPlyColorsToSoup`，2026-12-11）—— 那边是纯函数、进 `unit` project 测。
 */

/** 上传缓存键 / 去重用的轻量指纹（长度 + 采样顶点） */
function sourceMeshFingerprint(
  positions: Float32Array,
  indices: Uint32Array
): string {
  let h = 2166136261;
  const mix = (n: number): void => {
    h ^= n >>> 0;
    h = Math.imul(h, 16777619) >>> 0;
  };
  mix(positions.length);
  mix(indices.length);
  const step = Math.max(3, Math.floor(positions.length / 600) * 3);
  for (let i = 0; i < positions.length; i += step) {
    mix(Math.round((positions[i] ?? 0) * 1000));
    mix(Math.round((positions[i + 1] ?? 0) * 1000));
    mix(Math.round((positions[i + 2] ?? 0) * 1000));
  }
  return `${h.toString(16)}-${positions.length}-${indices.length}`;
}

/**
 * PLY 懒加载：不生成 OBJ 文本，留索引几何给下单 / 导出用
 */
async function extractPlyDeferred(
  file: File,
  onProgress: ((p: ExtractProgress) => void) | undefined,
  options: ExtractOptions
): Promise<ZipExtractResult> {
  try {
    onProgress?.({ phase: "unzip", percent: 10 });
    const arrayBuffer = await file.arrayBuffer();
    onProgress?.({ phase: "unzip", percent: 40 });

    const geometry = new PLYLoader().parse(arrayBuffer);
    const posAttr = geometry.getAttribute("position");
    if (!posAttr || posAttr.count === 0) {
      return {
        model: null,
        allFiles: [],
        error: "模型几何体为空，未找到顶点数据",
      };
    }

    const positions = asFloat32Array(posAttr.array);
    const vertexCount = Math.floor(positions.length / 3);
    const indexAttr = geometry.getIndex();
    const indices =
      indexAttr && indexAttr.count >= 3
        ? asUint32Array(indexAttr.array)
        : sequentialIndices(vertexCount);
    const trimmedIndices = indices.subarray(
      0,
      Math.floor(indices.length / 3) * 3
    );

    const metrics = computeIndexedMetrics(positions, trimmedIndices);
    if (!metrics) {
      return { model: null, allFiles: [], error: "解析失败，未找到三角形" };
    }

    onProgress?.({ phase: "parse", percent: 70 });

    // 支撑 / 预览用的几何（超上限就**直接对索引几何减面**，不摊三角汤）
    const cap = options.maxSupportTriangles;
    /*
     * PLY 顶点颜色（2026-12-11）
     *
     * - 没减面：直接把「顶点色」按索引摊成三角汤颜色（逐三角形 9 个 float）
     * - 减面：颜色**跟着减面一起走**（`decimateIndexedGeometry(..., colors)`），
     *   取「该格子第一个顶点」的颜色 —— 大模型（ZBrush 高模）也有颜色。
     *   颜色在减面里是**线性 0~1**，所以先过一遍 `plyVertexColorsToLinear`。
     */
    const colors = readPlyVertexColors(geometry, vertexCount);

    let previewPositions: Float32Array;
    let previewColors: Float32Array | undefined;
    let supportApprox: ObjParseResult["supportApprox"];
    if (cap && metrics.triangleCount > cap) {
      // 只有减面那条路才需要「逐顶点线性颜色」—— 不超上限就别多分配一份
      const vertexLinear = colors
        ? plyVertexColorsToLinear(colors, vertexCount)
        : undefined;
      const decimated = decimateIndexedGeometry(
        positions,
        trimmedIndices,
        cap,
        vertexLinear
      );
      if (decimated) {
        previewPositions = decimated.positions;
        previewColors = decimated.colors;
        supportApprox = {
          sourceTriangleCount: decimated.sourceTriangleCount,
          usedTriangleCount: decimated.triangleCount,
          cellSizeMM: decimated.cellSizeMM,
        };
      } else {
        previewPositions = indexedToSoup(positions, trimmedIndices);
        previewColors = colors
          ? expandPlyColorsToSoup(colors, trimmedIndices)
          : undefined;
      }
    } else {
      previewPositions = indexedToSoup(positions, trimmedIndices);
      previewColors = colors
        ? expandPlyColorsToSoup(colors, trimmedIndices)
        : undefined;
    }

    const sourceMesh: PlySourceMesh & { fingerprint: string } = {
      positions,
      indices: trimmedIndices,
      ...(colors ? { colors } : {}),
      fingerprint: sourceMeshFingerprint(positions, trimmedIndices),
    };

    const fileBaseName = file.name.split("/").pop() || file.name;
    const nameWithoutExt = fileBaseName.replace(/\.[^.]+$/, "");

    const parseResult: ObjParseResult = {
      vertexCount: metrics.vertexCount,
      faceCount: metrics.triangleCount,
      triangleCount: metrics.triangleCount,
      boundingBox: metrics.boundingBox,
      volumeMM3: metrics.volumeMM3,
      volumeCM3: metrics.volumeMM3 / 1000,
      surfaceAreaMM2: metrics.surfaceAreaMM2,
      surfaceAreaCM2: metrics.surfaceAreaMM2 / 100,
      positions: previewPositions,
      ...(previewColors ? { vertexColors: previewColors } : {}),
      ...(supportApprox ? { supportApprox } : {}),
    };

    onProgress?.({ phase: "parse", percent: 100 });

    return {
      model: {
        name: nameWithoutExt,
        objFileName: file.name,
        textureFileNames: [],
        // 懒加载：不生成 454MB OBJ 文本；下单 / 导出时编码二进制 PLY
        objText: "",
        sourceMesh,
        parseResult,
      },
      allFiles: [{ name: file.name, size: file.size }],
    };
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `PLY 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

/**
 * 把 three 的纹理转成 PNG Blob。
 *
 * glTF 的贴图在 GLB 里是内嵌二进制,GLTFLoader 解码成 ImageBitmap;
 * 要把它导出成 PNG 文件(进 zip / 建 blob URL),得先画到 canvas 上。
 *
 * **竖直方向要翻转**:glTF 的贴图是 `flipY = false`(UV 原点在左上),
 * 而 OBJ/MTL 走 MTLLoader,那边是 `flipY = true`(UV 原点在左下)。
 * 不翻转的话贴图上下颠倒 —— 那也是「贴图错乱」。
 */
async function textureToPngBlob(
  texture: THREE.Texture
): Promise<Blob | undefined> {
  const image = texture.image as
    | ImageBitmap
    | HTMLImageElement
    | HTMLCanvasElement
    | undefined;
  if (!image || typeof document === "undefined") return undefined;

  const width = (image as { width?: number }).width ?? 0;
  const height = (image as { height?: number }).height ?? 0;
  if (!width || !height) return undefined;

  try {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return undefined;
    if (!texture.flipY) {
      // 目标贴图用 flipY = true 载入 → 画的时候先翻转,才跟 glTF 的 UV 对得上
      ctx.translate(0, height);
      ctx.scale(1, -1);
    }
    ctx.drawImage(image as CanvasImageSource, 0, 0, width, height);
    return await new Promise<Blob | undefined>((resolve) => {
      canvas.toBlob((blob) => resolve(blob ?? undefined), "image/png");
    });
  } catch {
    // 跨域污染的贴图画不到 canvas → 该材质退回本色
    return undefined;
  }
}

/** 顶点属性 —— 普通 BufferAttribute 与 InterleavedBufferAttribute 都满足 */
type VertexAttribute = {
  count: number;
  getX(index: number): number;
  getY(index: number): number;
  getZ(index: number): number;
};

/** GLTF 场景里的一块网格(已应用世界变换) */
type GlbPart = {
  positions: VertexAttribute;
  uv: VertexAttribute | undefined;
  /**
   * 顶点色(`COLOR_0`,**线性**)—— 2026-12-11 加
   *
   * glTF 规范里 COLOR_0 就是线性值(three 直接给原始数据,不做 sRGB 转换),
   * 所以拿过来原样当预览的顶点色用。
   */
  color?: VertexAttribute | undefined;
  /** 每个三角形 3 个顶点下标 */
  vIdx: number[];
  /** 每个三角形 3 个 UV 下标(没有 uv 时为 undefined) */
  tIdx: number[] | undefined;
  material: THREE.Material;
};

/**
 * GLTF 场景 → OBJ 文本(带 `vt` / `usemtl`)+ 合成 MTL + 贴图文件。
 *
 * 之前 GLB 走 `mergeSceneGeometries` 把所有网格并成一个几何体,只输出 `v` / `f` ——
 * UV 和材质全丢,GLB 模型必然白模。这里改成**逐网格**输出,保住 UV 与材质分组。
 */
async function sceneToObjAssets(
  scene: THREE.Object3D,
  mtlFileName: string
): Promise<{
  objText: string;
  mtlText: string;
  textureBlobs: { name: string; blob: Blob }[];
  /**
   * `COLOR_0` 顶点色(线性,三角汤顺序,每三角形 9 个 float)—— 没有就是 undefined
   *
   * 2026-12-11:GLB 的顶点色以前**整条丢光**(转 OBJ 只写 `v` / `vt` / `f`),
   * 纯顶点色的 GLB 在预览里是白模。现在按 OBJ 的三角形顺序一起带出来,
   * 挂到 `parseResult.vertexColors`,跟 PLY 走同一套渲染。
   */
  vertexColors?: Float32Array | undefined;
}> {
  const meshes: THREE.Mesh[] = [];
  scene.traverse((child) => {
    if (child instanceof THREE.Mesh && child.geometry?.attributes.position) {
      meshes.push(child);
    }
  });

  // ---- 1. 拆出每个网格的顶点 / UV / 面 / 材质 ----
  const parts: GlbPart[] = [];
  const materials: THREE.Material[] = [];
  const seenMaterials = new Set<THREE.Material>();

  for (const mesh of meshes) {
    const geo = mesh.geometry.clone();
    geo.applyMatrix4(mesh.matrixWorld);
    const positions = geo.attributes.position;
    if (!positions || positions.count === 0) continue;
    const uv = geo.attributes.uv;
    const colorAttr = geo.attributes.color as VertexAttribute | undefined;
    const index = geo.index;
    const meshMaterials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];

    // groups 决定每个面用哪个材质;没有 groups 就整块用第一个材质
    const groups =
      geo.groups.length > 0
        ? geo.groups
        : [
            {
              start: 0,
              count: index ? index.count : positions.count,
              materialIndex: 0,
            },
          ];

    for (const group of groups) {
      const material =
        meshMaterials[group.materialIndex ?? 0] ?? meshMaterials[0];
      if (!material) continue;

      const vIdx: number[] = [];
      const tIdx: number[] = [];
      const pushTri = (a: number, b: number, c: number) => {
        vIdx.push(a, b, c);
        // three 的 uv 属性跟 position 一一对应 → 索引可以照抄
        if (uv) tIdx.push(a, b, c);
      };

      const end = group.start + group.count;
      if (index) {
        for (let i = group.start; i + 2 < end; i += 3) {
          pushTri(index.getX(i), index.getX(i + 1), index.getX(i + 2));
        }
      } else {
        for (let i = group.start; i + 2 < end; i += 3) {
          pushTri(i, i + 1, i + 2);
        }
      }

      if (vIdx.length === 0) continue;

      parts.push({
        positions,
        uv,
        color: colorAttr,
        vIdx,
        tIdx: uv ? tIdx : undefined,
        material,
      });

      if (!seenMaterials.has(material)) {
        seenMaterials.add(material);
        materials.push(material);
      }
    }
  }

  // ---- 2. 材质 → 名字 / Kd 本色 / 贴图文件 ----
  const nameByMaterial = new Map<THREE.Material, string>();
  const usedNames = new Set<string>();
  for (const material of materials) {
    const base = material.name?.trim() || "material";
    let name = base;
    let n = 1;
    while (usedNames.has(name.toLowerCase())) {
      name = `${base}_${n}`;
      n += 1;
    }
    usedNames.add(name.toLowerCase());
    nameByMaterial.set(material, name);
  }

  const textureBlobs: { name: string; blob: Blob }[] = [];
  const fileByTexture = new Map<THREE.Texture, string>();
  const usedFiles = new Set<string>();

  const textureFileName = async (
    texture: THREE.Texture | null | undefined
  ): Promise<string | undefined> => {
    if (!texture) return undefined;
    const cached = fileByTexture.get(texture);
    if (cached) return cached;
    const blob = await textureToPngBlob(texture);
    if (!blob) return undefined;
    // glTF 的 texture.name 可能是 URI(带目录)—— 只取文件名
    const stem =
      baseName(texture.name?.trim().replace(/\.[^.]+$/, "") ?? "") ||
      `texture_${textureBlobs.length + 1}`;
    let fileName = `${stem}.png`;
    let n = 1;
    while (usedFiles.has(fileName.toLowerCase())) {
      fileName = `${stem}_${n}.png`;
      n += 1;
    }
    usedFiles.add(fileName.toLowerCase());
    textureBlobs.push({ name: fileName, blob });
    fileByTexture.set(texture, fileName);
    return fileName;
  };

  const mtlLines: string[] = [];
  const srgbScratch = new THREE.Color();
  for (const material of materials) {
    const name = nameByMaterial.get(material);
    if (!name) continue;
    const std = material as THREE.MeshStandardMaterial;
    const color = std.color;
    /*
     * MTL 的 `Kd` 是 **sRGB**（OBJ 规范），而 GLTFLoader 给我们的
     * `material.color` 已经是**线性**值 —— 原样写进去，预览再按 sRGB→线性
     * 转一次，等于**转换两次**，没有贴图的 GLB 会明显偏暗（2026-12-11 修）。
     */
    const kd: [number, number, number] = color
      ? (() => {
          color.getRGB(srgbScratch, THREE.SRGBColorSpace);
          return [srgbScratch.r, srgbScratch.g, srgbScratch.b];
        })()
      : [0.8, 0.8, 0.8];
    mtlLines.push(`newmtl ${name}`);
    mtlLines.push(
      `Kd ${kd[0].toFixed(6)} ${kd[1].toFixed(6)} ${kd[2].toFixed(6)}`
    );
    const mapFile = await textureFileName(std.map);
    if (mapFile) mtlLines.push(`map_Kd ${mapFile}`);
    const normFile = await textureFileName(std.normalMap);
    if (normFile) mtlLines.push(`norm ${normFile}`);
  }

  // ---- 3. 拼 OBJ 文本 ----
  const lines: string[] = [`mtllib ${mtlFileName}`];
  let vertexOffset = 0;
  let uvOffset = 0;
  /*
   * 顶点色：OBJ 没有标准写法，颜色单独带出来（三角汤顺序，跟 `f` 一一对应）。
   * 只有至少一块网格有 COLOR_0 才产出；没有颜色的块补白色（乘贴图/本色不变）。
   */
  const hasAnyColor = parts.some((p) => !!p.color);
  const colorSoup: number[] | null = hasAnyColor ? [] : null;

  for (const part of parts) {
    const pos = part.positions;
    for (let i = 0; i < pos.count; i++) {
      lines.push(`v ${pos.getX(i)} ${pos.getY(i)} ${pos.getZ(i)}`);
    }
    if (part.uv) {
      const uv = part.uv;
      for (let i = 0; i < uv.count; i++) {
        lines.push(`vt ${uv.getX(i)} ${uv.getY(i)}`);
      }
    }

    const name = nameByMaterial.get(part.material);
    if (name) lines.push(`usemtl ${name}`);

    for (let i = 0; i < part.vIdx.length; i += 3) {
      const a = part.vIdx[i]! + 1 + vertexOffset;
      const b = part.vIdx[i + 1]! + 1 + vertexOffset;
      const c = part.vIdx[i + 2]! + 1 + vertexOffset;
      if (part.tIdx) {
        const ta = part.tIdx[i]! + 1 + uvOffset;
        const tb = part.tIdx[i + 1]! + 1 + uvOffset;
        const tc = part.tIdx[i + 2]! + 1 + uvOffset;
        lines.push(`f ${a}/${ta} ${b}/${tb} ${c}/${tc}`);
      } else {
        lines.push(`f ${a} ${b} ${c}`);
      }
      if (colorSoup) {
        const cols = part.color;
        for (let k = 0; k < 3; k++) {
          const vi = part.vIdx[i + k]!;
          colorSoup.push(
            cols ? cols.getX(vi) : 1,
            cols ? cols.getY(vi) : 1,
            cols ? cols.getZ(vi) : 1
          );
        }
      }
    }

    vertexOffset += pos.count;
    if (part.uv) uvOffset += part.uv.count;
  }

  return {
    objText: lines.join("\n"),
    mtlText: mtlLines.join("\n"),
    textureBlobs,
    ...(colorSoup ? { vertexColors: new Float32Array(colorSoup) } : {}),
  };
}

/**
 * 解析 GLB / GLTF 文件
 */
export async function extractGlb(
  file: File,
  onProgress?: (p: ExtractProgress) => void
): Promise<ZipExtractResult> {
  try {
    onProgress?.({ phase: "unzip", percent: 10 });
    const arrayBuffer = await file.arrayBuffer();
    onProgress?.({ phase: "unzip", percent: 30 });

    const loader = new GLTFLoader();
    const gltf = await new Promise<GLTF>((resolve, reject) => {
      loader.parse(arrayBuffer, "", resolve, reject);
    });

    onProgress?.({ phase: "unzip", percent: 45 });

    const scene = gltf.scene || gltf.scenes[0];
    if (!scene) {
      return {
        model: null,
        allFiles: [],
        error: "GLB/GLTF 内没有场景数据",
      };
    }

    // 合成 OBJ + MTL(保住 UV 与材质分组)+ 导出贴图
    const stem = file.name.replace(/\.[^.]+$/, "") || "model";
    const mtlFileName = `${stem}.mtl`;
    const assets = await sceneToObjAssets(scene, mtlFileName);
    const objText = assets.objText;

    onProgress?.({ phase: "parse", percent: 60 });

    await yieldToUI();

    const workerResult = await parseObjInWorker(objText, {
      sendGeometry: true,
      onProgress: (wp) => {
        const pct = 60 + Math.round((wp.percent / 95) * 35);
        onProgress?.({ phase: "parse", percent: pct });
      },
    });

    onProgress?.({ phase: "parse", percent: 100 });

    const parseResult = workerResultToParseResult(workerResult);
    if (parseResult.vertexCount === 0) {
      return {
        model: null,
        allFiles: [],
        error: "GLB/GLTF 解析失败，未找到顶点数据",
      };
    }
    // COLOR_0 顶点色（线性，跟 `f` 同序）—— 有就挂上，跟 PLY 走同一套渲染
    if (assets.vertexColors) {
      parseResult.vertexColors = assets.vertexColors;
    }

    // 按材质解析贴图:每个材质挂它自己的 map_Kd
    const materials = parseMtl(assets.mtlText);
    const materialTextures = matchMaterialTextures(
      materials,
      assets.textureBlobs
    );
    const urlsByMaterial = buildTextureUrlMap(
      materialTextures,
      assets.textureBlobs,
      (blob) => URL.createObjectURL(blob)
    );
    const textureUrls = buildSlotTextureUrls(
      materials,
      urlsByMaterial,
      parseUsemtlNames(objText)
    );
    const previewUrl = pickPreviewTextureUrl(materials, textureUrls);

    return {
      model: {
        name: stem,
        objFileName: `${stem}.obj`,
        mtlFileName,
        textureFileNames: assets.textureBlobs.map((t) => t.name),
        objText,
        mtlText: assets.mtlText,
        parseResult,
        previewUrl,
        textureBlobs: assets.textureBlobs,
        textureUrls,
      },
      allFiles: [{ name: file.name, size: 0 }],
    };
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `GLB/GLTF 解析失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Internal: OBJ + MTL + 贴图 → ModelFile(zip / rar / 多文件共用)
// ---------------------------------------------------------------------------

/**
 * 装配好的一份 OBJ 资产 —— `assembleObjModel()` 的入参
 *
 * 「装配」= 把可能来自不同地方(压缩包里的条目、用户一起选中的几个文件)的
 * OBJ 文本、MTL 文本、贴图 blob 收成同一份形状。之后的步骤(空文件判定 /
 * worker 解析 / 材质贴图匹配 / ModelFile 组装)两边完全一样,所以抽在这里 ——
 * **只写一份**,两条路不会漂。
 */
type AssembledObjModel = {
  /** 合并后的 OBJ 文本 */
  objText: string;
  /** 合并后的 MTL 文本(没有 MTL 时为 undefined) */
  mtlText?: string | undefined;
  /** 合并后 OBJ 里 `mtllib` 指向的文件名 */
  mtlFileName?: string | undefined;
  /** 模型显示名(**不带扩展名**) */
  name: string;
  /** OBJ 文件名(单个时是真实文件名) */
  objFileName: string;
  textureBlobs: { name: string; blob: Blob }[];
  textureFileNames: string[];
  allFiles: { name: string; size: number }[];
  /** OBJ 原始字节数 —— 文本为空时用来分辨「空壳」还是「编码不对」 */
  totalObjBytes: number;
  /**
   * 文本为空时那句话的开头
   *
   * 压缩包那条说「压缩包里的」,多文件那条说「选中的」—— 用户得知道
   * 到底是**哪一个**来源的文件是空的。
   */
  emptyLabel: string;
};

/**
 * OBJ 文本 + MTL + 贴图 → `ModelFile`
 *
 * 步骤:空文本判定 → worker 解析 → 材质贴图匹配 → 组装。
 */
async function assembleObjModel(
  assembled: AssembledObjModel,
  onProgress?: (p: ExtractProgress) => void
): Promise<ZipExtractResult> {
  const {
    objText,
    mtlText,
    mtlFileName,
    name,
    objFileName,
    textureBlobs,
    allFiles,
    totalObjBytes,
    emptyLabel,
  } = assembled;

  // OBJ 是空的 —— 说清楚是「空壳」还是「编码不对」
  //
  // 0 字节 ⇒ 那个 `.obj` 本身就是空壳(打包的时候没放进去 / 放的是快捷方式 /
  // 云盘占位符);有字节但解不出来 ⇒ 编码不对。
  if (!objText.trim()) {
    return {
      model: null,
      allFiles,
      error: `${emptyLabel} OBJ 读出来是空的(${objFileName})—— ${describeEmptyObjFile(totalObjBytes)}`,
    };
  }

  // Yield so the UI can paint before kicking off the worker
  await yieldToUI();

  const workerResult = await parseObjInWorker(objText, {
    sendGeometry: true,
    /* 大模型(300MB 上限)解析可能超过 30 秒 —— 别用默认的 30s 把它判死 */
    timeoutMs: 300_000,
    onProgress: (wp) => {
      const pct = 30 + Math.round((wp.percent / 95) * 65);
      onProgress?.({ phase: "parse", percent: pct });
    },
  });

  onProgress?.({ phase: "parse", percent: 100 });

  const parseResult = workerResultToParseResult(workerResult);

  if (parseResult.vertexCount === 0) {
    return {
      model: null,
      allFiles,
      error: "OBJ 文件解析失败，未找到顶点数据",
    };
  }

  // 按材质解析贴图：每个材质挂它自己 map_Kd 指向的那张图
  let previewUrl: string | undefined;
  let textureUrls: TextureUrlMap | undefined;
  let textureDiagnostics: TextureDiagnostic[] | undefined;
  let usedTextureBlobs: { name: string; blob: Blob }[] = [];
  let usedTextureNames: string[] = [];
  if (mtlText) {
    const materials = parseMtl(mtlText);
    const materialTextures = matchMaterialTextures(materials, textureBlobs);
    const usedNames = new Set<string>();
    for (const entry of Object.values(materialTextures)) {
      for (const key of ["map", "specularMap", "normalMap"] as const) {
        const name = entry[key];
        if (name) usedNames.add(name);
      }
    }
    usedTextureBlobs = textureBlobs.filter((tb) => usedNames.has(tb.name));
    usedTextureNames = usedTextureBlobs.map((tb) => tb.name);
    const urlsByMaterial = buildTextureUrlMap(
      materialTextures,
      usedTextureBlobs,
      (blob) => URL.createObjectURL(blob)
    );
    // viewer 是拿 OBJ 的 `usemtl` 名查贴图的,而贴图按 MTL 的 `newmtl` 名存着
    // —— 两者对不上(大小写 / `.001` 后缀)就会查不到,模型直接变白模。
    // 这里把 `usemtl` 名也建成别名,两边都能查到。
    const slotNames = parseUsemtlNames(objText);
    textureUrls = buildSlotTextureUrls(materials, urlsByMaterial, slotNames);
    previewUrl = pickPreviewTextureUrl(materials, textureUrls);
    textureDiagnostics = diagnoseMaterialTextures(
      materials,
      materialTextures,
      slotNames.length > 0 ? slotNames : materials.map((m) => m.name)
    );
  }

  const model: ModelFile = {
    name,
    objFileName,
    mtlFileName,
    textureFileNames: usedTextureNames,
    objText,
    mtlText,
    parseResult,
    previewUrl,
    textureBlobs: usedTextureBlobs,
    textureUrls,
    textureDiagnostics,
  };
  return { model, allFiles };
}

// ---------------------------------------------------------------------------
// Public helper: OBJ + MTL + 贴图 **多选**(不经压缩包)
// ---------------------------------------------------------------------------

const ARCHIVE_EXTENSIONS = [".zip", ".rar", ".cbr"];

function isObjName(lowerName: string): boolean {
  return lowerName.endsWith(".obj");
}

function isMtlName(lowerName: string): boolean {
  return lowerName.endsWith(".mtl");
}

function isArchiveName(lowerName: string): boolean {
  return ARCHIVE_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
}

/**
 * 用户一次选中 / 拖进来**多个文件**时的入口
 *
 * ## 为什么需要它
 *
 * 以前拖进来的文件只看**第一个**:`.obj` 走 `extractDirectObj()`(明说
 * 「no textures / MTL」),带贴图的模型只能先自己打成 zip —— 工作室手上
 * 导出的常常就是 `model.obj` + `model.mtl` + `texture.png` 三件散着的。
 *
 * ## 分组口径
 *
 * - 选中的是**一个**文件 ⇒ 原样走 `extractModelZip()`(行为一个字节不变)
 * - 有 `.obj` ⇒ OBJ 文本 + 选中的 `.mtl` + 贴图一起装配
 * - 没有 `.obj`、但只有一个压缩包 ⇒ 走那个压缩包(拖拽时多带了一个 `.txt`
 *   之类的不该报错)
 * - 其它 ⇒ 说清楚缺的是 `.obj`
 *
 * MTL 的挑选跟压缩包那条完全一致:OBJ 的 `mtllib` 指向哪个就用哪个,
 * 没写就退回第一个候选。
 */
function dirPrefix(path: string): string {
  const clean = path.replace(/\\/g, "/").replace(/^\.\/+/, "");
  const pos = clean.lastIndexOf("/");
  return pos >= 0 ? clean.slice(0, pos + 1) : "";
}

export async function extractModelFiles(
  files: File[],
  onProgress?: (p: ExtractProgress) => void,
  options: ExtractOptions = {}
): Promise<ZipExtractResult> {
  if (files.length === 0) {
    return { model: null, allFiles: [], error: "没有选中任何文件" };
  }
  if (files.length === 1) {
    const result = await extractModelZip(files[0]!, onProgress, options);
    return result.model && options.maxSupportTriangles
      ? withSupportDecimation(result, options.maxSupportTriangles)
      : result;
  }

  const objFiles: File[] = [];
  const mtlFiles: File[] = [];
  const textureFiles: File[] = [];
  const archives: File[] = [];
  for (const f of files) {
    const lower = f.name.toLowerCase();
    if (isObjName(lower)) objFiles.push(f);
    else if (isMtlName(lower)) mtlFiles.push(f);
    else if (isTextureName(lower)) textureFiles.push(f);
    else if (isArchiveName(lower)) archives.push(f);
  }

  if (objFiles.length === 0) {
    // 只选了一个压缩包(多带了张无关的文件)⇒ 还是走压缩包那条路
    if (archives.length === 1) {
      return extractModelZip(archives[0]!, onProgress, options);
    }
    return {
      model: null,
      allFiles: files.map((f) => ({ name: f.name, size: f.size })),
      error:
        "选中的文件里没有 .obj —— 请把 OBJ 模型和它的 MTL / 贴图一起选中" +
        "(或者直接拖入 ZIP 压缩包)",
    };
  }

  // 仅一个 OBJ、无外部材质与贴图时保留直接解析；其他散文件一起交给材质装配器。
  if (
    objFiles.length === 1 &&
    mtlFiles.length === 0 &&
    textureFiles.length === 0
  ) {
    return extractModelZip(objFiles[0]!, onProgress, options);
  }
  const assetPaths =
    options.assetPaths ?? new Map(files.map((file) => [file, file.name]));
  const cleanPath = (path: string): string =>
    path
      .replace(/\\/g, "/")
      .replace(/^\.\/+/, "")
      .replace(/\/+/g, "/");
  const pathOf = (file: File): string =>
    cleanPath(assetPaths.get(file) ?? file.name);
  const allFiles = [...objFiles, ...mtlFiles, ...textureFiles].map((f) => ({
    name: f.name,
    size: f.size,
  }));
  const nameOf = pathOf;
  const mtlTexts = new Map<File, string>();
  for (const file of mtlFiles) {
    mtlTexts.set(
      file,
      decodeObjBytes(new Uint8Array(await file.arrayBuffer()))
    );
  }
  const textureBlobs = textureFiles.map((file) => ({
    name: nameOf(file),
    blob: file,
  }));
  const textureNames = textureBlobs.map((tb) => tb.name);
  const keyOf = (path: string): string => normalizeAssetPath(path);

  const findMtlForObj = (
    objPath: string,
    refs: string[]
  ): { file: File; text: string } | undefined => {
    if (mtlFiles.length === 0) return undefined;
    const objDir = dirPrefix(objPath);
    for (const ref of refs) {
      const refBase = baseName(ref).toLowerCase();
      const exact = mtlFiles.filter(
        (m) => keyOf(nameOf(m)) === keyOf(`${objDir}${ref}`)
      );
      if (exact.length > 0) {
        return { file: exact[0]!, text: mtlTexts.get(exact[0]!) ?? "" };
      }
      const byBase = mtlFiles.filter(
        (m) => baseName(nameOf(m)).toLowerCase() === refBase
      );
      const sameDir = byBase.filter((m) => dirPrefix(nameOf(m)) === objDir);
      const picked = (sameDir.length > 0 ? sameDir : byBase)[0];
      if (picked) return { file: picked, text: mtlTexts.get(picked) ?? "" };
    }
    const sameDir = mtlFiles.find((m) => dirPrefix(nameOf(m)) === objDir);
    const picked = sameDir ?? mtlFiles[0]!;
    return { file: picked, text: mtlTexts.get(picked) ?? "" };
  };

  const resolveTextureRef = (
    ref: string,
    mtlDir: string
  ): string | undefined => {
    const raw = ref.replace(/\\/g, "/");
    const refBase = baseName(raw).toLowerCase();
    const desired = keyOf(`${mtlDir}${raw}`);
    const exact = textureBlobs.filter((tb) => keyOf(tb.name) === desired);
    if (exact.length === 1) return exact[0]!.name;
    if (exact.length > 1) return undefined;
    const sameDir = textureBlobs.filter(
      (tb) =>
        keyOf(dirPrefix(tb.name)) === keyOf(mtlDir) &&
        baseName(tb.name).toLowerCase() === refBase
    );
    if (sameDir.length === 1) return sameDir[0]!.name;
    if (sameDir.length > 1) return undefined;
    const byBase = textureBlobs.filter(
      (tb) => baseName(tb.name).toLowerCase() === refBase
    );
    if (byBase.length === 1) return byBase[0]!.name;
    return undefined;
  };

  const sources = [];
  let totalObjBytes = 0;
  for (const [index, file] of objFiles.entries()) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    totalObjBytes += bytes.length;
    const text = decodeObjBytes(bytes);
    if (!text.trim()) {
      return {
        model: null,
        allFiles,
        error: `选中的 OBJ 读出来是空的(${file.name}) —— ${describeEmptyObjFile(bytes.length)}`,
      };
    }
    const objName = nameOf(file);
    const matchedMtl = findMtlForObj(objName, parseMtllibNames(text));
    const mtlDir = matchedMtl ? dirPrefix(nameOf(matchedMtl.file)) : "";
    const mtlText = matchedMtl
      ? rewriteMtlTextureRefs(matchedMtl.text, (ref) =>
          resolveTextureRef(ref, mtlDir)
        )
      : undefined;
    sources.push({
      objText: text,
      objFileName: objName,
      mtlFileName: matchedMtl ? nameOf(matchedMtl.file) : undefined,
      mtlText,
    });
    onProgress?.({
      phase: "unzip",
      percent: 10 + Math.round(((index + 1) / objFiles.length) * 20),
    });
  }
  const combined = combineObjSources(sources);
  const isSingleObj = objFiles.length === 1;
  const outputObjName = isSingleObj
    ? baseName(nameOf(objFiles[0]!))
    : `${objFiles.length} 个 OBJ 合并`;
  const modelName = isSingleObj
    ? baseName(outputObjName).replace(/\.[^.]+$/, "")
    : `组合模型(${objFiles.length})`;
  return assembleObjModel(
    {
      objText: combined.objText,
      mtlText: combined.mtlText,
      mtlFileName: combined.mtlFileName,
      name: modelName,
      objFileName: outputObjName,
      textureBlobs,
      textureFileNames: textureNames,
      allFiles,
      totalObjBytes,
      emptyLabel: "选中的",
    },
    onProgress
  );
}

// ---------------------------------------------------------------------------
// Public helper: extract from a ZIP archive
// ---------------------------------------------------------------------------

/**
 * JSZip 读取失败时，尝试修复 EOCD 中央目录偏移后再读一次。
 *
 * 某些导出工具写出的 ZIP 中央目录偏移跟实际位置对不上 → JSZip 在
 * `readCentralDir` 报 `expected N records in central dir, got 0`。
 */
async function loadZipWithRepair(file: File): Promise<JSZip> {
  try {
    return await JSZip.loadAsync(file);
  } catch (firstError) {
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      throw firstError;
    }
    const patched = repairZipCentralDirectoryOffset(bytes);
    if (!patched) throw firstError;
    try {
      return await JSZip.loadAsync(patched);
    } catch {
      throw firstError;
    }
  }
}

export async function extractZip(
  file: File,
  onProgress?: (p: ExtractProgress) => void,
  _options: ExtractOptions = {}
): Promise<ZipExtractResult> {
  try {
    onProgress?.({ phase: "unzip", percent: 5 });

    const zip = await loadZipWithRepair(file);
    const allFiles: { name: string; size: number }[] = [];

    const entries = Object.values(zip.files);
    let processed = 0;
    // 收集所有 OBJ 文件（组合模型可能包含多个）
    const objFiles: { entry: JSZip.JSZipObject; name: string }[] = [];
    // 压缩包里可能有多个 .mtl —— 真正配套的那个由 OBJ 的 `mtllib` 指定
    const mtlFiles: { entry: JSZip.JSZipObject; name: string }[] = [];
    const textureFileNames: string[] = [];
    const textureBlobs: { name: string; blob: Blob }[] = [];

    for (const entry of entries) {
      if (entry.dir) {
        processed++;
        continue;
      }
      allFiles.push({ name: entry.name, size: 0 });
      const lower = entry.name.toLowerCase();
      if (lower.endsWith(".obj")) {
        objFiles.push({ entry, name: entry.name });
      } else if (lower.endsWith(".mtl")) {
        mtlFiles.push({ entry, name: entry.name });
      } else if (isTextureName(lower)) {
        textureFileNames.push(entry.name);
        const blob = await entry.async("blob");
        textureBlobs.push({ name: entry.name, blob });
      }
      processed++;
      onProgress?.({
        phase: "unzip",
        percent: Math.min(
          25,
          5 + Math.floor((processed / Math.max(entries.length, 1)) * 20)
        ),
      });
    }

    if (objFiles.length === 0) {
      return {
        model: null,
        allFiles,
        error: "压缩包内未找到 .obj 文件，请确认压缩包包含 OBJ 模型",
      };
    }

    onProgress?.({ phase: "unzip", percent: 28 });

    // 读出所有 MTL 文本
    //
    // **走字节 + `decodeObjBytes`** —— 不是 `entry.async("text")`：MTL 跟 OBJ
    // 是同一个工具导出的,编码也一样(Windows 上不少是 UTF-16)。按 UTF-8 解
    // 出来是乱码的话,OBJ 里的 `usemtl` 名字跟 MTL 里的对不上 —— 材质全丢,
    // 模型只剩一块白。
    const mtlTexts = new Map<string, string>();
    for (const m of mtlFiles) {
      mtlTexts.set(m.name, decodeObjBytes(await m.entry.async("uint8array")));
    }
    const mtlCandidates = [...mtlTexts.keys()];

    // 每个 OBJ 按自己的 `mtllib` 找配套 MTL，再合并（组合模型）
    //
    // **走字节 + `decodeObjBytes`** —— 不是 `entry.async("text")`：后者永远
    // 按 UTF-8 解，而 Windows 上不少工具导出的 OBJ 是 UTF-16（解出来是一堆
    // 带 NUL 的乱码，worker 一个顶点都认不出来）。顺带把 UTF-8 的 BOM 摘掉。
    const sources = [];
    // 包里那几个 OBJ 一共多少字节 —— 空的时候用来判断「是空壳还是编码不对」
    let totalObjBytes = 0;
    for (let i = 0; i < objFiles.length; i++) {
      const { entry, name } = objFiles[i]!;
      const bytes = await entry.async("uint8array");
      totalObjBytes += bytes.length;
      const text = decodeObjBytes(bytes);
      const picked = pickMtlFileName(parseMtllibNames(text), mtlCandidates);
      sources.push({
        objText: text,
        objFileName: name,
        mtlFileName: picked,
        mtlText: picked ? mtlTexts.get(picked) : undefined,
      });
      onProgress?.({
        phase: "unzip",
        percent: Math.min(30, 28 + Math.floor(((i + 1) / objFiles.length) * 2)),
      });
    }

    // 合并：顶点与 UV 索引分别偏移，材质名撞车时同步改名
    const combined = combineObjSources(sources);
    const objFileName =
      objFiles.length === 1
        ? objFiles[0]!.name
        : `${objFiles.length} 个 OBJ 合并`;
    onProgress?.({ phase: "unzip", percent: 30 });

    // 模型名称：单个文件取文件名，多个文件用合并名
    let nameWithoutExt: string;
    if (objFiles.length === 1) {
      const fileBaseName =
        objFiles[0]!.name.split("/").pop() || objFiles[0]!.name;
      nameWithoutExt = fileBaseName.replace(/\.[^.]+$/, "");
    } else {
      nameWithoutExt = `组合模型(${objFiles.length})`;
    }

    return await assembleObjModel(
      {
        objText: combined.objText,
        mtlText: combined.mtlText,
        mtlFileName: combined.mtlFileName,
        name: nameWithoutExt,
        objFileName,
        textureBlobs,
        textureFileNames,
        allFiles,
        totalObjBytes,
        emptyLabel: "压缩包里的",
      },
      onProgress
    );
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `[${err instanceof Error ? err.stack : "unknown"}] 解压失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

// ---------------------------------------------------------------------------
// Public helper: extract from a RAR archive (uses node-unrar-js, WASM-based)
// ---------------------------------------------------------------------------

export async function extractRar(
  file: File,
  onProgress?: (p: ExtractProgress) => void,
  _options: ExtractOptions = {}
): Promise<ZipExtractResult> {
  try {
    onProgress?.({ phase: "unzip", percent: 5 });

    // Read file as ArrayBuffer for node-unrar-js
    const arrayBuffer = await file.arrayBuffer();
    onProgress?.({ phase: "unzip", percent: 10 });

    // Pre-load WASM binary (avoids runtime path resolution issues with Turbopack)
    const wasmBinary = await loadUnrarWasm();
    onProgress?.({ phase: "unzip", percent: 20 });

    // Create WASM-based extractor with preloaded binary
    const extractor = await createExtractorFromData({
      data: arrayBuffer,
      wasmBinary,
    });
    onProgress?.({ phase: "unzip", percent: 25 });

    // List all files in the archive
    const list = extractor.getFileList();
    const allFiles: { name: string; size: number }[] = [];
    const objFiles: { name: string }[] = [];
    // 压缩包里可能有多个 .mtl —— 真正配套的那个由 OBJ 的 `mtllib` 指定
    const mtlFiles: string[] = [];
    const textureFileNames: string[] = [];

    for (const fh of list.fileHeaders) {
      if (fh.flags.directory) continue;
      allFiles.push({ name: fh.name, size: fh.unpSize });
      const lower = fh.name.toLowerCase();
      if (lower.endsWith(".obj")) {
        objFiles.push({ name: fh.name });
      } else if (lower.endsWith(".mtl")) {
        mtlFiles.push(fh.name);
      } else if (isTextureName(lower)) {
        textureFileNames.push(fh.name);
      }
    }

    if (objFiles.length === 0) {
      return {
        model: null,
        allFiles,
        error: "RAR 压缩包内未找到 .obj 文件，请确认压缩包包含 OBJ 模型",
      };
    }

    onProgress?.({ phase: "unzip", percent: 28 });

    // Extract all files (we need OBJ + MTL + textures)
    // Extract only the files we care about (OBJ, MTL, textures)
    const wantedNames = new Set<string>();
    for (const f of objFiles) wantedNames.add(f.name);
    for (const m of mtlFiles) wantedNames.add(m);
    for (const t of textureFileNames) wantedNames.add(t);

    const extracted = extractor.extract({
      files: (fh) => wantedNames.has(fh.name),
    });

    // Collect extracted file contents
    const fileContents = new Map<string, Uint8Array>();
    const rarTextureBlobs: { name: string; blob: Blob }[] = [];
    for (const arcFile of extracted.files) {
      const name = arcFile.fileHeader.name;
      const content = arcFile.extraction;
      if (content) {
        fileContents.set(name, content as Uint8Array);
        // If it's a texture, save as blob
        const lower = name.toLowerCase();
        if (isTextureName(lower)) {
          const bytes = content as Uint8Array;
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          const blob = new Blob([copy.buffer]);
          rarTextureBlobs.push({ name, blob });
        }
      }
    }

    onProgress?.({ phase: "unzip", percent: 30 });

    // 每个 OBJ 按自己的 `mtllib` 找配套 MTL，再合并（组合模型）
    //
    // **解码走 `decodeObjBytes`** —— 不是 `TextDecoder`：它永远按 UTF-8 解，
    // 而 Windows 上不少工具导出的 OBJ 是 UTF-16（按 UTF-8 解出来是一堆带
    // NUL 的乱码，worker 一个顶点都认不出来）。顺带把 UTF-8 的 BOM 摘掉。
    //
    // MTL 也走同一套 —— 它跟 OBJ 是同一个工具导出的,编码一样。MTL 解成乱码
    // 的话,OBJ 里的 `usemtl` 跟 MTL 里的材质名对不上,模型只剩一块白。
    const sources = [];
    let totalObjBytes = 0;
    for (const obj of objFiles) {
      const content = fileContents.get(obj.name);
      if (!content) continue;
      totalObjBytes += content.length;
      const text = decodeObjBytes(content);
      const picked = pickMtlFileName(parseMtllibNames(text), mtlFiles);
      const mtlContent = picked ? fileContents.get(picked) : undefined;
      sources.push({
        objText: text,
        objFileName: obj.name,
        mtlFileName: picked,
        mtlText: mtlContent ? decodeObjBytes(mtlContent) : undefined,
      });
    }

    // 合并：顶点与 UV 索引分别偏移，材质名撞车时同步改名
    const combined = combineObjSources(sources);
    const objFileName =
      objFiles.length === 1
        ? objFiles[0]!.name
        : `${objFiles.length} 个 OBJ 合并`;
    onProgress?.({ phase: "unzip", percent: 30 });

    // Model name
    let nameWithoutExt: string;
    if (objFiles.length === 1) {
      const fileBaseName =
        objFiles[0]!.name.split("/").pop() || objFiles[0]!.name;
      nameWithoutExt = fileBaseName.replace(/\.[^.]+$/, "");
    } else {
      nameWithoutExt = `组合模型(${objFiles.length})`;
    }

    return await assembleObjModel(
      {
        objText: combined.objText,
        mtlText: combined.mtlText,
        mtlFileName: combined.mtlFileName,
        name: nameWithoutExt,
        objFileName,
        textureBlobs: rarTextureBlobs,
        textureFileNames,
        allFiles,
        totalObjBytes,
        emptyLabel: "压缩包里的",
      },
      onProgress
    );
  } catch (err) {
    return {
      model: null,
      allFiles: [],
      error: `RAR 解压失败：${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
