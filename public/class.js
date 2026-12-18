"use strict";
const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const params = new URLSearchParams(location.search);
const classId = params.get("class");

async function api(path, body) {
  let res;
  try {
    res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) });
  } catch { throw new Error("Could not reach the server. Check your internet and try again."); }
  const data = await res.json().catch(() => null);
  if (!data) throw new Error("The server had a problem. Please tell the organiser.");
  return data;
}

function say(text, good = false) { $("msg").textContent = text; $("msg").classList.toggle("good", good); }
function showTab(name) {
  for (const t of ["register", "login"]) { $(t).hidden = t !== name; $(`tab-${t}`).setAttribute("aria-selected", t === name); }
  say("");
}
$("tab-register").onclick = () => showTab("register");
$("tab-login").onclick = () => showTab("login");

function onSubmit(formId, handler) {
  $(formId).addEventListener("submit", async (e) => {
    e.preventDefault();
    const button = e.target.querySelector(".primary");
    button.disabled = true; say("");
    try { await handler(); } catch (err) { say(err.message || "Something went wrong."); }
    finally { button.disabled = false; }
  });
}

function applyTheme(theme) {
  if (!theme || typeof theme !== 'object') return;
  const root = document.documentElement.style;
  if (theme.bg1) root.setProperty('--night', theme.bg1);
  if (theme.bg2) root.setProperty('--pine', theme.bg2);
  if (theme.accent) root.setProperty('--gold', theme.accent);
  if (theme.berry) root.setProperty('--berry', theme.berry);
  if (theme.cream) root.setProperty('--cream', theme.cream);
  if (theme.subtitle) { const el = document.querySelector('.sub'); if (el) el.textContent = theme.subtitle; }
  if (theme.title) { const el = document.querySelector('h1'); if (el) el.textContent = theme.title; }
  if (theme.snow === false) { const c = document.getElementById('snow'); if (c) c.style.display = 'none'; window.__noSnow = true; }
}

async function loadClass() {
  if (!classId) { say("Missing class link. Ask your class representative for the correct link."); return; }
  try {
    const [classRes, themeRes] = await Promise.all([
      fetch(`/api/classes/${encodeURIComponent(classId)}`),
      fetch(`/api/classes/${encodeURIComponent(classId)}/theme`)
    ]);
    const data = await classRes.json();
    const tdata = await themeRes.json().catch(() => ({}));
    if (!data.ok) { say(data.message || "Class not found."); return; }
    $("classLabel").textContent = data.class.name + " · Secret Santa";
    document.title = `Secret Santa · ${data.class.name}`;
    applyTheme(tdata.theme || {});
  } catch { say("Could not load class. Check the link."); }
}

onSubmit("register", async () => {
  if (!classId) return say("Missing class link.");
  const name = $("name").value.trim();
  const pin = $("pin1").value;
  if (!name) return say("Enter your name.");
  if (!/^\d{4,6}$/.test(pin)) return say("Your PIN must be 4 to 6 digits.");
  if (pin !== $("pin2").value) return say("The two PINs do not match.");
  const r = await api(`/api/classes/${encodeURIComponent(classId)}/register`, { name, pin });
  if (!r.ok) return say(r.message);
  $("register").reset();
  showTab("login");
  $("loginName").value = name;
  say(r.message, true);
});

onSubmit("login", async () => {
  if (!classId) return say("Missing class link.");
  const name = $("loginName").value.trim();
  const pin = $("pin").value;
  if (!name) return say("Enter your name.");
  const r = await api(`/api/classes/${encodeURIComponent(classId)}/login`, { name, pin });
  if (!r.ok) return say(r.message);
  $("login").reset();
  $("auth").hidden = true;
  $("result").hidden = false;
  $("me").textContent = r.name;
  $("waiting").hidden = !r.waiting;
  $("ready").hidden = r.waiting;
  if (r.waiting) { $("wait-text").textContent = r.message; $("count").textContent = r.count; }
  else { $("friend").textContent = r.friend_name; }
});

$("gift").onclick = () => {
  if ($("gift").classList.contains("open")) return;
  $("gift").classList.add("open");
  $("tap-text").textContent = "Surprise!";
  setTimeout(() => { $("tag").hidden = false; $("tag").scrollIntoView({ behavior: "smooth", block: "nearest" }); }, calm ? 0 : 450);
  if (calm) return;
  const colours = ["#e9b95b", "#b3263a", "#2f8f6b", "#fbf5e9"];
  for (let i = 0; i < 80; i++) {
    const c = document.createElement("i");
    c.className = "confetti";
    c.style.cssText = `left:${Math.random() * 100}vw;background:${colours[i % 4]};animation-duration:${2 + Math.random() * 2.5}s;animation-delay:${Math.random() * 0.6}s`;
    document.body.append(c); setTimeout(() => c.remove(), 6000);
  }
};

$("logout").onclick = () => {
  for (const id of ["me", "friend", "wait-text", "count"]) $(id).textContent = "";
  $("gift").classList.remove("open");
  $("tap-text").textContent = "Your friend is inside. Make sure nobody is peeking.";
  $("tag").hidden = true; $("result").hidden = true; $("auth").hidden = false; showTab("login");
};

// Fairy lights
const garland = $("garland");
const lights = ["#ff5d6c", "#ffd166", "#5be0a3", "#7cc7ff"];
for (let i = 0; i < Math.min(26, Math.floor(innerWidth / 34)); i++) { const bulb = document.createElement("i"); bulb.style.setProperty("--c", lights[i % 4]); bulb.style.animationDelay = `${(i % 4) * 0.6}s`; garland.append(bulb); }

// Snow
const canvas = $("snow"), ctx = canvas.getContext("2d");
let flakes = [];
function resize() { canvas.width = innerWidth; canvas.height = innerHeight; flakes = Array.from({ length: Math.min(110, innerWidth / 9) }, () => ({ x: Math.random()*innerWidth, y: Math.random()*innerHeight, r: Math.random()*2.4+0.6, v: Math.random()*0.6+0.25 })); }
function snow() { if (window.__noSnow) { ctx.clearRect(0,0,canvas.width,canvas.height); return; } ctx.clearRect(0,0,canvas.width,canvas.height); ctx.fillStyle = "rgba(255,255,255,.7)"; for (const f of flakes) { f.y = f.y > canvas.height ? -4 : f.y + f.v; f.x += Math.sin(f.y/45)*0.3; ctx.beginPath(); ctx.arc(f.x,f.y,f.r,0,7); ctx.fill(); } if (!calm) requestAnimationFrame(snow); }
addEventListener("resize", () => { resize(); if (calm) snow(); });
resize(); snow();
loadClass();
