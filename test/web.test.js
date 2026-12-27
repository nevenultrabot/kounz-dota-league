import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { League } from '../src/league.js';
import { createApp } from '../src/app.js';
import { fetchProfile, loginUrl, verifyLogin } from '../src/steam-auth.js';

const BASE = 'https://liga.example';
const ID = '76561198000000001';
const NS = 'http://specs.openid.net/auth/2.0';
const answer = (over = {}) => new URLSearchParams({
  state: 'abc', 'openid.ns': NS, 'openid.mode': 'id_res',
  'openid.op_endpoint': 'https://steamcommunity.com/openid/login',
  'openid.claimed_id': `https://steamcommunity.com/openid/id/${ID}`,
  'openid.identity': `https://steamcommunity.com/openid/id/${ID}`,
  'openid.return_to': `${BASE}/auth/steam/return?state=abc`,
  'openid.response_nonce': 'x', 'openid.assoc_handle': '1',
  'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle', 'openid.sig': 's', ...over,
});
const steam = (valid) => async (url, { body }) => {
  assert.equal(body.get('openid.mode'), 'check_authentication');
  return new Response(`ns:${NS}\nis_valid:${valid}\n`);
};

test('Steam prijava: prolazi samo potvrđen odgovor za ovaj sajt i ovu prijavu', async () => {
  assert.match(loginUrl(BASE, 'abc'), /^https:\/\/steamcommunity\.com\/openid\/login\?/);
  assert.equal(await verifyLogin(answer(), BASE, 'abc', steam(true)), ID);
  assert.equal(await verifyLogin(answer(), BASE, 'abc', steam(false)), null);
  assert.equal(await verifyLogin(answer(), BASE, 'drugo', steam(true)), null);
  assert.equal(await verifyLogin(answer(), BASE, undefined, steam(true)), null);
  assert.equal(await verifyLogin(answer({ 'openid.claimed_id': `https://zlo.example/openid/id/${ID}` }), BASE, 'abc', steam(true)), null);
  assert.equal(await verifyLogin(answer({ 'openid.return_to': 'https://zlo.example/' }), BASE, 'abc', steam(true)), null);
  assert.equal(await verifyLogin(answer({ 'openid.signed': 'identity' }), BASE, 'abc', steam(true)), null);
});

test('profil: ime i slika iz XML-a', async () => {
  const xml = '<profile><steamID><![CDATA[Šone <3]]></steamID><avatarMedium><![CDATA[https://a.example/x.jpg]]></avatarMedium></profile>';
  assert.deepEqual(await fetchProfile(ID, async () => new Response(xml)), { name: 'Šone <3', avatar: 'https://a.example/x.jpg' });
  assert.deepEqual(await fetchProfile(ID, async () => { throw new Error(); }), { name: '', avatar: '' });
});

