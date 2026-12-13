# WhizdomLift → LMS-NG Operations HUD

ผลตรวจ 13 ธันวาคม 2026 · ข้อเสนอสำหรับ Architect ก่อนเพิ่ม Gateway HUD แบบอ่านอย่างเดียว · ยังไม่มีการอนุมัติ G-A/G-U/G-C

**ข้อเสนอสำหรับขั้นออกแบบ** ใช้ตัวอ่านไฟล์ที่ทำงานแยกจาก Capture และส่งทุกการเปลี่ยนสถานะที่ยืนยันได้ไป Backend ใช้ API ของจอเดิมเพื่อเทียบผลในช่วงทดสอบที่ได้รับอนุญาต การถามค่าล่าสุดเพียงอย่างเดียวทำให้บางช่วงการเคลื่อนที่หายไปได้

> **สถานะหลังการทดลอง** เพิ่ม [Gateway HUD แบบอ่านอย่างเดียว](../../../apps/web/gateway/README.md) แยกจาก TEST แล้วใน commit `98763e4` ใช้เปรียบเทียบข้อมูลที่ Viewer ส่งมาเท่านั้น ยังไม่มีการรับรองการส่งครบทุกเหตุการณ์หรือการเชื่อมระบบ Backend ตามแผนด้านล่าง

## ฐานที่ตรวจ

