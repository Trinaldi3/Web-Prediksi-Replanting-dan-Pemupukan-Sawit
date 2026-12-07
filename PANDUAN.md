# SPK Replanting dan Pemupukan Kelapa Sawit (Flask)

Aplikasi web untuk model Random Forest dari notebook Kelompok 5.

## Isi folder
```
sawit_spk/
├── app.py                      # server Flask: memuat model, menyediakan API
├── spk_utils.py                # fitur, skenario what-if, aturan keputusan (sama dengan notebook)
├── requirements.txt            # library yang dibutuhkan
├── model_rf.pkl                # <- DARI COLAB (belum ada, lihat langkah 1)
├── meta_model.json             # <- DARI COLAB
├── data/blok_terkini.csv       # <- DARI COLAB (untuk tab Prioritas blok)
├── templates/index.html        # kerangka halaman
├── templates/setup.html        # halaman bantuan bila model belum ada
├── static/css/style.css        # tampilan
├── static/js/app.js            # interaksi: form, grafik, tabel
└── colab_sel_3_9_ekspor.py     # sel tambahan untuk notebook (langkah 1)
```

## Langkah 1. Dari Colab
1. Jalankan notebook dari atas sampai selesai (Runtime > Run all).
2. Tambahkan sel baru di paling bawah, isi dengan isi `colab_sel_3_9_ekspor.py`, jalankan.
3. File `bahan_app.zip` terunduh. Ekstrak. Isinya: `model_rf.pkl`, `meta_model.json`, `blok_terkini.csv`, `requirements.txt`.

## Langkah 2. Tempatkan file di proyek
- `model_rf.pkl` dan `meta_model.json` -> folder utama (sejajar `app.py`)
- `blok_terkini.csv` -> folder `data/`
- `requirements.txt` -> timpa yang lama

## Langkah 3. VS Code
1. File > Open Folder > pilih `sawit_spk`.
2. Pasang ekstensi Python (Microsoft) bila belum.
3. Terminal > New Terminal, lalu:
   ```
   python -m venv .venv
   .venv\Scripts\activate          (Windows)   |   source .venv/bin/activate   (Mac/Linux)
   pip install -r requirements.txt
   python app.py
   ```
   Bila Windows menolak `activate`, jalankan sekali: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.
4. Ctrl + klik `http://127.0.0.1:5000`.
5. Hentikan server dengan Ctrl + C di terminal.

## Masalah umum
| Gejala | Penyebab / solusi |
|---|---|
| Halaman "file model belum ada" | `model_rf.pkl` / `meta_model.json` belum di folder utama |
| Banner kuning "Versi scikit-learn berbeda" | `pip install -r requirements.txt` memakai versi Colab |
| `ModuleNotFoundError` | venv belum aktif atau pip install belum dijalankan |
| Tab Prioritas kosong | `data/blok_terkini.csv` belum ada |
| `python` tidak dikenali | coba `py app.py` (Windows) atau `python3 app.py` |
| Port 5000 dipakai | ubah `port=5000` di baris terakhir `app.py` |

## Cara kerja singkat
Browser -> `static/js/app.js` mengirim isian ke `POST /api/analisis` -> `app.py` memvalidasi,
memanggil `spk_utils.analisis()` (model.predict + skenario hara dan umur) -> hasil JSON -> JS menggambar kartu dan grafik.
Periode "Rata-rata 12 bulan" memprediksi 12 bulan lalu merata-ratakannya (sama dengan tabel 3.7 di notebook).
