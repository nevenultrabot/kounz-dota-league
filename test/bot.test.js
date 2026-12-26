// Ceo put meča kroz lažni Steam: poruke se stvarno pakuju i čitaju po Valve definicijama.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openDb } from '../src/db.js';
import { League } from '../src/league.js';
import { DotaGC, codec } from '../src/bot/dota-gc.js';
import { LobbyBot } from '../src/bot/lobby-bot.js';
import { BotLogin } from '../src/bot/bot-login.js';

const BOT = '76561198000000999';
const ids = Array.from({ length: 10 }, (_, i) => String(76561198000000001n + BigInt(i)));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = {
  7038: 'CMsgPracticeLobbyCreate', 7047: 'CMsgPracticeLobbySetTeamSlot', 4512: 'CMsgInviteToLobby',
  7081: 'CMsgPracticeLobbyKick', 8047: 'CMsgPracticeLobbyKickFromTeam', 7041: 'CMsgPracticeLobbyLaunch',
  7040: 'CMsgPracticeLobbyLeave', 8246: 'CMsgDOTADestroyLobbyRequest', 4006: 'CMsgClientHello',
};

class FakeSteam extends EventEmitter {
  steamID = { getSteamID64: () => BOT };
  sent = [];
  sendToGC(app, id, header, payload) {
    this.sent.push({ id, body: codec.decode(TYPES[id], payload) });
  }
  of(id) { return this.sent.filter((s) => s.id === id).map((s) => s.body); }
  setPersona() {} gamesPlayed() {}
  welcome(objects = []) {
    this.emit('receivedFromGC', 570, 4004, codec.encode('CMsgClientWelcome', { version: 6000, outofdate_subscribed_caches: objects }));
  }
  lobby(fields) {
    const members = fields.members ?? [];
    const data = codec.encode('CSODOTALobby', {
      lobby_id: '27000000000000001', ...fields, members: undefined,
      all_members: members, member_indices: members.map((_, i) => i),
    });
    this.emit('receivedFromGC', 570, 26, codec.encode('CMsgSOMultipleObjects', { objects_modified: [{ type_id: 2004, object_data: data }] }));
  }
  gone() {
    this.emit('receivedFromGC', 570, 23, codec.encode('CMsgSOSingleObject', { type_id: 2004, object_data: Buffer.alloc(0) }));
  }
}

function setup(options = {}) {
  const league = new League(openDb(':memory:'), { readySeconds: 0, voteSeconds: 0, ...options });
  const steam = new FakeSteam();
  const gc = new DotaGC({ steam, log() {} });
  const bot = new LobbyBot(league, gc, { pace: 5, log() {} });
  for (const id of ids) league.upsertPlayer({ steamId: id, name: id, approved: true });
  return { league, steam, gc, bot };
}
function toLobby(league) {
  for (const id of ids) league.join(id);
  const m = [...league.matches.values()][0];
  while (m.status === 'draft') league.pick(m.id, m.captains['abbaabba'[m.turn]], league.pool(m)[0]);
  return m;
}
const seats = (m) => [
  { id: BOT, team: 4 },
  ...m.teams.a.map((id, slot) => ({ id, team: 0, slot })),
  ...m.teams.b.map((id, slot) => ({ id, team: 1, slot })),
];

test('lobby, 10 poziva, start, rezultat i MMR', async () => {
  const { league, steam } = setup();
  steam.welcome();
  const m = toLobby(league);
  await sleep(15);
  const [create] = steam.of(7038);
  assert.equal(create.lobby_details.game_name, m.lobby.name);
  assert.equal(create.pass_key, m.lobby.password);
  assert.equal(create.lobby_details.server_region, 9);
  assert.equal(create.lobby_details.game_mode, 16); // Captains Draft

  steam.lobby({ game_name: m.lobby.name, state: 0, members: [{ id: BOT, team: 0 }] });
  assert.equal(steam.of(7047)[0].team, 4);
  assert.deepEqual(steam.of(4512).map((x) => x.steam_id).sort(), [...ids].sort());

  // Stranac u lobbyju i igrač u pogrešnom timu
  const stranger = '76561198000005555';
  const wrong = m.teams.a[0];
  steam.lobby({ game_name: m.lobby.name, state: 0, members: [{ id: BOT, team: 4 }, { id: stranger, team: 4 }, { id: wrong, team: 1 }] });
  assert.equal(steam.of(7081)[0].account_id, Number(BigInt(stranger) & 0xffffffffn));
  assert.equal(steam.of(8047)[0].account_id, Number(BigInt(wrong) & 0xffffffffn));
  assert.equal(steam.of(7041).length, 0);

  steam.lobby({ game_name: m.lobby.name, state: 0, members: seats(m) });
  assert.equal(steam.of(7041).length, 1);
  assert.equal(m.lobby.joined.length, 10);

  steam.lobby({ game_name: m.lobby.name, state: 2, match_id: '8123456789', members: seats(m) });
  assert.equal(m.status, 'live');

  steam.lobby({ game_name: m.lobby.name, state: 3, match_id: '8123456789', match_outcome: 3, members: seats(m) });
  assert.equal(league.matches.size, 0);
  assert.equal(league.player(m.captains.b).mmr, 1025);
  assert.equal(league.player(m.captains.a).mmr, 975);
  assert.equal(league.history()[0].dotaMatchId, '8123456789');
});

test('bot nije povezan: meč odmah ide na ručni lobby', () => {
  const { league } = setup();
  const m = toLobby(league);
  assert.equal(m.lobby.mode, 'manual');
  assert.match(m.lobby.note, /nije povezan/);
});

