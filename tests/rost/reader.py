"""Run with Playwright and a local backend. The tab and storage APIs are simulated."""
import os, json
from pathlib import Path
from playwright.sync_api import sync_playwright
root=Path(__file__).resolve().parents[2]
ext=root/'extension'
base='http://127.0.0.1:8000/'
port=os.getenv('ROST_TEST_PORT','8000')
seen=[]
errors=[]
def route(r):
    name=r.request.url.removeprefix(base).split('#')[0]
    path=(ext/name).resolve()
    if name.startswith('api/'):
        res=r.fetch(url=r.request.url.replace(':8000/',':'+port+'/'),timeout=130000)
        assert res.ok,(name,res.status)
        seen.append(name)
        r.fulfill(response=res)
    elif path.is_relative_to(ext) and path.is_file():
        mime={'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html'}.get(path.suffix,'application/octet-stream')
        r.fulfill(path=path,content_type=mime)
    else:r.abort()

with sync_playwright() as pw:
    cache=Path(os.environ.get('LOCALAPPDATA',''))/'ms-playwright'
    exe=next(cache.glob('chromium_headless_shell-*/chrome-headless-shell-win64/chrome-headless-shell.exe'),None)
    b=pw.chromium.launch(headless=True,executable_path=str(exe) if exe else None,args=['--autoplay-policy=no-user-gesture-required'])
    p=b.new_page(viewport={'width':450,'height':650})
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('console',lambda c:print(c.text[:160]) if c.type=='warning' else None)
    p.set_content('<main>Biblioteca din mun. Orhei se deschide la ora 10.</main>')
    pdf=p.pdf()
    p.route('**/*',route)
    p.add_init_script("""Object.assign(window.chrome??={},{
      storage:{local:{get:async opts=>opts,set:async()=>{}},onChanged:{addListener:()=>{}}},
      runtime:{onMessage:{addListener:()=>{}},sendMessage:async()=>({value:null})},
      tabs:{query:async()=>[{id:1}]},scripting:{executeScript:async()=>[{result:''}]}
    })""")
    popup=json.loads((ext/'manifest.json').read_text(encoding='utf8'))['action']['default_popup']
    p.goto(base+popup)
    assert p.locator('h1').inner_text()=='Cititor RO'
    assert p.locator('#btn-play').is_visible()
    assert p.is_checked('#bad-words-toggle')
    p.uncheck('#bad-words-toggle')
    p.check('#bad-words-toggle')
    assert p.locator('#question-file').count()==1
    if os.getenv('ROST_TEST_STT'):
        wav=p.request.post(base.replace(':8000/',':'+port+'/')+'api/speak',data={'text':'La ce oră se deschide biblioteca din Orhei?'}).body()
        p.locator('#question-file').set_input_files({'name':'question.wav','mimeType':'audio/wav','buffer':wav})
        p.wait_for_function("document.querySelector('#qa-question').value.length>0",timeout=120000)
        print('Transcription',p.input_value('#qa-question'))
    p.locator('a[href="popup.html"]').click()
    p.wait_for_url('**/popup.html')
    p.locator('nav a').first.click()
    p.wait_for_url('**/'+popup)
    p.goto(base+'pdf_reader.html')
    p.locator('#pdf-file').set_input_files({'name':'sample.pdf','mimeType':'application/pdf','buffer':pdf})
    p.wait_for_function("document.querySelector('#page-info').textContent.includes('1 din 1')",timeout=12000)
    p.locator('#btn-play').click()
    p.wait_for_function("document.querySelector('#chunk-normalized').textContent.includes('Orhei')",timeout=35000)
    p.wait_for_timeout(2500)
    assert 'api/speak' in seen and 'api/prepare' in seen,seen
    print('PASS navigation, PDF.js, real /prepare and /speak',p.locator('#chunk-normalized').inner_text(),flush=True)
    if os.getenv('ROST_LIVE_AI'):
        p.locator('#qa-question').fill('La ce oră se deschide biblioteca?')
        p.locator('#qa-submit').click()
        p.wait_for_function("document.querySelector('#qa-meta').textContent.includes('gemma')",timeout=135000)
        print('Answer',p.locator('#qa-answer').inner_text(),flush=True)
    assert not errors,errors
    b.close()
