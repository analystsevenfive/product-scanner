/**
 * Sync: Google Sheet ("Products") -> Firestore ("products" collection)
 *
 * ทำไมต้องมีไฟล์นี้:
 * doGet() ใน doGet.gs อ่านทั้งชีทและสแกนทีละแถวทุกครั้งที่มีคนค้นหา (O(n) ต่อ 1
 * request) บวกกับ overhead การ exec ของ Apps Script Web App เอง (~1-2s) ทำให้
 * การค้นหาช้าราว 2-3.4 วินาทีทุกครั้ง ไฟล์นี้ sync ข้อมูลจาก Sheet เข้า Firestore
 * แทน เพื่อให้หน้าเว็บ (public/index.html -> searchFromFirestore) อ่านจาก
 * Firestore ได้ตรงๆ ใน <200ms โดยไม่ต้องเรียก doGet() เลยในเคสส่วนใหญ่
 * doGet() ยังคงไว้เป็น fallback สำหรับกรณี sync ยังไม่ทัน หรือ Firestore ล่ม
 *
 * ==== สำคัญ: มี 15,000 แถว — อย่า full-sync ทั้งตารางบ่อยๆ ====
 * ถ้า sync ทั้ง 15,000 แถวทุก 10 นาทีจะกลายเป็น 15,000 x 6 x 24 = 2.16 ล้าน
 * writes/วัน ซึ่งเกิน Firestore free tier (20,000 writes/วัน) ไปมาก และเสียเวลา
 * เขียนซ้ำแถวที่ไม่ได้เปลี่ยนเลย ไฟล์นี้เลยแบ่งเป็น 2 กลไกแทน:
 *
 *   1. onProductsEdited(e) — installable onEdit trigger, sync เฉพาะ "แถวที่เพิ่ง
 *      แก้" ทันทีที่มีคนพิมพ์ในชีท (ไม่กี่ writes ต่อครั้ง แทบไม่มีต้นทุน) ถ้า edit
 *      ก้อนเดียวเกิน MAX_REALTIME_SYNC_ROWS แถว จะข้ามไปเลย (กันสคริปต์อื่น เช่น
 *      ตัวรีเฟรชราคา เขียนทับทั้งตารางแล้วเผา quota หมดในทีเดียว)
 *   2. syncProductsToFirestore() — full sync ทั้ง 15,000 แถว ใช้เป็น safety net
 *      รันวันละครั้งพอ (เผื่อกรณี import/paste ข้อมูลจำนวนมากที่ onEdit ตรวจจับ
 *      ไม่ครบ หรือ trigger เคย fail) 15,000 writes/วัน ยังอยู่ใน free tier สบายๆ
 *
 * ==== Setup (ทำครั้งเดียว) ====
 * 1. เปิด Cloud Firestore API + สร้างฐานข้อมูล (Native mode) ให้โปรเจกต์ Firebase
 *    ที่ frontend ใช้อยู่ (sevenfive-product-scanner) ที่
 *    https://console.cloud.google.com/firestore
 * 2. สร้าง Service Account ใน Google Cloud Console (IAM & Admin > Service
 *    Accounts) ให้สิทธิ์ role "Cloud Datastore User" แล้วสร้าง JSON key ดาวน์โหลดมา
 * 3. ใน Apps Script editor: Project Settings (รูปเฟือง) > Script Properties >
 *    Add script property ชื่อ FIRESTORE_SERVICE_ACCOUNT ค่าคือเนื้อหาไฟล์ JSON
 *    ทั้งไฟล์ (paste เป็น string เดียว) — ห้าม hardcode private key ไว้ในโค้ด
 * 4. Extensions > Libraries > เพิ่ม "OAuth2 for Apps Script" ด้วย Script ID
 *    1B7FSrk5Zi6L1rSxxTDgDEUsPzlukDsi4KGuTMorsTQHhGBzBkMun4iDF (เลือกเวอร์ชันล่าสุด,
 *    identifier: OAuth2) — ถ้า ID นี้ใช้ไม่ได้แล้ว ค้นหา "OAuth2" ในไดอะล็อกเพิ่ม
 *    library ได้เลย เป็น library มาตรฐานของ Google Workspace
 * 5. รันฟังก์ชัน setupTriggers() หนึ่งครั้ง (เลือกจาก dropdown แล้วกด Run) เพื่อตั้ง
 *    ทั้ง onEdit trigger (real-time) และ full-sync trigger รายวัน (safety net)
 * 6. รัน syncProductsToFirestore() เองหนึ่งครั้งก่อน เพื่อ backfill ข้อมูลทั้ง
 *    15,000 แถวเข้า Firestore ครั้งแรก (ใช้เวลาประมาณ 30-90 วินาที ขึ้นกับ
 *    ความเร็ว UrlFetchApp — ยังอยู่ในลิมิต execution time 6 นาทีของ Apps Script)
 *
 * PROJECT_ID ต้องตรงกับ projectId ใน firebaseConfig ของ public/index.html
 */
