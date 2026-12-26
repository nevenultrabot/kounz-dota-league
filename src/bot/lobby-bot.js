// Vodi jedan meč kroz Dotu: napravi lobby, pozove desetoricu, proveri timove, pokrene igru i upiše rezultat.
// Kad god nešto zapne, meč se prebaci na ručni način i kapiteni ga završe sami.
import { MODES, RuleError } from '../league.js';
import { LOBBY_STATE, OUTCOME, TEAM } from './dota-gc.js';

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

export class LobbyBot {
  constructor(league, gc, { region = 9, gameMode = null, pace = 1000, log = console.log } = {}) {
    Object.assign(this, { league, gc, region, gameMode, pace, log });
    this.matchId = null;
    this.launchedAt = 0;
    league.on('teams-ready', (m) => this.host(m));
    league.on('match-closed', (m) => { if (m.id === this.matchId) this.#release(); });
    gc.on('lobby', (lobby) => this.#onLobby(lobby));
    gc.on('lobby-gone', () => this.#onGone());
    gc.on('ready', () => this.#resume());
    gc.on('offline', () => this.#onOffline());
  }

  get online() {
    return this.gc.ready;
  }

  get match() {
    return this.league.matches.get(this.matchId) ?? null;
  }

  async host(match) {
    if (!this.gc.ready || this.matchId) {
      const why = this.matchId ? 'Bot već vodi drugi meč' : 'Bot trenutno nije povezan';
      this.league.updateLobby(match.id, { mode: 'manual', note: `${why}, pa lobby pravi kapiten.` });
      return;
    }
    this.matchId = match.id;
    match.votes = {};
    this.hosted = false;
    this.launchedAt = 0;
    this.league.updateLobby(match.id, { mode: 'bot', note: 'Bot pravi lobby.' });
    this.gc.leave();
    await wait(this.pace);
    if (this.matchId !== match.id) return;
    this.gc.createLobby({ name: match.lobby.name, password: match.lobby.password, region: this.region, gameMode: this.gameMode ?? MODES[match.mode ?? 'cd'].dota });
    for (let i = 0; i < 15 && !this.hosted; i++) await wait(this.pace);
    if (this.matchId === match.id && !this.hosted) this.#toManual('Bot nije uspeo da napravi lobby, pa ga pravi kapiten.');
  }

  // Meč koji je krenuo ručno, jer bot tada nije radio, može naknadno da preuzme bot.
  takeOver(match) {
    if (!this.gc.ready) throw new RuleError('Bot trenutno nije povezan.');
    if (this.matchId) throw new RuleError('Bot već vodi drugi meč.');
    if (match.status !== 'lobby' || match.lobby.mode !== 'manual') throw new RuleError('Bot više ne može da preuzme ovaj meč.');
    this.host(match);
  }

  invite(steamId) {
    if (this.match && this.hosted) this.gc.invite(steamId);
  }

  #onLobby(lobby) {
    const m = this.match;
    if (!m || lobby.game_name !== m.lobby.name) return;
    if (!this.hosted) {
      this.hosted = true;
      if (lobby.state === LOBBY_STATE.UI) {
        this.gc.moveSelfToPool();
        for (const id of m.players) this.gc.invite(id);
        this.league.updateLobby(m.id, { note: 'Pozivi su poslati.' });
        this.#remind(m.id, 5);
      }
    }
    if (lobby.match_outcome || lobby.state === LOBBY_STATE.POSTGAME) return this.#onResult(m, lobby);
    if (lobby.state === LOBBY_STATE.UI) return this.#onWaiting(m, lobby);
    if (m.status !== 'live' || (lobby.match_id !== '0' && m.dotaMatchId !== lobby.match_id)) {
      m.dotaMatchId = lobby.match_id !== '0' ? lobby.match_id : null;
      this.league.setLive(m.id, m.dotaMatchId);
    }
  }

  // Ko tek pali Dotu nije video prvi poziv, pa ga ponavljamo svakog minuta.
  #remind(matchId, left) {
    setTimeout(() => {
      const { lobby } = this.gc;
      if (!left || this.matchId !== matchId || !this.hosted || lobby?.state !== LOBBY_STATE.UI) return;
      const inside = new Set(lobby.members.map((x) => x.id));
      for (const id of this.match.players) if (!inside.has(id)) this.gc.invite(id);
      this.#remind(matchId, left - 1);
    }, 60 * this.pace).unref();
  }

  #onWaiting(m, lobby) {
    const joined = [];
    for (const { id, team } of lobby.members) {
      if (id === this.gc.steamId) continue;
      if (!m.players.includes(id)) { this.gc.kick(id); continue; }
      const mine = m.teams.a.includes(id) ? TEAM.RADIANT : TEAM.DIRE;
      if (team === mine) joined.push(id);
      else if (team === TEAM.RADIANT || team === TEAM.DIRE) this.gc.kickFromTeam(id);
    }
    if (joined.join() !== m.lobby.joined.join()) this.league.updateLobby(m.id, { joined });
    if (joined.length === m.players.length && Date.now() - this.launchedAt > 15 * this.pace) {
      this.launchedAt = Date.now();
      this.league.updateLobby(m.id, { note: 'Svi su tu, igra se pokreće.' });
      this.gc.launch();
      setTimeout(() => { if (this.gc.lobby) this.#onLobby(this.gc.lobby); }, 16 * this.pace).unref();
    }
  }

  #onResult(m, lobby) {
    if (lobby.match_outcome === OUTCOME.RADIANT) this.league.setResult(m.id, 'a');
    else if (lobby.match_outcome === OUTCOME.DIRE) this.league.setResult(m.id, 'b');
    // POSTGAME ponekad stigne pre samog ishoda: sačekaj malo pre nego što pitaš kapitene.
    else if (lobby.match_outcome) this.#toManual('Dota nije bodovala ovaj meč, pa rezultat potvrđuju kapiteni.');
    else setTimeout(() => {
      if (this.match === m) this.#toManual('Dota nije poslala rezultat, pa ga potvrđuju kapiteni.');
    }, 30 * this.pace).unref();
  }

  #onGone() {
    const m = this.match;
    if (!m || !this.hosted) return;
    this.#toManual(m.status === 'live'
      ? 'Bot je izgubio lobby pre kraja igre, pa rezultat potvrđuju kapiteni.'
      : 'Lobby je zatvoren, pa novi pravi kapiten.');
  }

  #onOffline() {
    this.hosted = false;
    const id = this.matchId;
    setTimeout(() => {
      if (this.match?.id === id && !this.gc.ready) this.#toManual('Bot je izgubio vezu, pa dalje vode kapiteni.');
    }, 180 * this.pace).unref();
  }

  // Posle restarta ili prekida veze: nastavi započeti meč ako lobby još postoji.
  async #resume() {
    const m = this.match ?? [...this.league.matches.values()].find((x) => x.lobby?.mode === 'bot');
    if (!m) return;
    this.matchId = m.id;
    if (this.gc.lobby) this.#onLobby(this.gc.lobby);
    await wait(10 * this.pace);
    if (this.matchId === m.id && !this.hosted && this.league.matches.has(m.id)) {
      this.#toManual('Bot se vratio, ali lobby više ne postoji. Dalje vode kapiteni.');
    }
  }

  #toManual(note) {
    const id = this.matchId;
    this.log(`Bot: meč ${id}: ${note}`);
    this.#release();
    this.league.updateLobby(id, { mode: 'manual', note });
  }

  #release() {
    const waiting = this.gc.lobby?.state === LOBBY_STATE.UI;
    this.matchId = null;
    this.hosted = false;
    if (waiting) this.gc.destroy();
    this.gc.leave();
  }
}
