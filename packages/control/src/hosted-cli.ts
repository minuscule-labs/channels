#!/usr/bin/env node
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Command, InvalidArgumentError } from "commander";
import { createHostedProductApp, hostedStartupFailure } from "./hosted.ts";
import { loadLocalRuntimes } from "./local-runtimes.ts";
import { recoverHostedAccount } from "./hosted-account-recovery.ts";

const port=(value:string)=>{const number=Number(value);if(!Number.isSafeInteger(number)||number<1||number>65535)throw new InvalidArgumentError("must be between 1 and 65535");return number;};
const collect=(value:string,values:string[])=>[...values,value];
const directory=dirname(fileURLToPath(import.meta.url));
const packaged=(...parts:string[])=>resolve(directory,"..",...parts);
const migrations=(kind:string)=>existsSync(packaged("assets","migrations",kind))?packaged("assets","migrations",kind):undefined;
async function main(){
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
    .option("--port <number>","loopback ingress port",port,47415)
    .option("--web-dir <path>","built web assets")
    .option("--agent <key=adapter>","operator-configured workspace agent; repeat for multiple agents",collect,[])
    .option("--runtime-module <path>","operator Pi Runtime module override")
    .option("--codex-runtime-module <path>","operator Codex Runtime module override")
    .option("--claude-code-runtime-module <path>","operator Claude Code Runtime module override");
  command.addHelpText("after", "\nOffline recovery: minu-crew-hosted recover-account --data-dir <existing> --account <exact-name>\nStop the hosted service first; run as its OS user. No Runtime or agent is started.\n");
  command.parse(process.argv);
  const options=command.opts<{dataDir:string;origin:string;cwd:string;port:number;webDir?:string;agent:string[];runtimeModule?:string;codexRuntimeModule?:string;claudeCodeRuntimeModule?:string}>();
  const agents=(options.agent.length?options.agent:["builder=codex"]).map(value=>{
    const match=/^([A-Za-z0-9_-]{1,48})=([A-Za-z0-9_-]{1,80})$/.exec(value);if(!match)throw new Error("Agents must use key=adapter");return{key:match[1]!,adapter:match[2]!,label:match[1]!};
  });
  const runtimes=await loadLocalRuntimes({pi:options.runtimeModule,codex:options.codexRuntimeModule,claudeCode:options.claudeCodeRuntimeModule});
  const app=await createHostedProductApp({dataDirectory:options.dataDir,origin:options.origin,workspaceRoot:options.cwd,port:options.port,agents,runtimes,
    webDirectory:options.webDir??(existsSync(packaged("assets","web"))?packaged("assets","web"):resolve(directory,"../../../..","packages/web/dist")),
    conversationsMigrationsFolder:migrations("channels"),relayMigrationsFolder:migrations("agent-host"),onDiagnostic:event=>process.stderr.write(JSON.stringify({source:"minucrew-hosted",...event})+"\n")});
  process.stdout.write(JSON.stringify({source:"minucrew-hosted",event:"listening",origin:app.origin,teamUrl:app.origin+"/team"})+"\n");
  if(app.setupUrl)process.stdout.write(`First owner setup (one-time operator link): ${app.setupUrl}\n`);
  process.stderr.write("Workspace agents use the service OS user's full file/command access. Their working directory is not a sandbox.\n");
  let closing=false;const close=async()=>{if(closing)return;closing=true;try{await app.close();process.exit(0);}catch{process.exit(1);}};
  process.once("SIGINT",()=>void close());process.once("SIGTERM",()=>void close());
}
main().catch(error=>{process.stderr.write(JSON.stringify({source:"minucrew-hosted",event:"startup-failed",...hostedStartupFailure(error)})+"\n");process.exitCode=1;});
