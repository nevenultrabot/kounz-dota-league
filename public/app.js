const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const SIDE = { a: 'Radiant', b: 'Dire' };

let S = null;          // poslednje stanje sa servera
let offset = 0;        // razlika između serverskog i lokalnog sata
let armed = null;      // dugme koje čeka drugi klik za potvrdu
let fixing = null;     // meč koji admin ispravlja
let managing = null;   // igrač kome admin deli ban
let before = {};       // za zvuk i animaciju: šta je bilo pre
let seen = new Set();

// ---------- veza ----------

const stream = new EventSource('/api/stream');
stream.onmessage = (e) => {
  S = JSON.parse(e.data);
  offset = S.now - Date.now();
  render();
  alerts();
};

async function send(path, body = {}) {
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-liga': '1' }, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) toast(data.error ?? 'Nije uspelo. Pokušaj ponovo.');
    return res.ok;
  } catch {
    toast('Nema veze sa serverom. Proveri internet.');
    return false;
  }
}
let toastTimer;
function toast(text) {
  $('toast').textContent = text;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}

// ---------- delovi ekrana ----------

const P = (id) => S.players[id];
const myMatch = () => S.me && S.matches.find((m) => m.players.includes(S.me.id));
const FOREVER = 253402300799000;
const when = (t) => new Date(t).toLocaleString('sr-Latn-RS', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const banned = (p) => p?.bannedUntil > Date.now() + offset;
const banText = (p) => (p.bannedUntil >= FOREVER ? 'zauvek' : `do ${when(p.bannedUntil)}`);
const BANS = [[1, '1 sat'], [24, '1 dan'], [48, '2 dana'], [168, '7 dana'], ['zauvek', 'Zauvek']];
const face = (p, small = '') => (p.avatar
  ? `<img class="face ${small}" src="${esc(p.avatar)}" alt="">`
  : `<span class="face ${small}" aria-hidden="true">${esc([...p.name][0]?.toUpperCase())}</span>`);
const btn = (act, label, { cls = '', confirm = false, disabled = false } = {}) => {
  const waiting = confirm && armed === act;
  return `<button class="btn ${cls}" data-act="${esc(act)}" ${confirm ? 'data-confirm' : ''} ${disabled ? 'disabled' : ''}>${waiting ? 'Klikni opet da potvrdiš' : label}</button>`;
};
const clock = (deadline) => `<div class="clock" data-deadline="${deadline}" role="timer" aria-live="off"></div>`;

function banner(id, { cls = '', sub, scope = '', remove = false } = {}) {
  if (!id) return '<li class="banner empty" aria-label="Slobodno mesto"></li>';
  const p = P(id);
  const key = `${scope}:${id}`;
  const fresh = seen.has(key) ? '' : 'just';
  seen.add(key);
  return `<li class="banner ${cls} ${fresh}">${face(p)}<span class="name">${esc(p.name)}</span><span class="sub">${sub ?? p.mmr}</span>
    ${remove ? `<button class="x" data-act="kick:${id}" aria-label="Izbaci ${esc(p.name)} iz reda">×</button>` : ''}</li>`;
}
const slots = (ids, size, opt) => `<ul class="banners" style="list-style:none;padding:0">${
  Array.from({ length: size }, (_, i) => banner(ids[i], typeof opt === 'function' ? opt(ids[i]) : opt)).join('')}</ul>`;
const plural = (n) => (n === 1 ? 'igrač' : 'igrača');

function top() {
  const me = S.me;
  return `<span class="brand">${esc(S.league)}</span>${me ? `<div class="me">${face(me, 's')}<b>${esc(me.name)}</b>${me.admin ? '<span class="badge">admin</span>' : ''}<span>${me.mmr}</span>${btn('logout', 'Odjavi se', { cls: 'quiet' })}</div>` : ''}`;
}

function queueStage() {
  const n = S.queue.length;
  const size = S.rules.size;
  const left = size - n;
  const inQueue = S.me && S.queue.includes(S.me.id);
  let action;
  if (!S.me) action = `<a class="btn main" href="/auth/steam">${S.demo ? 'Uđi u demo' : 'Prijavi se preko Steama'}</a>`;
  else if (!S.me.approved) {
    action = `<form class="join" data-form="code"><input name="code" id="code" placeholder="Kod lige" aria-label="Kod lige" autocomplete="off" required><button class="btn">Uđi u ligu</button></form>`;
  } else if (banned(S.me)) action = '';
  else {
    action = `<div class="row">${S.demo && inQueue && left ? btn('fill', 'Dovedi ostale') : ''}${inQueue ? btn('leave', 'Izađi iz reda') : btn('join', 'Traži meč', { cls: 'main' })}</div>`;
  }
  const title = banned(S.me) ? 'Banovan si' : n === 0 ? 'Niko još ne traži meč' : `Fali još ${left} ${plural(left)}`;
  const reason = S.me && S.banReasons[S.me.id];
  const text = banned(S.me) ? `${S.me.bannedUntil >= FOREVER ? 'Ban je trajan, ne možeš u red.' : `Ban traje ${banText(S.me)}, dotle ne možeš u red.`}${reason ? ` Razlog: ${esc(reason)}` : ''}`
    : inQueue ? 'U redu si. Kad se svi skupe, čućeš zvuk i dobićeš obaveštenje.'
    : S.me && !S.me.approved ? 'Unesi kod koji ti je dao admin i možeš da igraš.'
      : size === 10 ? 'Meč kreće čim se skupi deset igrača.' : `Test verzija: meč kreće čim se skupi ${size} igrača.`;
  return `<div class="head"><div><h1>${title}</h1><p>${text}</p></div><div class="action">${action}</div></div>
    ${slots(S.queue, size, (id) => ({ scope: 'q', remove: S.me?.admin && id !== S.me.id }))}`;
}

function readyStage(m, mine) {
  const ok = mine && m.accepted.includes(S.me.id);
  return `<div class="head"><div><h1>Meč je spreman</h1><p>Prihvatilo ${m.accepted.length} od ${m.players.length}. Ko ne prihvati na vreme, ispada iz reda.</p></div>
    <div class="row action">${clock(m.deadline)}${mine ? btn(`accept:${m.id}`, ok ? 'Prihvaćeno' : 'Prihvati', { cls: 'main', disabled: ok }) : ''}</div></div>
    ${slots(m.players, m.players.length, (id) => ({ scope: 'q', cls: m.accepted.includes(id) ? '' : 'dim', sub: m.accepted.includes(id) ? 'spreman' : 'čeka se' }))}`;
}

function teams(m, sub) {
  const side = (s) => `<div><div class="team-head ${s}"><h2>${SIDE[s]}</h2><span>${m.stakes ? `prosek ${s === 'a' ? m.stakes.avgA : m.stakes.avgB}, pobeda nosi +${m.stakes[s]}` : ''}</span></div>
    ${slots(m.teams[s], m.players.length / 2, (id) => ({ scope: `m${m.id}`, cls: s, ...sub(id, s) }))}</div>`;
  return `<div class="teams">${side('a')}${side('b')}</div>`;
}

function draftStage(m) {
  const captain = m.captains[m.side];
  const mine = S.me?.id === captain;
  const count = m.picksLeft === 2 ? 'dva igrača' : 'jednog igrača';
  return `<div class="head"><div><h1>${mine ? 'Ti biraš' : `Bira ${esc(P(captain).name)}`}</h1>
    <p>${SIDE[m.side]} sada uzima ${count}. Ako vreme istekne, ide igrač sa najvećim MMR-om.</p></div>${clock(m.deadline)}</div>
    ${teams(m, (id, s) => ({ sub: id === m.captains[s] ? `kapiten<br>${P(id)?.mmr}` : undefined }))}
    <div class="pool"><h2>Slobodni igrači</h2><ul>${[...m.pool].sort((x, y) => P(y).mmr - P(x).mmr).map((id) => {
    const p = P(id);
    const inside = `${face(p, 's')}<span class="name">${esc(p.name)}</span><span>${p.mmr}</span>`;
    return `<li>${mine ? `<button data-act="pick:${m.id}:${id}" aria-label="Izaberi ${esc(p.name)}, ${p.mmr}">${inside}</button>` : `<div class="p">${inside}</div>`}</li>`;
  }).join('')}</ul></div>`;
}

function lobbyStage(m, mine) {
  const L = m.lobby;
  const isBot = L.mode === 'bot';
  const live = m.status === 'live';
  const captain = mine && Object.values(m.captains).includes(S.me.id);
  const vote = captain && m.votes[S.me.id];
  const joined = new Set(L.joined);
  const host = P(m.captains.a).name;
  const title = live ? 'Igra je u toku' : isBot ? 'Uđi u lobby' : 'Timovi su spremni';
  const text = live && isBot ? 'Kad se igra završi, rezultat i MMR se upisuju sami.'
    : isBot ? `Dota mora da bude upaljena, u glavnom meniju. Prihvati poziv i sedi u svoj tim. Ušlo ${joined.size} od ${m.players.length}. Igra kreće kad svi sednu.`
      : `${esc(host)} pravi lobby u Doti sa ovim imenom i šifrom, ostali ulaze. Posle igre oba kapitena potvrde ko je pobedio.`;
  return `<div class="head"><div><h1>${title}</h1><p>${text}</p></div></div>
    ${teams(m, (id, s) => ({
    cls: isBot && !live && !joined.has(id) ? `${s} dim` : s,
    sub: isBot && !live ? (joined.has(id) ? 'u lobbyju' : 'čeka se') : id === m.captains[s] ? `kapiten<br>${P(id)?.mmr}` : undefined,
  }))}
    <div class="lobby">
      ${L.note ? `<p class="note">${esc(L.note)}</p>` : ''}
      ${L.password && !(live && isBot) ? `<dl><div><dt>Ime lobbyja</dt><dd>${esc(L.name)}</dd></div><div><dt>Šifra</dt><dd>${esc(L.password)}</dd></div></dl>` : ''}
      <div class="row">
        ${mine && !live ? '<a class="btn" href="steam://run/570">Pokreni Dotu</a>' : ''}
        ${mine && isBot && !live ? btn(`invite:${m.id}`, 'Pošalji mi poziv ponovo') : ''}
        ${captain && !isBot ? `${btn(`vote:${m.id}:a`, 'Pobedio Radiant', { cls: `a ${vote === 'a' ? 'on' : ''}` })}${btn(`vote:${m.id}:b`, 'Pobedio Dire', { cls: `b ${vote === 'b' ? 'on' : ''}` })}` : ''}
        ${captain ? btn(`vote:${m.id}:cancel`, 'Poništi meč', { cls: `quiet ${vote === 'cancel' ? 'on' : ''}`, confirm: true }) : ''}
      </div>
      ${voteText(m, captain)}
      ${mine && !isBot ? `<details><summary>Kako se pravi lobby u Doti</summary><ol>
        <li>${esc(host)}: u glavnom meniju klikni Play Dota, pa Custom Lobbies, pa Create.</li>
        <li>Otvori podešavanja lobbyja (Edit) i upiši ime i šifru odavde. Izaberi server Austria${m.players.length === 2 ? ' i mod 1v1 Solo Mid' : ''}.</li>
        <li>Ostali: na istom mestu klikni Browse i uđi sa šifrom, ili prihvati poziv prijatelja.</li>
        <li>Svako sedne u svoj tim, a ${esc(host)} klikne Start Game.</li></ol></details>` : ''}
    </div>`;
}
function voteText(m, captain) {
  const votes = Object.entries(m.votes);
  if (!votes.length) return '';
  const word = { a: 'pobedio Radiant', b: 'pobedio Dire', cancel: 'meč se poništava' };
  const lines = votes.map(([id, v]) => `${esc(P(id).name)} kaže: ${word[v]}.`).join(' ');
  return `<p class="note">${lines} ${votes.length === 2 ? 'Ne slažu se, neka jedan promeni ili neka odluči admin.' : captain || votes.length < 2 ? 'Čeka se drugi kapiten.' : ''}</p>`;
}
const adminBar = (m) => (S.me?.admin ? `<div class="lobby"><div class="row"><span class="note">Admin</span>
  ${m.lobby ? btn(`result:${m.id}:a`, 'Upiši pobedu Radianta', { confirm: true }) + btn(`result:${m.id}:b`, 'Upiši pobedu Direa', { confirm: true }) : ''}
  ${btn(`result:${m.id}:cancel`, 'Poništi meč', { confirm: true })}</div></div>` : '');

function matchStage(m, mine) {
  if (m.status === 'ready') return readyStage(m, mine) + adminBar(m);
  if (m.status === 'draft') return draftStage(m) + adminBar(m);
  return lobbyStage(m, mine) + adminBar(m);
}

let watching = null;
function stage() {
  const mine = myMatch();
  const watched = !mine && S.matches.find((m) => m.id === watching);
  const main = mine ?? watched;
  const status = { ready: 'čeka se da svi prihvate', draft: 'draft je u toku', lobby: 'ulaze u lobby', live: 'igra je u toku' };
  const others = S.matches.filter((m) => m !== main);
  const list = others.length || watched || (main && S.queue.length) ? `<div class="others">
    ${watched ? `<div class="row">${btn('watch:', 'Nazad na red')}</div>` : ''}
    ${others.map((m) => `<div class="row"><b>Meč ${m.id}</b><span>${status[m.status]}</span>${mine ? '' : btn(`watch:${m.id}`, 'Pogledaj', { cls: 'quiet' })}</div>`).join('')}
    ${main && S.queue.length ? `<div>U redu za sledeći meč: ${S.queue.length} od ${S.rules.size}</div>` : ''}</div>` : '';
  return (main ? matchStage(main, main === mine) : queueStage()) + list;
}

function manage(id, p) {
  const reason = S.banReasons[id];
  return `<div class="manage">${banned(p) ? `<p class="note">Banovan ${banText(p)}.${reason ? ` Razlog: ${esc(reason)}` : ''}</p>` : ''}
    <input id="reason" maxlength="120" placeholder="Razlog (nije obavezan)" aria-label="Razlog bana" autocomplete="off">
    <div class="row">${BANS.map(([h, label]) => btn(`ban:${id}:${h}`, `Ban ${label.toLowerCase()}`, { confirm: true })).join('')}
    ${banned(p) ? btn(`unban:${id}`, 'Skini ban', { cls: 'a' }) : ''}</div></div>`;
}

function ranking() {
  const rows = S.ranking.map((id, i) => {
    const p = P(id);
    const tools = S.me?.admin && id !== S.me.id;
    return `<tr class="${id === S.me?.id ? 'mine' : ''}"><td class="n">${i + 1}</td><td><div class="who">${face(p, 's')}<span><a href="https://steamcommunity.com/profiles/${esc(id)}" target="_blank" rel="noopener">${esc(p.name)}</a>${banned(p) ? `<small>ban ${banText(p)}</small>` : ''}</span>${
      tools ? btn(managing === id ? 'manage:' : `manage:${id}`, managing === id ? 'Zatvori' : 'Upravljaj', { cls: 'quiet' }) : ''}</div>${tools && managing === id ? manage(id, p) : ''}</td>
      <td class="n">${p.wins}</td><td class="n">${p.losses}</td><td class="n mmr">${p.mmr}</td></tr>`;
  }).join('');
  return `<h2>Tabela</h2>${rows ? `<table><thead><tr><th class="n">#</th><th>Igrač</th><th class="n">Pobede</th><th class="n">Porazi</th><th class="n">MMR</th></tr></thead><tbody>${rows}</tbody></table>`
    : `<p class="note">Još nema igrača. Svako kreće sa ${S.rules.startMmr} MMR.</p>`}`;
}

function history() {
  const names = (m, s) => m.teams[s].map((id) => (id === m.captains?.[s] ? `<strong>${esc(P(id).name)}</strong>` : esc(P(id).name))).join(', ');
  const items = S.history.map((m) => {
    const lose = m.winner === 'a' ? 'b' : 'a';
    const body = m.winner
      ? `<div class="row"><b class="won-${m.winner}">Pobedio ${SIDE[m.winner]}</b><span class="plus">±${m.delta}</span></div><p>${names(m, m.winner)}</p><p>protiv: ${names(m, lose)}</p>`
      : `<div class="row"><b>Poništen</b></div>${m.teams.a.length ? `<p>${names(m, 'a')} protiv: ${names(m, 'b')}</p>` : ''}`;
    const full = m.teams.b.length > 0 && m.teams.a.length === m.teams.b.length;
    const fix = !S.me?.admin || !full ? '' : fixing === m.id
      ? `<div class="row" style="justify-content:start">${btn(`result:${m.id}:a`, 'Radiant', { cls: 'a', confirm: true })}${btn(`result:${m.id}:b`, 'Dire', { cls: 'b', confirm: true })}${btn(`result:${m.id}:cancel`, 'Poništi', { confirm: true })}${btn('fix:', 'Odustani', { cls: 'quiet' })}</div>`
      : btn(`fix:${m.id}`, 'Ispravi rezultat', { cls: 'quiet' });
    return `<div class="game">${body}${fix}</div>`;
  }).join('');
  return `<h2>Poslednji mečevi</h2>${items || '<p class="note">Odigrani mečevi se pojavljuju ovde.</p>'}`;
}

const last = {};
function put(id, html) {
  if (last[id] === html) return;
  last[id] = html;
  const el = $(id);
  const act = el.contains(document.activeElement) ? document.activeElement.dataset.act : null;
  // Sačuvaj ono što se upravo kuca kad stigne novo stanje.
  const typed = [...el.querySelectorAll('input[id]')].map((i) => [i.id, i.value, i === document.activeElement, i.selectionStart]);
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
  put('top', top());
  put('stage', stage());
  put('ranking', ranking());
  put('history', history());
  tick();
}
function tick() {
  for (const el of document.querySelectorAll('[data-deadline]')) {
    el.textContent = Math.max(0, Math.ceil((el.dataset.deadline - Date.now() - offset) / 1000));
  }
}
setInterval(tick, 250);

// ---------- zvuk i obaveštenja ----------

let audio;
function beep(notes) {
  if (!audio) return;
  notes.forEach((f, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime + i * 0.18;
    o.frequency.value = f;
    o.type = 'triangle';
    g.gain.setValueAtTime(0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.4);
  });
}
function notify(text, notes) {
  beep(notes);
  if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(S.league, { body: text }); } catch { /* neki telefoni ne dozvoljavaju */ }
  }
}
function alerts() {
  const m = myMatch();
  const now = { id: m?.id, status: m?.status, turn: m?.status === 'draft' && m.captains[m.side] === S.me?.id };
  if (now.status === 'ready' && (before.status !== 'ready' || before.id !== now.id)) notify('Meč je spreman, prihvati.', [523, 659, 784, 1047]);
  if (now.turn && !before.turn) notify('Ti biraš.', [784, 1047]);
  if (now.status === 'lobby' && before.status !== 'lobby') notify('Timovi su složeni, uđi u lobby.', [659, 784]);
  const done = before.id && before.id !== now.id && S.history.find((x) => x.id === before.id);
  if (done?.winner) {
    const won = done.teams[done.winner].includes(S.me?.id);
    toast(`${won ? 'Pobeda! +' : 'Poraz. -'}${done.delta} MMR, sada imaš ${S.me?.mmr}.`);
  }
  before = now;
  const needsMe = (now.status === 'ready' && !m.accepted.includes(S.me.id)) || now.turn;
  document.title = needsMe ? (now.turn ? 'Ti biraš!' : 'Prihvati meč!') : S.matches.includes(m) ? S.league : `${S.queue.length}/${S.rules.size} ${S.league}`;
}

// ---------- klikovi ----------

document.addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled) return;
  const act = b.dataset.act;
  if ('confirm' in b.dataset && armed !== act) {
    armed = act;
    render();
    setTimeout(() => { if (armed === act) { armed = null; render(); } }, 4000);
    return;
  }
  armed = null;
  const [name, x, y] = act.split(':');
  if (name === 'join') {
    audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
    audio.resume();
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    await send('/api/queue/join');
  } else if (name === 'leave') await send('/api/queue/leave');
  else if (name === 'kick') await send('/api/admin/queue/remove', { player: x });
  else if (name === 'accept') await send(`/api/match/${x}/accept`);
  else if (name === 'pick') await send(`/api/match/${x}/pick`, { player: y });
  else if (name === 'vote') await send(`/api/match/${x}/vote`, { result: y });
  else if (name === 'invite') { if (await send(`/api/match/${x}/invite`)) toast('Poziv je poslat. Otvori Dotu.'); }
  else if (name === 'result') { await send(`/api/admin/match/${x}/result`, { result: y }); fixing = null; render(); }
  else if (name === 'fill') await send('/demo/fill');
  else if (name === 'fix') { fixing = Number(x) || null; render(); }
  else if (name === 'manage') { managing = x || null; if ($('reason')) $('reason').value = ''; render(); }
  else if (name === 'ban') { if (await send('/api/admin/ban', { player: x, hours: y, reason: $('reason')?.value ?? '' })) { toast(`${P(x).name}: ban je upisan.`); managing = null; render(); } }
  else if (name === 'unban') { if (await send('/api/admin/unban', { player: x })) { toast(`${P(x).name} ponovo može da igra.`); managing = null; render(); } }
  else if (name === 'watch') { watching = Number(x) || null; render(); }
  else if (name === 'logout') { if (await send('/api/logout')) location.reload(); }
});
document.addEventListener('submit', async (e) => {
  if (!e.target.matches('[data-form=code]')) return;
  e.preventDefault();
  await send('/api/join-code', { code: e.target.code.value });
});
if (new URLSearchParams(location.search).has('greska')) {
  toast('Steam prijava nije uspela. Pokušaj ponovo.');
  window.history.replaceState(null, '', '/');
}
