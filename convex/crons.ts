import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// MCP idempotency keys are kept 24 h (docs/prd-mcp.md D23).
crons.interval("mcp idempotency cleanup", { hours: 1 }, internal.mcpIdempotency.cleanupExpired, {});

// MCP billing preview tokens commit for 10 minutes; rows are kept 24 h (docs/prd-mcp.md §9).
crons.interval("mcp billing preview cleanup", { hours: 1 }, internal.mcpBillingPreviews.cleanupExpired, {});

// MCP uploads (create_upload) attach within 24 h; rows and unattached blobs go after 25 h (docs/prd-mcp.md §10).
crons.interval("mcp upload cleanup", { hours: 1 }, internal.mcpFileUploads.cleanupExpired, {});

// App uploads (fileUploads.ts) attach within 24 h; rows and unattached blobs go after 25 h.
crons.interval("app upload cleanup", { hours: 1 }, internal.fileUploads.cleanupExpired, {});

// Webhook delivery attempts are kept 7 days (docs/prd-agent-first-backlog.md W6).
crons.interval("webhook delivery cleanup", { hours: 1 }, internal.webhooks.cleanupExpired, {});

// Retainer periods with nothing to invoice close by themselves (lib/billing/autoClose).
crons.interval("billing automatic close", { hours: 1 }, internal.billingAutoClose.run, {});

// Page edits are kept 30 days for editors that were offline (docs/maintenance.ts).
crons.interval("page edits cleanup", { hours: 6 }, internal.docs.maintenance.dropOldSteps, {});

// Deleted pages wait 30 days in Trash (docs/trash.ts).
crons.interval("trash cleanup", { hours: 1 }, internal.docs.trash.eraseOld, {});
// Deleted tasks too (tasks/trash.ts).
crons.interval("task trash cleanup", { hours: 1 }, internal.tasks.trash.eraseOld, {});

// Workflows that start at a set hour of their organization.
crons.cron("workflow clock", "*/15 * * * *", internal.workflows.clock.run, {});

// Workflows that start when something lasts or is late: 8 AM in each organization's timezone (docs/prd-workflows.md).
crons.cron("workflow morning check", "0 * * * *", internal.workflows.daily.run, {});

export default crons;
