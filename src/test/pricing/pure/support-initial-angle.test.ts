import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_SUPPORT_PARAMS } from "@mooncoda/print-tool-core/pricing/angle-optimizer";
import type {
  AngleWorkerIn,
  AngleWorkerOut,
} from "@mooncoda/print-tool-core/pricing/angle-optimizer-protocol";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AngleOptimizerClient } from "@/features/pricing/lib/angle-optimizer-client";
import { handleAngleWorkerMessage } from "@/features/pricing/lib/angle-optimizer-handler";
import {
  type BatchItem,
  type BatchResult,
  initBatch,
  processBatch,
  summarizeBatch,
} from "@/features/pricing/lib/batch-processor";
import { boxTriangles } from "@/test/tools/fixtures/mesh-fixtures";

/**
 * 初始角度的支撑(2026-11-03)
 *
 * 以前支撑克重要跑完「智能摆盘」才有 —— 模型刚进来时页面上是「—」。
 * 现在模型一进来就算**初始角度 (0°,0°)** 的支撑:改尺寸 / 拖角度
 * 都只改这一个姿态,数字始终对得上当前画面。
 *
 * 这里守住三件事:
 * 1. 客户端**走 Worker** 时 load → pose → search 整条链路能通(回包
 *    类型漏掉一个,Promise 就永远不返回,支撑数字一直是「—」);
 * 2. Worker 不可用时退回主线程算,数值必须一样;
 * 3. 批量模式的「总克重」把支撑算进去了(摆盘过 = 最优姿态,
 *    没摆盘 = 初始角度)。
 */

/** 立方体:20mm 见方,底面贴平台 */
const CUBE = boxTriangles([0, 0, 0], [20, 20, 20]);

/**
 * 假 Worker:在进程内跑真的 Worker 处理逻辑
 *
 * Node 里没有浏览器 Worker,但客户端的 Worker 通路必须有人盯 ——
 * 「回包类型漏一个 → Promise 永远不返回」这类问题只有真跑一遍才看得见。
 */
class InProcessWorker {
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  terminate() {}
  postMessage(data: AngleWorkerIn) {
    // 异步回包(跟真 Worker 一样是异步的)
    queueMicrotask(() => {
      handleAngleWorkerMessage(data, (out: AngleWorkerOut) => {
        this.onmessage?.({ data: out });
      });
    });
  }
}

/** Promise 卡住时给个能看懂的失败信息(而不是干等到 vitest 超时) */
async function withTimeout<T>(p: Promise<T>, label: string): Promise<T> {
  const guard = new Promise<never>((_, reject) =>
    setTimeout(
      () => reject(new Error(`${label} 超时:Promise 一直没返回`)),
      2000
    )
  );
  return Promise.race([p, guard]);
}

describe("AngleOptimizerClient —— Worker 通路", () => {
  beforeAll(() => {
    // 假装在浏览器里:客户端才会去 new Worker(...)
    (globalThis as { window?: unknown }).window = globalThis;
    (globalThis as { Worker?: unknown }).Worker = InProcessWorker;
  });
  afterAll(() => {
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { Worker?: unknown }).Worker;
  });

  it("load 要真的返回(漏掉 loaded 回包 → 支撑数字永远是「—」)", async () => {
    const client = new AngleOptimizerClient();
    try {
      expect(client.usingWorker).toBe(true);
      await withTimeout(client.load("m", CUBE), "load");
    } finally {
      client.dispose();
    }
  });

  it("Worker 通路也能问出初始角度 (0°,0°) 的支撑克重", async () => {
    const client = new AngleOptimizerClient();
    try {
      await withTimeout(client.load("m", CUBE), "load");
      const pose = await withTimeout(
        client.pose("m", {
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          scales: [1, 1, 1],
          params: DEFAULT_SUPPORT_PARAMS,
        }),
        "pose"
      );

      // 平底立方体:支撑 = 5mm 托底,底板比轮廓外扩 5mm(876mm²)= 4380 mm³
      expect(pose.supportVolumeMM3).toBeCloseTo(4380, 0);
      // × 支撑密度 1.28 g/cm³ = 5.61 g
      expect(pose.supportWeightG).toBeCloseTo(5.61, 2);
    } finally {
      client.dispose();
    }
  });

  it("Worker 通路也能摆盘", async () => {
    const client = new AngleOptimizerClient();
    try {
      await withTimeout(client.load("m", CUBE), "load");
      const result = await withTimeout(
        client.search("m", {
          scales: [1, 1, 1],
          maxHeightMM: 50,
          modelWeightG: 1.25,
          params: DEFAULT_SUPPORT_PARAMS,
        }),
        "search"
      );
      expect(result.totalSupportWeight).toBeCloseTo(5.61, 1);
    } finally {
      client.dispose();
    }
  });

  it("Worker 通路跟主线程兜底算出同一个数", async () => {
    const client = new AngleOptimizerClient();
    try {
      await withTimeout(client.load("m", CUBE), "load");
      const viaWorker = await withTimeout(
        client.pose("m", {
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          scales: [1, 1, 1],
          params: DEFAULT_SUPPORT_PARAMS,
        }),
        "pose"
      );
      client.dispose();

      // 同一份几何,换一条路(主线程)再算一遍
      const fallback = new AngleOptimizerClient();
      try {
        await fallback.load("m", CUBE);
        const viaMain = await fallback.pose("m", {
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          scales: [1, 1, 1],
          params: DEFAULT_SUPPORT_PARAMS,
        });
        expect(viaWorker.supportWeightG).toBeCloseTo(viaMain.supportWeightG, 6);
      } finally {
        fallback.dispose();
      }
    } finally {
      client.dispose();
    }
  });
});

