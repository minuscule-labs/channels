/** Native paste must reach onPaste. Never bridge the execution host's clipboard. */
export function browserKeyInput(event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean; isComposing?: boolean }): { key?: string; nativePaste?: boolean; unsupportedClipboard?: boolean } {
  if (event.isComposing) return {};
  const modifier = event.ctrlKey || event.metaKey;
  if (modifier && event.key.toLowerCase() === "v") return { nativePaste: true };
  if (modifier && ["c", "x"].includes(event.key.toLowerCase())) return { unsupportedClipboard: true };
  const special = ["Enter", "Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"];
  if (!special.includes(event.key) && !(modifier && /^[az]$/i.test(event.key))) return {};
  return { key: `${event.ctrlKey ? "Control+" : ""}${event.metaKey ? "Meta+" : ""}${event.altKey ? "Alt+" : ""}${event.shiftKey ? "Shift+" : ""}${event.key}` };
}
export function appendSurfaceInput(queue: Record<string, unknown>[], input: Record<string, unknown>): boolean {
  if (JSON.stringify([...queue, input]).length > 64 * 1024 || queue.length >= 32) return false;
  const last = queue.at(-1);
  if (last && last.action === input.action && ["input", "paste"].includes(String(input.action)) && last.frameEpoch === input.frameEpoch) {
    const field = input.action === "input" ? "data" : "text";
    last[field] = String(last[field] ?? "") + String(input[field] ?? "");
  } else queue.push(input);
  return true;
}

/** Map a contain-fitted JPEG through its letterbox, never treat CSS pixels as host pixels. */
export function browserPoint(box: { left: number; top: number; width: number; height: number }, viewport: { width: number; height: number }, point: { x: number; y: number }): { x: number; y: number } | undefined {
  if (box.width <= 0 || box.height <= 0 || viewport.width <= 0 || viewport.height <= 0) return undefined;
  const scale = Math.min(box.width / viewport.width, box.height / viewport.height);
  const x = (point.x - box.left - (box.width - viewport.width * scale) / 2) / scale;
  const y = (point.y - box.top - (box.height - viewport.height * scale) / 2) / scale;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > viewport.width || y > viewport.height) return undefined;
  return { x, y };
}

/** Composition commits once at compositionend; ignore its trailing native input. */
export function browserTextInput(value: string, composing: boolean, inputType = ""): string | undefined {
  if (composing || inputType === "insertCompositionText" || inputType === "insertFromComposition") return undefined;
  return value || undefined;
}
