import { useEffect, useState } from 'react';
import QRCode from 'react-qr-code';
import { socket } from '../socket';

export default function Lobby({ roomState, playerId }) {
  const [name, setName] = useState('');
  const [joinCode, setJoinCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get('room');
    if (fromUrl) setJoinCode(fromUrl.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4));
  }, []);

  const inRoom = Boolean(roomState);

  function createRoom(e) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError('');
    socket.emit('create_room', { name }, (res) => {
      setBusy(false);
      if (!res.ok) setError(res.error);
    });
  }

  function joinRoom(e) {
    e.preventDefault();
    if (!name.trim() || !joinCode.trim()) return;
    setBusy(true);
    setError('');
    socket.emit('join_room', { name, roomCode: joinCode }, (res) => {
      setBusy(false);
      if (!res.ok) setError(res.error);
    });
  }

  function startGame() {
    setError('');
    socket.emit('start_game', { roomCode: roomState.roomCode }, (res) => {
      if (res && !res.ok) setError(res.error);
    });
  }

  if (!inRoom) {
    const needsName = !name.trim();
    const needsCode = joinCode.length !== 4;

    return (
      <div className="screen">
        <h1>Leapfrog</h1>
        <form className="form" onSubmit={createRoom}>
          <label htmlFor="name">Your name (needed for both creating and joining)</label>
          <input
            id="name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={20}
            placeholder="e.g. Ada"
            autoComplete="off"
          />

          <button type="submit" disabled={busy || needsName}>
            Create room
          </button>
          {needsName && <p className="hint">Enter your name above first</p>}

          <div className="divider">or</div>

          <label htmlFor="code">Room code</label>
          <input
            id="code"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ''))}
            maxLength={4}
            placeholder="ABCD"
            className="code-input"
            autoComplete="off"
          />
          <button
            type="button"
            onClick={joinRoom}
            disabled={busy || needsName || needsCode}
          >
            Join room
          </button>
          {!needsName && needsCode && <p className="hint">Room code must be 4 letters</p>}
          {needsName && joinCode.length > 0 && <p className="hint">Enter your name above first</p>}

          {error && <p className="error">{error}</p>}
        </form>
      </div>
    );
  }

  const isHost = roomState.hostId === playerId;
  const joinUrl = `${window.location.origin}/?room=${roomState.roomCode}`;

  return (
    <div className="screen">
      <h1>Room {roomState.roomCode}</h1>
      <p className="dim">Share this code, or scan to join, with other players.</p>

      <div className="qr-wrap">
        <QRCode value={joinUrl} size={160} fgColor="#14161c" bgColor="#e8e9ed" />
      </div>

      <ul className="player-list">
        {roomState.players.map((p) => (
          <li key={p.id} className="player-chip">
            <span>{p.name}</span>
            {p.id === roomState.hostId && <span className="badge">host</span>}
          </li>
        ))}
      </ul>

      {isHost ? (
        <button
          onClick={startGame}
          disabled={roomState.players.length < 2}
        >
          {roomState.players.length < 2 ? 'Waiting for more players…' : 'Start game'}
        </button>
      ) : (
        <p className="dim">Waiting for the host to start the game…</p>
      )}

      {error && <p className="error">{error}</p>}
    </div>
  );
}
