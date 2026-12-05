---
name: angular-structure
description: Where frontend code goes in app/portals — file and folder layout, when to split a component, page vs presentational components, data-access and models files, size limits, and a safe refactor checklist. Use before creating or changing any page, component or service under app/portals/, and for "split this page", "this file is too big", "refactor the frontend".
---

# Angular structure for the ERP portals

This skill decides **where code goes**. *How* to write Angular comes from the Angular CLI
MCP server (`get_best_practices`, `search_documentation`) — call it when unsure of an API.
Project rules (gateway, auth, PrimeNG first) are in `.claude/agents/frontend-agent.md`.

## The problem this fixes

Pages hold everything in one `.ts`: inline template, table, dialogs, form state, API
calls, helpers. `hr/leave.ts` is 400+ lines. Such a file cannot be reviewed, reused or
changed safely.

## Folder layout

Keep the existing `pages/<module>/` tree. One folder per page, one folder per component:

```
projects/main/src/pages/hr/
├─ hr-api.ts                    data access: HTTP calls only, one per module
├─ hr.models.ts                 interfaces, types, option lists (CONTRACT_TYPES…)
├─ hr.routes.ts                 the module's routes (lazy loadComponent)
└─ leave/
   ├─ leave.ts                  PAGE: loads data, owns state, handles actions
   ├─ leave.html
   ├─ leave-request-table/
   │  ├─ leave-request-table.ts      PRESENTATIONAL: input() in, output() out
   │  └─ leave-request-table.html
   ├─ leave-request-dialog/
   │  ├─ leave-request-dialog.ts
   │  └─ leave-request-dialog.html
   └─ leave-balances/
      └─ leave-balances.ts           small → inline template is fine

shared/ui/                      used by 2+ modules: crud-toolbar, table-search, …
```

`main.ts` keeps only the layout and one entry per module:
`{ path: 'hr', loadChildren: () => import('./pages/hr/hr.routes').then((m) => m.HR_ROUTES) }`.
`bootstrapPortal` adds the auth guard to top-level routes, so children inherit it.

## The rules

| Rule | Limit |
|---|---|
| Template in its own `.html` | when it passes **~20 lines**; below that, inline is fine |
| File size | **~150 lines**. Past that, split — don't just move code to another big file |
| One job per component | a page *or* a table *or* a dialog *or* a panel — not several |
| Types | live in `<module>.models.ts`, not in the API file or the page |
| Shared UI | a piece copied into a **second** page moves to `shared/ui/` (not before) |
| Styles | none per component unless needed; Tailwind utilities + preset tokens |

### Page vs presentational component

- **Page** (`leave.ts`): the only component that injects the `*-api.ts` service, holds
  signals for data/loading/error, calls the API, shows toasts, opens dialogs.
- **Presentational** (`leave-request-table.ts`): no API, no `inject()` of services.
  Gets data through `input()`, reports user actions through `output()`
  (`approve`, `edit`, `delete`). This is what makes it reusable and easy to check.
- A **dialog** with its own form is a presentational component: `input()` the item being
  edited and `visible`, `output()` `save`/`cancel`. The page does the API call.

### Component checklist

- `changeDetection: ChangeDetectionStrategy.OnPush`, no `standalone: true` (default)
- `input()` / `output()` / `model()`, not `@Input` / `@Output`
- `computed()` for derived values; never a method call that recomputes in the template
- `@if` / `@for` (with `track`), never `*ngIf` / `*ngFor`; no arrow functions in templates
- `inject()`, not constructor injection; `host: {}` not `@HostBinding`
- `class` / `style` bindings, not `ngClass` / `ngStyle`
- Forms: keep the page's existing style (template-driven `ngModel`) for simple dialogs;
  use Reactive forms for new forms with cross-field validation or more than ~6 fields
- Templates use relative paths: `templateUrl: './leave.html'`

### Naming

Files and folders in kebab-case, no `.component` suffix (matches the existing code):
`leave-request-dialog/leave-request-dialog.ts`, class `LeaveRequestDialog`, selector
`app-leave-request-dialog`.

## Refactor checklist — splitting a page must not change what it does

1. Read the whole page. List every API call, permission check (`api.can(...)`), dialog,
   toast and empty/error state. That list is the contract.
2. Move types to `<module>.models.ts`; re-export from the API file only if other code
   imports them from there (grep first).
3. Extract the template to `.html`, unchanged. Build.
4. Extract one child at a time (table, then each dialog, then panels). Build after each.
5. Keep `ariaLabel`s, `aria-label`s, empty messages and error display exactly as they were.
6. `npx ng build main` passes. When the gateway runs, open the page and walk the contract
   list from step 1. Say plainly if only the build was checked.
7. Do not mix the refactor with new features or restyling in the same change.

## Don't

- Create `core/`, `features/`, `store/` or barrel `index.ts` layers nobody asked for.
- Add NgRx or another state library — signals in the page are enough here.
- Split a 60-line component into four files to satisfy a rule. The limits are for files
  that are hard to read, not targets.
