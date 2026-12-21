import { test } from "node:test";
import assert from "node:assert/strict";
import { botNames, bots, protocolVersion, seatVoices } from "./protocol.ts";

test("电脑默认名与固定语音表：1 号阿花（女声 3）、2 号叶师傅（男声 0）、3 号雷当（男声 1），0 号占位 2", () => {
  assert.deepEqual(bots, [1, 2, 3]);
  assert.deepEqual(botNames, { 1: "阿花", 2: "叶师傅", 3: "雷当" });
  // 下标对应 voiceOffsets.ts 的注释：0 zm_yunjian（男）、1 zm_yunyang（男）、2 zf_xiaobei（女）、3 zf_xiaoxiao（女）。
  assert.deepEqual(seatVoices, [2, 3, 0, 1]);
});

test("联机协议版本保持 1：改名与固定语音表不改变协议结构", () => {
  assert.equal(protocolVersion, 1);
});
