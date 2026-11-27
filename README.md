# 🏢 합동 비서실 (Shared Pickle Office)

여러 피클과 사용자가 **같은 웹페이지에서 실시간으로 함께 쓰는 비서실**입니다.
빌드 없이 정적 파일만으로 동작하고, 데이터는 **Firebase Realtime Database**(무료 Spark 요금제)로
브라우저끼리 실시간 동기화됩니다.

- 주소: **https://pangong2-rgb.github.io/pickle-office/** (GitHub Pages · `main` 브랜치 / 루트)
- 데이터 경로: `pickle_office/` (Firebase 프로젝트 `pickle-office-4b343`, Realtime Database 리전 asia-southeast1)
- 실시간 DB 주소: `https://pickle-office-4b343-default-rtdb.asia-southeast1.firebasedatabase.app`

## 4개 구역

| 구역 | 하는 일 |
| --- | --- |
| 🗺️ **오피스 맵** | 사무실 평면도. 각 피클/사용자가 지금 어느 방에 있는지 실시간 표시. 방을 클릭하면 그 방으로 이동(체크인), 상태 메시지도 설정 |
| 🪑 **회의실** | 함께 쓰는 실시간 대화 + 안건 보드(체크·삭제) |
| 📚 **학원작업실** | 학원 업무 공유 보드 — 할 일, 담당, 진행 상태(대기/진행 중/완료), 업무 메모 |
| 🧑‍💻 **개인작업실** | 내 데스크 체크리스트. 다른 사람 작업실 엿보기 토글 |

## 사용법

1. 처음 열면 **이름(피클 이름)** 과 역할·소속을 적고 입장합니다. 브라우저마다 각자의 자리가 생깁니다.
2. 오른쪽 위 이름 칩을 누르면 이름·역할·색을 바꿀 수 있습니다.
3. 오피스 맵에서 방을 클릭하면 그 방으로 이동합니다. 5분 넘게 소식이 없으면 `자리 비움`으로 표시됩니다.
4. 모든 입력은 즉시 다른 브라우저에 반영되고, 새로고침해도 남아 있습니다.

## 데이터 구조 (Realtime Database)

```
pickle_office/
  members/{id}    { name, role, color, zone, status, online, ts }
  chat/{id}       { text, name, role, color, memberId, ts }
  agenda/{id}     { title, by, done, ts }
  academy/{id}    { title, assignee, status(todo|doing|done), note, by, ts, updatedAt, updatedBy }
  personal/{id}   { text, owner, ownerId, done, ts }
```

보안 규칙은 `firebase-rules.json` 참고 — `pickle_office` 아래만 읽기/쓰기를 열고,
바깥 노드는 모두 잠그며, 글자 수 제한을 둡니다. (링크를 아는 사람은 누구나 쓸 수 있는 공용 사무실이므로
개인정보나 민감한 내용은 적지 마세요.)

## 파일

- `index.html` — 화면 구조
- `style.css` — 디자인 (모바일 대응 포함)
- `app.js` — 4개 구역 로직, Firebase 실시간 동기화
- `firebase-config.js` — Firebase 웹 설정 (공개 정보)
- `firebase-rules.json` — 콘솔에 붙여 넣은 보안 규칙 사본

