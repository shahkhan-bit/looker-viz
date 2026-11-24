/* =====================================================================
 * Integration Order Split Tree -- Looker Custom Visualization (vanilla SVG, no deps)
 * Adapted from vendor_dispute_tree.js. Left-to-right tree in HungerStation colours.
 * ---------------------------------------------------------------------
 * Expects one row per tree node (view: order_split_tree):
 *   node   (dimension)  node label                          e.g. "POS Integrated"
 *   parent (dimension)  parent node label (null for root)   e.g. "Vendor Types"
 *   note   (dimension, optional) small caption under title  e.g. "Urban Piper, Deliverect, FeedUS…"
 *   tone   (dimension, optional) colour key: root | nonpos | nonpos_leaf | pos | pos_mid | pos_leaf | warn
 *   sort   (dimension, optional) order of siblings (ascending)
 *   orders (measure)    orders in the node
 * Each box shows: title, % of the root, orders. Fields are matched by name.
 * ===================================================================== */

looker.plugins.visualizations.add({
  id: "integration_order_split_tree",
  label: "Integration Order Split Tree",

  options: {
    title_text:  { type: "string", label: "Title",             default: "",      section: "Style",  order: 1 },
    count_word:  { type: "string", label: "Count word",        default: "orders", section: "Style",  order: 2 },
    pct_decimals:{ type: "number", label: "% decimals",        default: 2,       section: "Style",  order: 3 },
    box_w:       { type: "number", label: "Box width (px)",    default: 250,     section: "Layout", order: 1 },
    col_gap:     { type: "number", label: "Column gap (px)",   default: 70,      section: "Layout", order: 2 },
    row_gap:     { type: "number", label: "Row gap (px)",      default: 12,      section: "Layout", order: 3 }
  },

  create: function (element) {
    element.innerHTML = "";
    var style = document.createElement("style");
    style.innerHTML =
      ".iost-wrap{width:100%;height:100%;overflow:auto;background:#FEFFF8;display:flex;flex-direction:column;" +
      "font-family:'Montserrat','Roboto',Arial,Helvetica,sans-serif;}" +
      ".iost-title{font-size:18px;font-weight:700;color:#5E2D20;padding:12px 16px 0;}";
    element.appendChild(style);
    this._wrap = document.createElement("div");
    this._wrap.className = "iost-wrap";
    element.appendChild(this._wrap);
  },

  updateAsync: function (data, element, config, queryResponse, details, done) {
    try {
      this._wrap.innerHTML = "";
      this.clearErrors && this.clearErrors();

      var dims = queryResponse.fields.dimension_like || [];
      var meas = queryResponse.fields.measure_like || [];
      if (dims.length < 2 || !meas.length) {
        this.addError && this.addError({ title: "Need node + parent dimensions and an orders measure",
          message: "Use the order_split_tree view: node, parent, note, tone, sort, orders." });
        return done();
      }
      var short = function (f) { return (f.name || "").split(".").pop().toLowerCase(); };
      var pick = function (arr, re, fb) { for (var i = 0; i < arr.length; i++) { if (re.test(short(arr[i]))) return arr[i]; } return fb; };
      var fNode = pick(dims, /^node$|node/, dims[0]);
      var fParent = pick(dims, /parent/, dims[1]);
      var fNote = pick(dims, /note/, null);
      var fTone = pick(dims, /tone/, null);
      var fSort = pick(dims, /sort/, null);
      var fOrders = pick(meas, /order/, meas[0]);
      var val = function (row, f) { return f && row[f.name] ? row[f.name].value : null; };

      var nodes = data.map(function (row) {
        return {
          id: val(row, fNode),
          parent: val(row, fParent),
          note: val(row, fNote) || "",
          tone: val(row, fTone) || "",
          sort: Number(val(row, fSort)) || 0,
          orders: Number(val(row, fOrders)) || 0
        };
      }).filter(function (n) { return n.id != null && n.id !== ""; });
      if (!nodes.length) { this._wrap.innerHTML = "<div class='iost-title'>No rows.</div>"; return done(); }

      // ---- hierarchy ----------------------------------------------------
      var byId = {}; nodes.forEach(function (n) { byId[n.id] = n; });
      var kids = {};
      nodes.forEach(function (n) {
        if (n.parent != null && n.parent !== "" && byId[n.parent]) (kids[n.parent] = kids[n.parent] || []).push(n);
      });
      Object.keys(kids).forEach(function (k) { kids[k].sort(function (a, b) { return a.sort - b.sort || b.orders - a.orders; }); });
      var root = nodes.filter(function (n) { return n.parent == null || n.parent === "" || !byId[n.parent]; })[0];
      var total = root.orders || 1;

      // ---- config & formatting -----------------------------------------
      var BOXW = +config.box_w || 250, CGAP = +config.col_gap || 70, RGAP = +config.row_gap || 12;
      var cword = config.count_word || "orders";
      var dec = (config.pct_decimals === 0 || config.pct_decimals) ? +config.pct_decimals : 2;
      var fmtN = function (n) {
        n = Number(n) || 0; var a = Math.abs(n);
        if (a >= 1e6) return (n / 1e6).toFixed(2) + "M";
        if (a >= 1e3) return (n / 1e3).toFixed(1) + "K";
        return String(Math.round(n));
      };
      var wrap = function (s, max) {
        s = String(s || ""); var words = s.split(/\s+/), lines = [], cur = "";
        words.forEach(function (w) {
          if ((cur + " " + w).trim().length > max) { if (cur) lines.push(cur); cur = w; }
          else { cur = (cur ? cur + " " : "") + w; }
        });
        if (cur) lines.push(cur);
        return lines.slice(0, 2);
      };

      // ---- sizes -------------------------------------------------------
      var TITLE_FS = 16, PCT_FS = 26, SUB_FS = 14, NOTE_FS = 13;
      var measure = function (n) {
        n.titleLines = wrap(n.id, Math.floor((BOXW - 24) / 8.8));
        n.noteLines = n.note ? wrap(n.note, Math.floor((BOXW - 24) / 7.2)) : [];
        // mirrors the text baselines used when drawing (see "boxes" below)
        var last = 28 + n.titleLines.length * 19 + 32 + 20;
        if (n.noteLines.length) last += 12 + (n.noteLines.length - 1) * 16;
        else last -= 6;
        n.h = last + 12;
      };
      nodes.forEach(measure);

      // ---- layout: left -> right, leaves stacked, parents centred -------
      var cursorY = 0;
      (function layout(n, depth) {
        n.depth = depth;
        n.x = depth * (BOXW + CGAP);
        var ch = kids[n.id] || [];
        if (!ch.length) {
          n.y = cursorY; cursorY += n.h + RGAP;
        } else {
          ch.forEach(function (c) { layout(c, depth + 1); });
          var first = ch[0], last = ch[ch.length - 1];
          n.y = (first.y + last.y + last.h) / 2 - n.h / 2;
          if (n.y < 0) n.y = 0;
        }
      })(root, 0);
      var maxDepth = 0, maxBottom = 0;
      nodes.forEach(function (n) {
        if (n.depth > maxDepth) maxDepth = n.depth;
        if (n.y + n.h > maxBottom) maxBottom = n.y + n.h;
      });
      var PAD = 16;
      var W = (maxDepth + 1) * BOXW + maxDepth * CGAP + PAD * 2;
      var H = maxBottom + PAD * 2;

      // ---- palette (HS) --------------------------------------------------
      var PAL = {
        root:        { fill: "#5E2D20", stroke: "#5E2D20", text: "#FEFFF8", pct: "#FBEF00" },
        nonpos:      { fill: "#FBEF00", stroke: "#5E2D20", text: "#5E2D20", pct: "#5E2D20" },
        nonpos_leaf: { fill: "#FFF9B3", stroke: "#C9B400", text: "#5E2D20", pct: "#5E2D20" },
        pos:         { fill: "#13B1E2", stroke: "#0E86AB", text: "#FFFFFF", pct: "#FFFFFF" },
        pos_mid:     { fill: "#7FD0EE", stroke: "#13B1E2", text: "#0B3B4A", pct: "#0B3B4A" },
        pos_leaf:    { fill: "#D4E9FF", stroke: "#13B1E2", text: "#0B3B4A", pct: "#0B3B4A" },
        warn:        { fill: "#FDE3F4", stroke: "#ED2FB7", text: "#7A1460", pct: "#B0128A" }
      };
      var styleFor = function (n) {
        if (n.depth === 0) return PAL.root;
        return PAL[n.tone] || PAL.pos_leaf;
      };

      // ---- render --------------------------------------------------------
      var NS = "http://www.w3.org/2000/svg";
      var svg = document.createElementNS(NS, "svg");
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      // scale the whole tree to fit the tile (no scrolling); never smaller than 60%
      svg.setAttribute("width", "100%");
      svg.setAttribute("height", "100%");
      svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
      svg.style.display = "block";
      svg.style.flex = "1 1 auto";
      svg.style.minHeight = Math.round(H * 0.6) + "px";
      svg.style.maxWidth = (W * 1.5) + "px";
      svg.style.margin = "0 auto";
      var linkG = document.createElementNS(NS, "g"), nodeG = document.createElementNS(NS, "g");
      svg.appendChild(linkG); svg.appendChild(nodeG);

      var mk = function (tag, attrs, parent) {
        var e = document.createElementNS(NS, tag);
        Object.keys(attrs).forEach(function (k) { e.setAttribute(k, attrs[k]); });
        (parent || nodeG).appendChild(e); return e;
      };

      // links (elbows from right edge of parent to left edge of child)
      nodes.forEach(function (n) {
        (kids[n.id] || []).forEach(function (c) {
          var x1 = PAD + n.x + BOXW, y1 = PAD + n.y + n.h / 2;
          var x2 = PAD + c.x, y2 = PAD + c.y + c.h / 2, mx = x1 + CGAP / 2;
          mk("path", { d: "M" + x1 + "," + y1 + " H" + mx + " V" + y2 + " H" + x2,
                       fill: "none", stroke: "#5E2D20", "stroke-width": "1.6", opacity: "0.55" }, linkG);
        });
      });

      // boxes
      nodes.forEach(function (n) {
        var s = styleFor(n), gx = PAD + n.x, gy = PAD + n.y;
        var g = mk("g", {});
        mk("rect", { x: gx, y: gy, width: BOXW, height: n.h, rx: 10, ry: 10,
                     fill: s.fill, stroke: s.stroke, "stroke-width": "1.8" }, g);
        var cx = gx + BOXW / 2, ty = gy + 14 + 14;
        n.titleLines.forEach(function (ln) {
          var t = mk("text", { x: cx, y: ty, "text-anchor": "middle", "font-size": TITLE_FS,
                               "font-weight": "700", fill: s.text }, g);
          t.textContent = ln; ty += 19;
        });
        var pct = (n.orders / total) * 100;
        var tp = mk("text", { x: cx, y: ty + 22, "text-anchor": "middle", "font-size": PCT_FS,
                              "font-weight": "800", fill: s.pct }, g);
        tp.textContent = pct.toFixed(dec) + "%";
        ty += 32;
        var to = mk("text", { x: cx, y: ty + 14, "text-anchor": "middle", "font-size": SUB_FS,
                              fill: s.text, opacity: "0.9" }, g);
        to.textContent = fmtN(n.orders) + " " + cword;
        ty += 20;
        n.noteLines.forEach(function (ln) {
          var tn = mk("text", { x: cx, y: ty + 12, "text-anchor": "middle", "font-size": NOTE_FS,
                                "font-style": "italic", "font-weight": "600", fill: s.text }, g);
          tn.textContent = ln; ty += 16;
        });
        var tt = mk("title", {}, g);
        tt.textContent = n.id + "\n" + pct.toFixed(dec) + "% of total\n" +
                         Math.round(n.orders).toLocaleString() + " " + cword + (n.note ? "\n" + n.note : "");
      });

      if (config.title_text) {
        var h = document.createElement("div");
        h.className = "iost-title"; h.textContent = config.title_text;
        this._wrap.appendChild(h);
      }
      this._wrap.appendChild(svg);
      done();
    } catch (e) {
      if (this.addError) this.addError({ title: "Render error", message: String(e && e.message || e) });
      done();
    }
  }
});
