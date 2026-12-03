import { CONFIG } from "./config.js";

export const $ = (sel, root = document) => root.querySelector(sel);

const ID_ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

/** Unbiased random string using crypto.getRandomValues. */
export function randomString(len, alphabet = ID_ALPHABET) {
  const limit = 256 - (256 % alphabet.length);
  const out = [];
  while (out.length < len) {
    const buf = new Uint8Array(len * 2);
    crypto.getRandomValues(buf);
    for (const b of buf) {
      if (b < limit && out.length < len) out.push(alphabet[b % alphabet.length]);
    }
  }
  return out.join("");
}

export const randomCameraId = () => "cctv-" + randomString(16);
export const randomPasscode = () => randomString(6, "0123456789");
export const randomViewerId = () => "viewer-" + randomString(12);

const BACKOFF_STEPS = [1, 2, 4, 8, 16, 30];
/** attempt starts at 0 -> 1s, 2s, 4s, 8s, 16s, 30s (max). */
export const backoffMs = (attempt) =>
  BACKOFF_STEPS[Math.min(attempt, BACKOFF_STEPS.length - 1)] * 1000;

const isPlaceholder = (s) => /HOST|USERNAME|CREDENTIAL/.test(String(s));

/** Drops TURN entries that are still placeholders. */
export function getIceServers() {
  return CONFIG.iceServers.filter((s) => {
    const urls = [].concat(s.urls);
    const isTurn = urls.some((u) => /^turns?:/i.test(u));
    if (!isTurn) return true;
    return ![...urls, s.username, s.credential].some(isPlaceholder);
  });
}

export const hasTurn = () =>
  getIceServers().some((s) => [].concat(s.urls).some((u) => /^turns?:/i.test(u)));

export function getPeerOptions() {
  return { ...CONFIG.peer, debug: 0, config: { iceServers: getIceServers() } };
}

export function watchUrl(id) {
  const u = new URL("watch.html", location.href);
  u.search = "";
  u.hash = "";
  u.searchParams.set("id", id);
  return u.toString();
}

/** Shows only the [data-view] section with this name. */
export function setView(name) {
  document.querySelectorAll("[data-view]").forEach((el) => {
    el.hidden = el.dataset.view !== name;
  });
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { /* ignore */ }
    ta.remove();
    return ok;
  }
}

export function flash(btn, text = "Tersalin ✓") {
  const old = btn.textContent;
  btn.textContent = text;
  setTimeout(() => (btn.textContent = old), 1500);
}
