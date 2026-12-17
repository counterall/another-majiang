import { countFan, type Seat } from "../engine/score.ts";
import { seats } from "../engine/table.ts";
import { levels, styles, type Profile } from "./profile.ts";
import { runRound } from "./simulate.ts";

type Match = ReturnType<typeof runRound>;

export function outcome({ round, end }: Match, seat: Seat) {
  const won = "winner" in end ? end.winner === seat : "winners" in end && end.winners.includes(seat);
  const selfDraw = "winner" in end && won;
  const paid = "payer" in end && end.payer === seat;
  const melds = round.melds[seat];
  const hand = "tile" in end ? [...round.hands[seat], end.tile] : round.hands[seat];
  const fan = won && end.result !== "流局" ? countFan({ seat, hand, melds }, end.result) : null;
  const score = round.scores[seat];
  const rank = 1 + round.scores.filter(n => n > score).length +
    (round.scores.filter(n => n === score).length - 1) / 2;
  return { score, rank, won, selfDraw, paid, fan, opened: melds.some(m => m.kind !== "暗杠") };
}

export function compete(profile: Profile, count: number, start: number) {
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isInteger(start) ||
      start < 0 || start + count > 2 ** 32) throw new RangeError("请指定正整数种子数及有效的 32 位起始种子");
  const times: number[] = [];
  const results = [];
  const bySeed = [];
  for (let seed = start; seed < start + count; seed++) {
    let net = 0;
    for (const seat of seats) {
      const match = runRound(seed, { [seat]: profile }, (s, ms) => {
        if (s === seat) times.push(ms);
      });
      const result = outcome(match, seat);
      results.push(result);
      net += result.score;
    }
    bySeed.push(net / seats.length);
  }
  times.sort((a, b) => a - b);
  const games = results.length;
  const wins = results.filter(r => r.won);
  return {
    profile, games, bySeed,
    net: results.reduce((sum, r) => sum + r.score, 0) / games,
    rank: results.reduce((sum, r) => sum + r.rank, 0) / games,
    win: wins.length / games,
    selfDraw: results.filter(r => r.selfDraw).length / games,
    paid: results.filter(r => r.paid).length / games,
    opened: results.filter(r => r.opened).length / games,
    fan: wins.length ? wins.reduce((sum, r) => sum + r.fan!, 0) / wins.length : null,
    p95: times.length ? times[Math.ceil(times.length * .95) - 1] : null,
  };
}

// 同种子的四次轮座不是独立观测；先按种子配对，再估算均值差区间。
export function paired(current: number[], previous: number[]) {
  const n = current.length;
  if (!n || previous.length !== n) throw new Error("配对种子数不匹配");
  const diff = current.map((value, i) => value - previous[i]);
  const mean = diff.reduce((a, b) => a + b, 0) / n;
  if (n < 30) return { mean, interval: null };
  const variance = diff.reduce((sum, x) => sum + (x - mean) ** 2, 0) / (n - 1);
  const radius = 1.96 * Math.sqrt(variance / n);
  return { mean, interval: [mean - radius, mean + radius] };
}

if (import.meta.main) {
  const count = Number(process.argv[2] ?? 3);
  const start = Number(process.argv[3] ?? 1);
  const style = styles.find(s => s === (process.argv[4] ?? "均衡"));
  if (!style || process.argv.length > 5) throw new Error("用法：npm run arena -- 种子数 起始种子 均衡|速攻|防守|大牌");
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`;
  console.log(`牌风：${style}；对手：三名普通·均衡；起始种子 ${start}，每种子轮座四局。`);
  let prior: number[] | undefined;
  const rows = levels.map(level => {
    const r = compete({ level, style }, count, start);
    const change = prior && paired(r.bySeed, prior);
    prior = r.bySeed;
    return {
      难度: level, 局数: r.games, 场均净分: r.net.toFixed(2), 平均名次: r.rank.toFixed(2),
      胡牌: percent(r.win), 自摸: percent(r.selfDraw), 放炮: percent(r.paid), 副露: percent(r.opened),
      胡牌均番: r.fan?.toFixed(2) ?? "—", "决策P95(ms)": r.p95?.toFixed(2) ?? "—",
      比前档: change?.mean.toFixed(2) ?? "—",
      "近似95%区间": change?.interval?.map(x => x.toFixed(2)).join("～") ?? "—",
    };
  });
  console.table(rows);
  if (count < 30) console.log("不足 30 组种子，不估算区间；结果仅作流程观察，不代表实力排名。");
}
