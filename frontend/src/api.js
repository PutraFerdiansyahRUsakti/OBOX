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

export function createMenuItem(payload) {
  return request('/api/menu', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function deleteMenuItem(menuId) {
  return request(`/api/menu/${menuId}`, {
    method: 'DELETE',
  });
}

export function updateMenuPhoto(menuId, imageUrl) {
  return request(`/api/menu/${menuId}/photo`, {
    method: 'PATCH',
    body: JSON.stringify({ image_url: imageUrl }),
  });
}

export function fetchDiscountCampaigns() {
  return request('/api/discounts');
}

export function createDiscountCampaign(payload) {
  return request('/api/discounts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateDiscountCampaign(id, payload) {
  return request(`/api/discounts/${id}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export function deleteDiscountCampaign(id) {
  return request(`/api/discounts/${id}`, {
    method: 'DELETE',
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

export function updateOrderTabStatus(orderId, tabStatus, payment = null) {
  const payload = { tab_status: tabStatus };
  if (payment?.payment_method) {
    payload.payment_method = payment.payment_method;
  }
  if (Array.isArray(payment?.payment_breakdown)) {
    payload.payment_breakdown = payment.payment_breakdown;
  }
  if (payment?.discount_type) {
    payload.discount_type = payment.discount_type;
    payload.discount_value = Number(payment.discount_value) || 0;
  }
  return request(`/api/orders/${orderId}/tab`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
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

export function parseOrderText(text) {
  return request('/api/estimate/parse-order', {
    method: 'POST',
    body: JSON.stringify({ text }),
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

export const PAYMENT_METHODS = [
  { key: 'qris', label: 'QRIS' },
  { key: 'debit', label: 'Debit' },
  { key: 'cash', label: 'Cash' },
  { key: 'gopay', label: 'GoPay' },
  { key: 'shopeepay', label: 'ShopeePay' },
];

export const PAYMENT_METHOD_LABELS = {
  qris: 'QRIS',
  debit: 'Debit',
  cash: 'Cash',
  gopay: 'GoPay',
  shopeepay: 'ShopeePay',
  mixed: 'Mixed',
  unspecified: 'Belum Tercatat',
};

export function formatPaymentSummary(order) {
  if (!order?.payment_method) return null;
  if (order.payment_method === 'mixed' && Array.isArray(order.payment_breakdown) && order.payment_breakdown.length > 0) {
    const parts = order.payment_breakdown.map(
      (p) => `${PAYMENT_METHOD_LABELS[p.method] || p.method} ${formatRupiah(p.amount)}`
    );
    return `Mixed (${parts.join(' + ')})`;
  }
  return PAYMENT_METHOD_LABELS[order.payment_method] || order.payment_method;
}

export function formatTableLabel(tableNumber) {
  const val = String(tableNumber || '').trim();
  if (!val) return '-';
  if (/^take\s*away$/i.test(val)) return 'Takeaway';
  return `Meja ${val}`;
}
