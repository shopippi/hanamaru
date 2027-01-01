import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];

/** 理由があって検査から外すもの。必ず理由を書く */
const DISABLED_RULES: string[] = [];

/** axe で調べ、重い（serious）・とても重い（critical）違反を文で返す（UI-05・UI-19） */
export async function a11yIssues(page: Page): Promise<string[]> {
  const result = await new AxeBuilder({ page }).withTags(TAGS).disableRules(DISABLED_RULES).analyze();
  return result.violations
    .filter((v) => v.impact === 'serious' || v.impact === 'critical')
    .map((v) => `${v.id}（${v.impact}）${v.help} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(' / ')}`);
}
