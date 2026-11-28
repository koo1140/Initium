(function () {
  function showError(errorEl, message) {
    errorEl.textContent = message;
    errorEl.hidden = false;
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
  }

  function submitAuthForm(endpoint) {
    return function (event) {
      event.preventDefault();
      var form = event.currentTarget;
      var errorEl = document.getElementById('auth-error');
      var submitBtn = form.querySelector('button[type="submit"]');

      hideError(errorEl);
      submitBtn.disabled = true;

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
          if (!result.ok) {
            showError(errorEl, result.data.error || 'Something went wrong. Please try again.');
            submitBtn.disabled = false;
            return;
          }
          window.location.href = '/chat.html';
        })
        .catch(function () {
          showError(errorEl, 'Could not reach the server. Please try again.');
          submitBtn.disabled = false;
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
