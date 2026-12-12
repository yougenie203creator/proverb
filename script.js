// =====================================================================
// script.js — 화면 동작 (브라우저에서 실행돼요)
// ★ 이 파일에는 API 키가 없어요. ★
// 속담을 같은 사이트의 서버 함수(/api/translate)로 보내고,
// 서버가 Gemini를 대신 호출해서 결과를 돌려줘요.
// =====================================================================

// ----- 설정값 (바꾸고 싶으면 여기만 고치세요) -----
const MAX_LEN = 30;           // 입력 최대 글자 수
const TIMEOUT_MS = 12000;     // 서버 응답을 기다리는 최대 시간 (서버가 Gemini를 9초 기다리므로 12초)
const COOLDOWN_SEC = 10;      // 오류 뒤 쉬는 시간 10초

// ----- 화면 요소 가져오기 -----
const chatEl  = document.getElementById("chat");
const formEl  = document.getElementById("form");
const inputEl = document.getElementById("phrase");
const countEl = document.getElementById("count");
const sendEl  = document.getElementById("send");

// ----- 상태 변수 (모두 메모리에만 있어요. 어떤 저장소에도 저장하지 않아요) -----
let busy = false;        // 응답을 기다리는 중인지
let cooldownLeft = 0;    // 남은 쿨다운 초
let cooldownTimer = null;

// =====================================================================
// 1. 오류 종류를 구분하기 위한 작은 도구
//    kind: rate_limit / network / timeout / empty
// =====================================================================
class MeaningError extends Error {
  constructor(kind) {
    super(kind);
    this.kind = kind;
  }
}

// =====================================================================
// 2. 서버 함수 호출: 성공 → { meaning, example } / 실패 → MeaningError
// =====================================================================
async function callServerProxy(phrase) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS); // 12초 넘으면 중단

  let res;
  try {
    res = await fetch("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phrase }),
      signal: controller.signal
    });
  } catch (err) {
    if (err && err.name === "AbortError") throw new MeaningError("timeout");
    throw new MeaningError("network");
  } finally {
    clearTimeout(timer);
  }

  let data = null;
  try { data = await res.json(); } catch (e) { data = null; }

  if (res.status === 429) throw new MeaningError("rate_limit");
  if (data && data.error === "timeout") throw new MeaningError("timeout");
  if (res.ok && data && typeof data.meaning === "string" && data.meaning.trim()) {
    return {
      meaning: data.meaning.trim(),
      example: typeof data.example === "string" ? data.example.trim() : ""
    };
  }
  if (res.ok) throw new MeaningError("empty");
  throw new MeaningError("network"); // 400, 405, 502, 503 등
}

// API 호출은 이 함수 하나로 모았어요.
function requestMeaning(phrase) {
  return callServerProxy(phrase);
}

// =====================================================================
// 3. 화면에 말풍선 만들기 (모든 글자는 textContent → HTML 삽입 방지)
// =====================================================================
function scrollToBottom() {
  chatEl.scrollTo({ top: chatEl.scrollHeight, behavior: "smooth" });
}

// 사용자(오른쪽 핑크) 말풍선
function addUserBubble(text) {
  const div = document.createElement("div");
  div.className = "msg-user";
  div.textContent = text;
  chatEl.appendChild(div);
  scrollToBottom();
}

// 선생님(왼쪽 흰색) 말풍선의 겉 틀
function createTeacherRow() {
  const row = document.createElement("div");
  row.className = "msg-ai";
  const avatar = document.createElement("div");
  avatar.className = "avatar";
  avatar.textContent = "👩‍🏫";
  avatar.setAttribute("aria-hidden", "true");
  const bubble = document.createElement("div");
  bubble.className = "bubble";
  row.append(avatar, bubble);
  chatEl.appendChild(row);
  scrollToBottom();
  return { row, bubble };
}

// 선생님의 짧은 글 말풍선 (환영, 오류 안내 등)
function addTeacherText(text) {
  const { bubble } = createTeacherRow();
  bubble.textContent = text;
}

// 결과 말풍선: [쉬운 뜻] 연두 배지 + [교실 속 예시] 핑크 배지
function addResultBubble(result) {
  const { bubble } = createTeacherRow();
  bubble.appendChild(makeSection("meaning", "쉬운 뜻", result.meaning));
  if (result.example) { // 속담이 아닌 입력이면 예시가 비어 있어요
    bubble.appendChild(makeSection("example", "교실 속 예시", result.example));
  }
}

