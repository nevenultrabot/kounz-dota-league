// Ravnopravna podela: od svih mogućih podela uzmi one sa najbližim prosekom, pa između njih žreb.
const TOLERANCE = 20; // koliko prosek sme da bude lošiji od najbolje podele

export function balancedTeams(players, random) {
  const half = players.length / 2;
  const total = players.reduce((s, p) => s + p.mmr, 0);
  const splits = [];
  // Prvi igrač je uvek u prvoj grupi, da se ista podela ne broji dvaput.
  const walk = (i, group, sum) => {
    if (group.length === half) {
      splits.push({ group, diff: Math.abs(total - 2 * sum) / half });
      return;
    }
    if (players.length - i < half - group.length) return;
    walk(i + 1, [...group, players[i].id], sum + players[i].mmr);
    if (i > 0) walk(i + 1, group, sum);
  };
  walk(0, [], 0);
  const best = Math.min(...splits.map((s) => s.diff));
  const fair = splits.filter((s) => s.diff <= best + TOLERANCE);
  const { group } = fair[random(fair.length)];
  const rest = players.map((p) => p.id).filter((id) => !group.includes(id));
  return random(2) ? { a: group, b: rest } : { a: rest, b: group };
}
