/* =========================================================================
 * FILE: darrius-frontend/js/chart.core.js
 * DarriusAI - ChartCore (RENDER-ONLY) v2026.02.04 + SAFE NY-TIME DISPLAY PATCH
 *
 * SAFE PATCH PRINCIPLES:
 *  - DO NOT touch backend / subscription / billing / entitlement
 *  - DO NOT touch fetchSnapshot / API params / signal logic / badge logic
 *  - ONLY add front-end display localization for chart time text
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

  // Badge style (your request)
  const BADGE_STYLE = {
    buyBg:  "#f5c542", // yellow
    sellBg: "#ff4757", // red
    ring:   "#ffffff",
    buyText: "#000000",
    sellText: "#ffffff",
    buyGlow: "rgba(245,197,66,.85)",
    sellGlow:"rgba(255,71,87,.85)",
    sizeMain: 30,   // B / S
    sizeEarly: 26,  // eB / eS
  };

  // ✅ 位置微调：让它“贴近K线”但不压住
  const BADGE_OFFSET_ABOVE_MAIN_PX  = 18; // S
  const BADGE_OFFSET_ABOVE_EARLY_PX = 16; // eS
  const BADGE_OFFSET_BELOW_MAIN_PX  = 18; // B
  const BADGE_OFFSET_BELOW_EARLY_PX = 16; // eB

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

  function setTopText(sym, lastClose) {
    safeRun("topText", () => {
      if ($("symText")) $("symText").textContent = sym;
      if ($("priceText") && lastClose != null) $("priceText").textContent = Number(lastClose).toFixed(2);
      setHint(
        window.DARRIUS_T?.(
          "marketSnapshotLoaded"
        ) || "Market snapshot loaded"
      );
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

  function buildCloseMap(bars) {
    const m = new Map();
    (bars || []).forEach(b => {
      const t = Number(b?.time);
      const c = Number(b?.close);
      if (t && Number.isFinite(c)) m.set(t, c);
    });
    return m;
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
        color: compact.matches ? "transparent" : isBuy ? BADGE_STYLE.buyBg : BADGE_STYLE.sellBg,
        text: "",
        size: compact.matches ? 1 : (side === "B" || side === "S") ? 2 : 1,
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
  // Glow Badge Overlay (DOM)
  // -----------------------------
  const BadgeOverlay = (() => {
    const state = {
      el: null,
      chartEl: null,
      items: [],
      canvas: document.createElement("canvas"),
      bars: [],
      byTime: new Map(),
      labels: new Map(),
      indexes: [[], []],
      minSpacing: 0.5,
      closeMap: null,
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

      safeRun("badgeCSS", () => {
        if (document.getElementById("darriusBadgeCSS")) return;
        const st = document.createElement("style");
        st.id = "darriusBadgeCSS";
        st.textContent = `
          .darrius-badge{
            position:absolute;
            display:flex;
            align-items:center;
            justify-content:center;
            border-radius:999px;
            font-family: system-ui, -apple-system, Segoe UI, Roboto, Arial, "PingFang SC", "Microsoft YaHei", sans-serif;
            font-weight: 800;
            letter-spacing: .2px;
            transform: translate(-50%, -50%);
            user-select:none;
            -webkit-font-smoothing: antialiased;
            pointer-events:none;
          }
          .darrius-badge.buy{
            background:${BADGE_STYLE.buyBg};
            color:${BADGE_STYLE.buyText};
            border:2px solid ${BADGE_STYLE.ring};
            box-shadow: 0 0 12px ${BADGE_STYLE.buyGlow}, 0 0 22px rgba(245,197,66,.28);
          }
          .darrius-badge.sell{
            background:${BADGE_STYLE.sellBg};
            color:${BADGE_STYLE.sellText};
            border:2px solid ${BADGE_STYLE.ring};
            box-shadow: 0 0 12px ${BADGE_STYLE.sellGlow}, 0 0 22px rgba(255,71,87,.28);
          }
          .darrius-badge .t{
            transform: translateY(-.5px);
          }
          .darrius-badge.pulse{
            animation: darriusBadgePulse 1.25s ease-in-out infinite;
            will-change: transform, filter, opacity;
          }
          .darrius-badge.buy.pulse{
            box-shadow: 0 0 16px ${BADGE_STYLE.buyGlow}, 0 0 34px rgba(245,197,66,.42), 0 0 52px rgba(245,197,66,.22);
            filter: drop-shadow(0 0 10px rgba(255,255,255,.35));
          }
          .darrius-badge.sell.pulse{
            box-shadow: 0 0 16px ${BADGE_STYLE.sellGlow}, 0 0 34px rgba(255,71,87,.42), 0 0 52px rgba(255,71,87,.22);
            filter: drop-shadow(0 0 10px rgba(255,255,255,.35));
          }
          @keyframes darriusBadgePulse{
            0%   { transform: translate(-50%, -50%) scale(1);    opacity: .95; }
            50%  { transform: translate(-50%, -50%) scale(1.14); opacity: 1; }
            100% { transform: translate(-50%, -50%) scale(1);    opacity: .95; }
          }
        `;
        document.head.appendChild(st);
      });

      state.el = el;
      state.chartEl = chartEl;
      return el;
    }

    function clear() {
      if (!state.el) return;
      state.el.innerHTML = "";
    }

    function normalizeSignals(signals, bars) {
      const closeMap = buildCloseMap(bars);
      const items = [];

      (signals || []).forEach((s) => {
        const side = normSide(s);
        const time = Number(s?.time);
        if (!side || !time) return;

        const isBuy = (side === "B" || side === "eB");
        const isSell = (side === "S" || side === "eS");
        if (!isBuy && !isSell) return;

        const price = Number(s?.price);
        const p = Number.isFinite(price) ? price : closeMap.get(time);

        items.push({
          side,
          time,
          price: Number.isFinite(p) ? p : null,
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

      return { items, closeMap };
    }

    // Pack one side in time order. Pool neighboring labels until their
    // centers are at least one pitch apart, without moving their wick anchors.
    const diameter = 24, radius = diameter / 2, pitch = diameter + 5;
    const edge = radius + 2;
    const clamp = (v, min, max) => Math.max(min, Math.min(max, v));

    function packRow(row, width, pitch) {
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

    function arrangeMobile(points, candles, width, height, spacing) {
      const step = width < 285 ? 26 : pitch;
      const capacity = 1 + Math.floor((width - 2 * edge) / step);
      for (const buy of [false, true]) {
        const side = points.filter(p => p.isBuy === buy);
        if (!side.length) continue;
        const lanes = Math.ceil(side.length / capacity);
        const dir = buy ? 1 : -1;
        for (let level = 0; level < lanes; level++) {
          const row = side.filter((_, i) => i % lanes === level);
          packRow(row, width, step);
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
            if (lanes > 1) {
              // Separate bands even when the entire chart is zoomed out.
              const inset = edge + (lanes - 1 - level) * pitch;
              y = buy ? height - inset : inset;
            }
            for (let i = start; i < end; i++) {
              row[i].y = y;
              row[i].elbow = outside + dir * 5;
              row[i].radius = step === pitch ? radius : 11;
            }
            start = end;
          }
        }
      }
      return points;
    }

    function paintMobile(ctx, points) {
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
        const bend = dir * (target - p.elbow) < 5 ? y : p.elbow;
        ctx.lineTo(p.anchorX, bend);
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
        ctx.fillStyle = p.isBuy ? BADGE_STYLE.buyBg : "#df3048";
        ctx.fill();
        ctx.lineWidth = 1;
        ctx.strokeStyle = p.isBuy ? "#ffe5a2" : "#ffb8bf";
        ctx.stroke();
        ctx.fillStyle = p.isBuy ? BADGE_STYLE.buyText : BADGE_STYLE.sellText;
        ctx.font = p.isMain ? "750 13px system-ui" : "700 12px system-ui";
        ctx.fillText(p.side, p.x, p.y + 0.5);
      }
      ctx.restore();
    }

    function renderMobile(chart, series) {
      const ts = chart.timeScale();
      const width = ts.width(), height = state.chartEl.clientHeight - ts.height();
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
      if (canvas.parentNode !== state.el) state.el.replaceChildren(canvas);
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
      paintMobile(ctx, arrangeMobile(points, candles, width, height, spacing));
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
      if (compact.matches && width >= 2 * edge && height > 0) {
        const capacity = 1 + Math.floor((width - 2 * edge) / (width < 285 ? 26 : pitch));
        const maxRows = height >= 220 ? 2 : 1;
        const limit = capacity * maxRows;
        for (const indexes of state.indexes) {
          for (let i = limit; i < indexes.length; i++) {
            const span = indexes[i] - indexes[i - limit];
            if (span > 0) minBarSpacing = Math.max(minBarSpacing, (width + 1) / span);
          }
        }
      }
      if (state.minSpacing !== minBarSpacing) {
        state.minSpacing = minBarSpacing;
        ts.applyOptions({minBarSpacing});
      }
    }

    function renderBadges(chart, candleSeries) {
      if (!state.el) return;
      if (compact.matches) return renderMobile(chart, candleSeries);
      clear();

      const timeToX = (t) => safeRun("badge_timeToX", () => chart.timeScale().timeToCoordinate(t));
      const priceToY = (p) => safeRun("badge_priceToY", () => candleSeries.priceToCoordinate(p));


      state.items.forEach((it) => {
        const x = timeToX(it.time);
        if (x == null) return;
        if (it.price == null) return;

        const y0 = priceToY(it.price);
        if (y0 == null) return;

        const size = it.isMain ? BADGE_STYLE.sizeMain : BADGE_STYLE.sizeEarly;
        const half = size * 0.5;
        const offAbove = it.isMain ? BADGE_OFFSET_ABOVE_MAIN_PX : BADGE_OFFSET_ABOVE_EARLY_PX;
        const offBelow = it.isMain ? BADGE_OFFSET_BELOW_MAIN_PX : BADGE_OFFSET_BELOW_EARLY_PX;

        const y = it.isSell
          ? (y0 - half - offAbove)
          : (y0 + half + offBelow);

        const d = document.createElement("div");
        d.className = "darrius-badge " + (it.isBuy ? "buy" : "sell") + (it.isLastTwo ? " pulse" : "");
        d.style.width = size + "px";
        d.style.height = size + "px";
        d.style.left = x + "px";
        d.style.top = y + "px";
        d.style.fontSize = it.isMain ? "16px" : "14px";

        const t = document.createElement("div");
        t.className = "t";
        t.textContent = it.side;
        d.appendChild(t);

        state.el.appendChild(d);
      });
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
        chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
          if (compact.matches) schedule();
        });
        state.observer = new ResizeObserver(resize);
        state.observer.observe(state.chartEl);
        compact.addEventListener("change", resize);
        state.chartEl.addEventListener("pointerup", schedule);
        state.chartEl.addEventListener("wheel", schedule, {passive:true});
        if (chart?.timeScale && typeof chart.timeScale().subscribeVisibleTimeRangeChange === "function") {
          chart.timeScale().subscribeVisibleTimeRangeChange(() => {
            schedule();
          });
        }
        if (chart && typeof chart.subscribeCrosshairMove === "function") {
          chart.subscribeCrosshairMove(() => {
            schedule();
          });
        }
        window.addEventListener("resize", schedule);
      });
    }

    function update(chart, candleSeries, chartEl, signals, bars) {
      return safeRun("badge_update", () => {
        const el = ensureOverlay(chartEl);
        if (!el) return;

        const r = normalizeSignals(signals, bars);
        state.items = r.items;
        state.closeMap = r.closeMap;
        state.bars = bars;
        state.byTime.clear();
        state.labels.clear();
        state.indexes = [[], []];
        for (const item of r.items) {
          if (!state.byTime.has(item.time)) state.byTime.set(item.time, []);
          state.byTime.get(item.time).push(item);
        }
        bars.forEach((bar, i) => {
          for (const item of state.byTime.get(Number(bar.time)) || []) {
            state.indexes[Number(item.isBuy)].push(i);
          }
        });
        state.canvas.setAttribute("role", "img");
        updateZoomLimit(chart);

        renderBadges(chart, candleSeries);
        subscribeIfNeeded(chart, candleSeries);
      });
    }

    function exportMobile(ctx, chart, series) {
      if (!compact.matches || !state.el) return;
      renderMobile(chart, series);
      const ratio = ctx.canvas.width / state.chartEl.clientWidth;
      ctx.drawImage(state.canvas, 0, 0, chart.timeScale().width() * ratio,
        (state.chartEl.clientHeight - chart.timeScale().height()) * ratio);
    }
    return { update, exportMobile };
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
    pollInFlight: false,
  };

  document.addEventListener(
    "darrius:language-changed",
    () => {
      if (S.lastSnapshot) {
        updateMetaBadge(S.lastSnapshot);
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
      if (compact.matches !== wasCompact && (compact.matches || wasCompact === true)) {
        if (S.lastSnapshot) setSeriesMarkersCompat(candle, mapSignalsToMarkers(S.lastSnapshot.signals));
        chart.applyOptions({
          handleScroll: { vertTouchDrag: !compact.matches },
          rightPriceScale: { scaleMargins: compact.matches
            ? { top: 0.16, bottom: 0.16 } : { top: 0.2, bottom: 0.1 } },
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
  async function fetchSnapshot(symbol, tf, limit) {
    const source = readSourceFromUI();

    const url =
      `${API_BASE}/api/market/snapshot?symbol=${encodeURIComponent(symbol)}` +
      `&tf=${encodeURIComponent(tf)}` +
      `&limit=${encodeURIComponent(String(limit || DEFAULTS.limit))}` +
      (source ? `&source=${encodeURIComponent(source)}` : "");

    console.log("[ChartCore] FETCH", url);

    let resp, text;
    try {
      resp = await fetch(url, { method: "GET", mode: "cors", cache: "no-store" });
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

  function renderSnapshot(symbol, tf, rawSnap) {
    const snap = normalizeSnapshot(rawSnap);
    if (!snap.ok) throw new Error("snapshot_not_ok");

    updateMetaBadge(snap);

    let bars = snap.bars || [];
    if (!bars.length) throw new Error("no_bars");

    bars = applyTrendColorsToBars(bars);

    S.candle.setData(bars);

    const last = bars[bars.length - 1];
    setTopText(symbol, last && last.close);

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

    const markers = mapSignalsToMarkers(snap.signals || []);
    setSeriesMarkersCompat(S.candle, markers);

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
    window.__DARRIUS_CHART_STATE__ = snapshot;

    window.DarriusChart = {
      timeToX: (t) => safeRun("timeToX", () => S.chart.timeScale().timeToCoordinate(t)),
      priceToY: (p) => safeRun("priceToY", () => S.candle.priceToCoordinate(p)),
      getSnapshot: () => (window.__DARRIUS_CHART_STATE__ || null),

      formatDisplayTime: (t) => formatDisplayTimeByTF(t),
      formatDisplayDate: (t) => extractDateLabel(t),
    };

    safeRun("badgeOverlay", () => {
      const chartEl = $(S.opts.chartElId);
      BadgeOverlay.update(S.chart, S.candle, chartEl, snapshot.signals, snapshot.bars);
    });

    safeRun("emit", () => {
      window.dispatchEvent(new CustomEvent("darrius:chartUpdated", { detail: snapshot }));
    });
  }

  async function load() {
    if (S.pollInFlight) return;
    if (!ensureChart()) return;

    S.pollInFlight = true;
    try {
      const symbol = readSymbolFromUI();
      const tf = getTF(S.opts.tfElId);
      const limit = DEFAULTS.limit;

      const ds = readSourceFromUI();
      setHint(
        window.DARRIUS_T?.("loadingMarketSnapshot") ||
        "Loading market snapshot..."
      );

      const raw = await fetchSnapshot(symbol, tf, limit);
      renderSnapshot(symbol, tf, raw);

      return true;
    } catch (e) {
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
      S.pollInFlight = false;
    }
  }

  function applyToggles() {
    if (S.lastSnapshot && S.lastSnapshot.bars) {
      renderSnapshot(
        S.lastSnapshot.symbol || readSymbolFromUI(),
        S.lastSnapshot.tf || getTF(S.opts.tfElId),
        S.lastSnapshot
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
      BadgeOverlay.exportMobile(ctx, S.chart, S.candle);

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

    load();
  }

  window.ChartCore = { init, load, applyToggles, exportPNG };

})();
