//! Built-in zero-dependency RFC 6455 WebSocket Co-Work Room Host for LAN / Tailscale direct play.
//!
//! Disabled by default (`cowork_enabled: false` or `cowork_mode != "lan_host"`), opening zero ports
//! and spawning zero threads unless explicitly hosted. Speaks the exact same JSON room protocol as
//! `cowork-relay/server.mjs` and `cowork-relay/cloudflare-worker.js` so the frontend uses a single
//! unified `CoWorkClient` for both public relay rooms and LAN / Tailscale direct connections.

use serde::Serialize;
use serde_json::{json, Value};
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{IpAddr, Ipv4Addr, Shutdown, TcpListener, TcpStream, ToSocketAddrs, UdpSocket};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_FRAME_BYTES: usize = 256 * 1024;
const PEER_QUEUE_CAP: usize = 128;
const MAX_PEERS_PER_ROOM: usize = 2;

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TailscalePeerInfo {
    pub name: String,
    pub dns_name: String,
    pub ip: String,
    pub online: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CoworkHostInfo {
    pub running: bool,
    pub port: u16,
    pub lan_ip: String,
    pub ws_url: String,
    pub local_url: String,
    pub room_pin: String,
    pub peer_count: usize,
    pub tailscale_ip: Option<String>,
    pub tailscale_dns: Option<String>,
    pub tailscale_ws_url: Option<String>,
    pub tailscale_dns_ws_url: Option<String>,
    pub tailscale_peers: Vec<TailscalePeerInfo>,
}

struct PeerEntry {
    conn_id: u64,
    peer_id: String,
    nickname: String,
    profile: Value,
    tx: mpsc::SyncSender<String>,
}

struct RoomState {
    peers: Vec<PeerEntry>,
}

struct HostControl {
    port: u16,
    room_pin: String,
    running: Arc<AtomicBool>,
    room: Arc<Mutex<RoomState>>,
}

static HOST_CONTROL: OnceLock<Mutex<Option<HostControl>>> = OnceLock::new();
static NEXT_CONN_ID: AtomicU64 = AtomicU64::new(1);

fn control_slot() -> &'static Mutex<Option<HostControl>> {
    HOST_CONTROL.get_or_init(|| Mutex::new(None))
}

