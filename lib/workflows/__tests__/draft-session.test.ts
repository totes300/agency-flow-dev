import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Definition } from "@/convex/workflows/model"
import { createDraftSession, type ServerDraft } from "@/lib/workflows/draft-session"

const withSteps = (...ids: string[]): Definition => ({ trigger: null, steps: ids.map((id) => ({ id, parentId: null, branch: null, type: "stop" })) })

/** The rules of `workflows.update`, and a push to every open tab before the answer, as Convex does it. */
function fakeServer() {
  let row: ServerDraft = { name: "Late task", draft: withSteps(), revision: 0 }
  let isDown = false
  const tabs: ReturnType<typeof createDraftSession>[] = []
  const update = vi.fn(async ({ name, draft }: Parameters<Parameters<typeof createDraftSession>[1]>[0]) => {
    await Promise.resolve()
    if (isDown) throw new Error("offline")
    if (draft && draft.revision !== row.revision) throw new Error("This workflow was changed somewhere else.")
    row = { name: name ?? row.name, draft: draft?.definition ?? row.draft, revision: row.revision + (draft ? 1 : 0) }
    tabs.forEach((tab) => tab.receive(row))
    return { revision: row.revision }
  })
  const open = () => {
    const tab = createDraftSession(row, update)
    tabs.push(tab)
    return tab
  }
  return { update, open, row: () => row, setDown: (down: boolean) => void (isDown = down) }
}

const shown = (tab: ReturnType<typeof createDraftSession>) => tab.getState().history.present
const status = (tab: ReturnType<typeof createDraftSession>) => tab.getState().save.status

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe("one tab", () => {
  it("sends only what changed, with the revision it was made from", async () => {
    const server = fakeServer()
    const tab = server.open()
    tab.rename("Very late")
    expect(await tab.flush()).toBe(0)
    expect(server.update).toHaveBeenLastCalledWith({ name: "Very late" })
    tab.change(withSteps("a"))
    expect(await tab.flush()).toBe(1)
    expect(server.update).toHaveBeenLastCalledWith({ draft: { definition: withSteps("a"), revision: 0 } })
    tab.change(withSteps("a", "b"))
    expect(await tab.flush()).toBe(2)
    expect(server.update).toHaveBeenLastCalledWith({ draft: { definition: withSteps("a", "b"), revision: 1 } })
  })

  it("sends nothing when the change was undone before the save, or the name is empty", async () => {
    const server = fakeServer()
    const tab = server.open()
    tab.change(withSteps("a"))
    tab.undo()
    tab.rename("  ")
    expect(await tab.flush()).toBe(0)
    expect(server.update).not.toHaveBeenCalled()
  })

  it("keeps its undo after its own saves come back", async () => {
    const tab = fakeServer().open()
    tab.change(withSteps("a"))
    await tab.flush()
    tab.undo()
    expect(shown(tab).definition).toEqual(withSteps())
  })

  it("tries again after a failure that is no conflict", async () => {
    const server = fakeServer()
    const tab = server.open()
    server.setDown(true)
    tab.change(withSteps("a"))
    expect(await tab.flush()).toBeNull()
    expect(status(tab)).toBe("failed")
    server.setDown(false)
    expect(await tab.flush()).toBe(1)
    expect(status(tab)).toBe("saved")
  })
})

describe("two tabs", () => {
  it("a new name in one and a new step in the other both stay", async () => {
    const server = fakeServer()
    const [a, b] = [server.open(), server.open()]
    a.rename("Very late")
    await a.flush()
    expect(shown(b).name).toBe("Very late")
    b.change(withSteps("a"))
    await b.flush()
    expect(server.row()).toEqual({ name: "Very late", draft: withSteps("a"), revision: 1 })
  })

  it("an undo does not bring back the name from before the other tab changed it", async () => {
    const server = fakeServer()
    const [a, b] = [server.open(), server.open()]
    b.change(withSteps("a"))
    await b.flush()
    a.rename("Very late")
    await a.flush()
    b.undo()
    await b.flush()
    expect(server.row()).toMatchObject({ name: "Very late", draft: withSteps() })
  })

  it("a tab without changes takes the other one's draft and goes on from it", async () => {
    const server = fakeServer()
    const [a, b] = [server.open(), server.open()]
    a.change(withSteps("a"))
    await a.flush()
    expect(shown(b).definition).toEqual(withSteps("a"))
    b.change(withSteps("a", "b"))
    expect(await b.flush()).toBe(2)
    expect(shown(a).definition).toEqual(withSteps("a", "b"))
  })

  it("a draft that was replaced right after its save has no revision to publish", async () => {
    const first: ServerDraft = { name: "Late task", draft: withSteps(), revision: 0 }
    const tab = createDraftSession(first, async () => {
      // Saved, but another tab saved on top of it before this answer is here.
      tab.receive({ ...first, draft: withSteps("z"), revision: 2 })
      return { revision: 1 }
    })
    tab.change(withSteps("a"))
    expect(await tab.flush()).toBeNull()
    expect(shown(tab).definition).toEqual(withSteps("z"))
  })

  it("a conflict keeps what is on the screen, stops saving and ends with a reload", async () => {
    const server = fakeServer()
    const [a, b] = [server.open(), server.open()]
    b.change(withSteps("b"))
    a.change(withSteps("a"))
    await a.flush()
    expect(shown(b).definition).toEqual(withSteps("b"))
    expect(await b.flush()).toBeNull()
    expect(status(b)).toBe("conflict")

    const calls = server.update.mock.calls.length
    b.change(withSteps("b", "c"))
    b.rename("Mine")
    await vi.advanceTimersByTimeAsync(5000)
    expect(await b.flush()).toBeNull()
    expect(server.update).toHaveBeenCalledTimes(calls)
    expect(shown(b)).toEqual({ name: "Mine", definition: withSteps("b", "c") })

    b.reload()
    expect(status(b)).toBe("saved")
    expect(shown(b)).toEqual({ name: "Late task", definition: withSteps("a") })
    b.change(withSteps("a", "b"))
    expect(await b.flush()).toBe(2)
  })

  it("a new name saved behind the other tab's draft does not hide the conflict", async () => {
    const server = fakeServer()
    const row = server.row()
    const [a, b] = [server.open(), createDraftSession(row, server.update)]
    a.change(withSteps("a"))
    await a.flush()
    // The push has not reached b yet.
    b.rename("Mine")
    expect(await b.flush()).toBe(0)
    b.change(withSteps("b"))
    expect(await b.flush()).toBeNull()
    b.receive(server.row())
    expect(status(b)).toBe("conflict")
    expect(server.row().draft).toEqual(withSteps("a"))
  })

  it("undoing the change ends a conflict", async () => {
    const server = fakeServer()
    const [a, b] = [server.open(), server.open()]
    b.change(withSteps("b"))
    a.change(withSteps("a"))
    await a.flush()
    await b.flush()
    b.undo()
    await vi.advanceTimersByTimeAsync(1000)
    expect(status(b)).toBe("saved")
    expect(shown(b).definition).toEqual(withSteps("a"))
  })
})
