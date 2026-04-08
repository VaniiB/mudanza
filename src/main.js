import "./style.css";
import { Chart, registerables } from "chart.js";
import { createClient } from "@supabase/supabase-js";
Chart.register(...registerables);

const app = document.querySelector("#app");
app.innerHTML = `
  <div class="app-shell">
  <div class="topbar">
    <h1>Planificador de ahorro para mudanza doble</h1>
    <div class="subtitle">Seguimiento semanal para cubrir costos de mudanza de Vani y Leo.</div>
    <div id="syncStatus" class="subtitle">Sync: local</div>
    <div style="margin-top:8px;display:flex;gap:8px;">
      <button id="btnSyncNow" type="button" style="padding:6px 10px;">Sincronizar ahora</button>
      <button id="btnReloadCloud" type="button" style="padding:6px 10px;">Traer cambios de nube</button>
    </div>
  </div>

  <div class="panel">
  <div class="controls">
    <label>Objetivo ARS:
      <input id="goalInput" type="number" value="6000000" step="1000" />
    </label>
    <label>Ahorro inicial ARS:
      <input id="initialInput" type="number" value="230000" step="1000" />
    </label>
    <label>Gastos MAYO:
      <input id="mayCostInput" type="number" value="1500000" step="1000" />
    </label>
    <label>Cursor USD:
      <input id="cursorUsdInput" type="number" value="20" step="1" />
    </label>
    <label>Dólar ARS:
      <input id="usdRateInput" type="number" value="1450" step="10" />
    </label>
    <label>Gastos JUNIO:
      <input id="juneCostInput" type="number" value="1050000" step="1000" />
    </label>
    <label>Extras JUNIO:
      <input id="juneExtraInput" type="number" value="0" step="1000" />
    </label>
  </div></div>
  <div class="grid">
    <div class="card card-real"><div class="metric-label">Acumulado real (semanas cumplidas)</div><div class="metric-value info" id="mAcumuladoReal">-</div></div>
    <div class="card card-proy"><div class="metric-label">Proyectado al 16 de junio</div><div class="metric-value info" id="mTotalAhorrado">-</div></div>
    <div class="card card-falta"><div class="metric-label">Faltante proyectado</div><div class="metric-value danger" id="mFaltante">-</div></div>
    <div class="card card-estado"><div class="metric-label">Estado final</div><div class="metric-value" id="mEstado">-</div></div>
  </div>
  <div class="charts">
    <div class="chart-card">
      <div class="chart-title">Evolución del acumulado por semana</div>
      <canvas id="accumChart"></canvas>
    </div>
    <div class="chart-card">
      <div class="chart-title">Aportes por semana (Vani / Leo / Propinas)</div>
      <canvas id="contribChart"></canvas>
    </div>
  </div>
  <div class="panel">
    <div class="chart-title">Costos de mudanza doble (editable)</div>
    <div class="controls">
      <label>FINAER total
        <input id="moveFinaerInput" type="number" value="2000000" step="1000" />
      </label>
      <label>Alquiler por persona
        <input id="moveRentPerInput" type="number" value="650000" step="1000" />
      </label>
      <label>Depósito por persona
        <input id="moveDepositPerInput" type="number" value="650000" step="1000" />
      </label>
      <label>Mes adelanto por persona
        <input id="moveAdvancePerInput" type="number" value="650000" step="1000" />
      </label>
    </div>
    <div class="panel" style="margin-top:10px;">
      <div class="chart-title">Detalle de cobertura por etapa</div>
      <div id="moveDetailBox"></div>
    </div>
    <div class="panel" style="margin-top:10px;">
      <div class="chart-title">Links de departamentos de interés</div>
      <div class="controls">
        <label>Título
          <input id="aptTitleInput" type="text" placeholder="Ej: 2 amb Palermo" />
        </label>
        <label>URL
          <input id="aptUrlInput" type="text" placeholder="https://..." />
        </label>
      </div>
      <div style="margin-top:8px;">
        <button id="addAptBtn" type="button" style="padding:8px 12px;">Agregar link</button>
      </div>
      <div id="aptLinksList" style="margin-top:10px;"></div>
    </div>
  </div>
  <div class="table-wrap">
    <table>
      <thead>
        <tr>
          <th>Detalle</th>
          <th>Semana</th>
          <th>Objetivo semanal</th>
          <th>Aporte Vani</th>
          <th>Aporte Leo</th>
          <th>Falta semanal</th>
          <th>Cumplio</th>
          <th>Acumulado</th>
          <th>Estado</th>
        </tr>
      </thead>
      <tbody id="tbody"></tbody>
    </table>
  </div>
  <div class="grid">
    <div class="card"><div class="metric-label">Total aportado (10 semanas)</div><div class="metric-value info" id="mTotalAportado">-</div></div>
    <div class="card"><div class="metric-label">Acumulado final respetando topes</div><div class="metric-value info" id="mAcumuladoConReglas">-</div></div>
    <div class="card"><div class="metric-label">Falta no cubrible con propinas (tope 5.000/día)</div><div class="metric-value danger" id="mFaltaNoCubrible">-</div></div>
  </div>
  </div>
`;

