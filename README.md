# 오더루프

미용병원에서 사용하는 의료기기와 소모품의 재고 확인부터 발주, 입고까지 돕는 서비스입니다.

## 서비스 목적

품목마다 최소한으로 유지할 재고량과 평소 주문할 수량을 등록해 두면, 재고를 실사할 때 부족한 품목을 거래처별 발주안으로 모아 줍니다. 담당자는 주문 내용을 확인하고 거래처에 전달한 뒤, 물품이 도착하면 입고 처리해 재고에 반영할 수 있습니다. 유효기간이 임박했거나 지난 재고와 진행 중인 발주도 확인할 수 있습니다.

현재는 핵심 흐름을 시험할 수 있는 MVP입니다. 실제 사용 전에는 운영 환경과 카카오 알림톡을 설정하고 업무 흐름을 검증해야 합니다.

## 사용 방법

1. **병원과 거래처 등록**: 가입 후 병원 정보를 입력하고, 물품을 주문하는 거래처와 담당자 연락처를 등록합니다.
2. **품목과 기준 수량 등록**: 품목의 이름과 규격, 거래처, 안전재고, 기본 발주수량을 입력합니다. 쓰던 엑셀이 있으면 열을 연결하고 미리보기로 확인한 뒤 현재 재고까지 한 번에 등록할 수 있습니다.
3. **재고 실사**: 실제 남은 수량을 유효기간과 로트별로 확인해 입력합니다. 저장하면 안전재고보다 부족한 품목을 거래처별 발주안으로 만듭니다. 안전재고나 거래처가 빈 품목은 [발주 기준 채우기]에서 한꺼번에 입력합니다.
4. **발주 확인 및 전달**: 발주안의 품목과 수량을 확인하고 승인합니다. 재고가 충분해도 [품목 골라 발주하기]로 필요한 품목을 발주안에 담을 수 있습니다. 거래처에는 주문 확인 링크를 전달할 수 있으며, 담당자는 로그인 없이 주문 내용을 확인할 수 있습니다. 알림톡, 이메일, 메시지 복사 중에서 고르며, 설정하지 않은 방식은 발송되지 않습니다.
5. **물품 입고**: [입고]에서 직접 입력하거나 바코드, 거래명세서 사진으로 품목을 채우고, 확인한 뒤 재고에 반영합니다. 일부만 도착하면 남은 수량은 입고 대기로 유지됩니다.
6. **대시보드 확인**: 재고가 부족한 품목, 유효기간이 임박하거나 지난 재고, 진행 중인 발주를 확인합니다.

## 기술 스택

- Next.js 16 (App Router, Server Actions) + Tailwind CSS
- Supabase (Postgres + 인증 + RLS로 병원별 데이터 격리)
- 카카오 알림톡: 솔라피 API (`src/lib/notify.ts`), 이메일: Resend API (`src/lib/delivery/email.ts`)
- 바코드: zxing-wasm (`public/vendor`에서 직접 제공), 사진 인식: Claude API (`src/lib/recognize`, 교체 가능)

## 로컬 실행

사전 준비: Node.js 20+, Docker Desktop 실행

```powershell
npm install
npx supabase start      # 로컬 DB 실행 (처음엔 이미지 다운로드로 수 분 소요)
npm run dev             # http://localhost:3000
```

- `.env.local`에는 로컬 DB 기본 키가 들어 있습니다. 운영 값은 `.env.example` 참고.
- 로컬 DB 관리 화면(Supabase Studio): http://127.0.0.1:54323
- 로컬에서는 가입 확인 메일 없이 바로 가입됩니다.
- 로컬 데모 계정 (데모피부과의원, 로컬 DB 전용): `demo@mediflow.test` / `mediflow-demo-d0df8b`
  - 이미 다른 계정으로 로그인된 브라우저에서는 http://127.0.0.1:3000 으로 열면 로그인이 섞이지 않습니다.
- DB 초기화: `npx supabase db reset`

## 검증

