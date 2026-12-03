import { afterEach, expect, it, vi } from "vitest";
import type { SharedAgentAvailability, SharedAgentCatalog } from "@minu/channels-control/shared-execution-contracts";
import { scopedTeamAccess, SharedAgentGrantChange, TeamAccessError } from "../src/lib/team-access";
const agent:SharedAgentAvailability={workspaceId:"workspace",configId:"configured",label:"Team builder",adapter:"fake",fingerprint:"a".repeat(64),revision:0,state:"unapproved",nativeAccess:"full-os-user",canApprove:true,canRevoke:false};
const catalog=(entry=agent):SharedAgentCatalog=>({agents:[entry],role:"owner"});
afterEach(()=>vi.unstubAllGlobals());
it("scopes catalog and bounded grant requests to the expected account/service",async()=>{
  const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify(catalog()),{status:200}));vi.stubGlobal("fetch",fetch);
  const client=scopedTeamAccess({accountId:"account",serviceId:"service"});await client.sharedAgents("workspace");
  expect(fetch.mock.calls[0][0]).toBe("/api/crew/workspaces/workspace/shared-agents");
  expect(fetch.mock.calls[0][1]).toMatchObject({credentials:"same-origin",redirect:"error",cache:"no-store",headers:{"X-Minu-Team-Account":"account","X-Minu-Team-Service":"service"}});
  fetch.mockResolvedValueOnce(new Response('{"changed":true}',{status:200}));
  await client.changeSharedAgent("workspace","configured",{fingerprint:agent.fingerprint,expectedRevision:0,state:"approved",acknowledgeNativeFullAccess:true});
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({fingerprint:agent.fingerprint,expectedRevision:0,state:"approved",acknowledgeNativeFullAccess:true});
});
it("requires consent and freezes an uncertain approval until authoritative reconciliation",async()=>{
  const changeSharedAgent=vi.fn().mockRejectedValueOnce(new Error("lost response")).mockResolvedValue(undefined),change=new SharedAgentGrantChange("workspace",{changeSharedAgent});
  await expect(change.change(agent,"approved",false)).rejects.toBeInstanceOf(TeamAccessError);expect(changeSharedAgent).not.toHaveBeenCalled();
  await expect(change.change(agent,"approved",true)).rejects.toThrow("lost response");
  const intent=change.pending;expect(Object.isFrozen(intent?.input)).toBe(true);
  await expect(change.change({...agent,revision:1},"revoked",false)).rejects.toBeInstanceOf(TeamAccessError);
  expect(change.reconcile(catalog())).toBe("unchanged");await change.retry();
  expect(changeSharedAgent.mock.calls[0][2]).toBe(changeSharedAgent.mock.calls[1][2]);
  expect(change.pending).toBe(intent);
  expect(change.reconcile(catalog({...agent,revision:1,state:"approved",canRevoke:true}))).toBe("confirmed");expect(change.pending).toBeUndefined();
});
it("an intervening revoke or changed fingerprint supersedes the old approval without recreating it",async()=>{
  const changeSharedAgent=vi.fn().mockRejectedValue(new Error("lost response")),change=new SharedAgentGrantChange("workspace",{changeSharedAgent});
  await expect(change.change(agent,"approved",true)).rejects.toThrow();
  expect(change.reconcile(catalog({...agent,revision:2,state:"revoked"}))).toBe("changed");expect(change.pending).toBeUndefined();
  expect(changeSharedAgent).toHaveBeenCalledTimes(1);await expect(change.retry()).rejects.toBeInstanceOf(TeamAccessError);
  await expect(change.change({...agent,revision:2,state:"revoked"},"approved",true)).rejects.toThrow();
  expect(change.reconcile(catalog({...agent,fingerprint:"b".repeat(64),revision:2,state:"stale"}))).toBe("changed");
  expect(changeSharedAgent).toHaveBeenCalledTimes(2);
});
it("operator-unavailable profiles supersede a pending approval while a newly designated fingerprint permits fresh consent",async()=>{
  const changeSharedAgent=vi.fn().mockRejectedValue(new Error("lost response")),change=new SharedAgentGrantChange("workspace",{changeSharedAgent});
  await expect(change.change(agent,"approved",true)).rejects.toThrow();
  expect(change.reconcile(catalog({...agent,state:"stale",canApprove:false}))).toBe("changed");
  const reviewed={...agent,fingerprint:"c".repeat(64),state:"stale" as const,canApprove:true,canRevoke:false};
  await expect(change.change(reviewed,"approved",false)).rejects.toBeInstanceOf(TeamAccessError);
  await expect(change.change(reviewed,"approved",true)).rejects.toThrow();
  expect(change.pending?.input.fingerprint).toBe(reviewed.fingerprint);
});

it("revokes a stale durable approval without new native consent and reconciles the revoked grant while still stale",async()=>{
  const changeSharedAgent=vi.fn().mockResolvedValue(undefined),change=new SharedAgentGrantChange("workspace",{changeSharedAgent});
  const stale={...agent,revision:1,state:"stale" as const,canApprove:false,canRevoke:true};
  await change.change(stale,"revoked",false);
  expect(change.pending?.input).toEqual({fingerprint:stale.fingerprint,expectedRevision:1,state:"revoked"});
  expect(change.reconcile(catalog({...stale,revision:2,canRevoke:false}))).toBe("confirmed");
  expect(change.pending).toBeUndefined();
});