/// Best-effort cross-platform primary LAN / Tailscale IPv4 detection without external crates.
/// A UDP `connect()` never sends packets on the wire; the OS routing table simply picks the
/// preferred outbound interface address.
pub fn detect_lan_ipv4() -> String {
    for probe in ["8.8.8.8:80", "1.1.1.1:80", "10.255.255.255:1"] {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect(probe).is_ok() {
                if let Ok(addr) = sock.local_addr() {
                    let ip = addr.ip();
                    if ip.is_ipv4() && !ip.is_loopback() && !ip.is_unspecified() {
                        return ip.to_string();
                    }
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

pub fn normalize_port(port: u16) -> u16 {
    if port < 1024 {
        27422
    } else {
        port
    }
}

pub fn normalize_room_code(raw: &str) -> String {
    raw.trim()
        .to_ascii_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .take(64)
        .collect()
}

/// Returns true if an IPv4 address falls in Tailscale's CGNAT range (`100.64.0.0/10`).
pub fn is_tailscale_cgnat_ipv4(ip: Ipv4Addr) -> bool {
    let oct = ip.octets();
    oct[0] == 100 && (oct[1] & 0xC0) == 64
}

/// Fast zero-packet route probe to Tailscale's universal MagicDNS resolver (`100.100.100.100:53`)
/// to detect the local Tailscale `100.x.y.z` IPv4 across Windows, macOS, and Linux.
pub fn detect_tailscale_ipv4_route() -> Option<String> {
    let sock = UdpSocket::bind("0.0.0.0:0").ok()?;
    sock.connect("100.100.100.100:53").ok()?;
    let addr = sock.local_addr().ok()?;
    match addr.ip() {
        IpAddr::V4(v4) if is_tailscale_cgnat_ipv4(v4) => Some(v4.to_string()),
        _ => None,
    }
}

/// Parses `tailscale status --json` locally (never leaves the device) to extract self Tailscale
/// IPv4, MagicDNS name, and online Tailnet peers for one-click LAN/Tailscale pairing.
pub(crate) fn parse_tailscale_status_json(
    raw: &str,
) -> (Option<String>, Option<String>, Vec<TailscalePeerInfo>) {
    let Ok(val) = serde_json::from_str::<Value>(raw) else {
        return (None, None, Vec::new());
    };

    let pick_ts_ipv4 = |ips_val: Option<&Value>| -> Option<String> {
        ips_val?.as_array()?.iter().find_map(|item| {
            let s = item.as_str()?.trim();
            let v4: Ipv4Addr = s.parse().ok()?;
            if is_tailscale_cgnat_ipv4(v4) {
                Some(v4.to_string())
            } else {
                None
            }
        })
    };

    let clean_dns = |raw_dns: Option<&str>| -> Option<String> {
        let trimmed = raw_dns?.trim().trim_end_matches('.');
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    };

    let self_node = val.get("Self");
    let self_ip = pick_ts_ipv4(self_node.and_then(|n| n.get("TailscaleIPs")));
    let self_dns = clean_dns(
        self_node
            .and_then(|n| n.get("DNSName"))
            .and_then(|v| v.as_str()),
    );

    let mut peers = Vec::new();
    if let Some(peer_map) = val.get("Peer").and_then(|v| v.as_object()) {
        for peer in peer_map.values() {
            let Some(ip) = pick_ts_ipv4(peer.get("TailscaleIPs")) else {
                continue;
            };
            let online = peer
                .get("Online")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let dns_name = clean_dns(peer.get("DNSName").and_then(|v| v.as_str()))
                .unwrap_or_default();
            let host_name = peer
                .get("HostName")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    dns_name
                        .split('.')
                        .next()
                        .unwrap_or(&ip)
                        .to_string()
                });
            peers.push(TailscalePeerInfo {
                name: host_name,
                dns_name,
                ip,
                online,
            });
        }
    }

    // Online peers first, then alphabetical by display name (cap at 12 for compact UI)
    peers.sort_by(|a, b| (!a.online).cmp(&(!b.online)).then_with(|| a.name.cmp(&b.name)));
    peers.truncate(12);
    (self_ip, self_dns, peers)
}

#[derive(Clone)]
struct TailscaleSnapshot {
    fetched_at: Instant,
    ip: Option<String>,
    dns: Option<String>,
    peers: Vec<TailscalePeerInfo>,
}

fn tailscale_cache() -> &'static Mutex<Option<TailscaleSnapshot>> {
    static CACHE: OnceLock<Mutex<Option<TailscaleSnapshot>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn query_tailscale_cli_json() -> Option<String> {
    #[allow(unused_mut)]
    let mut candidates: Vec<&str> = vec!["tailscale"];
    #[cfg(target_os = "macos")]
    {
        candidates.push("/Applications/Tailscale.app/Contents/MacOS/Tailscale");
        candidates.push("/usr/local/bin/tailscale");
        candidates.push("/opt/homebrew/bin/tailscale");
    }
    #[cfg(windows)]
    {
        candidates.push(r"C:\Program Files\Tailscale\tailscale.exe");
    }

    for bin in candidates {
        let mut cmd = Command::new(bin);
        cmd.args(["status", "--json"]);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        if let Ok(output) = cmd.output() {
            if output.status.success() && !output.stdout.is_empty() {
                if let Ok(text) = String::from_utf8(output.stdout) {
                    return Some(text);
                }
            }
        }
    }
    None
}

fn detect_tailscale_details() -> (Option<String>, Option<String>, Vec<TailscalePeerInfo>) {
    if let Ok(guard) = tailscale_cache().lock() {
        if let Some(snap) = guard.as_ref() {
            if snap.fetched_at.elapsed() < Duration::from_secs(8) {
                return (snap.ip.clone(), snap.dns.clone(), snap.peers.clone());
            }
        }
    }

    let route_ip = detect_tailscale_ipv4_route();
    let (cli_ip, cli_dns, cli_peers) = query_tailscale_cli_json()
        .map(|raw| parse_tailscale_status_json(&raw))
        .unwrap_or((None, None, Vec::new()));
    let final_ip = cli_ip.or(route_ip);

    if let Ok(mut guard) = tailscale_cache().lock() {
        *guard = Some(TailscaleSnapshot {
            fetched_at: Instant::now(),
            ip: final_ip.clone(),
            dns: cli_dns.clone(),
            peers: cli_peers.clone(),
        });
    }
    (final_ip, cli_dns, cli_peers)
}

pub fn get_host_info(port: u16, room_pin: &str) -> CoworkHostInfo {
    let eff_port = normalize_port(port);
    let eff_pin = normalize_room_code(room_pin);
    let lan_ip = detect_lan_ipv4();
    let (tailscale_ip, tailscale_dns, tailscale_peers) = detect_tailscale_details();
    let (running, active_port, active_pin, peer_count) = {
        let guard = control_slot().lock().unwrap();
        if let Some(ctrl) = guard.as_ref() {
            let count = ctrl.room.lock().map(|r| r.peers.len()).unwrap_or(0);
            (
                ctrl.running.load(Ordering::Acquire),
                ctrl.port,
                ctrl.room_pin.clone(),
                count,
            )
        } else {
            (false, eff_port, eff_pin.clone(), 0)
        }
    };

    let ws_url = format!("ws://{}:{}", lan_ip, active_port);
    let local_url = format!("ws://127.0.0.1:{}", active_port);
    let tailscale_ws_url = tailscale_ip
        .as_ref()
        .map(|ip| format!("ws://{}:{}", ip, active_port));
    let tailscale_dns_ws_url = tailscale_dns
        .as_ref()
        .map(|dns| format!("ws://{}:{}", dns, active_port));

    CoworkHostInfo {
        running,
        port: active_port,
        lan_ip,
        ws_url,
        local_url,
        room_pin: active_pin,
        peer_count,
        tailscale_ip,
        tailscale_dns,
        tailscale_ws_url,
        tailscale_dns_ws_url,
        tailscale_peers,
    }
}

fn stop_locked(slot: &mut Option<HostControl>) {
    if let Some(ctrl) = slot.take() {
        ctrl.running.store(false, Ordering::SeqCst);
        if let Ok(mut room) = ctrl.room.lock() {
            room.peers.clear();
        }
        // Wake blocking TcpListener::accept() immediately so the port releases cleanly.
        if let Ok(addr) = format!("127.0.0.1:{}", ctrl.port).parse() {
            let _ = TcpStream::connect_timeout(&addr, Duration::from_millis(150));
        }
    }
}

pub fn shutdown_cowork_host() {
    close_ws_client(None);
    if let Ok(mut guard) = control_slot().lock() {
        stop_locked(&mut guard);
    }
}

pub fn sync_cowork_host(enabled: bool, port: u16, room_pin: &str) {
    let eff_port = normalize_port(port);
    let eff_pin = normalize_room_code(room_pin);

    let mut guard = control_slot().lock().unwrap();
    if !enabled {
        stop_locked(&mut guard);
        return;
    }

    if let Some(ctrl) = guard.as_ref() {
        if ctrl.running.load(Ordering::Acquire)
            && ctrl.port == eff_port
            && ctrl.room_pin == eff_pin
        {
            return;
        }
    }

    stop_locked(&mut guard);

    let listener = match TcpListener::bind(("0.0.0.0", eff_port)) {
        Ok(l) => l,
        Err(err) => {
            eprintln!(
                "[kurocat] cowork_host: failed to bind 0.0.0.0:{}: {}",
                eff_port, err
            );
            return;
        }
    };

    let running = Arc::new(AtomicBool::new(true));
    let room = Arc::new(Mutex::new(RoomState { peers: Vec::new() }));

    *guard = Some(HostControl {
        port: eff_port,
        room_pin: eff_pin.clone(),
        running: running.clone(),
        room: room.clone(),
    });
    drop(guard);

    std::thread::spawn(move || {
        for incoming in listener.incoming() {
            if !running.load(Ordering::Acquire) {
                break;
            }
            let Ok(stream) = incoming else {
                if !running.load(Ordering::Acquire) {
                    break;
                }
                continue;
            };
            if !running.load(Ordering::Acquire) {
                break;
            }
            let running_c = running.clone();
            let room_c = room.clone();
            let pin_c = eff_pin.clone();
            std::thread::spawn(move || {
                handle_client(stream, running_c, room_c, pin_c);
            });
        }
    });
}

fn handle_client(
    stream: TcpStream,
    running: Arc<AtomicBool>,
    room: Arc<Mutex<RoomState>>,
    required_pin: String,
) {
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));

    let Ok(handshake) = perform_ws_handshake(&stream) else {
        return;
    };
    if !handshake {
        return;
    }

    // Long read timeout for active WebSocket sessions so idle connections still wake periodically
    // to check `running`.
    let _ = stream.set_read_timeout(Some(Duration::from_secs(20)));
    let Ok(mut writer_stream) = stream.try_clone() else {
        return;
    };
    let mut reader_stream = stream;

    let (tx, rx) = mpsc::sync_channel::<String>(PEER_QUEUE_CAP);
    let writer_running = running.clone();
    std::thread::spawn(move || {
        while writer_running.load(Ordering::Acquire) {
            match rx.recv_timeout(Duration::from_secs(15)) {
                Ok(text) => {
                    if write_ws_frame(&mut writer_stream, 0x1, text.as_bytes()).is_err() {
                        break;
                    }
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {
                    if write_ws_frame(&mut writer_stream, 0x9, b"hb").is_err() {
                        break;
                    }
                }
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        let _ = write_ws_frame(&mut writer_stream, 0x8, &[]);
    });

    let conn_id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
    let mut joined_peer_id: Option<String> = None;

    while running.load(Ordering::Acquire) {
        match read_ws_frame(&mut reader_stream) {
            Ok(Some((0x1, payload))) => {
                if let Ok(text) = String::from_utf8(payload) {
                    if let Ok(msg) = serde_json::from_str::<Value>(&text) {
                        handle_json_message(
                            &msg,
                            conn_id,
                            &tx,
                            &room,
                            &required_pin,
                            &mut joined_peer_id,
                        );
                    }
                }
            }
            Ok(Some((0x8, _))) => break,
            Ok(Some((0x9, payload))) => {
                // Reply Pong immediately on reader stream or ignore if busy
                let _ = write_ws_frame(&mut reader_stream, 0xA, &payload);
            }
            Ok(Some((0xA, _))) => {}
            Ok(Some(_)) => {}
            Ok(None) => break,
            Err(err)
                if err.kind() == io::ErrorKind::WouldBlock
                    || err.kind() == io::ErrorKind::TimedOut =>
            {
                continue;
            }
            Err(_) => break,
        }
    }

    if let Some(peer_id) = joined_peer_id {
        let mut notify: Vec<mpsc::SyncSender<String>> = Vec::new();
        if let Ok(mut guard) = room.lock() {
            let before = guard.peers.len();
            guard.peers.retain(|p| p.conn_id != conn_id);
            if guard.peers.len() != before {
                for p in &guard.peers {
                    notify.push(p.tx.clone());
                }
            }
        }
        if !notify.is_empty() {
            let left_msg = json!({
                "type": "peer_left",
                "peerId": peer_id,
            })
            .to_string();
            for other in notify {
                let _ = other.try_send(left_msg.clone());
            }
        }
    }
}

fn handle_json_message(
    msg: &Value,
    conn_id: u64,
    tx: &mpsc::SyncSender<String>,
    room: &Arc<Mutex<RoomState>>,
    required_pin: &str,
    joined_peer_id: &mut Option<String>,
) {
    let kind = msg.get("type").and_then(|v| v.as_str()).unwrap_or("");
    match kind {
        "ping" => {
            let ts = msg.get("ts").cloned().unwrap_or(Value::Null);
            let _ = tx.try_send(json!({ "type": "pong", "ts": ts }).to_string());
        }
        "join" => {
            let req_room = normalize_room_code(
                msg.get("room").and_then(|v| v.as_str()).unwrap_or(""),
            );
            if !required_pin.is_empty() && req_room != required_pin {
                let _ = tx.try_send(
                    json!({
                        "type": "error",
                        "code": "invalid_pin",
                        "message": "Room PIN mismatch"
                    })
                    .to_string(),
                );
                return;
            }

            let peer_id = msg
                .get("peerId")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().chars().take(48).collect::<String>())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("peer-{}", conn_id));
            let nickname = msg
                .get("nickname")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().chars().take(24).collect::<String>())
                .unwrap_or_default();
            let profile = msg.get("profile").cloned().unwrap_or_else(|| json!({}));

            let mut guard = room.lock().unwrap();
            // Replace stale connection with the same peerId if reconnecting
            guard.peers.retain(|p| p.peer_id != peer_id && p.conn_id != conn_id);
            if guard.peers.len() >= MAX_PEERS_PER_ROOM {
                let _ = tx.try_send(
                    json!({
                        "type": "room_full",
                        "message": "Room already has 2 cats"
                    })
                    .to_string(),
                );
                return;
            }

            let existing_peers: Vec<Value> = guard
                .peers
                .iter()
                .map(|p| {
                    json!({
                        "peerId": p.peer_id,
                        "nickname": p.nickname,
                        "profile": p.profile,
                    })
                })
                .collect();

            let joined_payload = json!({
                "type": "peer_joined",
                "peer": {
                    "peerId": peer_id,
                    "nickname": nickname,
                    "profile": profile,
                }
            })
            .to_string();

            for other in &guard.peers {
                let _ = other.tx.try_send(joined_payload.clone());
            }

            guard.peers.push(PeerEntry {
                conn_id,
                peer_id: peer_id.clone(),
                nickname,
                profile,
                tx: tx.clone(),
            });

            let peer_count = guard.peers.len();
            drop(guard);

            *joined_peer_id = Some(peer_id);
            let effective_room = if !required_pin.is_empty() {
                required_pin.to_string()
            } else if !req_room.is_empty() {
                req_room
            } else {
                "LAN".to_string()
            };
            let _ = tx.try_send(
                json!({
                    "type": "welcome",
                    "room": effective_room,
                    "peerCount": peer_count,
                    "peers": existing_peers,
                })
                .to_string(),
            );
        }
        "sealed" | "profile" | "input" | "privacy" | "interact" | "bubble" | "pomo" => {
            let Some(from_id) = joined_peer_id.as_deref() else {
                return;
            };
            let relay = json!({
                "type": "relay",
                "from": from_id,
                "payload": msg,
            })
            .to_string();

            if let Ok(mut guard) = room.lock() {
                if kind == "profile" {
                    if let Some(me) = guard.peers.iter_mut().find(|p| p.conn_id == conn_id) {
                        if let Some(prof) = msg.get("profile") {
                            me.profile = prof.clone();
                        }
                        if let Some(nick) = msg.get("nickname").and_then(|v| v.as_str()) {
                            me.nickname = nick.trim().chars().take(24).collect();
                        }
                    }
                }
                for other in &guard.peers {
                    if other.conn_id != conn_id {
                        let _ = other.tx.try_send(relay.clone());
                    }
                }
            }
        }
        _ => {}
    }
}

