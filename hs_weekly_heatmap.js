/* =====================================================================================================
 * hs_weekly_heatmap_v1.js — Looker custom visualization (weekly twin of hs_monthly_heatmap)
 * Rows = weeks (Sunday start), columns = cities + KSA, cell = SUM(numerator) / SUM(denominator).
 * Bottom row = WoW: latest week minus the week before, in percentage points.
 *
 * Query fields, in this order:
 *   dimension 1 = week start date (e.g. hs_nso_red_flags.week_start)
 *   dimension 2 = city
 *   measure   1 = numerator
 *   measure   2 = denominator
 * KSA = all rows of the week (every city, incl. 'Other'), so it matches the monthly KSA column.
 *
 * Options (set in the LookML dashboard element, same keys as hs_monthly_heatmap):
 *   subtitle, overall_label, higher_is_better, value_is_ratio, decimals, city_order
 * ===================================================================================================== */
looker.plugins.visualizations.add({
  id: 'hs_weekly_heatmap',
  label: 'HS Weekly Heatmap',
  options: {
    subtitle:         { type: 'string',  label: 'Subtitle',                 default: '' },
    overall_label:    { type: 'string',  label: 'Overall column label',     default: 'KSA' },
    higher_is_better: { type: 'boolean', label: 'Higher is better',         default: false },
    value_is_ratio:   { type: 'boolean', label: 'Show as %',                default: true },
    decimals:         { type: 'number',  label: 'Decimals',                 default: 2 },
    city_order:       { type: 'string',  label: 'City order (comma list)',  default: 'Dammam,Jeddah,Khobar,Madinah,Mecca,Riyadh' }
  },

  create: function (element) {
    element.innerHTML = '';
    var style = document.createElement('style');
    style.innerHTML = [
      '.hswh{font-family:Arial,Helvetica,sans-serif;width:100%;height:100%;overflow:auto;}',
      '.hswh .sub{background:#4A1C12;color:#FFFFFF;font-size:12px;text-align:center;padding:6px 8px;position:sticky;top:0;z-index:3;}',
      '.hswh table{border-collapse:collapse;width:100%;font-size:13px;}',
      '.hswh th{background:#4472C4;color:#FFFFFF;font-weight:700;padding:5px 6px;border:1px solid #FFFFFF;position:sticky;top:28px;z-index:2;}',
      '.hswh th.lbl{background:#DCE6F1;color:#1F1F1F;text-align:right;}',
      '.hswh td{padding:5px 6px;border:1px solid #FFFFFF;text-align:center;color:#1F1F1F;white-space:nowrap;}',
      '.hswh td.lbl{background:#DCE6F1;font-weight:700;text-align:right;}',
      '.hswh tr.wow td{font-weight:700;border-top:2px solid #5E2D20;}',
      '.hswh tr.wow td.lbl{background:#F6B93B;color:#1F1F1F;}',
      '.hswh .empty{padding:20px;color:#5E2D20;text-align:center;}'
    ].join('');
    element.appendChild(style);
    this._box = document.createElement('div');
    this._box.className = 'hswh';
    element.appendChild(this._box);
  },

  updateAsync: function (data, element, config, queryResponse, details, done) {
    this.clearErrors();
    var dims = queryResponse.fields.dimension_like || [];
    var meas = queryResponse.fields.measure_like || [];
    if (dims.length < 2 || meas.length < 2) {
      this.addError({ title: 'Needs 2 dimensions and 2 measures',
                      message: 'Fields: week start date, city, numerator, denominator.' });
      done(); return;
    }

    var truthy = function (v, dflt) {
      if (v === undefined || v === null || v === '') return dflt;
      return v === true || v === 'true' || v === 1;
    };
    var higherBetter = truthy(config.higher_is_better, false);
    var isRatio      = truthy(config.value_is_ratio, true);
    var dec          = (config.decimals === undefined || config.decimals === null || config.decimals === '') ? 2 : Number(config.decimals);
    var overall      = config.overall_label || 'KSA';
    var cities       = String(config.city_order || 'Dammam,Jeddah,Khobar,Madinah,Mecca,Riyadh')
                         .split(',').map(function (c) { return c.trim(); }).filter(Boolean);

    var wF = dims[0].name, cF = dims[1].name, nF = meas[0].name, dF = meas[1].name;
    var num = function (cell) { var v = cell && cell.value; return (v === null || v === undefined || isNaN(Number(v))) ? 0 : Number(v); };

    // aggregate: week -> city -> {n, d}; week -> overall {n, d}
    var weeks = {}, order = [];
    data.forEach(function (row) {
      var w = row[wF] && row[wF].value; if (!w) return;
      w = String(w).substring(0, 10);
      var c = row[cF] && row[cF].value;
      if (!weeks[w]) { weeks[w] = { cells: {}, all: { n: 0, d: 0 } }; order.push(w); }
      var n = num(row[nF]), d = num(row[dF]);
      weeks[w].all.n += n; weeks[w].all.d += d;
      if (c) {
        if (!weeks[w].cells[c]) weeks[w].cells[c] = { n: 0, d: 0 };
        weeks[w].cells[c].n += n; weeks[w].cells[c].d += d;
      }
    });
    order.sort();
    if (!order.length) { this._box.innerHTML = '<div class="empty">No data</div>'; done(); return; }

    var ratio = function (o) { return (o && o.d) ? o.n / o.d : null; };
    var cols = cities.concat([overall]);
    var val = function (w, col) { return col === overall ? ratio(weeks[w].all) : ratio(weeks[w].cells[col]); };

    // colour scale over all cells (cities + overall)
    var all = [];
    order.forEach(function (w) { cols.forEach(function (c) { var v = val(w, c); if (v !== null) all.push(v); }); });
    var lo = Math.min.apply(null, all), hi = Math.max.apply(null, all);
    var lerp = function (a, b, t) { return Math.round(a + (b - a) * t); };
    var mix = function (c1, c2, t) {
      return 'rgb(' + lerp(c1[0], c2[0], t) + ',' + lerp(c1[1], c2[1], t) + ',' + lerp(c1[2], c2[2], t) + ')';
    };
    var GREEN = [99, 190, 123], YELLOW = [255, 235, 132], RED = [248, 105, 107];
    var colour = function (v) {
      if (v === null || hi === lo) return '#FFFFFF';
      var t = (v - lo) / (hi - lo);            // 0 = lowest, 1 = highest
      if (higherBetter) t = 1 - t;            // t = badness
      return t < 0.5 ? mix(GREEN, YELLOW, t * 2) : mix(YELLOW, RED, (t - 0.5) * 2);
    };

    var fmt = function (v) {
      if (v === null || isNaN(v)) return '–';
      return isRatio ? (v * 100).toFixed(dec) + '%' : v.toFixed(dec);
    };
    var fmtDiff = function (v) {
      if (v === null || isNaN(v)) return '–';
      var s = isRatio ? (v * 100).toFixed(dec) + '%' : v.toFixed(dec);
      return (v > 0 ? '+' : '') + s;
    };
    var MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    var wLabel = function (w) {                // '2026-11-22' -> "22 Nov'26"
      var p = w.split('-');
      return Number(p[2]) + ' ' + MON[Number(p[1]) - 1] + "'" + p[0].substring(2);
    };

    var esc = function (s) { return String(s).replace(/[&<>"]/g, function (m) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]; }); };

    var h = '';
    if (config.subtitle) h += '<div class="sub">' + esc(config.subtitle) + '</div>';
    h += '<table><thead><tr><th class="lbl">Week (Sun)</th>';
    cols.forEach(function (c) { h += '<th>' + esc(c) + '</th>'; });
    h += '</tr></thead><tbody>';

    order.forEach(function (w) {
      h += '<tr><td class="lbl">' + wLabel(w) + '</td>';
      cols.forEach(function (c) {
        var v = val(w, c);
        h += '<td style="background:' + colour(v) + '">' + fmt(v) + '</td>';
      });
      h += '</tr>';
    });

    // WoW row: latest week vs the week before
    if (order.length >= 2) {
      var last = order[order.length - 1], prev = order[order.length - 2];
      h += '<tr class="wow"><td class="lbl">WoW (' + wLabel(last) + ')</td>';
      cols.forEach(function (c) {
        var a = val(last, c), b = val(prev, c);
        var d = (a === null || b === null) ? null : a - b;
        var good = d === null ? null : (higherBetter ? d >= 0 : d <= 0);
        var bg = d === null ? '#FFFFFF' : (good ? '#C6EFCE' : '#FFC7CE');
        h += '<td style="background:' + bg + '">' + fmtDiff(d) + '</td>';
      });
      h += '</tr>';
    }
    h += '</tbody></table>';
    this._box.innerHTML = h;

    // start scrolled to the latest weeks
    this._box.scrollTop = this._box.scrollHeight;
    done();
  }
});
