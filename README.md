# OrangeBox Food Corner — Order & Kitchen Display System (KDS)

MVP sistem pemesanan (Waiter) dan layar dapur real-time (Kitchen Display System) untuk UMKM OrangeBox Food Corner.

## Tech Stack
- **Frontend**: React + Vite
- **Backend**: Node.js + Express + Socket.io
- **Database**: Neon Postgres (`pg`)

## Menjalankan Backend (Lokal)
1. Masuk ke folder backend dan install dependencies:
   ```bash
   cd backend
   npm install
   ```
2. Salin `.env.example` menjadi `.env` dan isi `DATABASE_URL` Neon Postgres Anda:
   ```bash
   cp .env.example .env
   ```
3. Jalankan `backend/schema.sql` di Neon SQL Editor (atau `psql`).
4. Jalankan server:
   ```bash
   npm run dev
   ```
