# 수도권 한의원 개원 현황 — 웹 관리판

김영환(에듀텍비전)의 한의원 영업 대상 관리 화면. PC와 폰에서 같은 자료를 함께 고칩니다.

- 주소: https://pangong2-rgb.github.io/kmed-tracker/
- 한 파일짜리 정적 페이지(`index.html`). 서버 코드 없음.
- 저장: Firebase Realtime Database(`pickle-office-4b343`)의 `pickle_office/kmed_sec/v1/rec/<id>`.
  영업상태·메모·담당자·이메일·연락기록은 브라우저에서 AES-GCM으로 암호화한 뒤 저장하므로 DB에는 암호문만 남습니다.
  열쇠는 화면 비밀번호에서 PBKDF2(SHA-256, 15만 회)로 만듭니다.
- 매일 아침 자동 수집이 더하는 새 한의원은 `pickle_office/kmed_pub/items/<id>`에 공개 정보로 쌓이고, 화면이 이를 합쳐 보여 줍니다.
- 실시간 반영: Firebase REST 스트리밍(EventSource).
- 페이지 자체의 기준 목록은 `index.html` 안의 `BASE_DATA`(2026-12-04 수집 39곳).
