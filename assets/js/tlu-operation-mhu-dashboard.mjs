// MHU Responsibility / Vendor Responsibility dashboards — monthly
// Budget/Actual/Variance summary for a given Shipper, shown on the TLU
// Operation landing page above "All Years / All Vessels". Instantiated once
// per shipper (MHU, CAM, ...) via init({ shipper, idPrefix, vesselPeriods });
// each instance owns its own year/month period picker
// (#${idPrefix}_year/#${idPrefix}_month) and DOM ids. Actual is the
// average, across every row for that shipper whose Laycan Start falls in
// the selected year/month, of the group's cycle-time fields; Budget is
// user-editable (defaults per spec image) and Variance = Budget - Actual
// (green when >= 0, i.e. actual met or beat budget, red otherwise). Total
// Cycle Time (in the Vendor card) sums both groups' Budget/Actual/Variance.
// Budget edits recompute live and persist across year/month changes within
// the page session (not saved server-side).
import { getFieldValue, parseOperationNumber } from '/assets/js/cycle-time.mjs';
import { groupRowsByVessel, fetchJson, replaceSelectOptions, monthNames, esc } from '/assets/js/tlu-operation-shared.mjs';

const MHU_ACTIVITIES = [
  { key: 'waiting_loading_jetty', label: 'Waiting loading jetty', budget: 1.00 },
  { key: 'loading_time_jetty', label: 'Loading time', budget: 0.50 },
  { key: 'lhv_time', label: 'LHV issued', budget: 0.50 },
  { key: 'total_waiting_disch_mv', label: 'Waiting Disch. MV', budget: 2.00 },
  { key: 'disch_time_percent', label: 'Disch Time', budget: 0.50 },
];

const VENDOR_ACTIVITIES = [
  { key: 'spog_time', label: 'Doc SPOG / SPB', budget: 1.00 },
  { key: 'clear_pass_time', label: 'Clear Pass', budget: 0.50 },
  { key: 'sailing_time', label: 'Sailing to POD', budget: 1.50 },
  { key: 'back_to_jetty_time', label: 'Back to jetty', budget: 1.50 },
];

function laycanYearMonth(laycanStart) {
  const m = String(laycanStart ?? '').trim().match(/^(\d{4})-(\d{2})/);
  return m ? { year: m[1], month: String(Number(m[2])) } : null;
}

function fmt2(value) {
  return Number.isFinite(value) ? value.toFixed(2) : '-';
}

