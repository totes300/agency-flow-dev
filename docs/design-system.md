# Design system

How the app looks and what to build it from. Linear-style: grey sheet, white
floating panels, few lines, one strong thing per row. Tokens live in
`app/globals.css`, primitives in `components/ui`, app-wide pieces in
`components`. ESLint enforces the token rules (see the end).

**When something is missing, extend the shared piece (a token, a variant), never
the call site.** `className` on a shared component is for layout: width, margin,
grid placement. If you reach for it to change a colour, height or font size, the
variant you need is missing or has another name.

## Surfaces

Areas are separated by one step of grey, not by divider lines.

| Token | Use |
|---|---|
| `bg-sidebar` | The canvas the app sits on |
| `bg-background` | The page sheet |
| `bg-card` | White: cards, fields, menus |
| `bg-muted` | A fill on a surface: group bars, hover |
| `bg-muted-hover` | A task row under the pointer: lighter than the group bar above it |
| `bg-muted-subtle` | The quieter fill: footers, read-only blocks |
| `bg-accent` | Selected or pressed, and hover on something already `bg-muted` |

- `surface-float`: a white panel floating on the sheet (docked task panel, daily notes, hover toolbars, the open row).
- `surface-peek`: the white card of `PeekCard`, softer than a menu.
- `surface-raised` + `bg-background`: a white area whose children paint with `bg-background` (sticky bars, avatar rings).
- `ruled-page` (`tiptap-editor.css`): ruled paper around a document editor, every word on a line. Only for daily notes.
- Lines: `border` (default colour), `border-border-subtle` inside a surface. No lines between rows; the task list is the exception (`block-line`, see Lists).

## Colour

| Meaning | Token |
|---|---|
| Text | `text-foreground`, `text-muted-foreground` for secondary |
| Placeholder, idle icon | `text-subtle-foreground` (3:1, so never for information) |
| Action, focus | `primary`, `ring`; `primary-strong` for text on a primary tint and for a darker hover |
| State | `success`, `warning`, `destructive`, `info` |
| Planned for today | `today` |
| Words looked for, the hit one stands at | `found`, `found-current` |

- **Soft fill with readable text:** `tint tint-success`, for any colour token.
- **Colours a person picked** (status, label, category, client) are stored as a
  name (`gray`, `blue`, …) and rendered through `lib/hues.ts`: `hueColor(name)`,
  `tintStyle(name)`. Never use a `--hue-*` for meaning.
- Coloured text pairs are at least 4.5:1. Keep it so when you change a token.
- The app is light only. Surfaces, text and state colours have a
  `.dark` value too, so change both; overlays and the `--hue-*` set are shared. The
  photo viewer uses them today (`className="dark"`).

## Type

| Class | Size | Use |
|---|---|---|
| `text-3xl` | 30 | The one amount a billing or invoice page is about |
| `text-2xl` | 24 | Key figures, titles of a full-screen form or report, the day on My Tasks |
| `text-xl` | 20 | Page and task titles |
| `text-lg` | 18 | Titles of a dialog, a document or a review, the new task title |
| `text-base` | 16 | Detail page name |
| `text-line` | 15 | A line you write yourself: the Today list, daily notes |
| `text-sm` | 14 | Body, forms, section and card titles (`font-semibold`) |
| `text-ui` | 13 | Lists, toolbars, small buttons |
| `text-xs` | 12 | Meta, table heads, field help |
| `text-2xs` | 11 | Timestamps, dense meta |
| `text-3xs` | 10 | Counts inside a badge or avatar |
| `text-4xs` | 7 | Only the initials in the smallest avatar |

Numbers, times and amounts: `tabular-nums`. `font-mono` is for codes, keys and
URLs. Sentence case everywhere ("New client",
"Billing type"), except names of pages (My Tasks) and products.

## Size, radius, motion

- **Controls have two main heights:** 28 (`sm`) in toolbars and rows, 40 (`lg`
  Button, default Input and Select) in forms. `default` Button (32) is for page
  and dialog actions, `xs` (24) for inside a row.
- **Radius:** `rounded-xs` 4 tags, `sm` 6 menu rows, `md` 8 small controls (28 and below), `lg` 10 buttons, fields, rows and bars, `xl` 14 cards and dialogs.
- **Narrow screens:** a tab strip goes in a `TabsScroller`; a wide table keeps a `min-w-*` and scrolls by itself. The page never scrolls sideways.
- **Spacing:** `gap-*` on the parent, never `space-*`.
- **Focus:** Button, Input and co. have it. On your own control: `focus-ring`.
- **Row actions on hover:** `reveal group-hover/row:opacity-100`. Keyboard focus, an open menu and touch screens show them too.
  In a row that is also stepped to with keys (the task list) use `ROW_REVEAL`, built on `row-active:`; `row-rest:sr-only` when it must give up its room too.
  `pointed:` is a hover that rests while the keyboard is in use, so there is never one bright row for each.
