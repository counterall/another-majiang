import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { seats, type TableView } from "../../packages/engine/table.ts";
import { tiles, type Tile } from "../../packages/engine/tiles.ts";
import { layoutMapper } from "./layout.ts";
import { themes, tileStyles, type Felt, type Look } from "./look.ts";

const font = "\"LXGW WenKai Queyou\", \"Kaiti SC\", STKaiti, KaiTi, serif";

function cloth([inner, middle, outer]: Felt) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d")!;
  const light = c.createRadialGradient(492, 415, 0, 512, 512, 660);
  light.addColorStop(0, inner);
  light.addColorStop(.68, middle);
  light.addColorStop(1, outer);
  c.fillStyle = light;
  c.fillRect(0, 0, 1024, 1024);
  c.translate(512, 512);
  c.strokeStyle = "#0000004a";
  c.lineWidth = 2;
  c.strokeRect(-334, -300, 668, 600);
  c.strokeStyle = "#ffffff25";
  c.strokeRect(-332, -298, 664, 596);
  const image = c.getImageData(0, 0, 1024, 1024);
  let noise = 143;
  for (let i = 0; i < image.data.length; i += 4) {
    noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0;
    const grain = (noise / 2 ** 32 - .5) * 14;
    for (let j = 0; j < 3; j++) image.data[i + j] += grain;
  }
  c.putImageData(image, 0, 0);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