const fmt = new Intl.NumberFormat("es-AR");
const toARS = (n) => "$ " + fmt.format(Math.round(Number(n || 0)));
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

const weekLabels = [
  "8-14 abril", "15-21 abril", "22-28 abril", "29 abril - 5 mayo", "6-12 mayo",
  "13-19 mayo", "20-26 mayo", "27 mayo - 2 junio", "3-9 junio", "10-16 junio"
];

function withAdjustment(items, targetTotal) {
  const sum = items.reduce((acc, it) => acc + it.amount, 0);
  const delta = Math.round(targetTotal - sum);
  if (delta !== 0) return [...items, { name: "Ajuste manual", amount: delta }];
  return items;
}

function mayBreakdown(total, cursorUsd, usdRate) {
  const cursorArs = Math.round((Number(cursorUsd || 0) * Number(usdRate || 0)));
  return withAdjustment([
    { name: "Alquiler + expensas", amount: 950000 },
    { name: "Servicios", amount: 250000 },
    { name: "Comida", amount: 150000 },
    { name: "Gym", amount: 62000 },
    { name: "Cursor (20 USD)", amount: cursorArs },
    { name: "Garage", amount: 65000 }
  ], total);
}

function juneBreakdown(total) {
  return withAdjustment([
    { name: "Servicios", amount: 240000 },
    { name: "Comida", amount: 155000 },
    { name: "Gym", amount: 60000 },
    { name: "Curso", amount: 30000 },
    { name: "Garage", amount: 65000 },
    { name: "Pintura + aire", amount: 500000 }
  ], total);
}

const rows = Array.from({ length: 10 }, (_, i) => ({
  week: i + 1,
  range: weekLabels[i],
  vaniWeeklyNetIncome: 162000,
  vaniSalaryEvent: (i === 3 || i === 7) ? 1650000 : 0,
  weeklyExpense: 0,
  vaniContribution: [100000, 120000, 200000, 200000, 200000, 200000, 200000, 200000, 200000, 200000][i],
  leoContribution: 250000,
  // Vani no trabaja martes (index 1), por eso ese día queda 0.
  vaniTipByDay: [5000, 0, 5000, 5000, 5000, 5000, 0],
  leoTipByDay: [5000, 5000, 5000, 5000, 5000, 5000, 5000],
  completed: false,
  tipsReachedSuggested: false,
  tipsPutMore: false
}));

