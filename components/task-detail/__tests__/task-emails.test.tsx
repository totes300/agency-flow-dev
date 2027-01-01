import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Id } from "@/convex/_generated/dataModel"
import { TaskEmailRows } from "@/components/task-detail/task-email-rows"
import { TaskEmailsTab } from "@/components/task-detail/task-emails-tab"
import type { TaskThread } from "@/components/task-detail/use-task-threads"
import { TooltipProvider } from "@/components/ui/tooltip"

/** The answers of the backend by function name; undefined is still loading. */
const { backend } = vi.hoisted(() => ({
  backend: { thread: {} as Record<string, unknown>, text: {} as Record<string, unknown>, texts: {} as Record<string, unknown[]>, find: {} as Record<string, unknown>, asked: [] as string[], dialog: vi.fn(), drawn: 0 },
}))

vi.mock("convex/react", async (original) => {
  const { useState } = await import("react")
  return {
    ...(await original<object>()),
    useConvexAuth: () => ({ isAuthenticated: true }),
    usePaginatedQuery: (_: never, { docId }: { docId: string }, { initialNumItems }: { initialNumItems: number }) => {
      const [count, setCount] = useState(initialNumItems)
      const all = backend.texts[docId] ?? []
      return { results: all.slice(0, count), status: count < all.length ? "CanLoadMore" : "Exhausted", loadMore: (more: number) => setCount(count + more) }
    },
  }
})
vi.mock("@/lib/hooks/use-optional-query", async () => {
  const { getFunctionName } = await import("convex/server")
  return {
    useOptionalQuery: (query: never, args: "skip" | { docId?: string; messageId?: string; text?: string }) => {
      if (args === "skip") return { data: undefined, error: null }
      const [name, key] = [getFunctionName(query).split(":")[1], args.docId ?? args.messageId ?? args.text ?? ""]
      backend.asked.push(`${name} ${key}`)
      return { data: (backend[name as "thread"] ?? {})[key], error: null }
    },
  }
})
vi.mock("@/components/tasks/task-form-modal", () => ({ TaskFormModal: (props: { open: boolean; defaults: unknown }) => (props.open ? (backend.dialog(props.defaults), <div role="dialog" />) : null) }))
vi.mock("next/dynamic", async () => {
  const { TaskFormModal } = await import("@/components/tasks/task-form-modal")
  return { default: () => TaskFormModal }
})

vi.mock("@/components/user-avatar", () => ({ UserAvatar: () => (backend.drawn++, null) }))

class NoObserver {
  observe() {}
  disconnect() {}
}

const DAY = 86_400_000
const TASK = "task" as Id<"tasks">
const words = (text: string, quoted = false) => ({ type: "words", quoted, content: JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] }) })
const at = (i: number) => new Date(2026, 5, 1, 8).getTime() + i * DAY
const email = (docId: string, i: number, tasks: object[] = []) => ({ id: `${docId}${i}`, name: i % 2 ? "Nora Field" : "Adam Toth", to: "Bo Lind <bo@bakery.test>", at: at(i), snippet: `Start of ${docId}${i}`, ours: i % 2 === 0, tasks })

/** A thread of `count` emails that the task meets at `target`. */
function thread(docId: string, count: number, target: number, more: Partial<TaskThread> = {}): TaskThread {
  const emails = Array.from({ length: count }, (_, i) => email(docId, i + 1))
  backend.thread[docId] = { docId, emails }
  backend.texts[docId] = emails.map(({ id, name, to, at }) => ({ id, name, to, at, ours: false, parts: [words(`Words of ${id}`)] }))
  for (const { id } of emails) backend.text[id] = [words(`Words of ${id}`)]
  const { id: messageId, name, to, snippet, at: focusAt } = emails[target - 1]
  return { docId: docId as Id<"docs">, subject: `Subject ${docId}`, count, writers: [{ name: "Nora Field", ours: false }, { name: "Adam Toth", ours: true }], lastAt: at(count), snippet: "", focus: { messageId: messageId as Id<"docMessages">, name, to, at: focusAt, snippet, named: true }, quote: null, ...more }
}
const arrive = (docId: string) => {
  const { emails } = backend.thread[docId] as { emails: unknown[] }
  const news = email(docId, emails.length + 1)
  backend.thread[docId] = { docId, emails: [...emails, news] }
  backend.text[news.id] = [words(`Words of ${news.id}`)]
}

