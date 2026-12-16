import { describe, expect, it } from "vitest";

import {
  ageMonths,
  buildPetMoments,
  daysTogether,
  diffDays,
  humanAgeYears,
  nextAnniversary,
  normalizePetMood,
  PET_MOODS,
  petDayKey,
} from "@/features/nfc-pet/lib/pet-moments";

/**
 * 宠物页的「情绪数字」与每日一句话（2026-12-13）
 *
 * 全部是纯函数，`now` 是入参 ⇒ 断言跟机器时区无关。
 */

// 北京时间 2026-12-13 12:00
const NOW = new Date("2026-12-13T04:00:00Z");

describe("petDayKey", () => {
  it("按北京时间算「今天」", () => {
    expect(petDayKey(NOW)).toBe("2026-12-13");
    // UTC 还是 12 号，北京已经 13 号凌晨 1 点
    expect(petDayKey(new Date("2026-12-12T17:00:00Z"))).toBe("2026-12-13");
  });
});

describe("diffDays", () => {
  it("同一天是 0，顺序有关", () => {
    expect(diffDays("2026-12-13", "2026-12-13")).toBe(0);
    expect(diffDays("2026-12-01", "2026-12-13")).toBe(12);
    expect(diffDays("2026-12-13", "2026-12-01")).toBe(-12);
  });

  it("格式不对 / 日期不存在 → null", () => {
    expect(diffDays("", "2026-12-13")).toBeNull();
    expect(diffDays("2026-13-01", "2026-12-13")).toBeNull();
    expect(diffDays("2026-02-31", "2026-12-13")).toBeNull();
  });
});

describe("daysTogether", () => {
  it("到家日 → 今天", () => {
    expect(daysTogether("2026-12-01", NOW)).toBe(12);
    expect(daysTogether("2026-12-13", NOW)).toBe(0);
  });

  it("没填 / 未来日期 → null", () => {
    expect(daysTogether(null, NOW)).toBeNull();
    expect(daysTogether("2027-01-01", NOW)).toBeNull();
  });
});

describe("ageMonths", () => {
  it("按日历月算：满一年就是 12", () => {
    expect(ageMonths("2025-12-13", NOW)).toBe(12);
    expect(ageMonths("2024-12-13", NOW)).toBe(24);
    expect(ageMonths("2026-06-01", NOW)).toBe(6);
  });

  it("差一天不满月", () => {
    expect(ageMonths("2025-12-14", NOW)).toBe(11);
  });

  it("没填 / 未来 → null", () => {
    expect(ageMonths(null, NOW)).toBeNull();
    expect(ageMonths("2027-01-01", NOW)).toBeNull();
  });
});

describe("humanAgeYears", () => {
  it("猫狗各有一套换算", () => {
    expect(humanAgeYears("dog", 24)).toBe(24);
    expect(humanAgeYears("dog", 36)).toBe(29);
    expect(humanAgeYears("cat", 36)).toBe(28);
    expect(humanAgeYears("dog", 6)).toBe(8);
  });

  it("别的物种 / 没年龄 → null", () => {
    expect(humanAgeYears("other", 36)).toBeNull();
    expect(humanAgeYears("dog", null)).toBeNull();
  });
});

describe("nextAnniversary", () => {
  it("挑更近的那个纪念日", () => {
    // 生日 3 月 5 日 → 82 天；到家日 1 月 20 日 → 38 天
    expect(
      nextAnniversary({ birthday: "2020-03-05", adoptedAt: "2023-01-20" }, NOW)
    ).toEqual({ kind: "adoption", days: 38 });
  });

  it("今天就是纪念日 → 0 天", () => {
    expect(
      nextAnniversary({ birthday: "2020-12-13", adoptedAt: null }, NOW)
    ).toEqual({ kind: "birthday", days: 0 });
  });

  it("过了今年就等明年", () => {
    expect(
      nextAnniversary({ birthday: "2020-01-01", adoptedAt: null }, NOW)
    ).toEqual({ kind: "birthday", days: 19 });
  });

  it("都没填 → null", () => {
    expect(
      nextAnniversary({ birthday: null, adoptedAt: null }, NOW)
    ).toBeNull();
  });
});

describe("buildPetMoments", () => {
  it("同一天永远同一句（不依赖随机数）", () => {
    const input = {
      species: "dog" as const,
      birthday: null,
      adoptedAt: "2026-06-01",
    };
    expect(buildPetMoments(input, NOW)).toEqual(buildPetMoments(input, NOW));
    // 195 天，序列 [days, moreLove]（没生日 ⇒ 没有 humanAge）⇒ 奇数 = moreLove
    expect(buildPetMoments(input, NOW).quoteKind).toBe("moreLove");
  });

  it("有生日时 humanAge 也进轮换", () => {
    const moments = buildPetMoments(
      { species: "dog", birthday: "2022-06-15", adoptedAt: "2024-11-20" },
      NOW
    );
    expect(moments.humanYears).toBe(34);
    // 753 天 % 3 = 0 ⇒ days
    expect(moments.quoteKind).toBe("days");
  });

  it("纪念日当天优先说纪念日", () => {
    expect(
      buildPetMoments(
        { species: "cat", birthday: null, adoptedAt: "2025-12-13" },
        NOW
      ).quoteKind
    ).toBe("anniversary");
  });

  it("什么都没有 → welcome", () => {
    expect(
      buildPetMoments(
        { species: "other", birthday: null, adoptedAt: null },
        NOW
      )
    ).toEqual({
      daysTogether: null,
      ageMonths: null,
      humanYears: null,
      nextAnniversary: null,
      quoteKind: "welcome",
    });
  });
});

describe("normalizePetMood", () => {
  it("五个合法值，大小写 / 空格无所谓", () => {
    for (const mood of PET_MOODS) {
      expect(normalizePetMood(mood)).toBe(mood);
    }
    expect(normalizePetMood(" HAPPY ")).toBe("happy");
  });

  it("认不出来 → null（不猜）", () => {
    expect(normalizePetMood("angry")).toBeNull();
    expect(normalizePetMood("")).toBeNull();
    expect(normalizePetMood(null)).toBeNull();
  });
});
