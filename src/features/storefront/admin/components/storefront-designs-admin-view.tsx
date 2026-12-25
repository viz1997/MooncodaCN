"use client";

/**
 * 商城「设计级」资料后台 —— `/admin/storefront-designs`(2026-12-08)
 *
 * 工作室报的「商城产品没有使用后台管理的对应商品」。根因:后台一直只管
 * **6 个型号**,商城卖的是 **12 件设计**;型号级的资料盖到设计级上会把 4 件
 * 设计变成同一张图 / 同一段文案,所以 `applyCatalogConfig()` **刻意不盖**
 * 标题 / 描述 / 封面 —— 工作室在后台改了型号的封面,商城那几件设计纹丝不动。
 *
 * 这一页补的就是那一层:**按 handle 改每一件设计自己的资料**。
 *
 * ## 一行 = 一件设计
 *
 * 商城那 12 件设计(4 钥匙扣 + 4 手办 + 4 冰箱贴)—— 每件一行。
 *
 * ## 就地展开,不开弹窗
 *
 * 工作室的口味(跟优惠码后台 / 淘宝链接后台 / 发货台一个路子):配置界面在
 * 页面上直接处理,不要弹窗挡住别的内容。
 *
 * ## 空 = 用代码默认
 *
 * 表单里那几栏填的是**覆盖值** —— 留空 = 不覆盖(商城显示 `mock-catalog.ts`
 * 的代码默认)。每一栏的 placeholder 就是代码默认值,填之前就知道「不填会
 * 显示什么」。
 */

