<div align="center">

<a id="top"></a>

<img src="extension/icon-128.png" alt="Logo KuliahKu" width="120" />

<h1>KuliahKu</h1>

<h3>Semua deadline kuliah, satu dashboard lokal.</h3>

<p><strong>KuliahKu</strong> adalah dashboard tugas mahasiswa yang membaca deadline dari kalender Scalsa, lalu membantu memantau tugas yang belum dikerjakan, perlu konfirmasi, dan sudah terkirim dalam satu tampilan yang bersih.</p>

<p>
  <img src="https://img.shields.io/badge/React-Web_App-61DAFB?logo=react&amp;logoColor=black" alt="React Web App">
  <img src="https://img.shields.io/badge/Build-Vite-646CFF?logo=vite&amp;logoColor=white" alt="Build: Vite">
  <img src="https://img.shields.io/badge/Backend-Node.js-5FA04E?logo=node.js&amp;logoColor=white" alt="Backend: Node.js">
  <img src="https://img.shields.io/badge/Sync-Chrome_Extension-4285F4?logo=googlechrome&amp;logoColor=white" alt="Sync: Chrome Extension">
  <img src="https://img.shields.io/badge/Data-Local_First-8B5CF6" alt="Data: Local First">
  <img src="https://img.shields.io/badge/Status-Prototype-F59E0B" alt="Status: Prototype">
</p>

<p>
  <a href="#contents">Daftar Isi</a> ·
  <a href="#features">Fitur</a> ·
  <a href="#ui-showcase">Tampilan</a> ·
  <a href="#installation">Cara Menjalankan</a> ·
  <a href="#privacy">Privasi</a>
</p>

</div>

---

<a id="contents"></a>

## Daftar Isi

