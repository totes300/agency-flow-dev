import { v, type Infer } from "convex/values";
import { billingTypeValidator, clientColorValidator, timeOffKindValidator } from "./validators";

/**
 * Results of the MCP write tools (docs/prd-mcp.md §6: write tools return the
 * affected references, not full records). Stored as-is in `mcpIdempotency`
 * so a replayed `idempotencyKey` returns exactly the first result (D23).
 * Pure validators: imported by the schema.
 */

export const MCP_WRITE_TOOLS = [
  "save_tasks",
  "save_comments",
  "save_docs",
  "save_emails",
  "save_sitemap",
  "save_workflow",
  "control_workflow",
  "delete",
  "save_time_entries",
  "timer",
  "save_clients",
  "save_projects",
  "save_plan",
  "save_today",
  "save_time_off",
  "save_daily_notes",
  "mark_read",
  "create_upload",
  "attach_file",
  "invite_members",
  "update_run",
] as const;
export type McpWriteTool = (typeof MCP_WRITE_TOOLS)[number];

/** Agents that were mentioned or assigned and did not wake, and why (agents/wake.ts). */
const notWoken = v.optional(
  v.array(
    v.object({
      name: v.string(),
      why: v.union(v.literal("paused"), v.literal("no_address"), v.literal("no_access"), v.literal("loop")),
    }),
  ),
);

const discardReason = v.optional(v.union(v.literal("too_short"), v.literal("task_missing")));

/** What became of the caller's own timer when the call closed the task it ran on. */
const closedTaskTimer = v.optional(
  v.union(
    v.object({ state: v.literal("saved"), entryId: v.id("timeEntries"), minutes: v.number(), stale: v.optional(v.boolean()) }),
    v.object({ state: v.literal("discarded"), reason: discardReason }),
    v.object({ state: v.literal("left_running"), reason: v.string() }),
  ),
);

/**
 * What a write did to the plan (convex/lib/mcpPlanHours.ts): the hours of the
 * people and days it touched, as they are after it. Information, never a
 * refusal. Absent when the plan was not touched; no people when nobody had
 * work there. Never says why a day is off.
 */
export const planHoursValidator = v.object({
  people: v.array(
    v.object({
      id: v.id("users"),
      name: v.string(),
      /** As `dayLoads` counts them (planHours.ts), in date order. */
      days: v.array(
        v.object({ date: v.string(), minutes: v.number(), dayOff: v.boolean(), over: v.boolean(), free: v.number() }),
      ),
      /** Days past the cap, and how many of them are over 8 hours. */
      more: v.optional(v.object({ days: v.number(), over: v.number() })),
    }),
  ),
  morePeople: v.optional(v.number()),
});

const namedTaskFields = { identifier: v.string(), title: v.string() };

/** Everything past the first three fields is optional: results stored before a field existed stay valid. */
export const saveTasksResultValidator = v.object({
  tool: v.literal("save_tasks"),
  items: v.array(
    v.object({
      ...namedTaskFields,
      action: v.union(v.literal("created"), v.literal("updated"), v.literal("unchanged")),
      /** Created items: what the defaults (parent, project, caller) made of them. */
      status: v.optional(v.string()),
      assignees: v.optional(v.array(v.string())),
      /** The item moved the task: task keys, `null` = no parent; `was` = its key before a cross-project move. */
      parentChange: v.optional(
        v.object({
          from: v.union(v.string(), v.null()),
          to: v.union(v.string(), v.null()),
          was: v.optional(v.string()),
        }),
      ),
      /** The item asked for another parent but was only matched by `matchedRef`: the parent it kept (`null` = none). */
      parentKept: v.optional(v.union(v.string(), v.null())),
      /** The project it kept with that parent (code; `null` = none), though the item asked for another. */
      projectKept: v.optional(v.union(v.string(), v.null())),
      /** `after` / `before` was not applied: a re-run keeps the order; a created sub-task went last, its sibling is gone. */
      orderKept: v.optional(v.boolean()),
      /** Sub-tasks that left Backlog with this parent. */
      activatedSubtasks: v.optional(v.number()),
      /** The item archived the task: the sub-tasks archived with it, and how many of them were open. */
      archivedSubtasks: v.optional(v.object({ total: v.number(), open: v.number() })),
      /** The task is archived after this item. */
      archived: v.optional(v.boolean()),
      /** Editor formatting markdown cannot carry, dropped by a description rewrite. */
      formattingRemoved: v.optional(v.array(v.string())),
      /** The item had no `ref`: the external ref that chose this existing task (D21). */
      matchedRef: v.optional(v.string()),
      /** With `matchedRef`: the fields the item changed (`title`, `description`, `assignees`, `externalRefs`, …). */
      changed: v.optional(v.array(v.string())),
      /** The quote of its source is not in the email, so it was not kept. */
      quoteNotFound: v.optional(v.boolean()),
      timer: closedTaskTimer,
      notWoken,
    }),
  ),
  /** Every parent the call touched and the caller can read, as it stands after the last item. */
  parents: v.optional(
    v.array(
      v.object({
        ...namedTaskFields,
        status: v.string(),
        closed: v.boolean(),
        archived: v.optional(v.boolean()),
        /** Progress over the active (non-archived) sub-tasks. */
        done: v.number(),
        total: v.number(),
        /** The first open sub-task of an open parent. */
        next: v.optional(v.object({ ...namedTaskFields, assignees: v.array(v.string()) })),
      }),
    ),
  ),
  /** An archived or restored task took its bars along. */
  hours: v.optional(planHoursValidator),
});

