import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
const ext = new URL('../extension/', import.meta.url);
const manifest = JSON.parse(readFileSync(new URL('manifest.json',ext)));

test('one worker routes Rost and reader commands separately', async () => {
  const listeners=[], messages=[];
  globalThis.chrome={
    commands:{onCommand:{addListener:fn=>listeners.push(fn)}},
    runtime:{onMessage:{addListener:fn=>messages.push(fn)},getURL:p=>'chrome-extension://test/'+p},
    permissions:{onRemoved:{addListener:()=>{}}}
  };
  try {
    await import(new URL(manifest.background.service_worker,ext));
    assert.equal(listeners.length,2);
    assert.equal(Object.values(manifest.commands).filter(v=>v.suggested_key).length,4);
    let health;
    for (const cb of messages) cb({type:'rost-health'},{},r=>health=r);
    assert.equal(health.ready,true);
    const tab={id:1,url:'https://example.org/'};
    assert.equal(listeners[1]('describe',tab),undefined);
    await listeners[0]('read-next',tab);
  } finally { delete globalThis.chrome; }
});

test('last section reaches the final answer and screenshot is not needed per chunk', async () => {
  const { reduceDocument }=await import('../extension/backend-client.js');
  const parts=[];
  const result=await reduceDocument('START'+'a'.repeat(7400)+'FINAL','Test',async text=>{
    parts.push(text);
    return {answer:text.slice(-5)};
  });
  assert.equal(parts.length,3);
  assert.ok(result.includes('FINAL'));
});
test('reader and PDF use the same global filter, with a per-site pause',async()=>{
  const {loadSettings}=await import('../extension/settings.js');
  globalThis.chrome={storage:{local:{get:async()=>({always:{filter:true,skip:true},'https://example.org/*':{paused:{filter:true}}})}}};
  try{
    assert.equal((await loadSettings()).filterBadWords,true);
    assert.equal((await loadSettings()).filterSkip,true);
    assert.equal((await loadSettings({url:'https://example.org/x'})).filterBadWords,false);
  } finally {delete globalThis.chrome;}
});
