# แผนการพัฒนา: Repeating Row / Table Group & Multi-Page Pagination (PrintOps)

- **Date:** 2026-12-28
- **Baseline:** `v0.1.97`
- **Status:** Ready for review / programmer handoff

> แผนฉบับนี้จัดทำจากผลการตรวจสอบโค้ดจริงบน `v0.1.97` และข้อตกลงร่วมจากการสัมภาษณ์ทั้ง 10 ประเด็น — **ยังไม่มีการแก้ไขไฟล์ซอร์สโค้ดใดใน repository** เพื่อให้ตรวจสอบและส่งต่อให้โปรแกรมเมอร์ได้ทันที

---

## 1. สรุปข้อตกลงการออกแบบ (Locked Decisions)

| หัวข้อ | ข้อตกลงที่ยืนยันแล้ว |
|---|---|
| **Engine & Print Transports** | โฟกัส **HTML Engine** (Paper Profile companion template + Windows Spooler/WebView2, CUPS/IPP, Raw TCP 9100 ผ่าน Chromium fallback); Native Engine (`DPL`/`ZPL`/`TSPL`) คงพฤติกรรมเดิมและออก render warning ชัดเจนเมื่อเจอ `repeatGroups` |
| **ขอบเขตฝั่ง UI** | ทำครบทั้ง Backend/Renderer + **Paper Studio UI** (`apps/web`): สร้าง/จัดกลุ่ม Repeating Row, ตั้งค่าใน Inspector, วาดแถวตัวอย่าง (ghost rows) บน Canvas, พรีวิวสลับหน้าได้ใน Print Preview & Job Detail, และ Import/Export JSON |
| **โมเดลความสูงแถว** | **Fixed Pitch (`rowPitchMm`)** — ทุกแถวขยับระยะคงที่ตามทิศตั้งฉากกับตัวอักษร (`+xMm` เมื่อ `rotation: 270`, `+yMm` เมื่อ `0°`); แต่ละคอลัมน์ใช้ `displayWidthMm`, `shrinkToFit`, `maxLines`, format (`prefix`/`suffix`/`decimals`/`dateFormat`) และ `barcode`/`qrcode` แยกอิสระในแต่ละแถว ไม่มีปัญหาแถวเยื้องและไม่เลื่อนแถวเมื่อค่าเป็น `null` |
| **ส่วนหัว/ท้ายและเลขหน้า** | ฟิลด์นอกตาราง **แสดงซ้ำทุกหน้าเสมอ** (ไม่มี `first`/`last` `pageScope`) + เพิ่ม built-in token **`$page`** และ **`$total_pages`** |
| **การรันเลขลำดับแถว** | ใช้ token **`$row_index`** รันเลข 1-based **ต่อเนื่องข้ามหน้าอย่างเดียว** (หน้า 1: `1..12`, หน้า 2: `13..15`) |
| **จำนวนกลุ่มตารางต่อโปรไฟล์** | จำกัด **1 Repeating Row Group ต่อ 1 Paper Profile** ใน v1 แต่เก็บ schema เป็น array `repeatGroups?: PaperProfileRepeatGroup[]` เพื่อให้ขยายได้ในอนาคตโดยไม่ breaking change |
| **รูปแบบ Job หลายหน้า** | **1 Print Job ที่มี N หน้าในเอกสาร HTML เดียว** (`<section data-printops-page="1..N">`) — คง 1 `request_id` = 1 job = 1 callback, บันทึก `metadata.pageCount = N`, ป้องกันงานอื่นแทรกกลางใบ |
| **กรณี Array ว่าง/หายไป** | พิมพ์ **1 หน้าตามปกติ** (ส่วนหัว/หัวตารางครบ พื้นที่รายการว่าง) พร้อมแนบ non-blocking render warning หากคีย์ `arrayKey` ไม่มีใน payload |
| **เพดานจำนวนหน้าสูงสุด** | **จำกัดสูงสุด 8 หน้าเท่ากันทุกช่องทางพิมพ์** (รวมค่าคงที่ `MAX_LABEL_PAGES = 8` ไว้ที่ `@printerops/shared`); หากเกินให้ปฏิเสธด้วย HTTP `422` (`RENDER_PAGE_LIMIT_EXCEEDED`) |
| **Backward Compatibility** | คงการรองรับ wildcard เดิม (`prescriptions[].drug_name`) และ indexed path (`items[0].drug_name`) ให้ทำงานได้เหมือนเดิม 100% |

---

## 2. สเปก Data Model, Geometry & Tokens

### 2.1 Domain Schema (`@printerops/domain` & `@printerops/shared`)

เพิ่ม interface `PaperProfileRepeatGroup` และเชื่อมกับ `PaperProfile` / `PaperProfileField`:

