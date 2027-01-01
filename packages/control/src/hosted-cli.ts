#!/usr/bin/env node
import { hostConnectorCli } from "./host-connector-cli.ts";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Command, InvalidArgumentError } from "commander";
import { createHostedProductApp, hostedStartupFailure } from "./hosted.ts";
import { loadLocalRuntimes } from "./local-runtimes.ts";
import { recoverHostedAccount } from "./hosted-account-recovery.ts";
import { backupHostedData, restoreHostedData, verifyHostedBackup } from "./hosted-data-recovery.ts";
import { withExistingHostedState, exists as stateEntryExists } from "./hosted-state.ts";
import { createHash } from "node:crypto";
import { hostedBindAddress } from "./hosted-server.ts";

const port=(value:string)=>{const number=Number(value);if(!Number.isSafeInteger(number)||number<1||number>65535)throw new InvalidArgumentError("must be between 1 and 65535");return number;};
const collect=(value:string,values:string[])=>[...values,value];
const bind=(value:string)=>{try{return hostedBindAddress(value);}catch{throw new InvalidArgumentError("must be 127.0.0.1, ::1 or explicit 0.0.0.0");}};
const directory=dirname(fileURLToPath(import.meta.url));
const packaged=(...parts:string[])=>resolve(directory,"..",...parts);
const migrations=(kind:string)=>existsSync(packaged("assets","migrations",kind))?packaged("assets","migrations",kind):undefined;
async function main(){
  if (process.argv[2] === "connect") return hostConnectorCli(process.argv.slice(3));
  if(process.argv[2]==="operator-contract"){
    if(process.argv.length!==3)throw new Error("No contract arguments accepted");
    process.stdout.write(JSON.stringify({kind:"minucrew-hosted-maintenance",version:1,commands:["backup","verify-backup","restore","maintenance-lock"]})+"\n");return;
  }
  if(process.argv[2]==="verify-backup"){
    const command=new Command().name("minu-crew-hosted verify-backup").requiredOption("--backup <path>","completed private backup directory").option("--service-id <id>","expected service identity");
    command.parse(process.argv.slice(3),{from:"user"});const values=command.opts<{backup:string;serviceId?:string}>();
    try{const result=await verifyHostedBackup(values.backup,{conversationsMigrationsFolder:migrations("channels"),relayMigrationsFolder:migrations("agent-host"),expectedServiceId:values.serviceId});process.stdout.write(JSON.stringify({source:"minucrew-recovery",operation:"verify-backup",...result})+"\n");}
    catch{process.stderr.write("Crew backup verification failed; preserve the source bundle for private operator review.\n");process.exitCode=1;}return;
  }
  if(process.argv[2]==="maintenance-lock"){
    const command=new Command().name("minu-crew-hosted maintenance-lock").requiredOption("--data-dir <path>","existing stopped hosted state").option("--destination <path>","new stopped-service backup destination");
    command.parse(process.argv.slice(3),{from:"user"});const values=command.opts<{dataDir:string;destination?:string}>();
    const held=async(result:{serviceId:string;manifestDigest?:string;workspaceRootDigest:string;restored:boolean})=>{
      const release=new Promise<void>((resolveRelease,reject)=>{let text="";process.stdin.setEncoding("utf8");process.stdin.on("data",chunk=>{text+=chunk;if(text.length>32){reject(new Error());process.stdin.pause();}else if(text==="release\n"){resolveRelease();process.stdin.pause();}});process.stdin.once("end",()=>reject(new Error()));process.stdin.once("error",()=>reject(new Error()));});
      process.stdout.write(JSON.stringify({kind:"minucrew-maintenance-lock",version:1,serviceId:result.serviceId,manifestDigest:result.manifestDigest??null,workspaceRootDigest:result.workspaceRootDigest,restored:result.restored})+"\n");await release;
    };
    try{if(values.destination)await backupHostedData(values.dataDir,values.destination,{conversationsMigrationsFolder:migrations("channels"),relayMigrationsFolder:migrations("agent-host"),whileLocked:held});else await withExistingHostedState(values.dataDir,async({directory,profile})=>held({serviceId:profile.serviceId,workspaceRootDigest:createHash("sha256").update(profile.workspaceRoot).digest("hex"),restored:await stateEntryExists(resolve(directory,"restore-complete.json"))}));}
    catch{process.stderr.write("Crew maintenance lease failed; preserve the operation fence and private evidence.\n");process.exitCode=1;}return;
  }
  if(process.argv[2]==="backup" || process.argv[2]==="restore"){
    const restoring=process.argv[2]==="restore", recovery=new Command().name(`minu-crew-hosted ${process.argv[2]}`)
      .requiredOption("--data-dir <path>",restoring?"new private restore destination; existing directories refused":"existing dedicated hosted state; stop Crew first");
    if(restoring)recovery.requiredOption("--backup <path>","completed private Crew backup directory").requiredOption("--cwd <path>","existing replacement project folder; project files are not restored").option("--origin <url>","explicit replacement approved origin").option("--service-id <id>","require this expected backup service identity");
    else recovery.requiredOption("--destination <path>","new private backup directory; existing directories refused");
    recovery.parse(process.argv.slice(3),{from:"user"});
    const values=recovery.opts<{dataDir:string;destination:string;backup:string;cwd:string;origin?:string;serviceId?:string}>();
    const schema={conversationsMigrationsFolder:migrations("channels"),relayMigrationsFolder:migrations("agent-host")};
    try{
      const result=restoring?await restoreHostedData(values.backup,values.dataDir,values.cwd,{...schema,origin:values.origin,expectedServiceId:values.serviceId}):await backupHostedData(values.dataDir,values.destination,schema);
      process.stdout.write(JSON.stringify({source:"minucrew-recovery",operation:process.argv[2],...result})+"\n");
    }catch{process.stderr.write("Crew data recovery failed. Preserve the source and any incomplete destination; verify private owned state, schema, available source folder and that Crew is stopped. Retry only with a new destination.\n");process.exitCode=1;}
    return;
  }
  if(process.argv[2]==="recover-account"){
    const recovery=new Command().name("minu-crew-hosted recover-account").description("Issue an offline reset link for an existing account; stop hosted service first")
      .requiredOption("--data-dir <path>","existing dedicated hosted state directory")
      .requiredOption("--account <name>","exact existing account name");
    recovery.parse(process.argv.slice(3),{from:"user"});
    const options=recovery.opts<{dataDir:string;account:string}>();
    try{const result=await recoverHostedAccount(options.dataDir,options.account);process.stdout.write(`Password reset link (expires ${result.expiresAt}): ${result.resetUrl}\n`);}
    catch{process.stderr.write("Account recovery failed. Stop the hosted service and verify the existing private hosted state, service OS user and exact active account name. No account was re-enabled.\n");process.exitCode=1;}
    return;
  }
  const command=new Command().name("minu-crew-hosted").description("Run a foreground same-server MinuCrew preview behind the approved origin")
    .requiredOption("--data-dir <path>","dedicated hosted state directory; never the installed local profile")
    .requiredOption("--origin <url>","approved public HTTPS origin (HTTP loopback for disposable preview)")
    .requiredOption("--cwd <path>","operator-controlled workspace source folder")
    .option("--port <number>","hosted ingress port",port,47415)
    .option("--host <address>","listen on loopback or explicitly bind 0.0.0.0 for native HTTPS or an isolated container",bind,"127.0.0.1")
    .option("--tls-cert <path>","native HTTPS certificate chain in PEM format (requires --tls-key)")
    .option("--tls-key <path>","native HTTPS private key in PEM format (requires --tls-cert)")
    .option("--web-dir <path>","built web assets")
    .option("--agent <key=adapter>","operator-configured workspace agent; repeat for multiple agents",collect,[])
    .option("--connected-agent <key=adapter>","device-only agent with explicit approval and no local fallback",collect,[])
    .option("--runtime-module <path>","operator Pi Runtime module override")
    .option("--codex-runtime-module <path>","operator Codex Runtime module override")
    .option("--claude-code-runtime-module <path>","operator Claude Code Runtime module override");
  command.addHelpText("after", "\nOffline recovery: minu-crew-hosted recover-account --data-dir <existing> --account <exact-name>\nStop the hosted service first; run as its OS user. No Runtime or agent is started.\n");
  command.addHelpText("after", "\nManual data backup: minu-crew-hosted backup --data-dir <existing> --destination <new-backup>\nFresh restore: minu-crew-hosted restore --backup <backup> --data-dir <new-state> --cwd <existing-project-folder>\nRestored accounts require recover-account; agents require Enable then Start. Project files/native history are excluded.\n");
  command.addHelpText("after", "\nConnect a personal device: minu-crew-hosted connect --help\n");
  command.parse(process.argv);
  const options=command.opts<{dataDir:string;origin:string;cwd:string;port:number;host:ReturnType<typeof hostedBindAddress>;tlsCert?:string;tlsKey?:string;webDir?:string;agent:string[];connectedAgent:string[];runtimeModule?:string;codexRuntimeModule?:string;claudeCodeRuntimeModule?:string}>();
  const local = options.agent.length || options.connectedAgent.length ? options.agent : ["builder=codex"];
  const agents=[...local,...options.connectedAgent].map((value,index)=>{
    const match=/^([A-Za-z0-9_-]{1,48})=([A-Za-z0-9_-]{1,80})$/.exec(value);if(!match)throw new Error("Agents must use key=adapter");return{key:match[1]!,adapter:match[2]!,label:match[1]!,connectedOnly:index>=local.length};
  });
  const runtimes=await loadLocalRuntimes({pi:options.runtimeModule,codex:options.codexRuntimeModule,claudeCode:options.claudeCodeRuntimeModule});
  const app=await createHostedProductApp({dataDirectory:options.dataDir,origin:options.origin,workspaceRoot:options.cwd,port:options.port,host:options.host,tlsCert:options.tlsCert,tlsKey:options.tlsKey,agents,runtimes,
    webDirectory:options.webDir??(existsSync(packaged("assets","web"))?packaged("assets","web"):resolve(directory,"../../../..","packages/web/dist")),
    conversationsMigrationsFolder:migrations("channels"),relayMigrationsFolder:migrations("agent-host"),onDiagnostic:event=>process.stderr.write(JSON.stringify({source:"minucrew-hosted",...event})+"\n")});
  process.stdout.write(JSON.stringify({source:"minucrew-hosted",event:"listening",origin:app.origin,teamUrl:app.origin+"/team"})+"\n");
  if(app.setupUrl)process.stdout.write(`First owner setup (one-time operator link): ${app.setupUrl}\n`);
  process.stderr.write("Workspace agents use the service OS user's full file/command access. Their working directory is not a sandbox.\n");
  let closing=false;const close=async()=>{if(closing)return;closing=true;try{await app.close();process.exit(0);}catch{process.exit(1);}};
  process.once("SIGINT",()=>void close());process.once("SIGTERM",()=>void close());
}
main().catch(error=>{process.stderr.write(JSON.stringify({source:"minucrew-hosted",event:"startup-failed",...hostedStartupFailure(error)})+"\n");process.exitCode=1;});
