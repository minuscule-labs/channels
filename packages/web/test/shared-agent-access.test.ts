import { afterEach, expect, it, vi } from "vitest";
import type { WorkspaceAgentAvailability, WorkspaceAgentCatalog } from "@minu/channels-control/shared-execution-contracts";
import { scopedTeamAccess, WorkspaceAgentAvailabilityChange, TeamAccessError } from "../src/lib/team-access";
const agent:WorkspaceAgentAvailability={workspaceId:"workspace",configId:"configured",label:"Team builder",adapter:"fake",revision:0,enabled:true,available:true,state:"enabled"};
const catalog=(entry=agent):WorkspaceAgentCatalog=>({agents:[entry],role:"owner"});
afterEach(()=>vi.unstubAllGlobals());
it("scopes catalog and bounded availability requests without native approval fields",async()=>{
  const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify(catalog()),{status:200}));vi.stubGlobal("fetch",fetch);
  const client=scopedTeamAccess({accountId:"account",serviceId:"service"});await client.workspaceAgents("workspace");
  expect(fetch.mock.calls[0][0]).toBe("/api/crew/workspaces/workspace/workspace-agents");
  expect(fetch.mock.calls[0][1]).toMatchObject({credentials:"same-origin",redirect:"error",cache:"no-store",headers:{"X-Minu-Team-Account":"account","X-Minu-Team-Service":"service"}});
  fetch.mockResolvedValueOnce(new Response('{"changed":true}',{status:200}));
  await client.changeWorkspaceAgent("workspace","configured",{expectedRevision:0,enabled:false});
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toEqual({expectedRevision:0,enabled:false});
});
it("freezes uncertain availability until authoritative reconciliation and retries the same revision",async()=>{
  const changeWorkspaceAgent=vi.fn().mockRejectedValueOnce(new Error("lost response")).mockResolvedValue(undefined),change=new WorkspaceAgentAvailabilityChange("workspace",{changeWorkspaceAgent});
  await expect(change.change(agent,false)).rejects.toThrow("lost response");const intent=change.pending;expect(Object.isFrozen(intent?.input)).toBe(true);
  await expect(change.change({...agent,revision:1},true)).rejects.toBeInstanceOf(TeamAccessError);
  expect(change.reconcile(catalog())).toBe("unchanged");await change.retry();expect(changeWorkspaceAgent.mock.calls[0][2]).toBe(changeWorkspaceAgent.mock.calls[1][2]);
  expect(change.reconcile(catalog({...agent,revision:1,enabled:false,state:"disabled"}))).toBe("confirmed");expect(change.pending).toBeUndefined();
});
it("an intervening disable supersedes an old enable retry without recreating availability",async()=>{
  const changeWorkspaceAgent=vi.fn().mockRejectedValue(new Error("lost response")),change=new WorkspaceAgentAvailabilityChange("workspace",{changeWorkspaceAgent});
  await expect(change.change({...agent,revision:1,enabled:false,state:"disabled"},true)).rejects.toThrow();
  expect(change.reconcile(catalog({...agent,revision:3,enabled:false,state:"disabled"}))).toBe("changed");expect(change.pending).toBeUndefined();
  await expect(change.retry()).rejects.toBeInstanceOf(TeamAccessError);expect(changeWorkspaceAgent).toHaveBeenCalledTimes(1);
});
it("routine profile availability updates do not replace a frozen administrative intent",async()=>{
  const changeWorkspaceAgent=vi.fn().mockRejectedValueOnce(new Error("lost response")).mockResolvedValue(undefined),change=new WorkspaceAgentAvailabilityChange("workspace",{changeWorkspaceAgent});
  await expect(change.change(agent,false)).rejects.toThrow();const frozen=change.pending;
  expect(change.reconcile(catalog({...agent,label:"Updated label",available:false,state:"unavailable"}))).toBe("unchanged");expect(change.pending).toBe(frozen);
  await change.retry();expect(changeWorkspaceAgent.mock.calls[1][2]).toBe(frozen?.input);
  expect(change.reconcile(catalog({...agent,revision:1,enabled:false,available:false,state:"disabled"}))).toBe("confirmed");
});

it("clears an unavailable pending enable and cannot revive it after configuration repair",async()=>{
  const changeWorkspaceAgent=vi.fn().mockRejectedValue(new Error("lost response")),change=new WorkspaceAgentAvailabilityChange("workspace",{changeWorkspaceAgent});
  const disabled={...agent,revision:1,enabled:false,state:"disabled" as const};
  await expect(change.change(disabled,true)).rejects.toThrow();
  expect(change.reconcile(catalog({...disabled,available:false}))).toBe("changed");expect(change.pending).toBeUndefined();
  expect(change.reconcile(catalog(disabled))).toBeUndefined();
  await expect(change.retry()).rejects.toBeInstanceOf(TeamAccessError);expect(changeWorkspaceAgent).toHaveBeenCalledTimes(1);
});