const tbody = document.getElementById("tbody");
const goalInput = document.getElementById("goalInput");
const initialInput = document.getElementById("initialInput");
const mayCostInput = document.getElementById("mayCostInput");
const cursorUsdInput = document.getElementById("cursorUsdInput");
const usdRateInput = document.getElementById("usdRateInput");
const juneCostInput = document.getElementById("juneCostInput");
const juneExtraInput = document.getElementById("juneExtraInput");
const moveFinaerInput = document.getElementById("moveFinaerInput");
const moveRentPerInput = document.getElementById("moveRentPerInput");
const moveDepositPerInput = document.getElementById("moveDepositPerInput");
const moveAdvancePerInput = document.getElementById("moveAdvancePerInput");
const moveDetailBox = document.getElementById("moveDetailBox");
const aptTitleInput = document.getElementById("aptTitleInput");
const aptUrlInput = document.getElementById("aptUrlInput");
const addAptBtn = document.getElementById("addAptBtn");
const aptLinksList = document.getElementById("aptLinksList");
const syncStatusEl = document.getElementById("syncStatus");
const btnSyncNow = document.getElementById("btnSyncNow");
const btnReloadCloud = document.getElementById("btnReloadCloud");
let openDetailRow = null;
let accumChart = null;
let contribChart = null;
let apartmentLinks = [];
let isHydrating = false;

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const PLAN_ID = import.meta.env.VITE_PLAN_ID || "mudanza-doble-default";
const supabase = (SUPABASE_URL && SUPABASE_ANON_KEY) ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

function setSyncStatus(text) {
  syncStatusEl.textContent = `Sync: ${text}`;
}

function exportState() {
  return {
    goal: Number(goalInput.value || 0),
    initial: Number(initialInput.value || 0),
    mayCost: Number(mayCostInput.value || 0),
    cursorUsd: Number(cursorUsdInput.value || 0),
    usdRate: Number(usdRateInput.value || 0),
    juneCost: Number(juneCostInput.value || 0),
    juneExtra: Number(juneExtraInput.value || 0),
    moveFinaer: Number(moveFinaerInput.value || 0),
    moveRentPer: Number(moveRentPerInput.value || 0),
    moveDepositPer: Number(moveDepositPerInput.value || 0),
    moveAdvancePer: Number(moveAdvancePerInput.value || 0),
    rows,
    apartmentLinks
  };
}

function importState(payload) {
  if (!payload) return;
  isHydrating = true;
  goalInput.value = String(payload.goal ?? goalInput.value);
  initialInput.value = String(payload.initial ?? initialInput.value);
  mayCostInput.value = String(payload.mayCost ?? mayCostInput.value);
  cursorUsdInput.value = String(payload.cursorUsd ?? cursorUsdInput.value);
  usdRateInput.value = String(payload.usdRate ?? usdRateInput.value);
  juneCostInput.value = String(payload.juneCost ?? juneCostInput.value);
  juneExtraInput.value = String(payload.juneExtra ?? juneExtraInput.value);
  moveFinaerInput.value = String(payload.moveFinaer ?? moveFinaerInput.value);
  moveRentPerInput.value = String(payload.moveRentPer ?? moveRentPerInput.value);
  moveDepositPerInput.value = String(payload.moveDepositPer ?? moveDepositPerInput.value);
  moveAdvancePerInput.value = String(payload.moveAdvancePer ?? moveAdvancePerInput.value);

  if (Array.isArray(payload.rows) && payload.rows.length === rows.length) {
    payload.rows.forEach((r, i) => {
      rows[i] = { ...rows[i], ...r };
    });
  }
  apartmentLinks = Array.isArray(payload.apartmentLinks) ? payload.apartmentLinks : [];
  isHydrating = false;
  recalculate();
  renderApartmentLinks();
}

async function saveToCloud() {
  if (!supabase || isHydrating) return;
  const state = exportState();
  const { error } = await supabase.from("shared_plan_states").upsert({
    id: PLAN_ID,
    payload: state,
    updated_at: new Date().toISOString()
  });
  if (error) {
    setSyncStatus("error guardando");
  } else {
    setSyncStatus("guardado");
  }
}

async function loadFromCloud() {
  if (!supabase) {
    setSyncStatus("local (sin Supabase)");
    return;
  }
  const { data, error } = await supabase.from("shared_plan_states").select("payload").eq("id", PLAN_ID).maybeSingle();
  if (error) {
    setSyncStatus("error cargando");
    return;
  }
  if (data?.payload) {
    importState(data.payload);
    setSyncStatus("sincronizado");
  } else {
    await saveToCloud();
    setSyncStatus("inicializado");
  }
}

