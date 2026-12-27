import { EventEmitter } from 'node:events';
import { randomInt } from 'node:crypto';
import { saveMatchPlayers, transaction } from './db.js';
import { average, mmrChange } from './mmr.js';
import { balancedTeams } from './teams.js';

// Immortal draft: prvi bira 1, drugi 2, prvi 2, drugi 2, poslednji ide prvom.
// Manji test mečevi koriste početak istog redosleda.
export const PICK_ORDER = ['a', 'b', 'b', 'a', 'a', 'b', 'b', 'a'];
export const MATCH_SIZES = [2, 4, 6, 8, 10];
// Modovi za koje se glasa. Broj je oznaka moda u Doti.
export const MODES = {
  cd: { name: 'Captains Draft', dota: 16 },
  sd: { name: 'Single Draft', dota: 4 },
  ap: { name: 'All Pick', dota: 1 },
};
export const FOREVER = 253402300799000; // ban bez kraja
export const MAX_MMR = 20_000;
const RESTART_GRACE = 20_000;
const ACTIVE = ['ready', 'vote', 'draft', 'lobby', 'live'];

// Greška koju igrač sme da vidi.
export class RuleError extends Error {}

function checkMmr(value) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_MMR) throw new RuleError(`Upiši MMR kao broj od 1 do ${MAX_MMR}.`);
}

export class League extends EventEmitter {
  constructor(db, options = {}) {
    super();
    this.db = db;
    this.opt = {
      matchSize: 10, startMmr: 1000, readySeconds: 60, voteSeconds: 30, pickSeconds: 45, mmrMode: 'prosek',
      now: () => Date.now(), random: (n) => randomInt(n), ...options,
    };
    if (!MATCH_SIZES.includes(this.opt.matchSize)) throw new Error(`MATCH_SIZE mora biti jedan od: ${MATCH_SIZES.join(', ')}.`);
    this.matches = new Map();
    const rows = db.prepare(`SELECT * FROM matches WHERE status IN (${ACTIVE.map(() => '?').join()})`).all(...ACTIVE);
    for (const row of rows) {
      const m = this.#fromRow(row);
      // Dok se server restartovao niko nije mogao da klikne, pa svima daj još malo vremena.
      if (m.deadline) m.deadline = Math.max(m.deadline, this.opt.now() + RESTART_GRACE);
      this.matches.set(m.id, m);
    }
  }

  // ---------- igrači ----------

  player(id) {
    return this.db.prepare('SELECT * FROM players WHERE steam_id = ?').get(id);
  }

  upsertPlayer({ steamId, name, avatar = '', approved = false }) {
    this.db.prepare(`
      INSERT INTO players (steam_id, name, avatar, mmr, approved, created_at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (steam_id) DO UPDATE SET name = excluded.name, avatar = excluded.avatar,
        approved = MAX(approved, excluded.approved)
    `).run(steamId, name, avatar, this.opt.startMmr, approved ? 1 : 0, this.opt.now());
    this.#changed();
    return this.player(steamId);
  }

  approve(id) {
    this.db.prepare('UPDATE players SET approved = 1 WHERE steam_id = ?').run(id);
    this.#changed();
  }

  // ---------- prijavljen MMR ----------

  // Igrač kaže koliki mu je MMR. Dok admin ne potvrdi, igra sa početnim.
  claimMmr(id, value) {
    checkMmr(value);
    if (this.player(id).mmr_status === 'confirmed') throw new RuleError('Tvoj MMR je već potvrđen.');
    this.db.prepare("UPDATE players SET mmr_claim = ?, mmr_status = 'pending' WHERE steam_id = ?").run(value, id);
    this.#changed();
  }

  // Prijavljen MMR zamenjuje početni, a sve što je u međuvremenu dobijeno ili izgubljeno ostaje.
  // `value` je broj koji je admin video, da ne potvrdi nešto što je igrač upravo promenio.
  confirmMmr(id, value) {
    const p = this.player(id);
    if (p?.mmr_status !== 'pending' || p.mmr_claim !== value) throw new RuleError('Taj zahtev se u međuvremenu promenio. Pogledaj ponovo.');
    this.db.prepare("UPDATE players SET mmr = mmr + ?, mmr_status = 'confirmed' WHERE steam_id = ?").run(value - this.opt.startMmr, id);
    this.#changed();
  }

