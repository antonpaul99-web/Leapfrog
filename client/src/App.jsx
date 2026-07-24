import { useEffect, useState } from 'react';
import { socket } from './socket';
import Lobby from './screens/Lobby.jsx';
import Game from './screens/Game.jsx';
import './App.css';

function App() {
  const [roomState, setRoomState] = useState(null);
  const [gameState, setGameState] = useState(null);
  const [playerId, setPlayerId] = useState(null);

  useEffect(() => {
    function handleRoomState(state) {
      setRoomState(state);
    }
    function handleGameState(state) {
      setGameState(state);
    }
    socket.on('room_state', handleRoomState);
    socket.on('game_state', handleGameState);
    socket.on('connect', () => setPlayerId(socket.id));
    if (socket.connected) setPlayerId(socket.id);
    return () => {
      socket.off('room_state', handleRoomState);
      socket.off('game_state', handleGameState);
    };
  }, []);

  if (roomState?.started) {
    return <Game game={gameState} playerId={playerId} />;
  }

  return <Lobby roomState={roomState} playerId={playerId} />;
}

export default App;
