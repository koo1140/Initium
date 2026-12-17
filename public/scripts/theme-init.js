(function () {
  function getPreferenceCookie(name) {
    var prefix = encodeURIComponent(name) + '=';
    var cookies = document.cookie ? document.cookie.split(';') : [];
    for (var i = 0; i < cookies.length; i++) {
      var item = cookies[i].trim();
      if (item.indexOf(prefix) !== 0) continue;
      try { return decodeURIComponent(item.slice(prefix.length)); } catch (error) { return null; }
    }
    return null;
  }
  function setPreferenceCookie(name, value) {
    var secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = encodeURIComponent(name) + '=' + encodeURIComponent(value) + '; Max-Age=31536000; Path=/; SameSite=Lax' + secure;
  }
  window.initiumGetPreferenceCookie = getPreferenceCookie;
  window.initiumSetPreferenceCookie = setPreferenceCookie;

  var saved = getPreferenceCookie('initium-theme');
  var theme = ['light', 'dark'].indexOf(saved) !== -1 ? saved : 'light';
  document.documentElement.setAttribute('data-theme', theme);

  // Layout / UI preferences are applied before the first paint so the page
  // never flashes the default width, density or motion settings.
  function readLocal(key, allowed, fallback) {
    var value = null;
    try { value = localStorage.getItem(key); } catch (error) { value = null; }
    return allowed.indexOf(value) !== -1 ? value : fallback;
  }
  document.documentElement.setAttribute('data-chat-width', readLocal('initium-chat-width', ['standard', 'wide'], 'standard'));
  document.documentElement.setAttribute('data-density', readLocal('initium-message-density', ['comfortable', 'compact'], 'comfortable'));
  document.documentElement.setAttribute('data-reduce-motion', readLocal('initium-reduce-motion', ['true', 'false'], 'false'));

  window.initiumSetThemeCookie = function (value) {
    setPreferenceCookie('initium-theme', value);
  };
})();
