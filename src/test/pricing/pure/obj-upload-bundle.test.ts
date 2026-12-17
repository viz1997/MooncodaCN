import JSZip from "jszip";
import { beforeAll, describe, expect, it } from "vitest";
import { parseModelPackage } from "@/lib/model-package";
import { buildModelZipBlob, prepareModelPackage } from "@/features/pricing/lib/obj-exporter";
import { parseMtl } from "@/features/pricing/lib/obj-materials";
import { WORKER_SOURCE } from "@/features/pricing/lib/obj-worker-client";
import { extractModelFiles, extractZip } from "@/features/pricing/lib/zip-extractor";
import { isAllowedPrintAssetContentType, isAllowedPrintModelExtension, PRINT_MODEL_ALLOWED_EXTENSIONS } from "@/features/print-quote/lib/upload-limits";
import { createPrintModelAssets, type PrintAsset } from "@/features/print-quote/lib/upload-materials";

class InProcessWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  terminate() {}
  postMessage(data: unknown) {
    const scope = {
      onmessage: null as null | ((event: { data: unknown }) => void),
      postMessage: (msg: { type: string }) => {
        if (msg.type === "result" || msg.type === "error") this.onmessage?.({ data: msg });
      },
    };
    new Function("self", `${WORKER_SOURCE}\nreturn self;`)(scope).onmessage?.({ data });
  }
}
beforeAll(() => { (globalThis as { Worker?: unknown }).Worker = InProcessWorker; });
const MESH = "v 0 0 0\nv 1 0 0\nv 0 1 0\nvt 0 0\nvt 1 0\nvt 0 1\n";
const OBJ = `mtllib model.mtl\nusemtl Face\n${MESH}f 1/1 2/2 3/3\n`;
const MTL = "newmtl Face\nKd 0.8 0.3 0.2\nmap_Kd assets/木纹.png\n";
const PNG = new Uint8Array([137, 80, 78, 71, 0x79, 0x87, 0xff, 0xd8, 0]);
const text = (name: string, content: string) => new File([content], name);

describe("散选 OBJ 资源：关联与编码", () => {
  it("有 MTL 和贴图时不会把贴图对象当 URI 拼接到资源地址", async () => {
    const files = [text("model.obj", OBJ), text("model.mtl", MTL), new File([PNG], "assets/木纹.png", { type: "image/png" })];
    const result = await extractModelFiles(files);
    expect(result.error).toBeUndefined();
    expect(result.model?.mtlText).toContain("Kd 0.8 0.3 0.2");
    expect(result.model?.textureUrls?.Face?.map).toBeTruthy();
    expect(result.model?.textureBlobs).toHaveLength(1);
    expect(new Uint8Array(await result.model!.textureBlobs![0]!.blob.arrayBuffer())).toEqual(PNG);
  });

  it("UTF-16 MTL 仍挂到正确的材质；无 mtllib 的 OBJ 也支持独立 MTL", async () => {
    const source = "newmtl Face\nKd 0.8 0.3 0.2\nmap_Kd assets/wood.png\n";
    const mtlBytes = new Uint8Array(source.length * 2 + 2);
    mtlBytes[0] = 0xff;
    mtlBytes[1] = 0xfe;
    for (let i = 0; i < source.length; i++) mtlBytes[i * 2 + 2] = source.charCodeAt(i);
    const files = [text("tri.obj", `${MESH}f 1/1 2/2 3/3\n`), new File([mtlBytes], "model.mtl"), new File([PNG], "wood.png")];
    const result = await extractModelFiles(files);
    expect(result.error).toBeUndefined();
    expect(result.model?.mtlText).toContain("Kd 0.8 0.3 0.2");
    expect(result.model?.textureUrls?.Face?.map).toBeTruthy();
    expect(result.model?.textureBlobs).toHaveLength(1);
  });

  it("多 MTL 各自引用同名贴图不覆盖，序列化再导入仍能找到原始字节", async () => {
    const a = new Blob([PNG]);
    const b = new Blob([new Uint8Array([137, 80, 78, 71, 1, 2, 3])]);
    const mtl = "newmtl Face\nKd 0.8 0.3 0.2\nmap_Kd wood.png\n";
    const files = [
      text("a/a.obj", OBJ),
      text("a/a.mtl", mtl),
      text("b/b.obj", OBJ),
      text("b/b.mtl", mtl),
      new File([a], "a/wood.png"),
      new File([b], "b/wood.png"),
    ];
    const first = await extractModelFiles(files);
    expect(first.error).toBeUndefined();
    expect(first.model?.textureBlobs).toHaveLength(2);
    expect(parseMtl(first.model!.mtlText!).map((m) => m.name)).toEqual(["Face", "Face_1"]);
    const refs = parseMtl(first.model!.mtlText!).map((m) => m.mapKd);
    expect(new Set(refs).size).toBe(2);
    const packageBlob = await buildModelZipBlob(first.model!.objText, first.model!.mtlText, first.model!.textureBlobs, first.model!.objFileName, first.model!.mtlFileName ?? "model.mtl");
    const zip = await JSZip.loadAsync(packageBlob);
    expect(Object.values(zip.files).filter((file) => file.name.endsWith(".png"))).toHaveLength(2);
    const again = await extractZip(new File([packageBlob], "bundle.zip"));
    expect(again.error).toBeUndefined();
    expect(again.model?.textureBlobs).toHaveLength(2);
    expect(Object.values(again.model!.textureUrls ?? {}).filter((entry) => entry.map).length).toBeGreaterThan(0);
  });

  it("贴图未随散文件上传时，不能悄悄复用不相关材质的图片", async () => {
    const unrelated = await extractModelFiles([text("model.obj", OBJ), text("model.mtl", MTL), new File([PNG], "other.png")]);
    expect(unrelated.error).toBeUndefined();
    expect(unrelated.model?.textureUrls?.Face?.map).toBeUndefined();
    expect(unrelated.model?.textureBlobs).toHaveLength(0);
    expect(unrelated.model?.textureDiagnostics?.find((d) => d.material === "Face")?.status).toBe("file-missing");
  });

  it("非法或不完整分片的上传结果明确失败", async () => {
    const transport = await createPrintModelAssets([{ name: "model.obj", blob: new Blob([OBJ]) }], "model.odm", {
      uploadBlob: async (blob, name) => ({ url: "https://cdn.example/a", objectKey: "x", fileName: name, size: blob.size - 1, storage: "r2" }),
    });
    await expect(transport.publish()).rejects.toThrow(/大小/);
  });

  it("按扩展名拒绝错误版本的类型，不误放行其他图像", () => {
    expect(isAllowedPrintAssetContentType("png", "image/gif")).toBe(false);
    expect(isAllowedPrintAssetContentType("mtl", "application/octet-stream")).toBe(false);
    expect(isAllowedPrintAssetContentType("png", "image/png")).toBe(true);
    expect(isAllowedPrintAssetContentType("zip")).toBe(true);
  });
});