```powershell
npm run test:db         # 가입→실사→발주안→승인→거래처 확인→입고 전체 흐름 + 병원 간 데이터 격리 확인
npm run test:manual-order  # 품목 골라 발주, 발주 기준 한꺼번에 채우기
npm run test:import     # 엑셀 초기 재고 등록
npm run test:receipt    # 입고, 부분 입고, 바코드 연결
npm run test:delivery   # 채널별 발송과 재시도 (모의 발송)
npm run test:barcode
npm run test:recognize  # 모의 응답만 사용
```

## 폴더 구조

```
supabase/migrations/     DB 스키마, RLS, 핵심 로직(실사 저장·엑셀 등록·발주안 생성·발송 기록·입고) SQL 함수
src/proxy.ts             로그인 세션 갱신, 미로그인 시 /login 이동
src/lib/                 Supabase 클라이언트, 알림톡, 엑셀 양식/파싱, 공통 포맷
src/app/login, onboarding
src/app/(app)/           로그인 후 화면: 대시보드, count(실사), orders(발주), receive(입고), items, suppliers, settings
src/app/o/[token]/       거래처용 공개 주문 확인 페이지
```

## 카카오 알림톡 연동 (출시 전 준비)

알림톡 설정 전에는 발주 승인 시 메시지가 **기록만** 되고, 발주 화면의 [메시지 복사]로 직접 카톡에 붙여 보낼 수 있습니다.

1. 사업자등록
2. 카카오톡 채널 개설 → 비즈니스 인증
3. 솔라피 가입 → 발신번호 등록, 카카오 채널 연동(발신프로필 → `SOLAPI_PFID`)
4. '발주 요청' 알림톡 템플릿 등록·심사 → `SOLAPI_TEMPLATE_ORDER`
   - 템플릿 변수: `#{병원명}`, `#{병원연락처}`, `#{품목목록}`, `#{확인링크}`
   - [등록용 본문](./orderloop-alimtalk.txt)의 줄바꿈과 변수를 유지하세요. 승인 후 테스트 발주로 링크와 수신 내역을 확인하세요.
5. `.env`에 `SOLAPI_*`, `NEXT_PUBLIC_SITE_URL` 설정

## 이메일 발송 연동

1. Resend에서 발신 도메인을 인증하고 API 키를 발급합니다.
2. `RESEND_API_KEY`, `EMAIL_FROM`을 설정합니다. 설정 전에는 '미발송'으로 기록됩니다.

화면의 '발송사 접수'는 발송사가 요청을 받았다는 뜻이며 실제 도착을 뜻하지 않습니다.

## 거래명세서 사진 인식

- `ANTHROPIC_API_KEY`를 설정하면 켜집니다. 사용자가 전송 버튼을 누를 때마다 사진 한 장이 Anthropic Claude API로 전송되고 사용 요금이 발생합니다.
- 오더루프는 사진 원본을 저장하지 않습니다. Anthropic은 보통 30일 안에 삭제하며, 정책 위반 확인이나 법적 의무가 있으면 더 오래 보관할 수 있습니다 ([안내](https://privacy.claude.com/en/articles/7996866-how-long-do-you-store-my-organization-s-data)). 이미 전송한 사진은 앱에서 취소하거나 지울 수 없습니다.
- 인식 결과는 입력 초안일 뿐이며, 담당자가 확정해야 재고에 반영됩니다.
- `zxing-wasm`을 올릴 때는 패키지의 `zxing_reader.wasm`을 `public/vendor`에 새 버전 이름으로 복사하고 `src/lib/barcode-reader.ts`의 경로를 바꿉니다.

## 운영 배포

- 기존 운영 DB에는 `supabase db push`를 쓰지 않습니다. 초기 마이그레이션 번호가 로컬과 달라 초기 SQL이 다시 실행됩니다. 백업 후 누락된 파일만 번호 순서대로 적용하고 `supabase_migrations.schema_migrations`에 기록합니다.
- 새 SQL을 먼저 적용하고 앱을 배포합니다.
- Vercel에 배포, 환경변수 설정
- 가입 직후 바로 쓰게 하려면 Supabase Authentication > Sign In / Providers의 **Confirm email**을 끕니다. 켜져 있으면 가입 후 세션이 없어 진행되지 않습니다. 끄면 이메일 소유 여부는 확인되지 않습니다.
- Authentication > URL Configuration의 Site URL과 Redirect URLs를 운영 주소로 맞춥니다.
