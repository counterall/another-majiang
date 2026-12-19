// 外观：主题、牌型与每局吉祥话。导入时不访问 DOM，可在 Node 下测试；
// 页面颜色在 table.css / immersive.css 的 [data-theme]/[data-tiles] 中，这里只放 3D 用的颜色。

export type Felt = [inner: string, middle: string, outer: string];

export const themes = {
  翡翠绿: {
    meta: "#133a32", felt: ["#208a94", "#086674", "#03313f"] as Felt, edge: 0x11273a,
    trim: 0xe5b560, metal: .45, sky: 0xe9ffff, ground: 0x7da4b0,
  },
  中国红: {
    meta: "#3d1214", felt: ["#c23a3a", "#8e1d22", "#4a0a10"] as Felt, edge: 0x3a120e,
    trim: 0xe5b560, metal: .45, sky: 0xfff0e6, ground: 0xb07a68,
  },
  绛紫: {
    meta: "#2e1a3a", felt: ["#86549f", "#5c2d78", "#2c1240"] as Felt, edge: 0x24142e,
    trim: 0xd2d6de, metal: .6, sky: 0xf6eeff, ground: 0x9c8ab4,
  },
};

export const tileStyles = {
  象牙翡翠: { body: 0xfff9e8, back: 0x00814e, bamboo: false, metal: 0, rough: .42, line: false },
  竹背: { body: 0xfbf1d6, back: 0xffffff, bamboo: true, metal: 0, rough: .55, line: false },
  黑金: { body: 0xfff9e8, back: 0x151517, bamboo: false, metal: .35, rough: .3, line: true },
};

export type Theme = keyof typeof themes;
export type TileStyle = keyof typeof tileStyles;
export type Look = { theme: Theme; tiles: TileStyle };

export const themeNames = Object.keys(themes) as Theme[];
export const tileNames = Object.keys(tileStyles) as TileStyle[];
export const defaultLook: Look = { theme: "翡翠绿", tiles: "象牙翡翠" };
export const lookKey = "queyou.look.v1";

const has = (record: object, key: unknown): boolean => typeof key === "string" && Object.hasOwn(record, key);

// 主题与牌型分别校验：哪一项无效只把哪一项换回默认值。
export function parseLook(text: string | null): Look {
  let value: unknown;
  try {
    value = text === null ? null : JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const saved = typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
  return {
    theme: has(themes, saved.theme) ? saved.theme as Theme : defaultLook.theme,
    tiles: has(tileStyles, saved.tiles) ? saved.tiles as TileStyle : defaultLook.tiles,
  };
}

// 每局一句，两行各两字。增改句子须重新生成字体子集（见 CLAUDE.md）。
export const blessings = ["财源广进", "喜气洋洋", "平安喜乐", "吉祥如意", "年年有余",
  "恭喜发财", "万事如意", "心想事成", "福星高照", "步步高升"];

// 用 crypto 抽取，不消耗 Math.random（E2E 固定了 Math.random 来固定发牌）。
export function pickBlessing() {
  return blessings[crypto.getRandomValues(new Uint32Array(1))[0] % blessings.length];
}

let current: Look | undefined;
const listeners = new Set<() => void>();

export function getLook() {
  if (!current) {
    try {
      current = parseLook(localStorage.getItem(lookKey));
    } catch (error) {
      if (!(error instanceof DOMException)) throw error;
      current = defaultLook;
    }
  }
  return current;
}

export function subscribeLook(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function applyLook(look: Look) {
  const root = document.documentElement;
  root.dataset.theme = look.theme;
  root.dataset.tiles = look.tiles;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themes[look.theme].meta);
  // 覆盖 index.html 里防启动白屏的内联深色背景，加载后跟随主题。
  const body = document.body as HTMLElement | undefined;
  if (body) body.style.background = "var(--bg)";
}

// 立即生效；返回是否已保存。保存失败时仍在本次打开页面期间有效。
export function setLook(look: Look) {
  current = look;
  applyLook(look);
  listeners.forEach(listener => listener());
  try {
    localStorage.setItem(lookKey, JSON.stringify(look));
    return true;
  } catch (error) {
    if (!(error instanceof DOMException)) throw error;
    return false;
  }
}
