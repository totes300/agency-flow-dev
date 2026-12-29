import { query, mutation } from "./_generated/server";
import { v, ConvexError, type Infer } from "convex/values";
import { getAuthContextOptional, requireAdmin, validateStringLength } from "./lib/auth";
import { visibleOrgSettings } from "./lib/moneyVisibility";
import { BRAND_FIELD_MAX_LENGTH, assertTimezone, defaultRatesProblem } from "./lib/orgSettingsRules";
import { currencyValidator, defaultRatesValidator, roundingValidator } from "./lib/validators";

export const get = query({
  args: {},
  handler: async (ctx) => {
    const authCtx = await getAuthContextOptional(ctx);
    if (!authCtx) return null;

    const row = await ctx.db
      .query("orgSettings")
      .withIndex("by_orgId", (q) => q.eq("orgId", authCtx.orgId))
      .unique();
    if (!row) return null;

    // Phase 9 BYOK: strip every AI-key field before returning to the
    // client. The ciphertext is non-negotiable — leaking it lets a future
    // KEK compromise retroactively recover keys. The mask + audit fields
    // (mask, configured-at/by, removed-at/by) are technically safe to
    // expose, but `orgSettings.get` is called from 15+ member-visible
    // surfaces. The Integrations tab uses the dedicated, admin-gated
    // `api.aiIntegration.getStatus` query for everything it renders, so
    // there's no caller of `orgSettings.get` that needs these fields —
    // stripping them keeps the concerns properly isolated.
    const {
      aiAnthropicKeyCiphertext: _ct,
      aiAnthropicKeyMask: _mask,
      aiKeyConfiguredAt: _cfgAt,
      aiKeyConfiguredBy: _cfgBy,
      aiKeyRemovedAt: _rmAt,
      aiKeyRemovedBy: _rmBy,
      ...safe
    } = row;
    void _ct;
    void _mask;
    void _cfgAt;
    void _cfgBy;
    void _rmAt;
    void _rmBy;
    return visibleOrgSettings(authCtx, safe);
  },
});

