# 云端联机部署

网页仍在 GitHub Pages，云服务器只跑联机服务器 `apps/server/cloud.ts`（Socket.IO，最多 3 个房间）。
Node 只监听 `127.0.0.1`，前面由 Caddy 自动申请 HTTPS 证书并反向代理 WebSocket。

本目录：

- `Caddyfile`：HTTPS 与反向代理。
- `queyou-cloud.service`：systemd 服务（专用用户 `queyou`、崩溃自动重启、存档在 `/var/lib/queyou-cloud`）。
- `cloud.env.example`：环境变量模板。

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `ORIGIN` | 网页的源，如 `https://counterall.github.io`（末尾不带 `/`）。其他来源的连接一律拒绝。 |
| `PASSPHRASE` | 建房口令，至少 12 位，否则拒绝启动。同一 IP 10 分钟内输错 5 次会暂时被拒。 |
| `ROOMS` | 房间上限，只能是 1、2 或 3，默认 2。 |
| `PORT` | 监听端口，默认 3000。 |
| `HOST` | 监听地址，默认 `127.0.0.1`。服务器上不要设（由 Caddy 代理）；只在本地让局域网设备测试时设为 `0.0.0.0`。 |
| `DATA_DIR` | 存档目录，默认 `.queyou-cloud`；服务文件里设为 `/var/lib/queyou-cloud`。 |

房间里没有任何人连接满 30 分钟就会关闭并删除存档；30 分钟内回来可以接着打。云端电脑只有普通/困难。

## 本地测试

部署前可以在一台电脑上试玩，配置都放在仓库根目录的 `.env.cloud`（已 gitignore）：

```sh
cp .env.cloud.example .env.cloud   # 第一次；按需改口令
npm run cloud:local                # 终端 A：云端服务器，端口 3000
npm run web:cloud                  # 终端 B：带云端入口构建网页，在端口 4173 预览
```

房主打开 <http://127.0.0.1:4173/?cloud> 输入口令建房；客人用无痕窗口或另一个浏览器打开邀请链接
（同一浏览器的标签页共用身份密钥，会被当成同一个人）。必须用 `127.0.0.1`，不要用 `localhost`：`ORIGIN` 逐字比较。
存档在 `.queyou-cloud/`，测完可以删掉。

### 让局域网设备一起测

1. 查这台电脑的局域网 IP（macOS：`ipconfig getifaddr en0`；Linux：`hostname -I`；Windows：`ipconfig`），如 `192.168.1.23`。
2. 改 `.env.cloud`：`ORIGIN=http://192.168.1.23:4173`、`VITE_CLOUD_URL=http://192.168.1.23:3000`、`HOST=0.0.0.0`。
3. 重启 `cloud:local`，重跑 `web:cloud`（`VITE_CLOUD_URL` 是构建时打进网页的）。
4. **所有设备（包括这台电脑）**都打开 `http://192.168.1.23:4173/?cloud`；用 `127.0.0.1` 打开会被拒。
   手机扫房主页面的二维码即可加入。

连不上时检查防火墙是否放行 TCP 3000 和 4173，以及设备是否连在同一个网络（访客 Wi-Fi 常常互相隔离）。
局域网 IP 变了要改 `.env.cloud` 并重跑两个脚本。这时网页不是 HTTPS：不会注册离线缓存，「复制链接」用不了（长按链接手动复制）。
`web:cloud` 的预览始终对局域网开放（只是静态网页）；服务器是否对局域网开放由 `HOST` 决定。

`.env.cloud` 不叫 `.env`/`.env.local`，是因为 Vite 平时的构建会自动读那两个文件，会把云端入口带进 `test:e2e`/`test:offline`；
`--mode cloud` 只在 `web:cloud` 里读它，而且只把 `VITE_` 开头的变量打进网页。`web:cloud` 会覆盖 `dist/`。

## 1. 云服务器

推荐**阿里云国际站香港地域**的 ECS：香港不需要备案，大陆和欧洲玩家的延迟都能接受。

- 配置：1 vCPU / 1 GB 内存就够（电脑决策很轻，不做蒙特卡洛推演）。系统选 Ubuntu 24.04 或 Debian 12。
- 费用：国际站的免费 ECS 是**新用户 12 个月试用**，到期后要付费续用或换到其他平台（换平台只需按本文重新部署，
  再把域名的 A 记录改到新 IP）。
