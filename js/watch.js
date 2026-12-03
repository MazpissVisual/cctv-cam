import { CONFIG } from "./config.js";
import { $, setView, backoffMs, getPeerOptions } from "./util.js";

const KNOWN_TYPES = new Set(["auth", "ok", "error", "stats"]);

const V = {
  gen: 0,            // bumps on every teardown; stale callbacks compare against it
  peer: null,
  conn: null,
  call: null,
  camId: "",
  pass: "",          // memory only, never logged/stored/put in URL
  live: false,
  wasLive: false,
  attempt: 0,
  lastFrame: 0,
  timers: new Set()
};

const el = {
  form: $("#form"), camId: $("#camId"), pass: $("#pass"), passField: $("#passField"),
  formMsg: $("#formMsg"), waitText: $("#waitText"), cancelBtn: $("#cancelBtn"),
  box: $("#box"), video: $("#video"), overlay: $("#overlay"), frameAge: $("#frameAge"), resolution: $("#resolution"),
  muteBtn: $("#muteBtn"), fsBtn: $("#fsBtn"), stopWatch: $("#stopWatch"),
  errMsg: $("#errMsg"), backBtn: $("#backBtn")
};

function later(ms, fn) {
  const t = setTimeout(() => { V.timers.delete(t); fn(); }, ms);
  V.timers.add(t);
  return t;
}

function teardown() {
  V.gen++;
  V.timers.forEach(clearTimeout);
  V.timers.clear();
  try { V.call?.close(); } catch { /* ignore */ }
  try { V.conn?.close(); } catch { /* ignore */ }
  try { V.peer?.destroy(); } catch { /* ignore */ }
  V.call = V.conn = V.peer = null;
  V.live = false;
}

// ---------- screens ----------
function showForm(msg = "", needPass = false) {
  teardown();
  V.wasLive = false;
  V.attempt = 0;
  el.video.srcObject = null;
  el.passField.hidden = !needPass;
  el.pass.required = needPass;
  el.pass.value = "";
  el.formMsg.textContent = msg;
  el.formMsg.hidden = !msg;
  setView("form");
  (needPass ? el.pass : el.camId).focus();
}

function showError(msg) {
  teardown();
  el.video.srcObject = null;
  el.errMsg.textContent = msg;
  setView("error");
}

function showWait(text) {
  el.waitText.textContent = text;
  setView("wait");
}

function showLost(text = "Terputus, menyambung ulang…") {
  if (V.wasLive) {
    el.overlay.textContent = text;
    el.overlay.hidden = false;
    el.box.classList.add("lost");
    setView("live");
  } else {
    showWait("Menyambung ke kamera…");
  }
}

// ---------- connection ----------
function reconnect(text) {
  teardown();
  if (!V.wasLive && V.attempt >= 3) {
    return showError("Gagal tersambung ke kamera. Periksa jaringan Anda lalu coba lagi.");
  }
  showLost(text);
  const delay = backoffMs(V.attempt++);
  later(delay, connect);
}

function countdownFull(secs) {
  const gen = V.gen;
  showWait(`Kamera penuh, mencoba lagi dalam ${secs} detik…`);
  if (secs <= 0) return connect();
  later(1000, () => { if (gen === V.gen) countdownFull(secs - 1); });
}

function onMessage(msg, gen) {
  if (gen !== V.gen) return;
  if (!msg || typeof msg !== "object" || !KNOWN_TYPES.has(msg.type)) return;
  if (msg.type !== "error") return; // "ok" and "stats" need no action: the call follows
  switch (msg.code) {
    case "need_pass":
      V.pass = "";
      return showForm("Kamera ini memakai passcode. Masukkan passcode dari pemilik.", true);
    case "bad_pass":
      V.pass = "";
      return showForm("Passcode salah.", true);
    case "locked": {
      const wait = Number.isFinite(msg.wait) ? Math.max(1, Math.round(msg.wait)) : 60;
      return showError(`Terkunci sementara karena terlalu banyak percobaan. Coba lagi dalam ${wait} detik.`);
    }
    case "full":
      teardown();
      return countdownFull(CONFIG.fullRetrySeconds);
    case "kicked":
      return reconnect();
    default:
      return;
  }
}

