import { readFileSync } from "node:fs";

const keys = ["accountId", "region", "availabilityZone", "amiId", "instanceType", "dataVolumeGiB"];
// Preserve the existing public HTTP/HTTPS rules for pre-option configurations.
export function webPorts(webAccess = "proxy") {
  if (webAccess === "private") return [];
  if (webAccess === "native") return [8443];
  if (webAccess === "proxy") return [80, 443];
  throw new Error("Choose private, native or proxy web access");
}
export function validateConfig(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(key => !keys.includes(key) && key !== "webAccess")) throw new Error("Unexpected Crew infrastructure configuration");
  webPorts(value.webAccess);
  for (const key of keys.filter(key => key !== "dataVolumeGiB")) if (typeof value[key] !== "string") throw new Error(`Missing configuration: ${key}`);
  if (!/^\d{12}$/.test(value.accountId)) throw new Error("Set the expected 12-digit AWS account ID");
  if (!/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(value.region) || !new RegExp(`^${value.region}[a-z]$`).test(value.availabilityZone)) throw new Error("Region and availability zone must match");
  if (!/^ami-[a-f0-9]{17}$/.test(value.amiId)) throw new Error("Use an explicit regional Ubuntu AMI ID");
  const pilotSize = value.instanceType === "t3a.small" || value.instanceType === "t3a.medium";
  if (!pilotSize && !/^(?:t3|t3a|m6i|m6a|m7i|m7a)\.(?:large|xlarge|2xlarge)$/.test(value.instanceType)) {
    throw new Error("Select a supported x86-64 instance size");
  }
  if (!Number.isSafeInteger(value.dataVolumeGiB) || value.dataVolumeGiB < 30 || value.dataVolumeGiB > 2048) throw new Error("Data volume must be 30–2048 GiB");
  return Object.freeze({ ...value });
}
export function loadConfig(path = process.env.CREW_CONFIG ?? "config.local.json") {
  return validateConfig(JSON.parse(readFileSync(path, "utf8")));
}
export function checkUserDataSize(script) {
  if (Buffer.byteLength(script, "utf8") > 16 * 1024) throw new Error("EC2 user data exceeds the 16 KiB raw payload limit");
  return script;
}
export function renderBootstrap(volumeId) {
  if (!/^vol-[a-f0-9]{8,17}$/.test(volumeId)) throw new Error("Invalid expected EBS volume identity");
  const root = new URL("../templates/", import.meta.url);
  const utility = readFileSync(new URL("prepare-data.sh", root), "utf8");
  if (utility.includes("CREW_UTILITY_EOF")) throw new Error("Unsafe template delimiter");
  const script = readFileSync(new URL("bootstrap.sh", root), "utf8")
    .replaceAll("@@VOLUME_ID@@", volumeId).replace("@@PREPARE_DATA@@", utility);
  if (/@@[A-Z_]+@@/.test(script)) throw new Error("Unresolved bootstrap template");
  return checkUserDataSize(script);
}
