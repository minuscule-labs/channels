import { mkdirSync, writeFileSync } from "node:fs";
import { loadConfig, renderBootstrap, webPorts } from "./config.mjs";

const config = loadConfig(process.argv[2] ?? "config.example.json");
const ports = webPorts(config.webAccess);
const payload = renderBootstrap("vol-0123456789abcdef0");
mkdirSync("rendered", { recursive: true, mode: 0o700 });
writeFileSync("rendered/user-data.sh", payload, { mode: 0o600 });
writeFileSync("rendered/summary.json", JSON.stringify({ config, rawUserDataBytes: Buffer.byteLength(payload), note: "Offline rendering with a placeholder volume ID only. Not an AWS diff, quote or deployment proof. Example AMI is deliberately invalid and must be replaced.", resources: ["one Ubuntu x86-64 EC2 instance; no application installed", ports.length ? `public subnet and EIP; ingress TCP${ports.join("/")}, no listeners` : "public subnet and EIP; no inbound ports", "SSM-only instance permissions", "protected retained encrypted gp3 data volume", "protected retained private versioned S3 backup bucket; no host access yet"] }, null, 2) + "\n", { mode: 0o600 });
console.log("Rendered foundation preview to rendered/. No AWS credentials or calls were used.");
