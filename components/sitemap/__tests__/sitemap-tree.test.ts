import { describe, expect, it } from "vitest"
import { buildTree, canGoUnder, countUnder, levelsUnder, placeBeside, placeFor, taskState, withPageAdded, withPageMoved, withSectionMoved, withoutPage, type PageId, type SitemapPage } from "../sitemap-tree"

const id = (name: string) => name as PageId
const page = (name: string, level: number, parent: string | null, sections: string[] = [], made: string[] = []): SitemapPage => ({
  _id: id(name), parentPageId: parent ? id(parent) : null, name, level, sections: sections.map((s) => ({ id: s, name: s })), made,
})
const pages = [
  page("home", 0, null, ["hero", "proof"]),
  page("work", 1, "home", ["cases"]),
  page("case", 2, "work"),
  page("about", 1, "home"),
  page("contact", 1, "home"),
]
const outline = (list: SitemapPage[]) => list.map((p) => `${p.level}${p.name}`).join(" ")

describe("sitemap tree", () => {
  it("nests the pages", () => {
    const home = buildTree(pages)!
    expect(home.children.map((n) => n.page.name)).toEqual(["work", "about", "contact"])
    expect(levelsUnder(home)).toBe(2)
    expect(countUnder(pages, id("work"))).toBe(1)
    expect(buildTree([])).toBeNull()
  })

  it("moves a page with all under it", () => {
    expect(outline(withPageMoved(pages, id("work"), { parentPageId: id("about") }))).toBe("0home 1about 2work 3case 1contact")
    expect(outline(withPageMoved(pages, id("contact"), { parentPageId: id("home"), beforeId: id("work") }))).toBe("0home 1contact 1work 2case 1about")
  })

  it("adds under a page and removes with what is under it", () => {
    expect(outline(withPageAdded(pages, id("work"), { _id: id("new"), name: "new" }))).toBe("0home 1work 2case 2new 1about 1contact")
    expect(outline(withoutPage(pages, id("work")))).toBe("0home 1about 1contact")
  })

  it("refuses Home, its own branch and a seventh level", () => {
    expect(canGoUnder(pages, id("home"), id("work"))).toBe(false)
    expect(canGoUnder(pages, id("work"), id("case"))).toBe(false)
    const deep = [page("home", 0, null), page("a", 1, "home"), page("b", 2, "a"), page("c", 3, "b"), page("d", 4, "c"), page("x", 1, "home"), page("y", 2, "x")]
    expect(canGoUnder(deep, id("y"), id("d"))).toBe(true)
    expect(canGoUnder(deep, id("x"), id("d"))).toBe(false)
  })

  it("says where a drop lands, and nothing when it changes nothing", () => {
    expect(placeFor(pages, id("contact"), id("about"), "before")).toEqual({ parentPageId: "home", beforeId: "about" })
    expect(placeFor(pages, id("work"), id("contact"), "after")).toEqual({ parentPageId: "home" })
    expect(placeFor(pages, id("work"), id("about"), "before")).toBeNull()
    expect(placeFor(pages, id("contact"), id("work"), "into")).toEqual({ parentPageId: "work" })
    expect(placeFor(pages, id("case"), id("work"), "into")).toBeNull()
    expect(placeFor(pages, id("contact"), id("home"), "before")).toBeNull()
    expect(placeBeside(pages, id("about"), 1)).toEqual({ parentPageId: "home" })
    expect(placeBeside(pages, id("work"), -1)).toBeNull()
  })

  it("moves sections within a page and between pages", () => {
    const names = (list: SitemapPage[], name: string) => list.find((p) => p.name === name)!.sections.map((s) => s.name)
    expect(names(withSectionMoved(pages, id("home"), "hero", id("home"), 1), "home")).toEqual(["proof", "hero"])
    const moved = withSectionMoved(pages, id("home"), "hero", id("work"), 0)
    expect([names(moved, "home"), names(moved, "work")]).toEqual([["proof"], ["hero", "cases"]])
  })

  it("counts the tasks still to make", () => {
    const state = taskState([page("home", 0, null, [], ["copy", "web"]), page("a", 1, "home", [], ["copy"]), page("b", 1, "home")], ["copy", "web"])
    expect(state).toMatchObject({ pages: 3, tasks: 3, missingTasks: 3 })
    expect(state.unmade.map((p) => p.name)).toEqual(["a", "b"])
    // A job the project does without is not missing anywhere; its tasks still count.
    expect(taskState([page("home", 0, null, [], ["web"])], ["copy"])).toMatchObject({ tasks: 1, missingTasks: 1 })
  })
})
