import asyncio
import math
import time
from pathlib import Path
from uuid import uuid4
from aiohttp import web, WSMsgType

folder = Path(__file__).parent
media = folder / 'media'
media.mkdir(exist_ok=True)
clients = {}
client_names = {}
history = []
video = {'url': '', 'time': 0, 'playing': False}
started = time.monotonic()
def state():
    seconds = video['time']
    if video['playing']: seconds += time.monotonic() - started
    return {'type': 'state', **video, 'time': seconds}
async def broadcast(data):
    for ws in list(clients):
        try: await ws.send_json(data)
        except (ConnectionError, RuntimeError): pass
async def send_clients(): await broadcast({'type': 'clients', 'names': list(client_names.values())})
async def set_video(url): video.update(url=url, time=0, playing=False); await broadcast(state())
async def room(request):
    global started 
    ws = web.WebSocketResponse(heartbeat=30, max_msg_size=8192)
    if not ws.can_prepare(request).ok: return web.FileResponse(folder / 'index.html', headers={'Cache-Control': 'no-store'})
    await ws.prepare(request)
    number = 1
    while number in clients.values(): number += 1
    clients[ws] = number
    name = f"Клиент {number}"
    client_names[ws] = name
    try:
        await ws.send_json({'type': 'welcome', 'name': name, 'history': history, 'state': state()})
        await send_clients()
        async for message in ws:
            if message.type != WSMsgType.TEXT: continue
            try:
                data = message.json()
                if not isinstance(data, dict): continue
                kind = data['type']
                if kind == 'name':
                    name = " ".join(str(data.get('name', '')).split())[:30]
                    if not name: continue
                    client_names[ws] = name
                    await ws.send_json({'type': 'name', 'name': name})
                    await send_clients()
                elif kind == 'chat':
                    text = str(data.get('text', '')).strip()[:500]
                    if text: item = {'type': 'chat', 'name': client_names[ws], 'text': text}; history.append(item); del history[:-50]; await broadcast(item)
                elif kind == 'sync': await ws.send_json(state())
                elif kind == 'video':
                    url = str(data.get('url', ''))[:2000]
                    if url.startswith(('http://', 'https://')): await set_video(url)
                elif kind in ('play', 'pause', 'seek'):
                    seconds = float(data['time'])if kind == 'seek'else state()['time']
                    if not math.isfinite(seconds): continue
                    video['time'] = max(0, seconds)
                    if kind != 'seek': video['playing'] = kind == 'play'
                    started = time.monotonic(); await broadcast({**state(), 'command': kind})
            except (ValueError, TypeError, KeyError): continue
    finally:
        clients.pop(ws, None)
        client_names.pop(ws, None)
        await send_clients()
    return ws
async def upload(request):
    reader = await request.multipart()
    part = await reader.next()
    if part is None or part.name != 'video': raise web.HTTPBadRequest(text='Выберите видео')
    suffix = Path(part.filename or '').suffix.lower()
    if suffix not in ('.mp4', '.webm', '.ogv', '.mov', '.m4v'): raise web.HTTPBadRequest(text='Нужен видеофайл, например MP4 или WebM')
    path = media / (uuid4().hex + suffix) 
    size = 0
    try:
        with path.open('wb')as file:
            while (chunk := await part.read_chunk(262144)):
                size += len(chunk)
                if size > 2 * 1024**3: raise web.HTTPBadRequest(text='Максимум 2 ГиБ')
                file.write(chunk)
        if size == 0: raise web.HTTPBadRequest(text='Пустой файл')
    except BaseException: path.unlink(missing_ok=True); raise
    await set_video('/media/' + path.name); return web.json_response({'ok': True})
async def file(request): return web.FileResponse(folder / request.match_info['name'], headers={'Cache-Control': 'no-store'})
async def clock(app):
    async def tick():
        while True: await asyncio.sleep(2); await broadcast(state())
    task = asyncio.create_task(tick()); yield ; task.cancel()
    try: await task
    except asyncio.CancelledError: pass
    for ws in list(clients): await ws.close()
app = web.Application()
app.router.add_get('/', room)
app.router.add_get('/{name:style.css|script.js|background.jpeg}', file)
app.router.add_post('/upload', upload)
app.router.add_static('/media/', media)
app.cleanup_ctx.append(clock)
def handle_loop_error(loop, context):
    error = context.get('exception'); callback = str(context.get('handle', ''))
    if isinstance(error, ConnectionResetError) and getattr(error, 'winerror', None) == 10054 and '_ProactorBasePipeTransport._call_connection_lost' in callback: return
    loop.default_exception_handler(context)
async def setup_errors(app): asyncio.get_running_loop().set_exception_handler(handle_loop_error); print('Кинозал запущен: http://localhost:8765'); print('Для остановки нажмите Ctrl+C.')
app.on_startup.append(setup_errors)
if __name__ == '__main__':
    try: web.run_app(app, host='0.0.0.0', port=8765, print=None)
    except KeyboardInterrupt: pass
    print('Сервер остановлен.')
