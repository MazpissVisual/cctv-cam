import { CONFIG } from "./config.js";
import {
  $, setView, randomCameraId, randomPasscode, backoffMs,
  getPeerOptions, hasTurn, copyText, flash, watchUrl
} from "./util.js";

const KNOWN_TYPES = new Set(["auth", "ok", "error", "stats"]);
const ID_RE = /^[a-z0-9][a-z0-9-]{4,30}[a-z0-9]$/; // 6-32 chars, no leading/trailing "-"

const S = {
  peer: null,
  stream: null,
  id: "",
  access: "public",
  pass: "", // memory only, never logged/stored
  quality: "normal",
  viewers: new Map(), // viewerPeerId -> { conn, call }
  lastJoin: new Map(),
  fails: 0,
  lockUntil: 0,
  lockLevel: 0,
  stopped: true,
  opened: false,
  attempt: 0,
  retryTimer: null,
  startTimer: null,
  cleanTimer: null,
  wake: null,
  startedAt: 0,
  uptimeTimer: null
};

const el = {
  badge: $("#badge"), preview: $("#preview"),
  turnWarn: $("#turnWarn"), wakeWarn: $("#wakeWarn"), batWarn: $("#batWarn"),
  customId: $("#customId"), quality: $("#quality"), qualityLive: $("#qualityLive"),
  audio: $("#audio"), consent: $("#consent"), consentRow: $("#consentRow"),
  startBtn: $("#startBtn"), startMsg: $("#startMsg"), accessHint: $("#accessHint"),
  accessLabel: $("#accessLabel"), camId: $("#camId"), camPass: $("#camPass"), passRow: $("#passRow"),
  camLink: $("#camLink"), copyLink: $("#copyLink"), copyPass: $("#copyPass"),
  viewerCount: $("#viewerCount"), battery: $("#battery"),
  uptime: $("#uptime"), turnChip: $("#turnChip"), previewHint: $("#previewHint"), passLabel: $("#passLabel"),
  kickBtn: $("#kickBtn"), stopBtn: $("#stopBtn"), errMsg: $("#errMsg"), retryBtn: $("#retryBtn")
};

// ---------- UI helpers ----------
function setBadge(kind, text) {
  if (!kind) { el.badge.hidden = true; return; }
  el.badge.hidden = false;
  el.badge.className = "badge " + kind;
  el.badge.textContent = text;
}

const accessMode = () => document.querySelector('input[name="access"]:checked').value;

function refreshAccessUi() {
  const pub = accessMode() === "public";
  el.consentRow.hidden = !pub;
  el.accessHint.textContent = pub
    ? "Siapa pun yang punya link bisa menonton, tanpa passcode."
    : "Penonton harus memasukkan passcode 6 digit yang dibuat saat Mulai.";
}

function showStartMsg(msg) {
  el.startMsg.textContent = msg;
  el.startMsg.hidden = !msg;
}

function updateCount() {
  el.viewerCount.textContent = `${S.viewers.size} / ${CONFIG.maxViewers}`;
}

function showError(msg) {
  el.errMsg.textContent = msg;
  setView("error");
}

// ---------- viewers ----------
const safeSend = (conn, msg) => { try { conn.send(msg); } catch { /* ignore */ } };

function removeViewer(vid, entry) {
  if (S.viewers.get(vid) !== entry) return;
  S.viewers.delete(vid);
  try { entry.call?.close(); } catch { /* ignore */ }
  try { entry.conn?.close(); } catch { /* ignore */ }
  updateCount();
}

async function applyBitrate(call) {
  const q = CONFIG.quality[S.quality];
  try {
    for (const sender of call.peerConnection.getSenders()) {
      if (sender.track?.kind !== "video") continue;
      const params = sender.getParameters();
      if (!params.encodings || !params.encodings.length) params.encodings = [{}];
      params.encodings[0].maxBitrate = q.maxBitrate;
      await sender.setParameters(params);
    }
  } catch { /* sender not ready yet; retried on ICE connected */ }
}

