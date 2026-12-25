import { describe, it, expect } from "vitest";
import { markdownMentions, markdownToTiptap } from "../markdown-tiptap";
import { capText, tiptapToMarkdown, unrepresentableFormatting } from "../tiptap-markdown";

const text = (value: string, marks?: Array<{ type: string; attrs?: Record<string, unknown> }>) => ({
  type: "text",
  text: value,
  ...(marks ? { marks } : {}),
});
const p = (...content: unknown[]) => ({ type: "paragraph", content });

describe("tiptapToMarkdown", () => {
  it("renders the editor's blocks and marks", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [text("Brief")] },
        p(text("Make it "), text("bold", [{ type: "bold" }]), text(" and "), text("site", [{ type: "link", attrs: { href: "https://x.test" } }])),
        { type: "bulletList", content: [{ type: "listItem", content: [p(text("one"))] }, { type: "listItem", content: [p(text("two"))] }] },
        { type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [p(text("three"))] }] },
        {
          type: "taskList",
          content: [
            { type: "taskItem", attrs: { checked: true }, content: [p(text("done"))] },
            { type: "taskItem", attrs: { checked: false }, content: [p(text("open"))] },
          ],
        },
        { type: "blockquote", content: [p(text("quoted"))] },
        { type: "codeBlock", attrs: { language: "ts" }, content: [text("const a = 1;")] },
        p(text("Hi "), { type: "mention", attrs: { id: "u1", label: "Ada" } }, { type: "hardBreak" }, text("next")),
        { type: "horizontalRule" },
        { type: "image", attrs: { src: "https://cdn.test/a.png", alt: "shot" } },
      ],
    };
    expect(tiptapToMarkdown(doc)).toBe(
      [
        "## Brief",
        "Make it **bold** and [site](https://x.test)",
        "- one\n- two",
        "3. three",
        "- [x] done\n- [ ] open",
        "> quoted",
        "```ts\nconst a = 1;\n```",
        "Hi @Ada  \nnext",
        "---",
        "![shot](https://cdn.test/a.png)",
      ].join("\n\n"),
    );
  });

  it("renders tables and nested lists", () => {
    const cell = (v: string) => ({ type: "tableCell", content: [p(text(v))] });
    const doc = {
      type: "doc",
      content: [
        { type: "table", content: [{ type: "tableRow", content: [cell("A"), cell("B")] }, { type: "tableRow", content: [cell("1"), cell("2|3")] }] },
        {
          type: "bulletList",
          content: [
            { type: "listItem", content: [p(text("outer")), { type: "bulletList", content: [{ type: "listItem", content: [p(text("inner"))] }] }] },
          ],
        },
      ],
    };
    expect(tiptapToMarkdown(doc)).toBe("| A | B |\n| --- | --- |\n| 1 | 2\\|3 |\n\n- outer\n  - inner");
  });

  it("renders toggles as <details> with the open state and nested content", () => {
    const summary = (...content: unknown[]) => ({ type: "detailsSummary", content });
    const details = (open: boolean, title: unknown, ...body: unknown[]) => ({
      type: "details",
      attrs: { open },
      content: [title, { type: "detailsContent", content: body }],
    });
    const doc = {
      type: "doc",
      content: [
        details(
          true,
          summary(text("Plan "), text("B", [{ type: "bold" }])),
          { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [p(text("step"))] }] },
          details(false, summary(text("Inner")), p(text("deep"))),
        ),
        details(false, { type: "detailsSummary" }, { type: "paragraph" }),
        { type: "bulletList", content: [{ type: "listItem", content: [p(text("item")), details(false, summary(text("In a list")), p(text("body")))] }] },
      ],
    };
    expect(tiptapToMarkdown(doc)).toBe(
      [
        "<details open>\n<summary>Plan **B**</summary>\n\n- [ ] step\n\n<details>\n<summary>Inner</summary>\n\ndeep\n</details>\n</details>",
        "<details>\n<summary></summary>\n</details>",
        "- item\n  <details>\n  <summary>In a list</summary>\n\n  body\n  </details>",
      ].join("\n\n"),
    );
  });

  it("tolerates malformed and empty input", () => {
    expect(tiptapToMarkdown(null)).toBe("");
    expect(tiptapToMarkdown({ type: "doc", content: [{ type: "paragraph" }] })).toBe("");
    expect(tiptapToMarkdown({ type: "doc", content: [null, { type: "weird", content: [text("kept")] }] })).toBe("kept");
  });
});

describe("capText", () => {
  it("keeps short text and flags a cut", () => {
    expect(capText("short", 10)).toEqual({ text: "short", truncated: false });
    expect(capText("line one\nline two is long", 12)).toEqual({ text: "line one", truncated: true });
    expect(capText("abcdefghijklmnop", 5)).toEqual({ text: "abcde", truncated: true });
  });
});

