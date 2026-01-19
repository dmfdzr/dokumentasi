from fastapi import FastAPI, Request, Form
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse
from dotenv import load_dotenv
from google.oauth2 import service_account
from googleapiclient.discovery import build
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2.credentials import Credentials

from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from email.mime.base import MIMEBase
from email import encoders

import os, base64, io, re
from datetime import datetime
from googleapiclient.http import MediaIoBaseUpload

from datetime import datetime, timedelta
import time
from googleapiclient.errors import HttpError
from googleapiclient.http import MediaIoBaseUpload, MediaIoBaseDownload
from urllib.parse import quote

from fastapi import Response
from datetime import datetime, timedelta, timezone
import uvicorn

# =========================
# 1) ENV & Google Clients
# =========================
load_dotenv()

SERVICE_ACCOUNT_FILE = os.getenv("GOOGLE_SERVICE_ACCOUNT_KEY", "service_account.json")
SHEET_ID   = os.getenv("SHEET_ID")
FOLDER_ID  = os.getenv("FOLDER_ID")
DEFAULT_PHOTO_ID = os.getenv("DEFAULT_PHOTO_ID")

# Simpan cache sheet di memory server
SHEET_CACHE = {}

CLIENT_ID     = os.getenv("GOOGLE_CLIENT_ID")
CLIENT_SECRET = os.getenv("GOOGLE_CLIENT_SECRET")
REFRESH_TOKEN = os.getenv("GOOGLE_REFRESH_TOKEN")

SCOPES = [
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/gmail.send",
]

creds_sa = service_account.Credentials.from_service_account_file(
    SERVICE_ACCOUNT_FILE, scopes=SCOPES
)
sheets = build("sheets", "v4", credentials=creds_sa)
drive  = build("drive",  "v3", credentials=creds_sa)

def gmail_service():
    creds = Credentials(
        None,
        refresh_token=REFRESH_TOKEN,
        client_id=CLIENT_ID,
        client_secret=CLIENT_SECRET,
        token_uri="https://oauth2.googleapis.com/token",
        scopes=["https://www.googleapis.com/auth/gmail.send"],
    )
    creds.refresh(GoogleRequest())
    return build("gmail", "v1", credentials=creds)

# =========================
# 2) FastAPI & CORS
# =========================
app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "https://dokumentasi-bangunan.vercel.app",
        "https://dokumentasi-bangunan.onrender.com",
        "http://localhost:3000"
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# =========================
# 3) Helpers
# =========================
def read_sheet(sheet_name: str):
    """Baca Google Sheet dengan cache 30 detik dan retry otomatis saat rate limit."""
    global SHEET_CACHE
    now = datetime.now()

    # 🔹 1. Cek cache (valid 30 detik)
    if sheet_name in SHEET_CACHE:
        cache_entry = SHEET_CACHE[sheet_name]
        if now - cache_entry["time"] < timedelta(seconds=30):
            # Cache masih valid
            return cache_entry["data"]

    # 🔹 2. Fetch dari API dengan retry (backoff 1s, 2s, 4s)
    for attempt in range(3):
        try:
            res = sheets.spreadsheets().values().get(
                spreadsheetId=SHEET_ID,
                range=sheet_name
            ).execute()
            rows = res.get("values", [])

            # Simpan ke cache
            SHEET_CACHE[sheet_name] = {"data": rows, "time": now}
            return rows

        except HttpError as e:
            # Rate limit 429 → tunggu dan retry
            if e.resp.status == 429:
                wait = 2 ** attempt
                print(f"Rate limit untuk {sheet_name}, tunggu {wait} detik...")
                time.sleep(wait)
                continue
            else:
                print(f"Gagal baca sheet {sheet_name}: {e}")
                return []

        except Exception as e:
            print(f"Error read_sheet({sheet_name}): {e}")
            return []

    # 🔹 3. Kalau 3x gagal, return kosong
    print(f"Gagal baca sheet {sheet_name} setelah 3 percobaan.")
    return []

def append_row(sheet_name: str, values: list):
    sheets.spreadsheets().values().append(
        spreadsheetId=SHEET_ID,
        range=sheet_name,
        valueInputOption="USER_ENTERED",
        body={"values": [values]},
    ).execute()

def update_row(sheet_name: str, row_index: int, values: list):
    rng = f"{sheet_name}!A{row_index}:ZZ{row_index}"
    sheets.spreadsheets().values().update(
        spreadsheetId=SHEET_ID,
        range=rng,
        valueInputOption="USER_ENTERED",
        body={"values": [values]},
    ).execute()

def log_login(username: str, password: str, status: str):
    """Mencatat log login ke sheet 'login_dokumentasi'."""
    sheet_name = "login_dokumentasi"
    
    # 1. Pastikan sheet dan header ada
    try:
        res = sheets.spreadsheets().values().get(
            spreadsheetId=SHEET_ID,
            range=sheet_name
        ).execute()
        rows = res.get("values", [])
    except HttpError:
        rows = [] # Jika sheet belum ada

    headers = ["Timestamp", "Username", "Password (Cabang)", "Status Login"]
    
    if not rows or rows[0] != headers:
        # Buat header jika sheet kosong atau header salah
        try:
            sheets.spreadsheets().values().update(
                spreadsheetId=SHEET_ID,
                range=f"{sheet_name}!A1",
                valueInputOption="RAW",
                body={"values": [headers]}
            ).execute()
        except Exception as e:
            print(f"Gagal buat header log: {e}")
            return
            
    # 2. Tambahkan baris log baru
    now_wib = datetime.now(timezone.utc) + timedelta(hours=7) # WIB
    log_row = [
        now_wib.isoformat().split(".")[0], # Timestamp rapi
        username,
        password,
        status
    ]
    
    try:
        append_row(sheet_name, log_row)
    except Exception as e:
        print(f"Gagal append log: {e}")

