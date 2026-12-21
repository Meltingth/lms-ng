# แผนติดตั้งและเชื่อมต่อ LMS-NG เฉพาะ TEST

รอบ 13 ธันวาคม 2026 · SERVER_TEST_BOOTSTRAP_AND_HUD · รอ Architect พิจารณา

**สถานะขณะทดสอบ bootstrap** มี HUD จำลองบน loopback ที่ `http://127.0.0.1:4173/` ใช้ข้อมูล TEST/SIMULATED ภายในหน้าเว็บ แสดง 5 ตัวจาก fixture ยังไม่มี network PlatformAdapter ที่เชื่อม Backend จริง การเปิดหน้านี้และผลทดสอบเครื่องมือสร้าง SQL ใช้ยืนยันได้เฉพาะขอบเขตของแต่ละการทดสอบ รายงานภายในเครื่องเก็บผลตรวจ Windows, พอร์ต, บริการ, รุ่นเครื่องมือจริงและภาพหน้าจอแยกไว้

**สถานะข้อเสนอ** ทุกแถวในตารางด้านล่างรออนุมัติ รวมถึงชื่อฐานข้อมูล บัญชี โปรแกรม และพอร์ต ตัวอย่างโดเมนลงท้ายด้วย `.invalid` มีไว้เพื่อหารือเท่านั้น ยังไม่มี endpoint สำหรับให้ Gateway เชื่อมต่อ รอบนี้ไม่มีการติดตั้งบริการ เปลี่ยน Capture เปิด firewall รับ REAL telemetry ส่งคำสั่งลิฟต์ สร้าง LIVE alarm หรืออนุมัติ gate

## 1. ขอบเขตและเงื่อนไขก่อนติดตั้ง

- อ้างอิง frontend สาขา `codex/frontend-hud` ที่ `7defb01030d54d0053395779888238f60073a220` และ Contract frozen `2.0.0-draft.2` สถานะ DRAFT ตาม `contracts/RELEASE_MANIFEST.json` ค่า tree hash ตาม `docs/frontend/FRESHNESS_CORRECTION_REVIEW.md` `sha256:ed2414fb8e830a9c281499c9a5cff8ba441668acb5b98fbb2265a6da5e4d18b3` ยังไม่อนุมัติ draft.3
- เครื่องเดียวทำหน้าที่ Server และแสดง HUD พร้อมกัน ให้เริ่มจาก PostgreSQL ชั่วคราวครั้งละงาน วัด RAM ที่เหลือ, committed memory, paging, CPU และ latency ขณะเปิด HUD ก่อนจัดสรร VM แยกสำหรับ broker และ Redis หากทรัพยากรไม่พอ ให้รอการเพิ่ม RAM หรือให้ Architect เลือกเครื่อง TEST แยก ห้ามยืม WSL distribution หรือ container engine ของระบบอื่น
- ก่อนทดสอบ TLS และ freshness ต้องมีหลักฐานการซิงก์เวลาของ Server และตัวจำลองทั้งคู่ เก็บแหล่งเวลา เวลาเทียบ UTC ค่าคลาดเคลื่อนและ `clockQuality` เทียบกับเกณฑ์ที่ตกลงกัน เวลาแสดงผลใช้ Asia/Bangkok เวลาใน payload ใช้ UTC ตาม Contract ถ้าเทียบเวลาไม่ได้ ให้แสดง UNKNOWN สำหรับอายุข้อมูลที่พิสูจน์ไม่ได้และระงับการรับรองผล ห้ามเปลี่ยนนโยบายเวลาเครื่องในรอบนี้
- ตรวจเจ้าของพอร์ตใหม่ทั้ง Windows และ VM ก่อน bind ทุกครั้ง แยกจากบริการเดิมและหลีกเลี่ยง 8080 ถ้าชนให้หยุดและเสนอพอร์ตใหม่ ตรวจพื้นที่ว่างและสิทธิ์โฟลเดอร์ก่อนสร้างข้อมูล ห้ามแทนที่ process หรือแก้ security policy เดิม

