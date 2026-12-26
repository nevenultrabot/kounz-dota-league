import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { openDb } from './db.js';
import { League } from './league.js';
import { createApp } from './app.js';
import { BotLogin } from './bot/bot-login.js';
import { DotaGC } from './bot/dota-gc.js';
import { LobbyBot } from './bot/lobby-bot.js';

const env = process.env;
const num = (name, fallback) => {
  const v = env[name]?.trim() ? Number(env[name]) : fallback;
  if (!Number.isFinite(v)) throw new Error(`${name} mora biti broj.`);
  return v;
};
const port = num('PORT', 3000);
// Test verzija kreće sa 2 igrača. Za pravu ligu postavi MATCH_SIZE=10.
const matchSize = num('MATCH_SIZE', 2);
// Na Railwayu se adresa sajta i trajni disk prepoznaju sami.
const railwayUrl = env.RAILWAY_PUBLIC_DOMAIN ? `https://${env.RAILWAY_PUBLIC_DOMAIN}` : '';
const dataDir = env.DATA_DIR || env.RAILWAY_VOLUME_MOUNT_PATH || 'data';
const config = {
  baseUrl: (env.BASE_URL || railwayUrl || `http://localhost:${port}`).replace(/\/+$/, ''),
  leagueName: env.LEAGUE_NAME || 'Kounzliga',
  joinCode: env.JOIN_CODE?.trim() || '',
  admins: (env.ADMIN_STEAM_IDS || '').split(/[\s,]+/).filter(Boolean),
};

// Test mečevi idu u svoju bazu, da prava liga krene od nule.
const db = openDb(join(dataDir, matchSize === 10 ? 'liga.db' : `test-${matchSize}.db`));
const league = new League(db, {
  matchSize,
  startMmr: num('START_MMR', 1000),
  readySeconds: num('READY_SECONDS', 60),
  voteSeconds: num('VOTE_SECONDS', 30),
  pickSeconds: num('PICK_SECONDS', 45),
  mmrMode: env.MMR_MODE === 'fiksno' ? 'fiksno' : 'prosek',
  lobbyName: config.leagueName,
});

const tokenPath = join(dataDir, 'bot-token');
// Na serveru token stiže kroz BOT_TOKEN. Upisuje se samo kad je nov, jer ga Steam kasnije sam obnavlja u fajlu.
if (env.BOT_TOKEN?.trim()) {
  const seedPath = join(dataDir, 'bot-token.pocetni');
  const seed = env.BOT_TOKEN.trim();
  mkdirSync(dataDir, { recursive: true });
  if (!existsSync(seedPath) || readFileSync(seedPath, 'utf8') !== seed) {
    writeFileSync(tokenPath, seed, { mode: 0o600 });
    writeFileSync(seedPath, seed, { mode: 0o600 });
  }
}
const gc = new DotaGC({ tokenPath });
const bot = new LobbyBot(league, gc, {
  region: num('DOTA_REGION', 9),
  gameMode: env.DOTA_GAME_MODE?.trim() ? num('DOTA_GAME_MODE') : null,
});
const botLogin = new BotLogin(gc, {
  // Ko igra ili je admin ne može da bude bot. Vraća ime takvog igrača.
  isPlayer: (id) => (config.admins.includes(id) || league.hasPlayed(id) ? league.player(id)?.name : null),
  onAccount: (id) => league.retire(id),
});
if (gc.hasToken) gc.connect();
else {
  console.log('Bot nije uključen. Admin ga uključuje na početnoj strani sajta.');
  botLogin.check().then((result) => console.log(result));
}

setInterval(() => league.tick(), 500);
createApp({ db, league, bot, botLogin, config }).listen(port, () => {
  console.log(`${config.leagueName} radi na ${config.baseUrl}, meč kreće sa ${matchSize} igrača`);
  if (env.RAILWAY_ENVIRONMENT_NAME && !env.RAILWAY_VOLUME_MOUNT_PATH) console.log('PAŽNJA: nema trajnog diska (volume), MMR se briše pri svakom novom postavljanju.');
  if (env.RAILWAY_ENVIRONMENT_NAME && !env.RAILWAY_PUBLIC_DOMAIN && !env.BASE_URL) console.log('PAŽNJA: sajt nema javnu adresu. Dodaj domen, pa ponovo pokreni postavljanje.');
  if (!config.admins.length) console.log('Nema admina: upiši svoj SteamID u ADMIN_STEAM_IDS.');
  if (!config.joinCode) console.log('JOIN_CODE je prazan: u ligu može da uđe svako ko otvori sajt.');
});
