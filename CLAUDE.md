# CLAUDE.md

雀友：浏览器中的四人经典麻将。单机模式与电脑对战（可离线的 PWA，部署在 GitHub Pages），
另有局域网模式：房主电脑上的 Node 服务器主持牌桌，同一网络内的其他设备加入；以及云端联机：
云服务器上的 Node 服务器（`apps/server/cloud.ts`，部署见 `deploy/README.md`）同时主持最多 3 个房间，网页仍在 Pages。

## 命令

需要 Node ≥ 24.2（CI 使用 24）。Node 通过类型擦除直接运行 `.ts`（没有 tsx，Node 代码无需编译）；
`import.meta.main` 需要 24.2 及以上。

- `npm ci`，首次运行 E2E 前执行一次 `npx playwright install chromium`
- `npm test`：单元测试（`node --test packages/*/*.test.ts apps/web/*.test.ts apps/server/*.test.ts`；其他位置的测试不会被执行，
  `apps/web` 下的测试只能测不访问 DOM 的模块，如 `look.ts`）
- `npm run font`：重新生成霞鹜文楷子集（下载固定版本原字体并校验 sha256；离线时 `npm run font -- <ttf 路径>`）
- `npm run typecheck`：`tsc --noEmit`（不检查 `tests/*.mjs` 和 `vite.config.ts`）
- `npm run dev`：Vite，**仅单机**（`?host`/`?join` 需要局域网服务器）
- `npm run build`：typecheck + `vite build` → `dist/`
- `npm run lan`：先构建，再在 :8080 提供 `dist/` 和 Socket.IO。须在仓库根目录运行；
  房主打开 `http://127.0.0.1:8080/?host`（必须是 127.0.0.1，房主校验按该字符串比较）
- `npm run cloud`：云端联机服务器，配置全在环境变量（`ORIGIN`、`PASSPHRASE` 等，见 `deploy/cloud.env.example`），
  不提供网页。网页端在构建时读 `VITE_CLOUD_URL`（Pages 仓库变量），没配置就不显示「云端联机」入口
- `npm run cloud:local` / `npm run web:cloud`：本地试玩云端联机，两者都读 `.env.cloud`（从 `.env.cloud.example` 复制，已 gitignore；
  网页用 `vite build --mode cloud`，在 0.0.0.0:4173 预览；`HOST=0.0.0.0` 加局域网 IP 的 `ORIGIN`/`VITE_CLOUD_URL` 可让局域网设备测试）。不要把这些变量放进 `.env`/`.env.local`，否则普通构建和 E2E 也会带上云端入口
- `npm run test:e2e` / `test:offline` / `test:lan` / `test:cloud`：`tests/*.mjs` 中的 Playwright 脚本，直接用 node 运行：
  单机（dev 服务器）、离线 PWA（构建 + preview）、局域网（构建 + 真实服务器）、云端（带 `VITE_CLOUD_URL` 构建到临时目录，
  网页与云端服务器各占一个端口）
- `npm run simulate -- <局数=10> <种子=1>`：电脑自对局，并断言得分零和
- `npm run arena -- <种子数=3> <起始种子=1> <均衡|速攻|防守|大牌>`：各难度对三名普通·均衡电脑；
  种子数 ≥ 30 才输出置信区间；会打印决策 P95 毫秒数

完成修改前：`npm test` 与 `npm run typecheck` 必须通过，并运行与改动相关的 E2E 脚本
（界面 → `test:e2e`，PWA/静态资源 → `test:offline`，局域网/协议 → `test:lan`，云端/协议/联机界面 → `test:cloud`）。
CI（`.github/workflows/pages.yml`）只在推送到 `main` 时运行 `npm test` + `npm run build` 并部署 Pages；
CI 不跑 E2E，也没有 PR 检查，请在本地运行。

## 代码位置

