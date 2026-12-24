import { destinationHash, readDestination, sharedDestination } from "./hosted-navigation";
import type {TeamStatus} from "@minu/channels-control/team-access-contracts";
import {hostedTransport} from "./hosted-transport";
import {setHostedPage,type HostedPageScope} from "./hosted-scope";
export async function bootstrapHostedPage():Promise<boolean>{
  if(!document.querySelector('meta[name="minu-crew-mode"][content="hosted"]'))return true;
  const status=await fetch("/team/api/status",{credentials:"same-origin",redirect:"error",cache:"no-store"});
  if(!status.ok)throw new Error("Could not check your account. Reload to retry.");
  const value=await status.json()as TeamStatus;
  const url = new URL(window.location.href);
  const destination = url.pathname === "/" ? readDestination(url.hash) : sharedDestination(url);
  if (!value.session) {
    window.location.replace(value.setupRequired ? "/team" : "/team/sign-in" + destinationHash(destination));
    return false;
  }
  if (url.pathname === "/" && destination) window.history.replaceState(window.history.state, "", "/");
  let expired=false;const controller=new AbortController();
  const scope:HostedPageScope={destination: url.pathname === "/" ? destination : undefined, session:Object.freeze({...value.session,principal:Object.freeze({...value.session.principal}),account:Object.freeze({...value.session.account})}),origin:window.location.origin,active:true,signal:controller.signal,expire(){
    if(expired)return;expired=true;scope.active=false;controller.abort();
    // Immediately remove private UI, then discard its cache and all pending work via full navigation.
    window.dispatchEvent(new Event("minucrew-account-expired"));document.getElementById("root")?.replaceChildren();window.location.replace("/team/sign-in");
  }};
  const transport=hostedTransport(scope,"core");
  // Verify the captured account/service still matches the actual cookie before any app import/query.
  const pinned=await fetch("/api/crew/session",{credentials:"same-origin",redirect:"error",cache:"no-store",headers:{"x-minu-team-account":scope.session.principal.accountId,"x-minu-team-service":scope.session.principal.serviceId}});
  if(pinned.status===401){scope.expire();return false;}if(!pinned.ok)throw new Error("Workspace access could not be confirmed. Reload to retry.");
  setHostedPage(scope);
  const check=()=>void transport("/workspaces",{}).catch(()=>undefined);
  window.addEventListener("focus",check);window.addEventListener("pageshow",event=>{if(event.persisted)window.location.reload();});
  const timer=setInterval(check,15_000);window.addEventListener("pagehide",()=>{scope.active=false;controller.abort();clearInterval(timer);},{once:true});
  try{const channel=new BroadcastChannel("minucrew-team-auth");channel.onmessage=()=>scope.expire();window.addEventListener("pagehide",()=>channel.close(),{once:true});}catch{/* Periodic/focus checks remain authoritative. */}
  return true;
}
