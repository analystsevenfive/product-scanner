function doGet(e) {
  var output;

  try {
    var params = e && e.parameter ? e.parameter : {};
    var action = params.action;
    var ss = SpreadsheetApp.getActiveSpreadsheet();

    // ------------------------------------------
    // 1. กรณีบันทึก ประวัติการเข้าสู่ระบบ (Login Logs)
    // ------------------------------------------
    if (action === "logLogin") {
      var type = params.type || "Unknown";
      var identifier = params.identifier || "Unknown";
      var logSheet = ss.getSheetByName("LoginLogs");

      if (!logSheet) {
        logSheet = ss.insertSheet("LoginLogs");
        logSheet.appendRow(["Timestamp", "Type", "Identifier"]);
      } else if (logSheet.getLastRow() === 0) {
        logSheet.appendRow(["Timestamp", "Type", "Identifier"]);
      }

      logSheet.appendRow([new Date(), type, identifier]);
      output = { status: "success", action: "logLogin" };
    }
    // ------------------------------------------
    // 2. ค้นหาข้อมูลสินค้าสดจาก Sheet (ได้ราคาล่าสุด 100% เสมอ)
    // ------------------------------------------
    else {
      var sku = params.sku;
      if (!sku) {
        output = { found: false, message: "กรุณาระบุรหัส SKU หรือ Handle" };
      } else {
        var cleanSku = String(sku).trim().toLowerCase();

        var productSheet = ss.getSheetByName("Products") || ss.getSheets()[0];
        var data = productSheet ? productSheet.getDataRange().getValues() : [];

        if (!data || data.length <= 1) {
          output = { found: false, message: "ไม่พบข้อมูลในตารางสินค้า" };
        } else {
          var headers = data[0];
          var skuIndex = -1;
          var handleIndex = -1;

          // ค้นหาตำแหน่งคอลัมน์ SKU และ Handle ในตาราง
          for (var i = 0; i < headers.length; i++) {
            var h = String(headers[i]).trim().toLowerCase();
            if (h === "sku" || h === "รหัสสินค้า") {
              skuIndex = i;
            } else if (h === "handle" || h === "slug") {
              handleIndex = i;
            }
          }
          if (skuIndex === -1) skuIndex = 0;

          var foundItem = null;
          for (var r = 1; r < data.length; r++) {
            var row = data[r];
            var rowSku = skuIndex !== -1 ? String(row[skuIndex]).trim().toLowerCase() : "";
            var rowHandle = handleIndex !== -1 ? String(row[handleIndex]).trim().toLowerCase() : "";

            // 🔍 เช็คว่าตรงกับ SKU หรือตรงกับ Handle อย่างใดอย่างหนึ่ง
            if ((rowSku && rowSku === cleanSku) || (rowHandle && rowHandle === cleanSku)) {
              foundItem = { found: true, sku: String(row[skuIndex]) };
              for (var c = 0; c < headers.length; c++) {
                var key = String(headers[c]).trim();
                foundItem[key] = String(row[c]);

                var lowerKey = key.toLowerCase();
                if (lowerKey === "title" || lowerKey === "name" || lowerKey === "ชื่อสินค้า") foundItem.title = String(row[c]);
                if (lowerKey === "brand" || lowerKey === "แบรนด์" || lowerKey === "vendor") foundItem.brand = String(row[c]);
                if (lowerKey === "price" || lowerKey === "ราคา") foundItem.price = String(row[c]);
                if (lowerKey === "image" || lowerKey === "imageurl" || lowerKey === "รูปภาพ" || lowerKey === "image url") foundItem.imageUrl = String(row[c]);
                if (lowerKey.indexOf("vat") !== -1) foundItem.includeVat = String(row[c]);
              }
              break;
            }
          }

          if (foundItem) {
            output = foundItem;
          } else {
            output = { found: false, message: "ไม่พบสินค้ารหัส " + sku };
          }
        }
      }
    }

  } catch (err) {
    output = { found: false, error: String(err), message: "เกิดข้อผิดพลาดในสคริปต์: " + String(err) };
  }

  return ContentService.createTextOutput(JSON.stringify(output))
    .setMimeType(ContentService.MimeType.JSON);
}
