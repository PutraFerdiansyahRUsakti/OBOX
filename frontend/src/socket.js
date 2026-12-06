import { io } from 'socket.io-client';
import { API_URL, getAuthToken } from './api';

export function createRoomSocket(room) {
  return io(API_URL, {
    query: { room },
    auth: { token: getAuthToken() },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: 2,
    reconnectionDelay: 1500,
  });
}
