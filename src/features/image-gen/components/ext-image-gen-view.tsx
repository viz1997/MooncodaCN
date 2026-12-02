"use client";

/**
 * 代理商免登录生图页（客户端）
 *
 * 2026-12-01 新增。对应路由 `/[locale]/ext/[keyId]` —— 链接里的 id 就是
 * 代理商 id（`external_api_key.id`，`eak_…`），所以**不需要登录**。
 *
 * 鉴权头统一带 `x-api-key: <代理商 id>`，复用既有的公开路由 + 一条历史接口：
 *   - GET  /api/image-gen/templates        —— 模板网格（服务端已按白名单过滤）
 *   - GET  /api/image-gen/quota             —— 本月剩余次数
 *   - POST /api/image-gen/submit            —— 提交生图
 *   - POST /api/image-gen/jobs/[jobId]/poll —— 轮询出图
 *   - GET  /api/image-gen/jobs              —— 历史记录（2026-12-01 新增，
 *     按代理商归属查 `image_job.external_key_id`；只返回 completed 的结果）
 *
 * 两种提示词模式（工作室要的）：
 *   1) **不选模板** ⇒ 输入框是「提示词」，**必填**（空了就置灰「生成」）
 *      → 纯文生图；
 *   2) **选模板**   ⇒ 输入框变成「追加提示词」，**可空**；服务端把用户那段
 *      **追加在模板提示词之后**（`${templatePrompt}\n\n${userPrompt}`）。
 *
 * ⚠️ 模板的 prompt 原文**不下发到浏览器**（templates 接口不返回）⇒ 拼接
 * 只能在服务端做，本页只发用户自己那部分文字。
 */

import {
  AlertCircle,
  BookmarkPlus,
  Check,
  Download,
  History,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Loader2,
  Scissors,
  ShoppingBag,
  Sparkles,
  Trash2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  type SyntheticEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { PromptVariable } from "@/db/image-gen-types";
import { InfiniteCanvas } from "@/features/canvas/components/canvas/infinite-canvas";
import {
  SpecModal,
  type SpecSelection,
} from "@/features/image-gen/components/spec-modal";
import {
  cropImageRegionByRatio,
  downloadDataUrl,
} from "@/features/image-gen/lib/crop-grid";
import { buildGridInstruction } from "@/features/image-gen/lib/grid-prompt";
import { downloadProxyUrl } from "@/features/image-gen/lib/thumbnail-url";
import { useDropZone } from "@/features/shared/hooks/use-drop-zone";
import { cn } from "@/lib/utils";

/** 轮询间隔（毫秒） */
const POLL_INTERVAL_MS = 3000;
/** 轮询最长等待（毫秒）—— 超过就告诉用户「生成超时」 */
const POLL_TIMEOUT_MS = 5 * 60 * 1000;
/** 参考图上限 —— 工作室要求最多 3 张 */
const MAX_REF_IMAGES = 3;

/** 模板条目（只取本页用得到的字段） */
interface ExtTemplate {
  id: string;
  name: string;
  cover: string | null;
  productLineIds: string[];
  /** 2026-12-01：宫格拼接模板（4 / 9）与下单规格 */
  outputMode?: "grid" | "separate";
  candidateCount?: number;
  /** 2026-12-02：模板自带默认参考图 */
  referenceImageUrl?: string | null;
  productTypeCode?: string | null;
  allowedSizes?: string[] | null;
  allowedAccessories?: string[] | null;
}

/** 产品线（模板分组） */
interface ExtProductLine {
  id: string;
  name: string;
}

/** 本月配额 */
interface ExtQuota {
  used: number;
  limit: number;
  remaining: number;
  unlimited: boolean;
}

/** 页面阶段 */
type Phase = "idle" | "submitting" | "polling" | "completed" | "failed";

/**
 * 历史记录条目（`GET /api/image-gen/jobs`）
 *
 * 归属靠 `image_job.external_key_id` —— 同一个代理商的所有任务（链接 / API Key
 * 两条路）都在这里。服务端只返回 completed 的任务。
 */
interface ExtHistoryJob {
  id: string;
  status: string;
  resultUrls: string[];
  maskId: string | null;
  model: string;
  createdAt: string;
}

/** 历史条里的视图模型（API job 的轻量投影） */
interface HistoryItem {
  id: string;
  maskId: string | null;
  urls: string[];
  createdAtLabel: string;
}

/** 资产库：代理商的历史参考图 / 常用提示词 */
interface LibraryImage {
  id: string;
  url: string;
}
interface LibraryPrompt {
  id: string;
  title: string;
  content: string;
}

/**
 * 下单上下文 —— 当前结果 / 历史记录都能下单。
 *
 * 刷新页面后 `results` 会清空，但历史记录里还留着这张图；下单不能因此
 * 失效 ⇒ 把「模板 + 图 + 分镜 + 参考图」抽成独立快照，两条入口共用一个
 * SpecModal。
 */
interface OrderContext {
  template: ExtTemplate;
  previewUrl: string;
  selectedCell: number;
  referenceImageUrls: string[];
}

/** 这个模板是不是「一张大图含 4/9 格」的宫格模板 */
function gridCountOf(template: ExtTemplate | null): 4 | 9 | null {
  if (!template || template.outputMode !== "grid") return null;
  const n = template.candidateCount ?? 1;
  return n === 4 || n === 9 ? n : null;
}

/** 历史时间戳 —— 只在客户端渲染（history 是 effect 里拉的，SSR 不渲染） */
function formatHistoryTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export interface ExtImageGenViewProps {
  /** 代理商 id（`eak_…`）—— 同时是这一页的鉴权凭据 */
  agentId: string;
  /** 代理商名字（顶栏显示） */
  agentName: string;
  /**
   * 模板必填变量表：`maskId → 必填变量`
   *
   * 服务端读一次 effects 传下来 —— 不改 `/api/image-gen/templates` 的响应体
   * （小程序 SDK 契约一个字不动）。
   */
  variablesByMaskId: Record<string, PromptVariable[]>;
}

/**
 * 结果 URL 归一 —— 外部通道返回的是 string[]，但 owner 通道可能是 JSON 串
 *
 * 去重：结果图渲染的 React key 用 URL 本身（不用数组下标 —— 下标会随
 * 增删漂移），所以同一个 URL 出现两次就会撞 key。
 */
function normalizeResultUrls(raw: unknown): string[] {
  const unique = (list: unknown[]): string[] => [
    ...new Set(list.filter((u): u is string => typeof u === "string" && !!u)),
  ];
  if (Array.isArray(raw)) {
    return unique(raw);
  }
  if (typeof raw === "string" && raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        return unique(parsed);
      }
    } catch {
      // 不是 JSON ⇒ 当成单个 URL
      return [raw];
    }
  }
  return [];
}

/** 轻量弹窗 —— 历史参考图 / 常用提示词 / 历史记录按需打开 */
function ExtPickerModal({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 p-4"
      onClick={onClose}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" ||
          event.key === "Enter" ||
          event.key === " "
        ) {
          onClose();
        }
      }}
    >
      <div
        role="document"
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-zinc-900"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <div className="flex shrink-0 items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <h3 className="text-sm font-semibold">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-md p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