def to_ymd(val):
    if not val: return ""
    try:
        return datetime.fromisoformat(str(val).replace("Z","")).strftime("%Y-%m-%d")
    except:
        # try cut yyyy-mm-dd
        m = re.match(r"^(\d{4}-\d{2}-\d{2})", str(val))
        return m.group(1) if m else str(val)

def extract_file_id_from_url(url: str):
    if not url: return None
    m = re.search(r"/d/([A-Za-z0-9_\-]+)", url)
    if m: return m.group(1)
    m = re.search(r"[?&]id=([A-Za-z0-9_\-]+)", url)
    if m: return m.group(1)
    # if it already looks like an id
    if re.fullmatch(r"[A-Za-z0-9_\-]{20,}", url):
        return url
    return None


def get_services():
    """Gunakan refresh token untuk Drive dan Sheet."""
    scopes = [
        "https://www.googleapis.com/auth/drive.file",
        "https://www.googleapis.com/auth/spreadsheets",
    ]

    creds = Credentials(
        None,
        refresh_token=REFRESH_TOKEN,
        client_id=CLIENT_ID,
        client_secret=CLIENT_SECRET,
        token_uri="https://oauth2.googleapis.com/token",
        scopes=scopes,
    )

    try:
        creds.refresh(GoogleRequest())
    except Exception as e:
        print(f"Refresh token gagal: {e}")
        raise e

    drive_service = build("drive", "v3", credentials=creds)
    sheets_service = build("sheets", "v4", credentials=creds)
    return drive_service, sheets_service



def drive_file_public_url(file_id: str):
    """Konversi fileId menjadi URL view langsung"""
    return f"https://drive.google.com/uc?export=view&id={file_id}"

def save_image_to_drive(base64_data: str, filename: str) -> str:
    """
    Upload gambar base64 ke folder Drive user.
    - Hapus file lama (dengan nama sama).
    - Upload baru.
    - TIDAK dibuat public (tetap private, diakses via API backend).
    - Return file_id (bukan URL).
    """
    try:
        drive_service, _ = get_services()

        # 1) Hapus file lama dengan nama sama di folder yang sama
        query = (
            f"name='{filename}' and '{FOLDER_ID}' in parents and trashed=false"
        )
        existing = drive_service.files().list(
            q=query, fields="files(id)"
        ).execute()

        for f in existing.get("files", []):
            try:
                drive_service.files().delete(fileId=f["id"]).execute()
                print(f"File lama '{filename}' dihapus")
            except Exception as e:
                print(f"Gagal hapus file lama '{filename}': {e}")

        # 2) Decode base64 → upload file baru
        clean = base64_data.split(",")[-1]
        raw = base64.b64decode(clean)

        media = MediaIoBaseUpload(
            io.BytesIO(raw),
            mimetype="image/jpeg",
            resumable=False
        )

        metadata = {
            "name": filename,
            "parents": [FOLDER_ID]
        }

        uploaded = drive_service.files().create(
            body=metadata,
            media_body=media,
            fields="id"
        ).execute()

        file_id = uploaded.get("id")
        if not file_id:
            print("Upload gagal: file_id kosong")
            return ""

        # TIDAK perlu set permission publik lagi
        return file_id

    except Exception as e:
        print(f"Gagal upload foto ke Drive: {e}")
        return ""


def get_drive_file_base64(file_id: str, mime_hint="image/jpeg"):
    """Ambil konten file dari Google Drive dan ubah jadi base64.
       Jika file tidak ditemukan, fallback ke DEFAULT_PHOTO_ID.
    """
    try:
        drive_service, _ = get_services()
        # ✅ Coba ambil file dari Drive
        req = drive_service.files().get_media(fileId=file_id)
        fh = io.BytesIO()
        downloader = MediaIoBaseDownload(fh, req)
        done = False
        while not done:
            status, done = downloader.next_chunk()
        content = fh.getvalue()
        b64 = base64.b64encode(content).decode("utf-8")
        return f"data:{mime_hint};base64,{b64}"

    except HttpError as e:
        # 🔹 Kalau file dihapus, fallback ke default foto
        if e.resp.status == 404:
            print(f"File {file_id} tidak ditemukan, pakai foto default.")
            return get_drive_file_base64(DEFAULT_PHOTO_ID, mime_hint)
        else:
            print(f"Error ambil file {file_id}: {e}")
            return ""
    except Exception as e:
        print(f"Gagal ambil base64 dari Drive: {e}")
        return ""

def send_email(to, subject, html_body, attachment_bytes=None, filename="dokumentasi.pdf"):
    svc = gmail_service()
    msg = MIMEMultipart()
    msg["to"] = to
    msg["subject"] = subject
    msg.attach(MIMEText(html_body, "html"))

    if attachment_bytes:
        part = MIMEBase("application", "pdf")
        part.set_payload(attachment_bytes)
        encoders.encode_base64(part)
        part.add_header("Content-Disposition", f'attachment; filename="{filename}"')
        msg.attach(part)

    raw = base64.urlsafe_b64encode(msg.as_bytes()).decode("utf-8")
    svc.users().messages().send(userId="me", body={"raw": raw}).execute()

def get_all_validator_emails():
    rows = read_sheet("Cabang")
    if not rows: return []
    headers = rows[0]
    jabatan_idx = headers.index("JABATAN")
    email_idx   = headers.index("EMAIL_SAT")
    emails = []
    for r in rows[1:]:
        if len(r) > max(jabatan_idx, email_idx):
            if str(r[jabatan_idx]).strip().upper() == "BRANCH BUILDING SUPPORT DOKUMENTASI":
                em = str(r[email_idx]).strip()
                if em:
                    emails.append(em)
    return emails


# =========================
# 4) Endpoints — Data Core
# =========================