## 2. บริการที่เสนอให้ติดตั้งภายหลัง

| องค์ประกอบและรุ่นเป้าหมาย | พอร์ตและขอบเขต | ข้อมูลและสิทธิ์ |
|---|---|---|
| PostgreSQL 16 สำหรับตรวจ SQL เท่านั้น | `127.0.0.1:5433` ฐานใหม่ `lms_ng_verify_dell_20261213` หลังยืนยันชื่อและยืนยันว่าเป็นฐานว่างเฉพาะรอบ | ใช้ cluster ชั่วคราวแยกและบัญชีตรวจเฉพาะฐาน เริ่มและหยุดด้วยมือ ไม่มี startup เก็บผลตรวจและ hash แยกจากข้อมูลฐาน |
| PostgreSQL 16 สำหรับ TEST หลัง G-A | `127.0.0.1:5432` ฐานใหม่ `lms_ng_test` ต้องอนุมัติแยกจากฐานตรวจ | แยก `pgdata` และพื้นที่สำรอง เปิด SCRAM-SHA-256 และ TLS ตรวจตัวตนปลายทาง แยกบทบาท owner แบบ NOLOGIN, migrator, ingest, API และ backup ห้าม runtime ใช้ superuser |
| EMQX 5.x สำหรับ MQTT 5.0 | TLS/TCP `8883` เริ่มจาก simulator ภายในระบบ TEST วาง broker บน Linux VM แยก เผยแพร่เฉพาะ loopback ฝั่ง Windows ในระยะแรก ปิด listener ที่ไม่เข้ารหัสและหน้า admin จากเครือข่าย | แยกโฟลเดอร์ persistence, retained state, sessions, logs และ ACL ต่อ principal แยกผู้จำลอง, worker และ admin ห้าม anonymous |
| Redis 7.x | `127.0.0.1:6379` ผ่านการเชื่อมต่อส่วนตัวไป VM ทดสอบแยก ใช้ TLS และ ACL เฉพาะบริการ | เก็บเฉพาะ cache ที่สร้างใหม่ได้ กำหนดเพดาน RAM และ scope ของ key แยกตาม TEST กู้ cache จากฐานข้อมูลเมื่อเริ่มใหม่ |
| Backend/API/WS และ ingest worker ใช้ Node.js 22 และ NestJS 11 ตามเป้าหมายโครงการ | REST และ WS ที่ `127.0.0.1:3000` ผ่าน reverse proxy ส่วน worker เชื่อม broker และ DB ภายในเท่านั้น | แยกบัญชี worker ออกจาก API รันแบบไม่มีสิทธิ์ผู้ดูแล เก็บ audit และ log หมุนเวียนแยกตามบริการ จำกัดผู้ชมตาม TEST site |
| เว็บ HUD `@lms-ng/web` 0.1.0 กับ Caddy 2.x | `https://hud-test.example.invalid:8443/` ผ่าน TLS ใช้ origin เดียวสำหรับเว็บ, `/api/v2` และ WSS เริ่มผูก loopback | อ่าน static artifact จาก `apps/web/dist` แบบอ่านอย่างเดียว บัญชี proxy แยกจาก API และบัญชี Windows ผู้ชม เว็บไม่มีสิทธิ์ฐานข้อมูลหรือ broker |

เป้าหมายเดิมของโครงการอยู่ใน `docs/preflight/DEPENDENCY_MATRIX.md` ต้องตรวจรุ่นที่ยังได้รับการดูแล ความเข้ากันได้ ใบอนุญาต advisory ลายเซ็นและ hash ของ binary หรือ image digest ก่อนตรึงรุ่นติดตั้งจริง เอกสาร bootstrap เดิมเสนอ PostgreSQL 16.16 build 16.16-4 และ Caddy 2.11.9 ซึ่งยังต้องตรวจซ้ำ หาก RAM จำกัด อาจยื่น Mosquitto 2.1.4 เป็นทางเลือกเฉพาะ TEST ต้องให้ Architect ตัดสินใจก่อนและทดสอบ MQTT 5, ACL, TLS, session, LWT และ replay เทียบเป้าหมาย EMQX ห้ามสลับอัตโนมัติ