- **Toggles:** set `aria-pressed`; `outline` and `quiet` Buttons fill themselves.
- **Motion:** name the property (`transition-colors`), up to 200 ms. No motion on keyboard actions.

### Motion

Motion answers a press or shows where something went. Only `transform` and
`opacity` move (and the line of `strike`, which has to follow the text).

| Need | Use |
|---|---|
| A curve | `ease-snap` answers a press, `ease-glide` takes something to its new place |
| A list whose rows change places | `useGlide` (`lib/hooks/use-glide.ts`): mark the rows with `data-glide`, call the returned `arm` right before the change. A row travels for 280 ms, the one thing above 200. Give it the scroller too and a row never flies in from out of sight. `data-glide-in` for a part inside a glided one |
| A row that arrived somewhere else | `light-up` with `data-lit`: a veil that fades in 1.1 s. It is a mark, not a movement, so it also follows a key |
| A motion started from code | `play` (`lib/motion.ts`), never `element.animate` |
| A number that changes in place | `RollingDigits`: only the digits that changed roll |
| A line through a finished title | `strike` on inline text, drawn while `data-struck` is set; runs through every line |
| Something is running | `Dot breathing` |

A page with such motion calls `useLastInput` and puts `pointer-motion` on its
root: transitions inside then stop while the last input was a key, and with
reduced motion only fades and colours are left. `play` and `useGlide` follow the
same rule. A shared overlay that must open at once from a key takes `key-input:`
(`HoverCard` and `PeekCard` do).

## Which component

| Need | Use |
|---|---|
| Action | `Button`: one `default` per area, then `outline`, `ghost`, `quiet` (muted icon), `dashed` (optional value not set yet), `row` (a value in a list row that can be changed), `link`; `shape="pill"` for the round toolbar buttons |
| A picker that looks like a field | `Button variant="field" size="lg"` |
| Text field | `Input` / `Textarea`; `inputSize="sm"` in toolbars; `variant="cell"` for an editable value in a row or table, `variant="ghost"` for a title or note typed straight onto the page |
| Form row | `Field` + `FieldLabel` + `FieldDescription` / `FieldError` |
| Dialog with a form | `FormModal`: title on the left, the body scrolls, Cancel and the primary action stay at the bottom right. `Dialog` for a short one, `ConfirmDialog` for a question |
| Dialog with a form about one thing (client, project) | `FormModal surface="sheet"` with one `FormModalView` at a time: title, close, Cancel and the one primary action. `onBack` makes it a second view: Escape goes back |
| What stands on that sheet | `FormSection` (title, one line of help) around a `FormPanel` of `FormPanelRow`s: the label on the left, `Input variant="cell"`, a `FormPanelButton` or a `Switch` on the right. The name on top is `Input variant="ghost" inputSize="title"`, notes are `Textarea variant="panel"` |
| An amount in a row | `AmountInput`: thousands at rest, plain digits while edited |
| Currency | `CurrencyPicker`, `LockedCurrency` once it can't change; `CurrencyRows` adds how many rates are missing |
| Rates of a currency | `RatesView` in a sheet, `openRatesDialog(currency)` from anywhere else; `toastCreated` leads there when some are missing |
| Part of the Settings page | `SettingsSection`: title, one line, its action on the right. `Card` with `CardDescription` / `CardAction` in project settings |
| Pick one of 2–4 | `Segmented` |
| Date | `DatePicker` in forms, `DatePanel` in a popover with presets, `DueDatePanel` for tasks |
| Menu | `DropdownMenu`; `Command` when searchable; `Option` for a popover list that can be neither (`active` marks where the arrow keys are when a text field steers the list) |
| State or category label | `Tag`: `tone` for meaning, `hue` for a picked colour. In list rows plain muted text comes first |
| Coloured dot | `Dot`; `breathing` while something runs |
| A colour from a row of them | `RadioGroup` of `RadioGroupHue`; `ColorSwatchPicker` where there is no room |
| Tick to select or agree | `Checkbox` |
| Tick to finish a line of a list | `Checkbox variant="done"`: green, the tick is drawn |
| A closer look at one thing | `HoverCard`; the same must be reachable by a click |
| A closer look at the values of a list's rows | `usePeek` and one `PeekCard` for the whole list: a cell only marks its trigger with `data-peek`, so rows keep no state and never render for it. `TaskPeek` is the task list's |
| Time on a task | `TimeToggle` in a journal line, on hover (`size="row"`) and an open task's head (`"header"`): the time is the button. `InlineTimeCell` in other lists: a timer button, and the total logs by hand (`variant="row"` in the task list: nothing at rest until there is time on it). `HeaderTimer` is the running timer itself and the only place that shows seconds |
| Log time | `TimeLogForm`: one line, the time first, then the note |
| Number on a nav item or tab | `CountBadge` |
| Person | `UserAvatar` (`2xs` 16 in a hover card, `xs` 20, `sm` 24, default 32), `AvatarGroup`. Without an uploaded picture: white initials on one neutral grey for everybody, never a colour and never an empty silhouette |
| Callout | `Alert` |
| Nothing here | `EmptyState`, always with a drawing (`art`); `size="sm"` in a side panel, a card and for a search that found nothing. `h-full` where it has the page or panel to itself, so it stands in the middle. Drawings: thin pencil, one or two surfaces in quiet grey, things from a desk in true proportions, no colour, nothing cute. A new one goes into `scripts/empty-art/drawings.js` |
| Loading | `Skeleton` for layout, `Spinner` for an action |
| Page title | `PageHeader`; full-bleed lists have an `sr-only` h1 instead, the breadcrumb names them |

