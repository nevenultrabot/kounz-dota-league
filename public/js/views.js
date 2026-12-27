// Čiste funkcije: stanje ulazi, HTML izlazi. Ništa se ovde ne odlučuje niti šalje.
import { notifyState, settings } from './alerts.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const SIDE = { a: 'Radiant', b: 'Dire' };
const FOREVER = 253402300799000;
const COMPACT = 10;

let S;
let ui; // armed, fixing, managing, watching: šta je otvoreno na ovom ekranu
export function use(state, uiState) { S = state; ui = uiState; }

const P = (id) => S.players[id];
const now = () => Date.now() + ui.offset;
const when = (t) => new Date(t).toLocaleString('sr-Latn-RS', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const banned = (p) => p?.bannedUntil > now();
const banText = (p) => (p.bannedUntil >= FOREVER ? 'zauvek' : `do ${when(p.bannedUntil)}`);
const BANS = [[1, '1 sat'], [24, '1 dan'], [48, '2 dana'], [168, '7 dana'], ['zauvek', 'zauvek']];
export const myMatch = () => S.me && S.matches.find((m) => m.players.includes(S.me.id));

const face = (p, small = '') => (p.avatar
  ? `<img class="face ${small}" src="${esc(p.avatar)}" alt="">`
  : `<span class="face ${small}" aria-hidden="true">${esc([...p.name][0]?.toUpperCase())}</span>`);
const link = (p) => `<a href="/players/${esc(p.id)}">${esc(p.name)}</a>`;
// K sa dva kraka je i prvo slovo imena lige: dva tima, isto kao beli i svetloplavi tim u meču.
const LOGO = '<svg viewBox="14 13 38 38" aria-hidden="true"><path fill="#fff" d="M14 13h9v38h-9zM27 30.500 40.500 13H52L38.500 30.500z"/><path fill="#becfd7" d="M27 33.500h11.500L52 51H40.500z"/></svg>';
const btn = (act, label, { cls = '', confirm = false, disabled = false, pressed } = {}) => `<button type="button" class="btn ${cls}" data-act="${esc(act)}" ${confirm ? 'data-confirm' : ''} ${
  disabled ? 'disabled' : ''} ${pressed === undefined ? '' : `aria-pressed="${pressed}"`}>${confirm && ui.armed === act ? 'Klikni opet da potvrdiš' : label}</button>`;
const clock = (deadline) => `<div class="clock" data-deadline="${deadline}" role="timer" aria-live="off"></div>`;
const plural = (n) => (n === 1 ? 'igrač' : 'igrača');

const dota = (p) => p.dota ?? 'bez MMR-a'; // potvrđen Dota MMR

const seen = new Set();
function seat(id, { cls = '', sub, scope = '', remove = false } = {}) {
  if (!id) return '<li class="seat empty" aria-label="Slobodno mesto"></li>';
  const p = P(id);
  const key = `${scope}:${id}`;
  const fresh = seen.has(key) ? '' : 'just';
  seen.add(key);
  return `<li class="seat ${cls} ${fresh}">${face(p)}<span class="name">${esc(p.name)}</span><span class="sub">${sub ?? dota(p)}</span>
    ${remove ? `<button class="x" data-act="kick:${id}" aria-label="Izbaci ${esc(p.name)} iz reda">×</button>` : ''}</li>`;
}
const slots = (ids, size, opt) => `<ul class="seats ${size <= 5 ? 'few' : ''}" style="--n:${size}">${
  Array.from({ length: size }, (_, i) => seat(ids[i], ids[i] && opt(ids[i]))).join('')}</ul>`;
const head = (title, text, side = '') => `<div class="head">${title || text ? `<div>${title && `<h1>${title}</h1>`}${text && `<p>${text}</p>`}</div>` : ''}${side}</div>`;

// ---------- zaglavlje ----------

export function top(route) {
  const me = S.me;
  const nav = (href, label, on) => `<a href="${href}" ${on ? 'aria-current="page"' : ''}>${label}</a>`;
  return `<div class="wrap"><a class="brand" href="/" aria-label="${esc(S.league)}">${LOGO}${esc(S.league.replace(/^K/, ''))}</a>
    <nav>${nav('/', 'Queue', route.name === 'home')}${nav('/leaderboard', 'Tabela', route.name === 'leaderboard')}</nav>${waiting()}
    ${me ? `<div class="me"><a href="/players/${me.id}" aria-label="Moj profil" title="Moj profil" ${route.name === 'player' && route.id === me.id ? 'aria-current="page"' : ''}>${face(me, 's')}<b>${esc(me.name)}</b></a>${me.admin ? '<span class="badge">admin</span>' : ''}<span class="mmr">${me.mmr}</span>${btn('logout', 'Odjavi se', { cls: 'quiet' })}</div>` : ''}</div>`;
}

// Na svim stranicama: koliko njih je u redu i, ako si u redu, koliko dugo čekaš. Vreme upisuje main.js.
function waiting() {
  if (!S.queue.length || myMatch()) return '';
  const count = `${S.queue.length}/${S.rules.size}`;
  return `<a class="wait" href="/" aria-label="U redu: ${S.queue.length} od ${S.rules.size}" title="${S.queuedAt ? 'U redu si' : 'Čekaju meč'}"><b>${count}</b>${
    S.queuedAt ? `<span data-since="${S.queuedAt}" aria-hidden="true"><i></i><small></small></span>` : ''}</a>`;
}

export function notice(route, online) {
  if (!online) return '<p class="bar">Veza sa serverom je prekinuta. Pokušavam ponovo.</p>';
  const m = myMatch();
  return m && m.status !== 'ready' && route.name !== 'home' ? '<p class="bar">Imaš meč u toku. <a href="/">Vrati se na meč</a></p>' : '';
}

// ---------- prozor za prihvatanje ----------

export function readyDialog(m) {
  const ok = m.accepted.includes(S.me.id);
  return `<h1 id="ready-title">Meč je spreman</h1>
    <div class="clock" data-deadline="${m.deadline}" role="timer" aria-live="off"></div>
    <ul class="marks" aria-hidden="true">${m.players.map((_, i) => `<li class="${i < m.accepted.length ? 'on' : ''}"></li>`).join('')}</ul>
    <p>${ok ? 'Prihvatio si. ' : ''}Prihvatilo je ${m.accepted.length} od ${m.players.length}.</p>
    ${ok ? '' : `<div class="row">${btn(`accept:${m.id}`, 'Prihvati', { cls: 'main' })}${btn(`decline:${m.id}`, 'Odbij')}</div>
    <p class="note">Ako odbiješ ili ne klikneš na vreme, ispadaš iz reda.</p>`}`;
}

// ---------- Dota MMR ----------

const claimOf = (id) => S.claims[id] ?? { status: '' };
// Pitanje iskače samo dok igrač ne odgovori, i ne usred meča.
export const asksMmr = () => !!S.me?.approved && !myMatch() && ['', 'rejected'].includes(claimOf(S.me.id).status);
export const canClaim = () => !!S.me?.approved && !myMatch() && claimOf(S.me.id).status !== 'confirmed';

export function mmrDialog() {
  const c = claimOf(S.me.id);
  return `<h1 id="mmr-title">Koliki ti je Dota MMR?</h1>
    <p>${c.status === 'rejected' ? `Admin nije potvrdio ${c.mmr}. Upiši tačan broj.` : 'Po njemu se biraju kapiteni i dele timovi.'}</p>
    <form data-form="mmr"><input id="mmrvalue" inputmode="numeric" pattern="[0-9]{1,5}" maxlength="5" title="Samo broj, na primer 3200" placeholder="npr. 3200" aria-label="Tvoj Dota MMR" autocomplete="off" required>
    <div class="row"><button class="btn main">Pošalji</button>${btn('mmrlater', 'Kasnije')}</div></form>
    <p class="note">Važi kad ga admin potvrdi. MMR lige je odvojen i svima kreće sa ${S.rules.startMmr}.</p>`;
}

// Samo za admina: ko čeka potvrdu i koliko će mu posle toga biti.
export function claims() {
  if (!S.me?.admin) return '';
  const waiting = Object.entries(S.claims).filter(([, c]) => c.status === 'pending');
  if (!waiting.length) return '';
  return `<div class="claims"><h2>Dota MMR za potvrdu</h2>${waiting.map(([id, c]) => {
    const p = P(id);
    return `<div class="claim">${face(p, 's')}<div><b>${link(p)}</b> kaže da ima <b>${c.mmr}</b></div>
      <div class="row">${btn(`mmrok:${id}:${c.mmr}`, 'Potvrdi', { cls: 'yes' })}${btn(`mmrno:${id}`, 'Odbij')}</div></div>`;
  }).join('')}</div>`;
}

// ---------- početna: red i meč ----------

function queueStage() {
  const size = S.rules.size;
  const n = S.queue.length;
  const left = size - n;
  const me = S.me;
  const inQueue = me && S.queue.includes(me.id);
  let action = '';
  if (!me) action = `<a class="btn main" href="/auth/steam">${S.demo ? 'Uđi u demo' : 'Prijavi se preko Steama'}</a>`;
  else if (!me.approved) action = '<form class="join" data-form="code"><input name="code" id="code" placeholder="Kod lige" aria-label="Kod lige" autocomplete="off" required><button class="btn">Uđi u ligu</button></form>';
  else if (!banned(me)) action = `<div class="row">${S.demo && inQueue && left ? btn('fill', 'Dovedi ostale') : ''}${inQueue ? btn('leave', 'Izađi iz reda') : btn('join', 'Traži meč', { cls: 'main' })}</div>`;

  const title = banned(me) ? 'Banovan si' : n === 0 ? '' : `Fali još ${left} ${plural(left)}`;
  const reason = me && S.banReasons[me.id];
  const text = banned(me)
    ? `${me.bannedUntil >= FOREVER ? 'Ban je trajan, ne možeš u red.' : `Ban traje ${banText(me)}, dotle ne možeš u red.`}${reason ? ` Razlog: ${esc(reason)}` : ''}`
    : inQueue ? 'U redu si. Ostavi ovaj tab otvoren, javićemo ti kad se svi skupe.'
      : me && !me.approved ? 'Unesi kod koji ti je dao admin i možeš da igraš.' : '';
  return `${head(title, text, `<div class="action">${action}</div>`)}
    ${slots(S.queue, size, (id) => ({ scope: 'q', remove: me?.admin && id !== me.id }))}`;
}

function readyStage(m) {
  return `${head('Čeka se da svi prihvate', `Prihvatilo je ${m.accepted.length} od ${m.players.length}.`, clock(m.deadline))}
    ${slots(m.players, m.players.length, (id) => {
    const ok = m.accepted.includes(id);
    return { scope: 'q', cls: ok ? '' : 'dim', sub: ok ? 'spreman' : 'čeka se' };
  })}`;
}

function voteStage(m, mine) {
  const total = Object.values(m.modeCounts).reduce((a, b) => a + b, 0);
  const how = { cd: 'Kapiteni biraju timove', sd: 'Ravnopravni timovi, žrebom', ap: 'Ravnopravni timovi, žrebom' };
  return `${head('Koji mod igrate?', `Glasalo je ${total} od ${m.players.length}. Nerešeno rešava žreb.`, clock(m.deadline))}
    <div class="modes">${Object.entries(S.rules.modes).map(([k, name]) => {
    const n = m.modeCounts[k];
    const inside = `<b>${name}</b><span>${how[k]}</span><strong>${n}</strong><i style="width:${(100 * n) / m.players.length}%"></i>`;
    return mine ? `<button data-act="mode:${m.id}:${k}" aria-pressed="${m.myModeVote === k}" aria-label="${name}, glasova: ${n}">${inside}</button>` : `<div>${inside}</div>`;
  }).join('')}</div>
    ${slots(m.players, m.players.length, () => ({ scope: 'q' }))}`;
}

function teams(m, opt) {
  const side = (s) => `<div class="side ${s}"><div class="side-head"><h2>${SIDE[s]}</h2><span>${m.stakes ? `pobeda nosi +${m.stakes[s]}` : ''}</span></div>
    ${slots(m.teams[s], m.players.length / 2, (id) => ({ scope: `m${m.id}`, ...opt(id, s) }))}</div>`;
  return `<div class="teams">${side('a')}${side('b')}</div>`;
}
const isDraft = (m) => (m.mode ?? 'cd') === 'cd';
const leaderSub = (m, id, s) => (id === m.captains[s] ? `${isDraft(m) ? 'kapiten' : 'predstavnik'}<br>${dota(P(id))}` : undefined);
const tie = (m) => (m.modeTie ? ` Glasanje je bilo nerešeno, žreb je odlučio.` : '');

function draftStage(m) {
  const captain = m.captains[m.side];
  const mine = S.me?.id === captain;
  return `${head(mine ? 'Ti biraš' : `Bira ${esc(P(captain).name)}`,
    `${SIDE[m.side]} sada uzima ${m.picksLeft === 2 ? 'dva igrača' : 'jednog igrača'}. Ako vreme istekne, ide igrač sa najvećim Dota MMR-om.${tie(m)}`, clock(m.deadline))}
    ${teams(m, (id, s) => ({ sub: leaderSub(m, id, s) }))}
    <div class="pool"><h2>Slobodni igrači</h2><ul>${[...m.pool].sort((x, y) => (P(y).dota ?? 0) - (P(x).dota ?? 0)).map((id) => {
    const p = P(id);
    const inside = `${face(p, 's')}<span class="name">${esc(p.name)}</span><span>${p.dota ?? '?'}</span>`;
    return `<li>${mine ? `<button class="p" data-act="pick:${m.id}:${id}" aria-label="Izaberi ${esc(p.name)}, ${dota(p)}">${inside}</button>` : `<div class="p">${inside}</div>`}</li>`;
  }).join('')}</ul></div>`;
}

function lobbyStage(m, mine) {
  const L = m.lobby;
  const isBot = L.mode === 'bot';
  const live = m.status === 'live';
  const leader = mine && Object.values(m.captains).includes(S.me.id);
  const both = isDraft(m) ? 'oba kapitena' : 'oba predstavnika';
  const vote = leader && m.votes[S.me.id];
  const joined = new Set(L.joined);
  const host = esc(P(m.captains.a).name);
  const mode = S.rules.modes[m.mode ?? 'cd'];
  const title = live ? 'Igra je u toku' : isBot ? 'Uđi u lobby' : 'Timovi su spremni';
  const text = live && isBot ? 'Kad se igra završi, rezultat i MMR lige se upisuju sami.'
    : isBot ? `Dota mora da bude upaljena, u glavnom meniju. Prihvati poziv i sedi u svoj tim. Ušlo ${joined.size} od ${m.players.length}. Igra kreće kad svi sednu.`
      : `${host} pravi lobby u Doti sa ovim imenom i šifrom, ostali ulaze. Posle igre ${both} potvrde ko je pobedio.`;
  return `${head(title, text)}
    ${teams(m, (id, s) => ({
    cls: isBot && !live && !joined.has(id) ? 'dim' : '',
    sub: isBot && !live ? (joined.has(id) ? 'u lobbyju' : 'čeka se') : leaderSub(m, id, s),
  }))}
    <div class="lobby">
      ${L.note || m.modeTie ? `<p class="note">${esc(L.note ?? '')}${tie(m)}</p>` : ''}
      <dl><div><dt>Mod</dt><dd>${mode}</dd></div>${L.password && !(live && isBot) ? `<div><dt>Ime lobbyja</dt><dd>${esc(L.name)}</dd></div><div><dt>Šifra</dt><dd>${esc(L.password)}</dd></div>` : ''}</dl>
      <div class="row">
        ${mine && !live ? '<a class="btn" href="steam://run/570">Pokreni Dotu</a>' : ''}
        ${(mine || S.me?.admin) && !isBot && !live && S.botOnline ? btn(`host:${m.id}`, 'Neka bot napravi lobby') : ''}
        ${mine && isBot && !live ? btn(`invite:${m.id}`, 'Pošalji mi poziv ponovo') : ''}
        ${leader && !isBot ? btn(`vote:${m.id}:a`, 'Pobedio Radiant', { cls: 'a', pressed: vote === 'a' }) + btn(`vote:${m.id}:b`, 'Pobedio Dire', { cls: 'b', pressed: vote === 'b' }) : ''}
        ${leader ? btn(`vote:${m.id}:cancel`, 'Poništi meč', { cls: 'quiet', confirm: true, pressed: vote === 'cancel' }) : ''}
      </div>
      ${resultVotes(m)}
      ${mine && !isBot ? `<details><summary>Kako se pravi lobby u Doti</summary><ol>
        <li>${host}: u glavnom meniju klikni Play Dota, pa Custom Lobbies, pa Create.</li>
        <li>Otvori podešavanja lobbyja (Edit) i upiši ime i šifru odavde. Izaberi server Austria i mod ${mode}.</li>
        <li>Ostali: na istom mestu klikni Browse i uđi sa šifrom, ili prihvati poziv prijatelja.</li>
        <li>Svako sedne u svoj tim, a ${host} klikne Start Game.</li></ol></details>` : ''}
    </div>`;
}
function resultVotes(m) {
  const votes = Object.entries(m.votes);
  if (!votes.length) return '';
  const word = { a: 'pobedio Radiant', b: 'pobedio Dire', cancel: 'meč se poništava' };
  return `<p class="note">${votes.map(([id, v]) => `${esc(P(id).name)} kaže: ${word[v]}.`).join(' ')} ${
    votes.length === 2 ? 'Ne slažu se, neka jedan promeni ili neka odluči admin.' : 'Čeka se drugi tim.'}</p>`;
}
const adminBar = (m) => (S.me?.admin ? `<div class="lobby"><div class="row"><span class="note">Admin</span>
  ${m.lobby ? btn(`result:${m.id}:a`, 'Upiši pobedu Radianta', { confirm: true }) + btn(`result:${m.id}:b`, 'Upiši pobedu Direa', { confirm: true }) : ''}
  ${btn(`result:${m.id}:cancel`, 'Poništi meč', { confirm: true })}</div></div>` : '');

const shownMatch = () => myMatch() || S.matches.find((m) => m.id === ui.watching);
export const inMatch = () => !!shownMatch() && shownMatch().status !== 'ready';

export function stage() {
  const mine = myMatch();
  const main = shownMatch();
  const watched = !mine && main;
  const status = { ready: 'čeka se da svi prihvate', vote: 'glasa se za mod', draft: 'draft je u toku', lobby: 'ulaze u lobby', live: 'igra je u toku' };
  const draw = { ready: readyStage, vote: voteStage, draft: draftStage, lobby: lobbyStage, live: lobbyStage };
  const others = S.matches.filter((m) => m !== main);
  const list = others.length || watched || (main && S.queue.length) ? `<div class="others">
    ${watched ? `<div class="row">${btn('watch:', 'Nazad na red')}</div>` : ''}
    ${others.map((m) => `<div class="row"><b>Meč ${m.id}</b><span>${status[m.status]}</span>${mine ? '' : btn(`watch:${m.id}`, 'Pogledaj', { cls: 'quiet' })}</div>`).join('')}
    ${main && S.queue.length ? `<div>U redu za sledeći meč: ${S.queue.length} od ${S.rules.size}</div>` : ''}</div>` : '';
  return (main ? draw[main.status](main, main === mine) + adminBar(main) : queueStage()) + list;
}

// Samo za admina: bot dobija nalog ključem napravljenim na adminovom kompjuteru.
export function botPanel() {
  const b = S.bot;
  if (!b) return '';
  const line = {
    none: 'Bot nije uključen, pa lobby pravite sami.',
    connecting: 'Bot ima nalog i povezuje se sa Dotom.',
    online: 'Bot radi. Sam pravi lobby, šalje pozive i upisuje rezultat.',
  }[b.state];
  return `<div class="bot"><div class="row"><b>Dota bot</b><span class="note">${line}</span>
    ${ui.botForm ? btn('botform', 'Odustani', { cls: 'quiet' }) : btn('botform', b.state === 'none' ? 'Uključi bota' : 'Promeni nalog bota', { cls: b.state === 'none' ? '' : 'quiet' })}</div>
    ${b.problem ? `<p class="note">${esc(b.problem)}</p>` : ''}
    ${ui.botForm ? `<form class="join" data-form="bot"><input type="password" id="bottoken" placeholder="Nalepi ključ bota" aria-label="Ključ bota" autocomplete="off" required><button class="btn">Sačuvaj</button></form>
    <p class="note">Ključ praviš na svom kompjuteru: u folderu projekta dvaput klikni Ukljuci-bota i skeniraj kod nalogom bota. Kopira se sam.</p>` : ''}</div>`;
}

export function soundSettings() {
  if (!S.me) return '';
  const state = notifyState();
  const desk = {
    granted: '<span class="note">Obaveštenja na ekranu su uključena.</span>',
    default: btn('notify', 'Uključi obaveštenja na ekranu'),
    denied: '<span class="note">Obaveštenja na ekranu su blokirana u browseru. Klikni na ikonicu levo od adrese sajta i dozvoli ih. Dotle te zovu zvuk i naslov taba.</span>',
    none: '<span class="note">Ovaj browser nema obaveštenja na ekranu, pa te zovu zvuk i naslov taba.</span>',
  }[state];
  return `<div class="sound"><label for="volume">Jačina zvuka</label>
    <input type="range" id="volume" min="0" max="100" step="5" value="${settings.volume}" ${settings.muted ? 'disabled' : ''}>
    ${btn('mute', settings.muted ? 'Uključi zvuk' : 'Isključi zvuk')}${settings.muted ? '' : btn('test', 'Probaj zvuk', { cls: 'quiet' })}${desk}</div>`;
}

// ---------- tabela ----------

// Admin upisuje koliko igrač sada ima, bez čekanja da ga igrač prijavi.
function mmrTools(id, p) {
  return `<form class="join" data-form="setmmr" data-player="${esc(id)}"><input id="setmmr-${esc(id)}" inputmode="numeric" pattern="[0-9]{1,5}" maxlength="5" title="Samo broj, na primer 3200" placeholder="Dota MMR${p.dota ? ` (sada ${p.dota})` : ''}" aria-label="Dota MMR za ${esc(p.name)}" autocomplete="off" required><button class="btn">Sačuvaj MMR</button>
    ${claimOf(id).status === 'confirmed' ? btn(`mmrno:${id}`, 'Poništi', { cls: 'quiet', confirm: true }) : ''}</form>`;
}

function banTools(id, p) {
  const reason = S.banReasons[id];
  return `${banned(p) ? `<p class="note">Banovan ${banText(p)}.${reason ? ` Razlog: ${esc(reason)}` : ''}</p>` : ''}
    <input id="reason" maxlength="120" placeholder="Razlog bana (nije obavezan)" aria-label="Razlog bana" autocomplete="off">
    <div class="row">${BANS.map(([h, label]) => btn(`ban:${id}:${h}`, `Ban ${label}`, { confirm: true })).join('')}
    ${banned(p) ? btn(`unban:${id}`, 'Skini ban') : ''}</div>`;
}

export const rankingHead = () => head('Tabela', `MMR lige svima kreće sa ${S.rules.startMmr} i menja se posle svakog meča. Po Dota MMR-u se biraju kapiteni i dele timovi.`);

// Jedna tabela za obe strane: početna prikazuje prvih deset i tebe, /leaderboard sve.
export function ranking(compact) {
  const all = S.ranking.map((id, i) => ({ id, place: i + 1 }));
  const list = compact ? all.filter((r) => r.place <= COMPACT || r.id === S.me?.id) : all;
  const rows = list.map(({ id, place }) => {
    const p = P(id);
    const tools = S.me?.admin;
    const open = ui.managing === id;
    const games = p.wins + p.losses;
    return `<tr class="${id === S.me?.id ? 'mine' : ''}"><td class="n">${place}</td>
      <td><div class="who">${face(p, 's')}<span>${link(p)}${banned(p) ? `<small>ban ${banText(p)}</small>` : ''}</span>${
  tools ? btn(open ? 'manage:' : `manage:${id}`, open ? 'Zatvori' : 'Upravljaj', { cls: 'quiet' }) : ''}</div>${tools && open ? `<div class="manage">${mmrTools(id, p)}${id === S.me.id ? '' : banTools(id, p)}</div>` : ''}</td>
      <td class="n">${p.wins}</td><td class="n">${p.losses}</td>${compact ? '' : `<td class="n wide">${p.dota ?? ''}</td><td class="n wide">${games ? `${Math.round((100 * p.wins) / games)}%` : ''}</td>`}<td class="n mmr">${p.mmr}</td></tr>`;
  }).join('');
  const title = compact ? '<h2>Tabela</h2>' : '';
  if (!rows) return `${title}<p class="note">Još nema igrača. Prvi koji se prijavi vodi ligu.</p>`;
  return `${title}<table><thead><tr><th class="n">#</th><th>Igrač</th><th class="n">Pobede</th><th class="n">Porazi</th>${
    compact ? '' : '<th class="n wide">Dota MMR</th><th class="n wide">Uspešnost</th>'}<th class="n">MMR lige</th></tr></thead><tbody>${rows}</tbody></table>
    ${compact && all.length > COMPACT ? '<p class="more"><a href="/leaderboard">Cela tabela</a></p>' : ''}`;
}

// ---------- istorija ----------

export function history() {
  const names = (m, s) => m.teams[s].map((id) => link(P(id))).join(', ');
  const items = S.history.map((m) => {
    const body = m.winner
      ? `<div class="row"><b class="won-${m.winner}">Pobedio ${SIDE[m.winner]}</b><span class="plus">±${m.delta}</span></div><p>${names(m, m.winner)}</p><p>protiv: ${names(m, m.winner === 'a' ? 'b' : 'a')}</p>`
      : `<div class="row"><b>Poništen</b></div>${m.teams.b.length ? `<p>${names(m, 'a')} protiv: ${names(m, 'b')}</p>` : ''}`;
    const full = m.teams.b.length > 0 && m.teams.a.length === m.teams.b.length;
    const fix = !S.me?.admin || !full ? '' : ui.fixing === m.id
      ? `<div class="row left">${btn(`result:${m.id}:a`, 'Radiant', { confirm: true })}${btn(`result:${m.id}:b`, 'Dire', { confirm: true })}${btn(`result:${m.id}:cancel`, 'Poništi', { confirm: true })}${btn('fix:', 'Odustani', { cls: 'quiet' })}</div>`
      : btn(`fix:${m.id}`, 'Ispravi rezultat', { cls: 'quiet' });
    return `<div class="game">${body}${fix}</div>`;
  }).join('');
  return `<h2>Poslednji mečevi</h2>${items || '<p class="note">Odigrani mečevi se pojavljuju ovde.</p>'}`;
}

function ownClaim() {
  const c = claimOf(S.me.id);
  return `<div class="row own">${c.status === 'pending' ? `<span class="note">Prijavio si ${c.mmr} Dota MMR, čeka se admin.</span>${btn('mmropen', 'Promeni')}` : btn('mmropen', 'Upiši svoj Dota MMR')}</div>`;
}

export function profileHead(data) {
  if (data.error) return head('Nema tog profila', esc(data.error), '<a class="btn" href="/leaderboard">Otvori tabelu</a>');
  if (!data.player) return '<p class="note">Učitavam profil…</p>';
  const p = P(data.player.id) ?? data.player;
  const games = p.wins + p.losses;
  return `<div class="person">${face(p, 'l')}<div><div class="row"><h1>${esc(p.name)}</h1><a class="steam" href="https://steamcommunity.com/profiles/${esc(p.id)}" target="_blank" rel="noopener" aria-label="Steam profil" title="Steam profil"></a></div>
    <p>${S.ranking.indexOf(p.id) + 1}. mesto, ${p.mmr} MMR lige${p.dota ? `, ${p.dota} Dota MMR` : ''}. ${games ? `Pobede: ${p.wins}, porazi: ${p.losses}.` : 'Još nije igrao.'}${banned(p) ? ` Ban ${banText(p)}.` : ''}</p>${p.id === S.me?.id && canClaim() ? ownClaim() : ''}</div></div>`;
}

export function profile(data) {
  if (data.error || !data.player) return '';
  const { id } = data.player;
  const p = P(id) ?? data.player;
  const names = (list) => list.map(link).join(', ');
  const bans = id === S.me?.id ? '' : ui.managing === id ? banTools(id, p) + btn('manage:', 'Zatvori', { cls: 'quiet' }) : btn(`manage:${id}`, 'Banovanje', { cls: 'quiet' });
  return `${S.me?.admin ? `<div class="tools manage"><h2>Uredi igrača</h2>${mmrTools(id, p)}<div class="bans">${bans}</div></div>` : ''}
    <h2>Istorija mečeva</h2>
    ${data.matches.length ? `<ol class="log">${data.matches.map((m) => `<li class="${m.won ? 'w' : 'l'}"><b>${m.won ? 'Pobeda' : 'Poraz'}</b>
      <div><p>${names(m.team)}</p><p>protiv: ${names(m.opponents)}</p></div>
      <strong>${m.delta > 0 ? '+' : ''}${m.delta}</strong></li>`).join('')}</ol>${data.next ? btn('more', 'Prikaži starije') : ''}`
    : '<p class="note">Mečevi se pojavljuju ovde čim se upiše prvi rezultat.</p>'}`;
}
