"use client"

import { useState, useEffect, useMemo } from "react"
import CameraCapture from "./CameraCapture"
import { saveToko, saveTemp, getTempByUlok, sendPdfToEmail, API_BASE_URL, cekStatus } from "../api"

function preloadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(src);
    img.onerror = () => resolve(src); // Tetap resolve agar tidak nyangkut
    img.src = src;
  });
}

const FloorPlan = ({ formData, onPhotoComplete, onBackToForm, photos }) => {
  const [currentPhotoNumber, setCurrentPhotoNumber] = useState(1)
  const [capturedPhotos, setCapturedPhotos] = useState(photos)
  const [showCamera, setShowCamera] = useState(false)
  const [selectedPoint, setSelectedPoint] = useState(null)
  const [currentPage, setCurrentPage] = useState(1)
  const [isLoading, setIsLoading] = useState(true);
  // === state tambahan untuk loading & notif ===
  const [isSaving, setIsSaving] = useState(false)
  const [toast, setToast] = useState(null)

  useEffect(() => {
    const ok = localStorage.getItem("saved_ok")
    if (ok === "1") {
      setToast({ type: "success", text: "Berhasil disimpan ✅" })
      localStorage.removeItem("saved_ok")
      setTimeout(() => setToast(null), 3000)
    }
  }, [])


  // === titik foto lengkap ===
  const photoPointsByPage = useMemo(() => ({
    1: [
      { id: 1, x: 67.8, y: 92.8, label: "KANAN 50 M" },
      { id: 2, x: 63.7, y: 97.5, label: "DEPAN KANAN" },
      { id: 3, x: 50.5, y: 97.5, label: "DEPAN" },
      { id: 4, x: 36.7, y: 97.5, label: "DEPAN KIRI" },
      { id: 5, x: 32.9, y: 93.3, label: "KIRI 50 M" },
      { id: 6, x: 32.8, y: 85.8, label: "KIRI BAHU JALAN" },
      { id: 7, x: 67.8, y: 85.8, label: "KANAN BAHU JALAN" },
      { id: 8, x: 66, y: 82.5, label: "TAMPAK KANAN DEPAN KEBELAKANG" },
      { id: 9, x: 33.5, y: 81.8, label: "TAMPAK KIRI DEPAN KEBELAKANG" },
      { id: 10, x: 65.1, y: 11.3, label: "KANAN BELAKANG BANGUNAN MENGHADAP DEPAN" },
      { id: 11, x: 63.7, y: 7.8, label: "KANAN BELAKANG BANGUNAN MENGHADAP SAMPING" },
      { id: 12, x: 37.5, y: 7.5, label: "KIRI BELAKANG BANGUNAN MENGHADAP SAMPING" },
      { id: 13, x: 35, y: 11, label: "KIRI BELAKANG BANGUNAN MENGHADAP DEPAN" },
      { id: 14, x: 58.2, y: 81.7, label: "INSTALASI LISTRIK POLE SIGN" },
      { id: 15, x: 56.8, y: 73.3, label: "GUTTER" },
      { id: 16, x: 57.6, y: 63.8, label: "KOLOM IWF DUDUKAN LISTPLANK" },
      { id: 17, x: 59, y: 60, label: "KANAN TERAS LUAR" },
      { id: 18, x: 41.4, y: 60.2, label: "KIRI TERAS LUAR" },
      { id: 19, x: 61.5, y: 56.5, label: "KANAN TERAS DALAM" },
      { id: 20, x: 39, y: 56.5, label: "KIRI TERAS DALAM" },
      { id: 21, x: 48.7, y: 49.4, label: "PINTU KACA ALLUMUNIUM" },
      { id: 22, x: 38.8, y: 52.5, label: "SUDUT KIRI DEPAN AREA SALES" },
      { id: 23, x: 42.4, y: 45.5, label: "INSTALASI LISTRIK FREEZER" },
      { id: 24, x: 58.8, y: 37.5, label: "SUDUT KANAN DEPAN AREA SALES" },
      { id: 25, x: 61.1, y: 51, label: "INSTALASI LISTRIK MEJA KASIR" },
      { id: 26, x: 61.5, y: 27.5, label: "SUDUT KANAN BELAKANG AREA SALES" },
      { id: 27, x: 39, y: 28.2, label: "SUDUT KIRI BELAKANG AREA SALES" },
      { id: 28, x: 61.7, y: 22.2, label: "SELASAR + JANITOR" },
      { id: 29, x: 59.5, y: 12.5, label: "KAMAR MANDI" },
      { id: 30, x: 53.1, y: 16.2, label: "GUDANG SEBELAH KANAN" },
      { id: 31, x: 38.6, y: 13, label: "GUDANG SEBELAH KIRI" },
      { id: 32, x: 48.5, y: 23.5, label: "INSTALASI LISTRIK & DRAINASE CHILLER" },
      { id: 37, x: 59.7, y: 68.8, label: "SEPTICTANK EXISTING" },
      { id: 38, x: 41, y: 68.8, label: "SUMUR EXISTING" },
    ],
    2: [
      { id: 34, x: 50, y: 51.8, label: "INSTALASI LISTRIK DAN LISTPLANK" },
      { id: 33, x: 61.3, y: 24, label: "AREA DAG TORN" },
    ],
    3: [
      { id: 35, x: 61.1, y: 57.2, label: "CREMONA DIATAS FOLDING GATE" },
      { id: 36, x: 61, y: 53.5, label: "INSTALASI LISTRIK DIATAS PLAFOND" },
    ],
  }), [])

  const allPhotoPoints = useMemo(() => {
    const merged = [
      ...photoPointsByPage[1],
      ...photoPointsByPage[2],
      ...photoPointsByPage[3]
    ];

    return merged.sort((a, b) => a.id - b.id);
  }, [photoPointsByPage]);

  const currentPagePoints = photoPointsByPage[currentPage] || []


  useEffect(() => {
    async function restorePhotos() {
      if (!formData.nomorUlok) {
        setIsLoading(false);
        return;
      }

      try {
        setIsLoading(true);

        const res = await getTempByUlok(formData.nomorUlok);

        if (res.ok && res.data && Array.isArray(res.data.photos)) {
          const restored = {};
          
          // =========================================================
          // 🔥 PERUBAHAN UTAMA DI SINI
          // =========================================================
          
          // 2. Kumpulkansemua URL dan promise untuk preloading
          const preloadPromises = [];

          for (let i = 0; i < res.data.photos.length; i++) {
            const fileId = res.data.photos[i];
            if (!fileId) continue;

            const url = `${API_BASE_URL}/view-photo/${fileId}`;

            // Tambahkan promise preloading ke daftar
            preloadPromises.push(preloadImage(url));

            // Siapkan data untuk state (seperti sebelumnya)
            restored[i + 1] = {
              url,
              timestamp: new Date().toISOString(),
              point: allPhotoPoints.find((p) => p.id === i + 1),
            };
          }

          // 3. Tunggu SEMUA gambar selesai di-download
          if (preloadPromises.length > 0) {
            console.log(`Memuat ${preloadPromises.length} gambar...`);
            await Promise.all(preloadPromises);
            console.log("Semua gambar selesai dimuat.");
          }
          // =========================================================
          
          // 4. SET STATE (sekarang gambar sudah ada di cache browser)
          setCapturedPhotos(restored);

          const taken = Object.keys(restored).map(Number);
          const next = taken.length > 0 ? Math.max(...taken) + 1 : 1;
          setCurrentPhotoNumber(next > 38 ? 38 : next);

        }
      } catch (err) {
        console.error("Gagal restore foto:", err);
      } finally {
        setIsLoading(false); // ✅ 5. Selesai loading (setelah Promise.all selesai)
      }
    }

    restorePhotos();
  }, [formData.nomorUlok, allPhotoPoints]);


  const showToast = (type, text, ms = 3000) => {
    setToast({ type, text })
    if (ms) setTimeout(() => setToast(null), ms)
  }

  const getFloorPlanImage = () => {
    switch (currentPage) {
      case 1: return "/floor.png"
      case 2: return "/floor3.jpeg"
      case 3: return "/floor2.jpeg"
      default: return "/floor.png"
    }
  }

  const handlePointClick = (point) => {
    // ✅ PERBAIKAN 1:
    // Cegah klik saat loading untuk menghindari bentrok modal
    if (isLoading) {
      console.warn("Masih memuat data, harap tunggu...");
      return;
    }

    // Jika foto belum diambil sama sekali dan bukan nomor berikutnya → larang
    if (!capturedPhotos[point.id] && point.id > currentPhotoNumber) {
      // Ganti alert dengan toast non-blocking
      showToast("error", `Harap ambil foto berurutan. Foto #${currentPhotoNumber} dulu.`, 2000)
      return;
    }

    // Jika foto sudah ada atau memang nomor yang sedang aktif → boleh
    setSelectedPoint(point);
    setShowCamera(true);
  };

  const handlePhotoCapture = (photoData) => {
    // ✅ PERBAIKAN 2: Logika disederhanakan.
    // Fungsi ini HANYA bertanggung jawab untuk update state di FloorPlan.
    // Penyimpanan (saveTemp) sudah diurus oleh CameraCapture.js.

    const newPhotos = {
      ...capturedPhotos,
      [selectedPoint.id]: {
        url: photoData.url, // data:image/jpeg;base64,... (preview lokal)
        point: selectedPoint,
        timestamp: photoData.timestamp || new Date().toISOString(),
        note: photoData.note // ✅ tambahkan note jika ada
      }
    };
    setCapturedPhotos(newPhotos);

    // kalau foto ini belum ada sebelumnya (foto baru) → pointer naik
    // Cek juga pastikan ini bukan foto "Tidak Bisa Difoto" yang sudah ada
    if (!capturedPhotos[selectedPoint.id]) {
      setCurrentPhotoNumber((prev) => (prev + 1 > 38 ? 38 : prev + 1));
    }

    setShowCamera(false);
    setSelectedPoint(null);
  };

  const handleCameraClose = () => { setShowCamera(false); setSelectedPoint(null) }

  const getPointStatus = (pointId) => {
    if (capturedPhotos[pointId]) return "completed"
    if (pointId === currentPhotoNumber) return "active"
    if (pointId < currentPhotoNumber) return "missed"
    return "pending"
  }

  const completedCount = Object.keys(capturedPhotos).length
  const progress = (completedCount / 38) * 100

  function formatDate(dateStr) {
    if (!dateStr) return "-";
    try {
      return new Date(dateStr).toISOString().split("T")[0];
    } catch {
      return dateStr;
    }
  }

  async function savePdfToSpreadsheet(pdfBlob, pdfBase64) {
    try {
      const safeTanggal = formatDate(formData.tanggalAmbilFoto);
      const fileName = `Dokumentasi_${formData.kodeToko || "Toko"}_${safeTanggal}.pdf`;

      // 1. Download PDF ke browser (tetap ada seperti sebelumnya)
      const url = URL.createObjectURL(pdfBlob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);

      const user = JSON.parse(localStorage.getItem("user") || "{}");

      // 2. Payload utama yang dikirim ke backend
      const payload = {
        nomorUlok: formData.nomorUlok || "",
        namaToko: formData.namaToko || "",
        kodeToko: formData.kodeToko || "",
        cabang: formData.cabang || "",
        tanggalGo: formatDate(formData.tanggalGo),
        tanggalSt: formatDate(formData.tanggalSt),
        tanggalAmbilFoto: formatDate(formData.tanggalAmbilFoto),
        spkAwal: formatDate(formData.spkAwal),
        spkAkhir: formatDate(formData.spkAkhir),
        kontraktorSipil: formData.kontraktorSipil || "",
        kontraktorMe: formData.kontraktorMe || "",
        pdfBase64,
        emailPengirim: user.email || "",
      };

      // 3. Simpan TEMP (foto + data) seperti biasa
      await saveTemp(payload);

      // 4. Simpan PDF ke Drive & Sheet (save_toko)
      const json = await saveToko(payload);
      if (!json.ok) throw new Error(json.error || json.raw || "Gagal simpan PDF");

      const pdfUrl = json.pdfUrl; // 🔥 dapat dari backend

      // simpan flag berhasil
      localStorage.setItem("saved_ok", "1");
      showToast("success", "Berhasil disimpan ✅", 1500);

      // 5. RETURN lengkap untuk sendPdfToEmail()
      return {
        pdfBase64,
        filename: fileName,
        pdfUrl,    
        ...payload,  
      };

    } catch (err) {
      showToast("error", String(err));
      return null;
    }
  }


  return (
    <div className="floor-plan-container">
      {/* header progress */}
      <div className="floor-plan-header">
        <button onClick={onBackToForm} className="btn-back">← Kembali ke Form</button>
        <div className="store-info">
          <h2>{formData.namaToko} - {formData.kodeToko}</h2>
          <p>
            Tanggal:{" "}
            {formData.tanggalAmbilFoto
              ? new Date(formData.tanggalAmbilFoto).toISOString().split("T")[0]
              : "-"}
          </p>
        </div>
        <div className="progress-info">
          <span>Progress: {completedCount}/38 foto</span>
          <div className="progress-bar">
            <div className="progress-fill" style={{ width: `${progress}%` }}></div>
          </div>
        </div>
      </div>

      {/* floor plan image & pagination */}
      <div className="floor-plan-content">
        <div className="floor-plan-wrapper">
          <div className="floor-plan-image">
            <img src={getFloorPlanImage()} alt={`Floor Plan Halaman ${currentPage}`} className="floor-plan-bg" />
            {currentPagePoints.map((point) => (
              <button key={point.id} className={`photo-point ${getPointStatus(point.id)}`}
                style={{ left: `${point.x}%`, top: `${point.y}%`, position: "absolute", transform: "translate(-50%, -50%)" }}
                onClick={() => handlePointClick(point)}
                disabled={(point.id > currentPhotoNumber && !capturedPhotos[point.id]) || isLoading}
                title={`${point.id}. ${point.label}`}>
                {point.id}
                {capturedPhotos[point.id] && <span className="check-mark">✓</span>}
              </button>
            ))}
          </div>
          <div className="pagination-controls">
            <button className={`pagination-btn ${currentPage === 1 ? "active" : ""}`} onClick={() => setCurrentPage(1)}>1</button>
            <button className={`pagination-btn ${currentPage === 2 ? "active" : ""}`} onClick={() => setCurrentPage(2)}>2</button>
            <button className={`pagination-btn ${currentPage === 3 ? "active" : ""}`} onClick={() => setCurrentPage(3)}>3</button>
          </div>
        </div>

        {/* daftar foto */}
        <div className="photo-list-container">
          <h3>Daftar Foto ({completedCount}/38)</h3>
          <div className="photo-list">
            <div className="photo-grid">
              {allPhotoPoints.map((point) => (
                <div key={point.id} className={`photo-item ${getPointStatus(point.id)}`}>
                  <div className="photo-number">{point.id}</div>
                  <div className="photo-label">{point.label}</div>

                  {capturedPhotos[point.id] && (
                    <div className="photo-preview">
                      {/* ✅ cek apakah ada note atau url foto */}
                      {capturedPhotos[point.id].note ? (
                        <div className="photo-note">
                          {capturedPhotos[point.id].note}
                        </div>
                      ) : (
                        <img
                          src={capturedPhotos[point.id].url}
                          alt={`Foto ${point.id}`}
                          className="thumbnail"
                          onError={(e) => {
                            console.warn(
                              `Failed to load image ${point.id}:`,
                              capturedPhotos[point.id].url
                            );
                            e.target.style.display = "none";
                          }}
                        />
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>

      </div>

      {showCamera && selectedPoint && (
        <CameraCapture
          point={selectedPoint}
          nomorUlok={formData.nomorUlok}
          kodeToko={formData.kodeToko}   // 🔥 tambahkan ini
          onCapture={handlePhotoCapture}
          onClose={handleCameraClose} />
      )}

      {/* button selesai di bawah halaman */}
      {completedCount === 38 && (
        <div className="completion-section">
          <h2>🎉 Semua Foto Berhasil Diambil!</h2>
          <p>38 foto dokumentasi telah berhasil dikumpulkan.</p>

          <button
            className="btn-primary"
            onClick={async () => {

              // ======================================================
              // 🔥 1. CEK STATUS VALIDASI DULU (sebelum buat PDF)
              // ======================================================
              try {
                const res = await cekStatus(formData.nomorUlok);

                if (res?.status === "DISETUJUI") {
                  showToast("error", "Dokumen sudah DISETUJUI, tidak bisa disimpan ulang!");
                  return;
                }

                if (res?.status === "MENUNGGU VALIDASI") {
                  showToast("error", "Dokumen sedang MENUNGGU VALIDASI, tidak bisa disimpan ulang!");
                  return;
                }

                // Jika BELUM ADA atau REVISI → lanjut buat PDF

              } catch (err) {
                console.error("Gagal cek status:", err);
                showToast("error", "Gagal memeriksa status validasi.");
                return;
              }

              // ======================================================
              // 🔥 2. Jika aman → lanjutkan proses generate PDF
              // ======================================================
              setIsSaving(true);
              showToast("info", "Membuat PDF, Harap tunggu", 5000);

              // Buat worker baru
              const worker = new Worker(new URL("./pdf.worker.js", import.meta.url), {
                type: "module",
              });

              // ================================
              // 3. Listener hasil dari worker
              // ================================
              worker.onmessage = async (event) => {
                const { ok, pdfBlob, pdfBase64, error } = event.data;

                if (!ok) {
                  console.error("Gagal membuat PDF:", error);
                  showToast("error", `❌ Gagal membuat PDF: ${error}`);
                  setIsSaving(false);
                  worker.terminate();
                  return;
                }

                showToast("info", "PDF selesai, Mengirim email ke Validator", 5000);

                try {
                  // Simpan ke spreadsheet
                  const result = await savePdfToSpreadsheet(pdfBlob, pdfBase64);

                  if (!result) throw new Error("Gagal menyimpan PDF ke spreadsheet.");

                  const { filename } = result;

                  // Kirim email
                  const emailRes = await sendPdfToEmail(result.pdfBase64, result.pdfUrl, result.filename, formData);

                  if (emailRes?.ok) {
                    showToast("success", "✅ PDF berhasil disimpan & terkirim ke email");
                  } else {
                    showToast("error", "⚠️ PDF disimpan, tapi gagal kirim email.");
                  }

                } catch (err) {
                  console.error("Gagal simpan & kirim PDF:", err);
                  showToast("error", "❌ Terjadi kesalahan saat simpan/kirim PDF");
                } finally {
                  setIsSaving(false);
                  worker.terminate();
                }
              };

              // Jika worker error
              worker.onerror = (err) => {
                console.error("Worker error:", err);
                showToast("error", "❌ Terjadi error pada PDF worker.");
                setIsSaving(false);
                worker.terminate();
              };

              // ================================
              // 4. Kirim data ke worker untuk mulai generate PDF
              // ================================
              worker.postMessage({
                formData,
                capturedPhotos,
                allPhotoPoints,
              });

            }}
            disabled={isSaving}
          >
            {isSaving ? "Menyimpan..." : "Simpan & Kirim PDF"}
          </button>
        </div>
      )}


      {toast && (
        <div style={{position:"fixed",top:16,right:16,zIndex:2001,background:toast.type==="success"?"#16a34a":"#dc2626",color:"#fff",padding:"10px 14px",borderRadius:8,fontWeight:600}}>
          {toast.text}
        </div>
      )}

      {/* Ini adalah modal loading yang menyebabkan masalah */}
      {isLoading && (
        <div style={{
          position: "fixed",
          inset: 0,
          background: "rgba(0,0,0,0.4)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          zIndex: 3000 // zIndex ini lebih tinggi dari modal kamera
        }}>
          <div style={{
            background: "#fff",
            padding: "20px 30px",
            borderRadius: 8,
            fontWeight: 600,
            fontSize: "16px"
          }}>
            ⏳ Loading data foto yang tersimpan...
          </div>
        </div>
      )}
    </div>
  )
}

export default FloorPlan