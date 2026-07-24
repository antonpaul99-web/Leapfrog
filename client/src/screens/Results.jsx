import { ABILITY_INFO } from '../lib/abilities';

export default function Results({ game }) {
  const finalOrder = [...game.players].sort((a, b) => a.finishRank - b.finishRank);

  const sabotageSpaces = {};
  game.players.forEach((p) => (sabotageSpaces[p.id] = 0));
  for (const play of game.abilitiesPlayed) {
    for (const [pid, delta] of Object.entries(play.deltas || {})) {
      sabotageSpaces[pid] = (sabotageSpaces[pid] || 0) + delta;
    }
  }

  const abilitiesPlayedCount = {};
  game.players.forEach((p) => (abilitiesPlayedCount[p.id] = 0));
  for (const play of game.abilitiesPlayed) {
    abilitiesPlayedCount[play.playerId] = (abilitiesPlayedCount[play.playerId] || 0) + 1;
  }

  return (
    <div className="screen">
      <h1>Game over</h1>
      <div className="results-table-wrap">
        <table className="results-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Player</th>
              <th>Abilities</th>
              <th>Sabotage</th>
              <th>Longest lead</th>
            </tr>
          </thead>
          <tbody>
            {finalOrder.map((p) => {
              const sabotage = sabotageSpaces[p.id] || 0;
              return (
                <tr key={p.id}>
                  <td>{p.finishRank}</td>
                  <td>{p.name}</td>
                  <td>{abilitiesPlayedCount[p.id] || 0}</td>
                  <td className={sabotage > 0 ? 'stat-positive' : sabotage < 0 ? 'stat-negative' : ''}>
                    {sabotage > 0 ? `+${sabotage}` : sabotage}
                  </td>
                  <td>{game.longestLead[p.id] || 0} turns</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {game.abilitiesPlayed.length > 0 && (
        <div className="log">
          <p className="dim">Abilities played this game:</p>
          {game.abilitiesPlayed.map((play, i) => {
            const actor = game.players.find((p) => p.id === play.playerId)?.name ?? '?';
            const target = play.targetId ? game.players.find((p) => p.id === play.targetId)?.name : null;
            return (
              <p key={i} className="log-line">
                {actor} played {ABILITY_INFO[play.abilityId]?.name ?? play.abilityId}
                {target ? ` on ${target}` : ''}
              </p>
            );
          })}
        </div>
      )}
    </div>
  );
}
