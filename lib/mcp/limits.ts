/**
 * MCP limits and enums shared by the Next.js route (lib/mcp/registry.ts)
 * and Convex (convex/mcp/*, convex/lib/mcp*.ts) — one source, no drift.
 * Pure and dependency-free (Convex imports it relatively).
 */

/** Maximum refs per `fetch` call (docs/prd-mcp.md §6). */
export const MAX_REFS = 25;

/** Search rows per type (docs/prd-mcp.md §7: default 25, max 100). */
export const SEARCH_LIMIT_DEFAULT = 25;
export const SEARCH_LIMIT_MAX = 100;
/** Open parents per task search page whose next step is shown. */
export const NEXT_STEP_SHOWN_CAP = 25;

/** Rows `fetch("today")` lists of the open and of the done tasks, and refs `save_today` orders at once. */
export const TODAY_ROWS_MAX = 100;

/** `fetch` include[] sections (docs/prd-mcp.md §6). */
export const FETCH_INCLUDES = ["subtasks", "comments", "activity", "time", "plan", "files", "attachment_text", "context", "transcript", "sitemap"] as const;
export type FetchInclude = (typeof FETCH_INCLUDES)[number];

/**
 * Activity types the changes feed reports and filters on (`fetch("changes")`
 * `types[]`, docs/prd-mcp.md D22): every activity type the app writes
 * (convex/tasks/model.ts activityLogValidator) except the legacy
 * `description_changed`, and every type of `planLog`. A test keeps the lists equal.
 */
export const CHANGE_TYPES = [
  "task_created",
  "subtask_created",
  "subtask_completed",
  "subtask_deleted",
  "subtask_moved",
  "parent_changed",
  "status_changed",
  "assignee_added",
  "assignee_removed",
  "label_added",
  "label_removed",
  "title_changed",
  "category_changed",
  "priority_changed",
  "due_date_changed",
  "start_date_changed",
  "estimate_changed",
  "project_changed",
  "billable_changed",
  "identifier_changed",
  "task_archived",
  "task_restored",
  "task_deleted",
  "comment_added",
  "comment_resolved",
  "comment_reopened",
  "email_added",
  "time_entry_logged",
  "time_entry_edited",
  "time_entry_deleted",
  "plan_added",
  "plan_changed",
  "plan_removed",
  "today_added",
  "today_removed",
  "time_off_added",
  "time_off_changed",
  "time_off_removed",
] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];

/** Changes per `fetch("changes")` call (default / max). */
export const CHANGES_LIMIT_DEFAULT = 50;
export const CHANGES_LIMIT_MAX = 100;
/** Comment text shown per `comment_added` change (D29); longer text ends with "…" and the comment ref. */
export const CHANGE_COMMENT_TEXT_MAX = 500;

/** `fetch("plan")` (docs/prd-planner-v3.md §6): the longest range, which tasks it lists and in what order. */
export const PLAN_RANGE_DAYS_MAX = 62;
export const PLAN_TASKS = ["to_plan", "open"] as const;
export type PlanTasks = (typeof PLAN_TASKS)[number];
export const PLAN_ORDERS = ["newest", "oldest", "client"] as const;
export type PlanOrder = (typeof PLAN_ORDERS)[number];
/** Bars and tasks one plan lists at most; the hours always cover every bar. */
export const PLAN_BARS_MAX = 200;
export const PLAN_TASK_ROWS_MAX = 100;
/** Hours in a write result: at most this many people, and days each. */
export const PLAN_HOURS_PEOPLE_MAX = 20;
export const PLAN_HOURS_DAYS_MAX = 20;

/** Inbox items per `fetch("inbox")` page (default / max). */
export const INBOX_LIMIT_DEFAULT = 25;
export const INBOX_LIMIT_MAX = 100;

/** Items (or refs) per batch write call: each item runs a full write path (docs/prd-mcp.md §6). */
export const MCP_BATCH_MAX = 25;
/** `idempotencyKey` length (D23). */
export const IDEMPOTENCY_KEY_MAX_LENGTH = 200;

/** Task priorities as written in `save_tasks` (convex/tasks/model.ts PRIORITY). */
export const PRIORITY_NAMES = ["none", "urgent", "high", "medium", "low"] as const;
export type PriorityName = (typeof PRIORITY_NAMES)[number];

/**
 * Files (docs/prd-mcp.md §10, D18). Size and count limits are the app's own
 * (lib/attachment.ts, convex/attachments.ts, convex/commentAttachments.ts).
 * `attach_file` inline text is capped at 200 KiB of UTF-8, matching Notion.
 */
export const INLINE_TEXT_MAX_BYTES = 200 * 1024;
/** A Convex upload URL works for 1 hour after create_upload. */
export const UPLOAD_URL_TTL_MS = 60 * 60 * 1000;
/** An upload must be attached within 24 hours of its create_upload. */
export const UPLOAD_ATTACH_WINDOW_MS = 24 * 60 * 60 * 1000;
/** Upload rows are kept 25 hours (past the attach window), then cleaned up with any unattached blob. */
export const UPLOAD_ROW_TTL_MS = 25 * 60 * 60 * 1000;

