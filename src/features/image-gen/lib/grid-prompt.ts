/**
 * 宫格拼接模板的 prompt 后缀（2026-12-01）
 *
 * 模板的 `candidateCount = 4 / 9` 时，模型要**一次生成一张拼接大图**（每格一个
 * 候选方案），而不是 N 张独立图。做法是在 prompt 末尾追加一句布局指令 ——
 * 这是**客户端**的事（`/api/image-gen/submit` 只收 prompt，不认 candidateCount）。
 *
 * ## 为什么单独一个文件
 *
 * 生图工作台（`generate-workbench-view.tsx`）和代理商免登录页
 * （`ext-image-gen-view.tsx`）都要加这句。两处各写一份迟早漂移 ——
 * 模型对措辞敏感，措辞一变出图效果就变。⇒ 措辞只有一份。
 *
 * ## 为什么只在 4 / 9
 *
 * `candidateCount = 2`（1×2）不是工作台当初的宫格场景，工作台也只对 4/9 加
 * 后缀。这里保持同一口径 —— 2 宫格模板仍按普通单图生成（行为不变）。
 *
 * 纯函数、零 import ⇒ 客户端 / 服务端都能用，也能进 `unit` project 跑单测。
 */

/** 这个候选数是不是「模板自带宫格拼接」的场景（4 = 2×2，9 = 3×3） */
export function isGridCompositeCandidateCount(candidateCount: number): boolean {
  return candidateCount === 4 || candidateCount === 9;
}

/** 宫格布局指令（4 / 9）；其它候选数返回空串 */
export function buildGridInstruction(candidateCount: number): string {
  if (candidateCount === 4) {
    return "以 2×2 四宫格布局，单张图内含 4 个候选方案（每格独立构图、风格一致、互不重叠）";
  }
  if (candidateCount === 9) {
    return "以 3×3 九宫格布局，单张图内含 9 个候选方案（每格独立构图、风格一致、互不重叠）";
  }
  return "";
}

/**
 * 给 prompt 追加宫格布局指令。
 *
 * - 非 4/9 ⇒ **原样返回**（不 trim、不改一个字）
 * - 空 prompt + 4/9 ⇒ 返回的只有后缀（服务端会把它拼在模板 prompt 后面）
 */
export function appendGridPrompt(
  prompt: string,
  candidateCount: number
): string {
  const instruction = buildGridInstruction(candidateCount);
  return instruction ? `${prompt}，${instruction}` : prompt;
}
