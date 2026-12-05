'use strict';
/* =========================================================================
   ELGAML ELITE — Rooms · standalone app
   ========================================================================= */
const CFG = window.ROOMS_CONFIG || {};
const { createClient } = window.supabase || {};
const sb = (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && createClient)
  ? createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth: { persistSession: true, autoRefreshToken: true } })
  : null;

const app = document.getElementById('app');
const sheetEl = document.getElementById('sheet');
const scrimEl = document.getElementById('scrim');
const toastEl = document.getElementById('toast');

const S = {
  user: null, profile: null,
  rooms: [], poll: null,
  room: null, isHost: false, hostId: null,
  ch: null, presence: [], peers: {}, pcs: {}, pendingIce: {},
  stream: null, micOn: true,
  strokes: [], layer: 'board', tool: 'pen', color: '#8ef0ff', size: 4,
  chat: [], drawing: false, cur: null,
  file: null, filePage: 0,
  timer: null, joinedAt: 0, mutedByHost: false
};

/* ------------------------------- helpers ------------------------------- */
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const initials = (n) => (n || '؟').trim().charAt(0);
function toast(msg, bad) {
  toastEl.textContent = msg;
  toastEl.className = 'on' + (bad ? ' bad' : '');
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => { toastEl.className = bad ? 'bad' : ''; }, 2600);
}
function fmtDur(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${p(h)}:${p(m)}:${p(ss)}` : `${p(m)}:${p(ss)}`;
}
const ago = (iso) => {
  const d = (Date.now() - new Date(iso).getTime()) / 1000;
  if (d < 60) return 'الآن';
  if (d < 3600) return `من ${Math.floor(d / 60)} د`;
  return `من ${Math.floor(d / 3600)} س`;
};
function openSheet(html) { sheetEl.innerHTML = html; sheetEl.classList.add('on'); scrimEl.classList.add('on'); }
function closeSheet() { sheetEl.classList.remove('on'); scrimEl.classList.remove('on'); sheetEl.innerHTML = ''; }
scrimEl.addEventListener('click', closeSheet);
document.addEventListener('click', (e) => {
  const x = e.target.closest('[data-close]');
  if (x) { e.preventDefault(); closeSheet(); }
});
const go = (hash) => { location.hash = hash; };
const codeOf = (s) => String(s || '').replace(/\D/g, '').slice(0, 6);

/* ------------------------------- icons -------------------------------- */
const ico = (id, n = 18) => `<svg width="${n}" height="${n}" aria-hidden="true"><use href="#i-${id}"/></svg>`;

/* -------------------------------- auth -------------------------------- */
function authEmail(handle) { return handle.toLowerCase().replace(/[^a-z0-9_.]/g, '') + '@rooms.elgaml.app'; }

function renderAuth(mode) {
  mode = mode || 'login';
  const signup = mode === 'signup';
  app.innerHTML = `
  <div id="auth">
    <div class="brandrow">
      <div class="em">${ico('col', 19)}</div>
      <div class="word">ELGAML ELITE<small>غرف المذاكرة · إعداد الجمل</small></div>
    </div>
    <h1 class="chrometext">الرومات</h1>
    <div class="sub">صوت · سبورة · ملف — من غير تحميل</div>
    <div class="tabs">
      <button data-mode="login" class="${signup ? '' : 'on'}">دخول</button>
      <button data-mode="signup" class="${signup ? 'on' : ''}">حساب جديد</button>
    </div>
    <div class="panel"><div class="in">
      ${signup ? `<div class="field"><label>اسمك</label><input id="f-name" placeholder="إسماعيل الجمل" autocomplete="name"></div>` : ''}
      <div class="field"><label>اسم المستخدم</label><input id="f-handle" placeholder="esmail" inputmode="latin" autocomplete="username" dir="ltr"></div>
      <div class="field"><label>كلمة السر</label><input id="f-pass" type="password" placeholder="••••••••" autocomplete="${signup ? 'new-password' : 'current-password'}"></div>
      <div class="err" id="f-err"></div>
      <button class="btn" id="f-go">${signup ? 'اعمل الحساب' : 'دخول'}</button>
    </div></div>
    <div class="legal">حسابك هنا خاص بالموقع ده لوحده.<br>الاسم وكلمة السر بس — من غير إيميل ولا رقم.</div>
  </div>`;

  app.querySelectorAll('.tabs button').forEach(b => b.addEventListener('click', () => renderAuth(b.dataset.mode)));
  const go_ = async () => {
    const handle = (app.querySelector('#f-handle').value || '').trim();
    const pass = app.querySelector('#f-pass').value || '';
    const name = signup ? (app.querySelector('#f-name').value || '').trim() : '';
    const err = app.querySelector('#f-err');
    const btn = app.querySelector('#f-go');
    err.textContent = '';
    if (!/^[a-zA-Z0-9_.]{3,20}$/.test(handle)) return (err.textContent = 'اسم المستخدم ٣ حروف على الأقل، حروف إنجليزي وأرقام بس');
    if (pass.length < 6) return (err.textContent = 'كلمة السر ٦ حروف على الأقل');
    if (signup && name.length < 2) return (err.textContent = 'اكتب اسمك');
    if (!sb) return (err.textContent = 'الموقع مش موصول بالسيرفر — راجع الإعدادات');
    btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
    try {
      if (signup) {
        const { data, error } = await sb.auth.signUp({ email: authEmail(handle), password: pass });
        if (error) throw error;
        if (!data.session) throw new Error('التسجيل محتاج تأكيد إيميل من إعدادات المشروع');
        const uid = data.session.user.id;
        const { error: pErr } = await sb.from('profiles').insert({ id: uid, name, handle: handle.toLowerCase() });
        if (pErr && pErr.code !== '23505') throw pErr;
        S.user = data.session.user;
        S.profile = { id: uid, name, handle: handle.toLowerCase() };
        toast('أهلاً ' + name);
        go('#/rooms');
      } else {
        const { data, error } = await sb.auth.signInWithPassword({ email: authEmail(handle), password: pass });
        if (error) throw error;
        S.user = data.user;
        await loadProfile();
        go('#/rooms');
      }
    } catch (e) {
      const m = String(e.message || e);
      err.textContent = /Invalid login/i.test(m) ? 'اسم المستخدم أو كلمة السر غلط'
        : /already registered|already exists/i.test(m) ? 'اسم المستخدم ده موجود'
        : m;
    } finally { btn.disabled = false; btn.textContent = signup ? 'اعمل الحساب' : 'دخول'; }
  };
  app.querySelector('#f-go').addEventListener('click', go_);
  app.querySelectorAll('input').forEach(i => i.addEventListener('keydown', e => { if (e.key === 'Enter') go_(); }));
  setTimeout(() => app.querySelector('#f-handle')?.focus(), 60);
}

async function loadProfile() {
  if (!S.user) return;
  const { data } = await sb.from('profiles').select('id,name,handle').eq('id', S.user.id).maybeSingle();
  S.profile = data || { id: S.user.id, name: S.user.email.split('@')[0], handle: S.user.email.split('@')[0] };
}

/* -------------------------------- rooms -------------------------------- */
function renderRooms() {
  const name = S.profile?.name || 'طالب';
  app.innerHTML = `
  <div class="topbar">
    <div class="em">${ico('col', 19)}</div>
    <div class="word">ELGAML ELITE<small>غرف المذاكرة</small></div>
    <div class="chip" id="livechip"><i></i>LIVE <span id="livecount">0</span></div>
  </div>
  <div class="hero chrometext">الرومات</div>
  <div class="hero-sub">صوت · سبورة · ملف — من غير تحميل</div>

  <div class="panel"><div class="in">
    <div style="display:flex;align-items:center;justify-content:space-between;font-size:10px;font-weight:600;color:var(--ink2)">
      <span>كود الروم</span><span class="mono" style="font-size:9px">6 DIGITS</span>
    </div>
    <div class="codebox">
      <input id="code" inputmode="numeric" placeholder="——————" maxlength="6" dir="ltr">
      <button id="join">دخول</button>
    </div>
  </div></div>

  <div class="sechead"><h3>شغال الآن</h3><div class="ln"></div><span class="mono" style="font-size:9px;font-weight:700;color:var(--ink3)" id="roomcount">00</span></div>
  <div class="rooms" id="rooms"><div class="empty">بجيب الرومات…</div></div>

  <div class="bottom-cta"><button class="btn" id="newroom">${ico('plus', 15)} افتح روم جديد</button></div>

  <div class="topbar" style="padding:18px 2px 4px">
    <div class="avatar"><div class="in">${esc(initials(name))}</div></div>
    <div style="flex:1;min-width:0">
      <div style="font-size:12px;font-weight:700">${esc(name)}</div>
      <div class="mono" style="font-size:9px;color:var(--ink3)" dir="ltr">@${esc(S.profile?.handle || '')}</div>
    </div>
    <button class="icon-btn" id="logout" title="خروج">${ico('leave', 16)}</button>
  </div>
  <div style="text-align:center;font-family:'InterTight';font-size:8.5px;letter-spacing:.24em;color:var(--ink3);padding:10px 0 2px">ELGAML ELITE — إعداد الجمل</div>`;

  app.querySelector('#join').addEventListener('click', () => joinByCode(app.querySelector('#code').value));
  app.querySelector('#code').addEventListener('keydown', e => { if (e.key === 'Enter') joinByCode(app.querySelector('#code').value); });
  app.querySelector('#newroom').addEventListener('click', newRoomSheet);
  app.querySelector('#logout').addEventListener('click', doLogout);

  refreshRooms();
  clearInterval(S.poll);
  S.poll = setInterval(refreshRooms, 6000);
}

async function refreshRooms() {
  if (!sb) return;
  const { data, error } = await sb.rpc('live_rooms');
  if (error) { console.warn(error); return; }
  S.rooms = data || [];
  const wrap = document.getElementById('rooms');
  const cnt = document.getElementById('roomcount');
  const live = document.getElementById('livecount');
  if (!wrap) return;
  if (cnt) cnt.textContent = String(S.rooms.length).padStart(2, '0');
  if (live) live.textContent = String(S.rooms.length);
  if (!S.rooms.length) {
    wrap.innerHTML = '<div class="empty">مفيش رومات شغالة دلوقتي — افتح واحد وابعت الكود لصحابك</div>';
    return;
  }
  wrap.innerHTML = S.rooms.map(r => {
    const liveNow = (Date.now() - new Date(r.last_seen || r.created_at).getTime()) < 45000;
    return `<div class="card" data-open="${esc(r.id)}" style="cursor:pointer">
      <div class="cav" style="width:38px;height:38px;padding:2px"><div class="in" style="font-size:13px">${esc(initials(r.name))}</div></div>
      <div style="flex:1;min-width:0">
        <div class="rname">${esc(r.name)} ${r.has_file ? '<span class="dot"></span>' : ''}</div>
        <div class="rmeta">
          ${liveNow ? '<span class="live"><i></i>مباشر</span><span class="dot"></span>' : '<span style="color:var(--ink3)">' + ago(r.created_at) + '</span><span class="dot"></span>'}
          <span>${esc(r.subject || 'عام')}</span><span class="dot"></span><span>${esc(r.host_name || '')}</span>
        </div>
      </div>
      <div class="rgo">${ico('chev', 14)}</div>
    </div>`;
  }).join('');
  wrap.querySelectorAll('[data-open]').forEach(el => el.addEventListener('click', () => {
    const inp = document.getElementById('code');
    if (inp) { inp.focus(); inp.scrollIntoView({ block: 'center' }); }
    toast('الرومات بالدعوة — اكتب الكود اللي معاك');
  }));
}

function newRoomSheet() {
  openSheet(`
    <h3>${ico('plus', 16)} روم جديد <button class="x" data-close>${ico('x', 14)}</button></h3>
    <div class="field"><label>اسم الروم</label><input id="nr-name" placeholder="روم المراجعة ١"></div>
    <div class="field"><label>المادة (اختياري)</label><input id="nr-sub" placeholder="القانون الدولي"></div>
    <div class="err" id="nr-err"></div>
    <button class="btn" id="nr-go">افتح الروم</button>`);
  sheetEl.querySelector('#nr-go').addEventListener('click', async () => {
    const name = (sheetEl.querySelector('#nr-name').value || '').trim();
    const sub = (sheetEl.querySelector('#nr-sub').value || '').trim();
    if (name.length < 2) return (sheetEl.querySelector('#nr-err').textContent = 'اكتب اسم للروم');
    const btn = sheetEl.querySelector('#nr-go'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>';
    try {
      const { data, error } = await sb.rpc('create_room', { p_name: name, p_subject: sub || null });
      if (error) throw error;
      if (!data || !data.id) throw new Error('مش قادر أفتح الروم');
      closeSheet();
      go('#/room/' + data.id);
    } catch (e) {
      sheetEl.querySelector('#nr-err').textContent = e.message || String(e);
      btn.disabled = false; btn.textContent = 'افتح الروم';
    }
  });
  setTimeout(() => sheetEl.querySelector('#nr-name')?.focus(), 200);
}

async function freshCode() {
  for (let i = 0; i < 8; i++) {
    const c = String(Math.floor(100000 + Math.random() * 900000));
    const { data } = await sb.from('rooms').select('id').eq('code', c).limit(1);
    if (!data || !data.length) return c;
  }
  return String(Date.now()).slice(-6);
}

async function joinByCode(raw) {
  const code = codeOf(raw);
  if (code.length !== 6) return toast('الكود ٦ أرقام', true);
  const { data, error } = await sb.rpc('join_room', { p_code: code });
  if (error) {
    const m = String(error.message || '');
    if (m.includes('no room')) return toast('مفيش روم بالكود ده', true);
    if (m.includes('closed')) return toast('الروم ده اتقفل', true);
    return toast('حصلت مشكلة، جرب تاني', true);
  }
  if (!data || !data.id) return toast('مفيش روم بالكود ده', true);
  go('#/room/' + data.id);
}

/* -------------------------------- room -------------------------------- */
async function renderRoom(id) {
  const { data, error } = await sb.from('rooms').select('*').eq('id', id).maybeSingle();
  if (error || !data) { toast('الروم مش موجود', true); return go('#/rooms'); }
  if (!data.open) { toast('الروم ده اتقفل', true); return go('#/rooms'); }
  S.room = data; S.hostId = data.host_id; S.isHost = data.host_id === S.user.id;
  S.file = data.file || null; S.filePage = S.file?.page || 0;
  S.strokes = []; S.chat = []; S.peers = {}; S.pcs = {}; S.pageUrls = {}; S.micOn = true; S.mutedByHost = false;
  S.joinedAt = Date.now(); S.layer = S.file ? 'file' : 'board';

  app.innerHTML = `
  <div class="rh">
    <button class="icon-btn" id="back">${ico('leave', 16)}</button>
    <div class="t">
      <h4>${esc(data.name)} ${S.isHost ? '<span class="host">HOST</span>' : ''}</h4>
      <p>${esc(data.subject || 'عام')} · ${esc(data.host_name || '')}</p>
    </div>
    <div class="timer"><i></i><span id="clock">00:00</span></div>
  </div>

  <div class="cavs" id="cavs"></div>

  <div class="stage"><div class="in" id="stage">
    <img class="pageimg hide" id="pageimg" alt="">
    <canvas id="cv"></canvas>
    <div class="tag" id="tag">سبورة</div>
    <div class="tag left" id="pagetag" style="display:none"></div>
  </div></div>

  <div class="tools" id="tools">
    <button class="tool on" data-tool="pen">${ico('pen', 17)}</button>
    <button class="tool" data-tool="high">${ico('high', 17)}</button>
    <button class="tool" data-tool="eraser">${ico('eraser', 17)}</button>
    <div class="tdiv"></div>
    <button class="sw on" data-color="#8ef0ff" style="background:#8ef0ff"></button>
    <button class="sw" data-color="#ffd9a0" style="background:#ffd9a0"></button>
    <button class="sw" data-color="#ff9db5" style="background:#ff9db5"></button>
    <button class="sw" data-color="#eef4fb" style="background:#eef4fb"></button>
    <div class="tdiv"></div>
    <button class="tool" data-size="2" title="رفيع">•</button>
    <button class="tool" data-size="4" title="وسط" style="font-size:15px">•</button>
    <button class="tool" data-size="8" title="تخين" style="font-size:20px">•</button>
    <div class="tdiv"></div>
    <button class="tool" id="undo">${ico('undo', 16)}</button>
    <button class="tool" id="toboard" title="سبورة">${ico('board', 16)}</button>
  </div>

  <div class="chatpeek" id="chat"></div>
  <div class="chatbar">
    <input id="msg" placeholder="اكتب رسالة…" maxlength="200">
    <button id="send">${ico('send', 17)}</button>
  </div>

  <div class="controls">
    <div class="cgroup">
      <button class="cbtn" id="openfile" title="افتح ملف">${ico('file', 18)}</button>
      <button class="cbtn" id="share" title="ابعت اللينك">${ico('copy', 18)}</button>
    </div>
    <div class="micwrap">
      <button class="mic" id="mic"><div class="in">${ico('mic', 24)}</div></button>
      <div class="miclab" id="miclab">MIC ON</div>
    </div>
    <div class="cgroup">
      <button class="cbtn" id="people" title="المشاركين">${ico('users', 18)}</button>
      <button class="cbtn leave" id="leave">${ico('leave', 18)}</button>
    </div>
  </div>
  <input type="file" id="fileinput" accept="image/*,application/pdf" class="hide">`;

  wireRoom();
  await joinChannel();
  await loadStrokes();
  await joinVoice();
  startClock();
}

function startClock() {
  clearInterval(S.timer);
  const tick = () => {
    const el = document.getElementById('clock');
    if (!el) return clearInterval(S.timer);
    el.textContent = fmtDur(Date.now() - new Date(S.room.created_at).getTime());
  };
  tick(); S.timer = setInterval(tick, 1000);
}

/* ---------- realtime channel: presence, chat, signaling, strokes ------- */
async function joinChannel() {
  const roomId = S.room.id;
  const ch = sb.channel('room:' + roomId, {
    config: { private: true, presence: { key: S.user.id }, broadcast: { self: false } }
  });
  S.ch = ch;

  ch.on('presence', { event: 'sync' }, () => {
    const st = ch.presenceState();
    S.presence = Object.keys(st).map(k => ({ id: k, ...(st[k][0] || {}) }));
    renderParticipants();
    syncPeers();
  });

  ch.on('broadcast', { event: 'chat' }, ({ payload }) => {
    S.chat.push(payload);
    renderChat();
  });

  ch.on('broadcast', { event: 'stroke' }, ({ payload }) => {
    S.strokes.push(payload);
    if (payload.layer === S.layer && (payload.page || 0) === S.filePage) drawAll();
  });

  ch.on('broadcast', { event: 'clear' }, () => { S.strokes = []; drawAll(); });
  ch.on('broadcast', { event: 'reload' }, () => { loadStrokes(); });

  ch.on('broadcast', { event: 'sig' }, async ({ payload }) => {
    if (!payload || payload.to !== S.user.id) return;
    await onSignal(payload);
  });

  ch.on('broadcast', { event: 'muteall' }, () => {
    if (S.isHost) return;
    setMic(false, true);
    toast('المضيف كتم المايكات');
  });

  ch.on('broadcast', { event: 'kick' }, ({ payload }) => {
    if (payload?.to === S.user.id) { toast('اتشالت من الروم', true); leaveRoom(true); }
  });

  ch.on('broadcast', { event: 'file' }, ({ payload }) => {
    S.file = payload; S.filePage = payload.page || 0; S.layer = 'file';
    applyFile();
  });

  ch.on('broadcast', { event: 'page' }, ({ payload }) => {
    S.filePage = payload.page || 0;
    if (S.file) { S.file.page = S.filePage; applyFile(); }
  });

  ch.on('broadcast', { event: 'host' }, ({ payload }) => {
    S.hostId = payload.host_id; S.isHost = payload.host_id === S.user.id;
    S.room.host_id = payload.host_id; S.room.host_name = payload.host_name;
    renderParticipants();
    toast(S.isHost ? 'بقيت أنت المضيف' : `المضيف بقى ${payload.host_name}`);
  });

  await new Promise(res => ch.subscribe(async (status) => {
    if (status === 'SUBSCRIBED') {
      await ch.track({ name: S.profile?.name || 'طالب', mic: S.micOn, host: S.isHost, at: Date.now() });
      res();
    }
  }));
  renderChat();
}

function renderParticipants() {
  const box = document.getElementById('cavs');
  if (!box) return;
  const list = S.presence.slice().sort((a, b) => (b.host ? 1 : 0) - (a.host ? 1 : 0));
  const shown = list.slice(0, 6);
  box.innerHTML = shown.map(p => `
    <div class="cav ${p.mic ? '' : ''}" data-uid="${esc(p.id)}" title="${esc(p.name)}">
      <div class="in" style="background:linear-gradient(150deg,${p.host ? '#ffe9a8,#c9a04a' : '#c9b8ff,#6a4fd8'})">${esc(initials(p.name))}</div>
      ${p.mic ? '' : `<div class="mu">${ico('micoff', 7)}</div>`}
    </div>`).join('') + (list.length > 6 ? `<div class="cav more" id="more">+${list.length - 6}</div>` : '')
    + `<div class="cavnote">${list.length} في الروم</div>`;
  box.querySelectorAll('[data-uid]').forEach(el => el.addEventListener('click', () => peopleSheet()));
  document.getElementById('more')?.addEventListener('click', peopleSheet);
}

function peopleSheet() {
  const rows = S.presence.map(p => `
    <div class="prow">
      <div class="avatar" style="width:30px;height:30px"><div class="in">${esc(initials(p.name))}</div></div>
      <div class="n">${esc(p.name)} ${p.host ? '<span class="host">HOST</span>' : ''} ${p.mic ? '' : '<span class="small muted">— مايك مقفول</span>'}</div>
      ${S.isHost && p.id !== S.user.id ? `
        <button class="a" data-mute="${esc(p.id)}" title="اكتم">${ico('micoff', 14)}</button>
        <button class="a" data-kick="${esc(p.id)}" title="شيله">${ico('x', 14)}</button>` : ''}
    </div>`).join('');
  openSheet(`<h3>${ico('users', 16)} المشاركين <button class="x" data-close>${ico('x', 14)}</button></h3>
    ${rows || '<div class="empty">لسه محدش غيرك</div>'}
    ${S.isHost ? `<button class="btn ghost" id="muteall" style="margin-top:12px">${ico('micoff', 15)} اكتم كل المايكات</button>` : ''}
    <button class="btn ghost" id="copycode" style="margin-top:8px">${ico('copy', 15)} كود الروم: ${esc(S.room.code)}</button>`);
  sheetEl.querySelector('#muteall')?.addEventListener('click', () => { S.ch.send({ type: 'broadcast', event: 'muteall', payload: {} }); toast('كتمت المايكات'); });
  sheetEl.querySelector('#copycode')?.addEventListener('click', () => shareLink());
  sheetEl.querySelectorAll('[data-mute]').forEach(b => b.addEventListener('click', () => {
    S.ch.send({ type: 'broadcast', event: 'muteall', payload: { to: b.dataset.mute } });
    toast('بعته يكتم');
  }));
  sheetEl.querySelectorAll('[data-kick]').forEach(b => b.addEventListener('click', () => {
    S.ch.send({ type: 'broadcast', event: 'kick', payload: { to: b.dataset.kick } });
    closeSheet(); toast('شلته من الروم');
  }));
}

/* ------------------------------ voice (WebRTC mesh) -------------------- */
async function joinVoice() {
  try {
    S.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    S.micOn = true;
  } catch (e) {
    S.stream = null; S.micOn = false;
    toast('مش قادر أوصل للمايك — اسمع بس', true);
  }
  paintMic();
  track();
}

function track() { S.ch?.track({ name: S.profile?.name || 'طالب', mic: S.micOn, host: S.isHost, at: Date.now() }); }

function paintMic() {
  const b = document.getElementById('mic'), l = document.getElementById('miclab');
  if (!b) return;
  b.classList.toggle('off', !S.micOn);
  b.querySelector('.in').innerHTML = ico(S.micOn ? 'mic' : 'micoff', 24);
  l.textContent = S.micOn ? 'MIC ON' : 'MIC OFF';
}

function setMic(on, byHost) {
  S.micOn = !!on;
  if (S.stream) S.stream.getAudioTracks().forEach(t => { t.enabled = S.micOn; });
  if (!S.micOn) S.mutedByHost = !!byHost;
  paintMic(); track();
}

function syncPeers() {
  const others = S.presence.map(p => p.id).filter(id => id && id !== S.user.id);
  others.forEach(id => {
    if (!S.pcs[id] && S.stream && S.user.id < id) createPeer(id, true);
  });
}

function createPeer(remoteId, initiator) {
  if (S.pcs[remoteId]) return S.pcs[remoteId];
  const pc = new RTCPeerConnection({
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' }
    ]
  });
  S.pcs[remoteId] = pc;
  if (S.stream) S.stream.getTracks().forEach(t => pc.addTrack(t, S.stream));
  pc.onicecandidate = (e) => {
    if (e.candidate) sendSig(remoteId, 'ice', { candidate: e.candidate });
  };
  pc.ontrack = (e) => {
    let a = document.getElementById('aud-' + remoteId);
    if (!a) {
      a = document.createElement('audio');
      a.id = 'aud-' + remoteId; a.autoplay = true; a.playsInline = true;
      document.body.appendChild(a);
    }
    a.srcObject = e.streams[0];
    a.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (['failed', 'closed'].includes(pc.connectionState)) { try { pc.close(); } catch (_) {} delete S.pcs[remoteId]; }
  };
  if (initiator) makeOffer(remoteId);
  return pc;
}

async function makeOffer(remoteId) {
  const pc = S.pcs[remoteId]; if (!pc) return;
  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSig(remoteId, 'offer', { sdp: pc.localDescription });
  } catch (e) { console.warn(e); }
}

function sendSig(to, kind, extra) {
  S.ch?.send({ type: 'broadcast', event: 'sig', payload: { to, from: S.user.id, kind, ...extra } });
}

async function onSignal(p) {
  const from = p.from;
  let pc = S.pcs[from];
  if (p.kind === 'offer') {
    if (!pc) pc = createPeer(from, false);
    await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
    (S.pendingIce[from] || []).forEach(c => pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {}));
    S.pendingIce[from] = [];
    const ans = await pc.createAnswer();
    await pc.setLocalDescription(ans);
    sendSig(from, 'answer', { sdp: pc.localDescription });
  } else if (p.kind === 'answer' && pc) {
    await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
    (S.pendingIce[from] || []).forEach(c => pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {}));
    S.pendingIce[from] = [];
  } else if (p.kind === 'ice' && p.candidate) {
    if (pc && pc.remoteDescription) pc.addIceCandidate(new RTCIceCandidate(p.candidate)).catch(() => {});
    else (S.pendingIce[from] = S.pendingIce[from] || []).push(p.candidate);
  }
}

/* ------------------------------ board & pen --------------------------- */
function setupCanvas() {
  const cv = document.getElementById('cv');
  const stage = document.getElementById('stage');
  if (!cv || !stage) return;
  const r = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  cv.width = Math.round(r.width * dpr);
  cv.height = Math.round(r.height * dpr);
  drawAll();
}

function pos(e, cv) {
  const r = cv.getBoundingClientRect();
  return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))];
}

function drawStroke(ctx, cv, s) {
  const W = cv.width, H = cv.height;
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.strokeStyle = s.tool === 'eraser' ? '#101116' : s.color;
  ctx.lineWidth = (s.size || 4) * (W / 390) * (s.tool === 'eraser' ? 3.4 : 1);
  ctx.globalAlpha = s.tool === 'high' ? 0.38 : 1;
  ctx.beginPath();
  const pts = s.p || [];
  if (pts.length === 1) {
    ctx.arc(pts[0][0] * W, pts[0][1] * H, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fillStyle = ctx.strokeStyle; ctx.fill();
  } else {
    pts.forEach(([x, y], i) => { const px = x * W, py = y * H; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function drawAll() {
  const cv = document.getElementById('cv'); if (!cv) return;
  const ctx = cv.getContext('2d');
  ctx.clearRect(0, 0, cv.width, cv.height);
  S.strokes.filter(s => s.layer === S.layer && (s.page || 0) === S.filePage).forEach(s => drawStroke(ctx, cv, s));
}

function wireCanvas() {
  const cv = document.getElementById('cv'); if (!cv) return;
  const start = (e) => {
    e.preventDefault();
    S.drawing = true;
    S.cur = { tool: S.tool, color: S.color, size: S.size, layer: S.layer, page: S.filePage, author: S.user.id, p: [pos(e, cv)] };
    cv.setPointerCapture?.(e.pointerId);
    drawAll(); drawStroke(cv.getContext('2d'), cv, S.cur);
  };
  const move = (e) => {
    if (!S.drawing) return;
    e.preventDefault();
    S.cur.p.push(pos(e, cv));
    drawAll(); drawStroke(cv.getContext('2d'), cv, S.cur);
  };
  const end = async () => {
    if (!S.drawing) return;
    S.drawing = false;
    const s = S.cur; S.cur = null;
    if (!s || s.p.length < 1) return;
    S.strokes.push(s); drawAll();
    S.ch?.send({ type: 'broadcast', event: 'stroke', payload: s });
    try {
      const { data: ins } = await sb.from('strokes').insert({ room_id: S.room.id, layer: s.layer, page: s.page || 0, data: s, author: S.user.id }).select('id').single();
      if (ins) s.sid = ins.id;
    } catch (e) { console.warn(e); }
  };
  cv.addEventListener('pointerdown', start);
  cv.addEventListener('pointermove', move);
  cv.addEventListener('pointerup', end);
  cv.addEventListener('pointercancel', end);
  cv.addEventListener('pointerleave', end);
}

async function loadStrokes() {
  const { data, error } = await sb.from('strokes').select('id,data,layer,page,author')
    .eq('room_id', S.room.id).order('id', { ascending: true }).limit(4000);
  if (!error && data) S.strokes = data.map(r => ({ ...r.data, sid: r.id, author: r.author, layer: r.layer, page: r.page }));
  setupCanvas(); wireCanvas();
  if (S.file) applyFile();
}

/* -------------------------------- file -------------------------------- */
function applyFile() {
  const img = document.getElementById('pageimg');
  const tag = document.getElementById('tag');
  const ptag = document.getElementById('pagetag');
  if (!img) return;
  if (!S.file || !S.file.pages?.length) {
    img.classList.add('hide'); tag.textContent = 'سبورة'; ptag.style.display = 'none';
    S.layer = 'board'; drawAll(); return;
  }
  const path = S.file.pages[S.filePage] || S.file.pages[0];
  signedUrl(path).then(u => { img.src = u; img.classList.remove('hide'); })
    .catch(() => { img.classList.add('hide'); toast('مش قادر أحمّل صفحة الملف', true); });
  tag.textContent = 'FILE';
  ptag.style.display = '';
  ptag.innerHTML = `<span data-pg="-1" style="padding:0 6px">‹</span>${S.filePage + 1}/${S.file.pages.length}<span data-pg="1" style="padding:0 6px">›</span>`;
  S.layer = 'file';
  ptag.querySelectorAll('[data-pg]').forEach(el => el.addEventListener('click', () => {
    const dir = Number(el.dataset.pg);
    const next = Math.min(S.file.pages.length - 1, Math.max(0, S.filePage + dir));
    if (next === S.filePage) return;
    S.filePage = next; S.file.page = next; applyFile();
    S.ch?.send({ type: 'broadcast', event: 'page', payload: { page: next } });
    sb.rpc('set_room_file', { p_room: S.room.id, p_file: S.file }).then(() => {});
  }));
  drawAll();
}

async function openFile(file) {
  if (!file) return;
  toast('بجهز الملف…');
  try {
    let pages = [];
    if (file.type === 'application/pdf') {
      const buf = await file.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: buf }).promise;
      const max = Math.min(pdf.numPages, 30);
      for (let i = 1; i <= max; i++) {
        const page = await pdf.getPage(i);
        const vp1 = page.getViewport({ scale: 1 });
        const scale = Math.min(2, 1200 / vp1.width);
        const vp = page.getViewport({ scale });
        const c = document.createElement('canvas');
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
        pages.push(await uploadPage(c, i));
      }
    } else {
      const img = await loadImage(URL.createObjectURL(file));
      const c = document.createElement('canvas');
      const scale = Math.min(1, 1400 / img.width);
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      pages.push(await uploadPage(c, 1));
    }
    S.file = { name: file.name, pages, page: 0 }; S.filePage = 0;
    await sb.rpc('set_room_file', { p_room: S.room.id, p_file: S.file });
    S.ch.send({ type: 'broadcast', event: 'file', payload: S.file });
    applyFile();
    toast('الملف اتفتح للكل');
  } catch (e) {
    console.error(e);
    toast('مش قادر أفتح الملف ده', true);
  }
}

function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}

async function signedUrl(path) {
  S.pageUrls = S.pageUrls || {};
  if (S.pageUrls[path]) return S.pageUrls[path];
  const { data, error } = await sb.storage.from('room-files').createSignedUrl(path, 60 * 60 * 12);
  if (error) throw error;
  S.pageUrls[path] = data.signedUrl;
  return data.signedUrl;
}

async function uploadPage(canvas, i) {
  const blob = await new Promise(r => canvas.toBlob(r, 'image/jpeg', 0.72));
  const path = `${S.room.id}/${Date.now()}_${i}.jpg`;
  const { error } = await sb.storage.from('room-files').upload(path, blob, { contentType: 'image/jpeg', upsert: true });
  if (error) throw error;
  return path;
}

/* -------------------------------- chat -------------------------------- */
function renderChat() {
  const box = document.getElementById('chat'); if (!box) return;
  const last = S.chat.slice(-2);
  box.innerHTML = last.map(m => `<div class="bubble ${m.uid === S.user.id ? 'mine' : ''}"><b>${esc(m.name)}:</b> <span>${esc(m.text)}</span></div>`).join('');
}

function sendChat() {
  const inp = document.getElementById('msg'); if (!inp) return;
  const text = inp.value.trim(); if (!text) return;
  const m = { uid: S.user.id, name: S.profile?.name || 'طالب', text, ts: Date.now() };
  S.chat.push(m); renderChat(); inp.value = '';
  S.ch?.send({ type: 'broadcast', event: 'chat', payload: m });
}

/* ------------------------------ wiring -------------------------------- */
function wireRoom() {
  document.getElementById('back').addEventListener('click', () => leaveRoom());
  document.getElementById('leave').addEventListener('click', () => leaveRoom());
  document.getElementById('send').addEventListener('click', sendChat);
  document.getElementById('msg').addEventListener('keydown', e => { if (e.key === 'Enter') sendChat(); });
  document.getElementById('mic').addEventListener('click', () => setMic(!S.micOn));
  document.getElementById('people').addEventListener('click', peopleSheet);
  document.getElementById('share').addEventListener('click', shareLink);
  document.getElementById('openfile').addEventListener('click', () => document.getElementById('fileinput').click());
  document.getElementById('fileinput').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; openFile(f); });
  document.getElementById('undo').addEventListener('click', async () => {
    const mine = [...S.strokes].reverse().find(s => s.layer === S.layer && (s.page || 0) === S.filePage && s.sid && String(s.author) === String(S.user.id));
    if (!mine) return toast('مفيش خط ليك تتراجع عنه');
    S.strokes.splice(S.strokes.indexOf(mine), 1); drawAll();
    try { await sb.from('strokes').delete().eq('id', mine.sid); } catch (e) { console.warn(e); }
    S.ch?.send({ type: 'broadcast', event: 'reload', payload: {} });
  });
  document.getElementById('toboard').addEventListener('click', () => {
    if (!S.file) return toast('مفيش ملف مفتوح — دي السبورة');
    S.layer = S.layer === 'board' ? 'file' : 'board';
    document.getElementById('pageimg').classList.toggle('hide', S.layer === 'board');
    document.getElementById('tag').textContent = S.layer === 'board' ? 'سبورة' : 'FILE';
    drawAll();
  });
  document.querySelectorAll('[data-tool]').forEach(b => b.addEventListener('click', () => {
    S.tool = b.dataset.tool;
    document.querySelectorAll('[data-tool]').forEach(x => x.classList.toggle('on', x === b));
  }));
  document.querySelectorAll('[data-color]').forEach(b => b.addEventListener('click', () => {
    S.color = b.dataset.color;
    document.querySelectorAll('[data-color]').forEach(x => x.classList.toggle('on', x === b));
  }));
  document.querySelectorAll('[data-size]').forEach(b => b.addEventListener('click', () => {
    S.size = Number(b.dataset.size);
    document.querySelectorAll('[data-size]').forEach(x => x.classList.toggle('on', x === b));
  }));
  window.addEventListener('resize', () => setupCanvas());
}

function shareLink() {
  const url = location.origin + location.pathname + '#/join/' + S.room.code;
  const text = `روم «${S.room.name}» على ELGAML ELITE\nالكود: ${S.room.code}\n${url}`;
  if (navigator.share) navigator.share({ text, url }).catch(() => {});
  else navigator.clipboard.writeText(text).then(() => toast('اللينك اتنسخ — ابعته لصحابك')).catch(() => toast(url));
}

/* ------------------------------ lifecycle ----------------------------- */
async function leaveRoom(kicked) {
  clearInterval(S.timer);
  try { S.ch?.send({ type: 'broadcast', event: 'bye', payload: { uid: S.user.id } }); } catch (_) {}
  try { await S.ch?.untrack(); await sb.removeChannel(S.ch); } catch (_) {}
  S.ch = null;
  Object.values(S.pcs).forEach(pc => { try { pc.close(); } catch (_) {} });
  S.pcs = {}; S.peers = {};
  document.querySelectorAll('audio[id^=aud-]').forEach(a => a.remove());
  if (S.stream) { S.stream.getTracks().forEach(t => t.stop()); S.stream = null; }
  if (S.room) {
    const others = S.presence.filter(p => p.id !== S.user.id);
    try {
      if (S.isHost) {
        if (others.length) {
          const next = others[0];
          await sb.rpc('transfer_host', { p_room: S.room.id, p_next: next.id, p_name: next.name || 'مضيف' });
        } else {
          await sb.rpc('close_room', { p_room: S.room.id });
        }
      } else {
        await sb.rpc('touch_room', { p_room: S.room.id });
      }
    } catch (e) { console.warn(e); }
  }
  S.room = null; S.presence = [];
  if (!kicked) go('#/rooms'); else go('#/rooms');
}

async function doLogout() {
  clearInterval(S.poll);
  try { await sb.auth.signOut(); } catch (_) {}
  S.user = null; S.profile = null;
  go('#/enter');
}

/* -------------------------------- router ------------------------------ */
async function route() {
  const h = location.hash.replace(/^#/, '') || '/enter';
  clearInterval(S.poll);
  if (!sb) { app.innerHTML = `<div style="padding:60px 10px;text-align:center;color:#ffb3c3;font-size:13px">الموقع لسه مش موصول بالسيرفر.<br><span class="small muted">config.js ناقص</span></div>`; return; }

  const { data: { session } } = await sb.auth.getSession();
  S.user = session?.user || null;
  if (S.user && !S.profile) await loadProfile();

  if (!S.user) {
    const m = h.match(/^\/join\/(\d{6})$/);
    if (m) sessionStorage.setItem('pendingCode', m[1]);
    return renderAuth(h === '/signup' ? 'signup' : 'login');
  }

  if (h.startsWith('/room/')) {
    const id = h.slice(6);
    if (S.room?.id !== id) { S.presence = []; await renderRoom(id); }
    return;
  }
  if (h === '/rooms') {
    const pending = sessionStorage.getItem('pendingCode');
    if (pending) { sessionStorage.removeItem('pendingCode'); return joinByCode(pending); }
    return renderRooms();
  }
  go('#/rooms');
}

window.addEventListener('hashchange', route);
window.addEventListener('beforeunload', () => { try { S.ch?.untrack(); } catch (_) {} });

(async function boot() {
  if (!sb) { app.innerHTML = `<div style="padding:60px 10px;text-align:center;color:#ffb3c3;font-size:13px">الموقع لسه مش موصول بالسيرفر.</div>`; return; }
  sb.auth.onAuthStateChange((evt) => { if (evt === 'SIGNED_OUT') { S.user = null; S.profile = null; go('#/enter'); } });
  await route();
})();
