// Veza sa Steamom i Dota 2 Game Coordinatorom: šalje poruke i prati stanje lobbyja.
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import protobuf from 'protobufjs';
import SteamUser from 'steam-user';

const DOTA = 570;
const LOBBY_OBJECT = 2004;
const protos = protobuf.Root.fromJSON(JSON.parse(readFileSync(new URL('./dota-protos.json', import.meta.url))));
const encode = (type, body) => {
  const T = protos.lookupType(type);
  return Buffer.from(T.encode(T.fromObject(body)).finish());
};
const decode = (type, buf) => {
  const T = protos.lookupType(type);
  return T.toObject(T.decode(buf), { longs: String, enums: Number, defaults: true, arrays: true });
};
export const codec = { encode, decode };

export const TEAM = { RADIANT: 0, DIRE: 1, POOL: 4 };
export const LOBBY_STATE = { UI: 0, POSTGAME: 3 };
export const OUTCOME = { RADIANT: 2, DIRE: 3 };

// Posle ovih grešaka token više ne važi, pa nema smisla pokušavati ponovo.
const DEAD_TOKEN = ['InvalidPassword', 'AccessDenied', 'Expired', 'Revoked'].map((k) => SteamUser.EResult[k]);
const NO_DOTA_MS = 90_000;

export class DotaGC extends EventEmitter {
  // Događaji: 'ready', 'offline', 'lobby', 'lobby-gone' i 'status' kad se promeni bilo šta od toga ili `problem`.
  constructor({ tokenPath, log = console.log, steam } = {}) {
    super();
    this.log = log;
    this.tokenPath = tokenPath;
    this.ready = false;
    this.problem = null; // poruka za admina
    this.lobby = null;
    this.version = 0;
    if (steam) this.#attach(steam);
  }

  get hasToken() {
    return existsSync(this.tokenPath);
  }

  get steamId() {
    return this.steam?.steamID?.getSteamID64() ?? null;
  }

