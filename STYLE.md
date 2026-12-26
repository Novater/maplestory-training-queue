# Code style

All code in this repository follows Google's style guides. This file says which guide
applies to which code, which tools check it, and the few project rules the guides leave
open. When this file and a Google guide disagree, this file wins, and every such case is
listed under [Exceptions](#exceptions).

The goal is code a reviewer can read without having written it: full-word names, one idea
per line, and no magic values.

## Which guide applies

| Code                            | Guide                                                                                              | Checked by                                 |
| ------------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| TypeScript, TSX, JavaScript     | [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html)                  | `gts` (Google's ESLint and Prettier setup) |
| CSS and SCSS                    | [Google HTML/CSS Style Guide](https://google.github.io/styleguide/htmlcssguide.html), CSS section  | Stylelint and Prettier                     |
| HTML                            | [Google HTML/CSS Style Guide](https://google.github.io/styleguide/htmlcssguide.html), HTML section | Prettier                                   |
| Python (`tools/`)               | [Google Python Style Guide](https://google.github.io/styleguide/pyguide.html)                      | Ruff                                       |
| Shell (`tools/`)                | [Google Shell Style Guide](https://google.github.io/styleguide/shellguide.html)                    | ShellCheck and shfmt                       |
| Rust (`apps/overlay/src-tauri`) | Google has no public Rust guide; use the Rust defaults                                             | `rustfmt` and Clippy                       |

Run `pnpm lint` before every commit. `pnpm format` fixes most formatting by itself.

## Naming

Names are full words that say what a thing is or does. A new reader should not need the
surrounding code to decode one.

- Write `timeToLevel`, not `ttl`; `.party-row`, not `.lr`; `--color-text-muted`, not `$mut`.
- Well-known abbreviations are fine: `id`, `url`, `exp`, `ign`, `hp`, `ui`.
- Treat acronyms as words: `loadHttpUrl`, `discordId`.
- Single letters only for names used within about 10 lines, as the Google TypeScript guide
  says. Two conventions are fine at any length: `x` and `y` (with `x0`, `y1`, `dx`, `dy`) for
  pixel coordinates, and `i` and `j` for loop indexes.

### TypeScript names

From the Google TypeScript guide:

- `lowerCamelCase` for variables, functions, methods, properties and parameters.
- `UpperCamelCase` for classes, interfaces, types and enums.
- `CONSTANT_CASE` for module-level constants and enum values.
- File names are `snake_case`: `session_details.tsx`, `room_menu.tsx`.
- Named exports only; no `export default`.

### CSS class names

The Google CSS guide asks for class names that describe purpose and use hyphens between
words. This project names classes in three parts:

- **Component:** the thing as a whole. `.pace-bar`, `.party-row`, `.room-menu`.
- **Part:** the component name plus the part name. `.pace-bar-fill`, `.party-row-name`.
- **Variant:** a fixed kind of the component, named component plus kind and added next
  to the component class. `.action-button.action-button-primary`, `.icon-small`.
- **State:** something that changes while the page is open, as a separate `is-` class.
  `.chip.is-selected`, `.text-field.is-focused`, `.text-field.is-invalid`.

Rules:

- Hyphens only. No `__`, `--` or camelCase in class names.
- Style classes, never IDs or bare element selectors inside a component
  (`.pace-bar i` hides what the `i` is; call it `.pace-bar-fill`). Stylelint rejects
  `b`, `i`, `u`, `s`, `span`, `small`, `em`, `p`, `div` and `strong` after a class. Tags
  that say what they are (`td`, `a`, `button`, `input`, `img`, `svg`) may be styled by tag
  inside their component.
- `is-` classes are only styled together with their component class, so `.is-open` on
  one component can never affect another.
- No tag before a class (`.chip`, not `button.chip`). The class already says what the
  element is; a tag only raises the selector's weight. Stylelint checks this.

## CSS

### Tokens: no raw values in components

Colours, fonts, font sizes, spacing, corners, shadows and transition times come from
`apps/web/src/styles/_tokens.scss` as CSS variables. Component styles never contain a hex
colour, `rgba()` or font name, and never a raw value for margin, padding, gap,
border-radius, font-size or a transition time. Stylelint checks all of these.

- **Spacing** is in 2-pixel steps and the name gives the size: `--space-4` is 8px. For a
  negative margin, write `calc(var(--space-2) * -1)`.
- **Font sizes** are numbered from `--font-size-1` (9px) to `--font-size-15` (64px).
- **Corners:** `--radius-small` (2px), `-medium` (4px), `-large` (8px), `-xlarge` (12px)
  and `-full` for pills and round buttons.
- **Times:** `--duration-fast`, `-medium`, `-slow` and `-long`. They become 0 for players
  who ask for less motion. Long keyframe animations, such as the level-up effect, may keep
  their own lengths.

A component's own dimensions (a 48px button, a 460px glow) and positions (`top: -3px`)
stay as plain values: they belong to that component, not to a scale. Borders are `1px`,
focus rings `2px`. If a page-layout value really fits no step, keep it and say why in a
comment above it, with `// stylelint-disable-next-line`.

Tokens are named by role, not by colour: `--color-accent`, `--color-ahead`,
`--color-text-muted`. Changing the gold accent then means changing one line.

Light and dark mode are two sets of the same tokens. Components never mention a theme.

### Formatting

From the Google CSS guide (Prettier and Stylelint enforce these):

- 2-space indentation, lowercase everything, single quotes, no quotes in `url()`.
- One selector per line, one declaration per line, a semicolon after every declaration.
- A blank line between rules.
- Declarations in alphabetical order.
- Shorthand properties where possible (`inset`, `padding`, `font`, `border`).
- Omit units after `0`; keep the leading zero (`0.5`); short hex where possible (`#fff`).
- No `!important`. Fix the selector instead.

### Files

One SCSS file per component, named after it: `styles/overlay/_pace_bar.scss` holds
`.pace-bar` and nothing else. Overlay components live in `styles/overlay/`, website
components in `styles/site/`, and components both use in `styles/components/`. Element
defaults and small helper classes go in each folder's `_base.scss`. Each file opens with a
one-line comment that says what the component is and where it appears.

A rule belongs to the file of the element it styles: `.dialog .icon-button` is in
`_icon_button.scss`. The entry files (`overlay.scss`, `web.scss`) list the files in cascade
order; when two rules of equal weight style the same element, the later file wins. Prefer
fixing such a tie in the selector over depending on the order.

```scss
// Pace bar: this session's EXP/hr against the player's average, under the big number.

.pace-bar {
  background: var(--color-track);
  border-radius: var(--radius-full);
  height: var(--size-bar);
  position: relative;
}

.pace-bar-fill {
  background: var(--color-neutral);
  border-radius: inherit;
  inset: 0 auto 0 0;
  position: absolute;
  transition:
    background-color var(--duration-medium) var(--easing-standard),
    width var(--duration-slow) var(--easing-standard);
}

.pace-bar-fill.is-ahead {
  background: var(--color-ahead);
}

.pace-bar-fill.is-behind {
  background: var(--color-behind);
}
```

## TypeScript

Highlights from the Google TypeScript guide that matter most here:

- `const` by default, `let` when the value changes, never `var`.
- `===` and `!==` always (`== null` is the one allowed exception).
- No `any`; use a real type or `unknown`. No `as` casts or `!` without a comment saying why.
- Every exported function, component and type has a JSDoc comment saying what it is for.
- Single quotes; template literals instead of string concatenation.
- No inline `style={{...}}` for anything a class can do. Inline styles are allowed only for
  values computed at runtime, such as a bar's width, and then they only set a CSS variable
  that the stylesheet reads:

  ```tsx
  <div class="pace-bar-fill" style={{'--fill-percent': `${percent}%`}} />
  ```

## Comments

- Explain why, not what. The code already says what.
- A file starts with a short comment saying what it holds (`@fileoverview` in TypeScript).
- `TODO(name or issue): explanation`, as the Google guides ask.

## Exceptions

| Rule                                      | Exception                                                             | Why                                                              |
| ----------------------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------- |
| TypeScript functions are `lowerCamelCase` | Preact components are `UpperCamelCase`                                | JSX treats lowercase tags as HTML elements                       |
| TypeScript files are `snake_case`         | Files whose name a tool requires (`vite.config.ts`, `wrangler.jsonc`) | The tool looks for that exact name                               |
| Named exports only                        | Build config files and the Worker entry (`apps/worker/src/index.ts`)  | Vite, Vitest, ESLint and Cloudflare load these by default export |
| SCSS file names                           | Sass partials start with `_`                                          | Sass needs it to know a file is imported, not compiled alone     |
