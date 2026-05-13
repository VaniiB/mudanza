import "./style.css";
import { Chart, registerables } from "chart.js";
import { createClient } from "@supabase/supabase-js";
Chart.register(...registerables);

/** Inicio del plan (lunes): primera semana “en serio” después del 13 may 2026 */
const PLAN_START_MONDAY = new Date(2026, 4, 18);
/** Semanas hasta el cierre del plan (último domingo antes de la mudanza). */
const NUM_WEEKS = 6;
const MAY_EXPENSE_WEEK_IDX = 2;
const JUNE_EXPENSE_WEEK_IDX = 5;
/** Día tope para tener el total (mudanza). */
const MOVE_DEADLINE = new Date(2026, 6, 1, 23, 59, 59, 999);

/** Máximo aporte de bolsillo Vani+Leo por semana (ARS). */
const DEFAULT_MAX_POCKETS_COMBINED = 400000;
/** Extra a sumar la semana del 1/6 si no pagan alquiler+expensas (ARS). */
const DEFAULT_NO_RENT_BONUS = 1000000;

function fmtMoveDeadlineCorto() {
  return MOVE_DEADLINE.toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric" });
}

function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

function weekIndexContainingDate(y, monthIndex0, day) {
  const target = new Date(y, monthIndex0, day, 12, 0, 0, 0);
  for (let i = 0; i < NUM_WEEKS; i++) {
    const mon = addDays(PLAN_START_MONDAY, i * 7);
    mon.setHours(0, 0, 0, 0);
    const sun = addDays(mon, 6);
    sun.setHours(23, 59, 59, 999);
    if (target >= mon && target <= sun) return i;
  }
  return -1;
}

/** Semana del calendario que incluye el 1 jun 2026 (con inicio de plan actual). */
const NO_RENT_BONUS_WEEK_IDX = weekIndexContainingDate(2026, 5, 1);

/** Sueldo mensual Vani (para referencia del aguinaldo = mitad). */
const VANI_SUELDO_MENSUAL = 1650000;
/** Aguinaldo en semana 5 del plan (índice 0-based 4). */
const AGUINALDO_WEEK_IDX = 4;

/** Aportes fijos: Vani 200k/semana (base); Leo 250k; semana 3 Vani 1,25M. Propinas en 0. */
const VANI_CONTRIB_BASE = 200000;
const LEO_CONTRIB_SEMANAL = 250000;
const VANI_CONTRIB_SEMANA_3 = 1250000;
/** Índice 0-based = semana 3 del plan. */
const VANI_SPIKE_WEEK_IDX = 2;
const ZEROTIPS = [0, 0, 0, 0, 0, 0, 0];
/** Si el JSON guardado no coincide, se reaplica el escenario fijo. 3 = Vani base 200k (corrige filas viejas con 250k). */
const STATE_APORTES_SCHEMA = 3;

function fmtRangeLabel(startDate) {
  const a = startDate;
  const b = addDays(a, 6);
  const o = { day: "numeric", month: "short" };
  return `${a.toLocaleDateString("es-AR", o)} – ${b.toLocaleDateString("es-AR", o)}`;
}

function buildWeekLabels() {
  const labels = [];
  for (let i = 0; i < NUM_WEEKS; i++) {
    labels.push(fmtRangeLabel(addDays(PLAN_START_MONDAY, i * 7)));
  }
  return labels;
}

const weekLabels = buildWeekLabels();

