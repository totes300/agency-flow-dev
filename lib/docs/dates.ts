/** "Today", "Dec 18", or with the year when it is another one. */
export function shortDate(at: number, now = new Date()): string {
  const date = new Date(at)
  if (date.toDateString() === now.toDateString()) return "Today"
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }) })
}
