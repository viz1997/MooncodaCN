/**
 * 手办提示词去羊眼钉(2026-12-24)
 *
 * 全身手办 / 半身胸像属于桌面摆件(配底座与玻璃罩),不带金属挂件;
 * 只有「钥匙扣手办」才带顶部金属钥匙环。
 *
 * 但早期一批提示词模板里写着:
 *  - `TOP METAL EYE PIN: Add ONE small metal eye pin ...`
 *  - `Metal is limited strictly to the single top eye pin; ...`
 *  - `... except the single top metal eye pin.`
 *  - 标题/名称里的「顶部羊眼钉」「羊眼钉版」
 * 图像模型照着提示词在头顶生成羊眼钉。
 *
 * 这个纯函数把「羊眼钉」正向描述整段删掉,把金属例外改成 no metal hardware,
 * 并在负面清单里明确禁掉 metal hardware / keyrings / eye pins。
 * 幂等:对已经清理过的 prompt 再调用一次,结果不变。
 */

const EYE_PIN_PARAGRAPH = /^\s*TOP METAL EYE PIN:/i;

/** 清理单条手办提示词(去掉正向的羊眼钉要求,保留负面约束) */
export function stripEyePinFromFigurePrompt(prompt: string): string {
  return prompt
    .split(/\n\n+/)
    .filter((paragraph) => !EYE_PIN_PARAGRAPH.test(paragraph))
    .map((paragraph) => {
      let next = paragraph;
      // 双人模板标题里的「· 羊眼钉版」
      next = next.replace(/ · 羊眼钉版/g, "");
      next = next.replace(/ · 羊眼钉/g, "");
      // 写实材质段的金属例外
      next = next.replace(
        /Metal is limited strictly to the single top (?:metal )?eye pin;\s*/gi,
        "No metal hardware; "
      );
      // Q版材质段的「except the single top metal eye pin」
      next = next.replace(
        /,?\s*except the single top (?:metal )?eye pin/gi,
        ", no metal hardware, no metal parts"
      );
      // 负面清单:把原来的多个 eye pin 条目换成硬件禁用
      next = next.replace(
        /side eye pins, bottom eye pins, multiple eye pins,\s*/gi,
        "metal hardware, keyrings, eye pins, "
      );
      return next;
    })
    .join("\n\n");
}

/** 清理模板名 / 效果名(去掉「顶部羊眼钉」「羊眼钉版」等后缀) */
export function stripEyePinFromFigureName(name: string): string {
  return name
    .replace(/（顶部羊眼钉）/g, "")
    .replace(/[·\s]*顶部羊眼钉/g, "")
    .replace(/[·\s]*羊眼钉版/g, "")
    .replace(/[·\s]*羊眼钉/g, "")
    .trim();
}