export const saveCommentsResultValidator = v.object({
  tool: v.literal("save_comments"),
  items: v.array(
    v.object({
      commentId: v.union(v.id("comments"), v.id("docComments")),
      /** The task's key; the page's title when `docId` is set. */
      task: v.string(),
      docId: v.optional(v.id("docs")),
      action: v.union(v.literal("created"), v.literal("updated"), v.literal("unchanged")),
      /** Editor formatting markdown cannot carry, dropped by an edit. */
      formattingRemoved: v.optional(v.array(v.string())),
      /** Mentioned people who cannot see the comment, so they were not told. */
      notTold: v.optional(v.array(v.string())),
      notWoken,
    }),
  ),
});

export const saveDocsResultValidator = v.object({
  tool: v.literal("save_docs"),
  items: v.array(
    v.object({
      docId: v.id("docs"),
      title: v.string(),
      kind: v.union(v.literal("page"), v.literal("brief")),
      action: v.union(v.literal("created"), v.literal("updated"), v.literal("unchanged")),
      /** The version of the page's own text: the next edit's expectedVersion. */
      version: v.number(),
      /** The external ref that found the page when the item had no `ref`. */
      matchedRef: v.optional(v.string()),
      /** What the item sent and a page found by its external ref kept as it was. */
      kept: v.optional(v.array(v.string())),
      /**
       * With `emails`: how many were new or came whole now, and how many the
       * page has. `kept`: ids (or places in the call) of those stored before
       * with other words, which stayed.
       */
      emails: v.optional(v.object({ saved: v.number(), total: v.number(), kept: v.optional(v.array(v.string())) })),
    }),
  ),
});

/** docs/plan-client-emails-build.md §4, rule 9: everything that happened, and no email's words. `index`: the place in the call, from 0. */
export const saveEmailsResultValidator = v.object({
  tool: v.literal("save_emails"),
  thread: v.object({
    docId: v.id("docs"),
    subject: v.string(),
    /** Nobody gave it yet. */
    subjectMissing: v.boolean(),
    place: v.array(v.string()),
    created: v.boolean(),
    /** It was archived, and this call brought it back. */
    restored: v.optional(v.boolean()),
    /** The emails it has now. */
    total: v.number(),
    /** Not found by the id the call gave: an email of it was here already. */
    foundBy: v.optional(v.literal("email")),
    /** A new thread whose project nobody named: the one its tasks are in. */
    placeFromTasks: v.optional(v.boolean()),
    /** It is not where the call says, and stays where it is. */
    elsewhere: v.optional(v.boolean()),
  }),
  emails: v.array(
    v.object({
      index: v.number(),
      id: v.optional(v.string()),
      messageId: v.id("docMessages"),
      /** "kept": it is here with other words, which stay. */
      outcome: v.union(v.literal("new"), v.literal("same"), v.literal("longer"), v.literal("kept")),
      matchedBy: v.optional(v.union(v.literal("id"), v.literal("minute"))),
      ours: v.boolean(),
    }),
  ),
  tasks: v.array(
    v.object({
      id: v.id("tasks"),
      key: v.string(),
      title: v.string(),
      created: v.boolean(),
      messageId: v.id("docMessages"),
      /** "older": the task is about a newer email of the thread, and stays so. */
      link: v.union(v.literal("new"), v.literal("moved"), v.literal("known"), v.literal("older")),
      effect: v.union(v.literal("work"), v.literal("note")),
      /** "already": this email or a newer one asked before, so nothing was done now. `to`: its status now. */
      status: v.object({
        outcome: v.union(v.literal("reopened"), v.literal("set"), v.literal("kept"), v.literal("already")),
        from: v.optional(v.string()),
        to: v.string(),
        closed: v.optional(v.union(v.literal("finished"), v.literal("cancelled"), v.literal("archived"))),
      }),
      /** The names of its assignees who cannot open the thread. */
      cannotOpen: v.optional(v.array(v.string())),
      /** Whether the quoted words are in that email, else the email of the thread that says them. */
      quote: v.optional(
        v.object({
          found: v.boolean(),
          /** The task had other words of this email, which stay. */
          kept: v.optional(v.boolean()),
          /** Not all emails of the thread were looked into. */
          notAll: v.optional(v.boolean()),
          said: v.optional(v.object({ messageId: v.id("docMessages"), id: v.optional(v.string()), index: v.optional(v.number()), newer: v.boolean() })),
        }),
      ),
      notWoken,
    }),
  ),
  /** Tasks these emails were on already that the call does not name; only those the caller may open. */
  alreadyOn: v.optional(
    v.object({
      tasks: v.array(v.object({ messageId: v.id("docMessages"), key: v.string(), title: v.string(), status: v.string(), archived: v.boolean() })),
      more: v.boolean(),
    }),
  ),
  /** The client's emails of this call that no task names. */
  onNoTask: v.array(v.number()),
});

