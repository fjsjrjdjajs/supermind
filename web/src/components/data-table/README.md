# Data Table Components

This package keeps a stable public API through `index.ts`; feature code should
continue importing from `@/components/data-table`.

- `core/`: TanStack table rendering primitives, headers, rows, pagination,
  loading, empty states, and pinned-column behavior.
- `layout/`: responsive page-level composition that combines toolbar, desktop
  table, mobile list, bulk actions, and pagination placement.
- `toolbar/`: filter/search/view-option controls and selection action toolbar.
- `static/`: lightweight table rendering for local/static arrays that do not
  need TanStack state.
- `hooks/`: table state and filter hooks.

Keep feature-specific columns, actions, and dialogs inside their feature
folders. Shared table code belongs here only when it is reusable across more
than one feature.

`DataTablePage` keeps a single table header. In a narrow pane, set
`meta.detailsBelow` (CSS pixels) on secondary, unsortable columns to move their
values into expandable rows. Give the column a string header or a `meta.label`.
The column picker marks these fields and still controls whether they appear.
Changing the pane width never changes the saved visibility settings.
User-resizable tables keep their widths and scroll inside the table frame.
Phones keep the feature's mobile layout.
