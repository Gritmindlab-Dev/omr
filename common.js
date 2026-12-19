// ============================================================
//  그릿마인드랩 답안 입력 - 공통 (Firebase 저장소, 채점, 유틸)
//  컬렉션 (만족도조사와 같은 프로젝트, 이름 앞에 omr 를 붙여 구분)
//   omrExams/{id}  모의고사 정보 (누구나 읽기)   - 정답은 여기에 없음
//   omrKeys/{id}   정답 (관리자만 읽기)
//   omrLinks/{id}  학교별 응시 링크 (누구나 읽기)
//   omrSubs/{링크ID__학번}  제출 답안 (만들기만 가능, 조회·수정은 관리자만)
// ============================================================
(function () {
  const CIRCLE = ["", "①", "②", "③", "④", "⑤"];

  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const rid = (n = 7) => {
    const a = "abcdefghijkmnpqrstuvwxyz23456789";
    let s = "";
    const r = (window.crypto && crypto.getRandomValues) ? crypto.getRandomValues(new Uint8Array(n)) : Array.from({ length: n }, () => Math.random() * 256);
    for (let i = 0; i < n; i++) s += a[r[i] % a.length];
    return s;
  };
  // 학번: 공백·하이픈 제거
  const normNo = (s) => String(s || "").replace(/[\s\-_.]/g, "").trim();

  // ---------------- Firebase ----------------
  const cfg = window.FIREBASE_CONFIG || {};
  let db = null, auth = null, ready = null;

  function loadScript(src) {
    return new Promise((res, rej) => {
      const s = document.createElement("script");
      s.src = src; s.onload = res; s.onerror = () => rej(new Error("스크립트 로드 실패: " + src));
      document.head.appendChild(s);
    });
  }
  // withAuth=false (학생 화면): 로그인 모듈을 불러오지 않아 항상 비로그인 상태로 제출 → 중복 제출(덮어쓰기)이 규칙에서 막힘
  function init(withAuth) {
    if (ready) return ready;
    ready = (async () => {
      const v = "10.12.2";
      await loadScript(`https://www.gstatic.com/firebasejs/${v}/firebase-app-compat.js`);
      await loadScript(`https://www.gstatic.com/firebasejs/${v}/firebase-firestore-compat.js`);
      if (withAuth) await loadScript(`https://www.gstatic.com/firebasejs/${v}/firebase-auth-compat.js`);
      firebase.initializeApp(cfg);
      db = firebase.firestore();
      if (withAuth) auth = firebase.auth();
    })();
    return ready;
  }

  const strip = (o) => { const c = clone(o); delete c.id; return c; };
  const withId = (d) => ({ ...d.data(), id: d.id });

  const Store = {
    init,
    get db() { return db; },

    // 모의고사
    async listExams() {
      const snap = await db.collection("omrExams").get();
      return snap.docs.map(withId).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },
    async getExam(id) { const d = await db.collection("omrExams").doc(id).get(); return d.exists ? withId(d) : null; },
    async getKey(id) { const d = await db.collection("omrKeys").doc(id).get(); return d.exists ? (d.data().key || []) : []; },
    async saveExam(exam, key) {
      const data = strip(exam);
      data.updatedAt = Date.now();
      if (!data.createdAt) data.createdAt = Date.now();
      let id = exam.id;
      if (!id) { id = "e" + rid(8); }
      await db.collection("omrExams").doc(id).set(data);
      await db.collection("omrKeys").doc(id).set({ key, updatedAt: Date.now() });
      return id;
    },
    async deleteExam(id) {
      await db.collection("omrExams").doc(id).delete();
      await db.collection("omrKeys").doc(id).delete();
    },

    // 학교별 링크
    async listLinks() {
      const snap = await db.collection("omrLinks").get();
      return snap.docs.map(withId).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    },
    async getLink(id) { const d = await db.collection("omrLinks").doc(id).get(); return d.exists ? withId(d) : null; },
    async saveLink(link) {
      const data = strip(link);
      data.updatedAt = Date.now();
      if (!data.createdAt) data.createdAt = Date.now();
      let id = link.id;
      if (!id) {
        for (let i = 0; i < 5; i++) { id = rid(6); if (!(await db.collection("omrLinks").doc(id).get()).exists) break; }
      }
      await db.collection("omrLinks").doc(id).set(data);
      return id;
    },
    async deleteLink(id) { await db.collection("omrLinks").doc(id).delete(); },

    // 제출 (학생): 문서 ID = 링크ID__학번 → 같은 학번은 두 번 만들 수 없음
    async submit(link, studentNo, name, answers) {
      const no = normNo(studentNo);
      const id = `${link.id}__${no}`;
      await db.collection("omrSubs").doc(id).set({
        linkId: link.id, examId: link.examId, school: link.school || "",
        studentNo: no, name: String(name).trim(), answers, createdAt: Date.now(),
      });
      return id;
    },
    // 제출 목록 실시간 구독 (관리자)
    watchSubs(field, value, cb, onErr) {
      return db.collection("omrSubs").where(field, "==", value).onSnapshot(
        (snap) => cb(snap.docs.map(withId).sort((a, b) => a.createdAt - b.createdAt)),
        (e) => { console.error(e); onErr && onErr(e); });
    },
    async countSubs(field, value) {
      const snap = await db.collection("omrSubs").where(field, "==", value).get();
      return snap.size;
    },
    async updateSubAnswers(id, answers) { await db.collection("omrSubs").doc(id).update({ answers, editedAt: Date.now() }); },
    async deleteSub(id) { await db.collection("omrSubs").doc(id).delete(); },
    async deleteSubsWhere(field, value) {
      const snap = await db.collection("omrSubs").where(field, "==", value).get();
      for (const d of snap.docs) await d.ref.delete();
      return snap.size;
    },

    // 인증 (관리자)
    onAuth(cb) { auth.onAuthStateChanged((u) => cb(u)); },
    signIn: (email, pw) => auth.signInWithEmailAndPassword(email, pw),
    signOut: () => auth.signOut(),
  };

  // ---------------- 정답 형식 ----------------
  // 정답 1칸 = "3" 또는 복수정답 "2,4"
  const keySet = (k) => String(k || "").split(",").map((x) => parseInt(x, 10)).filter((x) => x > 0);
  const keyLabel = (k) => keySet(k).map((x) => CIRCLE[x] || x).join("");

  // 빠른 입력 문자열 → 정답 배열. "34125 21..." 또는 "3 4 1 2", 복수정답은 괄호 "(2,4)" 또는 "(24)"
  function parseKeyText(text, nChoices) {
    const out = [];
    const s = String(text || "");
    let i = 0;
    while (i < s.length) {
      const c = s[i];
      if (c === "(" || c === "[") {
        const end = s.indexOf(c === "(" ? ")" : "]", i);
        const inner = s.slice(i + 1, end < 0 ? s.length : end);
        const set = [...new Set(inner.replace(/[^1-9]/g, "").split("").map(Number))].filter((x) => x <= nChoices).sort();
        out.push(set.join(","));
        i = end < 0 ? s.length : end + 1;
      } else if (/[1-9]/.test(c)) {
        const v = +c;
        out.push(v <= nChoices ? String(v) : "");
        i++;
      } else if (c === "0" || c === "-" || c === "?") {
        out.push(""); i++;
      } else i++;
    }
    return out;
  }
  function keyToText(key) {
    const t = key.map((k) => { const s = keySet(k); return s.length > 1 ? `(${s.join("")})` : s.length ? String(s[0]) : "-"; });
    const out = [];
    for (let i = 0; i < t.length; i += 5) out.push(t.slice(i, i + 5).join(""));
    return out.join(" ");
  }

  // ---------------- 채점 ----------------
  // exam.scoreMode: "pct"(100점 환산) | "count"(문항당 1점)
  function grade(exam, key, answers) {
    const n = exam.qcount;
    const marks = [];
    let correct = 0;
    for (let i = 0; i < n; i++) {
      const ok = keySet(key[i]).includes(+answers[i]);
      marks.push(ok ? 1 : 0);
      if (ok) correct++;
    }
    const score = exam.scoreMode === "count" ? correct : Math.round((correct / n) * 1000) / 10;
    const areas = (exam.areas || []).map((a) => {
      let c = 0, t = 0;
      for (let q = a.from; q <= a.to && q <= n; q++) { t++; c += marks[q - 1]; }
      return { name: a.name, correct: c, total: t, pct: t ? Math.round((c / t) * 1000) / 10 : 0 };
    });
    return { marks, correct, score, areas };
  }
  const maxScore = (exam) => (exam.scoreMode === "count" ? exam.qcount : 100);

  // 영역 이름 찾기
  function areaOf(exam, q) {
    const a = (exam.areas || []).find((x) => q >= x.from && q <= x.to);
    return a ? a.name : "";
  }

  // ---------------- UI 유틸 ----------------
  function toast(msg) {
    let t = document.getElementById("toast");
    if (!t) { t = document.createElement("div"); t.id = "toast"; document.body.appendChild(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), 2200);
  }
  function ask(msg, okLabel = "확인", danger = false, html = "") {
    return new Promise((res) => {
      const w = document.createElement("div");
      w.className = "modal-bg"; w.style.zIndex = 80;
      w.innerHTML = `<div class="modal" style="width:min(420px,100%)"><p style="margin:0 0 ${html ? 12 : 18}px;white-space:pre-line;font-size:15px">${esc(msg)}</p>${html}
        <div class="row" style="justify-content:flex-end;margin-top:${html ? 16 : 0}px"><button class="btn" data-v="0">취소</button><button class="btn primary" data-v="1" ${danger ? 'style="background:#c8453b;border-color:#c8453b"' : ""}>${esc(okLabel)}</button></div></div>`;
      w.onclick = (e) => {
        const v = e.target.dataset.v;
        if (v != null || e.target === w) { w.remove(); res(v === "1"); }
      };
      document.body.appendChild(w);
      w.querySelector('[data-v="1"]').focus();
    });
  }
  function alertBox(msg, title = "") {
    return new Promise((res) => {
      const w = document.createElement("div");
      w.className = "modal-bg"; w.style.zIndex = 80;
      w.innerHTML = `<div class="modal" style="width:min(400px,100%)">${title ? `<h2>${esc(title)}</h2>` : ""}<p style="margin:${title ? 8 : 0}px 0 18px;white-space:pre-line;font-size:15px">${esc(msg)}</p>
        <div class="row" style="justify-content:flex-end"><button class="btn primary" data-v="1">확인</button></div></div>`;
      w.onclick = (e) => { if (e.target.dataset.v || e.target === w) { w.remove(); res(); } };
      document.body.appendChild(w);
      w.querySelector('[data-v="1"]').focus();
    });
  }

  const examTitle = (link, exam) => [link?.school, exam?.title].filter(Boolean).join(" ");

  window.OMR = { CIRCLE, esc, clone, rid, normNo, Store, keySet, keyLabel, parseKeyText, keyToText, grade, maxScore, areaOf, toast, ask, alertBox, examTitle };
})();
