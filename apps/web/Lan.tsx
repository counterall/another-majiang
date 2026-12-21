import { useEffect, useRef, useState, type ComponentType } from "react";
import { QRCodeSVG } from "qrcode.react";
import { io, type Socket } from "socket.io-client";
import { levels, styles } from "../../packages/ai/profile.ts";
import { seats, winds, type TableView } from "../../packages/engine/table.ts";
import type { Action } from "../../packages/engine/round.ts";
import { protocolVersion, refusals, type CloudAuth, type Commands, type Refusal, type Snapshot, type Updates } from "../../packages/lan/protocol.ts";
import type { Replay } from "../../packages/engine/replay.ts";
import { History } from "./Review.tsx";
import { pickBlessing } from "./look.ts";
import { defaultName, loadName } from "./name.ts";

type Props = {
  // 局域网：房主（`?host`）或客人（`?join`）。云端：`?cloud` 建房，`?room=<房间号>#<邀请码>` 加入。
  mode: { kind: "局域网"; owner: boolean } | { kind: "云端"; url: string };
  Board: ComponentType<{ round: TableView; replay?: Replay; blessing: string; names: string[]; voices: number[]; lan: Pick<Snapshot, "profiles" | "humans">; mode: Props["mode"]["kind"]; move(a: Action): void; restart?: () => void }>;
};