export const saveSitemapResultValidator = v.object({
  tool: v.literal("save_sitemap"),
  project: v.object({ id: v.id("projects"), code: v.string(), name: v.string() }),
  /** The next change's expectedVersion. */
  version: v.number(),
  pages: v.number(),
  /** With `markdown`: the pages that came, and those that went with how many tasks each still has. */
  drawn: v.optional(v.object({ added: v.array(v.string()), removed: v.array(v.object({ name: v.string(), tasks: v.number() })) })),
  /** With `createTasks`. */
  tasks: v.optional(v.object({ created: v.array(v.object(namedTaskFields)), remaining: v.number() })),
});

export const saveWorkflowResultValidator = v.object({
  tool: v.literal("save_workflow"),
  id: v.id("workflows"),
  name: v.string(),
  action: v.union(v.literal("created"), v.literal("updated")),
  revision: v.number(),
  /** Its published version is running; the draft changes nothing in it. */
  isOn: v.boolean(),
  /** Optional: results kept from before it was added do not have it. */
  isRenamed: v.optional(v.boolean()),
  /** A person had let its emails to a client go without an OK; this change took that back. */
  asksAgain: v.boolean(),
  /** Why the Slack channels it names could not be looked up; those steps are still open. */
  slackProblem: v.optional(v.string()),
  /** What a person or the next call still has to fill in. */
  problems: v.array(v.string()),
});

export const WORKFLOW_ACTIONS = ["publish", "turn_on", "turn_off", "delete", "retry_run", "stop_run"] as const;

export const controlWorkflowResultValidator = v.object({
  tool: v.literal("control_workflow"),
  id: v.id("workflows"),
  name: v.string(),
  action: v.union(...WORKFLOW_ACTIONS.map((action) => v.literal(action))),
  isOn: v.boolean(),
  /** After publish: the live workflows that email the client about the same thing (M5). */
  overlaps: v.array(v.string()),
  /** After publish: it starts only for what gets late or stuck from now on. */
  onlyNew: v.boolean(),
  /** Before it was turned off or deleted: its emails that waited for an OK (M4). */
  asking: v.number(),
  /** After publish: its emails to a client wait for an admin's OK. */
  asks: v.boolean(),
});

export const deleteResultValidator = v.object({
  tool: v.literal("delete"),
  items: v.array(
    v.object({
      input: v.string(),
      type: v.union(
        v.literal("task"),
        v.literal("comment"),
        v.literal("time_entry"),
        v.literal("project"),
        v.literal("client"),
        v.literal("plan_segment"),
        v.literal("time_off"),
        v.literal("file"),
        v.literal("doc"),
      ),
      /**
       * `ARLO-21 · Title`, `comment on ARLO-21`, `time entry 2026-10-20 · 1h 30m · Alice
       * on ARLO-21`, `project ARLO · Arlow site`, `client client:ARL · Arlow`,
       * `planner bar 2026-10-26 – 2026-10-28 · Alice on ARLO-21`,
       * `time off 2026-10-26 – 2026-10-28 · Alice` (never its kind) or
       * `file "brief.pdf" on ARLO-21` (snapshot: the record is gone).
       */
      label: v.string(),
      /** What the label names and is still there: a page in Trash, or what a comment, file, time entry or bar was on (mcpReplay.ts). */
      taskId: v.optional(v.id("tasks")),
      docId: v.optional(v.id("docs")),
      /** `archived`: pages go into Trash, with the pages inside them; a person can restore them for 30 days. */
      action: v.union(v.literal("deleted"), v.literal("already_deleted"), v.literal("archived"), v.literal("already_archived")),
    }),
  ),
  hours: v.optional(planHoursValidator),
});

