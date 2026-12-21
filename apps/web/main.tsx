import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { advance, nextSeat, thinkingDelay } from "../../packages/ai/single.ts";
import { levels, styles, usesSearch, type Profile } from "../../packages/ai/profile.ts";
import { nextDealer, play, sequence, startRound, type Action } from "../../packages/engine/round.ts";
import type { Seat } from "../../packages/engine/score.ts";
import { botView } from "../../packages/engine/view.ts";
import { seats, winds, tableView, type TableView } from "../../packages/engine/table.ts";
import { claimLost } from "../../packages/engine/calls.ts";
import { botNames, bots as opponents, defaults, seatVoices, type Opponents, type Snapshot } from "../../packages/lan/protocol.ts";
import { useVoice } from "./voice.ts";
import { popDuration, useCallPop } from "./callPop.ts";
import { Pops, placePops } from "./Pops.tsx";
import { statusText } from "./status.ts";
import { Lan } from "./Lan.tsx";
import { tiles, type Tile } from "../../packages/engine/tiles.ts";
import { Face } from "./Face.tsx";
import type { Replay } from "../../packages/engine/replay.ts";
import { History } from "./Review.tsx";
import { saveGame } from "./history.ts";
import "./table.css";
import { createTable } from "./scene.ts";
import "./immersive.css";
import { applyLook, getLook, pickBlessing, setLook, subscribeLook, themeNames, tileNames, type Look } from "./look.ts";
import { checkName, defaultName, loadName, saveName } from "./name.ts";
import { clearTotals, countRound, loadTotals, saveTotals, totalsBySeat, type Totals } from "./totals.ts";

// 模块导入时就设置主题，首屏不会先闪一下默认配色。
applyLook(getLook());

const singleHumans = [true, false, false, false];
const score = (n: number) => n > 0 ? `+${n}` : n;
// 单机累计分前的金元宝：纯装饰（aria-hidden，不含 title 和任何文字），尺寸按 em 跟字号缩放（table.css 的 .ingot）。
const Ingot = () => <svg className="ingot" viewBox="0 0 24 16" aria-hidden="true">
  <ellipse cx="12" cy="7" rx="5.6" ry="5" fill="#f7d256" stroke="#8a5a00" strokeWidth=".8"/>
  <ellipse cx="10.2" cy="5" rx="1.6" ry="1.1" fill="#fff6c8"/>
  <path d="M1 5.6Q3.2 4.6 5.6 7.4Q12 10.4 18.4 7.4Q20.8 4.6 23 5.6Q22.4 14.6 12 14.6Q1.6 14.6 1 5.6Z"
    fill="#e3a91c" stroke="#8a5a00" strokeWidth=".8" strokeLinejoin="round"/>
  <path d="M4.2 10.4Q12 13.6 19.8 10.4" fill="none" stroke="#fde58a" strokeWidth=".9" strokeLinecap="round"/>
</svg>;
const deal = (dealer: Seat = 0) => startRound(Math.random, dealer);
const storageKey = "queyou.opponents.v1";
const newReplay = (): Replay => ({ id: crypto.getRandomValues(new Uint32Array(4)).join("-"), steps: [] });

function useOfflineStatus() {
  const [text, setText] = useState("正在缓存单机资源…");
  useEffect(() => {
    if (!import.meta.env.PROD || !window.isSecureContext || !("serviceWorker" in navigator)) {
      setText("离线缓存需要正式构建及 HTTPS 或本机地址。");
      return;
    }
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { scope: import.meta.env.BASE_URL }).then(async reg => {
      const installing = reg.installing;
      installing?.addEventListener("statechange", () => {
        if (installing.state === "redundant") setText("离线缓存未完成，请联网刷新。");
      });
      await navigator.serviceWorker.ready;
      setText("单机已可离线使用");
    }).catch((error: unknown) => {
      console.error("注册离线服务失败", error);
      setText("无法启用离线缓存，请检查浏览器设置。");
    });
  }, []);
  return text;
}