const tab = (threads: TaskThread[] | undefined, more: Partial<Parameters<typeof TaskEmailsTab>[0]> = {}) => <TaskEmailsTab key={more.taskId ?? TASK} taskId={TASK} projectId={null} threads={threads} count={threads?.length ?? 1} linked={null} onOpenTask={undefined} {...more} />
/** What stands on the screen, in order: emails by their number, an open one with "*", gaps as "+n". */
const shown = () =>
  [...document.querySelectorAll<HTMLElement>("[data-mail], button")].filter((el) => !el.closest("[hidden]")).flatMap((el) => {
    const id = el.dataset.mail
    if (id) return `${id}${el.querySelector("[data-mail-words]") ? "*" : ""}`
    const gap = /^(\d+) more email/.exec(el.textContent ?? "")
    return gap ? `+${gap[1]}` : []
  })
const row = (id: string) => within(document.querySelector<HTMLElement>(`[data-mail="${id}"]`)!).getAllByRole("button")[0]
const field = () => screen.getByRole("textbox", { name: "Find in these emails" })
const type = (text: string) => {
  fireEvent.change(field(), { target: { value: text } })
  act(() => void vi.advanceTimersByTime(300))
}
const said = () => document.querySelector('[aria-live="polite"]')?.textContent
const hit = (messageId: string) => ({ messageId, name: "Nora Field", at: at(1), line: "The brown boxes", start: 4, end: 9 })

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal("IntersectionObserver", NoObserver)
  Object.assign(backend, { thread: {}, text: {}, texts: {}, find: {}, asked: [] })
  backend.dialog.mockClear()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe("the emails on the Overview", () => {
  const show = (threads: TaskThread[] | undefined, count = 1) => render(<TaskEmailRows taskId={TASK} projectId={null} threads={threads} count={count} onOpenTask={undefined} />)

  it("are one closed row that asks for nothing until it is opened there", () => {
    show([thread("a", 50, 30, { quote: "The button is too dark." })])
    const line = screen.getByRole("button", { name: /Subject a/ })
    expect(line.textContent).toContain("Nora, Adam50")
    expect(line.textContent).toContain("The button is too dark.")
    expect(line.textContent?.match(/\b(Jun|Jul) \d+/g)).toEqual(["Jul 21"]) // the last email's date, and no other
    expect(line.getAttribute("aria-expanded")).toBe("false")
    expect(backend.asked).toEqual([])
    fireEvent.click(line)
    expect(shown()).toEqual(["a1", "+26", "a28", "a29", "a30*", "a31", "+18", "a50"])
    expect(backend.asked.filter((one) => one.startsWith("text ")).every((one) => one === "text a30")).toBe(true)
    fireEvent.click(line)
    expect(shown()).toEqual([])
  })

  it("leave no trace for whoever may open none of them", () => {
    const { container } = show([], 1)
    expect(container.innerHTML).toBe("")
    cleanup()
    expect(show(undefined, 0).container.innerHTML).toBe("")
  })

  it("keep their room while they load", () => {
    show(undefined, 2)
    expect(screen.getByRole("status", { name: "Loading emails" }).children).toHaveLength(2)
  })
})

