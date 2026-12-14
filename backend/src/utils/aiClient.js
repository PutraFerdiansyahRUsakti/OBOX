const DEFAULT_LOCAL_AI_URL = 'http://127.0.0.1:8000';

function getAiServiceUrl() {
  const configured = (process.env.AI_SERVICE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (process.env.NODE_ENV !== 'production' && !process.env.VERCEL) {
    return DEFAULT_LOCAL_AI_URL;
  }
  return '';
}

function getJakartaHour(date = new Date()) {
  try {
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      hour: '2-digit',
      hour12: false,
    }).format(date);
    const parsed = Number(hourStr);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 23) return parsed;
  } catch {
    // fallback below
  }
  return date.getHours();
}

async function getActiveQueueCount(dbClient) {
  try {
    const res = await dbClient.query(
      `SELECT COUNT(*)::int AS cnt
       FROM order_tickets t
       JOIN orders o ON o.id = t.order_id
       WHERE o.tab_status = 'open'
         AND t.status IN ('Pending', 'Cooking')`
    );
    const cnt = Number(res.rows[0]?.cnt || 0);
    return Math.max(0, Math.min(100, cnt));
  } catch {
    return 0;
  }
}

async function fetchJsonWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detailMsg =
        typeof data?.detail === 'string'
          ? data.detail
          : data?.detail?.message || data?.error || `AI Service error (HTTP ${res.status})`;
      throw new Error(detailMsg);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

async function requestPrepTimePrediction({ items, orderHour, currentQueue = 0, timeoutMs = 6000 }) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) {
    throw new Error('AI_SERVICE_URL belum dikonfigurasi di server.');
  }

  const payload = {
    items: items.map((i) => ({
      nama_menu: i.nama_menu,
      qty: Math.max(1, Math.min(50, Number(i.qty) || 1)),
    })),
    order_hour: Number.isInteger(orderHour) ? orderHour : getJakartaHour(),
    current_queue: Math.max(0, Math.min(100, Number(currentQueue) || 0)),
  };

  return fetchJsonWithTimeout(
    `${baseUrl}/predict-prep-time`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    },
    timeoutMs
  );
}

async function requestParseOrder({ text, timeoutMs = 15000 }) {
  const baseUrl = getAiServiceUrl();
  if (!baseUrl) {
    throw new Error('AI_SERVICE_URL belum dikonfigurasi di server.');
  }

  return fetchJsonWithTimeout(
    `${baseUrl}/parse-order`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    },
    timeoutMs
  );
}

module.exports = {
  getAiServiceUrl,
  getJakartaHour,
  getActiveQueueCount,
  requestPrepTimePrediction,
  requestParseOrder,
};
