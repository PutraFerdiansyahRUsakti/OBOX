require('../src/env');
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

/**
 * Memetakan tipe_item dan kategori dari CSV ke stasiun dapur/bar.
 * Minuman dan Roti Bakar dibuat di stasiun 'bar'; lainnya di 'kitchen'.
 */
function mapToStation(tipeItem, kategori) {
  const normTipe = (tipeItem || '').trim().toLowerCase();
  const normCat = (kategori || '').trim().toLowerCase();
  if (normTipe === 'minuman' || normCat === 'roti bakar') {
    return 'bar';
  }
  return 'kitchen';
}

/**
 * Mengurai satu baris CSV sederhana (mendukung tanda kutip ganda jika ada).
 */
function parseCsvLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

/**
 * Membaca CSV menu OrangeBox dan mengubahnya menjadi daftar item siap masuk DB.
 * Jika item punya harga_hot_normal dan harga_ice sekaligus, dipecah jadi varian (Hot) & (Ice).
 */
function parseMenuCsv(csvPath) {
  const raw = fs.readFileSync(csvPath, 'utf8');
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) {
    throw new Error('File CSV kosong atau hanya berisi header.');
  }

  const headers = parseCsvLine(lines[0]);
  const expected = ['kategori', 'nama_menu', 'harga_hot_normal', 'harga_ice', 'tipe_item'];
  const isHeaderValid = expected.every((h, idx) => headers[idx] === h);
  if (!isHeaderValid) {
    throw new Error(`Header CSV harus: ${expected.join(',')}`);
  }

  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const [kategori, namaMenu, hargaHotStr, hargaIceStr, tipeItem] = parseCsvLine(lines[i]);
    if (!kategori || !namaMenu) continue;

    const station = mapToStation(tipeItem, kategori);
    const hargaHot = hargaHotStr ? Number(hargaHotStr) : null;
    const hargaIce = hargaIceStr ? Number(hargaIceStr) : null;

    if (hargaHot !== null && hargaIce !== null) {
      items.push({ name: `${namaMenu} (Hot)`, category: kategori, price: hargaHot, station });
      items.push({ name: `${namaMenu} (Ice)`, category: kategori, price: hargaIce, station });
    } else if (hargaHot !== null) {
      items.push({ name: namaMenu, category: kategori, price: hargaHot, station });
    } else if (hargaIce !== null) {
      items.push({ name: namaMenu, category: kategori, price: hargaIce, station });
    }
  }

  return items;
}

async function importMenu() {
  const csvPath = process.argv[2]
    ? path.resolve(process.cwd(), process.argv[2])
    : path.resolve(__dirname, 'menu-obox.csv');

  if (!fs.existsSync(csvPath)) {
    console.error(`ERROR: File CSV tidak ditemukan di ${csvPath}`);
    process.exit(1);
  }

  const items = parseMenuCsv(csvPath);
  const connectionString =
    process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;

  if (!connectionString) {
    console.error('ERROR: DATABASE_URL_UNPOOLED atau DATABASE_URL belum diatur.');
    process.exit(1);
  }

  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1');

  const client = new Client({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });

  try {
    await client.connect();
    await client.query('BEGIN');

    const existingRes = await client.query(
      'SELECT id, name, category FROM menu_items'
    );
    const existingMap = new Map(
      existingRes.rows.map((r) => [`${r.category}::${r.name}`, r.id])
    );

    const toInsert = [];
    const toUpdate = [];

    for (const item of items) {
      const key = `${item.category}::${item.name}`;
      const existingId = existingMap.get(key);
      if (existingId !== undefined) {
        toUpdate.push({ id: existingId, ...item });
      } else {
        toInsert.push(item);
      }
    }

    if (toInsert.length > 0) {
      await client.query(
        `INSERT INTO menu_items (name, category, price, station)
         SELECT * FROM UNNEST($1::text[], $2::text[], $3::int[], $4::text[])`,
        [
          toInsert.map((i) => i.name),
          toInsert.map((i) => i.category),
          toInsert.map((i) => i.price),
          toInsert.map((i) => i.station),
        ]
      );
    }

    if (toUpdate.length > 0) {
      await client.query(
        `UPDATE menu_items AS m
         SET price = u.price, station = u.station
         FROM UNNEST($1::int[], $2::int[], $3::text[]) AS u(id, price, station)
         WHERE m.id = u.id`,
        [
          toUpdate.map((i) => i.id),
          toUpdate.map((i) => i.price),
          toUpdate.map((i) => i.station),
        ]
      );
    }

    await client.query('COMMIT');
    console.log(
      `Impor menu selesai: ${toInsert.length} item ditambahkan, ${toUpdate.length} item diperbarui (total ${items.length} varian dari CSV).`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    await client.end();
  }
}

importMenu().catch((err) => {
  console.error('Gagal mengimpor menu:', err.message);
  process.exit(1);
});
