import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";

/**
 * `.obj` + `.mtl` + 贴图 **散着多选** 的那条路 —— 走真实的 `extractModelFiles()`。
 *
 * ## 为什么要单独测这一条
 *
 * 带贴图的 OBJ 在工作室手上常常就是三件散着的:`model.obj` + `model.mtl`
 * + `texture.png`。以前上传卡只取**第一个**文件,`extractDirectObj()` 那条路
 * 又明说「no textures / MTL」—— ⇒ 想带贴图只能先自己打个 zip。
 *
 * 现在多选 / 一起拖进来就能装配(跟压缩包那条**同一套**收尾:
 * `assembleObjModel()`)。这里用真的 `File` 走一遍,把三件事钉死:
 *
 *   1. 散着选的 MTL 真的被认出来(`mtlText` 有内容,不是 undefined)
 *   2. 散着选的贴图真的挂到**对应材质**上(两个材质两张图,不串味)
 *   3. 只选一个文件 / 少选东西 / 选错东西时,行为跟以前一致或者**说清楚**
 *
 * Worker 在 Node 里没有 —— 用 `WORKER_SOURCE` 在进程内跑一遍,逻辑完全一致。
 */

import { WORKER_SOURCE } from "@/features/pricing/lib/obj-worker-client";
import {
  extractModelFiles,
  type ModelFile,
} from "@/features/pricing/lib/zip-extractor";

/** 在进程内跑 worker 源码的假 Worker */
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

function png(marker: string): Blob {
  return new Blob([marker], { type: "image/png" });
}

/** 两个材质的 OBJ:一半面 Wood、一半面 Metal,UV 齐全 */
const MULTI_MATERIAL_OBJ = [
  "mtllib model.mtl",
  "v 0 0 0",
  "v 1 0 0",
  "v 0 1 0",
  "vt 0 0",
  "vt 1 0",
  "vt 0 1",
  "usemtl Wood",
  "f 1/1 2/2 3/3",
  "usemtl Metal",
  "f 1/1 2/2 3/3",
].join("\n");

const MULTI_MATERIAL_MTL = [
  "newmtl Wood",
  "Kd 0.8 0.6 0.4",
  "map_Kd wood.png",
  "newmtl Metal",
  "Kd 0.9 0.9 0.9",
  "map_Kd metal.png",
].join("\n");

/** 单个三角形、不带材质的 OBJ */
const PLAIN_OBJ = ["v 0 0 0", "v 1 0 0", "v 0 1 0", "f 1 2 3"].join("\n");

/** 一个普通文本文件 → File */
function textFile(name: string, text: string): File {
  return new File([text], name);
}

/** 取某个材质的 base color 贴图 URL */
function mapUrl(model: ModelFile, material: string): string | undefined {
  return model.textureUrls?.[material]?.map;
}

