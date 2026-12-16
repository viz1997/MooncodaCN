"use client";

/**
 * 「我的宠物」列表 + 编辑表单（2026-12-13）
 *
 * - 列表只是入口：每只宠物一张卡，「查看页面」/「编辑」都指向**独立页**
 *   `/pet/<code>/edit`（没有商城头尾，跟宠物页同一套奶油手账风格）。
 * - 编辑表单本身是这个文件里的 `PetEditor` —— 独立编辑页直接复用它，
 *   所以「列表里的编辑」和「宠物页上的编辑」永远是同一个表单。
 */

import { useTranslations } from "next-intl";
import { useAction } from "next-safe-action/hooks";
import { useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link, useRouter } from "@/i18n/routing";

import { savePetAction } from "../actions/pet-actions";
import { isNetdiskUrl, MAX_PET_LINKS } from "../lib/netdisk";
import { normalizePetTheme, type PetThemeId } from "../lib/pet-theme";
import type { PetErrorCode, PetOwnerView, PetRecordKind } from "../lib/types";
import { uploadPetImage } from "../lib/upload-client";
import { PetThemePicker } from "./pet-theme-picker";

const FIELD =
  "w-full rounded-2xl border border-[#E3D6BF] bg-[#FFFDF8] px-3.5 py-2.5 text-sm text-[#3B2F26] outline-none focus:border-[#C98A4B]";

const LABEL = "mb-1 block text-xs text-[#8A7A6B]";

const CARD = "rounded-2xl border border-[#EADFCB] bg-[#FFFDF8] p-3";