fn perform_ws_handshake(stream: &TcpStream) -> io::Result<bool> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    if reader.read_line(&mut request_line)? == 0 {
        return Ok(false);
    }

    let mut ws_key: Option<String> = None;
    let mut line = String::new();
    for _ in 0..64 {
        line.clear();
        let n = reader.read_line(&mut line)?;
        if n == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("sec-websocket-key") {
                ws_key = Some(v.trim().to_string());
            }
        }
    }

    let mut writer = stream.try_clone()?;
    if request_line.starts_with("GET /health") {
        let body = r#"{"ok":true,"service":"kurocat-cowork-host"}"#;
        let resp = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        let _ = writer.write_all(resp.as_bytes());
        return Ok(false);
    }

    let Some(key) = ws_key else {
        let resp = "HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
        let _ = writer.write_all(resp.as_bytes());
        return Ok(false);
    };

    let accept = ws_accept_key(&key);
    let resp = format!(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {}\r\n\r\n",
        accept
    );
    writer.write_all(resp.as_bytes())?;
    writer.flush()?;
    Ok(true)
}

fn read_ws_frame<R: Read>(stream: &mut R) -> io::Result<Option<(u8, Vec<u8>)>> {
    let mut assembled = Vec::new();
    let mut first_opcode: Option<u8> = None;

    loop {
        let mut head = [0u8; 2];
        match stream.read_exact(&mut head) {
            Ok(()) => {}
            Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
            Err(e) => return Err(e),
        }

        let fin = (head[0] & 0x80) != 0;
        let opcode = head[0] & 0x0F;
        let masked = (head[1] & 0x80) != 0;
        let len7 = (head[1] & 0x7F) as usize;

        let payload_len: usize = match len7 {
            0..=125 => len7,
            126 => {
                let mut ext = [0u8; 2];
                stream.read_exact(&mut ext)?;
                u16::from_be_bytes(ext) as usize
            }
            _ => {
                let mut ext = [0u8; 8];
                stream.read_exact(&mut ext)?;
                let len64 = u64::from_be_bytes(ext);
                if len64 > MAX_FRAME_BYTES as u64 {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "WebSocket frame too large",
                    ));
                }
                len64 as usize
            }
        };

        if assembled.len().saturating_add(payload_len) > MAX_FRAME_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "WebSocket message exceeds cap",
            ));
        }

        let mask = if masked {
            let mut m = [0u8; 4];
            stream.read_exact(&mut m)?;
            Some(m)
        } else {
            None
        };

        let mut chunk = vec![0u8; payload_len];
        if payload_len > 0 {
            stream.read_exact(&mut chunk)?;
            if let Some(m) = mask {
                for (i, b) in chunk.iter_mut().enumerate() {
                    *b ^= m[i & 3];
                }
            }
        }

        // Control frames (Close/Ping/Pong) are never fragmented and may appear mid-stream.
        if opcode >= 0x8 {
            return Ok(Some((opcode, chunk)));
        }

        if first_opcode.is_none() {
            first_opcode = Some(opcode);
        }
        assembled.extend_from_slice(&chunk);
        if fin {
            return Ok(Some((first_opcode.unwrap_or(0x1), assembled)));
        }
    }
}

