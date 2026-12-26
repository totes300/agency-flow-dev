import { describe, expect, it } from "vitest";
import { typedChip } from "@/components/docs/editor/typed-chips";
import { docSchema } from "../docs/schema";
import { parseMarkdown, type MarkdownSyntax } from "../docs/edit";
import { markdownMentions, markdownToTiptap, type TiptapMark, type TiptapNode } from "../mcp/markdown-tiptap";
import { capText, tiptapToMarkdown } from "../mcp/tiptap-markdown";
import { cutText, plainLine } from "../plain-line";

// Text that is read and saved back over MCP: no mention is made, lost or doubled, and the words stay.

const BOT = "k17abcdefghijklmnopqrstuv0123456";
const HANDLES: Record<string, string> = { [BOT]: `agent:${BOT}`, ada: "ada@x.test" };
const mention = (handle: string) => {
  const id = Object.keys(HANDLES).find((key) => HANDLES[key] === handle);
  return id ? { id, label: "Somebody" } : null;
};
const write = (doc: unknown) => tiptapToMarkdown(doc, { mentionHandle: (id) => HANDLES[id] });
const back = (doc: unknown) => markdownToTiptap(write(doc), { mention });
const bold = { type: "bold" };
const italic = { type: "italic" };
const link = (href: string) => ({ type: "link", attrs: { href } });
const t = (text: string, ...marks: TiptapMark[]): TiptapNode => ({ type: "text", text, ...(marks.length > 0 ? { marks } : {}) });
const at = (id: string, label = "Somebody"): TiptapNode => ({ type: "mention", attrs: { id, label } });
const node = (type: string, ...content: TiptapNode[]): TiptapNode => ({ type, content });
const doc = (...content: TiptapNode[]) => ({ type: "doc", content });
const p = (...content: TiptapNode[]) => doc(node("paragraph", ...content));
const code = (text: string, language: string | null = null) => doc({ type: "codeBlock", attrs: { language }, content: [t(text)] });

describe("what is read and saved back makes no mention", () => {
  it.each([
    ["an indented fence in a code block", code(`  \`\`\`\n@agent:${BOT}`)],
    ["the address of a link with a bracket in its text", p(t("a]b", link("https://m.test/@ada@x.test")))],
    ["the address of a link with brackets", p(t("a", link("https://m.test/(x)/@ada@x.test")))],
    ["the address of a link with one bracket", p(t("a", link("https://m.test/%28x%29/@ada@x.test")))],
    ["a link after an exclamation mark", p(t("Done!"), t("see", link("https://m.test/@ada@x.test")))],
    ["code after italics", p(t("a]*", bold, italic), t("b", italic), t(`@<agent:${BOT}>**`, { type: "code" }))],
  ])("%s", (_, content) => {
    expect(markdownMentions(write(content))).toEqual([]);
    expect(back(content)).toEqual(content);
  });

  it("a code block in a language with a space stays one, without the language", () => {
    expect(back(code("@ada@x.test", "c / c++"))).toEqual(code("@ada@x.test"));
  });

  it("an address only half of which is written stays an address", () => {
    expect(back(p(t("a", link("https://m.test/(x/@ada@x.test"))))).toEqual(p(t("a", link("https://m.test/%28x/@ada@x.test"))));
    expect(markdownMentions(write(p(t("a", link("/x/@ada@x.test")))))).toEqual([]);
  });
});

describe("what is too long to be a link", () => {
  it.each([
    ["address", t("a", link(`https://m.test/${"x".repeat(2000)}/@ada@x.test`))],
    ["text", t("a".repeat(1001), link("https://m.test/@ada@x.test"))],
  ])("a long %s makes no mention", (_, content) => {
    expect(markdownMentions(write(p(content)))).toEqual([]);
  });
});