- ฐานอ้างอิง WhizdomLift main `2278d3c4dac62594496f4c6afd7a391ea2d07e1c` รวม `log_lift.py`, `lift_decode.py`, `lift_now.py` และ launcher การตรวจ SHA-256 ยืนยันได้เฉพาะไฟล์บนดิสก์
- LMS-NG codex/frontend-hud `7defb01030d54d0053395779888238f60073a220` ใช้ frozen 2.0.0-draft.2 ที่ `sha256:ed2414fb8e830a9c281499c9a5cff8ba441668acb5b98fbb2265a6da5e4d18b3` ส่วน branch feature/lms-ng-revise-v2 ของ WhizdomLift ที่ 96da07d มี draft.3 สถานะ DRAFT ซึ่งยังไม่อนุมัติ ห้ามใช้แทน baseline หรือสรุปว่า Gateway main กำลัง publish ด้วย draft.3
- อ้างอิงเอกสารและตัวอย่างสังเคราะห์จาก [feat/gateway-baseline-handoff ที่ตรึง SHA](https://github.com/Meltingth/WhizdomLift/blob/183eeb2a0900522c5e85d1f699951da68c46595a/docs/handoff/2026-12-11_gateway_baseline_handoff.md) โดยไม่ merge และไม่เปลี่ยน branch ผู้อ่านต้องมีสิทธิ์เข้าถึง repository ต้นทาง
- จอ Viewer เดิมเรียก `GET /api/now` ผ่าน loopback ทุก 2 วินาที ข้อมูลเป็น snapshot ซึ่งอาจข้ามสถานะระหว่างรอบอ่าน ไม่พบ `lift_view.py` ใน main ที่ตรวจ การตรวจภายหลังพบสคริปต์อยู่นอก checkout จึงแยกส่วนนี้จากเวอร์ชันที่ตรึงไว้
- OperationsHud.tsx:13 สร้าง createSimulatedRuntime โดยปริยาย, realtime/runtime.ts:22–29 สร้าง createMockAdapter, realtime/client.ts:13–14 ระบุข้อมูลในหน่วยความจำ, realtime/store.ts:45 ปฏิเสธ origin นอก SIMULATED ส่วน model/viewModel.ts:25,29 ผูกสถานะกับ gateway จำลอง และ OperationsHud.tsx:67 ระบุ MOCK STREAM ข้อกำหนดเหล่านี้ต้องคงอยู่ในโหมด TEST

## การทดสอบสังเคราะห์ที่แยกจากบริการจริง

1. ใช้เฉพาะ 13 fixture สังเคราะห์และ test จาก branch handoff กับไฟล์ decoder จาก main รันได้ 341 รายการ ok ไม่มี failure แต่มี 4 ข้อจำกัดที่ test แจ้งเป็น info ได้แก่ รับ mask ยาวเกิน อ่านบรรทัดที่ยังไม่จบ และกรณีรับบอร์ดผิดตัวสองแบบ
2. อ่าน normal_trip ของบอร์ดสมมติ 9 เท่านั้น ยืนยัน SHA-256 `8a1e7fa8cc57c29bf552b184ca6e54e06c3f7c9059594b2d3b075faea8b957c8` ตรวจขอบเขต identity แบบออฟไลน์ แยก 52 แถวที่สมบูรณ์และใช้ debounce_pins 250 ms ได้ 32 สถานะตรงกับ expected ดึง label สำหรับทดสอบจาก WHZ-PAX ในไฟล์ seed โดยไม่ได้รัน SQL
3. ส่ง snapshot 1 และ delta 31 ผ่าน WebSocket ชั่วคราวบน loopback ไปยัง store กับ OperationsHud ของจริงใน Vitest/jsdom ผ่านการตรวจ DOM ทั้ง 32 สถานะของ S-01 จุดจอด 1 → 9 → B1 ไม่วางตำแหน่งบนรางโดยไม่มี displayAnchor ที่อนุมัติ อีกสี่ช่องเป็นตัวแทนไม่มีข้อมูลในชุดทดสอบนี้
4. ตรวจรับข้อมูลซ้ำและเก่า การขาด revision การขอ snapshot ซ้ำ การไม่ต่ออายุ source จาก snapshot เก่า การปฏิเสธ origin LIVE และ site อื่น และการแจ้ง SERVER_DISCONNECTED ผ่าน ชุดรวม 139/139 รวมการทดสอบใหม่นี้ 1 รายการ
5. เปรียบเทียบ snapshot ทุก 2,000 ms ในเที่ยวเดียวกัน โดยรวมค่าซ้ำของ (code,running) ติดกันเป็นช่วงเดียว ได้ 26 ช่วง สั้นสุด 1,300 ms ทดลองครบ 2,000 ตำแหน่งเริ่มต้นห่างกัน 1 ms และให้ช่วงสุดท้ายค้างอยู่ พบพลาด 4–5 ช่วงในทุกกรณี ตัวเลขนี้เป็นผลจำลอง ไม่ได้วัดอัตราพลาดของลิฟต์จริง
6. ขอบเขตทดสอบเป็นการเล่นข้อมูลย้อนหลังแบบเร่งเวลา ใช้ transport จริงภายในเครื่องและป้อนเข้า store ผ่าน test harness ยังไม่ทดสอบระยะหน่วงภาคสนาม, API production, DB, broker, บัญชีผู้ใช้, การยืนยันตัวตน หรือการเชื่อมข้ามเครื่อง

## แนวทางที่เสนอ

### 1. แหล่งข้อมูลและการยืนยันตัวตน

- แยก reader ออกจาก log_lift.py อ่านเพิ่มทีละบรรทัดที่จบครบ เปิดอ่านโดยยอมให้ logger เขียนต่อได้ ห้ามเปิด serial เพิ่ม ห้ามแก้ไฟล์ Capture ห้ามรีสตาร์ต logger ห้ามอ่านทั้งไฟล์วนทุกครั้ง จัดการ rotation, truncate, ขาดช่วง, board reboot, clock wrap และเที่ยงคืน เก็บ cursor พร้อม file identity หลังบันทึกรายการใน outbox แบบ durable แล้ว
- ระบุ identity จาก beacon และ registry ของ site/gateway/elevator ที่ได้รับการยืนยัน ห้ามเดาจาก COM หรือลำดับ array เมื่อมี link lost, wrong board, restart หรือ identity ไม่ชัดเจนให้หยุดยืนยันข้อมูลช่องนั้น กักข้อมูลที่ยังไม่ได้พิสูจน์ และระบุ UNKNOWN การรอ beacon ถัดไปอาจหน่วงราว 30 วินาที จึงต้องให้ Architect เลือกหลักฐานยืนยันต่อเฟรมหรือกลไกผูกตัวตนที่ให้ความเชื่อมั่นตามเกณฑ์ก่อนรับรอง latency
- ตรวจเวลาและ mask 13 หลักแบบเต็มบรรทัด ใช้ debounce ต่อขา 250 ms เป็นค่าเริ่มทดสอบตาม capture_status.py:67 เทียบหลักฐานซ้ำก่อนตรึง signalConfigVersion ไม่ใช้เฉพาะ UP/DN ตัดสินทิศ เพราะ contact อาจเตรียมทิศของเที่ยวถัดไป คง UNKNOWN หากทิศยังพิสูจน์ไม่ได้
- ส่งรหัสดิบ motion, quality และหลักฐานเวลาการสังเกตให้ Backend กำหนด floorDisplay, floorKind, profile และ anchor ห้ามอนุมานชั้น W-05 รหัส 3–46 จากสูตรหรือจากเลขชั้นผู้โดยสาร จุดอ้างอิงใหม่ใน handoff ต้องผ่านการทบทวนก่อนอัปเดต profile ช่อง 4 ต้องไม่มีสถานะชั้นจำลองติดมาถ้าไม่มีแหล่งข้อมูล ห้ามอนุมานสถานะประตูจาก motion

### 2. การส่งและการแสดงผล

- เส้นทางที่เสนอคือ reader → durable outbox → MQTT 5 TLS → ingest worker → PostgreSQL → REST snapshot พร้อม watermark → WebSocket delta → PlatformAdapter → HUD แยกความปลอดภัยของ simulator, shadow และ LIVE ตรวจ identity, producerEpoch, streamSeq และ payload hash ก่อนรับ ห้ามแปลงข้อมูลสนามเป็น SIMULATED เพื่อผ่านตัวกรอง
- ส่งเฉพาะ uplink ตาม ACL ของแต่ละ identity ระบุ test-only namespace และห้าม action ไปยังลิฟต์ ACK สำหรับลบ outbox ต้องตรง identity และ hash หลัง commit หรือยืนยันรายการเดิมที่ commit แล้ว เก็บ observation time เดิมเสมอเมื่อ replay
- ปลายทาง TEST ที่เสนอเมื่ออนุมัติคือ MQTT TLS 8883, REST /api/v2/elevators?siteId={id}&embed=status, /api/v2/gateways และ WSS /ws ผ่าน TLS 8443 พร้อม ticket อายุสั้น ยังไม่มี listener ของระบบนี้ที่พร้อมใช้งานจริง
- สร้าง PlatformAdapter แบบแยกจาก MockAdapter และแยก policy ผู้ชม/สิทธิ์ เชื่อมหลัง sign-in และยืนยัน site, server, dataset, subscription ใช้ snapshot ก่อน delta ปฏิเสธ revision เก่า สลับ dataset หรือพบ gap ให้ resnapshot ไม่กลับไปแสดง fixture เมื่อระบบจริงหลุด ตรวจแก้ป้าย origin, จำนวนลิฟต์, ลำดับ service lift และตัวบ่งชี้ connection ตามหลักฐานจริง
- API เดิมเหมาะกับการเทียบค่าที่จุดเวลาเดียวกันภายใต้ขอบเขตที่ได้รับอนุมัติ ไม่ควรถือว่า now, as_of, last_line หรือ last_heard แทน lastValidStateAt ใน lift_now.py:459,519,591 การได้ยิน beacon กับเวลาของ state มีความหมายต่างกัน การอ่านผ่าน Viewer จึงยังใช้รับรองอายุการวัดตำแหน่งล่าสุดไม่ได้
- แยกเวลา state, field transport, Gateway heartbeat และ WS ตามกฎโครงการ ข้อมูลจริงเมื่อได้รับอนุมัติให้ state STALE ตั้งแต่ 90 s, field AGING 75–<90 s และ NO_RXTX ตั้งแต่ 90 s, heartbeat OFFLINE ตั้งแต่ 30 s, WS หลุดแสดง SERVER_DISCONNECTED และหยุด motion ทันที เกณฑ์ SIM 30 s ใช้กับ fixture เท่านั้น การจอดนิ่งอาจส่ง state ห่างกัน 60 s

### 3. เกณฑ์รับงานและการถอยกลับ

- รอข้อสรุป Contract, registry, ความเที่ยงตรงเวลาและการยืนยัน identity ก่อนทดสอบ PostgreSQL และ G-A แยกผู้พัฒนาจากผู้ตรวจอิสระ ทดสอบ TEST ด้วย simulator ให้ครบทุกช่องก่อนขอสิทธิ์เปรียบเทียบข้อมูลจริง
- งาน shadow ที่ได้รับอนุญาตต้องเทียบ event ตามบอร์ดและเวลาเดียวกัน บันทึกจำนวน missing/duplicate/order, false fresh, ความหน่วง p50/p95/p99 จากเวลาสังเกตถึง HUD, ความหน่วงจากการรอ identity และความไม่แน่นอนของ clock แยกกัน ทดสอบตัดเครือข่าย ย้อนส่ง เหตุข้ามเที่ยงคืน สลับบอร์ด และมั่นใจว่า logger เขียนต่อได้ ห้ามรับรองตำแหน่งจากข้อมูลขาดหรือผิดบอร์ด
- หลังผ่านเกณฑ์จึงขอ client acceptance/G-U และ G-C แยกสำหรับ canary หนึ่งตัว การถอยกลับให้ปิดเฉพาะการเผยแพร่และการเชื่อม HUD ของส่วนเพิ่ม เก็บ outbox และแสดง disconnected ห้ามใช้ STOP_CAPTURE หรือหยุดทั้ง fleet

`nextAllowedAction: WAIT_FOR_ARCHITECT`
