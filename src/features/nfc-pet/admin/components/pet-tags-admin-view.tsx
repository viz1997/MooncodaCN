"use client";

/**
 * 后台「NFC 吊牌」管理（2026-12-13）
 *
 * - 批量生成（一张卡 = 一份 draft 档案）
 * - 复制 / 导出写卡清单（CSV）
 * - 标记已写 / 已锁、回填标签 UID
 * - 生成认领链接（发给客户自助填）
 * - **工作室代填**（客户不认领时的第二条路）—— 就地展开，不开弹窗
 */

import {
  App,
  Button,
  Input,
  InputNumber,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { useCallback, useMemo, useState } from "react";

import { useRouter } from "@/i18n/routing";
import { isNetdiskUrl, MAX_PET_LINKS } from "../../lib/netdisk";
import {
  DEFAULT_PET_THEME,
  PET_THEMES,
  type PetThemeId,
} from "../../lib/pet-theme";
import type { AdminTagRow, PetRecordKind } from "../../lib/types";
import {
  createTagsAction,
  fillProfileAction,
  issueClaimAction,
  markTagAction,
} from "../actions";

const STATUS_COLOR: Record<string, string> = {
  blank: "default",
  written: "blue",
  locked: "green",
  retired: "red",
};

export function PetTagsAdminView({
  rows,
  baseUrl,
  initialQuery = "",
}: {
  rows: AdminTagRow[];
  baseUrl: string;
  /** 从宠物页「后台填写」跳过来时预填的短码 */
  initialQuery?: string;
}) {
  const t = useTranslations("AdminPetTags");
  const router = useRouter();
  const { message } = App.useApp();
  const [count, setCount] = useState<number>(10);
  const [query, setQuery] = useState(initialQuery);
  const [uidDrafts, setUidDrafts] = useState<Record<string, string>>({});

  const { execute: createTags, isPending: creating } = useAction(
    createTagsAction,
    {
      onSuccess: ({ data }) => {
        if (!data || data.ok === false) {
          message.error(t(`errors.${data?.code ?? "SAVE_FAILED"}`));
          return;
        }
        message.success(t("messages.created", { n: data.created }));
        router.refresh();
      },
      onError: () => message.error(t("errors.SAVE_FAILED")),
    }
  );

  const { execute: issueClaim, isPending: issuing } = useAction(
    issueClaimAction,
    {
      onSuccess: async ({ data }) => {
        if (!data || data.ok === false) {
          message.error(t(`errors.${data?.code ?? "SAVE_FAILED"}`));
          return;
        }
        try {
          await navigator.clipboard.writeText(data.claimUrl);
          message.success(t("messages.claimCopied"));
        } catch {
          message.info(data.claimUrl);
        }
      },
      onError: () => message.error(t("errors.SAVE_FAILED")),
    }
  );

  const { execute: markTag } = useAction(markTagAction, {
    onSuccess: ({ data }) => {
      if (data?.ok === false) {
        message.error(t(`errors.${data.code}`));
        return;
      }
      message.success(t("messages.marked"));
      router.refresh();
    },
    onError: () => message.error(t("errors.SAVE_FAILED")),
  });

  const { execute: fillProfile, isPending: filling } = useAction(
    fillProfileAction,
    {
      onSuccess: ({ data }) => {
        if (data?.ok === false) {
          message.error(t(`errors.${data.code}`));
          return;
        }
        message.success(t("messages.filled"));
        router.refresh();
      },
      onError: () => message.error(t("errors.SAVE_FAILED")),
    }
  );

  const copy = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        message.success(t("messages.copied"));
      } catch {
        message.info(text);
      }
    },
    [t, message]
  );

  const exportCsv = () => {
    const header = "code,tag_uid,url,tag_status,pet_name\n";
    const body = rows
      .map((row) =>
        [
          row.code,
          row.tagUid ?? "",
          row.url,
          row.tagStatus,
          JSON.stringify(row.petName ?? ""),
        ].join(",")
      )
      .join("\n");
    const blob = new Blob([header + body], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "nfc-tags.csv";
    link.click();
    URL.revokeObjectURL(url);
  };

  const columns: ColumnsType<AdminTagRow> = useMemo(
    () => [
      {
        title: t("columns.code"),
        dataIndex: "code",
        width: 150,
        render: (code: string) => (
          <span className="font-mono text-xs tracking-wider">{code}</span>
        ),
      },
      {
        title: t("columns.pet"),
        dataIndex: "petName",
        render: (_: string, row) => (
          <span className="text-xs">
            {row.petName || (
              <span className="text-zinc-400">{t("unnamed")}</span>
            )}
            {row.petStatus && (
              <Tag
                className="ml-2"
                color={row.petStatus === "active" ? "green" : "default"}
              >
                {t(`petStatus.${row.petStatus}`)}
              </Tag>
            )}
            {row.hasOwner && (
              <Tag className="ml-2" color="blue">
                {t("owned")}
              </Tag>
            )}
          </span>
        ),
      },
      {
        title: t("columns.tag"),
        dataIndex: "tagStatus",
        width: 110,
        render: (status: string) => (
          <Tag color={STATUS_COLOR[status] ?? "default"}>
            {t(`tagStatus.${status}`)}
          </Tag>
        ),
      },
      {
        title: t("columns.uid"),
        dataIndex: "tagUid",
        width: 160,
        render: (uid: string | null) => (
          <span className="font-mono text-[11px] text-zinc-500">
            {uid ?? "—"}
          </span>
        ),
      },
      {
        title: t("columns.actions"),
        key: "actions",
        width: 330,
        render: (_: unknown, row) => (
          <Space size={4} wrap>
            <Button size="small" onClick={() => void copy(row.url)}>
              {t("actions.copyUrl")}
            </Button>
            <Button
              size="small"
              loading={issuing}
              onClick={() => issueClaim({ tagId: row.tagId })}
            >
              {t("actions.claimLink")}
            </Button>
            <Button
              size="small"
              onClick={() =>
                markTag({
                  tagId: row.tagId,
                  status: "written",
                  tagUid: uidDrafts[row.tagId]?.trim() || null,
                })
              }
            >
              {t("actions.markWritten")}
            </Button>
            <Button
              size="small"
              onClick={() =>
                markTag({ tagId: row.tagId, status: "locked", tagUid: null })
              }
            >
              {t("actions.markLocked")}
            </Button>
          </Space>
        ),
      },
    ],
    [t, issuing, uidDrafts, markTag, issueClaim, copy]
  );

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return rows;
    const upper = q.toUpperCase();
    return rows.filter(
      (row) => row.code.toUpperCase().includes(upper) || row.petName.includes(q)
    );
  }, [rows, query]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
        {t("baseUrlNotice", { baseUrl })}
      </div>

      <Space wrap>
        <span className="text-sm text-zinc-600">{t("generateLabel")}</span>
        <InputNumber
          min={1}
          max={100}
          value={count}
          onChange={(value) => setCount(value ?? 1)}
          style={{ width: 90 }}
        />
        <Button
          type="primary"
          loading={creating}
          onClick={() => createTags({ count, note: null })}
        >
          {t("generate")}
        </Button>
        <Button onClick={exportCsv}>{t("exportCsv")}</Button>
        <Button onClick={() => router.push("/admin/pet-tags/write")}>
          {t("writer.open")}
        </Button>
        <Input
          allowClear
          style={{ width: 220 }}
          placeholder={t("searchPlaceholder")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </Space>

      <Table<AdminTagRow>
        rowKey="tagId"
        size="small"
        columns={columns}
        dataSource={filtered}
        pagination={{ pageSize: 20 }}
        expandable={{
          expandedRowRender: (row) => (
            <div className="space-y-3 py-1">
              <div className="flex items-center gap-2">
                <span className="text-xs text-zinc-500">
                  {t("columns.uid")}
                </span>
                <Input
                  size="small"
                  style={{ width: 220 }}
                  placeholder={t("uidPlaceholder")}
                  value={uidDrafts[row.tagId] ?? row.tagUid ?? ""}
                  onChange={(e) =>
                    setUidDrafts({ ...uidDrafts, [row.tagId]: e.target.value })
                  }
                />
                <span className="text-xs text-zinc-400">{t("uidHint")}</span>
              </div>
              <FillForm
                row={row}
                pending={filling}
                onSubmit={(values) =>
                  fillProfile({ tagId: row.tagId, ...values })
                }
              />
            </div>
          ),
        }}
      />
    </div>
  );
}

