"use client";

/**
 * 移植自 wjp-source-code/src/lib/obj-worker-client.ts —— 耗材克重报价计算器（PolyJet 全彩打印）。
 *
 * 算法逻辑与源实现保持一致；移植时仅做类型严格化（noUncheckedIndexedAccess /
 * exactOptionalPropertyTypes）与 Biome 格式化调整，未改变任何数值行为。
 */
/**
 * OBJ Web Worker client.
 *
 * Uses a Blob URL to spin up a Worker so we don't need any webpack worker-loader
 * config. The worker parses the OBJ text off the main thread and returns:
 *   - vertexCount / faceCount / triangleCount / uvCount
 *   - bounding box (min/max/size as [x,y,z] tuples)
 *   - volume (signed tetrahedra method, absolute value)
 *   - surface area (triangle area sum)
 *   - optional Float32Array positions (triangle soup: 9 floats per triangle)
 *   - optional Float32Array uvs     (6 floats per triangle, parsed from `vt` lines)
 *
 * Faces with >3 vertices are triangulated as a fan: (v0,v1,v2),(v0,v2,v3),...
 *
 * Progress is reported in three phases (vertices / faces / geometry) with a
 * percent value in the 0–95 range (95 = work done, 100 emitted by caller).
 * The worker is forcibly terminated after a 30s timeout.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ObjWorkerProgress = {
  phase: "vertices" | "faces" | "geometry";
  /** 0-95 — caller may bump to 100 when the promise resolves */
  percent: number;
};

export type ObjWorkerResult = {
  vertexCount: number;
  faceCount: number;
  triangleCount: number;
  uvCount: number;
  boundingBox: {
    min: [number, number, number];
    max: [number, number, number];
    size: [number, number, number];
  };
  volumeMM3: number;
  volumeCM3: number;
  surfaceAreaMM2: number;
  surfaceAreaCM2: number;
  /** Triangle-soup positions, 9 floats per triangle. Present only when sendGeometry = true */
  positions?: Float32Array;
  /** Per-vertex UVs, 6 floats per triangle. Present only when sendGeometry = true and `vt` lines exist */
  uvs?: Float32Array;
  /**
   * `usemtl` 声明的材质名,按首次出现顺序。
   *
   * Present only when sendGeometry = true and the OBJ actually declares materials.
   * 材质分组是「每个材质挂自己的贴图」的前提 —— 丢掉它就只能整块模型挂一张图。
   */
  materialNames?: string[];
  /** 每个三角形一个材质下标(指向 materialNames)。与 positions 的三角形顺序一一对应 */
  materialIndex?: Uint16Array;
  /**
   * OBJ 里 `mtllib` 声明的材质表文件名。
   *
   * 压缩包里可能有好几个 `.mtl`,真正配套的那个由 `mtllib` 指明 ——
   * 拿「第一个 .mtl」就是贴图错乱的常见来源。
   */
  mtllibNames?: string[];
  /** Per-triangle UV indices, to retain UVs when separate faces use different texture coordinates. */
  uvIndices?: Uint32Array;
  /** Texture coordinate values referenced by uvIndices. */
  uvValues?: Float32Array;
};

export type ObjWorkerError = {
  message: string;
};

export type ObjWorkerOptions = {
  /** If true, the worker builds and transfers Float32Array positions + uvs. */
  sendGeometry?: boolean;
  /** Progress callback (0-95). */
  onProgress?: (progress: ObjWorkerProgress) => void;
  /** Override the default 30s timeout (ms). */
  timeoutMs?: number;
};

// ---------------------------------------------------------------------------
// Worker script (inline string, served via Blob URL)
// ---------------------------------------------------------------------------

/**
 * Worker 源码(纯字符串,导出供单测在 Node 里直接跑)。
 */
