export const TRACK_LENGTH = 100;
export const BOARD_ROWS = 10;
export const BOARD_COLS = 10;
export const HAND_SIZE = 2;
export const CHECKPOINTS = [24, 50, 76];
// Last 10% of the track — matches the original 46-50-of-50 ratio.
export const IMMUNITY_ZONE_START = TRACK_LENGTH - 9;
export const BLOCK_DURATION_ROUNDS = 2;
// Gamble trades your ordinary roll for a fixed ±one-row swing, so the
// threshold is what sets its expected value. At 4+ it was a 50/50 for EV 0
// against the +3.5 of simply rolling — i.e. it cost you ~3.5 spaces every
// time you played it. At 3+ it wins 2/3 of the time for EV +3.33, which makes
// it an essentially free conversion of a steady roll into a big swing:
// no longer a trap, and still a gamble.
export const GAMBLE_THRESHOLD = 3;
export const DISCONNECT_TIMEOUT_MS = 30_000;
