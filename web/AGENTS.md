# Frontend development guidelines

These conventions apply to developers and AI assistants working on the frontend. See `package.json` for the current dependencies and scripts.

---

## 1. Project overview

### Technology stack

| Category             | Tools                                                            |
| -------------------- | ---------------------------------------------------------------- |
| Package manager      | Bun                                                              |
| Framework            | React 19, TypeScript                                             |
| Data and requests    | @tanstack/react-query, axios, Zustand                            |
| Routing              | @tanstack/react-router                                           |
| Tables and lists     | @tanstack/react-table, @tanstack/react-virtual                   |
| Internationalization | i18next, react-i18next, i18next-browser-languagedetector         |
| Dates                | Day.js                                                           |
| UI and styling       | Base UI, Phosphor, Tailwind CSS, clsx / class-variance-authority |
| Forms                | React Hook Form, Zod                                             |
| Charts               | @visactor/vchart, @visactor/react-vchart                         |
| Utilities            | qrcode.react, oxfmt, oxlint, vitest (optional)                   |

Reuse project components and behavior first (see [3.3 Components](#33-components)). If none fits, evaluate installed dependencies and mature, well-maintained open-source libraries. Implement your own only when reuse, composition, and reasonable extensions still fall short; explain the missing capability.

---

## 2. Contents

- [1. Project overview](#1-project-overview)
- [2. Contents](#2-contents)
- [3. Development guidelines](#3-development-guidelines)
  - [3.1 Internationalization](#31-internationalization)
  - [3.2 Code style and types](#32-code-style-and-types)
  - [3.3 Components](#33-components)
  - [3.4 Performance](#34-performance)
  - [3.5 State management](#35-state-management)
  - [3.6 API requests](#36-api-requests)
  - [3.7 Forms](#37-forms)
  - [3.8 Routing](#38-routing)
  - [3.9 Error handling](#39-error-handling)
  - [3.10 Styling](#310-styling)
  - [3.11 File organization](#311-file-organization)
  - [3.12 Accessibility](#312-accessibility)
  - [3.13 Security](#313-security)
  - [3.14 Testing](#314-testing)
  - [3.15 Dependency management](#315-dependency-management)
  - [3.16 Build and deployment](#316-build-and-deployment)
- [4. Collaboration and commits](#4-collaboration-and-commits)
- [Changelog](#changelog)

---

## 3. Development guidelines

### 3.1 Internationalization

- SuperMind supports English (`en`, base) and Russian (`ru`, locale file `ru.json`). Any other interface language falls back to English. Keep regression fixtures aligned with these two resources.
- Each locale file is its own chunk: `src/i18n/config.ts` downloads only the interface language, and `main.tsx` renders once it has arrived. Russian has no English fallback, so every key of `en.json` must exist in `ru.json` (`src/i18n/__tests__/locale-loading.test.ts` checks it). A `t` call made before loading ends returns the key, so do not translate at module load. The `i18n` that `useTranslation()` returns is a snapshot of the render: after an `await`, its `language` and `resolvedLanguage` are stale.
- Public landing and About pages are removed. `/` redirects to the authenticated dashboard; model square and rankings live inside the authenticated layout and are controlled by `SidebarModulesAdmin.console`. The playground is labelled Chat; external chat presets are not sidebar modules.
- **Page text:** all user-facing copy must support i18n through `t()` from `useTranslation()`.
- **Where to translate:**
  - In React components, use `const { t } = useTranslation()` so the component re-renders when the language changes.
  - Outside React (utilities, constants, class methods), `import { t } from 'i18next'` is appropriate only when reactive updates are unnecessary. It does not automatically update existing values on language changes.
  - Child components must use `useTranslation()` independently, even when the parent already uses it.
- **Proper names:** brands, products, and technical terms such as API, React, or TypeScript may remain in English. Use an established translation where one exists.
- **Translation keys:** use consistent, semantically clear hierarchical names, such as `dashboard.overview.title`.
- **One term, one translation:** an action keeps the same verb in both languages and on every screen (Redeem is «Активировать» everywhere); follow `docs/translation-glossary.ru.md`.
- **Periods:** a period named by its length takes the name from `PERIOD_LABEL_KEYS` in `src/lib/time.ts` (24 hours, 7 days, 14 days, 30 days, 1 year), so the overview, the analytics, the log date picker and the rankings give one length one name. It also takes its window from `getPeriodStart` / `getPeriodRange` there: 24 whole hours from the UTC hour, or whole days from local midnight with today included, so one length covers the same time and totals the same on every screen. A calendar range keeps its calendar name (Today, This week, Current month).
- **Money words:** a client's screen names money as Balance, Spend, Key limit and Plan allowance (Баланс, Расход, Лимит ключа, Лимит тарифа), never Quota (Квота), the gateway's internal billing unit. Admin screens use the same words, plus Amount (Сумма) for a redemption code; they name the unit only as "quota units" («в единицах квоты») on a field entered in it, and keep it for events about the unit itself, such as quota clamping. `src/i18n/__tests__/admin-money-words.test.ts` checks the admin screens; see `docs/translation-glossary.md` and its Russian counterpart.
- **Counts:** `bun run i18n:sync` keeps only the keys of `en.json`, so Russian plural suffixes (`_few`, `_many`) do not survive. Write counts as a label and a number («Ценовых уровней: {{count}}»), format units with `formatUnitCount` and durations with `formatUptime` from `@/lib/format`, and relative times with `formatTimestampRelative` from the same module (its `short` style in a narrow cell; the `narrow` style of `Intl.RelativeTimeFormat` writes the Russian past as a minus sign, «-9 ч»). To style the number, use `<Trans>` with a component tag and a `{{number}}` value (`<count>{{number}}</count> selected`); a `{{count}}` value would start a plural lookup.

**Enums and copy in constants**

Feature `constants.ts` files often pair enums and states with labels or define success and error messages. To avoid missing translations and inconsistent usage:

- Success, error, and informational constants such as `SUCCESS_MESSAGES` and `ERROR_MESSAGES` hold **i18n keys** (identical to the English fallback). Translate them when displayed, e.g. `toast.success(t(SUCCESS_MESSAGES.API_KEY_CREATED))` or `toast.error(t(ERROR_MESSAGES.UNEXPECTED))`. Do not pass an untranslated `SUCCESS_MESSAGES.xxx` directly to a toast.
- For state and option labels, use a string `labelKey` and render `t(config.labelKey)`, or use `label` for the English key and render `t(config.label)`. Choose one convention per feature.
- When adding these constants, register the keys in `src/i18n/static-keys.ts` if used for extraction, or include literal `t('...')` calls so the scanner finds the translations.

**Number formatting and Intl locales (mandatory)**

- Prefer `formatNumber` and `formatCompactNumber` from `@/lib/format` for ordinary and compact numbers. Use `@/lib/currency` or existing domain formatters for amounts, balances, and quotas. Preserve precision, units, and conversion semantics. Use `Intl.NumberFormat` directly only for options existing helpers cannot express. Never change precision just to standardize calls.
- Nonstandard interface language codes such as `zhCN` and `zhTW` are not valid BCP 47 tags. Convert interface languages using `toIntlLocale()` from `@/i18n/languages` before passing them to `Intl.*`, `toLocaleString`, `toLocaleDateString`, `toLocaleTimeString`, or shared formatters. This includes destructured values, aliases, and forwarded arguments. Do not create separate mappings: handling Simplified Chinese alone misses Traditional Chinese.
- React components subscribe via `useTranslation()` and compute `const locale = toIntlLocale(i18n.resolvedLanguage || i18n.language)` at render time, e.g. for `formatNumber(value, locale)`. Do not capture the current language in a module constant or initial state; formatting must update when it changes. Where a runtime default or fixed protocol language is intentional, omit the locale, pass `undefined`, or use a valid fixed tag.
- `bun run lint` and `bun run lint:fix` enable **`project/intl-locale` as an error**. It checks raw `language`/`resolvedLanguage`, local assignments and destructuring aliases, and invalid fixed tags in those calls. Do not disable the rule. Callers remain responsible for conversion across functions or modules, which static checks do not track.
- Changes to locale conversion or number formatting require regression tests for `en`, `ru`, and invalid-language fallback. Test language switching when component reactivity matters. For lint rule changes, verify both that invalid calls are flagged and that valid conversions are accepted. Type checks and a successful build do not replace those tests.

### 3.2 Code style and types

- **Expressions:** do not nest ternaries. Use `if`/`else`, early returns, or a function. A single concise ternary is fine.
- **Readability:** limit cyclomatic complexity; split complex logic into small functions. Use meaningful camelCase variable and function names.
- **TypeScript:** prefer specific types or `unknown` over `any`. Annotate parameter and return types explicitly. Use `import type { X } from '...'` for type-only imports.
- **Type checking:** after any TS or TSX change, run the type checker (e.g. `bun check -b`) and fix all type errors.
- **Lint:** lint affected files before finishing each change. Fix all lint errors in those files; assess warnings according to scope and risk.
- **Destructuring:** avoid unnecessary destructuring, especially of component props. Access `props.xxx` directly when clearer.

### 3.3 Components

**Search first, reuse next, add last (mandatory)**

- **Search before development:** before adding or changing UI, read the project `shadcn-ui` skill and use `rg --files` / `rg` to search `src/components/` and the relevant `src/features/`. Check `src/hooks/` for shared interactions. Search by use and behavior, not just the proposed component name. Read candidate implementations, props, and actual call sites before deciding.
- **Reuse order:** prefer a project business component that meets the need. If it falls short, assess existing props, slots, composition, and compatible extensions. Only if it truly does not fit should you compose primitives from `src/components/ui/`. Evaluate importing or implementing a component only for a remaining capability gap. External registry searches do not replace a project search.
- **Reuse behavior too:** importing `Button`, `Dialog`, or `AlertDialog` does not reuse copy behavior, confirmation flows, or dialog layouts. Where a business component already covers the behavior, do not recreate its interactions and styles inside a feature.
- **When adding an alternative:** identify the specific capability missing from candidates and record their paths and why reuse, composition, or compatible extension fails in the change summary or PR. Different copy, icons, dimensions, colors, or page location alone do not justify duplication. Use existing APIs and theme conventions first.
- **Composition:** feature components may own business data, permissions, events, and content, but must reuse shared UI and interactions. Preserve existing callers when extending a shared component. Do not add feature-specific logic for a single page or generalize prematurely to remove a few similar lines.
- **Native elements:** where project primitives cover buttons, inputs, selectors, popovers, or other controls, use them; do not hand-build equivalents or bypass them for the underlying library. Native elements are appropriate for ordinary semantic layout, hidden fields, or special controls not covered by project components. For special controls, explain what is missing and meet accessibility requirements.

Common starting points (not an exhaustive inventory):

| Scenario                                                             | Check first                                                                          |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Shared dialog layout                                                 | `@/components/dialog`                                                                |
| Confirmations for deletions, dangerous actions, and other operations | `@/components/confirm-dialog`                                                        |
| Copy button and clipboard interaction                                | `@/components/copy-button`, `@/hooks/use-copy-to-clipboard`                          |
| Empty, loading, and error states                                     | `@/components/empty-state`, `@/components/loading-state`, `@/components/error-state` |
| Tables, pagination, toolbars, list layouts                           | `@/components/data-table`; read its `README.md` and public exports                   |
| Buttons, inputs, selectors, tooltips, and other primitives           | `@/components/ui/`; consult `components.json` and local implementations              |
| Status, label, and count pills                                       | `@/components/status-badge`, `Badge` with `tone` and `appearance`                    |
| Panels and settings sections                                         | `Card`, `SettingsSection`; no card inside a card                                     |
| Callouts                                                             | `Alert` with `tone` (`neutral`, `info`, `success`, `warning`, `danger`)              |
| Charts                                                               | `VChart` from `@/lib/vchart`; `@/lib/use-chart-theme` for the theme name and colors  |

- Use function components and hooks with a single responsibility. Explicitly type component props using interfaces or type aliases.
- Avoid destructuring props unless needed. Prefer `props.xxx` for clarity (see [3.2 Code style and types](#32-code-style-and-types)).
- For files over about 200 lines, consider extracting child components or moving logic into a custom hook. Types may live in the component file or the module's `types` file.

### 3.4 Performance

- Use `useMemo` and `useCallback` where they prevent unnecessary rerenders. Avoid creating objects or arrays on the render path unnecessarily. Use `React.memo` when appropriate.
- Split code with `React.lazy` and dynamic `import` to keep initial load small.
- Choose suitable image formats and dimensions. Use virtualization (e.g. @tanstack/react-virtual) for large lists and consider lazy loading when many images are present.

### 3.5 State management

- Use Zustand `create` and give state and actions clear types.
- Subscribe with selectors rather than subscribing to the whole store, e.g. `const user = useAuthStore((s) => s.auth.user)`.
- Read and write `localStorage` inside the store for persistent state; restore it on initialization.
- Place stores in `src/stores/`. Split by function, give each file a single responsibility, and choose meaningful names.

### 3.6 API requests

- **React Query:** use `useQuery` to fetch and `useMutation` for mutations. Give each query a unique `queryKey` (prefer arrays) and call `invalidateQueries` as needed after a successful mutation. Handle server errors with `handleServerError` (see [3.9 Error handling](#39-error-handling)).
- **Switching views:** a query whose key follows a page, page size, search, filter, tab, period or month keeps the previous answer on screen until the next one arrives (`placeholderData: (previousData) => previousData`, `aria-busy` on the region where it helps). A skeleton or loading state shows only before the first answer, never on a switch.
- **Axios:** use the shared `api` instance with `baseURL`, `headers`, and `withCredentials: true`. GETs are deduplicated by default; opt out through configuration for special requests. Interceptors handle authentication refresh and redirects. The final Query/Mutation failure callback or the direct caller handles ordinary errors.

### 3.7 Forms

- Use React Hook Form with Zod. Define the schema in the feature's `lib/`, derive types using `z.infer`, and validate with `useForm` and `@hookform/resolvers/zod`.
- Submit through `onSubmit`, show loading and error states, and reset or close the form on success as appropriate. Map server validation errors to the relevant field (see [3.9 Error handling](#39-error-handling)).

### 3.8 Routing

- Use TanStack Router. Define routes in `src/routes/` with `createFileRoute` and validate search parameters using Zod and `validateSearch`.
- Run authentication and redirects in `beforeLoad`. Use directory structure, `_authenticated` prefixes, and `<Outlet />` for nested routes.
- Navigate with `useNavigate` or `Link` for type safety rather than directly manipulating `window.location`.

### 3.9 Error handling

- **Server errors:** use `handleServerError(error, fallbackMessage?)`, preferring the specific server reason. Show one notification for the same failure propagated through `cause`. Distinct operations should notify separately even when their messages match. Never log an entire Axios error object, which may contain credentials.
- **Notification ownership:** ordinary request interceptors do not show toasts. Use shared `createAppQueryClient` to notify on final Query/Mutation failure. A mutation with a custom `onError` owns its notification or form error. Do not report errors during automatic retries or for intentional cancellation. `meta.errorToast: false` disables automatic notifications; the page can still call the error handler.
- **Business failures:** preserve the API response contract. In queries, check `success: false` with `requireServerSuccess`, or throw `createServerError(response, fallbackMessage?)` at the business layer to retain the source. Direct requests must explicitly handle failed responses and rejected promises. Mutations must never present a failed save as a success.
- **Authentication compatibility:** retain stable error code mappings and the safe messages of `AuthOperationError`. Do not unwrap the source to show concealed details. Preserve existing refresh and redirect behavior and the prohibition on replaying one-time authorizations.
- **Presentation:** use consistent feedback such as `toast.error`. Route-level `errorComponent` should show a friendly page and record information useful for diagnosis.
- **Forms:** display validation and server field errors below the relevant field, using React Hook Form APIs such as `form.setError`.

### 3.10 Styling

- Prefer Tailwind utilities. Use `cn()` for dynamic class names and avoid inline styles for static cases.
- Use mobile-first responsive layouts (`sm:`, `md:`, `lg:`, etc.) and `src/styles/` for common styles. Limit inline styles in components.
- **Colors come from the theme tokens in `src/styles/theme.css`.** Both themes are equal, so a token already has its light and dark value: do not write `dark:` color overrides, raw palette classes (`text-emerald-600`; the `project/no-raw-palette` lint rule rejects them), hex values, or new tokens for one screen.
  - Surfaces, lowest to highest: `background` (canvas), `card` (panels and sidebar), `muted` / `secondary` (raised fill), `accent` (hover, active), `popover` (overlay). Lines: `border` (hairline), `border-strong` (overlays, outline buttons), `input` (control boundary).
  - Text: `foreground`, `muted-foreground`, `subtle-foreground`. `subtle-foreground` is the quietest text that still meets WCAG AA on every surface; do not fade a text token with an opacity step instead (`text-muted-foreground/60` is 2.8:1 on a light card, and the `project/no-faded-text` lint rule rejects it). Only an inactive control may fade (`disabled:text-muted-foreground/50`).
  - Status: `success`, `warning` (`warning-text` for text), `destructive`, `info`, each with a `-subtle` fill and a `-border`.
  - Brand: `brand` is the single accent. It fills the main button (`primary` is the same color), the active navigation item, and selected or checked state. Give a screen region one `primary` button; other actions use `outline`, `secondary`, or `ghost`. `signal` is the brand's readable text form for links and focus (`ring`).
  - Labels and charts: `chart-1` to `chart-8` (`chart-N-text` for text); code: `--syntax-*`. Chart fills reach 3:1 on `card` and `background` in both themes, and the `-text` variants 4.5:1 on those surfaces and on their own `/12` tint over them, with room for the browser's rounding (`status-badge-contrast.test.ts` checks them). A new light fill keeps each slot apart from its neighbors in slot order for protan and deutan readers (OKLab ΔE×100 ≥ 8 under the Machado 2009 simulation). Eight hues cannot keep every pair that far apart, so a chart that places series by name, like market share, also names them in its tooltip and list.
  - Avatars: `getUserAvatarStyle` in `@/lib/avatar` gives every hue the same OKLCH lightness, so the white initial stays above 4.5:1; vary only the hue. The color is written as `rgb()`, because the build targets browsers that cannot read `oklch()` and an inline style gets no fallback.
- Charts that rank a series (models or users by spend) have one accent: the leader takes `chart-1`, the rest step down through the neutral (`accentSeriesColors` in `@/lib/use-chart-theme`), stacked segments are parted by a hairline of the card, and hovering a legend entry gives its series the accent and fades the others. Charts that compare unrelated categories (market share, the flow) keep the `chart-N` hues. Spend axes and tooltips use the display currency, with every tick of an axis carrying the same decimals. A chart over time shows the breakdown of the period under the pointer and draws the period that holds the present hatched (bars) or dashed (lines), named "still counting" in the tooltip. The panel header names the chart and its total; the canvas carries no title.
- Dashboard overview: the console opens on four figures (the balance and how long it lasts at the period's spend, then the period's spend, requests and tokens against the same length of time just before), spend by model over a fixed window (`overviewWindow` in `features/dashboard/lib/overview.ts`: the last 24 hours by hour, or 7 or 30 days by day, kept in the address as `?period=` and offered only within `log_max_range_days`), the models' share of spend, the latest requests, and, for a super admin, a setup checklist, whose metadata line counts the models the catalog lists without metadata, matched by exact name or name rule as the catalog matches them (`/api/models/missing?match_rules=true`). The balance has its own card next to the three period figures. A verified new client sees the next available step and a checklist above the balance, with a compact empty state for statistics. Recent requests or activity in either comparison window keep the full overview visible. Setup links respect the sidebar switches for all roles. An unfunded wallet reads as not topped up yet. A content module (announcements, FAQ, API addresses, uptime, performance) shows its panel only when it has content; one that is switched on but empty is a line of the checklist instead of an empty panel, and one that is switched off is neither. The spend chart's header carries its legend rather than the total, which the Spend figure already shows. The blocks below the chart wait for every first answer and appear together.
- A control that navigates is a link: render `Link` (or `<a>`) styled with `cn(buttonVariants({ variant, size, className }))`. `Button` with a link in `render` is announced as a button.
- Controls are 32 px high by default (`h-8`), with `sm` 28, `xs` 24, and `lg` 40. Use the size prop of the primitive instead of height classes.
- Focus uses two utilities: `focus-ring` for buttons, tabs, and menu items, `focus-field` for fields. Do not add `ring-*` focus styles. Tooltip and collapsible triggers carry `focus-ring` themselves, so an element given to them as `render` needs none; a hand-built `<button>` or an element with `tabIndex={0}` takes one of the two, which the `project/focus-style` lint rule checks.
- Radius: `rounded-md` for controls, `rounded-lg` for panels, `rounded-xl` for overlays. Shadows belong to floating layers only, except the brand glow (`--glow`), which `focus-field` and the `glow-brand` utility on the main button use. No backdrop blur.
- Decorative backgrounds and glows come only from the named utilities in `src/styles/index.css`: `dot-grid` for the auth layout, setup and standalone error pages (the signed-in canvas stays plain), `halo` for the soft brand halo of those entry screens (`--halo-at` moves its center), `corners` for brand corner marks on the one panel a screen is about (the sign-in and setup forms, the dashboard and wallet balance; the panel must not clip its overflow), and `glow-brand`. Do not write ad hoc gradients or colored shadows, and do not name a utility `bg-*`: `tailwind-merge` reads it as a background color and drops `bg-background`. The light theme sets `--glow` to transparent, so the glow and the halo show only in the dark theme.
- Motion: `--motion-feedback` (160 ms) for hover and press, `--motion-enter` (220 ms) for entrances, and `--motion-signature` (600 ms) with `--ease-out-expo` for the signature motions (`MOTION_TRANSITION.signature` in `lib/motion.ts`). The signature motions are the sign-in headline decrypting once a session (`DecryptText`), metrics counting up when they first appear (`CountUp`), rows the usage logs have not shown before rising in (`useRowEntrance` from `@/components/data-table`; at most 8, 60 ms apart; the row ids must name the record, not its position), the `_` caret after the headline a screen opens on (`TerminalCaret`, `motion-safe:animate-caret`), and the block caret at the end of a streaming chat answer. Animate only `transform` and `opacity`. Each one stops under `prefers-reduced-motion`, and assistive technology reads the final text, never an intermediate frame.
- Type: Geist (the body font) is the interface voice and Geist Mono (`font-mono`) marks data. The primitives set the interface sizes: buttons, toggles, tabs, labels, inputs and selects, menu and command items, alert, card, dialog, panel and settings section titles, and table headers use 13 px (`text-ui`), badges 12 px (`text-xs`), sidebar entries 14 px (`text-sm`), titles 15 px (`text-title`), and the page title (`SectionPageLayout`) 20 px, growing to 24 px. Titles alongside metadata start at 18 px and grow to 24 px. The overview opens with a 24 px title that grows to 26 px on larger screens. A page is titled like its sidebar entry, in both languages; tabs name the sections inside it. A badge beside the title, such as a setting's value or a role, goes in `SectionPageLayout.TitleMeta`, outside the `h1`. Numbers, amounts, keys, IDs, model names, paths, code, and keyboard shortcuts use `font-mono`, data columns `tabular-nums`; the desktop status bar is mono as well. The headline a screen opens on (the sign-in pitch at 52 px, the setup title, the empty chat, an error code) stays in mono as the brand's signature. Do not set `font-mono` on interface text for effect. `text-2xs` (11 px) is the smallest size. Do not name a size utility `text-*` beyond Tailwind's scale: `tailwind-merge` reads an unknown `text-*` as a color.
- Headings follow one scale. A block title (card, dialog, sheet, settings section, or a titled block on the page) is `text-title font-medium`; the title primitives already set it, so do not pass them a size. A subsection inside a card, form, drawer, dialog, or dashboard panel is `text-ui font-semibold`. Small uppercase captions (`text-2xs`/`text-xs`, muted) label metrics and groups. A description is never larger than its title: `text-ui` under a block title (`CardDescription`), `text-xs` under a subsection or a label (`FormDescription`). The `project/heading-type-scale` lint rule reports an `h2`–`h4` that sets its weight without the scale; a `font-mono` heading that names data, such as a model, keeps its own size. `text-ui` and `text-title` keep whole-pixel line heights so text sits in the middle of a control; register any new size token in `cn` (`lib/utils.ts`) as well.
- A layout that depends on the width of its pane rather than the window, such as a data table toolbar or a list beside an editor pane, uses container queries (`@container/<name>` with `@lg/<name>:` variants) instead of viewport breakpoints.
- App shell: the active sidebar entry gets the `brand-subtle` fill and one brand bar that glides between entries (a shared motion `layoutId`, `MOTION_TRANSITION.indicator`, instant under reduced motion); sidebar entry icons are `subtle-foreground` at rest, `muted-foreground` on hover, and `signal` on the active entry. Sidebar group labels are sentence-case captions in `subtle-foreground` (`SidebarGroupLabel`) that fold their group: the sidebar remembers folded groups by group id (`useSidebarGroupsStore`), starts with Admin folded, opens a group when the user reaches one of its pages, and shows every entry in the icon-only sidebar. The desktop sidebar starts as the icon rail from 768 px to 1279 px and expanded from 1280 px, and follows the screen width until the user toggles it; that choice (`sidebar_state` cookie) then holds at every width. The account (avatar, name, balance) sits at the foot of the sidebar, and its menu carries language and theme; the app header keeps only the path, phone search and notifications. Read the signed-in user's live balance and counters through `useSelfQuery` (or `selfQueryOptions` in a page's query options, as the wallet does), not from the auth store's sign-in snapshot; every reader shares that one cache entry, so refreshing it after a payment also updates the sidebar. When configured, the documentation link sits directly above the account in the sidebar, including the icon rail and the phone drawer. The desktop status bar holds the admin footer (`footer_html`). On a phone `SiteFooter` shows that text below the page. All page footers show only the configured footer text. Documentation belongs only in the signed-in sidebar. The public legal pages show the dashboard link and notifications only to signed-in users. The header path comes from the sidebar navigation (`getNavTrail`), so a page shows there once it is in the sidebar. The desktop status bar shows only data the app already has (the last `/api/status` check, the API address, server uptime); add nothing to it that needs a new request.
- Icons are Phosphor (`@phosphor-icons/react`), imported by their `…Icon` names and sized with `size-*`. The weight is Regular, sidebar navigation included; `weight='bold'` and `weight='fill'` replace stroke widths and fill classes. The root `IconContext` in `main.tsx` makes every icon 24 px unless sized and `aria-hidden`; an icon that carries meaning on its own passes `aria-hidden={false}` and `alt`. Provider logos (`@lobehub/icons`) and admin-configured icons (`react-icon-by-name`) are the only other sources.

### 3.11 File organization

- Feature modules belong in `src/features/<feature>/`, with `components/`, `lib/`, `hooks/`, and `api.ts`, `types.ts`, `constants.ts`, or entry components as needed.
- Shared components belong in `src/components/`; shared utilities and types in `src/lib/`. Use PascalCase for component files, kebab-case or `types.ts` for utilities/types, and PascalCase names and `export type` for type definitions.

### 3.12 Accessibility

- Use semantic HTML (`header`, `nav`, `main`, etc.). Associate each form control with its label.
- Support keyboard interaction and focus order.
- Icon-only buttons have an accessible name: `CopyButton` names itself, and takes a specific `aria-label` when several sit on one screen. Keyboard focus survives a content change: a pager stays mounted while its next page loads, and the billing history pager keeps its end buttons focusable with `focusableWhenDisabled` (styled through `data-disabled:`) when there are several pages; `DataTablePagination` still disables them natively. A form that stays inert until its data loads opens with focus on its container and moves it to the first field once ready, unless the user has moved it.
- App-wide shortcuts use the platform's primary modifier through `isPrimaryShortcut` in `@/lib/keyboard-shortcut`: ⌘ on Apple devices (Ctrl stays with text editing there), Ctrl elsewhere; a layout that types another script, such as Cyrillic, matches by the physical key. ⌘K / Ctrl+K opens the command menu and ⌘B / Ctrl+B toggles the sidebar; a control that answers a shortcut names it in `aria-keyshortcuts`. Supply `aria-label` and `aria-expanded` where necessary, hide decorative icons with `aria-hidden="true"`, and provide a text equivalent for meaningful icons.
- Meet WCAG 2.1 AA contrast guidelines: at least 4.5:1 for normal body text.

### 3.13 Security

- Enforce authentication and permission checks at route and API layers. Require confirmation for sensitive operations.
- Validate data on both frontend and backend. Never rely on frontend validation alone. Do not persist sensitive information in client storage or hard-code keys. Use environment variables for configuration.
- Rely on React's default escaping and use `dangerouslySetInnerHTML` cautiously. Handle cross-origin requests and cookies with `withCredentials` and backend CSRF protection.

### 3.14 Testing

- Prefer Vitest unit tests (`*.test.ts`) for utilities and pure logic. Use React Testing Library for component interactions and behavior; avoid testing implementation details.
- Add or update tests with new features, bug fixes, and behavior changes. For a bug, first write a reliably failing reproducer, then implement the fix and confirm the test passes.
- Layout, size, scroll positioning, focus, keyboard interaction, selection, disabled/loading/empty states, and responsive behavior changes require regression tests for the user-visible behavior affected.
- Keep module tests in the module's own `__tests__/` directory, e.g. `src/components/model-group-selector/__tests__/layout.test.ts`. Do not place new test files alongside production files.
- Name files for the responsibility tested, such as `layout.test.ts`, `selection.test.ts`, or `validation.test.ts`. One test file should cover a focused module or responsibility; avoid large cross-module test files.
- Each case should protect one describable behavior. Name the triggering condition and expected outcome, and use Arrange, Act, Assert. Do not mix unrelated assertions.
- Cover main success paths and relevant edge and failure cases, including empty, single, and multiple items, long text, invalid input, disabled states, asynchronous failures, and fallback behavior. Do not enumerate cases just to increase the count.
- Layout tests should assert stable contracts such as fixed dimensions, direction, overflow, scroll target, and fallback. Rendering alone is insufficient. Do not depend on pixel variation, browser internals, or fragile snapshots of full class strings.
- Query components and perform clicks, typing, keyboard input, and focus changes from the user's perspective. Assert visible results, accessible states, or external callbacks. Do not assert internal state, private function call counts, or DOM nesting irrelevant to users.
- For accessibility-sensitive components, cover accessible names, keyboard operation, and attributes such as `aria-expanded`, `aria-selected`, `aria-disabled`, and `aria-invalid` matching the visual state.
- For i18n copy, prefer semantic roles, labels, or translation keys. Do not tie unrelated behavior to the entire display string in one language. When the translation itself is the contract, explicitly cover switching languages or fallback.
- Async tests must await a defined UI state or promise result. No fixed `sleep`, timing assumptions, or races. Mock timers, network requests, and browser APIs only at necessary boundaries and restore them after each case.
- Prefer real code paths. Mock only uncontrollable external boundaries such as networks, time, randomness, storage, or browser APIs. Do not mock the module under test or calculate expectations by copying production logic.
- Use minimal, explicit, meaningful fixtures. Initialize and clean up global state, caches, `localStorage`, mocks, and timers independently so tests can run individually and in any order.
- Snapshots are suitable only for stable, manually reviewable structures. Do not use large snapshots of interactive components, complex DOM, or Tailwind classes as a substitute for behavior assertions.
- Add integration and E2E coverage for critical flows (e.g. MSW for API simulation, Playwright/Cypress). Aim for at least 80% coverage on core functions, emphasizing business paths and key branches.
- Protect real user behavior, stable API contracts, or explicit regressions. Do not add smoke tests, sleeps/timing checks, random inputs, logs, or cases that merely prove code ran for coverage numbers.
- New or substantially rewritten tests should prefer standard Vitest and React Testing Library assertions and queries over handwritten generic helpers. Extract test helpers only for project-specific business invariants.
- When cleaning tests, merge duplicates and remove unclear implementation assertions. If an old test indirectly covered a real contract, replace it with a smaller direct behavioral test.
- Before committing, run at least the affected test files, relevant suites based on impact, `bun check -b`, and lint on affected files. Do not claim tests are complete without fresh passing results.

### 3.15 Dependency management

- Use Bun: `bun install`, `bun add <pkg>`, `bun add -d <pkg>`, `bun remove <pkg>`, `bun pm ls`, `bun update`, etc.
- Evaluate maintenance, size, and license before adding a dependency. Separate production and development dependencies, use `^`/`~` appropriately, and update regularly for security fixes.

### 3.16 Build and deployment

- Use Rsbuild (`rsbuild.config.ts`). Consult `package.json` for scripts such as `bun run dev`, `bun run build`, `bun check -b`, `bun run lint`, and `bun run format`. See [3.15 Dependency management](#315-dependency-management).
- See [3.4 Performance](#34-performance) for code splitting and lazy loading. Use appropriate resource formats and sizes. Put configuration in `.env` with the `VITE_` prefix; do not hard-code keys.
- Before release, run type, lint, and format checks; complete a production build and check artifact sizes and environment configuration.

---

## 4. Collaboration and commits

- Write clear commit messages that follow project conventions and describe what changed and why. Use Chinese or English consistently.
- Review changes for adherence to these guidelines, quality, performance, and security.
- Before finishing a UI change, check that new components, primitive imports, and hand-built interactions do not bypass shared business components. Replace duplicate implementations within the change with existing components. For any new implementation retained, document the capability gap. Type checks, lint, and passing tests do not replace this review.
- Update the relevant documentation and `AGENTS.md` when major features or guidelines change.

---

## Changelog

- **2026-01-28:** Initial guidelines for internationalization, code, components, and types.
- **2026-01-28:** Added state management, APIs, forms, routing, error handling, styling, file organization, accessibility, security, testing, dependencies, build, and deployment.
- **2026-01-29:** Reorganized the document, merged duplicates, and clarified priorities and cross-references.
- **2026-01-31:** Added the section 3.2 requirement to type-check TS/TSX changes and fix all errors.
- **2026-06-21:** Added the section 3.2 lint requirement to fix errors in affected files before finishing changes.
- **2026-09-06:** Clarified mandatory component searches, priority of business components, when new implementations are appropriate, where to look, and review requirements.
- **2026-12-07:** Redesign: Lucide replaces Hugeicons, section 3.10 documents the theme tokens, control heights, focus utilities, and the raw palette lint rule, and the reuse table lists badges, panels, callouts, and charts.
- **2026-12-08:** "Hacker IDE" redesign, stage 1: Neon Crimson palette, `primary` becomes the brand, Geist and Geist Mono replace Inter and JetBrains Mono, and section 3.10 allows the brand glow and the named `dot-grid` and `glow-brand` utilities.
- **2026-12-08:** "Hacker IDE" redesign, stage 2: Geist Mono becomes the interface voice of the UI primitives; section 3.10 records where it applies.
- **2026-12-08:** "Hacker IDE" redesign, stage 3: the app shell (gliding active marker and `//` group labels in the sidebar, header path, desktop status bar, mono page titles, search field with a shortcut hint); sections 3.10 and 3.12 record the shell rules and the ⌘K / Ctrl+K command menu shortcut.
- **2026-12-08:** "Hacker IDE" redesign, stage 4: key screens (auth and setup canvas with the `halo` and `corners` utilities, decrypting sign-in headline and request example, large mono error codes, dashboard metrics counting up, streaming caret and terminal prompt in the chat, usage log rows rising in with a status dot); section 3.10 records the decorative utilities and the motion tokens and signature motions.
- **2026-12-08:** "Hacker IDE" redesign, stage 5: polish after a sweep of every console page at 1280 px in both themes; faded secondary text becomes `subtle-foreground` (AA on every surface) and section 3.10 forbids fading text tokens, checked by the `project/no-faded-text` lint rule.
- **2026-12-08:** "Hacker IDE" redesign, stage 6: Phosphor replaces Lucide (Duotone in the sidebar navigation, Regular elsewhere), sidebar group labels lose the `//` prefix and become uppercase captions, sidebar entries grow to 14 px, and the admin footer moves into the desktop status bar; section 3.10 records the icon and shell rules.
- **2026-12-08:** Polish after a page-by-page review: sections 3.1 and 3.10 record the `text-ui` and `text-title` tokens, the heading scale and its `project/heading-type-scale` lint rule, container queries for pane-width layouts, one translation per term, and how to write counts.
- **2026-12-08:** Two type voices: Geist becomes the interface voice and Geist Mono marks data and the headline a screen opens on; badges grow to 12 px, the header path keeps the case of the sidebar entries, and section 3.10 and the `project/heading-type-scale` rule take the scale without `font-mono`.
- **2026-12-08:** Quiet sidebar: Regular icons in `subtle-foreground`, sentence-case group labels that fold their group (Admin starts folded), and the account with its balance, language and theme at the foot of the sidebar instead of the app header; section 3.10 records the shell rules.
- **2026-12-08:** Charts with one accent: the dashboard analytics charts give the leading model or user the brand color and the rest neutral steps, tick spend axes in the display currency, show the period breakdown on hover, mark the period still counting, and drop titles that repeat the panel; section 3.10 records the chart rules.
- **2026-12-08:** Overview cockpit: the dashboard overview opens on the balance with its runway and the period's figures against the period before, then spend by model, recent requests and a super admin setup checklist instead of empty content panels; section 3.10 records the overview and that a control that navigates is a link.
- **2026-12-09:** Each interface language loads as its own chunk before the first render, and channel cards lay out by the width of the content pane; section 3.1 records the loading rules.
- **2026-12-09:** Sidebar groups General, Activity, Personal and Admin: Chat joins General, the logs move to Activity, and the dashboard analytics (models, flow, users) get an Analytics entry there, so the header path and the command menu reach them; the analytics page is titled like its entry, and the overview spend chart links to it.
- **2026-12-09:** First steps for a new client: until the account's first request, the overview shows a client the steps to fund the balance, create an API key and send a request, and a never-funded balance reads as not topped up yet; section 3.10 records it.
- **2026-12-09:** Page titles match the sidebar: Usage Logs, Model metadata and Subscriptions are titled like their entries, and the Channels and System Info badges move out of the `h1` into `SectionPageLayout.TitleMeta`; section 3.10 records the rule.
- **2026-12-09:** One set of periods: the analytics offer 24 hours, 7 days, 14 days and 30 days (30 days replaces 29, and a default saved as 29 days opens on 30), the log date picker and the rankings name their periods the same way, and section 3.1 records where the names come from.
- **2026-12-09:** Money words: the wallet, profile, API keys, analytics, subscription plans and check-in say balance, spend, key limit and plan allowance instead of quota; the glossaries and section 3.1 record the rule.
- **2026-12-09:** Empty balance in the chat: a request the balance or plan allowance cannot cover gets a warning in the answer that says so and links to the wallet, with the server's text and request id under Details, and a failed chat request no longer repeats itself in a toast.
- **2026-12-09:** Money words in server messages: top-up, referral transfer and check-in errors say balance, amount and referral rewards instead of quota, and a subscription bought with the balance logs the charge as money instead of a raw quota number. Stored log keys and the payment error keys keep their text; only their displayed values change.
- **2026-12-09:** Accessible names and focus: the billing history names its copy and page buttons, announces the page and keeps focus on the page button through the last page, and the API key form opens on its Name field once its data loads instead of on the footer's Close; section 3.12 records the rules.
- **2026-12-09:** Contrast: the white initial on avatars reaches 5.2:1 on every color (one OKLCH lightness instead of HSL tones down to 1.5:1), and the light theme's chart fills 3, 5, 6 and 7 reach 3:1 on cards and the page. Their label text is a step darker so it stays readable on its tint. Section 3.10 records the rules, and the theme contrast test covers the chart fills and the label text on tints.
- **2026-12-09:** Relative times: the channels' last test reads «9 ч назад» instead of «-9 ч» in Russian. It uses the shared `formatTimestampRelative` in its new `short` style, and the two copies of a relative time formatter in the channels and models features are gone.
- **2026-12-09:** Log ranges: the usage logs open on the 24 hours up to an hour ahead instead of today since midnight, so the list is not empty in the morning. Task and drawing logs open on the last 7 days. The request range stays within one day, so the shortest log time range limit never refuses it.
- **2026-12-09:** Amounts in server messages: a log or error that names an amount of money (top-ups, redemption codes, bonuses, check-in, subscription charges, tool calls, the key limit) also carries its raw quota, and the console shows it in the display currency through `serverMessageParams` in `@/lib/server-error-message` instead of the server's fixed «＄50.000000». Rows written before keep their text. A Creem top-up names the amount added as money instead of a raw quota number, and the payment amount of an Epay or administrator top-up has two decimals.
- **2026-12-09:** Channel cards: the header names the state in a badge (Enabled, Disabled, Auto Disabled), enable and disable move from a green or red icon into the "…" menu, a long name takes a second line, and the used and remaining amounts carry the currency symbol. When the badge and actions do not fit beside the provider, they move under it. The table view keeps its one-click switch.
- **2026-12-09:** Usage logs: the cost follows the model and the tokens (Time, Model, Tokens, Cost, Timing, Stream, then the channel and user for an admin, the key and the details), so it shows without scrolling the table down to 1024 px instead of only at 1920 px for an admin. The log tables start at 50 rows a page instead of 100, which halves the time a refresh takes; a page size the reader picked before still wins.
- **2026-12-09:** Model catalogue cards: the card shows the whole model name, no description line when a model has none, and latency or throughput only when one was measured; the pricing follows the header, so a card shorter than its row keeps the spare height above the footer. The cards lay out by the width beside the filters (at least 17rem each, at most three columns), so Russian at 1280 px gets two columns instead of three cut ones. Dynamic Pricing names only a price that changes from one request to another (context-length tiers, time of day, request rules) or an expression the console cannot read; a price that stays the same is Token-based or Per Request, as the filter names it. The card captions only a dynamic price or a task's billing, since its price lines already name a fixed price, and the details sheet shows the tier table only for a dynamic price.
- **2026-12-10:** Rerank models: the API tab shows a rerank request (`query`, `documents`, `top_n` on the rerank endpoint) in every sample language instead of the embeddings sample, and lists the rerank parameters instead of the embedding ones. The OpenAI SDKs have no rerank call, so the Python sample uses `requests` and the TypeScript and JavaScript samples use `fetch`.
- **2026-12-10:** API tab of the model details: the rate limit table (RPM, TPM, RPD per group) is gone. Its numbers came from a random generator seeded with the model name, and the server exposes no per-model limits to clients.
- **2026-12-10:** Sidebar width: from 768 px to 1279 px the sidebar starts as the icon rail (44 px) instead of 248 px, so a 1024 px screen gives the page 980 px instead of 776 px. It expands from 1280 px and follows the screen width until the user toggles it with the trigger or ⌘B / Ctrl+B; section 3.10 records the rule.
- **2026-12-10:** Chat answers: the line under an answer names the model, the input and output tokens, and the amount charged, before the response time. The tokens come from the usage chunk the relay sends; the amount comes from the usage log of the request, found by the `X-Oneapi-Request-Id` header through `/api/log/self?request_id=`, so it matches Usage Logs and shows nothing when the server keeps no usage log. The stored history keeps these fields.
- **2026-12-10:** Chat conversations: the chat keeps its conversations on the server (`/api/playground/conversations`), each user seeing only their own, and lists them beside the chat from 1024 px (a sheet from the input bar below that) with New chat, search, days and delete. A conversation is saved once its answer is complete, 500 ms after the last change, with the revision it was loaded at; a save from an older revision (another tab) or one past a server limit shows an alert above the input instead of overwriting. The history an earlier version kept in this browser moves to the server once, and stays in the browser if that save fails. Clear chat history is gone: delete a conversation instead.
- **2026-12-10:** Console setup: the super admin checklist gains a metadata line that reads «Missing metadata: N» and links to Model metadata while the catalog lists models without metadata. It counts as the catalog resolves metadata, by exact name or name rule, through `/api/models/missing?match_rules=true`; the Missing Models dialog uses the same count.
- **2026-12-10:** Visible focus on triggers and hand-built controls: tooltip and collapsible triggers draw `focus-ring` (relative times, group badges, billing icons, the catalog filter headers), hand-built buttons in the logs and elsewhere get it too, and the chat model selector, the check-in card and the key popover's read-only field no longer remove it. The `project/focus-style` lint rule keeps hand-built focusable elements on the shared utilities, and section 3.10 records it. A relative time also gives screen readers the date its tooltip shows.
- **2026-12-10:** Chart bundle: charts import `VChart` from `@/lib/vchart`, which registers only the chart types, axes, legend, tooltip, crosshair, labels and interactions the console draws, instead of the package entry that registers all of VChart's chart types. The chart chunk goes from 2,082.7 kB to 1,469.3 kB (566.9 kB to 416.5 kB gzipped, Rsbuild's report). A new chart type or component is registered there first: a missing chart type throws "init chart fail", and a missing axis, legend, label, interaction or plugin is left out without an error. Unit tests mock `@/lib/vchart`, so open every chart page after changing that list. `no-restricted-imports` rejects imports of `@visactor/vchart` and its deep paths (type imports and `esm/theme/**` excepted) and of `@visactor/react-vchart` elsewhere. The unused `VCHART_OPTION` is gone: react-vchart reads `options`, not `option`, and its value was VChart's default mode.
- **2026-12-10:** One window per period: the dashboard analytics count 24 hours, 7, 14 and 30 days as the overview does (`getPeriodStart` / `getPeriodRange` in `src/lib/time.ts`, which `overviewWindow` now uses too). Measured back from now, "7 days" reached into an eighth day, drew a short first bar and did not total what the overview showed for the same 7 days. `getRollingDateRange` is gone.
- **2026-12-10:** Money words on admin screens: users, subscription plans, redemption codes, the balance, check-in and Creem settings, the admin log details and the audit of balance changes say balance, amount, spend, plan allowance and referral rewards instead of quota. Fields entered in raw units (starting balance and referral rewards, check-in rewards, the Creem product credit and its column) say "quota units"; the balance settings still show the money amount under each field. Server error keys keep their text and change their values. A redemption code of 0 is now refused in the form, as the server already refused it. `admin-money-words.test.ts` also fails on quota text that is no translation key, such as a validation message. The Russian check-in settings say «отметка» as the client screens do.
- **2026-12-10:** Chat answers survive a closed tab: the question is saved as soon as its answer starts, the answer as far as it came at most every 3 seconds (`ARRIVING_ANSWER_SAVE_INTERVAL_MS`, also at the end of a window when the stream then stalls), and the whole answer as soon as it ends. Each such save is settled the way a reload shows it by `settleArrivingMessages` (kept text, or the interrupted error when nothing arrived), with no response time since the answer has not ended. Closing the tab loses at most those last seconds; a new chat gets its place in the list and reopens after a reload. While the server has no room for the conversation, these saves stop until the answer ends. The saver now still sends a change made while an earlier save was failing.
- **2026-12-10:** Button labels sit in the middle: `Button` wraps each run of its text children in a `data-slot=button-label` span trimmed to the capitals and the alphabetic baseline (`text-box`), with margins that give back one line height. The flex row then centres the capitals, not the font's line box, whose ascent and descent the browser rounds to whole pixels; at 110% zoom the label of a 28 px button stood 0.8–1.5 px high. Browsers without `text-box` keep the line box, and links styled with `buttonVariants` are unchanged.
- **2026-12-10:** Tables sized by content: a `DataTableView` whose columns the user does not resize lets the browser size each column by its content. Declared `size` values are widths, and their sum the table's floor, only with `enableColumnResizing` (channels); a table that needs fixed shares passes its own `colgroup` (the channel selector dialog, the model price editor). Sizes had been proportions plus a floor that counted 150 px for every column without a size, so admin tables were 84 to 768 px wider than the pane at 1280 to 1920 px while other columns kept gaps; now every measured table fits at 1920 px in both languages (the API keys only in English: Russian is still 152 px short), most English ones from 1600 px, and narrower screens scroll by less. Plain header labels wrap instead of widening their column (sortable headers keep one line). The keys table keeps statuses, groups and limits whole (`min-w-max` on its badges, scoped to that table because a global rule would push capped badges out of their cells), and the key limit and stacked times take `max-content` tracks in a table cell. The scrollbar has its own token `--scrollbar-thumb` (45 % black on light, 35 % white on dark, 3.4:1 and 3.2:1 on the card) instead of `--border`, which left it nearly invisible. Russian «Последний запрос» replaces «Последнее использование» for the three "Last used" keys.
- **2026-12-11:** Console fixes: the overview's recent requests and its checklist stretch to one height, as the panels above them do. The chat, the key model limit and the client setup dialog list only models the relay can price (`/api/user/models` applies the check of `ModelPriceHelper`), so a model without a price cannot be picked. The usage log type filter drops Manage and Login, which the gateway now writes to the audit logs; older rows keep their labels. In the wallet, Redeem is disabled while the code field is blank, the billing history keeps its records on screen while another page or page size loads, and its page size select sizes to its label.
- **2026-12-11:** No loading flash on a switch: the billing history, admin models and vendors, system task history, rankings, check-in calendar, overview period, and the analytics models, users and flow keep the previous answer on screen while the next one loads, instead of flashing the skeleton; section 3.6 records the rule.
- **2026-12-11:** Console fixes, round 3: the chat parameters popover lays its six controls out in two columns (40rem) so it fits without scrolling; the phone sheet keeps one column. When the chosen group has no model, the whole composer is disabled (text, attachments and dropped files, web search, parameters, Send); the model selector stays open only when another group has models to switch to. Table scroll areas (`Table`'s container, the split-header scroller, static tables, chat and Markdown tables) use the `visible-scrollbar` utility: WebKit-styled scrollbars, which macOS shows at all times instead of hiding them until a scroll, with `scrollbar-width`/`scrollbar-color` reset so Chromium honours the pseudo-elements. Searchable select fields (`Combobox`, with or without custom values) hide the text caret while their list is closed, so a chosen value reads as static text. The access token expiry choices sit in three columns and may wrap, so «Пользовательский» and «Никогда не истекает» no longer overflow.
- **2026-12-11:** Export and offline errors: the usage logs Export button is disabled while the list matches no logs, and a chosen range without logs downloads nothing (an info toast says so). A request that gets no answer (axios `ERR_NETWORK`, `ECONNABORTED` "Request aborted", `ETIMEDOUT`, or a failed `fetch`) is reported as the translated "Cannot reach the server…" instead of the library's English text (`isServerUnreachable` in `server-error-message.ts`). `handleServerError` gives each toast an id built from its text, so the same failure from many queries at once (the server going down) shows one toast instead of a stack.