var FIRESTORE_PROJECT_ID = "sevenfive-product-scanner";
var PRODUCTS_SHEET_NAME = "Products";
// ถ้า edit event เดียวครอบคลุมแถวเกินนี้ (เช่น สคริปต์อื่นเขียนทับทั้งตาราง
// โดยไม่ตั้งใจ) ให้ข้าม real-time sync สำหรับ event นั้นไปเลย แล้วปล่อยให้
// syncProductsToFirestore() รอบตี 3 จัดการแทน กัน Firestore free-tier
// quota (20,000 writes/วัน) พังจาก edit ก้อนใหญ่ก้อนเดียว
var MAX_REALTIME_SYNC_ROWS = 500;

/** ตรวจจับตำแหน่งคอลัมน์จาก header แถวแรก — ใช้ร่วมกันทั้ง full sync และ row sync */
function getProductColumns_(headers) {
  var col = { sku: -1, handle: -1, title: -1, brand: -1, price: -1, vat: -1, image: -1 };
  headers.forEach(function (h, i) {
    var key = String(h).trim().toLowerCase();
    if (key === "sku" || key === "รหัสสินค้า") col.sku = i;
    else if (key === "handle" || key === "slug") col.handle = i;
    else if (key === "title" || key === "name" || key === "ชื่อสินค้า") col.title = i;
    else if (key === "brand" || key === "แบรนด์" || key === "vendor") col.brand = i;
    else if (key === "price" || key === "ราคา") col.price = i;
    else if (key.indexOf("vat") !== -1) col.vat = i;
    else if (key === "image" || key === "imageurl" || key === "image url" || key === "รูปภาพ") col.image = i;
  });
  if (col.sku === -1) col.sku = 0;
  return col;
}

/** แปลง 1 แถวของ Sheet เป็น { docId, write } สำหรับ Firestore commit API, คืน null ถ้าไม่มี SKU */
function buildProductWrite_(row, col) {
  var skuRaw = col.sku !== -1 ? String(row[col.sku]).trim() : "";
  if (!skuRaw) return null;

  // doc id = SKU ตัวพิมพ์ใหญ่เสมอ ต้องตรงกับ frontend (public/index.html
  // searchFromFirestore ทำ .toUpperCase() ก่อนสร้าง doc id เหมือนกัน)
  var docId = encodeURIComponent(skuRaw.toUpperCase());

  var fields = {
    sku: strVal_(skuRaw),
    title: strVal_(col.title !== -1 ? row[col.title] : ""),
    price: strVal_(col.price !== -1 ? row[col.price] : ""),
    includeVat: strVal_(col.vat !== -1 ? row[col.vat] : ""),
    vendor: strVal_(col.brand !== -1 ? row[col.brand] : ""),
    imageUrl: strVal_(col.image !== -1 ? row[col.image] : ""),
    handle: strVal_(col.handle !== -1 ? row[col.handle] : "")
  };

  return {
    docId: docId,
    write: {
      update: {
        name: "projects/" + FIRESTORE_PROJECT_ID + "/databases/(default)/documents/products/" + docId,
        fields: fields
      }
    }
  };
}

function strVal_(v) {
  return { stringValue: v === null || v === undefined ? "" : String(v) };
}

function commitWrites_(token, writes) {
  if (!writes.length) return 0;
  // Firestore commit endpoint รับได้สูงสุด 500 writes ต่อ request
  var BATCH_SIZE = 450;
  var totalSynced = 0;
  for (var i = 0; i < writes.length; i += BATCH_SIZE) {
    var batch = writes.slice(i, i + BATCH_SIZE);
    var res = UrlFetchApp.fetch(
      "https://firestore.googleapis.com/v1/projects/" + FIRESTORE_PROJECT_ID + "/databases/(default)/documents:commit",
      {
        method: "post",
        contentType: "application/json",
        headers: { Authorization: "Bearer " + token },
        payload: JSON.stringify({ writes: batch }),
        muteHttpExceptions: true
      }
    );
    if (res.getResponseCode() !== 200) {
      Logger.log("Firestore commit failed (batch starting at " + i + "): " + res.getContentText());
    } else {
      totalSynced += batch.length;
    }
  }
  return totalSynced;
}

/**
 * Full sync ทั้งตาราง — ใช้สำหรับ backfill ครั้งแรก และเป็น safety-net รันวันละครั้ง
 * (ตั้งจาก setupTriggers()) ไม่ควรตั้งให้รันถี่กว่านี้เพราะ 15,000 rows ต่อรอบ
 */
