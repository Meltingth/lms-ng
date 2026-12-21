# LMS-NG | TEST bootstrap และ HUD จำลอง

13 ธันวาคม 2026 · SERVER_TEST_BOOTSTRAP_AND_HUD · สำหรับ Architect

**สถานะ** เปิด HUD จาก preview บน loopback ได้ครบ 5 ตัว ผลทดสอบ frontend, build และเครื่องมือสร้าง SQL ผ่าน การตรวจ PostgreSQL จริงยังเป็น NOT_RUN และยังไม่มี backend integration หน้านี้ใช้ MockAdapter เท่านั้น ข้อมูล SIMULATED ทั้งหมด

> รายงานนี้บันทึกผลเฉพาะรอบ bootstrap ก่อนเพิ่ม [Gateway HUD และชุดทดสอบสังเคราะห์](GATEWAY_HUD_PLAN_GITSAFE.md) เวอร์ชันและจำนวนการทดสอบด้านล่างอ้างถึง baseline ของรอบนั้น

## ผลที่ตรวจซ้ำในรอบนี้

| รายการ | ผล |
|---|---|
| Repository | https://github.com/Meltingth/lms-ng.git  ·  codex/frontend-hud |
| Baseline | `7defb01030d54d0053395779888238f60073a220` ตรงกับ local HEAD, upstream, branch บน origin และ remote HEAD ตรวจทั้งก่อนและหลังทำงาน |
| การรักษางานเดิม | Working tree สะอาด ใช้สำเนาจาก git archive ที่ตรึง SHA สำหรับ npm ci จาก cache ตาม package-lock.json ไม่เปลี่ยน source, SQL, Contract, dependencies หรือ dist ใน checkout ไม่มี commit, merge หรือ push |
| Contract | frozen 2.0.0-draft.2 สถานะ DRAFT ตรวจ tree hash 38 ไฟล์ได้ `sha256:ed2414fb8e830a9c281499c9a5cff8ba441668acb5b98fbb2265a6da5e4d18b3` ยังไม่อนุมัติ draft.3 |
| Frontend | npm test ผ่าน 138/138 รวม 10 ไฟล์ · npm run build ผ่าน TypeScript และ Vite 362 modules · JS 533.48 kB หลัง minify เกิน warning 500 kB |
| HUD | http://127.0.0.1:4173/ บนเครื่องที่ทดสอบเท่านั้น ตรวจ SHA-256 ของ HTML, JS และ CSS ที่ตอบ HTTP 200 ตรงกับ build ใหม่ทั้ง 3 รายการ |
| Browser | Chrome 10/10, Edge freshness 16/16, Edge frame 9/9 ผ่าน ไม่พบ page error หรือ external resource request ในชุด browser/freshness |
| จอจริง | Chrome Guest เต็มจอผ่าน F11 เห็น W-01 ถึง W-05, TEST/SIMULATED และสถานะ FRESH/ONLINE กับ STALE/OFFLINE มี notification อื่นทับด้านขวาล่าง ต้องตรวจพื้นที่นี้ซ้ำตอนรับมอบ |
| การแสดงผล | ที่ 1920 × 1080 ใน QA ขนาดหน้าตรง viewport ไม่ล้นทั้งสองแกน ปุ่ม Full Screen เข้าและออกได้ใน Edge QA เบราว์เซอร์ฝังตัวแจ้งว่าเปิด Full Screen ไม่สำเร็จ ไม่ได้ทดสอบติดตั้ง kiosk |
| PostgreSQL preparation | generator tests 15/15 และ static checks 13/13 ผ่าน ได้ rollback-only bundle มี 12 recorded checks และ 14 negative checks จบด้วย ROLLBACK และตรวจ schema หลังจบ |
| PostgreSQL execution | **NOT_RUN** ยังไม่มีปลายทาง PostgreSQL 16 ที่ยืนยันและได้รับอนุมัติ ไม่ได้สร้างฐาน รัน DDL, migration หรือ seed |

