// Buses (Monaco's CAM network, from its open timetable) and getting here from Nice airport.
(function () {
  "use strict";
  var B = window.MMEBus;
  var D = window.MME;
  function ui() { return window.MMEUI; }
  function t(x, v) { return window.MMEI18N.t(x, v); }
  // Translated text that may contain **bold** parts.
  function tb(x, v) { return ui().esc(t(x, v)).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>"); }

  // ---------- Time in Monaco ----------
  function monacoNow() {
    var d = new Date();
    try {
      var parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Paris", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(d);
      var o = {}; parts.forEach(function (p) { o[p.type] = p.value; });
      var wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(o.weekday);
      return { ymd: o.year + o.month + o.day, min: (+o.hour) * 60 + (+o.minute), wd: wd };
    } catch (e) {
      return { ymd: "" + d.getFullYear() + ("0" + (d.getMonth() + 1)).slice(-2) + ("0" + d.getDate()).slice(-2), min: d.getHours() * 60 + d.getMinutes(), wd: (d.getDay() + 6) % 7 };
    }
  }
  function hhmm(m) { m = ((m % 1440) + 1440) % 1440; return ("0" + Math.floor(m / 60)).slice(-2) + ":" + ("0" + (m % 60)).slice(-2); }
  function expired(now) { return B && now.ymd > B.valid[1]; }
  function runs(svcIdx, now) {
    var s = B.services[svcIdx];
    if (s[0].charAt(now.wd) !== "1") return false;
    if (expired(now)) return true; // timetable out of date: assume the same pattern continues
    return now.ymd >= s[1] && now.ymd <= s[2];
  }

  function metres(a, b) {
    var R = 6371000, r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.sqrt(x));
  }
  function stopPt(i) { var s = B.stops[i]; return { lat: s[1], lng: s[2] }; }

  // Next departures from a stop, soonest first.
  function departures(stopIdx, now, limit) {
    var out = [];
    B.patterns.forEach(function (p, pi) {
      var k = p.s.indexOf(stopIdx);
      if (k < 0 || k === p.s.length - 1) return;
      p.t.forEach(function (t) {
        if (!runs(t[0], now)) return;
        var at = t[1 + k];
        if (at >= now.min && at <= now.min + 180) out.push({ r: p.r, head: p.h, at: at, p: pi });
      });
    });
    out.sort(function (a, b) { return a.at - b.at; });
    return out.slice(0, limit || 6);
  }

  function nearStops(pt, maxM) {
    return B.stops.map(function (s, i) { return { i: i, d: metres(pt, { lat: s[1], lng: s[2] }) }; })
      .filter(function (x) { return x.d <= maxM; }).sort(function (a, b) { return a.d - b.d; });
  }

  // Best bus for a journey: walk to a stop, wait, ride, walk on.
  // Walking to and from stops uses the real walking network (with hills and steps) when it's available.
  function walkMins(a, b) {
    var R = window.MMERouter, straight = metres(a, b);
    if (R && straight > 60) {
      var r = R.route(a, b, { avoidSteps: true });
      if (r) return { m: r.minutes, steps: !r.stepFree };
    }
    return { m: Math.ceil(straight * 1.3 / 70), steps: false };
  }
  function firstTrip(p, i, j, reach, now) {
    for (var t = 0; t < p.t.length; t++) {
      var trip = p.t[t];
      if (runs(trip[0], now) && trip[1 + i] >= reach) return trip;
    }
    return null;
  }
  function busOption(from, to, now) {
    if (!B) return null;
    now = now || monacoNow();
    var A = nearStops(from, 500), Z = nearStops(to, 500);
    if (!A.length || !Z.length) return null;
    var walkA = {}, walkZ = {};
    A.forEach(function (x) { walkA[x.i] = x.d; });
    Z.forEach(function (x) { walkZ[x.i] = x.d; });
    // 1. Rough pass with straight-line walking, keeping the best few stop pairs.
    var cands = [];
    B.patterns.forEach(function (p) {
      for (var i = 0; i < p.s.length - 1; i++) {
        if (walkA[p.s[i]] === undefined) continue;
        for (var j = i + 1; j < p.s.length; j++) {
          if (walkZ[p.s[j]] === undefined) continue;
          var wa = Math.ceil(walkA[p.s[i]] * 1.3 / 70), wz = Math.ceil(walkZ[p.s[j]] * 1.3 / 70);
          var trip = firstTrip(p, i, j, now.min + wa, now);
          if (trip) cands.push({ p: p, i: i, j: j, rough: trip[1 + j] + wz });
        }
      }
    });
    cands.sort(function (x, y) { return x.rough - y.rough; });
    // One candidate per pair of stops, and per alighting stop at most two, so different stops get a look.
    var seenPair = {}, perStop = {};
    cands = cands.filter(function (c) {
      var k = c.p.s[c.i] + ">" + c.p.s[c.j], z = c.p.s[c.j];
      if (seenPair[k] || (perStop[z] || 0) >= 2) return false;
      seenPair[k] = 1; perStop[z] = (perStop[z] || 0) + 1; return true;
    });
    // 2. Check the best candidates with real walking times (hills and steps count).
    var cache = {}, best = null;
    function walk(key, a, b) { if (!cache[key]) cache[key] = walkMins(a, b); return cache[key]; }
    cands.slice(0, 20).forEach(function (c) {
      var sa = c.p.s[c.i], sz = c.p.s[c.j];
      var wa = walk("a" + sa, from, stopPt(sa)), wz = walk("z" + sz, stopPt(sz), to);
      var trip = firstTrip(c.p, c.i, c.j, now.min + wa.m, now);
      if (!trip) return;
      var arrive = trip[1 + c.j] + wz.m + (wz.steps || wa.steps ? 3 : 0);
      if (!best || arrive < best.arrive) best = { p: c.p, from: sa, to: sz, dep: trip[1 + c.i], ride: trip[1 + c.j] - trip[1 + c.i], walkTo: wa.m, walkFrom: wz.m, steps: wa.steps || wz.steps, arrive: arrive, wait: trip[1 + c.i] - now.min };
    });
    if (best) best.minutes = best.arrive - now.min;
    return best;
  }

  function badge(r) { var R = B.routes[r]; return '<span class="bus-badge" style="background:' + R.c + ";color:" + R.t + '">' + ui().esc(R.n) + "</span>"; }
  function inMins(at, now) { var m = at - now.min; return m <= 0 ? t("now") : t("in {n} min", { n: m }); }

  // ---------- Screens ----------
  var LINE_ORDER = function () { return B.routes.map(function (r, i) { return i; }); };

  // ---------- Trains (SNCF timetable, saved on the phone) ----------
  var TR = window.MMETrains;
  function trDay(ymd) {   // days since the timetable starts
    var a = new Date(TR.start + "T12:00:00Z"), b = new Date(ymd.slice(0, 4) + "-" + ymd.slice(4, 6) + "-" + ymd.slice(6, 8) + "T12:00:00Z");
    return Math.round((b - a) / 864e5);
  }
  function trRuns(svc, day) { if (day < 0 || day >= TR.days) return false; var h = TR.svc[svc]; var byte = parseInt(h.substr((day >> 3) * 2, 2), 16); return !!(byte >> (day & 7) & 1); }
  // Every departure in the next ~26 hours that matches pick(o) -> time; returns [{o, at (minutes from today's midnight)}], soonest first.
  function trNext(pick, now) {
    var day = trDay(now.ymd), out = [];
    if (!TR || day >= TR.days) return null;
    TR.dep.forEach(function (o) {
      var tm = pick(o); if (tm == null || tm < 0) return;
      for (var dd = -1; dd <= 1; dd++) {
        if (!trRuns(o[4], day + dd)) continue;
        var at = tm + dd * 1440;
        if (at >= now.min - 1 && at < now.min + 1560) out.push({ o: o, at: at, svcDay: dd });
      }
    });
    out.sort(function (a, b) { return a.at - b.at; });
    return out;
  }
  function trStationIdx(name) { return TR.places.indexOf(name); }
  function trBoard(fromName, west, now) {
    var esc = ui().esc, si = trStationIdx(fromName), K = TR.keys;
    var list = trNext(function (o) { return o[0] === si && o[2] === west ? o[1] : null; }, now);
    if (list === null) return '<p class="tr-none">' + tb("This timetable has expired. Check the SNCF Connect app.") + "</p>";
    var today = trDay(now.ymd), anyToday = TR.dep.some(function (o) { return o[0] === si && trRuns(o[4], today); });
    var noneNote = anyToday ? "" : '<p class="tr-none">' + tb("SNCF has no trains planned at this station today, which usually means engineering works or a strike. Check the SNCF Connect app for replacement buses.") + "</p>";
    // Last train of tonight's service (trains after midnight still count as tonight).
    var tonight = list.filter(function (x) { return x.at < now.min + (now.min < 240 ? 300 : 1440 + 240 - now.min); });
    var last = tonight.length ? tonight[tonight.length - 1] : null;
    var rows = list.slice(0, 5).map(function (x) {
      var o = x.o, inMin = x.at - now.min;
      var arr = west ? [o[5][0] >= 0 ? tb("Nice-Ville {t}", { t: hhmm(o[5][0]) }) : "", o[5][1] >= 0 ? tb("Nice Saint-Augustin (airport) {t}", { t: hhmm(o[5][1]) }) : ""].filter(Boolean).join(" · ")
                     : (o[5][2] > o[1] ? tb("Menton {t}", { t: hhmm(o[5][2]) }) : o[5][7] > o[1] ? tb("Menton-Garavan {t}", { t: hhmm(o[5][7]) }) : "");
      return '<li><b class="tr-time">' + hhmm(x.at) + '</b><span class="tr-to">' + (tb("to {place}", { place: TR.places[o[3]] })) + (arr ? "<small>" + arr + "</small>" : "") + "</span>" +
        '<span class="tr-in">' + (inMin <= 0 ? tb("now") : inMin < 60 ? tb("in {n} min", { n: inMin }) : x.at >= 1440 + 240 || (now.min >= 240 && x.at >= 1440 && x.at - now.min > 300) ? tb("tomorrow") : "") + "</span></li>";
    }).join("");
    return noneNote + (rows ? '<ul class="tr-board">' + rows + "</ul>" : '<p class="tr-none">' + tb("No more trains today.") + "</p>") +
      (last ? '<p class="tr-last">' + tb("**Last train tonight:** {t} to {place}", { t: hhmm(last.at), place: TR.places[last.o[3]] }) + "</p>" : '<p class="tr-last">' + tb("**No more trains tonight.** The times above are tomorrow’s.") + "</p>");
  }
  // Best train for a journey along the coast: walk to one of our four stations, ride, walk on.
  var TR_ST = { "Monaco-Monte-Carlo": [43.73886, 7.41956, "Monaco Monte-Carlo station"], "Cap-d'Ail": [43.7206, 7.39438, "Cap d’Ail station"], "Roquebrune-Cap-Martin": [43.76062, 7.45734, "Roquebrune-Cap-Martin station"], "Carnoles": [43.76204, 7.48143, "Carnolès station"], "Menton": [43.774703, 7.4931157, "Menton station"], "Menton Garavan": [43.7852801, 7.517236, "Menton-Garavan station"], "Èze": [43.7222004, 7.3568809, "Èze-sur-Mer station"] };
  function trainOption(from, to, now) {
    if (!TR || !TR.dep) return null;
    now = now || monacoNow();
    var st = TR.home.map(function (i) { var n = TR.places[i], c = TR_ST[n]; return c ? { i: i, pt: { lat: c[0], lng: c[1] }, label: c[2], k: TR.keys.indexOf(i) } : null; }).filter(Boolean);
    var cands = [];
    st.forEach(function (a) {
      var da = metres(from, a.pt); if (da > 1800) return;
      st.forEach(function (b) {
        if (a === b || b.k < 0) return;
        var db = metres(b.pt, to); if (db > 1800) return;
        cands.push({ a: a, b: b, rough: Math.ceil(da * 1.3 / 70) + Math.ceil(db * 1.3 / 70) });
      });
    });
    if (!cands.length) return null;
    cands.sort(function (x, y) { return x.rough - y.rough; });
    var best = null, cache = {};
    function walk(key, a, b) { if (!cache[key]) cache[key] = walkMins(a, b); return cache[key]; }
    cands.slice(0, 4).forEach(function (c) {
      var wa = walk("a" + c.a.i, from, c.a.pt), wz = walk("z" + c.b.i, c.b.pt, to);
      var ready = now.min + wa.m + 3;   // a few minutes to get to the platform
      var list = trNext(function (o) { return o[0] === c.a.i && o[5][c.b.k] > o[1] ? o[1] : null; }, now);
      if (!list) return;
      var ok = list.filter(function (y) { return y.at >= ready; }), x = ok[0];
      if (!x) return;
      // A train you might just catch if you walk quickly, and the one after the suggested train.
      var rush = list.filter(function (y) { return y.at < ready && y.at >= now.min + Math.ceil(wa.m * 0.7) + 1; }).pop();
      var ride = x.o[5][c.b.k] - x.o[1], arrive = x.at + ride + 2 + wz.m;
      if (!best || arrive < best.arrive) best = { from: c.a.label, to: c.b.label, fromPt: c.a.pt, toPt: c.b.pt, dep: x.at, ride: ride, walkTo: wa.m, walkFrom: wz.m, wait: x.at - now.min, arrive: arrive,
        hurry: rush ? rush.at : null, after: ok[1] ? ok[1].at : null };
    });
    if (best) best.minutes = best.arrive - now.min;
    return best;
  }

  // ---------- Get me home: every train (and the regional bus) home from here, with the time to leave ----------
  // dest: { lat, lng, st? } where st names a station to ride to (e.g. "Nice-Ville" for people staying in Nice).
  // Returns { trains: [{ leave, dep, arr, home, fromSt, toSt, walkTo, walkFrom }], last, bus, walkHome, now }.
  var TR_EXTRA = { "Nice-Ville": [43.70455, 7.26193, "Nice-Ville station"], "Nice Saint-Augustin": [43.67289, 7.21343, "Nice Saint-Augustin station"] };
  function stationPt(name) { var c = TR_ST[name] || TR_EXTRA[name]; return c ? { lat: c[0], lng: c[1], label: c[2] } : null; }
  function tonight(from, dest, now) {
    now = now || monacoNow();
    var out = { now: now, trains: [], last: null, bus: null, walkHome: null };
    if (!dest.st && metres(from, dest) < 2500) { out.walkHome = walkMins(from, dest); }
    if (!TR || !TR.dep) return out;
    var board = TR.home.map(function (i) { var p = stationPt(TR.places[i]); return p ? { i: i, pt: p, d: metres(from, p) } : null; })
      .filter(function (s) { return s && s.d <= 1800; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 2);
    var alight = dest.st ? [{ k: TR.places.indexOf(dest.st), pt: stationPt(dest.st), d: 0 }]
      : TR.keys.map(function (k) { var p = stationPt(TR.places[k]); return p ? { k: k, pt: p, d: metres(p, dest) } : null; })
        .filter(function (s) { return s && s.d <= 1800; }).sort(function (a, b) { return a.d - b.d; }).slice(0, 2);
    var end = now.min < 240 ? 300 : 1440 + 240;   // "tonight" runs until 4am
    var day0 = trDay(now.ymd);
    out.noneToday = !TR.dep.some(function (o) { return trRuns(o[4], day0); });   // engineering works or a strike
    var seen = {}, all = [];
    board.forEach(function (a) {
      var wa = walkMins(from, a.pt).m;
      alight.forEach(function (b) {
        if (b.k < 0 || b.k === a.i) return;
        var wz = dest.st ? 0 : walkMins(b.pt, dest).m;
        var list = trNext(function (o) { return o[0] === a.i && o[5][b.k] > o[1] ? o[1] : null; }, now) || [];
        list.forEach(function (x) {
          if (x.at >= end) return;
          var key = x.at + ">" + x.o[3] + ">" + a.i;
          var leave = x.at - wa - 3, arr = x.at + (x.o[5][b.k] - x.o[1]);
          if (seen[key] && seen[key].arr + seen[key].walkFrom <= arr + wz) return;
          var row = { leave: leave, dep: x.at, arr: arr, home: arr + wz, fromSt: a.pt.label, fromPt: a.pt, toSt: b.pt.label, toward: TR.places[x.o[3]], walkTo: wa, walkFrom: wz };
          seen[key] = row; all.push(row);
        });
      });
    });
    // One row per train (the best station pair), soonest first.
    var uniq = {}; all.forEach(function (r) { var k = r.dep + ">" + r.toward + ">" + r.fromSt; if (!uniq[k] || r.home < uniq[k].home) uniq[k] = r; });
    all = Object.keys(uniq).map(function (k) { return uniq[k]; }).sort(function (a, b) { return a.leave - b.leave || a.home - b.home; });
    out.last = all.length ? all.reduce(function (m, r) { return r.dep > m.dep ? r : m; }, all[0]) : null;
    out.trains = all.filter(function (r) { return r.leave >= now.min - 1; });
    if (!dest.st && CB) {
      var cb = coastOption(from, dest, now);
      if (cb && !cb.generic) {
        var L0 = cb.legs[0], times = [];
        if (cb.legs.length === 1) CB.pats.forEach(function (p) {   // every bus on this line between these stops today, for the last one
          var ia = -1, iz = -1;
          p[2].forEach(function (si, k) { if (ia < 0 && CB.stops[si][0] === L0.from) ia = k; else if (ia >= 0 && iz < 0 && CB.stops[si][0] === L0.to) iz = k; });
          if (ia < 0 || iz < 0 || p[0] !== L0.r) return;
          p[4].forEach(function (tr) { if (cbRuns(tr[0], now)) times.push(tr[1] + p[3][ia]); });
        });
        out.bus = { L: L0, legs: cb.legs, dep: cb.dep, leave: cb.dep - cb.walkTo - 1, walkTo: cb.walkTo, arrive: cb.arrive, after: cb.after,
          last: times.length ? Math.max.apply(null, times) : null };
      }
    }
    return out;
  }

  // When there's no train left tonight on a journey trains normally serve: the last one that left, and tomorrow's first.
  function trainsGone(from, to, now) {
    if (!TR || !TR.dep) return null;
    now = now || monacoNow();
    var st = TR.home.map(function (i) { var n = TR.places[i], c = TR_ST[n]; return c ? { i: i, pt: { lat: c[0], lng: c[1] }, label: c[2], k: TR.keys.indexOf(i) } : null; }).filter(Boolean);
    var a = st.filter(function (s) { return metres(from, s.pt) <= 1800; }).sort(function (x, y) { return metres(from, x.pt) - metres(from, y.pt); })[0];
    var b = st.filter(function (s) { return s !== a && s.k >= 0 && metres(s.pt, to) <= 1800; }).sort(function (x, y) { return metres(x.pt, to) - metres(y.pt, to); })[0];
    if (!a || !b) return null;
    var day = trDay(now.ymd), last = null, first = null;
    // "Tonight" ends at 4am: before then, yesterday's late trains count.
    var base = now.min < 240 ? day - 1 : day, nowAbs = now.min < 240 ? now.min + 1440 : now.min;
    TR.dep.forEach(function (o) {
      if (o[0] !== a.i || !(o[5][b.k] > o[1])) return;
      var m = o[1] < 240 ? o[1] + 1440 : o[1];          // after midnight belongs to the evening before
      if (trRuns(o[4], o[1] < 240 ? base + 1 : base) && m <= nowAbs && (last === null || m > last)) last = m;
      if (o[1] >= 240 && trRuns(o[4], base + 1) && (first === null || o[1] < first)) first = o[1];
    });
    var later = TR.dep.some(function (o) { var m = o[1] < 240 ? o[1] + 1440 : o[1]; return o[0] === a.i && o[5][b.k] > o[1] && m > nowAbs && trRuns(o[4], o[1] < 240 ? base + 1 : base); });
    if (later) return null;
    if (last === null) {   // nothing at all today on this line: works or a strike
      var any = TR.dep.some(function (o) { return trRuns(o[4], base); });
      if (any) return null;
      return { from: a.label, to: b.label, last: null, first: first, noneToday: true };
    }
    return { from: a.label, to: b.label, last: last % 1440, first: first };
  }

  // Regional buses (coastbus.js): ZOU! along the coast and up to La Turbie and Èze, and Zest around Menton,
  // Roquebrune, Beausoleil and up to the villages. Finds the best journey with one bus, or two with a change.
  var CB = window.MMECoast, CBX = null;
  function cbRuns(si, now) {
    var c = CB.svc[si];
    if (c[4].indexOf(now.ymd) >= 0) return false;
    if (c[3].indexOf(now.ymd) >= 0) return true;
    if (c[0].charAt(now.wd) !== "1") return false;
    if (now.ymd > CB.valid[1]) return true;
    return (!c[1] || now.ymd >= c[1]) && (!c[2] || now.ymd <= c[2]);
  }
  function cbIndex() {
    if (CBX) return CBX;
    var at = CB.stops.map(function () { return []; }), nb = CB.stops.map(function () { return []; });
    CB.pats.forEach(function (p, pi) { p[2].forEach(function (si, k) { at[si].push([pi, k]); }); });
    // Stops close enough to change buses on foot (same stop, across the road, round the corner).
    var S = CB.stops;
    for (var a = 0; a < S.length; a++) for (var b = a; b < S.length; b++) {
      if (Math.abs(S[a][1] - S[b][1]) > 0.003 || Math.abs(S[a][2] - S[b][2]) > 0.004) continue;
      var d = metres({ lat: S[a][1], lng: S[a][2] }, { lat: S[b][1], lng: S[b][2] });
      if (d <= 220) { var w = Math.ceil(d * 1.3 / 70); nb[a].push([b, w]); if (a !== b) nb[b].push([a, w]); }
    }
    CBX = { at: at, nb: nb };
    return CBX;
  }
  // First bus of pattern p leaving position k at or after "ready" (and within the next "within" minutes).
  function cbFirst(p, k, ready, within, now) {
    var off = p[3][k], T = p[4];
    for (var i = 0; i < T.length; i++) {
      var dep = T[i][1] + off;
      if (dep < ready) continue;
      if (dep > ready + within) return null;
      if (cbRuns(T[i][0], now)) return T[i][1];
    }
    return null;
  }
  // Stops within reach of a point. At the start we look a little wider (a longer walk to a better bus is fine);
  // at the end we want a stop close to where you're going, and only look further if there isn't one.
  function cbNear(pt, tiers, ok) {
    var X = cbIndex();
    ok = ok || function (i) { return X.at[i].length > 0; };   // by default, only stops the timetable uses
    var all = [];
    CB.stops.forEach(function (s, i) { if (ok(i)) all.push({ i: i, d: metres(pt, { lat: s[1], lng: s[2] }) }); });
    var close = [];
    for (var k = 0; k < tiers.length && !close.length; k++) close = all.filter(function (x) { return x.d <= tiers[k]; });
    var m = {}; close.forEach(function (x) { m[x.i] = Math.ceil(x.d * 1.3 / 70); });
    return m;
  }
  function cbLeg(p, s, i, j) {
    var st = CB.stops, a = st[p[2][i]], z = st[p[2][j]];
    return { r: p[0], dest: p[1], net: CB.routes[p[0]] ? CB.routes[p[0]].n : "", c: CB.routes[p[0]] ? CB.routes[p[0]].c : "#E47F0B",
      from: a[0], to: z[0], fromPt: { lat: a[1], lng: a[2] }, toPt: { lat: z[1], lng: z[2] }, dep: s + p[3][i], arr: s + p[3][j] };
  }
  // Monaco's own city buses (CAM, bus.js) can be the first or last leg of a regional journey,
  // e.g. city bus up to Jardin Exotique, then Zest 11 to La Turbie. Stops close enough to change on foot:
  var CBM = null;
  function cbCam() {
    if (CBM && CBM.B === B) return CBM;
    var camToCb = B.stops.map(function () { return []; }), cbToCam = CB.stops.map(function () { return []; }), camAt = B.stops.map(function () { return []; });
    B.patterns.forEach(function (p, pi) { p.s.forEach(function (si, k) { camAt[si].push([pi, k]); }); });
    var X = cbIndex();
    B.stops.forEach(function (bs, bi) {
      CB.stops.forEach(function (cs, ci) {
        if (!X.at[ci].length || Math.abs(bs[1] - cs[1]) > 0.003 || Math.abs(bs[2] - cs[2]) > 0.004) return;
        var d = metres({ lat: bs[1], lng: bs[2] }, { lat: cs[1], lng: cs[2] });
        if (d <= 250) { var w = Math.ceil(d * 1.3 / 70); camToCb[bi].push([ci, w]); cbToCam[ci].push([bi, w]); }
      });
    });
    CBM = { B: B, camToCb: camToCb, cbToCam: cbToCam, camAt: camAt };
    return CBM;
  }
  function camLeg(p, trip, i, j) {
    var R = B.routes[p.r] || {}, a = B.stops[p.s[i]], z = B.stops[p.s[j]];
    return { r: R.n || "", dest: p.h || "", net: "", c: R.c || "#C4362C", tc: R.t || "#fff", from: a[0], to: z[0],
      fromPt: { lat: a[1], lng: a[2] }, toPt: { lat: z[1], lng: z[2] }, dep: trip[1 + i], arr: trip[1 + j] };
  }
  function camFirst(p, k, ready, within, now) {
    for (var t = 0; t < p.t.length; t++) {
      var trip = p.t[t], d = trip[1 + k];
      if (d < ready || d > ready + within) continue;
      if (runs(trip[0], now)) return trip;
    }
    return null;
  }

  function coastOption(from, to, now) {
    if (!CB) return null;
    now = now || monacoNow();
    var X = cbIndex(), A = cbNear(from, [1300, 2200]), Z = cbNear(to, [700, 1300, 2200]), best = null, bestOne = null, anyLine = null;
    var zPos = {};   // pattern -> positions that are near the destination
    Object.keys(Z).forEach(function (zi) { X.at[zi].forEach(function (pk) { (zPos[pk[0]] = zPos[pk[0]] || []).push(pk[1]); }); });
    function consider(legs, walkTo, walkFrom) {
      var c = { legs: legs, walkTo: walkTo, walkFrom: walkFrom, dep: legs[0].dep, arrive: legs[legs.length - 1].arr + walkFrom };
      // Rank by arrival time, counting long walks (often uphill here) as worse than the minutes suggest.
      c.score = c.arrive + Math.max(0, walkTo - 8) * 0.7 + Math.max(0, walkFrom - 8) * 0.7;
      all.push(c);
    }
    var all = [];
    Object.keys(A).forEach(function (ai) {
      var wA = A[ai];
      X.at[ai].forEach(function (pk) {
        var p = CB.pats[pk[0]], i = pk[1];
        if (i === p[2].length - 1) return;
        if (zPos[pk[0]]) zPos[pk[0]].forEach(function (j) { if (j > i && !(p[2][j] in A)) anyLine = anyLine || { p: p, i: i, j: j, wA: wA, wZ: Z[p[2][j]] }; });
        var s = cbFirst(p, i, now.min + wA + 1, 150, now);
        if (s === null) return;
        // One bus all the way.
        (zPos[pk[0]] || []).forEach(function (j) { if (j > i && !(p[2][j] in A)) consider([cbLeg(p, s, i, j)], wA, Z[p[2][j]]); });
        // Or change once.
        for (var k = i + 1; k < p[2].length; k++) {
          var x = p[2][k], t1 = s + p[3][k];
          if (x in Z) break;
          X.nb[x].forEach(function (yw) {
            X.at[yw[0]].forEach(function (qm) {
              var q = CB.pats[qm[0]], m = qm[1];
              if (q[0] === p[0] || !zPos[qm[0]]) return;
              var s2 = cbFirst(q, m, t1 + yw[1] + 2, 150, now);
              if (s2 === null) return;
              zPos[qm[0]].forEach(function (j2) { if (j2 > m) consider([cbLeg(p, s, i, k), cbLeg(q, s2, m, j2)], wA, Z[q[2][j2]]); });
            });
          });
        }
      });
    });
    // Monaco city bus first, then a regional bus; or a regional bus, then a Monaco city bus.
    if (B && B.patterns) {
      var M = cbCam(), camA = {}, camZ = {};
      nearStops(from, 600).forEach(function (x) { camA[x.i] = Math.ceil(x.d * 1.3 / 70); });
      nearStops(to, 600).forEach(function (x) { camZ[x.i] = Math.ceil(x.d * 1.3 / 70); });
      B.patterns.forEach(function (p) {
        for (var i = 0; i < p.s.length - 1; i++) {
          var wa = camA[p.s[i]];
          if (wa == null) continue;
          var trip = camFirst(p, i, now.min + wa + 1, 120, now);
          if (!trip) continue;
          for (var k = i + 1; k < p.s.length; k++) {
            if (camZ[p.s[k]] != null) break;   // a city bus alone gets you there: that's the Monaco bus card's job
            var t1 = trip[1 + k];
            M.camToCb[p.s[k]].forEach(function (yw) {
              X.at[yw[0]].forEach(function (qm) {
                var q = CB.pats[qm[0]], m = qm[1];
                if (!zPos[qm[0]]) return;
                var s2 = cbFirst(q, m, t1 + yw[1] + 2, 150, now);
                if (s2 === null) return;
                zPos[qm[0]].forEach(function (j2) { if (j2 > m) consider([camLeg(p, trip, i, k), cbLeg(q, s2, m, j2)], wa, Z[q[2][j2]]); });
              });
            });
          }
        }
      });
      Object.keys(A).forEach(function (ai) {
        var wA = A[ai];
        X.at[ai].forEach(function (pk) {
          var p = CB.pats[pk[0]], i = pk[1];
          if (i === p[2].length - 1) return;
          var s = cbFirst(p, i, now.min + wA + 1, 150, now);
          if (s === null) return;
          for (var k = i + 1; k < p[2].length; k++) {
            var x = p[2][k], t1 = s + p[3][k];
            if (x in Z) break;
            M.cbToCam[x].forEach(function (bw) {
              M.camAt[bw[0]].forEach(function (qm) {
                var q = B.patterns[qm[0]], m = qm[1];
                for (var j = m + 1; j < q.s.length; j++) {
                  if (camZ[q.s[j]] == null) continue;
                  var trip2 = camFirst(q, m, t1 + bw[1] + 2, 60, now);
                  if (trip2) consider([cbLeg(p, s, i, k), camLeg(q, trip2, m, j)], wA, camZ[q.s[j]]);
                }
              });
            });
          }
        });
      });
    }
    // Prefer one bus unless changing saves a good 10 minutes.
    // Check the most promising journeys with real walking times: straight lines badly underestimate
    // the hills here (Èze-sur-Mer station to Èze village is over an hour on foot).
    all.sort(function (x, y) { return x.score - y.score; });
    var seen = {}, wcache = {}, picked = 0;
    function realWalk(a, b) { var k = a.lat.toFixed(5) + "," + a.lng.toFixed(5) + ">" + b.lat.toFixed(5) + "," + b.lng.toFixed(5); if (!wcache[k]) wcache[k] = walkMins(a, b); return wcache[k]; }
    all.forEach(function (c) {
      if (picked >= 30) return;
      var L0 = c.legs[0], Ln = c.legs[c.legs.length - 1], key = Ln.to + ">" + c.legs.map(function (L) { return L.r; }).join("+");
      if (seen[key]) return;
      seen[key] = 1; picked++;
      var wa = realWalk(from, L0.fromPt), wz = realWalk(Ln.toPt, to);
      if (now.min + wa.m + 1 > c.dep) return;   // can't reach the stop in time
      c.walkTo = wa.m; c.walkFrom = wz.m; c.arrive = Ln.arr + wz.m + (wa.steps || wz.steps ? 2 : 0);
      c.score = c.arrive + Math.max(0, c.walkTo - 8) * 0.7 + Math.max(0, c.walkFrom - 8) * 0.7;
      if (c.legs.length === 1) { if (!bestOne || c.score < bestOne.score) bestOne = c; }
      else if (!best || c.score < best.score) best = c;
    });
    var pick = bestOne && (!best || bestOne.score <= best.score + 10) ? bestOne : best;
    if (pick) {
      pick.wait = pick.dep - now.min; pick.minutes = pick.arrive - now.min;
      var L0 = pick.legs[0]; pick.r = L0.r;
      if (pick.legs.length === 1) {   // the bus after, and one you might just catch if you walk quickly
        var times = [];
        CB.pats.forEach(function (p) {
          var ia = -1, iz = -1;
          p[2].forEach(function (si, k) { if (ia < 0 && CB.stops[si][0] === L0.from) ia = k; else if (ia >= 0 && iz < 0 && CB.stops[si][0] === L0.to) iz = k; });
          if (ia < 0 || iz < 0 || p[0] !== L0.r) return;
          p[4].forEach(function (tr) { if (cbRuns(tr[0], now)) times.push(tr[1] + p[3][ia]); });
        });
        times.sort(function (a, b) { return a - b; });
        var soon = now.min + Math.ceil(pick.walkTo * 0.7) + 1;
        pick.hurry = times.filter(function (m) { return m < L0.dep && m >= soon; }).pop() || null;
        pick.after = times.filter(function (m) { return m > L0.dep; })[0] || null;
      }
      return pick;
    }
    if (anyLine) {   // the right bus exists, but not in the next couple of hours
      var g = cbLeg(anyLine.p, 0, anyLine.i, anyLine.j);
      // What the timetable says for this line between these two stops: a bus later tonight, or none until tomorrow.
      var tom = (function () { var d = new Date(Date.UTC(+now.ymd.slice(0, 4), +now.ymd.slice(4, 6) - 1, +now.ymd.slice(6, 8) + 1)); return { ymd: d.toISOString().slice(0, 10).replace(/-/g, ""), wd: (now.wd + 1) % 7, min: 0 }; })();
      var today = [], tomorrow = [];
      CB.pats.forEach(function (p) {
        if (p[0] !== g.r) return;
        var ia = -1, iz = -1;
        p[2].forEach(function (si, k) { if (ia < 0 && CB.stops[si][0] === g.from) ia = k; else if (ia >= 0 && iz < 0 && CB.stops[si][0] === g.to) iz = k; });
        if (ia < 0 || iz < 0) return;
        p[4].forEach(function (tr) { var m = tr[1] + p[3][ia]; if (cbRuns(tr[0], now)) today.push(m); if (cbRuns(tr[0], tom)) tomorrow.push(m); });
      });
      var later = today.filter(function (m) { return m > now.min; }).sort(function (a, b) { return a - b; })[0];
      var past = today.filter(function (m) { return m <= now.min; }).sort(function (a, b) { return b - a; })[0];
      var first = tomorrow.filter(function (m) { return m >= 240; }).sort(function (a, b) { return a - b; })[0];
      return { generic: true, r: g.r, legs: [g], walkTo: anyLine.wA, walkFrom: anyLine.wZ,
        known: today.length > 0 || tomorrow.length > 0, later: later != null ? later : null, last: past != null ? past : null, first: first != null ? first : null };
    }
    return null;
  }

  // Live coastal buses (600/601) from /api/zou?coast=1: the published timetable is missing most buses
  // towards Nice, so for that direction the planner asks for the buses actually on the road.
  var cbLive = { at: 0, data: null, wait: [] };
  function coastLive(from, to, done) {
    if (!CB || !CB.zid || typeof fetch !== "function") return done(null);
    var go = function (d) {
      if (!d || !d.u) return done(null);
      var zset = {}; Object.keys(CB.zid).forEach(function (k) { zset[CB.zid[k]] = 1; });
      var isZ = function (i) { return !!zset[i]; };
      var A = cbNear(from, [800, 1300], isZ), Z = cbNear(to, [800, 1300, 2200], isZ);
      var trips = {}, nowS = Date.now() / 1000, best = null;
      d.u.forEach(function (u) { var si = CB.zid[u[1]]; if (si == null) return; (trips[u[0]] = trips[u[0]] || { r: u[3], s: [] }).s.push([si, u[2]]); });
      Object.keys(trips).forEach(function (k) {
        var tr = trips[k], s = tr.s.sort(function (x, y) { return x[1] - y[1]; }), board = null;
        s.forEach(function (x) {
          var mins = Math.round((x[1] - nowS) / 60);
          if (!board) { if (A[x[0]] != null && mins >= A[x[0]] + 1 && Z[x[0]] == null) board = { i: x[0], m: mins, w: A[x[0]] }; return; }
          if (Z[x[0]] != null && A[x[0]] == null) {
            var arrive = mins + Z[x[0]];
            if (!best || arrive < best.minutes) best = { r: (tr.r || "ZOP:600").replace("ZOP:", ""), a: board.i, z: x[0], wait: board.m, ride: mins - board.m, walkTo: board.w, walkFrom: Z[x[0]], minutes: arrive };
          }
        });
      });
      if (best) {
        var sa = CB.stops[best.a], sz = CB.stops[best.z];
        best.from = sa[0]; best.to = sz[0]; best.fromPt = { lat: sa[1], lng: sa[2] }; best.toPt = { lat: sz[1], lng: sz[2] };
        best.dep = monacoNow().min + best.wait;
      }
      done(best);
    };
    if (cbLive.data && Date.now() - cbLive.at < 30000) return go(cbLive.data);
    cbLive.wait.push(go);
    if (cbLive.wait.length > 1) return;
    var finish = function (d) { cbLive.data = d; cbLive.at = Date.now(); var w = cbLive.wait; cbLive.wait = []; w.forEach(function (f) { f(d); }); };
    fetch("/api/zou?coast=1").then(function (r) { return r.ok ? r.json() : null; }).then(finish, function () { finish(null); });
  }

  // Trains from Nice airport (Nice Saint-Augustin) to Monaco, for the airport page.
  function trFromAirport(now) {
    var esc = ui().esc, mon = trStationIdx("Monaco-Monte-Carlo");
    var list = trNext(function (o) { return o[0] === mon && o[2] === 0 && o[5][1] >= 0 && o[5][1] < o[1] ? o[5][1] : null; }, now);
    if (!list) return "";
    var tonight = list.filter(function (x) { return x.at < now.min + (now.min < 240 ? 300 : 1440 + 240 - now.min); });
    var last = tonight.length ? tonight[tonight.length - 1] : null;
    return '<div class="tr-trains"><h3>' + tb("Next trains from Nice Saint-Augustin to Monaco") + '</h3><ul class="tr-board">' + list.slice(0, 4).map(function (x) {
      return '<li><b class="tr-time">' + hhmm(x.at) + '</b><span class="tr-to">' + (tb("Monaco-Monte-Carlo {t}", { t: hhmm(x.at - x.o[5][1] + x.o[1]) })) + "</span>" +
        '<span class="tr-in">' + (x.at - now.min < 60 ? tb("in {n} min", { n: Math.max(0, x.at - now.min) }) : x.at - now.min > 300 && x.at >= 1440 ? tb("tomorrow") : "") + "</span></li>";
    }).join("") + "</ul>" + (last ? '<p class="tr-last">' + tb("**Last train tonight:** {t} to {place}", { t: hhmm(last.at), place: "Monaco-Monte-Carlo" }) + "</p>" : "") +
      '<p class="tr-note">' + tb("Planned SNCF timetable. Check the SNCF Connect app for delays.") + "</p></div>";
  }
  function trainsCard() {
    if (!TR) return "";
    var st = [["Monaco-Monte-Carlo", "Monaco"], ["Cap-d'Ail", "Cap d’Ail"], ["Roquebrune-Cap-Martin", "Roquebrune"], ["Carnoles", "Carnolès"], ["Menton", "Menton"], ["Menton Garavan", "Menton-Garavan"], ["Èze", "Èze-sur-Mer"]];
    return '<section class="tr-trains tr-sec" id="tr-trains"><h2 class="tr-sec-h">' + tb("Trains") + "</h2>" +
      '<div class="ess-chips" role="group" aria-label="' + tb("Station") + '">' + st.map(function (x, i) { return '<button type="button" class="chip' + (i ? "" : " on") + '" data-st="' + x[0] + '">' + tb(x[1]) + "</button>"; }).join("") + "</div>" +
      '<div class="tr-dir" role="group"><button type="button" class="chip on" data-w="1">' + tb("Towards Nice") + '</button><button type="button" class="chip" data-w="0">' + tb("Towards Menton and Italy") + "</button></div>" +
      '<div id="tr-board"></div><p class="tr-note">' + tb("Planned SNCF timetable, saved on your phone. Check the SNCF Connect app for delays and platforms.") + "</p></section>";
  }
  function mountTrains(root) {
    var box = root.querySelector("#tr-trains"); if (!box) return;
    var st = "Monaco-Monte-Carlo", w = 1;
    function draw() { var b = root.querySelector("#tr-board"); if (b) b.innerHTML = trBoard(st, w, monacoNow()); }
    box.addEventListener("click", function (e) {
      var b = e.target.closest("[data-st],[data-w]"); if (!b) return;
      if (b.dataset.st) { st = b.dataset.st; box.querySelectorAll("[data-st]").forEach(function (x) { x.classList.toggle("on", x === b); }); }
      else { w = +b.dataset.w; box.querySelectorAll("[data-w]").forEach(function (x) { x.classList.toggle("on", x === b); }); }
      draw();
    });
    draw();
    var tick = setInterval(function () { if (!document.body.contains(box)) { clearInterval(tick); return; } draw(); }, 30000);
  }

  // Sightseeing: the little tourist train from the Rock, and the hop-on hop-off bus (checked Oct 2026, visitmonaco.com / monacolegrandtour.com).
  var TRAIN_STOP = [43.73085, 7.425];
  function sightseeing(now) {
    var md = +String(now.ymd).slice(4, 8), on = md >= 201 && md <= 1115;
    return '<section class="tr-sec"><h2 class="tr-sec-h">' + tb("Sightseeing tours") + "</h2>" +
      '<div class="tr-card tr-train tr-sight"><strong>' + tb("The little tourist train (Monaco Tours)") + "</strong><span>" +
        tb("A 30 to 40 minute loop from the Rock: Place d’Armes, the harbour, the Grand Prix circuit and Casino Square, then back up past the Palace and the Cathedral. It leaves from opposite the Oceanographic Museum. €12, children aged 2 to 10 €6, cash or card.") + "</span>" +
        '<span class="tr-season' + (on ? "" : " off") + '">' + tb(on ? "Runs every day from February to mid-November, weather and events permitting." : "Not running now: the little train is off for the winter and starts again in February.") + "</span>" +
        '<span class="tr-small">' + tb("Wheelchair access depends on works, so call first: +377 92 05 64 38.") + "</span>" +
        '<div class="tr-acts"><button type="button" class="btn-small" data-tr-go="' + TRAIN_STOP.join(",") + '" data-label="' + ui().esc(t("The little tourist train (Monaco Tours)")) + '">' + tb("Take me there") + "</button></div></div>" +
      '<div class="tr-card tr-train tr-sight"><strong>' + tb("Monaco Le Grand Tour (hop-on, hop-off bus)") + "</strong><span>" +
        tb("An open-top bus with 12 stops, including the Rock, the Casino, the station, Fontvieille and the cruise terminal. A bus every 30 minutes from 10:00 to 17:30, and your ticket lasts all day. Wheelchair space, and room for 2 folded pushchairs. Tickets from the driver.") + "</span>" +
        '<span class="tr-small">' + tb("Closed on National Day (19 November).") + "</span>" +
        '<div class="tr-acts"><a class="btn-small" href="https://www.monacolegrandtour.com/en/" target="_blank" rel="noopener">' + tb("More information") + "</a></div></div>" +
      "</section>";
  }
  var transportScreen = {
    html: function () {
      var esc = ui().esc, now = monacoNow();
      return '<section class="page transport"><h1>' + tb("Getting around") + "</h1>" +
        '<a class="tr-card tr-airport tr-has-photo" href="#/airport"><img class="tr-photo" src="img/airport-t1.jpg" width="1200" height="675" loading="lazy" alt=""><strong>' + tb("From Nice airport") + "</strong><span>" + tb("Train, bus, taxi or helicopter, and how long each takes") + "</span></a>" +
        '<a class="tr-card tr-gethome" href="#/get-home"><strong>' + (window.MMEPro ? window.MMEPro.badge() : "") + tb("Get me home") + "</strong><span>" + tb("When to leave for your last train or bus tonight, counting down") + "</span></a>" +
        '<a class="tr-card tr-event" href="#/event-day"><strong>' + (window.MMEPro ? window.MMEPro.badge() : "") + tb("Event day") + "</strong><span>" + tb("What’s closed and when, and routes that plan round it") + "</span></a>" +
        '<a class="tr-card tr-cruise" href="#/cruise"><strong>' + tb("On a cruise?") + "</strong><span>" + tb("Set your all-aboard time and we’ll tell you when to head back.") + "</span></a>" +
        '<a class="tr-card tr-above" href="#/above"><strong>' + tb("Above Monaco") + "</strong><span>" + tb("La Turbie, Èze and the best viewpoints over Monaco, and how to get up there") + "</span></a>" +
        '<a class="tr-card tr-above" href="#/villages"><strong>' + tb("Villages above Menton") + "</strong><span>" + tb("Sainte-Agnès, Gorbio and Castellar, and the buses up from Menton") + "</span></a>" +
        '<a class="tr-card tr-bike tr-has-photo" href="#/bikes"><img class="tr-photo" src="img/monabike-station.jpg" width="1200" height="675" loading="lazy" alt=""><strong>' + tb("MonaBike electric bikes") + "</strong><span>" + tb("350 electric bikes at stations all over Monaco, from €1 a ride. They take the hills for you.") + "</span></a>" +
        '<a class="tr-card tr-taxi" href="#/taxis"><strong>' + tb("Taxis") + "</strong><span>" + tb("Numbers, ranks, fixed fares, and the border rule for the French towns next door") + "</span></a>" +
        trainsCard() +
        '<section class="tr-sec"><h2 class="tr-sec-h">' + tb("Buses along the coast") + "</h2>" +
        '<div class="tr-card tr-train tr-has-photo"><img class="tr-photo" style="object-position:center 20%" src="img/bus-600-port.jpg" width="1200" height="675" loading="lazy" alt="' + tb("A ZOU! 600 bus to Menton at the port stop on Boulevard Albert 1er") + '"><strong>' + tb("Bus 600: Nice, Monaco, Menton") + "</strong><span>" + tb("The coastal bus, about every 10 to 15 minutes (every 20 at weekends). It runs from Nice (Square Normandie-Niemen) through Villefranche, Beaulieu, Èze-sur-Mer and Cap d’Ail into Monaco, then on to Roquebrune and Menton. In Monaco it stops near the station (Sainte-Dévote), the Casino and Place des Moulins. €2.10 if you tap your card or phone on board, €2.50 in cash. Live times are in the ZOU! app. Night bus 601 runs Thursday to Saturday.") + " " + tb("It also stops at the port, on Boulevard Albert 1er.") + "</span></div>" +
        '<div class="tr-card tr-train"><strong>' + tb("Bus 80: Nice airport, Monaco, Menton") + "</strong><span>" + tb("The express airport bus, every 25 to 50 minutes from early morning to about 10pm, every day. About an hour from **Terminal 2** to Monaco, stopping at Place d’Armes, the tourist office, the Casino and Larvotto. €21.40 if bought in advance, €21.80 on board (tap your card).") + " " + tb("Travelling as a group of 3 to 9? A group ticket bought on board starts at €45.80 for everyone, which is much cheaper.") + '</span><a class="tr-more" href="#/airport/bus">' + tb("Next buses from the airport") + "</a></div>" +
        "</section>" +
        sightseeing(now) +
        '<section class="tr-sec"><h2 class="tr-sec-h">' + tb("Buses in Monaco") + "</h2>" +
        '<h3 class="tr-sub">' + tb("Next buses near you") + '</h3><div id="tr-near"><button type="button" class="btn btn-red" id="tr-find"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm-1-7h2v3.06A8 8 0 0 1 19.94 11H23v2h-3.06A8 8 0 0 1 13 19.94V23h-2v-3.06A8 8 0 0 1 4.06 13H1v-2h3.06A8 8 0 0 1 11 4.06zm1 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z"/></svg>' + tb("Show buses near me") + "</button></div>" +
        '<h3 class="tr-sub">' + tb("Monaco bus lines") + '</h3><p class="lede-dark">' + tb("Buses cover almost all of Monaco and climb the hills for you. Tickets cost a couple of euros and can be bought on board. Check the price on the day.") + "</p>" +
        '<ul class="lines">' + LINE_ORDER().map(function (i) {
          var r = B.routes[i];
          return '<li><a href="#/bus/' + i + '">' + badge(i) + "<span>" + esc(r.name) + "</span></a></li>";
        }).join("") + "</ul></section>" +
        '<p class="unchecked">' + (expired(now) ? tb("The bus timetable we have ran until {date}. Times shown are the usual pattern, so check at the stop.", { date: niceDate(B.valid[1]) })
          : tb("Timetable from the Compagnie des Autobus de Monaco, valid until {date}.", { date: niceDate(B.valid[1]) })) + "</p>" +
        "</section>";
    },
    mount: function (root) {
      var M = window.MMEMap, esc = ui().esc;
      mountTrains(root);
      root.addEventListener("click", function (e) {
        var b = e.target.closest("[data-tr-go]"); if (!b) return;
        var ll = b.dataset.trGo.split(",");
        window.MMEPlanner.state.to = { label: b.dataset.label, lat: +ll[0], lng: +ll[1], kind: "place" };
        window.MMEPlanner.state.from = null; window.MMEPlanner.state.arrival = null;
        location.hash = "#/plan";
      });
      root.querySelector("#tr-find").addEventListener("click", function () {
        var box = root.querySelector("#tr-near");
        box.innerHTML = '<p class="lede-dark">' + tb("Finding where you are…") + "</p>";
        M.startLocating(function (msg) { box.innerHTML = '<p class="loc-error">' + esc(msg) + "</p>"; });
        var done = false;
        var stop = M.onLocation(function (pos) {
          if (done) return; done = true; setTimeout(function () { stop(); }, 0);
          var stops = nearStops(pos, 700).slice(0, 3);
          if (!stops.length) { box.innerHTML = '<p class="summary">' + tb("There are no Monaco bus stops near you. When you’re in Monaco, this shows the next buses from the closest stops.") + "</p>"; return; }
          var now = monacoNow();
          box.innerHTML = stops.map(function (x) {
            var deps = departures(x.i, now, 4);
            return '<div class="stop-card"><p class="stop-name">' + esc(B.stops[x.i][0]) + " <small>" + tb("{n} m away", { n: Math.round(x.d / 10) * 10 }) + "</small></p>" +
              (deps.length ? '<ul class="deps">' + deps.map(function (d) { return "<li>" + badge(d.r) + "<span>" + tb("to {dest}", { dest: d.head }) + "</span><strong>" + hhmm(d.at) + "</strong><small>" + esc(inMins(d.at, now)) + "</small></li>"; }).join("") + "</ul>" : '<p class="lede-dark">' + tb("No more buses from here in the next 3 hours.") + "</p>") + "</div>";
          }).join("");
        });
      });
    }
  };

  function niceDate(ymd) {
    var loc = { en: "en-GB", zh: "zh-CN" }[window.MMEI18N.lang()] || window.MMEI18N.lang();
    try { return new Date(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)).toLocaleDateString(loc, { day: "numeric", month: "long" }); }
    catch (e) { return ymd.slice(6, 8) + "/" + ymd.slice(4, 6); }
  }

  var lineScreen = {
    html: function (id) {
      var r = B.routes[id], esc = ui().esc;
      if (!r) return '<section class="page"><h1>' + tb("Line not found") + "</h1></section>";
      var dirs = B.patterns.map(function (p, i) { return { p: p, i: i }; }).filter(function (x) { return x.p.r === +id; })
        .sort(function (a, b) { return b.p.t.length - a.p.t.length; });
      var seen = {}, main = [];
      dirs.forEach(function (x) { if (!seen[x.p.d]) { seen[x.p.d] = 1; main.push(x); } });
      var now = monacoNow();
      return '<section class="page line"><a class="back" href="#/transport"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg>' + tb("All lines") + "</a>" +
        "<h1>" + badge(+id) + " " + esc(r.name) + "</h1>" +
        '<div class="map line-map" id="line-map"></div>' +
        main.map(function (x) {
          return '<h2 class="area-h">' + tb("Towards {dest}", { dest: x.p.h }) + '</h2><ol class="line-stops">' + x.p.s.map(function (si, k) {
            if (k === x.p.s.length - 1) return "<li><span>" + esc(B.stops[si][0]) + "</span></li>";
            var next = x.p.t.filter(function (t) { return runs(t[0], now) && t[1 + k] >= now.min; }).slice(0, 2).map(function (t) { return hhmm(t[1 + k]); });
            return "<li><span>" + esc(B.stops[si][0]) + "</span><small>" + (next.length ? next.join(", ") : tb("No more today")) + "</small></li>";
          }).join("") + "</ol>";
        }).join("") + "</section>";
    },
    mount: function (root, id) {
      var M = window.MMEMap, r = B.routes[id];
      if (!r) return;
      var map = M.makeMap(root.querySelector("#line-map"), { zoom: 14 });
      var bounds = L.latLngBounds([]), shown = {};
      B.patterns.forEach(function (p) {
        if (p.r !== +id) return;
        var sh = B.shapes[p.sh];
        if (sh && sh.length && !shown[p.sh]) {
          shown[p.sh] = 1;
          var pts = []; for (var i = 0; i < sh.length; i += 2) pts.push([sh[i] / 1e6, sh[i + 1] / 1e6]);
          L.polyline(pts, { color: r.c, weight: 5, opacity: 0.85 }).addTo(map); pts.forEach(function (q) { bounds.extend(q); });
        }
        p.s.forEach(function (si) { var s = B.stops[si]; L.circleMarker([s[1], s[2]], { radius: 5, color: "#fff", weight: 2, fillColor: r.c, fillOpacity: 1 }).addTo(map).bindPopup(ui().esc(s[0])); bounds.extend([s[1], s[2]]); });
      });
      if (bounds.isValid()) map.fitBounds(bounds.pad(0.08));
      setTimeout(function () { map.invalidateSize(); }, 50);
    }
  };

  // ---------- From Nice airport ----------
  // ZOU! line 80, Nice Airport Terminal 2 to Monaco, timetable valid from 2 June 2026 (every day).
  var ZOU80_FROM_AIRPORT = ["08:30", "09:00", "09:35", "10:05", "10:35", "11:05", "11:35", "12:10", "12:50", "13:25", "14:00", "14:50", "15:15", "15:55", "16:35", "17:10", "18:00", "18:40", "19:25", "19:55", "20:30", "21:10", "22:00"];
  var airportScreen = {
    html: function () {
      var now = monacoNow();
      var next = ZOU80_FROM_AIRPORT.map(function (t) { var p = t.split(":"); return +p[0] * 60 + +p[1]; }).filter(function (m) { return m >= now.min; }).slice(0, 3);
      return '<section class="page airport"><a class="back" href="#/transport"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg>' + tb("Getting around") + "</a>" +
        '<img class="pg-photo" src="img/airport-t1.jpg" width="1200" height="675" alt="' + tb("Terminal 1 at Nice Côte d’Azur Airport") + '">' +
        "<h1>" + tb("From Nice airport to Monaco") + "</h1>" +
        '<p class="lede-dark">' + tb("Four ways in. Prices and times are from published timetables in autumn 2026, so check before you travel.") + "</p>" +
        '<ol class="ways">' +
        '<li class="way"><div class="way-top"><strong>' + tb("Train") + '</strong><span class="way-tag">' + tb("Cheapest") + "</span></div>" +
        '<img class="way-photo" src="img/airport-tram.jpg" width="1200" height="672" loading="lazy" alt="' + tb("The tram at Nice airport") + '">' +
        "<p>" + tb("Walk about 7 minutes from Terminal 1 to **Nice Saint-Augustin** station (from Terminal 2, take the free tram one stop). Trains to Monaco Monte-Carlo usually run every 15 minutes through the day and take about 35 minutes. A regional ticket costs a few euros. Evening and Sunday services can be thinner, so check the SNCF Connect app for live times.") + "</p>" +
        (TR ? trFromAirport(monacoNow()) : "") +
        '<img class="way-photo" src="img/nice-saint-augustin.jpg" width="1200" height="899" loading="lazy" alt="' + tb("The entrance to Nice Saint-Augustin station") + '">' +
        "<p>" + tb("The station entrance is up a flight of steps, but there’s a large lift just to the left of them. The walk from the airport is level, so the whole way is wheelchair-friendly.") + "</p>" +
        '<p class="way-tip">' + tb("At Monaco, the app picks the best station exit for where you’re staying. Tap “Just arrived?” on the home screen.") + "</p></li>" +
        '<li class="way" id="way-bus"><div class="way-top"><strong>' + tb("Bus: ZOU! line 80") + '</strong><span class="way-tag">' + tb("Direct") + "</span></div>" +
        "<p>" + tb("From **Terminal 2**, every 30 to 50 minutes from 8:30am to 10pm, every day. About an hour to Monaco, stopping at Place d’Armes, the Casino and Larvotto. €21.40, or €21.80 bought on board (pay by tapping your card).") + " " + tb("Travelling as a group of 3 to 9? A group ticket bought on board starts at €45.80 for everyone, which is much cheaper.") + "</p>" +
        (next.length ? '<p class="way-next">' + tb("Next buses from the airport: {times}", { times: "**" + next.map(hhmm).join(", ") + "**" }) + "</p>" : '<p class="way-next">' + tb("No more buses from the airport today. The first one tomorrow is at 08:30.") + "</p>") + "</li>" +
        '<li class="way"><div class="way-top"><strong>' + tb("Taxi") + '</strong><span class="way-tag">' + tb("Easiest with bags") + "</span></div>" +
        "<p>" + tb("From the taxi rank at either terminal. A flat fare of about €95 to Monaco for up to four people with luggage, around 30 to 45 minutes depending on traffic. Uber can drop you in Monaco, but can’t collect you there.") + "</p></li>" +
        '<li class="way"><div class="way-top"><strong>' + tb("Helicopter") + '</strong><span class="way-tag">' + tb("Fastest") + "</span></div>" +
        '<img class="way-photo" src="img/heliport.jpg" width="1200" height="675" loading="lazy" alt="' + tb("A helicopter at Monaco Heliport, with the coast behind") + '">' +
        "<p>" + tb("About 7 minutes to Monaco Heliport in Fontvieille, usually with a car to your hotel included. Book ahead with an operator. Shared seats start at around €200.") + "</p></li></ol>" +
        '<p class="unchecked">' + tb("ZOU! times are from the timetable valid from 2 June 2026. Check zou.maregionsud.fr or SNCF Connect on the day.") + "</p></section>";
    },
    mount: function (root) {
      // Arriving from "Next buses from the airport": jump straight to the bus.
      if (/^#\/airport\/bus/.test(location.hash)) setTimeout(function () { var b = root.querySelector("#way-bus"); if (b) { b.scrollIntoView({ block: "start" }); window.scrollBy(0, -80); b.classList.add("way-hl"); } }, 60);
    }
  };

  // ---------- Monaco or France? ----------
  function inMonaco(p) {
    var rings = window.MMEBorder || [], inside = false;
    rings.forEach(function (r) {
      for (var i = 0, j = r.length - 1; i < r.length; j = i++) {
        var a = r[i], b = r[j];
        if (((a[0] > p.lat) !== (b[0] > p.lat)) && (p.lng < (b[1] - a[1]) * (p.lat - a[0]) / (b[0] - a[0]) + a[1])) inside = !inside;
      }
    });
    return inside;
  }

  // ---------- Taxis ----------
  var TAXI_TEL = "+37793150101";
  // ---------- MonaBike: Monaco's electric bike share (fares from monabike.mc, October 2026) ----------
  var bikeScreen = {
    html: function () {
      var back = '<a class="back" href="#/transport"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg>' + tb("Getting around") + "</a>";
      return '<section class="page bikes">' + back +
        (BIKE_PHOTO ? '<img class="pg-photo" src="' + BIKE_PHOTO + '" width="1200" height="675" alt="' + tb("MonaBike electric bikes at a station in Monaco") + '">' : "") +
        "<h1>" + tb("MonaBike electric bikes") + "</h1>" +
        '<p class="lede-dark">' + tb("Monaco’s bike share: 350 electric bikes at around 50 stations, with at least one in every district. The motor helps up to 25 km/h, so the hills are easy.") + "</p>" +
        '<ol class="ways">' +
        '<li class="way"><div class="way-top"><strong>' + tb("How to ride") + "</strong></div>" +
        "<p>" + tb("Download the **MonaPass** app, or sign up at monabike.mc, and choose a ticket. At a station, scan the QR code on a bike with a green light and lift it out. To finish, push it back into any station until the light turns green. You’ll get an email to confirm.") + "</p></li>" +
        '<li class="way"><div class="way-top"><strong>' + tb("Prices") + "</strong></div>" +
        "<p>" + tb("**€1** a single ride, **€3** for 24 hours, **€8** for 7 days. Each ride is up to 30 minutes. Keep rides under 30 minutes: after that it costs €1 more up to an hour, then €2 for each extra half hour.") + "</p></li>" +
        '<li class="way"><div class="way-top"><strong>' + tb("Good to know") + "</strong></div>" +
        "<p>" + tb("Riders must be 14 or over. Use the cycle lanes and bus lanes, not the pavements. If a station is empty, wait a little: a van and trailer go round all day, moving bikes to where they’re needed.") + "</p></li></ol>" +
        "<h2>" + tb("Stations") + '</h2><p class="wo-note" id="bk-note">' + tb("Tap “Show nearest” to sort the stations by distance from you.") + "</p>" +
        '<button type="button" class="btn-small" id="bk-near">' + tb("Show nearest") + "</button>" +
        (window.L && window.MMEMap ? '<div class="yt-map bk-map" id="bk-map" role="application" aria-label="' + tb("Map") + '"></div>' : "") +
        '<ol class="bk-list" id="bk-list"></ol>' +
        '<p class="wo-note">' + tb("Station positions from OpenStreetMap. A station can move or close, so check the MonaPass app for live bike numbers.") + "</p>" +
        '<div class="wo-acts"><a class="btn-small wo-ext" href="https://monabike.mc/en/fares/" target="_blank" rel="noopener">' + tb("Fares and sign-up at monabike.mc") + "</a></div>" +
        '<p class="unchecked">' + tb("Fares from monabike.mc in October 2026. Check before you ride.") + "</p></section>";
    },
    mount: function (root) {
      if (window.MMEStats) window.MMEStats.track("Bikes opened");
      var esc = ui().esc, M = window.MMEMap, list = root.querySelector("#bk-list"), map = null, marks = [], pos = null;
      function name(s) { return s[2] || t("MonaBike station"); }
      function draw() {
        var items = BIKE_STATIONS.map(function (s, i) { return { s: s, i: i, d: pos && M ? M.distance(pos, { lat: s[0], lng: s[1] }) : null }; });
        if (pos) items.sort(function (a, b) { return a.d - b.d; });
        list.innerHTML = items.slice(0, pos ? 8 : BIKE_STATIONS.length).map(function (it) {
          return '<li data-bk="' + it.i + '"><span class="bk-txt"><strong>' + esc(name(it.s)) + "</strong>" + (it.d != null ? "<small>" + esc(M.niceDistance(it.d)) + "</small>" : "") + "</span>" +
            '<button type="button" class="btn-small" data-bk-go="' + it.i + '">' + esc(t("Take me there")) + "</button></li>";
        }).join("");
      }
      draw();
      var mapEl = root.querySelector("#bk-map");
      if (mapEl && M) {
        map = M.makeMap(mapEl);
        BIKE_STATIONS.forEach(function (s, i) {
          marks[i] = L.marker([s[0], s[1]], { icon: L.divIcon({ className: "", html: '<span class="bk-mk"></span>', iconSize: [18, 18], iconAnchor: [9, 9] }), title: name(s), keyboard: true })
            .addTo(map).bindPopup("<strong>" + esc(name(s)) + '</strong><br><button type="button" class="btn-small" data-bk-go="' + i + '">' + esc(t("Take me there")) + "</button>");
        });
        map.fitBounds(L.latLngBounds(BIKE_STATIONS.map(function (s) { return [s[0], s[1]]; })).pad(0.05));
        setTimeout(function () { map.invalidateSize(); }, 200);
      }
      function go(i) {
        var s = BIKE_STATIONS[i];
        window.MMEPlanner.state.to = { label: t("MonaBike station") + (s[2] ? " " + s[2] : ""), lat: s[0], lng: s[1], kind: "place" };
        window.MMEPlanner.state.from = null; window.MMEPlanner.state.arrival = null;
        if (window.MMEStats) window.MMEStats.track("Bike take me there");
        location.hash = "#/plan";
      }
      root.addEventListener("click", function (e) {
        var b = e.target.closest("[data-bk-go]"); if (b) { go(+b.dataset.bkGo); return; }
        if (e.target.closest("#bk-near") && M) {
          var note = root.querySelector("#bk-note"); note.textContent = t("Finding where you are…");
          M.startLocating(function (msg) { note.textContent = msg; });
          var off = M.onLocation(function (h) { pos = h; off(); note.textContent = t("The closest stations to you."); draw(); });
          return;
        }
        var li = e.target.closest("[data-bk]");
        if (li && map) { var m = marks[+li.dataset.bk]; map.setView(m.getLatLng(), 17); m.openPopup(); mapEl.scrollIntoView({ behavior: "smooth", block: "center" }); }
      });
      // "Take me there" inside the map pop-ups (Leaflet puts them outside our list).
      if (mapEl) mapEl.addEventListener("click", function (e) { var b = e.target.closest("[data-bk-go]"); if (b) { e.stopPropagation(); go(+b.dataset.bkGo); } });
    }
  };
  var BIKE_PHOTO = "img/monabike-station.jpg";
  var BIKE_STATIONS = [[43.727573,7.418892,"Roseraie"],[43.729157,7.414482,"Gabian"],[43.731305,7.421253,"Palais princier"],[43.733388,7.419872,"Rue Princesse Florestine",1],[43.733563,7.420858,"Rue Louis Notari",1],[43.732434,7.419773,"Avenue du Port",1],[43.732964,7.418034,"Lazare Sauvaigo"],[43.745399,7.432027,"Rose de Vents"],[43.747228,7.434682,"Larvotto"],[43.744227,7.431127,"Grimaldi Forum"],[43.743533,7.431118,"Grimaldi Forum"],[43.740086,7.42218,"Avenue du Berceau",1],[43.749028,7.435722,"Boulevard d'Italie"],[43.741896,7.427315,"Boulevard des Moulins"],[43.731127,7.416458,"Promenade Honoré II",1],[43.741086,7.430543,"Mareterra"],[43.737072,7.421655,"Rond-Point Sainte-Dévote",1],[43.739042,7.425672,"Monte Carlo"],[43.748143,7.434603,"Carmes"],[43.737297,7.42675,"Yacht Club"],[43.74193,7.428873,"Citronniers"],[43.742381,7.425905,"Marché"],[43.728539,7.419238,"Port de Fontvieille"],[43.73002,7.416231,"Fontvieille"],[43.725563,7.418863,"Héliport"],[43.731263,7.412903,"Parking des Salines Bas"],[43.735039,7.42211,"Route de la Piscine",1],[43.730682,7.412954,"Hôpital",1],[43.734402,7.416194,"Boulevard de Belgique",1],[43.748077,7.431414,"Avenue de l'Annonciade",1],[43.738109,7.417388,"Boulevard des Moneghetti",1],[43.747585,7.43078,"Avenue de l'Annonciade",1],[43.738526,7.42017,"Boulevard de Suisse",1],[43.731065,7.42544,"Musée Océanographique"]]; // MonaBike stations from OpenStreetMap (© OpenStreetMap contributors, ODbL), October 2026


  // Taxi ranks with a known position (OpenStreetMap, October 2026), for "Take me there".
  var RANKS = [["Casino Square taxi rank", 43.738676, 7.427912], ["Monaco Monte-Carlo station taxi rank", 43.73808, 7.420031], ["Place des Moulins taxi rank", 43.745283, 7.429359], ["Larvotto taxi rank", 43.74832, 7.435236], ["Beausoleil taxi rank", 43.74165, 7.42545], ["Menton station taxi rank", 43.77462, 7.49338], ["Menton Casino taxi rank", 43.77405, 7.49690], ["Menton town hall taxi rank", 43.77500, 7.50303]];
  function rankGo(i) { return ' <button type="button" class="btn-small rank-go" data-rank="' + i + '">' + tb("Take me there") + "</button>"; }
  var taxiScreen = {
    html: function () {
      return '<section class="page taxis"><a class="back" href="#/transport"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15.4 5.4 14 4l-8 8 8 8 1.4-1.4L8.8 12z"/></svg>' + tb("Getting around") + "</a>" +
        "<h1>" + tb("Taxis") + "</h1>" +
        '<div id="taxi-here" class="taxi-here"><button type="button" class="btn btn-line" id="taxi-where">' + tb("Which taxi can I use where I am?") + "</button></div>" +
        '<div class="taxi-call"><a class="btn btn-red" href="tel:' + TAXI_TEL + '">' + tb("Call Taxi Monaco: {tel}", { tel: "+377 93 15 01 01" }) + "</a><p>" + tb("Day and night. There’s also the official **TAXI MONACO** app for Android and iPhone, with card payment and live tracking.") + "</p></div>" +
        '<aside class="note note-rule"><strong>' + tb("The border rule") + "</strong><p>" + tb("Monaco taxis can only pick you up in Monaco. French taxis, Uber and Bolt can drop you off in Monaco but can’t collect you there. So:") + "</p>" +
        '<ul class="rule-list"><li>' + tb("**In Monaco:** use a Monaco taxi, from a rank or by phone or app.") + "</li><li>" + tb("**In Beausoleil, Cap d’Ail or Roquebrune (France):** book a French taxi, or use Uber or Bolt, though cars can be scarce. A Monaco taxi can take you to these towns, but not collect you from them.") + "</li><li>" + tb("**From Nice airport to Monaco:** take a French taxi from the airport rank, which has a flat fare of about €95. **Going back to the airport** from Monaco, use a Monaco taxi.") + "</li></ul></aside>" +
        '<h2 class="area-h">' + tb("Taxi ranks in Monaco") + '</h2>' +
        '<img class="way-photo" src="img/taxi-casino-square.jpg" width="1200" height="675" loading="lazy" alt="' + tb("The taxi rank by Casino Square, with the Casino behind it") + '">' +
        "<p>" + tb("The Casino Square rank is on Avenue de Monte-Carlo, just past the Casino. Look for the blue TAXIS sign. If no taxi is waiting, use the call box beside the rank or ring the number on the sign.") + "</p>" +
        '<ul class="info-list">' +
        "<li>" + tb("**Casino Square** (Avenue de Monte-Carlo), 24 hours") + rankGo(0) + "</li><li>" + tb("**Monaco Monte-Carlo station**, 24 hours") + rankGo(1) + "</li><li><b>Place des Moulins</b>" + rankGo(2) + "</li><li><b>Avenue de la Costa</b></li><li><b>Fontvieille</b></li><li>" + tb("**Larvotto**, by the Méridien Beach Plaza") + rankGo(3) + "</li></ul>" +
        '<h2 class="area-h">' + tb("Taxis in Beausoleil (France)") + '</h2>' +
        '<img class="way-photo" src="img/taxi-beausoleil.jpg" width="1200" height="674" loading="lazy" alt="' + tb("The taxi rank sign in Beausoleil, with its phone number") + '">' +
        '<ul class="info-list">' +
        "<li>" + tb("**Beausoleil taxi rank**, Place Simone Veil (3 Boulevard du Général Leclerc)") + ' · <a href="tel:+33493783923">04 93 78 39 23</a>' + rankGo(4) + "</li></ul>" +
        '<h2 class="area-h">' + tb("Taxis in Menton (France)") + '</h2><ul class="info-list">' +
        "<li>" + tb("**Menton station**, at the station exit") + rankGo(5) + "</li><li>" + tb("**Casino**, by the Casino and the Biovès gardens") + rankGo(6) + "</li><li>" + tb("**Town hall**, near the Hôtel de Ville") + rankGo(7) + "</li></ul>" +
        '<p class="lede-dark">' + tb("Menton taxis are French taxis: they can drop you anywhere, including Monaco, but for the trip back from Monaco you need a Monaco taxi or the train.") + "</p>" +
        '<h2 class="area-h">' + tb("What it costs") + '</h2><ul class="info-list">' +
        "<li>" + tb("Monaco taxis use **fixed fares**, not a meter.") + "</li><li>" + tb("Within Monaco: about **€18** if you hail one, about **€28** if you book ahead.") + "</li><li>" + tb("To the towns next door, such as Beausoleil or Cap d’Ail: about **€25**.") + "</li><li>" + tb("To Nice airport: about **€95 to €100**.") + "</li><li>" + tb("Waiting or slow traffic: about €1.33 a minute after the first 3 minutes.") + "</li><li>" + tb("Some taxis take cash only, so carry some euros.") + "</li></ul>" +
        '<p class="unchecked">' + tb("Fares were published in 2025 and 2026. Confirm the price with the driver before you set off.") + "</p></section>";
    },
    mount: function (root) {
      var M = window.MMEMap;
      root.addEventListener("click", function (e) {
        var b = e.target.closest("[data-rank]"); if (!b) return;
        var r = RANKS[+b.dataset.rank];
        window.MMEPlanner.state.to = { label: t(r[0]), lat: r[1], lng: r[2], kind: "place" };
        window.MMEPlanner.state.from = null; window.MMEPlanner.state.arrival = null;
        if (window.MMEStats) window.MMEStats.track("Taxi rank take me there");
        location.hash = "#/plan";
      });
      root.querySelector("#taxi-where").addEventListener("click", function () {
        var box = root.querySelector("#taxi-here");
        box.innerHTML = '<p class="lede-dark">' + tb("Finding where you are…") + "</p>";
        M.startLocating(function (msg) { box.innerHTML = '<p class="loc-error">' + ui().esc(msg) + "</p>"; });
        var done = false;
        var stop = M.onLocation(function (pos) {
          if (done) return; done = true; setTimeout(function () { stop(); }, 0);
          var near = metres(pos, { lat: 43.7385, lng: 7.4240 }) < 5000;
          box.innerHTML = !near
            ? '<p class="taxi-verdict">' + tb("You’re not near Monaco right now. When you are, this tells you which taxi can collect you.") + "</p>"
            : inMonaco(pos)
              ? '<p class="taxi-verdict ok">' + tb("**You’re in Monaco.** Call a Monaco taxi or go to a rank. Uber and Bolt can’t collect you here.") + "</p>"
              : '<p class="taxi-verdict fr">' + tb("**You’re in France**, just outside Monaco. Monaco taxis can’t collect you here. Book a French taxi or try Uber or Bolt, or walk into Monaco and use a Monaco taxi.") + "</p>";
        });
      });
    }
  };

  // A fresh timetable: our server fetches the latest one from the open data portal every day.
  // If that fails (or there's no signal), the timetable bundled with the app is used instead.
  function refreshBus() {
    if (!window.fetch || location.protocol === "file:") return;
    fetch("/api/bus").then(function (r) { return r.ok ? r.json() : null; }).then(function (nb) {
      if (!nb || !nb.valid || !nb.patterns || !nb.patterns.length) return;
      if (B && nb.valid[1] < B.valid[1]) return;
      B = nb; window.MMEBus = nb; window.MMETransit.ready = true;
      window.dispatchEvent(new Event("mme-bus"));
    }).catch(function () {});
  }
  setTimeout(refreshBus, 300);

  window.MMETransit = { trainsGone: trainsGone, ranks: function () { return RANKS; }, tonight: tonight, stationPt: stationPt, bikeScreen: bikeScreen, refreshBus: refreshBus, inMonaco: inMonaco, taxiScreen: taxiScreen, busOption: busOption, trainOption: trainOption, coastOption: coastOption, coastLive: coastLive, departures: departures, monacoNow: monacoNow, hhmm: hhmm, badge: badge, stopName: function (i) { return B.stops[i][0]; }, stopPt: stopPt, transportScreen: transportScreen, lineScreen: lineScreen, airportScreen: airportScreen, ready: !!B };
})();
