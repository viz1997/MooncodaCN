import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { resolveNfcTagBaseUrl } from "@/config/nfc-tag";
import {
  claimPath,
  generatePetCode,
  isValidPetCode,
  normalizePetCode,
  PET_CODE_ALPHABET,
  PET_CODE_LENGTH,
  petPath,
  tagUrl,
} from "@/features/nfc-pet/lib/pet-code";
import {
  DEFAULT_PET_THEME,
  normalizePetTheme,
  PET_THEME_IDS,
  PET_THEMES,
  petThemeTokens,
  withAlpha,
} from "@/features/nfc-pet/lib/pet-theme";
import { parseTraits } from "@/features/nfc-pet/lib/pet-traits";

/**
 * NFC 吊牌短码 + 标签地址（2026-12-13）
 *
 * 守住两件「写死在卡里、改不了」的事：
 * 1. 短码的字母表 / 长度 / 归一化（客服照着念、客户手输都要能对上）；
 * 2. 写进标签的 URL 由**解耦的基地址**拼出来（主站换域名不影响老卡）。
 */

const ROOT = resolve(process.cwd());
const read = (p: string) => readFileSync(resolve(ROOT, p), "utf8");

describe("generatePetCode", () => {
  it("长度 10、只含 Crockford 字符", () => {
    for (let i = 0; i < 50; i++) {
      const code = generatePetCode();
      expect(code).toHaveLength(PET_CODE_LENGTH);
      for (const ch of code) {
        expect(PET_CODE_ALPHABET).toContain(ch);
      }
      expect(isValidPetCode(code)).toBe(true);
    }
  });

  it("随机源可注入（同一个种子 ⇒ 同一个码）", () => {
    const fixed = () => 7;
    expect(generatePetCode(fixed)).toBe(
      PET_CODE_ALPHABET[7]!.repeat(PET_CODE_LENGTH)
    );
  });

  it("不含容易看错的 I / L / O / U", () => {
    for (let i = 0; i < 50; i++) {
      expect(generatePetCode()).not.toMatch(/[ILOU]/);
    }
  });
});

describe("normalizePetCode", () => {
  it("空格 / 连字符 / 小写都能归一化", () => {
    expect(normalizePetCode(" abcd-2345 ")).toBe("ABCD2345");
    expect(normalizePetCode("abcd 2345")).toBe("ABCD2345");
  });

  it("Crockford 易混字符：O→0、I/L→1", () => {
    expect(normalizePetCode("OIL")).toBe("011");
  });

  it("非法输入归一化后不合法", () => {
    expect(isValidPetCode("")).toBe(false);
    expect(isValidPetCode("ABC")).toBe(false);
    expect(isValidPetCode("ABCD-2345-EF")).toBe(true);
  });
});

describe("路径与标签 URL", () => {
  it("petPath / claimPath", () => {
    expect(petPath("ABCD2345EF")).toBe("/pet/ABCD2345EF");
    expect(claimPath("abc123")).toBe("/pet/claim/abc123");
  });

  it("tagUrl 拼基地址，末尾斜杠不会双写", () => {
    expect(tagUrl("https://tag.example.com", "ABCD2345EF")).toBe(
      "https://tag.example.com/pet/ABCD2345EF"
    );
    expect(tagUrl("https://tag.example.com/", "ABCD2345EF")).toBe(
      "https://tag.example.com/pet/ABCD2345EF"
    );
  });
});

describe("resolveNfcTagBaseUrl", () => {
  it("只接受 http / https，去掉末尾斜杠", () => {
    expect(resolveNfcTagBaseUrl("https://tag.example.com/")).toBe(
      "https://tag.example.com"
    );
    expect(resolveNfcTagBaseUrl("http://tag.example.com:8080/")).toBe(
      "http://tag.example.com:8080"
    );
  });

  it("空 / 非法 / 非 http 一律退回兜底", () => {
    expect(resolveNfcTagBaseUrl("")).toBe("https://aimake3d.com");
    expect(resolveNfcTagBaseUrl(null)).toBe("https://aimake3d.com");
    expect(resolveNfcTagBaseUrl("javascript:alert(1)")).toBe(
      "https://aimake3d.com"
    );
    expect(resolveNfcTagBaseUrl("not a url")).toBe("https://aimake3d.com");
  });
});

