import { describe, expect, it } from "vitest"
import {
  DEFAULT_PANEL_PREFS,
  closesOnRelease,
  dockAt,
  dockFits,
  panelSize,
  parsePanelPrefs,
} from "@/components/task-detail/panel-layout"

const WIDE = { width: 1500, height: 900 }

describe("dockFits", () => {
  it("needs room for the smallest list and panel", () => {
    expect(dockFits("right", WIDE)).toBe(true)
    expect(dockFits("right", { width: 860, height: 300 })).toBe(true)
    expect(dockFits("right", { width: 859, height: 900 })).toBe(false)
    expect(dockFits("bottom", { width: 1500, height: 439 })).toBe(false)
  })

  it("never docks below the list on a phone", () => {
    expect(dockFits("bottom", { width: 390, height: 800 })).toBe(false)
  })
})

describe("panelSize", () => {
  it("is the share of the split, within the limits", () => {
    expect(panelSize("right", 0.5, WIDE)).toBe(750)
    expect(panelSize("right", 0.1, WIDE)).toBe(440)
    expect(panelSize("right", 0.95, WIDE)).toBe(1080)
    expect(panelSize("bottom", 0.5, WIDE)).toBe(450)
  })
})

describe("closesOnRelease", () => {
  it("only when dragged well past the smallest size", () => {
    expect(closesOnRelease("right", 400)).toBe(false)
    expect(closesOnRelease("right", 200)).toBe(true)
  })
})

describe("dockAt", () => {
  it("picks the nearer edge", () => {
    expect(dockAt(0.9, 0.2)).toBe("right")
    expect(dockAt(0.3, 0.9)).toBe("bottom")
  })
})

describe("parsePanelPrefs", () => {
  it("reads what was stored", () => {
    expect(parsePanelPrefs('{"dock":"bottom","right":0.4,"bottom":0.6}')).toEqual({ dock: "bottom", right: 0.4, bottom: 0.6 })
  })

  it("falls back for missing or malformed values", () => {
    expect(parsePanelPrefs(null)).toEqual(DEFAULT_PANEL_PREFS)
    expect(parsePanelPrefs("{")).toEqual(DEFAULT_PANEL_PREFS)
    expect(parsePanelPrefs("null")).toEqual(DEFAULT_PANEL_PREFS)
    expect(parsePanelPrefs('{"dock":"left","right":7}')).toEqual(DEFAULT_PANEL_PREFS)
  })
})
