// @vitest-environment node
import { describe, expect, it } from "vitest";
import { Transform } from "@tiptap/pm/transform";
import { docSchema } from "../schema";
import { appendMarkdown, applyMarkdownEdit, parseMarkdown, replaceAll, type MarkdownSyntax } from "../edit";
import { tiptapToMarkdown } from "../../mcp/tiptap-markdown";

const TASKS: Record<string, { key: string; title: string; done: boolean }> = {
  t1: { key: "FERN-17", title: "Shoot *list*", done: true },
};
const syntax: MarkdownSyntax = {
  read: {
    mention: (email) => (email === "csaba@x.io" ? { id: "u1", label: "Csaba" } : null),
    page: { task: (key) => (key === "FERN-17" ? "t1" : null), doc: (id) => id === "d1" },
  },
  write: { mentionHandle: () => "csaba@x.io", taskLine: (id) => TASKS[id], pageTitle: () => "Kick-off" },
};
const schema = docSchema();
const page = (md: string) => schema.topNodeType.create(null, parseMarkdown(schema, md, syntax.read));
const md = (doc: ReturnType<typeof page>) => tiptapToMarkdown(doc.toJSON(), syntax.write);
const edit = (doc: ReturnType<typeof page>, a: string, b: string) => {
  const tr = new Transform(doc);
  applyMarkdownEdit(tr, a, b, syntax);
  tr.doc.check();
  return tr;
};

const FULL = [
  "# Fern",
  "Launch on @2027-03-26, after the trade show, *Design review*. See [Kick-off](doc:d1) and [FERN-17](task:FERN-17).",
  "- one\n- two\n  - deep",
  "- [ ] Send the files @csaba@x.io\n- [x] FERN-17 Shoot \\*list\\*\n  - [ ] props",
  "> [!NOTE]\n> Careful[^12]",
  "| A | B |\n| --- | --- |\n| 1 | 2 |",
  "---",
  "Last **line**",
].join("\n\n");

describe("page markdown", () => {
  it("reads back exactly what it wrote", () => {
    const doc = page(FULL);
    doc.check();
    expect(md(doc)).toBe(FULL);
  });

  it("a task line stores the task's id and no title", () => {
    const list = page("- [ ] FERN-17 whatever").firstChild!;
    expect(list.firstChild!.attrs).toMatchObject({ taskId: "t1", checked: false });
    expect(list.textContent).toBe("");
  });

  it("an unknown key, page or date stays text", () => {
    const doc = page("- [ ] NOPE-1 a\n\n[x](doc:zz) @2027-13-40");
    expect(doc.textContent).toBe("NOPE-1 a[x](doc:zz) @2027-13-40");
  });
});

