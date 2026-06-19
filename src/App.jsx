import { useState, useEffect, useRef, useCallback } from "react";
import { initializeApp } from "firebase/app";
import { getFirestore, collection, onSnapshot } from "firebase/firestore";

// ─── Firebase 연동 (WMS 3.0 — 작업 7: 데이터 소스 전환) ──────────────────────
// board/{writerId} 는 Cloud Function 이 records/items/works 에서 자동 집계 (§5).
// 보드는 표시 전용: 클라이언트 쓰기는 보안 규칙으로 차단되어 있고,
// 기록 입력은 WMS 키오스크/편집자 화면으로 일원화됨. 엑셀 일괄등록 폐기.
// board 읽기는 공개(allow read)라 익명 인증도 불필요.
const firebaseConfig = {
  apiKey: "AIzaSyDo2OCN8qosrJWjtaoLzCKGn1oJLmCICzc",
  authDomain: "wms3-9d36e.firebaseapp.com",
  projectId: "wms3-9d36e",
  storageBucket: "wms3-9d36e.firebasestorage.app",
  messagingSenderId: "548714763194",
  appId: "1:548714763194:web:9784980ca27c21c5b60383"
};
const firebaseApp = initializeApp(firebaseConfig);
const fsdb = getFirestore(firebaseApp);

// 작품은 board 문서에 포함되어 옴 (Cloud Function 이 works 컬렉션에서 집계) — 별도 조회 불필요
function useFirebaseWorks() {
  return { worksMap: {}, fbLoading: false };
}



// ─── board 컬렉션 실시간 구독 (읽기 전용 — Cloud Function 이 생성) ───────────
function useFirebaseAuthors() {
  const [authors, setAuthors] = useState(null); // null = 로딩중
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const unsub = onSnapshot(collection(fsdb, "board"), (snapshot) => {
      const data = [];
      snapshot.forEach(d => {
        const au = d.data();
        if (!au.libraryVisits) au.libraryVisits = [];
        if (!au.works) au.works = [];
        data.push(au);
      });
      data.sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
      setAuthors(data);
      setLoaded(true);
    }, (err) => {
      console.error("board 구독 오류:", err);
      setAuthors([]);
      setLoaded(true);
    });
    return unsub;
  }, []);

  // 보드는 표시 전용 — 쓰기는 로컬 상태에만 반영 (Firestore 쓰기는 규칙상 차단됨)
  function saveAuthors(updaterOrValue) {
    setAuthors(prev => {
      const next = typeof updaterOrValue === "function" ? updaterOrValue(prev) : updaterOrValue;
      console.warn("보드는 표시 전용입니다 — 기록은 WMS 키오스크/편집자 화면에서 입력하세요.");
      return next;
    });
  }

  return { authors, setAuthors: saveAuthors, loaded };
}

// ─── 기기 감지 훅 ─────────────────────────────────────────────────────────────
function useDevice() {
  const [device, setDevice] = useState("pc");
  useEffect(() => {
    function detect() {
      const w = window.innerWidth, h = window.innerHeight;
      const ua = navigator.userAgent.toLowerCase();
      const isAndroidTV = ua.includes("tv") || ua.includes("smarttv") || ua.includes("webkit/537") && w >= 1200 && h <= 800;
      const isTVRatio = w === 1280 && h <= 800;
      if (isAndroidTV || isTVRatio) return setDevice("tv");
      if (w < 768) return setDevice("mobile");
      if (w < 1100) return setDevice("tablet");
      setDevice("pc");
    }
    detect();
    window.addEventListener("resize", detect);
    return () => window.removeEventListener("resize", detect);
  }, []);
  return device;
}

// ─── Google Books API ─────────────────────────────────────────────────────────
// 책 제목+저자로 표지URL + 페이지수 한번에 반환
async function fetchBookInfo(title, author = "") {
  try {
    const titleQ = `intitle:${title}`;
    const authorQ = author ? `+inauthor:${author}` : "";
    const queries = author
      ? [`${titleQ}${authorQ}`, titleQ]
      : [titleQ, title];

    for (const q of queries) {
      for (const lang of ["ko", ""]) {
        const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=5${lang ? `&langRestrict=${lang}` : ""}`;
        const r = await fetch(url);
        const d = await r.json();
        const match = d.items?.find(item => {
          const t = item.volumeInfo?.title || "";
          return t.includes(title) || title.includes(t.slice(0,6));
        });
        if (match) {
          const info = match.volumeInfo;
          return {
            coverUrl: info.imageLinks?.thumbnail?.replace("http://","https://") || null,
            pages: info.pageCount || null,
            author: info.authors?.[0] || null,
          };
        }
      }
    }
    return { coverUrl: null, pages: null, author: null };
  } catch { return { coverUrl: null, pages: null, author: null }; }
}

async function fetchBookCover(title, author = "") {
  try {
    const titleQ = `intitle:${title}`;
    const authorQ = author ? `+inauthor:${author}` : "";

    // 1순위: 제목+저자 한국어 검색
    if (author) {
      const q1 = encodeURIComponent(titleQ + authorQ);
      const r1 = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${q1}&maxResults=3&langRestrict=ko`);
      const d1 = await r1.json();
      const m1 = d1.items?.find(item => {
        const t = item.volumeInfo?.title || "";
        return t.includes(title) || title.includes(t.slice(0,6));
      });
      if (m1?.volumeInfo?.imageLinks?.thumbnail)
        return m1.volumeInfo.imageLinks.thumbnail.replace("http://","https://");

      // 2순위: 제목+저자 전체 언어
      const r2 = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${q1}&maxResults=3`);
      const d2 = await r2.json();
      const m2 = d2.items?.find(item => {
        const t = item.volumeInfo?.title || "";
        return t.includes(title) || title.includes(t.slice(0,6));
      });
      if (m2?.volumeInfo?.imageLinks?.thumbnail)
        return m2.volumeInfo.imageLinks.thumbnail.replace("http://","https://");
    }

    // 3순위: 제목만 한국어 검색
    const q3 = encodeURIComponent(titleQ);
    const r3 = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${q3}&maxResults=3&langRestrict=ko`);
    const d3 = await r3.json();
    const m3 = d3.items?.find(item => {
      const t = item.volumeInfo?.title || "";
      return t.includes(title) || title.includes(t.slice(0,6));
    });
    if (m3?.volumeInfo?.imageLinks?.thumbnail)
      return m3.volumeInfo.imageLinks.thumbnail.replace("http://","https://");

    // 4순위: 제목만 전체 언어
    const r4 = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${q3}&maxResults=3`);
    const d4 = await r4.json();
    const m4 = d4.items?.find(item => {
      const t = item.volumeInfo?.title || "";
      return t.includes(title) || title.includes(t.slice(0,6));
    });
    if (m4?.volumeInfo?.imageLinks?.thumbnail)
      return m4.volumeInfo.imageLinks.thumbnail.replace("http://","https://");

    // 5순위: 폴백 (제목만 단순 검색)
    const r5 = await fetch(`https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(title)}&maxResults=1`);
    const d5 = await r5.json();
    return d5.items?.[0]?.volumeInfo?.imageLinks?.thumbnail?.replace("http://","https://") ?? null;
  } catch { return null; }
}
function useBookCovers(books) {
  const [covers, setCovers] = useState({});
  const fetched = useRef(new Set());
  useEffect(() => {
    books.forEach(b => {
      if (!fetched.current.has(b.title)) {
        fetched.current.add(b.title);
        fetchBookCover(b.title, b.author || "").then(url => { if (url) setCovers(p => ({ ...p, [b.title]: url })); });
      }
    });
  }, [books]);
  return covers;
}

// ─── 데이터 ──────────────────────────────────────────────────────────────────
const RANKS = [
  { min:0,  max:4,  title:"수련생",       icon:"📖", color:"#a89878", desc:"독서의 길에 오른 자" },
  { min:5,  max:9,  title:"견습기사",     icon:"⚔️", color:"#4fc3b0", desc:"책을 무기삼아 앞으로 나아가는 자" },
  { min:10, max:19, title:"오러 유저",    icon:"✨", color:"#8b5cf6", desc:"책을 통해 생각을 날카롭게 하는 자" },
  { min:20, max:29, title:"소드 마스터",  icon:"🗡️", color:"#c9a84c", desc:"책으로 세상을 이해하는 자" },
  { min:30, max:999, title:"그랜드 마스터",icon:"👑", color:"#f0d080", desc:"생각으로 세상을 움직이는 자" },
];
const SERIES_INFO = [
  { name:"해리포터", total:7 }, { name:"나니아 연대기", total:7 },
  { name:"삼체", total:3 },     { name:"달러구트", total:2 },
];
const INIT_AUTHORS = [
  { id:1, name:"홍길동", avatar:"🧙‍♂️", emblems:["📚 5권 완독","🌟 시리즈 입문자"], movies:[], songs:[], libraryVisits:[
    {id:1,date:"2024-03-10",totalMinutes:90, zones:[{zone:"3",minutes:45},{zone:"5",minutes:30},{zone:"7",minutes:15}]},
    {id:2,date:"2024-03-17",totalMinutes:60, zones:[{zone:"3",minutes:40},{zone:"6",minutes:20}]},
    {id:3,date:"2024-04-01",totalMinutes:120,zones:[{zone:"2",minutes:60},{zone:"5",minutes:35},{zone:"7",minutes:25}]},
  ],
    books:[
      {id:1,title:"해리포터와 마법사의 돌",author:"J.K. 롤링",pages:400,readPages:400,completed:true,series:"해리포터",seriesOrder:1,date:"2024-01-10",note:"정말 흥미로운 마법세계!"},
      {id:2,title:"해리포터와 비밀의 방",author:"J.K. 롤링",pages:380,readPages:380,completed:true,series:"해리포터",seriesOrder:2,date:"2024-02-05",note:""},
      {id:3,title:"해리포터와 아즈카반의 죄수",author:"J.K. 롤링",pages:420,readPages:420,completed:true,series:"해리포터",seriesOrder:3,date:"2024-03-01",note:""},
      {id:4,title:"코스모스",author:"칼 세이건",pages:500,readPages:500,completed:true,series:null,seriesOrder:null,date:"2024-03-20",note:"우주를 사랑하게 되었다"},
      {id:5,title:"어린왕자",author:"생텍쥐페리",pages:96,readPages:96,completed:true,series:null,seriesOrder:null,date:"2024-04-01",note:""},
      {id:6,title:"데미안",author:"헤르만 헤세",pages:240,readPages:60,completed:false,series:null,seriesOrder:null,date:"2024-04-15",note:""},
    ],
    works:[
      {id:1,type:"그리기",title:"숲속 풍경",date:"2024-03-15 14:30",note:"수채화로 그린 첫 작품"},
      {id:2,type:"글쓰기",title:"봄날의 단상",date:"2024-04-01 10:00",note:""},
      {id:3,type:"만들기",title:"종이접기 용",date:"2024-04-10 15:20",note:""},
    ]},
  { id:2, name:"김영희", avatar:"🧝‍♀️", emblems:["📚 5권 완독","👑 그랜드 마스터","🌟 시리즈 완주(삼체)"], movies:[], songs:[], libraryVisits:[
    {id:1,date:"2024-04-05",totalMinutes:150,zones:[{zone:"3",minutes:90},{zone:"8",minutes:40},{zone:"7",minutes:20}]},
    {id:2,date:"2024-04-20",totalMinutes:80, zones:[{zone:"4",minutes:50},{zone:"8",minutes:30}]},
    {id:3,date:"2024-05-10",totalMinutes:200,zones:[{zone:"3",minutes:100},{zone:"6",minutes:60},{zone:"5",minutes:40}]},
  ],
    books:[
      {id:1,title:"나니아 연대기 1",author:"C.S. 루이스",pages:320,readPages:320,completed:true,series:"나니아 연대기",seriesOrder:1,date:"2024-01-15",note:""},
      {id:2,title:"나니아 연대기 2",author:"C.S. 루이스",pages:310,readPages:310,completed:true,series:"나니아 연대기",seriesOrder:2,date:"2024-02-10",note:""},
      {id:3,title:"사피엔스",author:"유발 하라리",pages:600,readPages:600,completed:true,series:null,seriesOrder:null,date:"2024-02-28",note:"인류사를 보는 눈이 바뀌었다"},
      {id:4,title:"채식주의자",author:"한강",pages:260,readPages:260,completed:true,series:null,seriesOrder:null,date:"2024-03-15",note:""},
      {id:5,title:"82년생 김지영",author:"조남주",pages:190,readPages:190,completed:true,series:null,seriesOrder:null,date:"2024-04-02",note:""},
      {id:6,title:"지구 끝의 온실",author:"김초엽",pages:380,readPages:180,completed:false,series:null,seriesOrder:null,date:"2024-04-20",note:""},
      {id:7,title:"삼체",author:"류츠신",pages:480,readPages:480,completed:true,series:"삼체",seriesOrder:1,date:"2024-04-25",note:"SF의 새 지평"},
      {id:8,title:"삼체2: 어둠의 숲",author:"류츠신",pages:500,readPages:500,completed:true,series:"삼체",seriesOrder:2,date:"2024-05-10",note:""},
      {id:9,title:"삼체3: 사신의 영생",author:"류츠신",pages:540,readPages:540,completed:true,series:"삼체",seriesOrder:3,date:"2024-06-01",note:"시리즈 완주!"},
    ],
    works:[
      {id:1,type:"그리기",title:"야경 드로잉",date:"2024-04-05 11:00",note:""},
      {id:2,type:"그리기",title:"인물 스케치",date:"2024-05-10 13:30",note:"처음으로 사람을 그려봤다"},
      {id:3,type:"만들기",title:"레진 공예",date:"2024-06-01 16:00",note:""},
      {id:4,type:"글쓰기",title:"독서 에세이",date:"2024-06-15 09:00",note:""},
    ]},
  { id:3, name:"이민준", avatar:"🧑‍🎨", emblems:[], movies:[], songs:[], libraryVisits:[
    {id:1,date:"2024-03-20",totalMinutes:45, zones:[{zone:"2",minutes:30},{zone:"7",minutes:15}]},
  ],
    books:[
      {id:1,title:"달러구트 꿈 백화점",author:"이미예",pages:300,readPages:300,completed:true,series:null,seriesOrder:null,date:"2024-02-01",note:""},
      {id:2,title:"달러구트 꿈 백화점 2",author:"이미예",pages:300,readPages:300,completed:true,series:"달러구트",seriesOrder:2,date:"2024-02-20",note:""},
      {id:3,title:"불편한 편의점",author:"김호연",pages:280,readPages:280,completed:true,series:null,seriesOrder:null,date:"2024-03-10",note:""},
    ],
    works:[
      {id:1,type:"만들기",title:"점토 피규어",date:"2024-03-20 14:00",note:""},
      {id:2,type:"그리기",title:"캐릭터 일러스트",date:"2024-04-01 15:30",note:""},
    ]},
];


// ─── 도서관 존 목록 ──────────────────────────────────────────────────────────
const LIBRARY_ZONES = [
  { id:"1",  name:"동사서가A/B", icon:"📚" },
  { id:"2",  name:"이벤트서가",  icon:"🎪" },
  { id:"3",  name:"통창존",      icon:"🪟" },
  { id:"4",  name:"중앙존",      icon:"🏛️" },
  { id:"5",  name:"동사서가1-4", icon:"📖" },
  { id:"6",  name:"다목적존",    icon:"🎯" },
  { id:"7",  name:"다락",        icon:"🪜" },
  { id:"8",  name:"영화존",      icon:"🎬" },
  { id:"9",  name:"제작존",      icon:"🛠️" },
  { id:"10", name:"책력/책톡",   icon:"📅" },
  { id:"11", name:"제3의어른",   icon:"🧑‍🤝‍🧑" },
];

// ─── 음악 장르 ────────────────────────────────────────────────────────────────
const MUSIC_GENRES = ["팝","클래식","재즈","록/메탈","힙합/R&B","인디/포크","발라드","아이돌","OST"];
const GENRE_COLORS = {
  "팝":"#ec4899","클래식":"#8b5cf6","재즈":"#f59e0b","록/메탈":"#ef4444",
  "힙합/R&B":"#10b981","인디/포크":"#84cc16","발라드":"#6366f1","아이돌":"#f472b6","OST":"#14b8a6"
};
const GENRE_ICONS = {
  "팝":"🎵","클래식":"🎻","재즈":"🎷","록/메탈":"🎸","힙합/R&B":"🎤",
  "인디/포크":"🪕","발라드":"🎙️","아이돌":"⭐","OST":"🎬"
};

// ─── Last.fm 앨범 커버 API ────────────────────────────────────────────────────
async function fetchAlbumCover(artist, track) {
  try {
    const API_KEY = "b25b959554ed76058ac220b7b2e0a026";
    const q = `artist=${encodeURIComponent(artist)}&track=${encodeURIComponent(track)}`;
    const r = await fetch(`https://ws.audioscrobbler.com/2.0/?method=track.getInfo&api_key=${API_KEY}&${q}&format=json`);
    const d = await r.json();
    const imgs = d.track?.album?.image;
    if (imgs) {
      const large = imgs.find(i => i.size === "extralarge") || imgs.find(i => i.size === "large");
      if (large?.["#text"]) return large["#text"];
    }
    // 아티스트 이미지 폴백
    const r2 = await fetch(`https://ws.audioscrobbler.com/2.0/?method=artist.getInfo&api_key=${API_KEY}&artist=${encodeURIComponent(artist)}&format=json`);
    const d2 = await r2.json();
    const imgs2 = d2.artist?.image;
    if (imgs2) {
      const large2 = imgs2.find(i => i.size === "extralarge") || imgs2.find(i => i.size === "large");
      if (large2?.["#text"]) return large2["#text"];
    }
    return null;
  } catch { return null; }
}
function useAlbumCovers(songs) {
  const [covers, setCovers] = useState({});
  const fetched = useRef(new Set());
  useEffect(() => {
    songs.forEach(s => {
      const key = `${s.artist}|${s.title}`;
      if (!fetched.current.has(key)) {
        fetched.current.add(key);
        fetchAlbumCover(s.artist, s.title).then(url => {
          if (url) setCovers(p => ({ ...p, [key]: url }));
        });
      }
    });
  }, [songs]);
  return covers;
}

// ─── 뱃지 정의 ────────────────────────────────────────────────────────────────
const BADGE_DEFS = {
  reading: [
    { id:"r1", icon:"📖", name:"첫 독서", desc:"처음으로 책을 읽다", cond: a => cntDone(a.books) >= 1 },
    { id:"r2", icon:"📚", name:"5권 완독", desc:"5권 완독 달성", cond: a => cntDone(a.books) >= 5 },
    { id:"r3", icon:"🏅", name:"10권 완독", desc:"10권 완독 달성", cond: a => cntDone(a.books) >= 10 },
    { id:"r4", icon:"👑", name:"20권 완독", desc:"20권 완독 달성", cond: a => cntDone(a.books) >= 20 },
    { id:"r5", icon:"🌟", name:"시리즈 완주", desc:"한 시리즈를 완주하다", cond: a => {
      const sNames = [...new Set(a.books.filter(b=>b.series).map(b=>b.series))];
      return sNames.some(s => {
        const sb = a.books.filter(b => b.series === s);
        const maxOrd = Math.max(...sb.map(b => b.seriesOrder||0), 0);
        const total = sb.slice().reverse().find(b=>b.seriesTotal)?.seriesTotal
          || SERIES_INFO.find(d=>d.name===s)?.total;
        return total && maxOrd >= total;
      });
    }},
    { id:"r6", icon:"🗡️", name:"소드 마스터", desc:"15권 완독 달성", cond: a => cntDone(a.books) >= 15 },
  ],
  movie: [
    { id:"m1", icon:"🎬", name:"첫 영화", desc:"처음으로 영화를 기록하다", cond: a => (a.movies||[]).filter(m=>m.watched).length >= 1 },
    { id:"m2", icon:"🍿", name:"5편 시청", desc:"영화 5편 감상 완료", cond: a => (a.movies||[]).filter(m=>m.watched).length >= 5 },
    { id:"m3", icon:"🎭", name:"10편 시청", desc:"영화 10편 감상 완료", cond: a => (a.movies||[]).filter(m=>m.watched).length >= 10 },
    { id:"m4", icon:"🏆", name:"영화 마스터", desc:"20편 이상 감상", cond: a => (a.movies||[]).filter(m=>m.watched).length >= 20 },
    { id:"m5", icon:"📽️", name:"시리즈 완주", desc:"영화 시리즈를 완주하다", cond: a => {
      const movies = a.movies || [];
      const sl = [...new Set(movies.filter(m=>m.series).map(m=>m.series))];
      return sl.some(s => {
        const sm = movies.filter(m=>m.series===s);
        return sm.length > 1 && sm.every(m=>m.watched);
      });
    }},
  ],
  music: [
    { id:"mu1", icon:"🎵", name:"첫 음악", desc:"처음으로 음악을 기록하다", cond: a => (a.songs||[]).length >= 1 },
    { id:"mu2", icon:"🎶", name:"10곡 감상", desc:"10곡 이상 기록", cond: a => (a.songs||[]).length >= 10 },
    { id:"mu3", icon:"🎼", name:"30곡 감상", desc:"30곡 이상 기록", cond: a => (a.songs||[]).length >= 30 },
    { id:"mu4", icon:"🎸", name:"장르 탐험가", desc:"5가지 이상 장르 감상", cond: a => new Set((a.songs||[]).map(s=>s.genre)).size >= 5 },
    { id:"mu5", icon:"🌈", name:"장르 마스터", desc:"모든 장르 감상", cond: a => new Set((a.songs||[]).map(s=>s.genre)).size >= MUSIC_GENRES.length },
  ],
  works: [
    { id:"w1", icon:"🖌️", name:"첫 작품", desc:"처음으로 작품을 완성하다", cond: a => a.works.length >= 1 },
    { id:"w2", icon:"🎨", name:"5작품", desc:"5개 작품 완성", cond: a => a.works.length >= 5 },
    { id:"w3", icon:"✨", name:"10작품", desc:"10개 작품 완성", cond: a => a.works.length >= 10 },
    { id:"w4", icon:"🏅", name:"올라운더", desc:"그리기/만들기/글쓰기 모두 경험", cond: a => {
      const types = new Set(a.works.map(w=>w.type));
      return types.has("그리기") && types.has("만들기") && types.has("글쓰기");
    }},
  ],
};

function getEarnedBadges(author) {
  const all = [];
  Object.entries(BADGE_DEFS).forEach(([cat, badges]) => {
    badges.forEach(b => { if (b.cond(author)) all.push({ ...b, cat }); });
  });
  return all;
}

