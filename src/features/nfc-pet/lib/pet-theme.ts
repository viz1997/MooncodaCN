/**
 * 宠物页「风格模板」（2026-12-13）
 *
 * 主人可以在编辑页给 TA 的页面挑一套配色 / 气质。版式只有一份
 * （`pet-profile-view.tsx`），换的是**一组颜色 token** —— 不复制五套 JSX，
 * 改一处版式五套模板一起生效。
 *
 * 这个文件**零 import**（纯常量 + 纯函数）：
 * - 编辑表单是客户端组件，直接 import 它没问题；
 * - 单测能进 vitest 的 `unit` project，不用起数据库。
 *
 * ## 为什么 token 是「整组颜色」而不是 CSS 变量
 *
 * 颜色已经被写进 `pet-profile-view.tsx` 的几十个位置；用 CSS 变量要同时在
 * Tailwind 的 arbitrary value 里绕 opacity（`bg-[#FFFDF8]/85` 那种），
 * 深色模板会很难写对。token 直接内联到 `style` 上最不容易出错。
 */

/** 模板 id —— 存进 `pet_profile.theme`（非法值一律退回 `cream`） */
export const PET_THEME_IDS = [
  "cream",
  "ink",
  "blossom",
  "forest",
  "dusk",
] as const;

export type PetThemeId = (typeof PET_THEME_IDS)[number];

/** 默认模板 —— 暖奶油手账（老档案没有 theme 时也走这一套） */
export const DEFAULT_PET_THEME: PetThemeId = "cream";

export type PetThemeTokens = {
  /** 桌面端背景（纸卡外面那一圈） */
  desk: string;
  /** 纸卡 / 手机端整页底 */
  paper: string;
  /** 正文与标题的墨色 */
  ink: string;
  /** 次级文字 */
  muted: string;
  /** 三级文字（日期、计数） */
  faint: string;
  /** 分隔线 / 时间线虚线 */
  line: string;
  /** 卡片底（数据条 / 微信行） */
  surface: string;
  /** 弱底（占位图 / 图标底） */
  tint: string;
  /** 边框 */
  border: string;
  /** 强调色（时间线节点、选中态） */
  accent: string;
  /** 首屏照片底部渐变压字的颜色（6 位 hex，代码里会拼 alpha） */
  scrim: string;
  /** 压在照片上的文字色 */
  onPhoto: string;
  /** 相框底 */
  frame: string;
};

export type PetTheme = {
  id: PetThemeId;
  tokens: PetThemeTokens;
};

/**
 * 五套模板 —— 都是「纸 + 墨」那一路，区别在冷暖与明暗：
 *
 * | id | 气质 |
 * |---|---|
 * | `cream` | 暖奶油手账（默认） |
 * | `ink` | 冷白纸 + 墨绿，极简 |
 * | `blossom` | 樱粉，柔和 |
 * | `forest` | 森野，苔绿 |
 * | `dusk` | 夜幕，深色 |
 */
export const PET_THEMES: readonly PetTheme[] = [
  {
    id: "cream",
    tokens: {
      desk: "#F0E6D6",
      paper: "#FBF5EA",
      ink: "#3B2F26",
      muted: "#8A7A6B",
      faint: "#B3A18B",
      line: "#E2D3BA",
      surface: "#FFFDF8",
      tint: "#F3E9D8",
      border: "#EADFCB",
      accent: "#C98A4B",
      scrim: "#2B211A",
      onPhoto: "#FFF8EC",
      frame: "#FFFFFF",
    },
  },
  {
    id: "ink",
    tokens: {
      desk: "#E7E7E1",
      paper: "#FCFCF8",
      ink: "#23281F",
      muted: "#6E7568",
      faint: "#9BA295",
      line: "#D9DCD2",
      surface: "#FFFFFF",
      tint: "#F1F2EA",
      border: "#E1E4DA",
      accent: "#4E6B54",
      scrim: "#1D221B",
      onPhoto: "#F7F9F2",
      frame: "#FFFFFF",
    },
  },
  {
    id: "blossom",
    tokens: {
      desk: "#F6E6E8",
      paper: "#FDF9F8",
      ink: "#3C2A2E",
      muted: "#8C6F74",
      faint: "#B79EA3",
      line: "#EFDADD",
      surface: "#FFFFFF",
      tint: "#FBEEF0",
      border: "#F0DADD",
      accent: "#C8737F",
      scrim: "#3A2429",
      onPhoto: "#FFF8F7",
      frame: "#FFFFFF",
    },
  },
  {
    id: "forest",
    tokens: {
      desk: "#E3E7DA",
      paper: "#F8F8EF",
      ink: "#2A332A",
      muted: "#6D7B68",
      faint: "#9AA693",
      line: "#DCE2D2",
      surface: "#FDFDF7",
      tint: "#EFF2E5",
      border: "#E0E6D6",
      accent: "#5E7A52",
      scrim: "#232C22",
      onPhoto: "#F8FAF1",
      frame: "#FFFFFF",
    },
  },
  {
    id: "dusk",
    tokens: {
      desk: "#0E1320",
      paper: "#161D2C",
      ink: "#E9EDF6",
      muted: "#A6B0C6",
      faint: "#7D879E",
      line: "#2B364D",
      surface: "#1E2739",
      tint: "#222D42",
      border: "#2E3B54",
      accent: "#E0A45E",
      scrim: "#070A13",
      onPhoto: "#F2F5FC",
      frame: "#1E2739",
    },
  },
];

const THEME_BY_ID = new Map<string, PetTheme>(
  PET_THEMES.map((theme) => [theme.id, theme])
);

/**
 * 给 6 位 hex 颜色加透明度 —— 返回 `rgba(...)`
 *
 * token 全是 6 位 hex（见上面那五套），但页面里有一堆 `/85`、`/45` 那种压在
 * 照片上的半透明层。Tailwind 的 `/opacity` 语法对**内联 style 里的颜色**不生效，
 * 所以这里直接换成 rgba。传进来的不是 6 位 hex 就原样返回（不会抛）。
 */
export function withAlpha(hex: string, alpha: number): string {
  const value = hex.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(value)) return value;
  const r = Number.parseInt(value.slice(1, 3), 16);
  const g = Number.parseInt(value.slice(3, 5), 16);
  const b = Number.parseInt(value.slice(5, 7), 16);
  const a = Math.min(1, Math.max(0, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

/** 认不出来的值（null / 空串 / 老数据 / 手改 DB）一律退回默认模板 */
export function normalizePetTheme(value: unknown): PetThemeId {
  if (typeof value !== "string") return DEFAULT_PET_THEME;
  const id = value.trim().toLowerCase();
  return THEME_BY_ID.has(id) ? (id as PetThemeId) : DEFAULT_PET_THEME;
}

/** 取一套模板的 token（认不出来就给默认那套，不会抛） */
export function petThemeTokens(value: unknown): PetThemeTokens {
  const theme = THEME_BY_ID.get(normalizePetTheme(value));
  return (theme ?? PET_THEMES[0]!).tokens;
}
