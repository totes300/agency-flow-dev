import { ConvexError, type Infer } from "convex/values";
import { validateStringLength } from "./auth";
import { isTimezone } from "./timer";
import type { defaultRatesValidator } from "./validators";

/** Rules for the values of `orgSettings`, shared by Settings (`orgSettings.update`) and the setup of a new workspace. */

/** The company's name and its other details on invoices. */
export const BRAND_FIELD_MAX_LENGTH = 500;

export function assertTimezone(timezone: string): void {
  validateStringLength(timezone, 100, "Timezone");
  if (!isTimezone(timezone)) throw new ConvexError("This timezone is not known. Choose one from the list.");
}

/** What is wrong with the two default rates, and with which one; null when they can be saved. 0 is a rate. */
export function defaultRatesProblem(
  rates: Pick<Infer<typeof defaultRatesValidator>, "billRate" | "costRate">,
): { rate: "billRate" | "costRate"; message: string } | null {
  const isRate = (value: number) => Number.isFinite(value) && value >= 0;
  if (!isRate(rates.billRate)) return { rate: "billRate", message: "The default hourly rate must be a number, 0 or more" };
  if (!isRate(rates.costRate)) return { rate: "costRate", message: "The default hourly cost must be a number, 0 or more" };
  return null;
}
