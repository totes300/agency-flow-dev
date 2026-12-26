"use client"

import { useCallback, useMemo, useState } from "react"
import { useSearchParams } from "next/navigation"
import type { Id } from "@/convex/_generated/dataModel"
import { startOfTodayInTimezone } from "@/lib/workday"
import { addDaysYmd, mondayOfYmd, ymdToLocalDate, type DateSpan } from "@/lib/planner"
import { replaceQuery } from "./url-query"
import { formatIsoWeek, formatYMD, parseIsoWeek, startOfWeek } from "./use-week-picker"

const WEEK_PARAM = "week"
const ZOOM_PARAM = "zoom"
const USERS_PARAM = "users"
const CATEGORIES_PARAM = "cats"
const PANEL_PARAM = "panel"

const ID_PATTERN = /^[a-zA-Z0-9]+$/

export type PlannerZoom = "1w" | "2w" | "1m"

/** 2 weeks is the Planner's default zoom; dropped from the URL. */
const DEFAULT_ZOOM: PlannerZoom = "2w"

/** Initial loaded window around the anchor Monday (days). Whole weeks, Monday to Sunday. */
const WINDOW_BACK = 28
const WINDOW_FORWARD = 55 // anchor + 8 weeks − 1
/** Each edge extension adds this many days. */
const WINDOW_EXTEND = 28

const windowAround = (monday: string): DateSpan => ({
  startDate: addDaysYmd(monday, -WINDOW_BACK),
  endDate: addDaysYmd(monday, WINDOW_FORWARD),
})

/**
 * What the Planner shows, kept in the URL: week, zoom, people, categories and
 * whether the side panel is open.
 *
 * The timeline is one wide scrollable canvas over a loaded window of days
 * (state, grows at the edges as the user pans). Zoom is a density preset: it
 * changes the day width, never the loaded range. The URL keeps a `week` anchor
 * (leftmost visible week, current week dropped) so links stay shareable.
 */
export function usePlannerQueryArgs({ orgTimezone }: { orgTimezone?: string } = {}) {
  const searchParams = useSearchParams()

  const zoomToken = searchParams.get(ZOOM_PARAM)
  const zoom: PlannerZoom = zoomToken === "1w" || zoomToken === "1m" ? zoomToken : DEFAULT_ZOOM

  const panelToken = searchParams.get(PANEL_PARAM)

  const currentMonday = useMemo(
    () => formatYMD(startOfWeek(startOfTodayInTimezone(orgTimezone))),
    [orgTimezone],
  )
  const weekToken = searchParams.get(WEEK_PARAM)
  const anchorYmd = useMemo(() => {
    const parsed = weekToken ? parseIsoWeek(weekToken) : null
    return parsed ? formatYMD(parsed) : currentMonday
  }, [weekToken, currentMonday])

  // Initialized around the first-render anchor. Deliberately NOT reset when the
  // URL anchor changes later: our own scroll-commit writes would loop back.
  const [window, setWindow] = useState<DateSpan>(() => windowAround(anchorYmd))
  const extendBack = useCallback(
    () => setWindow((w) => ({ ...w, startDate: addDaysYmd(w.startDate, -WINDOW_EXTEND) })),
    [],
  )
  const extendForward = useCallback(
    () => setWindow((w) => ({ ...w, endDate: addDaysYmd(w.endDate, WINDOW_EXTEND) })),
    [],
  )
  /** Loads the weeks around a day that is not on the board, instead of everything up to it. */
  const loadAround = useCallback((day: string) => setWindow(windowAround(mondayOfYmd(day))), [])

  const usersToken = searchParams.get(USERS_PARAM)
  const userIds = useMemo(() => parseIds(usersToken) as Id<"users">[], [usersToken])
  const categoriesToken = searchParams.get(CATEGORIES_PARAM)
  const categoryIds = useMemo<ReadonlySet<string>>(() => new Set(parseIds(categoriesToken)), [categoriesToken])

  // Scroll-position commits replace: panning must not spam history.
  const commitAnchor = useCallback(
    (leftmostYmd: string) => {
      const monday = mondayOfYmd(leftmostYmd)
      const isCurrent = monday === currentMonday
      replaceQuery({ [WEEK_PARAM]: isCurrent ? null : formatIsoWeek(startOfWeek(ymdToLocalDate(monday))) })
    },
    [currentMonday],
  )
  const setZoom = useCallback(
    (next: PlannerZoom) => replaceQuery({ [ZOOM_PARAM]: next === DEFAULT_ZOOM ? null : next }),
    [],
  )
  const setUserIds = useCallback((ids: readonly string[]) => replaceQuery({ [USERS_PARAM]: ids.join(",") }), [])
  const setCategoryIds = useCallback(
    (ids: readonly string[]) => replaceQuery({ [CATEGORIES_PARAM]: ids.join(",") }),
    [],
  )
  const setPanelOpen = useCallback((open: boolean) => replaceQuery({ [PANEL_PARAM]: open ? "1" : "0" }), [])

  return {
    window,
    extendBack,
    extendForward,
    loadAround,
    zoom,
    setZoom,
    /** Monday the board starts on (from the URL, or today's). */
    anchorYmd,
    commitAnchor,
    /** Empty = everybody. */
    userIds,
    setUserIds,
    /** Empty = every category. */
    categoryIds,
    setCategoryIds,
    /** Null = nobody chose yet: open where there is room for it. */
    panelOpen: panelToken === null ? null : panelToken !== "0",
    setPanelOpen,
  }
}

function parseIds(token: string | null): string[] {
  return (token ?? "").split(",").filter((id) => ID_PATTERN.test(id))
}