export function ExtImageGenView({
  agentId,
  agentName,
  variablesByMaskId,
}: ExtImageGenViewProps) {
  const [templates, setTemplates] = useState<ExtTemplate[]>([]);
  const [productLines, setProductLines] = useState<ExtProductLine[]>([]);
  const [templatesError, setTemplatesError] = useState<string | null>(null);
  const [lineFilter, setLineFilter] = useState<string | null>(null);

  const [selectedMask, setSelectedMask] = useState<string | null>(null);
  const [prompt, setPrompt] = useState("");
  const [params, setParams] = useState<Record<string, string>>({});
  const [refImages, setRefImages] = useState<string[]>([]);

  const [phase, setPhase] = useState<Phase>("idle");
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<string[]>([]);
  const [jobId, setJobId] = useState<string | null>(null);
  const [quota, setQuota] = useState<ExtQuota | null>(null);
  const [uploading, setUploading] = useState(false);
  const [history, setHistory] = useState<ExtHistoryJob[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  // 资产库（按代理商归属）
  const [libraryImages, setLibraryImages] = useState<LibraryImage[]>([]);
  const [libraryPrompts, setLibraryPrompts] = useState<LibraryPrompt[]>([]);
  const [savingPrompt, setSavingPrompt] = useState(false);

  // 宫格 / 下单（2026-12-01）—— 模板与结果在**提交那一刻**快照下来，
  // 用户之后改模板不影响这一单 / 这次分格。
  const [lastTemplate, setLastTemplate] = useState<ExtTemplate | null>(null);
  const [specOpen, setSpecOpen] = useState(false);
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderNo, setOrderNo] = useState<string | null>(null);
  // 只做虚拟裁剪：不实际生成 / 上传裁剪图，所以不需要下载 / 引用分镜的进行态
  /** 参考图放大预览 */
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  /** 历史参考图 / 常用提示词 / 历史记录 —— 弹窗按需加载 */
  const [picker, setPicker] = useState<"images" | "prompts" | "history" | null>(
    null
  );

  // 下单上下文（当前结果 / 历史共用）
  const [orderContext, setOrderContext] = useState<OrderContext | null>(null);
  /** 从历史条里点开的任务 —— 有值时舞台展示它（而不是当前结果） */
  const [activeHistory, setActiveHistory] = useState<HistoryItem | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  /** 复用画布模块的 InfiniteCanvas：自己处理平移 / 滚轮缩放 */
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [viewport, setViewport] = useState({ x: 0, y: 0, k: 1 });
  /** 100% = contain 时的缩放系数（百分比按它算，不是按原始像素） */
  const [fitScale, setFitScale] = useState(1);
  /** 裁剪是**显式开启**的（默认只缩放 / 平移画面） */
  const [cropMode, setCropMode] = useState(false);
  /** 图片原始像素尺寸（onLoad 拿） */
  const [naturalSize, setNaturalSize] = useState<{
    width: number;
    height: number;
  } | null>(null);
  /** 画布区域尺寸（ResizeObserver 量） */
  const [canvasSize, setCanvasSize] = useState({ width: 0, height: 0 });

  /** 鉴权头 —— 所有请求统一带代理商 id */
  const authHeaders = useMemo(() => ({ "x-api-key": agentId }), [agentId]);

  // 手机端：提交 / 出图后把结果区滚进视野（桌面端右侧本来就在旁边）
  useEffect(() => {
    if (
      phase !== "submitting" &&
      phase !== "polling" &&
      phase !== "completed"
    ) {
      return;
    }
    if (typeof window === "undefined" || window.innerWidth >= 1024) return;
    mainRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [phase]);

  // ---------------------------------------------------------------------
  // 拉模板（服务端已按白名单过滤）
  // ---------------------------------------------------------------------
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/image-gen/templates", {
          headers: authHeaders,
        });
        const json = (await res.json()) as {
          success?: boolean;
          error?: string;
          templates?: ExtTemplate[];
          productLines?: ExtProductLine[];
        };
        if (cancelled) return;
        if (!res.ok || !json.success) {
          setTemplatesError(json.error ?? "模板加载失败");
          return;
        }
        setTemplates(Array.isArray(json.templates) ? json.templates : []);
        setProductLines(
          Array.isArray(json.productLines) ? json.productLines : []
        );
        setTemplatesError(null);
      } catch {
        if (!cancelled) setTemplatesError("模板加载失败，请刷新页面重试");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authHeaders]);

  // ---------------------------------------------------------------------
  // 拉配额（失败不致命 —— 只是顶栏少一个数字）
  // ---------------------------------------------------------------------
  const refreshQuota = useCallback(async () => {
    try {
      const res = await fetch("/api/image-gen/quota", { headers: authHeaders });
      const json = (await res.json()) as {
        success?: boolean;
        used?: number;
        limit?: number;
        remaining?: number;
        unlimited?: boolean;
      };
      if (!res.ok || !json.success) return;
      setQuota({
        used: json.used ?? 0,
        limit: json.limit ?? 0,
        remaining: json.remaining ?? 0,
        unlimited: Boolean(json.unlimited),
      });
    } catch {
      // 配额读不到不影响生图
    }
  }, [authHeaders]);

  useEffect(() => {
    void refreshQuota();
  }, [refreshQuota]);

  // ---------------------------------------------------------------------
  // 资产库 —— 历史参考图 / 常用提示词（按代理商归属）
  // ---------------------------------------------------------------------
  const refreshLibrary = useCallback(async () => {
    try {
      const res = await fetch("/api/image-gen/library", {
        headers: authHeaders,
      });
      const json = (await res.json()) as {
        success?: boolean;
        images?: LibraryImage[];
        prompts?: LibraryPrompt[];
      };
      if (!res.ok || !json.success) return;
      setLibraryImages(Array.isArray(json.images) ? json.images : []);
      setLibraryPrompts(Array.isArray(json.prompts) ? json.prompts : []);
    } catch {
      // 资产库读不到不影响生图
    }
  }, [authHeaders]);

  /** 记住一张参考图（上传 / 引用时调用） */
  const rememberLibraryImage = useCallback(
    async (url: string) => {
      try {
        await fetch("/api/image-gen/library", {
          method: "POST",
          headers: { ...authHeaders, "content-type": "application/json" },
          body: JSON.stringify({ kind: "image", url }),
        });
        void refreshLibrary();
      } catch {
        // 存资产库失败不影响当前上传
      }
    },
    [authHeaders, refreshLibrary]
  );

  /** 保存当前提示词为常用提示词 */
  const handleSavePrompt = async () => {
    const content = prompt.trim();
    if (!content) {
      toast.error("先写点提示词再保存");
      return;
    }
    setSavingPrompt(true);
    try {
      const res = await fetch("/api/image-gen/library", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({ kind: "prompt", content }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
      };
      if (!res.ok || !json.success) {
        throw new Error(json.error ?? "保存失败");
      }
      toast.success("提示词已保存");
      void refreshLibrary();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "保存失败");
    } finally {
      setSavingPrompt(false);
    }
  };

  // ---------------------------------------------------------------------
  // 拉历史记录（按代理商归属 —— 链接本身就是凭据）
  // ---------------------------------------------------------------------
  const refreshHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch("/api/image-gen/jobs?limit=24", {
        headers: authHeaders,
      });
      const json = (await res.json()) as {
        success?: boolean;
        data?: { jobs?: ExtHistoryJob[] };
      };
      if (!res.ok || !json.success) return;
      setHistory(Array.isArray(json.data?.jobs) ? json.data.jobs : []);
    } catch {
      // 历史读不到不影响生图 —— 只是少一块内容
    } finally {
      setHistoryLoading(false);
    }
  }, [authHeaders]);

  // 历史参考图 / 常用提示词 / 历史记录都**按需加载** —— 打开对应弹窗才请求，
  // 不在页面挂载时把三份列表全拉一遍。
  useEffect(() => {
    if (picker === "images" || picker === "prompts") void refreshLibrary();
    if (picker === "history") void refreshHistory();
  }, [picker, refreshLibrary, refreshHistory]);

  // ---------------------------------------------------------------------
  // 选中模板 ⇒ 它自己的必填变量
  // ---------------------------------------------------------------------
  const requiredVars = useMemo<PromptVariable[]>(
    () => (selectedMask ? (variablesByMaskId[selectedMask] ?? []) : []),
    [selectedMask, variablesByMaskId]
  );

  /** 可见模板（按产品线过滤） */
  const visibleTemplates = useMemo(() => {
    if (!lineFilter) return templates;
    return templates.filter((t) => t.productLineIds?.includes(lineFilter));
  }, [templates, lineFilter]);

  /** 「生成」按钮能不能点 */
  const canGenerate = useMemo(() => {
    if (phase === "submitting" || phase === "polling") return false;
    // 没选模板 ⇒ 提示词必填
    if (!selectedMask && !prompt.trim()) return false;
    // 选了模板 ⇒ 必填变量必须都填了
    return requiredVars.every(
      (v) => (params[v.key] ?? v.defaultValue ?? "").trim() !== ""
    );
  }, [phase, selectedMask, prompt, requiredVars, params]);

  /**
   * 历史记录 —— 只展示有结果的任务，并跳过「当前这一单」
   * （它已经在上面的「生成结果」里，避免同一批图出现两次）。
   */
  const historyItems = useMemo<HistoryItem[]>(() => {
    const fromServer: HistoryItem[] = history
      .filter(
        (job) =>
          job.status === "completed" &&
          job.resultUrls.length > 0 &&
          job.id !== jobId
      )
      .map((job) => ({
        id: job.id,
        maskId: job.maskId,
        urls: job.resultUrls,
        createdAtLabel: formatHistoryTime(job.createdAt),
      }));

    // 当前这一单**立刻**作为第一条历史出现（不依赖 history 接口 / 刷新）。
    // 点别的历史缩略图后，再点这条「当前」就回到当前结果。
    if (results.length === 0) return fromServer;
    const current: HistoryItem = {
      id: jobId ? `current:${jobId}` : "current",
      maskId: lastTemplate?.id ?? selectedMask,
      urls: results,
      createdAtLabel: "刚刚",
    };
    const deduped = fromServer.filter(
      (item) => item.urls[0] !== current.urls[0]
    );
    return [current, ...deduped];
  }, [history, jobId, results, lastTemplate, selectedMask]);

  /**
   * 模板封面加载失败 ⇒ 摘掉封面，卡片退回「纯文字」形态。
   * 不留一个破图 / 空占位块（工作室原话：没有图片的模板就不要占位图）。
   */
  const handleCoverError = (id: string) => {
    setTemplates((prev) =>
      prev.map((t) => (t.id === id ? { ...t, cover: null } : t))
    );
  };

  /** 把一张图加入「参考图」（去重 + 上限） */
  const addReferenceUrl = (url: string) => {
    if (refImages.includes(url)) {
      toast.info("这张图已经在参考图里了");
      return;
    }
    if (refImages.length >= MAX_REF_IMAGES) {
      toast.error(`最多 ${MAX_REF_IMAGES} 张参考图`);
      return;
    }
    setRefImages((prev) => [...prev, url]);
    toast.success("已加入参考图");
    // 记进资产库，下次不用重新上传
    void rememberLibraryImage(url);
  };

  // ---------------------------------------------------------------------
  // 参考图上传
  // ---------------------------------------------------------------------
  const handleUpload = async (files: FileList | File[] | null) => {
    const list = Array.from(files ?? []);
    if (list.length === 0) return;
    const room = MAX_REF_IMAGES - refImages.length;
    if (room <= 0) {
      toast.error(`最多上传 ${MAX_REF_IMAGES} 张参考图`);
      return;
    }
    setUploading(true);
    try {
      for (const file of list.slice(0, room)) {
        const form = new FormData();
        form.append("file", file);
        const res = await fetch("/api/public/upload", {
          method: "POST",
          body: form,
        });
        const json = (await res.json()) as {
          success?: boolean;
          url?: string;
          error?: string;
        };
        if (!res.ok || !json.success || !json.url) {
          toast.error(json.error ?? "参考图上传失败");
          continue;
        }
        setRefImages((prev) => [...prev, json.url as string]);
        void rememberLibraryImage(json.url as string);
      }
    } catch {
      toast.error("参考图上传失败，请稍后重试");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  // 参考图拖放 —— 用仓库统一口径（进出配对计数，不闪）
  const { isDragOver, dropHandlers } = useDropZone<HTMLDivElement>((files) => {
    void handleUpload(files);
  });

  // ---------------------------------------------------------------------
  // 提交
  // ---------------------------------------------------------------------
  const handleGenerate = async () => {
    if (!canGenerate) return;
    setError(null);
    setResults([]);
    setOrderNo(null);
    setOrderContext(null);
    setActiveHistory(null);
    setPhase("submitting");

    // 模板快照 —— 用户提交后再改模板，不影响这一单的宫格 / 下单规格
    const chosen = selectedMask
      ? (templates.find((t) => t.id === selectedMask) ?? null)
      : null;
    const gridCount = gridCountOf(chosen);
    setLastTemplate(chosen);

    // 只发服务端需要的字段 —— 不发 size（服务端默认 1024x1024）、
    // 不发 model（服务端按模板推荐 + 白名单兜底）。
    const body: Record<string, unknown> = {};
    if (selectedMask) body.maskId = selectedMask;
    const trimmed = prompt.trim();
    // 宫格指令 + 用户输入放到模板 prompt **前面**（promptFirst）。
    // 模板动辄上千字，追加在末尾容易被上游截断，用户改了也看不出来。
    const instruction = buildGridInstruction(gridCount ?? 1);
    const userPromptBlock = [instruction, trimmed].filter(Boolean).join("\n\n");
    if (userPromptBlock) {
      body.prompt = userPromptBlock;
      body.promptFirst = true;
    }
    if (selectedMask && requiredVars.length > 0) {
      const next: Record<string, string> = {};
      for (const v of requiredVars) {
        const value = (params[v.key] ?? v.defaultValue ?? "").trim();
        if (value) next[v.key] = value;
      }
      if (Object.keys(next).length > 0) body.params = next;
    }
    if (refImages.length > 0) body.imageUrls = refImages;

    try {
      const res = await fetch("/api/image-gen/submit", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        jobId?: string;
        taskId?: string;
      };
      if (!res.ok || !json.success) {
        setError(json.error ?? "提交失败，请稍后重试");
        setPhase("failed");
        return;
      }
      const newJobId = json.jobId ?? json.taskId;
      if (!newJobId) {
        setError("提交失败，请稍后重试");
        setPhase("failed");
        return;
      }
      setJobId(newJobId);
      setPhase("polling");
      void refreshQuota();
    } catch {
      setError("提交失败，请稍后重试");
      setPhase("failed");
    }
  };

  // ---------------------------------------------------------------------
  // 轮询
  // ---------------------------------------------------------------------
  useEffect(() => {
    if (phase !== "polling" || !jobId) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const startedAt = Date.now();

    const tick = async () => {
      if (cancelled) return;
      try {
        const res = await fetch(`/api/image-gen/jobs/${jobId}/poll`, {
          method: "POST",
          headers: authHeaders,
        });
        const json = (await res.json()) as {
          success?: boolean;
          error?: string;
          data?: {
            job?: {
              status?: string;
              resultUrls?: unknown;
              errorMessage?: string;
              errorMsg?: string;
            };
          };
        };
        if (cancelled) return;

        if (!res.ok || !json.success) {
          setError(json.error ?? "查询失败，请稍后重试");
          setPhase("failed");
          return;
        }

        const job = json.data?.job ?? {};
        if (job.status === "completed") {
          setResults(normalizeResultUrls(job.resultUrls));
          setPhase("completed");
          void refreshQuota();
          return;
        }
        if (job.status === "failed") {
          setError(job.errorMessage ?? job.errorMsg ?? "生成失败，请稍后重试");
          setPhase("failed");
          return;
        }
        if (Date.now() - startedAt > POLL_TIMEOUT_MS) {
          setError("生成超时，请稍后重试");
          setPhase("failed");
          return;
        }
      } catch {
        // 网络抖动 ⇒ 继续轮询（下面统一排下一次）
        if (cancelled) return;
      }
      if (!cancelled) {
        timer = setTimeout(tick, POLL_INTERVAL_MS);
      }
    };

    timer = setTimeout(tick, 0);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [phase, jobId, authHeaders, refreshQuota]);

  // ---------------------------------------------------------------------
  // 重置（保留提示词 / 参数，方便改一版再生成）
  // ---------------------------------------------------------------------
  const handleReset = () => {
    setPhase("idle");
    setError(null);
    setResults([]);
    setJobId(null);
    setLastTemplate(null);
    setCropRect(null);
    setSpecOpen(false);
    setOrderNo(null);
    setOrderContext(null);
    setActiveHistory(null);
  };

  // ---------------------------------------------------------------------
  // ---------------------------------------------------------------------
  // 舞台（当前结果 / 历史）—— 两条入口共用同一套渲染 / 下载 / 下单
  // ---------------------------------------------------------------------
  const stageUrls = activeHistory ? activeHistory.urls : results;
  const stageMaskId = activeHistory
    ? activeHistory.maskId
    : (lastTemplate?.id ?? selectedMask);
  const stageTemplate = stageMaskId
    ? (templates.find((t) => t.id === stageMaskId) ?? null)
    : null;
  const stageComposite = stageUrls[0] ?? null;

  const focusStage = () => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      mainRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  useEffect(() => {
    if (!previewUrl && !picker) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPreviewUrl(null);
        setPicker(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewUrl, picker]);

  // ---------------------------------------------------------------------
  // 手动框选裁剪 —— 在效果图上拖一个矩形，之后可下载 / 引用选区
  // ---------------------------------------------------------------------
  const cropAreaRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [cropRect, setCropRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [cropBusy, setCropBusy] = useState(false);
  const [quotingCrop, setQuotingCrop] = useState(false);
  const [orderingCrop, setOrderingCrop] = useState(false);
  const [cropDragging, setCropDragging] = useState(false);

  // 换图时清空选区 + 重置画布（stageComposite 只作触发条件）
  // biome-ignore lint/correctness/useExhaustiveDependencies: 依赖只用于「换图时重置」
  useEffect(() => {
    setCropRect(null);
    setCropMode(false);
    setNaturalSize(null);
    setFitScale(1);
    setViewport({ x: 0, y: 0, k: 1 });
  }, [stageComposite]);

  // 量画布尺寸
  // biome-ignore lint/correctness/useExhaustiveDependencies: 依赖只用于「图片出现 / 换图时重新量」
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const update = () =>
      setCanvasSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [stageComposite]);

  // 100% = contain + 居中（复用 InfiniteCanvas 的 viewport）
  // biome-ignore lint/correctness/useExhaustiveDependencies: stageComposite 只作「换图时重算」的触发条件
  useEffect(() => {
    if (!naturalSize || canvasSize.width <= 0 || canvasSize.height <= 0) return;
    const fit = Math.min(
      canvasSize.width / naturalSize.width,
      canvasSize.height / naturalSize.height
    );
    setFitScale(fit);
    setViewport({
      x: (canvasSize.width - naturalSize.width * fit) / 2,
      y: (canvasSize.height - naturalSize.height * fit) / 2,
      k: fit,
    });
  }, [stageComposite, naturalSize, canvasSize]);

  /** 拿原图像素尺寸 */
  const handleImageLoad = (event: SyntheticEvent<HTMLImageElement>) => {
    const width = event.currentTarget.naturalWidth;
    const height = event.currentTarget.naturalHeight;
    if (width <= 0 || height <= 0) return;
    setNaturalSize((prev) =>
      prev && prev.width === width && prev.height === height
        ? prev
        : { width, height }
    );
  };

  const zoomPercent =
    fitScale > 0 ? Math.round((viewport.k / fitScale) * 100) : 100;

  /** 按百分比缩放（50% ~ 300%，相对「装得下」的尺寸），围绕画布中心 */
  const applyZoomPercent = useCallback(
    (percent: number) => {
      if (!naturalSize || canvasSize.width <= 0 || canvasSize.height <= 0) {
        return;
      }
      const next = Math.min(300, Math.max(50, percent));
      const k = fitScale * (next / 100);
      setViewport((prev) => {
        const cx = canvasSize.width / 2;
        const cy = canvasSize.height / 2;
        const worldX = (cx - prev.x) / prev.k;
        const worldY = (cy - prev.y) / prev.k;
        return {
          x: cx - worldX * k,
          y: cy - worldY * k,
          k,
        };
      });
    },
    [naturalSize, canvasSize, fitScale]
  );

  const resetZoom = useCallback(() => {
    if (!naturalSize) return;
    setViewport({
      x: (canvasSize.width - naturalSize.width * fitScale) / 2,
      y: (canvasSize.height - naturalSize.height * fitScale) / 2,
      k: fitScale,
    });
  }, [naturalSize, canvasSize, fitScale]);

  /** 屏幕坐标 → 图片内的比例（裁剪保存的一直是比例） */
  const pointToRatio = (event: ReactPointerEvent<HTMLDivElement>) => {
    const el = canvasRef.current;
    if (!el || !naturalSize || viewport.k <= 0) return null;
    const rect = el.getBoundingClientRect();
    const scaleX = naturalSize.width * viewport.k;
    const scaleY = naturalSize.height * viewport.k;
    if (scaleX <= 0 || scaleY <= 0) return null;
    return {
      x: Math.min(
        1,
        Math.max(0, (event.clientX - rect.left - viewport.x) / scaleX)
      ),
      y: Math.min(
        1,
        Math.max(0, (event.clientY - rect.top - viewport.y) / scaleY)
      ),
    };
  };

  const handleCropPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!cropMode || event.button !== 0) return;
    const point = pointToRatio(event);
    if (!point) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStartRef.current = point;
    setCropDragging(true);
    setCropRect({ x: point.x, y: point.y, width: 0, height: 0 });
  };

  const handleCropPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragStartRef.current;
    if (!start) return;
    const point = pointToRatio(event);
    if (!point) return;
    const x = Math.min(start.x, point.x);
    const y = Math.min(start.y, point.y);
    setCropRect({
      x,
      y,
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    });
  };

  const handleCropPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragStartRef.current = null;
    setCropDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setCropRect((prev) =>
      prev && (prev.width < 0.01 || prev.height < 0.01) ? null : prev
    );
  };

  const toggleCropMode = () => {
    setCropRect(null);
    setCropMode((value) => !value);
  };

  /** 选区在画布上的屏幕位置（px） */
  const cropScreenRect = useMemo(() => {
    if (!cropRect || !naturalSize) return null;
    return {
      left: viewport.x + cropRect.x * naturalSize.width * viewport.k,
      top: viewport.y + cropRect.y * naturalSize.height * viewport.k,
      width: cropRect.width * naturalSize.width * viewport.k,
      height: cropRect.height * naturalSize.height * viewport.k,
    };
  }, [cropRect, naturalSize, viewport]);

  /**
   * 选区操作条 —— 屏幕坐标、固定大小（不跟着缩放），并且**夹在画布内**。
   *
   * 之前把操作条放进被 transform 的那一层，缩放时按钮跟着变大，靠近边缘还会
   * 被画布裁掉。现在它在独立的 overlay 上：尺寸恒定，位置先放选区右侧，
   * 放不下就放左侧，上下也夹在画布内 ⇒ 永远不会被边缘遮住。
   */
  const cropToolbarStyle = useMemo(() => {
    if (!cropScreenRect) return undefined;
    const barWidth = 280;
    const barHeight = 36;
    const gap = 8;
    const maxLeft = Math.max(8, canvasSize.width - barWidth - 8);
    let left = cropScreenRect.left + cropScreenRect.width + gap;
    if (left > maxLeft) left = cropScreenRect.left - barWidth - gap;
    left = Math.min(Math.max(8, left), maxLeft);
    const maxTop = Math.max(8, canvasSize.height - barHeight - 8);
    const top = Math.min(Math.max(8, cropScreenRect.top), maxTop);
    return { left, top };
  }, [cropScreenRect, canvasSize]);

  /** 裁剪结果（dataURL）先传成持久 URL，提交生图时服务端才取得到 */
  const uploadReferenceBlob = async (
    blob: Blob,
    filename: string
  ): Promise<string> => {
    const form = new FormData();
    form.append(
      "file",
      new File([blob], filename, { type: blob.type || "image/png" })
    );
    const res = await fetch("/api/public/upload", {
      method: "POST",
      body: form,
    });
    const json = (await res.json()) as {
      success?: boolean;
      url?: string;
      error?: string;
    };
    if (!res.ok || !json.success || !json.url) {
      throw new Error(json.error ?? "参考图上传失败");
    }
    return json.url;
  };

  const handleDownloadCrop = async () => {
    if (!stageComposite || !cropRect) return;
    setCropBusy(true);
    try {
      const dataUrl = await cropImageRegionByRatio(stageComposite, cropRect);
      downloadDataUrl(dataUrl, "mooncoda-crop.png");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "裁剪下载失败");
    } finally {
      setCropBusy(false);
    }
  };

  const handleQuoteCrop = async () => {
    if (!stageComposite || !cropRect) return;
    setQuotingCrop(true);
    try {
      const dataUrl = await cropImageRegionByRatio(stageComposite, cropRect);
      const blob = await (await fetch(dataUrl)).blob();
      const publicUrl = await uploadReferenceBlob(
        blob,
        `reference-${Date.now()}.png`
      );
      addReferenceUrl(publicUrl);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "引用失败");
    } finally {
      setQuotingCrop(false);
    }
  };

  /** 按选区下单 —— 先裁出选区上传，再把这张图作为订单效果图 */
  const handleOrderCrop = async () => {
    if (!stageTemplate || !stageComposite || !cropRect) return;
    setOrderingCrop(true);
    try {
      const dataUrl = await cropImageRegionByRatio(stageComposite, cropRect);
      const blob = await (await fetch(dataUrl)).blob();
      const publicUrl = await uploadReferenceBlob(
        blob,
        `order-${Date.now()}.png`
      );
      setOrderContext({
        template: stageTemplate,
        previewUrl: publicUrl,
        selectedCell: 0,
        referenceImageUrls: activeHistory ? [] : refImages,
      });
      setSpecOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "提交订单失败");
    } finally {
      setOrderingCrop(false);
    }
  };

  // 点裁剪区以外的地方 ⇒ 收起选区，不用每次都点关闭按钮
  const hasCrop = cropRect !== null;
  useEffect(() => {
    if (!hasCrop) return;
    const onPointerDown = (event: PointerEvent) => {
      const area = cropAreaRef.current;
      if (area && event.target instanceof Node && area.contains(event.target)) {
        return;
      }
      setCropRect(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [hasCrop]);

  /** 引用整张效果图（宫格时是整张拼接大图）作为参考图 */
  const handleQuoteStageOriginal = () => {
    if (!stageComposite) return;
    addReferenceUrl(stageComposite);
  };

  // ---------------------------------------------------------------------
  // 提交订单 —— 链接本身就是身份（eak_…），不需要登录
  // ---------------------------------------------------------------------
  const handleOpenSpec = () => {
    if (!stageTemplate || !stageComposite || orderNo) return;
    setOrderContext({
      template: stageTemplate,
      previewUrl: stageComposite,
      selectedCell: 0,
      referenceImageUrls: activeHistory ? [] : refImages,
    });
    setSpecOpen(true);
  };

  const handleConfirmOrder = async (spec: SpecSelection) => {
    const ctx = orderContext;
    if (!ctx) return;
    setSubmittingOrder(true);
    try {
      const res = await fetch("/api/image-gen/orders", {
        method: "POST",
        headers: { ...authHeaders, "content-type": "application/json" },
        body: JSON.stringify({
          maskId: ctx.template.id,
          demoPreviewUrl: ctx.previewUrl,
          referenceImageUrls: ctx.referenceImageUrls,
          selectedCell: ctx.selectedCell,
          ...spec,
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        error?: string;
        orderNo?: string;
      };
      if (!res.ok || !json.success || !json.orderNo) {
        toast.error(json.error ?? "提交订单失败，请稍后重试");
        return;
      }
      setOrderNo(json.orderNo);
      setSpecOpen(false);
      setOrderContext(null);
      toast.success(`订单已提交：${json.orderNo}`);
    } catch {
      toast.error("提交订单失败，请稍后重试");
    } finally {
      setSubmittingOrder(false);
    }
  };

  return (
    <div className="min-h-screen lg:h-screen flex flex-col bg-zinc-50 dark:bg-zinc-950 lg:overflow-hidden">
      <div className="flex-1 flex flex-col lg:flex-row lg:min-h-0 lg:overflow-hidden">
        {/* ---------------- 左栏：输入 ---------------- */}
        <aside className="w-full lg:w-[380px] xl:w-[420px] shrink-0 bg-white dark:bg-zinc-900 border-b lg:border-b-0 lg:border-r border-zinc-200 dark:border-zinc-800 flex flex-col lg:min-h-0 lg:overflow-hidden">
          {/* 品牌 / 配额 —— 原来在顶部 header，现在统一放进左侧面板 */}
          <div className="shrink-0 px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="min-w-0">
                <div className="flex items-baseline gap-1.5 min-w-0">
                  <span className="font-semibold text-sm tracking-tight">
                    Mooncoda
                  </span>
                  <span className="text-[11px] text-zinc-400 truncate">
                    · {agentName}
                  </span>
                </div>
                <p className="text-[10px] text-zinc-400 leading-tight">
                  代理商专属链接 · 免登录
                </p>
              </div>
            </div>
            {quota ? (
              <span className="inline-flex items-center text-[11px] px-2.5 py-1 rounded-full border border-zinc-200 dark:border-zinc-800 bg-zinc-50/80 dark:bg-zinc-950/60 text-zinc-600 dark:text-zinc-300 shrink-0">
                {quota.unlimited
                  ? "本月不限次"
                  : `本月剩余 ${quota.remaining} 次`}
              </span>
            ) : null}
          </div>

          <div className="flex-1 lg:min-h-0 lg:overflow-y-auto px-5 py-5 space-y-6">
            {/* 模板 */}
            <section className="space-y-3 pb-6 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  <ImageIcon className="h-3.5 w-3.5" />
                  模板
                </div>
                <span className="text-[10px] text-zinc-400">可不选</span>
              </div>

              {templatesError ? (
                <p className="text-[11px] text-red-500 flex items-start gap-1">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-px" />
                  {templatesError}
                </p>
              ) : null}

              {/* 产品线筛选 */}
              {productLines.length > 1 ? (
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => setLineFilter(null)}
                    className={cn(
                      "text-[10px] px-2.5 py-1 rounded-full border transition-colors",
                      lineFilter === null
                        ? "bg-violet-500 text-white border-violet-500"
                        : "border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-zinc-700"
                    )}
                  >
                    全部
                  </button>
                  {productLines.map((line) => (
                    <button
                      key={line.id}
                      type="button"
                      onClick={() => setLineFilter(line.id)}
                      className={cn(
                        "text-[10px] px-2.5 py-1 rounded-full border transition-colors",
                        lineFilter === line.id
                          ? "bg-violet-500 text-white border-violet-500"
                          : "border-zinc-200 dark:border-zinc-800 text-zinc-500 dark:text-zinc-400 hover:border-zinc-300 dark:hover:border-zinc-700"
                      )}
                    >
                      {line.name}
                    </button>
                  ))}
                </div>
              ) : null}

              <div className="flex gap-2 overflow-x-auto pb-1">
                {visibleTemplates.map((t) => {
                  const selected = selectedMask === t.id;
                  const gridCount = gridCountOf(t);
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setSelectedMask(selected ? null : t.id);
                        setParams({});
                      }}
                      className={cn(
                        "group relative flex w-24 shrink-0 flex-col overflow-hidden rounded-xl border text-left transition-all",
                        selected
                          ? "border-violet-500 ring-2 ring-violet-500/20 bg-violet-500/[0.04]"
                          : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900 hover:border-violet-300 dark:hover:border-violet-700"
                      )}
                    >
                      {/* 有图才放图；没有封面就不留占位块（纯文字卡） */}
                      {t.cover ? (
                        <div className="aspect-square overflow-hidden bg-zinc-100 dark:bg-zinc-800">
                          {/* biome-ignore lint/performance/noImgElement: 外部 R2 公开域，next/image 无法优化 */}
                          <img
                            src={t.cover}
                            alt={t.name}
                            onError={() => handleCoverError(t.id)}
                            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        </div>
                      ) : null}
                      <div
                        className={cn(
                          "flex-1 px-2.5 py-2",
                          t.cover
                            ? ""
                            : "min-h-[96px] flex items-center justify-center bg-gradient-to-br from-violet-500/10 via-fuchsia-500/5 to-transparent"
                        )}
                      >
                        <p className="text-[10px] font-medium leading-tight line-clamp-2">
                          {t.name}
                        </p>
                      </div>

                      {gridCount ? (
                        <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-0.5 rounded-md bg-black/55 px-1.5 py-0.5 text-[9px] text-white backdrop-blur">
                          <LayoutGrid className="h-2.5 w-2.5" />
                          {gridCount} 宫格
                        </span>
                      ) : null}
                      {t.referenceImageUrl ? (
                        <span className="absolute bottom-1 left-1 rounded bg-emerald-500/85 px-1 py-0.5 text-[8px] text-white">
                          参考图
                        </span>
                      ) : null}
                      {selected ? (
                        <span className="absolute right-1.5 top-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-violet-500 text-white shadow">
                          <Check className="h-2.5 w-2.5" />
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {visibleTemplates.length === 0 && !templatesError ? (
                <p className="rounded-lg border border-dashed border-zinc-200 dark:border-zinc-800 py-6 text-center text-[11px] text-zinc-400">
                  没有可用模板
                </p>
              ) : null}
            </section>

            {/* 模板必填变量 */}
            {requiredVars.length > 0 ? (
              <section className="space-y-3 pb-6 border-b border-zinc-100 dark:border-zinc-800">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  模板参数
                </div>
                {requiredVars.map((v) => (
                  <div key={v.key} className="space-y-1">
                    <label
                      htmlFor={`ext-param-${v.key}`}
                      className="text-[11px] text-zinc-500 dark:text-zinc-400 block"
                    >
                      {v.label}
                      {v.required ? (
                        <span className="text-red-500 ml-0.5">*</span>
                      ) : null}
                    </label>
                    {v.options && v.options.length > 0 ? (
                      <select
                        id={`ext-param-${v.key}`}
                        value={params[v.key] ?? v.defaultValue ?? ""}
                        onChange={(e) =>
                          setParams((prev) => ({
                            ...prev,
                            [v.key]: e.target.value,
                          }))
                        }
                        className="w-full h-9 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 text-xs"
                      >
                        {v.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={`ext-param-${v.key}`}
                        value={params[v.key] ?? ""}
                        onChange={(e) =>
                          setParams((prev) => ({
                            ...prev,
                            [v.key]: e.target.value,
                          }))
                        }
                        placeholder={v.description ?? v.defaultValue ?? ""}
                        className="w-full h-9 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-2.5 text-xs"
                      />
                    )}
                  </div>
                ))}
              </section>
            ) : null}

            {/* 提示词 —— 两种模式同一个框，label/必填性随模板切换 */}
            <section className="space-y-3 pb-6 border-b border-zinc-100 dark:border-zinc-800">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  {selectedMask ? "追加提示词" : "提示词"}
                  {selectedMask ? null : (
                    <span className="text-red-500">*</span>
                  )}
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void handleSavePrompt()}
                    disabled={savingPrompt || !prompt.trim()}
                    title="保存提示词"
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-500 hover:bg-zinc-100 hover:text-violet-600 disabled:opacity-40 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    <BookmarkPlus className="h-3.5 w-3.5" />
                    {savingPrompt ? "…" : "保存"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPicker("prompts")}
                    title="常用提示词"
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-500 hover:bg-zinc-100 hover:text-violet-600 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    <History className="h-3.5 w-3.5" />
                    {libraryPrompts.length > 0 ? libraryPrompts.length : "常用"}
                  </button>
                </div>
              </div>
              <Textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                rows={4}
                placeholder={
                  selectedMask
                    ? "选填 · 会追加在模板提示词之后"
                    : "描述你想要的画面（必填）"
                }
                className="text-xs resize-none rounded-xl min-h-[96px]"
              />
              {selectedMask ? (
                <p className="text-[10px] text-zinc-400">
                  模板提示词由服务端拼接，你的这段放在模板前面。
                </p>
              ) : (
                <p className="text-[10px] text-zinc-400">
                  不选模板时，这里写的内容就是完整提示词。
                </p>
              )}
            </section>

            {/* 参考图 */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-zinc-500 dark:text-zinc-400">
                  <Upload className="h-3.5 w-3.5" />
                  参考图
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-zinc-400">
                    {refImages.length}/{MAX_REF_IMAGES}
                  </span>
                  <button
                    type="button"
                    onClick={() => setPicker("images")}
                    title="历史参考图"
                    className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] text-zinc-500 hover:bg-zinc-100 hover:text-violet-600 dark:text-zinc-400 dark:hover:bg-zinc-800"
                  >
                    <History className="h-3.5 w-3.5" />
                    {libraryImages.length > 0 ? libraryImages.length : "历史"}
                  </button>
                </div>
              </div>
              <div
                {...dropHandlers}
                className={cn(
                  "relative rounded-xl border border-dashed p-2 transition-colors",
                  isDragOver
                    ? "border-violet-500 bg-violet-500/5"
                    : "border-zinc-200 dark:border-zinc-800"
                )}
              >
                <div className="flex flex-wrap gap-2">
                  {refImages.map((url) => (
                    <div
                      key={url}
                      className="relative h-16 w-16 rounded-lg overflow-hidden border border-zinc-200 dark:border-zinc-800"
                    >
                      <button
                        type="button"
                        onClick={() => setPreviewUrl(url)}
                        aria-label="查看参考图"
                        className="block h-full w-full cursor-zoom-in"
                      >
                        {/* biome-ignore lint/performance/noImgElement: 外部 R2 公开域，next/image 无法优化 */}
                        <img
                          src={url}
                          alt="参考图"
                          className="w-full h-full object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        aria-label="移除参考图"
                        onClick={() =>
                          setRefImages((prev) => prev.filter((u) => u !== url))
                        }
                        className="absolute top-0 right-0 h-5 w-5 bg-black/60 text-white flex items-center justify-center"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                  {refImages.length < MAX_REF_IMAGES ? (
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="h-16 w-16 rounded-lg border border-dashed border-zinc-300 dark:border-zinc-700 flex items-center justify-center text-zinc-400 hover:border-zinc-400 dark:hover:border-zinc-600 disabled:opacity-50"
                    >
                      {uploading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Upload className="h-4 w-4" />
                      )}
                    </button>
                  ) : null}
                </div>
                {isDragOver ? (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl bg-violet-500/10 text-[11px] font-medium text-violet-600 dark:text-violet-300">
                    松开以添加参考图
                  </div>
                ) : null}
              </div>
              <p className="text-[10px] text-zinc-400">
                点击或拖入图片，最多 {MAX_REF_IMAGES} 张
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(e) => void handleUpload(e.target.files)}
              />
            </section>
          </div>

          {/* 底部固定条：主出口 */}
          <div className="sticky bottom-0 z-10 lg:static shrink-0 border-t border-zinc-200 dark:border-zinc-800 bg-white/95 dark:bg-zinc-900/95 p-3 sm:p-4 backdrop-blur">
            <Button
              onClick={() => void handleGenerate()}
              disabled={!canGenerate}
              className="w-full h-10 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 hover:from-violet-500 hover:to-purple-500 text-white shadow-sm shadow-violet-500/25"
            >
              {phase === "submitting" || phase === "polling" ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {phase === "submitting"
                ? "提交中…"
                : phase === "polling"
                  ? "生成中…"
                  : "生成"}
            </Button>
          </div>
        </aside>

        {/* ---------------- 右栏：工作区 ---------------- */}
        <main
          ref={mainRef}
          className="flex-1 min-w-0 flex flex-col bg-zinc-100/60 dark:bg-zinc-950 lg:min-h-0 scroll-mt-2"
        >
          <div className="flex flex-1 flex-col gap-3 p-4 sm:p-6 lg:min-h-0 lg:overflow-y-auto">
            <div className="flex min-h-0 w-full flex-1 flex-col gap-3">
              {/* 下单成功 */}
              {orderNo ? (
                <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-xs text-emerald-700 dark:text-emerald-300">
                  <p className="font-medium">订单已提交 · {orderNo}</p>
                  <p className="mt-1 text-emerald-600/80 dark:text-emerald-400/80">
                    工作室会尽快与你确认制作与交付。
                  </p>
                </div>
              ) : null}

              {error ? (
                <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/40 p-4 text-xs text-red-700 dark:text-red-300 flex items-start gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0 mt-px" />
                  <div className="space-y-2">
                    <p>{error}</p>
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={handleReset}
                      className="h-7"
                    >
                      <Trash2 className="h-3 w-3" />
                      清空重来
                    </Button>
                  </div>
                </div>
              ) : null}

              {phase === "polling" ? (
                <div className="flex items-center gap-3 rounded-xl border border-violet-200/70 dark:border-violet-900/40 bg-violet-50/60 dark:bg-violet-950/20 px-4 py-3 text-violet-700 dark:text-violet-300">
                  <Loader2 className="h-5 w-5 animate-spin shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium">正在生成</p>
                    <p className="text-[11px] opacity-70 mt-0.5">
                      一般需要 30~90 秒，完成后会自动显示
                    </p>
                  </div>
                </div>
              ) : null}

              {/* 预览舞台 —— 按钮全在最上面，下面整块都是画布 */}
              <div className="flex min-h-0 flex-1 flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <h2 className="text-sm font-semibold text-zinc-800 dark:text-zinc-100">
                      {activeHistory ? "历史预览" : "生成结果"}
                    </h2>
                    {stageComposite ? (
                      <span className="truncate text-[11px] text-zinc-400">
                        {cropMode
                          ? "裁剪中：拖拽框选，裁剪后可下载 / 引用 / 下单"
                          : "滚轮缩放、拖动平移；100% 时整张图完整显示；点「裁剪」可框选"}
                      </span>
                    ) : null}
                    {cropRect ? (
                      <span className="shrink-0 text-[10px] text-zinc-400">
                        选区 {Math.round(cropRect.width * 100)}% ×{" "}
                        {Math.round(cropRect.height * 100)}%
                      </span>
                    ) : null}
                    {activeHistory ? (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveHistory(null);
                          focusStage();
                        }}
                        className="rounded-md px-1.5 py-0.5 text-[11px] text-violet-600 hover:bg-violet-500/10 dark:text-violet-300"
                      >
                        返回当前
                      </button>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                    {stageComposite ? (
                      <>
                        <Button
                          size="sm"
                          onClick={handleOpenSpec}
                          disabled={!stageTemplate}
                          className="bg-violet-600 hover:bg-violet-700 text-white"
                        >
                          <ShoppingBag className="h-3.5 w-3.5" />
                          选择此效果下单
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={handleQuoteStageOriginal}
                          disabled={!stageComposite}
                        >
                          <ImagePlus className="h-3.5 w-3.5" />
                          引用整张原图
                        </Button>
                        <a
                          href={downloadProxyUrl(
                            stageComposite,
                            "mooncoda.png"
                          )}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md bg-violet-500/10 px-2 py-1 text-[11px] font-medium text-violet-600 hover:bg-violet-500/15 dark:text-violet-300 dark:hover:text-violet-200"
                        >
                          <Download className="h-3 w-3" />
                          下载整张
                        </a>
                        {!activeHistory && stageUrls.length > 0 ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={handleReset}
                          >
                            再生成一张
                          </Button>
                        ) : null}
                      </>
                    ) : null}
                    {stageComposite ? (
                      <div className="flex items-center gap-0.5 rounded-md border border-zinc-200 px-1 py-0.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                        <button
                          type="button"
                          aria-label="缩小"
                          onClick={() => applyZoomPercent(zoomPercent / 1.25)}
                          className="rounded p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <ZoomOut className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="重置缩放"
                          onClick={resetZoom}
                          className="w-11 rounded px-1 py-0.5 text-center font-mono tabular-nums"
                        >
                          {zoomPercent}%
                        </button>
                        <button
                          type="button"
                          aria-label="放大"
                          onClick={() => applyZoomPercent(zoomPercent * 1.25)}
                          className="rounded p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                        >
                          <ZoomIn className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          aria-pressed={cropMode}
                          title={cropMode ? "退出裁剪" : "裁剪"}
                          onClick={toggleCropMode}
                          className={
                            cropMode
                              ? "flex items-center gap-0.5 rounded bg-violet-500/15 px-1.5 py-0.5 text-violet-600 dark:text-violet-300"
                              : "flex items-center gap-0.5 rounded px-1.5 py-0.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                          }
                        >
                          <Scissors className="h-3.5 w-3.5" />
                          {cropMode ? "退出裁剪" : "裁剪"}
                        </button>
                      </div>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setPicker("history")}
                      title="历史记录"
                      className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-zinc-500 hover:bg-zinc-100 hover:text-violet-600 dark:text-zinc-400 dark:hover:bg-zinc-800"
                    >
                      <History className="h-3.5 w-3.5" />
                      {history.length > 0 ? history.length : "历史"}
                    </button>
                  </div>
                </div>

                {stageComposite ? (
                  <div className="flex min-h-0 flex-1 flex-col gap-2">
                    <div className="relative min-h-[320px] w-full flex-1 overflow-hidden">
                      <InfiniteCanvas
                        containerRef={canvasRef}
                        viewport={viewport}
                        tool="pan"
                        backgroundMode="blank"
                        background="transparent"
                        onViewportChange={setViewport}
                      >
                        {stageComposite ? (
                          // biome-ignore lint/performance/noImgElement: 外部 R2 公开域，next/image 无法优化
                          <img
                            src={stageComposite}
                            alt="生成结果"
                            draggable={false}
                            onLoad={handleImageLoad}
                            style={{
                              position: "absolute",
                              left: 0,
                              top: 0,
                              width: naturalSize?.width ?? 1,
                              height: naturalSize?.height ?? 1,
                              maxWidth: "none",
                              opacity: naturalSize ? 1 : 0,
                              pointerEvents: "none",
                            }}
                          />
                        ) : null}
                      </InfiniteCanvas>

                      {/* 裁剪层：屏幕坐标，不跟画布缩放；操作条固定大小且夹在画布内 */}
                      {cropMode ? (
                        <div
                          ref={cropAreaRef}
                          className="absolute inset-0 z-20 cursor-crosshair touch-none select-none"
                          onPointerDown={handleCropPointerDown}
                          onPointerMove={handleCropPointerMove}
                          onPointerUp={handleCropPointerUp}
                        >
                          {cropScreenRect ? (
                            <div
                              className="pointer-events-none absolute border border-dashed border-violet-400"
                              style={{
                                left: cropScreenRect.left,
                                top: cropScreenRect.top,
                                width: cropScreenRect.width,
                                height: cropScreenRect.height,
                              }}
                            />
                          ) : null}

                          {cropRect && !cropDragging ? (
                            <div
                              className="absolute z-10 flex items-center gap-0.5 whitespace-nowrap rounded-lg bg-black/75 p-1 text-white shadow-lg backdrop-blur"
                              style={cropToolbarStyle}
                              onPointerDown={(event) => event.stopPropagation()}
                            >
                              <button
                                type="button"
                                onClick={() => void handleDownloadCrop()}
                                disabled={cropBusy}
                                className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] hover:bg-white/15 disabled:opacity-50"
                              >
                                <Download className="h-3 w-3" />
                                {cropBusy ? "…" : "裁剪下载"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleQuoteCrop()}
                                disabled={quotingCrop}
                                className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] hover:bg-white/15 disabled:opacity-50"
                              >
                                <ImagePlus className="h-3 w-3" />
                                {quotingCrop ? "…" : "裁剪引用"}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOrderCrop()}
                                disabled={orderingCrop || !stageTemplate}
                                className="flex items-center gap-1 rounded px-1.5 py-1 text-[10px] hover:bg-white/15 disabled:opacity-50"
                              >
                                <ShoppingBag className="h-3 w-3" />
                                {orderingCrop ? "…" : "裁剪下单"}
                              </button>
                              <button
                                type="button"
                                onClick={() => setCropRect(null)}
                                aria-label="清除选区"
                                className="rounded p-1 hover:bg-white/15"
                              >
                                <X className="h-3 w-3" />
                              </button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {/* 其余结果图 —— 悬浮在画布底部，不占布局高度 */}
                      {stageUrls.length > 1 ? (
                        <div className="absolute bottom-3 left-1/2 z-30 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-2 overflow-x-auto rounded-xl bg-black/55 p-2 backdrop-blur">
                          {stageUrls.slice(1).map((url, idx) => (
                            <div
                              key={url}
                              className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md border border-white/20"
                            >
                              {/* biome-ignore lint/performance/noImgElement: 外部 R2 公开域，next/image 无法优化 */}
                              <img
                                src={url}
                                alt={`生成结果 ${idx + 2}`}
                                className="h-full w-full object-cover"
                              />
                              <div className="absolute inset-x-0 bottom-0 flex justify-center gap-1 bg-black/55 py-0.5">
                                <a
                                  href={downloadProxyUrl(
                                    url,
                                    `mooncoda-${idx + 2}.png`
                                  )}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="下载"
                                  className="rounded p-0.5 text-white hover:bg-white/20"
                                >
                                  <Download className="h-3 w-3" />
                                </a>
                                <button
                                  type="button"
                                  onClick={() => addReferenceUrl(url)}
                                  title="引用"
                                  className="rounded p-0.5 text-white hover:bg-white/20"
                                >
                                  <ImagePlus className="h-3 w-3" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ) : (
                  <div className="flex min-h-[280px] flex-1 flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-zinc-200 dark:border-zinc-800 text-center">
                    {historyLoading ? (
                      <>
                        <Loader2 className="h-8 w-8 animate-spin text-zinc-300 dark:text-zinc-700" />
                        <p className="text-xs text-zinc-400">
                          正在加载历史记录…
                        </p>
                      </>
                    ) : (
                      <>
                        <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500/15 to-fuchsia-500/10">
                          <Sparkles className="h-6 w-6 text-violet-500" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-sm font-medium text-zinc-700 dark:text-zinc-200">
                            开始生成
                          </p>
                          <p className="text-xs text-zinc-400">
                            选一个模板（可选），写下提示词，然后点「生成」
                          </p>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </main>
      </div>
      <SpecModal
        open={specOpen}
        template={
          orderContext
            ? {
                maskId: orderContext.template.id,
                name: orderContext.template.name,
                previewUrl: orderContext.template.cover ?? "",
                productTypeCode: orderContext.template.productTypeCode ?? null,
                allowedSizes: orderContext.template.allowedSizes ?? null,
                allowedAccessories:
                  orderContext.template.allowedAccessories ?? null,
              }
            : null
        }
        submitting={submittingOrder}
        onClose={() => {
          setSpecOpen(false);
          setOrderContext(null);
        }}
        onConfirm={(spec) => void handleConfirmOrder(spec)}
      />
      <ExtPickerModal
        open={picker === "images"}
        title="历史参考图"
        onClose={() => setPicker(null)}
      >
        {libraryImages.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-400">
            还没有历史参考图
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-3 sm:grid-cols-5">
            {libraryImages.map((item) => {
              const selected = refImages.includes(item.url);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    addReferenceUrl(item.url);
                    setPicker(null);
                  }}
                  className={cn(
                    "relative overflow-hidden rounded-lg border bg-zinc-100 transition-colors dark:bg-zinc-800",
                    selected
                      ? "border-violet-500 ring-2 ring-violet-500/30"
                      : "border-zinc-200 hover:border-violet-300 dark:border-zinc-800 dark:hover:border-violet-700"
                  )}
                >
                  {/* biome-ignore lint/performance/noImgElement: 外部 R2 公开域，next/image 无法优化 */}
                  <img
                    src={item.url}
                    alt="历史参考图"
                    loading="lazy"
                    className="aspect-square w-full object-cover"
                  />
                  {selected ? (
                    <span className="absolute left-1 top-1 rounded bg-violet-500 px-1 py-0.5 text-[8px] text-white">
                      已用
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        )}
      </ExtPickerModal>
      <ExtPickerModal
        open={picker === "prompts"}
        title="常用提示词"
        onClose={() => setPicker(null)}
      >
        {libraryPrompts.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-400">
            还没有保存的常用提示词
          </p>
        ) : (
          <div className="space-y-2">
            {libraryPrompts.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setPrompt(item.content);
                  setPicker(null);
                }}
                className="w-full rounded-lg border border-zinc-200 p-3 text-left transition-colors hover:border-violet-300 dark:border-zinc-800 dark:hover:border-violet-700"
              >
                <p className="text-xs font-medium">{item.title || "未命名"}</p>
                <p className="mt-1 line-clamp-3 text-[11px] text-zinc-500 dark:text-zinc-400">
                  {item.content}
                </p>
              </button>
            ))}
          </div>
        )}
      </ExtPickerModal>
      <ExtPickerModal
        open={picker === "history"}
        title="历史记录"
        onClose={() => setPicker(null)}
      >
        {historyItems.length === 0 ? (
          <p className="py-10 text-center text-xs text-zinc-400">
            {historyLoading ? "加载中…" : "还没有历史记录"}
          </p>
        ) : (
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
            {historyItems.map((item) => {
              const isCurrent = item.id.startsWith("current");
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveHistory(isCurrent ? null : item);
                    setPicker(null);
                    focusStage();
                  }}
                  className="overflow-hidden rounded-lg border border-zinc-200 bg-zinc-100 text-left transition-colors hover:border-violet-300 dark:border-zinc-800 dark:bg-zinc-800 dark:hover:border-violet-700"
                >
                  {item.urls[0] ? (
                    // biome-ignore lint/performance/noImgElement: 外部 R2 公开域，next/image 无法优化
                    <img
                      src={item.urls[0]}
                      alt={item.createdAtLabel}
                      loading="lazy"
                      className="aspect-square w-full object-contain"
                    />
                  ) : (
                    <span className="block aspect-square w-full" />
                  )}
                  <p className="truncate px-1.5 py-1 text-[9px] text-zinc-500 dark:text-zinc-400">
                    {isCurrent ? "当前结果" : item.createdAtLabel}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </ExtPickerModal>

      {/* 参考图放大预览（点缩略图打开，点背景 / Esc 关闭） */}
      {previewUrl ? (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/85 p-6 backdrop-blur-sm"
          onClick={() => setPreviewUrl(null)}
          onKeyDown={(event) => {
            if (
              event.key === "Escape" ||
              event.key === "Enter" ||
              event.key === " "
            ) {
              setPreviewUrl(null);
            }
          }}
        >
          <button
            type="button"
            onClick={() => setPreviewUrl(null)}
            aria-label="关闭预览"
            className="absolute right-4 top-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="h-5 w-5" />
          </button>
          {/* biome-ignore lint/performance/noImgElement: 动态参考图预览 */}
          <img
            src={previewUrl}
            alt="参考图预览"
            className="max-h-full max-w-full rounded-lg object-contain shadow-2xl"
          />
        </div>
      ) : null}
    </div>
  );
}
