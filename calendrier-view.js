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
    if (signals.indexOf("feux") !== -1) return "Feux de chantier / Route à feux";
    if (signals.indexOf("2/1/1") !== -1 || signals.indexOf("2/2/1") !== -1 || signals.indexOf("2/3/1") !== -1) {
      return "Route barrée / Circulation interdite / Accès interdit";
    }
    return signals.join(" · ");
  }

  function signalsForType(type) {
    var text = String(type || "").toLowerCase();
    if (text.indexOf("feux") !== -1) return ["feux"];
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
    var titleField = document.getElementById("editor-title-field");
    if (titleField) titleField.classList.toggle("is-hidden", isCreate);
    if (titleLabel) titleLabel.textContent = "Titre";
    if (locationLabel) locationLabel.textContent = isCreate ? "Nom de la rue" : "Lieu";
    if (typeLabel) typeLabel.textContent = isCreate ? "Type de règlement" : "Type / signal";
    if (fromLabel) fromLabel.textContent = isCreate ? "Date / heure de début" : "Début";
    if (toLabel) toLabel.textContent = isCreate ? "Date / heure de fin" : "Fin";
    if (actionLabel) actionLabel.textContent = isCreate ? "Note / action" : "Action requise";
    syncAutreField();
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
      + '<label id="editor-title-field"><span id="editor-title-label">Titre</span><input id="editor-title-input" type="text" maxlength="240" autocomplete="off"></label>'
      + '<label><span id="editor-location-label">Lieu</span><input id="editor-location" type="text" maxlength="240" autocomplete="off"></label>'
      + '<label><span id="editor-type-label">Type / signal</span>'
      + '<input id="editor-type" type="text" maxlength="180" autocomplete="off">'
      + '<select id="editor-type-select" class="is-hidden">'
      + '<option>Stationnement interdit (C,18)</option>'
      + '<option>Route barrée</option>'
      + '<option>Feux de chantier / Route à feux</option>'
      + '<option>Autre</option>'
      + '</select>'
      + '<input id="editor-type-custom" class="is-hidden" type="text" maxlength="80" placeholder="Précisez le type" autocomplete="off"></label>'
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
    editorEl.querySelector("#editor-type-select").addEventListener("change", syncAutreField);
    editorEl.querySelector("form").addEventListener("submit", function (event) {
      event.preventDefault();
      var title = document.getElementById("editor-title-input").value.trim();
      var location = document.getElementById("editor-location").value.trim();
      var fromIso = inputToIso(document.getElementById("editor-from").value);
      var toIso = inputToIso(document.getElementById("editor-to").value);
      var error = document.getElementById("editor-error");
      var typeValue = "";
      if (editorMode === "create") {
        var selectedType = document.getElementById("editor-type-select").value;
        var extraType = document.getElementById("editor-type-custom").value.trim();
        typeValue = selectedType === "Autre" && extraType ? extraType : selectedType;
        if (!location) {
          error.textContent = "Indiquez le nom de la rue.";
          return;
        }
        title = location;
      } else {
        typeValue = document.getElementById("editor-type").value.trim();
        if (!title) {
          error.textContent = "Indiquez un titre.";
          return;
        }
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
    if (seed.from) range.from = seed.from;
    if (seed.to) range.to = seed.to;
    document.getElementById("editor-title-input").value = "";
    document.getElementById("editor-location").value = "";
    document.getElementById("editor-type-select").selectedIndex = 0;
    document.getElementById("editor-type-custom").value = "";
    syncAutreField();
    document.getElementById("editor-from").value = range.from;
    document.getElementById("editor-to").value = range.to;
    document.getElementById("editor-action").value = "";
    document.getElementById("editor-error").textContent = "";
    editorEl.hidden = false;
    var streetInput = document.getElementById("editor-location");
    if (streetInput) streetInput.focus();
  }

  function syncAutreField() {
    var select = document.getElementById("editor-type-select");
    var custom = document.getElementById("editor-type-custom");
    if (!select || !custom) return;
    var show = editorMode === "create" && select.value === "Autre";
    custom.classList.toggle("is-hidden", !show);
    if (!show) custom.value = "";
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

/* Vue Calendrier montée dans l'onglet. Expiration à la seconde conservée. */
(function () {
  var root = document.getElementById("calendrier-root");
  if (!root) return;
  var State = window.GrevenmacherState;
  root.innerHTML = "<header>\n    <p class=\"kicker\" id=\"kicker\">Grevenmacher</p>\n    <h1>Calendrier des règlements</h1>\n    <p class=\"subtitle\">Parkings interdits et routes barrées</p>\n    <p class=\"lang-ordre\">FR · PT · DE · LB</p>\n  </header>\n  <main>\n    <section class=\"essai\" aria-label=\"Mode test\">\n      <button type=\"button\" class=\"mode-bouton\" id=\"mode-bouton\" role=\"switch\" aria-checked=\"false\">\n        <span class=\"interrupteur\" aria-hidden=\"true\"></span>\n        <span id=\"mode-libelle\">Mode test</span>\n      </button>\n      <p class=\"aide\" id=\"aide\">Mode test désactivé : les jours 4, 5, 10 et 11 décembre restent des entrées de test. Touchez pour les afficher en vert.</p>\n      <p class=\"horloge\" id=\"horloge\"></p>\n    </section>\n    <div class=\"chips\" id=\"filtres\" role=\"radiogroup\" aria-label=\"Filtrer les règlements\">\n      <button type=\"button\" class=\"chip is-on\" data-filtre=\"tous\" role=\"radio\" aria-checked=\"true\">Tous</button>\n      <button type=\"button\" class=\"chip\" data-filtre=\"stationnement\" role=\"radio\" aria-checked=\"false\">\n        <span class=\"chip-dot\" aria-hidden=\"true\"></span>\n        Stationnement interdit\n      </button>\n      <button type=\"button\" class=\"chip\" data-filtre=\"routes\" role=\"radio\" aria-checked=\"false\">\n        <span class=\"chip-dot chip-dot-route\" aria-hidden=\"true\"></span>\n        Routes barrées\n      </button>\n    </div>\n    <section class=\"cal-bloc\" aria-label=\"Calendrier mensuel\">\n      <div class=\"month-bar\">\n        <div class=\"month-nav\">\n          <button type=\"button\" class=\"fleche\" id=\"mois-prec\" aria-label=\"Mois précédent\">‹</button>\n          <h2 id=\"mois-titre\">Décembre 2026</h2>\n          <button type=\"button\" class=\"fleche\" id=\"mois-suiv\" aria-label=\"Mois suivant\">›</button>\n        </div>\n        <button type=\"button\" class=\"aujourd\" id=\"aujourdhui\">Aujourd'hui</button>\n      </div>\n      <div class=\"grille\" id=\"grille\"></div>\n      <p class=\"note\">Jour vert : règlement réellement en cours. Jour en pointillés : entrée de test. Jour rouge : règlement expiré, sans clignotement.</p>\n    </section>\n    <p class=\"date-chip\" id=\"date-chip\" hidden>\n      <span id=\"date-chip-label\"></span>\n      <button type=\"button\" id=\"voir-tout\" aria-pressed=\"false\">Voir tout</button>\n      <button type=\"button\" class=\"day-add\" id=\"date-chip-add\">+ Ajouter un règlement</button>\n    </p>\n    <div class=\"liste-entete\">\n      <h2 id=\"liste-titre\">Règlements</h2>\n      <div class=\"liste-meta\">\n        <p class=\"lang-ordre\">FR · PT · DE · LB</p>\n        <p class=\"compte\" id=\"compte\"></p>\n      </div>\n    </div>\n    <div id=\"liste\"></div>\n    <p id=\"etat\" role=\"status\">Chargement des règlements…</p>\n  </main>";

      var MOIS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
      var JOURS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
      var LANGS = ["FR", "PT", "DE", "LB"];
      var LANG_NOMS = { FR: "Français", PT: "Português", DE: "Deutsch", LB: "Lëtzebuergesch" };
      var FORCE_CODE = "GRE-PARKING-SCHAFFMILL-2026-12-04";
      var ICON_ORDER = [
        "icons/sign_parking_complet.png",
        "icons/sign_c18_stationnement_interdit.png",
        "icons/sign_2_3_1_route_barree.png",
        "icons/sign_2_2_1_circulation_interdite.png",
        "icons/sign_2_1_1_acces_interdit.png"
      ];
      var SIGNAL_ICONS = {
        "C,18": "icons/sign_c18_stationnement_interdit.png",
        "2/1/1": "icons/sign_2_1_1_acces_interdit.png",
        "2/2/1": "icons/sign_2_2_1_circulation_interdite.png",
        "2/3/1": "icons/sign_2_3_1_route_barree.png",
        "feux": "icons/sign_2_2_1_circulation_interdite.png"
      };
      var ALT = {
        "icons/sign_parking_complet.png": "Parking complet",
        "icons/sign_c18_stationnement_interdit.png": "Stationnement interdit",
        "icons/sign_2_1_1_acces_interdit.png": "Accès interdit",
        "icons/sign_2_2_1_circulation_interdite.png": "Circulation interdite",
        "icons/sign_2_3_1_route_barree.png": "Route barrée"
      };
      var SECOURS = {
        "icons/sign_parking_complet.png": {
          FR: ["Parking complet / Stationnement interdit", "Le stationnement est interdit sur l'ensemble du Parking Schaffmill pendant la période indiquée."],
          PT: ["Parque completo / Estacionamento proibido", "O estacionamento é interdito em todo o Parking Schaffmill durante o período indicado."],
          DE: ["Parkplatz belegt / Parken verboten", "Das Parken auf dem gesamten Parkplatz Schaffmill ist während des angegebenen Zeitraums verboten."],
          LB: ["Parking voll / Parken verbueden", "D'Parken um ganzen Parking Schaffmill ass während der uginnener Zäit verbueden."]
        },
        "icons/sign_c18_stationnement_interdit.png": {
          FR: ["Stationnement interdit", "Le stationnement est interdit sur tous les emplacements devant la maison n°6 (mairie), Place du Marché, pendant la période indiquée."],
          PT: ["Estacionamento proibido", "O estacionamento é proibido em todos os lugares em frente à casa n.º 6 (Mairie), Place du Marché, durante o período indicado."],
          DE: ["Parken verboten", "Das Parken ist auf allen Stellplätzen vor dem Haus Nr. 6 (Rathaus), Place du Marché, während des angegebenen Zeitraums verboten."],
          LB: ["Parken verbueden", "D'Parken ass op alle Parkplaze virum Haus Nr. 6 (Gemengenhaus), Place du Marché, während der uginnener Zäit verbueden."]
        },
        "icons/sign_2_3_1_route_barree.png": {
          FR: ["Route barrée", "Voie fermée à toute circulation sur le tronçon indiqué."],
          PT: ["Rota barrada / Estrada cortada", "Via encerrada a toda a circulação no troço indicado."],
          DE: ["Straße gesperrt", "Fahrbahn auf dem angegebenen Abschnitt für den gesamten Verkehr gesperrt."],
          LB: ["Strooss gespaart", "D'Strooss ass op dem uginnene Stéck fir de ganze Verkéier gespaart."]
        },
        "icons/sign_2_2_1_circulation_interdite.png": {
          FR: ["Circulation interdite dans les deux sens", "Circulation interdite à tous les véhicules dans les deux sens."],
          PT: ["Circulação interdita nos dois sentidos", "Proibida a circulação a todos os veículos em ambos os sentidos."],
          DE: ["Durchfahrt in beiden Richtungen verboten", "Verbot für Fahrzeuge aller Art in beiden Richtungen."],
          LB: ["Verkéier a béide Richtunge verbueden", "D'Duerchfaart ass fir all Gefierer a béide Richtunge verbueden."]
        },
        "icons/sign_2_1_1_acces_interdit.png": {
          FR: ["Accès interdit", "Interdiction d'accès à tout conducteur dans ce sens."],
          PT: ["Acesso proibido", "Proibida a entrada a todos os condutores neste sentido."],
          DE: ["Einfahrt verboten", "Verbot der Einfahrt für alle Fahrzeuge in dieser Richtung."],
          LB: ["Zougank verbueden (Afaart verbueden)", "D'Afaart ass fir all Gefierer an dëser Richtung verbueden."]
        }
      };

      var catalog = null;
      var rawRegs = [];
      var regs = [];
      var ready = false;
      var filtre = "tous";
      var vueAnnee = 2026;
      var vueMois = 11;
      var jourChoisi = "";
      var voirTout = false;
      var forceOn = false;
      var testMode = false;
      var forceDepuis = Date.now();
      var forceFinMs = Date.parse("2026-12-05T20:00:00+01:00");

      function fresh(url) {
        return url + (url.indexOf("?") === -1 ? "?" : "&") + "v=" + Date.now();
      }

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

      function berlinMidnight(year, monthIndex, day) {
        var guess = Date.UTC(year, monthIndex, day, 0, 0, 0);
        var off = offsetAt(guess);
        var midnight = guess - off;
        var off2 = offsetAt(midnight);
        if (off2 !== off) midnight = guess - off2;
        return midnight;
      }

      function formatStamp(iso) {
        var map = berlinParts(Date.parse(iso));
        return pad(map.day) + "." + pad(map.month) + "." + map.year + " " + pad(map.hour) + "h" + pad(map.minute);
      }

      function formatClock(ms) {
        var map = berlinParts(ms);
        return pad(map.day) + "." + pad(map.month) + "." + map.year + " " + pad(map.hour) + "h" + pad(map.minute) + "m" + pad(map.second) + "s";
      }

      function dateKey(year, monthIndex, day) {
        return year + "-" + pad(monthIndex + 1) + "-" + pad(day);
      }

      function titreMois(year, monthIndex) {
        var nom = MOIS[monthIndex] || "";
        return nom.charAt(0).toUpperCase() + nom.slice(1) + " " + year;
      }

      function cleanText(value) {
        return String(value || "")
          .replace(/<[^>]+>/g, "")
          .replace(/&nbsp;/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&#39;|&apos;/g, "'")
          .replace(/&quot;/g, "\"")
          .replace(/\s+/g, " ")
          .trim();
      }

      function parseLangs(html) {
        var langs = {};
        var re = /<b>(FR|PT|DE|LB)<\/b>[\s\S]*?<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>\s*<td[^>]*>([\s\S]*?)<\/td>/gi;
        var match;
        while ((match = re.exec(html))) {
          langs[match[1].toUpperCase()] = { nom: cleanText(match[2]), sens: cleanText(match[3]) };
        }
        return langs;
      }

      function fillLangs(icon, parsed) {
        var base = SECOURS[icon] || {};
        var out = {};
        LANGS.forEach(function (code) {
          var row = parsed && parsed[code] && parsed[code].nom ? parsed[code] : null;
          if (!row && base[code]) row = { nom: base[code][0], sens: base[code][1] };
          if (row) out[code] = row;
        });
        return out;
      }

      function prefersComplet(reg) {
        var blob = ((reg.title || "") + " " + (reg.folders || []).join(" ")).toLowerCase();
        return blob.indexOf("parking complet") !== -1;
      }

      function fallbackIcons(reg) {
        var icons = [];
        (reg.signals || []).forEach(function (signal) {
          if (signal === "C,18") icons.push(prefersComplet(reg) ? "icons/sign_parking_complet.png" : "icons/sign_c18_stationnement_interdit.png");
          else if (SIGNAL_ICONS[signal]) icons.push(SIGNAL_ICONS[signal]);
        });
        return icons;
      }

      function signalForIcon(icon) {
        var keys = Object.keys(SIGNAL_ICONS);
        for (var i = 0; i < keys.length; i++) {
          if (SIGNAL_ICONS[keys[i]] === icon) return keys[i];
        }
        if (icon.indexOf("parking_complet") !== -1) return "C,18";
        return "";
      }

      function collectSigns(reg, collection) {
        var map = {};
        var order = [];
        var features = collection && collection.features ? collection.features : [];
        features.forEach(function (feature) {
          var props = feature.properties || {};
          if (props.kind === "edificio") return;
          var icon = props.icon || "";
          if (!icon || map[icon]) return;
          map[icon] = {
            icon: icon,
            signal: props.signal || signalForIcon(icon),
            langs: fillLangs(icon, parseLangs(props.description || ""))
          };
          order.push(icon);
        });
        if (!order.length) {
          fallbackIcons(reg).forEach(function (icon) {
            if (map[icon]) return;
            map[icon] = { icon: icon, signal: signalForIcon(icon), langs: fillLangs(icon, null) };
            order.push(icon);
          });
        }
        order.sort(function (a, b) {
          var ia = ICON_ORDER.indexOf(a);
          var ib = ICON_ORDER.indexOf(b);
          return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
        });
        return order.map(function (icon) {
          var sign = map[icon];
          sign.alt = (sign.langs.FR && sign.langs.FR.nom) || ALT[icon] || sign.signal || "Panneau";
          return sign;
        });
      }

      function activeDayKeys(reg) {
        var keys = [];
        if (isNaN(reg.startMs) || isNaN(reg.endMs)) return keys;
        var startParts = berlinParts(reg.startMs);
        var y = Number(startParts.year);
        var m = Number(startParts.month) - 1;
        var d = Number(startParts.day);
        for (var i = 0; i < 400; i++) {
          var dayStart = berlinMidnight(y, m, d);
          var dayEnd = berlinMidnight(y, m, d + 1);
          if (dayStart >= reg.endMs) break;
          if (reg.startMs < dayEnd && reg.endMs > dayStart) {
            var parts = berlinParts(dayStart);
            keys.push(parts.year + "-" + pad(parts.month) + "-" + pad(parts.day));
          }
          d += 1;
        }
        return keys;
      }

      function shortTitle(reg) {
        var title = String(reg.title || reg.code || "");
        var parts = title.split(" — ");
        return parts.length > 1 ? parts.slice(1).join(" — ") : title;
      }

      function enrich(reg) {
        reg.startMs = Date.parse(reg.in_force_from);
        reg.endMs = Date.parse(reg.in_force_to);
        reg.short = shortTitle(reg);
        var icons = (reg.signs || []).map(function (sign) { return sign.icon; }).join(" ");
        var signals = reg.signals || [];
        reg.isParking = signals.indexOf("C,18") !== -1 || /sign_parking_complet|sign_c18_/.test(icons);
        reg.isRoute = signals.indexOf("2/1/1") !== -1 || signals.indexOf("2/2/1") !== -1 || signals.indexOf("2/3/1") !== -1 || signals.indexOf("feux") !== -1 || /sign_2_1_1_|sign_2_2_1_|sign_2_3_1_/.test(icons);
        reg.days = activeDayKeys(reg);
        if (reg.code === FORCE_CODE && !isNaN(reg.endMs)) forceFinMs = reg.endMs;
        return reg;
      }

      function visibleRegs() {
        return regs.filter(function (reg) {
          if (filtre === "stationnement") return reg.isParking;
          if (filtre === "routes") return reg.isRoute;
          return true;
        });
      }

      function regParCode(code) {
        for (var i = 0; i < regs.length; i++) {
          if (regs[i].code === code) return regs[i];
        }
        return null;
      }

      function horlogeActive(reg) {
        if (forceOn && reg && reg.code === FORCE_CODE) {
          return Date.parse(reg.in_force_to) + (Date.now() - forceDepuis);
        }
        return Date.now();
      }

      function statutReg(reg) {
        var now = horlogeActive(reg);
        var startTime = Date.parse(reg.in_force_from);
        var endTime = Date.parse(reg.in_force_to);
        if (now < startTime) return "avenir";
        if (now < endTime) return "encours";
        return "expire";
      }

      function libelleStatut(statut) {
        if (statut === "avenir") return "À venir";
        if (statut === "encours") return "En cours";
        return "Expiré — panneau à retirer";
      }

      function el(tag, className, text) {
        var node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
      }

      function makeSign(reg, sign) {
        var wrap = el("span", "sign-wrap");
        wrap.setAttribute("data-live", "sign");
        wrap.setAttribute("data-code", reg.code);
        wrap.setAttribute("data-start-ms", String(reg.startMs));
        wrap.setAttribute("data-end-ms", String(reg.endMs));
        wrap.setAttribute("data-parking", reg.isParking ? "1" : "0");
        if (State.isTestGreen(reg)) wrap.classList.add("is-test-green");
        var img = document.createElement("img");
        img.src = sign.icon;
        img.alt = sign.alt || "";
        img.draggable = false;
        wrap.appendChild(img);
        return wrap;
      }

      function makeBadge(reg) {
        var badge = el("span", "retire-badge", "EXPIRÉ — PANNEAU À RETIRER");
        badge.setAttribute("data-live", "badge");
        badge.setAttribute("data-code", reg.code);
        badge.setAttribute("data-start-ms", String(reg.startMs));
        badge.setAttribute("data-end-ms", String(reg.endMs));
        badge.setAttribute("data-parking", "1");
        badge.setAttribute("aria-hidden", "true");
        return badge;
      }

      function setEtat(message, isError) {
        var node = document.getElementById("etat");
        node.textContent = message || "";
        node.className = isError ? "is-error" : "";
      }

      function renderCalendar() {
        var grid = document.getElementById("grille");
        grid.replaceChildren();
        JOURS.forEach(function (nom) {
          grid.appendChild(el("div", "dow", nom));
        });
        var weekday = new Date(Date.UTC(vueAnnee, vueMois, 1, 12)).getUTCDay();
        var lead = (weekday + 6) % 7;
        var count = new Date(Date.UTC(vueAnnee, vueMois + 1, 0, 12)).getUTCDate();
        var today = berlinParts(Date.now());
        var todayKey = today.year + "-" + pad(today.month) + "-" + pad(today.day);
        var shown = visibleRegs();
        for (var i = 0; i < lead; i++) {
          var vide = el("div", "day is-empty");
          vide.setAttribute("aria-hidden", "true");
          grid.appendChild(vide);
        }
        for (var day = 1; day <= count; day++) {
          var key = dateKey(vueAnnee, vueMois, day);
          var active = shown.filter(function (reg) { return reg.days.indexOf(key) !== -1; });
          var btn = el("button", "day");
          btn.type = "button";
          btn.setAttribute("data-date", key);
          btn.setAttribute("aria-pressed", key === jourChoisi ? "true" : "false");
          if (key === todayKey) btn.classList.add("is-today");
          if (key === jourChoisi) btn.classList.add("is-selected");
          var label = day + " " + MOIS[vueMois] + " " + vueAnnee;
          if (active.length) label += " — " + active.map(function (reg) { return reg.short; }).join(", ");
          btn.setAttribute("aria-label", label);
          if (active.some(function (reg) { return reg.isParking; })) btn.classList.add("has-parking");
          if (active.some(function (reg) { return reg.isRoute && !reg.isParking; })) btn.classList.add("has-route");
          if (active.some(function (reg) { return State.isTestGreen(reg); })) btn.classList.add("has-test-green");
          if (active.length) {
            btn.setAttribute("data-regulation-code", active.map(function (reg) { return reg.code; }).join(" "));
            var cats = [];
            if (btn.classList.contains("has-parking")) cats.push("parking");
            if (btn.classList.contains("has-route")) cats.push("route");
            btn.setAttribute("data-category", cats.join(" "));
            btn.setAttribute("data-in-force-from", active.map(function (reg) { return reg.in_force_from || ""; }).join(" "));
            btn.setAttribute("data-in-force-to", active.map(function (reg) { return reg.in_force_to || ""; }).join(" "));
          }
          btn.appendChild(el("span", "num", String(day)));
          var marks = el("span", "marks");
          var parkingReg = null;
          var routeMarked = false;
          active.forEach(function (reg) {
            if (reg.isParking) {
              if (!parkingReg || (State.isTestGreen(parkingReg) && !State.isTestGreen(reg))) parkingReg = reg;
              var parkingSign = (reg.signs && reg.signs[0]) || { icon: "icons/sign_c18_stationnement_interdit.png", alt: "Stationnement interdit" };
              marks.appendChild(makeSign(reg, parkingSign));
            } else if (reg.isRoute && !routeMarked) {
              routeMarked = true;
              var routeSign = (reg.signs && reg.signs[0]) || { icon: "icons/sign_2_3_1_route_barree.png", alt: "Route barrée" };
              marks.appendChild(makeSign(reg, routeSign));
            }
          });
          btn.appendChild(marks);
          if (parkingReg && !State.isTestGreen(parkingReg)) btn.appendChild(makeBadge(parkingReg));
          btn.addEventListener("click", function () { choisirJour(this.getAttribute("data-date")); });
          grid.appendChild(btn);
        }
      }

      function listedRegs() {
        var shown = visibleRegs();
        if (voirTout || !jourChoisi) return shown;
        return shown.filter(function (reg) { return reg.days.indexOf(jourChoisi) !== -1; });
      }

      function syncVoirTout() {
        var btn = document.getElementById("voir-tout");
        if (!btn) return;
        btn.setAttribute("aria-pressed", voirTout ? "true" : "false");
        btn.classList.toggle("is-on", voirTout);
      }

      function renderList() {
        var host = document.getElementById("liste");
        var shown = listedRegs();
        host.replaceChildren();
        var compte = document.getElementById("compte");
        compte.textContent = shown.length === 1 ? "1 règlement" : shown.length + " règlements";
        syncVoirTout();
        if (!shown.length) {
          host.appendChild(el("p", "vide", voirTout || !jourChoisi ? "Aucun règlement pour cette sélection." : "Aucun règlement pour cette date."));
          return;
        }
        shown.forEach(function (reg) {
          var cardCls = "card" + (reg.isRoute && !reg.isParking ? " is-route" : " is-parking");
          if (State.isTestGreen(reg)) cardCls += " is-test-green";
          if (State.isDone(reg.code, reg.completed)) cardCls += " is-done";
          var card = el("article", cardCls);
          card.id = "reg-" + reg.code;
          card.setAttribute("data-code", reg.code);
          card.setAttribute("data-regulation-code", reg.code);
          var cats = [];
          if (reg.isParking) cats.push("parking");
          if (reg.isRoute) cats.push("route");
          card.setAttribute("data-category", cats.join(" ") || "other");
          if (reg.in_force_from) card.setAttribute("data-in-force-from", reg.in_force_from);
          if (reg.in_force_to) card.setAttribute("data-in-force-to", reg.in_force_to);
          card.setAttribute("data-days", reg.days.join(","));
          if (jourChoisi && reg.days.indexOf(jourChoisi) !== -1) card.classList.add("is-focus");

          var top = el("div", "card-top");
          var signs = el("div", "card-signs");
          reg.signs.forEach(function (sign) { signs.appendChild(makeSign(reg, sign)); });
          top.appendChild(signs);

          var corps = el("div", "card-corps");
          if (State.isTestGreen(reg)) corps.appendChild(el("span", "test-badge", "TEST"));
          var catBits = [];
          if (reg.isRoute && !reg.isParking) catBits.push("Route barrée");
          else if (reg.isParking && prefersComplet(reg)) catBits.push("Parking complet");
          else if (reg.isParking) catBits.push("Stationnement interdit");
          else if (reg.type) catBits.push(reg.type);
          else catBits.push("Règlement");
          var sigs = [];
          (reg.signs || []).forEach(function (sign) {
            if (sign.signal && sigs.indexOf(sign.signal) === -1) sigs.push(sign.signal);
          });
          if (!sigs.length && reg.signals) sigs = reg.signals.slice();
          if (sigs.length) catBits.push(sigs.join(" · "));
          corps.appendChild(el("p", "cat", catBits.join(" · ")));
          corps.appendChild(el("h3", "", reg.short));
          corps.appendChild(el("p", "code-reg", reg.code));
          var status = el("span", "status");
          status.setAttribute("data-live", "status");
          status.setAttribute("data-code", reg.code);
          status.setAttribute("data-start-ms", String(reg.startMs));
          status.setAttribute("data-end-ms", String(reg.endMs));
          status.setAttribute("data-parking", reg.isParking ? "1" : "0");
          corps.appendChild(status);
          if (reg.isParking && !State.isTestGreen(reg)) corps.appendChild(makeBadge(reg));
          top.appendChild(corps);
          card.appendChild(top);
          card.appendChild(State.buildActions(reg));

          var quand = el("p", "quand");
          quand.appendChild(el("strong", "", "Début : "));
          quand.appendChild(document.createTextNode(formatStamp(reg.in_force_from)));
          quand.appendChild(document.createTextNode(" · "));
          quand.appendChild(el("strong", "", "Fin : "));
          quand.appendChild(document.createTextNode(formatStamp(reg.in_force_to)));
          card.appendChild(quand);
          var loc = reg.local || reg.location || "";
          if (loc && loc !== "Grevenmacher, Luxembourg") {
            var lieu = el("p", "lieu");
            lieu.appendChild(el("strong", "", "Lieu : "));
            lieu.appendChild(document.createTextNode(loc));
            card.appendChild(lieu);
          }
          if (reg._edited && reg.type) card.appendChild(el("p", "lieu", reg.type));
          if (reg._edited && reg.action) card.appendChild(el("p", "action-line", reg.action));

          card.appendChild(el("p", "lang-kicker", "FR · PT · DE · LB"));
          var langNoms = {};
          LANGS.forEach(function (code) {
            var noms = [];
            (reg.signs || []).forEach(function (sign) {
              var row = sign.langs && sign.langs[code];
              if (!row || !row.nom || noms.length) return;
              noms.push(row.nom);
            });
            langNoms[code] = noms.join(" · ");
          });
          [["FR", "PT"], ["DE", "LB"]].forEach(function (pair) {
            var line = el("p", "lang-line");
            pair.forEach(function (code) {
              if (!langNoms[code]) return;
              if (line.childNodes.length) line.appendChild(document.createTextNode(" · "));
              line.appendChild(el("strong", "", code));
              line.appendChild(document.createTextNode(" : " + langNoms[code]));
            });
            if (line.childNodes.length) card.appendChild(line);
          });
          var sensItems = [];
          (reg.signs || []).forEach(function (sign) {
            LANGS.forEach(function (code) {
              var row = sign.langs && sign.langs[code];
              if (!row || !row.sens) return;
              sensItems.push(code + " — " + LANG_NOMS[code] + " — " + row.sens);
            });
          });
          if (sensItems.length) {
            var sensDetails = el("details", "articles");
            sensDetails.appendChild(el("summary", "", "Traductions complètes"));
            var sensList = el("ul");
            sensItems.forEach(function (text) { sensList.appendChild(el("li", "", text)); });
            sensDetails.appendChild(sensList);
            card.appendChild(sensDetails);
          }

          if (reg.folders && reg.folders.length) {
            var details = el("details", "articles");
            details.appendChild(el("summary", "", "Articles et voies"));
            var ulFolders = el("ul");
            reg.folders.forEach(function (folder) { ulFolders.appendChild(el("li", "", folder)); });
            details.appendChild(ulFolders);
            card.appendChild(details);
          }

          var liens = el("div", "liens");
          var carte = el("a", "carte", "Voir sur la carte");
          carte.href = "?reg=" + encodeURIComponent(reg.code) + "#carte";
          (function (code) {
            carte.addEventListener("click", function (event) {
              if (!window.GrevenmacherShell) return;
              event.preventDefault();
              window.GrevenmacherShell.openRegulation(code);
            });
          })(reg.code);
          var kmz = el("a", "kmz", "Télécharger KMZ");
          if (reg.kmz) {
            kmz.href = reg.kmz;
            kmz.setAttribute("download", (reg.code || "reglement") + ".kmz");
          }
          liens.appendChild(carte);
          if (reg.kmz) liens.appendChild(kmz);
          card.appendChild(liens);
          host.appendChild(card);
        });
      }

      function libelleJour(key) {
        var parts = String(key || "").split("-");
        if (parts.length < 3) return "";
        var nom = MOIS[Number(parts[1]) - 1] || "";
        return Number(parts[2]) + " " + nom + " " + parts[0];
      }

      function syncDateChip() {
        var chip = document.getElementById("date-chip");
        var label = document.getElementById("date-chip-label");
        if (!chip || !label) return;
        if (!jourChoisi) {
          chip.hidden = true;
          label.textContent = "";
          return;
        }
        label.textContent = libelleJour(jourChoisi);
        chip.hidden = false;
      }

      function materialize() {
        var merged = rawRegs.slice();
        var seen = {};
        merged.forEach(function (reg) { if (reg && reg.code) seen[reg.code] = true; });
        if (State.listCustom) {
          State.listCustom().forEach(function (entry) {
            if (!entry || !entry.code || seen[entry.code]) return;
            var reg = State.applyEntry(entry);
            reg.local = reg.local || reg.location || "";
            reg.signs = collectSigns(reg, null);
            merged.push(reg);
            seen[entry.code] = true;
          });
        }
        regs = merged.map(function (raw) {
          return enrich(State.applyEntry(raw));
        }).filter(function (reg) {
          return !State.isDeleted(reg.code, reg.deleted);
        });
        regs.sort(function (a, b) {
          var am = isNaN(a.startMs) ? 0 : a.startMs;
          var bm = isNaN(b.startMs) ? 0 : b.startMs;
          return am - bm;
        });
      }

      function render() {
        if (!ready) return;
        materialize();
        document.getElementById("mois-titre").textContent = titreMois(vueAnnee, vueMois);
        var listeTitre = document.getElementById("liste-titre");
        if (listeTitre) listeTitre.textContent = "Règlements — " + titreMois(vueAnnee, vueMois);
        renderCalendar();
        renderList();
        syncDateChip();
        refreshLive();
      }

      var CAL_CENTER = { lat: 49.6797, lng: 6.4408 };

      function dayHasEntries(key) {
        if (!key) return false;
        return visibleRegs().some(function (reg) { return reg.days.indexOf(key) !== -1; });
      }

      function openDayCreate(key) {
        if (!key || !State || !State.openCreate) return;
        State.openCreate({
          lat: CAL_CENTER.lat,
          lng: CAL_CENTER.lng,
          from: key + "T08:00",
          to: key + "T18:00"
        });
      }

      function choisirJour(key) {
        if (!key) return;
        jourChoisi = key;
        voirTout = false;
        render();
        var panel = document.getElementById("date-chip");
        if (panel) panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }

      function refreshLive() {
        document.querySelectorAll("[data-live]").forEach(function (node) {
          var reg = regParCode(node.getAttribute("data-code"));
          if (!reg) return;
          var statut = statutReg(reg);
          var done = State.isDone(reg.code, reg.completed);
          var green = State.isTestGreen(reg);
          var blink = statut === "expire" && reg.isParking && node.getAttribute("data-parking") === "1" && !done && !green;
          var kind = node.getAttribute("data-live");
          if (kind === "sign") node.classList.toggle("is-expired", blink);
          if (kind === "badge") {
            node.classList.toggle("is-on", blink);
            node.setAttribute("aria-hidden", blink ? "false" : "true");
          }
          if (kind === "status") {
            var testEntry = State.isTestGreen(reg);
            var endedCustom = !testEntry && reg.custom && statut === "expire";
            var label = testEntry ? "TEST" : (done ? "Terminé ✓" : (endedCustom ? "Terminé" : libelleStatut(statut)));
            if (node.textContent !== label) node.textContent = label;
            node.classList.remove("is-avenir", "is-encours", "is-expire", "is-done", "is-test");
            if (testEntry) node.classList.add("is-test");
            else if (done || endedCustom) node.classList.add("is-done");
            else node.classList.add(statut === "avenir" ? "is-avenir" : statut === "encours" ? "is-encours" : "is-expire");
            node.setAttribute("aria-hidden", blink ? "true" : "false");
          }
        });
        document.querySelectorAll(".day[data-date]").forEach(function (day) {
          var codes = (day.getAttribute("data-regulation-code") || "").split(/\s+/).filter(Boolean);
          var anyLive = false;
          var anyTest = false;
          var anyUpcoming = false;
          var anyExpired = false;
          codes.forEach(function (code) {
            var reg = regParCode(code);
            if (!reg) return;
            var liveStatut = statutReg(reg);
            var liveDone = State.isDone(reg.code, reg.completed);
            if (State.isTestGreen(reg)) anyTest = true;
            else if (!liveDone && liveStatut === "encours") anyLive = true;
            else if (!liveDone && liveStatut === "avenir") anyUpcoming = true;
            else if (!liveDone && liveStatut === "expire") anyExpired = true;
          });
          day.classList.toggle("is-active-day", anyLive);
          day.classList.toggle("is-test-day", anyTest && !anyLive);
          day.classList.toggle("is-scheduled", anyUpcoming && !anyLive && !anyTest);
          day.classList.toggle("is-expired-day", anyExpired && !anyLive && !anyTest && !anyUpcoming);
          day.classList.toggle("has-expired-parking", anyExpired && !anyLive && !anyTest && !anyUpcoming);
          var badge = day.querySelector(".retire-badge");
          if (!badge) return;
          var showExpired = anyExpired && !anyLive && !anyTest && !anyUpcoming;
          badge.classList.toggle("is-on", showExpired);
          badge.setAttribute("aria-hidden", showExpired ? "false" : "true");
        });
        var clock = document.getElementById("horloge");
        if (forceOn) {
          var sim = forceFinMs + (Date.now() - forceDepuis);
          clock.textContent = "Horloge d'essai : " + formatClock(sim) + " · Heure du système : " + formatClock(Date.now());
        } else {
          clock.textContent = "Heure réelle : " + formatClock(Date.now());
        }
      }

      function syncMode() {
        var btn = document.getElementById("mode-bouton");
        btn.setAttribute("aria-checked", testMode ? "true" : "false");
        root.classList.toggle("is-test-mode", testMode);
        document.getElementById("mode-libelle").textContent = testMode ? "Mode test : activé" : "Mode test";
        document.getElementById("aide").textContent = testMode
          ? "Mode test activé : les jours 4, 5, 10 et 11 décembre sont en vert, sans clignotement. Touchez pour revenir à l'affichage normal."
          : "Mode test désactivé : les jours 4, 5, 10 et 11 décembre restent des entrées de test. Touchez pour les afficher en vert.";
        var clock = document.getElementById("horloge");
        if (clock && !forceOn) clock.textContent = "Heure réelle : " + formatClock(Date.now());
      }

      document.getElementById("mode-bouton").addEventListener("click", function () {
        testMode = !testMode;
        syncMode();
        refreshLive();
      });

      document.getElementById("filtres").addEventListener("click", function (event) {
        var btn = event.target.closest("button");
        if (!btn || !btn.getAttribute("data-filtre")) return;
        filtre = btn.getAttribute("data-filtre");
        document.querySelectorAll("#filtres .chip").forEach(function (chip) {
          var on = chip === btn;
          chip.classList.toggle("is-on", on);
          chip.setAttribute("aria-checked", on ? "true" : "false");
        });
        render();
      });

      document.getElementById("mois-prec").addEventListener("click", function () {
        vueMois -= 1;
        if (vueMois < 0) { vueMois = 11; vueAnnee -= 1; }
        render();
      });
      document.getElementById("mois-suiv").addEventListener("click", function () {
        vueMois += 1;
        if (vueMois > 11) { vueMois = 0; vueAnnee += 1; }
        render();
      });
      document.getElementById("voir-tout").addEventListener("click", function () {
        voirTout = !voirTout;
        render();
      });
      document.getElementById("date-chip-add").addEventListener("click", function () {
        if (jourChoisi) openDayCreate(jourChoisi);
      });

      document.getElementById("aujourdhui").addEventListener("click", function () {
        var today = berlinParts(Date.now());
        vueAnnee = Number(today.year);
        vueMois = Number(today.month) - 1;
        jourChoisi = today.year + "-" + pad(today.month) + "-" + pad(today.day);
        voirTout = false;
        render();
        var first = document.querySelector(".card.is-focus");
        if (first) first.scrollIntoView({ behavior: "smooth", block: "start" });
      });

      function load() {
        fetch(fresh("regulations.json"), { cache: "no-store" })
          .then(function (response) {
            if (!response.ok) throw new Error("HTTP " + response.status);
            return response.json();
          })
          .then(function (data) {
            catalog = data;
            var list = (data.regulations || []).slice().sort(function (a, b) {
              return Date.parse(a.in_force_from) - Date.parse(b.in_force_from);
            });
            var kicker = document.getElementById("kicker");
            kicker.textContent = (data.municipality || "Grevenmacher") + (data.country ? " · " + data.country : "");
            return Promise.all(list.map(function (reg) {
              if (!reg.geojson) {
                reg.signs = collectSigns(reg, null);
                return reg;
              }
              return fetch(fresh(reg.geojson), { cache: "no-store" })
                .then(function (response) {
                  if (!response.ok) throw new Error("HTTP " + response.status);
                  return response.json();
                })
                .then(function (geo) {
                  reg.signs = collectSigns(reg, geo);
                  return reg;
                })
                .catch(function () {
                  reg.signs = collectSigns(reg, null);
                  return reg;
                });
            }));
          })
          .then(function (list) {
            rawRegs = list;
            ready = true;
            if (forceOn) forceDepuis = Date.now();
            setEtat("");
            render();
            syncMode();
          })
          .catch(function () {
            setEtat("Impossible de charger les règlements.", true);
          });
      }

      window.addEventListener("grevenmacher:state-changed", function () {
        render();
      });

      (function () {
        var today = berlinParts(Date.now());
        vueAnnee = Number(today.year);
        vueMois = Number(today.month) - 1;
        jourChoisi = today.year + "-" + pad(today.month) + "-" + pad(today.day);
      })();
      syncMode();
      refreshLive();
      setInterval(refreshLive, 1000);
      load();

      window.GrevenmacherCalendar = {
        version: 1,
        timezone: "Europe/Berlin",
        forceCode: FORCE_CODE,
        get regulations() { return regs; },
        get catalog() { return catalog; },
        refresh: refreshLive,
        isExpired: function (reg) { return statutReg(reg) === "expire"; },
        nowFor: horlogeActive
      };
    
})();
