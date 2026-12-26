// Promena MMR-a se računa iz proseka oba tima.
// Isti proseci: 25. Pobedi slabiji tim: više. Pobedi jači tim: manje.
// Koliko pobednici dobiju, toliko gubitnici izgube.
export const BASE = 25;
export const MIN = 10;
export const MAX = 40;

export const average = (list) => list.reduce((a, b) => a + b, 0) / list.length;

export function mmrChange(winnerAvg, loserAvg, mode = 'prosek') {
  if (mode === 'fiksno') return BASE;
  const expected = 1 / (1 + 10 ** ((loserAvg - winnerAvg) / 400));
  return Math.min(MAX, Math.max(MIN, Math.round(2 * BASE * (1 - expected))));
}
