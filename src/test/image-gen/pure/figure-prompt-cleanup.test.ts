import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import {
  stripEyePinFromFigureName,
  stripEyePinFromFigurePrompt,
} from "@/features/image-gen/lib/figure-prompt-cleanup";

/**
 * 全身手办 / 半身胸像提示词去羊眼钉（2026-12-24）
 *
 * 旧提示词里正向写着 TOP METAL EYE PIN，图像模型照着在头顶生成羊眼钉；
 * 但只有「钥匙扣手办」才带顶部钥匙环，全身手办 / 半身胸像应该是纯树脂摆件。
 * 这里守住清理规则 + 数据文件里不再残留羊眼钉要求。
 */

const ROOT = process.cwd();
const DATA_FILE = join(ROOT, "src/scripts/data/figurine-prompt-templates.json");
const SCRIPT = join(ROOT, "scripts/fix-figure-eye-pin-prompts.ts");

function readText(file: string): string {
  return readFileSync(file, "utf8");
}

const REALISTIC_SAMPLE = `Custom Full-Body Figure · New Year Edition 新年款
A 4K studio product shot.

TOP METAL EYE PIN: Add ONE small metal eye pin (eye screw with a closed loop) pre-embedded at the top center of the head, screwed firmly into the solid vinyl with the closed loop exposed above the crown.

MATERIAL AND FINISH: Made of premium rotocast vinyl material. Metal is limited strictly to the single top eye pin; all other ornaments, hairpins and trims are matte painted vinyl or matte resin, no gold or silver foil, no chrome, no mirrored finish.

No：bust, duplicate, side eye pins, bottom eye pins, multiple eye pins, loose chains, sharp pin points, extra metal parts.`;

const CHIBI_SAMPLE = `1:1 square 4K studio product render.

Semi-matte painted resin or ceramic finish, smooth surface, subtle soft highlights, no grain, no gloss, no transparency, except the single top metal eye pin. Soft studio lighting.`;

describe("手办提示词去羊眼钉 —— 纯函数", () => {
  it("删掉 TOP METAL EYE PIN 段落，材质例外改成无金属，负面清单保留禁金属", () => {
    const cleaned = stripEyePinFromFigurePrompt(REALISTIC_SAMPLE);
    expect(cleaned).not.toContain("TOP METAL EYE PIN");
    expect(cleaned).not.toContain(
      "Metal is limited strictly to the single top eye pin"
    );
    expect(cleaned).not.toContain("Add ONE small metal eye pin");
    expect(cleaned).toContain("No metal hardware; all other ornaments");
    expect(cleaned).toContain("metal hardware, keyrings, eye pins");
    expect(cleaned).toContain("No：bust");
  });

  it("Q版材质段的 except the single top metal eye pin 也清掉", () => {
    const cleaned = stripEyePinFromFigurePrompt(CHIBI_SAMPLE);
    expect(cleaned).not.toContain("except the single top metal eye pin");
    expect(cleaned).toContain(
      "no transparency, no metal hardware, no metal parts"
    );
  });

  it("标题里的羊眼钉版也清掉,且幂等", () => {
    const once = stripEyePinFromFigurePrompt(
      `Custom Full-Body Figure · New Year Edition 双人Q版全身 · 新年款 · 羊眼钉版\n${REALISTIC_SAMPLE}`
    );
    expect(once).not.toContain("羊眼钉版");
    expect(stripEyePinFromFigurePrompt(once)).toBe(once);
  });

  it("模板名去掉顶部羊眼钉 / 羊眼钉版后缀", () => {
    expect(stripEyePinFromFigureName("全身大头写实新年款（顶部羊眼钉）")).toBe(
      "全身大头写实新年款"
    );
    expect(
      stripEyePinFromFigureName("双人 · Q版 · 中国朝代服饰 · 羊眼钉")
    ).toBe("双人 · Q版 · 中国朝代服饰");
    expect(
      stripEyePinFromFigureName("全身人物手办-新年款 · 包挂 Q版 · 顶部羊眼钉")
    ).toBe("全身人物手办-新年款 · 包挂 Q版");
  });

  it("钥匙扣手办的 keyring 提示词不被误伤", () => {
    const keychain =
      "TOP METAL KEYRING: Add ONE small silver-tone metal split keyring loop. Metal is limited strictly to the single top keyring; all other ornaments remain matte. No eye pins or extra rings on the sides or base.";
    expect(stripEyePinFromFigurePrompt(keychain)).toBe(keychain);
  });
});

describe("手办提示词数据文件已清理", () => {
  const data = JSON.parse(readText(DATA_FILE)) as Array<{
    id: string;
    name: string;
    prompt: string;
  }>;

  it("没有任何模板还要求 TOP METAL EYE PIN / 羊眼钉", () => {
    expect(data).toHaveLength(80);
    for (const item of data) {
      expect(item.prompt).not.toMatch(/TOP METAL EYE PIN/i);
      expect(item.prompt).not.toMatch(
        /Metal is limited strictly to the single top (?:metal )?eye pin/i
      );
      expect(item.prompt).not.toMatch(
        /except the single top (?:metal )?eye pin/i
      );
      expect(item.prompt).not.toContain("羊眼钉版");
      expect(item.name).not.toContain("羊眼钉");
      expect(item.prompt.length).toBeGreaterThan(200);
      expect(item.prompt).toContain("No：");
    }
  });
});

describe("修复脚本", () => {
  it("只处理非钥匙扣的 MASK_MX 效果模板，支持 --dry-run 并打印目标库", () => {
    const script = readText(SCRIPT);
    expect(script).toContain("MASK_MX_%");
    expect(script).toContain("full_figure");
    expect(script).toContain("half_bust");
    expect(script).toContain('process.argv.includes("--dry-run")');
    expect(script).toContain("printDatabaseTarget(");
    expect(script).toContain("stripEyePinFromFigurePrompt");
    expect(script).toContain("stripEyePinFromFigureName");
  });
});
