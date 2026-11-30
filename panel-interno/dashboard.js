import {
  buildMonthSequence,
  computeRealDateRange,
  energyPoints,
  fetchStrapiRecords,
  formatIsoDate,
  monthKeyFromDate,
  parseMonthKey,
} from "../data.js";

const state = {
  allRecords: [],
  windowRecords: [],
  monthsWindow: 6,
  granularity: "month",
  anchor: "today",
  rangeFrom: "",
  rangeTo: "",
  chartMetric: "both",
  searchQuery: "",
  showAllRows: true,
  sortBy: "fecha",
  sortDir: "desc",
  selectedRecordId: null,
  hoveredBarIndex: -1,
  chartPoints: [],
  lastGrouped: [],
  chartAnimProgress: 1,
  chartAnimId: null,
  prevEnergy: 0,
  prevSavings: 0,
  isLoading: false,
  hasLoadedOnce: false,
};

const numFmt = new Intl.NumberFormat("es-AR", { maximumFractionDigits: 2 });
const arsFmt = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});
const arsFullFmt = new Intl.NumberFormat("es-AR", {
  style: "currency",
  currency: "ARS",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatMonthLabel(key, short = false) {
  const date = parseMonthKey(key);
  return date.toLocaleDateString("es-AR", {
    month: short ? "short" : "long",
    year: "numeric",
  });
}

function resolveActiveRange() {
  const now = new Date();
  const todayMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const sortedAsc = [...state.allRecords].sort((a, b) => a.fecha.localeCompare(b.fecha));
  const minKey = sortedAsc.length > 0 ? sortedAsc[0].monthKey : monthKeyFromDate(todayMonth);
  const maxRecordKey = sortedAsc.length > 0 ? sortedAsc[sortedAsc.length - 1].monthKey : monthKeyFromDate(todayMonth);

  if (state.anchor === "custom") {
    const startMonth = parseMonthKey(state.rangeFrom || minKey);
    const endMonth = parseMonthKey(state.rangeTo || monthKeyFromDate(todayMonth));
    const [orderedStart, orderedEnd] = startMonth <= endMonth ? [startMonth, endMonth] : [endMonth, startMonth];
    const endOfRange = new Date(orderedEnd.getFullYear(), orderedEnd.getMonth() + 1, 0);
    return {
      startDateStr: formatIsoDate(orderedStart),
      endDateStr: formatIsoDate(endOfRange),
      monthKeys: buildMonthSequence(orderedStart, orderedEnd),
    };
  }

  if (state.monthsWindow === "all") {
    const startMonth = parseMonthKey(minKey);
    const endMonth = state.anchor === "today" ? todayMonth : parseMonthKey(maxRecordKey);
    const endOfRange = new Date(endMonth.getFullYear(), endMonth.getMonth() + 1, 0);
    return {
      startDateStr: formatIsoDate(startMonth),
      endDateStr: formatIsoDate(endOfRange),
      monthKeys: buildMonthSequence(startMonth, endMonth),
    };
  }

  const refDate = state.anchor === "today" ? now : parseMonthKey(maxRecordKey);
  return computeRealDateRange(state.monthsWindow, refDate);
}

function groupPeriods(monthKeys, records) {
  const byMonth = new Map();
  records.forEach((record) => {
    const prev = byMonth.get(record.monthKey) || { energy: 0, savings: 0, count: 0 };
    prev.energy += record.energia_ahorrada_kwh;
    prev.savings += record.ahorro_pesos;
    prev.count += 1;
    byMonth.set(record.monthKey, prev);
  });

  const buckets = new Map();
  monthKeys.forEach((mKey) => {
    const [yearStr, monthStr] = mKey.split("-");
    const year = Number(yearStr);
    const month = Number(monthStr);
    let groupKey = mKey;
    let label = formatMonthLabel(mKey, true);

    if (state.granularity === "quarter") {
      const quarter = Math.ceil(month / 3);
      groupKey = `${year}-Q${quarter}`;
      label = `T${quarter} ${year}`;
    } else if (state.granularity === "year") {
      groupKey = `${year}`;
      label = `${year}`;
    }

    if (!buckets.has(groupKey)) {
      buckets.set(groupKey, {
        key: groupKey,
        label,
        energy: 0,
        savings: 0,
        recordCount: 0,
        monthsCount: 0,
      });
    }

    const bucket = buckets.get(groupKey);
    const data = byMonth.get(mKey);
    bucket.monthsCount += 1;
    if (data) {
      bucket.energy += data.energy;
      bucket.savings += data.savings;
      bucket.recordCount += data.count;
    }
  });

  return Array.from(buckets.values());
}

function animateCounter(el, from, to, formatter, duration = 420) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    el.textContent = formatter(to);
    return;
  }

  const start = performance.now();
  function tick(now) {
    const progress = Math.min(1, (now - start) / duration);
    const ease = 1 - Math.pow(1 - progress, 3);
    el.textContent = formatter(from + (to - from) * ease);
    if (progress < 1) requestAnimationFrame(tick);
    else el.textContent = formatter(to);
  }
  requestAnimationFrame(tick);
}

