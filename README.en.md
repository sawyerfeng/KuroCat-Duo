<div align="center">
  <img src="website/public/assets/kurocat-icon.png" alt="KuroCat Duo" width="84" height="84" />
  <h1>KuroCat Duo</h1>
  <p>
    <strong>Dual-Pet Online Co-Working Desktop Companion &amp; AI Coding Buddy</strong><br />
    <sub>Community multiplayer fork of <a href="https://github.com/qianyiai/KuroCat"><strong>qianyiai/KuroCat</strong></a> · Solo when alone, auto-expands when your partner joins · Shared single keyboard · E2EE AES-256-GCM · Windows / macOS / Linux</sub>
  </p>

  <p>
    <a href="./README.md">🇨🇳 简体中文</a> &nbsp;·&nbsp;
    <strong>🇺🇸 English</strong> &nbsp;·&nbsp;
    <a href="https://github.com/sawyerfeng/KuroCat-Duo/releases/latest">📦 Download Installers (Win / macOS / Linux)</a> &nbsp;·&nbsp;
    <a href="./cowork-relay/README.md">🐳 Self-Hosted Docker Relay</a> &nbsp;·&nbsp;
    <a href="https://github.com/qianyiai/KuroCat">⭐ Upstream KuroCat</a>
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
> **Community Fork Notice**: **KuroCat Duo** is an independent community fork built on top of [qianyiai/KuroCat](https://github.com/qianyiai/KuroCat) under the MIT License. It is not affiliated with official KuroCat distribution channels. For the original single-pet release and official installers, please visit [**qianyiai/KuroCat**](https://github.com/qianyiai/KuroCat) and [**kurocat.org**](https://kurocat.org/).

---

## 🎬 Live Demo (2D Classic · All 9 Co-Working Features in 24s)

<div align="center">
  <img src="docs/cowork-demo-2d.webp" alt="KuroCat Duo 2D Full-Feature Live Recording" width="564" />
  <br />
  <sub>
    Transparent click-through overlay over a code editor: pure solo 2D Black Cat (420×440) → random room-join greeting (💢 mutual hiss) → symmetric dual mice → 🔥 dual typing combo fire → ✋ two-way high-five → 🐟 toss fish &amp; ☕ coffee cheers → 🤖 AI coding watch + 🍅 Pomodoro headsets → 🎉 confetti celebration → 👀 stacked dual-cat edge-peek → auto-shrinks back to solo
  </sub>
</div>

<details>
  <summary>✨ Watch 3D Volumetric Mode Demo</summary>
  <br />
  <div align="center">
    <img src="docs/cowork-demo.webp" alt="KuroCat Duo 3D Live Co-Working Recording" width="564" />
  </div>
</details>

---

## ✨ What's New in KuroCat Duo

Built on top of KuroCat v5.1.3 (3D/2D transparent desktop pet, 6 cat breeds + BigFish, password privacy guard, MCP AI customizer, OBS source, purr & typing SFX), **KuroCat Duo** adds seamless two-person co-working:

- **Solo When Alone, Dual Automatically**: Keep Co-Work enabled in the background. When nobody else is in your room, the window stays in standard compact single-pet mode (`420 × 440`). The moment your partner opens KuroCat and joins, the window smoothly expands so both pets sit together — and shrinks right back when they leave.
- **Compact Shared Single Keyboard + Symmetric Dual Mice (Default, `564px`) & Dual-Keyboard Toggle**: Two pets sit shoulder-to-shoulder behind one centered keyboard (33% narrower than two keyboards) with **symmetric left & right mice** (your cat uses the left mouse with its left paw; your partner's cat uses a dedicated right-side mouse with its right paw — zero arm crossing when both move/click at once!). You can also switch to 2 separate keyboards in the Co-Work tab.
- **Full 3D / 2D / BigFish / Custom MCP Skin Sync**: Mix and match render modes freely; custom MCP-created skins sync automatically over the encrypted channel.
- **Rich Co-Working Interactions & Easter Eggs**:
  - **4 Synchronized Random Room-Join Greetings**: When your partner enters the room, both cats simultaneously perform one of 4 random greetings — **💢 Mutual Hiss & Puff-Up**, **💕 Cheek Cuddle**, **🐾 Mid-Air High-Five**, or **👃 Nose Sniff**.
  - **Two-Way High-Five, Toss Fish & Coffee Cheers**: Hold a paw up for 6 seconds waiting for your partner to clap back, toss flying dried fish or iced coffee across the screen, or trigger synchronized confetti celebrations (`🎉` on Pomodoro completion or celebration keywords).
  - **Dual Typing Combo Fire, Sleep Watch, Jealous Glances & AI Coding Watch**: Subtle rhythm notes when both type fast together; curious glances when one cat dozes off or runs an AI coding task; playful jealous side-eye when you only pet one cat.
  - **Stacked Dual-Cat Edge-Peek**: Drag the window to the left or right screen bezel and both cats stack vertically to peek out together with four paws gripping the screen edge.
  - **In-Memory Session Ledger**: Shows live `Together time · Total keys typed` in the Co-Work panel — strictly in RAM, never saved or uploaded.
- **Privacy-First & Zero-Knowledge E2EE**:
  - **Keystroke Masking (default ON)**: Real keystrokes are mapped locally to hand-zone-matched visual keys so typing rhythm looks natural without ever leaking typed text.
  - **AES-256-GCM End-to-End Encryption**: Room codes are hashed locally (`SHA-256`) before routing, and every payload (nickname, skin, gestures, bubbles, Pomodoro) is sealed with a locally derived 256-bit AES-GCM key (`PBKDF2-SHA256`) + random 96-bit IV per message.
  - **Zero Data Collection**: No database, no disk writes, no IP/room/message logging, read-only Docker container, and ephemeral per-session peer IDs.

---

## 🚀 Quick Start

### 1. Public Multi-Room Relay (Docker)

One relay server hosts hundreds of isolated 2-pet rooms simultaneously (`MAX_ROOMS=500`):

```bash
cd cowork-relay
# Bare IP (protected by client-side AES-256-GCM E2EE)
docker compose up -d

# Or with a domain + automatic Caddy HTTPS / wss:// (zero access logs)
RELAY_DOMAIN=cat.example.com docker compose --profile tls up -d
```

Then right-click your pet → **Co-Work** → enable **Dual-Pet Co-Work** → pick **Room Code** → enter your server URL (`wss://cat.example.com` or `ws://<IP>:27423`) and share the generated room code (`CAT-XXXX-XXXX`) with your partner.

### 2. Native Tailscale & LAN Direct Mode (No External Server)

Built-in **Tailscale** integration across Windows, macOS, and Linux (100% local detection, zero telemetry):
- **Auto-detects Tailscale IP (`100.64.0.0/10`) & MagicDNS (`*.ts.net`)** and displays a one-click **Copy TS** bar inside **LAN Host**.
- **One-Click Online Tailnet Peer Picker** inside **LAN Join** — click any online device in your Tailnet to fill & connect instantly.
- **Smart shorthand URLs**: enter a bare Tailscale IP (`100.x.x.x`) or MagicDNS hostname (`host.ts.net`) and KuroCat Duo automatically expands it to `ws://<host>:27422` (protected by both WireGuard + client AES-256-GCM E2EE).

- **Host**: Right-click → **Co-Work** → **LAN Host** (built-in zero-dependency Rust RFC 6455 WebSocket server on port `27422`) → click **Copy TS** (or **Copy URL**) and share with your partner.
- **Join**: Right-click → **Co-Work** → **LAN Join** → click your partner's device in the **Tailscale Online Devices** list (or paste the host URL / bare IP) and connect.

### 3. Build Desktop App (Windows / macOS / Linux)

```bash
git clone https://github.com/sawyerfeng/KuroCat-Duo.git
cd KuroCat-Duo
npm install
npm run tauri:build
```

---

## 🙏 Acknowledgments & Open-Source License

**KuroCat Duo** is proudly built upon [**qianyiai/KuroCat**](https://github.com/qianyiai/KuroCat) created by **Kevin Hao (谦一)** and all KuroCat Contributors. Huge thanks for open-sourcing such a lovingly crafted, ultra-lightweight desktop companion under the MIT License! Please star the upstream repository at [**github.com/qianyiai/KuroCat**](https://github.com/qianyiai/KuroCat) and visit [**kurocat.org**](https://kurocat.org/).

- Licensed under the [**MIT License**](./LICENSE), retaining all original copyright notices (`Copyright (c) 2026 KuroCat Contributors`).
- BigFish (`dafeiyu`) assets remain under their original MIT License in [`src/assets/dafeiyu/LICENSE-MIT.txt`](./src/assets/dafeiyu/LICENSE-MIT.txt) (`PC2005-cloud/dsh-pet`).