# --- Login (cek di sheet "Cabang") ---
@app.post("/auth/login")
async def auth_login(req: Request):
    body = await req.json()
    username = (body.get("username") or "").strip()
    password = (body.get("password") or "").strip()

    rows = read_sheet("Cabang")
    if not rows:
        # Jika sheet kosong, log dan return error generik
        log_login(username, password, "FAILED: Sheet Cabang Kosong")
        return {"ok": False, "message": "Username atau password salah"}

    headers = rows[0]
    email_idx   = headers.index("EMAIL_SAT")
    cabang_idx  = headers.index("CABANG")
    jabatan_idx = headers.index("JABATAN")
    nama_idx    = headers.index("NAMA LENGKAP")

    # Jabatan yang diizinkan
    ALLOWED_ROLES = ["BRANCH BUILDING SUPPORT", "BRANCH BUILDING COORDINATOR"]

    for r in rows[1:]:
        if len(r) > max(email_idx, cabang_idx, jabatan_idx, nama_idx):
            
            # Cek Username dan Password (Cabang)
            if str(r[email_idx]).strip() == username and str(r[cabang_idx]).strip() == password:
                
                user_jabatan = str(r[jabatan_idx]).strip().upper()
                
                # Cek Jabatan
                if user_jabatan in ALLOWED_ROLES:
                    # ✅ Sukses
                    log_login(username, password, "SUCCESS")
                    return {"ok": True, "message": "Login berhasil", "user": {
                        "email": r[email_idx], "cabang": r[cabang_idx], "nama": r[nama_idx], "jabatan": r[jabatan_idx]
                    }}
                else:
                    # ❌ Jabatan tidak diizinkan
                    log_login(username, password, f"FAILED: Jabatan Ditolak ({user_jabatan})")
                    return {"ok": False, "message": "Jabatan tidak diizinkan"}
    
    # ❌ Username/Password salah
    log_login(username, password, "FAILED: Username/Password Salah")
    return {"ok": False, "message": "Username atau password salah"}

# --- Ambil SPK (sheet: SPK_DATA) ---
@app.post("/spk-data")
async def spk_data(req: Request):
    body = await req.json()
    cabang_filter = (body.get("cabang") or "").strip()
    rows = read_sheet("SPK_DATA")
    if not rows: return {"ok": True, "data": []}
    headers = rows[0]

    def idx(name):
        return headers.index(name) if name in headers else None

    nomor_idx = idx("Nomor Ulok")
    cabang_idx = idx("Cabang")
    sipil_idx = idx("Nama Kontraktor")
    # jika ada dua kolom "Nama Kontraktor", ambil yang terakhir untuk ME
    me_idx = len([h for h in headers if h == "Nama Kontraktor"])  # count
    if me_idx >= 2:
        me_idx = len(headers) - 1 - headers[::-1].index("Nama Kontraktor")
    else:
        me_idx = sipil_idx

    awal_idx = idx("Waktu Mulai")
    akhir_idx = idx("Waktu Selesai")
    nama_toko_idx = idx("Nama_Toko")

    out = []
    for r in rows[1:]:
        if not r or len(r) <= max(nomor_idx or 0, cabang_idx or 0): continue
        if cabang_filter and str(r[cabang_idx]).strip() != cabang_filter:
            continue
        out.append({
            "nomorUlok": r[nomor_idx] if nomor_idx is not None and len(r) > nomor_idx else "",
            "cabang": r[cabang_idx] if cabang_idx is not None and len(r) > cabang_idx else "",
            "kontraktorSipil": r[sipil_idx] if sipil_idx is not None and len(r) > sipil_idx else "",
            "kontraktorMe": r[me_idx] if me_idx is not None and len(r) > me_idx else "",
            "spkAwal": to_ymd(r[awal_idx]) if awal_idx is not None and len(r) > awal_idx else "",
            "spkAkhir": to_ymd(r[akhir_idx]) if akhir_idx is not None and len(r) > akhir_idx else "",
            "namaToko": r[nama_toko_idx] if nama_toko_idx is not None and len(r) > nama_toko_idx else "",
        })
    return {"ok": True, "data": out}

@app.get("/view-photo/{file_id}")
async def view_photo(file_id: str):
    """
    Stream gambar dari Google Drive ke browser.
    - Menggunakan OAuth user (get_services)
    - File tetap private di Drive perusahaan.
    """
    try:
        drive_service, _ = get_services()
        req = drive_service.files().get_media(fileId=file_id)

        fh = io.BytesIO()
        downloader = MediaIoBaseDownload(fh, req)
        done = False
        while not done:
            status, done = downloader.next_chunk()

        fh.seek(0)
        return Response(content=fh.read(), media_type="image/jpeg")

    except Exception as e:
        print(f"Error view_photo({file_id}): {e}")
        return Response(status_code=404)

# Convert semua jenis Google Drive URL menjadi direct-view
def convert_to_direct_url(url: str) -> str:
    if not url:
        return ""

    # Ambil file ID dari berbagai format URL
    match = re.search(r"[-\w]{25,}", url)
    if not match:
        return url

    fid = match.group(0)
    return f"https://drive.google.com/uc?export=view&id={fid}"


# Ambil direct-view URL dari file ID
def drive_file_public_url(file_id: str):
    return f"https://drive.google.com/uc?export=view&id={file_id}"