// 本机身份密钥：局域网房主、局域网客人和云端各一个（云端每人同时只在一个房间，房主和客人共用）。
function identity(storage: string) {
  let key = localStorage.getItem(storage);
  if (!key) {
    key = Array.from(crypto.getRandomValues(new Uint8Array(24)), n => n.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(storage, key);
  }
  return key;
}

// 云端要连接的房间：建房（口令）或加入（房间号与邀请码）。
type Target = { passphrase: string } | { room: string; code: string };
// 地址里的云端邀请：`?room=<房间号>#<邀请码>`。已入座的人凭本机密钥重连，邀请码可以为空。
function invited(): Target | undefined {
  const room = new URLSearchParams(location.search).get("room");
  return room ? { room, code: location.hash.slice(1) } : undefined;
}
const inviteLink = (invite: { room: string; code: string }) =>
  `${location.origin}${import.meta.env.BASE_URL}?room=${invite.room}#${invite.code}`;
// 云端拒绝连接时 connect_error 带的原因（另一个房间的房间号只随「已在其他房间」给出）。
type Refused = { reason: Refusal; room?: string };
const passphraseRefusals: Refusal[] = ["口令错误", "尝试过多", "房间已满"];

export function Lan({ mode, Board }: Props) {
  const cloud = mode.kind === "云端";
  const owner = mode.kind === "局域网" && mode.owner;
  // 握手参数在每次（重）连接时读取：建房成功后改用房间号与邀请码，口令不保存。
  const target = useRef<Target | undefined>(cloud ? invited() : undefined);
  const [socket] = useState(() => mode.kind === "局域网"
    ? io({ transports: ["websocket"], auth: { owner, key: identity(owner ? "queyou.host" : "queyou.guest") }, autoConnect: false })
    : io(mode.url, {
      transports: ["websocket"], autoConnect: false,
      auth: done => done({ version: protocolVersion, key: identity("queyou.cloud"), ...target.current! } satisfies CloudAuth as Record<string, unknown>),
    }) as Socket<Updates, Commands>);
  const [room, setRoom] = useState<Snapshot>();
  const [message, notify] = useState("");
  const [refused, setRefused] = useState<Refused>();
  const [passphrase, setPassphrase] = useState("");
  const [asking, setAsking] = useState(cloud && !target.current);
  const [dissolving, setDissolving] = useState(false);
  // 预先填入单机昵称；是默认的「你」或没有时留空。
  const [name, setName] = useState(() => { const saved = loadName().name; return saved === defaultName ? "" : saved; });
  const [network, choose] = useState(0);
  // 吉祥话：Board 在暂停、断线时会重新挂载，replay 也只在一局结束后才有，所以放在这里，
  // 只在牌局从无或「结束」变为进行中时换一句；断线期间（room 为空）不算，重连后不变。
  const [blessing, setBlessing] = useState(() => ({ playing: false, text: pickBlessing() }));
  const playing = room ? !!room.table && room.table.phase.kind !== "结束" : blessing.playing;
  if (playing !== blessing.playing) {
    setBlessing({ playing, text: playing ? pickBlessing() : blessing.text });
  }
  useEffect(() => {
    socket.on("state", state => {
      setRoom(state);
      // 云端房主：改用房间号与邀请码重连，地址栏换成邀请链接（刷新后仍回到本房间）。
      if (state.invite) {
        target.current = state.invite;
        history.replaceState(null, "", inviteLink(state.invite));
      }
    });
    socket.on("notice", notify);
    socket.on("connect_error", (error: Error & { data?: Partial<Refused> }) => {
      const reason = error.data?.reason;
      // 服务器拒绝时不会自动重试：显示原因，口令类的错误回到建房表单。
      if (cloud && reason && Object.hasOwn(refusals, reason)) {
        setRefused({ reason, room: error.data?.room });
        if (passphraseRefusals.includes(reason)) setAsking(true);
        return;
      }
      notify(cloud ? "无法连接云端服务器，正在重试。请检查网络。" : "无法连接，正在重试。请检查房主服务及局域网连接。");
    });
    socket.on("connect", () => { notify(""); setRefused(undefined); });
    socket.on("disconnect", reason => {
      setRoom(undefined);
      if (reason === "io server disconnect") notify(old => old || "此座位已在其他页面打开。");
    });
    if (!asking) socket.connect();
    // 在同一页打开同一房间的新邀请链接只改变 hash，不会重新载入：手动重新载入以使用新邀请码。
    const reload = () => location.reload();
    if (cloud) addEventListener("hashchange", reload);
    return () => { socket.off(); socket.disconnect(); removeEventListener("hashchange", reload); };
  }, [socket]);

  if (asking) return <div className="overlay"><article className="lobby">
    <h2>雀友 · 云端联机</h2>
    <form onSubmit={e => {
      e.preventDefault();
      target.current = { passphrase };
      setPassphrase("");
      setRefused(undefined);
      setAsking(false);
      socket.connect();
    }}>
      <p>输入建房口令创建房间；客人请使用房主发来的邀请链接。</p>
      <input type="password" aria-label="建房口令" placeholder="建房口令" required autoComplete="off"
        value={passphrase} onChange={e => setPassphrase(e.target.value)}/>
      <button className="gold">建房</button>
    </form>
    {refused && <p role="alert">{refusals[refused.reason]}</p>}
    <button onClick={() => location.assign(import.meta.env.BASE_URL)}>返回单机</button>
  </article></div>;
  if (refused) return <div className="overlay"><article className="lobby">
    <h2>雀友 · 云端联机</h2>
    <p role="alert">{refusals[refused.reason]}</p>
    {refused.room && <button className="gold" onClick={() => location.assign(`${import.meta.env.BASE_URL}?room=${refused.room}`)}>回到原房间</button>}
    {refused.reason === "版本不符" || refused.reason === "身份无效"
      ? <button className="gold" onClick={() => {
        // 本机密钥格式不对时重新生成，否则刷新后还是同一个错误。
        if (refused.reason === "身份无效") localStorage.removeItem("queyou.cloud");
        location.reload();
      }}>刷新页面</button>
      : <button onClick={() => location.assign(import.meta.env.BASE_URL)}>返回单机</button>}
  </article></div>;
  if (!room) return <div className="overlay">{cloud ? <article className="lobby">
    <p>{message || "正在连接云端服务器…"}</p>
    <button onClick={() => location.assign(import.meta.env.BASE_URL)}>返回单机</button>
  </article> : message || "正在连接房主…"}</div>;
  const { me, table, names, missing, profiles, requests } = room;
  const host = me === 0;
  const invite = room.invite ? inviteLink(room.invite) : room.urls[network];
  // 云端只允许普通/困难：下拉按过滤后的列表取值。
  const allowed = room.levels ?? levels;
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
      <Board mode={mode.kind} names={names} round={table} blessing={blessing.text} voices={room.voices} lan={{ profiles, humans: room.humans }} replay={room.replay} restart={host ? () => socket.emit("lobby") : undefined}
        move={action => {
          const index = table.actions.findIndex(a => a.kind === action.kind &&
            (!("tile" in a) || ("tile" in action && a.tile === action.tile)));
          socket.emit("move", room.revision, index);
        }}/>
      {notice}
    </>;
  }
  return <div className="overlay"><article className="lobby">
    <h2>雀友 · {mode.kind}房间</h2>
    <History/>
    {me === null ? owner ? <p>请用原房主浏览器重新连接。</p> :
      room.playing ? <p>牌局进行中。原玩家请使用原设备、原浏览器和原地址重连。</p> :
      room.waiting ? <p>等待房主确认…</p> :
      <form onSubmit={e => { e.preventDefault(); notify(""); socket.emit("join", name); }}>
        <input placeholder="输入昵称" required maxLength={8} value={name} onChange={e => setName(e.target.value)}/>
        <button className="gold">申请加入</button>
      </form> : <>
      {host && room.invite && invite && <>
        {/* 单独一行，不与「战绩与复盘」挤在一起。 */}
        <div><QRCodeSVG value={invite} size={144} marginSize={4} title="扫码加入"/></div>
        <p>扫码加入，或把邀请链接发给朋友</p>
        <input aria-label="邀请链接" readOnly value={invite} onFocus={e => e.currentTarget.select()}/>
        <div>
          <button onClick={() => navigator.clipboard
            // 非 HTTPS 的局域网地址没有剪贴板接口。
            ? void navigator.clipboard.writeText(invite).then(() => notify("邀请链接已复制。"), () => notify("复制失败，请长按链接手动复制。"))
            : notify("复制失败，请长按链接手动复制。")}>复制链接</button>
          <button onClick={() => socket.emit("rotate")}>换邀请码</button>
          {dissolving ? <>
            <button className="gold" onClick={() => socket.emit("dissolve")}>确认解散</button>
            <button onClick={() => setDissolving(false)}>取消</button>
          </> : <button onClick={() => setDissolving(true)}>解散房间</button>}
        </div>
      </>}
      {host && !cloud && (invite ? <>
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
            onChange={e => socket.emit("configure", s, { ...profiles[s], level: allowed[e.target.selectedIndex] })}>
            {allowed.map(l => <option key={l}>{l}</option>)}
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
