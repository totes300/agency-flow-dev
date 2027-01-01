import { describe, expect, it } from "vitest"
import type { ActivityEvent } from "@/convex/tasks/model"
import { taskNews, type NewsSource } from "@/lib/task-news"

let at = 0
const event = (who: string, type: string, metadata: object = {}, extra: Partial<NewsSource> = {}): NewsSource => {
  at += 1
  return { id: `e${at}`, at, event: { type, metadata } as ActivityEvent, actor: { key: who, name: who }, aboutMe: false, ...extra }
}
const headline = (...events: NewsSource[]) => taskNews(events)?.headline
const comment = (who: string, text = "Hi") => event(who, "comment_added", {}, { comment: text })
const moved = (who: string, to: string) => event(who, "status_changed", { to })
const step = (who: string, title: string) => event(who, "subtask_created", { title })

describe("taskNews", () => {
  it("nothing happened, no news", () => {
    expect(taskNews([])).toBeNull()
  })

  it("one event says what it was", () => {
    expect(headline(step("Mark", "Footer"))).toBe("Mark added a sub-task")
    expect(headline(moved("Dana", "Review"))).toBe("Dana moved it to Review")
    expect(headline(event("Dana", "assignee_added", { userName: "Alice" }, { aboutMe: true }))).toBe("Dana assigned you")
    expect(headline(event("Dana", "due_date_changed", { from: "2026-11-01", to: "2026-11-05" }))).toBe("Dana moved the due date")
    expect(headline(event("Dana", "due_date_changed", { from: "2026-11-01", to: null }))).toBe("Dana removed the due date")
  })

  it("one person: the same kind is counted, mixed is a number of updates", () => {
    expect(headline(comment("Dana"), comment("Dana"))).toBe("Dana left 2 comments")
    expect(headline(comment("Dana"), step("Dana", "Footer"))).toBe("Dana made 2 updates")
    expect(headline(event("Dana", "email_added", { effect: "work" }))).toBe("Dana added a client email")
    expect(headline(event("Dana", "email_added", { effect: "work" }), event("Dana", "email_added", { effect: "work" }))).toBe("Dana added 2 client emails")
    // What only has a latest value tells that one.
    expect(headline(moved("Dana", "In progress"), moved("Dana", "Review"))).toBe("Dana moved it to Review")
  })

  it("several people: the number only", () => {
    expect(headline(comment("Dana"), comment("Mark"), moved("Dana", "Review"))).toBe("3 updates")
  })

  it("shows the last three with their detail, and says when there is more than was read", () => {
    const news = taskNews([comment("Dana", "One"), step("Mark", "Footer"), comment("Dana", "Two"), comment("Dana", "Three")], true)!
    expect(news).toMatchObject({ headline: "4+ updates", count: 4, more: true })
    expect(news.events.map((e) => [e.who, e.did, e.detail])).toEqual([
      ["Mark", "added a sub-task", "Footer"], ["Dana", "commented", "Two"], ["Dana", "commented", "Three"],
    ])
  })
})