- `packages/engine/`：纯规则。`round.ts` 为状态机（`startRound`、`legalActions`、`play`；阶段
  出牌 → 响应 → 结束）。`score.ts` 计番（上限 5）与零和结算 `settle`。付分表（底分 = 2^番）：
  明杠、补杠其他三家各付 1，暗杠各付 2（被抢的补杠不收）；自摸、杠上开花其他三家各付 2 倍底分；
  点炮、抢杠胡（被抢杠的人算点炮者）每个胡家各算一份：点炮者付 2 倍底分，既没点炮也没胡的人付 1 倍，
  另一个胡家不付（0 番单响 −2/−1/−1/+4，0 番双响点炮者 −4、旁观者 −2、两个胡家各 +3）。
  这是 #39 的新规则（旧规则只有点炮者付 1 倍、自摸各付 1 倍）；旧数据不迁移：战绩页的场均净分会把新旧规则的局加在一起，
  旧复盘保留当时的分数，单机累计积分也照旧延续。改规则后困难电脑的权重用 arena 同种子配对复核过，保持不变（见 #39 的 PR）。
  庄家：`startRound(random, dealer)` 由庄家拿 14 张先行动，`nextDealer` 按「庄家胡牌连庄，否则下家坐庄」
  决定下一局；风位按座位固定（0 号座位为东），不随庄家轮换。`table.ts` 的 `tableView`
  是玩家可见内容（含 `latest` 刚打出要加金边的牌、`reveal` 结算时亮出的胡牌者手牌），`view.ts` 的 `botView` 是电脑与复盘的输入。`calls.ts` 比较前后两个视图得出报牌语音。
- `packages/ai/`：`bot.ts` 的 `decide(view, profile)`。`profile.ts` 定义难度 新手…大师 × 牌风及启发式评估。
  `efficiency.ts` 计算向听。`search.ts` 对隐藏手牌采样做蒙特卡洛推演（专家 64 / 大师 256 次）。
  `single.ts` 驱动单机流程。
- `packages/lan/protocol.ts`：Socket.IO 的 `Commands`/`Updates`/`Snapshot` 类型，以及运行时的
  `defaults`、`bots`、`botNames`（1 阿花、2 叶师傅、3 雷当）、`seatVoices`（按座位固定的报牌声音，
  单机与服务器共用）。`Snapshot.voices` 保留，服务器总是发这张固定表（0 号座位人类占位）。
- `apps/web/`：React 19 + three.js 客户端。`main.tsx` 为单机，并把 `?host`/`?join`（局域网）和 `?cloud`/`?room=<房间号>#<邀请码>`
  （云端，需 `VITE_CLOUD_URL`）交给 `Lan.tsx`；单机暂停菜单里有「云端联机」入口。
  `scene.ts` 为 3D 牌桌，`layout.ts` 的 `layoutMapper` 把屏幕外框换回布局坐标。`Review.tsx`/`history.ts` 负责战绩与复盘。`voice.ts` 播放报牌语音。
  `totals.ts` 为单机累计积分（localStorage，不碰别的 DOM，可单元测试）；`name.ts` 为单机昵称（同样是 localStorage，可单元测试）。
  单机暂停菜单可改昵称（用 `<label>` 包输入框，失焦/回车提交，修剪后 1～8 字、不能与电脑同名，清空回到「你」），立即生效；
  单机名牌、结算、战绩用昵称，状态栏自己的座位始终显示「你」（`statusText` 传入的 `names` 把自己位置换成「你」）。
  联机名牌自己仍显示「你」；加入表单预填保存的昵称。
  单机名牌和结算框的「累计」是余额（不带「+」，可以为负），前面是内嵌 SVG 金元宝 `Ingot`（`main.tsx`，`.ingot` 按 em 缩放，
  `aria-hidden`、无文字，E2E 按 `textContent` 读数字）；结算行写「本局 +3 · 累计 103」。联机名牌是本局得失，带正负号，不加图标。
  暂停菜单的「积分重置」要点两次（第二次是「确认重置」），四家回到 100，庄家和 `counted` 不变。
  `look.ts` 为外观（主题、牌型、吉祥话）：页面颜色在 `table.css` 的 `[data-theme]`/`[data-tiles]` 变量中，
  3D 颜色和光色在 `look.ts` 的表中，增改主题或牌型两边都要改。
- `apps/server/room.ts`：一个房间的牌桌逻辑（`openRoom`：座位、申请审批、电脑决策、存档，连接表和消息只属于本房间），
  `loadRoom` 读回存档并补默认值，`socketOptions(heartbeat)` 为共用的 Socket.IO 选项。
  `apps/server/lan.ts`：局域网服务器，只有一个房间，负责静态文件、Origin 校验、「房主从 127.0.0.1 连接」和邀请地址（`urls`）。
  `apps/server/cloud.ts`：云端服务器 `serveCloud`，多个房间（`ROOMS` 1～3），共享口令建房、邀请码加入，只提供 Socket.IO 和 `/health`。
  `deploy/`：Caddyfile、systemd 服务、环境变量模板和中文部署步骤。
  两个应用各有一个 `decision.worker.ts` 用于高难度电脑（云端只允许普通/困难，不用 worker）。