คง npm lockfile เดิมสำหรับ frontend ตรวจ Node ตามข้อกำหนดของ checkout แยกรุ่น build ออกจาก runtime ของ Backend ข้อเสนอ pnpm 10 ใน dependency matrix ใช้ได้ต่อเมื่อ Backend ที่ได้รับอนุมัติมี lockfile และขั้นตอน build รองรับ

### การดูแลบริการ

1. สร้างโครงสร้าง `<TEST_SERVICE_ROOT>` แยกจาก checkout และ runtime เดิม แยก binaries ที่ตรึงรุ่น, ข้อมูล, config, secrets, logs, backup staging และหลักฐาน ปิดการเข้าถึงข้ามบริการที่ไม่จำเป็น ข้อมูลลับอยู่ใน local secret configuration ภายใต้สิทธิ์เฉพาะบัญชีบริการ ห้ามบันทึกใน Git รายงาน log หรือ URL
2. เสนอ TLS 1.2 ขึ้นไปและเลือก 1.3 เมื่อรองรับ ใช้ TEST CA กับชื่อ SAN ตรง DNS ตรวจสายโซ่ อายุ การหมุนเวียนและเพิกถอนใบรับรอง เสนอ mTLS สำหรับ broker แยกใบรับรองต่อ principal การเชื่อมข้ามเครื่องต้องผ่านการอนุมัติเส้นทาง ต้นทาง ปลายทางและพอร์ตเฉพาะก่อน ห้ามเปิด DB, Redis, API ภายในหรือหน้า admin ให้ Gateway
3. เสนอให้สำรองฐาน TEST ก่อนเปลี่ยน schema และทุกวันด้วย `pg_dump -Fc` พร้อม role definitions ที่ละข้อมูลรหัสผ่าน เก็บ broker config/ACL และ state ที่จำเป็นตามวิธีของ broker รวมถึงรายการรุ่นและ hash ของแอป เข้ารหัสและเก็บนอกเครื่องอย่างน้อย 7 จุดคืนสภาพ แยกกุญแจออกจากสำเนา ซ้อม restore ลงระบบแยก ตรวจจำนวนแถว, epoch, watermark, outbox และการส่งซ้ำ วัด RPO/RTO ให้เจ้าของรับรองก่อนใช้งาน
4. ระยะทดสอบที่อนุมัติแล้วให้เริ่มด้วยมือ ตรวจเวลา ดิสก์และ certificate → VM/DB/broker/Redis → ตรวจ health ทุกตัว → worker → API/WS → proxy และเว็บ → ผู้ชม ปิดย้อนลำดับโดยหยุดข้อมูลจำลองก่อน ระบายงานที่ค้างและยืนยันธุรกรรมก่อนหยุดฐาน ถ้า dependency ใช้ไม่ได้ต้องรายงานตามจริงและหยุดขั้นที่พึ่งพา
5. การลงทะเบียน Windows service การกู้คืนหลัง restart และการเปิดเว็บหลัง sign-in ต้องมีแผนย้อนกลับและได้รับอนุมัติต่างหาก รอบนี้ไม่มี auto-login, Scheduled Task, production startup หรือ shortcut ใน Desktop/Startup งาน client installation ต้องรอ URL จริง การยืนยันตัวตนและบริการพร้อม

## 3. ลำดับงานและหลักฐานก่อนผ่านแต่ละขั้น