function animateChartEntrance(grouped) {
  state.lastGrouped = grouped;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    state.chartAnimProgress = 1;
    drawChart(grouped);
    return;
  }

  if (state.chartAnimId) cancelAnimationFrame(state.chartAnimId);
  const start = performance.now();
  const duration = 500;
  function frame(now) {
    const progress = Math.min(1, (now - start) / duration);
    state.chartAnimProgress = 1 - Math.pow(1 - progress, 3);
    drawChart(grouped);
    if (progress < 1) state.chartAnimId = requestAnimationFrame(frame);
  }
  state.chartAnimId = requestAnimationFrame(frame);
}

function roundTopRect(ctx, x, y, width, height, radius) {
  if (height <= 0) {
    ctx.beginPath();
    return;
  }
  const r = Math.min(radius, height, width / 2);
  ctx.beginPath();
  ctx.moveTo(x, y + height);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height);
  ctx.closePath();
}

function drawChart(grouped) {
  const canvas = document.getElementById("metrics-chart");
  const dpr = window.devicePixelRatio || 1;
  const cssWidth = canvas.parentElement.clientWidth || 600;
  const cssHeight = 285;

  canvas.width = cssWidth * dpr;
  canvas.height = cssHeight * dpr;
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;

  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssWidth, cssHeight);

  const celeste = "#74acdf";
  const white = "#ffffff";
  const gridLine = "rgba(255, 255, 255, 0.12)";
  const labelColor = "rgba(226, 232, 240, 0.82)";

  const pad = { top: 20, right: 56, bottom: 42, left: 56 };
  const plotW = Math.max(60, cssWidth - pad.left - pad.right);
  const plotH = Math.max(60, cssHeight - pad.top - pad.bottom);

  if (grouped.length === 0) {
    ctx.fillStyle = labelColor;
    ctx.font = "12px Lato, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("No hay períodos en el rango seleccionado", cssWidth / 2, cssHeight / 2);
    state.chartPoints = [];
    return;
  }

  const maxEnergy = Math.max(100, ...grouped.map((g) => g.energy)) * 1.15;
  const maxSavings = Math.max(1000, ...grouped.map((g) => g.savings)) * 1.15;

  const steps = 4;
  ctx.strokeStyle = gridLine;
  ctx.lineWidth = 1;
  ctx.font = "11px Lato, sans-serif";
  ctx.fillStyle = labelColor;

  for (let i = 0; i <= steps; i += 1) {
    const y = pad.top + (plotH * i) / steps;
    ctx.beginPath();
    ctx.moveTo(pad.left, y);
    ctx.lineTo(pad.left + plotW, y);
    ctx.stroke();

    const ratio = 1 - i / steps;
    if (state.chartMetric !== "savings") {
      ctx.textAlign = "right";
      ctx.fillText(`${Math.round(maxEnergy * ratio)}`, pad.left - 8, y + 4);
    }
    if (state.chartMetric !== "energy") {
      ctx.textAlign = "left";
      const valM = (maxSavings * ratio) / 1_000_000;
      ctx.fillText(`$${valM.toFixed(1)}M`, pad.left + plotW + 8, y + 4);
    }
  }

  const anim = state.chartAnimProgress;
  const slotW = plotW / grouped.length;
  const barW = Math.min(34, Math.max(6, slotW * 0.54));
  const points = [];

  grouped.forEach((group, idx) => {
    const cx = pad.left + slotW * idx + slotW / 2;
    const barH = (group.energy / maxEnergy) * plotH * anim;
    const barY = pad.top + plotH - barH;
    const lineY = pad.top + plotH - (group.savings / maxSavings) * plotH * anim;

    points.push({ idx, cx, barX: cx - barW / 2, barW, barY, barH, lineY, data: group });

    if (state.hoveredBarIndex === idx) {
      ctx.fillStyle = "rgba(255, 255, 255, 0.08)";
      ctx.fillRect(pad.left + slotW * idx, pad.top, slotW, plotH);
    }

    if (state.chartMetric === "both" || state.chartMetric === "energy") {
      ctx.fillStyle = celeste;
      ctx.globalAlpha = group.recordCount > 0 ? 0.92 : 0.2;
      roundTopRect(ctx, cx - barW / 2, barY, barW, Math.max(barH, group.recordCount > 0 ? 2 : 0), Math.min(5, barW / 2, barH));
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    if (state.chartMetric === "savings") {
      const sH = (group.savings / maxSavings) * plotH * anim;
      const sY = pad.top + plotH - sH;
      ctx.fillStyle = white;
      ctx.globalAlpha = group.recordCount > 0 ? 0.9 : 0.2;
      roundTopRect(ctx, cx - barW / 2, sY, barW, Math.max(sH, group.recordCount > 0 ? 2 : 0), Math.min(5, barW / 2, sH));
      ctx.fill();
      ctx.globalAlpha = 1;
    }

    const skipEvery = grouped.length > 16 ? 3 : grouped.length > 10 ? 2 : 1;
    if (idx % skipEvery === 0 || idx === grouped.length - 1) {
      ctx.fillStyle = state.hoveredBarIndex === idx ? white : labelColor;
      ctx.font = "11px Lato, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(group.label, cx, pad.top + plotH + 18);
    }
  });

  if (state.chartMetric === "both" && points.length > 0) {
    ctx.strokeStyle = white;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    points.forEach((p, idx) => {
      if (idx === 0) ctx.moveTo(p.cx, p.lineY);
      else ctx.lineTo(p.cx, p.lineY);
    });
    ctx.stroke();

    points.forEach((p) => {
      ctx.fillStyle = "#0b1836";
      ctx.strokeStyle = white;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.cx, p.lineY, state.hoveredBarIndex === p.idx ? 5.5 : 3.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  }

  state.chartPoints = points;

  const totalPeriodRecords = grouped.reduce((sum, g) => sum + g.recordCount, 0);
  if (totalPeriodRecords === 0 && state.hasLoadedOnce) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.font = "700 12px Lato, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      `Sin registros cargados en Strapi para este rango real (${grouped.length} ${grouped.length === 1 ? "período" : "períodos"} en 0)`,
      pad.left + plotW / 2,
      pad.top + plotH / 2
    );
  }
}

