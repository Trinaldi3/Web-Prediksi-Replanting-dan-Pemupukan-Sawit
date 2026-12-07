# 3.9 Ekspor bahan untuk aplikasi Flask: model, meta, tabel blok terkini, dan requirements
import shutil, sklearn
KELUAR = "bahan_app"
os.makedirs(KELUAR, exist_ok=True)

# (a) tabel blok terkini = karakteristik tetap tiap blok + hasil analisis SPK dari sel 3.7
karakter = (data[data["Year"] == tahun_akhir].groupby("Block_ID")
            .agg(Kelompok_Panen=("Kelompok_Panen", "first"), Umur_Tanaman=("Umur_Tanaman", "max"),
                 Area_Ha=("Area_Ha", "first"), Kerapatan_Pohon_Ha=("Kerapatan_Pohon_Ha", "first"),
                 Seed_Type=("Seed_Type", "first"), Aktual=(TARGET, "mean")))
hasil = spk[["Prediksi", "Harapan_Umur", "Selisih", "Gain_Umur", "Gain_Pupuk",
             "Penurunan_dari_puncak_%", "Hara_di_bawah_acuan", "Keputusan"] + HARA]
blok = karakter.join(hasil.rename(columns={"Penurunan_dari_puncak_%": "Penurunan_Puncak"}))
blok.round(4).reset_index().to_csv(f"{KELUAR}/blok_terkini.csv", index=False)

# (b) model dan meta (dibuat di sel 3.6 dan 3.7)
for f in ["model_rf.pkl", "meta_model.json"]:
    shutil.copy(f, f"{KELUAR}/{f}")

# (c) requirements: versi scikit-learn dikunci sama dengan Colab supaya pickle terbaca benar
with open(f"{KELUAR}/requirements.txt", "w") as f:
    f.write("\n".join(["flask", "numpy", "pandas", f"scikit-learn=={sklearn.__version__}"]) + "\n")

shutil.make_archive(KELUAR, "zip", KELUAR)
print(f"scikit-learn di Colab: {sklearn.__version__} | blok di tabel: {len(blok)}")
for r, _, fs in os.walk(KELUAR):
    for f in fs: print(f"  {os.path.join(r, f):<35}{os.path.getsize(os.path.join(r, f)) / 1e6:.2f} MB")
try:
    from google.colab import files
    files.download(f"{KELUAR}.zip")
except ImportError:
    print("Bukan di Colab: ambil bahan_app.zip dari folder kerja.")
