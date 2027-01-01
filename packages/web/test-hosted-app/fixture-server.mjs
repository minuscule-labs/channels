import {createServer} from "node:http";
import {mkdir,mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {createHostedProductApp} from "../../control/dist/src/hosted.js";
import {backupHostedData,restoreHostedData} from "../../control/dist/src/hosted-data-recovery.js";
import {recoverHostedAccount} from "../../control/dist/src/hosted-account-recovery.js";
const port=Number(process.env.MINU_TEST_HOSTED_PORT??59542),fixturePort=Number(process.env.MINU_TEST_HOSTED_FIXTURE_PORT??59543);
const directory=await mkdtemp(join(tmpdir(),"crew-rich-browser-")),root=join(directory,"source");await mkdir(root);
let reconnect;
let starts=0,dispatches=0,nativeAccess=0;const sessions=new Map(),turns=new Map();
const runtime={async start(config){return this.startManaged(config,"legacy");},async startManaged(_config,ownerId){const id=`fake-${++starts}`;sessions.set(id,{ownerId,state:"active"});return{id,ownerId};},
 async status(id){return sessions.get(id)?.state==="active"?"idle":"offline";},async messages(){return[];},async send(){throw new Error("No legacy send");},async interrupt(){},
 async getManagedSession(id,ownerId){nativeAccess++;const item=sessions.get(id);return item?.ownerId===ownerId?{id,...item}:undefined;},async connectManaged(id,ownerId){nativeAccess++;return{id,ownerId};},
 async resume(id,ownerId){nativeAccess++;if(reconnect)await reconnect.promise;sessions.get(id).state="active";return{id,ownerId};},async suspend(id){nativeAccess++;sessions.get(id).state="suspended";},async forceStopManaged(id){nativeAccess++;sessions.get(id).state="suspended";},
 async turn(session,id){if(reconnect&&sessions.get(session)?.state==="suspended")throw new Error("Worker offline");return turns.get(id);},async startTurn(_session,id,input){dispatches++;const now=new Date().toISOString(),turn={id,input,status:"completed",response:{role:"assistant",content:`Hosted browser result ${dispatches}`},createdAt:now,updatedAt:now};turns.set(id,turn);return turn;}};
const options={dataDirectory:join(directory,"state"),workspaceRoot:root,webDirectory:fileURLToPath(new URL("../dist",import.meta.url)),origin:`http://127.0.0.1:${port}`,port,agents:[{key:"builder",label:"Builder",adapter:"fake"}],runtimes:{fake:runtime}};
let app=await createHostedProductApp(options);
const fixture=createServer(async(request,response)=>{response.setHeader("content-type","application/json");response.setHeader("cache-control","no-store");
 const path=new URL(request.url??"/","http://fixture.invalid").pathname;
 if(request.method==="GET"&&path==="/ready")response.end(JSON.stringify({ready:true}));
 else if(request.method==="GET"&&path==="/setup")response.end(JSON.stringify({setupUrl:app.setupUrl}));
 else if(request.method==="GET"&&path==="/metrics")response.end(JSON.stringify({starts,dispatches}));
 else if(request.method==="POST"&&path==="/disconnect"){
   reconnect=Promise.withResolvers();
   for(const session of sessions.values())session.state="suspended";
   response.end("{}");
 }
 else if(request.method==="POST"&&path==="/reconnect"){
   reconnect?.resolve();reconnect=undefined;response.end("{}");
 }
 else if(request.method==="POST"&&path==="/recover-owner"){
   try{await app.close();const result=await recoverHostedAccount(options.dataDirectory,"owner");app=await createHostedProductApp(options);response.end(JSON.stringify(result));}
   catch{response.writeHead(500);response.end("{}");}
 }
 else if(request.method==="POST"&&path==="/restore-owner"){
   try{
     await app.close(); const before={starts,dispatches,nativeAccess};
     const backup=join(directory,"backup"),restored=join(directory,"restored"),replacement=join(directory,"replacement"); await mkdir(replacement);
     await backupHostedData(options.dataDirectory,backup);await restoreHostedData(backup,restored,replacement);
     options.dataDirectory=restored;options.workspaceRoot=replacement;
     const result=await recoverHostedAccount(restored,"owner");app=await createHostedProductApp(options);
     response.end(JSON.stringify({...result,noNativeRestore:starts===before.starts&&dispatches===before.dispatches&&nativeAccess===before.nativeAccess}));
   }catch{response.writeHead(500);response.end("{}");}
 }
 else{response.writeHead(404);response.end("{}");}});
await new Promise(resolve=>fixture.listen(fixturePort,"127.0.0.1",resolve));
let closing=false;async function close(){if(closing)return;closing=true;fixture.closeAllConnections();await new Promise(resolve=>fixture.close(resolve));await app.close();await rm(directory,{recursive:true,force:true});process.exit(0);}
process.on("SIGTERM",()=>void close());process.on("SIGINT",()=>void close());