function renderPeriodStrip(grouped) {
  document.getElementById("strip-count").textContent = grouped.length;
  const strip = document.getElementById("period-strip");
  const ordered = [...grouped].reverse();

  strip.innerHTML = ordered.map((g) => `
    <article class="period-card">
      <div class="period-card-top">
        <h4 class="period-card-title">${g.label}</h4>
        <span class="period-count tabular-nums">${g.recordCount}</span>
      </div>
      <div>
        <p class="period-energy tabular-nums">${numFmt.format(g.energy)}</p>
        <p class="period-caption">kWh ahorrados</p>
      </div>
      <div>
        <p class="period-savings tabular-nums">${arsFmt.format(g.savings)}</p>
        <p class="period-caption">Ahorro económico</p>
      </div>
    </article>
  `).join("");
}

function renderTable(records, windowKeySet) {
  const query = state.searchQuery.trim().toLowerCase();
  const filtered = records.filter((record) => {
    const inWindow = windowKeySet.has(record.monthKey);
    if (!state.showAllRows && !inWindow) return false;
    if (!query) return true;
    return (
      String(record.id).includes(query) ||
      String(record.documentId || "").toLowerCase().includes(query) ||
      record.fecha.includes(query) ||
      formatMonthLabel(record.monthKey, false).toLowerCase().includes(query)
    );
  });

  filtered.sort((a, b) => {
    const dir = state.sortDir === "asc" ? 1 : -1;
    const va = a[state.sortBy];
    const vb = b[state.sortBy];
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    return String(va ?? "").localeCompare(String(vb ?? "")) * dir;
  });

  document.getElementById("table-count-label").textContent = `${filtered.length} de ${records.length} registros`;

  const tbody = document.getElementById("records-tbody");
  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding: 2rem; color: #64748b;">No hay registros que coincidan con el filtro actual.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map((record) => {
    const inWindow = windowKeySet.has(record.monthKey);
    const isSelected = record.id === state.selectedRecordId;
    return `
      <tr data-record-id="${record.id}" class="${isSelected ? "is-selected" : ""}">
        <td class="cell-id tabular-nums">#${record.id}</td>
        <td class="tabular-nums">
          <div><strong>${record.fecha}</strong></div>
          <div class="cell-month">${formatMonthLabel(record.monthKey, false)}</div>
        </td>
        <td class="is-right tabular-nums"><strong>${numFmt.format(record.energia_ahorrada_kwh)} kWh</strong></td>
        <td class="is-right cell-ars tabular-nums">${arsFullFmt.format(record.ahorro_pesos)}</td>
        <td>
          ${inWindow
            ? '<span class="badge-in">En ventana</span>'
            : '<span class="badge-out">Fuera</span>'}
        </td>
        <td class="tabular-nums">${record.updatedAt ? new Date(record.updatedAt).toLocaleDateString("es-AR") : "—"}</td>
      </tr>
    `;
  }).join("");
}

