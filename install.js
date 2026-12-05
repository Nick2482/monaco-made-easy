// "Add to your home screen": the website installs like an app (full screen, works without signal).
// Android/Chrome gets a one-tap Install button; iPhone gets the two Safari steps.
(function () {
  "use strict";
  var deferred = null;
  function t(s, v) { return window.MMEI18N.t(s, v); }
  function esc(s) { return window.MMEUI.esc(s); }
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
    window.dispatchEvent(new Event("mme-install"));
  });
  window.addEventListener("appinstalled", function () {
    set("mme-installed", "1");
    if (window.MMEStats) window.MMEStats.track("App installed");
    document.querySelectorAll(".install-card").forEach(function (c) { c.remove(); });
  });

  function installed() {
    try {
      if (window.matchMedia("(display-mode: standalone)").matches || window.matchMedia("(display-mode: fullscreen)").matches) return true;
    } catch (e) {}
    if (window.navigator.standalone) return true;
    if (window.MMEPro && window.MMEPro.inPlayApp && window.MMEPro.inPlayApp()) return true;
    if (window.MMEPro && window.MMEPro.inSamsungApp && window.MMEPro.inSamsungApp()) return true;
    return false;
  }
  function isIOS() {
    var ua = navigator.userAgent || "";
    return /iphone|ipad|ipod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  }
  var ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 1h10a2 2 0 0 1 2 2v18a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2zm0 3v14h10V4zm5 15.2a1.2 1.2 0 1 0 0 2.4 1.2 1.2 0 0 0 0-2.4zM11 6h2v5h2.5L12 14.5 8.5 11H11z"/></svg>';

  // where: "home" (can be closed for good) or "info" (always shown until installed).
  function playLive() { return !!(window.MMEStores && window.MMEStores.playStore && window.MMEStores.playStore.live) && !(window.MMEPro && window.MMEPro.inPlayApp && window.MMEPro.inPlayApp()); }
  function appStoreLive() { return !!(window.MMEStores && window.MMEStores.appStore && window.MMEStores.appStore.live) && !window.MMENative; }
  function badgeLang() { var l = window.MMEI18N && window.MMEI18N.lang ? window.MMEI18N.lang() : "en"; return /^(en|fr|it|de|es|zh|ja|ko|ru)$/.test(l) ? l : "en"; }
  function card(where) {
    if (installed()) return "";
    if (where === "home" && get("mme-install-x")) return "";
    // Once the iPhone app is in the App Store, iPhone visitors are sent there instead.
    if (isIOS() && appStoreLive()) {
      return '<aside class="install-card" data-where="' + where + '">' +
        (where === "home" ? '<button type="button" class="ic-x" aria-label="' + esc(t("Not now")) + '">×</button>' : "") +
        '<span class="ic-ico">' + ICON + "</span><div><strong>" + esc(t("Get the iPhone app")) + "</strong>" +
        "<p>" + esc(t("Monaco Made Easy is now in the App Store: free, with the same routes, map and guide.")) + "</p>" +
        '<a class="btn btn-navy ic-store" href="' + esc(window.MMEStores.appStore.url) + '" target="_blank" rel="noopener">' + esc(t("Open the App Store")) + "</a></div></aside>";
    }
    // Once the Android app is on Google Play, Android visitors in the browser are sent there instead.
    if (!isIOS() && /android/i.test(navigator.userAgent || "") && playLive()) {
      return '<aside class="install-card" data-where="' + where + '">' +
        (where === "home" ? '<button type="button" class="ic-x" aria-label="' + esc(t("Not now")) + '">×</button>' : "") +
        '<span class="ic-ico">' + ICON + "</span><div><strong>" + esc(t("Get the Android app")) + "</strong>" +
        "<p>" + esc(t("Monaco Made Easy is now on Google Play: free, with the same routes, map and guide.")) + "</p>" +
        '<a class="btn btn-navy ic-store" href="' + esc(window.MMEStores.playStore.url) + '" target="_blank" rel="noopener">' + esc(t("Open Google Play")) + "</a></div></aside>";
    }
    // On a computer, once the apps are in the stores: both store buttons, to get it on the phone.
    if (!isIOS() && !/android/i.test(navigator.userAgent || "") && (appStoreLive() || playLive())) {
      return '<aside class="install-card" data-where="' + where + '">' +
        (where === "home" ? '<button type="button" class="ic-x" aria-label="' + esc(t("Not now")) + '">×</button>' : "") +
        '<span class="ic-ico">' + ICON + "</span><div><strong>" + esc(t("Get the app on your phone")) + "</strong>" +
        "<p>" + esc(t("Free on iPhone and Android, with the same routes, map and guide.")) + "</p>" +
        '<p class="ic-stores">' +
        (appStoreLive() ? '<a class="ic-store" data-store="App Store" href="' + esc(window.MMEStores.appStore.url) + '" target="_blank" rel="noopener"><img src="img/badges/appstore-' + badgeLang() + '.svg" alt="' + esc(t("Download on the App Store")) + '" height="48"></a>' : "") +
        (playLive() ? '<a class="ic-store" data-store="Google Play" href="' + esc(window.MMEStores.playStore.url) + '" target="_blank" rel="noopener"><img src="img/badges/googleplay-' + badgeLang() + '.svg" alt="' + esc(t("Get it on Google Play")) + '" height="48"></a>' : "") +
        "</p></div></aside>";
    }
    var steps = isIOS() ? t("On iPhone: tap the Share button (the square with an arrow) at the bottom of Safari, then “Add to Home Screen”.")
      : t("Open your browser’s menu (⋮ or ⋯) and choose “Install app” or “Add to Home screen”.");
    return '<aside class="install-card" data-where="' + where + '">' +
      (where === "home" ? '<button type="button" class="ic-x" aria-label="' + esc(t("Not now")) + '">×</button>' : "") +
      '<span class="ic-ico">' + ICON + "</span><div><strong>" + esc(t("Add to your home screen")) + "</strong>" +
      "<p>" + esc(t("Monaco Made Easy opens like an app, full screen, and works without signal.")) + "</p>" +
      '<button type="button" class="btn btn-navy ic-go"' + (deferred ? "" : " hidden") + ">" + esc(t("Install")) + "</button>" +
      '<p class="ic-steps"' + (deferred ? " hidden" : "") + ">" + esc(steps) + "</p></div></aside>";
  }
  function mount(root) {
    root.querySelectorAll(".install-card:not(.rate-card)").forEach(function (c) {
      var x = c.querySelector(".ic-x");
      if (x) x.addEventListener("click", function () { set("mme-install-x", "1"); c.remove(); });
      var stores = c.querySelectorAll(".ic-store");
      if (stores.length) { stores.forEach(function (st) { st.addEventListener("click", function () { if (window.MMEStats) window.MMEStats.track("App Store opened", { where: c.dataset.where, store: st.dataset.store || "" }); }); }); return; }
      var go = c.querySelector(".ic-go");
      function refresh() {
        if (!document.body.contains(c)) { window.removeEventListener("mme-install", refresh); return; }
        go.hidden = !deferred; c.querySelector(".ic-steps").hidden = !!deferred;
      }
      window.addEventListener("mme-install", refresh);
      go.addEventListener("click", function () {
        if (!deferred) return;
        var p = deferred; deferred = null;
        p.prompt();
        if (window.MMEStats) window.MMEStats.track("Install prompt", { where: c.dataset.where });
        (p.userChoice || Promise.resolve({})).then(function (r) {
          if (r && r.outcome === "accepted") { c.innerHTML = '<p class="off-ok">' + esc(t("Installed. Look for Monaco Easy on your home screen.")) + "</p>"; }
          else refresh();
        });
      });
    });
  }

  // "Share the app": the phone's own share sheet where there is one, otherwise WhatsApp, email or copy the link.
  var SHARE_URL = "https://www.monacomadeeasy.com/";
  var SHARE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 16.1a2.9 2.9 0 0 0-2 .8l-7.1-4.1a3 3 0 0 0 0-1.6L16 7.1A3 3 0 1 0 15 5a3 3 0 0 0 .1.8L8 9.9a3 3 0 1 0 0 4.2l7.1 4.2a2.8 2.8 0 0 0-.1.7 3 3 0 1 0 3-2.9z"/></svg>';
  function shareText() { return t("Monaco Made Easy: the easy way round Monaco, using the free public lifts and escalators."); }
  function shareCard() {
    return '<aside class="share-card"><span class="ic-ico">' + SHARE_ICON + "</span><div><strong>" + esc(t("Travelling with others?")) + "</strong>" +
      "<p>" + esc(t("Send them the app, so everyone can find the lifts.")) + "</p>" +
      '<button type="button" class="btn btn-navy sh-go">' + esc(t("Share the app")) + "</button>" +
      '<div class="sh-opts" hidden><a class="btn btn-line" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(shareText() + " " + SHARE_URL) + '">WhatsApp</a>' +
      '<a class="btn btn-line" href="mailto:?subject=' + encodeURIComponent("Monaco Made Easy") + "&body=" + encodeURIComponent(shareText() + "\n\n" + SHARE_URL) + '">' + esc(t("Email")) + "</a>" +
      '<button type="button" class="btn btn-line sh-copy">' + esc(t("Copy link")) + "</button></div></div></aside>";
  }
  function mountShare(root) {
    root.querySelectorAll(".share-card").forEach(function (c) {
      var go = c.querySelector(".sh-go"), opts = c.querySelector(".sh-opts");
      go.addEventListener("click", function () {
        if (window.MMEStats) window.MMEStats.track("Share tapped");
        if (navigator.share) {
          navigator.share({ title: "Monaco Made Easy", text: shareText(), url: SHARE_URL }).catch(function () {});
        } else { opts.hidden = !opts.hidden; }
      });
      c.querySelector(".sh-copy").addEventListener("click", function (e) {
        var b = e.currentTarget;
        function done() { b.textContent = t("Link copied"); }
        if (navigator.clipboard) navigator.clipboard.writeText(SHARE_URL).then(done, function () {}); else done();
      });
    });
  }
  var mount0 = mount;
  mount = function (root) { mount0(root); mountShare(root); };


  // "Rate us": only inside the Google Play app, only after someone has used it on 2 different days
  // and planned at least 3 routes. "Not now" asks again after 14 days; "Rate" or "No thanks" never asks again.
  var PLAY_ID = "com.monacomadeeasy.www.twa";
  (function countDay() {
    var d = new Date(), today = d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
    if (get("mme-lastday") !== today) { set("mme-lastday", today); set("mme-days", String((+get("mme-days") || 0) + 1)); }
  })();
  function routeUsed() { set("mme-routes", String((+get("mme-routes") || 0) + 1)); }
  // Closed testing on Google Play: show a feedback card on the home screen all the time,
  // with clear steps, because testers can't leave public reviews yet. Ends by itself on TEST_UNTIL.
  var TEST_UNTIL = "20261126";
  function ymd() { var d = new Date(); return "" + d.getFullYear() + String(d.getMonth() + 1).padStart(2, "0") + String(d.getDate()).padStart(2, "0"); }
  function testing() { return ymd() < TEST_UNTIL; }
  function rateDue() {
    if (!(window.MMEPro && window.MMEPro.inPlayApp && window.MMEPro.inPlayApp())) return false;
    if (testing()) return true;
    if (get("mme-rate-done")) return false;
    if ((+get("mme-days") || 0) < 2 || (+get("mme-routes") || 0) < 3) return false;
    var later = +get("mme-rate-later") || 0;
    return Date.now() - later > 14 * 864e5;
  }
  var STAR = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z"/></svg>';
  function rateCard() {
    if (!rateDue()) return "";
    if (testing()) return '<aside class="install-card rate-card fb-card">' +
      '<span class="ic-ico">' + STAR + "</span><div><strong>" + esc(t("Thank you for testing")) + "</strong>" +
      "<p>" + esc(t("Your feedback really helps. Tap the button, scroll down to “You’re a tester” and tap “Write feedback”. A line or two is plenty.")) + "</p>" +
      '<div class="rt-actions"><a class="btn btn-red fb-go" href="https://play.google.com/store/apps/details?id=' + PLAY_ID + '" target="_blank" rel="noopener">' + esc(t("Open Google Play")) + "</a></div></div></aside>";
    return '<aside class="install-card rate-card"><button type="button" class="ic-x rt-later" aria-label="' + esc(t("Not now")) + '">×</button>' +
      '<span class="ic-ico">' + STAR + "</span><div><strong>" + esc(t("Finding Monaco Made Easy useful?")) + "</strong>" +
      "<p>" + esc(t("A quick review on Google Play helps other visitors find the app. It only takes a minute.")) + "</p>" +
      '<div class="rt-actions"><a class="btn btn-red rt-go" href="market://details?id=' + PLAY_ID + '">' + esc(t("Rate on Google Play")) + "</a>" +
      '<button type="button" class="btn btn-line rt-no">' + esc(t("No thanks")) + "</button></div></div></aside>";
  }
  function mountRate(root) {
    root.querySelectorAll(".fb-card").forEach(function (c) {
      c.querySelector(".fb-go").addEventListener("click", function () {
        if (window.MMEStats) window.MMEStats.track("Tester feedback tapped");
      });
    });
    root.querySelectorAll(".rate-card:not(.fb-card)").forEach(function (c) {
      if (window.MMEStats) window.MMEStats.track("Rate prompt shown");
      c.querySelector(".rt-later").addEventListener("click", function () { set("mme-rate-later", String(Date.now())); c.remove(); });
      c.querySelector(".rt-no").addEventListener("click", function () { set("mme-rate-done", "no"); c.remove(); if (window.MMEStats) window.MMEStats.track("Rate prompt", { answer: "no" }); });
      c.querySelector(".rt-go").addEventListener("click", function () {
        set("mme-rate-done", "yes");
        if (window.MMEStats) window.MMEStats.track("Rate prompt", { answer: "rate" });
        setTimeout(function () { c.innerHTML = '<p class="off-ok">' + esc(t("Thank you!")) + "</p>"; }, 400);
      });
    });
  }
  var mount1 = mount;
  mount = function (root) { mount1(root); mountRate(root); };

  window.MMEInstall = { card: card, mount: mount, installed: installed, shareCard: shareCard, rateCard: rateCard, routeUsed: routeUsed };
})();