/** 记录收发与 terminate 顺序的假 Worker */
class RecordingWorker {
  static instances: RecordingWorker[] = [];
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  messages: AngleWorkerIn[] = [];
  events: string[] = [];
  terminated = false;

  constructor() {
    RecordingWorker.instances.push(this);
  }

  terminate() {
    this.terminated = true;
    this.events.push("terminate");
  }

  postMessage(data: AngleWorkerIn) {
    this.messages.push(data);
    this.events.push(`post:${data.type}`);
    // unload 是单向通知,Worker 不回包
    if (data.type === "unload") return;
    queueMicrotask(() => {
      handleAngleWorkerMessage(data, (out: AngleWorkerOut) => {
        this.onmessage?.({ data: out });
      });
    });
  }
}

describe("AngleOptimizerClient —— unload / dispose / 已释放守卫", () => {
  beforeAll(() => {
    (globalThis as { window?: unknown }).window = globalThis;
    (globalThis as { Worker?: unknown }).Worker = RecordingWorker;
  });
  afterAll(() => {
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { Worker?: unknown }).Worker;
    RecordingWorker.instances = [];
  });

  it("unload 会发单向通知,已卸载的模型 dispose 时不再重复卸载", async () => {
    const client = new AngleOptimizerClient();
    const worker =
      RecordingWorker.instances[RecordingWorker.instances.length - 1];
    expect(worker).toBeTruthy();
    try {
      await withTimeout(client.load("unload-client-a", CUBE), "load");
      client.unload("unload-client-a");

      const unloads = worker?.messages.filter((m) => m.type === "unload") ?? [];
      expect(unloads).toHaveLength(1);
      expect(unloads[0]).toMatchObject({
        type: "unload",
        modelId: "unload-client-a",
      });
    } finally {
      client.dispose();
    }

    const unloadsAfterDispose =
      worker?.messages.filter(
        (m) => m.type === "unload" && m.modelId === "unload-client-a"
      ) ?? [];
    expect(unloadsAfterDispose).toHaveLength(1);
    expect(worker?.terminated).toBe(true);
  });

  it("dispose 先给每个已加载模型发 unload,再 terminate", async () => {
    const client = new AngleOptimizerClient();
    const worker =
      RecordingWorker.instances[RecordingWorker.instances.length - 1];
    expect(worker).toBeTruthy();
    try {
      await withTimeout(client.load("dispose-model-a", CUBE), "load a");
      await withTimeout(client.load("dispose-model-b", CUBE), "load b");
      client.dispose();

      const unloadIds =
        worker?.messages
          .filter((m) => m.type === "unload")
          .map((m) => (m.type === "unload" ? m.modelId : "")) ?? [];
      expect(unloadIds).toEqual(["dispose-model-a", "dispose-model-b"]);

      const events = worker?.events ?? [];
      const lastUnloadAt = events.lastIndexOf("post:unload");
      const terminateAt = events.indexOf("terminate");
      expect(lastUnloadAt).toBeGreaterThan(-1);
      expect(terminateAt).toBeGreaterThan(lastUnloadAt);
    } finally {
      client.dispose();
    }
  });

  it("dispose 之后 load / pose / search 都直接拒绝,unload 不再碰 Worker", async () => {
    const client = new AngleOptimizerClient();
    const worker =
      RecordingWorker.instances[RecordingWorker.instances.length - 1];
    expect(worker).toBeTruthy();
    await withTimeout(client.load("guard-model", CUBE), "load");
    client.dispose();
    const messageCountAfterDispose = worker?.messages.length ?? 0;

    await expect(client.load("guard-next", CUBE)).rejects.toThrow(
      "摆盘客户端已释放"
    );
    await expect(
      client.pose("guard-model", {
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        scales: [1, 1, 1],
        params: DEFAULT_SUPPORT_PARAMS,
      })
    ).rejects.toThrow("摆盘客户端已释放");
    await expect(
      client.search("guard-model", {
        scales: [1, 1, 1],
        maxHeightMM: 50,
        modelWeightG: 1.25,
        params: DEFAULT_SUPPORT_PARAMS,
      })
    ).rejects.toThrow("摆盘客户端已释放");
    client.unload("guard-model");

    expect(worker?.messages.length).toBe(messageCountAfterDispose);
  });
});

