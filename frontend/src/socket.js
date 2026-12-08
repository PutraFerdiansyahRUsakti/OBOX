import { io } from 'socket.io-client';
import { API_URL, getAuthToken } from './api';

const IS_VERCEL_SERVERLESS = /\.vercel\.app(\/|$)/i.test(API_URL);

export function createRoomSocket(room) {
  // Vercel Serverless tidak mendukung WebSocket persisten; langsung pakai mode polling agar Console bersih.
  // Di localhost atau server non-Vercel (VPS/Render/Azure), Socket.io tetap aktif penuh.
  if (IS_VERCEL_SERVERLESS) {
    return {
      connected: false,
      on() { return this; },
      off() { return this; },
      emit() { return this; },
      disconnect() {},
    };
  }

  return io(API_URL, {
    query: { room },
    auth: { token: getAuthToken() },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 2,
    reconnectionDelay: 1500,
  });
}
