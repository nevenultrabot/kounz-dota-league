// Jednom prijavi Steam nalog za bota. Lozinka se nigde ne čuva, samo token u data/bot-token.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import SteamUser from 'steam-user';

let muted = false;
const out = new Writable({ write(chunk, enc, cb) { if (!muted) process.stdout.write(chunk, enc); cb(); } });
const rl = createInterface({ input: process.stdin, output: out, terminal: true });
const ask = (q, hidden = false) => new Promise((resolve) => {
  muted = false;
  rl.question(q, (a) => { if (hidden) process.stdout.write('\n'); muted = false; resolve(a.trim()); });
  muted = hidden;
});

console.log('Prijava bota. Koristi poseban Steam nalog, ne svoj glavni.\n');
const accountName = await ask('Korisničko ime: ');
const password = await ask('Lozinka (ne vidi se dok kucaš): ', true);

const steam = new SteamUser({ autoRelogin: false, dataDirectory: null });
steam.on('steamGuard', async (domain, submit, wrong) => {
  if (wrong) console.log('Taj kod nije prošao.');
  submit(await ask(domain ? `Kod koji je stigao na mejl (${domain}): ` : 'Kod iz Steam aplikacije: '));
});
steam.on('refreshToken', (token) => {
  mkdirSync('data', { recursive: true });
  writeFileSync('data/bot-token', token, { mode: 0o600 });
});
steam.on('error', (err) => { console.error(`Prijava nije uspela: ${err.message}`); process.exit(1); });
steam.on('loggedOn', async () => {
  try { await steam.requestFreeLicense([570]); } catch (err) { console.log(`Dota nije dodata na nalog (${err.message}). Ako je već tamo, sve je u redu.`); }
  console.log('Bot je prijavljen. Pokreni sajt sa "npm start".');
  steam.logOff();
  setTimeout(() => process.exit(0), 1500);
});
steam.logOn({ accountName, password });