test('pristup: kod lige, admin, tuđi sajtovi i šifra lobbyja', async (t) => {
  const db = openDb(':memory:');
  const league = new League(db, { readySeconds: 0, voteSeconds: 0 });
  const ids = Array.from({ length: 12 }, (_, i) => `p${i}`);
  for (const id of ids) league.upsertPlayer({ steamId: id, name: id, approved: id !== 'p11' });
  let signIn;
  const app = createApp({
    db, league, config: { baseUrl: 'http://localhost', leagueName: 'L', joinCode: 'tajna', admins: ['p10'] },
    extend(a, h) { a.get('/t/:id', (req, res) => { h.signIn(res, req.params.id); res.end(); }); },
  });
  const server = app.listen(0);
  t.after(() => { server.closeAllConnections(); server.close(); });
  const url = `http://localhost:${server.address().port}`;
  const login = async (id) => (await fetch(`${url}/t/${id}`)).headers.get('set-cookie').split(';')[0];
  const post = (path, cookie, body = {}, h = { 'x-liga': '1' }) => fetch(url + path, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json', cookie, ...h } });
  const state = async (cookie) => {
    const c = new AbortController();
    const r = await fetch(`${url}/api/stream`, { headers: { cookie }, signal: c.signal });
    const { value } = await r.body.getReader().read();
    c.abort();
    return JSON.parse(new TextDecoder().decode(value).split('data: ')[1]);
  };
  const player = await login('p0'); const admin = await login('p10'); const fresh = await login('p11');

  assert.equal((await post('/api/queue/join', '')).status, 401);
  assert.equal((await post('/api/queue/join', player, {}, {})).status, 403);
  assert.equal((await post('/api/queue/join', fresh)).status, 403);
  assert.equal((await post('/api/join-code', fresh, { code: 'pogrešno' })).status, 409);
  assert.equal((await post('/api/join-code', fresh, { code: 'tajna' })).status, 200);
  assert.equal((await post('/api/queue/join', fresh)).status, 200);
  assert.equal((await post('/api/queue/leave', fresh)).status, 200);

  assert.equal((await post('/api/mmr', player, { mmr: 'x' })).status, 409);
  assert.equal((await post('/api/mmr', player, { mmr: 3000 })).status, 200);
  assert.deepEqual((await state(player)).claims, { p0: { mmr: 3000, status: 'pending' } });
  assert.deepEqual((await state(admin)).claims, { p0: { mmr: 3000, status: 'pending' } });
  assert.deepEqual((await state(fresh)).claims, {});
  assert.deepEqual((await state('')).claims, {});
  assert.equal((await post('/api/admin/mmr/confirm', player, { player: 'p0', mmr: 3000 })).status, 403);
  assert.equal((await post('/api/admin/mmr/set', player, { player: 'p0', mmr: 9000 })).status, 403);
  assert.equal((await post('/api/admin/mmr/reject', player, { player: 'p0' })).status, 403);
  assert.equal((await post('/api/admin/mmr/reject', admin, { player: 'p0' })).status, 200);

  for (const id of ids.slice(0, 10)) league.join(id);
  const m = [...league.matches.values()][0];
  while (m.status === 'draft') league.pick(m.id, m.captains['abbaabba'[m.turn]], league.pool(m)[0]);
  assert.equal((await state(player)).matches[0].lobby.password, m.lobby.password);
  assert.equal((await state(admin)).matches[0].lobby.password, m.lobby.password);
  assert.equal((await state(fresh)).matches[0].lobby.password, null);
  assert.equal((await state('')).matches[0].lobby.password, null);
  assert.equal((await post(`/api/admin/match/${m.id}/result`, player, { result: 'a' })).status, 403);
  assert.equal((await post(`/api/admin/match/${m.id}/result`, admin, { result: 'a' })).status, 200);
  assert.equal(league.player(m.captains.a).mmr, 1025);
  assert.equal((await post('/api/admin/ban', player, { player: 'p1', hours: 48 })).status, 403);
  assert.equal((await post('/api/admin/ban', admin, { player: 'p10', hours: 48 })).status, 409);
  assert.equal((await post('/api/admin/ban', admin, { player: 'p0', hours: 'x' })).status, 409);
  assert.equal((await post('/api/admin/ban', admin, { player: 'p0', hours: 48, reason: 'AFK' })).status, 200);
  assert.equal((await post('/api/queue/join', player)).status, 409);
  assert.deepEqual((await state(player)).banReasons, { p0: 'AFK' });
  assert.deepEqual((await state(admin)).banReasons, { p0: 'AFK' });
  assert.deepEqual((await state(fresh)).banReasons, {});
  assert.equal((await post('/api/admin/unban', admin, { player: 'p0' })).status, 200);
  assert.equal((await post('/api/queue/join', player)).status, 200);
  const profile = await (await fetch(`${url}/api/players/${m.captains.a}`)).json();
  assert.equal(profile.player.mmr, 1025);
  assert.equal(profile.matches[0].delta, 25);
  assert.equal((await fetch(`${url}/api/players/nema`)).status, 404);
  for (const page of ['/leaderboard', '/players/p0']) assert.match(await (await fetch(url + page)).text(), /<!doctype html>/i);
  assert.equal((await (await fetch(`${url}/api/state`)).json()).me, null);
  await post('/api/logout', player);
  assert.equal((await post('/api/queue/join', player)).status, 401);
});
