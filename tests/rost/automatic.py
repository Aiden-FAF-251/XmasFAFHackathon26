"""Click Rost popup controls against an article in an isolated test frame."""
import base64, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
base='http://127.0.0.1:8000/'
live=os.getenv('ROST_LIVE_AI')=='1'
def route(r):
    name=r.request.url.removeprefix(base).split('#')[0]
    if name=='filtru':
        r.fulfill(path=root/'demo/filtru.html',content_type='text/html; charset=utf-8')
    elif name=='article':
        r.fulfill(path=root/'demo/index.html',content_type='text/html; charset=utf-8')
    elif name in {p.name for p in (root/'extension').iterdir()}:
        mime={'.css':'text/css','.html':'text/html'}.get(Path(name).suffix,'application/javascript')
        r.fulfill(path=root/'extension'/name,content_type=mime+'; charset=utf-8')
    elif live and name in ['api/ask','api/speak']:
        if name=='api/ask':
            body=r.request.post_data_json
            assert body['question'] and body['image_base64'].startswith('data:image/jpeg;base64,')
        url=r.request.url.replace(':8000/',':'+os.getenv('ROST_TEST_PORT','8000')+'/')
        r.fulfill(response=r.fetch(url=url,timeout=80000))
    else:r.abort()
with sync_playwright() as pw:
    exe=next((Path(os.environ.get('LOCALAPPDATA',''))/'ms-playwright').glob('chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe'),None)
    b=pw.chromium.launch(executable_path=str(exe) if exe else None,args=['--autoplay-policy=no-user-gesture-required'])
    p=b.new_page()
    p.route('**/*',route)
    p.set_default_timeout(6000)
    errors=[]
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.add_init_script("""if (location.pathname==='/popup.html'){
      window.conf={gemma:false}; window.reg=[]; window.events=[]; window.allowed=false;
      window.tab={id:5,windowId:3,url:location.origin+'/article'};
      const save=async obj=>{
        Object.assign(conf,obj);
        for(const cb of [...events]) cb(Object.fromEntries(Object.keys(obj).map(k=>[k,{newValue:obj[k]}])),'local');
      };
      window.ready=new Promise(resolve=>document.addEventListener('DOMContentLoaded',()=>{
        const fr=document.createElement('iframe');fr.width=900;fr.height=950;
        fr.onload=()=>{window.article=fr.contentWindow;Object.assign(article.chrome??={},api);resolve()};
        fr.src=tab.url;document.body.append(fr);
      }));
      const api={
        runtime:{getURL:name=>location.origin+'/'+name},
        storage:{local:{get:async()=>conf,set:save},session:{set:async v=>window.transfer=v},
          onChanged:{addListener:f=>events.push(f),removeListener:f=>events.splice(events.indexOf(f),1)}},
        tabs:{query:async()=>[tab],create:async o=>window.opened=o.url,captureVisibleTab:async()=>window.photo},
        permissions:{request:async()=>allowed,remove:async()=>true},
        scripting:{getRegisteredContentScripts:async q=>reg.filter(s=>!q||q.ids.includes(s.id)),
          registerContentScripts:async arr=>reg.push(...arr),unregisterContentScripts:async q=>window.reg=reg.filter(s=>!q.ids.includes(s.id)),
          executeScript:async o=>{
            await ready;
            if(o.func)return [{result:article.eval('('+o.func.toString()+')()')}];
            const script=article.document.createElement('script');script.src='/live.js';article.document.body.append(script);
          }}
      };
      Object.assign(window.chrome??={},api);
    }""")
    p.goto(base+'popup.html')
    assert not errors,errors
    p.locator('#settings summary').click()
    p.locator('#always-abbr').click()
    assert not p.is_checked('#always-abbr')
    p.evaluate('window.allowed=true')
    p.check('#always-abbr')
    def check(abbr,filtered):
        p.wait_for_function("""([a,f])=>{
          const t=article.document.body.innerText;
          return t.includes('municipiul')===a && t.includes('[cenzurat]')===f
        }""",arg=[abbr,filtered])
    check(True,False)
    p.check('#always-filter')
    check(True,True)
    assert p.evaluate("reg.length===1 && reg[0].persistAcrossSessions && reg[0].matches.length===2 && !window.opened")
    # A newly loaded tab gets the persisted registration and no site-specific setting.
    p.evaluate('''async()=>{
      const frame=document.querySelector('iframe');
      await new Promise(done=>{frame.addEventListener('load',done,{once:true});frame.src=tab.url});
      for (const r of reg) await chrome.scripting.executeScript({files:r.js});
    }''')
    check(True,True)
    p.click('#live')
    check(False,True)
    p.click('#live')
    check(True,True)
    p.uncheck('#always-abbr')
    check(False,True)
    p.uncheck('#always-filter')
    check(False,False)
    assert p.evaluate('reg.length===0')
    p.check('#always-filter')
    check(False,True)
    photo=p.locator('iframe').screenshot(type='jpeg')
    p.evaluate('v=>window.photo=v','data:image/jpeg;base64,'+base64.b64encode(photo).decode())
    p.click('#describe')
    p.wait_for_function('!!window.opened')
    data=p.evaluate('transfer')
    item=next(iter(data.values()))
    assert item['mode']=='mark' and item['screenshot'] and 'Lecturi' in item['page_text']
    print('PASS permission denial, automatic modes, site exception, restore and popup description click',flush=True)
    p.evaluate('''async()=>{
      const frame=document.querySelector('iframe');
      await new Promise(done=>{frame.addEventListener('load',done,{once:true});frame.src='/filtru'});
      for (const r of reg) await chrome.scripting.executeScript({files:r.js});
    }''')
    p.wait_for_function("article.document.body.innerText.includes('[cenzurat]')")
    counts=p.evaluate('''Array.from(article.document.querySelectorAll("article p"),e=>e.innerText.split("[cenzurat]").length-1)''')
    assert counts==[6,6,6,6,0],counts
    p.evaluate("article.document.querySelector('button').click()")
    p.wait_for_function("article.document.querySelector('#extra').innerText.split('[cenzurat]').length===4")
    print('PASS moderation demo and dynamic comment')
    if live:
        p.add_init_script("Object.assign(window.chrome??={},{storage:{session:{get:async()=>("+json.dumps(data)+"),remove:async()=>{}}}})")
        p.goto(p.evaluate('opened'))
        p.wait_for_function("!!document.querySelector('#voice').src || !document.querySelector('#retry').hidden",timeout=85000)
        print(p.inner_text('#state'),p.inner_text('#description')[:220])
        assert p.evaluate("document.querySelector('#voice').src.startsWith('blob:')")
    assert not errors,errors
    b.close()
