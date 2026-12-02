/* Alertes 2 jours avant : lecture de notifications.json, statut recalculé
   sur la date du jour (Europe/Berlin) face à alert_date et in_force_to. */
(function () {
  var root = document.getElementById("notifications-root");
  if (!root) return;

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

  var items = [];
  var filter = "toutes";
  var lastFocus = null;

  root.innerHTML = ''
    + '<header><p class="kicker" id="notif-kicker">Grevenmacher</p>'
    + '<h1>Notifications</h1>'
    + '<p class="subtitle">Alertes deux jours avant la mise en place des panneaux</p>'
    + '<p class="lang-ordre">FR · PT · DE · LB</p></header>'
    + '<main>'
    + '<p class="legend-langs"><strong>FR</strong> Active · <strong>PT</strong> Ativa · <strong>DE</strong> Aktiv · <strong>LB</strong> Aktiv<br>'
    + '<strong>FR</strong> Programmée · <strong>PT</strong> Programada · <strong>DE</strong> Geplant · <strong>LB</strong> Programmért</p>'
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

  function render() {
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
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "alert-card" + (item.live === "scheduled" ? " is-scheduled" : item.live === "done" ? " is-done" : "");
      btn.setAttribute("data-code", item.code);
      var stat = STATUS[item.live] || STATUS.scheduled;
      var badge = el("span", "badge " + stat.cls, stat.fr);
      btn.appendChild(badge);
      btn.appendChild(el("h2", "", item.title || item.location || item.code));
      var when = el("p", "meta");
      when.appendChild(el("strong", "", "Début : "));
      when.appendChild(document.createTextNode(formatStamp(item.in_force_from)));
      when.appendChild(document.createTextNode(" · "));
      when.appendChild(el("strong", "", "Fin : "));
      when.appendChild(document.createTextNode(formatStamp(item.in_force_to)));
      btn.appendChild(when);
      btn.appendChild(el("p", "meta", item.location || ""));
      btn.appendChild(el("p", "meta", (item.signals || []).join(" · ") + (item.type ? " · " + item.type : "")));
      var alert = el("p", "meta");
      alert.appendChild(el("strong", "", "Alerte : "));
      alert.appendChild(document.createTextNode(formatDay(item.alert_date)));
      btn.appendChild(alert);
      btn.appendChild(el("p", "action", item.action || ""));
      btn.addEventListener("click", function () { openDetail(item, btn); });
      host.appendChild(btn);
    });
  }

  function openDetail(item, opener) {
    lastFocus = opener || document.activeElement;
    var stat = STATUS[item.live || liveStatus(item)] || STATUS.scheduled;
    var body = document.getElementById("sheet-body");
    body.replaceChildren();
    body.appendChild(el("p", "sheet-kicker", "FR " + stat.fr + " · PT " + stat.pt + " · DE " + stat.de + " · LB " + stat.lb));
    var title = el("h2", "", item.title || item.code || "");
    title.id = "sheet-title";
    body.appendChild(title);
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
    body.appendChild(link);
    sheet.hidden = false;
    var closeBtn = sheet.querySelector(".sheet-close");
    if (closeBtn) closeBtn.focus();
  }

  function closeSheet() {
    sheet.hidden = true;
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
      items = (data.notifications || []).slice().sort(function (a, b) {
        return Date.parse(a.in_force_from) - Date.parse(b.in_force_from);
      });
      render();
    })
    .catch(function () {
      document.getElementById("notif-status").textContent = "Impossible de charger les alertes.";
    });

  window.setInterval(function () {
    if (!items.length) return;
    render();
  }, 30000);

  window.GrevenmacherNotifications = {
    openDetail: function (item) { openDetail(item); },
    iconFor: iconFor
  };
})();