1. **แก้และตรวจ Contract ใน candidate ใหม่** รักษา frozen bytes และบันทึก C01 FAIL, ui-enums ระบุ draft.1 ไม่ตรงกับ draft.2 และ root Ajv 8.17.1 advisory ค้างไว้ ตรวจ C04 ให้ `streamSeq` แบบ decimal string อยู่ในช่วง int64 และตรวจ Python/Ajv regex parity ให้ตรงกัน ยุติข้อขัดแย้งเรื่อง topic suffix, ID กับ code, LWT, ACK กรณีข้อมูลผิด, semantics ของ heartbeat และ revision ของ snapshot/WS ระบุ base SHA, candidate SHA/hash, vendored source และผล tamper tests ผู้ตรวจอิสระต้องแยกจากผู้พัฒนา
2. **ทดสอบ PostgreSQL จริง** ขอขอบเขตฐานตรวจ บัญชี สิทธิ์และใบสั่งก่อนเริ่ม ยืนยัน host/port/database/user, major 16, UTF-8, pgcrypto, assertions และไม่มี application schemas หรือ writer อื่น ใช้ SQL จาก generator ที่ตรวจ hash แล้ว ทดสอบ migrate up, WHZ และ TEST seeds สองรอบในธุรกรรมเดียว ตรวจ ID, จำนวนและเนื้อหาแถว, mapping, constraints, ingest uniqueness, int64 และ savepoint จบด้วย ROLLBACK แล้วตรวจซ้ำจาก session ใหม่ เก็บผล `candidate_version` และ `seed_rerun_*` ตามจริง มีข้อสงสัยเรื่อง draft.1 ใน migration และการสร้าง producer registration ซ้ำ การตรวจ generator พิสูจน์เฉพาะการสร้างไฟล์ ขั้นตรวจ migration runner, bookkeeping, fresh-from-zero และ restore ต้องใช้ฐานใหม่และขอบเขตที่ได้รับอนุมัติแยกกัน
3. **G-A** ส่ง hash ผลทบทวนอิสระ ผล SQL จริง และรายการ FAIL/BLOCKED ให้ Architect ตรวจและเจ้าของตัดสิน ห้ามผู้พัฒนาอนุมัติผลงานตนเอง
4. **สร้าง TEST Backend หลังผ่านเงื่อนไข** จัดทะเบียน TEST และ profile ให้ครบ 5 ตัวก่อนทดสอบครบสาย ปัจจุบัน `database/seeds/test.sql` มีเพียง S-01 ถึง S-03 และอ้างอิง WHZ-PAX ห้ามคัดลอก ID ของลิฟต์จริง ขอบบน partition สุดท้ายของ `telemetry.events` ใน migration 0001 คือ `2026-12-01` แบบไม่รวมวันที่ดังกล่าว ต้องจัดการช่วงเวลาปัจจุบันและ backlog ในงานแก้ที่ผ่าน review ก่อน ingest
5. **ทดสอบข้อมูลจำลองตลอดเส้นทาง** Simulator → MQTT → worker ตรวจสิทธิ์, schema และ hash → PostgreSQL บันทึก receipt, event และสถานะตามลำดับใน transaction → ACK หลัง commit → REST snapshot และ WS delta → network PlatformAdapter ใน HUD ตรวจยอดจาก ID เดียวกันตลอดเส้นทาง ทดสอบ duplicate, gap, epoch ใหม่, reconnect/resnapshot, session หมดอายุและการปฏิเสธข้าม site ห้ามให้ DEMO เขียนข้อมูลออกหรือให้ TEST ปะปนกับ REAL
6. **ตรวจการแสดงผล** แยกอายุ source, transport, heartbeat และสถานะ WS ใช้ SIM FRESH เมื่ออายุน้อยกว่า 30 วินาที และ STALE ตั้งแต่ 30 วินาทีขึ้นไป heartbeat ตั้งแต่ 30 วินาทีให้ OFFLINE การตรวจซ้ำทุก 15 วินาทีหรือ snapshot เก่าต้องไม่ทำให้อายุเริ่มใหม่ ตัด WS แล้วให้ขึ้น SERVER_DISCONNECTED และหยุด motion ทันที ใช้เฉพาะ floor profile และ anchor ที่ยืนยันแล้ว คง W-05 raw 3–46 เป็น uncalibrated จนมีหลักฐาน ห้ามเดาชั้น ทดสอบ alarm จำลองที่ยืนยันแล้วให้ปรากฏทันที
7. **Client acceptance และ G-U** ตรวจจอจริง Full HD/4K ที่ scaling ใช้งานจริง, fullscreen, การล้น, keyboard, reduced motion, ขั้น sign-in ใหม่หลัง kiosk restart, การฟื้นตัวจากเครือข่ายขาด, latency และ soak เก็บหลักฐานพร้อมป้าย TEST/SIMULATED แยกผลจาก QA อัตโนมัติ เจ้าของตัดสิน G-U ต่างหาก
8. **ภาคสนามในอนาคต** ต้องมี P1 offline/shadow พร้อมหลักฐานหยุดและย้อนกลับรายลิฟต์โดยไม่กระทบตัวอื่น ระบุผู้รับผิดชอบ deployment SHA ที่อนุมัติและเงื่อนไข rollback จึงขอ G-C ก่อน LIVE canary หนึ่งตัว การขยายผล G-R และรับมอบ G-H เป็นการตัดสินแยกกัน

