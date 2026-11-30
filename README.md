# 메디플로우

미용병원용 의료기기 재고 관리 + 자동 발주 서비스 (MVP)

## 흐름

1. 병원 계정 가입 → 병원 정보 등록
2. 거래처(영업사원) 등록 → 품목 등록 (엑셀 일괄 등록 가능)
   - 품목마다 **안전재고**, **기본 발주수량**, **담당 거래처**를 정함
3. **재고 실사**: 유효기간(로트)별 실제 수량 입력 → 저장
4. 안전재고 미만 품목은 **거래처별 발주안(승인 대기)** 으로 자동으로 묶임
5. 원장/실장이 수량 확인 후 **승인** → 거래처 영업사원에게 카카오 알림톡 발송
6. 영업사원은 카톡 링크(로그인 불필요)에서 주문 내용 확인 → **[주문 확인했습니다]**
7. 물건 도착 → **입고 처리**(받은 수량·유효기간 입력) → 재고에 반영
8. 대시보드: 재고 부족, 유효기간 임박/경과, 진행 중 발주

## 기술 스택

- Next.js 16 (App Router, Server Actions) + Tailwind CSS
- Supabase (Postgres + 인증 + RLS로 병원별 데이터 격리)
- 카카오 알림톡: 솔라피 API (`src/lib/notify.ts`)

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
npm run test:db   # 가입→실사→발주안→승인→거래처 확인→입고 전체 흐름 + 병원 간 데이터 격리 확인
```

## 폴더 구조

```
supabase/migrations/     DB 스키마, RLS, 핵심 로직(실사 저장·발주안 생성·입고) SQL 함수
src/proxy.ts             로그인 세션 갱신, 미로그인 시 /login 이동
src/lib/                 Supabase 클라이언트, 알림톡, 엑셀 양식/파싱, 공통 포맷
src/app/login, onboarding
src/app/(app)/           로그인 후 화면: 대시보드, count(실사), orders(발주), items, suppliers, settings
src/app/o/[token]/       거래처용 공개 주문 확인 페이지
```

## 카카오 알림톡 연동 (출시 전 준비)

알림톡 설정 전에는 발주 승인 시 메시지가 **기록만** 되고, 발주 화면의 [메시지 복사]로 직접 카톡에 붙여 보낼 수 있습니다.

1. 사업자등록
2. 카카오톡 채널 개설 → 비즈니스 인증
3. 솔라피 가입 → 발신번호 등록, 카카오 채널 연동(발신프로필 → `SOLAPI_PFID`)
4. '주문 요청' 알림톡 템플릿 등록·심사 → `SOLAPI_TEMPLATE_ORDER`
   - 템플릿 변수: `#{병원명}`, `#{병원연락처}`, `#{품목목록}`, `#{확인링크}`
   - 본문 예시는 `src/lib/notify.ts`의 `orderRequestMessage` 참고 (템플릿 문구와 맞출 것)
5. `.env`에 `SOLAPI_*`, `NEXT_PUBLIC_SITE_URL` 설정

## 운영 배포 (예정)

- Supabase 클라우드 프로젝트 생성 → `npx supabase link` → `npx supabase db push`
- Vercel에 배포, 환경변수 설정
- 운영에서는 Supabase 인증의 이메일 확인을 켜는 것을 권장