fn write_ws_frame(stream: &mut TcpStream, opcode: u8, payload: &[u8]) -> io::Result<()> {
    let mut header = Vec::with_capacity(10);
    header.push(0x80 | (opcode & 0x0F));
    let len = payload.len();
    if len <= 125 {
        header.push(len as u8);
    } else if len <= 65535 {
        header.push(126);
        header.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        header.push(127);
        header.extend_from_slice(&(len as u64).to_be_bytes());
    }
    stream.write_all(&header)?;
    if !payload.is_empty() {
        stream.write_all(payload)?;
    }
    stream.flush()
}

pub(crate) fn ws_accept_key(client_key: &str) -> String {
    let mut input = String::with_capacity(client_key.len() + WS_GUID.len());
    input.push_str(client_key.trim());
    input.push_str(WS_GUID);
    let digest = sha1(input.as_bytes());
    base64_encode(&digest)
}

fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x67452301;
    let mut h1: u32 = 0xEFCDAB89;
    let mut h2: u32 = 0x98BADCFE;
    let mut h3: u32 = 0x10325476;
    let mut h4: u32 = 0xC3D2E1F0;

    let bit_len = (data.len() as u64).wrapping_mul(8);
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }

        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999u32),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1u32),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDCu32),
                _ => (b ^ c ^ d, 0xCA62C1D6u32),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }

        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 0x3F) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

