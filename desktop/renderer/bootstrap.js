'use strict';

/**
 * Renderer shell bootstrap.
 *
 * The main process loads this shell first (renderer/index.html). The shell
 * reads the UI entry URL from the preload bridge
 * (window.interviewos.config.uiUrl) and navigates to it:
 *   - dev:        http://localhost:5173 (Vite dev server)
 *   - production: file://…/frontend-dist/index.html (bundled frontend)
 *
 * For http(s) targets the shell first checks the server answers, so a
 * missing dev server shows a friendly retry screen instead of Chromium's
 * bare error page. The preload script runs again in the navigated-to
 * page, so window.interviewos is available there too.
 */

(function () {
  // Fallback close: works even if the web UI never loads, so the shell
  // can never trap the user. The framed OS title bar also closes the
  // window; this button is the in-shell guarantee.
  function closeApp() {
    try {
      var bridge = window.interviewos;
      if (bridge && bridge.window && typeof bridge.window.close === 'function') {
        bridge.window.close();
        return;
      }
    } catch (_err) {
      /* fall through */
    }
    window.close();
  }
  ['close-loading', 'close-error'].forEach(function (id) {
    var button = document.getElementById(id);
    if (button) button.addEventListener('click', closeApp);
  });

  var bridge = window.interviewos && window.interviewos.config;
  if (!bridge || !bridge.uiUrl) {
    showError('The desktop bridge did not provide a UI URL.');
    return;
  }

  var target = bridge.uiUrl;
  if (target.indexOf('http://') === 0 || target.indexOf('https://') === 0) {
    checkReachable(target).then(function (ok) {
      if (ok) {
        window.location.replace(target);
      } else {
        showError('Interface not reachable at ' + target + '.');
      }
    });
  } else {
    window.location.replace(target);
  }

  function checkReachable(url) {
    return new Promise(function (resolve) {
      var controller = new AbortController();
      var timer = setTimeout(function () {
        controller.abort();
        resolve(false);
      }, 5000);
      fetch(url, { mode: 'no-cors', cache: 'no-store', signal: controller.signal })
        .then(function () {
          clearTimeout(timer);
          resolve(true);
        })
        .catch(function () {
          clearTimeout(timer);
          resolve(false);
        });
    });
  }

  function showError(message) {
    document.getElementById('loading').hidden = true;
    document.getElementById('error-detail').textContent = message;
    document.getElementById('error').hidden = false;
    document.getElementById('retry').addEventListener('click', function () {
      window.location.reload();
    });
  }
})();