/** No rates or amounts: members never see money (docs/prd-mcp.md D1, §8). */
export const saveTimeEntriesResultValidator = v.object({
  tool: v.literal("save_time_entries"),
  items: v.array(
    v.object({
      entryId: v.id("timeEntries"),
      /** The entry's task key. */
      task: v.union(v.string(), v.null()),
      date: v.string(),
      minutes: v.number(),
      member: v.string(),
      /** The entry's work category name; absent when it has none. */
      category: v.optional(v.string()),
      billable: v.optional(v.boolean()),
      action: v.union(v.literal("created"), v.literal("updated"), v.literal("unchanged")),
    }),
  ),
});

export const timerResultValidator = v.object({
  tool: v.literal("timer"),
  /** `discarded`: nothing saved (see `discardReason`). */
  action: v.union(v.literal("started"), v.literal("stopped"), v.literal("discarded")),
  /** Absent when a discarded timer's task no longer exists, or a coworker agent cannot open it. */
  task: v.optional(v.object({ identifier: v.string(), title: v.string() })),
  /** Why nothing was saved: under 30 seconds, or the timer's task / project is gone. */
  discardReason,
  /** The org timezone, for rendering `startedAt`. */
  timezone: v.optional(v.string()),
  startedAt: v.optional(v.number()),
  entryId: v.optional(v.id("timeEntries")),
  minutes: v.optional(v.number()),
  date: v.optional(v.string()),
  /** Ran 8 hours or more: the measured time may be a forgotten timer. */
  stale: v.optional(v.boolean()),
});

const savedAction = v.union(v.literal("created"), v.literal("updated"), v.literal("unchanged"));

export const saveClientsResultValidator = v.object({
  tool: v.literal("save_clients"),
  items: v.array(
    v.object({
      clientId: v.id("clients"),
      name: v.string(),
      /** The reference prefix (`client:KONV`); null when it has no valid one. */
      prefix: v.union(v.string(), v.null()),
      color: v.optional(clientColorValidator),
      archived: v.boolean(),
      action: savedAction,
    }),
  ),
});

/** Time a project archive saved from running timers (the app's toast). */
const timerRescue = v.object({ member: v.string(), minutes: v.number() });
const timerRescueFailure = v.object({ member: v.string(), reason: v.string() });

/** No rates or amounts: a write result never repeats money (D1). */
export const saveProjectsResultValidator = v.object({
  tool: v.literal("save_projects"),
  items: v.array(
    v.object({
      projectId: v.id("projects"),
      code: v.string(),
      name: v.string(),
      billingType: billingTypeValidator,
      archived: v.boolean(),
      action: savedAction,
      /** A code change: the previous code (old task keys stay valid as aliases). */
      previousCode: v.optional(v.string()),
      /**
       * Something the caller should know about this row, rendered after the
       * action: a create without `billingType` says it started non-billable
       * and how to set the type (D-BILLINGTYPE).
       */
      note: v.optional(v.string()),
      autoSavedTimers: v.optional(v.array(timerRescue)),
      timerSaveFailures: v.optional(v.array(timerRescueFailure)),
    }),
  ),
});

export const savePlanResultValidator = v.object({
  tool: v.literal("save_plan"),
  items: v.array(
    v.object({
      segmentId: v.id("planSegments"),
      /** Null when a coworker agent cannot open the task of its person's bar. */
      task: v.union(v.object({ identifier: v.string(), title: v.string() }), v.null()),
      member: v.object({ id: v.id("users"), name: v.string() }),
      startDate: v.string(),
      endDate: v.string(),
      /** The bar's total; null = it has no hours yet. */
      minutes: v.optional(v.union(v.number(), v.null())),
      /** The days the total is spread over. */
      workingDays: v.optional(v.number()),
      /** Nobody gave an amount: what was left of the estimate, or 2 hours a working day. */
      amount: v.optional(v.union(v.literal("estimate"), v.literal("estimate_part"), v.literal("default"))),
      /** The bar this one was split from. */
      splitFrom: v.optional(v.id("planSegments")),
      /** The member was not on the task before, and is assigned to it now. */
      assigned: v.optional(v.boolean()),
      action: savedAction,
    }),
  ),
  hours: v.optional(planHoursValidator),
});

