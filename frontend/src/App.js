"use client";
import { useState, useEffect } from "react";
import "./App.css";
import DataForm from "./components/DataForm";
import FloorPlan from "./components/FloorPlan";
import Login from "./components/Login";
import { getUser, logout } from "./api";
import WarningModal from "./components/WarningModal";

function App() {
  const [currentStep, setCurrentStep] = useState(1);
  const [user, setUser] = useState(null);
  const [warning, setWarning] = useState("");

  const [formData, setFormData] = useState({
    namaToko: "",
    kodeToko: "",
    tanggalGo: "",
    spkAwal: "",
    kontraktorSipil: "",
    cabang: "",
    tanggalSt: "",
    tanggalAmbilFoto: "",
    spkAkhir: "",
    kontraktorMe: "",
  });

  const [photos, setPhotos] = useState({});

  // 🔹 Saat pertama kali buka halaman
  useEffect(() => {
    setUser(getUser());
  }, []);

  // ============================================================
  // 🕒 AUTO LOGOUT JIKA SUDAH LEWAT JAM 18:00 WIB
  // ============================================================
  useEffect(() => {
    if (!user) return;

    const checkSessionTimeout = () => {
      const now = new Date();

      // Ubah waktu lokal ke WIB (UTC+7)
      const utc = now.getTime() + now.getTimezoneOffset() * 60000;
      const wib = new Date(utc + 7 * 60 * 60000);

      const hour = wib.getHours();
      const minute = wib.getMinutes();

      // Jika sudah jam 18:00 WIB atau lebih → logout otomatis
      if (hour >= 18) {
        const currentTime = `${hour.toString().padStart(2, "0")}:${minute
          .toString()
          .padStart(2, "0")}`;
        setWarning(
          `Sesi Anda telah berakhir.\nLogin hanya dapat dilakukan pada jam operasional 06.00–18.00 WIB.\nSekarang pukul ${currentTime} WIB.`
        );
      }
    };

    // Cek langsung saat login dan tiap 1 menit sekali
    checkSessionTimeout();
    const interval = setInterval(checkSessionTimeout, 60000);
    return () => clearInterval(interval);
  }, [user]);
  // ============================================================

  const handleFormSubmit = (data) => {
    setFormData(data);
    setCurrentStep(2);
  };

  const handlePhotoComplete = (photoData) => setPhotos(photoData);
  const handleBackToForm = () => setCurrentStep(1);

  // 🔹 Logout langsung dari modal warning
  const handleLogoutNow = () => {
    logout();
    localStorage.clear();
    sessionStorage.clear();
    setWarning("");
    window.location.reload();
  };

  // ============================================================
  // 🔸 Tampilan Halaman
  // ============================================================
  if (!user) {
    return <Login onSuccess={() => setUser(getUser())} />;
  }

  return (
    <div className="App">
      <header className="app-header">
        {/* Baris 1: Judul utama */}
        <div className="header-top">
          <h1>FOTO DOKUMENTASI BANGUNAN TOKO BARU ALFAMART</h1>
        </div>

        {/* Baris 2: kiri = Building & Maintenance, kanan = Logout */}
        <div className="header-bottom">
          <span className="header-left">
            Building & Maintenance — {user?.cabang || ""}
          </span>
          <span className="header-center"></span>
          <button
            className="btn-logout"
            onClick={() => {
              logout();
              window.location.reload();
            }}
          >
            Logout
          </button>
        </div>
      </header>

      <main className="main-content">
        {currentStep === 1 ? (
          <DataForm onSubmit={handleFormSubmit} initialData={formData} />
        ) : (
          <FloorPlan
            formData={formData}
            onPhotoComplete={handlePhotoComplete}
            onBackToForm={handleBackToForm}
            photos={photos}
          />
        )}
      </main>

      {/* ⚠️ Modal muncul otomatis saat jam operasional berakhir */}
      <WarningModal
        title="Warning"
        message={warning}
        onClose={handleLogoutNow}
      />
    </div>
  );
}

export default App;
