"use strict";
const $ = (id) => document.getElementById(id);
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

function say(text, good = false) {
  const el = $("msg");
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("good", good);
}

const form = $("createForm");
if (form) {
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = form.querySelector(".primary");
    btn.disabled = true;
    say("");
    try {
      const name = $("className").value.trim();
      const password = $("adminPass").value;
      if (!name) return say("Enter a class name.");
      if (password.length < 4) return say("Password must be at least 4 characters.");
      const res = await fetch("/api/classes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, password })
      });
      const data = await res.json().catch(() => null);
      if (!data || !data.ok) return say((data && data.message) || "Could not create class.");
      const origin = location.origin;
      $("studentLink").value = origin + data.link;
      $("adminLink").value = origin + `/admin.html?class=${encodeURIComponent(data.classId)}`;
      $("openStudent").href = data.link;
      $("openAdmin").href = `/admin.html?class=${encodeURIComponent(data.classId)}`;
      $("created").hidden = false;
      say("Class created. Share the student link with your class.", true);
    } catch (err) {
      say("Could not reach the server.");
    } finally {
      btn.disabled = false;
    }
  });
}

// Fairy lights
const garland = $("garland");
if (garland) {
  const lights = ["#ff5d6c", "#ffd166", "#5be0a3", "#7cc7ff"];
  for (let i = 0; i < Math.min(26, Math.floor(innerWidth / 34)); i++) {
    const bulb = document.createElement("i");
    bulb.style.setProperty("--c", lights[i % 4]);
    bulb.style.animationDelay = `${(i % 4) * 0.6}s`;
    garland.append(bulb);
  }
}

// Snow
const canvas = $("snow");
if (canvas) {
  const ctx = canvas.getContext("2d");
  let flakes = [];
  function resize() {
    canvas.width = innerWidth; canvas.height = innerHeight;
    flakes = Array.from({ length: Math.min(110, innerWidth / 9) }, () => ({ x: Math.random()*innerWidth, y: Math.random()*innerHeight, r: Math.random()*2.4+0.6, v: Math.random()*0.6+0.25 }));
  }
  function snow() {
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.fillStyle = "rgba(255,255,255,.7)";
    for (const f of flakes) { f.y = f.y > canvas.height ? -4 : f.y + f.v; f.x += Math.sin(f.y/45)*0.3; ctx.beginPath(); ctx.arc(f.x,f.y,f.r,0,7); ctx.fill(); }
    if (!calm) requestAnimationFrame(snow);
  }
  addEventListener("resize", () => { resize(); if (calm) snow(); });
  resize(); snow();
}