// ---- Native zero-dependency RFC 6455 ws:// Client Bridge ----
// Bypasses macOS WKWebView ATS / WebKitGTK Mixed Content restrictions for plain `ws://`
// relays (DDNS / LAN / Tailscale) while preserving client-side AES-256-GCM E2EE.

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WsClientEvent {
    pub id: u64,
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

enum ClientOutbound {
    Text(String),
    Pong(Vec<u8>),
    Close,
}

struct ActiveWsClient {
    id: u64,
    running: Arc<AtomicBool>,
    tx: mpsc::SyncSender<ClientOutbound>,
    stream: Arc<Mutex<Option<TcpStream>>>,
}

static WS_CLIENT_SLOT: OnceLock<Mutex<Option<ActiveWsClient>>> = OnceLock::new();
static NEXT_WS_CLIENT_ID: AtomicU64 = AtomicU64::new(1);
static WS_MASK_NONCE: AtomicU64 = AtomicU64::new(0x9E37_79B9_7F4A_7C15);

fn ws_client_slot() -> &'static Mutex<Option<ActiveWsClient>> {
    WS_CLIENT_SLOT.get_or_init(|| Mutex::new(None))
}

fn next_mask_bytes() -> [u8; 4] {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let seq = WS_MASK_NONCE.fetch_add(0x9E37_79B9_7F4A_7C15, Ordering::Relaxed);
    let mut x = nanos ^ seq.rotate_left(17);
    x ^= x >> 30;
    x = x.wrapping_mul(0xBF58_476D_1CE4_E5B9);
    x ^= x >> 27;
    ((x ^ (x >> 31)) as u32).to_be_bytes()
}

fn next_ws_key_b64() -> String {
    let mut raw = [0u8; 16];
    for chunk in raw.chunks_exact_mut(4) {
        chunk.copy_from_slice(&next_mask_bytes());
    }
    base64_encode(&raw)
}

pub(crate) fn parse_ws_url(raw: &str) -> Result<(String, u16, String, String), String> {
    let trimmed = raw.trim();
    let rest = trimmed
        .strip_prefix("ws://")
        .or_else(|| trimmed.strip_prefix("WS://"))
        .ok_or_else(|| "Native bridge only handles ws:// URLs".to_string())?;

    let (authority, path_and_query) = match rest.find(['/', '?']) {
        Some(idx) => {
            let tail = &rest[idx..];
            let pq = if tail.starts_with('?') {
                format!("/{}", tail)
            } else {
                tail.to_string()
            };
            (&rest[..idx], pq)
        }
        None => (rest, "/".to_string()),
    };

    if authority.is_empty() {
        return Err("Missing host in WebSocket URL".to_string());
    }

    let (host, port, host_header) = if let Some(bracketed) = authority.strip_prefix('[') {
        let end = bracketed
            .find(']')
            .ok_or_else(|| "Invalid IPv6 host in WebSocket URL".to_string())?;
        let ipv6 = &bracketed[..end];
        let after = &bracketed[end + 1..];
        let port = if let Some(p_str) = after.strip_prefix(':') {
            p_str
                .parse::<u16>()
                .map_err(|_| "Invalid port in WebSocket URL".to_string())?
        } else if after.is_empty() {
            80
        } else {
            return Err("Invalid IPv6 authority in WebSocket URL".to_string());
        };
        let hdr = if port == 80 {
            format!("[{}]", ipv6)
        } else {
            format!("[{}]:{}", ipv6, port)
        };
        (ipv6.to_string(), port, hdr)
    } else if let Some(colon) = authority.rfind(':') {
        let host_part = &authority[..colon];
        let port_part = &authority[colon + 1..];
        let port = port_part
            .parse::<u16>()
            .map_err(|_| "Invalid port in WebSocket URL".to_string())?;
        if host_part.is_empty() {
            return Err("Missing host in WebSocket URL".to_string());
        }
        let hdr = if port == 80 {
            host_part.to_string()
        } else {
            format!("{}:{}", host_part, port)
        };
        (host_part.to_string(), port, hdr)
    } else {
        (authority.to_string(), 80, authority.to_string())
    };

    Ok((host, port, host_header, path_and_query))
}