export const saveTimeOffResultValidator = v.object({
  tool: v.literal("save_time_off"),
  items: v.array(
    v.object({
      timeOffId: v.id("timeOff"),
      /** Null = everyone, a public holiday. */
      member: v.union(v.object({ id: v.id("users"), name: v.string() }), v.null()),
      /** `off`: the caller may not know the kind. Masked again on a replay (convex/mcp/write.ts). */
      kind: v.union(timeOffKindValidator, v.literal("off")),
      name: v.union(v.string(), v.null()),
      startDate: v.string(),
      endDate: v.string(),
      /** How many working days it takes. */
      workingDays: v.number(),
      action: savedAction,
    }),
  ),
  hours: v.optional(planHoursValidator),
});

/** What changed on Today; the list itself is read when the call answers. */
export const saveTodayResultValidator = v.object({
  tool: v.literal("save_today"),
  date: v.string(),
  /** Whose Today, when it is not the caller's. */
  member: v.optional(v.object({ id: v.id("users"), name: v.string() })),
  items: v.array(
    v.object({
      ...namedTaskFields,
      action: v.union(
        v.literal("created"),
        v.literal("added"),
        v.literal("already_on_today"),
        v.literal("done"),
        v.literal("already_closed"),
        v.literal("reopened"),
        v.literal("already_open"),
        v.literal("removed"),
        v.literal("not_on_today"),
      ),
      /** done: sub-tasks that stay open. */
      openSubtasks: v.optional(v.number()),
      timer: closedTaskTimer,
      /** added: they were not on the task before, and are assigned to it now. */
      assigned: v.optional(v.boolean()),
      /** removed: they are planned for it on a later day too, and it is back then. */
      laterDaysStay: v.optional(v.boolean()),
    }),
  ),
  /** How many tasks `order` named. */
  ordered: v.optional(v.number()),
});

export const saveDailyNotesResultValidator = v.object({
  tool: v.literal("save_daily_notes"),
  noteId: v.id("dailyNotes"),
  date: v.string(),
  action: savedAction,
  /** Editor formatting markdown cannot carry, dropped by a replacement. */
  formattingRemoved: v.optional(v.array(v.string())),
  /** append: false over a note that had text: that text is gone (said, never silent). */
  replacedExisting: v.optional(v.boolean()),
});

export const markReadResultValidator = v.object({
  tool: v.literal("mark_read"),
  items: v.array(
    v.object({
      input: v.string(),
      type: v.union(v.literal("notification"), v.literal("task"), v.literal("comment"), v.literal("thread"), v.literal("inbox")),
      /** `ARLO-21 · Title` (task, comment — its task —, notification), a page's title or `inbox`. */
      label: v.string(),
      /** The task or page of the label. */
      taskId: v.optional(v.id("tasks")),
      docId: v.optional(v.id("docs")),
      action: v.union(v.literal("marked_read"), v.literal("already_read")),
      /** inbox: how many unread notifications were marked. */
      count: v.optional(v.number()),
      /** inbox: the per-call cap was reached, so unread items may remain. */
      more: v.optional(v.boolean()),
    }),
  ),
});

/**
 * A started upload (docs/prd-mcp.md §10): POST the bytes to `uploadUrl`
 * before `expiresAt`, then attach_file with `uploadId`.
 */
export const createUploadResultValidator = v.object({
  tool: v.literal("create_upload"),
  uploadId: v.string(),
  uploadUrl: v.string(),
  fileName: v.string(),
  contentType: v.string(),
  sizeBytes: v.number(),
  expiresAt: v.number(),
});

/** An attached file and where its text extraction stands (attachmentContents). */
export const attachFileResultValidator = v.object({
  tool: v.literal("attach_file"),
  target: v.object({
    type: v.union(v.literal("task"), v.literal("comment")),
    /** The task's key (the comment's task for a comment). */
    task: v.string(),
    title: v.string(),
    commentId: v.optional(v.id("comments")),
  }),
  /** The email the picture shows in: in the place it had in the words, or under them. */
  email: v.optional(v.object({ from: v.string(), at: v.number(), inText: v.boolean() })),
  file: v.object({ name: v.string(), sizeBytes: v.number(), mimeType: v.string() }),
  /** The attachments / commentAttachments row. */
  attachmentId: v.string(),
  /** Text extraction: pending (being read), done, unsupported or failed. */
  textStatus: v.union(v.literal("pending"), v.literal("done"), v.literal("unsupported"), v.literal("failed")),
});