export const WORKER_SOURCE = `
"use strict";
self.onmessage = function (e) {
  try {
    var data = e.data || {};
    var objText = data.objText || "";
    var sendGeometry = !!data.sendGeometry;
    if (!objText) {
      self.postMessage({ type: "error", message: "空 OBJ 文本(收到 0 个字符)" });
      return;
    }

    // 2026-12-09 重写：**单遍字节级扫描 + 可增长 TypedArray**。
    //
    // 旧实现 objText.split(行) + 每个面 {v:[],t:[]} 对象 —— 200MB 的 OBJ
    // (几百万行/面)会在 Chrome 里直接 OOM(标签页崩溃 "Out of Memory")。
    // 现在:不建行数组、不建面对象,顶点/贴图/三角形都是紧凑 TypedArray。

    var N = objText.length;
    var CH_LF = 10;
    var CH_CR = 13;
    var CH_SPACE = 32;
    var CH_TAB = 9;
    var CH_HASH = 35;
    var CH_SLASH = 47;
    var CH_MINUS = 45;
    var CH_PLUS = 43;
    var CH_DOT = 46;
    var CH_0 = 48;
    var CH_9 = 57;

    function growF32(arr, need) {
      if (need <= arr.length) return arr;
      var cap = arr.length || 65536;
      while (cap < need) cap = (cap * 1.6) | 0;
      var next = new Float32Array(cap);
      next.set(arr);
      return next;
    }
    function growU32(arr, need) {
      if (need <= arr.length) return arr;
      var cap = arr.length || 65536;
      while (cap < need) cap = (cap * 1.6) | 0;
      var next = new Uint32Array(cap);
      next.set(arr);
      return next;
    }
    function growI32(arr, need) {
      if (need <= arr.length) return arr;
      var cap = arr.length || 65536;
      while (cap < need) cap = (cap * 1.6) | 0;
      var next = new Int32Array(cap);
      next.set(arr);
      return next;
    }
    function growU16(arr, need) {
      if (need <= arr.length) return arr;
      var cap = arr.length || 65536;
      while (cap < need) cap = (cap * 1.6) | 0;
      var next = new Uint16Array(cap);
      next.set(arr);
      return next;
    }

    /**
     * 解析一个浮点数（不含科学计数法的主路径）。
     * 遇到 e/E/n/N/i/I（指数 / NaN / Inf）就退回原生 parseFloat(slice)。
     */
    function parseFloatAt(s, start, end) {
      var i = start;
      var neg = false;
      var ch = s.charCodeAt(i);
      if (ch === CH_MINUS) {
        neg = true;
        i++;
      } else if (ch === CH_PLUS) {
        i++;
      }
      var val = 0;
      var frac = 0;
      var div = 1;
      var seenDot = false;
      for (; i < end; i++) {
        ch = s.charCodeAt(i);
        if (ch >= CH_0 && ch <= CH_9) {
          if (seenDot) {
            frac = frac * 10 + (ch - CH_0);
            div *= 10;
          } else {
            val = val * 10 + (ch - CH_0);
          }
        } else if (ch === CH_DOT) {
          seenDot = true;
        } else if (ch === 101 || ch === 69) {
          return parseFloat(s.slice(start, end));
        } else if (ch === 110 || ch === 78 || ch === 105 || ch === 73) {
          return parseFloat(s.slice(start, end));
        } else {
          break;
        }
      }
      var out = val + frac / div;
      return neg ? -out : out;
    }

    /** 解析一个整数（面 / 贴图下标） */
    function parseIntAt(s, start, end) {
      var i = start;
      var neg = false;
      var ch = s.charCodeAt(i);
      if (ch === CH_MINUS) {
        neg = true;
        i++;
      } else if (ch === CH_PLUS) {
        i++;
      }
      var val = 0;
      for (; i < end; i++) {
        ch = s.charCodeAt(i);
        if (ch >= CH_0 && ch <= CH_9) val = val * 10 + (ch - CH_0);
        else break;
      }
      return neg ? -val : val;
    }

    // ---- 紧凑存储 --------------------------------------------------------
    var verts = new Float32Array(3 * 262144); // x,y,z 连续存放
    var vLen = 0;
    var texs = null; // u,v 连续存放（有 vt 才分配）
    var tLen = 0;
    var tris = new Uint32Array(3 * 131072); // 每个三角形 3 个顶点下标
    var triCount = 0;
    var triUv = null; // 每个三角形 3 个 vt 下标（-1 = 该角没有）
    var triMat = null; // 每个三角形 1 个材质下标

    var materialNames = [];
    var materialLookup = {};
    var currentMaterial = -1;
    var mtllibNames = [];

    var faceCount = 0;
    var vSeen = 0;
    var vtSeen = 0;

    var minX = Infinity, minY = Infinity, minZ = Infinity;
    var maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

    var pos = 0;
    var lineCount = 0;

    while (pos < N) {
      // 找行尾（不用 split —— 200MB 分成几百万个字符串就是 OOM 的源头）
      var nl = pos;
      while (nl < N) {
        if (objText.charCodeAt(nl) === CH_LF) break;
        nl++;
      }
      var end = nl;
      if (end > pos && objText.charCodeAt(end - 1) === CH_CR) end--;

      var i = pos;
      while (i < end) {
        var c = objText.charCodeAt(i);
        if (c === CH_SPACE || c === CH_TAB) i++;
        else break;
      }

      if (i < end && objText.charCodeAt(i) !== CH_HASH) {
        var c0 = objText.charCodeAt(i);
        var ci = i;
        while (ci < end) {
          var cc = objText.charCodeAt(ci);
          if (cc === CH_SPACE || cc === CH_TAB) break;
          ci++;
        }
        var cmdLen = ci - i;

        if (c0 === 118 /* v */) {
          if (cmdLen === 1) {
            // v x y z
            var p = ci;
            var nvals = 0;
            var vx = 0, vy = 0, vz = 0;
            while (nvals < 3) {
              while (p < end) {
                var cs = objText.charCodeAt(p);
                if (cs === CH_SPACE || cs === CH_TAB) p++;
                else break;
              }
              if (p >= end) break;
              var st = p;
              while (p < end) {
                var ce = objText.charCodeAt(p);
                if (ce === CH_SPACE || ce === CH_TAB) break;
                p++;
              }
              var fv = parseFloatAt(objText, st, p);
              if (nvals === 0) vx = fv;
              else if (nvals === 1) vy = fv;
              else vz = fv;
              nvals++;
            }
            vSeen++;
            verts = growF32(verts, vLen + 3);
            verts[vLen++] = vx;
            verts[vLen++] = vy;
            verts[vLen++] = vz;
            if (vx < minX) minX = vx;
            if (vx > maxX) maxX = vx;
            if (vy < minY) minY = vy;
            if (vy > maxY) maxY = vy;
            if (vz < minZ) minZ = vz;
            if (vz > maxZ) maxZ = vz;
          } else if (cmdLen === 2 && objText.charCodeAt(i + 1) === 116 /* t */) {
            // vt u v [w]
            var p2 = ci;
            var uu = 0, vv = 0, got = 0;
            while (got < 2) {
              while (p2 < end) {
                var cs2 = objText.charCodeAt(p2);
                if (cs2 === CH_SPACE || cs2 === CH_TAB) p2++;
                else break;
              }
              if (p2 >= end) break;
              var st2 = p2;
              while (p2 < end) {
                var ce2 = objText.charCodeAt(p2);
                if (ce2 === CH_SPACE || ce2 === CH_TAB) break;
                p2++;
              }
              var fv2 = parseFloatAt(objText, st2, p2);
              if (got === 0) uu = fv2;
              else vv = fv2;
              got++;
            }
            if (!texs) texs = new Float32Array(2 * 65536);
            texs = growF32(texs, tLen + 2);
            texs[tLen++] = uu;
            texs[tLen++] = vv;
            vtSeen++;
          }
          // vn 忽略
        } else if (c0 === 102 /* f */ && cmdLen === 1) {
          // f v/vt/vn v/vt/vn ...
          var pf = ci;
          var firstV = -1, firstT = -1;
          var prevV = -1, prevT = -1;
          var corner = 0;
          while (true) {
            while (pf < end) {
              var cf = objText.charCodeAt(pf);
              if (cf === CH_SPACE || cf === CH_TAB) pf++;
              else break;
            }
            if (pf >= end) break;
            var tStart = pf;
            while (pf < end) {
              var cf2 = objText.charCodeAt(pf);
              if (cf2 === CH_SPACE || cf2 === CH_TAB) break;
              pf++;
            }
            var tEnd = pf;

            // 第一个 '/' 之前的顶点下标
            var slash1 = -1;
            for (var q = tStart; q < tEnd; q++) {
              if (objText.charCodeAt(q) === CH_SLASH) {
                slash1 = q;
                break;
              }
            }
            var vEnd = slash1 < 0 ? tEnd : slash1;
            var rawV = parseIntAt(objText, tStart, vEnd);
            var vi;
            if (rawV > 0) vi = rawV - 1;
            else if (rawV < 0) vi = vSeen + rawV;
            else {
              // 非法顶点下标 → 整个角丢掉
              corner++;
              prevV = -1;
              prevT = -1;
              continue;
            }

            // 贴图下标（"v/vt" 或 "v/vt/vn"；"v//vn" 没有 vt）
            var ti = -1;
            if (slash1 >= 0) {
              var ts = slash1 + 1;
              var slash2 = -1;
              for (var q2 = ts; q2 < tEnd; q2++) {
                if (objText.charCodeAt(q2) === CH_SLASH) {
                  slash2 = q2;
                  break;
                }
              }
              var te = slash2 < 0 ? tEnd : slash2;
              if (te > ts) {
                var rawT = parseIntAt(objText, ts, te);
                if (rawT > 0) ti = rawT - 1;
                else if (rawT < 0) ti = vtSeen + rawT;
              }
            }

            if (corner === 0) {
              firstV = vi;
              firstT = ti;
            } else if (corner >= 2) {
              // 扇形三角化：(first, prev, cur)
              tris = growU32(tris, (triCount + 1) * 3);
              tris[triCount * 3] = firstV;
              tris[triCount * 3 + 1] = prevV;
              tris[triCount * 3 + 2] = vi;

              if (triUv) {
                triUv = growI32(triUv, (triCount + 1) * 3);
                triUv[triCount * 3] = firstT;
                triUv[triCount * 3 + 1] = prevT;
                triUv[triCount * 3 + 2] = ti;
              } else if (firstT >= 0 || prevT >= 0 || ti >= 0) {
                // 迟到的 UV：给已有三角形补 -1（0 是合法下标，不能靠零初始化）
                triUv = new Int32Array(Math.max((triCount + 1) * 3, 3 * 65536));
                for (var k = 0; k < triCount * 3; k++) triUv[k] = -1;
                triUv[triCount * 3] = firstT;
                triUv[triCount * 3 + 1] = prevT;
                triUv[triCount * 3 + 2] = ti;
              }

              if (triMat) {
                triMat = growU16(triMat, triCount + 1);
                triMat[triCount] = currentMaterial >= 0 ? currentMaterial : 0;
              }

              triCount++;
            }

            prevV = vi;
            prevT = ti;
            corner++;
          }
          if (corner >= 3) faceCount++;
        } else if (c0 === 117 /* u */ && cmdLen === 6) {
          // usemtl 名称
          var mname = objText.slice(ci, end).trim();
          if (mname) {
            if (materialLookup[mname] === undefined) {
              materialLookup[mname] = materialNames.length;
              materialNames.push(mname);
            }
            currentMaterial = materialLookup[mname];
            if (!triMat) {
              triMat = new Uint16Array(Math.max(triCount + 1, 65536));
              // 已有三角形默认 0（第一个材质）—— 零初始化正好
            }
          }
        } else if (c0 === 109 /* m */ && cmdLen === 6) {
          // mtllib 一行可以写多个文件名
          var pm = ci;
          while (pm < end) {
            while (pm < end) {
              var cm = objText.charCodeAt(pm);
              if (cm === CH_SPACE || cm === CH_TAB) pm++;
              else break;
            }
            if (pm >= end) break;
            var ms = pm;
            while (pm < end) {
              var cm2 = objText.charCodeAt(pm);
              if (cm2 === CH_SPACE || cm2 === CH_TAB) break;
              pm++;
            }
            mtllibNames.push(objText.slice(ms, pm));
          }
        }
      }

      pos = nl + 1;
      lineCount++;
      if ((lineCount & 32767) === 0) {
        self.postMessage({
          type: "progress",
          phase: "vertices",
          percent: Math.min(60, ((pos / N) * 60) | 0)
        });
      }
    }

    var vertexCount = (vLen / 3) | 0;
    var uvCount = (tLen / 2) | 0;

    if (!isFinite(minX)) {
      minX = minY = minZ = 0;
      maxX = maxY = maxZ = 0;
    }

    // ---- 第二遍：体积 / 表面积 / 几何（60-95%）-------------------------
    var positions = null;
    var uvArray = null;
    var materialIndex = null;
    var uvIndices = null;
    if (sendGeometry) {
      if (triUv) {
        uvIndices = new Uint32Array(triCount * 3);
        for (var q = 0; q < triCount * 3; q++) uvIndices[q] = triUv[q] < 0 ? 0xffffffff : triUv[q];
      }
      positions = new Float32Array(triCount * 9);
      if (triUv && uvCount > 0) uvArray = new Float32Array(triCount * 6);
      if (triMat) materialIndex = new Uint16Array(triCount);
    }

    var signedVolume = 0;
    var surfaceArea = 0;
    var po = 0;
    var uo = 0;
    var vertexTotal = vertexCount;

    for (var t = 0; t < triCount; t++) {
      var i0 = tris[t * 3] * 3;
      var i1 = tris[t * 3 + 1] * 3;
      var i2 = tris[t * 3 + 2] * 3;

      // 下标越界 / 负数（负下标解析到负数的情况）→ 跳过这个三角形
      if (
        i0 < 0 || i1 < 0 || i2 < 0 ||
        i0 >= vLen || i1 >= vLen || i2 >= vLen
      ) {
        continue;
      }

      var v0x = verts[i0], v0y = verts[i0 + 1], v0z = verts[i0 + 2];
      var v1x = verts[i1], v1y = verts[i1 + 1], v1z = verts[i1 + 2];
      var v2x = verts[i2], v2y = verts[i2 + 1], v2z = verts[i2 + 2];

      // 有符号四面体体积 (v0 . (v1 x v2)) / 6
      var cx = v1y * v2z - v1z * v2y;
      var cy = v1z * v2x - v1x * v2z;
      var cz = v1x * v2y - v1y * v2x;
      signedVolume += (v0x * cx + v0y * cy + v0z * cz) / 6;

      // 三角形面积
      var e1x = v1x - v0x, e1y = v1y - v0y, e1z = v1z - v0z;
      var e2x = v2x - v0x, e2y = v2y - v0y, e2z = v2z - v0z;
      var ax = e1y * e2z - e1z * e2y;
      var ay = e1z * e2x - e1x * e2z;
      var az = e1x * e2y - e1y * e2x;
      surfaceArea += Math.sqrt(ax * ax + ay * ay + az * az) / 2;

      if (positions) {
        positions[po++] = v0x;
        positions[po++] = v0y;
        positions[po++] = v0z;
        positions[po++] = v1x;
        positions[po++] = v1y;
        positions[po++] = v1z;
        positions[po++] = v2x;
        positions[po++] = v2y;
        positions[po++] = v2z;
      }

      if (uvArray) {
        // Keep sparse/changed UV indices; exporter must not bake compacted values into shared vt.
        var u0 = triUv[t * 3], u1 = triUv[t * 3 + 1], u2 = triUv[t * 3 + 2];
        uvArray[uo++] = u0 >= 0 && u0 < uvCount ? texs[u0 * 2] : 0;
        uvArray[uo++] = u0 >= 0 && u0 < uvCount ? texs[u0 * 2 + 1] : 0;
        uvArray[uo++] = u1 >= 0 && u1 < uvCount ? texs[u1 * 2] : 0;
        uvArray[uo++] = u1 >= 0 && u1 < uvCount ? texs[u1 * 2 + 1] : 0;
        uvArray[uo++] = u2 >= 0 && u2 < uvCount ? texs[u2 * 2] : 0;
        uvArray[uo++] = u2 >= 0 && u2 < uvCount ? texs[u2 * 2 + 1] : 0;
      }

      if (materialIndex) {
        materialIndex[t] = triMat[t];
      }

      if ((t & 16383) === 0) {
        self.postMessage({
          type: "progress",
          phase: "geometry",
          percent: 60 + Math.min(35, ((t / triCount) * 35) | 0)
        });
      }
    }

    var volumeMM3 = Math.abs(signedVolume);
    var result = {
      vertexCount: vertexTotal,
      faceCount: faceCount,
      triangleCount: triCount,
      uvCount: uvCount,
      boundingBox: {
        min: [minX, minY, minZ],
        max: [maxX, maxY, maxZ],
        size: [Math.abs(maxX - minX), Math.abs(maxY - minY), Math.abs(maxZ - minZ)]
      },
      volumeMM3: volumeMM3,
      volumeCM3: volumeMM3 / 1000,
      surfaceAreaMM2: surfaceArea,
      surfaceAreaCM2: surfaceArea / 100,
      mtllibNames: mtllibNames
    };

    if (sendGeometry && positions) {
      result.positions = positions;
      if (uvArray) result.uvs = uvArray;
      if (materialIndex) {
        result.materialNames = materialNames;
        result.materialIndex = materialIndex;
      }
      if (triUv && texs) result.uvValues = texs.slice(0, tLen);
      if (uvIndices) result.uvIndices = uvIndices;
    }

    var transfer = [];
    if (result.positions) transfer.push(result.positions.buffer);
    if (result.uvs) transfer.push(result.uvs.buffer);
    if (result.materialIndex) transfer.push(result.materialIndex.buffer);
    if (result.uvValues) transfer.push(result.uvValues.buffer);
    if (result.uvIndices) transfer.push(result.uvIndices.buffer);

    self.postMessage({ type: "result", result: result }, transfer);
  } catch (err) {
    self.postMessage({
      type: "error",
      message: err && err.message ? err.message : String(err)
    });
  }
};
`;

