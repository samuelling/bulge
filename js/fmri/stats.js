// p-values for t, F and z, both ways, and the false discovery rate
const LG = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
export function lnGamma(x) { let y = x, t = x + 5.5; t -= (x + 0.5) * Math.log(t); let s = 1.000000000190015; for (const c of LG) s += c / ++y; return -t + Math.log(2.5066282746310005 * s / x); }
function betacf(a, b, x) {
  let c = 1, d = 1 - (a + b) * x / (a + 1); d = 1 / (Math.abs(d) < 1e-300 ? 1e-300 : d); let h = d;
  for (let m = 1; m < 400; m++) { let n = m * (b - m) * x / ((a + 2 * m - 1) * (a + 2 * m)); d = 1 / (1 + n * d || 1e-300); c = 1 + n / c || 1e-300; h *= d * c; n = -(a + m) * (a + b + m) * x / ((a + 2 * m) * (a + 2 * m + 1)); d = 1 / (1 + n * d || 1e-300); c = 1 + n / c || 1e-300; const k = d * c; h *= k; if (Math.abs(k - 1) < 1e-12) break; }
  return h;
}
export function lnBetaInc(a, b, x) {       // log of the regularised incomplete beta, good far into the tail
  if (x <= 0) return -Infinity; if (x >= 1) return 0; const l = lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log1p(-x);
  return x < (a + 1) / (a + b + 2) ? l + Math.log(betacf(a, b, x) / a) : Math.log1p(-Math.exp(l) * betacf(b, a, 1 - x) / b);
}
// log of the one-sided tail beyond |t|
export const lnTailT = (t, df) => Math.log(0.5) + lnBetaInc(df / 2, 0.5, df / (df + t * t));
export const lnTailF = (F, a, b) => (F <= 0 ? 0 : lnBetaInc(b / 2, a / 2, b / (b + a * F)));
export const pT = (t, df) => { const q = Math.exp(lnTailT(t, df)); return t > 0 ? q : 1 - q; };          // upper tail
export function lnTailZ(z) { // z >= 0
  if (z < 5) { const x = z / Math.SQRT2, u = 1 / (1 + 0.5 * x), e = -x * x - 1.26551223 + u * (1.00002368 + u * (0.37409196 + u * (0.09678418 + u * (-0.18628806 + u * (0.27886807 + u * (-1.13520398 + u * (1.48851587 + u * (-0.82215223 + u * 0.17087277)))))))); return Math.log(u) + e - Math.LN2; }
  const i = 1 / (z * z); return -0.5 * z * z - Math.log(z * 2.5066282746310002) + Math.log1p(-i * (1 - 3 * i * (1 - 5 * i)));
}
const bisect = (f, lo, hi) => { for (let k = 0; k < 80; k++) { const m = (lo + hi) / 2; if (f(m) > 0) lo = m; else hi = m; } return (lo + hi) / 2; };
export const zFromLn = (l) => (l >= -Math.LN2 ? 0 : bisect(z => lnTailZ(z) - l, 0, 60));                    // |z| whose tail has this log-probability
export const tFromP = (p, df) => { const l = Math.log(p); return bisect(t => lnTailT(t, df) - l, 0, 1000); }; // one-sided, p < 0.5
export const fFromP = (p, a, b) => { const l = Math.log(p); return bisect(f => lnTailF(f, a, b) - l, 0, 1e5); };
// Benjamini-Hochberg: the largest p that still counts, or 0
export function fdr(ps, q) { const s = Float64Array.from(ps).sort(), n = s.length; let k = 0; for (let i = 0; i < n; i++) if (s[i] <= q * (i + 1) / n) k = s[i]; return k; }