function makeSection(kind, label, text) {
  const sec = document.createElement("div");
  sec.className = "section";
  const badge = document.createElement("span");
  badge.className = "badge " + kind;
  badge.textContent = label;
  const p = document.createElement("p");
  p.className = "text";
  p.textContent = text;
  sec.append(badge, p);
  return sec;
}

// 로딩 말풍선 (움직이는 점 + 안내 문구)
function addLoadingBubble() {
  const { row, bubble } = createTeacherRow();
  const dots = document.createElement("span");
  dots.className = "dots";
  dots.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 3; i++) dots.appendChild(document.createElement("span"));
  const label = document.createElement("span");
  label.textContent = "선생님이 쉬운 말로 바꾸고 있어요...";
  bubble.append(dots, label);
  return row;
}

// =====================================================================
// 4. 전송 버튼 상태 / 10초 쿨다운
// =====================================================================
function updateButton() {
  if (busy) {
    sendEl.disabled = true;
    sendEl.textContent = "생각 중...";
  } else if (cooldownLeft > 0) {
    sendEl.disabled = true;
    sendEl.textContent = cooldownLeft + "초 뒤에";
  } else {
    sendEl.disabled = false;
    sendEl.textContent = "뜻 알려주세요!";
  }
  sendEl.setAttribute("aria-label", sendEl.textContent);
}

function startCooldown() {
  cooldownLeft = COOLDOWN_SEC;
  updateButton();
  clearInterval(cooldownTimer);
  cooldownTimer = setInterval(() => {
    cooldownLeft -= 1;
    if (cooldownLeft <= 0) {
      cooldownLeft = 0;
      clearInterval(cooldownTimer);
    }
    updateButton();
  }, 1000);
}

// =====================================================================
// 5. 보내기 버튼 / Enter 키를 눌렀을 때
// =====================================================================
async function handleSend() {
  if (busy || cooldownLeft > 0) return; // 중복 전송 막기

  // 공백 제거 + 30자 넘으면 잘라 내기
  const phrase = inputEl.value.trim().slice(0, MAX_LEN);
  if (!phrase) { inputEl.focus(); return; } // 공백만 있으면 보내지 않음

  addUserBubble(phrase);
  inputEl.value = "";
  updateCount();
  busy = true;
  updateButton();
  const loadingRow = addLoadingBubble();

  try {
    const result = await requestMeaning(phrase);
    loadingRow.remove();
    addResultBubble(result);
  } catch (err) {
    loadingRow.remove();
    // 어떤 오류든 앱이 멈추지 않고, 다정한 안내 + 10초 쉬기
    addTeacherText("잠시 숨을 고르고 있어요! 10초 뒤에 다시 눌러주세요 😊");
    startCooldown();
  } finally {
    busy = false;
    updateButton();
  }
}

// 글자 수 표시 (n/30)
function updateCount() {
  if (inputEl.value.length > MAX_LEN) inputEl.value = inputEl.value.slice(0, MAX_LEN);
  countEl.textContent = inputEl.value.length + "/" + MAX_LEN;
}

// ----- 이벤트 연결 -----
formEl.addEventListener("submit", (e) => { e.preventDefault(); handleSend(); }); // Enter 키도 여기로 와요
inputEl.addEventListener("input", updateCount);

// 예시 속담 칩을 누르면 입력창에 채우기
document.querySelectorAll(".chip").forEach((chip) => {
  chip.addEventListener("click", () => {
    inputEl.value = chip.textContent.slice(0, MAX_LEN);
    updateCount();
    inputEl.focus();
  });
});

// 모바일 키보드가 올라와도 입력 바가 가려지지 않게 화면 높이를 맞춰 줘요
function fitHeight() {
  const h = window.visualViewport ? window.visualViewport.height : window.innerHeight;
  document.documentElement.style.setProperty("--app-h", h + "px");
  window.scrollTo(0, 0);
  scrollToBottom();
}
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", fitHeight);
  window.visualViewport.addEventListener("scroll", () => window.scrollTo(0, 0));
}
window.addEventListener("resize", fitHeight);

// ----- 첫 화면: 선생님 환영 말풍선 1개만 -----
addTeacherText("안녕하세요! 저는 몽글몽글 선생님이에요 🫧 어려운 속담이나 관용구를 하나 적어 주면, 쉬운 말로 바꿔서 알려 줄게요!");
updateButton();
updateCount();