const app = document.querySelector("#app");
app.innerHTML = `
  <div class="app-shell">
  <div class="topbar">
    <h1>Planificador de ahorro para mudanza doble</h1>
    <div class="subtitle">Meta 5M · mudanza ${fmtMoveDeadlineCorto()}. Aportes fijos: <strong>Vani 200k</strong> y <strong>Leo 250k</strong>/sem; sem.3 Vani 1,25M; sin propinas. <strong>Aguinaldo mitad sueldo (825k) en semana 5</strong> (editable). Bono 1 jun editable.</div>
    <div id="syncStatus" class="subtitle">Sync: local</div>
    <div style="margin-top:8px;display:flex;gap:8px;">
      <button id="btnSyncNow" type="button" style="padding:6px 10px;">Sincronizar ahora</button>
      <button id="btnReloadCloud" type="button" style="padding:6px 10px;">Traer cambios de nube</button>
    </div>
  </div>

  <div class="panel">
  <div class="controls">
    <label>Objetivo ARS:
      <input id="goalInput" type="number" value="5000000" step="1000" />
    </label>
    <label>Ahorro inicial ARS:
      <input id="initialInput" type="number" value="200000" step="1000" />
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
    <label>Tope bolsillo Vani+Leo / semana ARS
      <input id="maxPocketsCombinedInput" type="number" value="400000" step="1000" />
    </label>
    <label>Bono semana 1 jun (no alquiler+expensas) ARS
      <input id="noRentBonusInput" type="number" value="1000000" step="1000" />
    </label>
    <label>Aguinaldo junio (semana 5 del plan) ARS
      <input id="aguinaldoInput" type="number" value="825000" step="1000" />
    </label>
    <button id="btnRedistribuir" type="button" style="padding:8px 12px;align-self:flex-end;">Aplicar escenario fijo (Vani 200k, Leo 250k; sem.3 Vani 1,25M; sin propinas)</button>
  </div></div>
  <div class="grid">
    <div class="card card-real"><div class="metric-label">Acumulado real (semanas cumplidas)</div><div class="metric-value info" id="mAcumuladoReal">-</div></div>
    <div class="card card-proy"><div class="metric-label" id="mProyCaption">Proyectado al cierre del plan</div><div class="metric-value info" id="mTotalAhorrado">-</div></div>
    <div class="card card-falta"><div class="metric-label">Faltante proyectado</div><div class="metric-value danger" id="mFaltante">-</div></div>
    <div class="card card-estado"><div class="metric-label">Estado final (meta)</div><div class="metric-value" id="mEstado">-</div></div>
    <div class="card card-real"><div class="metric-label">Mudanza completa (ambos) — semana estimada</div><div class="metric-value info" id="mMudanzaAmbosSemana">-</div></div>
    <div class="card card-proy"><div class="metric-label">Mudanza completa — fecha aproximada</div><div class="metric-value info" id="mMudanzaAmbosFecha">-</div></div>
  </div>
  <div class="charts">
    <div class="chart-card">
      <div class="chart-title">Evolución del acumulado por semana</div>
      <canvas id="accumChart"></canvas>
    </div>
    <div class="chart-card">
      <div class="chart-title">Aportes por semana (Vani / Leo / extras)</div>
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
        <input id="moveRentPerInput" type="number" value="500000" step="1000" />
      </label>
      <label>Depósito por persona
        <input id="moveDepositPerInput" type="number" value="500000" step="1000" />
      </label>
      <label>Mes adelanto por persona
        <input id="moveAdvancePerInput" type="number" value="500000" step="1000" />
      </label>
      <label>Escenario de Leo
        <select id="leoScenarioSelect">
          <option value="normal">Normal</option>
          <option value="no_extra" selected>No pone extra de propina</option>
          <option value="sin_ayuda">Sin ayuda de Leo</option>
        </select>
      </label>
    </div>
    <div class="panel" style="margin-top:10px;">
      <div class="chart-title">Detalle de cobertura por etapa</div>
      <div id="moveDetailBox"></div>
    </div>
    <div class="grid" style="margin-top:10px;">
      <div class="card card-estado"><div class="metric-label">Semana estimada mudanza de Leo</div><div class="metric-value" id="mLeoMoveWeek">-</div></div>
      <div class="card card-falta"><div class="metric-label">Monto que debería juntar Vani sin ayuda</div><div class="metric-value" id="mVaniSoloNeed">-</div></div>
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
    <div class="card"><div class="metric-label" id="mTotalSemanasLabel">Total aportado (plan)</div><div class="metric-value info" id="mTotalAportado">-</div></div>
    <div class="card"><div class="metric-label">Acumulado final respetando topes</div><div class="metric-value info" id="mAcumuladoConReglas">-</div></div>
  </div>
  </div>
`;

