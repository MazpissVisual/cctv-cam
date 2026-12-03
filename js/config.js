// Central configuration. Field names are a contract; add fields, don't rename.
export const CONFIG = {
  peer: { host: "0.peerjs.com", port: 443, path: "/", secure: true },
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    // Isi dari layanan TURN gratis (lihat README). Entri dengan "HOST" dianggap belum diisi.
    { urls: ["turn:HOST:80", "turns:HOST:443?transport=tcp"], username: "USERNAME", credential: "CREDENTIAL" }
  ],
  maxViewers: 5,
  defaultAccess: "public",          // "public" | "private"
  quality: {
    hemat:  { width: 640,  height: 480, fps: 15, maxBitrate: 400_000 },
    normal: { width: 1280, height: 720, fps: 15, maxBitrate: 800_000 }
  },
  authMaxFails: 5,                  // consecutive failures per camera before lock
  authLockSeconds: 60,              // first lock; doubles each time up to authLockMaxSeconds
  authLockMaxSeconds: 900,
  joinCooldownSeconds: 3,
  authTimeoutSeconds: 10,
  fullRetrySeconds: 10
};
