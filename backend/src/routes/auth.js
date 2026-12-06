const express = require('express');
const rateLimit = require('express-rate-limit');
const pool = require('../db');
const { authenticate, signToken, verifyPassword } = require('../middleware/auth');

const router = express.Router();

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: 'Terlalu banyak percobaan login. Silakan coba lagi dalam 15 menit.',
  },
});

/**
 * POST /api/auth/login
 * Login dengan username dan password/PIN.
 */
router.post('/login', loginLimiter, async (req, res, next) => {
  const username = typeof req.body?.username === 'string' ? req.body.username.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!username || !password) {
    return res.status(400).json({ error: 'Username dan PIN/password wajib diisi.' });
  }

  try {
    const result = await pool.query(
      'SELECT id, username, display_name, password_hash, role FROM users WHERE username = $1 LIMIT 1',
      [username]
    );

    const user = result.rows[0];
    if (!user || !verifyPassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Username atau PIN/password salah.' });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        display_name: user.display_name,
        role: user.role,
      },
    });
  } catch (err) {
    return next(err);
  }
});

/**
 * GET /api/auth/me
 * Mengembalikan profil user yang sedang login.
 */
router.get('/me', authenticate, (req, res) => {
  return res.json({ user: req.user });
});

module.exports = router;
