import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { request } from "node:http";
import { validateData, validateSelectedState, containerConfig } from "./data.mjs";

export async function status(config = containerConfig()) {
  const url = new URL(config.origin);
  const result = await new Promise((resolveStatus, reject) => {
    const call = request("http://127.0.0.1:47415/team/api/status", { headers: { host: url.host }, signal: AbortSignal.timeout(2000) }, response => {
      let text = ""; response.setEncoding("utf8");
      response.on("data", chunk => { text += chunk; if (text.length > 8192) call.destroy(new Error("Status response exceeds its bound")); });
      response.once("end", () => { try { if (response.statusCode !== 200) throw new Error("Hosted service is unavailable"); resolveStatus(JSON.parse(text)); } catch (error) { reject(error); } });
      response.once("error", reject);
    });
    call.once("error", reject); call.end();
  });
  if (typeof result.setupRequired !== "boolean" || !(result.session === null || typeof result.session === "object")) throw new Error("Invalid hosted status");
  return result;
}
export async function healthy() {
  validateData(); const config = containerConfig(); validateSelectedState(config);
  if (!existsSync(resolve(config.stateDirectory, "hosted-auth.key"))) return false;
  const profile = JSON.parse(readFileSync(resolve(config.stateDirectory, "hosted-profile.json"), "utf8"));
  if (profile.kind !== "minucrew-hosted" || profile.origin !== config.origin) return false;
  await status(config); return true;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) { try { process.exitCode = await healthy() ? 0 : 1; } catch { process.exitCode = 1; } }
