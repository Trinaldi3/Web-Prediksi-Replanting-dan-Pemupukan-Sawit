/* ==========================================================================
   app.js : logika halaman SPK Sawit (tanpa library tambahan)
   Urutan isi file:
     1) Alat bantu kecil         5) Grafik SVG
     2) Memulai aplikasi (boot)  6) Tab Prioritas blok
     3) Formulir                 7) Tab Tentang model
     4) Memanggil API + hasil    8) Perpindahan tab
   ========================================================================== */
"use strict";

/* ---------- 1) Alat bantu kecil ---------- */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (t) => String(t ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// angka -> teks gaya Indonesia (koma desimal)
const fmt = (v, d = 3) => (v == null || Number.isNaN(+v)) ? "-" : (+v).toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
// angka bertanda: +0,120 atau −0,050
const sgn = (v, d = 3) => (v > 0 ? "+" : v < 0 ? "−" : "") + fmt(Math.abs(v), d);
// teks isian -> angka (menerima koma desimal); kosong -> null
const parse = (t) => {
  const s = String(t ?? "").trim().replace(",", ".");
  if (s === "") return null;
  const x = Number(s);
  return Number.isFinite(x) ? x : NaN;
};
const tampil = (v, d = 3) => String(+Number(v).toFixed(d)).replace(".", ",");   // untuk isi kotak input
const cls = (v) => (v > 0.0005 ? "pos" : v < -0.0005 ? "neg" : "zero");

let META = null;        // pengaturan model dari /api/meta
let BLOK = [];          // data blok dari /api/blok
let reqId = 0;          // penanda permintaan terbaru (mencegah hasil lama menimpa hasil baru)
let timer = null;       // timer debounce

/* ---------- 2) Memulai aplikasi ---------- */
async function boot() {
  try {
    const r = await fetch("/api/meta");
    if (!r.ok) throw new Error("meta");
    META = await r.json();
  } catch (e) {
    $("#hasil").innerHTML = '<div class="placeholder">Tidak dapat memuat pengaturan model. Pastikan server Flask masih berjalan.</div>';
    return;
  }
  if (META.peringatan_versi.length) {
    const b = $("#banner");
    b.hidden = false;
    b.innerHTML = "<strong>Versi scikit-learn berbeda.</strong> Model disimpan dengan versi lain, sehingga prediksi bisa keliru. " +
      "Pasang versi yang sama dengan <code>pip install -r requirements.txt</code>.";
  }
  bangunForm();
  renderModel();
  muatDaftarBlok();
  jalurTab();
  analisis();
}

async function muatDaftarBlok() {
  try {
    const j = await (await fetch("/api/blok")).json();
    BLOK = j.blok || [];
    renderPrioritas(j);
    const sel = $("#pilih-blok");
    if (BLOK.length) {
      sel.disabled = false;
      sel.innerHTML = '<option value="">Muat dari blok terkini…</option>' +
        [...BLOK].sort((a, b) => a.Block_ID.localeCompare(b.Block_ID)).map((b) => `<option value="${esc(b.Block_ID)}">${esc(b.Block_ID)} · ${tampil(b.Umur_Tanaman, 0)} th</option>`).join("");
    }
  } catch (e) { /* tabel blok bersifat opsional */ }
}

/* ---------- 3) Formulir ---------- */
const NAMA_HARA = { N: "Nitrogen", P: "Fosfor", K: "Kalium", Ca: "Kalsium", Mg: "Magnesium" };
let DEFAULT = {};

function bangunForm() {
  // jenis bibit: radio bergaya segmented
  $("#seg-bibit").innerHTML = META.bibit_pilihan.map((b, i) =>
    `<input type="radio" name="bibit" id="bibit-${i}" value="${esc(b)}"><label for="bibit-${i}">${esc(b)}</label>`).join("");

  // periode: 0 = rata-rata 12 bulan
  $("#in-bulan").innerHTML = '<option value="0">Rata-rata 12 bulan</option>' +
    META.nama_bulan.map((n, i) => `<option value="${i + 1}">${n}</option>`).join("");

  // hara daun: satu baris untuk tiap unsur, slider + kotak angka + penanda nilai acuan
  $("#hara-wrap").innerHTML = META.hara.map((h) => {
    const kode = h.replace("_pct", ""), id = kode.toLowerCase();
    const [lo, hi] = META.rentang_input[h], acuan = META.acuan[h];
    const smin = Math.max(0, +(lo * 0.8).toFixed(3)), smax = +(hi * 1.2).toFixed(3);
    const step = acuan < 0.3 ? 0.001 : 0.01;
    const posAcuan = ((acuan - smin) / (smax - smin)) * 100;
    return `<div class="hara" data-h="${h}">
      <div class="hara-head">
        <label for="in-${id}">${kode} <small>${NAMA_HARA[kode] || ""}</small></label>
        <span class="chip" id="chip-${id}">-</span>
        <input type="text" inputmode="decimal" id="in-${id}" name="${id}" class="num">
      </div>
      <div class="slider">
        <input type="range" id="rg-${id}" min="${smin}" max="${smax}" step="${step}" aria-label="Slider ${kode}">
        <i class="tick" style="left:calc(9px + (100% - 18px) * ${(posAcuan / 100).toFixed(4)} - 1px)" title="Acuan ${fmt(acuan, 2)}"></i>
      </div>
      <p class="err" data-err="${id}"></p>
    </div>`;
  }).join("");

  // sinkronkan slider dan kotak angka
  sambung("umur", 0);
  META.hara.forEach((h) => sambung(h.replace("_pct", "").toLowerCase(), 3));
  ["area", "kerapatan", "tahun", "aktual"].forEach((id) => $("#in-" + id).addEventListener("input", angkaBerubah));
  $("#in-bulan").addEventListener("change", angkaBerubah);
  $("#seg-bibit").addEventListener("change", angkaBerubah);
  $("#field-tahun").hidden = !META.pakai_year;

  $("#form").addEventListener("submit", (e) => {
    e.preventDefault();
    analisis();
    if (window.innerWidth <= 960) $("#hasil").scrollIntoView({ behavior: "smooth", block: "start" });   // di HP hasil ada di bawah formulir
  });
  $("#btn-reset").addEventListener("click", () => { isiForm(DEFAULT); analisis(); });
  $("#pilih-blok").addEventListener("change", (e) => {
    const b = BLOK.find((x) => x.Block_ID === e.target.value);
    if (b) muatBlok(b, false);
  });

  // nilai awal: hara = nilai acuan, umur 10 th, bibit pertama
  DEFAULT = {
    umur: 10, area: 22, kerapatan: 118, bibit: META.bibit_pilihan.includes("PPKS/Sofc") ? "PPKS/Sofc" : META.bibit_pilihan[0],
    bulan: 0, tahun: META.tahun_maks, aktual: "",
    ...Object.fromEntries(META.hara.map((h) => [h.replace("_pct", "").toLowerCase(), META.acuan[h]])),
  };
  isiForm(DEFAULT);
}

// menyambungkan slider (rg-xxx) dengan kotak angka (in-xxx)
function sambung(id, desimal) {
  const rg = $("#rg-" + id), tx = $("#in-" + id);
  rg.addEventListener("input", () => { tx.value = tampil(rg.value, desimal); angkaBerubah(); });
  tx.addEventListener("input", () => { const v = parse(tx.value); if (v != null && !Number.isNaN(v)) rg.value = v; angkaBerubah(); });
}

function isiForm(v) {
  const set = (id, val, d) => { const tx = $("#in-" + id), rg = $("#rg-" + id); tx.value = val === "" || val == null ? "" : tampil(val, d); if (rg && val !== "") rg.value = val; };
  set("umur", v.umur, 0);
  ["area", "kerapatan"].forEach((k) => set(k, v[k], 2));
  META.hara.forEach((h) => { const id = h.replace("_pct", "").toLowerCase(); set(id, v[id], 3); });
  set("tahun", v.tahun, 0);
  set("aktual", v.aktual, 3);
  $("#in-bulan").value = String(v.bulan);
  $$("#seg-bibit input").forEach((r) => (r.checked = r.value === v.bibit));
  hapusError();
  perbaruiChip();
}

function ambil() {
  const bibit = $("#seg-bibit input:checked");
  const out = {
    umur: parse($("#in-umur").value), area: parse($("#in-area").value), kerapatan: parse($("#in-kerapatan").value),
    bibit: bibit ? bibit.value : null, bulan: Number($("#in-bulan").value),
    tahun: META.pakai_year ? parse($("#in-tahun").value) : null, aktual: parse($("#in-aktual").value),
  };
  META.hara.forEach((h) => { const id = h.replace("_pct", "").toLowerCase(); out[id] = parse($("#in-" + id).value); });
  Object.keys(out).forEach((k) => { if (typeof out[k] === "number" && Number.isNaN(out[k])) out[k] = null; });
  return out;
}

function faseUmur(u) {
  if (u <= 8) return "TM Muda";
  if (u <= 15) return "TM Prima";
  if (u <= META.ambang_replanting) return "TM Menurun";
  return "TM Tua";
}

// chip fase umur + chip status tiap hara (cepat, tanpa menunggu server)
function perbaruiChip() {
  const u = parse($("#in-umur").value), chip = $("#chip-fase");
  if (u == null || Number.isNaN(u)) { chip.textContent = "-"; chip.className = "chip"; }
  else {
    const f = faseUmur(u);
    chip.textContent = f;
    chip.className = "chip " + ({ "TM Prima": "ok", "TM Menurun": "low", "TM Tua": "tua" }[f] || "");
  }
  META.hara.forEach((h) => {
    const id = h.replace("_pct", "").toLowerCase(), v = parse($("#in-" + id).value), c = $("#chip-" + id);
    if (v == null || Number.isNaN(v)) { c.textContent = "-"; c.className = "chip"; return; }
    const ok = v >= META.acuan[h];
    c.textContent = ok ? "Cukup" : "Di bawah acuan";
    c.className = "chip " + (ok ? "ok" : "low");
  });
}

function angkaBerubah() {
  perbaruiChip();
  clearTimeout(timer);
  timer = setTimeout(analisis, 300);    // tunggu 0,3 detik setelah pengguna berhenti mengetik/menggeser
}

function hapusError() {
  $$("input.invalid").forEach((e) => e.classList.remove("invalid"));
  $$(".err").forEach((e) => (e.textContent = ""));
}
function tampilError(detail) {
  Object.entries(detail).forEach(([nama, pesan]) => {
    const el = $("#in-" + nama); if (el) el.classList.add("invalid");
    const p = $(`[data-err="${nama}"]`); if (p) p.textContent = pesan;
  });
}

// memuat satu blok dari tabel prioritas ke formulir
function muatBlok(b, pindah = true) {
  const v = {
    umur: b.Umur_Tanaman, area: b.Area_Ha, kerapatan: b.Kerapatan_Pohon_Ha, bibit: b.Seed_Type,
    bulan: 0, tahun: META.tahun_maks, aktual: b.Aktual,
    ...Object.fromEntries(META.hara.map((h) => [h.replace("_pct", "").toLowerCase(), b[h]])),
  };
  isiForm(v);
  $("#pilih-blok").value = b.Block_ID;
  if (pindah) location.hash = "#analisis";
  analisis();
}

/* ---------- 4) Memanggil API dan menampilkan hasil ---------- */
async function analisis() {
  clearTimeout(timer);
  const saya = ++reqId, box = $("#hasil");
  box.classList.add("busy");
  hapusError();
  try {
    const res = await fetch("/api/analisis", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(ambil()) });
    const j = await res.json();
    if (saya !== reqId) return;                          // ada permintaan yang lebih baru
    if (!res.ok) {
      if (j.detail) tampilError(j.detail);
      box.innerHTML = '<div class="placeholder">Periksa isian yang ditandai merah, lalu hasil akan muncul otomatis.</div>';
      return;
    }
    renderHasil(j);
  } catch (e) {
    if (saya === reqId) box.innerHTML = '<div class="placeholder">Gagal menghubungi server. Pastikan <code>python app.py</code> masih berjalan di terminal.</div>';
  } finally {
    if (saya === reqId) box.classList.remove("busy");
  }
}