function onConnection(conn) {
  if (S.stopped) { conn.close(); return; }
  const vid = conn.peer;
  const now = Date.now();

  // Rate limit repeated joins from the same viewer id.
  const last = S.lastJoin.get(vid) || 0;
  if (!S.viewers.has(vid) && now - last < CONFIG.joinCooldownSeconds * 1000) {
    conn.on("open", () => {
      safeSend(conn, { type: "error", code: "locked", wait: CONFIG.joinCooldownSeconds });
      setTimeout(() => conn.close(), 300);
    });
    return;
  }
  S.lastJoin.set(vid, now);

  // Drop channels that never authenticate.
  const timer = setTimeout(() => { if (!conn._authed) conn.close(); }, CONFIG.authTimeoutSeconds * 1000);
  conn.on("close", () => {
    clearTimeout(timer);
    const entry = S.viewers.get(vid);
    if (entry && entry.conn === conn) removeViewer(vid, entry);
  });
  conn.on("error", () => { /* handled by close */ });

  conn.on("data", (msg) => {
    if (!msg || typeof msg !== "object" || typeof msg.type !== "string") return;
    if (!KNOWN_TYPES.has(msg.type)) return;
    if (msg.type !== "auth" || conn._authed) return;
    handleAuth(conn, typeof msg.pass === "string" ? msg.pass.slice(0, 32) : "", timer);
  });
}

function reject(conn, code, extra = {}) {
  safeSend(conn, { type: "error", code, ...extra });
  setTimeout(() => conn.close(), 300);
}

function handleAuth(conn, pass, timer) {
  const vid = conn.peer;

  const remaining = Math.ceil((S.lockUntil - Date.now()) / 1000);
  if (remaining > 0) return reject(conn, "locked", { wait: remaining });

  if (S.access === "private") {
    if (!pass) return reject(conn, "need_pass");
    if (pass !== S.pass) {
      S.fails++;
      if (S.fails >= CONFIG.authMaxFails) {
        const secs = Math.min(CONFIG.authLockSeconds * 2 ** S.lockLevel, CONFIG.authLockMaxSeconds);
        S.lockUntil = Date.now() + secs * 1000;
        S.lockLevel++;
        S.fails = 0;
      }
      return reject(conn, "bad_pass");
    }
    S.fails = 0;
    S.lockLevel = 0;
  }

  if (!S.viewers.has(vid) && S.viewers.size >= CONFIG.maxViewers) return reject(conn, "full");

  conn._authed = true;
  clearTimeout(timer);
  const entry = { conn, call: null };
  S.viewers.set(vid, entry);
  updateCount();

  safeSend(conn, { type: "ok" });
  const call = S.peer.call(vid, S.stream);
  entry.call = call;
  call.on("close", () => removeViewer(vid, entry));
  call.on("error", () => removeViewer(vid, entry));
  const pc = call.peerConnection;
  if (pc) {
    pc.addEventListener("iceconnectionstatechange", () => {
      const st = pc.iceConnectionState;
      if (st === "connected" || st === "completed") applyBitrate(call);
      if (st === "failed" || st === "closed") removeViewer(vid, entry);
    });
  }
}

function kickAll() {
  for (const [vid, entry] of [...S.viewers]) {
    safeSend(entry.conn, { type: "error", code: "kicked" });
    removeViewer(vid, entry);
  }
}

// ---------- signaling lifecycle ----------
function scheduleReconnect(fn) {
  clearTimeout(S.retryTimer);
  const delay = backoffMs(S.attempt++);
  setBadge("retry", `Menyambung ulang… (percobaan ${S.attempt})`);
  S.retryTimer = setTimeout(() => { if (!S.stopped) fn(); }, delay);
}

function recreatePeer() {
  const old = S.peer;
  S.peer = null;
  try { old?.destroy(); } catch { /* ignore */ }
  for (const [vid, entry] of [...S.viewers]) removeViewer(vid, entry);
  createPeer();
}

