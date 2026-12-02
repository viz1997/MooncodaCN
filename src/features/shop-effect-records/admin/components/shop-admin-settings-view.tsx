"use client";

/**
 * /admin/shop-settings —— 商城接入设置
 *
 * 2026-12-02 新增。工作室不想每次去浏览器里翻 token —— 在这里**保存一次**
 * 就行：地址和 token 存本站 `shop_admin_setting` 表，改完即时生效，
 * 不用重新部署。
 *
 * - 当前生效值这一块只显示**来源**和**掩码**，token 原文永远不回浏览器
 * - 回退链：DB 这一行 → 环境变量 → 未配置
 * - 「删除后台配置」= 删掉两行 ⇒ 回退环境变量
 * - 配置界面在页面上直接处理，不开弹窗（工作室的口味）
 */

import { Alert, App, Button, Checkbox, Input, Popconfirm, Tag } from "antd";
import { ExternalLink, Loader2, Plug, RefreshCw, Save } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import {
  adminDeleteShopAdminSettingsAction,
  adminGetShopAdminSettingsAction,
  adminSaveShopAdminSettingsAction,
} from "@/features/shop-effect-records/admin/actions";
import type { ShopAdminSettingsView as ShopAdminSettingsViewModel } from "@/features/shop-effect-records/admin/types";
import { Link } from "@/i18n/routing";

function sourceLabel(source: "db" | "env" | "none"): string {
  if (source === "db") return "后台设置（数据库）";
  if (source === "env") return "环境变量";
  return "未配置";
}

function sourceColor(source: "db" | "env" | "none"): string {
  if (source === "db") return "green";
  if (source === "env") return "blue";
  return "default";
}

