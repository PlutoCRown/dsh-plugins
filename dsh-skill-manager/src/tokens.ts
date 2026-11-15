/** Approximate the catalog message DSH sends. DeepSeek's published ratio: English ~0.3, CJK ~0.6. */
const WIDE = /[⺀-鿿가-힯豈-﫿︰-﹏＀-￯]/u;
const FRAME = [
  '<system-reminder>',
  'A skill is a reusable set of task-specific instructions. The following skills are available in this session:',
  '',
  '<available_skills>',
  '</available_skills>',
  '',
  "If the user names a skill, or the task clearly matches a skill's description, call the `skill` tool with the exact skill name before taking task actions. Load all applicable skills, then follow their full instructions. This catalog contains summaries only; do not infer or follow a skill's instructions until it has been loaded.",
  'A user may also invoke a skill directly; its <skill_content> block then appears in this conversation. Follow it, and do not call the `skill` tool again for that skill.',
  '</system-reminder>',
].join('\n');

export function estimateTokens(text: string): number {
  let wide = 0;
  let other = 0;
  for (const char of text) {
    if (WIDE.test(char)) wide += 1;
    else other += 1;
  }
  return Math.ceil(wide * 0.6 + other * 0.3);
}

export function catalogLine(name: string, description: string): string {
  const normalized = description.replaceAll(/\s+/g, ' ').trim();
  const cut =
    normalized.length <= 500 ? normalized : `${normalized.slice(0, 497)}...`;
  return `- \`${name}\`: ${cut.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}`;
}

export function skillTokens(name: string, description: string): number {
  return estimateTokens(`${catalogLine(name, description)}\n`);
}

export function catalogTokens(
  skills: readonly { name: string; description: string }[],
): number {
  if (skills.length === 0) return 0;
  return (
    estimateTokens(FRAME) +
    skills.reduce(
      (sum, skill) => sum + skillTokens(skill.name, skill.description),
      0,
    )
  );
}