function loadProfiles() {
  try {
    const text = localStorage.getItem(storageKey);
    if (text === null) return { profiles: defaults, warning: "" };
    const profiles: Opponents = JSON.parse(text);
    if (!opponents.every(s => levels.includes(profiles?.[s]?.level) && styles.includes(profiles?.[s]?.style))) {
      throw new Error("对手配置无效");
    }
    return { profiles, warning: "" };
  } catch (error) {
    if (!(error instanceof DOMException || error instanceof SyntaxError ||
        (error instanceof Error && error.message === "对手配置无效"))) throw error;
    return { profiles: defaults, warning: "不能读取对手设置，已使用默认值。" };
  }
}

// 提示区按钮里画的牌：吃为顺子三张，碰 3 张，杠 4 张，胡为窗口牌，自摸为摸到的牌（手牌末尾），过不画。
function actionTiles(a: Action, round: TableView): Tile[] {
  const { phase } = round;
  const offered = phase.kind === "响应" ? phase.tile : undefined;
  switch (a.kind) {
    case "吃": return sequence(a.tile);
    case "碰": return offered ? [offered, offered, offered] : [];
    case "明杠": return offered ? [offered, offered, offered, offered] : [];
    case "暗杠": case "补杠": return [a.tile, a.tile, a.tile, a.tile];
    case "胡": return offered ? [offered] : [];
    case "自摸": return round.hand.slice(-1);
    default: return [];
  }
}

function River({ river, latest }: { river: Tile[]; latest?: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [river.length]);
  return <div ref={ref} className="river">
    {river.map((t, i) => <Face key={i} tile={t} className={i === latest ? "latest" : undefined}/>)}
  </div>;
}