describe("formatting stays", () => {
  it("an empty checkbox stays empty", () => {
    const item = (...content: TiptapNode[]) => ({ type: "taskItem", attrs: { checked: false }, content: [node("paragraph", ...content)] });
    const list = doc(node("taskList", item(), item(t("b"))));
    expect(write(list)).toBe("- [ ] \n- [ ] b");
    expect(tiptapToMarkdown(list, { mentionHandle: (id) => HANDLES[id], taskLine: () => undefined })).toBe("- [ ] \n- [ ] b");
  });
  it.each([
    ["bold italics", "***a***", [t("a", bold, italic)]],
    ["italics at the end of bold", "**a *b***", [t("a ", bold), t("b", bold, italic)]],
    ["bold at the end of italics", "*a **b***", [t("a ", italic), t("b", italic, bold)]],
    ["bold right after italics", "*a***b**", [t("a", italic), t("b", bold)]],
    ["italics right after bold", "**a***b*", [t("a", bold), t("b", italic)]],
    ["code with stars in bold", "**a `**` b**", [t("a ", bold), t("**", { type: "code" }), t(" b", bold)]],
    ["a link of Wikipedia", "[a](https://w.test/A_(b))", [t("a", link("https://w.test/A_(b)"))]],
    ["a lone star", "2 * 3 and **b**", [t("2 * 3 and "), t("b", bold)]],
  ])("reads %s", (_, markdown, content) => {
    expect(markdownToTiptap(markdown)).toEqual(p(...content));
  });

  it.each([
    ["a backslash at the end of bold", p(t("C:\\", bold))],
    ["a star at the end of italics", p(t("a*", italic))],
    ["a line separator in a quote", doc(node("blockquote", node("paragraph", t("a\u2028b"))))],
    ["a heading that ends with #", doc({ type: "heading", attrs: { level: 2 }, content: [t("Learn C #")] })],
    ["a pipe in code in a table", doc(node("table", node("tableRow", node("tableHeader", node("paragraph", t("a|b\\|c", { type: "code" }), t("|\\"))))))],
    ["a table under the words of a bullet", doc(node("bulletList", node("listItem", node("paragraph", t("a")), node("table", node("tableRow", node("tableHeader", node("paragraph", t("b"))))))))],
  ])("%s", (_, content) => {
    expect(back(content)).toEqual(content);
  });

  it("italics that a comment covers half of stay italics", () => {
    expect(back(p(t("a", italic), t("b", italic, { type: "comment", attrs: { threadId: "x" } })))).toEqual(p(t("ab", italic)));
  });
});

describe("pages", () => {
  const syntax: MarkdownSyntax = {
    read: { mention, page: { task: (key) => (key === "FERN-17" ? "task17" : null), doc: () => true } },
    write: { mentionHandle: (id) => HANDLES[id], taskLine: (id) => (id === "task17" ? { key: "FERN-17", title: "Shoot", done: false } : undefined), pageTitle: () => "Plan" },
  };
  it.each([
    ["a checkbox that begins with a key", doc(node("taskList", { type: "taskItem", attrs: { checked: false }, content: [node("paragraph", t("FERN-17 first, then call"))] }))],
    ["a date somebody typed as text", p(t("on @2027-01-08"))],
  ])("%s stays text", (_, content) => {
    const stored = docSchema().nodeFromJSON(content);
    expect(parseMarkdown(docSchema(), tiptapToMarkdown(stored.toJSON(), syntax.write), syntax.read).eq(stored.content)).toBe(true);
  });
});

