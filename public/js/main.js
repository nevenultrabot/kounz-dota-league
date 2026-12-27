import * as view from './views.js';
import { connect, loadPlayer, send } from './net.js';
import { raiseCursor, startCursor } from './cursor.js';
import { askNotify, play, react, saveSettings, setTitle, settings, soundLocked } from './alerts.js';

const $ = (id) => document.getElementById(id);
let S = null; // poslednje stanje sa servera, nikad se ne menja ovde
let online = true;
const ui = { offset: 0, armed: null, fixing: null, managing: null, watching: null, botForm: false, mmrLater: false, mmrOpen: false };
let person = {}; // učitan profil: { id, player, matches, next, stamp }

// ---------- stranice ----------

const LAYOUT = {
  home: '<div class="dark band hero"><div class="wrap"><section id="stage" aria-live="polite"></section><section id="sound"></section><section id="bot"></section></div></div><div class="light page"><div class="wrap columns"><div><section id="claims"></section><section id="ranking"></section></div><section id="history"></section></div></div>',
  leaderboard: '<div class="dark band"><div class="wrap" id="title"></div></div><div class="light page"><div class="wrap"><section id="claims"></section><section id="ranking"></section></div></div>',
  player: '<div class="dark band"><div class="wrap" id="title"></div></div><div class="light page"><section class="wrap" id="profile"></section></div>',
};
function routeOf(path) {
  if (path === '/leaderboard') return { name: 'leaderboard' };
  const id = /^\/players\/([^/]+)\/?$/.exec(path)?.[1];
  return id ? { name: 'player', id: decodeURIComponent(id) } : { name: 'home' };
}
let route = routeOf(location.pathname);
let shownLayout = null;