  // Admin sam upisuje koliko igrač sada ima. Važi kao potvrđeno, pa se igrač više ne pita.
  // U `mmr_claim` ide početni MMR koji uz dosadašnje mečeve daje taj broj, da poništavanje i dalje radi.
  setMmr(id, value) {
    checkMmr(value);
    const p = this.player(id);
    if (!p) throw new RuleError('Igrač ne postoji.');
    const start = p.mmr_status === 'confirmed' ? p.mmr_claim : this.opt.startMmr;
    this.db.prepare("UPDATE players SET mmr = ?, mmr_claim = ?, mmr_status = 'confirmed' WHERE steam_id = ?").run(value, start + value - p.mmr, id);
    this.#changed();
  }

  // Odbija zahtev ili poništava već datu potvrdu. Igrač posle može da upiše drugi broj.
  rejectMmr(id) {
    const p = this.player(id);
    if (!['pending', 'confirmed'].includes(p?.mmr_status)) throw new RuleError('Taj igrač nema prijavljen MMR.');
    const back = p.mmr_status === 'confirmed' ? p.mmr_claim - this.opt.startMmr : 0;
    this.db.prepare("UPDATE players SET mmr = mmr - ?, mmr_status = 'rejected' WHERE steam_id = ?").run(back, id);
    this.#changed();
  }

  // Banovan igrač ne može u red. Meč u kom već jeste završava normalno.
  ban(id, until, reason = '') {
    if (!this.player(id)) throw new RuleError('Igrač ne postoji.');
    if (!Number.isFinite(until) || until <= this.opt.now()) throw new RuleError('Izaberi koliko ban traje.');
    transaction(this.db, () => {
      this.db.prepare('UPDATE players SET banned_until = ?, ban_reason = ? WHERE steam_id = ?')
        .run(Math.min(until, FOREVER), reason.trim().slice(0, 120), id);
      this.db.prepare('DELETE FROM queue WHERE steam_id = ?').run(id);
    });
    this.#changed();
  }

  unban(id) {
    this.db.prepare("UPDATE players SET banned_until = NULL, ban_reason = '' WHERE steam_id = ?").run(id);
    this.#changed();
  }

  isBanned(id) {
    return (this.player(id)?.banned_until ?? 0) > this.opt.now();
  }

  // Da li je igrač ikad bio u meču, makar i poništenom.
  hasPlayed(id) {
    return !!this.db.prepare("SELECT 1 FROM matches, json_each(matches.state, '$.players') WHERE json_each.value = ? LIMIT 1").get(id);
  }

  // Nalog koji postaje bot više nije igrač.
  retire(id) {
    this.db.prepare('DELETE FROM queue WHERE steam_id = ?').run(id);
    this.db.prepare('UPDATE players SET approved = 0 WHERE steam_id = ?').run(id);
    this.#changed();
  }

  leaderboard() {
    return this.db.prepare('SELECT * FROM players WHERE approved = 1 ORDER BY mmr DESC, wins DESC, losses ASC, name').all();
  }

  // ---------- queue ----------

  queue() {
    return this.db.prepare('SELECT steam_id FROM queue ORDER BY position').all().map((r) => r.steam_id);
  }

  // Otkad igrač čeka, ili null ako nije u redu.
  queuedAt(id) {
    return this.db.prepare('SELECT joined_at FROM queue WHERE steam_id = ?').get(id)?.joined_at ?? null;
  }

  activeMatchOf(id) {
    for (const m of this.matches.values()) if (m.players.includes(id)) return m;
    return null;
  }

  join(id) {
    const p = this.player(id);
    if (!p?.approved) throw new RuleError('Prvo unesi kod lige.');
    if (this.isBanned(id)) throw new RuleError('Banovan si i trenutno ne možeš u red.');
    if (this.activeMatchOf(id)) throw new RuleError('Već si u meču.');
    this.db.prepare('INSERT OR IGNORE INTO queue SELECT ?, COALESCE(MAX(position), 0) + 1, ? FROM queue').run(id, this.opt.now());
    this.#fillMatches();
    this.#changed();
  }

  leave(id) {
    this.db.prepare('DELETE FROM queue WHERE steam_id = ?').run(id);
    this.#changed();
  }

