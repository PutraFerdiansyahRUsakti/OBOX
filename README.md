# OBoxResto&Cafe — Order & Kitchen Display System (KDS)

Aplikasi web pemesanan & layar dapur real-time (FIFO) untuk **OrangeBox Food Corner** (Capstone Project Tim A26-CS228).

## Fitur Utama
- **Login & RBAC**: 3 peran terproteksi JWT (`kasir`, `kitchen`, `manager`) dengan rate-limit anti brute-force & header keamanan `helmet`.
- **Kasir & Waiter (`/order`)**: input pesanan per meja, catatan per item, pilihan varian Menu Paket (`OBOX 1/2/3`, `Sambal 1/2`, `BBC`, `BBB`) beserta pilihan teh, Open Tab & Closed Tab, serta notifikasi suara + toast saat makanan/minuman `Ready to Serve`.
- **Layar Kitchen (`/kitchen`) & Bar (`/bar`)**: antrean FIFO real-time via Socket.io (plus fallback polling 10 detik) dan pembaruan status satu langkah (`Pending` → `Cooking` → `Ready to Serve`).
- **Dashboard Manager (`/dashboard`)**: pemantauan antrean real-time, rekap penghasilan kotor (Closed Tab) & tagihan berjalan (Open Tab), Top 5 menu terlaris bulan ini, dan upload foto menu.

## Tech Stack
- **Frontend**: React + Vite (Cloudflare Pages / Netlify)
- **Backend**: Node.js + Express + Socket.io (Render Free Web Service)
- **Database**: Neon Postgres (`pg`, tanpa ORM)

## Menjalankan Secara Lokal
```bash
# 1. Install dependensi
npm --prefix backend install
npm --prefix frontend install

# 2. Migrasi skema, impor menu CSV, dan buat akun default
npm run migrate
npm run import:menu
npm run seed:users

# 3. Jalankan backend & frontend (2 terminal)
npm run dev
npm --prefix frontend run dev
```

Lihat [docs/openapi.yaml](docs/openapi.yaml) untuk kontrak API dan [panduan-deploy.txt](panduan-deploy.txt) untuk langkah deploy ke Render & Cloudflare Pages/Netlify.
