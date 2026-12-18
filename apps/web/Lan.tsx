import { useEffect, useState, type ComponentType } from "react";
import { QRCodeSVG } from "qrcode.react";
import { io, type Socket } from "socket.io-client";
import { levels, styles } from "../../packages/ai/profile.ts";
import { seats, winds, type TableView } from "../../packages/engine/table.ts";
import type { Action } from "../../packages/engine/round.ts";
import type { Commands, Snapshot, Updates } from "../../packages/lan/protocol.ts";
import type { Replay } from "../../packages/engine/replay.ts";
import { History } from "./Review.tsx";
import { pickBlessing } from "./look.ts";

type Props = {
  owner: boolean;
  Board: ComponentType<{ round: TableView; replay?: Replay; blessing: string; names: string[]; voices: number[]; lan: Pick<Snapshot, "profiles" | "humans">; move(a: Action): void; restart?: () => void }>;
};

function connect(owner: boolean): Socket<Updates, Commands> {
  const storage = owner ? "queyou.host" : "queyou.guest";
  let key = localStorage.getItem(storage);
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(storage, key);
  }
  return io({ transports: ["websocket"], auth: { owner, key }, autoConnect: false });
}

export function Lan({ owner, Board }: Props) {
  const [socket] = useState(() => connect(owner));
  const [room, setRoom] = useState<Snapshot>();
  const [message, notify] = useState("");
  const [name, setName] = useState("");
  const [network, choose] = useState(0);
  // 吉祥话：Board 在暂停、断线时会重新挂载，replay 也只在一局结束后才有，所以放在这里，
  // 只在牌局从无或「结束」变为进行中时换一句；断线期间（room 为空）不算，重连后不变。
  const [blessing, setBlessing] = useState(() => ({ playing: false, text: pickBlessing() }));
  const playing = room ? !!room.table && room.table.phase.kind !== "结束" : blessing.playing;
  if (playing !== blessing.playing) {
    setBlessing({ playing, text: playing ? pickBlessing() : blessing.text });
  }
  useEffect(() => {
    socket.on("state", setRoom);
    socket.on("notice", notify);
    socket.on("connect_error", () => notify("无法连接，正在重试。请检查房主服务及局域网连接。"));
    socket.on("connect", () => notify(""));
    socket.on("disconnect", reason => {
      setRoom(undefined);
      if (reason === "io server disconnect") notify(old => old || "此座位已在其他页面打开。");
    });
    socket.connect();
    return () => { socket.off(); socket.disconnect(); };
  }, [socket]);

  if (!room) return <div className="overlay">{message || "正在连接房主…"}</div>;
  const { me, table, names, missing, profiles, requests } = room;
  const host = me === 0;
  const invite = room.urls[network];
  const notice = message && <button className="notice" onClick={() => notify("")}>{message} ×</button>;
  if (table) {
    if (missing.length && table.phase.kind !== "结束") return <div className="overlay">
      <article>
        <h2>对局暂停</h2>
        <p>等待 {missing.map(s => names[s]).join("、")} 重新连接</p>
        {host && <>
          {missing.filter(s => s !== 0).map(s => <p key={s}>
            {winds[s]} · {names[s]}
            <button onClick={() => socket.emit("release", s)}>改由电脑接替</button>
          </p>)}
          <button onClick={() => socket.emit("abandon")}>放弃本局</button>
        </>}
        {notice}
      </article>
    </div>;
    return <>
      <Board names={names} round={table} blessing={blessing.text} voices={room.voices} lan={{ profiles, humans: room.humans }} replay={room.replay} restart={host ? () => socket.emit("lobby") : undefined}
        move={action => {
          const index = table.actions.findIndex(a => a.kind === action.kind &&
            (!("tile" in a) || ("tile" in action && a.tile === action.tile)));
          socket.emit("move", room.revision, index);
        }}/>
      {notice}
    </>;
  }
  return <div className="overlay"><article className="lobby">
    <h2>雀友 · 局域网房间</h2>
    <History/>
    {me === null ? owner ? <p>请用原房主浏览器重新连接。</p> :
      room.playing ? <p>牌局进行中。原玩家请使用原设备、原浏览器和原地址重连。</p> :
      room.waiting ? <p>等待房主确认…</p> :
      <form onSubmit={e => { e.preventDefault(); notify(""); socket.emit("join", name); }}>
        <input placeholder="输入昵称" required maxLength={8} value={name} onChange={e => setName(e.target.value)}/>
        <button className="gold">申请加入</button>
      </form> : <>
      {host && (invite ? <>
        <QRCodeSVG value={invite} size={144} marginSize={4} title="扫码加入"/>
        <p>同一局域网扫码加入，或打开以下地址</p>
        <select aria-label="邀请地址" value={network} onChange={e => choose(e.currentTarget.selectedIndex)}>
          {room.urls.map((url, i) => <option key={url} value={i}>{url}</option>)}
        </select>
      </> : <p>未发现局域网地址，请连接网络后重启房主服务。</p>)}
      {requests.map(r => <div key={r.id}>
        {r.name} 申请加入
        <button onClick={() => socket.emit("approve", r.id, true)}>同意</button>
        <button onClick={() => socket.emit("approve", r.id, false)}>拒绝</button>
      </div>)}
      {seats.map(s => <div key={s} className="place">
        <span>{winds[s]} · {names[s]} {me === s ? "（你）" : ""}</span>
        {room.humans[s] ? <>
          {missing.includes(s) ? "离线" : "在线"}
          {s !== 0 && (host || me === s) &&
            <button onClick={() => socket.emit("release", s)}>{host ? "移除" : "离开"}</button>}
        </> : s !== 0 && <>
          电脑
          <select aria-label={`${winds[s]}家难度`} disabled={!host} value={profiles[s].level}
            onChange={e => socket.emit("configure", s, { ...profiles[s], level: levels[e.target.selectedIndex] })}>
            {levels.map(l => <option key={l}>{l}</option>)}
          </select>
          <select aria-label={`${winds[s]}家牌风`} disabled={!host} value={profiles[s].style}
            onChange={e => socket.emit("configure", s, { ...profiles[s], style: styles[e.target.selectedIndex] })}>
            {styles.map(l => <option key={l}>{l}</option>)}
          </select>
        </>}
      </div>)}
      {host ? <button className="gold" disabled={!!requests.length || !!missing.length}
        onClick={() => socket.emit("start")}>开始对局</button> : "等待房主开局"}
    </>}
    {notice}
  </article></div>;
}