fn write_ws_client_frame(stream: &mut TcpStream, opcode: u8, payload: &[u8]) -> io::Result<()> {
    let mask = next_mask_bytes();
    let len = payload.len();
    let mut frame = Vec::with_capacity(14 + len);
    frame.push(0x80 | (opcode & 0x0F));
    if len <= 125 {
        frame.push(0x80 | (len as u8));
    } else if len <= 65535 {
        frame.push(0x80 | 126);
        frame.extend_from_slice(&(len as u16).to_be_bytes());
    } else {
        frame.push(0x80 | 127);
        frame.extend_from_slice(&(len as u64).to_be_bytes());
    }
    frame.extend_from_slice(&mask);
    for (i, b) in payload.iter().enumerate() {
        frame.push(*b ^ mask[i & 3]);
    }
    stream.write_all(&frame)?;
    stream.flush()
}

fn stop_ws_client_locked(slot: &mut Option<ActiveWsClient>) {
    if let Some(active) = slot.take() {
        active.running.store(false, Ordering::SeqCst);
        let _ = active.tx.try_send(ClientOutbound::Close);
        if let Ok(guard) = active.stream.lock() {
            if let Some(s) = guard.as_ref() {
                let _ = s.shutdown(Shutdown::Both);
            }
        }
    }
}

pub fn close_ws_client(target_id: Option<u64>) {
    if let Ok(mut guard) = ws_client_slot().lock() {
        let should_close = match (target_id, guard.as_ref()) {
            (None, Some(_)) => true,
            (Some(id), Some(active)) => active.id == id,
            _ => false,
        };
        if should_close {
            stop_ws_client_locked(&mut guard);
        }
    }
}

pub fn send_ws_client(id: u64, data: String) -> Result<(), String> {
    let tx = {
        let guard = ws_client_slot()
            .lock()
            .map_err(|_| "ws client lock poisoned".to_string())?;
        match guard.as_ref() {
            Some(active) if active.id == id && active.running.load(Ordering::Acquire) => {
                active.tx.clone()
            }
            _ => return Err("WebSocket is not open".to_string()),
        }
    };
    tx.try_send(ClientOutbound::Text(data))
        .map_err(|_| "WebSocket send queue full or closed".to_string())
}

pub fn start_ws_client(
    url: String,
    emit: impl Fn(WsClientEvent) + Send + Sync + 'static,
) -> Result<u64, String> {
    let (host, port, host_header, path_and_query) = parse_ws_url(&url)?;
    let id = NEXT_WS_CLIENT_ID.fetch_add(1, Ordering::Relaxed);
    let running = Arc::new(AtomicBool::new(true));
    let (tx, rx) = mpsc::sync_channel::<ClientOutbound>(PEER_QUEUE_CAP);
    let stream_slot: Arc<Mutex<Option<TcpStream>>> = Arc::new(Mutex::new(None));

    {
        let mut guard = ws_client_slot()
            .lock()
            .map_err(|_| "ws client lock poisoned".to_string())?;
        stop_ws_client_locked(&mut guard);
        *guard = Some(ActiveWsClient {
            id,
            running: running.clone(),
            tx: tx.clone(),
            stream: stream_slot.clone(),
        });
    }

    let emit = Arc::new(emit);
    std::thread::spawn(move || {
        let close_reason = run_ws_client_loop(
            id,
            &host,
            port,
            &host_header,
            &path_and_query,
            running.clone(),
            tx,
            rx,
            stream_slot.clone(),
            emit.clone(),
        );
        running.store(false, Ordering::SeqCst);
        if let Ok(mut guard) = stream_slot.lock() {
            if let Some(s) = guard.take() {
                let _ = s.shutdown(Shutdown::Both);
            }
        }
        if let Ok(mut guard) = ws_client_slot().lock() {
            if guard.as_ref().map(|a| a.id) == Some(id) {
                *guard = None;
            }
        }
        emit(WsClientEvent {
            id,
            kind: "close".to_string(),
            data: None,
            reason: close_reason,
        });
    });

    Ok(id)
}

