// Pants are driven by the waist, everything else by the chest.
const DRIVERS = {
  pants: { flat: 'waist_width_cm', fits: 'body_waist_cm', body: 'waist' },
  default: { flat: 'chest_width_cm', fits: 'body_chest_cm', body: 'chest' },
}

/**
 * The size made for the body closest to the shopper's.
 *
 * A garment says which body each size is made for (`body_chest_cm`), and that
 * includes its intended looseness. Without it the garment's own round
 * measurement is compared with the body, which picks the tightest size and is
 * only right for close-fitting garments.
 */
export function recommendSize({ category, sizes, chest, waist }) {
  const driver = DRIVERS[category] || DRIVERS.default
  const shopper = driver.body === 'waist' ? waist : chest
  const entries = Object.entries(sizes)
  const hasChart = entries.length > 0
    && entries.every(([, s]) => typeof s?.[driver.fits] === 'number')

  let best = null
  let bestDiff = Infinity
  for (const [size, s] of entries) {
    const target = hasChart ? s[driver.fits] : s?.[driver.flat] * 2
    const diff = Math.abs(target - shopper)
    if (diff < bestDiff) { // false for NaN: measurement missing for this size
      bestDiff = diff
      best = size
    }
  }
  return best ?? entries[0]?.[0] ?? 'M'
}
