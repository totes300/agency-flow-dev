// ─── Shared constants used across all Convex functions ─────────────────────────

export const CURRENCIES = [
  "EUR", "USD", "GBP", "HUF", "CHF", "CZK", "PLN",
  "SEK", "NOK", "DKK", "RON", "CAD", "AUD", "JPY", "BRL",
] as const;

export type Currency = (typeof CURRENCIES)[number];

// Offered increments. 6m (0.1h) was dropped 2026-07-05 — it's a legal/
// accounting convention, noise for agencies; legacy orgs that stored 6 are
// still accepted by the validator below.
export const ROUNDING_OPTIONS = [1, 5, 15, 30] as const;
export const LEGACY_ROUNDING_OPTIONS = [6] as const;

export type RoundingMinutes = (typeof ROUNDING_OPTIONS)[number];

export const DEFAULT_CURRENCY: Currency = "USD";
export const DEFAULT_TIMEZONE = "America/New_York";
export const DEFAULT_ROUNDING: RoundingMinutes = 1;

// ─── Work Category colors ────────────────────────────────────────────────────
// Names only: what each one looks like lives in the frontend (lib/hues.ts).

export const CATEGORY_COLOR_NAMES = [
  "gray", "red", "yellow", "green", "blue", "indigo", "purple", "pink",
] as const;

export type CategoryColor = (typeof CATEGORY_COLOR_NAMES)[number];

export const DEFAULT_CATEGORIES = [
  { name: "Copywriting", color: "yellow" },
  { name: "Design", color: "blue" },
  { name: "Development", color: "purple" },
  { name: "PM", color: "green" },
] as const satisfies ReadonlyArray<{ name: string; color: CategoryColor }>;

export type DefaultCategoryName = (typeof DEFAULT_CATEGORIES)[number]["name"];

// ─── Status and label colors ─────────────────────────────────────────────────────

export const STATUS_COLOR_NAMES = [
  "gray", "blue", "amber", "purple", "coral", "red", "green", "teal", "pink", "indigo",
] as const;

export type StatusColorName = (typeof STATUS_COLOR_NAMES)[number];

// ─── Client colors ───────────────────────────────────────────────────────────────
// Status names, so lib/hues.ts resolves them ("amber" shows as Orange, "coral" as
// Brown). In the order new clients get them; gray is left for work without a client.

export const CLIENT_COLOR_NAMES = [
  "blue", "amber", "green", "pink", "purple", "teal", "red", "indigo", "coral",
] as const satisfies readonly StatusColorName[];

export type ClientColorName = (typeof CLIENT_COLOR_NAMES)[number];
