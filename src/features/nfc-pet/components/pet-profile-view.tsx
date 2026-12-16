/**
 * 公开的宠物页（NFC 吊牌点开看到的那一页）
 *
 * ## 定位：情感容器，不是数据看板（2026-12-13 情绪化改版）
 *
 * 突出**一个最动人的数字**（陪了你多少天），配一句**每天轮换**的文案，
 * 再加回忆卡、习惯墙、纪念日倒计时、悄悄话和「碰一碰」的仪式感说明。
 *
 * ## 2026-12-13 第五版：按中国用户的习惯重做
 *
 * 工作室的原话：「这些页面内容不适合亚洲人习惯」。这一版：
 *
 * 1. **版式**回到国内宠物 App 的常见样子 —— 封面横幅 + 居中圆形头像压在上
 *    面、名字居中、下面一排「品种 · 性别 · 年龄」和小徽标；不再是欧美杂志
 *    那种大留白 + 超大字号。
 * 2. **隐私默认更保守** —— 由生日 / 到家日推算出来的「陪伴天数」、人类年龄、
 *    每日情话、纪念日倒计时、悄悄话，**只有主人登录后**才看得到；陌生人
 *    看到的是「这是谁、长什么样、走丢了怎么联系」。
 * 3. **补上中国宠物主关心的信息** —— 体重、绝育、疫苗，编辑页可填，
 *    公开页只在填过时显示徽标。
 * 4. **全中文** —— 去掉 `No.XXX`、`WeChat`、`MOONCODA` 这些硬编码英文，
 *    都走 i18n。
 * 5. **文案语气更自然** —— 不再直译英文的浪漫句子。
 *
 * 版式仍然只有一份，五套模板换的是一组颜色 token（`pet-theme.ts`）。
 *
 * ## 2026-12-13 第六版：去掉情感化区块，换成疫苗 / 健康记录
 *
 * 工作室的原话是「这些页面内容不适合亚洲人习惯」之后又补的：小习惯贴纸墙、
 * 「本月 N 条」小报告、心情选择器、悄悄话**全部下掉**；改成国内宠物主真正
 * 关心的「疫苗记录」「健康记录」—— **访客也看得到**，像一本病历。
 *
 * 服务端组件，除了分享 / 复制微信号之外不带 JS。
 */

import { getTranslations } from "next-intl/server";

import { buildPetMoments } from "../lib/pet-moments";
import {
  type PetThemeTokens,
  petThemeTokens,
  withAlpha,
} from "../lib/pet-theme";
import type { PetPublicView, PetRecordView } from "../lib/types";
import { PetContactCard } from "./pet-contact-card";
import { PetLinkCard } from "./pet-link-card";
import { PetShareButton } from "./pet-share-button";

/** 正文与标题 —— 自托管的 Inter；后面是系统里的中文无衬线字体 */
const SANS =
  "var(--font-atelier-inter), -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', system-ui, sans-serif";

/** 小节标题 */
function SectionLabel({
  children,
  right,
  tokens,
}: {
  children: React.ReactNode;
  right?: React.ReactNode;
  tokens: PetThemeTokens;
}) {
  return (
    <div className="mb-3 flex items-baseline justify-between gap-3 px-1">
      <h2
        className="text-[15px] font-semibold tracking-[0.01em]"
        style={{ color: tokens.ink }}
      >
        {children}
      </h2>
      {right !== undefined && (
        <span
          className="shrink-0 text-[11px] tabular-nums"
          style={{ color: tokens.faint }}
        >
          {right}
        </span>
      )}
    </div>
  );
}

/** `2026-12-13` → `2026.12.13`（记录上的日期） */
function recordDate(value: string): string {
  return value.replaceAll("-", ".");
}

/** 一条记录 —— 疫苗 / 健康共用同一份版式 */
function RecordRow({
  record,
  tokens,
  due,
}: {
  record: PetRecordView;
  tokens: PetThemeTokens;
  due: string | null;
}) {
  return (
    <div
      className="flex items-start gap-3 rounded-[16px] px-4 py-3"
      style={{
        background: tokens.surface,
        boxShadow: `0 0 0 1px ${tokens.border}`,
      }}
    >
      <span
        className="mt-1.5 size-2 shrink-0 rounded-full"
        style={{ background: tokens.accent }}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <p
            className="truncate text-[13.5px] font-medium"
            style={{ color: tokens.ink }}
          >
            {record.title}
          </p>
          <span
            className="shrink-0 text-[11px] tabular-nums"
            style={{ color: tokens.faint }}
          >
            {recordDate(record.recordedAt)}
          </span>
        </div>
        {record.note && (
          <p
            className="mt-1 whitespace-pre-line text-[12px] leading-relaxed"
            style={{ color: tokens.muted }}
          >
            {record.note}
          </p>
        )}
        {due && (
          <span
            className="mt-1.5 inline-block rounded-full px-2 py-0.5 text-[10.5px]"
            style={{ background: tokens.tint, color: tokens.muted }}
          >
            {due}
          </span>
        )}
      </div>
    </div>
  );
}