# --- Simpan TEMP (foto → Drive, data → dokumentasi_temp) ---
@app.post("/save-temp")
async def save_temp(req: Request):
    try:
        data = await req.json()
        nomor_ulok = (data.get("nomorUlok") or "").strip()
        if not nomor_ulok:
            return {"ok": False, "error": "nomorUlok required"}

        drive_service, sheets_service = get_services()
        sheet_name = "dokumentasi_temp"

        # Ambil data sheet
        res = sheets_service.spreadsheets().values().get(
            spreadsheetId=SHEET_ID,
            range=sheet_name
        ).execute()
        rows = res.get("values", [])

        # Jika sheet baru → buat header
        if not rows:
            headers = [
                "Timestamp", "Nomor Ulok", "Nama Toko", "Kode Toko", "Cabang",
                "Tanggal GO", "Tanggal ST", "Tanggal Ambil Foto", "SPK Awal", "SPK Akhir",
                "Kontraktor Sipil", "Kontraktor ME", "Email Pengirim"
            ] + [f"Photo{i}" for i in range(1, 39)]
            sheets_service.spreadsheets().values().update(
                spreadsheetId=SHEET_ID,
                range=f"{sheet_name}!A1",
                valueInputOption="RAW",
                body={"values": [headers]}
            ).execute()
            rows = [headers]

        headers = rows[0]
        nomor_idx = headers.index("Nomor Ulok")

        # Cari baris lama
        found_row = None
        for i, r in enumerate(rows[1:], start=2):
            if len(r) > nomor_idx and str(r[nomor_idx]).strip() == nomor_ulok:
                found_row = i
                break

        old = rows[found_row - 1] if found_row else [""] * len(headers)

        # Validasi photo_id
        try:
            photo_id = int(data.get("photoId"))
        except:
            photo_id = None

        base64_photo = data.get("photoBase64")
        photo_note = (data.get("photoNote") or "").upper().strip()

        # ==========================
        # 🔥 Nilai kolom foto — selalu URL Drive
        # ==========================
        photo_cell_value = ""

        # ============================================================
        # 🔥 1. Foto Normal → Upload base64 sebagai file baru
        # ============================================================
        if base64_photo and photo_id is not None:
            try:
                clean = base64_photo.split(",")[-1]
                raw = base64.b64decode(clean)
                MAX_UPLOAD = 2 * 1024 * 1024

                if len(raw) > MAX_UPLOAD:
                    return {"ok": False, "error": "Ukuran foto melebihi 2MB"}

                filename = f"{nomor_ulok}_foto_{photo_id}.jpg"
                file_id = save_image_to_drive(base64_photo, filename)

                # Simpan URL Drive
                photo_cell_value = drive_file_public_url(file_id)

            except Exception as e:
                print("Error upload foto normal:", e)
                return {"ok": False, "error": "Gagal memproses foto"}

       # ==========================================
        # 🔹 2. TIDAK BISA DIFOTO → upload default lokal ke Drive
        # ==========================================
        elif photo_note == "TIDAK BISA DIFOTO" and photo_id is not None:
            try:
                default_path = os.path.join("static", "fototidakbisadiambil.jpeg")

                if not os.path.exists(default_path):
                    raise FileNotFoundError(f"Default file not found: {default_path}")

                # 1. Baca file default lokal
                with open(default_path, "rb") as f:
                    raw = f.read()

                # 2. Convert ke base64
                base64_default = "data:image/jpeg;base64," + base64.b64encode(raw).decode()

                # 3. Upload sebagai file BARU ke Drive
                filename = f"{nomor_ulok}_foto_{photo_id}.jpg"
                file_id = save_image_to_drive(base64_default, filename)

                # 4. Simpan URL Drive baru
                photo_cell_value = drive_file_public_url(file_id)

            except Exception as e:
                print("Gagal upload foto default:", e)
                photo_cell_value = ""

        # ============================================================
        # 🔥 3. Tidak ada perubahan → gunakan nilai lama
        # ============================================================
        elif photo_id is not None:
            idx_old = 12 + photo_id
            if len(old) > idx_old:
                photo_cell_value = old[idx_old]

        # ======================
        # Siapkan data baris baru
        # ======================
        row = [""] * len(headers)
        fixed = {
            "Timestamp": datetime.now().isoformat(),
            "Nomor Ulok": nomor_ulok,
            "Nama Toko": data.get("namaToko", ""),
            "Kode Toko": data.get("kodeToko", ""),
            "Cabang": (data.get("cabang") or "").strip(),
            "Tanggal GO": data.get("tanggalGo", ""),
            "Tanggal ST": data.get("tanggalSt", ""),
            "Tanggal Ambil Foto": data.get("tanggalAmbilFoto", ""),
            "SPK Awal": data.get("spkAwal", ""),
            "SPK Akhir": data.get("spkAkhir", ""),
            "Kontraktor Sipil": data.get("kontraktorSipil", ""),
            "Kontraktor ME": data.get("kontraktorMe", ""),
            "Email Pengirim": data.get("emailPengirim", ""),
        }

        # Kolom non-foto
        for h, v in fixed.items():
            idx = headers.index(h)
            row[idx] = v if v else (old[idx] if found_row and len(old) > idx else "")

        # Kolom foto
        for i in range(1, 39):
            idx = 12 + i
            if photo_id is not None and i == photo_id:
                row[idx] = photo_cell_value
            else:
                row[idx] = old[idx] if found_row and len(old) > idx else ""

        # Simpan ke Sheet
        if found_row:
            sheets_service.spreadsheets().values().update(
                spreadsheetId=SHEET_ID,
                range=f"{sheet_name}!A{found_row}",
                valueInputOption="RAW",
                body={"values": [row]}
            ).execute()
        else:
            sheets_service.spreadsheets().values().append(
                spreadsheetId=SHEET_ID,
                range=sheet_name,
                valueInputOption="RAW",
                body={"values": [row]}
            ).execute()

        return {"ok": True, "message": "temp saved"}

    except Exception as e:
        print(f"Error save_temp:", e)
        return {"ok": False, "error": str(e)}