/** Random documents of everything the editor writes; the same ones each run. */
function random(seed: number) {
  const r = (n: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) % n;
  };
  const pick = <V>(all: readonly V[]) => all[r(all.length)];
  const some = <V>(max: number, make: () => V) => Array.from({ length: 1 + r(max) }, make);
  const WORDS = ["a", "nak", " ", "@", `@agent:${BOT}`, "@ada@x.test", `@<agent:${BOT}>`, "*", "**", "_", "`", "```", "\\", "[", "]", "(", ")", "|", "<", ">", "#", " #", "- ", "1. ", "~~", "!", "é", "😀", "\u2028", "\u200b", "<details>", "</details>", ".", "https://m.test/@ada@x.test"];
  const words = () => some(4, () => pick(WORDS)).join("");
  const code = { type: "code" };
  const MARKS = [[bold], [italic], [code], [bold, italic], [{ type: "strike" }], [link("https://a.test/(x)/@ada@x.test")], [link("https://m.test/@ada@x.test")], [], [], [], []];
  const inline = () =>
    some(4, () => pick([() => at(pick([BOT, "ada", "gone"]), pick(["S", `agent:${BOT}`, "ada@x.test", "**"])), () => ({ type: "hardBreak" }), () => t(words(), ...pick(MARKS)), () => t(words(), ...pick(MARKS))])());
  const para = () => node("paragraph", ...inline());
  const block = (depth = 0): TiptapNode =>
    pick([
      para,
      () => ({ type: "heading", attrs: { level: 2 }, content: inline() }),
      () => node("bulletList", ...some(2, () => node("listItem", para(), ...(depth < 2 && r(3) === 0 ? [block(depth + 1)] : [])))),
      () => node("blockquote", para(), ...(depth < 2 ? [block(depth + 1)] : [])),
      () => ({ type: "codeBlock", attrs: { language: "ts" }, content: [t(some(3, () => pick(["", "  "]) + words()).join("\n"))] }),
      () => node("table", ...["tableHeader", "tableCell"].map((type) => node("tableRow", node(type, para()), node(type, para())))),
      () => node("details", node("detailsSummary", t(words())), node("detailsContent", para())),
    ])();
  return block;
}

it("random documents keep every mention and every word", () => {
  const count = (value: unknown) => Object.keys(HANDLES).map((id) => JSON.stringify(value).split(`"mention","attrs":{"id":"${id}"`).length);
  const wordsOf = (n: TiptapNode): string => (n.type === "mention" ? (HANDLES[n.attrs!.id as string] ? "" : `@${n.attrs!.label}`) : (n.text ?? (n.content ?? []).map(wordsOf).join("")));
  const seen = (value: unknown) => wordsOf(value as TiptapNode).replace(/\s/g, "");
  const block = random(7);
  for (let i = 0; i < 5000; i += 1) {
    const content = doc(block());
    const read = back(content);
    expect(count(read), write(content)).toEqual(count(content));
    expect(seen(read), write(content)).toBe(seen(content));
  }
});

describe("short texts", () => {
  it("a cut never leaves half an emoji", () => {
    expect(cutText("ab😀cd", 3)).toBe("ab");
    expect(cutText("ab😀cd", 4)).toBe("ab😀");
    expect(cutText("😀", 2)).toBe("😀");
    expect(capText("ab😀cd", 3)).toEqual({ text: "ab", truncated: true });
  });

  it("one line without what nobody sees", () => {
    expect(plainLine(" a\n\u202eb\u200b\u0007 c ")).toBe("a b c");
    expect(plainLine("\u200b\u2066 \u200d")).toBe("");
    expect(plainLine("👩‍💻 ok")).toBe("👩‍💻 ok");
  });
});

// components/docs/editor/typed-chips.ts: "@Grok Bot " becomes the first agent before "(test)" can be typed.
it("a typed name that starts another name waits for the rest", () => {
  const people = [{ _id: "1", name: "Grok Bot" }, { _id: "2", name: "Grok Bot (test)" }];
  expect(typedChip("@Grok Bot ", people, new Date(2026, 11, 28))).toBeNull();
  expect(typedChip("@Grok Bot (test) ", people, new Date(2026, 11, 28))?.chip).toMatchObject({ attrs: { id: "2" } });
});

it("a table right under a line of text is a table (Grok Bot wrote its hours so)", () => {
  const doc = markdownToTiptap("**Ügyfelenként:**\n| Ügyfél | Összesen |\n| --- | ---: |\n| Arlow | 1m |\n\nUtána")
  expect(doc.content.map((node) => node.type)).toEqual(["paragraph", "table", "paragraph"])
})