describe("a thread in the Emails tab", () => {
  it("opens and closes its emails, more than one at a time", () => {
    render(tab([thread("a", 5, 5)]))
    expect(shown()).toEqual(["a1", "+1", "a3", "a4", "a5*"])
    fireEvent.click(row("a3"))
    expect(row("a3").getAttribute("aria-expanded")).toBe("true")
    expect(shown()).toEqual(["a1", "+1", "a3*", "a4", "a5*"])
    fireEvent.click(row("a5"))
    expect(shown()).toEqual(["a1", "+1", "a3*", "a4", "a5"])
  })

  it("reveals all of a gap at once, with the focus on what was next to it", () => {
    render(tab([thread("a", 9, 9)]))
    fireEvent.click(screen.getByRole("button", { name: "5 more emails" }))
    expect(shown()).toEqual(["a1", "a2", "a3", "a4", "a5", "a6", "a7", "a8", "a9*"])
    expect(document.activeElement).toBe(row("a6"))
  })

  it("takes an email that comes in as one more closed row, and moves nothing", () => {
    const threads = [thread("a", 50, 30)]
    const { rerender } = render(tab(threads))
    fireEvent.click(row("a31"))
    arrive("a")
    // The task is about the new one now, too.
    rerender(tab([{ ...threads[0], count: 51, lastAt: at(51), focus: { ...threads[0].focus!, messageId: "a51" as Id<"docMessages"> } }]))
    expect(shown()).toEqual(["a1", "+26", "a28", "a29", "a30*", "a31*", "+18", "a50", "a51"])
  })

  it("keeps the order of the threads when one of them gets news", () => {
    const [a, b] = [thread("a", 3, 3), thread("b", 2, 2)]
    const { rerender } = render(tab([b, a]))
    const order = () => screen.getAllByRole("button", { name: /Subject/ }).map((el) => /Subject \w/.exec(el.textContent!)![0])
    expect(order()).toEqual(["Subject a", "Subject b"])
    rerender(tab([a, { ...b, lastAt: at(90) }]))
    expect(order()).toEqual(["Subject a", "Subject b"])
  })

  it("starts anew on another task", () => {
    const { rerender } = render(tab([thread("a", 5, 5)]))
    fireEvent.click(row("a1"))
    type("brown")
    rerender(tab([thread("a", 5, 2)], { taskId: "other" as Id<"tasks"> }))
    expect(shown()).toEqual(["a1", "a2*", "a3", "+1", "a5"])
    expect((field() as HTMLInputElement).value).toBe("")
  })

  it("names the other tasks of an email, not this one", () => {
    const threads = [thread("a", 2, 2)]
    backend.thread.a = { docId: "a", emails: [email("a", 1, [{ taskId: "x", key: "BAKE-9" }, { taskId: TASK, key: "BAKE-24" }]), email("a", 2)] }
    const onOpenTask = vi.fn()
    render(tab(threads, { onOpenTask }))
    expect(screen.queryByText("BAKE-24")).toBeNull()
    fireEvent.click(screen.getByRole("link", { name: "Open task BAKE-9" }))
    expect(onOpenTask).toHaveBeenCalledWith("x")
  })

  it("opens at the email a link leads to", () => {
    render(tab([thread("a", 50, 50), thread("b", 3, 3)], { linked: { docId: "a" as Id<"docs">, messageId: "a10" as Id<"docMessages"> } }))
    expect(shown()).toEqual(["a1", "+6", "a8", "a9", "a10*", "a11", "+38", "a50"])
  })
})