// Cache the Blob URL across calls (re-created lazily if revoked)
let cachedBlobUrl: string | null = null;

function getWorkerUrl(): string {
  if (cachedBlobUrl) return cachedBlobUrl;
  const blob = new Blob([WORKER_SOURCE], { type: "application/javascript" });
  cachedBlobUrl = URL.createObjectURL(blob);
  return cachedBlobUrl;
}

// ---------------------------------------------------------------------------
// Public function
// ---------------------------------------------------------------------------

/**
 * 主线程兜底 —— Worker 挂了就地解析,别让工作室传不了模型
 *
 * worker 源码是一段**自包含**的脚本(只用 `self.onmessage` /
 * `self.postMessage`,没有任何 worker 专属 API),所以可以在主线程里用
 * `new Function` 原样跑一遍 —— 跟 Node 单测里那套 harness 一个路子
 * (`src/test/pricing/pure/obj-worker-materials.test.ts`)。
 *
 * ## 代价
 *
 * 大模型会**卡主线程**好几秒(Worker 那条路不卡)。所以只在 Worker 真的
 * 出错时才走它 —— 宁可卡一下,也不能让工作室的模型传不进来。
 *
 * ## 什么时候会走到这里
 *
 * - Worker 起不来(浏览器 / CSP / 扩展把它挡了)
 * - Worker 报解析错误
 *
 * CSP 禁了 `unsafe-eval` 的话 `new Function` 会抛 —— 捕获住,返回 `null`,
 * 让调用方报**原来那条**错误(别把真原因换成「兜底也失败了」)。
 */
