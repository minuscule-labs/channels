import type { HostedDestination } from "./hosted-navigation";
import type {TeamSession} from "@minu/channels-control/team-access-contracts";
export interface HostedPageScope {readonly destination?: HostedDestination; readonly session:TeamSession; readonly origin:string; active:boolean; readonly signal?:AbortSignal; expire():void}
let current:HostedPageScope|undefined;
export const hostedPage=()=>current;
export function setHostedPage(scope:HostedPageScope){if(current)throw new Error("Hosted page authority is fixed");current=scope;}
export function authorityStorageKey(scope:HostedPageScope|undefined,key:string):string{
  if(!scope)return key;
  return `minucrew:${encodeURIComponent(scope.origin)}:${encodeURIComponent(scope.session.principal.serviceId)}:${encodeURIComponent(scope.session.principal.accountId)}:${key}`;
}

export const privateStorageKey=(key:string)=>authorityStorageKey(current,key);
