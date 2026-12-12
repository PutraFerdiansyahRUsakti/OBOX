/**
 * Menghitung apakah diskon item menu sedang aktif pada waktu `now`
 * dan mengembalikan harga efektif serta nominal potongan per unit.
 */
function computeMenuDiscount(menuRow, now = new Date()) {
  const basePrice = Number(menuRow?.price || 0);
  const type = menuRow?.discount_type || 'none';
  const value = Number(menuRow?.discount_value || 0);

  if (type === 'none' || !Number.isFinite(value) || value <= 0) {
    return {
      discount_active: false,
      discount_amount: 0,
      effective_price: basePrice,
    };
  }

  const start = menuRow.discount_start ? new Date(menuRow.discount_start) : null;
  const end = menuRow.discount_end ? new Date(menuRow.discount_end) : null;

  if (start && !Number.isNaN(start.getTime()) && now < start) {
    return {
      discount_active: false,
      discount_amount: 0,
      effective_price: basePrice,
    };
  }
  if (end && !Number.isNaN(end.getTime()) && now > end) {
    return {
      discount_active: false,
      discount_amount: 0,
      effective_price: basePrice,
    };
  }

  let discountAmount = 0;
  if (type === 'percent') {
    const pct = Math.min(100, Math.max(0, value));
    discountAmount = Math.round((basePrice * pct) / 100);
  } else if (type === 'nominal') {
    discountAmount = Math.min(basePrice, Math.max(0, Math.round(value)));
  }

  return {
    discount_active: discountAmount > 0,
    discount_amount: discountAmount,
    effective_price: Math.max(0, basePrice - discountAmount),
  };
}

function enrichMenuItem(row, now = new Date()) {
  return {
    ...row,
    ...computeMenuDiscount(row, now),
  };
}

module.exports = {
  computeMenuDiscount,
  enrichMenuItem,
};