function Single() {
  const offline = useOfflineStatus();
  // 累计积分与庄家从 localStorage 读回；进行中的那局不保存，刷新后按保存的庄家开新局。
  const [{ totals, warning: totalsWarning }, setTotals] = useState(loadTotals);
  const [{ name: nickname, warning: nameWarning }, setName] = useState(loadName);
  // names 必须是稳定引用：它是 saveGame 与抢牌提示 effect 的依赖，内联数组会让每次渲染都重复写 IndexedDB。
  const names = useMemo(() => [nickname, botNames[1], botNames[2], botNames[3]], [nickname]);
  const [round, setRound] = useState(() => deal(totals.dealer));
  const [replay, setReplay] = useState(newReplay);
  // 吉祥话跟随每局的 replay：只在开新局时换一句。
  const [blessing, setBlessing] = useState(pickBlessing);
  const [paused, pause] = useState(false);
  const [{ profiles, warning }, setSettings] = useState(loadProfiles);
  function configure(seat: typeof opponents[number], profile: Profile) {
    const updated = { ...profiles, [seat]: profile };
    try {
      localStorage.setItem(storageKey, JSON.stringify(updated));
      setSettings({ profiles: updated, warning: "" });
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      setSettings({ profiles: updated, warning: "本地保存失败，设置仅在本次打开页面期间有效。" });
    }
  }
  function commit(next: Totals) {
    if (next === totals) return;
    setTotals({ totals: next, warning: saveTotals(next) ? "" : "本地保存失败，积分仅在本次打开页面期间有效。" });
  }
  // 提交昵称：无效时返回提示、不改名字；有效时立即生效并保存。返回空字符串表示已提交。
  function submitName(input: string): string {
    const checked = checkName(input);
    if (checked.error) return checked.error;
    const saved = saveName(checked.name);
    setName({ name: checked.name, warning: saved ? "" : "本地保存失败，昵称仅在本次打开页面期间有效。" });
    return "";
  }
  const turn = nextSeat(round);
  const phase = round.phase;

  // 一局进入结束时计入累计并保存下一局的庄家。放在 effect 里，电脑胡牌（effect/worker 里推进的局）也会计入；按局 id 去重。
  useEffect(() => {
    if (phase.kind !== "结束" || totals.counted === replay.id) return;
    commit(countRound(totals, replay.id, round.scores, nextDealer(round)));
  });

  useEffect(() => {
    if (paused || turn === undefined || turn === 0) return;
    const profile = profiles[turn];
    let worker: Worker | undefined;
    const timer = setTimeout(() => {
      if (!usesSearch(profile)) {
        setRound(advance(round, turn, undefined, profiles));
        return;
      }
      worker = new Worker(new URL("./decision.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<Action>) => {
        const next = structuredClone(round);
        play(next, turn, data);
        setRound(current => current === round ? next : current);
      };
      worker.onerror = () => {
        setSettings({ profiles, warning: "电脑推演失败，请重试或调整难度。" });
        pause(true);
      };
      worker.postMessage({ view: botView(round, turn), profile });
    }, thinkingDelay(phase));
    return () => {
      clearTimeout(timer);
      worker?.terminate();
    };
  }, [paused, round, turn, phase, profiles]);

  return <>
    <Table key={replay.id} round={tableView(round, 0)} names={names} voices={seatVoices} replay={replay} blessing={blessing}
      move={action => {
        const next = advance(round, 0, action);
        setReplay({ ...replay, steps: [...replay.steps, { view: botView(round, 0), action }] });
        setRound(next);
      }}
      restart={() => { pause(false); setReplay(newReplay()); setBlessing(pickBlessing());
        // 一局结束后按胡牌结果换庄；中途重新开局保持当前庄家，这局已经付的杠钱也计入累计。
        const dealer = phase.kind === "结束" ? nextDealer(round) : round.dealer;
        commit(countRound(totals, replay.id, round.scores, dealer));
        setRound(deal(dealer));
      }}
      single={{ paused, pause, profiles, configure, warning, offline, nickname: { submit: submitName, warning: nameWarning }, totals: {
        base: totalsBySeat(totals), counted: totals.counted === replay.id, warning: totalsWarning,
        clear: () => commit(clearTotals(totals)),
      } }}/>
  </>;
}

type BoardProps = {
  voices: number[];
  lan?: Pick<Snapshot, "profiles" | "humans">;
  // 联机方式，显示在页头。
  mode?: "局域网" | "云端";
  round: TableView;
  replay?: Replay;
  blessing: string;
  names: string[];
  move: (action: Action) => void;
  restart?: () => void;
  single?: {
    paused: boolean; pause: (value: boolean) => void;
    profiles: Opponents; warning: string; offline: string;
    configure: (s: typeof opponents[number], p: Profile) => void;
    // 昵称：submit 返回空字符串表示已提交，否则是错误提示。
    nickname: { submit: (input: string) => string; warning: string };
    // 累计积分：base 是各座位已计入的累计，counted 表示本局是否已计入（已计入时不再加本局得失）。
    totals: { base: number[]; counted: boolean; warning: string; clear: () => void };
  };
};

// 单机暂停菜单里的昵称输入：失焦或回车时提交（修剪后的值）；无效时保留输入并提示。
function NicknameField({ name, submit, warning }: { name: string; submit: (input: string) => string; warning: string }) {
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState("");
  function commit() {
    // 没改动时不重复保存（例如直接关暂停菜单时触发的失焦），但仍把输入整理成修剪后的值。
    if (draft.trim() === name) return setDraft(name);
    const message = submit(draft);
    setError(message);
    if (!message) setDraft(draft.trim() || defaultName);
  }
  return <>
    <form className="nickname" onSubmit={e => { e.preventDefault(); commit(); }}>
      <label>你的昵称 <input value={draft} maxLength={8} autoComplete="off" placeholder="1～8 字"
        onChange={e => { setDraft(e.currentTarget.value); setError(""); }} onBlur={commit}/></label>
      <button hidden type="submit">保存</button>
    </form>
    {(error || warning) && <p role="alert">{error || warning}</p>}
  </>;
}

function LookDialog({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const look = useSyncExternalStore(subscribeLook, getLook);
  const [warning, setWarning] = useState("");
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  const choose = (next: Look) => setWarning(setLook(next) ? "" : "本地保存失败，外观仅在本次打开页面期间有效。");
  return <dialog className="look" ref={dialog} aria-label="外观设置" onClose={close}>
    <h2>外观</h2>
    <fieldset>
      <legend>主题</legend>
      {themeNames.map(theme => <label key={theme}>
        <input type="radio" name="look-theme" checked={look.theme === theme} onChange={() => choose({ ...look, theme })}/>
        <span className="swatch" data-theme={theme}/>{theme}
      </label>)}
    </fieldset>
    <fieldset>
      <legend>牌型</legend>
      {tileNames.map(tiles => <label key={tiles}>
        <input type="radio" name="look-tiles" checked={look.tiles === tiles} onChange={() => choose({ ...look, tiles })}/>
        <span className="tiles" data-tiles={tiles}><i/><i/></span>{tiles}
      </label>)}
    </fieldset>
    {warning && <p role="alert">{warning}</p>}
    <button className="gold" onClick={() => dialog.current?.close()}>完成</button>
  </dialog>;
}

function Table({ round, replay, blessing, names, voices, move, restart, single, lan, mode = "局域网" }: BoardProps) {
  function playerName(s: typeof seats[number]) {
    const profile = s !== 0 && !lan?.humans[s] ? (single ?? lan)?.profiles[s] : undefined;
    return <>{names[s]}{profile && <small className="bot-level">·{profile.level}</small>}</>;
  }
  const canvas = useRef<HTMLCanvasElement>(null);
  const scene = useRef<ReturnType<typeof createTable> | null>(null);
  const [immersive, setImmersive] = useState(false);
  const [selected, select] = useState<number>();
  const [sound, setSound] = useState(() => !muted);
  const [styling, setStyling] = useState(false);
  const look = useSyncExternalStore(subscribeLook, getLook);
  const paused = single?.paused ?? false;
  const ctx = useVoice(round, voices, lan?.humans ?? singleHumans, sound && !paused);
  const pops = useCallPop(round);
  const dealer = round.dealer;
  const { me, phase, actions } = round;
  // 实时进入有别人胡牌的结束时，先让胡牌烟花彩带播完再显示结算；自己的胡牌不放烟花，只有自己胡、流局、
  // 挂载时已结束或减少动态效果（不放烟花）时立即显示。
  const stage = phase.kind !== "结束" ? "play" :
    ("winner" in phase && phase.winner !== me) || ("winners" in phase && phase.winners.some(s => s !== me)) ? "win" : "draw";
  const [previousStage, setPreviousStage] = useState(stage);
  const [resultReady, setResultReady] = useState(true);
  if (stage !== previousStage) {
    setPreviousStage(stage);
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    setResultReady(stage !== "win" || reduced);
  }
  useEffect(() => {
    if (stage !== "win" || resultReady) return;
    const timer = setTimeout(() => setResultReady(true), popDuration + 100);
    return () => clearTimeout(timer);
  }, [stage, resultReady]);
  const [saved, setSaved] = useState("");
  // 单机名牌显示「累计 + 本局目前得失」（杠钱局中结算，会实时变化）；联机只显示本局得失。
  const totalOf = (s: Seat) => single ? single.totals.base[s] + (single.totals.counted ? 0 : round.scores[s]) : round.scores[s];
  // 「积分重置」要点两次：第一次变成「确认重置」。
  const [clearing, setClearing] = useState(false);
  if (clearing && !paused) setClearing(false);
  useEffect(() => {
    if (phase.kind !== "结束" || !replay) return;
    let active = true;
    saveGame({ ...replay, mode: single ? "单机" : "联机", names, date: Date.now(), final: round })
      .then(() => { if (active) setSaved(replay.id); })
      .catch((error: unknown) => {
        console.error("战绩保存失败", error);
        if (active) setSaved("失败");
      });
    return () => { active = false; };
  }, [phase.kind, replay, names, round, single]);
  // 响应阶段只在自己有可选操作时高亮自己（引擎按优先级依次询问，更高优先级的人回答前自己没有选项），
  // 不亮起能抢牌的电脑，以免泄露他家手牌。
  const turn = phase.kind === "出牌" ? phase.seat : actions.length ? me : undefined;
  const canDiscard = turn === me && phase.kind === "出牌";
  const hand = [...round.hand];
  const draw = canDiscard && phase.source !== "吃碰" ? hand.pop() : undefined;
  hand.sort((a, b) => tiles.indexOf(a) - tiles.indexOf(b));
  if (draw) hand.push(draw);

  useLayoutEffect(() => {
    const element = canvas.current!;
    const lost = (event: Event) => { event.preventDefault(); setImmersive(false); };
    function enable() {
      const context = element.getContext("webgl2", { antialias: true, alpha: true });
      if (!context || context.isContextLost()) {
        console.warn("WebGL 2 不可用，使用二维牌桌");
        return;
      }
      scene.current ??= createTable(element, context, getLook(), blessing);
      setImmersive(true);
    }
    enable();
    element.addEventListener("webglcontextlost", lost);
    element.addEventListener("webglcontextrestored", enable);
    return () => {
      element.removeEventListener("webglcontextlost", lost);
      element.removeEventListener("webglcontextrestored", enable);
      scene.current?.dispose();
      scene.current = null;
    };
  }, []);

  useLayoutEffect(() => {
    if (!immersive) return;
    const redraw = () => scene.current?.draw(round, hand);
    scene.current?.restyle(look, blessing);
    const observer = new ResizeObserver(redraw);
    observer.observe(canvas.current!);
    // 安全区随旋转/全屏切换而变：旋转前后布局尺寸可能相同，画布的 ResizeObserver 不会触发，
    // 所以还要在窗口尺寸/方向变化时重绘，手牌才能继续对齐 footer 按钮。
    const orientation = screen.orientation;
    window.addEventListener("resize", redraw);
    window.addEventListener("orientationchange", redraw);
    orientation?.addEventListener("change", redraw);
    redraw();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", redraw);
      window.removeEventListener("orientationchange", redraw);
      orientation?.removeEventListener("change", redraw);
    };
  });

  // 弹字与胡牌动画定位到各家手牌中心：排在 3D 重绘之后（同一次提交与尺寸变化时都先重绘再取投影）。
  const board = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const main = board.current!;
    const place = () => placePops(main, immersive ? scene.current?.anchors() ?? [] : undefined);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(main);
    // 与 3D 重绘相同：旋转只改安全区时 main 尺寸不变，footer 手牌仍会移动。
    const orientation = screen.orientation;
    window.addEventListener("resize", place);
    window.addEventListener("orientationchange", place);
    orientation?.addEventListener("change", place);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("orientationchange", place);
      orientation?.removeEventListener("change", place);
    };
  });

  // 咔哒声只跟随公开动作：出牌（响应窗口中的牌与进入牌河的牌算同一张）、吃碰杠、一局结束。
  // 不含 phase.kind/seat，否则窗口关闭时多响一次，会暴露有人能抢牌。
  const discarded = (s: Seat) => round.rivers[s].length +
    (phase.kind === "响应" && phase.source === "出牌" && phase.seat === s ? 1 : 0);
  const clicks = [...seats.map(discarded), ...round.melds.map(groups =>
    groups.reduce((n, group) => n + (group?.length ?? 4), 0)), phase.kind === "结束"].join();
  // 只在签名变化时响：重新挂载（局域网重连、掉线暂停后恢复）、开启音效或首次创建音频时不响。
  const lastClicks = useRef(clicks);
  useEffect(() => {
    if (lastClicks.current === clicks) return;
    lastClicks.current = clicks;
    if (!ctx || !sound) return;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const time = ctx.currentTime;
    osc.type = "triangle";
    osc.frequency.setValueAtTime(1300, time);
    osc.frequency.exponentialRampToValueAtTime(410, time + .045);
    gain.gain.setValueAtTime(.14, time);
    gain.gain.exponentialRampToValueAtTime(.001, time + .08);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(time + .09);
  }, [clicks, sound, ctx]);

  // 自己提交的吃、碰、明杠：窗口关闭后检查是否被更高优先级抢走。响应按优先级依次询问后，
  // 吃碰杠只会输给并列时的胡（一局结束，不提示），这里作为保险保留。
  const claim = useRef<{ window: TableView; kind: Action["kind"] }>(undefined);
  const [lost, setLost] = useState<{ text: string; id: number }>();
  useEffect(() => {
    const pending = claim.current;
    if (!pending) return;
    // 牌墙变多说明已是新的一局。
    if (round.remaining > pending.window.remaining) claim.current = undefined;
    if (!claim.current || round.phase.kind === "响应") return;
    claim.current = undefined;
    const by = claimLost(pending.window, round);
    if (!by) return;
    const text = `${names[by.seat]}${by.kind === "明杠" ? "明杠" : `${by.kind}牌`}优先，你的${pending.kind}未成立`;
    setLost(current => ({ text, id: (current?.id ?? 0) + 1 }));
  }, [round, names]);
  useEffect(() => {
    if (!lost) return;
    const timer = setTimeout(() => setLost(current => current === lost ? undefined : current), 2500);
    return () => clearTimeout(timer);
  }, [lost]);

  function submit(action: Action) {
    if (phase.kind === "响应" && (action.kind === "吃" || action.kind === "碰" || action.kind === "明杠")) {
      claim.current = { window: round, kind: action.kind };
    }
    move(action);
    select(undefined);
  }
  // 状态栏里自己的座位始终显示「你」，不显示昵称。
  const statusNames = names.map((n, s) => s === me ? "你" : n);
  const status = statusText(phase, me, statusNames, actions.length > 0, canDiscard);
  const buttons = actions.filter(a => a.kind !== "出牌");
  const chis = buttons.filter(a => a.kind === "吃");
  const tilesOf = (action: Action) => actionTiles(action, round).map((t, j) =>
    <Face key={j} tile={t} hidden className={action.kind === "吃" && phase.kind === "响应" && t === phase.tile ? "pick" : undefined}/>);
  return <main ref={board} className={immersive ? "immersive" : ""}>
    <canvas className="scene" ref={canvas} aria-hidden="true"/>
    <div className="glyphs" hidden>{tiles.map(t => <Face key={t} tile={t}/>)}</div>
    <header inert={paused || phase.kind === "结束"}>
      <strong>雀友</strong><span>{single ? "经典麻将 · 单机" : `${mode} · 你是${winds[me]}家`}</span>
      <button onClick={() => { muted = sound; setSound(!sound); }} aria-label={sound ? "关闭音效" : "开启音效"}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9h4l5-5v16l-5-5H3z"/>
          <path d={sound ? "M16 8q4 4 0 8M19 5q7 7 0 14" : "M16 9l6 6m0-6-6 6"}/></svg>
      </button>
      <button onClick={() => setStyling(true)} aria-label="外观设置">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3a9 9 0 0 0 0 18c1.4 0 1.9-1.2 1.1-2.3-.8-1.1 0-2.7 1.4-2.7H17a4 4 0 0 0 4-4c0-5-4-9-9-9z"/>
          <circle cx="7.5" cy="11.5" r="1.2"/><circle cx="10" cy="7.3" r="1.2"/><circle cx="15" cy="7.8" r="1.2"/></svg>
      </button>
      {single && <button onClick={() => single.pause(true)} aria-label="暂停 · 对手设置">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
      </button>}
    </header>
    <section className="felt">
      <p className="blessing" aria-hidden="true">{blessing.slice(0, 2)}<br/>{blessing.slice(2)}</p>
      {!immersive && <div className="center"><span aria-live="polite">{status}</span></div>}
      {lost && <p key={lost.id} className="claim-lost" role="status">{lost.text}</p>}
      {seats.map(s => <div key={s} className={`seat s${(s - me + 4) % 4}`}>
        <div className={turn === s ? "badge active" : "badge"}>
          {/* 名牌只放名字（电脑带难度）和分数，不显示风位；庄家是贴在右上角的小印章。单机显示昵称，联机自己的名牌仍显示「你」。
              单机分数是累计余额（元宝图标 + 不带「+」的数字），联机是本局得失（带正负号）。 */}
          <span>{s === me && !single ? "你" : playerName(s)}</span> <em>{single ? <><Ingot/>{totalOf(s)}</> : score(totalOf(s))}</em>
          {s === dealer && <i className="dealer" title="庄家">庄</i>}
        </div>
        <div className="rack">
          {s !== me && Array.from({ length: round.counts[s] }, (_, i) => <i key={i}/>)}
          {round.melds[s].map((m, i) => <div className="group" key={i}>
            {m ? m.map((t, j) => <Face tile={t} key={j}/>) :
              seats.map(j => <i key={j}/>)}
          </div>)}
        </div>
        {/* 响应窗口中的牌已公开，与 3D 牌桌一样画进出牌者的牌河（状态栏不再总是显示它）。 */}
        <River river={phase.kind === "响应" && phase.source === "出牌" && phase.seat === s ?
          [...round.rivers[s], phase.tile] : round.rivers[s]}
          latest={round.latest?.seat === s ? round.latest.index : undefined}/>
      </div>)}
    </section>
    <nav inert={paused || phase.kind === "结束"}>
      {immersive && !canDiscard && <span aria-live="polite">{status}</span>}
      {canDiscard && (selected === undefined ? <span>点选手牌，再点一次打出</span> :
        <button className="gold" onClick={() => submit({ kind: "出牌", tile: hand[selected] })}>
          打出 {hand[selected]}
        </button>)}
      {buttons.map((a, i) => {
        if (a.kind === "吃") {
          // 所有吃法合进一个「吃」框，放在第一个吃动作的位置：开头一个「吃」字，每种吃法一个只画三张牌的按钮。
          if (a !== chis[0]) return null;
          return <div key={i} className="chi" role="group" aria-label="吃">
            <span aria-hidden="true">吃</span>
            {chis.map((b, j) =>
              <button key={j} className="gold" aria-label={`吃 ${sequence(b.tile).join("")}`} onClick={() => submit(b)}>
                {tilesOf(b)}
              </button>)}
          </div>;
        }
        const label = "tile" in a ? `${a.kind} ${a.tile}` : a.kind;
        return <button key={i} className={a.kind === "过" ? "" : "gold"} aria-label={label} onClick={() => submit(a)}>
          {a.kind}{tilesOf(a)}
        </button>;
      })}
    </nav>
    <footer inert={paused || phase.kind === "结束"}>
      {immersive && round.melds[me].map((group, i) => <span className="fixed" key={`fixed${i}`}>
        {group?.map((t, j) => <Face tile={t} key={j}/>)}
      </span>)}
      {hand.map((tile, i) => <button key={i} disabled={!canDiscard} aria-label={tile}
        aria-pressed={selected === i} className={draw && i === hand.length - 1 ? "draw" : ""}
        onClick={() => selected === i ? submit({ kind: "出牌", tile }) : select(i)}>
        <Face tile={tile}/>
      </button>)}
    </footer>
    <Pops pops={pops} me={me}/>
    {styling && <LookDialog close={() => setStyling(false)}/>}
    {(paused || (phase.kind === "结束" && resultReady)) && <div className="overlay">
      <article role="dialog" aria-modal="true" aria-label="对局菜单">
        {phase.kind === "结束" ? <>
          <h2>{phase.result}</h2>
          {"winner" in phase && <p>{names[phase.winner]}胡牌</p>}
          {"winners" in phase && <p>{names[phase.payer]}{phase.result === "抢杠胡" ? "补杠" : "打出"}{phase.tile} · {phase.winners.map(s => names[s]).join("、")}胡牌</p>}
          {/* 用 div 而不是 p，里面也不放 b：E2E 按 article p / article p b 读结算文字。 */}
          {round.reveal.map(w => <div key={w.seat} className="reveal">
            <span>{names[w.seat]}</span>
            {w.melds.map((m, i) => <span className="group" key={i}>{m.map((t, j) => <Face tile={t} key={j}/>)}</span>)}
            <span className="group">{w.hand.toSorted((a, b) => tiles.indexOf(a) - tiles.indexOf(b)).map((t, j) =>
              <Face tile={t} key={j}/>)}</span>
            <Face tile={w.tile} className="pick"/>
          </div>)}
          {/* 每个 p 里只有一个 b：E2E 按 article p b 计数。 */}
          {/* 单机「本局」带正负号，「累计」是余额，前面放元宝图标（没有文字，textContent 仍是「本局 +3 · 累计 103」）。 */}
          {seats.map(s => <p key={s}>{winds[s]} · {playerName(s)} <b>{single ?
            <>本局 {score(round.scores[s])} · 累计 <Ingot/>{totalOf(s)}</> : `${score(round.scores[s])} 分`}</b></p>)}
          {single?.totals.warning && <p role="alert">{single.totals.warning}</p>}
          {saved === "失败" && <p role="alert">战绩保存失败，请检查本地存储空间。</p>}
          <History current={replay?.id === saved ? saved : undefined}/>
        </> : single && <>
          <h2>已暂停 · 对手设置</h2>
          <NicknameField name={names[0]} submit={single.nickname.submit} warning={single.nickname.warning}/>
          <div className="profiles">
            <span>座位</span><span>难度</span><span>牌风</span>
            {opponents.map(s => <div className="profile" key={s}>
              <span>{winds[s]} · {names[s]}</span>
              <select aria-label={`${names[s]}难度`} value={single.profiles[s].level}
                onChange={e => single.configure(s, { ...single.profiles[s], level: levels[e.currentTarget.selectedIndex] })}>
                {levels.map(l => <option key={l}>{l}</option>)}
              </select>
              <select aria-label={`${names[s]}牌风`} value={single.profiles[s].style}
                onChange={e => single.configure(s, { ...single.profiles[s], style: styles[e.currentTarget.selectedIndex] })}>
                {styles.map(style => <option key={style}>{style}</option>)}
              </select>
            </div>)}
          </div>
          {single.warning && <p role="alert">{single.warning}</p>}
          {single.totals.warning && <p role="alert">{single.totals.warning}</p>}
          <p>从各自下次决策起生效，无需重新开局。</p>
          <p>重新开局将放弃本局进度。</p>
          <div><small>{single.offline}</small></div>
          <History/>
          {cloudUrl && <button onClick={() => location.assign(`${import.meta.env.BASE_URL}?cloud`)}>云端联机</button>}
          <button onClick={() => { if (clearing) single.totals.clear(); setClearing(!clearing); }}>
            {clearing ? "确认重置" : "积分重置"}
          </button>
          <button onClick={() => single.pause(false)}>继续游戏</button>
        </>}
        {restart ? <button className="gold" onClick={() => { select(undefined); restart(); }}>
          {single ? paused ? "重新开局" : "再来一局" : "返回房间"}
        </button> : <p>等待房主返回房间</p>}
      </article>
    </div>}
  </main>;
}

let muted = false;
// 云端联机服务器地址（构建时的 Pages 仓库变量）；没配置时不显示「云端联机」入口。
const cloudUrl: string | undefined = import.meta.env.VITE_CLOUD_URL || undefined;
const query = new URLSearchParams(location.search);
const cloud = cloudUrl && (query.has("cloud") || !!query.get("room"));
createRoot(document.getElementById("root")!).render(cloud ? <Lan mode={{ kind: "云端", url: cloudUrl }} Board={Table}/>
  : query.has("host") || query.has("join") ? <Lan mode={{ kind: "局域网", owner: query.has("host") }} Board={Table}/> : <Single/>);
