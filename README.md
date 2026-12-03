# CCTV HP

Ubah HP Android jadi kamera live yang bisa ditonton lewat browser. Situs statis (HTML/CSS/JS ES modules), WebRTC peer-to-peer, signaling lewat PeerJS cloud. Tanpa backend, tanpa build step, biaya Rp0.

## Struktur

```text
index.html     landing
camera.html    halaman kamera (HP Android, Chrome)
watch.html     halaman penonton
js/config.js   signaling, ICE/TURN, batas penonton, kualitas, parameter kunci
js/camera.js   capture, peer kamera, auth, bitrate, wake lock, reconnect
js/watch.js    peer penonton, auth, player, reconnect
js/util.js     generator ID/passcode, backoff, helper UI
vercel.json    header keamanan (Vercel)
_headers       header keamanan (Cloudflare Pages)
```

## 1. Isi TURN gratis (wajib untuk data seluler)

Tanpa TURN, penonton di data seluler (NAT ketat/CGNAT) sering gagal tersambung. Aplikasi tetap jalan, hanya menampilkan peringatan kuning di halaman kamera.

1. Daftar akun di layanan TURN gratis, mis. **Metered Open Relay** atau **Cloudflare Realtime TURN**. Syarat dan kuota free tier bisa berubah, jadi cek halaman resminya. Pakai akun khusus proyek ini.
2. Salin host, username, dan credential.
3. Edit `js/config.js`, ganti entri TURN:

```js
{ urls: ["turn:HOST:80", "turns:HOST:443?transport=tcp"], username: "USERNAME", credential: "CREDENTIAL" }
```

Selama masih berisi `HOST`/`USERNAME`/`CREDENTIAL`, entri itu diabaikan. Kredensial TURN terlihat di sisi klien (tidak bisa dihindari di situs statis); ganti jika kuota tiba-tiba habis.

## 2. Deploy (gratis, HTTPS otomatis)

1. Push folder ini ke repo GitHub.
2. Hubungkan ke **Vercel** atau **Cloudflare Pages**: preset static, tanpa build command, output directory root.
3. Header keamanan (CSP, Referrer-Policy) terpasang otomatis lewat `vercel.json` atau `_headers`.

Jika mengganti server signaling di `config.js`, tambahkan host barunya ke `connect-src` pada CSP di `vercel.json` dan `_headers`.

Uji lokal butuh HTTPS atau `localhost` (kamera tidak jalan di HTTP biasa): `npx serve .` lalu buka `http://localhost:3000`. Untuk tes dari HP, pakai URL hasil deploy.

## 3. Cara memakai

**Kamera (HP Android, Chrome terbaru)**
1. Buka `camera.html`, pilih mode **Publik** atau **Privat**.
2. Opsional: isi ID kustom (mis. `cctv-arindama`) supaya link stabil; kosongkan untuk ID acak 16 karakter.
3. Mode Publik: centang persetujuan. Tekan **Mulai**, izinkan kamera.
4. Bagikan link penonton (dan passcode untuk mode Privat). Biarkan tab di depan dan HP dicas.
5. **Putus semua penonton** memutus penonton tanpa mematikan kamera; **Stop** mematikan semuanya.

**Penonton**: buka link `watch.html?id=...`. Mode Publik langsung tampil; mode Privat meminta passcode (passcode tidak pernah masuk URL).

## 4. Keputusan desain dan default

- **Kunci passcode per kamera, bukan per ID penonton.** ID penonton dibuat sendiri oleh penonton sehingga kunci per-ID mudah dilewati. Setelah 5 kegagalan berturut-turut, semua auth ditolak 60 detik; kunci berikutnya berlipat dua sampai maksimal 15 menit.
- Mode Publik tidak punya passcode. Perlindungannya: batas `maxViewers`, jeda 3 detik per ID penonton, dan koneksi tanpa auth ditutup setelah 10 detik. Batas laju per ID masih bisa dilewati dengan ID baru; ini batasan yang diterima di versi 1.
- Audio hanya bisa diubah sebelum **Mulai** (track audio harus ada di stream sebelum dikirim). Kualitas bisa diubah saat siaran.
- QR code (FR-16, P2) tidak dibuat karena butuh library pihak ketiga; salin link saja.
- Satu entri `peerjs@1.5.4` di-pin dengan atribut `integrity` (SRI).

## 5. Batasan yang diketahui

- **Kapasitas penonton terbatas.** Tanpa SFU, HP meng-upload satu salinan video per penonton (400–800 kbps). Default 5 penonton; naikkan `maxViewers` hanya jika upload HP kuat. Penonton ke-6 melihat "Kamera penuh" dan mencoba lagi tiap 10 detik.
- Tab Chrome harus tetap di depan; layar terkunci atau tab di background menghentikan siaran. Matikan battery saver untuk Chrome.
- Server PeerJS publik bisa lambat atau down; stream yang sudah tersambung tidak terpengaruh.
- Tanpa rekaman, deteksi gerak, akun, atau banyak kamera. iPhone tidak didukung sebagai kamera.
- Sepenuhnya P2P: pemutusan jaringan HP kamera memutus semua penonton sampai reconnect berhasil.

## 6. Privasi dan etika

Pasang kamera hanya di area milik sendiri dan beri tahu orang yang terekam. Siaran publik atas area milik orang lain tanpa izin bisa melanggar hukum. Audio mati secara default.

## 7. Daftar uji manual (AC-01 s.d. AC-14)

Belum ada yang diuji di perangkat nyata. Isi kolom hasil saat pengujian.

| AC | Uji | Hasil |
| --- | --- | --- |
| 01 | Mulai di HP Android memunculkan preview kamera belakang, ID, link (dan passcode jika Privat) | |
| 02 | Mode Publik: buka link, video tampil ≤ 10 detik di WiFi yang sama tanpa form | |
| 03 | Penonton di data seluler tersambung lewat TURN (butuh TURN terisi) | |
| 04 | Mode Privat: passcode salah ditolak; 5 kali salah mengunci semua percobaan 60 detik, termasuk dari ID penonton lain | |
| 05 | Penonton ke-6 melihat "Kamera penuh", mencoba lagi otomatis; 5 penonton pertama tidak terganggu; masuk setelah ada yang keluar | |
| 06 | 5 penonton: upload HP ≈ ≤ 4 Mbps (Normal) / ≤ 2 Mbps (Hemat), cek `chrome://webrtc-internals` | |
| 07 | Layar tetap menyala; Wake Lock diminta ulang setelah tab kembali terlihat | |
| 08 | Putus WiFi kamera 20 detik lalu sambung: stream pulih tanpa menekan Mulai | |
| 09 | Tutup/buka tab penonton atau putus jaringannya sebentar: pulih ≤ 30 detik | |
| 10 | Stop mematikan kamera (lampu mati), penonton melihat status offline | |
| 11 | Passcode tidak ada di URL, `localStorage`, maupun konsol | |
| 12 | Publik tidak bisa dimulai tanpa centang persetujuan; "Putus semua penonton" memutus penonton tanpa mematikan kamera | |
| 13 | Semua di atas lolos di URL HTTPS publik | |
| 14 | Uji 1 jam dengan HP dicas: tidak putus, tidak mati karena panas | |
