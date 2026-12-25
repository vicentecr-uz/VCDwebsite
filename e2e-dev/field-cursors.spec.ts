import { expect, test } from '@playwright/test';

test('field labels, values and triggers keep their cursors when controls change state', async ({ page }) => {
  await page.goto('/dev/field-cursors', { waitUntil: 'networkidle' });
  const fields = page.locator('main .dev-field, main .dev-toggle');
  const read = () => fields.evaluateAll((rows) => Object.fromEntries(rows.map((row) => {
    const label = row.querySelector('.dev-field__label, .dev-toggle__label')!;
    const value = row.querySelector('.dev-field__value, .dev-toggle__box')!;
    const triggers = value.querySelectorAll('input, select, textarea, button, .dev-text-field, .dev-text-field__prefix, .dev-text-area__resize, .dev-range-field, .dev-range-field__edit, .dev-range-field__label');
    return [label.textContent, [label, value, ...triggers].map((element) => getComputedStyle(element).cursor)];
  })));

  const enabled = {
    Text: ['text', 'text', 'text', 'text', 'text'],
    Number: ['default', 'auto', 'text'],
    Quiet: ['text', 'text', 'text', 'text'],
    Notes: ['auto', 'auto', 'text', 'ns-resize'],
    Colour: ['text', 'text', 'text', 'text', 'pointer'],
    Select: ['default', 'auto', 'default', 'pointer', 'text'],
    Image: ['auto', 'auto', 'pointer'],
    Range: ['default', 'auto', 'ew-resize', 'default', 'text', 'text'],
    Compact: ['default', 'auto', 'ew-resize', 'ew-resize', 'default', 'text', 'text'],
    Frame: ['auto', 'auto', 'ew-resize'],
    Layout: ['auto', 'auto', 'pointer', 'pointer'],
    Toggle: ['pointer', 'pointer', 'pointer'],
  };
  expect(await read()).toEqual(enabled);

  const disable = (disabled: boolean) => fields.locator('input, select, textarea, button')
    .evaluateAll((controls, state) => controls.forEach((control) => control.toggleAttribute('disabled', state)), disabled);
  await disable(true);
  const disabled = Object.fromEntries(Object.entries(enabled).map(([name, [label, ...rest]]) =>
    [name, [label === 'text' ? 'default' : label, ...rest.map(() => 'not-allowed')]]));
  disabled.Quiet = ['default', 'auto', 'text', 'default'];
  disabled.Toggle = ['pointer', 'pointer', 'not-allowed'];
  expect(await read()).toEqual(disabled);
  await disable(false);
  expect(await read()).toEqual(enabled);

  await page.locator('main .dev-segmented button').first().evaluate((button) => button.setAttribute('aria-disabled', 'true'));
  expect((await read()).Layout).toEqual(disabled.Layout);
});
