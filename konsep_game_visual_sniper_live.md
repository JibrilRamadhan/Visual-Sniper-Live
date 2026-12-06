# 🎯 Konsep Game Web: VISUAL SNIPER LIVE
**Platform Interactive Visual Dictionary Berbasis Second-Screen Party Game (Host Proyektor + Kontroler HP)**

---

## 1. Ringkasan Eksekutif
**Visual Sniper Live** adalah game web edukasi *real-time* bergenre *Second-Screen Party Game* (terinspirasi dari Kahoot & Jackbox) yang dipadukan dengan mekanik *Hidden Object* dan animasi aksi di layar proyektor. Game ini dirancang khusus sebagai pendamping interaktif untuk proyek **EAS English MKU: Interactive Visual Dictionary**.

### Masalah yang Diselesaikan
* **Menghilangkan "Dinding Teks":** Game edukasi konvensional sering terlalu banyak teks aturan dan soal panjang yang membuat mahasiswa malas bermain.
* **Satu Aset, Dua Produk:** Gambar adegan HD buatan **Google Flow** dipakai ganda—versi berlabel untuk buku cetak B5 *Visual Dictionary*, dan versi polos (tanpa label) langsung menjadi arena permainan.
* **Inklusif untuk Non-Gamer:** Tidak membutuhkan kontrol navigasi rumit; mahasiswa cukup mengetuk 1 jari (*tap-to-shoot*) di layar HP masing-masing dan menikmati animasi hasilnya di proyektor.

---

## 2. Keselarasan dengan Rubrik Penilaian EAS
Setiap fitur di dalam game dipetakan langsung untuk mengamankan bobot penilaian resmi proyek EAS:

| Kriteria Penilaian | Bobot | Implementasi di Visual Sniper Live |
| :--- | :---: | :--- |
| **Vocabulary Accuracy** | 30% | Target kosakata bahasa Inggris akurat, dilengkapi pelafalan otomatis (*Web Speech API* `en-US`) dan pencocokan langsung ke objek visual nyata. |
| **Good Structure & Meaning** | 30% | Di akhir setiap ronde, muncul kartu *pop-up* bersih selama 3 detik berisi arti bahasa Indonesia dan **1 contoh kalimat berbahasa Inggris yang tepat secara tata bahasa**. |
| **Visual Clarity** | 20% | Menggunakan 1 gambar adegan HD bersih per tema (hasil Google Flow) tanpa label teks saat bermain, dengan kontras UI tinggi untuk proyektor kelas. |
| **Interactivity** | 10% | Permainan *real-time* serentak sekelas via QR Code (tanpa instal aplikasi/login), dilengkapi animasi tembakan pin, *Boss Raid / Tug-of-War*, dan efek suara. |
| **Presentation** | 10% | Dosen memegang kendali penuh di laptop/proyektor; di akhir sesi tampil Podium 3 Tercepat dan tombol ekspor rekap nilai keaktifan (CSV). |

---

## 3. Arsitektur 3 Layar (POV Sistem)

Platform ini terdiri dari tiga halaman web ringan dalam satu repositori:

### A. Layar Dosen / Proyektor (`/host`)
Berfungsi sebagai "panggung utama" yang dilihat seluruh kelas.
* **Lobi & Akses:** Dosen memilih 1 dari 7 tema kamus dan mode permainan, lalu sistem menampilkan **Kode Ruang 6 Digit** dan **QR Code besar** di proyektor. Daftar nama/avatar mahasiswa yang bergabung langsung bermunculan di lobi.
* **Panggung Utama (Canvas 2D):** Menampilkan gambar adegan HD tema secara penuh, bar status **Boss HP** atau **Tali Tarik Tambang (Tim Merah vs Biru)** di bagian atas, *timer* berjalan, dan tombol suara pelafalan.
* **Kontrol Penuh:** Tombol *Mulai Ronde*, *Jeda*, *Lanjut*, *Toggle BGM/SFX*, serta tombol **Ekspor Rekap CSV** di akhir permainan.

### B. Layar Mahasiswa / Kontroler HP (`/play`)
Berfungsi sebagai alat bidik yang ultra-ringan (*mobile-first*).
* **Masuk dalam 10 Detik:** Scan QR Code di proyektor → ketik **Nama & NIM** → klik **Gabung** (tanpa daftar akun, tanpa instal aplikasi).
* **Tampilan Bersih:** Saat ronde dimulai, layar HP hanya menampilkan gambar adegan HD yang sama persis dengan proyektor.
* **Aksi 1-Ketuk:** Mahasiswa langsung mengetuk (*tap*) objek yang dimaksud di layar HP. Setelah diketuk, muncul tanda bidikan dan status **"LOCKED IN! Lihat Proyektor 👀"** sehingga mahasiswa fokus melihat animasi di depan kelas.