describe("AngleOptimizerClient —— 主线程兜底(Worker 不可用)", () => {
  beforeAll(() => {
    // Node 里没有 window → 客户端直接走主线程兜底
    delete (globalThis as { window?: unknown }).window;
  });

  it("不跑摆盘也能问出初始角度 (0°,0°) 的支撑克重", async () => {
    const client = new AngleOptimizerClient();
    try {
      await client.load("m", CUBE);
      const pose = await client.pose("m", {
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        scales: [1, 1, 1],
        params: DEFAULT_SUPPORT_PARAMS,
      });

      // 平底立方体:支撑 = 5mm 托底,底板比轮廓外扩 5mm(876mm²)= 4380 mm³
      expect(pose.supportVolumeMM3).toBeCloseTo(4380, 0);
      // 克重 = 体积 × 支撑密度 = 4380 mm³ × 1.28 g/cm³ = 5.61 g
      expect(pose.supportWeightG).toBeCloseTo(5.61, 2);
      // 全包裹 = 模型 8000 + 托底 4380(平台在底面下 5mm)
      expect(pose.wrapVolumeMM3).toBeCloseTo(12380, 0);
    } finally {
      client.dispose();
    }
  });

  it("尺寸变了,初始角度的支撑跟着变(缩放跑在真几何上)", async () => {
    const client = new AngleOptimizerClient();
    try {
      await client.load("m", CUBE);
      const base = await client.pose("m", {
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        scales: [1, 1, 1],
        params: DEFAULT_SUPPORT_PARAMS,
      });
      const scaled = await client.pose("m", {
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        scales: [2, 2, 2],
        params: DEFAULT_SUPPORT_PARAMS,
      });

      // 托底是固定的 5mm,底板比轮廓外扩 5mm —— 轮廓按 k² 涨,留边那 5mm 不涨
      // → 支撑体积按 2.83 倍走(不是精确的 k² = 4)
      expect(scaled.supportVolumeMM3 / base.supportVolumeMM3).toBeCloseTo(
        2.83,
        1
      );
    } finally {
      client.dispose();
    }
  });

  it("Worker 不可用时退回主线程,数值不变", async () => {
    const client = new AngleOptimizerClient();
    expect(client.usingWorker).toBe(false);
    try {
      await client.load("m", CUBE);
      const pose = await client.pose("m", {
        rotX: 0,
        rotY: 0,
        rotZ: 0,
        scales: [1, 1, 1],
        params: DEFAULT_SUPPORT_PARAMS,
      });
      expect(pose.supportWeightG).toBeCloseTo(5.61, 2);
    } finally {
      client.dispose();
    }
  });
});