/** 本地「今天」（YYYY-MM-DD）—— 加一条记录时的默认日期 */
function todayInput(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** 编辑中的一条记录（日期是 input[type=date] 的空串 / YYYY-MM-DD） */
type RecordDraft = {
  id: string;
  kind: PetRecordKind;
  title: string;
  recordedAt: string;
  nextDueAt: string;
  note: string;
};

/** 编辑中的一条网盘链接 */
type LinkDraft = { id: string; title: string; url: string };

export function PetManager({ pets }: { pets: PetOwnerView[] }) {
  const t = useTranslations("NfcPet");

  if (pets.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-stone-300 bg-white/60 px-6 py-12 text-center">
        <p className="text-sm text-stone-500">{t("account.empty")}</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {pets.map((pet) => (
        <div
          key={pet.id}
          className="flex items-center gap-3 overflow-hidden rounded-2xl border border-stone-200 bg-white p-4"
        >
          <div className="size-14 shrink-0 overflow-hidden rounded-xl bg-stone-100">
            {(pet.avatarUrl ?? pet.coverUrl) ? (
              // biome-ignore lint/performance/noImgElement: 用户上传的 R2 图片，next/image 无法优化
              <img
                src={pet.avatarUrl ?? pet.coverUrl ?? ""}
                alt={pet.name}
                className="size-full object-cover"
              />
            ) : (
              <div className="flex size-full items-center justify-center text-xl">
                🐾
              </div>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium text-stone-800">
              {pet.name || t("account.unnamed")}
            </p>
            <p className="mt-0.5 text-xs text-stone-500">
              {t(`species.${pet.species}`)}
              {pet.breed ? ` · ${pet.breed}` : ""} ·{" "}
              {t("account.code", { code: pet.code })}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              href={`/pet/${pet.code}`}
              className="text-xs text-stone-500 underline hover:text-stone-800"
            >
              {t("account.viewPublic")}
            </Link>
            <Button asChild variant="outline" size="sm">
              <Link href={`/pet/${pet.code}/edit`}>{t("account.edit")}</Link>
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * 编辑表单 —— 独立编辑页和（未来的）其它入口共用
 *
 * `redirectTo` 传了就保存完跳过去（独立编辑页跳回宠物页）；
 * 不传就原地刷新（列表页内嵌时用）。
 */
export function PetEditor({
  pet,
  redirectTo = null,
}: {
  pet: PetOwnerView;
  redirectTo?: string | null;
}) {
  const t = useTranslations("NfcPet");
  const router = useRouter();

  const [name, setName] = useState(pet.name);
  const [species, setSpecies] = useState(pet.species);
  const [breed, setBreed] = useState(pet.breed ?? "");
  const [gender, setGender] = useState(pet.gender);
  const [birthday, setBirthday] = useState(pet.birthday ?? "");
  const [adoptedAt, setAdoptedAt] = useState(pet.adoptedAt ?? "");
  const [traits, setTraits] = useState(pet.traits.join(", "));
  const [weightKg, setWeightKg] = useState(pet.weightKg ?? "");
  const [neutered, setNeutered] = useState<"unknown" | "yes" | "no">(
    pet.neutered === null ? "unknown" : pet.neutered ? "yes" : "no"
  );
  const [vaccinated, setVaccinated] = useState<"unknown" | "yes" | "no">(
    pet.vaccinated === null ? "unknown" : pet.vaccinated ? "yes" : "no"
  );
  const [records, setRecords] = useState<RecordDraft[]>(
    pet.records.map((record) => ({
      id: record.id,
      kind: record.kind,
      title: record.title,
      recordedAt: record.recordedAt,
      nextDueAt: record.nextDueAt ?? "",
      note: record.note ?? "",
    }))
  );
  const [links, setLinks] = useState<LinkDraft[]>(
    pet.links.map((link) => ({
      id: link.id,
      title: link.title,
      url: link.url,
    }))
  );
  const [bio, setBio] = useState(pet.bio ?? "");
  const [theme, setTheme] = useState<PetThemeId>(normalizePetTheme(pet.theme));
  const [lostMode, setLostMode] = useState(pet.lostMode);
  const [lostNote, setLostNote] = useState(pet.lostNote ?? "");
  const [contactPhone, setContactPhone] = useState(pet.contactPhone ?? "");
  const [contactWechat, setContactWechat] = useState(pet.contactWechat ?? "");
  const [avatarKey, setAvatarKey] = useState(pet.avatarKey);
  const [coverKey, setCoverKey] = useState(pet.coverKey);
  const [avatarPreview, setAvatarPreview] = useState(pet.avatarUrl);
  const [coverPreview, setCoverPreview] = useState(pet.coverUrl);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const avatarInput = useRef<HTMLInputElement>(null);
  const coverInput = useRef<HTMLInputElement>(null);

  const afterSave = () => {
    if (redirectTo) {
      router.push(redirectTo);
      return;
    }
    router.refresh();
  };

  const { execute: save, isPending: saving } = useAction(savePetAction, {
    onSuccess: ({ data }) => {
      if (!data || data.ok === false) {
        setError(t(`errors.${(data?.code ?? "SAVE_FAILED") as PetErrorCode}`));
        return;
      }
      setError(null);
      afterSave();
    },
    onError: () => setError(t("errors.SAVE_FAILED")),
  });

  const pickImage = async (
    file: File | undefined,
    apply: (key: string, url: string) => void
  ) => {
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const uploaded = await uploadPetImage(file);
      apply(uploaded.objectKey, uploaded.publicUrl);
    } catch {
      setError(t("errors.UPLOAD_FAILED"));
    } finally {
      setUploading(false);
    }
  };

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
    save({
      profileId: pet.id,
      name: name.trim(),
      species,
      breed: breed.trim() || null,
      gender,
      birthday: birthday || null,
      adoptedAt: adoptedAt || null,
      traits: traits.trim() || null,
      weightKg: weightKg.trim() || null,
      neutered: neutered === "unknown" ? null : neutered === "yes",
      vaccinated: vaccinated === "unknown" ? null : vaccinated === "yes",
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
      bio: bio.trim() || null,
      theme,
      lostMode,
      lostNote: lostNote.trim() || null,
      contactPhone: contactPhone.trim() || null,
      contactWechat: contactWechat.trim() || null,
      avatarKey,
      coverKey,
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="pet-name" className={LABEL}>
            {t("form.name")}
          </label>
          <Input
            id="pet-name"
            value={name}
            maxLength={40}
            required
            onChange={(e) => setName(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="pet-species" className={LABEL}>
            {t("form.species")}
          </label>
          <select
            id="pet-species"
            value={species}
            onChange={(e) => setSpecies(e.target.value as typeof species)}
            className={FIELD}
          >
            <option value="dog">{t("species.dog")}</option>
            <option value="cat">{t("species.cat")}</option>
            <option value="other">{t("species.other")}</option>
          </select>
        </div>
        <div>
          <label htmlFor="pet-breed" className={LABEL}>
            {t("form.breed")}
          </label>
          <Input
            id="pet-breed"
            value={breed}
            maxLength={40}
            onChange={(e) => setBreed(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="pet-gender" className={LABEL}>
            {t("form.gender")}
          </label>
          <select
            id="pet-gender"
            value={gender}
            onChange={(e) => setGender(e.target.value as typeof gender)}
            className={FIELD}
          >
            <option value="unknown">{t("gender.unknown")}</option>
            <option value="male">{t("gender.male")}</option>
            <option value="female">{t("gender.female")}</option>
          </select>
        </div>
        <div>
          <label htmlFor="pet-birthday" className={LABEL}>
            {t("form.birthday")}
          </label>
          <Input
            id="pet-birthday"
            type="date"
            value={birthday}
            onChange={(e) => setBirthday(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="pet-adopted-at" className={LABEL}>
            {t("form.adoptedAt")}
          </label>
          <Input
            id="pet-adopted-at"
            type="date"
            value={adoptedAt}
            onChange={(e) => setAdoptedAt(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="pet-weight" className={LABEL}>
            {t("form.weight")}
          </label>
          <Input
            id="pet-weight"
            value={weightKg}
            maxLength={20}
            placeholder={t("form.weightPlaceholder")}
            onChange={(e) => setWeightKg(e.target.value)}
            className={FIELD}
          />
        </div>
        <div>
          <label htmlFor="pet-neutered" className={LABEL}>
            {t("form.neutered")}
          </label>
          <select
            id="pet-neutered"
            value={neutered}
            onChange={(e) =>
              setNeutered(e.target.value as "unknown" | "yes" | "no")
            }
            className={FIELD}
          >
            <option value="unknown">{t("form.unknown")}</option>
            <option value="yes">{t("form.yes")}</option>
            <option value="no">{t("form.no")}</option>
          </select>
        </div>
        <div>
          <label htmlFor="pet-vaccinated" className={LABEL}>
            {t("form.vaccinated")}
          </label>
          <select
            id="pet-vaccinated"
            value={vaccinated}
            onChange={(e) =>
              setVaccinated(e.target.value as "unknown" | "yes" | "no")
            }
            className={FIELD}
          >
            <option value="unknown">{t("form.unknown")}</option>
            <option value="yes">{t("form.yes")}</option>
            <option value="no">{t("form.no")}</option>
          </select>
        </div>
      </div>

      <div>
        <label htmlFor="pet-traits" className={LABEL}>
          {t("form.traits")}
        </label>
        <Input
          id="pet-traits"
          value={traits}
          maxLength={120}
          placeholder={t("form.traitsPlaceholder")}
          onChange={(e) => setTraits(e.target.value)}
          className={FIELD}
        />
        <p className="mt-1 text-[11px] text-[#A6957F]">
          {t("form.traitsHint")}
        </p>
      </div>

      {/* 疫苗 / 健康记录 */}
      <div className={CARD}>
        <div className="mb-2 flex items-center justify-between">
          <p className="text-xs text-[#8A7A6B]">{t("form.records")}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              setRecords([
                ...records,
                {
                  id: crypto.randomUUID(),
                  kind: "health",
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
          <p className="py-2 text-xs text-[#A6957F]">{t("form.noRecords")}</p>
        ) : (
          <div className="space-y-3">
            {records.map((record, index) => (
              <div
                key={record.id}
                className="rounded-xl border border-[#EFE3CF] bg-white/60 p-2.5"
              >
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <label
                      htmlFor={`pet-record-kind-${index}`}
                      className={LABEL}
                    >
                      {t("form.recordKind")}
                    </label>
                    <select
                      id={`pet-record-kind-${index}`}
                      value={record.kind}
                      onChange={(e) =>
                        setRecords(
                          records.map((item, i) =>
                            i === index
                              ? {
                                  ...item,
                                  kind: e.target.value as PetRecordKind,
                                }
                              : item
                          )
                        )
                      }
                      className={FIELD}
                    >
                      <option value="vaccine">
                        {t("records.vaccineTitle")}
                      </option>
                      <option value="health">{t("records.healthTitle")}</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor={`pet-record-title-${index}`}
                      className={LABEL}
                    >
                      {t("form.recordTitle")}
                    </label>
                    <Input
                      id={`pet-record-title-${index}`}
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
                      className={FIELD}
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`pet-record-date-${index}`}
                      className={LABEL}
                    >
                      {t("form.recordedAt")}
                    </label>
                    <Input
                      id={`pet-record-date-${index}`}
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
                      className={FIELD}
                    />
                  </div>
                  {record.kind === "vaccine" ? (
                    <div>
                      <label
                        htmlFor={`pet-record-next-${index}`}
                        className={LABEL}
                      >
                        {t("form.nextDueAt")}
                      </label>
                      <Input
                        id={`pet-record-next-${index}`}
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
                        className={FIELD}
                      />
                    </div>
                  ) : (
                    <div />
                  )}
                  <div className="sm:col-span-2">
                    <label
                      htmlFor={`pet-record-note-${index}`}
                      className={LABEL}
                    >
                      {t("form.recordNote")}
                    </label>
                    <Input
                      id={`pet-record-note-${index}`}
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
                      className={FIELD}
                    />
                  </div>
                </div>
                <div className="mt-2 flex justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() =>
                      setRecords(records.filter((_, i) => i !== index))
                    }
                  >
                    {t("form.removeRecord")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div>
        <label htmlFor="pet-bio" className={LABEL}>
          {t("form.bio")}
        </label>
        <textarea
          id="pet-bio"
          value={bio}
          rows={3}
          maxLength={500}
          onChange={(e) => setBio(e.target.value)}
          className={FIELD}
        />
      </div>

      {/* 页面风格模板 */}
      <PetThemePicker value={theme} onChange={setTheme} />

      {/* 头像 / 封面 */}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className={CARD}>
          <p className="mb-2 text-xs text-[#8A7A6B]">{t("form.avatar")}</p>
          <div className="flex items-center gap-3">
            <div className="size-14 overflow-hidden rounded-full bg-[#F3E9D8]">
              {avatarPreview ? (
                // biome-ignore lint/performance/noImgElement: 用户上传的 R2 图片，next/image 无法优化
                <img
                  src={avatarPreview}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center">
                  🐾
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() => avatarInput.current?.click()}
              >
                {t("form.upload")}
              </Button>
              {avatarKey && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setAvatarKey(null);
                    setAvatarPreview(null);
                  }}
                >
                  {t("form.clear")}
                </Button>
              )}
            </div>
          </div>
          <input
            ref={avatarInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              void pickImage(file, (key, url) => {
                setAvatarKey(key);
                setAvatarPreview(url);
              });
            }}
          />
        </div>

        <div className={CARD}>
          <p className="mb-2 text-xs text-[#8A7A6B]">{t("form.cover")}</p>
          <div className="flex items-center gap-3">
            <div className="h-14 w-20 overflow-hidden rounded-lg bg-[#F3E9D8]">
              {coverPreview ? (
                // biome-ignore lint/performance/noImgElement: 用户上传的 R2 图片，next/image 无法优化
                <img
                  src={coverPreview}
                  alt=""
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center">
                  🐾
                </div>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={uploading}
                onClick={() => coverInput.current?.click()}
              >
                {t("form.upload")}
              </Button>
              {coverKey && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setCoverKey(null);
                    setCoverPreview(null);
                  }}
                >
                  {t("form.clear")}
                </Button>
              )}
            </div>
          </div>
          <input
            ref={coverInput}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.currentTarget.value = "";
              void pickImage(file, (key, url) => {
                setCoverKey(key);
                setCoverPreview(url);
              });
            }}
          />
        </div>
      </div>

      {/* 网盘资料（页面只显示链接，不托管相册 / 视频 / 音频） */}
      <div className={CARD}>
        <div className="mb-2 flex items-center justify-between">
          <div>
            <p className="text-xs text-[#8A7A6B]">{t("form.links")}</p>
            <p className="mt-0.5 text-[11px] text-[#A6957F]">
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
          <p className="py-2 text-xs text-[#A6957F]">{t("form.noLinks")}</p>
        ) : (
          <div className="space-y-3">
            {links.map((link, index) => {
              const invalid =
                link.url.trim().length > 0 && !isNetdiskUrl(link.url);
              return (
                <div
                  key={link.id}
                  className="rounded-xl border border-[#EFE3CF] bg-white/60 p-2.5"
                >
                  <div className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor={`pet-link-title-${index}`}
                        className={LABEL}
                      >
                        {t("form.linkTitle")}
                      </label>
                      <Input
                        id={`pet-link-title-${index}`}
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
                        className={FIELD}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`pet-link-url-${index}`}
                        className={LABEL}
                      >
                        {t("form.linkUrl")}
                      </label>
                      <Input
                        id={`pet-link-url-${index}`}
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
                        className={FIELD}
                      />
                      {invalid && (
                        <p className="mt-1 text-[11px] text-[#A13B2E]">
                          {t("links.invalid")}
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="mt-2 flex justify-end">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setLinks(links.filter((_, i) => i !== index))
                      }
                    >
                      {t("form.removeLink")}
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 丢失模式 */}
      <div className="rounded-2xl border border-[#F0D5B8] bg-[#FDF0E2] p-3.5">
        <label className="flex items-start gap-2.5 text-sm text-[#8A4B1E]">
          <input
            type="checkbox"
            checked={lostMode}
            onChange={(e) => setLostMode(e.target.checked)}
            className="mt-0.5 size-4 accent-[#E07A2F]"
          />
          <span>
            <span className="font-medium">{t("form.lostMode")}</span>
            <span className="mt-0.5 block text-xs text-[#A46A3A]">
              {t("form.lostModeHint")}
            </span>
          </span>
        </label>
        {lostMode && (
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            <Input
              value={contactPhone}
              maxLength={30}
              placeholder={t("form.contactPhone")}
              onChange={(e) => setContactPhone(e.target.value)}
              className={FIELD}
            />
            <Input
              value={contactWechat}
              maxLength={60}
              placeholder={t("form.contactWechat")}
              onChange={(e) => setContactWechat(e.target.value)}
              className={FIELD}
            />
            <div className="sm:col-span-2">
              <Input
                value={lostNote}
                maxLength={200}
                placeholder={t("form.lostNote")}
                onChange={(e) => setLostNote(e.target.value)}
                className={FIELD}
              />
            </div>
          </div>
        )}
      </div>

      {error && (
        <p className="rounded-xl bg-[#FDECEC] px-3 py-2 text-sm text-[#A13B2E]">
          {error}
        </p>
      )}

      <div className="flex justify-end gap-2">
        {redirectTo && (
          <Button asChild variant="ghost">
            <Link href={redirectTo}>{t("account.cancel")}</Link>
          </Button>
        )}
        <Button
          type="submit"
          disabled={saving || uploading || !name.trim()}
          className="bg-[#3B2F26] text-[#FFF8EC] hover:bg-[#2B211A]"
        >
          {saving ? t("form.saving") : t("form.save")}
        </Button>
      </div>
    </form>
  );
}
