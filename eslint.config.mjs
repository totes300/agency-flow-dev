import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import convexPlugin from "@convex-dev/eslint-plugin";

/**
 * The design system's rules (docs/design-system.md), so a one-off colour, size
 * or shadow fails the lint instead of landing. Each one names the way to do it.
 */
const COLOR_UTILITY =
  "(?:bg|text|border|ring|fill|stroke|from|via|to|divide|outline|decoration|caret|accent|shadow)";
const PALETTE =
  "(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)";

const classRule = (pattern, message) =>
  ["Literal[value=/P/]", "TemplateElement[value.raw=/P/]"].map((selector) => ({
    selector: selector.replace("P", () => pattern),
    message,
  }));

const designSystemRules = [
  ...classRule(
    `${COLOR_UTILITY}-(?:${PALETTE}-[0-9]{2,3}|black|white)(?![a-z-])`,
    "Use a colour token (text-success, bg-overlay, tint tint-warning), not the Tailwind palette.",
  ),
  ...classRule(
    `${COLOR_UTILITY}-\\[(?:#|rgb|hsl|oklch|color-mix)`,
    "Use a colour token from app/globals.css, not a literal colour.",
  ),
  ...classRule(
    `${COLOR_UTILITY}-(?:muted|border|foreground|muted-foreground|accent|background|card|popover|sidebar|sidebar-accent)\\x2f`,
    "Use the named step (bg-muted-subtle, bg-accent, border-border-subtle, text-muted-foreground, text-subtle-foreground), not an opacity.",
  ),
  ...classRule(
    "(?:^|[ :])(?:text|leading|tracking|rounded|gap|p[xytblr]?|z|opacity)-\\[[0-9.]+(?:px|rem|em)?\\]",
    "Use the scale (text-ui, text-2xs, rounded-md, gap-1.5), not an arbitrary value.",
  ),
  ...classRule("(?:^|[ :])space-[xy]-[0-9]", "Use flex with gap-*, not space-*."),
  ...classRule("transition-all", "Name what changes: transition, transition-colors, transition-opacity."),
];

/** Fields have a size prop; a height or font size in className makes a third one. */
const FIELD_CLASS_NAME =
  "JSXOpeningElement[name.name=/^(?:Input|InputGroup|InputGroupInput|InputGroupTextarea|SelectTrigger|DatePicker|Textarea)$/] > JSXAttribute[name.name='className']";
const fieldSizeRules = classRule(
  "(?:^|[ :])(?:h-[0-9]|text-(?:3xs|2xs|xs|ui|sm|base|lg|[2-9]?xl)(?![a-z-]))",
  "Use the size prop (inputSize / size), not a height or font size in className.",
).map((rule) => ({ ...rule, selector: `${FIELD_CLASS_NAME} ${rule.selector}` }));

const primitivesOnlyRules = [
  ...fieldSizeRules,
  ...classRule("(?:^|[ :])shadow-\\[", "Use the shadow scale or surface-float."),
  ...classRule("(?:^|[ ])dark:", "Tokens already switch in dark mode. Change the token instead."),
  ...classRule("(?:^|[ :])animate-(?:pulse|spin)(?![a-z-])", "Use Skeleton or Spinner."),
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  ...convexPlugin.configs.recommended,
  {
    files: ["app/**/*.tsx", "components/**/*.tsx", "lib/**/*.{ts,tsx}"],
    ignores: ["**/*.test.*"],
    rules: { "no-restricted-syntax": ["error", ...designSystemRules, ...primitivesOnlyRules] },
  },
  {
    // The primitives are where these are allowed to live.
    files: ["components/ui/**/*.tsx"],
    rules: { "no-restricted-syntax": ["error", ...designSystemRules] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