export function ShopAdminSettingsView() {
  const { message } = App.useApp();
  const [view, setView] = useState<ShopAdminSettingsViewModel | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [apiBase, setApiBase] = useState("");
  const [serviceKey, setServiceKey] = useState("");
  const [clearServiceKey, setClearServiceKey] = useState(false);
  const [adminToken, setAdminToken] = useState("");
  const [clearAdminToken, setClearAdminToken] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const result = await adminGetShopAdminSettingsAction({});
    const output = result?.data;
    if (output?.ok) {
      setView(output.data);
      setApiBase(output.data.apiBase);
      setServiceKey("");
      setClearServiceKey(false);
      setAdminToken("");
      setClearAdminToken(false);
    } else if (output && !output.ok) {
      setError(output.message);
    } else {
      setError("读取设置失败，请稍后重试");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const result = await adminSaveShopAdminSettingsAction({
        apiBase,
        serviceKey: serviceKey.trim() || undefined,
        clearServiceKey,
        adminToken: adminToken.trim() || undefined,
        clearAdminToken,
      });
      const output = result?.data;
      if (output?.ok) {
        message.success("已保存，立即生效");
        await load();
      } else {
        message.error(output?.message ?? "保存失败");
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    const result = await adminDeleteShopAdminSettingsAction({});
    const output = result?.data;
    if (output?.ok) {
      message.success("已删除后台配置，回退环境变量");
      await load();
    } else {
      message.error(output?.message ?? "删除失败");
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <div>
        <h1 className="flex items-center gap-2 text-lg font-semibold">
          <Plug className="h-4 w-4" />
          商城接入
        </h1>
        <p className="text-xs text-zinc-500">
          本站「生图记录」要实时查询商城后端（Mooncada / Go）的只读接口。 地址和
          API Key（固定服务
          key，不会过期）**保存一次**即可，改完即时生效，不用重新部署。
        </p>
        <p className="mt-1 text-xs text-zinc-500">
          <Link
            href="/admin/shop-effect-records"
            className="inline-flex items-center gap-1 text-blue-600 hover:underline"
          >
            去看生图记录
            <ExternalLink className="h-3 w-3" />
          </Link>
        </p>
      </div>

      {error ? (
        <Alert type="error" showIcon message={error} />
      ) : loading && !view ? (
        <div className="flex items-center gap-2 text-xs text-zinc-500">
          <Loader2 className="h-4 w-4 animate-spin" />
          加载中…
        </div>
      ) : (
        (() => {
          if (!view) return null;
          return (
            <div className="space-y-4">
              {view.migrationMissing ? (
                <Alert
                  type="warning"
                  showIcon
                  message="数据库还没升级"
                  description={
                    <span>
                      先跑一次迁移脚本：
                      <code className="mx-1">
                        pnpm migrate:apply-shop-admin-setting
                      </code>
                    </span>
                  }
                />
              ) : null}
              {view.readFailed ? (
                <Alert
                  type="warning"
                  showIcon
                  message="读取数据库设置失败，当前按环境变量兜底"
                />
              ) : null}
              {view.issue ? (
                <Alert type="info" showIcon message={view.issue} />
              ) : null}

              <div className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="mb-3 text-sm font-medium">当前生效值</div>
                <div className="space-y-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">
                      后端地址
                    </span>
                    <span className="break-all">
                      {view.apiBase || "未配置"}
                    </span>
                    <Tag color={sourceColor(view.apiBaseSource)}>
                      {sourceLabel(view.apiBaseSource)}
                    </Tag>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">API Key</span>
                    <span>
                      {view.hasServiceKey
                        ? `已配置（${view.serviceKeyHint}）`
                        : "未配置"}
                    </span>
                    <Tag color={sourceColor(view.serviceKeySource)}>
                      {sourceLabel(view.serviceKeySource)}
                    </Tag>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">
                      管理员 token
                    </span>
                    <span>
                      {view.hasToken ? `已配置（${view.tokenHint}）` : "未配置"}
                    </span>
                    <Tag color={sourceColor(view.adminTokenSource)}>
                      {sourceLabel(view.adminTokenSource)}
                    </Tag>
                    {view.hasToken ? (
                      <span className="text-zinc-400">
                        （兼容旧接口，API Key 配了就优先用 API Key）
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-zinc-500">
                    <span className="w-20 shrink-0">环境变量兜底</span>
                    <span>
                      SHOP_ADMIN_API_BASE：
                      {view.envApiBaseConfigured ? "已配置" : "未配置"}
                    </span>
                    <span>
                      SHOP_ADMIN_SERVICE_KEY：
                      {view.envServiceKeyConfigured ? "已配置" : "未配置"}
                    </span>
                    <span>
                      SHOP_ADMIN_TOKEN：
                      {view.envTokenConfigured ? "已配置" : "未配置"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-20 shrink-0 text-zinc-500">状态</span>
                    {view.configured ? (
                      <Tag color="green">可用</Tag>
                    ) : (
                      <Tag color="red">不可用</Tag>
                    )}
                  </div>
                </div>
                <div className="mt-3">
                  <Button
                    size="small"
                    icon={<RefreshCw className="h-3 w-3" />}
                    onClick={() => void load()}
                    loading={loading}
                  >
                    刷新
                  </Button>
                </div>
              </div>

              <div className="space-y-3 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
                <div className="text-sm font-medium">修改设置</div>
                <div className="space-y-1">
                  <label
                    htmlFor="shop-api-base"
                    className="text-xs text-zinc-500"
                  >
                    商城后端地址
                  </label>
                  <Input
                    id="shop-api-base"
                    value={apiBase}
                    onChange={(event) => setApiBase(event.target.value)}
                    placeholder="https://example.com/figcloud/api（有子路径一起带上）"
                  />
                  <p className="text-[11px] text-zinc-400">
                    只接受 http / https；留空 = 明确关掉（不回退环境变量）。
                    想回退环境变量请点下面的「删除后台配置」。
                  </p>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="shop-service-key"
                    className="text-xs text-zinc-500"
                  >
                    API Key（推荐）
                  </label>
                  <Input.Password
                    id="shop-service-key"
                    value={serviceKey}
                    onChange={(event) => setServiceKey(event.target.value)}
                    placeholder="留空 = 保持已保存的 API Key"
                    autoComplete="off"
                  />
                  <p className="text-[11px] text-zinc-400">
                    商城后端固定配置的服务
                    key（`X-Effect-Service-Key`），不会过期。
                    只在服务端使用，不会回显原文。
                  </p>
                  <Checkbox
                    checked={clearServiceKey}
                    onChange={(event) =>
                      setClearServiceKey(event.target.checked)
                    }
                  >
                    清除已保存的 API Key
                  </Checkbox>
                </div>
                <div className="space-y-1">
                  <label
                    htmlFor="shop-admin-token"
                    className="text-xs text-zinc-500"
                  >
                    平台管理员 token（兼容旧接口，可选）
                  </label>
                  <Input.Password
                    id="shop-admin-token"
                    value={adminToken}
                    onChange={(event) => setAdminToken(event.target.value)}
                    placeholder="留空 = 保持已保存的 token"
                    autoComplete="off"
                  />
                  <p className="text-[11px] text-zinc-400">
                    只有商城后端还没升级到服务 key 时才需要填；API Key
                    配了就优先用 API Key。
                  </p>
                  <Checkbox
                    checked={clearAdminToken}
                    onChange={(event) =>
                      setClearAdminToken(event.target.checked)
                    }
                  >
                    清除已保存的 token
                  </Checkbox>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="primary"
                    icon={<Save className="h-3.5 w-3.5" />}
                    loading={saving}
                    onClick={() => void handleSave()}
                  >
                    保存
                  </Button>
                  <Popconfirm
                    title="删除后台配置并回退环境变量？"
                    description="会删掉数据库里的地址、API Key、管理员 token。"
                    okText="删除"
                    cancelText="取消"
                    onConfirm={() => void handleDelete()}
                  >
                    <Button danger>删除后台配置</Button>
                  </Popconfirm>
                </div>
              </div>
            </div>
          );
        })()
      )}
    </div>
  );
}