describe("finding in the emails", () => {
  const two = () => {
    backend.find.brown = { total: 3, incomplete: false, threads: [{ docId: "a", subject: "Subject a", hits: [hit("a2"), hit("a30")] }, { docId: "b", subject: "Subject b", hits: [hit("b1")] }] }
    render(tab([thread("a", 50, 50), thread("b", 3, 3)]))
    backend.text.a2 = [words("The brown boxes")]
  }

  it("waits for two letters and for a pause", () => {
    two()
    type("b")
    fireEvent.change(field(), { target: { value: "brown" } })
    expect(backend.asked.some((one) => one.startsWith("find"))).toBe(false)
    act(() => void vi.advanceTimersByTime(300))
    expect(backend.asked).toContain("find brown")
  })

  it("lists the hits in place of the threads, under their subjects", () => {
    two()
    type("brown")
    expect(said()).toBe("3 emails")
    expect(screen.getAllByRole("heading").map((el) => el.textContent)).toEqual(["Subject a", "Subject b"])
    expect(shown()).toEqual([])
    expect(screen.queryByRole("button", { name: "Next email" })).toBeNull()
  })

  it("steps with the arrows and Enter, around the end, and Esc clears", () => {
    two()
    type("brown")
    fireEvent.click(screen.getAllByRole("button", { name: /The brown boxes/ })[0])
    expect(said()).toBe("1 of 3")
    expect(shown()).toEqual(["a1", "a2*", "a3", "+46", "a50"])
    expect([...document.querySelectorAll("[data-mail-words] mark")].map((el) => el.textContent)).toEqual(["brown"])
    fireEvent.click(screen.getByRole("button", { name: "Next email" }))
    expect(shown()).toContain("a30*")
    fireEvent.keyDown(field(), { key: "Enter" })
    expect([said(), shown()]).toEqual(["3 of 3", ["b1*", "b2", "b3"]])
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(said()).toBe("1 of 3")
    fireEvent.keyDown(field(), { key: "Enter", shiftKey: true })
    expect(said()).toBe("3 of 3")

    const closePanel = vi.fn()
    document.addEventListener("keydown", closePanel)
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(closePanel).not.toHaveBeenCalled()
    expect([(field() as HTMLInputElement).value, said(), shown()]).toEqual(["", "", ["b1*", "b2", "b3"]])
    fireEvent.keyDown(field(), { key: "Escape" })
    expect(closePanel).toHaveBeenCalledTimes(1)
    document.removeEventListener("keydown", closePanel)
  })

  it("puts the focus on the email of the picked hit, and leaves it in the field for whoever steps from there", () => {
    two()
    type("brown")
    fireEvent.click(screen.getAllByRole("button", { name: /The brown boxes/ })[0])
    expect(document.activeElement).toBe(row("a2"))
    field().focus()
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(shown()).toContain("a30*")
    expect(document.activeElement).toBe(field())
  })

  it("never shows what other words found, nor how many", () => {
    two()
    type("brown")
    fireEvent.change(field(), { target: { value: "browni" } })
    expect(said()).toBe("")
    expect(screen.queryByRole("button", { name: /The brown boxes/ })).toBeNull()
    expect(screen.getByRole("status", { name: "Searching" })).toBeTruthy()
    expect(shown()).toEqual([])
    // Enter waits for the hits of these words.
    fireEvent.keyDown(field(), { key: "Enter" })
    expect([said(), shown()]).toEqual(["", []])
  })

  it("Enter right after typing goes to the first hit as soon as it is known", () => {
    const threads = [thread("a", 5, 5)]
    const { rerender } = render(tab(threads))
    fireEvent.change(field(), { target: { value: "brown" } })
    fireEvent.keyDown(field(), { key: "Enter" })
    expect([said(), shown()]).toEqual(["", ["a1", "+1", "a3", "a4", "a5*"]])
    backend.find.brown = { total: 1, incomplete: false, threads: [{ docId: "a", subject: "", hits: [hit("a2")] }] }
    rerender(tab([...threads]))
    expect([said(), shown()]).toEqual(["1 of 1", ["a1", "a2*", "a3", "+1", "a5"]])
  })

  it("says when there is none, and when there may be more", () => {
    render(tab([thread("a", 3, 3)]))
    backend.find.green = { total: 0, incomplete: false, threads: [] }
    type("green")
    expect(said()).toBe("Not found")
    expect(screen.getByText("No email says that.")).toBeTruthy()
    backend.find.red = { total: 1, incomplete: true, threads: [{ docId: "a", subject: "", hits: [hit("a1")] }] }
    type("red")
    expect(said()).toBe("1+ emails")
  })

  it("unfolds the history that has the hit", () => {
    render(tab([thread("a", 3, 3)]))
    backend.text.a1 = [words("See below."), words("The brown boxes", true)]
    backend.text.a3 = [words("Fine."), words("The brown boxes", true)]
    backend.find.brown = { total: 1, incomplete: false, threads: [{ docId: "a", subject: "", hits: [hit("a1")] }] }
    type("brown")
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(within(document.querySelector<HTMLElement>('[data-mail="a1"]')!).getByRole("button", { name: "Hide earlier emails" })).toBeTruthy()
    fireEvent.click(row("a3"))
    expect(within(document.querySelector<HTMLElement>('[data-mail="a3"]')!).getByRole("button", { name: "Show earlier emails" })).toBeTruthy()
  })
})

it("an open email opens in Gmail, a closed one and one from elsewhere do not", () => {
  const threads = [thread("a", 3, 3)]
  const { emails } = backend.thread.a as { emails: { id: string }[] }
  backend.thread.a = { docId: "a", emails: emails.map((email) => ({ ...email, gmail: email.id === "a2" ? null : `https://mail.google.com/#all/${email.id}` })) }
  render(<TooltipProvider>{tab(threads)}</TooltipProvider>)
  const links = () => screen.queryAllByRole("link", { name: "Open in Gmail" }).map((el) => [el.closest<HTMLElement>("[data-mail]")?.dataset.mail, el.getAttribute("href"), el.getAttribute("target")])
  const last = ["a3", "https://mail.google.com/#all/a3", "_blank"]
  expect(links()).toEqual([last])
  fireEvent.click(row("a2"))
  expect(links()).toEqual([last])
  fireEvent.click(screen.getByRole("button", { name: "Read all" }))
  expect(links()).toEqual([["a1", "https://mail.google.com/#all/a1", "_blank"], last])
})

