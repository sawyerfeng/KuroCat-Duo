# KuroCat Co-Work 多人多房间零知识中继服务端

一套服务端可同时承载**数百个独立双人房间**（默认 `MAX_ROOMS=500`，可调），任意两人填入你的服务器地址 + 相同房间口令即可自动建房/加入；房间为空瞬间自动销毁。

---

## 隐私与加密保障

1. **端到端加密（AES-256-GCM E2EE）**：
   - 客户端在本地根据房间口令派生两把独立密钥：
     - 发送给服务器的只是**单向 SHA-256 哈希房间号**，服务器本身都不知道真实房间口令；
     - 所有昵称、皮肤/捏脸配置、键鼠手势、状态气泡、AI 气泡、番茄钟全部在客户端用 **AES-256-GCM（每条消息独立随机 96-bit IV）** 加密成密文后再发送，服务器只做盲转发。
   - **即使直接通过裸 IP（`ws://<IP>:27423`）连接，链路监听者和服务器运维也都无法解密内容。**
2. **传输层加密（`wss://` TLS）**：
   - 有域名时，启用内置的 Caddy Docker 配置可自动申请 Let's Encrypt 证书，实现 **TLS (`wss://`) + E2EE (`AES-256-GCM`) 双重加密**；
   - 或通过环境变量 `TLS_CERT` / `TLS_KEY` 在 Node 内原生开启 `wss://`。
3. **零用户数据收集**：
   - 无数据库、无磁盘写入、容器可 `read_only: true` 只读运行；
   - 不记录客户端 IP、不记录房间号、不记录昵称或消息日志；
   - 每次连接生成一次性随机临时 `peerId`，不持久化设备追踪 ID。

---

## 部署方式一：Docker 一键启动（裸 IP 直接可用）

```bash
cd cowork-relay
docker compose up -d
```

- 启动后即可把 `ws://<你的服务器IP>:27423` 分享给朋友；
- 任意两人在 KuroCat 菜单 → **联机 → 公网房间码** 填入该地址和相同的随机房间口令即可开房（支持多人同时开不同房间，彼此完全隔离）。
- 健康检查：`curl http://<IP>:27423/health`（仅返回匿名总数，不泄露任何房间或用户信息）。

---

## 部署方式二：Docker + Caddy 自动 HTTPS / `wss://`（推荐有域名时使用）

将域名（例如 `cat.example.com`）解析到服务器 IP，并放行 80 / 443 端口：

```bash
cd cowork-relay
RELAY_DOMAIN=cat.example.com docker compose --profile tls up -d
```

- Caddy 会自动签发免费 HTTPS 证书且禁用访问日志；
- 客户端直接填入：`wss://cat.example.com`（双重加密：`wss://` + 客户端 AES-256-GCM）。

---

## 部署方式三：原生 Node.js（零外部依赖，需 Node 18+）

```bash
PORT=27423 MAX_ROOMS=500 node cowork-relay/server.mjs
```

如需原生 TLS（`wss://`）：

```bash
PORT=27423 TLS_CERT=/path/to/fullchain.pem TLS_KEY=/path/to/privkey.pem node cowork-relay/server.mjs
```

---

## 部署方式四：Cloudflare Workers 免费公网 `wss://`

```bash
cd cowork-relay
npx wrangler login
npx wrangler deploy
```

部署完成后将获得的 `wss://kurocat-cowork-relay.<your-subdomain>.workers.dev` 填入客户端即可。