# --- Ambil TEMP by Ulok (foto = direct URL, bukan base64) ---
@app.post("/get-temp")
async def get_temp(req: Request):
    try:
        body = await req.json()
        nomor_ulok = (body.get("nomorUlok") or "").strip()

        if not nomor_ulok:
            return {"ok": False, "message": "Nomor Ulok tidak diberikan"}

        rows = read_sheet("dokumentasi_temp")
        if not rows or len(rows) < 2:
            return {"ok": False, "message": "Sheet dokumentasi_temp kosong"}

        headers = rows[0]
        if "Nomor Ulok" not in headers:
            return {"ok": False, "message": "Kolom 'Nomor Ulok' tidak ditemukan"}

        nomor_idx = headers.index("Nomor Ulok")

        found = None
        for r in rows[1:]:
            if len(r) > nomor_idx and str(r[nomor_idx]).strip() == nomor_ulok:
                found = r
                break

        if not found:
            return {"ok": True, "data": None}

        data_map = {
            h: found[i] if i < len(found) else ""
            for i, h in enumerate(headers)
        }

        result = {
            "nomorUlok":        data_map.get("Nomor Ulok", ""),
            "namaToko":         data_map.get("Nama Toko", ""),
            "kodeToko":         data_map.get("Kode Toko", ""),
            "cabang":           data_map.get("Cabang", ""),
            "tanggalGo":        to_ymd(data_map.get("Tanggal GO", "")),
            "tanggalSt":        to_ymd(data_map.get("Tanggal ST", "")),
            "tanggalAmbilFoto": to_ymd(data_map.get("Tanggal Ambil Foto", "")),
            "spkAwal":          to_ymd(data_map.get("SPK Awal", "")),
            "spkAkhir":         to_ymd(data_map.get("SPK Akhir", "")),
            "kontraktorSipil":  data_map.get("Kontraktor Sipil", ""),
            "kontraktorMe":     data_map.get("Kontraktor ME", ""),
            "emailPengirim":    data_map.get("Email Pengirim", ""),
            "photos": [],
        }

        # ===== Ambil 38 kolom PhotoX sebagai fileId =====
        photo_ids = []
        # Photo1 ada di kolom ke-13 (index 13) sesuai header yang dibuat
        start_idx = headers.index("Photo1") if "Photo1" in headers else 13

        for i in range(38):
            col_idx = start_idx + i
            raw_val = found[col_idx] if col_idx < len(found) else ""

            if isinstance(raw_val, str) and raw_val.strip():
                fid = extract_file_id_from_url(raw_val.strip()) or raw_val.strip()
                photo_ids.append(fid)
            else:
                photo_ids.append("")

        result["photos"] = photo_ids

        return {"ok": True, "data": result}

    except Exception as e:
        print("Error get_temp:", e)
        return {"ok": False, "error": str(e)}


@app.post("/cek-status")
async def cek_status(req: Request):
    body = await req.json()
    ulok = (body.get("nomorUlok") or "").strip()

    rows = read_sheet("dokumentasi_bangunan")
    if not rows:
        return {"ok": True, "status": "BELUM ADA"}  # aman lanjut

    headers = rows[0]
    ulok_idx = headers.index("Nomor Ulok")
    status_idx = headers.index("Status Validasi")

    for r in rows[1:]:
        if len(r) > ulok_idx and str(r[ulok_idx]).strip() == ulok:
            status = r[status_idx] if len(r) > status_idx else ""
            return {"ok": True, "status": status.upper().strip()}

    return {"ok": True, "status": "BELUM ADA"}


# --- Simpan PDF akhir ke Drive + Sheet "dokumentasi_bangunan" ---
@app.post("/save-toko")
async def save_toko(req: Request):
    try:
        body = await req.json()
        pdf_b64 = body.get("pdfBase64")
        pdf_url = ""

        # =============================
        # 🔹 Upload PDF ke Google Drive
        # =============================
        if pdf_b64:
            clean = pdf_b64.split(",")[-1]
            raw = base64.b64decode(clean)
            filename = f"{(body.get('kodeToko') or 'Dokumentasi')}_{to_ymd(body.get('tanggalAmbilFoto')) or ''}.pdf"

            drive_service, sheets_service = get_services()

            meta = {
                "name": filename,
                "parents": [FOLDER_ID],
                "mimeType": "application/pdf"
            }

            # ✅ Gunakan MediaIoBaseUpload agar sesuai tipe Google API
            media = MediaIoBaseUpload(io.BytesIO(raw), mimetype="application/pdf", resumable=False)
            f = drive_service.files().create(
                body=meta,
                media_body=media,
                fields="id"
            ).execute()

            fid = f["id"]
            pdf_url = drive_file_public_url(fid)

        # ============================================
        # 🔹 Tulis / update ke Sheet dokumentasi_bangunan
        # ============================================
        rows = read_sheet("dokumentasi_bangunan")
        if not rows:
            append_row("dokumentasi_bangunan", [
                "Nomor Ulok","Nama Toko","Kode Toko","Cabang",
                "Tanggal GO","Tanggal ST","Tanggal Ambil Foto",
                "SPK Awal","SPK Akhir","Kontraktor SIPIL","Kontraktor ME",
                "PDF_URL","Timestamp Simpan","Email Pengirim",
                "Status Validasi","Alasan Revisi"
            ])
            rows = read_sheet("dokumentasi_bangunan")

        headers = rows[0]
        def hidx(h): return headers.index(h) if h in headers else None

        ulok_idx = hidx("Nomor Ulok")
        status_idx = hidx("Status Validasi")
        alasan_idx = hidx("Alasan Revisi")

        found_row = None
        for i, r in enumerate(rows[1:], start=2):
            if len(r) > ulok_idx and str(r[ulok_idx]).strip() == str(body.get("nomorUlok","")).strip():
                found_row = i
                break

        # Setelah ketemu, baru cek status
        if found_row:
            old_status = rows[found_row - 1][status_idx].strip() if status_idx is not None else ""

            if old_status.upper() == "DISETUJUI":
                return {"ok": False, "error": "Dokumen sudah DISETUJUI dan tidak bisa disimpan ulang."}

            if old_status.upper() == "MENUNGGU VALIDASI":
                return {"ok": False, "error": "Dokumen sedang MENUNGGU VALIDASI dan tidak bisa disimpan ulang."}


        # 🔸 Siapkan data baru
        row = [
            body.get("nomorUlok",""),
            body.get("namaToko",""),
            body.get("kodeToko",""),
            body.get("cabang",""),
            to_ymd(body.get("tanggalGo","")),
            to_ymd(body.get("tanggalSt","")),
            to_ymd(body.get("tanggalAmbilFoto","")),
            to_ymd(body.get("spkAwal","")),
            to_ymd(body.get("spkAkhir","")),
            body.get("kontraktorSipil",""),
            body.get("kontraktorMe",""),
            pdf_url,
            datetime.now().isoformat(),
            body.get("emailPengirim",""),
            # pertahankan status dan alasan revisi lama bila update
            rows[found_row-1][status_idx] if (found_row and status_idx is not None and len(rows[found_row-1])>status_idx) else "Menunggu Validasi",
            rows[found_row-1][alasan_idx] if (found_row and alasan_idx is not None and len(rows[found_row-1])>alasan_idx) else ""
        ]

        if found_row:
            update_row("dokumentasi_bangunan", found_row, row)
            print(f"🟡 Update data dokumentasi untuk ULOK {body.get('nomorUlok')}")
        else:
            append_row("dokumentasi_bangunan", row)
            print(f"🟢 Tambah data baru untuk ULOK {body.get('nomorUlok')}")

        return {"ok": True, "pdfUrl": pdf_url}

    except HttpError as e:
        print(f"Error Google API save_toko: {e}")
        return {"ok": False, "error": str(e)}
    except Exception as e:
        print(f"Error save_toko: {e}")
        return {"ok": False, "error": str(e)}


