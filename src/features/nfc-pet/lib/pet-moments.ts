/**
 * 宠物页的「情绪数字」与每日一句话（2026-12-13 情绪化改版）
 *
 * 页面的重心从「数据看板」挪到「情感容器」：不并列罗列年龄 / 到家天数 /
 * 照片数，而是突出一个最动人的数字（陪了你多少天），再配一句**每天轮换**的
 * 手写体文案，制造「被惦记」的感觉。
 *
 * 这个文件**零 import**（纯函数）：
 * - 公开页是服务端组件，直接调；
 * - 单测能进 vitest 的 `unit` project，`now` 是入参 ⇒ 结果跟机器时区无关。
 *
 * 所有日期都是 `YYYY-MM-DD` 文本，按**北京时间**理解（跟扫码统计同一个口径）。
 */

/** 今天的心情 —— 存在 `pet_profile.mood`，只在当天显示 */
export const PET_MOODS = ["happy", "miss", "lazy", "proud", "sleepy"] as const;

export type PetMood = (typeof PET_MOODS)[number];

/** 心情对应的表情 —— 页面和选择器共用，改一处两处都变 */
export const PET_MOOD_EMOJI: Record<PetMood, string> = {
  happy: "🐾",
  miss: "🫶",
  lazy: "😴",
  proud: "😼",
  sleepy: "🌙",
};

/** 认不出来的心情一律当「没设」（不猜） */
export function normalizePetMood(value: unknown): PetMood | null {
  if (typeof value !== "string") return null;
  const id = value.trim().toLowerCase();
  return (PET_MOODS as readonly string[]).includes(id) ? (id as PetMood) : null;
}

/** 「今天」按北京时间 —— 跟服务器时区无关 */
export function petDayKey(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** `YYYY-MM-DD` → UTC 零点的时间戳（只拿来做日期减法，不代表真实时刻） */
function dayNumber(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  if (!Number.isFinite(ms)) return null;
  // 2026-02-31 这种「格式对、日期不存在」的也要拒掉
  const back = new Date(ms);
  if (back.getUTCDate() !== day) return null;
  return Math.floor(ms / 86_400_000);
}

/** 两个日期差几天（`to` 比 `from` 晚就是正数）；格式不对返回 null */
export function diffDays(from: string, to: string): number | null {
  const a = dayNumber(from);
  const b = dayNumber(to);
  if (a === null || b === null) return null;
  return b - a;
}

/** 陪在身边的天数（到家日 → 今天）；没填 / 未来日期返回 null */
export function daysTogether(
  adoptedAt: string | null,
  now: Date = new Date()
): number | null {
  if (!adoptedAt) return null;
  const diff = diffDays(adoptedAt, petDayKey(now));
  if (diff === null || diff < 0) return null;
  return diff;
}

/** 年龄（月）—— 按日历月算（满一年就是 12，不会因为 /30.4375 变成 11） */
export function ageMonths(
  birthday: string | null,
  now: Date = new Date()
): number | null {
  if (!birthday) return null;
  const from = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthday.trim());
  const to = /^(\d{4})-(\d{2})-(\d{2})$/.exec(petDayKey(now));
  if (!from || !to) return null;
  const [fy, fm, fd] = [Number(from[1]), Number(from[2]), Number(from[3])];
  const [ty, tm, td] = [Number(to[1]), Number(to[2]), Number(to[3])];
  if (dayNumber(birthday) === null) return null;
  let months = (ty - fy) * 12 + (tm - fm);
  if (td < fd) months -= 1;
  return months < 0 ? null : months;
}

/**
 * 「相当于人类的多少岁」—— 只给猫狗，别的物种返回 null
 *
 * 用的是常见的粗略换算：第一年 ≈ 15 岁，两年 ≈ 24 岁，之后狗每年 +5、
 * 猫每年 +4。只是给主人一个感受，不是医学结论。
 */
export function humanAgeYears(
  species: "dog" | "cat" | "other",
  months: number | null
): number | null {
  if (months === null || months < 0) return null;
  if (species === "other") return null;
  const perYear = species === "dog" ? 5 : 4;
  if (months < 12) return Math.round((months * 15) / 12);
  if (months < 24) return 15 + Math.round(((months - 12) * 9) / 12);
  return 24 + (Math.floor(months / 12) - 2) * perYear;
}

export type NextAnniversary = {
  kind: "birthday" | "adoption";
  /** 还有几天（今天就是 0） */
  days: number;
};

/** 下一个纪念日（生日 / 到家日里更近的那个）；都没填返回 null */
export function nextAnniversary(
  input: { birthday: string | null; adoptedAt: string | null },
  now: Date = new Date()
): NextAnniversary | null {
  const today = petDayKey(now);
  const todayNum = dayNumber(today);
  if (todayNum === null) return null;

  const candidates: NextAnniversary[] = [];
  const consider = (value: string | null, kind: NextAnniversary["kind"]) => {
    if (!value) return;
    const base = dayNumber(value);
    if (base === null) return;
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
    if (!match) return;
    const month = Number(match[2]);
    const day = Number(match[3]);
    const todayDate = new Date(todayNum * 86_400_000);
    let year = todayDate.getUTCFullYear();
    let next = Date.UTC(year, month - 1, day) / 86_400_000;
    if (next < todayNum) {
      year += 1;
      next = Date.UTC(year, month - 1, day) / 86_400_000;
    }
    if (!Number.isFinite(next)) return;
    candidates.push({ kind, days: next - todayNum });
  };

  consider(input.birthday, "birthday");
  consider(input.adoptedAt, "adoption");
  if (candidates.length === 0) return null;
  return candidates.sort((a, b) => a.days - b.days)[0]!;
}

/** 每日一句话是哪一种（渲染文案在 i18n 里，这里只决定「说哪句」） */
export type PetQuoteKind =
  | "welcome"
  | "anniversary"
  | "days"
  | "moreLove"
  | "humanAge";

export type PetMoments = {
  /** 陪在身边的天数 */
  daysTogether: number | null;
  ageMonths: number | null;
  /** 相当于人类的多少岁（只猫狗） */
  humanYears: number | null;
  nextAnniversary: NextAnniversary | null;
  /** 今天说哪一句 */
  quoteKind: PetQuoteKind;
};

/**
 * 一次算出页面要的「情绪数字」
 *
 * 每日一句话是**轮换**的：按「陪伴天数」取模挑一句，同一天永远是同一句，
 * 隔天才换 —— 不依赖随机数，服务端和客户端不会各说一句。
 */
export function buildPetMoments(
  input: {
    species: "dog" | "cat" | "other";
    birthday: string | null;
    adoptedAt: string | null;
  },
  now: Date = new Date()
): PetMoments {
  const days = daysTogether(input.adoptedAt, now);
  const months = ageMonths(input.birthday, now);
  const humanYears = humanAgeYears(input.species, months);
  const anniversary = nextAnniversary(input, now);

  let quoteKind: PetQuoteKind = "welcome";
  if (days !== null) {
    if (anniversary && anniversary.days === 0) {
      quoteKind = "anniversary";
    } else {
      const sequence: PetQuoteKind[] = ["days", "moreLove"];
      if (humanYears !== null) sequence.push("humanAge");
      quoteKind = sequence[days % sequence.length]!;
    }
  } else if (humanYears !== null) {
    quoteKind = "humanAge";
  }

  return {
    daysTogether: days,
    ageMonths: months,
    humanYears,
    nextAnniversary: anniversary,
    quoteKind,
  };
}
