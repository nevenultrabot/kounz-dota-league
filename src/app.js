import express from 'express';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FOREVER, MODES, PICK_ORDER, RuleError, dotaMmr } from './league.js';
import { average, mmrChange } from './mmr.js';
import { fetchProfile, loginUrl, verifyLogin } from './steam-auth.js';

const SESSION_DAYS = 60;
const sha = (s) => createHash('sha256').update(s).digest('hex');
const same = (a, b) => timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));

export function createApp({ db, league, bot = null, botLogin = null, config, extend }) {
  const app = express();
  const secure = config.baseUrl.startsWith('https://');
  const isAdmin = (id) => config.admins.includes(id);
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.use((req, res, next) => {
    res.set({
      'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    next();
  });

  // ---------- sesije ----------

  const cookies = (req) => Object.fromEntries((req.headers.cookie ?? '').split(/;\s*/).filter(Boolean).map((c) => {
    const i = c.indexOf('=');
    return [c.slice(0, i), c.slice(i + 1)];
  }));
  const cookieOpts = { httpOnly: true, sameSite: 'lax', secure, path: '/' };

  function signIn(res, steamId) {
    const token = randomBytes(32).toString('hex');
    const ttl = SESSION_DAYS * 86_400_000;
    db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(sha(token), steamId, Date.now() + ttl);
    res.cookie('sesija', token, { ...cookieOpts, maxAge: ttl });
  }
  function userId(req) {
    const token = cookies(req).sesija;
    if (!token) return null;
    return db.prepare('SELECT steam_id FROM sessions WHERE token_hash = ? AND expires_at > ?').get(sha(token), Date.now())?.steam_id ?? null;
  }

  if (!config.demo) {
    app.get('/auth/steam', (req, res) => {
      const state = randomBytes(16).toString('hex');
      res.cookie('prijava', state, { ...cookieOpts, maxAge: 600_000 });
      res.redirect(loginUrl(config.baseUrl, state));
    });
    app.get('/auth/steam/return', async (req, res) => {
      const query = new URL(req.originalUrl, config.baseUrl).searchParams;
      const id = await verifyLogin(query, config.baseUrl, cookies(req).prijava).catch(() => null);
      res.clearCookie('prijava', cookieOpts);
      if (!id) return res.redirect('/?greska=prijava');
      const profile = await fetchProfile(id);
      const old = league.player(id);
      league.upsertPlayer({
        steamId: id,
        name: profile.name || old?.name || `Igrač ${id.slice(-4)}`,
        avatar: profile.avatar || old?.avatar || '',
        approved: !config.joinCode || isAdmin(id),
      });
      signIn(res, id);
      res.redirect('/');
    });
  }

  // ---------- stanje za ekran ----------

  const show = (p) => ({ id: p.steam_id, name: p.name, avatar: p.avatar, mmr: p.mmr, dota: dotaMmr(p), wins: p.wins, losses: p.losses, bannedUntil: p.banned_until ?? null });

  // Koliko nosi pobeda jednog, a koliko drugog tima.
  function stakes(m) {
    const avg = (side) => average(m.teams[side].map((id) => league.player(id).mmr));
    const [a, b] = [avg('a'), avg('b')];
    return { avgA: Math.round(a), avgB: Math.round(b), a: mmrChange(a, b, league.opt.mmrMode), b: mmrChange(b, a, league.opt.mmrMode) };
  }

  function common() {
    const players = {};
    const need = (id) => { players[id] ??= show(league.player(id)); return id; };
    const ranking = league.leaderboard().map((p) => { players[p.steam_id] = show(p); return p.steam_id; });
    const matches = [...league.matches.values()].map((m) => ({
      id: m.id, status: m.status, players: m.players.map(need), accepted: m.accepted, captains: m.captains,
      teams: m.teams, pool: m.status === 'draft' ? league.pool(m) : [], side: PICK_ORDER[m.turn] ?? null,
      picksLeft: PICK_ORDER[m.turn] === PICK_ORDER[m.turn + 1] ? 2 : 1,
      mode: m.mode ?? null, modeTie: !!m.modeTie, modeCounts: m.status === 'vote' ? league.modeCounts(m) : null,
      deadline: m.deadline, votes: m.votes, lobby: m.lobby, stakes: m.lobby ? stakes(m) : null,
    }));
    const history = league.history().map((m) => ({
      id: m.id, status: m.status, teams: { a: m.teams.a.map(need), b: m.teams.b.map(need) }, captains: m.captains,
      winner: m.winner, delta: m.delta, avg: m.avg ?? null, dotaMatchId: m.dotaMatchId, finishedAt: m.finishedAt,
    }));
    return {
      league: config.leagueName, demo: !!config.demo, botOnline: !!bot?.online,
      rules: { modes: Object.fromEntries(Object.entries(MODES).map(([k, v]) => [k, v.name])), size: league.opt.matchSize, startMmr: league.opt.startMmr, dynamic: league.opt.mmrMode !== 'fiksno' },
      players, ranking, queue: league.queue().map(need), matches, history,
    };
  }

  function personal(base, id) {
    const p = id && league.player(id);
    const admin = !!p && isAdmin(id);
    return {
      ...base,
      // Razlog bana vide samo admin i sam igrač.
      banReasons: Object.fromEntries((admin ? league.leaderboard() : p ? [p] : [])
        .filter((x) => x.banned_until && x.ban_reason).map((x) => [x.steam_id, x.ban_reason])),
      // Prijavljen Dota MMR vidi admin za sve, a igrač samo za sebe.
      claims: Object.fromEntries((admin ? league.leaderboard() : p ? [p] : [])
        .filter((x) => x.mmr_status).map((x) => [x.steam_id, { mmr: x.mmr_claim, status: x.mmr_status }])),
      now: Date.now(),
      queuedAt: id ? league.queuedAt(id) : null,
      bot: admin && botLogin ? botLogin.view : null,
      me: p ? { ...show(p), approved: !!p.approved, admin } : null,
      matches: base.matches.map((m) => ({
        ...m,
        myModeVote: league.matches.get(m.id)?.modeVotes?.[id] ?? null,
        // Šifru lobbyja vide samo igrači tog meča.
        lobby: m.lobby && !m.players.includes(id) && !admin ? { ...m.lobby, password: null } : m.lobby,
      })),
    };
  }

  const streams = new Set();
  let pending = null;
  const push = () => {
    pending ??= setTimeout(() => {
      pending = null;
      const base = common();
      for (const s of streams) s.res.write(`data: ${JSON.stringify(personal(base, s.id))}\n\n`);
    }, 40);
  };
  league.on('change', push);
  botLogin?.on('change', push);
  setInterval(() => { for (const s of streams) s.res.write(': ping\n\n'); }, 25_000).unref();

  app.get('/api/stream', (req, res) => {
    const s = { res, id: userId(req) };
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(`retry: 2000\ndata: ${JSON.stringify(personal(common(), s.id))}\n\n`);
    streams.add(s);
    req.on('close', () => streams.delete(s));
  });

  // Rezerva za slučaj da stream ne prolazi: isto stanje, na zahtev.
  app.get('/api/state', (req, res) => {
    res.set('Cache-Control', 'no-store').json(personal(common(), userId(req)));
  });

  app.get('/api/players/:id', (req, res) => {
    const p = league.player(req.params.id);
    if (!p?.approved) return res.status(404).json({ error: 'Taj igrač nije u ligi.' });
    const before = Number(req.query.before) || undefined;
    res.set('Cache-Control', 'no-store').json({ player: show(p), ...league.playerHistory(p.steam_id, { before }) });
  });

  // ---------- akcije ----------

  const tries = new Map();
  const action = (path, handler, { admin = false, approved = true } = {}) => {
    app.post(path, express.json({ limit: '4kb' }), (req, res) => {
      // Zaglavlje koje tuđ sajt ne može da pošalje u ime igrača.
      if (req.get('x-liga') !== '1') return res.status(403).json({ error: 'Zahtev nije sa ovog sajta.' });
      const id = userId(req);
      if (!id) return res.status(401).json({ error: 'Prijavi se preko Steama.' });
      if (admin && !isAdmin(id)) return res.status(403).json({ error: 'Ovo može samo admin.' });
      if (approved && !league.player(id).approved) return res.status(403).json({ error: 'Prvo unesi kod lige.' });
      try {
        handler(id, req.body ?? {}, Number(req.params.match), req, res);
        if (!res.headersSent) res.json({ ok: true });
      } catch (err) {
        if (err instanceof RuleError) return res.status(409).json({ error: err.message });
        console.error(err);
        res.status(500).json({ error: 'Greška na serveru. Pokušaj ponovo.' });
      }
    });
  };

  action('/api/join-code', (id, body) => {
    const t = tries.get(id) ?? { n: 0, until: 0 };
    if (t.until < Date.now()) Object.assign(t, { n: 0, until: Date.now() + 3_600_000 });
    if (++t.n > 10) throw new RuleError('Previše pokušaja. Probaj ponovo za sat vremena.');
    tries.set(id, t);
    if (config.joinCode && !same(String(body.code ?? '').trim(), config.joinCode)) throw new RuleError('Kod nije tačan. Traži ga od admina.');
    league.approve(id);
  }, { approved: false });
  action('/api/logout', (id, body, _, req, res) => {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(cookies(req).sesija));
    res.clearCookie('sesija', cookieOpts);
  }, { approved: false });
  action('/api/mmr', (id, body) => league.claimMmr(id, Number(body.mmr)));
  action('/api/admin/mmr/confirm', (id, body) => league.confirmMmr(String(body.player), Number(body.mmr)), { admin: true });
  action('/api/admin/mmr/set', (id, body) => league.setMmr(String(body.player), Number(body.mmr)), { admin: true });
  action('/api/admin/mmr/reject', (id, body) => league.rejectMmr(String(body.player)), { admin: true });
  action('/api/queue/join', (id) => league.join(id));
  action('/api/queue/leave', (id) => league.leave(id));
  action('/api/match/:match/accept', (id, body, match) => league.accept(match, id));
  action('/api/match/:match/decline', (id, body, match) => league.decline(match, id));
  action('/api/match/:match/mode', (id, body, match) => league.voteMode(match, id, String(body.mode)));
  action('/api/match/:match/pick', (id, body, match) => league.pick(match, id, String(body.player)));
  action('/api/match/:match/vote', (id, body, match) => league.vote(match, id, body.result));
  const invited = new Map();
  action('/api/match/:match/invite', (id, body, match) => {
    if (league.activeMatchOf(id)?.id !== match || !bot?.online) throw new RuleError('Bot trenutno ne može da pošalje poziv.');
    if (Date.now() - (invited.get(id) ?? 0) < 5000) throw new RuleError('Poziv je upravo poslat. Sačekaj par sekundi.');
    invited.set(id, Date.now());
    bot.invite(id);
  });
  action('/api/admin/match/:match/result', (id, body, match) => league.setResult(match, body.result), { admin: true });
  action('/api/admin/queue/remove', (id, body) => league.leave(String(body.player)), { admin: true });

  action('/api/match/:match/bot', (id, body, match) => {
    const m = league.matches.get(match);
    if (!m || !bot || !(m.players.includes(id) || isAdmin(id))) throw new RuleError('Bot ne može da preuzme ovaj meč.');
    bot.takeOver(m);
  });
  action('/api/admin/bot', (id, body) => botLogin.accept(String(body.token ?? '').trim()), { admin: true });
  action('/api/admin/ban', (id, body) => {
    const player = String(body.player);
    if (isAdmin(player)) throw new RuleError('Admin ne može da bude banovan.');
    const hours = Number(body.hours);
    if (body.hours !== 'zauvek' && !(hours > 0 && hours <= 24 * 365)) throw new RuleError('Izaberi koliko ban traje.');
    league.ban(player, body.hours === 'zauvek' ? FOREVER : Date.now() + hours * 3_600_000, String(body.reason ?? ''));
  }, { admin: true });
  action('/api/admin/unban', (id, body) => league.unban(String(body.player)), { admin: true });

  extend?.(app, { signIn, userId });
  // Stranice crta klijent, server za sve šalje isti HTML.
  const root = fileURLToPath(new URL('../public', import.meta.url));
  // Sličica za WhatsApp i Discord mora da ima punu adresu.
  const page = readFileSync(join(root, 'index.html'), 'utf8').replaceAll('%BASE_URL%', config.baseUrl);
  app.get(['/', '/index.html', '/leaderboard', '/players/:id'], (req, res) => res.set('Cache-Control', 'no-cache').type('html').send(page));
  app.use(express.static(root, { maxAge: 0 }));
  return app;
}