import {
  App,
  Button,
  Dropdown,
  Form,
  Input,
  InputNumber,
  Popconfirm,
  Select,
  Switch,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import {
  Check,
  Copy,
  LayoutGrid,
  Pencil,
  RotateCcw,
  Search,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { useCallback, useEffect, useMemo, useState } from "react";

import { listProductEffectsAdminAction } from "@/features/image-gen/admin/actions";
import { ImageUploadInput } from "@/features/image-gen/admin/components/image-upload-input";
import { DesignImagesInput } from "@/features/storefront/admin/components/design-images-input";
import { DesignSkuSection } from "@/features/storefront/admin/components/design-sku-section";
import { DesignDetailBlocksInput } from "@/features/storefront/admin/components/detail-blocks-input";
import {
  adminCopyStorefrontDesignAction,
  adminListStorefrontDesignsAction,
  adminResetStorefrontDesignAction,
  adminSaveStorefrontDesignAction,
} from "@/features/storefront/admin/design-actions";
import {
  type AdminDesignRow,
  DESIGN_ERROR_TEXT_KEYS,
} from "@/features/storefront/admin/design-types";

/* -------------------------------------------------------------------------- */
/*  表单形状                                                                    */
/* -------------------------------------------------------------------------- */

/** 一行展开区里的表单值(空串 / 空 = 不覆盖,用代码默认) */
type DesignFormValues = {
  title?: string;
  titleEn?: string;
  subtitle?: string;
  subtitleEn?: string;
  description?: string;
  thumbnail?: string;
  coverUrl?: string;
  /** 详情图（多张，顺序即展示顺序） */
  images?: string[];
  /** 商品详情图文块（2026-12-25）—— 图片 + 标题 + 描述，顺序即详情页展示顺序 */
  detailBlocks?: {
    image?: string | null;
    title?: string | null;
    description?: string | null;
  }[];
  badge?: string;
  leadTimeDays?: number | null;
  sortOrder?: number | null;
  /** 生图定制用的默认效果模板（productEffect.id = maskId）—— 空 = 不指定 */
  maskId?: string | null;
  /**
   * 这件商品自己的风格列表（2026-12-09，自由填写）
   *
   * 风格名 / 加价自己填；`id` 是稳定标识（新增行时生成）。
   * 空数组 = 用全局默认风格列表。
   */
  styles?: {
    id?: string | undefined;
    name?: string | null | undefined;
    nameEn?: string | null | undefined;
    /** 加价（元）—— 提交时换算成分 */
    surchargeYuan?: number | null | undefined;
    maskId?: string | null | undefined;
    /**
     * 类型归属（2026-12-22）—— `single` / `couple` / `human_pet` / `pet_only`
     *
     * 手办商品里「类型」是商品内的选择项 —— 前端按这一维把风格分组。
     * 表单里**原样带回**(隐藏字段),保存一次不会把分组抹平。
     */
    figureType?: string | null | undefined;
  }[];
  /** 下架开关 */
  hidden?: boolean;
};

/** 效果模板下拉选项 */
interface MaskOption {
  label: string;
  value: string;
}

/* -------------------------------------------------------------------------- */
/*  主组件                                                                      */
/* -------------------------------------------------------------------------- */

export function StorefrontDesignsAdminView() {
  const t = useTranslations("AdminStorefrontDesigns");
  const locale = useLocale();
  const { message } = App.useApp();

  const [rows, setRows] = useState<AdminDesignRow[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  /** 展开着的那一行(handle)—— null = 都没展开 */
  const [expandedKey, setExpandedKey] = useState<string | null>(null);

  /** 搜索 / 状态筛选（对齐商品后台的成熟范式） */
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState<"all" | "active" | "hidden">(
    "all"
  );

  /** 效果模板下拉（生图定制用）—— 读一次，所有行共用 */
  const [maskOptions, setMaskOptions] = useState<MaskOption[]>([]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await listProductEffectsAdminAction();
        const effects = res?.data?.effects ?? [];
        if (cancelled) return;
        setMaskOptions(
          effects
            .filter(
              (effect) =>
                effect.status === "active" &&
                typeof effect.maskId === "string" &&
                effect.maskId.length > 0
            )
            .map((effect) => ({
              label: `${effect.name} (${effect.maskId})`,
              value: effect.maskId,
            }))
        );
      } catch {
        // 读不到只是下拉空着，不影响本页其它功能
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  /* ---------------------------------------------------------------- 读 ---- */

  const load = useCallback(async () => {
    try {
      const res = await adminListStorefrontDesignsAction();
      const data = res?.data;
      if (data?.ok === true) {
        setRows(data.rows);
        setLoadError(null);
        return;
      }
      if (data?.ok === false) {
        setLoadError(t(DESIGN_ERROR_TEXT_KEYS[data.code]));
        return;
      }
    } catch {
      setLoadError(t("messages.loadFailed"));
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  /* ---------------------------------------------------------------- 写 ---- */

  const { execute: reset, isPending: isResetting } = useAction(
    adminResetStorefrontDesignAction,
    {
      onSuccess: ({ data }) => {
        if (data?.ok === false) {
          message.error(t(DESIGN_ERROR_TEXT_KEYS[data.code]));
          return;
        }
        message.success(t("messages.resetSuccess"));
        setExpandedKey(null);
        void load();
      },
      onError: ({ error }) => {
        message.error(error.serverError ?? t("errors.SAVE_FAILED"));
      },
    }
  );

  const { execute: copyDesign, isPending: isCopying } = useAction(
    adminCopyStorefrontDesignAction,
    {
      onSuccess: ({ data }) => {
        if (data?.ok === false) {
          message.error(t(DESIGN_ERROR_TEXT_KEYS[data.code]));
          return;
        }
        message.success(t("messages.copySuccess"));
        void load();
      },
      onError: ({ error }) => {
        message.error(error.serverError ?? t("errors.SAVE_FAILED"));
      },
    }
  );

  /* ------------------------------------------------------------ 派生数据 -- */

  /** 覆盖了几件(表里有行的)—— 页头那句话用 */
  const overriddenCount = useMemo(
    () => (rows ?? []).filter((row) => row.hasOverride).length,
    [rows]
  );

  /** 搜索 + 状态筛选后的行 */
  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rows ?? []).filter((row) => {
      const matchSearch =
        !q ||
        row.title.toLowerCase().includes(q) ||
        row.titleEn.toLowerCase().includes(q) ||
        row.handle.toLowerCase().includes(q) ||
        row.typeLabel.toLowerCase().includes(q) ||
        row.typeLabelEn.toLowerCase().includes(q);
      const matchStatus =
        filterStatus === "all" ||
        (filterStatus === "active" ? row.isActive : !row.isActive);
      return matchSearch && matchStatus;
    });
  }, [rows, search, filterStatus]);

  /** 统计卡 */
  const stats = useMemo(() => {
    const list = rows ?? [];
    return {
      total: list.length,
      active: list.filter((row) => row.isActive).length,
      hidden: list.filter((row) => !row.isActive).length,
      overridden: list.filter((row) => row.hasOverride).length,
    };
  }, [rows]);

  const columns: ColumnsType<AdminDesignRow> = useMemo(
    () => [
      {
        title: t("table.design"),
        key: "design",
        render: (_, row) => (
          <div className="min-w-0">
            <p className="truncate text-xs font-medium">
              {locale === "en" ? row.titleEn : row.title}
            </p>
            <p className="truncate text-[11px] text-muted-foreground">
              {locale === "en" ? row.typeLabelEn : row.typeLabel} ·{" "}
              {locale === "en" ? row.seriesNameEn : row.seriesName}
            </p>
            <p className="truncate font-mono text-[10px] text-muted-foreground/80">
              {row.handle}
            </p>
          </div>
        ),
      },
      {
        title: t("table.thumbnail"),
        key: "thumbnail",
        width: 96,
        render: (_, row) =>
          row.thumbnail ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={row.thumbnail}
              alt={row.title}
              className="h-12 w-12 rounded border object-cover"
            />
          ) : (
            <Tag bordered={false}>—</Tag>
          ),
      },
      {
        title: t("table.status"),
        key: "status",
        width: 170,
        render: (_, row) => {
          const tags: React.ReactNode[] = [];
          tags.push(
            row.isActive ? (
              <Tag key="active" color="green" bordered={false}>
                {t("status.active")}
              </Tag>
            ) : (
              <Tag key="hidden" color="red" bordered={false}>
                {t("status.hidden")}
              </Tag>
            )
          );
          if (row.hasOverride) {
            tags.push(
              <Tag key="override" color="blue" bordered={false}>
                {t("status.overrideCount", { count: row.overriddenFieldCount })}
              </Tag>
            );
          } else {
            tags.push(
              <Tag key="default" bordered={false}>
                {t("status.default")}
              </Tag>
            );
          }
          return <div className="flex flex-wrap gap-1">{tags}</div>;
        },
      },
      {
        title: t("table.updatedAt"),
        key: "updatedAt",
        width: 150,
        render: (_, row) => (
          <span className="font-mono text-[11px] text-muted-foreground">
            {row.updatedAt ? formatDate(row.updatedAt, locale) : "—"}
          </span>
        ),
      },
      {
        title: t("table.actions"),
        key: "actions",
        width: 260,
        render: (_, row) => (
          <div className="flex items-center gap-1">
            <Button
              size="small"
              type="text"
              icon={<Pencil className="h-3.5 w-3.5" />}
              onClick={() =>
                setExpandedKey((current) =>
                  current === row.handle ? null : row.handle
                )
              }
            >
              {t("actions.edit")}
            </Button>
            {row.hasOverride ? (
              <Dropdown
                trigger={["click"]}
                menu={{
                  items: (rows ?? [])
                    .filter((r) => r.handle !== row.handle)
                    .map((r) => ({
                      key: r.handle,
                      label: `${r.title} (${r.handle})`,
                    })),
                  onClick: ({ key }) =>
                    copyDesign({ fromHandle: row.handle, toHandle: key }),
                }}
              >
                <Button
                  size="small"
                  type="text"
                  loading={isCopying}
                  icon={<Copy className="h-3.5 w-3.5" />}
                >
                  {t("actions.copyTo")}
                </Button>
              </Dropdown>
            ) : null}
            {row.hasOverride ? (
              <Popconfirm
                title={t("actions.resetConfirm")}
                okText={t("actions.edit")}
                cancelText={t("form.cancel")}
                onConfirm={() => reset({ handle: row.handle })}
              >
                <Button
                  size="small"
                  type="text"
                  danger
                  loading={isResetting}
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                >
                  {t("actions.reset")}
                </Button>
              </Popconfirm>
            ) : null}
          </div>
        ),
      },
    ],
    [copyDesign, isCopying, isResetting, locale, reset, rows, t]
  );

  /* ------------------------------------------------------------ 渲染 ------ */

  const statusFilters: {
    key: "all" | "active" | "hidden";
    label: string;
  }[] = [
    { key: "all", label: "全部" },
    { key: "active", label: t("status.active") },
    { key: "hidden", label: t("status.hidden") },
  ];

  if (loadError) {
    return (
      <div className="rounded-lg border border-destructive/40 bg-destructive/5 p-6 text-sm">
        {loadError}
      </div>
    );
  }

  if (rows === null) {
    return (
      <div className="flex items-center gap-2 p-8 text-sm text-muted-foreground">
        <RotateCcw className="h-4 w-4 animate-spin" />
        {t("messages.loading")}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 页头 */}
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <LayoutGrid className="h-5 w-5 text-blue-600" />
          {t("title")}
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">{t("subtitle")}</p>
      </div>

      {/* 这一层跟型号级是什么关系 —— 摆在前头 */}
      <section className="rounded-lg border border-blue-500/40 bg-blue-500/5 p-4">
        <h3 className="mb-1 text-sm font-semibold text-blue-800">
          {t("notice.title")}
        </h3>
        <p className="text-xs leading-relaxed text-blue-800/90">
          {t("notice.detail")}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-blue-800/90">
          {t("notice.detail2")}
        </p>
      </section>

      {/* 搜索 / 筛选 / 统计 —— 对齐商品后台的成熟范式 */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <Input
            allowClear
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="搜索设计名称 / handle / 型号…"
            prefix={<Search className="h-4 w-4 text-muted-foreground" />}
            className="max-w-md"
          />
          <div className="flex items-center gap-1">
            {statusFilters.map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setFilterStatus(option.key)}
                className={
                  filterStatus === option.key
                    ? "rounded-full border border-foreground bg-foreground px-2.5 py-1 text-xs text-background"
                    : "rounded-full border px-2.5 py-1 text-xs hover:bg-muted"
                }
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        <Button
          icon={<RotateCcw className="h-4 w-4" />}
          onClick={() => void load()}
        >
          刷新
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-lg border bg-card p-3 shadow-sm">
          <p className="text-[10px] text-muted-foreground">设计总数</p>
          <p className="text-xl font-bold">{stats.total}</p>
        </div>
        <div className="rounded-lg border bg-card p-3 shadow-sm">
          <p className="text-[10px] text-muted-foreground">上架中</p>
          <p className="text-xl font-bold text-emerald-600">{stats.active}</p>
        </div>
        <div className="rounded-lg border bg-card p-3 shadow-sm">
          <p className="text-[10px] text-muted-foreground">下架</p>
          <p className="text-xl font-bold text-zinc-600">{stats.hidden}</p>
        </div>
        <div className="rounded-lg border bg-card p-3 shadow-sm">
          <p className="text-[10px] text-muted-foreground">已在后台覆盖</p>
          <p className="text-xl font-bold text-blue-600">{stats.overridden}</p>
        </div>
      </div>

      {/* 列表 */}
      <section className="rounded-lg border bg-card p-4 shadow-sm">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">{t("list.title")}</h3>
          <p className="text-[11px] text-muted-foreground">
            {t("list.summary", {
              count: overriddenCount,
              total: rows.length,
            })}
          </p>
        </div>

        <Table<AdminDesignRow>
          size="small"
          rowKey="handle"
          columns={columns}
          dataSource={filteredRows}
          pagination={false}
          locale={{ emptyText: t("messages.empty") }}
          expandable={{
            expandedRowKeys: expandedKey ? [expandedKey] : [],
            onExpand: (expanded) => {
              setExpandedKey(expanded ? String(expanded) : null);
            },
            expandedRowRender: (row) => (
              <DesignRowForm
                key={row.handle}
                row={row}
                maskOptions={maskOptions}
                onSaved={() => {
                  setExpandedKey(null);
                  void load();
                }}
                onCancel={() => setExpandedKey(null)}
              />
            ),
          }}
        />

        <p className="mt-3 flex items-center gap-1 text-[11px] text-muted-foreground">
          <Check className="h-3 w-3 text-emerald-600" />
          {t("messages.instantEffect")}
        </p>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  一行的编辑表单(展开区里)                                                    */
/* -------------------------------------------------------------------------- */

function DesignRowForm(props: {
  row: AdminDesignRow;
  maskOptions: MaskOption[];
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { row, maskOptions, onSaved, onCancel } = props;
  const t = useTranslations("AdminStorefrontDesigns");
  const { message } = App.useApp();
  const [form] = Form.useForm<DesignFormValues>();

  const { execute: save, isPending } = useAction(
    adminSaveStorefrontDesignAction,
    {
      onSuccess: ({ data }) => {
        if (data?.ok === false) {
          message.error(t(DESIGN_ERROR_TEXT_KEYS[data.code]));
          return;
        }
        message.success(t("messages.saveSuccess"));
        onSaved();
      },
      onError: ({ error }) => {
        message.error(error.serverError ?? t("errors.SAVE_FAILED"));
      },
    }
  );

  const submit = useCallback(async () => {
    let values: DesignFormValues;
    try {
      values = await form.validateFields();
    } catch {
      return; // antd 已经标出哪个字段不对
    }
    const images = (values.images ?? [])
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const detailBlocks = (values.detailBlocks ?? [])
      .map((block) => ({
        image: (block?.image ?? "").trim(),
        title: block?.title?.trim() || null,
        description: block?.description?.trim() || null,
      }))
      .filter((block) => block.image.length > 0);

    save({
      handle: row.handle,
      title: values.title?.trim() || null,
      titleEn: values.titleEn?.trim() || null,
      subtitle: values.subtitle?.trim() || null,
      subtitleEn: values.subtitleEn?.trim() || null,
      description: values.description?.trim() || null,
      thumbnail: values.thumbnail?.trim() || null,
      coverUrl: values.coverUrl?.trim() || null,
      images: images.length > 0 ? images : null,
      detailBlocks: detailBlocks.length > 0 ? detailBlocks : null,
      badge: values.badge?.trim() || null,
      leadTimeDays: values.leadTimeDays ?? null,
      sortOrder: values.sortOrder ?? null,
      maskId: values.maskId?.trim() || null,
      styles: (() => {
        const seen = new Set<string>();
        const out: {
          id: string;
          name: string | null;
          nameEn: string | null;
          surchargeCents: number;
          maskId: string | null;
          figureType: string | null;
        }[] = [];
        for (const entry of values.styles ?? []) {
          const id = (entry?.id ?? "").trim() || nextStyleId();
          if (seen.has(id)) continue;
          seen.add(id);
          out.push({
            id,
            name: entry.name?.trim() || null,
            nameEn: entry.nameEn?.trim() || null,
            surchargeCents:
              typeof entry.surchargeYuan === "number" &&
              entry.surchargeYuan >= 0
                ? Math.round(entry.surchargeYuan * 100)
                : 0,
            maskId: entry.maskId?.trim() || null,
            // 类型归属(2026-12-22)—— 原样带回,别在保存时丢掉
            figureType: entry.figureType?.trim() || null,
          });
        }
        return out.length > 0 ? out : null;
      })(),
      hidden: values.hidden === true,
    });
  }, [form, row.handle, save]);

  const d = row.defaults;

  return (
    <div className="space-y-5">
      <Form<DesignFormValues>
        form={form}
        layout="vertical"
        requiredMark={false}
        initialValues={{
          title: row.override.title ?? "",
          titleEn: row.override.titleEn ?? "",
          subtitle: row.override.subtitle ?? "",
          subtitleEn: row.override.subtitleEn ?? "",
          description: row.override.description ?? "",
          thumbnail: row.override.thumbnail ?? "",
          coverUrl: row.override.coverUrl ?? "",
          images: row.override.images ?? [],
          detailBlocks: (row.override.detailBlocks ?? []).map((block) => ({
            image: block.image,
            title: block.title ?? "",
            description: block.description ?? "",
          })),
          badge: row.override.badge ?? "",
          leadTimeDays: row.override.leadTimeDays ?? null,
          sortOrder: row.override.sortOrder ?? null,
          maskId: row.override.maskId ?? null,
          styles: (row.override.styles ?? []).map((style) => ({
            id: style.id,
            name: style.name ?? "",
            nameEn: style.nameEn ?? "",
            surchargeYuan:
              typeof style.surchargeCents === "number"
                ? style.surchargeCents / 100
                : 0,
            maskId: style.maskId ?? undefined,
            // 类型归属(2026-12-22)—— 回填,保存时不丢
            figureType: style.figureType ?? undefined,
          })),
          hidden: row.override.isActive === false,
        }}
        className="max-w-3xl"
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <Form.Item
            name="title"
            label={t("form.title")}
            extra={t("form.useDefaultHint", { value: d.title })}
          >
            <Input placeholder={d.title} />
          </Form.Item>
          <Form.Item
            name="titleEn"
            label={t("form.titleEn")}
            extra={t("form.useDefaultHint", { value: d.titleEn })}
          >
            <Input placeholder={d.titleEn} />
          </Form.Item>
          <Form.Item
            name="subtitle"
            label={t("form.subtitle")}
            extra={t("form.useDefaultHint", { value: d.subtitle })}
          >
            <Input placeholder={d.subtitle} />
          </Form.Item>
          <Form.Item
            name="subtitleEn"
            label={t("form.subtitleEn")}
            extra={t("form.useDefaultHint", { value: d.subtitleEn })}
          >
            <Input placeholder={d.subtitleEn} />
          </Form.Item>
        </div>

        <Form.Item
          name="description"
          label={t("form.description")}
          extra={t("form.useDefaultHint", { value: d.description })}
        >
          <Input.TextArea rows={3} maxLength={2000} />
        </Form.Item>

        <div className="grid gap-3 sm:grid-cols-2">
          <Form.Item
            name="thumbnail"
            label={t("form.thumbnail")}
            extra={t("form.useDefaultHint", {
              value: shorten(d.thumbnail),
            })}
          >
            <ImageUploadInput folder="product-images" label="缩略图" />
          </Form.Item>
          <Form.Item
            name="coverUrl"
            label={t("form.coverUrl")}
            extra={t("form.useDefaultHint", { value: shorten(d.coverUrl) })}
          >
            <ImageUploadInput folder="product-images" label="封面图" />
          </Form.Item>
        </div>

        <Form.Item
          name="images"
          label={t("form.images")}
          extra={t("form.imagesHint", { count: d.images.length })}
        >
          <DesignImagesInput />
        </Form.Item>

        {/* 商品详情图文块（2026-12-25）—— 在详情页展示图片 + 标题 + 描述 */}
        <Form.Item
          name="detailBlocks"
          label={t("form.detailBlocks")}
          extra={t("form.detailBlocksHint")}
        >
          <DesignDetailBlocksInput />
        </Form.Item>

        <div className="grid gap-3 sm:grid-cols-3">
          <Form.Item
            name="badge"
            label={t("form.badge")}
            extra={t("form.useDefaultHint", {
              value: d.badge || t("form.none"),
            })}
          >
            <Input placeholder={d.badge} />
          </Form.Item>
          <Form.Item
            name="leadTimeDays"
            label={t("form.leadTimeDays")}
            extra={t("form.useDefaultHint", {
              value: String(d.leadTimeDays),
            })}
          >
            <InputNumber
              min={0}
              max={365}
              className="w-full"
              placeholder={String(d.leadTimeDays)}
            />
          </Form.Item>
          <Form.Item
            name="sortOrder"
            label={t("form.sortOrder")}
            extra={t("form.sortOrderHint")}
          >
            <InputNumber min={0} max={100000} className="w-full" />
          </Form.Item>
        </div>

        {/* 生图定制用的默认效果模板（maskId） */}
        <Form.Item
          name="maskId"
          label="默认效果模板（生图定制）"
          extra="下面没单独配风格的，走这个默认模板。留空 = 用商品自带的 AI 风格。"
        >
          <Select
            allowClear
            showSearch
            optionFilterProp="label"
            options={maskOptions}
            placeholder="不指定（用默认 AI 风格）"
          />
        </Form.Item>

        {/* 这件商品自己的风格列表 —— 自由填写，每个风格对应一个效果模板 */}
        <div className="rounded-md border p-2.5">
          <p className="mb-1.5 text-xs font-medium">风格（这件商品自己的）</p>
          <p className="mb-2 text-[11px] leading-relaxed text-muted-foreground">
            风格名自己填（例如「写实」「Q版」「金属浮雕」）；「加价」按元填（0 =
            不加价，结算按它算钱）；「效果模板」决定这个风格用哪套提示词
            （不填就用上面的「默认效果模板」，建议每个风格都配）。不配 =
            商城用全局默认的风格列表。
          </p>
          <Form.List name="styles">
            {(fields, { add, remove }) => (
              <div className="space-y-2">
                {fields.map((field, index) => (
                  <div
                    key={field.key}
                    className="grid grid-cols-1 gap-2 rounded border bg-muted/20 p-2 sm:grid-cols-[1.2fr_0.8fr_1.2fr_auto]"
                  >
                    <Form.Item
                      name={[field.name, "name"]}
                      label={index === 0 ? "风格名" : undefined}
                      rules={[{ required: true, message: "填一个风格名" }]}
                      className="!mb-0"
                    >
                      <Input placeholder="例如：写实 / Q版 / 金属浮雕" />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, "surchargeYuan"]}
                      label={index === 0 ? "加价（元）" : undefined}
                      className="!mb-0"
                    >
                      <InputNumber
                        min={0}
                        max={100000}
                        step={1}
                        className="w-full"
                        placeholder="0"
                      />
                    </Form.Item>
                    <Form.Item
                      name={[field.name, "maskId"]}
                      label={index === 0 ? "效果模板" : undefined}
                      className="!mb-0"
                    >
                      <Select
                        allowClear
                        showSearch
                        optionFilterProp="label"
                        options={maskOptions}
                        placeholder="用默认效果模板"
                      />
                    </Form.Item>
                    <Form.Item name={[field.name, "id"]} hidden>
                      <Input />
                    </Form.Item>
                    {/* 类型归属(2026-12-22)—— 隐藏带回,保存时不丢 */}
                    <Form.Item name={[field.name, "figureType"]} hidden>
                      <Input />
                    </Form.Item>
                    <Button
                      type="text"
                      danger
                      onClick={() => remove(field.name)}
                      className={index === 0 ? "sm:mt-6" : ""}
                    >
                      删除
                    </Button>
                  </div>
                ))}
                <Button
                  type="dashed"
                  block
                  onClick={() =>
                    add({
                      id: nextStyleId(),
                      name: "",
                      surchargeYuan: 0,
                      maskId: undefined,
                    })
                  }
                >
                  + 添加风格
                </Button>
              </div>
            )}
          </Form.List>
        </div>

        {/* 下架开关 */}
        <div className="mb-3 flex items-center justify-between gap-4 rounded-md bg-muted/40 px-3 py-2">
          <div>
            <p className="text-xs font-medium">{t("form.hidden")}</p>
            <p className="text-[11px] text-muted-foreground">
              {t("form.hiddenHint")}
            </p>
          </div>
          <Form.Item name="hidden" noStyle valuePropName="checked">
            <Switch />
          </Form.Item>
        </div>

        <div className="mt-3 flex items-center gap-2">
          <Button type="primary" loading={isPending} onClick={submit}>
            {isPending ? t("form.saving") : t("form.save")}
          </Button>
          <Button onClick={onCancel}>{t("form.cancel")}</Button>
        </div>
      </Form>

      {/* 这张设计所属型号的 SKU 价格（型号级，复用商品后台的 action） */}
      <DesignSkuSection productTypeCode={row.productTypeCode} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*  小工具                                                                      */
/* -------------------------------------------------------------------------- */

/**
 * 新增风格时生成一个稳定 id（2026-12-09）
 *
 * 只在事件回调里调用（点「添加风格」），不参与首屏渲染 ⇒ 不会 hydration 不一致。
 * `sty_` 前缀用来区分「自定义风格」和字典 id（`ai_…`）。
 */
function nextStyleId(): string {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "").slice(0, 10)
      : Math.random().toString(36).slice(2, 12);
  return `sty_${rand}`;
}

/** 太长 URL 在 placeholder / 提示里截一下 */
function shorten(value: string): string {
  if (!value) return "";
  return value.length > 60 ? `${value.slice(0, 57)}…` : value;
}

/** ISO 时间 → 本地日期(只到分钟) */
function formatDate(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(locale === "en" ? "en-US" : "zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}
