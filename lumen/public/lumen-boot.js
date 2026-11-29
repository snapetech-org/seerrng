// Starts the first questions every page asks (who is signed in, the server's public settings,
// the Lumen configuration, then the account's own settings) while the app's JavaScript is
// still downloading. On a slow or distant connection that saves three round trips before
// anything can show. The app takes each answer once (src/boot.ts); anything it doesn't take
// is simply asked again the normal way.
(function () {
  var script = document.currentScript;
  var config = (script && script.getAttribute('data-config')) || '';
  var get = function (url) {
    return fetch(url, { credentials: 'same-origin', cache: 'no-cache' });
  };
  var boot = (window.__lumenBoot = {});
  var me = get('/api/v1/auth/me');
  boot['/auth/me'] = me;
  boot['/settings/public'] = get('/api/v1/settings/public');
  if (config) boot.config = get(config);
  // the account's own settings: known once /auth/me answers, handed out as a promise
  boot.main = me
    .then(function (res) {
      if (!res.ok) return null;
      return res
        .clone()
        .json()
        .then(function (user) {
          if (!user || typeof user.id !== 'number') return null;
          var path = '/user/' + user.id + '/settings/main';
          var response = get('/api/v1' + path);
          response.catch(function () {});
          return { path: path, response: response };
        });
    })
    .catch(function () {
      return null;
    });
  // a failed early question is asked again by the app, never reported from here
  for (var key in boot) boot[key].catch(function () {});
})();
