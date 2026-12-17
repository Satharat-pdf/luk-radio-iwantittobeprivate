/* วิทยุของลูก — เล่นเทปเพลงที่ลูก (StickPal) แต่งบนคอม
   1 แนว = 1 ไฟล์ mp3 ยาว (หลายเพลงต่อกัน) -> ข้ามเพลง = กระโดดเวลา ไม่ต้องโหลดไฟล์ใหม่ตอนล็อกจอ */
'use strict';
const $ = (s) => document.querySelector(s);
const au = $('#au');
const LS = {
  get(k, d) { try { const v = localStorage.getItem('luk.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('luk.' + k, JSON.stringify(v)); } catch (e) {} },
};
const GENRE_COLOR = { lofi_hiphop: '#c9a0ff', lofi_jazz: '#e7a86a', focus: '#8fd3a6', metal: '#b33a3a', heavy_metal: '#ff7a2f',
  symphonic_metal: '#b45fd6', symphony: '#ffd36e', synthwave: '#ff5fa8', chiptune: '#6fc6ff' };

const S = {
  data: null, tape: null, idx: -1, listened: 0, lastT: null, jumping: false, rated: {},
  blobUrl: null, unlocked: false, saveTick: 0,
};

/* ---------------- ไอคอน pixel ---------------- */
const ICON = {
  play: ['..#.....', '..##....', '..###...', '..####..', '..####..', '..###...', '..##....', '..#.....'],
  pause: ['........', '.##..##.', '.##..##.', '.##..##.', '.##..##.', '.##..##.', '.##..##.', '........'],
  next: ['........', '#...#..#', '##..##.#', '###.####', '###.####', '##..##.#', '#...#..#', '........'],
  prev: ['........', '#..#...#', '#.##..##', '####.###', '####.###', '#.##..##', '#..#...#', '........'],
  heart: ['........', '.##..##.', '########', '########', '.######.', '..####..', '...##...', '........'],
  meh: ['..####..', '.#....#.', '#.#..#.#', '#......#', '#.####.#', '#......#', '.#....#.', '..####..'],
  x: ['........', '.#....#.', '..#..#..', '...##...', '...##...', '..#..#..', '.#....#.', '........'],
  gear: ['...##...', '.#.##.#.', '..####..', '###..###', '###..###', '..####..', '.#.##.#.', '...##...'],
  note: ['....###.', '....#.##', '....#...', '....#...', '..###...', '.####...', '.###....', '........'],
  dl: ['...##...', '...##...', '...##...', '.######.', '..####..', '...##...', '........', '.######.'],
};
const ICON_COLOR = { play: '#3a2a00', pause: '#3a2a00', heart: '#ff7a8a', meh: '#9fd3ff', x: '#ffb0b8', note: '#ffd36e', dl: '#8be28b' };
function svgOf(rows, color) {
  let r = '';
  rows.forEach((row, y) => [...row].forEach((c, x) => { if (c === '#') r += `<rect x="${x}" y="${y}" width="1" height="1"/>`; }));
  return `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8' shape-rendering='crispEdges' fill='${color}'>${r}</svg>`)}")`;
}
for (const [k, rows] of Object.entries(ICON)) document.documentElement.style.setProperty('--i-' + k, svgOf(rows, ICON_COLOR[k] || '#f4eefc'));
const NOTE_IMG = svgOf(ICON.note, '#ffd36e');

/* ---------------- IndexedDB เก็บเทป ---------------- */
const DB = {
  db: null,
  open() {
    if (this.db) return Promise.resolve(this.db);
    return new Promise((ok, no) => {
      const r = indexedDB.open('luk-radio', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('tapes');
      r.onsuccess = () => { this.db = r.result; ok(this.db); };
      r.onerror = () => no(r.error);
    });
  },
  async op(mode, fn) {
    const db = await this.open();
    return new Promise((ok, no) => {
      const tx = db.transaction('tapes', mode); const st = tx.objectStore('tapes');
      const req = fn(st); tx.oncomplete = () => ok(req && req.result); tx.onerror = () => no(tx.error);
    });
  },
  get(k) { return this.op('readonly', (s) => s.get(k)); },
  put(k, v) { return this.op('readwrite', (s) => s.put(v, k)); },
  del(k) { return this.op('readwrite', (s) => s.delete(k)); },
  keys() { return this.op('readonly', (s) => s.getAllKeys()); },
};

/* ---------------- โหลดรายการเพลง ---------------- */
async function loadData() {
  let d = null;
  try {
    const r = await fetch('songs.json?t=' + Date.now(), { cache: 'no-store' });
    if (r.ok) d = await r.json();
  } catch (e) {}
  if (d) LS.set('data', d); else d = LS.get('data', null);
  return d;
}

async function applyData(d, first) {
  if (!d) { $('#title').textContent = 'ยังไม่มีเพลง'; $('#meta').textContent = 'ให้ลูกบนคอมส่งเพลงมาก่อนนะ'; return; }
  const isNew = S.data && S.data.build !== d.build;
  S.data = d;
  $('#petName').textContent = d.pet && d.pet !== 'Stick' ? d.pet : 'ลูก';
  setupSprites(d.sprites || {});
  // ลบเทปชุดเก่าที่ไม่มีแล้ว
  try {
    const want = new Set(d.tapes.map((t) => t.file));
    for (const k of await DB.keys()) if (!want.has(k)) await DB.del(k);
  } catch (e) {}
  await renderGenres();
  $('#foot').textContent = `ชุดเพลง ${d.build} · ${d.tapes.length} แนว · ${d.tapes.reduce((a, t) => a + t.songs.length, 0)} เพลง`;
  if (first || (isNew && au.paused)) {
    const g = LS.get('genre', null);
    const t = d.tapes.find((x) => x.genre === g) || d.tapes[0];
    if (t) await selectTape(t.genre, false);
    if (isNew) banner('เพลงชุดใหม่จากลูกมาแล้ว!');
  } else if (isNew) {
    banner('มีเพลงชุดใหม่ — เปลี่ยนแนวหรือหยุดเพลงเพื่อฟังชุดใหม่');
  }
}

function banner(text, ms = 5000) {
  const b = $('#banner'); b.textContent = text; b.hidden = false;
  clearTimeout(banner.t); banner.t = setTimeout(() => { b.hidden = true; }, ms);
}

/* ---------------- ตัวละคร ---------------- */
let SPR = {};
function setupSprites(sp) { SPR = sp; setPose(!au.paused); }
function sheet(el, name, on) {
  const m = SPR[name]; if (!m) return;
  const man = SPR['man-idle'] || m;
  const scale = Math.max(2, Math.floor(112 / man.h));      // ลูกกับแมวน้ำใช้ขนาด pixel เท่ากัน
  el.style.width = m.w * scale + 'px'; el.style.height = m.h * scale + 'px';
  el.style.backgroundImage = `url(sprites/${name}.png)`;
  el.style.backgroundSize = `${m.w * m.n * scale}px ${m.h * scale}px`;
  el.style.setProperty('--sheet', m.w * m.n * scale + 'px');
  el.style.setProperty('--n', m.n); el.style.setProperty('--ms', m.ms + 'ms');
  el.classList.toggle('on', on && m.n > 1);
  if (!on || m.n <= 1) el.style.backgroundPosition = '0 0';
}
function setPose(playing) {
  const dance = (S.tape && S.tape.dance) || 'sway';
  const name = playing ? (SPR['man-' + dance] ? 'man-' + dance : 'man-sway') : 'man-idle';
  sheet($('#man'), name, playing);
  sheet($('#seal'), playing ? 'seal' : 'seal-sleep', playing);
}
function spawnNote() {
  if (au.paused || document.hidden) return;
  const n = document.createElement('i');
  n.style.backgroundImage = NOTE_IMG;
  n.style.left = 30 + Math.random() * 40 + '%';
  n.style.setProperty('--dx', (Math.random() * 60 - 30) + 'px');
  $('#notes').appendChild(n);
  setTimeout(() => n.remove(), 2700);
}
setInterval(spawnNote, 900);

/* ---------------- แนว / เทป ---------------- */
async function renderGenres() {
  const box = $('#genres'); box.innerHTML = '';
  let have = new Set();
  try { have = new Set(await DB.keys()); } catch (e) {}
  for (const t of S.data.tapes) {
    const b = document.createElement('button');
    b.className = 'genre' + (S.tape && S.tape.genre === t.genre ? ' cur' : '');
    b.style.setProperty('--c', GENRE_COLOR[t.genre] || '#ccc');
    b.innerHTML = `<b></b>${t.name}${have.has(t.file) ? '<span class="px-dl"></span>' : ''}`;
    b.onclick = () => { unlock(); selectTape(t.genre, true); };
    box.appendChild(b);
  }
}

async function getTapeBlob(t, show) {
  let blob = null;
  try { blob = await DB.get(t.file); } catch (e) {}
  if (blob) return blob;
  if (show) { $('#loading').hidden = false; $('#dlBar').style.width = '0'; $('#dlText').textContent = `กำลังโหลดเทป ${t.name}...`; }
  try {
    const r = await fetch(t.file);
    if (!r.ok) throw new Error(r.status);
    const total = +r.headers.get('content-length') || t.bytes || 0;
    const reader = r.body.getReader(); const parts = []; let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      if (show && total) { $('#dlBar').style.width = Math.min(100, (got / total) * 100) + '%'; $('#dlText').textContent = `กำลังโหลดเทป ${t.name} ${Math.round((got / total) * 100)}%`; }
    }
    blob = new Blob(parts, { type: 'audio/mpeg' });
    try { await DB.put(t.file, blob); } catch (e) {}
    return blob;
  } finally { if (show) $('#loading').hidden = true; }
}

async function selectTape(genre, autoplay) {
  const t = S.data.tapes.find((x) => x.genre === genre); if (!t) return;
  if (S.tape && S.tape.file === t.file && au.src) { if (autoplay && au.paused) play(); return; }
  leaveSong();
  S.tape = t; S.idx = -1; LS.set('genre', genre);
  $('#stage').dataset.genre = genre;
  $('#tapeName').textContent = `เทป ${t.name} · ${t.songs.length} เพลง`;
  renderTracks(); renderGenres();
  let blob;
  try { blob = await getTapeBlob(t, true); } catch (e) { banner('โหลดเทปไม่ได้ (ไม่มีเน็ต?)'); return; }
  if (S.tape !== t) return;
  if (S.blobUrl) URL.revokeObjectURL(S.blobUrl);
  S.blobUrl = URL.createObjectURL(blob);
  au.src = S.blobUrl; au.loop = true;
  const pos = (LS.get('pos', {})[t.file]) || 0;
  const startAt = () => { if (pos > 0 && pos < t.duration - 2) au.currentTime = pos; onTime(true); };
  if (au.readyState >= 1) startAt(); else au.addEventListener('loadedmetadata', startAt, { once: true });
  renderGenres();
  if (autoplay) play();
  else onTime(true);
}

function renderTracks() {
  const ol = $('#tracks'); ol.innerHTML = '';
  if (!S.tape) return;
  S.tape.songs.forEach((s, i) => {
    const li = document.createElement('li');
    li.className = i === S.idx ? 'cur' : '';
    const r = S.rated[s.id];
    li.innerHTML = `<span class="tt"></span>${r ? `<span class="r px-${r === 'like' ? 'heart' : r}"></span>` : ''}<span class="d">${fmt(s.length)}</span>`;
    li.querySelector('.tt').textContent = nameOf(s.title);
    li.onclick = () => { unlock(); jumpTo(i, 'skip'); if (au.paused) play(); };
    ol.appendChild(li);
  });
}

/* ---------------- เล่น ---------------- */
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAIlYAAESsAAACABAAZGF0YQAAAAA=';
function unlock() {   // iOS: ต้องกดเล่นในจังหวะที่ผู้ใช้แตะ ครั้งแรกครั้งเดียว
  if (S.unlocked) return; S.unlocked = true;
  if (!au.src) { au.src = SILENT; au.play().then(() => au.pause()).catch(() => {}); }
}
function play() { au.play().catch(() => banner('แตะปุ่มเล่นอีกทีนะ')); }
function toggle() { unlock(); if (!S.tape) return; if (au.paused) play(); else au.pause(); }

function songAt(t) {
  const ss = S.tape.songs; let i = 0;
  while (i + 1 < ss.length && ss[i + 1].start <= t + 0.05) i++;
  return i;
}
function cur() { return S.tape && S.idx >= 0 ? S.tape.songs[S.idx] : null; }
function posIn() { const s = cur(); return s ? Math.max(0, au.currentTime - s.start) : 0; }

function jumpTo(i, why) {
  if (!S.tape) return;
  const n = S.tape.songs.length; i = ((i % n) + n) % n;
  const s = cur();
  if (s && why === 'skip') {
    const frac = Math.min(1, posIn() / s.length);
    if (frac < 0.6 && !S.rated[s.id]) logEvent(s, 'skipped', frac);
  }
  S.jumping = true;
  au.currentTime = S.tape.songs[i].start + 0.01;
  setSong(i);
}
function next() { if (S.tape) jumpTo(S.idx + 1, 'skip'); }
function prev() { if (!S.tape) return; if (posIn() > 4) jumpTo(S.idx, 'restart'); else jumpTo(S.idx - 1, 'back'); }

function leaveSong() {   // จบเพลงเองตามธรรมชาติ = finished
  const s = cur();
  if (s && !S.jumping && S.listened >= s.length * 0.5) logEvent(s, 'finished', 1);
}
function setSong(i) {
  S.idx = i; S.listened = 0; S.lastT = au.currentTime;
  const s = cur(); if (!s) return;
  $('#title').textContent = nameOf(s.title);
  $('#meta').textContent = [S.tape.name, s.key && `คีย์ ${s.key}`, s.bpm && `${s.bpm} bpm`].filter(Boolean).join(' · ');
  $('#tLen').textContent = fmt(s.length);
  document.querySelectorAll('.rbtn').forEach((b) => b.classList.toggle('sel', S.rated[s.id] === b.dataset.how));
  [...$('#tracks').children].forEach((li, k) => li.classList.toggle('cur', k === i));
  updateSession();
}

function onTime(force) {
  if (!S.tape || !au.src || au.src === SILENT) return;
  const t = au.currentTime;
  const i = songAt(t);
  if (i !== S.idx) {
    if (S.idx >= 0 && !S.jumping) leaveSong();
    S.jumping = false;
    setSong(i);
  } else if (S.jumping && Math.abs(t - cur().start) < 3) {
    S.jumping = false;
  }
  if (!au.paused && S.lastT != null) { const dt = t - S.lastT; if (dt > 0 && dt < 2) S.listened += dt; }
  S.lastT = t;
  const s = cur(); if (!s) return;
  const p = Math.min(s.length, posIn());
  $('#bar').style.width = (p / s.length) * 100 + '%';
  $('#tNow').textContent = fmt(p);
  if (force || ++S.saveTick % 8 === 0) {
    const pos = LS.get('pos', {}); pos[S.tape.file] = t; LS.set('pos', pos);
    setPosition();
  }
}
au.addEventListener('timeupdate', () => onTime(false));
au.addEventListener('play', () => { $('#playIcon').className = 'px-pause'; setPose(true); updateSession(); });
au.addEventListener('pause', () => { $('#playIcon').className = 'px-play'; setPose(false); updateSession(); flushSoon(500); });
au.addEventListener('seeked', () => { S.lastT = au.currentTime; setPosition(); });

$('#progress').addEventListener('click', (e) => {
  const s = cur(); if (!s) return;
  const r = e.currentTarget.getBoundingClientRect();
  S.jumping = true; au.currentTime = s.start + ((e.clientX - r.left) / r.width) * s.length * 0.999;
  S.jumping = false;
});
$('#btnPlay').onclick = toggle;
$('#btnNext').onclick = () => { unlock(); next(); };
$('#btnPrev').onclick = () => { unlock(); prev(); };

/* ---------------- หน้าล็อกจอ (Media Session) ---------------- */
const MS = 'mediaSession' in navigator ? navigator.mediaSession : null;
function updateSession() {
  if (!MS) return;
  const s = cur();
  if (s && typeof MediaMetadata !== 'undefined') {
    MS.metadata = new MediaMetadata({
      title: nameOf(s.title), artist: $('#petName').textContent + ' (StickPal)', album: 'เทป ' + S.tape.name,
      artwork: [{ src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' }, { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' }],
    });
  }
  MS.playbackState = au.paused ? 'paused' : 'playing';
  setPosition();
}
function setPosition() {
  const s = cur(); if (!MS || !s || !MS.setPositionState) return;
  try { MS.setPositionState({ duration: s.length, position: Math.min(s.length, posIn()), playbackRate: 1 }); } catch (e) {}
}
if (MS) {
  const h = (a, f) => { try { MS.setActionHandler(a, f); } catch (e) {} };
  h('play', () => play());
  h('pause', () => au.pause());
  h('nexttrack', () => next());
  h('previoustrack', () => prev());
  h('seekto', (d) => { const s = cur(); if (s && d.seekTime != null) { au.currentTime = s.start + Math.min(s.length - 0.1, d.seekTime); setPosition(); } });
  h('seekbackward', null); h('seekforward', null);   // ให้หน้าล็อกแสดงปุ่ม ข้าม/ย้อน แทน ±10 วิ
}

/* ---------------- คะแนน -> คิว -> GitHub inbox ---------------- */
document.querySelectorAll('.rbtn').forEach((b) => {
  b.onclick = () => {
    const s = cur(); if (!s) return;
    const how = b.dataset.how;
    if (S.rated[s.id] === how) return;
    S.rated[s.id] = how; LS.set('rated', S.rated);
    logEvent(s, how, Math.min(1, posIn() / s.length));
    document.querySelectorAll('.rbtn').forEach((x) => x.classList.toggle('sel', x === b));
    renderTracks();
    if (how === 'dislike') setTimeout(() => { if (cur() === s) jumpTo(S.idx + 1, 'rated'); }, 450);
    else if (how === 'like') { for (let k = 0; k < 4; k++) setTimeout(spawnNote, k * 120); }
  };
});

function uid() { return (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)); }
function logEvent(song, how, frac) {
  const q = LS.get('queue', []);
  q.push({ id: uid(), song: song.id, title: song.title, how, frac: Math.round(frac * 1000) / 1000, t: Date.now() });
  LS.set('queue', q.slice(-2000));
  flushSoon();
}

