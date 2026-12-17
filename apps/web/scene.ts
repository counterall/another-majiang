import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { seats, type TableView } from "../../packages/engine/table.ts";
import { tiles, type Tile } from "../../packages/engine/tiles.ts";

function cloth() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1024;
  const c = canvas.getContext("2d")!;
  const light = c.createRadialGradient(492, 415, 0, 512, 512, 660);
  light.addColorStop(0, "#208a94");
  light.addColorStop(.68, "#086674");
  light.addColorStop(1, "#03313f");
  c.fillStyle = light;
  c.fillRect(0, 0, 1024, 1024);
  c.translate(512, 512);
  c.strokeStyle = "#0033434a";
  c.lineWidth = 2;
  c.strokeRect(-334, -300, 668, 600);
  c.strokeStyle = "#adebe525";
  c.strokeRect(-332, -298, 664, 596);
  for (let i = 0; i < 8; i++) {
    c.rotate(Math.PI / 4);
    c.beginPath();
    c.moveTo(0, -218);
    c.bezierCurveTo(10, -152, 120, -154, 0, -36);
    c.bezierCurveTo(-120, -154, -10, -152, 0, -218);
    c.closePath();
    c.stroke();
  }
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

const quarter = Math.PI / 2;

export function createTable(canvas: HTMLCanvasElement, context: WebGL2RenderingContext) {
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
  scene.add(key, new T.HemisphereLight(0xe9ffff, 0x7da4b0, 1.85));
  const fill = new T.DirectionalLight(0xfff9ed, 1.9);
  fill.position.set(-3, 6, 8);
  foreground.add(fill, new T.HemisphereLight(0xfff9ef, 0x90b2bc, 2));
  const felt = cloth();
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
  const base = new T.Mesh(new T.PlaneGeometry(26, 24), surface(0xffffff, 0, felt));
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
  const body = box(.976, 1.32, .34, .075);
  const back = box(.975, 1.317, .19, .059);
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

  function draw(round: TableView, hand: Tile[]) {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    // Fit both axes with one scale; setViewOffset also sets the camera aspect.
    const unit = Math.min(width / 24, height / 16.5);
    const tall = width < height;
    const center = tall ? .44 : .406;
    camera.zoom = unit * 2 * camera.position.length() * Math.tan(T.MathUtils.degToRad(camera.fov / 2)) / height;
    camera.setViewOffset(width, height, 0, height * (.5 - center), width, height);
    const feltLayer = canvas.parentElement!.querySelector<HTMLElement>(".felt")!;
    feltLayer.style.setProperty("--unit", `${unit}px`);
    feltLayer.style.setProperty("--center", `${center * 100}%`);
    base.scale.y = rails.scale.z = Math.max(1, height / (unit * 15));
    const density = Math.min(devicePixelRatio, 2);
    if (renderer.getPixelRatio() !== density) renderer.setPixelRatio(density);
    if (canvas.width !== Math.floor(width * renderer.getPixelRatio()) ||
        canvas.height !== Math.floor(height * renderer.getPixelRatio())) renderer.setSize(width, height, false);
    pieces.clear();
    palm.clear();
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
      if (round.phase.kind === "响应" && round.phase.seat === s) river.push(round.phase.tile);
      const columns = lateral ? 6 : tall ? 7 : 8;
      const size = Math.min(tall ? .88 : .77, (lateral || tall ? 4.55 : 3.08) / (1.36 * Math.ceil(river.length / columns)));
      river.forEach((tile, i) => {
        const obj = piece(row, tile);
        obj.rotation.x = -quarter;
        obj.scale.setScalar(size);
        obj.position.set((i % columns - (columns - 1) / 2) * size, .25 * size,
          (lateral ? 3.24 : 1.72) + (Math.floor(i / columns) + .5) * size * 1.36);
      });
    }
    // 正交近景对齐真实按钮，触控、键盘和读屏共用 DOM 命中区。
    eye.right = width;
    eye.top = height;
    eye.updateProjectionMatrix();
    const front = (element: Element, tile: Tile | null) => {
      const rect = element.getBoundingClientRect();
      const obj = piece(palm, tile);
      obj.scale.setScalar(rect.width);
      obj.rotation.x = -.27;
      obj.position.set(rect.left + rect.width / 2, height - rect.top - rect.height / 2, 0);
    };
    const root = canvas.parentElement!;
    root.querySelectorAll("footer button").forEach((button, i) => front(button, hand[i]));
    const fixed = round.melds[round.me].flat();
    root.querySelectorAll("footer .fixed .face").forEach((face, i) => front(face, fixed[i]));
    paint();
  }
  return {
    draw,
    dispose() {
      cancelAnimationFrame(frame);
      images.forEach(i => { i.onload = i.onerror = null; });
      faces.forEach(m => m.map?.dispose());
      felt.dispose();
      geometries.forEach(g => g.dispose());
      materials.forEach(m => m.dispose());
      key.shadow.dispose();
      renderer.dispose();
    },
  };
}
