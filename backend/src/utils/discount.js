/**
 * Menghitung potongan terbaik dari daftar kampanye diskon aktif untuk satu harga menu.
 */
function computeBestCampaignDiscount(basePriceInput, campaigns = []) {
  const basePrice = Number(basePriceInput || 0);
  if (!Array.isArray(campaigns) || campaigns.length === 0 || basePrice <= 0) {
    return {
      discount_active: false,
      promo_id: null,
      promo_name: null,
      discount_type: 'none',
      discount_value: 0,
      discount_amount: 0,
      effective_price: basePrice,
    };
  }

  let best = null;
  for (const camp of campaigns) {
    const type = camp?.discount_type;
    const value = Number(camp?.discount_value || 0);
    if (!Number.isFinite(value) || value <= 0) continue;

    let amount = 0;
    if (type === 'percent') {
      const pct = Math.min(100, Math.max(0, value));
      amount = Math.round((basePrice * pct) / 100);
    } else if (type === 'nominal') {
      amount = Math.min(basePrice, Math.max(0, Math.round(value)));
    }

    if (amount > 0 && (!best || amount > best.discount_amount)) {
      best = {
        discount_active: true,
        promo_id: camp.id,
        promo_name: camp.name,
        discount_type: type,
        discount_value: value,
        discount_amount: amount,
        effective_price: Math.max(0, basePrice - amount),
      };
    }
  }

  if (!best) {
    return {
      discount_active: false,
      promo_id: null,
      promo_name: null,
      discount_type: 'none',
      discount_value: 0,
      discount_amount: 0,
      effective_price: basePrice,
    };
  }

  return best;
}

/**
 * Mengambil peta kampanye diskon yang sedang aktif pada waktu `now` per menu_item_id.
 */
async function getActiveCampaignMapByMenuId(dbClient, menuIds = null, now = new Date()) {
  const params = [now.toISOString()];
  let filterSql = '';
  if (Array.isArray(menuIds) && menuIds.length > 0) {
    params.push(menuIds);
    filterSql = 'AND ci.menu_item_id = ANY($2::int[])';
  }

  const res = await dbClient.query(
    `SELECT c.id, c.name, c.discount_type, c.discount_value, c.start_at, c.end_at, ci.menu_item_id
     FROM discount_campaigns c
     JOIN discount_campaign_items ci ON ci.campaign_id = c.id
     WHERE c.is_active = TRUE
       AND c.start_at <= $1::timestamptz
       AND c.end_at >= $1::timestamptz
       ${filterSql}
     ORDER BY c.id ASC`,
    params
  );

  const map = new Map();
  for (const row of res.rows) {
    if (!map.has(row.menu_item_id)) {
      map.set(row.menu_item_id, []);
    }
    map.get(row.menu_item_id).push(row);
  }
  return map;
}

function enrichMenuItemWithCampaigns(row, campaignMap) {
  if (row?.category === 'Menu Paket') {
    return {
      ...row,
      ...computeBestCampaignDiscount(row.price, []),
    };
  }
  const campaigns = campaignMap ? campaignMap.get(row.id) || [] : [];
  return {
    ...row,
    ...computeBestCampaignDiscount(row.price, campaigns),
  };
}

module.exports = {
  computeBestCampaignDiscount,
  getActiveCampaignMapByMenuId,
  enrichMenuItemWithCampaigns,
};
