// "Waiting Disch MV Detail" horizontal bar chart on the TLU Operation
// landing page. Instantiated once per shipper via init({ shipper, idPrefix }),
// sharing that instance's period picker (#${idPrefix}_year/#${idPrefix}_month)
// with its MHU/Vendor Responsibility cards and jetty donut chart. Each
// category is averaged across every row for that shipper whose Laycan Start
// falls in the selected year/month.
import { getFieldValue, parseOperationNumber } from '/assets/js/cycle-time.mjs';
import { groupRowsByVessel, fetchJson } from '/assets/js/tlu-operation-shared.mjs';

// Top-to-bottom order matches the spec image; Chart.js horizontal bars
// (indexAxis: 'y') render the first array entry at the top.
const DISCH_MV_CATEGORIES = [
  { key: 'other_factor_p3', label: 'Others', color: '#ee9a9a' },
  { key: 'waiting_flf_p3', label: 'FLF', color: '#3f72b0' },
  { key: 'waiting_mv_p3', label: 'MV', color: '#8b4a1f' },
  { key: 'waiting_queuing_p3', label: 'Queing', color: '#cccccc' },
  { key: 'waiting_sequence_p3', label: 'Sequence', color: '#14213d' },
  { key: 'waiting_cargo_readiness_p3', label: 'Readiness', color: '#2f6f6d' },
];

function laycanYearMonth(laycanStart) {
  const m = String(laycanStart ?? '').trim().match(/^(\d{4})-(\d{2})/);
  return m ? { year: m[1], month: String(Number(m[2])) } : null;
}

function fmt1(value) {
  return Number.isFinite(value) ? value.toFixed(1) : '0.0';
}

export function init({ shipper = 'MHU', idPrefix = 'mhu' } = {}) {
  const shipperUpper = shipper.toUpperCase();
  const yearSelect = document.getElementById(`${idPrefix}_year`);
  const monthSelect = document.getElementById(`${idPrefix}_month`);
  const canvas = document.getElementById(`${idPrefix}DischMvDetailChart`);
  const noDataNote = document.getElementById(`${idPrefix}DischMvNoDataNote`);
  if (!yearSelect || !monthSelect || !canvas || typeof Chart === 'undefined') return;

  let allRowsFlat = [];
  let chart = null;

  function averagesForPeriod() {
    const year = yearSelect.value;
    const month = monthSelect.value;
    if (!year || !month) return null;

    const matching = allRowsFlat.filter(({ row, allRows }) => {
      const rowShipper = String(getFieldValue(row, 'shipper_code', allRows) ?? '').trim().toUpperCase();
      if (rowShipper !== shipperUpper) return false;
      const ym = laycanYearMonth(row.laycan_start);
      return ym !== null && ym.year === year && ym.month === String(Number(month));
    });

    const values = DISCH_MV_CATEGORIES.map(category => {
      const nums = matching
        .map(({ row, allRows }) => parseOperationNumber(getFieldValue(row, category.key, allRows)))
        .filter(v => v !== null);
      return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
    });

    return { values, count: matching.length };
  }

  function render() {
    const result = averagesForPeriod();
    const values = result ? result.values : DISCH_MV_CATEGORIES.map(() => 0);

    if (noDataNote) {
      if (!result) {
        noDataNote.textContent = 'Pilih tahun dan bulan.';
        noDataNote.classList.remove('d-none');
      } else if (result.count === 0) {
        noDataNote.textContent = `Tidak ada data ${shipperUpper} pada periode ini.`;
        noDataNote.classList.remove('d-none');
      } else {
        noDataNote.classList.add('d-none');
      }
    }

    if (chart) {
      chart.data.datasets[0].data = values;
      chart.update();
      return;
    }

    chart = new Chart(canvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels: DISCH_MV_CATEGORIES.map(c => c.label),
        datasets: [{
          data: values,
          backgroundColor: DISCH_MV_CATEGORIES.map(c => c.color),
          borderWidth: 0,
          barPercentage: 0.7,
        }],
      },
      options: {
        indexAxis: 'y',
        maintainAspectRatio: false,
        layout: { padding: { right: 140 } },
        scales: {
          x: { display: false, beginAtZero: true },
          y: { display: false },
        },
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${fmt1(ctx.raw)} Day` } },
          datalabels: {
            anchor: 'end',
            align: 'end',
            clamp: true,
            clip: false,
            color: '#495057',
            font: { weight: 'bold' },
            formatter: (value, ctx) => `${ctx.chart.data.labels[ctx.dataIndex]}, ${fmt1(value)} Day`,
          },
        },
      },
      plugins: typeof ChartDataLabels !== 'undefined' ? [ChartDataLabels] : [],
    });
  }

  yearSelect.addEventListener('change', render);
  monthSelect.addEventListener('change', render);

  (async function load() {
    const result = await fetchJson('/tlu-operation?ajax=1&action=all_operations');
    const rows = result.ok ? (result.data || []) : [];
    const groups = groupRowsByVessel(rows);
    allRowsFlat = groups.flatMap(group => group.map(row => ({ row, allRows: group })));
    render();
  })();
}