## 4. ข้อมูลที่ขอจากทีม Gateway ผ่านเจ้าของ

ขอเฉพาะรายงานที่มีอยู่และตัวอย่างสังเคราะห์ที่ลบข้อมูลระบุตัวเครื่องแล้ว ไม่ต้องเปลี่ยน Capture เปิด COM เปิด LIVE หรือทดสอบเชื่อมต่อในรอบนี้

- รุ่น agent/simulator, commit, Contract version/hash ที่ใช้จริงและข้อแตกต่าง รวมถึง schema version, วิธีคำนวณ payload hash และตัวอย่าง state, snapshot, heartbeat, presence/LWT, event, ACK และข้อความที่ควรถูกปฏิเสธ
- TEST organization/site/gateway IDs และ codes, client ID, producer ID, elevator IDs ทั้ง 5 ตำแหน่ง, gateway association, profile version, floorDisplay, floorKind, displayAnchor และสัญญาณที่ยืนยันได้ รวมทั้งรหัสที่ยังแปลความหมายไม่ได้
- วิธีเก็บและกู้ `producerEpoch`, `streamId`, `streamSeq`, `connectionSeq` และ outbox เมื่อ restart หรือสูญเสีย storage กติกา re-enrollment, retry, NACK, replay และการแยก backlog จากข้อมูลใหม่
- ขนาดเฉลี่ยและสูงสุดต่อข้อความ อัตราเฉลี่ยและ burst แยกตาม stream ช่วงขาดการเชื่อมต่อที่ต้องรองรับ หลักฐานคำนวณ outbox สำหรับ 72 ชั่วโมงที่ 2 เท่าของอัตราเฉลี่ย บวก burst และกันพื้นที่ว่างอย่างน้อย 20%
- ความสามารถ MQTT 5, TLS และการตรวจ TEST CA, นโยบายหมุนเวียน certificate, แหล่งเวลา UTC และค่าคลาดเคลื่อน ขอรายละเอียด DNS/route และต้นทาง TEST ผ่านช่องทางภายในเฉพาะผู้เกี่ยวข้อง ห้ามแนบ key, password หรือ token

## 5. ร่าง endpoint สำหรับหารือเท่านั้น

**ยังไม่พร้อมเชื่อมต่อ** เริ่มด้วย simulator ภายใน Server เท่านั้น การเชื่อมจากภายนอกต้องรอการแยก TEST จาก Capture ให้ชัดเจน การอนุมัติเครือข่ายและการทดสอบ ACL/TLS ก่อน