// 竹背：程序画的竹纹（纵向纤维加一道竹节），不用图片。
function bamboo() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const c = canvas.getContext("2d")!;
  const tone = c.createLinearGradient(0, 0, 256, 0);
  tone.addColorStop(0, "#c99d45");
  tone.addColorStop(.5, "#e2bf68");
  tone.addColorStop(1, "#b88a35");
  c.fillStyle = tone;
  c.fillRect(0, 0, 256, 256);
  let noise = 71;
  const next = () => (noise = (Math.imul(noise, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  for (let x = 0; x < 256; x += 3 + next() * 5) {
    c.fillStyle = `rgba(92, 64, 20, ${.06 + next() * .12})`;
    c.fillRect(x, 0, 1 + next() * 1.5, 256);
  }
  c.fillStyle = "#6b4f1c66";
  c.fillRect(0, 118, 256, 8);
  c.fillStyle = "#fff3c840";
  c.fillRect(0, 126, 256, 3);
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  return texture;
}

// 吉祥话：两行各两字，半透明金色，画在单独的平面上（竖屏拉伸桌布时不变形）。
function lettering(canvas: HTMLCanvasElement, words: string) {
  const c = canvas.getContext("2d")!;
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.font = `236px ${font}`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillStyle = "#ffd98a";
  c.shadowColor = "#3b1d0080";
  c.shadowBlur = 12;
  c.fillText(words.slice(0, 2), 256, 136, 500);
  c.fillText(words.slice(2), 256, 384, 500);
}

const quarter = Math.PI / 2;

export function createTable(canvas: HTMLCanvasElement, context: WebGL2RenderingContext, initial: Look, words: string) {
  const renderer = new T.WebGLRenderer({ canvas, context, antialias: true, alpha: true });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.autoClear = false;
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(25.5, 1, 1, 90);
  camera.position.set(0, 29, 22);
  camera.lookAt(0, 0, 0);
  const foreground = new T.Scene();
  const eye = new T.OrthographicCamera(0, 1, 1, 0, .1, 1000);
  eye.position.z = 500;
  const key = new T.DirectionalLight(0xfff4df, 2.25);
  key.position.set(-7, 17, -6);
  key.castShadow = true;
  key.shadow.mapSize.set(1536, 1536);
  Object.assign(key.shadow.camera, { left: -18, right: 18, top: 16, bottom: -16, far: 48 });
  key.shadow.normalBias = .018;
  key.shadow.bias = -.0002;
  const ambient = new T.HemisphereLight(0xffffff, 0xffffff, 1.85);
  scene.add(key, ambient);
  const fill = new T.DirectionalLight(0xfff9ed, 1.9);
  fill.position.set(-3, 6, 8);
  foreground.add(fill, new T.HemisphereLight(0xfff9ef, 0x90b2bc, 2));
  let felt: T.CanvasTexture | undefined;
  let grain: T.CanvasTexture | undefined;
  const materials: T.Material[] = [];
  const geometries: T.BufferGeometry[] = [];
  function surface(color: number, metalness = 0, map: T.Texture | null = null) {
    const material = new T.MeshStandardMaterial({ color, map, metalness, roughness: .42 });
    materials.push(material);
    return material;
  }
  function box(x: number, y: number, z: number, radius: number) {
    const geometry = new RoundedBoxGeometry(x, y, z, 2, radius);
    geometries.push(geometry);
    return geometry;
  }
  const base = new T.Mesh(new T.PlaneGeometry(26, 24), surface(0xffffff));
  geometries.push(base.geometry);
  base.rotation.x = -quarter;
  base.receiveShadow = true;
  scene.add(base);
  const gold = surface(0xe5b560, .45);
  const edge = surface(0x11273a, .28);
  const rails = new T.Group();
  scene.add(rails);
  for (const sign of [-1, 1]) {
    for (const [x, width, height, material] of [
      [13.52, 1.28, .65, edge], [12.89, .065, .54, gold], [13.54, .09, .69, gold],
    ] as const) {
      const rail = new T.Mesh(box(width, height, 26, .08), material);
      rail.position.set(x * sign, 0, 0);
      rail.castShadow = true;
      rails.add(rail);
    }
  }
  const ivory = surface(0xfff9e8);
  const jade = surface(0x00814e);
  const seam = surface(0xe5b560, .6);
  const body = box(.976, 1.32, .34, .075);
  const back = box(.975, 1.317, .19, .059);
  // 黑金的金线：牌身与牌背之间的一圈，所有牌共用一个几何体。
  const line = box(.992, 1.336, .03, .075);
  // 刚打出的牌（latest）下面垫的一圈金框：比牌身略大，压在牌底，材质随主题变色。
  const halo = box(1.1, 1.44, .06, .1);
  let lined = false;
  const writing = document.createElement("canvas");
  writing.width = writing.height = 512;
  const words2d = new T.CanvasTexture(writing);
  words2d.colorSpace = T.SRGBColorSpace;
  const blessing = new T.Mesh(new T.PlaneGeometry(2.7, 2.7),
    new T.MeshBasicMaterial({ map: words2d, transparent: true, opacity: .42, depthWrite: false }));
  geometries.push(blessing.geometry);
  materials.push(blessing.material);
  blessing.rotation.x = -quarter;
  blessing.position.y = .004;
  blessing.visible = false;
  scene.add(blessing);
  const ink = new T.PlaneGeometry(.914, 1.234);
  geometries.push(ink);
  const faces = new Map<Tile, T.MeshBasicMaterial>();
  const pieces = new T.Group();
  const palm = new T.Group();
  scene.add(pieces);
  foreground.add(palm);
  function piece(parent: T.Object3D, tile: Tile | null) {
    const group = new T.Group();
    const bodyMesh = new T.Mesh(body, ivory);
    const cap = new T.Mesh(back, jade);
    bodyMesh.position.z = tile ? .075 : -.075;
    cap.position.z = tile ? -.15 : .15;
    bodyMesh.castShadow = cap.castShadow = true;
    group.add(bodyMesh, cap);
    if (lined) {
      const ring = new T.Mesh(line, seam);
      ring.position.z = tile ? -.07 : .07;
      group.add(ring);
    }
    if (tile) {
      const label = new T.Mesh(ink, faces.get(tile)!);
      label.position.z = .246;
      group.add(label);
    }
    parent.add(group);
    return group;
  }
  let frame = 0;
  function paint() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      renderer.clear();
      renderer.render(scene, camera);
      renderer.clearDepth();
      renderer.render(foreground, eye);
    });
  }
  const images: HTMLImageElement[] = [];
  const glyphs = canvas.parentElement!.querySelectorAll<SVGSVGElement>(".glyphs svg");
  tiles.forEach((t, i) => {
    const svg = glyphs[i].cloneNode(true) as SVGSVGElement;
    svg.setAttribute("width", "192");
    svg.setAttribute("height", "258");
    const image = new Image();
    images.push(image);
    const map = new T.Texture(image);
    map.colorSpace = T.SRGBColorSpace;
    const material = new T.MeshBasicMaterial({ map, transparent: true });
    materials.push(material);
    faces.set(t, material);
    image.onload = () => { map.needsUpdate = true; paint(); };
    image.onerror = () => console.error("牌面纹理加载失败", t);
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
  });

  let look: Look | undefined;
  let text = "";
  let fontReady = false;
  let disposed = false;
  // 等字体加载完再画吉祥话；加载失败则用系统楷体，不报错。
  document.fonts.load(`236px ${font}`, words).catch(() => undefined).then(() => {
    if (disposed) return;
    fontReady = true;
    write(text);
  });
  function write(next: string) {
    text = next;
    if (!fontReady) return;
    lettering(writing, text);
    words2d.needsUpdate = true;
    blessing.visible = true;
    paint();
  }
  // 只在值变化时重画桌布、改材质；换主题不重建渲染器。
  function restyle(next: Look, words: string) {
    let changed = false;
    if (next.theme !== look?.theme) {
      const theme = themes[next.theme];
      const old = felt;
      felt = cloth(theme.felt);
      (base.material as T.MeshStandardMaterial).map = felt;
      (base.material as T.MeshStandardMaterial).needsUpdate = !old;
      old?.dispose();
      edge.color.setHex(theme.edge);
      gold.color.setHex(theme.trim);
      gold.metalness = theme.metal;
      ambient.color.setHex(theme.sky);
      ambient.groundColor.setHex(theme.ground);
      changed = true;
    }
    if (next.tiles !== look?.tiles) {
      const style = tileStyles[next.tiles];
      ivory.color.setHex(style.body);
      jade.color.setHex(style.back);
      if (style.bamboo) grain ??= bamboo();
      if (jade.map !== (style.bamboo ? grain! : null)) {
        jade.map = style.bamboo ? grain! : null;
        jade.needsUpdate = true;
      }
      jade.metalness = style.metal;
      jade.roughness = style.rough;
      lined = style.line;
      changed = true;
    }
    look = next;
    if (words !== text) write(words);
    else if (changed) paint();
  }
  restyle(initial, words);

  // 上次 draw 时各座位（按相对座位 0–3，0 是自己、不投影）手牌中心在画布内的布局坐标。
  let anchors: ({ x: number; y: number } | undefined)[] = [];
  function draw(round: TableView, hand: Tile[]) {
    // 用布局尺寸：触屏竖拿时 #root 整体旋转 90°，getBoundingClientRect 返回的是旋转后的外框。
    const width = canvas.clientWidth, height = canvas.clientHeight;
    if (!width || !height) return;
    // Fit both axes with one scale; setViewOffset also sets the camera aspect.
    const unit = Math.min(width / 24, height / 16.5);
    const tall = width < height;
    const center = tall ? .44 : .406;
    camera.zoom = unit * 2 * camera.position.length() * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) / height;
    camera.setViewOffset(width, height, 0, height * (.5 - center), width, height);
    base.scale.y = rails.scale.z = Math.max(1, height / (unit * 15));
    const density = Math.min(devicePixelRatio, 2);
    if (renderer.getPixelRatio() !== density) renderer.setPixelRatio(density);
    if (canvas.width !== Math.floor(width * renderer.getPixelRatio()) ||
        canvas.height !== Math.floor(height * renderer.getPixelRatio())) renderer.setSize(width, height, false);
    pieces.clear();
    palm.clear();
    const centers: (T.Vector3 | undefined)[] = [];
    for (const s of seats) {
      const side = (s - round.me + 4) % 4;
      const row = new T.Group();
      row.rotation.y = side * quarter;
      pieces.add(row);
      const lateral = side % 2 === 1;
      const rack = lateral ? 10.25 : tall ? 8.7 : 7.25;
      const concealed = side === 0 ? 0 : round.counts[s];
      const groups = side === 0 ? [] : round.melds[s].flatMap<Tile | null>(g => g ?? [null, null, null, null]);
      const count = concealed + groups.length;
      const pitch = Math.min(lateral ? .84 : .95, 12.8 / Math.max(1, count));
      // 弹字和胡牌动画的锚点：这家手牌一排的中心（局部 x=0），绕 y 轴转到该座位的方向。
      if (side !== 0) {
        const angle = side * quarter;
        centers[side] = new T.Vector3(rack * Math.sin(angle), (concealed ? .66 : .25) * pitch, rack * Math.cos(angle));
      }
      for (let i = 0; i < count; i++) {
        const upright = i < concealed;
        const obj = piece(row, upright ? null : groups[i - concealed]);
        obj.scale.setScalar(pitch);
        obj.position.set((i - (count - 1) / 2) * pitch, (upright ? .66 : .25) * pitch, rack);
        if (upright) obj.rotation.y = Math.PI;
        else obj.rotation.x = -quarter;
      }
      // 三边牌墙每墩两张，末墩仅余一张时只绘制下层。
      if (side !== 2) {
        const slot = side === 3 ? 2 : side;
        const amount = Math.floor((round.remaining + 2 - slot) / 3);
        for (let i = 0; i < amount; i++) {
          const wall = piece(row, null);
          wall.scale.setScalar(.78);
          wall.rotation.x = -quarter;
          wall.position.set((Math.floor(i / 2) - (Math.ceil(amount / 2) - 1) / 2) * .79,
            .195 + (i % 2) * .39, lateral ? 8.45 : tall ? 7 : 5.6);
        }
      }
      const river = [...round.rivers[s]];
      // 只有出牌窗口的牌进牌河；补杠窗口的那张仍属于补杠者的副露。
      if (round.phase.kind === "响应" && round.phase.source === "出牌" && round.phase.seat === s) river.push(round.phase.tile);
      const latest = round.latest?.seat === s ? round.latest.index : -1;
      const columns = lateral ? 6 : tall ? 7 : 8;
      const size = Math.min(tall ? .88 : .77, (lateral || tall ? 4.55 : 3.08) / (1.36 * Math.ceil(river.length / columns)));
      river.forEach((tile, i) => {
        const obj = piece(row, tile);
        obj.rotation.x = -quarter;
        obj.scale.setScalar(size);
        obj.position.set((i % columns - (columns - 1) / 2) * size, .25 * size,
          (lateral ? 3.24 : 1.72) + (Math.floor(i / columns) + .5) * size * 1.36);
        if (i === latest) {
          // 牌平放时局部 z 轴朝上；金框贴在牌底（牌身与牌背合起来在 z ∈ [-.245, .245]），随牌一起按 size 缩放。
          const rim = new T.Mesh(halo, gold);
          rim.position.z = -.215;
          obj.add(rim);
        }
      });
    }
    // 对手手牌中心投影成画布内的布局坐标（含 zoom 与 setViewOffset）。画布铺满 main，坐标即 main 内坐标。
    camera.updateMatrixWorld();
    anchors = centers.map(center => {
      if (!center) return undefined;
      const p = center.clone().project(camera);
      return { x: (p.x + 1) / 2 * width, y: (1 - p.y) / 2 * height };
    });
    // 正交近景对齐真实按钮，触控、键盘和读屏共用 DOM 命中区。
    eye.right = width;
    eye.top = height;
    eye.updateProjectionMatrix();
    // 屏幕外框（含选中牌的抬起）用 #root 变换的逆矩阵换回布局坐标，再减去画布位置。
    const layoutBox = layoutMapper(canvas);
    const origin = layoutBox(canvas);
    const front = (element: Element, tile: Tile | null) => {
      const rect = layoutBox(element);
      const obj = piece(palm, tile);
      obj.scale.setScalar(rect.width);
      obj.rotation.x = -.27;
      obj.position.set(rect.left - origin.left + rect.width / 2, height - (rect.top - origin.top) - rect.height / 2, 0);
    };
    const root = canvas.parentElement!;
    root.querySelectorAll("footer button").forEach((button, i) => front(button, hand[i]));
    const fixed = round.melds[round.me].flat();
    root.querySelectorAll("footer .fixed .face").forEach((face, i) => front(face, fixed[i]));
    paint();
  }
  return {
    draw,
    restyle,
    anchors: () => anchors,
    dispose() {
      disposed = true;
      cancelAnimationFrame(frame);
      images.forEach(i => { i.onload = i.onerror = null; });
      faces.forEach(m => m.map?.dispose());
      felt?.dispose();
      grain?.dispose();
      words2d.dispose();
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
      key.shadow.dispose();
      renderer.dispose();
    },
  };
}
