// Zvuk, desktop obaveštenja i treptanje naslova. Podešavanja važe samo za ovaj browser.
const KEY = 'liga-zvuk';
export const settings = { volume: 70, muted: false };
try { Object.assign(settings, JSON.parse(localStorage.getItem(KEY))); } catch { /* privatni režim */ }
export function saveSettings(patch) {
  Object.assign(settings, patch);
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* privatni režim */ }
}

// ---------- zvuk ----------

let audio;
// Browser dozvoljava zvuk tek posle klika ili tastera na stranici.
const unlock = () => {
  audio ??= new (window.AudioContext ?? window.webkitAudioContext)();
  audio.resume();
};
for (const type of ['pointerdown', 'keydown']) document.addEventListener(type, unlock, { capture: true });
export const soundLocked = () => audio?.state !== 'running';

const TUNES = { ready: [523, 659, 784, 1047], turn: [784, 1047], step: [659, 784] };
export function play(tune) {
  if (settings.muted || !settings.volume || soundLocked()) return;
  TUNES[tune].forEach((f, i) => {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const t = audio.currentTime + i * 0.17;
    o.type = 'triangle';
    o.frequency.value = f;
    // Kvadrat jačine: klizač tako prati ono što uho čuje.
    g.gain.setValueAtTime(0.7 * (settings.volume / 100) ** 2, t);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.45);
    o.connect(g).connect(audio.destination);
    o.start(t);
    o.stop(t + 0.45);
  });
}

// ---------- desktop obaveštenja ----------

// 'granted', 'denied', 'default' ili 'none' kad ih browser nema (npr. iPhone Safari)
export const notifyState = () => ('Notification' in window ? Notification.permission : 'none');
export async function askNotify() {
  if (notifyState() === 'default') await Notification.requestPermission();
  return notifyState();
}
let shown;
function desktop(title, body) {
  if (notifyState() !== 'granted' || document.hasFocus()) return;
  try {
    shown?.close();
    shown = new Notification(title, { body, icon: '/icon.png', tag: 'liga', renotify: true, requireInteraction: true });
    shown.onclick = () => { window.focus(); shown?.close(); };
  } catch { /* neki telefoni to dozvoljavaju samo instaliranim aplikacijama */ }
}
const closeDesktop = () => { shown?.close(); shown = null; };

// ---------- naslov taba ----------

let baseTitle = document.title;
let urgentTitle = null;
let blink = false;
export function setTitle(text) { baseTitle = text; paintTitle(); }
const paintTitle = () => { document.title = urgentTitle && blink ? urgentTitle : baseTitle; };
setInterval(() => { blink = !blink; if (urgentTitle) paintTitle(); }, 900);

// ---------- šta se upravo desilo ----------

let before = {};
let loop;
export function react(S, match, toast) {
  const me = S.me?.id;
  const now = {
    id: match?.id, status: match?.status,
    waiting: match?.status === 'ready' && !match.accepted.includes(me),
    turn: match?.status === 'draft' && match.captains[match.side] === me,
    voting: match?.status === 'vote' && !match.myModeVote,
  };
  const entered = (status) => now.status === status && (before.status !== status || before.id !== now.id);

  if (entered('ready') && now.waiting) {
    play('ready');
    desktop('Meč je spreman', 'Prihvati ili odbij pre isteka vremena.');
    clearInterval(loop);
    loop = setInterval(() => play('ready'), 4000);
  }
  if (!now.waiting) { clearInterval(loop); if (before.waiting) closeDesktop(); }
  if (entered('vote')) { play('step'); desktop('Glasanje za mod', 'Izaberi mod igre.'); }
  if (now.turn && !before.turn) { play('turn'); desktop('Ti biraš', 'Izaberi igrača za svoj tim.'); }
  if (entered('lobby')) { play('step'); desktop('Timovi su složeni', 'Uđi u lobby u Doti.'); }

  if (before.status === 'ready' && !match && S.me) {
    toast(S.queue.includes(me) ? 'Meč nije prihvaćen od svih. Vraćen si na početak reda.' : 'Meč nije prihvaćen, ispao si iz reda.');
  }
  const done = before.id && before.id !== now.id && S.history.find((x) => x.id === before.id);
  if (done?.winner && S.me) {
    const won = done.teams[done.winner].includes(me);
    toast(`${won ? 'Pobeda! +' : 'Poraz. -'}${done.delta} MMR, sada imaš ${S.me.mmr}.`);
  }
  before = now;
  urgentTitle = now.waiting ? 'Prihvati meč!' : now.turn ? 'Ti biraš!' : now.voting ? 'Glasaj za mod!' : null;
  paintTitle();
}