# --- Kirim email PDF ke semua validator (BRANCH BUILDING SUPPORT DOKUMENTASI) ---
@app.post("/send-pdf-email")
async def send_pdf_email(req: Request):
    body = await req.json()

    # =============================
    # 1. Ambil data PDF
    # =============================
    pdf_b64 = body.get("pdfBase64")
    if not pdf_b64:
        return {"ok": False, "error": "pdfBase64 required"}

    clean = pdf_b64.split(",")[-1]
    pdf_bytes = base64.b64decode(clean)
    filename = body.get("filename", "dokumentasi.pdf")

    # =============================
    # 2. Ambil PDF URL dari frontend 🔥
    # =============================
    pdf_url = body.get("pdfUrl") or ""

    # Jika frontend tidak mengirim → fallback ambil dari Sheet
    if not pdf_url:
        rows = read_sheet("dokumentasi_bangunan")
        headers = rows[0]
        ulok_idx = headers.index("Nomor Ulok")
        pdf_idx = headers.index("PDF_URL")

        for r in rows[1:]:
            if len(r) > ulok_idx and r[ulok_idx].strip() == body.get("nomorUlok","").strip():
                pdf_url = r[pdf_idx] if len(r) > pdf_idx else ""
                break

    # convert ke direct link
    pdf_url = convert_to_direct_url(pdf_url)

    # =============================
    # 3. Ambil daftar email validator
    # =============================
    to_emails = get_all_validator_emails()
    if not to_emails:
        return {"ok": False, "error": "Tidak ada validator (BRANCH BUILDING SUPPORT DOKUMENTASI)"}

    svc = gmail_service()
    sent = []

    # =============================
    # 4. Loop kirim email per validator
    # =============================
    for em in to_emails:
        approve_url = (
            "https://dokumentasi-bangunan.onrender.com/validate"
            f"?ulok={quote(body.get('nomorUlok',''))}"
            f"&status=approved"
            f"&email={quote(em)}"
        )
        revisi_url = (
            "https://dokumentasi-bangunan.onrender.com/revisi-form"
            f"?ulok={quote(body.get('nomorUlok',''))}"
        )

        # =============================
        # 5. INCLUDE PDF URL ke body email 🔥
        # =============================
        html = f"""
        <p>Semangat Pagi,</p>
        <p>Mohon validasi dokumentasi proyek berikut:</p>

        <ul>
          <li><b>Cabang:</b> {body.get('cabang','-')}</li>
          <li><b>Nomor Ulok:</b> {body.get('nomorUlok','-')}</li>
          <li><b>Kode Toko:</b> {body.get('kodeToko','-')}</li>
          <li><b>Nama Toko:</b> {body.get('namaToko','-')}</li>
          <li><b>SPK Awal:</b> {to_ymd(body.get('spkAwal','-'))}</li>
          <li><b>SPK Akhir:</b> {to_ymd(body.get('spkAkhir','-'))}</li>
          <li><b>Tanggal ST:</b> {to_ymd(body.get('tanggalSt','-'))}</li>
          <li><b>Tanggal GO:</b> {to_ymd(body.get('tanggalGo','-'))}</li>
          <li><b>Tanggal Ambil Foto:</b> {to_ymd(body.get('tanggalAmbilFoto','-'))}</li>
          <li><b>Kontraktor SIPIL:</b> {body.get('kontraktorSipil','-')}</li>
          <li><b>Kontraktor ME:</b> {body.get('kontraktorMe','-')}</li>
        </ul>

        <p><b>Link PDF Dokumentasi:</b><br>
          <a href="{pdf_url}" target="_blank">Laporan PDF</a>
        </p>

        <p>
          <a href="{approve_url}"
            style="background:#4CAF50;color:#fff;padding:10px 15px;text-decoration:none;border-radius:6px;">
            Setujui
          </a>
          &nbsp;
          <a href="{revisi_url}"
            style="background:#f44336;color:#fff;padding:10px 15px;text-decoration:none;border-radius:6px;">
            Revisi
          </a>
        </p>
        """

        # =============================
        # 6. Kirim email + attach PDF
        # =============================
        msg = MIMEMultipart()
        msg["to"] = em
        msg["subject"] = f"Foto Dokumentasi - {body.get('namaToko','')}"
        msg.attach(MIMEText(html, "html"))

        part = MIMEBase("application", "pdf")
        part.set_payload(pdf_bytes)
        encoders.encode_base64(part)
        part.add_header("Content-Disposition", f'attachment; filename="{filename}"')
        msg.attach(part)

        raw = base64.urlsafe_b64encode(msg.as_bytes()).decode("utf-8")
        svc.users().messages().send(userId="me", body={"raw": raw}).execute()

        sent.append(em)

    return {
        "ok": True,
        "message": f"✅ Email validasi dikirim ke {len(sent)} validator",
        "sent": sent
    }