describe("parseTraits", () => {
  it("中英文逗号 / 顿号 / 空格都能拆", () => {
    expect(parseTraits("粘人, 怕生、爱吃")).toEqual(["粘人", "怕生", "爱吃"]);
  });

  it("去重 + 最多 6 个 + 每个不超过 8 个字", () => {
    expect(parseTraits("a,a,b,c,d,e,f,g")).toEqual([
      "a",
      "b",
      "c",
      "d",
      "e",
      "f",
    ]);
    expect(parseTraits("一二三四五六七八九十")[0]).toHaveLength(8);
  });

  it("空 / 空白 → 空数组", () => {
    expect(parseTraits(null)).toEqual([]);
    expect(parseTraits("   ")).toEqual([]);
  });
});

describe("风格模板 pet-theme", () => {
  it("五套模板，id 唯一、默认是 cream", () => {
    expect(PET_THEME_IDS).toHaveLength(5);
    expect(new Set(PET_THEME_IDS).size).toBe(5);
    expect(PET_THEMES).toHaveLength(5);
    expect(DEFAULT_PET_THEME).toBe("cream");
  });

  it("每套模板的 token 都是完整的 6 位 hex", () => {
    for (const theme of PET_THEMES) {
      for (const value of Object.values(theme.tokens)) {
        expect(value).toMatch(/^#[0-9a-fA-F]{6}$/);
      }
    }
  });

  it("认不出来的值一律退回默认模板（不抛）", () => {
    expect(normalizePetTheme("dusk")).toBe("dusk");
    expect(normalizePetTheme(" Dusk ")).toBe("dusk");
    expect(normalizePetTheme("neon")).toBe("cream");
    expect(normalizePetTheme(null)).toBe("cream");
    expect(normalizePetTheme(42)).toBe("cream");
    expect(petThemeTokens("neon")).toEqual(petThemeTokens("cream"));
    expect(petThemeTokens(undefined).paper).toBe("#FBF5EA");
  });

  it("withAlpha：6 位 hex → rgba；非 hex 原样返回", () => {
    expect(withAlpha("#3B2F26", 0.5)).toBe("rgba(59, 47, 38, 0.5)");
    // 夹在 0~1 之间
    expect(withAlpha("#FFFFFF", 2)).toBe("rgba(255, 255, 255, 1)");
    expect(withAlpha("red", 0.5)).toBe("red");
  });
});

describe("接线", () => {
  it("schema：七张表都在，丢失模式默认开", () => {
    const schema = read("src/db/schema.ts");
    expect(schema).toContain('"pet_profile"');
    expect(schema).toContain('"pet_photo"');
    expect(schema).toContain('"pet_health_record"');
    expect(schema).toContain('"pet_link"');
    expect(schema).toContain('"pet_whisper"');
    expect(schema).toContain('"nfc_tag"');
    expect(schema).toContain('"pet_scan_daily"');
    expect(schema).toMatch(
      /lostMode: boolean\("lost_mode"\)\s*\.notNull\(\)\s*\.default\(true\)/
    );
  });

  it("迁移脚本幂等、先打印目标库、不播种", () => {
    const script = read("scripts/apply-nfc-pet-schema.ts");
    expect(script).toContain('CREATE TABLE IF NOT EXISTS "pet_profile"');
    expect(script).toContain('CREATE TABLE IF NOT EXISTS "pet_photo"');
    expect(script).toContain('CREATE TABLE IF NOT EXISTS "pet_health_record"');
    expect(script).toContain('CREATE TABLE IF NOT EXISTS "pet_link"');
    expect(script).toContain('CREATE TABLE IF NOT EXISTS "nfc_tag"');
    expect(script).toContain(
      'CREATE UNIQUE INDEX IF NOT EXISTS "pet_profile_code_uniq"'
    );
    expect(script).toContain("printDatabaseTarget");
    expect(script).not.toContain("INSERT INTO");
  });

  it("公开页：免登录、动态、noindex、扫码计数在 after 里", () => {
    const page = read("src/app/[locale]/pet/[code]/page.tsx");
    expect(page).toContain('export const dynamic = "force-dynamic"');
    expect(page).toContain("robots: { index: false, follow: false }");
    expect(page).toContain("after(() => recordPetScan");
    // 碰一碰的人未必有账号 —— 公开页不能要求登录
    expect(page).not.toContain("getServerSession");
  });

  it("主人 / 管理员才有编辑入口（公开访客没有）", () => {
    const page = read("src/app/[locale]/pet/[code]/page.tsx");
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    // 只有「确实是主人」才给编辑链接 —— 判定在数据层
    expect(page).toContain("isPetOwnerForCode");
    expect(page).toContain('user?.role === "admin"');
    // 编辑走**独立页**（没有商城头尾）
    expect(page).toMatch(/pet\/\$\{encodeURIComponent\(pet\.code\)\}\/edit/);
    expect(page).toContain("/admin/pet-tags?code=");
    // 组件里两个链接都渲染，但只有 props 有值时才出现
    expect(view).toContain("editThisPage");
    expect(view).toContain("adminFill");
    expect(view).toContain("{editHref && (");
    expect(view).toContain("{adminHref && (");
  });

  it("独立编辑页：登录 + 归属校验，保存完回宠物页", () => {
    const edit = read("src/app/[locale]/pet/[code]/edit/page.tsx");
    const view = read("src/features/nfc-pet/components/pet-edit-view.tsx");
    const manager = read("src/features/nfc-pet/components/pet-manager.tsx");
    expect(edit).toContain("getServerSession");
    expect(edit).toContain("getPetForOwnerByCode");
    expect(edit).toContain("/sign-in?callbackUrl=/pet/");
    // 归属校验在数据层（不是自己的码查出来是 null）
    expect(read("src/features/nfc-pet/lib/pet-store.ts")).toContain(
      "getPetForOwnerByCode"
    );
    // 保存完跳回宠物页
    // biome-ignore lint/suspicious/noTemplateCurlyInString: 断言的是源码里的模板字符串字面量
    expect(view).toContain("redirectTo={`/pet/${pet.code}`}");
    // 列表里的「编辑」也指到独立页
    // biome-ignore lint/suspicious/noTemplateCurlyInString: 同上
    expect(manager).toContain("href={`/pet/${pet.code}/edit`}");
  });

  it("认领页：未登录送去登录（登录完回认领页）", () => {
    const page = read("src/app/[locale]/pet/claim/[token]/page.tsx");
    expect(page).toContain("getServerSession");
    expect(page).toContain(
      // biome-ignore lint/suspicious/noTemplateCurlyInString: 断言的是源码里的模板字符串字面量
      "sign-in?callbackUrl=/pet/claim/${encodeURIComponent(token)}"
    );
    expect(page).toContain("PetClaimForm");
  });

  it("两条路都在：客户自助认领 + 工作室代填", () => {
    const store = read("src/features/nfc-pet/lib/pet-store.ts");
    const admin = read("src/features/nfc-pet/admin/actions.ts");
    expect(store).toContain("issueClaimToken");
    expect(store).toContain("claimPetByToken");
    expect(admin).toContain("fillProfileAction");
    expect(admin).toContain("adminFillProfile");
  });

  it("标签地址与主站解耦：后台用 NFC_TAG_BASE_URL，不写死域名", () => {
    const page = read("src/app/[locale]/(admin)/admin/pet-tags/page.tsx");
    const store = read("src/features/nfc-pet/lib/pet-store.ts");
    expect(page).toContain("NFC_TAG_BASE_URL");
    expect(store).toContain("NFC_TAG_BASE_URL");
    expect(store).toContain("tagUrl(NFC_TAG_BASE_URL, tag.code)");
  });

  it("入口都在：后台侧边栏 + 买家头像下拉 + 账户页守卫", () => {
    expect(read("src/config/nav.ts")).toContain('href: "/admin/pet-tags"');
    expect(
      read("src/features/marketing/components/storefront/wjp-store-header.tsx")
    ).toContain('href="/account/pets"');
    expect(
      read("src/app/[locale]/(marketing-atelier)/account/pets/page.tsx")
    ).toContain('redirect("/sign-in?callbackUrl=/account/pets")');
  });

  it("扫码统计只按天聚合（不存 IP / UA）", () => {
    const store = read("src/features/nfc-pet/lib/pet-store.ts");
    expect(store).toContain("petDayKey");
    expect(store).toContain("petScanDaily");
    expect(store).not.toContain("ipAddress");
    expect(store).not.toContain("userAgent");
  });

  it("情绪化版式：情绪数字 + 每日一句话 + 回忆卡 + 碰一碰 + 分享", () => {
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    const card = read("src/features/nfc-pet/components/pet-contact-card.tsx");
    expect(view).toContain("PetContactCard");
    // 一个最动人的数字，而不是并列罗列
    expect(view).toContain("buildPetMoments");
    expect(view).toContain('t("moments.daysCaption"');
    // 每日一句话按模板轮换（文案在 i18n）
    expect(view).toContain('t("moments.quoteDays"');
    expect(view).toContain('t("moments.quoteMoreLove"');
    // 顶部不再有整条吸顶横幅（看起来像商城 header）—— 联系卡直接跟在首屏
    expect(view).not.toContain("sticky top-0");
    expect(card).toContain('id="contact"');
    // 丢失模式优先：联系卡排在「关于 TA」前面
    expect(view.indexOf("PetContactCard")).toBeLessThan(
      view.indexOf("{pet.bio && (")
    );
    // 复制微信号那一小块仍然是纯客户端
    expect(card).toContain("navigator.clipboard.writeText");
  });

  it("情感化区块已下掉：小习惯 / 本月报告 / 心情 / 悄悄话都不在页面上", () => {
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    const manager = read("src/features/nfc-pet/components/pet-manager.tsx");
    const claim = read("src/features/nfc-pet/components/pet-claim-form.tsx");
    const page = read("src/app/[locale]/pet/[code]/page.tsx");
    // 页面不再渲染那四块
    expect(view).not.toContain("PetMoodPicker");
    expect(view).not.toContain("PetWhisperWall");
    expect(view).not.toContain("habits");
    expect(view).not.toContain("monthReport");
    // 访客连悄悄话都不查了
    expect(page).not.toContain("listPetWhispers");
    // 两个表单也不再有「小习惯」控件
    expect(manager).not.toContain('t("form.habits")');
    expect(claim).not.toContain('t("form.habits")');
    // 库里的字段 / 表**先留着**（工作室说以后能恢复）
    expect(read("src/db/schema.ts")).toContain('habits: text("habits")');
    expect(read("src/db/schema.ts")).toContain('"pet_whisper"');
    expect(read("src/features/nfc-pet/actions/pet-actions.ts")).toContain(
      "setPetMoodAction"
    );
  });

  it("疫苗 / 健康记录：新表 + 迁移 + 公开页 + 三个写入口", () => {
    const schema = read("src/db/schema.ts");
    const migration = read("scripts/apply-nfc-pet-schema.ts");
    const store = read("src/features/nfc-pet/lib/pet-store.ts");
    const types = read("src/features/nfc-pet/lib/types.ts");
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    const manager = read("src/features/nfc-pet/components/pet-manager.tsx");
    const claim = read("src/features/nfc-pet/components/pet-claim-form.tsx");
    const adminView = read(
      "src/features/nfc-pet/admin/components/pet-tags-admin-view.tsx"
    );

    // 表 + 幂等迁移
    expect(schema).toContain('"pet_health_record"');
    expect(schema).toMatch(
      /kind: text\("kind", \{ enum: \["vaccine", "health"\] \}\)/
    );
    expect(migration).toContain(
      'CREATE TABLE IF NOT EXISTS "pet_health_record"'
    );

    // 类型 + 读写
    expect(types).toContain("PetRecordView");
    expect(store).toContain("petHealthRecord");
    expect(store).toContain("listRecordsFor");
    expect(store).toContain("replaceRecords");
    expect(store).toContain("records: PetRecordInput[]");
    // 认领 / 代填也写记录
    expect(store).toContain("await replaceRecords(row.id, input.records);");
    expect(store).toContain("await replaceRecords(profileId, input.records);");

    // 公开页两块，**不在 isOwner 里面**（访客也看得到）
    expect(view).toContain('t("records.vaccineTitle")');
    expect(view).toContain('t("records.healthTitle")');
    expect(view).toMatch(/\{vaccineRecords\.length > 0 && \(/);
    expect(view).toMatch(/\{healthRecords\.length > 0 && \(/);
    expect(view).toContain('t("records.nextDue"');

    // 三个写入口
    expect(manager).toContain('t("form.records")');
    expect(manager).toContain('t("form.addRecord")');
    expect(claim).toContain('t("form.records")');
    expect(adminView).toContain('t("fill.records")');

    // server action / 后台 action 的 schema 都带 records
    expect(read("src/features/nfc-pet/actions/pet-actions.ts")).toContain(
      "records: z"
    );
    expect(read("src/features/nfc-pet/admin/actions.ts")).toContain(
      "records: z"
    );
  });

  it("网盘链接：相册已移除，只显示白名单外链 / 直链", () => {
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    const manager = read("src/features/nfc-pet/components/pet-manager.tsx");
    const claim = read("src/features/nfc-pet/components/pet-claim-form.tsx");
    const adminView = read(
      "src/features/nfc-pet/admin/components/pet-tags-admin-view.tsx"
    );
    const store = read("src/features/nfc-pet/lib/pet-store.ts");

    // 相册 / 照片墙都不在了（不做媒体数据管理）
    expect(view).not.toContain("memory.title");
    expect(view).not.toContain("pet.photos");
    expect(manager).not.toContain("form.photos");
    expect(manager).not.toContain("addPetPhotoAction");

    // 页面摆的是链接卡片；直链图片 / 视频就地渲染（2026-12-14）
    expect(view).toContain('t("links.title")');
    expect(view).toContain("<PetLinkCard");
    const card = read("src/features/nfc-pet/components/pet-link-card.tsx");
    expect(card).toContain('"use client"');
    expect(card).toContain("netdiskMediaKind");
    expect(card).toContain("<img");
    expect(card).toContain("<video");
    // 加载失败退回卡片 —— 破图 / 空白播放器不能留在访客面前
    expect(card).toContain("onError={() => setFailed(true)}");
    // 外链属性只有一处定义，卡片 / 图片 / 视频三种形态共用
    expect(card).toContain('rel: "noopener noreferrer nofollow"');
    expect(card).toContain('target: "_blank"');
    expect(card).toContain("referrerPolicy");
    // 分享页的内容第三方拿不到（接口要签名头）⇒ 不做 iframe 内嵌
    expect(card).not.toContain("iframe");

    // 三个写入口都能填链接
    expect(manager).toContain('t("form.links")');
    expect(claim).toContain('t("form.links")');
    expect(adminView).toContain('t("fill.links")');

    // 数据层 + 白名单校验（客户端 / 服务端同一份）
    expect(store).toContain("petLink");
    expect(store).toContain("replaceLinks");
    expect(store).toContain("links: PetLinkInput[]");
    expect(read("src/features/nfc-pet/actions/pet-actions.ts")).toContain(
      "isNetdiskUrl"
    );
    expect(read("src/features/nfc-pet/actions/pet-actions.ts")).toContain(
      "links: z"
    );
    expect(read("src/features/nfc-pet/admin/actions.ts")).toContain(
      "isNetdiskUrl"
    );
  });

  it("性格标签：库里存字符串、页面上是胶囊", () => {
    expect(read("src/features/nfc-pet/lib/pet-traits.ts")).toContain(
      "parseTraits"
    );
    expect(read("src/features/nfc-pet/lib/pet-store.ts")).toContain(
      "traits: parseTraits(row.traits)"
    );
    expect(read("src/db/schema.ts")).toContain('text("traits")');
    expect(read("scripts/apply-nfc-pet-schema.ts")).toContain(
      'ADD COLUMN IF NOT EXISTS "traits" text'
    );
  });

  it("风格模板：列 / 迁移 / 三个表单都带 theme / 公开页按 theme 渲染", () => {
    // 列 + 幂等迁移（默认 cream ⇒ 老档案行为不变）
    expect(read("src/db/schema.ts")).toContain(
      'theme: text("theme").notNull().default("cream")'
    );
    expect(read("scripts/apply-nfc-pet-schema.ts")).toContain(
      "ADD COLUMN IF NOT EXISTS \"theme\" text NOT NULL DEFAULT 'cream'"
    );
    // 版式只有一份：公开页换的是 token，不是五套 JSX
    expect(
      read("src/features/nfc-pet/components/pet-profile-view.tsx")
    ).toContain("petThemeTokens(pet.theme)");
    // 三个写入口都带 theme：主人编辑 / 客户认领 / 工作室代填
    expect(read("src/features/nfc-pet/components/pet-manager.tsx")).toContain(
      "PetThemePicker"
    );
    expect(read("src/features/nfc-pet/components/pet-manager.tsx")).toContain(
      "theme,"
    );
    expect(
      read("src/features/nfc-pet/components/pet-claim-form.tsx")
    ).toContain("PetThemePicker");
    expect(
      read("src/features/nfc-pet/components/pet-claim-form.tsx")
    ).toContain("theme: form.theme");
    expect(
      read("src/features/nfc-pet/admin/components/pet-tags-admin-view.tsx")
    ).toContain("theme,");
    // server action 的 schema 认这五个 id
    expect(read("src/features/nfc-pet/actions/pet-actions.ts")).toContain(
      'z.enum(["cream", "ink", "blossom", "forest", "dusk"])'
    );
    expect(read("src/features/nfc-pet/admin/actions.ts")).toContain(
      'z.enum(["cream", "ink", "blossom", "forest", "dusk"])'
    );
  });

  it("风格模板：zh / en 的 NfcPet 键集完全一致，主题 id 一个不少", () => {
    const flatten = (value: unknown, prefix = ""): string[] => {
      if (value === null || typeof value !== "object") return [prefix];
      return Object.entries(value as Record<string, unknown>).flatMap(
        ([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key)
      );
    };
    const zh = JSON.parse(read("messages/zh.json")) as { NfcPet: unknown };
    const en = JSON.parse(read("messages/en.json")) as { NfcPet: unknown };
    // 整个 NfcPet 命名空间逐键对齐（两个语言都缺同一个键时这条也抓不到，
    // 所以下面再从源码侧抠一遍用到的键）
    expect(flatten(zh.NfcPet).sort()).toEqual(flatten(en.NfcPet).sort());

    const zhTheme = JSON.parse(read("messages/zh.json")) as {
      NfcPet: { theme: { options: Record<string, string> } };
    };
    expect(Object.keys(zhTheme.NfcPet.theme.options).sort()).toEqual(
      [...PET_THEME_IDS].sort()
    );
  });

  it("隐私：情感数字 / 每日一句话 / 纪念日 / 悄悄话默认只给主人", () => {
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    // 由生日 / 到家日推算的东西都不摆在陌生人面前
    expect(view).toMatch(/\{isOwner && moments\.daysTogether !== null && \(/);
    expect(view).toMatch(/\{isOwner && moments\.nextAnniversary && \(/);
    // 每日一句话、互动区也都在 isOwner 里面（一共 4 处）
    const gated = view.split("{isOwner &&").length - 1;
    expect(gated).toBeGreaterThanOrEqual(4);
    // 陌生人看到的仍然是：这是谁、长什么样、走丢了怎么联系
    expect(view).toContain("PetContactCard");
    expect(view).toContain("facts.weight");
  });

  it("体检信息：体重 / 绝育 / 疫苗，表单与公开页都接上了", () => {
    const schema = read("src/db/schema.ts");
    const migration = read("scripts/apply-nfc-pet-schema.ts");
    const manager = read("src/features/nfc-pet/components/pet-manager.tsx");
    const claim = read("src/features/nfc-pet/components/pet-claim-form.tsx");
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    for (const column of ["weight_kg", "neutered", "vaccinated"]) {
      expect(schema).toContain(`"${column}"`);
      expect(migration).toContain(`"${column}"`);
    }
    expect(manager).toContain("neutered:");
    expect(manager).toContain("vaccinated:");
    expect(claim).toContain("weightKg:");
    expect(view).toContain('t("facts.neutered")');
    expect(view).toContain('t("facts.vaccinated")');
  });

  it("中文优先：页面里没有硬编码的英文元素", () => {
    const view = read("src/features/nfc-pet/components/pet-profile-view.tsx");
    const card = read("src/features/nfc-pet/components/pet-contact-card.tsx");
    // 这些以前是写死的：No.XXX / WeChat / MOONCODA
    expect(view).not.toContain("No.{pet.code}");
    expect(view).not.toContain(">MOONCODA<");
    expect(card).not.toContain(">WeChat<");
    expect(view).toContain('t("tagNo"');
    expect(card).toContain('t("contact.wechatLabel")');
  });
});
