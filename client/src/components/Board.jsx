import { TRACK_LENGTH, BOARD_ROWS, spaceToRowCol, pawnColor } from '../lib/board';

export default function Board({ players, activePlayerId, hitMap = {} }) {
  const cells = Array.from({ length: TRACK_LENGTH }, (_, i) => i + 1);
  const atStart = players.filter((p) => p.position === 0);

  return (
    <div className="board-wrap">
      {atStart.length > 0 && (
        <div className="start-strip">
          <span className="dim">Start:</span>
          {atStart.map((p) => (
            <Pawn key={p.id} player={p} index={players.indexOf(p)} active={p.id === activePlayerId} hit={hitMap[p.id]} />
          ))}
        </div>
      )}
      <div className="board" style={{ '--rows': BOARD_ROWS }}>
        {cells.map((space) => {
          const { row, col } = spaceToRowCol(space);
          const occupants = players.filter((p) => p.position === space);
          return (
            <div
              key={space}
              className="cell"
              style={{ gridColumn: col + 1, gridRow: BOARD_ROWS - row }}
            >
              <span className="cell-number">{space}</span>
              <div className="cell-pawns">
                {occupants.map((p) => (
                  <Pawn key={p.id} player={p} index={players.indexOf(p)} active={p.id === activePlayerId} hit={hitMap[p.id]} />
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Pawn({ player, index, active, hit }) {
  return (
    <span
      className={`pawn${active ? ' pawn-active' : ''}${player.finished ? ' pawn-finished' : ''}${hit ? ' pawn-hit' : ''}`}
      style={{ background: pawnColor(index) }}
      title={player.name}
    >
      {player.name.slice(0, 1).toUpperCase()}
    </span>
  );
}