- 公网 IP 选固定 IP（ECS 默认的公网 IP 在实例存在期间不变；也可以绑定弹性公网 IP）。
- **安全组**入方向放开 TCP 80 和 443（Caddy 申请证书和 HTTPS），以及你自己 SSH 用的 22。
  不要放开 3000，Node 只监听本机。

## 2. 域名

### DuckDNS 免费域名

（deSEC 已停止免费域名申请，改用 DuckDNS。）

1. 打开 <https://www.duckdns.org>，用 GitHub 等账号登录。
2. 在 domains 里填一个名字（如 `queyou`）点 add domain，得到 `queyou.duckdns.org`。
3. 在这个域名的 current ip 一栏填云服务器的**公网 IP**，点 update ip。云服务器 IP 固定，填一次就行，不需要装动态 DNS 脚本。
4. 等一两分钟后 `ping queyou.duckdns.org` 能解析到服务器 IP 即可。

DuckDNS 偶尔会有解析故障，玩家这时连不上；长期用建议换成自己的域名（见下）。

### 换成自己的域名

在你的 DNS 服务商处添加 A 记录（如 `queyou.example.com` → 服务器 IP），然后把 `Caddyfile` 里的域名换成它，
`sudo systemctl reload caddy`。网页端的 `VITE_CLOUD_URL` 也要一起改。

## 3. 安装 Node 24 和 Caddy

```sh
# Node 24（NodeSource）
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs git
node --version   # 需要 ≥ 24.2

# Caddy（官方 apt 源，见 https://caddyserver.com/docs/install#debian-ubuntu-raspbian）
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

## 4. 部署服务器

```sh
# 专用用户（不能登录），代码归 root 所有、服务只读
sudo useradd --system --no-create-home --shell /usr/sbin/nologin queyou
sudo git clone https://github.com/counterall/another-majiang.git /opt/queyou
cd /opt/queyou
sudo npm ci --omit=dev

# 环境变量：改成自己的口令和 Pages 地址
sudo install -m 600 -o root -g root deploy/cloud.env.example /etc/queyou-cloud.env
sudo nano /etc/queyou-cloud.env

# systemd 服务
sudo cp deploy/queyou-cloud.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now queyou-cloud
sudo systemctl status queyou-cloud

# Caddy：先把 Caddyfile 里的域名改成你的
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

检查：

```sh
curl https://xxx.duckdns.org/health     # 应输出 ok
journalctl -u queyou-cloud -f        # 服务器日志
journalctl -u caddy -f               # 证书申请失败时看这里（多半是安全组没开 80/443 或 A 记录没生效）
```

## 5. 网页端

在 GitHub 仓库 Settings → Secrets and variables → Actions → Variables 新建仓库变量
`VITE_CLOUD_URL`，值为 `https://xxx.duckdns.org`，然后重新部署 Pages（Actions → Deploy to GitHub Pages → Run workflow）。没设这个变量时菜单里不显示「云端联机」。

使用：单机对局中点右上角菜单 →「云端联机」，输入建房口令建房；把房间里的二维码或邀请链接发给朋友，
朋友填昵称申请、你同意后开局。房主可以「换邀请码」（旧链接立即失效）或「解散房间」。

## 更新

```sh
cd /opt/queyou
sudo git pull
sudo npm ci --omit=dev
sudo systemctl restart queyou-cloud
```

房间存档在重启后自动恢复，玩家会自动重连。如果这次更新改了联机协议，旧页面会提示「请刷新页面」。

改口令或房间上限：编辑 `/etc/queyou-cloud.env` 后 `sudo systemctl restart queyou-cloud`。

## 备份与迁移

所有状态都在 `/var/lib/queyou-cloud/rooms/<房间号>.json`（每个房间一份，含进行中的牌局和邀请码）。

```sh
sudo tar czf queyou-cloud-$(date +%F).tgz -C /var/lib queyou-cloud
```

房间无人 30 分钟就会删除，所以通常只在迁移服务器时才需要备份：在新服务器部署好后，停掉服务，
把目录解压回 `/var/lib/`（属主 `queyou`），再启动。
