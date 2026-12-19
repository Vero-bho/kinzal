const get = id => document.getElementById(id), video = get('video');
let socket, room, url = '', received = 0, lastSeek = -10000;
let myName = '';
let buffering = false, force = false, blocked = false, starting = false;
const online = () => socket && socket.readyState === WebSocket.OPEN;
const status = text => get('status').textContent = text;
function send(type, data = {}) {
    if (online()) socket.send(JSON.stringify({type, ...data}));
}
function addMessage(item) {
    const line = document.createElement('div');
    line.className = 'chat-message'; line.textContent = item.name + ': ' + item.text;
    get('chat').append(line);
    if (get('chat').children.length > 50) get('chat').firstChild.remove();
    get('chat').scrollTop = get('chat').scrollHeight;
}
function play() {
    if (!online() || blocked || starting || !video.paused || video.ended) return;
    starting = true;
    video.play().then(() => get('allow').hidden = true).catch(error => {
        if (error.name === 'NotAllowedError') { blocked = true; get('allow').hidden = false; }
        else if (error.name !== 'AbortError') status(error.message);
    }).finally(() => starting = false);
}
function sync() {
    if (!online() || !room || !url || video.readyState < 1) return;
    let target = room.time + (room.playing ? (performance.now() - received) / 1000 : 0);
    if (Number.isFinite(video.duration)) target = Math.min(target, video.duration);
    target = Math.max(0, target);
    if (!room.playing) { video.pause(); video.playbackRate = 1; get('allow').hidden = true; }
    if (video.seeking) return;
    const difference = target - video.currentTime, ready = !buffering && video.readyState >= 3;
    if (force || (ready && Math.abs(difference) > 3 && performance.now() - lastSeek > 8000)) {
        force = false; lastSeek = performance.now();
        if (Math.abs(difference) > 0.1) { video.currentTime = target; return; }
    }
    if (!ready) return;
    video.playbackRate = room.playing && Math.abs(difference) > 0.3 ? (difference > 0 ? 1.05 : 0.95) : 1;
    if (room.playing) play();
}
function apply(data, first = false) {
    room = data; received = performance.now();
    if (url !== data.url) {
        url = data.url; buffering = false; video.pause(); video.playbackRate = 1;
        if (url) video.src = url; else video.removeAttribute('src');
        video.load(); force = true;
    }
    if (first || ['seek', 'play', 'pause'].includes(data.command)) force = true;
    sync();
}
function connect() {
    socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host);
    socket.onopen = () => {
        status('В комнате');
        if (myName) send('name', {name: myName});
    };
    socket.onmessage = event => {
        const data = JSON.parse(event.data);
        if (data.type === 'welcome') {
            get('chat').replaceChildren(); data.history.forEach(addMessage);
            get('name').textContent = 'Вы — ' + data.name; apply(data.state, true);
        }
        if (data.type === 'name') {
            myName = data.name;
            get('name').textContent = 'Вы — ' + myName;
            get('username').value = myName;
        }
        if (data.type === 'state') apply(data);
        if (data.type === 'chat') addMessage(data);
        if (data.type === 'clients') get('clients').textContent = data.names.join(', ');
    };
    socket.onclose = () => { video.pause(); status('Нет связи. Переподключение…'); setTimeout(connect, 2000); };
    socket.onerror = () => socket.close();
}
get('play').onclick = () => { if (url) { blocked = false; play(); send('play'); } };
get('pause').onclick = () => send('pause');
get('allow').onclick = () => { blocked = false; play(); send(room && room.playing ? 'sync' : 'play'); };
get('seek').onchange = event => {
    if (Number.isFinite(video.duration)) send('seek', {time: video.duration * event.target.value / 100});
};
video.onloadedmetadata = video.onseeked = sync;
video.onwaiting = () => { buffering = true; video.playbackRate = 1; status('Загрузка видео…'); };
video.oncanplay = () => { buffering = false; status(online() ? 'В комнате' : 'Нет связи'); send('sync'); sync(); };
video.onplaying = () => { buffering = false; };
video.onerror = () => status('Не удалось открыть видео. Проверьте файл или ссылку.');
const time = value => Number.isFinite(value) ? Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0') : '0:00';
video.ontimeupdate = () => {
    get('time').textContent = time(video.currentTime) + ' / ' + time(video.duration);
    get('seek').value = video.duration ? video.currentTime / video.duration * 100 : 0;
};
get('chat-form').onsubmit = event => {
    event.preventDefault(); const text = get('message').value.trim();
    if (text && online()) { send('chat', {text}); get('message').value = ''; }
};
get('video-form').onsubmit = event => { event.preventDefault(); send('video', {url: get('url').value.trim()}); };
get('file').onchange = async event => {
    const input = event.target;
    if (!input.files[0]) return;
    const form = new FormData(); form.append('video', input.files[0]);
    input.disabled = true; status('Загрузка файла…');
    try {
        const response = await fetch('/upload', {method: 'POST', body: form});
        if (!response.ok) throw new Error(await response.text());
        status('Видео открыто у всех');
    } catch (error) { status('Ошибка: ' + error.message); }
    finally { input.disabled = false; input.value = ''; }
};
setInterval(sync, 1000);
connect();

get('name-form').onsubmit = event => {
    event.preventDefault();
    if (!online()) { status('Нет связи. Дождитесь подключения.'); return; }
    const name = get('username').value.trim();
    if (name) send('name', {name});
};