function FillForm({
  row,
  pending,
  onSubmit,
}: {
  row: AdminTagRow;
  pending: boolean;
  onSubmit: (values: {
    name: string;
    species: "dog" | "cat" | "other";
    breed: string | null;
    traits: string | null;
    bio: string | null;
    theme: PetThemeId;
    lostMode: boolean;
    lostNote: string | null;
    contactPhone: string | null;
    contactWechat: string | null;
    records: Array<{
      kind: PetRecordKind;
      title: string;
      recordedAt: string;
      nextDueAt: string | null;
      note: string | null;
    }>;
    links: Array<{ title: string; url: string }>;
  }) => void;
}) {
  const t = useTranslations("AdminPetTags");
  const tPet = useTranslations("NfcPet");
  const [name, setName] = useState(row.petName);
  const [species, setSpecies] = useState<"dog" | "cat" | "other">("dog");
  const [breed, setBreed] = useState("");
  const [traits, setTraits] = useState("");
  const [bio, setBio] = useState("");
  const [theme, setTheme] = useState<PetThemeId>(DEFAULT_PET_THEME);
  const [lostMode, setLostMode] = useState(true);
  const [lostNote, setLostNote] = useState("");
  const [phone, setPhone] = useState("");
  const [wechat, setWechat] = useState("");
  const [records, setRecords] = useState<
    Array<{
      id: string;
      kind: PetRecordKind;
      title: string;
      recordedAt: string;
      nextDueAt: string;
      note: string;
    }>
  >([]);
  const [links, setLinks] = useState<
    Array<{ id: string; title: string; url: string }>
  >([]);

  const updateRecord = (
    index: number,
    patch: Partial<(typeof records)[number]>
  ) => {
    setRecords(
      records.map((item, i) => (i === index ? { ...item, ...patch } : item))
    );
  };

  const filledLinks = links
    .map((link) => ({ title: link.title.trim(), url: link.url.trim() }))
    .filter((link) => link.url.length > 0);
  const hasInvalidLink = filledLinks.some((link) => !isNetdiskUrl(link.url));

  return (
    <div className="space-y-2 rounded-lg border border-zinc-200 p-3">
      <p className="text-xs font-medium text-zinc-600">{t("fill.title")}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          size="small"
          style={{ width: 160 }}
          placeholder={t("fill.name")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Select
          size="small"
          style={{ width: 110 }}
          value={species}
          onChange={(value) => setSpecies(value as "dog" | "cat" | "other")}
          options={[
            { value: "dog", label: t("species.dog") },
            { value: "cat", label: t("species.cat") },
            { value: "other", label: t("species.other") },
          ]}
        />
        <Input
          size="small"
          style={{ width: 130 }}
          placeholder={t("fill.breed")}
          value={breed}
          onChange={(e) => setBreed(e.target.value)}
        />
        <Select
          size="small"
          style={{ width: 130 }}
          value={theme}
          onChange={(value) => setTheme(value as PetThemeId)}
          options={PET_THEMES.map((item) => ({
            value: item.id,
            label: tPet(`theme.options.${item.id}`),
          }))}
        />
        <Input
          size="small"
          style={{ width: 180 }}
          placeholder={t("fill.traits")}
          value={traits}
          onChange={(e) => setTraits(e.target.value)}
        />
        <Input
          size="small"
          style={{ width: 200 }}
          placeholder={t("fill.phone")}
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
        <Input
          size="small"
          style={{ width: 160 }}
          placeholder={t("fill.wechat")}
          value={wechat}
          onChange={(e) => setWechat(e.target.value)}
        />
        <label className="flex items-center gap-1 text-xs text-zinc-600">
          <input
            type="checkbox"
            checked={lostMode}
            onChange={(e) => setLostMode(e.target.checked)}
          />
          {t("fill.lostMode")}
        </label>
      </div>
      <Input
        size="small"
        placeholder={t("fill.bio")}
        value={bio}
        onChange={(e) => setBio(e.target.value)}
      />
      {lostMode && (
        <Input
          size="small"
          placeholder={t("fill.lostNote")}
          value={lostNote}
          onChange={(e) => setLostNote(e.target.value)}
        />
      )}

      {/* 疫苗 / 健康记录 */}
      <div className="space-y-2 rounded-md border border-dashed border-zinc-300 p-2">
        <div className="flex items-center justify-between">
          <span className="text-xs text-zinc-500">{t("fill.records")}</span>
          <Button
            size="small"
            onClick={() =>
              setRecords([
                ...records,
                {
                  id: crypto.randomUUID(),
                  kind: "vaccine",
                  title: "",
                  recordedAt: new Date().toISOString().slice(0, 10),
                  nextDueAt: "",
                  note: "",
                },
              ])
            }
          >
            {t("fill.addRecord")}
          </Button>
        </div>
        {records.map((record, index) => (
          <div key={record.id} className="flex flex-wrap items-center gap-1.5">
            <Select
              size="small"
              style={{ width: 104 }}
              value={record.kind}
              onChange={(value) =>
                updateRecord(index, { kind: value as PetRecordKind })
              }
              options={[
                { value: "vaccine", label: tPet("records.vaccineTitle") },
                { value: "health", label: tPet("records.healthTitle") },
              ]}
            />
            <Input
              size="small"
              style={{ width: 150 }}
              placeholder={t("fill.recordTitle")}
              value={record.title}
              onChange={(e) => updateRecord(index, { title: e.target.value })}
            />
            <Input
              size="small"
              type="date"
              style={{ width: 140 }}
              value={record.recordedAt}
              onChange={(e) =>
                updateRecord(index, { recordedAt: e.target.value })
              }
            />
            {record.kind === "vaccine" && (
              <Input
                size="small"
                type="date"
                style={{ width: 140 }}
                value={record.nextDueAt}
                onChange={(e) =>
                  updateRecord(index, { nextDueAt: e.target.value })
                }
              />
            )}
            <Input
              size="small"
              style={{ width: 180 }}
              placeholder={t("fill.recordNote")}
              value={record.note}
              onChange={(e) => updateRecord(index, { note: e.target.value })}
            />
            <Button
              size="small"
              type="text"
              danger
              onClick={() => setRecords(records.filter((_, i) => i !== index))}
            >
              ×
            </Button>
          </div>
        ))}
      </div>

      {/* 网盘链接 */}
      <div className="space-y-2 rounded-md border border-dashed border-zinc-300 p-2">
        <div className="flex items-center justify-between">
          <span className="text-xs text-zinc-500">{t("fill.links")}</span>
          <Button
            size="small"
            disabled={links.length >= MAX_PET_LINKS}
            onClick={() =>
              setLinks([
                ...links,
                { id: crypto.randomUUID(), title: "", url: "" },
              ])
            }
          >
            {t("fill.addLink")}
          </Button>
        </div>
        {links.map((link, index) => {
          const invalid = link.url.trim().length > 0 && !isNetdiskUrl(link.url);
          return (
            <div key={link.id} className="flex flex-wrap items-center gap-1.5">
              <Input
                size="small"
                style={{ width: 150 }}
                placeholder={t("fill.linkTitle")}
                value={link.title}
                onChange={(e) =>
                  setLinks(
                    links.map((item, i) =>
                      i === index ? { ...item, title: e.target.value } : item
                    )
                  )
                }
              />
              <Input
                size="small"
                style={{ width: 320 }}
                placeholder={t("fill.linkUrl")}
                value={link.url}
                onChange={(e) =>
                  setLinks(
                    links.map((item, i) =>
                      i === index ? { ...item, url: e.target.value } : item
                    )
                  )
                }
              />
              {invalid && (
                <span className="text-[11px] text-red-600">
                  {tPet("links.invalid")}
                </span>
              )}
              <Button
                size="small"
                type="text"
                danger
                onClick={() => setLinks(links.filter((_, i) => i !== index))}
              >
                ×
              </Button>
            </div>
          );
        })}
      </div>

      <Button
        size="small"
        type="primary"
        loading={pending}
        disabled={!name.trim() || hasInvalidLink}
        onClick={() =>
          onSubmit({
            name: name.trim(),
            species,
            breed: breed.trim() || null,
            traits: traits.trim() || null,
            bio: bio.trim() || null,
            theme,
            lostMode,
            lostNote: lostNote.trim() || null,
            contactPhone: phone.trim() || null,
            contactWechat: wechat.trim() || null,
            records: records
              .filter((record) => record.title.trim() && record.recordedAt)
              .map((record) => ({
                kind: record.kind,
                title: record.title.trim(),
                recordedAt: record.recordedAt,
                nextDueAt:
                  record.kind === "vaccine" && record.nextDueAt
                    ? record.nextDueAt
                    : null,
                note: record.note.trim() || null,
              })),
            links: filledLinks,
          })
        }
      >
        {t("fill.save")}
      </Button>
    </div>
  );
}