def render_html_card(title: str, content: str) -> HTMLResponse:
    return HTMLResponse(f"""
    <html><head><meta charset="UTF-8"><title>{title}</title>
    <style>
    body {{font-family: Arial, sans-serif;background:#f4f6f9;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}}
    .card {{background:#fff;border-radius:12px;box-shadow:0 4px 20px rgba(0,0,0,.1);padding:30px 40px;max-width:520px;text-align:center}}
    h2.ok {{color:#28a745}} h2.warn {{color:#dc3545}}
    .btn {{display:inline-block;margin-top:14px;padding:10px 16px;border-radius:6px;background:#007bff;color:#fff;text-decoration:none}}
    </style>
    </head><body><div class="card">{content}</div></body></html>
    """)


@app.get("/validate", response_class=HTMLResponse)
async def validate_ulok(ulok: str, status: str, alasan: str = "", email: str = ""):
    rows = read_sheet("dokumentasi_bangunan")
    if not rows:
        return render_html_card("Error", "<h2 class='warn'>Sheet dokumentasi_bangunan kosong</h2>")

    headers = rows[0]
    def hidx(h): return headers.index(h) if h in headers else None

    ulok_idx   = hidx("Nomor Ulok")
    status_idx = hidx("Status Validasi")
    alasan_idx = hidx("Alasan Revisi")
    email_idx  = hidx("Email Pengirim")
    toko_idx   = hidx("Nama Toko")
    pic_idx    = hidx("PIC Dokumentasi")

    # 🔹 Buat kolom PIC Dokumentasi jika belum ada
    if pic_idx is None:
        sheets.spreadsheets().values().update(
            spreadsheetId=SHEET_ID,
            range="dokumentasi_bangunan!A1",
            valueInputOption="USER_ENTERED",
            body={"values": [headers + ["PIC Dokumentasi"]]},
        ).execute()
        headers.append("PIC Dokumentasi")
        pic_idx = len(headers) - 1

    # 🔹 Normalisasi status
    normalized = (status or "").strip().lower()
    if normalized in ("approved", "setujui", "disetujui"):
        mapped = "Disetujui"; alasan = ""
    elif normalized in ("revisi", "revise"):
        mapped = "Revisi"
    else:
        return render_html_card("Status tidak dikenal", f"<h2 class='warn'>Status tidak dikenal: {status}</h2>")

    # 🔹 Cari row ulok
    found_row = None
    for i, r in enumerate(rows[1:], start=2):
        if len(r) > (ulok_idx or 0) and str(r[ulok_idx]).strip() == str(ulok).strip():
            found_row = i
            break

    if not found_row:
        return render_html_card("Tidak ditemukan", f"<h2 class='warn'>Nomor Ulok {ulok} tidak ditemukan</h2>")

    old = rows[found_row - 1]
    new = old[:] + [""] * (max(0, len(headers) - len(old)))

    # 🔹 Cegah approval ganda
    if new[status_idx] == "Disetujui":
        pic_email = new[pic_idx] if len(new) > pic_idx else ""
        return render_html_card(
            "Sudah Disetujui",
            f"<h2 class='ok'>Nomor ULOK {ulok} sudah disetujui oleh <b>{pic_email or 'PIC tidak tercatat'}</b>.</h2>"
        )

    # 🔹 Update status + PIC
    new[status_idx] = mapped
    if mapped == "Revisi" and alasan_idx is not None:
        new[alasan_idx] = alasan
    new[pic_idx] = email or "validator@unknown.com"

    update_row("dokumentasi_bangunan", found_row, new)

    # -----------------------------------------------------------
    # 🔥 Convert PDF URL menjadi direct link agar clickable
    # -----------------------------------------------------------
    pdf_url_idx = hidx("PDF_URL")
    raw_url = old[pdf_url_idx] if pdf_url_idx is not None and len(old) > pdf_url_idx else ""
    pdf_url = convert_to_direct_url(raw_url)

    # 🔹 Data email pengirim
    email_user = old[email_idx] if email_idx is not None and len(old) > email_idx else ""
    nama_toko  = old[toko_idx] if toko_idx is not None and len(old) > toko_idx else ""

    # 🔹 Kirim email hasil validasi
    if email_user:
        subject = f"Hasil Validasi Dokumentasi - {nama_toko}"
        body = f"""
        <p>Semangat Pagi,</p>
        <p>Dokumentasi <b>{nama_toko}</b> ({ulok}) telah divalidasi.</p>

        <p><b>Status:</b> {mapped}</p>
        <p><b>PIC Dokumentasi:</b> {email or '-'}</p>

        <p><b>Link PDF Dokumentasi:</b><br>
            <a href="{pdf_url}" target="_blank">Laporan PDF</a>
        </p>
        """

        send_email(email_user, subject, body)

    # 🔹 Halaman sukses
    return render_html_card(
        "Validasi Berhasil",
        f"<h2 class='ok'>Nomor ULOK {ulok} disetujui oleh <b>{email or 'PIC tidak diketahui'}</b>.</h2>"
    )


