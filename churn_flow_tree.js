/*
 * Churn Flow Tree — Looker custom visualization (v2.1: robust state, errors shown in the tile)
 * ---------------------------------------------------------------------------
 * Every DIMENSION in the query is one level of the tree, in column order (use the dynamic
 * "Tree level 1..6" dimensions to let users change the levels from the dashboard).
 * 1st MEASURE = node size (customers). Optional 2nd MEASURE = churned customers -> rate mode:
 *   churn rate, index vs total, churned count, share of all churned, excess churned
 *   (churned above what the overall rate predicts). Nodes are coloured by the index.
 *
 * Toolbar: open to level 1..N, expand all, collapse all, sort. Click a node to open / close it.
 * Brand palette: FBEF00 yellow, FEFFF8 cream, 5E2D20 brown, 13B1E2 blue, ED2FB7 pink, D4E9FF light blue.
 *
 * Register in Looker (Admin > Platform > Visualizations):
 *   ID    : churn_flow_tree
 *   Label : Churn Flow Tree
 *   Main  : https://cdn.jsdelivr.net/gh/<owner>/<repo>@<tag>/churn_flow_tree.js
 */
(function () {
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var C = { yellow: '#FBEF00', cream: '#FEFFF8', brown: '#5E2D20', blue: '#13B1E2', pink: '#ED2FB7', light: '#D4E9FF' };

  function el(tag, attrs, parent) {
    var n = document.createElementNS(SVG_NS, tag);
    for (var k in attrs) { if (attrs[k] !== undefined && attrs[k] !== null) n.setAttribute(k, attrs[k]); }
    if (parent) parent.appendChild(n);
    return n;
  }
  function html(tag, css, parent, text) {
    var n = document.createElement(tag);
    if (css) n.style.cssText = css;
    if (text !== undefined) n.textContent = text;
    if (parent) parent.appendChild(n);
    return n;
  }
  function num(cell) { var v = Number(cell && cell.value); return isFinite(v) ? v : 0; }
  function fmtInt(v) { return Math.round(v).toLocaleString('en-US'); }
  function fmtK(v) { var a = Math.abs(v); return a >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : a >= 1e4 ? (v / 1e3).toFixed(1) + 'K' : fmtInt(v); }
  function fmtPct(v, d) { return (v === null || !isFinite(v)) ? '–' : (v * 100).toFixed(d === undefined ? 1 : d) + '%'; }
  function trunc(s, n) { s = String(s); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function blend(hexA, hexB, t) { // hexA -> hexB by t (0..1)
    var a = parseInt(hexA.slice(1), 16), b = parseInt(hexB.slice(1), 16);
    var f = function (s) { return Math.round(((a >> s) & 255) + ((((b >> s) & 255) - ((a >> s) & 255)) * t)); };
    return 'rgb(' + f(16) + ',' + f(8) + ',' + f(0) + ')';
  }
  function cellLabel(cell) {
    if (!cell || cell.value === null || cell.value === undefined || cell.value === '') return null;
    return (cell.rendered !== undefined && cell.rendered !== null && cell.rendered !== '') ? String(cell.rendered) : String(cell.value);
  }

  // ---------------------------------------------------------------- tree building
  function buildTree(data, dims, m1, m2, cfg) {
    var root = { label: cfg.root_label || 'Total', key: 'root', depth: 0, v: 0, v2: 0, kids: {}, order: [] };
    var usedDims = 0;
    data.forEach(function (row) {
      var v = num(row[m1.name]), v2 = m2 ? num(row[m2.name]) : 0;
      root.v += v; root.v2 += v2;
      var node = root;
      for (var i = 0; i < dims.length; i++) {
        var lab = cellLabel(row[dims[i].name]);
        if (lab === null) { if (cfg.stop_at_null) break; lab = '(blank)'; }
        usedDims = Math.max(usedDims, i + 1);
        var child = node.kids[lab];
        if (!child) {
          child = { label: lab, key: node.key + '␟' + lab, depth: i + 1, dimLabel: dims[i].label_short || dims[i].label,
                    v: 0, v2: 0, kids: {}, order: [], parent: node };
          node.kids[lab] = child; node.order.push(lab);
        }
        child.v += v; child.v2 += v2;
        node = child;
      }
    });
    root.maxDepth = usedDims;
    var rate0 = m2 && root.v ? root.v2 / root.v : null;
    finalize(root, cfg, rate0);
    return root;
  }

  function metrics(n, rate0) {
    n.rate = n.v ? n.v2 / n.v : null;
    n.excess = rate0 !== null ? n.v2 - n.v * rate0 : 0;
  }

  function finalize(node, cfg, rate0) {
    metrics(node, rate0);
    var kids = node.order.map(function (k) { var c = node.kids[k]; metrics(c, rate0); return c; });
    var key = cfg.sort_by;
    kids.sort(function (a, b) {
      if (key === 'label') return a.label.localeCompare(b.label, undefined, { numeric: true });
      if (key === 'churned' && rate0 !== null) return b.v2 - a.v2;
      if (key === 'rate' && rate0 !== null) return (b.rate || 0) - (a.rate || 0);
      if (key === 'excess' && rate0 !== null) return b.excess - a.excess;
      return b.v - a.v;
    });
    var max = Math.max(2, Number(cfg.max_children) || 10);
    if (kids.length > max) {
      var keep = kids.slice(0, max - 1), rest = kids.slice(max - 1);
      var other = { label: 'Other (' + rest.length + ' values)', key: node.key + '␟other', depth: node.depth + 1,
                    dimLabel: rest[0].dimLabel, v: 0, v2: 0, children: [], parent: node, isOther: true };
      rest.forEach(function (r) { other.v += r.v; other.v2 += r.v2; });
      metrics(other, rate0);
      kids = keep.concat([other]);
    }
    node.children = kids;
    kids.forEach(function (k) { if (!k.isOther) finalize(k, cfg, rate0); });
  }

  // ---------------------------------------------------------------- layout
  function layout(root, open, cfg, size) {
    var horizontal = cfg.orientation !== 'vertical';
    var nodes = [], leaf = 0;
    (function visit(n) {
      n.visibleKids = (n.children && n.children.length && open[n.key]) ? n.children : [];
      nodes.push(n);
      if (n.visibleKids.length) {
        n.visibleKids.forEach(visit);
        n.slot = (n.visibleKids[0].slot + n.visibleKids[n.visibleKids.length - 1].slot) / 2;
      } else { n.slot = leaf++; }
    })(root);
    var levelGap = horizontal ? size.nw + 56 : size.nh + 46;
    var slotGap = horizontal ? size.nh + 12 : size.nw + 14;
    var maxX = 0, maxY = 0;
    nodes.forEach(function (n) {
      var a = n.depth * levelGap, b = n.slot * slotGap;
      n.x = horizontal ? a : b; n.y = horizontal ? b : a;
      maxX = Math.max(maxX, n.x + size.nw); maxY = Math.max(maxY, n.y + size.nh);
    });
    return { nodes: nodes, width: maxX, height: maxY, horizontal: horizontal };
  }

  // ---------------------------------------------------------------- rendering
  function render(viz) {
    var s = viz._state, cfg = s.cfg, root = s.root;
    var host = viz._container;
    host.innerHTML = '';
    if (!root) return;
    host.style.background = C.cream;

    // toolbar
    var bar = html('div', 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;border-bottom:1px solid ' + C.brown + '22;font:12px Arial,sans-serif;color:' + C.brown + ';position:sticky;top:0;left:0;background:' + C.cream + ';z-index:2;', host);
    function btn(label, onClick, active) {
      var b = html('button', 'border:1.5px solid ' + C.brown + ';border-radius:8px;padding:3px 9px;font:12px Arial,sans-serif;cursor:pointer;background:' + (active ? C.brown : C.cream) + ';color:' + (active ? C.yellow : C.brown) + ';', bar, label);
      b.addEventListener('click', onClick);
      return b;
    }
    html('span', 'font-weight:bold;margin-right:2px;', bar, 'Open to level');
    for (var lv = 1; lv <= Math.max(1, root.maxDepth); lv++) {
      (function (L) { btn(String(L), function () { s.open = {}; openToDepth(root, L, s.open); s.level = L; render(viz); }, s.level === L); })(lv);
    }
    btn('Expand all', function () { s.open = {}; openToDepth(root, 99, s.open); s.level = null; render(viz); });
    btn('Collapse', function () { s.open = {}; s.open[root.key] = true; s.level = 1; render(viz); });
    if (s.hasRate) {
      html('span', 'margin-left:10px;font-weight:bold;', bar, 'Sort');
      [['excess', 'Excess churned'], ['churned', 'Churned'], ['rate', 'Churn rate'], ['value', 'Customers']].forEach(function (o) {
        btn(o[1], function () { s.sortOverride = o[0]; viz._rebuild(); }, (s.sortOverride || cfg.sort_by) === o[0]);
      });
      var lg = html('span', 'margin-left:auto;display:flex;align-items:center;gap:6px;', bar);
      html('span', 'display:inline-block;width:12px;height:12px;border-radius:3px;background:' + C.pink, lg);
      html('span', '', lg, 'churns more than total');
      html('span', 'display:inline-block;width:12px;height:12px;border-radius:3px;background:' + C.light + ';border:1px solid ' + C.blue, lg);
      html('span', '', lg, 'less');
    }
    if (s.truncatedWarning) {
      html('div', 'font:11px Arial,sans-serif;color:' + C.pink + ';padding:4px 8px;font-weight:bold;', host,
        s.rowCount + ' rows returned: the row limit may be cutting the data, so totals can be too low. Raise the tile row limit.');
    }

    var size = { nw: Number(cfg.node_width) || 230, nh: s.hasRate ? 94 : 62 };
    var L = layout(root, s.open, cfg, size);
    var pad = 14;
    var svg = el('svg', { width: L.width + pad * 2, height: L.height + pad * 2, 'font-family': 'Arial, sans-serif' }, host);
    var g = el('g', { transform: 'translate(' + pad + ',' + pad + ')' }, svg);
    var gLinks = el('g', {}, g), gNodes = el('g', {}, g);
    var rate0 = root.rate;
    var minN = Number(cfg.min_customers_colour) || 0;

    L.nodes.forEach(function (n) {
      n.visibleKids.forEach(function (c) {
        var d;
        if (L.horizontal) {
          var x1 = n.x + size.nw, y1 = n.y + size.nh / 2, x2 = c.x, y2 = c.y + size.nh / 2, mx = (x1 + x2) / 2;
          d = 'M' + x1 + ',' + y1 + ' C' + mx + ',' + y1 + ' ' + mx + ',' + y2 + ' ' + x2 + ',' + y2;
        } else {
          var a1 = n.x + size.nw / 2, b1 = n.y + size.nh, a2 = c.x + size.nw / 2, b2 = c.y, my = (b1 + b2) / 2;
          d = 'M' + a1 + ',' + b1 + ' C' + a1 + ',' + my + ' ' + a2 + ',' + my + ' ' + a2 + ',' + b2;
        }
        var share = n.v ? c.v / n.v : 0;
        el('path', { d: d, fill: 'none', stroke: C.brown, 'stroke-opacity': 0.28, 'stroke-width': Math.max(1.2, Math.min(14, share * 16)) }, gLinks);
      });
    });

    L.nodes.forEach(function (n) {
      var isRoot = n.depth === 0;
      var pctParent = n.parent && n.parent.v ? n.v / n.parent.v : null;
      var pctTotal = root.v ? n.v / root.v : null;
      var index = (s.hasRate && n.rate !== null && rate0) ? n.rate / rate0 : null;
      var shareChurned = s.hasRate && root.v2 ? n.v2 / root.v2 : null;

      var fill = C.cream, stroke = C.brown, txt = C.brown, sub = C.brown;
      if (isRoot) { fill = C.brown; txt = C.yellow; sub = C.cream; }
      else if (s.hasRate && cfg.color_by_rate && index !== null && n.v >= minN) {
        var dev = index - 1, t = Math.min(1, Math.abs(dev) / (Number(cfg.color_saturation_at) || 0.5));
        var worse = cfg.higher_is_worse ? dev > 0 : dev < 0;
        if (Math.abs(dev) < 0.03) { fill = C.cream; }
        else if (worse) { fill = blend(C.cream, C.pink, 0.25 + 0.75 * t); stroke = C.pink; if (t > 0.45) { txt = C.yellow; sub = C.cream; } }
        else { fill = blend(C.cream, C.light, 0.5 + 0.5 * t); stroke = C.blue; }
      }

      var hasKids = n.children && n.children.length;
      var gn = el('g', { transform: 'translate(' + n.x + ',' + n.y + ')', cursor: hasKids ? 'pointer' : 'default' }, gNodes);
      el('rect', { width: size.nw, height: size.nh, rx: 12, ry: 12, fill: fill, stroke: stroke, 'stroke-width': isRoot ? 0 : 2 }, gn);

      var line = function (y, text, sizePx, bold, color) {
        var t = el('text', { x: 12, y: y, 'font-size': sizePx, 'font-weight': bold ? 'bold' : 'normal', fill: color }, gn);
        t.textContent = text;
      };
      line(18, trunc(n.label, Math.floor((size.nw - 26) / 6.4)), 12, true, txt);
      line(37, fmtInt(n.v) + (isRoot ? ' customers' : ''), 16, true, txt);
            var y = 56;
      var parts = [];
      if (!isRoot && cfg.show_pct_parent) parts.push(fmtPct(pctParent) + ' of parent');
      if (!isRoot && cfg.show_pct_total) parts.push(fmtPct(pctTotal) + ' of total');
      if (parts.length) { line(y, parts.join(' · '), 10.5, false, sub); y += 15; }
      if (s.hasRate) {
        line(y, (cfg.rate_label || 'Churn') + ' ' + fmtPct(n.rate, 1) + (index !== null && !isRoot ? '  ×' + index.toFixed(2) : ''), 11.5, true, txt);
        y += 15;
        var ex = n.excess;
        line(y, 'Churned ' + fmtK(n.v2) + (isRoot ? '' : ' · ' + fmtPct(shareChurned) + ' of churned' + (Math.abs(ex) >= 1 ? ' · ' + (ex > 0 ? '+' : '') + fmtK(ex) + ' excess' : '')), 10, false, sub);
      }
      if (hasKids) {
        var open = !!s.open[n.key];
        el('circle', { cx: size.nw - 16, cy: 15, r: 9, fill: isRoot ? C.yellow : C.brown }, gn);
        var b = el('text', { x: size.nw - 16, y: 19.5, 'font-size': 13, 'font-weight': 'bold', fill: isRoot ? C.brown : C.yellow, 'text-anchor': 'middle' }, gn);
        b.textContent = open ? '−' : '+';
      }

      var tip = el('title', {}, gn);
      var lines = [(n.dimLabel ? n.dimLabel + ': ' : '') + n.label, s.m1Label + ': ' + fmtInt(n.v)];
      if (!isRoot) { lines.push('% of parent: ' + fmtPct(pctParent, 2)); lines.push('% of total: ' + fmtPct(pctTotal, 2)); }
      if (s.hasRate) {
        lines.push(s.m2Label + ': ' + fmtInt(n.v2) + (isRoot ? '' : ' (' + fmtPct(shareChurned, 2) + ' of all churned)'));
        lines.push((cfg.rate_label || 'Churn') + ' rate: ' + fmtPct(n.rate, 2) + (index !== null ? '  |  index vs total ' + index.toFixed(2) : ''));
        if (!isRoot) lines.push('Excess churned vs total rate: ' + (n.excess > 0 ? '+' : '') + fmtInt(n.excess));
      }
      if (hasKids) lines.push(s.open[n.key] ? 'Click to collapse' : 'Click to expand');
      tip.textContent = lines.join('\n');

      if (hasKids) {
        gn.addEventListener('click', function () {
          if (s.open[n.key]) closeAll(n, s.open); else s.open[n.key] = true;
          s.level = null;
          render(viz);
        });
      }
    });
  }

  function closeAll(n, open) { delete open[n.key]; (n.children || []).forEach(function (c) { closeAll(c, open); }); }
  function openToDepth(n, depth, open) {
    if (n.depth < depth && n.children && n.children.length) {
      open[n.key] = true;
      n.children.forEach(function (c) { openToDepth(c, depth, open); });
    }
  }

  // ---------------------------------------------------------------- Looker API
  // Options live in a constant and all state lives on the tile's own DOM element, because Looker may call
  // create() and updateAsync() on different copies of this object.
  var OPTIONS = {
    root_label:          { section: 'Tree',   order: 1, type: 'string',  label: 'Root label', default: 'Customers active in M-1' },
    orientation:         { section: 'Tree',   order: 2, type: 'string',  label: 'Layout', display: 'select',
                           values: [{ 'Left to right': 'horizontal' }, { 'Top to bottom': 'vertical' }], default: 'horizontal' },
    initial_depth:       { section: 'Tree',   order: 3, type: 'number',  label: 'Levels open on load', default: 2 },
    max_children:        { section: 'Tree',   order: 4, type: 'number',  label: 'Max branches per node (rest = Other)', default: 10 },
    sort_by:             { section: 'Tree',   order: 5, type: 'string',  label: 'Sort branches by', display: 'select',
                           values: [{ 'Excess churned': 'excess' }, { 'Churned customers': 'churned' }, { 'Churn rate': 'rate' },
                                    { 'Customers': 'value' }, { 'Label': 'label' }], default: 'excess' },
    stop_at_null:        { section: 'Tree',   order: 6, type: 'boolean', label: 'Stop a branch at blank values', default: true },
    node_width:          { section: 'Tree',   order: 7, type: 'number',  label: 'Node width (px)', default: 230 },
    show_pct_parent:     { section: 'Labels', order: 1, type: 'boolean', label: 'Show % of parent', default: true },
    show_pct_total:      { section: 'Labels', order: 2, type: 'boolean', label: 'Show % of total', default: true },
    rate_label:          { section: 'Rate',   order: 1, type: 'string',  label: 'Rate label (2nd measure / 1st)', default: 'Churn' },
    color_by_rate:       { section: 'Rate',   order: 2, type: 'boolean', label: 'Colour nodes by rate vs total', default: true },
    higher_is_worse:     { section: 'Rate',   order: 3, type: 'boolean', label: 'Higher rate is worse (pink)', default: true },
    color_saturation_at: { section: 'Rate',   order: 4, type: 'number',  label: 'Full colour at index ± (0.5 = 1.5×)', default: 0.5 },
    min_customers_colour:{ section: 'Rate',   order: 5, type: 'number',  label: 'Min customers to colour a node', default: 500 }
  };

  function hostFor(element) {
    var host = element.querySelector('.cft-host');
    if (!host) {
      element.innerHTML = '';
      host = document.createElement('div');
      host.className = 'cft-host';
      host.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0;overflow:auto;';
      if (!element.style.position) element.style.position = 'relative';
      if (!element.style.height) element.style.height = '100%';
      element.appendChild(host);
    }
    return host;
  }

  function showError(element, err) {
    var host = hostFor(element);
    host.innerHTML = '';
    html('div', 'font:13px Arial,sans-serif;color:' + C.brown + ';background:' + C.cream + ';border:2px solid ' + C.pink +
      ';border-radius:12px;padding:12px;margin:10px;', host, 'Churn Flow Tree error: ' + (err && err.message ? err.message : String(err)));
    if (window.console) console.error('[churn_flow_tree]', err);
  }

  looker.plugins.visualizations.add({
    id: 'churn_flow_tree',
    label: 'Churn Flow Tree',
    options: OPTIONS,

    create: function (element) {
      try { hostFor(element); } catch (e) { showError(element, e); }
    },

    updateAsync: function (data, element, config, queryResponse, details, done) {
      var vis = this;
      try {
        if (vis.clearErrors) vis.clearErrors();
        var fields = queryResponse.fields || {};
        var dims = fields.dimension_like || fields.dimensions || [];
        var meas = (fields.measure_like || fields.measures || []).concat([]);
        if (queryResponse.pivots && queryResponse.pivots.length) throw new Error('Remove the pivot: each dimension becomes a level of the tree.');
        if (!dims.length || !meas.length) throw new Error('Add dimensions (tree levels, in column order) and a measure (node size). Optional 2nd measure = churned customers.');

        var cfg = {};
        for (var k in OPTIONS) cfg[k] = (config && config[k] !== undefined && config[k] !== null) ? config[k] : OPTIONS[k].default;

        var host = hostFor(element);
        var s = element.__cftState || (element.__cftState = { open: {}, sig: null, level: null, sortOverride: null });
        s.cfg = cfg;
        s.m1 = meas[0]; s.m2 = meas[1] || null; s.hasRate = !!s.m2;
        s.m1Label = s.m1.label_short || s.m1.label; s.m2Label = s.m2 ? (s.m2.label_short || s.m2.label) : '';
        s.rowCount = data.length;
        s.truncatedWarning = [500, 1000, 5000, 50000].indexOf(data.length) >= 0;

        var ctx = { _container: host, _state: s };
        ctx._rebuild = function () {
          try {
            var c2 = {}; for (var kk in cfg) c2[kk] = cfg[kk];
            if (s.sortOverride) c2.sort_by = s.sortOverride;
            s.root = buildTree(data, dims, s.m1, s.m2, c2);
            var sig = dims.map(function (d) { return d.name; }).join(',') + '|' + data.length + '|' + cfg.initial_depth;
            if (s.sig !== sig) {
              s.open = {}; s.level = Number(cfg.initial_depth) || 1;
              openToDepth(s.root, s.level, s.open); s.sig = sig;
            }
            render(ctx);
          } catch (e) { showError(element, e); }
        };
        ctx._rebuild();
      } catch (e) {
        showError(element, e);
      }
      done();
    }
  });
})();
