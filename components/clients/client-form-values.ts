import type { FunctionArgs } from "convex/server"

import type { api } from "@/convex/_generated/api"
import type { Doc } from "@/convex/_generated/dataModel"
import type { ClientColorName, Currency } from "@/convex/lib/constants"

/** What the client form holds besides the currency and the logo. */
export type ClientFormValues = {
  name: string
  prefix: string
  usePrefix: boolean
  /** Undefined: a new client, or one from before clients had a colour. */
  color: ClientColorName | undefined
  automaticEmails: boolean
  billingName: string
  billingEmail: string
  taxId: string
  billingStreet: string
  billingStreet2: string
  billingCity: string
  billingZip: string
  billingCountry: string
  notes: string
}

/** The fields of "Billing details", in the order they are filled in. */
export const BILLING_FIELDS = [
  { key: "billingName", label: "Company", placeholder: "Acme Kft." },
  { key: "billingEmail", label: "Email", placeholder: "billing@acme.com", type: "email" },
  { key: "taxId", label: "Tax ID", placeholder: "HU12345678" },
  { key: "billingStreet", label: "Street", placeholder: "Fő utca 1." },
  { key: "billingStreet2", label: "Address line 2", placeholder: "Floor, door" },
  { key: "billingCity", label: "City", placeholder: "Budapest" },
  { key: "billingZip", label: "Zip code", placeholder: "1011" },
  { key: "billingCountry", label: "Country", placeholder: "Hungary" },
] as const satisfies readonly { key: keyof ClientFormValues; label: string; placeholder: string; type?: string }[]

/** The prefix of an existing client; the older field counts until the next save moves it. */
export const prefixOf = (client: Doc<"clients">): string => client.prefix ?? client.invoicePrefix ?? ""

export function clientFormValues(client: Doc<"clients"> | null): ClientFormValues {
  return {
    name: client?.name ?? "",
    prefix: client ? prefixOf(client) : "",
    usePrefix: client?.usePrefix ?? false,
    color: client?.color,
    automaticEmails: !client?.noAutomaticEmail,
    billingName: client?.billingName ?? "",
    billingEmail: client?.billingEmail ?? "",
    taxId: client?.taxId ?? "",
    billingStreet: client?.billingStreet ?? "",
    billingStreet2: client?.billingStreet2 ?? "",
    billingCity: client?.billingCity ?? "",
    billingZip: client?.billingZip ?? "",
    billingCountry: client?.billingCountry ?? "",
    notes: client?.notes ?? "",
  }
}

/** An empty field is left out: the server picks the prefix and the colour. */
export function createClientArgs(values: ClientFormValues, currency: Currency): FunctionArgs<typeof api.clients.create> {
  return {
    name: values.name.trim(),
    currency,
    prefix: values.prefix.trim() || undefined,
    billingName: values.billingName || undefined,
    billingEmail: values.billingEmail || undefined,
    taxId: values.taxId || undefined,
    billingStreet: values.billingStreet || undefined,
    billingStreet2: values.billingStreet2 || undefined,
    billingCity: values.billingCity || undefined,
    billingZip: values.billingZip || undefined,
    billingCountry: values.billingCountry || undefined,
    notes: values.notes || undefined,
  }
}

/** The browser's own rule for an email field, also while the field is folded away. Empty is fine. */
export function isEmailOrEmpty(text: string): boolean {
  const field = document.createElement("input")
  field.type = "email"
  field.value = text
  return field.checkValidity()
}

/**
 * Only what was changed since the form opened with `client`: the rest may have been changed by somebody else
 * meanwhile. An emptied field goes as "", which clears it. A client always keeps a prefix; one that is still in
 * the older field is sent too, which moves it.
 */
export function updateClientArgs(
  values: ClientFormValues,
  client: Doc<"clients">,
): FunctionArgs<typeof api.clients.update> {
  const opened = clientFormValues(client)
  const { name, prefix, automaticEmails, ...fields } = values
  const changed: Partial<typeof fields> = Object.fromEntries(
    Object.entries(fields).filter(([key, value]) => value !== opened[key as keyof ClientFormValues]),
  )
  return {
    id: client._id,
    ...changed,
    ...(name.trim() !== opened.name ? { name: name.trim() } : {}),
    ...(prefix.trim() && prefix.trim() !== client.prefix ? { prefix: prefix.trim() } : {}),
    ...(automaticEmails !== opened.automaticEmails ? { noAutomaticEmail: !automaticEmails } : {}),
  }
}