export function parseObjOnMainThread(
  objText: string,
  sendGeometry = false
): ObjWorkerResult | null {
  if (!objText) return null;
  let result: ObjWorkerResult | null = null;
  try {
    const scope = {
      onmessage: null as null | ((e: { data: unknown }) => void),
      postMessage: (msg: {
        type: string;
        result?: ObjWorkerResult;
        message?: string;
      }) => {
        if (msg.type === "result" && msg.result) result = msg.result;
      },
    };
    // worker 源码是一段自包含脚本,这里直接当函数体执行
    const factory = new Function("self", `${WORKER_SOURCE}\nreturn self;`);
    const instance = factory(scope) as typeof scope;
    instance.onmessage?.({ data: { objText, sendGeometry } });
  } catch (err) {
    // CSP 禁了 unsafe-eval / 别的运行时问题 —— 返回 null,让调用方报原错误
    console.error("主线程兜底解析失败:", err);
    return null;
  }
  return result;
}

/**
 * Parse an OBJ file in a Web Worker.
 *
 * @param objText Raw OBJ text (UTF-8).
 * @param options { sendGeometry, onProgress, timeoutMs }
 * @returns Promise<ObjWorkerResult>
 */
export async function parseObjInWorker(
  objText: string,
  options: ObjWorkerOptions = {}
): Promise<ObjWorkerResult> {
  try {
    return await parseInWorker(objText, options);
  } catch (err) {
    /**
     * **超时不做兜底** —— 那说明模型大到 Worker 跑 30 秒都跑不完,
     * 主线程跑只会更久(而且会把整个页面冻住)。这种模型本来也不该走
     * 浏览器这条路。
     */
    if (err instanceof Error && err.message.includes("解析超时")) throw err;
    // Worker 挂了就主线程兜底 —— 宁可卡一下,也不能传不了模型
    const fallback = parseObjOnMainThread(
      objText,
      options.sendGeometry ?? false
    );
    if (fallback) return fallback;
    throw err;
  }
}

