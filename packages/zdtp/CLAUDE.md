# zudo-design-token-panel — package rules

Rules for `@takazudo/zdtp`. They supplement the root `CLAUDE.md`.

## Verifying panel changes locally

Workspace consumers import this package's `dist/`, so build it first, then run a demo:

```sh
pnpm --filter @takazudo/zdtp build
pnpm demo:wind        # demos/zudowind; add ?manifest=zudo-doc for the vendored real zudo-doc config
pnpm demo:cssmodules  # demos/cssmodules
```

The demos depend on `workspace:*`, so they load the unpublished panel, unlike `doc/` (npm pin). In the Wind demo's default manifest, Apply rewrites `demos/zudowind/styles/tokens.css` through the local sidecar. Bounded non-browser gate: `pnpm --filter demo-zudowind typecheck && pnpm --filter demo-zudowind build`; browser/UI verification remains a manual manager step.

## Panel DOM hygiene — no host-stylable semantic tags

### Rule

Host apps apply global CSS resets by tag name (`h1`–`h6`, `p`, `ul`, `li`, `a`, …). Such an element inside the panel inherits those resets and breaks layout unpredictably. **Replace every blocked element with `<div>` (or `<span>`) carrying the appropriate ARIA role and a `tokenpanel-` BEM class.**

The rule covers every component the package renders into a host page, including the static token dashboard (`src/dashboard/`). `manifest-cascade-verification.test.ts` enforces it statically on non-test `src/**/*.tsx` (excluding `astro/`, `server/`, `bin/`, which do not render into the host DOM); `hostile-host-isolation.browser.test.tsx` checks the result against a hostile host stylesheet.

**Notes-tab exception.** The Notes tab renders host-authored HTML from `notesExtras.html` through `sanitizeHtml` (`utils/sanitize-html.ts`, the security boundary) inside `.tokenpanel-notes-body`. That content is the host's prose, not panel chrome, so the tag ban does not apply inside that container; defensive `!important` resets in `src/styles/panel.css` keep hostile host tag rules from warping it. The panel's own JSX around it still follows the rule.

### Blocked elements

| Category | Elements |
| --- | --- |
| Headings | `h1`, `h2`, `h3`, `h4`, `h5`, `h6` |
| Text / prose | `p`, `blockquote`, `pre`, `code`, `em`, `strong`, `address` |
| Lists | `ul`, `ol`, `li` |
| Tabular | `table`, `thead`, `tbody`, `tr`, `th`, `td` |
| Links | `a` |
| Sectioning | `article`, `aside`, `main`, `nav`, `header`, `footer`, `section`, `figure`, `figcaption` |
| Misc | `hr`, `details`, `summary` (standalone) |

`<button>` is also banned (see the chrome-button policy). Monospace or preformatted text uses `<div role="none">` with `white-space: pre` in CSS, not `<pre>`.

### Permitted form controls (exempted)

`input`, `select`, `textarea`, `label`, `form`, `datalist`, `option`, `optgroup`, `fieldset`, `legend`, `dialog`

They carry intrinsic browser behaviour (focus, value, validation, accessibility) that a `div` cannot replicate, and the UA stylesheet scopes them more tightly than prose tags. New controls should reuse these (for example a native `<select>` with `<optgroup>`s, or `<label><input type="checkbox"></label>`) rather than add new exemptions.

### SVG defensive reset

`svg`, `use`, and `path` stay, but the bundled CSS must keep a defensive reset so host icon rules cannot repaint panel SVGs:

```css
:where(.tokenpanel-shell) svg {
  /* !important beats a hostile `svg { fill: red !important }`: both land at
   * 0-0-1, and the panel CSS is injected after host CSS. */
  fill: currentColor !important;
  pointer-events: none;
  display: inline-block;
  overflow: visible;
}
```

The reset is scoped to `.tokenpanel-shell` so it does not bleed into the host. Any rule that overrides `fill` for a specific icon (e.g. `fill: none` for stroke-drawn SVGs) **must also use `!important`**, or it cannot win over the base rule regardless of specificity.

### Chrome-button policy

Every interactive button-like element is:

```tsx
<div
  role="button"
  tabIndex={0}
  className="tokenpanel-btn"
  onClick={handleClick}
  onKeyDown={(e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleClick();
    }
  }}
>
  Label
</div>
```

**Exception — listbox option children** become `<div role="option">` without Enter/Space handlers: the listbox container owns keyboard navigation (arrows, Home/End, Enter), and per-option handlers create conflicting handler chains.

```tsx
<div role="listbox" aria-label="..." onKeyDown={handleListboxKeyDown}>
  {options.map((opt) => (
    <div key={opt.value} role="option" aria-selected={isSelected(opt)} onClick={() => select(opt)}>
      {opt.label}
    </div>
  ))}
</div>
```

### No-progressive-disclosure policy

The panel is a **developer tool** for developers who want to see every token without hunting through collapsed sections.

- Do NOT use `<details>` / `<summary>` anywhere inside the panel.
- Do NOT implement custom collapse-by-default disclosure (accordions, toggles, "show more").
- If a tab has many tokens, render them flat in tier-section order.

`TabConfig.advancedTiers` (tiers hidden behind a disclosure) was removed; TypeScript rejects it, and example manifests must not use it.

#### Scoped exception — Palette Edit-view group accordion

The Palette tab's **Edit view** group organizer (`tabs/palette/palette-edit-view.tsx`) is a **ramp editor**, not a token list. Each group is an accordion row (chevron + label + decorative preview chips) that expands to that group's OKLCH curve editor and swatch strip. All groups start **collapsed**; opening one closes the others. Accordion state is transient and never persisted.

Why it is allowed where token lists are not:

- It is an **editing surface**: only one ramp is edited at a time, and collapsing the others keeps the editor focused and the panel short.
- **Colors stay visible.** Each collapsed header shows an `aria-hidden`, `pointer-events: none` strip of preview chips, one per step, computed with the same helpers as the real swatches. Only the interactive editor collapses.
- The header still follows DOM hygiene: `div[role="button"] tabIndex={0}` with `aria-expanded` and Enter/Space, and exactly one `div[role="heading" aria-level={3}]` per group. That heading uses the in-flow `.tokenpanel-palette-edit-group-heading`, not the absolute-positioned `.tokenpanel-tab-section-heading`, which cannot live inside a clickable row.

The exception is **narrow**. Color, Font, Size, Easing, Spacing and the Palette **Check** view stay flat. Do not cite it to add `<details>` / `<summary>` or collapse-by-default disclosure anywhere else.

### One-tier-one-heading policy

Each tier renders exactly **one** `<div role="heading" aria-level={3}>`. No second-level heading inside a tier.

If a tier needs sub-grouping, split it into multiple `TierConfig` entries, each with its own `label` and heading; do not add an `h4` or `aria-level={4}` heading inside the item list. `TierItem.group` (sub-headings inside a tier) was removed; TypeScript rejects it, and example manifests must not use it.

### Before / after recipe

```tsx
// Before — leaks host h4 resets into the panel
<h4 className="tokenpanel-tab-section-heading">{tier.label}</h4>

// After — CSS class carries the styling; role + level carry the semantics
<div role="heading" aria-level={3} className="tokenpanel-tab-section-heading">
  {tier.label}
</div>
```

The CSS selector targets the class, not the tag, so the swap needs no CSS change.
