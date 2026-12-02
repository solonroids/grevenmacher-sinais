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

/* Alertes 2 jours avant : lecture de notifications.json, statut recalculé
   sur la date du jour (Europe/Berlin) face à alert_date et in_force_to. */
(function () {
  var root = document.getElementById("notifications-root");
  if (!root) return;
  var State = window.GrevenmacherState;

  var STATUS = {
    active: { fr: "Active", pt: "Ativa", de: "Aktiv", lb: "Aktiv", cls: "is-active" },
    scheduled: { fr: "Programmée", pt: "Programada", de: "Geplant", lb: "Programmért", cls: "is-scheduled" },
    done: { fr: "Terminée", pt: "Terminada", de: "Beendet", lb: "Fäerdeg", cls: "is-done" },
    test: { fr: "Test", pt: "Teste", de: "Test", lb: "Test", cls: "is-test" }
  };
  var ICONS = {
    "C,18": "icons/sign_c18_stationnement_interdit.png",
    "C,18-complet": "icons/sign_parking_complet.png",
    "2/1/1": "icons/sign_2_1_1_acces_interdit.png",
    "2/2/1": "icons/sign_2_2_1_circulation_interdite.png",
    "2/3/1": "icons/sign_2_3_1_route_barree.png"
  };

  var rawItems = null;
  var items = [];
  var filter = "toutes";
  var lastFocus = null;
  var openCode = "";

  root.innerHTML = ''
    + '<header><p class="kicker" id="notif-kicker">Grevenmacher</p>'
    + '<h1>Notifications</h1>'
    + '<p class="subtitle">Alertes deux jours avant la mise en place des panneaux</p>'
    + '<p class="lang-ordre">FR · PT · DE · LB</p></header>'
    + '<main>'
    + '<p class="legend-langs"><strong>FR</strong> Active · <strong>PT</strong> Ativa · <strong>DE</strong> Aktiv · <strong>LB</strong> Aktiv<br>'
    + '<strong>FR</strong> Programmée · <strong>PT</strong> Programada · <strong>DE</strong> Geplant · <strong>LB</strong> Programmért<br>'
    + '<strong>FR</strong> Terminée · <strong>PT</strong> Terminada · <strong>DE</strong> Beendet · <strong>LB</strong> Fäerdeg<br>'
    + '<strong>FR</strong> Modifier · <strong>PT</strong> Modificar · <strong>DE</strong> Bearbeiten · <strong>LB</strong> Änneren<br>'
    + '<strong>FR</strong> Supprimer · <strong>PT</strong> Eliminar · <strong>DE</strong> Löschen · <strong>LB</strong> Läschen</p>'
    + '<div class="chips" id="notif-filters" role="radiogroup" aria-label="Filtrer les alertes">'
    + '<button type="button" class="chip is-on" data-filtre="toutes" role="radio" aria-checked="true">Toutes</button>'
    + '<button type="button" class="chip" data-filtre="active" role="radio" aria-checked="false">Actives</button>'
    + '<button type="button" class="chip" data-filtre="scheduled" role="radio" aria-checked="false">Programmées</button>'
    + '</div>'
    + '<p class="status-line" id="notif-status" role="status">Chargement des alertes…</p>'
    + '<div id="notif-list"></div>'
    + '</main>';

  var sheet = document.createElement("div");
  sheet.id = "detail-sheet";
  sheet.hidden = true;
  sheet.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sheet-title">'
    + '<div class="sheet-bar"><button type="button" class="sheet-close">Fermer</button></div>'
    + '<div id="sheet-body"></div></div>';
  document.body.appendChild(sheet);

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

  function todayKey() {
    var map = berlinParts(Date.now());
    return map.year + "-" + pad(map.month) + "-" + pad(map.day);
  }

  function formatStamp(iso) {
    var ms = Date.parse(iso);
    if (isNaN(ms)) return "";
    var map = berlinParts(ms);
    return pad(map.day) + "." + pad(map.month) + "." + map.year + " " + pad(map.hour) + "h" + pad(map.minute);
  }

  function formatDay(iso) {
    if (!iso) return "";
    var bits = String(iso).slice(0, 10).split("-");
    if (bits.length < 3) return iso;
    return bits[2] + "." + bits[1] + "." + bits[0];
  }

  function liveStatus(item) {
    if (State.isTestGreen(item)) return "test";
    if (State.isDone(item.code, item.completed)) return "done";
    var today = todayKey();
    var endMs = Date.parse(item.in_force_to);
    var endKey = isNaN(endMs) ? "" : (function () {
      var map = berlinParts(endMs);
      return map.year + "-" + pad(map.month) + "-" + pad(map.day);
    })();
    if (endKey && today > endKey) return "done";
    if (item.alert_date && today >= item.alert_date) return "active";
    return "scheduled";
  }

  function iconFor(item) {
    var signals = item.signals || [];
    var type = String(item.type || "");
    if (signals.indexOf("C,18") !== -1 && /parking complet/i.test(type + " " + (item.title || "") + " " + (item.location || ""))) {
      return ICONS["C,18-complet"];
    }
    for (var i = 0; i < signals.length; i++) {
      if (ICONS[signals[i]]) return ICONS[signals[i]];
    }
    return "";
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function activeCount() {
    return items.filter(function (item) { return item.live === "active"; }).length;
  }

  function publishBadge() {
    if (window.GrevenmacherShell) window.GrevenmacherShell.setBadge(activeCount());
  }

  function visible() {
    return items.filter(function (item) {
      if (filter === "active") return item.live === "active";
      if (filter === "scheduled") return item.live === "scheduled";
      return true;
    });
  }

  function materialize() {
    var merged = (rawItems || []).slice();
    var seen = {};
    merged.forEach(function (item) { if (item && item.code) seen[item.code] = true; });
    if (State.listCustom) {
      State.listCustom().forEach(function (entry) {
        if (!entry || !entry.code || seen[entry.code]) return;
        merged.push(entry);
        seen[entry.code] = true;
      });
    }
    items = merged.map(function (raw) {
      return State.applyEntry(raw);
    }).filter(function (item) {
      return !State.isDeleted(item.code, item.deleted);
    }).sort(function (a, b) {
      return Date.parse(a.in_force_from) - Date.parse(b.in_force_from);
    });
  }

  function render() {
    if (!rawItems) return;
    materialize();
    items.forEach(function (item) { item.live = liveStatus(item); });
    publishBadge();
    var host = document.getElementById("notif-list");
    var status = document.getElementById("notif-status");
    host.replaceChildren();
    var list = visible();
    status.textContent = list.length === 1 ? "1 alerte" : list.length + " alertes";
    if (!list.length) {
      host.appendChild(el("p", "empty", "Aucune alerte pour cette sélection."));
      return;
    }
    list.forEach(function (item) {
      var cardCls = "alert-card";
      if (item.live === "scheduled") cardCls += " is-scheduled";
      else if (item.live === "done") cardCls += " is-done";
      if (State.isTestGreen(item)) cardCls += " is-test-green";
      var card = el("article", cardCls);
      card.setAttribute("data-code", item.code);
      card.addEventListener("click", function () { openDetail(item, card); });
      var stat = STATUS[item.live] || STATUS.scheduled;
      var badges = el("div", "badge-row");
      badges.appendChild(el("span", "badge " + stat.cls, stat.fr));
      if (State.isTestGreen(item)) badges.appendChild(el("span", "test-badge", "TEST"));
      card.appendChild(badges);
      card.appendChild(el("h2", "", item.title || item.location || item.code));
      var when = el("p", "meta");
      when.appendChild(el("strong", "", "Début : "));
      when.appendChild(document.createTextNode(formatStamp(item.in_force_from)));
      when.appendChild(document.createTextNode(" · "));
      when.appendChild(el("strong", "", "Fin : "));
      when.appendChild(document.createTextNode(formatStamp(item.in_force_to)));
      card.appendChild(when);
      card.appendChild(el("p", "meta", item.location || ""));
      card.appendChild(el("p", "meta", (item.signals || []).join(" · ") + (item.type ? " · " + item.type : "")));
      var alert = el("p", "meta");
      alert.appendChild(el("strong", "", "Alerte : "));
      alert.appendChild(document.createTextNode(formatDay(item.alert_date)));
      card.appendChild(alert);
      card.appendChild(el("p", "action", item.action || ""));
      card.appendChild(State.buildActions(item));
      host.appendChild(card);
    });
  }

  function openDetail(item, opener, silent) {
    if (!item) return;
    openCode = item.code || "";
    if (!silent) lastFocus = opener || document.activeElement;
    item.live = item.live || liveStatus(item);
    var stat = STATUS[item.live] || STATUS.scheduled;
    sheet.classList.toggle("is-test-green", State.isTestGreen(item));
    var body = document.getElementById("sheet-body");
    body.replaceChildren();
    body.appendChild(el("p", "sheet-kicker", "FR " + stat.fr + " · PT " + stat.pt + " · DE " + stat.de + " · LB " + stat.lb));
    var title = el("h2", "", item.title || item.code || "");
    title.id = "sheet-title";
    body.appendChild(title);
    if (State.isTestGreen(item)) body.appendChild(el("span", "test-badge", "TEST"));
    body.appendChild(el("p", "", item.location || ""));
    var when = el("p");
    when.appendChild(el("strong", "", "Début : "));
    when.appendChild(document.createTextNode(formatStamp(item.in_force_from) + " · "));
    when.appendChild(el("strong", "", "Fin : "));
    when.appendChild(document.createTextNode(formatStamp(item.in_force_to)));
    body.appendChild(when);
    if (item.alert_date) body.appendChild(el("p", "", "Date d'alerte : " + formatDay(item.alert_date)));
    if (item.type) body.appendChild(el("p", "", item.type));
    if (item.signals && item.signals.length) body.appendChild(el("p", "", "Signaux : " + item.signals.join(" · ")));
    if (item.action) body.appendChild(el("p", "", item.action));
    var photo = item.photo || item.image;
    if (photo) {
      var img = document.createElement("img");
      img.className = "sheet-photo";
      img.src = photo;
      img.alt = "";
      body.appendChild(img);
    }
    var link = document.createElement("a");
    link.className = "sheet-go";
    link.href = item.map_url || ("./?reg=" + encodeURIComponent(item.code || ""));
    link.textContent = "Voir sur la carte";
    link.addEventListener("click", function (event) {
      if (!item.code || !window.GrevenmacherShell) return;
      event.preventDefault();
      closeSheet();
      window.GrevenmacherShell.openRegulation(item.code);
    });
    body.appendChild(State.buildActions(item));
    body.appendChild(link);
    sheet.hidden = false;
    if (!silent) {
      var closeBtn = sheet.querySelector(".sheet-close");
      if (closeBtn) closeBtn.focus();
    }
  }

  function closeSheet() {
    sheet.hidden = true;
    openCode = "";
    if (lastFocus && lastFocus.focus) lastFocus.focus();
    lastFocus = null;
  }

  sheet.addEventListener("click", function (event) {
    if (event.target === sheet) closeSheet();
  });
  sheet.querySelector(".sheet-close").addEventListener("click", closeSheet);
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && !sheet.hidden) closeSheet();
  });

  document.getElementById("notif-filters").addEventListener("click", function (event) {
    var btn = event.target.closest ? event.target.closest("button") : null;
    if (!btn || !btn.getAttribute("data-filtre")) return;
    filter = btn.getAttribute("data-filtre");
    var chips = document.querySelectorAll("#notif-filters .chip");
    for (var i = 0; i < chips.length; i++) {
      var on = chips[i] === btn;
      chips[i].classList.toggle("is-on", on);
      chips[i].setAttribute("aria-checked", on ? "true" : "false");
    }
    render();
  });

  function fresh(url) {
    return url + (url.indexOf("?") === -1 ? "?" : "&") + "v=" + Date.now();
  }

  fetch(fresh("notifications.json"), { cache: "no-store" })
    .then(function (response) {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.json();
    })
    .then(function (data) {
      var kicker = document.getElementById("notif-kicker");
      if (kicker) kicker.textContent = data.municipality || "Grevenmacher";
      rawItems = (data.notifications || []).slice();
      render();
    })
    .catch(function () {
      document.getElementById("notif-status").textContent = "Impossible de charger les alertes.";
    });

  window.addEventListener("grevenmacher:state-changed", function () {
    var code = openCode;
    var silentSheet = !sheet.hidden;
    render();
    if (!silentSheet || !code) return;
    if (State.isDeleted(code)) {
      closeSheet();
      return;
    }
    var current = null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].code === code) current = items[i];
    }
    if (!current) closeSheet();
    else openDetail(current, null, true);
  });

  window.setInterval(function () {
    if (!rawItems) return;
    render();
  }, 30000);

  window.GrevenmacherNotifications = {
    openDetail: function (item) { openDetail(item); },
    iconFor: iconFor
  };
})();
