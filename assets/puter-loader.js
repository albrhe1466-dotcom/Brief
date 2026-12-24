'use strict';
/**
 * Dynamically loads Puter.js ONLY on real http(s) web origins.
 * NEVER loads on file:/// (Electron desktop) or Android WebView asset origin,
 * preventing Puter's full-screen "Unsupported Origin" overlay.
 * NEVER calls puter.auth.signIn().
 */
(function () {
  try {
    var proto = window.location && window.location.protocol;
    var host = (window.location && window.location.hostname) || '';
    if ((proto === 'http:' || proto === 'https:') && host !== 'appassets.androidplatform.net') {
      var s = document.createElement('script');
      s.src = 'https://js.puter.com/v2/';
      s.defer = true;
      s.onerror = function () {};
      document.head.appendChild(s);
    }
  } catch (_) {}
})();
