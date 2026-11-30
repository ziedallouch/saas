// Proration on a mid-period pack change (Documentation §13). Assumed policy (QUESTIONS Q13):
// the change applies at once, and the price difference is charged (upgrade) or credited
// (downgrade) for the share of the period that remains — Stripe's default.
//
// Exact integer math: cents × milliseconds overflows a double, so BigInt, rounded half
// away from zero to the cent.

/** Prices are numeric(12,2) as Postgres prints them: always exactly two decimals. */
const cents = (price: string) => BigInt(price.replace('.', ''));

export function prorate(oldPrice: string, newPrice: string, periodStart: Date, periodEnd: Date, at: Date): string {
  const total = BigInt(periodEnd.getTime() - periodStart.getTime());
  const remaining = BigInt(Math.max(0, Math.min(periodEnd.getTime() - at.getTime(), Number(total))));
  const num = (cents(newPrice) - cents(oldPrice)) * remaining;
  let q = num / total; // truncates toward zero
  const r = num % total;
  if (2n * (r < 0n ? -r : r) >= total) q += num < 0n ? -1n : 1n;
  const abs = q < 0n ? -q : q;
  return `${q < 0n ? '-' : ''}${abs / 100n}.${String(abs % 100n).padStart(2, '0')}`;
}
