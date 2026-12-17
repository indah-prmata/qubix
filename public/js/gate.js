(() => {
  const $ = (id) => document.getElementById(id);
  const scene = $("scene"), form = $("gate"), msg = $("msg"), meter = $("meter");
  const nameEl = $("name"), codeEl = $("code"), btn = $("enter");

  const pad = (n) => String(n).padStart(2, "0");
  const tick = () => { const d = new Date(); $("clock").textContent = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())} WIB`; };
  tick(); setInterval(tick, 1000);

  for (let i = 0; i < 16; i++) meter.appendChild(document.createElement("i"));
  codeEl.addEventListener("input", () => {
    scene.classList.remove("bad");
    [...meter.children].forEach((el, i) => el.classList.toggle("on", i < codeEl.value.length));
  });

  const say = (text, kind = "") => { msg.textContent = text; msg.className = "msg mono " + kind; };
  nameEl.value = localStorage.getItem("qhq-name") || "";
  (nameEl.value ? codeEl : nameEl).focus();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!nameEl.value.trim() || !codeEl.value) return say("Identitas dan kode akses wajib diisi.", "err");
    btn.disabled = true; say("Memverifikasi…");
    try {
      const res = await fetch("/api/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: nameEl.value.trim(), code: codeEl.value }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        scene.classList.remove("bad"); void scene.offsetWidth; scene.classList.add("bad");
        const left = typeof data.left === "number" ? ` Sisa percobaan: ${data.left}.` : "";
        say((data.error || "Akses ditolak.") + left, "err");
        codeEl.select(); btn.disabled = false; return;
      }
      localStorage.setItem("qhq-name", data.name);
      $("lockLed").className = "led on";
      $("lockState").classList.add("ok");
      $("lockState").querySelector(".mono").textContent = "TERBUKA";
      say(`Akses diterima. Selamat datang, ${data.name}.`, "ok");
      setTimeout(() => scene.classList.add("open"), 450);
      setTimeout(() => location.replace("/hq"), 1900);
    } catch {
      say("Server tidak merespons. Cek koneksi.", "err"); btn.disabled = false;
    }
  });
})();
