import { useState } from "react"
import { act, cleanup, fireEvent, render, renderHook, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { PropertyMenu } from "@/components/task-view/property-menus"
import { indexRefs, type TaskRowDTO } from "@/components/task-view/row-model"
import { KEEP_ONE, ONLY_ADMINS_REMOVE, peopleFirst, PERSON_STAYS } from "@/components/tasks/assignees"
import { AssigneePicker } from "@/components/tasks/task-property-pickers"
import { useMentionAccessGuard } from "@/components/tasks/use-mention-access-guard"

// jsdom has neither, and cmdk needs both.
vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView ??= () => {}
})

const server = vi.hoisted(() => ({ members: [] as unknown[], assigneeIds: [] as string[] }))
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({ isAuthenticated: true }),
  useMutation: () => vi.fn(),
  // One stub answers both: the task's detail and the workspace's members.
  useQuery: () => ({ assigneeIds: server.assigneeIds, members: server.members }),
}))

const id = (s: string) => s as Id<"users">
const person = (name: string, role: "admin" | "member", isAgent = false) => ({ _id: id(name.split(" ")[0].toLowerCase()), name, email: null, imageUrl: null, role, isAgent })
const adam = person("Adam Toth", "admin")
const nora = person("Nora Kiss", "member")
const grok = person("Grok Bot", "member", true)

const rows = () => screen.getAllByRole("option").map((o) => o.querySelector(".truncate")?.textContent)
const row = (name: string) => screen.getByRole("option", { name: new RegExp(name) })
const disabled = (name: string) => row(name).getAttribute("aria-disabled") === "true"

afterEach(cleanup)

describe("the assignee menu of a task", () => {
  const toggleAssignee = vi.fn()
  const open = (members: (typeof adam)[], me: Id<"users">, assigneeIds: Id<"users">[]) => {
    const index = indexRefs({ me, members, statuses: [], labels: [], projects: [], clients: [], workCategories: [], orgTaskKey: null })
    const task = { _id: "t", assigneeIds } as unknown as TaskRowDTO
    render(
      <PropertyMenu
        request={{ kind: "assignee", taskIds: [task._id], anchor: document.body }}
        tasks={[task]}
        index={index}
        actions={{ toggleAssignee } as never}
        onClose={() => {}}
      />,
    )
  }
  beforeEach(() => toggleAssignee.mockClear())

  it("is one plain list without agents", () => {
    open([nora, adam], adam._id, [nora._id])
    expect(rows()).toEqual(["No assignee", "Adam Toth (you)", "Nora Kiss"])
    expect(screen.queryByText("People")).toBeNull()
    expect(screen.queryByText("Agents")).toBeNull()
  })

  it("lists agents under the people", () => {
    open([grok, nora, adam], adam._id, [])
    expect(rows()).toEqual(["No assignee", "Adam Toth (you)", "Nora Kiss", "Grok Bot"])
    expect(screen.getByText("People")).toBeTruthy()
    expect(screen.getByText("Agents")).toBeTruthy()
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "grok" } })
    expect(rows()).toEqual(["Grok Bot"])
  })

  it("keeps the last person, by mouse and by number, and says why", () => {
    open([adam, grok], adam._id, [adam._id, grok._id])
    expect(disabled("Adam Toth")).toBe(true)
    const note = screen.getByText(PERSON_STAYS)
    expect(screen.getByRole("combobox").getAttribute("aria-describedby")).toBe(note.id)
    fireEvent.click(row("Adam Toth"))
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "1" })
    expect(toggleAssignee).not.toHaveBeenCalled()
    fireEvent.click(row("Grok Bot"))
    expect(toggleAssignee.mock.calls[0][1]).toBe(grok._id)
  })

  it("lets a member take an agent off, and nobody else", () => {
    open([adam, nora, grok], nora._id, [adam._id, nora._id, grok._id])
    expect(disabled("Adam Toth")).toBe(true)
    expect(disabled("No assignee")).toBe(true)
    expect(disabled("Nora Kiss")).toBe(false)
    expect(disabled("Grok Bot")).toBe(false)
    // Read out on the row, not a line under the list.
    expect(row("Adam Toth").textContent).toContain(ONLY_ADMINS_REMOVE)
    expect(screen.queryByText(ONLY_ADMINS_REMOVE)).toBeNull()
    expect(screen.getByRole("combobox").hasAttribute("aria-describedby")).toBe(false)
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "3" })
    expect(toggleAssignee.mock.calls[0][1]).toBe(grok._id)
  })

  it("tells a member who is alone on the task why they stay", () => {
    open([adam, nora, grok], nora._id, [nora._id])
    expect(disabled("Nora Kiss")).toBe(true)
    expect(disabled("No assignee")).toBe(true)
    expect(screen.getByText(KEEP_ONE)).toBeTruthy()
  })

  it("lets a member clear a task that only has agents", () => {
    open([adam, nora, grok], nora._id, [grok._id])
    fireEvent.click(row("No assignee"))
    expect(toggleAssignee.mock.calls[0][1]).toBeNull()
  })
})

describe("the assignee picker of a new task", () => {
  function Form({ members }: { members: (typeof adam)[] }) {
    const [value, setValue] = useState<Id<"users">[]>([])
    return <AssigneePicker members={members} value={value} onChange={setValue} selected={peopleFirst(members.filter((m) => value.includes(m._id)))} me={adam._id} />
  }

  it("adds me when I pick only an agent, and keeps me while it is there", () => {
    render(<Form members={[grok, adam, nora]} />)
    const trigger = screen.getByRole("button", { name: "Assignee" })
    fireEvent.click(trigger)
    expect(rows()).toEqual(["Adam Toth", "Nora Kiss", "Grok Bot"])
    fireEvent.click(row("Grok Bot"))
    expect(within(trigger).getByText("Adam, with Grok Bot")).toBeTruthy()
    expect(disabled("Adam Toth")).toBe(true)
    fireEvent.click(row("Nora Kiss"))
    expect(disabled("Adam Toth")).toBe(false)
  })

  it("has no headings without agents", () => {
    render(<Form members={[adam, nora]} />)
    fireEvent.click(screen.getByRole("button", { name: "Assignee" }))
    expect(rows()).toEqual(["Adam Toth", "Nora Kiss"])
    expect(screen.queryByText("People")).toBeNull()
  })
})

describe("the mention access guard", () => {
  const mention = (who: string) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "mention", attrs: { id: who } }] }] })
  it("lets a comment that tags an agent through, and stops for a person", () => {
    server.members = [adam, nora, grok]
    server.assigneeIds = [adam._id]
    const { result } = renderHook(() => useMentionAccessGuard("t" as Id<"tasks">))
    expect(result.current.guardMentionAccess(mention("grok"), () => {})).toBe(true)
    act(() => expect(result.current.guardMentionAccess(mention("nora"), () => {})).toBe(false))
  })

  it("adding the person keeps the mention in the description, cancelling takes it out", async () => {
    server.members = [adam, nora]
    server.assigneeIds = [adam._id]
    const removeMention = vi.fn()
    function Editor() {
      const { guardMentionInsert, renderMentionAccessDialog } = useMentionAccessGuard("t" as Id<"tasks">)
      return <><button onClick={() => guardMentionInsert(nora, removeMention)}>Tag</button>{renderMentionAccessDialog()}</>
    }
    render(<Editor />)
    fireEvent.click(screen.getByText("Tag"))
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /^Hozzáadás/ })))
    expect(removeMention).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Tag"))
    fireEvent.click(screen.getByRole("button", { name: /eltávolítása/ }))
    expect(removeMention).toHaveBeenCalledTimes(1)
  })
})
