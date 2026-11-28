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

  window.initiumSetThemeCookie = function (value) {
    setPreferenceCookie('initium-theme', value);
  };
})();
