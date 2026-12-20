(function () {
  const chat = document.getElementById("chat");
  const form = document.getElementById("form");
  const input = document.getElementById("input");
  const starters = document.getElementById("starters");
  const crisisBar = document.getElementById("crisisBar");
  const statusLine = document.getElementById("statusLine");
  const sendBtn = document.getElementById("send");
  let busy = false;
  let history = [];

  function addBubble(role, text) {
    const el = document.createElement("div");
    el.className = "bubble " + role;
    el.textContent = text;
    chat.appendChild(el);
    chat.scrollTop = chat.scrollHeight;
  }
  function setBusy(value) {
    busy = value;
    if (sendBtn) sendBtn.disabled = value;
  }

  addBubble("ro", "سلام، رو‌ام.\nاینجام. بگو.");
  history.push({ role: "assistant", content: "سلام، رو‌ام.\nاینجام. بگو." });

  async function handleSend(text) {
    const clean = String(text || "").trim();
    if (!clean || busy) return;
    setBusy(true);
    if (starters) starters.classList.add("hidden");
    addBubble("user", clean);
    input.value = "";
    if (statusLine) statusLine.textContent = "در حال پاسخ‌گویی…";

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: clean, history: history.slice(-12), stream: false })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || typeof data.reply !== "string" || !data.reply.trim()) {
        throw new Error(data.error || "chat_unavailable");
      }
      addBubble("ro", data.reply);
      history.push({ role: "user", content: clean }, { role: "assistant", content: data.reply });
      if (history.length > 24) history = history.slice(-24);
      const level = typeof data.safety === "number" ? data.safety : Number(data.safety?.level || 0);
      if (statusLine) statusLine.textContent = level >= 2 ? "اولویت: ایمنی" : data.source === "llm" ? "رو · مدل" : "رو · ایمنی";
      if (crisisBar) crisisBar.classList.toggle("hidden", level < 2);
    } catch {
      addBubble("ro", "الان نتونستم پاسخ معتبر رو از سرویس اصلی دریافت کنم. پاسخ جایگزین تولید نمی‌کنم تا چیزی رو به‌اشتباه به نام رو بهت نگم. لطفاً کمی بعد دوباره تلاش کن.");
      if (statusLine) statusLine.textContent = "اتصال به سرویس برقرار نشد";
      // Do not silently fall back to the unrelated local demo engine.
    } finally {
      setBusy(false);
      if (input) input.focus();
    }
  }

  form && form.addEventListener("submit", function (event) {
    event.preventDefault();
    handleSend(input.value);
  });
  if (starters) starters.addEventListener("click", function (event) {
    const button = event.target.closest("button[data-text]");
    if (button) handleSend(button.getAttribute("data-text"));
  });

  const btnNew = document.getElementById("btnNew");
  if (btnNew) btnNew.addEventListener("click", function () {
    chat.innerHTML = "";
    history = [];
    if (crisisBar) crisisBar.classList.add("hidden");
    if (starters) starters.classList.remove("hidden");
    if (statusLine) statusLine.textContent = "گفتگوی تازه";
    addBubble("ro", "از نو.\nبگو.");
    history.push({ role: "assistant", content: "از نو.\nبگو." });
  });
  if (input) input.focus();
})();
