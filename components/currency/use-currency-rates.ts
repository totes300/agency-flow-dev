import { useState } from "react"
import { useQuery } from "convex/react"
import type { FunctionReturnType } from "convex/server"

import { api } from "@/convex/_generated/api"
import type { Currency } from "@/convex/lib/constants"

export type CurrencyRates = FunctionReturnType<typeof api.currencyRates.get>

const NONE: readonly string[] = []

/**
 * The workspace's rates in one currency; admins only, so pass undefined while
 * nobody needs them. `inUse` stays while the rates of another currency load: it
 * is the same for all of them.
 */
export function useCurrencyRates(currency: Currency | undefined): {
  rates: CurrencyRates | undefined
  inUse: readonly string[]
} {
  const rates = useQuery(api.currencyRates.get, currency ? { currency } : "skip")
  const [inUse, setInUse] = useState(NONE)
  if (rates && rates.inUse.join() !== inUse.join()) setInUse(rates.inUse)
  return { rates, inUse }
}
