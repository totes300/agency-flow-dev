/* The pictures of the empty states, drawn by scripts/empty-art (run render.mjs after a change there). */
import addressBook from "./addressBook.webp"
import archiveBox from "./archiveBox.webp"
import badges from "./badges.webp"
import businessCards from "./businessCards.webp"
import calendar from "./calendar.webp"
import calendarCup from "./calendarCup.webp"
import checklist from "./checklist.webp"
import checklistDone from "./checklistDone.webp"
import clipboard from "./clipboard.webp"
import clock from "./clock.webp"
import envelopeEmpty from "./envelopeEmpty.webp"
import envelopeSealed from "./envelopeSealed.webp"
import flow from "./flow.webp"
import flowDone from "./flowDone.webp"
import folder from "./folder.webp"
import hourglass from "./hourglass.webp"
import inboxTray from "./inboxTray.webp"
import invoice from "./invoice.webp"
import invoicePaid from "./invoicePaid.webp"
import laptop from "./laptop.webp"
import letter from "./letter.webp"
import magnifier from "./magnifier.webp"
import notebookCup from "./notebookCup.webp"
import pageComment from "./pageComment.webp"
import pages from "./pages.webp"
import paperPile from "./paperPile.webp"
import playbook from "./playbook.webp"
import plug from "./plug.webp"
import sitemap from "./sitemap.webp"
import tags from "./tags.webp"
import tornPage from "./tornPage.webp"
import unplugged from "./unplugged.webp"
import wastebasket from "./wastebasket.webp"
import weekPlan from "./weekPlan.webp"

export const EMPTY_ART = {
  addressBook,
  archiveBox,
  badges,
  businessCards,
  calendar,
  calendarCup,
  checklist,
  checklistDone,
  clipboard,
  clock,
  envelopeEmpty,
  envelopeSealed,
  flow,
  flowDone,
  folder,
  hourglass,
  inboxTray,
  invoice,
  invoicePaid,
  laptop,
  letter,
  magnifier,
  notebookCup,
  pageComment,
  pages,
  paperPile,
  playbook,
  plug,
  sitemap,
  tags,
  tornPage,
  unplugged,
  wastebasket,
  weekPlan,
}

export type EmptyArt = keyof typeof EMPTY_ART
