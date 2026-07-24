import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server } from 'socket.io';
import { createRoom, joinRoom, startGame, removePlayer, findRoomBySocket, getRoom, toPublicState } from './rooms.js';
import { createInitialState, reducer } from './game/engine.js';
import { DISCONNECT_TIMEOUT_MS } from './game/config.js';
import { recordCompletedGame, getRecentGames } from './db.js';

const PORT = process.env.PORT || 3001;
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: { origin: '*' },
});

// If the client has been built (production deploy, or someone ran `npm run
// build` in client/ for local testing), serve it directly from this same
// server — one process, one origin, no separate dev proxy needed. In plain
// local dev (client run via its own Vite dev server) this is simply inert.
const clientDist = path.join(__dirname, '..', 'client', 'dist');
const clientIndexHtml = path.join(clientDist, 'index.html');
const hasClientBuild = fs.existsSync(clientIndexHtml);
if (hasClientBuild) {
  app.use(express.static(clientDist));
}

app.get('/health', (_req, res) => res.json({ ok: true }));
app.get('/api/history', (_req, res) => res.json(getRecentGames()));

if (hasClientBuild) {
  app.get('*', (_req, res) => res.sendFile(clientIndexHtml));
}

function broadcastRoom(room) {
  io.to(room.code).emit('room_state', toPublicState(room));
}

function broadcastGame(room) {
  io.to(room.code).emit('game_state', { roomCode: room.code, ...room.game });
}

function maybeRecordFinishedGame(room) {
  if (room.game?.phase === 'finished' && !room.historyRecorded) {
    room.historyRecorded = true;
    try {
      recordCompletedGame(room.code, room.game);
    } catch (err) {
      console.error('Failed to record game history:', err.message);
    }
  }
}

// Lets a player who dropped mid-game rejoin with the same name and reclaim
// their pawn, hand, and position on a fresh socket connection.
function tryReclaimPlayer(room, name, newSocketId) {
  if (!room.game) return false;
  const match = room.game.players.find(
    (p) => !p.connected && p.name.toLowerCase() === name.toLowerCase()
  );
  if (!match) return false;

  const oldPlayerId = match.id;
  room.game = reducer(room.game, { type: 'RECLAIM_PLAYER', oldPlayerId, newPlayerId: newSocketId });

  room.players.delete(oldPlayerId);
  room.players.set(newSocketId, { id: newSocketId, name: match.name, connected: true });
  if (room.hostId === oldPlayerId) {
    room.hostId = newSocketId;
  }
  return true;
}

io.on('connection', (socket) => {
  socket.on('create_room', ({ name }, callback) => {
    const cleanName = String(name || '').trim().slice(0, 20);
    if (!cleanName) {
      return callback({ ok: false, error: 'Name is required' });
    }
    const room = createRoom(socket.id, cleanName);
    socket.join(room.code);
    callback({ ok: true, roomCode: room.code, playerId: socket.id });
    broadcastRoom(room);
  });

  socket.on('join_room', ({ name, roomCode }, callback) => {
    const cleanName = String(name || '').trim().slice(0, 20);
    const cleanCode = String(roomCode || '').trim().toUpperCase();
    if (!cleanName) {
      return callback({ ok: false, error: 'Name is required' });
    }

    const existingRoom = getRoom(cleanCode);
    if (existingRoom?.started) {
      if (tryReclaimPlayer(existingRoom, cleanName, socket.id)) {
        socket.join(existingRoom.code);
        callback({ ok: true, roomCode: existingRoom.code, playerId: socket.id });
        broadcastRoom(existingRoom);
        broadcastGame(existingRoom);
        return;
      }
      return callback({ ok: false, error: 'Game already started' });
    }

    try {
      const room = joinRoom(cleanCode, socket.id, cleanName);
      socket.join(room.code);
      callback({ ok: true, roomCode: room.code, playerId: socket.id });
      broadcastRoom(room);
    } catch (err) {
      callback({ ok: false, error: err.message });
    }
  });

  socket.on('start_game', ({ roomCode }, callback) => {
    try {
      const room = startGame(roomCode, socket.id);
      room.game = createInitialState([...room.players.values()]);
      broadcastRoom(room);
      broadcastGame(room);
      callback?.({ ok: true });
    } catch (err) {
      callback?.({ ok: false, error: err.message });
    }
  });

  socket.on('game_action', (action, callback) => {
    const room = findRoomBySocket(socket.id);
    if (!room || !room.game) {
      return callback?.({ ok: false, error: 'No active game' });
    }
    try {
      room.game = reducer(room.game, { ...action, playerId: socket.id });
      broadcastGame(room);
      maybeRecordFinishedGame(room);
      callback?.({ ok: true });
    } catch (err) {
      callback?.({ ok: false, error: err.message });
    }
  });

  socket.on('disconnect', () => {
    const room = findRoomBySocket(socket.id);
    if (!room) return;

    if (room.game && room.game.phase === 'playing') {
      try {
        room.game = reducer(room.game, { type: 'SET_CONNECTED', playerId: socket.id, connected: false });
        broadcastGame(room);
      } catch {
        // Player wasn't part of the active game state; nothing to update.
      }
      setTimeout(() => {
        const stillRoom = getRoom(room.code);
        if (!stillRoom || !stillRoom.game || stillRoom.game.phase !== 'playing') return;
        const player = stillRoom.game.players.find((p) => p.id === socket.id);
        if (!player || player.connected) return;
        const isTheirTurn = stillRoom.game.players[stillRoom.game.turnIndex]?.id === socket.id;
        if (!isTheirTurn) return;
        try {
          stillRoom.game = reducer(stillRoom.game, { type: 'FORFEIT_TURN', playerId: socket.id });
          broadcastGame(stillRoom);
          maybeRecordFinishedGame(stillRoom);
        } catch {
          // Turn may have already moved on by the time the timer fired.
        }
      }, DISCONNECT_TIMEOUT_MS);
      return;
    }

    const updated = removePlayer(room.code, socket.id);
    if (updated) broadcastRoom(updated);
  });
});

function getLanAddress() {
  const nets = networkInterfaces();
  for (const iface of Object.values(nets)) {
    for (const net of iface || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'localhost';
}

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Leapfrog server listening on port ${PORT}`);
  if (hasClientBuild) {
    console.log('Serving the built client from client/dist — this one process is the whole app.');
  } else {
    const ip = getLanAddress();
    console.log(`No client build found — during development, players join via the client dev server (npm run dev in client/), reachable at http://${ip}:5173`);
  }
});
