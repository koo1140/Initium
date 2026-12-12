(function () {
  function showError(errorEl, message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
    try { errorEl.focus({ preventScroll: true }); } catch { /* no focus */ }
  }

  function hideError(errorEl) {
    errorEl.hidden = true;
  }

  function setupPasswordToggle(form) {
    var password = form.querySelector('input[type="password"]');
    var toggle = form.querySelector('.auth-password-toggle');
    if (!password || !toggle) return;

    var eye = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M2.5 12s3.4-6 9.5-6 9.5 6 9.5 6-3.4 6-9.5 6-9.5-6-9.5-6Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><circle cx="12" cy="12" r="2.5" stroke="currentColor" stroke-width="1.7"/></svg>';
    var eyeOff = '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 3l18 18M10.6 6.2A9.8 9.8 0 0 1 12 6c6.1 0 9.5 6 9.5 6a15.1 15.1 0 0 1-3 3.4M6.2 6.5C3.9 8.1 2.5 12 2.5 12s3.4 6 9.5 6c1.2 0 2.3-.2 3.3-.6M9.9 9.9a3 3 0 0 0 4.2 4.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>';

    toggle.addEventListener('click', function () {
      var showing = password.type === 'password';
      password.type = showing ? 'text' : 'password';
      toggle.innerHTML = showing ? eyeOff : eye;
      toggle.setAttribute('aria-label', showing ? 'Hide password' : 'Show password');
      toggle.setAttribute('aria-pressed', String(showing));
    });

    // Caps Lock is easy to hit and invisible in a masked field. This is a
    // visual hint only; the input remains usable either way.
    var capsHint = document.createElement('p');
    capsHint.className = 'auth-hint auth-caps-hint';
    capsHint.textContent = 'Caps Lock is on.';
    capsHint.hidden = true;
    var field = password.closest('.auth-field') || form;
    field.appendChild(capsHint);
    function syncCaps(event) {
      if (!event || typeof event.getModifierState !== 'function') return;
      capsHint.hidden = !event.getModifierState('CapsLock');
    }
    password.addEventListener('keydown', syncCaps);
    password.addEventListener('keyup', syncCaps);
    password.addEventListener('blur', function () { capsHint.hidden = true; });
  }

  function setSubmitState(button, busy, busyLabel, idleLabel) {
    button.disabled = busy;
    button.setAttribute('aria-busy', String(busy));
    button.textContent = busy ? busyLabel : idleLabel;
  }

  function submitAuthForm(endpoint) {
    return function (event) {
      event.preventDefault();
      var form = event.currentTarget;
      var errorEl = document.getElementById('auth-error');
      var submitBtn = form.querySelector('button[type="submit"]');
      var idleLabel = submitBtn.dataset.idleLabel || submitBtn.textContent.trim();
      submitBtn.dataset.idleLabel = idleLabel;
      var busyLabel = endpoint.indexOf('/register') !== -1 ? 'Creating account…' : 'Logging in…';

      hideError(errorEl);
      setSubmitState(submitBtn, true, busyLabel, idleLabel);
      form.setAttribute('aria-busy', 'true');

      var payload = {
        username: form.username.value.trim(),
        password: form.password.value,
      };

      fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(function (response) {
          return response.json().then(function (data) {
            return { ok: response.ok, data: data };
          });
        })
        .then(function (result) {
          form.removeAttribute('aria-busy');
          if (!result.ok) {
            showError(errorEl, result.data.error || 'Something went wrong. Please try again.');
            setSubmitState(submitBtn, false, busyLabel, idleLabel);
            return;
          }
          window.location.href = '/chat.html';
        })
        .catch(function () {
          form.removeAttribute('aria-busy');
          showError(errorEl, 'Could not reach the server. Please try again.');
          setSubmitState(submitBtn, false, busyLabel, idleLabel);
        });
    };
  }

  var loginForm = document.getElementById('login-form');
  if (loginForm) {
    setupPasswordToggle(loginForm);
    loginForm.addEventListener('submit', submitAuthForm('/api/auth/login'));
  }

  var registerForm = document.getElementById('register-form');
  if (registerForm) {
    setupPasswordToggle(registerForm);
    registerForm.addEventListener('submit', submitAuthForm('/api/auth/register'));
  }
})();
