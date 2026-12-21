import { botNames } from "../../packages/lan/protocol.ts";

// 单机玩家昵称：保存在 localStorage，只访问 localStorage，不碰别的 DOM，可在 Node 里做单元测试。
export const nameKey = "queyou.name.v1";
export const defaultName = "你";
const botNameList: readonly string[] = Object.values(botNames);
const unreadable = "不能读取昵称，已使用「你」。";

// 校验用户输入的昵称：去掉首尾空格，清空回到「你」；规则同联机加入（按 .length 1～8 个字），不能与电脑同名。
export function checkName(input: string): { name: string; error: string } {
  const name = input.trim();
  if (!name) return { name: defaultName, error: "" };
  if (name.length > 8) return { name: "", error: "请填写 1～8 字昵称。" };
  if (botNameList.includes(name)) return { name: "", error: "昵称已被使用。" };
  return { name, error: "" };
}

// 解析保存的昵称：没有保存过时返回「你」；保存的内容无效时回到「你」并提示。
export function parseName(text: string | null): { name: string; warning: string } {
  if (text === null) return { name: defaultName, warning: "" };
  const checked = checkName(text);
  if (checked.error) return { name: defaultName, warning: unreadable };
  return { name: checked.name, warning: "" };
}

export function loadName() {
  try {
    return parseName(localStorage.getItem(nameKey));
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return { name: defaultName, warning: unreadable };
  }
}

// 保存已经 checkName 校验过的昵称，返回是否已保存。保存失败时调用方仍使用新昵称，只在本次打开页面期间有效。
export function saveName(name: string) {
  try {
    localStorage.setItem(nameKey, name);
    return true;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return false;
  }
}
