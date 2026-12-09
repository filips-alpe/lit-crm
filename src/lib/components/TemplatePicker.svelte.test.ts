import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import TemplatePicker from './TemplatePicker.svelte';

const templates = [
  { id: 't1', label: 'Weekly', values: { title: 'W' }, projectIds: ['p1'] },
  { id: 't2', label: 'Monthly', values: { title: 'M' }, projectIds: [] },
];

describe('TemplatePicker', () => {
  it('renders nothing without templates', () => {
    render(TemplatePicker, { templates: [], onPick: () => {} });
    expect(document.querySelector('[data-testid="template-picker"]')).toBeNull();
  });

  it('lists the templates and reports the picked one, or null for none', () => {
    const onPick = vi.fn();
    render(TemplatePicker, { templates, onPick });
    const select = document.querySelector<HTMLSelectElement>('[data-testid="template-picker"]')!;
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'No template',
      'Weekly',
      'Monthly',
    ]);
    select.value = 't1';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onPick).toHaveBeenLastCalledWith(templates[0]);
    select.value = '';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    expect(onPick).toHaveBeenLastCalledWith(null);
  });
});
