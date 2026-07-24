export const TRACK_LENGTH = 100;
export const BOARD_ROWS = 10;
export const BOARD_COLS = 10;
export const IMMUNITY_ZONE_START = TRACK_LENGTH - 9;

// Boustrophedon layout: row 0 left-to-right, row 1 right-to-left, etc.
export function spaceToRowCol(space) {
  const idx = space - 1;
  const row = Math.floor(idx / BOARD_COLS);
  const posInRow = idx % BOARD_COLS;
  const col = row % 2 === 0 ? posInRow : BOARD_COLS - 1 - posInRow;
  return { row, col };
}

export const PAWN_COLORS = [
  '#e2645a',
  '#5ec2a6',
  '#e0b23c',
  '#7a9cff',
  '#c084fc',
  '#5ec7e0',
  '#e08ad0',
  '#9fd35c',
  '#f08a4b',
  '#8a8fef',
  '#4fd1a5',
  '#e0637e',
];

export function pawnColor(index) {
  return PAWN_COLORS[index % PAWN_COLORS.length];
}
