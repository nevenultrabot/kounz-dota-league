import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FOREVER, League, RuleError, dotaMmr } from '../src/league.js';
import { mmrChange } from '../src/mmr.js';

function setup(n = 12, options = {}) {
  const clock = { t: 1_000_000 };
  const db = openDb(':memory:');
  const league = new League(db, { now: () => clock.t, voteSeconds: 0, ...options });
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  for (const id of ids) league.upsertPlayer({ steamId: id, name: id, approved: true });
  return { db, league, ids, clock };
}
const setMmr = (db, id, mmr) => db.prepare("UPDATE players SET mmr_claim = ?, mmr_status = 'confirmed' WHERE steam_id = ?").run(mmr, id);
const only = (league) => [...league.matches.values()][0];
function toDraft(league, ids) {
  for (const id of ids.slice(0, 10)) league.join(id);
  const m = only(league);
  for (const id of m.players) league.accept(m.id, id);
  return m;
}
function draftAll(league, m) {
  while (m.status === 'draft') {
    const side = ['a', 'b', 'b', 'a', 'a', 'b', 'b', 'a'][m.turn];
    league.pick(m.id, m.captains[side], league.pool(m)[0]);
  }
}

test('meč kreće tek sa desetim igračem, jedanaesti ostaje u redu', () => {
  const { league, ids } = setup();
  for (const id of ids.slice(0, 9)) league.join(id);
  league.join(ids[0]);
  assert.equal(league.matches.size, 0);
  assert.equal(league.queue().length, 9);
  league.join(ids[9]);
  league.join(ids[10]);
  assert.equal(league.matches.size, 1);
  assert.deepEqual(only(league).players, ids.slice(0, 10));
  assert.deepEqual(league.queue(), [ids[10]]);
  assert.throws(() => league.join(ids[0]), RuleError);
});

test('ko ne prihvati ispada, ostali se vraćaju na početak reda', () => {
  const { league, ids, clock } = setup();
  for (const id of ids.slice(0, 11)) league.join(id);
  const m = only(league);
  for (const id of ids.slice(0, 9)) league.accept(m.id, id);
  clock.t += 61_000;
  league.tick();
  // 9 vraćenih + jedanaesti = odmah nov meč, bez igrača koji nije prihvatio
  assert.equal(league.matches.size, 1);
  assert.deepEqual(only(league).players, [...ids.slice(0, 9), ids[10]]);
  assert.equal(only(league).status, 'ready');
});

test('kapiteni su dvojica sa najvećim MMR-om, draft ide 1-2-2-2-1', () => {
  const { league, db, ids } = setup();
  setMmr(db, 'p7', 1300);
  setMmr(db, 'p3', 1200);
  const m = toDraft(league, ids);
  assert.deepEqual(m.captains, { a: 'p7', b: 'p3' });
  assert.throws(() => league.pick(m.id, 'p3', 'p0'), /na redu/);
  const order = [];
  while (m.status === 'draft') {
    const before = m.teams.a.length;
    const side = [m.captains.a, m.captains.b].find((c) => {
      try { league.pick(m.id, c, league.pool(m)[0]); return true; } catch { return false; }
    });
    order.push(side === 'p7' ? 'a' : 'b');
    assert.ok(m.teams.a.length >= before);
  }
  assert.equal(order.join(''), 'abbaabb'); // osmi pick je automatski
  assert.equal(m.teams.a.length, 5);
  assert.equal(m.teams.b.length, 5);
  assert.equal(new Set([...m.teams.a, ...m.teams.b]).size, 10);
  assert.equal(m.status, 'lobby');
});

test('kod istog MMR-a kapitene bira slučaj', () => {
  const seen = new Set();
  for (let i = 0; i < 80; i++) {
    const { league, ids } = setup(10);
    const m = toDraft(league, ids);
    seen.add(m.captains.a);
    seen.add(m.captains.b);
  }
  assert.equal(seen.size, 10);
});

test('isti MMR na drugom mestu: prvi kapiten je siguran, drugi slučajan', () => {
  const second = new Set();
  for (let i = 0; i < 60; i++) {
    const { league, db, ids } = setup(10);
    setMmr(db, 'p0', 1200);
    for (const id of ['p1', 'p2', 'p3']) setMmr(db, id, 1100);
    const m = toDraft(league, ids);
    assert.equal(m.captains.a, 'p0');
    second.add(m.captains.b);
  }
  assert.deepEqual([...second].sort(), ['p1', 'p2', 'p3']);
});

test('kad kapiten zaspi, bira se najbolji slobodan', () => {
  const { league, db, ids, clock } = setup();
  setMmr(db, 'p0', 1300); setMmr(db, 'p1', 1200); setMmr(db, 'p9', 1100);
  const m = toDraft(league, ids);
  clock.t += 46_000;
  league.tick();
  assert.deepEqual(m.teams.a, ['p0', 'p9']);
});

