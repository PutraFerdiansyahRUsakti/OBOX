# OBoxResto&Cafe — Order & Kitchen Display System (KDS)

Aplikasi web manajemen antrean, pencatatan pesanan, dan layar dapur/bar (*Kitchen Display System*) real-time berbasis *Smart Analytics* untuk UMKM **OrangeBox Food Corner** — Capstone Project **Tim A26-CS228** (Asah 2026 led by Dicoding supported by GoTo).

| Layanan / Tautan | Alamat | Keterangan |
| :--- | :--- | :--- |
| **Aplikasi Web (Frontend)** | https://obox-2nf9.vercel.app | Antarmuka responsif HP/tablet/desktop (React + Vite di Vercel) |
| **Backend REST API** | https://obox-nine.vercel.app | REST API produksi (cek status: [`/health`](https://obox-nine.vercel.app/health)) |
| **Repo AI & Data Science** | https://github.com/PutraFerdiansyahRUsakti/oboxpred-ai | Layanan FastAPI (`/predict-prep-time`, `/parse-order` Gemini), model Ridge Regression, & notebook analisis DS |
| **Kontrak API (OpenAPI)** | [`docs/openapi.yaml`](docs/openapi.yaml) | Spesifikasi endpoint, skema payload, dan kode respons |

> **Keamanan Akses Akun Demo:** Kredensial akun demo (`kasir`, `kitchen`, `manager`) tidak dicantumkan di repositori publik ini demi keamanan, dan disampaikan melalui kanal terbatas kepada Asesor, Advisor, serta PIC UMKM.

---

## 1. Permasalahan UMKM & Tujuan Solusi

**OrangeBox Food Corner** adalah usaha kuliner (*Indonesian & Western food* serta minuman) di Jakarta Selatan yang berdiri sejak 2018 dengan **142 varian menu** (*dine-in* & *takeaway*). Meskipun sudah menggunakan POS dasar, penyampaian pesanan dari kasir/waiters ke dapur masih dilakukan secara lisan atau melalui nota fisik, sehingga pada jam sibuk memicu:
- **Urutan pesanan menjadi acak** (pesanan yang datang belakangan terkadang diproses lebih dulu).
- **Konfirmasi lisan berulang** antara waiters dan dapur untuk memeriksa status hidangan.
- **Risiko salah catat pesanan meningkat** serta waktu tunggu pelanggan menjadi lama.
- **Estimasi waktu penyiapan hanya perkiraan subjektif staf**, tanpa acuan beban stasiun dapur, kompleksitas menu, maupun panjang antrean.

### Pengguna Sasaran
- **Pengguna Utama:** **Waiters / Kasir** dan **Kitchen Crew** (termasuk operasional **Stasiun Bar**).
- **Pengguna Pendukung / PIC:** **Kasir / Manager (Mirza Sani)**.

### Batasan Cakupan MVP (Sesuai Project Plan)
Aplikasi ini berfokus pada koordinasi pesanan dan antrean dapur/bar beserta integrasi analitik AI. Hal yang **tidak** termasuk cakupan MVP: integrasi langsung ke mesin POS fisik, manajemen stok/bahan baku otomatis, integrasi *payment gateway* digital (aplikasi hanya mencatat metode pembayaran pada tab), *self-ordering* QR pelanggan, dan operasional produksi penuh.

---

## 2. Fitur Utama

### A. Autentikasi & Otorisasi Berbasis Peran (RBAC)
- Login terproteksi **JWT** & hashing kata sandi **`scrypt`** untuk 3 peran:
  - **`kasir`** → mengakses `/order` (Kasir/Waiter) dan `/bar` (Stasiun Bar).
  - **`kitchen`** → mengakses `/kitchen` (Layar Dapur Makanan).
  - **`manager`** → mengakses seluruh halaman termasuk `/dashboard`.
- Proteksi keamanan API menggunakan **`helmet`**, **`express-rate-limit`** (anti *brute-force* pada `/api/auth/login`), dan validasi **CORS**.