#[allow(clippy::too_many_arguments)]
fn run_ws_client_loop(
    id: u64,
    host: &str,
    port: u16,
    host_header: &str,
    path_and_query: &str,
    running: Arc<AtomicBool>,
    tx: mpsc::SyncSender<ClientOutbound>,
    rx: mpsc::Receiver<ClientOutbound>,
    stream_slot: Arc<Mutex<Option<TcpStream>>>,
    emit: Arc<dyn Fn(WsClientEvent) + Send + Sync>,
) -> Option<String> {
    let addrs: Vec<_> = match (host, port).to_socket_addrs() {
        Ok(it) => it.collect(),
        Err(e) => return Some(format!("DNS resolve failed: {}", e)),
    };
    if addrs.is_empty() {
        return Some("DNS resolved no addresses".to_string());
    }

    let mut connected: Option<TcpStream> = None;
    let mut last_err: Option<String> = None;
    for addr in addrs {
        if !running.load(Ordering::Acquire) {
            return None;
        }
        match TcpStream::connect_timeout(&addr, Duration::from_secs(6)) {
            Ok(s) => {
                connected = Some(s);
                break;
            }
            Err(e) => {
                last_err = Some(e.to_string());
            }
        }
    }

    let mut stream = match connected {
        Some(s) => s,
        None => {
            return Some(format!(
                "TCP connect failed: {}",
                last_err.unwrap_or_else(|| "unreachable".to_string())
            ));
        }
    };

    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(Duration::from_secs(6)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(6)));

    if let Ok(cloned) = stream.try_clone() {
        if let Ok(mut guard) = stream_slot.lock() {
            *guard = Some(cloned);
        }
    }

    let ws_key = next_ws_key_b64();
    let req = format!(
        "GET {path} HTTP/1.1\r\n\
         Host: {host}\r\n\
         Upgrade: websocket\r\n\
         Connection: Upgrade\r\n\
         Sec-WebSocket-Key: {key}\r\n\
         Sec-WebSocket-Version: 13\r\n\
         User-Agent: KuroCatDuo\r\n\r\n",
        path = path_and_query,
        host = host_header,
        key = ws_key,
    );
    if let Err(e) = stream.write_all(req.as_bytes()).and_then(|_| stream.flush()) {
        return Some(format!("Handshake write failed: {}", e));
    }

    let mut reader = BufReader::new(match stream.try_clone() {
        Ok(s) => s,
        Err(e) => return Some(format!("Socket clone failed: {}", e)),
    });
    let mut status_line = String::new();
    if let Err(e) = reader.read_line(&mut status_line) {
        return Some(format!("Handshake read failed: {}", e));
    }
    if !status_line.contains(" 101") {
        return Some(format!("Unexpected HTTP status: {}", status_line.trim()));
    }

    let expected_accept = ws_accept_key(&ws_key);
    let mut got_accept = false;
    for _ in 0..64 {
        let mut line = String::new();
        match reader.read_line(&mut line) {
            Ok(0) => return Some("Connection closed during handshake".to_string()),
            Ok(_) => {}
            Err(e) => return Some(format!("Handshake header error: {}", e)),
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.trim().eq_ignore_ascii_case("sec-websocket-accept")
                && v.trim() == expected_accept
            {
                got_accept = true;
            }
        }
    }
    if !got_accept {
        return Some("Invalid Sec-WebSocket-Accept header".to_string());
    }

    if !running.load(Ordering::Acquire) {
        return None;
    }

    let _ = reader
        .get_ref()
        .set_read_timeout(Some(Duration::from_secs(20)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let writer_running = running.clone();
    std::thread::spawn(move || {
        while writer_running.load(Ordering::Acquire) {
            match rx.recv_timeout(Duration::from_secs(15)) {
                Ok(ClientOutbound::Text(text)) => {
                    if write_ws_client_frame(&mut stream, 0x1, text.as_bytes()).is_err() {
                        break;
                    }
                }
                Ok(ClientOutbound::Pong(payload)) => {
                    if write_ws_client_frame(&mut stream, 0xA, &payload).is_err() {
                        break;
                    }
                }
                Ok(ClientOutbound::Close) => {
                    let _ = write_ws_client_frame(&mut stream, 0x8, &[]);
                    break;
                }
                Err(mpsc::RecvTimeoutError::Timeout) => {}
                Err(mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        let _ = stream.shutdown(Shutdown::Both);
    });

    emit(WsClientEvent {
        id,
        kind: "open".to_string(),
        data: None,
        reason: None,
    });

    let mut reason: Option<String> = None;
    while running.load(Ordering::Acquire) {
        match read_ws_frame(&mut reader) {
            Ok(Some((0x1, payload))) => {
                if let Ok(text) = String::from_utf8(payload) {
                    emit(WsClientEvent {
                        id,
                        kind: "message".to_string(),
                        data: Some(text),
                        reason: None,
                    });
                }
            }
            Ok(Some((0x9, payload))) => {
                let _ = tx.try_send(ClientOutbound::Pong(payload));
            }
            Ok(Some((0x8, _))) => break,
            Ok(Some(_)) => {}
            Ok(None) => break,
            Err(err)
                if err.kind() == io::ErrorKind::WouldBlock
                    || err.kind() == io::ErrorKind::TimedOut =>
            {
                continue;
            }
            Err(err) => {
                reason = Some(err.to_string());
                break;
            }
        }
    }

    let _ = tx.try_send(ClientOutbound::Close);
    reason
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tailscale_status_json_and_sorts_online_peers() {
        let sample = r#"{
            "Self": {
                "HostName": "my-macbook",
                "DNSName": "my-macbook.tail1234.ts.net.",
                "TailscaleIPs": ["100.88.10.2", "fd7a:115c:a1e0::1"]
            },
            "Peer": {
                "k1": {
                    "HostName": "offline-pc",
                    "DNSName": "offline-pc.tail1234.ts.net.",
                    "TailscaleIPs": ["100.88.10.9"],
                    "Online": false
                },
                "k2": {
                    "HostName": "partner-win",
                    "DNSName": "partner-win.tail1234.ts.net.",
                    "TailscaleIPs": ["100.88.10.5", "fd7a:115c:a1e0::5"],
                    "Online": true
                }
            }
        }"#;
        let (ip, dns, peers) = parse_tailscale_status_json(sample);
        assert_eq!(ip.as_deref(), Some("100.88.10.2"));
        assert_eq!(dns.as_deref(), Some("my-macbook.tail1234.ts.net"));
        assert_eq!(peers.len(), 2);
        assert!(peers[0].online);
        assert_eq!(peers[0].name, "partner-win");
        assert_eq!(peers[0].ip, "100.88.10.5");
        assert!(!peers[1].online);
        assert!(is_tailscale_cgnat_ipv4(Ipv4Addr::new(100, 64, 0, 1)));
        assert!(is_tailscale_cgnat_ipv4(Ipv4Addr::new(100, 127, 255, 254)));
        assert!(!is_tailscale_cgnat_ipv4(Ipv4Addr::new(192, 168, 1, 1)));
    }

    #[test]
    fn rfc6455_accept_key_matches_spec_vector() {
        assert_eq!(
            ws_accept_key("dGhlIHNhbXBsZSBub25jZQ=="),
            "s3pPLMBiTxaQ9kYGzzhZRbK+xOo="
        );
    }

    fn write_masked_client_text(stream: &mut TcpStream, text: &str) {
        let payload = text.as_bytes();
        let mask = [0x37u8, 0xFA, 0x21, 0x3D];
        let mut buf = Vec::new();
        buf.push(0x81);
        if payload.len() <= 125 {
            buf.push(0x80 | payload.len() as u8);
        } else {
            buf.push(0x80 | 126);
            buf.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        }
        buf.extend_from_slice(&mask);
        for (i, b) in payload.iter().enumerate() {
            buf.push(b ^ mask[i & 3]);
        }
        stream.write_all(&buf).unwrap();
        stream.flush().unwrap();
    }

    fn connect_ws_client(port: u16) -> TcpStream {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let req = format!(
            "GET / HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n",
            port
        );
        s.write_all(req.as_bytes()).unwrap();
        let mut resp_buf = [0u8; 512];
        let mut total = 0usize;
        while total < resp_buf.len() {
            let n = s.read(&mut resp_buf[total..]).unwrap();
            total += n;
            if std::str::from_utf8(&resp_buf[..total])
                .unwrap_or("")
                .contains("\r\n\r\n")
            {
                break;
            }
        }
        let resp_str = std::str::from_utf8(&resp_buf[..total]).unwrap();
        assert!(resp_str.contains("101 Switching Protocols"));
        assert!(resp_str.contains("s3pPLMBiTxaQ9kYGzzhZRbK+xOo="));
        s
    }

    static TEST_HOST_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn two_peers_join_and_relay_messages_over_lan_host() {
        let _guard = TEST_HOST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let probe = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);

        sync_cowork_host(true, port, "CAT-77");
        std::thread::sleep(Duration::from_millis(60));

        let mut c1 = connect_ws_client(port);
        let mut c2 = connect_ws_client(port);

        write_masked_client_text(
            &mut c1,
            r#"{"type":"join","room":"cat-77","peerId":"p1","nickname":"Alice","profile":{"catBreed":"black"}}"#,
        );
        let (_, f1) = read_ws_frame(&mut c1).unwrap().unwrap();
        let v1: Value = serde_json::from_slice(&f1).unwrap();
        assert_eq!(v1["type"], "welcome");
        assert_eq!(v1["peerCount"], 1);

        write_masked_client_text(
            &mut c2,
            r#"{"type":"join","room":"CAT-77","peerId":"p2","nickname":"Bob","profile":{"catBreed":"ragdoll"}}"#,
        );
        let (_, f2) = read_ws_frame(&mut c2).unwrap().unwrap();
        let v2: Value = serde_json::from_slice(&f2).unwrap();
        assert_eq!(v2["type"], "welcome");
        assert_eq!(v2["peerCount"], 2);

        let (_, f1_join) = read_ws_frame(&mut c1).unwrap().unwrap();
        let v1_join: Value = serde_json::from_slice(&f1_join).unwrap();
        assert_eq!(v1_join["type"], "peer_joined");
        assert_eq!(v1_join["peer"]["nickname"], "Bob");

        write_masked_client_text(
            &mut c1,
            r#"{"type":"interact","action":"pet"}"#,
        );
        let (_, f2_relay) = read_ws_frame(&mut c2).unwrap().unwrap();
        let v2_relay: Value = serde_json::from_slice(&f2_relay).unwrap();
        assert_eq!(v2_relay["type"], "relay");
        assert_eq!(v2_relay["from"], "p1");
        assert_eq!(v2_relay["payload"]["action"], "pet");

        drop(c1);
        drop(c2);
        shutdown_cowork_host();
    }

    #[test]
    fn parses_ws_client_urls_including_ipv6_and_query() {
        assert_eq!(
            parse_ws_url("ws://ddns.lovefxyo.eu.org:27423/?room=r_abc").unwrap(),
            (
                "ddns.lovefxyo.eu.org".to_string(),
                27423,
                "ddns.lovefxyo.eu.org:27423".to_string(),
                "/?room=r_abc".to_string()
            )
        );
        assert_eq!(
            parse_ws_url("ws://[2408:8220::1]:27423?room=r_1").unwrap(),
            (
                "2408:8220::1".to_string(),
                27423,
                "[2408:8220::1]:27423".to_string(),
                "/?room=r_1".to_string()
            )
        );
        assert!(parse_ws_url("wss://example.com").is_err());
    }

    #[test]
    fn native_ws_client_connects_and_receives_welcome() {
        let _guard = TEST_HOST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let probe = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = probe.local_addr().unwrap().port();
        drop(probe);

        sync_cowork_host(true, port, "NATIVE1");
        std::thread::sleep(Duration::from_millis(60));

        let (ev_tx, ev_rx) = mpsc::channel::<WsClientEvent>();
        let id = start_ws_client(
            format!("ws://127.0.0.1:{}/?room=NATIVE1", port),
            move |ev| {
                let _ = ev_tx.send(ev);
            },
        )
        .expect("start_ws_client should spawn");

        let open_ev = ev_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(open_ev.id, id);
        assert_eq!(open_ev.kind, "open");

        send_ws_client(
            id,
            r#"{"type":"join","room":"NATIVE1","peerId":"p-native"}"#.to_string(),
        )
        .expect("send_ws_client should succeed");

        let msg_ev = ev_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(msg_ev.id, id);
        assert_eq!(msg_ev.kind, "message");
        let parsed: Value = serde_json::from_str(msg_ev.data.as_deref().unwrap()).unwrap();
        assert_eq!(parsed["type"], "welcome");
        assert_eq!(parsed["peerCount"], 1);

        close_ws_client(Some(id));
        let close_ev = ev_rx.recv_timeout(Duration::from_secs(3)).unwrap();
        assert_eq!(close_ev.kind, "close");

        shutdown_cowork_host();
    }
}