## 规则

- **所有规则逻辑只放在 `packages/engine`。** 网页端和服务器不得重新实现规则。`play()` 会按
  `legalActions` 校验并原地修改牌局，因此界面代码调用前先 `structuredClone`。
- **`packages/engine` 和 `packages/ai` 不得使用 DOM 或 Node API。** 它们会在浏览器、Web Worker、
  Node 和 `worker_threads` 中运行。（`arena.ts`/`simulate.ts` 中 `import.meta.main` 块内的命令行入口除外。）
- **隐藏信息。** 玩家只拿到 `tableView`，电脑只拿到 `botView`。两者都隐藏他家手牌和暗杠（为 `null`），
  `tableView` 还会去掉响应阶段的 `replies`；`reveal` 只在结束时列出胡牌者（含其暗杠），没胡的人始终不公开。电脑不得读取真实牌墙；`search.ts` 只对未见牌采样。
- **确定性。** 只有 `startRound`/`deal` 接收注入的 `random`。电脑对同一视图的决策是确定的
  （推演用视图的哈希作种子）。只有 `thinkingDelay` 有意使用 `crypto`；报牌语音按座位性别固定
  （`seatVoices`：1 阿花 zf_xiaoxiao、2 叶师傅 zm_yunjian、3 雷当 zm_yunyang），不再每局随机。
- **响应按优先级依次询问（`round.ts` 的 `replies`）。** 优先级 胡 3 > 明杠/碰 2 > 吃 1，按座位最高一项比较：
  还有优先级更高的座位没回答时本座位的 `legalActions` 为空（不显示提示，与「没有可操作」一样）；已有更高优先级的应答时视为已过；
  只有胡能并列（一炮多响同时询问）。不逐项过滤，所以列表一旦给出，在该座位回答前不变，服务器 `move` 的下标保持有效。
  单机 `nextSeat`、服务器电脑选择、界面都直接跟随 `legalActions`；`search.ts` 推演前先让采样中比本家优先的人过。
  `claimLost` 的「…优先，你的X未成立」提示保留：能胡又能吃的座位按胡的优先级先被问到，若选吃，之后能碰/杠的人仍可抢走（输给胡则一局结束，不提示）。
  **已接受的时间泄露**：提示晚出现会透露「有人能抢但选了过」。普通/困难电脑瞬间回答，几乎看不出（局域网/云端多一条状态消息，晚几毫秒）；专家/大师推演可能慢几百毫秒，
  局域网/云端有多个真人时要等对方真人。不加统一延迟（房主选定）。
- **高难度电脑（`usesSearch`：专家/大师）在 worker 中运行。** 失败时服务器降级为困难并发送提示；
  浏览器则显示警告并暂停。其他难度在主线程运行，必须保持轻量。改动电脑策略后用 `simulate`/`arena` 检查。
- **局域网服务器不信任客户端。** 像现有处理函数一样校验每个 socket 参数。出牌为 `move(revision, index)`，
  index 指向该座位 `legalActions` 中的下标。只有阶段变化时 revision 才递增，所以同一响应窗口内的
  多个座位共用同一版本。版本号过期的 `move` 和同一窗口内的重复应答静默忽略（连点），不发 notice。
  有客人掉线时对局暂停，房主可以 `release` 该座位改由电脑接替，或 `abandon` 放弃本局（庄家不变）。
  所有连接的 Origin 都必须与 Host 一致；房主（0 号座位）还必须从 127.0.0.1 连接。修改 `protocol.ts` 时须同时修改服务器和客户端。
