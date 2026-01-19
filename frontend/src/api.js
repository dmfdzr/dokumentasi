// ============================
// 🌐 BASE URL CONFIG
// ============================

// Gunakan env dari Vercel (jika tersedia), fallback ke backend default
const BASE =
  process.env.NEXT_PUBLIC_API_URL ||
  "https://dokumentasi-bangunan.onrender.com";

// Debug mode (opsional, untuk cek env)
console.log("🔗 Backend API:", BASE);

export const API_BASE_URL = BASE;

// ============================
// 🔑 AUTHENTICATION
// ============================

export async function login(username, password) {
  try {
    const res = await fetch(`${BASE}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });

    // Cek kalau backend tidak bisa diakses (CORS / 500)
    if (!res.ok) {
      const msg = `Server error: ${res.status} ${res.statusText}`;
      console.error("❌ Login Error:", msg);
      throw new Error(msg);
    }

    const json = await res.json();

    if (!json.ok) throw new Error(json.message || "Login gagal");

    localStorage.setItem("user", JSON.stringify(json.user));
    return json.user;
  } catch (err) {
    console.error("❌ Login Failed:", err);
    throw err;
  }
}

export function getUser() {
  try {
    const u = localStorage.getItem("user");
    return u ? JSON.parse(u) : null;
  } catch {
    return null;
  }
}

export function logout() {
  localStorage.removeItem("user");
}

// ============================
// 📦 DATA HANDLERS
// ============================

export async function saveToko(payload) {
  const res = await fetch(`${BASE}/save-toko`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function getSpkData(cabang) {
  const res = await fetch(`${BASE}/spk-data`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cabang }),
  });
  return res.json();
}

export async function saveTemp(payload) {
  const res = await fetch(`${BASE}/save-temp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return res.json();
}

export async function getTempByUlok(nomorUlok) {
  const res = await fetch(`${BASE}/get-temp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nomorUlok }),
  });
  return res.json();
}

// ============================
// ✉️ EMAIL & PDF SENDER
// ============================

export async function sendPdfToEmail(pdfBase64, pdfUrl, filename, formData) {
  const user = JSON.parse(localStorage.getItem("user"));
  const email = user?.email;

  if (!email) {
    return { ok: false, error: "Email user tidak ditemukan." };
  }

  try {
    const res = await fetch(`${BASE}/send-pdf-email`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        pdfBase64,
        pdfUrl,
        filename,
        // ikutkan semua data form biar backend tahu info toko
        cabang: formData.cabang,
        nomorUlok: formData.nomorUlok,
        kodeToko: formData.kodeToko,
        namaToko: formData.namaToko,
        spkAwal: formData.spkAwal,
        spkAkhir: formData.spkAkhir,
        tanggalSt: formData.tanggalSt,
        tanggalGo: formData.tanggalGo,
        tanggalAmbilFoto: formData.tanggalAmbilFoto,
        kontraktorSipil: formData.kontraktorSipil,
        kontraktorMe: formData.kontraktorMe,
      }),
    });

    if (!res.ok) {
      throw new Error(`Gagal kirim email: ${res.statusText}`);
    }

    return await res.json();
  } catch (err) {
    console.error("Error sendPdfToEmail:", err);
    return { ok: false, error: String(err) };
  }
}

export async function cekStatus(nomorUlok) {
  const res = await fetch(`${API_BASE_URL}/cek-status`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nomorUlok }),
  });
  return res.json();
}