function syncProductsToFirestore() {
  var service = getFirestoreOAuthService_();
  if (!service.hasAccess()) {
    Logger.log("OAuth2 access denied: " + service.getLastError());
    return;
  }
  var token = service.getAccessToken();

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var productSheet = ss.getSheetByName(PRODUCTS_SHEET_NAME) || ss.getSheets()[0];
  var data = productSheet ? productSheet.getDataRange().getValues() : [];
  if (!data || data.length <= 1) {
    Logger.log("ไม่พบข้อมูลในตารางสินค้า — ไม่มีอะไรให้ sync");
    return;
  }

  var col = getProductColumns_(data[0]);
  var writes = [];
  for (var r = 1; r < data.length; r++) {
    var entry = buildProductWrite_(data[r], col);
    if (entry) writes.push(entry.write);
  }

  var totalSynced = commitWrites_(token, writes);
  Logger.log("Full sync: " + totalSynced + " / " + writes.length + " products synced to Firestore.");
}

/**
 * Installable onEdit trigger — sync เฉพาะแถวที่เพิ่งถูกแก้ไข ไม่แตะแถวอื่นเลย
 * ทำให้ real-time โดยไม่ต้อง full-scan ทั้ง 15,000 แถวทุกครั้งที่มีการแก้ไข
 */
function onProductsEdited(e) {
  try {
    var sheet = e.range.getSheet();
    if (sheet.getName() !== PRODUCTS_SHEET_NAME) return;

    var startRow = e.range.getRow();
    var numRows = e.range.getNumRows();
    // แถว 1 คือ header ข้าม ถ้าแก้ header ไม่ต้อง sync
    if (startRow === 1 && numRows === 1) return;
    var firstDataRow = Math.max(startRow, 2);
    var lastDataRow = startRow + numRows - 1;
    if (lastDataRow < firstDataRow) return;
    if (lastDataRow - firstDataRow + 1 > MAX_REALTIME_SYNC_ROWS) {
      Logger.log(
        "ข้าม real-time sync: edit ครอบคลุม " + (lastDataRow - firstDataRow + 1) +
        " แถว เกินเกณฑ์ " + MAX_REALTIME_SYNC_ROWS + " แถว (รอ full sync ตี 3 แทน)"
      );
      return;
    }

    var lastCol = sheet.getLastColumn();
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var col = getProductColumns_(headers);

    var rows = sheet.getRange(firstDataRow, 1, lastDataRow - firstDataRow + 1, lastCol).getValues();
    var writes = [];
    rows.forEach(function (row) {
      var entry = buildProductWrite_(row, col);
      if (entry) writes.push(entry.write);
    });
    if (!writes.length) return;

    var service = getFirestoreOAuthService_();
    if (!service.hasAccess()) {
      Logger.log("OAuth2 access denied in onProductsEdited: " + service.getLastError());
      return;
    }
    var totalSynced = commitWrites_(service.getAccessToken(), writes);
    Logger.log("Row sync: " + totalSynced + " product(s) synced (rows " + firstDataRow + "-" + lastDataRow + ")");
  } catch (err) {
    Logger.log("onProductsEdited error: " + String(err));
  }
}

function getFirestoreOAuthService_() {
  var creds = JSON.parse(PropertiesService.getScriptProperties().getProperty("FIRESTORE_SERVICE_ACCOUNT"));
  return OAuth2.createService("FirestoreSync")
    .setTokenUrl("https://oauth2.googleapis.com/token")
    .setPrivateKey(creds.private_key)
    .setIssuer(creds.client_email)
    .setPropertyStore(PropertiesService.getScriptProperties())
    .setScope("https://www.googleapis.com/auth/datastore");
}

/**
 * รันครั้งเดียวเพื่อตั้ง trigger ทั้งสองแบบ (ลบของเดิมกันซ้ำก่อน):
 *  - onEdit installable trigger -> sync ทันทีเฉพาะแถวที่แก้ (real-time)
 *  - time-based trigger -> full sync ทั้งตารางวันละครั้ง (safety net)
 */
function setupTriggers() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var fn = t.getHandlerFunction();
    if (fn === "onProductsEdited" || fn === "syncProductsToFirestore") {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger("onProductsEdited")
    .forSpreadsheet(ss)
    .onEdit()
    .create();

  ScriptApp.newTrigger("syncProductsToFirestore")
    .timeBased()
    .everyDays(1)
    .atHour(3) // ช่วงตี 3 ที่คนไม่ค่อยใช้งาน
    .create();

  Logger.log("ตั้ง trigger เรียบร้อย: onProductsEdited (real-time) + syncProductsToFirestore (ทุกวันตี 3)");
}