let saveTimer = null;
function queueSave() {
  if (!supabase || isHydrating) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveToCloud();
  }, 600);
}

function getCurrentWeekIndex() {
  const start = new Date(2026, 3, 8); // 8 abril 2026
  const now = new Date();
  const msPerDay = 24 * 60 * 60 * 1000;
  const diffDays = Math.floor((now - start) / msPerDay);
  const week = Math.floor(diffDays / 7);
  if (week < 0 || week >= 10) return -1;
  return week;
}

function recalculate() {
  tbody.innerHTML = "";
  const goal = Number(goalInput.value || 0);
  const initial = Number(initialInput.value || 0);
  const mayCost = Number(mayCostInput.value || 0);
  const cursorUsd = Number(cursorUsdInput.value || 0);
  const usdRate = Number(usdRateInput.value || 0);
  const juneCost = Number(juneCostInput.value || 0);
  const juneExtra = Number(juneExtraInput.value || 0);
  const moveFinaer = Number(moveFinaerInput.value || 0);
  const moveRentPer = Number(moveRentPerInput.value || 0);
  const moveDepositPer = Number(moveDepositPerInput.value || 0);
  const moveAdvancePer = Number(moveAdvancePerInput.value || 0);
  const mayTotalDiscount = mayCost;
  const juneTotalDiscount = juneCost + juneExtra;
  const mayItems = mayBreakdown(mayTotalDiscount, cursorUsd, usdRate);
  const juneItems = juneBreakdown(juneTotalDiscount);

  rows.forEach((r, idx) => {
    if (idx === 3) r.weeklyExpense = mayTotalDiscount;
    else if (idx === 7) r.weeklyExpense = juneTotalDiscount;
    else r.weeklyExpense = 0;
  });

  const baseTargetWeekly = rows.length > 0 ? Math.max(0, (goal - initial) / rows.length) : 0;
  let accumulated = initial;
  let acumuladoReal = initial;
  let totalAportado = 0;
  let faltaNoCubribleTotal = 0;
  let carryFalta = 0;
  const currentWeekIndex = getCurrentWeekIndex();
  const labels = [];
  const accumSeries = [];
  const vaniSeries = [];
  const leoSeries = [];
  const tipsSeries = [];

  rows.forEach((r, idx) => {
    const arrastreActual = carryFalta;
    const objetivoSemanaConArrastre = baseTargetWeekly + arrastreActual;
    const tipsWeekly = r.vaniTipByDay.reduce((a, b) => a + b, 0) + r.leoTipByDay.reduce((a, b) => a + b, 0);
    // El sobrante que se suma automático sale SOLO del sueldo mensual cuando hay cobro.
    const sobranteSueldo = Math.max(0, r.vaniSalaryEvent - r.weeklyExpense);
    const sueldoNetoMostrado = r.vaniSalaryEvent > 0 ? (r.vaniSalaryEvent - r.weeklyExpense) : 0;
    const totalPuesto = r.vaniContribution + r.leoContribution + tipsWeekly + sobranteSueldo;
    const falta = Math.max(0, objetivoSemanaConArrastre - totalPuesto);
    const ok = totalPuesto >= objetivoSemanaConArrastre;
    const tipsNeededWeekly = Math.max(0, objetivoSemanaConArrastre - (r.vaniContribution + r.leoContribution + sobranteSueldo));
    // Margen real adicional de propinas hasta tope diario (5.000) según lo ya cargado.
    const extraTipsCapVani = r.vaniTipByDay.reduce((acc, v, di) => acc + (di === 1 ? 0 : Math.max(0, 5000 - v)), 0);
    const extraTipsCapLeo = r.leoTipByDay.reduce((acc, v) => acc + Math.max(0, 5000 - v), 0);
    const extraTipsCapWeek = extraTipsCapVani + extraTipsCapLeo;
    // Lo no cubrible es lo que falta luego de usar TODO el margen restante de propinas.
    const faltaNoCubrible = Math.max(0, falta - extraTipsCapWeek);
    faltaNoCubribleTotal += faltaNoCubrible;
    const tipsNeedVaniDay = Math.min(5000, Math.max(0, tipsNeededWeekly / 2 / 6));
    const tipsNeedLeoDay = Math.min(5000, Math.max(0, tipsNeededWeekly / 2 / 7));
    const sugeridoAlcanciaCadaUno = Math.max(0, (objetivoSemanaConArrastre - (tipsWeekly + sobranteSueldo)) / 2);
    const estadoTexto = r.completed ? (ok ? "OK" : "FALTA") : "PENDIENTE";
    accumulated += totalPuesto;
    if (r.completed) acumuladoReal += totalPuesto;
    totalAportado += totalPuesto;
    carryFalta = falta;
    labels.push(`S${r.week}`);
    accumSeries.push(Math.round(accumulated));
    vaniSeries.push(Math.round(r.vaniContribution));
    leoSeries.push(Math.round(r.leoContribution));
    tipsSeries.push(Math.round(tipsWeekly));

    const tr = document.createElement("tr");
    if (idx === currentWeekIndex) tr.classList.add("current-week-row");
    const tdToggle = document.createElement("td");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.textContent = "▼";
    btn.style.border = "1px solid #cbd5e1";
    btn.style.borderRadius = "6px";
    btn.style.background = "#fff";
    btn.style.cursor = "pointer";
    btn.addEventListener("click", () => {
      const detailRow = document.getElementById(`detail-${idx}`);
      const isHidden = detailRow.style.display === "none";
      detailRow.style.display = isHidden ? "table-row" : "none";
      btn.textContent = isHidden ? "▲" : "▼";
      openDetailRow = isHidden ? idx : null;
    });
    tdToggle.appendChild(btn);
    tr.appendChild(tdToggle);

    const cols = [
      "",
      "",
      "",
      "",
      toARS(falta),
      "",
      toARS(accumulated),
      estadoTexto
    ];
    cols.forEach((val, iCol) => {
      const td = document.createElement("td");
      if (iCol === 0) {
        td.innerHTML = `<div style="font-weight:700;">Semana ${r.week}</div><div style="font-size:10px;color:#64748b;">${r.range}</div>`;
      } else
      if (iCol === 1) {
        td.innerHTML = `<span style="background:#dbeafe;color:#1d4ed8;padding:4px 8px;border-radius:999px;font-weight:700;">${toARS(objetivoSemanaConArrastre)}</span>`;
      } else if (iCol === 2) {
        td.innerHTML = `<input data-main-k="vaniContribution" data-main-i="${idx}" type="number" step="1000" value="${r.vaniContribution}" style="width:110px;"><div style="font-size:11px;color:#64748b;">Sugerido: ${toARS(sugeridoAlcanciaCadaUno)}</div>`;
      } else if (iCol === 3) {
        td.innerHTML = `<input data-main-k="leoContribution" data-main-i="${idx}" type="number" step="1000" value="${r.leoContribution}" style="width:110px;"><div style="font-size:11px;color:#64748b;">Sugerido: ${toARS(sugeridoAlcanciaCadaUno)}</div>`;
      } else if (iCol === 5) {
        td.innerHTML = `<input data-main-k="completed" data-main-i="${idx}" type="checkbox" ${r.completed ? "checked" : ""}>`;
      } else if (iCol === 7) {
        const statusClass = estadoTexto === "OK" ? "pill-ok" : estadoTexto === "FALTA" ? "pill-falta" : "pill-pendiente";
        td.innerHTML = `<span class="status-pill ${statusClass}">${estadoTexto}</span>`;
      } else {
        td.textContent = val;
      }
      if (iCol === 4) td.className = falta > 0 ? "danger" : "ok";
      if (iCol === 6) td.className = "info";
      tr.appendChild(td);
    });
    tbody.appendChild(tr);

    const detailTr = document.createElement("tr");
    detailTr.id = `detail-${idx}`;
    detailTr.style.display = openDetailRow === idx ? "table-row" : "none";
    if (openDetailRow === idx) btn.textContent = "▲";
    const detailTd = document.createElement("td");
    detailTd.colSpan = 9;
    const expenseItems = r.week === 4 ? mayItems : (r.week === 8 ? juneItems : []);
    const dayNames = ["Lun", "Mar", "Mie", "Jue", "Vie", "Sab", "Dom"];
    detailTd.innerHTML = `
      <div style="padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <div style="font-weight:700;margin-bottom:8px;">Detalle semana ${r.week}</div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;">
          <label>Aporte semanal Vani <input data-k="vaniContribution" data-i="${idx}" type="number" step="1000" value="${r.vaniContribution}" style="width:120px;"></label>
          <label>Aporte semanal Leo <input data-k="leoContribution" data-i="${idx}" type="number" step="1000" value="${r.leoContribution}" style="width:120px;"></label>
          <label>Semana completada <input data-k="completed" data-i="${idx}" type="checkbox" ${r.completed ? "checked" : ""}></label>
        </div>
        <div style="margin-top:10px;font-weight:700;">Tabla diaria de propinas (editable)</div>
        <table style="width:100%;border-collapse:collapse;margin-top:6px;">
          <thead>
            <tr>
              <th style="text-align:left;border-bottom:1px solid #cbd5e1;padding:4px;">Dia</th>
              <th style="text-align:left;border-bottom:1px solid #cbd5e1;padding:4px;">Propina Vani</th>
              <th style="text-align:left;border-bottom:1px solid #cbd5e1;padding:4px;">Propina Leo</th>
            </tr>
          </thead>
          <tbody>
            ${dayNames.map((d, di) => `
              <tr>
                <td style="padding:4px;border-bottom:1px solid #e2e8f0;">${d}</td>
                <td style="padding:4px;border-bottom:1px solid #e2e8f0;">
                  <input data-k="vaniTipByDay" data-di="${di}" data-i="${idx}" type="number" step="1000" min="0" max="5000" value="${r.vaniTipByDay[di]}" ${di === 1 ? "disabled" : ""} style="width:120px;">
                </td>
                <td style="padding:4px;border-bottom:1px solid #e2e8f0;">
                  <input data-k="leoTipByDay" data-di="${di}" data-i="${idx}" type="number" step="1000" min="0" max="5000" value="${r.leoTipByDay[di]}" style="width:120px;">
                </td>
              </tr>
            `).join("")}
          </tbody>
        </table>
        <div style="margin-top:8px;display:flex;gap:16px;justify-content:center;align-items:center;">
          <label style="font-size:12px;">
            <input data-k="tipsReachedSuggested" data-i="${idx}" type="checkbox" ${r.tipsReachedSuggested ? "checked" : ""}>
            Se pudo llegar a la propina sugerida
          </label>
          <label style="font-size:12px;">
            <input data-k="tipsPutMore" data-i="${idx}" type="checkbox" ${r.tipsPutMore ? "checked" : ""}>
            Se pudo poner más de lo sugerido
          </label>
        </div>
        <div style="margin-top:8px;">Sugerido por día para llegar (con tope): <strong>${toARS(tipsNeedVaniDay)}</strong> Vani / <strong>${toARS(tipsNeedLeoDay)}</strong> Leo</div>
        <div style="margin-top:4px;">Rango: <strong>${r.range}</strong> | Vani Rapiboy: <strong>${toARS(r.vaniWeeklyNetIncome)}</strong> | Sueldo neto: <strong>${toARS(sueldoNetoMostrado)}</strong></div>
        <div style="margin-top:4px;">Objetivo base semana: <strong>${toARS(baseTargetWeekly)}</strong> | Arrastre de falta: <strong>${toARS(arrastreActual)}</strong></div>
        <div style="margin-top:4px;color:${faltaNoCubrible > 0 ? "#dc2626" : "#16a34a"};">Falta no cubrible solo con propinas: <strong>${toARS(faltaNoCubrible)}</strong></div>
        <div style="margin-top:4px;">Sueldo bruto: <strong>${toARS(r.vaniSalaryEvent)}</strong> | Gastos descontados: <strong>${toARS(r.weeklyExpense)}</strong> | Sueldo neto: <strong>${toARS(sueldoNetoMostrado)}</strong></div>
        <div style="margin-top:8px;">Propina semanal total: <strong>${toARS(tipsWeekly)}</strong></div>
        <div style="margin-top:8px;">Sobra sueldo semanal: <strong>${toARS(sobranteSueldo)}</strong></div>
        <div style="margin-top:6px;">Pagos de la semana:</div>
        <ul style="margin:4px 0 0 16px;">
          ${expenseItems.length === 0 ? "<li>Sin pagos grandes esta semana.</li>" : expenseItems.map((it) => `<li>${it.name}: ${toARS(it.amount)}</li>`).join("")}
        </ul>
      </div>
    `;
    detailTr.appendChild(detailTd);
    tbody.appendChild(detailTr);
  });

  tbody.querySelectorAll("input[data-k]").forEach((input) => {
    input.addEventListener("input", () => {
      const idx = Number(input.getAttribute("data-i"));
      const key = input.getAttribute("data-k");
      let value = Number(input.value || 0);
      if (key === "vaniTipByDay" || key === "leoTipByDay") {
        const dayIdx = Number(input.getAttribute("data-di"));
        const capped = clamp(Math.max(0, value), 0, 5000);
        // Vani martes fijo en 0.
        if (key === "vaniTipByDay" && dayIdx === 1) rows[idx][key][dayIdx] = 0;
        else rows[idx][key][dayIdx] = capped;
      } else if (key === "completed") {
        rows[idx].completed = input.checked;
      } else if (key === "tipsReachedSuggested" || key === "tipsPutMore") {
        rows[idx][key] = input.checked;
      } else {
        rows[idx][key] = value;
      }
      recalculate();
    });
  });

  tbody.querySelectorAll("input[data-main-k]").forEach((input) => {
    input.addEventListener("input", () => {
      const idx = Number(input.getAttribute("data-main-i"));
      const key = input.getAttribute("data-main-k");
      if (key === "completed") {
        rows[idx].completed = input.checked;
      } else {
        rows[idx][key] = Math.max(0, Number(input.value || 0));
      }
      recalculate();
    });
  });

  const faltanteTotal = Math.max(0, goal - accumulated);
  const estadoFinal = accumulated >= goal;
  document.getElementById("mAcumuladoReal").textContent = toARS(acumuladoReal);
  document.getElementById("mTotalAhorrado").textContent = toARS(accumulated);
  document.getElementById("mFaltante").textContent = toARS(faltanteTotal);
  document.getElementById("mEstado").textContent = estadoFinal ? "OK" : `FALTA (${toARS(faltanteTotal)})`;
  document.getElementById("mEstado").className = "metric-value " + (estadoFinal ? "ok" : "danger");
  document.getElementById("mTotalAportado").textContent = toARS(totalAportado);
  document.getElementById("mAcumuladoConReglas").textContent = toARS(accumulated);
  document.getElementById("mFaltaNoCubrible").textContent = toARS(faltaNoCubribleTotal);

  const moveRentTotal = moveRentPer * 2;
  const moveDepositTotal = moveDepositPer * 2;
  const moveAdvanceTotal = moveAdvancePer * 2;
  const moveTotal = moveFinaer + moveRentTotal + moveDepositTotal + moveAdvanceTotal;
  function weekReached(target) {
    const idx = accumSeries.findIndex((v) => v >= target);
    return idx >= 0 ? `Semana ${idx + 1}` : "No llega";
  }
  const h1 = weekReached(moveFinaer);
  const h2 = weekReached(moveFinaer + moveRentTotal);
  const h3 = weekReached(moveFinaer + moveRentTotal + moveDepositTotal);
  const h4 = weekReached(moveTotal);

  moveDetailBox.innerHTML = `
    <table style="width:100%;border-collapse:collapse;">
      <thead>
        <tr>
          <th style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">Etapa</th>
          <th style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">Monto acumulado a cubrir</th>
          <th style="text-align:left;padding:6px;border-bottom:1px solid #e2e8f0;">Semana estimada</th>
        </tr>
      </thead>
      <tbody>
        <tr><td style="padding:6px;border-bottom:1px solid #f1f5f9;">FINAER</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;">${toARS(moveFinaer)}</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;">${h1}</td></tr>
        <tr><td style="padding:6px;border-bottom:1px solid #f1f5f9;">FINAER + Alquiler x2</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;">${toARS(moveFinaer + moveRentTotal)}</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;">${h2}</td></tr>
        <tr><td style="padding:6px;border-bottom:1px solid #f1f5f9;">FINAER + Alquiler x2 + Depósito x2</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;">${toARS(moveFinaer + moveRentTotal + moveDepositTotal)}</td><td style="padding:6px;border-bottom:1px solid #f1f5f9;">${h3}</td></tr>
        <tr><td style="padding:6px;">Total mudanza completa</td><td style="padding:6px;">${toARS(moveTotal)}</td><td style="padding:6px;">${h4}</td></tr>
      </tbody>
    </table>
  `;

  const chartCurrency = (value) => "$ " + new Intl.NumberFormat("es-AR", { notation: "compact", maximumFractionDigits: 1 }).format(value);

  if (accumChart) accumChart.destroy();
  accumChart = new Chart(document.getElementById("accumChart"), {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Acumulado",
          data: accumSeries,
          borderColor: "#0f766e",
          backgroundColor: "rgba(15,118,110,0.2)",
          fill: true,
          tension: 0.3,
          pointRadius: 3
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { display: false } },
      scales: { y: { ticks: { callback: (v) => chartCurrency(v) } } }
    }
  });

  if (contribChart) contribChart.destroy();
  contribChart = new Chart(document.getElementById("contribChart"), {
    type: "bar",
    data: {
      labels,
      datasets: [
        { label: "Vani", data: vaniSeries, backgroundColor: "#3b82f6" },
        { label: "Leo", data: leoSeries, backgroundColor: "#8b5cf6" },
        { label: "Propinas", data: tipsSeries, backgroundColor: "#14b8a6" }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      plugins: { legend: { position: "bottom" } },
      scales: { y: { stacked: true, ticks: { callback: (v) => chartCurrency(v) } }, x: { stacked: true } }
    }
  });

  if (!isHydrating) queueSave();
}