```ts
export type RepeatRowDirection = 'auto' | 'down' | 'right' | 'left' | 'up';

export interface PaperProfileRepeatGroup {
  /** รหัสอ้างอิงภายในโปรไฟล์ (เช่น "items_table") */
  id: string;
  /** ชื่อกลุ่มที่แสดงใน Layers / Inspector (เช่น "รายการยา") */
  name: string;
  /** payload path ของ array ต้นทาง (รองรับ nested เช่น "items" หรือ "order.items") */
  arrayKey: string;
  /** ระยะห่างระหว่างแถวต่อแถว (mm) เช่น 4.5 */
  rowPitchMm: number;
  /** จำนวนแถวสูงสุดต่อ 1 หน้า (integer >= 1) เช่น 12 */
  rowsPerPage: number;
  /** ทิศทางการเรียงแถว; ค่าเริ่มต้น 'auto' คำนวณจาก rotation ของฟิลด์ในกลุ่ม */
  direction?: RepeatRowDirection;
}
```

- บน `PaperProfile` และ `LabelDesignProfile`: เพิ่ม `repeatGroups?: PaperProfileRepeatGroup[]`
- บน `PaperProfileField` และ `LabelDesignField`: เพิ่ม `repeatGroupId?: string` (หากระบุไว้ ค่า `key` ของฟิลด์นั้นจะ resolve **เทียบกับแต่ละ element ใน `items`** เช่น `drug_name`, `dispense_source`, `qty`, `$row_index`)
- บน `RenderPrintPayloadResult`: เพิ่ม `pageCount?: number`

### 2.2 กติกาคำนวณทิศทางการเลื่อนแถว (`direction: 'auto'`)

คำนวณพิกัดแถวที่ `rowIdx` (`0 .. rowsPerPage - 1`) จากพิกัดแถวแรก `(field.xMm, field.yMm)` ให้ตรงกับมุมหมุนใน `packages/shared/src/field-limits.ts:L101-L120`:

| `rotation` ของฟิลด์ในกลุ่ม | `direction: 'auto'` | เวกเตอร์ขยับต่อแถว `(dx, dy)` | ตัวอย่างบนโปรไฟล์ `summary` |
|---|---|---|---|
| `0°` | `'down'` | `(0, +rowPitchMm)` | แถวเลื่อนลงล่าง |
| `270°` | `'right'` | `(+rowPitchMm, 0)` | `xMm = 21.1, 25.6, 30.1, ..., 70.6` (+4.5 mm ตรงเป๊ะ!) |
| `90°` | `'left'` | `(-rowPitchMm, 0)` | แถวเลื่อนซ้าย |
| `180°` | `'up'` | `(0, -rowPitchMm)` | แถวเลื่อนขึ้นบน |

> หากมีฟิลด์ในกลุ่มหลายตัวที่มี `rotation` ต่างกัน ใช้ `rotation` ของฟิลด์แรกในกลุ่มเป็นเกณฑ์สำหรับ `'auto'` หรือให้ผู้ใช้ออกแบบระบุ `direction` เองได้

### 2.3 Built-in Tokens & การ Resolve ค่า

| Token | ใช้งานได้ใน | ค่าที่ได้ |
|---|---|---|
| `$row_index` | ฟิลด์ใน Repeating Group | ลำดับ 1-based ต่อเนื่องข้ามหน้า = `(pageIndex * rowsPerPage) + rowIdx + 1` |
| `$page` | ฟิลด์นอกตาราง (หรือในตาราง) | เลขหน้าปัจจุบัน `1 .. totalPages` |
| `$total_pages` | ฟิลด์นอกตาราง (หรือในตาราง) | จำนวนหน้าทั้งหมด `Math.max(1, Math.ceil(items.length / rowsPerPage))` |

- รองรับการใส่ `prefix` / `suffix` ของฟิลด์เดิมร่วมกับ token เหล่านี้ได้ทันที (เช่น ฟิลด์ `key: "$page"`, `prefix: "หน้า "` และฟิลด์ `key: "$total_pages"`, `prefix: "/ "` หรือ `formatFieldValue` ตามปกติ)
- ภายในแถว: หากคีย์ใน element เป็น `undefined` / `null` / `""` → แสดงค่าว่าง (หรือ `defaultValue` ถ้าตั้งไว้) **เฉพาะเซลล์นั้น** โดยไม่ข้ามแถวและไม่ดันคอลัมน์อื่นเลื่อนขึ้น

### 2.4 ตัวอย่างโครงสร้าง JSON ของโปรไฟล์ `summary` หลังมีฟีเจอร์นี้

