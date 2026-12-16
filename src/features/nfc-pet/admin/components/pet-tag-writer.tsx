"use client";

/**
 * Web NFC 写卡页（2026-12-13）
 *
 * 只支持 **安卓 Chrome**（Web NFC 规范目前只有它在实现）。桌面批量写卡
 * 用 ACR122U 之类的读卡器 + 后台导出的 CSV；这一页是给零散补卡用的。
 *
 * 写卡内容 = `https://<解耦域名>/pet/<code>`（后台列表里已经是拼好的 URL）。
 * Web NFC **不能锁卡** —— 锁卡要用专门的写卡器 / NTAG 工具。
 */

import { App, Button, Input, Select, Tag } from "antd";
import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";
import type { AdminTagRow } from "../../lib/types";
import { markTagAction } from "../actions";

type NdefWriteMessage = {
  records: { recordType: string; data: string }[];
};
type NdefReaderLike = { write: (message: NdefWriteMessage) => Promise<void> };

declare global {
  interface Window {
    NDEFReader?: new () => NdefReaderLike;
  }
}

export function PetTagWriter({ tags }: { tags: AdminTagRow[] }) {
  const t = useTranslations("AdminPetTags");
  const { message } = App.useApp();
  const [tagId, setTagId] = useState<string | null>(null);
  const [uid, setUid] = useState("");
  const [busy, setBusy] = useState(false);
  const [supported, setSupported] = useState<boolean | null>(null);

  const selected = tags.find((tag) => tag.tagId === tagId) ?? null;

  const { execute: markWritten } = useAction(markTagAction, {
    onSuccess: ({ data }) => {
      if (data?.ok === false) {
        message.error(t(`errors.${data.code}`));
        return;
      }
      message.success(t("messages.marked"));
    },
    onError: () => message.error(t("errors.SAVE_FAILED")),
  });

  const write = async () => {
    if (!selected) return;
    const Reader =
      typeof window === "undefined" ? undefined : window.NDEFReader;
    setSupported(!!Reader);
    if (!Reader) {
      message.error(t("writer.unsupported"));
      return;
    }
    setBusy(true);
    try {
      const writer = new Reader();
      await writer.write({
        records: [{ recordType: "url", data: selected.url }],
      });
      message.success(t("writer.written"));
      markWritten({
        tagId: selected.tagId,
        status: "written",
        tagUid: uid.trim() || null,
      });
    } catch (error) {
      console.error("[nfc writer]", error);
      message.error(t("writer.failed"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-4">
      <div className="rounded-xl border border-zinc-200 bg-white p-4">
        <p className="mb-1 text-sm font-medium text-zinc-800">
          {t("writer.title")}
        </p>
        <p className="mb-4 text-xs leading-relaxed text-zinc-500">
          {t("writer.description")}
        </p>

        <div className="space-y-3">
          <div>
            <p className="mb-1 text-xs text-zinc-500">{t("writer.select")}</p>
            <Select
              style={{ width: "100%" }}
              placeholder={t("writer.selectPlaceholder")}
              value={tagId ?? undefined}
              onChange={(value) => setTagId(value ?? null)}
              showSearch
              optionFilterProp="label"
              options={tags.map((tag) => ({
                value: tag.tagId,
                label: `${tag.code} · ${tag.petName || t("unnamed")}`,
              }))}
            />
          </div>

          {selected && (
            <div className="rounded-lg bg-zinc-50 p-3">
              <p className="text-xs text-zinc-500">{t("writer.url")}</p>
              <p className="mt-1 break-all font-mono text-xs text-zinc-800">
                {selected.url}
              </p>
              <Tag className="mt-2" color="default">
                {t(`tagStatus.${selected.tagStatus}`)}
              </Tag>
            </div>
          )}

          <div>
            <p className="mb-1 text-xs text-zinc-500">{t("columns.uid")}</p>
            <Input
              value={uid}
              onChange={(e) => setUid(e.target.value)}
              placeholder={t("writer.uidPlaceholder")}
            />
          </div>

          <Button
            type="primary"
            loading={busy}
            disabled={!selected}
            onClick={() => void write()}
          >
            {t("writer.submit")}
          </Button>

          {supported === false && (
            <p className="text-xs text-amber-700">{t("writer.unsupported")}</p>
          )}
        </div>
      </div>
    </div>
  );
}