// ─── 중앙 앰블럼 SVG (뱃지 수에 따라 진화) ──────────────────────────────────
function CenterEmblem({ count, size = 160 }) {
  const tier = count === 0 ? 0 : count < 3 ? 1 : count < 6 ? 2 : count < 10 ? 3 : count < 15 ? 4 : 5;
  const colors = [
    ["#d1c4e9","#b39ddb"],
    ["#ce93d8","#ab47bc"],
    ["#9575cd","#7e57c2"],
    ["#7c3aed","#6d28d9"],
    ["#f59e0b","#d97706"],
    ["#ec4899","#a855f7","#6366f1"],
  ];
  const col = colors[tier];
  const c1 = col[0], c2 = col[1] || col[0], c3 = col[2] || col[1] || col[0];
  const cx = size/2, cy = size/2, r = size*0.38;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ filter: tier >= 3 ? `drop-shadow(0 0 ${8+tier*3}px ${c1}88)` : "none" }}>
      <defs>
        <radialGradient id={`eg${tier}`} cx="50%" cy="40%" r="60%">
          <stop offset="0%" stopColor={c1} stopOpacity="0.3"/>
          <stop offset="100%" stopColor={c2} stopOpacity="0.05"/>
        </radialGradient>
        <linearGradient id={`lg${tier}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={c1}/>
          <stop offset="50%" stopColor={c2}/>
          {tier >= 5 && <stop offset="100%" stopColor={c3}/>}
        </linearGradient>
      </defs>

      {/* 배경 원 */}
      <circle cx={cx} cy={cy} r={r+12} fill={`url(#eg${tier})`} stroke={c1} strokeWidth="1" strokeOpacity="0.3"/>

      {/* 바깥 장식 링 */}
      {tier >= 1 && <circle cx={cx} cy={cy} r={r+8} fill="none" stroke={c1} strokeWidth="1.5" strokeOpacity="0.5" strokeDasharray={tier>=3?"4 3":"6 4"}/>}

      {/* 코너 장식 (tier에 따라 증가) */}
      {tier >= 1 && [0,90,180,270].map(deg => {
        const rad = deg * Math.PI/180;
        const x = cx + (r+8) * Math.cos(rad);
        const y = cy + (r+8) * Math.sin(rad);
        return <circle key={deg} cx={x} cy={y} r={3} fill={c1} opacity="0.8"/>;
      })}
      {tier >= 2 && [45,135,225,315].map(deg => {
        const rad = deg * Math.PI/180;
        const x = cx + (r+8) * Math.cos(rad);
        const y = cy + (r+8) * Math.sin(rad);
        return <polygon key={deg} points={`${x},${y-4} ${x+3.5},${y+2} ${x-3.5},${y+2}`} fill={c2} opacity="0.8"/>;
      })}

      {/* 메인 방패/앰블럼 */}
      {tier === 0 && (
        <circle cx={cx} cy={cy} r={r*0.7} fill="none" stroke={c1} strokeWidth="2" strokeOpacity="0.5"/>
      )}
      {tier >= 1 && tier < 3 && (
        <>
          <path d={`M${cx},${cy-r*0.72} L${cx+r*0.55},${cy-r*0.3} L${cx+r*0.45},${cy+r*0.5} L${cx},${cy+r*0.72} L${cx-r*0.45},${cy+r*0.5} L${cx-r*0.55},${cy-r*0.3} Z`}
            fill={`url(#eg${tier})`} stroke={`url(#lg${tier})`} strokeWidth="2"/>
        </>
      )}
      {tier >= 3 && (
        <>
          <path d={`M${cx},${cy-r*0.75} L${cx+r*0.6},${cy-r*0.35} L${cx+r*0.5},${cy+r*0.52} L${cx},${cy+r*0.75} L${cx-r*0.5},${cy+r*0.52} L${cx-r*0.6},${cy-r*0.35} Z`}
            fill={`url(#eg${tier})`} stroke={`url(#lg${tier})`} strokeWidth="2.5"/>
          {/* 내부 장식선 */}
          <path d={`M${cx},${cy-r*0.6} L${cx+r*0.45},${cy-r*0.25} L${cx+r*0.38},${cy+r*0.4} L${cx},${cy+r*0.6} L${cx-r*0.38},${cy+r*0.4} L${cx-r*0.45},${cy-r*0.25} Z`}
            fill="none" stroke={c1} strokeWidth="1" strokeOpacity="0.4"/>
        </>
      )}

      {/* 중앙 별/크라운 아이콘 */}
      {tier === 0 && <text x={cx} y={cy+6} textAnchor="middle" fontSize={r*0.55} fill={c1} opacity="0.6">✦</text>}
      {tier === 1 && <text x={cx} y={cy+7} textAnchor="middle" fontSize={r*0.6} fill={c1}>⚔️</text>}
      {tier === 2 && <text x={cx} y={cy+7} textAnchor="middle" fontSize={r*0.65} fill={c2}>🗡️</text>}
      {tier === 3 && <text x={cx} y={cy+7} textAnchor="middle" fontSize={r*0.65} fill={c1}>✨</text>}
      {tier === 4 && <text x={cx} y={cy+7} textAnchor="middle" fontSize={r*0.65}>👑</text>}
      {tier === 5 && <text x={cx} y={cy+7} textAnchor="middle" fontSize={r*0.65}>🌌</text>}

      {/* 별빛 파티클 (고티어) */}
      {tier >= 4 && [30,70,110,150,200,250,300,340].map((deg,i) => {
        const rad = deg * Math.PI/180;
        const rr = r * (0.55 + (i%3)*0.15);
        const x = cx + rr * Math.cos(rad);
        const y = cy + rr * Math.sin(rad);
        return <circle key={deg} cx={x} cy={y} r={i%2===0?1.5:1} fill={i%3===0?c3:i%3===1?c1:c2} opacity="0.7"/>;
      })}

      {/* 뱃지 수 텍스트 */}
      {count > 0 && (
        <text x={cx} y={size-8} textAnchor="middle" fontSize={9} fill={c1} fontFamily="'Cinzel',serif" opacity="0.8">
          {count} BADGES
        </text>
      )}
    </svg>
  );
}

// ─── 판타지 앰블럼 아바타 ─────────────────────────────────────────────────────
function AvatarEmblem({ avatar, rank, size = 56 }) {
  const col = rank.color;
  const tier = RANKS.indexOf(rank);
  return (
    <div style={{ position:"relative", width:size, height:size, flexShrink:0 }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ position:"absolute", inset:0,
        filter: `drop-shadow(0 0 6px ${col}66)` }}>
        <defs>
          <linearGradient id={`ag${size}`} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor={col} stopOpacity="0.8"/>
            <stop offset="100%" stopColor={col} stopOpacity="0.3"/>
          </linearGradient>
        </defs>
        {/* 바깥 장식 링 */}
        <circle cx={size/2} cy={size/2} r={size/2-1} fill="none" stroke={col} strokeWidth="1.5" strokeOpacity="0.4" strokeDasharray="3 2"/>
        {/* 메인 테두리 - 팔각형 방패 */}
        {[0,45,90,135,180,225,270,315].map((deg,i) => {
          const rad = deg * Math.PI/180;
          const r1 = size/2-3;
          const x = size/2 + r1*Math.cos(rad);
          const y = size/2 + r1*Math.sin(rad);
          return <circle key={i} cx={x} cy={y} r={tier>=3?2:1.5} fill={col} opacity={tier>=3?0.9:0.6}/>;
        })}
        {/* 코너 장식 삼각형 (고티어) */}
        {tier >= 2 && [45,135,225,315].map((deg,i) => {
          const rad = deg * Math.PI/180;
          const r1 = size/2-3;
          const x = size/2 + r1*Math.cos(rad);
          const y = size/2 + r1*Math.sin(rad);
          return <polygon key={i} points={`${x},${y-3} ${x+2.5},${y+1.5} ${x-2.5},${y+1.5}`} fill={col} opacity="0.8"/>;
        })}
        {/* 메인 원형 테두리 */}
        <circle cx={size/2} cy={size/2} r={size/2-7} fill={`${col}18`} stroke={col} strokeWidth={tier>=3?2:1.5}/>
        {/* 별빛 장식 (고티어) */}
        {tier >= 3 && [0,72,144,216,288].map((deg,i) => {
          const rad = deg * Math.PI/180;
          const r1 = size/2-5;
          const x = size/2 + r1*Math.cos(rad);
          const y = size/2 + r1*Math.sin(rad);
          return <circle key={i} cx={x} cy={y} r={1.5} fill={col} opacity="0.9"/>;
        })}
      </svg>
      {/* 아바타 이모지 */}
      <div style={{ position:"absolute", inset:0, display:"flex", alignItems:"center", justifyContent:"center",
        fontSize: size*0.45, lineHeight:1 }}>
        {avatar}
      </div>
    </div>
  );
}

// ─── 뱃지 감상 모달 ──────────────────────────────────────────────────────────
function BadgeShowModal({ badge, color, onClose }) {
  if (!badge) return null;
  return (
    <div onClick={onClose} style={{
      position:"fixed", inset:0, zIndex:9999,
      display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
      background:"rgba(0,0,0,.85)", backdropFilter:"blur(20px)",
      animation:"fadeIn .3s ease", cursor:"pointer",
    }}>
      <style>{`
        @keyframes badgeAura1{0%,100%{transform:scale(1);opacity:.2}50%{transform:scale(1.2);opacity:.4}}
        @keyframes badgeAura2{0%,100%{transform:scale(1.15);opacity:.12}50%{transform:scale(1.38);opacity:.26}}
        @keyframes badgeAura3{0%,100%{transform:scale(1.3);opacity:.07}50%{transform:scale(1.55);opacity:.15}}
        @keyframes badgeFloat{0%,100%{transform:translateY(0)}50%{transform:translateY(-10px)}}
        @keyframes badgePop{0%{transform:scale(0) rotate(-20deg);opacity:0}65%{transform:scale(1.15) rotate(3deg)}85%{transform:scale(.97)}100%{transform:scale(1) rotate(0);opacity:1}}
      `}</style>
      <div style={{ position:"relative", display:"flex", flexDirection:"column", alignItems:"center" }}
        onClick={e => e.stopPropagation()}>
        <div style={{ position:"absolute", width:200, height:200, borderRadius:"50%",
          background:`radial-gradient(circle,${color}55 0%,transparent 70%)`,
          animation:"badgeAura1 2.6s ease-in-out infinite", pointerEvents:"none" }}/>
        <div style={{ position:"absolute", width:260, height:260, borderRadius:"50%",
          background:`radial-gradient(circle,${color}30 0%,transparent 70%)`,
          animation:"badgeAura2 3.2s ease-in-out infinite", pointerEvents:"none" }}/>
        <div style={{ position:"absolute", width:340, height:340, borderRadius:"50%",
          background:`radial-gradient(circle,${color}15 0%,transparent 70%)`,
          animation:"badgeAura3 4s ease-in-out infinite", pointerEvents:"none" }}/>
        <div style={{ fontSize:90, lineHeight:1, zIndex:1, marginBottom:24,
          animation:"badgePop .5s cubic-bezier(.34,1.56,.64,1) forwards, badgeFloat 2.8s ease-in-out .5s infinite",
          filter:`drop-shadow(0 0 28px ${color}) drop-shadow(0 0 56px ${color}88)` }}>
          {badge.icon}
        </div>
        <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:"clamp(18px,5vw,28px)",
          fontWeight:700, color, textShadow:`0 0 18px ${color}`, marginBottom:10, zIndex:1,
          animation:"badgePop .5s cubic-bezier(.34,1.56,.64,1) .08s both" }}>
          {badge.name}
        </div>
        <div style={{ fontFamily:"'Noto Serif KR',serif", fontSize:"clamp(11px,3vw,15px)",
          color:"rgba(255,255,255,.7)", letterSpacing:".06em", textAlign:"center",
          maxWidth:260, zIndex:1, animation:"badgePop .5s cubic-bezier(.34,1.56,.64,1) .16s both" }}>
          {badge.desc}
        </div>
        <div style={{ marginTop:36, fontSize:10, color:"rgba(255,255,255,.3)", letterSpacing:".12em", zIndex:1 }}>
          터치하여 닫기
        </div>
      </div>
    </div>
  );
}