/**
 * The Convex half of `invite_members` (docs/prd-mcp.md D-INVITE): the admin
 * check and the per-email verdicts. The Next.js route then sends every
 * `invite` item to Clerk; `orgId` and `inviterClerkUserId` come from the
 * verified token so the route never takes them from the client.
 */
export const inviteMembersResultValidator = v.object({
  tool: v.literal("invite_members"),
  orgId: v.string(),
  inviterClerkUserId: v.string(),
  items: v.array(
    v.object({
      email: v.string(),
      role: v.union(v.literal("admin"), v.literal("member")),
      /** `invite`: send the Clerk invitation; `already_member`: the email belongs to a member of this workspace. */
      status: v.union(v.literal("invite"), v.literal("already_member")),
    }),
  ),
});

/** Where a run of an agent stands after its `update_run` (docs/agents-build.md, Runs). */
export const updateRunResultValidator = v.object({
  tool: v.literal("update_run"),
  run: v.id("coworkerRuns"),
  /** `stopped`: somebody stopped it, and nothing was saved. The last two: it failed, and its task is closed since. */
  state: v.union(v.literal("working"), v.literal("asking"), v.literal("done"), v.literal("stopped"), v.literal("not_reached"), v.literal("stopped_responding")),
  /** The task's key, or the page's title with `docId`. Absent when it is gone. */
  on: v.optional(v.string()),
  docId: v.optional(v.id("docs")),
  /** The task's status now. */
  status: v.optional(v.string()),
  /** The comment that asks. */
  commentId: v.optional(v.union(v.id("comments"), v.id("docComments"))),
  notWoken,
});

export const mcpWriteResultValidator = v.union(
  saveTasksResultValidator,
  saveCommentsResultValidator,
  saveDocsResultValidator,
  saveEmailsResultValidator,
  saveSitemapResultValidator,
  saveWorkflowResultValidator,
  controlWorkflowResultValidator,
  deleteResultValidator,
  saveTimeEntriesResultValidator,
  timerResultValidator,
  saveClientsResultValidator,
  saveProjectsResultValidator,
  savePlanResultValidator,
  saveTodayResultValidator,
  saveTimeOffResultValidator,
  saveDailyNotesResultValidator,
  markReadResultValidator,
  createUploadResultValidator,
  attachFileResultValidator,
  inviteMembersResultValidator,
  updateRunResultValidator,
);

export type SaveTasksResult = Infer<typeof saveTasksResultValidator>;
export type SaveCommentsResult = Infer<typeof saveCommentsResultValidator>;
export type SaveDocsResult = Infer<typeof saveDocsResultValidator>;
export type SaveEmailsResult = Infer<typeof saveEmailsResultValidator>;
export type SaveSitemapResult = Infer<typeof saveSitemapResultValidator>;
export type SaveWorkflowResult = Infer<typeof saveWorkflowResultValidator>;
export type DeleteResult = Infer<typeof deleteResultValidator>;
export type SaveTimeEntriesResult = Infer<typeof saveTimeEntriesResultValidator>;
export type TimerResult = Infer<typeof timerResultValidator>;
export type SaveClientsResult = Infer<typeof saveClientsResultValidator>;
export type SaveProjectsResult = Infer<typeof saveProjectsResultValidator>;
export type SavePlanResult = Infer<typeof savePlanResultValidator>;
export type SaveTodayResult = Infer<typeof saveTodayResultValidator>;
export type SaveTimeOffResult = Infer<typeof saveTimeOffResultValidator>;
export type PlanHours = Infer<typeof planHoursValidator>;
export type SaveDailyNotesResult = Infer<typeof saveDailyNotesResultValidator>;
export type MarkReadResult = Infer<typeof markReadResultValidator>;
export type CreateUploadResult = Infer<typeof createUploadResultValidator>;
export type AttachFileResult = Infer<typeof attachFileResultValidator>;
export type InviteMembersResult = Infer<typeof inviteMembersResultValidator>;
export type UpdateRunResult = Infer<typeof updateRunResultValidator>;
export type McpWriteResult = Infer<typeof mcpWriteResultValidator>;
