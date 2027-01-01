/**
 * Where the rows of a deleted task wait: each workspace has a Trash of its own,
 * kept apart the way two workspaces are. Every read and write of the app goes
 * by `orgId` (docs/security/tenancy.md), so what is in there is in no list,
 * search, report, plan, bill or agent's answer, and nobody can open or change
 * it, without one of those places knowing about Trash. Only convex/tasks/trash.ts
 * and tasks/write.ts name it.
 */
export const trashOf = (orgId: string): string => `trash:${orgId}`;
