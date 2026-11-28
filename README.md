<div align="center">
  <img src="website/public/assets/kurocat-icon.png" alt="KuroCat Duo" width="84" height="84" />
  <h1>KuroCat Duo</h1>
  <p>
    <strong>双猫同桌联机办公桌面宠物 &amp; AI 编程伴侣</strong><br />
    <sub>基于开源项目 <a href="https://github.com/qianyiai/KuroCat"><strong>qianyiai/KuroCat</strong></a> 的双人联机社区分支 · 平时单猫，上线自动合体 · 共享单键盘 · 端到端加密 · Win / macOS / Linux</sub>
  </p>

  <p>
    <strong>🇨🇳 简体中文</strong> &nbsp;·&nbsp;
    <a href="./README.en.md">🇺🇸 English</a> &nbsp;·&nbsp;
    <a href="https://github.com/sawyerfeng/KuroCat-Duo/releases/latest">📦 下载安装包（Win / macOS / Linux）</a> &nbsp;·&nbsp;
    <a href="./cowork-relay/README.md">🐳 自建 Docker 联机服务端</a> &nbsp;·&nbsp;
    <a href="https://github.com/qianyiai/KuroCat">⭐ 致敬原项目 KuroCat</a>
  </p>

  <p>
    <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-22c55e?style=flat-square" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/Based%20on-qianyiai%2FKuroCat%20v5.1.3-38bdf8?style=flat-square" alt="Based on KuroCat" />
    <img src="https://img.shields.io/badge/E2EE-AES--256--GCM-a855f7?style=flat-square" alt="E2EE AES-256-GCM" />
    <img src="https://img.shields.io/badge/Tailscale-Native%20Support-6366f1?style=flat-square" alt="Tailscale Native Support" />
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-818cf8?style=flat-square" alt="Cross Platform" />
  </p>
</div>

