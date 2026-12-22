import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(
  join(fileURLToPath(new URL('..', import.meta.url)), 'components/ui/inputs.css'),
  'utf8',
);

describe('Switch layout', () => {
  // The visually hidden <input> is position:absolute. If its label is not the
  // containing block it lands far down the page, and focusing it (clicking the
  // switch) scrolls the whole document so the app shell goes blank/white.
  it('contains the hidden input inside the label', () => {
    const block = /\.ui-switch \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(block).toMatch(/position:\s*relative/);
  });

  // Thai copy has no inter-word spaces: a long Thai description only wraps with
  // an explicit overflow-wrap, and the old inherited `white-space: nowrap` on
  // .ui-switch pushed it out of the panel on Printer Detail.
  it('lets the description wrap instead of overflowing its panel', () => {
    const description = /\.ui-switch__description \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(description).toMatch(/white-space:\s*normal/);
    expect(description).toMatch(/overflow-wrap:\s*anywhere/);
  });

  // The label is the only text that says what the toggle does; hiding it left a
  // bare on/off pill on screens without a Fieldset legend.
  it('keeps the switch label visible', () => {
    const label = /\.ui-switch__label \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(label).not.toMatch(/display:\s*none/);
  });
});

describe('Field hint layout', () => {
  const styles = readFileSync(
    join(fileURLToPath(new URL('..', import.meta.url)), 'styles.css'),
    'utf8',
  );

  it('wraps long Thai hints inside the field instead of bleeding out of it', () => {
    const hint = /\.ui-field-hint \{([^}]*)\}/.exec(styles)?.[1] ?? '';
    expect(hint).toMatch(/overflow-wrap:\s*anywhere/);
  });
});
