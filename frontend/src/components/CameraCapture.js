"use client"

import { useState, useRef, useEffect, useCallback  } from "react"
import { saveTemp } from "../api";

const CameraCapture = ({ point, nomorUlok, onCapture, onClose }) => {
  const [capturedImage, setCapturedImage] = useState(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [isCameraReady, setIsCameraReady] = useState(false) // ✅ status kamera
  const videoRef = useRef(null)
  const canvasRef = useRef(null)
  const [isUploading, setIsUploading] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const streamRef = useRef(null);
  

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    setIsCameraReady(false);
  }, []); // ✅ dependency kosong → stabil & tidak retrigger effect


  useEffect(() => {
    startCamera();
    return () => stopCamera();
  }, [stopCamera]);


  const startCamera = async () => {
    try {
      const mediaStream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "environment",
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });

      // ✅ simpan ke ref (bukan hanya state)
      streamRef.current = mediaStream;

      if (videoRef.current) {
        videoRef.current.srcObject = mediaStream;
        videoRef.current.onloadedmetadata = () => {
          console.log(
            "Camera ready:",
            videoRef.current.videoWidth,
            videoRef.current.videoHeight
          );
          setIsCameraReady(true); // ✅ kamera siap
        };
      }
    } catch (error) {
      console.error("Error accessing camera:", error);
      alert("Tidak dapat mengakses kamera. Pastikan izin kamera telah diberikan.");
    }
  };


  const capturePhoto = () => {
    if (!videoRef.current || !canvasRef.current) return

    const video = videoRef.current
    const canvas = canvasRef.current
    const ctx = canvas.getContext("2d")

    if (video.videoWidth === 0 || video.videoHeight === 0) {
      alert("Kamera belum siap, coba lagi.")
      return
    }

    setIsCapturing(true)

    // ==== 🔥 RESIZE FOTO MAKS 1280px (ANTI OOM) ====
    const MAX_SIZE = 1280
    let w = video.videoWidth
    let h = video.videoHeight

    if (w > MAX_SIZE || h > MAX_SIZE) {
      if (w > h) {
        h = (h / w) * MAX_SIZE
        w = MAX_SIZE
      } else {
        w = (w / h) * MAX_SIZE
        h = MAX_SIZE
      }
    }

    canvas.width = w
    canvas.height = h

    // gambar ulang sesuai ukuran baru
    ctx.drawImage(video, 0, 0, w, h)

    // ==== 🔥 SIMPAN FOTO DENGAN KOMPRESI ====
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          console.error("Gagal membuat blob dari canvas")
          setIsCapturing(false)
          return
        }

        const url = URL.createObjectURL(blob)
        setCapturedImage({ blob, url })

        setIsCapturing(false)
      },
      "image/jpeg",
      0.7 // kualitas 70% → tetap jernih, ukuran kecil
    )
  }


  const confirmCapture = async () => {
    if (!capturedImage) return;

    setIsSaving(true); // ⏳ mulai loading

    // === 1) Tampilkan preview cepat agar UI terasa instan ===
    const previewUrl = URL.createObjectURL(capturedImage.blob);
    onCapture({
      url: previewUrl,
      timestamp: new Date().toISOString(),
      point,
    });

    try {
      let payload = {
        nomorUlok,
        photoId: point.id,
        photoNote: null,
        photoBase64: null,
      };

      // === 2) Tentukan apakah foto normal atau "Tidak Bisa Difoto" ===
      if (capturedImage === "TIDAK_BISA_DIFOTO") {
        // 👉 user menekan tombol "Tidak Bisa Difoto"
        payload.photoNote = "TIDAK BISA DIFOTO";
      } else {
        // 👉 Foto normal → convert ke base64
        const base64 = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onloadend = () => resolve(reader.result);
          reader.onerror = reject;
          reader.readAsDataURL(capturedImage.blob);
        });

        payload.photoBase64 = base64;
      }

      // === 3) Simpan ke backend (Drive + Spreadsheet) ===
      const res = await saveTemp(payload);

      if (!res?.ok) {
        throw new Error(res.error || "Server gagal menyimpan foto");
      }

      console.log(`✔ Foto ${point.id} tersimpan ke Drive & Spreadsheet`);

    } catch (err) {
      console.error("❌ Gagal menyimpan foto:", err);
      alert("Gagal menyimpan foto. Silakan coba lagi.");
      retakePhoto(); // kembali ke kamera
    } finally {
      setIsSaving(false); // ⏳ stop loading
    }
  };

  const retakePhoto = () => {
    if (capturedImage?.url) {
      URL.revokeObjectURL(capturedImage.url)
    }
    setCapturedImage(null)
  }

  const handleClose = () => {
    stopCamera()
    if (capturedImage?.url) {
      URL.revokeObjectURL(capturedImage.url)
    }
    onClose()
  }

  return (
    <div className="camera-modal">
      <div className="camera-container">
        <div className="camera-header">
          <h3>
            Foto #{point.id}: {point.label}
          </h3>
          <button onClick={handleClose} className="btn-close">
            ×
          </button>
        </div>

        <div className="camera-content">
          {!capturedImage ? (
            <div className="camera-preview">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="camera-video"
              />
              <div className="camera-overlay">
                <div className="camera-frame"></div>
              </div>
            </div>
          ) : (
            <div className="photo-preview">
              <img
                src={capturedImage.url}
                alt="Captured"
                className="captured-image"
              />
            </div>
          )}
          <canvas ref={canvasRef} style={{ display: "none" }} />
        </div>

        <div className="camera-controls">
          {!capturedImage ? (
            <div className="capture-actions">
              <button
                onClick={capturePhoto}
                disabled={isCapturing || !isCameraReady} // ✅ disable kalau kamera belum siap
                className="btn-capture"
              >
                {isCapturing
                  ? "Mengambil..."
                  : !isCameraReady
                  ? "Menunggu Kamera..."
                  : "📷 Ambil Foto"}
              </button>
              
              {/* Upload Foto */}
              <label className={`btn-secondary upload-label ${isUploading ? "disabled" : ""}`}>
                {isUploading ? "⏳ Mengunggah..." : "📤 Upload Foto"}
                <input
                  type="file"
                  accept="image/*"
                  style={{ display: "none" }}
                  disabled={isUploading} // 🔒 disable input saat sedang upload
                  onChange={async (e) => {
                    const file = e.target.files[0];
                    if (!file) return;

                    const reader = new FileReader();
                    reader.onloadend = async () => {
                      const base64 = reader.result;
                      try {
                        setIsUploading(true); // 🔥 mulai loading
                        await saveTemp({
                          nomorUlok,
                          photoId: point.id,
                          photoBase64: base64,
                        });
                        onCapture({
                          url: base64, // langsung preview
                          timestamp: new Date().toISOString(),
                          point,
                        });
                        console.log(`Foto ${point.id} berhasil diupload`);
                      } catch (err) {
                        console.error("Gagal upload foto:", err);
                        alert("❌ Gagal mengunggah foto");
                      } finally {
                        setIsUploading(false); // 🔥 selesai loading
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                />
              </label>

              {/* Tombol 🚫 Tidak Bisa Difoto */}
              <button
                onClick={async () => {
                  try {
                    setIsProcessing(true); // 🔥 mulai loading
                    await saveTemp({
                      nomorUlok,
                      photoId: point.id,
                      photoNote: "TIDAK BISA DIFOTO", // backend akan simpan gambar default
                    });
                    onCapture({
                      url: "/fototidakbisadiambil.jpeg", // preview lokal dari public/
                      timestamp: new Date().toISOString(),
                      point,
                    });
                    stopCamera();
                  } catch (err) {
                    console.error("Gagal simpan foto default:", err);
                    alert("❌ Gagal menyimpan foto default");
                  } finally {
                    setIsProcessing(false); // 🔥 selesai loading
                  }
                }}
                className="btn-secondary"
                disabled={isProcessing} // disable tombol saat proses
              >
                {isProcessing ? "⏳ Memproses..." : "🚫 Tidak Bisa Difoto"}
              </button>

            </div>
          ) : (
            <div className="capture-actions">
              <button onClick={retakePhoto} className="btn-secondary">
                🔄 Ambil Ulang
              </button>
              <button onClick={confirmCapture}
                disabled={isSaving}
                className="btn-primary">
                {isSaving ? "⏳ Menyimpan..." : "✓ Gunakan Foto"}
              </button>
            </div>
          )}
        </div>

      </div>
    </div>
  )
}

export default CameraCapture
