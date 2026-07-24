import { io } from 'socket.io-client';

// Same-origin connection: in dev, Vite's proxy forwards /socket.io to the
// Express server; in production, Express serves this bundle directly.
export const socket = io({ autoConnect: true });
