/* eslint-disable no-restricted-globals */

import jsPDF from "jspdf"

// === helper konversi blob → base64 ===
function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = reject
    reader.readAsDataURL(blob)
  })
}

// === helper format tanggal ISO ke YYYY-MM-DD ===
function formatDate(dateStr) {
  if (!dateStr) return "-"
  try {
    return new Date(dateStr).toISOString().split("T")[0]
  } catch {
    return dateStr
  }
}

// === generate PDF (fungsi ini diambil dari FloorPlan.js) ===
// Kita modifikasi sedikit untuk menerima `jsPDF` dan data sebagai argumen
const generatePDFReport = async (
  formData,
  capturedPhotos,
  allPhotoPoints
) => {
  const pdf = new jsPDF("p", "mm", "a4") // Langsung gunakan jsPDF yang di-import
  const pageWidth = pdf.internal.pageSize.getWidth()
  const pageHeight = pdf.internal.pageSize.getHeight()
  const margin = 15

  const drawHeader = () => {
    pdf.setFillColor(185, 28, 28)
    pdf.rect(0, 0, pageWidth, 30, "F")
    pdf.setTextColor(255, 255, 255)
    pdf.setFontSize(16)
    pdf.setFont("helvetica", "bold")
    pdf.text("FOTO DOKUMENTASI BANGUNAN TOKO BARU", pageWidth / 2, 18, {
      align: "center",
    })
  }
  const drawFooter = (pageNumber) => {
    pdf.setFontSize(8)
    pdf.setTextColor(150, 150, 150)
    pdf.text(`Halaman ${pageNumber}`, pageWidth - margin, pageHeight - 10, {
      align: "right",
    })
  }

  let currentPageNumber = 1
  drawHeader()
  drawFooter(currentPageNumber)
  let yPos = 40

  // tabel info
  const infoData = [
    ["NOMOR ULOK", formData.nomorUlok || "", "CABANG", formData.cabang || ""],
    ["NAMA TOKO", formData.namaToko || "", "TANGGAL ST", formatDate(formData.tanggalSt)],
    ["KODE TOKO", formData.kodeToko || "", "TANGGAL AMBIL FOTO", formatDate(formData.tanggalAmbilFoto)],
    ["TANGGAL GO", formatDate(formData.tanggalGo), "SPK AKHIR", formatDate(formData.spkAkhir)],
    ["SPK AWAL", formatDate(formData.spkAwal), "KONTRAKTOR ME", formData.kontraktorMe || ""],
    ["KONTRAKTOR SIPIL", formData.kontraktorSipil || "", "", ""],
  ]
  const cellWidth = (pageWidth - 2 * margin) / 4
  const cellHeight = 7
  pdf.setFontSize(8)

  infoData.forEach((row, rowIndex) => {
    const currentY = yPos + rowIndex * cellHeight
    row.forEach((cell, colIndex) => {
      const currentX = margin + colIndex * cellWidth
      if (colIndex % 2 === 0) {
        pdf.setFillColor(220, 38, 38)
        pdf.setFont("helvetica", "bold")
        pdf.setTextColor(255, 255, 255)
      } else {
        pdf.setFillColor(255, 255, 255)
        pdf.setFont("helvetica", "normal")
        pdf.setTextColor(0, 0, 0)
      }
      pdf.rect(currentX, currentY, cellWidth, cellHeight, "FD")
      pdf.text(cell, currentX + 2, currentY + 5)
    })
  })
  yPos += infoData.length * cellHeight + 10

  // judul foto
  pdf.setFontSize(12)
  pdf.setFont("helvetica", "bold")
  pdf.setTextColor(185, 28, 28)
  pdf.text("DOKUMENTASI FOTO", margin, yPos)
  yPos += 8

  // grid foto
  const photosPerRow = 3
  const photoWidth = (pageWidth - 2 * margin - (photosPerRow - 1) * 4) / photosPerRow
  const photoHeight = photoWidth * 0.75
  const photoSpacing = 4
  const captionHeight = 12
  const rowHeight = photoHeight + captionHeight + photoSpacing

  let currentCol = 0
  const sortedPhotoPoints = allPhotoPoints.sort((a, b) => a.id - b.id)

  for (const point of sortedPhotoPoints) {
    if (yPos + rowHeight > pageHeight - 20) {
      currentPageNumber++
      pdf.addPage()
      drawHeader()
      drawFooter(currentPageNumber)
      yPos = 40
      currentCol = 0
    }

    const startX = margin + currentCol * (photoWidth + photoSpacing)
    pdf.setDrawColor(200, 200, 200)
    pdf.rect(startX, yPos, photoWidth, photoHeight)

    const photo = capturedPhotos[point.id]
    if (photo) {
      if (photo.note) {
        pdf.setFontSize(8)
        pdf.setTextColor(255, 0, 0)
        pdf.text(photo.note, startX + 5, yPos + photoHeight / 2)
        pdf.setTextColor(0, 0, 0)
      } else if (photo.url) {
        try {
          pdf.addImage(
            photo.url,
            "JPEG",
            startX + 1,
            yPos + 1,
            photoWidth - 2,
            photoHeight - 2
          )
        } catch (error) {
          console.warn(`Error adding image ${point.id} to PDF:`, error)
          pdf.setFontSize(8)
          pdf.text("Error loading image", startX + 5, yPos + photoHeight / 2)
        }
      } else {
        pdf.setFontSize(8)
        pdf.text("Foto belum diambil.", startX + 5, yPos + photoHeight / 2)
      }
    } else {
      pdf.setFontSize(8)
      pdf.text("Foto belum diambil.", startX + 5, yPos + photoHeight / 2)
    }

    const captionY = yPos + photoHeight + 4
    pdf.setFontSize(7)
    pdf.setFont("helvetica", "bold")
    pdf.setTextColor(185, 28, 28)
    const idText = `${point.id}. `
    pdf.text(idText, startX, captionY)

    pdf.setFont("helvetica", "normal")
    pdf.setTextColor(0, 0, 0)
    const labelText = pdf.splitTextToSize(
      point.label,
      photoWidth - pdf.getTextWidth(idText)
    )
    pdf.text(labelText, startX + pdf.getTextWidth(idText), captionY)

    currentCol++
    if (currentCol >= photosPerRow) {
      currentCol = 0
      yPos += rowHeight
    }
  }

  return pdf.output("blob")
}

// Ini adalah listener utama worker
self.onmessage = async (event) => {
  const { formData, capturedPhotos, allPhotoPoints } = event.data

  try {
    // 1. Buat PDF (proses berat)
    const pdfBlob = await generatePDFReport(
      formData,
      capturedPhotos,
      allPhotoPoints
    )

    // 2. Konversi ke Base64 (proses berat)
    const pdfBase64 = await blobToBase64(pdfBlob)

    // 3. Kirim hasilnya KEMBALI ke main thread
    // Kita kirim pdfBlob untuk di-download, dan pdfBase64 untuk dikirim ke API
    self.postMessage({ ok: true, pdfBlob, pdfBase64 })
  } catch (error) {
    console.error("Worker PDF error:", error)
    self.postMessage({ ok: false, error: error.message })
  }
}