function createPeer() {
  const peer = new Peer(S.id, getPeerOptions());
  S.peer = peer;
  const current = () => S.peer === peer && !S.stopped;

  peer.on("open", () => {
    if (!current()) return;
    clearTimeout(S.startTimer);
    clearTimeout(S.retryTimer);
    S.attempt = 0;
    setBadge("rec", "LIVE");
    if (!S.opened) {
      S.opened = true;
      showLiveView();
    }
  });
  peer.on("connection", (conn) => { if (current()) onConnection(conn); });
  peer.on("disconnected", () => {
    if (!current() || !S.opened) return;
    scheduleReconnect(() => (peer.destroyed ? recreatePeer() : peer.reconnect()));
  });
  peer.on("close", () => {
    if (!current() || !S.opened) return;
    scheduleReconnect(recreatePeer);
  });
  peer.on("error", (err) => {
    if (!current()) return;
    if (!S.opened) {
      if (err.type === "unavailable-id") failStart("ID sudah dipakai. Pilih ID lain atau kosongkan untuk ID acak.");
      else failStart("Server signaling tidak bisa dijangkau. Periksa internet lalu coba lagi.");
      return;
    }
    if (err.type === "unavailable-id" || peer.destroyed) scheduleReconnect(recreatePeer);
  });
}

// ---------- capture ----------
function videoConstraints(q) {
  return {
    facingMode: { ideal: "environment" },
    width: { ideal: q.width },
    height: { ideal: q.height },
    frameRate: { ideal: q.fps, max: 24 }
  };
}

function cameraErrorMessage(err) {
  switch (err?.name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Izin kamera ditolak. Izinkan kamera di pengaturan situs Chrome lalu coba lagi.";
    case "NotReadableError":
    case "AbortError":
      return "Kamera sedang dipakai aplikasi lain. Tutup aplikasi itu lalu coba lagi.";
    case "NotFoundError":
      return "Kamera tidak ditemukan di perangkat ini.";
    default:
      return "Kamera tidak bisa dibuka. Pastikan halaman dibuka lewat HTTPS.";
  }
}

// ---------- wake lock & battery ----------
async function requestWake() {
  if (!("wakeLock" in navigator)) { el.wakeWarn.hidden = false; return; }
  try {
    S.wake = await navigator.wakeLock.request("screen");
    S.wake.addEventListener("release", () => { S.wake = null; });
  } catch { /* denied, e.g. tab hidden; retried on visibilitychange */ }
}

document.addEventListener("visibilitychange", () => {
  if (!S.stopped && document.visibilityState === "visible" && !S.wake) requestWake();
});

async function watchBattery() {
  if (!navigator.getBattery) { el.battery.textContent = "tidak tersedia"; return; }
  try {
    const b = await navigator.getBattery();
    const update = () => {
      el.battery.textContent = `${Math.round(b.level * 100)}%${b.charging ? " (dicas)" : ""}`;
      el.batWarn.hidden = !(b.level < 0.2 && !b.charging);
    };
    ["levelchange", "chargingchange"].forEach((e) => b.addEventListener(e, update));
    update();
  } catch { el.battery.textContent = "tidak tersedia"; }
}

// ---------- start / stop ----------
function showLiveView() {
  el.accessLabel.textContent = S.access === "public" ? "Publik" : "Privat";
  el.camId.textContent = S.id;
  const link = watchUrl(S.id);
  el.camLink.textContent = link;
  el.passRow.hidden = S.access !== "private";
  el.passLabel.hidden = S.access !== "private";
  el.copyPass.hidden = S.access !== "private";
  el.camPass.textContent = S.pass;
  el.qualityLive.value = S.quality;
  el.turnChip.textContent = hasTurn() ? "Aktif" : "Tidak ada";
  S.startedAt = Date.now();
  clearInterval(S.uptimeTimer);
  const tick = () => {
    const t = Math.floor((Date.now() - S.startedAt) / 1000);
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = t % 60;
    const pad = (n) => String(n).padStart(2, "0");
    el.uptime.textContent = h ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
  };
  tick();
  S.uptimeTimer = setInterval(tick, 1000);
  updateCount();
  setView("live");
}

function cleanup() {
  S.stopped = true;
  clearTimeout(S.retryTimer);
  clearTimeout(S.startTimer);
  clearInterval(S.cleanTimer);
  clearInterval(S.uptimeTimer);
  for (const [vid, entry] of [...S.viewers]) removeViewer(vid, entry);
  const peer = S.peer;
  S.peer = null;
  try { peer?.destroy(); } catch { /* ignore */ }
  S.stream?.getTracks().forEach((t) => t.stop());
  S.stream = null;
  el.preview.srcObject = null;
  el.previewHint.hidden = false;
  S.wake?.release().catch(() => {});
  S.wake = null;
  S.pass = "";
  S.opened = false;
  S.attempt = 0;
  S.fails = 0;
  S.lockUntil = 0;
  S.lockLevel = 0;
  setBadge(null);
  el.batWarn.hidden = true;
}