function varianceContent(variance) {
  if (!Number.isFinite(variance)) return '-';
  const positive = variance >= 0;
  const bg = positive ? '#8bc48f' : '#e05a4e';
  const text = positive ? fmt2(variance) : `(${fmt2(Math.abs(variance))})`;
  return `<span class="d-inline-block px-3 py-1 rounded fw-semibold text-dark" style="background-color:${bg}">${text}</span>`;
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function setHtml(id, html) {
  const el = document.getElementById(id);
  if (el) el.innerHTML = html;
}

function buildActivityRows(activities, budgets, groupId) {
  return activities.map((activity, i) => `<tr>
      <td class="fw-semibold">${esc(activity.label)}</td>
      <td class="text-center">
        <input type="number" step="0.01" class="form-control form-control-sm text-center mx-auto"
          style="width:90px" data-budget-index="${i}" value="${fmt2(budgets[i])}">
      </td>
      <td class="text-center" id="${groupId}Actual${i}"></td>
      <td class="text-center" id="${groupId}Variance${i}"></td>
    </tr>`).join('');
}

function buildTotalRow(groupId, label, rowClass) {
  return `<tr class="${rowClass}">
      <td>${esc(label)}</td>
      <td class="text-center" id="${groupId}BudgetTotal"></td>
      <td class="text-center" id="${groupId}ActualTotal"></td>
      <td class="text-center" id="${groupId}VarianceTotal"></td>
    </tr>`;
}

// Refreshes only the computed cells (actual/variance/totals) for one group,
// leaving the budget <input> elements untouched so typing doesn't lose
// focus/cursor. Returns the group's totals for the caller to combine into
// the grand Total Cycle Time row.
function updateGroupCells(activities, budgets, currentActuals, groupId) {
  let budgetTotal = 0;
  let actualTotal = 0;
  let anyActual = false;

  activities.forEach((activity, i) => {
    const actual = currentActuals[i];
    const variance = actual === null ? null : budgets[i] - actual;
    budgetTotal += budgets[i];
    if (actual !== null) {
      actualTotal += actual;
      anyActual = true;
    }

    const actualCell = document.getElementById(`${groupId}Actual${i}`);
    if (actualCell) {
      actualCell.textContent = actual === null ? '-' : fmt2(actual);
      actualCell.classList.toggle('text-danger', variance !== null && variance < 0);
      actualCell.classList.toggle('fw-semibold', variance !== null && variance < 0);
    }
    setHtml(`${groupId}Variance${i}`, varianceContent(variance));
  });

  const totalVariance = anyActual ? budgetTotal - actualTotal : null;
  setText(`${groupId}BudgetTotal`, fmt2(budgetTotal));
  setText(`${groupId}ActualTotal`, anyActual ? fmt2(actualTotal) : '-');
  setHtml(`${groupId}VarianceTotal`, varianceContent(totalVariance));

  return { budgetTotal, actualTotal, anyActual };
}

function wireBudgetInputs(bodyEl, budgets, onChange) {
  bodyEl.addEventListener('input', (e) => {
    const input = e.target.closest('[data-budget-index]');
    if (!input) return;
    const i = Number(input.dataset.budgetIndex);
    const parsed = parseOperationNumber(input.value);
    budgets[i] = parsed === null ? 0 : parsed;
    onChange();
  });
}

export function init({ vesselPeriods, shipper = 'MHU', idPrefix = 'mhu' }) {
  const shipperUpper = shipper.toUpperCase();
  const respGroup = `${idPrefix}Resp`;
  const vendorGroup = `${idPrefix}Vendor`;
  const totalGroup = `${idPrefix}Total`;

  const yearSelect = document.getElementById(`${idPrefix}_year`);
  const monthSelect = document.getElementById(`${idPrefix}_month`);
  const mhuBody = document.getElementById(`${idPrefix}ResponsibilityBody`);
  const vendorBody = document.getElementById(`${idPrefix}VendorResponsibilityBody`);
  const mhuNoDataNote = document.getElementById(`${idPrefix}NoDataNote`);
  const vendorNoDataNote = document.getElementById(`${idPrefix}VendorNoDataNote`);
  if (!yearSelect || !monthSelect || !mhuBody || !vendorBody) return;

  const availableYears = [...new Set(vesselPeriods.map(v => String(v.laycan_year)))]
    .sort((a, b) => Number(b) - Number(a));
  replaceSelectOptions(yearSelect, '-- Tahun --', availableYears.map(y => ({ value: y, label: y })));

  let allRowsFlat = [];
  // User-editable budgets, one per activities-array index. Seeded from the
  // spec defaults and kept across year/month switches so an edit isn't lost
  // when the user changes the period.
  const mhuBudgets = MHU_ACTIVITIES.map(a => a.budget);
  const vendorBudgets = VENDOR_ACTIVITIES.map(a => a.budget);
  // Per-activity average actual for the currently selected period (null = no data).
  let currentMhuActuals = MHU_ACTIVITIES.map(() => null);
  let currentVendorActuals = VENDOR_ACTIVITIES.map(() => null);

  function monthsForYear(year) {
    return [...new Set(
      vesselPeriods.filter(v => String(v.laycan_year) === year).map(v => Number(v.laycan_month))
    )].sort((a, b) => a - b);
  }

  function updateComputedCells() {
    const mhuTotals = updateGroupCells(MHU_ACTIVITIES, mhuBudgets, currentMhuActuals, respGroup);
    const vendorTotals = updateGroupCells(VENDOR_ACTIVITIES, vendorBudgets, currentVendorActuals, vendorGroup);

    const anyGrandActual = mhuTotals.anyActual || vendorTotals.anyActual;
    const grandBudget = mhuTotals.budgetTotal + vendorTotals.budgetTotal;
    const grandActual = mhuTotals.actualTotal + vendorTotals.actualTotal;
    const grandVariance = anyGrandActual ? grandBudget - grandActual : null;

    setText(`${totalGroup}BudgetTotal`, fmt2(grandBudget));
    setText(`${totalGroup}ActualTotal`, anyGrandActual ? fmt2(grandActual) : '-');
    setHtml(`${totalGroup}VarianceTotal`, varianceContent(grandVariance));
  }

  function renderTable() {
    const year = yearSelect.value;
    const month = monthSelect.value;
    if (!year || !month) {
      mhuBody.innerHTML = '';
      vendorBody.innerHTML = '';
      [mhuNoDataNote, vendorNoDataNote].forEach(note => {
        if (!note) return;
        note.textContent = 'Pilih tahun dan bulan.';
        note.classList.remove('d-none');
      });
      return;
    }

    const matching = allRowsFlat.filter(({ row, allRows }) => {
      const rowShipper = String(getFieldValue(row, 'shipper_code', allRows) ?? '').trim().toUpperCase();
      if (rowShipper !== shipperUpper) return false;
      const ym = laycanYearMonth(row.laycan_start);
      return ym !== null && ym.year === year && ym.month === String(Number(month));
    });

    function averageOf(activities) {
      return activities.map(activity => {
        const values = matching
          .map(({ row, allRows }) => parseOperationNumber(getFieldValue(row, activity.key, allRows)))
          .filter(v => v !== null);
        return values.length ? values.reduce((a, b) => a + b, 0) / values.length : null;
      });
    }

    currentMhuActuals = averageOf(MHU_ACTIVITIES);
    currentVendorActuals = averageOf(VENDOR_ACTIVITIES);

    mhuBody.innerHTML = buildActivityRows(MHU_ACTIVITIES, mhuBudgets, respGroup)
      + buildTotalRow(respGroup, 'MHU Responsibility', 'table-light fw-bold');
    vendorBody.innerHTML = buildActivityRows(VENDOR_ACTIVITIES, vendorBudgets, vendorGroup)
      + buildTotalRow(vendorGroup, 'Vendor Responsibility', 'table-light fw-bold')
      + buildTotalRow(totalGroup, 'Total Cycle Time', 'table-secondary fw-bold');

    updateComputedCells();

    const message = matching.length === 0 ? `Tidak ada data ${shipperUpper} pada periode ini.` : '';
    [mhuNoDataNote, vendorNoDataNote].forEach(note => {
      if (!note) return;
      if (message) {
        note.textContent = message;
        note.classList.remove('d-none');
      } else {
        note.classList.add('d-none');
      }
    });
  }

  wireBudgetInputs(mhuBody, mhuBudgets, updateComputedCells);
  wireBudgetInputs(vendorBody, vendorBudgets, updateComputedCells);

  yearSelect.addEventListener('change', () => {
    const year = yearSelect.value;
    if (!year) {
      replaceSelectOptions(monthSelect, '-- Bulan --', []);
      monthSelect.disabled = true;
      renderTable();
      return;
    }
    const months = monthsForYear(year);
    replaceSelectOptions(monthSelect, '-- Bulan --', months.map(m => ({ value: String(m), label: monthNames[m - 1] })));
    monthSelect.disabled = false;
    if (months.length) monthSelect.value = String(months[months.length - 1]);
    renderTable();
  });

  monthSelect.addEventListener('change', renderTable);

  (async function load() {
    const result = await fetchJson('/tlu-operation?ajax=1&action=all_operations');
    const rows = result.ok ? (result.data || []) : [];
    const groups = groupRowsByVessel(rows);
    allRowsFlat = groups.flatMap(group => group.map(row => ({ row, allRows: group })));

    if (availableYears.length) {
      yearSelect.value = availableYears[0];
      yearSelect.dispatchEvent(new Event('change'));
    } else {
      renderTable();
    }
  })();
}
