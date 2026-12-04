import { describe, it, expect } from "vitest";
import { appendSurfaceInput, browserKeyInput, browserPoint, browserTextInput } from "../src/lib/browser-input";
const base = { key: "v", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false };
describe("managed browser input bridge", () => {
  it("keeps native paste for explicit text, blocks host copy/cut, and does not dispatch while composing", () => {
    expect(browserKeyInput(base)).toEqual({ nativePaste: true });
    expect(browserKeyInput({ ...base, ctrlKey: false, metaKey: true })).toEqual({ nativePaste: true });
    expect(browserKeyInput({ ...base, key: "c" })).toEqual({ unsupportedClipboard: true });
    expect(browserKeyInput({ ...base, key: "x" })).toEqual({ unsupportedClipboard: true });
    expect(browserKeyInput({ ...base, key: "Enter", isComposing: true })).toEqual({});
    expect(browserKeyInput({ ...base, ctrlKey: false, key: "Enter" })).toEqual({ key: "Enter" });
  });
  it("coalesces ordered terminal keystrokes while claiming and bounds pending bytes", () => {
    const queue: Record<string, unknown>[] = [];
    for (const data of "printf 'complete command'\r") expect(appendSurfaceInput(queue, { action: "input", data })).toBe(true);
    expect(queue).toEqual([{ action: "input", data: "printf 'complete command'\r" }]);
    expect(appendSurfaceInput(queue, { action: "input", data: "x".repeat(65536) })).toBe(false);
    expect(appendSurfaceInput(queue, { action: "paste", frameEpoch: 2, text: "composed" })).toBe(true);
    expect(appendSurfaceInput(queue, { action: "paste", frameEpoch: 3, text: "next document" })).toBe(true);
    expect(queue).toHaveLength(3);
  });
});


it("maps viewport coordinates through letterboxes and ignores outside pixels", () => {
  const box = { left: 20, top: 30, width: 600, height: 400 }, viewport = { width: 1000, height: 1000 };
  expect(browserPoint(box, viewport, { x: 320, y: 230 })).toEqual({ x: 500, y: 500 });
  expect(browserPoint(box, viewport, { x: 120, y: 30 })).toEqual({ x: 0, y: 0 });
  expect(browserPoint(box, viewport, { x: 50, y: 230 })).toBeUndefined();
  expect(browserPoint({ ...box, width: 0 }, viewport, { x: 320, y: 230 })).toBeUndefined();
});


it("commits composed text once and leaves ordinary input available", () => {
  expect(browserTextInput("文", true, "insertCompositionText")).toBeUndefined();
  expect(browserTextInput("文", false)).toBe("文");
  expect(browserTextInput("文", false, "insertFromComposition")).toBeUndefined();
  expect(browserTextInput("!", false, "insertText")).toBe("!");
});
