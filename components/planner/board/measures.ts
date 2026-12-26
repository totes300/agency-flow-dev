/** The board's fixed sizes in px (docs/mockups/planner-v3.html, layout "a"). */

/** The column with the names; narrower on small screens. */
export const RAIL_WIDTH = 172
export const RAIL_WIDTH_NARROW = 120
export const NARROW_SCREEN = "(max-width: 820px)"

/** The day names above the people. */
export const HEADER_HEIGHT = 32
export const CARD_HEIGHT = 38
/** One card and the gap under it. */
export const LANE_HEIGHT = CARD_HEIGHT + 3
/** The hours line above the cards. */
export const CARDS_TOP = 25
export const CARDS_BOTTOM = 7
/** A task on somebody's Today without a card that day: one quiet line under the cards. */
export const TODAY_LINE_HEIGHT = 30
/** A folded person: name, week total and the hours line. */
export const FOLDED_HEIGHT = 46
/** Between a card and its day's lines. */
export const CARD_INSET = 3
