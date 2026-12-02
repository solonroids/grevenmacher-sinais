/* État partagé entre Calendrier, Notifications et Recherche.
   grevenmacher_done_v1, grevenmacher_deleted_v1, grevenmacher_edits_v1.
   Toute écriture émet grevenmacher:state-changed. */
(function (global) {
  if (global.GrevenmacherState) return;

  var DONE_KEY = "grevenmacher_done_v1";
  var DELETED_KEY = "grevenmacher_deleted_v1";
  var EDITS_KEY = "grevenmacher_edits_v1";
  var editorEl = null;
  var editorCode = "";

  function pad(n) {
    n = String(n);
    return n.length < 2 ? "0" + n : n;
  }

  function readJSON(key) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return parsed;
    } catch (err) {
      return {};
    }
  }

  function writeJSON(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {}
  }

  function emit(kind, code) {
    global.dispatchEvent(new CustomEvent("grevenmacher:state-changed", {
      detail: { kind: kind, code: code || "" }
    }));
  }

  function berlinParts(ms) {
    var fmt = new Intl.DateTimeFormat("fr-FR", {
      timeZone: "Europe/Berlin",
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit"
    });
    var map = {};
    fmt.formatToParts(new Date(ms)).forEach(function (part) {
      if (part.type !== "literal") map[part.type] = part.value;
    });
    if (map.hour === "24") map.hour = "00";
    return map;
  }

  function offsetAt(ms) {
    var map = berlinParts(ms);
    var asUTC = Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day), Number(map.hour), Number(map.minute), Number(map.second));
    return asUTC - ms;
  }

  function isoToInput(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return "";
    var map = berlinParts(ms);
    return map.year + "-" + pad(map.month) + "-" + pad(map.day) + "T" + pad(map.hour) + ":" + pad(map.minute);
  }

  function inputToIso(value) {
    var match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(String(value || ""));
    if (!match) return "";
    var guess = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]), Number(match[5]), 0);
    var off = offsetAt(guess);
    var utc = guess - off;
    var off2 = offsetAt(utc);
    if (off2 !== off) utc = guess - off2;
    var sign = off2 >= 0 ? "+" : "-";
    var abs = Math.abs(off2);
    var hh = pad(Math.floor(abs / 3600000));
    var mm = pad(Math.floor((abs % 3600000) / 60000));
    return match[1] + "-" + match[2] + "-" + match[3] + "T" + match[4] + ":" + match[5] + ":00" + sign + hh + ":" + mm;
  }

  function isDone(code, fallback) {
    var map = readJSON(DONE_KEY);
    if (Object.prototype.hasOwnProperty.call(map, code)) return map[code] === true;
    return fallback === true;
  }

  function isDeleted(code, fallback) {
    var map = readJSON(DELETED_KEY);
    if (map[code] === true) return true;
    return fallback === true;
  }

  function isTestGreen(entry) {
    return !!(entry && (entry.test_green === true || /^TEST-/i.test(entry.code || "")));
  }

  function getEdit(code) {
    var all = readJSON(EDITS_KEY);
    var edit = all[code];
    if (!edit || typeof edit !== "object" || Array.isArray(edit)) return null;
    return edit;
  }

  function applyEntry(entry) {
    if (!entry || typeof entry !== "object") return entry;
    var copy = {};
    for (var key in entry) {
      if (Object.prototype.hasOwnProperty.call(entry, key)) copy[key] = entry[key];
    }
    var edit = entry.code ? getEdit(entry.code) : null;
    if (!edit) return copy;
    if (typeof edit.title === "string" && edit.title.trim()) copy.title = edit.title.trim();
    if (typeof edit.location === "string" || typeof edit.local === "string") {
      var loc = typeof edit.location === "string" ? edit.location : edit.local;
      copy.location = loc;
      copy.local = loc;
    }
    if (typeof edit.in_force_from === "string" && edit.in_force_from) copy.in_force_from = edit.in_force_from;
    if (typeof edit.in_force_to === "string" && edit.in_force_to) copy.in_force_to = edit.in_force_to;
    if (typeof edit.type === "string") copy.type = edit.type;
    if (typeof edit.action === "string") copy.action = edit.action;
    copy._edited = true;
    return copy;
  }

  function suggestLocation(entry) {
    if (!entry) return "";
    return entry.location || entry.local || "";
  }

  function suggestType(entry) {
    if (!entry) return "";
    if (entry.type) return entry.type;
    var signals = entry.signals || [];
    var blob = ((entry.title || "") + " " + (entry.location || "") + " " + (entry.local || "") + " " + ((entry.folders || []).join(" "))).toLowerCase();
    if (signals.indexOf("C,18") !== -1) {
      if (blob.indexOf("parking complet") !== -1) return "Stationnement interdit (C,18 — Parking complet)";
      return "Stationnement interdit (C,18)";
    }
    if (signals.indexOf("2/1/1") !== -1 || signals.indexOf("2/2/1") !== -1 || signals.indexOf("2/3/1") !== -1) {
      return "Route barrée / Circulation interdite / Accès interdit";
    }
    return signals.join(" · ");
  }

  function toggleDone(code, fallback) {
    if (!code) return false;
    var next = !isDone(code, fallback);
    var map = readJSON(DONE_KEY);
    map[code] = next;
    writeJSON(DONE_KEY, map);
    emit("done", code);
    return next;
  }

  function deleteEntry(code) {
    if (!code) return;
    var map = readJSON(DELETED_KEY);
    map[code] = true;
    writeJSON(DELETED_KEY, map);
    if (editorCode === code) closeEditor();
    emit("deleted", code);
  }

  function saveEdit(code, patch) {
    if (!code || !patch) return;
    var all = readJSON(EDITS_KEY);
    var next = {};
    var keys = ["title", "location", "local", "in_force_from", "in_force_to", "type", "action"];
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (Object.prototype.hasOwnProperty.call(patch, key)) next[key] = patch[key];
    }
    if (typeof next.location === "string" && typeof next.local !== "string") next.local = next.location;
    if (typeof next.local === "string" && typeof next.location !== "string") next.location = next.local;
    all[code] = next;
    writeJSON(EDITS_KEY, all);
    emit("edit", code);
  }

  function button(label, className) {
    var node = document.createElement("button");
    node.type = "button";
    node.className = className;
    node.textContent = label;
    return node;
  }

  function buildActions(entry) {
    var wrap = document.createElement("div");
    wrap.className = "entry-actions";
    if (!entry || !entry.code) return wrap;
    var done = isDone(entry.code, entry.completed);
    var doneBtn = button(done ? "Terminé ✓" : "Marquer terminé", "done-toggle");
    doneBtn.setAttribute("aria-pressed", done ? "true" : "false");
    doneBtn.addEventListener("click", function (event) {
      event.stopPropagation();
      event.preventDefault();
      toggleDone(entry.code, entry.completed);
    });
    var editBtn = button("Modifier", "edit-btn");
    editBtn.addEventListener("click", function (event) {
      event.stopPropagation();
      event.preventDefault();
      openEditor(entry);
    });
    var deleteBtn = button("× Supprimer", "delete-btn");
    deleteBtn.addEventListener("click", function (event) {
      event.stopPropagation();
      event.preventDefault();
      deleteEntry(entry.code);
    });
    wrap.appendChild(doneBtn);
    wrap.appendChild(editBtn);
    wrap.appendChild(deleteBtn);
    return wrap;
  }

  function closeEditor() {
    editorCode = "";
    if (editorEl) editorEl.hidden = true;
  }

  function ensureEditor() {
    if (editorEl) return editorEl;
    editorEl = document.createElement("div");
    editorEl.id = "entry-editor";
    editorEl.hidden = true;
    editorEl.innerHTML = ''
      + '<form class="editor-sheet" role="dialog" aria-modal="true" aria-labelledby="editor-heading">'
      + '<p class="editor-kicker">FR Modifier · PT Modificar · DE Bearbeiten · LB Änneren</p>'
      + '<h2 id="editor-heading">Modifier</h2>'
      + '<p class="editor-code" id="editor-code"></p>'
      + '<label>Titre<input id="editor-title-input" type="text" maxlength="240" autocomplete="off" required></label>'
      + '<label>Lieu<input id="editor-location" type="text" maxlength="240" autocomplete="off"></label>'
      + '<label>Début<input id="editor-from" type="datetime-local" required></label>'
      + '<label>Fin<input id="editor-to" type="datetime-local" required></label>'
      + '<label>Type / signal<input id="editor-type" type="text" maxlength="180" autocomplete="off"></label>'
      + '<label>Action requise<textarea id="editor-action" rows="3" maxlength="400"></textarea></label>'
      + '<p class="editor-error" id="editor-error" role="alert"></p>'
      + '<div class="editor-actions"><button type="submit">Enregistrer</button><button type="button" id="editor-cancel">Annuler</button></div>'
      + '<p class="editor-langs">FR Enregistrer · PT Guardar · DE Speichern · LB Späicheren</p>'
      + '</form>';
    document.body.appendChild(editorEl);
    editorEl.addEventListener("click", function (event) {
      if (event.target === editorEl) closeEditor();
    });
    editorEl.querySelector("#editor-cancel").addEventListener("click", function (event) {
      event.preventDefault();
      closeEditor();
    });
    editorEl.querySelector("form").addEventListener("submit", function (event) {
      event.preventDefault();
      var title = document.getElementById("editor-title-input").value.trim();
      var location = document.getElementById("editor-location").value.trim();
      var fromIso = inputToIso(document.getElementById("editor-from").value);
      var toIso = inputToIso(document.getElementById("editor-to").value);
      var error = document.getElementById("editor-error");
      if (!title) {
        error.textContent = "Indiquez un titre.";
        return;
      }
      if (!fromIso || !toIso) {
        error.textContent = "Indiquez la date et l'heure de début et de fin.";
        return;
      }
      if (Date.parse(toIso) < Date.parse(fromIso)) {
        error.textContent = "La fin doit être après le début.";
        return;
      }
      error.textContent = "";
      var code = editorCode;
      closeEditor();
      saveEdit(code, {
        title: title,
        location: location,
        local: location,
        in_force_from: fromIso,
        in_force_to: toIso,
        type: document.getElementById("editor-type").value.trim(),
        action: document.getElementById("editor-action").value.trim()
      });
    });
    return editorEl;
  }

  function openEditor(entry) {
    if (!entry || !entry.code) return;
    entry = applyEntry(entry);
    editorCode = entry.code;
    ensureEditor();
    document.getElementById("editor-code").textContent = entry.code;
    document.getElementById("editor-title-input").value = entry.title || "";
    document.getElementById("editor-location").value = suggestLocation(entry);
    document.getElementById("editor-from").value = isoToInput(entry.in_force_from);
    document.getElementById("editor-to").value = isoToInput(entry.in_force_to);
    document.getElementById("editor-type").value = suggestType(entry);
    document.getElementById("editor-action").value = entry.action || "";
    document.getElementById("editor-error").textContent = "";
    editorEl.hidden = false;
    var titleInput = document.getElementById("editor-title-input");
    if (titleInput) titleInput.focus();
  }

  document.addEventListener("keydown", function (event) {
    if (event.key !== "Escape" || !editorEl || editorEl.hidden) return;
    event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
    closeEditor();
  }, true);

  global.GrevenmacherState = {
    isDone: isDone,
    isDeleted: isDeleted,
    isTestGreen: isTestGreen,
    applyEntry: applyEntry,
    toggleDone: toggleDone,
    deleteEntry: deleteEntry,
    saveEdit: saveEdit,
    openEditor: openEditor,
    buildActions: buildActions,
    suggestType: suggestType,
    suggestLocation: suggestLocation,
    isoToInput: isoToInput,
    inputToIso: inputToIso
  };
})(window);

