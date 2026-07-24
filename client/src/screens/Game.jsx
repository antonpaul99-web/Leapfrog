import { useState } from 'react';
import { socket } from '../socket';
import Board from '../components/Board.jsx';
import { ABILITY_INFO, stars } from '../lib/abilities';
import { IMMUNITY_ZONE_START } from '../lib/board';
import { useAnimatedPositions } from '../lib/useAnimatedPositions';
import Results from './Results.jsx';

export default function Game({ game, playerId }) {
  const [error, setError] = useState('');
  const [selectedAbility, setSelectedAbility] = useState(null); // abilityId awaiting a target
  const [pushMode, setPushMode] = useState(null); // 'forward' | 'back' | null
  const { positions: animatedPositions, hit } = useAnimatedPositions(game?.players ?? []);

  if (!game) {
    return (
      <div className="screen">
        <p className="dim">Loading game…</p>
      </div>
    );
  }

  function act(action) {
    setError('');
    socket.emit('game_action', action, (res) => {
      if (res && !res.ok) setError(res.error);
    });
  }

  if (game.phase === 'finished') {
    return <Results game={game} />;
  }

  const active = game.players[game.turnIndex];
  const isMyTurn = active.id === playerId;
  const me = game.players.find((p) => p.id === playerId);
  const rollPending = game.turn.dice !== null;
  const animatedPlayers = game.players.map((p) => ({ ...p, position: animatedPositions[p.id] ?? p.position }));

  function clearSelection() {
    setSelectedAbility(null);
    setPushMode(null);
  }

  function playAbility(abilityId, targetId, payload) {
    act({ type: 'PLAY_ABILITY', abilityId, targetId, payload });
    clearSelection();
  }

  // What Mimic would actually resolve to right now, if played.
  const copiedId = game.lastAbilityPlayed?.id;
  const copiedInfo = copiedId ? ABILITY_INFO[copiedId] : null;

  function handleCardTap(abilityId) {
    const info = ABILITY_INFO[abilityId];

    if (info.reaction) {
      if (!rollPending) return;
      playAbility(abilityId, active.id);
      return;
    }
    if (abilityId === 'push') {
      setSelectedAbility('push');
      setPushMode(null);
      return;
    }
    if (abilityId === 'copy') {
      if (!copiedInfo) {
        playAbility('copy'); // nothing to copy yet — let the server explain why
        return;
      }
      if (copiedInfo.hasMode || copiedInfo.needsTarget) {
        setSelectedAbility('copy');
        setPushMode(null);
      } else {
        playAbility('copy');
      }
      return;
    }
    if (info.needsTarget) {
      setSelectedAbility(abilityId);
    } else {
      playAbility(abilityId);
    }
  }

  function targetReason(p, underlyingAbilityId) {
    if (p.id === playerId) return 'Cannot target yourself';
    if (p.finished) return 'Already finished';
    if (p.position >= IMMUNITY_ZONE_START) return 'In the immunity zone';
    if (underlyingAbilityId === 'steal' && p.hand.length === 0) return 'Has no abilities';
    return null;
  }

  // submitAbilityId is what actually gets sent to the server (e.g. "copy");
  // displayInfo/underlyingAbilityId describe the effect the player is really
  // choosing a target for (e.g. Mimic-ing Swap Places should read "Swap Places",
  // and its target-legality rules — like steal's "has no abilities" — should
  // follow the underlying ability, not "copy" itself).
  function renderTargetPicker(submitAbilityId, payload, displayInfo, underlyingAbilityId) {
    const info = displayInfo || ABILITY_INFO[submitAbilityId];
    const reasonAbilityId = underlyingAbilityId || submitAbilityId;
    return (
      <div className="target-picker">
        <p className="dim">Choose a target for {info.name}:</p>
        <div className="row">
          {game.players.map((p) => {
            const reason = targetReason(p, reasonAbilityId);
            return (
              <button key={p.id} disabled={!!reason} title={reason || ''} onClick={() => playAbility(submitAbilityId, p.id, payload)}>
                {p.name}
                {reason ? ` (${reason})` : ''}
              </button>
            );
          })}
        </div>
        <button className="cancel" onClick={clearSelection}>
          Cancel
        </button>
      </div>
    );
  }

  return (
    <div className="screen game-screen">
      <Board players={animatedPlayers} activePlayerId={active.id} hitMap={hit} />

      <p className="turn-banner">
        {isMyTurn ? 'Your turn' : `${active.name}'s turn`}
        {!active.connected && ' (disconnected)'}
      </p>

      {rollPending && <p className="dim">Rolled: {game.turn.dice}</p>}

      {isMyTurn && !rollPending && <button onClick={() => act({ type: 'ROLL' })}>Roll dice</button>}

      {isMyTurn && rollPending && <button onClick={() => act({ type: 'RESOLVE_TURN' })}>Confirm move</button>}

      {me?.pendingCatchupChoice && (
        <div className="catchup-choice">
          <p>You're behind! Choose one ability to keep:</p>
          <div className="row">
            {me.pendingCatchupChoice.map((id, i) => (
              <button key={i} onClick={() => act({ type: 'CHOOSE_CATCHUP_ABILITY', chosenAbilityId: id })}>
                {ABILITY_INFO[id].name} {stars(ABILITY_INFO[id].tier)}
              </button>
            ))}
          </div>
        </div>
      )}

      {me?.hand?.length > 0 && !selectedAbility && (
        <div className="hand">
          <p className="dim">Your abilities:</p>
          <div className="hand-cards">
            {me.hand.map((id, i) => {
              const info = ABILITY_INFO[id];
              const disabled = info.reaction ? !rollPending : !isMyTurn;
              const reason = info.reaction ? 'No roll to react to right now' : "It isn't your turn";
              return (
                <button
                  key={i}
                  className="ability-card"
                  onClick={() => handleCardTap(id)}
                  disabled={disabled}
                  title={disabled ? reason : info.description}
                >
                  <span className="ability-tier">{stars(info.tier)}</span>
                  <span className="ability-name">{info.name}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {(() => {
        const copyingPush = selectedAbility === 'copy' && copiedInfo?.hasMode;
        const isPushFlow = selectedAbility === 'push' || copyingPush;

        if (isPushFlow && pushMode === null) {
          return (
            <div className="target-picker">
              <p className="dim">{copyingPush ? 'Mimic Shove' : 'Shove'}: choose an effect</p>
              <div className="row">
                <button onClick={() => playAbility(selectedAbility, null, { mode: 'forward' })}>Move forward 2</button>
                <button onClick={() => setPushMode('back')}>Send someone back 3</button>
              </div>
              <button className="cancel" onClick={clearSelection}>
                Cancel
              </button>
            </div>
          );
        }
        if (isPushFlow && pushMode === 'back') {
          return renderTargetPicker(selectedAbility, { mode: 'back' }, ABILITY_INFO.push, 'push');
        }
        if (selectedAbility === 'copy' && !copyingPush && copiedInfo?.needsTarget) {
          return renderTargetPicker('copy', undefined, copiedInfo, copiedId);
        }
        if (selectedAbility && selectedAbility !== 'push' && selectedAbility !== 'copy') {
          return renderTargetPicker(selectedAbility);
        }
        return null;
      })()}

      {error && <p className="error">{error}</p>}

      <div className="log">
        {game.log.slice(-8).map((line, i) => (
          <p key={i} className="log-line">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}
