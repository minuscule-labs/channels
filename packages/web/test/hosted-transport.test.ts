import {describe,expect,it,vi} from "vitest";
import {hostedTransport} from "../src/lib/hosted-transport";
import {authorityStorageKey,type HostedPageScope} from "../src/lib/hosted-scope";
const page=():HostedPageScope=>({origin:"https://crew.example",session:{principal:{kind:"account",accountId:"account-a",serviceId:"service-a",identityId:"human-a"},account:{accountName:"alice",displayName:"Alice"},expiresAt:"2099-01-01"},active:true,expire(){this.active=false;}});
describe("hosted existing-app adapter",()=>{
  it("pins headers and same-origin cookies, maps safe DTOs and rejects native inherited methods before fetch",async()=>{
    const scope=page(),send=vi.fn(async()=>Response.json({receipt:{requestId:"fixed",state:"pending"}}));
    const control=hostedTransport(scope,"control",send),core=hostedTransport(scope,"core",send);
    await control("/local/conversations/conversation-a/agent-actions",{method:"POST",body:JSON.stringify({requestId:"fixed",action:"start",identityId:"agent-a"}),headers:{"x-minu-team-account":"hostile",authorization:"Bearer hostile"}});
    const [url,init]=send.mock.calls[0] as unknown as [string,RequestInit];expect(url).toBe("https://crew.example/api/crew/conversations/conversation-a/agent-actions");
    expect(new Headers(init.headers).get("x-minu-team-account")).toBe("account-a");expect(new Headers(init.headers).has("authorization")).toBe(false);expect(init.credentials).toBe("same-origin");expect(init.redirect).toBe("error");
    for(const path of["/local/workspaces/a/config","/local/conversations/a/terminals","/local/conversations/a/session-markers","/local/account/library"]){await expect(control(path,{})).rejects.toMatchObject({status:404});}
    await expect(control("/local/conversations/a/agent-actions",{method:"POST",body:JSON.stringify({action:"replace",identityId:"agent-a"})})).rejects.toMatchObject({status:404});
    await expect(core("/conversations/events?inbox=1",{})).rejects.toMatchObject({status:404});
    await expect(core("/internal/conversations/a",{})).rejects.toMatchObject({status:404});
    await expect(core("/conversations/a/messages",{method:"POST",body:JSON.stringify({body:"spoof",participantId:"other"})})).rejects.toMatchObject({status:403});expect(send).toHaveBeenCalledTimes(1);
    await core("/conversations/a/messages",{method:"POST",body:JSON.stringify({participantId:"human-a",body:"work",to:["agent-a"]})});expect(JSON.parse((send.mock.calls[1] as unknown as [string,RequestInit])[1].body as string)).not.toHaveProperty("participantId");
  });
  it("maps only the scoped sidebar activity facade and keeps focused tasks and autonomy writes unavailable",async()=>{
    const scope=page(),send=vi.fn(async()=>Response.json({workspaceId:"w",workingConversationIds:[]})),control=hostedTransport(scope,"control",send);
    await control("/local/workspaces/w/activity",{});
    expect((send.mock.calls[0]as unknown as[string,RequestInit])[0]).toBe("https://crew.example/api/crew/workspaces/w/agent-activity");
    await expect(control("/local/conversations/a/tasks",{method:"POST",body:"{}"})).rejects.toMatchObject({status:404});
    await expect(control("/local/workspaces/w/agents/agent/config",{method:"PATCH",body:JSON.stringify({manageChannels:true})})).rejects.toMatchObject({status:404});expect(send).toHaveBeenCalledTimes(1);
  });
  it("keeps action receipt shapes and configured creation while refusing caller folders or native setup",async()=>{
    const scope=page(),send=vi.fn(async()=>Response.json({receipts:[]})),control=hostedTransport(scope,"control",send);
    expect(await (await control("/local/conversations/a/agent-actions",{})).json()).toEqual({actions:[]});
    await control("/local/workspaces/w/conversations",{method:"POST",body:JSON.stringify({id:"fixed",name:"Work",participants:[{identityId:"agent-a",role:"Builder"}]})});
    expect(JSON.parse((send.mock.calls[1] as unknown as[string,RequestInit])[1].body as string)).toEqual({id:"fixed",name:"Work",participantIds:["human-a","agent-a"]});
    await expect(control("/local/workspaces/w/conversations",{method:"POST",body:JSON.stringify({participants:[],workingFolder:{path:"/private"}})})).rejects.toMatchObject({status:400});
  });
  it("withholds delayed response bodies after account loss and expires a rejected fixed scope",async()=>{
    const scope=page(),response=Response.json({private:"old account"}),core=hostedTransport(scope,"core",async()=>response);
    const pending=await core("/workspaces",{});scope.active=false;await expect(pending.json()).rejects.toMatchObject({status:401});
    const receiptScope=page(),receipt=await hostedTransport(receiptScope,"control",async()=>Response.json({receipt:{state:"pending"}}))("/local/conversations/a/agent-actions/fixed",{});
    receiptScope.active=false;await expect(receipt.json()).rejects.toMatchObject({status:401});
    const other=page();await expect(hostedTransport(other,"core",async()=>new Response(null,{status:401}))("/workspaces",{})).rejects.toMatchObject({status:401});expect(other.active).toBe(false);
  });
  it("namespaces every private storage key by origin, service and account while local keys stay exact",()=>{
    const a=page(),b=page();b.session.principal={...b.session.principal,accountId:"account-b"};
    const key="composer:images:draft";expect(authorityStorageKey(undefined,key)).toBe(key);expect(authorityStorageKey(a,key)).not.toBe(authorityStorageKey(b,key));
    b.session.principal={...a.session.principal,serviceId:"service-b"};expect(authorityStorageKey(a,key)).not.toBe(authorityStorageKey(b,key));
    b.session.principal={...a.session.principal};expect(authorityStorageKey(a,key)).not.toBe(authorityStorageKey({...b,origin:"https://other.example"},key));
  });
});