test('Dota ne odgovori na pravljenje lobbyja: prelazi na ručno', async () => {
  const { league, steam } = setup();
  steam.welcome();
  const m = toLobby(league);
  assert.equal(m.lobby.mode, 'bot');
  await sleep(200);
  assert.equal(m.lobby.mode, 'manual');
});

test('lobby nestane usred igre ili meč nije bodovan: kapiteni potvrđuju', async () => {
  for (const end of ['gone', 'unscored']) {
    const { league, steam } = setup();
    steam.welcome();
    const m = toLobby(league);
    await sleep(15);
    steam.lobby({ game_name: m.lobby.name, state: 0, members: seats(m) });
    steam.lobby({ game_name: m.lobby.name, state: 2, members: seats(m) });
    if (end === 'gone') steam.gone();
    else steam.lobby({ game_name: m.lobby.name, state: 3, match_outcome: 68, members: seats(m) });
    assert.equal(m.lobby.mode, 'manual');
    league.vote(m.id, m.captains.a, 'a');
    league.vote(m.id, m.captains.b, 'a');
    assert.equal(league.matches.size, 0);
  }
});

test('POSTGAME stigne pre ishoda: čeka se ishod', async () => {
  const { league, steam } = setup();
  steam.welcome();
  const m = toLobby(league);
  await sleep(15);
  steam.lobby({ game_name: m.lobby.name, state: 2, members: seats(m) });
  steam.lobby({ game_name: m.lobby.name, state: 3, members: seats(m) });
  assert.equal(league.matches.size, 1);
  steam.lobby({ game_name: m.lobby.name, state: 3, match_outcome: 2, members: seats(m) });
  assert.equal(league.player(m.captains.a).mmr, 1025);
});

test('dva meča odjednom: drugi ide ručno', async () => {
  const { league, steam } = setup();
  steam.welcome();
  toLobby(league);
  const more = Array.from({ length: 10 }, (_, i) => `x${i}`);
  for (const id of more) league.upsertPlayer({ steamId: id, name: id, approved: true });
  for (const id of more) league.join(id);
  const m2 = [...league.matches.values()][1];
  while (m2.status === 'draft') league.pick(m2.id, m2.captains['abbaabba'[m2.turn]], league.pool(m2)[0]);
  assert.equal(m2.lobby.mode, 'manual');
  assert.match(m2.lobby.note, /drugi meč/);
});

test('test verzija: dva igrača, bez drafta, bot pokrene i upiše', async () => {
  const { league, steam } = setup({ matchSize: 2 });
  steam.welcome();
  league.join(ids[0]);
  assert.equal(league.matches.size, 0);
  league.join(ids[1]);
  const m = [...league.matches.values()][0];
  assert.equal(m.status, 'lobby');
  assert.deepEqual([m.teams.a.length, m.teams.b.length], [1, 1]);
  await sleep(15);
  steam.lobby({ game_name: m.lobby.name, state: 0, members: [{ id: BOT, team: 0 }] });
  assert.equal(steam.of(4512).length, 2);
  steam.lobby({ game_name: m.lobby.name, state: 0, members: seats(m) });
  assert.equal(steam.of(7041).length, 1);
  steam.lobby({ game_name: m.lobby.name, state: 3, match_outcome: 2, members: seats(m) });
  assert.equal(league.player(m.captains.a).mmr, 1025);
  assert.equal(league.player(m.captains.b).mmr, 975);
});

test('bot naknadno preuzima ručni meč', async () => {
  const { league, steam, bot } = setup({ matchSize: 2 });
  league.join(ids[0]); league.join(ids[1]);
  const m = [...league.matches.values()][0];
  assert.equal(m.lobby.mode, 'manual');
  assert.throws(() => bot.takeOver(m), /nije povezan/);
  steam.welcome();
  league.vote(m.id, m.captains.a, 'a');
  bot.takeOver(m);
  assert.equal(m.lobby.mode, 'bot');
  assert.deepEqual(m.votes, {});
  assert.throws(() => bot.takeOver(m), /već vodi/);
  await sleep(15);
  assert.equal(steam.of(7038).length, 1);
});

class FakeSession extends EventEmitter {
  constructor(id) { super(); this.id = id; this.refreshToken = 'tajni-token'; }
  get steamID() { return { getSteamID64: () => this.id }; }
  async startWithQR() { return { qrChallengeUrl: 'https://s.team/q/1/123' }; }
  cancelLoginAttempt() { this.cancelled = true; }
}

test('QR prijava: token ide botu, nalog igrača se odbija, token se ne prikazuje', async () => {
  const gc = Object.assign(new EventEmitter(), { ready: false, hasToken: false, problem: null, login(t) { this.token = t; this.hasToken = true; } });
  let session;
  const make = (id) => () => (session = new FakeSession(id));
  const accounts = [];
  const login = new BotLogin(gc, { onAccount: (id) => accounts.push(id), isPlayer: (id) => (id === ids[0] ? 'kone' : null), makeSession: make(BOT) });
  assert.equal(login.view.state, 'none');
  await login.start();
  assert.equal(login.view.state, 'qr');
  assert.match(login.view.qr, /^<svg/);
  session.emit('remoteInteraction');
  assert.equal(login.view.scanned, true);
  session.emit('authenticated');
  assert.equal(gc.token, 'tajni-token');
  assert.deepEqual(accounts, [BOT]);
  assert.equal(login.view.state, 'connecting');
  assert.ok(!JSON.stringify(login.view).includes('tajni'));

  login.makeSession = make(ids[0]);
  gc.token = null;
  await login.start();
  session.emit('authenticated');
  assert.equal(gc.token, null);
  assert.match(login.view.problem, /kone/);
  await login.start();
  const old = session;
  login.cancel();
  assert.equal(old.cancelled, true);
  old.emit('timeout');
  assert.equal(login.view.problem, null);
});