### B. Halaman Waiter / Kasir (`/order`)
- **Katalog 142 Menu Primer UMKM:** pencarian cepat, filter kategori horizontal (responsif mobile), harga promo otomatis, serta tombol `+`/`-` dan catatan khusus per item (mis. *"sambal pisah, tidak pedas"*).
- **Menu Paket Terintegrasi:** dukungan varian paket (`OBOX 1/2/3`, `Sambal 1/2`, `BBC`, `BBB`) beserta pilihan teh yang otomatis dipecah ke stasiun **Kitchen + Bar**.
- **Input Cepat AI (Teks Bebas):** menerjemahkan catatan teks bebas (contoh: *"Meja 5 pesan 2 nasi goreng telur sama 1 es teh"*) via Backend → FastAPI → Google Gemini (`gemini-2.5-flash`) untuk dikonfirmasi waiter sebelum dikirim. Dilengkapi *fallback rule parser* bila kuota/API tidak tersedia.
- **Tombol Estimasi Waktu AI:** memanggil model **Ridge Regression** via Backend dengan antrean aktif dapur & jam WIB aktual, lengkap dengan estimasi cadangan (*fallback stub*) bila layanan AI sedang tidak aktif.
- **Manajemen Open / Closed / Cancelled Tab:** tambah item ke Open Tab berjalan, pembatalan per porsi/item (`DELETE /api/orders/:orderId/items/:itemId`) maupun satu tab penuh, diskon tutup tab (persen/nominal), pencatatan metode pembayaran (`QRIS`, `Debit`, `Cash`, `GoPay`, `ShopeePay`, `Mixed`), dan nomor antrean harian.
- **Notifikasi Pesanan Siap Diantar:** panel hijau + *toast* + bunyi lonceng (Web Audio API) saat Kitchen/Bar menandai `Ready to Serve`, disertai tombol `Sudah Diantar` dan `Tandai Semua Diantar`.

### C. Layar Kitchen (`/kitchen`) & Stasiun Bar (`/bar`)
- Pemecahan tiket otomatis antara dapur makanan panas (`/kitchen`) dan minuman/roti bakar (`/bar`) berdasarkan temuan Data Science agar pesanan minuman cepat (~14–15 menit) tidak tertahan stasiun lambat (Panggangan/Kompor ~30 menit).
- **4 Kartu KPI Antrean** (`Antrean Pending`, `Sedang Diproses`, `Siap Diantar`, `Total Antrean Aktif`), filter status, dan **Progress Bar 4-segmen**.
- **Timer Estimasi AI:** hitung mundur `Est. AI (MM:SS)`, peringatan kuning `Segera Siap`, dan indikator merah `Lewat Target (+MM:SS)`.
- **Transisi Status Satu Langkah Tervalidasi:** `Pending` → `Cooking` (`Mulai Masak` / `Mulai Buat`) → `Ready to Serve` (`Tandai Ready to Serve`); transisi melompat/mundur ditolak server (`HTTP 400`).
- **Sinkronisasi Real-Time & Fallback:** menggunakan **Socket.io** pada server Node persisten dan otomatis memakai **fallback polling 3 detik** pada deployment Vercel Serverless.

### D. Dashboard Manager (`/dashboard`)
- Pemantauan seluruh antrean aktif lintas stasiun secara langsung.
- **Rekap Penghasilan (Closed Tab) & Tagihan Berjalan (Open Tab)**, rincian pemasukan per metode pembayaran, serta **Top 5 Menu Terlaris Bulan Ini**.
- **Pengaturan Jam Tutup Buku (WIB)** untuk menentukan batas pergantian hari operasional dan nomor antrean harian.
- **Kelola Promo & Periode Diskon:** membuat kampanye diskon berlabel (persen/nominal dengan periode tanggal) untuk menu pilihan.
- **Kelola Menu & Foto Menu:** tambah menu baru, hapus/nonaktifkan menu tanpa merusak riwayat transaksi, serta unggah/ganti/hapus foto menu.

---

## 3. Arsitektur Sistem & Tech Stack

```text
[Browser HP / Tablet / Monitor: Kasir, Kitchen, Bar, Manager]
                           │
                           ▼  HTTPS (React 18 + Vite · Vercel)
                  Frontend (frontend/)
                           │
                           ▼  REST API + JWT Bearer (Node.js + Express · Vercel)
                  Backend (backend/)
                     ├──► Neon PostgreSQL (pg, tanpa ORM) — 142 menu, orders, tickets, promo, users
                     └──► AI Service FastAPI (oboxpred-ai) — /predict-prep-time (Ridge) & /parse-order (Gemini)
```