  // Prijavi bota sačuvanim tokenom. Ako je već prijavljen, stara veza se gasi.
  connect() {
    if (!this.hasToken) return;
    this.close();
    this.#attach(new SteamUser({
      renewRefreshTokens: true, dataDirectory: null,
      protocol: SteamUser.EConnectionProtocol.WebSocket, // ide preko porta 443, koji hosting ne blokira
    }));
    this.steam.logOn({ refreshToken: readFileSync(this.tokenPath, 'utf8').trim() });
  }

  login(token) {
    mkdirSync(dirname(this.tokenPath), { recursive: true });
    writeFileSync(this.tokenPath, token, { mode: 0o600 });
    this.connect();
  }

  close() {
    clearTimeout(this.retryTimer);
    clearTimeout(this.dotaTimer);
    clearInterval(this.helloTimer);
    const old = this.steam;
    this.steam = null;
    if (old) {
      old.removeAllListeners();
      old.on('error', () => {});
      old.logOff();
    }
    this.#offline(null);
  }

  #attach(steam) {
    this.steam = steam;
    steam.on('loggedOn', () => {
      this.log('Bot: prijavljen na Steam.');
      steam.setPersona(SteamUser.EPersonaState.Online);
      // Dota je besplatna, ali nalog koji je nikad nije pokrenuo je još nema u biblioteci.
      Promise.resolve(steam.requestFreeLicense?.([DOTA])).catch(() => {}).then(() => {
        if (this.steam !== steam) return;
        steam.gamesPlayed([DOTA]);
        this.#hello();
      });
      clearTimeout(this.dotaTimer);
      this.dotaTimer = setTimeout(() => {
        if (!this.ready) this.#setProblem('Steam prijava radi, ali Dota ne odgovara. Uđi jednom u Dotu sa tog naloga, pa probaj ponovo.');
      }, NO_DOTA_MS);
      this.dotaTimer.unref();
    });
    steam.on('refreshToken', (token) => writeFileSync(this.tokenPath, token, { mode: 0o600 }));
    steam.on('disconnected', () => this.#offline('Veza sa Steamom je pukla, pokušavam ponovo.'));
    steam.on('error', (err) => {
      if (DEAD_TOKEN.includes(err.eresult)) {
        this.#offline('Prijava bota više ne važi. Skeniraj QR kod ponovo.');
        return;
      }
      this.#offline(`Steam greška (${err.message}). Pokušavam ponovo za dva minuta.`);
      this.retryTimer = setTimeout(() => this.connect(), 120_000);
      this.retryTimer.unref();
    });
    steam.on('receivedFromGC', (app, type, payload) => {
      if (app !== DOTA) return;
      try {
        this.receive(type, payload);
      } catch (err) {
        this.log(`Bot: poruka ${type} nije pročitana: ${err.message}`);
      }
    });
  }

  #setProblem(text) {
    this.problem = text;
    if (text) this.log(`Bot: ${text}`);
    this.emit('status');
  }

  #offline(problem) {
    clearInterval(this.helloTimer);
    const was = this.ready;
    this.ready = false;
    this.lobby = null;
    if (was) this.emit('offline');
    this.#setProblem(problem);
  }

  #hello() {
    clearInterval(this.helloTimer);
    const send = () => this.send(4006, 'CMsgClientHello', { client_session_need: 104, engine: 1 });
    this.helloTimer = setInterval(send, 10_000);
    setTimeout(send, 1000);
  }

  send(id, type, body = {}) {
    if (!this.steam?.steamID) return;
    this.steam.sendToGC(DOTA, id, {}, encode(type, body));
  }

  receive(type, payload) {
    switch (type) {
      case 4004: { // ClientWelcome
        const w = decode('CMsgClientWelcome', payload);
        clearInterval(this.helloTimer);
        this.version = w.version;
        clearTimeout(this.dotaTimer);
        this.ready = true;
        this.#setProblem(null);
        this.log('Bot: povezan sa Dotom.');
        for (const cache of w.outofdate_subscribed_caches) this.#cache(cache);
        this.emit('ready');
        break;
      }
      case 4009: // ConnectionStatus: sve osim 0 znači da nema sesije
        if (decode('CMsgConnectionStatus', payload).status !== 0 && this.ready) {
          this.#offline('Dota server je prekinuo vezu, pokušavam ponovo.');
          this.#hello();
        }
        break;
      case 3001: // Ping
        this.steam.sendToGC(DOTA, 3002, {}, Buffer.alloc(0));
        break;
      case 24: // SOCacheSubscribed
        this.#cache(decode('CMsgSOCacheSubscribed', payload));
        break;
      case 21: case 22: { // SOCreate, SOUpdate
        const o = decode('CMsgSOSingleObject', payload);
        if (o.type_id === LOBBY_OBJECT) this.#setLobby(o.object_data);
        break;
      }
      case 26: { // SOUpdateMultiple
        const m = decode('CMsgSOMultipleObjects', payload);
        for (const o of [...m.objects_added, ...m.objects_modified]) {
          if (o.type_id === LOBBY_OBJECT) this.#setLobby(o.object_data);
        }
        if (m.objects_removed.some((o) => o.type_id === LOBBY_OBJECT)) this.#lobbyGone();
        break;
      }
      case 23: // SODestroy
        if (decode('CMsgSOSingleObject', payload).type_id === LOBBY_OBJECT) this.#lobbyGone();
        break;
      case 25: { // SOCacheUnsubscribed: vlasnik je lobby koji smo napustili
        const { owner_soid: owner } = decode('CMsgSOCacheUnsubscribed', payload);
        if (this.lobby && owner?.id === this.lobby.lobby_id) this.#lobbyGone();
        break;
      }
    }
  }

  #cache(cache) {
    for (const o of cache.objects) {
      if (o.type_id === LOBBY_OBJECT && o.object_data.length) this.#setLobby(o.object_data[0]);
    }
  }

  #setLobby(data) {
    const lobby = decode('CSODOTALobby', data);
    // member_indices pokazuje ko je trenutno unutra; all_members čuva i one koji su izašli.
    lobby.members = lobby.member_indices.map((i) => lobby.all_members[i]).filter(Boolean);
    this.lobby = lobby;
    this.emit('lobby', lobby);
  }

  #lobbyGone() {
    this.lobby = null;
    this.emit('lobby-gone');
  }

  // ---------- komande ----------

  createLobby({ name, password, region, gameMode }) {
    this.send(7038, 'CMsgPracticeLobbyCreate', {
      pass_key: password,
      client_version: this.version,
      lobby_details: {
        game_name: name, pass_key: password, server_region: region, game_mode: gameMode,
        allow_cheats: false, fill_with_bots: false, allow_spectating: true, allchat: false, visibility: 0,
      },
    });
  }
  moveSelfToPool() { this.send(7047, 'CMsgPracticeLobbySetTeamSlot', { team: TEAM.POOL, slot: 1 }); }
  invite(steamId) { this.send(4512, 'CMsgInviteToLobby', { steam_id: steamId, client_version: this.version }); }
  kick(steamId) { this.send(7081, 'CMsgPracticeLobbyKick', { account_id: accountId(steamId) }); }
  kickFromTeam(steamId) { this.send(8047, 'CMsgPracticeLobbyKickFromTeam', { account_id: accountId(steamId) }); }
  launch() { this.send(7041, 'CMsgPracticeLobbyLaunch', { client_version: this.version }); }
  leave() { this.send(7040, 'CMsgPracticeLobbyLeave'); }
  destroy() { this.send(8246, 'CMsgDOTADestroyLobbyRequest'); }
}

export const accountId = (steamId64) => Number(BigInt(steamId64) & 0xffffffffn);
