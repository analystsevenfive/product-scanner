# Sevenfive Product Scanner

A modern, high-performance web-based product scanner designed for looking up commercial kitchen equipment details instantly. Users can scan barcodes/QR codes using their device's camera, upload image files, or perform a manual lookup using SKU codes.

Product data lives in a Google Sheet and is kept in sync with **Cloud Firestore**, which the frontend reads directly for sub-200ms lookups. A **Google Apps Script Web App** remains as a fallback for the rare case Firestore hasn't synced yet or is unreachable.

---

## 🚀 Features

*   **Dual Scan Modes**:
    *   **Camera Scanner**: Real-time barcode & QR code decoding (supports QR_CODE, CODE_128, EAN_13, UPC_A, and more) powered by `html5-qrcode`. Includes flash/torch toggle controls.
    *   **Manual Input**: Direct SKU lookup with instant input formatting.
*   **File Scan Option**: Upload an image containing a barcode/QR code to decode it automatically.
*   **Fast, Fresh Lookups**: SKU search queries Firestore and the Apps Script API in parallel — Firestore normally answers in well under 200ms, with the Apps Script Sheet scan as a fallback if a SKU hasn't synced yet.
*   **Premium UI/UX**:
    *   Sleek glassmorphism header & cards.
    *   Fully responsive layout designed for both desktop and mobile warehouse use.
    *   Interactive animations: floating box and rotating gears for the idle state, live pulsing dot on success badges, and hover lift effects.
*   **Integrated Copy Utility**: One-click clipboard copy for product SKUs.
*   **Firebase Ready**: Preconfigured with `firebase.json` for rapid Firebase Hosting deployment, with GitHub Actions auto-deploying on every push to `main`.

---

## 🛠️ Tech Stack

*   **Core**: HTML5, Vanilla JavaScript, CSS3 variables.
*   **Libraries**: `html5-qrcode` (2.3.8) for camera decoding.
*   **Primary Database**: Cloud Firestore (`products` collection, document ID = uppercase SKU).
*   **Source of Truth**: Google Sheets ("Products" sheet), synced into Firestore by Apps Script.
*   **Fallback API**: Google Apps Script Web App, reading the Sheet directly.
*   **Hosting**: Firebase Hosting.
*   **Typography**: Plus Jakarta Sans & Noto Sans Thai (Google Fonts).

---

## 🔄 Data Flow / Architecture

```text
Google Sheet ("Products")
   │  onEdit (real-time, per changed row)  +  daily full sync (03:00, safety net)
   ▼
Cloud Firestore ("products" collection)
   │  searchFromFirestore()  ──┐
   ▼                            ├─ raced in parallel by the frontend
Apps Script doGet()  ◄──────────┘  (fallback if Firestore misses/errors)
   │
   ▼
public/index.html (browser)
```

The sync logic lives in **`apps-script/`** (deployed manually into the Apps Script project bound to the Sheet — this folder is just the tracked source, it does not auto-deploy):

*   `sync-to-firestore.gs` — `onProductsEdited(e)` syncs only the rows just edited in real time (capped at `MAX_REALTIME_SYNC_ROWS` per event as a safety net against runaway bulk edits); `syncProductsToFirestore()` does a full resync of every row, scheduled once daily as a backstop. Full setup steps (Firestore project, Service Account, OAuth2 library, triggers) are documented in the file's header comment.
*   `get_price_product_scanner.gs` — hourly job that pulls live prices from an external warehouse-stock spreadsheet and writes them into the Products sheet. It only writes cells whose price actually changed, so a normal hourly run doesn't re-trigger a full-table Firestore sync (staying well inside Firestore's free-tier 20,000 writes/day quota).
*   `doGet.gs` — the fallback Web App endpoint; scans the Sheet directly and also logs login events.

---

## 📦 Getting Started

### 1. Local Development
To run the server locally, open the project directory in your terminal and run:

```bash
# Using npx to serve the public folder
npx serve public
```

Then visit [http://localhost:3000](http://localhost:3000) in your web browser.

### 2. Configuration
*   **Firestore**: set `firebaseConfig` in [public/index.html](public/index.html) to point at your Firebase project, and run the sync scripts in `apps-script/sync-to-firestore.gs` once (see setup steps in that file) to backfill Firestore from your Sheet.
*   **Apps Script fallback**: replace the `API_URL` variable in [public/index.html](public/index.html) with your Google Apps Script Web App executable URL:

```javascript
const API_URL = "https://script.google.com/macros/s/.../exec";
```

### 3. Deploying to Firebase
Pushing to `main` auto-deploys via GitHub Actions (`.github/workflows/deploy.yml`). To deploy manually instead, with the Firebase CLI installed:

```bash
# Login and deploy
firebase login
firebase deploy
```

---

## 📁 File Structure

```text
product-scanner/
├── .firebase/            # Firebase cache
├── .github/
│   └── workflows/
│       └── deploy.yml    # Auto-deploy to Firebase Hosting on push to main
├── apps-script/           # Source for the Sheet-bound Apps Script project (deployed manually, not auto-synced)
│   ├── doGet.gs                    # Fallback Web App API (SKU lookup + login logs)
│   ├── sync-to-firestore.gs        # Sheet -> Firestore sync (real-time + daily full sync)
│   └── get_price_product_scanner.gs # Hourly price refresh from an external stock sheet
├── public/
│   ├── logo/
│   │   └── CI_logo_75_2026-01.avif   # Official Sevenfive Logo (also used as favicon)
│   ├── index.html        # Main application page (HTML, CSS, JS)
│   └── 404.html           # Custom Page Not Found handler
├── .firebaserc            # Firebase project associations
├── .gitignore              # Git exclusion rules
├── firebase.json          # Firebase deployment config
└── README.md               # Project documentation (this file)
```
