import type { Doc } from "../_generated/dataModel";
import type { AuthContext } from "./auth";

/**
 * Who may read money (docs/prd-docs.md §9, docs/security/tenancy.md): prices,
 * fees, rates, cost and a client's billing record go to admins only.
 *
 * Every query a member can call returns project, client and time-entry
 * documents through these functions, never as the raw document. The fields are
 * removed, not blanked, so nothing travels to a member's browser.
 */

type Role = Pick<AuthContext, "isAdmin">;

/** What the client agreed to pay. */
type ProjectMoney = "monthlyFee" | "fixedPrice" | "overageRate";

export type VisibleProject = Omit<Doc<"projects">, ProjectMoney> & Partial<Pick<Doc<"projects">, ProjectMoney>>;

export function visibleProject(auth: Role, project: Doc<"projects">): VisibleProject {
  if (auth.isAdmin) return project;
  const { monthlyFee: _fee, fixedPrice: _price, overageRate: _overage, ...rest } = project;
  void [_fee, _price, _overage];
  return rest;
}

/** The invoice address and tax data, and the internal notes admins keep on the client page. */
type ClientBilling =
  | "billingName"
  | "billingEmail"
  | "billingCountry"
  | "billingCity"
  | "billingZip"
  | "billingStreet"
  | "billingStreet2"
  | "taxId"
  | "notes";

export type VisibleClient = Omit<Doc<"clients">, ClientBilling> & Partial<Pick<Doc<"clients">, ClientBilling>>;

export function visibleClient(auth: Role, client: Doc<"clients">): VisibleClient {
  if (auth.isAdmin) return client;
  const {
    billingName: _name,
    billingEmail: _email,
    billingCountry: _country,
    billingCity: _city,
    billingZip: _zip,
    billingStreet: _street,
    billingStreet2: _street2,
    taxId: _taxId,
    notes: _notes,
    ...rest
  } = client;
  void [_name, _email, _country, _city, _zip, _street, _street2, _taxId, _notes];
  return rest;
}

type EntryMoney = "costRate" | "billableRate";

export type VisibleTimeEntry = Omit<Doc<"timeEntries">, EntryMoney> & Partial<Pick<Doc<"timeEntries">, EntryMoney>>;

/** A member sees their own entries without what the hour costs or sells for. */
export function visibleTimeEntry(auth: Role, entry: Doc<"timeEntries">): VisibleTimeEntry {
  if (auth.isAdmin) return entry;
  const { costRate: _cost, billableRate: _rate, ...rest } = entry;
  void [_cost, _rate];
  return rest;
}

/**
 * The agency's own invoicing record (bank details, tax number and numbering,
 * owner, 2026-12-25), and what an hour is billed at and costs by default.
 */
type AgencyBilling =
  | "defaultRates"
  | "brandTaxId"
  | "nextInvoiceNumber"
  | "invoicePrefix"
  | "defaultPaymentTermsDays"
  | "paymentInstructions"
  | "invoiceMessageTemplate";

/** Generic, so the caller's own omissions (the AI key fields) stay omitted. Every hidden field is optional in the schema. */
export function visibleOrgSettings<T extends Partial<Pick<Doc<"orgSettings">, AgencyBilling>>>(
  auth: Role,
  settings: T,
): Omit<T, AgencyBilling> & Partial<Pick<Doc<"orgSettings">, AgencyBilling>> {
  if (auth.isAdmin) return settings;
  const {
    defaultRates: _rates,
    brandTaxId: _taxId,
    nextInvoiceNumber: _next,
    invoicePrefix: _prefix,
    defaultPaymentTermsDays: _terms,
    paymentInstructions: _instructions,
    invoiceMessageTemplate: _template,
    ...rest
  } = settings;
  void [_rates, _taxId, _next, _prefix, _terms, _instructions, _template];
  return rest;
}
