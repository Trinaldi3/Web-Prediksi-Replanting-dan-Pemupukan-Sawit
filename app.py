"""
app.py : aplikasi web SPK Replanting & Pemupukan Kelapa Sawit

Alur singkat (baca dari atas ke bawah):
  1. Saat dijalankan, aplikasi memuat model_rf.pkl dan meta_model.json (hasil Colab).
  2. Browser membuka halaman "/" (index.html). Halaman itu memanggil API di bawah via fetch():
        GET  /api/meta      -> pengaturan model (fitur, nilai acuan hara, metrik, dst.)
        POST /api/analisis  -> prediksi + skenario what-if + keputusan untuk satu blok
        GET  /api/blok      -> tabel prioritas semua blok (dari data/blok_terkini.csv)
  3. Semua aturan keputusan ada di spk_utils.py (sama persis dengan notebook).
"""
import json
import math
import os
import pickle
import warnings
from pathlib import Path

import numpy as np
import pandas as pd
from flask import Flask, jsonify, render_template, request

import spk_utils as su

BASE = Path(__file__).resolve().parent
app = Flask(__name__)

# --------------------------------------------------------------------------
# 1. Memuat model dan meta
# --------------------------------------------------------------------------
FILE_WAJIB = ["model_rf.pkl", "meta_model.json"]
FILE_BLOK = BASE / "data" / "blok_terkini.csv"

MODEL = None
META = None
PERINGATAN_VERSI = []
FILE_HILANG = [f for f in FILE_WAJIB if not (BASE / f).exists()]

if not FILE_HILANG:
    # Jika versi scikit-learn lokal berbeda dari Colab, sklearn mengeluarkan warning.
    # Warning itu kita tangkap dan tampilkan di halaman supaya tidak terlewat.
    with warnings.catch_warnings(record=True) as tangkapan:
        warnings.simplefilter("always")
        with open(BASE / "model_rf.pkl", "rb") as f:
            MODEL = pickle.load(f)
    PERINGATAN_VERSI = [str(w.message) for w in tangkapan if "version" in str(w.message).lower()]
    with open(BASE / "meta_model.json", encoding="utf-8") as f:
        META = json.load(f)

NAMA_BULAN = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli",
              "Agustus", "September", "Oktober", "November", "Desember"]

REKOMENDASI = {
    "Pantau replanting": "Umur sudah melewati ambang dan hasil diperkirakan jauh di bawah blok berumur prima. Masukkan ke perencanaan replanting.",
    "Evaluasi pemupukan": "Model memperkirakan hasil naik bila hara daun mencapai nilai acuan. Tinjau program pemupukan blok ini.",
    "Waspada (fase menurun)": "Blok memasuki fase menurun. Pantau tren hasil dan mulai siapkan perencanaan.",
    "Selidiki faktor lain": "Hasil aktual berada di bawah prediksi model tanpa penyebab umur atau hara yang jelas. Periksa faktor lapangan lain.",
    "Normal / pantau": "Tidak ada sinyal kuat. Lanjutkan pemantauan rutin.",
}
KELAS = {"Pantau replanting": "replanting", "Evaluasi pemupukan": "pupuk", "Waspada (fase menurun)": "waspada",
         "Selidiki faktor lain": "lain", "Normal / pantau": "normal"}


# --------------------------------------------------------------------------
# 2. Fungsi bantu
# --------------------------------------------------------------------------
def idr(x, d=3):
    """Format angka gaya Indonesia (koma desimal)."""
    return f"{x:.{d}f}".replace(".", ",")


def fase_umur(umur):
    """Fase umur, sama dengan pemotongan bins di notebook: (-1,8], (8,15], (15,ambang], (ambang,100]."""
    if umur <= 8:
        return "TM Muda"
    if umur <= 15:
        return "TM Prima"
    if umur <= META["ambang_replanting"]:
        return "TM Menurun"
    return "TM Tua"


# batas kewajaran input (di luar batas ini input ditolak; di luar rentang data latih hanya diberi peringatan)
BATAS = {
    "umur": (0, 60, "Umur tanaman"), "area": (0.1, 500, "Luas blok"), "kerapatan": (1, 300, "Kerapatan pohon"),
    "n": (0, 10, "N daun"), "p": (0, 2, "P daun"), "k": (0, 10, "K daun"),
    "ca": (0, 10, "Ca daun"), "mg": (0, 10, "Mg daun"), "tahun": (1990, 2100, "Tahun"), "aktual": (0, 10, "Produktivitas aktual"),
}


def ke_angka(nilai):
    if nilai is None or (isinstance(nilai, str) and not nilai.strip()):
        return None
    if isinstance(nilai, str):
        nilai = nilai.strip().replace(",", ".")
    try:
        x = float(nilai)
    except (TypeError, ValueError):
        return None
    return x if math.isfinite(x) else None