  #fillMatches() {
    for (;;) {
      const group = this.queue().slice(0, this.opt.matchSize);
      if (group.length < this.opt.matchSize) return;
      const now = this.opt.now();
      const match = {
        players: group, accepted: [], captains: null, teams: { a: [], b: [] }, turn: 0,
        deadline: now + this.opt.readySeconds * 1000, lobby: null, votes: {}, modeVotes: {}, mode: null, modeTie: false,
        queuedAt: Object.fromEntries(group.map((id) => [id, this.queuedAt(id)])),
      };
      transaction(this.db, () => {
        const del = this.db.prepare('DELETE FROM queue WHERE steam_id = ?');
        for (const id of group) del.run(id);
        const { lastInsertRowid } = this.db.prepare('INSERT INTO matches (status, state, created_at) VALUES (?, ?, ?)')
          .run('ready', JSON.stringify(match), now);
        Object.assign(match, { id: Number(lastInsertRowid), status: 'ready', createdAt: now });
      });
      this.matches.set(match.id, match);
      this.emit('match-found', match);
      if (this.opt.readySeconds <= 0) this.#startVote(match);
    }
  }

  // ---------- ready check ----------

  accept(matchId, id) {
    const m = this.#active(matchId, 'ready');
    if (!m.players.includes(id)) throw new RuleError('Nisi u ovom meču.');
    if (!m.accepted.includes(id)) m.accepted.push(id);
    if (m.accepted.length === m.players.length) this.#startVote(m);
    else this.#save(m);
    this.#changed();
  }

  // Odbijanje odmah ruši meč. Ispada samo onaj ko je odbio: ostali su prihvatili ili još nisu stigli da kliknu.
  decline(matchId, id) {
    const m = this.#active(matchId, 'ready');
    if (!m.players.includes(id)) throw new RuleError('Nisi u ovom meču.');
    if (m.accepted.includes(id)) throw new RuleError('Već si prihvatio meč.');
    this.#readyFailed(m, m.players.filter((p) => p !== id));
    this.#changed();
  }

  // Igrači iz `keep` se vraćaju na početak reda, istim redosledom, a vreme čekanja im teče dalje.
  #readyFailed(m, keep) {
    const back = keep.filter((id) => !this.isBanned(id));
    transaction(this.db, () => {
      this.db.prepare('DELETE FROM matches WHERE id = ?').run(m.id);
      const { first } = this.db.prepare('SELECT COALESCE(MIN(position), 1) AS first FROM queue').get();
      const ins = this.db.prepare('INSERT OR IGNORE INTO queue VALUES (?, ?, ?)');
      back.forEach((id, i) => ins.run(id, first - back.length + i, m.queuedAt?.[id] ?? this.opt.now()));
    });
    this.matches.delete(m.id);
    this.#fillMatches();
  }

  // ---------- glasanje za mod ----------

  #startVote(m) {
    if (this.opt.voteSeconds <= 0) {
      m.mode = 'cd';
      this.#startDraft(m);
      return;
    }
    Object.assign(m, { status: 'vote', modeVotes: {}, deadline: this.opt.now() + this.opt.voteSeconds * 1000 });
    this.#save(m);
  }

  // Glas može da se promeni dok glasanje traje. Kad svi glasaju, ne čeka se kraj vremena.
  voteMode(matchId, id, mode) {
    const m = this.#active(matchId, 'vote');
    if (!m.players.includes(id)) throw new RuleError('Nisi u ovom meču.');
    if (!Object.hasOwn(MODES, mode)) throw new RuleError('Nepoznat mod.');
    m.modeVotes[id] = mode;
    if (Object.keys(m.modeVotes).length === m.players.length) this.#closeVote(m);
    else this.#save(m);
    this.#changed();
  }

  modeCounts(m) {
    const counts = Object.fromEntries(Object.keys(MODES).map((k) => [k, 0]));
    for (const v of Object.values(m.modeVotes ?? {})) counts[v]++;
    return counts;
  }

  // Najviše glasova pobeđuje, nerešeno rešava žreb. Ako niko ne glasa, igra se All Pick.
  #closeVote(m) {
    const counts = this.modeCounts(m);
    const top = Math.max(...Object.values(counts));
    const tied = Object.keys(counts).filter((k) => counts[k] === top);
    m.mode = top === 0 ? 'ap' : tied[this.opt.random(tied.length)];
    m.modeTie = top > 0 && tied.length > 1;
    if (m.mode === 'cd') this.#startDraft(m);
    else this.#shuffle(m);
  }

  #shuffle(m) {
    m.teams = balancedTeams(m.players.map((id) => ({ id, mmr: this.player(id).mmr })), this.opt.random);
    // Bez kapitena: najbolje rangiran iz svakog tima samo pravi lobby i potvrđuje rezultat.
    m.captains = { a: this.#byRank(m.teams.a)[0], b: this.#byRank(m.teams.b)[0] };
    this.#openLobby(m);
  }

  // ---------- draft ----------

  #byRank(ids) {
    // Najveći MMR prvi; kod istog MMR-a odlučuje slučaj.
    const list = ids.map((id) => ({ id, mmr: this.player(id).mmr }));
    for (let i = list.length - 1; i > 0; i--) {
      const j = this.opt.random(i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list.sort((x, y) => y.mmr - x.mmr).map((x) => x.id);
  }

  #startDraft(m) {
    const [a, b] = this.#byRank(m.players);
    Object.assign(m, {
      status: 'draft', captains: { a, b }, teams: { a: [a], b: [b] }, turn: 0,
      deadline: this.opt.now() + this.opt.pickSeconds * 1000,
    });
    if (this.pool(m).length) this.#save(m);
    else this.#openLobby(m); // jedan na jedan: nema koga da se bira
  }

  pool(m) {
    const taken = new Set([...m.teams.a, ...m.teams.b]);
    return m.players.filter((id) => !taken.has(id));
  }

  pick(matchId, captainId, playerId) {
    const m = this.#active(matchId, 'draft');
    const side = PICK_ORDER[m.turn];
    if (m.captains[side] !== captainId) throw new RuleError('Nisi ti na redu da biraš.');
    if (!this.pool(m).includes(playerId)) throw new RuleError('Taj igrač je već izabran.');
    this.#pick(m, playerId);
    this.#changed();
  }

  #pick(m, playerId) {
    m.teams[PICK_ORDER[m.turn++]].push(playerId);
    const rest = this.pool(m);
    if (rest.length === 1) m.teams[PICK_ORDER[m.turn++]].push(rest[0]);
    if (rest.length > 1) {
      m.deadline = this.opt.now() + this.opt.pickSeconds * 1000;
      this.#save(m);
      return;
    }
    this.#openLobby(m);
  }

  #openLobby(m) {
    m.status = 'lobby';
    m.deadline = null;
    m.lobby = {
      mode: 'manual', name: `${this.opt.lobbyName ?? 'Inhouse'} #${m.id}`,
      password: String(1000 + randomInt(9000)), joined: [], note: null,
    };
    this.#save(m);
    this.emit('teams-ready', m);
  }

  // ---------- lobby i rezultat ----------

  updateLobby(matchId, patch) {
    const m = this.matches.get(matchId);
    if (!m?.lobby) return;
    Object.assign(m.lobby, patch);
    this.#save(m);
    this.#changed();
  }

  setLive(matchId, dotaMatchId = null) {
    const m = this.matches.get(matchId);
    if (!m || !['lobby', 'live'].includes(m.status)) return;
    m.status = 'live';
    if (dotaMatchId) this.db.prepare('UPDATE matches SET dota_match_id = ? WHERE id = ?').run(dotaMatchId, m.id);
    this.#save(m);
    this.#changed();
  }

  vote(matchId, captainId, result) {
    const m = this.#active(matchId, 'lobby', 'live');
    if (!Object.values(m.captains).includes(captainId)) throw new RuleError('Rezultat potvrđuju kapiteni.');
    if (!['a', 'b', 'cancel'].includes(result)) throw new RuleError('Nepoznat rezultat.');
    if (result !== 'cancel' && m.lobby.mode === 'bot') throw new RuleError('Bot sam upisuje rezultat ovog meča.');
    m.votes[captainId] = result;
    const { a, b } = m.captains;
    if (m.votes[a] && m.votes[a] === m.votes[b]) {
      this.setResult(m.id, result);
      return;
    }
    this.#save(m);
    this.#changed();
  }

  // Upisuje rezultat ('a', 'b' ili 'cancel'). Radi i na završenom meču:
  // stara promena MMR-a se prvo poništi, pa se upiše nova.
  setResult(matchId, result) {
    if (!['a', 'b', 'cancel'].includes(result)) throw new RuleError('Nepoznat rezultat.');
    const row = this.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    if (!row) throw new RuleError('Meč ne postoji.');
    const m = this.matches.get(matchId) ?? this.#fromRow(row);
    if (result !== 'cancel' && m.teams.a.length + m.teams.b.length < m.players.length) {
      throw new RuleError('Timovi još nisu složeni.');
    }
    transaction(this.db, () => {
      if (row.winner) this.#applyDelta(m, row.winner, row.delta, -1);
      let delta = null;
      if (result !== 'cancel') {
        // Prosek se pamti pri prvom upisu, da kasnija ispravka računa isto.
        m.before ??= Object.fromEntries(m.players.map((id) => [id, this.player(id).mmr]));
        const avg = (side) => average(m.teams[side].map((id) => m.before[id]));
        m.avg = { a: avg('a'), b: avg('b') };
        const loser = result === 'a' ? 'b' : 'a';
        delta = mmrChange(m.avg[result], m.avg[loser], this.opt.mmrMode);
        this.#applyDelta(m, result, delta, 1);
      }
      saveMatchPlayers(this.db, m.id, m.teams, result === 'cancel' ? null : result, delta);
      m.status = result === 'cancel' ? 'cancelled' : 'finished';
      m.deadline = null;
      this.db.prepare('UPDATE matches SET status = ?, state = ?, winner = ?, delta = ?, finished_at = COALESCE(finished_at, ?) WHERE id = ?')
        .run(m.status, this.#toState(m), result === 'cancel' ? null : result, delta, this.opt.now(), m.id);
    });
    if (this.matches.delete(m.id)) this.emit('match-closed', m);
    this.#changed();
  }

  #applyDelta(m, winner, delta, sign) {
    const win = this.db.prepare('UPDATE players SET mmr = mmr + ?, wins = wins + ? WHERE steam_id = ?');
    const lose = this.db.prepare('UPDATE players SET mmr = mmr - ?, losses = losses + ? WHERE steam_id = ?');
    for (const id of m.teams[winner]) win.run(delta * sign, sign, id);
    for (const id of m.teams[winner === 'a' ? 'b' : 'a']) lose.run(delta * sign, sign, id);
  }

  history(limit = 10) {
    return this.db.prepare("SELECT * FROM matches WHERE status IN ('finished', 'cancelled') ORDER BY id DESC LIMIT ?")
      .all(limit).map((r) => this.#fromRow(r));
  }

  // Istorija jednog igrača: ishod, ko je igrao i promena MMR-a. `before` je broj meča za sledeću stranu.
  playerHistory(id, { before = Number.MAX_SAFE_INTEGER, limit = 20 } = {}) {
    const rows = this.db.prepare('SELECT * FROM match_players WHERE steam_id = ? AND match_id < ? ORDER BY match_id DESC LIMIT ?')
      .all(id, before, limit + 1);
    const members = this.db.prepare('SELECT mp.steam_id, mp.team, p.name FROM match_players mp JOIN players p USING (steam_id) WHERE match_id = ? ORDER BY mp.rowid');
    const page = rows.slice(0, limit);
    return {
      matches: page.map((r) => {
        const all = members.all(r.match_id).map((x) => ({ id: x.steam_id, name: x.name, team: x.team }));
        const pick = (own) => all.filter((x) => (x.team === r.team) === own).map(({ id: pid, name }) => ({ id: pid, name }));
        return { won: !!r.won, delta: r.delta, team: pick(true), opponents: pick(false) };
      }),
      next: rows.length > limit ? page.at(-1).match_id : null,
    };
  }

  // ---------- vreme ----------

  tick() {
    const now = this.opt.now();
    let dirty = this.db.prepare("UPDATE players SET banned_until = NULL, ban_reason = '' WHERE banned_until <= ?").run(now).changes > 0;
    for (const m of [...this.matches.values()]) {
      if (!m.deadline || now < m.deadline) continue;
      dirty = true;
      if (m.status === 'ready') this.#readyFailed(m, m.players.filter((id) => m.accepted.includes(id)));
      else if (m.status === 'vote') this.#closeVote(m);
      // Kapiten nije izabrao na vreme: uzima najboljeg slobodnog.
      else if (m.status === 'draft') this.#pick(m, this.#byRank(this.pool(m))[0]);
    }
    if (dirty) this.#changed();
  }

  // ---------- pomoćno ----------

  #active(matchId, ...statuses) {
    const m = this.matches.get(matchId);
    if (!m || !statuses.includes(m.status)) throw new RuleError('To više nije moguće, meč je otišao dalje.');
    return m;
  }

  #toState({ id, status, createdAt, finishedAt, winner, delta, dotaMatchId, ...state }) {
    return JSON.stringify(state);
  }

  #save(m) {
    this.db.prepare('UPDATE matches SET status = ?, state = ? WHERE id = ?').run(m.status, this.#toState(m), m.id);
  }

  #fromRow(r) {
    return {
      ...JSON.parse(r.state), id: r.id, status: r.status, winner: r.winner, delta: r.delta,
      dotaMatchId: r.dota_match_id, createdAt: r.created_at, finishedAt: r.finished_at,
    };
  }

  #changed() {
    this.emit('change');
  }
}