/* Recherche lieu + dates sur regulations.json et notifications.json.
   Les résultats se dédoublonnent par code. */
(function () {
  var panel = document.getElementById("search-panel");
  var resultsRoot = document.getElementById("search-results");
  if (!panel || !resultsRoot) return;
  var State = window.GrevenmacherState;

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
    var blocked = {};
    function consider(entry) {
      if (!entry || !entry.code) return;
      if (State.isDeleted(entry.code, entry.deleted)) blocked[entry.code] = true;
    }
    regs.forEach(consider);
    notes.forEach(consider);
    function absorb(entry, fromNote) {
      var applied = State.applyEntry(entry);
      if (!applied || !applied.code || blocked[applied.code]) return;
      var item = slot(applied.code);
      if (fromNote) item.title = applied.title || item.title || applied.code;
      else item.title = item.title || applied.title || applied.code;
      item.location = (fromNote ? applied.location : "") || item.location || applied.local || applied.location || "";
      item.from = applied.in_force_from || item.from;
      item.to = applied.in_force_to || item.to;
      item.in_force_from = item.from;
      item.in_force_to = item.to;
      if (applied.completed === true) item.completed = true;
      if (applied.test_green === true) item.test_green = true;
      if (applied.deleted === true) item.deleted = true;
      if (!fromNote) item.folders = applied.folders || [];
      if (applied.type) item.type = applied.type;
      if (applied.action) item.action = applied.action;
      if (fromNote) {
        item.alert_date = applied.alert_date || item.alert_date || "";
        item.photo = applied.photo || applied.image || item.photo || "";
        item.map_url = applied.map_url || item.map_url || "";
        item.noteBlob = blob([applied.code, applied.title, applied.location, applied.type, applied.action, (applied.signals || []).join(" ")]);
        item.hasNote = true;
      } else {
        item.regBlob = blob([applied.code, applied.title, applied.local, applied.in_force_text, (applied.signals || []).join(" "), (applied.folders || []).join(" ")]);
        item.hasReg = true;
      }
      (applied.signals || []).forEach(function (sig) {
        if (item.signals.indexOf(sig) === -1) item.signals.push(sig);
      });
    }
    regs.forEach(function (reg) { absorb(reg, false); });
    notes.forEach(function (note) { absorb(note, true); });
    return order.filter(function (code) { return !blocked[code]; }).map(function (code) { return by[code]; });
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
      var cardCls = "result-card";
      if (item.signals.indexOf("C,18") === -1) cardCls += " is-route";
      if (State.isTestGreen(item)) cardCls += " is-test-green";
      if (State.isDone(item.code, item.completed)) cardCls += " is-done";
      var card = el("article", cardCls);
      if (State.isTestGreen(item)) card.appendChild(el("span", "test-badge", "TEST"));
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
      card.appendChild(State.buildActions(item));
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

  window.addEventListener("grevenmacher:state-changed", function () {
    if (filters().active) render();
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