```json
{
  "repeatGroups": [
    {
      "id": "rg_items",
      "name": "รายการยา",
      "arrayKey": "items",
      "rowPitchMm": 4.5,
      "rowsPerPage": 12,
      "direction": "auto"
    }
  ],
  "fields": [
    { "id": "qcttp4qw", "repeatGroupId": "rg_items", "key": "$row_index", "label": "ลำดับ", "defaultValue": "", "type": "text", "xMm": 21.1, "yMm": 96.2, "fontSize": 8, "bold": false, "color": "#000000", "align": "left", "rotation": 270 },
    { "id": "ikolrh37", "repeatGroupId": "rg_items", "key": "dispense_source", "label": "H/M", "defaultValue": "", "type": "text", "xMm": 21.1, "yMm": 87.8, "fontSize": 8, "bold": true, "color": "#000000", "align": "left", "rotation": 270 },
    { "id": "oimp8nxp", "repeatGroupId": "rg_items", "key": "drug_name", "label": "ชื่อยา", "defaultValue": "", "type": "text", "xMm": 21.1, "yMm": 77.9, "fontSize": 8, "bold": false, "color": "#000000", "align": "left", "rotation": 270, "displayWidthMm": 66, "shrinkToFit": true },
    { "id": "rcjcwcbw", "repeatGroupId": "rg_items", "key": "qty", "label": "จำนวน", "defaultValue": "", "type": "text", "xMm": 21.1, "yMm": 9.5, "fontSize": 8, "bold": false, "color": "#000000", "align": "left", "rotation": 270 }
  ]
}
```

> สังเกตว่า `drug_name` กลับมาใช้ `shrinkToFit: true` ได้เต็มรูปแบบต่อแถว และ `seq` รันอัตโนมัติด้วย `$row_index` โดยต้นทางไม่ต้องส่ง `seq` มาเลย

---

## 3. แผนการดำเนินงานตามลำดับ (7 Phases)

### Phase 1: Domain Model, Shared Constants & DB Migration
**เป้าหมาย**: วาง contract กลางให้ทุก package ใช้โครงสร้างและค่าเพดานเดียวกัน

- `packages/shared/src/label-geometry.ts` (และ export ใน `packages/shared/src/index.ts`):
  - ย้าย/ประกาศค่าคงที่กลาง `export const MAX_LABEL_PAGES = 8;` (แล้วให้ `packages/adapters/src/raw-tcp-9100/native-fallback.ts:L105` import จาก `@printerops/shared` แทนการกำหนดแยก)
  - เพิ่ม helper `resolveRepeatStepMm(group, memberFields): { dxMm: number; dyMm: number }` และ `offsetFieldForRow(field, step, rowIndex)` เพื่อใช้ร่วมกันระหว่าง renderer, validator และ Canvas
- `packages/domain/src/models/template.ts`:
  - เพิ่ม `RepeatRowDirection`, `PaperProfileRepeatGroup`
  - เพิ่ม `repeatGroups?: PaperProfileRepeatGroup[]` ใน `PaperProfile` และ `repeatGroupId?: string` ใน `PaperProfileField`
  - เพิ่ม `pageCount?: number` ใน `RenderPrintPayloadResult` และ `TemplatePreview`
  - เพิ่ม `TemplateRenderWarningCode`: `'REPEAT_GROUP_UNSUPPORTED'` สำหรับแจ้งเตือนใน Native Engine (`DPL`/`ZPL`/`TSPL`)
- `apps/api/src/infra/db/sqlite.schema.ts`:
  - อัปเกรด `CURRENT_SCHEMA_VERSION` จาก `12` → `13`
  - เพิ่ม `migrateVersionTwelveToThirteen()`: `ensureColumn(db, 'paper_profiles', 'repeat_groups', 'TEXT')` (nullable เพื่อ backward-compatible 100%)
  - อัปเดต `CREATE TABLE IF NOT EXISTS paper_profiles` ใน `migrateVersionZeroToOne` ให้มีคอลัมน์ `repeat_groups TEXT` ด้วย
- `apps/api/src/infra/repos/sqlite/sqlite-paper-profile.repo.ts` และ in-memory repo ที่เกี่ยวข้อง:
  - อ่าน/เขียน `repeat_groups` ผ่าน `fromJson(row['repeat_groups'], [])` / `toJson(...)`

### Phase 2: Shared Multi-Page Label Renderer (`@printerops/shared`)
**เป้าหมาย**: คงหลัก **"Single Renderer"** — ทั้ง API print, Template preview และ Paper Studio PrintPreview ใช้โค้ดสร้าง HTML ชุดเดียวกัน

