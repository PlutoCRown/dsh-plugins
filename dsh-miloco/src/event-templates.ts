export const deliveryModes = ['context-only', 'followup', 'steer'] as const;
export type DeliveryMode = (typeof deliveryModes)[number];

export interface EventMapping {
  key: string;
  template: string;
  mode: DeliveryMode;
  gateway?: { ruleId: string; nodeId: string; counter: string };
}

export const eventKeyPattern = /^[a-zA-Z0-9_.:-]{1,100}$/;

export function defaultEventMappings(): EventMapping[] {
  return ['occupancy.entered', 'occupancy.exited'].map((key) => ({
    key,
    template:
      '[{{timestamp}}] {{room}}进入{{state}}状态。消息来源：{{device}}。上段{{previousState}}状态持续时间：{{duration}} min。',
    mode: 'context-only',
  }));
}

// Replace only literal parameter names in the original template. Values from
// devices can contain braces or dollar signs and must never become templates.
export function renderTemplate(
  template: string,
  params: Record<string, string>,
): string {
  return template.replace(
    /(?<!\{)\{\{([\p{L}\p{N}_.:-]+)\}\}(?!\})([ \t]*min\b)?/gu,
    (_, name: string, unit = '') => {
      const value = Object.hasOwn(params, name) ? params[name] : '';
      if (name === 'duration' && (!value || value === '未知')) return value;
      return value + unit;
    },
  );
}
