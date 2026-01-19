"use client"
import { useState, useEffect } from "react";
import { getUser, getSpkData, saveTemp, getTempByUlok } from "../api";

// ✅ import react-datepicker
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";

const DataForm = ({ onSubmit, initialData = {} }) => {
  const [formData, setFormData] = useState(initialData);
  const [spkOptions, setSpkOptions] = useState([]);
  const user = getUser(); // hasil login
  const [status, setStatus] = useState(""); 
  const [isLoading, setIsLoading] = useState(false);

  // Selalu kerja dengan string 'YYYY-MM-DD' di wire format.
  const formatYMD = (date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, "0");
    const d = String(date.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  const parseYMD = (s) => {
    if (!s) return null;
    const base = s.split("T")[0].split(" ")[0]; // buang waktu jika ada
    const [y, m, d] = base.split("-").map(Number);
    // set jam 12 siang untuk hindari DST/rollover
    return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
  };

  // Ambil data SPK sesuai cabang user
  useEffect(() => {
    async function fetchSpk() {
      if (user?.cabang) {
        try {
          const res = await getSpkData(user.cabang);
          if (res.ok) setSpkOptions(res.data);
        } catch (err) {
          console.error("Error fetch SPK_DATA:", err);
        }
      }
    }
    fetchSpk();
  }, [user]);


  const handleChange = async (e) => {
    const { name, value } = e.target;
    const manualMode = !!formData.isManualUlok;
    let updated = { ...formData, [name]: value };

    // =============== MODE MANUAL ===============
    if (manualMode && name === "nomorUlok") {
      const val = value.toUpperCase();
      updated.nomorUlok = val;

      try {
        setIsLoading(true);
        const res = await getTempByUlok(val);

        if (res.ok && res.data) {
          // 🚫 Jangan ambil isManualUlok dari backend
          const { isManualUlok: _ignore, ...rest } = res.data;

          // ✅ Merge data backend tapi tetap pertahankan mode manual
          updated = {
            ...updated,
            ...rest,
            isManualUlok: true, // <---- KUNCI DI SINI
          };
        }
      } catch (err) {
        console.error("Gagal load data manual:", err);
      } finally {
        setIsLoading(false);
      }

      // Isi cabang otomatis jika kosong
      if (!updated.cabang && user?.cabang) {
        updated.cabang = user.cabang;
      }

      // Pastikan mode manual tetap aktif
      updated.isManualUlok = true;
      setFormData(updated);
      return; // stop agar tidak lanjut ke mode auto
    }

    // =============== MODE AUTO ===============
    if (!manualMode && name === "nomorUlok") {
      try {
        setIsLoading(true);
        const res = await getTempByUlok(value);
        if (res.ok && res.data) {
          const { isManualUlok: _ignore, ...rest } = res.data;
          updated = { ...updated, ...rest, isManualUlok: false };
        } else {
          const found = spkOptions.find((o) => o.nomorUlok === value);
          if (found) {
            updated = {
              ...updated,
              nomorUlok: found.nomorUlok,
              cabang: found.cabang,
              kontraktorSipil: found.kontraktorSipil,
              kontraktorMe: found.kontraktorMe,
              spkAwal: found.spkAwal,
              spkAkhir: found.spkAkhir,
              namaToko: found.namaToko,
              isManualUlok: false,
            };
          }
        }
      } catch (err) {
        console.error("Gagal load data Ulok:", err);
      } finally {
        setIsLoading(false);
      }
    }

    // jaga agar cabang tetap dari user login
    if (!updated.cabang && user?.cabang) {
      updated.cabang = user.cabang;
    }

    // pastikan mode tidak berubah tiba-tiba
    updated.isManualUlok = manualMode;
    setFormData(updated);
  };


  const handleSubmit = (e) => {
    e.preventDefault();
    setStatus("Processing...");

    // 🚀 simpan form di background, tanpa block UI
    saveTemp(formData)
      .then(() => {
        console.log("Form tersimpan");
        setStatus("Saved ✅");
      })
      .catch((err) => {
        console.error("Gagal auto save:", err);
        setStatus("Failed ❌");
      });

    // 👉 langsung lanjut ke halaman kamera
    onSubmit(formData);
  };


  useEffect(() => {
    async function restoreData() {
      if (formData.nomorUlok) {
        try {
          const res = await getTempByUlok(formData.nomorUlok);
          if (res.ok && res.data) {
            setFormData((prev) => ({
              ...prev,
              ...res.data,
              isManualUlok: prev.isManualUlok, // 🧩 pertahankan mode manual
            }));
          }
        } catch (err) {
          console.error("Gagal load temp data:", err);
        }
      }
    }
    restoreData();
  }, [formData.nomorUlok]);


  return (
    <div className="data-form-container">
      <div className="form-header">
        <h2>Form Input Dokumentasi</h2>
        <p>Lengkapi data berikut sebelum mengambil foto dokumentasi</p>
      </div>
      
      {status && status !== "Processing..." && (
        <div className="status-toast">{status}</div>
      )}

      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          {/* CABANG */}
          <div className="form-group">
            <label>Cabang *</label>
            <input
              type="text"
              name="cabang"
              value={formData.cabang || user?.cabang || ""}
              readOnly
              required
              style={{
                backgroundColor: "#f5f5f5",
                color: "#333",
                cursor: "not-allowed",
              }}
            />
          </div>


          <div className="form-group">
          <label>Nomor Ulok</label>

          <div style={{ position: "relative", width: "100%" }}>
            {/* Dropdown (auto) */}
            <select
              name="nomorUlok"
              value={formData.nomorUlok || ""}
              onChange={(e) => {
                const val = e.target.value;
                setFormData((prev) => ({
                  ...prev,
                  nomorUlok: val,
                  isManualUlok: false,
                }));
                handleChange(e);
              }}
              style={{
                width: "100%",
                display: formData.isManualUlok ? "none" : "block",
              }}
            >
              <option value="">-- pilih nomor ulok --</option>
              {spkOptions.map((o) => (
                <option key={o.nomorUlok} value={o.nomorUlok}>
                  {o.nomorUlok}
                </option>
              ))}
            </select>

            {/* Input Manual */}
            <input
              type="text"
              name="nomorUlok"
              placeholder="Contoh: Z001-2510-0001"
              value={formData.nomorUlok || ""}
              onChange={(e) => {
                const val = e.target.value.toUpperCase();
                setFormData((prev) => ({
                  ...prev,
                  nomorUlok: val,
                  isManualUlok: true,
                }));
                handleChange({ target: { name: "nomorUlok", value: val } });
              }}
              style={{
                width: "100%",
                display: formData.isManualUlok ? "block" : "none",
              }}
            />
          </div>

          {/* Checkbox toggle */}
          <div
            style={{
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              marginTop: 4,
              gap: 6,
            }}
          >
            <span style={{ fontSize: "0.9rem", color: "#333" }}>
              Input manual (contoh: Z001-2510-0001)
            </span>
            <input
              type="checkbox"
              checked={!!formData.isManualUlok}
              onChange={(e) => {
                const manual = e.target.checked;
                setFormData((prev) => ({
                  ...prev,
                  isManualUlok: manual,
                  nomorUlok: "",
                }));
              }}
              style={{ transform: "scale(1.1)", cursor: "pointer" }}
            />
          </div>
        </div>


          {/* KONTRAKTOR SIPIL */}
          <div className="form-group">
            <label>Kontraktor Sipil *</label>
            <input
              type="text"
              name="kontraktorSipil"
              placeholder="Isi nama kontraktor sipil"
              value={formData.kontraktorSipil || ""}
              onChange={handleChange}
            />
          </div>

          {/* KONTRAKTOR ME */}
          <div className="form-group">
            <label>Kontraktor ME *</label>
            <input
              type="text"
              name="kontraktorMe"
              placeholder="Isi nama kontraktor ME"
              value={formData.kontraktorMe || ""}
              onChange={handleChange}
            />
          </div>

          {/* SPK AWAL */}
          <div className="form-group">
            <label>SPK Awal *</label>
            <DatePicker
              value={formData.spkAwal || ""}
              selected={parseYMD(formData.spkAwal)}
              onChange={(date) => {
                if (date) {
                  setFormData((prev) => ({ ...prev, spkAwal: formatYMD(date) }));
                } else {
                  setFormData((prev) => ({ ...prev, spkAwal: "" }));
                }
              }}
              dateFormat="yyyy-MM-dd"
              placeholderText="Pilih tanggal spk Awal"
              className="form-control"
            />
          </div>

          {/* SPK AKHIR */}
          <div className="form-group">
            <label>SPK Akhir *</label>
            <DatePicker
              value={formData.spkAkhir || ""}
              selected={parseYMD(formData.spkAkhir)}
              onChange={(date) => {
                if (date) {
                  setFormData((prev) => ({ ...prev, spkAkhir: formatYMD(date) }));
                } else {
                  setFormData((prev) => ({ ...prev, spkAkhir: "" }));
                }
              }}
              dateFormat="yyyy-MM-dd"
              placeholderText="Pilih tanggal spk Akhir"
              className="form-control"
            />
          </div>

          {/* NAMA TOKO */}
          <div className="form-group">
            <label>Nama Toko *</label>
            <input
              type="text"
              name="namaToko"
              value={formData.namaToko || ""}
              onChange={handleChange}
              required
            />
          </div>

          {/* KODE TOKO */}
          <div className="form-group">
            <label>Kode Toko *</label>
            <input
              type="text"
              name="kodeToko"
              value={formData.kodeToko || ""}
              onChange={(e) => {
                const value = e.target.value.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
                if (value.length <= 4) {
                  setFormData((prev) => ({ ...prev, kodeToko: value }));
                }
              }}
              maxLength={4}
              pattern="[A-Z0-9]{4}"
              title="Kode Toko harus 4 digit (huruf/angka)"
              required
            />
          </div>

          {/* TANGGAL GO */}
          <div className="form-group">
            <label>Tanggal GO *</label>
            <DatePicker
              selected={parseYMD(formData.tanggalGo)}
              onChange={(date) => {
                if (date) {
                  setFormData((prev) => ({ ...prev, tanggalGo: formatYMD(date) }));
                } else {
                  setFormData((prev) => ({ ...prev, tanggalGo: "" }));
                }
              }}
              dateFormat="yyyy-MM-dd"
              placeholderText="Pilih tanggal GO"
              className="form-control"
            />
          </div>

          <div className="form-group">
            <label>Tanggal ST *</label>
            <DatePicker
              selected={parseYMD(formData.tanggalSt)}
              onChange={(date) => {
                if (date) {
                  setFormData((prev) => ({ ...prev, tanggalSt: formatYMD(date) }));
                } else {
                  setFormData((prev) => ({ ...prev, tanggalSt: "" }));
                }
              }}
              dateFormat="yyyy-MM-dd"
              placeholderText="Pilih tanggal ST"
              className="form-control"
            />
          </div>

          <div className="form-group">
            <label>Tanggal Ambil Foto *</label>
            <DatePicker
              selected={parseYMD(formData.tanggalAmbilFoto)}
              onChange={(date) => {
                if (date) {
                  setFormData((prev) => ({ ...prev, tanggalAmbilFoto: formatYMD(date) }));
                } else {
                  setFormData((prev) => ({ ...prev, tanggalAmbilFoto: "" }));
                }
              }}
              dateFormat="yyyy-MM-dd"
              placeholderText="Pilih tanggal Ambil Foto"
              className="form-control"
            />
          </div>
        </div>
        
        {isLoading && (
          <div style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.4)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            zIndex: 3000
          }}>
            <div style={{
              background: "#fff",
              padding: "20px 30px",
              borderRadius: 8,
              fontWeight: 600,
              fontSize: "16px"
            }}>
              ⏳ Loading data nomor Ulok...
            </div>
          </div>
        )}

        <div className="form-actions">
          <button type="submit" className="btn-primary" disabled={status === "Processing..."}>
            {status === "Processing..." ? "Processing..." : "Lanjut ke Foto"}
          </button>
        </div>

      </form>
    </div>
  );
};

export default DataForm;