[goalInput, initialInput, mayCostInput, cursorUsdInput, usdRateInput, juneCostInput, juneExtraInput, moveFinaerInput, moveRentPerInput, moveDepositPerInput, moveAdvancePerInput].forEach((el) => el.addEventListener("input", recalculate));

function renderApartmentLinks() {
  if (apartmentLinks.length === 0) {
    aptLinksList.innerHTML = `<div style="font-size:12px;color:#64748b;">Todavía no agregaron links.</div>`;
    return;
  }
  aptLinksList.innerHTML = apartmentLinks.map((item, idx) => `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px;border:1px solid #e2e8f0;border-radius:8px;margin-bottom:6px;background:#fff;">
      <div>
        <div style="font-weight:600;font-size:13px;">${item.title}</div>
        <a href="${item.url}" target="_blank" style="font-size:12px;">${item.url}</a>
      </div>
      <button type="button" data-remove-apt="${idx}" style="padding:6px 10px;">Eliminar</button>
    </div>
  `).join("");

  aptLinksList.querySelectorAll("button[data-remove-apt]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const idx = Number(btn.getAttribute("data-remove-apt"));
      apartmentLinks.splice(idx, 1);
      renderApartmentLinks();
    });
  });
}

addAptBtn.addEventListener("click", () => {
  const title = aptTitleInput.value.trim();
  const url = aptUrlInput.value.trim();
  if (!title || !url) return;
  apartmentLinks.push({ title, url });
  aptTitleInput.value = "";
  aptUrlInput.value = "";
  renderApartmentLinks();
  queueSave();
});

btnSyncNow.addEventListener("click", saveToCloud);
btnReloadCloud.addEventListener("click", loadFromCloud);

recalculate();
renderApartmentLinks();

if (supabase) {
  setSyncStatus("conectando...");
  loadFromCloud();
  setInterval(loadFromCloud, 7000);
} else {
  setSyncStatus("local (configurar Supabase)");
}
