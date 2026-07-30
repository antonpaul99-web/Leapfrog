import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// data/ holds only gitignored .db files, so git — which cannot track an empty
// directory — leaves it out of a fresh clone entirely. SQLite will not create a
// missing parent directory, so without this the very first open on a clean
// checkout (a hosted deploy, a new machine, CI) dies with SQLITE_CANTOPEN.
const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'leapfrog.db'));

db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS games (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT,
    player_count INTEGER NOT NULL,
    turn_count INTEGER NOT NULL,
    finished_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS game_players (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    player_name TEXT NOT NULL,
    finish_rank INTEGER,
    abilities_played INTEGER NOT NULL,
    longest_lead INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ability_plays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    game_id INTEGER NOT NULL REFERENCES games(id),
    ability_id TEXT NOT NULL,
    player_name TEXT NOT NULL,
    target_name TEXT
  );
`);

const insertGame = db.prepare(
  `INSERT INTO games (room_code, player_count, turn_count, finished_at) VALUES (?, ?, ?, ?)`
);
const insertPlayer = db.prepare(
  `INSERT INTO game_players (game_id, player_name, finish_rank, abilities_played, longest_lead) VALUES (?, ?, ?, ?, ?)`
);
const insertAbilityPlay = db.prepare(
  `INSERT INTO ability_plays (game_id, ability_id, player_name, target_name) VALUES (?, ?, ?, ?)`
);

const recordGameTx = db.transaction((roomCode, gameState) => {
  const gameId = insertGame.run(roomCode, gameState.players.length, gameState.turnCount, new Date().toISOString())
    .lastInsertRowid;

  for (const p of gameState.players) {
    const abilitiesPlayedCount = gameState.abilitiesPlayed.filter((a) => a.playerId === p.id).length;
    insertPlayer.run(gameId, p.name, p.finishRank, abilitiesPlayedCount, gameState.longestLead[p.id] || 0);
  }

  for (const play of gameState.abilitiesPlayed) {
    const playerName = gameState.players.find((p) => p.id === play.playerId)?.name ?? 'Unknown';
    const targetName = play.targetId ? (gameState.players.find((p) => p.id === play.targetId)?.name ?? null) : null;
    insertAbilityPlay.run(gameId, play.abilityId, playerName, targetName);
  }
});

export function recordCompletedGame(roomCode, gameState) {
  recordGameTx(roomCode, gameState);
}

export function getRecentGames(limit = 20) {
  const games = db.prepare(`SELECT * FROM games ORDER BY id DESC LIMIT ?`).all(limit);
  const playersByGame = db.prepare(
    `SELECT player_name, finish_rank, abilities_played, longest_lead FROM game_players WHERE game_id = ? ORDER BY finish_rank ASC`
  );
  return games.map((g) => ({ ...g, players: playersByGame.all(g.id) }));
}