const fmt = new Intl.NumberFormat("es-AR");
const toARS = (n) => "$ " + fmt.format(Math.round(Number(n || 0)));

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

function createDefaultRows() {
  return weekLabels.map((label, i) => ({
    week: i + 1,
    range: label,
    vaniWeeklyNetIncome: 162000,
    vaniSalaryEvent: (i === MAY_EXPENSE_WEEK_IDX || i === JUNE_EXPENSE_WEEK_IDX) ? VANI_SUELDO_MENSUAL : 0,
    weeklyExpense: 0,
    vaniContribution: i === VANI_SPIKE_WEEK_IDX ? VANI_CONTRIB_SEMANA_3 : VANI_CONTRIB_BASE,
    leoContribution: LEO_CONTRIB_SEMANAL,
    vaniTipByDay: [...ZEROTIPS],
    leoTipByDay: [...ZEROTIPS],
    completed: false,
    tipsReachedSuggested: false,
    tipsPutMore: false
  }));
}

let rows = createDefaultRows();

/**
 * Aplica el escenario fijo: propinas en 0; Vani 200k y Leo 250k por semana;
 * semana 3 → Vani 1.250.000 $, Leo 250.000 $.
 */
function prefillContributionsFromTarget() {
  rows.forEach((r) => {
    r.vaniTipByDay = [...ZEROTIPS];
    r.leoTipByDay = [...ZEROTIPS];
  });
  rows.forEach((r, idx) => {
    r.vaniContribution = idx === VANI_SPIKE_WEEK_IDX ? VANI_CONTRIB_SEMANA_3 : VANI_CONTRIB_BASE;
    r.leoContribution = LEO_CONTRIB_SEMANAL;
  });
}

const tbody = document.getElementById("tbody");
const goalInput = document.getElementById("goalInput");
const initialInput = document.getElementById("initialInput");
const mayCostInput = document.getElementById("mayCostInput");
const cursorUsdInput = document.getElementById("cursorUsdInput");
const usdRateInput = document.getElementById("usdRateInput");
const juneCostInput = document.getElementById("juneCostInput");
const juneExtraInput = document.getElementById("juneExtraInput");
const maxPocketsCombinedInput = document.getElementById("maxPocketsCombinedInput");
const noRentBonusInput = document.getElementById("noRentBonusInput");
const aguinaldoInput = document.getElementById("aguinaldoInput");
const moveFinaerInput = document.getElementById("moveFinaerInput");
const moveRentPerInput = document.getElementById("moveRentPerInput");
const moveDepositPerInput = document.getElementById("moveDepositPerInput");
const moveAdvancePerInput = document.getElementById("moveAdvancePerInput");
const leoScenarioSelect = document.getElementById("leoScenarioSelect");
const moveDetailBox = document.getElementById("moveDetailBox");
const aptTitleInput = document.getElementById("aptTitleInput");
const aptUrlInput = document.getElementById("aptUrlInput");
const addAptBtn = document.getElementById("addAptBtn");
const aptLinksList = document.getElementById("aptLinksList");
const syncStatusEl = document.getElementById("syncStatus");
const btnSyncNow = document.getElementById("btnSyncNow");
const btnReloadCloud = document.getElementById("btnReloadCloud");
const btnRedistribuir = document.getElementById("btnRedistribuir");
let openDetailRow = null;
let accumChart = null;
let contribChart = null;
let apartmentLinks = [];
let isHydrating = false;

