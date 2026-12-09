/*
 * Churn NSE Flow — Looker custom visualization (v1.3: contribution to churned + contribution to total)
 * ---------------------------------------------------------------------------
 * Fixed churn flow tree: Total -> Retained / Churned -> Seamless / Non-seamless
 *   Seamless     -> Visited app / Did not visit -> drop stage of the last visit   (shades of pink)
 *   Non-seamless -> NSE components (one per customer, parts add up)             (shades of blue)
 * Click any box -> 12-month trend panel (churn rate | churned customers | % of all churned).
 * In-chart toggles: NSE basis (Last order | All orders in M-1) and month (default = latest).
 *
 * Query (explore cx_churn_flow_monthly), in this order:
 *   dimensions: churn_month (month), nse_basis, component, drop_stage
 *   optional  : is_focus_month (yes/no) -> month opened on load = the dashboard Churn Month filter
 *   measures  : customers, churned_customers
 * Brand palette: FBEF00 yellow, FEFFF8 cream, 5E2D20 brown, 13B1E2 blue, ED2FB7 pink, D4E9FF light blue.
 *
 * Register (manifest.lkml or Admin > Visualizations):
 *   ID    : churn_nse_flow
 *   Label : Churn NSE Flow
 *   Main  : https://shahkhan-bit.github.io/looker-viz/churn_nse_flow.js
 */