function repoGuess() {
  const m = location.hostname.match(/^([\w-]+)\.github\.io$/i);
  if (!m) return '';
  const seg = location.pathname.split('/').filter(Boolean)[0];
  return seg ? `${m[1]}/${seg}` : `${m[1]}/${m[1]}.github.io`;
}
function cfg() { return { repo: LS.get('repo', '') || repoGuess(), token: LS.get('token', '') }; }
function dot(cls) { $('#syncDot').className = 'dot ' + cls; }

async function gh(method, path, body) {
  const c = cfg();
  const r = await fetch(`https://api.github.com/repos/${c.repo}${path}`, {
    method, keepalive: !!body && JSON.stringify(body).length < 60000,
    headers: { Authorization: `Bearer ${c.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 120)}`);
  return r.json();
}
function b64(str) { return btoa(String.fromCharCode(...new TextEncoder().encode(str))); }

let flushing = false;
function flushSoon(ms = 4000) { clearTimeout(flushSoon.t); flushSoon.t = setTimeout(flush, ms); }
async function flush() {
  const c = cfg(); const q = LS.get('queue', []);
  if (!q.length) { dot(c.token ? 'ok' : ''); return; }
  if (!c.token || !c.repo) { dot(''); return; }
  if (flushing || !navigator.onLine) { dot('wait'); return; }
  flushing = true; dot('wait');
  const batch = q.slice(0, 500);
  try {
    const name = `inbox/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`;
    await gh('PUT', `/contents/${name}`, { message: `rate ${batch.length}`, branch: 'inbox', content: b64(JSON.stringify(batch)) });
    const sent = new Set(batch.map((e) => e.id));
    LS.set('queue', LS.get('queue', []).filter((e) => !sent.has(e.id)));
    LS.set('lastSync', Date.now());
    dot('ok');
  } catch (e) {
    dot('err'); LS.set('lastErr', String(e.message || e));
  } finally {
    flushing = false;
    if (LS.get('queue', []).length && $('#syncDot').classList.contains('ok')) flushSoon(1500);
    queueInfo();
  }
}
setInterval(flush, 120000);
window.addEventListener('online', () => flushSoon(1000));
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { flush(); return; }
  flushSoon(1500);
  const d = await loadData(); if (d && S.data && d.build !== S.data.build) applyData(d, false);
});