const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const PLAN_ID = import.meta.env.VITE_PLAN_ID || "mudanza-vani200k-leo250k-2026";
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
    maxPocketsCombined: Number(maxPocketsCombinedInput.value || 0),
    noRentBonus: Number(noRentBonusInput.value || 0),
    aguinaldo: Number(aguinaldoInput.value || 0),
    aportesSchema: STATE_APORTES_SCHEMA,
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
  maxPocketsCombinedInput.value = String(payload.maxPocketsCombined ?? maxPocketsCombinedInput.value);
  noRentBonusInput.value = String(payload.noRentBonus ?? noRentBonusInput.value);
  aguinaldoInput.value = String(payload.aguinaldo ?? aguinaldoInput.value);
  moveFinaerInput.value = String(payload.moveFinaer ?? moveFinaerInput.value);
  moveRentPerInput.value = String(payload.moveRentPer ?? moveRentPerInput.value);
  moveDepositPerInput.value = String(payload.moveDepositPer ?? moveDepositPerInput.value);
  moveAdvancePerInput.value = String(payload.moveAdvancePer ?? moveAdvancePerInput.value);

  if (Array.isArray(payload.rows) && payload.rows.length === rows.length) {
    payload.rows.forEach((r, i) => {
      rows[i] = { ...rows[i], ...r };
    });
  }
  // Estados guardados con schema 2 podían traer vaniContribution 250k aunque el esquema diga 2.
  rows.forEach((r, idx) => {
    if (idx !== VANI_SPIKE_WEEK_IDX && Number(r.vaniContribution) === 250000) {
      r.vaniContribution = VANI_CONTRIB_BASE;
    }
  });
  if (payload.aportesSchema !== STATE_APORTES_SCHEMA) {
    prefillContributionsFromTarget();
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
  const start = new Date(PLAN_START_MONDAY);
  start.setHours(0, 0, 0, 0);
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const msPerDay = 24 * 60 * 60 * 1000;
  const diffDays = Math.floor((now - start) / msPerDay);
  const week = Math.floor(diffDays / 7);
  if (week < 0 || week >= rows.length) return -1;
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
  const maxPockets = Math.max(0, Number(maxPocketsCombinedInput.value || 0) || DEFAULT_MAX_POCKETS_COMBINED);
  const aguinaldoMonto = Math.max(0, Number(aguinaldoInput.value || 0));
  const moveFinaer = Number(moveFinaerInput.value || 0);
  const moveRentPer = Number(moveRentPerInput.value || 0);
  const moveDepositPer = Number(moveDepositPerInput.value || 0);
  const moveAdvancePer = Number(moveAdvancePerInput.value || 0);
  const leoScenario = leoScenarioSelect.value;
  const mayTotalDiscount = mayCost;
  const juneTotalDiscount = juneCost + juneExtra;
  const mayItems = mayBreakdown(mayTotalDiscount, cursorUsd, usdRate);
  const juneItems = juneBreakdown(juneTotalDiscount);

  rows.forEach((r, idx) => {
    if (idx === MAY_EXPENSE_WEEK_IDX) r.weeklyExpense = mayTotalDiscount;
    else if (idx === JUNE_EXPENSE_WEEK_IDX) r.weeklyExpense = juneTotalDiscount;
    else r.weeklyExpense = 0;
  });

  const baseTargetWeekly = rows.length > 0 ? Math.max(0, (goal - initial) / rows.length) : 0;
  let accumulated = initial;
  let acumuladoReal = initial;
  let totalAportado = 0;
  let carryFalta = 0;
  const currentWeekIndex = getCurrentWeekIndex();
  const labels = [];
  const accumSeries = [];
  const vaniSeries = [];
  const leoSeries = [];
  const extraSeries = [];
  const aguinaldoSeries = [];

  rows.forEach((r, idx) => {
    const arrastreActual = carryFalta;
    const objetivoSemanaConArrastre = baseTargetWeekly + arrastreActual;
    const leoTipsWeeklyRaw = r.leoTipByDay.reduce((a, b) => a + b, 0);
    const leoTipsWeekly = (leoScenario === "no_extra" || leoScenario === "sin_ayuda") ? 0 : leoTipsWeeklyRaw;
    const tipsWeekly = r.vaniTipByDay.reduce((a, b) => a + b, 0) + leoTipsWeekly;
    // El sobrante que se suma automático sale SOLO del sueldo mensual cuando hay cobro.
    const sobranteSueldo = Math.max(0, r.vaniSalaryEvent - r.weeklyExpense);
    const sueldoNetoMostrado = r.vaniSalaryEvent > 0 ? (r.vaniSalaryEvent - r.weeklyExpense) : 0;
    const noRentBonus = (idx === NO_RENT_BONUS_WEEK_IDX && NO_RENT_BONUS_WEEK_IDX >= 0) ? Number(noRentBonusInput.value || 0) : 0;
    /** Semana del pico Vani: el acumulado solo cuenta aportes explícitos (1,25M + Leo), no duplicar bono 1 jun ni sobrante de sueldo. */
    const soloAportesExplicitos = idx === VANI_SPIKE_WEEK_IDX;
    const sobranteQueSuma = soloAportesExplicitos ? 0 : sobranteSueldo;
    const noRentQueSuma = soloAportesExplicitos ? 0 : noRentBonus;
    const aguinaldoThisWeek = idx === AGUINALDO_WEEK_IDX ? aguinaldoMonto : 0;
    const leoContributionEffective = leoScenario === "sin_ayuda" ? 0 : r.leoContribution;
    const totalPuesto = r.vaniContribution + leoContributionEffective + tipsWeekly + sobranteQueSuma + noRentQueSuma + aguinaldoThisWeek;
    const falta = Math.max(0, objetivoSemanaConArrastre - totalPuesto);
    const ok = totalPuesto >= objetivoSemanaConArrastre;
    const needIdealPockets = Math.max(0, objetivoSemanaConArrastre - tipsWeekly - sobranteQueSuma - noRentQueSuma - aguinaldoThisWeek);
    const capHalf = maxPockets / 2;
    const sugeridoAlcanciaCadaUno = leoScenario === "sin_ayuda"
      ? Math.min(needIdealPockets, maxPockets)
      : Math.min(capHalf, needIdealPockets / 2);
    const estadoTexto = r.completed ? (ok ? "OK" : "FALTA") : "PENDIENTE";
    accumulated += totalPuesto;
    if (r.completed) acumuladoReal += totalPuesto;
    totalAportado += totalPuesto;
    carryFalta = falta;
    labels.push(`S${r.week}`);
    accumSeries.push(Math.round(accumulated));
    vaniSeries.push(Math.round(r.vaniContribution));
    leoSeries.push(Math.round(leoContributionEffective));
    extraSeries.push(Math.round(noRentQueSuma));
    aguinaldoSeries.push(Math.round(aguinaldoThisWeek));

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
        const badges = [];
        if (idx === MAY_EXPENSE_WEEK_IDX && r.vaniSalaryEvent > 0) {
          badges.push(`<span class="week-tag week-tag-sueldo">Sueldo ${toARS(r.vaniSalaryEvent)}</span>`);
        }
        if (idx === NO_RENT_BONUS_WEEK_IDX && NO_RENT_BONUS_WEEK_IDX >= 0 && noRentBonus > 0) {
          badges.push(`<span class="week-tag week-tag-bono">1 jun · sin alquiler ${toARS(noRentBonus)}</span>`);
        }
        if (idx === AGUINALDO_WEEK_IDX && aguinaldoMonto > 0) {
          badges.push(`<span class="week-tag week-tag-aguinaldo">Aguinaldo ${toARS(aguinaldoMonto)}</span>`);
        }
        const badgesHtml = badges.length ? `<div class="week-tags">${badges.join("")}</div>` : "";
        td.innerHTML = `<div style="font-weight:700;">Semana ${r.week}</div><div style="font-size:10px;color:#64748b;">${r.range}</div>${badgesHtml}`;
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
    const expenseItems = r.week === MAY_EXPENSE_WEEK_IDX + 1 ? mayItems : (r.week === JUNE_EXPENSE_WEEK_IDX + 1 ? juneItems : []);
    detailTd.innerHTML = `
      <div style="padding:10px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;">
        <div style="font-weight:700;margin-bottom:8px;">Detalle semana ${r.week}</div>
        <div style="display:flex;gap:12px;flex-wrap:wrap;">
          <label>Aporte semanal Vani <input data-k="vaniContribution" data-i="${idx}" type="number" step="1000" value="${r.vaniContribution}" style="width:120px;"></label>
          <label>Aporte semanal Leo <input data-k="leoContribution" data-i="${idx}" type="number" step="1000" value="${r.leoContribution}" style="width:120px;"></label>
          <label>Semana completada <input data-k="completed" data-i="${idx}" type="checkbox" ${r.completed ? "checked" : ""}></label>
        </div>
        <div style="margin-top:12px;font-weight:600;">Resumen</div>
        <div style="margin-top:4px;">Rango: <strong>${r.range}</strong> | Vani Rapiboy: <strong>${toARS(r.vaniWeeklyNetIncome)}</strong></div>
        <div style="margin-top:4px;">Objetivo base semana: <strong>${toARS(baseTargetWeekly)}</strong> | Arrastre de falta: <strong>${toARS(arrastreActual)}</strong></div>
        <div style="margin-top:4px;">Sueldo bruto: <strong>${toARS(r.vaniSalaryEvent)}</strong> | Gastos descontados: <strong>${toARS(r.weeklyExpense)}</strong> | Sueldo neto: <strong>${toARS(sueldoNetoMostrado)}</strong></div>
        <div style="margin-top:8px;">Sobra sueldo semanal: <strong>${toARS(sobranteSueldo)}</strong>${soloAportesExplicitos ? " <span style=\"color:#92400e;\">(no suma al acumulado esta semana)</span>" : ""}</div>
        ${soloAportesExplicitos ? `<div style="margin-top:8px;color:#92400e;font-size:12px;">Esta semana el <strong>acumulado del plan</strong> solo suma aportes Vani+Leo (no se suman al total el bono sin alquiler ni el sobrante de sueldo: van dentro de tu escenario del 1,25M + Leo).</div>` : ""}
        ${noRentBonus > 0 && soloAportesExplicitos ? `<div style="margin-top:6px;color:#64748b;">Bono sin alquiler cargado: <strong>${toARS(noRentBonus)}</strong> (informativo; no suma al acumulado esta semana)</div>` : (noRentBonus > 0 ? `<div style="margin-top:6px;color:#047857;">Bono sin alquiler/exp. (semana del 1 jun): <strong>${toARS(noRentBonus)}</strong></div>` : "")}
        ${aguinaldoThisWeek > 0 ? `<div style="margin-top:6px;color:#0e7490;">Aguinaldo junio (semana 5): <strong>${toARS(aguinaldoThisWeek)}</strong> — suma al acumulado del plan</div>` : ""}
        <div style="margin-top:6px;">Tope bolsillo Vani+Leo esta semana: <strong>${toARS(maxPockets)}</strong> (lo que pueden poner entre los dos; el reparto es editable)</div>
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
      if (key === "completed") {
        rows[idx].completed = input.checked;
      } else {
        rows[idx][key] = Math.max(0, Number(input.value || 0));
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

  const moveRentTotal = moveRentPer * 2;
  const moveDepositTotal = moveDepositPer * 2;
  const moveAdvanceTotal = moveAdvancePer * 2;
  const moveTotal = moveFinaer + moveRentTotal + moveDepositTotal + moveAdvanceTotal;

  const planEndMonday = addDays(PLAN_START_MONDAY, (rows.length - 1) * 7);
  const planEndSunday = addDays(planEndMonday, 6);
  document.getElementById("mProyCaption").textContent = `Cierre del plan ${planEndSunday.toLocaleDateString("es-AR", { day: "numeric", month: "long", year: "numeric" })} · ${rows.length} semanas · mudanza ${MOVE_DEADLINE.toLocaleDateString("es-AR", { day: "numeric", month: "short", year: "numeric" })}`;
  const elTotSem = document.getElementById("mTotalSemanasLabel");
  if (elTotSem) elTotSem.textContent = `Total aportado (${rows.length} semanas del plan)`;

  const idxMudanza = accumSeries.findIndex((v) => v >= moveTotal);
  const elSem = document.getElementById("mMudanzaAmbosSemana");
  const elFecha = document.getElementById("mMudanzaAmbosFecha");
  if (elSem && elFecha) {
    if (idxMudanza < 0) {
      elSem.textContent = `No alcanza en ${rows.length} semanas con este plan`;
      elFecha.textContent = `Para el ${fmtMoveDeadlineCorto()}: subí aportes, bajá costos o pedí más plazo.`;
      elSem.className = "metric-value danger";
      elFecha.className = "metric-value danger";
    } else {
      const wStart = addDays(PLAN_START_MONDAY, idxMudanza * 7);
      const wEnd = addDays(wStart, 6);
      const antesDelObjetivo = wEnd.getTime() <= MOVE_DEADLINE.getTime();
      elSem.textContent = `Semana ${idxMudanza + 1} · ${fmtRangeLabel(wStart)}`;
      elFecha.textContent = `~ fin de semana del ${wEnd.toLocaleDateString("es-AR", { weekday: "long", day: "numeric", month: "long", year: "numeric" })} (${toARS(moveTotal)}). ${antesDelObjetivo ? `Compatible con mudanza el ${fmtMoveDeadlineCorto()}.` : `Supera la fecha del ${fmtMoveDeadlineCorto()}: acelerá o replanteá.`}`;
      elSem.className = "metric-value " + (antesDelObjetivo ? "info" : "danger");
      elFecha.className = "metric-value " + (antesDelObjetivo ? "info" : "danger");
    }
  }

  const leoMoveTarget = (moveFinaer / 2) + moveRentPer + moveDepositPer + moveAdvancePer;
  const vaniSoloNeed = moveTotal;
  function weekReached(target) {
    const idx = accumSeries.findIndex((v) => v >= target);
    return idx >= 0 ? `Semana ${idx + 1}` : "No llega";
  }
  const h1 = weekReached(moveFinaer);
  const h2 = weekReached(moveFinaer + moveRentTotal);
  const h3 = weekReached(moveFinaer + moveRentTotal + moveDepositTotal);
  const h4 = weekReached(moveTotal);
  const hLeo = weekReached(leoMoveTarget);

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
  document.getElementById("mLeoMoveWeek").textContent = hLeo;
  document.getElementById("mVaniSoloNeed").textContent = toARS(vaniSoloNeed);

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
        { label: "Extra (sin alquiler)", data: extraSeries, backgroundColor: "#f59e0b" },
        { label: "Aguinaldo", data: aguinaldoSeries, backgroundColor: "#06b6d4" }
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

[goalInput, initialInput, mayCostInput, cursorUsdInput, usdRateInput, juneCostInput, juneExtraInput, maxPocketsCombinedInput, noRentBonusInput, aguinaldoInput, moveFinaerInput, moveRentPerInput, moveDepositPerInput, moveAdvancePerInput].forEach((el) => el.addEventListener("input", recalculate));
leoScenarioSelect.addEventListener("change", recalculate);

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
btnRedistribuir.addEventListener("click", () => {
  prefillContributionsFromTarget();
  recalculate();
});

prefillContributionsFromTarget();
recalculate();
renderApartmentLinks();

if (supabase) {
  setSyncStatus("conectando...");
  loadFromCloud();
  setInterval(loadFromCloud, 7000);
} else {
  setSyncStatus("local (configurar Supabase)");
}
