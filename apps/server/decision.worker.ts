import { parentPort, workerData } from "node:worker_threads";
import { decide, type Decision } from "../../packages/ai/bot.ts";

const { view, profile }: Decision = workerData;
if (!parentPort) throw new Error("电脑决策需在线程内运行");
parentPort.postMessage(decide(view, profile));
