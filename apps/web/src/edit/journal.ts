import { createContext } from "react";
import type { Client, Tab } from "../client";
export const Scope = createContext<{ c: Client; t: Tab } | null>(null);
interface Delta {
  at: number;
  before: string;
  after: string;
  cursor: [number, number];
  end: [number, number];
}
// Offsets in this journal always refer to the original string, including CRs.
export function difference(a: string, b: string) {
  let at = 0,
    left = a.length,
    right = b.length;
  while (at < left && at < right && a[at] === b[at]) at++;
  while (left > at && right > at && a[left - 1] === b[right - 1]) {
    left--;
    right--;
  }
  return { at, before: a.slice(at, left), after: b.slice(at, right) };
}
export class Journal {
  undo: Delta[] = [];
  redo: Delta[] = [];
  size = 0;
  time = 0;
  selection: [number, number] = [0, 0];
  scroll = 0;
  mode = "Visual";
  visualScroll = 0;
  constructor(public text: string) {}
  select(a: number, b: number) {
    this.selection = [a, b];
  }
  display(m: string) {
    this.mode = m;
  }
  change(next: string, end: [number, number], typing = false) {
    if (this.text === next) {
      this.selection = end;
      return;
    }
    const delta = {
      ...difference(this.text, next),
      cursor: this.selection,
      end,
    };
    const prev = this.undo.at(-1);
    if (
      typing &&
      Date.now() - this.time < 500 &&
      prev &&
      prev.at + prev.after.length === delta.at &&
      !prev.before &&
      !delta.before &&
      prev.after.length < 128
    ) {
      prev.after += delta.after;
      prev.end = end;
    } else this.undo.push(delta);
    this.time = typing ? Date.now() : 0;
    this.redo = [];
    this.size += delta.before.length + delta.after.length;
    while (
      (this.size > 4_194_304 || this.undo.length > 500) &&
      this.undo.length > 1
    ) {
      const first = this.undo.shift();
      if (first) this.size -= first.before.length + first.after.length;
    }
    this.text = next;
    this.selection = end;
  }
  travel(back: boolean) {
    const delta = (back ? this.undo : this.redo).pop();
    if (!delta) return false;
    const { at, after, before } = delta;
    this.text =
      this.text.slice(0, at) +
      (back ? before : after) +
      this.text.slice(at + (back ? after : before).length);
    this.selection = back ? delta.cursor : delta.end;
    (back ? this.redo : this.undo).push(delta);
    this.time = 0;
    return true;
  }
}
const tabs = new WeakMap<Tab, Map<string, Journal>>();
export function forgetEditors(t: Tab) {
  tabs.delete(t);
}
export function journal(t: Tab | null, id: string, text: string) {
  if (!t) return new Journal(text);
  let docs = tabs.get(t);
  if (!docs) {
    docs = new Map();
    tabs.set(t, docs);
  }
  let doc = docs.get(id);
  if (!doc || doc.text !== text) {
    doc = new Journal(text);
    docs.set(id, doc);
  }
  return doc;
}
export function sourceOffset(text: string, offset: number) {
  if (!text.includes("\r")) return offset;
  for (let i = 0; i < offset; i++)
    if (text[i] === "\r" && text[i + 1] === "\n") {
      i++;
      offset++;
    }
  return Math.min(offset, text.length);
}
export function viewOffset(text: string, offset: number) {
  return text.includes("\r")
    ? text.slice(0, offset).replaceAll("\r\n", "\n").length
    : offset;
}
