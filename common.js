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
  const normName = (s) => String(s || "").replace(/\s+/g, "").trim();
  const pad2 = (n) => String(n).padStart(2, "0");
  // 학년·반·번호 → 학번 형식 문자열 (2학년 3반 5번 → "20305")
  const gcnNo = (g, c, n) => `${+g}${pad2(+c)}${pad2(+n)}`;
  const idMode = (link) => (link && link.idMode) || "gcn";
  const who = (sub) => (sub.grade ? `${sub.grade}-${sub.cls}-${sub.num}` : sub.studentNo);

  function subBody(link, ident, answers) {
    const data = { linkId: link.id, examId: link.examId, school: link.school || "", name: String(ident.name).trim(), answers };
    if (ident.grade) {
      data.grade = +ident.grade; data.cls = +ident.cls; data.num = +ident.num;
      data.studentNo = gcnNo(ident.grade, ident.cls, ident.num);
    } else data.studentNo = normNo(ident.studentNo);
    return data;
  }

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
    async deleteLink(id) { await db.collection("omrLinks").doc(id).delete(); await db.collection("omrRosters").doc(id).delete(); },

    // 명렬표 (관리자만): omrRosters/{링크ID} = { rows: [{ no, name, g, c, n }] }
    async getRoster(linkId) { const d = await db.collection("omrRosters").doc(linkId).get(); return d.exists ? (d.data().rows || []) : []; },
    async saveRoster(linkId, rows) { await db.collection("omrRosters").doc(linkId).set({ rows, updatedAt: Date.now() }); },

    // 제출 (학생): 문서 ID = 링크ID__학번 → 같은 학번은 두 번 만들 수 없음
    // ident = { studentNo, name } 또는 { grade, cls, num, name }
    // 학생 제출에는 비밀 token 을 넣어 둠 → 같은 휴대폰(이 token 을 가진 기기)만 마감 전까지 답안을 고칠 수 있음
    async submit(link, ident, answers, extra) {
      const data = { ...(extra || {}), ...subBody(link, ident, answers), createdAt: Date.now() };
      if (!extra) data.token = rid(16);
      const id = `${link.id}__${data.studentNo}`;
      await db.collection("omrSubs").doc(id).set(data);
      return { id, data };
    },
    // 학생이 제출한 답안 고치기 (prev = 처음 제출 때 받은 { id, data })
    async resubmit(link, ident, answers, prev) {
      const p = prev.data, cnt = (p.editCount || 0) + 1, now = Date.now();
      const data = { ...subBody(link, ident, answers), token: p.token, createdAt: p.createdAt, editCount: cnt, editedAt: now, proof: `${p.token}:${cnt}` };
      const id = `${link.id}__${data.studentNo}`;
      await db.collection("omrSubs").doc(id).set(data);
      // 학년·반·번호(학번)를 바꿨으면 예전 제출은 '무효'로 표시
      if (id !== prev.id) await db.collection("omrSubs").doc(prev.id).set({ ...p, voided: true, editCount: cnt, editedAt: now, proof: `${p.token}:${cnt}` });
      return { id, data };
    },
    // 제출 목록 실시간 구독 (관리자)
    watchSubs(field, value, cb, onErr) {
      return db.collection("omrSubs").where(field, "==", value).onSnapshot(
        (snap) => cb(snap.docs.map(withId).filter((s) => !s.voided).sort((a, b) => a.createdAt - b.createdAt)),
        (e) => { console.error(e); onErr && onErr(e); });
    },
    async countSubs(field, value) {
      const snap = await db.collection("omrSubs").where(field, "==", value).get();
      return snap.size;
    },
    // 응시자 정보 고치기 (관리자): 학번이 바뀌면 문서를 새 ID로 옮김
    async moveSub(sub, ident) {
      const data = { ...sub }; delete data.id;
      delete data.grade; delete data.cls; delete data.num;
      data.name = String(ident.name).trim();
      if (ident.grade) { data.grade = +ident.grade; data.cls = +ident.cls; data.num = +ident.num; data.studentNo = gcnNo(ident.grade, ident.cls, ident.num); }
      else data.studentNo = normNo(ident.studentNo);
      data.editedAt = Date.now();
      const id = `${sub.linkId}__${data.studentNo}`;
      await db.collection("omrSubs").doc(id).set(data);
      if (id !== sub.id) await db.collection("omrSubs").doc(sub.id).delete();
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
  const CIRC = { "①": "1", "②": "2", "③": "3", "④": "4", "⑤": "5" };
  // 엑셀 칸 1개 → 정답 ("3", "②", "2,4", "(24)" → "2,4")
  function cellKey(cell, nChoices) {
    const d = [...new Set(String(cell).replace(/[①②③④⑤]/g, (x) => CIRC[x]).replace(/[^1-9]/g, "").split("").map(Number))].filter((x) => x <= nChoices).sort();
    return d.join(",");
  }
  function parseKeyText(text, nChoices) {
    text = String(text || "").replace(/[①②③④⑤]/g, (x) => CIRC[x]);
    // 엑셀에서 복사한 표(탭·줄바꿈)는 칸 단위로 읽음
    if (/\t/.test(text) || /\n/.test(text.trim())) {
      const lines = text.split(/\r?\n/).map((l) => l.split("\t").map((x) => x.trim())).filter((l) => l.some(Boolean));
      // '문항 | 정답' 두 열: 첫 칸이 1, 2, 3 … 순서면 둘째 칸이 정답
      const body = lines.filter((l) => !/문항|정답|번호/.test(l.join("")));
      const twoCol = body.length > 1 && body.every((l, i) => l.length >= 2 && parseInt(l[0], 10) === i + 1);
      if (twoCol) return body.map((l) => cellKey(l[1], nChoices));
      if (body.length === 1) return body[0].filter(Boolean).map((x) => cellKey(x, nChoices));      // 가로 한 줄
      if (body.every((l) => l.filter(Boolean).length === 1)) return body.map((l) => cellKey(l.find(Boolean), nChoices)); // 세로 한 열
      // 여러 줄 × 여러 칸 (예: 5문항씩 끊은 표) → 왼쪽→오른쪽, 위→아래
      return body.flatMap((l) => l.filter(Boolean).map((x) => cellKey(x, nChoices)));
    }
    const out = [];
    const s = text;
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

  // ---------------- 명렬표 ----------------
  // 엑셀에서 복사한 표 붙여넣기 / 파일. 여러 형식을 읽음:
  //  · 머리행이 있으면 '학년·반·번호·학번·이름(성명)' 열을 찾아 그 열만 읽음 (연번·성별·비고 등 다른 열은 무시)
  //  · 머리행이 없으면 이름 칸 앞의 숫자 3개를 학년·반·번호로 (학번 5자리 1개도 가능)
  //  · 반별 명렬표처럼 '번호·이름'만 있으면 위쪽의 "2학년 1반" 같은 제목 줄이나, 입력한 기본 학년·반을 씀
  function parseRoster(text, mode, defaults) {
    const rows = [], bad = [];
    let dg = parseInt(defaults && defaults.g, 10) || 0, dc = parseInt(defaults && defaults.c, 10) || 0;
    let col = null;
    const isNum = (x) => /^\d+$/.test(x);
    const nameLike = (x) => /^[가-힣a-zA-Z·\s]{2,}$/.test(x) && !/^(남|여|남자|여자|성별|비고|재학|휴학)$/.test(x);
    const lines = String(text || "").split(/\r?\n/);
    const tabbed = /\t/.test(text || "");
    lines.forEach((line, i) => {
      const raw = line.trim(); if (!raw) return;
      const cells = (tabbed && line.includes("\t") ? line.split("\t") : line.trim().split(/,|\s+/)).map((x) => x.trim());
      const joined = cells.join(" ");
      // 반 제목 줄: "2학년 1반", "2-1", "2학년 1반 명렬표"
      const t = joined.match(/(\d)\s*학년\s*(\d{1,2})\s*반/) || (cells.filter(Boolean).length === 1 && joined.match(/^(\d)\s*-\s*(\d{1,2})$/));
      if (t && !cells.some((x) => /^(이름|성명)$/.test(x))) { dg = +t[1]; dc = +t[2]; return; }
      const t2 = cells.filter(Boolean).length <= 2 && joined.match(/^(\d{1,2})\s*반(\s*명렬표|\s*명단)?$/);
      if (t2) { dc = +t2[1]; return; }
      // 머리행
      if (cells.some((x) => /^(이름|성명|학생명)$/.test(x))) {
        const f = (re) => cells.findIndex((x) => re.test(x));
        col = { g: f(/^학년$/), c: f(/^반$/), n: f(/^(번호|번)$/), no: f(/^(학번|수험번호)$/), name: f(/^(이름|성명|학생명)$/) };
        return;
      }
      let g, c, n, no, name;
      if (col && line.includes("\t")) {
        name = (cells[col.name] || "").replace(/\s+/g, "");
        g = parseInt(cells[col.g], 10); c = parseInt(cells[col.c], 10); n = parseInt(cells[col.n], 10);
        no = col.no >= 0 ? normNo(cells[col.no]) : "";
        if (n >= 1000) { no = String(n); n = NaN; }
      } else if (col) {
        // 머리행은 있는데 이 줄은 띄어쓰기로 구분된 경우: 숫자 칸 + 나머지를 이름으로
        const nums = cells.filter(isNum);
        name = cells.filter((x) => x && !isNum(x) && !/^(남|여|남자|여자|재학|휴학)$/.test(x)).join("");
        if (nums.length >= 3) [g, c, n] = nums.slice(-3).map(Number);
        else if (nums.length && nums[nums.length - 1].length >= 4) no = nums[nums.length - 1];
        else if (nums.length === 2) [c, n] = nums.map(Number);
        else if (nums.length === 1) n = +nums[0];
      } else {
        const ni = cells.findIndex((x) => nameLike(x));
        if (ni < 0) { if (!/\d/.test(joined)) return; bad.push(i + 1); return; }
        name = cells[ni].replace(/\s+/g, "");
        const nums = cells.slice(0, ni).filter(isNum);
        if (nums.length >= 3) [g, c, n] = nums.slice(-3).map(Number);
        else if (nums.length >= 1 && nums[nums.length - 1].length >= 4) no = nums[nums.length - 1];
        else if (nums.length === 2) [c, n] = nums.map(Number);
        else if (nums.length === 1) n = +nums[0];
      }
      if (!name) { bad.push(i + 1); return; }
      if (mode === "gcn") {
        if (!(g > 0) && no && no.length >= 4) { g = +no.slice(0, -4); c = +no.slice(-4, -2); n = +no.slice(-2); }
        if (!(g > 0)) g = dg;
        if (!(c > 0)) c = dc;
        if (!(g > 0 && c > 0 && n > 0)) { bad.push(i + 1); return; }
        rows.push({ g, c, n, name, no: gcnNo(g, c, n) });
      } else {
        if (!no && g > 0 && c > 0 && n > 0) no = gcnNo(g, c, n);
        if (!no) { bad.push(i + 1); return; }
        rows.push({ no: normNo(no), name });
      }
    });
    const seen = new Set(), out = [], dup = [];
    rows.forEach((r) => { if (seen.has(r.no)) dup.push(r.no); else { seen.add(r.no); out.push(r); } });
    out.sort((a, b) => String(a.no).localeCompare(String(b.no), "ko", { numeric: true }));
    return { rows: out, bad, dup };
  }
  const rosterLabel = (r) => (r.g ? `${r.g}-${r.c}-${r.n}` : r.no);
  // 제출 답안과 명렬표 대조: "ok" | "name"(이름 다름) | "none"(명단에 없음) | ""(명렬표 없음)
  function matchSub(sub, rosterRows) {
    if (!rosterRows || !rosterRows.length) return { st: "" };
    const r = rosterRows.find((x) => x.no === sub.studentNo);
    if (!r) return { st: "none" };
    if (normName(r.name) !== normName(sub.name)) return { st: "name", rosterName: r.name };
    return { st: "ok" };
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

  // 모의고사 이름에 이미 학교 이름이 들어 있으면 학교 이름을 또 붙이지 않음
  const examTitle = (link, exam) => {
    const sc = (link?.school || "").trim(), t = (exam?.title || "").trim();
    const sq = (x) => x.replace(/\s+/g, "");
    if (sc && t && sq(t).includes(sq(sc))) return t;
    return [sc, t].filter(Boolean).join(" ");
  };

  window.OMR = { CIRCLE, esc, clone, rid, normNo, normName, gcnNo, idMode, who, parseRoster, rosterLabel, matchSub, Store, keySet, keyLabel, parseKeyText, keyToText, grade, maxScore, areaOf, toast, ask, alertBox, examTitle };
})();