export const update = mutation({
  args: {
    defaultCurrency: v.optional(currencyValidator),
    timezone: v.optional(v.string()),
    roundingMinutes: v.optional(roundingValidator),
    /** `null` removes them. Entries keep the rates they were logged with. */
    defaultRates: v.optional(v.union(defaultRatesValidator, v.null())),
    brandName: v.optional(v.string()),
    brandAddress: v.optional(v.string()),
    brandTaxId: v.optional(v.string()),
    brandEmail: v.optional(v.string()),
    brandPhone: v.optional(v.string()),
    // Invoicing
    invoicePrefix: v.optional(v.string()),
    nextInvoiceNumber: v.optional(v.number()),
    defaultPaymentTermsDays: v.optional(v.number()),
    paymentInstructions: v.optional(v.string()),
    invoiceMessageTemplate: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { orgId } = await requireAdmin(ctx);

    const settings = await ctx.db
      .query("orgSettings")
      .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
      .unique();
    if (!settings) {
      throw new ConvexError("Organization settings not found");
    }

    // Validate string lengths
    if (args.timezone !== undefined) {
      assertTimezone(args.timezone);
    }
    if (args.defaultRates) {
      const problem = defaultRatesProblem(args.defaultRates);
      if (problem) throw new ConvexError(problem.message);
    }
    if (args.brandName !== undefined) {
      validateStringLength(args.brandName, BRAND_FIELD_MAX_LENGTH, "Brand name");
    }
    if (args.brandAddress !== undefined) {
      validateStringLength(args.brandAddress, BRAND_FIELD_MAX_LENGTH, "Brand address");
    }
    if (args.brandTaxId !== undefined) {
      validateStringLength(args.brandTaxId, BRAND_FIELD_MAX_LENGTH, "Brand tax ID");
    }
    if (args.brandEmail !== undefined) {
      validateStringLength(args.brandEmail, BRAND_FIELD_MAX_LENGTH, "Brand email");
    }
    if (args.brandPhone !== undefined) {
      validateStringLength(args.brandPhone, BRAND_FIELD_MAX_LENGTH, "Brand phone");
    }

    // Validate invoicing fields
    if (args.invoicePrefix !== undefined) {
      const normalizedPrefix = args.invoicePrefix.trim().toUpperCase();
      if (!normalizedPrefix) {
        throw new ConvexError("Invoice prefix cannot be empty");
      }
      validateStringLength(normalizedPrefix, 20, "Invoice prefix");
      args.invoicePrefix = normalizedPrefix;
    }
    if (args.nextInvoiceNumber !== undefined) {
      if (!Number.isInteger(args.nextInvoiceNumber) || args.nextInvoiceNumber < 1) {
        throw new ConvexError("Next invoice number must be a positive integer");
      }
      // Lock the counter once the sequence has started. Invoice numbers are
      // machine-generated and monotonic; editing them retroactively risks
      // duplicates (a legal/tax issue). The counter is only editable during
      // initial setup or migration — before the first invoice is created.
      const anyInvoice = await ctx.db
        .query("invoices")
        .withIndex("by_orgId", (q) => q.eq("orgId", orgId))
        .first();
      if (anyInvoice) {
        throw new ConvexError(
          "Invoice numbering is locked — the counter cannot be changed after the first invoice is created.",
        );
      }
    }
    if (args.defaultPaymentTermsDays !== undefined) {
      if (!Number.isInteger(args.defaultPaymentTermsDays) || args.defaultPaymentTermsDays < 1 || args.defaultPaymentTermsDays > 365) {
        throw new ConvexError("Payment terms must be between 1 and 365 days");
      }
    }
    if (args.paymentInstructions !== undefined) {
      validateStringLength(args.paymentInstructions, 5000, "Payment instructions");
    }
    if (args.invoiceMessageTemplate !== undefined) {
      validateStringLength(args.invoiceMessageTemplate, 5000, "Invoice message template");
    }

    // Build typed patch object with only provided fields
    const patch: Partial<{
      defaultCurrency: typeof args.defaultCurrency;
      timezone: string;
      roundingMinutes: typeof args.roundingMinutes;
      defaultRates: Infer<typeof defaultRatesValidator> | undefined;
      brandName: string;
      brandAddress: string;
      brandTaxId: string;
      brandEmail: string;
      brandPhone: string;
      invoicePrefix: string;
      nextInvoiceNumber: number;
      defaultPaymentTermsDays: number;
      paymentInstructions: string | undefined;
      invoiceMessageTemplate: string | undefined;
      updatedAt: number;
    }> = { updatedAt: Date.now() };

    if (args.defaultCurrency !== undefined) patch.defaultCurrency = args.defaultCurrency;
    if (args.timezone !== undefined) patch.timezone = args.timezone;
    if (args.roundingMinutes !== undefined) patch.roundingMinutes = args.roundingMinutes;
    if (args.defaultRates !== undefined) patch.defaultRates = args.defaultRates ?? undefined;
    if (args.brandName !== undefined) patch.brandName = args.brandName;
    if (args.brandAddress !== undefined) patch.brandAddress = args.brandAddress;
    if (args.brandTaxId !== undefined) patch.brandTaxId = args.brandTaxId;
    if (args.brandEmail !== undefined) patch.brandEmail = args.brandEmail;
    if (args.brandPhone !== undefined) patch.brandPhone = args.brandPhone;
    if (args.invoicePrefix !== undefined) patch.invoicePrefix = args.invoicePrefix;
    if (args.nextInvoiceNumber !== undefined) patch.nextInvoiceNumber = args.nextInvoiceNumber;
    if (args.defaultPaymentTermsDays !== undefined) patch.defaultPaymentTermsDays = args.defaultPaymentTermsDays;
    // Empty string clears the field — `ctx.db.patch` deletes a key when given
    // `undefined`, so empty input persists as a missing field rather than "".
    if (args.paymentInstructions !== undefined) {
      patch.paymentInstructions = args.paymentInstructions === "" ? undefined : args.paymentInstructions;
    }
    if (args.invoiceMessageTemplate !== undefined) {
      patch.invoiceMessageTemplate = args.invoiceMessageTemplate === "" ? undefined : args.invoiceMessageTemplate;
    }

    await ctx.db.patch(settings._id, patch);
  },
});
