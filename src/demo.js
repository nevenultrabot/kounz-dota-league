// Demo: lažni igrači koji sami prihvataju, biraju i igraju. Ništa se ne čuva i ne treba Steam.
import { openDb } from './db.js';
import { League, PICK_ORDER } from './league.js';
import { createApp } from './app.js';

const NAMES = ['Ti', 'Miško', 'Bane Zver', 'Kvaka 22', 'Đole', 'Šone', 'Pudge iz kraja', 'Žika Pro', 'Laza', 'Neša Mid',
  'Gile', 'Čvarak', 'Support Dragan', 'Vuk', 'Rade Carry', 'Uroš', 'Boki', 'Jole', 'Smokva', 'Tetreb'];
const ids = NAMES.map((_, i) => String(76561198000000001n + BigInt(i)));
const ME = ids[0];
const port = Number(process.env.PORT) || 3000;
const speed = Number(process.env.DEMO_SPEED) || 1;

const db = openDb(':memory:');
const league = new League(db, { lobbyName: 'Demo liga', readySeconds: 60, pickSeconds: 45 });
ids.forEach((steamId, i) => league.upsertPlayer({ steamId, name: NAMES[i], approved: true }));
ids.forEach((id) => league.setMmr(id, 1500 + Math.floor(Math.random() * 5000)));

const later = (ms, fn) => setTimeout(() => { try { fn(); } catch { /* meč je u međuvremenu otišao dalje */ } }, ms / speed);
const pickRandom = (list) => list[Math.floor(Math.random() * list.length)];

// Nekoliko odigranih mečeva, da tabela nije prazna.
for (let i = 0; i < 14; i++) {
  for (const id of [...ids].sort(() => Math.random() - 0.5).slice(0, 10)) league.join(id);
  const m = [...league.matches.values()][0];
  for (const id of m.players) league.accept(m.id, id);
  for (const id of m.players) league.voteMode(m.id, id, pickRandom(['cd', 'sd', 'ap']));
  while (m.status === 'draft') league.pick(m.id, m.captains[PICK_ORDER[m.turn]], league.pool(m)[0]);
  league.setResult(m.id, pickRandom(['a', 'b']));
}

const bot = { online: true, invite() {} };
league.on('match-found', (m) => {
  for (const id of m.players) if (id !== ME) later(500 + Math.random() * 3000, () => league.accept(m.id, id));
});
league.on('teams-ready', (m) => {
  league.updateLobby(m.id, { mode: 'bot', note: 'Pozivi su poslati.' });
  const order = [...m.teams.a, ...m.teams.b].sort(() => Math.random() - 0.5);
  order.forEach((_, i) => later(1500 + i * 900, () => league.updateLobby(m.id, { joined: order.slice(0, i + 1) })));
  later(12_500, () => league.setLive(m.id));
  later(24_000, () => { if (league.matches.has(m.id)) league.setResult(m.id, pickRandom(['a', 'b'])); });
});
const thinking = new Set();
setInterval(() => {
  league.tick();
  for (const m of league.matches.values()) {
    if (m.status === 'vote' && !thinking.has(`${m.id}:glas`)) {
      thinking.add(`${m.id}:glas`);
      for (const id of m.players) if (id !== ME) later(1500 + Math.random() * 5000, () => league.voteMode(m.id, id, pickRandom(['cd', 'cd', 'sd', 'ap'])));
    }
    const captain = m.status === 'draft' && m.captains[PICK_ORDER[m.turn]];
    const key = `${m.id}:${m.turn}`;
    if (!captain || captain === ME || thinking.has(key)) continue;
    thinking.add(key);
    later(1800, () => league.pick(m.id, captain, league.pool(m)[0]));
  }
}, 300);

const app = createApp({
  db, league, bot,
  config: { baseUrl: `http://localhost:${port}`, leagueName: 'Demo liga', joinCode: '', admins: [ME], demo: true },
  extend(app, { signIn }) {
    app.get('/auth/steam', (req, res) => { signIn(res, ME); res.redirect('/'); });
    app.post('/demo/fill', (req, res) => {
      if (req.get('x-liga') !== '1') return res.sendStatus(403);
      const free = ids.filter((id) => id !== ME && !league.activeMatchOf(id) && !league.queue().includes(id)).sort(() => Math.random() - 0.5);
      free.slice(0, 9 - league.queue().filter((id) => id !== ME).length).forEach((id, i) => later(i * 350, () => league.join(id)));
      res.json({ ok: true });
    });
  },
});
app.listen(port, '127.0.0.1', () => console.log(`Demo radi na http://localhost:${port}`));