- `packages/shared/src/label-design.ts`:
  - เพิ่ม `repeatGroups?: PaperProfileRepeatGroup[]` ใน `LabelDesignProfile` และ `repeatGroupId?: string` ใน `LabelDesignField`
  - เพิ่มฟังก์ชันหลัก **`renderLabelPagesHtml(profile, options)`** คืน `{ html, pages, pageCount, warnings }`:
    1. **กรณีไม่มี `repeatGroups`**: คืนผลลัพธ์เดิม 1 หน้า (`renderLabelPageHtml`) — **byte-for-byte identical** กับ `v0.1.97`
    2. **กรณีมี `repeatGroups[0]`**:
       - อ่าน array ผ่าน `readPayloadPath(values, group.arrayKey)` (ถ้าไม่มี → `[]` + warning `Missing field: ${group.arrayKey}`; ถ้าไม่ใช่ array → `[]` + warning)
       - คำนวณ `totalPages = Math.max(1, Math.ceil(items.length / group.rowsPerPage))`
       - ตรวจ `if (totalPages > MAX_LABEL_PAGES)` → โยน error ที่ API แปลงเป็น `AppError('RENDER_PAGE_LIMIT_EXCEEDED', ..., 422)`
       - วนสร้างแต่ละหน้า `p = 0 .. totalPages - 1`:
         - แยก `staticFields` (ไม่มี `repeatGroupId`) กับ `rowFields` (มี `repeatGroupId === group.id`)
         - Render `staticFields` ด้วยบริบท `{ ...values, $page: p + 1, $total_pages: totalPages }`
         - วน `rowIdx = 0 .. pageItems.length - 1`:
           - คำนวณ `globalRowIndex = p * group.rowsPerPage + rowIdx + 1`
           - Render แต่ละ `rowField` ที่ตำแหน่ง `(xMm + dx * rowIdx, yMm + dy * rowIdx)` ด้วยบริบทแถว (อ่าน `$row_index`, `$page`, `$total_pages` หรือ path ภายใน `pageItems[rowIdx]`, รองรับ `formatFieldValue`, `renderSymbol` สำหรับ barcode/QR, และ `shrinkToFit` รายแถว!)
         - รัน `applyShrinkToFit()` บน HTML ของหน้านั้น และครอบด้วย `wrapInLabelPage(...)`
       - **ถ้า `totalPages === 1`**: คืนหน้าเดียวนั้นตรงๆ (ผ่าน `withPrintFontFace`)
       - **ถ้า `totalPages > 1`**: ครอบแต่ละหน้าด้วย `<section data-printops-page="${p + 1}" style="position:relative;display:block;width:${pageW}mm;height:${pageH}mm;margin:0;padding:0;overflow:hidden;box-sizing:border-box;break-inside:avoid;page-break-inside:avoid;${notLast ? 'break-after:page;page-break-after:always;' : ''}">...</section>` แล้วรวมด้วย `hoistPrintFontFace(...)`
  - อัปเดต `renderLabelFieldsHtml(profile)` (สำหรับ companion template):
    - เมื่อมี `repeatGroups` ให้คง `staticFields` ตามปกติ และแนบ declarative marker `<template data-printops-repeat-group="<id>" data-array-key="..." data-row-pitch-mm="..." data-rows-per-page="..." data-direction="...">...row field spans...</template>` เพื่อให้ `ensureFieldsTemplate` ตรวจจับการเปลี่ยนแปลงและ sync companion template อัตโนมัติเมื่อแก้ค่ากลุ่ม
  - แถมแก้ bug เล็กที่พบ: เพิ่ม `line-height:${PRINT_LINE_HEIGHT};` ใน `renderFieldHtml` สำหรับ multi-line text span (`lines > 1`) ให้ตรงกับ Canvas (`apps/web/src/features/paper-profiles/components/PaperCanvas.tsx:L749`)

### Phase 3: API Validation, Import/Export & Template Renderer
**เป้าหมาย**: ตรวจสอบความถูกต้องของพิกัดแถวสุดท้าย, รองรับ import/export, และ render หลายหน้าใน production flow

- `apps/api/src/routes/v1/paper-profile-validation.ts`:
  - เพิ่ม `checkRepeatGroups(body)`:
    - ตรวจ `repeatGroups` เป็น array และ `length <= 1`
    - ตรวจ `id`, `name`, `arrayKey` ไม่ว่าง, `rowPitchMm > 0`, `rowsPerPage` เป็น integer `1..100`, `direction` อยู่ใน whitelist
    - ตรวจ `field.repeatGroupId` ต้องอ้างอิง `id` ที่มีอยู่ใน `repeatGroups`
    - **ตรวจขอบเขตแถวสุดท้าย (`rowIdx = rowsPerPage - 1`)**: จำลองเลื่อนทุก member field ไปที่ตำแหน่งแถวสุดท้ายแล้วตรวจด้วย `fieldContentFitsPaper()` (ทั้งกรณีหน้าเดี่ยวและ multi-column cell) เพื่อแจ้ง error/warning ก่อนบันทึกหากตั้ง `rowsPerPage` เกินขนาดกระดาษ