**Lists.** `Table variant="list"` or the task table (the default, ruled `Table`
is for documents and calculations); `GroupHeaderRow` /
`GroupHeaderTableRow` for groups (the grey bar stays). Toolbar: views on the
left (`Tabs` pill), then `SearchBox`, filter, display and create on the right.
Every list filters with `components/filters/filter-menu.tsx`: one quiet button,
only active filters show as chips, values carry counts. A new list describes its
properties for `FacetFilterButton` / `FacetFilterChips` (`lib/facet-filter.ts`).

**The task list.** At rest a row shows only what differs from its neighbours;
the rest comes when the row is pointed at or stepped to, and is always there on
a touch screen.

- Always: the title, other people's avatars, a dashed ring for nobody, unread
  comments, time on it, a running timer, a star that is on.
- When pointed at: your own avatar, the play button and `00:00`, comments
  already read, the empty star, the checkbox, what an empty cell offers.
- A pointed row is `bg-muted-hover`. The value under the pointer turns to ink on
  `bg-accent`: `Button variant="row"`, as wide as the value and never as the
  cell. No frame, no raised chip, no extra icon. An empty cell is one icon
  (`EmptyValue`); beside people a small plus appears instead of a fill.
- Grouped by status the ring is grey, since the bar names the status. In any
  other grouping, and on a sub-task that stands elsewhere than its parent, the
  icon keeps its colour. A press on it always opens the menu, never ticks.
- News is blue and has no pill: a dot after the title, and the count of unread
  comments. Red is for an overdue date's icon.
- Sub-tasks are folded behind their count (`0/8`), which carries their news.
- Four values have a hover card (`components/task-view/peek/`): the count of
  folded sub-tasks, the comments, the time and the client, which shows its
  project. A card only shows: no buttons, nothing is changed in it. What it says
  is a press away too: the count unfolds, a row opens its comments and project,
  the time opens the log with its entries. It opens only with content in it,
  never as a spinner. The time card never says who logged what, and members get
  their own time and no project hours. A trigger with a card has no tooltip.
- Client and category share a cell. When both do not fit, a long client name is
  cut first: its card has it in full, but not the category.
- A press on a client filters to it. Project and category are changed in the
  task panel and the selection bar.
- A thin line (`block-line`) separates tasks, not a task from its sub-tasks.
- Columns have a maximum and stay on the left, so a row is short on any screen.
- A change you can see needs no toast: `Z` takes it back all the same.
- What leaves your sight says so: a task added by title that lands further down
  has a toast that opens it, an archived one has a toast with Undo.

**Icons.** `components/icons/nav-icons` for navigation and toolbars, lucide
elsewhere. Components size their icons, so don't add `size-*` inside a `Button`,
menu item or `Tag`. An icon-only button needs an `aria-label`.

**The running timer.** A breathing blue dot, never red: red means something is
wrong. Seconds tick in one place, the header timer; a task shows its total by
the minute. A stopped timer is already saved, so what follows is optional and
closes by itself.

**Dates, money, time.** Through `lib/format.ts`, never `toLocaleString` at the
call site: `Jun 5, 2026`, `Sunday, October 18`, `4:05 pm`,
`2h 30m` (`formatHoursShort`, zero is `0h`) for amounts of time, `02:30`
(`formatMinutes`) in time columns and timers, `1:35` (`formatMinutesPlain`) where
the time stands alone in a line, as in `TimeToggle`. The Workday grid and its cards use
the 24-hour clock.

## Enforced by ESLint

`eslint.config.mjs` fails on palette or literal colours, opacity on neutral
tokens, arbitrary type / spacing / radius / opacity values, `space-*`,
`transition-all`, heights and font sizes in the `className` of a field, and,
outside `components/ui`, on literal shadows, `dark:` and hand-made loading
animations.

## Known exceptions

- Highlight colours (`highlight-popover.tsx`) are saved inside documents, so they stay literal.
- Brand marks (`brand-icons`) keep their own colours.
- Planner and Workday compute positions and heights from time, so those are inline styles.
- A `<button>` stays raw when the whole row or card is the target. It takes `focus-ring`.
- Rich text styles (`tiptap-editor.css`) target generated markup, with the same tokens.