describe("AngleOptimizerClient —— Worker 掉链子时不能卡死", () => {
  /**
   * 假 Worker:**永远不回包**
   *
   * 模拟「Worker 脚本起来了,但 onmessage 没接上」—— 比如页面开着没刷新,
   * 手里还是上一版客户端(回包类型漏了 "loaded")。这种 Worker 不会报错,
   * 只是永远不回复,上游的 Promise 就永远不返回 —— 页面上支撑克重一直是「—」。
   */
  class DeadWorker {
    onmessage: ((ev: { data: unknown }) => void) | null = null;
    onerror: ((err: unknown) => void) | null = null;
    terminate() {}
    postMessage() {
      // 故意不回包
    }
  }

  beforeAll(() => {
    (globalThis as { window?: unknown }).window = globalThis;
    (globalThis as { Worker?: unknown }).Worker = DeadWorker;
  });
  afterAll(() => {
    delete (globalThis as { window?: unknown }).window;
    delete (globalThis as { Worker?: unknown }).Worker;
  });

  it("Worker 不回包 → 超时降级到主线程,支撑克重照样出来", async () => {
    const client = new AngleOptimizerClient({
      timeoutMs: { load: 100, pose: 100 },
    });
    try {
      expect(client.usingWorker).toBe(true);
      // 超时后 load() 会退回主线程焊接,所以它**要返回**
      await withTimeout(client.load("m", CUBE), "load");
      const pose = await withTimeout(
        client.pose("m", {
          rotX: 0,
          rotY: 0,
          rotZ: 0,
          scales: [1, 1, 1],
          params: DEFAULT_SUPPORT_PARAMS,
        }),
        "pose"
      );
      expect(pose.supportWeightG).toBeCloseTo(5.61, 2);
    } finally {
      client.dispose();
    }
  });

  it("dispose() 要拒掉在途的请求(不然 await 永远挂着)", async () => {
    const client = new AngleOptimizerClient({
      timeoutMs: { load: 60_000 },
    });
    const pending = client.load("m", CUBE);
    client.dispose();
    await expect(pending).rejects.toThrow("摆盘客户端已释放");
  });
});

describe("Worker 协议 —— load → pose → search", () => {
  /** 模拟 Worker 的收发:发一条指令,收一条回包 */
  function send(msg: AngleWorkerIn): AngleWorkerOut {
    const out: AngleWorkerOut[] = [];
    handleAngleWorkerMessage(msg, (m) => out.push(m));
    const last = out[out.length - 1];
    if (!last) throw new Error("Worker 没有回包");
    return last;
  }

  it("没 load 就问姿态 → 报错而不是崩", () => {
    const res = send({
      type: "pose",
      seq: 1,
      modelId: "missing",
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      scales: [1, 1, 1],
      params: DEFAULT_SUPPORT_PARAMS,
    });

    expect(res.type).toBe("error");
  });

  it("load 之后能问出初始角度的支撑克重", () => {
    const loaded = send({
      type: "load",
      seq: 1,
      modelId: "m",
      positions: CUBE,
    });
    expect(loaded.type).toBe("loaded");

    const res = send({
      type: "pose",
      seq: 2,
      modelId: "m",
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      scales: [1, 1, 1],
      params: DEFAULT_SUPPORT_PARAMS,
    });

    expect(res.type).toBe("pose");
    if (res.type !== "pose") return;
    // 平底立方体:5mm 托底(底板外扩 5mm)= 4380 mm³ → 5.61 g
    expect(res.result.supportVolumeMM3).toBeCloseTo(4380, 0);
    expect(res.result.supportWeightG).toBeCloseTo(5.61, 2);
  });

  it("unload 之后模型真的从 Worker 里删掉了(不影响别的模型)", () => {
    const keepId = "unload-handler-keep";
    const dropId = "unload-handler-drop";
    expect(
      send({ type: "load", seq: 1, modelId: keepId, positions: CUBE }).type
    ).toBe("loaded");
    expect(
      send({ type: "load", seq: 2, modelId: dropId, positions: CUBE }).type
    ).toBe("loaded");

    // 单向通知,不回包
    const out: AngleWorkerOut[] = [];
    handleAngleWorkerMessage({ type: "unload", seq: 3, modelId: dropId }, (m) =>
      out.push(m)
    );
    expect(out).toHaveLength(0);

    const afterUnload = send({
      type: "pose",
      seq: 4,
      modelId: dropId,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      scales: [1, 1, 1],
      params: DEFAULT_SUPPORT_PARAMS,
    });
    expect(afterUnload.type).toBe("error");

    const keep = send({
      type: "pose",
      seq: 5,
      modelId: keepId,
      rotX: 0,
      rotY: 0,
      rotZ: 0,
      scales: [1, 1, 1],
      params: DEFAULT_SUPPORT_PARAMS,
    });
    expect(keep.type).toBe("pose");
  });

  it("摆盘能找到支撑最少的姿态(立方体躺平)", () => {
    const loaded = send({
      type: "load",
      seq: 1,
      modelId: "m",
      positions: boxTriangles([0, 0, 0], [20, 20, 20]),
    });
    expect(loaded.type).toBe("loaded");

    const res = send({
      type: "search",
      seq: 2,
      modelId: "m",
      scales: [1, 1, 1],
      maxHeightMM: 50,
      modelWeightG: 1.25,
      params: DEFAULT_SUPPORT_PARAMS,
    });

    expect(res.type).toBe("search");
    if (res.type !== "search") return;
    expect(res.result.totalSupportWeight).toBeCloseTo(5.61, 1);
  });
});