describe("extractModelFiles:OBJ + MTL + 贴图散着多选", () => {
  it("散着选的 MTL 与贴图真的装配进模型(两个材质不串味)", async () => {
    const result = await extractModelFiles([
      textFile("model.obj", MULTI_MATERIAL_OBJ),
      textFile("model.mtl", MULTI_MATERIAL_MTL),
      new File([png("wood")], "wood.png", { type: "image/png" }),
      new File([png("metal")], "metal.png", { type: "image/png" }),
    ]);

    expect(result.error).toBeUndefined();
    const model = result.model;
    expect(model).not.toBeNull();

    // ① MTL 真的读了(不然 `mtlText` 是 undefined,后面贴图全丢)
    expect(model!.mtlText).toContain("newmtl Wood");
    expect(model!.mtlFileName).toBe("model.mtl");

    // ② 两个材质各挂自己那张图
    const wood = mapUrl(model!, "Wood");
    const metal = mapUrl(model!, "Metal");
    expect(wood).toBeTruthy();
    expect(metal).toBeTruthy();
    expect(wood).not.toBe(metal);

    // ③ 贴图文件也在(`textureBlobs` 是下单打包 / 本地 Blender 那条路要的)
    expect(model!.textureFileNames.sort()).toEqual(["metal.png", "wood.png"]);
    expect(model!.textureBlobs?.length).toBe(2);
  });

  it("少选了 MTL —— 模型照样能载入,只是没有材质", async () => {
    const result = await extractModelFiles([
      textFile("model.obj", PLAIN_OBJ),
      textFile("unrelated.mtl", MULTI_MATERIAL_MTL),
    ]);
    expect(result.error).toBeUndefined();
    const model = result.model!;
    // OBJ 写了 `mtllib model.mtl`,而候选里只有 `unrelated.mtl` ——
    // `pickMtlFileName` 找不到指定的那个就退回第一个候选(不让材质白丢)
    expect(model.mtlFileName).toBe("unrelated.mtl");
  });

  it("只给了 OBJ 一个文件 —— 走老路,行为不变", async () => {
    const result = await extractModelFiles([textFile("plain.obj", PLAIN_OBJ)]);
    expect(result.error).toBeUndefined();
    const model = result.model!;
    expect(model.name).toBe("plain");
    expect(model.objFileName).toBe("plain.obj");
    expect(model.mtlText).toBeUndefined();
  });

  it("选中的文件里没有 .obj —— 说清楚缺的是 OBJ", async () => {
    const result = await extractModelFiles([
      textFile("model.mtl", MULTI_MATERIAL_MTL),
      new File([png("wood")], "wood.png", { type: "image/png" }),
    ]);
    expect(result.model).toBeNull();
    expect(result.error).toContain(".obj");
  });

  it("空数组 —— 不炸,给一句话", async () => {
    const result = await extractModelFiles([]);
    expect(result.model).toBeNull();
    expect(result.error).toBeTruthy();
  });

  it("只选了一个压缩包(顺带一张无关文件)—— 还是走压缩包那条路", async () => {
    const zip = new JSZip();
    zip.file("model.obj", PLAIN_OBJ);
    zip.file("readme.txt", "hello");
    const blob = await zip.generateAsync({ type: "blob" });

    const result = await extractModelFiles([
      new File([blob], "model.zip", { type: "application/zip" }),
      textFile("readme.txt", "hello"),
    ]);
    expect(result.error).toBeUndefined();
    expect(result.model?.name).toBe("model");
  });

  it("两个 OBJ 一起选 —— 合并成一个模型", async () => {
    const second = PLAIN_OBJ.replace("v 0 0 0", "v 5 0 0");
    const result = await extractModelFiles([
      textFile("a.obj", PLAIN_OBJ),
      textFile("b.obj", second),
    ]);
    expect(result.error).toBeUndefined();
    const model = result.model!;
    expect(model.name).toContain("组合模型");
    expect(model.objFileName).toContain("2 个 OBJ");
    // 两个三角形的顶点都在(合并没丢东西)
    expect(model.parseResult.positions?.length).toBe(18);
  });
});

describe("上传入口接线", () => {
  const root = process.cwd();
  const read = (p: string) => readFileSync(join(root, p), "utf8");

  it("工作台与磁吸孔都用 extractModelFiles(多文件),不是只看第一个", () => {
    const calc = read("src/features/pricing/components/pricing-calculator.tsx");
    expect(calc).toContain("extractModelFiles(");
    expect(calc).not.toContain("extractModelZip(");
    expect(calc).toContain("const loadFiles = useCallback(");
    // 多文件回退到「N 个文件」,不是把非 OBJ 的名字当模型名
    expect(calc).toContain("个文件");

    const magnet = read(
      "src/features/magnet/components/magnet-cutter-tool.tsx"
    );
    expect(magnet).toContain("extractModelFiles(");
    // 本地 Blender 解回来的 zip **还是**单文件那条(别改成多文件)
    expect(magnet).toContain("extractModelZip(");
  });

  it("两处文件选择器都 multiple 且收 MTL / 贴图后缀", () => {
    for (const p of [
      "src/features/pricing/components/pricing-calculator.tsx",
      "src/features/magnet/components/magnet-cutter-tool.tsx",
    ]) {
      const src = read(p);
      expect(src).toContain(".mtl");
      expect(src).toContain(".png");
      expect(src).toMatch(
        /(?:accept=|MODEL_UPLOAD_ACCEPT = )"[^"]*\.mtl[^"]*"/
      );
      expect(src).toContain("multiple");
      // `.7z` 没有解压分支 —— 摆在 accept 里是骗人
      expect(src).not.toContain(".7z");
    }
  });

  it("批量模式不收 `.7z`(没有解压分支)", () => {
    const src = read("src/features/pricing/components/batch-mode-section.tsx");
    expect(src).not.toContain(".7z");
    expect(src).toContain(".cbr");
  });
});