- `apps/api/src/routes/v1/template.routes.ts`:
  - อัปเดต `/paper-profiles` create/update, `/paper-profiles/export`, `/paper-profiles/:id/export`, `/paper-profiles/import` และ version restore ให้เก็บ/ส่งต่อ `repeatGroups` ครบทุกเส้นทาง
- `apps/api/src/infra/template/simple-template-renderer.ts`:
  - ขยาย `FIELD_PATTERN` และ `COMBINED_PATTERN` (`L29-L41`) ให้รองรับอักขระ `$` (`[a-zA-Z0-9_.\-\[\]*$]+`)
  - ใน `renderPrintPayload()` และ `renderPreview()`:
    - เมื่อ `template.engine === 'HTML'` และ `paperProfile.repeatGroups?.length > 0` และ `template.content` มี marker `data-printops-repeat-group`:
      - เรียกใช้ `renderLabelPagesHtml()` จาก `@printerops/shared` (พร้อม resolve barcode/QR async ล่วงหน้าสำหรับทุกแถวในแต่ละหน้า)
      - คืน `{ renderedPrintPayload, warnings, pageCount, renderTimeMs }`
      - หาก `totalPages > MAX_LABEL_PAGES` ให้โยน `AppError('RENDER_PAGE_LIMIT_EXCEEDED', ..., 422)` (ซึ่ง `AcceptExternalJobService` จะส่ง HTTP `422` กลับผู้เรียกทันที)
    - เมื่อ `template.engine !== 'HTML'` แต่ `paperProfile.repeatGroups?.length > 0`: แนบ `REPEAT_GROUP_UNSUPPORTED` warning ชัดเจน
  - ใน `previewMarkup()`: รองรับแสดงผลหลายหน้าใน Template Preview
- `apps/api/src/services/accept-external-job.service.ts`:
  - ส่งต่อ `pageCount: rendered.pageCount ?? 1` เข้า `job.metadata.pageCount` เพื่อให้หน้า `JobDetail` และ audit log แสดงจำนวนหน้าจริง
  - คง `AppError` code `RENDER_PAGE_LIMIT_EXCEEDED` (`422`) ไม่ให้โดนหุ้มกลบเป็น error อื่น
- `apps/api/src/services/job-preview.service.ts`:
  - ตรวจให้แน่ใจว่า HTML ที่มีหลาย `<section data-printops-page>` ไม่ถูกหุ้มด้วย single-page `overflow: hidden` ตอนพรีวิวในหน้า Job Detail

### Phase 4: Print Adapters Multi-Page Compatibility (Windows Spooler, CUPS, Raw TCP 9100)
**เป้าหมาย**: แก้จุดติดขัดในชั้น Adapter เพื่อให้ทั้ง 3 ช่องทางพิมพ์ได้ครบทุกหน้าแม้มี Calibration Offset

- `packages/adapters/src/windows/windows-spooler.adapter.ts:L2330-L2349`:
  - **แก้ `applyHtmlCalibration()` (จุดเสี่ยงสำคัญ!)**: ปัจจุบันฟังก์ชันนี้หุ้ม HTML ทั้งก้อนด้วย `<div data-printops-calibration-frame="true" style="...height:${page.heightMm}mm;overflow:hidden">` ซึ่งจะ **ตัดหน้า 2+ ทิ้ง** บนเครื่องพิมพ์ที่มีการตั้ง calibration offset
  - แก้ให้ตรวจจับ `<section data-printops-page="...">...</section>` หากมีมากกว่า 1 หน้า ให้หุ้ม calibration frame **ภายในแต่ละ `<section data-printops-page>`** แทนการหุ้มข้างนอกทั้งหมด (การแก้นี้ช่วยทั้ง Windows Spooler และ CUPS เพราะ CUPS เรียกใช้ฟังก์ชันเดียวกัน!)
- `packages/adapters/src/cups/cups-printer.adapter.ts:L745-L760`:
  - ทดสอบและยืนยันว่า CSS ที่ฉีดให้ Chromium (`--print-to-pdf`) ไม่ตัดหน้า 2+ เมื่อมี `<section data-printops-page>` (ตรวจสอบผลของ `html{contain:paint}` กับเอกสารหลายหน้าใน Chromium จริง และเพิ่มกฎ `[data-printops-page]:not(:last-child){break-after:page;page-break-after:always;}` ให้ครบเหมือน `windows-print-helper`)
- `packages/adapters/src/raw-tcp-9100/native-fallback.ts:L105`:
  - Import `MAX_LABEL_PAGES` จาก `@printerops/shared` และทดสอบ multi-page HTML ที่มี `<section data-printops-page="1..N">` ให้ rasterize ออกมาเป็น N ฉลากครบทุกหน้า (`<= 8` หน้า)