describe("text that only looks like a mention", () => {
  const id = "k17abcdefghijklmnopqrstuv0123456";
  const p = (...content: unknown[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
  const t = (value: string, mark?: string) => ({ type: "text", text: value, ...(mark ? { marks: [{ type: mark }] } : {}) });
  const at = (label: string) => ({ type: "mention", attrs: { id: "gone", label } });
  it.each([
    ["a name that is an id", p(at(`agent:${id}`))],
    ["a name that is an email", p(at("ada@x.test"))],
    ["a name that goes on in the text", p(at("agent"), t(`:${id}`))],
    ["an @ apart from the id by a mark markdown drops", p(t("@"), t(`agent:${id}`, "underline"))],
    ["an @ apart by two of them", p(t("@"), t("agent:", "underline"), t(id, "highlight"))],
    ["an @ before an email in a mark", p(t("Hi @"), t("ada@x.test", "underline"))],
  ])("%s", (_, doc) => {
    expect(markdownMentions(tiptapToMarkdown(doc as never))).toEqual([]);
  });

  it("a real one stays one", () => {
    const md = tiptapToMarkdown(p(t("Hi "), at("Ada"), t(".")) as never, { mentionHandle: () => `agent:${id}` });
    expect(md).toBe(`Hi @agent:${id}.`);
    expect(markdownMentions(md)).toEqual([`agent:${id}`]);
  });
});

describe("read back as it was written", () => {
  const link = { type: "link", attrs: { href: "https://x.test/a" } };
  const italic = { type: "italic" };
  const back = (...content: unknown[]) => markdownToTiptap(tiptapToMarkdown({ type: "doc", content })).content;

  it.each([
    ["italic after an italic link", [text("Lásd az ", [italic]), text("ajánlatot", [link, italic]), text(".", [italic])]],
    ["italic before an italic link", [text("(", [italic]), text("ajánlat", [link, italic]), text(")", [italic])]],
    ["the marks in the other order", [text("a", [italic]), text("b", [italic, link]), text("c", [italic])]],
  ])("%s", (_, content) => {
    const [read] = back(p(...content));
    const shape = (nodes: { text?: string; marks?: { type: string }[] }[]) => nodes.map((n) => [n.text, (n.marks ?? []).map((m) => m.type).sort()]);
    // The space between two marks belongs to neither.
    const words = shape(read.content as never).filter(([value]) => (value as string).trim() !== "");
    expect(words).toEqual(shape(content as never).map(([value, marks]) => [(value as string).trim(), marks]));
  });

  it("code under a bullet that starts with a space keeps its indentation", () => {
    const code = { type: "codeBlock", attrs: { language: "yaml" }, content: [text("a:\n  b: 1")] };
    const [list] = back({ type: "bulletList", content: [{ type: "listItem", content: [p(text("  Example")), code] }] });
    expect(list.content![0].content).toEqual([p(text("Example")), code]);
  });

  it("a paragraph that starts with a space stays outside the list before it", () => {
    const list = { type: "bulletList", content: [{ type: "listItem", content: [p(text("one"))] }] };
    expect(back(list, p(text("   after")))).toEqual([list, p(text("after"))]);
  });

  it("a toggle with an item that begins with code stays a toggle", () => {
    const code = { type: "codeBlock", attrs: { language: "bash" }, content: [text("npm test")] };
    const details = {
      type: "details", attrs: { open: false },
      content: [
        { type: "detailsSummary", content: [text("How")] },
        { type: "detailsContent", content: [{ type: "bulletList", content: [{ type: "listItem", content: [{ type: "paragraph" }, code] }] }, p(text("End"))] },
      ],
    };
    expect(back(details)).toEqual([details]);
  });

  it("says when lines inside a table cell will become one", () => {
    const table = (...content: unknown[]) => ({ type: "table", content: [{ type: "tableRow", content: [{ type: "tableCell", content }] }] });
    expect(unrepresentableFormatting(table(p(text("Fő utca 1."), { type: "hardBreak" }, text("Budapest"))))).toEqual(["lines inside a table cell"]);
    expect(unrepresentableFormatting(table(p(text("Fő utca 1."))))).toEqual([]);
  });
});

describe("a table divider", () => {
  const kind = (md: string) => markdownToTiptap(md).content.map((node) => node.type);
  it("may be as short as GFM allows", () => {
    for (const divider of ["|-|-|", "|:-:|--|", "| - | :- |"]) expect(kind(`| A | B |\n${divider}\n| 1 | 2 |`)).toEqual(["table"]);
  });
  it("is not a dash or a row that does not fit", () => {
    expect(kind("| A | B |\n-\n| 1 | 2 |")).not.toContain("table");
    expect(kind("| A | B |\n|-|\n| 1 | 2 |")).not.toContain("table");
  });
});

describe("a date on a page", () => {
  const page = { task: () => null, doc: () => false };
  const date = { type: "dateMention", attrs: { date: "2027-01-08" } };
  it.each([
    ["alone", [date], "@2027-01-08"],
    ["after a letter and before a digit", [text("due"), date, text("5")], "due@<2027-01-08>5"],
    ["before an ending", [date, text("-ig")], "@2027-01-08-ig"],
  ])("%s", (_, content, md) => {
    expect(tiptapToMarkdown({ type: "doc", content: [p(...content)] })).toBe(md);
    expect(markdownToTiptap(md, { page }).content).toEqual([p(...content)]);
  });
});

describe("a toggle with code in a list", () => {
  const toggle = (...lines: string[]) => markdownToTiptap(["<details>", "<summary>S</summary>", "", ...lines, "</details>", "", "After"].join("\n")).content.map((node) => node.type);
  it.each([
    ["never closed, ended by the next item", ["- ```bash", "  npm test", "- next"]],
    ["never closed, ended by the toggle", ["- ```bash", "  npm test"]],
    ["in a checklist", ["- [ ] ```bash", "  </details>", "  ```"]],
    ["in a numbered list", ["10. ```bash", "    </details>", "", "    ```"]],
  ])("%s", (_, lines) => expect(toggle(...lines)).toEqual(["details", "paragraph"]));
});
