// @vitest-environment jsdom
import { Editor, type JSONContent } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { describe, expect, it } from "vitest";
import { Mention } from "../mention-node";
import { markMentions, typedMentions } from "../mention-marks";

const at = (id: string, quiet?: true) => ({ type: "mention", attrs: { id, label: id, ...(quiet ? { quiet } : {}) } });
const doc = (...content: JSONContent[]) => ({ type: "doc", content: [{ type: "paragraph", content }] });

describe("which mentions were typed", () => {
  const editor = () => new Editor({ extensions: [StarterKit, Markdown, Mention], content: doc(at("typed"), at("mcp", true)) });

  it("the mark survives the editor, and undo of a deletion", () => {
    const e = editor();
    expect([...typedMentions(e.getJSON())]).toEqual([["typed", 1]]);
    e.commands.clearContent();
    expect(typedMentions(e.getJSON()).size).toBe(0);
    e.commands.undo();
    expect([...typedMentions(e.getJSON())]).toEqual([["typed", 1]]);
  });

  it("nothing from HTML or pasted markdown passes for typed", () => {
    const e = editor();
    const html = e.getHTML();
    expect(html).not.toContain("quiet");
    e.commands.setContent(html);
    expect(JSON.stringify(e.getJSON())).toContain('"typed"');
    expect(typedMentions(e.getJSON()).size).toBe(0);
    e.commands.setContent('<p><span data-type="mention" data-id="x" data-label="X" quiet="false">@X</span></p>');
    expect(JSON.stringify(e.getJSON())).toContain('"x"');
    expect(typedMentions(e.getJSON()).size).toBe(0);
    const pasted = e.markdown!.parse('- one\n- [@ id="x" label="X" quiet="false"]');
    expect(JSON.stringify(pasted)).toContain('"mention"');
    expect(typedMentions(pasted).size).toBe(0);
  });

  it("text written over MCP keeps the marks of what it replaces and adds no typed one", () => {
    expect(markMentions(doc(at("a"), at("a"), at("b")), doc(at("a")))).toEqual(doc(at("a"), at("a", true), at("b", true)));
    expect(markMentions(doc(at("a")), doc(at("a", true)))).toEqual(doc(at("a", true)));
  });
});