function renderInspector(records) {
  const badge = document.getElementById("inspector-id-badge");
  const fieldsEl = document.getElementById("inspector-fields");
  const jsonEl = document.getElementById("inspector-json");

  if (records.length === 0) {
    badge.textContent = "—";
    fieldsEl.innerHTML = `<p style="color:#64748b; margin:0;">No hay registros disponibles en Strapi.</p>`;
    jsonEl.textContent = "{}";
    return;
  }

  const rec = records.find((r) => r.id === state.selectedRecordId) || records[0];
  state.selectedRecordId = rec.id;
  badge.textContent = `#${rec.id}`;

  const rate = rec.energia_ahorrada_kwh > 0 ? rec.ahorro_pesos / rec.energia_ahorrada_kwh : 0;
  const rows = [
    ["documentId", rec.documentId || "—"],
    ["Fecha del período", `${rec.fecha} (${formatMonthLabel(rec.monthKey, false)})`],
    ["Energía ahorrada", `${numFmt.format(rec.energia_ahorrada_kwh)} kWh`],
    ["Ahorro económico", arsFullFmt.format(rec.ahorro_pesos)],
    ["Tarifa implícita", `${arsFullFmt.format(rate)} / kWh`],
    ["Creado", rec.createdAt ? new Date(rec.createdAt).toLocaleString("es-AR") : "—"],
    ["Actualizado", rec.updatedAt ? new Date(rec.updatedAt).toLocaleString("es-AR") : "—"],
    ["Publicado", rec.publishedAt ? new Date(rec.publishedAt).toLocaleString("es-AR") : "Borrador"],
  ];

  fieldsEl.innerHTML = rows.map(([label, value]) => `
    <div class="inspector-row">
      <span>${label}</span>
      <strong class="tabular-nums">${value}</strong>
    </div>
  `).join("");

  const cleanPayload = { ...rec };
  delete cleanPayload.monthKey;
  jsonEl.textContent = JSON.stringify(cleanPayload, null, 2);
}