(function () {
  var C = { yellow: '#FBEF00', cream: '#FEFFF8', brown: '#5E2D20', blue: '#13B1E2', pink: '#ED2FB7', light: '#D4E9FF', white: '#FFFFFF' };
  var PINKS = ['#6E0D4C', '#8F1265', '#B0177F', '#CF2299', '#ED2FB7', '#F263C8', '#F79AD9', '#FBCBEB'];   // dark -> light
  var BLUES = ['#06324A', '#08486A', '#0A6E8F', '#0B86B0', '#13B1E2', '#52C5EC', '#8ED9F3', '#C4ECFA'];   // dark -> light
  var COMPONENTS = ['Cancellation', 'PDI issue', 'Partial fulfilment', 'Late delivery (DT)', 'ETA miss', 'Contact', 'Bad rating', 'Unclassified NSE'];
  var STAGES = [['4. Checkout', 'Checkout'], ['3. Menu', 'Menu'], ['2. Shop', 'Shop list'], ['1. Home', 'Home only']];
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  // ------------------------------------------------------------------ helpers
  function h(tag, css, parent, text) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text !== undefined && text !== null) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }
  function num(cell) { var v = Number(cell && cell.value); return isFinite(v) ? v : 0; }
  function val(cell) { return cell && cell.value !== undefined && cell.value !== null ? String(cell.value) : null; }
  function fmtInt(v) { return Math.round(v).toLocaleString('en-US'); }
  function fmtK(v) { var a = Math.abs(v); return a >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (v / 1e3).toFixed(1) + 'K' : fmtInt(v); }
  function fmtPct(v, d) { return (v === null || v === undefined || !isFinite(v)) ? '\u2013' : (v * 100).toFixed(d === undefined ? 1 : d) + '%'; }
  function monthLabel(m) { var p = String(m).split('-'); return MON[(+p[1] || 1) - 1] + ' ' + p[0]; }
  function monthShort(m) { var p = String(m).split('-'); return MON[(+p[1] || 1) - 1] + ' ' + String(p[0]).slice(2); }
  function isDark(hex) {
    var c = parseInt(hex.slice(1), 16), r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.58;
  }

  // ------------------------------------------------------------------ data
  function readRows(data, q) {
    var dims = (q.fields && (q.fields.dimension_like || q.fields.dimensions)) || [];
    var meas = (q.fields && (q.fields.measure_like || q.fields.measures)) || [];
    function find(arr, test, idx) { for (var i = 0; i < arr.length; i++) if (test(arr[i].name)) return arr[i]; return arr[idx]; }
    var fm = find(dims, function (n) { return n.indexOf('churn_month') >= 0 || n.indexOf('_month') >= 0; }, 0);
    var fb = find(dims, function (n) { return n.indexOf('nse_basis') >= 0; }, 1);
    var fc = find(dims, function (n) { return /\.component$/.test(n); }, 2);
    var fs = find(dims, function (n) { return n.indexOf('drop_stage') >= 0; }, 3);
    var mc = find(meas, function (n) { return /\.customers$/.test(n); }, 0);
    var mh = find(meas, function (n) { return n.indexOf('churned') >= 0; }, 1);
    var ff = null;
    for (var j = 0; j < dims.length; j++) if (dims[j].name.indexOf('is_focus_month') >= 0) ff = dims[j];
    if (!fm || !fb || !fc || !fs || !mc || !mh)
      throw new Error('Needs dimensions churn_month, nse_basis, component, drop_stage and measures customers, churned customers.');
    return data.map(function (r) {
      return { m: String(val(r[fm.name]) || '').slice(0, 7), b: val(r[fb.name]), c: val(r[fc.name]) || 'Seamless',
               s: val(r[fs.name]) || 'Not-Returned', cu: num(r[mc.name]), ch: num(r[mh.name]),
               f: ff ? /^(yes|true)$/i.test(String(val(r[ff.name]))) : false };
    }).filter(function (r) { return r.m && r.b; });
  }

  // node definitions: predicate on a row (already filtered to basis + month)
  function nodeDefs() {
    var d = {
      total:      { label: 'Total customers', sub: 'active in M-1', p: function () { return true; }, kind: 'total' },
      retained:   { label: 'Retained', p: function () { return true; }, kind: 'retained', parent: 'total' },
      churned:    { label: 'Churned', p: function () { return true; }, kind: 'churned', parent: 'total' },
      seamless:   { label: 'Seamless', p: function (r) { return r.c === 'Seamless'; }, fam: 'pink', parent: 'churned' },
      nse:        { label: 'Non-seamless (NSE)', p: function (r) { return r.c !== 'Seamless'; }, fam: 'blue', parent: 'churned' },
      visited:    { label: 'Visited app', sub: 'in churn month', p: function (r) { return r.c === 'Seamless' && r.s !== 'Not-Returned'; }, fam: 'pink', parent: 'seamless', grp: 'visit' },
      notvisited: { label: 'Did not visit', sub: 'no session', p: function (r) { return r.c === 'Seamless' && r.s === 'Not-Returned'; }, fam: 'pink', parent: 'seamless', grp: 'visit' }
    };
    STAGES.forEach(function (s) {
      d['stage:' + s[0]] = { label: s[1], sub: 'last visit', p: function (r) { return r.c === 'Seamless' && r.s === s[0]; }, fam: 'pink', parent: 'visited', grp: 'stage' };
    });
    COMPONENTS.forEach(function (c) {
      d['comp:' + c] = { label: c, p: function (r) { return r.c === c; }, fam: 'blue', parent: 'nse', grp: 'comp' };
    });
    return d;
  }

  function aggregate(rows, basis, month, pred) {
    var cu = 0, ch = 0;
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      if (r.b === basis && r.m === month && pred(r)) { cu += r.cu; ch += r.ch; }
    }
    return { cu: cu, ch: ch };
  }

  // metric value of a node in a month
  function metric(rows, s, key, month, which) {
    var def = s.defs[key];
    var all = aggregate(rows, s.basis, month, function () { return true; });
    var a = aggregate(rows, s.basis, month, def.p);
    if (def.kind === 'retained') {
      if (which === 'rate')  return all.cu ? (all.cu - all.ch) / all.cu : null;
      if (which === 'count') return all.cu - all.ch;
      if (which === 'total') return all.cu ? (all.cu - all.ch) / all.cu : null;
      return null;
    }
    if (def.kind === 'total' || def.kind === 'churned') {
      if (which === 'rate')  return all.cu ? all.ch / all.cu : null;
      if (which === 'count') return all.ch;
      if (which === 'total') return def.kind === 'churned' ? (all.cu ? all.ch / all.cu : null) : 1;
      return def.kind === 'churned' ? 1 : null;
    }
    if (which === 'rate')  return a.cu ? a.ch / a.cu : null;
    if (which === 'count') return a.ch;
    if (which === 'total') return all.cu ? a.ch / all.cu : null;   // contribution to total customers
    return all.ch ? a.ch / all.ch : null;   // contribution to all churned
  }

  // ------------------------------------------------------------------ render
  function render(element, ctx) {
    var s = ctx.s, rows = ctx.rows;
    var host = ctx.host;
    host.innerHTML = '';
    var months = s.months, month = s.month;
    var prevMonth = months[months.indexOf(month) - 1];
    var all = aggregate(rows, s.basis, month, function () { return true; });
    var allPrev = prevMonth ? aggregate(rows, s.basis, prevMonth, function () { return true; }) : null;

    // ---------- header: basis toggle + month picker + legend
    var head = h('div', 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:10px 12px;background:' + C.yellow + ';border-radius:14px;margin:8px 8px 6px;font:13px Arial,sans-serif;color:' + C.brown, host);
    function chip(parent, label, on, click, title) {
      var b = h('button', 'border:2px solid ' + C.brown + ';border-radius:999px;padding:5px 12px;font:bold 12.5px Arial,sans-serif;cursor:pointer;' +
        'background:' + (on ? C.brown : C.cream) + ';color:' + (on ? C.yellow : C.brown) + ';', parent, label);
      if (title) b.title = title;
      b.addEventListener('click', click);
      return b;
    }
    h('b', 'margin-right:2px', head, 'NSE based on');
    chip(head, 'Last order before churn', s.basis === 'Last order', function () { s.basis = 'Last order'; render(element, ctx); },
      "Non-seamless if the customer's last order in M-1 had any NSE flag");
    chip(head, 'All orders in M-1', s.basis === 'All orders in M-1', function () { s.basis = 'All orders in M-1'; render(element, ctx); },
      'Non-seamless if any order in M-1 had an NSE flag; component = the condition hit most often');
    h('b', 'margin-left:14px;margin-right:2px', head, 'Churn month');
    var sel = h('select', 'border:2px solid ' + C.brown + ';border-radius:10px;padding:4px 8px;font:bold 12.5px Arial,sans-serif;background:' + C.cream + ';color:' + C.brown, head);
    months.slice().reverse().forEach(function (m) {
      var o = h('option', '', sel, monthLabel(m) + (m === months[months.length - 1] ? '  (latest)' : '')); o.value = m; if (m === month) o.selected = true;
    });
    sel.addEventListener('change', function () { s.month = sel.value; render(element, ctx); });
    var lg = h('span', 'margin-left:auto;display:flex;gap:10px;align-items:center;font-size:12px', head);
    [['Seamless branch', PINKS[2]], ['Non-seamless branch', BLUES[2]]].forEach(function (x) {
      var w = h('span', 'display:flex;align-items:center;gap:5px', lg);
      h('span', 'display:inline-block;width:28px;height:12px;border-radius:4px;background:linear-gradient(90deg,' + (x[1] === PINKS[2] ? PINKS[0] + ',' + PINKS[6] : BLUES[0] + ',' + BLUES[6]) + ')', w);
      h('span', '', w, x[0]);
    });
    h('span', 'font-size:11.5px;opacity:.85', lg, 'darker = bigger share');

    // ---------- tree
    var treeWrap = h('div', 'position:relative;margin:4px 8px 0;padding:6px 4px 10px', host);
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('style', 'position:absolute;left:0;top:0;width:100%;height:100%;pointer-events:none;z-index:0;overflow:visible');
    treeWrap.appendChild(svg);
    var els = {};

    function shadeFor(fam, rank, n) {
      var pal = fam === 'pink' ? PINKS : BLUES;
      var idx = n <= 1 ? 2 : Math.round(1 + rank * (5 / (n - 1)));   // 1 (dark) .. 6 (light)
      return pal[Math.max(0, Math.min(pal.length - 1, idx))];
    }

    function box(parent, key, opts) {
      var def = s.defs[key];
      var a = aggregate(rows, s.basis, month, def.p);
      var shareTotal, count;
      if (def.kind === 'total')       { shareTotal = 1; count = all.cu; }
      else if (def.kind === 'retained') { shareTotal = all.cu ? (all.cu - all.ch) / all.cu : null; count = all.cu - all.ch; }
      else if (def.kind === 'churned')  { shareTotal = all.cu ? all.ch / all.cu : null; count = all.ch; }
      else { shareTotal = all.cu ? a.ch / all.cu : null; count = a.ch; }
      // change vs previous month (pp of total)
      var delta = null;
      if (allPrev && allPrev.cu) {
        var ap = aggregate(rows, s.basis, prevMonth, def.p), prevShare;
        if (def.kind === 'total') prevShare = null;
        else if (def.kind === 'retained') prevShare = (allPrev.cu - allPrev.ch) / allPrev.cu;
        else if (def.kind === 'churned') prevShare = allPrev.ch / allPrev.cu;
        else prevShare = ap.ch / allPrev.cu;
        if (prevShare !== null && shareTotal !== null) delta = shareTotal - prevShare;
      }
      var bg = opts.bg, fg = isDark(bg) ? C.yellow : C.brown, sub = isDark(bg) ? C.white : C.brown;
      var selected = s.sel === key;
      var b = h('div', 'position:relative;z-index:1;border-radius:16px;padding:9px 10px 8px;cursor:pointer;text-align:center;background:' + bg + ';' +
        'box-shadow:' + (selected ? '0 0 0 3px ' + C.cream + ',0 0 0 6px ' + C.brown : '0 2px 0 rgba(94,45,32,.25)') + ';' +
        'transition:transform .12s ease;min-width:0;' + (opts.css || ''), parent);
      b.onmouseenter = function () { b.style.transform = 'translateY(-2px)'; };
      b.onmouseleave = function () { b.style.transform = ''; };
      h('div', 'font:bold 13px Arial,sans-serif;color:' + fg + ';white-space:nowrap;overflow:hidden;text-overflow:ellipsis', b, def.label);
      h('div', 'font:bold ' + (opts.big || 24) + 'px Arial,sans-serif;color:' + fg + ';line-height:1.15;margin-top:2px', b,
        def.kind === 'total' ? fmtInt(count) : fmtPct(shareTotal, shareTotal !== null && shareTotal < 0.01 ? 2 : 1));
      var line2 = def.kind === 'total' ? (def.sub || '') : fmtInt(count) + (def.kind === 'retained' ? ' customers' : ' churned');
      h('div', 'font:12px Arial,sans-serif;color:' + sub + ';margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', b, line2);
      if (opts.rate) {
        h('div', 'font:bold 12px Arial,sans-serif;color:' + fg + ';margin-top:2px', b, 'churn ' + fmtPct(a.cu ? a.ch / a.cu : null) + ' of ' + fmtK(a.cu));
      }
      if (delta !== null && Math.abs(delta) >= 0.00005) {
        var up = delta > 0;
        var good = def.kind === 'retained' ? up : !up;
        h('div', 'display:inline-block;margin-top:4px;padding:1px 7px;border-radius:999px;font:bold 11px Arial,sans-serif;' +
          'background:' + (good ? C.light : C.yellow) + ';color:' + C.brown, b,
          (up ? '\u25B2 ' : '\u25BC ') + Math.abs(delta * 100).toFixed(2) + ' pp vs ' + monthShort(prevMonth));
      }
      b.title = def.label + '\n' + (def.kind === 'total' ? fmtInt(count) + ' customers active in M-1' :
        fmtPct(shareTotal, 2) + ' of total customers\n' + fmtInt(count) + (def.kind === 'retained' ? ' retained' : ' churned') +
        (opts.rate ? '\nChurn rate of customers with this condition: ' + fmtPct(a.cu ? a.ch / a.cu : null, 2) + ' (' + fmtInt(a.cu) + ' customers)' : '')) +
        '\nClick for the 12-month trend';
      b.addEventListener('click', function () { s.sel = key; render(element, ctx); });
      els[key] = b;
      return b;
    }
    function row(cols, css) { return h('div', 'display:grid;grid-template-columns:' + cols + ';gap:12px;margin-bottom:22px;' + (css || ''), treeWrap); }
    function label(parent, text) { return h('div', 'font:bold 11.5px Arial,sans-serif;color:' + C.brown + ';letter-spacing:.3px;margin:-12px 0 6px;text-transform:uppercase;position:relative;z-index:1;display:inline-block;background:' + C.cream + ';padding:0 4px;border-radius:4px', parent, text); }

    var r1 = row('1fr minmax(200px,280px) 1fr');
    h('div', '', r1); box(r1, 'total', { bg: C.brown, big: 26 }); h('div', '', r1);
    var r2 = row('1fr minmax(170px,240px) minmax(170px,240px) 1fr');
    h('div', '', r2); box(r2, 'retained', { bg: C.light }); box(r2, 'churned', { bg: C.yellow, css: 'border:2px solid ' + C.brown }); h('div', '', r2);
    var r3 = row('minmax(0,0.85fr) minmax(0,1.6fr)');
    var l3 = h('div', 'display:flex;justify-content:center', r3), rr3 = h('div', 'display:flex;justify-content:center', r3);
    box(l3, 'seamless', { bg: C.pink, css: 'width:240px' });
    box(rr3, 'nse', { bg: C.blue, css: 'width:260px' });

    var r4 = row('minmax(0,0.85fr) minmax(0,1.6fr)', 'align-items:start');
    var left = h('div', '', r4), right = h('div', '', r4);
    // seamless side
    label(left, 'Seamless churners \u00B7 app visit in churn month');
    var visitRow = h('div', 'display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:22px', left);
    var vv = ['visited', 'notvisited'].map(function (k) { return { k: k, v: aggregate(rows, s.basis, month, s.defs[k].p).ch }; })
      .sort(function (a, b) { return b.v - a.v; });
    var visitShade = {}; vv.forEach(function (x, i) { visitShade[x.k] = shadeFor('pink', i + 1, 4); });
    box(visitRow, 'visited', { bg: visitShade.visited }); box(visitRow, 'notvisited', { bg: visitShade.notvisited });
    label(left, 'Visited \u00B7 drop stage on the last visit');
    var stRow = h('div', 'display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px', left);
    var sv = STAGES.map(function (x) { return { k: 'stage:' + x[0], v: aggregate(rows, s.basis, month, s.defs['stage:' + x[0]].p).ch }; })
      .sort(function (a, b) { return b.v - a.v; });
    sv.forEach(function (x, i) { box(stRow, x.k, { bg: shadeFor('pink', i + 2, 7), big: 20 }); });
    // non-seamless side
    var comps = COMPONENTS.map(function (c) { return { k: 'comp:' + c, v: aggregate(rows, s.basis, month, s.defs['comp:' + c].p) }; })
      .filter(function (x) { return x.v.cu > 0 || x.k !== 'comp:Unclassified NSE'; })
      .sort(function (a, b) { return b.v.ch - a.v.ch; });
    var nseCh = aggregate(rows, s.basis, month, s.defs.nse.p).ch;
    label(right, 'NSE components \u00B7 one per customer, parts add up to ' + fmtPct(all.cu ? nseCh / all.cu : null) + ' of total');
    var compRow = h('div', 'display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px', right);
    comps.forEach(function (x, i) { box(compRow, x.k, { bg: shadeFor('blue', i, comps.length), big: 21, rate: true }); });

    // ---------- connectors (drawn after layout)
    function drawLinks() {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      var base = treeWrap.getBoundingClientRect();
      Object.keys(els).forEach(function (k) {
        var def = s.defs[k];
        if (!def.parent || !els[def.parent]) return;
        var a = els[def.parent].getBoundingClientRect(), b = els[k].getBoundingClientRect();
        if (!a.width || !b.width) return;
        var x1 = a.left + a.width / 2 - base.left, y1 = a.bottom - base.top;
        var x2 = b.left + b.width / 2 - base.left, y2 = b.top - base.top;
        var my = (y1 + y2) / 2;
        var col = def.fam === 'pink' ? PINKS[1] : def.fam === 'blue' ? BLUES[1] : C.brown;
        var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
        p.setAttribute('d', 'M' + x1 + ',' + y1 + ' C' + x1 + ',' + my + ' ' + x2 + ',' + my + ' ' + x2 + ',' + y2);
        p.setAttribute('fill', 'none'); p.setAttribute('stroke', col);
        p.setAttribute('stroke-width', s.sel === k ? 4 : 2.5); p.setAttribute('stroke-opacity', s.sel === k ? 1 : 0.75);
        p.setAttribute('stroke-linecap', 'round');
        svg.appendChild(p);
      });
    }
    drawLinks();
    if (window.requestAnimationFrame) window.requestAnimationFrame(drawLinks);

    // ---------- trend panel
    renderPanel(h('div', 'margin:4px 8px 10px;border:2px solid ' + C.brown + ';border-radius:16px;background:' + C.white + ';padding:12px 14px', host), ctx);
  }

  function renderPanel(panel, ctx) {
    var s = ctx.s, rows = ctx.rows, def = s.defs[s.sel] || s.defs.nse;
    var upto = s.months.indexOf(s.month);
    var months = s.months.slice(Math.max(0, upto - 11), upto + 1);
    var which = s.metric;
    if (which === 'share' && def.kind) which = 'rate';
    if (which === 'total' && def.kind === 'total') which = 'rate';
    var vals = months.map(function (m) { return metric(rows, s, s.sel, m, which); });
    var ref = which === 'rate' && !def.kind ? months.map(function (m) { return metric(rows, s, 'churned', m, 'rate'); }) : null;
    var fmt = which === 'count' ? function (v) { return v === null ? '\u2013' : fmtInt(v); } : function (v) { return fmtPct(v, 1); };

    var top = h('div', 'display:flex;flex-wrap:wrap;align-items:center;gap:8px;font:13px Arial,sans-serif;color:' + C.brown, panel);
    var famCol = def.fam === 'pink' ? PINKS[2] : def.fam === 'blue' ? BLUES[2] : C.brown;
    h('span', 'display:inline-block;width:14px;height:14px;border-radius:4px;background:' + famCol, top);
    h('b', 'font-size:17px', top, def.label);
    h('span', 'opacity:.8', top, '\u00B7 12 months to ' + monthLabel(s.month) + ' \u00B7 ' + s.basis + ' basis');
    h('span', 'flex:1', top);
    [['rate', def.kind === 'retained' ? 'Retention rate' : 'Churn rate'], ['count', def.kind === 'retained' ? 'Retained customers' : 'Churned customers'], ['share', '% of all churned'], ['total', 'Contribution %']].forEach(function (o) {
      if (o[0] === 'share' && def.kind) return;
      if (o[0] === 'total' && def.kind === 'total') return;
      var on = which === o[0];
      var b = h('button', 'border:2px solid ' + C.brown + ';border-radius:999px;padding:4px 11px;font:bold 12px Arial,sans-serif;cursor:pointer;background:' +
        (on ? C.brown : C.cream) + ';color:' + (on ? C.yellow : C.brown), top, o[1]);
      b.addEventListener('click', function () { s.metric = o[0]; var p = panel.parentNode; var np = document.createElement('div'); np.style.cssText = panel.style.cssText; p.replaceChild(np, panel); renderPanel(np, ctx); });
    });
    if (which === 'rate' && !def.kind) h('div', 'width:100%;font:12px Arial,sans-serif;color:' + C.brown + ';opacity:.85', top,
      'Churn rate = churned \u00F7 all customers in this box (churned + retained). Dashed line = overall churn rate.');
    if (which === 'share') h('div', 'width:100%;font:12px Arial,sans-serif;color:' + C.brown + ';opacity:.85', top,
      'Contribution = churned in this box \u00F7 all churned customers (how much of the churn comes from here). Hover a point for the pp it adds to the churn rate' +
      (def.parent && !s.defs[def.parent].kind ? ' and its share of ' + s.defs[def.parent].label + ' churners.' : '.'));
    if (which === 'total') h('div', 'width:100%;font:12px Arial,sans-serif;color:' + C.brown + ';opacity:.85', top,
      'Contribution % = ' + (def.kind === 'retained' ? 'retained' : 'churned') + ' customers in this box \u00F7 all active customers (the big % on the box). Boxes add up: Seamless % + Non-seamless % = Churn %.');
    function ppOfRate(m) {
      var a = aggregate(rows, s.basis, m, function () { return true; });
      var c = metric(rows, s, s.sel, m, 'count');
      return a.cu && c !== null ? c / a.cu : null;
    }
    function shareOfParent(m) {
      if (!def.parent || s.defs[def.parent].kind) return null;
      var pc = metric(rows, s, def.parent, m, 'count'), c = metric(rows, s, s.sel, m, 'count');
      return pc ? c / pc : null;
    }

    // KPIs
    var last = vals[vals.length - 1], prev = vals.length > 1 ? vals[vals.length - 2] : null;
    var valid = vals.filter(function (v) { return v !== null; });
    var avg = valid.length ? valid.reduce(function (a, b) { return a + b; }, 0) / valid.length : null;
    var peakIdx = vals.indexOf(Math.max.apply(null, valid));
    var kp = h('div', 'display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:10px 0 6px', panel);
    function k(lbl, v, color) {
      var d = h('div', 'background:' + C.cream + ';border:2px solid ' + C.brown + '22;border-radius:12px;padding:7px 10px;font:12px Arial,sans-serif;color:' + C.brown, kp, lbl);
      h('div', 'font:bold 19px Arial,sans-serif;margin-top:2px;color:' + (color || C.brown), d, v);
    }
    k(monthLabel(s.month), fmt(last));
    var worse = (def.kind === 'retained') ? (last < prev) : (last > prev);
    k('vs ' + (months.length > 1 ? monthLabel(months[months.length - 2]) : 'previous'),
      prev === null || last === null ? '\u2013' : (last >= prev ? '\u25B2 ' : '\u25BC ') + (which === 'count' ? fmtInt(Math.abs(last - prev)) : (Math.abs(last - prev) * 100).toFixed(2) + ' pp'),
      prev === null ? C.brown : worse ? C.pink : BLUES[2]);
    k('12-month average', fmt(avg));
    k('Peak month', peakIdx >= 0 ? monthLabel(months[peakIdx]) + ' \u00B7 ' + fmt(vals[peakIdx]) : '\u2013');

    // chart
    var W = Math.max(520, (panel.clientWidth || 900) - 30), H = 240, pl = 58, pr = 34, pt = 30, pb = 28;
    var pool = valid.concat(ref ? ref.filter(function (v) { return v !== null; }) : []);
    var mx = Math.max.apply(null, pool.concat([0])), mn = Math.min.apply(null, pool.concat([mx]));
    var span = mx - mn || Math.abs(mx) || 1; mx += span * 0.15; mn = Math.max(0, mn - span * 0.15);
    function X(i) { return pl + (months.length > 1 ? i * (W - pl - pr) / (months.length - 1) : (W - pl - pr) / 2); }
    function Y(v) { return pt + (H - pt - pb) * (1 - (v - mn) / ((mx - mn) || 1)); }
    var NS = 'http://www.w3.org/2000/svg';
    var chartWrap = h('div', 'position:relative', panel);
    var sv = document.createElementNS(NS, 'svg');
    sv.setAttribute('viewBox', '0 0 ' + W + ' ' + H); sv.setAttribute('width', '100%'); sv.setAttribute('style', 'display:block;font-family:Arial,sans-serif');
    chartWrap.appendChild(sv);
    function el(tag, attrs, text) { var n = document.createElementNS(NS, tag); for (var a in attrs) n.setAttribute(a, attrs[a]); if (text !== undefined) n.textContent = text; sv.appendChild(n); return n; }
    for (var g = 0; g <= 4; g++) {
      var gv = mn + (mx - mn) * g / 4;
      el('line', { x1: pl, x2: W - pr, y1: Y(gv), y2: Y(gv), stroke: C.brown, 'stroke-opacity': 0.12 });
      el('text', { x: pl - 8, y: Y(gv) + 4, 'text-anchor': 'end', 'font-size': 11.5, fill: C.brown }, which === 'count' ? fmtK(gv) : (gv * 100).toFixed(gv < 0.1 ? 1 : 0) + '%');
    }
    months.forEach(function (m, i) { el('text', { x: X(i), y: H - 8, 'text-anchor': 'middle', 'font-size': 11.5, fill: C.brown, 'font-weight': m === s.month ? 'bold' : 'normal' }, monthShort(m)); });
    var lineCol = def.fam === 'blue' ? BLUES[2] : def.fam === 'pink' ? PINKS[2] : C.pink;
    var pts = vals.map(function (v, i) { return v === null ? null : [X(i), Y(v)]; }).filter(Boolean);
    if (ref) {
      el('polyline', { points: ref.map(function (v, i) { return v === null ? '' : X(i) + ',' + Y(v); }).join(' '), fill: 'none', stroke: C.brown, 'stroke-width': 2, 'stroke-dasharray': '6 5', 'stroke-opacity': 0.7 });
    }
    if (pts.length) {
      el('path', { d: 'M' + pts.map(function (p) { return p.join(','); }).join(' L') + ' L' + pts[pts.length - 1][0] + ',' + (H - pb) + ' L' + pts[0][0] + ',' + (H - pb) + ' Z', fill: lineCol, 'fill-opacity': 0.12 });
      el('polyline', { points: pts.map(function (p) { return p.join(','); }).join(' '), fill: 'none', stroke: lineCol, 'stroke-width': 3.5, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    }
    var tip = h('div', 'position:absolute;pointer-events:none;display:none;background:' + C.brown + ';color:' + C.yellow + ';border-radius:10px;padding:6px 10px;font:12px Arial,sans-serif;white-space:nowrap;z-index:5', chartWrap);
    vals.forEach(function (v, i) {
      if (v === null) return;
      el('text', { x: X(i), y: Y(v) - 11, 'text-anchor': 'middle', 'font-size': 11.5, 'font-weight': 'bold', fill: C.brown,
                   stroke: C.white, 'stroke-width': 3, 'paint-order': 'stroke' },
         which === 'count' ? fmtK(v) : (v * 100).toFixed(1) + '%');
      var c = el('circle', { cx: X(i), cy: Y(v), r: i === vals.length - 1 ? 6 : 4.5, fill: i === vals.length - 1 ? C.brown : lineCol, stroke: C.white, 'stroke-width': 2, style: 'cursor:pointer' });
      var hit = el('circle', { cx: X(i), cy: Y(v), r: 14, fill: 'transparent', style: 'cursor:pointer' });
      hit.addEventListener('mouseenter', function () {
        var wr = chartWrap.getBoundingClientRect(), sc = (wr.width || W) / W;
        tip.innerHTML = '';
        h('b', '', tip, monthLabel(months[i]));
        h('div', '', tip, (which === 'rate' ? (def.kind === 'retained' ? 'Retention ' : 'Churn rate ') : which === 'count' ? (def.kind === 'retained' ? 'Retained ' : 'Churned ') : '') + fmt(v) + (which === 'share' ? ' of all churned customers' : which === 'total' ? ' of total customers (contribution %)' : ''));
        if (ref && ref[i] !== null) h('div', 'color:' + C.cream, tip, 'Overall churn ' + fmtPct(ref[i]));
        if (which === 'total' && !def.kind) {
          h('div', 'color:' + C.cream, tip, fmtInt(metric(rows, s, s.sel, months[i], 'count')) + ' churned \u00B7 ' + fmtPct(metric(rows, s, s.sel, months[i], 'share')) + ' of all churned');
        }
        if (which === 'share') {
          h('div', 'color:' + C.cream, tip, 'Adds ' + (ppOfRate(months[i]) * 100).toFixed(2) + ' pp to the churn rate');
          var sp = shareOfParent(months[i]);
          if (sp !== null) h('div', 'color:' + C.cream, tip, fmtPct(sp) + ' of ' + s.defs[def.parent].label + ' churners');
        }
        tip.style.display = 'block';
        var tw = tip.offsetWidth || 220; tip.style.left = Math.max(0, (X(i) * sc + 12 + tw > (wr.width || W)) ? X(i) * sc - tw - 12 : X(i) * sc + 12) + 'px';
        tip.style.top = Math.max(Y(v) * sc - 46, 0) + 'px';
        c.setAttribute('r', 7);
      });
      hit.addEventListener('mouseleave', function () { tip.style.display = 'none'; c.setAttribute('r', i === vals.length - 1 ? 6 : 4.5); });
    });
  }

  function hostFor(element) {
    var host = element.querySelector('.cnf-host');
    if (!host) {
      element.innerHTML = '';
      host = document.createElement('div');
      host.className = 'cnf-host';
      host.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0;overflow:auto;background:' + C.cream + ';';
      if (!element.style.position) element.style.position = 'relative';
      if (!element.style.height) element.style.height = '100%';
      element.appendChild(host);
    }
    return host;
  }
  function showError(element, err) {
    var host = hostFor(element); host.innerHTML = '';
    h('div', 'font:13px Arial,sans-serif;color:' + C.brown + ';background:' + C.cream + ';border:2px solid ' + C.pink + ';border-radius:12px;padding:12px;margin:10px', host,
      'Churn NSE Flow error: ' + (err && err.message ? err.message : String(err)));
    if (window.console) console.error('[churn_nse_flow]', err);
  }

  looker.plugins.visualizations.add({
    id: 'churn_nse_flow',
    label: 'Churn NSE Flow',
    options: {
      default_basis: { section: 'Flow', order: 1, type: 'string', label: 'Default NSE basis', display: 'select',
                       values: [{ 'Last order before churn': 'Last order' }, { 'All orders in M-1': 'All orders in M-1' }], default: 'Last order' },
      default_node:  { section: 'Flow', order: 2, type: 'string', label: 'Box selected on load', display: 'select',
                       values: [{ 'Non-seamless': 'nse' }, { 'Seamless': 'seamless' }, { 'Churned': 'churned' }], default: 'nse' }
    },
    create: function (element) { try { hostFor(element); } catch (e) { showError(element, e); } },
    updateAsync: function (data, element, config, queryResponse, details, done) {
      try {
        if (this.clearErrors) this.clearErrors();
        if (queryResponse.pivots && queryResponse.pivots.length) throw new Error('Remove the pivot.');
        var rows = readRows(data, queryResponse);
        if (!rows.length) throw new Error('No data for the selected filters.');
        var months = rows.map(function (r) { return r.m; }).filter(function (m, i, a) { return a.indexOf(m) === i; }).sort();
        var s = element.__cnf || (element.__cnf = {});
        s.defs = nodeDefs();
        s.months = months;
        // month from the dashboard Churn Month filter (is_focus_month); re-applied whenever the filter changes,
        // otherwise the in-chart picker keeps the user's choice
        var focus = rows.filter(function (r) { return r.f; }).map(function (r) { return r.m; }).sort();
        var focusMonth = focus.length ? focus[focus.length - 1] : months[months.length - 1];
        if (s.focus !== focusMonth || !s.month || months.indexOf(s.month) < 0) { s.month = focusMonth; s.focus = focusMonth; }
        if (!s.basis) s.basis = (config && config.default_basis) || 'Last order';
        if (!s.sel) s.sel = (config && config.default_node) || 'nse';
        if (!s.metric) s.metric = 'rate';
        render(element, { s: s, rows: rows, host: hostFor(element) });
      } catch (e) { showError(element, e); }
      done();
    }
  });
})();
