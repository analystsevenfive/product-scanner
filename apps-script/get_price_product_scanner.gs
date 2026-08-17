// ============================================================
// GET PRICE PRODUCT SCANNER (FAST JAVASCRIPT HASH MAP)
// Source: Spreadsheet '1RlC-pWveUFehlqqqL1KXUOW9_DaPhJS6MPp-iiiaEZY' (Sheet: Warehouse_stock)
// Target: Active Spreadsheet (Sheet: Products)
//
// เขียนเฉพาะแถวที่ "ราคาเปลี่ยนจริง" เท่านั้น (ไม่เขียนทับทั้งตารางทุกครั้ง)
// เหตุผล: onProductsEdited (sync-to-firestore.gs) เป็น installable onEdit
// trigger ที่ทำงานทุกครั้งที่มีการเขียนค่าลงชีท "Products" ไม่ว่าจะมาจาก
// สคริปต์นี้หรือคนพิมพ์เอง — เดิมฟังก์ชันนี้ setValues() ทับทั้งตาราง
// (~15,000 แถว) ทุกครั้งที่รัน ทำให้ onProductsEdited sync ทั้ง 15,000 แถว
// เข้า Firestore ทุกชั่วโมง = 15,000 x 24 = 360,000 writes/วัน เกิน
// Firestore free-tier (20,000 writes/วัน) ไปหลายเท่า พอโควต้าหมดกลางวัน
// ราคาบนเว็บจะค้างไม่อัปเดตจนกว่าโควต้าจะรีเซ็ตวันถัดไป
//
// เขียนเฉพาะเซลล์ที่เปลี่ยนแล้ว onProductsEdited จะเห็น range แคบตรงตาม
// จำนวนแถวที่ราคาเปลี่ยนจริงต่อรอบ (ปกติหลักสิบ-ร้อยแถว ไม่ใช่ 15,000)
// ============================================================

