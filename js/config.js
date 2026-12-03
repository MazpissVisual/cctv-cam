// Central configuration. Field names are a contract; add fields, don't rename.
export const CONFIG = {
  peer: { host: "0.peerjs.com", port: 443, path: "/", secure: true },
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun.relay.metered.ca:80" },
    // TURN gratis (Metered). Entri dengan "HOST"/"USERNAME"/"CREDENTIAL" dianggap belum diisi.
    {
      urls: [
        "turn:global.relay.metered.ca:80",
        "turn:global.relay.metered.ca:80?transport=tcp",
        "turn:global.relay.metered.ca:443",
        "turns:global.relay.metered.ca:443?transport=tcp"
      ],
      username: "dac87bda1d30690c5788bf57",
      credential: "fgCbBTX/YbMcgWHZ"
    }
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