/**
 * `invite_members` (docs/prd-mcp.md D-INVITE): the two Clerk organization
 * roles the app knows (`orgMembers.role`), and the longest email accepted.
 */
export const INVITE_ROLES = ["admin", "member"] as const;
export type InviteRole = (typeof INVITE_ROLES)[number];
export const INVITE_EMAIL_MAX_LENGTH = 254;

/** Markdown accepted per description or comment body (route schema and Convex). */
export const MARKDOWN_MAX_LENGTH = 50_000;

/** A whole sitemap (`save_sitemap`): one with many pages and sections is longer than a description. */
export const SITEMAP_MARKDOWN_MAX = 200_000;

/** A call's transcript (`save_docs`), in characters. */
export const TRANSCRIPT_MAX_LENGTH = 400_000;
/** The id an email has in its own mailbox. */
export const MAIL_ID_MAX = 500;
/** One email, with the history it repeats. A Convex document holds it also when every letter takes three bytes. */
export const MAIL_TEXT_MAX = 200_000;
/**
 * Emails in one call, and the bytes of all their texts. Each text is written
 * twice, and the smallest Convex plan writes 4 MiB a second; the MCP server
 * takes calls of 4 MiB, in which a line break or a quotation mark is two bytes.
 */
export const MAILS_PER_CALL = 50;
export const MAILS_BYTES_MAX = 2_000_000;
/** Emails one thread keeps. Gmail itself starts a new thread after 100. */
export const THREAD_MAILS_MAX = 1000;
/** `fetch` file.offset: a thread of emails, or a transcript, may be far longer than the text of a file. */
export const TEXT_OFFSET_MAX = 50_000_000;
/** One page of a page's own text or of a transcript (`fetch` offset). */
export const DOC_TEXT_PAGE = 30_000;
/** A call summary or email shown in full up to this many characters. */
export const DOC_SUMMARY_SHOWN = 20_000;
/** `fetch` include "context": 8,000 tokens at 4 characters each. */
export const CONTEXT_MAX_CHARS = 32_000;

/**
 * Minutes per `save_time_entries` entry: whole minutes, at most one day (an
 * entry is filed under one date). The app ceils to whole minutes too.
 */
export const TIME_ENTRY_MINUTES_MAX = 24 * 60;
/** Characters per time-entry note (plain text). */
export const TIME_ENTRY_NOTE_MAX = 2_000;

/**
 * `report` kinds (docs/prd-mcp.md §8): each runs one deterministic Convex
 * core and returns rows the route renders as a markdown table (D1).
 */
export const REPORT_KINDS = [
  "timesheet",
  "time_by_member",
  "client_monthly",
  "missing_time",
  "project_overview",
  "project_monthly",
  "retainer_statement",
  "retainer_health",
  "close_queue",
  "invoice_metrics",
  "org_finance",
] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/**
 * `billing_preview` actions (docs/prd-mcp.md D5, §9): the app's own period
 * and invoice actions, one each (docs/prd-project-billing-redesign.md
 * §5.2–§5.4). convex/lib/mcpBillingResults.ts maps each to its write path.
 */
export const BILLING_ACTIONS = [
  "close_period",
  "reopen_period",
  "create_fixed_invoice",
  "mark_invoiced",
  "mark_paid",
  "mark_unpaid",
  "revert_to_draft",
  "void_invoice",
  "delete_draft",
] as const;
export type BillingAction = (typeof BILLING_ACTIONS)[number];

/** Actions on a project period (`project` + `period`). */
export const PERIOD_ACTIONS = ["close_period", "reopen_period"] as const satisfies readonly BillingAction[];
/** Actions on a project (`project`). */
export const PROJECT_ACTIONS = ["create_fixed_invoice"] as const satisfies readonly BillingAction[];
/** Actions on an invoice (`invoice`). */
export const INVOICE_ACTIONS = [
  "mark_invoiced",
  "mark_paid",
  "mark_unpaid",
  "revert_to_draft",
  "void_invoice",
  "delete_draft",
] as const satisfies readonly BillingAction[];

/**
 * Invoice search `status` values: the Invoices views' statuses
 * (docs/prd-project-billing-redesign.md §5.2) — `invoiced` is issued and not
 * yet past due, so it excludes `past_due` — plus `outstanding` = invoiced +
 * past due (the redesign's "Outstanding").
 */
export const INVOICE_SEARCH_STATUSES = ["draft", "invoiced", "past_due", "outstanding", "paid", "void"] as const;
export type InvoiceSearchStatus = (typeof INVOICE_SEARCH_STATUSES)[number];

/**
 * Connected apps (docs/prd-mcp.md D17): a connection's "last used" is stamped
 * at most this often — by the /mcp route per server instance and again by
 * convex/lib/mcpConnections.ts across instances; the page rounds to it.
 */
export const CONNECTION_LAST_USED_INTERVAL_MS = 60 * 60 * 1000;

/** `update_run` (docs/agents-build.md): a short list of steps, a question with a few answers, one link. */
export const RUN_STEPS_MAX = 20;
export const RUN_STEP_MAX = 200;
export const RUN_OPTIONS_MAX = 4;
export const RUN_OPTION_MAX = 80;
export const RUN_LINK_URL_MAX = 2000;
export const RUN_LINK_TITLE_MAX = 200;
