# Template System

PrintOps ใช้ template เพื่อแปลง request จาก external integration program ให้เป็น payload สำหรับ printer โดยไม่ต่อ HIS โดยตรง

## ส่วนประกอบหลัก

- `PrintTemplate` เก็บ `template_code`, engine, content, version, status และ `paper_profile_id`
- `PaperProfile` เก็บขนาดกระดาษ/label เช่น 100x50 mm, dpi, margin และ orientation
- `PrinterTemplateBinding` ผูก `printer_code` กับ `template_code` และ paper profile
- `TemplateRendererPort` เป็น boundary ระหว่าง application layer กับ renderer จริง

## Engine ใน MVP

- `RAW_TEXT`: render ด้วย `{{field}}`
- `ZPL`: skeleton สำหรับ label printer เช่น Zebra
- `TSPL`: skeleton สำหรับ POSTEK/TSPL printer
- `HTML`: preview-oriented renderer
- `JSON_LAYOUT`: preview-oriented layout renderer

## ค่าจาก array แบบ dynamic length

field key อ้างอิง path ใน payload ได้ทั้ง object และ array:

- ระบุตำแหน่งตายตัว: `prescriptions[0].drug_name` หรือ `prescriptions.0.drug_name`
- รับทุกสมาชิกโดยไม่ต้องรู้ความยาวล่วงหน้า: `prescriptions[].drug_name`, `prescriptions[*].drug_name` หรือ `prescriptions.*.drug_name`

wildcard segment จะฉาย (project) ค่าจากทุกสมาชิกมารวมกันเป็นหลายบรรทัดตามลำดับใน array จึงใช้ key เดิมได้แม้จำนวนรายการจะเปลี่ยนไปทุกงาน:

```json
{
  "patient": { "name": "สมชาย" },
  "prescriptions": [
    { "drug_name": "Paracetamol", "total": 1000 },
    { "drug_name": "Amoxicillin", "total": 2500 }
  ]
}
```

- `prescriptions[].drug_name` → `Paracetamol\nAmoxicillin`
- nested wildcard เช่น `orders[].items[].sku` รวมผลลัพธ์เป็นรายการเดียว
- Canvas (Paper Profile Studio), Template preview, Sandbox และ API renderer ใช้ path resolver ตัวเดียวกัน; เอนจิน HTML/RAW_TEXT แสดงหลายบรรทัดตามค่า `\n` ส่วน DPL รวมเป็นข้อความบรรทัดเดียวคั่นด้วยช่องว่าง
- Field ใน Paper Profile ต้องมี `maxLines > 1` และ `displayWidthMm` หากต้องการให้ข้อความขึ้นหลายบรรทัดและตัดเมื่อเกินจำนวนบรรทัดที่กำหนด
- ถ้า array ว่างหรือไม่มี field ที่ตรงเลย ระบบใช้ `defaultValue` ของ field นั้นตามปกติ
- Field แบบ barcode/QR ควรใช้ค่าสเกลาร์ (index ระบุตำแหน่ง) ไม่ควรใช้ wildcard ที่ให้หลายค่า
- หน้า Paper Profile มีคู่มือ "รับค่าจาก Array แบบ dynamic" ใน inspector (เปิดอัตโนมัติเมื่อยังไม่มีฟิลด์ หรือเมื่อเลือกฟิลด์ที่ใช้ wildcard) และมีคำใบ้รูปแบบ key ใต้ช่อง Key ในรายการ Fields พร้อมสถานะบอกว่าตั้ง W/จำนวนบรรทัดครบแล้วหรือยัง

## Repeating Row / Table Group & Multi-Page Pagination (HTML Engine)

สำหรับตารางหลายคอลัมน์ที่ต้องการระยะแถวคงที่และขึ้นหน้าใหม่อัตโนมัติ (เช่น รายการยา 12 แถว/หน้า):

- **Schema:** Paper Profile เก็บ `repeatGroups?: PaperProfileRepeatGroup[]` (v1 จำกัดสูงสุด 1 กลุ่มต่อโปรไฟล์) โดยแต่ละกลุ่มมี `id`, `name`, `arrayKey`, `rowPitchMm`, `rowsPerPage`, และ `direction` (`'auto' | 'down' | 'right' | 'left' | 'up'`)
- **Member Fields:** ฟิลด์ในตารางระบุ `repeatGroupId` และอ้างอิง `key` เทียบกับแต่ละ element ใน `arrayKey` (เช่น `drug_name`, `dispense_source`, `qty`) ส่วนฟิลด์ที่ไม่มี `repeatGroupId` จะแสดงซ้ำทุกหน้า
- **ทิศทางแถวอัตโนมัติ (`direction: 'auto'`):** คำนวณตั้งฉากกับมุมหมุนของฟิลด์แรกในกลุ่ม (`0° -> down +Y`, `270° -> right +X`, `90° -> left -X`, `180° -> up -Y`) และขยับระยะคงที่ `rowPitchMm` ต่อแถวโดยไม่ดันแถวล่างเมื่อบางคอลัมน์เป็น `null`/ว่าง
- **Built-in Tokens:**
  - `$row_index` — ลำดับแถว 1-based ต่อเนื่องข้ามหน้า (`1..12`, `13..15`)
  - `$page` — เลขหน้าปัจจุบัน (`1..N`)
  - `$total_pages` — จำนวนหน้าทั้งหมด
- **Single-Job Multi-Page Output:** คืน 1 งานพิมพ์ที่มี N หน้า (`metadata.pageCount = N`) เมื่อ `N === 1` จะไม่ครอบ `<section data-printops-page>` เพื่อคงความเข้ากันได้แบบ byte-for-byte กับงานหน้าเดียวเดิม; เมื่อ `N >= 2` จะครอบแต่ละหน้าด้วย `<section data-printops-page="1..N">` พร้อม `@font-face` ชุดเดียว
- **เพดานจำนวนหน้า:** ใช้ค่าคงที่กลาง `MAX_LABEL_PAGES = 8` (`@printerops/shared`) เท่ากันทุกช่องทางพิมพ์ หากเกินจะปฏิเสธด้วย HTTP `422` (`RENDER_PAGE_LIMIT_EXCEEDED`)
- **กรณี Array ว่าง/หายไป:** พิมพ์ 1 หน้าตามปกติ (ส่วนหัวครบ พื้นที่รายการว่าง) พร้อม render warning `Missing field: <arrayKey>` หากไม่พบคีย์ใน payload
- **Transport Parity:** `applyHtmlCalibration()` หุ้ม calibration offset ภายในแต่ละ `<section data-printops-page>`, CUPS ละ `html{contain:paint}` สำหรับเอกสารหลายหน้า, และ Raw TCP 9100 ข้าม `composePbmPages` เพื่อให้พิมพ์ออกมาเป็น N ฉลากเต็มขนาด
- **Native Engines (`DPL`/`ZPL`/`TSPL`):** ยังคงพฤติกรรมเดิมและออก `REPEAT_GROUP_UNSUPPORTED` warning เมื่อโปรไฟล์มี `repeatGroups`

## Permission

- Viewer/Operator อ่าน template และ paper profile ได้
- Admin ขึ้นไปสร้าง/แก้ template, paper profile และ binding ได้
- Owner/Sysadmin publish และใช้ sandbox/test print ได้

## ข้อจำกัด

- Renderer ยังเป็น MVP simple renderer
- ยังไม่ execute ZPL/TSPL จริงกับ printer hardware
- Template expression ห้ามใช้ raw JavaScript หรือ `eval`
