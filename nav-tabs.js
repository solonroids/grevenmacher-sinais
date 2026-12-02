/*
  Active l'onglet Carte ou Calendrier selon l'URL.
  Même script sur index.html et calendrier.html — aucun texte visible.
  Voir le bloc HTML documenté en tête de nav-tabs.css.
*/
(function () {
  var nav = document.querySelector(".site-tabs");
  if (!nav) return;
  var path = (window.location.pathname || "").replace(/\/+$/, "");
  var onCalendar = /calendrier\.html$/i.test(path);
  var tabs = nav.querySelectorAll(".site-tab");
  for (var i = 0; i < tabs.length; i++) {
    var tab = tabs[i];
    var isCalendar = tab.getAttribute("data-tab") === "calendrier";
    var active = onCalendar ? isCalendar : !isCalendar;
    tab.classList.toggle("is-active", active);
    if (active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
})();
