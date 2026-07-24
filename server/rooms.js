import { randomInt } from 'node:crypto';

const CODE_LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const CODE_LENGTH = 4;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 12;

const rooms = new Map();

function generateRoomCode() {
  let code;
  do {
    code = Array.from({ length: CODE_LENGTH }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
  } while (rooms.has(code));
  return code;
}

export function getRoom(code) {
  return rooms.get(code);
}

export function createRoom(hostSocketId, hostName) {
  const code = generateRoomCode();
  const room = {
    code,
    hostId: hostSocketId,
    started: false,
    players: new Map(),
    game: null,
    historyRecorded: false,
  };
  room.players.set(hostSocketId, { id: hostSocketId, name: hostName, connected: true });
  rooms.set(code, room);
  return room;
}

export function joinRoom(code, socketId, name) {
  const room = rooms.get(code);
  if (!room) {
    throw new Error('Room not found');
  }
  if (room.started) {
    throw new Error('Game already started');
  }
  if (room.players.size >= MAX_PLAYERS) {
    throw new Error('Room is full');
  }
  const nameTaken = [...room.players.values()].some(
    (p) => p.name.toLowerCase() === name.toLowerCase()
  );
  if (nameTaken) {
    throw new Error('Name already taken in this room');
  }
  room.players.set(socketId, { id: socketId, name, connected: true });
  return room;
}

export function startGame(code, socketId) {
  const room = rooms.get(code);
  if (!room) {
    throw new Error('Room not found');
  }
  if (room.hostId !== socketId) {
    throw new Error('Only the host can start the game');
  }
  if (room.players.size < MIN_PLAYERS) {
    throw new Error(`Need at least ${MIN_PLAYERS} players to start`);
  }
  room.started = true;
  return room;
}

// Removes a player from a room. If the host leaves, promotes the
// longest-tenured remaining player. Deletes the room once it's empty.
export function removePlayer(code, socketId) {
  const room = rooms.get(code);
  if (!room) return null;
  room.players.delete(socketId);
  if (room.players.size === 0) {
    rooms.delete(code);
    return null;
  }
  if (room.hostId === socketId) {
    room.hostId = room.players.keys().next().value;
  }
  return room;
}

export function findRoomBySocket(socketId) {
  for (const room of rooms.values()) {
    if (room.players.has(socketId)) return room;
  }
  return null;
}

export function toPublicState(room) {
  return {
    roomCode: room.code,
    hostId: room.hostId,
    started: room.started,
    players: [...room.players.values()],
  };
}