describe("reading all", () => {
  it("shows the words of every email in steps, and folds again", () => {
    render(tab([thread("a", 50, 50)]))
    const button = screen.getByRole("button", { name: "Read all" })
    expect(button.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(button)
    expect(screen.getAllByRole("article")).toHaveLength(20)
    fireEvent.click(screen.getByRole("button", { name: "Show more" }))
    expect(screen.getAllByRole("article")).toHaveLength(40)
    fireEvent.click(screen.getByRole("button", { name: "Fold" }))
    expect(shown()).toEqual(["a1", "+46", "a48", "a49", "a50*"])
  })

  it("draws no email again while somebody types", () => {
    render(tab([thread("a", 9, 9)]))
    fireEvent.click(screen.getByRole("button", { name: "Read all" }))
    const { drawn } = backend
    fireEvent.change(field(), { target: { value: "b" } })
    expect(backend.drawn).toBe(drawn)
  })

  it("reads on to a hit further down", () => {
    render(tab([thread("a", 50, 50)]))
    fireEvent.click(screen.getByRole("button", { name: "Read all" }))
    backend.find.brown = { total: 1, incomplete: false, threads: [{ docId: "a", subject: "", hits: [hit("a45")] }] }
    type("brown")
    fireEvent.keyDown(field(), { key: "Enter" })
    expect(screen.getAllByRole("article")).toHaveLength(50)
  })

  it("puts the focus on the email of the picked hit", () => {
    render(tab([thread("a", 9, 9)]))
    fireEvent.click(screen.getByRole("button", { name: "Read all" }))
    backend.find.brown = { total: 1, incomplete: false, threads: [{ docId: "a", subject: "", hits: [hit("a4")] }] }
    type("brown")
    fireEvent.click(screen.getByRole("button", { name: /The brown boxes/ }))
    expect(document.activeElement).toBe(document.querySelector('[data-mail="a4"]'))
  })
})

describe("a task from words of an email", () => {
  const select = (from: Element, to: Element) => {
    const range = document.createRange()
    range.setStart(from, 0)
    range.setEnd(to, to.childNodes.length)
    document.getSelection()!.removeAllRanges()
    document.getSelection()!.addRange(range)
    act(() => void document.dispatchEvent(new Event("selectionchange")))
  }

  it("keeps the email and the words", () => {
    render(tab([thread("a", 3, 3)], { projectId: "project" as Id<"projects"> }))
    const said = screen.getByText("Words of a3")
    expect(screen.queryByRole("button", { name: "Create task" })).toBeNull()
    select(said, said)
    fireEvent.click(screen.getByRole("button", { name: "Create task" }))
    expect(backend.dialog).toHaveBeenLastCalledWith({ title: "Words of a3", projectId: "project", email: { messageId: "a3", quote: "Words of a3" } })
  })

  it("keeps a line for each paragraph, and one line as the title", () => {
    const threads = [thread("a", 3, 3)]
    backend.text.a3 = [{ type: "words", quoted: false, content: JSON.stringify({ type: "doc", content: ["Lighter brown.", "And bigger."].map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })) }) }]
    render(tab(threads))
    const spy = vi.spyOn(Selection.prototype, "toString").mockReturnValue("Lighter brown.\n\nAnd bigger.")
    select(screen.getByText("Lighter brown."), screen.getByText("And bigger."))
    fireEvent.click(screen.getByRole("button", { name: "Create task" }))
    expect(backend.dialog).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Lighter brown. And bigger.", email: { messageId: "a3", quote: "Lighter brown.\nAnd bigger." } }))
    spy.mockRestore()
  })

  it("is not offered for words of more than one email, or of none", () => {
    render(tab([thread("a", 3, 3)]))
    fireEvent.click(row("a2"))
    select(screen.getByText("Words of a2"), screen.getByText("Words of a3"))
    expect(screen.queryByRole("button", { name: "Create task" })).toBeNull()
    select(screen.getByText("Subject a"), screen.getByText("Subject a"))
    expect(screen.queryByRole("button", { name: "Create task" })).toBeNull()
  })
})
