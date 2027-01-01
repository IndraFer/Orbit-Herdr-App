import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const entry = process.argv[2] ? pathToFileURL(process.argv[2]) : new URL('../mods/orbit-sidebar/native-hook-children.mjs', import.meta.url);
const { projectHook, hookOwner, saveHook, readHookChildren, hookConfig } = await import(entry);
const tmp = mkdtempSync(join(tmpdir(), 'orbit-native-hooks-'));
const now = Date.now();
const ids = {parent:'a1111111-1111-1111-1111-111111111111', other:'b2222222-2222-2222-2222-222222222222', agent:'c3333333-3333-3333-3333-333333333333'};
const owners = {antigravity:{pid:21, stamp:now - 20000, name:'antigravity'}, claude:{pid:23, stamp:now - 20000, name:'claude'}, codex:{pid:25, stamp:now - 20000, name:'codex'}};
const root = path => join(tmp,path);
assert.equal(hookOwner('antigravity',42,pid=>({42:{ppid:21,name:'sh'},21:{...owners.antigravity,ppid:1}}[pid])).pid,21);
assert.equal(hookOwner('codex',42,pid=>({42:{ppid:22,name:'sh'},22:{ppid:1,name:'zsh'}}[pid])),null);
assert.equal(hookOwner('codex',42,pid=>({42:{...owners.codex,pid:42,ppid:25},25:{...owners.codex,ppid:1}}[pid])).pid,42);
assert.ok(hookConfig('codex').hooks.Interrupt);
assert.ok(hookConfig('claude').hooks.SubagentStop);
assert.ok(hookConfig('antigravity')['orbit-subagents'].PreInvocation);
async function put(engine, kind, fields, t=now, owner=owners[engine]) {
 const data=projectHook(engine,{[engine==='antigravity'?'hookEventName':'hook_event_name']:kind,...fields,lastUserInput:'private prompt',last_assistant_message:'private reply',transcript_path:'/private/file'});
 assert.ok(data); assert.doesNotMatch(JSON.stringify(data),/private/);
 await saveHook(root('journal'),engine,owner,data,t);
}
const read=(engine,owner=owners[engine],t=now,active=true)=>readHookChildren(root('journal'),engine,owner,active,t);
try {
 await put('antigravity','PreInvocation',{conversationId:ids.agent,rootConversationId:ids.parent});
 assert.equal(await read('antigravity'),null);
 await put('antigravity','SessionStart',{conversationId:ids.parent,rootConversationId:ids.parent});
 assert.deepEqual(await read('antigravity'),{source:'Antigravity',counts:{recorded:1},rows:[]});
 assert.equal(await read('antigravity',{...owners.antigravity,stamp:now-21000}),null);
 for (const engine of ['claude','codex']) {
  const event={session_id:ids.parent,agent_id:'agent-42',agent_type:'reviewer'};
  await put(engine,'SessionStart',{session_id:ids.parent});
  await put(engine,'SubagentStart',event);
  assert.deepEqual((await read(engine)).rows,[{name:'reviewer',status:'running'}]);
  assert.deepEqual((await read(engine,owners[engine],now+100000)).counts,{recorded:1});
  assert.deepEqual((await read(engine,owners[engine],now,false)).counts,{recorded:1});
  await put(engine,engine==='codex'?'Interrupt':'UserPromptSubmit',{session_id:ids.parent},now+1);
  assert.deepEqual((await read(engine,owners[engine],now+1)).counts,{recorded:1});
  await put(engine,'SubagentStop',event,now+1);
  await put(engine,'SubagentStart',event,now-1); // Late older event cannot restore running.
  assert.deepEqual((await read(engine,owners[engine],now+1)).counts,{done:1});
  await put(engine,'SessionStart',{session_id:ids.other},now+2);
  assert.equal(await read(engine,owners[engine],now+2),null);
  await put(engine,'SessionEnd',{session_id:ids.parent},now+3); // An old root's end must not clear the new one.
  await put(engine,'SubagentStart',{...event,session_id:ids.other},now+4);
  assert.deepEqual((await read(engine,owners[engine],now+4)).counts,{running:1});
  await put(engine,'SessionEnd',{session_id:ids.other},now+5);
  assert.equal(await read(engine,owners[engine],now+5),null);
 }
 assert.equal(projectHook('antigravity',{hookEventName:'SessionStart',conversationId:ids.agent}),null);
 console.log('PASS: native event schemas; exact owner and root; live expiry; stop; session switch; metadata only');
} finally {rmSync(tmp,{recursive:true,force:true});}
