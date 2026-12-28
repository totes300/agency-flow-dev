export const WORKFLOW_VIEWS = ["editor", "runs"] as const
export type WorkflowView = (typeof WORKFLOW_VIEWS)[number]

export const workflowHref = (id: string): string => `/workflows/${id}`
/** Its runs, opened at one of them. */
export const workflowRunsHref = (id: string, runId?: string): string => `/workflows/${id}?view=runs${runId ? `&run=${runId}` : ""}`
/** The emails that wait for somebody's OK. */
export const APPROVALS_HREF = "/workflows?tab=asking"