// ─── 뱃지 창 컴포넌트 ─────────────────────────────────────────────────────────
function BadgeRoom({ author, device, onClose }) {
  const t = tokens(device);
  const isMob = device === "mobile";
  const earned = getEarnedBadges(author);
  const totalBadges = earned.length;
  const catLabels = { reading:"📚 독서", movie:"🎬 영화", music:"🎵 음악", works:"🎨 작품" };
  const catColors = { reading:"#7c3aed", movie:"#ec4899", music:"#f59e0b", works:"#10b981" };
  const [showBadge, setShowBadge] = useState(null); // {badge, color}

  return (
    <div style={{ position:"fixed", inset:0, zIndex:5000, background:"rgba(245,240,255,.97)",
      overflowY:"auto", animation:"fadeIn .3s ease" }}>
      {showBadge && <BadgeShowModal badge={showBadge.badge} color={showBadge.color} onClose={() => setShowBadge(null)} />}
      <div style={{ maxWidth:700, margin:"0 auto", padding: isMob?"16px":"32px" }}>
        {/* 헤더 */}
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:24 }}>
          <div>
            <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:isMob?14:18, color:"#6d28d9" }}>
              {author.avatar} {author.name}의 업적
            </div>
            <div style={{ fontSize:t.fontXs, color:"#7c3aed", marginTop:4 }}>총 {totalBadges}개 업적 달성</div>
          </div>
          <button onClick={onClose} style={{ background:"none", border:"1px solid #a78bfa",
            color:"#7c3aed", borderRadius:20, padding:"6px 16px", cursor:"pointer",
            fontFamily:"'Cinzel',serif", fontSize:11 }}>✕ 닫기</button>
        </div>

        {/* 중앙 앰블럼 */}
        <div style={{ textAlign:"center", marginBottom:32 }}>
          <CenterEmblem count={totalBadges} size={isMob?140:180}/>
          <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:isMob?11:13,
            color:"#6d28d9", marginTop:8, letterSpacing:".1em" }}>
            {totalBadges === 0 ? "업적을 달성하면 앰블럼이 빛나기 시작합니다"
             : totalBadges < 3 ? "✦ 여정의 시작 ✦"
             : totalBadges < 6 ? "⚔️ 견습 모험가 ⚔️"
             : totalBadges < 10 ? "🗡️ 숙련된 탐험가 🗡️"
             : totalBadges < 15 ? "✨ 빛나는 기사 ✨"
             : totalBadges < 20 ? "👑 전설의 수호자 👑"
             : "🌌 독주성의 전설 🌌"}
          </div>
        </div>

        {/* 파트별 뱃지 */}
        {Object.entries(catLabels).map(([cat, label]) => {
          const allInCat = BADGE_DEFS[cat];
          const earnedInCat = earned.filter(b => b.cat === cat);
          return (
            <div key={cat} style={{ marginBottom:24 }}>
              <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:12 }}>
                <div style={{ fontFamily:"'Cinzel',serif", fontSize:isMob?12:14, fontWeight:700,
                  color:catColors[cat] }}>{label}</div>
                <div style={{ flex:1, height:1, background:`${catColors[cat]}30` }}/>
                <div style={{ fontSize:t.fontXs, color:catColors[cat], fontFamily:"'Cinzel',serif" }}>
                  {earnedInCat.length}/{allInCat.length}
                </div>
              </div>
              <div style={{ display:"grid", gridTemplateColumns:`repeat(auto-fill,minmax(${isMob?80:100}px,1fr))`, gap:10 }}>
                {allInCat.map(badge => {
                  const ok = earned.some(e => e.id === badge.id);
                  return (
                    <div key={badge.id}
                      onClick={() => ok && setShowBadge({ badge, color: catColors[cat] })}
                      style={{ textAlign:"center", padding:isMob?"10px 6px":"14px 8px",
                        background: ok ? `${catColors[cat]}15` : "rgba(0,0,0,.04)",
                        border:`1px solid ${ok ? catColors[cat]+"60" : "rgba(0,0,0,.1)"}`,
                        borderRadius:12, opacity: ok ? 1 : 0.4,
                        cursor: ok ? "pointer" : "default",
                        transition:"all .2s, transform .15s",
                        boxShadow: ok ? `0 0 12px ${catColors[cat]}30` : "none" }}
                      onMouseEnter={e => { if(ok) e.currentTarget.style.transform="scale(1.06)"; }}
                      onMouseLeave={e => { e.currentTarget.style.transform=""; }}>
                      <div style={{ fontSize:isMob?24:28, marginBottom:6,
                        filter: ok ? "none" : "grayscale(1)" }}>{badge.icon}</div>
                      <div style={{ fontSize:isMob?9:10, fontWeight:700, color: ok?catColors[cat]:"#999",
                        fontFamily:"'Cinzel',serif", lineHeight:1.3 }}>{badge.name}</div>
                      <div style={{ fontSize:8, color:"#aaa", marginTop:3, lineHeight:1.3 }}>{badge.desc}</div>
                    </div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── 음악 탭 ──────────────────────────────────────────────────────────────────
function MusicTab({ authors, setAuthors, device, isAdmin = false }) {
  const t = tokens(device);
  const isTv = device === "tv";
  const isMob = device === "mobile";
  const [aid, setAid] = useState(authors[0]?.id);
  const [addMode, setAddMode] = useState(false);
  const [selSong, setSelSong] = useState(null);
  const [selArtist, setSelArtist] = useState(null);
  const [form, setForm] = useState({ title:"", artist:"", genre:"팝", note:"" });
  const au = authors.find(a => a.id === aid);
  const songs = au?.songs || [];
  const covers = useAlbumCovers(songs);
  if (!au) return null;

  const genres = [...new Set(songs.map(s => s.genre))];
  const byGenre = MUSIC_GENRES.reduce((acc,g) => { acc[g] = songs.filter(s=>s.genre===g); return acc; }, {});
  const artists = [...new Set(songs.map(s => s.artist))];

  const inpStyle = { background:"var(--s3)", border:"1px solid var(--br)", color:"var(--tx)",
    padding:"0 14px", height:t.inputH, borderRadius:8, fontFamily:"'Noto Serif KR',serif",
    fontSize:t.inputFont, outline:"none", width:"100%", transition:"border-color .2s" };

  function addSong() {
    if (!form.title || !form.artist) return;
    setAuthors(p => p.map(a => a.id !== aid ? a : { ...a,
      songs: [...(a.songs||[]), {
        id: Date.now(), title: form.title, artist: form.artist,
        genre: form.genre, note: form.note,
        date: new Date().toISOString().split("T")[0],
      }]
    }));
    setForm({ title:"", artist:"", genre:"팝", note:"" });
    setAddMode(false);
  }

  // 아티스트별 모든 곡
  const artistSongs = selArtist ? songs.filter(s => s.artist === selArtist) : [];

  return (
    <div style={{ animation:"fadeIn .4s ease", width:"100%", maxWidth:"100%", boxSizing:"border-box" }}>
      {/* 곡 상세 모달 */}
      {selSong && (
        <div style={{ position:"fixed", inset:0, zIndex:1000, background:"rgba(0,0,0,.6)",
          display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={() => setSelSong(null)}>
          <div style={{ background:"var(--s)", border:"1px solid var(--br)", boxShadow:"var(--gg)",
            borderRadius:16, padding:isTv?36:24, maxWidth:400, width:"100%", animation:"emblemPop .4s ease" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ display:"flex", gap:16, marginBottom:16 }}>
              <div style={{ width:isTv?80:64, height:isTv?80:64, borderRadius:8, overflow:"hidden", flexShrink:0,
                background:`${GENRE_COLORS[selSong.genre]}22`, display:"flex", alignItems:"center", justifyContent:"center",
                border:`1px solid ${GENRE_COLORS[selSong.genre]}44` }}>
                {covers[`${selSong.artist}|${selSong.title}`]
                  ? <img src={covers[`${selSong.artist}|${selSong.title}`]} alt={selSong.title} style={{ width:"100%", height:"100%", objectFit:"cover", borderRadius:8 }} />
                  : <span style={{ fontSize:28 }}>{GENRE_ICONS[selSong.genre]}</span>}
              </div>
              <div style={{ flex:1 }}>
                <div style={{ fontFamily:"'Cinzel',serif", fontSize:isTv?16:14, fontWeight:700, marginBottom:4 }}>{selSong.title}</div>
                <div style={{ fontSize:t.fontSm, color:"var(--tx2)", marginBottom:6 }}>🎤 {selSong.artist}</div>
                <span style={{ background:`${GENRE_COLORS[selSong.genre]}22`, color:GENRE_COLORS[selSong.genre],
                  border:`1px solid ${GENRE_COLORS[selSong.genre]}44`, borderRadius:20, padding:"2px 10px", fontSize:t.fontXs }}>
                  {GENRE_ICONS[selSong.genre]} {selSong.genre}
                </span>
              </div>
            </div>
            <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:selSong.note?8:0 }}>📅 {selSong.date}</div>
            {selSong.note && <div style={{ background:"var(--s3)", borderRadius:8, padding:"10px 14px",
              fontSize:t.fontSm, color:"var(--tx2)", fontStyle:"italic", lineHeight:1.6, marginTop:8, marginBottom:12 }}>
              💬 {selSong.note}
            </div>}
            <Btn tk={t} style={{ width:"100%", marginTop:8 }} onClick={() => setSelSong(null)}>닫기</Btn>
          </div>
        </div>
      )}

      {/* 아티스트 모달 */}
      {selArtist && (
        <div style={{ position:"fixed", inset:0, zIndex:1000, background:"rgba(0,0,0,.6)",
          display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={() => setSelArtist(null)}>
          <div style={{ background:"var(--s)", border:"1px solid var(--br)", boxShadow:"var(--gg)",
            borderRadius:16, padding:isTv?36:24, maxWidth:460, width:"100%", maxHeight:"80vh", overflowY:"auto",
            animation:"emblemPop .4s ease" }} onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:"'Cinzel',serif", fontSize:isTv?18:15, fontWeight:700, marginBottom:16 }}>
              🎤 {selArtist} ({artistSongs.length}곡)
            </div>
            {artistSongs.map(s => (
              <div key={s.id} style={{ display:"flex", gap:12, padding:"10px 0",
                borderBottom:"1px solid var(--br)" }}>
                <div style={{ width:40, height:40, borderRadius:6, overflow:"hidden", flexShrink:0,
                  background:`${GENRE_COLORS[s.genre]}22`, display:"flex", alignItems:"center", justifyContent:"center" }}>
                  {covers[`${s.artist}|${s.title}`]
                    ? <img src={covers[`${s.artist}|${s.title}`]} alt={s.title} style={{ width:"100%", height:"100%", objectFit:"cover", borderRadius:6 }} />
                    : <span style={{ fontSize:16 }}>{GENRE_ICONS[s.genre]}</span>}
                </div>
                <div style={{ flex:1 }}>
                  <div style={{ fontSize:t.fontSm, fontWeight:600 }}>{s.title}</div>
                  <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>{s.date} · {s.genre}</div>
                  {s.note && <div style={{ fontSize:t.fontXs, color:"var(--tx2)", fontStyle:"italic", marginTop:2 }}>💬 {s.note}</div>}
                </div>
              </div>
            ))}
            <Btn tk={t} style={{ width:"100%", marginTop:16 }} onClick={() => setSelArtist(null)}>닫기</Btn>
          </div>
        </div>
      )}

      <AuthorSelector authors={authors} activeId={aid} onSelect={setAid} tk={t} />

      {/* 통계 */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(2,minmax(0,1fr))", gap:"clamp(8px,2vw,16px)", marginBottom:"1.5em", width:"100%" }}>
        <Card style={{ padding:t.cardPad, background:"linear-gradient(135deg,rgba(245,158,11,.08),transparent)" }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>🎵 총 감상</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:"#f59e0b" }}>{songs.length}</div>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>곡</div>
        </Card>
        <Card style={{ padding:t.cardPad }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>🎸 만난 장르</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:"var(--g2)" }}>{genres.length}</div>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>/ {MUSIC_GENRES.length}개</div>
        </Card>
        <Card style={{ padding:t.cardPad }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>🎤 아티스트</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:"var(--t2)" }}>{artists.length}</div>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>명</div>
        </Card>
      </div>

      {/* 장르 현황 */}
      {songs.length > 0 && (
        <>
          <div className="stitle" style={{ fontSize:t.fontSm }}>장르 탐험 현황</div>
          <div style={{ display:"flex", flexWrap:"wrap", gap:"clamp(6px,1.5vw,10px)", marginBottom:"1.5em" }}>
            {MUSIC_GENRES.map(g => {
              const cnt = byGenre[g].length;
              const ok = cnt > 0;
              return (
                <div key={g} style={{ display:"flex", alignItems:"center", gap:6, padding:`6px ${isTv?16:12}px`,
                  background: ok ? `${GENRE_COLORS[g]}18` : "rgba(0,0,0,.04)",
                  border:`1px solid ${ok ? GENRE_COLORS[g]+"50" : "rgba(0,0,0,.1)"}`,
                  borderRadius:20, opacity: ok?1:0.5,
                  boxShadow: ok ? `0 0 8px ${GENRE_COLORS[g]}25` : "none" }}>
                  <span style={{ fontSize:isTv?16:13 }}>{GENRE_ICONS[g]}</span>
                  <span style={{ fontSize:t.fontXs, fontFamily:"'Cinzel',serif", color: ok?GENRE_COLORS[g]:"#999" }}>{g}</span>
                  {ok && <span style={{ fontSize:t.fontXs, color:GENRE_COLORS[g], fontWeight:700 }}>{cnt}</span>}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* 아티스트 목록 */}
      {artists.length > 0 && (
        <>
          <div className="stitle" style={{ fontSize:t.fontSm }}>아티스트별</div>
          <div style={{ display:"grid", gridTemplateColumns:`repeat(auto-fill,minmax(${isTv?200:160}px,1fr))`, gap:t.gap, marginBottom:t.gap*1.5 }}>
            {artists.map(artist => {
              const as = songs.filter(s => s.artist === artist);
              const gs = [...new Set(as.map(s => s.genre))];
              const coverKey = `${as[0].artist}|${as[0].title}`;
              return (
                <Card key={artist} style={{ padding:t.cardPad, cursor:"pointer" }} onClick={() => setSelArtist(artist)} hoverGlow>
                  <div style={{ display:"flex", gap:12, alignItems:"center", marginBottom:8 }}>
                    <div style={{ width:isTv?48:40, height:isTv?48:40, borderRadius:8, overflow:"hidden", flexShrink:0,
                      background:"var(--s3)", display:"flex", alignItems:"center", justifyContent:"center" }}>
                      {covers[coverKey]
                        ? <img src={covers[coverKey]} alt={artist} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
                        : <span style={{ fontSize:20 }}>🎤</span>}
                    </div>
                    <div>
                      <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.fontSm, fontWeight:700 }}>{artist}</div>
                      <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>{as.length}곡</div>
                    </div>
                  </div>
                  <div style={{ display:"flex", gap:4, flexWrap:"wrap" }}>
                    {gs.map(g => <span key={g} style={{ fontSize:t.fontXs, background:`${GENRE_COLORS[g]}18`,
                      color:GENRE_COLORS[g], border:`1px solid ${GENRE_COLORS[g]}40`,
                      borderRadius:10, padding:"1px 8px" }}>{g}</span>)}
                  </div>
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* 음악 추가 버튼 */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:t.gap }}>
        <div className="stitle" style={{ margin:0, flex:1, fontSize:t.fontSm }}>🎵 감상 기록</div>
        {isAdmin && <Btn primary tk={t} onClick={() => setAddMode(v=>!v)}>{addMode?"✕ 취소":"+ 음악 추가"}</Btn>}
      </div>

      {/* 추가 폼 */}
      {addMode && isAdmin && (
        <Card style={{ marginBottom:t.gap*1.5, borderColor:"#f59e0b", padding:t.cardPad }}>
          <div style={{ display:"grid", gridTemplateColumns:isMob?"1fr":"1fr 1fr", gap:12, marginBottom:12 }}>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>노래 제목 *</label>
              <input value={form.title} onChange={e => setForm({...form,title:e.target.value})} placeholder="노래 제목" style={inpStyle} />
            </div>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>아티스트 *</label>
              <input value={form.artist} onChange={e => setForm({...form,artist:e.target.value})} placeholder="가수/밴드명" style={inpStyle} />
            </div>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>장르</label>
              <select value={form.genre} onChange={e => setForm({...form,genre:e.target.value})}
                style={{ ...inpStyle, cursor:"pointer" }}>
                {MUSIC_GENRES.map(g => <option key={g}>{g}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>한줄 감상</label>
              <input value={form.note} onChange={e => setForm({...form,note:e.target.value})} placeholder="이 곡을 들으며..." style={inpStyle} />
            </div>
          </div>
          <Btn primary tk={t} onClick={addSong}>기록하기</Btn>
        </Card>
      )}

      {/* 곡 목록 */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,300px),1fr))", gap:`clamp(8px,2vw,16px)`, width:"100%" }}>
        {[...songs].reverse().map(song => {
          const coverKey = `${song.artist}|${song.title}`;
          return (
            <Card key={song.id} style={{ padding:t.cardPad, cursor:"pointer", borderLeft:`4px solid ${GENRE_COLORS[song.genre]}` }}
              onClick={() => setSelSong(song)} hoverGlow>
              <div style={{ display:"flex", gap:12, alignItems:"center" }}>
                <div style={{ width:isTv?56:44, height:isTv?56:44, borderRadius:8, overflow:"hidden", flexShrink:0,
                  background:`${GENRE_COLORS[song.genre]}18`, display:"flex", alignItems:"center", justifyContent:"center",
                  border:`1px solid ${GENRE_COLORS[song.genre]}30` }}>
                  {covers[coverKey]
                    ? <img src={covers[coverKey]} alt={song.title} style={{ width:"100%", height:"100%", objectFit:"cover", borderRadius:8 }} />
                    : <span style={{ fontSize:isTv?24:18 }}>{GENRE_ICONS[song.genre]}</span>}
                </div>
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:t.fontSm, fontWeight:700, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{song.title}</div>
                  <div style={{ fontSize:t.fontXs, color:"var(--tx2)", marginTop:2 }}>🎤 {song.artist}</div>
                  <div style={{ display:"flex", gap:6, marginTop:4, alignItems:"center" }}>
                    <span style={{ fontSize:t.fontXs, background:`${GENRE_COLORS[song.genre]}18`,
                      color:GENRE_COLORS[song.genre], border:`1px solid ${GENRE_COLORS[song.genre]}40`,
                      borderRadius:10, padding:"1px 8px" }}>{GENRE_ICONS[song.genre]} {song.genre}</span>
                    <span style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>{song.date}</span>
                  </div>
                  {song.note && <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginTop:4, fontStyle:"italic",
                    overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>💬 {song.note}</div>}
                </div>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

// ─── 유틸 ────────────────────────────────────────────────────────────────────
const getRank = n => { for (const r of RANKS) if (n >= r.min && n <= r.max) return r; return RANKS[RANKS.length-1]; };
const cntRead = books => books.filter(b => b.completed || b.readPages >= 50).length;
const cntDone = books => books.filter(b => b.completed).length;
const nowStr = () => { const d = new Date(); return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,"0")}/${String(d.getDate()).padStart(2,"0")} ${String(d.getHours()).padStart(2,"0")}:${String(d.getMinutes()).padStart(2,"0")}`; };

// ─── 디자인 토큰 (기기별) ────────────────────────────────────────────────────
function tokens(device) {
  const tv = device === "tv";
  const mob = device === "mobile";
  return {
    headerH:    tv ? 64 : mob ? 52 : 56,
    pad:        tv ? 28 : mob ? 14 : 24,
    cardPad:    tv ? 28 : mob ? 16 : 20,
    radius:     tv ? 16 : 12,
    font:       tv ? 18 : mob ? 14 : 14,
    fontLg:     tv ? 24 : mob ? 18 : 18,
    fontXl:     tv ? 40 : mob ? 28 : 32,
    fontSm:     tv ? 14 : mob ? 11 : 11,
    fontXs:     tv ? 12 : 10,
    iconSm:     tv ? 28 : 18,
    iconMd:     tv ? 36 : mob ? 26 : 28,
    iconLg:     tv ? 56 : mob ? 40 : 48,
    btnH:       tv ? 56 : mob ? 44 : 40,
    btnFontSz:  tv ? 16 : 12,
    btnPadX:    tv ? 28 : 20,
    coverW:     tv ? 72 : mob ? 52 : 58,
    coverH:     tv ? 104 : mob ? 74 : 84,
    galCoverH:  tv ? 180 : mob ? 120 : 150,
    galMinW:    tv ? 130 : mob ? 90 : 110,
    inputH:     tv ? 54 : mob ? 44 : 40,
    inputFont:  tv ? 18 : 14,
    statFontXl: tv ? 48 : mob ? 28 : 36,
    tabFontSz:  tv ? 16 : mob ? 12 : 13,
    tabPadX:    tv ? 28 : mob ? 14 : 20,
    tabPadY:    tv ? 16 : mob ? 10 : 10,
    gap:        tv ? 20 : mob ? 10 : 16,
    gridMin:    tv ? 380 : mob ? 280 : 300,
  };
}

// ─── 전역 CSS ─────────────────────────────────────────────────────────────────
const GLOBAL_CSS = `
@import url('https://fonts.googleapis.com/css2?family=Cinzel+Decorative:wght@400;700;900&family=Cinzel:wght@400;600;700&family=Noto+Serif+KR:wght@300;400;600;700&display=swap');
:root {
  --bg:#f5f0ff; --s:#ffffff; --s2:#ede8fb; --s3:#e2daf5;
  --br:rgba(139,92,246,0.18);
  --g:#7c3aed; --g2:#6d28d9; --g3:#8b5cf6;
  --t:#7c3aed; --t2:#5b21b6; --p:#a78bfa;
  --tx:#2e1065; --tx2:#5b21b6; --tx3:#7c3aed;
  --gg:0 0 20px rgba(139,92,246,0.25);
  --gt:0 0 20px rgba(124,58,237,0.25);
}
*{margin:0;padding:0;box-sizing:border-box;}*,*::before,*::after{box-sizing:border-box;min-width:0;}
html,body,#root{width:100%;max-width:100vw;overflow-x:hidden;margin:0;padding:0;}
html,body{width:100%;max-width:100%;overflow-x:hidden;}html{-webkit-text-size-adjust:100%;}body{min-width:320px;}
body{background:var(--bg);color:var(--tx);font-family:'Noto Serif KR',serif;min-height:100vh;
  background-image:radial-gradient(ellipse at 20% 0%,rgba(167,139,250,.18) 0%,transparent 60%),
    radial-gradient(ellipse at 80% 100%,rgba(124,58,237,.1) 0%,transparent 60%);}
::-webkit-scrollbar{width:5px}::-webkit-scrollbar-track{background:#ede8fb}
::-webkit-scrollbar-thumb{background:#a78bfa;border-radius:3px}

@keyframes shimmer{0%{background-position:-200% center}100%{background-position:200% center}}
@keyframes float{0%,100%{transform:translateY(0)}50%{transform:translateY(-8px)}}
@keyframes fadeIn{from{opacity:0;transform:translateY(10px)}to{opacity:1;transform:translateY(0)}}
@keyframes glowPulse1{0%,100%{box-shadow:0 0 12px rgba(255,129,114,.5),0 4px 20px rgba(255,129,114,.25)}50%{box-shadow:0 0 28px rgba(255,129,114,.9),0 6px 32px rgba(255,129,114,.5)}}
@keyframes glowPulse2{0%,100%{box-shadow:0 0 12px rgba(151,210,4,.5),0 4px 20px rgba(151,210,4,.25)}50%{box-shadow:0 0 28px rgba(151,210,4,.9),0 6px 32px rgba(151,210,4,.5)}}
@keyframes glowPulse3{0%,100%{box-shadow:0 0 12px rgba(255,210,4,.5),0 4px 20px rgba(255,210,4,.25)}50%{box-shadow:0 0 28px rgba(255,210,4,.9),0 6px 32px rgba(255,210,4,.5)}}
@keyframes shimmerSlide{0%{left:-100%}100%{left:200%}}
@keyframes emblemPop{0%{transform:scale(0) rotate(-20deg);opacity:0}60%{transform:scale(1.2) rotate(5deg);opacity:1}
  80%{transform:scale(.95)}100%{transform:scale(1) rotate(0);opacity:1}}
@keyframes skeletonPulse{0%,100%{opacity:.35}50%{opacity:.7}}
@keyframes coverIn{from{opacity:0;transform:scale(.96)}to{opacity:1;transform:scale(1)}}
@keyframes ripple{0%{transform:scale(0);opacity:.5}100%{transform:scale(4);opacity:0}}

.stext{background:linear-gradient(90deg,#7c3aed 0%,#a78bfa 40%,#6d28d9 60%,#7c3aed 100%);
  background-size:200% auto;-webkit-background-clip:text;-webkit-text-fill-color:transparent;
  animation:shimmer 3s linear infinite;}
.stitle{font-family:'Cinzel Decorative',serif;letter-spacing:.15em;color:#6d28d9;
  display:flex;align-items:center;gap:12px;margin-bottom:20px;}
.stitle::before,.stitle::after{content:'';flex:1;height:1px;
  background:linear-gradient(90deg,transparent,#a78bfa,transparent);}
.pb{background:var(--s3);border-radius:20px;overflow:hidden;}
.pf{height:100%;border-radius:20px;background:linear-gradient(90deg,#7c3aed,#a78bfa);
  transition:width .8s cubic-bezier(.34,1.56,.64,1);}

/* 터치 리플 */
.touchable{position:relative;overflow:hidden;-webkit-tap-highlight-color:transparent;}
.touchable:active::after{content:'';position:absolute;inset:0;border-radius:inherit;
  background:rgba(255,255,255,.08);animation:ripple .4s ease;}

/* TV 전용 */
.tv-focus:focus{outline:3px solid var(--g2);outline-offset:3px;box-shadow:var(--gg);}

/* 책 표지 */
.bcwrap{position:relative;overflow:hidden;flex-shrink:0;
  box-shadow:4px 4px 14px rgba(0,0,0,.65),inset -3px 0 8px rgba(0,0,0,.35);}
.bcimg{display:block;width:100%;height:100%;object-fit:cover;animation:coverIn .4s ease;}
.bcskel{width:100%;height:100%;background:linear-gradient(135deg,#e2daf5,#ede8fb);
  display:flex;align-items:center;justify-content:center;animation:skeletonPulse 1.5s ease infinite;}
.spine{position:absolute;left:0;top:0;bottom:0;width:5px;
  background:linear-gradient(180deg,rgba(255,255,255,.15),transparent,rgba(0,0,0,.3));}
.gbk{cursor:pointer;transition:all .3s cubic-bezier(.34,1.56,.64,1);}
.gbk:hover,.gbk:focus{transform:translateY(-8px) scale(1.04);z-index:10;outline:none;}
.gbk:hover .bcwrap,.gbk:focus .bcwrap{box-shadow:8px 16px 32px rgba(0,0,0,.8),0 0 20px rgba(201,168,76,.3);}
`;

// ─── BookCover ────────────────────────────────────────────────────────────────
function BC({ title, url, w = 56, h = 80, fb = "📗", radius = 6 }) {
  const [err, setErr] = useState(false);
  const [ok, setOk] = useState(false);
  useEffect(() => { setErr(false); setOk(false); }, [url]);
  const sz = Math.min(typeof w === "number" ? w : 60, h) * 0.38;
  return (
    <div className="bcwrap" style={{ width: w, height: h, borderRadius: radius, flexShrink: 0 }}>
      {url && !err ? (
        <>
          {!ok && <div className="bcskel" style={{ position:"absolute", inset:0, borderRadius: radius }}><span style={{ fontSize: sz }}>{fb}</span></div>}
          <img src={url} alt={title} className="bcimg"
            style={{ opacity: ok ? 1 : 0, position: ok ? "relative" : "absolute", inset: 0, borderRadius: radius }}
            onLoad={() => setOk(true)} onError={() => setErr(true)} />
        </>
      ) : (
        <div className="bcskel" style={{ borderRadius: radius }}><span style={{ fontSize: sz }}>{fb}</span></div>
      )}
      <div className="spine" />
    </div>
  );
}

// ─── Btn (기기별 크기 자동 적용) ─────────────────────────────────────────────
function Btn({ children, onClick, primary, style = {}, tk }) {
  const t = tk || { btnH:40, btnFontSz:12, btnPadX:20, radius:8 };
  return (
    <button className="touchable tv-focus"
      onClick={onClick}
      style={{
        cursor:"pointer", fontFamily:"'Cinzel',serif",
        fontSize: t.btnFontSz, letterSpacing:".08em",
        height: t.btnH, padding: `0 ${t.btnPadX}px`,
        border: primary ? "none" : "1px solid var(--g)",
        background: primary ? "linear-gradient(135deg,#6d28d9,#8b5cf6)" : "transparent",
        color: primary ? "#ffffff" : "var(--g)",
        borderRadius: t.radius || 8,
        transition:"all .2s", whiteSpace:"nowrap",
        ...style
      }}>
      {children}
    </button>
  );
}

// ─── Badge ────────────────────────────────────────────────────────────────────
function Badge({ children, variant = "gold", tk }) {
  const t = tk || { fontXs:10, radius:20 };
  const colors = {
    gold: { bg:"rgba(201,168,76,.15)", color:"var(--g2)", border:"1px solid rgba(201,168,76,.3)" },
    teal: { bg:"rgba(79,195,176,.15)", color:"var(--t2)", border:"1px solid rgba(79,195,176,.3)" },
    purple:{ bg:"rgba(139,92,246,.15)",color:"#c4b5fd", border:"1px solid rgba(139,92,246,.3)" },
  };
  const c = colors[variant];
  return (
    <span style={{
      display:"inline-flex", alignItems:"center", gap:4,
      padding:`3px 10px`, borderRadius:20,
      fontSize: t.fontXs, fontFamily:"'Cinzel',serif", letterSpacing:".05em",
      background: c.bg, color: c.color, border: c.border, whiteSpace:"nowrap",
    }}>{children}</span>
  );
}

// ─── ProgBar ──────────────────────────────────────────────────────────────────
function ProgBar({ pct, height = 8, teal = false }) {
  return (
    <div className="pb" style={{ height }}>
      <div className="pf" style={{
        width: `${Math.min(pct, 100)}%`, height,
        background: teal ? "linear-gradient(90deg,var(--t),var(--t2))" : "linear-gradient(90deg,var(--g),var(--g3))",
      }} />
    </div>
  );
}

// ─── Toast ────────────────────────────────────────────────────────────────────
function Toast({ t, onClose }) {
  if (!t) return null;
  return (
    <div style={{ position:"fixed", inset:0, zIndex:9999, display:"flex", alignItems:"center", justifyContent:"center",
      background:"rgba(0,0,0,.88)", animation:"fadeIn .3s ease" }} onClick={onClose}>
      <div style={{ background:"linear-gradient(135deg,#f5f0ff,#ede8fb)", border:`2px solid ${t.color}`,
        boxShadow:`0 0 60px ${t.color}66`, borderRadius:24, padding:"48px 56px", textAlign:"center", maxWidth:500,
        animation:"emblemPop .6s cubic-bezier(.34,1.56,.64,1)", margin:16 }}>
        <div style={{ fontSize:72, marginBottom:16, animation:"float 3s ease infinite" }}>{t.icon}</div>
        <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:11, letterSpacing:".3em", color:t.color, marginBottom:8 }}>✦ NEW TITLE UNLOCKED ✦</div>
        <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:28, fontWeight:700, marginBottom:8,
          background:`linear-gradient(135deg,${t.color},#fff,${t.color})`,
          WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent",
          backgroundSize:"200% auto", animation:"shimmer 2s linear infinite" }}>{t.title}</div>
        <div style={{ color:"#5b21b6", fontSize:15, marginBottom:t.note ? 20 : 0 }}>{t.desc}</div>
        {t.note && <div style={{ background:"rgba(255,255,255,.05)", border:"1px solid rgba(255,255,255,.1)",
          borderRadius:8, padding:"12px 16px", color:"#e8dfc8", fontSize:13, textAlign:"left", marginTop:16, maxHeight:80, overflowY:"auto" }}>{t.note}</div>}
        <div style={{ color:"#7c3aed", fontSize:12, letterSpacing:".1em", marginTop:24 }}>화면을 터치하거나 클릭하여 닫기</div>
      </div>
    </div>
  );
}


// ─── SimpleToast (일반 알림용) ──────────────────────────────────────────────
function SimpleToast({ msg, onClose }) {
  if (!msg) return null;
  return (
    <div style={{ position:"fixed", bottom:32, left:"50%", transform:"translateX(-50%)",
      zIndex:9999, pointerEvents:"none", animation:"fadeIn .3s ease" }}>
      <div style={{ background:"rgba(15,118,110,.95)", backdropFilter:"blur(12px)",
        border:"1px solid rgba(79,195,176,.6)", borderRadius:14,
        padding:"14px 24px", color:"#fff", fontSize:14, fontWeight:600,
        boxShadow:"0 8px 32px rgba(0,0,0,.3)", whiteSpace:"pre-line",
        textAlign:"center", maxWidth:360, lineHeight:1.6 }}>
        {msg}
      </div>
    </div>
  );
}

// ─── RankShowModal (칭호 앰블럼 감상 모달) ──────────────────────────────────
function RankShowModal({ rank, onClose }) {
  if (!rank) return null;
  return (
    <div
      onClick={onClose}
      style={{
        position:"fixed", inset:0, zIndex:9999,
        display:"flex", flexDirection:"column", alignItems:"center", justifyContent:"center",
        background:"rgba(0,0,0,.82)", backdropFilter:"blur(18px)",
        animation:"fadeIn .4s ease", cursor:"pointer",
      }}>
      {/* 아우라 애니메이션 */}
      <style>{`
        @keyframes aura1 {
          0%,100%{transform:scale(1);opacity:.18}
          50%{transform:scale(1.18);opacity:.38}
        }
        @keyframes aura2 {
          0%,100%{transform:scale(1.1);opacity:.12}
          50%{transform:scale(1.32);opacity:.28}
        }
        @keyframes aura3 {
          0%,100%{transform:scale(1.22);opacity:.07}
          50%{transform:scale(1.48);opacity:.18}
        }
        @keyframes floatUp {
          0%,100%{transform:translateY(0)}
          50%{transform:translateY(-12px)}
        }
        @keyframes rankPop {
          0%{transform:scale(0) rotate(-15deg);opacity:0}
          60%{transform:scale(1.15) rotate(4deg);opacity:1}
          80%{transform:scale(.97)}
          100%{transform:scale(1) rotate(0);opacity:1}
        }
      `}</style>

      <div style={{ position:"relative", display:"flex", flexDirection:"column", alignItems:"center" }}
        onClick={e => e.stopPropagation()}>

        {/* 아우라 원 3겹 */}
        <div style={{
          position:"absolute", width:220, height:220, borderRadius:"50%",
          background:`radial-gradient(circle, ${rank.color}55 0%, transparent 70%)`,
          animation:"aura1 2.8s ease-in-out infinite", pointerEvents:"none"
        }}/>
        <div style={{
          position:"absolute", width:280, height:280, borderRadius:"50%",
          background:`radial-gradient(circle, ${rank.color}33 0%, transparent 70%)`,
          animation:"aura2 3.4s ease-in-out infinite", pointerEvents:"none"
        }}/>
        <div style={{
          position:"absolute", width:360, height:360, borderRadius:"50%",
          background:`radial-gradient(circle, ${rank.color}18 0%, transparent 70%)`,
          animation:"aura3 4.2s ease-in-out infinite", pointerEvents:"none"
        }}/>

        {/* 앰블럼 아이콘 */}
        <div style={{
          fontSize: 96, lineHeight:1,
          animation:"rankPop .6s cubic-bezier(.34,1.56,.64,1) forwards, floatUp 3s ease-in-out 0.6s infinite",
          filter:`drop-shadow(0 0 32px ${rank.color}) drop-shadow(0 0 64px ${rank.color}88)`,
          marginBottom: 28, position:"relative", zIndex:1
        }}>
          {rank.icon}
        </div>

        {/* 칭호명 */}
        <div style={{
          fontFamily:"'Cinzel Decorative',serif",
          fontSize: "clamp(20px,6vw,32px)",
          fontWeight:700, letterSpacing:".15em",
          color: rank.color,
          textShadow:`0 0 20px ${rank.color}, 0 0 40px ${rank.color}88`,
          marginBottom:14, position:"relative", zIndex:1,
          animation:"rankPop .6s cubic-bezier(.34,1.56,.64,1) .1s both"
        }}>
          {rank.title}
        </div>

        {/* 설명 */}
        <div style={{
          fontFamily:"'Noto Serif KR',serif",
          fontSize:"clamp(12px,3.5vw,16px)",
          color:"rgba(255,255,255,.75)",
          letterSpacing:".08em", textAlign:"center",
          position:"relative", zIndex:1,
          animation:"rankPop .6s cubic-bezier(.34,1.56,.64,1) .2s both",
          maxWidth:280
        }}>
          {rank.desc}
        </div>

        {/* 닫기 안내 */}
        <div style={{
          marginTop:40, fontSize:11,
          color:"rgba(255,255,255,.35)", letterSpacing:".12em",
          position:"relative", zIndex:1
        }}>
          터치하여 닫기
        </div>
      </div>
    </div>
  );
}

// ─── EmblemModal ──────────────────────────────────────────────────────────────
function EmblemModal({ show, name, milestone, onClose, onSave, tk }) {
  const [note, setNote] = useState("");
  const t = tk || { fontLg:18, fontSm:12, inputH:40, inputFont:14, btnH:40, btnFontSz:12, btnPadX:20, radius:12, cardPad:24 };
  if (!show) return null;
  return (
    <div style={{ position:"fixed", inset:0, zIndex:1000, background:"rgba(0,0,0,.75)",
      display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
      <div style={{ background:"var(--s)", border:"1px solid var(--g)", boxShadow:"var(--gg)",
        borderRadius:t.radius, padding:t.cardPad, width:"100%", maxWidth:500 }}>
        <div className="stitle" style={{ marginBottom:16, fontSize:t.fontSm }}>독서 감상 기록</div>
        <p style={{ color:"var(--tx2)", fontSize:t.fontSm, marginBottom:16, lineHeight:1.7 }}>
          <strong style={{ color:"var(--g2)" }}>{name}</strong> 작가님,{" "}
          <strong style={{ color:"var(--g2)" }}>{milestone}</strong> 달성! 🎉<br />
          이 구간의 독서 소감을 기록해 주세요.
        </p>
        <label style={{ fontSize:t.fontXs||11, color:"var(--tx2)", marginBottom:6, display:"block" }}>감상 메모 (선택)</label>
        <textarea value={note} onChange={e => setNote(e.target.value)} rows={4}
          placeholder="이 시기 독서하면서 느꼈던 점..."
          style={{ background:"var(--s3)", border:"1px solid var(--br)", color:"var(--tx)",
            padding:"12px 14px", borderRadius:8, fontFamily:"'Noto Serif KR',serif",
            fontSize:t.inputFont, outline:"none", width:"100%", resize:"none", marginBottom:20 }} />
        <div style={{ display:"flex", gap:10 }}>
          <Btn primary tk={t} style={{ flex:1 }} onClick={() => { onSave(note); setNote(""); }}>기록 저장</Btn>
          <Btn tk={t} onClick={onClose}>건너뛰기</Btn>
        </div>
      </div>
    </div>
  );
}

// ─── SeriesModal ──────────────────────────────────────────────────────────────
function SeriesModal({ show, series, coverUrl, onClose }) {
  if (!show || !series) return null;
  return (
    <div style={{ position:"fixed", inset:0, zIndex:2000, background:"rgba(0,0,0,.92)",
      display:"flex", alignItems:"center", justifyContent:"center" }} onClick={onClose}>
      <div style={{ background:"linear-gradient(135deg,#f5f0ff,#ede8fb)", border:"2px solid var(--t)",
        boxShadow:"var(--gt)", borderRadius:20, padding:48, textAlign:"center", maxWidth:380, margin:16,
        animation:"emblemPop .6s cubic-bezier(.34,1.56,.64,1)" }}>
        <div style={{ display:"flex", justifyContent:"center", marginBottom:20 }}>
          {coverUrl
            ? <div style={{ width:100, height:148, borderRadius:8, overflow:"hidden",
                boxShadow:"0 8px 32px rgba(0,0,0,.8),0 0 20px rgba(79,195,176,.4)",
                animation:"float 3s ease infinite" }}>
                <img src={coverUrl} alt={series.name} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
              </div>
            : <span style={{ fontSize:80, animation:"float 3s ease infinite" }}>📚</span>}
        </div>
        <div style={{ fontFamily:"'Cinzel',serif", fontSize:11, letterSpacing:".3em", color:"var(--t2)", marginBottom:8 }}>✦ SERIES COMPLETED ✦</div>
        <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:20,
          background:"linear-gradient(135deg,var(--t),var(--t2))", WebkitBackgroundClip:"text",
          WebkitTextFillColor:"transparent", marginBottom:8 }}>{series.name}</div>
        <div style={{ color:"var(--tx2)", fontSize:14, marginBottom:16 }}>전 {series.count}권 완주 달성!</div>
        <div style={{ background:"rgba(79,195,176,.1)", border:"1px solid rgba(79,195,176,.3)",
          borderRadius:8, padding:"14px 20px", fontFamily:"'Cinzel',serif", fontSize:14, color:"var(--t2)" }}>
          🌟 시리즈 입문자 칭호 획득!
        </div>
        <div style={{ color:"#7c3aed", fontSize:11, marginTop:20 }}>화면을 터치하거나 클릭하여 닫기</div>
      </div>
    </div>
  );
}

// ─── AuthorSelector 드롭다운 ────────────────────────────────────────────────
function AuthorSelector({ authors, activeId, onSelect, tk }) {
  const t = tk;
  const [open, setOpen] = useState(false);
  const active = authors.find(a => a.id === activeId);
  const rk = active ? getRank(cntDone(active.books)) : null;

  return (
    <div style={{ position:"relative", marginBottom: t.gap * 1.5, zIndex:200 }}>
      {/* 선택 버튼 */}
      <div className="touchable" onClick={() => setOpen(v => !v)}
        style={{
          display:"flex", alignItems:"center", justifyContent:"space-between",
          background:"var(--s2)", border:`1px solid ${open ? "var(--g)" : "var(--br)"}`,
          borderRadius:10, padding:"0 16px", height:50, cursor:"pointer",
          boxShadow: open ? "0 0 0 2px rgba(124,58,237,.2)" : "none",
          transition:"all .2s",
        }}>
        <div style={{ display:"flex", alignItems:"center", gap:10 }}>
          {active && rk && <AvatarEmblem avatar={active.avatar} rank={rk} size={28} />}
          <div>
            <span style={{ fontFamily:"'Cinzel',serif", fontSize:t.font, fontWeight:700 }}>
              {active ? active.name : "작가 선택"}
            </span>
            {rk && (
              <span style={{ marginLeft:8, fontSize:t.fontXs, color:rk.color }}>
                {rk.icon} {rk.title}
              </span>
            )}
          </div>
        </div>
        <span style={{ fontSize:11, color:"var(--tx3)", transition:"transform .2s",
          transform: open ? "rotate(180deg)" : "rotate(0)", display:"inline-block" }}>▼</span>
      </div>

      {/* 드롭다운 목록 */}
      {open && (
        <>
          {/* 외부 클릭 닫기 */}
          <div style={{ position:"fixed", inset:0, zIndex:199 }} onClick={() => setOpen(false)} />
          <div style={{
            position:"absolute", top:"calc(100% + 6px)", left:0, right:0, zIndex:300,
            background:"var(--s)", border:"1px solid var(--g)",
            borderRadius:10, boxShadow:"0 8px 32px rgba(109,40,217,.18)",
            overflow:"hidden", animation:"fadeIn .15s ease",
          }}>
            {authors.map((a, i) => {
              const r = getRank(cntDone(a.books));
              const isActive = a.id === activeId;
              return (
                <div key={a.id} className="touchable"
                  onClick={() => { onSelect(a.id); setOpen(false); }}
                  style={{
                    display:"flex", alignItems:"center", gap:12,
                    padding:"10px 16px",
                    background: isActive ? "rgba(124,58,237,.1)" : "transparent",
                    borderBottom: i < authors.length-1 ? "1px solid var(--br)" : "none",
                    cursor:"pointer", transition:"background .15s",
                  }}
                  onMouseEnter={e => { if (!isActive) e.currentTarget.style.background="rgba(124,58,237,.05)"; }}
                  onMouseLeave={e => { if (!isActive) e.currentTarget.style.background="transparent"; }}>
                  <AvatarEmblem avatar={a.avatar} rank={r} size={32} />
                  <div style={{ flex:1 }}>
                    <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.font, fontWeight:700,
                      color: isActive ? "var(--g2)" : "var(--tx)" }}>{a.name}</div>
                    <div style={{ fontSize:t.fontXs, color:r.color, marginTop:2 }}>{r.icon} {r.title}</div>
                  </div>
                  {isActive && <span style={{ fontSize:14, color:"var(--g2)" }}>✓</span>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

// ─── Card ────────────────────────────────────────────────────────────────────
function Card({ children, style = {}, onClick, hoverGlow }) {
  return (
    <div className={onClick ? "touchable" : ""}
      onClick={onClick}
      style={{ background:"var(--s2)", border:"1px solid var(--br)", borderRadius:12,
        padding:20, transition:"border-color .2s,box-shadow .2s,transform .2s",
        cursor: onClick ? "pointer" : "default",
        minWidth:0, maxWidth:"100%", boxSizing:"border-box",
        overflow:"hidden", wordBreak:"break-word", ...style }}
      onMouseEnter={e => { if (onClick) { e.currentTarget.style.borderColor="rgba(124,58,237,.5)"; if (hoverGlow) e.currentTarget.style.boxShadow="var(--gg)"; e.currentTarget.style.transform="translateY(-3px)"; } }}
      onMouseLeave={e => { if (onClick) { e.currentTarget.style.borderColor="rgba(139,92,246,.18)"; e.currentTarget.style.boxShadow=""; e.currentTarget.style.transform=""; } }}>
      {children}
    </div>
  );
}

// ─── StatBox (대시보드용) ─────────────────────────────────────────────────────
function StatBox({ ic, v, lb, small = false }) {
  return (
    <div style={{ textAlign:"center", minWidth:0 }}>
      <div style={{ fontSize: small?13:15 }}>{ic}</div>
      <div style={{ fontFamily:"'Cinzel',serif", fontSize: small?12:13, color:"var(--g2)", fontWeight:700, lineHeight:1.2 }}>{v}</div>
      <div style={{ fontSize: small?8:9, color:"var(--tx3)", marginTop:1 }}>{lb}</div>
    </div>
  );
}

// ─── DASHBOARD ────────────────────────────────────────────────────────────────
function Dashboard({ authors, onGo, device }) {
  const t = tokens(device);
  const isTv = device === "tv";
  const isMob = device === "mobile";

  // 총 콘텐츠 수로 정렬
  const scored = authors.map(au => {
    const done = cntDone(au.books);
    const read = cntRead(au.books);
    const seriesDone = [...new Set(au.books.filter(b=>b.series&&b.completed).map(b=>b.series))].length;
    const works = au.works?.length || 0;
    const songs = au.songs?.length || 0;
    const movies = (au.movies||[]).filter(m=>m.watched).length;
    const total = read + works + songs + movies;
    const allRanks = RANKS.filter(r => done >= r.min);
    const visits = au.libraryVisits || [];
    const totalMinutes = visits.reduce((s, v) => s + (v.totalMinutes || 0), 0);
    // 최다 이용 존
    const zoneMap = {};
    visits.forEach(v => (v.zones||[]).forEach(z => { zoneMap[z.zone] = (zoneMap[z.zone]||0) + (z.minutes||0); }));
    const topZone = Object.entries(zoneMap).sort((a,b)=>b[1]-a[1])[0] || null;
    return { au, done, read, seriesDone, works, songs, movies, total, allRanks, rk: getRank(done), totalMinutes, topZone };
  }).sort((a,b) => b.total - a.total);

  const top3 = scored.slice(0, 3);
  const rest = scored.slice(3);

  const TOP_COLORS = [
    { bg:"linear-gradient(135deg,rgba(255,129,114,.22),rgba(255,129,114,.06))", border:"rgba(255,129,114,.85)", crown:"🥇", glow:"glowPulse1", hex:"#FF8172" },
    { bg:"linear-gradient(135deg,rgba(151,210,4,.22),rgba(151,210,4,.06))",     border:"rgba(151,210,4,.85)",   crown:"🥈", glow:"glowPulse2", hex:"#97D204" },
    { bg:"linear-gradient(135deg,rgba(255,210,4,.22),rgba(255,210,4,.06))",     border:"rgba(255,210,4,.85)",   crown:"🥉", glow:"glowPulse3", hex:"#FFD204" },
  ];

  return (
    <div style={{ animation:"fadeIn .4s ease", width:"100%", maxWidth:"100%", boxSizing:"border-box" }}>

      {/* ── MVP TOP3 ── */}
      <div className="stitle" style={{ fontSize:t.fontSm }}>🏆 MVP TOP 3</div>
      <div style={{ display:"flex", flexDirection:"column", gap:`clamp(8px,2vw,14px)`, marginBottom: t.gap*2, width:"100%" }}>
        {top3.map(({ au, read, works, songs, movies, allRanks, rk, totalMinutes, topZone }, i) => {
          const tc = TOP_COLORS[i];
          return (
            <div key={au.id}
              className="touchable"
              onClick={() => onGo(au.id)}
              style={{
                background: tc.bg,
                border: `2px solid ${tc.border}`,
                borderRadius: t.radius,
                padding: isMob ? "14px" : "18px 22px",
                cursor:"pointer",
                animation: `${tc.glow} ${2.2+i*0.4}s ease-in-out infinite`,
                transition:"transform .2s",
                width:"100%", boxSizing:"border-box",
                position:"relative", overflow:"hidden",
              }}
              onMouseEnter={e => { e.currentTarget.style.transform="translateY(-3px) scale(1.01)"; }}
              onMouseLeave={e => { e.currentTarget.style.transform=""; }}>

              {/* shimmer sweep overlay */}
              <div style={{
                position:"absolute", top:0, left:"-100%", width:"60%", height:"100%",
                background:`linear-gradient(90deg,transparent,${tc.hex}22,transparent)`,
                animation:`shimmerSlide ${3+i*0.5}s ease-in-out infinite`,
                pointerEvents:"none",
              }} />

              {/* 상단: 메달 / 앰블럼 / 이름 / 업적 */}
              <div style={{ display:"flex", alignItems:"center", gap: isMob?10:16, marginBottom:14 }}>
                {/* 메달 */}
                <div style={{ fontSize: isMob?28:34, flexShrink:0 }}>{tc.crown}</div>
                {/* 앰블럼 */}
                <AvatarEmblem avatar={au.avatar} rank={rk} size={isMob?44:54} />
                {/* 이름 + 업적 */}
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontFamily:"'Cinzel',serif", fontSize: isMob?14:17, fontWeight:700, marginBottom:5 }}>{au.name}</div>
                  <div style={{ display:"flex", flexWrap:"wrap", gap:4 }}>
                    {allRanks.map(r => (
                      <span key={r.title} style={{
                        background:`${r.color}22`, color:r.color,
                        border:`1px solid ${r.color}55`,
                        borderRadius:20, padding: isMob?"2px 8px":"2px 10px",
                        fontSize: isMob?9:10, fontFamily:"'Cinzel',serif", whiteSpace:"nowrap",
                      }}>{r.icon} {r.title}</span>
                    ))}
                  </div>
                </div>
              </div>

              {/* 구분선 */}
              <div style={{ height:1, background:`${tc.border}40`, marginBottom:10 }} />

              {/* 이용시간 */}
              {totalMinutes > 0 && (
                <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:10,
                  fontSize: isMob?10:11, color:"var(--tx2)" }}>
                  <span style={{ opacity:.7 }}>🕐</span>
                  <span>총 도서관 이용시간</span>
                  <span style={{ fontFamily:"'Cinzel',serif", fontWeight:700, color:"var(--g2)", marginLeft:"auto" }}>
                    {totalMinutes}분
                  </span>
                </div>
              )}

              {/* 하단: 독서 / 작품 / 음악 / 영화 */}
              <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap: isMob?6:12 }}>
                {[["📖", read, "독서", "권"],["🎨", works, "작품", "개"],["🎵", songs, "음악", "곡"],["🎬", movies, "영화", "편"]].map(([ic,v,lb,unit]) => (
                  <div key={lb} style={{
                    textAlign:"center",
                    background:"rgba(255,255,255,.25)",
                    borderRadius:8, padding: isMob?"8px 4px":"10px 6px",
                    border:`1px solid ${tc.border}30`,
                  }}>
                    <div style={{ fontSize: isMob?20:24, marginBottom:4 }}>{ic}</div>
                    <div style={{ fontFamily:"'Cinzel',serif", fontSize: isMob?15:18, color:"var(--g2)", fontWeight:700, lineHeight:1 }}>{v}</div>
                    <div style={{ fontSize: isMob?9:10, color:"var(--tx2)", marginTop:3 }}>{lb}</div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* ── 나머지 작가 ── */}
      {rest.length > 0 && (
        <>
          <div className="stitle" style={{ fontSize:t.fontSm }}>작가별 현황</div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,280px),1fr))", gap:`clamp(8px,2vw,16px)`, width:"100%" }}>
            {rest.map(({ au, done, read, seriesDone, works, songs, movies, allRanks, rk, totalMinutes }) => (
              <Card key={au.id} style={{ padding:t.cardPad, cursor:"pointer" }} onClick={() => onGo(au.id)} hoverGlow>
                <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:10 }}>
                  <AvatarEmblem avatar={au.avatar} rank={rk} size={isMob?40:48} />
                  <div style={{ minWidth:0 }}>
                    <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.fontLg, fontWeight:700 }}>{au.name}</div>
                    <div style={{ display:"flex", flexWrap:"wrap", gap:3, marginTop:4 }}>
                      {allRanks.map(r => (
                        <span key={r.title} style={{
                          background:`${r.color}22`, color:r.color,
                          border:`1px solid ${r.color}44`,
                          borderRadius:20, padding:"1px 7px",
                          fontSize: isMob?8:9, fontFamily:"'Cinzel',serif", whiteSpace:"nowrap",
                        }}>{r.icon} {r.title}</span>
                      ))}
                    </div>
                  </div>
                </div>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(4,1fr)", gap:6, borderTop:"1px solid var(--br)", paddingTop:8 }}>
                  {[["📖",`${read}권`,"독서"],["🎨",`${works}개`,"작품"],["🎵",`${songs}곡`,"음악"],["🎬",`${movies}편`,"영화"]].map(([ic,v,lb]) => (
                    <StatBox key={lb} ic={ic} v={v} lb={lb} small />
                  ))}
                </div>
                {totalMinutes > 0 && (
                  <div style={{ marginTop:8, paddingTop:8, borderTop:"1px solid var(--br)",
                    display:"flex", alignItems:"center", justifyContent:"space-between",
                    fontSize: isMob?9:10, color:"var(--tx3)" }}>
                    <span>🕐 도서관 이용시간</span>
                    <span style={{ fontFamily:"'Cinzel',serif", fontWeight:700, color:"var(--g2)" }}>{totalMinutes}분</span>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ─── READING COUNT ────────────────────────────────────────────────────────────
function ReadingCount({ authors, setAuthors, device, isAdmin = false, initialAuthorId = null }) {
  const t = tokens(device);
  const isTv = device === "tv";
  const isMob = device === "mobile";
  const [aid, setAid] = useState(initialAuthorId || authors[0]?.id);
  const [toast, setToast] = useState(null);
  const [em, setEm] = useState(null);
  const [sm, setSm] = useState(null);
  const [addMode, setAddMode] = useState(false);
  const [rankModal, setRankModal] = useState(null);
  const [form, setForm] = useState({ title:"", author:"", completed:false, currentPage:"", series:"", seriesOrder:"", seriesTotal:"" });
  const [searching, setSearching] = useState(false);
  const [editBook, setEditBook] = useState(null);   // 수정 중인 book 객체
  const [editForm, setEditForm] = useState({});
  const [editSearching, setEditSearching] = useState(false);
  const prev = useRef({});
  const au = authors.find(a => a.id === aid);
  const covers = useBookCovers(au?.books || []);
  if (!au) return null;

  const done = cntDone(au.books), read = cntRead(au.books), rk = getRank(done);
  const next = RANKS.find(r => r.min > done);
  const seriesList = [...new Set(au.books.filter(b => b.series).map(b => b.series))];

  function upd(bookId, pages) {
    setAuthors(prev2 => prev2.map(a => {
      if (a.id !== aid) return a;
      const books = a.books.map(b => {
        if (b.id !== bookId) return b;
        const np = Math.min(parseInt(pages) || 0, b.pages);
        return { ...b, readPages: np, completed: np >= b.pages };
      });
      const nd = cntDone(books), od = prev.current[a.id] || cntDone(a.books);
      [5,10,20,30,50].forEach(m => {
        if (od < m && nd >= m) setTimeout(() => setEm({ milestone:`완독 ${m}권`, rank: getRank(m) }), 300);
      });
      const ub = books.find(b => b.id === bookId);
      if (ub?.series && ub?.completed) {
        const si = SERIES_INFO.find(s => s.name === ub.series);
        const cs = books.filter(b => b.series === ub.series && b.completed).length;
        const ps = a.books.filter(b => b.series === ub.series && b.completed).length;
        if (si && cs === si.total && ps < si.total) setTimeout(() => setSm({ name: ub.series, count: si.total }), 600);
      }
      prev.current[a.id] = nd;
      return { ...a, books };
    }));
  }

  function addBook() {
    if (!form.title) return;
    setAuthors(prev2 => prev2.map(a => {
      if (a.id !== aid) return a;
      // seriesTotal이 있으면 SERIES_INFO에 추가 or 업데이트
      if (form.series && form.seriesTotal) {
        const si = SERIES_INFO.find(s => s.name === form.series);
        if (si) si.total = parseInt(form.seriesTotal);
        else SERIES_INFO.push({ name: form.series, total: parseInt(form.seriesTotal) });
      }
      return { ...a, books:[...a.books, {
        id: Date.now(), title: form.title, author: form.author || "",
        pages: 0, readPages: parseInt(form.currentPage) || 0,
        completed: form.completed,
        currentPage: parseInt(form.currentPage) || 0,
        series: form.series || null, seriesOrder: form.seriesOrder ? parseInt(form.seriesOrder) : null,
        seriesTotal: form.seriesTotal ? parseInt(form.seriesTotal) : null,
        date: new Date().toISOString().split("T")[0], note: "",
      }]};
    }));
    setForm({ title:"", author:"", completed:false, currentPage:"", series:"", seriesOrder:"", seriesTotal:"" }); setSearching(false);
    setAddMode(false);
  }

  function deleteBook(bookId) {
    if (!window.confirm("이 책을 삭제할까요?")) return;
    setAuthors(prev => prev.map(a => a.id !== aid ? a : {
      ...a, books: a.books.filter(b => b.id !== bookId)
    }));
  }

  function openEdit(book) {
    setEditBook(book);
    setEditForm({
      title: book.title || "",
      author: book.author || "",
      pages: String(book.pages || ""),
      readPages: String(book.readPages || ""),
      series: book.series || "",
      seriesOrder: book.seriesOrder ? String(book.seriesOrder) : "",
      seriesTotal: book.seriesTotal ? String(book.seriesTotal) : "",
      note: book.note || "",
    });
  }

  function saveEdit() {
    if (!editForm.title) return;
    setAuthors(prev => prev.map(a => a.id !== aid ? a : ({
      ...a, books: a.books.map(b => b.id !== editBook.id ? b : {
        ...b,
        title: editForm.title,
        author: editForm.author,
        pages: parseInt(editForm.pages) || b.pages,
        readPages: parseInt(editForm.readPages) || 0,
        completed: (parseInt(editForm.readPages)||0) >= (parseInt(editForm.pages)||b.pages),
        series: editForm.series || null,
        seriesOrder: editForm.seriesOrder ? parseInt(editForm.seriesOrder) : null,
        seriesTotal: editForm.seriesTotal ? parseInt(editForm.seriesTotal) : null,
        note: editForm.note,
      })
    })));
    setEditBook(null);
  }

  const [seriesModal, setSeriesModal] = useState(null);

  function openSeriesModal(s) {
    const sb = au.books.filter(b => b.series === s);
    const maxOrder = Math.max(...sb.map(b => b.seriesOrder || 0), 0);
    const total = sb.slice().reverse().find(b => b.seriesTotal)?.seriesTotal
      || SERIES_INFO.find(d => d.name === s)?.total || maxOrder;
    const review = sb.find(b => b.seriesReview)?.seriesReview || "";
    setSeriesModal({ name: s, current: maxOrder, total, coverUrl: covers[sb[0]?.title] || null, review, editingReview: false });
  }

  function saveSeriesProgress(name, newCurrent, review) {
    setAuthors(prev => prev.map(a => {
      if (a.id !== aid) return a;
      const sBooks = a.books.filter(b => b.series === name);
      const maxOrd = Math.max(...sBooks.map(b => b.seriesOrder || 0), 0);
      const books = a.books.map(b => {
        if (b.series !== name) return b;
        const updated = { ...b, seriesTotal: seriesModal.total };
        if (b.seriesOrder === maxOrd) updated.seriesOrder = newCurrent;
        // 시리즈 소감은 첫 번째 책에만 저장
        if (b.seriesOrder === Math.min(...sBooks.map(x=>x.seriesOrder||0))) {
          updated.seriesReview = review || "";
        }
        return updated;
      });
      return { ...a, books };
    }));
    setSeriesModal(null);
  }

  const inpStyle = { background:"var(--s3)", border:"1px solid var(--br)", color:"var(--tx)",
    padding:"0 14px", height: t.inputH, borderRadius:8, fontFamily:"'Noto Serif KR',serif",
    fontSize: t.inputFont, outline:"none", width:"100%", transition:"border-color .2s" };

  return (
    <div style={{ animation:"fadeIn .4s ease", width:"100%", maxWidth:"100%", boxSizing:"border-box" }}>
      <RankShowModal rank={rankModal} onClose={() => setRankModal(null)} />
      <Toast t={toast} onClose={() => setToast(null)} />
      <SeriesModal show={!!sm} series={sm} coverUrl={sm ? covers[au.books.find(b => b.series === sm?.name)?.title] : null} onClose={() => setSm(null)} />
      <EmblemModal show={!!em} name={au.name} milestone={em?.milestone} tk={t}
        onClose={() => setEm(null)} onSave={note => { setToast({ ...em?.rank, note }); setEm(null); }} />

      <AuthorSelector authors={authors} activeId={aid} onSelect={setAid} tk={t} />

      {/* 현황 카드 4종 */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(2,minmax(0,1fr))", gap:`clamp(8px,2vw,16px)`, marginBottom:t.gap * 1.5, width:"100%" }}>
        <Card style={{ padding:t.cardPad, background:"linear-gradient(135deg,rgba(201,168,76,.1),transparent)" }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>현재 칭호</div>
          <div style={{ fontSize: isTv?36:28, marginBottom:6 }}>{rk.icon}</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize: isTv?20:16, color:rk.color, fontWeight:700 }}>{rk.title}</div>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginTop:4 }}>{rk.desc}</div>
        </Card>
        {[
          [read, "읽은 책", "50p+", "var(--g2)"],
          [done, "완독", "권", "var(--t2)"],
          [[...new Set(au.books.filter(b=>b.series&&b.completed).map(b=>b.series))].length, "완주 시리즈", "개", "var(--p)"],
        ].map(([v,lb,unit,col]) => (
          <Card key={lb} style={{ padding:t.cardPad }}>
            <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>{lb}</div>
            <div style={{ fontFamily:"'Cinzel',serif", fontSize: t.statFontXl, color:col }}>{v}</div>
            <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>{unit}</div>
            {lb==="완독" && next && <div style={{ fontSize:t.fontXs, color:"var(--g)", marginTop:8 }}>다음 칭호까지 {next.min-done}권</div>}
          </Card>
        ))}
      </div>

      {/* 프로그레스 */}
      {next && (
        <div style={{ marginBottom: t.gap * 1.5 }}>
          <div style={{ display:"flex", justifyContent:"space-between", marginBottom:8 }}>
            <span style={{ fontSize:t.fontSm, color:"var(--tx2)" }}>{rk.icon} {rk.title} → {next.icon} {next.title}</span>
            <span style={{ fontFamily:"'Cinzel',serif", fontSize:t.fontSm, color:"var(--g2)" }}>{done}/{next.min}</span>
          </div>
          <ProgBar pct={done/next.min*100} height={isTv?12:10} />
        </div>
      )}

      {/* ── 도서관 이용 현황 ── */}
      {(() => {
        const visits = au.libraryVisits || [];
        if (visits.length === 0) return null;
        const totalMin = visits.reduce((s, v) => s + (v.totalMinutes || 0), 0);
        // 존별 집계
        const zoneMap = {};
        visits.forEach(v => (v.zones||[]).forEach(z => {
          zoneMap[z.zone] = (zoneMap[z.zone]||0) + (z.minutes||0);
        }));
        const zoneSorted = Object.entries(zoneMap).sort((a,b)=>b[1]-a[1]);
        const topZone = zoneSorted[0];
        const topZoneInfo = topZone ? LIBRARY_ZONES.find(z=>z.id===topZone[0]) : null;
        return (
          <div style={{ marginBottom: t.gap * 1.5, border:"1px solid rgba(79,195,176,.3)",
            borderRadius:t.radius, padding:t.cardPad,
            background:"linear-gradient(135deg,rgba(79,195,176,.06),transparent)" }}>
            <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.fontSm, fontWeight:700,
              color:"var(--t2)", marginBottom:12 }}>🕐 도서관 이용 현황</div>

            {/* 요약 3칸 */}
            <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:`clamp(6px,1.5vw,12px)`, marginBottom:14 }}>
              {[
                ["총 이용시간", totalMin+"분", "var(--t2)"],
                ["애용 존",     topZoneInfo ? topZoneInfo.icon+" "+topZoneInfo.id+"존" : "-", "var(--p)"],
              ].map(([lb,val,col]) => (
                <div key={lb} style={{ textAlign:"center", background:"rgba(79,195,176,.08)", borderRadius:10, padding:"10px 6px" }}>
                  <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:4 }}>{lb}</div>
                  <div style={{ fontFamily:"'Cinzel',serif", fontSize: isMob?13:15, fontWeight:700, color:col, lineHeight:1.3 }}>{val}</div>
                  {lb==="애용 존" && topZoneInfo && (
                    <div style={{ fontSize:9, color:"var(--tx3)", marginTop:3, lineHeight:1.3 }}>{topZoneInfo.name.replace(/^[A-J]존 /,"")}</div>
                  )}
                </div>
              ))}
            </div>

            {/* 존별 이용 막대 */}
            {zoneSorted.length > 0 && (
              <div style={{ marginBottom:14 }}>
                <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8, fontWeight:600 }}>존별 이용시간</div>
                <div style={{ display:"flex", flexDirection:"column", gap:6 }}>
                  {zoneSorted.map(([zid, min]) => {
                    const zi = LIBRARY_ZONES.find(z=>z.id===zid);
                    return (
                      <div key={zid} style={{ display:"flex", alignItems:"center", gap:8 }}>
                        <div style={{ width: isMob?90:110, fontSize: isMob?9:10, color:"var(--tx2)", flexShrink:0 }}>
                          {zi ? zi.icon+" "+zi.name.replace(/\s*\(.*\)/,"") : zid+"존"}
                        </div>
                        <div style={{ flex:1, background:"var(--br)", borderRadius:4, height:8, overflow:"hidden" }}>
                          <div style={{ height:"100%", background:"linear-gradient(90deg,var(--t),var(--t2))", borderRadius:4,
                            width:`${min/zoneSorted[0][1]*100}%`, transition:"width .4s ease" }} />
                        </div>
                        <div style={{ fontSize:t.fontXs, fontFamily:"'Cinzel',serif", color:"var(--t2)", fontWeight:600, flexShrink:0, minWidth:32, textAlign:"right" }}>{min}분</div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* 날짜별 방문 기록 */}
            <div style={{ borderTop:"1px solid rgba(79,195,176,.2)", paddingTop:10 }}>
              <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8, fontWeight:600 }}>방문 기록</div>
              <div style={{ display:"flex", flexDirection:"column", gap:6, maxHeight:180, overflowY:"auto" }}>
                {[...visits].sort((a,b)=>(b.period||"").localeCompare(a.period||"")).map(v => (
                  <div key={v.id} style={{ display:"flex", alignItems:"flex-start", gap:8,
                    padding:"8px 10px", background:"rgba(79,195,176,.05)", borderRadius:8,
                    border:"1px solid rgba(79,195,176,.15)" }}>
                    <div style={{ fontSize:t.fontXs, color:"var(--tx3)", flexShrink:0, minWidth:90, lineHeight:1.4 }}>{v.period || v.date || "-"}</div>
                    <div style={{ flex:1 }}>
                      <div style={{ display:"flex", flexWrap:"wrap", gap:3 }}>
                        {(v.zones||[]).map(z => {
                          const zi = LIBRARY_ZONES.find(x=>x.id===z.zone);
                          return (
                            <span key={z.zone} style={{ fontSize:9, background:"rgba(79,195,176,.15)",
                              color:"var(--t2)", borderRadius:6, padding:"2px 6px" }}>
                              {zi?zi.icon:""} {z.zone}존 {z.minutes}분
                            </span>
                          );
                        })}
                      </div>
                    </div>
                    <div style={{ fontSize:t.fontXs, fontFamily:"'Cinzel',serif", color:"var(--t2)", fontWeight:700, flexShrink:0 }}>{v.totalMinutes}분</div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ── 시리즈 진행 모달 ── */}
      {seriesModal && (() => {
        const { name, current, total, coverUrl } = seriesModal;
        const isOk = current >= total;
        const pct = total > 0 ? Math.min(current / total * 100, 100) : 0;
        return (
          <div style={{ position:"fixed", inset:0, zIndex:1000, background:"rgba(0,0,0,.75)",
            display:"flex", alignItems:"center", justifyContent:"center", padding:20 }}
            onClick={() => setSeriesModal(null)}>
            <div style={{ background:"var(--s)", border:`2px solid ${isOk?"var(--t)":"var(--g)"}`,
              borderRadius:20, padding:28, maxWidth:360, width:"100%",
              boxShadow:`0 8px 40px ${isOk?"rgba(79,195,176,.3)":"rgba(109,40,217,.25)"}`,
              animation:"emblemPop .3s ease" }}
              onClick={e => e.stopPropagation()}>
              <div style={{ display:"flex", alignItems:"center", gap:14, marginBottom:20 }}>
                <BC title={name} url={coverUrl} w={52} h={76} radius={8} />
                <div>
                  <div style={{ fontFamily:"'Cinzel',serif", fontSize:16, fontWeight:700, marginBottom:6 }}>{name}</div>
                  {isOk
                    ? <Badge variant="teal" tk={t}>🎉 시리즈 완주!</Badge>
                    : <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>완결 {total}권</div>}
                </div>
              </div>
              <div style={{ marginBottom:20 }}>
                <div style={{ display:"flex", justifyContent:"space-between", marginBottom:8 }}>
                  <span style={{ fontSize:t.fontSm, color:"var(--tx2)" }}>현재 진행</span>
                  <span style={{ fontFamily:"'Cinzel',serif", fontSize:t.fontSm, color: isOk?"var(--t2)":"var(--g2)" }}>{current} / {total}권</span>
                </div>
                <ProgBar pct={pct} height={10} teal={isOk} />
              </div>
              <div style={{ display:"flex", alignItems:"center", justifyContent:"center", gap:24, marginBottom:24 }}>
                <button
                  onClick={() => setSeriesModal(m => ({ ...m, current: Math.max(0, m.current - 1) }))}
                  style={{ width:56, height:56, borderRadius:"50%", border:"2px solid var(--br)",
                    background:"var(--s2)", color:"var(--tx)", fontSize:26, cursor:"pointer",
                    display:"flex", alignItems:"center", justifyContent:"center", transition:"all .15s" }}
                  onMouseEnter={e => e.currentTarget.style.borderColor="var(--g)"}
                  onMouseLeave={e => e.currentTarget.style.borderColor="var(--br)"}>−</button>
                <div style={{ textAlign:"center", minWidth:60 }}>
                  <div style={{ fontFamily:"'Cinzel',serif", fontSize:44, fontWeight:700,
                    color: isOk ? "var(--t2)" : "var(--g2)", lineHeight:1 }}>{current}</div>
                  <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginTop:4 }}>권</div>
                </div>
                <button
                  onClick={() => setSeriesModal(m => ({ ...m, current: Math.min(m.total, m.current + 1) }))}
                  style={{ width:56, height:56, borderRadius:"50%", border:"2px solid var(--br)",
                    background:"var(--s2)", color:"var(--tx)", fontSize:26, cursor:"pointer",
                    display:"flex", alignItems:"center", justifyContent:"center", transition:"all .15s" }}
                  onMouseEnter={e => e.currentTarget.style.borderColor="var(--g)"}
                  onMouseLeave={e => e.currentTarget.style.borderColor="var(--br)"}> + </button>
              </div>
              {/* 완주 시 소감 입력란 */}
              {isOk && (
                <div style={{ marginBottom:16 }}>
                  <div style={{ fontSize:t.fontXs, color:"var(--t2)", marginBottom:8, display:"flex", alignItems:"center", gap:6 }}>
                    🌟 완주 소감
                  </div>
                  <textarea
                    value={seriesModal.review}
                    onChange={e => setSeriesModal(m => ({ ...m, review: e.target.value }))}
                    rows={3}
                    placeholder="이 시리즈를 완주한 소감을 적어보세요..."
                    style={{ width:"100%", background:"var(--s2)", border:"1px solid var(--t)",
                      borderRadius:8, padding:"10px 12px", color:"var(--tx)",
                      fontFamily:"'Noto Serif KR',serif", fontSize:t.fontSm,
                      outline:"none", resize:"none", boxSizing:"border-box",
                      lineHeight:1.6 }} />
                </div>
              )}
              <div style={{ display:"flex", gap:10 }}>
                <Btn primary tk={t} style={{ flex:1, justifyContent:"center" }}
                  onClick={() => saveSeriesProgress(name, current, seriesModal.review)}>✓ 저장</Btn>
                <Btn tk={t} style={{ justifyContent:"center" }}
                  onClick={() => setSeriesModal(null)}>취소</Btn>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 시리즈 현황 */}
      {seriesList.length > 0 && (
        <>
          <div className="stitle" style={{ fontSize:t.fontSm }}>시리즈 현황</div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,180px),1fr))", gap:"clamp(8px,2vw,16px)", marginBottom:"1.5em", width:"100%" }}>
            {seriesList.map(s => {
              const sb = au.books.filter(b => b.series === s);
              const maxOrder = Math.max(...sb.map(b => b.seriesOrder || 0), 0);
              const seriesTotal = sb.slice().reverse().find(b => b.seriesTotal)?.seriesTotal
                || SERIES_INFO.find(d => d.name === s)?.total || null;
              const isOk = seriesTotal ? maxOrder >= seriesTotal : false;
              return (
                <Card key={s} className="touchable"
                  onClick={() => openSeriesModal(s)}
                  style={{ padding:t.cardPad, cursor:"pointer",
                    borderColor: isOk ? "var(--t)" : "var(--br)",
                    boxShadow: isOk ? "var(--gt)" : "none" }}>
                  <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:10 }}>
                    <BC title={sb[0]?.title} url={covers[sb[0]?.title]} w={isTv?44:36} h={isTv?64:52} radius={5} />
                    <div style={{ minWidth:0 }}>
                      <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.font,
                        color: isOk?"var(--t2)":"var(--tx)", marginBottom:4,
                        overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{s}</div>
                      {isOk
                        ? <Badge variant="teal" tk={t}>✓ 완주</Badge>
                        : <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>터치해서 진행 관리</div>}
                    </div>
                  </div>
                  <div style={{ fontSize:t.fontSm, color:"var(--tx3)", marginBottom:6 }}>
                    {maxOrder}{seriesTotal ? ` / ${seriesTotal}권` : "권 읽음"}
                  </div>
                  <ProgBar pct={seriesTotal ? Math.min(maxOrder/seriesTotal*100,100) : 50} height={6} teal={isOk} />
                  {isOk && (() => {
                    const review = sb.find(b => b.seriesReview)?.seriesReview;
                    return review ? (
                      <div style={{ marginTop:8, fontSize:t.fontXs, color:"var(--tx3)",
                        borderTop:"1px solid var(--br)", paddingTop:6,
                        fontStyle:"italic", lineHeight:1.5,
                        overflow:"hidden", display:"-webkit-box",
                        WebkitLineClamp:2, WebkitBoxOrient:"vertical" }}>
                        💬 {review}
                      </div>
                    ) : (
                      <div style={{ marginTop:8, fontSize:t.fontXs, color:"var(--t2)", opacity:.6 }}>
                        ✏️ 소감 남기기
                      </div>
                    );
                  })()}
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* 독서 목록 헤더 */}
      <div style={{ display:"flex", alignItems:"center", justifyContent:"space-between", marginBottom:t.gap }}>
        <div className="stitle" style={{ margin:0, flex:1, fontSize:t.fontSm }}>독서 기록</div>
        {isAdmin && <Btn primary tk={t} style={{whiteSpace:"nowrap"}} onClick={() => setAddMode(v => !v)}>{addMode ? "✕ 취소" : "+ 책/시리즈 추가"}</Btn>}
      </div>

      {/* 추가 폼 */}
      {addMode && (
        <Card style={{ marginBottom:t.gap * 1.5, borderColor:"var(--g)", padding:t.cardPad }}>
          <div style={{ display:"grid", gridTemplateColumns:"1fr", gap:12, marginBottom:12 }}>
            {/* 제목 + 자동검색 버튼 */}
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>책 제목 *</label>
              <div style={{ display:"flex", gap:8 }}>
                <input value={form.title} onChange={e => setForm({...form,title:e.target.value})}
                  placeholder="책 제목 입력" style={{ ...inpStyle, flex:1 }} />
                <button
                  onClick={async () => {
                    if (!form.title) return;
                    setSearching(true);
                    const info = await fetchBookInfo(form.title, form.author);
                    setForm(f => ({
                      ...f,
                      pages: info.pages ? String(info.pages) : f.pages,
                      author: (!f.author && info.author) ? info.author : f.author,
                    }));
                    setSearching(false);
                  }}
                  style={{ ...inpStyle, width:"auto", padding:"0 14px", flexShrink:0,
                    background: searching ? "rgba(124,58,237,.2)" : "rgba(124,58,237,.12)",
                    border:"1px solid var(--g)", color:"var(--g2)", cursor:"pointer",
                    fontFamily:"'Cinzel',serif", fontSize:t.fontXs, whiteSpace:"nowrap" }}>
                  {searching ? "검색중..." : "🔍 자동입력"}
                </button>
              </div>
            </div>
            {/* 저자명 */}
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>저자명</label>
              <input value={form.author} onChange={e => setForm({...form,author:e.target.value})}
                placeholder="예) 김초엽, J.K. 롤링" style={inpStyle} />
            </div>
            {/* 읽기 상태 */}
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:8, display:"block" }}>읽기 상태</label>
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8 }}>
                {[{v:false,label:"📖 읽는 중"},{v:true,label:"✅ 완독"}].map(({v,label}) => (
                  <button key={String(v)} onClick={() => setForm({...form, completed:v})}
                    style={{ padding:"10px 0", borderRadius:8, cursor:"pointer", fontSize:t.fontSm,
                      border: form.completed===v ? "2px solid var(--g)" : "1px solid var(--br)",
                      background: form.completed===v
                        ? (v ? "rgba(79,195,176,.15)" : "rgba(124,58,237,.15)")
                        : "var(--s2)",
                      color: form.completed===v ? (v?"var(--t2)":"var(--g2)") : "var(--tx3)",
                      fontWeight: form.completed===v ? 700 : 400,
                      transition:"all .15s" }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {/* 읽는 중이면 현재 페이지 */}
            {!form.completed && (
              <div>
                <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>현재 읽고 있는 페이지 (선택)</label>
                <input type="number" value={form.currentPage} onChange={e => setForm({...form,currentPage:e.target.value})}
                  placeholder="예) 120" style={inpStyle} />
              </div>
            )}
            {/* 시리즈명 */}
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>시리즈명 (선택)</label>
              <input value={form.series} onChange={e => setForm({...form,series:e.target.value})}
                placeholder="예) 해리포터" style={inpStyle} />
            </div>
            {/* 시리즈일 때만: 순서 + 완결 권수 */}
            {form.series && (
              <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                <div>
                  <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>시리즈 순서</label>
                  <input type="number" value={form.seriesOrder} onChange={e => setForm({...form,seriesOrder:e.target.value})}
                    placeholder="예) 1" style={inpStyle} />
                </div>
                <div>
                  <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>완결 권수 (총 몇 권?)</label>
                  <input type="number" value={form.seriesTotal} onChange={e => setForm({...form,seriesTotal:e.target.value})}
                    placeholder="예) 7" style={inpStyle} />
                </div>
              </div>
            )}
          </div>
          <Btn primary tk={t} onClick={addBook}>책 추가하기</Btn>
        </Card>
      )}

      {/* ── 수정 모달 ── */}
      {editBook && (
        <div style={{ position:"fixed", inset:0, zIndex:1000, background:"rgba(0,0,0,.7)",
          display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}
          onClick={() => setEditBook(null)}>
          <div style={{ background:"var(--s)", border:"1px solid var(--g)", borderRadius:16,
            padding:24, maxWidth:460, width:"100%", maxHeight:"85vh", overflowY:"auto",
            animation:"emblemPop .3s ease", boxShadow:"0 8px 40px rgba(109,40,217,.25)" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontFamily:"'Cinzel',serif", fontSize:15, fontWeight:700,
              marginBottom:16, color:"var(--g2)" }}>✏️ 책 정보 수정</div>
            <div style={{ display:"grid", gap:12, marginBottom:16 }}>
              {/* 제목 + 자동입력 */}
              <div>
                <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>책 제목</label>
                <div style={{ display:"flex", gap:8 }}>
                  <input value={editForm.title} onChange={e => setEditForm({...editForm, title:e.target.value})}
                    style={{ ...inpStyle, flex:1 }} />
                  <button onClick={async () => {
                    if (!editForm.title) return;
                    setEditSearching(true);
                    const info = await fetchBookInfo(editForm.title, editForm.author);
                    setEditForm(f => ({
                      ...f,
                      pages: info.pages ? String(info.pages) : f.pages,
                      author: (!f.author && info.author) ? info.author : f.author,
                    }));
                    setEditSearching(false);
                  }} style={{ ...inpStyle, width:"auto", padding:"0 12px", flexShrink:0,
                    background:"rgba(124,58,237,.12)", border:"1px solid var(--g)",
                    color:"var(--g2)", cursor:"pointer", fontSize:t.fontXs, whiteSpace:"nowrap" }}>
                    {editSearching ? "검색중..." : "🔍 자동입력"}
                  </button>
                </div>
              </div>
              {/* 저자 */}
              <div>
                <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>저자명</label>
                <input value={editForm.author} onChange={e => setEditForm({...editForm, author:e.target.value})} style={inpStyle} />
              </div>
              {/* 시리즈 */}
              <div>
                <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>시리즈명</label>
                <input value={editForm.series} onChange={e => setEditForm({...editForm, series:e.target.value})}
                  placeholder="없으면 비워두기" style={inpStyle} />
              </div>
              {editForm.series && (
                <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:12 }}>
                  <div>
                    <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>시리즈 순서</label>
                    <input type="number" value={editForm.seriesOrder} onChange={e => setEditForm({...editForm, seriesOrder:e.target.value})} style={inpStyle} />
                  </div>
                  <div>
                    <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>완결 권수</label>
                    <input type="number" value={editForm.seriesTotal} onChange={e => setEditForm({...editForm, seriesTotal:e.target.value})} style={inpStyle} />
                  </div>
                </div>
              )}
              {/* 메모 */}
              <div>
                <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>메모</label>
                <textarea value={editForm.note} onChange={e => setEditForm({...editForm, note:e.target.value})}
                  rows={3} placeholder="독서 메모..." style={{ ...inpStyle, height:"auto", resize:"vertical" }} />
              </div>
            </div>
            <div style={{ display:"flex", gap:8 }}>
              <Btn primary tk={t} style={{ flex:1, justifyContent:"center" }} onClick={saveEdit}>✓ 저장</Btn>
              <Btn tk={t} style={{ justifyContent:"center" }} onClick={() => setEditBook(null)}>취소</Btn>
            </div>
          </div>
        </div>
      )}

      {/* ── 읽는 중 섹션 ── */}
      {(() => {
        const reading = au.books.filter(b => !b.completed);
        const done = au.books.filter(b => b.completed);

        function BookCard({ book, showStatus }) {
          return (
            <Card style={{ padding:t.cardPad,
              borderColor: book.series ? "rgba(139,92,246,.35)" : book.completed ? "rgba(79,195,176,.4)" : "rgba(201,168,76,.4)" }}>
              <div style={{ display:"flex", gap: isTv?18:14, marginBottom:8 }}>
                <BC title={book.title} url={covers[book.title]} w={t.coverW} h={t.coverH} radius={6} />
                <div style={{ flex:1, minWidth:0 }}>
                  <div style={{ fontSize:t.font, fontWeight:600, marginBottom:4, overflow:"hidden",
                    textOverflow:"ellipsis", display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical", lineHeight:1.4 }}>
                    {book.title}
                  </div>
                  {book.author && <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:6 }}>✍️ {book.author}</div>}
                  <div style={{ display:"flex", gap:4, flexWrap:"wrap" }}>
                    {book.series && <Badge variant="purple" tk={t}>📚 {book.series} {book.seriesOrder}권</Badge>}
                    {book.completed
                      ? <Badge variant="teal" tk={t}>✅ 완독</Badge>
                      : <Badge variant="gold" tk={t}>📖 읽는 중</Badge>}
                  </div>
                  {/* 읽는 중: 현재 페이지 */}
                  {!book.completed && (
                    <div style={{ marginTop:8 }}>
                      {(book.currentPage || book.readPages)
                        ? <div style={{ fontSize:t.fontXs, color:"var(--g2)", marginBottom:4, fontWeight:600 }}>
                            📄 {book.currentPage || book.readPages}p 읽는 중
                          </div>
                        : null
                      }
                      <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                        <input type="number" defaultValue={book.currentPage || book.readPages || ""}
                          onBlur={e => {
                            const pg = parseInt(e.target.value) || 0;
                            setAuthors(prev => prev.map(a => a.id!==aid?a:({...a,
                              books:a.books.map(b => b.id!==book.id?b:{...b, currentPage:pg, readPages:pg})
                            })));
                          }}
                          placeholder="현재 페이지 입력"
                          style={{ ...inpStyle, flex:1, height:34, fontSize:t.fontXs, padding:"0 10px" }} />
                        <span style={{ fontSize:t.fontXs, color:"var(--tx3)", flexShrink:0 }}>p</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
              {book.note && <div style={{ fontSize:t.fontXs, color:"var(--tx3)", borderTop:"1px solid var(--br)", paddingTop:8, fontStyle:"italic" }}>💬 {book.note}</div>}
              {/* 읽는 중: 완독 전환 버튼 */}
              {!book.completed && (
                <div style={{ marginTop:10, paddingTop:10, borderTop:"1px solid var(--br)" }}>
                  <button onClick={() => setAuthors(prev => prev.map(a => a.id!==aid?a:({...a,
                    books:a.books.map(b => b.id!==book.id?b:{...b, completed:true, readPages:b.pages||b.currentPage||0})
                  })))}
                    style={{ width:"100%", padding:"10px 0", borderRadius:10,
                      border:"2px solid var(--t)",
                      background:"linear-gradient(135deg,rgba(79,195,176,.18),rgba(79,195,176,.06))",
                      color:"var(--t2)", cursor:"pointer",
                      fontSize:t.fontSm, fontFamily:"'Cinzel',serif", fontWeight:700,
                      letterSpacing:".05em", transition:"all .2s" }}
                    onMouseEnter={e => e.currentTarget.style.background="rgba(79,195,176,.3)"}
                    onMouseLeave={e => e.currentTarget.style.background="linear-gradient(135deg,rgba(79,195,176,.18),rgba(79,195,176,.06))"}>
                    ✅ 완독 완료!
                  </button>
                </div>
              )}
              {/* 완독: 읽는 중으로 되돌리기 */}
              {book.completed && isAdmin && (
                <div style={{ marginTop:8, paddingTop:8, borderTop:"1px solid var(--br)", display:"flex", gap:8 }}>
                  <button onClick={() => setAuthors(prev => prev.map(a => a.id!==aid?a:({...a,
                    books:a.books.map(b => b.id!==book.id?b:{...b, completed:false})
                  })))}
                    style={{ flex:1, padding:"6px 0", borderRadius:8, border:"1px solid rgba(201,168,76,.5)",
                      background:"rgba(201,168,76,.08)", color:"#b45309", cursor:"pointer",
                      fontSize:t.fontXs, fontFamily:"'Cinzel',serif" }}>📖 읽는 중으로</button>
                  <button onClick={() => openEdit(book)}
                    style={{ flex:1, padding:"6px 0", borderRadius:8, border:"1px solid var(--g)",
                      background:"rgba(124,58,237,.08)", color:"var(--g2)", cursor:"pointer",
                      fontSize:t.fontXs, fontFamily:"'Cinzel',serif" }}>✏️ 수정</button>
                  <button onClick={() => deleteBook(book.id)}
                    style={{ padding:"6px 10px", borderRadius:8, border:"1px solid rgba(239,68,68,.4)",
                      background:"rgba(239,68,68,.06)", color:"#ef4444", cursor:"pointer",
                      fontSize:t.fontXs, fontFamily:"'Cinzel',serif" }}>🗑</button>
                </div>
              )}
              {!book.completed && isAdmin && (
                <div style={{ display:"flex", gap:8, marginTop:4 }}>
                  <button onClick={() => openEdit(book)}
                    style={{ flex:1, padding:"6px 0", borderRadius:8, border:"1px solid var(--g)",
                      background:"rgba(124,58,237,.08)", color:"var(--g2)", cursor:"pointer",
                      fontSize:t.fontXs, fontFamily:"'Cinzel',serif" }}>✏️ 수정</button>
                  <button onClick={() => deleteBook(book.id)}
                    style={{ padding:"6px 10px", borderRadius:8, border:"1px solid rgba(239,68,68,.4)",
                      background:"rgba(239,68,68,.06)", color:"#ef4444", cursor:"pointer",
                      fontSize:t.fontXs, fontFamily:"'Cinzel',serif" }}>🗑</button>
                </div>
              )}
            </Card>
          );
        }

        return (
          <>
            {reading.length > 0 && (
              <>
                <div className="stitle" style={{ fontSize:t.fontSm }}>📖 읽는 중 ({reading.length})</div>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,260px),1fr))", gap:"clamp(8px,2vw,16px)", marginBottom:t.gap*2, width:"100%" }}>
                  {reading.map(book => <BookCard key={book.id} book={book} />)}
                </div>
              </>
            )}
            {done.length > 0 && (
              <>
                <div className="stitle" style={{ fontSize:t.fontSm }}>✅ 완독한 책 ({done.length})</div>
                <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,260px),1fr))", gap:"clamp(8px,2vw,16px)", width:"100%" }}>
                  {done.map(book => <BookCard key={book.id} book={book} />)}
                </div>
              </>
            )}
            {au.books.length === 0 && (
              <div style={{ textAlign:"center", color:"var(--tx3)", padding:"40px 0", fontSize:t.fontSm }}>
                아직 등록된 책이 없어요 📚
              </div>
            )}
          </>
        );
      })()}
    </div>
  );
}

// ─── MY BOOKS ─────────────────────────────────────────────────────────────────
function MyBooks({ authors, device }) {
  const t = tokens(device);
  const isTv = device === "tv";
  const isMob = device === "mobile";
  const [aid, setAid] = useState(authors[0]?.id);
  const [sel, setSel] = useState(null);
  const au = authors.find(a => a.id === aid);
  const covers = useBookCovers(au?.books || []);
  if (!au) return null;
  const list = au.books.filter(b => b.completed || b.readPages >= 50);

  return (
    <div style={{ animation:"fadeIn .4s ease", width:"100%", maxWidth:"100%", boxSizing:"border-box" }}>
      {sel && (
        <div style={{ position:"fixed", inset:0, zIndex:1000, background:"rgba(0,0,0,.84)",
          display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={() => setSel(null)}>
          <div style={{ background:"var(--s)", border:"1px solid var(--br)", boxShadow:"var(--gg)",
            borderRadius:16, padding: isTv?36:24, maxWidth:460, width:"100%", animation:"emblemPop .4s ease" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ display:"flex", gap:isTv?24:16, marginBottom:16 }}>
              <BC title={sel.title} url={covers[sel.title]} w={isTv?96:80} h={isTv?138:116} radius={8} />
              <div>
                <div style={{ fontFamily:"'Cinzel',serif", fontSize:isTv?18:15, fontWeight:700, marginBottom:8, lineHeight:1.4 }}>{sel.title}</div>
                {sel.series && <div style={{ fontSize:t.fontSm, color:"var(--p)", marginBottom:8 }}>📚 {sel.series} {sel.seriesOrder}권</div>}
                {sel.completed ? <Badge variant="teal" tk={t}>✓ 완독</Badge> : <Badge variant="gold" tk={t}>📖 읽는중</Badge>}
              </div>
            </div>
            <div style={{ fontSize:t.fontSm, color:"var(--tx3)", marginBottom:4 }}>📅 {sel.date}</div>
            <div style={{ fontSize:t.fontSm, color:"var(--tx2)", marginBottom:sel.note?12:0 }}>{sel.readPages}/{sel.pages} 페이지</div>
            {sel.note && <div style={{ background:"var(--s3)", borderRadius:8, padding:"10px 14px", fontSize:t.fontSm, color:"var(--tx2)", fontStyle:"italic", lineHeight:1.5, marginBottom:12 }}>💬 {sel.note}</div>}
            <Btn tk={t} style={{ width:"100%", justifyContent:"center" }} onClick={() => setSel(null)}>닫기</Btn>
          </div>
        </div>
      )}

      <AuthorSelector authors={authors} activeId={aid} onSelect={setAid} tk={t} />

      {/* 헤더 */}
      <div style={{ textAlign:"center", marginBottom: t.gap * 2,
        background:"linear-gradient(135deg,rgba(201,168,76,.05),transparent)",
        border:"1px solid var(--br)", borderRadius:t.radius, padding:`${t.cardPad * 1.5}px ${t.cardPad}px` }}>
        <div style={{ fontSize:isTv?56:44, marginBottom:10, animation:"float 3s ease infinite" }}>{au.avatar}</div>
        <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:t.fontXs, letterSpacing:".2em", color:"var(--tx3)", marginBottom:8 }}>
          {au.name} 작가의 독서 기록
        </div>
        <div style={{ fontFamily:"'Cinzel',serif", fontSize: isTv?30:24,
          background:"linear-gradient(135deg,var(--g),var(--g3),var(--g))",
          WebkitBackgroundClip:"text", WebkitTextFillColor:"transparent" }}>
          내가 만난 모든 도서 <span style={{ fontSize: isTv?38:32 }}>{list.length}</span>권
        </div>
        <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginTop:8 }}>표지를 터치하면 상세 정보를 볼 수 있어요 ✦</div>
      </div>

      {/* 갤러리 */}
      <div style={{ display:"grid", gridTemplateColumns:`repeat(auto-fill,minmax(${t.galMinW}px,1fr))`, gap:t.gap * 1.5 }}>
        {list.map(book => (
          <div key={book.id} className="gbk touchable" tabIndex={0} onClick={() => setSel(book)}
            onKeyDown={e => (e.key==="Enter"||e.key===" ") && setSel(book)}>
            <BC title={book.title} url={covers[book.title]} w="100%" h={t.galCoverH} radius={8} />
            <div style={{ marginTop:8, textAlign:"center" }}>
              <div style={{ fontSize:t.fontSm, fontWeight:600, color:"var(--tx)", overflow:"hidden", textOverflow:"ellipsis",
                display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical", lineHeight:1.4, marginBottom:4 }}>{book.title}</div>
              <div style={{ fontSize:t.fontXs, color: book.completed?"var(--t2)":"var(--g2)" }}>
                {book.completed ? "✓ 완독" : "📖 읽는중"}
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}


// ─── TMDB API (영화 포스터) ───────────────────────────────────────────────────
const TMDB_KEY = "8c5aff41233a6e56757362d789addad7"; // 공개 샘플키 - 실제키 필요시 교체
async function fetchMoviePoster(title) {
  try {
    const q = encodeURIComponent(title);
    // 한국어 검색 먼저
    const r1 = await fetch(`https://api.themoviedb.org/3/search/movie?api_key=${TMDB_KEY}&query=${q}&language=ko-KR`);
    const d1 = await r1.json();
    const p1 = d1.results?.[0]?.poster_path;
    if (p1) return `https://image.tmdb.org/t/p/w300${p1}`;
    // 영어 검색 폴백
    const r2 = await fetch(`https://api.themoviedb.org/3/search/movie?api_key=${TMDB_KEY}&query=${q}`);
    const d2 = await r2.json();
    const p2 = d2.results?.[0]?.poster_path;
    return p2 ? `https://image.tmdb.org/t/p/w300${p2}` : null;
  } catch { return null; }
}
function useMoviePosters(movies) {
  const [posters, setPosters] = useState({});
  const fetched = useRef(new Set());
  useEffect(() => {
    movies.forEach(m => {
      if (!fetched.current.has(m.title)) {
        fetched.current.add(m.title);
        fetchMoviePoster(m.title).then(url => { if (url) setPosters(p => ({ ...p, [m.title]: url })); });
      }
    });
  }, [movies]);
  return posters;
}

// ─── MOVIES TAB ───────────────────────────────────────────────────────────────
function MoviesTab({ authors, setAuthors, device, isAdmin = false }) {
  const t = tokens(device);
  const isTv = device === "tv";
  const isMob = device === "mobile";
  const [aid, setAid] = useState(authors[0]?.id);
  const [addMode, setAddMode] = useState(false);
  const [sel, setSel] = useState(null);
  const [form, setForm] = useState({ title:"", series:"", seriesOrder:"", note:"", watched:true });
  const au = authors.find(a => a.id === aid);
  const posters = useMoviePosters(au?.movies || []);
  if (!au) return null;

  const movies = au.movies || [];
  const watched = movies.filter(m => m.watched);
  const seriesList = [...new Set(movies.filter(m => m.series).map(m => m.series))];

  const inpStyle = { background:"var(--s3)", border:"1px solid var(--br)", color:"var(--tx)",
    padding:"0 14px", height:t.inputH, borderRadius:8, fontFamily:"'Noto Serif KR',serif",
    fontSize:t.inputFont, outline:"none", width:"100%", transition:"border-color .2s" };

  function addMovie() {
    if (!form.title) return;
    setAuthors(p => p.map(a => a.id !== aid ? a : { ...a,
      movies: [...(a.movies||[]), {
        id: Date.now(), title: form.title,
        series: form.series || null, seriesOrder: form.seriesOrder ? parseInt(form.seriesOrder) : null,
        watched: true, date: new Date().toISOString().split("T")[0], note: form.note,
      }]
    }));
    setForm({ title:"", series:"", seriesOrder:"", note:"", watched:true });
    setAddMode(false);
  }

  // 시리즈 완주 계산
  function getSeriesProgress(s) {
    const sm = movies.filter(m => m.series === s);
    const done = sm.filter(m => m.watched).length;
    return { total: sm.length, done };
  }

  return (
    <div style={{ animation:"fadeIn .4s ease", width:"100%", maxWidth:"100%", boxSizing:"border-box" }}>
      {/* 상세 모달 */}
      {sel && (
        <div style={{ position:"fixed", inset:0, zIndex:1000, background:"rgba(0,0,0,.88)",
          display:"flex", alignItems:"center", justifyContent:"center", padding:16 }} onClick={() => setSel(null)}>
          <div style={{ background:"var(--s)", border:"1px solid var(--br)", boxShadow:"var(--gg)",
            borderRadius:16, padding:isTv?36:24, maxWidth:460, width:"100%", animation:"emblemPop .4s ease" }}
            onClick={e => e.stopPropagation()}>
            <div style={{ display:"flex", gap:16, marginBottom:16 }}>
              <div style={{ width:isTv?96:80, height:isTv?138:116, borderRadius:8, overflow:"hidden", flexShrink:0,
                boxShadow:"4px 4px 14px rgba(0,0,0,.65)" }}>
                {posters[sel.title]
                  ? <img src={posters[sel.title]} alt={sel.title} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
                  : <div style={{ width:"100%", height:"100%", background:"var(--s3)", display:"flex", alignItems:"center",
                      justifyContent:"center", fontSize:32 }}>🎬</div>}
              </div>
              <div>
                <div style={{ fontFamily:"'Cinzel',serif", fontSize:isTv?18:15, fontWeight:700, marginBottom:8, lineHeight:1.4 }}>{sel.title}</div>
                {sel.series && <div style={{ fontSize:t.fontSm, color:"var(--p)", marginBottom:8 }}>🎬 {sel.series} {sel.seriesOrder}편</div>}
                <Badge variant="teal" tk={t}>✓ 시청 완료</Badge>
              </div>
            </div>
            <div style={{ fontSize:t.fontSm, color:"var(--tx3)", marginBottom:sel.note?8:0 }}>📅 {sel.date}</div>
            {sel.note && (
              <div style={{ background:"var(--s3)", borderRadius:8, padding:"10px 14px",
                fontSize:t.fontSm, color:"var(--tx2)", fontStyle:"italic", lineHeight:1.6, marginTop:8, marginBottom:12 }}>
                💬 {sel.note}
              </div>
            )}
            <Btn tk={t} style={{ width:"100%", marginTop:12 }} onClick={() => setSel(null)}>닫기</Btn>
          </div>
        </div>
      )}

      <AuthorSelector authors={authors} activeId={aid} onSelect={setAid} tk={t} />

      {/* 통계 */}
      <div className="stat-grid" style={{ marginBottom:"1.5em" }}>
        <Card style={{ padding:t.cardPad, background:"linear-gradient(135deg,rgba(139,92,246,.1),transparent)" }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>🎬 시청 완료</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:"#c4b5fd" }}>{watched.length}</div>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>편</div>
        </Card>
        <Card style={{ padding:t.cardPad }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>📚 시리즈</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:"var(--g2)" }}>{seriesList.length}</div>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>개</div>
        </Card>
        <Card style={{ padding:t.cardPad }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>✅ 완주 시리즈</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:"var(--t2)" }}>
            {seriesList.filter(s => { const p = getSeriesProgress(s); return p.done >= p.total && p.total > 0; }).length}
          </div>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>개</div>
        </Card>
      </div>

      {/* 시리즈 현황 */}
      {seriesList.length > 0 && (
        <>
          <div className="stitle" style={{ fontSize:t.fontSm }}>시리즈 현황</div>
          <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(min(100%,180px),1fr))", gap:"clamp(8px,2vw,16px)", marginBottom:"1.5em" }}>
            {seriesList.map(s => {
              const { total, done } = getSeriesProgress(s);
              const isOk = done >= total && total > 0;
              const firstMovie = movies.find(m => m.series === s);
              return (
                <Card key={s} style={{ padding:t.cardPad, borderColor:isOk?"var(--t)":"var(--br)", boxShadow:isOk?"var(--gt)":"none" }}>
                  <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:12 }}>
                    <div style={{ width:isTv?44:36, height:isTv?64:52, borderRadius:5, overflow:"hidden", flexShrink:0,
                      background:"var(--s3)", display:"flex", alignItems:"center", justifyContent:"center" }}>
                      {posters[firstMovie?.title]
                        ? <img src={posters[firstMovie.title]} alt={s} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
                        : <span style={{ fontSize:18 }}>🎬</span>}
                    </div>
                    <div>
                      <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.font, color:isOk?"var(--t2)":"var(--tx)" }}>{s}</div>
                      {isOk && <Badge variant="teal" tk={t}>✓ 완주</Badge>}
                    </div>
                  </div>
                  <div style={{ fontSize:t.fontSm, color:"var(--tx3)", marginBottom:6 }}>{done}/{total}편</div>
                  <ProgBar pct={done/Math.max(total,1)*100} height={6} teal={isOk} />
                </Card>
              );
            })}
          </div>
        </>
      )}

      {/* 영화 추가 버튼 */}
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:t.gap }}>
        <div className="stitle" style={{ margin:0, flex:1, fontSize:t.fontSm }}>🎬 영화 기록</div>
        {isAdmin && <Btn primary tk={t} onClick={() => setAddMode(v=>!v)}>{addMode?"✕ 취소":"+ 영화 추가"}</Btn>}
      </div>

      {/* 추가 폼 */}
      {addMode && isAdmin && (
        <Card style={{ marginBottom:t.gap*1.5, borderColor:"var(--p)", padding:t.cardPad }}>
          <div style={{ display:"grid", gridTemplateColumns:isMob?"1fr":"1fr 1fr", gap:12, marginBottom:12 }}>
            <div style={{ gridColumn:isMob?"auto":"span 2" }}>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>영화 제목 * (저장 시 포스터 자동 검색)</label>
              <input value={form.title} onChange={e => setForm({...form,title:e.target.value})} placeholder="영화 제목" style={inpStyle} />
            </div>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>시리즈명</label>
              <input value={form.series} onChange={e => setForm({...form,series:e.target.value})} placeholder="어벤져스" style={inpStyle} />
            </div>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>시리즈 순서</label>
              <input type="number" value={form.seriesOrder} onChange={e => setForm({...form,seriesOrder:e.target.value})} placeholder="1" style={inpStyle} />
            </div>
            <div style={{ gridColumn:isMob?"auto":"span 2" }}>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>한줄 소감</label>
              <textarea value={form.note} onChange={e => setForm({...form,note:e.target.value})} rows={3}
                placeholder="이 영화를 보고 느낀 점..."
                style={{ ...inpStyle, height:"auto", padding:"12px 14px", resize:"none" }} />
            </div>
          </div>
          <Btn primary tk={t} onClick={addMovie}>영화 추가하기</Btn>
        </Card>
      )}

      {/* 영화 갤러리 */}
      <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(clamp(80px,18vw,130px),1fr))", gap:"clamp(8px,2vw,20px)" }}>
        {watched.map(movie => (
          <div key={movie.id} className="gbk touchable" tabIndex={0} onClick={() => setSel(movie)}
            onKeyDown={e => (e.key==="Enter"||e.key===" ") && setSel(movie)}>
            <div style={{ height:isTv?180:isMob?120:150, borderRadius:8, overflow:"hidden",
              background:"var(--s3)", boxShadow:"4px 4px 14px rgba(0,0,0,.65)",
              display:"flex", alignItems:"center", justifyContent:"center" }}>
              {posters[movie.title]
                ? <img src={posters[movie.title]} alt={movie.title} style={{ width:"100%", height:"100%", objectFit:"cover" }} />
                : <span style={{ fontSize:36 }}>🎬</span>}
            </div>
            <div style={{ marginTop:8, textAlign:"center" }}>
              <div style={{ fontSize:t.fontSm, fontWeight:600, color:"var(--tx)", overflow:"hidden",
                textOverflow:"ellipsis", display:"-webkit-box", WebkitLineClamp:2, WebkitBoxOrient:"vertical",
                lineHeight:1.4, marginBottom:4 }}>{movie.title}</div>
              {movie.series && <div style={{ fontSize:t.fontXs, color:"var(--p)" }}>🎬 {movie.series}</div>}
              {movie.note && <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginTop:2,
                overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>💬 {movie.note.slice(0,20)}{movie.note.length>20?"...":""}</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ─── WORKS COUNT ──────────────────────────────────────────────────────────────
function WorksCount({ authors, setAuthors, device, isAdmin = false }) {
  const t = tokens(device);
  const isTv = device === "tv";
  const isMob = device === "mobile";
  const [aid, setAid] = useState(authors[0]?.id);
  const [addMode, setAddMode] = useState(false);
  const [form, setForm] = useState({ type:"그리기", title:"", note:"" });
  const au = authors.find(a => a.id === aid);

  // Firebase 작품 데이터 연동
  const { worksMap, fbLoading } = useFirebaseWorks();
  const fbWorks = worksMap[au?.name] || [];
  // 로컬 works + Firebase works 합치기 (중복 제거: title+date 기준)
  const allWorks = au ? [
    ...au.works,
    ...fbWorks.filter(fw => !au.works.some(lw => lw.title === fw.title && lw.date === fw.date))
  ] : [];

  if (!au) return null;

  const byType = { "그리기":allWorks.filter(w=>w.type==="그리기"), "만들기":allWorks.filter(w=>w.type==="만들기"), "글쓰기":allWorks.filter(w=>w.type==="글쓰기") };
  const tc = { "그리기":"var(--g)", "만들기":"var(--t2)", "글쓰기":"#c4b5fd" };
  const ti = { "그리기":"🖌️", "만들기":"🔨", "글쓰기":"✏️" };

  const inpStyle = { background:"var(--s3)", border:"1px solid var(--br)", color:"var(--tx)",
    padding:"0 14px", height:t.inputH, borderRadius:8, fontFamily:"'Noto Serif KR',serif",
    fontSize:t.inputFont, outline:"none", width:"100%", transition:"border-color .2s" };

  function addWork() {
    if (!form.title) return;
    setAuthors(p => p.map(a => a.id !== aid ? a : { ...a, works:[...a.works,{ id:Date.now(), type:form.type, title:form.title, date:nowStr(), note:form.note }] }));
    setForm({ type:"그리기", title:"", note:"" });
    setAddMode(false);
  }

  return (
    <div style={{ animation:"fadeIn .4s ease", width:"100%", maxWidth:"100%", boxSizing:"border-box" }}>
      <AuthorSelector authors={authors} activeId={aid} onSelect={setAid} tk={t} />

      {/* Firebase 로딩 상태 표시 */}
      {fbLoading && (
        <div style={{ background:"rgba(139,92,246,.08)", border:"1px solid rgba(139,92,246,.2)",
          borderRadius:8, padding:"10px 16px", marginBottom:t.gap,
          fontSize:t.fontSm, color:"var(--tx2)", display:"flex", alignItems:"center", gap:8 }}>
          <span style={{ animation:"float 1s ease infinite" }}>🔥</span>
          작품 관리 앱에서 데이터 불러오는 중...
        </div>
      )}
      {!fbLoading && (
        <div style={{ background:"rgba(79,195,176,.07)", border:"1px solid rgba(79,195,176,.25)",
          borderRadius:8, padding:"10px 16px", marginBottom:t.gap,
          fontSize:t.fontSm, color:"var(--t2)", display:"flex", alignItems:"center", gap:8 }}>
          ✅ WMS 연동 · 기록은 키오스크/편집자 화면에서 자동 반영
        </div>
      )}

      <div style={{ display:"grid", gridTemplateColumns:`repeat(auto-fit,minmax(${isTv?180:150}px,1fr))`, gap:t.gap, marginBottom:t.gap * 1.5 }}>
        <Card style={{ padding:t.cardPad, background:"linear-gradient(135deg,rgba(201,168,76,.08),transparent)" }}>
          <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>총 완성 작품</div>
          <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:"var(--g2)" }}>{fbLoading ? "..." : allWorks.length}</div>
        </Card>
        {Object.entries(byType).map(([type, works]) => (
          <Card key={type} style={{ padding:t.cardPad }}>
            <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:8 }}>{ti[type]} {type}</div>
            <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.statFontXl, color:tc[type] }}>{works.length}</div>
          </Card>
        ))}
      </div>

      <div style={{ display:"flex", justifyContent:"flex-end", marginBottom:t.gap }}>
        {isAdmin && <Btn primary tk={t} onClick={() => setAddMode(!addMode)}>{addMode ? "취소" : "+ 작품 추가"}</Btn>}
      </div>

      {addMode && (
        <Card style={{ marginBottom:t.gap * 1.5, borderColor:"var(--g)", padding:t.cardPad }}>
          <div style={{ display:"grid", gridTemplateColumns: isMob?"1fr":"160px 1fr", gap:12, marginBottom:12 }}>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>종류</label>
              <select value={form.type} onChange={e => setForm({...form,type:e.target.value})}
                style={{ ...inpStyle, cursor:"pointer" }}>
                <option>그리기</option><option>만들기</option><option>글쓰기</option>
              </select>
            </div>
            <div>
              <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>작품 제목 *</label>
              <input value={form.title} onChange={e => setForm({...form,title:e.target.value})} placeholder="작품 제목" style={inpStyle} />
            </div>
          </div>
          <div style={{ marginBottom:12 }}>
            <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>감상 메모 ({nowStr()})</label>
            <textarea value={form.note} onChange={e => setForm({...form,note:e.target.value})} rows={isTv?4:3}
              placeholder="이 작품을 만들면서 느꼈던 점..."
              style={{ ...inpStyle, height:"auto", padding:"12px 14px", resize:"none" }} />
          </div>
          <Btn primary tk={t} onClick={addWork}>등록하기</Btn>
        </Card>
      )}

      {Object.entries(byType).map(([type, works]) => works.length > 0 && (
        <div key={type} style={{ marginBottom:t.gap * 2 }}>
          <div className="stitle" style={{ fontSize:t.fontSm }}>{ti[type]} {type} ({works.length}개)</div>
          <div style={{ display:"grid", gridTemplateColumns:`repeat(auto-fill,minmax(${isTv?320:240}px,1fr))`, gap:t.gap }}>
            {works.map(w => (
              <Card key={w.id} style={{ padding:t.cardPad, borderLeft:`4px solid ${tc[type]}` }}>
                <div style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", marginBottom:8 }}>
                  <div style={{ fontWeight:600, fontSize:t.font, flex:1, marginRight:8 }}>{w.title}</div>
                  <span style={{ background:`${tc[type]}22`, color:tc[type], border:`1px solid ${tc[type]}44`,
                    borderRadius:20, padding:"3px 10px", fontSize:t.fontXs, fontFamily:"'Cinzel',serif", whiteSpace:"nowrap" }}>
                    {ti[type]} {w.type}
                  </span>
                </div>
                <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:w.note?8:0, fontFamily:"'Cinzel',serif" }}>📅 {w.date}</div>
                {w.note && <div style={{ background:"var(--s3)", borderRadius:6, padding:"10px 14px",
                  fontSize:t.fontSm, color:"var(--tx2)", fontStyle:"italic", lineHeight:1.6 }}>💬 {w.note}</div>}
              </Card>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── 관리자 로그인 모달 ──────────────────────────────────────────────────────
function LoginModal({ show, onClose, onLogin, device }) {
  const t = tokens(device);
  const [pw, setPw] = useState("");
  const [err, setErr] = useState(false);
  if (!show) return null;

  function tryLogin() {
    if (pw === "scl20231107!") {
      onLogin();
      setPw("");
      setErr(false);
    } else {
      setErr(true);
      setPw("");
    }
  }

  return (
    <div style={{ position:"fixed", inset:0, zIndex:4000, background:"rgba(0,0,0,.82)",
      display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
      <div style={{ background:"var(--s)", border:"1px solid var(--g)", boxShadow:"var(--gg)",
        borderRadius:t.radius, padding:t.cardPad, width:"100%", maxWidth:380,
        animation:"emblemPop .4s ease", textAlign:"center" }}>
        <div style={{ fontSize:48, marginBottom:12 }}>🔐</div>
        <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize:t.fontSm,
          letterSpacing:".15em", color:"var(--g2)", marginBottom:8 }}>ADMIN LOGIN</div>
        <div style={{ fontSize:t.fontSm, color:"var(--tx2)", marginBottom:24 }}>
          관리자 비밀번호를 입력하세요
        </div>
        <input type="password" value={pw}
          onChange={e => { setPw(e.target.value); setErr(false); }}
          onKeyDown={e => e.key === "Enter" && tryLogin()}
          placeholder="비밀번호 입력"
          style={{ background:"var(--s3)", border:`1px solid ${err?"#f43f5e":"var(--br)"}`,
            color:"var(--tx)", padding:"0 14px", height:t.inputH, borderRadius:8,
            fontFamily:"'Noto Serif KR',serif", fontSize:t.inputFont,
            outline:"none", width:"100%", marginBottom:err?8:20,
            textAlign:"center", letterSpacing:".2em", transition:"border-color .2s" }} />
        {err && <div style={{ color:"#f43f5e", fontSize:t.fontXs, marginBottom:16 }}>
          ❌ 비밀번호가 틀렸어요
        </div>}
        <div style={{ display:"flex", gap:10 }}>
          <Btn primary tk={t} style={{ flex:1 }} onClick={tryLogin}>로그인</Btn>
          <Btn tk={t} onClick={() => { onClose(); setPw(""); setErr(false); }}>취소</Btn>
        </div>
      </div>
    </div>
  );
}

// ─── 작가 관리 모달 ───────────────────────────────────────────────────────────
const AVATARS = ["🧙‍♂️","🧝‍♀️","🧑‍🎨","🧑‍💻","👩‍🎤","🧑‍🏫","👨‍🎨","👩‍💻","🧑‍🔬","👩‍🏫","🧙‍♀️","🧝‍♂️","🦸","🦹","🧚","🧜","🧛","🧟"];

function AuthorManagerModal({ show, authors, onClose, onAdd, onDelete, device }) {
  const t = tokens(device);
  const isTv = device === "tv";
  const [form, setForm] = useState({ name:"", avatar:"🧙‍♂️" });
  const [confirmDelete, setConfirmDelete] = useState(null);

  if (!show) return null;

  const inpStyle = {
    background:"var(--s3)", border:"1px solid var(--br)", color:"var(--tx)",
    padding:"0 14px", height:t.inputH, borderRadius:8,
    fontFamily:"'Noto Serif KR',serif", fontSize:t.inputFont,
    outline:"none", width:"100%", transition:"border-color .2s"
  };

  function handleAdd() {
    if (!form.name.trim()) return;
    onAdd({ name: form.name.trim(), avatar: form.avatar });
    setForm({ name:"", avatar:"🧙‍♂️" });
  }

  return (
    <div style={{ position:"fixed", inset:0, zIndex:3000, background:"rgba(0,0,0,.82)",
      display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}>
      <div style={{ background:"var(--s)", border:"1px solid var(--g)", boxShadow:"var(--gg)",
        borderRadius:t.radius, padding:t.cardPad, width:"100%", maxWidth:520,
        maxHeight:"90vh", overflowY:"auto", animation:"emblemPop .4s ease" }}>

        {/* 헤더 */}
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:24 }}>
          <div className="stitle" style={{ margin:0, flex:1, fontSize:t.fontSm }}>✍️ 작가 관리</div>
          <button onClick={onClose} style={{ background:"none", border:"none", color:"var(--tx2)",
            fontSize:22, cursor:"pointer", padding:"4px 8px", lineHeight:1 }}>✕</button>
        </div>

        {/* 작가 추가 폼 */}
        <div style={{ background:"var(--s2)", border:"1px solid var(--br)", borderRadius:t.radius,
          padding:t.cardPad, marginBottom:24 }}>
          <div style={{ fontSize:t.fontSm, color:"var(--g2)", fontFamily:"'Cinzel',serif",
            marginBottom:16, letterSpacing:".05em" }}>➕ 새 작가 추가</div>

          {/* 아바타 선택 */}
          <div style={{ marginBottom:14 }}>
            <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:8, display:"block" }}>아바타 선택</label>
            <div style={{ display:"flex", flexWrap:"wrap", gap:8 }}>
              {AVATARS.map(av => (
                <button key={av} onClick={() => setForm(f => ({ ...f, avatar:av }))}
                  style={{ fontSize: isTv?28:22, background: form.avatar===av?"rgba(201,168,76,.25)":"var(--s3)",
                    border: form.avatar===av?"2px solid var(--g)":"2px solid transparent",
                    borderRadius:8, padding:"6px 8px", cursor:"pointer",
                    transition:"all .15s" }}>
                  {av}
                </button>
              ))}
            </div>
          </div>

          {/* 이름 입력 */}
          <div style={{ marginBottom:14 }}>
            <label style={{ fontSize:t.fontXs, color:"var(--tx2)", marginBottom:6, display:"block" }}>작가 이름 *</label>
            <input value={form.name} onChange={e => setForm(f => ({ ...f, name:e.target.value }))}
              placeholder="이름 입력" style={inpStyle}
              onKeyDown={e => e.key==="Enter" && handleAdd()} />
          </div>

          {/* 미리보기 */}
          {form.name.trim() && (
            <div style={{ display:"flex", alignItems:"center", gap:12, marginBottom:14,
              background:"var(--s3)", borderRadius:8, padding:"10px 14px" }}>
              <span style={{ fontSize:isTv?32:26 }}>{form.avatar}</span>
              <div>
                <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.font, fontWeight:700 }}>{form.name}</div>
                <div style={{ fontSize:t.fontXs, color:"var(--tx3)" }}>수련생 · 독서 0권</div>
              </div>
            </div>
          )}

          <Btn primary tk={t} onClick={handleAdd} style={{ width:"100%", justifyContent:"center" }}>
            작가 추가하기
          </Btn>
        </div>

        {/* 기존 작가 목록 */}
        <div>
          <div style={{ fontSize:t.fontSm, color:"var(--g2)", fontFamily:"'Cinzel',serif",
            marginBottom:12, letterSpacing:".05em" }}>📋 등록된 작가 ({authors.length}명)</div>
          <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
            {authors.map(au => {
              const done = cntDone(au.books), rk = getRank(done);
              return (
                <div key={au.id} style={{ display:"flex", alignItems:"center", gap:14,
                  background:"var(--s2)", border:"1px solid var(--br)", borderRadius:10,
                  padding:"12px 16px" }}>
                  <span style={{ fontSize:isTv?32:26, flexShrink:0 }}>{au.avatar}</span>
                  <div style={{ flex:1, minWidth:0 }}>
                    <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.font, fontWeight:700 }}>{au.name}</div>
                    <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginTop:2 }}>
                      {rk.icon} {rk.title} · 완독 {done}권 · 작품 {au.works.length}점
                    </div>
                  </div>
                  {confirmDelete === au.id ? (
                    <div style={{ display:"flex", gap:8, flexShrink:0 }}>
                      <button onClick={() => { onDelete(au.id); setConfirmDelete(null); }}
                        style={{ background:"rgba(244,63,94,.2)", border:"1px solid rgba(244,63,94,.5)",
                          color:"#f43f5e", borderRadius:6, padding:"6px 12px",
                          cursor:"pointer", fontSize:t.fontXs, fontFamily:"'Cinzel',serif" }}>
                        삭제 확인
                      </button>
                      <button onClick={() => setConfirmDelete(null)}
                        style={{ background:"var(--s3)", border:"1px solid var(--br)",
                          color:"var(--tx2)", borderRadius:6, padding:"6px 12px",
                          cursor:"pointer", fontSize:t.fontXs }}>
                        취소
                      </button>
                    </div>
                  ) : (
                    <button onClick={() => setConfirmDelete(au.id)}
                      style={{ background:"none", border:"1px solid rgba(244,63,94,.3)",
                        color:"rgba(244,63,94,.6)", borderRadius:6, padding:"6px 12px",
                        cursor:"pointer", fontSize:t.fontXs, flexShrink:0,
                        transition:"all .2s" }}
                      onMouseEnter={e => { e.currentTarget.style.borderColor="rgba(244,63,94,.8)"; e.currentTarget.style.color="#f43f5e"; }}
                      onMouseLeave={e => { e.currentTarget.style.borderColor="rgba(244,63,94,.3)"; e.currentTarget.style.color="rgba(244,63,94,.6)"; }}>
                      🗑️ 삭제
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <Btn tk={t} style={{ width:"100%", justifyContent:"center", marginTop:20 }} onClick={onClose}>
          닫기
        </Btn>
      </div>
    </div>
  );
}

// ─── BULK IMPORT MODAL ───────────────────────────────────────────────────────
function BulkImportModal({ show, onClose, authors, setAuthors, device, onImportDone }) {
  const t = tokens(device);
  const [status, setStatus] = useState("idle"); // idle | parsing | done | error
  const [preview, setPreview] = useState(null); // { books, movies, songs }
  const [msg, setMsg] = useState("");

  if (!show) return null;

  function parseExcel(file) {
    setStatus("parsing");
    const reader = new FileReader();
    reader.onload = e => {
      try {
        // SheetJS (xlsx) via CDN은 사용 불가 → 직접 파싱 (CSV fallback)
        // 실제로는 앱 번들에 xlsx 라이브러리가 있어야 함
        // 여기서는 import('xlsx')로 동적 로드
        // xlsx CDN 로드
        const loadXlsx = () => new Promise((resolve, reject) => {
          if (window.XLSX) { resolve(window.XLSX); return; }
          const s = document.createElement("script");
          s.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
          s.onload = () => resolve(window.XLSX);
          s.onerror = reject;
          document.head.appendChild(s);
        });
        loadXlsx().then(XLSX => {
          const data = new Uint8Array(e.target.result);
          const wb = XLSX.read(data, { type:"array" });

          const result = { books:[], movies:[], songs:[], visits:[] };

          // 📖 책 시트
          const ws1 = wb.Sheets["📖 책"];
          if (ws1) {
            const rows = XLSX.utils.sheet_to_json(ws1, { header:1, defval:"" });
            rows.slice(3).forEach(r => { // 4번째 행부터 데이터
              if (!r[0] || !r[1]) return;
              result.books.push({
                authorName: String(r[0]).trim(),
                title: String(r[1]).trim(),
                author: String(r[2]||"").trim(),
                pages: parseInt(r[3]) || 100,
                readPages: parseInt(r[4]) || 0,
                completed: String(r[5]).trim().toUpperCase() === "O",
                series: String(r[6]||"").trim() || null,
                seriesOrder: parseInt(r[7]) || null,
              });
            });
          }

          // 🎬 영화 시트
          const ws2 = wb.Sheets["🎬 영화"];
          if (ws2) {
            const rows = XLSX.utils.sheet_to_json(ws2, { header:1, defval:"" });
            rows.slice(3).forEach(r => {
              if (!r[0] || !r[1]) return;
              result.movies.push({
                authorName: String(r[0]).trim(),
                title: String(r[1]).trim(),
                watched: String(r[2]).trim().toUpperCase() === "O",
                series: String(r[3]||"").trim() || null,
                seriesOrder: parseInt(r[4]) || null,
                note: String(r[5]||"").trim(),
              });
            });
          }

          // 🎵 음악 시트
          const ws3 = wb.Sheets["🎵 음악"];
          if (ws3) {
            const rows = XLSX.utils.sheet_to_json(ws3, { header:1, defval:"" });
            rows.slice(3).forEach(r => {
              if (!r[0] || !r[1]) return;
              result.songs.push({
                authorName: String(r[0]).trim(),
                title: String(r[1]).trim(),
                artist: String(r[2]||"").trim(),
                genre: String(r[3]||"팝").trim(),
                date: String(r[4]||"").trim(),
                note: String(r[5]||"").trim(),
              });
            });
          }

          // 🕐 도서관 이용 시트
          // 구조: 1행=헤더, 2행=기간(B2=시작,C2=종료), 3행=안내, 4행~=데이터
          // 데이터 열: 작가이름 / 총이용시간 / #1~#9존 이용시간(분)
          const ws4 = wb.Sheets["🕐 도서관 이용"];
          if (ws4) {
            const rows = XLSX.utils.sheet_to_json(ws4, { header:1, defval:"" });
            // 기간 읽기 (2행: B=시작일, C=종료일)
            const periodRow = rows[1] || [];
            const periodStart = String(periodRow[1]||"").trim();
            const periodEnd   = String(periodRow[2]||"").trim();
            const period = (periodStart && periodEnd) ? `${periodStart}~${periodEnd}` : (periodStart||periodEnd||"");
            // 4행(index 3)부터 데이터
            rows.slice(3).forEach(r => {
              if (!r[0] || !r[1]) return;
              const authorName = String(r[0]).trim();
              const totalMinutes = parseInt(r[1]) || 0;
              const zoneIds = ["1","2","3","4","5","6","7","8","9","10","11"];
              const zones = zoneIds.map((id,i) => ({ zone:id, minutes: parseInt(r[2+i])||0 })).filter(z=>z.minutes>0);
              result.visits.push({ authorName, period, totalMinutes, zones });
            });
          }

          setPreview(result);
          setStatus("done");
          setMsg(`📖 책 ${result.books.length}개  🎬 영화 ${result.movies.length}개  🎵 음악 ${result.songs.length}개  🕐 도서관 이용 ${result.visits.length}개 발견`);
        }).catch(() => {
          setStatus("error");
          setMsg("xlsx 라이브러리를 불러올 수 없습니다. 패키지 설치를 확인하세요.");
        });
      } catch(err) {
        setStatus("error");
        setMsg("파일 파싱 오류: " + err.message);
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function doImport() {
    if (!preview) return;
    const { books, movies, songs, visits } = preview;
    setAuthors(prev => {
      let next = [...prev];
      books.forEach(b => {
        const idx = next.findIndex(a => a.name === b.authorName);
        if (idx < 0) return;
        const dup = next[idx].books.some(x => x.title === b.title);
        if (dup) return;
        next[idx] = { ...next[idx], books: [...next[idx].books, {
          id: Date.now() + Math.random(),
          title:b.title, author:b.author, pages:b.pages,
          readPages:b.readPages, completed:b.completed,
          series:b.series, seriesOrder:b.seriesOrder,
          date: new Date().toISOString().split("T")[0], note:"",
        }]};
      });
      movies.forEach(mv => {
        const idx = next.findIndex(a => a.name === mv.authorName);
        if (idx < 0) return;
        const dup = next[idx].movies.some(x => x.title === mv.title);
        if (dup) return;
        next[idx] = { ...next[idx], movies: [...next[idx].movies, {
          id: Date.now() + Math.random(),
          title:mv.title, watched:mv.watched,
          series:mv.series, seriesOrder:mv.seriesOrder,
          date: new Date().toISOString().split("T")[0], note:mv.note,
        }]};
      });
      songs.forEach(s => {
        const idx = next.findIndex(a => a.name === s.authorName);
        if (idx < 0) return;
        const dup = next[idx].songs.some(x => x.title === s.title);
        if (dup) return;
        next[idx] = { ...next[idx], songs: [...next[idx].songs, {
          id: Date.now() + Math.random(),
          title:s.title, artist:s.artist, genre:s.genre,
          date: s.date || new Date().toISOString().split("T")[0], note:s.note,
        }]};
      });
      // 🕐 도서관 이용 저장
      visits.forEach(v => {
        const idx = next.findIndex(a => a.name === v.authorName);
        if (idx < 0) return;
        const existingVisits = next[idx].libraryVisits || [];
        const dup = existingVisits.some(x => x.period && x.period === v.period);
        if (dup) return;
        next[idx] = { ...next[idx], libraryVisits: [...existingVisits, {
          id: Date.now() + Math.random(),
          period: v.period, totalMinutes: v.totalMinutes, zones: v.zones,
        }]};
      });

      // 실제 등록된 수 집계 (중복 제외)
      const counts = {
        books:  books.filter(b  => next.find(a=>a.name===b.authorName)?.books.some(x=>x.title===b.title)).length,
        movies: movies.filter(mv=> next.find(a=>a.name===mv.authorName)?.movies.some(x=>x.title===mv.title)).length,
        songs:  songs.filter(s  => next.find(a=>a.name===s.authorName)?.songs.some(x=>x.title===s.title)).length,
        visits: visits.filter(v => next.find(a=>a.name===v.authorName)?.libraryVisits.some(x=>x.period===v.period)).length,
      };
      if (onImportDone) setTimeout(() => onImportDone(counts), 100);
      return next;
    });
    onClose();
  }

  return (
    <div style={{ position:"fixed", inset:0, zIndex:2000, background:"rgba(0,0,0,.7)",
      display:"flex", alignItems:"center", justifyContent:"center", padding:16 }}
      onClick={onClose}>
      <div style={{ background:"var(--s)", border:"1px solid var(--g)", borderRadius:20,
        padding:28, maxWidth:480, width:"100%", maxHeight:"85vh", overflowY:"auto",
        animation:"emblemPop .3s ease", boxShadow:"0 8px 40px rgba(109,40,217,.25)" }}
        onClick={e => e.stopPropagation()}>

        <div style={{ fontFamily:"'Cinzel',serif", fontSize:16, fontWeight:700,
          color:"var(--g2)", marginBottom:6 }}>📥 엑셀 일괄 등록</div>
        <div style={{ fontSize:t.fontXs, color:"var(--tx3)", marginBottom:20, lineHeight:1.6 }}>
          템플릿을 다운받아 작성한 뒤 업로드하세요.<br/>
          중복 항목은 자동으로 건너뜁니다.
        </div>

        {/* 템플릿 다운로드 안내 */}
        <div style={{ background:"rgba(124,58,237,.06)", border:"1px solid rgba(124,58,237,.2)",
          borderRadius:10, padding:"12px 16px", marginBottom:20, fontSize:t.fontXs, color:"var(--tx2)", lineHeight:1.7 }}>
          📋 <strong>템플릿 사용법</strong><br/>
          1. 아래에서 템플릿 파일을 받아요<br/>
          2. 📖책 / 🎬영화 / 🎵음악 / 🕐도서관 이용 시트에 데이터 입력<br/>
          3. <strong>작가이름</strong>은 앱에 등록된 이름과 동일하게<br/>
          4. 저장 후 업로드
        </div>

        {/* 파일 업로드 */}
        <label style={{ display:"block", border:"2px dashed var(--g)", borderRadius:12,
          padding:"24px 16px", textAlign:"center", cursor:"pointer", marginBottom:16,
          background: status==="done" ? "rgba(79,195,176,.06)" : "var(--s2)",
          transition:"all .2s" }}>
          <div style={{ fontSize:32, marginBottom:8 }}>
            {status==="idle" ? "📂" : status==="parsing" ? "⏳" : status==="done" ? "✅" : "❌"}
          </div>
          <div style={{ fontSize:t.fontSm, color:"var(--g2)", fontWeight:600, marginBottom:4 }}>
            {status==="idle" ? "엑셀 파일 선택" : status==="parsing" ? "분석 중..." : status==="done" ? "분석 완료!" : "오류 발생"}
          </div>
          {msg && <div style={{ fontSize:t.fontXs, color: status==="error"?"#ef4444":"var(--t2)", marginTop:4 }}>{msg}</div>}
          <input type="file" accept=".xlsx,.xls" style={{ display:"none" }}
            onChange={e => { const f = e.target.files[0]; if(f) parseExcel(f); }} />
        </label>

        {/* 미리보기 */}
        {preview && status==="done" && (
          <div style={{ background:"var(--s2)", borderRadius:10, padding:"12px 16px", marginBottom:16, fontSize:t.fontXs }}>
            <div style={{ fontFamily:"'Cinzel',serif", fontSize:t.fontSm, marginBottom:8, color:"var(--g2)" }}>등록 예정 항목</div>
            {["books","movies","songs","visits"].map(k => {
              const ic = k==="books"?"📖":k==="movies"?"🎬":k==="songs"?"🎵":"🕐";
              const lb = k==="books"?"책":k==="movies"?"영화":k==="songs"?"음악":"도서관 이용";
              return preview[k].length > 0 && (
                <div key={k} style={{ marginBottom:4, color:"var(--tx2)" }}>
                  {ic} {lb} <strong style={{ color:"var(--g2)" }}>{preview[k].length}개</strong>
                  <span style={{ color:"var(--tx3)", marginLeft:8 }}>
                    ({[...new Set(preview[k].map(x=>x.authorName))].join(", ")})
                  </span>
                </div>
              );
            })}
          </div>
        )}

        <div style={{ display:"flex", gap:10 }}>
          {preview && status==="done" && (
            <Btn primary tk={t} style={{ flex:1, justifyContent:"center" }} onClick={doImport}>
              ✓ 등록하기
            </Btn>
          )}
          <Btn tk={t} style={{ flex: preview?"0 0 auto":"1", justifyContent:"center" }} onClick={onClose}>
            {preview ? "취소" : "닫기"}
          </Btn>
        </div>
      </div>
    </div>
  );
}

// ─── APP (메인) ───────────────────────────────────────────────────────────────
export default function App() {
  const device = useDevice();
  const isTv = device === "tv";
  const isMob = device === "mobile";
  const t = tokens(device);
  const [tab, setTab] = useState("dashboard");
  const [selectedAuthorId, setSelectedAuthorId] = useState(null);
  // Firebase 실시간 동기화
  const { authors: fbAuthors, setAuthors, loaded: authLoaded } = useFirebaseAuthors();
  const authors = fbAuthors || [];

  // Firebase worksMap을 authors에 머지 → 대시보드/완성 탭 모두 반영
  const { worksMap, fbLoading } = useFirebaseWorks();
  const mergedAuthors = authors.map(au => {
    const fbWorks = worksMap[au.name] || [];
    const localWorks = au.works || [];
    const merged = [...localWorks];
    fbWorks.forEach(fw => {
      const dup = localWorks.some(lw => lw.title === fw.title && lw.date?.slice(0,10) === fw.date?.slice(0,10));
      if (!dup) merged.push(fw);
    });
    return { ...au, works: merged };
  });
  const [showAuthorMgr, setShowAuthorMgr] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [badgeRoom, setBadgeRoom] = useState(null); // 열린 작가 id
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [appToast, setAppToast] = useState(null);

  const tabs = [
    { id:"dashboard", label:"대시보드", icon:"🏰" },
    { id:"reading",   label:"읽기",     icon:"📖" },
    { id:"movies",    label:"영화",      icon:"🎬" },
    { id:"music",     label:"음악",      icon:"🎵" },
    { id:"works",     label:"완성",      icon:"🎨" },
    { id:"badges",    label:"업적",      icon:"🏅" },
  ];

  function handleAddAuthor({ name, avatar }) {
    const newAuthor = {
      id: Date.now(), name, avatar, emblems:[],
      books:[], works:[], movies:[], songs:[],
    };
    setAuthors(p => [...p, newAuthor]);
  }

  function handleDeleteAuthor(id) {
    setAuthors(p => p.filter(a => a.id !== id));
  }

  return (
    <>
      <style>{GLOBAL_CSS}</style>
      <SimpleToast msg={appToast} onClose={() => setAppToast(null)} />
      {/* 보드는 표시 전용 — 관리/일괄등록 모달 제거 (기록 입력은 WMS, §5 엑셀 파이프라인 폐기) */}
      <div style={{ minHeight:"100vh", display:"flex", flexDirection:"column",
        overflowX:"hidden", width:"100vw", maxWidth:"100vw", boxSizing:"border-box", margin:0, padding:0,
        ...(isTv ? { height:"100vh", overflow:"hidden" } : {}) }}>

        {/* ─ 헤더 ─ */}
        <header style={{ background:"rgba(255,255,255,.95)", backdropFilter:"blur(20px)",
          borderBottom:"1px solid var(--br)", position:"sticky", top:0, zIndex:100,
          width:"100vw", maxWidth:"100vw", boxSizing:"border-box", flexShrink:0,
          left:0, right:0 }}>
          <div style={{ width:"100%", maxWidth:"100%", boxSizing:"border-box",
            display:"flex", alignItems:"center", gap: isTv?24:8, height:t.headerH,
            padding: isMob ? "0 8px" : `0 ${t.pad}px` }}>
            {!isMob && (
              <>
                <div style={{ fontFamily:"'Cinzel Decorative',serif", fontSize: isTv?18:15,
                  display:"flex", alignItems:"center", gap:8, whiteSpace:"nowrap" }}>
                  <span style={{ fontSize: isTv?24:18 }}>🏰</span>
                  <span className="stext">독주성</span>
                </div>
                <div style={{ width:1, height:22, background:"var(--br)" }} />
              </>
            )}
            {/* 탭 - 슬라이딩 스크롤 */}
            <nav style={{
              display:"flex", flex:1,
              overflowX:"auto", gap:0,
              scrollSnapType:"x mandatory",
              WebkitOverflowScrolling:"touch",
              msOverflowStyle:"none", scrollbarWidth:"none",
            }}>
              {tabs.map(tb => (
                <div key={tb.id}
                  className="touchable tv-focus"
                  tabIndex={0}
                  onClick={() => setTab(tb.id)}
                  onKeyDown={e => (e.key==="Enter"||e.key===" ") && setTab(tb.id)}
                  style={{
                    padding: "6px 10px",
                    cursor:"pointer", fontFamily:"'Cinzel',serif",
                    letterSpacing:".03em", flexShrink:0,
                    scrollSnapAlign:"start",
                    display:"flex", flexDirection:"column", alignItems:"center", gap:2,
                    color: tab===tb.id ? "var(--g2)" : "var(--tx2)",
                    borderBottom: tab===tb.id ? "2px solid var(--g)" : "2px solid transparent",
                    transition:"all .2s",
                  }}>
                  <span style={{ fontSize:"clamp(14px,4vw,20px)", lineHeight:1 }}>{tb.icon}</span>
                  <span style={{ fontSize:"clamp(8px,2.2vw,11px)", marginTop:1, color: tab===tb.id?"var(--g2)":"var(--tx3)", whiteSpace:"nowrap" }}>{tb.label}</span>
                </div>
              ))}
            </nav>
            {/* 작가 관리 버튼 + 기기 인디케이터 */}
            <div style={{ display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
              {!isMob && (
                <div style={{ fontSize:t.fontXs, color:"var(--tx3)", fontFamily:"'Cinzel',serif", whiteSpace:"nowrap",
                  background:"rgba(139,92,246,.1)", padding:"4px 12px", borderRadius:20, border:"1px solid rgba(139,92,246,.25)" }}>
                  {isTv ? "📺 TV" : device==="tablet" ? "📟" : "💻 PC"}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* ─ Firebase 로딩 배너 ─ */}
        {!authLoaded && (
          <div style={{ background:"rgba(139,92,246,.1)", borderBottom:"1px solid rgba(139,92,246,.2)",
            padding:"8px 16px", fontSize:12, color:"var(--g2)", textAlign:"center",
            display:"flex", alignItems:"center", justifyContent:"center", gap:8 }}>
            <span style={{ animation:"float 1s ease infinite" }}>🔥</span> 데이터 불러오는 중...
          </div>
        )}

        {/* ─ 메인 콘텐츠 ─ */}
        <main style={{
          flex:1,
          width:"100%", maxWidth:"100vw",
          padding: isMob ? "12px 10px" : `clamp(10px,3vw,${t.pad}px)`,
          overflowX: "hidden",
          overflowY: isTv ? "auto" : "visible",
          boxSizing: "border-box",
          ...(isTv ? { height:`calc(100vh - ${t.headerH}px)` } : {}),
        }}>
          {tab==="dashboard" && <Dashboard authors={mergedAuthors} onGo={(authorId) => { setSelectedAuthorId(authorId); setTab("reading"); window.scrollTo(0,0); }} device={device} isAdmin={isAdmin} />}
          {tab==="reading"   && <ReadingCount authors={authors} setAuthors={setAuthors} device={device} isAdmin={isAdmin} initialAuthorId={selectedAuthorId} />}
          {tab==="movies"    && <MoviesTab authors={authors} setAuthors={setAuthors} device={device} isAdmin={isAdmin} />}
          {tab==="music"     && <MusicTab authors={authors} setAuthors={setAuthors} device={device} isAdmin={isAdmin} />}
          {tab==="works"     && <WorksCount authors={mergedAuthors} setAuthors={setAuthors} device={device} isAdmin={isAdmin} />}
          {tab==="badges"    && (
            <div style={{ animation:"fadeIn .4s ease", width:"100%", maxWidth:"100%", boxSizing:"border-box" }}>
              <div style={{ display:"grid", gridTemplateColumns:"repeat(auto-fill,minmax(260px,1fr))", gap:16 }}>
                {mergedAuthors.map(au => {
                  const earned = getEarnedBadges(au);
                  const rk = getRank(cntDone(au.books));
                  return (
                    <Card key={au.id} style={{ padding:20, cursor:"pointer", textAlign:"center" }}
                      onClick={() => setBadgeRoom(au.id)} hoverGlow>
                      <div style={{ display:"flex", justifyContent:"center", marginBottom:12 }}>
                        <CenterEmblem count={earned.length} size={100} />
                      </div>
                      <div style={{ display:"flex", alignItems:"center", gap:10, justifyContent:"center", marginBottom:8 }}>
                        <AvatarEmblem avatar={au.avatar} rank={rk} size={36} />
                        <div style={{ fontFamily:"'Cinzel',serif", fontSize:15, fontWeight:700 }}>{au.name}</div>
                      </div>
                      <div style={{ fontSize:10, color:"var(--tx3)" }}>뱃지 {earned.length}개 획득 · 터치해서 자세히 보기</div>
                    </Card>
                  );
                })}
              </div>
              {badgeRoom && (
                <BadgeRoom
                  author={authors.find(a => a.id === badgeRoom)}
                  device={device}
                  onClose={() => setBadgeRoom(null)}
                />
              )}
            </div>
          )}
        </main>

        {/* ─ 푸터 (TV에선 숨김) ─ */}
        {!isTv && (
          <footer style={{ borderTop:"1px solid var(--br)", padding:"14px 24px",
            textAlign:"center", fontSize:10, color:"#a78bfa",
            fontFamily:"'Cinzel',serif", letterSpacing:".05em" }}>
            ✦ 독주성 기록관 · Library of Writers ✦
          </footer>
        )}
      </div>
    </>
  );
}