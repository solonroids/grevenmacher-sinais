/* Vue Calendrier montée dans l'onglet. Expiration à la seconde conservée. */
(function () {
  var root = document.getElementById("calendrier-root");
  if (!root) return;
  root.innerHTML = "<header>\n    <p class=\"kicker\" id=\"kicker\">Grevenmacher</p>\n    <h1>Calendrier des règlements</h1>\n    <p class=\"subtitle\">Parkings interdits et routes barrées</p>\n    <p class=\"lang-ordre\">FR · PT · DE · LB</p>\n  </header>\n  <main>\n    <section class=\"essai\" aria-label=\"Essai d'expiration\">\n      <button type=\"button\" class=\"mode-bouton\" id=\"mode-bouton\" role=\"switch\" aria-checked=\"true\">\n        <span class=\"interrupteur\" aria-hidden=\"true\"></span>\n        <span id=\"mode-libelle\">Test expiré : Parking Schaffmill (forcé)</span>\n      </button>\n      <p class=\"aide\" id=\"aide\">Ce test force le Parking Schaffmill à l'état expiré pour montrer le clignotement rouge déclenché à l'heure exacte de fin : 05.12.2026 20h00. Les autres règlements suivent l'heure réelle. Touchez une fois pour passer à l'heure réelle.</p>\n      <p class=\"horloge\" id=\"horloge\"></p>\n    </section>\n    <div class=\"chips\" id=\"filtres\" role=\"radiogroup\" aria-label=\"Filtrer les règlements\">\n      <button type=\"button\" class=\"chip is-on\" data-filtre=\"tous\" role=\"radio\" aria-checked=\"true\">Tous</button>\n      <button type=\"button\" class=\"chip\" data-filtre=\"stationnement\" role=\"radio\" aria-checked=\"false\">\n        <span class=\"chip-dot\" aria-hidden=\"true\"></span>\n        Stationnement interdit\n      </button>\n      <button type=\"button\" class=\"chip\" data-filtre=\"routes\" role=\"radio\" aria-checked=\"false\">\n        <span class=\"chip-dot chip-dot-route\" aria-hidden=\"true\"></span>\n        Routes barrées\n      </button>\n    </div>\n    <section class=\"cal-bloc\" aria-label=\"Calendrier mensuel\">\n      <div class=\"month-bar\">\n        <div class=\"month-nav\">\n          <button type=\"button\" class=\"fleche\" id=\"mois-prec\" aria-label=\"Mois précédent\">‹</button>\n          <h2 id=\"mois-titre\">Décembre 2026</h2>\n          <button type=\"button\" class=\"fleche\" id=\"mois-suiv\" aria-label=\"Mois suivant\">›</button>\n        </div>\n        <button type=\"button\" class=\"aujourd\" id=\"aujourdhui\">Aujourd'hui</button>\n      </div>\n      <div class=\"grille\" id=\"grille\"></div>\n      <p class=\"note\">Panneau rouge clignotant : stationnement interdit expiré, à retirer dès l'heure de fin.</p>\n    </section>\n    <div class=\"liste-entete\">\n      <h2 id=\"liste-titre\">Règlements</h2>\n      <div class=\"liste-meta\">\n        <p class=\"lang-ordre\">FR · PT · DE · LB</p>\n        <p class=\"compte\" id=\"compte\"></p>\n      </div>\n    </div>\n    <p class=\"date-chip\" id=\"date-chip\" hidden>\n      <span id=\"date-chip-label\"></span>\n      <button type=\"button\" id=\"date-chip-clear\">Toutes les dates</button>\n    </p>\n    <div id=\"liste\"></div>\n    <p id=\"etat\" role=\"status\">Chargement des règlements…</p>\n  </main>";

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
        "2/3/1": "icons/sign_2_3_1_route_barree.png"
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
      var regs = [];
      var filtre = "tous";
      var vueAnnee = 2026;
      var vueMois = 11;
      var jourChoisi = "";
      var forceOn = true;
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
        reg.isRoute = signals.indexOf("2/1/1") !== -1 || signals.indexOf("2/2/1") !== -1 || signals.indexOf("2/3/1") !== -1 || /sign_2_1_1_|sign_2_2_1_|sign_2_3_1_/.test(icons);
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
              if (!parkingReg) parkingReg = reg;
              var parkingSign = (reg.signs && reg.signs[0]) || { icon: "icons/sign_c18_stationnement_interdit.png", alt: "Stationnement interdit" };
              marks.appendChild(makeSign(reg, parkingSign));
            } else if (reg.isRoute && !routeMarked) {
              routeMarked = true;
              var routeSign = (reg.signs && reg.signs[0]) || { icon: "icons/sign_2_3_1_route_barree.png", alt: "Route barrée" };
              marks.appendChild(makeSign(reg, routeSign));
            }
          });
          btn.appendChild(marks);
          if (parkingReg) btn.appendChild(makeBadge(parkingReg));
          btn.addEventListener("click", function () { choisirJour(this.getAttribute("data-date")); });
          grid.appendChild(btn);
        }
      }

      function renderList() {
        var host = document.getElementById("liste");
        var shown = visibleRegs();
        host.replaceChildren();
        var compte = document.getElementById("compte");
        compte.textContent = shown.length === 1 ? "1 règlement" : shown.length + " règlements";
        if (!shown.length) {
          host.appendChild(el("p", "vide", "Aucun règlement pour cette sélection."));
          return;
        }
        shown.forEach(function (reg) {
          var card = el("article", "card" + (reg.isRoute && !reg.isParking ? " is-route" : " is-parking"));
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
          var catBits = [];
          if (reg.isRoute && !reg.isParking) catBits.push("Route barrée");
          else if (prefersComplet(reg)) catBits.push("Parking complet");
          else catBits.push("Stationnement interdit");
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
          if (reg.isParking) corps.appendChild(makeBadge(reg));
          top.appendChild(corps);
          card.appendChild(top);

          var quand = el("p", "quand");
          quand.appendChild(el("strong", "", "Début : "));
          quand.appendChild(document.createTextNode(formatStamp(reg.in_force_from)));
          quand.appendChild(document.createTextNode(" · "));
          quand.appendChild(el("strong", "", "Fin : "));
          quand.appendChild(document.createTextNode(formatStamp(reg.in_force_to)));
          card.appendChild(quand);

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

      function render() {
        document.getElementById("mois-titre").textContent = titreMois(vueAnnee, vueMois);
        var listeTitre = document.getElementById("liste-titre");
        if (listeTitre) listeTitre.textContent = "Règlements — " + titreMois(vueAnnee, vueMois);
        renderCalendar();
        renderList();
        syncDateChip();
        refreshLive();
      }

      function choisirJour(key) {
        jourChoisi = jourChoisi === key ? "" : key;
        document.querySelectorAll(".day[data-date]").forEach(function (btn) {
          var on = btn.getAttribute("data-date") === jourChoisi;
          btn.classList.toggle("is-selected", on);
          btn.setAttribute("aria-pressed", on ? "true" : "false");
        });
        var first = null;
        document.querySelectorAll(".card").forEach(function (card) {
          var days = (card.getAttribute("data-days") || "").split(",");
          var on = !!jourChoisi && days.indexOf(jourChoisi) !== -1;
          card.classList.toggle("is-focus", on);
          if (on && !first) first = card;
        });
        syncDateChip();
        if (first) first.scrollIntoView({ behavior: "smooth", block: "start" });
      }

      function refreshLive() {
        document.querySelectorAll("[data-live]").forEach(function (node) {
          var reg = regParCode(node.getAttribute("data-code"));
          if (!reg) return;
          var statut = statutReg(reg);
          var blink = statut === "expire" && reg.isParking && node.getAttribute("data-parking") === "1";
          var kind = node.getAttribute("data-live");
          if (kind === "sign") node.classList.toggle("is-expired", blink);
          if (kind === "badge") {
            node.classList.toggle("is-on", blink);
            node.setAttribute("aria-hidden", blink ? "false" : "true");
          }
          if (kind === "status") {
            var label = libelleStatut(statut);
            if (node.textContent !== label) node.textContent = label;
            node.classList.remove("is-avenir", "is-encours", "is-expire");
            node.classList.add(statut === "avenir" ? "is-avenir" : statut === "encours" ? "is-encours" : "is-expire");
            var badgeOn = statut === "expire" && node.getAttribute("data-parking") === "1";
            node.setAttribute("aria-hidden", badgeOn ? "true" : "false");
          }
        });
        document.querySelectorAll(".day").forEach(function (day) {
          var badge = day.querySelector(".retire-badge");
          if (!badge) return;
          var blink = !!day.querySelector(".sign-wrap.is-expired");
          badge.classList.toggle("is-on", blink);
          badge.setAttribute("aria-hidden", blink ? "false" : "true");
          day.classList.toggle("has-expired-parking", blink);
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
        btn.setAttribute("aria-checked", forceOn ? "true" : "false");
        document.getElementById("mode-libelle").textContent = forceOn
          ? "Test expiré : Parking Schaffmill (forcé)"
          : "Heure réelle";
        var fin = "05.12.2026 20h00";
        regs.forEach(function (reg) {
          if (reg.code === FORCE_CODE) fin = formatStamp(reg.in_force_to);
        });
        document.getElementById("aide").textContent = forceOn
          ? "Ce test force le Parking Schaffmill à l'état expiré pour montrer le clignotement rouge déclenché à l'heure exacte de fin : " + fin + ". Les autres règlements suivent l'heure réelle. Touchez une fois pour passer à l'heure réelle."
          : "Heure réelle : l'horloge du système compare chaque seconde l'instant présent à l'heure exacte de fin.";
      }

      document.getElementById("mode-bouton").addEventListener("click", function () {
        forceOn = !forceOn;
        if (forceOn) forceDepuis = Date.now();
        syncMode();
        refreshLive();
      });

      document.getElementById("filtres").addEventListener("click", function (event) {
        var btn = event.target.closest("button");
        if (!btn || !btn.getAttribute("data-filtre")) return;
        filtre = btn.getAttribute("data-filtre");
        document.querySelectorAll(".chip").forEach(function (chip) {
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
      document.getElementById("date-chip-clear").addEventListener("click", function () {
        jourChoisi = "";
        render();
      });

      document.getElementById("aujourdhui").addEventListener("click", function () {
        var today = berlinParts(Date.now());
        vueAnnee = Number(today.year);
        vueMois = Number(today.month) - 1;
        jourChoisi = today.year + "-" + pad(today.month) + "-" + pad(today.day);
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
            regs = list.map(enrich);
            if (forceOn) forceDepuis = Date.now();
            setEtat("");
            syncMode();
            render();
          })
          .catch(function () {
            setEtat("Impossible de charger les règlements.", true);
          });
      }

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