/* ---------------- ตั้งค่า ---------------- */
function queueInfo() {
  const q = LS.get('queue', []).length; const last = LS.get('lastSync', 0); const err = LS.get('lastErr', '');
  $('#queueInfo').textContent = `คะแนนรอส่ง ${q} อัน` + (last ? ` · ส่งล่าสุด ${new Date(last).toLocaleString('th-TH')}` : '') +
    ($('#syncDot').classList.contains('err') && err ? ` · ผิดพลาด: ${err}` : '');
}
$('#btnSettings').onclick = () => {
  const c = cfg(); $('#inRepo').value = c.repo; $('#inToken').value = c.token; $('#testMsg').textContent = '';
  queueInfo(); $('#dlg').showModal();
};
$('#btnClose').onclick = () => $('#dlg').close();
$('#btnSave').onclick = async () => {
  LS.set('repo', $('#inRepo').value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\/$/, ''));
  LS.set('token', $('#inToken').value.trim());
  $('#testMsg').textContent = 'กำลังทดสอบ...';
  try {
    const info = await gh('GET', '');
    const ok = info.permissions ? info.permissions.push : true;
    $('#testMsg').textContent = ok ? 'ต่อได้แล้ว ✓' : 'ต่อได้ แต่ token เขียนไม่ได้ (ต้องให้สิทธิ์ Contents: Read and write)';
    flushSoon(300);
  } catch (e) { $('#testMsg').textContent = 'ต่อไม่ได้: ' + e.message; }
};
$('#btnSyncNow').onclick = () => flush();
$('#btnAll').onclick = async () => {
  if (!S.data) return;
  for (const t of S.data.tapes) {
    $('#testMsg').textContent = `โหลด ${t.name}...`;
    try { await getTapeBlob(t, false); } catch (e) { $('#testMsg').textContent = 'โหลดไม่ครบ (เน็ตหลุด?)'; return; }
  }
  $('#testMsg').textContent = 'โหลดครบทุกแนวแล้ว ✓';
  renderGenres();
};
$('#btnClear').onclick = async () => {
  for (const k of await DB.keys()) if (!S.tape || k !== S.tape.file) await DB.del(k);
  $('#testMsg').textContent = 'ลบแล้ว (เหลือเทปที่เปิดอยู่)'; renderGenres();
};

/* ---------------- อื่น ๆ ---------------- */
function fmt(s) { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; }
function nameOf(title) { return (title || '').replace(/\s*\([^)]*\)\s*$/, ''); }

(async function main() {
  S.rated = LS.get('rated', {});
  if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  dot(cfg().token ? 'ok' : '');
  await applyData(await loadData(), true);
  flushSoon(2000);
})();