describe("agent edits", () => {
  it("changes only the words that differ", () => {
    const tr = edit(page(FULL), "Launch on @2027-03-26, after", "Launch on @2027-04-02, after");
    expect(md(tr.doc)).toBe(FULL.replace("2027-03-26", "2027-04-02"));
    const map = tr.steps[0].getMap();
    let changed = 0;
    map.forEach((a, b) => (changed += b - a));
    expect(changed).toBe(1);
  });

  it("keeps comment anchors and formatting markdown cannot carry", () => {
    const doc = page("The launch is in March, at noon.\n\nNext");
    const marked = new Transform(doc)
      .addMark(1, 11, schema.marks.comment.create({ threadId: "c1" }))
      .addMark(26, 30, schema.marks.underline.create()).doc;
    const after = edit(marked, "in March", "in April").doc;
    expect(after.firstChild!.textContent).toBe("The launch is in April, at noon.");
    expect(after.firstChild!.firstChild!.marks[0].attrs.threadId).toBe("c1");
    expect(after.toString()).toContain("underline");
  });

  it("adds a line to a list, removes a block, spans blocks", () => {
    const doc = page("Intro\n\n- one\n- two\n\nEnd");
    expect(md(edit(doc, "- two", "- two\n- three").doc)).toBe("Intro\n\n- one\n- two\n- three\n\nEnd");
    expect(md(edit(doc, "Intro\n\n", "").doc)).toBe("- one\n- two\n\nEnd");
    expect(md(edit(doc, "Intro", "").doc)).toBe("- one\n- two\n\nEnd");
    expect(md(edit(doc, "two\n\nEnd", "2\n\nThe end").doc)).toBe("Intro\n\n- one\n- 2\n\nThe end");
  });

  it("edits a table cell and a repeated character", () => {
    expect(md(edit(page(FULL), "| 1 | 2 |", "| 1 | 22 |").doc)).toBe(FULL.replace("| 1 | 2 |", "| 1 | 22 |"));
    expect(md(edit(page("aaaa"), "aaaa", "aaa").doc)).toBe("aaa");
    expect(md(edit(page("aaa"), "aaa", "aaaaa").doc)).toBe("aaaaa");
  });

  it("refuses text that is missing, repeated or empty", () => {
    expect(() => edit(page("a b a"), "a", "c")).toThrow(/more than once/);
    expect(() => edit(page("a b"), "z", "c")).toThrow(/not found/);
    expect(() => edit(page("a b"), " ", "c")).toThrow(/empty/);
  });

  it("clearing the page leaves a line; restoring brings everything back", () => {
    const doc = page(FULL);
    const cleared = replaceAll(doc, page("").content).doc;
    expect(cleared.childCount).toBe(1);
    expect(replaceAll(cleared, doc.content).doc.eq(doc)).toBe(true);
    expect(md(edit(page("only"), "only", "").doc)).toBe("");
  });

  it("turns any page into any other, and leaves the blocks both have as they are", () => {
    const blocks = ["one", "two", "three", "## head", "- a\n- b\n- c", "- a\n- c", "- [ ] x\n- [ ] y", "- [ ] y", "> quote", "| A | B |\n| --- | --- |\n| 1 | 2 |", "| A | B |\n| --- | --- |\n| 1 | 3 |", "---"];
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const some = () => Array.from({ length: random(9) }, () => blocks[random(blocks.length)]).join("\n\n<!-- -->\n\n");
    for (let round = 0; round < 1500; round += 1) {
      const [a, b] = [page(some()), page(some() || "x")];
      const tr = replaceAll(a, b.content);
      tr.doc.check();
      expect(tr.doc.eq(b)).toBe(true);
    }
    const tr = replaceAll(page("first\n\nstays\n\nlast"), page("FIRST\n\nstays\n\nLAST").content);
    // A place in the block that stays is not touched by any step.
    expect(tr.mapping.mapResult(10).deletedAcross).toBe(false);
    expect(tr.doc.resolve(tr.mapping.map(10)).parent.textContent).toBe("stays");
  });

  it("appends after the text and fills an empty page", () => {
    const tr = new Transform(page("a"));
    appendMarkdown(tr, "- [ ] b", syntax);
    expect(md(tr.doc)).toBe("a\n\n- [ ] b");
    const empty = new Transform(replaceAll(page("a"), page("").content).doc);
    appendMarkdown(empty, "x", syntax);
    expect(empty.doc.childCount).toBe(1);
  });

  /** Marks every letter of `text` with a comment, so a rewritten line shows. */
  const commented = (doc: ReturnType<typeof page>) => new Transform(doc).addMark(0, doc.content.size, schema.marks.comment.create({ threadId: "c1" })).doc;
  const lostComments = (doc: ReturnType<typeof page>) => {
    let lost = 0;
    doc.descendants((n) => void (n.isText && !n.marks.some((m) => m.type.name === "comment") && (lost += n.text!.length)));
    return lost;
  };
  const p = (...content: object[]) => ({ type: "paragraph", content });
  const t = (text: string) => ({ type: "text", text });
  const build = (...content: object[]) => schema.nodeFromJSON({ type: "doc", content });

  it("an empty last checkbox or bullet changes nothing else in the list", () => {
    const item = (taskId: string | null, ...text: object[]) => ({ type: "taskItem", attrs: { checked: false, taskId }, content: [p(...text)] });
    const doc = commented(build({ type: "taskList", content: [item("t1"), item(null, t("Send it")), item(null)] }));
    const after = edit(doc, "Send", "Mail").doc;
    expect(after.firstChild!.type.name).toBe("taskList");
    expect(after.firstChild!.child(0).attrs.taskId).toBe("t1");
    expect(after.firstChild!.childCount).toBe(3);
    expect(lostComments(after)).toBeLessThanOrEqual(4);
    const li = (...text: object[]) => ({ type: "listItem", content: [p(...text)] });
    const bullets = edit(build({ type: "bulletList", content: [li(t("one")), li()] }), "one", "two").doc;
    expect(bullets.firstChild!.childCount).toBe(2);
    expect(bullets.textContent).toBe("two");
  });

  it("a deleted task's line keeps its link when the line next to it changes", () => {
    const list = { type: "taskList", content: [{ type: "taskItem", attrs: { checked: false }, content: [p(t("a"))] }, { type: "taskItem", attrs: { checked: false, taskId: "gone" }, content: [p()] }] };
    expect(edit(build(list), "a", "b").doc.firstChild!.child(1).attrs.taskId).toBe("gone");
  });

  it("spaces at the end of lines and odd structures keep comments", () => {
    const li = (...content: object[]) => ({ type: "listItem", content });
    const cell = (type: string, ...content: object[]) => ({ type, content });
    const cases: [ReturnType<typeof page>, string, string][] = [
      [build(p(t("one word here "))), "word", "term"],
      [build({ type: "bulletList", content: [li(p(t("one "))), li(p(t("a word ")))] }), "word", "term"],
      [build({ type: "bulletList", content: [li(p(t("first")), p(t("a word")))] }), "word", "term"],
      [build({ type: "heading", attrs: { level: 2 }, content: [t("top"), { type: "hardBreak" }, t("a word")] }), "word", "term"],
      [build(p(t("a word "), { type: "mention", attrs: { id: null, label: "Gone" } })), "word", "term"],
      [
        build({
          type: "table",
          content: [{ type: "tableRow", content: [cell("tableCell", p(t("a word"))), cell("tableCell", { type: "bulletList", content: [li(p(t("x"))), li(p(t("y")))] })] }],
        }),
        "word",
        "term",
      ],
    ];
    for (const [doc, a, b] of cases) {
      const before = commented(doc);
      const after = edit(before, a, b).doc;
      expect(after.textContent.trimEnd()).toBe(before.textContent.replace(a, b).trimEnd());
      expect(lostComments(after)).toBeLessThanOrEqual(4);
      let nodes = 0;
      before.descendants((n) => void (nodes += n.isText ? 0 : 1));
      after.descendants((n) => void (nodes -= n.isText ? 0 : 1));
      expect(nodes).toBe(0);
    }
  });

  it("refuses an edit across blocks that would lose something", () => {
    const li = (...content: object[]) => ({ type: "listItem", content });
    const doc = build({ type: "bulletList", content: [li(p(t("first")), p(t("second"))), li(p(t("third")))] });
    expect(() => edit(doc, "second\n- third", "2\n- 3")).toThrow(/cannot carry/);
  });

  it("a whole block sent back with one new word changes only that word", () => {
    const li = (...content: object[]) => ({ type: "listItem", content });
    const list = commented(build(p(t("Intro")), { type: "bulletList", content: [li(p(t("first")), p(t("second"))), li(p(t("Launch in March")))] }));
    const shown = md(list).slice("Intro\n\n".length);
    const after = edit(list, shown, shown.replace("March", "April")).doc;
    expect(after.child(1).child(0).childCount).toBe(2);
    expect(after.textContent).toBe("IntrofirstsecondLaunch in April");
    expect(lostComments(after)).toBeLessThanOrEqual(5);

    const cell = (...content: object[]) => ({ type: "tableCell", content });
    const table = build({ type: "table", content: [{ type: "tableRow", content: [cell(p(t("March"))), cell({ type: "bulletList", content: [li(p(t("x"))), li(p(t("y")))] })] }] });
    const changed = edit(table, md(table), md(table).replace("March", "April")).doc;
    expect(changed.toString()).toBe(table.toString().replace("March", "April"));
  });

  it("a whole block markdown cannot carry may go or be replaced, but not be rewritten in place", () => {
    const li = (...content: object[]) => ({ type: "listItem", content });
    const list = build(p(t("Intro")), { type: "bulletList", content: [li(p(t("first")), p(t("second"))), li(p(t("third")))] });
    const shown = md(list).slice("Intro\n\n".length);
    expect(md(edit(list, shown, "").doc)).toBe("Intro");
    expect(md(edit(list, shown, "Nothing yet").doc)).toBe("Intro\n\nNothing yet");
    expect(() => edit(list, shown, "- 1st\n- second\n- 3")).toThrow(/cannot carry/);
  });

  it("a tick, a heading level or a new kind of line changes only that", () => {
    const after = edit(commented(page("- [ ] Send the files\n- [ ] Next")), "- [ ] Send", "- [x] Send").doc;
    expect(after.firstChild!.firstChild!.attrs.checked).toBe(true);
    expect(lostComments(after)).toBe(0);
    const heading = edit(commented(page("## Plan\n\nText")), "## Plan", "### Plan").doc;
    expect(heading.firstChild!.attrs.level).toBe(3);
    expect(lostComments(heading)).toBe(0);
    expect(lostComments(edit(commented(page("Plan")), "Plan", "# Plan").doc)).toBe(0);
  });

  it("line breaks around old_text", () => {
    const doc = page("Intro\n\nEnd here\n\nMore");
    expect(md(edit(doc, "\n\nEnd here", "\n\nFinish").doc)).toBe("Intro\n\nFinish\n\nMore");
    expect(md(edit(doc, "\n\nEnd here", "").doc)).toBe("Intro\n\nMore");
    expect(md(edit(doc, "\n\nEnd", " and end").doc)).toBe("Intro and end here\n\nMore");
    expect(md(edit(doc, "End here\n\n", "").doc)).toBe("Intro\n\nMore");
  });

  it("refuses an edit that changes nothing, also a task's own title and tick", () => {
    expect(() => edit(page("hello"), "hello", "hello")).toThrow(/changes nothing/);
    expect(() => edit(page("- [ ] FERN-17 x"), "Shoot", "Film")).toThrow(/change the task/);
    expect(() => edit(page("- [ ] FERN-17 x"), "- [x]", "- [ ]")).toThrow(/change the task/);
  });

  it("random edits: the page always ends up as the edited markdown", () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const words = ["alpha", "beta", "gamma", "delta", "eps", "zeta"];
    const w = () => words[rnd(6)];
    const block = () => [`${w()} ${w()} ${w()}`, `- ${w()}\n- ${w()} ${w()}`, `## ${w()}`, `- [ ] ${w()} ${w()}`, `> ${w()}`][rnd(5)];
    let done = 0;
    for (let i = 0; i < 400; i += 1) {
      const before = md(page(Array.from({ length: 2 + rnd(5) }, block).join("\n\n")));
      const doc = page(before);
      const target = w();
      const at = before.indexOf(target);
      if (at === -1 || before.indexOf(target, at + 1) !== -1) continue;
      const next = `${w()}${rnd(2) ? ` ${w()}` : ""}`;
      if (next === target) continue;
      expect(md(edit(doc, target, next).doc)).toBe(before.replace(target, next));
      done += 1;
    }
    expect(done).toBeGreaterThan(100);
  });
});

it("bullets and a checklist after a blank line stay two lists", () => {
  expect(page("- a\n\n- [ ] b").childCount).toBe(2);
  expect(page("- a\n\n- b").childCount).toBe(1);
});
