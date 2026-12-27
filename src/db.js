import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS players (
      steam_id   TEXT PRIMARY KEY,
      name       TEXT NOT NULL,
      avatar     TEXT NOT NULL DEFAULT '',
      mmr        INTEGER NOT NULL,
      wins       INTEGER NOT NULL DEFAULT 0,
      losses     INTEGER NOT NULL DEFAULT 0,
      approved   INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS queue (
      steam_id  TEXT PRIMARY KEY REFERENCES players(steam_id),
      position  REAL NOT NULL,
      joined_at INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS matches (
      id            INTEGER PRIMARY KEY,
      status        TEXT NOT NULL,
      state         TEXT NOT NULL,
      winner        TEXT,
      delta         INTEGER,
      dota_match_id TEXT,
      created_at    INTEGER NOT NULL,
      finished_at   INTEGER
    );
    CREATE INDEX IF NOT EXISTS matches_status ON matches(status);
    -- Jedan red po igraču za svaki završen meč: ishod i promena MMR-a.
    CREATE TABLE IF NOT EXISTS match_players (
      match_id INTEGER NOT NULL REFERENCES matches(id),
      steam_id TEXT NOT NULL REFERENCES players(steam_id),
      team     TEXT NOT NULL,
      won      INTEGER NOT NULL,
      delta    INTEGER NOT NULL,
      PRIMARY KEY (match_id, steam_id)
    );
    CREATE INDEX IF NOT EXISTS match_players_by_player ON match_players(steam_id, match_id DESC);
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      steam_id   TEXT NOT NULL REFERENCES players(steam_id),
      expires_at INTEGER NOT NULL
    );
  `);
  // Kolone dodate posle prve verzije.
  const has = new Set(db.prepare('PRAGMA table_info(players)').all().map((c) => c.name));
  if (!has.has('banned_until')) db.exec('ALTER TABLE players ADD COLUMN banned_until INTEGER');
  if (!has.has('ban_reason')) db.exec("ALTER TABLE players ADD COLUMN ban_reason TEXT NOT NULL DEFAULT ''");
  // Dota MMR koji je igrač prijavio i dokle je stigla potvrda: '', pending, rejected, confirmed.
  if (!has.has('mmr_claim')) db.exec("ALTER TABLE players ADD COLUMN mmr_claim INTEGER; ALTER TABLE players ADD COLUMN mmr_status TEXT NOT NULL DEFAULT ''");
  if (!db.prepare('PRAGMA table_info(queue)').all().some((c) => c.name === 'joined_at')) {
    db.exec('ALTER TABLE queue ADD COLUMN joined_at INTEGER NOT NULL DEFAULT 0');
    db.prepare('UPDATE queue SET joined_at = ?').run(Date.now());
  }
  // Verzija 1: potvrđen Dota MMR je ranije bio uračunat u MMR lige. Sada su odvojeni, pa se ovde jednom oduzme.
  if (db.prepare('PRAGMA user_version').get().user_version < 1) {
    db.exec("BEGIN; UPDATE players SET mmr = mmr - (mmr_claim - 1000) WHERE mmr_status = 'confirmed'; PRAGMA user_version = 1; COMMIT");
  }
  // Mečevi odigrani pre nego što je postojala tabela match_players.
  const missing = db.prepare("SELECT * FROM matches WHERE status = 'finished' AND id NOT IN (SELECT match_id FROM match_players)").all();
  for (const m of missing) saveMatchPlayers(db, m.id, JSON.parse(m.state).teams, m.winner, m.delta);
  return db;
}

export function saveMatchPlayers(db, matchId, teams, winner, delta) {
  db.prepare('DELETE FROM match_players WHERE match_id = ?').run(matchId);
  if (!winner) return;
  const ins = db.prepare('INSERT INTO match_players (match_id, steam_id, team, won, delta) VALUES (?, ?, ?, ?, ?)');
  for (const team of ['a', 'b']) {
    const won = team === winner;
    for (const id of teams[team]) ins.run(matchId, id, team, won ? 1 : 0, won ? delta : -delta);
  }
}

export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