- **云端服务器同样不信任客户端。** 握手 `auth` 为 `CloudAuth`（带 `protocolVersion`，改协议时加一），Origin 必须等于 `ORIGIN`。
  建房 `{ passphrase }`（建房人即房主，每个密钥最多一个房间），加入 `{ room, code }`（已入座的密钥重连不需要邀请码）。
  **每人同时只在一个房间**：已在某房间入座时连别的房间被拒（`已在其他房间`，带 `data.room`），未入座的连接换房时断开。
  拒绝原因在 `connect_error` 的 `data.reason`（`refusals`），客户端显示原因并不再重试。只对口令错误按来源限流
  （`X-Forwarded-For` 最后一项，IPv6 按 /64）。房主可 `rotate` 换邀请码、`dissolve` 解散；房间内无人连接 30 分钟自动解散。
  云端电脑只允许普通/困难（`Snapshot.levels`），界面下拉按这个过滤后的列表取值。
- **基础路径。** Vite 的 `base` 取自 `BASE_PATH`（CI 中为 `/<仓库名>/`）。使用
  `import.meta.env.BASE_URL`，不要写死 `/`。
- **PWA。** Service worker 在 `vite.config.ts` 中生成，在 `main.tsx` 中手动注册，且只在 HTTPS 或本机地址的
  正式构建中注册。Workbox 只预缓存 `html,js,css,png,mp3,woff2,webmanifest`，导航回退只覆盖根路径。
  新的资源类型或路由需要改配置才能离线使用。清单设了 `orientation: "landscape"` 和
  `display_override: ["fullscreen", "standalone"]`（`display` 仍为 `standalone` 兜底；Android 安装后全屏隐藏状态栏，
  iOS 不支持 fullscreen，退回 standalone）。`index.html` 用 `viewport-fit=cover`、iOS 透明状态栏
  （`apple-mobile-web-app-status-bar-style=black-translucent`）、`color-scheme=dark` 和 `apple-touch-icon`
  （指向 `tile-icons` 生成的 `tile-180.png`；部署在子路径，用 `%BASE_URL%`）；body 内联深色背景 `#081f1c` 防启动白屏。
  已添加到主屏幕的图标要删掉重新添加才能读到新的清单/状态栏设置。
- **触屏竖拿旋转成横屏。** `(orientation: portrait) and (pointer: coarse)` 时 `#root` 顺时针转 90°
  （`table.css`），原生 `<dialog>` 在顶层渲染，单独旋转。所以布局里**不要直接写 vw/vh/dvh/vmin**，
  用 `#root > *` 上的 `--vw`/`--vh`/`--vmin`（`calc(n * var(--vw))`）；按尺寸切换的规则用 `@container app`
  （不要用 `@media` 的宽高/方向，`body` 级规则写在 `#root > *` 上）。竖屏规则只留给拉窄的桌面窗口。
  在 JS 里取布局尺寸用 `clientWidth`/`offsetWidth`；`getBoundingClientRect` 是旋转后的屏幕外框，
  需要用 `#root` 变换的逆矩阵换回布局坐标（见 `scene.ts` 手牌叠加）。
- **安全区。** `table.css` 的 `:root` 定义物理方向的原始变量
  `--screen-top/right/bottom/left: env(safe-area-inset-*, 0px)`，`#root` 映射为布局方向的
  `--safe-top/right/bottom/left`；旋转媒体查询里对调（物理上边 = 布局左边）：布局上←物理右、布局右←物理下、
  布局下←物理左、布局左←物理上。布局与 HUD 只用 `--safe-*`：2D 给 `main:not(.immersive)`、`.overlay` 加安全区内边距，
  原生弹窗的最大宽高各减去 `2 * max(--safe-left, --safe-right)` / `2 * max(--safe-top, --safe-bottom)`；3D 的 `.scene` 画布保持全屏铺满，header、四个名牌、nav、footer 各自加偏移
  （宽度 100% 的横条用对称 padding，不要用 left/right）。原生 `<dialog>` 旋转后局部方向与布局一致，同样继承 `--safe-*`。
  E2E 通过覆盖 `:root` 的 `--screen-*` 模拟 `env()`（桌面浏览器里全为 0）。

