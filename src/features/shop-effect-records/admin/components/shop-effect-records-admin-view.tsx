"use client";

/**
 * /admin/shop-effect-records —— 商城（Mooncada / Go）生图记录
 *
 * 2026-12-02 新增。工作室要「在这个项目里查询 / 下载商城的生图记录，不用去
 * 那个项目」。这一页**只读**：记录不落本站数据库，每次筛选 / 翻页都实时打
 * 对方的只读后台接口（server action → Go 服务）。
 *
 * - 列表：时间 / 用户 / 模板 / 状态 / 模型 / 提示词 / 结果图
 * - 展开行：参数详情 + 原图 + 结果图（预览 / 下载）
 * - 图片：一律走本站代理 `/api/admin/shop-effect-records/image`，
 *   浏览器不直接碰对方域名，下载也走同一条路由
 *
 * 配置没配好时页面会给出提示（只显示环境变量名，不显示值）。
 */

import {
  Alert,
  Image as AntImage,
  Button,
  DatePicker,
  Descriptions,
  Empty,
  Input,
  Select,
  Spin,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs, { type Dayjs } from "dayjs";
import { Download, RefreshCw, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  adminGetShopEffectRecordDetailAction,
  adminListShopEffectRecordsAction,
} from "@/features/shop-effect-records/admin/actions";
import type {
  ShopEffectDetailResult,
  ShopEffectErrorCode,
  ShopEffectListResult,
  ShopEffectRecord,
} from "@/features/shop-effect-records/lib/types";
import { Link } from "@/i18n/routing";

const STATUS_META: Record<string, { label: string; color: string }> = {
  pending: { label: "排队中", color: "default" },
  processing: { label: "处理中", color: "processing" },
  completed: { label: "已完成", color: "success" },
  failed: { label: "失败", color: "error" },
};

const STATUS_OPTIONS = [
  { value: "", label: "全部状态" },
  { value: "completed", label: "已完成" },
  { value: "processing", label: "处理中" },
  { value: "pending", label: "排队中" },
  { value: "failed", label: "失败" },
];

const ERROR_TEXT: Record<ShopEffectErrorCode, string> = {
  NOT_CONFIGURED: "商城后端还没配置",
  NO_PERMISSION: "商城后端拒绝了请求（token 不对或不是管理员）",
  INVALID_INPUT: "查询参数不合法",
  TIMEOUT: "商城后端响应超时",
  UPSTREAM_ERROR: "商城后端返回失败",
  BAD_RESPONSE: "商城后端返回的不是可识别的数据",
  INVALID_URL: "商城后端地址不合法",
  SAVE_FAILED: "保存失败",
  MIGRATION_MISSING: "数据库还没升级",
};

interface Filters {
  userId: string;
  username: string;
  maskId: string;
  status: string;
  keyword: string;
  range: [Dayjs, Dayjs] | null;
}

const EMPTY_FILTERS: Filters = {
  userId: "",
  username: "",
  maskId: "",
  status: "",
  keyword: "",
  range: null,
};

type DetailState =
  | { loading: true }
  | { loading: false; error: { code: ShopEffectErrorCode; message: string } }
  | { loading: false; data: ShopEffectDetailResult };

function formatTime(iso: string): string {
  if (!iso) return "—";
  const date = dayjs(iso);
  return date.isValid() ? date.format("YYYY-MM-DD HH:mm:ss") : iso;
}

function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return "—";
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)} s` : `${ms} ms`;
}

function downloadUrl(url: string): string {
  return url.includes("?") ? `${url}&download=1` : `${url}?download=1`;
}

function ImageTile({ url, label }: { url: string; label: string }) {
  return (
    <div className="flex w-[132px] flex-col gap-1">
      <AntImage
        src={url}
        alt={label}
        width={132}
        height={132}
        style={{ objectFit: "cover", borderRadius: 6 }}
        preview={{ mask: "预览" }}
      />
      <a
        href={downloadUrl(url)}
        className="inline-flex items-center gap-1 text-[11px] text-blue-600 hover:underline"
      >
        <Download className="h-3 w-3" />
        下载
      </a>
    </div>
  );
}

function RecordDetail({ state }: { state: DetailState }) {
  if (state.loading) {
    return (
      <div className="flex items-center justify-center gap-2 py-8 text-xs text-zinc-500">
        <Spin size="small" />
        加载详情…
      </div>
    );
  }
  if ("error" in state) {
    return (
      <Alert
        type="error"
        showIcon
        message={ERROR_TEXT[state.error.code] ?? "加载失败"}
        description={state.error.message}
      />
    );
  }

  const { record, group } = state.data;
  if (!record) {
    return <Empty description="这条记录在上游已经找不到了" />;
  }

  return (
    <div className="space-y-4 py-2">
      <Descriptions
        size="small"
        column={2}
        bordered
        items={[
          { key: "id", label: "记录 ID", children: record.id },
          { key: "batch", label: "批次", children: record.batchId || "—" },
          {
            key: "user",
            label: "用户",
            children: `${record.username} / ${record.userId}`,
          },
          {
            key: "mask",
            label: "模板",
            children: `${record.maskName} / ${record.maskId}`,
          },
          { key: "model", label: "模型", children: record.modelId || "—" },
          {
            key: "time",
            label: "生成耗时",
            children: formatDuration(record.generationTime),
          },
          { key: "seed", label: "种子", children: record.seed ?? "—" },
          { key: "api", label: "API 调用", children: record.apiCallCount },
          {
            key: "created",
            label: "创建时间",
            children: formatTime(record.createdAt),
          },
          {
            key: "updated",
            label: "更新时间",
            children: formatTime(record.updatedAt),
          },
          { key: "photoId", label: "原图 ID", children: record.photoId || "—" },
          {
            key: "slice",
            label: "切片",
            children: record.isSlice
              ? `子切片 · 父 ${record.parentId || "—"}（同组 ${record.sliceCount}）`
              : record.subEffectIds.length > 0
                ? `父记录 · ${record.subEffectIds.length} 个切片`
                : "—",
          },
          {
            key: "error",
            label: "错误",
            children:
              record.errorCode || record.errorMsg
                ? `${record.errorCode || "—"} ${record.errorMsg || ""}`
                : "—",
          },
          {
            key: "files",
            label: "文件 ID",
            children:
              record.effectFileIds.length > 0
                ? record.effectFileIds.join(", ")
                : "—",
          },
        ]}
      />

      <div>
        <div className="mb-1 text-xs font-medium text-zinc-500">提示词</div>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded border border-zinc-200 bg-zinc-50 p-2 text-xs dark:border-zinc-800 dark:bg-zinc-900">
          {record.promptUsed || "—"}
        </pre>
      </div>

      <div>
        <div className="mb-2 text-xs font-medium text-zinc-500">原图</div>
        {record.photoUrl ? (
          <ImageTile url={record.photoUrl} label="原图" />
        ) : (
          <span className="text-xs text-zinc-400">原图不可用</span>
        )}
      </div>

      <div>
        <div className="mb-2 text-xs font-medium text-zinc-500">
          结果图（{record.imageUrls.length}）
        </div>
        {record.imageUrls.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {record.imageUrls.map((url, index) => (
              <ImageTile key={url} url={url} label={`结果图 ${index + 1}`} />
            ))}
          </div>
        ) : (
          <span className="text-xs text-zinc-400">
            {record.status === "completed"
              ? "没有结果图地址"
              : "还没有生成完成"}
          </span>
        )}
      </div>

      {group.length > 1 ? (
        <div>
          <div className="mb-2 text-xs font-medium text-zinc-500">
            同组记录（{group.length}）
          </div>
          <div className="flex flex-wrap gap-3">
            {group.map((item) => (
              <div
                key={item.id}
                className="w-[148px] rounded border border-zinc-200 p-2 text-[11px] dark:border-zinc-800"
              >
                <div className="mb-1 truncate" title={item.id}>
                  {item.id === record.id ? "本条" : item.id}
                </div>
                {item.imageUrls[0] ? (
                  <ImageTile url={item.imageUrls[0]} label={item.id} />
                ) : (
                  <span className="text-zinc-400">无结果图</span>
                )}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ShopEffectRecordsAdminView() {
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [data, setData] = useState<ShopEffectListResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<{
    code: ShopEffectErrorCode;
    message: string;
  } | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [details, setDetails] = useState<Record<string, DetailState>>({});

  const load = useCallback(
    async (nextPage: number, nextPageSize: number, current: Filters) => {
      setLoading(true);
      setError(null);
      const range = current.range;
      const result = await adminListShopEffectRecordsAction({
        page: nextPage,
        pageSize: nextPageSize,
        userId: current.userId.trim() || undefined,
        username: current.username.trim() || undefined,
        maskId: current.maskId.trim() || undefined,
        status: current.status || undefined,
        keyword: current.keyword.trim() || undefined,
        from: range?.[0]?.toISOString(),
        to: range?.[1]?.toISOString(),
      });

      const output = result?.data;
      if (output?.ok) {
        setData(output.data);
        setPage(output.data.page);
        setPageSize(output.data.pageSize);
      } else if (output && !output.ok) {
        setError({ code: output.code, message: output.message });
      } else {
        setError({ code: "UPSTREAM_ERROR", message: "查询失败，请稍后重试" });
      }
      setLoading(false);
    },
    []
  );

  useEffect(() => {
    void load(1, 20, EMPTY_FILTERS);
  }, [load]);

  const loadDetail = useCallback(async (effectId: string) => {
    setDetails((prev) => ({ ...prev, [effectId]: { loading: true } }));
    const result = await adminGetShopEffectRecordDetailAction({ effectId });
    const output = result?.data;
    setDetails((prev) => ({
      ...prev,
      [effectId]: output?.ok
        ? { loading: false, data: output.data }
        : {
            loading: false,
            error: output
              ? { code: output.code, message: output.message }
              : { code: "UPSTREAM_ERROR", message: "详情加载失败" },
          },
    }));
  }, []);

  const columns = useMemo<ColumnsType<ShopEffectRecord>>(
    () => [
      {
        title: "时间",
        dataIndex: "createdAt",
        width: 160,
        render: (value: string) => formatTime(value),
      },
      {
        title: "用户",
        dataIndex: "username",
        width: 180,
        render: (_, record) => (
          <div className="leading-tight">
            <div>{record.username || "—"}</div>
            <div className="text-[11px] text-zinc-400">{record.userId}</div>
          </div>
        ),
      },
      {
        title: "模板",
        dataIndex: "maskName",
        width: 160,
        render: (_, record) => (
          <div className="leading-tight">
            <div>{record.maskName || "—"}</div>
            <div className="text-[11px] text-zinc-400">{record.maskId}</div>
          </div>
        ),
      },
      {
        title: "状态",
        dataIndex: "status",
        width: 100,
        render: (status: string) => {
          const meta = STATUS_META[status] ?? {
            label: status || "—",
            color: "default",
          };
          return <Tag color={meta.color}>{meta.label}</Tag>;
        },
      },
      {
        title: "模型",
        dataIndex: "modelId",
        width: 160,
        ellipsis: true,
      },
      {
        title: "提示词",
        dataIndex: "promptUsed",
        ellipsis: true,
      },
      {
        title: "结果图",
        dataIndex: "imageUrls",
        width: 110,
        render: (_, record) =>
          record.imageUrls[0] ? (
            <AntImage
              src={record.imageUrls[0]}
              alt="结果图"
              width={44}
              height={44}
              style={{ objectFit: "cover", borderRadius: 4 }}
              preview={{ mask: "预览" }}
            />
          ) : (
            <span className="text-xs text-zinc-400">—</span>
          ),
      },
      {
        title: "操作",
        key: "actions",
        width: 110,
        render: (_, record) => (
          <Button
            size="small"
            onClick={() => {
              const open = expandedKeys.includes(record.id);
              setExpandedKeys(
                open
                  ? expandedKeys.filter((key) => key !== record.id)
                  : [...expandedKeys, record.id]
              );
              if (!open) void loadDetail(record.id);
            }}
          >
            {expandedKeys.includes(record.id) ? "收起" : "查看详情"}
          </Button>
        ),
      },
    ],
    [expandedKeys, loadDetail]
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">生图记录</h1>
        <p className="text-xs text-zinc-500">
          来自商城后端（Mooncada）的 2D 生图记录 ——
          只查询和下载，不导入本站数据库。
        </p>
      </div>

      {error ? (
        error.code === "NOT_CONFIGURED" ? (
          <Alert
            type="warning"
            showIcon
            message="商城后端还没配置"
            description={
              <div className="space-y-1 text-xs">
                <p>
                  去后台「设置 → 商城接入」保存地址和 API Key（推荐，一次保存、
                  不用重新部署）；也可以走环境变量：
                </p>
                <p>
                  <code>SHOP_ADMIN_API_BASE</code> —— 商城后端地址（http/https）
                </p>
                <p>
                  <code>SHOP_ADMIN_SERVICE_KEY</code> —— 固定服务 API
                  Key（推荐）
                </p>
                <p>
                  <code>SHOP_ADMIN_TOKEN</code> —— 平台管理员
                  token（兼容旧接口）
                </p>
                <p className="text-zinc-500">
                  密钥只放在服务端，不会进浏览器。
                </p>
                <Link
                  href="/admin/shop-settings"
                  className="inline-block text-blue-600 hover:underline"
                >
                  去商城接入设置 →
                </Link>
              </div>
            }
          />
        ) : (
          <Alert
            type="error"
            showIcon
            message={ERROR_TEXT[error.code] ?? "查询失败"}
            description={error.message}
            action={
              <Button
                size="small"
                onClick={() => void load(page, pageSize, filters)}
              >
                重试
              </Button>
            }
          />
        )
      ) : null}

      <div className="flex flex-wrap items-end gap-2">
        <Input
          allowClear
          placeholder="用户 ID"
          value={filters.userId}
          onChange={(event) =>
            setFilters((prev) => ({ ...prev, userId: event.target.value }))
          }
          style={{ width: 160 }}
        />
        <Input
          allowClear
          placeholder="用户名"
          value={filters.username}
          onChange={(event) =>
            setFilters((prev) => ({ ...prev, username: event.target.value }))
          }
          style={{ width: 140 }}
        />
        <Input
          allowClear
          placeholder="模板 ID"
          value={filters.maskId}
          onChange={(event) =>
            setFilters((prev) => ({ ...prev, maskId: event.target.value }))
          }
          style={{ width: 180 }}
        />
        <Select
          value={filters.status}
          options={STATUS_OPTIONS}
          onChange={(value) =>
            setFilters((prev) => ({ ...prev, status: value }))
          }
          style={{ width: 120 }}
        />
        <Input
          allowClear
          placeholder="记录 ID / 提示词关键词"
          value={filters.keyword}
          onChange={(event) =>
            setFilters((prev) => ({ ...prev, keyword: event.target.value }))
          }
          style={{ width: 200 }}
        />
        <DatePicker.RangePicker
          showTime
          value={filters.range}
          onChange={(value) =>
            setFilters((prev) => ({
              ...prev,
              range: value?.[0] && value?.[1] ? [value[0], value[1]] : null,
            }))
          }
        />
        <Button
          type="primary"
          icon={<Search className="h-3.5 w-3.5" />}
          onClick={() => void load(1, pageSize, filters)}
        >
          查询
        </Button>
        <Button
          icon={<RefreshCw className="h-3.5 w-3.5" />}
          onClick={() => {
            setFilters(EMPTY_FILTERS);
            setExpandedKeys([]);
            void load(1, pageSize, EMPTY_FILTERS);
          }}
        >
          重置
        </Button>
      </div>

      <Table<ShopEffectRecord>
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={data?.records ?? []}
        scroll={{ x: 1100 }}
        locale={{
          emptyText: loading ? "加载中…" : <Empty description="没有记录" />,
        }}
        expandable={{
          expandedRowKeys: expandedKeys,
          onExpandedRowsChange: (keys) => setExpandedKeys(keys.map(String)),
          onExpand: (expanded, record) => {
            if (expanded) void loadDetail(record.id);
          },
          expandedRowRender: (record) => (
            <RecordDetail state={details[record.id] ?? { loading: true }} />
          ),
        }}
        pagination={{
          current: page,
          pageSize,
          total: data?.total ?? 0,
          showSizeChanger: true,
          pageSizeOptions: [10, 20, 50, 100],
          showTotal: (total) => `共 ${total} 条`,
          onChange: (nextPage, nextPageSize) => {
            void load(nextPage, nextPageSize, filters);
          },
        }}
      />
    </div>
  );
}
