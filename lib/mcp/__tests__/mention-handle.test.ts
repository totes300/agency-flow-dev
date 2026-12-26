import { describe, expect, it } from "vitest";
import { markdownMentions, markdownToTiptap } from "../markdown-tiptap";
import { runInto } from "../mention-handle";
import { tiptapToMarkdown } from "../tiptap-markdown";

const BOT = "k17abcdefghijklmnopqrstuv0123456";
const HANDLES: Record<string, string> = { [BOT]: `agent:${BOT}`, ada: "ada@x.test", odd: "a.b@c.hu" };
const mentionHandle = (id: string) => HANDLES[id];
const mention = (handle: string) => {
  const id = Object.keys(HANDLES).find((key) => HANDLES[key] === handle);
  return id ? { id, label: "Somebody" } : null;
};

type Inline = { type: string; text?: string; attrs?: unknown; marks?: unknown[] };
const t = (text: string, mark?: string): Inline => ({ type: "text", text, ...(mark ? { marks: [{ type: mark }] } : {}) });
const at = (id: string): Inline => ({ type: "mention", attrs: { id, label: "Somebody" } });
const p = (...content: Inline[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });
const write = (doc: unknown) => tiptapToMarkdown(doc, { mentionHandle });
const back = (doc: unknown) => markdownToTiptap(write(doc), { mention });

describe("words that touch a mention", () => {
  it.each([
    ["an ending of an agent", p(t("Szólj "), at(BOT), t("nak.")), `Szólj @<agent:${BOT}>nak.`],
    ["an ending of a person", p(at("ada"), t("nak")), "@<ada@x.test>nak"],
    ["an ending with an accent", p(at("ada"), t("ért")), "@ada@x.testért"],
    ["an ending that goes on like an address", p(at("ada"), t("-nek.hu")), "@<ada@x.test>-nek.hu"],
    ["a sentence without its space", p(at("ada"), t(".Next")), "@<ada@x.test>.Next"],
    ["a word before it", p(t("cc"), at(BOT), t(" ok")), `cc@<agent:${BOT}> ok`],
    ["an @ before it", p(t("@"), at("ada")), "@@<ada@x.test>"],
    ["two in a row", p(at(BOT), at("ada"), at(BOT)), `@agent:${BOT}@<ada@x.test>@<agent:${BOT}>`],
    ["an ending in bold", p(at(BOT), t("nak", "bold")), `@agent:${BOT}**nak**`],
    ["the start of an address before it", p(t("x @foo."), at("odd")), "x @foo.@<a.b@c.hu>"],
    ["nothing", p(t("Hi "), at("ada"), t(", "), at(BOT), t(".")), `Hi @ada@x.test, @agent:${BOT}.`],
  ])("%s", (_, doc, markdown) => {
    expect(write(doc)).toBe(markdown);
    expect(back(doc)).toEqual(doc);
  });

  it("an ending in a mark markdown drops stays an ending", () => {
    expect(back(p(at(BOT), t("nak", "underline")))).toEqual(p(at(BOT), t("nak")));
  });

  it("in a list, a heading and a table", () => {
    const line = [at(BOT), t("nak")];
    const cell = (type: string) => ({ type, content: [{ type: "paragraph", content: line }] });
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: line },
        { type: "bulletList", content: [cell("listItem")] },
        { type: "table", content: [{ type: "tableRow", content: [cell("tableHeader")] }] },
      ],
    };
    expect(back(doc)).toEqual(doc);
  });

  it("any words on both sides read back", () => {
    const sides = ["", " ", "nak", "-nek", ".", ".hu", "_", "@", "<", ">", "\\", "*", "é", "7", "a.b", "[", "`", "%"];
    for (const id of Object.keys(HANDLES)) {
      for (const a of sides) {
        for (const b of sides) {
          const doc = p(t(`x${a}`), at(id), t(`${b}y`));
          expect(back(doc), write(doc)).toEqual(doc);
        }
      }
    }
  });
});

describe("what is no mention stays none", () => {
  it.each([
    ["typed brackets", p(t(`@<agent:${BOT}>nak and @<ada@x.test>`))],
    ["brackets after a word", p(t(`a@<agent:${BOT}>`))],
    ["brackets apart by a mark markdown drops", p(t("@"), t(`<agent:${BOT}>`, "underline"))],
    ["a name with brackets", p({ type: "mention", attrs: { id: "gone", label: `<agent:${BOT}>` } })],
    ["a name that goes on in brackets", p({ type: "mention", attrs: { id: "gone", label: "<agent" } }, t(`:${BOT}>`))],
    ["code", p(t(`@<agent:${BOT}>`, "code"))],
  ])("%s", (_, doc) => {
    expect(markdownMentions(write(doc))).toEqual([]);
    expect(markdownToTiptap(write(doc), { mention }).content[0].content!.map((n) => n.text ?? "").join("")).toContain("agent");
  });

  it("an id with letters after it names nobody, and an unknown address stays text", () => {
    expect(markdownMentions(`@agent:${BOT}nak`)).toEqual([`agent:${BOT}nak`]);
    expect(markdownToTiptap("@<bob@x.test>nak", { mention })).toEqual(p(t("@<bob@x.test>nak")));
    expect(markdownToTiptap("Adam <ada@x.test>", { mention })).toEqual(p(t("Adam <ada@x.test>")));
  });

  it.each([
    ["bob@x.testnak", "bob@x.test"],
    ["bob@x.testb", "bob@x.test"],
    ["bob@x.test.hu", null],
    ["bob@x.test", null],
    ["rob@x.testnak", null],
    [`agent:${BOT}nak`, `agent:${BOT}`],
    [`agent:${BOT}`, null],
  ])("letters onto a known handle: %s", (handle, known) => {
    expect(runInto(handle, ["bob@x.test", `agent:${BOT}`])).toBe(known);
  });

  it("an address in capitals is the same person", () => {
    expect(markdownToTiptap("@<Ada@X.test>nak", { mention })).toEqual(p(at("ada"), t("nak")));
  });
});