function failStart(msg) {
  cleanup();
  showError(msg);
}

async function start() {
  showStartMsg("");
  const access = accessMode();
  const custom = el.customId.value.trim().toLowerCase();
  if (custom && (!ID_RE.test(custom) || custom.includes("--"))) {
    return showStartMsg("ID kustom harus 6–32 karakter: huruf kecil, angka, dan tanda minus (tidak di awal/akhir).");
  }
  if (access === "public" && !el.consent.checked) {
    return showStartMsg("Centang persetujuan dulu sebelum menyiarkan secara publik.");
  }

  el.startBtn.disabled = true;
  S.quality = el.quality.value;
  S.access = access;
  const q = CONFIG.quality[S.quality];

  try {
    S.stream = await navigator.mediaDevices.getUserMedia({
      video: videoConstraints(q),
      audio: el.audio.checked
    });
  } catch (err) {
    el.startBtn.disabled = false;
    return showError(cameraErrorMessage(err));
  }
  el.startBtn.disabled = false;

  const track = S.stream.getVideoTracks()[0];
  try { track.contentHint = "motion"; } catch { /* ignore */ }
  track.addEventListener("ended", () => {
    if (!S.stopped) failStart("Kamera berhenti (dipakai aplikasi lain atau dicabut). Coba lagi.");
  });
  el.preview.srcObject = S.stream;
  el.previewHint.hidden = true;
  el.preview.play().catch(() => {});

  S.id = custom || randomCameraId();
  S.pass = access === "private" ? randomPasscode() : "";
  if (custom) { try { localStorage.setItem("cctv.customId", custom); } catch { /* ignore */ } } // ID is not a secret

  S.stopped = false;
  S.opened = false;
  S.attempt = 0;
  setBadge("retry", "Menghubungkan…");
  S.startTimer = setTimeout(() => {
    if (!S.opened && !S.stopped) failStart("Server signaling tidak bisa dijangkau. Periksa internet lalu coba lagi.");
  }, 15000);
  createPeer();
  requestWake();
  watchBattery();

  // Periodic cleanup of dead viewers and old join records.
  S.cleanTimer = setInterval(() => {
    const now = Date.now();
    for (const [vid, entry] of [...S.viewers]) {
      const st = entry.call?.peerConnection?.connectionState;
      if (st === "failed" || st === "closed") removeViewer(vid, entry);
    }
    for (const [vid, t] of [...S.lastJoin]) {
      if (now - t > 60000) S.lastJoin.delete(vid);
    }
  }, 5000);
}

function stop() {
  cleanup();
  setView("ready");
}

async function changeQuality(name) {
  S.quality = name;
  const q = CONFIG.quality[name];
  const track = S.stream?.getVideoTracks()[0];
  try {
    await track?.applyConstraints({
      width: { ideal: q.width }, height: { ideal: q.height }, frameRate: { ideal: q.fps, max: 24 }
    });
  } catch { /* some devices reject; bitrate cap still applies */ }
  for (const entry of S.viewers.values()) if (entry.call) applyBitrate(entry.call);
}

// ---------- wiring ----------
document.querySelectorAll('input[name="access"]').forEach((r) => r.addEventListener("change", refreshAccessUi));
el.startBtn.addEventListener("click", start);
el.stopBtn.addEventListener("click", stop);
el.kickBtn.addEventListener("click", kickAll);
el.retryBtn.addEventListener("click", () => setView("ready"));
el.qualityLive.addEventListener("change", () => changeQuality(el.qualityLive.value));
el.copyLink.addEventListener("click", async () => {
  if (await copyText(el.camLink.textContent)) flash(el.copyLink);
});
el.copyPass.addEventListener("click", async () => {
  if (await copyText(S.pass)) flash(el.copyPass);
});

el.turnWarn.hidden = hasTurn();
try { el.customId.value = localStorage.getItem("cctv.customId") || ""; } catch { /* ignore */ }
if (CONFIG.defaultAccess === "private") document.querySelector('input[name="access"][value="private"]').checked = true;
refreshAccessUi();
setView("ready");