@app.get("/revisi-form", response_class=HTMLResponse)
async def revisi_form(ulok: str):
    return HTMLResponse(f"""
    <html><head><title>Form Alasan Revisi</title>
    <style>
    body {{font-family: Arial, sans-serif;background:#f2f2f2;display:flex;justify-content:center;align-items:center;min-height:100vh}}
    .card {{background:#fff;border-radius:10px;box-shadow:0 4px 8px rgba(0,0,0,.1);width:420px;padding:20px}}
    label {{font-weight:bold;display:block;margin-bottom:6px;color:#555}}
    textarea {{width:100%;border-radius:6px;border:1px solid #ccc;padding:8px;min-height:110px}}
    button {{background:#f44336;color:#fff;border:0;border-radius:6px;padding:10px 15px;width:100%;margin-top:10px;cursor:pointer}}
    </style></head>
    <body>
      <div class="card">
        <h2>Alasan Revisi untuk {ulok}</h2>
        <form action="/submit-revisi" method="post">
          <input type="hidden" name="ulok" value="{ulok}"/>
          <label>Alasan Revisi:</label>
          <textarea name="alasan" required></textarea>
          <button type="submit">Kirim</button>
        </form>
      </div>
    </body></html>
    """)

@app.post("/submit-revisi", response_class=HTMLResponse)
async def submit_revisi(ulok: str = Form(...), alasan: str = Form(...)):
    rows = read_sheet("dokumentasi_bangunan")
    if not rows:
        return render_html_card("Error", "<h2 class='warn'>Sheet dokumentasi_bangunan kosong</h2>")

    headers = rows[0]
    def hidx(h): return headers.index(h) if h in headers else None

    ulok_idx   = hidx("Nomor Ulok")
    status_idx = hidx("Status Validasi")
    alasan_idx = hidx("Alasan Revisi")
    email_idx  = hidx("Email Pengirim")
    toko_idx   = hidx("Nama Toko")
    pdf_idx    = hidx("PDF URL")

    # cari baris ULOK
    found_row = None
    for i, r in enumerate(rows[1:], start=2):
        if len(r) > ulok_idx and str(r[ulok_idx]).strip() == ulok.strip():
            found_row = i
            break

    if not found_row:
        return render_html_card("Tidak ditemukan",
                                f"<h2 class='warn'>Nomor Ulok {ulok} tidak ditemukan</h2>")

    old = rows[found_row - 1]
    new = old[:] + ([""] * (len(headers) - len(old)))

    # 🚫 CEGAH REVISI GANDA
    if old[status_idx].strip().upper() == "REVISI":
        return render_html_card(
            "Sudah Direvisi",
            f"<h2 class='warn'>Nomor ULOK {ulok} sudah pernah direvisi sebelumnya.<br>"
            f"Tidak dapat melakukan revisi ulang.</h2>"
        )

    # 🔄 UPDATE STATUS REVISI
    new[status_idx] = "Revisi"
    new[alasan_idx] = alasan

    update_row("dokumentasi_bangunan", found_row, new)

    # 🔥 Ambil PDF URL & convert menjadi direct link
    raw_pdf_url = old[pdf_idx] if pdf_idx is not None and len(old) > pdf_idx else ""
    fid = extract_file_id_from_url(raw_pdf_url)
    pdf_url = f"https://drive.google.com/uc?export=view&id={fid}" if fid else ""


    # kirim email
    email_user = old[email_idx] if email_idx is not None and len(old) > email_idx else ""
    nama_toko  = old[toko_idx] if toko_idx is not None and len(old) > toko_idx else ""

    if email_user:
        subject = f"Hasil Validasi Dokumentasi - {nama_toko}"
        body = f"""
<p>Semangat Pagi,</p>
<p>Dokumentasi <b>{nama_toko}</b> ({ulok}) telah divalidasi.</p>

<p><b>Status:</b> Revisi</p>
<p><b>Alasan Revisi:</b> {alasan}</p>

<p>Silakan melakukan revisi pada halaman berikut:</p>
<p>
    <a href="https://dokumentasi-bangunan.vercel.app/" target="_blank">
        Link Foto Dokumentasi Bangunan Toko Baru
    </a>
</p>
"""

        send_email(email_user, subject, body)

    return render_html_card(
        "Revisi Dikirim",
        f"<h2 class='ok'>Status untuk <b>{ulok}</b> diupdate menjadi <b>Revisi</b>.</h2>"
        f"<p><b>Alasan:</b> {alasan}</p>"
    )


# --- endpoint util: kirim email via payload (dipakai eksternal kalau perlu) ---
@app.post("/send-validation")
async def send_validation(req: Request):
    payload = await req.json()
    try:
        send_email(payload.get("to"), payload.get("subject"), payload.get("body"))
        return {"ok": True, "message": f"Email dikirim ke {payload.get('to')}"}
    except Exception as e:
        return {"ok": False, "error": str(e)}


# --- HEALTH CHECK ---
@app.get("/health", response_class=Response)
async def health():
    """
    Endpoint sangat ringan untuk cron-job.org dan uptime monitor.
    - Selalu return JSON kecil
    - Tidak mencetak log besar
    - Menyertakan pengecekan jam operasional (opsional)
    """
    try:
        # 🔹 Konversi UTC → WIB (UTC+7)
        now = datetime.now(timezone.utc) + timedelta(hours=7)
        hour, minute = now.hour, now.minute

        # 🔹 (Opsional) batasi jam operasional 06:00–18:00 WIB
        if hour < 6 or hour >= 18:
            return Response(
                content='{"status":"off-hours"}',
                media_type="application/json",
                status_code=503,
            )

        # 🔹 Return ringan (max 30 bytes)
        return Response(
            content='{"status":"ok"}',
            media_type="application/json",
            status_code=200,
        )

    except Exception:
        # jika ada error internal, tetap kembalikan response kecil
        return Response(
            content='{"status":"error"}',
            media_type="application/json",
            status_code=500,
        )


@app.head("/health")
async def health_head():
    """
    HEAD request lebih ringan — tidak kirim body sama sekali.
    """
    return Response(status_code=200)


# --- MAIN ENTRYPOINT ---
if __name__ == "__main__":
    port = int(os.getenv("PORT", 8000))
    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=port,
        log_level="critical",  # ✅ nonaktifkan semua log info/debug
        access_log=False,      # ✅ matikan access log Uvicorn bawaan
    )