> [!NOTE]
> **社区衍生分支声明**：**KuroCat Duo** 是基于 [qianyiai/KuroCat](https://github.com/qianyiai/KuroCat)（MIT 开源协议）二次开发的**非官方社区联机分支**，与原项目官方渠道（`kurocat.org`）相互独立。如仅需单人原版或获取官方预编译安装包，请前往原作者仓库 [**qianyiai/KuroCat**](https://github.com/qianyiai/KuroCat) 与唯一官网 [**kurocat.org**](https://kurocat.org/) 支持原作者！

---

## 🎬 实机效果演示（2D 经典 · 9 大全特性 24 秒一镜到底）

<div align="center">
  <img src="docs/cowork-demo-2d.webp" alt="KuroCat Duo 2D 全特性实机录屏" width="564" />
  <br />
  <sub>
    全透明镂空叠加在编辑器上：纯单人 2D 小黑猫（420×440）→ 进房随机开场（💢 炸毛对哈）→ 对称双鼠标同时点击 → 🔥 双核狂飙连击 → ✋ 双向举爪击掌 → 🐟 喂小鱼干 &amp; ☕ 碰杯喝水 → 🤖 AI 编程围观 + 🍅 番茄钟戴耳机 → 🎉 撒花庆祝 → 👀 双猫侧边叠叠乐探头 → 队友退出自动缩回单猫
  </sub>
</div>

<details>
  <summary>✨ 查看 3D 立体版实机演示录屏</summary>
  <br />
  <div align="center">
    <img src="docs/cowork-demo.webp" alt="KuroCat Duo 3D 双猫同桌共享键盘联机实机录屏" width="564" />
  </div>
</details>

<br />

<table>
  <tr>
    <td align="center" width="50%" valign="top">
      <img src="docs/cowork-shared-3d.png" alt="3D 共享单键盘透明效果" width="400" />
      <br />
      <strong>✨ 3D 共享单键盘 + 对称双鼠标（仅 564px 宽）</strong>
      <br />
      <sub>两只猫肩并肩共用居中键盘、左右各配专属鼠标不打架，背景完全透明镂空</sub>
    </td>
    <td align="center" width="50%" valign="top">
      <img src="docs/cowork-shared-2d.png" alt="2D 共享单键盘透明效果" width="400" />
      <br />
      <strong>🎨 2D 经典对称双鼠标 &amp; 自定义皮肤同步</strong>
      <br />
      <sub>支持 3D/2D/大肥鱼混搭，左猫用左鼠标、右猫用右鼠标，MCP 皮肤自动同步</sub>
    </td>
  </tr>
</table>

---

## ✨ 产品介绍：KuroCat Duo 新增了什么？

在完整保留原版 KuroCat 全部能力（3D/2D 透明置顶桌宠、6 款猫咪 + 大肥鱼、输密码自动闭眼、MCP AI 捏猫、AI 伴侣气泡、OBS 透明源、真猫呼噜与打字音效）的基础上，**KuroCat Duo** 专为「和朋友 / 伴侣 / 同事一起远程办公、写代码、自习」打造了全套双人联机体验：

### 1. 平时单人，上线自动合体
- **无感单/多人切换**：即使一直开着联机功能，只要房间里只有你一个人，窗口就**完全保持原版单猫尺寸（`420 × 440`）**，没有多余的占位框或等待遮罩，也不消耗额外 GPU 资源。
- **自动扩缩**：队友一打开软件进入同一房间，窗口平滑扩展为双猫同桌；队友退出后自动缩回单猫原样。

### 2. 紧凑「共享单键盘 + 左右对称双鼠标」+ 可选「独立双键盘」
- **共享单键盘（默认，宽仅 `564px`）**：两只猫紧挨着坐在同一个居中键盘后面，双方敲击都会同步触发共享键帽下压与回弹，比双键盘省下 **33% 桌面宽度**；同时键盘左右两侧各配一只专属鼠标（左猫左爪握左鼠标、右猫右爪握右鼠标），两人同时用鼠标各滑各的、完全对称不穿模。
- **独立双键盘（`840px`）**：大屏用户可在右键菜单「联机 → 桌面布局」一键切回各自独立键鼠工位。
- **完全透明镂空**：保留原版逐像素透明与鼠标点击穿透（Windows / macOS / Linux 全支持）。

### 3. 3D / 2D / 大肥鱼 / MCP 自定义皮肤全同步
- 两边可以自由混搭（比如你用 3D 小黑猫，队友用 2D 经典或大肥鱼）；
- 使用 MCP AI 定制的专属五官/毛色/花纹皮肤会自动随联机配置同步给队友，对方无需提前导入皮肤文件。

### 4. 丰富的双人办公互动 & 趣味彩蛋
- **进房随机开场动画（双方同步）**：队友入座瞬间随机触发 4 种双猫开场事件——**💢 炸毛对哈**、**💕 贴贴蹭蹭**、**🐾 击掌开工**、**👃 闻闻鼻头**；
- **双向「✋ 举爪等击掌」**：点击举爪后猫猫举手等 6 秒，队友点击 TA 即可啪地击掌炸出星芒，超过 6 秒没回应会委屈收回爪子叹气；
- **🐟 隔空投喂小鱼干 & ☕ 碰杯喝水**：小鱼干/冰美式沿抛物线飞向对方，对方小猫瞪大眼追踪接住嚼嚼嚼；
- **🔥 双核狂飙连击**：两人同时高速敲代码时，共享键盘上方冒出轻度节奏音符与星光，停手即收；
- **👀 双猫侧边「叠叠乐探头」（Edge-Peek）**：拖到屏幕左/右边缘时，键盘双鼠标自动收起，两只猫一上一下扒在屏幕边框暗中观察；
- **🎉 撒花庆祝 & 💤 睡着围观 & 😒 摸头吃醋**：番茄钟结束、发「下班/上线/跑通」或点撒花按钮触发满屏彩带；一方睡着或只摸自己猫时，对方会转头围观或吃醋偷瞄；
- **🤖 AI 编程跨屏围观 & 📊 本机同桌小账本**：自动同步 Claude / Codex 等 AI 编程状态气泡（对方猫会凑过来围观），联机面板底部提供纯内存统计的 `本次并肩时长 & 共同敲键数`（零落盘、零上传）。

### 5. 隐私优先 & 零知识端到端加密
- **按键内容脱敏（默认开启）**：按左/右手区映射安全视觉键位，只同步真实打字节奏与左右爪姿势，**绝不传输你敲了什么字**；密码框自动同步闭眼捂脸。
- **端到端加密（AES-256-GCM）**：
  - 房间口令在本地派生单向 `SHA-256` 哈希作为路由 ID（中继服务器不知道真实房间口令）；
  - 所有昵称、皮肤、手势、气泡、番茄钟全部在客户端使用 **AES-256-GCM + 随机 96-bit IV** 加密后再传输；
  - 即使通过裸 IP 连接，链路监听者与中继服务器都无法解密内容。
- **零用户数据收集**：服务端无数据库、无磁盘写入、不记录 IP/房间号/消息日志；客户端每次连接生成一次性随机临时 `peerId`。

---

## 📖 使用说明

<div align="center">
  <img src="docs/cowork-menu.png" alt="右键菜单联机标签页" width="290" />
</div>

右键桌面小猫打开悬浮菜单，切到 **「联机」** 标签页，提供两种开箱即用的联机方式：

### 方式一：公网房间码联机（跨网 / 异地，推荐）

1. 先部署一个多人可用的中继服务端（支持 Docker 一键部署，见下方章节，或使用 Cloudflare Workers 免费部署）。
2. **A 电脑**：
   - 打开 **双人同桌联机**，填好 **我的昵称**；
   - 选择 **公网房间码**，填入服务端地址（如 `wss://cat.example.com` 或 `ws://<服务器IP>:27423`）；
   - 点击 **随机** 生成 8 位高熵房间口令（如 `CAT-8K4M-9X2P`）并 **复制**，点击 **保存并连接**。
3. **B 电脑**：
   - 填入相同的服务端地址和房间口令，点击 **保存并连接**。
4. 双方连上后即刻自动从单猫合体为双猫同桌；之后每次开机自动重连，无需重复输入。

### 方式二：Tailscale 专属直连 / 局域网直连（免公网服务器，零延迟）

**内置 Tailscale 深度适配**（Windows / macOS / Linux 全支持，纯本地检测、零数据上报）：
- **自动识别本机 Tailscale IP（`100.64.0.0/10`）与 MagicDNS（`*.ts.net`）**：在「局域网房主」面板中自动高亮显示专属 `Tailscale` 地址栏，支持一键复制发给队友；
- **在线 Tailnet 设备一键直连**：在「局域网加入」面板中自动列出同一 Tailnet 下的在线设备，**点一下设备名即可自动填入地址并秒连**；
- **极简地址补全**：手动输入裸 Tailscale IP（如 `100.64.1.23`）或 MagicDNS 域名（如 `alice-mac.tail1234.ts.net`），自动补全 `ws://` 与默认端口 `:27422`，同时自动叠加客户端 AES-256-GCM + WireGuard 双重加密。

操作步骤：
1. **A 电脑（房主）**：
   - 打开 **双人同桌联机** → 选择 **局域网房主**（内置零依赖纯 Rust WebSocket 服务器，默认端口 `27422`，可设可选房间口令 PIN）；
   - 复制自动识别出的 **局域网地址** 或 **Tailscale 专属地址** 发给队友，点 **保存并连接**。
2. **B 电脑（加入）**：
   - 打开 **双人同桌联机** → 选择 **局域网加入**；
   - 如果双方在同一个 Tailscale 网络内，直接点击「🟣 Tailscale 在线设备」里 A 的电脑即可一键直连；或粘贴地址/输入 `100.x.x.x` / `xxx.ts.net` 点 **保存并连接**。

---

## 🐳 部署多人可用的加密中继服务器（Docker）

服务端支持**同时承载数百个独立双人房间**（默认 `MAX_ROOMS=500`），只要部署好这一个服务，任何两位用户填入你的服务器 IP/域名即可自行创建独立加密房间，互不干扰。完整参数说明见 [cowork-relay/README.md](./cowork-relay/README.md)。

### 1. 裸 IP 一键启动（最简单，客户端自带 AES-256-GCM 端到端加密）

```bash
cd cowork-relay
docker compose up -d
```

- 默认监听 `27423` 端口，容器以只读文件系统 + 非 root 用户运行，零日志零落盘；
- 用户在客户端填入 `ws://<你的服务器IP>:27423` 即可自由建房联机。

### 2. 绑定域名 + 自动 HTTPS / `wss://`（推荐公网服务）

将域名解析到服务器 IP 并放行 `80 / 443` 端口，一键启用内置 Caddy 自动签发证书（已配置禁用访问日志）：

```bash
cd cowork-relay
RELAY_DOMAIN=cat.example.com docker compose --profile tls up -d
```

- 用户填入 `wss://cat.example.com`，获得 **TLS (`wss://`) + 客户端 AES-256-GCM 双重加密**。

### 3. Cloudflare Workers 免费公网部署（免买服务器）

```bash
cd cowork-relay
npx wrangler login
npx wrangler deploy
```

---

## 🛠️ 本地编译与打包（Windows / macOS / Linux）

前置依赖：Node.js 18+、Rust 工具链（stable）、以及对应平台的 Tauri v2 系统依赖。

```bash
git clone https://github.com/sawyerfeng/KuroCat-Duo.git
cd KuroCat-Duo
npm install

# 开发模式运行
npm run tauri:dev

# 打包当前平台安装包（Windows .exe / macOS .dmg & .app / Linux .deb & .AppImage）
npm run tauri:build
```

运行测试与构建校验：

```bash
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## 🙏 致敬原项目 & 开源协议声明

### 致敬原项目 KuroCat
**KuroCat Duo** 的全部核心渲染引擎（Three.js 3D 手办级体积毛发与骨骼、2D 弹簧手绘动画、跨平台透明置顶与穿透、隐私密码防偷窥、MCP AI 捏猫、真猫实录呼噜与打字音效、OBS 透明源等）均源自极度优秀的开源项目：

- **原项目仓库**：[qianyiai/KuroCat](https://github.com/qianyiai/KuroCat)（原作者：Kevin Hao / 谦一 及全体 KuroCat Contributors）
- **原项目唯一官网**：[https://kurocat.org/](https://kurocat.org/)

衷心感谢原作者以 **MIT License** 慷慨开源如此精致、轻量且用心的作品！如果你喜欢 KuroCat Duo，请一定要先去原项目 [**qianyiai/KuroCat**](https://github.com/qianyiai/KuroCat) 点一颗 ⭐ Star 支持原作者持续维护！

### 开源协议合规（MIT License）
- 本项目严格遵守原项目的 [**MIT License**](./LICENSE)，完整保留原项目版权声明（`Copyright (c) 2026 KuroCat Contributors`）与许可条款；
- 「大肥鱼（BigFish）」相关运行时贴图素材严格保留原作者 MIT 版权声明，详见 [`src/assets/dafeiyu/LICENSE-MIT.txt`](./src/assets/dafeiyu/LICENSE-MIT.txt)（源自 `PC2005-cloud/dsh-pet`）。
- 本项目为独立社区分支，仅通过 GitHub 仓库 `sawyerfeng/KuroCat-Duo` 开源发布，不代表亦不冒充 KuroCat 官方渠道。
