import { HostDelivery } from "./host-delivery.ts";
import { HostEnrollment } from "./host-enrollment.ts";
import { createServerExecutionHost } from "./execution-host.ts";
import { assertHostedRestoreComplete } from "./hosted-state.ts";
import { chmod, lstat, mkdir, readFile, readdir, realpath, rename, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createPrivateKey, randomUUID, X509Certificate } from "node:crypto";
import { isIP } from "node:net";
import { createSecureContext } from "node:tls";
import { ConversationClient, ConversationService, FilesystemAttachmentContentStore, createConversationHttpServer, createResourceId, type ConversationHttpServer } from "@minu/channels-core";
import { DrizzleLibSqlConversationStorage, localLibSqlUrl } from "@minu/channels-storage-drizzle";
import { DrizzleLibSqlRelayStorage, localRelayLibSqlUrl } from "@minu/channels-relay-storage-drizzle";
import { LocalAgentHost, type LocalManagedRuntimePort } from "./agent-host.ts";
import { acquireConversationsDataDirectoryLock, prepareConversationsDataDirectory } from "./local-paths.ts";
import { loadBrowserSessionKey } from "./session-key.ts";
import { TeamAuth, TeamAccessError } from "./team-auth.ts";
import { TeamMembership } from "./team-membership.ts";
import { createSharedExecutionPolicy } from "./shared-execution.ts";
import { HostedSharedExecution } from "./hosted-shared-execution.ts";
import { HostedAgentActions } from "./hosted-agent-actions.ts";
import { probeServerHarness, serverHarnesses, type HarnessProbe } from "./hosted-harnesses.ts";
import type { ServerHarness } from "./shared-execution-contracts.ts";
import { createHostedServer, hostedBindAddress, type HostedBindAddress, type HostedServerOptions } from "./hosted-server.ts";

export interface HostedAgentSpec { key:string; label:string; adapter:string; connectedOnly?:boolean }
interface HostedSlot extends HostedAgentSpec { identityId:string; configId:string }
interface HostedProfile { kind:"minucrew-hosted"; version:1; origin:string; workspaceRoot:string; workspaceId?:string; serviceId?:string; slots:HostedSlot[] }
export interface HostedDiagnostic {
  category:string;
  outcome:string;
  workspaceId?:string;
  conversationId?:string;
}
export function hostedStartupFailure(error:unknown):{code:string;message:string}{
  const code=(error as NodeJS.ErrnoException)?.code,message=error instanceof Error?error.message:"";
  if(error instanceof HostedTlsError)return{code:"invalid-tls",message:"Native HTTPS requires an HTTPS origin, a current PEM certificate for that hostname and its matching private key. Check both file paths and permissions."};
  if(code==="EADDRINUSE")return{code:"port-in-use",message:"The configured hosted listen port is already in use."};
  if(code==="EACCES"||code==="EPERM")return{code:"permission-denied",message:"The service OS user cannot access a required file or port."};
  if(code==="ENOENT")return{code:"missing-input",message:"A configured workspace, built asset or Runtime module is missing."};
  if(message.includes("already using data directory"))return{code:"data-in-use",message:"Another MinuCrew process owns this data directory."};
  if(/backup (capture|directory|payload)/i.test(message))return{code:"wrong-data-directory",message:"A backup cannot be used as live data. Restore a completed backup into a new directory first."};
  if(/dedicated|local or preview|without a hosted profile/.test(message))return{code:"wrong-data-directory",message:"Use a dedicated hosted directory; local, preview and unmarked databases cannot be adopted."};
  if(/profile|authority|mapping|assignment|authentication key/.test(message))return{code:"state-mismatch",message:"Hosted state, key or execution assignment does not match. Preserve existing state and review the operator configuration."};
  if(/Runtime|adapter|module/.test(message))return{code:"runtime-unavailable",message:"An installed Runtime module or configured adapter is unavailable."};
  return{code:"startup-failed",message:"Hosted startup failed. Check the approved origin, built assets and dedicated service-user configuration."};
}
export interface HostedProductOptions {
  /** Required dedicated directory; the installed local profile is never used implicitly. */
  dataDirectory:string;
  origin:string;
  workspaceRoot:string;
  webDirectory:string;
  agents:readonly HostedAgentSpec[];
  runtimes:Readonly<Record<string,LocalManagedRuntimePort>>;
  probeHarness?: HarnessProbe;
  host?:HostedBindAddress;
  tlsCert?:string;
  tlsKey?:string;
  port?:number;
  conversationsMigrationsFolder?:string;
  relayMigrationsFolder?:string;
  onDiagnostic?(event:HostedDiagnostic):void;
}
const exists=async(path:string)=>{try{await lstat(path);return true;}catch(error){if((error as NodeJS.ErrnoException).code==="ENOENT")return false;throw error;}};
async function ownedFile(path:string){
  const metadata=await lstat(path);
  if(!metadata.isFile() || metadata.isSymbolicLink() || metadata.nlink!==1 || (process.getuid && metadata.uid!==process.getuid()))throw new Error("Hosted state must be regular files owned by the service user");
  await chmod(path,0o600);
}
function specification(value:HostedAgentSpec):HostedAgentSpec {
  if(!value || typeof value.key!=="string" || !/^[a-zA-Z0-9_-]{1,48}$/.test(value.key) || typeof value.label!=="string" || !value.label.trim() || value.label.length>80
    || /[\u0000-\u001f\u007f]/.test(value.label) || typeof value.adapter!=="string" || !/^[a-zA-Z0-9_-]{1,80}$/.test(value.adapter))throw new Error("Invalid hosted agent specification");
  if (value.connectedOnly !== undefined && typeof value.connectedOnly !== "boolean") throw new Error("Invalid hosted agent placement");
  return {key:value.key,label:value.label.trim(),adapter:value.adapter,...(value.connectedOnly ? {connectedOnly:true} : {})};
}
// Crew normalizes mention handles to lowercase. Reject collisions before
// persisting a slot that could never be added to the workspace on restart.
function withAgentSlot(slots: HostedSlot[], item: HostedAgentSpec, createOnly = false): HostedSlot[] {
  const previous = slots.find(slot => slot.key.toLowerCase() === item.key.toLowerCase());
  if (!previous) return [...slots, { ...item, identityId: createResourceId("identity"), configId: createResourceId("config") }];
  if (createOnly) throw new TeamAccessError("conflict", 409, "This agent name is already in use.");
  if (previous.key !== item.key || previous.adapter !== item.adapter || !!previous.connectedOnly !== !!item.connectedOnly) {
    throw new Error("Changing an operator Runtime assignment requires an explicit new slot");
  }
  return slots.map(slot => slot === previous ? { ...slot, label: item.label } : slot);
}
class HostedTlsError extends Error {}