function renderEnergyPoints() {
  document.getElementById("points-count").textContent = energyPoints.length;
  document.getElementById("points-list").innerHTML = energyPoints.map((point, idx) => `
    <article class="point-card">
      <div class="point-accent"></div>
      <div class="point-body">
        <div class="point-top">
          <span class="point-num">Punto #0${idx + 1}</span>
          <span class="point-status">Activo</span>
        </div>
        <div>
          <h3 class="point-title">${point.name}</h3>
          <p class="point-address">${point.address}</p>
        </div>
        <p class="point-desc">${point.description}</p>
      </div>
    </article>
  `).join("");
}

function renderView(animateChart = true) {
  const range = resolveActiveRange();
  const windowKeySet = new Set(range.monthKeys);
  const grouped = groupPeriods(range.monthKeys, state.windowRecords);

  document.getElementById("total-records-label").textContent = state.allRecords.length;

  const now = new Date();
  document.getElementById("backend-today-label").textContent = `Fecha real: ${now.toLocaleDateString("es-AR")}`;

  const rangeBadge = document.getElementById("active-range-badge");
  const filterQueryEl = document.getElementById("backend-filter-query");

  if (range.monthKeys.length > 0) {
    const first = formatMonthLabel(range.monthKeys[0], true);
    const last = formatMonthLabel(range.monthKeys[range.monthKeys.length - 1], true);
    const granLabel = state.granularity === "month" ? "Mensual" : state.granularity === "quarter" ? "Trimestral" : "Anual";
    rangeBadge.textContent = `${range.monthKeys.length} meses (${first} → ${last}) · ${granLabel}`;
    filterQueryEl.textContent = `Filtro Strapi: fecha >= ${range.startDateStr} y fecha <= ${range.endDateStr} (${state.windowRecords.length} coinciden)`;
  } else {
    rangeBadge.textContent = "Sin períodos";
    filterQueryEl.textContent = "Filtro Strapi: sin rango activo";
  }

  const totalEnergy = state.windowRecords.reduce((sum, r) => sum + r.energia_ahorrada_kwh, 0);
  const totalSavings = state.windowRecords.reduce((sum, r) => sum + r.ahorro_pesos, 0);
  const denom = Math.max(1, range.monthKeys.length);

  animateCounter(
    document.getElementById("kpi-energy"),
    state.prevEnergy,
    totalEnergy,
    (v) => `${numFmt.format(Math.round(v))} kWh`
  );
  state.prevEnergy = totalEnergy;
  document.getElementById("kpi-energy-sub").textContent = `Promedio: ${numFmt.format(totalEnergy / denom)} kWh / mes`;

  animateCounter(
    document.getElementById("kpi-savings"),
    state.prevSavings,
    totalSavings,
    (v) => arsFmt.format(Math.round(v))
  );
  state.prevSavings = totalSavings;
  document.getElementById("kpi-savings-sub").textContent = `Promedio: ${arsFmt.format(totalSavings / denom)} / mes`;

  document.getElementById("kpi-coverage").textContent = `${state.windowRecords.length} / ${state.allRecords.length}`;
  document.getElementById("kpi-coverage-sub").textContent =
    state.windowRecords.length === state.allRecords.length && state.allRecords.length > 0
      ? "100% de registros Strapi visibles"
      : `${state.allRecords.length - state.windowRecords.length} registros fuera de la ventana`;

  const latest = state.allRecords[0];
  if (latest) {
    document.getElementById("kpi-latest-date").textContent = formatMonthLabel(latest.monthKey, false);
    document.getElementById("kpi-latest-sub").textContent = `${numFmt.format(latest.energia_ahorrada_kwh)} kWh · ${arsFmt.format(latest.ahorro_pesos)}`;
    document.getElementById("kpi-latest-badge").textContent = latest.publishedAt ? "Publicado" : "Borrador";
  } else {
    document.getElementById("kpi-latest-date").textContent = "Sin datos";
    document.getElementById("kpi-latest-sub").textContent = "No hay registros en Strapi";
  }

  const periodsWithData = grouped.filter((g) => g.recordCount > 0).length;
  const emptyPeriods = grouped.length - periodsWithData;
  const implicitRate = totalEnergy > 0 ? totalSavings / totalEnergy : 0;
  const peakBucket = grouped.reduce((best, cur) => (cur.energy > (best?.energy ?? -1) ? cur : best), null);

  document.getElementById("stat-with-data").textContent = `${periodsWithData} de ${grouped.length}`;
  document.getElementById("stat-empty-periods").textContent = `${emptyPeriods}`;
  document.getElementById("stat-rate").textContent = implicitRate > 0 ? `${arsFullFmt.format(implicitRate)} / kWh` : "—";
  document.getElementById("stat-peak").textContent = peakBucket && peakBucket.energy > 0
    ? `${peakBucket.label} (${numFmt.format(peakBucket.energy)} kWh)`
    : "—";

  const allEnergy = state.allRecords.reduce((sum, r) => sum + r.energia_ahorrada_kwh, 0);
  const allSavings = state.allRecords.reduce((sum, r) => sum + r.ahorro_pesos, 0);
  document.getElementById("alltime-energy").textContent = `${numFmt.format(allEnergy)} kWh`;
  document.getElementById("alltime-savings").textContent = arsFmt.format(allSavings);

  if (animateChart) animateChartEntrance(grouped);
  else drawChart(grouped);

  renderPeriodStrip(grouped);
  renderTable(state.allRecords, windowKeySet);
  renderInspector(state.allRecords);
}

