/* Recherche lieu + dates sur regulations.json et notifications.json.
   Les résultats se dédoublonnent par code. */
(function () {
  var panel = document.getElementById("search-panel");
  var resultsRoot = document.getElementById("search-results");
  if (!panel || !resultsRoot) return;

  var qInput = document.getElementById("search-q");
  var fromInput = document.getElementById("search-from");
  var toInput = document.getElementById("search-to");
  var regs = [];
  var notes = [];
  var timer = 0;

  function pad(n) {
    n = String(n);
    return n.length < 2 ? "0" + n : n;
  }

  function berlinParts(ms) {
    var fmt = new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Berlin",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit"
    });
    var map = {};
    fmt.formatToParts(new Date(ms)).forEach(function (part) {
      if (part.type !== "literal") map[part.type] = part.value;
    });
    if (map.hour === "24") map.hour = "00";
    return map;
  }

  function dayKey(ms) {
    var map = berlinParts(ms);
    return map.year + "-" + pad(map.month) + "-" + pad(map.day);
  }

  function formatStamp(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return "";
    var map = berlinParts(ms);
    return pad(map.day) + "." + pad(map.month) + "." + map.year + " " + pad(map.hour) + "h" + pad(map.minute);
  }

  function fold(value) {
    return String(value || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  }

  function fresh(url) {
    return url + (url.indexOf("?") === -1 ? "?" : "&") + "v=" + Date.now();
  }

  function filters() {
    var q = fold(qInput.value).trim();
    var from = fromInput.value || "";
    var to = toInput.value || "";
    if (from && to && from > to) {
      var swap = from;
      from = to;
      to = swap;
    }
    if (!to && from) to = from;
    if (!from && to) from = to;
    return { q: q, from: from, to: to, active: !!(q || from || to) };
  }

  function blob(parts) {
    return fold(parts.filter(Boolean).join(" \n "));
  }

  function overlaps(fromIso, toIso, range) {
    if (!range.from && !range.to) return true;
    var start = Date.parse(fromIso);
    var end = Date.parse(toIso || fromIso);
    if (isNaN(start)) return false;
    if (isNaN(end)) end = start;
    var a = dayKey(start);
    var b = dayKey(end);
    return a <= range.to && b >= range.from;
  }

  function merge() {
    var by = {};
    var order = [];
    function slot(code) {
      if (!by[code]) {
        by[code] = { code: code, signals: [], from: "", to: "" };
        order.push(code);
      }
      return by[code];
    }
    regs.forEach(function (reg) {
      var item = slot(reg.code);
      item.title = item.title || reg.title || reg.code;
      item.location = item.location || reg.local || "";
      item.from = reg.in_force_from || item.from;
      item.to = reg.in_force_to || item.to;
      item.folders = reg.folders || [];
      item.regBlob = blob([reg.code, reg.title, reg.local, reg.in_force_text, (reg.signals || []).join(" "), (reg.folders || []).join(" ")]);
      (reg.signals || []).forEach(function (sig) {
        if (item.signals.indexOf(sig) === -1) item.signals.push(sig);
      });
      item.hasReg = true;
    });
    notes.forEach(function (note) {
      var item = slot(note.code);
      item.title = note.title || item.title || note.code;
      item.location = note.location || item.location;
      item.from = note.in_force_from || item.from;
      item.to = note.in_force_to || item.to;
      item.type = note.type || "";
      item.action = note.action || "";
      item.alert_date = note.alert_date || "";
      item.photo = note.photo || note.image || "";
      item.map_url = note.map_url || "";
      item.noteBlob = blob([note.code, note.title, note.location, note.type, note.action, (note.signals || []).join(" ")]);
      (note.signals || []).forEach(function (sig) {
        if (item.signals.indexOf(sig) === -1) item.signals.push(sig);
      });
      item.hasNote = true;
    });
    return order.map(function (code) { return by[code]; });
  }

  function matches(item, f) {
    if (f.q) {
      var hay = (item.regBlob || "") + "\n" + (item.noteBlob || "");
      if (hay.indexOf(f.q) === -1) return false;
    }
    if ((f.from || f.to) && !overlaps(item.from, item.to, f)) return false;
    return true;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function render() {
    var f = filters();
    if (!f.active) {
      var was = document.body.classList.contains("is-search");
      resultsRoot.hidden = true;
      resultsRoot.replaceChildren();
      document.body.classList.remove("is-search");
      if (was && window.GrevenmacherShell) window.GrevenmacherShell.showTab(window.GrevenmacherShell.current());
      return;
    }
    document.body.classList.add("is-search");
    var cal = document.getElementById("calendrier-root");
    var notif = document.getElementById("notifications-root");
    if (cal) cal.hidden = true;
    if (notif) notif.hidden = true;
    resultsRoot.hidden = false;
    var found = merge().filter(function (item) { return matches(item, f); });
    found.sort(function (a, b) { return Date.parse(a.from) - Date.parse(b.from); });
    resultsRoot.replaceChildren();
    resultsRoot.appendChild(el("h2", "", "Résultats"));
    resultsRoot.appendChild(el("p", "search-langs", "FR Résultats · PT Resultados · DE Ergebnisse · LB Resultater"));
    resultsRoot.appendChild(el("p", "search-count", found.length === 1 ? "1 règlement" : found.length + " règlements"));
    if (!found.length) {
      resultsRoot.appendChild(el("p", "search-empty", "Aucun règlement pour cette recherche."));
      return;
    }
    found.forEach(function (item) {
      var card = el("article", "result-card" + (item.signals.indexOf("C,18") === -1 ? " is-route" : ""));
      card.appendChild(el("p", "result-kicker", item.signals.join(" · ") || item.type || ""));
      card.appendChild(el("h3", "", item.title || item.code));
      var when = el("p", "result-when");
      when.appendChild(el("strong", "", "Début : "));
      when.appendChild(document.createTextNode(formatStamp(item.from)));
      when.appendChild(document.createTextNode(" · "));
      when.appendChild(el("strong", "", "Fin : "));
      when.appendChild(document.createTextNode(formatStamp(item.to)));
      card.appendChild(when);
      if (item.location) card.appendChild(el("p", "result-loc", item.location));
      if (item.type) card.appendChild(el("p", "result-signs", item.type));
      if (item.action) card.appendChild(el("p", "result-action", item.action));
      var links = el("div", "result-links");
      var map = document.createElement("a");
      map.href = "?reg=" + encodeURIComponent(item.code) + "#carte";
      map.textContent = "Voir sur la carte";
      map.addEventListener("click", function (event) {
        if (!window.GrevenmacherShell) return;
        event.preventDefault();
        window.GrevenmacherShell.openRegulation(item.code);
      });
      links.appendChild(map);
      if (item.hasNote && window.GrevenmacherNotifications) {
        var detail = document.createElement("button");
        detail.type = "button";
        detail.className = "is-ghost";
        detail.textContent = "Détail";
        detail.addEventListener("click", function () {
          window.GrevenmacherNotifications.openDetail(item);
        });
        links.appendChild(detail);
      }
      card.appendChild(links);
      resultsRoot.appendChild(card);
    });
  }

  function schedule() {
    window.clearTimeout(timer);
    timer = window.setTimeout(render, 120);
  }

  function clearSearch() {
    qInput.value = "";
    fromInput.value = "";
    toInput.value = "";
    resultsRoot.hidden = true;
    resultsRoot.replaceChildren();
    document.body.classList.remove("is-search");
    panel.hidden = true;
    var toggle = document.getElementById("search-toggle");
    if (toggle) toggle.setAttribute("aria-expanded", "false");
  }

  qInput.addEventListener("input", schedule);
  fromInput.addEventListener("change", render);
  toInput.addEventListener("change", render);
  document.getElementById("search-clear").addEventListener("click", function () {
    clearSearch();
    if (window.GrevenmacherShell) window.GrevenmacherShell.showTab(window.GrevenmacherShell.current());
  });

  var toggle = document.getElementById("search-toggle");
  toggle.addEventListener("click", function () {
    var open = panel.hidden;
    panel.hidden = !open;
    toggle.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) qInput.focus();
  });

  window.GrevenmacherSearch = {
    clear: clearSearch,
    isActive: function () { return filters().active; }
  };

  Promise.all([
    fetch(fresh("regulations.json"), { cache: "no-store" }).then(function (r) { return r.json(); }),
    fetch(fresh("notifications.json"), { cache: "no-store" }).then(function (r) { return r.json(); })
  ]).then(function (pair) {
    regs = (pair[0] && pair[0].regulations) || [];
    notes = (pair[1] && pair[1].notifications) || [];
    if (filters().active) render();
  }).catch(function () {
    resultsRoot.replaceChildren();
    resultsRoot.appendChild(el("p", "search-empty", "Impossible de charger la recherche."));
  });
})();
