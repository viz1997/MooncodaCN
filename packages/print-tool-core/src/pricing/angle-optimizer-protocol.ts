/**
 * 智能摆盘 Worker 的消息协议(主线程 ↔ Worker 共用)
 *
 * 摆盘要在 625 个候选姿态上各算一遍包裹支撑体积(每个姿态都要旋转网格 +
 * 按列求交),主线程跑这个循环会**冻结页面几秒**(大模型更久)—— 用户点一下
 * 「智能摆盘」,整页点不动。所以搜索搬到 Worker 里跑,主线程只收进度和结果。
 *
 * 消息里带 `seq`:主线程用序号认领响应,过期的一律丢掉(拖滑块时会有
 * 多个请求排队)。
 */

import type { MeshCheckSummary } from "../mesh/summary";
import type {
  OptimalAngle,
  SupportParams,
  SupportPoseResult,
} from "./angle-optimizer";

/** 主线程 → Worker */
export type AngleWorkerIn =
  /** 交几何:Worker 里焊接 + 建拓扑(这一步最吃 CPU,别放主线程) */
  | {
      type: "load";
      seq: number;
      modelId: string;
      positions: Float32Array;
      /** 文件名 —— 自检摘要里要显示,不带就空着 */
      fileName?: string | undefined;
    }
  /** 算单个姿态的支撑(拖角度滑块 / 初始角度都用它) */
  | {
      type: "pose";
      seq: number;
      modelId: string;
      rotX: number;
      rotY: number;
      rotZ: number;
      scales: [number, number, number];
      params: SupportParams;
      /**
       * 顺带回传**画出来的**支撑几何(外壳 / 顶面 / 外壁 / 底板留边)
       *
       * 3D 预览画的那圈支撑必须跟算克重的是同一块几何 —— 所以渲染用的
       * 外壳在算体积的**同一次调用**里建出来。只有真要画的时候才要
       * (摆盘搜索 625 个姿态不传,省掉大半开销)。
       */
      withShell?: boolean | undefined;
    }
  /** 智能摆盘:搜索支撑克重最小的姿态 */
  | {
      type: "search";
      seq: number;
      modelId: string;
      scales: [number, number, number];
      maxHeightMM: number;
      modelWeightG: number;
      params: SupportParams;
    }
  /**
   * 释放 Worker 里缓存的焊接模型 —— 批量跑完一个文件就告诉 Worker 别留着
   *
   * 单向通知,Worker 不回包(大模型焊出来的 `SupportModel` 很占内存)。
   */
  | {
      type: "unload";
      seq: number;
      modelId: string;
    };

/** Worker → 主线程 */
export type AngleWorkerOut =
  /**
   * 焊接完成
   *
   * `summary` 是**网格自检摘要** —— 焊接时顺手算出来的,主线程拿来显示
   * 「打印前检查」徽标(用户不用把同一个文件再拖进检查工具)。
   */
  | {
      type: "loaded";
      seq: number;
      modelId: string;
      summary: MeshCheckSummary;
    }
  | { type: "pose"; seq: number; result: SupportPoseResult }
  | { type: "progress"; seq: number; percent: number }
  | { type: "search"; seq: number; result: OptimalAngle }
  | { type: "error"; seq: number; message: string };