describe("压缩包提交：deferObjText 不再清空 OBJ 文本（nan.obj 回归）", () => {
  it("ZIP 在 deferObjText 下仍保留完整 OBJ 文本，打包上传不是 0 字节", async () => {
    const zip = new JSZip();
    zip.file("nan.obj", OBJ);
    zip.file("model.mtl", MTL);
    zip.file("assets/木纹.png", PNG);
    const archive = await zip.generateAsync({ type: "blob" });
    const result = await extractZip(new File([archive], "nan.zip"), undefined, { deferObjText: true });
    expect(result.error).toBeUndefined();
    expect(result.model?.objText.trim().length).toBeGreaterThan(0);
    expect(result.model?.objText).toContain("v 0 0 0");

    const pkg = prepareModelPackage(
      result.model!.objText,
      result.model!.mtlText,
      result.model!.textureBlobs,
      result.model!.objFileName,
      result.model!.mtlFileName ?? "model.mtl",
    );
    expect(pkg.entries["nan.obj"]?.size).toBeGreaterThan(0);
    const assets = await createPrintModelAssets(
      Object.entries(pkg.entries).map(([name, blob]) => ({ name, blob })),
      "model.odm",
      {
        uploadBlob: async (blob, name) => ({
          url: `https://cdn.example/${name}`,
          objectKey: `print-orders/u/${name}`,
          size: blob.size,
          fileName: name,
          storage: "r2" as const,
        }),
      },
    );
    await expect(assets.publish()).resolves.toMatchObject({ fileName: "model.odm" });
  });

  it("上传白名单包含 obj，且格式清单没有重复项", () => {
    expect(isAllowedPrintModelExtension("obj")).toBe(true);
    expect(new Set(PRINT_MODEL_ALLOWED_EXTENSIONS).size).toBe(PRINT_MODEL_ALLOWED_EXTENSIONS.length);
  });
});