function getPriceProductScanner() {
  const SOURCE_SPREADSHEET_ID = "1RlC-pWveUFehlqqqL1KXUOW9_DaPhJS6MPp-iiiaEZY";
  const SOURCE_SHEET_NAME = "Warehouse_stock";
  const TARGET_SHEET_NAME = "Products";

  Logger.log("🚀 Starting Price Update via JavaScript Hash Map...");

  // 1. ดึงข้อมูลจากไฟล์ต้นทาง (External Spreadsheet)
  let sourceSS;
  try {
    sourceSS = SpreadsheetApp.openById(SOURCE_SPREADSHEET_ID);
  } catch (e) {
    Logger.log("❌ ไม่สามารถเปิดไฟล์ต้นทางได้ ID: " + SOURCE_SPREADSHEET_ID + " (" + e.message + ")");
    return;
  }

  const sourceSheet = sourceSS.getSheetByName(SOURCE_SHEET_NAME);
  if (!sourceSheet) {
    Logger.log("❌ ไม่พบ Sheet ต้นทางชื่อ: " + SOURCE_SHEET_NAME);
    return;
  }

  const sourceData = sourceSheet.getDataRange().getValues();
  if (sourceData.length < 2) {
    Logger.log("⚠️ ชีตต้นทางไม่มีข้อมูล");
    return;
  }

  // หาตำแหน่งคอลัมน์จากแถว Header (Row 1) ของต้นทาง
  const sourceHeaders = sourceData[0].map(h => String(h).trim().toLowerCase());
  const srcGoodIdCol = sourceHeaders.indexOf("goodid") !== -1 ? sourceHeaders.indexOf("goodid") : 0;
  const srcPriceCol = sourceHeaders.indexOf("price") !== -1 ? sourceHeaders.indexOf("price") : 6;
  const srcVatCol = sourceHeaders.indexOf("price+vat") !== -1 ? sourceHeaders.indexOf("price+vat") : 7;

  Logger.log(`  Source Column Mapped -> GoodID: Col ${srcGoodIdCol + 1}, Price: Col ${srcPriceCol + 1}, Price+Vat: Col ${srcVatCol + 1}`);

  // 2. สร้าง JavaScript Hash Map ในความจำ (RAM) เพื่อการดึงข้อมูลความเร็ว O(1)
  const priceMap = {};
  for (let i = 1; i < sourceData.length; i++) {
    const row = sourceData[i];
    const rawId = row[srcGoodIdCol];
    if (rawId != null && rawId !== "") {
      const goodIdKey = String(parseInt(rawId, 10) || String(rawId).trim());
      priceMap[goodIdKey] = {
        price: row[srcPriceCol] != null ? row[srcPriceCol] : "",
        priceVat: row[srcVatCol] != null ? row[srcVatCol] : ""
      };
    }
  }

  const mappedKeysCount = Object.keys(priceMap).length;
  Logger.log(`✅ สร้าง Hash Map ในความจำสำเร็จ! รวม ${mappedKeysCount} รายการราคา`);

  // 3. ดึงข้อมูลจากชีตปลายทาง (Target Sheet: Products)
  const targetSS = SpreadsheetApp.getActiveSpreadsheet();
  let targetSheet = targetSS.getSheetByName(TARGET_SHEET_NAME);

  if (!targetSheet) {
    targetSheet = targetSS.getSheetByName("Products Export") || targetSS.getActiveSheet();
    Logger.log("⚠️ ไม่พบ Sheet '" + TARGET_SHEET_NAME + "' จึงใช้ Sheet '" + targetSheet.getName() + "' แทน");
  }

  const targetData = targetSheet.getDataRange().getValues();
  if (targetData.length < 2) {
    Logger.log("⚠️ ชีตปลายทางไม่มีแถวข้อมูลให้ข้ามไฟล์");
    return;
  }

  const targetHeaders = targetData[0].map(h => String(h).trim().toLowerCase());

  // หาตำแหน่งคอลัมน์ของชีตปลายทางโดยอัตโนมัติ
  let tgtGoodIdCol = targetHeaders.indexOf("custom.good_id");
  if (tgtGoodIdCol === -1) tgtGoodIdCol = targetHeaders.indexOf("goodid");
  if (tgtGoodIdCol === -1) tgtGoodIdCol = 0; // ค่าเริ่มต้น คอลัมน์ A

  let tgtPriceCol = targetHeaders.indexOf("price");
  if (tgtPriceCol === -1) tgtPriceCol = 3; // ค่าเริ่มต้น คอลัมน์ D

  let tgtVatCol = targetHeaders.indexOf("include vat 7%");
  if (tgtVatCol === -1) tgtVatCol = targetHeaders.indexOf("price+vat");
  if (tgtVatCol === -1) tgtVatCol = 4; // ค่าเริ่มต้น คอลัมน์ E

  Logger.log(`  Target Column Mapped -> GoodID: Col ${tgtGoodIdCol + 1}, Price: Col ${tgtPriceCol + 1}, Include VAT 7%: Col ${tgtVatCol + 1}`);

  // 4. แมปคู่ผ่าน Hash Map แล้วเก็บเฉพาะแถวที่ "ค่าจริงเปลี่ยน" ไว้เขียนทีหลัง
  const minCol = Math.min(tgtPriceCol, tgtVatCol);
  const maxCol = Math.max(tgtPriceCol, tgtVatCol);
  const spanWidth = maxCol - minCol + 1;

  let matchedCount = 0;
  const changedRowNumbers = []; // 1-based row number ในชีต

  for (let i = 1; i < targetData.length; i++) {
    const rawTargetId = targetData[i][tgtGoodIdCol];
    if (rawTargetId == null || rawTargetId === "") continue;

    const targetIdKey = String(parseInt(rawTargetId, 10) || String(rawTargetId).trim());
    const match = priceMap[targetIdKey];
    if (!match) continue;

    matchedCount++;
    const oldPrice = targetData[i][tgtPriceCol];
    const oldVat = targetData[i][tgtVatCol];
    if (String(oldPrice) === String(match.price) && String(oldVat) === String(match.priceVat)) {
      continue; // ราคาเหมือนเดิม ไม่ต้องเขียน ไม่ต้อง trigger sync
    }

    targetData[i][tgtPriceCol] = match.price;
    targetData[i][tgtVatCol] = match.priceVat;
    changedRowNumbers.push(i + 1);
  }

  if (!changedRowNumbers.length) {
    Logger.log(`✅ จับคู่ได้ ${matchedCount} รายการ แต่ราคาไม่มีอะไรเปลี่ยน ไม่ต้องเขียนอะไรลงชีตเลย`);
    return;
  }

  // 5. เขียนเฉพาะแถวที่เปลี่ยนจริง ทีละแถว (ช่วงคอลัมน์ price..vat เท่านั้น)
  // แทนที่จะ setValues() ทับทั้งตาราง — ทำให้ onProductsEdited เห็น range
  // แคบตรงตามจำนวนแถวที่เปลี่ยนจริงต่อรอบเท่านั้น
  changedRowNumbers.forEach(function (rowNum) {
    const rowValues = targetData[rowNum - 1].slice(minCol, maxCol + 1);
    targetSheet.getRange(rowNum, minCol + 1, 1, spanWidth).setValues([rowValues]);
  });

  Logger.log(`🎉 สำเร็จ! จับคู่ได้ ${matchedCount} รายการ อัปเดตราคาจริง ${changedRowNumbers.length} แถว ในชีต '${targetSheet.getName()}'`);
}
