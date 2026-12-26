import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { League, RuleError } from '../src/league.js';
import { balancedTeams } from '../src/teams.js';

function setup(n = 12, options = {}) {
  const clock = { t: 1_000_000 };
  const db = openDb(':memory:');
  const league = new League(db, { now: () => clock.t, ...options });
  const ids = Array.from({ length: n }, (_, i) => `p${i}`);
  for (const id of ids) league.upsertPlayer({ steamId: id, name: id, approved: true });
  return { db, league, ids, clock };
}
const only = (league) => [...league.matches.values()][0];
function toVote(league, ids, size = 10) {
  for (const id of ids.slice(0, size)) league.join(id);
  const m = only(league);
  for (const id of m.players) league.accept(m.id, id);
  assert.equal(m.status, 'vote');
  return m;
}
const voteAll = (league, m, modes) => m.players.slice(0, modes.length).forEach((id, i) => league.voteMode(m.id, id, modes[i]));

test('odbijanje: ispada samo onaj ko je odbio, ostali idu na početak reda', () => {
  const { league, ids } = setup(12);
  for (const id of ids.slice(0, 10)) league.join(id);
  const m = only(league);
  league.accept(m.id, 'p0');
  league.accept(m.id, 'p1');
  assert.throws(() => league.decline(m.id, 'p0'), /Već si prihvatio/);
  assert.throws(() => league.decline(m.id, 'p11'), RuleError);
  league.decline(m.id, 'p5');
  assert.equal(league.matches.size, 0);
  assert.deepEqual(league.queue(), ids.slice(0, 10).filter((id) => id !== 'p5'));
  assert.throws(() => league.accept(m.id, 'p2'), RuleError);
  league.join('p10');
  assert.equal(only(league).status, 'ready');
  assert.deepEqual(only(league).accepted, []);
});

test('odbijanje uz pun red: odmah kreće nov meč', () => {
  const { league, ids } = setup(12);
  for (const id of ids.slice(0, 11)) league.join(id);
  league.decline(only(league).id, 'p0');
  assert.equal(league.matches.size, 1);
  assert.deepEqual(only(league).players, ids.slice(1, 11));
});

test('glasanje: Captains Draft vodi u draft, ostalo u podelu timova', () => {
  for (const [mode, status] of [['cd', 'draft'], ['sd', 'lobby'], ['ap', 'lobby']]) {
    const { league, ids } = setup(10);
    const m = toVote(league, ids);
    assert.equal(m.captains, null);
    voteAll(league, m, Array(10).fill(mode));
    assert.equal(m.mode, mode);
    assert.equal(m.status, status);
    if (status === 'lobby') {
      assert.deepEqual([m.teams.a.length, m.teams.b.length], [5, 5]);
      assert.equal(new Set([...m.teams.a, ...m.teams.b]).size, 10);
      assert.ok(m.teams.a.includes(m.captains.a) && m.teams.b.includes(m.captains.b));
    }
  }
});

test('glas može da se promeni, a broji se samo jednom', () => {
  const { league, ids } = setup(10);
  const m = toVote(league, ids);
  league.voteMode(m.id, 'p0', 'cd');
  league.voteMode(m.id, 'p0', 'ap');
  assert.deepEqual(league.modeCounts(m), { cd: 0, sd: 0, ap: 1 });
  assert.throws(() => league.voteMode(m.id, 'p0', 'turbo'), RuleError);
  assert.throws(() => league.voteMode(m.id, 'p0', 'constructor'), RuleError);
});

test('istek glasanja: broje se samo pristigli glasovi, kasni se odbija', () => {
  const { league, ids, clock } = setup(10);
  const m = toVote(league, ids);
  voteAll(league, m, ['sd', 'sd', 'cd']);
  clock.t += 31_000;
  league.tick();
  assert.equal(m.mode, 'sd');
  assert.equal(m.modeTie, false);
  assert.throws(() => league.voteMode(m.id, 'p9', 'cd'), RuleError);
});

test('niko ne glasa: All Pick', () => {
  const { league, ids, clock } = setup(10);
  const m = toVote(league, ids);
  clock.t += 31_000;
  league.tick();
  assert.equal(m.mode, 'ap');
  assert.equal(m.status, 'lobby');
});

