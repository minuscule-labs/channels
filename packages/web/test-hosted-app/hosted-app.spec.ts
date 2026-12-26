import {expect,test,type Page} from "@playwright/test";
import type {TeamSession} from "@minu/channels-control/team-access-contracts";
import {toPublicBrowserPath} from "@minu/channels-core/browser-urls";
import {showParticipants} from "../test-browser/participant-menu";
const fixture=`http://127.0.0.1:${process.env.MINU_TEST_HOSTED_FIXTURE_PORT??59543}`,password="Hosted browser password 123!";
const headers=(session:TeamSession)=>({"x-minu-team-account":session.principal.accountId,"x-minu-team-service":session.principal.serviceId});
async function credentials(page:Page,name:string,display?:string){if(display)await page.getByLabel("Display name",{exact:true}).fill(display);await page.getByLabel("Account name",{exact:true}).fill(name);await page.getByLabel("Password",{exact:true}).fill(password);}
async function openBuilderActions(page:Page){
  const roster=await showParticipants(page);
  // The restored split can include a second Builder session in the thread.
  const conversation=roster.getByRole("complementary",{name:"Conversation participants, Shared engineering",exact:true});
  await conversation.getByRole("button",{name:"Open actions for Builder",exact:true}).click();
  await page.getByRole("menuitem",{name:"Agent",exact:true}).press("ArrowRight");
  return roster;
}
test("real account rich app creates shared work, starts configured agent, streams teammate results and clears scope on logout",async({page,browser,request},info)=>{
  const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
  const setup=await(await request.get(`${fixture}/setup`)).json();await page.goto(setup.setupUrl);await credentials(page,"owner","Owner");await page.getByLabel("Workspace name",{exact:true}).fill("Hosted engineering");await page.getByRole("button",{name:"Create team",exact:true}).click();
  await expect(page.getByRole("heading",{name:"Your team",exact:true})).toBeVisible();
  const owner=(await(await page.request.get("/team/api/status")).json()).session as TeamSession;
  const workspace=(await(await page.request.get("/api/crew/workspaces",{headers:headers(owner)})).json()).workspaces[0];
  await page.getByRole("button",{name:"Create invitation link",exact:true}).click();const invite=await page.getByLabel("Invitation link",{exact:true}).inputValue();
  const memberContext=await browser.newContext();try{
    const teammate=await memberContext.newPage();await teammate.goto(invite);await teammate.getByRole("button",{name:"New here? Create account",exact:true}).click();await credentials(teammate,"member","Teammate");await teammate.getByRole("button",{name:"Create account",exact:true}).click();await teammate.getByRole("button",{name:"Accept invitation",exact:true}).click();await expect(teammate.getByRole("heading",{name:"Your team",exact:true})).toBeVisible();
    const member=(await(await teammate.request.get("/team/api/status")).json()).session as TeamSession;
    await page.getByRole("link",{name:"Open Conversations",exact:true}).click();
    await page.goto(toPublicBrowserPath(`/app/workspaces/${workspace.id}/conversations/new`));
    await expect(page.getByRole("heading",{name:"Create a Conversation",exact:true})).toBeVisible();await page.getByLabel("Conversation name",{exact:true}).fill("Shared engineering");
    await page.getByText("Builder",{exact:true}).locator("xpath=ancestor::label").getByRole("checkbox").check();await page.getByText("Teammate",{exact:true}).locator("xpath=ancestor::label").getByRole("checkbox").check();
    await expect(page.getByLabel("Working folder",{exact:true})).toHaveCount(0);await page.getByRole("button",{name:"Create Conversation",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Shared engineering",exact:true})).toBeVisible();await expect(page.getByLabel("Live updates live",{exact:true})).toBeVisible();
    const conversationUrl=page.url();const conversations=(await(await page.request.get(`/api/crew/workspaces/${workspace.id}/conversations`,{headers:headers(owner)})).json()).conversations,conversation=conversations.find((item:{name:string})=>item.name==="Shared engineering");
    await teammate.getByRole("link",{name:"Open Conversations",exact:true}).click();await teammate.goto(conversationUrl);await expect(teammate.getByRole("heading",{name:"Shared engineering",exact:true})).toBeVisible();
    // A regular member starts the configured agent through the existing receipt controls.
    const memberRoster=await openBuilderActions(teammate);
    await expect(teammate.getByRole("menuitem",{name:"Start agent",exact:true})).toBeVisible();
    await expect(teammate.getByRole("menuitem",{name:"Fresh session",exact:true})).toHaveCount(0);
    await teammate.getByRole("menuitem",{name:"Start agent",exact:true}).click();
    await memberRoster.getByRole("button",{name:"Close participants",exact:true}).click();
    await expect.poll(async()=> (await(await request.get(`${fixture}/metrics`)).json()).starts).toBe(1);
    await teammate.getByLabel("Choose images",{exact:true}).setInputFiles({name:"shared.png",mimeType:"image/png",buffer:Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=","base64")});
    await expect(teammate.getByLabel("Uploading shared.png",{exact:true})).toHaveCount(0);
    const composer=teammate.getByRole("combobox",{name:"Conversation message",exact:true}).last();await composer.fill("@agent_builder implement the shared plan");await composer.press("Enter");
    await expect(teammate.getByText("Hosted browser result 1",{exact:true})).toBeVisible();await expect(page.getByText("Hosted browser result 1",{exact:true})).toBeVisible();
    await expect(page.getByRole("img",{name:"shared.png",exact:true})).toBeVisible();
    await expect.poll(()=>page.getByRole("img",{name:"shared.png",exact:true}).evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0)).toBe(true);
    await page.reload();await expect(page.getByText("Hosted browser result 1",{exact:true})).toBeVisible();
    await expect.poll(()=>page.getByRole("img",{name:"shared.png",exact:true}).evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0)).toBe(true);
    // Main's thread tabs remain useful in hosted mode without opening native surfaces.
    const messages=(await(await page.request.get(`/api/crew/conversations/${conversation.id}/messages`,{headers:headers(owner)})).json()).messages;
    const rootMessage=messages.find((item:{participantId:string})=>item.participantId===member.principal.identityId);
    expect((await page.request.post(`/api/crew/conversations/${conversation.id}/threads`,{headers:{origin:new URL(conversationUrl).origin,...headers(owner)},data:{rootMessageId:rootMessage.id}})).status()).toBe(201);
    await page.reload();await page.getByRole("button",{name:/^Threads,/}).click();
    await page.getByRole("button",{name:/implement the shared plan.*repl/}).click();
    const workPane=page.getByLabel("Conversation work pane",{exact:true});
    await expect(workPane.getByRole("tab",{name:/implement the shared plan/})).toBeVisible();
    await expect(workPane.getByRole("combobox",{name:"Thread reply",exact:true})).toBeVisible();
    await expect(workPane.getByText("implement the shared plan",{exact:false}).last()).toBeVisible();
    await expect(workPane.getByRole("button",{name:"Add work tab",exact:true})).toHaveCount(0);
    await expect(workPane.getByText("This operation is unavailable in the hosted workspace",{exact:true})).toHaveCount(0);
    await page.screenshot({path:info.outputPath("crew-rich-hosted-conversation.png")});
    const stale=await memberContext.newPage();await stale.goto(conversationUrl);await expect(stale.getByText("Hosted browser result 1",{exact:true})).toBeVisible();
    await teammate.getByRole("link",{name:/Team & sign out/}).last().click();await teammate.getByRole("button",{name:"Sign out",exact:true}).click();
    await expect(stale.getByRole("heading",{name:"Sign in",exact:true})).toBeVisible();await expect(stale.getByText("Hosted browser result 1",{exact:true})).toHaveCount(0);
    const denied=await teammate.request.get(`/api/crew/conversations/${conversation.id}`,{headers:headers(member)});expect(denied.status()).toBe(401);
    await teammate.goto(conversationUrl);await expect(teammate.getByRole("heading",{name:"Sign in",exact:true})).toBeVisible();await expect(teammate.getByText("Hosted browser result 1",{exact:true})).toHaveCount(0);
    await page.goto("/team");await page.getByRole("button",{name:"Account settings",exact:true}).click();
    await page.getByLabel("Display name",{exact:true}).fill("Updated owner");await page.getByRole("button",{name:"Save display name",exact:true}).click();
    await expect(page.getByText("Display name saved.",{exact:true})).toBeVisible();
    await page.getByRole("button",{name:"Sign out other sessions",exact:true}).click();
    await expect(page.getByText("Other sessions signed out. This session stays signed in.",{exact:true})).toBeVisible();
    await expect(page.getByText("Updated owner (you)",{exact:true})).toBeVisible();
    await page.getByRole("region",{name:"Account settings",exact:true}).screenshot({path:info.outputPath("crew-account-settings.png")});
    const recovery=await request.post(`${fixture}/recover-owner`);expect(recovery.status()).toBe(200);const reset=await recovery.json();
    // Issuance alone leaves the existing session valid across the real service restart.
    expect((await(await page.request.get("/team/api/status")).json()).session.principal).toEqual(owner.principal);
    await page.goto(reset.resetUrl);await expect(page.getByRole("heading",{name:"Reset your password",exact:true})).toBeVisible();
    expect(new URL(page.url()).hash).toBe("");
    await page.screenshot({path:info.outputPath("crew-account-reset.png")});
    await page.getByLabel("New password",{exact:true}).fill("replacement browser owner password");await page.getByRole("button",{name:"Reset password",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Password reset",exact:true})).toBeVisible();
    expect((await(await page.request.get("/team/api/status")).json()).session).toBeNull();
    await expect(page.getByRole("button",{name:"Go to sign in",exact:true})).toBeVisible();
    await page.screenshot({path:info.outputPath("crew-account-reset-complete.png")});
    await page.getByRole("button",{name:"Go to sign in",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Sign in",exact:true})).toBeVisible();
    await page.getByLabel("Account name",{exact:true}).fill("owner");await page.getByLabel("Password",{exact:true}).fill("replacement browser owner password");await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Your team",exact:true})).toBeVisible();
    expect((await(await page.request.get("/team/api/status")).json()).session.principal).toEqual(owner.principal);
    await page.goto(conversationUrl);await expect(page.getByText("Hosted browser result 1",{exact:true})).toBeVisible();
    // A stopped-writer backup restored to a new directory keeps rich history, but revokes old access.
    const restored=await request.post(`${fixture}/restore-owner`);expect(restored.status()).toBe(200);const restoredAccess=await restored.json();expect(restoredAccess.noNativeRestore).toBe(true);
    expect((await(await page.request.get("/team/api/status")).json()).session).toBeNull();
    await page.goto(restoredAccess.resetUrl);await expect(page.getByRole("heading",{name:"Reset your password",exact:true})).toBeVisible();expect(new URL(page.url()).hash).toBe("");
    await page.getByLabel("New password",{exact:true}).fill("restored browser owner password");await page.getByRole("button",{name:"Reset password",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Password reset",exact:true})).toBeVisible();await page.getByRole("button",{name:"Go to sign in",exact:true}).click();
    await page.getByLabel("Account name",{exact:true}).fill("owner");await page.getByLabel("Password",{exact:true}).fill("restored browser owner password");await page.getByRole("button",{name:"Sign in",exact:true}).click();
    await expect(page.getByRole("heading",{name:"Your team",exact:true})).toBeVisible();expect((await(await page.request.get("/team/api/status")).json()).session.principal).toEqual(owner.principal);
    await page.goto(conversationUrl);await expect(page.getByText("Hosted browser result 1",{exact:true})).toBeVisible();
    await expect.poll(()=>page.getByRole("img",{name:"shared.png",exact:true}).evaluate((img:HTMLImageElement)=>img.complete&&img.naturalWidth>0)).toBe(true);
    const restoredCatalogPath=`/api/crew/workspaces/${workspace.id}/workspace-agents`,restoredCatalog=(await(await page.request.get(restoredCatalogPath,{headers:headers(owner)})).json()).agents;
    expect(restoredCatalog[0].state).toBe("disabled");expect((await(await request.get(`${fixture}/metrics`)).json()).starts).toBe(1);
    await page.screenshot({path:info.outputPath("crew-restored-conversation.png")});
    // Explicit availability plus the normal UI Start creates a fresh session; historical work stays historical.
    expect((await page.request.post(`${restoredCatalogPath}/${restoredCatalog[0].configId}/availability`,{headers:{origin:new URL(conversationUrl).origin,...headers(owner)},data:{expectedRevision:restoredCatalog[0].revision,enabled:true}})).status()).toBe(200);
    await page.reload();await expect(page.getByRole("heading",{name:"Shared engineering",exact:true})).toBeVisible();
    const ownerRoster=await openBuilderActions(page);
    await page.getByRole("menuitem",{name:"Start agent",exact:true}).click();
    await ownerRoster.getByRole("button",{name:"Close participants",exact:true}).click();
    await expect.poll(async()=> (await(await request.get(`${fixture}/metrics`)).json()).starts).toBe(2);
    expect((await(await request.get(`${fixture}/metrics`)).json()).dispatches).toBe(1);
    const freshComposer=page.getByRole("combobox",{name:"Conversation message",exact:true}).last();await freshComposer.fill("@agent_builder continue with fresh restored work");await freshComposer.press("Enter");
    await expect(page.getByText("Hosted browser result 2",{exact:true})).toBeVisible();
    expect(errors).toEqual([]);
  }finally{await memberContext.close();}
});