function navigate(path, replace = false) {
  if (path !== location.pathname) window.history[replace ? 'replaceState' : 'pushState'](null, '', path);
  route = routeOf(path);
  Object.assign(ui, { armed: null, fixing: null, managing: null });
  render();
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', () => { route = routeOf(location.pathname); render(); });

// ---------- crtanje ----------

const last = {};
function put(id, html) {
  const el = $(id);
  if (!el || last[id] === html) return;
  const active = el.contains(document.activeElement) ? document.activeElement : null;
  if (active?.type === 'range') return; // klizač se upravo pomera
  last[id] = html;
  // Sačuvaj fokus, otvoreno uputstvo i ono što se kuca kad stigne novo stanje.
  const act = active?.dataset.act;
  const typed = [...el.querySelectorAll('input[id]:not([type=range])')].map((i) => [i.id, i.value, i === active, i.selectionStart]);
  const open = !!el.querySelector('details[open]');
  el.innerHTML = html;
  if (open) el.querySelector('details')?.setAttribute('open', '');
  if (act) [...el.querySelectorAll('[data-act]')].find((b) => b.dataset.act === act)?.focus();
  for (const [inputId, value, focused, caret] of typed) {
    const i = $(inputId);
    if (!i) continue;
    i.value = value;
    if (focused) { i.focus(); i.setSelectionRange(caret, caret); }
  }
}

function render() {
  if (!S) return;
  view.use(S, ui);
  if (shownLayout !== route.name) {
    shownLayout = route.name;
    for (const k of Object.keys(last)) if (!['top', 'notice', 'ready', 'mmr'].includes(k)) delete last[k];
    $('view').innerHTML = LAYOUT[route.name];
  }
  put('top', view.top(route));
  put('notice', view.notice(route, online));
  put('stage', route.name === 'home' ? view.stage() : '');
  $('view').firstElementChild.toggleAttribute('data-match', view.inMatch()); // slika lige se tada povlači u pozadinu
  put('sound', view.soundSettings());
  put('bot', view.botPanel());
  put('claims', view.claims());
  put('ranking', view.ranking(route.name === 'home'));
  put('history', view.history());
  if (route.name === 'leaderboard') put('title', view.rankingHead());
  if (route.name === 'player') { refreshPerson(); put('title', view.profileHead(person)); put('profile', view.profile(person)); }
  mmrDialog();
  readyDialog();
  setTitle(route.name === 'leaderboard' ? `Tabela, ${S.league}`
    : route.name === 'player' ? `${person.player?.name ?? 'Profil'}, ${S.league}`
      : view.myMatch() ? S.league : `${S.queue.length}/${S.rules.size} ${S.league}`);
  tick();
  tickWait();
}

function readyDialog() {
  const el = $('ready');
  const m = view.myMatch();
  if (m?.status !== 'ready') { if (el.open) el.close(); delete last.ready; return; }
  put('ready', view.readyDialog(m));
  if (!el.open) { el.showModal(); raiseCursor(); el.querySelector('[data-act^=accept]')?.focus(); }
}
$('ready').addEventListener('cancel', (e) => e.preventDefault()); // Esc ne sme da sakrije meč
$('ready').addEventListener('close', () => render()); // browser na drugi Esc ipak zatvori, pa se vrati dok meč čeka

// Posle prve prijave pitaj igrača za MMR. „Kasnije“ važi dok se stranica ne učita ponovo.
function mmrDialog() {
  const el = $('mmr');
  if (!(ui.mmrOpen ? view.canClaim() : view.asksMmr() && !ui.mmrLater)) { if (el.open) el.close(); delete last.mmr; return; }
  put('mmr', view.mmrDialog());
  if (!el.open) { el.showModal(); raiseCursor(); $('mmrvalue').focus(); }
}
$('mmr').addEventListener('cancel', () => { ui.mmrLater = true; ui.mmrOpen = false; });

// Profil se ponovo učita kad se igraču promeni rezultat.
async function refreshPerson() {
  const p = S.players[route.id];
  const stamp = `${route.id}:${p?.mmr}:${p?.wins}:${p?.losses}`;
  if (person.stamp === stamp) return;
  if (person.id !== route.id) person = { id: route.id };
  person.stamp = stamp;
  try {
    const data = await loadPlayer(route.id);
    if (person.stamp === stamp) Object.assign(person, { error: null }, data);
  } catch (err) {
    if (person.stamp === stamp) person.error = err.message;
  }
  render();
}

function tick() {
  for (const el of document.querySelectorAll('[data-deadline]')) {
    el.textContent = Math.max(0, Math.ceil((el.dataset.deadline - Date.now() - ui.offset) / 1000));
  }
}
setInterval(tick, 250);

// Koliko dugo si u redu: minuti:sekunde i stotinke. Posle sat vremena kreće ispočetka.
const HOUR = 3_600_000;
const two = (n) => String(Math.floor(n)).padStart(2, '0');
function tickWait() {
  const el = document.querySelector('[data-since]');
  if (!el) return;
  const t = Math.max(0, Date.now() + ui.offset - el.dataset.since) % HOUR;
  el.firstChild.textContent = `${two(t / 60_000)}:${two((t / 1000) % 60)}`;
  el.lastChild.textContent = two((t % 1000) / 10);
}
setInterval(tickWait, 50);

let toastTimer;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  if (el.matches(':popover-open')) el.hidePopover();
  el.showPopover(); // iznad svega, i iznad prozora za prihvatanje
  raiseCursor();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.hidePopover(), 5000);
}

// ---------- akcije ----------