// Reject unusable credentials before creating state or recovering any agent work.
async function loadHostedTls(origin: URL, certFile?: string, keyFile?: string) {
  if (certFile === undefined && keyFile === undefined) return undefined;
  try {
    if (!certFile || !keyFile || origin.protocol !== "https:") throw new Error();
    const [cert, key] = await Promise.all([readFile(certFile), readFile(keyFile)]);
    const leaf = new X509Certificate(cert);
    const name = origin.hostname.replace(/^\[|\]$/g, "");
    const matches = isIP(name) ? leaf.checkIP(name) : leaf.checkHost(name, { subject: "never" });
    const now = Date.now();
    if (!matches || now < leaf.validFromDate.getTime() || now >= leaf.validToDate.getTime()) throw new Error();
    // A TLS context can hold a certificate and an unrelated key of another
    // algorithm. Check ownership explicitly before preflighting the listener.
    if (!leaf.checkPrivateKey(createPrivateKey(key))) throw new Error();
    createSecureContext({cert, key});
    return { cert, key };
  } catch {
    throw new HostedTlsError("Invalid native HTTPS configuration");
  }
}

/** Persistent same-server composition. Foreground process only; no installed-service mutation. */
export async function createHostedProductApp(options:HostedProductOptions){
  hostedBindAddress(options.host);
  options={...options,runtimes:Object.freeze({...options.runtimes}),agents:options.agents.map(item=>({...item}))};
  const emit=(event:HostedDiagnostic)=>{try{options.onDiagnostic?.(Object.freeze(event));}catch{/* Optional logging cannot gate authority or cleanup. */}};
  const approved=new URL(options.origin);
  if(approved.origin!==options.origin || approved.username || approved.password || (approved.protocol!=="https:" && !(approved.protocol==="http:" && ["127.0.0.1","localhost","[::1]"].includes(approved.hostname))))throw new Error("Hosted mode requires an approved HTTPS or loopback origin");
  if(options.port!==undefined && (!Number.isSafeInteger(options.port)||options.port<0||options.port>65535))throw new Error("Invalid hosted port");
  const tls=await loadHostedTls(approved,options.tlsCert,options.tlsKey);
  if(!(await stat(join(options.webDirectory,"team.html"))).isFile())throw new Error("Built Team assets are required");
  if(!options.dataDirectory.trim())throw new Error("A dedicated hosted data directory is required");
  const directory=resolve(options.dataDirectory);
  await assertHostedRestoreComplete(directory);
  const root=await realpath(options.workspaceRoot);
  if(!(await stat(root)).isDirectory())throw new Error("Hosted workspace root must be a directory");
  const specs=options.agents.map(specification);
  const installed = (adapter: string) => Object.hasOwn(options.runtimes, adapter) && Boolean(options.runtimes[adapter]);
  if(new Set(specs.map(item=>item.key.toLowerCase())).size!==specs.length || specs.some(item=>!item.connectedOnly && !installed(item.adapter)))throw new Error("Hosted agents require unique keys and installed Runtime adapters");
  await mkdir(directory,{recursive:true,mode:0o700});const metadata=await lstat(directory);
  if(!metadata.isDirectory() || metadata.isSymbolicLink() || (process.getuid && metadata.uid!==process.getuid()))throw new Error("Hosted data directory must be owned by the service user");
  await prepareConversationsDataDirectory(directory, "hosted");const lock=await acquireConversationsDataDirectoryLock(directory);
  let publicStore:DrizzleLibSqlConversationStorage|undefined,privateStore:DrizzleLibSqlRelayStorage|undefined,internal:ConversationHttpServer|undefined;
  let reconciliation=Promise.resolve(),closed=false;
  let host:LocalAgentHost|undefined,server:Awaited<ReturnType<typeof createHostedServer>>|undefined;
  const cleanup=async()=>{
    closed=true;let failed=false;
    for(const step of [()=>server?.close(),()=>reconciliation,()=>host?.close(),()=>internal?.close(),()=>privateStore?.close(),()=>publicStore?.close(),()=>lock.release()]){
      try{await step();}catch{failed=true;emit({category:"hosted-cleanup",outcome:"error"});}
    }
    emit({category:"hosted",outcome:failed?"cleanup-incomplete":"closed"});
    if(failed)throw new Error("Hosted resource cleanup incomplete");
  };
  try{
    await assertHostedRestoreComplete(directory);
    const profilePath=join(directory,"hosted-profile.json"),publicPath=join(directory,"channels.db"),privatePath=join(directory,"relay.db"),secretPath=join(directory,"hosted-auth.key");
    if(await exists(join(directory,"local-profile.json")) || await exists(join(directory,"preview.json")))throw new Error("Hosted mode requires a dedicated directory, not local or preview data");
    let profile:HostedProfile;
    if(await exists(profilePath)){
      await ownedFile(profilePath);const parsed=JSON.parse(await readFile(profilePath,"utf8")) as HostedProfile;
      if(parsed.kind!=="minucrew-hosted" || parsed.version!==1 || parsed.origin!==options.origin || parsed.workspaceRoot!==root || !Array.isArray(parsed.slots))throw new Error("Hosted profile does not match this origin/root");
      for(const item of parsed.slots){specification(item);if(!item.identityId || !item.configId)throw new Error("Hosted agent mapping is invalid");}
      profile=parsed;
      if((await exists(publicPath) || await exists(privatePath)) && !await exists(secretPath))throw new Error("Hosted authentication key is missing; recover the original key before opening existing state");
    }else{
      if(await exists(publicPath) || await exists(privatePath))throw new Error("Existing databases without a hosted profile cannot be adopted");
      if((await readdir(directory)).some(name=>name!=="run"))throw new Error("A dedicated empty hosted directory is required for initialization");
      profile={kind:"minucrew-hosted",version:1,origin:options.origin,workspaceRoot:root,slots:[]};
    }
    const persist=async(value = profile)=>{const temporary=profilePath+`.${randomUUID()}.tmp`;await writeFile(temporary,JSON.stringify(value,null,2)+"\n",{mode:0o600});await rename(temporary,profilePath);};
    for (const item of specs) profile.slots = withAgentSlot(profile.slots, item);
    // Stable IDs/marker precede public/private provisioning effects and survive interrupted startup.
    await persist();const secret=(await loadBrowserSessionKey(secretPath)).toString("base64url");
    for(const path of [publicPath,privatePath])if(await exists(path))await ownedFile(path);
    publicStore=await DrizzleLibSqlConversationStorage.open({url:localLibSqlUrl(publicPath),migrationsFolder:options.conversationsMigrationsFolder});
    privateStore=await DrizzleLibSqlRelayStorage.open({url:localRelayLibSqlUrl(privatePath),migrationsFolder:options.relayMigrationsFolder});
    for(const path of [publicPath,privatePath])for(const suffix of ["","-wal","-shm"])if(await exists(path+suffix))await ownedFile(path+suffix);
    const authority=await privateStore.accountPrincipals.getServiceIdentity();
    if(profile.serviceId && profile.serviceId!==authority.serviceId)throw new Error("Hosted profile/private authority mismatch");
    profile.serviceId=authority.serviceId;await persist();
    const service=new ConversationService(publicStore,new FilesystemAttachmentContentStore(join(directory,"attachments")));
    internal=await createConversationHttpServer({service,port:0});
    const client=new ConversationClient(internal.endpoint,{serviceToken:internal.serviceToken});
    const auth=new TeamAuth({storage:privateStore.teamAuth,publicStorage:publicStore,origin:options.origin,secret,projectHumanName:(id,name)=>service.projectHumanDisplayName(id,name)});
    const policy=await createSharedExecutionPolicy({client,bindingStore:privateStore,store:privateStore.sharedExecution,resources:publicStore,profiles:[]});
    host=new LocalAgentHost({client,store:privateStore,executionHost:createServerExecutionHost(options.runtimes),executionPolicy:policy,nativeConversationService:service,stopStartedSessionsOnClose:false,
      autoResumeOfflineAgents:"queued-only",
      onDiagnostic:event=>emit({category:event.category,outcome:event.outcome,conversationId:event.conversationId}),
      onError:()=>emit({category:"agent-host",outcome:"error"}),
      onAudit:event=>emit({category:event.action,outcome:event.outcome,workspaceId:event.workspaceId,conversationId:event.conversationId})});
    const connectedOnly = (configId: string) => profile.slots.some(slot => slot.configId === configId && slot.connectedOnly);
    const hostEnrollment = new HostEnrollment(auth, connectedOnly);
    const hostDelivery = new HostDelivery(hostEnrollment, service, connectedOnly);
    const sharing=new HostedSharedExecution(auth,policy),actions=new HostedAgentActions(service,sharing,host,hostDelivery);
    const serialize = (operation: () => Promise<void>) => {
      if (closed) throw new Error("Hosted app is closed");
      const next = reconciliation.then(operation);
      reconciliation = next.catch(() => undefined);
      return next;
    };
    const syncWorkspace = async () => {
        const bootstrap=await privateStore!.teamAuth.bootstrap();if(!bootstrap?.complete || !bootstrap.workspaceId)return;
        if(profile.workspaceId && profile.workspaceId!==bootstrap.workspaceId)throw new Error("Hosted bootstrap workspace mismatch");
        if (!profile.workspaceId) {
          await persist({ ...profile, workspaceId: bootstrap.workspaceId });
          profile.workspaceId = bootstrap.workspaceId;
        }
        const workspace=await publicStore!.getWorkspace(bootstrap.workspaceId);if(!workspace || workspace.status!=="active")throw new Error("Hosted bootstrap workspace is unavailable");
        const now=new Date().toISOString();
        const configured=await privateStore!.getWorkspaceConfig(workspace.id);
        if(!configured)await privateStore!.putWorkspaceConfig({workspaceId:workspace.id,rootUri:root,createdAt:now,updatedAt:now});
        else if(await realpath(configured.rootUri.startsWith("file:")?new URL(configured.rootUri):configured.rootUri)!==root)throw new Error("Hosted workspace source assignment changed");
        for(const slot of profile.slots){
          const identity=await publicStore!.getIdentity(slot.identityId);
          if(!identity)await client.createIdentity({id:slot.identityId,type:"agent",displayName:slot.label});
          else if(identity.type!=="agent")throw new Error("Hosted agent identity mismatch");
          // Never overwrite disabled identity, membership, config, or availability on restart.
          if(!await publicStore!.getWorkspaceMember(workspace.id,slot.identityId))await client.addWorkspaceMember(workspace.id,{identityId:slot.identityId,mentionHandle:`agent_${slot.key}`});
          const config=await privateStore!.getAgentConfig(slot.configId);
          if(!config)await privateStore!.putAgentConfig({id:slot.configId,workspaceId:workspace.id,agentIdentityId:slot.identityId,runtimeAdapter:slot.adapter,status:"active",createdAt:now,updatedAt:now});
          else if(config.workspaceId!==workspace.id || config.agentIdentityId!==slot.identityId)throw new Error("Hosted agent configuration mismatch");
        }
        const source=(await privateStore!.getWorkspaceConfig(workspace.id))!,configs=await privateStore!.listWorkspaceAgentConfigs(workspace.id);
        const profiles=await Promise.all(configs.map(async agent=>{
          if(!agent.runtimeAdapter || (!connectedOnly(agent.id) && !installed(agent.runtimeAdapter)))throw new Error("Hosted config references an unavailable Runtime assignment");
          const identity=await publicStore!.getIdentity(agent.agentIdentityId);if(!identity || identity.type==="human")throw new Error("Hosted config must reference an agent identity");
          const slot=profile.slots.find(item=>item.configId===agent.id);
          if (slot?.connectedOnly && slot.adapter !== agent.runtimeAdapter) throw new Error("Connected agent adapter changed");
          return {workspace:source,agent,cwd:root,connectedOnly:slot?.connectedOnly,label:slot?.label??identity.displayName??"Workspace agent"};
        }));
        await policy.replaceProfiles(profiles);
    };
    const reconcile = () => serialize(syncWorkspace);
    const supported = serverHarnesses.filter(installed);
    // An installation configured solely for connected devices must stay device-only.
    const available = (workspaceId: string) => profile.workspaceId === workspaceId && supported.length > 0
      && (!profile.slots.length || profile.slots.some(slot => !slot.connectedOnly));
    const probes = new Map<ServerHarness, ReturnType<HarnessProbe>>();
    const inspect = (harness: ServerHarness) => {
      let pending = probes.get(harness);
      if (!pending) {
        pending = (options.probeHarness ?? probeServerHarness)(harness).finally(() => probes.delete(harness));
        probes.set(harness, pending);
      }
      return pending;
    };
    const registerAgent = (value: HostedAgentSpec, browser?: { workspaceId: string; admit(): Promise<void> }) => serialize(async () => {
      const item = specification(value);
      if (!item.connectedOnly && !installed(item.adapter)) throw new Error("Runtime adapter unavailable");
      const slots = withAgentSlot(profile.slots, item, Boolean(browser));
      if (browser) {
        if (!available(browser.workspaceId)) throw new TeamAccessError("forbidden", 403, "Server agents unavailable.");
        const members = await service.listWorkspaceMembers(browser.workspaceId);
        if (members.some(member => member.mentionHandle.toLowerCase() === "agent_" + item.key)) {
          throw new TeamAccessError("conflict", 409, "This agent name is already in use.");
        }
        // Revalidate the pinned login and role after queueing and before durable admission.
        await browser.admit();
      }
      // Commit stable IDs before provisioning either database. Restart completes an interrupted write.
      await persist({ ...profile, slots });
      profile.slots = slots;
      await syncWorkspace();
    });
    const agentSetup: HostedServerOptions["agentSetup"] = {
      available,
      harnesses: () => Promise.all(supported.map(async harness => ({ harness, status: await inspect(harness) }))),
      async create(workspaceId, { name, harness }, admit) {
        if (!supported.includes(harness)) throw new TeamAccessError("invalid-input", 400, "Unsupported harness.");
        const status = await inspect(harness);
        if (status === "missing" || status === "signed-out") throw new TeamAccessError("unavailable", 422, "Check the harness on the server.");
        const key = name.toLowerCase().replace(/ +/g, "-");
        await registerAgent({ key, label: name, adapter: harness }, { workspaceId, admit });
      },
    };
    await reconcile();await host.restore();
    server=await createHostedServer({service,auth,agentSetup,hostEnrollment,hostDelivery,membership:new TeamMembership(auth),sharedExecution:sharing,agentActions:actions,origin:options.origin,
      webDirectory:options.webDirectory,host:options.host,port:options.port,tls,afterSetup:async()=>{await reconcile();}});
    const setupUrl=!(await privateStore.teamAuth.bootstrap())?.complete?`${options.origin}/team/setup#setup=${(await auth.issueSetupProof()).token}`:undefined;
    emit({category:"hosted",outcome:"ready"});
    return {
      endpoint:server.endpoint,origin:options.origin,setupUrl,
      // Private connector entry point. No device credential exchange over the browser API.
      exchangeHostCredential: hostEnrollment.exchange.bind(hostEnrollment),
      refreshWorkspaceAgents: reconcile,
      registerAgent: (value: HostedAgentSpec) => registerAgent(value),
      async close(){if(closed)return;await cleanup();},
    };
  }catch(error){
    await cleanup().catch(()=>undefined);throw error;
  }
}
