// 生成霞鹜文楷子集：`npm run font`，或离线时 `npm run font -- <已下载的 LXGWWenKai-Medium.ttf>`。
// 原字体固定版本并校验 sha256，保证每次生成结果一致。
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import subsetFont from "subset-font";
import { glyphs } from "./font-glyphs.ts";

const source = "https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/LXGWWenKai-Medium.ttf";
const sha256 = "f4b8a34d1f838fe411540cb7c97b1c384ac9738a876c4104500bc42508b2312a";
const target = new URL("../apps/web/fonts/lxgw-wenkai-queyou.woff2", import.meta.url);

const local = process.argv[2];
let font: Buffer;
if (local) font = await readFile(local);
else {
  const response = await fetch(source);
  if (!response.ok) throw new Error(`下载字体失败：${response.status} ${source}`);
  font = Buffer.from(await response.arrayBuffer());
}
const digest = createHash("sha256").update(font).digest("hex");
if (digest !== sha256) throw new Error(`字体校验失败：sha256 为 ${digest}，应为 ${sha256}`);

const text = [...new Set(glyphs)].join("");
const subset = await subsetFont(font, text, { targetFormat: "woff2" });
await writeFile(target, subset);
console.log(`已生成 ${target.pathname}：${text.length} 个字，${(subset.length / 1024).toFixed(1)} KB`);
