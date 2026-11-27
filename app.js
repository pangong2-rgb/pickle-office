import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js";
import {
  getDatabase, ref, onValue, push, set, update, remove, get,
  onDisconnect, serverTimestamp, query, limitToLast
} from "https://www.gstatic.com/firebasejs/10.12.5/firebase-database.js";
import { firebaseConfig } from "./firebase-config.js";

/* ------------------------------------------------------------------ *
 *  합동 비서실 — 오피스 맵 / 회의실 / 학원작업실 / 개인작업실
 *  실시간 동기화: Firebase Realtime Database (pickle_office/ 경로)
 * ------------------------------------------------------------------ */

const ZONES = {
  lobby:    { name: "로비",       icon: "🛎️" },
  meeting:  { name: "회의실",     icon: "🪑" },
  academy:  { name: "학원작업실", icon: "📚" },
  personal: { name: "개인작업실", icon: "🧑‍💻" },
  lounge:   { name: "휴게실",     icon: "☕" }
};

const COLORS = ["#ff7a9c", "#6f8cff", "#35b57a", "#f2a63b", "#9b6ff2", "#3bb7c4", "#e8617c"];
const AWAY_MS = 5 * 60 * 1000;      // 5분 넘으면 자리 비움
const HEARTBEAT_MS = 60 * 1000;
const LS_KEY = "pickle_office_me_v1";

const app = initializeApp(firebaseConfig);
const db = getDatabase(app);
const base = "pickle_office";

/* ---------------- state ---------------- */
let me = null;                 // { id, name, role, color }
let members = {};              // id -> member
let agenda = {};               // id -> item
let academy = {};              // id -> item
let personal = {};             // id -> item
let chat = [];                 // [{id, ...}]
let serverOffset = 0;
let connected = false;
let peekOn = false;
let myRef = null;
let presenceWired = false;

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

/* ---------------- helpers ---------------- */
function know() { return Date.now() + serverOffset; }