def validasi(data):
    """Kembalikan (baris_untuk_model, aktual, bulan, error). error = dict {nama_isian: pesan}."""
    error, angka = {}, {}
    wajib = ["umur", "area", "kerapatan", "n", "p", "k", "ca", "mg"] + (["tahun"] if META["pakai_year"] else [])
    for nama in wajib + ["aktual"]:
        x = ke_angka(data.get(nama))
        if x is None:
            if nama in wajib:
                error[nama] = "Wajib diisi dengan angka."
            continue
        lo, hi, label = BATAS[nama]
        if not (lo <= x <= hi):
            error[nama] = f"{label} harus antara {lo:g} dan {hi:g}."
        angka[nama] = x

    bibit = data.get("bibit")
    if bibit not in META["bibit_pilihan"]:
        error["bibit"] = "Pilih salah satu jenis bibit."
    try:
        bulan = int(data.get("bulan", 0))
        if not 0 <= bulan <= 12:
            raise ValueError
    except (TypeError, ValueError):
        error["bulan"] = "Bulan tidak valid."
        bulan = 0
    if error:
        return None, None, None, error

    baris = {"Umur_Tanaman": angka["umur"], "Area_Ha": angka["area"], "Kerapatan_Pohon_Ha": angka["kerapatan"],
             "N_pct": angka["n"], "P_pct": angka["p"], "K_pct": angka["k"], "Ca_pct": angka["ca"], "Mg_pct": angka["mg"],
             "Year": angka["tahun"] if META["pakai_year"] else META["tahun_maks"], "Seed_Type": bibit}
    return baris, angka.get("aktual"), bulan, None


def peringatan_rentang(baris):
    """Peringatan jika input di luar rentang data latih (model tidak andal di sana)."""
    teks = []
    label = {"Umur_Tanaman": "Umur", "Area_Ha": "Luas", "Kerapatan_Pohon_Ha": "Kerapatan", "Year": "Tahun"}
    for c, (lo, hi) in META["rentang_input"].items():
        if c == "Year" and (not META["pakai_year"] or baris[c] > META["tahun_maks"]):
            continue      # tahun di atas data punya peringatan khusus di bawah
        v = baris[c]
        if v < lo or v > hi:
            nama = label.get(c, c.replace("_pct", ""))
            teks.append(f"{nama} = {v:g} berada di luar rentang data latih ({lo:g} sampai {hi:g}), prediksi kurang andal.")
    if META["pakai_year"] and baris["Year"] > META["tahun_maks"]:
        teks.append(f"Model belajar dari tahun {META['tahun_min']} sampai {META['tahun_maks']} dan tidak bisa memperkirakan tahun "
                    f"setelahnya: tahun {baris['Year']:g} diperlakukan sama seperti {META['tahun_maks']}.")
    return teks


def jalankan(baris, bulan_list):
    """Prediksi satu blok untuk satu atau beberapa bulan, lalu dirata-ratakan menjadi satu baris."""
    df = pd.DataFrame([{**baris, "Month_Number": b} for b in bulan_list])
    h = su.analisis(df, MODEL, META)
    satu = {k: float(h[k].mean()) for k in ["Prediksi", "Gain_Pupuk", "Gain_Umur", "Harapan_Umur"]}
    satu["Umur_Tanaman"] = baris["Umur_Tanaman"]
    for hara in META["hara"]:
        satu[hara] = baris[hara]
    return satu


def hitung_kurva(baris, bulan_list):
    """Kurva prediksi model terhadap umur (rentang umur data latih), dengan dan tanpa hara dinaikkan ke acuan."""
    lo, hi = META["rentang_input"]["Umur_Tanaman"]
    umur = list(range(int(math.ceil(lo)), int(math.floor(hi)) + 1))
    baris_df = [{**baris, "Umur_Tanaman": u, "Month_Number": b} for u in umur for b in bulan_list]
    df = pd.DataFrame(baris_df)
    X = su.bangun_fitur(df, META)
    dasar = MODEL.predict(X)
    X1 = X.copy()
    for h in META["hara"]:
        X1[h] = np.maximum(X1[h], META["acuan"][h])
    acuan = MODEL.predict(X1)
    n = len(bulan_list)
    rata = lambda v: np.asarray(v).reshape(len(umur), n).mean(axis=1)

    ref_u = np.array(sorted(int(k) for k in META["harapan_umur"]))
    ref_v = np.array([META["harapan_umur"][str(k)] for k in ref_u])
    return {"umur": umur,
            "dasar": [round(float(v), 4) for v in rata(dasar)],
            "jika_hara_acuan": [round(float(v), 4) for v in rata(acuan)],
            "harapan": [round(float(v), 4) for v in np.interp(umur, ref_u, ref_v)]}


