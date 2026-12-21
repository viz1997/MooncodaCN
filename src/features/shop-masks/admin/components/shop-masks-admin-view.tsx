"use client";

/**
 * /admin/shop-masks —— 商城风格模板管理（Go 后端 `masks`）
 *
 * 2026-12-02 新增。对应商城后台「风格模板管理」那一页，在本站也能增删改：
 * 名称 / 提示词 / AI 配置（JSON）/ 缩略图 / 分类 / 价格 / 效果图规格 /
 * 状态。走对方固定服务 key 的 `mask/service/*` 接口。
 *
 * - 编辑就地展开，不开弹窗（工作室的口味）
 * - 没有配置「商城接入」时给出去设置页的入口
 */

import {
  Alert,
  Image as AntImage,
  App,
  Button,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { Copy, ExternalLink, Loader2, Plus, Save, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { ImageUploadInput } from "@/features/image-gen/admin/components/image-upload-input";
import {
  adminDeleteShopMaskAction,
  adminDuplicateShopMaskAction,
  adminListShopMasksAction,
  adminSaveShopMaskAction,
} from "@/features/shop-masks/admin/actions";
import {
  parseMaskConfigJson,
  stringifyMaskConfig,
} from "@/features/shop-masks/lib/normalize";
import {
  SHOP_MASK_EFFECT_SPECS,
  SHOP_MASK_STATUSES,
  type ShopMask,
  type ShopMaskEffectSpec,
  type ShopMaskStatus,
} from "@/features/shop-masks/lib/types";
import { Link } from "@/i18n/routing";

interface MaskFormState {
  id?: string;
  name: string;
  prompt: string;
  description: string;
  category: string;
  price: number;
  effectSpec: ShopMaskEffectSpec;
  status: ShopMaskStatus;
  thumbnailUrl: string;
  configText: string;
}

const EMPTY_FORM: MaskFormState = {
  name: "",
  prompt: "",
  description: "",
  category: "",
  price: 0,
  effectSpec: "1x1",
  status: "active",
  thumbnailUrl: "",
  configText: "",
};

export function ShopMasksAdminView() {
  const { message } = App.useApp();
  const [masks, setMasks] = useState<ShopMask[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState<MaskFormState | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await adminListShopMasksAction({});
    const output = result?.data;
    if (output?.ok) {
      setMasks(output.data);
    } else {
      setError(output?.message ?? "加载失败，请稍后重试");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => setForm({ ...EMPTY_FORM });

  const openEdit = (mask: ShopMask) =>
    setForm({
      id: mask.id,
      name: mask.name,
      prompt: mask.prompt,
      description: mask.description,
      category: mask.category,
      price: mask.price,
      effectSpec: mask.effectSpec,
      status: mask.status,
      thumbnailUrl: mask.thumbnailUrl,
      configText: stringifyMaskConfig(mask.config),
    });

  /** 一键复制 —— 新 id 由 Go 后端分配,复制完刷新列表 */
  const handleDuplicate = async (id: string) => {
    if (duplicatingId) return;
    setDuplicatingId(id);
    try {
      const result = await adminDuplicateShopMaskAction({ id });
      const output = result?.data;
      if (output?.ok) {
        message.success("已复制风格模板");
        await load();
      } else {
        message.error(output?.message ?? "复制失败");
      }
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleSave = async () => {
    if (!form) return;
    if (!form.name.trim() || !form.prompt.trim()) {
      message.error("名称和提示词必填");
      return;
    }
    const config = parseMaskConfigJson(form.configText);
    if (config === undefined) {
      message.error("AI 配置必须是合法的 JSON 对象（留空表示不配）");
      return;
    }

    setSaving(true);
    try {
      const result = await adminSaveShopMaskAction({
        id: form.id,
        name: form.name,
        prompt: form.prompt,
        description: form.description,
        category: form.category,
        price: form.price,
        effectSpec: form.effectSpec,
        status: form.status,
        thumbnailUrl: form.thumbnailUrl,
        config,
      });
      const output = result?.data;
      if (output?.ok) {
        message.success(form.id ? "已保存" : "已新增");
        setForm(null);
        await load();
      } else {
        message.error(output?.message ?? "保存失败");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    const result = await adminDeleteShopMaskAction({ id });
    const output = result?.data;
    if (output?.ok) {
      message.success("已删除");
      await load();
    } else {
      message.error(output?.message ?? "删除失败");
    }
  };

  const columns: ColumnsType<ShopMask> = [
    {
      title: "缩略图",
      dataIndex: "thumbnailUrl",
      width: 80,
      render: (url: string) =>
        url ? (
          <AntImage
            src={url}
            alt="缩略图"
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
      title: "名称",
      dataIndex: "name",
      render: (_, record) => (
        <div className="leading-tight">
          <div>{record.name || "—"}</div>
          {record.description ? (
            <div className="line-clamp-1 text-[11px] text-zinc-400">
              {record.description}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      title: "规格",
      dataIndex: "effectSpec",
      width: 80,
      render: (spec: string) => <Tag>{spec}</Tag>,
    },
    {
      title: "分类",
      dataIndex: "category",
      width: 120,
      render: (value: string) => value || "—",
    },
    {
      title: "价格",
      dataIndex: "price",
      width: 90,
      render: (value: number) => (value > 0 ? `¥${value}` : "—"),
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (status: string) => (
        <Tag color={status === "active" ? "green" : "default"}>
          {status === "active" ? "上架" : "下架"}
        </Tag>
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 190,
      render: (_, record) => (
        <div className="flex items-center gap-2">
          <Button
            size="small"
            type="text"
            onClick={() => handleDuplicate(record.id)}
            loading={duplicatingId === record.id}
            aria-label="复制风格模板"
            icon={<Copy className="h-3.5 w-3.5" />}
          />
          <Button size="small" onClick={() => openEdit(record)}>
            编辑
          </Button>
          <Popconfirm
            title="删除这个风格模板？"
            okText="删除"
            cancelText="取消"
            onConfirm={() => void handleDelete(record.id)}
          >
            <Button size="small" danger icon={<Trash2 className="h-3 w-3" />}>
              删除
            </Button>
          </Popconfirm>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg font-semibold">商城风格模板</h1>
        <p className="text-xs text-zinc-500">
          对应商城后端（Mooncada / Go）的「风格模板管理」—— 名称 / 提示词 / AI
          配置 / 缩略图 / 分类 / 价格 / 效果图规格 / 状态。
        </p>
      </div>

      {error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            error.includes("商城接入") ? (
              <Link
                href="/admin/shop-settings"
                className="inline-flex items-center gap-1 text-blue-600 hover:underline"
              >
                去商城接入设置
                <ExternalLink className="h-3 w-3" />
              </Link>
            ) : (
              <Button size="small" onClick={() => void load()}>
                重试
              </Button>
            )
          }
        />
      ) : null}

      <div className="flex items-center gap-2">
        <Button
          type="primary"
          icon={<Plus className="h-3.5 w-3.5" />}
          onClick={openCreate}
        >
          新增风格模板
        </Button>
        <Button onClick={() => void load()} loading={loading}>
          刷新
        </Button>
        {loading && masks.length === 0 ? (
          <span className="flex items-center gap-1 text-xs text-zinc-500">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            加载中…
          </span>
        ) : null}
      </div>

      {form ? (
        <div className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
          <div className="text-sm font-medium">
            {form.id ? "编辑风格模板" : "新增风格模板"}
          </div>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1">
              <span className="text-xs text-zinc-500">名称（必填）</span>
              <Input
                value={form.name}
                onChange={(event) =>
                  setForm({ ...form, name: event.target.value })
                }
                placeholder="例如：复古胶片"
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-zinc-500">分类</span>
              <Input
                value={form.category}
                onChange={(event) =>
                  setForm({ ...form, category: event.target.value })
                }
                placeholder="例如：写真"
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-zinc-500">价格</span>
              <InputNumber
                className="w-full"
                min={0}
                value={form.price}
                onChange={(value) =>
                  setForm({ ...form, price: Number(value ?? 0) })
                }
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-zinc-500">效果图规格</span>
              <Select
                className="w-full"
                value={form.effectSpec}
                onChange={(value) => setForm({ ...form, effectSpec: value })}
                options={SHOP_MASK_EFFECT_SPECS.map((spec) => ({
                  value: spec,
                  label: spec,
                }))}
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-zinc-500">状态</span>
              <Select
                className="w-full"
                value={form.status}
                onChange={(value) => setForm({ ...form, status: value })}
                options={SHOP_MASK_STATUSES.map((status) => ({
                  value: status,
                  label: status === "active" ? "上架" : "下架",
                }))}
              />
            </div>
            <div className="space-y-1">
              <span className="text-xs text-zinc-500">描述</span>
              <Input
                value={form.description}
                onChange={(event) =>
                  setForm({ ...form, description: event.target.value })
                }
              />
            </div>
          </div>

          <div className="space-y-1">
            <span className="text-xs text-zinc-500">提示词（必填）</span>
            <Input.TextArea
              rows={4}
              value={form.prompt}
              onChange={(event) =>
                setForm({ ...form, prompt: event.target.value })
              }
              placeholder="AI 提示词"
            />
          </div>

          <div className="space-y-1">
            <span className="text-xs text-zinc-500">缩略图</span>
            <ImageUploadInput
              value={form.thumbnailUrl}
              onChange={(value) => setForm({ ...form, thumbnailUrl: value })}
              label="风格模板缩略图"
            />
          </div>

          <div className="space-y-1">
            <span className="text-xs text-zinc-500">AI 配置（JSON，可选）</span>
            <Input.TextArea
              rows={4}
              value={form.configText}
              onChange={(event) =>
                setForm({ ...form, configText: event.target.value })
              }
              placeholder='例如 {"model":"…","style":"…"}；留空表示不配'
            />
          </div>

          <div className="flex items-center gap-2">
            <Button
              type="primary"
              icon={<Save className="h-3.5 w-3.5" />}
              loading={saving}
              onClick={() => void handleSave()}
            >
              保存
            </Button>
            <Button onClick={() => setForm(null)}>取消</Button>
          </div>
        </div>
      ) : null}

      <Table<ShopMask>
        rowKey="id"
        size="small"
        loading={loading}
        columns={columns}
        dataSource={masks}
        pagination={{ pageSize: 20, showSizeChanger: false }}
        locale={{ emptyText: loading ? "加载中…" : "还没有风格模板" }}
      />
    </div>
  );
}
