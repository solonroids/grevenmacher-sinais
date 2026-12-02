/* Onglets sur la même URL : #carte #calendrier #notifications et ?reg=<CODE>.
   La carte MapLibre n'est pas modifiée : au retour sur Carte, un resize
   réveille map.resize() (déjà branché dans index.html). invalidateSize()
   est appelé seulement si une instance Leaflet est présente sur #map. */
(function () {
  var TABS = ["carte", "calendrier", "notifications"];
  var current = "carte";

  function tabFromLocation() {
    var hash = (window.location.hash || "").replace(/^#/, "").toLowerCase();
    if (TABS.indexOf(hash) !== -1) return hash;
    return "carte";
  }

  function pokeMap() {
    window.requestAnimationFrame(function () {
      window.dispatchEvent(new Event("resize"));
      var mapEl = document.getElementById("map");
      var leaflet = mapEl && (mapEl._leaflet_map || mapEl._map);
      if (leaflet && typeof leaflet.invalidateSize === "function") leaflet.invalidateSize();
    });
  }

  function focusRegulation(code) {
    if (!code) return;
    var tries = 0;
    (function attempt() {
      var select = document.getElementById("reg-select");
      if (!select || !select.options || !select.options.length) {
        if (++tries < 40) window.setTimeout(attempt, 200);
        return;
      }
      var found = false;
      for (var i = 0; i < select.options.length; i++) {
        if (select.options[i].value === code) found = true;
      }
      if (!found) return;
      if (select.value !== code) {
        select.value = code;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
    })();
  }

  function showTab(name) {
    if (TABS.indexOf(name) === -1) name = "carte";
    current = name;
    document.body.classList.remove("is-carte", "is-calendrier", "is-notifications", "is-search");
    document.body.classList.add("is-" + name);
    var results = document.getElementById("search-results");
    if (results) results.hidden = true;
    var cal = document.getElementById("calendrier-root");
    var notif = document.getElementById("notifications-root");
    if (cal) cal.hidden = name !== "calendrier";
    if (notif) notif.hidden = name !== "notifications";
    var tabs = document.querySelectorAll(".site-tab");
    for (var i = 0; i < tabs.length; i++) {
      var tab = tabs[i];
      var on = tab.getAttribute("data-tab") === name;
      tab.classList.toggle("is-active", on);
      if (on) tab.setAttribute("aria-current", "page");
      else tab.removeAttribute("aria-current");
    }
    if (name === "carte") pokeMap();
    document.dispatchEvent(new CustomEvent("grevenmacher-tab", { detail: { tab: name } }));
  }

  function applyFromLocation() {
    var tab = tabFromLocation();
    if (window.GrevenmacherSearch && window.GrevenmacherSearch.isActive && window.GrevenmacherSearch.isActive()) {
      window.GrevenmacherSearch.clear();
    }
    showTab(tab);
    if (tab === "carte") {
      var reg = new URLSearchParams(window.location.search).get("reg");
      if (reg) focusRegulation(reg);
    }
  }

  function openRegulation(code) {
    if (window.GrevenmacherSearch && window.GrevenmacherSearch.clear) window.GrevenmacherSearch.clear();
    var url = new URL(window.location.href);
    url.searchParams.set("reg", code);
    url.hash = "carte";
    history.pushState({ tab: "carte", reg: code }, "", url.pathname + url.search + url.hash);
    showTab("carte");
    focusRegulation(code);
  }

  function setBadge(count) {
    var badge = document.getElementById("notif-badge");
    if (!badge) return;
    var n = Number(count) || 0;
    badge.textContent = String(n);
    badge.hidden = n < 1;
  }

  document.querySelectorAll(".site-tab").forEach(function (tab) {
    tab.addEventListener("click", function () {
      if (window.GrevenmacherSearch && window.GrevenmacherSearch.clear) window.GrevenmacherSearch.clear();
    });
  });

  window.addEventListener("hashchange", applyFromLocation);
  window.addEventListener("popstate", applyFromLocation);

  window.GrevenmacherShell = {
    showTab: showTab,
    openRegulation: openRegulation,
    focusRegulation: focusRegulation,
    setBadge: setBadge,
    current: function () { return current; }
  };

  if (document.body.className.indexOf("is-") === -1) document.body.classList.add("is-carte");
  applyFromLocation();
})();
