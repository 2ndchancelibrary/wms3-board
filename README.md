# WMS 3.0 보드 (독주성 기록관 — 표시 전용)

운영 중인 기존 독주성 보드와 **완전히 분리된 새 앱**. WMS 3.0 새 프로젝트(`wms3-9d36e`)의
`board` 컬렉션을 실시간 구독해 표시한다. 기록 입력은 WMS 키오스크/편집자 화면에서만 하며,
이 보드는 **읽기 전용**(Firestore 규칙상 클라이언트 쓰기 차단).

- 데이터 소스: `board/{writerId}` (Cloud Function 이 records/items/works 에서 자동 집계)
- Firebase config: `src/App.jsx` 상단 `firebaseConfig` (이미 새 프로젝트 값으로 채워짐)
- 책/영화/음악 표지: Google Books · TMDB · Last.fm (코드 내 키, 추후 환경변수 분리 권장)

## 로컬 실행
```bash
npm install
npm run dev      # http://localhost:5173
```

## 배포 (Vercel — 새 프로젝트로)
1. 이 폴더를 새 GitHub 저장소(예: `wms3-board`)에 올림
2. [vercel.com](https://vercel.com) → Add New → Project → 그 저장소 선택
3. Framework: **Vite** 자동 감지 → Deploy
4. 생성된 새 URL(예: `wms3-board.vercel.app`)이 wms3 전용 보드

> 기존 독주성 보드(dogjuseong)는 건드리지 않으므로 운영에 영향 없음.
