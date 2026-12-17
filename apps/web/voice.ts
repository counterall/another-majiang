import { useEffect, useRef } from "react";
import { phrases, publicCalls } from "../../packages/engine/calls.ts";
import type { TableView } from "../../packages/engine/table.ts";
import { offsets } from "./voiceOffsets.ts";
import url from "./mandarin.mp3";

let context: AudioContext | undefined;
let pack: Promise<AudioBuffer | undefined> | undefined;

// A LAN guest may have their last user gesture in the lobby.
function unlock() {
  if (!window.AudioContext) return;
  const ctx = context ??= new AudioContext();
  if (ctx.state === "suspended") void ctx.resume().catch(error => console.warn("音频未启用", error));
  pack ??= fetch(url).then(async response => {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return ctx.decodeAudioData(await response.arrayBuffer());
  }).catch(error => {
    console.error("普通话语音加载失败", error);
    pack = undefined;
    return undefined;
  });
}
window.addEventListener("pointerup", unlock);
window.addEventListener("keydown", unlock);

export function useVoice(round: TableView, voices: number[], humans: boolean[], enabled: boolean) {
  const previous = useRef(round);
  const readings = useRef(new Map<number, number>());
  const queue = useRef({ end: 0, sources: new Set<AudioBufferSourceNode>() });
  useEffect(() => {
    const current = queue.current;
    return () => {
      for (const source of current.sources) source.stop();
      queue.current = { end: 0, sources: new Set() };
    };
  }, [enabled]);
  useEffect(() => {
    const calls = publicCalls(previous.current, round).filter(call => !humans[call.seat]);
    previous.current = round;
    const ctx = context;
    if (!enabled || !calls.length || !ctx || ctx.state !== "running") return;
    const current = queue.current;
    void pack?.then(buffer => {
      if (!buffer || current !== queue.current) return;
      for (const { seat, phrase } of calls) {
        const line = voices[seat] * phrases.length + phrases.indexOf(phrase);
        const variant = readings.current.get(line) ?? (crypto.getRandomValues(new Uint8Array(1))[0] & 1);
        readings.current.set(line, 1 - variant);
        const index = line * 2 + variant;
        const duration = offsets[index + 1] - offsets[index];
        const source = ctx.createBufferSource();
        source.buffer = buffer;
        source.connect(ctx.destination);
        current.sources.add(source);
        source.onended = () => current.sources.delete(source);
        const start = Math.max(ctx.currentTime, current.end);
        source.start(start, offsets[index], duration);
        current.end = start + duration;
      }
    });
  }, [round, voices, humans, enabled]);
  return context;
}
