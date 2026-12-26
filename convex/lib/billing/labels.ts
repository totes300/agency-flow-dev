/** Human labels for billing periods and invoice numbers (en-US, timezone-free). */

import { periodMonths, type PeriodGridProject } from "./periods";

/** "March 2026" for a YYYY-MM(-DD) string. */
export function monthLabel(dateStr: string): string {
  const [year, month] = dateStr.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("en-US", { month: "long", year: "numeric" });
}

function monthShortLabel(dateStr: string): string {
  const [, month] = dateStr.split("-");
  const date = new Date(2000, Number(month) - 1, 1);
  return date.toLocaleDateString("en-US", { month: "short" });
}

/** "March 2026", "Jan – Mar 2026" or "Nov 2025 – Jan 2026": titles, sentences, invoice subjects. */
export function periodSubjectLabel(periodStart: string, periodEnd: string): string {
  return periodStart.slice(0, 7) === periodEnd.slice(0, 7)
    ? monthLabel(periodStart)
    : periodShortLabel(periodStart, periodEnd);
}

/** "Mar 2026", "Jan – Mar 2026" or "Nov 2025 – Jan 2026" — list and table cells. */
export function periodShortLabel(start: string, end: string): string {
  const [sy, ey] = [start.slice(0, 4), end.slice(0, 4)];
  const [sm, em] = [monthShortLabel(start), monthShortLabel(end)];
  if (start.slice(0, 7) === end.slice(0, 7)) return `${sm} ${sy}`;
  return sy === ey ? `${sm} – ${em} ${ey}` : `${sm} ${sy} – ${em} ${ey}`;
}

/** How a project is billed, in the words every billing screen uses. */
export function billingTypeLabel(project: PeriodGridProject): string {
  switch (project.billingType) {
    case "retainer": {
      const months = periodMonths(project);
      return months > 1 ? `${months}-month rollover retainer` : "Monthly retainer";
    }
    case "t_and_m":
      return "Time & materials";
    case "fixed":
      return "Fixed fee";
    case "non_billable":
      return "Non-billable";
  }
}

/** "INV-007" — matches lib/format.ts:formatInvoiceNumber on the client. */
export function formatInvoiceNumber(prefix: string, number: number): string {
  return `${prefix}${String(number).padStart(3, "0")}`;
}
