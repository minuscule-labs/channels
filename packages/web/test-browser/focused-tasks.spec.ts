import {expect,test} from '@playwright/test';
const api=`http://127.0.0.1:${process.env.MINU_TEST_CHANNELS_PORT??58410}`;
const fixture=`http://127.0.0.1:${process.env.MINU_TEST_FIXTURE_PORT??58413}`;
const headers={authorization:'Bearer browser-fixture-service-token'};
test.use({extraHTTPHeaders:{}});

test('task threads stay accessible at the latest message and link to their starting message', async ({ page, request }, info) => {
  const { workspaces } = await (await request.get(`${api}/workspaces`, { headers })).json();
  const workspace = workspaces.find((entry: { name: string }) => entry.name === 'Browser Test');
  const { members } = await (await request.get(`${api}/workspaces/${workspace.id}/members`, { headers })).json();
  const owner = members.find((entry: { mentionHandle: string }) => entry.mentionHandle === 'david');
  const agent = members.find((entry: { mentionHandle: string }) => entry.mentionHandle === 'builder');
  const { conversation } = await (await request.post(`${api}/conversations`, { headers, data: {
    workspaceId: workspace.id, name: 'Task navigation', participantIds: [owner.identityId, agent.identityId],
  } })).json();
  const post = async (body: string) => {
    const response = await request.post(`${api}/conversations/${conversation.id}/messages`, { headers, data: {
      participantId: owner.identityId, body, to: [],
    } });
    expect(response.ok()).toBe(true);
    return (await response.json()).message;
  };
  const root = await post('Review extraction evidence from this starting message');
  for (let index = 0; index < 30; index++) await post(`Later conversation update ${index + 1}`);
  expect((await request.patch(`${api}/conversations/${conversation.id}/task-policy`, { headers, data: {
    actorIdentityId: owner.identityId, policy: 'allowed',
  } })).ok()).toBe(true);
  const created = await request.post(`${api}/conversations/${conversation.id}/tasks`, { headers, data: {
    actorIdentityId: agent.identityId, agentIdentityId: agent.identityId, rootMessageId: root.id,
    requestId: 'task-navigation-0001', title: 'Review extraction evidence',
  } });
  expect(created.ok()).toBe(true);
  const { thread } = await created.json();
  expect((await request.post(`${api}/conversations/${thread.id}/messages`, { headers, data: { participantId: agent.identityId, body: "Review progress", to: [] } })).ok()).toBe(true);
  const { thread: discussion } = await (await request.post(`${api}/conversations/${conversation.id}/threads`, { headers, data: {
    actorIdentityId: owner.identityId, rootMessageId: root.id,
  } })).json();
  expect((await request.post(`${api}/conversations/${discussion.id}/messages`, { headers, data: {
    participantId: agent.identityId, body: 'Discussion reply beside delegated work', to: [],
  } })).ok()).toBe(true);
  const unread = async () => {
    const { summaries } = await (await request.get(`${api}/identities/me/inbox`, {
      headers: { ...headers, 'x-minu-actor-id': owner.identityId },
    })).json();
    return summaries.find((item: { conversationId: string }) => item.conversationId === thread.id)?.count;
  };
  const { launchUrl } = await (await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(`/app/workspaces/${workspace.id}/conversations/${conversation.id}`)}`)).json();
  await page.goto(launchUrl);
  const trigger = page.getByRole('button', { name: 'Threads, 2 threads, 2 unread replies', exact: true });
  const startingMessage = page.getByRole('article', { name: /^Message 1 from / });
  await expect(page.getByText('Later conversation update 30', { exact: true })).toBeInViewport();
  await expect(startingMessage).toBeAttached();
  await expect(startingMessage).not.toBeInViewport();
  await expect(trigger).toBeInViewport();
  await trigger.click();
  const menu = page.getByRole('dialog', { name: 'Threads', exact: true });
  await expect(menu).toContainText('Started from message #1');
  await expect(menu).toContainText(root.body);
  await expect(menu.getByRole('button', { name: root.body, exact: false }).first()).toBeVisible();
  await expect(menu.getByText('1 reply', { exact: true })).toHaveCount(2);
  expect(await unread()).toBe(1); // Browsing tasks does not acknowledge their messages.
  await page.screenshot({ path: info.outputPath('task-thread-navigation-desktop.png') });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await menu.getByRole('button', { name: 'View starting message 1 for Review extraction evidence', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect(startingMessage).toBeInViewport();
  await expect(startingMessage).toBeFocused();
  await expect(startingMessage.getByText('#1', { exact: true })).toHaveCount(0);
  expect(await unread()).toBe(1);
  await expect(startingMessage.getByRole('button', { name: 'Open thread for message 1', exact: true })).toBeVisible();
  await expect(startingMessage.getByRole('button', { name: 'Open thread for message 1', exact: true })).toContainText('1 reply');
  await expect(startingMessage.getByRole('button', { name: 'Open thread Review extraction evidence for message 1', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('thread-origin-links.png') });
  await trigger.click();
  await menu.getByRole('button', { name: /Review extraction evidence pending/ }).click();
  const panel = page.getByRole('region', { name: 'Thread', exact: true });
  await expect(panel.getByLabel('Thread status')).toContainText('pending');
  await expect(panel.getByRole('heading', { name: 'Review extraction evidence', level: 1, exact: true })).toBeVisible();
  await expect.poll(unread).toBe(0);
  await panel.getByRole('button', { name: 'Close thread', exact: true }).click();
  const discussionLink = startingMessage.getByRole('button', { name: 'Open thread for message 1', exact: true });
  const readTrigger = page.getByRole('button', { name: 'Threads, 2 threads, 1 unread reply', exact: true });
  await expect(readTrigger).toBeFocused();
  await discussionLink.click();
  await expect(panel.getByText('Discussion reply beside delegated work', { exact: true })).toBeVisible();
  await expect(panel.getByLabel('Thread status')).toHaveCount(0);
  await panel.getByRole('button', { name: 'Close thread', exact: true }).click();
  await expect(discussionLink).toBeFocused();
  const allReadTrigger = page.getByRole('button', { name: 'Threads, 2 threads', exact: true });
  await expect(allReadTrigger).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await allReadTrigger.click();
  await expect(menu).toBeInViewport();
  const bounds = (await menu.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.screenshot({ path: info.outputPath('task-thread-navigation-mobile.png') });
  await menu.getByRole('button', { name: /Review extraction evidence pending/ }).click();
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Close thread', exact: true }).click();
  await expect(allReadTrigger).toBeFocused();
});

test('conversation settings authorize agent tasks whose automatic results and Close remain visible',async({page,request},info)=>{
  const {workspaces}=await(await request.get(`${api}/workspaces`,{headers})).json();
  const workspace=workspaces.find((entry:{name:string})=>entry.name==='Browser Test');
  const {members}=await(await request.get(`${api}/workspaces/${workspace.id}/members`,{headers})).json();
  const owner=members.find((entry:{mentionHandle:string})=>entry.mentionHandle==='david');
  const agent=members.find((entry:{mentionHandle:string})=>entry.mentionHandle==='builder');
  const {conversation}=await(await request.post(`${api}/conversations`,{headers,data:{workspaceId:workspace.id,name:'Agent task policy',participantIds:[owner.identityId,agent.identityId]}})).json();
  const {message:root}=await(await request.post(`${api}/conversations/${conversation.id}/messages`,{headers,data:{participantId:owner.identityId,body:'Check the selected feature in a thread',to:[]}})).json();
  const destination=`/app/workspaces/${workspace.id}/conversations/${conversation.id}`;
  const {launchUrl}=await(await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(destination+'/settings')}`)).json();
  await page.goto(launchUrl);
  await expect(page.getByRole('heading',{name:'Agent autonomy',exact:true})).toBeVisible();
  await expect(page.getByRole('checkbox',{name:'Allow agents to delegate tasks',exact:true})).toHaveCount(0);
  // Retain explicit legacy API behavior for older agents; the visible approval lives on the agent.
  expect((await request.patch(`${api}/conversations/${conversation.id}/task-policy`,{headers,data:{actorIdentityId:owner.identityId,policy:'allowed'}})).ok()).toBe(true);
  await page.screenshot({path:info.outputPath('agent-delegation-setting.png')});
  await page.reload();await expect(page.getByRole('heading',{name:'Agent autonomy',exact:true})).toBeVisible();
  await page.getByRole('link',{name:'Back to Conversation',exact:true}).click();
  await page.getByRole('button',{name:'Open actions for message 1',exact:true}).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Start thread','Start focused task…','Copy link','Copy message']);
  await page.keyboard.press('Escape');
  // Service fixture creates an agent-attributed task; no model or worker executes here.
  const created=await request.post(`${api}/conversations/${conversation.id}/tasks`,{headers,data:{actorIdentityId:agent.identityId,agentIdentityId:agent.identityId,rootMessageId:root.id,requestId:'agent-task-ui-0001',title:'Verify permissions'}});
  expect(created.ok()).toBe(true);const {thread}=await created.json();
  await page.goto(destination+`?threadId=${thread.id}`);
  const panel=page.getByRole('region',{name:'Thread',exact:true});
  await expect(panel.getByLabel('Thread status')).toContainText('pending');
  await expect(panel.getByLabel('Thread status')).toContainText('Agent-created');
  await expect(panel.getByRole('button',{name:'Close thread to replies',exact:true})).toHaveCount(0);
  const resultBody='Selected check passed in the disposable browser fixture. No model or worker ran.';
  expect((await request.post(`${api}/internal/thread-tasks/${thread.id}`,{headers,data:{actorIdentityId:owner.identityId,expectedStates:['pending'],state:'completed',resultBody}})).ok()).toBe(true);
  await expect(panel.getByLabel('Thread status')).toContainText('completed');
  await panel.getByRole('button',{name:'Close thread to replies',exact:true}).click();
  await expect(panel.getByLabel('Thread status')).toContainText('Closed');
  await expect(panel.getByRole('combobox',{name:'Thread reply',exact:true})).toBeDisabled();
  await panel.getByRole('button',{name:'Close thread',exact:true}).click();
  await expect(page.getByRole('link',{name:'View thread',exact:true})).toBeVisible();
  await page.screenshot({path:info.outputPath('agent-task-result.png')});
  const {messages}=await(await request.get(`${api}/conversations/${conversation.id}/messages`,{headers})).json();
  expect(messages).toHaveLength(2);expect(messages[1].to).toEqual([]);
});