describe("ODM 清单、原始贴图与断点重试", () => {
  const pkg = () => prepareModelPackage(
    "mtllib actual.mtl\nusemtl Face\n" + MESH + "f 1/1 2/2 3/3\n",
    "newmtl Face\nNs 123.5\nmap_Kd tex/w.png\n",
    [{ name: "tex/w.png", blob: new Blob([PNG]) }],
    "model.obj",
    "legacy.mtl",
  );
  const transport = (failOnce = false) => {
    const saved = new Map<string, Blob>();
    const identity = new Map<string, string>();
    let calls = 0;
    return {
      saved,
      identity,
      calls: () => calls,
      uploadBlob: async (blob: Blob, name: string) => {
        calls += 1;
        if (failOnce && name === "w.png" && calls === 3) throw new Error("network lost");
        if (!identity.has(name)) identity.set(name, `${calls}`);
        saved.set(name, blob);
        return { url: `https://cdn.example/${calls}/${name}`, objectKey: `print-orders/u/${calls}/${name}`, size: blob.size, fileName: name, storage: "r2" as const };
      },
    };
  };
  it("改写 MTL 引用但保留原始 BYTES 和参数，清单全部成员一致", async () => {
    const p = pkg();
    expect(Object.keys(p.entries)).toEqual(["model.obj", "legacy.mtl", "w.png"]);
    expect(await p.entries["model.obj"]!.text()).toContain("mtllib legacy.mtl");
    expect(await p.entries["legacy.mtl"]!.text()).toContain("Ns 123.5\nmap_Kd w.png");
    expect(new Uint8Array(await p.entries["w.png"]!.arrayBuffer())).toEqual(PNG);
    const t = transport();
    const assets = await createPrintModelAssets(Object.entries(p.entries).map(([name, blob]) => ({ name, blob })), "model.odm", t);
    const result = await assets.publish();
    expect(result.fileName).toBe("model.odm");
    const fetched: string[] = [];
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = async (input) => {
      const url = String(input);
      fetched.push(url);
      const blob = t.saved.get(decodeURIComponent(url.split("/").pop()!))!;
      return { ok: true, status: 200, blob: async () => blob } as Response;
    };
    try {
      const reopened = await parseModelPackage(new File([await t.saved.get("model.odm")!.arrayBuffer()], "model.odm"));
      expect(reopened?.mtlText).toContain("map_Kd w.png");
      expect(parseMtl(reopened!.mtlText!).map((m) => m.mapKd)).toEqual(["w.png"]);
      expect(reopened?.textureUrls?.Face?.map).toBeTruthy();
      expect(reopened?.textureBlobs).toHaveLength(1);
      expect(fetched.length).toBe(3);
      const tampered = new Uint8Array(PNG);
      tampered[0] = (tampered[0]! + 1) % 256;
      t.saved.set("w.png", new Blob([tampered]));
      await expect(parseModelPackage(new File([await t.saved.get("model.odm")!.arrayBuffer()], "model.odm"))).rejects.toThrow("校验失败");
    } finally { globalThis.fetch = fetchOriginal; }
    const manifest = JSON.parse(await t.saved.get("model.odm")!.text());
    expect(manifest.files).toEqual(["legacy.mtl", "model.obj", "w.png"].map((name) => ({ name, size: p.entries[name]!.size, sha256: manifest.files.find((file: { name: string }) => file.name === name)?.sha256 })));
    expect(manifest.mtl).toBe("legacy.mtl");
    expect(Array.from(t.saved.keys())).toEqual(expect.arrayContaining(["legacy.mtl", "model.obj", "w.png", "model.odm"]));
  });
  it("中途失败不发布清单；对照最后的引用验证只补传失败的成员", async () => {
    const p = pkg();
    const entries: PrintAsset[] = Object.entries(p.entries).map(([name, blob]) => ({ name, blob }));
    const t = transport(true);
    const assets = await createPrintModelAssets(entries, "model.odm", t);
    await expect(assets.publish()).rejects.toThrow("network lost");
    expect(t.saved.has("model.odm")).toBe(false);
    const result = await assets.publish();
    expect(result.fileName).toBe("model.odm");
    expect(t.saved.get("model.odm")).toBeDefined();
    const manifest = JSON.parse(await t.saved.get("model.odm")!.text());
    expect(manifest.files.map((entry: { name: string }) => t.identity.get(entry.name))).toEqual(["1", "2", "4"]);
    const calls = t.calls();
    expect(await assets.publish()).toEqual(result);
    expect(t.calls()).toBe(calls);
    const changed = await createPrintModelAssets(entries.map((entry) => entry.name === "w.png" ? { ...entry, blob: new Blob([PNG.slice(1)]) } : entry), "model.odm", t);
    expect(changed.cacheKey).not.toBe(assets.cacheKey);
    await changed.publish();
  });
  it("ODM 与 HTML 同名不覆盖；拒绝路径穿越和同名资源", async () => {
    const html = prepareModelPackage("v 0 0 0", undefined, undefined, "evil.html.obj", undefined);
    expect(Object.keys(html.entries)).toEqual(["evil.html.obj"]);
    expect(Object.keys(prepareModelPackage("v 0 0 0", undefined, undefined, "evil.html", undefined).entries)).toEqual(["evil.html.obj"]);
    const entries: PrintAsset[] = [{ name: "model.obj", blob: new Blob([OBJ]) }];
    const t = transport();
    await expect(createPrintModelAssets(entries, "../evil.odm", t)).rejects.toThrow();
    await expect(createPrintModelAssets([{ name: "a.png", blob: new Blob([OBJ]) }], "model.odm", t)).rejects.toThrow("缺少 OBJ");
    await expect(createPrintModelAssets([...entries, { name: "Model.OBJ", blob: new Blob([OBJ]) }], "model.odm", t)).rejects.toThrow("重名");
  });
});
