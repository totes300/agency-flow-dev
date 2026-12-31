import { z } from "zod";
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type { McpTool } from "./registry";

/**
 * The `tools/list` entry of a registry tool (docs/prd-mcp.md §6), compacted
 * for token cost (owner decision D-TOKENDIET): the zod schema as draft-7
 * JSON Schema in input mode, without what clients do not need —
 * `$schema`, every `minLength` / `maxLength` / `maxItems` / `minItems`, a
 * `maximum` of a million or more (it only guards; a smaller one, as every
 * `minimum`, carries meaning and stays), a YYYY-MM-DD
 * pattern (advertised as `format: "date"`) and `idempotentHint: false` (the
 * spec default). A nullable field (`anyOf: [T, null]`) is advertised as
 * `type: [T, "null"]` with T's keywords inlined. Advertising only:
 * tools/call still validates every argument with the full zod schema.
 *
 * A field with `.meta(UNADVERTISED)` is left out whole: an older way to say
 * something, which agents that know it may go on using.
 */

export const UNADVERTISED = { unadvertised: true } as const;

const DATE_PATTERN = "^\\d{4}-\\d{2}-\\d{2}$";
const DROPPED_KEYWORDS = new Set(["$schema", "minLength", "maxLength", "maxItems", "minItems"]);
const GUARD_MAXIMUM = 1_000_000;

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type JsonObject = { [key: string]: Json };

const isObject = (node: Json): node is JsonObject => node !== null && typeof node === "object" && !Array.isArray(node);

/** `anyOf: [{type: T, …}, {type: "null"}]` → the T branch, or null when the union is anything else. */
function nullableBranch(anyOf: Json): JsonObject | null {
  if (!Array.isArray(anyOf) || anyOf.length !== 2) return null;
  const [a, b] = anyOf;
  if (!isObject(a) || !isObject(b)) return null;
  const inner = a.type === "null" ? b : b.type === "null" ? a : null;
  return inner && typeof inner.type === "string" && inner.type !== "null" ? inner : null;
}

const isUnadvertised = (node: Json | undefined): boolean => node !== undefined && isObject(node) && node.unadvertised === true;

/** An object schema without its unadvertised fields. */
function withoutUnadvertised(node: JsonObject): JsonObject {
  const { properties, required } = node;
  if (properties === undefined || !isObject(properties)) return node;
  const hidden = new Set(Object.keys(properties).filter((name) => isUnadvertised(properties[name])));
  if (hidden.size === 0) return node;
  return {
    ...node,
    properties: Object.fromEntries(Object.entries(properties).filter(([name]) => !hidden.has(name))),
    ...(Array.isArray(required) ? { required: required.filter((name) => typeof name !== "string" || !hidden.has(name)) } : {}),
  };
}

function compact(input: Json): Json {
  if (Array.isArray(input)) return input.map(compact);
  if (!isObject(input)) return input;
  const node = withoutUnadvertised(input);
  const out: JsonObject = {};
  for (const [key, value] of Object.entries(node)) {
    if (DROPPED_KEYWORDS.has(key)) continue;
    if (key === "maximum" && typeof value === "number" && value >= GUARD_MAXIMUM) continue;
    if (key === "pattern" && value === DATE_PATTERN) {
      out.format = "date";
      continue;
    }
    if (key === "anyOf") {
      const inner = nullableBranch(value);
      if (inner) {
        // The outer node keeps its own keywords (description); T's follow.
        const { type, ...rest } = compact(inner) as JsonObject;
        Object.assign(out, rest, { type: [type as string, "null"] });
        continue;
      }
    }
    out[key] = compact(value);
  }
  return out;
}

export function advertisedInputSchema(tool: Pick<McpTool, "inputSchema">): Tool["inputSchema"] {
  const json = z.toJSONSchema(tool.inputSchema, { target: "draft-7", io: "input" }) as Json;
  return compact(json) as Tool["inputSchema"];
}

export function advertisedTool(tool: McpTool): Tool {
  const { idempotentHint, ...annotations } = tool.annotations;
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: advertisedInputSchema(tool),
    annotations: idempotentHint ? { ...annotations, idempotentHint } : annotations,
  };
}
