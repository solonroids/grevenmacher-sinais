/* État partagé entre Carte, Calendrier, Notifications et Recherche.
   grevenmacher_done_v1, grevenmacher_deleted_v1, grevenmacher_edits_v1,
   grevenmacher_custom_v1. Toute écriture émet grevenmacher:state-changed.
   Si localStorage est indisponible, une copie en mémoire prend le relais. */
(function (global) {
  if (global.GrevenmacherState) return;

  var DONE_KEY = "grevenmacher_done_v1";
  var DELETED_KEY = "grevenmacher_deleted_v1";
  var EDITS_KEY = "grevenmacher_edits_v1";
  var CUSTOM_KEY = "grevenmacher_custom_v1";
  var memoryJSON = {};
  var memoryReady = {};
  var editorEl = null;
  var editorCode = "";
  var editorMode = "edit";
  var editorDraft = null;

  function pad(n) {
    n = String(n);
    return n.length < 2 ? "0" + n : n;
  }

  function cloneData(value) {
    try {
      return JSON.parse(JSON.stringify(value));
    } catch (err) {
      return {};
    }
  }

  function readJSON(key) {
    if (memoryReady[key]) return cloneData(memoryJSON[key] || {});
    var data = {};
    try {
      if (global.localStorage) {
        var raw = global.localStorage.getItem(key);
        if (raw) {
          var parsed = JSON.parse(raw);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed;
        }
      }
    } catch (err) {
      data = {};
    }
    memoryJSON[key] = data;
    memoryReady[key] = true;
    return cloneData(data);
  }

  function writeJSON(key, value) {
    var stored = cloneData(value || {});
    memoryJSON[key] = stored;
    memoryReady[key] = true;
    try {
      if (global.localStorage) global.localStorage.setItem(key, JSON.stringify(stored));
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
    if (!entry) return false;
    if (entry.test === true || entry.test_green === true) return true;
    if (String(entry.test_color || "").toLowerCase() === "green") return true;
    return /^TEST-/i.test(entry.code || "");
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

  function signalsForType(type) {
    var text = String(type || "").toLowerCase();
    if (text.indexOf("stationnement") !== -1 || text.indexOf("c,18") !== -1 || text.indexOf("parking") !== -1) return ["C,18"];
    if (text.indexOf("circulation") !== -1) return ["2/2/1"];
    if (text.indexOf("accès") !== -1 || text.indexOf("acces") !== -1) return ["2/1/1"];
    if (text.indexOf("route") !== -1 || text.indexOf("barr") !== -1 || text.indexOf("c,2") !== -1) return ["2/3/1"];
    return [];
  }

  function alertDateFor(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return "";
    var parts = berlinParts(ms);
    var year = Number(parts.year);
    var month = Number(parts.month);
    var day = Number(parts.day);
    var weekday = new Date(Date.UTC(year, month - 1, day, 12)).getUTCDay();
    var shift = weekday === 1 ? 3 : 2;
    var alert = new Date(Date.UTC(year, month - 1, day - shift, 12));
    return alert.getUTCFullYear() + "-" + pad(alert.getUTCMonth() + 1) + "-" + pad(alert.getUTCDate());
  }

  function uniqueCode() {
    var parts = berlinParts(Date.now());
    var stamp = parts.year + pad(parts.month) + pad(parts.day);
    var alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    var custom = readJSON(CUSTOM_KEY);
    for (var n = 0; n < 8; n++) {
      var suffix = "";
      for (var i = 0; i < 4; i++) suffix += alphabet.charAt(Math.floor(Math.random() * alphabet.length));
      var code = "MAN-" + stamp + "-" + suffix;
      if (!custom[code] && !isDeleted(code)) return code;
    }
    return "MAN-" + stamp + "-" + Date.now().toString(36).toUpperCase();
  }

  function listCustom() {
    var custom = readJSON(CUSTOM_KEY);
    var out = [];
    for (var code in custom) {
      if (!Object.prototype.hasOwnProperty.call(custom, code)) continue;
      var entry = custom[code];
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      entry.code = entry.code || code;
      if (isDeleted(entry.code, entry.deleted)) continue;
      out.push(applyEntry(entry));
    }
    out.sort(function (a, b) {
      return Date.parse(a.in_force_from) - Date.parse(b.in_force_from);
    });
    return out;
  }

  function createCustom(fields) {
    fields = fields || {};
    var title = String(fields.title || "").trim();
    if (!title) return null;
    var type = String(fields.type || "Stationnement interdit (C,18)").trim() || "Stationnement interdit (C,18)";
    var location = String(fields.location || fields.local || "").trim();
    var fromIso = fields.in_force_from || "";
    var toIso = fields.in_force_to || "";
    var lat = Number(fields.lat);
    var lng = Number(fields.lng);
    var code = uniqueCode();
    var entry = {
      code: code,
      title: title,
      location: location,
      local: location,
      type: type,
      action: String(fields.action || "").trim(),
      in_force_from: fromIso,
      in_force_to: toIso,
      alert_date: alertDateFor(fromIso),
      signals: signalsForType(type),
      lat: isFinite(lat) ? lat : null,
      lng: isFinite(lng) ? lng : null,
      custom: true,
      completed: false,
      map_url: "./?reg=" + encodeURIComponent(code)
    };
    var all = readJSON(CUSTOM_KEY);
    all[code] = entry;
    writeJSON(CUSTOM_KEY, all);
    emit("created", code);
    return applyEntry(entry);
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
    var custom = readJSON(CUSTOM_KEY);
    if (Object.prototype.hasOwnProperty.call(custom, code)) {
      delete custom[code];
      writeJSON(CUSTOM_KEY, custom);
    }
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
    var custom = readJSON(CUSTOM_KEY);
    if (custom[code]) {
      var cur = custom[code];
      if (typeof next.title === "string" && next.title.trim()) cur.title = next.title.trim();
      if (typeof next.location === "string") {
        cur.location = next.location;
        cur.local = next.location;
      }
      if (typeof next.in_force_from === "string" && next.in_force_from) {
        cur.in_force_from = next.in_force_from;
        cur.alert_date = alertDateFor(next.in_force_from);
      }
      if (typeof next.in_force_to === "string" && next.in_force_to) cur.in_force_to = next.in_force_to;
      if (typeof next.type === "string") {
        cur.type = next.type;
        cur.signals = signalsForType(next.type);
      }
      if (typeof next.action === "string") cur.action = next.action;
      custom[code] = cur;
      writeJSON(CUSTOM_KEY, custom);
    }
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
      openEditModal(entry);
    });
    var deleteBtn = button("× Supprimer", "delete-btn");
    deleteBtn.addEventListener("click", function (event) {
      event.stopPropagation();
      event.preventDefault();
      var ok = false;
      try {
        ok = global.confirm("Supprimer cette entrée ?");
      } catch (err) {
        ok = false;
      }
      if (!ok) return;
      deleteEntry(entry.code);
    });
    wrap.appendChild(doneBtn);
    wrap.appendChild(editBtn);
    wrap.appendChild(deleteBtn);
    return wrap;
  }

  function closeEditor() {
    editorCode = "";
    editorMode = "edit";
    editorDraft = null;
    if (editorEl) editorEl.hidden = true;
  }

  function setFieldMode(isCreate) {
    var typeInput = document.getElementById("editor-type");
    var typeSelect = document.getElementById("editor-type-select");
    if (typeInput) typeInput.classList.toggle("is-hidden", isCreate);
    if (typeSelect) typeSelect.classList.toggle("is-hidden", !isCreate);
    var titleLabel = document.getElementById("editor-title-label");
    var locationLabel = document.getElementById("editor-location-label");
    var typeLabel = document.getElementById("editor-type-label");
    var fromLabel = document.getElementById("editor-from-label");
    var toLabel = document.getElementById("editor-to-label");
    var actionLabel = document.getElementById("editor-action-label");
    if (titleLabel) titleLabel.textContent = isCreate ? "Titre / description" : "Titre";
    if (locationLabel) locationLabel.textContent = isCreate ? "Lieu / rue" : "Lieu";
    if (typeLabel) typeLabel.textContent = isCreate ? "Type" : "Type / signal";
    if (fromLabel) fromLabel.textContent = isCreate ? "Date / heure de début" : "Début";
    if (toLabel) toLabel.textContent = isCreate ? "Date / heure de fin" : "Fin";
    if (actionLabel) actionLabel.textContent = isCreate ? "Note / action" : "Action requise";
  }

  function defaultInputs() {
    var parts = berlinParts(Date.now());
    var from = parts.year + "-" + pad(parts.month) + "-" + pad(parts.day) + "T" + pad(parts.hour) + ":" + pad(parts.minute);
    var to = parts.year + "-" + pad(parts.month) + "-" + pad(parts.day) + "T23:59";
    if (from >= to) {
      var iso = inputToIso(from);
      var next = berlinParts(Date.parse(iso) + 24 * 60 * 60 * 1000);
      to = next.year + "-" + pad(next.month) + "-" + pad(next.day) + "T23:59";
    }
    return { from: from, to: to };
  }

  function ensureEditor() {
    if (editorEl) return editorEl;
    editorEl = document.createElement("div");
    editorEl.id = "entry-editor";
    editorEl.hidden = true;
    editorEl.innerHTML = ''
      + '<form class="editor-sheet" role="dialog" aria-modal="true" aria-labelledby="editor-heading">'
      + '<p class="editor-kicker" id="editor-kicker">FR Modifier · PT Modificar · DE Bearbeiten · LB Änneren</p>'
      + '<h2 id="editor-heading">Modifier</h2>'
      + '<p class="editor-code" id="editor-code"></p>'
      + '<p class="editor-coords" id="editor-coords" hidden></p>'
      + '<label><span id="editor-title-label">Titre</span><input id="editor-title-input" type="text" maxlength="240" autocomplete="off" required></label>'
      + '<label><span id="editor-location-label">Lieu</span><input id="editor-location" type="text" maxlength="240" autocomplete="off"></label>'
      + '<label><span id="editor-type-label">Type / signal</span>'
      + '<input id="editor-type" type="text" maxlength="180" autocomplete="off">'
      + '<select id="editor-type-select" class="is-hidden">'
      + '<option>Stationnement interdit (C,18)</option>'
      + '<option>Route barrée (C,2)</option>'
      + '<option>Circulation interdite</option>'
      + '<option>Autre</option>'
      + '</select></label>'
      + '<label><span id="editor-from-label">Début</span><input id="editor-from" type="datetime-local" required></label>'
      + '<label><span id="editor-to-label">Fin</span><input id="editor-to" type="datetime-local" required></label>'
      + '<label><span id="editor-action-label">Action requise</span><textarea id="editor-action" rows="3" maxlength="400"></textarea></label>'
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
      var typeValue = editorMode === "create"
        ? document.getElementById("editor-type-select").value
        : document.getElementById("editor-type").value.trim();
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
      var mode = editorMode;
      var code = editorCode;
      var draft = editorDraft;
      closeEditor();
      if (mode === "create") {
        createCustom({
          title: title,
          location: location,
          local: location,
          in_force_from: fromIso,
          in_force_to: toIso,
          type: typeValue,
          action: document.getElementById("editor-action").value.trim(),
          lat: draft && draft.lat,
          lng: draft && draft.lng
        });
        return;
      }
      saveEdit(code, {
        title: title,
        location: location,
        local: location,
        in_force_from: fromIso,
        in_force_to: toIso,
        type: typeValue,
        action: document.getElementById("editor-action").value.trim()
      });
    });
    return editorEl;
  }

  function showCoords(lat, lng) {
    var coords = document.getElementById("editor-coords");
    if (!coords) return;
    var latN = Number(lat);
    var lngN = Number(lng);
    if (!isFinite(latN) || !isFinite(lngN)) {
      coords.hidden = true;
      coords.textContent = "";
      return;
    }
    coords.hidden = false;
    coords.textContent = "Position : " + latN.toFixed(5) + ", " + lngN.toFixed(5);
  }

  function openEditor(entry) {
    if (!entry || !entry.code) return;
    entry = applyEntry(entry);
    editorMode = "edit";
    editorCode = entry.code;
    editorDraft = { lat: entry.lat, lng: entry.lng };
    ensureEditor();
    document.getElementById("editor-kicker").textContent = "FR Modifier · PT Modificar · DE Bearbeiten · LB Änneren";
    document.getElementById("editor-heading").textContent = "Modifier";
    var codeEl = document.getElementById("editor-code");
    codeEl.hidden = false;
    codeEl.textContent = entry.code;
    showCoords(entry.lat, entry.lng);
    setFieldMode(false);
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

  function openCreate(seed) {
    seed = seed || {};
    editorMode = "create";
    editorCode = "";
    editorDraft = { lat: seed.lat, lng: seed.lng };
    ensureEditor();
    document.getElementById("editor-kicker").textContent = "FR Nouveau · PT Novo · DE Neu · LB Neit";
    document.getElementById("editor-heading").textContent = "Nouveau règlement";
    var codeEl = document.getElementById("editor-code");
    codeEl.hidden = true;
    codeEl.textContent = "";
    showCoords(seed.lat, seed.lng);
    setFieldMode(true);
    var range = defaultInputs();
    document.getElementById("editor-title-input").value = "";
    document.getElementById("editor-location").value = "";
    document.getElementById("editor-type-select").selectedIndex = 0;
    document.getElementById("editor-from").value = range.from;
    document.getElementById("editor-to").value = range.to;
    document.getElementById("editor-action").value = "";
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
    openEditModal: openEditor,
    openCreate: openCreate,
    createCustom: createCustom,
    listCustom: listCustom,
    alertDateFor: alertDateFor,
    signalsForType: signalsForType,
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
    if (State.listCustom) {
      State.listCustom().forEach(consider);
      State.listCustom().forEach(function (entry) {
        absorb(entry, false);
        absorb(entry, true);
      });
    }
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