### C. Alat Pemetaan Koordinat (`/editor` — Khusus Tim Developer)
Halaman bantu internal agar tim tidak perlu menebak koordinat X/Y secara manual:
1. Unggah gambar adegan HD dari Google Flow.
2. Klik dan tarik kotak (*bounding box*) di atas setiap benda yang ingin dijadikan target kosakata.
3. Isi *English Word*, *Indonesian Meaning*, dan *Example Sentence*.
4. Klik **Export JSON** — sistem otomatis menyimpan koordinat dalam format **persentase (0%–100%)** agar titik klik tetap 100% akurat di berbagai ukuran layar HP maupun proyektor.

---

## 4. Alur Permainan Inti (*Core Gameplay Loop*)

Setiap ronde berjalan cepat (sekitar 20 detik per kosakata) agar ritme kelas tetap seru dan tidak membosankan:

1. **Fase Prompt (2 Detik):**
   * Layar proyektor memunculkan 1 kata target besar (misal: **`SPEEDOMETER`**) disertai suara pelafalan otomatis (*Web Speech API*).
   * *(Opsional)* Di mode lanjutan, muncul kalimat rumpang singkat: *"Check your driving speed on the **`_______`**."*
2. **Fase Bidik (10–15 Detik):**
   * *Timer* berjalan mundur dengan detak halus.
   * Mahasiswa di HP masing-masing mencari benda tersebut di gambar dan langsung mengetuknya. Makin cepat mengetuk dengan benar, makin besar bonus poinnya.
3. **Fase Eksekusi & Animasi Proyektor (3–4 Detik):**
   * Begitu waktu habis (atau semua mahasiswa sudah mengunci jawaban), layar proyektor memutar animasi puncak:
   * **Hujan Pin:** Puluhan pin/panah warna-warni (bertuliskan inisial nama mahasiswa) terbang dari bawah layar dan menancap serentak ke titik yang mereka pilih di gambar.
   * **Jika Benar:** Area objek asli menyala emas, pin yang tepat sasaran meledak menjadi partikel kembang api + suara *cha-ching!*, lalu menembakkan proyektil energi ke *Boss* (atau menarik tali *Tug-of-War*).
   * **Jika Salah:** Pin yang meleset memantul keluar layar dengan efek suara *boing!* yang jenaka.
4. **Kartu Pembelajaran Singkat (3 Detik):**
   * Muncul kartu *pop-up* ringkas di proyektor & HP mahasiswa:
     * **Word:** Speedometer 🔊
     * **Arti:** Pengukur kecepatan
     * **Sentence:** *"The driver glanced at the speedometer to stay under the speed limit."*
5. **Podium Akhir:**
   * Setelah 10–15 ronde selesai, muncul animasi **Podium Top 3 Sniper** (Juara 1, 2, 3) atau perayaan Tim Pemenang beserta ringkasan kosakata yang paling banyak salah ditebak kelas.

---

## 5. Variasi Mode Permainan (Pilihan Dosen)

Untuk menjaga variasi saat presentasi atau pemakaian lintas pertemuan, dosen dapat memilih 3 mode utama:

1. **🐉 Mode Boss Raid (Co-op Satu Kelas):**
   * Seluruh mahasiswa bekerja sama mengalahkan "Boss Tema" (misal: *The Glitch Monster* di tema Technology). Setiap jawaban benar mengurangi HP Boss; jika HP Boss habis sebelum ronde selesai, satu kelas menang bersama.
2. **🚩 Mode Tug-of-War (Duel 2 Tim: Merah vs Biru):**
   * Sistem otomatis membagi mahasiswa ke Tim Merah dan Tim Biru secara seimbang. Jawaban benar menarik tali tambang ke arah tim masing-masing; *streak* tim memicu efek *Power-Up* tarik ganda (2x).
3. **🎯 Mode Classic Sniper (Individu):**
   * Setiap mahasiswa bersaing mengumpulkan skor tertinggi berdasarkan akurasi titik klik dan kecepatan respons.

**Opsi Modifikasi Tingkat Kesulitan (Toggle Dosen):**
* **Normal Mode:** Tampil kata Inggris + Suara pelafalan.
* **Listening Mode:** Teks disembunyikan (`🔊 ???`), mahasiswa menebak objek murni dari suara bahasa Inggris.
* **Context Mode:** Tampil kalimat rumpang singkat untuk melatih pemahaman konteks kalimat.

---

## 6. Desain Audio & *Game Juice* (Anti-Boring)

Seluruh efek suara dihasilkan secara prosedural menggunakan **Web Audio API** (tanpa perlu mengunduh file MP3 eksternal) agar instan dan hemat memori:

* **Lobby BGM:** Melodi *lo-fi / upbeat* lembut bervolume rendah (bisa di-*mute* terpisah dari SFX).
* **Countdown Tick:** Suara detak jam yang makin cepat di 3 detik terakhir (*3... 2... 1!*).
* **Lock-In Sound (HP):** Suara *click/pop* renyah saat mahasiswa mengetuk gambar.
* **Arrow Whoosh:** Suara desingan cepat saat hujan pin terbang ke proyektor.
* **Hit & Explosion:** Suara *cha-ching* / denting harmonis naik nada untuk tiap tembakan tepat sasaran.
* **Miss Boing:** Suara pantulan kartun lembut untuk pin yang meleset.
* **Screen Shake & Particles:** Layar proyektor bergetar tipis saat Boss terkena serangan besar atau tali tambang tertarik kuat, disertai ledakan partikel warna-warni.
* **Auto-Pronunciation:** Menggunakan `window.speechSynthesis` (`lang = 'en-US'`) untuk membacakan setiap kosakata secara jelas.

