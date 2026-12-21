export const EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = typeof EFFORTS[number];
export type EffortSetting = Effort | 'auto';

export function isEffort(value: unknown): value is Effort {
  return EFFORTS.some(level => level === value);
}

export interface ModelOption {
  slug: string;
  display_name: string;
  efforts?: Effort[];
  defaultEffort?: Effort;
}

// Only used when a provider does not publish per-model capabilities.
export function effortOptions(model: ModelOption, chatgpt: boolean): readonly Effort[] {
  if (model.efforts) return model.efforts;
  const id = model.slug.toLowerCase().replace(/-\d{4}-\d{2}-\d{2}$/, '');
  const standard: Effort[] = ['low', 'medium', 'high'];
  const extended: Effort[] = [...standard, 'xhigh'];
  if (/^gpt-6(?:\.\d+)?-/.test(id)) {
    const levels: Effort[] = chatgpt ? [...extended, 'max'] : extended;
    return /^(gpt-6-(sol|luna)|gpt-6\.1-terra)$/.test(id) ? ['none', ...levels] : levels;
  }
  if (/^gpt-5\.(2|4|5)(-mini|-nano)?$/.test(id)) return ['none', ...extended];
  if (id === 'gpt-5.1') return ['none', ...standard];
  if (/^gpt-5(-mini|-nano)?$/.test(id)) return ['minimal', ...standard];
  if (/^o(1|3|4)(-mini)?$/.test(id)) return standard;
  if (/^(gpt-[34]|chatgpt-4|o1-preview)/.test(id)) return [];
  return EFFORTS;
}