- **提示区与立体牌。** 提示区（`nav`）里所有「吃」动作合进一个 `<div class="chi" role="group" aria-label="吃">`，
  放在第一个吃动作的位置：开头一个「吃」字（`aria-hidden`），每种吃法一个只含三张牌的按钮，读屏名为
  `吃 三万四万五万` 这样的全称。其他动作按钮的文字只有动作名。立体牌样式（按 `--w` 计算的牌身侧面、牌背、
  黑金的 `--tile-line` 金线和落地阴影）只用于 `nav` 和结算亮牌 `article .reveal`（`table.css` 中
  `:is(nav, article .reveal) .face`）；共用的 `.face`（牌河、2D 副露、复盘）和 2D 手牌不用它。
  名牌（`.badge`）不显示风位，庄家是 `.badge` 内绝对定位到右上角的 `.dealer` 印章。名牌按内容变宽，名字（含「·难度」、最长 8 字的昵称）
  不截断、不换行；3D 横屏时提示区左右内边距至少让出自己名牌的宽度（`immersive.css` 的 `--badge-room`）。
  2D 竖屏布局（拉窄的桌面窗口）里左右两家的名牌名字和分数分两行，不压中间的状态框（E2E 的 `offCenter`）。
- **弹字与胡牌动画（`callPop.ts`、`Pops.tsx`）。** `popCalls` 把吃/碰/杠（含明杠、暗杠、补杠，都显示「杠」）归为
  `kind: "text"`，胡/自摸归为 `kind: "win"`。它们都渲染在 `main` 下铺满的 `.pops` 层（`aria-hidden`、不接收点击、
  裁掉溢出），不在 `.seat` 里：每个元素带 `data-seat`（相对座位 `s0`–`s3`）和 `data-call`（报牌文字）。
  **自己的报牌不弹出**：`useCallPop` 按 `round.me` 过滤掉自己的吃碰杠胡/自摸（报牌语音照常），不在 `Pops` 里过滤。
  弹字是 `<strong class="call-pop">`，胡牌是不含文字的 `<div class="call-pop win">`（DOM 粒子：`i` 烟花光点、`b` 彩带，
  只动画 transform/opacity，固定伪随机布局，不调用 `Math.random`），一炮多响每位胡牌者各一个，减少动态效果时不渲染。
  位置是该家手牌中心：`placePops` 在每次渲染和尺寸变化后（排在 3D 重绘之后）测量，写成 `.pops` 上的 `--s0x`/`--s0y`…；
  自己取 footer 暗手按钮的外框，2D 对手取 `.rack` 外框，3D 对手取 `scene.ts` 在 `draw()` 里投影的手牌中心（`anchors()`）。
  CSS 把中心夹紧在屏幕内（弹字留 `.7em`，胡牌留半个框）。时长都是 `popDuration`（1.5 秒），只有存在不是自己的胡牌者时结算框才等它播完再弹出
  （只有自己胡、流局时立即弹出；用 `round.me` 判断，局域网客人不在 0 号座位）。

## 联动数据（容易悄悄出错）

- **`tiles` 顺序（`engine/tiles.ts`）和 `phrases`（`engine/calls.ts`）决定语音片段下标。**
  `voice.ts` 按 `(voice × phrases.length + 短语下标) × 2 + variant` 在 `voiceOffsets.ts` 中取片段
  （4 种声音 × 41 个短语 × 2 遍朗读）。调整顺序或增加条目而不重新生成 `mandarin.mp3` 和时间偏移，
  就会播错语音。`tiles` 顺序还决定固定种子的发牌结果（单元测试、simulate）和手牌排序。
