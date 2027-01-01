import {ConversationClientError} from "@minu/channels-core/client";
import {LocalControlClientError} from "@minu/channels-control/client";
import type {HostedPageScope} from "./hosted-scope";

/** Maps only supported existing-client methods. An inherited native/local method never falls through. */
export function hostedTransport(scope:HostedPageScope,kind:"core"|"control",send:typeof fetch=fetch){
  const principal=Object.freeze({...scope.session.principal}),origin=scope.origin;
  const ErrorType=kind==="core"?ConversationClientError:LocalControlClientError;
  return async(path:string,init:RequestInit={}):Promise<Response>=>{
    if(!scope.active || scope.signal?.aborted)throw new ErrorType("Sign in to continue",401);
    const url=new URL(path,"https://crew.invalid");if(url.origin!=="https://crew.invalid")throw new ErrorType("Unsupported hosted operation",404);
    const method=init.method??"GET",post=method==="POST",get=method==="GET";
    let target=url.pathname,body=init.body,wireMethod=method,transform:((value:any)=>unknown)|undefined;
    const json=()=>{if(typeof body!=="string")throw new ErrorType("Invalid hosted input",400);return JSON.parse(body)as Record<string,any>;};
    const authored=(input:Record<string,any>)=>{
      for(const key of["participantId","actorIdentityId"])if(input[key]!==undefined){if(input[key]!==principal.identityId)throw new ErrorType("Account does not match author",403);delete input[key];}
      return input;
    };
    let allowed=false;
    if(kind==="core"){
      allowed=get&&(/^\/(workspaces|identities)$/.test(target)||/^\/workspaces\/[^/]+(?:\/(members|folders|conversations|messages\/search))?$/.test(target)||/^\/conversations\/[^/]+(?:\/(messages|threads|lifecycle|events|attachments\/[^/]+\/content))?$/.test(target));
      if(target==="/conversations/events")allowed=false;
      if(get&&target==="/identities/me/inbox"){target="/inbox";allowed=true;}
      if(get&&target==="/identities/me/activity"){target="/activity";allowed=true;}
      const cursor=/^\/conversations\/([^/]+)\/cursors\/([^/]+)$/.exec(target);
      if(get&&cursor){if(decodeURIComponent(cursor[2]!)!==principal.identityId)throw new ErrorType("Account does not match cursor",403);target=`/conversations/${cursor[1]}/cursor`;allowed=true;}
      if(post&&/^\/conversations\/[^/]+\/(messages|threads|read|attachments)$/.test(target)){allowed=true;if(!target.endsWith("/attachments"))body=JSON.stringify(authored(json()));}
      if(post&&target==="/conversations"){
        const input=authored(json());target=`/workspaces/${encodeURIComponent(input.workspaceId)}/conversations`;delete input.workspaceId;body=JSON.stringify(input);allowed=true;
      }
      if((post||method==="PATCH")&&/^\/workspaces\/[^/]+\/folders(?:\/[^/]+)?$/.test(target)){wireMethod="POST";body=JSON.stringify(authored(json()));allowed=true;}
      if(method==="PATCH"&&/^\/conversations\/[^/]+(?:\/(lifecycle|participants|folder))?$/.test(target)){if(!/\/(lifecycle|participants|folder)$/.test(target))target+="/name";wireMethod="POST";body=JSON.stringify(authored(json()));allowed=true;}
    }else{
      if(get&&target==="/local/session"){target="/session";allowed=true;}
      if(get&&target==="/local/capabilities"){target="/capabilities";allowed=true;}
      const route=/^\/local\/conversations\/([^/]+)\/(agents(?:\/[^/]+)?|agent-actions(?:\/[^/]+)?|messages|lifecycle)$/.exec(target);
      if(route){
        target=target.slice("/local".length);
        allowed=get&&route[2]!=="messages"||post&&(route[2]==="agent-actions"||route[2]==="messages")||method==="PATCH"&&route[2]==="lifecycle";
        if(method==="PATCH")wireMethod="POST";
        if(post&&route[2]==="messages")body=JSON.stringify(authored(json()));
        if(post&&route[2]==="agent-actions"){const input=json();if(input.action!=="start"&&input.action!=="stop")allowed=false;transform=value=>value.receipt;}
        if(get&&route[2]==="agent-actions")transform=value=>({actions:value.receipts});
        else if(get&&route[2]!.startsWith("agent-actions/"))transform=value=>value.receipt;
      }
      const activity=/^\/local\/workspaces\/([^/]+)\/activity$/.exec(target);
      if(get&&activity){target=`/workspaces/${activity[1]}/agent-activity`;allowed=true;}
      const create=/^\/local\/workspaces\/([^/]+)\/conversations$/.exec(target);
      if(post&&create){
        const input=json();if(Object.keys(input).some(key=>!["id","name","folderId","participants"].includes(key)))throw new ErrorType("Hosted creation uses configured workspace agents",400);
        if(!Array.isArray(input.participants)||input.participants.some((item:any)=>typeof item.identityId!=="string"))throw new ErrorType("Choose workspace participants",400);
        body=JSON.stringify({id:input.id,name:input.name,folderId:input.folderId,participantIds:[...new Set([principal.identityId,...input.participants.map((item:any)=>item.identityId)])]});
        target=`/workspaces/${create[1]}/conversations`;allowed=true;
      }
    }
    if(!allowed)throw new ErrorType("This operation is unavailable in the hosted workspace",404);
    const headers=new Headers(init.headers);headers.delete("authorization");headers.delete("x-minu-actor-id");
    headers.set("x-minu-team-account",principal.accountId);headers.set("x-minu-team-service",principal.serviceId);
    const response=await send(`${origin}/api/crew${target}${url.search}`,{...init,method:wireMethod,body,headers,credentials:"same-origin",redirect:"error",cache:"no-store",signal:scope.signal?(init.signal?AbortSignal.any([scope.signal,init.signal]):scope.signal):init.signal});
    if(response.status===401 || get&&response.status===403){scope.expire();throw new ErrorType("Sign in to continue",401);}
    if(!scope.active || scope.signal?.aborted){await response.body?.cancel();throw new ErrorType("Account changed",401);}
    let result=response;
    if(transform&&response.ok){const value=await response.json();if(!scope.active || scope.signal?.aborted)throw new ErrorType("Account changed",401);result=Response.json(transform(value),{status:response.status});}
    const readJson=result.json.bind(result);
    result.json=async()=>{const value=await readJson();if(!scope.active || scope.signal?.aborted)throw new ErrorType("Account changed",401);return value;};
    return result;
  };
}
