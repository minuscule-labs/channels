import { expect,test,type APIRequestContext,type Page } from "@playwright/test";
const api=`http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT??58410}`;
const fixture=`http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT??58413}`;
const headers={authorization:"Bearer browser-fixture-service-token"};
test.use({extraHTTPHeaders:{}});
async function setup(page:Page,request:APIRequestContext,name:string){
  const {workspaces}=await(await request.get(`${api}/workspaces`,{headers})).json();
  const workspace=workspaces.find((w:{name:string})=>w.name==="Browser Test");
  const {members}=await(await request.get(`${api}/workspaces/${workspace.id}/members`,{headers})).json();
  const owner=members.find((m:{mentionHandle:string})=>m.mentionHandle==="david");
  const agent=members.find((m:{mentionHandle:string})=>m.mentionHandle==="builder");
  const {conversation}=await(await request.post(`${api}/conversations`,{headers,data:{workspaceId:workspace.id,name,participantIds:[owner.identityId,agent.identityId]}})).json();
  const destination=`/app/workspaces/${workspace.id}/conversations/${conversation.id}`;
  const {launchUrl}=await(await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination)}`)).json();
  await page.goto(launchUrl);await page.getByRole("button",{name:"Focused task",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Focused task",exact:true});
  await dialog.getByRole("textbox",{name:"Title",exact:true}).fill("Verify access permissions");
  await dialog.getByRole("textbox",{name:"Task objective",exact:true}).fill("Run the selected API permission checks. Report the tested revision and limits.");
  await dialog.getByRole("textbox",{name:"Acceptance criteria",exact:true}).fill("Inspection-only access cannot write\nResults identify actual checks");
  return {workspace,conversation,owner,agent,dialog};
}
test("focused task UI sets explicit delegation policy, shows progress/result and closes only after completion",async({page,request},info)=>{
  const f=await setup(page,request,"focused-task-ui");
  await expect(f.dialog.getByRole("checkbox",{name:"Allow agent task delegation"})).not.toBeChecked();
  await f.dialog.getByRole("checkbox",{name:"Allow agent task delegation"}).check();
  await expect(f.dialog.getByRole("checkbox",{name:"Allow agent task delegation"})).toBeChecked();
  await page.screenshot({path:info.outputPath("focused-task-brief.png")});
  await f.dialog.getByRole("button",{name:"Start task",exact:true}).click();
  await expect(f.dialog).toHaveCount(0);
  const panel=page.getByRole("dialog",{name:"Thread",exact:true});await expect(panel).toBeVisible();
  await expect(panel.getByLabel("Focused task status")).toContainText("pending");
  await expect(panel.getByRole("button",{name:"Close task",exact:true})).toHaveCount(0);
  const {threads}=await(await request.get(`${api}/conversations/${f.conversation.id}/threads`,{headers})).json();
  expect(threads).toHaveLength(1);
  expect(threads[0].thread.context).toHaveLength(1);
  expect(threads[0].thread.context[0].id).toBe(threads[0].thread.rootMessageId);
  const result={outcome:"passed",summary:"Focused permission checks passed",testedState:"Browser fixture, revision preview",checks:["Permission contract fixture"],artifacts:[],limits:["No model or worker ran in this browser fixture"]};
  const completed=await request.post(`${api}/internal/thread-tasks/${threads[0].id}`,{headers,data:{actorIdentityId:f.owner.identityId,expectedStates:["pending"],state:"completed",result}});
  expect(completed.ok()).toBe(true);
  await expect(panel.getByLabel("Focused task status")).toContainText("completed");
  await panel.getByRole("button",{name:"Close task",exact:true}).click();
  await expect(panel.getByLabel("Focused task status")).toContainText("Closed");
  await expect(panel.getByRole("combobox",{name:"Thread reply",exact:true})).toBeDisabled();
  await panel.getByRole("button",{name:"Close thread",exact:true}).click();
  await expect(page.getByRole("link",{name:"View task thread",exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath("focused-result-main.png")});
  const {messages}=await(await request.get(`${api}/conversations/${f.conversation.id}/messages`,{headers})).json();
  expect(messages).toHaveLength(2);expect(messages[1].to).toEqual([]);
});

test("uncertain task creation survives reload and retries its original brief without a second child",async({page,request})=>{
  const f=await setup(page,request,"focused-task-lost-ack");let lose=true;
  await page.route("**/local/conversations/*/tasks",async route=>{
    if(route.request().method()!=="POST"||!lose)return route.continue();lose=false;
    const target=new URL(route.request().url());const authority=target.host;target.hostname="127.0.0.1";
    await route.fetch({url:target.toString(),headers:{...route.request().headers(),host:authority,origin:`http://${authority}`}});
    return route.abort("failed");
  });
  await f.dialog.getByRole("button",{name:"Start task",exact:true}).click();
  await expect(f.dialog.getByRole("alert")).toContainText("may have been created");
  await page.reload();await page.getByRole("button",{name:"Focused task",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:"Focused task",exact:true});
  await expect(dialog.getByRole("textbox",{name:"Title",exact:true})).toBeDisabled();
  await expect(dialog.getByRole("textbox",{name:"Title",exact:true})).toHaveValue("Verify access permissions");
  await dialog.getByRole("button",{name:"Retry original task",exact:true}).click();await expect(dialog).toHaveCount(0);
  const {threads}=await(await request.get(`${api}/conversations/${f.conversation.id}/threads`,{headers})).json();expect(threads).toHaveLength(1);
});