test('formula: jednaki 25, slabiji dobijaju više, granice 10 i 40', () => {
  assert.equal(mmrChange(1000, 1000), 25);
  assert.ok(mmrChange(950, 1050) > 25);
  assert.ok(mmrChange(1050, 950) < 25);
  assert.equal(mmrChange(1050, 950) + mmrChange(950, 1050), 50);
  assert.equal(mmrChange(2000, 500), 10);
  assert.equal(mmrChange(500, 2000), 40);
  assert.equal(mmrChange(500, 2000, 'fiksno'), 25);
});

test('rezultat se upisuje jednom, a ispravka vraća staru promenu', () => {
  const { league, ids } = setup(10);
  const m = toDraft(league, ids);
  draftAll(league, m);
  const { a, b } = m.captains;
  league.vote(m.id, a, 'a');
  assert.equal(league.player(a).mmr, 1000);
  league.vote(m.id, b, 'a');
  assert.equal(league.player(a).mmr, 1025);
  assert.equal(league.player(b).mmr, 975);
  assert.equal(league.matches.size, 0);
  assert.throws(() => league.vote(m.id, b, 'a'), RuleError);
  league.setResult(m.id, 'a');
  assert.equal(league.player(a).mmr, 1025);
  league.setResult(m.id, 'b');
  assert.deepEqual([league.player(a).mmr, league.player(a).wins, league.player(a).losses], [975, 0, 1]);
  league.setResult(m.id, 'cancel');
  assert.deepEqual([league.player(a).mmr, league.player(a).wins, league.player(a).losses], [1000, 0, 0]);
});

test('posle restarta servera meč se nastavlja', () => {
  const { league, db, ids } = setup();
  const m = toDraft(league, ids);
  const again = new League(db);
  assert.equal(only(again).status, 'draft');
  assert.deepEqual(only(again).captains, m.captains);
});

test('u bot meču kapiteni ne upisuju pobednika ručno', () => {
  const { league, ids } = setup(10);
  const m = toDraft(league, ids);
  draftAll(league, m);
  league.updateLobby(m.id, { mode: 'bot' });
  assert.throws(() => league.vote(m.id, m.captains.a, 'a'), /Bot/);
  league.vote(m.id, m.captains.a, 'cancel');
  league.vote(m.id, m.captains.b, 'cancel');
  assert.equal(league.player('p0').mmr, 1000);
});

test('svaka veličina meča daje dva jednaka tima', () => {
  for (const matchSize of [2, 4, 6, 8, 10]) {
    const { league, ids } = setup(10, { matchSize, readySeconds: 0 });
    for (const id of ids.slice(0, matchSize)) league.join(id);
    const m = only(league);
    draftAll(league, m);
    assert.equal(m.status, 'lobby');
    assert.deepEqual([m.teams.a.length, m.teams.b.length], [matchSize / 2, matchSize / 2]);
    league.setResult(m.id, 'a');
    assert.equal(league.player(m.captains.a).mmr, 1025);
  }
  assert.throws(() => setup(10, { matchSize: 3 }), /MATCH_SIZE/);
});

test('ban: izbacuje iz reda, brani ulazak i sam istekne', () => {
  const { league, ids, clock } = setup();
  league.join('p0');
  league.ban('p0', clock.t + 48 * 3_600_000, ' napustio meč ');
  assert.deepEqual(league.queue(), []);
  assert.equal(league.player('p0').ban_reason, 'napustio meč');
  assert.throws(() => league.join('p0'), /Banovan/);
  clock.t += 47 * 3_600_000; league.tick();
  assert.throws(() => league.join('p0'), /Banovan/);
  clock.t += 2 * 3_600_000; league.tick();
  assert.equal(league.player('p0').banned_until, null);
  league.join('p0');
  assert.deepEqual(league.queue(), ['p0']);
  league.ban('p1', FOREVER);
  league.unban('p1');
  league.join('p1');
  assert.throws(() => league.ban('p2', clock.t - 1), RuleError);
});

test('ban usred ready checka: igrač se ne vraća u red, a meč u toku se završava', () => {
  const { league, ids, clock } = setup();
  for (const id of ids.slice(0, 10)) league.join(id);
  const m = only(league);
  for (const id of ids.slice(0, 5)) league.accept(m.id, id);
  league.ban('p0', clock.t + 9e9);
  clock.t += 61_000; league.tick();
  assert.deepEqual(league.queue(), ['p1', 'p2', 'p3', 'p4']);
});

test('vreme u redu teče od ulaska i ne kreće ispočetka kad meč propadne', () => {
  const { league, clock } = setup(3, { matchSize: 2 });
  assert.equal(league.queuedAt('p0'), null);
  const start = clock.t;
  league.join('p0');
  clock.t += 5000;
  league.join('p0');
  assert.equal(league.queuedAt('p0'), start);
  league.join('p1');
  assert.equal(league.queuedAt('p0'), null);
  league.decline(only(league).id, 'p1');
  assert.equal(league.queuedAt('p0'), start);
  league.leave('p0');
  clock.t += 5000;
  league.join('p0');
  assert.equal(league.queuedAt('p0'), clock.t);
});