- `apps/windows-print-helper/Program.cs:L345`:
  - กลไก `printops-multipage` (`querySelectorAll('[data-printops-page]').length > 1` + `BuildPageCss`) รองรับอยู่แล้ว — เพิ่ม unit test ใน `apps/windows-print-helper.tests` เพื่อยืนยันเคสที่ภายใน `[data-printops-page]` มีทั้ง `data-printops-label-page` และ `data-printops-calibration-frame`

### Phase 5: Paper Studio UI (`apps/web`)
> ต้องปฏิบัติตามกฎ UI/UX governance ใน `DESIGN.md`, `docs/design/design-system.md`, `docs/design/visual-direction.md`, `docs/design/component-inventory.md` (ใช้ design tokens เท่านั้น, รองรับภาษาไทย/อังกฤษ, ทดสอบที่ 1440px / 1024px / 390px)

- **State & Serialization**:
  - `apps/web/src/features/paper-profiles/model/types.ts`: เพิ่ม `repeatGroups?: PaperProfileRepeatGroup[]` ใน `PaperForm` / `PaperProfile` และ `repeatGroupId?: string` ใน `DynamicField`
  - `apps/web/src/features/paper-profiles/model/serialization.ts`: รวม `repeatGroups` ใน `PaperProfileExport`, `serializeProfiles`, และ `buildPaperProfileSavePayload`
  - `apps/web/src/features/paper-profiles/model/validation.ts`: เพิ่ม validation ฝั่ง client ให้ตรงกับ API (ตรวจขอบเขตแถวสุดท้าย `rowsPerPage - 1`, `rowPitchMm > 0`, `repeatGroups.length <= 1`)
  - `apps/web/src/features/paper-profiles/state/editorReducer.ts` & `editorState.ts`: เพิ่ม reducer actions สำหรับ `CREATE_REPEAT_GROUP`, `UPDATE_REPEAT_GROUP`, `DELETE_REPEAT_GROUP`, `ASSIGN_FIELDS_TO_REPEAT_GROUP`, `REMOVE_FIELDS_FROM_REPEAT_GROUP` (ทำงานร่วมกับ Undo/Redo stack ได้ครบ)
  - `apps/web/src/features/paper-profiles/model/sampleData.ts`: เก็บ raw parsed sample payload JSON ไว้ส่งให้ PrintPreview และ Canvas เพื่อพรีวิวจำนวนแถว/จำนวนหน้าจริงตาม sample JSON
- **Inspector & Layers Panel**:
  - `apps/web/src/features/paper-profiles/studio/StudioInspector.tsx` / `apps/web/src/features/paper-profiles/components/PropertiesPanel.tsx` / `apps/web/src/features/paper-profiles/components/StudioLayersPanel.tsx`:
    - เมื่อเลือกหลายฟิลด์ (multi-select) หรือกดจาก panel: มีปุ่ม **"สร้างกลุ่มแถวซ้ำ (Repeating Row)"** (ปิดปุ่มพร้อมข้อความอธิบายเมื่อมีครบ 1 กลุ่มแล้ว)
    - ใน Inspector ของ Repeating Group: ตั้งค่า `name`, `arrayKey`, `rowPitchMm`, `rowsPerPage`, `direction` (`auto`/`down`/`right`/`left`/`up`), พร้อมปุ่มเพิ่ม/ถอดฟิลด์ออกจากกลุ่ม และปุ่มลบกลุ่ม (เมื่อลบกลุ่มให้คืนฟิลด์กลับเป็นฟิลด์ปกติไม่ลบฟิลด์ทิ้ง)
    - แสดง badge/ป้ายกลุ่มใน `StudioLayersPanel` และ `FieldCard` เพื่อแยกฟิลด์ในตารางกับฟิลด์ส่วนหัวชัดเจน + ปุ่มลัดใส่ token `$row_index`, `$page`, `$total_pages`
  - `apps/web/src/features/paper-profiles/studio/DynamicArrayHelp.tsx`: อัปเดตคู่มือแนะนำการใช้ Repeating Row สำหรับตารางหลายคอลัมน์ควบคู่กับ wildcard แบบคอลัมน์เดียว
- **Canvas Ghost Rows & Multi-Page Print Preview**:
  - `apps/web/src/features/paper-profiles/components/PaperCanvas.tsx`:
    - ฟิลด์ในแถวที่ 1 (`rowIdx = 0`) เป็น interactive field ที่ลาก/ปรับขนาด/จัดแนวได้ตามปกติ
    - วาด **Ghost Rows** (`rowIdx = 1 .. rowsPerPage - 1`, `pointer-events: none`, opacity อ่อนๆ) ขยับทีละ `rowPitchMm` ตามทิศทางจริง เพื่อให้ผู้ใช้งานเห็นขอบเขตทั้ง 12 แถวและเช็กการชนขอบกระดาษได้ทันทีบน Canvas!
  - `apps/web/src/features/paper-profiles/components/PrintPreview.tsx` & `apps/web/src/features/paper-profiles/model/labelGeometry.ts`:
    - เรียกใช้ `renderLabelPagesHtml()` ผ่าน `buildPrintPreview()`
    - เมื่อ `pageCount > 1`: แสดงแถบควบคุมสลับหน้า (`หน้า 1 / N`, ปุ่มก่อนหน้า/ถัดไป โดยใช้ component `Pagination` ที่มีอยู่แล้วใน `components/molecules/Pagination`) และแสดง warning เมื่อข้อมูลตัวอย่างเกิน `MAX_LABEL_PAGES` (8 หน้า)
