// "Waiting Loading Jetty Detail" donut chart on the TLU Operation landing
// page. Instantiated once per shipper via init({ shipper, idPrefix }),
// sharing that instance's period picker (#${idPrefix}_year/#${idPrefix}_month)
// with its MHU/Vendor Responsibility cards. Barges Arrival Early and Waiting
// Plan Loading are each averaged across every row for that shipper whose
// Laycan Start falls in the selected year/month; the center label shows
// their sum.
import { getFieldValue, parseOperationNumber } from '/assets/js/cycle-time.mjs';
import { groupRowsByVessel, fetchJson } from '/assets/js/tlu-operation-shared.mjs';

const ARRIVAL_COLOR = '#2f6f6d';
const WAITING_COLOR = '#e5e5e5';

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
  const canvas = document.getElementById(`${idPrefix}JettyDetailChart`);
  const centerLabel = document.getElementById(`${idPrefix}JettyDetailCenterLabel`);
  const legendArrivalValue = document.getElementById(`${idPrefix}JettyLegendArrivalValue`);
  const legendWaitingValue = document.getElementById(`${idPrefix}JettyLegendWaitingValue`);
  const noDataNote = document.getElementById(`${idPrefix}JettyNoDataNote`);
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

    function avgOf(key) {
      const values = matching
        .map(({ row, allRows }) => parseOperationNumber(getFieldValue(row, key, allRows)))
        .filter(v => v !== null);
      return values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0;
    }

    return {
      arrivalEarly: avgOf('barges_arrival_early'),
      waitingPlanLoading: avgOf('waiting_plan_loading'),
      count: matching.length,
    };
  }

  function render() {
    const result = averagesForPeriod();
    const arrival = result ? result.arrivalEarly : 0;
    const waiting = result ? result.waitingPlanLoading : 0;
    const total = arrival + waiting;

    if (legendArrivalValue) legendArrivalValue.textContent = `${fmt1(arrival)} Day`;
    if (legendWaitingValue) legendWaitingValue.textContent = `${fmt1(waiting)} Day`;
    if (centerLabel) centerLabel.innerHTML = `${fmt1(total)}<br>Day`;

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

    const data = [arrival, waiting];
    if (chart) {
      chart.data.datasets[0].data = data;
      chart.update();
      return;
    }

    chart = new Chart(canvas.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: ['Barges arrival Early', 'Waiting Plan loading'],
        datasets: [{ data, backgroundColor: [ARRIVAL_COLOR, WAITING_COLOR], borderWidth: 0 }],
      },
      options: {
        cutout: '65%',
        plugins: {
          legend: { display: false },
          tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ${fmt1(ctx.raw)} Day` } },
          datalabels: {
            color: (ctx) => (ctx.dataIndex === 0 ? '#fff' : '#555'),
            font: { weight: 'bold' },
            formatter: (value) => `${fmt1(value)} Day`,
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
