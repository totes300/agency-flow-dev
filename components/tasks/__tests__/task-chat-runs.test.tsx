// Agents in the chat of a task: the runs beside the comments, the "Agent"
// mark, and that every answer lands in the thread of its question.

import { createRef } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { EditorView } from "@tiptap/pm/view"
import { getFunctionName } from "convex/server"
import { ConvexError } from "convex/values"
import { makeRun, ownAgent } from "@/components/agents/runs/__tests__/fixture"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { Id } from "@/convex/_generated/dataModel"
import type { RunView } from "@/convex/agents/runViews"
import { ActivityFeed } from "../activity-feed"
import { InlineCommentInput } from "../inline-comment-input"

vi.hoisted(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globalThis.IntersectionObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof IntersectionObserver
  Element.prototype.scrollIntoView ??= () => {}
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect ??= () => new DOMRect()
  document.elementFromPoint ??= () => null
})

const server = vi.hoisted(() => ({ data: {} as Record<string, unknown>, calls: vi.fn() }))
const toast = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn(), success: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(), useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/tasks" }))
vi.mock("convex/react", () => {
  const mutation = (ref: never) => async (args: unknown) => server.calls(getFunctionName(ref), args)
  return {
    useConvexAuth: () => ({ isAuthenticated: true }),
    useQuery: (ref: never, args: unknown) => {
      const data = args === "skip" ? undefined : server.data[getFunctionName(ref)]
      return typeof data === "function" ? data(args) : data
    },
    useQueries: (queries: Record<string, { query: never }>) => Object.fromEntries(Object.entries(queries).map(([key, { query }]) => [key, server.data[getFunctionName(query)]])),
    useMutation: mutation,
    useAction: mutation,
  }
})

const TASK = "t1" as Id<"tasks">
const words = (text: string, ...more: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }, ...more] }] })
const said = (_id: string, userId: string, text: string, more = {}) => ({ _id, userId, userName: userId === "bot" ? "Grok Bot" : "Ada Hill", content: words(text), createdAt: 1_000, isAgent: userId === "bot", ...more })
const asking = (over: Parameters<typeof makeRun>[0] = {}) =>
  makeRun({ state: "asking", needsMe: true, question: { commentId: "q", docCommentId: null, options: ["Feb 10", "Feb 12"] } as unknown as RunView["question"], ...over })
const created = () => server.calls.mock.calls.filter(([name]) => name === "comments:create").map(([, args]) => args)

beforeEach(() => {
  vi.clearAllMocks()
  server.calls.mockResolvedValue("new")
  server.data = {
    "users:current": { _id: "ada", name: "Ada Hill" },
    "activityLog:byTask": [], "comments:byTask": [], "comments:myLastSeen": 0, "comments:readReceipts": [],
    "commentReactions:byTask": {}, "commentAttachments:byTask": {}, "agents/runs:forTask": [],
    "workspaceRefs:get": { members: [] }, "tasks/queries:getDetail": { assigneeIds: ["ada"], parentTaskId: null },
  }
})
afterEach(cleanup)

const feed = (runs: RunView[] | Error | undefined, comments: unknown[] = []) => {
  server.data["agents/runs:forTask"] = runs
  server.data["comments:byTask"] = comments
  return render(<ActivityFeed taskId={TASK} scrollRef={createRef()} replyContext={null} />, { wrapper: TooltipProvider })
}

