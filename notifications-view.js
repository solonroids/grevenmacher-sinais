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

/* Alertes 2 jours avant : lecture de notifications.json, statut recalculé
   sur la date du jour (Europe/Berlin) face à alert_date et in_force_to. */
(function () {
  var root = document.getElementById("notifications-root");
  if (!root) return;
  var State = window.GrevenmacherState;

  var STATUS = {
    active: { fr: "Active", pt: "Ativa", de: "Aktiv", lb: "Aktiv", cls: "is-active" },
    scheduled: { fr: "Programmée", pt: "Programada", de: "Geplant", lb: "Programmért", cls: "is-scheduled" },
    done: { fr: "Terminée", pt: "Terminada", de: "Beendet", lb: "Fäerdeg", cls: "is-done" }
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
    items = (rawItems || []).map(function (raw) {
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
