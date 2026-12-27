// Pravi ključ za bota na tvom kompjuteru: otvori QR kod u browseru, skeniraš ga nalogom bota, ključ se kopira.
// Lozinka nije potrebna. Ključ se ne upisuje na disk, osim ako sistem nema kopiranje.
import { spawn, spawnSync } from 'node:child_process';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { EAuthTokenPlatformType, LoginSession } from 'steam-session';
import { renderSVG } from 'uqr';

const page = join(tmpdir(), 'kounzliga-bot-qr.html');
// Završna strana (`done`) se više ne osvežava, jer se fajl posle nje briše.
const show = (title, text, { svg = '', done = false } = {}) => writeFileSync(page, `<!doctype html><meta charset="utf-8">${done ? '' : '<meta http-equiv="refresh" content="2">'}<title>Kounzliga bot</title>
<style>body{margin:0;min-height:100vh;display:grid;place-content:center;justify-items:center;gap:18px;background:#07263c;color:#fff;font:18px/1.5 'Segoe UI',sans-serif;text-align:center}svg{width:320px;border-radius:24px}h1{margin:0}p{margin:0;color:#becfd7;max-width:440px}</style>
<h1>${title}</h1>${svg}<p>${text}</p>`);
const openPage = () => {
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', page]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [page]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => console.log(`Otvori u browseru: ${page}`)).unref();
};
function copy(text) {
  const cmd = { win32: 'clip', darwin: 'pbcopy' }[process.platform];
  if (cmd && spawnSync(cmd, { input: text }).status === 0) return true;
  return false;
}

let first = true;
async function attempt() {
  const session = new LoginSession(EAuthTokenPlatformType.SteamClient);
  session.loginTimeout = 180_000;
  session.on('remoteInteraction', () => {
    console.log('Kod je skeniran. Potvrdi prijavu na telefonu.');
    show('Kod je skeniran', 'Potvrdi prijavu na telefonu.');
  });
  session.on('timeout', () => { console.log('Kod je istekao, pravim nov.'); start(); });
  session.on('error', (err) => { console.error(`Steam nije prihvatio prijavu: ${err.message}`); show('Prijava nije uspela', `Steam kaže: ${err.message}. Zatvori crni prozor i pokreni ponovo.`, { done: true }); process.exitCode = 1; });
  session.on('authenticated', () => {
    const copied = copy(session.refreshToken);
    const file = resolve('kljuc-bota.txt');
    if (!copied) writeFileSync(file, session.refreshToken, { mode: 0o600 });
    const where = copied ? 'Ključ je kopiran.' : `Ključ je u fajlu ${file}. Obriši ga kad ga nalepiš.`;
    console.log(`\nPrijavljen je nalog ${session.accountName}. ${where}`);
    console.log('Na sajtu, kao admin, klikni "Uključi bota", nalepi sa Ctrl + V i klikni "Sačuvaj".');
    console.log('Ključ ne šalji nikome: ko ga ima, može da uđe na taj nalog.');
    show('Gotovo', `${where} Vrati se na sajt, klikni Uključi bota i nalepi ga sa Ctrl + V.`, { done: true });
    setTimeout(() => { rmSync(page, { force: true }); process.exit(0); }, 6000);
  });
  const { qrChallengeUrl } = await session.startWithQR();
  show('Skeniraj nalogom bota', 'Steam aplikacija na telefonu, prijavljena kao bot: Steam Guard, pa skeniranje QR koda.', { svg: renderSVG(qrChallengeUrl, { border: 2, blackColor: '#07263c', whiteColor: '#ffffff' }) });
  if (first) { openPage(); first = false; console.log('QR kod se otvorio u browseru. Skeniraj ga Steam aplikacijom, nalogom bota.'); }
}
function start() {
  attempt().catch((err) => { console.error(`Steam trenutno ne odgovara: ${err.message}`); process.exitCode = 1; });
}
start();