let GRAFIK = null;      // argumen grafik terakhir (untuk menggambar ulang saat ukuran jendela berubah)
const SIMBOL = { replanting: "R", pupuk: "P", waspada: "!", lain: "?", normal: "✓" };

function renderHasil(r) {
  const selPred = r.prediksi - r.harapan;
  const tile = (k, v, u, d, tip) => `<div class="tile" title="${esc(tip)}"><div class="k">${k}</div><div class="v">${v}</div><div class="u">${u}</div><div class="d">${d}</div></div>`;
  const tiles = [
    tile("Prediksi model", fmt(r.prediksi), "t/ha/bulan", `<span class="${cls(selPred)}">${sgn(selPred)}</span> dari rata-rata seumur`, "Prediksi Random Forest untuk kondisi yang Anda isi."),
    tile("Rata-rata blok seumur", fmt(r.harapan), "t/ha/bulan", `Umur ${tampil(r.umur_sekarang, 0)} th · ${esc(r.fase)}`, "Rata-rata produktivitas semua blok pada umur yang sama di data."),
    tile("Potensi pemupukan", sgn(r.gain_pupuk), "t/ha/bulan", "jika semua hara ≥ acuan", "Prediksi bila hara di bawah acuan dinaikkan sampai acuan. Kaitan statistik, bukan sebab-akibat."),
    tile("Kehilangan terkait umur", fmt(r.gain_umur), "t/ha/bulan", `jika berumur ${META.umur_prima} th`, "Selisih prediksi bila umur diganti umur prima. Nol untuk blok yang belum melewati umur prima."),
  ];
  if (r.aktual) tiles.push(tile("Hasil aktual", fmt(r.aktual.nilai), "t/ha/bulan", `<span class="${cls(r.aktual.selisih)}">${sgn(r.aktual.selisih)}</span> dari prediksi`, "Nilai yang Anda isi dibandingkan dengan prediksi model."));

  $("#hasil").innerHTML = `
    <div class="decision ${r.kelas}">
      <div class="mark" aria-hidden="true">${SIMBOL[r.kelas]}</div>
      <div>
        <h2>${esc(r.label)}</h2>
        <p class="lead">${esc(r.rekomendasi)}</p>
        <p class="meta">Periode: ${esc(r.periode)} · Fase umur: ${esc(r.fase)}</p>
      </div>
    </div>
    ${r.peringatan.length ? `<div class="alerts">${r.peringatan.map((w) => `<div class="alert">${esc(w)}</div>`).join("")}</div>` : ""}
    <div class="tiles">${tiles.join("")}</div>
    <div class="card">
      <h3>Prediksi menurut umur</h3>
      <p class="sub">Dengan isian saat ini, model memperkirakan produktivitas pada setiap umur. Arahkan kursor (atau sentuh) grafik untuk melihat angkanya.</p>
      <div class="chart-wrap" id="chart"></div>
      <div class="legend">
        <span><i class="a"></i>Prediksi (kondisi saat ini)</span>
        <span><i class="b"></i>Jika hara mencapai acuan</span>
        <span><i class="c"></i>Rata-rata semua blok seumur</span>
        ${r.aktual ? '<span><i class="d"></i>Aktual</span>' : ""}
      </div>
    </div>
    <div class="two">
      <div class="card">
        <h3>Mengapa keputusan ini</h3>
        <p class="sub">Dibaca dari angka di atas.</p>
        <ul class="reasons">${r.alasan.map((a) => `<li>${esc(a)}</li>`).join("")}</ul>
      </div>
      <div class="card">
        <h3>Hara daun terhadap acuan</h3>
        <p class="sub">Garis tegak = nilai acuan. Oranye = di bawah acuan.</p>
        ${r.hara.map(barisHara).join("")}
      </div>
    </div>
    <p class="note">Skenario what-if menunjukkan kaitan statistik, bukan sebab-akibat. Nilai acuan hara bersifat umum dan perlu diverifikasi dengan rujukan PPKS atau agronom.
      Bila Anda memuat blok yang ada di data latih, model sudah pernah melihat blok itu sehingga selisih aktual dan prediksi cenderung lebih kecil dari kenyataan.</p>`;
  GRAFIK = [r.kurva, r.umur_sekarang, r.aktual ? r.aktual.nilai : null, r.prediksi];
  gambarKurva($("#chart"), ...GRAFIK);
}

