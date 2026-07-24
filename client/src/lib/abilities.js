export const ABILITY_INFO = {
  swap: { name: 'Swap Places', tier: 5, description: 'Exchange board position with any other player.', needsTarget: true },
  halve: { name: 'Cut Down', tier: 4, description: "Send a target back to half their current space.", needsTarget: true },
  double: { name: 'Double Roll', tier: 3, description: 'Double your move this turn. Play before rolling.', needsTarget: false },
  steal: { name: 'Pickpocket', tier: 3, description: 'Take a random unused ability from a target.', needsTarget: true },
  block: { name: 'Roadblock', tier: 3, description: 'Your current space blocks others for 2 rounds.', needsTarget: false },
  push: { name: 'Shove', tier: 2, description: 'Move forward 2, or send a target back 3.', needsTarget: false, hasMode: true },
  gamble: { name: 'Gamble', tier: 2, description: '4+ moves you up a row, 3 or less moves you down. Play before rolling.', needsTarget: false },
  copy: { name: 'Mimic', tier: 2, description: 'Copy the last ability played by anyone this game.', needsTarget: false },
  hop: { name: 'Hop', tier: 1, description: 'Move forward 1 and draw another ability.', needsTarget: false },
  reroll: { name: 'Second Thoughts', tier: 1, description: 'Reaction: force a reroll of the current roll.', needsTarget: true, reaction: true },
};

export function stars(tier) {
  return '★'.repeat(tier) + '☆'.repeat(5 - tier);
}