---

## 7. Strategi Aset Visual (Google Flow & Buku Cetak B5)

Mengikuti syarat proyek EAS (**minimal 7 tema, 15–20 kosakata per tema**), setiap tema cukup dibuatkan **1 gambar adegan utama beresolusi tinggi** menggunakan Google Flow:

### Rekomendasi 7 Tema Utama
1. **Nature:** *Mountain & Valley* (peak, glacier, cliff, waterfall, stream, pine tree, meadow, moss, pebble, dll.)
2. **Technology:** *Modern Computer Setup* (monitor, mechanical keyboard, webcam, microphone, router, headset, CPU tower, dll.)
3. **Workplace:** *Busy Office Room* (swivel chair, filing cabinet, printer, whiteboard, stapler, briefcase, desk phone, dll.)
4. **Food & Market:** *Supermarket Checkout* (cash register, shopping cart, frozen foods, paper bag, beverages, snacks, dll.)
5. **Transportation:** *Car Interior Dashboard* (steering wheel, speedometer, fuel gauge, rear view mirror, air vent, brake pedal, dll.)
6. **Recreation:** *Tennis / Sports Court* (net, baseline, scoreboard, umpire's chair, service box, racket, dll.)
7. **Housing:** *Cozy Kitchen & Dining* (toaster, kettle, stove, refrigerator, cutting board, apron, sink, dll.)

### Standar Optimasi Aset
* **Format:** Konversi hasil Google Flow ke **`.webp`** dengan resolusi **`1280 × 720 px`** (rasio 16:9 agar pas di proyektor dan layar HP *landscape/portrait*).
* **Ukuran File:** Target **< 250 KB per gambar tema** agar pemuatan di Wi-Fi kampus tetap instan dan total RAM per tab browser terjaga di bawah **40 MB**.

---

## 8. Arsitektur Teknis & Struktur Data JSON

### Tech Stack Ringan & Gratis (Rp 0)
* **Frontend:** HTML5, CSS3, Vanilla JavaScript + HTML5 Canvas 2D (tanpa *game engine* berat).
* **Hosting:** **Vercel** atau **Cloudflare Pages** (gratis, HTTPS otomatis).
* **Real-Time Sync:** **Supabase Realtime (Broadcast & Presence)** melalui WebSocket (`wss://`). Tidak perlu menyewa VPS atau membuat tabel database rumit—cukup membuat *channel* dinamis berdasarkan Kode Ruang 6 Digit (`room-XXXXXX`).

### Contoh Struktur Data (`data/themes.json`)
Koordinat *hotspot* disimpan dalam **persentase (0–100)** terhadap lebar dan tinggi gambar agar responsif di semua perangkat:

```json
{
  "id": "tech_setup",
  "title": "Technology: Computer Setup",
  "image": "assets/scenes/tech_setup.webp",
  "bossName": "The Glitch Bug",
  "bossHp": 1000,
  "items": [
    {
      "id": "keyboard",
      "word": "Keyboard",
      "indonesian": "Papan ketik",
      "sentence": "She typed the final report quickly on her mechanical keyboard.",
      "blankSentence": "She typed the final report quickly on her mechanical _______.",
      "hitbox": {
        "x": 38.5,
        "y": 64.0,
        "w": 24.0,
        "h": 11.5
      }
    },
    {
      "id": "webcam",
      "word": "Webcam",
      "indonesian": "Kamera web",
      "sentence": "Please turn on your webcam during the online presentation.",
      "blankSentence": "Please turn on your _______ during the online presentation.",
      "hitbox": {
        "x": 47.0,
        "y": 14.5,
        "w": 6.5,
        "h": 6.0
      }
    }
  ]
}
```

---

## 9. Alur Demo Presentasi (3 Menit di Depan Dosen)
1. **Tunjukkan Buku Cetak B5:** Perlihatkan 1 halaman tema (misal *Computer Setup*) lengkap dengan label kosakata dan contoh kalimat.
2. **Ajak Kelas Scan QR Code:** Tunjukkan QR Code di pojok halaman buku/slide presentasi yang mengarah ke `/play`, sementara laptop kelompok membuka `/host` di proyektor.
3. **Mainkan 3–5 Ronde Cepat (Mode Tug-of-War / Boss Raid):** Biarkan teman sekelas dan dosen ikut mengetuk layar HP masing-masing untuk melihat hujan pin, efek suara, dan kartu kalimat yang muncul di proyektor.
4. **Tutup dengan Podium & Ekspor CSV:** Tunjukkan hasil rekap keaktifan kelas sebagai bukti bahwa game ini benar-benar siap pakai untuk pembelajaran MKU.