import { describe, expect, it } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { agentCheck, assigneeNames, assigneeSummary, clearReason, KEEP_ONE, ONLY_ADMINS_REMOVE, peopleFirst, PERSON_STAYS, spokenReason, staysReason, toggledAssignees, withPerson } from "@/components/tasks/assignees"
import { mentionMatches, peopleWithoutAccess } from "@/components/tasks/mention-list"

const id = (s: string) => s as Id<"users">
const adam = { _id: id("adam"), name: "Adam Toth", isAgent: false }
const nora = { _id: id("nora"), name: "Nora Kiss", isAgent: false }
const csaba = { _id: id("csaba"), name: "Csaba Nagy", isAgent: false }
const grok = { _id: id("grok"), name: "Grok Bot", isAgent: true }
const helper = { _id: id("helper"), name: "Helper", isAgent: true }
const isAgent = agentCheck([adam, nora, csaba, grok, helper])
const admin = { me: adam._id, isAgent, isAdmin: true }
const member = { ...admin, isAdmin: false }

describe("order and names", () => {
  it("puts people before agents and keeps their order", () => {
    expect(peopleFirst([grok, nora, helper, adam])).toEqual([nora, adam, grok, helper])
    expect(peopleFirst([nora, adam])).toEqual([nora, adam])
  })
  it("names the agent as helping", () => {
    expect(assigneeSummary([grok, adam])).toBe("Adam, with Grok Bot")
    expect(assigneeSummary([adam, nora, csaba, grok])).toBe("Adam, Nora +1, with Grok Bot")
    expect(assigneeSummary([adam, grok, helper])).toBe("Adam, with Grok Bot and Helper")
    expect(assigneeSummary([grok])).toBe("Grok Bot")
    expect(assigneeNames([grok, adam, nora])).toBe("Adam Toth, Nora Kiss, with Grok Bot")
  })
  it("reads as before without agents", () => {
    expect(assigneeSummary([adam])).toBe("Adam")
    expect(assigneeSummary([adam, nora, csaba])).toBe("Adam, Nora +1")
    expect(assigneeNames([adam, nora])).toBe("Adam Toth, Nora Kiss")
  })
})

describe("a person always stays", () => {
  it("adds whoever assigns when only an agent is picked", () => {
    expect(toggledAssignees([], grok._id, admin)).toEqual(["adam", "grok"])
    expect(toggledAssignees([nora._id], grok._id, admin)).toEqual(["nora", "grok"])
    expect(withPerson([], adam._id, isAgent)).toEqual([])
    expect(withPerson([grok._id], undefined, isAgent)).toEqual(["grok"])
  })
  it("keeps the last person while an agent is there", () => {
    expect(staysReason([adam._id, grok._id], adam._id, admin)).toBe(PERSON_STAYS)
    expect(staysReason([adam._id, nora._id, grok._id], adam._id, admin)).toBeNull()
    expect(staysReason([adam._id], adam._id, admin)).toBeNull()
    expect(staysReason([adam._id, grok._id], grok._id, admin)).toBeNull()
  })
  it("lets a member take off themselves and agents, nobody else", () => {
    const ids = [adam._id, nora._id, grok._id]
    expect(staysReason(ids, grok._id, member)).toBeNull()
    expect(staysReason(ids, adam._id, member)).toBeNull()
    expect(staysReason(ids, nora._id, member)).toBe(ONLY_ADMINS_REMOVE)
    expect(staysReason(ids, csaba._id, member)).toBeNull()
    expect(clearReason(ids, member)).toBe(ONLY_ADMINS_REMOVE)
    expect(clearReason(ids, admin)).toBeNull()
  })
  it("answers a member as the server does when nobody else is left", () => {
    expect(staysReason([adam._id], adam._id, member)).toBe(KEEP_ONE)
    expect(staysReason([adam._id, grok._id], adam._id, member)).toBe(PERSON_STAYS)
    expect(clearReason([adam._id], member)).toBe(KEEP_ONE)
    expect(clearReason([adam._id, grok._id], member)).toBe(KEEP_ONE)
    // Reached through the parent: only agents on it.
    expect(clearReason([grok._id, helper._id], member)).toBeNull()
    expect(staysReason([grok._id], grok._id, member)).toBeNull()
  })
  it("says one reason out loud, and not the admins' rule", () => {
    expect(spokenReason([null, KEEP_ONE, PERSON_STAYS])).toBe(PERSON_STAYS)
    expect(spokenReason([KEEP_ONE, ONLY_ADMINS_REMOVE])).toBe(KEEP_ONE)
    expect(spokenReason([ONLY_ADMINS_REMOVE, null])).toBeNull()
  })
})

describe("the @ menu of a task", () => {
  const items = [grok, ...Array.from({ length: 8 }, (_, i) => ({ name: `Person ${i}`, isAgent: false }))].map((m) => ({ label: m.name, isAgent: m.isAgent }))
  it("lists people first and never hides the agents behind them", () => {
    expect(mentionMatches(items, "").map((i) => i.label)).toEqual(["Person 0", "Person 1", "Person 2", "Person 3", "Person 4", "Grok Bot"])
    expect(mentionMatches(items, "gro").map((i) => i.label)).toEqual(["Grok Bot"])
    expect(mentionMatches(items.slice(1), "")).toHaveLength(5)
  })
  it("finds a name without its accents, and with them", () => {
    const named = [{ label: "Nóra Kiss" }, { label: "Nora Bell" }]
    expect(mentionMatches(named, "nora")).toEqual(named)
    expect(mentionMatches(named, "NÓR")).toEqual(named)
  })
  it("puts the exact name before a longer one, so Enter picks who was typed", () => {
    const similar = [..."1234"].map((n) => ({ label: `Grok Bot (${n})`, isAgent: true }))
    expect(mentionMatches([...similar, { label: "Grok Bot", isAgent: true }], "grok bot").map((i) => i.label)).toEqual(["Grok Bot", "Grok Bot (1)", "Grok Bot (2)"])
  })
  it("offers to add people without access, never an agent", () => {
    const members = [{ ...adam, role: "admin" as const }, { ...nora, role: "member" as const }, { ...csaba, role: "member" as const }, { ...grok, role: "member" as const }]
    expect(peopleWithoutAccess(members, ["adam", "nora", "csaba", "grok"], ["csaba"]).map((m) => m._id)).toEqual(["nora"])
    expect(peopleWithoutAccess(members, ["grok"], [])).toEqual([])
  })
})
