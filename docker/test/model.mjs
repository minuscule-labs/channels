// Explicit credential-free smoke helper; never started by normal Compose.
import { createServer } from "node:http";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { validateData, DATA_ROOT } from "../data.mjs";

if (process.env.CREW_SMOKE_MODEL !== "1") throw new Error("Controlled model requires the explicit smoke flag");
validateData();
const agent = resolve(DATA_ROOT, "home/.pi/agent"), port = 11439;
mkdirSync(agent, { recursive: true, mode: 0o700 });
const files = {
  "models.json": { providers: { smoke: { baseUrl: `http://127.0.0.1:${port}/v1`, api: "openai-completions", apiKey: "not-a-credential", models: [{ id: "smoke-model" }] } } },
  "settings.json": { defaultProvider: "smoke", defaultModel: "smoke-model" },
};
for (const [name, value] of Object.entries(files)) {
  const path = resolve(agent, name);
  if (existsSync(path) && JSON.stringify(JSON.parse(readFileSync(path, "utf8"))) !== JSON.stringify(value)) throw new Error("Controlled model refuses an existing provider configuration");
  writeFileSync(path, JSON.stringify(value), { mode: 0o600 });
}
let requests = 0;
const model = createServer((request, response) => {
  let body = "";
  request.on("data", chunk => { body += chunk; if (body.length > 5 * 1024 * 1024) request.destroy(); });
  request.on("end", () => {
    let parsed; try { parsed = JSON.parse(body); } catch { response.writeHead(400); response.end(); return; }
    const token = [...JSON.stringify(parsed.messages ?? []).matchAll(/TOKEN-[a-z0-9]+/g)].at(-1)?.[0] ?? "NONE";
    writeFileSync(resolve(DATA_ROOT, "logs/model-proof.json"), JSON.stringify({ requests: ++requests, token, model: parsed.model }), { mode: 0o600 });
    const reply = `pong ${token}`, usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };
    if (!parsed.stream) { response.setHeader("content-type", "application/json"); response.end(JSON.stringify({ id: "smoke", object: "chat.completion", model: parsed.model, usage, choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }] })); return; }
    response.setHeader("content-type", "text/event-stream");
    for (const [delta, finish_reason, extra] of [[{ role: "assistant", content: reply }, null, {}], [{}, "stop", { usage }]]) response.write(`data: ${JSON.stringify({ id: "smoke", object: "chat.completion.chunk", model: parsed.model, choices: [{ index: 0, delta, finish_reason }], ...extra })}\n\n`);
    response.end("data: [DONE]\n\n");
  });
});
model.listen(port, "127.0.0.1", () => console.log(JSON.stringify({ controlledModel: "ready", port })));
process.once("SIGTERM", () => model.close()); process.once("SIGINT", () => model.close());