function barisHara(h) {
  const MAKS = 1.6;     // batang penuh = 160% dari acuan
  const lebar = Math.min(h.rasio, MAKS) / MAKS * 100, ref = 1 / MAKS * 100;
  return `<div class="nut ${h.status}">
    <b>${esc(h.kode)}</b>
    <div class="bar"><div class="fill" style="width:${lebar.toFixed(1)}%"></div><div class="ref" style="left:${ref}%"></div></div>
    <div class="val">${fmt(h.nilai, h.acuan < 0.3 ? 3 : 2)}<small>acuan ${fmt(h.acuan, 2)} · ${Math.round(h.rasio * 100)}%</small></div>
  </div>`;
}

/* ---------- 5) Grafik SVG (digambar manual agar tidak perlu library) ---------- */
function gambarKurva(host, k, umurNow, aktual, prediksiNow) {
  $("#tip").hidden = true;
  const W = Math.max(300, Math.round(host.clientWidth || 640));          // lebar nyata kartu (px)
  const H = Math.round(Math.max(250, Math.min(360, W * 0.5)));
  const m = { l: 46, r: 14, t: 16, b: 40 };
  const n = k.umur.length, x0 = k.umur[0], x1 = k.umur[n - 1];
  const semua = [...k.dasar, ...k.jika_hara_acuan, ...k.harapan, ...(aktual != null ? [aktual] : [])];
  const ymax = Math.ceil(Math.max(...semua) * 1.12 * 4) / 4;
  const X = (u) => m.l + ((u - x0) / (x1 - x0)) * (W - m.l - m.r);
  const Y = (v) => H - m.b - (v / ymax) * (H - m.t - m.b);
  const garis = (arr) => arr.map((v, i) => (i ? "L" : "M") + X(k.umur[i]).toFixed(1) + " " + Y(v).toFixed(1)).join(" ");

  const stepY = ymax <= 1.5 ? 0.25 : 0.5;
  let grid = "";
  for (let v = 0; v <= ymax + 1e-9; v += stepY)
    grid += `<line class="grid" x1="${m.l}" x2="${W - m.r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${m.l - 8}" y="${Y(v) + 4}" text-anchor="end">${fmt(v, 2)}</text>`;
  let sumbuX = "";
  k.umur.forEach((u) => { if (u % 3 === 0) sumbuX += `<text x="${X(u)}" y="${H - m.b + 18}" text-anchor="middle">${u}</text>`; });

  const prima = Math.max(x0, 9), primaAkhir = Math.min(x1, 15), amb = META.ambang_replanting;
  const band = `<rect class="band-prima" x="${X(prima)}" y="${m.t}" width="${X(primaAkhir) - X(prima)}" height="${H - m.t - m.b}"/>
    <text class="band-label" x="${(X(prima) + X(primaAkhir)) / 2}" y="${m.t + 12}" text-anchor="middle">fase prima</text>` +
    (amb < x1 ? `<rect class="band-tua" x="${X(amb)}" y="${m.t}" width="${X(x1) - X(amb)}" height="${H - m.t - m.b}"/>
    <text class="band-label" x="${(X(amb) + X(x1)) / 2}" y="${m.t + 12}" text-anchor="middle">&gt; ${amb} th</text>` : "");

  const uC = Math.min(Math.max(umurNow, x0), x1);
  const now = `<line class="now-line" x1="${X(uC)}" x2="${X(uC)}" y1="${m.t}" y2="${H - m.b}"/>
    <circle class="dot" cx="${X(uC)}" cy="${Y(prediksiNow)}" r="6"/>` +
    (aktual != null ? `<circle class="dot-aktual" cx="${X(uC)}" cy="${Y(aktual)}" r="5.5"/>` : "");

  host.innerHTML = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Kurva prediksi produktivitas menurut umur tanaman">
    ${band}${grid}
    <line class="axis" x1="${m.l}" x2="${W - m.r}" y1="${H - m.b}" y2="${H - m.b}"/>${sumbuX}
    <text x="${(m.l + W - m.r) / 2}" y="${H - 4}" text-anchor="middle">Umur tanaman (tahun)</text>
    <text transform="translate(12 ${(m.t + H - m.b) / 2}) rotate(-90)" text-anchor="middle">ton/ha/bulan</text>
    <path class="l-harapan" d="${garis(k.harapan)}"/>
    <path class="l-acuan" d="${garis(k.jika_hara_acuan)}"/>
    <path class="l-dasar" d="${garis(k.dasar)}"/>
    ${now}
    <line class="hover-line" id="hv" y1="${m.t}" y2="${H - m.b}" hidden/>
    <rect id="ov" x="${m.l}" y="${m.t}" width="${W - m.l - m.r}" height="${H - m.t - m.b}" fill="transparent"/>
  </svg>`;

  // tooltip saat kursor/jari bergerak di atas grafik
  const svg = $("svg", host), ov = $("#ov", host), hv = $("#hv", host), tip = $("#tip");
  const gerak = (e) => {
    const rect = svg.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * W;
    const u = Math.round(x0 + ((px - m.l) / (W - m.l - m.r)) * (x1 - x0));
    const i = Math.min(Math.max(u - x0, 0), n - 1);
    hv.removeAttribute("hidden");
    hv.setAttribute("x1", X(k.umur[i])); hv.setAttribute("x2", X(k.umur[i]));
    tip.hidden = false;
    tip.innerHTML = `<b>Umur ${k.umur[i]} tahun</b><br>Prediksi: ${fmt(k.dasar[i])}<br>Jika hara ke acuan: ${fmt(k.jika_hara_acuan[i])}<br>Rata-rata seumur: ${fmt(k.harapan[i])}`;
    const tw = tip.offsetWidth;
    tip.style.left = Math.min(e.clientX + 14, window.innerWidth - tw - 8) + "px";
    tip.style.top = e.clientY + 14 + "px";
  };
  const sembunyi = () => { tip.hidden = true; hv.setAttribute("hidden", ""); };
  ov.addEventListener("pointermove", gerak);
  ov.addEventListener("pointerleave", sembunyi);
}

/* ---------- 6) Tab Prioritas blok ---------- */
const URUT_KEPUTUSAN = ["Pantau replanting", "Waspada (fase menurun)", "Evaluasi pemupukan", "Selidiki faktor lain", "Normal / pantau"];
const KOLOM = [
  { k: "Block_ID", t: "Blok", l: true },
  { k: "Umur_Tanaman", t: "Umur (th)", d: 0 },
  { k: "Aktual", t: "Aktual", d: 3 },
  { k: "Prediksi", t: "Prediksi", d: 3 },
  { k: "Selisih", t: "Aktual − pred.", d: 3, tanda: true },
  { k: "Gain_Umur", t: "Rugi umur", d: 3, bar: "u" },
  { k: "Gain_Pupuk", t: "Potensi pupuk", d: 3, bar: "p", tanda: true },
  { k: "Penurunan_Puncak", t: "Turun puncak (%)", d: 1 },
  { k: "Hara_di_bawah_acuan", t: "Hara kurang", l: true },
  { k: "Keputusan", t: "Keputusan", l: true },
];
const tabel = { kunci: "Gain_Umur", arah: -1, filter: null, cari: "" };

function renderPrioritas(j) {
  const isi = $("#prioritas-isi");
  if (!j.ada || !BLOK.length) {
    $("#sub-prioritas").textContent = "";
    $("#chips-keputusan").innerHTML = "";
    isi.innerHTML = '<div class="empty">Tabel prioritas belum tersedia. Salin <code>blok_terkini.csv</code> dari Colab ke folder <code>data/</code>, lalu mulai ulang server.</div>';
    return;
  }
  const kembar = BLOK.some((b) => String(b.Kelompok_Panen || "").includes("+"));
  $("#sub-prioritas").textContent = `Kondisi tahun ${j.tahun}, ${BLOK.length} blok. Klik judul kolom untuk mengurutkan dan klik baris untuk membukanya di Analisis blok.` +
    (kembar ? " Tanda ≡ menandai blok kembar: deret produktivitasnya identik sehingga dihitung sebagai satu titik data." : "");

  const hitung = {};
  BLOK.forEach((b) => (hitung[b.Keputusan] = (hitung[b.Keputusan] || 0) + 1));
  const chip = (label, n, nilai) => `<button type="button" class="fchip" data-f="${esc(nilai ?? "")}" aria-pressed="${tabel.filter === nilai}">${esc(label)}<b>${n}</b></button>`;
  $("#chips-keputusan").innerHTML = chip("Semua", BLOK.length, null) +
    URUT_KEPUTUSAN.filter((x) => hitung[x]).map((x) => chip(x, hitung[x], x)).join("");
  $$("#chips-keputusan .fchip").forEach((c) => c.addEventListener("click", () => {
    tabel.filter = c.dataset.f || null;
    renderPrioritas(j);
  }));
  tabelPrioritas();
}

function tabelPrioritas() {
  let baris = BLOK.filter((b) => (!tabel.filter || b.Keputusan === tabel.filter) && b.Block_ID.toLowerCase().includes(tabel.cari));
  baris.sort((a, b) => {
    const va = a[tabel.kunci], vb = b[tabel.kunci];
    const urut = typeof va === "string" ? String(va).localeCompare(String(vb)) : (va ?? -Infinity) - (vb ?? -Infinity);
    return urut * tabel.arah || (b.Gain_Pupuk - a.Gain_Pupuk);     // seri -> potensi pemupukan terbesar dulu
  });
  const maks = (k) => Math.max(0.0001, ...BLOK.map((b) => Math.abs(b[k] || 0)));
  const mU = maks("Gain_Umur"), mP = maks("Gain_Pupuk");
  const kelas = META.kelas;

  const kepala = KOLOM.map((c) => `<th class="${c.l ? "l" : ""}" data-k="${c.k}" aria-sort="${tabel.kunci === c.k ? (tabel.arah > 0 ? "ascending" : "descending") : "none"}">${c.t}</th>`).join("");
  const isi = baris.map((b) => {
    const sel = KOLOM.map((c) => {
      const v = b[c.k];
      if (v == null) return `<td class="${c.l ? "l" : ""}">-</td>`;
      if (c.k === "Block_ID") return `<td class="l"><b>${esc(v)}</b>${String(b.Kelompok_Panen || "").includes("+") ? '<span class="twin" title="Blok kembar: deret produktivitas identik dengan blok lain">≡</span>' : ""}</td>`;
      if (c.k === "Keputusan") return `<td class="l"><span class="badge ${kelas[v] || "normal"}">${esc(v)}</span></td>`;
      if (c.k === "Hara_di_bawah_acuan") return `<td class="l">${esc(v)}</td>`;
      if (c.bar) {
        const lebar = Math.min(60, (Math.abs(v || 0) / (c.bar === "u" ? mU : mP)) * 60);
        return `<td><span class="mini ${c.bar === "u" ? "u" : ""}" style="width:${lebar.toFixed(0)}px"></span>${c.tanda ? sgn(v, c.d) : fmt(v, c.d)}</td>`;
      }
      if (c.tanda) return `<td class="${cls(v)}">${sgn(v, c.d)}</td>`;
      return `<td>${fmt(v, c.d)}</td>`;
    }).join("");
    return `<tr tabindex="0" data-id="${esc(b.Block_ID)}">${sel}</tr>`;
  }).join("");

  $("#prioritas-isi").innerHTML = `<div class="table-wrap"><table><thead><tr>${kepala}</tr></thead>
    <tbody>${isi || `<tr><td colspan="${KOLOM.length}" class="empty">Tidak ada blok yang cocok.</td></tr>`}</tbody></table></div>
    <p class="note">Urutan awal: kerugian karena umur terbesar lebih dulu, lalu potensi pemupukan. Angka dalam ton/ha/bulan.</p>`;

  $$("#prioritas-isi th").forEach((th) => th.addEventListener("click", () => {
    tabel.arah = tabel.kunci === th.dataset.k ? -tabel.arah : (th.dataset.k === "Block_ID" ? 1 : -1);
    tabel.kunci = th.dataset.k;
    tabelPrioritas();
  }));
  $$("#prioritas-isi tbody tr[data-id]").forEach((tr) => {
    const buka = () => muatBlok(BLOK.find((b) => b.Block_ID === tr.dataset.id));
    tr.addEventListener("click", buka);
    tr.addEventListener("keydown", (e) => { if (e.key === "Enter") buka(); });
  });
}

/* ---------- 7) Tab Tentang model ---------- */
function renderModel() {
  const M = META, kv = (o) => Object.entries(o).map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b ?? "tidak dibatasi")}</dd>`).join("");
  const metrik = (m) => `<div class="metric-row">
      <div><b>${fmt(m.MAE)}</b><span>MAE</span></div><div><b>${fmt(m.RMSE)}</b><span>RMSE</span></div><div><b>${fmt(m.R2, 2)}</b><span>R²</span></div></div>`;
  $("#model-isi").innerHTML = `
    <div class="grid3">
      <div class="card"><h3>Uji pada blok baru</h3><p class="sub">Model dilatih pada data latih, diuji pada 8 blok yang belum pernah dilihat.</p>${metrik(M.metrik_uji)}</div>
      <div class="card"><h3>Validasi out-of-fold</h3><p class="sub">Setiap blok diprediksi oleh model yang tidak pernah melihat blok itu.</p>${metrik(M.metrik_oof)}</div>
      <div class="card"><h3>Parameter Random Forest</h3><dl class="kv">${kv(M.best_params)}</dl></div>
    </div>
    <div class="card" style="margin-bottom:16px"><h3>Fitur yang dipakai (${M.fitur.length})</h3>
      <p class="sub">Tahun kalender ${M.pakai_year ? "ikut dipakai sebagai variabel kontrol" : "tidak dipakai"}. MAE dan RMSE dalam ton/ha/bulan, makin kecil makin baik.</p>
      <div class="pillrow">${M.fitur.map((f) => `<span>${esc(f)}</span>`).join("")}</div></div>
    <div class="card" style="margin-bottom:16px"><h3>Aturan keputusan</h3>
      <p class="sub">Dievaluasi berurutan dari atas, aturan pertama yang terpenuhi dipakai. Ambang: ${fmt(M.tol_gain, 2)} untuk kenaikan/penurunan prediksi dan ${fmt(M.tol_residual, 2)} untuk selisih aktual terhadap prediksi (ton/ha/bulan).</p>
      <div class="table-wrap"><table class="rules"><thead><tr><th>#</th><th>Keputusan</th><th>Syarat</th></tr></thead><tbody>
        <tr><td>1</td><td>Pantau replanting</td><td>Umur &gt; ${M.ambang_replanting} tahun dan kerugian karena umur ≥ ${fmt(M.tol_gain, 2)}</td></tr>
        <tr><td>2</td><td>Evaluasi pemupukan</td><td>Potensi pemupukan ≥ ${fmt(M.tol_gain, 2)}</td></tr>
        <tr><td>3</td><td>Waspada (fase menurun)</td><td>Umur ≥ ${M.umur_menurun} tahun dan kerugian karena umur ≥ ${fmt(M.tol_gain, 2)}</td></tr>
        <tr><td>4</td><td>Selidiki faktor lain</td><td>Aktual lebih rendah dari prediksi lebih dari ${fmt(M.tol_residual, 2)} (perlu mengisi produktivitas aktual)</td></tr>
        <tr><td>5</td><td>Normal / pantau</td><td>Tidak ada syarat di atas yang terpenuhi</td></tr></tbody></table></div></div>
    <div class="card"><h3>Batasan yang perlu diingat</h3><ul class="limits">
      <li>Data uji hanya 8 blok dan hanya 2 blok berumur lebih dari 20 tahun, sehingga ketepatan untuk tanaman tua belum pasti.</li>
      <li>Blok B028 sampai B031 kembar (deret produktivitas identik) dan dihitung sebagai satu titik data.</li>
      <li>Hara daun diukur setahun sekali (${M.tahun_min}–${M.tahun_maks}) dan sebagian nilainya hasil isi maju. Hubungan hara dan hasil adalah korelasi, bukan sebab-akibat.</li>
      <li>Nilai acuan hara, ambang ${fmt(M.tol_gain, 2)} dan ${fmt(M.tol_residual, 2)} adalah nilai awal. Validasi dengan rujukan PPKS dan agronom sebelum dipakai mengambil keputusan.</li>
      <li>Model hanya andal pada rentang data latih (umur ${fmt(M.rentang_input.Umur_Tanaman[0], 0)}–${fmt(M.rentang_input.Umur_Tanaman[1], 0)} tahun, bibit ${M.bibit_pilihan.map(esc).join(", ")}).</li>
      <li>Data tanah dan boron tidak dipakai karena cakupannya terlalu kecil.</li></ul></div>`;
}

/* ---------- 8) Perpindahan tab (berdasarkan #hash di alamat) ---------- */
function jalurTab() {
  const tampilkan = () => {
    const nama = (location.hash || "#analisis").slice(1);
    const ada = $$(".view").some((v) => v.dataset.view === nama);
    const aktif = ada ? nama : "analisis";
    $$(".view").forEach((v) => (v.hidden = v.dataset.view !== aktif));
    $$(".tabs a").forEach((a) => { if (a.dataset.tab === aktif) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    $("#tip").hidden = true;
    window.scrollTo({ top: 0 });
    if (aktif === "analisis" && GRAFIK) gambarKurva($("#chart"), ...GRAFIK);
  };
  window.addEventListener("hashchange", tampilkan);
  tampilkan();
}

let rz = null;
window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { if (GRAFIK && $("#chart") && !$("#view-analisis").hidden) gambarKurva($("#chart"), ...GRAFIK); }, 150); });
$("#cari-blok").addEventListener("input", (e) => { tabel.cari = e.target.value.trim().toLowerCase(); if (BLOK.length) tabelPrioritas(); });
boot();