- เสนอ `mqtts://mqtt-test.example.invalid:8883` ตาม MQTT 5.0, client ID `gw-{gatewayCode}` เฉพาะตัวจำลองที่ลงทะเบียนแล้ว, keepalive 30 วินาที, session expiry 86,400 วินาที รอตกลง clean start, packet limit และอัตราการส่ง
- ใช้ root `lms-sim/v2/{organizationId}/{testSiteId}/{simGatewayId}` จำกัด ACL เฉพาะ ID ที่ขึ้นทะเบียน ปฏิเสธโดยปริยายและตัดสิทธิ์ `lms/v2` ทุกกรณี ตารางนี้อิง MQTT YAML ของ draft.2 ยังต้องตัดสินข้อขัดแย้งกับคำอธิบาย JSON Schema ที่เติม `/{gatewayId}` ซ้ำก่อนใช้จริง

| ส่วนท้าย topic | ทิศทาง | QoS และ retained |
|---|---|---|
| `status/presence` รวม LWT | Simulator → Server | 1, retained |
| `status/heartbeat` | Simulator → Server ทุก 10 วินาที | 0, ไม่ retained |
| `telemetry/elevators/{elevatorId}/state` | Simulator → Server | 1, ไม่ retained |
| `telemetry/elevators/{elevatorId}/snapshot` | Simulator → Server | 1, retained เพื่อช่วยอ่าน cache เท่านั้น |
| `events/elevators/{elevatorId}` และ `events/gateway` | Simulator → Server | 1, ไม่ retained |
| `diagnostics/network` | Simulator → Server ทุก 60 วินาที | 0, ไม่ retained |
| `delivery/acks` | Server → Simulator | 1, ไม่ retained |

เฉพาะ Server มีสิทธิ์ส่ง ACK อนุญาตให้ลบรายการใน outbox เมื่อได้รับ `DB_COMMITTED` หรือ `ALREADY_COMMITTED` และ identity กับ hash ตรงกับรายการเดิมเท่านั้น PUBACK ยืนยันเพียงการส่งระดับ MQTT กักรายการที่ขัดแย้งเพื่อตรวจสอบ เก็บเวลาเดิมระหว่าง replay และรอหลักฐานใหม่ก่อนถือว่า retained state สด ห้ามใช้ช่องทาง command/config

**สำหรับผู้ชม HUD ใน TEST เท่านั้น** เสนอ origin `https://hud-test.example.invalid:8443` ตรวจ `GET /api/v2/health` ครอบคลุม PostgreSQL, Redis และ broker ยืนยันตัวตนผ่าน `POST /api/v2/auth/login` และ `GET /api/v2/auth/me` อ่าน `GET /api/v2/elevators?siteId={testSiteId}&embed=status` และ `GET /api/v2/gateways` ขอ ticket อายุสั้นใช้ครั้งเดียวผ่าน `POST /api/v2/realtime/token` สำหรับ `wss://hud-test.example.invalid:8443/ws` เส้นทาง WS เป็นร่างจาก HUD spec ต้องตกลงวิธีส่ง ticket, TTL, สิทธิ์ site, atomic snapshot, watermark และ revision ต่อ asset ก่อนพัฒนา

อ้างอิง `docs/frontend/OPERATIONAL_READINESS_PLAN_2026-10-04.md`, `RUNTIME_READINESS_REVIEW_2026-10-04.md`, `DATABASE_PREPARATION_REVIEW_2026-10-04.md`, `WINDOWS_CLIENT_SETUP.md`, `docs/design/HUD_SPEC_V2.md`, `scripts/database/README.md`, `contracts/mqtt/LMS_NG_MQTT_Topic_Specification_v2.yaml` และ `contracts/openapi/LMS_NG_OpenAPI.yaml`

G-A, G-U, G-C และ deployment ยังไม่ได้รับอนุมัติ รอรวมรายงานจาก Gateway และให้ Architect กำหนดงานถัดไป

`nextAllowedAction: WAIT_FOR_ARCHITECT`