let syncRequestId = 0;

async function syncFromStrapi({ refreshAll = true, animateChart = true } = {}) {
  const requestId = ++syncRequestId;
  const statusEl = document.getElementById("sync-status");
  statusEl.classList.remove("is-error");
  statusEl.textContent = "Consultando Strapi...";

  try {
    if (refreshAll || !state.hasLoadedOnce) {
      const allRecords = await fetchStrapiRecords();
      if (requestId !== syncRequestId) return;
      state.allRecords = allRecords;

      if (!state.rangeFrom && allRecords.length > 0) {
        const oldest = allRecords[allRecords.length - 1];
        state.rangeFrom = oldest.monthKey;
        document.getElementById("range-from").value = state.rangeFrom;
      }
      if (!state.rangeTo) {
        state.rangeTo = monthKeyFromDate(new Date());
        document.getElementById("range-to").value = state.rangeTo;
      }
    }

    const range = resolveActiveRange();
    const filteredRecords = await fetchStrapiRecords({
      startDate: range.startDateStr,
      endDate: range.endDateStr,
    });
    if (requestId !== syncRequestId) return;

    state.windowRecords = filteredRecords;
    state.hasLoadedOnce = true;

    const timeLabel = new Date().toLocaleTimeString("es-AR", {
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    statusEl.textContent = `Conectado a Strapi · ${state.allRecords.length} registros totales · Última sincronización: ${timeLabel}`;
    renderView(animateChart);
  } catch (error) {
    if (requestId !== syncRequestId) return;
    console.error("Error sincronizando el dashboard:", error);
    statusEl.classList.add("is-error");
    statusEl.textContent = `No se pudieron cargar los datos de Strapi: ${error.message}`;
    renderView(false);
  }
}

function syncMonthsButtons() {
  document.querySelectorAll(".preset-btn").forEach((btn) => {
    const val = btn.dataset.months === "all" ? "all" : Number(btn.dataset.months);
    const active = state.monthsWindow === val && state.anchor !== "custom";
    btn.classList.toggle("is-active", active);
  });

  if (typeof state.monthsWindow === "number") {
    document.getElementById("custom-months-input").value = state.monthsWindow;
    document.getElementById("custom-months-range").value = Math.min(36, state.monthsWindow);
  }
}

function setupScrollAnimations() {
  const progressBar = document.getElementById("scroll-progress");
  const updateProgress = () => {
    const scrollTop = window.scrollY || document.documentElement.scrollTop;
    const docHeight = document.documentElement.scrollHeight - window.innerHeight;
    const pct = docHeight > 0 ? Math.min(100, (scrollTop / docHeight) * 100) : 0;
    progressBar.style.width = `${pct}%`;
  };
  window.addEventListener("scroll", updateProgress, { passive: true });
  updateProgress();

  const elements = document.querySelectorAll(".reveal");
  if (!("IntersectionObserver" in window)) {
    elements.forEach((el) => el.classList.add("is-visible"));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    },
    { threshold: 0.08, rootMargin: "0px 0px -24px 0px" }
  );

  elements.forEach((el) => observer.observe(el));
}

function bindEvents() {
  let rangeDebounce = null;
  const triggerRangeQuery = () => {
    clearTimeout(rangeDebounce);
    rangeDebounce = setTimeout(() => {
      syncFromStrapi({ refreshAll: false, animateChart: true });
    }, 150);
  };

  document.querySelectorAll(".preset-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.monthsWindow = btn.dataset.months === "all" ? "all" : Number(btn.dataset.months);
      if (state.anchor === "custom") {
        state.anchor = "today";
        document.getElementById("anchor-select").value = "today";
        document.getElementById("custom-range-row").classList.add("hidden");
      }
      syncMonthsButtons();
      syncFromStrapi({ refreshAll: false, animateChart: true });
    });
  });

  const applyCustomMonths = (value) => {
    const months = Math.max(1, Math.min(120, Number(value) || 1));
    state.monthsWindow = months;
    if (state.anchor === "custom") {
      state.anchor = "today";
      document.getElementById("anchor-select").value = "today";
      document.getElementById("custom-range-row").classList.add("hidden");
    }
    syncMonthsButtons();
    triggerRangeQuery();
  };

  document.getElementById("custom-months-range").addEventListener("input", (e) => applyCustomMonths(e.target.value));
  document.getElementById("custom-months-input").addEventListener("change", (e) => applyCustomMonths(e.target.value));

  document.getElementById("granularity-select").addEventListener("change", (e) => {
    state.granularity = e.target.value;
    renderView(true);
  });

  document.getElementById("anchor-select").addEventListener("change", (e) => {
    state.anchor = e.target.value;
    document.getElementById("custom-range-row").classList.toggle("hidden", state.anchor !== "custom");
    syncMonthsButtons();
    syncFromStrapi({ refreshAll: false, animateChart: true });
  });

  document.getElementById("range-from").addEventListener("change", (e) => {
    state.rangeFrom = e.target.value;
    syncFromStrapi({ refreshAll: false, animateChart: true });
  });

  document.getElementById("range-to").addEventListener("change", (e) => {
    state.rangeTo = e.target.value;
    syncFromStrapi({ refreshAll: false, animateChart: true });
  });

  document.querySelectorAll(".metric-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.chartMetric = btn.dataset.metric;
      document.querySelectorAll(".metric-btn").forEach((b) => {
        b.classList.toggle("is-active", b.dataset.metric === state.chartMetric);
      });
      renderView(true);
    });
  });

  const chartCanvas = document.getElementById("metrics-chart");
  chartCanvas.addEventListener("mousemove", (e) => {
    const rect = chartCanvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const hitRadius = Math.max(14, (rect.width - 112) / Math.max(1, state.chartPoints.length) / 2);
    const found = state.chartPoints.find((p) => Math.abs(p.cx - x) <= hitRadius);
    const newIdx = found ? found.idx : -1;

    const tooltip = document.getElementById("chart-tooltip");
    const readout = document.getElementById("chart-hover-readout");

    if (found) {
      const g = found.data;
      readout.textContent = `${g.label}: ${numFmt.format(g.energy)} kWh · ${arsFullFmt.format(g.savings)} (${g.recordCount} reg.)`;
      tooltip.innerHTML = `
        <div style="font-weight:700; text-transform:capitalize;">${g.label}</div>
        <div class="tabular-nums">Energía: <strong>${numFmt.format(g.energy)} kWh</strong></div>
        <div class="tabular-nums">Ahorro: <strong>${arsFullFmt.format(g.savings)}</strong></div>
        <div style="color:#64748b;">Registros Strapi: ${g.recordCount}</div>
      `;
      tooltip.classList.remove("hidden");
      tooltip.style.left = `${Math.min(rect.width - 185, Math.max(8, found.cx + 10))}px`;
      tooltip.style.top = "12px";
    } else {
      tooltip.classList.add("hidden");
      readout.textContent = "Pasá el cursor sobre un período para ver el detalle";
    }

    if (newIdx !== state.hoveredBarIndex) {
      state.hoveredBarIndex = newIdx;
      drawChart(state.lastGrouped);
    }
  });

  chartCanvas.addEventListener("mouseleave", () => {
    state.hoveredBarIndex = -1;
    document.getElementById("chart-tooltip").classList.add("hidden");
    drawChart(state.lastGrouped);
  });

  document.getElementById("search-records").addEventListener("input", (e) => {
    state.searchQuery = e.target.value;
    renderView(false);
  });

  document.getElementById("toggle-show-all-rows").addEventListener("change", (e) => {
    state.showAllRows = e.target.checked;
    renderView(false);
  });

  document.querySelectorAll("th[data-sort]").forEach((th) => {
    th.addEventListener("click", () => {
      const field = th.dataset.sort;
      if (state.sortBy === field) state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
      else {
        state.sortBy = field;
        state.sortDir = "desc";
      }
      renderView(false);
    });
  });

  document.getElementById("records-tbody").addEventListener("click", (e) => {
    const row = e.target.closest("tr[data-record-id]");
    if (!row) return;
    state.selectedRecordId = Number(row.dataset.recordId);
    renderView(false);
  });

  document.getElementById("btn-copy-json").addEventListener("click", () => {
    const txt = document.getElementById("inspector-json").textContent;
    navigator.clipboard?.writeText(txt).then(() => {
      const btn = document.getElementById("btn-copy-json");
      btn.textContent = "¡Copiado!";
      setTimeout(() => { btn.textContent = "Copiar JSON"; }, 1400);
    });
  });

  document.getElementById("btn-refresh").addEventListener("click", () => {
    syncFromStrapi({ refreshAll: true, animateChart: true });
  });

  document.getElementById("btn-export-csv").addEventListener("click", () => {
    const header = ["id", "documentId", "fecha", "energia_ahorrada_kwh", "ahorro_pesos", "updatedAt", "publishedAt"];
    const rows = state.allRecords.map((record) =>
      header.map((key) => `"${String(record[key] ?? "").replace(/"/g, '""')}"`).join(",")
    );
    const csv = [header.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "soberania-energetica-strapi.csv";
    link.click();
    URL.revokeObjectURL(url);
  });

  window.addEventListener("resize", () => drawChart(state.lastGrouped));
  window.setInterval(() => {
    if (document.visibilityState === "visible") {
      syncFromStrapi({ refreshAll: true, animateChart: false });
    }
  }, 60_000);
}

function initDashboard() {
  renderEnergyPoints();
  syncMonthsButtons();
  setupScrollAnimations();
  bindEvents();
  syncFromStrapi({ refreshAll: true, animateChart: true });
}

initDashboard();
