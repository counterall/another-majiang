import { decide, type Decision } from "../../packages/ai/bot.ts";

self.onmessage = ({ data }: MessageEvent<Decision>) => {
  self.postMessage(decide(data.view, data.profile));
};