describe("批量汇总 —— 总克重 = 耗材克重 + 支撑克重", () => {
  /** 造一个只填了汇总要用到的字段的条目(形状跟当前 `BatchResult` 对齐) */
  function doneItem(
    id: string,
    materialWeight: number,
    supportWeightG: number
  ): BatchItem {
    const result: BatchResult = {
      optimalAngle: null,
      supportWeightG,
      supportRatio: 0.5,
      metrics: {
        volumeCM3: 1,
        surfaceAreaCM2: 1,
        dims: [1, 1, 1],
        materialWeight,
      },
      objText: "",
      exportFileName: id,
    };
    return {
      id,
      file: new File([], `${id}.obj`),
      name: `${id}.obj`,
      status: "done",
      progress: 100,
      result,
    };
  }

  it("模型克重、支撑克重、总克重各自汇总并向上取整", () => {
    const summary = summarizeBatch([
      doneItem("a", 100, 20),
      doneItem("b", 200, 30),
    ]);

    expect(summary.materialWeight).toBe(300);
    expect(summary.supportWeight).toBe(50);
    expect(summary.totalWeight).toBe(350);
  });

  it("没算支撑的条目只算模型克重那部分", () => {
    const summary = summarizeBatch([doneItem("a", 100, 0)]);

    expect(summary.materialWeight).toBe(100);
    expect(summary.supportWeight).toBe(0);
    expect(summary.totalWeight).toBe(100);
  });

  it("模型克重、支撑克重按每条明细取整后直接相加,总克重等于两者之和", () => {
    const summary = summarizeBatch([
      doneItem("a", 5.1, 2.1),
      doneItem("b", 8.01, 0.2),
    ]);

    // 明细 a: 模型 6 + 支撑 3;明细 b: 模型 9 + 支撑 1
    // 汇总:模型 15,支撑 4,总克重 19
    expect(summary.materialWeight).toBe(15);
    expect(summary.supportWeight).toBe(4);
    expect(summary.totalWeight).toBe(19);
    expect(summary.totalWeight).toBe(
      summary.materialWeight + summary.supportWeight
    );
  });

  it("18 项批量汇总 = 18 条明细的取整值直接相加", () => {
    // 每项 5.1 → 模型 6 g、2.1 → 支撑 3 g
    // 18 项:模型 108 g,支撑 54 g,总克重 162 g
    const items = Array.from({ length: 18 }, (_, i) =>
      doneItem(`item-${i}`, 5.1, 2.1)
    );
    const summary = summarizeBatch(items);
    expect(summary.materialWeight).toBe(108);
    expect(summary.supportWeight).toBe(54);
    expect(summary.totalWeight).toBe(162);
    expect(summary.totalWeight).toBe(
      summary.materialWeight + summary.supportWeight
    );
  });

  it("零头再小也向上取整,三个数都不会出现小数", () => {
    const summary = summarizeBatch([doneItem("a", 0.1, 0.1)]);

    expect(summary.materialWeight).toBe(1);
    expect(summary.supportWeight).toBe(1);
    expect(summary.totalWeight).toBe(2);
  });
});

