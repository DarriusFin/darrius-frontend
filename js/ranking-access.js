// The API independently authorizes each protected response.
(() => {
  const base = ["localhost", "127.0.0.1"].includes(location.hostname)
    ? "http://127.0.0.1:5000" : "https://api.darrius.ai";
  const options = { credentials: "include", cache: "no-store" };
  const panel = document.getElementById("rankingList") || document.getElementById("content");
  let generation = 0;
  function deny(status) {
    panel.textContent = status === 401 ? "Sign in to view rankings. " :
      status === 403 ? "An active subscription or trial is required. " :
      "Unable to verify access. Please try again. ";
    const link = document.createElement("a");
    link.href = "./";
    link.style.color = "inherit";
    link.textContent = "Back to Dashboard";
    panel.append(link);
  }
  window.fetchRanking = async path => {
    const id = ++generation;
    try {
      const check = await fetch(base + "/api/subscription/me", options);
      if (id !== generation) return null;
      if (!check.ok) { deny(check.status); return null; }
      const policy = await check.json();
      if (id !== generation) return null;
      if (policy.authenticated !== true || policy.has_access !== true) { deny(403); return null; }
      const response = await fetch(base + path, options);
      const data = await response.json();
      if (id !== generation) return null;
      if (response.status === 401 || response.status === 403) { deny(response.status); return null; }
      return {response, data};
    } catch (_) {
      if (id === generation) deny(503);
      return null;
    }
  };
  // Avoid restoring a previously logged-in user's rows from the back/forward cache.
  window.addEventListener("pagehide", () => { ++generation; panel.replaceChildren(); });
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden || !panel.querySelector(".rankingRow, .bigValue")) return;
    const id = generation;
    try {
      const check = await fetch(base + "/api/subscription/me", options);
      const policy = check.ok ? await check.json() : null;
      if (generation === id && (policy?.authenticated !== true || policy.has_access !== true)) {
        deny(check.ok ? 403 : check.status);
      }
    } catch (_) {
      if (generation === id) deny(503);
    }
  });
})();
