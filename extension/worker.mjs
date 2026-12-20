import {effective,processText} from './modes.mjs';
import {command} from './commands.mjs';
import {gemmaPass} from './gemma.mjs';

async function handle(message, sender) {
  if (message.type==='rost-command') {
    const fromPage=!!sender.tab && !sender.url.startsWith(chrome.runtime.getURL(''));
    const tab=fromPage?sender.tab:await chrome.tabs.get(message.tabId);
    await command(message.name,tab,fromPage);
    return {ok:true};
  }
  if (!sender.tab || sender.frameId!==0 || !sender.url) return null;
  const url=new URL(sender.url);
  const site=url.protocol+'//'+url.hostname+'/*';
  const settings=await chrome.storage.local.get([site,'gemma','always']);
  const mode=effective(settings[site],settings.always);
  if (message.type==='rost-ai' && mode.abbr && settings.gemma!==false) {
    const result=processText(message.raw,mode);
    // One selected target per request. Recompute trusted candidates in the extension.
    const pending=result.decisions.filter(d=>d.options);
    if (!Number.isInteger(message.index) || !pending[message.index]) return null;
    const target=pending[message.index];
    for (const d of pending) if (d!==target) delete d.options;
    const answer=await gemmaPass(message.raw,result,new AbortController().signal);
    const changed=answer.decisions.find(d=>d.start===target.start);
    return {start:target.start,end:target.end,after:changed.after,offline:answer.offline,more:message.index+1<pending.length};
  }
  return null;
}

chrome.runtime.onMessage.addListener((message,sender,reply)=>{
  if (message?.type==='rost-health') {
    reply({ready:true});
    return;
  }
  if (!['rost-ai','rost-command'].includes(message?.type)) return;
  (async()=>{
    try { reply(await handle(message,sender)); }
    catch (err) { reply(message.type==="rost-command"?{error:err.message}:null); }
  })();
  return true;
});

// Reconcile saved sites when permission is revoked through Chrome's own UI.
chrome.permissions.onRemoved.addListener(async()=>{
  for (const script of await chrome.scripting.getRegisteredContentScripts()) {
    if (!script.id.startsWith('rost-')) continue;
    if (!await chrome.permissions.contains({origins:script.matches})) {
      await chrome.storage.local.remove(script.id==='rost-always'?'always':script.matches);
      await chrome.scripting.unregisterContentScripts({ids:[script.id]});
    }
  }
});

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener(async(name,tab)=>{
    if (!['abbr','filter','describe'].includes(name)) return;
    try {
      await command(name,tab);
      if (chrome.action && tab?.id) {
        await chrome.action.setBadgeText({tabId:tab.id,text:''});
        await chrome.action.setTitle({tabId:tab.id,title:'Rost • Cititor în română'});
      }
    }
    catch (err) {
      await chrome.action.setBadgeText({tabId:tab?.id,text:'!'});
      await chrome.action.setTitle({tabId:tab?.id,title:err.message});
      try { await chrome.action.openPopup(); } catch {}
    }
  });
}
