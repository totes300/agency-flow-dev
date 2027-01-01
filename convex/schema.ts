import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import {
  activityLogValidator,
  activityViaValidator,
  numberScopeValidator,
  taskCategoryValidator,
  taskPriorityValidator,
  taskViewSpecValidator,
  taskViewSurfaceValidator,
} from "./tasks/model";
import {
  checkedValidator,
  connectionKindValidator,
  definitionValidator,
  messageContentValidator,
  messageStatusValidator,
  outputValidator,
  runStatusValidator,
  subjectRefValidator,
  triggerTypeValidator,
} from "./workflows/model";
import { mcpWriteResultValidator } from "./lib/mcpWriteResults";
import { layoutPreferencesValidator } from "./lib/layoutPreferences";
import { planLogValidator } from "./lib/planLog";
import { clientColorValidator, defaultRatesValidator, timeOffKindValidator } from "./lib/validators";
import { billingActionValidator, billingCommitResultValidator, billingParamsValidator } from "./lib/mcpBillingResults";

export default defineSchema({
  // ─── Users (synced from Clerk) ─────────────────────────────────────────────
  users: defineTable({
    name: v.string(),
    email: v.optional(v.string()),
    imageUrl: v.optional(v.string()),
    externalId: v.string(),
    // An agent with its own name (docs/prd-agent-coworkers.md §7): made in
    // Settings → Agents, with a made-up `externalId` ("agent_…") no Clerk id
    // can equal. Its settings are the `coworkers` row.
    isAgent: v.optional(v.boolean()),
    deletedAt: v.optional(v.number()),
    // Timer state (server-side, survives browser close)
    timerTaskId: v.optional(v.id("tasks")),
    timerStartedAt: v.optional(v.number()),
    timerAccumulatedMs: v.optional(v.number()),
    timerStatus: v.optional(v.union(v.literal("running"), v.literal("paused"))),
    // Tasks refactor (docs/prd-tasks-refactor.md §4.4). Unset = drawer.
    taskDetailMode: v.optional(v.union(v.literal("drawer"), v.literal("page"))),
    // Own layout choices (Settings → Layout).
    layout: v.optional(layoutPreferencesValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("byExternalId", ["externalId"])
    // Who runs a timer on a task: a task delete asks in one range per
    // task (tasks/write.ts saveTimers) instead of reading every org member.
    .index("by_timerTaskId", ["timerTaskId"]),

  // ─── Org Members (synced from Clerk org memberships) ──────────────────────
  orgMembers: defineTable({
    orgId: v.string(),
    clerkUserId: v.string(),
    userId: v.optional(v.id("users")),
    role: v.union(v.literal("admin"), v.literal("member")),
    joinedAt: v.number(),
    // Per-member default billing category. Resolved at entry creation via the
    // member-first chain in resolveEntryCategory (explicit ?? member default ??
    // task category). Optional: a member without a default gets the task's
    // category, i.e. pre-feature behavior.
    defaultWorkCategoryId: v.optional(v.id("workCategories")),
  })
    .index("by_orgId", ["orgId"])
    .index("by_orgId_clerkUserId", ["orgId", "clerkUserId"])
    .index("by_clerkUserId", ["clerkUserId"])
    .index("by_userId", ["userId"]),

  // ─── Org Settings (one per org) ────────────────────────────────────────────
  orgSettings: defineTable({
    orgId: v.string(),
    defaultCurrency: v.string(),
    timezone: v.string(),
    roundingMinutes: v.number(),
    // Branding (used in later phases, define fields now)
    brandName: v.optional(v.string()),
    brandLogoStorageId: v.optional(v.id("_storage")),
    brandAddress: v.optional(v.string()),
    brandTaxId: v.optional(v.string()),
    brandEmail: v.optional(v.string()),
    brandPhone: v.optional(v.string()),
    // Invoicing
    nextInvoiceNumber: v.optional(v.number()),
    invoicePrefix: v.optional(v.string()),
    defaultPaymentTermsDays: v.optional(v.number()),
    paymentInstructions: v.optional(v.string()),
    invoiceMessageTemplate: v.optional(v.string()),
    // What an hour is billed at and costs when nothing closer is set (docs/prd-onboarding.md).
    // The currency is stored with the numbers: they apply to projects in it and to no other.
    // Admins only: `visibleOrgSettings` keeps them from members.
    defaultRates: v.optional(defaultRatesValidator),
    // AI integration — BYOK Anthropic key (Phase 9). Ciphertext is
    // AES-GCM-encrypted with `AI_KEY_ENCRYPTION_KEK` env var; see
    // `convex/lib/secretCrypto.ts`. The mask (e.g. `sk-ant-a…wxyz`) is
    // the only piece safe to send to the client — orgSettings.get must
    // strip the ciphertext before returning.
    //
    // The ciphertext carries a version prefix (`v1:` etc.) so we can change
    // the cipher / KDF later without ambiguity. Removed-key audit fields
    // persist across re-adds so we always know who last removed a key.
    aiAnthropicKeyCiphertext: v.optional(v.string()),
    aiAnthropicKeyMask: v.optional(v.string()),
    aiKeyConfiguredAt: v.optional(v.number()),
    aiKeyConfiguredBy: v.optional(v.id("users")),
    aiKeyRemovedAt: v.optional(v.number()),
    aiKeyRemovedBy: v.optional(v.id("users")),
    // Tasks refactor §4.2 (D2): identifier key + counter for tasks without a
    // project (`KON-7`). Incremented in the mutation that creates/moves the task.
    taskKey: v.optional(v.string()),
    nextTaskNumber: v.optional(v.number()),
    // Base
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  }).index("by_orgId", ["orgId"]),

  // ─── Task Statuses (per org) ───────────────────────────────────────────────
  // Tasks refactor §4.1 (D3): org-defined statuses inside 5 fixed categories
  // (convex/tasks/model.ts); the icon is derived from category + position.
  // Settings: convex/statuses.ts (category immutable once used, one default
  // per category, every category keeps an active status).
  statuses: defineTable({
    orgId: v.string(),
    name: v.string(),
    description: v.optional(v.string()),
    color: v.string(),
    category: taskCategoryValidator,
    position: v.string(),                     // fractional key, order within category
    isDefault: v.boolean(),                   // exactly one per category
    archivedAt: v.optional(v.number()),
    // Base
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_orgId", ["orgId"])
    .index("by_orgId_category_position", ["orgId", "category", "position"]),

  // ─── Tasks ───────────────────────────────────────────────────────────────────
  // Tasks refactor §4.2. Written only by convex/tasks/write.ts (T2); read
  // through convex/tasks/read.ts (bounded, T7) with access from access.ts (T1).
  tasks: defineTable({
    orgId: v.string(),
    title: v.string(),
    description: v.optional(v.string()),      // TipTap JSON string
    hasDescription: v.boolean(),
    identifier: v.string(),                   // "ARLO-21"; unique per org (T5)
    numberScope: numberScopeValidator,
    number: v.number(),
    statusId: v.id("statuses"),
    statusCategory: taskCategoryValidator,    // == statuses[statusId].category (T3)
    priority: taskPriorityValidator,          // D7
    projectId: v.optional(v.id("projects")),
    clientId: v.optional(v.id("clients")),    // denormalized from project
    workCategoryId: v.optional(v.id("workCategories")),
    billable: v.boolean(),
    startDate: v.optional(v.string()),        // YYYY-MM-DD
    dueDate: v.optional(v.string()),          // YYYY-MM-DD
    estimateMinutes: v.optional(v.number()),
    parentTaskId: v.optional(v.id("tasks")),
    sortKey: v.string(),                      // fractional; one global manual order
    assigneeIds: v.array(v.id("users")),      // READ CACHE of taskAssignees
    labelIds: v.array(v.id("labels")),        // READ CACHE of taskLabels
    // Derived, maintained by the write module (§5.5).
    trackedMinutes: v.number(),
    commentCount: v.number(),
    lastCommentAt: v.optional(v.number()),
    subtaskCount: v.number(),
    subtaskDoneCount: v.number(),
    lastActivityAt: v.number(),
    lastActivity: v.optional(
      v.object({ kind: v.string(), actorId: v.id("users"), at: v.number() }),
    ),
    completedAt: v.optional(v.number()),      // set iff statusCategory is closed (T4)
    // Since when it is in its status. Missing on older tasks until the
    // workflows' morning check fills it in (`ensureStatusChangedAt`).
    statusChangedAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    // In Trash (`orgId` is `trashOf(…)` then, lib/trashOrg.ts): since when, who
    // deleted it, and the parent it went along with.
    trashed: v.optional(v.object({ at: v.number(), by: v.id("users"), with: v.optional(v.id("tasks")) })),
    // Title + description plain text for `search_text` (lib/searchText.ts, S5).
    searchText: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_orgId", ["orgId"])
    .index("by_orgId_sortKey", ["orgId", "sortKey"])
    .index("by_orgId_statusId", ["orgId", "statusId"])
    .index("by_orgId_projectId", ["orgId", "projectId"])
    .index("by_orgId_parentTaskId", ["orgId", "parentTaskId"])
    .index("by_orgId_statusCategory_sortKey", ["orgId", "statusCategory", "sortKey"])
    .index("by_orgId_projectId_statusCategory", ["orgId", "projectId", "statusCategory"])
    .index("by_orgId_identifier", ["orgId", "identifier"])
    .index("by_orgId_completedAt", ["orgId", "completedAt"])
    .index("by_orgId_createdBy", ["orgId", "createdBy"])
    .index("by_orgId_trashedWith_trashedAt", ["orgId", "trashed.with", "trashed.at"])
    .index("by_trashedWith_trashedAt", ["trashed.with", "trashed.at"])
    // Full text over title + description (docs/prd-agent-first-backlog.md S1).
    .searchIndex("search_text", {
      searchField: "searchText",
      filterFields: ["orgId", "projectId", "statusCategory"],
    }),

  // ─── Task edges (§4.2) — written only by tasks/write.ts (T2) ─────────────
  // Source of truth for assignees (D1); `tasks.assigneeIds` is a read cache.
  taskAssignees: defineTable({
    orgId: v.string(),
    taskId: v.id("tasks"),
    userId: v.id("users"),
    assignedAt: v.number(),
    assignedBy: v.id("users"),
  })
    .index("by_orgId_userId_taskId", ["orgId", "userId", "taskId"])
    .index("by_orgId_userId", ["orgId", "userId"]) // the last given first
    .index("by_taskId_userId", ["taskId", "userId"]),

  taskLabels: defineTable({
    orgId: v.string(),
    taskId: v.id("tasks"),
    labelId: v.id("labels"),
  })
    .index("by_orgId_labelId", ["orgId", "labelId"])
    .index("by_taskId_labelId", ["taskId", "labelId"]),

  // Org-level, multi-value, non-billing (D8).
  labels: defineTable({
    orgId: v.string(),
    name: v.string(),
    color: v.string(),
    archivedAt: v.optional(v.number()),
    position: v.string(),                     // fractional key
  }).index("by_orgId_position", ["orgId", "position"]),

  // Old identifiers keep resolving after a project move or code rename (T5).
  taskIdentifierAliases: defineTable({
    orgId: v.string(),
    identifier: v.string(),
    taskId: v.id("tasks"),
  })
    .index("by_orgId_identifier", ["orgId", "identifier"])
    .index("by_taskId", ["taskId"]),

  // External source refs on tasks (docs/prd-mcp.md D21), e.g. `gmail:<thread>`.
  // A ref belongs to at most one task per org (checked on every insert, never
  // moved); a task carries many. Written by convex/lib/mcpExternalRefs.ts,
  // removed with the task (tasks/write.ts deleteTaskRecord).
  taskExternalRefs: defineTable({
    orgId: v.string(),
    ref: v.string(),
    taskId: v.id("tasks"),
    createdAt: v.number(),
  })
    .index("by_orgId_ref", ["orgId", "ref"])
    .index("by_taskId", ["taskId"]),

  // ─── Per-user task state (§4.3) — fan-out on write ─────────────────────────
  // Unread comments, the unseen-update dot, subscription and the mute; comment
  // read receipts stay for the activity feed's "new since" divider.
  taskUserState: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    taskId: v.id("tasks"),
    lastViewedAt: v.number(),
    unreadComments: v.number(),
    hasUnseenChanges: v.boolean(),
    subscribed: v.boolean(),
    muted: v.boolean(),
  })
    .index("by_orgId_userId_unreadComments", ["orgId", "userId", "unreadComments"])
    .index("by_taskId_userId", ["taskId", "userId"]),

  // ─── Saved task views (§4.4) ───────────────────────────────────────────────
  // ownerId absent = workspace view (admin-managed). System views are code
  // constants; `viewDefaults` stores "Set default for everyone" overrides.
  taskViews: defineTable({
    orgId: v.string(),
    ownerId: v.optional(v.id("users")),
    surface: taskViewSurfaceValidator,
    name: v.string(),
    position: v.string(),                     // fractional key
    spec: taskViewSpecValidator,
    createdBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orgId_surface_position", ["orgId", "surface", "position"])
    .index("by_orgId_ownerId_surface", ["orgId", "ownerId", "surface"]),

  viewDefaults: defineTable({
    orgId: v.string(),
    surface: taskViewSurfaceValidator,
    systemViewKey: v.string(),
    spec: taskViewSpecValidator,
  }).index("by_orgId_surface_systemViewKey", ["orgId", "surface", "systemViewKey"]),

  // ─── Docs (docs/prd-docs.md §10) ───────────────────────────────────────────
  // Written only by convex/docs/write.ts, read through convex/docs/access.ts.
  //
  // A page sits in one root (`rootKey`: "company", "private:<userId>",
  // "client:<id>" or "project:<id>") and maybe under a parent in the same root.
  // `scope` says who may read it: the root, or "admins" when the page or a page
  // above it is Admins only. Both are rewritten for a whole branch when it moves.
  docs: defineTable({
    orgId: v.string(),
    kind: v.union(v.literal("page"), v.literal("brief")),
    title: v.string(),
    rootKey: v.string(),
    scope: v.string(),
    clientId: v.optional(v.id("clients")),
    projectId: v.optional(v.id("projects")),
    parentDocId: v.optional(v.id("docs")),
    sortKey: v.string(),
    // The page's own lock; `scope` also counts the locks above it.
    adminsOnly: v.optional(v.boolean()),
    // Pages the app itself finds again, whatever they are renamed to.
    systemKey: v.optional(v.union(v.literal("calls"), v.literal("for_agents"), v.literal("playbooks"))),
    // One line on a playbook: when to use it.
    summary: v.optional(v.string()),
    authorId: v.id("users"),
    sourceDocId: v.optional(v.id("docs")),
    // A call this page is about, or the thread of emails it keeps.
    call: v.optional(v.object({
      source: v.string(),
      // Of a thread: its newest email.
      at: v.number(),
      people: v.optional(v.string()),
      // What a list shows of a thread, made from its rows (docs/mail/thread.ts).
      emails: v.optional(v.number()),
      firstAt: v.optional(v.number()),
      // Clients first, then ours.
      writers: v.optional(v.array(v.object({ name: v.string(), ours: v.boolean() }))),
      // How the newest email begins.
      snippet: v.optional(v.string()),
    })),
    updatedBy: v.id("users"),
    via: v.optional(activityViaValidator),
    // Since when it is in Trash (docs/trash.ts), and who put it there.
    archivedAt: v.optional(v.number()),
    archivedBy: v.optional(v.id("users")),
    // Until when the page was private, or for admins only: what was in it before is not for its later readers.
    // `privateOf`: the one person whose private page it was, who may still see it all.
    // `lockedUntil`: also when it last left a project or client for more readers; admins still see it all.
    privateUntil: v.optional(v.number()),
    privateOf: v.optional(v.id("users")),
    lockedUntil: v.optional(v.number()),
    // The project or client scope it left last, and `lockedUntil` then: put back when it returns with nothing written since.
    movedFrom: v.optional(v.object({ scope: v.string(), at: v.number(), lockedUntil: v.optional(v.number()) })),
    // When the call was, or when the page was made: the order under "Calls and emails".
    happenedAt: v.optional(v.number()),
    // The page that took this one along into Trash. Without: it was deleted itself, and has a row there.
    archivedWith: v.optional(v.id("docs")),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orgId_rootKey_parentDocId_archivedAt_sortKey", ["orgId", "rootKey", "parentDocId", "archivedAt", "sortKey"])
    .index("by_orgId_rootKey_kind", ["orgId", "rootKey", "kind"])
    .index("by_orgId_rootKey_systemKey", ["orgId", "rootKey", "systemKey"])
    .index("by_orgId_archivedAt_updatedAt", ["orgId", "archivedAt", "updatedAt"])
    .index("by_orgId_rootKey_archivedAt_updatedAt", ["orgId", "rootKey", "archivedAt", "updatedAt"])
    // Trash, and what goes with one page of it.
    .index("by_orgId_archivedWith_archivedAt", ["orgId", "archivedWith", "archivedAt"])
    .index("by_archivedWith_archivedAt", ["archivedWith", "archivedAt"])
    // Calls and emails, newest first.
    .index("by_parentDocId_archivedAt_happenedAt", ["parentDocId", "archivedAt", "happenedAt"])
    .searchIndex("search_title", { searchField: "title", filterFields: ["orgId", "archivedAt"] }),

  // The text, apart from the page's row: it changes with every pause in typing.
  // "page" is what people write; "synced" is a call summary, which nobody
  // edits by hand.
  docBodies: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    part: v.union(v.literal("page"), v.literal("synced")),
    content: v.string(), // Tiptap JSON
    version: v.number(),
    editedBy: v.id("users"),
    editedAt: v.number(),
    via: v.optional(activityViaValidator),
    // When the last docVersions row was made.
    keptAt: v.number(),
    // A refresh of search text and links is scheduled for then.
    refreshAt: v.optional(v.number()),
  }).index("by_docId_part", ["docId", "part"]),

  // Every small edit, so open editors can catch up. Kept 30 days.
  docSteps: defineTable({
    docId: v.id("docs"),
    version: v.number(), // the version this step leads to
    step: v.string(),
    clientId: v.string(),
  }).index("by_docId_version", ["docId", "version"]),

  // Whole earlier texts: before each agent change, and at most every ten minutes of typing.
  docVersions: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    title: v.string(),
    version: v.number(),
    // Who wrote the text kept here.
    userId: v.id("users"),
    reason: v.union(v.literal("typing"), v.literal("agent"), v.literal("restore")),
    createdAt: v.number(),
  }).index("by_docId_createdAt", ["docId", "createdAt"]),

  // The text of a version, apart: a list of versions must not read them all.
  docVersionTexts: defineTable({
    versionId: v.id("docVersions"),
    content: v.string(),
  }).index("by_versionId", ["versionId"]),

  // What an agent changed in a page: old and new text, why, and from which page.
  docChanges: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    oldText: v.string(),
    newText: v.string(),
    reason: v.optional(v.string()),
    sourceDocId: v.optional(v.id("docs")),
    source: v.optional(v.string()),
    // Its steps lead from the first version to the second; `inverse` takes them back (JSON).
    fromVersion: v.number(),
    toVersion: v.number(),
    inverse: v.optional(v.string()),
    userId: v.id("users"),
    via: v.optional(activityViaValidator),
    createdAt: v.number(),
    undoneAt: v.optional(v.number()),
    undoneBy: v.optional(v.id("users")),
  })
    .index("by_docId_undoneAt_createdAt", ["docId", "undoneAt", "createdAt"]),

  docTranscripts: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    text: v.string(), // one line per sentence: "[00:12] Name: words"
  }).index("by_docId", ["docId"]),

  // The emails of a thread kept as a page. Written only by docs/mail/store.ts.
  // One light row for each: a thread's list is read without a single text.
  docMessages: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    externalId: v.string(), // the email's own id in its mailbox; "" when nobody gave it, and never looked up then
    savedBy: v.optional(v.id("users")), // whose mailbox that id is from; missing on those saved before this was kept
    from: v.string(), // "Nora Field <nora@…>"
    to: v.optional(v.string()),
    at: v.number(), // a date without a time is noon UTC
    // The sender was a member when it was saved. A label: a From line can be forged.
    ours: v.boolean(),
    // How it begins, without greeting and history.
    snippet: v.string(),
    // The length of its text, so a place in the thread is found without reading texts.
    chars: v.number(),
    // Of its words without spacing and quote marks: two copies of one email have the same.
    hash: v.string(),
    // Tasks that named this email and are about a newer one of the thread. Those
    // that are about it now, or were made from it, are in docTasks.
    pastTasks: v.optional(v.array(v.id("tasks"))),
  })
    .index("by_docId_at", ["docId", "at"])
    .index("by_docId_externalId", ["docId", "externalId"])
    .index("by_docId_hash_at", ["docId", "hash", "at"])
    .index("by_orgId_externalId", ["orgId", "externalId"])
    .index("by_orgId_at", ["orgId", "at"])
    .index("by_orgId_hash_at", ["orgId", "hash", "at"]),

  // The ids an email has in other mailboxes than the one `docMessages` names:
  // everybody it was sent to has it under an id of their own.
  docMessageIds: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    messageId: v.id("docMessages"),
    externalId: v.string(),
    savedBy: v.optional(v.id("users")), // as in docMessages
  })
    .index("by_docId_externalId", ["docId", "externalId"])
    .index("by_orgId_externalId", ["orgId", "externalId"]),

  // An email's text exactly as it was sent in, with the history it repeats.
  docMessageTexts: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    messageId: v.id("docMessages"),
    text: v.string(),
  }).index("by_messageId", ["messageId"]),

  // What search reads of an email: its own words. Only the oldest of a thread
  // keeps its history, because no other email here says it. `audience` and
  // `scope` as in docTexts; none while the thread is in Trash.
  docMessageWords: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    messageId: v.id("docMessages"),
    audience: v.optional(v.string()),
    scope: v.optional(v.string()),
    text: v.string(),
  })
    .index("by_messageId", ["messageId"])
    .index("by_docId", ["docId"])
    .searchIndex("search_text", { searchField: "text", filterFields: ["orgId", "docId", "audience", "scope"] })
    .searchIndex("search_any", { searchField: "text", filterFields: ["orgId"] }), // docs/notice.ts

  // An outside id (granola:<id>, gmail:<threadId>) names at most one page.
  docExternalRefs: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    ref: v.string(),
  })
    .index("by_orgId_ref", ["orgId", "ref"])
    .index("by_docId", ["docId"]),

  // Tasks made from a page, with the words they came from.
  docTasks: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    taskId: v.id("tasks"),
    quote: v.optional(v.string()),
    // On a page that keeps emails: the one the task was made from.
    messageId: v.optional(v.id("docMessages")),
    // Whether that email asks for work or only belongs to the task. Missing: work.
    effect: v.optional(v.union(v.literal("work"), v.literal("note"))),
    // The email it was made from, and under what title: the same call again finds it, whatever people changed since.
    made: v.optional(v.object({ messageId: v.id("docMessages"), title: v.string() })),
    createdBy: v.id("users"),
    createdAt: v.number(),
  })
    .index("by_docId", ["docId"])
    .index("by_taskId", ["taskId"]) // in the order they were made
    .index("by_taskId_docId", ["taskId", "docId"]) // one of the two
    .index("by_messageId", ["messageId"])
    .index("by_made", ["made.messageId", "made.title"]),

  // Page mentions, for "Linked from".
  docLinks: defineTable({
    orgId: v.string(),
    fromDocId: v.id("docs"),
    toDocId: v.id("docs"),
  })
    .index("by_fromDocId", ["fromDocId"])
    .index("by_toDocId", ["toDocId"]),

  docFavorites: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    docId: v.id("docs"),
    createdAt: v.number(),
  })
    .index("by_orgId_userId", ["orgId", "userId"])
    .index("by_userId_docId", ["userId", "docId"])
    .index("by_docId", ["docId"]),

  // ─── Project start (docs/prd-project-start.md) ─────────────────────────────
  // Written only in convex/sitemap/.
  sitemaps: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    // Which jobs its pages get: SITEMAP_KINDS in convex/sitemap/model.ts.
    kind: v.literal("website"),
    // Jobs of its kind this project does without: no page gets their task.
    skippedJobs: v.optional(v.array(v.string())),
    // One more with every change, so an agent cannot write over what it has not read.
    version: v.number(),
    createdBy: v.id("users"),
    updatedBy: v.id("users"),
    via: v.optional(activityViaValidator),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_orgId_projectId", ["orgId", "projectId"]),

  // Exactly one live page of a sitemap has no parent: Home.
  sitemapPages: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    parentPageId: v.optional(v.id("sitemapPages")),
    name: v.string(),
    sortKey: v.string(),
    // At most SECTIONS_MAX, in order.
    sections: v.array(v.object({ id: v.string(), name: v.string() })),
    // Deleted. Its tasks stay and still name it; Undo brings it back.
    archivedAt: v.optional(v.number()),
    // The page whose deletion took this one along.
    archivedWith: v.optional(v.id("sitemapPages")),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_orgId_projectId_archivedAt", ["orgId", "projectId", "archivedAt"]),

  // The ordinary task a page has for a job. Gone when the task is deleted or leaves the project.
  sitemapTasks: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    pageId: v.id("sitemapPages"),
    job: v.string(),
    taskId: v.id("tasks"),
  })
    .index("by_orgId_projectId", ["orgId", "projectId"])
    .index("by_taskId", ["taskId"]),

  // Who did which job last time, and from which playbook: what the next "Create tasks" starts with.
  sitemapJobs: defineTable({
    orgId: v.string(),
    kind: v.literal("website"),
    jobs: v.array(v.object({ key: v.string(), playbookId: v.optional(v.id("docs")), assigneeId: v.optional(v.id("users")) })),
  }).index("by_orgId_kind", ["orgId", "kind"]),

  // ─── Comments on pages (docs/prd-docs.md §5) ──────────────────────────────
  // Written only by convex/docs/comments.ts; read only after docs/access.ts
  // answered for the page. The words a thread is about carry its id as a mark
  // in the page's text; a thread without them says "text deleted".
  docThreads: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    // The words when it was started. Absent on a thread about the whole page.
    quote: v.optional(v.string()),
    onImage: v.optional(v.boolean()),
    // "deleted" waits for Undo, then the thread is really gone.
    state: v.union(v.literal("open"), v.literal("resolved"), v.literal("deleted")),
    createdBy: v.id("users"),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.id("users")),
    lastAt: v.number(),
    createdAt: v.number(),
  }).index("by_docId_state_lastAt", ["docId", "state", "lastAt"]),

  // The first comment of a thread and the answers to it: one level.
  docComments: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    threadId: v.id("docThreads"),
    userId: v.id("users"),
    via: v.optional(activityViaValidator),
    content: v.string(), // Tiptap JSON of the page's schema
    image: v.optional(v.object({ fileId: v.id("_storage"), fileName: v.string(), fileSize: v.number(), mimeType: v.string() })),
    reactions: v.array(v.object({ emoji: v.string(), userId: v.id("users") })),
    taskId: v.optional(v.id("tasks")),
    createdAt: v.number(),
    editedAt: v.optional(v.number()),
    deletedAt: v.optional(v.number()),
  })
    .index("by_threadId", ["threadId"])
    .index("by_image", ["image.fileId"]), // one attachment per blob (assertBlobUnattached)

  // One person's side of a thread. `follows`: wrote in it or was mentioned.
  docThreadPeople: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    threadId: v.id("docThreads"),
    userId: v.id("users"),
    follows: v.boolean(),
    unread: v.boolean(),
    muted: v.boolean(),
  })
    .index("by_threadId_userId", ["threadId", "userId"])
    .index("by_userId_docId", ["userId", "docId"]),

  // "Notify me about this page". Without a row: all for its author, replies for the rest.
  docNotify: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    userId: v.id("users"),
    level: v.union(v.literal("all"), v.literal("replies")),
  }).index("by_docId_userId", ["docId", "userId"]),

  // Search text. `audience` keeps other people's private pages and, for members,
  // admins-only pages out of a search before access is checked page by page.
  docTexts: defineTable({
    orgId: v.string(),
    docId: v.id("docs"),
    // "people": subject and writers of a thread, whose words are in docMessageWords.
    part: v.union(v.literal("page"), v.literal("synced"), v.literal("transcript"), v.literal("people")),
    audience: v.string(), // "shared", "admins" or "private:<userId>"
    scope: v.string(), // the page's own: a member's search asks only the places they are in
    text: v.string(),
  })
    .index("by_docId_part", ["docId", "part"])
    .searchIndex("search_text", { searchField: "text", filterFields: ["orgId", "audience", "scope"] })
    .searchIndex("search_any", { searchField: "text", filterFields: ["orgId"] }), // docs/notice.ts

  // ─── Clients ──────────────────────────────────────────────────────────────────
  clients: defineTable({
    orgId: v.string(),
    name: v.string(),
    currency: v.string(),
    /** Client abbreviation shown in task lists when usePrefix=true (e.g. "KONV"). */
    prefix: v.optional(v.string()),
    /** When true, task lists show the prefix instead of the full client name. */
    usePrefix: v.optional(v.boolean()),
    /** Its colour in the Planner, given at creation (lib/clientColor.ts). Unset only before the v3 backfill. */
    color: v.optional(clientColorValidator),
    /** @deprecated Use `prefix` instead. Kept temporarily for migration. */
    invoicePrefix: v.optional(v.string()),
    // Billing (structured for PDF invoices)
    billingName: v.optional(v.string()),
    billingEmail: v.optional(v.string()),
    billingCountry: v.optional(v.string()),
    billingCity: v.optional(v.string()),
    billingZip: v.optional(v.string()),
    billingStreet: v.optional(v.string()),
    billingStreet2: v.optional(v.string()),
    taxId: v.optional(v.string()),
    logoStorageId: v.optional(v.id("_storage")),
    notes: v.optional(v.string()),
    /** Workflows send this client nothing (docs/prd-workflows.md M6). */
    noAutomaticEmail: v.optional(v.boolean()),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_orgId", ["orgId"])
    .index("by_orgId_name", ["orgId", "name"]),

  // ─── Client Contacts ─────────────────────────────────────────────────────────
  clientContacts: defineTable({
    orgId: v.string(),
    clientId: v.id("clients"),
    name: v.string(),
    email: v.string(),
    phone: v.optional(v.string()),
    isPrimary: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_clientId", ["clientId"])
    .index("by_orgId_email", ["orgId", "email"]),

  // ─── Projects ─────────────────────────────────────────────────────────────────
  projects: defineTable({
    orgId: v.string(),
    clientId: v.id("clients"),
    name: v.string(),
    // Editable, unique per org. Also the task identifier key (D2: `ARLO-21`);
    // tasks/model.ts isValidIdentifierKey. Legacy auto codes ("PRJ-042") are
    // rewritten by the seed.
    code: v.string(),
    // Next per-project task number (D2). Incremented in the same mutation that
    // creates or moves a task into the project.
    nextTaskNumber: v.optional(v.number()),
    billingType: v.union(v.literal("fixed"), v.literal("retainer"), v.literal("t_and_m"), v.literal("non_billable")),
    // Currency is NOT stored on the project. Canonical source: client.currency.
    // See D1 invariant in convex/schema.ts above `timeEntries`.
    // Team members (users assigned to this project)
    teamMembers: v.optional(v.array(v.id("users"))),
    // Retainer fields
    retainerStatus: v.optional(v.union(v.literal("active"), v.literal("inactive"))),
    includedMinutesPerMonth: v.optional(v.number()), // monthly budget in minutes
    startDate: v.optional(v.string()),              // YYYY-MM-DD
    rolloverEnabled: v.optional(v.boolean()),
    cycleLength: v.optional(v.number()),            // 1-12 months
    monthlyFee: v.optional(v.number()),             // retainer monthly fee for revenue
    // Fixed fields
    fixedPrice: v.optional(v.number()),             // sold fixed fee
    overageRate: v.optional(v.number()),             // retainer $/h for hours over budget
    // Default assignees
    defaultAssignees: v.optional(v.array(v.object({
      workCategoryId: v.id("workCategories"),
      userId: v.id("users"),
    }))),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_orgId", ["orgId"])
    .index("by_clientId", ["clientId"])
    .index("by_orgId_code", ["orgId", "code"])
    .index("by_billingType_retainerStatus", ["billingType", "retainerStatus"]),

  // ─── Project Category Estimates (Fixed budget rows) ──────────────────────────
  projectCategoryEstimates: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    workCategoryId: v.id("workCategories"),
    estimatedMinutes: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  }).index("by_projectId", ["projectId"]),

  // ─── Invoices ──────────────────────────────────────────────────────────────
  invoices: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    clientId: v.id("clients"),
    // Allocated at FINALIZATION (draft → invoiced), not at draft creation —
    // Stripe-style. Drafts have no number, so deleting a draft never burns a
    // sequence number and the issued series stays gapless (a NAV/EU
    // requirement). Once allocated, a number is never removed — voided
    // invoices keep theirs as part of the audit trail.
    number: v.optional(v.number()),
    prefix: v.string(),
    subject: v.optional(v.string()),
    status: v.union(
      v.literal("draft"),
      v.literal("invoiced"),
      v.literal("paid"),
      v.literal("void")
    ),
    currency: v.string(),
    // Money is integer minor units only (docs/prd-billing-refactor.md N6);
    // queries add decimal display copies (`lib/billing/invoiceView`). Equal
    // until tax lines exist.
    subtotalMinor: v.number(),
    totalMinor: v.number(),
    issueDate: v.string(),
    dueDate: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    note: v.optional(v.string()),
    // Editable per-invoice message rendered on the invoice document. Seeded
    // from `orgSettings.invoiceMessageTemplate` at creation; admin can edit.
    messageToClient: v.optional(v.string()),
    // The close that produced the invoice — its period, rounding and retainer
    // figures live there (§5.2). Absent on fixed-fee invoices (D5).
    closeId: v.optional(v.id("billingCloses")),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_orgId", ["orgId"])
    .index("by_projectId", ["projectId"])
    .index("by_clientId", ["clientId"])
    .index("by_orgId_status", ["orgId", "status"])
    // Friendly-URL lookup: `/invoices/INV-035` → (orgId, "INV-", 35).
    .index("by_orgId_prefix_number", ["orgId", "prefix", "number"]),

  // ─── Invoice Line Items ───────────────────────────────────────────────────
  invoiceLineItems: defineTable({
    orgId: v.string(),
    invoiceId: v.id("invoices"),
    sortOrder: v.number(),
    lineType: v.union(
      v.literal("time"),
      v.literal("fixed"),
      v.literal("overage"),
      v.literal("manual")
    ),
    description: v.string(),
    // Display quantity: billed hours on time/overage lines (derived at
    // commit, never fed back into money), 1 on fixed lines, and the
    // multiplier a manual line's amount is priced from.
    quantity: v.number(),
    // Raw summed minutes of a time/overage line — its source quantity.
    quantityMinutes: v.optional(v.number()),
    workCategoryId: v.optional(v.id("workCategories")),
    // Money in integer minor units (N6). `groupKey` ties a time line to its
    // pricing group (category::task::rate). Membership lives in the close
    // snapshot (`billingCloseEntries`), not on the line.
    unitPriceMinor: v.number(),
    amountMinor: v.number(),
    groupKey: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_invoiceId", ["invoiceId"]),

  // ─── Time Entries ────────────────────────────────────────────────────────────
  // INVARIANT (D1 — see docs/d1-currency-integrity-plan.md):
  //   timeEntries.rateCurrency MUST equal client.currency(task.projectId.clientId)
  //   for every entry at creation and update time. The Project Summary card
  //   (api.projects.getSummary) aggregates money amounts without currency
  //   partitioning, so mixed-currency entries on a single project would
  //   silently produce wrong totals.
  //
  //   Enforcement: resolveRateSnapshot in convex/lib/orgHelpers.ts snapshots
  //   rateCurrency = getProjectCurrency(project) = client.currency.
  //   Drift vectors eliminated: client.currency is immutable (convex/clients.ts:178),
  //   project.clientId is immutable (convex/projects.ts update mutation).
  //
  //   DO NOT patch rateCurrency or project.clientId directly. DO NOT add a mutation that allows client.currency edits.
  timeEntries: defineTable({
    orgId: v.string(),
    // Denormalized from the task at creation (docs/prd-billing-refactor.md
    // §5.2). Stable by construction: entries are only created on project
    // tasks, a task with entries can never change (or drop) its project, and
    // an entry can only move to a task in the same project. Lets every
    // project reader use `by_orgId_projectId` instead of fanning out over tasks.
    projectId: v.id("projects"),
    taskId: v.id("tasks"),
    userId: v.id("users"),
    date: v.string(),                         // YYYY-MM-DD (org timezone)
    // Wall-clock start of the entry in epoch ms. Required: powers the Workday
    // grid's hour-of-day axis and any future calendar/overlap features. End is
    // derived as startedAt + durationMinutes * 60_000 (avoids rounding drift —
    // durationMinutes is rounded by orgSettings.roundingMinutes, wall-clock is not).
    startedAt: v.number(),
    durationMinutes: v.number(),
    note: v.optional(v.string()),
    isBillable: v.boolean(),
    method: v.union(v.literal("timer"), v.literal("manual")),
    // Rate snapshot — rateCurrency invariant above.
    costRate: v.number(),
    billableRate: v.number(),
    rateCurrency: v.string(),
    // Billing category for this entry, resolved at creation via the member-
    // default chain (resolveEntryCategory: explicit ?? owner default ?? task
    // category). Sticky: changed only by an explicit category edit, never
    // re-derived on task move. Every financial reader groups by this field.
    snapshotCategoryId: v.optional(v.id("workCategories")),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),

    // ─── Month-Close — skip-to-next-close stamp ──────────────────────────
    //
    // A period-end date (YYYY-MM-DD): "exclude this entry from every close
    // whose period end is ≤ this date." Set/cleared only by the admin-only
    // `billingCloses.skipEntries`; read by the pure scope rule
    // (`lib/billing/scope.ts`, PRD §6). Only meaningful on OPEN entries — the
    // skip mutation rejects closed ones. No index: membership is always
    // derived over an already-fetched project entry set.
    skippedThrough: v.optional(v.string()),    // YYYY-MM-DD (a period end)

    // ─── Billing refactor — close lock (docs/prd-billing-refactor.md) ────
    //
    // The live close this entry settles in (`lib/billing/closeLifecycle`).
    // A lock (N1) and lookup key only: the close's membership truth is its
    // `billingCloseEntries` snapshot (N2). Unset = open.
    closeId: v.optional(v.id("billingCloses")),
  })
    .index("by_orgId", ["orgId"])
    // Prefix (orgId, projectId) lists a project's entries; adding
    // closeId === undefined lists its OPEN entries.
    .index("by_orgId_projectId_closeId", ["orgId", "projectId", "closeId"])
    .index("by_taskId", ["taskId"])
    .index("by_userId_date", ["userId", "date"])
    .index("by_orgId_date", ["orgId", "date"]),

  // ─── Billing closes (docs/prd-billing-refactor.md §5.1) ──────────────────
  //
  // A close is the committed decision "these entries settle period P of
  // project X". Live while `draft` or `final`; `released` rows stay for
  // audit. Money is integer minor units. Written only by
  // `lib/billing/closeLifecycle`.
  billingCloses: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    kind: v.union(v.literal("retainer"), v.literal("t_and_m")),
    periodStart: v.string(),            // YYYY-MM-01
    periodEnd: v.string(),              // YYYY-MM-DD (month or cycle end)
    status: v.union(v.literal("draft"), v.literal("final"), v.literal("released")),
    invoiceId: v.optional(v.id("invoices")),

    // Frozen at commit — pricing inputs and outputs.
    currency: v.string(),
    roundingMinutes: v.number(),
    includedMinutes: v.number(),
    overageRateMinor: v.number(),
    usageMinutes: v.number(),
    overageMinutes: v.number(),
    amountMinor: v.number(),

    committedAt: v.number(),
    // Absent on an automatic close (lib/billing/autoClose).
    committedBy: v.optional(v.id("users")),
    finalizedAt: v.optional(v.number()),
    releasedAt: v.optional(v.number()),
    releasedReason: v.optional(
      v.union(v.literal("draft_deleted"), v.literal("invoice_voided"), v.literal("reopened")),
    ),
  })
    .index("by_orgId_projectId_periodStart", ["orgId", "projectId", "periodStart"])
    .index("by_orgId_status", ["orgId", "status"]),

  // The immutable membership snapshot of a close (N2): written once at
  // commit, never patched. Closed-period reports read from here.
  billingCloseEntries: defineTable({
    orgId: v.string(),
    closeId: v.id("billingCloses"),
    entryId: v.id("timeEntries"),
    taskId: v.id("tasks"),
    categoryId: v.optional(v.id("workCategories")),
    date: v.string(),                   // entry date at commit
    monthKey: v.string(),               // YYYY-MM report bucket (periods.monthBucket)
    minutes: v.number(),
    isBillable: v.boolean(),
    billableRateMinor: v.number(),
    carried: v.optional(v.union(v.literal("skipped"), v.literal("logged-late"))),
  })
    .index("by_closeId", ["closeId"])
    .index("by_entryId", ["entryId"]),

  // Append-only billing audit trail (N10).
  billingEvents: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    closeId: v.optional(v.id("billingCloses")),
    invoiceId: v.optional(v.id("invoices")),
    type: v.union(
      v.literal("close_committed"),
      v.literal("close_released"),
      v.literal("invoice_finalized"),
      v.literal("invoice_reverted"),
      v.literal("invoice_voided"),
      v.literal("invoice_paid"),
      v.literal("invoice_unpaid"),
      v.literal("draft_deleted"),
      v.literal("entries_skipped"),
      v.literal("entries_unskipped"),
    ),
    // Absent when the system acted (automatic close).
    actorId: v.optional(v.id("users")),
    at: v.number(),
    data: v.optional(v.record(v.string(), v.union(v.string(), v.number(), v.boolean()))),
    // Written through an external agent (MCP attribution, docs/prd-mcp.md D15).
    via: v.optional(activityViaValidator),
  })
    .index("by_orgId_projectId_at", ["orgId", "projectId", "at"])
    .index("by_invoiceId", ["invoiceId"]),

  // ─── User Rates (per-user, per-currency cost rates) ────────────────────────
  userRates: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    currency: v.string(),
    costRate: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orgId", ["orgId"])
    .index("by_orgId_userId_currency", ["orgId", "userId", "currency"]),

  // ─── Category Rates (per-category, per-currency default billable rates) ───
  categoryRates: defineTable({
    orgId: v.string(),
    workCategoryId: v.id("workCategories"),
    currency: v.string(),
    defaultBillRate: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orgId", ["orgId"])
    .index("by_orgId_workCategoryId_currency", ["orgId", "workCategoryId", "currency"]),

  // ─── Project Rate Overrides (per-project, per-category billable rate) ─────
  projectRateOverrides: defineTable({
    orgId: v.string(),
    projectId: v.id("projects"),
    workCategoryId: v.id("workCategories"),
    billableRate: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orgId", ["orgId"])
    .index("by_projectId", ["projectId"])
    .index("by_projectId_workCategoryId", ["projectId", "workCategoryId"]),

  // ─── Work Categories (per org) ──────────────────────────────────────────────
  workCategories: defineTable({
    orgId: v.string(),
    name: v.string(),
    color: v.string(),
    sortOrder: v.number(),
    archivedAt: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  }).index("by_orgId", ["orgId"]),

  // ─── Activity Log (audit trail per task) ───────────────────────────────────
  // Typed (§4.5): `type` is a literal union and `metadata` is discriminated
  // by it — tasks/model.ts activityLogValidator.
  activityLog: defineTable(activityLogValidator)
    .index("by_task", ["taskId", "createdAt"])
    .index("by_org", ["orgId", "createdAt"])
    // One event type across the org, newest first (MCP comment search).
    .index("by_org_type", ["orgId", "type", "createdAt"]),

  // ─── Attachments (per task, Convex file storage) ────────────────────────────
  attachments: defineTable({
    taskId: v.id("tasks"),
    orgId: v.string(),
    userId: v.id("users"),
    fileId: v.id("_storage"),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    createdAt: v.number(),
    // A picture of this email of the task, and where in its words (docs/mail/pictures.ts).
    messageId: v.optional(v.id("docMessages")),
    inText: v.optional(v.number()),
  })
    .index("by_task", ["taskId", "createdAt"])
    .index("by_messageId", ["messageId"])
    .index("by_fileId", ["fileId"]), // one attachment per blob (assertBlobUnattached)

  // ─── App file uploads (task + comment attachments) ─────────────────────────
  // One row per `fileUploads:generateUploadUrl` call: an unguessable
  // `uploadId` bound to the caller's org and user. The upload endpoint
  // (convex/fileUploads.ts, POST /upload?u=<uploadId>) stores the bytes once,
  // within the hour, and writes `storageId`; `attachments.save` and
  // `commentAttachments.save` only link a storageId found here for the same
  // org + user, once (`attachedAt`). Rows are kept 25 h; the cleanup cron also
  // deletes the blob of an upload that was stored but never attached.
  fileUploads: defineTable({
    uploadId: v.string(),
    orgId: v.string(),
    userId: v.id("users"),
    createdAt: v.number(),
    storageId: v.optional(v.id("_storage")),
    attachedAt: v.optional(v.number()),
  })
    .index("by_uploadId", ["uploadId"])
    .index("by_storageId", ["storageId"])
    .index("by_createdAt", ["createdAt"]),

  // ─── Comment read receipts (per user per task) ─────────────────────────────
  commentReadReceipts: defineTable({
    taskId: v.id("tasks"),
    orgId: v.string(),
    userId: v.id("users"),
    lastSeenAt: v.number(),
  })
    .index("by_user_task", ["userId", "taskId"])
    .index("by_task", ["taskId"])
    .index("by_orgId", ["orgId"]),

  // ─── Comments (per task) ───────────────────────────────────────────────────
  comments: defineTable({
    taskId: v.id("tasks"),
    orgId: v.string(),
    userId: v.id("users"),
    content: v.object({
      type: v.string(),
      content: v.optional(v.any()),
    }),
    parentCommentId: v.optional(v.id("comments")),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.id("users")),
    // Written through an external agent (MCP attribution, D15).
    via: v.optional(activityViaValidator),
    // Plain text for `search_text` (lib/searchText.ts, S5).
    searchText: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_task", ["taskId", "createdAt"])
    .searchIndex("search_text", { searchField: "searchText", filterFields: ["orgId", "taskId"] }),

  // ─── Comment reactions ────────────────────────────────────────────────────
  commentReactions: defineTable({
    commentId: v.id("comments"),
    taskId: v.id("tasks"),
    orgId: v.string(),
    userId: v.id("users"),
    emoji: v.string(),
    createdAt: v.number(),
  })
    .index("by_task", ["taskId"])
    .index("by_comment", ["commentId"])
    .index("by_comment_user_emoji", ["commentId", "userId", "emoji"])
    .index("by_orgId", ["orgId"]),

  // ─── Comment attachments ──────────────────────────────────────────────────
  commentAttachments: defineTable({
    commentId: v.id("comments"),
    taskId: v.id("tasks"),
    orgId: v.string(),
    userId: v.id("users"),
    fileId: v.id("_storage"),
    fileName: v.string(),
    fileSize: v.number(),
    mimeType: v.string(),
    createdAt: v.number(),
  })
    .index("by_task", ["taskId"])
    .index("by_comment", ["commentId"])
    .index("by_orgId", ["orgId"])
    .index("by_fileId", ["fileId"]), // one attachment per blob (assertBlobUnattached)

  // ─── Attachment contents (docs/prd-mcp.md §10, ported from c3972ab) ─────────
  // What an agent can read inside a stored file (MCP fetch include
  // `attachment_text`): text of PDF / DOCX / TXT / MD / CSV, image width ×
  // height. ONE row per stored file per org, keyed by (orgId, storageId) —
  // no FK to the referencing row: read access comes from the task or comment
  // attachment that references this storageId, re-checked at read time.
  // Written only by `requestExtraction` (convex/attachmentContents.ts) and
  // the extraction action (convex/attachmentExtraction.ts); deleted with the
  // blob (`deleteContentForStorage`, scoped to the referencing org). Rules:
  // lib/attachments/contents.ts.
  attachmentContents: defineTable({
    orgId: v.string(),
    storageId: v.id("_storage"),
    mimeType: v.string(),
    status: v.union(
      v.literal("pending"),
      v.literal("done"),
      v.literal("unsupported"),
      v.literal("failed"),
    ),
    text: v.optional(v.string()), // capped at EXTRACT_TEXT_MAX (50 000 chars)
    truncated: v.optional(v.boolean()), // the cap was hit
    pageCount: v.optional(v.number()), // PDF
    width: v.optional(v.number()), // images
    height: v.optional(v.number()),
    // Readable reason for unsupported / failed (and the last transient error
    // while a retry is pending).
    error: v.optional(v.string()),
    attempts: v.number(), // current attempt number, 0 = never attempted (max EXTRACT_MAX_ATTEMPTS)
    queuedAt: v.optional(v.number()), // when the current attempt is due (stuck-row re-queue)
    extractedAt: v.optional(v.number()), // set on a final status
    createdAt: v.number(),
  })
    .index("by_orgId_storageId", ["orgId", "storageId"]) // unique: one row per file per org
    .index("by_storageId", ["storageId"]) // one attachment per blob (assertBlobUnattached)
    // Full text over extracted file text (S1); hits reach their task through the attachment rows.
    .searchIndex("search_text", { searchField: "text", filterFields: ["orgId"] }),

  // ─── Notifications (inbox — mentions, assignments, comments) ─────────────
  notifications: defineTable({
    orgId: v.string(),
    recipientId: v.id("users"),
    actorId: v.id("users"),
    type: v.union(
      v.literal("mention_comment"),
      v.literal("mention_description"),
      v.literal("assigned"),
      v.literal("comment"),
      v.literal("comment_reply"),
      // About an agent's run (`runId`): it asks, it finished assigned work, or
      // it did not respond (docs/prd-agent-coworkers.md §3).
      v.literal("agent_question"),
      v.literal("agent_done"),
      v.literal("agent_failed"),
      // From a workflow: its message, or that one of its runs got stuck.
      v.literal("workflow"),
      v.literal("workflow_failed"),
      // An email of a workflow waits for an OK.
      v.literal("workflow_ask"),
      // An email of the client came for a task (docs/mail/tasks.ts).
      v.literal("client_email"),
    ),
    runId: v.optional(v.id("coworkerRuns")),
    // Set when a workflow wrote the row; the name as it was then.
    workflowId: v.optional(v.id("workflows")),
    workflowName: v.optional(v.string()),
    // Set instead of a task or page when that workflow runs for something else.
    about: v.optional(v.object({ title: v.string(), path: v.union(v.string(), v.null()) })),
    // About a task, or about a comment on a page (docId, docThreadId and docCommentId).
    taskId: v.optional(v.id("tasks")),
    commentId: v.optional(v.id("comments")),
    docId: v.optional(v.id("docs")),
    docThreadId: v.optional(v.id("docThreads")),
    docCommentId: v.optional(v.id("docComments")),
    // Of a client's email on a task, with its docId. Its words are read when the row is, by who may.
    docMessageId: v.optional(v.id("docMessages")),
    // Plain-text snapshot at fan-out time (survives comment edits/deletes)
    previewText: v.string(),
    inboxState: v.union(
      v.literal("unread"),
      v.literal("read"),
      v.literal("archived"),
      v.literal("snoozed"),
    ),
    readAt: v.optional(v.number()),
    archivedAt: v.optional(v.number()),
    snoozedUntil: v.optional(v.number()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_recipient_org_state", ["recipientId", "orgId", "inboxState", "createdAt"])
    .index("by_task", ["taskId"])
    .index("by_docThreadId_recipientId", ["docThreadId", "recipientId"])
    .index("by_docId", ["docId"])
    .index("by_orgId", ["orgId"]),

  // ─── Link previews (OG metadata cache, global) ────────────────────────────
  linkPreviews: defineTable({
    url: v.string(),
    title: v.optional(v.string()),
    domain: v.string(),
    status: v.union(v.literal("pending"), v.literal("fetched"), v.literal("failed")),
    fetchedAt: v.number(),
  }).index("by_url", ["url"]),

  // ─── Daily Notes (async standup, one per user per day) ────────────────────
  dailyNotes: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    date: v.string(),            // "YYYY-MM-DD" (org timezone)
    content: v.optional(v.string()), // TipTap JSON string
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_userId_date", ["userId", "date"])
    .index("by_orgId_userId", ["orgId", "userId"])
    // Org-scoped date ranges (MCP daily_note search): another org's notes of
    // the same user never take part of a bounded read.
    .index("by_orgId_userId_date", ["orgId", "userId", "date"]),

  // ─── Typing indicators (ephemeral presence) ──────────────────────────────
  typingIndicators: defineTable({
    taskId: v.id("tasks"),
    orgId: v.string(),
    userId: v.id("users"),
    lastTypedAt: v.number(),
  })
    .index("by_task", ["taskId"])
    .index("by_task_user", ["taskId", "userId"]),

  // ─── Plan segments (Planner: one piece = one person × one date range) ─────
  // A task can have many segments (split sittings) across days and people.
  // Segments reference the task; the task's assigneeIds are NOT used for row
  // placement. Written only by convex/lib/planCore.ts, which keeps the
  // invariants: end on or after start, at most 366 days, minutes in bounds.
  planSegments: defineTable({
    orgId: v.string(),
    taskId: v.id("tasks"),
    userId: v.id("users"),
    startDate: v.string(),  // "YYYY-MM-DD" inclusive (same convention as timeEntries.date)
    endDate: v.string(),    // "YYYY-MM-DD" inclusive
    // The TOTAL of the piece, spread evenly over its working days
    // (convex/lib/planHours.ts). Unset = no hours yet; counts as 0.
    minutes: v.optional(v.number()),
    // Manual vertical stacking priority within a row (lower = higher on
    // screen). Unset = createdAt; written when the owner drags a bar
    // above/below another. Float midpoints — fine at MVP scale.
    laneOrder: v.optional(v.number()),
    // Manual ordering within the My Tasks Today group (fractional string
    // key, same mechanism as tasks.sortKey). Unset = segment
    // createdAt (arrival order, new entrants append at the bottom).
    todaySortKey: v.optional(v.string()),
    // Put on somebody's Today by hand: a mark, not a plan. It never has hours,
    // its one day is the day it was put on, and the Planner reads leave it out
    // (convex/lib/todayPlan.ts).
    mark: v.optional(v.literal(true)),
    // The last day it was taken off Today. The planned days stay as they are.
    offOn: v.optional(v.string()),
    // The task is closed or archived, so nobody has it on Today. Only bounds
    // the reads of Today to open work: whoever reads still checks the task.
    taskClosed: v.optional(v.literal(true)),
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_orgId_taskId", ["orgId", "taskId"])
    .index("by_orgId_startDate", ["orgId", "startDate"])
    // Everybody's bars without the marks of Today (planReads.ts).
    .index("by_orgId_mark_startDate", ["orgId", "mark", "startDate"])
    // One person's bars in a range (planReads.ts).
    .index("by_orgId_userId_startDate", ["orgId", "userId", "startDate"])
    // Today of one person, and of everybody.
    .index("by_orgId_userId_taskClosed_startDate", ["orgId", "userId", "taskClosed", "startDate"])
    .index("by_orgId_taskClosed_startDate", ["orgId", "taskClosed", "startDate"]),

  // ─── Time off (docs/prd-planner-v3.md §2) ─────────────────────────────────
  // Whole days, at most 366 of them. `userId` unset = everyone, a public
  // holiday (`kind: "holiday"` exactly then). Written only by
  // convex/lib/planCore.ts. Sick is private: every read goes through
  // convex/lib/timeOffVisibility.ts.
  timeOff: defineTable({
    orgId: v.string(),
    userId: v.optional(v.id("users")),
    kind: timeOffKindValidator,
    name: v.optional(v.string()), // holidays only
    startDate: v.string(), // "YYYY-MM-DD" inclusive
    endDate: v.string(),   // "YYYY-MM-DD" inclusive
    createdAt: v.number(),
    updatedAt: v.number(),
    createdBy: v.id("users"),
  })
    .index("by_orgId_startDate", ["orgId", "startDate"])
    .index("by_orgId_userId_startDate", ["orgId", "userId", "startDate"]),

  // ─── What changed in the plan and time off (convex/lib/planLog.ts) ────────
  // For the agents' changes feed only; the feed merges it with activityLog by
  // (createdAt, _creationTime).
  planLog: defineTable(planLogValidator).index("by_org", ["orgId", "createdAt"]),

  // ─── MCP idempotency keys (docs/prd-mcp.md D23) ───────────────────────────
  // One row per (org, user, key): the first result of a write tool call,
  // checked and written in the same mutation as the write. Kept 24 h; the
  // hourly cron in crons.ts deletes older rows (by_createdAt).
  mcpIdempotency: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    key: v.string(),
    tool: v.string(),
    // The request the key was first used for (tool + canonical arguments).
    fingerprint: v.string(),
    result: mcpWriteResultValidator,
    // What the result names, asked for again before it is told again (lib/mcpReplay.ts).
    names: v.optional(
      v.object({
        // Told to an admin, so only to an admin again. `tasks` is empty then.
        asAdmin: v.boolean(),
        tasks: v.array(v.id("tasks")),
        docs: v.array(v.id("docs")),
        project: v.optional(v.id("projects")),
      }),
    ),
    createdAt: v.number(),
  })
    .index("by_orgId_userId_key", ["orgId", "userId", "key"])
    .index("by_createdAt", ["createdAt"]),

  // ─── MCP file uploads (docs/prd-mcp.md D18, §10) ────────────────────────────
  // One row per `create_upload`: the file the caller announced (name, type,
  // size) under an unguessable `uploadId`. The upload endpoint
  // (convex/mcpFileUploads.ts, POST /mcp-upload?u=<uploadId>) stores exactly
  // those bytes once, within the hour, and writes `storageId`; `attach_file`
  // takes the uploadId and attaches that blob once (`attachedAt`). The client
  // never handles a storageId, so no other storage object can be attached
  // (I3). Rows are kept 25 h; the cleanup cron also deletes the blob of an
  // upload that was stored but never attached.
  mcpFileUploads: defineTable({
    uploadId: v.string(),
    orgId: v.string(),
    userId: v.id("users"),
    // The OAuth client that announced it: the endpoint refuses once that
    // connection is revoked. Optional only for rows written before the
    // client was recorded (slice 7b); such a row is refused, never allowed.
    clientId: v.optional(v.string()),
    fileName: v.string(),
    contentType: v.string(),
    sizeBytes: v.number(),
    createdAt: v.number(),
    storageId: v.optional(v.id("_storage")),
    storedAt: v.optional(v.number()),
    attachedAt: v.optional(v.number()),
  })
    .index("by_uploadId", ["uploadId"])
    .index("by_createdAt", ["createdAt"]),

  // ─── MCP billing previews (docs/prd-mcp.md D5, §9) ────────────────────────
  // One row per billing_preview: its _id is the commit token. Bound to the
  // org, user and OAuth client that previewed, the action and its resolved
  // params, and the fingerprint of every value the commit would write. A
  // commit within 10 minutes (`expiresAt`) recomputes the fingerprint and
  // refuses on any change; the first result is kept so a repeated commit
  // returns it. The hourly cron deletes rows older than 24 h (by_createdAt).
  mcpBillingPreviews: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    clientId: v.string(),
    action: billingActionValidator,
    params: billingParamsValidator,
    fingerprint: v.string(),
    // The fingerprint without the invoice dates, and the issue date the preview
    // showed: a refusal caused only by midnight says so.
    datelessFingerprint: v.optional(v.string()),
    issueDate: v.optional(v.string()),
    // The fingerprint without the number a finalize would claim: a refusal
    // caused only by another invoice taking the next number says so.
    numberlessFingerprint: v.optional(v.string()),
    createdAt: v.number(),
    // A re-preview of the same action + params from the same connection
    // supersedes the earlier row by moving this to the re-preview's time.
    expiresAt: v.number(),
    committedAt: v.optional(v.number()),
    result: v.optional(billingCommitResultValidator),
  })
    .index("by_createdAt", ["createdAt"])
    // Open previews per user (PREVIEW_OPEN_MAX).
    .index("by_orgId_userId_createdAt", ["orgId", "userId", "createdAt"]),

  // ─── MCP connections (docs/prd-mcp.md D17, §11 Connected apps) ──────────────
  // One row per org + user + OAuth client that has called /mcp. Clerk's
  // Backend API cannot list a user's OAuth grants (S4), so Settings →
  // Connected apps lists these rows. The /mcp route stamps them through
  // `mcp/connections:touch` (convex/lib/mcpConnections.ts), which writes at
  // most once per hour per client: `firstUsedAt` is shown as "Connected",
  // `lastUsedAt` as "Last used". `clientName` is display text only (D15).
  // `revokedAt` (owner decision D-REVOKE, 2026-10-25): Clerk cannot revoke a
  // grant without the client's token, so Revoke is enforced here —
  // getMcpAuthContext refuses this org + user + client while it is set;
  // "Allow again" clears it.
  mcpConnections: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    clientId: v.string(),
    clientName: v.string(),
    firstUsedAt: v.number(),
    lastUsedAt: v.number(),
    revokedAt: v.optional(v.number()),
    // Set: the connection acts as this coworker, not as the person who made it.
    agentId: v.optional(v.id("coworkers")),
    // An admin said this connection is not the coworker of the same name.
    notAgent: v.optional(v.boolean()),
  })
    .index("by_agentId", ["agentId"])
    .index("by_orgId_userId_clientId", ["orgId", "userId", "clientId"])
    // Connected apps lists the most recently used first (CONNECTIONS_LIST_MAX).
    .index("by_orgId_userId_lastUsedAt", ["orgId", "userId", "lastUsedAt"]),

  // ─── Outbound webhooks (docs/prd-agent-first-backlog.md §5, W1–W8) ──────────
  // An admin-managed HTTPS endpoint per org (W1; the table allows more) that
  // receives every `activityLog` row as a signed POST (convex/webhooks.ts).
  // `secret` signs the payloads and is returned only by create / rotate.
  webhookEndpoints: defineTable({
    orgId: v.string(),
    // Set: a coworker's own wake-up address. It gets `agentWakes`, never
    // activity rows; the org's own endpoint is the one without it.
    agentId: v.optional(v.id("coworkers")),
    url: v.string(),
    secret: v.string(),                          // base64url, 32 random bytes
    secretHint: v.string(),                      // last 4 chars, for the UI
    eventTypes: v.optional(v.array(v.string())), // undefined = every activity type
    excludeClientIds: v.array(v.string()),       // W5: OAuth clients whose writes are not delivered
    // Optional key sent as `Authorization: Bearer <key>`, for receivers that
    // require one (e.g. agent automation webhooks). Never returned; a hint only.
    authKey: v.optional(v.string()),
    enabled: v.boolean(),
    createdBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
    // Legacy, no longer written: the last delivery is read from
    // `webhookDeliveries` (every activity write reads this row, so stamping it
    // per attempt made concurrent writes retry, W8). Kept so existing rows validate.
    lastDeliveryAt: v.optional(v.number()),
    lastDeliveryStatus: v.optional(v.union(v.literal("ok"), v.literal("failed"))),
    lastDeliveryHttpStatus: v.optional(v.number()),
  })
    .index("by_orgId", ["orgId"])
    .index("by_orgId_agentId", ["orgId", "agentId"]),

  // One row per delivery attempt (W6), kept 7 days. `activityId` is absent
  // for a "Send test event" delivery.
  webhookDeliveries: defineTable({
    orgId: v.string(),
    endpointId: v.id("webhookEndpoints"),
    activityId: v.optional(v.id("activityLog")),
    wakeId: v.optional(v.id("agentWakes")),      // instead of an activity row, for a coworker
    attempt: v.number(),                         // 1..4
    status: v.union(v.literal("pending"), v.literal("ok"), v.literal("failed")),
    httpStatus: v.optional(v.number()),
    error: v.optional(v.string()),               // short, no response bodies
    createdAt: v.number(),                       // queued; a retry runs nextAttemptAt of the row before
    startedAt: v.optional(v.number()),           // `deliver` began this attempt
    nextAttemptAt: v.optional(v.number()),       // set on a failed attempt that is retried
  })
    .index("by_endpointId_createdAt", ["endpointId", "createdAt"])
    .index("by_createdAt", ["createdAt"])
    // Started attempts still pending: the hourly cleanup closes stale ones.
    .index("by_status_startedAt", ["status", "startedAt"]),

  // ─── Agents as coworkers (docs/prd-agent-coworkers.md) ──────────────────────
  // One row per coworker. Its name is on its `users` row and its role on its
  // `orgMembers` row, as for a person.
  coworkers: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    // Who connected it: "me" over MCP (Inbox, timer, time, notes) is this person.
    worksFor: v.id("users"),
    pausedAt: v.optional(v.number()),            // nothing wakes it
    removedAt: v.optional(v.number()),           // its person left the organization
    createdBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orgId", ["orgId"])
    .index("by_userId", ["userId"])
    .index("by_worksFor", ["worksFor"]),

  // One row per event sent to a coworker, kept as long as its deliveries.
  agentWakes: defineTable({
    orgId: v.string(),
    agentId: v.id("coworkers"),
    runId: v.optional(v.id("coworkerRuns")),
    reason: v.union(
      v.literal("mention"),
      v.literal("assigned"),
      v.literal("reply"),
      v.literal("retry"),
      v.literal("stop"),
    ),
    askedBy: v.id("users"),
    taskId: v.optional(v.id("tasks")),
    commentId: v.optional(v.id("comments")),
    docId: v.optional(v.id("docs")),
    docCommentId: v.optional(v.id("docComments")),
    // Wakes by agents in a row, without a person writing in between (at most 3).
    hop: v.number(),
    // Whether the agent knows of it. "sending": an attempt is out, and counts
    // until it fails. "yes" stays: it arrived, or the agent read or answered it.
    heard: v.optional(v.union(v.literal("sending"), v.literal("yes"))),
    createdAt: v.number(),
  })
    .index("by_taskId_createdAt", ["taskId", "createdAt"])
    .index("by_docId_createdAt", ["docId", "createdAt"])
    // The last wake an agent got: what it writes next continues that chain.
    .index("by_agentId_createdAt", ["agentId", "createdAt"])
    .index("by_createdAt", ["createdAt"]),

  // A mention typed into a description or a page: sent one minute after the
  // last edit, if it is still there.
  agentMentionWaits: defineTable({
    orgId: v.string(),
    agentId: v.id("coworkers"),
    askedBy: v.id("users"),
    taskId: v.optional(v.id("tasks")),
    docId: v.optional(v.id("docs")),
    dueAt: v.number(),
  })
    .index("by_taskId", ["taskId"])
    .index("by_docId", ["docId"]),

  // One run per assignment and per question thread, and one per piece of work
  // of a person's own agent. "Try again" makes a new row.
  coworkerRuns: defineTable({
    orgId: v.string(),
    // The coworker; absent for a person's own agent, which works as `userId` via `via`.
    agentId: v.optional(v.id("coworkers")),
    userId: v.id("users"),
    via: v.optional(activityViaValidator),
    askedBy: v.id("users"),
    kind: v.union(v.literal("assignment"), v.literal("question")),
    taskId: v.optional(v.id("tasks")),
    docId: v.optional(v.id("docs")),
    // A question's thread: its first comment, or the page's thread.
    threadCommentId: v.optional(v.id("comments")),
    docThreadId: v.optional(v.id("docThreads")),
    state: v.union(
      v.literal("waking"),
      v.literal("working"),
      v.literal("asking"),
      v.literal("done"),
      v.literal("stopped"),
      v.literal("not_reached"),
      v.literal("stopped_responding"),
    ),
    // Shown in lists: waking, working, asking, or failed and not tried again.
    active: v.boolean(),
    paused: v.optional(v.boolean()),             // not reached because it was paused
    steps: v.array(v.string()),
    currentStep: v.number(),
    // The question it waits on: a normal comment, with up to four answers to click.
    questionCommentId: v.optional(v.id("comments")),
    questionDocCommentId: v.optional(v.id("docComments")),
    options: v.optional(v.array(v.string())),
    // The comment the finished run folds under.
    answerCommentId: v.optional(v.id("comments")),
    answerDocCommentId: v.optional(v.id("docComments")),
    link: v.optional(v.object({ url: v.string(), title: v.optional(v.string()) })),
    noticeId: v.optional(v.id("notifications")),    // the Inbox row that says how it stands now (agents/notices.ts)
    // Done, and its task waits in Admin review: for whom ("Needs me"). Gone when the task moves on.
    reviewFor: v.optional(v.id("users")),
    replacedBy: v.optional(v.id("coworkerRuns")),   // closed for good by "Try again"
    stoppedBy: v.optional(v.id("users")),
    startedAt: v.optional(v.number()),
    idleMs: v.optional(v.number()),              // of the time since then, what it waited for people or was over
    lastSignAt: v.number(),                      // the timers run from here
    timerId: v.optional(v.id("_scheduled_functions")), // the one timer of a waking or working run
    endedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    // `active` first: what goes on is found behind any number of runs that ended.
    .index("by_taskId_active_createdAt", ["taskId", "active", "createdAt"])
    .index("by_docId_active_createdAt", ["docId", "active", "createdAt"])
    .index("by_agentId_createdAt", ["agentId", "createdAt"])
    .index("by_agentId_active_createdAt", ["agentId", "active", "createdAt"])
    .index("by_orgId_active_createdAt", ["orgId", "active", "createdAt"])
    .index("by_orgId_reviewFor_endedAt", ["orgId", "reviewFor", "endedAt"]),

  // ─── Workflows (docs/prd-workflows.md) — written only by convex/workflows* ─
  // Read on every task write that could start one (workflows/hook.ts), so runs
  // never stamp this row: "last run" is read from the runs.
  workflows: defineTable({
    orgId: v.string(),
    name: v.string(),
    /** Whose name and rights its steps use, and who hears when a run gets stuck. An admin. */
    ownerId: v.id("users"),
    draft: definitionValidator,
    /** Goes up with every saved draft, so nobody saves over or publishes one they have not seen. */
    revision: v.number(),
    /** The published version new runs use; missing until the first publish. */
    liveVersionId: v.optional(v.id("workflowVersions")),
    enabled: v.boolean(),
    /** The live version's trigger. */
    triggerType: v.optional(triggerTypeValidator),
    /** "Stays" and "late" only start for what got there after this day (YYYY-MM-DD); missing = for everything. */
    onlyAfter: v.optional(v.string()),
    /** Set while its versions and runs are being deleted. */
    deletedAt: v.optional(v.number()),
    createdBy: v.id("users"),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_orgId_deletedAt", ["orgId", "deletedAt"])
    .index("by_orgId_enabled_triggerType", ["orgId", "enabled", "triggerType"])
    .index("by_enabled_triggerType", ["enabled", "triggerType"]),

  // The address something outside calls to start a workflow (workflows/request.ts).
  workflowHooks: defineTable({
    orgId: v.string(),
    workflowId: v.id("workflows"),
    token: v.string(),
    /** The last request, for the fields the editor offers. */
    sample: v.optional(v.array(outputValidator)),
    receivedAt: v.optional(v.number()),
    /** Requests since `minuteAt`. */
    minuteAt: v.number(),
    count: v.number(),
  })
    .index("by_token", ["token"])
    .index("by_workflowId", ["workflowId"]),

  // Never changed once written: a run ends on the version it started with.
  workflowVersions: defineTable({
    orgId: v.string(),
    workflowId: v.id("workflows"),
    number: v.number(),
    definition: definitionValidator,
    publishedBy: v.id("users"),
    publishedAt: v.number(),
  }).index("by_workflowId_number", ["workflowId", "number"]),

  workflowRuns: defineTable({
    orgId: v.string(),
    workflowId: v.id("workflows"),
    versionId: v.id("workflowVersions"),
    /** What it is about. `subjectId` is its record, or the moment or request itself. */
    subject: subjectRefValidator,
    subjectId: v.string(),
    /** As it was called at the start: the run outlives it. */
    record: v.object({ key: v.string(), title: v.string(), path: v.union(v.string(), v.null()) }),
    /** What started it; one event starts one run of a workflow. */
    eventKey: v.string(),
    /** The workflows whose changes led here, oldest first. None of them starts again. */
    chain: v.array(v.id("workflows")),
    status: runStatusValidator,
    /** Not finished yet: a second run of this record does not start. */
    open: v.boolean(),
    /** The step that comes next; on a failed run, the one that failed. Null = none left. */
    nextStepId: v.union(v.string(), v.null()),
    /** Goes up with every move, so a call scheduled for an earlier state does nothing. */
    seq: v.number(),
    wakeAt: v.optional(v.number()),
    /** What "nothing has changed" compares with (subject.ts). */
    stamp: v.string(),
    outputs: v.array(outputValidator),
    /** Why it ended, when no step says so. */
    note: v.optional(v.string()),
    startedAt: v.number(),
    finishedAt: v.optional(v.number()),
  })
    .index("by_workflowId_startedAt", ["workflowId", "startedAt"])
    .index("by_workflowId_status", ["workflowId", "status"])
    .index("by_workflowId_subjectId_eventKey", ["workflowId", "subjectId", "eventKey"])
    .index("by_workflowId_subjectId_startedAt", ["workflowId", "subjectId", "startedAt"])
    .index("by_workflowId_subjectId_open", ["workflowId", "subjectId", "open"])
    .index("by_orgId_status_startedAt", ["orgId", "status", "startedAt"]),

  // One row per step a run went through, in order.
  workflowRunSteps: defineTable({
    orgId: v.string(),
    runId: v.id("workflowRuns"),
    stepId: v.string(),
    type: v.string(),
    status: v.union(v.literal("ok"), v.literal("waiting"), v.literal("ended"), v.literal("failed"), v.literal("skipped")),
    /** What happened, for people. */
    summary: v.string(),
    /** The text it sent. */
    text: v.optional(v.string()),
    /** Of an email. */
    subject: v.optional(v.string()),
    /** What each condition found. */
    checks: v.optional(v.array(checkedValidator)),
    at: v.number(),
  }).index("by_runId_at", ["runId", "at"]),

  // The outbox (workflows/messages.ts): one row per message and place it goes
  // to. The row's id is the key that keeps a retry from sending twice.
  workflowMessages: defineTable({
    orgId: v.string(),
    workflowId: v.id("workflows"),
    runId: v.id("workflowRuns"),
    stepId: v.string(),
    /** Set when it goes to a client, who may get no automatic email. */
    clientId: v.optional(v.id("clients")),
    content: messageContentValidator,
    /** As the workflow wrote it, before somebody changed its words. */
    original: messageContentValidator,
    status: messageStatusValidator,
    /** Goes up with every change of its words, so nobody sends or overwrites words they have not seen. */
    revision: v.number(),
    /** Goes up each time it is queued or called off, so a call for an earlier state does nothing. */
    turn: v.number(),
    tries: v.number(),
    queuedAt: v.number(),
    sendAt: v.optional(v.number()),
    sentAt: v.optional(v.number()),
    approvedBy: v.optional(v.id("users")),
    /**
     * An email as its first try sent it. Kept while that one may have arrived, so
     * the next try is the same email to Resend, whatever changed since.
     */
    envelope: v.optional(v.object({ key: v.string(), from: v.string(), replyTo: v.optional(v.string()) })),
    /** Why it failed or was skipped. */
    error: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_runId_stepId", ["runId", "stepId"])
    .index("by_workflowId_status", ["workflowId", "status"])
    .index("by_orgId_status", ["orgId", "status"]),

  // ─── Connections (convex/connections.ts) — an org's Slack and email account ─
  connections: defineTable({
    orgId: v.string(),
    kind: connectionKindValidator,
    /** The Slack token or Resend key, encrypted (lib/secretCrypto.ts). */
    ciphertext: v.string(),
    mask: v.optional(v.string()),
    /** The Slack workspace's name, or the address emails come from. */
    account: v.string(),
    /** Slack gives every org of a workspace the same token. */
    teamId: v.optional(v.string()),
    fromName: v.optional(v.string()),
    replyTo: v.optional(v.string()),
    /** Whether Resend knew the sender's domain; missing when the key may not say. */
    isVerified: v.optional(v.boolean()),
    /** Why it stopped working; gone when it is connected again. */
    problem: v.optional(v.string()),
    connectedBy: v.id("users"),
    connectedAt: v.number(),
  })
    .index("by_orgId_kind", ["orgId", "kind"])
    .index("by_teamId", ["teamId"]),

  // When the next message of an org may leave; apart from the connection, which
  // people watch and this changes with every message.
  connectionPaces: defineTable({
    orgId: v.string(),
    kind: connectionKindValidator,
    nextAt: v.number(),
  }).index("by_orgId_kind", ["orgId", "kind"]),

  // An admin on the way to Slack and back; one row, used once.
  connectionStates: defineTable({
    orgId: v.string(),
    userId: v.id("users"),
    stateHash: v.string(),
    expiresAt: v.number(),
  })
    .index("by_stateHash", ["stateHash"])
    .index("by_userId", ["userId"]),
});