async function post(path, body) {
  const { ok, error } = await send(path, body);
  if (!ok) toast(error);
  return ok;
}
const ACTIONS = {
  join: async () => { askNotify().then(render); await post('/api/queue/join'); },
  leave: () => post('/api/queue/leave'),
  accept: async (m) => { if (await post(`/api/match/${m}/accept`) && route.name !== 'home') navigate('/'); },
  decline: (m) => post(`/api/match/${m}/decline`),
  mode: (m, mode) => post(`/api/match/${m}/mode`, { mode }),
  pick: (m, player) => post(`/api/match/${m}/pick`, { player }),
  vote: (m, result) => post(`/api/match/${m}/vote`, { result }),
  invite: async (m) => { if (await post(`/api/match/${m}/invite`)) toast('Poziv je poslat. Otvori Dotu.'); },
  host: (m) => post(`/api/match/${m}/bot`),
  botform: () => { ui.botForm = !ui.botForm; if ($('bottoken')) $('bottoken').value = ''; },
  kick: (player) => post('/api/admin/queue/remove', { player }),
  result: async (m, result) => { await post(`/api/admin/match/${m}/result`, { result }); ui.fixing = null; },
  ban: async (player, hours) => {
    if (!await post('/api/admin/ban', { player, hours, reason: $('reason')?.value ?? '' })) return;
    toast(`${S.players[player].name}: ban je upisan.`);
    ui.managing = null;
  },
  mmropen: () => { ui.mmrOpen = true; },
  mmrlater: () => { ui.mmrLater = true; ui.mmrOpen = false; },
  mmrok: async (player, mmr) => { if (await post('/api/admin/mmr/confirm', { player, mmr: Number(mmr) })) toast(`${S.players[player].name}: Dota MMR je potvrđen.`); },
  mmrno: async (player) => { if (await post('/api/admin/mmr/reject', { player })) toast(`${S.players[player].name}: Dota MMR nije potvrđen, pa ga sajt ponovo pita.`); },
  unban: async (player) => {
    if (!await post('/api/admin/unban', { player })) return;
    toast(`${S.players[player].name} ponovo može da igra.`);
    ui.managing = null;
  },
  manage: (id) => { ui.managing = id || null; if ($('reason')) $('reason').value = ''; },
  fix: (m) => { ui.fixing = Number(m) || null; },
  watch: (m) => { ui.watching = Number(m) || null; },
  more: async () => {
    try {
      const data = await loadPlayer(person.id, person.next);
      person.matches = [...person.matches, ...data.matches];
      person.next = data.next;
    } catch (err) { toast(err.message); }
  },
  mute: () => saveSettings({ muted: !settings.muted }),
  test: () => { if (soundLocked()) setTimeout(() => play('ready'), 150); else play('ready'); },
  notify: async () => { if (await askNotify() === 'denied') toast('Obaveštenja su blokirana. Zvaće te zvuk i naslov taba.'); },
  fill: () => post('/demo/fill'),
  logout: async () => { if (await post('/api/logout')) location.href = '/'; },
};

document.addEventListener('click', async (e) => {
  const a = e.target.closest('a[href^="/"]');
  if (a && !a.pathname.startsWith('/auth') && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) {
    e.preventDefault();
    navigate(a.pathname);
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const { act } = b.dataset;
  if ('confirm' in b.dataset && ui.armed !== act) {
    ui.armed = act;
    render();
    setTimeout(() => { if (ui.armed === act) { ui.armed = null; render(); } }, 4000);
    return;
  }
  ui.armed = null;
  const [name, ...args] = act.split(':');
  await ACTIONS[name](...args);
  render();
});
const FORMS = {
  setmmr: async (form) => {
    const { player } = form.dataset;
    const input = form.querySelector('input');
    if (!await post('/api/admin/mmr/set', { player, mmr: Number(input.value) })) return;
    toast(`${S.players[player].name} sada ima ${Number(input.value)} Dota MMR.`);
    input.value = '';
    ui.managing = null;
    render();
  },
  code: () => post('/api/join-code', { code: $('code').value }),
  mmr: async () => {
    if (!await post('/api/mmr', { mmr: Number($('mmrvalue').value) })) return;
    ui.mmrOpen = false;
    ui.mmrLater = true; // stanje sa servera stiže tren kasnije
    render();
    toast('Poslato. Admin treba da potvrdi tvoj Dota MMR.');
  },
  bot: async () => {
    if (!await post('/api/admin/bot', { token: $('bottoken').value })) return;
    $('bottoken').value = '';
    ui.botForm = false;
    render();
    toast('Ključ je sačuvan. Bot se povezuje.');
  },
};
document.addEventListener('submit', (e) => {
  const form = FORMS[e.target.dataset.form];
  if (!form) return;
  e.preventDefault();
  form(e.target);
});
document.addEventListener('input', (e) => { if (e.target.id === 'volume') saveSettings({ volume: Number(e.target.value) }); });
document.addEventListener('change', (e) => { if (e.target.id === 'volume') { play('turn'); e.target.blur(); } });

// ---------- start ----------

startCursor();
connect({
  state(next) {
    S = next;
    ui.offset = S.now - Date.now();
    view.use(S, ui);
    react(S, view.myMatch(), toast);
    render();
  },
  link(ok) {
    if (ok === online) return;
    online = ok;
    render();
  },
});
if (new URLSearchParams(location.search).has('greska')) {
  toast('Steam prijava nije uspela. Pokušaj ponovo.');
  window.history.replaceState(null, '', '/');
}