export async function PetProfileView({
  pet,
  locale,
  editHref = null,
  adminHref = null,
  isOwner = false,
}: {
  pet: PetPublicView;
  locale: string;
  /** 主人自己打开时给的编辑入口（独立编辑页） */
  editHref?: string | null;
  /** 管理员打开时给的后台入口 */
  adminHref?: string | null;
  /** 主人自己打开 —— 情感数字 / 纪念日只给 TA 看 */
  isOwner?: boolean;
}) {
  const t = await getTranslations({ locale, namespace: "NfcPet" });
  const tokens = petThemeTokens(pet.theme);

  /* ---------------- 未绑定 / 已停用 ---------------- */
  if (pet.status === "draft" || pet.status === "disabled") {
    const key = pet.status === "draft" ? "unbound" : "disabled";
    return (
      <main
        className="flex min-h-dvh items-center justify-center px-6 py-16"
        style={{ background: tokens.desk, fontFamily: SANS }}
      >
        <div
          className="w-full max-w-sm rounded-[24px] px-7 py-10 text-center"
          style={{
            background: tokens.surface,
            boxShadow: `0 0 0 1px ${tokens.border}`,
          }}
        >
          <div
            className="mx-auto mb-5 flex size-16 items-center justify-center rounded-full text-3xl"
            style={{ background: tokens.tint }}
          >
            🐾
          </div>
          <h1
            className="text-[22px] font-semibold leading-snug"
            style={{ color: tokens.ink }}
          >
            {t(`${key}.title`)}
          </h1>
          <p
            className="mt-2.5 text-[14px] leading-relaxed"
            style={{ color: tokens.muted }}
          >
            {t(`${key}.description`)}
          </p>
        </div>
      </main>
    );
  }

  const moments = buildPetMoments({
    species: pet.species,
    birthday: pet.birthday,
    adoptedAt: pet.adoptedAt,
  });
  const months = moments.ageMonths;
  const ageText =
    months === null
      ? null
      : months < 12
        ? t("ageMonths", { n: months })
        : t("ageYears", { n: Math.floor(months / 12) });
  const showLost = pet.lostMode && (!!pet.contactPhone || !!pet.contactWechat);
  const cover = pet.coverUrl;
  const face = pet.avatarUrl ?? pet.coverUrl;
  const aboutTitle = pet.name
    ? t("aboutNamed", { name: pet.name })
    : t("about");

  const metaLine = [
    t(`species.${pet.species}`),
    pet.breed,
    pet.gender !== "unknown" ? t(`gender.${pet.gender}`) : null,
    ageText,
  ].filter(Boolean) as string[];

  /* ---------------- 体检类事实（只有填过才显示） ---------------- */
  const facts: string[] = [];
  if (pet.weightKg) facts.push(t("facts.weight", { value: pet.weightKg }));
  if (pet.neutered !== null) {
    facts.push(pet.neutered ? t("facts.neutered") : t("facts.notNeutered"));
  }
  if (pet.vaccinated !== null) {
    facts.push(
      pet.vaccinated ? t("facts.vaccinated") : t("facts.notVaccinated")
    );
  }

  /* ---------------- 每日一句话（主人专属） ---------------- */
  const days = moments.daysTogether;
  const quote =
    moments.quoteKind === "anniversary" && moments.nextAnniversary
      ? t("moments.quoteAnniversary", {
          name: pet.name,
          days: moments.nextAnniversary.days,
          kind:
            moments.nextAnniversary.kind === "birthday"
              ? t("moments.kindBirthday")
              : t("moments.kindAdoption"),
        })
      : moments.quoteKind === "humanAge" && moments.humanYears !== null
        ? t("moments.quoteHumanAge", {
            name: pet.name,
            years: Math.floor((moments.ageMonths ?? 0) / 12),
            humanYears: moments.humanYears,
          })
        : moments.quoteKind === "moreLove"
          ? t("moments.quoteMoreLove", { name: pet.name, days: days ?? 0 })
          : moments.quoteKind === "days"
            ? t("moments.quoteDays", { name: pet.name, days: days ?? 0 })
            : t("moments.quoteWelcome", { name: pet.name });

  /* ---------------- 疫苗 / 健康记录（访客也看得到） ---------------- */
  const vaccineRecords = pet.records.filter(
    (record) => record.kind === "vaccine"
  );
  const healthRecords = pet.records.filter(
    (record) => record.kind === "health"
  );

  return (
    <main
      className="min-h-dvh sm:px-6 sm:py-10"
      style={{ background: tokens.desk, fontFamily: SANS }}
    >
      <article
        className="mx-auto w-full max-w-[520px] pb-2 sm:rounded-[28px]"
        style={{
          background: tokens.paper,
          color: tokens.ink,
          boxShadow: `0 0 0 1px ${tokens.border}, 0 32px 64px -40px rgba(60, 42, 24, 0.35)`,
        }}
      >
        {/* ---------------- 封面 + 头像 ---------------- */}
        <header>
          <div
            className="relative mx-3 mt-3 aspect-[16/9] overflow-hidden rounded-[22px]"
            style={{ background: tokens.tint }}
          >
            {cover ? (
              // biome-ignore lint/performance/noImgElement: 用户上传的 R2 图片，next/image 无法优化
              <img
                src={cover}
                alt={pet.name}
                className="size-full object-cover"
                loading="eager"
              />
            ) : (
              <div className="flex size-full items-center justify-center text-6xl">
                🐾
              </div>
            )}

            <div
              className="pointer-events-none absolute inset-0"
              style={{
                background: `linear-gradient(to top, ${withAlpha(
                  tokens.scrim,
                  0.45
                )}, transparent 45%)`,
              }}
            />

            <span
              className="absolute left-3 top-3 rounded-full px-2.5 py-1 text-[10px] backdrop-blur-md"
              style={{
                background: withAlpha(tokens.surface, 0.82),
                color: tokens.muted,
              }}
            >
              {t("tagNo", { code: pet.code })}
            </span>

            {/* 主人 / 管理员才看得到 —— 公开访客没有任何编辑入口 */}
            {(editHref || adminHref) && (
              <div className="absolute right-3 top-3 z-10 flex items-center gap-2">
                {editHref && (
                  <a
                    href={editHref}
                    className="rounded-full px-3 py-1.5 text-[11px] font-medium shadow-sm backdrop-blur-md"
                    style={{
                      background: withAlpha(tokens.surface, 0.9),
                      color: tokens.ink,
                    }}
                  >
                    ✎ {t("editThisPage")}
                  </a>
                )}
                {adminHref && (
                  <a
                    href={adminHref}
                    className="rounded-full px-3 py-1.5 text-[11px] font-medium backdrop-blur-md"
                    style={{
                      background: withAlpha(tokens.scrim, 0.55),
                      color: tokens.onPhoto,
                    }}
                  >
                    {t("adminFill")}
                  </a>
                )}
              </div>
            )}
          </div>

          {/* 圆形头像压在封面上 */}
          <div className="relative -mt-12 flex justify-center">
            <div
              className="size-24 overflow-hidden rounded-full"
              style={{
                background: tokens.tint,
                boxShadow: `0 0 0 4px ${tokens.paper}, 0 14px 30px -18px rgba(60, 42, 24, 0.5)`,
              }}
            >
              {face ? (
                // biome-ignore lint/performance/noImgElement: 用户上传的 R2 图片，next/image 无法优化
                <img
                  src={face}
                  alt={pet.name}
                  className="size-full object-cover"
                />
              ) : (
                <div className="flex size-full items-center justify-center text-3xl">
                  🐾
                </div>
              )}
            </div>
          </div>

          <div className="px-6 pt-3 text-center">
            <h1
              className="text-[26px] font-semibold leading-tight"
              style={{ color: tokens.ink }}
            >
              {pet.name}
            </h1>
            {metaLine.length > 0 && (
              <p className="mt-1.5 text-[13px]" style={{ color: tokens.muted }}>
                {metaLine.join(" · ")}
              </p>
            )}

            {facts.length > 0 && (
              <div className="mt-3 flex flex-wrap justify-center gap-1.5">
                {facts.map((fact) => (
                  <span
                    key={fact}
                    className="rounded-full px-2.5 py-1 text-[11px]"
                    style={{ background: tokens.tint, color: tokens.muted }}
                  >
                    {fact}
                  </span>
                ))}
              </div>
            )}

            {pet.traits.length > 0 && (
              <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                {pet.traits.map((trait) => (
                  <span
                    key={trait}
                    className="rounded-full px-2.5 py-1 text-[11px]"
                    style={{
                      background: withAlpha(tokens.accent, 0.14),
                      color: tokens.ink,
                    }}
                  >
                    {trait}
                  </span>
                ))}
              </div>
            )}

            {/* 每日一句话 —— 只给主人 */}
            {isOwner && (
              <p
                className="mt-4 text-[13.5px] leading-relaxed"
                style={{ color: tokens.muted }}
              >
                {quote}
              </p>
            )}
          </div>
        </header>

        {/* ---------------- 陪伴天数：只给主人 ---------------- */}
        {isOwner && moments.daysTogether !== null && (
          <section className="px-6 pt-7 text-center">
            <div
              className="rounded-[20px] px-5 py-5"
              style={{ background: tokens.tint }}
            >
              <div className="flex items-end justify-center gap-1.5">
                <span
                  className="text-[52px] font-semibold leading-none tabular-nums"
                  style={{ color: tokens.ink }}
                >
                  {moments.daysTogether}
                </span>
                <span
                  className="pb-1.5 text-[14px] font-medium"
                  style={{ color: tokens.muted }}
                >
                  {t("moments.daysUnit")}
                </span>
              </div>
              <p className="mt-1.5 text-[12px]" style={{ color: tokens.muted }}>
                {t("moments.daysCaption", { name: pet.name })}
              </p>
              <span
                className="mt-2.5 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10.5px]"
                style={{ background: tokens.surface, color: tokens.muted }}
              >
                <span
                  className="size-1.5 rounded-full"
                  style={{ background: tokens.accent }}
                />
                {t("moments.plusOne")}
              </span>
            </div>
          </section>
        )}

        {/* ---------------- 丢失模式：联系方式 ---------------- */}
        {showLost && (
          <PetContactCard
            phone={pet.contactPhone}
            wechat={pet.contactWechat}
            note={pet.lostNote}
            theme={pet.theme}
          />
        )}

        {/* ---------------- 纪念日倒计时：只给主人 ---------------- */}
        {isOwner && moments.nextAnniversary && (
          <section className="px-4 pt-6">
            <div
              className="flex items-center gap-3 rounded-[18px] px-4 py-3.5"
              style={{
                background: tokens.surface,
                boxShadow: `0 0 0 1px ${tokens.border}`,
              }}
            >
              <span
                className="flex size-10 shrink-0 items-center justify-center rounded-full text-[18px]"
                style={{ background: tokens.tint }}
                aria-hidden="true"
              >
                🎂
              </span>
              <div className="min-w-0 flex-1">
                <p
                  className="text-[13.5px] font-medium leading-snug"
                  style={{ color: tokens.ink }}
                >
                  {moments.nextAnniversary.days === 0
                    ? t(
                        moments.nextAnniversary.kind === "birthday"
                          ? "moments.anniversaryTodayBirthday"
                          : "moments.anniversaryTodayAdoption",
                        { name: pet.name }
                      )
                    : t(
                        moments.nextAnniversary.kind === "birthday"
                          ? "moments.anniversaryBirthday"
                          : "moments.anniversaryAdoption",
                        { name: pet.name, days: moments.nextAnniversary.days }
                      )}
                </p>
                <p
                  className="mt-0.5 text-[11.5px]"
                  style={{ color: tokens.muted }}
                >
                  {t("moments.anniversaryHint")}
                </p>
              </div>
            </div>
          </section>
        )}

        {/* ---------------- 关于 ---------------- */}
        {pet.bio && (
          <section className="px-6 pt-8">
            <SectionLabel tokens={tokens}>{aboutTitle}</SectionLabel>
            <p
              className="whitespace-pre-line text-[14.5px] leading-[1.8]"
              style={{ color: tokens.ink }}
            >
              {pet.bio}
            </p>
          </section>
        )}

        {/* ---------------- 网盘资料（访客也看得到） ---------------- */}
        {pet.links.length > 0 && (
          <section className="px-6 pt-8">
            <SectionLabel
              tokens={tokens}
              right={t("links.count", { n: pet.links.length })}
            >
              {t("links.title")}
            </SectionLabel>
            <div className="space-y-2">
              {pet.links.map((link) => (
                <PetLinkCard
                  key={link.id}
                  link={link}
                  theme={pet.theme}
                  openLabel={t("links.open")}
                  untitledLabel={t("links.untitled")}
                />
              ))}
            </div>
            <p
              className="mt-2 px-1 text-[11px]"
              style={{ color: tokens.faint }}
            >
              {t("links.notice")}
            </p>
            {editHref && (
              <a
                href={editHref}
                className="mt-1 inline-block px-1 text-[12px] font-medium underline"
                style={{ color: tokens.accent }}
              >
                {t("links.editHint")}
              </a>
            )}
          </section>
        )}

        {/* 没有链接 + 主人：提示去加一条 */}
        {isOwner && pet.links.length === 0 && (
          <section className="px-6 pt-8">
            <div
              className="rounded-[18px] px-5 py-5 text-center"
              style={{ background: tokens.tint }}
            >
              <p className="text-[13px]" style={{ color: tokens.muted }}>
                {t("links.empty")}
              </p>
              {editHref && (
                <a
                  href={editHref}
                  className="mt-1.5 inline-block text-[12px] font-medium underline"
                  style={{ color: tokens.accent }}
                >
                  {t("links.addHint")}
                </a>
              )}
            </div>
          </section>
        )}

        {/* ---------------- 疫苗记录（访客也看得到） ---------------- */}
        {vaccineRecords.length > 0 && (
          <section className="px-6 pt-8">
            <SectionLabel
              tokens={tokens}
              right={t("records.count", { n: vaccineRecords.length })}
            >
              {t("records.vaccineTitle")}
            </SectionLabel>
            <div className="space-y-2">
              {vaccineRecords.map((record) => (
                <RecordRow
                  key={record.id}
                  record={record}
                  tokens={tokens}
                  due={
                    record.nextDueAt
                      ? t("records.nextDue", {
                          date: recordDate(record.nextDueAt),
                        })
                      : null
                  }
                />
              ))}
            </div>
          </section>
        )}

        {/* ---------------- 健康记录（访客也看得到） ---------------- */}
        {healthRecords.length > 0 && (
          <section className="px-6 pt-8">
            <SectionLabel
              tokens={tokens}
              right={t("records.count", { n: healthRecords.length })}
            >
              {t("records.healthTitle")}
            </SectionLabel>
            <div className="space-y-2">
              {healthRecords.map((record) => (
                <RecordRow
                  key={record.id}
                  record={record}
                  tokens={tokens}
                  due={
                    record.nextDueAt
                      ? t("records.nextDue", {
                          date: recordDate(record.nextDueAt),
                        })
                      : null
                  }
                />
              ))}
            </div>
            {editHref && (
              <a
                href={editHref}
                className="mt-2 inline-block px-1 text-[12px] font-medium underline"
                style={{ color: tokens.accent }}
              >
                {t("records.editHint")}
              </a>
            )}
          </section>
        )}

        {/* 空记录 + 主人：给一个去补录的入口 */}
        {isOwner && pet.records.length === 0 && (
          <section className="px-6 pt-8">
            <div
              className="rounded-[18px] px-5 py-5 text-center"
              style={{ background: tokens.tint }}
            >
              <p className="text-[13px]" style={{ color: tokens.muted }}>
                {t("records.empty")}
              </p>
              {editHref && (
                <a
                  href={editHref}
                  className="mt-1.5 inline-block text-[12px] font-medium underline"
                  style={{ color: tokens.accent }}
                >
                  {t("records.addHint")}
                </a>
              )}
            </div>
          </section>
        )}

        {/* ---------------- 碰一碰 ---------------- */}
        <section className="px-4 pt-8">
          <div
            className="flex items-start gap-3.5 rounded-[18px] px-4 py-4"
            style={{
              background: tokens.surface,
              boxShadow: `0 0 0 1px ${tokens.border}`,
            }}
          >
            <span
              className="flex size-10 shrink-0 items-center justify-center rounded-[12px] text-[18px]"
              style={{ background: tokens.tint }}
              aria-hidden="true"
            >
              📲
            </span>
            <div className="min-w-0">
              <p
                className="text-[13.5px] font-medium"
                style={{ color: tokens.ink }}
              >
                {t("nfc.headline")}
              </p>
              <p
                className="mt-1 text-[12px] leading-relaxed"
                style={{ color: tokens.muted }}
              >
                {t("nfc.body", { name: pet.name })}
              </p>
            </div>
          </div>
        </section>

        {/* ---------------- 分享 ---------------- */}
        <div className="px-4 pt-4">
          <PetShareButton
            title={pet.name}
            text={isOwner ? quote : t("share.guestText", { name: pet.name })}
            theme={pet.theme}
          />
        </div>

        <footer className="mt-8 px-6 py-7 text-center">
          <p className="text-[11px]" style={{ color: tokens.faint }}>
            🐾 {t("footer", { code: pet.code })}
          </p>
        </footer>
      </article>
    </main>
  );
}
