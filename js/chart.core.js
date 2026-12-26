/* =========================================================================
 * FILE: darrius-frontend/js/chart.core.js
 * Chart rendering only. Keep calculation, data requests and access rules separate.
 *  - Intraday TFs (5m/15m/30m/1h/4h): display in America/New_York
 *  - Higher TFs (1D/1W/1M): display DATE LABEL ONLY, NO timezone shift
 * ========================================================================= */

(function () {
  "use strict";

  // -----------------------------
  // Config
  // -----------------------------
  const API_BASE = (window.MARKET_API_BASE || window.API_BASE || "https://api.darrius.ai").replace(/\/+$/, "");

  const DEFAULTS = {
    symbol: "TSLA",
    tf: "1d",
    limit: 600,
  };

  const DISPLAY_TIMEZONE = "America/New_York";
  const DISPLAY_LOCALE = "en-US";

  // NOTE: 你要求“上涨趋势全绿/下跌趋势全红”
  // 这里用最小定义：close >= prevClose => UP(绿)，否则 DOWN(红)
  const TREND_COLORS = {
    up:   { body: "#00ff88", wick: "#00ff88", border: "#00ff88" },
    down: { body: "#ff4757", wick: "#ff4757", border: "#ff4757" },
  };

  // EMA/AUX 两条线区分颜色（可随时换）
  const LINE_COLORS = {
    ema: "#ffffff",   // 白
    aux: "#f5c542",   // 金黄
  };

  const BADGE_STYLE = {
    buyBg: "#f5c542", sellBg: "#df3048", buyText: "#000", sellText: "#fff",
  };

  // -----------------------------
  // DOM helpers
  // -----------------------------
  const $ = (id) => document.getElementById(id);

  function safeRun(tag, fn) {
    try { return fn(); }
    catch (e) {
      console.warn("[ChartCore]", tag, e);
      return null;
    }
  }

  function getElBy2(primaryId, fallbackId) {
    return $(primaryId) || $(fallbackId) || null;
  }

  function normSymbol(s) {
    return String(s || "").trim().toUpperCase() || DEFAULTS.symbol;
  }

  function getTF(tfElId) {
    return (($(tfElId)?.value || DEFAULTS.tf) + "").trim();
  }

  function setHint(msg) {
    safeRun("hint", () => {
      if ($("hintText")) $("hintText").textContent = msg;
    });
  }

  function snapshotHint(meta, stale = false) {
    const zh = document.documentElement.lang.startsWith("zh");
    const ts = Number(meta?.ts);
    if (!ts) return window.DARRIUS_T?.("marketSnapshotLoaded") || "Market snapshot loaded";
    const label = new Date(ts * 1000).toLocaleTimeString("en-GB", {
      timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", second: "2-digit"
    });
    return (stale ? (zh ? "更新失败 " : "Stale ") : (zh ? "快照 " : "Snapshot ")) + label + " ET";
  }

  function setTopText(sym, lastClose, meta) {
    safeRun("topText", () => {
      if ($("symText")) $("symText").textContent = sym;
      if ($("priceText") && lastClose != null) $("priceText").textContent = Number(lastClose).toFixed(Math.abs(lastClose)<1?4:2);
      setHint(window.hasMarketAccess?.() ? snapshotHint(meta, S.failures > 0) :
        window.DARRIUS_T?.("lockedSubscribeToUnlock") || "Locked: subscribe to unlock Symbol/Timeframe.");
    });
  }

  // -----------------------------
  // ✅ MINIMAL META BADGE
  // -----------------------------
  function updateMetaBadge(snap) {
    try {
      const meta = (snap && snap.meta) || {};
      const p = String(meta.provider || meta.effective_source || snap.source || "").toLowerCase();
      if (p === "demo") {
        window.__DATA_SOURCE_BADGE__ =
          window.DARRIUS_T?.("bucketDemo") ||
          "DEMO";
      }
      else if (p === "twelve") {
        const realTimeLabel =
          window.DARRIUS_T?.("dataRealTime") ||
          "REAL-TIME";

        window.__DATA_SOURCE_BADGE__ =
          realTimeLabel;
      }
      const el = document.getElementById("dataSourceBadge");
      if (el && window.__DATA_SOURCE_BADGE__) el.textContent = window.__DATA_SOURCE_BADGE__;
    } catch (e) {}
  }

  // -----------------------------
  // ✅ DataSource (UI -> query param)
  // -----------------------------
  function readSourceFromUI() {
    const el = $("dataSource");
    const v = (el && el.value ? String(el.value) : "").trim();
    if (!v) return "";
    if (v === "demo") return "demo";
    if (v === "twelve") return "twelve";
    if (v === "massive") return "massive";

    if (/third|3rd|delay|provider/i.test(v)) return "twelve";

    return v;
  }

  // -----------------------------
  // Snapshot schema compatibility
  // -----------------------------
  function normalizeSnapshot(raw) {
    const snap = raw && raw.data ? raw.data : raw;

    const ok = (snap && snap.ok === true) || (snap && snap.ok === 1);
    const bars = snap?.bars || snap?.candles || snap?.ohlcv || [];

    const ema_series = snap?.ema_series || snap?.ema || [];
    const aux_series = snap?.aux_series || snap?.aux || snap?.aux_series_fast || [];

    const signals = snap?.signals || snap?.sigs || snap?.markers || [];

    const meta = snap?.meta || {};
    const source = snap?.source || meta?.source || "backend";

    return { ok, bars, ema_series, aux_series, signals, meta, source };
  }

  // -----------------------------
  // Trend coloring for candles
  // -----------------------------
  function applyTrendColorsToBars(bars) {
    if (!Array.isArray(bars) || bars.length === 0) return bars;

    let prevClose = null;
    const out = [];

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i] || {};
      const close = Number(b.close);

      if (!Number.isFinite(close)) { out.push(b); continue; }

      const isUpTrend = (prevClose == null) ? true : (close >= prevClose);
      const c = isUpTrend ? TREND_COLORS.up : TREND_COLORS.down;

      out.push(Object.assign({}, b, {
        color: c.body,
        wickColor: c.wick,
        borderColor: c.border,
      }));

      prevClose = close;
    }
    return out;
  }

  // -----------------------------
  // Signals normalize helpers
  // -----------------------------
  function normSide(s) {
    const side = String(s?.side || s?.label || s?.text || "").trim();
    if (side === "B" || side === "S" || side === "eB" || side === "eS") return side;
    return "";
  }

  // -----------------------------
  // Signals -> markers (anchor only)
  // -----------------------------
  function mapSignalsToMarkers(signals) {
    const out = [];
    (signals || []).forEach((s) => {
      const side = normSide(s);
      const t = Number(s?.time);
      if (!t || !side) return;

      const isBuy = (side === "B" || side === "eB");
      const isSell = (side === "S" || side === "eS");
      if (!isBuy && !isSell) return;

      out.push({
        time: t,
        position: isBuy ? "belowBar" : "aboveBar",
        shape: "circle",
        color: "transparent", // Keep chart autoscaling, draw each visible signal just once.
        text: "",
        size: 1,
      });
    });
    return out;
  }

  function setSeriesMarkersCompat(series, markers) {
    const LW = window.LightweightCharts;

    if (series && typeof series.setMarkers === "function") {
      series.setMarkers(markers || []);
      return;
    }

    if (LW && typeof LW.createSeriesMarkers === "function") {
      if (!series.__markersHandle) {
        series.__markersHandle = LW.createSeriesMarkers(series, markers || []);
      } else if (typeof series.__markersHandle.setMarkers === "function") {
        series.__markersHandle.setMarkers(markers || []);
      }
      return;
    }

    throw new Error("markers_api_missing (no setMarkers/createSeriesMarkers)");
  }

  // -----------------------------
  // Signal overlay shared by desktop, mobile and PNG exports
  // -----------------------------
  const BadgeOverlay = (() => {
    const state = {
      el: null,
      chartEl: null,
      canvas: document.createElement("canvas"),
      bars: [],
      byTime: new Map(),
      labels: new Map(),
      indexes: [[], []],
      minSpacing: 0.5,
      subscribed: false,
    };

    function ensureOverlay(chartEl) {
      if (!chartEl) return null;

      const cs = window.getComputedStyle(chartEl);
      if (cs.position === "static") chartEl.style.position = "relative";

      if (state.el && state.el.parentNode === chartEl) return state.el;

      const el = document.createElement("div");
      el.id = "darriusSigBadgeOverlay";
      el.style.position = "absolute";
      el.style.left = "0";
      el.style.top = "0";
      el.style.right = "0";
      el.style.bottom = "0";
      el.style.pointerEvents = "none";
      el.style.zIndex = "20";
      chartEl.appendChild(el);

      state.canvas.setAttribute("role", "img");
      state.canvas.style.display = "block";
      el.appendChild(state.canvas);

      state.el = el;
      state.chartEl = chartEl;
      return el;
    }

    function normalizeSignals(signals) {
      const items = [];

      (signals || []).forEach((s) => {
        const side = normSide(s);
        const time = Number(s?.time);
        if (!side || !time) return;

        const isBuy = (side === "B" || side === "eB");
        const isSell = (side === "S" || side === "eS");
        if (!isBuy && !isSell) return;

        items.push({
          side,
          time,
          isBuy,
          isSell,
          isMain: (side === "B" || side === "S"),
          isLastTwo: false,
        });
      });

      items.sort((a, b) => (a.time - b.time));
      const n = items.length;
      if (n >= 1) items[n - 1].isLastTwo = true;
      if (n >= 2) items[n - 2].isLastTwo = true;

      return items;
    }

    // Pack one side in time order. Pool neighboring labels until their
    // centers are at least one pitch apart, without moving their wick anchors.
    function badgeMetrics(width) {
      const desktop = !compact.matches;
      const radius = desktop ? 14 : 12;
      const step = desktop ? 34 : width < 285 ? 26 : 29;
      const edge = radius + 2;
      const capacity = 1 + Math.floor((width - 2 * edge) / step);
      return {desktop, radius, step, edge, capacity};
    }
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

    function packRow(row, width, pitch, edge) {
      const groups = [];
      for (let i = 0; i < row.length; i++) {
        let start = i, sum = row[i].anchorX - i * pitch;
        while (groups.length && groups.at(-1).mean > sum / (i - start + 1)) {
          const prev = groups.pop();
          start = prev.start;
          sum += prev.sum;
        }
        groups.push({ start, sum, mean: sum / (i - start + 1) });
      }
      const end = width - edge - (row.length - 1) * pitch;
      groups.forEach((group, idx) => {
        const base = clamp(group.mean, edge, end);
        const limit = groups[idx + 1]?.start ?? row.length;
        for (let i = group.start; i < limit; i++) row[i].x = base + i * pitch;
      });
    }

    // If a desktop cluster would push a label several candles away,
    // alternate the labels across two rows. The second row's stems pass
    // through the gaps in the first row instead of crossing its labels.
    function staggerDesktop(side, width, step, edge, capacity) {
      if (side.length <= capacity) packRow(side, width, step, edge);
      for (let first = 0; first < side.length;) {
        let end = first + 1;
        while (end < side.length && (side.length > capacity ||
          side[end].x - side[end - 1].x <= step + 0.5)) end++;
        const group = side.slice(first, end);
        if (side.length > capacity || group.some(p => Math.abs(p.x - p.anchorX) > 56)) {
          packRow(group, width, step / 2, edge);
          let level = 0;
          for (let i = 0; i < group.length; i++) {
            level = i && group[i].x - group[i - 1].x < step - 0.01 ? 1 - level : 0;
            group[i].level = level;
          }
        }
        first = end;
      }
    }

    function arrangeBadges(points, candles, width, height, spacing) {
      const {desktop, radius, step, edge, capacity} = badgeMetrics(width);
      for (const buy of [false, true]) {
        const side = points.filter(p => p.isBuy === buy);
        if (!side.length) continue;
        const stagger = desktop && height >= 220;
        if (stagger) staggerDesktop(side, width, step, edge, capacity);
        const lanes = stagger ? 1 : Math.ceil(side.length / capacity);
        const dir = buy ? 1 : -1;
        for (let level = 0; level < lanes; level++) {
          const row = side.filter((_, i) => i % lanes === level);
          if (!stagger) packRow(row, width, step, edge);
          for (const p of row) {
            // Cover the entire route to the candle, including adjacent wicks.
            const pad = radius + spacing / 2 + 1;
            const left = Math.min(p.x, p.anchorX) - pad;
            const right = Math.max(p.x, p.anchorX) + pad;
            let outside = p.anchorY;
            for (const c of candles) {
              if (c.x < left || c.x > right) continue;
              outside = buy ? Math.max(outside, c.low) : Math.min(outside, c.high);
            }
            p.outside = outside;
          }
          // Neighbors share a clear exit level. Stems run along their own
          // x coordinates, then fan out in order above/below the wicks.
          for (let start = 0; start < row.length;) {
            let end = start + 1, outside = row[start].outside, shift = 0;
            while (end < row.length && row[end].x - row[end-1].x <= step + 0.5) {
              outside = buy ? Math.max(outside, row[end].outside) : Math.min(outside, row[end].outside);
              end++;
            }
            for (let i = start; i < end; i++) shift = Math.max(shift, Math.abs(row[i].x - row[i].anchorX));
            const gap = Math.min(32, 12 + shift * 0.42);
            let y = clamp(outside + dir * (radius + gap), edge, height - edge);
            const twoRows = stagger && row.slice(start, end).some(p => p.level);
            if (twoRows) {
              y = clamp(y, buy ? edge : edge + step, buy ? height - edge - step : height - edge);
            }
            if (lanes > 1) {
              // Separate bands even when the entire chart is zoomed out.
              const inset = edge + (lanes - 1 - level) * (desktop ? step : 29);
              y = buy ? height - inset : inset;
            }
            for (let i = start; i < end; i++) {
              row[i].y = y + (row[i].level ? dir * step : 0);
              if (row[i].level) row[i].via = y - dir * radius;
              row[i].elbow = outside + dir * 5;
              row[i].radius = desktop ? (row[i].isMain ? radius : 12) : (step === 26 ? 11 : radius);
            }
            start = end;
          }
        }
      }
      return points;
    }

    function paintBadges(ctx, points) {
      ctx.save();
      ctx.lineJoin = "round";
      ctx.lineWidth = 1.25;
      for (const p of points) {
        const dir = p.isBuy ? 1 : -1;
        ctx.strokeStyle = ctx.fillStyle = p.isBuy ? "#ffcf52" : "#ff7985";
        const y = p.anchorY + dir * 3;
        ctx.beginPath();
        ctx.moveTo(p.anchorX, y);
        const target = p.y - dir * (p.radius - 1);
        const bend = dir * ((p.via ?? target) - p.elbow) < 5 ? y : p.elbow;
        ctx.lineTo(p.anchorX, bend);
        if (p.via != null) ctx.lineTo(p.x, p.via);
        ctx.lineTo(p.x, target);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(p.anchorX, y, 2, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const p of points) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
        ctx.lineWidth = 4;
        ctx.strokeStyle = "#0d1521";
        ctx.stroke();
        ctx.fillStyle = p.isBuy ? BADGE_STYLE.buyBg : BADGE_STYLE.sellBg;
        ctx.fill();
        const recent = !compact.matches && p.isLastTwo;
        ctx.lineWidth = recent ? 2 : 1;
        ctx.strokeStyle = recent ? "#fff" : p.isBuy ? "#ffe5a2" : "#ffb8bf";
        ctx.stroke();
        ctx.fillStyle = p.isBuy ? BADGE_STYLE.buyText : BADGE_STYLE.sellText;
        ctx.font = compact.matches
          ? (p.isMain ? "750 13px system-ui" : "700 12px system-ui")
          : (p.isMain ? "750 15px system-ui" : "700 13px system-ui");
        ctx.fillText(p.side, p.x, p.y + 0.5);
      }
      ctx.restore();
    }

    function renderBadges(chart, series) {
      if (!state.el) return;
      const ts = chart.timeScale();
      const width = ts.width(), height = state.chartEl.clientHeight - ts.height();
      const {edge} = badgeMetrics(width);
      if (width < 2 * edge || height < 2 * edge) return;
      const range = ts.getVisibleLogicalRange();
      if (!range) return;
      const spacing = width / (range.to - range.from + 1);
      const candles = [], points = [];
      // Project actual timestamps. At sub-pixel spacing the last visible
      // candle center can fall outside the rounded logical range.
      let from = 0, to = state.bars.length;
      while (from < to) {
        const mid = (from + to) >>> 1;
        if (ts.timeToCoordinate(state.bars[mid].time) < -spacing) from = mid + 1;
        else to = mid;
      }
      for (let i = from; i < state.bars.length; i++) {
        const bar = state.bars[i];
        const x = ts.timeToCoordinate(bar.time);
        if (x == null) continue;
        if (x > width + spacing) break;
        const high = series.priceToCoordinate(bar.high);
        const low = series.priceToCoordinate(bar.low);
        if (high == null || low == null) continue;
        candles.push({x, high, low});
        if (x < 0 || x > width) continue;
        for (const signal of state.byTime.get(Number(bar.time)) || []) {
          points.push({...signal, anchorX:x, anchorY:signal.isBuy ? low : high});
        }
      }
      const canvas = state.canvas, ratio = window.devicePixelRatio || 1;
      const w = Math.round(width * ratio), h = Math.round(height * ratio);
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
        canvas.style.width = width + "px";
        canvas.style.height = height + "px";
      }
      const ctx = canvas.getContext("2d");
      ctx.setTransform(w / width, 0, 0, h / height, 0, 0);
      ctx.clearRect(0, 0, width, height);
      paintBadges(ctx, arrangeBadges(points, candles, width, height, spacing));
      const label = points.map(p => {
        if (!state.labels.has(p.time)) state.labels.set(p.time, formatDisplayTimeByTF(p.time));
        return p.side + " " + state.labels.get(p.time);
      }).join(", ");
      if (canvas.getAttribute("aria-label") !== label) canvas.setAttribute("aria-label", label);
    }

    // At the most compressed zoom, leave enough slots for every signal.
    // Typical sparse data keeps the chart library's default minimum.
    function updateZoomLimit(chart) {
      const ts = chart.timeScale(), width = ts.width();
      const height = state.chartEl.clientHeight - ts.height();
      let minBarSpacing = 0.5;
      const {desktop, step, edge, capacity} = badgeMetrics(width);
      if (width >= 2 * edge && height > 0) {
        const maxRows = height >= 220 ? 2 : 1;
        const limit = desktop && maxRows > 1
          ? 1 + Math.floor((width - 2 * edge) / (step / 2))
          : capacity * maxRows;
        for (const indexes of state.indexes) {
          for (let i = limit; i < indexes.length; i++) {
            const span = indexes[i] - indexes[i - limit];
            if (span > 0) minBarSpacing = Math.max(minBarSpacing, (width + 1) / span);
          }
        }
      }
      if (state.minSpacing !== minBarSpacing) {
        // Release only a density-imposed zoom when the data gets sparser.
        // Preserve a user's closer zoom and panned history.
        const range = ts.getVisibleLogicalRange();
        const refit = desktop && minBarSpacing < state.minSpacing && range &&
          Math.abs(width / (range.to - range.from + 1) - state.minSpacing) < 0.01 &&
          Math.abs(ts.scrollPosition()) < 0.1;
        state.minSpacing = minBarSpacing;
        ts.applyOptions({minBarSpacing});
        if (refit) ts.fitContent();
      }
    }

    function subscribeIfNeeded(chart, candleSeries) {
      if (state.subscribed) return;
      state.subscribed = true;

      let pending = false;
      function schedule() {
        if (pending) return;
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          safeRun("badge_redraw", () => renderBadges(chart, candleSeries));
        });
      }
      safeRun("badge_subscribe", () => {
        const resize = () => {
          updateZoomLimit(chart);
          schedule();
        };
        chart.timeScale().subscribeSizeChange(resize);
        chart.timeScale().subscribeVisibleLogicalRangeChange(schedule);
        state.observer = new ResizeObserver(resize);
        state.observer.observe(state.chartEl);
        compact.addEventListener("change", resize);
        state.chartEl.addEventListener("pointerup", schedule);
        state.chartEl.addEventListener("wheel", schedule, {passive:true});
        // The price axis can be dragged independently of the time range.
        state.chartEl.addEventListener("pointermove", e => {
          if (e.buttons) schedule();
        });
        state.chartEl.addEventListener("dblclick", schedule);
        window.addEventListener("resize", schedule);
      });
    }

    function update(chart, candleSeries, chartEl, signals, bars) {
      return safeRun("badge_update", () => {
        const el = ensureOverlay(chartEl);
        if (!el) return;

        state.bars = bars;
        state.byTime.clear();
        state.labels.clear();
        state.indexes = [[], []];
        for (const item of normalizeSignals(signals)) {
          if (!state.byTime.has(item.time)) state.byTime.set(item.time, []);
          state.byTime.get(item.time).push(item);
        }
        bars.forEach((bar, i) => {
          for (const item of state.byTime.get(Number(bar.time)) || []) {
            state.indexes[Number(item.isBuy)].push(i);
          }
        });
        updateZoomLimit(chart);

        renderBadges(chart, candleSeries);
        subscribeIfNeeded(chart, candleSeries);
      });
    }

    function exportBadges(ctx, chart, series) {
      if (!state.el) return;
      renderBadges(chart, series);
      const ratio = ctx.canvas.width / state.chartEl.clientWidth;
      ctx.drawImage(state.canvas, 0, 0, chart.timeScale().width() * ratio,
        (state.chartEl.clientHeight - chart.timeScale().height()) * ratio);
    }
    return { update, exportBadges };
  })();

  // -----------------------------
  // ChartCore internal state
  // -----------------------------
  const S = {
    chart: null,
    candle: null,
    ema: null,
    aux: null,
    ro: null,

    opts: {
      chartElId: "chart",
      symbolElIdPrimary: "symbol",
      symbolElIdFallback: "symbo1",
      tfElId: "tf",
      defaultSymbol: "TSLA",
    },

    toggles: {
      ema: true,
      aux: true,
    },

    lastSnapshot: null,
    signalTools: null,
    loadVersion: 0,
    refreshTimer: null,
    target: null,
    request: null,
    failures: 0,
  };

  document.addEventListener(
    "darrius:language-changed",
    () => {
      if (S.lastSnapshot) {
        updateMetaBadge(S.lastSnapshot);
        if (S.target && !S.request) setHint(snapshotHint(S.lastSnapshot.meta, S.failures > 0));
      }
    }
  );

  // -----------------------------
  // Time display helpers
  // - Intraday TFs: convert to New York time
  // - 1D / 1W / 1M: show date label only, no timezone shift
  // -----------------------------
  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function normalizeTFName(tf) {
    return String(tf || "").trim().toLowerCase();
  }

  function isDateOnlyTF(tf) {
    const t = normalizeTFName(tf);
    return t === "1d" || t === "1w" || t === "1m";
  }

  function getCurrentTFSafe() {
    try {
      return normalizeTFName(
        (S && S.lastSnapshot && S.lastSnapshot.tf) ||
        getTF(S.opts.tfElId) ||
        DEFAULTS.tf
      );
    } catch (e) {
      return normalizeTFName(DEFAULTS.tf);
    }
  }

  function isBusinessDayObj(v) {
    return !!v && typeof v === "object" &&
      Number.isFinite(Number(v.year)) &&
      Number.isFinite(Number(v.month)) &&
      Number.isFinite(Number(v.day));
  }

  function extractDateLabel(time) {
    // businessDay: { year, month, day }
    if (isBusinessDayObj(time)) {
      return `${time.year}-${pad2(time.month)}-${pad2(time.day)}`;
    }

    // yyyy-mm-dd
    if (typeof time === "string" && /^\d{4}-\d{2}-\d{2}$/.test(time.trim())) {
      return time.trim();
    }

    // unix seconds / numeric string -> use UTC calendar date only
    let d = null;

    if (typeof time === "number" && Number.isFinite(time)) {
      d = new Date(time * 1000);
    } else if (typeof time === "string" && /^\d+$/.test(time.trim())) {
      d = new Date(Number(time.trim()) * 1000);
    } else if (typeof time === "string" && time.trim()) {
      const tmp = new Date(time.trim());
      if (!Number.isNaN(tmp.getTime())) d = tmp;
    }

    if (!d || Number.isNaN(d.getTime())) return "";

    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
  }

  function toIntradayDate(time) {
    if (typeof time === "number" && Number.isFinite(time)) {
      return new Date(time * 1000);
    }

    if (typeof time === "string" && time.trim()) {
      const s = time.trim();

      if (/^\d+$/.test(s)) {
        const n = Number(s);
        if (Number.isFinite(n)) return new Date(n * 1000);
      }

      const d = new Date(s);
      if (!Number.isNaN(d.getTime())) return d;
    }

    return null;
  }

  function getNYParts(date) {
    if (!(date instanceof Date) || Number.isNaN(date.getTime())) return null;

    const parts = new Intl.DateTimeFormat(DISPLAY_LOCALE, {
      timeZone: DISPLAY_TIMEZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);

    const map = {};
    for (const p of parts) {
      if (p.type !== "literal") map[p.type] = p.value;
    }
    return map;
  }

  function formatDisplayTimeByTF(time) {
    const tf = getCurrentTFSafe();

    // ✅ 1D / 1W / 1M: date label only, NO timezone shift
    if (isDateOnlyTF(tf)) {
      return extractDateLabel(time);
    }

    // ✅ intraday: New York time
    const d = toIntradayDate(time);
    const p = getNYParts(d);
    if (!p) return "";

    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
  }

  function formatTickByTF(time) {
    const tf = getCurrentTFSafe();

    // ✅ 1D / 1W / 1M: date label only
    if (isDateOnlyTF(tf)) {
      return extractDateLabel(time);
    }

    // ✅ intraday: HH:mm
    const d = toIntradayDate(time);
    const p = getNYParts(d);
    if (!p) return "";

    return `${p.hour}:${p.minute}`;
  }

  // -----------------------------
  // Ensure chart (v4/v5 compatible)
  // -----------------------------
  const compact = matchMedia("(max-width: 760px), (max-width: 960px) and (pointer: coarse)");
  function ensureChart() {
    if (S.chart && S.candle) return true;

    const LW = window.LightweightCharts;
    if (!LW) {
      console.error("[ChartCore] LightweightCharts missing. Add CDN script before chart.core.js");
      return false;
    }

    const el = $(S.opts.chartElId);
    if (!el) {
      console.error("[ChartCore] Missing chart container #" + S.opts.chartElId);
      return false;
    }

    const chart = LW.createChart(el, {
      layout: { background: { color: "transparent" }, textColor: "#d1d4dc" },
      grid: { vertLines: { color: "transparent" }, horzLines: { color: "transparent" } },

      localization: {
        locale: "en-US",
        timeFormatter: (time) => formatDisplayTimeByTF(time),
      },

      timeScale: {
        timeVisible: true,
        secondsVisible: false,
        tickMarkFormatter: (time) => {
          try {
            return formatTickByTF(time);
          } catch (e) {
            return "";
          }
        },
      },

      rightPriceScale: { borderVisible: false },
      crosshair: { mode: 1 },
    });

    let candle;
    if (typeof chart.addCandlestickSeries === "function") {
      candle = chart.addCandlestickSeries({
        upColor: TREND_COLORS.up.body,
        downColor: TREND_COLORS.down.body,
        wickUpColor: TREND_COLORS.up.wick,
        wickDownColor: TREND_COLORS.down.wick,
        borderVisible: false,
      });
    } else if (typeof chart.addSeries === "function" && LW.CandlestickSeries) {
      candle = chart.addSeries(LW.CandlestickSeries, {
        upColor: TREND_COLORS.up.body,
        downColor: TREND_COLORS.down.body,
        wickUpColor: TREND_COLORS.up.wick,
        wickDownColor: TREND_COLORS.down.wick,
        borderVisible: false,
      });
    } else {
      console.error("[ChartCore] Candlestick series API missing");
      return false;
    }

    function addLine(opts) {
      if (typeof chart.addLineSeries === "function") return chart.addLineSeries(opts);
      if (typeof chart.addSeries === "function" && LW.LineSeries) return chart.addSeries(LW.LineSeries, opts);
      throw new Error("line_api_missing");
    }

    const ema = addLine({ lineWidth: 2, color: LINE_COLORS.ema });
    const aux = addLine({ lineWidth: 2, color: LINE_COLORS.aux });

    safeRun("applyLineColors", () => {
      ema.applyOptions ? ema.applyOptions({ color: LINE_COLORS.ema }) : null;
      aux.applyOptions ? aux.applyOptions({ color: LINE_COLORS.aux }) : null;
    });

    // Preserve horizontal exploration when a mobile browser toolbar or keyboard resizes.
    let wasCompact;
    function fit() {
      const r = el.getBoundingClientRect();
      chart.applyOptions({
        width: Math.max(1, Math.floor(r.width)),
        height: Math.max(1, Math.floor(r.height)),
      });
      if (compact.matches !== wasCompact) {
        chart.applyOptions({
          handleScroll: { vertTouchDrag: !compact.matches },
          rightPriceScale: { scaleMargins: { top: 0.16, bottom: 0.16 } },
        });
        if (compact.matches) {
          chart.timeScale().applyOptions({ barSpacing: 7, rightOffset: 2 });
        } else if (wasCompact) {
          chart.timeScale().applyOptions({ rightOffset: 0 });
        }
      }
      wasCompact = compact.matches;
      if (!compact.matches) chart.timeScale().fitContent();
    }

    let pendingRange = false;
    chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
      if (!compact.matches || pendingRange) return;
      pendingRange = true;
      requestAnimationFrame(() => {
        pendingRange = false;
        window.dispatchEvent(new Event("darrius:mobile-range"));
      });
    });
    S.ro = new ResizeObserver(() => fit());
    S.ro.observe(el);
    window.addEventListener("resize", fit);

    S.chart = chart;
    S.candle = candle;
    S.ema = ema;
    S.aux = aux;

    return true;
  }

  function readSymbolFromUI() {
    const symEl = getElBy2(S.opts.symbolElIdPrimary, S.opts.symbolElIdFallback);
    const v = symEl ? symEl.value : "";
    return normSymbol(v || S.opts.defaultSymbol || DEFAULTS.symbol);
  }

  // -----------------------------
  // Network: fetch snapshot
  // -----------------------------
  async function fetchSnapshot(symbol, tf, limit, member, source, signal) {
    const endpoint = member ? "signal-snapshot" : "snapshot";

    const url =
      `${API_BASE}/api/market/${endpoint}?symbol=${encodeURIComponent(symbol)}` +
      `&tf=${encodeURIComponent(tf)}` +
      `&limit=${encodeURIComponent(String(limit || DEFAULTS.limit))}` +
      (source ? `&source=${encodeURIComponent(source)}` : "");

    console.log("[ChartCore] FETCH", url);

    let resp, text;
    try {
      resp = await fetch(url, { method: "GET", mode: "cors", cache: "no-store", credentials: "include", signal });
      if (signal.aborted) throw new Error("snapshot_cancelled");
      if ((resp.status === 401 || resp.status === 403) && window.hasMarketAccess?.()) {
        window.__ENTITLEMENT__ = null;
        window.dispatchEvent(new CustomEvent("darrius:subscription-status", {detail:null}));
      }
      const ct = (resp.headers.get("content-type") || "").toLowerCase();
      text = await resp.text();

      if (!resp.ok) {
        console.error("[ChartCore] HTTP", resp.status, resp.statusText, "BODY:", text.slice(0, 500));
        throw new Error(`snapshot_http_${resp.status}`);
      }

      if (ct.includes("application/json") || text.trim().startsWith("{") || text.trim().startsWith("[")) {
        return JSON.parse(text);
      }

      console.error("[ChartCore] Non-JSON response:", ct, text.slice(0, 300));
      throw new Error("snapshot_non_json");
    } catch (e) {
      console.error("[ChartCore] FETCH_FAIL", e && e.message ? e.message : e, "URL:", url);
      if (String(e && e.message || "").toLowerCase().includes("failed to fetch")) {
        console.error("[ChartCore] Tip: If Postman works but browser fails => likely CORS. Check response headers: access-control-allow-origin");
      }
      throw e;
    }
  }

  function renderSnapshot(symbol, tf, rawSnap, signalTools = null) {
    const snap = normalizeSnapshot(rawSnap);
    if (!snap.ok) throw new Error("snapshot_not_ok");

    updateMetaBadge(snap);

    let bars = snap.bars || [];
    if (!bars.length) throw new Error("no_bars");

    bars = applyTrendColorsToBars(bars);

    const last = bars[bars.length - 1];
    const precision = Math.abs(last.close) < 1 ? 4 : 2;
    if (precision !== (S.precision || 2)) {
      for (const series of [S.candle, S.ema, S.aux]) {
        series.applyOptions({priceFormat:{type:"price",precision,minMove:precision === 4 ? 0.0001 : 0.01}});
      }
    }
    S.precision = precision;
    S.candle.setData(bars);
    setTopText(symbol, last && last.close, snap.meta);

    const tgEMA = $("tgEMA");
    const tgAux = $("tgAux");
    if (tgEMA) S.toggles.ema = !!tgEMA.checked;
    if (tgAux) S.toggles.aux = !!tgAux.checked;

    const emaSeries = snap.ema_series || [];
    const auxSeries = snap.aux_series || [];

    if (S.toggles.ema && emaSeries.length) S.ema.setData(emaSeries);
    else S.ema.setData([]);

    if (S.toggles.aux && auxSeries.length) S.aux.setData(auxSeries);
    else S.aux.setData([]);

    const snapshot = {
      ok: true,
      symbol,
      tf,
      bars,
      ema_series: emaSeries,
      aux_series: auxSeries,
      signals: snap.signals || [],
      meta: snap.meta || {},
      source: snap.source || "backend",
      ts: Date.now(),
    };

    if (compact.matches &&
        (S.lastSnapshot?.symbol !== symbol || S.lastSnapshot?.tf !== tf)) {
      S.chart.timeScale().scrollToPosition(2, false);
    }
    S.lastSnapshot = snapshot;
    S.signalTools = signalTools;
    window.__DARRIUS_CHART_STATE__ = snapshot;

    window.DarriusChart = {
      timeToX: (t) => safeRun("timeToX", () => S.chart.timeScale().timeToCoordinate(t)),
      priceToY: (p) => safeRun("priceToY", () => S.candle.priceToCoordinate(p)),
      getSnapshot: () => (window.__DARRIUS_CHART_STATE__ || null),

      formatDisplayTime: (t) => formatDisplayTimeByTF(t),
      formatDisplayDate: (t) => extractDateLabel(t),
    };

    // Filtering changes the visible markers only. All consumers keep the raw snapshot.
    const draw = (signals) => {
      if (S.lastSnapshot !== snapshot) return;
      safeRun("signalMarkers", () => setSeriesMarkersCompat(S.candle, mapSignalsToMarkers(signals)));
      safeRun("badgeOverlay", () => BadgeOverlay.update(S.chart, S.candle, $(S.opts.chartElId), signals, snapshot.bars));
    };
    const locate = (index) => {
      if (S.lastSnapshot !== snapshot) return;
      const scale = S.chart.timeScale();
      const range = scale.getVisibleLogicalRange();
      const span = range ? range.to - range.from : 55;
      scale.scrollToPosition(Math.min(2, index + span * .48 - (snapshot.bars.length - 1)), false);
      if (matchMedia("(max-width:1180px)").matches) $("chartPanel")?.scrollIntoView({block:"start"});
    };
    if (!safeRun("signalPanel", () => window.DarriusSignals?.bind(snapshot,draw,locate,signalTools))) draw(snapshot.signals);

    safeRun("emit", () => {
      window.dispatchEvent(new CustomEvent("darrius:chartUpdated", { detail: snapshot }));
    });
  }

  function canRefresh(target) {
    return target && target === S.target && target.owner === window.__AUTH_USER_ID__ &&
      window.hasMarketAccess?.() && !document.hidden && navigator.onLine !== false;
  }

  function scheduleRefresh(target, seconds) {
    clearTimeout(S.refreshTimer);
    if (!canRefresh(target)) return;
    S.refreshTimer = setTimeout(() => {
      if (canRefresh(target) && !S.request) requestSnapshot(target, true);
    }, Math.max(1, seconds) * 1000);
  }

  function resumeRefresh() {
    if (S.request || !canRefresh(S.target)) return;
    scheduleRefresh(S.target, 1);
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) clearTimeout(S.refreshTimer);
    else resumeRefresh();
  });
  window.addEventListener("online", resumeRefresh);
  window.addEventListener("offline", () => {
    clearTimeout(S.refreshTimer);
    if (S.target && S.lastSnapshot) setHint(snapshotHint(S.lastSnapshot.meta, true));
  });

  async function load() {
    if (!ensureChart()) return;
    clearTimeout(S.refreshTimer);
    S.request?.abort();
    S.failures = 0;
    const owner = window.hasMarketAccess?.() ? window.__AUTH_USER_ID__ : null;
    const target = {
      owner, symbol: owner ? readSymbolFromUI() : DEFAULTS.symbol,
      tf: owner ? getTF(S.opts.tfElId) : DEFAULTS.tf, source: readSourceFromUI()
    };
    S.target = owner ? target : null;
    setHint(window.DARRIUS_T?.("loadingMarketSnapshot") || "Loading market snapshot...");
    return requestSnapshot(target, false);
  }

  async function requestSnapshot(target, background) {
    const {owner, symbol, tf, source} = target;
    const version = ++S.loadVersion;
    const controller = S.request = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
    try {
      const raw = await fetchSnapshot(symbol, tf, DEFAULTS.limit, !!owner, source, controller.signal);
      if (version !== S.loadVersion || (owner && (!window.hasMarketAccess?.() || owner !== window.__AUTH_USER_ID__))) return false;
      if (!owner && window.hasMarketAccess?.()) return load();
      if ((raw.symbol && raw.symbol !== symbol) || (raw.tf && raw.tf.toLowerCase() !== tf.toLowerCase())) throw new Error("snapshot_mismatch");
      const incoming = normalizeSnapshot(raw);
      if (background && S.lastSnapshot?.symbol === symbol && S.lastSnapshot.tf === tf) {
        // A freshly generated response can still contain an older feed window.
        // Allow revisions (including preview removal) on the same final bar.
        const tail = Number(incoming.bars.at(-1)?.time);
        if (!Number.isFinite(tail) || tail < Number(S.lastSnapshot.bars.at(-1)?.time) ||
            Number(incoming.meta?.ts) < Number(S.lastSnapshot.meta?.ts)) throw new Error("snapshot_older");
      }
      if (owner && raw.signal_tools) {
        const tools = raw.signal_tools;
        const markers = new Map(incoming.signals.map(x => [+x.time, x.side || x.label || x.text]));
        const entries = tools.preview ? [...tools.events, tools.preview] : tools.events;
        for (const e of entries) {
          if (+incoming.bars[e.i]?.time !== +e.time || markers.get(+e.time) !== e.side ||
              e.bull !== e.side.endsWith("B") || e.early !== e.side.startsWith("e")) {
            throw new Error("signal_snapshot_mismatch");
          }
          markers.delete(+e.time);
        }
        // Older servers announce an in-progress marker without a preview row.
        // Only that one open bar can legitimately be missing from the inspector.
        if (tools.forming && !tools.preview && tools.last === incoming.bars.length - 2) {
          markers.delete(+incoming.bars.at(-1)?.time);
        }
        if (markers.size) throw new Error("signal_snapshot_incomplete");
      }
      S.failures = 0;
      renderSnapshot(symbol, tf, raw, owner ? raw.signal_tools : null);
      if (owner) {
        safeRun("chartLink", () => {
          const url = new URL(location.href);
          if (!url.searchParams.has("symbol") && !url.searchParams.has("tf")) return;
          url.searchParams.set("symbol", symbol);
          url.searchParams.set("tf", tf);
          if (url.href !== location.href) history.replaceState(history.state, "", url.href);
        });
        const interval = Math.min(21600, Math.max(60, Number(raw.meta?.refresh_after) || 60));
        const age = raw.cached ? Math.max(0, Date.now()/1000 - Number(raw.meta?.ts || 0)) : 0;
        scheduleRefresh(target, Math.max(20, interval - Math.min(age, interval-20)));
      }
      return true;
    } catch (e) {
      if (version !== S.loadVersion) return false;
      if (owner && target !== S.target) return false;
      if (owner) {
        scheduleRefresh(target, Math.min(300, 60 * 2 ** S.failures));
        S.failures++;
      }
      if (background && S.lastSnapshot?.symbol === symbol && S.lastSnapshot.tf === tf) {
        setHint(snapshotHint(S.lastSnapshot.meta, true));
        return false;
      }
      const msg = (e && e.message) ? e.message : String(e);
      console.error("[ChartCore] LOAD_FAIL", msg, e);
      const snapshotFailedTemplate =
        window.DARRIUS_T?.("snapshotFailed") ||
        "Snapshot failed · {message}";

      setHint(
        snapshotFailedTemplate.replace(
          "{message}",
          msg
        )
      );
      return false;
    } finally {
      clearTimeout(timeout);
      if (S.request === controller) S.request = null;
    }
  }

  function discardMemberSnapshot() {
    S.signalTools = null;
    if (S.target) {
      clearTimeout(S.refreshTimer);
      S.target = null;
      ++S.loadVersion;
      S.request?.abort();
      S.request = null;
    }
  }

  // The public TSLA request may finish before the session is verified.
  window.addEventListener("darrius:subscription-status", () => {
    if (!window.hasMarketAccess?.()) discardMemberSnapshot();
    else if (S.lastSnapshot && !S.signalTools) load();
    else if (S.target && S.lastSnapshot && !S.request) setHint(snapshotHint(S.lastSnapshot.meta, S.failures > 0));
  });
  window.addEventListener("darrius:auth-changed", () => {
    if (!window.hasMarketAccess?.() || (S.target && S.target.owner !== window.__AUTH_USER_ID__)) discardMemberSnapshot();
  });

  function applyToggles() {
    if (S.lastSnapshot && S.lastSnapshot.bars) {
      renderSnapshot(
        S.lastSnapshot.symbol || readSymbolFromUI(),
        S.lastSnapshot.tf || getTF(S.opts.tfElId),
        S.lastSnapshot,
        S.signalTools
      );
    } else {
      load();
    }
  }

  function exportPNG() {
    try {
      if (!S.chart || typeof S.chart.takeScreenshot !== "function") {
        throw new Error("Chart screenshot API is unavailable.");
      }

      const chartCanvas = S.chart.takeScreenshot();

      if (!chartCanvas) {
        throw new Error("Unable to capture chart.");
      }

      // The chart background is transparent, so place it on a dark canvas
      // before exporting.
      const out = document.createElement("canvas");
      out.width = chartCanvas.width;
      out.height = chartCanvas.height;

      const ctx = out.getContext("2d");

      if (!ctx) {
        throw new Error("Unable to create export canvas.");
      }

      ctx.fillStyle = "#080d14";
      ctx.fillRect(0, 0, out.width, out.height);
      ctx.drawImage(chartCanvas, 0, 0);
      BadgeOverlay.exportBadges(ctx, S.chart, S.candle);

      const symbol = String(readSymbolFromUI() || "chart")
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9._-]/g, "_");

      const tf = String(getTF(S.opts.tfElId) || "")
        .trim()
        .replace(/[^A-Za-z0-9._-]/g, "_");

      const filename =
        `DarriusAI_${symbol}${tf ? "_" + tf : ""}.png`;

      const link = document.createElement("a");
      link.download = filename;
      link.href = out.toDataURL("image/png");

      document.body.appendChild(link);
      link.click();
      link.remove();

    } catch (e) {
      console.error("[ChartCore] EXPORT_FAIL", e);
      alert(
        window.DARRIUS_T?.("unableExportChart") ||
        "Unable to export the chart. Please try again."
      );
    }
  }

  function init(opts) {
    S.opts = Object.assign({}, S.opts, (opts || {}));
    if (!S.opts.defaultSymbol) S.opts.defaultSymbol = DEFAULTS.symbol;

    ensureChart();

    safeRun("bindDataSource", () => {
      const ds = $("dataSource");
      if (ds && !ds.__chartcoreBound) {
        ds.__chartcoreBound = true;
        ds.addEventListener("change", () => load());
      }
    });

    if (!S.opts.deferLoad) load();
  }

  window.ChartCore = { init, load, applyToggles, exportPNG };

})();
