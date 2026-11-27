# PrintOps shared UI

This folder is the single component vocabulary for application surfaces. Pages compose these pieces; they do not recreate controls, spacing, panels, tables, tabs, or overlays with page-local markup and colors.

Import public components from `components/ui/index.ts`. Keep feature-specific behavior in the feature and visual rules in the shared component that owns them.

## Composition levels

### Atoms

- Actions: `Button`, `IconButton`, `ActionIcon`, `TransferIcon`
- Form controls: `Label`, `Input`, `Select`, `Textarea`, `Checkbox`, `Switch`, `Chip`, `DatePicker`
- Layout: `Stack`, `Inline`, `Grid`, `Spacer`, `Divider`
- Text: `Text`, `Mono`, `Heading`
- State: `Badge`, `StateBadge`, `StateIcon`, `StatusBadge`, `StatusDot`

Atoms own size, focus, disabled, invalid, and coarse-pointer behavior. Avoid raw form controls unless the browser-native behavior is the feature itself.

`Text` replaces the inline-style habit — `tone`, `size`, `weight`, `mono`, `truncate`, `nowrap` cover what pages used to spell as `style={{ color: 'var(--neutral-text-muted)' }}`. Its `caps` prop is opt-in and Latin-only: never apply it to localized copy, because Thai glyph clusters must not be transformed.

`Chip` is the pill the system reserves for filtering and toggling; it exposes `aria-pressed`. Pills are never primary buttons.

`Switch` is the shared binary control for enabled/disabled and on/off settings. It exposes the native checkbox semantics as `role="switch"`, always renders a visible state label, and carries an authored check or cross icon so color is not the only signal. `StateBadge` is the read-only equivalent.

`DatePicker` is the shared calendar picker and the only supported way to enter a single day. It exists because a native `<input type="date">` renders its calendar, month names, and `mm/dd/yyyy`-style order in the *browser* locale, so it contradicted the page whenever the PrintOps language differed from the workstation locale. The trigger is a button — there is no free-text field to type into — and the panel is a labelled non-modal dialog with a real calendar grid, roving tab index, arrow-key day movement, Page Up/Down month movement, and disabled days outside `min`/`max`. Every operator-facing string arrives through `labels` (built by `jobDatePickerLabels` for the job filters); month and weekday names come from `Intl` with the `locale` prop, so Thai reads Buddhist-era Thai dates and English reads Gregorian ones. The value stays an ISO `YYYY-MM-DD` string.

### Molecules

- `FormField` connects a label, hint, error, and control ARIA attributes.
- An `Input` with `leading` or `trailing` content forms an input group.
- `Toolbar` groups related search, filter, refresh, and bulk controls.
- `TabList`, `Tab`, and `TabPanel` provide the tab roles and selection state.
- `FactList` and `Fact` provide compact label/value evidence.
- `SectionHeading` is a heading plus optional description and actions on one baseline.
- `StatusIndicator` pairs a device-condition dot with the condition as text.
- `MetricTile` / `MetricGrid` render at-a-glance counts; tone comes from the value, not the concept, so a zero UNVERIFIED count never looks like an alarm.
- `CodeBlock` is the multi-line evidence surface — payloads, curl examples, rendered template source.

### Composites

- Structure: `PageLayout`, `PageSection`, `Panel`, `Card`, `Fieldset`
- Data: `DataTable`, `TableEmpty`, `RecordList`, `RecordCard`
- Overlays: `Dialog`, `Drawer`
- Feedback: `Alert` and the shared page loading, empty, and error states

Use `DataTable responsive` when the same record can become a labelled card on narrow screens. It keeps one DOM tree, so controls and focus state are never duplicated between desktop and mobile. Several pages previously mounted a `<table>` **and** a parallel `<ul>` of the same rows, which put every checkbox and every action button in the accessibility tree twice.

`TableEmpty` takes the column count so it stays next to the header row it has to span.

### Device condition vs job status

Two different things, deliberately kept apart:

- `StatusBadge` renders a **print job** status and always shows the server's literal string, from the audited palette in `statusColors.ts`.
- `StatusIndicator` / `StatusDot` render a **device or service** condition (idle / busy / offline / unknown) via the `--device-*` tokens. An unrecognised condition resolves to `unknown` rather than being guessed — a state we cannot interpret must never be painted as healthy.

## Rules

1. Start with a shared component. Add a typed variant when the same need appears in three or more places.
2. Use `Stack`, `Inline`, and `Grid` gaps instead of page-local margin chains. Gap names map to the tokens in `DESIGN.md`.
3. Keep ordinary corners within the 4–8px PrintOps vocabulary. Pills are for status and filters only.
4. Every icon-only action uses `IconButton` with a localized `label`. Emoji are not interface icons.
5. Every overlay has a labelled dialog, Escape behavior, focus containment, a visible close action, and focus restoration.
6. Keep EN/TH copy in translations. Components accept content; they do not hard-code operator-facing language.
7. Preserve explicit operational consequences. Shared composition must never combine proof generation with physical printing or weaken disabled safety states.
8. Binary state must have a visible icon, shape, and localized label; never rely on color or text alone.
9. Control height comes from the `size`/`controlSize` variant and the `--control-height-*` tokens only. Controls in one row share a size; never patch a height or padding from a page stylesheet. `e2e/control-dimensions.spec.ts` enforces this across routes.

## Adding a component

- Confirm the pattern is repeated or is a required accessibility primitive.
- Put its public type and implementation in this folder and export it from `index.ts`.
- Add token-based styles to `ui.css`; do not introduce page-local hex colors.
- Test its semantic contract, not its implementation details.
- Migrate representative call sites in the same change and delete the replaced markup/styles when safe.
