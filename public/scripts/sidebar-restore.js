(function () {
        try {
          if (window.matchMedia('(max-width: 860px)').matches) return;
          if (localStorage.getItem('initium-sidebar-collapsed') !== '1') return;
          var remembered = document.getElementById('chat-sidebar');
          if (!remembered) return;
          /* The restore must not animate: the column is simply the width it
             was left at. Without this the width would travel from 248px to 0
             over a quarter of a second, so the sidebar would still be seen
             opening on every refresh. The transition goes back in the
             script at the end of the body. */
          remembered.style.transition = 'none';
          remembered.classList.add('is-collapsed');
        } catch (error) {
          /* Storage unavailable (private mode, blocked storage): the sidebar
             simply starts open, and the toggle below still works. */
        }
      })();