การจำลองนับ 4 ช่องที่ติดตามจาก 5 ตัว W-04 อยู่ในสถานะ OUT_OF_SERVICE และ W-05 คง raw code 22 แบบไม่ทราบชั้น เมื่อข้อมูลหมดอายุ 30 วินาที ระบบจำลองเปลี่ยน FRESH เป็น STALE และ heartbeat เป็น OFFLINE ตัวบอกสถานะนี้ใช้เฉพาะ fixture ไม่มีการตรวจ Gateway ภาคสนามในรอบนี้ การกดเดินข้อมูล 1 ขั้นอาจอัปเดตเฉพาะบางช่อง การโหลดใหม่เริ่ม session จำลองใหม่

Chrome ตรวจ interpolation จริงที่ตำแหน่งระหว่างทางและปลายทาง Edge ตรวจการหยุดทันทีระหว่างจำลอง WS หลุด การคงตำแหน่งเมื่อ STALE และ reduced motion ยังไม่ได้วัด FPS บนจอจริงหรือทดสอบระยะยาว ภาพจาก QA อัตโนมัติใช้เวลาจำลองที่กำหนดในสคริปต์ หลักฐานเครื่องและภาพเก็บแยกจากเอกสารนี้

## เรื่องที่ยังต้องตัดสิน

- คง C01 FAIL, ui-enums draft.1 ไม่ตรงกับ draft.2 และ root Ajv 8.17.1 advisory GHSA-2g4f-4pwh-qvx6 ไว้ตามเดิม การติดตั้งแบบ offline ไม่ได้ทำ dependency audit ใหม่
- การอ่านไฟล์พบเวอร์ชัน draft.1 ใน migration และความเสี่ยง producer registration ซ้ำเมื่อรัน seed รอบสอง รอตรวจ candidate_version และ seed_rerun_* บน PostgreSQL จริง ยังไม่มีผล PASS/FAIL ของ SQL
- TEST seed มี S-01 ถึง S-03 ขณะที่ HUD แสดง 5 ตัวจาก fixture และขอบบนของ partition สุดท้ายใน migration เป็น 2026-12-01 แบบไม่รวมวันนั้น ต้องทบทวนก่อน ingest
- ต้องวัด RAM ที่รองรับการทำงานพร้อม HUD ยืนยัน clock offset ของทั้งสองฝั่ง และพัฒนา network PlatformAdapter ภายในขอบเขตที่ได้รับอนุมัติ
- รายละเอียดเวอร์ชัน พอร์ต storage สิทธิ์ TLS backup startup และรายการข้อมูลจาก Gateway อยู่ใน [แผน TEST](plan/TEST_STACK_PLAN_GITSAFE.md) เสนอ `mqtts://mqtt-test.example.invalid:8883` สำหรับ simulator เฉพาะ `lms-sim/v2` ยังไม่มี endpoint พร้อมรับข้อมูล

## ลำดับส่งต่อ

รอ Architect รวมรายงาน Gateway → กำหนด candidate ใหม่และตรวจแยกโดยอิสระ → อนุมัติขอบเขตตรวจ PostgreSQL 16 บนฐานว่างใหม่ → เก็บผล SQL และให้เจ้าของพิจารณา G-A → TEST Backend และข้อมูลสังเคราะห์ผ่าน MQTT, DB, API, WS และ HUD → client acceptance และ G-U → หลัง shadow และอนุมัติ G-C จึงพิจารณา LIVE canary รายตัว

ผลนี้เป็นการตรวจของผู้ปฏิบัติงาน ไม่มี independent audit หรือการอนุมัติ G-A, G-U, G-C และ deployment ไม่มีการปรับ Gateway, Capture, firewall, security policy, startup หรือรับ REAL telemetry

`nextAllowedAction: WAIT_FOR_ARCHITECT`