test('one agent approval enables Workspace review and a human starts a focused task from a message',async({page,request},info)=>{
  const {workspaces}=await(await request.get(`${api}/workspaces`,{headers})).json();
  const workspace=workspaces.find((w:{name:string})=>w.name==='Browser Test');
  const {members}=await(await request.get(`${api}/workspaces/${workspace.id}/members`,{headers})).json();
  const owner=members.find((m:{mentionHandle:string})=>m.mentionHandle==='david');
  const agent=members.find((m:{mentionHandle:string})=>m.mentionHandle==='builder');
  const {conversation}=await(await request.post(`${api}/conversations`,{headers,data:{workspaceId:workspace.id,name:'Human focused task creation',participantIds:[owner.identityId,agent.identityId]}})).json();
  await request.post(`${api}/conversations/${conversation.id}/messages`,{headers,data:{participantId:owner.identityId,body:'Review the recent engineering channels',to:[]}});
  const agentPath=`/app/workspaces/${workspace.id}/agents/${agent.identityId}`;
  const {launchUrl}=await(await request.get(`${fixture}/control-launch?destination=${encodeURIComponent(agentPath)}`)).json();
  await page.goto(launchUrl);
  const approval=page.getByRole('checkbox',{name:'Allow this agent to manage Channels in this Workspace',exact:true});
  await expect(approval).not.toBeChecked(); await approval.click(); await expect(approval).toBeChecked();
  await page.reload(); await expect(approval).toBeChecked();
  await page.screenshot({path:info.outputPath('agent-channels-approval.png')});
  const {conversation:reviewed}=await(await request.post(`${api}/conversations`,{headers,data:{workspaceId:workspace.id,name:'Reviewed elsewhere',participantIds:[owner.identityId]}})).json();
  const {message:reviewRoot}=await(await request.post(`${api}/conversations/${reviewed.id}/messages`,{headers,data:{participantId:owner.identityId,body:'Engineering decision',to:[]}})).json();
  const {thread:reviewThread}=await(await request.post(`${api}/conversations/${reviewed.id}/threads`,{headers,data:{actorIdentityId:agent.identityId,rootMessageId:reviewRoot.id}})).json();
  await page.goto(`/app/workspaces/${workspace.id}/conversations/${reviewed.id}?threadId=${reviewThread.id}`);
  await expect(page.getByLabel('Thread creation',{exact:true})).toContainText('Started by Builder Agent');
  const destination=`/app/workspaces/${workspace.id}/conversations/${conversation.id}`;
  await page.goto(destination);
  await page.getByRole('button',{name:'Open actions for message 1',exact:true}).click();
  await page.getByRole('menuitem',{name:'Start focused task…',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Start focused task',exact:true});
  await expect(dialog).toContainText('Review the recent engineering channels');
  await dialog.getByLabel('Title (optional)',{exact:true}).fill('Recent engineering review');
  // One eligible agent is selected automatically. The browser fixture executes the real
  // UI/client/control creation path, but intentionally runs no model or task worker.
  await page.screenshot({path:info.outputPath('create-focused-task-desktop.png')});
  await page.setViewportSize({width:390,height:844});
  await expect(dialog).toBeInViewport();
  const bounds=(await dialog.boundingBox())!;expect(bounds.x).toBeGreaterThanOrEqual(0);expect(bounds.x+bounds.width).toBeLessThanOrEqual(390);
  await page.screenshot({path:info.outputPath('create-focused-task-mobile.png')});
  let lostReceipt=true;
  await page.route('**/local/conversations/*/tasks',async route=>{
    if(!lostReceipt){await route.continue();return;}
    lostReceipt=false;
    const original=new URL(route.request().url());
    const committed=await route.fetch({url:route.request().url().replace('minu-channels.localhost','127.0.0.1'),headers:{...route.request().headers(),host:original.host}});expect(committed.ok()).toBe(true);
    await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Task receipt was lost'})});
  });
  await dialog.getByRole('button',{name:'Start task',exact:true}).click();
  await expect(dialog.getByRole('alert')).toContainText('task may have started');
  await expect(dialog.getByLabel('Title (optional)',{exact:true})).toBeDisabled();
  await dialog.getByRole('button',{name:'Retry same task',exact:true}).click();
  const panel=page.getByRole('region',{name:'Thread',exact:true});
  await expect(panel.getByLabel('Thread status')).toContainText('Human-started');
  const {threads}=await(await request.get(`${api}/conversations/${conversation.id}/threads`,{headers})).json();
  expect(threads).toHaveLength(1);expect(threads[0].name).toBe('Recent engineering review');
  expect(threads[0].thread.task.agentIdentityId).toBe(agent.identityId);
  expect(threads[0].thread.task.creatorIdentityId).toBe(owner.identityId);
  await page.goto(agentPath);await approval.click();await expect(approval).not.toBeChecked();
});
