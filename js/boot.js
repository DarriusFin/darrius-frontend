/* =========================================================
 * FILE: darrius-frontend/js/boot.js
 * DarriusAI · Boot / Wiring Module (Final, deduped) + TSLA default
 * - Wires UI events
 * - Starts ChartCore + Subscription modules
 * - Keeps subscription stable; does NOT touch backend secrets
 * ========================================================= */

(function () {
  "use strict";

  // ---------- helpers ----------
  const $ = (id) => document.getElementById(id);

  // ✅兼容 symbol / symbo1（你现在 HTML 里是 symbo1）
  function getSymbolEl() {
    return $("symbol") || $("symbo1") || null;
  }

  function safeText(el, text) {
    if (!el) return;
    el.textContent = text == null ? "" : String(text);
  }

  function isAdmin() {
    try {
      const p = new URLSearchParams(location.search);
      return p.get("admin") === "1";
    } catch (_) {
      return false;
    }
  }

  function setStatus(text, ok = true) {
    const badge = $("statusBadge");
    if (badge) badge.classList.toggle("bad", !ok);
    safeText($("statusText"), text);
  }

  function log(msg) {
    if (typeof window.log === "function") {
      window.log(msg);
      return;
    }
    if (isAdmin()) console.log("[BOOT]", msg);
  }

  function syncTfQuick(tf) {
    document.querySelectorAll(".tfBtn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tf === tf);
    });
  }

  function bindTfQuick(onTfSelected) {
    document.querySelectorAll(".tfBtn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tf = btn.dataset.tf;
        const tfSel = $("tf");
        if (tfSel) tfSel.value = tf;
        syncTfQuick(tf);
        if (typeof onTfSelected === "function") onTfSelected(tf);
      });
    });
  }

  function applyQueryParamsToUI() {
    try {
      const p = new URLSearchParams(location.search);
      const qsSym = p.get("symbol");
      const qsTf = p.get("tf");

      const symEl = getSymbolEl();
      if (qsSym && symEl) symEl.value = qsSym.toUpperCase();
      if (qsTf && Array.from($("tf").options).some(o => o.value === qsTf)) $("tf").value = qsTf;
    } catch (_) {}
  }

  // ---------- optional: share link ----------
  async function copyShareLink() {
    // ✅默认 TSLA
    const symEl = getSymbolEl();
    const sym = ((symEl?.value || "TSLA").trim().toUpperCase()) || "TSLA";
    const tf = $("tf")?.value || "1d";
    const url = `${location.origin}${location.pathname}?symbol=${encodeURIComponent(sym)}&tf=${encodeURIComponent(tf)}`;
    try {
      await navigator.clipboard.writeText(url);
      alert(
        (window.DARRIUS_T?.("shareLinkCopied") ||
          "Share link copied:") +
        "\n" +
        url
      );
    } catch (_) {
      prompt(
        window.DARRIUS_T?.("copyFailedManual") ||
        "Copy failed. Please copy the link manually:",
        url
      );
    }
  }

  // ---------- export png ----------
  function exportPNG() {
    try {
      if (
        window.ChartCore &&
        typeof window.ChartCore.exportPNG === "function"
      ) {
        window.ChartCore.exportPNG();
        return;
      }
    } catch (e) {
      console.error("Export failed:", e);
    }
  }

  // ---------- optional: affiliate entry ----------
  function openAffiliate() {
    const lang = document.documentElement.lang.startsWith('zh') ? 'zh' : 'en';
    window.location.href = '/referral-account.html?lang=' + lang;
  }

  // ---------- admin blocks ----------
  function enableAdminBlocksIfNeeded() {
    if (!isAdmin()) return;

    $("diagCard")?.classList.remove("hidden");
    $("paramRow")?.classList.remove("hidden");
    $("priceOverrideRow")?.classList.remove("hidden");

    log("Admin mode enabled (?admin=1)");
  }

  // ---------- main boot ----------
  function boot() {
    safeText($("yearNow"), String(new Date().getFullYear()));

    // ✅ 全站 API base（不在这里暴露算法）
    if (!window.API_BASE) window.API_BASE = "https://api.darrius.ai";

    enableAdminBlocksIfNeeded();
    // Deep links must wait for the current session's subscription response.
    const symEl = getSymbolEl();
    if (symEl) symEl.value = "TSLA";
    if ($("tf")) $("tf").value = "1d";
    syncTfQuick("1d");
    const params = new URLSearchParams(location.search);
    let pendingLink = params.has("symbol") || params.has("tf");
    let waiting = pendingLink;
    let owner = null;
    function reconcileChart() {
      const allowed = window.hasMarketAccess?.() === true;
      if (owner && (!allowed || owner !== window.__AUTH_USER_ID__)) {
        // Drop the old chart, overlays, and export state on sign-out or account change.
        document.documentElement.style.visibility = "hidden";
        location.reload();
        return;
      }
      if (allowed) owner = window.__AUTH_USER_ID__;
      if (allowed && pendingLink) {
        pendingLink = false;
        applyQueryParamsToUI();
        syncTfQuick($("tf").value);
      } else if (!waiting) return;
      waiting = false;
      window.ChartCore?.load();
    }
    window.addEventListener("darrius:subscription-status", reconcileChart);
    window.addEventListener("darrius:auth-changed", event => {
      if (!event.detail?.authenticated || (owner && owner !== event.detail.user_id)) reconcileChart();
    });
    window.addEventListener("pageshow", event => {
      if (event.persisted) location.reload();
    });
    window.addEventListener("pagehide", event => {
      if (owner && event.persisted) document.documentElement.style.visibility = "hidden";
    });
    document.addEventListener("visibilitychange", () => {
      if (owner && !document.hidden) window.Subscription?.refreshSubscriptionStatus();
    });

    // ---- ChartCore wiring ----
    if (!window.ChartCore) {
      setStatus(
        window.DARRIUS_T?.("chartCoreMissing") ||
        "ChartCore missing (js not loaded)",
        false
      );
      log("❌ ChartCore not found on window. Did you include /js/chart.core.js ?");
    } else {
      bindTfQuick(() => {
        if (typeof window.ChartCore.load === "function") window.ChartCore.load();
      });

      $("tgEMA")?.addEventListener("change", () => {
        if (typeof window.ChartCore.applyToggles === "function") window.ChartCore.applyToggles();
      });
      $("tgAux")?.addEventListener("change", () => {
        if (typeof window.ChartCore.applyToggles === "function") window.ChartCore.applyToggles();
      });

      $("loadBtn")?.addEventListener("click", () => {
        if (typeof window.ChartCore.load === "function") window.ChartCore.load();
      });

      $("rankEngineBtn")?.addEventListener("click", () => {
        if (!window.__AUTH_USER_ID__) {
          alert(
            window.DARRIUS_T?.("signInToCheckSubscription") ||
            "Sign in to view rankings."
          );
          return;
        }

        const policy = window.__ENTITLEMENT__;

        if (!policy) {
          alert(
            window.DARRIUS_T?.("accountAccessLoading") ||
            "Account access status is still loading. Please try again shortly."
          );
          return;
        }

        if (!window.hasMarketAccess?.()) {
          alert(
            window.DARRIUS_T?.("rankEngineLocked") ||
            "Rank Engine is not unlocked for this account. Please activate a subscription or trial first."
          );
          return;
        }

        window.location.href = "ranking.html";
      });

      // CSS owns the available height, including wrapped headers and banners.
      const syncMainHeight = () => {
        $("main")?.style.removeProperty("height");
      };

      syncMainHeight();
      window.addEventListener("resize", syncMainHeight);

      $("announcementRankBtn")?.addEventListener("click", () => {
        $("rankEngineBtn")?.click();
      });

      $("announcementCloseBtn")?.addEventListener("click", () => {
        const banner = $("updateAnnouncement");

        if (banner) banner.style.display = "none";
        syncMainHeight();
      });

      try {
        if (typeof window.ChartCore.init === "function") {
          window.ChartCore.init({
            chartElId: "chart",
            overlayElId: "sigOverlay",
            // ✅兼容你现在 HTML 的 symbo1
            symbolElIdPrimary: "symbol",
            symbolElIdFallback: "symbo1",
            tfElId: "tf",
            defaultSymbol: "TSLA",
            deferLoad: waiting,
          });
          if (waiting) window.setTimeout(() => { if (waiting) reconcileChart(); }, 5000);
          log("✅ ChartCore.init()");
        } else {
          log("⚠️ ChartCore.init missing; please ensure chart.core.js exposes init()");
        }
      } catch (e) {
        setStatus(
          window.DARRIUS_T?.("chartInitFailed") ||
          "Chart init failed",
          false
        );
        log("❌ ChartCore.init error: " + e.message);
      }
    }

    // ---- Subscription wiring (DO NOT TOUCH) ----
    if (!window.Subscription) {
      log("⚠️ Subscription module not found. Did you include /js/subscription.js ?");
    } else {
      try {
        if (typeof window.Subscription.attach === "function") {
          window.Subscription.attach();
          log("✅ Subscription.attach()");
        } else if (typeof window.Subscription.initPlans === "function") {
          window.Subscription.initPlans();
          log("✅ Subscription.initPlans()");
        } else {
          log("⚠️ Subscription has no attach/initPlans");
        }
      } catch (e) {
        log("❌ Subscription wiring error: " + e.message);
      }
    }

    $("copyLinkBtn")?.addEventListener("click", copyShareLink);
    $("exportBtn")?.addEventListener("click", exportPNG);
    $("referralCenterBtn")?.addEventListener("click", openAffiliate);

    setStatus(
      window.DARRIUS_T?.("dashboardReady") ||
      "Dashboard Ready",
      true
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }

  window.Boot = { boot };
})();