> **Keamanan Integrasi AI:** Frontend **tidak pernah** menghubungi layanan AI atau Google Gemini secara langsung. Seluruh pemanggilan AI melewati proxy backend (`/api/estimate` & `/api/estimate/parse-order`), dan seluruh kredensial/API key hanya disimpan di environment server.

| Lapisan | Teknologi |
| :--- | :--- |
| **Frontend** | React 18, Vite 5, React Router 6, Socket.io Client, Web Audio API, CSS responsif mobile |
| **Backend** | Node.js, Express 4, `pg` (PostgreSQL driver tanpa ORM), Socket.io, `jsonwebtoken`, `helmet`, `cors`, `express-rate-limit` |
| **Database** | Neon PostgreSQL (free tier) |
| **Layanan AI (Terpisah)** | FastAPI, Ridge Regression (bobot JSON ringan ~3,5 KB), Google Gemini API (`gemini-2.5-flash`) — lihat repo [`oboxpred-ai`](https://github.com/PutraFerdiansyahRUsakti/oboxpred-ai) |
| **Hosting** | Vercel (Frontend statis + Backend Serverless Function) & Neon Postgres |

---

## 4. Struktur Proyek

```text
orangebox-kds/
├── backend/
│   ├── api/index.js              # Entry point Vercel Serverless Function
│   ├── scripts/
│   │   ├── migrate.js            # Runner migrasi skema database
│   │   ├── import-menu.js        # Impor 142 menu primer dari CSV ke Neon Postgres
│   │   ├── menu-obox.csv         # Katalog 142 menu primer OrangeBox Food Corner
│   │   └── seed-users.js         # Pembuatan akun default RBAC (kasir, kitchen, manager)
│   ├── src/
│   │   ├── middleware/auth.js    # Autentikasi JWT & otorisasi peran (requireRoles)
│   │   ├── routes/
│   │   │   ├── auth.js           # POST /api/auth/login, GET /api/auth/me
│   │   │   ├── menu.js           # CRUD katalog menu & upload foto
│   │   │   ├── orders.js         # Buat/batal pesanan, Open/Closed Tab, statistik omzet
│   │   │   ├── tickets.js        # Antrean KDS Kitchen/Bar, status 1 langkah, serve
│   │   │   ├── estimate.js       # Proxy estimasi waktu AI & ekstraksi pesanan teks bebas
│   │   │   ├── discounts.js      # Manajemen kampanye promo periode
│   │   │   └── settings.js       # Pengaturan jam tutup buku (WIB)
│   │   ├── utils/                # aiClient.js (timeout & fallback), discount.js, dll.
│   │   ├── db.js                 # Koneksi pool PostgreSQL (pg)
│   │   ├── env.js                # Loader .env.local / .env
│   │   └── index.js              # Konfigurasi Express, helmet, CORS, Socket.io
│   ├── schema.sql                # Skema relasional lengkap PostgreSQL
│   ├── .env.example              # Template variabel environment backend
│   └── vercel.json               # Konfigurasi routing Vercel backend
├── frontend/
│   ├── public/                   # Logo OrangeBox & aset statis
│   ├── src/
│   │   ├── components/           # Navbar, StationBoard (KDS), ToastProvider, ConfirmProvider
│   │   ├── pages/                # LoginPage, OrderPage, DashboardPage
│   │   ├── api.js                # Klien fetch REST API & sesi JWT
│   │   ├── socket.js             # Klien Socket.io + deteksi mode serverless
│   │   ├── sound.js              # Notifikasi audio Web Audio API
│   │   └── App.jsx               # Routing halaman & proteksi peran (RequireRole)
│   ├── .env.example              # Template variabel environment frontend
│   └── vercel.json               # Konfigurasi SPA rewrite Vercel frontend
├── docs/openapi.yaml             # Dokumentasi kontrak REST API (OpenAPI 3.0)
├── panduan-deploy.txt            # Panduan langkah deploy gratis ke Vercel
└── package.json                  # Script monorepo (dev, build, migrate, seed)
```

---

## 5. Ringkasan Endpoint REST API

Kontrak lengkap request/response tersedia di [`docs/openapi.yaml`](docs/openapi.yaml). Seluruh endpoint `/api/*` (kecuali `/api/auth/login`) memerlukan header `Authorization: Bearer <token>`.

| Method | Endpoint | Peran | Deskripsi |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Publik | Cek status server & koneksi database PostgreSQL |
| `POST` | `/api/auth/login` | Publik | Login dan mendapatkan JWT token (dilindungi *rate-limit*) |
| `GET` | `/api/auth/me` | Semua | Memeriksa sesi pengguna aktif |
| `GET` | `/api/menu` | Semua | Daftar 142 menu aktif beserta status promo berjalan |
| `POST` / `DELETE` | `/api/menu`, `/api/menu/:id` | `manager` | Menambah atau menonaktifkan menu |
| `PATCH` | `/api/menu/:id/photo` | `manager` | Mengunggah atau menghapus foto menu |
| `GET` / `POST` | `/api/orders` | `kasir`, `manager` | Melihat daftar tab & membuat pesanan baru / tambah item ke Open Tab |
| `PATCH` | `/api/orders/:id/tab` | `kasir`, `manager` | Menutup tab (diskon + metode pembayaran) atau membatalkan seluruh tab |
| `DELETE` | `/api/orders/:orderId/items/:itemId` | `kasir`, `manager` | Mengurangi 1 porsi atau membatalkan item tertentu pada Open Tab |
| `GET` | `/api/orders/stats` | `manager` | Rekap penghasilan Closed Tab, Open Tab, rincian metode bayar, & Top 5 Menu |
| `GET` | `/api/tickets?station=...` | Semua | Daftar antrean tiket FIFO per stasiun (`kitchen` atau `bar`) |
| `PATCH` | `/api/tickets/:id/status` | Semua | Memajukan status satu langkah (`Pending` → `Cooking` → `Ready to Serve`) |
| `PATCH` | `/api/tickets/:id/serve`, `/serve-all` | `kasir`, `manager` | Menandai tiket sudah diantar ke meja pelanggan |
| `POST` | `/api/estimate` | `kasir`, `manager` | Meminta estimasi waktu penyiapan ke layanan AI (otomatis *fallback* bila AI offline) |
| `POST` | `/api/estimate/parse-order` | `kasir`, `manager` | Ekstraksi pesanan teks bebas via layanan AI Gemini (otomatis *fallback* rule parser) |
| `GET`/`POST`/`PUT`/`DELETE` | `/api/discounts` | `manager` (`GET`: +`kasir`) | Manajemen kampanye promo dan periode diskon |
| `GET` / `PUT` | `/api/settings`, `/day-cutoff` | `manager` | Membaca & mengubah pengaturan Jam Tutup Buku (WIB) |

---

## 6. Setup Environment & Menjalankan Secara Lokal

### Prasyarat
- **Node.js** `>= 18` (disarankan Node 20/22/24) dan **npm**
- Akun/database **PostgreSQL** (mis. [Neon Postgres](https://neon.tech) paket gratis)
- *(Opsional)* Layanan AI FastAPI dari repo [`oboxpred-ai`](https://github.com/PutraFerdiansyahRUsakti/oboxpred-ai) berjalan di `http://127.0.0.1:8000` (jika tidak dijalankan, aplikasi tetap berjalan normal dengan estimasi cadangan).

### 1. Konfigurasi Variabel Environment
Salin template `.env.example` dan isi nilainya (jangan pernah commit berkas `.env` ke Git):

**`backend/.env`** (salin dari [`backend/.env.example`](backend/.env.example)):
```env
PORT=3000
DATABASE_URL=postgresql://USER:PASSWORD@HOST/neondb?sslmode=require
JWT_SECRET=ganti-dengan-random-secret-yang-panjang
CORS_ORIGIN=http://localhost:5173
AI_SERVICE_URL=http://127.0.0.1:8000
```

**`frontend/.env`** (salin dari [`frontend/.env.example`](frontend/.env.example)):
```env
VITE_API_URL=http://localhost:3000
```

### 2. Instalasi, Migrasi & Seeding Data
Jalankan perintah berikut dari direktori `orangebox-kds/`:

```bash
# 1. Install dependensi backend & frontend
npm --prefix backend install
npm --prefix frontend install

# 2. Jalankan migrasi skema tabel, impor 142 menu primer, dan buat akun default
npm run migrate
npm run import:menu
npm run seed:users
```

### 3. Menjalankan Server Development (2 Terminal)
```bash
# Terminal 1 — Backend API (port 3000)
npm run dev

# Terminal 2 — Frontend Vite (port 5173)
npm --prefix frontend run dev
```

Buka `http://localhost:5173` di browser. Untuk memverifikasi build produksi:
```bash
npm run build                    # Cek sintaks seluruh modul backend
npm --prefix frontend run build  # Build produksi SPA Vite
```

---

## 7. Deployment Produksi (Vercel + Neon Postgres)

Proyek ini di-deploy menggunakan layanan gratis (**Vercel** untuk Frontend & Backend Serverless, serta **Neon Postgres** untuk database). Langkah detail konfigurasi environment dan domain tersedia di [`panduan-deploy.txt`](panduan-deploy.txt).

> **Catatan Serverless:** Karena Vercel Serverless Function tidak mempertahankan koneksi WebSocket persisten, frontend secara otomatis beralih ke **Mode Polling Cadangan setiap 3 detik** agar antrean Kitchen/Bar dan notifikasi Kasir tetap sinkron. Jika di-deploy pada server Node persisten, koneksi Socket.io real-time aktif secara otomatis.

---

## 8. Panduan Penggunaan Singkat & Verifikasi

1. **Login (`/login`):** Pilih peran cepat (`Waiter / Kasir`, `Kitchen Crew`, `Manager`), masukkan kredensial, lalu klik **`Masuk ke Sistem`**. Klik **`Aktifkan Suara`** di bilah navigasi agar notifikasi bunyi lonceng aktif.
2. **Waiter / Kasir (`/order`):** Pilih nomor meja, tambahkan menu manual / Menu Paket atau gunakan **`Input Cepat AI (Teks Bebas)`** → klik **`Estimasi`** → klik **`Kirim Pesanan`**. Kelola tab berjalan, pembatalan item, diskon, dan metode bayar di tab **`Open & Closed Tab`**.
3. **Kitchen (`/kitchen`) & Bar (`/bar`):** Pantau antrean & timer AI, klik **`Mulai Masak`** / **`Mulai Buat`** (`Cooking`), lalu klik **`Tandai Ready to Serve`** saat selesai.
4. **Manager (`/dashboard`):** Pantau antrean aktif, rekap omzet Closed/Open Tab, rincian metode bayar, Top 5 Menu, atur `Jam Tutup Buku (WIB)`, serta kelola promo dan foto menu.

### Ringkasan Pengujian
- **Build Produksi:** `npm --prefix frontend run build` lulus (`exit code 0`, 73 modul terkompilasi).
- **API Produksi & Keamanan:** `GET /health` → `200 OK` (`database: connected`), preflight CORS → `204 OK`, akses tanpa JWT & login password salah ditolak `401 Unauthorized`.
- **Validasi Input & Status:** Input tanpa nomor meja, keranjang kosong, `quantity <= 0`, dan `menu_item_id` tidak valid ditolak `HTTP 400`; transisi status KDS hanya mengizinkan satu langkah maju (`Pending → Cooking → Ready to Serve`).

---

## 9. Tim Pengembang — A26-CS228

| ID Peserta | Nama | Learning Path |
| :--- | :--- | :--- |
| `FS331B6Y1437` | Putra Ferdiansyah Rachman | AI Full-Stack Developer |
| `FS331B6X0114` | Aini Rihhadatul Aisy | AI Full-Stack Developer |
| `FS331B6Y0025` | Achmad Kurniawan | AI Full-Stack Developer |
| `DS452B6Y1145` | Muhammad Farhan Fadillah | Data Science Specialist |
| `DS004B6X0991` | Milla Adeliya | Data Science Specialist |
| `AE013B6Y1222` | Muhammad Qolbun Salim | Next-Gen AI Engineer |
