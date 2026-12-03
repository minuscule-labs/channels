import { createHash, randomUUID } from "node:crypto";
import { mkdir, chmod, writeFile, readdir, lstat, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import { browserAdapter } from "./browser-native.ts";
import { TerminalSessionError, type TerminalSessionScope } from "./terminal-sessions.ts";
import { SurfaceControl } from "./work-surface-control.ts";

export interface ManagedBrowserView { id: string; workspaceId: string; conversationId: string; host: "local"; state: "running" | "closed"; url: string; title: string; width: number; height: number; canGoBack: boolean; canGoForward: boolean; inputEpoch: number }
export type BrowserAction = { action: "navigate"; url: string } | { action: "back" | "forward" | "reload" | "close" }
 | { action: "viewport"; width: number; height: number } | { action: "click" | "move"; frameEpoch: number; x: number; y: number; button?: "left" | "right" }
 | { action: "wheel"; frameEpoch: number; x: number; y: number; atX?: number; atY?: number } | { action: "key"; frameEpoch: number; key: string } | { action: "paste"; frameEpoch: number; text: string };
interface Session { scope: TerminalSessionScope; view: ManagedBrowserView; page: Page; control: SurfaceControl; capturing?: Promise<Buffer>; frame?: Buffer; frameAt?: number; frameEpoch?: number }
const key = (scope: TerminalSessionScope) => JSON.stringify([scope.identityId, scope.workspaceId, scope.conversationId]);
export function browserUrl(value: unknown): string {
  if (typeof value !== "string" || value.length > 4096) throw new TerminalSessionError("Browser URL is invalid", 400);
  try { const url = new URL(value); if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error(); return url.href; }
  catch { throw new TerminalSessionError("Browser requires HTTP(S) without URL credentials", 400); }
}
export class BrowserSessions {
  private contexts = new Map<string, Promise<BrowserContext>>();
  private closingContexts = new Map<string, Promise<void>>();
  private sessions = new Map<string, Session>();
  private closed = false;
  private creationGeneration = 0;
  private readonly deletionFences = new Set<string>();
  private creations = 0;
  private creatingByScope = new Map<string, number>();
  constructor(private readonly root: string, private readonly adapter = browserAdapter) {}
  support() { const { state, message } = this.adapter(); return { state, message }; }
  list(scope: TerminalSessionScope) { return [...this.sessions.values()].filter(s => key(s.scope) === key(scope)).map(s => ({ ...s.view })); }
  private require(scope: TerminalSessionScope, id: string): Session { const s = this.sessions.get(id); if (!s || key(s.scope) !== key(scope)) throw new TerminalSessionError("Browser session unavailable in this scope", 404); return s; }
  control(scope: TerminalSessionScope, id: string) { return this.require(scope, id).control; }
  creationVersion(): number { return this.creationGeneration; }
  private checkCreation(scope: TerminalSessionScope, version: number) {
    if (this.closed || version !== this.creationGeneration || this.deletionFences.has(scope.conversationId)) throw new TerminalSessionError("Browser scope changed; retry", 409);
  }
  async create(scope: TerminalSessionScope, authorize: () => Promise<void>, version = this.creationGeneration): Promise<ManagedBrowserView> {
    this.checkCreation(scope, version);
    const admitted = async () => { await authorize(); this.checkCreation(scope, version); };
    const scopeKey = key(scope), count = this.creatingByScope.get(scopeKey) ?? 0;
    if (count + this.list(scope).filter(s => s.state === "running").length >= 4 || [...this.sessions.values()].filter(s => s.view.state === "running").length + this.creations >= 16 || this.creations >= 4) throw new TerminalSessionError("Browser creation queue full", 409);
    this.creations++; this.creatingByScope.set(scopeKey, count + 1);
    try { return await this.createPage(scope, admitted); } finally { this.creations--; const remaining = (this.creatingByScope.get(scopeKey) ?? 1) - 1; if (remaining) this.creatingByScope.set(scopeKey, remaining); else this.creatingByScope.delete(scopeKey); }
  }
  private async createPage(scope: TerminalSessionScope, authorize: () => Promise<void>): Promise<ManagedBrowserView> {
    for (const [id, session] of this.sessions) if (session.view.state === "closed") this.sessions.delete(id);
    for (const [scopeKey, context] of this.contexts) if (![...this.sessions.values()].some(s => key(s.scope) === scopeKey && s.view.state === "running")) {
      // Keep the profile reserved until Chromium has actually released its lock.
      if (this.creations === 1) {
        let closing = this.closingContexts.get(scopeKey);
        if (!closing) {
          closing = (async () => {
            await (await context.catch(() => undefined))?.close();
            if (this.contexts.get(scopeKey) === context) this.contexts.delete(scopeKey);
          })();
          this.closingContexts.set(scopeKey, closing);
          void closing.then(() => { if (this.closingContexts.get(scopeKey) === closing) this.closingContexts.delete(scopeKey); }, () => {});
        }
        await closing;
      }
    }
    if (this.closed || this.sessions.size >= 16 || this.list(scope).filter(s => s.state === "running").length >= 4) throw new TerminalSessionError("Browser host session limit reached", 409);
    const adapter = this.adapter();
    if (!adapter.chromium) throw new TerminalSessionError(adapter.message!, 409);
    const contextKey = key(scope);
    await this.closingContexts.get(contextKey);
    await authorize();
    if (this.closed) throw new TerminalSessionError("Browser host closed", 409);
    if (!this.contexts.has(contextKey)) {
      if (this.contexts.size >= 8) throw new TerminalSessionError("Browser host profile limit reached", 409);
      const flight = (async () => {
        const directory = join(this.root, createHash("sha256").update(contextKey).digest("hex"));
        await mkdir(directory, { recursive: true, mode: 0o700 }); await chmod(directory, 0o700);
        await writeFile(`${directory}.scope.json`, JSON.stringify(scope), { mode: 0o600 });
        await authorize();
        const context = await adapter.chromium!.launchPersistentContext(directory, {
          headless: true, chromiumSandbox: true, viewport: { width: 1024, height: 720 },
          // Crew owns these signals and must finish app cleanup before exiting.
          handleSIGINT: false, handleSIGTERM: false,
          acceptDownloads: false, serviceWorkers: "block", timeout: 15000,
        });
        context.setDefaultTimeout(3000); context.setDefaultNavigationTimeout(8000);
        await context.route("**/*", route => { const protocol = new URL(route.request().url()).protocol; return ["http:", "https:"].includes(protocol) ? route.continue() : route.abort(); });
        for (const page of context.pages()) await page.close();
        context.on("page", page => { page.on("popup", popup => { void popup.close().catch(() => undefined); }); page.on("dialog", dialog => { void dialog.dismiss().catch(() => undefined); }); page.on("filechooser", () => { /* Deliberately no host path/upload bridge. */ }); page.on("download", download => { void download.cancel().catch(() => undefined); }); });
        return context;
      })();
      this.contexts.set(contextKey, flight);
      void flight.catch(() => { if (this.contexts.get(contextKey) === flight) this.contexts.delete(contextKey); });
    }
    let context: BrowserContext;
    try { context = await this.contexts.get(contextKey)!; } catch { throw new TerminalSessionError("Managed Chromium failed to launch with sandbox enabled; check host provisioning", 409); }
    await authorize();
    if (this.closed || this.sessions.size >= 16 || this.list(scope).filter(s => s.state === "running").length >= 4) throw new TerminalSessionError("Browser host session limit reached", 409);
    const page = await context.newPage();
    const session: Session = { scope, page, control: new SurfaceControl(), view: { id: `browser_${randomUUID().replaceAll("-", "")}`, workspaceId: scope.workspaceId, conversationId: scope.conversationId, host: "local", state: "running", url: "about:blank", title: "New browser", width: 1024, height: 720, canGoBack: false, canGoForward: false, inputEpoch: 1 } };
    this.sessions.set(session.view.id, session);
    page.on("framenavigated", frame => { if (frame === page.mainFrame()) session.view.inputEpoch++; });
    page.on("close", () => { session.view.state = "closed"; session.frame = undefined; });
    await authorize(); return { ...session.view };
  }
  async state(scope: TerminalSessionScope, id: string): Promise<ManagedBrowserView> {
    const s = this.require(scope, id);
    if (s.view.state === "running") {
      s.view.url = s.page.url().slice(0, 4096); s.view.title = (await s.page.title().catch(() => "Browser")).slice(0, 160);
      // This CDP session is private to the host, never a client protocol endpoint.
      const cdp = await s.page.context().newCDPSession(s.page);
      try { const history = await cdp.send("Page.getNavigationHistory"); s.view.canGoBack = history.currentIndex > 0; s.view.canGoForward = history.currentIndex < history.entries.length - 1; } finally { await cdp.detach(); }
    }
    return { ...s.view };
  }
  async frame(scope: TerminalSessionScope, id: string): Promise<Buffer> {
    const s = this.require(scope, id);
    if (this.closed || s.view.state !== "running") throw new TerminalSessionError("Browser page closed", 409);
    if (s.frame && s.frameEpoch === s.view.inputEpoch && Date.now() - (s.frameAt ?? 0) < 200) return s.frame;
    if (!s.capturing) {
      const epoch = s.view.inputEpoch;
      s.capturing = s.page.screenshot({ type: "jpeg", quality: 65, timeout: 3000 }).then(buffer => {
        if (epoch !== s.view.inputEpoch) throw new TerminalSessionError("Browser changed while capturing; retry", 409);
        if (buffer.length > 1024 * 1024) throw new TerminalSessionError("Browser frame exceeds limit", 413);
        s.frame = buffer; s.frameAt = Date.now(); s.frameEpoch = epoch; return buffer;
      }).finally(() => { s.capturing = undefined; });
    }
    return s.capturing;
  }
  async snapshot(scope: TerminalSessionScope, id: string) {
    const s = this.require(scope, id);
    const epoch = s.view.inputEpoch;
    const cdp = await s.page.context().newCDPSession(s.page);
    let content: { text: string; aria: string };
    try {
      // Fixed host-owned read, not a JavaScript API. Bound traversal and serialization
      // before crossing CDP; don't transfer an arbitrarily large DOM then truncate it.
      const expression = `(() => {
        let text = "", aria = "", count = 0;
        const walker = document.createTreeWalker(document.body ?? document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        while (walker.nextNode() && count++ < 4096 && (text.length < 24000 || aria.length < 24000)) {
          const node = walker.currentNode;
          if (node.nodeType === Node.TEXT_NODE) {
            const parent = node.parentElement;
            if (parent && !["SCRIPT", "STYLE", "NOSCRIPT"].includes(parent.tagName) && parent.getClientRects().length) text += (node.nodeValue ?? "").slice(0, Math.max(0, 24000 - text.length)) + "\\n";
          } else if (node instanceof HTMLElement && aria.length < 24000 && node.getClientRects().length) {
            const tag = node.tagName.toLowerCase(), role = node.getAttribute("role");
            if (role || ["input", "button", "a", "textarea", "select", "h1", "h2", "h3"].includes(tag)) {
              const label = (node.getAttribute("aria-label") ?? node.getAttribute("title") ?? node.getAttribute("placeholder") ?? "").slice(0, 200);
              const value = node instanceof HTMLInputElement && node.type !== "password" ? node.value.slice(0, 200) : "";
              aria += (role || tag) + " " + label + (value ? " value=" + value : "") + "\\n";
            }
          }
        }
        return { text: text.slice(0, 24000), aria: aria.slice(0, 24000) };
      })()`;
      const evaluated = await cdp.send("Runtime.evaluate", { expression, returnByValue: true, timeout: 2000 });
      if (evaluated.exceptionDetails || !evaluated.result.value) throw new TerminalSessionError("Page snapshot unavailable", 409);
      content = evaluated.result.value;
    } finally { await cdp.detach(); }
    const { text, aria } = content;
    const result = { session: await this.state(scope, id), text, aria, jpeg: (await this.frame(scope, id)).toString("base64"), control: s.control.state() };
    if (epoch !== s.view.inputEpoch) throw new TerminalSessionError("Page changed during snapshot; retry", 409);
    return result;
  }
  async act(scope: TerminalSessionScope, id: string, input: BrowserAction) {
    const s = this.require(scope, id), p = s.page;
    if (this.closed || s.view.state !== "running") throw new TerminalSessionError("Browser page closed", 409);
    if (["click", "move", "wheel", "key", "paste"].includes(input.action) && (input as { frameEpoch?: number }).frameEpoch !== s.view.inputEpoch) throw new TerminalSessionError("Browser frame is stale; refresh state", 409);
    switch (input.action) {
      case "navigate": await p.goto(browserUrl(input.url), { waitUntil: "domcontentloaded" }); break;
      case "back": await p.goBack({ waitUntil: "domcontentloaded" }); break;
      case "forward": await p.goForward({ waitUntil: "domcontentloaded" }); break;
      case "reload": await p.reload({ waitUntil: "domcontentloaded" }); break;
      case "close": await p.close(); break;
      case "viewport":
        if (![input.width, input.height].every(Number.isSafeInteger) || input.width < 320 || input.width > 1920 || input.height < 240 || input.height > 1200) throw new TerminalSessionError("Browser viewport is invalid", 400);
        await p.setViewportSize({ width: input.width, height: input.height }); s.view.inputEpoch++; s.view.width = input.width; s.view.height = input.height; break;
      case "click": case "move":
        if (![input.x, input.y].every(Number.isFinite) || input.x < 0 || input.y < 0 || input.x > s.view.width || input.y > s.view.height || (input.button && !["left", "right"].includes(input.button))) throw new TerminalSessionError("Browser coordinates are invalid", 400);
        if (input.action === "move") await p.mouse.move(input.x, input.y);
        else await p.mouse.click(input.x, input.y, { button: input.button ?? "left" }); break;
      case "wheel":
        if (![input.x, input.y].every(n => Number.isFinite(n) && Math.abs(n) <= 2000)) throw new TerminalSessionError("Wheel delta invalid", 400);
        if (input.atX !== undefined || input.atY !== undefined) {
          if (!Number.isFinite(input.atX) || !Number.isFinite(input.atY) || input.atX! < 0 || input.atY! < 0 || input.atX! > s.view.width || input.atY! > s.view.height) throw new TerminalSessionError("Wheel position invalid", 400);
          await p.mouse.move(input.atX!, input.atY!);
        }
        await p.mouse.wheel(input.x, input.y); break;
      case "key":
        if (typeof input.key !== "string" || !/^(?:(?:Control|Alt|Meta|Shift)\+){0,3}(?:[A-Za-z0-9]|Enter|Tab|Backspace|Delete|Escape|ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Space)$/.test(input.key)) throw new TerminalSessionError("Unsupported browser key", 400);
        if (input.key === "Shift+Escape") throw new TerminalSessionError("Browser chrome shortcut unsupported", 400);
        if (/(?:Control|Meta)\+(?:[vcx])$/i.test(input.key)) throw new TerminalSessionError("Host clipboard shortcuts are unsupported; send explicit text", 400);
        if (/(?:Control|Meta|Alt)\+/.test(input.key) && !/^(?:(?:Control|Meta|Alt|Shift)\+){1,3}(?:[AaZzYy]|ArrowLeft|ArrowRight|Home|End|Backspace|Delete)$/.test(input.key)) throw new TerminalSessionError("Browser chrome shortcuts are unsupported; use explicit page actions", 400);
        await p.keyboard.press(input.key); break;
      case "paste":
        if (typeof input.text !== "string" || Buffer.byteLength(input.text) > 16384) throw new TerminalSessionError("Browser text too large", 413);
        await p.keyboard.insertText(input.text); break;
      default: throw new TerminalSessionError("Unsupported browser action", 400);
    }
    return { ok: true };
  }
  private assertConversationsIdle(ids: string[]) {
    if ([...this.creatingByScope].some(([scope, count]) => count && ids.includes(JSON.parse(scope)[2]))
      || [...this.sessions.values()].some(session => ids.includes(session.scope.conversationId) && session.view.state === "running")) {
      throw new TerminalSessionError("Close this Conversation's browser pages before deleting it", 409);
    }
  }
  fenceConversationDeletion(ids: string[]): () => void {
    this.assertConversationsIdle(ids);
    this.creationGeneration++;
    for (const id of ids) this.deletionFences.add(id);
    return () => { for (const id of ids) this.deletionFences.delete(id); };
  }
  async purgeConversations(ids: string[]): Promise<void> {
    const release = this.fenceConversationDeletion(ids);
    try {
      // Sidecars retain ownership across host recreation; paths always derive from
      // the verified scope hash, never from user-provided filesystem input.
      let names: string[];
      try { names = await readdir(this.root); } catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
      for (const name of names.filter(name => /^[a-f0-9]{64}\.scope\.json$/.test(name))) {
        const metadataPath = join(this.root, name), stat = await lstat(metadataPath);
        if (!stat.isFile() || stat.size > 8192 || (stat.mode & 0o077) || stat.uid !== process.getuid?.()) throw new TerminalSessionError("Private browser profile metadata unavailable", 409);
        const scope = JSON.parse(await readFile(metadataPath, "utf8")) as TerminalSessionScope;
        if (![scope.identityId, scope.workspaceId, scope.conversationId].every(value => typeof value === "string" && /^[\w-]{1,200}$/.test(value))) throw new TerminalSessionError("Private browser profile scope invalid", 409);
        const scopeKey = key(scope), digest = createHash("sha256").update(scopeKey).digest("hex");
        if (name !== `${digest}.scope.json`) throw new TerminalSessionError("Private browser profile scope invalid", 409);
        if (!ids.includes(scope.conversationId)) continue;
        await this.closingContexts.get(scopeKey);
        const context = this.contexts.get(scopeKey);
        if (context) await (await context).close();
        this.contexts.delete(scopeKey);
        await rm(join(this.root, digest), { recursive: true, force: true });
        await rm(metadataPath);
      }
      for (const [id, session] of this.sessions) if (ids.includes(session.scope.conversationId)) this.sessions.delete(id);
    } finally { release(); }
  }
  async close(): Promise<void> { this.closed = true; await Promise.all([...this.contexts.values()].map(async p => { await (await p).close(); }).map(p => p.catch(() => undefined))); this.contexts.clear(); }
}
