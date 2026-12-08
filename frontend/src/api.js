export const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:3000';

const TOKEN_KEY = 'orangebox_auth_token';
const USER_KEY = 'orangebox_auth_user';

export function getAuthToken() {
  return localStorage.getItem(TOKEN_KEY) || '';
}

export function getStoredUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function setAuthSession(token, user) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function getDefaultRouteForRole(role) {
  if (role === 'kitchen') return '/kitchen';
  if (role === 'manager') return '/dashboard';
  return '/order';
}

async function request(path, options = {}) {
  const token = getAuthToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  const res = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && path !== '/api/auth/login') {
      clearAuthSession();
      window.location.href = '/login';
    }
    throw new Error(data.error || `Permintaan gagal (HTTP ${res.status}).`);
  }
  return data;
}

export function login(username, password) {
  return request('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function fetchMenu(station) {
  const qs = station ? `?station=${encodeURIComponent(station)}` : '';
  return request(`/api/menu${qs}`);
}

export function updateMenuPhoto(menuId, imageUrl) {
  return request(`/api/menu/${menuId}/photo`, {
    method: 'PATCH',
    body: JSON.stringify({ image_url: imageUrl }),
  });
}

export function fetchTickets(station) {
  const qs = station ? `?station=${encodeURIComponent(station)}` : '';
  return request(`/api/tickets${qs}`);
}

export function fetchOrders(tabStatus) {
  const qs = tabStatus ? `?tab_status=${encodeURIComponent(tabStatus)}` : '';
  return request(`/api/orders${qs}`);
}

export function fetchOrderStats() {
  return request('/api/orders/stats');
}

export function updateOrderTabStatus(orderId, tabStatus) {
  return request(`/api/orders/${orderId}/tab`, {
    method: 'PATCH',
    body: JSON.stringify({ tab_status: tabStatus }),
  });
}

export function cancelOrderItem(orderId, itemId, qty = 1) {
  return request(`/api/orders/${orderId}/items/${itemId}?qty=${encodeURIComponent(qty)}`, {
    method: 'DELETE',
  });
}

export function createOrder(payload) {
  return request('/api/orders', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateTicketStatus(ticketId, status) {
  return request(`/api/tickets/${ticketId}/status`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
  });
}

export function markTicketServed(ticketId) {
  return request(`/api/tickets/${ticketId}/serve`, {
    method: 'PATCH',
  });
}

export function markAllTicketsServed() {
  return request('/api/tickets/serve-all', {
    method: 'PATCH',
  });
}

export function estimateOrderTime(items) {
  return request('/api/estimate', {
    method: 'POST',
    body: JSON.stringify({ items }),
  });
}

export function fetchSettings() {
  return request('/api/settings');
}

export function updateDayCutoff(dayCutoff) {
  return request('/api/settings/day-cutoff', {
    method: 'PUT',
    body: JSON.stringify({ day_cutoff: dayCutoff }),
  });
}

export function formatRupiah(amount) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount || 0);
}

export function formatTime(isoString) {
  if (!isoString) return '-';
  return new Date(isoString).toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function formatTableLabel(tableNumber) {
  const val = String(tableNumber || '').trim();
  if (!val) return '-';
  if (/^take\s*away$/i.test(val)) return 'Takeaway';
  return `Meja ${val}`;
}