function connect() {
  teardown();
  const gen = V.gen;
  const ok = () => gen === V.gen;
  if (!V.wasLive) showWait("Menyambung ke kamera…");

  const peer = new Peer(getPeerOptions());
  V.peer = peer;

  // Give up on this attempt if nothing arrives in time.
  later(15000, () => { if (ok() && !V.live) reconnect(); });

  peer.on("open", () => {
    if (!ok()) return;
    const conn = peer.connect(V.camId, { reliable: true });
    V.conn = conn;
    conn.on("open", () => { if (ok()) conn.send({ type: "auth", pass: V.pass }); });
    conn.on("data", (m) => onMessage(m, gen));
    conn.on("close", () => { if (ok() && V.live) reconnect(); });
    conn.on("error", () => { if (ok()) reconnect(); });
  });

  peer.on("call", (call) => {
    if (!ok()) return;
    V.call = call;
    call.answer();
    call.on("stream", (stream) => { if (ok()) attach(stream, gen); });
    call.on("close", () => { if (ok()) reconnect(); });
    call.on("error", () => { if (ok()) reconnect(); });
    const pc = call.peerConnection;
    pc?.addEventListener("iceconnectionstatechange", () => {
      if (ok() && pc.iceConnectionState === "failed") reconnect();
    });
  });

  peer.on("error", (err) => {
    if (!ok()) return;
    if (err.type === "peer-unavailable") {
      if (V.wasLive) return reconnect("Kamera offline, menunggu kamera menyala…");
      return showError("Kamera offline atau ID tidak ditemukan. Periksa ID lalu coba lagi.");
    }
    reconnect();
  });
}

function attach(stream, gen) {
  el.video.srcObject = stream;
  el.video.play().catch(() => {});
  V.live = true;
  V.wasLive = true;
  V.attempt = 0;
  V.lastFrame = Date.now();
  el.overlay.hidden = true;
  el.box.classList.remove("lost");
  setView("live");

  if ("requestVideoFrameCallback" in el.video) {
    const cb = () => {
      if (gen !== V.gen) return;
      V.lastFrame = Date.now();
      el.video.requestVideoFrameCallback(cb);
    };
    el.video.requestVideoFrameCallback(cb);
  } else {
    el.video.ontimeupdate = () => { if (gen === V.gen) V.lastFrame = Date.now(); };
  }
}

// Watchdog: frame age indicator and stall detection (only while tab is visible).
setInterval(() => {
  if (!V.live) return;
  const age = (Date.now() - V.lastFrame) / 1000;
  el.frameAge.textContent = age < 2 ? "Frame terbaru" : `Frame terakhir ${Math.round(age)} dtk lalu`;
  const { videoWidth: w, videoHeight: h } = el.video;
  el.resolution.textContent = w && h ? `${w}×${h}` : "";
  if (age > 8 && document.visibilityState === "visible") reconnect();
}, 1000);

// ---------- wiring ----------
el.form.addEventListener("submit", (e) => {
  e.preventDefault();
  V.camId = el.camId.value.trim().toLowerCase();
  V.pass = el.pass.value.trim();
  el.pass.value = "";
  if (!V.camId) return;
  V.wasLive = false;
  V.attempt = 0;
  connect();
});
el.cancelBtn.addEventListener("click", () => showForm());
el.backBtn.addEventListener("click", () => showForm());
el.stopWatch.addEventListener("click", () => showForm());
el.muteBtn.addEventListener("click", () => {
  el.video.muted = !el.video.muted;
  el.muteBtn.textContent = el.video.muted ? "Suara: mati" : "Suara: nyala";
});
el.fsBtn.addEventListener("click", () => {
  const v = el.video;
  if (document.fullscreenElement) document.exitFullscreen();
  else if (el.box.requestFullscreen) el.box.requestFullscreen().catch(() => {});
  else if (v.webkitEnterFullscreen) v.webkitEnterFullscreen();
});

// Auto-connect when the link carries ?id= (Publik cameras need no passcode).
const idParam = new URLSearchParams(location.search).get("id");
if (idParam) {
  el.camId.value = idParam.trim().toLowerCase().slice(0, 32);
  V.camId = el.camId.value;
  connect();
} else {
  showForm();
}