test('stara baza bez kolona za ban i vreme u redu se dopuni', () => {
  const dir = mkdtempSync(join(tmpdir(), 'liga-'));
  const old = new DatabaseSync(join(dir, 'x.db'));
  old.exec("CREATE TABLE players (steam_id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '', mmr INTEGER NOT NULL, wins INTEGER NOT NULL DEFAULT 0, losses INTEGER NOT NULL DEFAULT 0, approved INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL); INSERT INTO players VALUES ('a','Kone','',1025,1,0,1,1); CREATE TABLE queue (steam_id TEXT PRIMARY KEY REFERENCES players(steam_id), position REAL NOT NULL); INSERT INTO queue VALUES ('a', 1)");
  old.close();
  const league = new League(openDb(join(dir, 'x.db')));
  assert.equal(league.player('a').mmr, 1025);
  assert.ok(Date.now() - league.queuedAt('a') < 5000);
  league.join('a');
  league.ban('a', FOREVER);
  assert.throws(() => league.join('a'), /Banovan/);
});

test('nalog bez mečeva može da postane bot i nestaje iz tabele', () => {
  const { league, ids } = setup(3, { matchSize: 2, readySeconds: 0 });
  league.join('p0'); league.join('p1');
  league.setResult(only(league).id, 'cancel');
  assert.deepEqual(ids.map((id) => league.hasPlayed(id)), [true, true, false]);
  league.join('p2');
  league.retire('p2');
  assert.deepEqual(league.queue(), []);
  assert.ok(!league.leaderboard().some((p) => p.steam_id === 'p2'));
  assert.throws(() => league.join('p2'), RuleError);
});

test('Dota MMR važi tek kad ga admin potvrdi i ne dira MMR lige', () => {
  const { league, ids } = setup(3, { matchSize: 2, readySeconds: 0 });
  const dota = () => dotaMmr(league.player('p0'));
  for (const bad of [0, -5, 20_001, 3.5, NaN]) assert.throws(() => league.claimMmr('p0', bad), RuleError);
  league.claimMmr('p0', 4200);
  assert.equal(dota(), null);
  assert.throws(() => league.confirmMmr('p0', 4000), RuleError);
  league.confirmMmr('p0', 4200);
  assert.equal(dota(), 4200);
  assert.equal(league.player('p0').mmr, 1000);
  assert.throws(() => league.claimMmr('p0', 9000), /već potvrđen/);
  league.join('p0'); league.join('p1');
  const m = only(league);
  league.setResult(m.id, m.teams.a.includes('p0') ? 'a' : 'b');
  assert.deepEqual([league.player('p0').mmr, league.player('p1').mmr, dota()], [1025, 975, 4200]);
  league.rejectMmr('p0');
  assert.deepEqual([league.player('p0').mmr, dota()], [1025, null]);
  league.setMmr('p0', 3500);
  assert.deepEqual([league.player('p0').mmr, dota()], [1025, 3500]);
  assert.throws(() => league.rejectMmr(ids[2]), RuleError);
  assert.throws(() => league.setMmr('p0', 0), RuleError);
  assert.throws(() => league.setMmr('nema', 1000), RuleError);
});

test('kapiteni idu po Dota MMR-u, a ne po MMR-u lige; bez potvrđenog nema kapitena', () => {
  for (let i = 0; i < 20; i++) {
    const { league, db, ids } = setup(10);
    db.exec("UPDATE players SET mmr = 1900 WHERE steam_id = 'p5'"); // prvi u ligi
    league.setMmr('p2', 7000); league.setMmr('p8', 900);
    league.claimMmr('p4', 9000); // čeka potvrdu
    assert.deepEqual(toDraft(league, ids).captains, { a: 'p2', b: 'p8' });
  }
});

test('stara baza: potvrđen Dota MMR se jednom izdvoji iz MMR-a lige', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'liga-')), 'x.db');
  const db = openDb(file);
  const league = new League(db);
  for (const id of ['a', 'b', 'c']) league.upsertPlayer({ steamId: id, name: id, approved: true });
  db.exec("PRAGMA user_version = 0; UPDATE players SET mmr = 6725, mmr_claim = 6700, mmr_status = 'confirmed' WHERE steam_id = 'a'; UPDATE players SET mmr_claim = 5000, mmr_status = 'pending' WHERE steam_id = 'b'");
  db.close();
  for (let i = 0; i < 2; i++) {
    const again = openDb(file);
    const l = new League(again);
    assert.deepEqual(['a', 'b', 'c'].map((id) => [l.player(id).mmr, dotaMmr(l.player(id))]), [[1025, 6700], [1000, null], [1000, null]]);
    again.close();
  }
});