- **Templates Local Preview & Job Detail**:
  - `apps/web/src/features/templates/hooks/helpers.ts`: ขยาย regex ให้รองรับ `$` token และรองรับ preview โปรไฟล์ที่มี `repeatGroups`
  - `apps/web/src/pages/JobDetail.tsx`: ยืนยันว่าการแสดงผล preview ของ job หลายหน้าแสดงครบทุกหน้า (หรือมีตัวสลับหน้า) พร้อมตัวเลข `pageCount` ที่แสดงอยู่แล้วใน `JobConfigurationPanel`
- **i18n**:
  - `apps/web/src/i18n/translations.ts`: เพิ่มคีย์แปลครบทั้ง `th` และ `en`

### Phase 6: Documentation & Example Profile
- อัปเดต `docs/architecture/template-system.md` อธิบาย Repeating Row Group, `$row_index`, `$page`, `$total_pages`, และกฎ `MAX_LABEL_PAGES = 8`
- บันทึกความคืบหน้าฝั่ง UI ใน `docs/design/refinement-progress.md`

### Phase 7: Verification & Regression Suite
- รันชุดทดสอบทั้งหมด (รายละเอียดในหัวข้อ 5) และรัน `trail build` เพื่ออัปเดต repo graph หลังแก้โค้ดเสร็จ

---

## 4. จุดเสี่ยงและข้อควรระวังสำหรับโปรแกรมเมอร์ (Critical Pitfalls)

1. **`applyHtmlCalibration()` ตัดหน้า 2+ ทิ้งบนเครื่องที่มี Calibration**: ทั้ง `WindowsSpoolerAdapter` และ `CupsPrinterAdapter` เรียกใช้ฟังก์ชันเดียวกันที่ `packages/adapters/src/windows/windows-spooler.adapter.ts:L2330-L2349` ต้องแก้ให้ wrap calibration ภายในแต่ละ `[data-printops-page]` เสมอ
2. **ห้ามทำลาย Single-Page Output เดิม**: เมื่อ `totalPages === 1` ต้องไม่ครอบด้วย `<section data-printops-page="1">` เพื่อให้ snapshot/fidelity tests เดิมและ behavior ของ `windows-print-helper` (`length > 1`) ตรงเดิม 100%
3. **Regex ของ Template Token ยังไม่รับเครื่องหมาย `$`**: ต้องอัปเดตทั้ง 3 จุด (`apps/api/src/infra/template/simple-template-renderer.ts:L29-L41`, `apps/api/src/infra/template/datamax-dpl-renderer.ts:L34`, `apps/web/src/features/templates/hooks/helpers.ts:L28`) มิฉะนั้น `{{$row_index}}`, `{{$page}}`, `{{$total_pages}}` จะไม่ถูกแทนค่า
4. **CUPS `html{contain:paint}` กับเอกสารหลายหน้า**: ต้องทดสอบใน Chromium จริง (`--print-to-pdf`) ว่า PDF ที่ได้มีจำนวนหน้าครบ `N` หน้าและไม่มีหน้าเปล่าเกินมา (เช่น จากความคลาดเคลื่อนทศนิยม 0.01 mm ของ height + `break-after: page`)
5. **พิกัด `rotation: 270` บนโปรไฟล์ `summary`**: ต้องทดสอบทั้งการ validate ขอบเขตแถวที่ 12 (`xMm = 21.1 + 11 * 4.5 = 70.6 mm`, `maxX = 70.6 + lineHeight <= 75 mm`), การวาด ghost rows บน Canvas (ต้องหมุน/เลื่อนไปทาง `+x` บนผืนกระดาษ portrait 75×100 mm ไม่ใช่ `+y`), และการลากฟิลด์แถว 1 แล้ว ghost rows ทั้ง 11 แถวขยับตามทันที
6. **Barcode/QR ภายใน Repeating Row**: `SimpleTemplateRenderer` encode barcode แบบ async แต่ `renderLabelPagesHtml` ใน `@printerops/shared` เป็น sync — ให้ pre-encode symbol map แบบ async ใน `SimpleTemplateRenderer` ก่อนส่ง synchronous `renderSymbol` callback เข้า `@printerops/shared` (ตาม pattern เดิมของ `LabelSymbolRenderer`)
7. **Schema Migration SQLite**: ทดสอบ upgrade จากฐานข้อมูล v12 เดิมที่มี `paper_profiles` อยู่แล้ว (คอลัมน์ `repeat_groups` เป็น `NULL`) ต้องอ่านกลับมาเป็น `repeatGroups: []` ได้โดยไม่ error