- **持久化格式没有迁移：**
  - `.queyou/table.json`：整个局域网房间，包括进行中的 `Round`，服务器启动时原样读回。
    新增字段须在 `room.ts` 的 `loadRoom` 中补默认值（如 `room.dealer ??= 0`）。
  - 云端 `DATA_DIR/rooms/<房间号>.json`：同样的房间存档，另含 `id` 和邀请码 `code`；启动时全部读回（`cloud.ts` 里补默认值，
    读不了的改名 `.bad`），房间解散时删除。
  - IndexedDB `queyou-history` v1（store `games`，索引 `date`，保留最近 100 局）。记录中每一步存有
    `botView` 和动作，整局另存最终的 `TableView`（`final`），结构变化会使已保存对局无法复盘（只增可选字段时例外，如 `final` 的 `latest`/`reveal`，旧记录没有）。需提升数据库版本并在 `upgrade` 中处理。
  - localStorage `queyou.totals.v2`（单机累计积分，`apps/web/totals.ts`）：`{ scores: { 你, 阿花, 叶师傅, 雷当 → 整数 }, dealer: 0–3, counted }`。
    按玩家名（`singleNames`）而不是座位或难度保存；玩家自己的键始终是「你」，改昵称不影响积分；`dealer` 是下一局的庄家；`counted` 是最后计入的局（replay）id，按它去重。
    一局进入结束时（`Single` 的 effect，电脑胡牌也算）计入并保存 `nextDealer`；中途「重新开局」计入已付的杠钱，庄家不变。
    进行中的那局不保存（刷新会丢掉它已付的杠钱）。没有存档时四家从 `startingScore`（100）开始（`freshTotals`）；任何一项无效都回到 100、庄家 0 并提示；结构变化时提升后缀。
    `round.scores` 仍是每局从 0 开始（战绩、复盘净分、`simulate` 依赖它），累计只在界面上相加。局域网/云端没有累计分。
    没有 v2 时从 `queyou.totals.v1` 按名字迁移（小林→阿花、老周→叶师傅、阿晴→雷当，不依赖 JSON 键顺序）：有效 v1 迁移并立即写入 v2，
    v1 保留不动（旧版页面只读写 v1，不会覆盖 v2）；有效存档原样读回，不加 100；无效 v1 照旧回到 100 并提示，不写 v2。v2 存在时优先读 v2。
  - localStorage `queyou.name.v1`（单机昵称，`apps/web/name.ts`）：保存修剪后的字符串；没有、读取失败或内容无效时回到「你」并提示。
    联机加入表单预填这里的昵称（是「你」或没有时留空）。
  - localStorage `queyou.look.v1`（外观，`{ theme, tiles }`，两项分别校验，无效项回到默认）。
  - localStorage `queyou.opponents.v1`：结构变化时提升后缀。`queyou.host`/`queyou.guest`（局域网）和 `queyou.cloud`（云端，房主与客人共用）是服务器会校验的
    48 位十六进制身份密钥，保持格式不变。

- **霞鹜文楷子集（`apps/web/fonts/`，OFL）只含 `scripts/font-glyphs.ts` 中的字。** 用这个字体
  （`"LXGW WenKai Queyou"`）显示的新文字必须先加进字表并运行 `npm run font`，否则缺字回退到系统字体。
  吉祥话直接取自 `look.ts`，增改后同样要重新生成。

## E2E 注意事项

- `tests/table.mjs` 在 1366×768（鼠标）、844×390、390×844（触屏）和 390×844（鼠标）下运行，并断言**页面不出现滚动溢出**。
  布局改动必须适配手机。390×844 触屏一轮是旋转过的横屏布局（`#root` 外框等于视口），
  390×844 鼠标一轮是拉窄的桌面窗口，仍用竖屏布局。
- 它用 LCG 固定 `Math.random`，并用 `page.clock` 每次推进 4 秒等电脑出牌，然后断言精确值。
  电脑的出牌节奏必须通过 `setTimeout`/`thinkingDelay` 实现（< 4 秒）。
- 选择器依赖中文可见文字和 aria 标签（`阿花难度`、`复盘本局` 等）及结构（`footer button`、`.center` 等）。
  修改界面文字时须同步更新 `tests/*.mjs`。
- 出现任何 `pageerror`，脚本都会失败；`tests/table.mjs` 还会断言语音片段不重叠。
- `tests/lan.mjs` 会在仓库根目录创建 `dist-lan-test-*`（脚本结束时删除，进程中断时可能残留），
  该目录未被 gitignore，不要提交。`tests/cloud.mjs` 的 `dist-cloud-test-*` 同理（已 gitignore）。

## 约定

- TypeScript strict，ESM/NodeNext。导入本地文件**必须带 `.ts`/`.tsx` 扩展名**。Node 只支持可擦除的
  TS 语法：不要用 `enum`、`namespace` 或参数属性；仅类型的导入用 `import type` 或内联 `type`。
- 领域术语在类型和代码中是中文字符串字面量（`"出牌"`、`"碰"`、`"暗杠"`、牌名如 `"五筒"`），不要翻译。
  界面文字、错误信息和注释使用简体中文。
- 没有 linter 或格式化工具：沿用周围代码风格（2 空格缩进、双引号、分号）。
- 单元测试：`*.test.ts` 与代码放在一起，使用 `node:test` + `node:assert/strict`。
- 不要提交 `dist/`、`node_modules/`、`.queyou/`、`.queyou-cloud/`、`dist-lan-test-*` 或 `dist-cloud-test-*`。
