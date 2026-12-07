"""
spk_utils.py
Fungsi bersama antara notebook (Colab) dan aplikasi Flask.
Aturan keputusan SPK ditulis di SATU tempat ini supaya hasil di notebook
dan hasil di website pasti sama.
"""
import numpy as np
import pandas as pd

KOLOM_MENTAH = ["Umur_Tanaman", "Area_Ha", "Kerapatan_Pohon_Ha", "N_pct", "P_pct", "K_pct", "Ca_pct", "Mg_pct",
                "Year", "Month_Number", "Seed_Type"]
KOLOM_ANGKA = ["Umur_Tanaman", "Area_Ha", "Kerapatan_Pohon_Ha", "N_pct", "P_pct", "K_pct", "Ca_pct", "Mg_pct", "Year"]


def bangun_fitur(df, meta):
    """Ubah kolom mentah menjadi fitur model: sin/cos bulan dan one-hot bibit, urutan sesuai meta['fitur']."""
    X = pd.DataFrame(index=df.index)
    for c in KOLOM_ANGKA:
        if c in df.columns:
            X[c] = df[c].astype(float)
    sudut = 2 * np.pi * (df["Month_Number"].astype(float) - 1) / 12
    X["Bulan_sin"], X["Bulan_cos"] = np.sin(sudut), np.cos(sudut)
    bibit = df["Seed_Type"].astype(str).str.replace("/", "_", regex=False)
    for k in meta["kolom_bibit"]:
        X[k] = ("Bibit_" + bibit == k).astype(int)
    return X.reindex(columns=meta["fitur"])


def analisis(df, model, meta):
    """Prediksi produktivitas dan dua skenario what-if (pemupukan dan umur)."""
    df = df.copy()
    if "Year" not in df.columns:
        df["Year"] = meta["tahun_maks"]
    X = bangun_fitur(df, meta)
    out = df.copy()
    out["Prediksi"] = model.predict(X)

    X1 = X.copy()                                   # skenario 1: hara dinaikkan sampai acuan
    for h in meta["hara"]:
        if h in X1.columns:
            X1[h] = np.maximum(X1[h], meta["acuan"][h])
    out["Gain_Pupuk"] = model.predict(X1) - out["Prediksi"]

    X2 = X.copy()                                   # skenario 2: umur diganti umur prima
    X2["Umur_Tanaman"] = meta["umur_prima"]
    out["Gain_Umur"] = np.where(df["Umur_Tanaman"] > meta["umur_prima"], model.predict(X2) - out["Prediksi"], 0.0)

    umur_ref = np.array(sorted(int(k) for k in meta["harapan_umur"]))
    nilai_ref = np.array([meta["harapan_umur"][str(k)] for k in umur_ref])
    out["Harapan_Umur"] = np.interp(df["Umur_Tanaman"].astype(float), umur_ref, nilai_ref)
    return out


def hara_kurang(tbl, meta):
    """Daftar hara yang berada di bawah nilai acuan, per baris."""
    def f(r):
        daftar = [h.replace("_pct", "") for h in meta["hara"] if r[h] < meta["acuan"][h]]
        return ", ".join(daftar) if daftar else "-"
    return tbl.apply(f, axis=1)


def putuskan(tbl, meta, kolom_selisih="Selisih"):
    """Aturan keputusan. Butuh kolom Umur_Tanaman, Gain_Pupuk, Gain_Umur (dan Selisih jika ada)."""
    umur = tbl["Umur_Tanaman"]
    selisih = tbl[kolom_selisih] if kolom_selisih in tbl.columns else pd.Series(0.0, index=tbl.index)
    syarat = [
        (umur > meta["ambang_replanting"]) & (tbl["Gain_Umur"] >= meta["tol_gain"]),
        tbl["Gain_Pupuk"] >= meta["tol_gain"],
        (umur >= meta["umur_menurun"]) & (tbl["Gain_Umur"] >= meta["tol_gain"]),
        selisih < -meta["tol_residual"],
    ]
    label = ["Pantau replanting", "Evaluasi pemupukan", "Waspada (fase menurun)", "Selidiki faktor lain"]
    return np.select(syarat, label, default="Normal / pantau")
