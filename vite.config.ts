import { Resvg } from "@resvg/resvg-js";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

const sizes = [192, 512];
// 180px 只给 iOS 的 apple-touch-icon（index.html），manifest 仍列 192/512。
const pngSizes = [...sizes, 180];
// GitHub Pages 项目站点位于 /仓库名/ 子路径；本机预览与局域网服务仍在根路径。
const base = process.env.BASE_PATH ?? "/";
const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const icon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="#133a32"/>
  <rect x="23" y="16" width="54" height="72" rx="8" fill="#c9ad76"/>
  <rect x="23" y="12" width="54" height="72" rx="8" fill="#fff3d8"/>
  <path d="M50 23V73M34 35H66V56H34Z" fill="none" stroke="#ae3223" stroke-width="6"/>
</svg>`;

export default defineConfig({
  base,
  plugins: [{
    name: "tile-icons",
    apply: "build",
    generateBundle() {
      for (const size of pngSizes) {
        const png = new Resvg(icon, { fitTo: { mode: "width", value: size } }).render().asPng();
        this.emitFile({ type: "asset", fileName: `tile-${size}.png`, source: png });
      }
    },
  }, VitePWA({
    injectRegister: false,
    manifest: {
      name: "雀友 · 经典麻将", short_name: "雀友", lang: "zh-CN", start_url: base, scope: base,
      display: "standalone", display_override: ["fullscreen", "standalone"],
      orientation: "landscape", theme_color: "#133a32", background_color: "#081f1c",
      icons: sizes.map(s => ({ src: `${base}tile-${s}.png`, sizes: `${s}x${s}`, type: "image/png" })),
    },
    workbox: {
      globPatterns: ["**/*.{html,js,css,png,mp3,woff2,webmanifest}"],
      navigateFallback: `${base}index.html`,
      navigateFallbackAllowlist: [new RegExp(`^${escaped}(?:index\\.html)?$`)],
    },
  })],
});