1. [Gambaran Umum](#overview)
2. [Fitur](#features)
3. [Tampilan Aplikasi](#ui-showcase)
4. [Teknologi](#technology-stack)
5. [Arsitektur](#architecture)
6. [Data dan Privasi](#privacy)
7. [Instalasi](#installation)
8. [Struktur Proyek](#project-structure)
9. [Keterbatasan](#limitations)
10. [Rencana Pengembangan](#roadmap)

---

<a id="overview"></a>

## Gambaran Umum

KuliahKu dibuat untuk menjawab pertanyaan sederhana: **tugas apa yang paling dekat deadline-nya, mana yang belum dikerjakan, dan mana yang sudah terkirim?**

Aplikasi membaca event deadline dari kalender Scalsa melalui ekstensi Chrome lokal. Hasilnya ditampilkan sebagai dashboard tugas dengan waktu `Asia/Jakarta` (WIB), status pengerjaan pribadi, dan status pengumpulan yang dapat ditandai sendiri.

KuliahKu berjalan lokal di komputer pengguna. Tidak ada server online, akun tambahan, atau penyimpanan password Scalsa. Calendar URL pribadi tetap berada di ekstensi Chrome, sedangkan status tugas, catatan, dan pengaturan disimpan lokal.

| Ringkasan | Keterangan |
| --- | --- |
| Jenis aplikasi | Dashboard tugas mahasiswa |
| Sumber deadline | Kalender Scalsa |
| Sinkronisasi | Ekstensi Chrome lokal + backend Node.js lokal |
| Framework | React |
| Build tool | Vite |
| Penyimpanan data | Browser dan folder lokal pengguna |
| Zona waktu | `Asia/Jakarta` (WIB) |
| Status | Prototype dalam pengembangan |

---

<a id="features"></a>

## Fitur

### Memantau tugas

| Fitur | Keterangan |
| --- | --- |
| Dashboard | Ringkasan tugas belum dikerjakan, perlu konfirmasi, sudah terkirim, dan deadline terdekat |
| Semua Tugas | Pencarian, tab status sederhana, dan filter lanjutan yang tertutup secara bawaan |
| Kalender Deadline | Tampilan bulan dan agenda berdasarkan deadline tugas |
| Detail Tugas | Deadline, sisa waktu, mata kuliah, status, catatan, prioritas, dan checklist |
| Tugas Manual | Menambah tugas yang tidak tersedia di kalender Scalsa |
| Impor `.ics` | Jalur cadangan untuk membaca file kalender secara lokal |

### Sinkronisasi Scalsa

| Fitur | Keterangan |
| --- | --- |
| Ekstensi Chrome | Mengambil kalender dari tab Scalsa biasa pengguna |
| Sinkronisasi Berkala | Memeriksa kalender saat aplikasi dibuka, manual, dan berkala selama Chrome aktif |
| Anti-Duplikat | Tugas dikenali dari UID kalender yang stabil |
| Perubahan dari Scalsa | Menampilkan tugas baru, deadline berubah, dan tugas yang hilang dari snapshot terbaru |
| Fokus Tugas | Event daftar hadir/absensi tidak ditampilkan sebagai tugas |

### Status pengumpulan

Kalender Scalsa membawa judul, mata kuliah, dan deadline, tetapi tidak membawa status sudah terkirim atau belum. KuliahKu membedakan dua hal tersebut:

- **Sudah dikerjakan** berarti tugas selesai menurut catatan pribadi pengguna.
- **Sudah terkirim** berarti tugas sudah dikumpulkan di Scalsa.
- Tugas yang melewati deadline dan belum dikonfirmasi ditandai **Perlu konfirmasi**, bukan langsung dianggap terlambat.
- Tombol **Sudah terkirim** dan **Belum terkirim** tersedia juga sebelum deadline.

### Notifikasi dan launcher

| Fitur | Keterangan |
| --- | --- |
| Pengingat Deadline | Notifikasi 3 hari, 1 hari, dan 6 jam sebelum deadline |
| Tugas Baru | Notifikasi gabungan saat sinkronisasi menemukan tugas baru atau deadline berubah |
| Launcher Windows | Membuka KuliahKu dari shortcut Desktop tanpa menyalakan server ganda |
| Tes Notifikasi | Memastikan notifikasi Chrome/Windows dapat muncul |

---

<a id="ui-showcase"></a>

## Tampilan Aplikasi

### Dashboard

<img src="docs/screenshots/dashboard.png" alt="Dashboard KuliahKu" width="100%" />

<p align="center"><em>Ringkasan status tugas, deadline terdekat, dan tugas yang selesai dikerjakan tetapi belum terkirim.</em></p>

### Semua Tugas

<img src="docs/screenshots/semua-tugas.png" alt="Halaman Semua Tugas KuliahKu" width="100%" />

<p align="center"><em>Pencarian, tab status sederhana, dan daftar tugas dari kalender Scalsa.</em></p>

### Detail dan Konfirmasi Pengumpulan

<img src="docs/screenshots/detail-tugas.png" alt="Detail tugas dan konfirmasi pengumpulan KuliahKu" width="100%" />

<p align="center"><em>Deadline dan status tugas dengan tombol Sudah terkirim atau Belum terkirim yang jelas.</em></p>

### Kalender Deadline

<img src="docs/screenshots/kalender.png" alt="Kalender deadline KuliahKu" width="100%" />

<p align="center"><em>Deadline tugas dalam tampilan kalender bulanan zona waktu Asia/Jakarta.</em></p>

### Koneksi Scalsa

<img src="docs/screenshots/koneksi-scalsa.png" alt="Halaman Koneksi Scalsa KuliahKu" width="100%" />

<p align="center"><em>Status koneksi, sinkronisasi ekstensi Chrome, impor file .ics, dan tugas manual.</em></p>

### Pengaturan Ekstensi Chrome

<img src="docs/screenshots/pengaturan-ekstensi.png" alt="Pengaturan ekstensi Chrome KuliahKu" width="100%" />

<p align="center"><em>Calendar URL dan kode pairing tersimpan lokal di ekstensi dan tidak ditampilkan kembali.</em></p>

### Popup Sinkronisasi Ekstensi

<p align="center">
  <img src="docs/screenshots/popup-ekstensi.png" alt="Popup ekstensi KuliahKu yang menunjukkan sinkronisasi berhasil" width="420" />
</p>

<p align="center"><em>Popup ekstensi menampilkan status sinkronisasi terakhir dan tombol sinkronisasi manual.</em></p>

---

<a id="technology-stack"></a>

## Teknologi

| Teknologi | Kegunaan |
| --- | --- |
| React | Antarmuka dashboard dan pengelolaan state |
| Vite | Development server dan build produksi |
| Node.js | Backend lokal, snapshot sinkronisasi, dan kode pairing |
| Chrome Extension Manifest V3 | Mengambil kalender dari tab Scalsa biasa dan menampilkan notifikasi |
| JavaScript | Parser iCalendar, logika sinkronisasi, dan aturan status tugas |
| CSS | Layout responsif dan tampilan aplikasi |
| `localStorage` | Status tugas, catatan, checklist, dan pengaturan frontend |

---

<a id="architecture"></a>

## Arsitektur

```mermaid
flowchart TB
    Scalsa["Tab Scalsa di Chrome biasa"] --> Extension["Ekstensi KuliahKu Scalsa Bridge"]
    Extension --> Backend["Backend lokal Node.js<br/>127.0.0.1:3001"]
    Backend --> Snapshot["Snapshot kalender lokal"]
    Snapshot --> Frontend["Frontend React<br/>127.0.0.1:5173"]
    Frontend --> Dashboard["Dashboard, Semua Tugas, Kalender"]
    Frontend --> Local["Status dan pengaturan lokal"]
    Frontend --> Schedule["Jadwal notifikasi"]
    Schedule --> Extension
    Extension --> Notification["Notifikasi Chrome/Windows"]
```

Alur sinkronisasinya:

1. Pengguna menyimpan Calendar URL Scalsa dan kode pairing di pengaturan ekstensi Chrome.
2. Ekstensi mengambil iCalendar dari dalam tab Scalsa biasa pengguna.
3. Isi kalender dikirim ke backend lokal KuliahKu dengan kode pairing.
4. Backend memvalidasi dan menyimpan snapshot secara lokal.
5. Frontend menggabungkan snapshot dengan status pribadi pengguna tanpa membuat duplikat dan tanpa menimpa catatan/checklist lokal.
6. Jadwal pengingat dikirim kembali ke ekstensi agar notifikasi tetap bekerja saat tab KuliahKu ditutup.

---

<a id="privacy"></a>

## Data dan Privasi

KuliahKu dirancang local-first:

| Jenis data | Penyimpanan |
| --- | --- |
| Calendar URL dan kode pairing | `chrome.storage.local` ekstensi |
| Snapshot kalender ternormalisasi | Folder lokal `.kuliahku-local/` |
| Status dikerjakan/terkirim | Browser pengguna |
| Catatan, prioritas, dan checklist | Browser pengguna |
| Jadwal dan riwayat notifikasi | `chrome.storage.local` ekstensi |

- Password Scalsa tidak diminta dan tidak disimpan.
- Calendar URL/token tidak dikirim ke frontend, log, atau repository.
- Backend hanya menerima koneksi lokal dan memeriksa Host, Origin, serta kode pairing.
- File `.env`, `.env.local`, `.kuliahku-local/`, file `.ics` pribadi, `node_modules/`, `dist/`, dan `.vscode/` tidak ikut repository.
- Contoh kalender di `examples/contoh-kalender-scalsa.ics` hanya berisi data contoh.

---

<a id="installation"></a>

## Instalasi

### Kebutuhan

- Windows dengan Google Chrome untuk launcher dan ekstensi
- Node.js dan npm
- Akun Scalsa dengan Calendar URL pribadi

### 1. Clone repository

```powershell
git clone https://github.com/aldi281212/kuliahku.git
Set-Location kuliahku
```

### 2. Install dependency

```powershell
npm.cmd install
```

### 3. Jalankan KuliahKu

```powershell
npm.cmd run dev
```

Buka:

- Frontend: `http://127.0.0.1:5173`
- Backend lokal: `http://127.0.0.1:3001`

### 4. Pasang ekstensi Chrome

1. Buka halaman **Koneksi Scalsa** di KuliahKu dan salin kode pairing.
2. Buka `chrome://extensions` di Chrome biasa.
3. Aktifkan **Developer mode**.
4. Klik **Load unpacked**, lalu pilih folder `extension` di dalam proyek ini.
5. Buka pengaturan ekstensi **KuliahKu Scalsa Bridge**.
6. Tempel Calendar URL pribadi Scalsa dan kode pairing, lalu simpan.
7. Klik **Sinkronkan sekarang** pada popup ekstensi atau tombol **Sinkronkan** di KuliahKu.

Calendar URL hanya ditempel di pengaturan ekstensi. Jangan menempelkannya ke chat, screenshot, frontend, atau repository.

### 5. Launcher Desktop Windows

Setelah dependency terpasang, shortcut Desktop dapat dibuat sekali:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\Pasang-Shortcut-KuliahKu.ps1
```

Setelah itu, KuliahKu dapat dibuka dari ikon **KuliahKu** di Desktop. Launcher memeriksa apakah frontend dan backend sudah berjalan, lalu membuka Dashboard tanpa membuat server ganda.

### Pengujian dan build

```powershell
npm.cmd test
npm.cmd run build
```

---

<a id="project-structure"></a>

## Struktur Proyek

```text
kuliahku/
├── docs/
│   └── screenshots/          # Screenshot README
├── examples/
│   └── contoh-kalender-scalsa.ics
├── extension/                # Ekstensi Chrome Manifest V3
│   ├── lib/                  # Sinkronisasi, tab Scalsa, dan notifikasi
│   ├── background.js
│   ├── content-bridge.js
│   ├── manifest.json
│   ├── options.html
│   ├── popup.html
│   └── scalsa-fetch.js
├── scripts/                  # Menjalankan dev server dan test
├── server/                   # Backend lokal Node.js
├── src/
│   ├── components/           # Dashboard, tugas, kalender, dan koneksi
│   ├── connectors/           # Parser dan normalizer kalender
│   ├── utils/                # Status, penyimpanan, dan notifikasi
│   ├── App.jsx
│   ├── main.jsx
│   └── styles.css
├── tests/                    # Test frontend, backend, ekstensi, dan notifikasi
├── Buka-KuliahKu.ps1         # Launcher Windows
├── Pasang-Shortcut-KuliahKu.ps1
├── KuliahKu.ico
├── index.html
├── package.json
└── README.md
```

---

<a id="limitations"></a>

## Keterbatasan

- KuliahKu saat ini ditujukan untuk Scalsa dan berjalan lokal, bukan aplikasi online multi-pengguna.
- Sinkronisasi berkala dan notifikasi memerlukan Chrome aktif; laptop tidur/mati dapat menunda pengingat.
- Kalender Scalsa tidak membawa status terkirim, nilai, atau feedback, sehingga status pengumpulan tetap ditandai manual.
- Tugas tanpa deadline, aktivitas yang masih disembunyikan dosen, dan event daftar hadir tidak ditampilkan sebagai tugas.
- Pergantian semester otomatis berdasarkan Calendar URL terbaru masih dalam pengembangan; versi prototype ini masih memakai label semester manual.
- Backup dan pemulihan data lokal belum tersedia.
- Belum ada akun pengguna dan sinkronisasi antarperangkat.

---

<a id="roadmap"></a>

## Rencana Pengembangan

- Semester otomatis mengikuti Calendar URL terbaru dan mengarsipkan kalender sebelumnya
- Backup dan pemulihan data lokal
- Panduan pemasangan yang lebih sederhana untuk pengguna baru
- Pengujian sinkronisasi dan notifikasi yang lebih lengkap
- Paket aplikasi Windows yang lebih mudah dipasang

---

<div align="center">

<p><strong>KuliahKu</strong> — Semua deadline kuliah, satu dashboard lokal.</p>

<p><a href="#top">Kembali ke atas ↑</a></p>

</div>