describe("the chat", () => {
  it("an option answers in the thread of the question", async () => {
    feed([asking()], [said("q", "bot", "Which day?"), said("z", "ada", "Something else")])
    fireEvent.click(screen.getByRole("button", { name: "Feb 12" }))
    await act(async () => {})
    expect(created()).toEqual([{ taskId: TASK, parentCommentId: "q", content: words("Feb 12") }])
  })

  it("stops, and tries again; a refusal is shown", async () => {
    feed([makeRun({ id: "going" }), makeRun({ id: "lost", state: "not_reached", canStop: false, canRetry: true, endedAt: 1 })])
    fireEvent.click(screen.getByRole("button", { name: "Stop: Grok Bot" }))
    await act(async () => {})
    expect(server.calls).toHaveBeenCalledWith("agents/runs:stop", { runId: "going" })
    server.calls.mockRejectedValueOnce(new ConvexError("Grok Bot is no longer on this task. Assign it again."))
    fireEvent.click(screen.getByRole("button", { name: "Try again: Grok Bot" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Grok Bot is no longer on this task. Assign it again."))
    expect(server.calls).toHaveBeenLastCalledWith("agents/runs:retry", { runId: "lost" })
  })

  it("shows a person's own agent without Stop", () => {
    feed([makeRun({ agent: ownAgent, canStop: false })])
    expect(screen.getByRole("status").textContent).toBe("Claude is working for Csaba")
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull()
  })

  it("marks what an agent wrote, and only that", () => {
    feed([], [said("a", "ada", "Hello", { viaName: "Claude" }), said("b", "bot", "Hi", { viaName: "Grok" })])
    expect(screen.getAllByText("Agent")).toHaveLength(1)
    expect(screen.getByText("via Claude")).toBeTruthy()
    expect(screen.queryByText("via Grok")).toBeNull()
  })

  it("says who wrote a comment again after the line of an agent", () => {
    const run = makeRun({ kind: "question", thread: { commentId: "a", docThreadId: null } as unknown as RunView["thread"] })
    const both = [said("a", "ada", "Is it there?"), said("b", "ada", "Another thing", { createdAt: 2_000 })]
    feed([run], both)
    expect(screen.getAllByText("Ada Hill")).toHaveLength(2)
    cleanup()
    feed([], both)
    expect(screen.getAllByText("Ada Hill")).toHaveLength(1)
  })

  it("works without the runs: loading shows none, a failure says so", () => {
    feed(undefined, [said("a", "ada", "Hello")])
    expect(screen.getByText("Hello")).toBeTruthy()
    expect(screen.queryByRole("status")).toBeNull()
    cleanup()
    feed(new Error("down"), [said("a", "ada", "Hello")])
    expect(screen.getByText("Hello")).toBeTruthy()
    expect(screen.getByText(/couldn't load/)).toBeTruthy()
  })

  it("says a question that is too far back to be loaded at the end, with its answers", async () => {
    server.data["agents/runs:needsMe"] = [{ ...asking(), detail: "Which day suits you?" }]
    feed([asking()], [said("z", "ada", "Something else")])
    expect(screen.getByText("Which day suits you?")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Feb 10" }))
    await waitFor(() => expect(created()).toEqual([{ taskId: TASK, parentCommentId: "q", content: words("Feb 10") }]))
  })

  it("an answer leaves the keyboard focus on the line of the run", async () => {
    const comments = [said("q", "bot", "Which day?")]
    const view = feed([asking()], comments)
    server.calls.mockImplementation(async () => {
      server.data["agents/runs:forTask"] = [makeRun()]
      view.rerender(<ActivityFeed taskId={TASK} scrollRef={createRef()} replyContext={null} />)
    })
    const option = screen.getByRole("button", { name: "Feb 12" })
    option.focus()
    fireEvent.click(option)
    await waitFor(() => expect(document.activeElement?.getAttribute("data-run-line")).toBe("r1"))
    expect(screen.queryByRole("button", { name: "Feb 12" })).toBeNull()
  })

  it("shows a run on a task where nothing was said yet", () => {
    feed([makeRun()])
    expect(screen.queryByText("No activity yet")).toBeNull()
    expect(screen.getByText("is working")).toBeTruthy()
  })
})

describe("editing a comment", () => {
  it("a refused edit keeps what was written", async () => {
    vi.stubEnv("NEXT_PUBLIC_CONVEX_URL", "https://a.convex.cloud")
    feed([], [said("a", "ada", "Hello")])
    fireEvent.pointerDown(screen.getByRole("button", { name: "Comment actions" }), { button: 0, ctrlKey: false })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Edit" }))
    await waitFor(() => expect(document.querySelector(".ProseMirror")).toBeTruthy(), { timeout: 5_000 })
    const { editor } = document.querySelector(".ProseMirror") as unknown as { editor: { commands: { setContent: (c: unknown, o: unknown) => void } } }
    act(() => editor.commands.setContent(words("Hello all of you"), { emitUpdate: true }))
    server.calls.mockRejectedValueOnce(new ConvexError("Too long."))
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Too long."))
    expect(document.querySelector(".ProseMirror")?.textContent).toBe("Hello all of you")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    await waitFor(() => expect(document.querySelector(".ProseMirror")).toBeNull())
  })
})

describe("the main composer", () => {
  async function composer(runs: RunView[], reply: { commentId: string; userName: string } | null = null) {
    server.data["agents/runs:forTask"] = runs
    const { container } = render(<InlineCommentInput taskId={TASK} replyContext={reply} onClearReply={vi.fn()} />)
    await waitFor(() => expect(container.querySelector(".ProseMirror")).toBeTruthy())
    const editor = (container.querySelector(".ProseMirror") as unknown as { editor: { commands: { setContent: (c: unknown, o: unknown) => void } } }).editor
    return async (content: unknown) => {
      act(() => editor.commands.setContent(content, { emitUpdate: true }))
      fireEvent.click(screen.getByRole("button", { name: "Send comment" }))
      await waitFor(() => expect(created()).toHaveLength(1))
      await act(async () => {})
      return created()[0].parentCommentId
    }
  }

  /** The composer while agents go on. */
  async function live(runs: RunView[]) {
    server.data["agents/runs:forTask"] = runs
    const ui = () => <InlineCommentInput taskId={TASK} replyContext={null} onClearReply={() => {}} />
    const view = render(ui())
    await waitFor(() => expect(view.container.querySelector(".ProseMirror")).toBeTruthy())
    const { editor } = view.container.querySelector(".ProseMirror") as unknown as { editor: { commands: { setContent: (c: unknown, o: unknown) => void }; getText: () => string } }
    return {
      container: view.container,
      text: () => editor.getText(),
      type: (text: string) => act(() => void editor.commands.setContent(text ? words(text) : null, { emitUpdate: true })),
      now: (next: RunView[] | Error) => {
        server.data["agents/runs:forTask"] = next
        view.rerender(ui())
      },
    }
  }

  it("answers the question that waits for me, without taking the focus", async () => {
    const send = await composer([asking()])
    expect(screen.getByText(/Answering Grok Bot/)).toBeTruthy()
    expect(document.activeElement).toBe(document.body)
    expect(await send(words("Feb 11 is better"))).toBe("q")
  })

  it("starts a new comment when I say so", async () => {
    const send = await composer([asking()])
    fireEvent.click(screen.getByRole("button", { name: "Write a new comment instead" }))
    expect(screen.queryByText(/Answering/)).toBeNull()
    expect(await send(words("By the way"))).toBeUndefined()
  })

  it("a comment I chose to reply to comes first", async () => {
    const send = await composer([asking()], { commentId: "z", userName: "Bob" })
    expect(await send(words("Yes"))).toBe("z")
  })

  it("leaves a question for somebody else alone", async () => {
    const send = await composer([asking({ needsMe: false })])
    expect(await send(words("Hello all"))).toBeUndefined()
  })

  describe("what a text is for is settled when it begins", () => {
    const from = (commentId: string, name: string) =>
      asking({ id: commentId, agent: { ...makeRun().agent, agentId: commentId, name } as RunView["agent"], question: { commentId, docCommentId: null, options: [] } as unknown as RunView["question"] })
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Send comment" }))
    const parent = async () => {
      await waitFor(() => expect(created()).toHaveLength(1))
      await act(async () => {})
      return created()[0].parentCommentId
    }

    it("another agent asks meanwhile: offered, never switched", async () => {
      const { type, now } = await live([from("A", "Grok Bot")])
      type("Feb 12")
      now([from("B", "Hermes"), from("A", "Grok Bot")])
      expect(screen.getByText(/Answering Grok Bot/)).toBeTruthy()
      expect(screen.getByText(/Hermes asks/)).toBeTruthy()
      press()
      expect(await parent()).toBe("A")
    })

    it("a question comes while I write something else: a new comment, unless I take it", async () => {
      const { type, now } = await live([])
      type("By the way")
      now([from("A", "Grok Bot")])
      expect(screen.queryByText(/Answering/)).toBeNull()
      press()
      expect(await parent()).toBeUndefined()

      cleanup()
      server.calls.mockClear()
      const again = await live([])
      again.type("Feb 12")
      again.now([from("A", "Grok Bot")])
      fireEvent.click(screen.getByRole("button", { name: "Answer it instead" }))
      expect(screen.getByText(/Answering Grok Bot/)).toBeTruthy()
      press()
      expect(await parent()).toBe("A")
    })

    it("the question goes away: said, the text stays, and only the next send posts it as a new comment", async () => {
      const { type, now, text } = await live([from("A", "Grok Bot")])
      type("Feb 12")
      now([makeRun({ id: "A" })])
      expect(screen.getByText(/Grok Bot no longer waits for this answer/)).toBeTruthy()
      press()
      await act(async () => {})
      expect(created()).toEqual([])
      expect(text()).toBe("Feb 12")
      expect(screen.getByText(/Send again to post it as a new comment/)).toBeTruthy()
      press()
      expect(await parent()).toBeUndefined()
    })

    it("a failure to load the runs is not taken for an answer", async () => {
      const { type, now } = await live([from("A", "Grok Bot")])
      type("Feb 12")
      now(new Error("down"))
      expect(screen.queryByText(/no longer waits/)).toBeNull()
      press()
      expect(await parent()).toBe("A")
    })

    it("cleared, it is open again; a draft that began as a new comment stays one", async () => {
      const { type, now } = await live([])
      type("By the way")
      now([from("A", "Grok Bot")])
      type("")
      expect(screen.getByText(/Answering Grok Bot/)).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: "Write a new comment instead" }))
      type("By the way")
      cleanup()
      await live([from("A", "Grok Bot")])
      expect(screen.queryByText(/Answering/)).toBeNull()
      expect(screen.getByRole("button", { name: "Answer it instead" })).toBeTruthy()
      press()
      expect(await parent()).toBeUndefined()
    })

    it("an answer in progress is still one after a look at another task, also when the question went away meanwhile", async () => {
      const first = await live([from("A", "Grok Bot")])
      first.type("Feb 12")
      cleanup()
      const { now } = await live([from("A", "Grok Bot")])
      expect(screen.getByText(/Answering Grok Bot/)).toBeTruthy()
      now([makeRun({ id: "A" })])
      expect(screen.getByText(/no longer waits for this answer/)).toBeTruthy()
      now([from("A", "Grok Bot")])
      press()
      expect(await parent()).toBe("A")
    })

    it("a file settles it too", async () => {
      const { container, now } = await live([])
      server.calls.mockImplementation(() => new Promise(() => {}))
      fireEvent.change(container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.txt")] } })
      now([from("A", "Grok Bot")])
      expect(screen.queryByText(/Answering/)).toBeNull()
      expect(screen.getByText(/Grok Bot asks/)).toBeTruthy()
    })
  })

  it("the placeholder names agents only where there are some", async () => {
    const { container } = await live([])
    const placeholder = () => container.querySelector("[data-placeholder]")?.getAttribute("data-placeholder")
    expect(placeholder()).toBe("Add a comment...")
    cleanup()
    server.data["workspaceRefs:get"] = { members: [{ _id: "bot", name: "Grok Bot", role: "member", isAgent: true }] }
    const other = await live([])
    expect(other.container.querySelector("[data-placeholder]")?.getAttribute("data-placeholder")).toBe("Comment, or @ to ask a person or an agent")
  })

  it.each([
    ["is on the parent", { assigneeIds: ["bot"] }, 0],
    ["is on neither", { assigneeIds: ["ada"] }, 1],
    ["cannot be told, the parent is closed to me", null, 0],
  ])("on a sub-task, an agent that %s", async (_name, parent, warnings) => {
    server.data["workspaceRefs:get"] = { members: [{ _id: "bot", name: "Grok Bot", role: "member", isAgent: true }] }
    server.data["tasks/queries:getDetail"] = ({ taskId }: { taskId: string }) => (taskId === "p" ? parent : { assigneeIds: ["ada"], parentTaskId: "p" })
    const send = await composer([])
    await send(words("Look ", { type: "mention", attrs: { id: "bot", label: "Grok Bot" } }))
    expect(toast.warning).toHaveBeenCalledTimes(warnings)
  })

  it("tagging an agent only posts the comment, and says when it cannot open the task", async () => {
    server.data["workspaceRefs:get"] = { members: [{ _id: "bot", name: "Grok Bot", role: "member", isAgent: true }] }
    const send = await composer([])
    await send(words("Look ", { type: "mention", attrs: { id: "bot", label: "Grok Bot" } }))
    expect(server.calls.mock.calls.map(([name]) => name)).not.toContain("tasks:update")
    expect(toast.warning).toHaveBeenCalledWith("Grok Bot cannot open this task, so your comment did not reach it. Assign it first.")
  })

  describe("sent while somebody goes on", () => {
    const doc = () => document.querySelector(".ProseMirror") as unknown as HTMLElement & { editor: { commands: { setContent: (c: unknown, o: unknown) => void; insertContent: (c: string) => void; focus: () => void }; getText: () => string } }
    const ready = () => waitFor(() => expect(doc()).toBeTruthy())
    const press = () => fireEvent.click(screen.getByRole("button", { name: "Send comment" }))
    /** The next comment waits until it is let go. */
    const hold = () => {
      let release!: (id: string) => void
      let refuse!: (err: Error) => void
      server.calls.mockImplementation((name: string) => (name === "comments:create" ? new Promise((yes, no) => { release = yes; refuse = no }) : Promise.resolve("new")))
      return { release: () => act(async () => release("new")), refuse: () => act(async () => refuse(new ConvexError("No access."))) }
    }

    it("another task's reply and scroll are left alone when a comment arrives after a switch", async () => {
      const on = { onClearReply: vi.fn(), onSent: vi.fn() }
      const view = render(<InlineCommentInput key="t1" taskId={TASK} replyContext={null} {...on} />)
      await ready()
      act(() => doc().editor.commands.setContent(words("Hi"), { emitUpdate: true }))
      const sending = hold()
      press()
      view.rerender(<InlineCommentInput key="t2" taskId={"t2" as Id<"tasks">} replyContext={{ commentId: "z", userName: "Bob" }} {...on} />)
      await sending.release()
      expect(on.onClearReply).not.toHaveBeenCalled()
      expect(on.onSent).not.toHaveBeenCalled()
      expect(server.calls).not.toHaveBeenCalledWith("commentAttachments:save", expect.anything())
    })

    it("a file goes with its comment, also after a switch", async () => {
      vi.stubGlobal("fetch", async () => ({ ok: true, json: async () => ({ storageId: "s1" }) }))
      const view = await live([])
      view.type("Look")
      fireEvent.change(view.container.querySelector("input[type=file]")!, { target: { files: [new File(["x"], "a.txt")] } })
      await waitFor(() => expect(screen.getByRole<HTMLButtonElement>("button", { name: "Send comment" }).disabled).toBe(false))
      const sending = hold()
      press()
      cleanup()
      await sending.release()
      vi.unstubAllGlobals()
      expect(server.calls).toHaveBeenCalledWith("commentAttachments:save", expect.objectContaining({ commentId: "new", fileId: "s1" }))
    })

    it("back on the task before it arrived, the text is not there to be sent twice; refused, it is", async () => {
      const first = await live([])
      first.type("Hi")
      const sending = hold()
      press()
      cleanup()
      expect((await live([])).text()).toBe("")
      await sending.refuse()
      cleanup()
      const back = await live([])
      expect(back.text()).toBe("Hi")
      back.type("")
    })

    it("while the runs load, an answer in progress is still one", async () => {
      const first = await live([asking()])
      first.type("Feb 12")
      cleanup()
      const { now } = await live(undefined as never)
      expect(screen.queryByText(/no longer waits/)).toBeNull()
      press()
      await waitFor(() => expect(created()).toHaveLength(1))
      expect(created()[0].parentCommentId).toBe("q")
      now([])
    })

    it("a change in the workspace keeps the field, and the menu knows who came", async () => {
      const view = await live([])
      view.type("Hel")
      const field = doc()
      server.data["workspaceRefs:get"] = { members: [{ _id: "bot", name: "Grok Bot", role: "member", isAgent: true }] }
      view.now([])
      await act(async () => {})
      expect(doc()).toBe(field)
      act(() => void field.editor.commands.insertContent(" @gr"))
      await waitFor(() => expect(screen.getByRole("option", { name: /Grok Bot/ })).toBeTruthy())
      view.type("")
    })

    it("an agent's name typed out in full is a mention, also when it is the last word", async () => {
      server.data["workspaceRefs:get"] = { members: [{ _id: "bot", name: "Grok Bot", role: "member", isAgent: true }] }
      const typeOut = (...pieces: string[]) => act(() => {
        const { view } = (doc() as unknown as { editor: { view: EditorView } }).editor
        for (const char of pieces.length > 1 ? pieces : pieces[0]) {
          const { from, to } = view.state.selection
          if (!view.someProp("handleTextInput", (handle) => handle(view, from, to, char, () => view.state.tr))) view.dispatch(view.state.tr.insertText(char, from, to))
        }
      })
      await live([])
      typeOut("Hey @Grok Bot can you")
      press()
      await waitFor(() => expect(created()).toHaveLength(1))
      expect(JSON.stringify(created()[0].content)).toContain('"id":"bot"')
      cleanup()
      server.calls.mockClear()
      await live([])
      typeOut("Hey ", "@Grok ", "Bot ", "can you")
      press()
      await waitFor(() => expect(created()).toHaveLength(1))
      expect(JSON.stringify(created()[0].content)).toContain('"id":"bot"')
      cleanup()
      server.calls.mockClear()
      await live([])
      typeOut("Over to @grok")
      await waitFor(() => expect(screen.getByRole("option", { name: /Grok Bot/ })).toBeTruthy())
      typeOut(" bot")
      expect(screen.getByRole("option", { name: /Grok Bot/ })).toBeTruthy()
      press()
      await waitFor(() => expect(created()).toHaveLength(1))
      expect(JSON.stringify(created()[0].content)).toContain('"id":"bot"')
    })

    it("nothing can be typed into a comment while it is being sent", async () => {
      const view = await live([])
      view.type("Hi")
      const sending = hold()
      press()
      await waitFor(() => expect(doc().getAttribute("contenteditable")).toBe("false"))
      await sending.refuse()
      expect(doc().getAttribute("contenteditable")).toBe("true")
      expect(view.text()).toBe("Hi")
      view.type("")
    })

    it("Enter sends when an @ names nobody", async () => {
      await live([])
      act(() => { doc().editor.commands.focus(); doc().editor.commands.insertContent("Meet @noon") })
      await act(async () => {})
      fireEvent.keyDown(doc(), { key: "Enter" })
      await waitFor(() => expect(created()).toHaveLength(1))
    })

    it("a typing sign that is refused says nothing", async () => {
      const lost = vi.fn()
      process.on("unhandledRejection", lost)
      server.calls.mockImplementation(async (name: string) => { if (name.startsWith("typingIndicators")) throw new ConvexError("Task not found") })
      const view = await live([])
      view.type("Hi")
      view.type("")
      cleanup()
      await new Promise((resolve) => setTimeout(resolve, 20))
      process.off("unhandledRejection", lost)
      expect(lost).not.toHaveBeenCalled()
    })
  })
})