def susun_alasan(baris, r, fase, aktual, selisih):
    """Kalimat penjelas: dari angka mana keputusan itu muncul."""
    a = [f"Umur {baris['Umur_Tanaman']:g} tahun, termasuk fase {fase}."]
    beda = r["Prediksi"] - r["Harapan_Umur"]
    a.append(f"Prediksi model {idr(r['Prediksi'])} t/ha/bulan, {idr(abs(beda))} "
             f"{'di atas' if beda >= 0 else 'di bawah'} rata-rata blok seumur ({idr(r['Harapan_Umur'])}).")
    kurang = [h.replace("_pct", "") for h in META["hara"] if baris[h] < META["acuan"][h]]
    if kurang:
        a.append(f"Hara di bawah acuan: {', '.join(kurang)}. Bila semuanya dinaikkan ke acuan, model memperkirakan "
                 f"{'naik' if r['Gain_Pupuk'] >= 0 else 'turun'} {idr(abs(r['Gain_Pupuk']))} t/ha/bulan.")
    else:
        a.append("Semua hara daun sudah berada di atas nilai acuan.")
    if r["Gain_Umur"] > 0:
        a.append(f"Seandainya berumur prima ({META['umur_prima']} tahun), model memperkirakan hasil naik {idr(r['Gain_Umur'])} t/ha/bulan.")
    if aktual is not None:
        a.append(f"Hasil aktual {idr(aktual)} t/ha/bulan, {idr(abs(selisih))} {'di atas' if selisih >= 0 else 'di bawah'} prediksi.")
    else:
        a.append("Isi produktivitas aktual untuk menguji aturan 'Selidiki faktor lain' (membandingkan aktual dengan prediksi).")
    return a


# --------------------------------------------------------------------------
# 3. Rute
# --------------------------------------------------------------------------
@app.route("/")
def index():
    if FILE_HILANG:
        return render_template("setup.html", hilang=FILE_HILANG), 503
    return render_template("index.html")


@app.route("/api/meta")
def api_meta():
    if META is None:
        return jsonify(error="Model belum dimuat."), 503
    isi = {k: v for k, v in META.items() if k != "harapan_umur"}
    isi["nama_bulan"] = NAMA_BULAN
    isi["peringatan_versi"] = PERINGATAN_VERSI
    isi["rekomendasi"] = REKOMENDASI
    isi["kelas"] = KELAS
    return jsonify(isi)


@app.route("/api/blok")
def api_blok():
    if not FILE_BLOK.exists():
        return jsonify(ada=False, blok=[])
    tabel = pd.read_csv(FILE_BLOK)
    return jsonify(ada=True, tahun=META["tahun_maks"], blok=json.loads(tabel.to_json(orient="records")))


@app.route("/api/analisis", methods=["POST"])
def api_analisis():
    if META is None:
        return jsonify(error="Model belum dimuat."), 503
    data = request.get_json(silent=True) or {}
    baris, aktual, bulan, error = validasi(data)
    if error:
        return jsonify(error="Input tidak valid", detail=error), 400

    bulan_list = list(range(1, 13)) if bulan == 0 else [bulan]
    r = jalankan(baris, bulan_list)

    selisih = (aktual - r["Prediksi"]) if aktual is not None else None
    tabel = pd.DataFrame([r])
    if selisih is not None:
        tabel["Selisih"] = selisih
    label = str(su.putuskan(tabel, META)[0])
    fase = fase_umur(baris["Umur_Tanaman"])

    hara = []
    for h in META["hara"]:
        acuan = META["acuan"][h]
        hara.append({"kode": h.replace("_pct", ""), "nilai": baris[h], "acuan": acuan,
                     "rasio": round(baris[h] / acuan, 3), "status": "kurang" if baris[h] < acuan else "cukup"})

    return jsonify(
        prediksi=round(r["Prediksi"], 4), harapan=round(r["Harapan_Umur"], 4),
        gain_pupuk=round(r["Gain_Pupuk"], 4), gain_umur=round(r["Gain_Umur"], 4),
        label=label, kelas=KELAS[label], rekomendasi=REKOMENDASI[label], fase=fase,
        alasan=susun_alasan(baris, r, fase, aktual, selisih), peringatan=peringatan_rentang(baris),
        hara=hara, aktual=None if aktual is None else {"nilai": aktual, "selisih": round(selisih, 4)},
        kurva=hitung_kurva(baris, bulan_list), umur_sekarang=baris["Umur_Tanaman"],
        periode="rata-rata 12 bulan" if bulan == 0 else NAMA_BULAN[bulan - 1],
    )


if __name__ == "__main__":
    # debug hanya untuk belajar/pengembangan. Matikan (FLASK_DEBUG=0) jika dipakai selain di laptop sendiri.
    app.run(host="127.0.0.1", port=5000, debug=os.environ.get("FLASK_DEBUG", "1") == "1")