/** 真正跑 Worker 的那条路(出错抛给上面那层做兜底判断) */
function parseInWorker(
  objText: string,
  options: ObjWorkerOptions = {}
): Promise<ObjWorkerResult> {
  const { sendGeometry = false, onProgress, timeoutMs = 30_000 } = options;

  return new Promise<ObjWorkerResult>((resolve, reject) => {
    let worker: Worker | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (worker) {
        worker.onmessage = null;
        worker.onerror = null;
        worker.terminate();
        worker = null;
      }
    };

    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error("OBJ 解析超时（30s）"));
    }, timeoutMs);

    try {
      worker = new Worker(getWorkerUrl());
    } catch (err) {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          `创建 Worker 失败：${err instanceof Error ? err.message : String(err)}`
        )
      );
      return;
    }

    worker.onmessage = (ev: MessageEvent) => {
      const data = ev.data as
        | {
            type: "progress";
            phase: ObjWorkerProgress["phase"];
            percent: number;
          }
        | { type: "result"; result: ObjWorkerResult }
        | { type: "error"; message: string };

      if (data.type === "progress") {
        if (onProgress) {
          try {
            onProgress({ phase: data.phase, percent: data.percent });
          } catch {
            /* ignore caller errors */
          }
        }
        return;
      }

      if (data.type === "result") {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(data.result);
        return;
      }

      if (data.type === "error") {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(data.message || "Worker 解析错误"));
        return;
      }
    };

    worker.onerror = (err: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(err.message || "Worker 解析错误"));
    };

    worker.postMessage({ objText, sendGeometry });
  });
}

// Revoke the cached Blob URL on page unload (best-effort).
if (typeof window !== "undefined") {
  window.addEventListener("beforeunload", () => {
    if (cachedBlobUrl) {
      URL.revokeObjectURL(cachedBlobUrl);
      cachedBlobUrl = null;
    }
  });
}
