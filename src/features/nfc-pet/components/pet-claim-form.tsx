"use client";

/**
 * 认领表单（2026-12-13）
 *
 * 客户从工作室拿到的 `/pet/claim/<token>` 打开后填第一版资料。**必须登录**
 * （认领 = 把档案挂到账号上），页面层已经把未登录的人送去登录。
 */

import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useRouter } from "@/i18n/routing";

import { claimPetAction } from "../actions/pet-actions";
import { isNetdiskUrl, MAX_PET_LINKS } from "../lib/netdisk";
import { DEFAULT_PET_THEME, type PetThemeId } from "../lib/pet-theme";
import type { PetErrorCode, PetRecordKind } from "../lib/types";
import { PetThemePicker } from "./pet-theme-picker";

type RecordDraft = {
  id: string;
  kind: PetRecordKind;
  title: string;
  recordedAt: string;
  nextDueAt: string;
  note: string;
};

type LinkDraft = { id: string; title: string; url: string };

/** 本地「今天」（YYYY-MM-DD）*/
function todayInput(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

type FormState = {
  name: string;
  species: "dog" | "cat" | "other";
  breed: string;
  birthday: string;
  traits: string;
  weightKg: string;
  neutered: "unknown" | "yes" | "no";
  vaccinated: "unknown" | "yes" | "no";
  bio: string;
  theme: PetThemeId;
  lostMode: boolean;
  lostNote: string;
  contactPhone: string;
  contactWechat: string;
};

export function PetClaimForm({
  token,
  initialName,
}: {
  token: string;
  initialName: string;
}) {
  const t = useTranslations("NfcPet");
  const router = useRouter();
  const [form, setForm] = useState<FormState>({
    name: initialName,
    species: "dog",
    breed: "",
    birthday: "",
    traits: "",
    bio: "",
    theme: DEFAULT_PET_THEME,
    weightKg: "",
    neutered: "unknown",
    vaccinated: "unknown",
    lostMode: true,
    lostNote: "",
    contactPhone: "",
    contactWechat: "",
  });
  const [records, setRecords] = useState<RecordDraft[]>([]);
  const [links, setLinks] = useState<LinkDraft[]>([]);
  const [error, setError] = useState<string | null>(null);

  const { execute, isPending } = useAction(claimPetAction, {
    onSuccess: ({ data }) => {
      if (!data || data.ok === false) {
        const code = (data?.code ?? "SAVE_FAILED") as PetErrorCode;
        setError(t(`errors.${code}`));
        return;
      }
      router.replace(`/pet/${data.code}`);
      router.refresh();
    },
    onError: () => setError(t("errors.SAVE_FAILED")),
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    const cleanedLinks = links
      .map((link) => ({ title: link.title.trim(), url: link.url.trim() }))
      .filter((link) => link.url.length > 0);
    if (cleanedLinks.some((link) => !isNetdiskUrl(link.url))) {
      setError(t("links.invalid"));
      return;
    }
    execute({
      token,
      name: form.name.trim(),
      species: form.species,
      breed: form.breed.trim() || null,
      gender: "unknown",
      birthday: form.birthday || null,
      adoptedAt: null,
      traits: form.traits.trim() || null,
      weightKg: form.weightKg.trim() || null,
      neutered: form.neutered === "unknown" ? null : form.neutered === "yes",
      vaccinated:
        form.vaccinated === "unknown" ? null : form.vaccinated === "yes",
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
      links: cleanedLinks,
      bio: form.bio.trim() || null,
      theme: form.theme,
      lostMode: form.lostMode,
      lostNote: form.lostNote.trim() || null,
      contactPhone: form.contactPhone.trim() || null,
      contactWechat: form.contactWechat.trim() || null,
      avatarKey: null,
      coverKey: null,
    });
  };

  const field =
    "w-full rounded-xl border border-[#d8c8b2] bg-white px-3.5 py-2.5 text-sm text-[#3d352c] outline-none focus:border-[#3d352c]";

  return (
    <form onSubmit={submit} className="space-y-4">
      <div>
        <label
          htmlFor="claim-name"
          className="mb-1 block text-xs font-medium text-[#7a6f62]"
        >
          {t("form.name")}
        </label>
        <Input
          id="claim-name"
          value={form.name}
          maxLength={40}
          required
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          className={field}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="claim-species"
            className="mb-1 block text-xs font-medium text-[#7a6f62]"
          >
            {t("form.species")}
          </label>
          <select
            id="claim-species"
            value={form.species}
            onChange={(e) =>
              setForm({
                ...form,
                species: e.target.value as FormState["species"],
              })
            }
            className={field}
          >
            <option value="dog">{t("species.dog")}</option>
            <option value="cat">{t("species.cat")}</option>
            <option value="other">{t("species.other")}</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="claim-breed"
            className="mb-1 block text-xs font-medium text-[#7a6f62]"
          >
            {t("form.breed")}
          </label>
          <Input
            id="claim-breed"
            value={form.breed}
            maxLength={40}
            onChange={(e) => setForm({ ...form, breed: e.target.value })}
            className={field}
          />
        </div>
      </div>

      <div>
        <label
          htmlFor="claim-birthday"
          className="mb-1 block text-xs font-medium text-[#7a6f62]"
        >
          {t("form.birthday")}
        </label>
        <Input
          id="claim-birthday"
          type="date"
          value={form.birthday}
          onChange={(e) => setForm({ ...form, birthday: e.target.value })}
          className={field}
        />
      </div>

      <div>
        <label
          htmlFor="claim-traits"
          className="mb-1 block text-xs font-medium text-[#7a6f62]"
        >
          {t("form.traits")}
        </label>
        <Input
          id="claim-traits"
          value={form.traits}
          maxLength={120}
          placeholder={t("form.traitsPlaceholder")}
          onChange={(e) => setForm({ ...form, traits: e.target.value })}
          className={field}
        />
        <p className="mt-1 text-[11px] text-[#a89c8e]">
          {t("form.traitsHint")}
        </p>
      </div>

      <div className="rounded-xl border border-[#e4d6c0] bg-[#fffdf8] p-3.5">
        <div className="mb-3 flex items-center justify-between">
          <p className="text-xs font-medium text-[#7a6f62]">
            {t("form.records")}
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setRecords([
                ...records,
                {
                  id: crypto.randomUUID(),
                  kind: "vaccine",
                  title: "",
                  recordedAt: todayInput(),
                  nextDueAt: "",
                  note: "",
                },
              ])
            }
          >
            {t("form.addRecord")}
          </Button>
        </div>
        {records.length === 0 ? (
          <p className="text-xs text-[#a89c8e]">{t("form.noRecords")}</p>
        ) : (
          <div className="space-y-3">
            {records.map((record, index) => (
              <div
                key={record.id}
                className="rounded-lg border border-[#eadfcb] bg-white p-2.5"
              >
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={record.kind}
                    onChange={(e) =>
                      setRecords(
                        records.map((item, i) =>
                          i === index
                            ? { ...item, kind: e.target.value as PetRecordKind }
                            : item
                        )
                      )
                    }
                    className={field}
                  >
                    <option value="vaccine">{t("records.vaccineTitle")}</option>
                    <option value="health">{t("records.healthTitle")}</option>
                  </select>
                  <Input
                    value={record.title}
                    maxLength={40}
                    placeholder={t("form.recordTitlePlaceholder")}
                    onChange={(e) =>
                      setRecords(
                        records.map((item, i) =>
                          i === index
                            ? { ...item, title: e.target.value }
                            : item
                        )
                      )
                    }
                    className={field}
                  />
                  <div>
                    <label
                      htmlFor={`claim-record-date-${index}`}
                      className="mb-1 block text-[11px] text-[#a89c8e]"
                    >
                      {t("form.recordedAt")}
                    </label>
                    <Input
                      id={`claim-record-date-${index}`}
                      type="date"
                      value={record.recordedAt}
                      onChange={(e) =>
                        setRecords(
                          records.map((item, i) =>
                            i === index
                              ? { ...item, recordedAt: e.target.value }
                              : item
                          )
                        )
                      }
                      className={field}
                    />
                  </div>
                  {record.kind === "vaccine" ? (
                    <div>
                      <label
                        htmlFor={`claim-record-next-${index}`}
                        className="mb-1 block text-[11px] text-[#a89c8e]"
                      >
                        {t("form.nextDueAt")}
                      </label>
                      <Input
                        id={`claim-record-next-${index}`}
                        type="date"
                        value={record.nextDueAt}
                        onChange={(e) =>
                          setRecords(
                            records.map((item, i) =>
                              i === index
                                ? { ...item, nextDueAt: e.target.value }
                                : item
                            )
                          )
                        }
                        className={field}
                      />
                    </div>
                  ) : (
                    <div />
                  )}
                  <div className="col-span-2">
                    <Input
                      value={record.note}
                      maxLength={200}
                      placeholder={t("form.recordNotePlaceholder")}
                      onChange={(e) =>
                        setRecords(
                          records.map((item, i) =>
                            i === index
                              ? { ...item, note: e.target.value }
                              : item
                          )
                        )
                      }
                      className={field}
                    />
                  </div>
                </div>
                <div className="mt-2 text-right">
                  <button
                    type="button"
                    onClick={() =>
                      setRecords(records.filter((_, i) => i !== index))
                    }
                    className="text-[11px] text-[#a13b2e] underline"
                  >
                    {t("form.removeRecord")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label
            htmlFor="claim-weight"
            className="mb-1 block text-xs font-medium text-[#7a6f62]"
          >
            {t("form.weight")}
          </label>
          <Input
            id="claim-weight"
            value={form.weightKg}
            maxLength={20}
            placeholder={t("form.weightPlaceholder")}
            onChange={(e) => setForm({ ...form, weightKg: e.target.value })}
            className={field}
          />
        </div>
        <div>
          <label
            htmlFor="claim-neutered"
            className="mb-1 block text-xs font-medium text-[#7a6f62]"
          >
            {t("form.neutered")}
          </label>
          <select
            id="claim-neutered"
            value={form.neutered}
            onChange={(e) =>
              setForm({
                ...form,
                neutered: e.target.value as FormState["neutered"],
              })
            }
            className={field}
          >
            <option value="unknown">{t("form.unknown")}</option>
            <option value="yes">{t("form.yes")}</option>
            <option value="no">{t("form.no")}</option>
          </select>
        </div>
        <div>
          <label
            htmlFor="claim-vaccinated"
            className="mb-1 block text-xs font-medium text-[#7a6f62]"
          >
            {t("form.vaccinated")}
          </label>
          <select
            id="claim-vaccinated"
            value={form.vaccinated}
            onChange={(e) =>
              setForm({
                ...form,
                vaccinated: e.target.value as FormState["vaccinated"],
              })
            }
            className={field}
          >
            <option value="unknown">{t("form.unknown")}</option>
            <option value="yes">{t("form.yes")}</option>
            <option value="no">{t("form.no")}</option>
          </select>
        </div>
      </div>

      <div className="rounded-xl border border-[#e4d6c0] bg-[#fffdf8] p-3.5">
        <div className="mb-2 flex items-center justify-between">
          <div>
            <p className="text-xs font-medium text-[#7a6f62]">
              {t("form.links")}
            </p>
            <p className="mt-0.5 text-[11px] text-[#a89c8e]">
              {t("form.linksHint")}
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={links.length >= MAX_PET_LINKS}
            onClick={() =>
              setLinks([
                ...links,
                { id: crypto.randomUUID(), title: "", url: "" },
              ])
            }
          >
            {t("form.addLink")}
          </Button>
        </div>
        {links.length === 0 ? (
          <p className="text-xs text-[#a89c8e]">{t("form.noLinks")}</p>
        ) : (
          <div className="space-y-3">
            {links.map((link, index) => {
              const invalid =
                link.url.trim().length > 0 && !isNetdiskUrl(link.url);
              return (
                <div
                  key={link.id}
                  className="rounded-lg border border-[#eadfcb] bg-white p-2.5"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <Input
                      value={link.title}
                      maxLength={40}
                      placeholder={t("form.linkTitlePlaceholder")}
                      onChange={(e) =>
                        setLinks(
                          links.map((item, i) =>
                            i === index
                              ? { ...item, title: e.target.value }
                              : item
                          )
                        )
                      }
                      className={field}
                    />
                    <Input
                      value={link.url}
                      maxLength={500}
                      inputMode="url"
                      placeholder={t("form.linkUrlPlaceholder")}
                      onChange={(e) =>
                        setLinks(
                          links.map((item, i) =>
                            i === index
                              ? { ...item, url: e.target.value }
                              : item
                          )
                        )
                      }
                      className={field}
                    />
                  </div>
                  {invalid && (
                    <p className="mt-1.5 text-[11px] text-[#a13b2e]">
                      {t("links.invalid")}
                    </p>
                  )}
                  <div className="mt-2 text-right">
                    <button
                      type="button"
                      onClick={() =>
                        setLinks(links.filter((_, i) => i !== index))
                      }
                      className="text-[11px] text-[#a13b2e] underline"
                    >
                      {t("form.removeLink")}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div>
        <label
          htmlFor="claim-bio"
          className="mb-1 block text-xs font-medium text-[#7a6f62]"
        >
          {t("form.bio")}
        </label>
        <textarea
          id="claim-bio"
          value={form.bio}
          maxLength={500}
          rows={3}
          onChange={(e) => setForm({ ...form, bio: e.target.value })}
          className={field}
        />
      </div>

      <PetThemePicker
        value={form.theme}
        onChange={(theme) => setForm({ ...form, theme })}
      />

      <div className="rounded-xl border border-[#e4c9a8] bg-[#fdf6ec] p-3.5">
        <label className="flex items-start gap-2.5 text-sm text-[#6b4a25]">
          <input
            type="checkbox"
            checked={form.lostMode}
            onChange={(e) => setForm({ ...form, lostMode: e.target.checked })}
            className="mt-0.5 size-4 accent-[#3d352c]"
          />
          <span>
            <span className="font-medium">{t("form.lostMode")}</span>
            <span className="mt-0.5 block text-xs text-[#96683c]">
              {t("form.lostModeHint")}
            </span>
          </span>
        </label>
        {form.lostMode && (
          <div className="mt-3 grid gap-2">
            <Input
              value={form.contactPhone}
              maxLength={30}
              placeholder={t("form.contactPhone")}
              onChange={(e) =>
                setForm({ ...form, contactPhone: e.target.value })
              }
              className={field}
            />
            <Input
              value={form.contactWechat}
              maxLength={60}
              placeholder={t("form.contactWechat")}
              onChange={(e) =>
                setForm({ ...form, contactWechat: e.target.value })
              }
              className={field}
            />
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
          {error}
        </p>
      )}

      <Button
        type="submit"
        disabled={isPending || !form.name.trim()}
        className="w-full rounded-xl bg-[#3d352c] py-3 text-sm font-medium text-white"
      >
        {isPending ? t("form.saving") : t("form.submit")}
      </Button>
    </form>
  );
}