describe("批量模式 —— 取消与内存守卫(源码守卫)", () => {
  const ROOT = resolve(process.cwd());
  const BATCH_PROCESSOR = "src/features/pricing/lib/batch-processor.ts";
  const CALCULATOR = "src/features/pricing/components/pricing-calculator.tsx";

  function readSrc(rel: string): string {
    return readFileSync(join(ROOT, rel), "utf8");
  }

  function stripComments(src: string): string {
    return src
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .filter((line) => !/^\s*(\*|\/\/)/.test(line))
      .join("\n");
  }

  function flat(src: string): string {
    return src.replace(/\s+/g, " ");
  }

  it("已经取消的批次立刻返回,条目全部标成已取消", async () => {
    const items = initBatch([
      new File(["a"], "a.obj"),
      new File(["b"], "b.obj"),
    ]);
    const controller = new AbortController();
    controller.abort();

    const out = await withTimeout(
      processBatch(items, {
        materialDensity: 1.2,
        supportDensity: 1.28,
        signal: controller.signal,
      }),
      "processBatch(aborted)"
    );

    expect(out).toHaveLength(2);
    for (const item of out) {
      expect(item.status).toBe("skipped");
      expect(item.message).toBe("已取消");
    }
  });

  it("BatchResult 只留 UI / 导出字段,不再钉住整份解析结果", () => {
    const code = stripComments(readSrc(BATCH_PROCESSOR));
    const typeStart = code.indexOf("export type BatchResult");
    const typeEnd = code.indexOf("export type BatchOptions");
    expect(typeStart).toBeGreaterThan(-1);
    expect(typeEnd).toBeGreaterThan(typeStart);
    const typeBlock = code.slice(typeStart, typeEnd);

    expect(typeBlock).toContain("optimalAngle: OptimalAngle | null");
    expect(typeBlock).toContain("supportWeightG: number");
    expect(typeBlock).toContain("supportRatio: number");
    expect(typeBlock).toContain("metrics: {");
    expect(typeBlock).toContain("materialWeight: number");
    expect(typeBlock).toContain('sourceMesh?: ModelFile["sourceMesh"]');
    expect(typeBlock).toContain("objText?: string");
    expect(typeBlock).toContain("exportFileName: string");
    expect(typeBlock).not.toMatch(/\bmodel\??\s*:/);
    expect(typeBlock).not.toContain("parseResult");
    expect(typeBlock).not.toMatch(/textures?\??\s*:/);
    expect(typeBlock).not.toContain("previewUrl");

    // 构造结果时只挂导出需要的那一份几何(不复制/不钉住整个 ModelFile)
    const resultAt = code.indexOf("const result: BatchResult = {");
    expect(resultAt).toBeGreaterThan(-1);
    const resultBlock = code.slice(
      resultAt,
      code.indexOf("update(item, {", resultAt)
    );
    expect(flat(resultBlock)).toContain(
      "model.sourceMesh ? { sourceMesh: model.sourceMesh } : { objText: model.objText }"
    );
    expect(resultBlock).not.toContain("parseResult");
    expect(resultBlock).not.toContain("previewUrl");
    expect(resultBlock).not.toContain("textureUrls");
  });

  it("批量处理会回收贴图 URL、释放三角汤、保留减面与懒加载口径", () => {
    const code = stripComments(readSrc(BATCH_PROCESSOR));
    expect(code).toContain("revokeModelTextureUrls(model)");
    expect(code).toContain("model.previewUrl = undefined");
    expect(code).toContain("model.textureUrls = undefined");
    expect(code).toContain("model.parseResult.positions = undefined");
    expect(code).toContain(
      "maxSupportTriangles: SUPPORT_DECIMATE_MAX_TRIANGLES"
    );
    expect(code).toContain("deferObjText: true");
    expect(code).toContain(
      "supportApprox: model.parseResult.supportApprox != null"
    );
  });

  it("默认并发是 4,取消时不等在途 worker、主动 dispose 并清理", () => {
    const code = stripComments(readSrc(BATCH_PROCESSOR));
    expect(code).toContain("concurrency = 4");

    const poolStart = code.indexOf("async function runPool");
    const poolEnd = code.indexOf("export function initBatch");
    expect(poolStart).toBeGreaterThan(-1);
    expect(poolEnd).toBeGreaterThan(poolStart);
    const pool = code.slice(poolStart, poolEnd);
    // 取消立刻 resolve —— 不等正在跑的 worker 自己回来
    expect(pool).toContain("const onAbort = () => finish();");
    expect(pool).toContain("if (signal?.aborted) {");
    expect(pool).toContain(
      'signal?.addEventListener("abort", onAbort, { once: true })'
    );

    expect(code).toContain(
      "const activeClients = new Set<AngleOptimizerClient>();"
    );
    expect(code).toContain("const disposeActiveClients = () => {");
    expect(code).toContain("const onAbort = () => disposeActiveClients();");
    expect(code).toContain("activeClients.delete(client);");
    expect(code).toContain("client.dispose();");

    const finallyBlock = code.slice(code.lastIndexOf("} finally {"));
    expect(finallyBlock).toContain(
      'signal?.removeEventListener("abort", onAbort)'
    );
    expect(finallyBlock).toContain("disposeActiveClients();");
    expect(code).toContain('status: "skipped", message: "已取消"');
  });

  it("明细与汇总都走 weightPanelNumbers,模型/支撑单项取整后直接相加", () => {
    const processor = stripComments(readSrc(BATCH_PROCESSOR));
    expect(processor).toContain("weightPanelNumbers");
    expect(processor).toContain("item.result.metrics.materialWeight");
    expect(processor).toContain("item.result.supportWeightG");
    expect(processor).toContain("materialWeight += weights.material");
    expect(processor).toContain("supportWeight += weights.support");
    expect(processor).toContain(
      "const totalWeight = materialWeight + supportWeight;"
    );

    const section = stripComments(
      readSrc("src/features/pricing/components/batch-mode-section.tsx")
    );
    expect(section).toContain("weightPanelNumbers");
    expect(section).toContain(
      "weightPanelNumbers(r.metrics.materialWeight, r.supportWeightG)"
    );
    expect(section).toContain('t("modelWeight")');
    expect(section).toContain('t("supportWeight")');
    expect(section).toContain("fmt(summary.materialWeight, 0)");
    expect(section).toContain("fmt(summary.supportWeight, 0)");
    expect(section).toContain("fmt(summary.totalWeight, 0)");
    expect(section).not.toContain("fmt(summary.totalWeight, 1)");
    expect(section).not.toContain("Math.ceil(r.metrics.materialWeight)");
    expect(section).not.toContain("Math.ceil(r.supportWeightG)");
  });

  it("计算器:取消 / 清空 / 删除处理中的条目都会中止批次,导出只吃 slim result", () => {
    const code = stripComments(readSrc(CALCULATOR));

    expect(code).toContain(
      "const [batchConcurrency, setBatchConcurrency] = useState(4);"
    );
    expect(code).toContain("controller?.abort();");
    expect(code).toContain("batchAbortRef.current?.abort();");
    expect(code).toContain("if (batchAbortRef.current === controller)");

    const clearBlock = code.slice(
      code.indexOf("const clearBatch"),
      code.indexOf("const removeBatchItem")
    );
    expect(clearBlock).toContain("stopBatch();");
    expect(clearBlock).toContain("setBatchItems([]);");

    const removeBlock = code.slice(
      code.indexOf("const removeBatchItem"),
      code.indexOf("const exportBatchItem")
    );
    expect(removeBlock).toContain("stopBatch();");

    const exportStart = code.indexOf("const exportBatchItem");
    const exportEnd = code.indexOf("const reset = () =>");
    expect(exportStart).toBeGreaterThan(-1);
    expect(exportEnd).toBeGreaterThan(exportStart);
    const exportBlock = code.slice(exportStart, exportEnd);
    expect(exportBlock).toContain("const angle = item.result.optimalAngle;");
    expect(exportBlock).toContain("if (!angle) return;");
    expect(exportBlock).toContain("item.result.sourceMesh");
    expect(exportBlock).toContain("buildBinaryPlyBlob");
    expect(exportBlock).toContain("item.result.objText");
    expect(exportBlock).toContain("exportRotatedObj");
    expect(exportBlock).not.toContain("parseResult");
    expect(exportBlock).not.toContain("result.model");
  });
});
