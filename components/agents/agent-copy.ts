/** What the Agents screens say; pure, so the rules are unit-tested. */

type Role = "admin" | "member"

/** What an agent with this role can do, in one sentence. */
export function roleSummary(role: Role): string {
  return role === "admin"
    ? "Everything it can do today: all projects, clients, billing, rates and reports."
    : "What a member can do: the tasks it is on, without billing and rates."
}

export const roleLabel = (role: Role): string => (role === "admin" ? "Admin" : "Member")

type AgentState = { paused: boolean; connected: boolean; hasAddress: boolean }

/** The word on the right of its row. */
export function agentStatus({ paused, connected, hasAddress }: AgentState): string {
  if (!connected) return "No access"
  if (paused) return "Paused"
  return hasAddress ? "Ready" : "No wake-up address"
}

/** The same under its name, with what to do about it. */
export function agentStatusLine(state: AgentState, worksFor: string): string {
  if (!state.connected) return `Its app has no access. ${worksFor} can allow it again in Connected apps.`
  if (state.paused) return "Paused. Nothing wakes it."
  return state.hasAddress ? "Ready" : "Nothing can wake it yet. Add its wake-up address."
}

/** Host and path: what tells one address from another. */
export function shortAddress(url: string): string {
  try {
    const { host, pathname } = new URL(url)
    return host + (pathname === "/" ? "" : pathname)
  } catch {
    return url
  }
}
