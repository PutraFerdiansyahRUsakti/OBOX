require('./env');
const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const { Server } = require('socket.io');
const pool = require('./db');
const { authenticate, requireRoles, verifyToken } = require('./middleware/auth');
const authRouter = require('./routes/auth');
const menuRouter = require('./routes/menu');
const ordersRouter = require('./routes/orders');
const ticketsRouter = require('./routes/tickets');
const estimateRouter = require('./routes/estimate');
const settingsRouter = require('./routes/settings');
const discountsRouter = require('./routes/discounts');

const app = express();
app.set('trust proxy', 1);

const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

const rawOrigins = process.env.CORS_ORIGIN || '*';
const parsedOrigins = rawOrigins
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

const allowedOrigins = Array.from(
  new Set([...parsedOrigins, 'https://obox-2nf9.vercel.app', 'http://localhost:5173'])
);

const corsOriginOption =
  parsedOrigins.length === 0 || parsedOrigins.includes('*')
    ? '*'
    : allowedOrigins;

const io = new Server(server, {
  cors: {
    origin: corsOriginOption,
    methods: ['GET', 'POST', 'PATCH'],
  },
});

const ROLE_ROOMS = {
  kasir: new Set(['waiter', 'bar']),
  kitchen: new Set(['kitchen']),
  manager: new Set(['kitchen', 'bar', 'waiter', 'dashboard']),
};

io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) {
    return next(new Error('Token autentikasi diperlukan.'));
  }
  try {
    socket.user = verifyToken(token);
    return next();
  } catch {
    return next(new Error('Sesi tidak valid.'));
  }
});

io.on('connection', (socket) => {
  const allowed = ROLE_ROOMS[socket.user?.role] || new Set();
  const initialRoom = socket.handshake.query?.room;
  if (typeof initialRoom === 'string' && allowed.has(initialRoom)) {
    socket.join(initialRoom);
  }

  socket.on('join', (room) => {
    if (typeof room === 'string' && allowed.has(room)) {
      socket.join(room);
    }
  });
});

app.set('io', io);

const corsOptions = {
  origin: corsOriginOption,
  methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};

app.use(helmet({ crossOriginResourcePolicy: false }));
app.use(cors(corsOptions));
app.options('*', cors(corsOptions));
app.use(express.json({ limit: '1mb' }));

// Root info endpoint
app.get('/', (req, res) => {
  res.json({
    name: 'OBoxResto&Cafe Order & KDS API',
    status: 'running',
    health: '/health',
  });
});

// Endpoint health check (publik)
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({
      status: 'ok',
      database: 'connected',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Health check failed:', err.message);
    return res.status(500).json({
      status: 'error',
      database: 'disconnected',
      error: 'Gagal terhubung ke database.',
    });
  }
});

// Routes API
app.use('/api/auth', authRouter);
app.use('/api/menu', authenticate, menuRouter);
app.use('/api/orders', authenticate, ordersRouter);
app.use('/api/tickets', authenticate, ticketsRouter);
app.use('/api/estimate', authenticate, requireRoles('kasir', 'manager'), estimateRouter);
app.use('/api/settings', authenticate, settingsRouter);
app.use('/api/discounts', authenticate, discountsRouter);

// Handler 404
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
});

// Global error handler
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Format JSON pada request tidak valid.' });
  }
  console.error('Server error:', err);
  return res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
});

if (require.main === module) {
  server.listen(PORT, () => {
    console.log(`Server berjalan di http://localhost:${PORT}`);
  });
}

module.exports = app;
