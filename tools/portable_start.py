"""Portable Rost. Everything is resolved relative to this directory."""
import json, os, time, subprocess, sys, socket, threading
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial

ROOT=Path(__file__).resolve().parent
os.chdir(ROOT)
HOST='127.0.0.1'
TEST='--test' in sys.argv
MODEL,API,DEMO=(28082,28000,28765) if TEST else (8082,8000,8765)
EXE=ROOT/'engine/llama-server.exe'
CACHE=ROOT/'work'
CACHE.mkdir(exist_ok=True)
os.environ.update(READER_MODELS=str(ROOT/'models'),LLM_BASE_URL=f'http://{HOST}:{MODEL}',
    LLM_MODEL='gemma-4-e4b',STT_MODEL=str(ROOT/'models/whisper-small'),HF_HUB_OFFLINE='1',
    STT_ALLOW_DOWNLOAD='0',PIPER_VOICE='mihai-medium',
    TMP=str(CACHE),TEMP=str(CACHE),PYTHONUTF8='1',OPENBLAS_NUM_THREADS='1',
    PATH=str(ROOT/'runtime')+os.pathsep+os.environ['PATH'])
local=build_opener(ProxyHandler({}))
children=[]

def call(port,route,data=None,timeout=3):
    req=Request(f'http://{HOST}:{port}/{route}',None if data is None else json.dumps(data).encode(),
                {'Content-Type':'application/json'})
    with local.open(req,timeout=timeout) as res:
        return res.read() if route=='api/speak' else json.load(res)

def free(port):
    with socket.socket() as sock:
        try: sock.bind((HOST,port))
        except OSError: return False
    return True

def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        proc.wait(timeout=10)

def launch(args,port,path,log,timeout):
    with (CACHE/log).open('wb') as output:
        proc=subprocess.Popen(args,stdout=output,stderr=output,stdin=subprocess.DEVNULL)
    children.append(proc)
    for _ in range(timeout):
        if proc.poll() is not None: break
        try:
            if call(port,path,timeout=1): return proc
        except (OSError,ValueError): pass
        time.sleep(1)
    stop(proc)
    raise RuntimeError('Startup failed. See work/'+log)

def gpu():
    if '--cpu' in sys.argv: return None
    try:
        out=subprocess.run([EXE,'--list-devices'],capture_output=True,timeout=18)
        lines=(out.stdout+out.stderr).decode(errors='replace').splitlines()
        for brand in ('nvidia','radeon rx','intel arc'):
            for line in lines:
                if line.strip().startswith('Vulkan') and brand in line.lower():
                    return line.split(':')[0].strip()
    except (OSError,subprocess.TimeoutExpired): pass

def model():
    args=[EXE,'-m','models/gemma-4-E4B-it-Q4_K_M.gguf','--mmproj','models/mmproj-F16.gguf',
          '--alias','gemma-4-e4b','--host',HOST,'--port',str(MODEL),'--no-mmproj-offload',
          '-np','1','-c','4096','--image-max-tokens','280','-cram','0','--reasoning','off',
          '-t',str(max(1,min(6,(os.cpu_count() or 4)-1))),'--no-webui','--no-slots']
    device=gpu()
    if device:
        print('Starting Gemma 4 on',device,flush=True)
        try: return launch(args+['--device',device,'-ngl','24'],MODEL,'health','gpu.log',150)
        except RuntimeError: print('GPU unavailable. Switching to CPU.',flush=True)
    print('Starting Gemma 4 on CPU...',flush=True)
    return launch(args+['--device','none','-ngl','0','-b','256','-ub','128','--no-warmup','-ctk','q8_0','-ctv','q8_0'],MODEL,'health','cpu.log',180)

class Demo(SimpleHTTPRequestHandler):
    def log_message(self,*args): pass
    def list_directory(self): self.send_error(404)

def verify():
    from PIL import Image
    import io,base64
    result=call(API,'api/prepare',{'text':'str. Ion, сука','use_gemma':False},60)
    assert '[cenzurat]' in result['chunks'][0]['normalized'] and 'strada' in result['chunks'][0]['normalized'].lower(),result
    assert call(API,'api/speak',{'text':'Bună ziua!'},60)[:4]==b'RIFF'
    print('PASS dictionary, moderation, Piper',flush=True)
    buf=io.BytesIO()
    Image.new('RGB',(180,120),'green').save(buf,'JPEG')
    res=call(API,'api/ask',{'page_text':'Biblioteca este deschisă de luni până vineri.',
        'question':'Descrie pe scurt pagina și imaginea.', 'image_base64':'data:image/jpeg;base64,'+base64.b64encode(buf.getvalue()).decode(),'mode':'mark'},165)
    assert res['answer'].strip()
    print('PASS Gemma vision:',res['answer'],flush=True)

def main():
    for port in (MODEL,API):
        if not free(port):
            raise RuntimeError(f'Port {port} in use. Stop the other Rost / AI server before starting this copy.')
    for name in ('whisper-small/model.bin','whisper-small/tokenizer.json','gemma-4-E4B-it-Q4_K_M.gguf','mmproj-F16.gguf','ro_RO-mihai-medium.onnx','ro_RO-mihai-medium.onnx.json'):
        if not (ROOT/'models'/name).exists(): raise RuntimeError('Missing model: '+name)
    model()
    print('Starting text and speech API...',flush=True)
    launch([sys.executable,'-B','-m','uvicorn','backend.main:app','--host',HOST,'--port',str(API),
            '--no-access-log'],API,'api/health','api.log',75)
    services=call(API,'api/health')['services']
    if not all(value.startswith('ready') for value in services.values()):
        raise RuntimeError('Check work/api.log: '+str(services))
    if free(DEMO):
        server=ThreadingHTTPServer((HOST,DEMO),partial(Demo,directory=str(ROOT/'demo')))
        threading.Thread(target=server.serve_forever,daemon=True).start()
        print(f'Demo: http://localhost:{DEMO}/  |  http://localhost:{DEMO}/filtru.html',flush=True)
    else: print('Demo port busy. Skipping demo server.')
    if TEST:
        verify()
        stop(children[0])  # release Gemma before testing Whisper on lower-memory PCs
        from backend.stt_engine import stt_engine
        audio=call(API,'api/speak',{'text':'La ce oră se deschide biblioteca din Orhei?'},60)
        text=stt_engine.transcribe(audio)['text']
        if not text.strip(): raise RuntimeError('Empty Whisper transcript')
        print('PASS Whisper:',text)
        return
    print('ROST READY. Load unpacked folder in Edge or Chrome:',ROOT/'extension',flush=True)
    print('Leave this window open. Press Ctrl+C to stop.',flush=True)
    while all(p.poll() is None for p in children): time.sleep(1)
    raise RuntimeError('A service stopped. See the work folder.')

if __name__=='__main__':
    try: main()
    except KeyboardInterrupt: print('Stopping Rost...')
    except Exception as exc:
        print('ERROR:',exc)
        sys.exit(1)
    finally:
        for child in reversed(children): stop(child)
