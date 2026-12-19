import { useRef, useState } from "react";
import { decide } from "../../packages/ai/bot.ts";
import { efficiency } from "../../packages/ai/efficiency.ts";
import type { Game, Step } from "../../packages/engine/replay.ts";
import { remove, sequence, type Action } from "../../packages/engine/round.ts";
import { seats, winds } from "../../packages/engine/table.ts";
import { tiles } from "../../packages/engine/tiles.ts";
import { Face } from "./Face.tsx";
import { getGames } from "./history.ts";

function describe(action: Action) {
  if (action.kind === "吃") return `吃 ${sequence(action.tile).join("")}`;
  return "tile" in action ? `${action.kind} ${action.tile}` : action.kind;
}

function analysis({ view }: Step, action: Action) {
  if (action.kind !== "出牌") return describe(action);
  const hand = [...view.hand];
  remove(hand, action.tile);
  const result = efficiency(hand, view.fixed, [...view.exposed, action.tile]);
  const status = result.steps === 0 ? "听牌" : `${result.steps} 向听`;
  return `${describe(action)} · ${status} · 有效进张 ${result.total} 张`;
}

function Coach({ step }: { step: Step }) {
  const { view, action } = step;
  const advice = decide(view, { level: "困难", style: "均衡" });
  return <>
    <div className="review-hand">
      {[...view.hand].sort((a, b) => tiles.indexOf(a) - tiles.indexOf(b))
        .map((tile, i) => <Face key={i} tile={tile}/>)}
    </div>
    <p>余牌 {view.remaining} 张　{view.phase.kind === "响应" &&
      `${winds[view.phase.seat]}家${view.phase.source} ${view.phase.tile}`}</p>
    <p>你的选择：{analysis(step, action)}</p>
    <p className="advice">教练建议：{analysis(step, advice)}</p>
    <small>困难 · 均衡策略，仅参考当时可见信息。进张数是未见张数，不代表牌墙余量。</small>
    {seats.map(s => <div className="public-tiles" key={s}>
      {winds[s]}家 · 副露 {view.groups[s].map(g => g ? g.tiles.join("") : "暗杠").join(" / ") || "无"}
      <br/>弃牌 {view.rivers[s].join(" ") || "无"}
    </div>)}
  </>;
}

function result({ final: { me, phase } }: Game) {
  if ("winner" in phase && phase.winner === me) return phase.result;
  if ("winners" in phase && phase.winners.includes(me)) return "胡牌";
  if ("payer" in phase && phase.payer === me) return "放炮";
  return phase.kind === "结束" && phase.result === "流局" ? "流局" : "未胡";
}

function Library({ games, current }: { games: Game[]; current?: string }) {
  const [game, choose] = useState(() => games.find(g => g.id === current));
  const [index, seek] = useState(0);
  if (game) {
    const step = game.steps[index];
    return <>
      <h2>复盘教练 · {game.mode} · {winds[game.final.me]}家</h2>
      <div>{seats.map(s => `${game.names[s]} ${game.final.scores[s]}分`).join("　")}</div>
      {step ? <>
        <button disabled={!index} onClick={() => seek(index - 1)}>上一步</button>
        第 {index + 1} / {game.steps.length} 次选择
        <button disabled={index === game.steps.length - 1} onClick={() => seek(index + 1)}>下一步</button>
        <Coach step={step}/>
      </> : <p>本局结束前你没有操作机会。</p>}
      <button onClick={() => choose(undefined)}>战绩列表</button>
    </>;
  }
  if (!games.length) return <p>尚无已完成的牌局。</p>;
  const rate = (kinds: string[]) =>
    `${(100 * games.filter(g => kinds.includes(result(g))).length / games.length).toFixed(1)}%`;
  const net = games.reduce((sum, g) => sum + g.final.scores[g.final.me], 0);
  return <>
    <h2>本地战绩 · {games.length} 局</h2>
    <p>胡牌率 {rate(["自摸", "杠上开花", "胡牌"])}　放炮率 {rate(["放炮"])}　场均净分 {(net / games.length).toFixed(2)}</p>
    <small>当前浏览器与地址下最近 100 局</small>
    {games.map(g => <button className="game-row" key={g.id} onClick={() => { seek(0); choose(g); }}>
      {new Date(g.date).toLocaleString("zh-CN")} · {g.mode} · {winds[g.final.me]}家 · {result(g)} · {g.final.scores[g.final.me]} 分
    </button>)}
  </>;
}

export function History({ current }: { current?: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [games, setGames] = useState<Game[]>();
  const [failed, fail] = useState(false);
  async function open() {
    fail(false);
    dialog.current?.showModal();
    try {
      setGames(await getGames());
    } catch (error) {
      console.error("战绩读取失败", error);
      fail(true);
    }
  }
  return <>
    <button onClick={open}>{current ? "复盘本局" : "战绩与复盘"}</button>
    <dialog className="history" ref={dialog} onClose={() => setGames(undefined)} aria-label="战绩与复盘">
      <button onClick={() => dialog.current?.close()}>关闭</button>
      {failed ? <p role="alert">无法读取战绩，请检查浏览器存储权限。</p>
        : games ? <Library games={games} current={current}/> : <p>正在读取战绩…</p>}
    </dialog>
  </>;
}