test('nerešeno: žreb samo između izjednačenih', () => {
  const seen = new Set();
  for (let i = 0; i < 40; i++) {
    const { league, ids } = setup(10);
    const m = toVote(league, ids);
    voteAll(league, m, ['cd', 'cd', 'cd', 'cd', 'cd', 'ap', 'ap', 'ap', 'ap', 'ap']);
    assert.equal(m.modeTie, true);
    seen.add(m.mode);
  }
  assert.deepEqual([...seen].sort(), ['ap', 'cd']);
});

test('podela je ravnopravna i nije uvek ista', () => {
  const players = [1400, 1300, 1200, 1100, 1050, 1000, 950, 900, 800, 700].map((mmr, i) => ({ id: `p${i}`, mmr }));
  const mmr = Object.fromEntries(players.map((p) => [p.id, p.mmr]));
  const avg = (t) => t.reduce((s, id) => s + mmr[id], 0) / t.length;
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const t = balancedTeams(players, (n) => Math.floor(Math.random() * n));
    assert.equal(t.a.length, 5);
    assert.equal(new Set([...t.a, ...t.b]).size, 10);
    assert.ok(Math.abs(avg(t.a) - avg(t.b)) <= 20.001, String(avg(t.a) - avg(t.b)));
    seen.add([...t.a].sort().join());
  }
  assert.ok(seen.size > 10);
});

test('jednak MMR: svako sa svakim može u tim', () => {
  const players = Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, mmr: 1000 }));
  const withFirst = new Set();
  for (let i = 0; i < 300; i++) {
    const t = balancedTeams(players, (n) => Math.floor(Math.random() * n));
    for (const id of t.a.includes('p0') ? t.a : t.b) withFirst.add(id);
  }
  assert.equal(withFirst.size, 10);
});

test('restart usred prihvatanja daje dodatno vreme', () => {
  const { league, db, ids, clock } = setup(10);
  for (const id of ids) league.join(id);
  clock.t += 70_000;
  const again = new League(db, { now: () => clock.t });
  again.tick();
  assert.equal(only(again).status, 'ready');
  clock.t += 21_000;
  again.tick();
  assert.equal(again.matches.size, 0);
});

test('istorija igrača: ishod, igrači i MMR, i posle ispravke', () => {
  const { league, ids } = setup(3, { matchSize: 2 });
  for (let i = 0; i < 25; i++) {
    league.join('p0'); league.join(ids[1 + (i % 2)]);
    const m = only(league);
    for (const id of m.players) league.accept(m.id, id);
    voteAll(league, m, ['ap', 'ap']);
    league.setResult(m.id, m.teams.a.includes('p0') ? 'a' : 'b');
  }
  const first = league.playerHistory('p0');
  assert.equal(first.matches.length, 20);
  const second = league.playerHistory('p0', { before: first.next });
  assert.equal(second.matches.length, 5);
  assert.equal(second.next, null);
  const [last] = first.matches;
  assert.deepEqual(Object.keys(last).sort(), ['delta', 'opponents', 'team', 'won']);
  assert.equal(last.won, true);
  assert.ok(last.delta > 0);
  assert.deepEqual(last.opponents, [{ id: 'p1', name: 'p1' }]);
  const lost = league.playerHistory('p1').matches[0];
  assert.equal(lost.won, false);
  assert.equal(lost.delta, -last.delta);
  const sum = [...first.matches, ...second.matches].reduce((s, x) => s + x.delta, 0);
  assert.equal(league.player('p0').mmr, 1000 + sum);
  const id = league.history(1)[0].id;
  league.setResult(id, 'cancel');
  assert.equal(league.playerHistory('p1').matches.length, 12);
});

test('stari mečevi se dopune u istoriju', () => {
  const { league, db, ids } = setup(2, { matchSize: 2 });
  const m = toVote(league, ids, 2);
  voteAll(league, m, ['sd', 'sd']);
  league.setResult(m.id, 'a');
  const row = db.prepare('SELECT * FROM matches').get();
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM match_players').get().n, 2);
  assert.equal(JSON.parse(row.state).mode, 'sd');
});
