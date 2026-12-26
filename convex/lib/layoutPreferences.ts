import { v, type Infer } from "convex/values";

/**
 * A user's own layout choices (Settings → Layout), stored on `users.layout`.
 * Every key is optional: unset = the default in `lib/layout-options.ts`, so a
 * default can change without touching stored rows.
 *
 * Adding a choice: one optional key here, its options in
 * `lib/layout-options.ts`, its preview in `settings-layout.tsx`.
 */
export const layoutPreferencesValidator = v.object({
  /** Where a task's properties show in the task panel. */
  taskProperties: v.optional(v.union(v.literal("inline"), v.literal("sidebar"))),
});

export type LayoutPreferences = Infer<typeof layoutPreferencesValidator>;