function ago(ts) {
  if (!ts) return "";
  const d = Math.max(0, know() - ts);
  const m = Math.floor(d / 60000);
  if (m < 1) return "방금";
  if (m < 60) return `${m}분 전`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}시간 전`;
  return `${Math.floor(h / 24)}일 전`;
}

function hhmm(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  const h = String(d.getHours()).padStart(2, "0");
  const m = String(d.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

function initial(name) {
  const s = (name || "?").trim();
  return s ? s.slice(0, 1) : "?";
}

function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined && text !== null) n.textContent = text;
  return n;
}

function avatar(name, color, size) {
  const n = el("span", "avatar", initial(name));
  if (color) n.style.background = color;
  if (size) { n.style.width = size + "px"; n.style.height = size + "px"; n.style.fontSize = Math.round(size / 2.3) + "px"; }
  return n;
}

let toastTimer = null;
function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 2200);
}

function setNet(ok) {
  connected = ok;
  $("#netDot").classList.toggle("offline", !ok);
  $("#netDot").title = ok ? "실시간 연결됨" : "연결 끊김 (다시 연결 중)";
}

/* ---------------- identity ---------------- */
function loadMe() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw);
    if (!v || !v.id || !v.name) return null;
    return v;
  } catch { return null; }
}

function saveMe(v) {
  localStorage.setItem(LS_KEY, JSON.stringify(v));
}

function openJoin(editing) {
  // 편집 중에는 현재 이름을 그대로 채워 둡니다.
  $("#joinTitle").textContent = editing ? "내 이름·역할 바꾸기" : "합동 비서실 입장";
  $("#joinName").value = me?.name || "";
  $("#joinRole").value = me?.role || "";
  $("#joinCancel").hidden = !editing;
  renderColors(me?.color);
  $("#joinModal").classList.add("open");
  setTimeout(() => $("#joinName").focus(), 60);
}

function renderColors(selected) {
  const box = $("#colorPick");
  box.innerHTML = "";
  const cur = selected || COLORS[0];
  COLORS.forEach((c) => {
    const b = el("button", "color-dot");
    b.type = "button";
    b.style.background = c;
    b.dataset.color = c;
    b.setAttribute("aria-label", c);
    if (c === cur) b.classList.add("on");
    b.addEventListener("click", () => {
      $$("#colorPick button").forEach((x) => x.classList.remove("on"));
      b.classList.add("on");
    });
    box.appendChild(b);
  });
}

function chosenColor() {
  const on = $("#colorPick button.on");
  return on ? on.dataset.color : COLORS[0];
}

/* ---------------- members / presence ---------------- */
function joinOffice(name, role, color) {
  const editing = !!me;
  me = {
    id: me?.id || (crypto.randomUUID ? crypto.randomUUID() : "m" + Date.now() + Math.random().toString(16).slice(2)),
    name: name.trim(),
    role: (role || "").trim(),
    color: color || COLORS[0]
  };
  saveMe(me);
  $("#joinModal").classList.remove("open");
  paintMe();
  attachPresence();
  if (editing) toast("프로필을 바꿨어요");
  else toast(`${me.name} 님, 어서 오세요!`);
}

function paintMe() {
  $("#meAvatar").textContent = initial(me.name);
  $("#meAvatar").style.background = me.color;
  $("#meName").textContent = me.name;
  $("#meRole").textContent = me.role || "비서실 멤버";
}

async function attachPresence() {
  myRef = ref(db, `${base}/members/${me.id}`);

  // 기존에 있던 자리(zone)는 그대로 두고, 없으면 로비로
  let zone = "lobby";
  try {
    const snap = await get(myRef);
    const v = snap.val();
    if (v && ZONES[v.zone]) zone = v.zone;
  } catch { /* 첫 입장이면 읽을 것이 없음 */ }

  update(myRef, {
    name: me.name,
    role: me.role || "",
    color: me.color,
    zone,
    online: true,
    ts: serverTimestamp()
  }).catch((e) => toast("저장 실패: " + e.message));

  if (!presenceWired) {
    presenceWired = true;
    onValue(ref(db, ".info/connected"), (snap) => {
      const ok = snap.val() === true;
      setNet(ok);
      if (!ok || !myRef) return;
      onDisconnect(myRef).update({ online: false, ts: serverTimestamp() });
      update(myRef, { online: true, ts: serverTimestamp() });
    });

    onValue(ref(db, ".info/serverTimeOffset"), (snap) => {
      serverOffset = snap.val() || 0;
    });

    window.addEventListener("beforeunload", () => {
      if (myRef) update(myRef, { online: false }).catch(() => {});
    });
  }

  clearInterval(window.__poBeat);
  window.__poBeat = setInterval(() => {
    if (!me || !connected || !myRef) return;
    update(myRef, { ts: serverTimestamp(), online: true }).catch(() => {});
  }, HEARTBEAT_MS);
}

function isHere(m) {
  if (!m) return false;
  if (m.online === false) return false;
  if (!m.ts) return true;
  return know() - m.ts < AWAY_MS;
}

function moveTo(zone) {
  if (!me) return;
  const z = ZONES[zone];
  if (!z) return;
  update(myRef, { zone, ts: serverTimestamp(), online: true })
    .then(() => toast(`${z.icon} ${z.name}(으)로 이동했어요`))
    .catch((e) => toast("이동 실패: " + e.message));
}

/* ---------------- listeners ---------------- */
function listen() {
  onValue(ref(db, `${base}/members`), (snap) => {
    members = snap.val() || {};
    renderMap();
    renderPeople();
  });

  const chatQ = query(ref(db, `${base}/chat`), limitToLast(100));
  onValue(chatQ, (snap) => {
    const rows = [];
    snap.forEach((c) => { rows.push({ id: c.key, ...c.val() }); });
    chat = rows;
    renderChat();
  });

  onValue(ref(db, `${base}/agenda`), (snap) => {
    agenda = snap.val() || {};
    renderAgenda();
  });

  onValue(ref(db, `${base}/academy`), (snap) => {
    academy = snap.val() || {};
    renderAcademy();
  });

  onValue(ref(db, `${base}/personal`), (snap) => {
    personal = snap.val() || {};
    renderPersonal();
    renderPeek();
  });

  setInterval(renderMap, 30000); // 자리 비움 표시 갱신
}

/* ---------------- ① 오피스 맵 ---------------- */
function renderMap() {
  const groups = {};
  Object.keys(ZONES).forEach((z) => { groups[z] = []; });

  Object.entries(members).forEach(([id, m]) => {
    const z = ZONES[m.zone] ? m.zone : "lobby";
    groups[z].push({ id, ...m });
  });

  Object.keys(groups).forEach((z) => {
    groups[z].sort((a, b) => {
      if (a.id === me?.id) return -1;
      if (b.id === me?.id) return 1;
      return (a.name || "").localeCompare(b.name || "");
    });
  });

  Object.keys(ZONES).forEach((zone) => {
    const box = document.querySelector(`[data-occupants="${zone}"]`);
    const cnt = document.querySelector(`[data-count="${zone}"]`);
    if (!box) return;
    const here = groups[zone].filter((m) => isHere(m) || m.id === me?.id);
    box.innerHTML = "";
    here.forEach((m) => {
      const p = el("span", "person");
      if (m.id === me?.id) p.classList.add("me");
      if (!isHere(m)) p.classList.add("away");
      p.appendChild(avatar(m.name, m.color, 22));
      p.appendChild(el("span", "p-name", m.name || "이름 없음"));
      if (m.status) p.appendChild(el("span", "p-status", m.status));
      p.title = `${m.name || ""}${m.role ? " · " + m.role : ""}${m.status ? " — " + m.status : ""}`;
      box.appendChild(p);
    });
    if (cnt) cnt.textContent = String(here.length);
  });

  const myZone = me && members[me.id]?.zone;
  $("#myZone").textContent = myZone && ZONES[myZone] ? `${ZONES[myZone].icon} ${ZONES[myZone].name}` : "—";
  $$(".room").forEach((r) => r.classList.toggle("here", !!myZone && r.dataset.zone === myZone));

  const myStatus = me ? (members[me.id]?.status || "") : "";
  const si = $("#statusInput");
  if (document.activeElement !== si) si.value = myStatus;

  const hereCount = Object.values(members).filter(isHere).length;
  $("#onlineCount").textContent = String(hereCount);
}

function renderPeople() {
  const list = $("#peopleList");
  list.innerHTML = "";
  const rows = Object.entries(members)
    .map(([id, m]) => ({ id, ...m }))
    .sort((a, b) => Number(isHere(b)) - Number(isHere(a)) || (a.name || "").localeCompare(b.name || ""));

  if (!rows.length) {
    list.appendChild(el("li", "empty", "아직 아무도 없습니다."));
    return;
  }

  rows.forEach((m) => {
    const li = el("li");
    const dot = el("span", "dot");
    if (!isHere(m)) dot.classList.add("away");
    li.appendChild(dot);
    li.appendChild(avatar(m.name, m.color, 22));
    const nm = el("span", null, m.name || "이름 없음");
    if (m.id === me?.id) { nm.style.fontWeight = "800"; }
    li.appendChild(nm);
    const where = el("span", "where", ZONES[m.zone]?.name || "로비");
    if (m.status) where.textContent += ` · ${m.status}`;
    li.appendChild(where);
    list.appendChild(li);
  });
}

/* ---------------- ② 회의실 ---------------- */
function renderChat() {
  const log = $("#chatLog");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
  log.innerHTML = "";

  if (!chat.length) {
    log.appendChild(el("p", "empty", "첫 인사를 건네 보세요. 여기서 나눈 이야기는 모두에게 실시간으로 보입니다."));
    return;
  }

  chat.forEach((m) => {
    const mine = m.memberId && m.memberId === me?.id;
    const wrap = el("div", "msg" + (mine ? " mine" : ""));
    wrap.appendChild(avatar(m.name, m.color, 26));
    const body = el("div");
    const meta = el("div", "meta", `${m.name || "익명"}${m.role ? " · " + m.role : ""} · ${hhmm(m.ts)}`);
    body.appendChild(meta);
    body.appendChild(el("div", "bubble", m.text || ""));
    wrap.appendChild(body);
    log.appendChild(wrap);
  });

  if (atBottom) log.scrollTop = log.scrollHeight;
}

function sendChat(text) {
  const t = text.trim();
  if (!t || !me) return;
  push(ref(db, `${base}/chat`), {
    text: t.slice(0, 500),
    memberId: me.id,
    name: me.name,
    role: me.role || "",
    color: me.color,
    ts: serverTimestamp()
  }).catch((e) => toast("전송 실패: " + e.message));
}

function renderAgenda() {
  const list = $("#agendaList");
  list.innerHTML = "";
  const rows = Object.entries(agenda)
    .map(([id, v]) => ({ id, ...v }))
    .sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.ts || 0) - (b.ts || 0));

  if (!rows.length) {
    list.appendChild(el("li", "empty", "안건이 없습니다. 회의에서 다룰 것을 적어 두세요."));
    return;
  }

  rows.forEach((a) => {
    const li = el("li", "task" + (a.done ? " done" : ""));
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = !!a.done;
    cb.style.marginTop = "3px";
    cb.addEventListener("change", () => update(ref(db, `${base}/agenda/${a.id}`), { done: cb.checked }));
    li.appendChild(cb);

    const main = el("div", "t-main");
    main.appendChild(el("div", "t-title", a.title || ""));
    const sub = el("div", "t-sub");
    if (a.by) sub.appendChild(el("span", "pill", a.by));
    if (a.ts) sub.appendChild(el("span", null, ago(a.ts)));
    main.appendChild(sub);
    li.appendChild(main);

    const acts = el("div", "t-actions");
    const del = el("button", null, "✕");
    del.title = "삭제";
    del.addEventListener("click", () => {
      if (confirm("이 안건을 삭제할까요?")) remove(ref(db, `${base}/agenda/${a.id}`));
    });
    acts.appendChild(del);
    li.appendChild(acts);
    list.appendChild(li);
  });
}

/* ---------------- ③ 학원작업실 ---------------- */
const STATUS_LABEL = { todo: "대기", doing: "진행 중", done: "완료" };

function renderAcademy() {
  ["todo", "doing", "done"].forEach((s) => {
    const ul = document.querySelector(`[data-board="${s}"]`);
    if (ul) ul.innerHTML = "";
  });

  const rows = Object.entries(academy).map(([id, v]) => ({ id, ...v }));
  rows.sort((a, b) => (b.updatedAt || b.ts || 0) - (a.updatedAt || a.ts || 0));

  if (!rows.length) {
    ["todo", "doing", "done"].forEach((s) => {
      const ul = document.querySelector(`[data-board="${s}"]`);
      if (ul) ul.appendChild(el("li", "empty", s === "todo" ? "할 일을 추가해 보세요." : "—"));
    });
    return;
  }

  rows.forEach((t) => {
    const st = STATUS_LABEL[t.status] ? t.status : "todo";
    const ul = document.querySelector(`[data-board="${st}"]`);
    if (!ul) return;

    const li = el("li", "task" + (st === "done" ? " done" : ""));
    const main = el("div", "t-main");
    main.appendChild(el("div", "t-title", t.title || ""));
    const sub = el("div", "t-sub");
    if (t.assignee) sub.appendChild(el("span", "pill", "👤 " + t.assignee));
    if (t.by && t.by !== t.assignee) sub.appendChild(el("span", null, "등록 " + t.by));
    sub.appendChild(el("span", null, ago(t.updatedAt || t.ts)));
    main.appendChild(sub);
    if (t.note) main.appendChild(el("div", "t-note", t.note));
    li.appendChild(main);

    const acts = el("div", "t-actions");
    const order = ["todo", "doing", "done"];
    const next = order[(order.indexOf(st) + 1) % 3];
    const nb = el("button", null, next === "doing" ? "▶" : next === "done" ? "✓" : "↺");
    nb.title = `${STATUS_LABEL[next]}(으)로`;
    nb.addEventListener("click", () => update(ref(db, `${base}/academy/${t.id}`), {
      status: next, updatedAt: Date.now(), updatedBy: me?.name || ""
    }));
    acts.appendChild(nb);

    const noteBtn = el("button", null, "✎");
    noteBtn.title = "메모 남기기";
    noteBtn.addEventListener("click", () => {
      const v = prompt("이 업무 메모", t.note || "");
      if (v === null) return;
      update(ref(db, `${base}/academy/${t.id}`), {
        note: v.trim().slice(0, 200), updatedAt: Date.now(), updatedBy: me?.name || ""
      });
    });
    acts.appendChild(noteBtn);

    const del = el("button", null, "✕");
    del.title = "삭제";
    del.addEventListener("click", () => {
      if (confirm("이 업무를 삭제할까요?")) remove(ref(db, `${base}/academy/${t.id}`));
    });
    acts.appendChild(del);
    li.appendChild(acts);
    ul.appendChild(li);
  });
}

/* ---------------- ④ 개인작업실 ---------------- */
function renderPersonal() {
  const list = $("#personalList");
  list.innerHTML = "";
  const mine = Object.entries(personal)
    .map(([id, v]) => ({ id, ...v }))
    .filter((t) => t.ownerId === me?.id)
    .sort((a, b) => Number(!!a.done) - Number(!!b.done) || (b.ts || 0) - (a.ts || 0));

  $("#personalEmpty").hidden = mine.length > 0;

  mine.forEach((t) => {
    const li = el("li", "task" + (t.done ? " done" : ""));
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = !!t.done;
    cb.style.marginTop = "3px";
    cb.addEventListener("change", () => update(ref(db, `${base}/personal/${t.id}`), { done: cb.checked }));
    li.appendChild(cb);

    const main = el("div", "t-main");
    main.appendChild(el("div", "t-title", t.text || ""));
    main.appendChild(el("div", "t-sub", ago(t.ts)));
    li.appendChild(main);

    const acts = el("div", "t-actions");
    const del = el("button", null, "✕");
    del.title = "삭제";
    del.addEventListener("click", () => remove(ref(db, `${base}/personal/${t.id}`)));
    acts.appendChild(del);
    li.appendChild(acts);
    list.appendChild(li);
  });
}

function renderPeek() {
  const list = $("#peekList");
  list.innerHTML = "";
  if (!peekOn) { $("#peekEmpty").hidden = false; $("#peekEmpty").textContent = "‘다른 사람 작업실도 보기’를 켜면 동료들의 작업 메모가 보입니다."; return; }

  const others = Object.entries(personal)
    .map(([id, v]) => ({ id, ...v }))
    .filter((t) => t.ownerId !== me?.id);

  $("#peekEmpty").hidden = others.length > 0;

  const byOwner = {};
  others.forEach((t) => {
    const key = t.owner || "이름 없음";
    (byOwner[key] = byOwner[key] || []).push(t);
  });

  Object.keys(byOwner).sort().forEach((owner) => {
    const head = el("li", "peek-head", owner);
    head.style.fontWeight = "800";
    head.style.fontSize = "12px";
    head.style.color = "#8b7f92";
    head.style.background = "transparent";
    head.style.border = "0";
    head.style.padding = "6px 2px 0";
    list.appendChild(head);

    byOwner[owner].forEach((t) => {
      const li = el("li", "task" + (t.done ? " done" : ""));
      const main = el("div", "t-main");
      main.appendChild(el("div", "t-title", t.text || ""));
      main.appendChild(el("div", "t-sub", `${t.done ? "완료" : "진행"} · ${ago(t.ts)}`));
      li.appendChild(main);
      list.appendChild(li);
    });
  });
}

/* ---------------- actions ---------------- */
function addAgenda(text) {
  const t = text.trim();
  if (!t || !me) return;
  push(ref(db, `${base}/agenda`), {
    title: t.slice(0, 120),
    by: me.name,
    done: false,
    ts: serverTimestamp()
  }).catch((e) => toast("추가 실패: " + e.message));
}

function addAcademy(title, assignee) {
  const t = title.trim();
  if (!t || !me) return;
  push(ref(db, `${base}/academy`), {
    title: t.slice(0, 140),
    assignee: (assignee || "").trim() || me.name,
    status: "todo",
    by: me.name,
    ts: serverTimestamp(),
    updatedAt: Date.now()
  }).catch((e) => toast("추가 실패: " + e.message));
}

function addPersonal(text) {
  const t = text.trim();
  if (!t || !me) return;
  push(ref(db, `${base}/personal`), {
    text: t.slice(0, 140),
    owner: me.name,
    ownerId: me.id,
    done: false,
    ts: serverTimestamp()
  }).catch((e) => toast("추가 실패: " + e.message));
}

/* ---------------- wiring ---------------- */
function switchView(name) {
  $$(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + name));
  $$(".tab").forEach((t) => t.classList.toggle("active", t.dataset.view === name));
  localStorage.setItem("pickle_office_view", name);
}

function wire() {
  $$(".tab").forEach((t) => t.addEventListener("click", () => switchView(t.dataset.view)));
  $$(".room-enter").forEach((b) => b.addEventListener("click", (e) => { e.stopPropagation(); moveTo(b.dataset.zone); }));
  $$(".room").forEach((r) => r.addEventListener("click", () => moveTo(r.dataset.zone)));

  $("#meBtn").addEventListener("click", () => openJoin(!!me));
  $("#joinCancel").addEventListener("click", () => $("#joinModal").classList.remove("open"));
  $("#joinGo").addEventListener("click", () => {
    const name = $("#joinName").value.trim();
    if (!name) { $("#joinName").focus(); toast("이름을 적어 주세요"); return; }
    joinOffice(name, $("#joinRole").value, chosenColor());
  });
  $("#joinName").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#joinGo").click(); });

  const statusInput = $("#statusInput");
  const pushStatus = () => {
    if (!me) return;
    update(myRef, { status: statusInput.value.trim().slice(0, 60), ts: serverTimestamp() }).catch(() => {});
  };
  statusInput.addEventListener("change", pushStatus);
  statusInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { pushStatus(); statusInput.blur(); } });
  $$("#quickStatus button").forEach((b) => b.addEventListener("click", () => {
    statusInput.value = b.dataset.status || "";
    pushStatus();
    toast(b.dataset.status ? `상태: ${b.dataset.status}` : "상태를 지웠어요");
  }));

  $("#chatForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#chatInput");
    sendChat(input.value);
    input.value = "";
    input.focus();
  });

  $("#agendaForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#agendaInput");
    addAgenda(input.value);
    input.value = "";
  });

  $("#academyForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const t = $("#academyInput");
    const a = $("#academyAssignee");
    addAcademy(t.value, a.value);
    t.value = ""; a.value = "";
    t.focus();
  });

  $("#personalForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#personalInput");
    addPersonal(input.value);
    input.value = "";
  });

  $("#peekToggle").addEventListener("change", (e) => {
    peekOn = e.target.checked;
    renderPeek();
  });
}

/* ---------------- boot ---------------- */
function boot() {
  wire();

  const savedView = localStorage.getItem("pickle_office_view") || "map";
  switchView(savedView);

  me = loadMe();
  if (me) {
    paintMe();
    attachPresence();
  } else {
    openJoin(false);
  }

  listen();

  $("#footMeta").textContent = "마지막 접속 " + new Date().toLocaleString("ko-KR");
  setInterval(() => {
    $("#footMeta").textContent = "마지막 접속 " + new Date().toLocaleString("ko-KR");
  }, 60000);
}

boot();