---

## 5. แผนการทดสอบและเกณฑ์ยืนยันผล (Verification Matrix)

### 5.1 Unit & Integration Tests ที่ต้องเพิ่มใหม่
- **`packages/shared`**:
  - `label-design-repeat-group.test.ts`:
    - `0` items → 1 หน้า, หัวตารางครบ, ไม่มีแถวข้อมูล
    - `3` items (`summary` 75×100, `rotation: 270`, `rowPitchMm: 4.5`, `rowsPerPage: 12`) → 1 หน้า, พิกัด `xMm = 21.1, 25.6, 30.1`, `$row_index = 1, 2, 3`, `$page = 1`, `$total_pages = 1`
    - `15` items (`rowsPerPage: 12`) → 2 หน้า (`data-printops-page="1"` และ `"2"`), หน้า 1 มี `1..12`, หน้า 2 มี `13..15`, หัวตารางซ้ำทั้ง 2 หน้า, `$page` = `1`/`2`, `$total_pages` = `2`
    - `drug_name` ยาวเกิน `66 mm` → `shrinkToFit` ย่อฟอนต์เฉพาะแถวนั้นโดยไม่กระทบแถวอื่นและคอลัมน์ `qty`/`dispense_source` ตรงแถวเป๊ะ
    - Element ที่ `dispense_source: null` หรือขาดคีย์ → แสดงช่องว่างเฉพาะแถวนั้น ไม่เลื่อนแถวล่างขึ้น
    - `97` items (`rowsPerPage: 12` → 9 หน้า > `MAX_LABEL_PAGES = 8`) → throw `RENDER_PAGE_LIMIT_EXCEEDED`
    - Legacy wildcard (`prescriptions[].drug_name`) และ indexed (`items[0].drug_name`) ยังผ่านเหมือนเดิม
- **`apps/api`**:
  - SQLite migration v12 → v13 test + round-trip CRUD / Export / Import JSON ที่มี `repeatGroups`
  - Validation test: ปฏิเสธเมื่อ `repeatGroups.length > 1`, `rowsPerPage` ทำแถวสุดท้ายล้นขอบกระดาษ, `repeatGroupId` ชี้ไปกลุ่มที่ไม่มี
  - `AcceptExternalJobService` integration test: 15 items → 1 Job เดียว, `metadata.pageCount === 2`; 97 items → HTTP `422` (`RENDER_PAGE_LIMIT_EXCEEDED`); Native engine (`DPL`/`ZPL`) → แนบ `REPEAT_GROUP_UNSUPPORTED` warning
  - `print-fidelity.browser.test.ts`: เรนเดอร์โปรไฟล์ `summary` 15 items ใน Headless Chromium วัดจำนวนหน้า PDF = 2 หน้า และวัดตำแหน่งแถวที่ 1 และ 12 ตรงตาม mm
- **`packages/adapters` & `apps/windows-print-helper.tests`**:
  - `windows-spooler.adapter.test.ts`: ทดสอบ `applyHtmlCalibration()` กับเอกสาร 2 หน้า → คง `<section data-printops-page="1">` และ `"2"` ครบ และแต่ละหน้าได้ calibration offset โดยไม่โดน `overflow:hidden` ตัดหน้า 2
  - `cups-printer.adapter.test.ts` & `native-fallback.test.ts`: ยืนยัน multi-page HTML 2 หน้าผ่านทุก transport
- **`apps/web`**:
  - Unit tests: `editorReducer` (สร้าง/แก้/ลบ/undo-redo กลุ่ม), `validation.test.ts` (เช็กแถวสุดท้ายล้นกระดาษ), `PaperCanvas` (วาด ghost rows ครบตาม `rowsPerPage - 1`), `PrintPreview` (แสดงตัวสลับหน้า `1 / 2` เมื่อ sample มี 15 items)
  - Playwright E2E test: สร้าง/นำเข้าโปรไฟล์ `summary` ที่มี `repeatGroups`, ใส่ sample JSON 15 items, ตรวจ ghost rows บน Canvas และสลับหน้า 1 ↔ 2 ใน Print Preview (ทั้งภาษาไทยและอังกฤษ ที่ 1440px, 1024px, 390px)

### 5.2 คำสั่งตรวจสอบก่อนปิดงาน
```powershell
npm run typecheck
npm run test -w packages/domain
npm run test -w packages/shared
npm run test -w packages/adapters
npm run test -w apps/api
npm run test -w apps/web
npm run build -w apps/web
npx playwright test
```
