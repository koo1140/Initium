(function () {
      var form = document.getElementById('chat-form');
      var input = document.getElementById('chat-input');
      var pauseBtn = document.getElementById('chat-pause');
      var messages = document.getElementById('chat-messages');
      var empty = document.getElementById('chat-empty');
      var chatLoading = document.getElementById('chat-loading');
      var chatWrap = document.querySelector('.chat-wrap');
      var chatInputArea = document.getElementById('chat-input-area');
      var questionDock = document.getElementById('question-dock');
      var queueBar = document.getElementById('queue-bar');
      var queueList = document.getElementById('queue-list');
      var queueCount = document.getElementById('queue-count');
      var queueToggle = document.getElementById('queue-toggle');
      var queueEdit = document.getElementById('queue-edit');
      var queueForget = document.getElementById('queue-forget');

      var sidebar = document.getElementById('chat-sidebar');
      var chatMain = document.querySelector('.chat-main');
      var sidebarToggle = document.getElementById('sidebar-toggle');
      var sidebarToggleMobile = document.getElementById('sidebar-toggle-mobile');
      var sidebarBackdrop = document.getElementById('chat-sidebar-backdrop');
      var sidebarSearchBtn = document.getElementById('sidebar-search-btn');
      var historyList = document.getElementById('history-list');
      var historyEmpty = document.getElementById('history-empty');

      // One viewport-clamped tooltip covers both static and JS-created controls.
      var chatTooltip = document.createElement('div');
      chatTooltip.className = 'chat-tooltip';
      chatTooltip.setAttribute('role', 'tooltip');
      chatTooltip.setAttribute('aria-hidden', 'true');
      document.body.appendChild(chatTooltip);
      var tooltipTarget = null;
      var tooltipSelector = 'button, a[href], [role="button"], summary, input:not([type="hidden"]), textarea, select';

      function tooltipLabel(target) {
        if (target.hasAttribute('data-no-tooltip')) return '';
        var label = target.getAttribute('data-tooltip') || target.getAttribute('title') || target.getAttribute('aria-label');
        if (!label && target.hasAttribute('aria-labelledby')) {
          label = target.getAttribute('aria-labelledby').split(/\s+/).map(function (id) {
            var labelled = document.getElementById(id);
            return labelled ? labelled.textContent : '';
          }).join(' ');
        }
        if (!label && (target.matches('input, textarea, select'))) {
          label = target.getAttribute('placeholder') || target.getAttribute('name');
        }
        if (!label) label = target.innerText || target.textContent || '';
        label = String(label).replace(/\s+/g, ' ').trim();
        if (!label || label.length > 120 || target.disabled || target.getAttribute('aria-hidden') === 'true') return '';
        if (target.hasAttribute('title')) {
          target.setAttribute('data-tooltip', target.getAttribute('title'));
          target.removeAttribute('title');
        }
        return label;
      }

      function hideChatTooltip() {
        tooltipTarget = null;
        chatTooltip.classList.remove('is-visible');
        chatTooltip.setAttribute('aria-hidden', 'true');
      }

      function showChatTooltip(target) {
        if (window.innerWidth <= 860 || window.matchMedia('(pointer: coarse)').matches) return hideChatTooltip();
        if (!(target instanceof Element) || !target.matches(tooltipSelector) || !target.getClientRects().length) return hideChatTooltip();
        var label = tooltipLabel(target);
        if (!label) return hideChatTooltip();
        tooltipTarget = target;
        chatTooltip.textContent = label;
        chatTooltip.classList.add('is-visible');
        chatTooltip.setAttribute('aria-hidden', 'false');
        var rect = target.getBoundingClientRect();
        var tipRect = chatTooltip.getBoundingClientRect();
        var gutter = 10;
        var left = Math.max(gutter, Math.min(window.innerWidth - tipRect.width - gutter, rect.left + (rect.width - tipRect.width) / 2));
        var gap = 8;
        var roomAbove = rect.top - gutter;
        var roomBelow = window.innerHeight - rect.bottom - gutter;
        var placeAbove = roomAbove >= tipRect.height + gap || roomAbove >= roomBelow;
        var top = placeAbove ? rect.top - tipRect.height - gap : rect.bottom + gap;
        top = Math.max(gutter, Math.min(window.innerHeight - tipRect.height - gutter, top));
        chatTooltip.style.left = left + 'px';
        chatTooltip.style.top = top + 'px';
      }

      document.addEventListener('pointerover', function (event) {
        if (event.pointerType === 'touch') return;
        var target = event.target.closest && event.target.closest(tooltipSelector);
        if (target && target !== tooltipTarget) showChatTooltip(target);
      });
      document.addEventListener('pointerout', function (event) {
        if (!tooltipTarget || (event.relatedTarget && tooltipTarget.contains(event.relatedTarget))) return;
        if (event.target === tooltipTarget || tooltipTarget.contains(event.target)) hideChatTooltip();
      });
      document.addEventListener('focusin', function (event) {
        var target = event.target.closest && event.target.closest('button, a[href], [role="button"], summary');
        if (target) showChatTooltip(target);
      });
      document.addEventListener('focusout', function (event) {
        if (tooltipTarget && (event.target === tooltipTarget || tooltipTarget.contains(event.target))) hideChatTooltip();
      });
      document.addEventListener('input', function (event) {
        if (tooltipTarget === event.target) hideChatTooltip();
      });
      document.addEventListener('scroll', hideChatTooltip, true);
      window.addEventListener('resize', hideChatTooltip);

      function syncSidebarToggle(button, open, label) {
        if (!button) return;
        button.classList.toggle('is-collapsed', !open);
        button.setAttribute('aria-label', label);
        button.setAttribute('data-tooltip', label);
      }

      function sidebarIsMobileLayout() {
        return window.matchMedia('(max-width: 860px)').matches;
      }

      // ---------- The remembered sidebar state ----------
      // The desktop column keeps its state across a reload: the choice is
      // written to localStorage on every open/close and read back on load,
      // so a refresh does not throw the layout away. The phone drawer is
      // NOT part of this - it is a transient overlay and always starts
      // closed. The key is the same one the small script right after the
      // sidebar element reads (it has to run before the first paint).
      var SIDEBAR_COLLAPSED_STORAGE_KEY = 'initium-sidebar-collapsed';

      function readSidebarCollapsedPref() {
        try {
          return localStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === '1';
        } catch (error) {
          return false;
        }
      }

      function writeSidebarCollapsedPref(collapsed) {
        try {
          localStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
        } catch (error) {
          // Storage disabled/full (private mode) - best-effort only: the
          // sidebar still toggles, it just does not survive a reload.
        }
      }

      // Put the remembered state back on the column. The drawer owns
      // .is-collapsed while it is open (it drops the class so the sheet can
      // take the full width of the phone), so the desktop choice is
      // re-applied whenever the layout changes.
      function applySidebarCollapsedPref() {
        if (!sidebar) return;
        if (sidebarIsMobileLayout()) {
          sidebar.classList.remove('is-collapsed');
          return;
        }
        sidebar.classList.toggle('is-collapsed', readSidebarCollapsedPref());
      }

      // The top-bar toggle drives two different states: on mobile the drawer
      // is keyed on .is-open, on desktop the sidebar is keyed on .is-collapsed
      // and starts expanded. Read whichever applies to the current layout so
      // the label always names the action the next click performs.
      function syncTopSidebarToggle() {
        if (!sidebarToggleMobile) return;
        var open = sidebarIsMobileLayout()
          ? sidebar.classList.contains('is-open')
          : !sidebar.classList.contains('is-collapsed');
        syncSidebarToggle(sidebarToggleMobile, open, open ? 'Close sidebar' : 'Open sidebar');
      }

      function syncSidebarOpenState(open) {
        syncSidebarToggle(sidebarToggle, open, open ? 'Collapse sidebar' : 'Expand sidebar');
        syncTopSidebarToggle();
        // Only the desktop column is remembered, and only the desktop
        // toggles reach this function - the drawer never does.
        if (!sidebarIsMobileLayout()) writeSidebarCollapsedPref(!open);
      }

      if (sidebarToggle) {
        sidebarToggle.addEventListener('click', function () {
          sidebar.classList.toggle('is-collapsed');
          syncSidebarOpenState(!sidebar.classList.contains('is-collapsed'));
        });
      }

      /* ---------- Overlay layers ----------
         The mobile drawer, the chat options popup, the rename/delete dialog
         and the settings panel are all overlays: they float above the chat
         and they are dismissed the same way - a tap outside, Escape, or the
         Android Back gesture. Handling that per overlay is what let the Back
         gesture drift: every overlay pushed its own history entry and none
         of them knew about the others, so a Back press could land on a page
         entry and navigate the page away instead of closing the overlay.

         The stack below owns it instead. ONE history entry stands for the
         whole stack, and it always carries the token of the TOP layer:

           - a Back press pops that entry, the top layer closes and the
             entry is re-pushed for the layer underneath, so Back unwinds one
             overlay at a time and never touches the page URL;
           - a page navigation (a conversation, a new chat) replaces the
             overlay entry instead of stacking on top of it, so an overlay
             never leaves a step behind in the history.

         The shield is the other half: while a layer is open a transparent
         full-screen sheet sits just below the top layer and over everything
         else, so a tap on the dim area is swallowed by the overlay instead
         of reaching the chat behind it. */
      var overlayLayers = [];
      var overlayTokenSeq = 0;
      /* The state of the history step the stack owns:
         'none'  - the current entry is a plain page entry;
         'live'  - the current entry is the overlay's own step, so a Back
                   press pops it instead of the page;
         'stale' - the step is dead (every layer closed) but still current:
                   the next URL update replaces it, or it is popped. */
      var overlayEntryState = 'none';
      var overlayEntryToken = null;
      // The last popstate closed an overlay - it was not a page navigation.
      var overlayPopConsumed = false;
      var overlayBackTimer = null;

      function overlayToken() {
        overlayTokenSeq += 1;
        return 'overlay-' + overlayTokenSeq;
      }

      function overlayShield() {
        var shield = document.getElementById('overlay-shield');
        if (!shield) {
          shield = document.createElement('div');
          shield.id = 'overlay-shield';
          shield.className = 'overlay-shield';
          shield.setAttribute('aria-hidden', 'true');
          document.body.appendChild(shield);
        }
        return shield;
      }

      function syncOverlayShield() {
        var shield = overlayShield();
        var top = overlayLayers[overlayLayers.length - 1];
        if (!top || top.id === 'settings') {
          // Settings is a view of the chat column: the sidebar must stay
          // clickable beside it, so it does not put a page-wide shield up.
          shield.classList.remove('is-visible');
          return;
        }
        // One step below the top layer: the sheet covers the page and every
        // layer under it, and leaves the top layer itself clickable.
        shield.style.zIndex = String(top.z - 1);
        shield.classList.add('is-visible');
      }

      function overlayPushEntry() {
        overlayEntryToken = overlayToken();
        window.history.pushState({ initiumOverlay: overlayEntryToken }, '');
        overlayEntryState = 'live';
      }

      function overlayReplaceEntry() {
        overlayEntryToken = overlayToken();
        window.history.replaceState({ initiumOverlay: overlayEntryToken }, '');
        overlayEntryState = 'live';
      }

      function openOverlayLayer(layer) {
        // layer: { id, z, close }
        for (var i = 0; i < overlayLayers.length; i++) {
          if (overlayLayers[i].id === layer.id) return;
        }
        // A layer opening in the same tick as a closing one takes over the
        // step instead of racing it: the pending pop is called off.
        cancelOverlayBack();
        overlayLayers.push(layer);
        if (overlayEntryState === 'none') {
          overlayPushEntry();
        } else {
          // The stack already owns a step: aim it at the new top layer
          // rather than pushing a second step on top of it. A dead step is
          // reused too, so a closed overlay never leaves a step behind.
          overlayReplaceEntry();
        }
        syncOverlayShield();
      }

      function closeOverlayLayer(id) {
        var index = -1;
        for (var i = 0; i < overlayLayers.length; i++) {
          if (overlayLayers[i].id === id) { index = i; break; }
        }
        if (index === -1) return;
        var layer = overlayLayers[index];
        overlayLayers.splice(index, 1);
        if (layer.close) layer.close();
        if (!overlayLayers.length) {
          // The stack is empty, so the step it owns is dead now. The next
          // URL update (a conversation, a new chat) replaces it; if none
          // follows, the scheduled pop removes it the way the Back gesture
          // would.
          if (overlayEntryState === 'live') {
            overlayEntryState = 'stale';
            scheduleOverlayBack();
          }
        } else if (overlayEntryState === 'live') {
          overlayReplaceEntry();
        }
        syncOverlayShield();
      }

      function popTopOverlayLayer() {
        var layer = overlayLayers.pop();
        if (layer && layer.close) layer.close();
        /* The shield sits one step below the top layer, so it has to follow
           the stack down with it. Without this the sheet keeps the z-index of
           the layer that was just popped (599 for the settings panel, 699 for
           a rename prompt) and stays stretched over the whole page: the
           drawer, the chat and every control under it become untappable and
           unswipeable, which is what the Android Back gesture used to
           leave behind. */
        syncOverlayShield();
      }

      // True when the named layer is the one on top of the stack. A layer
      // below another one does not own the taps: they belong to the layer
      // above it.
      function isTopOverlayLayer(id) {
        var top = overlayLayers[overlayLayers.length - 1];
        return !!top && top.id === id;
      }

      function scheduleOverlayBack() {
        if (overlayBackTimer) return;
        overlayBackTimer = setTimeout(function () {
          overlayBackTimer = null;
          // Something else claimed the step in the meantime (a layer opened
          // on top of it, or a URL update replaced it): it must not be
          // popped now.
          if (overlayEntryState !== 'stale' || overlayLayers.length) return;
          var current = window.history.state;
          if (!current || current.initiumOverlay !== overlayEntryToken) return;
          window.history.back();
        }, 0);
      }

      function cancelOverlayBack() {
        if (!overlayBackTimer) return;
        clearTimeout(overlayBackTimer);
        overlayBackTimer = null;
      }

      overlayShield().addEventListener('click', function () {
        // A tap that landed on the shield (the dim area around a layer that
        // does not cover the screen itself) closes the top layer only: the
        // layers below keep their own Back step.
        var top = overlayLayers[overlayLayers.length - 1];
        if (top) closeOverlayLayer(top.id);
      });

      window.addEventListener('popstate', function (event) {
        overlayPopConsumed = false;
        var state = event.state || {};
        if (state.initiumOverlay) {
          // Landed ON an overlay step: a forward traversal back into the
          // overlay. The layers are still open and the page did not move.
          if (!overlayLayers.length) {
            // Nothing is open any more, so the step is dead: it must not sit
            // in the history claiming an overlay, or the next Back press
            // would be read as a navigation and take the chat away.
            window.history.replaceState({ conversationId: state.conversationId }, '');
          }
          overlayPopConsumed = true;
          return;
        }
        if (overlayEntryState === 'live') {
          // The Back gesture popped the overlay's own step. Close the top
          // layer and give the step to the layer underneath, so the next
          // Back press closes that one instead of navigating the page away.
          overlayEntryState = 'none';
          overlayEntryToken = null;
          popTopOverlayLayer();
          if (overlayLayers.length) overlayPushEntry();
          overlayPopConsumed = true;
          return;
        }
        if (overlayEntryState === 'stale') {
          // The dead step was popped (by the scheduled pop or by the user):
          // the page is where it was, so this is not a navigation.
          overlayEntryState = 'none';
          overlayEntryToken = null;
          overlayPopConsumed = true;
          return;
        }
        // A plain navigation. An overlay that is still open has lost its
        // step (a URL update consumed it), so it cannot survive the move.
        if (overlayLayers.length) {
          while (overlayLayers.length) popTopOverlayLayer();
          overlayPopConsumed = true;
        }
      });

      /* The mobile drawer is one of the overlay layers: it owns a history
         step, so the Android Back gesture closes it instead of navigating
         the page away, and it sits on the shield, so a tap around it never
         reaches the chat underneath. */
      var mobileSidebarOpen = false;

      function hideMobileSidebar() {
        sidebar.classList.remove('is-open');
        sidebar.classList.remove('is-dragging');
        sidebar.style.removeProperty('transform');
        if (sidebarBackdrop) {
          sidebarBackdrop.classList.remove('is-visible');
          sidebarBackdrop.classList.remove('is-dragging');
          sidebarBackdrop.style.removeProperty('opacity');
        }
        syncTopSidebarToggle();
        if (sidebarToggleMobile) sidebarToggleMobile.setAttribute('aria-expanded', 'false');
      }

      var drawerLayer = {
        id: 'sidebar',
        z: 100,
        close: function () {
          mobileSidebarOpen = false;
          hideMobileSidebar();
        }
      };

      function openMobileSidebar() {
        sidebar.classList.remove('is-collapsed');
        sidebar.classList.add('is-open');
        if (sidebarBackdrop) sidebarBackdrop.classList.add('is-visible');
        if (!mobileSidebarOpen) {
          mobileSidebarOpen = true;
          openOverlayLayer(drawerLayer);
        }
        syncSidebarToggle(sidebarToggle, true, 'Collapse sidebar');
        syncTopSidebarToggle();
        if (sidebarToggleMobile) sidebarToggleMobile.setAttribute('aria-expanded', 'true');
      }

      function closeMobileSidebar() {
        /* The manager owns the history: a close that goes with a URL update
           (a conversation opens, the layout changes) leaves the step for
           that update to replace, and a user dismissal pops it, the way the
           Back gesture would. */
        closeOverlayLayer('sidebar');
      }

      // The layout the window was in the last time it was looked at, so the
      // resize handler can tell a breakpoint crossing from an ordinary
      // resize.
      var lastSidebarLayoutWasMobile = sidebarIsMobileLayout();

      if (sidebarToggleMobile) {
        // Sync the initial button state with the sidebar: expanded on desktop,
        // a closed drawer on mobile.
        applySidebarCollapsedPref();
        // The load-time restore runs with the transition switched off (the
        // small script next to the sidebar element does that, so the column
        // is already at its remembered width in the first frame). The normal
        // transition goes back now: the column does not move, so nothing
        // animates and every later toggle still does.
        sidebar.style.removeProperty('transition');
        syncTopSidebarToggle();
        sidebarToggleMobile.addEventListener('click', function () {
          if (sidebarIsMobileLayout()) {
            if (sidebar.classList.contains('is-open')) closeMobileSidebar();
            else openMobileSidebar();
          } else {
            sidebar.classList.toggle('is-collapsed');
            syncSidebarOpenState(!sidebar.classList.contains('is-collapsed'));
          }
        });
        window.addEventListener('resize', function () {
          // Crossing the breakpoint swaps which class drives the sidebar, so
          // the label has to be re-read from the new one - and an open drawer
          // has no desktop meaning: the sidebar returns to being inline and
          // expanded, so the drawer is dismissed like a user action would.
          // The immediate hide keeps the fixed drawer's dim from flashing
          // over the desktop layout before the popping entry is accounted
          // for below.
          var mobile = sidebarIsMobileLayout();
          if (!mobile && sidebar.classList.contains('is-open')) {
            hideMobileSidebar();
            closeMobileSidebar();
          }
          // The remembered desktop state is put back when the window crosses
          // back into the desktop layout, and the collapse class is dropped
          // on the phone, where the drawer is a full-width sheet. Only a
          // crossing counts: a plain resize must not undo a choice the user
          // just made (the stored value is not written when storage is
          // unavailable, so it can lag behind the column).
          if (mobile !== lastSidebarLayoutWasMobile) {
            lastSidebarLayoutWasMobile = mobile;
            applySidebarCollapsedPref();
          }
          syncTopSidebarToggle();
        });
      }

      // Long chat titles. The pill shows one clipped line that widens into
      // any available space; a longer string overflows that box and the box
      // scrolls sideways (wheel, trackpad, or by dragging the text) so the
      // title is never shortened with an ellipsis. The title is a static
      // label: it never expands, has no hover preview and no date.
      var chatTopLeftPill = document.querySelector('.chat-top-actions.chat-top-left');
      var chatTopTitleBox = document.getElementById('chat-top-title');
      if (chatTopLeftPill && chatTopTitleBox) {
        // A title that overflows is draggable, so the scroll affordance is
        // discoverable. The flag follows the text and the pill's width.
        var lastTitleText = chatTopTitleBox.textContent;
        function syncTitleScrollable() {
          if (chatTopTitleBox.textContent !== lastTitleText) {
            // A different title starts at its beginning.
            lastTitleText = chatTopTitleBox.textContent;
            chatTopTitleBox.scrollLeft = 0;
          }
          var overflowing = chatTopTitleBox.scrollWidth > chatTopTitleBox.clientWidth + 1;
          chatTopTitleBox.classList.toggle('is-scrollable', overflowing);
        }
        syncTitleScrollable();
        // The title text is swapped on every conversation change.
        if (window.MutationObserver) {
          new MutationObserver(syncTitleScrollable).observe(chatTopTitleBox, { childList: true, characterData: true, subtree: true });
        }
        // The pill (and with it the title box) resizes with the viewport.
        if (window.ResizeObserver) {
          new ResizeObserver(syncTitleScrollable).observe(chatTopLeftPill);
        } else {
          window.addEventListener('resize', syncTitleScrollable);
        }
        chatTopTitleBox.addEventListener('wheel', function (event) {
          // Native horizontal scrolling only answers shift+wheel and
          // trackpads; translate a plain vertical wheel into horizontal
          // travel so a mouse user can read a clipped title. At either end
          // the page keeps scrolling naturally.
          var maxScroll = chatTopTitleBox.scrollWidth - chatTopTitleBox.clientWidth;
          if (maxScroll <= 0) return;
          if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
          var atStart = chatTopTitleBox.scrollLeft <= 0;
          var atEnd = chatTopTitleBox.scrollLeft >= maxScroll;
          if ((event.deltaY < 0 && atStart) || (event.deltaY > 0 && atEnd)) return;
          event.preventDefault();
          chatTopTitleBox.scrollLeft = Math.min(maxScroll, Math.max(0, chatTopTitleBox.scrollLeft + event.deltaY));
        }, { passive: false });
        // Drag the title sideways to read the rest. Mouse only - touch
        // keeps its native swipe so the page can still be scrolled.
        var titleDrag = null;
        chatTopTitleBox.addEventListener('pointerdown', function (event) {
          if (event.pointerType !== 'mouse' || event.button !== 0) return;
          if (chatTopTitleBox.scrollWidth <= chatTopTitleBox.clientWidth) return;
          titleDrag = { id: event.pointerId, x: event.clientX, left: chatTopTitleBox.scrollLeft };
          chatTopTitleBox.classList.add('is-dragging');
          chatTopTitleBox.setPointerCapture(event.pointerId);
          event.preventDefault();
        });
        chatTopTitleBox.addEventListener('pointermove', function (event) {
          if (!titleDrag || event.pointerId !== titleDrag.id) return;
          var maxScroll = chatTopTitleBox.scrollWidth - chatTopTitleBox.clientWidth;
          chatTopTitleBox.scrollLeft = Math.min(maxScroll, Math.max(0, titleDrag.left - (event.clientX - titleDrag.x)));
        });
        function endTitleDrag(event) {
          if (!titleDrag || (event && event.pointerId !== titleDrag.id)) return;
          titleDrag = null;
          chatTopTitleBox.classList.remove('is-dragging');
        }
        chatTopTitleBox.addEventListener('pointerup', endTitleDrag);
        chatTopTitleBox.addEventListener('pointercancel', endTitleDrag);
      }

      /* ---------- Context meter (the header pill) ----------
         The pill on the right of the header shows how full the model's
         context window is for the open chat. While the assistant works, a
         small loader and label sit in front of the meter. Clicking the pill
         opens a compact popover with a simple input / tools / output
         breakdown. The old activity log is gone; this meter is the pill's
         only job. */
      var contextToggle = document.getElementById('context-toggle');
      var contextMenu = document.getElementById('context-menu');
      var contextLabel = document.getElementById('context-label');
      var contextLoader = document.getElementById('context-loader');
      var contextMeter = document.getElementById('context-meter');
      var contextRingProgress = document.getElementById('context-ring-progress');
      var contextTokens = document.getElementById('context-tokens');
      var contextPercent = document.getElementById('context-percent');
      var contextHeadValue = document.getElementById('context-head-value');
      var contextChart = document.getElementById('context-chart');
      var contextLegend = document.getElementById('context-legend');
      var contextNote = document.getElementById('context-note');
      var contextSessionHeadValue = document.getElementById('context-session-head-value');
      var contextSessionChart = document.getElementById('context-session-chart');
      var contextSessionLegend = document.getElementById('context-session-legend');

      // The two header pills are moved out of the 66px header strip and into
      // the chat main box, so they can be snapped to any corner of the
      // conversation area.
      if (chatMain) {
        [chatTopLeftPill, contextToggle].forEach(function (pill) {
          if (!pill || pill.parentElement === chatMain) return;
          chatMain.appendChild(pill);
          pill.classList.add('chat-corner-pill');
        });
        if (contextMenu && contextMenu.parentElement !== chatMain) {
          chatMain.appendChild(contextMenu);
        }
        if (chatTopLeftPill) chatTopLeftPill.setAttribute('data-pill', 'left');
        if (contextToggle) contextToggle.setAttribute('data-pill', 'activity');
      }

      // ---------- Movable header pills ----------
      var PILL_LAYOUT_KEY = 'initium-pill-layout';
      var PILL_CORNERS = ['tl', 'tr', 'bl', 'br'];
      var PILL_STACKS = ['rows', 'inline'];
      var pillLayout = { left: 'tl', activity: 'tr', order: ['left', 'activity'], stack: 'rows' };
      try {
        var savedPillLayout = JSON.parse(localStorage.getItem(PILL_LAYOUT_KEY) || 'null');
        if (savedPillLayout && PILL_CORNERS.indexOf(savedPillLayout.left) !== -1 &&
            PILL_CORNERS.indexOf(savedPillLayout.activity) !== -1) {
          pillLayout.left = savedPillLayout.left;
          pillLayout.activity = savedPillLayout.activity;
          if (Array.isArray(savedPillLayout.order) &&
              savedPillLayout.order.indexOf('left') !== -1 &&
              savedPillLayout.order.indexOf('activity') !== -1) {
            pillLayout.order = savedPillLayout.order;
          }
          if (PILL_STACKS.indexOf(savedPillLayout.stack) !== -1) {
            pillLayout.stack = savedPillLayout.stack;
          }
        }
      } catch (error) {
        // A malformed saved layout falls back to the defaults above.
      }

      // Hide an element with the hidden attribute. SVG elements have no
      // .hidden property, so the attribute is the only reliable switch.
      function setHidden(element, hidden) {
        if (!element) return;
        if (hidden) element.setAttribute('hidden', '');
        else element.removeAttribute('hidden');
      }

      var contextWindowTokens = 1000000;
      var contextState = null;
      var sessionState = null;
      var liveContext = null;
      var liveContextFrame = null;
      var contextMenuOpen = false;
      var contextBusyCount = 0;

      // One token estimate rule shared by every part of the simplified meter.
      // Images are counted as a flat 800 tokens instead of measuring their
      // base64 payload.
      function contextEstimateTokens(value) {
        if (value == null || value === '') return 0;
        if (typeof value === 'string') return value ? Math.max(1, Math.ceil(value.length / 4)) : 0;
        if (Array.isArray(value)) {
          return value.reduce(function (total, item) { return total + contextEstimateTokens(item); }, 0);
        }
        if (typeof value === 'object') {
          if (value.type === 'image_url') return 800;
          if (typeof value.dataUrl === 'string' && value.dataUrl.indexOf('data:image/') === 0) return 800;
          if (value.type === 'text' && typeof value.text === 'string') return contextEstimateTokens(value.text);
          try {
            var text = JSON.stringify(value);
            return text ? Math.max(1, Math.ceil(text.length / 4)) : 0;
          } catch (error) {
            return 0;
          }
        }
        return contextEstimateTokens(String(value));
      }

      function contextMessageTokens(message) {
        if (!message) return 0;
        var tokens = contextEstimateTokens(message.content);
        if (Array.isArray(message.images)) tokens += message.images.length * 800;
        return tokens;
      }

      function estimateConversationTokens(messages) {
        if (!Array.isArray(messages) || !messages.length) return null;
        // System prompt + tool schemas ride with every request but are not
        // messages. This constant keeps the estimate honest before the first
        // real usage report arrives. Assistant replies and tool calls are
        // Output; only tool results are Tools, never Input.
        var input = 2200;
        var tool = 0;
        var output = 0;
        messages.forEach(function (message) {
          if (!message) return;
          if (message.role === 'assistant') {
            output += contextEstimateTokens(message.content);
            if (Array.isArray(message.toolCalls)) {
              message.toolCalls.forEach(function (call) {
                output += contextEstimateTokens({ name: call && call.name, args: call && call.args });
                tool += contextEstimateTokens(call && call.result);
              });
            }
          } else {
            input += contextMessageTokens(message);
          }
        });
        return { input: input, tool: tool, output: output, max: contextWindowTokens, real: false };
      }

      function makeContextReading(input, tool, output, max, real) {
        var safeMax = Number(max) > 0 ? Number(max) : (contextWindowTokens || 1000000);
        var safeInput = Math.max(0, Number(input) || 0);
        var safeTool = Math.max(0, Number(tool) || 0);
        var safeOutput = Math.max(0, Number(output) || 0);
        var total = safeInput + safeTool + safeOutput;
        return {
          input: safeInput,
          tool: safeTool,
          output: safeOutput,
          total: total,
          max: safeMax,
          percent: safeMax > 0 ? (total / safeMax) * 100 : 0,
          real: Boolean(real),
        };
      }

      function makeSessionReading(input, tool, output, thinking) {
        var safeInput = Math.max(0, Number(input) || 0);
        var safeTool = Math.max(0, Number(tool) || 0);
        var safeOutput = Math.max(0, Number(output) || 0);
        var safeThinking = Math.max(0, Number(thinking) || 0);
        return {
          input: safeInput,
          tool: safeTool,
          output: safeOutput,
          thinking: safeThinking,
          total: safeInput + safeTool + safeOutput + safeThinking,
        };
      }

      function normalizeSessionUsage(value, fallback) {
        if (!value || typeof value !== 'object') return fallback || null;
        var hasField = value.inputTokens != null || value.toolTokens != null
          || value.outputTokens != null || value.thinkingTokens != null
          || value.input != null || value.tool != null
          || value.output != null || value.thinking != null;
        if (!hasField) return fallback || null;
        return makeSessionReading(
          value.inputTokens != null ? value.inputTokens : value.input,
          value.toolTokens != null ? value.toolTokens : value.tool,
          value.outputTokens != null ? value.outputTokens : value.output,
          value.thinkingTokens != null ? value.thinkingTokens : value.thinking,
        );
      }

      function applyConversationContext(data) {
        if (!data) { contextState = null; sessionState = null; return; }
        var windowTokens = Number(data.contextWindow);
        if (isFinite(windowTokens) && windowTokens > 0) contextWindowTokens = windowTokens;
        var saved = data.context;
        var estimated = null;
        if (saved && typeof saved === 'object') {
          var input = Number(saved.input);
          var tool = Number(saved.tool);
          var output = Number(saved.output);
          if (isFinite(input) || isFinite(tool)) {
            contextState = makeContextReading(
              isFinite(input) ? input : 0,
              isFinite(tool) ? tool : 0,
              isFinite(output) ? output : 0,
              Number(saved.maxTokens) > 0 ? Number(saved.maxTokens) : contextWindowTokens,
              saved.real !== false,
            );
          }
        }
        if (!contextState) {
          estimated = estimateConversationTokens(data.messages || []);
          contextState = estimated
            ? makeContextReading(estimated.input, estimated.tool, estimated.output, estimated.max, false)
            : null;
        }
        // The cumulative session breakdown is summed on the server from the
        // saved replies, so it survives reloads and retries/edits without
        // double-counting. Older responses fall back to the snapshot stored
        // in the context activity, or a local estimate.
        var savedSession = normalizeSessionUsage(data.sessionUsage, null)
          || normalizeSessionUsage(saved && saved.session, null);
        if (savedSession) {
          sessionState = savedSession;
        } else {
          if (!estimated) estimated = estimateConversationTokens(data.messages || []);
          sessionState = estimated
            ? makeSessionReading(estimated.input, estimated.tool, estimated.output, 0)
            : makeSessionReading(0, 0, 0, 0);
        }
      }

      function currentContextReading() {
        if (liveContext) {
          var prompt = liveContext.prompt;
          var input = prompt ? prompt.input : liveContext.estimateInput;
          var tool = liveContext.tool;
          var max = (prompt && prompt.max) || contextWindowTokens || 1000000;
          var output = liveContext.output;
          return makeContextReading(input, tool, output, max, prompt ? prompt.real : false);
        }
        return contextState;
      }

      function currentSessionReading() {
        var base = liveContext && liveContext.session
          ? liveContext.session
          : (sessionState || makeSessionReading(0, 0, 0, 0));
        var extraOutput = liveContext && liveContext.streamChars > 0
          ? Math.ceil(liveContext.streamChars / 4)
          : 0;
        var extraThinking = liveContext && liveContext.thinkingChars > 0
          ? Math.ceil(liveContext.thinkingChars / 4)
          : 0;
        return makeSessionReading(base.input, base.tool, base.output + extraOutput, base.thinking + extraThinking);
      }

      function contextMeterHasChat() {
        return Boolean(currentConversationId) || Boolean(liveContext) || Boolean(contextState);
      }

      // Start a live estimate for the turn that is about to be sent. The
      // provider's real usage reading replaces the estimate as soon as each
      // model round completes.
      function beginLiveContext(message, options) {
        options = options || {};
        var messages = conversationMessageSnapshots[currentConversationId];
        var historyEstimate = estimateConversationTokens(messages);
        var tokens = historyEstimate ? historyEstimate.input : 2200;
        if (options.includeSource !== false) {
          tokens += contextEstimateTokens(message);
          if (Array.isArray(options.images)) tokens += options.images.length * 800;
        }
        var baseOutput = historyEstimate ? historyEstimate.output : 0;
        liveContext = {
          generation: viewGeneration,
          prompt: null,
          estimateInput: tokens,
          tool: historyEstimate ? historyEstimate.tool : 0,
          output: baseOutput,
          baseOutput: baseOutput,
          streamChars: 0,
          thinkingChars: 0,
          countedTools: {},
          session: sessionState
            ? makeSessionReading(sessionState.input, sessionState.tool, sessionState.output, sessionState.thinking)
            : makeSessionReading(0, 0, 0, 0),
        };
        scheduleLiveContextPaint();
      }

      function clearLiveContext(generation) {
        if (!liveContext) return;
        if (generation != null && liveContext.generation !== generation) return;
        liveContext = null;
        scheduleLiveContextPaint();
      }

      function settleLiveContext(generation) {
        if (!liveContext) return;
        if (generation != null && liveContext.generation !== generation) return;
        var reading = currentContextReading();
        if (reading) {
          contextState = makeContextReading(reading.input, reading.tool, reading.output, reading.max, reading.real);
        }
        var session = currentSessionReading();
        if (session) {
          sessionState = makeSessionReading(session.input, session.tool, session.output, session.thinking);
        }
        liveContext = null;
        scheduleLiveContextPaint();
      }

      function setLiveContextPrompt(context) {
        if (!liveContext || !context || typeof context !== 'object') return;
        var input = Number(context.inputTokens);
        var tool = Number(context.toolTokens);
        var output = Number(context.outputTokens);
        var max = Number(context.maxTokens);
        if (isFinite(max) && max > 0) contextWindowTokens = max;
        liveContext.prompt = {
          input: isFinite(input) ? Math.max(0, input) : 0,
          tool: isFinite(tool) ? Math.max(0, tool) : 0,
          output: isFinite(output) ? Math.max(0, output) : 0,
          max: isFinite(max) && max > 0 ? max : contextWindowTokens,
          real: context.real !== false,
        };
        liveContext.tool = liveContext.prompt.tool;
        liveContext.baseOutput = liveContext.prompt.output;
        liveContext.output = liveContext.baseOutput;
        liveContext.streamChars = 0;
        liveContext.thinkingChars = 0;
        var session = normalizeSessionUsage(context.session, null);
        if (session) liveContext.session = session;
        scheduleLiveContextPaint();
      }

      function resetLiveContextRound() {
        if (!liveContext) return;
        liveContext.streamChars = 0;
        liveContext.thinkingChars = 0;
        liveContext.output = liveContext.baseOutput;
      }

      function addLiveContextTool(call, key) {
        if (!liveContext || !call) return;
        if (key) {
          if (liveContext.countedTools[key]) return;
          liveContext.countedTools[key] = true;
        }
        // The tool payload joins the next prompt, so anticipate it in the
        // tools slice until the next API reading replaces the estimate.
        liveContext.tool += contextEstimateTokens({ args: call.args, result: call.result });
        scheduleLiveContextPaint();
      }

      function addLiveContextOutput(piece) {
        if (!liveContext || piece == null || piece === '') return;
        liveContext.streamChars += String(piece).length;
        liveContext.output = liveContext.baseOutput + Math.ceil(liveContext.streamChars / 4);
        scheduleLiveContextPaint();
      }

      function setLiveContextOutputText(text) {
        if (!liveContext || text == null) return;
        liveContext.streamChars = String(text).length;
        liveContext.output = liveContext.baseOutput + Math.ceil(liveContext.streamChars / 4);
        scheduleLiveContextPaint();
      }

      function addLiveContextThinking(piece) {
        if (!liveContext || piece == null || piece === '') return;
        liveContext.thinkingChars += String(piece).length;
        scheduleLiveContextPaint();
      }

      function scheduleLiveContextPaint() {
        if (liveContextFrame !== null) return;
        liveContextFrame = requestAnimationFrame(function () {
          liveContextFrame = null;
          paintContextUsage();
        });
      }

      function beginContextBusy() {
        contextBusyCount += 1;
        paintContextUsage();
      }

      function endContextBusy() {
        if (contextBusyCount > 0) contextBusyCount -= 1;
        paintContextUsage();
      }

      function contextPercentText(value) {
        var percent = Number(value);
        if (!isFinite(percent) || percent < 0) percent = 0;
        return percent.toFixed(1) + '%';
      }

      function contextLegendLabel(key) {
        return translate('context.' + key);
      }

      function paintContextSegments(container, reading, keys, scale) {
        if (!container) return;
        var safeScale = Math.max(Number(scale) || 0, 1);
        container.querySelectorAll('[data-context-kind]').forEach(function (segment) {
          var key = segment.getAttribute('data-context-kind');
          if (keys.indexOf(key) === -1) {
            segment.hidden = true;
            segment.style.width = '0%';
            return;
          }
          var tokens = reading[key] || 0;
          segment.hidden = tokens <= 0;
          segment.style.width = tokens > 0 ? (tokens / safeScale * 100) + '%' : '0%';
          if (tokens > 0) segment.setAttribute('title', contextLegendLabel(key) + ' · ' + formatCompactNumber(tokens));
          else segment.removeAttribute('title');
        });
      }

      function paintContextLegend(container, reading, keys) {
        if (!container) return;
        container.textContent = '';
        keys.forEach(function (key) {
          var tokens = reading[key] || 0;
          var item = document.createElement('span');
          item.className = 'context-legend-item' + (tokens > 0 ? '' : ' is-empty');
          item.setAttribute('data-context-kind', key);
          var top = document.createElement('span');
          top.className = 'context-legend-top';
          var dot = document.createElement('span');
          dot.className = 'context-legend-dot';
          dot.setAttribute('aria-hidden', 'true');
          var label = document.createElement('span');
          label.textContent = contextLegendLabel(key);
          top.appendChild(dot);
          top.appendChild(label);
          var value = document.createElement('span');
          value.className = 'context-legend-value';
          value.textContent = formatCompactNumber(tokens);
          item.appendChild(top);
          item.appendChild(value);
          container.appendChild(item);
        });
      }

      function paintContextUsage() {
        if (!contextToggle) return;
        var hasChat = contextMeterHasChat();
        var busy = contextBusyCount > 0;
        var paused = busy && Boolean(agentPaused);
        setHidden(contextToggle, !hasChat && !busy);
        if (!hasChat && contextMenuOpen) setContextMenuOpen(false);
        setHidden(contextLoader, !busy || paused);
        setHidden(contextLabel, !busy);
        if (contextLabel) contextLabel.textContent = busy ? translate(paused ? 'context.paused' : 'context.working') : '';
        if (contextToggle) contextToggle.classList.toggle('is-paused', paused);
        setHidden(contextMeter, !hasChat);
        if (!hasChat) {
          if (typeof layoutPills === 'function') layoutPills();
          return;
        }

        var reading = currentContextReading() || makeContextReading(0, 0, 0, contextWindowTokens, false);
        var percentText = contextPercentText(reading.percent);
        var usedText = formatCompactNumber(reading.total);
        var maxText = formatCompactNumber(reading.max);
        if (contextTokens) contextTokens.textContent = usedText;
        if (contextPercent) contextPercent.textContent = percentText;
        contextToggle.setAttribute('aria-label', translate('context.usageLabel', {
          used: formatTokenCount(reading.total),
          max: formatTokenCount(reading.max),
          percent: percentText,
        }));

        if (contextRingProgress) {
          var ringLength = Math.max(0, Math.min(100, reading.max > 0 ? (reading.total / reading.max) * 100 : 0));
          contextRingProgress.style.strokeDasharray = ringLength + ' 100';
        }
        if (contextHeadValue) {
          contextHeadValue.textContent = usedText + ' / ' + maxText + ' · ' + percentText;
        }
        var windowKeys = ['input', 'tool', 'output'];
        var scale = Math.max(reading.max, reading.total, 1);
        if (contextChart) {
          contextChart.setAttribute('aria-label', translate('context.chartLabel', {
            input: formatTokenCount(reading.input),
            output: formatTokenCount(reading.output),
            tool: formatTokenCount(reading.tool),
          }));
          paintContextSegments(contextChart, reading, windowKeys, scale);
        }
        paintContextLegend(contextLegend, reading, windowKeys);
        if (contextNote) {
          contextNote.textContent = reading.real
            ? translate('context.noteReal')
            : translate('context.noteEstimated');
        }

        var session = currentSessionReading() || makeSessionReading(0, 0, 0, 0);
        var sessionKeys = ['input', 'tool', 'output', 'thinking'];
        if (contextSessionHeadValue) {
          var sessionTotalText = formatCompactNumber(session.total) + ' ' + translate('usage.tokensSuffix');
          contextSessionHeadValue.textContent = sessionTotalText;
          contextSessionHeadValue.setAttribute('title', formatTokenCount(session.total) + ' ' + translate('usage.tokensSuffix'));
        }
        if (contextSessionChart) {
          contextSessionChart.setAttribute('aria-label', translate('context.sessionChartLabel', {
            input: formatTokenCount(session.input),
            tool: formatTokenCount(session.tool),
            output: formatTokenCount(session.output),
            thinking: formatTokenCount(session.thinking),
          }));
          paintContextSegments(contextSessionChart, session, sessionKeys, session.total);
        }
        paintContextLegend(contextSessionLegend, session, sessionKeys);
        if (typeof layoutPills === 'function') layoutPills();
      }

      // Open/close the compact context popover.
      function setContextMenuOpen(open) {
        contextMenuOpen = open;
        setHidden(contextMenu, !open);
        if (contextToggle) contextToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        if (open) {
          paintContextUsage();
          if (contextMenu) contextMenu.scrollTop = 0;
          if (typeof positionActivityMenu === 'function') positionActivityMenu();
        }
      }

      if (contextToggle) {
        contextToggle.addEventListener('click', function (event) {
          event.stopPropagation();
          setContextMenuOpen(!contextMenuOpen);
        });
      }
      document.addEventListener('click', function (event) {
        if (!contextMenuOpen) return;
        var insideMenu = contextMenu && contextMenu.contains(event.target);
        var insidePill = contextToggle && contextToggle.contains(event.target);
        if (!insideMenu && !insidePill) setContextMenuOpen(false);
      });
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && contextMenuOpen) setContextMenuOpen(false);
      });

      // Remove a stale operation/activity popup from older shells if present.
      function closeTurnActivityMenu() {}
      function refreshChatActionAvailability() {}
      function refreshModelPickerLabel() {}

      paintContextUsage();

      // ---------- Corner-snapping pills ----------
      function pillElement(name) {
        return name === 'left' ? chatTopLeftPill : contextToggle;
      }

      function pillNameFor(element) {
        return element === chatTopLeftPill ? 'left' : 'activity';
      }

      function desktopPillLayout() {
        // Corner placement is a layout choice, not a pointer-capability
        // choice. Some desktop webviews report a coarse/missing pointer, and
        // the old check silently disabled dragging and forced top corners
        // exactly there. Always allow it; touch drags are handled by the
        // pointer events too (with touch-action: none on the pill).
        return true;
      }

      function savePillLayout() {
        try {
          localStorage.setItem(PILL_LAYOUT_KEY, JSON.stringify(pillLayout));
        } catch (error) {
          // Storage is optional; the layout still works for this session.
        }
      }

      function clonePillLayout(layout) {
        return {
          left: layout.left,
          activity: layout.activity,
          order: layout.order.slice(),
          stack: layout.stack,
        };
      }

      function applyPillLayout(layout) {
        pillLayout.left = layout.left;
        pillLayout.activity = layout.activity;
        pillLayout.order = layout.order.slice();
        pillLayout.stack = layout.stack;
      }

      // The slot each pill occupies, in chat-main coordinates. The two pills
      // share a corner by stacking vertically: order[0] sits nearest the
      // corner, order[1] just inside it. Bottom corners stack upward so the
      // group grows away from the composer instead of into it.
      // A layout can be passed in to measure a prospective drop without
      // committing it (the drag preview does exactly that).
      function pillSlot(name, layout) {
        var pill = pillElement(name);
        if (!pill || !chatMain) return null;
        layout = layout || pillLayout;
        var width = pill.offsetWidth || 0;
        var height = pill.offsetHeight || 0;
        var corner = desktopPillLayout()
          ? layout[name]
          : (name === 'left' ? 'tl' : 'tr');
        var sameCorner = desktopPillLayout() && layout.left === layout.activity;
        var index = sameCorner ? Math.max(0, layout.order.indexOf(name)) : 0;
        var stack = sameCorner ? layout.stack : 'rows';
        var gap = 8;
        var sidePad = desktopPillLayout() ? 16 : 12;
        var topPad = desktopPillLayout() ? 14 : 12;
        var bottomPad = desktopPillLayout() ? 14 : 12;
        var inlineOffset = 0;
        if (stack === 'inline' && index > 0) {
          layout.order.slice(0, index).forEach(function (otherName) {
            var other = pillElement(otherName);
            inlineOffset += (other ? other.offsetWidth : 0) + gap;
          });
        }
        var x;
        if (corner.charAt(1) === 'l') {
          x = sidePad + inlineOffset;
        } else {
          x = Math.max(sidePad, chatMain.clientWidth - width - sidePad - 2 - inlineOffset);
        }
        var y;
        if (corner.charAt(0) === 't') {
          y = topPad + (stack === 'rows' ? index * (height + gap) : 0);
        } else {
          y = chatMain.clientHeight - bottomPad - height - (stack === 'rows' ? index * (height + gap) : 0);
        }
        return { x: Math.max(8, x), y: Math.max(8, y), corner: corner };
      }

      // What a drop at this point would do, worked out without saving
      // anything: the corner it would take and the layout that would put it
      // there. The drag preview and the actual release both read this, so
      // the ghost cannot promise one slot while the pill lands in another.
      function resolvePillDrop(name, centerX, centerY, width, height, startLayout) {
        // Brought back onto the slot it started in: restore the exact
        // layout the drag began with. Recomputing it would read that spot
        // as a drop onto the sibling whenever the two share a corner, and
        // could flip their order or stack even though the pill came home.
        if (startLayout) {
          var home = pillSlot(name, startLayout);
          if (home && Math.hypot(
            centerX - (home.x + width / 2),
            centerY - (home.y + height / 2)
          ) <= 24) {
            return { corner: home.corner, layout: clonePillLayout(startLayout), slot: home };
          }
        }

        var best = null;
        PILL_CORNERS.forEach(function (corner) {
          var cornerX = corner.charAt(1) === 'l' ? 16 + width / 2 : chatMain.clientWidth - 18 - width / 2;
          var bottomPad = 14;
          var cornerY = corner.charAt(0) === 't' ? 14 + height / 2 : chatMain.clientHeight - bottomPad - height / 2;
          var distance = Math.hypot(centerX - cornerX, centerY - cornerY);
          if (!best || distance < best.distance) best = { corner: corner, distance: distance };
        });
        var layout = clonePillLayout(pillLayout);
        if (!best) return { corner: null, layout: layout, slot: null };
        var otherName = name === 'left' ? 'activity' : 'left';
        var other = pillElement(otherName);
        if (other && desktopPillLayout() && best.corner === layout[otherName]) {
          var otherRect = other.getBoundingClientRect();
          var mainRect = chatMain.getBoundingClientRect();
          var otherCenterX = otherRect.left + otherRect.width / 2 - mainRect.left;
          var otherCenterY = otherRect.top + otherRect.height / 2 - mainRect.top;
          var dx = centerX - otherCenterX;
          var dy = centerY - otherCenterY;
          // Inline is the easy/expected result when dropping one pill onto
          // the other. Rows need a deliberate vertical drop above or below.
          var useInline = Math.abs(dy) < 24 || Math.abs(dx) >= Math.abs(dy);
          layout.stack = useInline ? 'inline' : 'rows';
          var closerToCorner;
          if (useInline) {
            closerToCorner = best.corner.charAt(1) === 'l' ? dx <= 0 : dx >= 0;
          } else {
            closerToCorner = best.corner.charAt(0) === 't' ? dy <= 0 : dy >= 0;
          }
          layout.order = closerToCorner
            ? [name, otherName]
            : [otherName, name];
        }
        layout[name] = best.corner;
        return { corner: best.corner, layout: layout, slot: pillSlot(name, layout) };
      }

      // A pill in a bottom corner must not sit on top of the composer, so
      // the chat column reserves a bottom band while one is down there.
      // Two bottom pills stacked in rows reserve two rows; inline needs one.
      function layoutPills() {
        if (!chatMain) return;
        // The bottom corners share the composer's band; they must not push
        // the input bar upward. Clear any padding reserved by an older build.
        if (chatMain.style.paddingBottom) chatMain.style.removeProperty('padding-bottom');
        ['left', 'activity'].forEach(function (name) {
          var pill = pillElement(name);
          if (!pill) return;
          var slot = pillSlot(name);
          if (!slot) return;
          pill.setAttribute('data-corner', slot.corner);
          if (pill.classList.contains('is-pill-dragging') || pill.classList.contains('is-pill-snapping')) return;
          pill.style.left = slot.x + 'px';
          pill.style.top = slot.y + 'px';
          pill.style.right = 'auto';
          pill.style.bottom = 'auto';
        });
        positionActivityMenu();
      }

      // The context popover belongs to the meter pill, so it follows it to
      // whichever corner it was dropped in and flips above the pill when
      // there is no room below.
      function positionActivityMenu() {
        if (!contextMenuOpen || !contextMenu || !contextToggle || !chatMain) return;
        var mainRect = chatMain.getBoundingClientRect();
        var pillRect = contextToggle.getBoundingClientRect();
        contextMenu.style.maxHeight = Math.max(160, Math.min(440, chatMain.clientHeight - 24)) + 'px';
        var menuWidth = contextMenu.offsetWidth || 300;
        var menuHeight = contextMenu.offsetHeight || 0;
        var left = pillRect.left - mainRect.left;
        if (left + menuWidth > chatMain.clientWidth - 12) {
          left = Math.max(12, chatMain.clientWidth - menuWidth - 12);
        }
        var top = pillRect.bottom - mainRect.top + 8;
        if (top + menuHeight > chatMain.clientHeight - 12) {
          top = Math.max(12, pillRect.top - mainRect.top - menuHeight - 8);
        }
        contextMenu.style.left = left + 'px';
        contextMenu.style.top = top + 'px';
        contextMenu.style.right = 'auto';
      }

      // A damped spring, so the snap overshoots a little and settles back
      // instead of stopping dead. The transform is relative to the new slot;
      // when it reaches zero the inline transform is removed.
      function animatePillSnap(pill, fromX, fromY) {
        var x = fromX;
        var y = fromY;
        var velocityX = 0;
        var velocityY = 0;
        pill.classList.add('is-pill-snapping');
        function frame() {
          velocityX = (velocityX - x * 0.18) * 0.8;
          velocityY = (velocityY - y * 0.18) * 0.8;
          x += velocityX;
          y += velocityY;
          var settled = Math.abs(x) < 0.35 && Math.abs(y) < 0.35 &&
            Math.abs(velocityX) < 0.35 && Math.abs(velocityY) < 0.35;
          if (settled) {
            pill.style.transform = '';
            pill.classList.remove('is-pill-snapping');
            return;
          }
          pill.style.transform = 'translate3d(' + x + 'px, ' + y + 'px, 0) scale(1.015)';
          requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }

      // The ghost slot shown while dragging. It is created on the first
      // drag and then reused; it always takes the pill's footprint, so the
      // outline is exactly where the pill will sit after the snap.
      var pillDropPreview = null;
      var pillDropPreviewSignature = '';

      function hidePillDropPreview() {
        if (pillDropPreview) pillDropPreview.classList.remove('is-visible');
        pillDropPreviewSignature = '';
      }

      function showPillDropPreview(drop, width, height) {
        if (!drop || !drop.corner || !drop.slot) {
          hidePillDropPreview();
          return;
        }
        if (!pillDropPreview) {
          pillDropPreview = document.createElement('div');
          pillDropPreview.className = 'pill-drop-preview';
          pillDropPreview.setAttribute('aria-hidden', 'true');
          chatMain.appendChild(pillDropPreview);
        }
        var signature = drop.corner + ':' + drop.slot.x + ':' + drop.slot.y + ':' + width + ':' + height;
        if (signature !== pillDropPreviewSignature) {
          pillDropPreviewSignature = signature;
          pillDropPreview.style.left = drop.slot.x + 'px';
          pillDropPreview.style.top = drop.slot.y + 'px';
          pillDropPreview.style.width = width + 'px';
          pillDropPreview.style.height = height + 'px';
          pillDropPreview.setAttribute('data-corner', drop.corner);
        }
        pillDropPreview.classList.add('is-visible');
      }

      var pillDrag = null;
      var pillSuppressClickUntil = 0;

      function endPillDrag(event) {
        if (!pillDrag || (event && event.pointerId !== pillDrag.pointerId)) return;
        var drag = pillDrag;
        pillDrag = null;
        drag.pill.classList.remove('is-pill-dragging');
        if (drag.frame) {
          cancelAnimationFrame(drag.frame);
          drag.frame = null;
        }
        hidePillDropPreview();
        if (!drag.moved) {
          drag.pill.style.transform = '';
          return;
        }
        // Resolve the drop from the point the pill was being taken to (the
        // damped target), not only from the frame it was released on, so a
        // quick flick still lands where the preview pointed. The preview
        // has been showing this same result throughout the drag.
        var mainRect = chatMain.getBoundingClientRect();
        var width = drag.pill.offsetWidth || drag.startRect.width;
        var height = drag.pill.offsetHeight || drag.startRect.height;
        var centerX = drag.startRect.left - mainRect.left + drag.startRect.width / 2 + drag.targetX;
        var centerY = drag.startRect.top - mainRect.top + drag.startRect.height / 2 + drag.targetY;
        var drop = resolvePillDrop(drag.name, centerX, centerY, width, height, drag.startLayout);
        if (drop.corner) applyPillLayout(drop.layout);
        var oldLeft = drag.pill.offsetLeft;
        var oldTop = drag.pill.offsetTop;
        savePillLayout();
        layoutPills();
        var newLeft = drag.pill.offsetLeft;
        var newTop = drag.pill.offsetTop;
        animatePillSnap(drag.pill, drag.x + oldLeft - newLeft, drag.y + oldTop - newTop);
        pillSuppressClickUntil = Date.now() + 350;
      }

      if (chatMain && chatTopLeftPill && contextToggle) {
        [chatTopLeftPill, contextToggle].forEach(function (pill) {
          pill.addEventListener('pointerdown', function (event) {
            if (event.button !== 0 || !desktopPillLayout()) return;
            if (chatMain.classList.contains('is-settings-open')) return;
            // An overflowing title keeps its own horizontal gesture; the
            // rest of the pill - including the sidebar button - is a drag
            // handle. A click without movement still reaches the button,
            // because the drag only suppresses the click after it moves.
            if (event.target.closest('.chat-top-title.is-scrollable')) return;
            if (pillDrag) return;
            if (contextMenuOpen) setContextMenuOpen(false);
            hidePillDropPreview();
            pillDrag = {
              pill: pill,
              name: pillNameFor(pill),
              pointerId: event.pointerId,
              startX: event.clientX,
              startY: event.clientY,
              startRect: pill.getBoundingClientRect(),
              startLayout: clonePillLayout(pillLayout),
              x: 0,
              y: 0,
              targetX: 0,
              targetY: 0,
              moved: false,
              frame: null,
            };
            pill.classList.add('is-pill-dragging');
          });
        });

        document.addEventListener('pointermove', function (event) {
          if (!pillDrag || event.pointerId !== pillDrag.pointerId) return;
          var dx = event.clientX - pillDrag.startX;
          var dy = event.clientY - pillDrag.startY;
          if (!pillDrag.moved && Math.abs(dx) + Math.abs(dy) > 5) pillDrag.moved = true;
          if (!pillDrag.moved) return;
          // A touch of resistance: the pill trails the pointer slightly
          // instead of being welded to it.
          pillDrag.targetX = dx * 0.92;
          pillDrag.targetY = dy * 0.92;
          if (!pillDrag.frame) {
            var tick = function () {
              if (!pillDrag) return;
              pillDrag.x += (pillDrag.targetX - pillDrag.x) * 0.38;
              pillDrag.y += (pillDrag.targetY - pillDrag.y) * 0.38;
              pillDrag.pill.style.transform = 'translate3d(' + pillDrag.x + 'px, ' +
                pillDrag.y + 'px, 0) scale(1.022)';
              // The same calculation the release will run, so the ghost is
              // the true landing slot - including the corner and whether the
              // two pills end up inline or stacked.
              var mainRect = chatMain.getBoundingClientRect();
              var width = pillDrag.pill.offsetWidth || pillDrag.startRect.width;
              var height = pillDrag.pill.offsetHeight || pillDrag.startRect.height;
              var centerX = pillDrag.startRect.left - mainRect.left + pillDrag.startRect.width / 2 + pillDrag.targetX;
              var centerY = pillDrag.startRect.top - mainRect.top + pillDrag.startRect.height / 2 + pillDrag.targetY;
              showPillDropPreview(
                resolvePillDrop(pillDrag.name, centerX, centerY, width, height, pillDrag.startLayout),
                width,
                height
              );
              pillDrag.frame = requestAnimationFrame(tick);
            };
            pillDrag.frame = requestAnimationFrame(tick);
          }
        });
        document.addEventListener('pointerup', endPillDrag);
        document.addEventListener('pointercancel', endPillDrag);
        document.addEventListener('click', function (event) {
          if (Date.now() >= pillSuppressClickUntil) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          pillSuppressClickUntil = 0;
        }, true);
        window.addEventListener('resize', layoutPills);
        if (window.ResizeObserver) {
          new ResizeObserver(layoutPills).observe(chatMain);
          if (chatInputArea) new ResizeObserver(layoutPills).observe(chatInputArea);
        }
        layoutPills();
      }

      // sheet follows the touch the same way it does when it is dragged
      // shut, so opening reads as a manipulation of the page instead of an
      // animation that only runs after the gesture is over.
      //
      // The gesture is never armed from the top zone: that strip only holds
      // the title, the mode pill and a few buttons, and a sideways swipe
      // there means "show me the rest of this title" - the title scrolls
      // horizontally on touch like it does on a trackpad. Arming the swipe
      // would fire the drawer open on every one of those scrolls, and the
      // far edge you would have to aim for to avoid it is not somewhere a
      // thumb lands. Closing the drawer is not part of this detector: an
      // open drawer covers the page and closes through its own
      // follow-the-finger swipe below.
      //
      // A code block and a table are the same kind of exception: both
      // scroll sideways when their content is wider than the bubble, and
      // this detector is armed across the whole page, so a swipe inside
      // one would drag the drawer out AND freeze the content (the drawer
      // takes the gesture with preventDefault). Those containers keep the
      // sideways swipe for themselves - see swipeScrollHost below.
      var chatTopSwipeZone = document.querySelector('.chat-top');
      var sidebarTouchStart = null;
      var sidebarSwipe = null;
      var sidebarSwipeMove = null;

      // The scrollable box under a touch, when the touch landed on one: a
      // code block or a table that scrolls sideways. Only a container that
      // really scrolls is given the gesture - a code block in a bubble
      // that does not scroll has nothing to offer it.
      function swipeScrollHost(node) {
        if (!node || !node.closest) return null;
        var host = node.closest('.md-code-block, .md-table-wrap');
        if (!host) return null;
        var overflowX = window.getComputedStyle(host).overflowX;
        if (overflowX !== 'auto' && overflowX !== 'scroll') return null;
        return host;
      }

      // Whether the host wants this swipe. It does when its content can
      // still move that way: swiping right walks the content back toward
      // its start, swiping left takes it further on. A container already
      // at the end of its travel - or at the start of a rightward swipe -
      // has nothing to scroll, so the drawer may take the gesture after
      // all and the swipe is not wasted.
      function swipeScrollClaims(host, dx) {
        if (!host) return false;
        var room = host.scrollWidth - host.clientWidth;
        if (room <= 1) return false;
        if (dx > 0) return host.scrollLeft > 0;
        return host.scrollLeft < room - 1;
      }

      function sidebarSwipeEnd() {
        // The move listener goes with the gesture: it has to be able to
        // cancel the page's scrolling, and a permanent non-passive listener
        // would hold up every scroll on the page.
        if (sidebarSwipeMove) {
          document.removeEventListener('touchmove', sidebarSwipeMove);
          sidebarSwipeMove = null;
        }
        sidebarTouchStart = null;
        sidebarSwipe = null;
      }

      function sidebarSwipeMoveHandler(event) {
        if (!sidebarTouchStart || !event.touches || !event.touches.length) return;
        var touch = null;
        for (var i = 0; i < event.touches.length; i++) {
          if (event.touches[i].identifier === sidebarTouchStart.id) { touch = event.touches[i]; break; }
        }
        if (!touch) return;
        var dx = touch.clientX - sidebarTouchStart.x;
        var dy = touch.clientY - sidebarTouchStart.y;
        if (!sidebarSwipe) {
          // Lock the gesture on the first clear intent: sideways opens the
          // drawer, vertical hands control back to the page's scrolling.
          if (Math.abs(dx) < 10) return;
          if (Math.abs(dy) > Math.abs(dx)) { sidebarSwipeEnd(); return; }
          // A code block or a table that scrolls sideways keeps the
          // horizontal gesture. The drawer never arms, so nothing is
          // prevented and the browser scrolls the content instead.
          if (swipeScrollClaims(sidebarTouchStart.host, dx)) { sidebarSwipeEnd(); return; }
          sidebarSwipe = { width: sidebarDragWidth(), offset: 0, vx: null, lastX: touch.clientX, lastT: event.timeStamp };
          sidebar.classList.add('is-dragging');
          if (sidebarBackdrop) sidebarBackdrop.classList.add('is-dragging');
        }
        event.preventDefault();
        var width = sidebarSwipe.width;
        // The drawer rests one width to the left of the screen: the finger
        // drags it in from there.
        var offset = Math.max(-width, Math.min(0, -width + dx));
        sidebarSwipe.offset = offset;
        sidebar.style.transform = 'translateX(' + offset + 'px)';
        if (sidebarBackdrop) sidebarBackdrop.style.opacity = String(Math.max(0, Math.min(1, 1 + offset / width)));
        var step = (touch.clientX - sidebarSwipe.lastX) / Math.max(1, event.timeStamp - sidebarSwipe.lastT);
        sidebarSwipe.vx = sidebarSwipe.vx === null ? step : 0.6 * step + 0.4 * sidebarSwipe.vx;
        sidebarSwipe.lastX = touch.clientX;
        sidebarSwipe.lastT = event.timeStamp;
      }

      document.addEventListener('touchstart', function (event) {
        if (!event.touches || event.touches.length !== 1) return;
        // Drop any earlier start so an ignored touch can never inherit one.
        if (chatTopSwipeZone && chatTopSwipeZone.contains(event.target)) { sidebarSwipeEnd(); return; }
        if (sidebar.classList.contains('is-open')) { sidebarSwipeEnd(); return; }
        if (window.innerWidth > 860) { sidebarSwipeEnd(); return; }
        var touch = event.touches[0];
        // The scrollable box under the touch, if any: a code block or a
        // table that scrolls sideways claims the horizontal gesture before
        // the drawer can take it.
        sidebarTouchStart = { id: touch.identifier, x: touch.clientX, y: touch.clientY, host: swipeScrollHost(event.target) };
        sidebarSwipe = null;
        sidebarSwipeMove = sidebarSwipeMoveHandler;
        document.addEventListener('touchmove', sidebarSwipeMove, { passive: false });
      }, { passive: true });

      document.addEventListener('touchend', function () {
        if (!sidebarTouchStart) return;
        var swipe = sidebarSwipe;
        sidebarSwipeEnd();
        // A tap or a scroll, not a sideways swipe: nothing to open.
        if (!swipe) return;
        var width = swipe.width;
        // The drawer opens when a third of it was travelled, or when the
        // release carries enough rightward momentum to finish the job.
        var opening = swipe.offset > -width / 3 || (swipe.vx !== null && swipe.vx > 0.45);
        // The transitions come back before the drawer moves, so the release
        // carries the sheet to its resting place.
        sidebar.classList.remove('is-dragging');
        if (sidebarBackdrop) {
          sidebarBackdrop.classList.remove('is-dragging');
          sidebarBackdrop.style.removeProperty('opacity');
        }
        if (opening) {
          openMobileSidebar();
        }
        // Whether it opened or sprang back, the drawer leaves the inline
        // offset behind: the class decides where it rests.
        sidebar.style.removeProperty('transform');
      });

      document.addEventListener('touchcancel', function () {
        if (!sidebarTouchStart) return;
        var swipe = sidebarSwipe;
        sidebarSwipeEnd();
        if (!swipe) return;
        // The gesture was taken away (a call, a system gesture): the drawer
        // goes back where it came from.
        sidebar.classList.remove('is-dragging');
        if (sidebarBackdrop) {
          sidebarBackdrop.classList.remove('is-dragging');
          sidebarBackdrop.style.removeProperty('opacity');
        }
        sidebar.style.removeProperty('transform');
      });

      // Swipe right-to-left to close the drawer. The drawer follows the
      // finger: sideways intent locks the gesture (vertical moves belong to
      // the native scrolling of the history list), after which the drawer and
      // the dimming backdrop track the touch one to one. On lift the drawer
      // flies out - when a third of its width was travelled, or when the
      // release carries enough leftward momentum from any distance - and
      // otherwise snaps back open. Both endings animate from wherever the
      // finger left the drawer, because the transitions suspended for the
      // drag resume with the release.
      var sidebarDragTouch = null;
      var sidebarDrag = null;

      function sidebarDragWidth() {
        var rect = sidebar.getBoundingClientRect();
        return rect.width || window.innerWidth;
      }

      sidebar.addEventListener('touchstart', function (event) {
        if (!event.touches || event.touches.length !== 1) { sidebarDragTouch = null; return; }
        if (window.innerWidth > 860 || !sidebar.classList.contains('is-open')) { sidebarDragTouch = null; return; }
        var touch = event.touches[0];
        sidebarDragTouch = { id: touch.identifier, x: touch.clientX, y: touch.clientY };
        sidebarDrag = null;
      }, { passive: true });

      sidebar.addEventListener('touchmove', function (event) {
        if (!sidebarDragTouch || !event.touches || !event.touches.length) return;
        var touch = null;
        for (var i = 0; i < event.touches.length; i++) {
          if (event.touches[i].identifier === sidebarDragTouch.id) { touch = event.touches[i]; break; }
        }
        if (!touch) return;
        var dx = touch.clientX - sidebarDragTouch.x;
        var dy = touch.clientY - sidebarDragTouch.y;
        if (!sidebarDrag) {
          // Lock the gesture on the first clear intent: sideways closes the
          // drawer, vertical hands control back to the history list.
          if (Math.abs(dx) < 10) return;
          if (Math.abs(dy) > Math.abs(dx)) { sidebarDragTouch = null; return; }
          sidebarDrag = { vx: null, lastX: touch.clientX, lastT: event.timeStamp, offset: 0 };
          sidebar.classList.add('is-dragging');
          if (sidebarBackdrop) sidebarBackdrop.classList.add('is-dragging');
        }
        event.preventDefault();
        var width = sidebarDragWidth();
        var offset = Math.max(-width, Math.min(0, dx));
        sidebarDrag.offset = offset;
        sidebar.style.transform = 'translateX(' + offset + 'px)';
        if (sidebarBackdrop) sidebarBackdrop.style.opacity = String(Math.max(0, Math.min(1, 1 + offset / width)));
        var step = (touch.clientX - sidebarDrag.lastX) / Math.max(1, event.timeStamp - sidebarDrag.lastT);
        sidebarDrag.vx = sidebarDrag.vx === null ? step : 0.6 * step + 0.4 * sidebarDrag.vx;
        sidebarDrag.lastX = touch.clientX;
        sidebarDrag.lastT = event.timeStamp;
      });

      function finishSidebarDrag(snapBack) {
        if (!sidebarDrag) return;
        var drag = sidebarDrag;
        sidebarDrag = null;
        sidebarDragTouch = null;
        sidebar.classList.remove('is-dragging');
        if (sidebarBackdrop) sidebarBackdrop.classList.remove('is-dragging');
        var closing = !snapBack && (drag.offset <= -sidebarDragWidth() / 3 || (drag.vx !== null && drag.vx < -0.55));
        if (closing) {
          closeMobileSidebar();
        } else {
          // Snap back to the open position; clearing the inline offset lets
          // the restored transition carry it there.
          sidebar.style.removeProperty('transform');
          if (sidebarBackdrop) sidebarBackdrop.style.removeProperty('opacity');
        }
      }

      sidebar.addEventListener('touchend', function () {
        finishSidebarDrag(false);
      });
      sidebar.addEventListener('touchcancel', function () {
        finishSidebarDrag(true);
      });

      if (sidebarToggleMobile) {
        document.addEventListener('keydown', function (event) {
          if (event.key !== 'Escape' || window.innerWidth > 860 || !sidebar.classList.contains('is-open')) return;
          closeMobileSidebar();
        });
      }

      document.addEventListener('click', function (event) {
        if (!sidebar.classList.contains('is-open')) return;
        if (sidebar.contains(event.target) || (sidebarToggleMobile && sidebarToggleMobile.contains(event.target))) return;
        // A layer above the drawer (the chat options popup, a dialog, the
        // settings panel) owns the tap: the drawer must not react to it.
        if (!isTopOverlayLayer('sidebar')) return;
        closeMobileSidebar();
      });

      function setActiveHistoryItem(conversationId) {
        historyList.querySelectorAll('.history-item').forEach(function (item) {
          item.classList.toggle('is-active', item.getAttribute('data-id') === conversationId);
        });
      }

      /* The chat options popup (Rename chat / Delete chat) is a lightweight
         contextual menu, not an overlay layer. It used to sit on the shared
         shield, but that made a hover-opened menu cover the whole sidebar with
         an invisible sheet: the row underneath stopped receiving hover, and
         the first click only dismissed the menu instead of opening the chat.
         It now closes itself on an outside click / Escape / scroll instead. */
      var openHistoryMenu = null;
      var historyHoverTimer = null;
      var historyCloseTimer = null;

      function closeHistoryMenu() {
        if (historyHoverTimer) {
          clearTimeout(historyHoverTimer);
          historyHoverTimer = null;
        }
        if (historyCloseTimer) {
          clearTimeout(historyCloseTimer);
          historyCloseTimer = null;
        }
        if (openHistoryMenu) {
          openHistoryMenu.menu.classList.remove('is-open');
          openHistoryMenu.item.classList.remove('is-options-open');
        }
        openHistoryMenu = null;
      }

      function openHistoryMenuFor(item, menu, focusFirst) {
        if (openHistoryMenu && openHistoryMenu.menu === menu) return;
        closeHistoryMenu();
        menu.classList.add('is-open');
        item.classList.add('is-options-open');
        openHistoryMenu = { menu: menu, item: item };
        placeHistoryMenu(menu, item);
        if (focusFirst) {
          var first = menu.querySelector('button');
          if (first) first.focus();
        }
      }

      function cancelHistoryClose() {
        if (historyCloseTimer) {
          clearTimeout(historyCloseTimer);
          historyCloseTimer = null;
        }
      }

      /* A sidebar title is selectable text (see .history-item-title in
         chat.css). While the document selection lives inside one of those
         titles the row carries .is-title-selecting, which parks the hover
         marquee and keeps the hover popup from opening over the drag; the
         row's own click handler ignores the release that ends the drag, so
         copying a name never opens the chat. */
      function refreshHistoryRowSelection() {
        var selection = window.getSelection();
        var anchor = selection && !selection.isCollapsed ? selection.anchorNode : null;
        var focus = selection && !selection.isCollapsed ? selection.focusNode : null;
        historyList.querySelectorAll('.history-item').forEach(function (item) {
          var title = item.querySelector('.history-item-title');
          var inside = Boolean(title && anchor && focus
            && title.contains(anchor) && title.contains(focus));
          item.classList.toggle('is-title-selecting', inside);
        });
      }
      document.addEventListener('selectionchange', refreshHistoryRowSelection);

      /* True when the user has a live selection inside this row's title -
         used by the click and contextmenu handlers so a drag across the name
         (or a right-click on it, which should offer the browser's Copy) does
         not get read as a click on the row. */
      function rowTitleHasSelection(title) {
        var selection = window.getSelection();
        return Boolean(selection && !selection.isCollapsed && selection.anchorNode
          && title.contains(selection.anchorNode));
      }

      function scheduleHistoryClose() {
        cancelHistoryClose();
        historyCloseTimer = setTimeout(function () {
          historyCloseTimer = null;
          if (!openHistoryMenu) return;
          if (openHistoryMenu.item.matches(':hover') || openHistoryMenu.menu.matches(':hover')) return;
          // A selection being dragged out of the popup's title would be
          // destroyed by hiding the popup, so it stays up until the selection
          // is gone (a click elsewhere, Escape, or a scroll closes it).
          if (menuTitleHasSelection(openHistoryMenu.menu)) return;
          closeHistoryMenu();
        }, 180);
      }

      /* True when the live selection sits inside a chat popup's full title. */
      function menuTitleHasSelection(menu) {
        if (!menu) return false;
        var selection = window.getSelection();
        if (!selection || selection.isCollapsed || !selection.anchorNode) return false;
        var titleEl = menu.querySelector('.history-item-menu-title');
        return Boolean(titleEl && titleEl.contains(selection.anchorNode));
      }

      function historyMenuCanFloat() {
        var sidebarRect = sidebar ? sidebar.getBoundingClientRect() : null;
        return Boolean(sidebarRect
          && sidebarRect.width > 120
          && window.innerWidth > 900
          && sidebarRect.right + 8 + 260 + 12 <= window.innerWidth);
      }

      function placeHistoryMenu(menu, item) {
        var sidebarRect = sidebar ? sidebar.getBoundingClientRect() : null;
        var rowRect = item.getBoundingClientRect();
        var gutter = 12;
        var gap = 8;
        var width = menu.offsetWidth || 260;
        var height = menu.offsetHeight || 200;
        var canOpenBesideSidebar = sidebarRect
          && sidebarRect.width > 120
          && window.innerWidth > 900
          && sidebarRect.right + gap + width + gutter <= window.innerWidth;
        var left;
        if (canOpenBesideSidebar) {
          // Floating beside the column means the popup never covers the
          // neighbouring chats, which is the whole point of opening it on
          // hover: the list stays readable while the actions are up.
          left = sidebarRect.right + gap;
        } else {
          left = Math.max(gutter, Math.min(window.innerWidth - width - gutter, rowRect.right - width));
        }
        var top = Math.max(gutter, Math.min(window.innerHeight - height - gutter, rowRect.top));
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
      }
      document.addEventListener('click', function (event) {
        if (!openHistoryMenu) return;
        if (openHistoryMenu.menu.contains(event.target) || openHistoryMenu.item.contains(event.target)) return;
        closeHistoryMenu();
      });
      document.addEventListener('keydown', function (event) {
        if (event.key !== 'Escape' || !openHistoryMenu) return;
        var restoreFocus = openHistoryMenu.menu.contains(document.activeElement);
        var trigger = openHistoryMenu.item;
        closeHistoryMenu();
        // A menu opened from the keyboard owns focus while it is up; send it
        // back to the row instead of leaving it on a hidden button.
        if (restoreFocus) trigger.focus();
      });
      if (historyList) historyList.addEventListener('scroll', closeHistoryMenu, { passive: true });
      window.addEventListener('resize', closeHistoryMenu);

      /* ---------- Chat-history date groups ----------
         Both history surfaces (the sidebar list and the search dialog)
         split their rows under date separators, bucketed by when the chat
         was last active (updatedAt, falling back to createdAt) in the
         reader's own timezone: Today, Yesterday, This week (earlier in
         the current Monday-start week), Last week (the week before that),
         Last month (the previous calendar month), and then one separator
         per month ("October 2026") for anything older - which also covers
         the first days of the current month that fall before last week.
         A separator is only emitted when a row lands in its bucket, so a
         list with no chat from today simply starts at Yesterday (or at
         whichever bucket its newest chat belongs to). Rows arrive
         newest-first and in chunks, so each caller keeps the last group
         key across pages: a chunk boundary never repeats a separator. */
      function startOfLocalDay(date) {
        return new Date(date.getFullYear(), date.getMonth(), date.getDate());
      }

      function mondayStartOf(date) {
        var day = startOfLocalDay(date);
        day.setDate(day.getDate() - ((day.getDay() + 6) % 7));
        return day;
      }

      function historyGroupFor(conversation) {
        if (!conversation) return null;
        var date = parseServerDate(conversation.updatedAt || conversation.createdAt);
        if (!date || isNaN(date.getTime())) return null;
        var today = startOfLocalDay(new Date());
        var dayStart = startOfLocalDay(date);
        if (dayStart.getTime() === today.getTime()) {
          return { key: 'today', label: translate('historyGroups.today') };
        }
        var yesterday = new Date(today);
        yesterday.setDate(yesterday.getDate() - 1);
        if (dayStart.getTime() === yesterday.getTime()) {
          return { key: 'yesterday', label: translate('historyGroups.yesterday') };
        }
        if (dayStart.getTime() >= mondayStartOf(today).getTime()) {
          return { key: 'this-week', label: translate('historyGroups.thisWeek') };
        }
        var lastMonday = mondayStartOf(today);
        lastMonday.setDate(lastMonday.getDate() - 7);
        if (dayStart.getTime() >= lastMonday.getTime()) {
          return { key: 'last-week', label: translate('historyGroups.lastWeek') };
        }
        if (date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth()) {
          return { key: 'earlier-this-month', label: translate('historyGroups.thisMonth') };
        }
        var lastMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
        if (date.getFullYear() === lastMonth.getFullYear() && date.getMonth() === lastMonth.getMonth()) {
          return { key: 'last-month', label: translate('historyGroups.lastMonth') };
        }
        return {
          key: 'month-' + date.getFullYear() + '-' + (date.getMonth() + 1),
          label: date.toLocaleDateString([], { month: 'long', year: 'numeric' })
        };
      }

      function buildHistoryGroupSeparator(group, surface) {
        var label = document.createElement('p');
        label.className = surface === 'nav'
          ? 'history-nav-group-label'
          : 'history-section-label history-group-label';
        label.setAttribute('data-group', group.key);
        // The search list is a listbox: a separator is not an option.
        if (surface === 'nav') label.setAttribute('role', 'presentation');
        label.textContent = group.label;
        return label;
      }

      /* ---------- Navigate chat history ----------
         A lightweight command palette launched from the sidebar search field
         or the "+" carousel. It searches the account's chats by title, by
         message content, or both, and opens the chosen one. Keyboard: type to
         search, ArrowDown/Up to walk the results, Enter to open, Escape to
         close. */
      var historyNavOverlay = document.getElementById('history-nav-overlay');
      var historyNavSearch = document.getElementById('history-nav-search');
      var historyNavModes = document.getElementById('history-nav-modes');
      var historyNavList = document.getElementById('history-nav-list');
      var historyNavEmpty = document.getElementById('history-nav-empty');
      var historyNavStatus = document.getElementById('history-nav-status');
      var historyNavClose = document.getElementById('history-nav-close');
      var historyNavModeButtons = historyNavModes
        ? Array.prototype.slice.call(historyNavModes.querySelectorAll('[data-history-mode]'))
        : [];
      var historyNavLoadMore = document.getElementById('history-nav-load-more');
      var historyNavOpen = false;
      var historyNavItems = [];
      var historyNavRequest = 0;
      var historyNavMode = 'both';
      var historyNavSearchTimer = null;
      /* Results arrive one page at a time: the first load fetches a page,
         scrolling to the bottom (or the load-more button) fetches the
         next, and a new query or mode starts again from offset zero. */
      var HISTORY_NAV_PAGE_SIZE = 30;
      var historyNavHasMore = false;
      var historyNavLoading = false;
      var historyNavLastGroupKey = null;
      var historyNavStatusTimer = null;
      /* The query/mode that produced the loaded pages. Later pages must
         reuse it, not whatever is currently typed: the input can already
         hold a new search whose debounce has not reset the list yet. */
      var historyNavActiveQuery = '';
      var historyNavActiveMode = 'both';

      function hideHistoryNavigator() {
        historyNavOpen = false;
        historyNavRequest += 1;
        historyNavLoading = false;
        historyNavHasMore = false;
        if (historyNavLoadMore) historyNavLoadMore.hidden = true;
        if (historyNavSearchTimer) {
          clearTimeout(historyNavSearchTimer);
          historyNavSearchTimer = null;
        }
        if (historyNavStatusTimer) {
          clearTimeout(historyNavStatusTimer);
          historyNavStatusTimer = null;
        }
        if (historyNavOverlay) {
          historyNavOverlay.classList.remove('is-visible');
          historyNavOverlay.hidden = true;
        }
        if (historyNavStatus) historyNavStatus.textContent = '';
      }

      function closeHistoryNavigator() {
        if (historyNavOpen) closeOverlayLayer('history-nav');
        else hideHistoryNavigator();
      }

      function historyNavItemLabel(item) {
        return String((item && item.title) || '').trim() || translate('actions.newChat');
      }

      function announceHistoryNavCopied() {
        if (!historyNavStatus) return;
        if (historyNavStatusTimer) clearTimeout(historyNavStatusTimer);
        historyNavStatus.textContent = translate('historyNav.idCopied');
        historyNavStatusTimer = setTimeout(function () {
          historyNavStatusTimer = null;
          if (historyNavStatus && historyNavStatus.textContent === translate('historyNav.idCopied')) {
            historyNavStatus.textContent = '';
          }
        }, 1600);
      }

      function setHistoryNavMode(mode, focusButton) {
        if (mode !== 'title' && mode !== 'content' && mode !== 'both') return;
        var changed = historyNavMode !== mode;
        historyNavMode = mode;
        historyNavModeButtons.forEach(function (button) {
          var active = button.getAttribute('data-history-mode') === mode;
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-checked', active ? 'true' : 'false');
          button.tabIndex = active ? 0 : -1;
          if (active && focusButton) button.focus();
        });
        if (changed && historyNavSearch && historyNavSearch.value.trim()) loadHistoryNavigator();
      }

      function updateHistoryNavLoadMore() {
        if (!historyNavLoadMore) return;
        historyNavLoadMore.hidden = !historyNavHasMore;
        historyNavLoadMore.disabled = historyNavLoading;
        if (!historyNavLoading) historyNavLoadMore.textContent = translate('historyNav.loadMore');
      }

      // Append one page of rows. Separators go in wherever the date group
      // changes, and the last group is remembered across pages, so loading
      // the next chunk continues the group instead of repeating its label.
      function appendHistoryNavigatorItems(items) {
        (items || []).forEach(function (item) {
          var group = historyGroupFor(item);
          if (group && group.key !== historyNavLastGroupKey) {
            historyNavLastGroupKey = group.key;
            historyNavList.appendChild(buildHistoryGroupSeparator(group, 'nav'));
          }
          // The row is layout only: it stacks the option and its action
          // buttons, and the presentation role keeps the option a logical
          // child of the listbox.
          var row = document.createElement('div');
          row.className = 'history-nav-row';
          row.setAttribute('role', 'presentation');

          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'history-nav-item' + (item.id === currentConversationId ? ' is-current' : '');
          button.setAttribute('role', 'option');
          button.setAttribute('data-id', item.id);
          button.setAttribute('aria-selected', item.id === currentConversationId ? 'true' : 'false');
          if (item.id === currentConversationId) button.setAttribute('aria-current', 'true');
          var title = document.createElement('span');
          title.className = 'history-nav-item-title';
          title.textContent = historyNavItemLabel(item);
          button.appendChild(title);
          if (item.snippet) {
            var snippet = document.createElement('span');
            snippet.className = 'history-nav-item-snippet';
            snippet.textContent = item.snippet;
            button.appendChild(snippet);
          }
          var meta = document.createElement('span');
          meta.className = 'history-nav-item-meta';
          var parts = [];
          if (item.updatedAt) parts.push(translate('historyNav.lastActive', { time: formatServerTime(item.updatedAt) }));
          if (item.id === currentConversationId) parts.push(translate('historyNav.current'));
          meta.textContent = parts.join(' · ');
          button.appendChild(meta);
          button.addEventListener('click', function () {
            closeHistoryNavigator();
            openConversation(item.id, { title: historyNavItemLabel(item) });
          });

          var actions = document.createElement('div');
          actions.className = 'history-nav-item-actions';
          var renameBtn = document.createElement('button');
          renameBtn.type = 'button';
          renameBtn.className = 'history-nav-item-action';
          renameBtn.innerHTML = PENCIL_ICON_SVG;
          renameBtn.title = translate('historyNav.rename');
          renameBtn.setAttribute('aria-label', translate('historyNav.rename'));
          renameBtn.addEventListener('click', function (event) {
            event.stopPropagation();
            renameConversation(item.id, historyNavItemLabel(item));
          });
          var copyIdBtn = document.createElement('button');
          copyIdBtn.type = 'button';
          copyIdBtn.className = 'history-nav-item-action';
          copyIdBtn.innerHTML = COPY_ICON_SVG;
          copyIdBtn.title = translate('historyNav.copyId');
          copyIdBtn.setAttribute('aria-label', translate('historyNav.copyId'));
          copyIdBtn.addEventListener('click', function (event) {
            event.stopPropagation();
            copyConversationId(item.id, copyIdBtn, announceHistoryNavCopied);
          });
          var deleteBtn = document.createElement('button');
          deleteBtn.type = 'button';
          deleteBtn.className = 'history-nav-item-action is-danger';
          deleteBtn.innerHTML = TRASH_ICON_SVG;
          deleteBtn.title = translate('historyNav.delete');
          deleteBtn.setAttribute('aria-label', translate('historyNav.delete'));
          deleteBtn.addEventListener('click', function (event) {
            event.stopPropagation();
            deleteConversation(item.id);
          });
          actions.appendChild(renameBtn);
          actions.appendChild(copyIdBtn);
          actions.appendChild(deleteBtn);

          row.appendChild(button);
          row.appendChild(actions);
          historyNavList.appendChild(row);
        });
        if (historyNavEmpty) historyNavEmpty.hidden = historyNavItems.length > 0;
      }

      function renderHistoryNavigator() {
        if (!historyNavList) return;
        historyNavList.innerHTML = '';
        historyNavLastGroupKey = null;
        appendHistoryNavigatorItems(historyNavItems);
        updateHistoryNavLoadMore();
      }

      function historyNavigatorUrl(offset) {
        var url = '/api/chat/conversations?limit=' + HISTORY_NAV_PAGE_SIZE + '&offset=' + offset;
        if (historyNavActiveQuery) {
          url += '&q=' + encodeURIComponent(historyNavActiveQuery) + '&mode=' + encodeURIComponent(historyNavActiveMode);
        }
        return url;
      }

      // First page of a fresh browse/search. Bumping the request id is what
      // invalidates any page still in flight for the previous query.
      function loadHistoryNavigator() {
        var requestId = ++historyNavRequest;
        var query = historyNavSearch ? historyNavSearch.value.trim() : '';
        historyNavActiveQuery = query;
        historyNavActiveMode = historyNavMode;
        historyNavLoading = true;
        historyNavHasMore = false;
        updateHistoryNavLoadMore();
        if (historyNavStatus) {
          historyNavStatus.textContent = query
            ? translate('historyNav.searching')
            : translate('historyNav.loading');
        }
        fetch(historyNavigatorUrl(0))
          .then(function (response) {
            if (!response.ok) throw new Error('history_unavailable');
            return response.json();
          })
          .then(function (data) {
            if (requestId !== historyNavRequest) return;
            historyNavLoading = false;
            historyNavItems = data.conversations || [];
            historyNavHasMore = Boolean(data.hasMore);
            if (historyNavStatus) historyNavStatus.textContent = '';
            renderHistoryNavigator();
            maybeLoadMoreHistoryNavigator();
          })
          .catch(function () {
            if (requestId !== historyNavRequest) return;
            historyNavLoading = false;
            historyNavItems = [];
            historyNavHasMore = false;
            if (historyNavStatus) historyNavStatus.textContent = translate('historyNav.loadError');
            renderHistoryNavigator();
          });
      }

      // Next page, appended in place so scroll position and focus survive.
      // The request id is captured, not bumped: a reset (new query, mode,
      // reopen) bumps it and this page's late response is then ignored.
      function loadMoreHistoryNavigator() {
        if (!historyNavOpen || historyNavLoading || !historyNavHasMore || !historyNavList) return;
        var requestId = historyNavRequest;
        historyNavLoading = true;
        if (historyNavLoadMore) {
          historyNavLoadMore.disabled = true;
          historyNavLoadMore.textContent = translate('historyNav.loadingMore');
        }
        fetch(historyNavigatorUrl(historyNavItems.length))
          .then(function (response) {
            if (!response.ok) throw new Error('history_unavailable');
            return response.json();
          })
          .then(function (data) {
            if (requestId !== historyNavRequest) return;
            historyNavLoading = false;
            if (historyNavStatus) historyNavStatus.textContent = '';
            var page = data.conversations || [];
            historyNavHasMore = Boolean(data.hasMore);
            historyNavItems = historyNavItems.concat(page);
            appendHistoryNavigatorItems(page);
            updateHistoryNavLoadMore();
            maybeLoadMoreHistoryNavigator();
          })
          .catch(function () {
            if (requestId !== historyNavRequest) return;
            historyNavLoading = false;
            if (historyNavStatus) historyNavStatus.textContent = translate('historyNav.loadError');
            // hasMore is unchanged, so the button stays available to retry.
            updateHistoryNavLoadMore();
          });
      }

      // A dialog taller than one page should still be scrollable: keep
      // pulling pages until the list overflows it (or runs out of chats).
      function maybeLoadMoreHistoryNavigator() {
        if (!historyNavOpen || historyNavLoading || !historyNavHasMore || !historyNavList) return;
        if (!historyNavList.clientHeight) return;
        if (historyNavList.scrollHeight <= historyNavList.clientHeight) loadMoreHistoryNavigator();
      }

      function scheduleHistoryNavigatorLoad() {
        if (historyNavSearchTimer) clearTimeout(historyNavSearchTimer);
        historyNavSearchTimer = setTimeout(function () {
          historyNavSearchTimer = null;
          loadHistoryNavigator();
        }, 160);
      }

      function openHistoryNavigator() {
        if (!historyNavOverlay) return;
        closeHistoryMenu();
        if (typeof setActionPanelOpen === 'function') setActionPanelOpen(false);
        if (historyNavList) {
          historyNavList.innerHTML = '';
          historyNavList.setAttribute('aria-label', translate('historyNav.title'));
        }
        if (historyNavSearch) historyNavSearch.value = '';
        if (historyNavEmpty) historyNavEmpty.hidden = true;
        historyNavOverlay.hidden = false;
        historyNavOverlay.classList.add('is-visible');
        if (!historyNavOpen) {
          historyNavOpen = true;
          openOverlayLayer({ id: 'history-nav', z: 640, close: hideHistoryNavigator });
        }
        loadHistoryNavigator();
        window.setTimeout(function () {
          if (historyNavSearch) historyNavSearch.focus();
        }, 30);
      }

      if (historyNavOverlay) {
        if (sidebarSearchBtn) {
          sidebarSearchBtn.addEventListener('click', function () {
            closeMobileSidebar();
            openHistoryNavigator();
          });
        }
        if (historyNavClose) historyNavClose.addEventListener('click', closeHistoryNavigator);
        historyNavOverlay.addEventListener('click', function (event) {
          if (event.target === historyNavOverlay) closeHistoryNavigator();
        });
        if (historyNavModes) {
          historyNavModes.addEventListener('click', function (event) {
            var button = event.target.closest('[data-history-mode]');
            if (button) setHistoryNavMode(button.getAttribute('data-history-mode'), false);
          });
          historyNavModes.addEventListener('keydown', function (event) {
            var index = historyNavModeButtons.indexOf(document.activeElement);
            if (index === -1) return;
            var next = null;
            if (event.key === 'ArrowRight') next = (index + 1) % historyNavModeButtons.length;
            else if (event.key === 'ArrowLeft') next = (index - 1 + historyNavModeButtons.length) % historyNavModeButtons.length;
            if (next === null) return;
            event.preventDefault();
            setHistoryNavMode(historyNavModeButtons[next].getAttribute('data-history-mode'), true);
          });
        }
        if (historyNavSearch) {
          historyNavSearch.addEventListener('input', scheduleHistoryNavigatorLoad);
          historyNavSearch.addEventListener('keydown', function (event) {
            if (event.key === 'ArrowDown' && historyNavList) {
              event.preventDefault();
              var first = historyNavList.querySelector('.history-nav-item');
              if (first) first.focus();
            } else if (event.key === 'Enter') {
              var firstMatch = historyNavList && historyNavList.querySelector('.history-nav-item');
              if (firstMatch) {
                event.preventDefault();
                firstMatch.click();
              }
            }
          });
        }
        if (historyNavLoadMore) {
          historyNavLoadMore.addEventListener('click', loadMoreHistoryNavigator);
        }
        if (historyNavList) {
          // Scrolling near the bottom pulls the next chunk in; the
          // load-more button below the list does the same on demand.
          historyNavList.addEventListener('scroll', function () {
            if (historyNavLoading || !historyNavHasMore) return;
            var remaining = historyNavList.scrollHeight - historyNavList.scrollTop - historyNavList.clientHeight;
            if (remaining <= 200) loadMoreHistoryNavigator();
          }, { passive: true });
          historyNavList.addEventListener('keydown', function (event) {
            var items = Array.prototype.slice.call(historyNavList.querySelectorAll('.history-nav-item'));
            // Arrow keys can be pressed while one of the row's action
            // buttons has focus, so resolve the row first instead of
            // comparing document.activeElement to the option buttons.
            var activeRow = document.activeElement && document.activeElement.closest
              ? document.activeElement.closest('.history-nav-row')
              : null;
            var activeItem = activeRow ? activeRow.querySelector('.history-nav-item') : null;
            var index = items.indexOf(activeItem);
            if (!items.length) return;
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              // At the last loaded row, fetch the next chunk: the rows it
              // appends are there for the following ArrowDown.
              if (index >= items.length - 1) loadMoreHistoryNavigator();
              items[Math.min(items.length - 1, index + 1)].focus();
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              if (index <= 0) historyNavSearch.focus();
              else items[index - 1].focus();
            } else if (event.key === 'Home') {
              event.preventDefault();
              items[0].focus();
            } else if (event.key === 'End') {
              event.preventDefault();
              loadMoreHistoryNavigator();
              items[items.length - 1].focus();
            }
          });
        }
        document.addEventListener('keydown', function (event) {
          if (event.key === 'Escape' && historyNavOpen) closeHistoryNavigator();
        });
      }

      /* Trash-can icon shared by the "Delete chat" buttons (sidebar popup,
         history navigator, confirm dialog and the Settings panel). */
      var TRASH_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>';

      /* Pencil icon shared by the "Rename chat" buttons (sidebar popup,
         history navigator and the confirm dialog's Save button). */
      var PENCIL_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L9 17l-4 1 1-4Z"/></svg>';

      /* Copy glyph for the "Copy chat ID" buttons, and the check it swaps to
         for a beat once the id lands on the clipboard. */
      var COPY_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
      var CHECK_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10"/></svg>';

      function customPrompt(options) {
        return new Promise(function (resolve) {
          var overlay = document.getElementById('confirm-modal-overlay');
          var titleEl = document.getElementById('confirm-modal-title');
          var msgEl = document.getElementById('confirm-modal-message');
          var okBtn = document.getElementById('confirm-modal-ok');
          var cancelBtn = document.getElementById('confirm-modal-cancel');

          titleEl.textContent = (options && options.title) || 'Rename';
          msgEl.innerHTML = '';
          if (options && options.message) {
            var p = document.createElement('p');
            p.textContent = options.message;
            msgEl.appendChild(p);
          }
          var promptInput = document.createElement('input');
          promptInput.type = 'text';
          promptInput.className = 'confirm-input';
          promptInput.style.width = '100%';
          promptInput.style.marginTop = '10px';
          promptInput.value = (options && options.defaultValue) || '';
          // A password prompt (account deletion) has to mask what is typed
          // and must not be offered back by the browser's autofill.
          if (options && options.inputType === 'password') {
            promptInput.type = 'password';
            promptInput.autocomplete = 'current-password';
          } else {
            promptInput.autocomplete = 'off';
          }
          if (options && options.placeholder) promptInput.placeholder = options.placeholder;
          msgEl.appendChild(promptInput);

          var confirmLabel = (options && options.confirmText) || 'Save';
          if (options && options.danger) {
            okBtn.className = 'btn btn-outline account-row-danger';
            okBtn.style.background = '';
            okBtn.style.color = '';
            okBtn.innerHTML = TRASH_ICON_SVG + '<span>' + confirmLabel + '</span>';
          } else {
            okBtn.className = 'btn btn-outline confirm-modal-ok';
            okBtn.style.background = '';
            okBtn.style.color = '';
            okBtn.innerHTML = PENCIL_ICON_SVG + '<span>' + confirmLabel + '</span>';
          }

          overlay.hidden = false;
          overlay.classList.add('is-visible');
          setTimeout(function () { promptInput.focus(); promptInput.select(); }, 50);

          var settled = false;
          var result = null;
          function cleanup(val) {
            if (settled) return;
            settled = true;
            overlay.classList.remove('is-visible');
            setTimeout(function () { overlay.hidden = true; msgEl.innerHTML = ''; }, 200);
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            promptInput.removeEventListener('keydown', onKey);
            document.removeEventListener('keydown', onEscape);
            resolve(val);
          }

          function onOk() { result = promptInput.value.trim(); closeOverlayLayer('confirm'); }
          function onCancel() { result = null; closeOverlayLayer('confirm'); }
          function onKey(e) { if (e.key === 'Enter') onOk(); }
          function onEscape(e) {
            if (e.key !== 'Escape') return;
            if (!isTopOverlayLayer('confirm')) return;
            onCancel();
          }

          okBtn.addEventListener('click', onOk);
          cancelBtn.addEventListener('click', onCancel);
          promptInput.addEventListener('keydown', onKey);
          document.addEventListener('keydown', onEscape);

          // The dialog is an overlay layer: the Android Back gesture closes
          // it (as a cancel) and a tap around it never reaches the chat.
          openOverlayLayer({
            id: 'confirm',
            z: 700,
            close: function () { cleanup(result); }
          });
        });
      }

      function customConfirm(options) {
        return new Promise(function (resolve) {
          var overlay = document.getElementById('confirm-modal-overlay');
          var titleEl = document.getElementById('confirm-modal-title');
          var msgEl = document.getElementById('confirm-modal-message');
          var okBtn = document.getElementById('confirm-modal-ok');
          var cancelBtn = document.getElementById('confirm-modal-cancel');

          titleEl.textContent = (options && options.title) || 'Confirm';
          msgEl.textContent = (options && options.message) || '';
          var confirmLabel = (options && options.confirmText) || 'Confirm';
          okBtn.className = (options && options.danger) ? 'btn btn-outline account-row-danger' : 'btn btn-outline confirm-modal-ok';
          if (options && options.danger) {
            okBtn.innerHTML = TRASH_ICON_SVG + '<span>' + confirmLabel + '</span>';
          } else {
            okBtn.textContent = confirmLabel;
          }
          overlay.hidden = false;
          overlay.classList.add('is-visible');

          var settled = false;
          var result = false;
          var waitTimer = null;
          var waitRemaining = Math.max(0, Math.round(Number(options && options.waitSeconds) || 0));
          var originalMessage = (options && options.message) || '';
          var originalConfirmLabel = confirmLabel;
          function setConfirmLabel(label) {
            var labelNode = okBtn.querySelector('span');
            if (labelNode) labelNode.textContent = label;
            else okBtn.textContent = label;
          }
          function cleanup(value) {
            if (settled) return;
            settled = true;
            if (waitTimer) clearInterval(waitTimer);
            okBtn.disabled = false;
            overlay.classList.remove('is-visible');
            setTimeout(function () { overlay.hidden = true; }, 200);
            okBtn.removeEventListener('click', onOk);
            cancelBtn.removeEventListener('click', onCancel);
            document.removeEventListener('keydown', onEscape);
            resolve(value);
          }

          function onOk() { result = true; closeOverlayLayer('confirm'); }
          function onCancel() { result = false; closeOverlayLayer('confirm'); }
          function onEscape(e) {
            if (e.key !== 'Escape') return;
            if (!isTopOverlayLayer('confirm')) return;
            onCancel();
          }

          okBtn.addEventListener('click', onOk);
          cancelBtn.addEventListener('click', onCancel);
          document.addEventListener('keydown', onEscape);
          okBtn.focus();

          if (waitRemaining > 0) {
            okBtn.disabled = true;
            msgEl.textContent = originalMessage + ' You can confirm in ' + waitRemaining + ' seconds.';
            setConfirmLabel(originalConfirmLabel + ' (' + waitRemaining + ')');
            waitTimer = setInterval(function () {
              waitRemaining -= 1;
              if (waitRemaining <= 0) {
                clearInterval(waitTimer);
                waitTimer = null;
                okBtn.disabled = false;
                msgEl.textContent = originalMessage;
                setConfirmLabel(originalConfirmLabel);
                return;
              }
              msgEl.textContent = originalMessage + ' You can confirm in ' + waitRemaining + ' seconds.';
              setConfirmLabel(originalConfirmLabel + ' (' + waitRemaining + ')');
            }, 1000);
          }

          // The dialog is an overlay layer: the Android Back gesture closes
          // it (as a cancel) and a tap around it never reaches the chat.
          openOverlayLayer({
            id: 'confirm',
            z: 700,
            close: function () { cleanup(result); }
          });
        });
      }

      /* One place owns the chat title. The title is shown in several zones
         at once — the sidebar history row, the chat-top pill and the row's
         options popup — and every path that can change it (a manual rename,
         a Cloud-mode generated title, a Local-mode generated title) used to
         poke a different subset of those zones by hand. Any zone a path
         forgot kept showing the old title: in Local mode the sidebar kept
         the raw first message forever, and the options popup kept a stale
         title after a generated rename because the popup lives on
         document.body, outside the history list. applyConversationTitle()
         is now the single writer, so every zone moves together. */
      var conversationTitles = {};

      function currentTitleFor(conversationId) {
        if (conversationTitles[conversationId]) return conversationTitles[conversationId];
        var cached = conversationCache && conversationCache[conversationId];
        return (cached && cached.title) || '';
      }

      // Mirrors deriveTitle() in server/services/conversationService.js, so
      // the placeholder a brand-new chat shows matches the title the server
      // stored (and the sidebar shows) until a real title replaces it.
      function deriveTitle(text) {
        var cleaned = String(text || '')
          .trim()
          .replace(/\s+/g, ' ')
          .replace(/^["'“”]+|["'“”]+$/g, '')
          .trim();
        return cleaned || 'New chat';
      }

      /* Sidebar titles that overflow their row play as a looping marquee on
         hover. The title element holds a track with two identical copies;
         refreshHistoryTitleMarquee() measures one copy against the visible
         box and, only when the text is wider, marks the element
         .is-overflowing and hands the CSS animation its travel distance
         (one copy incl. its trailing gap) and a duration at a fixed
         reading speed, so short titles loop quickly and long ones do not
         race. Measured on hover/focus (the box the user actually sees,
         action buttons and all), on load, on rename and on resize. The
         28px here mirrors the copy padding in chat.css. */
      var HISTORY_TITLE_MARQUEE_GAP = 28;
      var HISTORY_TITLE_MARQUEE_PX_PER_SEC = 70;

      function refreshHistoryTitleMarquee(titleEl) {
        if (!titleEl) return;
        var copy = titleEl.querySelector('.history-item-title-text');
        if (!copy) return;
        var containerWidth = titleEl.clientWidth;
        var copyWidth = copy.getBoundingClientRect().width;
        if (!containerWidth || !copyWidth) return;
        var overflowing = copyWidth - HISTORY_TITLE_MARQUEE_GAP > containerWidth + 1;
        titleEl.classList.toggle('is-overflowing', overflowing);
        if (overflowing) {
          titleEl.style.setProperty('--history-title-marquee-distance', copyWidth.toFixed(1) + 'px');
          titleEl.style.setProperty('--history-title-marquee-duration', Math.max(1.5, copyWidth / HISTORY_TITLE_MARQUEE_PX_PER_SEC).toFixed(2) + 's');
        }
      }

      function setHistoryItemTitle(titleEl, title) {
        if (!titleEl) return;
        titleEl.querySelectorAll('.history-item-title-text').forEach(function (textEl) {
          textEl.textContent = title;
        });
        refreshHistoryTitleMarquee(titleEl);
      }

      window.addEventListener('resize', function () {
        historyList.querySelectorAll('.history-item-title').forEach(function (titleEl) {
          refreshHistoryTitleMarquee(titleEl);
        });
      });

      function applyConversationTitle(conversationId, title) {
        if (!conversationId || typeof title !== 'string' || !title) return;
        conversationTitles[conversationId] = title;

        // Sidebar rows: the visible title.
        historyList.querySelectorAll('.history-item').forEach(function (item) {
          if (item.getAttribute('data-id') !== conversationId) return;
          var titleEl = item.querySelector('.history-item-title');
          if (titleEl) setHistoryItemTitle(titleEl, title);
          // The row's accessible name is built from the title, so a rename
          // has to repaint the status suffix too.
          paintHistoryItemStatus(item);
        });

        // The row's options popup is appended to document.body, so it is not
        // reachable from the history list and needs its own lookup.
        document.querySelectorAll('.history-item-menu[data-conversation-id]').forEach(function (menu) {
          if (menu.getAttribute('data-conversation-id') !== conversationId) return;
          var menuTitle = menu.querySelector('.history-item-menu-title');
          if (menuTitle) menuTitle.textContent = title;
        });

        // The chat-top pill only shows the open conversation's title.
        if (conversationId === currentConversationId && chatTopTitle) {
          chatTopTitle.textContent = title;
          document.title = title + ' — Initium';
        }

        // The history navigator can be open behind the rename prompt; keep
        // its labels and cached rows in step with the new title.
        if (historyNavList) {
          historyNavList.querySelectorAll('.history-nav-item').forEach(function (item) {
            if (item.getAttribute('data-id') !== conversationId) return;
            var titleEl = item.querySelector('.history-nav-item-title');
            if (titleEl) titleEl.textContent = title;
          });
        }
        if (historyNavItems && historyNavItems.length) {
          historyNavItems.forEach(function (item) {
            if (item.id === conversationId) item.title = title;
          });
        }

        // The cached record is re-rendered when the chat is reopened.
        if (conversationCache && conversationCache[conversationId]) {
          conversationCache[conversationId].title = title;
        }
      }

      function renameConversation(conversationId, fallbackTitle) {
        if (!conversationId) return;
        customPrompt({
          title: 'Rename Chat',
          message: 'Enter a new title for this conversation:',
          defaultValue: currentTitleFor(conversationId) || fallbackTitle || ''
        }).then(function (newTitle) {
          if (!newTitle) return;
          return fetch('/api/chat/conversations/' + conversationId + '/title', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title: newTitle }),
          }).then(function (response) {
            return response.json().then(function (data) {
              if (!response.ok) {
                throw new Error(data.error || 'Could not rename chat. Please try again.');
              }
              applyConversationTitle(conversationId, data.title);
            });
          });
        }).catch(function (error) {
          console.error(error);
          showNotice('Could not rename chat', error.message || 'Please try again.');
        });
      }

      /* ---------- The sidebar's status lights ----------
         Two pieces of state, painted onto the history rows:
         working - a turn is running in that chat right now. The server is the
                   source of truth (a turn belongs to the conversation, not to
                   the tab), so the list payload carries it and a slow poll
                   keeps it fresh for chats running elsewhere.
         unread   - a turn finished in a chat the user was not looking at. It
                   lives in localStorage so the pill survives a reload, and it
                   clears the moment the chat is opened. */
      var HISTORY_UNREAD_STORAGE_KEY = 'initium-unread-chats';
      var ACTIVE_TURNS_POLL_MS = 4000;
      var historyWorking = {};
      var historyUnread = readUnreadPref();

      function readUnreadPref() {
        try {
          var parsed = JSON.parse(localStorage.getItem(HISTORY_UNREAD_STORAGE_KEY) || 'null');
          return parsed && typeof parsed === 'object' ? parsed : {};
        } catch (error) {
          // A bad or unavailable store just means no pill survives a reload.
          return {};
        }
      }

      function writeUnreadPref() {
        try {
          localStorage.setItem(HISTORY_UNREAD_STORAGE_KEY, JSON.stringify(historyUnread));
        } catch (error) {
          // Private mode or a full quota: the pill still shows, it just does
          // not outlive the page.
        }
      }

      function paintHistoryItemStatus(item) {
        if (!item) return;
        var id = item.getAttribute('data-id');
        var working = Boolean(id && historyWorking[id]);
        var unread = Boolean(id && historyUnread[id]) && !working;
        item.classList.toggle('is-working', working);
        if (unread) item.setAttribute('data-unread', '');
        else item.removeAttribute('data-unread');
        // The dot and the pill are shapes and colour; the row's accessible
        // name carries the same news in words.
        var base = currentTitleFor(id) || translate('sidebar.chat');
        if (working) item.setAttribute('aria-label', base + ', ' + translate('historyNav.working'));
        else if (unread) item.setAttribute('aria-label', base + ', ' + translate('historyNav.unread'));
        else item.removeAttribute('aria-label');
      }

      function refreshHistoryStatus() {
        if (!historyList) return;
        historyList.querySelectorAll('.history-item').forEach(paintHistoryItemStatus);
      }

      function updateHistoryRowStatus(conversationId) {
        if (!historyList || !conversationId) return;
        historyList.querySelectorAll('.history-item').forEach(function (item) {
          if (item.getAttribute('data-id') === conversationId) paintHistoryItemStatus(item);
        });
      }

      function setHistoryWorking(conversationId, working) {
        if (!conversationId) return;
        var was = Boolean(historyWorking[conversationId]);
        if (working) historyWorking[conversationId] = true;
        else delete historyWorking[conversationId];
        if (was === Boolean(working)) return;
        updateHistoryRowStatus(conversationId);
      }

      function markConversationUnread(conversationId) {
        if (!conversationId || conversationId === currentConversationId) return;
        if (historyUnread[conversationId]) return;
        historyUnread[conversationId] = true;
        writeUnreadPref();
        updateHistoryRowStatus(conversationId);
      }

      function clearConversationUnread(conversationId) {
        if (!conversationId || !historyUnread[conversationId]) return;
        delete historyUnread[conversationId];
        writeUnreadPref();
        updateHistoryRowStatus(conversationId);
      }

      function syncActiveTurns() {
        return fetch('/api/chat/active-turns', { cache: 'no-store' })
          .then(function (response) { return response.ok ? response.json() : null; })
          .then(function (data) {
            if (!data || !Array.isArray(data.conversationIds)) return;
            var server = {};
            data.conversationIds.forEach(function (id) { server[id] = true; });
            var changed = false;
            Object.keys(historyWorking).forEach(function (id) {
              if (server[id]) return;
              delete historyWorking[id];
              changed = true;
              // It was working and now it is not: the reply has landed. If the
              // user is somewhere else, that answer is news.
              markConversationUnread(id);
            });
            Object.keys(server).forEach(function (id) {
              if (historyWorking[id]) return;
              historyWorking[id] = true;
              changed = true;
            });
            if (changed) refreshHistoryStatus();
          })
          .catch(function () {
            // Offline, or the server restarted mid-poll: the next poll catches up.
          });
      }

      function buildHistoryItem(conversation) {
        var item = document.createElement('div');
        item.className = 'history-item';
        item.setAttribute('data-id', conversation.id);
        item.setAttribute('role', 'button');
        item.setAttribute('tabindex', '0');
        // Hovering a row now opens its options instead of a title tooltip.
        item.setAttribute('data-no-tooltip', '');

        // The dot before the title is the row's status light: it pulses while
        // a turn runs in this chat, and sits still (with an Unread pill) once
        // a reply has landed in a chat the user is not looking at.
        var statusDot = document.createElement('span');
        statusDot.className = 'history-item-status';
        statusDot.setAttribute('aria-hidden', 'true');
        item.appendChild(statusDot);

        var displayTitle = currentTitleFor(conversation.id);
        var title = document.createElement('span');
        title.className = 'history-item-title';
        // Two copies for the hover marquee (see refreshHistoryTitleMarquee);
        // the second is hidden from assistive tech so the row's name is
        // still read once. setHistoryItemTitle() keeps both in step.
        var titleTrack = document.createElement('span');
        titleTrack.className = 'history-item-title-track';
        var titleText = document.createElement('span');
        titleText.className = 'history-item-title-text';
        titleText.textContent = displayTitle;
        var titleTextLoop = document.createElement('span');
        // The -loop copy stays display:none until the title is measured as
        // overflowing (see chat.css), so fitting titles are never doubled.
        titleTextLoop.className = 'history-item-title-text history-item-title-text-loop';
        titleTextLoop.setAttribute('aria-hidden', 'true');
        titleTextLoop.textContent = displayTitle;
        titleTrack.appendChild(titleText);
        titleTrack.appendChild(titleTextLoop);
        title.appendChild(titleTrack);
        item.appendChild(title);
        // The row is measured on hover/focus from here on; this first pass
        // (after the caller appends the row) marks long titles so their
        // resting fade is in place before the first hover.
        requestAnimationFrame(function () { refreshHistoryTitleMarquee(title); });

        // Shown only on a row that holds an answer the user has not looked at
        // yet; the CSS keeps it hidden unless the row carries data-unread.
        var unreadBadge = document.createElement('span');
        unreadBadge.className = 'history-item-unread';
        unreadBadge.textContent = translate('historyNav.unread');
        item.appendChild(unreadBadge);

        var actionMenu = document.createElement('div');
        actionMenu.className = 'history-item-menu';
        actionMenu.setAttribute('data-conversation-id', conversation.id);
        actionMenu.setAttribute('role', 'menu');
        var menuTitle = document.createElement('span');
        menuTitle.className = 'history-item-menu-title';
        menuTitle.textContent = displayTitle;
        var menuDate = document.createElement('span');
        menuDate.className = 'history-item-menu-date';
        var createdAt = conversation.createdAt || conversation.updatedAt;
        menuDate.textContent = createdAt ? 'Created ' + formatServerTime(createdAt) : 'Creation time unavailable';
        // The second timestamp: when the chat was last used. The list is
        // ordered by it, so it is the one that says how recent a chat is.
        var menuLastActive = document.createElement('span');
        menuLastActive.className = 'history-item-menu-date is-last';
        var updatedAt = conversation.updatedAt;
        menuLastActive.textContent = updatedAt ? 'Last active ' + formatServerTime(updatedAt) : 'Last active unavailable';
        actionMenu.appendChild(menuTitle);
        actionMenu.appendChild(menuDate);
        actionMenu.appendChild(menuLastActive);
        var renameBtn = document.createElement('button');
        renameBtn.type = 'button';
        renameBtn.setAttribute('role', 'menuitem');
        renameBtn.innerHTML = PENCIL_ICON_SVG + '<span>Rename chat</span>';
        renameBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          closeHistoryMenu();
          renameConversation(conversation.id);
        });
        var copyIdBtn = document.createElement('button');
        copyIdBtn.type = 'button';
        copyIdBtn.className = 'history-item-copy-id';
        copyIdBtn.setAttribute('role', 'menuitem');
        copyIdBtn.innerHTML = COPY_ICON_SVG + '<span>' + translate('historyNav.copyId') + '</span>';
        copyIdBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          copyConversationId(conversation.id, copyIdBtn);
        });
        var del = document.createElement('button');
        del.type = 'button';
        del.className = 'history-item-delete';
        del.setAttribute('aria-label', 'Delete conversation');
        del.title = 'Delete chat';
        del.setAttribute('role', 'menuitem');
        del.classList.add('is-danger');
        del.innerHTML = TRASH_ICON_SVG + '<span>Delete chat</span>';
        del.addEventListener('click', function (event) {
          event.stopPropagation();
          closeHistoryMenu();
          deleteConversation(conversation.id);
        });
        actionMenu.appendChild(renameBtn);
        actionMenu.appendChild(copyIdBtn);
        actionMenu.appendChild(del);
        document.body.appendChild(actionMenu);
        // Re-measure for the hover marquee on entry (and on keyboard focus,
        // where there is no hover): the box can differ from load time when
        // the sidebar has been resized or the font has swapped in.
        item.addEventListener('pointerenter', function (event) {
          if (event.pointerType === 'touch') return;
          refreshHistoryTitleMarquee(title);
        });
        item.addEventListener('focus', function () {
          refreshHistoryTitleMarquee(title);
        });
        // Hover opens the popup straight from the row. It waits a beat so
        // merely dragging across the list does not strobe every row's popup,
        // and it closes late enough to let the pointer travel into the popup.
        item.addEventListener('pointerenter', function (event) {
          if (event.pointerType === 'touch') return;
          if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;
          // Dragging across the title to select it must not have the popup
          // land on top of the very text being dragged over.
          if (item.classList.contains('is-title-selecting')) return;
          // On a narrow window the popup cannot sit beside the sidebar; it
          // would cover the row that is being hovered and swallow the click.
          // There the context menu (or keyboard) remains the way to open it.
          if (!historyMenuCanFloat()) return;
          cancelHistoryClose();
          if (historyHoverTimer) clearTimeout(historyHoverTimer);
          historyHoverTimer = setTimeout(function () {
            historyHoverTimer = null;
            if (!item.isConnected || !item.matches(':hover')) return;
            if (item.classList.contains('is-title-selecting')) return;
            if (openHistoryMenu && openHistoryMenu.item === item) return;
            openHistoryMenuFor(item, actionMenu, false);
          }, 110);
        });
        item.addEventListener('pointerleave', function (event) {
          if (event.pointerType === 'touch') return;
          if (historyHoverTimer) {
            clearTimeout(historyHoverTimer);
            historyHoverTimer = null;
          }
          scheduleHistoryClose();
        });
        actionMenu.addEventListener('pointerenter', function () {
          cancelHistoryClose();
        });
        actionMenu.addEventListener('pointerleave', function () {
          scheduleHistoryClose();
        });
        // A chat title is copyable text (see .history-item-title in
        // chat.css), so a drag across it must not fight the hover marquee or
        // the hover popup: while a selection lives inside this row's title
        // the row carries .is-title-selecting, which parks the marquee and
        // keeps the popup from opening over the drag. refreshHistoryRowSelection
        // keeps that class in step with the document selection.
        // True between a press on the title and the release that ends it when
        // the pointer actually travelled: that release still fires a click on
        // the row, and it means "I just copied this", not "open this chat".
        var titleDragged = false;
        item.addEventListener('pointerdown', function () {
          titleDragged = false;
        }, true);
        title.addEventListener('pointerdown', function () {
          item.classList.add('is-title-selecting');
          titleDragged = false;
          closeHistoryMenu();
        });
        // A drag across the title ends in a click on the row's mouseup; that
        // click is the copy, not a request to open the chat, so it is marked
        // here and swallowed by the click handler below. The marker is only
        // armed while the pointer is down ON the title.
        title.addEventListener('pointermove', function (event) {
          if (!item.classList.contains('is-title-selecting')) return;
          if ((event.buttons & 1) === 0) return;
          titleDragged = true;
        });
        // A release (or a lost pointer) ends the drag; if it left a selection
        // behind, the next selectionchange puts the class right back.
        item.addEventListener('pointerup', function () {
          if (!rowTitleHasSelection(title)) item.classList.remove('is-title-selecting');
        });
        item.addEventListener('pointercancel', function () {
          titleDragged = false;
          if (!rowTitleHasSelection(title)) item.classList.remove('is-title-selecting');
        });
        // The row no longer carries its own options button, so a right-click
        // (or a touch long-press) opens the same popup. A right-click on a
        // selection inside the title is left to the browser, which is how
        // the native Copy item is reached.
        item.addEventListener('contextmenu', function (event) {
          if (rowTitleHasSelection(title)) return;
          event.preventDefault();
          openHistoryMenuFor(item, actionMenu, false);
        });
        item.addEventListener('click', function (event) {
          if (event.target.closest('button')) return;
          if (titleDragged) {
            titleDragged = false;
            return;
          }
          closeHistoryMenu();
          openConversation(conversation.id, { title: currentTitleFor(conversation.id) });
        });
        item.addEventListener('keydown', function (event) {
          if (event.target !== item) return;
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
            event.preventDefault();
            openHistoryMenuFor(item, actionMenu, true);
            return;
          }
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            openConversation(conversation.id, { title: currentTitleFor(conversation.id) });
          }
        });

        return item;
      }

      /* The chat you just sent a message in floats to the top of the
         history list. This is a DOM reorder rather than a re-read: the
         server has not stamped the conversation yet at this point, so a
         re-read would still hand back the old order. The list is re-read
         from the server when the turn ends, which is where the confirmed
         order comes from. */
      function promoteHistoryItem(conversationId) {
        if (!conversationId || !historyList) return;
        var item = historyList.querySelector('.history-item[data-id="' + conversationId + '"]');
        if (!item) return;
        function precedingSeparator(node) {
          var current = node ? node.previousElementSibling : null;
          while (current && !current.classList.contains('history-group-label')) {
            current = current.previousElementSibling;
          }
          return current;
        }
        var previousSeparator = precedingSeparator(item);
        // A chat that was just used belongs under Today at the top, even
        // when its old group (say, Last month) is where it used to sit.
        if (previousSeparator
          && previousSeparator.getAttribute('data-group') === 'today'
          && previousSeparator.nextElementSibling === item) return;
        var todaySeparator = historyList.querySelector('.history-group-label[data-group="today"]');
        if (!todaySeparator) {
          todaySeparator = buildHistoryGroupSeparator(
            { key: 'today', label: translate('historyGroups.today') }, 'sidebar');
          historyList.insertBefore(todaySeparator, historyList.firstChild);
        }
        historyList.insertBefore(item, todaySeparator.nextSibling);
        item.setAttribute('data-group', 'today');
        // A separator left heading nothing is removed, so an emptied group
        // never shows a label with no chats under it.
        if (previousSeparator && previousSeparator !== todaySeparator) {
          var next = previousSeparator.nextElementSibling;
          if (!next || next.classList.contains('history-group-label') || next.classList.contains('history-load-more')) {
            previousSeparator.remove();
          }
        }
      }

      /* The sidebar history loads in chunks of this many chats: the
         first chunk on (re)load, then the next whenever the list is
         scrolled near its bottom (or the load-older button at its end is
         used). `generation` invalidates a page still in flight when the
         list is reloaded, and `lastGroupKey` carries the date group
         across chunk boundaries so a separator is never repeated. */
      var HISTORY_PAGE_SIZE = 30;
      var historyListState = {
        loaded: 0,
        hasMore: false,
        loading: false,
        generation: 0,
        lastGroupKey: null
      };
      var historyIntroPlayed = false;

      function updateHistoryFade() {
        if (!historyList) return;
        var moreBelow = historyList.scrollHeight - historyList.clientHeight - historyList.scrollTop > 2;
        historyList.classList.toggle('has-fade', moreBelow);
      }

      function playHistoryIntroFade() {
        if (!historyList || historyIntroPlayed) return;
        historyIntroPlayed = true;
        var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (reduceMotion) return;
        historyList.classList.add('is-defading');
        historyList.addEventListener('animationend', function onHistoryIntroFade(event) {
          if (event.target !== historyList) return;
          historyList.classList.remove('is-defading');
          historyList.removeEventListener('animationend', onHistoryIntroFade);
          updateHistoryFade();
        });
      }

      function appendHistoryItems(list) {
        (list || []).forEach(function (conversation) {
          // Seed the title store from the server, but never overwrite a
          // title this session already set: a rename that landed after
          // this request went out is newer than what the list returns.
          if (!conversationTitles[conversation.id]) conversationTitles[conversation.id] = conversation.title;
          // The list carries the server's view of which chats are working, so
          // a row that arrives working gets its dot without waiting for a poll.
          // A false here never takes a dot away: the list may have been read a
          // moment before the server registered this tab's own turn. Clearing
          // belongs to the turn ending and to the poll, which see the truth.
          if (conversation.working) historyWorking[conversation.id] = true;
          var group = historyGroupFor(conversation);
          if (group && group.key !== historyListState.lastGroupKey) {
            historyListState.lastGroupKey = group.key;
            historyList.appendChild(buildHistoryGroupSeparator(group, 'sidebar'));
          }
          var item = buildHistoryItem(conversation);
          if (group) item.setAttribute('data-group', group.key);
          paintHistoryItemStatus(item);
          historyList.appendChild(item);
        });
        historyListState.loaded += (list || []).length;
      }

      // The button element is reused (only moved to the end after a page
      // lands), so a keyboard user who activated it keeps focus on it.
      function renderHistoryLoadMore() {
        if (!historyList) return;
        var button = historyList.querySelector('.history-load-more');
        if (!historyListState.hasMore) {
          if (button) button.remove();
          return;
        }
        if (!button) {
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'history-load-more';
          button.addEventListener('click', function () {
            loadMoreHistoryItems();
          });
        }
        button.disabled = historyListState.loading;
        button.textContent = historyListState.loading
          ? translate('sidebar.loadingOlder')
          : translate('sidebar.loadOlder');
        historyList.appendChild(button);
      }

      function loadMoreHistoryItems() {
        if (!historyList || historyListState.loading || !historyListState.hasMore) return;
        var generation = historyListState.generation;
        historyListState.loading = true;
        renderHistoryLoadMore();
        fetch('/api/chat/conversations?limit=' + HISTORY_PAGE_SIZE + '&offset=' + historyListState.loaded)
          .then(function (response) { return response.ok ? response.json() : { conversations: [], hasMore: false }; })
          .then(function (data) {
            if (generation !== historyListState.generation) return;
            historyListState.loading = false;
            appendHistoryItems(data.conversations || []);
            historyListState.hasMore = Boolean(data.hasMore);
            renderHistoryLoadMore();
            maybeLoadMoreHistoryItems();
            updateHistoryFade();
          })
          .catch(function (error) {
            if (generation !== historyListState.generation) return;
            historyListState.loading = false;
            // hasMore is unchanged, so the button is re-enabled to retry.
            renderHistoryLoadMore();
            console.error(error);
          });
      }

      // A sidebar taller than one chunk should still be scrollable: keep
      // pulling pages until the list overflows it (or runs out of chats).
      function maybeLoadMoreHistoryItems() {
        if (!historyList || historyListState.loading || !historyListState.hasMore) return;
        if (!historyList.clientHeight) return;
        if (historyList.scrollHeight <= historyList.clientHeight) loadMoreHistoryItems();
      }

      if (historyList) {
        historyList.addEventListener('scroll', function () {
          if (historyListState.loading || !historyListState.hasMore) return;
          var remaining = historyList.scrollHeight - historyList.scrollTop - historyList.clientHeight;
          if (remaining <= 240) loadMoreHistoryItems();
        }, { passive: true });
        historyList.addEventListener('scroll', updateHistoryFade, { passive: true });
        if (window.ResizeObserver) new ResizeObserver(updateHistoryFade).observe(historyList);
        window.addEventListener('resize', updateHistoryFade);
      }

      function loadHistoryList(activeId) {
        closeHistoryMenu();
        document.querySelectorAll('.history-item-menu[data-conversation-id]').forEach(function (menu) { menu.remove(); });
        var generation = ++historyListState.generation;
        historyListState.loading = true;

        fetch('/api/chat/conversations?limit=' + HISTORY_PAGE_SIZE + '&offset=0')
          .then(function (response) { return response.ok ? response.json() : { conversations: [] }; })
          .then(function (data) {
            if (generation !== historyListState.generation) return;
            historyListState.loading = false;
            var list = data.conversations || [];
            historyList.innerHTML = '';
            historyListState.loaded = 0;
            historyListState.lastGroupKey = null;
            historyListState.hasMore = Boolean(data.hasMore);
            if (!list.length) {
              historyListState.hasMore = false;
              historyList.appendChild(historyEmpty);
              updateHistoryFade();
              playHistoryIntroFade();
              if (!activeId) setChatLoading(false);
              return;
            }
            appendHistoryItems(list);
            renderHistoryLoadMore();
            if (activeId) setActiveHistoryItem(activeId);
            if (!activeId) setChatLoading(false);
            maybeLoadMoreHistoryItems();
            updateHistoryFade();
            playHistoryIntroFade();
          })
          .catch(function (error) {
            if (generation !== historyListState.generation) return;
            historyListState.loading = false;
            if (!activeId) setChatLoading(false);
            console.error(error);
          });
      }

      function toolCallFailed(call) {
        var result = call && call.result;
        if (!result || typeof result !== 'object') return false;
        if (result.error || result.timedOut) return true;
        return typeof result.exitCode === 'number' && result.exitCode !== 0;
      }

      function shortenTail(text, max) {
        text = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
        if (text.length <= max) return text;
        return '…' + text.slice(-(max - 1));
      }

      function formatToolPath(value) {
        return shortenTail(String(value == null ? '' : value).replace(/\\/g, '/'), 56);
      }

      function toolLabel(call) {
        var name = call && call.name;
        var args = (call && call.args) || {};
        var result = (call && call.result) || {};
        var pathValue = args.path != null && args.path !== '' ? args.path : result.path;
        var path = formatToolPath(pathValue);
        var label;
        switch (name) {
          case 'get_time':
            label = 'get time';
            break;
          case 'ask_question':
            label = 'ask a question';
            break;
          case 'run_command':
            label = 'run command';
            var command = args.command || result.command || '';
            command = String(command).split('\n')[0];
            if (command) label += ' → ' + shortenTail(command, 70);
            break;
          case 'list_files':
            label = 'list files in ' + (path || '.');
            break;
          case 'read_file':
            label = 'read ' + (path || 'file');
            break;
          case 'write_file':
            label = 'write ' + (path || 'file');
            break;
          case 'edit_file':
            label = 'edit ' + (path || 'file');
            break;
          case 'grep':
            var pattern = args.pattern || result.pattern || '';
            pattern = String(pattern).replace(/\s+/g, ' ');
            var include = args.include || result.include || '';
            label = 'search' + (pattern ? ' "' + shortenTail(pattern, 32) + '"' : '');
            if (path && path !== '.') label += ' in ' + path;
            else if (include) label += ' in ' + include;
            if (path && path !== '.' && include) label += ' (' + include + ')';
            break;
          case 'fetch_url':
            var url = args.url || result.url || '';
            label = 'fetch ' + (url ? shortenTail(url, 60) : 'url');
            break;
          default:
            label = TOOL_LABELS[name] || name || 'tool';
        }
        if (name === 'get_time' && result.time) {
          label += ' → ' + result.time;
        }
        if (toolCallFailed(call)) label += ' · Failed';
        return label;
      }

      // Cheap title for a thought: its last handful of words, so the list
      // reads like a trail of where the model was heading.
      function summarizeThought(text) {
        var words = String(text || '').match(/\S+/g);
        if (!words || !words.length) return '';
        var tail = words.slice(-9).join(' ');
        if (tail.length > 110) tail = '…' + tail.slice(-109);
        return (words.length > 9 ? '… ' : '') + tail;
      }

      function humanizeKey(key) {
        return key
          .replace(/_/g, ' ')
          .replace(/([a-z])([A-Z])/g, '$1 $2')
          .replace(/^./, function (c) { return c.toUpperCase(); });
      }

      // Plain-language fallback for any tool result: one "Key: value" line
      // per field instead of a raw JSON dump. Nested objects/arrays get
      // JSON-stringified inline only as a last resort (kept short), since
      // there's no generic way to prose-ify arbitrary nested data.
      function humanizeValue(value) {
        if (value === null || value === undefined) return '—';
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value);
        if (Array.isArray(value)) {
          if (!value.length) return 'None';
          if (value.every(function (v) { return typeof v === 'string' || typeof v === 'number'; })) return value.join(', ');
          return value.map(function (v) { return typeof v === 'object' ? JSON.stringify(v) : v; }).join('; ');
        }
        return JSON.stringify(value);
      }

      function renderFieldList(container, obj) {
        var keys = Object.keys(obj);
        if (!keys.length) {
          var empty = document.createElement('p');
          empty.className = 'tool-details-meta';
          empty.textContent = 'No fields to show.';
          container.appendChild(empty);
          return;
        }
        var table = document.createElement('table');
        table.className = 'tool-details-table';
        var tbody = document.createElement('tbody');
        keys.forEach(function (key) {
          var row = document.createElement('tr');
          var k = document.createElement('th');
          k.scope = 'row';
          k.textContent = humanizeKey(key);
          var v = document.createElement('td');
          v.textContent = humanizeValue(obj[key]);
          row.appendChild(k);
          row.appendChild(v);
          tbody.appendChild(row);
        });
        table.appendChild(tbody);
        container.appendChild(table);
      }

      // Per-tool renderers for a fully natural-language summary, checked
      // before falling back to the generic field-list above.
      var TOOL_RESULT_RENDERERS = {
        get_time: function (container, call) {
          var p = document.createElement('p');
          p.className = 'tool-details-prose';
          p.textContent = 'The current time is ' + (call.result && call.result.time || 'unknown') + '.';
          container.appendChild(p);
        },
        ask_question: function (container, call) {
          var questions = (call.result && call.result.questions) || [];
          questions.forEach(function (q) {
            var p = document.createElement('p');
            p.className = 'tool-details-prose';
            p.textContent = q.question + (q.options && q.options.length ? ' (options: ' + q.options.join(', ') + ')' : '');
            container.appendChild(p);
          });
        },
        run_command: function (container, call) {
          var result = call.result || {};
          var command = result.command || (call.args && call.args.command) || '';
          var box = document.createElement('div');
          box.className = 'tool-terminal';

          var commandLine = document.createElement('div');
          commandLine.className = 'tool-terminal-command';
          var prompt = document.createElement('span');
          prompt.className = 'tool-terminal-prompt';
          prompt.textContent = '$';
          var commandText = document.createElement('code');
          commandText.textContent = command;
          commandLine.appendChild(prompt);
          commandLine.appendChild(commandText);
          box.appendChild(commandLine);

          var output = [result.stdout, result.stderr].filter(Boolean).join('\n');
          if (output) {
            var pre = document.createElement('pre');
            pre.className = 'tool-terminal-output';
            pre.textContent = output;
            box.appendChild(pre);
          }
          if (result.error) {
            var error = document.createElement('p');
            error.className = 'tool-details-prose tool-terminal-error';
            error.textContent = result.error;
            box.appendChild(error);
          } else if (!output) {
            var empty = document.createElement('p');
            empty.className = 'tool-details-meta';
            empty.textContent = 'No output.';
            box.appendChild(empty);
          }

          var meta = [];
          if (typeof result.exitCode === 'number') meta.push('Exit code ' + result.exitCode);
          if (result.timedOut) meta.push('Timed out');
          if (result.truncated) meta.push('Output truncated');
          if (result.cwd) meta.push('in ' + result.cwd);
          if (meta.length) {
            var metaLine = document.createElement('div');
            metaLine.className = 'tool-details-meta';
            metaLine.textContent = meta.join(' · ');
            box.appendChild(metaLine);
          }
          container.appendChild(box);
        },
        list_files: function (container, call) {
          var result = call.result || {};
          var entries = Array.isArray(result.entries) ? result.entries : [];
          var box = document.createElement('div');
          box.className = 'tool-terminal';
          if (entries.length) {
            var pre = document.createElement('pre');
            pre.className = 'tool-terminal-output';
            pre.textContent = entries.map(function (entry) {
              return entry.path + (entry.bytes != null ? '  (' + entry.bytes + ' bytes)' : '');
            }).join('\n');
            box.appendChild(pre);
          } else {
            var empty = document.createElement('p');
            empty.className = 'tool-details-meta';
            empty.textContent = result.error || 'No files.';
            box.appendChild(empty);
          }
          if (result.truncated) {
            var note = document.createElement('div');
            note.className = 'tool-details-meta';
            note.textContent = 'Listing truncated';
            box.appendChild(note);
          }
          container.appendChild(box);
        },
        read_file: function (container, call) {
          var result = call.result || {};
          var box = document.createElement('div');
          box.className = 'tool-terminal';
          var heading = document.createElement('div');
          heading.className = 'tool-terminal-command';
          var pathText = document.createElement('code');
          pathText.textContent = result.path || (call.args && call.args.path) || 'file';
          heading.appendChild(pathText);
          box.appendChild(heading);
          var pre = document.createElement('pre');
          pre.className = 'tool-terminal-output';
          pre.textContent = result.error || result.content || '';
          box.appendChild(pre);
          if (result.truncated) {
            var note = document.createElement('div');
            note.className = 'tool-details-meta';
            note.textContent = result.note || 'File truncated';
            box.appendChild(note);
          }
          container.appendChild(box);
        },
        write_file: function (container, call) {
          var result = call.result || {};
          var p = document.createElement('p');
          p.className = 'tool-details-prose' + (result.error ? ' tool-terminal-error' : '');
          p.textContent = result.error || ((result.created ? 'Created ' : 'Updated ') + (result.path || 'file') + ' (' + (result.bytes || 0) + ' bytes)');
          container.appendChild(p);
        },
        edit_file: function (container, call) {
          var result = call.result || {};
          var p = document.createElement('p');
          p.className = 'tool-details-prose' + (result.error ? ' tool-terminal-error' : '');
          p.textContent = result.error || ('Edited ' + (result.path || 'file') + ' — ' + (result.replacements || 0) + ' replacement' + (result.replacements === 1 ? '' : 's'));
          container.appendChild(p);
        },
      };

      function buildToolDetails(container, call) {
        container.innerHTML = '';
        var args = call.args || {};
        var renderer = TOOL_RESULT_RENDERERS[call.name];

        if (!renderer && Object.keys(args).length > 0) {
          var argsLabel = document.createElement('div');
          argsLabel.className = 'tool-details-section-label';
          argsLabel.textContent = 'Arguments';
          container.appendChild(argsLabel);
          var argsBox = document.createElement('div');
          argsBox.className = 'tool-details-fields';
          renderFieldList(argsBox, args);
          container.appendChild(argsBox);
        }

        var resultLabel = document.createElement('div');
        resultLabel.className = 'tool-details-section-label';
        resultLabel.textContent = 'Result';
        container.appendChild(resultLabel);

        if (renderer) {
          renderer(container, call);
        } else {
          var resultBox = document.createElement('div');
          resultBox.className = 'tool-details-fields';
          renderFieldList(resultBox, call.result || {});
          container.appendChild(resultBox);
        }

        var duration = typeof call.durationMs === 'number' ? (call.durationMs / 1000).toFixed(2) + ' sec' : null;
        if (duration) {
          var meta = document.createElement('div');
          meta.className = 'tool-details-meta';
          meta.textContent = 'Took ' + duration;
          container.appendChild(meta);
        }
      }

      function createToolStep(call, isActive) {
        var step = document.createElement('details');
        var failed = !isActive && toolCallFailed(call);
        step.className = 'tool-step' + (isActive ? ' is-active' : (failed ? ' is-failed' : ' is-done'));
        step.open = Boolean(isActive);

        var summary = document.createElement('summary');
        summary.className = 'tool-summary';
        var dot = document.createElement('span');
        dot.className = 'tool-dot';
        var label = document.createElement('span');
        label.className = 'tool-label';
        label.textContent = toolLabel(call) + (isActive ? '...' : '');
        var chevron = document.createElement('span');
        chevron.className = 'tool-summary-chevron';
        chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        summary.appendChild(dot);
        summary.appendChild(label);
        summary.appendChild(chevron);
        step.appendChild(summary);

        var detail = document.createElement('div');
        detail.className = 'tool-details';
        if (isActive) {
          var waiting = document.createElement('div');
          waiting.className = 'tool-details-meta';
          waiting.textContent = 'Waiting for result…';
          detail.appendChild(waiting);
        } else {
          buildToolDetails(detail, call);
        }
        step.appendChild(detail);
        return step;
      }

      function finishToolStep(step, call) {
        step.classList.remove('is-active');
        var failed = toolCallFailed(call);
        step.classList.toggle('is-failed', failed);
        step.classList.toggle('is-done', !failed);
        step.open = false;
        step.querySelector('.tool-label').textContent = toolLabel(call);
        buildToolDetails(step.querySelector('.tool-details'), call);
      }

      var BRAIN_ICON_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
        '<path d="M9.5 2A2.5 2.5 0 0 1 12 4.5v15a2.5 2.5 0 0 1-4.96.44 2.5 2.5 0 0 1-2.96-3.08 3 3 0 0 1-.34-5.58 2.5 2.5 0 0 1 1.32-4.24 2.5 2.5 0 0 1 4.44-2.04Z"/>' +
        '<path d="M14.5 2A2.5 2.5 0 0 0 12 4.5v15a2.5 2.5 0 0 0 4.96.44 2.5 2.5 0 0 0 2.96-3.08 3 3 0 0 0 .34-5.58 2.5 2.5 0 0 0-1.32-4.24 2.5 2.5 0 0 0-4.44-2.04Z"/></svg>';
      var TOOL_GROUP_SPINNER_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
      var TOOL_GROUP_CHECK_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';

      function createThoughtStep(initialText, isActive) {
        var step = document.createElement('details');
        step.className = 'thought-step' + (isActive ? ' is-active' : '');
        step.open = Boolean(isActive);
        var summary = document.createElement('summary');
        summary.className = 'thought-summary';
        var brain = document.createElement('span');
        brain.className = 'thought-brain';
        brain.innerHTML = BRAIN_ICON_SVG;
        var label = document.createElement('span');
        label.className = 'thought-label';
        label.textContent = summarizeThought(initialText) || translate('chat.thought');
        var chevron = document.createElement('span');
        chevron.className = 'tool-summary-chevron';
        chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        summary.appendChild(brain);
        summary.appendChild(label);
        summary.appendChild(chevron);
        var body = document.createElement('div');
        body.className = 'thought-body';
        body.textContent = initialText || '';
        step.appendChild(summary);
        step.appendChild(body);
        return step;
      }

      // Prose the model wrote alongside a tool call is a step of the work,
      // not the answer: it lives inside the group body so it stays in order
      // with the calls around it instead of floating in the transcript.
      function createProseStep(text) {
        var step = document.createElement('div');
        step.className = 'tool-prose-step';
        var bubble = document.createElement('div');
        bubble.className = 'chat-bubble bot';
        bubble.innerHTML = renderMarkdown(text);
        step.appendChild(bubble);
        return step;
      }

      // `open` is true only for a group that belongs to a turn still running:
      // the work in progress should be visible, then fold away when done.
      function createToolGroup(open) {
        var group = document.createElement('details');
        group.className = 'tool-group';
        group.open = Boolean(open);
        var summary = document.createElement('summary');
        summary.className = 'tool-group-summary';
        summary.innerHTML =
          '<span class="tool-group-icon" aria-hidden="true">' + TOOL_GROUP_SPINNER_SVG + '</span>' +
          '<span class="tool-group-label"></span>' +
          '<span class="tool-group-chevron"><svg viewBox="0 0 24 24" fill="none"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
        var body = document.createElement('div');
        body.className = 'tool-group-body';
        group.appendChild(summary);
        group.appendChild(body);
        // A group the user opened (or closed) by hand keeps that choice when
        // the turn ends instead of snapping shut under them.
        summary.addEventListener('click', function () {
          group.setAttribute('data-user-toggle', 'true');
        });
        updateToolGroupSummary(group, 0, Boolean(open));
        return group;
      }

      function updateToolGroupSummary(group, seconds, running) {
        if (!group) return;
        var label = group.querySelector('.tool-group-label');
        var actions = group.querySelectorAll('.tool-group-body .tool-step').length;
        if (label) {
          label.textContent = translate('chat.simplified') + ' ' + formatElapsed(seconds) + ' · ' +
            actions + ' ' + translate(actions === 1 ? 'chat.action' : 'chat.actions');
        }
        var icon = group.querySelector('.tool-group-icon');
        if (icon) icon.innerHTML = running ? TOOL_GROUP_SPINNER_SVG : TOOL_GROUP_CHECK_SVG;
        group.classList.toggle('is-running', Boolean(running));
      }

      // A live group stays open for as long as the turn runs, so the work in
      // progress (including prose written alongside a call) is visible, then
      // folds away when the turn is over. A group the user opened or closed
      // by hand keeps their choice instead.
      function collapseToolGroups(groups) {
        if (!groups) return;
        Array.prototype.forEach.call(groups, function (group) {
          if (!group.hasAttribute('data-user-toggle')) group.open = false;
        });
      }

      function deleteConversation(conversationId) {
        customConfirm({
          title: 'Delete chat',
          message: 'Are you sure you want to delete this chat?',
          confirmText: 'Delete',
          danger: true
        }).then(function (confirmed) {
          if (!confirmed) return;
          delete conversationCache[conversationId];
          delete conversationMessageSnapshots[conversationId];
          delete conversationTitles[conversationId];
          fetch('/api/chat/conversations/' + conversationId, { method: 'DELETE' })
            .then(function () {
              if (conversationId === currentConversationId) startNewChat();
              loadHistoryList(currentConversationId);
              // The navigator can be open behind the confirm dialog.
              if (historyNavOpen) loadHistoryNavigator();
            })
            .catch(function (error) { console.error(error); });
        });
      }

      function deleteAllConversations() {
        customConfirm({
          title: 'Delete all chats',
          message: 'Are you sure you want to delete ALL chats? This action cannot be undone.',
          confirmText: 'Delete all',
          danger: true
        }).then(function (confirmed) {
          if (!confirmed) return;
          conversationCache = {};
          conversationMessageSnapshots = {};
          conversationTitles = {};
          fetch('/api/chat/conversations', { method: 'DELETE' })
            .then(function () {
              startNewChat();
              loadHistoryList(null);
              closeSettings();
            })
            .catch(function (error) { console.error(error); });
        });
      }

      /* The archived identity is the shipped base, so a reset only replaces
         the working INITIUM.md: the user's own file is lost, which is why it
         asks first. The next turn reads the restored text from disk. */
      function resetPersonality() {
        customConfirm({
          title: translate('settings.resetIdentityTitle'),
          message: translate('settings.resetIdentityConfirm'),
          confirmText: translate('settings.resetIdentity'),
          danger: true
        }).then(function (confirmed) {
          if (!confirmed) return;
          settingsResetIdentityBtn.disabled = true;
          if (settingsIdentityStatus) {
            settingsIdentityStatus.textContent = translate('settings.identityResetting');
          }
          fetch('/api/chat/identity/reset', { method: 'POST' })
            .then(function (response) {
              return response.json().catch(function () { return {}; }).then(function (body) {
                if (!response.ok) {
                  throw new Error(body.error || translate('settings.identityResetFailed'));
                }
                return body;
              });
            })
            .then(function () {
              if (settingsIdentityStatus) {
                settingsIdentityStatus.textContent = translate('settings.identityResetDone');
              }
            })
            .catch(function (error) {
              if (settingsIdentityStatus) {
                settingsIdentityStatus.textContent = error.message || translate('settings.identityResetFailed');
              }
            })
            .then(function () {
              settingsResetIdentityBtn.disabled = false;
            });
        });
      }

      /* Deleting the account is permanent and takes the chats with it, so
         the user confirms, waits through a cooling-off period, confirms once
         more, and then enters their password before the request goes out. */
      function deleteAccount() {
        customConfirm({
          title: 'Delete account',
          message: 'This permanently removes your account, every saved chat and your profile. You will need to confirm again after a 30-second wait.',
          confirmText: 'Continue',
          danger: true
        }).then(function (confirmed) {
          if (!confirmed) return null;
          return customConfirm({
            title: 'Confirm account deletion',
            message: 'This cannot be undone. You can cancel while the 30-second wait runs; then confirm again to continue.',
            confirmText: 'Delete account',
            waitSeconds: 30,
            danger: true
          });
        }).then(function (confirmedAgain) {
          if (!confirmedAgain) return null;
          return customPrompt({
            title: 'Enter your password',
            message: 'One last step: enter your password to permanently delete this account.',
            placeholder: 'Your password',
            confirmText: 'Delete account',
            inputType: 'password',
            danger: true
          });
        }).then(function (password) {
          if (!password) return;
          fetch('/api/auth/account', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: password })
          }).then(function (response) {
            if (response.status === 204) {
              // The account and every chat attached to it are gone, so the
              // local copies go with them rather than being left behind
              // for the next person to sign in on this browser.
              conversationCache = {};
              conversationMessageSnapshots = {};
              conversationTitles = {};
              try {
                localStorage.removeItem('initium-last-conversation');
              } catch (error) { /* storage disabled - nothing to clear */ }
              window.location.href = '/';
              return;
            }
            return response.json().catch(function () { return {}; }).then(function (body) {
              showNotice('Could not delete account', body.error || 'Please try again.');
            });
          }).catch(function (error) {
            console.error(error);
            showNotice('Could not delete account', 'We could not reach the server. Please try again.');
          });
        });
      }

      function createBotShell(turnId, sourceMessage, assistantMessageId) {
        var row = document.createElement('div');
        row.className = 'bot-row';
        if (sourceMessage) row.setAttribute('data-source', sourceMessage);
        if (turnId) row.setAttribute('data-turn-id', turnId);
        if (assistantMessageId) row.setAttribute('data-assistant-message-id', assistantMessageId);
        var logo = document.createElement('span');
        logo.className = 'bot-logo';
        logo.setAttribute('aria-hidden', 'true');
        logo.innerHTML = BOT_LOGO_SVG;
        var content = document.createElement('div');
        content.className = 'bot-content';
        var timeline = document.createElement('div');
        timeline.className = 'bot-timeline';
        content.appendChild(timeline);
        row.appendChild(logo);
        row.appendChild(content);
        return { row: row, content: content, timeline: timeline };
      }

      function renderStoredMessage(msg, sourceMessage, deferredUsers) {
        if (msg.role === 'user') {
          var userRow = addBubble(msg.content, 'user', parseServerDate(msg.createdAt), msg.images);
          if (userRow && msg.id) userRow.setAttribute('data-message-id', msg.id);
          return;
        }
        if (msg.role !== 'assistant') return;

        enteractivity();
        var date = parseServerDate(msg.createdAt);
        var deferred = deferredUsers || {};
        var segment = null;

        function ensureSegment() {
          if (segment) return segment;
          segment = createBotShell(msg.id, sourceMessage, msg.id);
          segment.groupSeconds = 0;
          segment.toolGroup = null;
          messages.appendChild(segment.row);
          return segment;
        }

        function ensureToolGroupFor(seg) {
          if (seg.toolGroup) return seg.toolGroup;
          seg.toolGroup = createToolGroup();
          seg.timeline.appendChild(seg.toolGroup);
          updateToolGroupSummary(seg.toolGroup, seg.groupSeconds || 0, false);
          return seg.toolGroup;
        }

        function appendTextBlock(seg, text) {
          var bubble = document.createElement('div');
          bubble.className = 'chat-bubble bot';
          bubble.innerHTML = renderMarkdown(text);
          seg.timeline.appendChild(bubble);
        }

        function dropEmptySegment() {
          if (segment && !segment.timeline.childNodes.length) {
            segment.row.remove();
            segment = null;
          }
        }

        var traceEntries = Array.isArray(msg.trace) ? msg.trace : null;
        if (!traceEntries && ((msg.toolCalls && msg.toolCalls.length) || (msg.generationTimes && msg.generationTimes.length))) {
          // Older messages kept tools and generation times in separate arrays.
          traceEntries = [];
          (msg.generationTimes || []).forEach(function (seconds) {
            traceEntries.push({ type: 'simplified', seconds: seconds, actions: 0 });
          });
          (msg.toolCalls || []).forEach(function (toolCall) {
            traceEntries.push({ type: 'tool', call: toolCall });
          });
        }

        (traceEntries || []).forEach(function (entry) {
          if (entry.type === 'steer') {
            // The user's message was injected here, mid-turn. Keep the work
            // above it, render the saved user message, and continue the
            // assistant's timeline below it.
            dropEmptySegment();
            var steerMessage = deferred[String(entry.messageId)];
            if (steerMessage) {
              var steerRow = addBubble(steerMessage.content, 'user', parseServerDate(steerMessage.createdAt), steerMessage.images);
              if (steerRow && steerMessage.id) steerRow.setAttribute('data-message-id', steerMessage.id);
              if (steerRow) steerRow.setAttribute('data-inline-steer', 'true');
              delete deferred[String(steerMessage.id)];
            }
            segment = null;
            return;
          }
          if (entry.type === 'reasoning' && entry.content) {
            var thoughtSeg = ensureSegment();
            var thoughtGroup = ensureToolGroupFor(thoughtSeg);
            thoughtGroup.querySelector('.tool-group-body').appendChild(createThoughtStep(entry.content, false));
            return;
          }
          if (entry.type === 'text' && entry.content) {
            // Prose the model wrote alongside a tool call is a step of the
            // work, not part of the answer: it belongs inside the group, in
            // order with the calls around it.
            var proseSeg = ensureSegment();
            var proseGroup = ensureToolGroupFor(proseSeg);
            proseGroup.querySelector('.tool-group-body').appendChild(createProseStep(entry.content));
            return;
          }
          if (entry.type === 'tool' && entry.call) {
            var seg = ensureSegment();
            var group = ensureToolGroupFor(seg);
            group.querySelector('.tool-group-body').appendChild(createToolStep(entry.call, false));
            updateToolGroupSummary(group, seg.groupSeconds || 0, false);
            return;
          }
          if (entry.type === 'simplified') {
            var simplSeg = ensureSegment();
            simplSeg.groupSeconds = (simplSeg.groupSeconds || 0) + (Number(entry.seconds) || 0);
            if (simplSeg.toolGroup) updateToolGroupSummary(simplSeg.toolGroup, simplSeg.groupSeconds, false);
          }
        });

        if (msg.content) {
          appendTextBlock(ensureSegment(), msg.content);
        }
        if (segment) {
          finalizeStoredThoughts(segment);
          segment.content.appendChild(makeMeta(msg.content || '', formatTime(date), true, segment.row));
        }
      }

      function finalizeStoredThoughts(segment) {
        if (!segment) return;
        segment.timeline.querySelectorAll('.thought-step.is-active').forEach(function (thought) {
          thought.classList.remove('is-active');
          thought.open = false;
        });
      }

      var conversationCache = {};
      // The last loaded transcript per chat, kept even after the cache entry
      // is invalidated for a new turn. The context meter uses it to estimate
      // a prompt for old rows that never stored a window snapshot.
      var conversationMessageSnapshots = {};

      // A turn keeps running on the server when its chat is left. Opening the
      // chat again attaches to the turn's live event stream: the server
      // replays everything that already happened (rounds, tool steps, streamed
      // prose) and then keeps sending new events. The reopened chat therefore
      // rebuilds the same timeline the original tab had, not a generic
      // "still working" placeholder.
      var pendingResumeStream = null;
      var pendingResumeConversationId = null;

      function abortPendingResumeStream() {
        if (pendingResumeStream) {
          try {
            pendingResumeStream.abort();
          } catch (error) {
            // Older browsers without AbortController: the stream is simply
            // left to finish on its own and its events are generation-guarded.
          }
        }
        pendingResumeStream = null;
        pendingResumeConversationId = null;
      }

      // The source prompt of a running turn is the first user row after the
      // last saved assistant row. Later user rows are steers that belong
      // after the assistant output, so the live row goes between them.
      function findResumeAnchor() {
        if (!messages) return null;
        var children = messages.children;
        var lastBot = -1;
        var i;
        for (i = 0; i < children.length; i++) {
          if (children[i].classList && children[i].classList.contains('bot-row')) lastBot = i;
        }
        for (i = lastBot + 1; i < children.length; i++) {
          if (children[i].classList && children[i].classList.contains('msg-user')) {
            var bubble = children[i].querySelector('.chat-bubble.user');
            return { row: children[i], text: bubble ? bubble.textContent : '' };
          }
        }
        return null;
      }

      function findUserRowById(messageId) {
        if (!messages || messageId == null) return null;
        var rows = messages.querySelectorAll('.msg-user[data-message-id]');
        for (var i = 0; i < rows.length; i++) {
          if (rows[i].getAttribute('data-message-id') === String(messageId)) return rows[i];
        }
        return null;
      }

      function resumeActiveTurn(conversationId, requestGeneration, data, fresh) {
        if (!conversationId || requestGeneration !== viewGeneration || currentConversationId !== conversationId) return;
        abortPendingResumeStream();
        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var options = controller ? { cache: 'no-store', signal: controller.signal } : { cache: 'no-store' };
        pendingResumeStream = controller;
        pendingResumeConversationId = conversationId;

        function stillHere() {
          return requestGeneration === viewGeneration && currentConversationId === conversationId;
        }

        function release() {
          if (pendingResumeConversationId === conversationId) {
            pendingResumeStream = null;
            pendingResumeConversationId = null;
          }
        }

        // A 204 means the turn finished before the subscription landed. The
        // saved reply is already readable, so hand back to the ordinary
        // transcript reload instead of inventing an empty live row.
        fetch('/api/chat/conversations/' + conversationId + '/live', options)
          .then(function (response) {
            if (!response) return null;
            if (response.status === 204) {
              // No turn is running. The row that prompted this check may be a
              // stale cached copy whose turn finished a moment ago, so read
              // the transcript once more when it currently ends with a prompt.
              var last = data && data.messages && data.messages[data.messages.length - 1];
              if (!stillHere() || !last || last.role !== 'user') return null;
              return fetch('/api/chat/conversations/' + conversationId + '?limit=' + MESSAGE_PAGE_SIZE, { cache: 'no-store' })
                .then(function (result) { return result.ok ? result.json() : null; })
                .then(function (current) {
                  if (!stillHere() || !current) return null;
                  conversationCache[current.id] = current;
                  renderConversation(current, conversationId, false);
                  return null;
                });
            }
            if (!response.ok) return null;
            var ready = fresh && data
              ? Promise.resolve(data)
              : fetch('/api/chat/conversations/' + conversationId + '?limit=' + MESSAGE_PAGE_SIZE, { cache: 'no-store' })
                .then(function (result) { return result.ok ? result.json() : null; });
            return ready.then(function (current) {
              if (!stillHere()) return null;
              if (!current) return null;
              var last = current.messages[current.messages.length - 1];
              if (!fresh || !data) {
                conversationCache[current.id] = current;
                renderConversation(current, conversationId, false);
              }
              if (!last || last.role !== 'user') {
                // The turn stored its reply while we were opening the chat.
                // The fresh transcript above already has it.
                return null;
              }
              var anchor = findResumeAnchor();
              if (!anchor) return null;
              isResponding = true;
              refreshEdit();
              sendBotReply(anchor.text, {
                resume: true,
                response: response,
                insertAfter: anchor.row,
                requestGeneration: requestGeneration,
                conversationId: conversationId,
                controller: controller,
              });
              return response;
            });
          })
          .then(function (response) {
            if (!response || !stillHere()) {
              if (controller) {
                try { controller.abort(); } catch (error) { /* already closed */ }
              }
              release();
            }
          })
          .catch(function (error) {
            if (controller) {
              try { controller.abort(); } catch (abortError) { /* already closed */ }
            }
            release();
            if (error && error.name === 'AbortError') return;
            console.error(error);
          });
      }

      var MESSAGE_PAGE_SIZE = 40;

      function loadEarlierMessages(conversationId, before, button) {
        button.disabled = true;
        button.textContent = translate('chat.loadingEarlier');
        fetch('/api/chat/conversations/' + conversationId + '?limit=' + MESSAGE_PAGE_SIZE + '&before=' + encodeURIComponent(before))
          .then(function (response) { return response.ok ? response.json() : Promise.reject(new Error('not_found')); })
          .then(function (older) {
            var cached = conversationCache[conversationId];
            if (!cached) return;
            var previousHeight = messages.scrollHeight;
            var previousTop = chatWrap.scrollTop;
            cached.messages = (older.messages || []).concat(cached.messages || []);
            cached.hasMore = Boolean(older.hasMore);
            cached.nextBefore = older.nextBefore || null;
            renderConversation(cached, conversationId, false);
            chatWrap.scrollTop = previousTop + (messages.scrollHeight - previousHeight);
          })
          .catch(function (error) {
            console.error(error);
            button.disabled = false;
            button.textContent = translate('chat.loadEarlier');
          });
      }

      function renderConversation(data, conversationId, pushState) {
        currentConversationId = data.id;
        conversationMessageSnapshots[data.id] = (data.messages || []).slice();
        refreshChatActionAvailability();
        if (chatTopTitle) chatTopTitle.textContent = data.title;
        document.title = data.title ? data.title + ' — Initium' : 'Chat — Initium';
        // The chat comes with the context window the server trims against and
        // the last stored context snapshot. Anything live from the previous
        // view is dropped.
        var windowTokens = Number(data.contextWindow);
        if (isFinite(windowTokens) && windowTokens > 0) contextWindowTokens = windowTokens;
        liveContext = null;
        contextBusyCount = 0;
        applyConversationContext(data);
        resetChatView();
        paintContextUsage();
        // A steer message belongs inside the assistant turn that consumed
        // it, not after it. Collect those ids from the traces first, defer
        // their user rows, and let renderStoredMessage place each one at its
        // split point. Messages not consumed by a saved reply (the turn is
        // still running, or it failed) stay in their normal position.
        var inlineSteerIds = {};
        (data.messages || []).forEach(function (msg) {
          if (msg.role !== 'assistant' || !Array.isArray(msg.trace)) return;
          msg.trace.forEach(function (entry) {
            if (entry.type === 'steer' && entry.messageId) inlineSteerIds[String(entry.messageId)] = true;
          });
        });
        var deferredUsers = {};
        var lastUserMessage = '';
        data.messages.forEach(function (msg) {
          if (msg.role === 'user') {
            if (inlineSteerIds[String(msg.id)]) {
              deferredUsers[String(msg.id)] = msg;
              return;
            }
            lastUserMessage = msg.content;
            noteMessageTime(parseServerDate(msg.createdAt), msg.role);
            renderStoredMessage(msg, '');
            return;
          }
          noteMessageTime(parseServerDate(msg.createdAt), msg.role);
          renderStoredMessage(msg, msg.role === 'assistant' ? lastUserMessage : '', deferredUsers);
        });
        // Defensive: a page cut can hide the assistant reply that references
        // a steer. Do not silently drop the user's message.
        Object.keys(deferredUsers).forEach(function (id) {
          renderStoredMessage(deferredUsers[id], '');
        });
        if (data.hasMore && data.nextBefore) {
          var loadEarlier = document.createElement('button');
          loadEarlier.type = 'button';
          loadEarlier.className = 'load-earlier-messages';
          loadEarlier.textContent = translate('chat.loadEarlier');
          loadEarlier.addEventListener('click', function () {
            loadEarlierMessages(conversationId, data.nextBefore, loadEarlier);
          });
          messages.insertBefore(loadEarlier, messages.firstChild);
        }
        // A question turn that is still the last message is interactive
        // again after a reload: the payload is stored with the message, so
        // the card is rebuilt instead of degrading to its plain-text summary.
        var lastMessage = data.messages[data.messages.length - 1];
        // Follow-up chips now live in the answer activity, so the latest
        // turn can restore them after a reload instead of losing them.
        setSuggestions([]);
        if (lastMessage && lastMessage.role === 'assistant') {
          var lastAnswer = (data.activity || []).find(function (entry) {
            return entry.kind === 'answer' && entry.messageId === lastMessage.id;
          });
          var savedSuggestions = lastAnswer && lastAnswer.details && lastAnswer.details.suggestions;
          if (savedSuggestions && savedSuggestions.length) {
            setSuggestions(savedSuggestions);
            showFollowup();
          }
        }
        if (lastMessage && lastMessage.role === 'assistant' && lastMessage.question && lastMessage.question.length) {
          renderQuestionCard(questionDock, lastMessage.question, function (answerText) {
            handleUserMessage(answerText);
          });
        }
        if (data.messages.length) {
          chatWrap.classList.add('has-messages');
          hasEnteredactivity = true;
          refreshRetry();
          refreshEdit();
        }
        setActiveHistoryItem(conversationId);
        closeMobileSidebar();
        chatWrap.scrollTop = chatWrap.scrollHeight;
        // A short conversation never scrolls, so the jump to the bottom fires
        // no scroll event and the caption would never learn that a chat is
        // loaded. Re-evaluate it here instead.
        updateScrollBtn();
        setLastConversationCookie(conversationId);
        updateUrlForConversation(conversationId, pushState);
      }

      function openConversation(conversationId, options) {
        closeHistoryMenu();
        // An inline edit belongs to the chat that is being left; it must not
        // survive into another conversation's transcript.
        if (activeMessageEditor) closeMessageEditor();
        if (settingsOpen) closeSettings();
        // Re-selecting the chat that is already streaming must not tear down
        // the live row it is showing just to rebuild it.
        if (conversationId === currentConversationId && isResponding) {
          closeMobileSidebar();
          return;
        }
        var pushState = !options || options.pushState !== false;
        var knownTitle = options && options.title;
        viewGeneration++;
        abortPendingResumeStream();
        currentConversationId = conversationId;
        // The user is looking at this chat now, so whatever landed in it is read.
        clearConversationUnread(conversationId);
        var requestGeneration = viewGeneration;
        isResponding = false;
        setAgentPaused(false);
        followOutput = false;
        // Whatever was running belongs to the chat that is being left.
        liveContext = null;
        contextState = null;
        sessionState = null;
        contextBusyCount = 0;
        paintContextUsage();
        if (followTimer) {
          clearInterval(followTimer);
          followTimer = null;
        }

        // Optimistic frontend response: update the chrome instantly so the
        // user gets immediate feedback without waiting for the network.
        if (knownTitle && chatTopTitle) chatTopTitle.textContent = knownTitle;
        setActiveHistoryItem(conversationId);
        closeMobileSidebar();
        updateUrlForConversation(conversationId, pushState);
        setLastConversationCookie(conversationId);

        // Instant switch for already-visited conversations — no loader at all.
        var cached = conversationCache[conversationId];
        if (cached) {
          setChatLoading(false);
          renderConversation(cached, conversationId, false);
          resumeActiveTurn(conversationId, requestGeneration, cached, false);
          return;
        }

        setChatLoading(true);

        fetch('/api/chat/conversations/' + conversationId + '?limit=' + MESSAGE_PAGE_SIZE)
          .then(function (response) {
            if (!response.ok) throw new Error('not_found');
            return response.json();
          })
          .then(function (data) {
            if (requestGeneration !== viewGeneration) return;
            setChatLoading(false);
            conversationCache[data.id] = data;
            renderConversation(data, conversationId, false);
            resumeActiveTurn(conversationId, requestGeneration, data, true);
          })
          .catch(function (error) {
            if (requestGeneration !== viewGeneration) return;
            setChatLoading(false);
            if (error && error.message === 'not_found') clearLastConversationCookie();
            console.error(error);
          });
      }

      var hasEnteredactivity = false;

      /* The composer is centred in the empty state and pinned to the floor once
         there are messages, so it has to travel between the two. settleForm()
         is handed that distance; it just has to apply it, so the form walks
         the path the eye expects instead of teleporting. Pure transform, so
         nothing reflows and no scrollbar flickers mid-flight. */
      function settleForm(shift) {
        if (!form || !(shift > 0)) return;
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

        var timer = null;
        function stop() {
          form.classList.remove('is-settling');
          form.style.removeProperty('--settle-shift');
          form.removeEventListener('animationend', onEnd);
          if (timer) clearTimeout(timer);
        }
        function onEnd(event) {
          // animationend bubbles, and the toolbar/model picker animate too.
          if (event.target !== form || event.animationName !== 'chat-form-settle') return;
          stop();
        }

        form.style.setProperty('--settle-shift', shift + 'px');
        form.classList.add('is-settling');
        form.addEventListener('animationend', onEnd);
        // Belt and braces: never strand the class (tab hidden mid-flight,
        // compositor dropped the animation) or the composer mid-air.
        timer = setTimeout(stop, 700);
      }

      function enteractivity() {
        if (empty && !empty.classList.contains('is-leaving')) {
          empty.classList.add('is-leaving');
          setTimeout(function () {
            if (empty && empty.parentNode) empty.remove();
          }, 280);
        }
        if (!hasEnteredactivity) {
          hasEnteredactivity = true;
          // FLIP: read the composer either side of the toggle. Both reads
          // force layout, so the difference IS the distance to travel.
          var centredTop = form.getBoundingClientRect().top;
          chatWrap.classList.add('has-messages');
          settleForm(centredTop - form.getBoundingClientRect().top);
          // The pane just left the empty state, so the caption has to be
          // re-evaluated: the class flip on its own fires no scroll event.
          updateScrollBtn();
        }
      }

      var isResponding = false;
      var agentPaused = false;
      var activeThinkingClockSync = null;
      var pauseRequestPending = false;
      var queue = [];
      // Set by the running turn so a steer can cut the assistant timeline at
      // the moment the user sent it, not only when the server injects it.
      var activeAssistantSplit = null;

      function syncPauseButton() {
        if (!pauseBtn) return;
        var active = Boolean(isResponding);
        pauseBtn.hidden = !active;
        var paused = active && Boolean(agentPaused);
        pauseBtn.classList.toggle('is-paused', paused);
        pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
        var label = translate(paused ? 'composer.resume' : 'composer.pause');
        pauseBtn.setAttribute('aria-label', label);
        pauseBtn.setAttribute('title', label);
        pauseBtn.setAttribute('data-tooltip', label);
      }

      function setAgentPaused(paused) {
        agentPaused = Boolean(paused);
        syncPauseButton();
        if (typeof document !== 'undefined') {
          document.querySelectorAll('.thinking-phase').forEach(function (phaseEl) {
            var base = phaseEl.getAttribute('data-phase-label') || 'Thinking';
            phaseEl.textContent = agentPaused ? translate('composer.paused') : base + '...';
          });
          document.querySelectorAll('.bot-logo.is-generating').forEach(function (logoEl) {
            logoEl.classList.toggle('is-paused', agentPaused);
          });
        }
        syncFaviconGenerating();
        paintContextUsage();
        if (activeThinkingClockSync) activeThinkingClockSync();
      }

      var chatToastEl = null;
      var chatToastTimer = null;
      function showChatToast(message) {
        if (!message) return;
        if (!chatToastEl) {
          chatToastEl = document.createElement('div');
          chatToastEl.className = 'chat-toast';
          chatToastEl.setAttribute('role', 'status');
          chatToastEl.setAttribute('aria-live', 'polite');
          document.body.appendChild(chatToastEl);
        }
        chatToastEl.textContent = message;
        chatToastEl.classList.add('is-visible');
        if (chatToastTimer) clearTimeout(chatToastTimer);
        chatToastTimer = setTimeout(function () {
          chatToastTimer = null;
          if (chatToastEl) chatToastEl.classList.remove('is-visible');
        }, 3000);
      }

      function toggleAgentPause() {
        if (!pauseBtn || pauseRequestPending || !isResponding || !currentConversationId) return;
        var conversationId = currentConversationId;
        var nextPaused = !agentPaused;
        pauseRequestPending = true;
        pauseBtn.disabled = true;
        fetch('/api/chat/pause', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId: conversationId, paused: nextPaused }),
        })
          .then(function (response) {
            return response.json().catch(function () { return {}; }).then(function (body) {
              if (!response.ok) {
                var error = new Error(body.error || translate('composer.pauseFailed'));
                error.inactive = response.status === 409;
                throw error;
              }
              return body;
            });
          })
          .then(function (body) {
            if (currentConversationId === conversationId) setAgentPaused(Boolean(body.paused));
          })
          .catch(function (error) {
            if (!error || !error.inactive) {
              console.error(error);
              showChatToast(translate('composer.pauseFailed'));
            }
          })
          .then(function () {
            pauseRequestPending = false;
            if (pauseBtn) pauseBtn.disabled = false;
            syncPauseButton();
          });
      }

      if (pauseBtn) pauseBtn.addEventListener('click', toggleAgentPause);

      function setComposerToolLock(locked) {
        if (!form) return;
        form.classList.toggle('is-tool-running', locked);
        if (!locked && chatInputArea) chatInputArea.classList.remove('is-asking');
        // Keep the composer usable so the user can steer the agent mid-turn.
        // (Do not disable input/buttons while a tool is running.)
      }

      function renderQueue() {
        queueCount.textContent = String(queue.length);
        queueBar.hidden = queue.length === 0;
        while (queueList.firstChild) queueList.removeChild(queueList.firstChild);
        queue.forEach(function (item) {
          var row = document.createElement('div');
          row.className = 'queue-item';
          row.textContent = item.text;
          queueList.appendChild(row);
        });
        positionScrollBtn();
      }

      function enqueueMessage(text, row, images) {
        queue.push({
          text: text,
          row: row && row.isConnected ? row : null,
          images: Array.isArray(images) && images.length ? images : null,
        });
        renderQueue();
      }

      function dropQueuedRows() {
        queue.forEach(function (item) {
          if (item.row && item.row.parentNode) item.row.parentNode.removeChild(item.row);
        });
      }

      // Steering is two-step: the server saves and queues the message right
      // away, but the model only reads it at the start of the next round.
      // These markers keep the optimistic bubble honest about those states so
      // "sent" never looks like "the model has seen it".
      var steerMarkers = [];
      var steerDelivered = {};

      var STEER_STATUS_KEYS = {
        sending: 'chat.steerSending',
        pending: 'chat.steerPending',
        queued: 'chat.steerQueued',
        'in-context': 'chat.steerInContext',
        waiting: 'chat.steerWaiting',
        failed: 'chat.steerFailed',
      };

      function setSteerStatus(row, state) {
        if (!row || !row.isConnected) return;
        var status = row.querySelector('.msg-steer-status');
        if (!status) {
          status = document.createElement('span');
          status.className = 'msg-steer-status';
          status.setAttribute('role', 'status');
          var meta = row.querySelector('.msg-meta');
          if (meta) row.insertBefore(status, meta);
          else row.appendChild(status);
        }
        var key = STEER_STATUS_KEYS[state] || STEER_STATUS_KEYS.pending;
        status.textContent = translate(key);
        status.setAttribute('data-state', state);
        row.setAttribute('data-steer-state', state);
      }

      function removeSteerMarker(marker) {
        var index = steerMarkers.indexOf(marker);
        if (index >= 0) steerMarkers.splice(index, 1);
      }

      function markSteerDelivered(event) {
        if (!event) return null;
        if (event.messageId) steerDelivered[event.messageId] = true;
        var marker = null;
        if (event.messageId) {
          marker = steerMarkers.find(function (candidate) {
            return !candidate.settled && candidate.messageId === event.messageId;
          }) || null;
        }
        if (!marker && event.content != null) {
          marker = steerMarkers.find(function (candidate) {
            return !candidate.settled && !candidate.messageId && !candidate.delivered && candidate.content === event.content;
          }) || null;
        }
        if (!marker) return null;
        marker.delivered = true;
        if (event.messageId && !marker.messageId) {
          marker.messageId = event.messageId;
          marker.row.setAttribute('data-message-id', event.messageId);
        }
        setSteerStatus(marker.row, 'in-context');
        removeSteerMarker(marker);
        return marker.row;
      }

      // The turn can end before the queued message is read. It is already
      // saved in the conversation, so it belongs to the next turn; say that
      // instead of leaving a spinner up forever.
      function settleSteerMarkers() {
        steerMarkers.slice().forEach(function (marker) {
          if (marker.delivered) return;
          marker.settled = true;
          setSteerStatus(marker.row, 'waiting');
        });
        steerMarkers = steerMarkers.filter(function (marker) { return !marker.delivered && !marker.settled; });
      }

      function onBotDone() {
        isResponding = false;
        setAgentPaused(false);
        setComposerToolLock(false);
        // Any steer that never made it into a model round is saved for the
        // next one, so it must stop looking like it is about to be read.
        settleSteerMarkers();
        // The latest prompt can be edited again once its answer is complete.
        refreshEdit();
        // The server stamps the conversation while the turn runs, so the
        // history is re-read here: the chat that was just used is now the
        // most recently used one and belongs on top of the list.
        if (currentConversationId) loadHistoryList(currentConversationId);
        if (queue.length) {
          var next = queue.shift();
          renderQueue();
          handleUserMessage(next.text, {
            row: next.row,
            images: next.images && next.images.length ? next.images : undefined,
          });
        } else {
          if (followOutput) scrollPageBottom(false);
          updateScrollBtn();
        }
      }

      queueToggle.addEventListener('click', function () {
        var collapsed = queueBar.classList.toggle('is-collapsed');
        queueToggle.setAttribute('aria-expanded', String(!collapsed));
        positionScrollBtn();
      });

      queueEdit.addEventListener('click', function () {
        if (!queue.length) return;
        input.value = queue.map(function (item) { return item.text; }).join('\n');
        dropQueuedRows();
        queue = [];
        renderQueue();
        autosizeInput();
        input.focus();
      });

      queueForget.addEventListener('click', function () {
        dropQueuedRows();
        queue = [];
        renderQueue();
      });

      function autosizeInput() {
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 140) + 'px';
        form.classList.toggle('has-draft', Boolean(input.value.trim()) || (Array.isArray(pendingImages) && pendingImages.length > 0));
        // Every path that writes the textarea - typing, dictation, queue edit,
        // a new chat - passes through here, so the suggestions palette stays
        // in step from this one place.
        if (typeof syncComposerSuggestions === 'function') syncComposerSuggestions();
      }

      input.addEventListener('input', autosizeInput);
      input.addEventListener('input', function () {
        if (promptTemplateState) {
          clearPromptTemplateInput();
          return;
        }
        if (input.value.indexOf('[]') !== -1) {
          promptTemplateState = { command: null, values: {} };
          renderPromptTemplateEditor(true);
        }
      });

      input.addEventListener('keydown', function (e) {
        // The suggestion palette owns arrow keys, Tab and Enter while it is
        // open above the composer.
        if (suggestionKeydown(e)) return;
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          form.requestSubmit();
        }
      });

      var emptyInner = empty ? empty.innerHTML : '';

      function syncFaviconGenerating() {
        if (window.initiumFavicon && typeof window.initiumFavicon.setGenerating === 'function') {
          window.initiumFavicon.setGenerating(Boolean(document.querySelector('.bot-logo.is-generating:not(.is-paused)')));
        }
      }

      function setLogoGenerating(logoEl, generating) {
        if (!logoEl) return;
        var active = Boolean(generating);
        logoEl.classList.toggle('is-generating', active);
        logoEl.classList.toggle('is-paused', active && Boolean(agentPaused));
        syncFaviconGenerating();
      }

      function setChatLoading(isLoading) {
        if (chatLoading) chatLoading.hidden = !isLoading;
        if (chatWrap) chatWrap.classList.toggle('is-loading', isLoading);
      }

      /* The new-chat control: the Utilities row at the top of the column. */
      var newChatBtn = document.getElementById('new-chat-btn-util');
      var chatTopTitle = document.getElementById('chat-top-title');
      var currentConversationId = null;
      var viewGeneration = 0;

      function resetChatView() {
        if (activeMessageEditor) closeMessageEditor();
        messages.innerHTML = '';
        syncFaviconGenerating();
        resetMessageTimeGap();
        var d = document.createElement('div');
        d.className = 'chat-empty';
        d.id = 'chat-empty';
        d.innerHTML = emptyInner;
        messages.appendChild(d);
        if (typeof translateElement === 'function') translateElement(d);
        empty = d;
        chatWrap.classList.remove('has-messages');
        hasEnteredactivity = false;
        hideFollowup();
        if (typeof questionDock !== 'undefined' && questionDock) {
          questionDock.classList.remove('is-active');
          questionDock.innerHTML = '';
        }
        queue = [];
        renderQueue();
        input.value = '';
        if (typeof closeComposerSuggestions === 'function') closeComposerSuggestions({ focusInput: false });
        if (typeof clearPendingImages === 'function') clearPendingImages();
        autosizeInput();
        input.focus();
        followOutput = false;
        if (followTimer) {
          clearInterval(followTimer);
          followTimer = null;
        }
        chatWrap.scrollTop = 0;
        updateScrollBtn();
        syncPauseButton();
      }

      function startNewChat(options) {
        if (settingsOpen) closeSettings();
        var pushState = !options || options.pushState !== false;
        viewGeneration++;
        abortPendingResumeStream();
        // New chat is purely local — never show the loader here, and clear
        // any loader left behind by an in-flight conversation fetch.
        isResponding = false;
        setAgentPaused(false);
        setComposerToolLock(false);
        setChatLoading(false);
        currentConversationId = null;
        clearLiveContext();
        contextState = null;
        sessionState = null;
        contextBusyCount = 0;
        paintContextUsage();
        // No chat is loaded, so there is no title to show: the pill keeps
        // only the sidebar toggle until a conversation is opened.
        if (chatTopTitle) chatTopTitle.textContent = '';
        document.title = 'Chat — Initium';
        resetChatView();
        welcomePromptsExpanded = false;
        renderWelcomePrompts();
        setActiveHistoryItem(null);
        closeMobileSidebar();
        clearLastConversationCookie();
        updateUrlForNewChat(pushState);
      }

      if (newChatBtn) newChatBtn.addEventListener('click', startNewChat);

      autosizeInput();

      var micBtn = document.getElementById('chat-mic');
      var SpeechRecognitionCtor = window.SpeechRecognition || window.webkitSpeechRecognition;
      if (micBtn && SpeechRecognitionCtor) {
        micBtn.hidden = false;
        var recognition = new SpeechRecognitionCtor();
        recognition.lang = navigator.language || navigator.userLanguage || 'en-US';
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        var isRecording = false;
        var voiceDraft = '';
        var voiceFinal = '';

        recognition.addEventListener('result', function (event) {
          var interim = '';
          for (var i = event.resultIndex; i < event.results.length; i++) {
            var transcript = event.results[i][0].transcript;
            if (event.results[i].isFinal) voiceFinal += transcript;
            else interim += transcript;
          }
          input.value = voiceDraft + voiceFinal + interim;
          autosizeInput();
          input.focus();
        });

        recognition.addEventListener('end', function () {
          isRecording = false;
          micBtn.classList.remove('is-recording');
          if (voiceFinal) {
            input.value = voiceDraft + voiceFinal;
            autosizeInput();
          }
          voiceDraft = '';
          voiceFinal = '';
        });

        recognition.addEventListener('error', function () {
          isRecording = false;
          micBtn.classList.remove('is-recording');
        });

        micBtn.addEventListener('click', function () {
          if (isRecording) {
            recognition.stop();
            return;
          }
          voiceDraft = input.value ? input.value + ' ' : '';
          voiceFinal = '';
          isRecording = true;
          micBtn.classList.add('is-recording');
          recognition.start();
        });
      }

      // ---------- Composer expand / collapse (ChatGPT-style) ----------
      // One toggle button, two states: the pill stays clean while it is an
      // empty row (the button only fades in once there is a draft or the
      // composer is expanded), then the arrows-out icon grows the composer
      // into a tall rounded rectangle and the arrows-in icon shrinks it back.
      var chatExpand = document.getElementById('chat-expand');
      function setChatExpanded(open) {
        if (!form || !chatExpand) return;
        form.classList.toggle('is-expanded', open);
        chatExpand.setAttribute('aria-expanded', String(open));
        var label = open ? 'Collapse composer' : 'Expand composer';
        chatExpand.setAttribute('aria-label', label);
        chatExpand.setAttribute('data-tooltip', label);
        // The tooltip may already be pinned to this button; re-read its label
        // so a hover that survives the click shows the next action, and the
        // anchor point follows whatever moved.
        if (tooltipTarget === chatExpand) showChatTooltip(chatExpand);
      }
      if (chatExpand) {
        chatExpand.addEventListener('click', function (event) {
          event.stopPropagation();
          setChatExpanded(!form.classList.contains('is-expanded'));
          autosizeInput();
          input.focus();
        });
        // Escape backs out of the expanded composer just like it dismisses
        // the pickers.
        form.addEventListener('keydown', function (e) {
          if (e.key === 'Escape' && form.classList.contains('is-expanded')) {
            setChatExpanded(false);
            autosizeInput();
          }
        });
      }

      // ---------- Effort level picker ----------
      var effortPicker = document.getElementById('effort-picker');
      var effortTrigger = document.getElementById('effort-picker-trigger');
      var effortPanel = document.getElementById('effort-picker-panel');
      var effortLabel = document.getElementById('effort-picker-label');
      var effortModeTooltip = document.getElementById('effort-mode-tooltip');
      var effortSlider = document.getElementById('effort-slider');
      var welcomeSubtitleEl = document.querySelector('.welcome-subtitle');
      var EFFORT_STORAGE_KEY = 'initium-effort-level';
      var EFFORT_MODES = ['chat', 'mini', 'agent'];
      var effortLevel = 'agent';
      try {
        var savedEffort = localStorage.getItem(EFFORT_STORAGE_KEY);
        if (EFFORT_MODES.indexOf(savedEffort) !== -1) effortLevel = savedEffort;
      } catch (error) {
        // Storage is optional; agent remains the default.
      }

      function effortKey(base, id) {
        return base + (id === 'chat' ? 'Chat' : (id === 'mini' ? 'Mini' : 'Agent'));
      }
      function effortLabelKey(id) {
        return id === 'chat' ? 'effort.chat' : (id === 'mini' ? 'effort.mini' : 'effort.agent');
      }

      function refreshEffortPicker() {
        var labelText = translate(effortLabelKey(effortLevel));
        if (effortLabel) effortLabel.textContent = labelText;
        if (effortTrigger) {
          effortTrigger.setAttribute('data-effort', effortLevel);
          effortTrigger.setAttribute('aria-label', translate('composer.effortCurrent', { level: labelText }));
          effortTrigger.setAttribute('title', translate('composer.effortCurrent', { level: labelText }));
        }
        if (effortPicker) effortPicker.setAttribute('data-effort', effortLevel);
        if (effortModeTooltip) {
          effortModeTooltip.textContent = labelText;
          effortModeTooltip.setAttribute('aria-label', translate('composer.effortCurrent', { level: labelText }));
        }
        if (effortSlider) {
          var effortIndex = EFFORT_MODES.indexOf(effortLevel);
          effortSlider.value = String(effortIndex < 0 ? 2 : effortIndex);
          effortSlider.setAttribute('aria-valuetext', labelText);
        }
        if (welcomeSubtitleEl) {
          welcomeSubtitleEl.textContent = translate(effortKey('welcome.subtitle', effortLevel));
          welcomeSubtitleEl.setAttribute('data-effort', effortLevel);
        }
      }

      function setEffortLevel(value) {
        if (EFFORT_MODES.indexOf(value) === -1) return;
        effortLevel = value;
        try { localStorage.setItem(EFFORT_STORAGE_KEY, effortLevel); } catch (error) { /* best effort */ }
        refreshEffortPicker();
      }

      function setEffortPickerOpen(open) {
        if (!effortPicker || !effortPanel || !effortTrigger) return;
        effortPicker.classList.toggle('is-open', open);
        effortPanel.hidden = !open;
        effortTrigger.setAttribute('aria-expanded', String(open));
      }

      if (effortTrigger && effortPanel) {
        effortTrigger.addEventListener('click', function (event) {
          event.stopPropagation();
          setEffortPickerOpen(effortPanel.hidden);
        });
        if (effortModeTooltip) {
          effortModeTooltip.addEventListener('click', function () {
            var nextIndex = (EFFORT_MODES.indexOf(effortLevel) + 1) % EFFORT_MODES.length;
            setEffortLevel(EFFORT_MODES[nextIndex]);
          });
        }
        if (effortSlider) {
          effortSlider.addEventListener('input', function () {
            var index = Number(effortSlider.value);
            if (index >= 0 && index < EFFORT_MODES.length) setEffortLevel(EFFORT_MODES[index]);
          });
        }
        document.addEventListener('click', function (event) {
          if (!effortPicker.contains(event.target)) setEffortPickerOpen(false);
        });
        document.addEventListener('keydown', function (event) {
          if (event.key === 'Escape' && !effortPanel.hidden) {
            setEffortPickerOpen(false);
            effortTrigger.focus({ preventScroll: true });
          }
        });
      }
      refreshEffortPicker();

      // Compatibility shims for settings/dialogs that used the old card strip.
      var modelPicker = document.getElementById('model-picker');
      var modelPickerTrigger = document.getElementById('model-picker-trigger');
      function setActionPanelOpen() {}
      function setModelPickerOpen() {}

      // ---------- Image attachments ----------
      var chatImageInput = document.getElementById('chat-image-input');
      var chatAttachmentStrip = document.getElementById('chat-attachment-strip');
      var pendingImages = [];
      var MAX_PENDING_IMAGES = 4;
      var MAX_IMAGE_FILE_BYTES = 8 * 1024 * 1024;
      var ALLOWED_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif'];

      // Image lightbox: upload previews and chat images both open here.
      var imageViewerOverlay = document.getElementById('image-viewer-overlay');
      var imageViewerImg = document.getElementById('image-viewer-img');
      var imageViewerCloseBtn = document.getElementById('image-viewer-close');
      var imageViewerOpen = false;

      function hideImageViewer() {
        imageViewerOpen = false;
        if (imageViewerOverlay) {
          imageViewerOverlay.classList.remove('is-visible');
          imageViewerOverlay.hidden = true;
        }
        if (imageViewerImg) imageViewerImg.removeAttribute('src');
      }

      function openImageViewer(src, alt) {
        if (!imageViewerOverlay || !imageViewerImg || !src) return;
        imageViewerImg.src = src;
        imageViewerImg.alt = alt || translate('chat.imagePreview');
        imageViewerOverlay.hidden = false;
        imageViewerOverlay.classList.add('is-visible');
        if (!imageViewerOpen) {
          imageViewerOpen = true;
          openOverlayLayer({ id: 'image-viewer', z: 1300, close: hideImageViewer });
        }
        if (imageViewerCloseBtn) imageViewerCloseBtn.focus();
      }

      function closeImageViewer() {
        if (imageViewerOpen) closeOverlayLayer('image-viewer');
        else hideImageViewer();
      }

      if (imageViewerCloseBtn) {
        imageViewerCloseBtn.addEventListener('click', function (event) {
          event.stopPropagation();
          closeImageViewer();
        });
      }
      if (imageViewerOverlay) {
        imageViewerOverlay.addEventListener('click', function (event) {
          if (event.target === imageViewerOverlay) closeImageViewer();
        });
      }
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && imageViewerOpen) closeImageViewer();
      });
      document.addEventListener('click', function (event) {
        var img = event.target && event.target.closest ? event.target.closest('.msg-images img') : null;
        if (!img) return;
        openImageViewer(img.src, img.alt);
      });

      function refreshAttachmentStrip() {
        if (!chatAttachmentStrip) return;
        chatAttachmentStrip.textContent = '';
        pendingImages.forEach(function (image, index) {
          var item = document.createElement('div');
          item.className = 'chat-attachment';
          var preview = document.createElement('img');
          preview.src = image.dataUrl;
          preview.alt = image.name || ('Image ' + (index + 1));
          preview.title = translate('chat.viewImage');
          preview.addEventListener('click', function () {
            openImageViewer(image.dataUrl, preview.alt);
          });
          var remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'chat-attachment-remove';
          remove.setAttribute('aria-label', translate('composer.removeImage'));
          remove.setAttribute('title', translate('composer.removeImage'));
          remove.innerHTML = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
          remove.addEventListener('click', function () {
            pendingImages.splice(index, 1);
            refreshAttachmentStrip();
            if (input) input.focus({ preventScroll: true });
          });
          item.appendChild(preview);
          item.appendChild(remove);
          chatAttachmentStrip.appendChild(item);
        });
        chatAttachmentStrip.hidden = pendingImages.length === 0;
        if (typeof autosizeInput === 'function') autosizeInput();
      }

      function restoreDraftHeight() {
        if (!input) return;
        input.style.height = 'auto';
        input.style.height = Math.min(input.scrollHeight, 140) + 'px';
        if (form) {
          form.classList.toggle('has-draft', Boolean(input.value.trim()) || pendingImages.length > 0);
        }
      }

      function readImageFileAsDataUrl(file) {
        return new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () { resolve(String(reader.result || '')); };
          reader.onerror = function () { reject(new Error('Could not read image.')); };
          reader.readAsDataURL(file);
        });
      }

      // Large photos are downscaled before they are sent so a few attachments
      // stay comfortably inside the request and storage budgets.
      function compressImageDataUrl(dataUrl) {
        return new Promise(function (resolve) {
          var image = new Image();
          image.onload = function () {
            try {
              var maxSide = 1600;
              var scale = Math.min(1, maxSide / Math.max(image.naturalWidth || 1, image.naturalHeight || 1));
              var width = Math.max(1, Math.round((image.naturalWidth || 1) * scale));
              var height = Math.max(1, Math.round((image.naturalHeight || 1) * scale));
              var canvas = document.createElement('canvas');
              canvas.width = width;
              canvas.height = height;
              var ctx = canvas.getContext('2d');
              if (!ctx) return resolve(dataUrl);
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(0, 0, width, height);
              ctx.drawImage(image, 0, 0, width, height);
              resolve(canvas.toDataURL('image/jpeg', 0.86));
            } catch (error) {
              resolve(dataUrl);
            }
          };
          image.onerror = function () { resolve(dataUrl); };
          image.src = dataUrl;
        });
      }

      function prepareImageFile(file) {
        if (!file || ALLOWED_IMAGE_TYPES.indexOf(file.type) === -1) {
          return Promise.reject(new Error(translate('composer.imageTypeError')));
        }
        if (file.size > MAX_IMAGE_FILE_BYTES) {
          return Promise.reject(new Error(translate('composer.imageTooLarge')));
        }
        return readImageFileAsDataUrl(file).then(function (dataUrl) {
          if (!dataUrl) throw new Error(translate('composer.imageReadError'));
          if (file.type !== 'image/gif' && (file.size > 1.4 * 1024 * 1024 || dataUrl.length > 2.5 * 1024 * 1024)) {
            return compressImageDataUrl(dataUrl);
          }
          return dataUrl;
        }).then(function (finalUrl) {
          if (finalUrl.length > 5.8 * 1024 * 1024) throw new Error(translate('composer.imageTooLarge'));
          return {
            dataUrl: finalUrl,
            name: (file.name || 'image').slice(0, 120),
            type: finalUrl.indexOf('data:image/jpeg') === 0 ? 'image/jpeg' : (file.type || 'image/png'),
          };
        });
      }

      function addImageFiles(files) {
        var list = Array.prototype.slice.call(files || []).filter(function (file) {
          return file && ALLOWED_IMAGE_TYPES.indexOf(file.type) !== -1;
        });
        if (!list.length) return;
        var room = MAX_PENDING_IMAGES - pendingImages.length;
        if (room <= 0) {
          showNotice(translate('composer.attachTitle'), translate('composer.imageLimit'));
          return;
        }
        var accepted = list.slice(0, room);
        if (list.length > room) {
          showNotice(translate('composer.attachTitle'), translate('composer.imageLimit'));
        }
        var failures = [];
        Promise.all(accepted.map(function (file) {
          return prepareImageFile(file).then(function (image) {
            pendingImages.push(image);
            refreshAttachmentStrip();
          }).catch(function (error) {
            failures.push(error && error.message ? error.message : translate('composer.imageReadError'));
          });
        })).then(function () {
          if (failures.length) showNotice(translate('composer.attachTitle'), failures[0]);
          var stillRoom = MAX_PENDING_IMAGES - pendingImages.length;
          if (list.length > accepted.length && stillRoom === 0) {
            // Limit notice was already shown above.
          }
          refreshAttachmentStrip();
        });
      }

      function takePendingImages() {
        var images = pendingImages.slice();
        pendingImages = [];
        refreshAttachmentStrip();
        return images;
      }

      function clearPendingImages() {
        if (!pendingImages.length) return;
        pendingImages = [];
        refreshAttachmentStrip();
      }

      // The composer's "+" menu runs the image picker as a command, so the
      // file input only needs its own change handler here.
      if (chatImageInput) {
        chatImageInput.addEventListener('change', function () {
          addImageFiles(chatImageInput.files);
          chatImageInput.value = '';
        });
      }
      if (form) {
        form.addEventListener('paste', function (event) {
          var items = event.clipboardData && event.clipboardData.items;
          if (!items) return;
          var files = [];
          for (var i = 0; i < items.length; i++) {
            if (items[i].kind === 'file' && items[i].type && items[i].type.indexOf('image/') === 0) {
              var file = items[i].getAsFile();
              if (file) files.push(file);
            }
          }
          if (!files.length) return;
          event.preventDefault();
          addImageFiles(files);
        });
        form.addEventListener('dragover', function (event) {
          if (!event.dataTransfer || Array.prototype.indexOf.call(event.dataTransfer.types || [], 'Files') === -1) return;
          event.preventDefault();
          form.classList.add('is-dragging-images');
        });
        form.addEventListener('dragleave', function (event) {
          if (event.relatedTarget && form.contains(event.relatedTarget)) return;
          form.classList.remove('is-dragging-images');
        });
        form.addEventListener('drop', function (event) {
          form.classList.remove('is-dragging-images');
          var files = event.dataTransfer && event.dataTransfer.files;
          if (!files || !files.length) return;
          var images = Array.prototype.slice.call(files).filter(function (file) {
            return file && file.type && file.type.indexOf('image/') === 0;
          });
          if (!images.length) return;
          event.preventDefault();
          addImageFiles(images);
        });
      }

      // ---------- Smart suggestions / slash command palette ----------
      // A non-AI command palette shown above the composer when the draft starts
      // with "/" (or when the "+" button is clicked). It mixes actions with
      // prompt templates. Templates declare parameters and open small,
      // Discord-style input bars before sending the composed message.
      var composerSuggestions = document.getElementById('composer-suggestions');
      var suggestionsList = document.getElementById('composer-suggestions-list');
      var suggestionsEmpty = document.getElementById('composer-suggestions-empty');
      var promptTemplateEditor = document.getElementById('prompt-template-editor');

      /* One glyph per command, so two neighbours in the same family never read
         as the same row. The families (actions, writing, code, learn, ideas,
         plan) each get a hue in the stylesheet via .suggestion-item-icon's
         data-category - the icon tells you what a command IS, the colour tells
         you what kind of thing it is. */
      var SUGGESTION_ICONS = {
        action: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M13 3 5 13h6l-1 8 8-11h-6l1-7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
        plus: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
        search: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.8"/><path d="m20 20-3.7-3.7" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
        pencil: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20h9" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        trash: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 7h16M9.5 7V4.5h5V7M6.5 7l1 12.5h9L17.5 7M10.5 11v5.5M13.5 11v5.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        chip: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M10 3.5V7M14 3.5V7M10 17v3.5M14 17v3.5M3.5 10H7M3.5 14H7M17 10h3.5M17 14h3.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        settings: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="3.2" stroke="currentColor" stroke-width="1.8"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        palette: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3.2a8.8 8.8 0 1 0 0 17.6c1 0 1.8-.8 1.8-1.8 0-.5-.2-.9-.5-1.2-.3-.3-.4-.7-.4-1.1 0-1 .8-1.8 1.8-1.8h1.7A4.6 4.6 0 0 0 21 10.3c0-4-4-7.1-9-7.1Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><circle cx="7.6" cy="11.5" r="1.1" fill="currentColor"/><circle cx="10.4" cy="7.8" r="1.1" fill="currentColor"/><circle cx="14.8" cy="7.6" r="1.1" fill="currentColor"/></svg>',
        board: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="12.5" rx="2" stroke="currentColor" stroke-width="1.8"/><path d="M7.5 8.5h6M7.5 12h4M12 16.5V20M8.5 20h7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        list: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M8 6h12M8 12h12M8 18h8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M4 6h.01M4 12h.01M4 18h.01" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>',
        globe: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.8" stroke="currentColor" stroke-width="1.8"/><path d="M3.4 12h17.2M12 3.2c2.5 2.5 3.9 5.5 3.9 8.8s-1.4 6.3-3.9 8.8c-2.5-2.5-3.9-5.5-3.9-8.8S9.5 5.7 12 3.2Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
        pen: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M20.1 4.9a2.6 2.6 0 0 0-3.7 0L7 14.3V19h4.7l9.4-9.4a2.6 2.6 0 0 0 0-3.7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m14.4 6.6 3 3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        shrink: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 9h5V4M20 15h-5v5M20 9h-5V4M4 15h5v5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        expand: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 4H4v5M15 20h5v-5M15 4h5v5M9 20H4v-5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        check: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m4.5 12.5 4.7 4.7L19.5 7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        mail: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2.2" stroke="currentColor" stroke-width="1.8"/><path d="m3.6 7.2 8.4 5.8 8.4-5.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        bug: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9.2 6.6a3 3 0 0 1 5.6 0" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><rect x="7" y="6.6" width="10" height="12.4" rx="5" stroke="currentColor" stroke-width="1.8"/><path d="M3 11h4M17 11h4M3.6 17h3.4M17 17h3.4M12 7v12" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        regex: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 7.5v9M5.1 9.7l7.8 4.6M12.9 9.7l-7.8 4.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="18" cy="16.2" r="1.3" fill="currentColor"/></svg>',
        database: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><ellipse cx="12" cy="6" rx="7.8" ry="3" stroke="currentColor" stroke-width="1.8"/><path d="M4.2 6v6c0 1.7 3.5 3 7.8 3s7.8-1.3 7.8-3V6M4.2 12v6c0 1.7 3.5 3 7.8 3s7.8-1.3 7.8-3v-6" stroke="currentColor" stroke-width="1.8"/></svg>',
        scale: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 4.5V20M8 20h8M4.5 8h15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="m4.5 8-2 5.2h4L4.5 8ZM19.5 8l-2 5.2h4L19.5 8Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
        outline: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.2" stroke="currentColor" stroke-width="1.8"/><path d="M7.2 9h9.6M7.2 13h9.6M7.2 17h5.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        quiz: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.8" stroke="currentColor" stroke-width="1.8"/><path d="M9.4 9.6a2.6 2.6 0 1 1 3.8 2.3c-.8.5-1.2 1-1.2 1.9M12 16.9h.01" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        calendar: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2.2" stroke="currentColor" stroke-width="1.8"/><path d="M3 10h18M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
        map: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m3 7 6-2 6 2 6-2v12l-6 2-6-2-6 2V7Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9 5v12M15 7v12" stroke="currentColor" stroke-width="1.7"/></svg>',
        bowl: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M4 11h16a8 8 0 0 1-16 0Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M9.5 8.4c0-1.4 1-1.9 1-3.2M13.5 8.4c0-1.4 1-1.9 1-3.2" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
        compass: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.8" stroke="currentColor" stroke-width="1.8"/><path d="m15.6 8.4-2.1 5.1-5.1 2.1 2.1-5.1 5.1-2.1Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
        writing: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        code: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m8 8-4 4 4 4M16 8l4 4-4 4M14 5l-4 14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        plan: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 6h11M9 12h11M9 18h11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="m3.5 6 1.2 1.2L7 5M3.5 12l1.2 1.2L7 11M3.5 18l1.2 1.2L7 17" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        learn: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M3 8.5 12 4l9 4.5-9 4.5-9-4.5Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M7 11v4.5c1.5 1.3 3.2 2 5 2s3.5-.7 5-2V11" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
        idea: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 18h6M10 21h4M8.5 14.5A6 6 0 1 1 15.5 14.5c-.9.7-1.5 1.5-1.5 2.5h-4c0-1-.6-1.8-1.5-2.5Z" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
        image: '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2.4" stroke="currentColor" stroke-width="1.8"/><circle cx="8.6" cy="9.6" r="1.6" stroke="currentColor" stroke-width="1.6"/><path d="m4 17 4.7-4.4a1.4 1.4 0 0 1 1.9 0L20 20" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      };

      // The category a command belongs to, as a value the stylesheet can hook
      // onto. The icon says what the command does; this says what kind of thing
      // it is, so the palette can paint a hue per family.
      function suggestionCategoryKey(category) {
        return String(category || '').toLowerCase().replace(/[^a-z]/g, '') || 'actions';
      }

      function suggestionParam(key, label, placeholder, required) {
        return { key: key, label: label, placeholder: placeholder || '', required: required !== false };
      }

      var ALL_SUGGESTIONS = [
        {
          name: 'attach', title: 'Attach image', description: 'Add images to your message', category: 'Actions', icon: 'image',
          aliases: ['image', 'images', 'photo', 'picture', 'screenshot', 'upload', 'file', 'files'],
          run: function () { if (chatImageInput) chatImageInput.click(); },
        },
        {
          name: 'new', title: 'New chat', description: 'Start a fresh conversation', category: 'Actions', icon: 'plus',
          aliases: ['new chat', 'reset', 'clear', 'start over', 'fresh'],
          run: function () { startNewChat(); },
        },
        {
          name: 'history', title: 'Search chats', description: 'Jump to an earlier conversation', category: 'Actions', icon: 'search',
          aliases: ['history', 'search chats', 'chats', 'navigate', 'find chat'],
          run: function () { openHistoryNavigator(); },
        },
        {
          name: 'rename', title: 'Rename chat', description: 'Give the current conversation a new title', category: 'Actions', icon: 'pencil', requiresChat: true,
          aliases: ['title', 'name chat'],
          params: [suggestionParam('title', 'Chat title', 'e.g. Project kickoff notes')],
          runWithParams: function (values) {
            if (!currentConversationId) return;
            fetch('/api/chat/conversations/' + currentConversationId + '/title', {
              method: 'PATCH',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ title: values.title }),
            }).then(function (response) {
              return response.json().catch(function () { return {}; }).then(function (body) {
                if (!response.ok) throw new Error(body.error || translate('suggestions.renameError'));
                return body;
              });
            }).then(function (body) {
              applyConversationTitle(currentConversationId, body.title || values.title);
            }).catch(function (error) {
              showNotice(translate('suggestions.renameError'), error.message || translate('suggestions.renameError'));
            });
          },
        },
        {
          name: 'delete', title: 'Delete chat', description: 'Delete the current conversation', category: 'Actions', icon: 'trash', requiresChat: true,
          aliases: ['remove chat', 'trash'],
          run: function () { if (currentConversationId) deleteConversation(currentConversationId); },
        },
        {
          name: 'model', title: 'Select model', description: 'Choose the provider and model in Settings', category: 'Actions', icon: 'chip',
          aliases: ['models', 'provider', 'ai model'],
          run: function () { openSettings(); if (typeof activateSettingsCategory === 'function') activateSettingsCategory('models'); },
        },
        {
          name: 'settings', title: 'Open settings', description: 'Account and app preferences', category: 'Actions', icon: 'settings',
          aliases: ['preferences', 'options', 'config'],
          run: function () { openSettings(); },
        },
        {
          name: 'appearance', title: 'Appearance settings', description: 'Theme, layout and interface options', category: 'Actions', icon: 'palette',
          aliases: ['theme', 'dark', 'light', 'layout', 'ui'],
          run: function () { openSettings(); if (typeof activateSettingsCategory === 'function') activateSettingsCategory('appearance'); },
        },
        {
          name: 'explain', title: 'Explain a topic', description: 'Break a concept down clearly', category: 'Learn', icon: 'board', keywords: ['teach', 'understand', 'learn'],
          params: [suggestionParam('topic', 'Topic', 'e.g. how transformers work'), suggestionParam('level', 'Level (optional)', 'e.g. beginner', false)],
          build: function (v) { return 'Explain ' + v.topic + (v.level ? ' at a ' + v.level + ' level' : '') + '. Use clear sections and a simple example.'; },
        },
        {
          name: 'summarize', title: 'Summarize text', description: 'Condense a passage into key points', category: 'Writing', icon: 'list', keywords: ['summary', 'tl;dr', 'condense'],
          params: [suggestionParam('text', 'Text to summarize', 'Paste the passage here')],
          build: function (v) { return 'Summarize the following text in a few clear bullet points:\n\n' + v.text; },
        },
        {
          name: 'translate', title: 'Translate text', description: 'Translate into another language', category: 'Writing', icon: 'globe', keywords: ['language', 'spanish', 'french'],
          params: [suggestionParam('language', 'Target language', 'e.g. Spanish'), suggestionParam('text', 'Text to translate', 'Paste the text here')],
          build: function (v) { return 'Translate the following text into ' + v.language + ':\n\n' + v.text; },
        },
        {
          name: 'rewrite', title: 'Rewrite text', description: 'Rewrite with a different tone or style', category: 'Writing', icon: 'pen', keywords: ['rephrase', 'tone', 'style'],
          params: [suggestionParam('style', 'Tone or style (optional)', 'e.g. formal, casual, concise', false), suggestionParam('text', 'Text to rewrite', 'Paste the text here')],
          build: function (v) { return 'Rewrite the following text' + (v.style ? ' in a ' + v.style + ' tone' : '') + ':\n\n' + v.text; },
        },
        {
          name: 'shorten', title: 'Shorten text', description: 'Trim a passage while keeping its meaning', category: 'Writing', icon: 'shrink', keywords: ['trim', 'concise', 'short'],
          params: [suggestionParam('text', 'Text to shorten', 'Paste the text here')],
          build: function (v) { return 'Make the following text shorter while keeping its meaning:\n\n' + v.text; },
        },
        {
          name: 'expand', title: 'Expand text', description: 'Add detail and clarity to a passage', category: 'Writing', icon: 'expand', keywords: ['elaborate', 'longer', 'detail'],
          params: [suggestionParam('text', 'Text to expand', 'Paste the text here')],
          build: function (v) { return 'Expand the following text with more detail and clarity:\n\n' + v.text; },
        },
        {
          name: 'proofread', title: 'Proofread text', description: 'Fix grammar, spelling and flow', category: 'Writing', icon: 'check', keywords: ['grammar', 'spelling', 'correct', 'edit'],
          params: [suggestionParam('text', 'Text to proofread', 'Paste the text here')],
          build: function (v) { return 'Proofread and correct the following text. Keep the meaning and tone, and list the main changes:\n\n' + v.text; },
        },
        {
          name: 'email', title: 'Write an email', description: 'Draft a clear, polite email', category: 'Writing', icon: 'mail', keywords: ['mail', 'message', 'draft'],
          params: [suggestionParam('goal', 'What should the email say?', 'e.g. ask for a deadline extension'), suggestionParam('recipient', 'Recipient (optional)', 'e.g. my manager', false)],
          build: function (v) { return 'Write a professional email' + (v.recipient ? ' to ' + v.recipient : '') + ' about: ' + v.goal + '. Include a subject line.'; },
        },
        {
          name: 'code', title: 'Write code', description: 'Generate code for a task', category: 'Code', icon: 'code', keywords: ['program', 'function', 'script', 'build'],
          params: [suggestionParam('task', 'What should the code do?', 'e.g. debounce a function'), suggestionParam('language', 'Language (optional)', 'e.g. JavaScript', false)],
          build: function (v) { return 'Write ' + (v.language || 'clean, well-structured') + ' code to ' + v.task + '. Include a short explanation and an example.'; },
        },
        {
          name: 'debug', title: 'Debug an issue', description: 'Diagnose an error or bug', category: 'Code', icon: 'bug', keywords: ['bug', 'error', 'fix', 'traceback'],
          params: [suggestionParam('problem', 'What is going wrong?', 'Describe the error or unexpected behavior'), suggestionParam('code', 'Code or error output (optional)', 'Paste the snippet or traceback', false)],
          build: function (v) { return 'Help me debug this problem: ' + v.problem + (v.code ? '\n\nCode / error:\n' + v.code : '') + '\n\nExplain the cause and give a fix.'; },
        },
        {
          name: 'regex', title: 'Build a regex', description: 'Create a regular expression with an explanation', category: 'Code', icon: 'regex', keywords: ['regular expression', 'pattern', 'match'],
          params: [suggestionParam('need', 'What should it match?', 'e.g. email addresses with .co.uk domains')],
          build: function (v) { return 'Write a regular expression that matches: ' + v.need + '. Explain each part and give a short example.'; },
        },
        {
          name: 'sql', title: 'Write SQL', description: 'Turn a question into an SQL query', category: 'Code', icon: 'database', keywords: ['query', 'database', 'select'],
          params: [suggestionParam('need', 'What should the query do?', 'e.g. top 10 customers by revenue')],
          build: function (v) { return 'Write an SQL query to ' + v.need + '. Explain it briefly and note any assumptions.'; },
        },
        {
          name: 'plan', title: 'Plan a project', description: 'Turn a goal into a step-by-step plan', category: 'Plan', icon: 'plan', keywords: ['roadmap', 'steps', 'project', 'organize'],
          params: [suggestionParam('goal', 'Goal or project', 'e.g. launch a portfolio site in a month')],
          build: function (v) { return 'Create a practical step-by-step plan for: ' + v.goal + '. Include milestones and a checklist.'; },
        },
        {
          name: 'brainstorm', title: 'Brainstorm ideas', description: 'Generate a spread of creative ideas', category: 'Ideas', icon: 'idea', keywords: ['ideas', 'creative', 'generate'],
          params: [suggestionParam('topic', 'Topic', 'e.g. weekend side projects')],
          build: function (v) { return 'Brainstorm 10 creative ideas for ' + v.topic + '. Give each a one-line pitch.'; },
        },
        {
          name: 'compare', title: 'Compare two things', description: 'Weigh options side by side', category: 'Learn', icon: 'scale', keywords: ['versus', 'vs', 'difference', 'pros cons'],
          params: [suggestionParam('a', 'First option', 'e.g. PostgreSQL'), suggestionParam('b', 'Second option', 'e.g. MongoDB')],
          build: function (v) { return 'Compare ' + v.a + ' and ' + v.b + '. Cover strengths, weaknesses, and when to choose each, ending with a short recommendation.'; },
        },
        {
          name: 'outline', title: 'Create an outline', description: 'Structure a document or presentation', category: 'Writing', icon: 'outline', keywords: ['structure', 'sections', 'document'],
          params: [suggestionParam('topic', 'Topic', 'e.g. a talk on clean architecture')],
          build: function (v) { return 'Create a detailed outline for ' + v.topic + ' with clear sections and key points.'; },
        },
        {
          name: 'quiz', title: 'Generate quiz questions', description: 'Test knowledge with answers included', category: 'Learn', icon: 'quiz', keywords: ['test', 'questions', 'exam', 'practice'],
          params: [suggestionParam('topic', 'Topic', 'e.g. basic chemistry')],
          build: function (v) { return 'Generate 10 quiz questions about ' + v.topic + ', with answers and brief explanations.'; },
        },
        {
          name: 'study', title: 'Make a study plan', description: 'Schedule learning a subject over time', category: 'Learn', icon: 'calendar', keywords: ['learn', 'schedule', 'revision'],
          params: [suggestionParam('subject', 'Subject', 'e.g. Spanish basics'), suggestionParam('time', 'Time available (optional)', 'e.g. 2 weeks', false)],
          build: function (v) { return 'Create a study plan for ' + v.subject + (v.time ? ' over ' + v.time : '') + '. Break it into daily or weekly sessions with practice tasks.'; },
        },
        {
          name: 'travel', title: 'Plan a trip', description: 'Build an itinerary for a destination', category: 'Plan', icon: 'map', keywords: ['itinerary', 'vacation', 'holiday', 'trip'],
          params: [suggestionParam('destination', 'Destination', 'e.g. Lisbon'), suggestionParam('days', 'Duration (optional)', 'e.g. 4 days', false)],
          build: function (v) { return 'Plan a ' + (v.days || 'memorable') + ' trip to ' + v.destination + '. Include a day-by-day itinerary and practical tips.'; },
        },
        {
          name: 'recipe', title: 'Suggest a recipe', description: 'Cook something from ingredients on hand', category: 'Ideas', icon: 'bowl', keywords: ['cook', 'food', 'meal', 'dinner'],
          params: [suggestionParam('ingredients', 'Ingredients you have', 'e.g. chicken, rice, broccoli')],
          build: function (v) { return 'Suggest a recipe using ' + v.ingredients + '. Give the ingredients, steps, and an estimated time.'; },
        },
        {
          name: 'advice', title: 'Get practical advice', description: 'Think through a situation with concrete steps', category: 'Ideas', icon: 'compass', keywords: ['help', 'how to', 'situation', 'tips'],
          params: [suggestionParam('situation', 'What are you deciding or dealing with?', 'Describe the situation')],
          build: function (v) { return 'Give me practical advice about this situation: ' + v.situation + '. List concrete next steps and trade-offs.'; },
        },
      ];
      // Slash commands are the small set of app actions; the writing and
      // productivity templates are the welcome-prompt suggestions instead.
      var SUGGESTION_COMMANDS = ALL_SUGGESTIONS.filter(function (command) {
        return !command.build && command.name !== 'appearance';
      });
      var PROMPT_TEMPLATES = ALL_SUGGESTIONS.filter(function (command) {
        return Boolean(command.build);
      });
      SUGGESTION_COMMANDS.forEach(function (command) {
        command.keywords = (command.keywords || []).concat(command.aliases || []);
      });

      var suggestionState = {
        open: false,
        query: '',
        inlineRest: '',
        items: [],
        activeIndex: 0,
      };
      var promptTemplateState = null;

      function suggestionCompact(value) {
        return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
      }

      function suggestionLevenshtein(a, b) {
        if (a === b) return 0;
        if (!a.length) return b.length;
        if (!b.length) return a.length;
        var previous = [];
        for (var i = 0; i <= b.length; i++) previous[i] = i;
        for (var x = 1; x <= a.length; x++) {
          var current = [x];
          for (var y = 1; y <= b.length; y++) {
            var cost = a.charAt(x - 1) === b.charAt(y - 1) ? 0 : 1;
            current[y] = Math.min(current[y - 1] + 1, previous[y] + 1, previous[y - 1] + cost);
          }
          previous = current;
        }
        return previous[b.length];
      }

      function suggestionFuzzyScore(keyword, query) {
        var text = String(keyword || '').toLowerCase();
        var compact = suggestionCompact(text);
        var q = suggestionCompact(query);
        if (!compact || !q) return 0;
        if (text === query) return 180;
        if (compact === q) return 165;
        if (compact.indexOf(q) === 0) return 140 - Math.min(24, compact.length - q.length);
        if (text.indexOf(query) === 0 || text.split(/\s+/).some(function (word) { return word.indexOf(query) === 0; })) {
          return 125 - Math.min(18, text.length - query.length);
        }
        if (text.indexOf(query) > 0) return 95;
        if (compact.indexOf(q) > 0) return 88;
        // Acronym match: "t" matches "Translate text".
        var words = text.split(/\s+/).filter(Boolean);
        if (words.length > 1 && words.map(function (word) { return word.charAt(0); }).join('').indexOf(q) === 0) return 105;
        // Subsequence match.
        var index = 0;
        var gaps = 0;
        for (var i = 0; i < compact.length && index < q.length; i++) {
          if (compact.charAt(i) === q.charAt(index)) index += 1;
          else if (index > 0) gaps += 1;
        }
        if (index === q.length) return Math.max(30, 68 - gaps * 2);
        // Typo tolerance against the command name and aliases.
        if (q.length >= 3 && Math.abs(compact.length - q.length) <= 2) {
          var distance = suggestionLevenshtein(compact, q);
          if (distance <= Math.max(1, Math.floor(q.length / 3))) return 110 - distance * 14;
        }
        return 0;
      }

      function suggestionScore(command, query) {
        var boost = 0;
        if (command.requiresChat && currentConversationId) boost += 8;
        if (command.name === 'new' && !currentConversationId) boost += 10;
        if (!query) return 20 + boost - (command.category === 'Actions' ? 4 : 0);
        var best = 0;
        best = Math.max(best, suggestionFuzzyScore(command.name, query));
        (command.keywords || []).forEach(function (keyword) {
          best = Math.max(best, suggestionFuzzyScore(keyword, query) - 4);
        });
        var titleScore = suggestionFuzzyScore(command.title, query);
        if (titleScore) best = Math.max(best, titleScore - 8);
        var descWords = String(command.description || '').toLowerCase();
        if (descWords.indexOf(query) !== -1) best = Math.max(best, 42);
        return best > 0 ? best + boost : 0;
      }

      function matchingSuggestions(query) {
        var q = String(query || '').trim().toLowerCase();
        var results = [];
        SUGGESTION_COMMANDS.forEach(function (command, order) {
          if (command.requiresChat && !currentConversationId) return;
          var score = suggestionScore(command, q);
          if (score > 0) results.push({ command: command, score: score, order: order });
        });
        results.sort(function (a, b) {
          return b.score - a.score || a.order - b.order;
        });
        return results.map(function (entry) { return entry.command; });
      }

      function parseSlashSuggestion(value) {
        var text = String(value == null ? '' : value);
        if (text.charAt(0) !== '/') return null;
        if (text.indexOf('\n') !== -1) return null;
        var rest = text.slice(1);
        var match = /^([^\s]*)(?:\s+([\s\S]*))?$/.exec(rest);
        if (!match) return null;
        return { query: (match[1] || '').toLowerCase(), inlineRest: (match[2] || '').trim() };
      }

      function refreshSuggestionActive() {
        if (!suggestionsList) return;
        var buttons = suggestionsList.querySelectorAll('.suggestion-item');
        buttons.forEach(function (button, index) {
          var active = index === suggestionState.activeIndex;
          button.classList.toggle('is-active', active);
          button.setAttribute('aria-selected', String(active));
          if (active && button.scrollIntoView) {
            var listRect = suggestionsList.getBoundingClientRect();
            var rect = button.getBoundingClientRect();
            if (rect.top < listRect.top) suggestionsList.scrollTop -= (listRect.top - rect.top) + 6;
            else if (rect.bottom > listRect.bottom) suggestionsList.scrollTop += (rect.bottom - listRect.bottom) + 6;
          }
        });
      }

      function buildSuggestionRow(command, index) {
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'suggestion-item';
        button.setAttribute('role', 'option');
        button.setAttribute('aria-label', '/' + command.name + ': ' + command.title + '. ' + command.description);
        button.setAttribute('data-index', String(index));
        if (index === suggestionState.activeIndex) button.classList.add('is-active');
        button.setAttribute('data-category', suggestionCategoryKey(command.category));
        var cmd = document.createElement('span');
        cmd.className = 'suggestion-item-command';
        cmd.textContent = '/' + command.name;
        var title = document.createElement('span');
        title.className = 'suggestion-item-title';
        title.textContent = command.title;
        button.appendChild(cmd);
        button.appendChild(title);
        button.addEventListener('mouseenter', function () {
          suggestionState.activeIndex = index;
          refreshSuggestionActive();
        });
        button.addEventListener('click', function (event) {
          event.preventDefault();
          event.stopPropagation();
          selectSuggestionCommand(index);
        });
        return button;
      }

      function renderSuggestionList(query, inlineRest) {
        if (!composerSuggestions || !suggestionsList) return;
        suggestionState.query = query;
        suggestionState.inlineRest = inlineRest || '';
        suggestionState.items = matchingSuggestions(query);
        if (suggestionState.activeIndex >= suggestionState.items.length) suggestionState.activeIndex = 0;
        suggestionsList.textContent = '';
        suggestionsList.hidden = false;
        if (suggestionsEmpty) suggestionsEmpty.hidden = suggestionState.items.length > 0;
        suggestionState.items.forEach(function (command, index) {
          suggestionsList.appendChild(buildSuggestionRow(command, index));
        });
        refreshSuggestionActive();
      }

      function insertPromptTemplate(command) {
        if (!command || !command.build || !input) return;
        var params = (command.params || []).filter(function (param) { return param.required; });
        promptTemplateState = params.length ? { command: command, values: {} } : null;
        closeComposerSuggestions({ clearInput: false, focusInput: false });
        if (promptTemplateState) {
          var templateValues = {};
          (command.params || []).forEach(function (param) {
            templateValues[param.key] = param.required ? '[' + param.key + ']' : '';
          });
          input.value = command.build(templateValues)
            .replace(/\s*\n+\s*/g, ' ')
            .replace(/[\t ]{2,}/g, ' ')
            .trim();
          autosizeInput();
        } else {
          input.value = command.build({});
          autosizeInput();
        }
        if (promptTemplateState) renderPromptTemplateEditor(true);
        else {
          input.focus({ preventScroll: true });
          input.setSelectionRange(input.value.length, input.value.length);
        }
      }

      function refreshPromptTemplateDraft() {
        if (!promptTemplateState || !input || !promptTemplateEditor) return;
        input.value = serializePromptTemplateChildren(promptTemplateEditor);
        autosizeInput();
      }

      function serializePromptTemplateChildren(parent) {
        var result = '';
        Array.prototype.forEach.call(parent.childNodes, function (node) {
          if (node.nodeType === Node.TEXT_NODE) {
            result += node.nodeValue;
            return;
          }
          if (node.nodeType !== Node.ELEMENT_NODE) return;
          if (node.matches && node.matches('input.prompt-template-slot')) {
            var value = node.value || '';
            result += value || (node.dataset.param ? '[' + node.dataset.param + ']' : '[]');
            return;
          }
          if (node.tagName === 'BR') {
            result += '\n';
            return;
          }
          if (node.tagName === 'DIV' && result && !result.endsWith('\n')) result += '\n';
          result += serializePromptTemplateChildren(node);
        });
        return result;
      }

      function createPromptTemplateSlot(paramKey, param, initialValue) {
        var field = document.createElement('input');
        field.className = 'prompt-template-slot';
        field.type = 'text';
        field.autocomplete = 'off';
        field.spellcheck = false;
        field.setAttribute('data-prompt-slot', '');
        if (paramKey) field.dataset.param = paramKey;
        else field.dataset.custom = 'true';
        field.setAttribute('aria-label', param ? param.label : 'Prompt input');
        field.placeholder = param && param.placeholder ? param.placeholder : 'Type here';
        field.value = initialValue || '';
        field.addEventListener('input', refreshPromptTemplateDraft);
        field.addEventListener('keydown', function (event) {
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            form.requestSubmit();
            return;
          }
          if ((event.key === 'Backspace' || event.key === 'Delete') && !field.value) {
            event.preventDefault();
            removePromptTemplateSlot(field, event.key === 'Backspace');
          }
        });
        return field;
      }

      function removePromptTemplateSlot(field, placeBefore) {
        if (!field || !field.parentNode) return;
        var parent = field.parentNode;
        var range = document.createRange();
        if (placeBefore) range.setStartBefore(field);
        else range.setStartAfter(field);
        range.collapse(true);
        field.remove();
        var selection = window.getSelection();
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
        promptTemplateEditor.focus({ preventScroll: true });
        refreshPromptTemplateDraft();
        exitEmptyPromptTemplate();
      }

      function convertEmptyPromptSlots() {
        if (!promptTemplateEditor) return;
        var walker = document.createTreeWalker(promptTemplateEditor, NodeFilter.SHOW_TEXT);
        var textNodes = [];
        while (walker.nextNode()) {
          if (walker.currentNode.nodeValue.indexOf('[]') !== -1) textNodes.push(walker.currentNode);
        }
        var lastSlot = null;
        textNodes.forEach(function (textNode) {
          if (!textNode.parentNode) return;
          var parts = textNode.nodeValue.split('[]');
          var fragment = document.createDocumentFragment();
          parts.forEach(function (part, index) {
            if (part) fragment.appendChild(document.createTextNode(part));
            if (index < parts.length - 1) {
              lastSlot = createPromptTemplateSlot('', null, '');
              fragment.appendChild(lastSlot);
            }
          });
          textNode.parentNode.replaceChild(fragment, textNode);
        });
        if (lastSlot) {
          lastSlot.focus({ preventScroll: true });
          lastSlot.setSelectionRange(0, 0);
        }
      }

      function renderPromptTemplateEditor(shouldFocus) {
        if (!promptTemplateState || !promptTemplateEditor || !input) return;
        // Generated prompt builders use named markers. Typing [] in the
        // ordinary composer creates a custom marker with no command binding.
        var draft = input.value.replace(/\s*\n+\s*/g, ' ').replace(/[\t ]{2,}/g, ' ').trim();
        input.value = draft;
        var placeholderPattern = /\[([^\]]*)\]/g;
        var cursor = 0;
        var firstInput = null;
        promptTemplateEditor.textContent = '';
        while (true) {
          var match = placeholderPattern.exec(draft);
          if (!match) break;
          if (match.index > cursor) promptTemplateEditor.appendChild(document.createTextNode(draft.slice(cursor, match.index)));
          var paramKey = match[1];
          var param = promptTemplateState.command && paramKey
            ? (promptTemplateState.command.params || []).find(function (entry) { return entry.key === paramKey; })
            : null;
          var isCommandSlot = Boolean(param);
          var isCustomSlot = !paramKey && !promptTemplateState.command;
          if (isCommandSlot || isCustomSlot) {
            var field = createPromptTemplateSlot(isCommandSlot ? paramKey : '', param, '');
            promptTemplateEditor.appendChild(field);
            if (!firstInput) firstInput = field;
          } else {
            promptTemplateEditor.appendChild(document.createTextNode(match[0]));
          }
          cursor = match.index + match[0].length;
        }
        if (cursor < draft.length) promptTemplateEditor.appendChild(document.createTextNode(draft.slice(cursor)));
        promptTemplateEditor.hidden = false;
        form.classList.add('has-prompt-template');
        if (!promptTemplateEditor.dataset.handlersBound) {
          promptTemplateEditor.addEventListener('input', onPromptTemplateEditorInput);
          promptTemplateEditor.addEventListener('keydown', onPromptTemplateEditorKeydown);
          promptTemplateEditor.dataset.handlersBound = 'true';
        }
        refreshPromptTemplateDraft();
        if (shouldFocus && firstInput) {
          firstInput.focus({ preventScroll: true });
          firstInput.setSelectionRange(firstInput.value.length, firstInput.value.length);
        } else if (shouldFocus) {
          promptTemplateEditor.focus({ preventScroll: true });
        }
      }

      function onPromptTemplateEditorInput() {
        convertEmptyPromptSlots();
        refreshPromptTemplateDraft();
        exitEmptyPromptTemplate();
      }

      function onPromptTemplateEditorKeydown(event) {
        if (event.defaultPrevented) return;
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          form.requestSubmit();
          return;
        }
        if (event.key !== 'Backspace' && event.key !== 'Delete') return;
        var selection = window.getSelection();
        if (!selection || !selection.isCollapsed || !promptTemplateEditor.contains(selection.anchorNode)) return;
        var anchor = selection.anchorNode;
        var offset = selection.anchorOffset;
        var candidate = null;
        if (anchor.nodeType === Node.TEXT_NODE) {
          if (event.key === 'Backspace' && offset === 0) candidate = anchor.previousSibling;
          if (event.key === 'Delete' && offset === anchor.nodeValue.length) candidate = anchor.nextSibling;
        } else if (anchor.nodeType === Node.ELEMENT_NODE) {
          candidate = event.key === 'Backspace' ? anchor.childNodes[offset - 1] : anchor.childNodes[offset];
        }
        if (candidate && candidate.matches && candidate.matches('input.prompt-template-slot')) {
          event.preventDefault();
          removePromptTemplateSlot(candidate, event.key === 'Backspace');
        }
      }

      function clearPromptTemplateInput() {
        promptTemplateState = null;
        if (promptTemplateEditor) {
          promptTemplateEditor.hidden = true;
          promptTemplateEditor.textContent = '';
        }
        if (form) form.classList.remove('has-prompt-template');
      }

      function exitEmptyPromptTemplate() {
        if (!promptTemplateState || !input || !promptTemplateEditor) return;
        if (promptTemplateEditor.querySelector('.prompt-template-slot')) return;
        if (input.value.trim()) return;
        clearPromptTemplateInput();
        input.value = '';
        autosizeInput();
        input.focus({ preventScroll: true });
      }

      function runSuggestionCommand(command, inlineRest) {
        if (!command) return false;
        if (command.runWithParams) {
          var param = command.params && command.params[0];
          var value = String(inlineRest || '').trim();
          if (!param || !value) {
            input.value = '/' + command.name + ' ';
            restoreDraftHeight();
            input.focus({ preventScroll: true });
            input.setSelectionRange(input.value.length, input.value.length);
            syncComposerSuggestions();
            return false;
          }
          var values = {};
          values[param.key] = value;
          closeComposerSuggestions({ clearInput: true, focusInput: true });
          command.runWithParams(values, value);
          return true;
        }
        closeComposerSuggestions({ clearInput: true, focusInput: true });
        if (command.run) command.run();
        return true;
      }

      function selectSuggestionCommand(index) {
        var command = suggestionState.items[index];
        if (!command) return;
        suggestionState.activeIndex = index;
        runSuggestionCommand(command, suggestionState.inlineRest);
      }

      function closeComposerSuggestions(options) {
        options = options || {};
        suggestionState.open = false;
        if (composerSuggestions) composerSuggestions.hidden = true;
        if (suggestionsList) suggestionsList.hidden = false;
        if (suggestionsEmpty) suggestionsEmpty.hidden = true;
        if (chatInputArea) chatInputArea.classList.remove('is-suggestions-open');
        if (options.clearInput && input) input.value = '';
        if (options.clearInput) restoreDraftHeight();
        if (options.focusInput && input) input.focus({ preventScroll: true });
      }

      function openSuggestionsPanel(query, inlineRest) {
        if (!composerSuggestions) return;
        if (!suggestionState.open) {
          suggestionState.open = true;
          suggestionState.activeIndex = 0;
          composerSuggestions.hidden = false;
          if (chatInputArea) chatInputArea.classList.add('is-suggestions-open');
        }
        renderSuggestionList(query || '', inlineRest || '');
      }

      function syncComposerSuggestions() {
        if (!input || !composerSuggestions) return;
        var parsed = parseSlashSuggestion(input.value);
        if (!parsed) {
          if (suggestionState.open) closeComposerSuggestions({ focusInput: false });
          return;
        }
        if (!suggestionState.open) suggestionState.activeIndex = 0;
        openSuggestionsPanel(parsed.query, parsed.inlineRest);
      }

      function suggestionKeydown(event) {
        if (!suggestionState.open) return false;
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          closeComposerSuggestions({ clearInput: true, focusInput: true });
          return true;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          if (!suggestionState.items.length) return false;
          event.preventDefault();
          var delta = event.key === 'ArrowDown' ? 1 : -1;
          var count = suggestionState.items.length;
          suggestionState.activeIndex = (suggestionState.activeIndex + delta + count) % count;
          refreshSuggestionActive();
          return true;
        }
        if ((event.key === 'Enter' && !event.shiftKey) || (event.key === 'Tab' && !event.shiftKey)) {
          if (!suggestionState.items.length) {
            if (event.key === 'Tab') return false;
            closeComposerSuggestions({ focusInput: false });
            return false;
          }
          event.preventDefault();
          event.stopPropagation();
          selectSuggestionCommand(suggestionState.activeIndex);
          return true;
        }
        return false;
      }

      // Welcome prompts reuse the same templates as slash actions. Choosing
      // one fills the composer with an editable draft and selects its first
      // placeholder.
      var welcomePromptsEl = document.getElementById('welcome-prompts');
      var welcomePromptsMoreEl = document.getElementById('welcome-prompts-more');
      var welcomePromptsExpanded = false;
      var visibleWelcomePromptCount = 5;
      function shuffledPrompts(list) {
        var copy = list.slice();
        for (var i = copy.length - 1; i > 0; i--) {
          var j = Math.floor(Math.random() * (i + 1));
          var item = copy[i];
          copy[i] = copy[j];
          copy[j] = item;
        }
        return copy;
      }
      // Keep the ordering stable while expanding/collapsing so the button
      // reveals the same additional prompts every time.
      var welcomePromptOrder = shuffledPrompts(PROMPT_TEMPLATES);
      function renderWelcomePrompts() {
        if (!welcomePromptsEl) return;
        welcomePromptsEl.textContent = '';
        welcomePromptsEl.classList.toggle('is-expanded', welcomePromptsExpanded);
        var prompts = welcomePromptOrder;
        prompts.forEach(function (prompt, index) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'welcome-prompt';
          button.setAttribute('data-welcome-prompt', prompt.name);
          button.setAttribute('title', prompt.description);
          button.setAttribute('data-category', suggestionCategoryKey(prompt.category));
          button.innerHTML = (SUGGESTION_ICONS[prompt.icon] || SUGGESTION_ICONS.idea) + '<span></span>';
          var label = button.querySelector('span');
          if (label) label.textContent = prompt.title;
          button.addEventListener('click', function () {
            insertPromptTemplate(prompt);
          });
          welcomePromptsEl.appendChild(button);
          button.hidden = !welcomePromptsExpanded && index >= visibleWelcomePromptCount;
        });
        if (welcomePromptsMoreEl) {
          var hasMore = prompts.length > visibleWelcomePromptCount;
          welcomePromptsMoreEl.hidden = !hasMore;
          welcomePromptsMoreEl.textContent = welcomePromptsExpanded ? 'Show fewer ideas' : 'Show more ideas';
          welcomePromptsMoreEl.setAttribute('aria-expanded', String(welcomePromptsExpanded));
        }
        welcomePromptsEl.scrollLeft = welcomePromptsExpanded ? welcomePromptsEl.scrollWidth : 0;
      }
      renderWelcomePrompts();
      if (welcomePromptsMoreEl) welcomePromptsMoreEl.addEventListener('click', function () {
        welcomePromptsExpanded = !welcomePromptsExpanded;
        renderWelcomePrompts();
      });
      if (welcomePromptsEl) {
        welcomePromptsEl.addEventListener('wheel', function (event) {
          if (Math.abs(event.deltaY) <= Math.abs(event.deltaX) || welcomePromptsEl.scrollWidth <= welcomePromptsEl.clientWidth) return;
          event.preventDefault();
          welcomePromptsEl.scrollLeft += event.deltaY;
        }, { passive: false });
        welcomePromptsEl.addEventListener('keydown', function (event) {
          if (event.target !== welcomePromptsEl) return;
          var step = Math.max(160, Math.round(welcomePromptsEl.clientWidth * 0.65));
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            welcomePromptsEl.scrollLeft += step;
          } else if (event.key === 'ArrowLeft') {
            event.preventDefault();
            welcomePromptsEl.scrollLeft -= step;
          }
        });
      }
      document.addEventListener('click', function (event) {
        if (!suggestionState.open) return;
        var target = event.target;
        if (composerSuggestions && composerSuggestions.contains(target)) return;
        if (input && target === input) return;
        if (target && target.closest && target.closest('#model-picker')) return;
        closeComposerSuggestions({ focusInput: false });
      });

      // Clicking "+" types a slash into the composer and opens the suggestion
      // palette right above it (the palette is the old card strip's upgrade).
      if (modelPickerTrigger) {
        modelPickerTrigger.addEventListener('click', function (event) {
          event.stopPropagation();
          if (!input) return;
          setEffortPickerOpen(false);
          var existing = input.value;
          if (!existing.trim()) {
            input.value = '/';
            input.setSelectionRange(1, 1);
          } else if (existing.charAt(0) !== '/') {
            var start = typeof input.selectionStart === 'number' ? input.selectionStart : existing.length;
            input.value = existing.slice(0, start) + '/' + existing.slice(start);
            input.setSelectionRange(start + 1, start + 1);
          }
          restoreDraftHeight();
          input.focus({ preventScroll: true });
          if (input.value.charAt(0) === '/') {
            suggestionState.activeIndex = 0;
            syncComposerSuggestions();
            if (composerSuggestions && composerSuggestions.hidden) {
              openSuggestionsPanel('', '');
            }
          }
        });
      }

      var computerPicker = document.getElementById('computer-picker');
      var computerPickerTrigger = document.getElementById('computer-picker-trigger');
      var computerPickerPanel = document.getElementById('computer-picker-panel');
      var computerPickerLabel = document.getElementById('computer-picker-label');
      var accountNoticeOverlay = document.getElementById('account-notice-overlay');
      var accountNoticeOkay = document.getElementById('account-notice-ok');
      var accountType = 'Standard basic';
      var computerMode = localStorage.getItem('initium-computer-mode') === 'cloud' ? 'cloud' : 'none';
      function closeAccountNotice() {
        if (!accountNoticeOverlay || accountNoticeOverlay.hidden) return;
        closeOverlayLayer('account-notice');
      }
      function showAccountNotice() {
        if (!accountNoticeOverlay) return;
        accountNoticeOverlay.hidden = false;
        accountNoticeOverlay.classList.add('is-visible');
        setTimeout(function () { accountNoticeOkay.focus(); }, 20);
        openOverlayLayer({
          id: 'account-notice',
          z: 750,
          close: function () {
            accountNoticeOverlay.classList.remove('is-visible');
            setTimeout(function () { accountNoticeOverlay.hidden = true; }, 200);
          }
        });
      }
      /* The account notice is also the app's general "that didn't work"
         message, so its title and body are set before it opens. */
      function showNotice(title, message) {
        if (!accountNoticeOverlay) return;
        var noticeTitle = document.getElementById('account-notice-title');
        var noticeMessage = document.getElementById('account-notice-message');
        if (noticeTitle) noticeTitle.textContent = title;
        if (noticeMessage) noticeMessage.textContent = message;
        showAccountNotice();
      }
      if (accountNoticeOkay) accountNoticeOkay.addEventListener('click', closeAccountNotice);
      if (accountNoticeOverlay) {
        accountNoticeOverlay.addEventListener('click', function (event) {
          if (event.target === accountNoticeOverlay) closeAccountNotice();
        });
      }
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && accountNoticeOverlay && !accountNoticeOverlay.hidden) closeAccountNotice();
      });
      function setComputerPickerOpen(isOpen) {
        if (!computerPicker || !computerPickerPanel || !computerPickerTrigger) return;
        if (isOpen && typeof setModelPickerOpen === 'function') setModelPickerOpen(false);
        computerPicker.classList.toggle('is-open', isOpen);
        computerPickerPanel.hidden = !isOpen;
        computerPickerTrigger.setAttribute('aria-expanded', String(isOpen));
      }
      function refreshComputerPicker() {
        if (computerPickerLabel) computerPickerLabel.textContent = computerMode === 'cloud' ? 'Cloud computer' : 'No computer';
        if (computerPicker) computerPicker.querySelectorAll('[data-computer-mode]').forEach(function (option) {
          var selected = option.getAttribute('data-computer-mode') === computerMode;
          option.classList.toggle('is-selected', selected);
          option.setAttribute('aria-selected', String(selected));
        });
      }
      if (computerPickerTrigger) {
        computerPickerTrigger.addEventListener('click', function (event) {
          event.stopPropagation();
          setComputerPickerOpen(!computerPicker.classList.contains('is-open'));
        });
      }
      if (computerPicker) {
        computerPicker.querySelectorAll('[data-computer-mode]').forEach(function (option) {
          option.addEventListener('click', function () {
            var requestedMode = option.getAttribute('data-computer-mode');
            if (requestedMode === 'cloud' && accountType !== 'Premium ultra') {
              setComputerPickerOpen(false);
              showAccountNotice();
              return;
            }
            computerMode = requestedMode;
            localStorage.setItem('initium-computer-mode', computerMode);
            refreshComputerPicker();
            setComputerPickerOpen(false);
          });
        });
        document.addEventListener('click', function (event) {
          if (!computerPicker.contains(event.target)) setComputerPickerOpen(false);
        });
        document.addEventListener('keydown', function (event) {
          if (event.key === 'Escape') setComputerPickerOpen(false);
        });
      }
      refreshComputerPicker();

      var scrollBtn = document.getElementById('scroll-bottom');
      var disclaimer = document.querySelector('.chat-disclaimer');
      var pullNewChat = document.getElementById('pull-new-chat');
      var pullGesture = null;
      var pullRing = pullNewChat && pullNewChat.querySelector('.pull-ring-progress');
      function updatePullGesture(rawDistance) {
        if (!pullNewChat) return 0;
        var distance = Math.max(0, Math.min(190, rawDistance));
        var linear = Math.min(1, distance / 155);
        var progress = Math.pow(linear, 1.65);
        var scale = 0.55 + progress * 0.65;
        var opacity = 0.06 + progress * 0.94;
        pullNewChat.style.opacity = String(opacity);
        pullNewChat.style.transform = 'translateX(-50%) scale(' + scale + ')';
        pullNewChat.classList.toggle('is-armed', progress >= 1);
        if (pullRing) pullRing.style.strokeDashoffset = String(132 * (1 - progress));
        return progress;
      }
      function finishPullGesture(event) {
        if (!pullGesture) return;
        var shouldTrigger = (!event || event.type !== 'touchcancel') && pullGesture.progress >= 1 && pullGesture.distance >= 145;
        pullGesture = null;
        if (shouldTrigger) startNewChat();
        if (pullNewChat) {
          pullNewChat.style.opacity = '0';
          pullNewChat.style.transform = 'translateX(-50%) scale(.55)';
          pullNewChat.classList.remove('is-armed');
        }
        if (pullRing) pullRing.style.strokeDashoffset = '132';
      }
      chatWrap.addEventListener('touchstart', function (event) {
        if (!event.touches || event.touches.length !== 1 || event.touches[0].clientY > 90 || chatWrap.scrollTop > 1 || event.target.closest('button, textarea, input, .chat-top-actions')) return;
        pullGesture = { identifier: event.touches[0].identifier, startY: event.touches[0].clientY, distance: 0, progress: 0 };
      }, { passive: true });
      chatWrap.addEventListener('touchmove', function (event) {
        if (!pullGesture || !event.touches || event.touches.length !== 1 || event.touches[0].identifier !== pullGesture.identifier) return;
        var raw = event.touches[0].clientY - pullGesture.startY;
        if (raw <= 0) return;
        if (raw > 5) event.preventDefault();
        pullGesture.distance = raw;
        pullGesture.progress = updatePullGesture(raw);
      }, { passive: false });
      ['touchend', 'touchcancel'].forEach(function (name) { chatWrap.addEventListener(name, finishPullGesture, { passive: true }); });
      var followOutput = false;
      var followTimer = null;
      var lastY = chatWrap.scrollTop;
      var lastMove = Date.now();

      function distFromBottom() {
        return chatWrap.scrollHeight - (chatWrap.scrollTop + chatWrap.clientHeight);
      }

      function isAtBottom() {
        return distFromBottom() < 120;
      }

      function scrollPageBottom(smooth) {
        chatWrap.scrollTo({ top: chatWrap.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
      }

      function updateScrollBtn() {
        scrollBtn.hidden = isAtBottom();
        // The caption piggybacks here on purpose: every scroll-affecting
        // moment (openConversation's jump to bottom, resetChatView's jump to
        // top, onBotDone, sending a message) already ends with an
        // updateScrollBtn() call, so the class stays in sync even on
        // scrollTop assignments that fire no scroll event (already there ->
        // no event -> no listener callback).
        updateDisclaimer();
      }

      /* The pill's own tolerance is a loose 120px (isAtBottom) so it sticks
         around a little early; the caption wants the EXACT floor instead, so
         it only shows once the pane has come fully to rest at the bottom.
         2px absorbs subpixel rounding left over by fractional-height rows. */
      function isFullyAtBottom() {
        return distFromBottom() <= 2;
      }

      function updateDisclaimer() {
        if (!disclaimer) return;
        // Only a loaded conversation gets the caption. With no messages the
        // pane shows the empty state, and an "AI can make mistakes" line over
        // an empty screen is noise. .has-messages is the same signal the
        // layout uses, so the caption and the layout agree on what counts
        // as a loaded chat.
        var visible = chatWrap.classList.contains('has-messages') && isFullyAtBottom();
        if (visible === disclaimer.classList.contains('is-visible')) return;
        disclaimer.classList.toggle('is-visible', visible);
        // The pill's anchor changes the moment the caption does: while the
        // caption is up it is the topmost band, and once it fades the next
        // band becomes the anchor so the pill drops into the caption's slot.
        positionScrollBtn();
      }

      function positionScrollBtn() {
        var area = scrollBtn.parentNode;
        if (!area) return;
        // Measured with offset geometry (offsetTop / offsetHeight), not
        // getBoundingClientRect(): rects track CSS transforms, so while the
        // composer was mid-flight in its settle animation the anchor read was
        // a position the pill could never sit at, and nothing re-measured
        // once the transform ended - the pill stayed stranded too high until
        // some unrelated layout change re-triggered a measurement. Offset
        // values ignore transforms and always report the real flow position
        // of the topmost band.
        var anchorTop = 0;
        // The .chat-disclaimer caption only wins the anchor scan while it is
        // actually up; a faded caption is skipped so the pill drops onto the
        // next band (question dock / queue bar / composer) and takes the
        // slot the caption vacated. The pill is only ever visible once you
        // have scrolled away from the floor, and that is exactly when the
        // caption is hidden, so the pill never floats over reserved space.
        // Follow-up suggestion chips share that same slot above the input
        // stack, not an anchor of their own: anchoring to them would hoist
        // the pill above the chips and far away from the composer.
        for (var i = 0; i < area.children.length; i++) {
          var child = area.children[i];
          if (child === scrollBtn || child.hidden || child.offsetParent === null) continue;
          if (!child.offsetHeight) continue;
          if (child.classList.contains('followup-row')) continue;
          if (child === disclaimer && !child.classList.contains('is-visible')) continue;
          anchorTop = child.offsetTop;
          break;
        }
        var offset = Math.max(0, area.offsetHeight - anchorTop);
        scrollBtn.style.setProperty('--scroll-bottom-offset', Math.round(offset) + 'px');
      }

      if (typeof ResizeObserver === 'function' && scrollBtn.parentNode) {
        new ResizeObserver(positionScrollBtn).observe(scrollBtn.parentNode);
      }

      function ensureFollowLoop() {
        if (followTimer) return;
        lastY = chatWrap.scrollTop;
        lastMove = Date.now();
        followTimer = setInterval(function () {
          if (!isResponding || !followOutput) {
            clearInterval(followTimer);
            followTimer = null;
            return;
          }
          var y = chatWrap.scrollTop;
          if (y !== lastY) {
            lastY = y;
            lastMove = Date.now();
          }
          if (Date.now() - lastMove > 1000) {
            clearInterval(followTimer);
            followTimer = null;
            return;
          }
          scrollPageBottom(false);
        }, 100);
      }

      function noteUserScroll(event) {
        if (event && event.type === 'wheel' && event.deltaY > 0 && isAtBottom()) {
          updateScrollBtn();
          return;
        }
        followOutput = false;
        if (followTimer) {
          clearInterval(followTimer);
          followTimer = null;
        }
        updateScrollBtn();
      }

      chatWrap.addEventListener('scroll', function () {
        // NOTE: this deliberately does NOT arm followOutput. Landing on the
        // floor is not a request to be dragged down by the rest of the
        // reply - the only way the stream is followed is the pill below.
        updateScrollBtn();
        // Scroll events the pill call sites never see: the follow loop's
        // quiet scrollTo ticks while the bot streams, plus smooth
        // scroll-behavior frames mid-flight. Recompute the caption on every
        // one so it fades out the instant the user scrolls up (and back in
        // the moment they land on the floor again).
        updateDisclaimer();
      }, { passive: true });
      window.addEventListener('resize', function () {
        positionScrollBtn();
        // A viewport resize can change whether the pane even scrolls
        // (scrollHeight == clientHeight reads as pinned to the floor).
        updateDisclaimer();
      });
      chatWrap.addEventListener('wheel', noteUserScroll, { passive: true });
      chatWrap.addEventListener('touchmove', noteUserScroll, { passive: true });
      chatWrap.addEventListener('keydown', function (e) {
        if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].indexOf(e.key) !== -1) noteUserScroll();
      });

      scrollBtn.addEventListener('click', function () {
        // The pill is the ONLY opt-in to following the stream: pressing it
        // arms the follow loop so the rest of the reply stays in view until
        // the user scrolls away from the floor again.
        followOutput = true;
        scrollPageBottom(true);
        updateScrollBtn();
        if (isResponding) ensureFollowLoop();
      });

      updateScrollBtn();

      /* Streaming content can grow scrollHeight without moving scrollTop,
         which fires no scroll event — without this, the caption could sit
         there visible while the pane is no longer at the floor. Watching
         the wrap's height re-evaluates the exact-bottom state the moment
         bubbles resize or new ones mount.

         The PILL needs the same nudge, and it needs it more: the stream no
         longer drags the view down, so nothing scrolls while a long reply
         is written and the scroll event that used to reveal the pill never
         fires. The message list is watched alongside the wrap because that
         is the box that actually grows when a bubble is added or reflowed. */
      if (typeof ResizeObserver === 'function') {
        var contentResizeObserver = new ResizeObserver(updateScrollBtn);
        contentResizeObserver.observe(chatWrap);
        if (messages) contentResizeObserver.observe(messages);
      }

      var BOT_LOGO_SVG = '<svg viewBox="0 0 40 40" xmlns="http://www.w3.org/2000/svg"><circle cx="20" cy="20" r="4"/><circle cx="20" cy="5" r="2.8"/><circle cx="30.6" cy="9.4" r="2.8"/><circle cx="35" cy="20" r="2.8"/><circle cx="30.6" cy="30.6" r="2.8"/><circle cx="20" cy="35" r="2.8"/><circle cx="9.4" cy="30.6" r="2.8"/><circle cx="5" cy="20" r="2.8"/><circle cx="9.4" cy="9.4" r="2.8"/></svg>';

      function formatTime(date) {
        if (!date) return '';
        return date.toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
      }

      /* SQLite writes its timestamps in UTC but without a zone marker
         ('YYYY-MM-DD HH:MM:SS' or 'YYYY-MM-DD HH:MM:SS.mmm'). new Date()
         reads that shape as LOCAL time, which shifts every server stamp by
         the UTC offset - the times in the chat would disagree with the
         times in the clock. The stamp is turned into explicit UTC first,
         so it is rendered in the reader's own timezone. */
      function parseServerDate(value) {
        if (!value) return null;
        var text = String(value).trim();
        var match = text.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/);
        if (!match) {
          var parsed = new Date(text);
          return isNaN(parsed.getTime()) ? null : parsed;
        }
        var utc = new Date(match[1] + 'T' + match[2] + (match[3] || '') + 'Z');
        return isNaN(utc.getTime()) ? null : utc;
      }

      function formatServerTime(value) {
        var date = parseServerDate(value);
        return date ? date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
      }

      function formatElapsed(seconds) {
        var total = Math.max(0, Math.round(Number(seconds) || 0));
        if (total < 60) return total + ' sec';
        var minutes = Math.floor(total / 60);
        var remainingSeconds = total % 60;
        if (minutes < 60) return minutes + ' min ' + remainingSeconds + ' sec';
        var hours = Math.floor(minutes / 60);
        minutes %= 60;
        return hours + ' h ' + minutes + ' min ' + remainingSeconds + ' sec';
      }

      /* ---------- Time gaps in the transcript ----------
         A conversation can span days. When two user turns are more than half
         an hour apart, the transcript gets a ruled separator carrying the old
         time above the line and the new time below it, plus how long the gap
         was. The check runs before each message, but only a user message can
         open a new gap: a slow model reply must never split its own turn. */
      var MESSAGE_TIME_GAP_MS = 30 * 60 * 1000;
      var lastMessageAt = null;

      function resetMessageTimeGap() {
        lastMessageAt = null;
      }

      function formatGapDuration(ms) {
        var minutes = Math.max(1, Math.round(ms / 60000));
        if (minutes < 60) return translate('chat.timeGapMinutes', { n: minutes });
        var hours = Math.round(minutes / 60);
        if (hours < 24) {
          return hours === 1 ? translate('chat.timeGapHour') : translate('chat.timeGapHours', { n: hours });
        }
        var days = Math.round(hours / 24);
        return days === 1 ? translate('chat.timeGapDay') : translate('chat.timeGapDays', { n: days });
      }

      function formatGapStamp(date) {
        return date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      }

      function makeTimeGap(older, newer) {
        var gapEl = document.createElement('div');
        gapEl.className = 'chat-time-gap';
        gapEl.setAttribute('role', 'separator');
        var duration = formatGapDuration(newer.getTime() - older.getTime());
        gapEl.setAttribute('aria-label', translate('chat.timeGapLabel') + ': ' + formatGapStamp(older) + ' → ' + formatGapStamp(newer));
        var olderEl = document.createElement('span');
        olderEl.className = 'chat-time-gap-time is-older';
        olderEl.textContent = formatGapStamp(older);
        var line = document.createElement('span');
        line.className = 'chat-time-gap-line';
        var label = document.createElement('span');
        label.className = 'chat-time-gap-label';
        label.textContent = duration;
        line.appendChild(label);
        var newerEl = document.createElement('span');
        newerEl.className = 'chat-time-gap-time is-newer';
        newerEl.textContent = formatGapStamp(newer);
        gapEl.appendChild(olderEl);
        gapEl.appendChild(line);
        gapEl.appendChild(newerEl);
        return gapEl;
      }

      function noteMessageTime(date, role) {
        if (!date || isNaN(date.getTime())) return;
        if (lastMessageAt && role === 'user' && date.getTime() - lastMessageAt.getTime() > MESSAGE_TIME_GAP_MS) {
          messages.appendChild(makeTimeGap(lastMessageAt, date));
        }
        lastMessageAt = date;
      }

      function escapeHtml(text) {
        return text
          .replace(/&/g, '&amp;')
          .replace(/</g, '&lt;')
          .replace(/>/g, '&gt;')
          .replace(/"/g, '&quot;')
          .replace(/'/g, '&#39;');
      }

      /* ---------- Syntax highlighting ----------
         The highlighter lives in /scripts/syntax-highlight.js: it works out
         the language of a snippet on its own - an inline `width: 24px;` is
         CSS, a fenced block without an info string is whatever its contents
         say it is - and returns the coloured HTML. If that script ever
         fails to load, the code still renders, just without colours: a
         missing highlighter must never cost the reader the code itself. */
      var highlighter = window.InitiumHighlight || null;

      function highlightInline(code) {
        if (!highlighter) return code;
        try {
          return highlighter.highlight(code).html;
        } catch (error) {
          return code;
        }
      }

      function highlightBlock(code, hint) {
        if (!highlighter) return { language: '', label: '', html: code };
        try {
          return highlighter.highlight(code, hint);
        } catch (error) {
          return { language: '', label: '', html: code };
        }
      }

      /* ---------- Markdown rendering ----------
         Input is escaped to plain text FIRST, then markdown syntax is layered
         on top, so nothing the model outputs can produce a live tag. Block
         structure is parsed line by line; prose paragraphs become real <p>
         elements for proper spacing, and single newlines inside a paragraph
         become <br>. The house ==highlight== syntax is rendered as a soft,
         padded mark that can wrap across line breaks. */
      function renderMarkdown(raw) {
        var blocks = [];
        var text = escapeHtml(raw == null ? '' : String(raw)).replace(/\r\n?/g, '\n');
        text = text.replace(/\u0000/g, '');

        function stash(html) {
          blocks.push(html);
          return '\u0000' + (blocks.length - 1) + '\u0000';
        }

        function inline(s) {
          // Inline code first so no markdown rule can see inside it.
          s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, function (m, ticks, code) {
            return stash('<code class="md-inline-code">' + highlightInline(code) + '</code>');
          });

          // Backslash escapes: \* \_ \[ \] \| ... and already-escaped < > &.
          s = s.replace(/\\([\\`*_{}[\]()#+\-.!>|~])/g, function (m, ch) {
            return stash(ch);
          });
          s = s.replace(/\\(&gt;|&lt;|&amp;|&quot;|&#39;)/g, function (m, ch) {
            return stash(ch);
          });

          // Images before links so "![alt](url)" does not keep a stray "!".
          s = s.replace(/!\[([^\]\n]*)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))*)\)/g, function (m, alt, url) {
            return stash('<img class="md-img" src="' + url + '" alt="' + alt +
              '" loading="lazy" referrerpolicy="no-referrer">');
          });

          // Links: stash the URL, keep the label in the prose so emphasis and
          // highlights still apply to what the reader sees.
          s = s.replace(/\[([^\]\n]*)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))*)\)/g, function (m, label, url) {
            return '[' + label + '](' + stash(url) + ')';
          });

          // Emphasis. Intraword underscores and unclosed markers are left
          // alone; strong runs can nest an em run.
          s = s
            .replace(/(^|[^\w*_])\*\*\*(\S[^\n]*?)\*\*\*(?!\*)/g, '$1<strong><em>$2</em></strong>')
            .replace(/(^|[^\w*_])\*\*(\S[^\n]*?)\*\*/g, '$1<strong>$2</strong>')
            .replace(/(^|[^\w*_])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>')
            .replace(/(^|[^\w*_])___(\S[^_\n]*?)___(?!_)/g, '$1<strong><em>$2</em></strong>')
            .replace(/(^|[^\w*_])__(\S[^_\n]*?)__(?!_)/g, '$1<strong>$2</strong>')
            .replace(/(^|[^\w*_])_([^_\s][^_\n]*?)_(?!_)/g, '$1<em>$2</em>');

          // Links become anchors before highlights so ==[label](url)== works.
          s = s.replace(/\[([^\]\n]+)\]\(\u0000(\d+)\u0000\)/g, function (m, label, id) {
            var url = blocks[Number(id)];
            return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
          });

          // House highlight syntax: ==passage== -> soft rounded mark. The
          // opening and closing markers must hug a non-space character, which
          // stops a stray pair of equals signs ("a == b == c") from turning
          // into a highlight.
          s = s.replace(/==(?=\S)([\s\S]*?\S)==/g, function (m, inner) {
            return stash('<span class="md-hl">' + inner + '</span>');
          });

          // Resolve placeholders, including nested ones (a highlight wrapping
          // inline code, a link inside emphasis, and so on).
          for (var pass = 0; pass < 12; pass++) {
            var before = s;
            s = s.replace(/\u0000(\d+)\u0000/g, function (m, id) {
              var value = blocks[Number(id)];
              return value === undefined ? '' : value;
            });
            if (s === before) break;
          }
          return s.replace(/\u0000\d*\u0000/g, '').replace(/\u0000/g, '').replace(/\n/g, '<br>');
        }

        function isBlank(line) {
          return /^\s*$/.test(line);
        }

        function splitTableRow(line) {
          var s = line.trim();
          if (s.charAt(0) === '|') s = s.slice(1);
          if (s.charAt(s.length - 1) === '|') s = s.slice(0, -1);
          var cells = [];
          var cur = '';
          var ticks = 0;
          for (var i = 0; i < s.length; i++) {
            var ch = s.charAt(i);
            if (ch === '\\' && i + 1 < s.length) {
              cur += ch + s.charAt(i + 1);
              i++;
              continue;
            }
            if (ch === '`') {
              var run = 0;
              while (s.charAt(i + run) === '`') run++;
              if (ticks === 0) ticks = run; else if (ticks === run) ticks = 0;
              cur += s.substr(i, run);
              i += run - 1;
              continue;
            }
            if (ch === '|' && !ticks) {
              cells.push(cur);
              cur = '';
              continue;
            }
            cur += ch;
          }
          cells.push(cur);
          return cells.map(function (cell) { return cell.trim(); });
        }

        function isTableSeparator(line) {
          var cells = splitTableRow(line);
          if (!cells.length) return false;
          for (var i = 0; i < cells.length; i++) {
            if (!/^:?-{2,}:?$/.test(cells[i])) return false;
          }
          return true;
        }

        function alignmentOf(cell) {
          var left = /^:/.test(cell);
          var right = /:$/.test(cell);
          if (left && right) return 'center';
          if (right) return 'right';
          if (left) return 'left';
          return '';
        }

        function listMatchAt(line) {
          return /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/.exec(line);
        }

        function isBlockStart(line) {
          var r = line.replace(/^[ \t]*/, '');
          if (/^(?:`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*$/.test(r)) return true;
          if (/^#{1,6}[ \t]*\S/.test(r)) return true;
          if (/^([-*+]|\d{1,9}[.)])([ \t]+|$)/.test(r)) return true;
          if (/^&gt;/.test(r)) return true;
          if (/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(r)) return true;
          if (/^={2,}[ \t]*$/.test(r) || /^-{2,}[ \t]*$/.test(r)) return true;
          return false;
        }

        function buildList(list, type, startAttr) {
          var tag = type === 'ol' ? 'ol' : 'ul';
          var base = list.length ? list[0].indent : 0;
          var html = '<' + tag + ' class="md-list"' + startAttr + '>';
          var open = 1;
          for (var i = 0; i < list.length; i++) {
            var depth = i === 0 ? 1 : Math.min(1, Math.floor((list[i].indent - base) / 2)) + 1;
            if (depth > open) {
              while (open < depth) { html += '<' + tag + ' class="md-list">'; open++; }
              html += '<li>';
            } else if (depth < open) {
              while (open > depth) { html += '</li></' + tag + '>'; open--; }
              html += '</li><li>';
            } else if (i > 0) {
              html += '</li><li>';
            } else {
              html += '<li>';
            }
            html += list[i].html;
          }
          html += '</li>';
          for (var nest = open - 1; nest > 0; nest--) html += '</' + tag + '></li>';
          return html + '</' + tag + '>';
        }

        function rowCells(row, tag, aligns) {
          var html = '';
          for (var c = 0; c < aligns.length; c++) {
            var style = aligns[c] ? ' style="text-align:' + aligns[c] + '"' : '';
            html += '<' + tag + style + '>' + inline(row[c] || '') + '</' + tag + '>';
          }
          return html;
        }

        function copyButton(label) {
          return '<button class="md-copy" type="button" data-md-copy aria-label="' + label +
            '" data-tooltip="' + label + '">' +
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true">' +
            '<rect x="5" y="3" width="8" height="10" rx="1.5" stroke="currentColor"/>' +
            '<path d="M3 10V2.8A.8.8 0 0 1 3.8 2H10" stroke="currentColor"/></svg>' +
            '<span>' + translate('chat.copy') + '</span></button>';
        }

        function renderBlocks(src) {
          var items = [];
          var para = [];
          var i = 0;

          function flushPara() {
            if (!para.length) return;
            items.push({ html: '<p class="md-p">' + inline(para.join('\n')) + '</p>' });
            para = [];
          }

          while (i < src.length) {
            var line = src[i];
            var indent = /^[ \t]*/.exec(line)[0].length;
            var rest = line.slice(indent);

            if (isBlank(line)) {
              flushPara();
              i++;
              continue;
            }

            // Fenced code: contents survive every other rule untouched.
            var fence = /^(?:`{3,}|~{3,})[ \t]*([^\s`]*)[ \t]*$/.exec(rest);
            if (fence) {
              flushPara();
              var marker = /^(?:`{3,}|~{3,})/.exec(rest)[0];
              var code = [];
              i++;
              while (i < src.length) {
                var closer = /^(`{3,}|~{3,})[ \t]*$/.exec(src[i].replace(/^[ \t]*/, ''));
                if (closer && closer[1].charAt(0) === marker.charAt(0) && closer[1].length >= marker.length) break;
                code.push(src[i]);
                i++;
              }
              i++;
              var painted = highlightBlock(code.join('\n'), fence[1]);
              items.push({
                html: '<div class="md-code-frame">' +
                  '<div class="md-code-head">' +
                    '<span class="md-lang">' + painted.label + '</span>' +
                    copyButton(translate('chat.copyCode')) +
                  '</div>' +
                  '<pre class="md-code-block"><code>' + painted.html + '</code></pre>' +
                  '</div>'
              });
              continue;
            }

            var heading = /^(#{1,6})[ \t]*(?=\S)([^\n]*?)(?:[ \t]+#+)?[ \t]*$/.exec(rest);
            if (heading) {
              flushPara();
              var level = heading[1].length;
              items.push({ html: '<h' + level + ' class="md-h' + level + '">' + inline(heading[2]) + '</h' + level + '>' });
              i++;
              continue;
            }

            // Table: header row + "---|---" separator, followed by piped rows.
            var nextLine = src[i + 1];
            if (line.indexOf('|') !== -1 && nextLine !== undefined && isTableSeparator(nextLine)) {
              flushPara();
              var aligns = splitTableRow(nextLine).map(alignmentOf);
              var body = [];
              var scan = i + 2;
              while (scan < src.length && src[scan].indexOf('|') !== -1 && !isBlank(src[scan])) {
                body.push(splitTableRow(src[scan]));
                scan++;
              }
              items.push({
                html: '<div class="md-table-frame">' +
                  '<div class="md-table-head">' +
                    '<span class="md-lang">' + translate('chat.table') + '</span>' +
                    copyButton(translate('chat.copyTable')) +
                  '</div>' +
                  '<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
                  rowCells(splitTableRow(line), 'th', aligns) + '</tr></thead><tbody>' +
                  body.map(function (row) { return '<tr>' + rowCells(row, 'td', aligns) + '</tr>'; }).join('') +
                  '</tbody></table></div></div>'
              });
              i = scan;
              continue;
            }

            // Setext heading (handled before the horizontal-rule check so
            // "===" underlines are not read as highlight delimiters).
            if (para.length && /^=+[ \t]*$/.test(rest)) {
              var setext = inline(para.join('\n'));
              para = [];
              items.push({ html: '<h1 class="md-h1">' + setext + '</h1>' });
              i++;
              continue;
            }
            if (para.length && /^-{2,}[ \t]*$/.test(rest)) {
              var setext2 = inline(para.join('\n'));
              para = [];
              items.push({ html: '<h2 class="md-h2">' + setext2 + '</h2>' });
              i++;
              continue;
            }

            if (/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(rest)) {
              flushPara();
              items.push({ html: '<hr class="md-hr">' });
              i++;
              continue;
            }

            var firstItem = listMatchAt(line);
            if (firstItem) {
              flushPara();
              var type = /\d/.test(firstItem[2]) ? 'ol' : 'ul';
              var list = [];
              var startAttr = '';
              while (i < src.length) {
                var item = listMatchAt(src[i]);
                if (!item || (/\d/.test(item[2]) ? 'ol' : 'ul') !== type) {
                  var nextItem = listMatchAt(src[i + 1] || '');
                  var resumes = isBlank(src[i]) && nextItem && (/\d/.test(nextItem[2]) ? 'ol' : 'ul') === type;
                  if (!resumes) break;
                  i++;
                  continue;
                }
                var itemIndent = /^[ \t]*/.exec(src[i])[0].length;
                if (type === 'ol' && list.length === 0) {
                  var first = parseInt(item[2], 10);
                  if (first !== 1) startAttr = ' start="' + first + '"';
                }
                list.push({ indent: itemIndent, html: inline(item[4]) });
                i++;
              }
              items.push({ html: buildList(list, type, startAttr) });
              continue;
            }

            // Blockquote. escapeHtml() has already turned ">" into "&gt;".
            if (/^&gt;/.test(rest)) {
              flushPara();
              var quoted = [];
              while (i < src.length) {
                var ql = src[i].replace(/^[ \t]*/, '');
                if (/^&gt;/.test(ql)) {
                  quoted.push(ql.replace(/^&gt;[ \t]?/, ''));
                  i++;
                  continue;
                }
                if (quoted.length && !isBlank(src[i]) && !isBlockStart(src[i])) {
                  quoted.push(src[i]);
                  i++;
                  continue;
                }
                break;
              }
              items.push({ html: '<blockquote class="md-blockquote">' + renderBlocks(quoted) + '</blockquote>' });
              continue;
            }

            para.push(line);
            i++;
          }
          flushPara();
          return items;
        }

        return renderBlocks(text.split('\n')).map(function (item) { return item.html; }).join('');
      }

      // Writes text to the clipboard, preferring the async Clipboard API and
      // falling back to a hidden textarea (plain-HTTP origins, older WebViews).
      // Resolves true only when the copy was actually handed off.
      function writeClipboardText(text) {
        return new Promise(function (resolve) {
          function legacy() {
            var ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.position = 'fixed';
            ta.style.top = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            var copied = false;
            try { copied = document.execCommand('copy'); } catch (e) {}
            document.body.removeChild(ta);
            resolve(copied);
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () { resolve(true); }, legacy);
          } else {
            legacy();
          }
        });
      }

      function copyText(text, btn) {
        writeClipboardText(text).then(function (copied) {
          if (!copied) return;
          var label = btn.querySelector('span');
          if (label) {
            // The label goes back to the words it started with, so a
            // second click inside the second cannot leave "Copied" stuck
            // on the button for good.
            if (btn._copyLabel === undefined) btn._copyLabel = label.textContent;
            label.textContent = translate('chat.copied');
            clearTimeout(btn._copyTimer);
            btn._copyTimer = setTimeout(function () { label.textContent = btn._copyLabel; }, 1200);
          }
        });
      }

      // Copies a conversation's id and confirms it on the control that asked:
      // a labelled menu item swaps its text to "Copied", an icon-only action
      // swaps its glyph to a check. Both settle back after a beat so a second
      // copy still gives feedback.
      function copyConversationId(conversationId, button, onCopied) {
        if (!conversationId || !button) return;
        writeClipboardText(String(conversationId)).then(function (copied) {
          if (!copied || !button.isConnected) return;
          var label = button.querySelector('span');
          if (label) {
            if (button._copyLabel === undefined) button._copyLabel = label.textContent;
            label.textContent = translate('chat.copied');
            clearTimeout(button._copyTimer);
            button._copyTimer = setTimeout(function () {
              if (button._copyLabel !== undefined) label.textContent = button._copyLabel;
            }, 1200);
          } else {
            if (button._copyHtml === undefined) button._copyHtml = button.innerHTML;
            button.innerHTML = CHECK_ICON_SVG;
            button.classList.add('is-copied');
            clearTimeout(button._copyTimer);
            button._copyTimer = setTimeout(function () {
              button.innerHTML = button._copyHtml;
              button.classList.remove('is-copied');
            }, 1200);
          }
          if (typeof onCopied === 'function') onCopied();
        });
      }

      // ---------- Hovering a table ----------
      // The column and the row the pointer is in are tinted the same way,
      // so they cross like a crosshair, and the cell under the pointer is
      // tinted harder where they meet. CSS cannot pick out "the same
      // column in every other row", so the rows are walked here and the
      // cells are marked.
      var hoverTable = null;

      function clearTableHover(table) {
        if (!table) return;
        var marked = table.querySelectorAll('.is-col-hovered, .is-cell-hovered, .is-row-hovered');
        for (var i = 0; i < marked.length; i++) {
          marked[i].classList.remove('is-col-hovered');
          marked[i].classList.remove('is-cell-hovered');
          marked[i].classList.remove('is-row-hovered');
        }
      }

      function markTableColumn(table, index) {
        var rows = table.rows;
        for (var r = 0; r < rows.length; r++) {
          var cell = rows[r].cells[index];
          if (cell) cell.classList.add('is-col-hovered');
        }
      }

      function tableCellOf(target) {
        if (!target || !target.closest) return null;
        return target.closest('.md-table td, .md-table th');
      }

      document.addEventListener('mouseover', function (event) {
        var cell = tableCellOf(event.target);
        if (!cell) return;
        var table = cell.closest('table');
        if (!table) return;
        if (hoverTable !== table) {
          clearTableHover(hoverTable);
          hoverTable = table;
        }
        clearTableHover(table);
        markTableColumn(table, cell.cellIndex);
        cell.classList.add('is-cell-hovered');
        // The row the cell is in wears the same band as the column.
        if (cell.parentNode) cell.parentNode.classList.add('is-row-hovered');
      });

      document.addEventListener('mouseout', function (event) {
        var cell = tableCellOf(event.target);
        if (!cell) return;
        var table = cell.closest('table');
        if (!table) return;
        // Moving to another cell is not leaving the table: the mouseover
        // that follows takes over.
        var next = tableCellOf(event.relatedTarget);
        if (next && next.closest('table') === table) return;
        clearTableHover(table);
        if (hoverTable === table) hoverTable = null;
      });

      // ---------- Copying a code block or a table ----------
      // What a copy button copies: the code exactly as it was written, or
      // the table as tab-separated columns - which is what lands in a
      // spreadsheet as columns.
      function markdownCopyText(button) {
        var frame = button.closest('.md-code-frame, .md-table-frame');
        if (!frame) return null;
        var code = frame.querySelector('pre code');
        if (code) return code.textContent;
        var table = frame.querySelector('table');
        if (!table) return null;
        var lines = [];
        for (var i = 0; i < table.rows.length; i++) {
          var cells = [];
          for (var c = 0; c < table.rows[i].cells.length; c++) {
            cells.push(table.rows[i].cells[c].textContent.replace(/\s+/g, ' ').trim());
          }
          lines.push(cells.join('\t'));
        }
        return lines.join('\n');
      }

      // One handler for every copy button in a reply, wherever the reply
      // was rendered. The buttons are written into the HTML on every
      // frame while the reply types, so a listener on each one would be
      // thrown away with it - this one lives on the body and reads the
      // text out of the DOM when the click lands.
      document.addEventListener('click', function (event) {
        var button = event.target.closest && event.target.closest('.md-copy');
        if (!button) return;
        var text = markdownCopyText(button);
        if (text == null) return;
        copyText(text, button);
      });

      function typewriteText(el, fullText, done, isCancelled) {
        var i = 0;
        el.textContent = '';
        // Reveal several characters per animation tick so long replies (the
        // common case once markdown/tables/code blocks are involved) finish
        // in a reasonable time instead of trickling out for several seconds.
        var chunk = Math.max(3, Math.ceil(fullText.length / 120));
        var timer = setInterval(function () {
          if (isCancelled && isCancelled()) {
            clearInterval(timer);
            return;
          }
          i += chunk;
          // Render markdown live as it types (not just at the end) so the
          // user isn't staring at raw **asterisks**/## symbols for the
          // whole animation — a long reply used to look "stuck" in plain
          // text until typing finished. A half-open marker (e.g. a "**"
          // with no closing pair yet) just renders as literal text for a
          // moment, which reads fine — far better than several seconds of
          // unformatted markdown.
          el.innerHTML = renderMarkdown(fullText.slice(0, i));
          if (followOutput) {
            scrollPageBottom(false);
            if (isResponding) ensureFollowLoop();
          }
          if (i >= fullText.length) {
            clearInterval(timer);
            el.innerHTML = renderMarkdown(fullText);
            if (done) done();
          }
        }, 12);
      }

      var followupRow = document.createElement('div');
      followupRow.className = 'followup-row';
      var currentSuggestions = [];

      function hideFollowup() {
        if (followupRow.parentNode) followupRow.parentNode.removeChild(followupRow);
      }

      function setSuggestions(suggestions) {
        currentSuggestions = suggestions || [];
      }

      function showFollowup() {
        hideFollowup();
        if (!currentSuggestions.length || !chatInputArea) return;
        if (!messages.querySelector('.bot-row')) return;
        // A question card is the current turn's prompt. Suggestions from an
        // earlier answer must not reappear above it (or float over it while
        // the question card is still open).
        if (questionDock && questionDock.classList.contains('is-active')) return;

        var wasAtBottom = isAtBottom();

        followupRow.innerHTML = '';
        currentSuggestions.forEach(function (suggestion) {
          var chip = document.createElement('button');
          chip.type = 'button';
          chip.className = 'followup-chip btn-outline';
          chip.textContent = suggestion;
          chip.setAttribute('aria-label', 'Ask: ' + suggestion);
          chip.addEventListener('click', function () {
            handleUserMessage(suggestion);
          });
          followupRow.appendChild(chip);
        });

        // Sit above the input cluster but under nothing that belongs to the
        // composer: the disclaimer keeps its slot directly above the input
        // stack, so tuck the chips ahead of it instead of between the two.
        chatInputArea.insertBefore(followupRow, disclaimer || questionDock || form);
        // The chip row shrinks the transcript viewport from the bottom. If the
        // reader was resting on the last message, keep it in view instead of
        // letting the new band clip it off at the boundary.
        if (wasAtBottom || followOutput) scrollPageBottom(false);
        updateScrollBtn();
      }

      // The only post-answer enhancement left is the chat title for a brand
      // new chat. It now runs on the same OpenCode Go plan as the answer.
      // Highlights and follow-ups ride inside that answer, so there are no
      // extra model jobs to track here.
      function requestTitle(options) {
        var titleBusy = true;
        beginContextBusy();
        return fetch('/api/chat/enhance', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            conversationId: options.conversationId,
            assistantMessageId: options.assistantMessageId,
            message: options.message,
            generateTitle: true,
          }),
        })
          .then(function (response) {
            if (!response.ok) return null;
            return readMessageStream(response, function (event) {
              if (options.requestGeneration !== viewGeneration) return;
              if (event.type === 'enhance_done') {
                if (event.title) applyConversationTitle(options.conversationId, event.title);
                return;
              }
              if (event.type === 'error') {
                console.error('Title generation failed:', event.error);
              }
            });
          })
          .catch(function (error) {
            console.error('Title generation failed:', error);
          })
          .then(function () {
            if (titleBusy) {
              titleBusy = false;
              endContextBusy();
            }
          });
      }

      function stripHighlightMarkers(text) {
        // Code may legitimately contain ==. Protect fenced and inline code
        // before removing the markdown highlight pairs from prose.
        return String(text == null ? '' : text)
          .split(/(```[\s\S]*?```)/g)
          .map(function (block, blockIndex) {
            if (blockIndex % 2 === 1) return block;
            return block.split(/(`[^`\n]*`)/g).map(function (part, partIndex) {
              return partIndex % 2 === 1 ? part : part.replace(/==([\s\S]+?)==/g, '$1');
            }).join('');
          })
          .join('');
      }

      var META_COPY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><rect x="5" y="3" width="8" height="10" rx="1.5" stroke="currentColor"/><path d="M3 10V2.8A.8.8 0 0 1 3.8 2H10" stroke="currentColor"/></svg>';
      var META_RETRY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><path d="M13 7a5 5 0 0 0-8.8-2L3 6M3 3v3h3M3 9a5 5 0 0 0 8.8 2L13 10m0 3v-3h-3" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      // Lucide's activity pulse: the same shape as the header pill's idea,
      // so the message button reads as "this turn's work".
      var META_ACTIVITY_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><path d="M1.5 8h3l2-5 3 10 2-5h3" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      var META_EDIT_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" aria-hidden="true"><path d="m9.7 3.1 3.2 3.2M3 13l.8-3.1L11.6 2a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2l-7.8 7.8L3 13Z" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"/></svg>';

      function makeMetaButton(extraClass, label, icon, onClick) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'meta-btn ' + extraClass;
        btn.setAttribute('aria-label', label);
        btn.innerHTML = icon + '<span>' + label + '</span>';
        btn.addEventListener('click', onClick);
        return btn;
      }

      // Time and copy are laid out directly under the message; retry and edit
      // are appended when the message is the latest turn.
      function makeMeta(text, time, stripHighlights) {
        var meta = document.createElement('div');
        meta.className = 'msg-meta';
        var timeEl = document.createElement('span');
        timeEl.className = 'msg-time';
        timeEl.textContent = time;
        meta.appendChild(timeEl);
        var copyBtn = makeMetaButton('meta-copy', translate('chat.copy'), META_COPY_ICON, function () {
          copyText(stripHighlights ? stripHighlightMarkers(text) : text, copyBtn);
        });
        meta.appendChild(copyBtn);
        return meta;
      }

      function makeRetryButton(row) {
        return makeMetaButton('meta-retry', translate('chat.retry'), META_RETRY_ICON, function () {
          retryResponse(row);
        });
      }

      function refreshRetry() {
        var rows = messages.querySelectorAll('.bot-row');
        rows.forEach(function (row, i) {
          var old = row.querySelector('.meta-retry');
          if (old) old.remove();
          if (i === rows.length - 1 && row === messages.lastElementChild) {
            var meta = row.querySelector('.msg-meta');
            if (meta) meta.appendChild(makeRetryButton(row));
          }
        });
      }

      /* ---------- Editing the latest user message ----------
         Only the newest user turn offers Edit: older turns already have
         replies built on top of them, so rewriting one would leave the rest
         of the conversation describing a prompt that was never sent. The
         button opens an inline editor instead of reusing the composer, and
         saving sends the corrected wording as that same turn again - the
         server rewrites the message and answers it fresh. */
      var activeMessageEditor = null;

      function refreshEdit() {
        syncPauseButton();
        var rows = messages.querySelectorAll('.msg-user');
        rows.forEach(function (row) {
          var old = row.querySelector('.meta-edit');
          if (old) old.remove();
        });
        if (!rows.length) return;
        var latest = rows[rows.length - 1];
        // A steering message is inside a running (or finished) assistant
        // turn. Editing it would delete the reply and regenerate from the
        // steer alone, so leave Edit on real turns only.
        if (latest.hasAttribute('data-inline-steer')) return;
        // While the row is being edited its meta row is hidden, and the
        // editor owns the only controls that should be reachable.
        if (latest.classList.contains('is-editing')) return;
        var meta = latest.querySelector('.msg-meta');
        if (!meta) return;
        var editBtn = makeMetaButton('meta-edit', translate('chat.edit'), META_EDIT_ICON, function () {
          editLatestUserMessage(latest);
        });
        // The answer for this turn has to be finished before the prompt it
        // is answering can be replaced, and an unsaved first message has no
        // database row to edit yet.
        editBtn.disabled = isResponding || !currentConversationId;
        meta.appendChild(editBtn);
      }

      function closeMessageEditor() {
        var editor = activeMessageEditor;
        if (!editor) return;
        activeMessageEditor = null;
        editor.row.classList.remove('is-editing');
        editor.bubble.hidden = false;
        if (editor.wrap.parentNode) editor.wrap.parentNode.removeChild(editor.wrap);
        refreshEdit();
      }

      function autosizeMessageEditor(textarea) {
        textarea.style.height = 'auto';
        textarea.style.height = Math.min(textarea.scrollHeight, 200) + 'px';
      }

      function editLatestUserMessage(row) {
        if (isResponding || !currentConversationId || !row || row.classList.contains('is-editing')) return;
        var userRows = messages.querySelectorAll('.msg-user');
        if (!userRows.length || userRows[userRows.length - 1] !== row) return;
        var bubble = row.querySelector('.chat-bubble.user');
        var meta = row.querySelector('.msg-meta');
        if (!bubble) return;
        if (activeMessageEditor) closeMessageEditor();

        var original = bubble.textContent;
        var wrap = document.createElement('div');
        wrap.className = 'msg-edit';

        var textarea = document.createElement('textarea');
        textarea.className = 'msg-edit-input';
        textarea.rows = 1;
        textarea.maxLength = 4000;
        textarea.value = original;
        textarea.setAttribute('aria-label', translate('chat.editMessage'));
        textarea.addEventListener('input', function () { autosizeMessageEditor(textarea); });

        var actions = document.createElement('div');
        actions.className = 'msg-edit-actions';

        var cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'msg-edit-btn msg-edit-cancel';
        cancelBtn.textContent = translate('chat.cancel');
        cancelBtn.addEventListener('click', function () { closeMessageEditor(); });

        var saveBtn = document.createElement('button');
        saveBtn.type = 'button';
        saveBtn.className = 'msg-edit-btn msg-edit-save';
        saveBtn.textContent = translate('chat.save');
        saveBtn.addEventListener('click', function () { commitEdit(); });

        actions.appendChild(cancelBtn);
        actions.appendChild(saveBtn);
        wrap.appendChild(textarea);
        wrap.appendChild(actions);

        function commitEdit() {
          var value = textarea.value.trim();
          if (!value) {
            textarea.focus();
            return;
          }
          if (value === original) {
            closeMessageEditor();
            return;
          }

          // Commit the new wording to the row, then take the old answer out
          // of the transcript before the replacement starts streaming.
          activeMessageEditor = null;
          row.classList.remove('is-editing');
          bubble.hidden = false;
          if (wrap.parentNode) wrap.parentNode.removeChild(wrap);
          var bubbleTextEl = bubble.querySelector('.msg-text');
          if (bubbleTextEl) bubbleTextEl.textContent = value;
          else bubble.textContent = value;
          closeTurnActivityMenu(false);

          if (meta && meta.parentNode) {
            var timeEl = meta.querySelector('.msg-time');
            var timeText = timeEl ? timeEl.textContent : formatTime(new Date());
            meta.parentNode.replaceChild(makeMeta(value, timeText), meta);
          }

          var following = row.nextElementSibling;
          while (following) {
            var next = following.nextElementSibling;
            if (following.classList.contains('bot-row')) following.remove();
            following = next;
          }

          hideFollowup();
          setSuggestions([]);
          if (questionDock) {
            questionDock.classList.remove('is-active');
            questionDock.innerHTML = '';
          }
          if (chatInputArea) chatInputArea.classList.remove('is-asking');

          isResponding = true;
          followOutput = false;
          if (currentConversationId) delete conversationCache[currentConversationId];
          refreshRetry();
          refreshEdit();
          sendBotReply(value, { edit: true });
        }

        textarea.addEventListener('keydown', function (event) {
          if (event.isComposing) return;
          if (event.key === 'Escape') {
            event.preventDefault();
            closeMessageEditor();
            return;
          }
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            commitEdit();
          }
        });

        row.classList.add('is-editing');
        bubble.hidden = true;
        row.insertBefore(wrap, meta || null);
        activeMessageEditor = { row: row, bubble: bubble, wrap: wrap };
        var editBtn = row.querySelector('.meta-edit');
        if (editBtn) editBtn.remove();
        autosizeMessageEditor(textarea);
        textarea.focus();
        textarea.setSelectionRange(original.length, original.length);
      }

      /* ---- Hover bands around the messages --------------------------------
         The meta row (time, copy, retry) is revealed when the pointer is
         over a message OR over the band around it: the empty column above
         the message, below it and beside it. The band is what lets the
         pointer travel to controls that live under a message without
         them vanishing on the way.

         The bands TILE. A band's lower edge is the midpoint between this
         message and the next one, its upper edge the midpoint with the
         one before, so no two bands overlap and the pointer never lights
         two rows at once. The first and the last message get a fixed pad
         on their outer edge. Follow-up chips are nested inside their reply,
         so they share its band automatically and keep its controls up while
         the pointer is on them.

         The bands are measured in the SCROLL CONTENT's coordinates, so a
         scroll does not invalidate them - only a change to the column
         does (a new message, a message that grew, a resize), and that
         drops the cache.

         The whole thing is a pointer nicety: the phone has no pointer to
         hover with, so there the meta row stays visible (see the desktop
         block in the stylesheet). */
      var MSG_BAND_PAD = 14;
      var msgBands = null;
      var msgBandTarget = null;
      var msgPointer = null;
      var msgBandFrame = 0;

      function collectMessageBands() {
        // The scroll content's top edge in viewport coordinates: everything
        // below is measured against it, so a scroll leaves the numbers alone.
        var origin = chatWrap.getBoundingClientRect().top - chatWrap.scrollTop;
        var runs = [];
        var children = messages.children;
        var i;
        for (i = 0; i < children.length; i++) {
          var child = children[i];
          var isMessage = child.classList.contains('bot-row') || child.classList.contains('msg-user');
          if (!isMessage && !runs.length) continue;
          var rect = child.getBoundingClientRect();
          var unit = { top: rect.top - origin, bottom: rect.bottom - origin };
          if (isMessage) {
            runs.push({ el: child, top: unit.top, bottom: unit.bottom });
          } else if (runs.length) {
            // An accessory of the message above it (the follow-up chips):
            // it stretches that message's band downwards.
            runs[runs.length - 1].bottom = unit.bottom;
          }
        }
        var bands = [];
        for (i = 0; i < runs.length; i++) {
          bands.push({
            el: runs[i].el,
            top: i > 0 ? (runs[i - 1].bottom + runs[i].top) / 2 : runs[i].top - MSG_BAND_PAD,
            bottom: i < runs.length - 1 ? (runs[i].bottom + runs[i + 1].top) / 2 : runs[i].bottom + MSG_BAND_PAD
          });
        }
        return bands;
      }

      function setMessageBandTarget(target) {
        if (target === msgBandTarget) return;
        if (msgBandTarget) msgBandTarget.classList.remove('is-hovered');
        msgBandTarget = target;
        if (target) target.classList.add('is-hovered');
        msgBands = null;
      }

      function updateMessageHover() {
        if (!msgPointer) {
          setMessageBandTarget(null);
          return;
        }
        if (!msgBands) msgBands = collectMessageBands();
        var origin = chatWrap.getBoundingClientRect().top - chatWrap.scrollTop;
        var column = messages.getBoundingClientRect();
        var target = null;
        // The band spans the whole column, so the pointer has to be inside
        // the column horizontally - the page around it is not part of it.
        if (msgPointer.clientX >= column.left && msgPointer.clientX <= column.right) {
          var y = msgPointer.clientY - origin;
          for (var i = 0; i < msgBands.length; i++) {
            if (y >= msgBands[i].top && y <= msgBands[i].bottom) {
              target = msgBands[i].el;
              break;
            }
          }
        }
        setMessageBandTarget(target);
      }

      function scheduleMessageHover() {
        if (msgBandFrame) return;
        msgBandFrame = requestAnimationFrame(function () {
          msgBandFrame = 0;
          updateMessageHover();
        });
      }

      chatWrap.addEventListener('mousemove', function (event) {
        msgPointer = { clientX: event.clientX, clientY: event.clientY };
        scheduleMessageHover();
      });
      chatWrap.addEventListener('mouseleave', function () {
        msgPointer = null;
        setMessageBandTarget(null);
      });
      // A scroll moves the messages under a still pointer, so the band under
      // the pointer has to be worked out again.
      chatWrap.addEventListener('scroll', scheduleMessageHover);
      chatWrap.addEventListener('transitionend', function (event) {
        if (event.target && event.target.classList && event.target.classList.contains('msg-meta')) {
          msgBands = null;
          scheduleMessageHover();
        }
      });
      window.addEventListener('resize', function () {
        msgBands = null;
        scheduleMessageHover();
      });
      if (typeof MutationObserver !== 'undefined') {
        // The column changed (a message was added, one grew, the view was
        // reset): the measured bands no longer describe it.
        new MutationObserver(function () {
          msgBands = null;
          if (msgBandTarget && !msgBandTarget.isConnected) {
            msgBandTarget.classList.remove('is-hovered');
            msgBandTarget = null;
          }
        }).observe(messages, { childList: true, subtree: true, characterData: true });
      }

      var TOOL_LABELS = {
        get_time: 'get time',
        ask_question: 'ask a question',
        run_command: 'run command',
        list_files: 'list files',
        read_file: 'read file',
        write_file: 'write file',
        edit_file: 'edit file',
        grep: 'search files',
        fetch_url: 'fetch URL'
      };

      function retryResponse(row) {
        var sourceMessage = row.getAttribute('data-source');
        if (!sourceMessage) return;
        if (activeMessageEditor) closeMessageEditor();
        var assistantMessageId = row.getAttribute('data-assistant-message-id');
        var turnRowId = row.getAttribute('data-turn-id');
        closeTurnActivityMenu(false);
        if (turnRowId) {
          messages.querySelectorAll('[data-turn-id="' + turnRowId + '"]').forEach(function (segment) {
            segment.remove();
          });
        } else {
          row.remove();
        }
        if (questionDock) {
          questionDock.classList.remove('is-active');
          questionDock.innerHTML = '';
        }
        if (chatInputArea) chatInputArea.classList.remove('is-asking');
        isResponding = true;
        refreshEdit();
        // Same as a fresh send: a retry does not arm the follow either.
        followOutput = false;
        if (currentConversationId) delete conversationCache[currentConversationId];
        // The server replaces the failed reply and reuses the user message;
        // without retryOf it falls back to the trailing reply.
        sendBotReply(sourceMessage, { retry: true, retryOf: assistantMessageId || null });
      }

      function addBubble(text, who, messageDate, images) {
        enteractivity();
        var date = messageDate instanceof Date ? messageDate : (parseServerDate(messageDate) || new Date());
        var time = formatTime(date);
        var wrap = document.createElement('div');
        wrap.className = 'msg-user';
        var userDiv = document.createElement('div');
        userDiv.className = 'chat-bubble user';
        var imageList = Array.isArray(images) ? images.filter(function (image) {
          return image && typeof image.dataUrl === 'string' && image.dataUrl;
        }) : [];
        if (imageList.length) {
          userDiv.classList.add('has-images');
          var gallery = document.createElement('div');
          gallery.className = 'msg-images';
          imageList.forEach(function (image, index) {
            var img = document.createElement('img');
            img.src = image.dataUrl;
            img.alt = image.name || ('Attached image ' + (index + 1));
            img.loading = 'lazy';
            img.tabIndex = 0;
            img.setAttribute('role', 'button');
            img.setAttribute('title', translate('chat.viewImage'));
            img.addEventListener('keydown', function (event) {
              if (event.key !== 'Enter' && event.key !== ' ') return;
              event.preventDefault();
              openImageViewer(img.src, img.alt);
            });
            gallery.appendChild(img);
          });
          userDiv.appendChild(gallery);
        }
        if (text) {
          var textEl = document.createElement('span');
          textEl.className = 'msg-text';
          textEl.textContent = text;
          userDiv.appendChild(textEl);
        }
        wrap.appendChild(userDiv);
        wrap.appendChild(makeMeta(text || '', time));
        messages.appendChild(wrap);
        chatWrap.scrollTop = chatWrap.scrollHeight;
        return wrap;
      }

      function renderQuestionCard(container, questions, onSubmit) {
        var normalizedQuestions = (questions || []).map(function (question) {
          var normalized = question || {};
          normalized.options = (normalized.options || []).map(function (option) {
            return typeof option === 'string' ? { label: option, description: '' } : option;
          });
          normalized.multiple = Boolean(normalized.multiple);
          normalized.required = normalized.required !== false;
          return normalized;
        });
        var answers = normalizedQuestions.map(function () { return { choices: [], custom: '' }; });
        var qIndex = 0;
        // The question card and the follow-up chip row share the same input
        // cluster: stale suggestions from an earlier answer would otherwise
        // stay pinned above the question card. Keep the transcript anchored
        // to the floor if it was resting there before the card took height.
        var stickBottom = isAtBottom() || followOutput;
        hideFollowup();
        setSuggestions([]);

        container.innerHTML = '';
        container.classList.add('is-active');
        var card = document.createElement('div');
        card.className = 'question-card';
        card.setAttribute('tabindex', '-1');
        container.appendChild(card);

        function finishAll() {
          var summary = normalizedQuestions.map(function (question, index) {
            var answer = answers[index];
            // A picked option and a typed note are two halves of one
            // answer, not alternatives: send both when both were given.
            var picked = answer.choices.join(', ');
            var chosen = picked && answer.custom
              ? picked + ' — ' + answer.custom
              : (picked || answer.custom || (question.required ? translate('question.unanswered') : translate('question.skipped')));
            return question.question + ': ' + chosen;
          }).join('\n');
          container.classList.remove('is-active');
          container.innerHTML = '';
          onSubmit(summary);
        }

        function renderStep() {
          card.innerHTML = '';
          var question = normalizedQuestions[qIndex];
          var answer = answers[qIndex];
          var head = document.createElement('div');
          head.className = 'question-head';
          var headText = document.createElement('div');
          var questionText = document.createElement('p');
          questionText.className = 'question-text';
          questionText.textContent = question.question;
          headText.appendChild(questionText);
          if (question.description) {
            var description = document.createElement('div');
            description.className = 'question-foot';
            description.textContent = question.description;
            headText.appendChild(description);
          }
          head.appendChild(headText);
          if (normalizedQuestions.length > 1) {
            var stepLabel = document.createElement('span');
            stepLabel.className = 'question-step';
            stepLabel.textContent = (qIndex + 1) + ' / ' + normalizedQuestions.length;
            head.appendChild(stepLabel);
          }
          var closeBtn = document.createElement('button');
          closeBtn.type = 'button';
          closeBtn.className = 'question-close';
          closeBtn.setAttribute('aria-label', 'Dismiss question');
          closeBtn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
          closeBtn.addEventListener('click', function () {
            container.classList.remove('is-active');
            container.innerHTML = '';
          });
          head.appendChild(closeBtn);
          card.appendChild(head);

          var list = document.createElement('div');
          list.className = 'question-list';
          card.appendChild(list);

          function updateRows() {
            list.querySelectorAll('.question-row[data-option]').forEach(function (row) {
              row.classList.toggle('is-selected', answer.choices.indexOf(row.getAttribute('data-option')) !== -1);
            });
          }

          question.options.forEach(function (option, optionIndex) {
            var row = document.createElement('div');
            row.className = 'question-row';
            row.setAttribute('data-option', option.label);
            var check = document.createElement('span');
            check.className = 'question-option-check';
            var label = document.createElement('span');
            label.className = 'question-row-label';
            label.textContent = option.label;
            row.appendChild(check);
            row.appendChild(label);
            if (option.description) {
              var infoButton = document.createElement('button');
              infoButton.type = 'button';
              infoButton.className = 'question-info-btn';
              infoButton.textContent = 'i';
              infoButton.setAttribute('aria-label', 'Details for ' + option.label);
              var infoPanel = document.createElement('div');
              infoPanel.className = 'question-info-panel';
              infoPanel.hidden = true;
              infoPanel.textContent = option.description;
              infoButton.addEventListener('click', function (event) {
                event.stopPropagation();
                list.querySelectorAll('.question-info-panel').forEach(function (panel) {
                  if (panel !== infoPanel) panel.hidden = true;
                });
                infoPanel.hidden = !infoPanel.hidden;
              });
              row.appendChild(infoButton);
              list.appendChild(row);
              list.appendChild(infoPanel);
            } else {
              list.appendChild(row);
            }
            row.addEventListener('click', function (event) {
              if (option.description && event && event.target && event.target.closest('.question-info-btn')) return;
              if (question.multiple) {
                var choiceIndex = answer.choices.indexOf(option.label);
                if (choiceIndex === -1) answer.choices.push(option.label);
                else answer.choices.splice(choiceIndex, 1);
              } else {
                answer.choices = [option.label];
              }
              updateRows();
              updateNavigation();
            });
          });

          var answerInput = document.createElement('textarea');
          answerInput.className = 'question-answer-input';
          answerInput.placeholder = question.options.length ? translate('question.otherDetails') : translate('question.typeAnswer');
          answerInput.value = answer.custom;
          answerInput.setAttribute('aria-label', translate('question.yourAnswerTo', { question: question.question }));
          answerInput.addEventListener('input', function () {
            answer.custom = answerInput.value.trim();
            updateRows();
            updateNavigation();
          });
          card.appendChild(answerInput);

          var navigation = document.createElement('div');
          navigation.className = 'question-nav';
          var leftGroup = document.createElement('div');
          leftGroup.className = 'question-nav-group';
          var previous = document.createElement('button');
          previous.type = 'button';
          previous.textContent = translate('question.back');
          previous.disabled = qIndex === 0;
          previous.addEventListener('click', function () { if (qIndex > 0) { qIndex--; renderStep(); } });
          leftGroup.appendChild(previous);
          var skip = document.createElement('button');
          skip.type = 'button';
          skip.textContent = translate('question.skip');
          skip.disabled = question.required;
          skip.addEventListener('click', function () { if (!question.required) { answer.choices = []; answer.custom = ''; goNext(); } });
          leftGroup.appendChild(skip);
          navigation.appendChild(leftGroup);
          var next = document.createElement('button');
          next.type = 'button';
          next.className = 'question-next';
          next.textContent = qIndex === normalizedQuestions.length - 1 ? translate('question.submit') : translate('question.next');
          next.addEventListener('click', goNext);
          navigation.appendChild(next);
          card.appendChild(navigation);

          function hasAnswer() {
            return answer.choices.length > 0 || Boolean(answer.custom);
          }
          function updateNavigation() {
            next.disabled = question.required && !hasAnswer();
          }
          function goNext() {
            if (question.required && !hasAnswer()) return;
            if (qIndex < normalizedQuestions.length - 1) { qIndex++; renderStep(); }
            else finishAll();
          }
          updateNavigation();
          card.focus();
        }

        renderStep();
        if (stickBottom) {
          scrollPageBottom(false);
          updateScrollBtn();
        }
      }

      function requestFailedMessage(error) {
        if (error && error.message === 'rate_limited') {
          return "You're sending messages too quickly. Give it a moment and try again.";
        }
        if (error && error.message && error.message !== 'request_failed') {
          return error.message;
        }
        return "Something went wrong reaching Initium. Please try again.";
      }

      // One id per send attempt, reused by the automatic reconnect so the
      // server can recognise the turn it may have already saved.
      function createRequestId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
          return window.crypto.randomUUID();
        }
        return 'req-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
      }

      function readMessageStream(response, onEvent) {        if (!response.body || !response.body.getReader) {
          return response.text().then(function (text) {
            text.split('\n').forEach(function (line) {
              if (line.trim()) onEvent(JSON.parse(line));
            });
          });
        }

        var reader = response.body.getReader();
        var decoder = new TextDecoder();
        var buffer = '';

        function readNext() {
          return reader.read().then(function (part) {
            buffer += decoder.decode(part.value || new Uint8Array(), { stream: !part.done });
            var lines = buffer.split('\n');
            buffer = lines.pop();
            lines.forEach(function (line) {
              if (line.trim()) onEvent(JSON.parse(line));
            });
            if (part.done) {
              if (buffer.trim()) onEvent(JSON.parse(buffer));
              return;
            }
            return readNext();
          });
        }

        return readNext();
      }

      function sendBotReply(sourceMessage, options) {
        options = options || {};
        setAgentPaused(false);
        var retryOf = options.retryOf || null;
        var retryRequest = Boolean(options.retry || retryOf);
        var editRequest = Boolean(options.edit);
        // A resumed turn is already running on the server: its response was
        // opened by resumeActiveTurn and everything else follows the same path.
        var resumeRequest = Boolean(options.resume && options.response);
        var clientRequestId = options.clientRequestId || createRequestId();
        hideFollowup();
        setSuggestions([]);
        var requestGeneration = options.requestGeneration != null ? options.requestGeneration : viewGeneration;
        // The trace and the reply of this turn are live context from here on.
        // A resumed/retried turn already has its prompt in the saved history;
        // a normal send is adding its source message to that history now.
        var sourceLabel = sourceMessage || (options.images && options.images.length ? 'Image' : '');
        beginLiveContext(sourceMessage, {
          includeSource: !resumeRequest && !retryRequest && !editRequest,
          images: options.images || [],
        });
        beginContextBusy();
        var wasNewConversation = !currentConversationId;
        // The chat this turn belongs to, tracked here because the view can
        // walk to another conversation while this one keeps streaming.
        var turnConversationId = currentConversationId;
        // The sidebar's light for this chat goes on the moment a turn starts,
        // before the server has even named the conversation.
        if (turnConversationId) setHistoryWorking(turnConversationId, true);

        var turnRowId = 'turn-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

        var row = document.createElement('div');
        row.className = 'bot-row';
        row.setAttribute('data-source', sourceMessage);
        row.setAttribute('data-turn-id', turnRowId);
        var logo = document.createElement('span');
        logo.className = 'bot-logo';
        logo.setAttribute('aria-hidden', 'true');
        logo.innerHTML = BOT_LOGO_SVG;
        var content = document.createElement('div');
        content.className = 'bot-content';
        var timeline = document.createElement('div');
        timeline.className = 'bot-timeline';
        content.appendChild(timeline);
        row.appendChild(logo);
        row.appendChild(content);
        if (options.insertAfter && options.insertAfter.parentNode === messages) {
          // A resumed turn belongs directly below the prompt it is answering,
          // before any steer rows that were saved while it was running.
          messages.insertBefore(row, options.insertAfter.nextSibling);
        } else {
          messages.appendChild(row);
        }

        // The turn is a timeline, not one bubble at the bottom: prose the
        // model writes before a tool call stays next to that call, and prose
        // written after it starts a new block below the trace. A user steer
        // splits the turn into a new continuation row after their message, so
        // what the model says next can never appear above it.
        var activeText = null;      // { el, text } prose currently streaming
        var activeToolGroup = null; // one collapsed group for every tool call in this segment
        var groupSeconds = 0;
        var activeThought = null;   // streaming reasoning element for the current round
        var activeThinking = null;  // waiting indicator, reused by the next prose
        var thinkingPhaseText = 'Thinking';
        var pendingSteerSplitRow = null;
        var streamRenderFrame = null;
        var currentRound = 1;
        var textBlocks = [];
        var toolSteps = {};

        function createThinkingBlock() {
          var el = document.createElement('div');
          el.className = 'chat-bubble bot';
          el.innerHTML = '<span class="thinking-indicator"><span class="thinking-phase"></span><span class="thinking-elapsed">0 sec</span></span>';
          timeline.appendChild(el);
          activeThinking = el;
          setThinkingPhase(thinkingPhaseText);
          paintThinkingElapsed();
          return el;
        }

        function removeThinkingBlock() {
          if (!activeThinking) return;
          if (activeThinking.parentNode) activeThinking.parentNode.removeChild(activeThinking);
          activeThinking = null;
        }

        function ensureTextBlock() {
          if (activeText) return activeText;
          var el;
          if (activeThinking) {
            el = activeThinking;
            activeThinking = null;
            el.innerHTML = '';
          } else {
            el = document.createElement('div');
            el.className = 'chat-bubble bot';
            timeline.appendChild(el);
          }
          activeText = { el: el, text: '', round: currentRound, dirty: false };
          textBlocks.push(activeText);
          streamedAnswer = '';
          return activeText;
        }

        function closeTextBlock() {
          activeText = null;
        }

        function ensureToolGroup() {
          if (activeToolGroup) return activeToolGroup;
          activeToolGroup = createToolGroup(true);
          if (activeThinking && activeThinking.parentNode === timeline) {
            timeline.insertBefore(activeToolGroup, activeThinking);
          } else {
            timeline.appendChild(activeToolGroup);
          }
          updateToolGroupSummary(activeToolGroup, groupSeconds, true);
          return activeToolGroup;
        }

        function refreshToolGroupRunning() {
          if (!activeToolGroup) return;
          var running = Boolean(activeToolGroup.querySelector('.tool-group-body .tool-step.is-active'));
          updateToolGroupSummary(activeToolGroup, groupSeconds, running);
        }

        function closeActiveThought() {
          if (!activeThought) return;
          activeThought.classList.remove('is-active');
          activeThought.open = false;
          activeThought = null;
        }

        // Prose the model wrote on its way to a tool call is work, not the
        // answer: its bubble joins the group body as a step, in the order the
        // text was written. The block leaves the answer list so the final
        // reply never overwrites it.
        function adoptProseBlock(block) {
          if (!block || !block.el) return;
          var text = block.text || '';
          if (!text.trim()) {
            if (block.el.parentNode) block.el.parentNode.removeChild(block.el);
          } else {
            ensureToolGroup().querySelector('.tool-group-body').appendChild(createProseStep(text));
            if (block.el.parentNode) block.el.parentNode.removeChild(block.el);
          }
          // The block leaves the answer list, so the final reply can no longer
          // be split across it or overwrite the prose that was already shown.
          var index = textBlocks.indexOf(block);
          if (index !== -1) textBlocks.splice(index, 1);
          block.dirty = false;
        }

        function appendReasoningDelta(piece) {
          if (!piece) return;
          addLiveContextThinking(piece);
          if (!activeThought) {
            activeThought = createThoughtStep('', true);
            ensureToolGroup().querySelector('.tool-group-body').appendChild(activeThought);
          }
          var body = activeThought.querySelector('.thought-body');
          if (body) {
            body.textContent += String(piece);
            var thoughtLabelEl = activeThought.querySelector('.thought-label');
            if (thoughtLabelEl) {
              thoughtLabelEl.textContent = summarizeThought(body.textContent) || translate('chat.thought');
            }
          }
          if (followOutput) scrollPageBottom(false);
        }

        var thinkingElapsedMs = 0;
        var thinkingRunningSince = null;
        var thinkingTimer = null;
        var thinkingClockStopped = false;

        function currentThinkingElapsedMs() {
          if (thinkingRunningSince == null) return thinkingElapsedMs;
          return thinkingElapsedMs + Math.max(0, Date.now() - thinkingRunningSince);
        }

        function paintThinkingElapsed() {
          if (!activeThinking) return;
          var elapsedEl = activeThinking.querySelector('.thinking-elapsed');
          if (!elapsedEl) return;
          // Pausing is not a timed state: no counter is shown and no clock runs.
          elapsedEl.hidden = Boolean(agentPaused);
          elapsedEl.textContent = agentPaused ? '' : formatElapsed(currentThinkingElapsedMs() / 1000);
        }

        function stopThinkingTimer() {
          if (thinkingTimer != null) {
            clearInterval(thinkingTimer);
            thinkingTimer = null;
          }
        }

        function startThinkingClock() {
          if (thinkingClockStopped || agentPaused) return;
          if (requestGeneration !== viewGeneration) {
            stopThinking();
            return;
          }
          if (thinkingRunningSince == null) thinkingRunningSince = Date.now();
          paintThinkingElapsed();
          if (thinkingTimer != null) return;
          thinkingTimer = setInterval(function () {
            if (requestGeneration !== viewGeneration) {
              stopThinking();
              return;
            }
            if (!activeThinking || agentPaused) return;
            paintThinkingElapsed();
          }, 1000);
        }

        function pauseThinkingClock() {
          if (thinkingRunningSince != null) {
            thinkingElapsedMs += Math.max(0, Date.now() - thinkingRunningSince);
            thinkingRunningSince = null;
          }
          stopThinkingTimer();
          paintThinkingElapsed();
        }

        function syncThinkingClock() {
          if (agentPaused) pauseThinkingClock();
          else if (!thinkingClockStopped) startThinkingClock();
        }

        function setThinkingElapsed(elapsedMs) {
          thinkingElapsedMs = Math.max(0, Number(elapsedMs) || 0);
          thinkingRunningSince = agentPaused ? null : Date.now();
          if (agentPaused) stopThinkingTimer();
          else if (!thinkingClockStopped) startThinkingClock();
          paintThinkingElapsed();
        }

        function stopThinking() {
          thinkingClockStopped = true;
          if (thinkingRunningSince != null) {
            thinkingElapsedMs += Math.max(0, Date.now() - thinkingRunningSince);
            thinkingRunningSince = null;
          }
          stopThinkingTimer();
          if (activeThinkingClockSync === syncThinkingClock) activeThinkingClockSync = null;
        }

        activeThinkingClockSync = syncThinkingClock;
        createThinkingBlock();
        startThinkingClock();
        requestAnimationFrame(function () {
          if (!responseSettled) setLogoGenerating(logo, true);
        });
        chatWrap.scrollTop = chatWrap.scrollHeight;

        function setThinkingPhase(label) {
          thinkingPhaseText = label || 'Thinking';
          if (!activeThinking) return;
          var phaseEl = activeThinking.querySelector('.thinking-phase');
          if (phaseEl) {
            phaseEl.setAttribute('data-phase-label', thinkingPhaseText);
            phaseEl.textContent = agentPaused ? translate('composer.paused') : thinkingPhaseText + '...';
          }
        }

        // The server injected the user's steer into the next round. Keep the
        // assistant's earlier output above the user row and continue in a new
        // row below it, so the transcript stays chronological.
        function splitAssistantAt(steerRow) {
          if (!steerRow || !steerRow.parentNode) return;
          if (!(row.compareDocumentPosition(steerRow) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
          removeThinkingBlock();
          closeTextBlock();
          closeActiveThought();
          activeToolGroup = null;
          groupSeconds = 0;
          setLogoGenerating(logo, false);
          var oldRow = row;
          if (!timeline.childNodes.length && oldRow.parentNode) {
            oldRow.parentNode.removeChild(oldRow);
          }
          var nextRow = document.createElement('div');
          nextRow.className = 'bot-row is-continuation';
          nextRow.setAttribute('data-source', sourceMessage);
          nextRow.setAttribute('data-turn-id', turnRowId);
          var nextLogo = document.createElement('span');
          nextLogo.className = 'bot-logo';
          nextLogo.setAttribute('aria-hidden', 'true');
          nextLogo.innerHTML = BOT_LOGO_SVG;
          var nextContent = document.createElement('div');
          nextContent.className = 'bot-content';
          var nextTimeline = document.createElement('div');
          nextTimeline.className = 'bot-timeline';
          nextContent.appendChild(nextTimeline);
          nextRow.appendChild(nextLogo);
          nextRow.appendChild(nextContent);
          steerRow.insertAdjacentElement('afterend', nextRow);
          row = nextRow;
          logo = nextLogo;
          content = nextContent;
          timeline = nextTimeline;
          setLogoGenerating(nextLogo, true);
          createThinkingBlock();
          chatWrap.scrollTop = chatWrap.scrollHeight;
        }

        var replyReceived = false;
        var typewriterDone = false;
        var streamedAnswer = '';
        var assistantMessageId = null;
        var generationTimes = [];
        var responseSettled = false;
        var steerSplitHandler = function (steerRow) {
          if (requestGeneration !== viewGeneration) return;
          splitAssistantAt(steerRow);
        };
        activeAssistantSplit = steerSplitHandler;
        function releaseSteerSplitHandler() {
          if (activeAssistantSplit === steerSplitHandler) activeAssistantSplit = null;
        }

        var answerOpOpen = true;
        function closeAnswerOp() {
          if (!answerOpOpen) return;
          answerOpOpen = false;
          // The turn is over: whatever it was estimating is settled now.
          settleLiveContext(requestGeneration);
          closeActiveThought();
          endContextBusy();
        }

        function releaseResumeStream() {
          if (!resumeRequest || !options.controller) return;
          if (pendingResumeStream === options.controller) {
            pendingResumeStream = null;
            pendingResumeConversationId = null;
          }
        }

        function completeResponse() {
          if (responseSettled) return;
          responseSettled = true;
          // The answer is in the transcript. If the user has walked to another
          // chat in the meantime, this one is now unread.
          var settledId = turnConversationId || currentConversationId;
          if (settledId) {
            setHistoryWorking(settledId, false);
            markConversationUnread(settledId);
          }
          releaseSteerSplitHandler();
          releaseResumeStream();
          stopThinking();
          removeThinkingBlock();
          setLogoGenerating(logo, false);
          // Make sure an unpainted text block is on screen before the row is
          // judged empty. Replays can finish before their animation frame.
          paintDirtyTextBlocks();
          // The turn is over, so its work folds away: a group is open only
          // while something in it is still running. Every segment of the turn
          // is included, since a steer can split it across several rows.
          var turnSegments = messages.querySelectorAll('[data-turn-id="' + turnRowId + '"]');
          Array.prototype.forEach.call(turnSegments, function (segment) {
            collapseToolGroups(segment.querySelectorAll('.tool-group'));
          });
          // A steer split that never received output must not leave a bare
          // logo row behind the user's message.
          if (row.parentNode && !content.querySelector('.msg-meta')
            && !timeline.querySelector('.tool-step') && !timeline.textContent.trim()) {
            row.parentNode.removeChild(row);
          }
          // A turn that outlived this view must not settle the next view's
          // composer or dequeue work that belongs to another chat.
          if (requestGeneration === viewGeneration) onBotDone();
        }

        function paintTextBlock(block) {
          if (!block || !block.el) return;
          block.el.innerHTML = renderMarkdown(block.text);
          block.dirty = false;
        }

        // A replayed turn can deliver several text blocks and their tool
        // events in one burst, long before the next animation frame. Paint
        // every block that changed, not just whichever one is active when the
        // frame finally runs - otherwise prose written before a tool call
        // never reaches the screen even though it was streamed.
        function paintDirtyTextBlocks() {
          textBlocks.forEach(function (block) {
            if (block && block.dirty) paintTextBlock(block);
          });
        }

        function renderCompletedReply(text) {
          if (streamRenderFrame !== null) {
            cancelAnimationFrame(streamRenderFrame);
            streamRenderFrame = null;
          }
          var finalBlock = ensureTextBlock();
          // If the user steered while the final answer was still streaming,
          // the answer is already split across the user message. Distribute
          // the parsed text across those blocks instead of replacing the
          // continuation with the whole answer (which would duplicate the
          // part that stayed above the steer).
          var finalBlocks = textBlocks.filter(function (block) { return block.round === currentRound; });
          if (finalBlocks.length > 1 && finalBlocks[finalBlocks.length - 1] === finalBlock) {
            var prefixLength = 0;
            for (var i = 0; i < finalBlocks.length - 1; i++) prefixLength += finalBlocks[i].text.length;
            if (prefixLength <= text.length) {
              var offset = 0;
              finalBlocks.forEach(function (block, index) {
                var end = index === finalBlocks.length - 1 ? text.length : offset + block.text.length;
                block.text = text.slice(offset, end);
                block.dirty = false;
                block.el.innerHTML = renderMarkdown(block.text);
                offset = end;
              });
              streamedAnswer = finalBlocks[finalBlocks.length - 1].text;
              paintDirtyTextBlocks();
              return;
            }
          }
          finalBlock.text = text;
          finalBlock.dirty = false;
          streamedAnswer = text;
          finalBlock.el.innerHTML = renderMarkdown(text);
          paintDirtyTextBlocks();
        }

        // A fast stream can emit dozens of tokens a second. Re-parsing the
        // whole markdown document for each one wastes frames; at most one
        // render per animation frame is enough for the eye.
        function scheduleStreamRender() {
          if (streamRenderFrame !== null) return;
          streamRenderFrame = requestAnimationFrame(function () {
            streamRenderFrame = null;
            if (requestGeneration !== viewGeneration) return;
            paintDirtyTextBlocks();
            if (followOutput) scrollPageBottom(false);
          });
        }

        function addSimplifiedLabel(seconds, actions) {
          generationTimes.push(seconds);
          groupSeconds += Number(seconds) || 0;
          closeActiveThought();
          if (activeToolGroup) {
            refreshToolGroupRunning();
          }
        }

        function ensureSimplifiedLabels(times) {
          (times || []).forEach(function (seconds, index) {
            if (generationTimes.length <= index) {
              addSimplifiedLabel(seconds);
            }
          });
        }

        function maybeShowFollowup() {
          if (typewriterDone) showFollowup();
        }

        // A turn can learn its conversation id from a reply, a question, or
        // an error response. The id has to be adopted everywhere at once -
        // URL, sidebar, saved cookie - or the next send starts a second
        // conversation.
        function adoptConversation(conversationId) {
          if (!conversationId || conversationId === currentConversationId) return;
          currentConversationId = conversationId;
          turnConversationId = conversationId;
          if (requestGeneration === viewGeneration) setHistoryWorking(conversationId, true);
          applyConversationTitle(conversationId, deriveTitle(sourceLabel));
          loadHistoryList(currentConversationId);
          setLastConversationCookie(currentConversationId);
          updateUrlForConversation(currentConversationId, true);
        }

        function handleEvent(event) {
          if (requestGeneration !== viewGeneration) {
            // The turn outlived the view that started it. Keep its
            // conversation discoverable in the sidebar even though this
            // transcript is no longer on screen; the reply is saved
            // server-side and reloaded when the chat is reopened.
            if (event.conversationId && (
              event.type === 'reply'
              || event.type === 'question'
              || event.type === 'done'
              || event.type === 'error'
              || (event.type === 'thinking' && event.phase === 1)
            )) {
              // The cached copy predates this turn; force a fresh read when
              // the chat is opened again.
              if (event.type !== 'thinking') delete conversationCache[event.conversationId];
              loadHistoryList(currentConversationId);
            }
            return;
          }
          // The server creates a new conversation before the model call and
          // stamps its id on every event. Adopt it on the first event (the
          // initial "thinking" tick) so the chat appears in the sidebar and
          // URL immediately after the message is sent, not after the answer.
          if (event.conversationId && event.conversationId !== currentConversationId) {
            adoptConversation(event.conversationId);
          }
          if (event.type === 'resume') {
            // The server reports the turn's active (unpaused) time so a view
            // that attaches mid-turn shows the same frozen or running clock.
            if (event.elapsedMs != null) {
              setThinkingElapsed(event.elapsedMs);
            } else {
              var resumedAt = event.startedAt ? parseServerDate(event.startedAt) : null;
              if (resumedAt) setThinkingElapsed(Math.max(0, Date.now() - resumedAt.getTime()));
            }
            setAgentPaused(Boolean(event.paused));
            if (event.truncated) {
              var truncatedNote = document.createElement('div');
              truncatedNote.className = 'tool-details-meta';
              truncatedNote.textContent = 'Earlier progress was too large to replay; continuing live from here.';
              timeline.appendChild(truncatedNote);
            }
            return;
          }
          if (event.type === 'paused') {
            setAgentPaused(Boolean(event.paused));
            return;
          }
          if (event.type === 'thinking') {
            currentRound = Number(event.phase) > 0 ? Number(event.phase) : currentRound + 1;
            closeTextBlock();
            closeActiveThought();
            resetLiveContextRound();
            // A steer is injected just before this round's thinking event.
            // Move the rest of the answer below the user's message now.
            if (pendingSteerSplitRow) {
              splitAssistantAt(pendingSteerSplitRow);
              pendingSteerSplitRow = null;
            }
            if (!activeThinking && !activeText) createThinkingBlock();
            setThinkingPhase(event.label || 'Thinking');
            return;
          }
          if (event.type === 'reasoning_delta') {
            appendReasoningDelta(event.delta);
            return;
          }
          if (event.type === 'context') {
            // The provider's usage report for the round that just finished.
            // It is the real prompt size, not an estimate made before the
            // call, so it lands when the API answers rather than when the
            // next round is about to be sent.
            setLiveContextPrompt(event.context);
            return;
          }
          if (event.type === 'steer') {
            // The server has just pushed this message into the prompt of the
            // next model round: it is no longer merely queued.
            var deliveredRow = markSteerDelivered(event);
            if (!deliveredRow && resumeRequest && event.messageId) {
              // A replayed turn has no local steer marker to match; find the
              // saved user row instead so the timeline still splits there.
              deliveredRow = findUserRowById(event.messageId);
              if (deliveredRow) deliveredRow.setAttribute('data-inline-steer', 'true');
            }
            if (deliveredRow) pendingSteerSplitRow = deliveredRow;
            return;
          }
          if (event.type === 'steer_ready') {
            // The whole steer batch is in the prompt. Split once, below the
            // last injected message, so the rest of the answer stays after it.
            if (pendingSteerSplitRow) {
              splitAssistantAt(pendingSteerSplitRow);
              pendingSteerSplitRow = null;
            }
            return;
          }
          if (event.type === 'tool_start') {
            // Prose the model wrote on the way to this call is part of the
            // work, not the answer: move that bubble into the group body as
            // a step, matching how a reloaded chat rebuilds the same turn.
            var proseBlock = activeText;
            closeTextBlock();
            closeActiveThought();
            removeThinkingBlock();
            adoptProseBlock(proseBlock);
            setComposerToolLock(true);
            if (event.name === 'ask_question' && chatInputArea) chatInputArea.classList.add('is-asking');
            setThinkingPhase(TOOL_LABELS[event.name] || event.name);
            var key = String(event.round || 1) + ':' + String(event.index || 0);
            var call = { name: event.name, args: event.args || {} };
            var step = createToolStep(call, true);
            toolSteps[key] = step;
            var startGroup = ensureToolGroup();
            startGroup.querySelector('.tool-group-body').appendChild(step);
            updateToolGroupSummary(startGroup, groupSeconds, true);
            if (followOutput) scrollPageBottom(false);
            return;
          }
          if (event.type === 'tool_done') {
            var doneKey = String(event.round || 1) + ':' + String(event.index || 0);
            var doneStep = toolSteps[doneKey];
            if (!doneStep) {
              var doneGroup = ensureToolGroup();
              doneStep = createToolStep(event, false);
              toolSteps[doneKey] = doneStep;
              doneGroup.querySelector('.tool-group-body').appendChild(doneStep);
            } else {
              finishToolStep(doneStep, event);
            }
            refreshToolGroupRunning();
            addLiveContextTool(event, doneKey);
            // Unlock between tool rounds so the composer stays usable for steering.
            // (The next tool_start will re-apply the running state if needed.)
            setComposerToolLock(false);
            if (followOutput) scrollPageBottom(false);
            return;
          }
          if (event.type === 'token') {
            replyReceived = true;
            // The server streams the new piece as `delta`. Older payloads used
            // `token` for that piece, or `content` for the answer so far.
            var textBlock = ensureTextBlock();
            if (event.content) {
              textBlock.text = event.content;
              streamedAnswer = event.content;
              setLiveContextOutputText(event.content);
            } else {
              var piece = event.delta != null ? event.delta : event.token;
              if (piece) {
                textBlock.text += String(piece);
                streamedAnswer += String(piece);
                addLiveContextOutput(piece);
              }
            }
            textBlock.dirty = true;
            scheduleStreamRender();
            return;
          }
          if (event.type === 'simplified') {
            addSimplifiedLabel(event.seconds, event.actions);
            return;
          }
          if (event.type === 'reply') {
            replyReceived = true;
            stopThinking();
            removeThinkingBlock();
            closeActiveThought();
            noteMessageTime(new Date(), 'assistant');
            setLogoGenerating(logo, false);
            settleLiveContext(requestGeneration);
            var replySession = normalizeSessionUsage(event.sessionUsage, null);
            if (replySession) sessionState = replySession;
            ensureSimplifiedLabels(event.generationTimes);
            assistantMessageId = event.assistantMessageId || null;
            if (assistantMessageId) {
              row.setAttribute('data-assistant-message-id', assistantMessageId);
            }
            if (event.conversationId && event.conversationId !== currentConversationId) {
              currentConversationId = event.conversationId;
              applyConversationTitle(event.conversationId, deriveTitle(sourceLabel));
              loadHistoryList(currentConversationId);
              setLastConversationCookie(currentConversationId);
              updateUrlForConversation(currentConversationId, true);
            }
            if (event.toolCalls && event.toolCalls.length && !Object.keys(toolSteps).length) {
              // The stream dropped the tool events (reconnect): rebuild the
              // collapsed group before the answer instead of after it.
              var fallbackTrace = document.createElement('div');
              fallbackTrace.className = 'tool-trace';
              fallbackTrace.setAttribute('aria-live', 'polite');
              if (activeText && activeText.el.parentNode === timeline) {
                timeline.insertBefore(fallbackTrace, activeText.el);
              } else {
                timeline.appendChild(fallbackTrace);
              }
              activeToolGroup = createToolGroup();
              fallbackTrace.appendChild(activeToolGroup);
              var fallbackBody = activeToolGroup.querySelector('.tool-group-body');
              event.toolCalls.forEach(function (toolCall, index) {
                var fallbackStep = createToolStep(toolCall, false);
                toolSteps['fallback:' + index] = fallbackStep;
                fallbackBody.appendChild(fallbackStep);
              });
              updateToolGroupSummary(activeToolGroup, groupSeconds, false);
            }
            var answer = event.reply || streamedAnswer || "I don't have a response for that.";
            // Follow-up chips arrived inside the answer; the server stripped
            // its >> line and sent the candidates alongside the clean reply.
            setSuggestions(event.suggestions || []);
            renderCompletedReply(answer);
            content.appendChild(makeMeta(answer, formatTime(new Date()), true, row));
            refreshRetry();
            typewriterDone = true;
            maybeShowFollowup();
            return;
          }
          if (event.type === 'question') {
            replyReceived = true;
            stopThinking();
            removeThinkingBlock();
            closeActiveThought();
            settleLiveContext(requestGeneration);
            var questionSession = normalizeSessionUsage(event.sessionUsage, null);
            if (questionSession) sessionState = questionSession;
            noteMessageTime(new Date(), 'assistant');
            if (chatInputArea) chatInputArea.classList.remove('is-asking');
            if (event.assistantMessageId) {
              assistantMessageId = event.assistantMessageId;
              row.setAttribute('data-assistant-message-id', event.assistantMessageId);
            }
            if (event.conversationId && event.conversationId !== currentConversationId) {
              adoptConversation(event.conversationId);
            }
            if (event.toolCalls && event.toolCalls.length && !Object.keys(toolSteps).length) {
              var questionTrace = document.createElement('div');
              questionTrace.className = 'tool-trace';
              questionTrace.setAttribute('aria-live', 'polite');
              if (activeText && activeText.el.parentNode === timeline) {
                timeline.insertBefore(questionTrace, activeText.el);
              } else {
                timeline.appendChild(questionTrace);
              }
              activeToolGroup = createToolGroup();
              questionTrace.appendChild(activeToolGroup);
              var questionBody = activeToolGroup.querySelector('.tool-group-body');
              event.toolCalls.forEach(function (toolCall, index) {
                var questionStep = createToolStep(toolCall, false);
                toolSteps['question:' + index] = questionStep;
                questionBody.appendChild(questionStep);
              });
              updateToolGroupSummary(activeToolGroup, groupSeconds, false);
            }
            var qSummary = event.questions.length > 1
              ? 'I have a few questions before continuing — see below.'
              : 'I have a question before continuing — see below.';
            var questionBlock = ensureTextBlock();
            questionBlock.text = qSummary;
            streamedAnswer = qSummary;
            typewriteText(questionBlock.el, qSummary, function () {
              content.appendChild(makeMeta(qSummary, formatTime(new Date()), false, row));
              refreshRetry();
              typewriterDone = true;
              completeResponse();
            }, function () { return requestGeneration !== viewGeneration; });
            renderQuestionCard(questionDock, event.questions, function (answerText) {
              handleUserMessage(answerText);
            });
            return;
          }
          if (event.type === 'highlight' && requestGeneration === viewGeneration) {
            renderCompletedReply(event.reply);
            return;
          }
          if (event.type === 'done') {
            // The answer is over the moment the stream has delivered it; the
            // title job for a brand-new chat runs quietly behind it.
            settleSteerMarkers();
            closeAnswerOp();
            // The cached copy was read before the reply existed; the next
            // visit should come back to the saved transcript instead.
            if (resumeRequest && event.conversationId) delete conversationCache[event.conversationId];
            if (wasNewConversation && assistantMessageId && event.conversationId) {
              requestTitle({
                conversationId: event.conversationId,
                assistantMessageId: assistantMessageId,
                message: sourceLabel || 'Image',
                requestGeneration: requestGeneration,
              });
            }
            maybeShowFollowup();
            if (!questionDock.classList.contains('is-active')) completeResponse();
            return;
          }
          if (event.type === 'error') {
            settleSteerMarkers();
            var streamError = new Error(event.error || 'request_failed');
            streamError.conversationId = event.conversationId || null;
            streamError.assistantMessageId = event.assistantMessageId || null;
            streamError.activity = event.activity || null;
            throw streamError;
          }
        }

        var requestAttempts = 0;
        function requestReply() {
          requestAttempts++;
          if (resumeRequest) {
            // The live response was already opened by resumeActiveTurn; it
            // replays the turn from its first event and then stays attached.
            return readMessageStream(options.response, handleEvent);
          }
          return fetch('/api/chat/message', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              message: sourceMessage,
              conversationId: currentConversationId,
              retry: retryRequest,
              retryOf: retryOf,
              edit: editRequest,
              clientRequestId: clientRequestId,
              effort: effortLevel,
              images: (options.images && options.images.length) ? options.images : undefined,
            }),
          })
            .then(function (response) {
              if (response.status === 429) return Promise.reject(new Error('rate_limited'));
              if (!response.ok) return response.json().then(function (data) {
                var err = new Error(data.error || 'request_failed');
                err.conversationId = data.conversationId || null;
                err.assistantMessageId = data.assistantMessageId || null;
                err.activity = data.activity || null;
                return Promise.reject(err);
              });
              return readMessageStream(response, handleEvent);
            })
            .catch(function (error) {
              // If the server got far enough to name a conversation, adopt
              // it before reconnecting. The retry then continues that
              // conversation instead of starting another one.
              if (error && error.conversationId) adoptConversation(error.conversationId);
              if (!resumeRequest && !replyReceived && requestAttempts < 2
                  && (!error || error.message !== 'rate_limited')) {
                setThinkingPhase('Reconnecting');
                return new Promise(function (resolve) { setTimeout(resolve, 800); }).then(requestReply);
              }
              throw error;
            });
        }

        requestReply()
          .then(function () {
            if (requestGeneration !== viewGeneration) {
              // The view moved on while this stream was closing; release the
              // row and handler without touching the new view's composer.
              completeResponse();
              return;
            }
            if (!replyReceived) throw new Error('request_failed');
            // A normal stream closed its answer operation on the done event.
            // If the connection ended right after the reply, settle it here
            // rather than leaving the composer stuck in steering mode. A
            // question card owns its own completion after its summary types.
            var asking = questionDock && questionDock.classList.contains('is-active');
            if (!responseSettled && !asking) {
              closeAnswerOp();
              completeResponse();
            }
          })
          .catch(function (error) {
            stopThinking();
            removeThinkingBlock();
            closeActiveThought();
            setLogoGenerating(logo, false);
            closeAnswerOp();
            if (requestGeneration !== viewGeneration) {
              completeResponse();
              return;
            }
            if (replyReceived) {
              completeResponse();
              return;
            }
            if (error && error.conversationId && error.conversationId !== currentConversationId) {
              adoptConversation(error.conversationId);
            }
            if (error && error.assistantMessageId) {
              assistantMessageId = error.assistantMessageId;
              row.setAttribute('data-assistant-message-id', error.assistantMessageId);
            }
            var message = requestFailedMessage(error);
            var errorBlock = ensureTextBlock();
            errorBlock.text = message;
            streamedAnswer = message;
            typewriteText(errorBlock.el, message, function () {
              content.appendChild(makeMeta(message, formatTime(new Date()), false, row));
              refreshRetry();
              completeResponse();
            }, function () { return requestGeneration !== viewGeneration; });
          });
      }

      function steerActiveTurn(text, marker, images) {
        var steerImages = Array.isArray(images) && images.length ? images : null;
        if (!currentConversationId) {
          enqueueMessage(text, marker && marker.row, steerImages);
          if (marker) {
            marker.settled = true;
            setSteerStatus(marker.row, 'queued');
            removeSteerMarker(marker);
          }
          return;
        }
        if (marker) setSteerStatus(marker.row, 'sending');
        fetch('/api/chat/steer', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ conversationId: currentConversationId, message: text, images: steerImages || undefined }),
        })
          .then(function (response) {
            if (response.status === 409) {
              // The turn finished between our check and the request: keep
              // the row, but let the normal send path own it.
              if (marker) {
                marker.settled = true;
                removeSteerMarker(marker);
              }
              if (!isResponding) {
                handleUserMessage(text, { row: marker && marker.row, images: steerImages || undefined });
              } else {
                enqueueMessage(text, marker && marker.row, steerImages);
                setSteerStatus(marker && marker.row, 'queued');
              }
              return null;
            }
            if (!response.ok) return response.json().then(function (data) {
              throw new Error((data && data.error) || 'request_failed');
            });
            return response.json();
          })
          .then(function (data) {
            // The turn can finish between the POST and this response. The
            // "waiting for the next turn" state is the honest one then.
            if (!marker || marker.settled || marker.delivered) return;
            if (!data || !data.messageId) {
              setSteerStatus(marker.row, 'pending');
              return;
            }
            marker.messageId = data.messageId;
            marker.row.setAttribute('data-message-id', data.messageId);
            if (steerDelivered[data.messageId]) {
              marker.delivered = true;
              setSteerStatus(marker.row, 'in-context');
              removeSteerMarker(marker);
            } else {
              setSteerStatus(marker.row, 'pending');
            }
          })
          .catch(function () {
            if (!marker) return;
            if (marker.settled) {
              // The turn ended before the request failed, so this message
              // never reached the server even though the turn is over.
              setSteerStatus(marker.row, 'failed');
              return;
            }
            removeSteerMarker(marker);
            // A local queue entry is clearer than a bubble that will never
            // reach the model, and the row is reused when it is sent.
            if (isResponding) {
              setSteerStatus(marker.row, 'queued');
              enqueueMessage(text, marker.row, steerImages);
            } else {
              setSteerStatus(marker.row, 'failed');
            }
          });
      }

      function handleUserMessage(value, options) {
        options = options || {};
        // A send dismisses an inline edit the same way changing the subject
        // would: the draft was never committed, so the old prompt stays.
        if (activeMessageEditor) closeMessageEditor();
        // Writing in a chat moves it to the top of the history list.
        promoteHistoryItem(currentConversationId);
        var outgoingImages = Array.isArray(options.images) ? options.images.filter(function (image) {
          return image && typeof image.dataUrl === 'string' && image.dataUrl;
        }) : [];
        if (isResponding) {
          // Steer the running turn: show the message now and inject it into
          // the model context on the next round/tool step.
          var sentAtNow = new Date();
          noteMessageTime(sentAtNow, 'user');
          var steerRow = addBubble(value, 'user', sentAtNow, outgoingImages);
          steerRow.setAttribute('data-inline-steer', 'true');
          // Cut the live assistant timeline now, so everything the model
          // writes after this point appears below the user's message.
          if (activeAssistantSplit) activeAssistantSplit(steerRow);
          var marker = { row: steerRow, content: value, messageId: null, delivered: false, settled: false };
          steerMarkers.push(marker);
          setSteerStatus(steerRow, 'sending');
          refreshEdit();
          closeComposerSuggestions({ focusInput: false });
          input.value = '';
          autosizeInput();
          scrollPageBottom(false);
          updateScrollBtn();
          hideFollowup();
          setSuggestions([]);
          steerActiveTurn(value, marker, outgoingImages);
          return;
        }
        isResponding = true;
        // Sending does not arm the follow: the reply is written where the
        // user left the view, and the scroll-to-bottom pill is there if
        // they want to ride along with it.
        followOutput = false;
        if (currentConversationId) delete conversationCache[currentConversationId];
        var sentAt = new Date();
        noteMessageTime(sentAt, 'user');
        var row = options.row && options.row.isConnected
          ? options.row
          : addBubble(value, 'user', sentAt, outgoingImages);
        // A row that was waiting in the local queue is being sent for real
        // now: the steering status no longer applies to it.
        var staleStatus = row.querySelector('.msg-steer-status');
        if (staleStatus) staleStatus.remove();
        row.removeAttribute('data-steer-state');
        row.removeAttribute('data-inline-steer');
        refreshEdit();
        closeComposerSuggestions({ focusInput: false });
        input.value = '';
        autosizeInput();
        scrollPageBottom(false);
        updateScrollBtn();
        hideFollowup();
        setSuggestions([]);
        questionDock.classList.remove('is-active');
        questionDock.innerHTML = '';
        if (chatInputArea) chatInputArea.classList.remove('is-asking');
        sendBotReply(value, outgoingImages.length ? { images: outgoingImages } : undefined);
      }

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        // A live suggestion command takes the send so command names typed
        // into the composer are resolved before ordinary chat submission.
        if (suggestionState.open) {
          if (suggestionState.items.length) {
            selectSuggestionCommand(suggestionState.activeIndex);
            return;
          }
          closeComposerSuggestions({ focusInput: false });
        }
        var value = input.value.trim();
        var images = pendingImages.slice();
        if (!value && !images.length) return;
        clearPromptTemplateInput();
        if (images.length) takePendingImages();
        closeComposerSuggestions({ focusInput: false });
        handleUserMessage(value, images.length ? { images: images } : undefined);
      });

      var settingsOverlay = document.getElementById('settings-modal-overlay');
      var settingsCloseBtn = document.getElementById('settings-modal-close');
      // Settings is a view of the chat column, not a page-wide dialog: the
      // sidebar, its history and the account row stay visible and usable.
      if (chatMain && settingsOverlay && settingsOverlay.parentElement !== chatMain) {
        chatMain.appendChild(settingsOverlay);
      }
      var settingsUsernameEl = document.getElementById('settings-username');
      /* Scoped to [data-theme-option], NOT .theme-choice: the Style picker
         below reuses the same .theme-choice class, and a class-based query
         swept the Classic/Minimal buttons into this NodeList. setTheme()
         then cleared their aria-pressed on every theme change, and a click
         on one of them called setTheme(null), which wrote data-theme="null"
         and knocked the page onto the :root light palette. Theme and Style
         are independent controls and must never share a NodeList. */
      var themeChoices = document.querySelectorAll('[data-theme-option]');
      var settingsLogoutBtn = document.getElementById('settings-logout');
      var settingsDeleteAllBtn = document.getElementById('settings-delete-all-chats');
      if (settingsDeleteAllBtn) settingsDeleteAllBtn.addEventListener('click', deleteAllConversations);
      var settingsDeleteAccountBtn = document.getElementById('settings-delete-account');
      if (settingsDeleteAccountBtn) settingsDeleteAccountBtn.addEventListener('click', deleteAccount);
      var settingsResetIdentityBtn = document.getElementById('settings-reset-identity');
      var settingsIdentityStatus = document.getElementById('settings-identity-status');
      if (settingsResetIdentityBtn) settingsResetIdentityBtn.addEventListener('click', resetPersonality);

      // Appearance controls
      var USER_OUTLINE_STYLE_KEY = 'initium-user-outline-style';
      var USER_OUTLINE_COLOR_KEY = 'initium-user-outline-color';

      var styleChoices = Array.prototype.slice.call(
        document.querySelectorAll('[data-style-option]'));
      var selectedStyle = 'classic';

      /* Style is now a two-option package: Classic (dashed outline) or
         Minimal (no outline). Anything previously stored that is not
         'minimal' - including the old solid/double/groove styles - resolves
         to Classic, so no migration step is needed.
         The colour key is still honoured so a colour a user picked before
         the picker was removed keeps working; it is just no longer editable.
         When nothing is stored we write nothing at all, which lets the
         theme-derived --user-bubble-border-color token apply instead of an
         inline style permanently overriding it. */
      function applyAppearanceSettings() {
        var stored = window.initiumGetPreferenceCookie(USER_OUTLINE_STYLE_KEY);
        if (stored === null) stored = localStorage.getItem(USER_OUTLINE_STYLE_KEY);
        selectedStyle = stored === 'minimal' ? 'minimal' : 'classic';
        window.initiumSetPreferenceCookie(USER_OUTLINE_STYLE_KEY, selectedStyle);

        var isMinimal = selectedStyle === 'minimal';

        document.documentElement.style.setProperty(
          '--user-bubble-border-style',
          isMinimal ? 'none' : 'dashed');
        document.documentElement.style.setProperty(
          '--user-bubble-border-width',
          isMinimal ? '0px' : '1.5px');
        /* Exact parity. Classic's frame per side is padding + border =
           10 + 1.5 = 11.5px block and 14 + 1.5 = 15.5px inline. Minimal has
           no border, so its padding is set to that full frame and the two
           bubbles measure identical. Text box untouched; padding grows
           outward so wrapping never changes. */
        document.documentElement.style.setProperty(
          '--user-bubble-pad-block',
          isMinimal ? '11.5px' : '10px');
        document.documentElement.style.setProperty(
          '--user-bubble-pad-inline',
          isMinimal ? '15.5px' : '14px');

        var storedColor = window.initiumGetPreferenceCookie(USER_OUTLINE_COLOR_KEY);
        if (storedColor === null) {
          storedColor = localStorage.getItem(USER_OUTLINE_COLOR_KEY);
          if (storedColor) window.initiumSetPreferenceCookie(USER_OUTLINE_COLOR_KEY, storedColor);
        }
        if (storedColor) {
          document.documentElement.style.setProperty(
            '--user-bubble-border-color', storedColor);
        } else {
          document.documentElement.style.removeProperty(
            '--user-bubble-border-color');
        }

        styleChoices.forEach(function (choice) {
          choice.setAttribute('aria-pressed',
            choice.getAttribute('data-style-option') === selectedStyle ? 'true' : 'false');
        });
      }

      styleChoices.forEach(function (choice) {
        choice.addEventListener('click', function () {
          selectedStyle = choice.getAttribute('data-style-option');
          window.initiumSetPreferenceCookie(USER_OUTLINE_STYLE_KEY, selectedStyle);
          applyAppearanceSettings();
        });
      });

      applyAppearanceSettings();

      // Layout and accessibility preferences live on the document element so
      // the stylesheet reacts immediately; localStorage mirrors them for the
      // pre-paint script in theme-init.js.
      var LAYOUT_WIDTH_KEY = 'initium-chat-width';
      var DENSITY_KEY = 'initium-message-density';
      var REDUCE_MOTION_KEY = 'initium-reduce-motion';
      var layoutWidthChoices = Array.prototype.slice.call(document.querySelectorAll('[data-layout-width]'));
      var densityChoices = Array.prototype.slice.call(document.querySelectorAll('[data-layout-density]'));
      var reduceMotionToggle = document.getElementById('settings-reduce-motion');

      function storeLayoutPreference(key, value) {
        try { localStorage.setItem(key, value); } catch (error) { /* best effort */ }
      }

      function applyLayoutWidth(value) {
        var next = value === 'wide' ? 'wide' : 'standard';
        document.documentElement.setAttribute('data-chat-width', next);
        layoutWidthChoices.forEach(function (choice) {
          choice.setAttribute('aria-pressed', choice.getAttribute('data-layout-width') === next ? 'true' : 'false');
        });
        return next;
      }

      function applyDensity(value) {
        var next = value === 'compact' ? 'compact' : 'comfortable';
        document.documentElement.setAttribute('data-density', next);
        densityChoices.forEach(function (choice) {
          choice.setAttribute('aria-pressed', choice.getAttribute('data-layout-density') === next ? 'true' : 'false');
        });
        return next;
      }

      function applyReduceMotion(value) {
        var next = value === true || value === 'true';
        document.documentElement.setAttribute('data-reduce-motion', next ? 'true' : 'false');
        if (reduceMotionToggle) {
          reduceMotionToggle.setAttribute('aria-checked', next ? 'true' : 'false');
          reduceMotionToggle.setAttribute('aria-label', translate('settings.reduceMotion'));
        }
        return next ? 'true' : 'false';
      }

      applyLayoutWidth(document.documentElement.getAttribute('data-chat-width') || 'standard');
      applyDensity(document.documentElement.getAttribute('data-density') || 'comfortable');
      applyReduceMotion(document.documentElement.getAttribute('data-reduce-motion') || 'false');

      layoutWidthChoices.forEach(function (choice) {
        choice.addEventListener('click', function () {
          var value = applyLayoutWidth(choice.getAttribute('data-layout-width'));
          storeLayoutPreference(LAYOUT_WIDTH_KEY, value);
        });
      });
      densityChoices.forEach(function (choice) {
        choice.addEventListener('click', function () {
          var value = applyDensity(choice.getAttribute('data-layout-density'));
          storeLayoutPreference(DENSITY_KEY, value);
        });
      });
      if (reduceMotionToggle) {
        reduceMotionToggle.addEventListener('click', function () {
          var current = document.documentElement.getAttribute('data-reduce-motion') === 'true';
          var value = applyReduceMotion(!current);
          storeLayoutPreference(REDUCE_MOTION_KEY, value);
        });
      }

var accountToggleBtn = document.getElementById('account-toggle');
        var accountAvatar = document.getElementById('account-avatar');
      var settingsAvatarEl = document.getElementById('settings-avatar');
      var settingsAccountTypeEl = document.getElementById('settings-account-type');
      /* The footer's account card: the name and the account type beside the
         pfp, mirroring the settings identity block. */
      var accountNameEl = document.getElementById('account-name');
      var accountTypeEl = document.getElementById('account-type');
      var profileImageInput = document.getElementById('profile-image-input');
      var profileImageUpload = document.getElementById('profile-image-upload');
      var profileImageRemove = document.getElementById('profile-image-remove');
      var profileImageStatus = document.getElementById('profile-image-status');
      var accountName = '';
      var accountProfileImage = null;
      var accountProfileImageHistory = [];

      function setAvatarImage(element, image, fallback) {
        if (!element) return;
        element.textContent = image ? '' : fallback;
        element.style.backgroundImage = image ? 'url("' + image + '")' : '';
      }
      function applyProfileImage(image) {
        accountProfileImage = image || null;
        var initials = accountName ? accountName.trim().split(/[._-]+/).filter(Boolean).map(function (part) { return part.charAt(0); }).join('').slice(0, 2).toUpperCase() : '?';
        setAvatarImage(accountAvatar, accountProfileImage, initials || '?');
        setAvatarImage(settingsAvatarEl, accountProfileImage, initials || '?');
        if (profileImageRemove) profileImageRemove.disabled = !accountProfileImage;
      }

      function applyAccountName(username) {
        if (!username) return;
        accountName = username;
        var initials = username.trim().split(/[._-]+/).filter(Boolean).map(function (part) { return part.charAt(0); }).join('').slice(0, 2).toUpperCase();
        if (accountAvatar) accountAvatar.textContent = initials || username.charAt(0).toUpperCase();
        if (accountToggleBtn) {
          accountToggleBtn.title = 'Settings for ' + username;
          accountToggleBtn.setAttribute('data-tooltip', accountToggleBtn.title);
        }
        if (settingsUsernameEl) settingsUsernameEl.textContent = username;
        if (accountNameEl) accountNameEl.textContent = username;
        if (!accountProfileImage && settingsAvatarEl) settingsAvatarEl.textContent = initials || username.charAt(0).toUpperCase();
        applyProfileImage(accountProfileImage);
      }

      function applyAccountFallback() {
        if (accountAvatar) accountAvatar.textContent = '?';
        if (accountToggleBtn) {
          accountToggleBtn.title = 'Settings';
          accountToggleBtn.setAttribute('data-tooltip', accountToggleBtn.title);
        }
        if (settingsUsernameEl) settingsUsernameEl.textContent = translate('sidebar.account');
        if (accountNameEl) accountNameEl.textContent = translate('sidebar.account');
        if (accountTypeEl) accountTypeEl.textContent = translate('account.standard');
        if (settingsAvatarEl) settingsAvatarEl.textContent = '?';
        applyProfileImage(null);
      }

      var accountRequest = fetch('/api/auth/me')
        .then(function (response) { return response.ok ? response.json() : null; })
        .then(function (user) {
          if (user && user.username) {
            accountType = user.accountType === 'Premium ultra' ? 'Premium ultra' : 'Standard basic';
            var accountTypeLabel = accountType === 'Premium ultra' ? translate('account.premiumUltra') : translate('account.standard');
            if (settingsAccountTypeEl) settingsAccountTypeEl.textContent = accountTypeLabel;
            if (accountTypeEl) accountTypeEl.textContent = accountTypeLabel;
            if (accountType !== 'Premium ultra' && computerMode === 'cloud') {
              computerMode = 'none';
              localStorage.setItem('initium-computer-mode', 'none');
              refreshComputerPicker();
            }
            accountProfileImage = user.profileImage || null;
            applyAccountName(user.username);
          }
          else applyAccountFallback();
        })
        .catch(function (error) {
          applyAccountFallback();
          console.error('Failed to load account identity:', error);
        });

      var cropOverlay = document.getElementById('profile-crop-overlay');
      var cropCanvas = document.getElementById('profile-crop-canvas');
      var cropContext = cropCanvas && cropCanvas.getContext('2d');
      var cropDragArea = document.getElementById('profile-crop-drag-area');
      var cropZoom = document.getElementById('profile-crop-zoom');
      var cropSaveBtn = document.getElementById('profile-crop-save');
      var cropEmpty = document.getElementById('profile-crop-empty');
      var cropUpload = document.getElementById('profile-crop-upload');
      var cropChoose = document.getElementById('profile-crop-choose');
      var cropTitle = document.getElementById('profile-crop-title');
      var cropDesc = document.getElementById('profile-crop-desc');
      var cropHint = document.getElementById('profile-crop-hint');
      var cropStatus = document.getElementById('profile-crop-status');
      var cropHistory = document.getElementById('profile-crop-history');
      var cropHistoryList = document.getElementById('profile-crop-history-list');
      var cropImage = null;
      var cropObjectUrl = null;
      var cropSourceDataUrl = null;
      var cropSourceHistoryItem = null;
      var cropZoomValue = 1;
      var cropRotation = 0;
      var cropOffsetX = 0;
      var cropOffsetY = 0;
      var cropPointer = null;
      var cropOpen = false;
      var cropLoadToken = 0;

      function setCropStatus(message) {
        if (cropStatus) cropStatus.textContent = message || '';
        if (profileImageStatus) profileImageStatus.textContent = message || '';
      }

      function drawProfileCrop() {
        if (!cropContext || !cropImage) return;
        var canvasSize = cropCanvas.width;
        var quarterTurn = Math.abs(cropRotation % 180) === 90;
        var rotatedWidth = quarterTurn ? cropImage.naturalHeight : cropImage.naturalWidth;
        var rotatedHeight = quarterTurn ? cropImage.naturalWidth : cropImage.naturalHeight;
        var scale = Math.max(canvasSize / rotatedWidth, canvasSize / rotatedHeight) * cropZoomValue;
        var drawWidth = cropImage.naturalWidth * scale;
        var drawHeight = cropImage.naturalHeight * scale;
        var boundWidth = quarterTurn ? drawHeight : drawWidth;
        var boundHeight = quarterTurn ? drawWidth : drawHeight;
        // When zoomed out below the circle, one or both bounds can be smaller
        // than the canvas; keep the image centred on that axis instead of
        // clamping it to a positive edge.
        var maxOffsetX = Math.max(0, (boundWidth - canvasSize) / 2);
        var maxOffsetY = Math.max(0, (boundHeight - canvasSize) / 2);
        cropOffsetX = Math.max(-maxOffsetX, Math.min(maxOffsetX, cropOffsetX));
        cropOffsetY = Math.max(-maxOffsetY, Math.min(maxOffsetY, cropOffsetY));

        cropContext.clearRect(0, 0, canvasSize, canvasSize);
        cropContext.save();
        cropContext.translate(canvasSize / 2 + cropOffsetX, canvasSize / 2 + cropOffsetY);
        cropContext.rotate(cropRotation * Math.PI / 180);
        cropContext.drawImage(cropImage, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
        cropContext.restore();
      }

      function resetCropControls() {
        cropZoomValue = 1;
        cropRotation = 0;
        cropOffsetX = 0;
        cropOffsetY = 0;
        if (cropZoom) cropZoom.value = '1';
      }

      function showCropEmpty() {
        cropImage = null;
        if (cropContext) cropContext.clearRect(0, 0, cropCanvas.width, cropCanvas.height);
        if (cropEmpty) cropEmpty.hidden = false;
        if (cropSaveBtn) cropSaveBtn.disabled = true;
        if (cropTitle) cropTitle.textContent = translate('settings.photoTitle');
        if (cropDesc) cropDesc.textContent = translate('settings.photoDesc');
        if (cropHint) cropHint.hidden = true;
        cropDragArea.classList.remove('has-image');
      }

      function loadCropSource(source, options) {
        options = options || {};
        if (cropObjectUrl) {
          URL.revokeObjectURL(cropObjectUrl);
          cropObjectUrl = null;
        }
        if (options.objectUrl) cropObjectUrl = options.objectUrl;
        cropSourceDataUrl = /^data:image\/(?:png|jpeg|webp);base64,/.test(source) ? source : null;
        cropSourceHistoryItem = options.historyItem || null;
        cropImage = null;
        if (cropEmpty) cropEmpty.hidden = true;
        if (cropSaveBtn) cropSaveBtn.disabled = true;
        if (cropTitle) cropTitle.textContent = translate(options.isCurrent ? 'settings.photoTitle' : 'identity.cropTitle');
        if (cropDesc) cropDesc.textContent = translate(options.isCurrent ? 'settings.photoDesc' : 'identity.cropDesc');
        if (cropHint) cropHint.hidden = false;
        setCropStatus('');
        var loadToken = ++cropLoadToken;
        var image = new Image();
        image.onload = function () {
          if (loadToken !== cropLoadToken) return;
          cropImage = image;
          resetCropControls();
          if (cropEmpty) cropEmpty.hidden = true;
          cropDragArea.classList.add('has-image');
          if (cropSaveBtn) cropSaveBtn.disabled = false;
          drawProfileCrop();
          if (cropSaveBtn) cropSaveBtn.focus();
        };
        image.onerror = function () {
          if (loadToken !== cropLoadToken) return;
          if (cropObjectUrl) {
            URL.revokeObjectURL(cropObjectUrl);
            cropObjectUrl = null;
          }
          showCropEmpty();
          setCropStatus(translate('identity.photoOpenError'));
        };
        image.src = source;
      }

      function clearCropHistorySelection() {
        if (!cropHistoryList) return;
        cropHistoryList.querySelectorAll('.profile-crop-history-item.is-selected').forEach(function (item) {
          item.classList.remove('is-selected');
        });
      }

      function renderProfileImageHistory() {
        if (!cropHistory || !cropHistoryList) return;
        cropHistoryList.innerHTML = '';
        var items = Array.isArray(accountProfileImageHistory)
          ? accountProfileImageHistory.filter(Boolean).slice(0, 5)
          : [];
        cropHistory.hidden = items.length === 0;
        items.forEach(function (image) {
          var button = document.createElement('button');
          button.type = 'button';
          button.className = 'profile-crop-history-item';
          button.style.backgroundImage = 'url("' + image + '")';
          var label = translate('identity.photoHistoryUse');
          button.setAttribute('aria-label', label);
          button.title = label;
          button.addEventListener('click', function () {
            clearCropHistorySelection();
            button.classList.add('is-selected');
            loadCropSource(image, { isCurrent: false, historyItem: image });
          });
          cropHistoryList.appendChild(button);
        });
      }

      function loadProfileImageHistory() {
        return fetch('/api/auth/profile-image/history', { cache: 'no-store' })
          .then(function (response) { return response.ok ? response.json() : null; })
          .then(function (data) {
            accountProfileImageHistory = data && Array.isArray(data.profileImageHistory)
              ? data.profileImageHistory.slice(0, 5)
              : [];
            renderProfileImageHistory();
          })
          .catch(function () {
            accountProfileImageHistory = [];
            renderProfileImageHistory();
          });
      }

      function hideProfileCrop() {
        cropOpen = false;
        if (cropOverlay) {
          cropOverlay.classList.remove('is-visible');
          cropOverlay.hidden = true;
        }
        cropImage = null;
        cropPointer = null;
        cropSourceDataUrl = null;
        cropSourceHistoryItem = null;
        if (cropObjectUrl) URL.revokeObjectURL(cropObjectUrl);
        cropObjectUrl = null;
        if (cropSaveBtn) cropSaveBtn.disabled = true;
        clearCropHistorySelection();
        setCropStatus('');
      }

      function closeProfileCrop() {
        if (cropOpen) closeOverlayLayer('profile-crop');
        else hideProfileCrop();
      }

      function openProfileCropEditor() {
        if (!cropOverlay) return;
        cropOverlay.hidden = false;
        cropOverlay.classList.add('is-visible');
        if (!cropOpen) {
          cropOpen = true;
          openOverlayLayer({ id: 'profile-crop', z: 720, close: hideProfileCrop });
        }
        clearCropHistorySelection();
        renderProfileImageHistory();
        loadProfileImageHistory();
        if (accountProfileImage) {
          loadCropSource(accountProfileImage, { isCurrent: true });
        } else {
          showCropEmpty();
          if (cropChoose) cropChoose.focus();
        }
      }

      function openProfileCrop(file) {
        if (!file || !/^image\/(png|jpeg|webp)$/.test(file.type)) {
          setCropStatus(translate('identity.photoTypes'));
          return;
        }
        if (file.size > 8 * 1024 * 1024) {
          setCropStatus(translate('identity.photoTooLarge'));
          return;
        }
        openProfileCropEditor();
        clearCropHistorySelection();
        var objectUrl = URL.createObjectURL(file);
        loadCropSource(objectUrl, { isCurrent: false, objectUrl: objectUrl });
      }

      if (cropZoom) cropZoom.addEventListener('input', function () {
        cropZoomValue = Number(cropZoom.value) || 1;
        drawProfileCrop();
      });
      document.getElementById('profile-crop-rotate-left').addEventListener('click', function () { cropRotation = (cropRotation + 270) % 360; drawProfileCrop(); });
      document.getElementById('profile-crop-rotate-right').addEventListener('click', function () { cropRotation = (cropRotation + 90) % 360; drawProfileCrop(); });
      cropDragArea.addEventListener('pointerdown', function (event) {
        if (!cropImage) return;
        cropPointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
        cropDragArea.classList.add('is-dragging');
        cropDragArea.setPointerCapture(event.pointerId);
      });
      cropDragArea.addEventListener('pointermove', function (event) {
        if (!cropPointer || cropPointer.id !== event.pointerId) return;
        var rect = cropDragArea.getBoundingClientRect();
        cropOffsetX += (event.clientX - cropPointer.x) * (cropCanvas.width / rect.width);
        cropOffsetY += (event.clientY - cropPointer.y) * (cropCanvas.height / rect.height);
        cropPointer.x = event.clientX;
        cropPointer.y = event.clientY;
        drawProfileCrop();
      });
      function stopCropDrag(event) {
        if (!cropPointer || (event && cropPointer.id !== event.pointerId)) return;
        cropPointer = null;
        cropDragArea.classList.remove('is-dragging');
      }
      cropDragArea.addEventListener('pointerup', stopCropDrag);
      cropDragArea.addEventListener('pointercancel', stopCropDrag);
      document.getElementById('profile-crop-close').addEventListener('click', closeProfileCrop);
      document.getElementById('profile-crop-discard').addEventListener('click', closeProfileCrop);
      cropOverlay.addEventListener('click', function (event) { if (event.target === cropOverlay) closeProfileCrop(); });
      document.addEventListener('keydown', function (event) {
        if (event.key === 'Escape' && cropOpen && isTopOverlayLayer('profile-crop')) closeProfileCrop();
      });
      document.getElementById('profile-crop-save').addEventListener('click', function () {
        if (!cropCanvas || !cropImage) return;
        cropSaveBtn.disabled = true;
        var pristine = cropZoomValue === 1 && cropRotation === 0 && cropOffsetX === 0 && cropOffsetY === 0;
        var image = pristine && cropSourceDataUrl ? cropSourceDataUrl : cropCanvas.toDataURL('image/jpeg', 0.88);
        saveProfileImage(image, cropSourceHistoryItem)
          .then(function () {
            closeProfileCrop();
            if (profileImageStatus) profileImageStatus.textContent = translate('identity.photoSaved');
          })
          .catch(function () { cropSaveBtn.disabled = false; });
      });
      function saveProfileImage(image, sourceHistoryItem) {
        setCropStatus(translate('identity.saving'));
        var payload = { profileImage: image };
        if (sourceHistoryItem) payload.historyItem = sourceHistoryItem;
        return fetch('/api/auth/profile-image', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).then(function (response) {
          if (!response.ok) return response.json().then(function (data) { throw new Error(data.error || translate('identity.photoSaveError')); });
          return response.json();
        }).then(function (data) {
          var previousImage = accountProfileImage;
          if (data.profileImage !== previousImage) {
            var nextHistory = accountProfileImageHistory.filter(function (item) {
              return item && item !== data.profileImage && item !== previousImage && item !== sourceHistoryItem;
            });
            if (previousImage) nextHistory.unshift(previousImage);
            accountProfileImageHistory = nextHistory.slice(0, 5);
          }
          applyProfileImage(data.profileImage);
          setCropStatus(data.profileImage ? translate('identity.photoSaved') : translate('identity.photoRemoved'));
        }).catch(function (error) {
          setCropStatus(error.message || translate('identity.photoSaveError'));
          throw error;
        });
      }
      function chooseProfilePhoto() {
        if (profileImageInput) profileImageInput.click();
      }
      if (profileImageUpload) profileImageUpload.addEventListener('click', openProfileCropEditor);
      if (cropChoose) cropChoose.addEventListener('click', chooseProfilePhoto);
      if (cropUpload) cropUpload.addEventListener('click', chooseProfilePhoto);
      if (cropEmpty) cropEmpty.addEventListener('click', chooseProfilePhoto);
      cropCanvas.addEventListener('dblclick', chooseProfilePhoto);
      if (profileImageInput) profileImageInput.addEventListener('change', function () {
        var file = profileImageInput.files && profileImageInput.files[0];
        if (file) openProfileCrop(file);
        profileImageInput.value = '';
      });
      if (profileImageRemove) profileImageRemove.addEventListener('click', function () {
        if (!accountProfileImage) return;
        saveProfileImage(null)
          .then(function () {
            if (cropOpen) closeProfileCrop();
            if (profileImageStatus) profileImageStatus.textContent = translate('identity.photoRemoved');
          })
          .catch(function () {});
      });

      /* Settings is one dialog with a category list (General, Appearance,
         Usage, Service status, Account). The only reason to touch history
         here is the Android hardware Back button: it fires popstate, and
         without a pushed entry it would navigate the whole page away instead
         of just closing the dialog. The dialog is an overlay layer, so the
         shared stack owns that entry: the Back gesture closes the top layer,
         and a tap around the panel is swallowed by the shield instead of
         reaching the chat underneath. */
      var settingsOpen = false;

      function hideSettings() {
        settingsOpen = false;
        settingsOverlay.classList.remove('is-visible');
        if (chatMain) chatMain.classList.remove('is-settings-open');
      }

      function openSettings() {
        if (accountName) applyAccountName(accountName);
        else accountRequest.then(function () { if (accountName) applyAccountName(accountName); });
        if (contextMenuOpen) setContextMenuOpen(false);
        if (typeof setActionPanelOpen === 'function') setActionPanelOpen(false);
        if (typeof setModelPickerOpen === 'function') setModelPickerOpen(false);
        if (typeof closeComposerSuggestions === 'function') closeComposerSuggestions({ focusInput: false });
        if (typeof setEffortPickerOpen === 'function') setEffortPickerOpen(false);
        if (chatMain) chatMain.classList.add('is-settings-open');
        settingsOverlay.classList.add('is-visible');
        if (settingsCloseBtn) settingsCloseBtn.focus();
        if (typeof refreshModelSettings === 'function') refreshModelSettings(false);
        if (typeof refreshUsageStats === 'function') refreshUsageStats();
        if (typeof refreshStorageStats === 'function') refreshStorageStats();
        if (!settingsOpen) {
          settingsOpen = true;
          openOverlayLayer({
            id: 'settings',
            z: 600,
            close: hideSettings
          });
        }
      }

      function closeSettings() {
        if (settingsOpen) {
          closeOverlayLayer('settings');
        } else {
          hideSettings();
        }
      }

      if (settingsOverlay) {
        if (accountToggleBtn) accountToggleBtn.addEventListener('click', function () {
          if (settingsOpen) closeSettings();
          else openSettings();
        });
        if (settingsCloseBtn) settingsCloseBtn.addEventListener('click', closeSettings);
        settingsOverlay.addEventListener('click', function (event) {
          if (event.target === settingsOverlay) closeSettings();
        });
        document.addEventListener('keydown', function (event) {
          if (event.key === 'Escape' && settingsOverlay.classList.contains('is-visible')) closeSettings();
        });
      }

      var settingsCategoryButtons = Array.prototype.slice.call(document.querySelectorAll('[data-settings-target]'));
      var settingsSections = Array.prototype.slice.call(document.querySelectorAll('[data-settings-section]'));
      var settingsRelatedButtons = Array.prototype.slice.call(document.querySelectorAll('[data-settings-related]'));
      var settingsRelatedPages = Array.prototype.slice.call(document.querySelectorAll('[data-settings-related-for]'));
      var settingsSearch = document.getElementById('settings-search');
      var settingsModal = settingsOverlay ? settingsOverlay.querySelector('.settings-modal') : null;
      var activeSettingsCategory = 'general';
      var settingsHighlightDelay = 0;
      var settingsHighlightTimer = 0;

      function showSettingsCategory(category) {
        activeSettingsCategory = category;
        settingsCategoryButtons.forEach(function (button) {
          var active = button.getAttribute('data-settings-target') === category;
          button.classList.toggle('is-active', active);
          button.hidden = false;
        });
        settingsSections.forEach(function (section) {
          section.hidden = section.getAttribute('data-settings-section') !== category;
        });
        settingsRelatedPages.forEach(function (page) {
          page.hidden = page.getAttribute('data-settings-related-for') !== category;
        });
      }

      function settingsSectionFor(category) {
        for (var i = 0; i < settingsSections.length; i++) {
          if (settingsSections[i].getAttribute('data-settings-section') === category) {
            return settingsSections[i];
          }
        }
        return null;
      }

      function activateSettingsCategory(category) {
        if (settingsSearch) settingsSearch.value = '';
        showSettingsCategory(category);
        if (category === 'models') refreshModelSettings(false);
        if (category === 'usage') refreshUsageStats();
        if (category === 'storage') refreshStorageStats();
        if (category === 'status') refreshServiceStatus();
      }

      settingsCategoryButtons.forEach(function (button) {
        button.addEventListener('click', function () {
          var category = button.getAttribute('data-settings-target');
          activateSettingsCategory(category);
        });
      });

      /* ---------- Related pages ----------
         The links at the bottom of a category are a second way through the
         same collection. The sidebar keeps focus where it is; these links
         move the reader to the destination page, so the page is scrolled
         under the sticky header and its surface pulses briefly to show where
         the navigation landed. */
      function prefersReducedMotion() {
        return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      }

      function focusSettingsSectionHeading(section) {
        var heading = section && section.querySelector('.settings-section-title');
        if (!heading) return;
        if (!heading.hasAttribute('tabindex')) heading.setAttribute('tabindex', '-1');
        try {
          heading.focus({ preventScroll: true });
        } catch (error) {
          heading.focus();
        }
      }

      function scrollSettingsSectionToTop(section) {
        if (!settingsModal || !section) return;
        var head = settingsModal.querySelector('.settings-modal-head');
        var headOffset = (head ? head.offsetHeight : 0) + 16;
        var delta = section.getBoundingClientRect().top - settingsModal.getBoundingClientRect().top;
        var top = Math.max(0, settingsModal.scrollTop + delta - headOffset);
        if (typeof settingsModal.scrollTo === 'function') {
          settingsModal.scrollTo({
            top: top,
            behavior: prefersReducedMotion() ? 'auto' : 'smooth'
          });
        } else {
          settingsModal.scrollTop = top;
        }
      }

      function clearSettingsHighlight() {
        if (settingsHighlightDelay) {
          window.clearTimeout(settingsHighlightDelay);
          settingsHighlightDelay = 0;
        }
        if (settingsHighlightTimer) {
          window.clearTimeout(settingsHighlightTimer);
          settingsHighlightTimer = 0;
        }
        settingsSections.forEach(function (section) {
          section.classList.remove('is-related-highlight');
        });
      }

      function pulseSettingsSection(section) {
        if (!section) return;
        section.classList.remove('is-related-highlight');
        // Force a style flush so a second visit restarts the animation.
        void section.offsetWidth;
        section.classList.add('is-related-highlight');
        settingsHighlightTimer = window.setTimeout(function () {
          section.classList.remove('is-related-highlight');
          settingsHighlightTimer = 0;
        }, 1600);
      }

      function openRelatedSettingsCategory(category) {
        activateSettingsCategory(category);
        var section = settingsSectionFor(category);
        if (!section) return;
        clearSettingsHighlight();
        focusSettingsSectionHeading(section);
        scrollSettingsSectionToTop(section);
        if (prefersReducedMotion()) {
          pulseSettingsSection(section);
          return;
        }
        // Let the smooth scroll cover most of the distance before the wash
        // starts, so the pulse lands as the page settles.
        settingsHighlightDelay = window.setTimeout(function () {
          settingsHighlightDelay = 0;
          pulseSettingsSection(section);
        }, 380);
      }

      settingsRelatedButtons.forEach(function (button) {
        button.addEventListener('click', function () {
          var category = button.getAttribute('data-settings-related');
          if (category) openRelatedSettingsCategory(category);
        });
      });

      /* ---------- Per-job model settings ----------
         The server owns the API keys; this panel only chooses which configured
         provider/model each job uses. Two jobs exist: the answer model and the
         smaller title model. */
      var modelSettingsSaveBtn = document.getElementById('model-settings-save');
      var modelSettingsStatus = document.getElementById('model-settings-status');
      var modelSettingsState = null;
      var modelSettingsLoaded = false;
      var modelSettingsLoading = false;

      function modelProviderLabel(provider) {
        if (!provider) return '';
        if (provider.id === 'opencode') return translate('models.openCode');
        if (provider.id === 'openrouter') return translate('models.openRouter');
        return provider.label || provider.id;
      }

      function modelProviderById(id) {
        var providers = (modelSettingsState && modelSettingsState.providers) || [];
        for (var i = 0; i < providers.length; i++) {
          if (providers[i].id === id) return providers[i];
        }
        return null;
      }

      function modelCardFor(job) {
        return document.querySelector('.settings-model-card[data-model-job="' + job + '"]');
      }

      function renderModelSettings(data) {
        modelSettingsState = data || { jobs: {}, providers: [] };
        modelSettingsLoaded = true;
        var jobs = modelSettingsState.jobs || {};
        var providers = modelSettingsState.providers || [];
        ['chat', 'title'].forEach(function (jobName) {
          var card = modelCardFor(jobName);
          if (!card) return;
          var job = jobs[jobName] || {};
          var providerSelect = card.querySelector('[data-model-provider]');
          var modelInput = card.querySelector('[data-model-input]');
          var badge = card.querySelector('[data-model-badge]');
          var current = card.querySelector('[data-model-current]');
          if (providerSelect) {
            providerSelect.innerHTML = '';
            providers.forEach(function (provider) {
              var option = document.createElement('option');
              option.value = provider.id;
              var label = modelProviderLabel(provider);
              option.textContent = label + (provider.configured ? '' : ' — ' + translate('models.notConfigured'));
              option.disabled = !provider.configured;
              providerSelect.appendChild(option);
            });
            providerSelect.value = job.provider || (providers[0] && providers[0].id) || 'opencode';
          }
          var selectedProvider = modelProviderById((providerSelect && providerSelect.value) || job.provider);
          if (modelInput) {
            modelInput.value = job.model || '';
            modelInput.placeholder = selectedProvider && selectedProvider.defaultModel
              ? selectedProvider.defaultModel
              : translate('models.modelPlaceholder');
          }
          if (badge) {
            var configured = job.configured !== false;
            badge.textContent = configured ? translate('models.configured') : translate('models.notConfigured');
            badge.setAttribute('data-state', configured ? 'ok' : 'missing');
            badge.title = configured ? '' : translate('models.unavailable');
          }
          if (current) {
            if (job.modelId) {
              current.textContent = translate('models.current', {
                provider: modelProviderLabel(selectedProvider || { id: job.provider, label: job.providerLabel }),
                model: job.modelId
              });
            } else {
              current.textContent = '';
            }
          }
        });
      }

      function refreshModelSettingsLabels() {
        if (!modelSettingsState) return;
        var jobs = modelSettingsState.jobs || {};
        ['chat', 'title'].forEach(function (jobName) {
          var card = modelCardFor(jobName);
          if (!card) return;
          var job = jobs[jobName] || {};
          var providerSelect = card.querySelector('[data-model-provider]');
          var modelInput = card.querySelector('[data-model-input]');
          var badge = card.querySelector('[data-model-badge]');
          var current = card.querySelector('[data-model-current]');
          var provider = modelProviderById((providerSelect && providerSelect.value) || job.provider);
          var configured = provider ? provider.configured : job.configured;
          if (badge) {
            badge.textContent = configured ? translate('models.configured') : translate('models.notConfigured');
            badge.setAttribute('data-state', configured ? 'ok' : 'missing');
            badge.title = configured ? '' : translate('models.unavailable');
          }
          if (current) {
            var modelId = (modelInput && modelInput.value.trim()) || null;
            if (!modelId && provider && job.provider === provider.id && job.modelId) modelId = job.modelId;
            if (!modelId && provider) modelId = provider.defaultModel;
            current.textContent = modelId
              ? translate('models.current', {
                provider: modelProviderLabel(provider || { id: job.provider, label: job.providerLabel }),
                model: modelId
              })
              : '';
          }
        });
      }

      function refreshModelSettings(force) {
        if (modelSettingsLoading) return null;
        if (modelSettingsLoaded && !force) {
          return Promise.resolve(modelSettingsState);
        }
        modelSettingsLoading = true;
        if (modelSettingsStatus) modelSettingsStatus.textContent = translate('models.loading');
        return fetch('/api/chat/model-settings')
          .then(function (response) {
            if (!response.ok) throw new Error('model_settings_unavailable');
            return response.json();
          })
          .then(function (data) {
            modelSettingsLoading = false;
            renderModelSettings(data);
            if (modelSettingsStatus) modelSettingsStatus.textContent = '';
            refreshModelPickerLabel();
            return data;
          })
          .catch(function () {
            modelSettingsLoading = false;
            if (modelSettingsStatus) modelSettingsStatus.textContent = translate('models.loadError');
            return null;
          });
      }

      function collectModelSettings() {
        var payload = {};
        ['chat', 'title'].forEach(function (jobName) {
          var card = modelCardFor(jobName);
          if (!card) return;
          var providerSelect = card.querySelector('[data-model-provider]');
          var modelInput = card.querySelector('[data-model-input]');
          payload[jobName] = {
            provider: providerSelect ? providerSelect.value : 'opencode',
            model: modelInput ? modelInput.value.trim() : ''
          };
        });
        return payload;
      }

      if (modelSettingsSaveBtn) {
        modelSettingsSaveBtn.addEventListener('click', function () {
          modelSettingsSaveBtn.disabled = true;
          if (modelSettingsStatus) modelSettingsStatus.textContent = translate('models.saving');
          fetch('/api/chat/model-settings', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(collectModelSettings())
          })
            .then(function (response) {
              return response.json().catch(function () { return {}; }).then(function (data) {
                if (!response.ok) throw new Error(data.error || translate('models.saveError'));
                return data;
              });
            })
            .then(function (data) {
              renderModelSettings(data);
              refreshModelPickerLabel();
              if (modelSettingsStatus) modelSettingsStatus.textContent = translate('models.saved');
            })
            .catch(function (error) {
              if (modelSettingsStatus) modelSettingsStatus.textContent = error.message || translate('models.saveError');
            })
            .then(function () {
              modelSettingsSaveBtn.disabled = false;
            });
        });
      }

      // Changing a provider updates the model placeholder to that provider's
      // server default before anything is saved.
      document.querySelectorAll('.settings-model-card [data-model-provider]').forEach(function (select) {
        select.addEventListener('change', function () {
          var card = select.closest('.settings-model-card');
          var input = card && card.querySelector('[data-model-input]');
          var provider = modelProviderById(select.value);
          if (input && provider) input.placeholder = provider.defaultModel || translate('models.modelPlaceholder');
          refreshModelSettingsLabels();
        });
      });

      if (settingsSearch) settingsSearch.addEventListener('input', function () {
        var query = settingsSearch.value.trim().toLowerCase();
        if (!query) return showSettingsCategory(activeSettingsCategory);
        // Search results replace the category pages, so the related links
        // stay out of the way until the search is cleared.
        settingsRelatedPages.forEach(function (page) {
          page.hidden = true;
        });
        settingsCategoryButtons.forEach(function (button) {
          var section = document.querySelector('[data-settings-section="' + button.getAttribute('data-settings-target') + '"]');
          button.hidden = !section || section.textContent.toLowerCase().indexOf(query) === -1;
        });
        settingsSections.forEach(function (section) {
          section.hidden = section.textContent.toLowerCase().indexOf(query) === -1;
        });
      });
      showSettingsCategory(activeSettingsCategory);

      var languageSelect = document.getElementById('settings-language');
      var LANGUAGE_OPTIONS = [
        { code: 'auto', label: 'Auto Detect' },
        { code: 'en', label: 'English' },
        { code: 'ro', label: 'Română' },
        { code: 'hi', label: 'हिन्दी' },
        { code: 'es', label: 'Español' },
        { code: 'fr', label: 'Français' },
        { code: 'de', label: 'Deutsch' },
        { code: 'it', label: 'Italiano' },
        { code: 'pt', label: 'Português' },
        { code: 'nl', label: 'Nederlands' },
        { code: 'ru', label: 'Русский' },
        { code: 'uk', label: 'Українська' },
        { code: 'pl', label: 'Polski' },
        { code: 'tr', label: 'Türkçe' },
        { code: 'ar', label: 'العربية' },
        { code: 'he', label: 'עברית' },
        { code: 'zh', label: '简体中文' },
        { code: 'ja', label: '日本語' },
        { code: 'ko', label: '한국어' },
        { code: 'vi', label: 'Tiếng Việt' },
        { code: 'id', label: 'Bahasa Indonesia' }
      ];
      var LANGUAGE_CODES = LANGUAGE_OPTIONS.map(function (option) { return option.code; });
      function resolvedLanguage(preference) {
        if (preference !== 'auto' && LANGUAGE_CODES.indexOf(preference) !== -1) return preference;
        var detected = (navigator.language || 'en').toLowerCase().split('-')[0];
        return LANGUAGE_CODES.indexOf(detected) !== -1 ? detected : 'en';
      }

      // Every static label in the page is marked with a data-i18n attribute;
      // applyLanguage() rewrites those in place, so switching language is a
      // real interface change rather than just a lang attribute.
      var TRANSLATIONS = {
        en: {
          'nav.general': 'General',
          'nav.appearance': 'Appearance',
          'nav.usage': 'Usage',
          'nav.storage': 'Storage',
          'nav.status': 'Service status',
          'nav.account': 'Account',
          'settings.title': 'Settings',
          'settings.close': 'Close settings',
          'settings.language': 'Language',
          'settings.languageDesc': 'Choose the interface language. Auto Detect follows your browser.',
          'settings.identity': 'Identity',
          'settings.identityDesc': 'Restore the shipped Initium personality from the archived identity file. This replaces the current INITIUM.md.',
          'settings.resetIdentity': 'Reset personality',
          'settings.resetIdentityTitle': 'Reset personality',
          'settings.resetIdentityConfirm': 'Replace your current INITIUM.md with the archived default? Your personal notes in that file will be lost.',
          'settings.identityResetting': 'Restoring the archived identity…',
          'settings.identityResetDone': 'Default personality restored.',
          'settings.identityResetFailed': 'Could not reset the identity file.',
          'settings.theme': 'Theme',
          'settings.themeDesc': 'Choose light or dark.',
          'settings.style': 'Style',
          'settings.styleDesc': 'Character treatment for your own messages.',
          'settings.light': 'Light (Default)',
          'settings.dark': 'Dark',
          'settings.classic': 'Classic (Default)',
          'settings.minimal': 'Minimal',
          'sidebar.utilities': 'Utilities',
          'sidebar.chat': 'Chat',
          'sidebar.noConversations': 'No conversations yet.',
          'sidebar.chats': 'Chats',
          'sidebar.loadOlder': 'Load older chats',
          'sidebar.loadingOlder': 'Loading older chats…',
          'sidebar.account': 'Account',
          'account.standard': 'Standard basic',
          'account.premiumUltra': 'Premium Ultra',
          'account.logout': 'Log out',
          'account.logoutDesc': 'End your current session and return to the sign-in screen.',
          'account.deleteChats': 'Delete all chats',
          'account.deleteChatsDesc': 'Remove every saved conversation from this account.',
          'account.deleteAccount': 'Delete account',
          'account.deleteAccountDesc': 'Permanently remove your account, every saved chat and your profile. This cannot be undone.',
          'top.noActivity': 'No activity',
          'activity.active': 'Active',
          'activity.history': 'History',
          'activity.noActive': 'No activity',
          'activity.noHistory': 'No completed tasks yet.',
          'activity.turn.title': 'Activity log',
          'activity.turn.open': 'View activity',
          'activity.turn.empty': 'No activity recorded for this turn.',
          'activity.context.heading': 'Context usage',
          'activity.context.input': 'Input',
          'activity.context.output': 'Output',
          'activity.context.tool': 'Tools',
          'activity.context.title': 'Title',
          'activity.context.usageLabel': 'Context usage: {used} of {max} tokens, {percent}. Open activity log.',
          'activity.context.chartLabel': 'Context usage breakdown. Input {input}, output {output}, tools {tool} tokens.',
          'empty.title': 'Initium',
          'empty.subtitle': 'Artificial General Intelligence',
          'welcome.subtitleChat': 'Direct answers, no tools',
          'welcome.subtitleMini': 'Fast tools, minimal effort',
          'welcome.subtitleAgent': 'Advanced AI Agent',
          'pull.newChat': 'New chat',
          'loading.title': 'Loading your chat',
          'loading.subtitle': 'Getting things ready',
          'composer.placeholder': 'Message Initium…',
          'composer.messageLabel': 'Message',
          'composer.send': 'Send message',
          'composer.voice': 'Voice input',
          'composer.pause': 'Pause agent',
          'composer.resume': 'Resume agent',
          'composer.paused': 'Paused',
          'composer.pauseFailed': 'Could not pause the agent.',
          'composer.actions': 'Chat actions',
          'composer.disclaimer': 'AI can make mistakes.',
          'composer.expand': 'Expand composer',
          'actions.newChat': 'New chat',
          'actions.newChatDesc': 'Start a fresh chat',
          'actions.selectModel': 'Select model',
          'actions.rename': 'Rename chat',
          'actions.openToRename': 'Open a chat to rename',
          'queue.queued': 'Queued',
          'queue.waiting': 'waiting for reply',
          'queue.edit': 'Edit',
          'queue.forget': 'Forget',
          'usage.title': 'Model usage',
          'usage.desc': 'Model-reported tokens across your conversations, split the same way as the context popover: Input, Tools, Output and cumulative Thinking tokens.',
          'usage.model': 'Model',
          'usage.input': 'Prompt tokens',
          'usage.output': 'Completion tokens',
          'usage.total': 'Total',
          'usage.updated': 'Updated {time}',
          'usage.noActivity': 'No model activity yet.',
          'usage.unavailable': 'Usage is unavailable right now.',
          'usage.unavailableCell': 'Unavailable',
          'status.title': 'Service status',
          'status.desc': 'Live checks of the services this app depends on.',
          'status.overall': 'Overall status',
          'status.database': 'Database',
          'status.model': 'Cloud model provider',
          'status.checking': 'Checking…',
          'status.checkingShort': 'Checking',
          'status.operational': 'Operational',
          'status.degraded': 'Partially degraded',
          'status.not_operational': 'Degraded',
          'status.unknown': 'Status unavailable',
          'status.checkAgain': 'Check again',
          'status.checkedNow': 'Checked just now.',
          'status.checkedSeconds': 'Checked {n} seconds ago.',
          'status.checkedMinute': 'Checked 1 minute ago.',
          'status.checkedMinutes': 'Checked {n} minutes ago.',
          'status.unreachable': 'The server did not respond. You can try again below.',
          'chat.retry': 'Retry',
          'chat.copy': 'Copy',
          'chat.copied': 'Copied',
          'chat.edit': 'Edit',
          'chat.editMessage': 'Edit message',
          'chat.save': 'Save',
          'chat.cancel': 'Cancel',
          'chat.loadEarlier': 'Load earlier messages',
          'chat.loadingEarlier': 'Loading earlier messages…',
          'chat.simplified': 'Existed for',
          'chat.action': 'action',
          'chat.actions': 'actions',
          'chat.steerSending': 'Sending…',
          'chat.steerPending': 'Queued — joins the next model round',
          'chat.steerQueued': 'Queued — sends after this reply',
          'chat.steerInContext': 'In context',
          'chat.steerWaiting': 'Saved — waits for the next turn',
          'chat.steerFailed': 'Not delivered',
          'question.back': '← Back',
          'question.skip': 'Skip',
          'question.next': 'Next →',
          'question.submit': 'Submit →',
          'question.otherDetails': 'Other details…',
          'question.typeAnswer': 'Type your answer…',
          'question.yourAnswerTo': 'Your answer to: {question}',
          'question.unanswered': '(unanswered)',
          'question.skipped': '(skipped)',
          'activity.status.success': 'Completed',
          'activity.status.failed': 'Failed',
          'activity.status.rejected': 'Rejected',
          'activity.status.empty': 'No result',
          'activity.status.retried': 'Retried',
          'activity.status.requested': 'Retry requested',
          'activity.status.skipped': 'Skipped',
          'activity.status.question': 'Question',
          'activity.status.running': 'Running',
          'activity.detail.kicker': 'Task details',
          'activity.detail.open': 'Click for details',
          'activity.detail.started': 'Started',
          'activity.detail.finished': 'Finished',
          'activity.detail.duration': 'Duration',
          'activity.detail.input': 'Input tokens',
          'activity.detail.output': 'Output tokens',
          'activity.detail.total': 'Total tokens',
          'activity.detail.retry': 'Retry',
          'activity.detail.retryOf': 'Retry of',
          'activity.detail.retriedMessage': 'Retried message',
          'activity.detail.code': 'Status code',
          'activity.detail.error': 'Error',
          'activity.detail.reply': 'Reply',
          'activity.detail.questions': 'Questions',
          'activity.detail.context': 'Context',
          'activity.detail.messages': '{n} message(s) sent to the model',
          'activity.detail.omitted': '{n} older message(s) omitted',
          'activity.detail.budget': 'Budget {n} tokens',
          'activity.detail.tools': 'Tools used',
          'activity.detail.title': 'Generated title',
          'activity.detail.modelOutput': 'Model output',
          'activity.detail.source': 'Source exchange',
          'activity.detail.highlighted': 'Highlighted passage',
          'activity.detail.reason': 'Reason',
          'activity.detail.sequence': 'Word order match',
          'activity.detail.lengthRatio': 'Length ratio',
          'activity.detail.markers': 'Markers added',
          'activity.detail.suggestions': 'Suggestions',
          'activity.detail.discarded': 'Discarded candidates',
          'activity.detail.startedStamp': 'Started {time}',
          'activity.value.yes': 'Yes',
          'activity.value.no': 'No',
          'activity.value.running': 'Running',
          'activity.value.retried': 'Replaces an earlier reply',
          'activity.value.previousReply': 'the previous reply',
          'activity.value.none': 'The model returned no suggestions.',
          'nav.models': 'Models',
          'models.title': 'AI models',
          'models.desc': 'Choose which provider and model runs each job. Providers without a server API key are marked unavailable.',
          'models.chat': 'Chat responses',
          'models.chatDesc': 'The model that writes replies in your conversations.',
          'models.titleJob': 'Chat titles',
          'models.titleJobDesc': 'The smaller job that names new conversations.',
          'models.provider': 'Provider',
          'models.model': 'Model',
          'models.modelPlaceholder': 'Model ID',
          'models.save': 'Save model settings',
          'models.saving': 'Saving…',
          'models.saved': 'Model settings saved.',
          'models.saveError': 'Could not save model settings.',
          'models.loadError': 'Could not load model settings.',
          'models.loading': 'Loading models…',
          'models.configured': 'Configured',
          'models.notConfigured': 'No API key',
          'models.serverDefault': 'Server default',
          'models.current': 'Using {provider} · {model}',
          'models.unavailable': 'This provider is not configured on the server.',
          'models.openCode': 'OpenCode Go',
          'models.openRouter': 'OpenRouter',
          'identity.memberSince': 'Member since {date}',
          'identity.online': 'Online',
          'identity.chats': 'Chats',
          'identity.messages': 'Messages',
          'identity.updatePhoto': 'Update photo',
          'identity.removePhoto': 'Remove photo',
          'identity.photoTitle': 'Profile photo',
          'identity.photoViewerDesc': 'Preview your photo, then choose a new one to adjust before saving.',
          'identity.choosePhoto': 'Choose a new photo',
          'identity.cropTitle': 'Adjust profile photo',
          'identity.cropDesc': 'Drag to move the image. The circle shows what will be saved.',
          'identity.zoom': 'Zoom',
          'identity.rotateLeft': 'Rotate left',
          'identity.rotateRight': 'Rotate right',
          'identity.discard': 'Discard',
          'identity.savePhoto': 'Save photo',
          'identity.saving': 'Saving…',
          'identity.photoSaved': 'Photo saved.',
          'identity.photoRemoved': 'Photo removed.',
          'identity.photoTypes': 'Choose a PNG, JPEG, or WebP image.',
          'identity.photoTooLarge': 'Choose an image smaller than 8 MB.',
          'identity.photoOpenError': 'That image could not be opened.',
          'identity.photoSaveError': 'Could not save photo.',
          'identity.photoHistory': 'Previous photos',
          'identity.photoHistoryUse': 'Use this photo',
          'identity.currentPhoto': 'Current photo',
          'identity.noPhoto': 'No photo yet',
          'identity.photoAlt': 'Profile photo of {name}',
          'usage.accountTitle': 'Account overview',
          'usage.currentPlan': 'Current plan',
          'usage.memberSince': 'Member since',
          'usage.chats': 'Chats',
          'usage.messages': 'Messages',
          'usage.aiTasks': 'AI tasks',
          'usage.totalTokens': 'Total tokens',
          'usage.inputTokensShort': 'Input',
          'usage.toolTokensShort': 'Tools',
          'usage.outputTokensShort': 'Output',
          'usage.thinkingTokensShort': 'Thinking',
          'usage.averagePerAnswer': 'Avg. per answer',
          'usage.last14Days': 'Tokens over the last 14 days',
          'usage.lastNDays': 'Last {n} days',
          'usage.tokensOverRange': 'Tokens over the last {n} days',
          'usage.tokensOverYear': 'Tokens over the last year',
          'usage.rangeSummary': '{range} · {active} active days · {tasks} tasks',
          'usage.breakdownTitle': 'Token breakdown',
          'usage.splitTitle': 'Input, tools, output & thinking',
          'usage.breakdownAria': 'Token breakdown for the selected range. Input {input}, tools {tool}, output {output}, thinking {thinking} tokens.',
          'usage.rangeEmpty': 'No usage in this range.',
          'usage.filtersLabel': 'Usage filters',
          'usage.filterRange': 'Time range',
          'usage.range7': 'Last 7 days',
          'usage.range14': 'Last 14 days',
          'usage.range30': 'Last 30 days',
          'usage.range90': 'Last 90 days',
          'usage.range365': 'Last year',
          'usage.filterCategory': 'Category',
          'usage.filterAllCategories': 'All categories',
          'usage.filterModel': 'Model',
          'usage.filterAllModels': 'All models',
          'usage.filterTask': 'Task',
          'usage.filterAllTasks': 'All tasks',
          'usage.dailyDetailTitle': 'Daily breakdown',
          'usage.taskDetailTitle': 'Task breakdown',
          'usage.modelDetailTitle': 'Model breakdown',
          'usage.tableDate': 'Date',
          'usage.tableTasks': 'Tasks',
          'usage.tableTask': 'Task',
          'usage.tableModel': 'Model',
          'usage.tableCount': 'Runs',
          'usage.tableTotal': 'Total',
          'usage.noDailyRows': 'No usage in this range.',
          'usage.noTaskRows': 'No task usage for this filter.',
          'usage.noModelRows': 'No model usage for this filter.',
          'usage.byModelTitle': 'Usage by model',
          'usage.byTaskTitle': 'Usage by task',
          'usage.activityTitle': 'Activity over the last year',
          'usage.activityLess': 'Less',
          'usage.activityMore': 'More',
          'usage.activityNone': 'No activity',
          'usage.activityAria': 'Activity over the last year. {days} active days, {total} AI tasks.',
          'usage.answers': 'Answers',
          'usage.titles': 'Titles',
          'usage.otherTasks': 'Other',
          'usage.empty': 'No usage recorded yet. Send a message to start the graph.',
          'usage.loading': 'Loading usage…',
          'usage.percentOfTotal': '{percent}% of total',
          'usage.tokensSuffix': 'tokens',
          'usage.today': 'Today',
          'usage.unknownModel': 'Unknown model',
          'storage.title': 'Storage',
          'storage.desc': 'Estimated space used by the data saved to your account, with breakdowns by data type, chat and day.',
          'storage.totalStored': 'Total stored',
          'storage.chats': 'Chats',
          'storage.messages': 'Messages',
          'storage.activityLog': 'Activity log',
          'storage.messageBytes': 'Message data',
          'storage.activityBytes': 'Activity data',
          'storage.conversationBytes': 'Chat title data',
          'storage.profilePhoto': 'Profile photo',
          'storage.accountSettings': 'Account & settings',
          'storage.byTypeTitle': 'Storage by type',
          'storage.activity': 'Activity log',
          'storage.conversations': 'Chat titles',
          'storage.profile': 'Profile photo',
          'storage.other': 'Account & settings',
          'storage.accountRow': 'Account profile',
          'storage.sessions': 'Active sessions',
          'storage.usageRows': 'Model usage rows',
          'storage.settings': 'Model settings',
          'storage.dailyTitle': 'Data added over the last 14 days',
          'storage.dataAddedRange': 'Data added over the last {n} days',
          'storage.dataAddedYear': 'Data added over the last year',
          'storage.chatsTitle': 'Largest chats',
          'storage.chatDetail': '{n} messages',
          'storage.chatUpdated': 'Last updated {time}',
          'storage.chatBytes': 'Messages {messages} · Activity {activity} · Titles {titles}',
          'storage.componentsTitle': 'Storage breakdown',
          'storage.componentsTableType': 'Component',
          'storage.componentsTableSize': 'Size',
          'storage.componentsTableShare': 'Share',
          'storage.componentsTableItems': 'Count',
          'storage.dailyDetailTitle': 'Daily additions',
          'storage.dailyTableDate': 'Date',
          'storage.dailyTableMessages': 'Messages',
          'storage.dailyTableActivity': 'Activity log',
          'storage.dailyTableChats': 'Chats',
          'storage.tableTotal': 'Total',
          'storage.sizeAndCount': '{size} · {n}',
          'storage.rangeSummary': '{days} days with data · {bytes} added',
          'storage.noChatMatches': 'No chats match this search.',
          'storage.noDailyEntries': 'No data added in this range.',
          'storage.filtersLabel': 'Storage filters',
          'storage.filterRange': 'Time range',
          'storage.filterType': 'Data type',
          'storage.filterAllTypes': 'All types',
          'storage.filterChatSort': 'Sort chats',
          'storage.sortSize': 'Largest first',
          'storage.sortMessages': 'Most messages',
          'storage.sortActivity': 'Most activity',
          'storage.sortRecent': 'Recently updated',
          'storage.filterChatLimit': 'Show chats',
          'storage.filterChatSearch': 'Search chats',
          'storage.filterChatSearchPlaceholder': 'Search chats…',
          'storage.part.content': 'Message text',
          'storage.part.images': 'Attached images',
          'storage.part.toolCalls': 'Tool calls',
          'storage.part.generationTimes': 'Timing data',
          'storage.part.trace': 'Reply trace',
          'storage.part.question': 'Question data',
          'storage.part.labels': 'Activity labels',
          'storage.part.details': 'Activity details',
          'storage.part.title': 'Chat titles',
          'storage.part.titleSource': 'Title source',
          'storage.part.profileImage': 'Profile photo',
          'storage.part.username': 'Username',
          'storage.part.passwordHash': 'Password hash',
          'storage.part.accountType': 'Account type',
          'storage.part.sessionId': 'Session ids',
          'storage.part.sessionExpiry': 'Session expiry',
          'storage.part.modelUsage': 'Model usage rows',
          'storage.part.settings': 'Model settings',
          'storage.updated': 'Estimated from your saved data. Updated {time}.',
          'storage.empty': 'No storage used yet.',
          'storage.noRecent': 'No data added in the last 14 days.',
          'storage.loading': 'Loading storage…',
          'storage.unavailable': 'Storage usage is unavailable right now.',
          'storage.unknownChat': 'Untitled chat',
          'chat.timeGapMinutes': '{n} min later',
          'chat.timeGapHour': '1 hour later',
          'chat.timeGapHours': '{n} hours later',
          'chat.timeGapDay': '1 day later',
          'chat.timeGapDays': '{n} days later',
          'chat.timeGapLabel': 'Time gap between messages',
          'actions.previousCard': 'Previous action',
          'actions.nextCard': 'Next action',
          'actions.cardPosition': 'Action {current} of {total}',
          'actions.navigateHistory': 'Navigate chat history',
          'actions.navigateHistoryDesc': 'Jump to an earlier conversation',
          'historyNav.title': 'Chat history',
          'historyNav.close': 'Close',
          'historyNav.rename': 'Rename',
          'historyNav.delete': 'Delete',
          'historyNav.copyId': 'Copy chat ID',
          'historyNav.idCopied': 'Chat ID copied',
          'historyNav.search': 'Search chats',
          'historyNav.modeLabel': 'Search in',
          'historyNav.modeTitle': 'Title',
          'historyNav.modeContent': 'Content',
          'historyNav.modeBoth': 'Both',
          'historyNav.searching': 'Searching…',
          'historyNav.empty': 'No chats found.',
          'historyNav.loading': 'Loading chats…',
          'historyNav.loadError': 'Could not load your chats. Please try again.',
          'historyNav.current': 'Current chat',
          'historyNav.unread': 'Unread',
          'historyNav.working': 'Working',
          'historyNav.lastActive': 'Last active {time}',
          'historyNav.loadMore': 'Load more chats',
          'historyNav.loadingMore': 'Loading more chats…',
          'historyGroups.today': 'Today',
          'historyGroups.yesterday': 'Yesterday',
          'historyGroups.thisWeek': 'This week',
          'historyGroups.lastWeek': 'Last week',
          'historyGroups.thisMonth': 'Earlier this month',
          'historyGroups.lastMonth': 'Last month',
          'actions.delete': 'Delete chat',
          'actions.openToDelete': 'Open a chat to delete',
          'actions.renameCurrentDesc': "Change this chat's title",
          'actions.deleteCurrentDesc': 'Permanently remove this chat',
          'actions.settings': 'Open settings',
          'actions.settingsDesc': 'Account preferences',
          'settings.updatePhoto': 'Update photo',
          'settings.removePhoto': 'Remove photo',
          'settings.photoTitle': 'Profile photo',
          'settings.photoDesc': 'Preview your current photo or choose a new one to adjust before saving.',
          'settings.choosePhoto': 'Choose a new photo',
          'settings.noPhoto': 'No photo yet',
          'settings.search': 'Search settings',
          'settings.relatedPages': 'Related pages',
          'settings.languageSearch': 'Search languages',
          'settings.languageAuto': 'Auto Detect',
          'sidebar.history': 'History',
          'settings.subtitle': 'Personalize the look, layout and behaviour of your workspace.',
          'settings.appearanceDesc': 'Theme, layout and interface preferences are saved on this device.',
          'settings.themeSection': 'Theme',
          'settings.layoutSection': 'Layout',
          'settings.uxSection': 'Interface & accessibility',
          'settings.chatWidth': 'Chat width',
          'settings.chatWidthDesc': 'How wide the conversation column can grow on large screens.',
          'settings.widthStandard': 'Standard',
          'settings.widthWide': 'Wide',
          'settings.density': 'Message density',
          'settings.densityDesc': 'Comfortable adds more breathing room around replies.',
          'settings.densityComfortable': 'Comfortable',
          'settings.densityCompact': 'Compact',
          'settings.reduceMotion': 'Reduce motion',
          'settings.reduceMotionDesc': 'Tone down animated transitions and effects.',
          'context.heading': 'Context window',
          'context.input': 'Input',
          'context.tool': 'Tools',
          'context.output': 'Output',
          'context.thinking': 'Thinking',
          'context.sessionHeading': 'Session usage',
          'context.sessionNote': 'Cumulative tokens processed in this chat, grouped by where they came from. Thinking is added to the session total even though it is never resent in the context window.',
          'context.working': 'Working',
          'context.paused': 'Paused',
          'context.usageLabel': 'Context usage: {used} of {max} tokens, {percent}. Open context details.',
          'context.usageLabelStatic': 'Context window',
          'context.chartLabel': 'Context window breakdown. Input {input}, tools {tool}, output {output} tokens.',
          'context.sessionChartLabel': 'Session token usage. Input {input}, tools {tool}, output {output}, thinking {thinking} tokens.',
          'context.noteReal': 'Current context window reported by the model for the latest request. Thinking tokens are excluded from the window and counted in Session usage.',
          'context.noteEstimated': 'Estimated from the conversation until the next reply.',
          'composer.openSuggestions': 'Add files and more',
          'composer.effort': 'Effort level',
          'composer.effortLabel': 'Effort',
          'composer.effortCurrent': 'Effort level: {level}',
          'composer.attachTitle': 'Images',
          'composer.removeImage': 'Remove image',
          'composer.imageLimit': 'You can attach up to 4 images per message.',
          'composer.imageTypeError': 'Only PNG, JPEG, WebP and GIF images are supported.',
          'composer.imageTooLarge': 'One of the images is too large (max 8 MB before compression).',
          'composer.imageReadError': 'Could not read that image.',
          'effort.chat': 'Chat',
          'effort.chatDesc': 'No tools — direct answers only',
          'effort.mini': 'Mini agent',
          'effort.miniDesc': 'All tools, fast and minimal',
          'effort.agent': 'Agent',
          'effort.agentDesc': 'Full tools and full capability',
          'effort.faster': 'Faster',
          'effort.smarter': 'Smarter',
          'effort.modesLabel': 'Effort modes',
          'suggestions.title': 'Commands',
          'suggestions.empty': 'No matching commands.',
          'suggestions.renameError': 'Could not rename chat.',
          'chat.thought': 'Thought',
          'chat.copyCode': 'Copy code',
          'chat.copyTable': 'Copy table',
          'chat.table': 'Table',
          'chat.viewImage': 'View image',
          'chat.imagePreview': 'Image preview'
        },
        ro: {
          'nav.general': 'General',
          'nav.appearance': 'Aspect',
          'nav.usage': 'Utilizare',
          'nav.storage': 'Stocare',
          'nav.status': 'Starea serviciilor',
          'nav.account': 'Cont',
          'settings.title': 'Setări',
          'settings.close': 'Închide setările',
          'settings.language': 'Limbă',
          'settings.languageDesc': 'Alege limba interfeței. Detectarea automată revine la engleză.',
          'settings.theme': 'Temă',
          'settings.themeDesc': 'Alege luminos sau întunecat.',
          'settings.style': 'Stil',
          'settings.styleDesc': 'Tratamentul caracterelor pentru mesajele tale.',
          'settings.light': 'Luminos (Implicit)',
          'settings.dark': 'Întunecat',
          'settings.classic': 'Clasic (Implicit)',
          'settings.minimal': 'Minimal',
          'sidebar.utilities': 'Utilități',
          'sidebar.chat': 'Chat',
          'sidebar.noConversations': 'Încă nu există conversații.',
          'sidebar.chats': 'Conversații',
          'sidebar.loadOlder': 'Încarcă conversații mai vechi',
          'sidebar.account': 'Cont',
          'account.standard': 'Standard de bază',
          'account.logout': 'Deconectare',
          'account.logoutDesc': 'Încheie sesiunea curentă și revino la ecranul de autentificare.',
          'account.deleteChats': 'Șterge toate conversațiile',
          'account.deleteChatsDesc': 'Elimină toate conversațiile salvate din acest cont.',
          'account.deleteAccount': 'Șterge contul',
          'account.deleteAccountDesc': 'Elimină definitiv contul, toate conversațiile și profilul. Această acțiune nu poate fi anulată.',
          'top.noActivity': 'Nicio activitate',
          'activity.active': 'Active',
          'activity.history': 'Istoric',
          'activity.noActive': 'Nicio activitate',
          'activity.noHistory': 'Încă nicio sarcină finalizată.',
          'activity.context.heading': 'Context folosit',
          'activity.context.input': 'Intrare',
          'activity.context.output': 'Ieșire',
          'activity.context.tool': 'Instrumente',
          'activity.context.title': 'Titlu',
          'activity.context.usageLabel': 'Context folosit: {used} din {max} tokenuri, {percent}. Deschide jurnalul de activitate.',
          'activity.context.chartLabel': 'Defalcarea contextului. Intrare {input}, ieșire {output}, instrumente {tool} tokenuri.',
          'empty.title': 'Initium',
          'empty.subtitle': 'Artificial General Intelligence',
          'pull.newChat': 'Chat nou',
          'loading.title': 'Se încarcă chatul',
          'loading.subtitle': 'Se pregătește totul',
          'composer.placeholder': 'Scrie un mesaj pentru Initium…',
          'composer.messageLabel': 'Mesaj',
          'composer.send': 'Trimite mesajul',
          'composer.voice': 'Intrare vocală',
          'composer.pause': 'Pauzează agentul',
          'composer.resume': 'Reia agentul',
          'composer.paused': 'În pauză',
          'composer.pauseFailed': 'Nu am putut pune agentul în pauză.',
          'composer.actions': 'Acțiuni chat',
          'composer.disclaimer': 'AI poate greși.',
          'composer.expand': 'Extinde câmpul de mesaj',
          'actions.newChat': 'Chat nou',
          'actions.newChatDesc': 'Începe o conversație nouă',
          'actions.selectModel': 'Selectează modelul',
          'actions.rename': 'Redenumește chatul',
          'actions.openToRename': 'Deschide un chat pentru a-l redenumi',
          'queue.queued': 'În așteptare',
          'queue.waiting': 'în așteptarea răspunsului',
          'queue.edit': 'Editează',
          'queue.forget': 'Uită',
          'usage.title': 'Utilizarea modelului',
          'usage.desc': 'Totaluri estimate de tokenuri din conversațiile tale.',
          'usage.model': 'Model',
          'usage.input': 'Tokenuri de intrare',
          'usage.output': 'Tokenuri de ieșire',
          'usage.total': 'Total',
          'usage.updated': 'Actualizat {time}',
          'usage.noActivity': 'Încă nu există activitate a modelului.',
          'usage.unavailable': 'Utilizarea este indisponibilă momentan.',
          'usage.unavailableCell': 'Indisponibil',
          'status.title': 'Starea serviciilor',
          'status.desc': 'Verificări în timp real ale serviciilor de care depinde aplicația.',
          'status.overall': 'Starea generală',
          'status.database': 'Bază de date',
          'status.model': 'Furnizorul modelului cloud',
          'status.checking': 'Se verifică…',
          'status.checkingShort': 'Se verifică',
          'status.operational': 'Operațional',
          'status.degraded': 'Parțial degradat',
          'status.not_operational': 'Degradat',
          'status.unknown': 'Stare indisponibilă',
          'status.checkAgain': 'Verifică din nou',
          'status.checkedNow': 'Verificat acum.',
          'status.checkedSeconds': 'Verificat acum {n} secunde.',
          'status.checkedMinute': 'Verificat acum 1 minut.',
          'status.checkedMinutes': 'Verificat acum {n} minute.',
          'status.unreachable': 'Serverul nu a răspuns. Poți încerca din nou mai jos.',
          'chat.retry': 'Reîncearcă',
          'chat.copy': 'Copiază',
          'chat.copied': 'Copiat',
          'chat.edit': 'Editează',
          'chat.editMessage': 'Editează mesajul',
          'chat.save': 'Salvează',
          'chat.cancel': 'Anulează',
          'chat.loadEarlier': 'Încarcă mesajele anterioare',
          'chat.loadingEarlier': 'Se încarcă mesajele anterioare…',
          'chat.simplified': 'Existent',
          'chat.action': 'acțiune',
          'chat.actions': 'acțiuni',
          'chat.steerSending': 'Se trimite…',
          'chat.steerPending': 'În așteptare — intră în următorul pas al modelului',
          'chat.steerQueued': 'În coadă — se trimite după acest răspuns',
          'chat.steerInContext': 'În context',
          'chat.steerWaiting': 'Salvat — așteaptă următorul răspuns',
          'chat.steerFailed': 'Netrimis',
          'question.back': '← Înapoi',
          'question.skip': 'Sari peste',
          'question.next': 'Următorul →',
          'question.submit': 'Trimite →',
          'question.otherDetails': 'Alte detalii…',
          'question.typeAnswer': 'Scrie răspunsul…',
          'question.yourAnswerTo': 'Răspunsul tău la: {question}',
          'question.unanswered': '(fără răspuns)',
          'question.skipped': '(omis)',
          'activity.status.success': 'Finalizat',
          'activity.status.failed': 'Eșuat',
          'activity.status.rejected': 'Respins',
          'activity.status.empty': 'Fără rezultat',
          'activity.status.retried': 'Reîncercat',
          'activity.status.requested': 'Reîncercare cerută',
          'activity.status.skipped': 'Omis',
          'activity.status.question': 'Întrebare',
          'activity.status.running': 'În curs',
          'activity.detail.kicker': 'Detalii sarcină',
          'activity.detail.open': 'Apasă pentru detalii',
          'activity.detail.started': 'Început',
          'activity.detail.finished': 'Finalizat',
          'activity.detail.duration': 'Durată',
          'activity.detail.input': 'Tokenuri de intrare',
          'activity.detail.output': 'Tokenuri de ieșire',
          'activity.detail.total': 'Tokenuri totale',
          'activity.detail.retry': 'Reîncercare',
          'activity.detail.retryOf': 'Reîncearcă',
          'activity.detail.retriedMessage': 'Mesaj reîncercat',
          'activity.detail.code': 'Cod de stare',
          'activity.detail.error': 'Eroare',
          'activity.detail.reply': 'Răspuns',
          'activity.detail.questions': 'Întrebări',
          'activity.detail.context': 'Context',
          'activity.detail.messages': '{n} mesaj(e) trimise modelului',
          'activity.detail.omitted': '{n} mesaj(e) mai vechi omise',
          'activity.detail.budget': 'Buget {n} tokenuri',
          'activity.detail.tools': 'Instrumente folosite',
          'activity.detail.title': 'Titlu generat',
          'activity.detail.modelOutput': 'Ieșirea modelului',
          'activity.detail.source': 'Schimbul sursă',
          'activity.detail.highlighted': 'Pasaj evidențiat',
          'activity.detail.reason': 'Motiv',
          'activity.detail.sequence': 'Potrivirea ordinii cuvintelor',
          'activity.detail.lengthRatio': 'Raport de lungime',
          'activity.detail.markers': 'Markere adăugate',
          'activity.detail.suggestions': 'Sugestii',
          'activity.detail.discarded': 'Candidați eliminați',
          'activity.detail.startedStamp': 'Început {time}',
          'activity.value.yes': 'Da',
          'activity.value.no': 'Nu',
          'activity.value.running': 'În curs',
          'activity.value.retried': 'Înlocuiește un răspuns anterior',
          'activity.value.previousReply': 'răspunsul anterior',
          'activity.value.none': 'Modelul nu a returnat sugestii.'
        },
        hi: {
          'nav.general': 'सामान्य',
          'nav.appearance': 'रूप-रंग',
          'nav.usage': 'उपयोग',
          'nav.storage': 'संग्रहण',
          'nav.status': 'सेवा स्थिति',
          'nav.account': 'खाता',
          'settings.title': 'सेटिंग्स',
          'settings.close': 'सेटिंग्स बंद करें',
          'settings.language': 'भाषा',
          'settings.languageDesc': 'इंटरफ़ेस की भाषा चुनें। ऑटो डिटेक्ट अंग्रेज़ी पर लौटता है।',
          'settings.theme': 'थीम',
          'settings.themeDesc': 'हल्का या गहरा चुनें।',
          'settings.style': 'शैली',
          'settings.styleDesc': 'आपके संदेशों का रूप।',
          'settings.light': 'हल्का (डिफ़ॉल्ट)',
          'settings.dark': 'गहरा',
          'settings.classic': 'क्लासिक (डिफ़ॉल्ट)',
          'settings.minimal': 'न्यूनतम',
          'sidebar.utilities': 'उपयोगिताएँ',
          'sidebar.chat': 'चैट',
          'sidebar.noConversations': 'अभी कोई बातचीत नहीं।',
          'sidebar.chats': 'बातचीत',
          'sidebar.loadOlder': 'पुरानी बातचीत लोड करें',
          'sidebar.account': 'खाता',
          'account.standard': 'मानक बेसिक',
          'account.logout': 'लॉग आउट',
          'account.logoutDesc': 'अपना सत्र समाप्त करें और साइन-इन स्क्रीन पर लौटें।',
          'account.deleteChats': 'सभी चैट हटाएँ',
          'account.deleteChatsDesc': 'इस खाते की सभी सहेजी गई बातचीत हटाएँ।',
          'account.deleteAccount': 'खाता हटाएँ',
          'account.deleteAccountDesc': 'अपना खाता, सभी सहेजी गई चैट और प्रोफ़ाइल स्थायी रूप से हटाएँ। इसे पूर्ववत नहीं किया जा सकता।',
          'top.noActivity': 'कोई गतिविधि नहीं',
          'activity.active': 'सक्रिय',
          'activity.history': 'इतिहास',
          'activity.noActive': 'कोई गतिविधि नहीं',
          'activity.noHistory': 'अभी कोई पूर्ण कार्य नहीं।',
          'activity.context.heading': 'संदर्भ उपयोग',
          'activity.context.input': 'इनपुट',
          'activity.context.output': 'आउटपुट',
          'activity.context.tool': 'टूल',
          'activity.context.title': 'शीर्षक',
          'activity.context.usageLabel': 'संदर्भ उपयोग: {max} में से {used} टोकन, {percent}। गतिविधि लॉग खोलें।',
          'activity.context.chartLabel': 'संदर्भ उपयोग विवरण। इनपुट {input}, आउटपुट {output}, टूल {tool} टोकन।',
          'empty.title': 'Initium',
          'empty.subtitle': 'Artificial General Intelligence',
          'pull.newChat': 'नई चैट',
          'loading.title': 'आपकी चैट लोड हो रही है',
          'loading.subtitle': 'सब कुछ तैयार हो रहा है',
          'composer.placeholder': 'Initium को संदेश लिखें…',
          'composer.messageLabel': 'संदेश',
          'composer.send': 'संदेश भेजें',
          'composer.voice': 'वॉइस इनपुट',
          'composer.pause': 'एजेंट को रोकें',
          'composer.resume': 'एजेंट फिर से शुरू करें',
          'composer.paused': 'रुका हुआ',
          'composer.pauseFailed': 'एजेंट को रोका नहीं जा सका।',
          'composer.actions': 'चैट क्रियाएँ',
          'composer.disclaimer': 'AI गलतियाँ कर सकता है।',
          'composer.expand': 'संदेश बॉक्स बड़ा करें',
          'actions.newChat': 'नई चैट',
          'actions.newChatDesc': 'नई बातचीत शुरू करें',
          'actions.selectModel': 'मॉडल चुनें',
          'actions.rename': 'चैट का नाम बदलें',
          'actions.openToRename': 'नाम बदलने के लिए चैट खोलें',
          'queue.queued': 'कतार में',
          'queue.waiting': 'उत्तर की प्रतीक्षा',
          'queue.edit': 'संपादित करें',
          'queue.forget': 'भूल जाएँ',
          'usage.title': 'मॉडल उपयोग',
          'usage.desc': 'आपकी बातचीत से अनुमानित टोकन कुल।',
          'usage.model': 'मॉडल',
          'usage.input': 'इनपुट टोकन',
          'usage.output': 'आउटपुट टोकन',
          'usage.total': 'कुल',
          'usage.updated': '{time} पर अपडेट किया गया',
          'usage.noActivity': 'अभी कोई मॉडल गतिविधि नहीं।',
          'usage.unavailable': 'उपयोग अभी उपलब्ध नहीं है।',
          'usage.unavailableCell': 'अनुपलब्ध',
          'status.title': 'सेवा स्थिति',
          'status.desc': 'ऐप जिन सेवाओं पर निर्भर है, उनकी लाइव जाँच।',
          'status.overall': 'समग्र स्थिति',
          'status.database': 'डेटाबेस',
          'status.model': 'क्लाउड मॉडल प्रदाता',
          'status.checking': 'जाँच हो रही है…',
          'status.checkingShort': 'जाँच हो रही है',
          'status.operational': 'चालू',
          'status.degraded': 'आंशिक रूप से बाधित',
          'status.not_operational': 'बाधित',
          'status.unknown': 'स्थिति उपलब्ध नहीं',
          'status.checkAgain': 'फिर जाँचें',
          'status.checkedNow': 'अभी जाँचा गया।',
          'status.checkedSeconds': '{n} सेकंड पहले जाँचा गया।',
          'status.checkedMinute': '1 मिनट पहले जाँचा गया।',
          'status.checkedMinutes': '{n} मिनट पहले जाँचा गया।',
          'status.unreachable': 'सर्वर ने जवाब नहीं दिया। नीचे फिर कोशिश करें।',
          'chat.retry': 'फिर से कोशिश करें',
          'chat.copy': 'कॉपी करें',
          'chat.copied': 'कॉपी किया गया',
          'chat.edit': 'संपादित करें',
          'chat.editMessage': 'संदेश संपादित करें',
          'chat.save': 'सहेजें',
          'chat.cancel': 'रद्द करें',
          'chat.loadEarlier': 'पहले के संदेश लोड करें',
          'chat.loadingEarlier': 'पहले के संदेश लोड हो रहे हैं…',
          'chat.simplified': 'मौजूदा',
          'chat.action': 'क्रिया',
          'chat.actions': 'क्रियाएँ',
          'chat.steerSending': 'भेजा जा रहा है…',
          'chat.steerPending': 'कतार में — अगले मॉडल चरण में जाएगा',
          'chat.steerQueued': 'कतार में — इस उत्तर के बाद भेजा जाएगा',
          'chat.steerInContext': 'संदर्भ में',
          'chat.steerWaiting': 'सहेजा गया — अगले उत्तर की प्रतीक्षा',
          'chat.steerFailed': 'नहीं भेजा गया',
          'question.back': '← पीछे',
          'question.skip': 'छोड़ें',
          'question.next': 'अगला →',
          'question.submit': 'जमा करें →',
          'question.otherDetails': 'अन्य विवरण…',
          'question.typeAnswer': 'अपना उत्तर लिखें…',
          'question.yourAnswerTo': 'इसका आपका उत्तर: {question}',
          'question.unanswered': '(अनुत्तरित)',
          'question.skipped': '(छोड़ा गया)',
          'activity.status.success': 'पूर्ण',
          'activity.status.failed': 'विफल',
          'activity.status.rejected': 'अस्वीकृत',
          'activity.status.empty': 'कोई परिणाम नहीं',
          'activity.status.retried': 'फिर से कोशिश',
          'activity.status.requested': 'फिर से कोशिश का अनुरोध',
          'activity.status.skipped': 'छोड़ा गया',
          'activity.status.question': 'प्रश्न',
          'activity.status.running': 'चल रहा है',
          'activity.detail.kicker': 'कार्य विवरण',
          'activity.detail.open': 'विवरण देखें',
          'activity.detail.started': 'शुरू',
          'activity.detail.finished': 'पूर्ण',
          'activity.detail.duration': 'अवधि',
          'activity.detail.input': 'इनपुट टोकन',
          'activity.detail.output': 'आउटपुट टोकन',
          'activity.detail.total': 'कुल टोकन',
          'activity.detail.retry': 'फिर से कोशिश',
          'activity.detail.retryOf': 'पिछला उत्तर',
          'activity.detail.retriedMessage': 'फिर से भेजा गया संदेश',
          'activity.detail.code': 'स्थिति कोड',
          'activity.detail.error': 'त्रुटि',
          'activity.detail.reply': 'उत्तर',
          'activity.detail.questions': 'प्रश्न',
          'activity.detail.context': 'संदर्भ',
          'activity.detail.messages': 'मॉडल को {n} संदेश भेजे गए',
          'activity.detail.omitted': '{n} पुराने संदेश छोड़े गए',
          'activity.detail.budget': '{n} टोकन का बजट',
          'activity.detail.tools': 'उपयोग किए गए टूल',
          'activity.detail.title': 'बनाया गया शीर्षक',
          'activity.detail.modelOutput': 'मॉडल का आउटपुट',
          'activity.detail.source': 'स्रोत वार्तालाप',
          'activity.detail.highlighted': 'हाइलाइट किया गया अंश',
          'activity.detail.reason': 'कारण',
          'activity.detail.sequence': 'शब्द क्रम मिलान',
          'activity.detail.lengthRatio': 'लंबाई अनुपात',
          'activity.detail.markers': 'मार्कर जोड़े गए',
          'activity.detail.suggestions': 'सुझाव',
          'activity.detail.discarded': 'हटाए गए विकल्प',
          'activity.detail.startedStamp': 'शुरू {time}',
          'activity.value.yes': 'हाँ',
          'activity.value.no': 'नहीं',
          'activity.value.running': 'चल रहा है',
          'activity.value.retried': 'पिछला उत्तर बदलता है',
          'activity.value.previousReply': 'पिछला उत्तर',
          'activity.value.none': 'मॉडल ने कोई सुझाव नहीं दिया।'
        }
      };

      // Language packs live in /scripts/languages.js. A pack can carry a full
      // language or only the keys a newer feature added; overlaying it on the
      // built-in table keeps older translations (ro/hi) working while every
      // new language arrives complete.
      if (window.INITIUM_LANGUAGE_PARTS) {
        Object.keys(window.INITIUM_LANGUAGE_PARTS).forEach(function (code) {
          TRANSLATIONS[code] = Object.assign(
            {},
            TRANSLATIONS.en,
            TRANSLATIONS[code] || {},
            window.INITIUM_LANGUAGE_PARTS[code] || {}
          );
        });
      }

      var currentLanguage = 'en';
      var autoLanguageOption = null;

      function translate(key, vars) {
        // The activity menu can paint before the translation table is
        // assigned at the bottom of this file (restored history renders
        // immediately). Guard that window instead of crashing the whole
        // script: the caller's fallback text is used until the table exists.
        var tables = typeof TRANSLATIONS === 'undefined' ? null : TRANSLATIONS;
        var table = (tables && (tables[currentLanguage] || tables.en)) || {};
        var text = table[key] || (tables && tables.en && tables.en[key]) || key;
        if (!vars) return text;
        return text.replace(/\{(\w+)\}/g, function (match, name) {
          return vars[name] === undefined ? match : String(vars[name]);
        });
      }

      function translateElement(root) {
        if (!root || !root.querySelectorAll) return;
        root.querySelectorAll('[data-i18n]').forEach(function (element) {
          element.textContent = translate(element.getAttribute('data-i18n'));
        });
        root.querySelectorAll('[data-i18n-placeholder]').forEach(function (element) {
          element.setAttribute('placeholder', translate(element.getAttribute('data-i18n-placeholder')));
        });
        root.querySelectorAll('[data-i18n-aria-label]').forEach(function (element) {
          element.setAttribute('aria-label', translate(element.getAttribute('data-i18n-aria-label')));
        });
        root.querySelectorAll('[data-i18n-title]').forEach(function (element) {
          element.setAttribute('title', translate(element.getAttribute('data-i18n-title')));
        });
        root.querySelectorAll('[data-i18n-tooltip]').forEach(function (element) {
          element.setAttribute('data-tooltip', translate(element.getAttribute('data-i18n-tooltip')));
        });
      }

      function applyLanguage(preference) {
        currentLanguage = resolvedLanguage(preference);
        var isRtl = currentLanguage === 'ar' || currentLanguage === 'he';
        document.documentElement.lang = currentLanguage;
        document.documentElement.dir = isRtl ? 'rtl' : 'ltr';
        document.body.classList.toggle('is-rtl', isRtl);
        translateElement(document);
        if (typeof syncPauseButton === 'function') syncPauseButton();
        // The context meter builds its legend and labels in script, so it
        // needs a repaint after a language switch like the static labels get
        // from translateElement().
        if (typeof paintContextUsage === 'function') paintContextUsage();
        if (typeof refreshEffortPicker === 'function') refreshEffortPicker();
        if (typeof refreshAttachmentStrip === 'function' && typeof pendingImages !== 'undefined' && pendingImages.length) refreshAttachmentStrip();
        if (autoLanguageOption) autoLanguageOption.textContent = translate('settings.languageAuto');
        var typeLabel = accountType === 'Premium ultra' ? translate('account.premiumUltra') : translate('account.standard');
        if (settingsAccountTypeEl) settingsAccountTypeEl.textContent = typeLabel;
        if (accountTypeEl) accountTypeEl.textContent = typeLabel;
        if (typeof tickStatusChecked === 'function') tickStatusChecked();
        // The row labels (", working", ", unread") are built in script, so
        // they are repainted on a language switch like every other label.
        refreshHistoryStatus();
      }

      if (languageSelect) {
        languageSelect.innerHTML = '';
        LANGUAGE_OPTIONS.forEach(function (option) {
          var opt = document.createElement('option');
          opt.value = option.code;
          opt.textContent = option.code === 'auto' ? translate('settings.languageAuto') : option.label;
          if (option.code === 'auto') autoLanguageOption = opt;
          languageSelect.appendChild(opt);
        });
        var savedLanguage = localStorage.getItem('initium-language') || 'auto';
        languageSelect.value = LANGUAGE_CODES.indexOf(savedLanguage) !== -1 ? savedLanguage : 'auto';
        applyLanguage(languageSelect.value);
        languageSelect.addEventListener('change', function () {
          localStorage.setItem('initium-language', languageSelect.value);
          applyLanguage(languageSelect.value);
          // Labels built by scripts (the history heading, usage alerts,
          // status words) are re-rendered in the new language.
          if (typeof loadHistoryList === 'function') loadHistoryList(currentConversationId);
          if (typeof loadHistoryNavigator === 'function' && historyNavOpen) loadHistoryNavigator();
          if (typeof refreshUsageStats === 'function') refreshUsageStats();
          if (typeof refreshStorageStats === 'function') refreshStorageStats();
          if (typeof refreshChatActionAvailability === 'function') refreshChatActionAvailability();
          if (typeof refreshModelSettingsLabels === 'function') refreshModelSettingsLabels();
          if (typeof suggestionState !== 'undefined' && suggestionState.open) {
            renderSuggestionList(suggestionState.query, suggestionState.inlineRest);
          }
          if (typeof refreshServiceStatus === 'function' && activeSettingsCategory === 'status') {
            refreshServiceStatus();
          }
        });
      } else {
        applyLanguage('auto');
      }

      // The "+" card's model line reflects the saved chat job as soon as the
      // account settings are known.
      refreshModelSettings(false);

      var usageStatsContainer = document.getElementById('settings-usage-stats');
      var usageUpdated = document.getElementById('settings-usage-updated');
      var usageDailyChart = document.getElementById('usage-daily-chart');
      var usageSplitChart = document.getElementById('usage-split-chart');
      var usageTaskChart = document.getElementById('usage-task-chart');
      var usageModelChart = document.getElementById('usage-model-chart');
      var usageActivityChart = document.getElementById('usage-activity-chart');
      var usageDailyTitle = document.getElementById('usage-daily-title');
      var usageDailyLegend = document.getElementById('usage-daily-legend');
      var usageSplitMeta = document.getElementById('usage-split-meta');
      var usageDailyMeta = document.getElementById('usage-daily-meta');
      var usageDailyTable = document.getElementById('usage-daily-table');
      var usageTaskTable = document.getElementById('usage-task-table');
      var usageModelTable = document.getElementById('usage-model-table');
      var usageFilterRange = document.getElementById('usage-filter-range');
      var usageFilterCategory = document.getElementById('usage-filter-category');
      var usageFilterModel = document.getElementById('usage-filter-model');
      var usageFilterTask = document.getElementById('usage-filter-task');
      var usageRequestedAt = 0;
      var usageInFlight = null;
      var lastUsageStats = null;

      var USAGE_CATEGORY_DEFS = [
        { key: 'input', labelKey: 'usage.inputTokensShort', color: 'var(--context-input)' },
        { key: 'tool', labelKey: 'usage.toolTokensShort', color: 'var(--context-tool)' },
        { key: 'output', labelKey: 'usage.outputTokensShort', color: 'var(--context-output)' },
        { key: 'thinking', labelKey: 'usage.thinkingTokensShort', color: 'var(--context-thinking)' }
      ];

      function formatTokenCount(value) {
        return Math.max(0, Math.round(Number(value) || 0)).toLocaleString();
      }

      // Abbreviate large counts (1.2k, 3.4M) for the compact usage surfaces.
      // Values under 1,000 stay exact; the title attribute on those surfaces
      // still exposes the full locale-formatted number.
      function formatCompactNumber(value) {
        var number = Math.max(0, Math.round(Number(value) || 0));
        if (number < 1000) return String(number);
        var units = [
          { size: 1e3, suffix: 'k' },
          { size: 1e6, suffix: 'M' },
          { size: 1e9, suffix: 'B' },
          { size: 1e12, suffix: 'T' }
        ];
        var unit = 0;
        for (var i = 1; i < units.length; i++) {
          if (number >= units[i].size) unit = i;
        }
        var scaled = number / units[unit].size;
        var rounded = Number(scaled.toFixed(scaled >= 100 ? 0 : 1));
        // 999,999 rounds to 1000k; promote it to 1M instead.
        if (rounded >= 1000 && unit < units.length - 1) {
          unit += 1;
          scaled = number / units[unit].size;
          rounded = Number(scaled.toFixed(scaled >= 100 ? 0 : 1));
        }
        return String(rounded) + units[unit].suffix;
      }

      function formatUsageDate(value) {
        if (!value) return '—';
        var date = parseServerDate(value) || new Date(value);
        if (isNaN(date.getTime())) return '—';
        return date.toLocaleDateString([], { dateStyle: 'medium' });
      }

      function formatSharePercent(value, total) {
        if (!(total > 0) || !(value > 0)) return '0%';
        var percent = (value / total) * 100;
        if (percent >= 99.95) return '100%';
        if (percent >= 10) return Math.round(percent) + '%';
        if (percent >= 1) return Math.round(percent * 10) / 10 + '%';
        return Math.round(percent * 100) / 100 + '%';
      }

      function usageCategoryValue(entry, key) {
        if (!entry) return 0;
        return Math.max(0, Math.round(Number(entry[key + 'Tokens']) || 0));
      }

      function usageCategories(entry) {
        var input = usageCategoryValue(entry, 'input');
        var tool = usageCategoryValue(entry, 'tool');
        var output = usageCategoryValue(entry, 'output');
        var thinking = usageCategoryValue(entry, 'thinking');
        var total = Math.max(0, Math.round(Number(entry && entry.totalTokens) || 0));
        if (!total) total = input + tool + output + thinking;
        return { input: input, tool: tool, output: output, thinking: thinking, total: total };
      }

      function usageTotal(entry) {
        if (!entry) return 0;
        return usageCategories(entry).total;
      }

      // A small table builder shared by the Usage and Storage detail panels.
      // Cell values may be strings or DOM nodes already built by the caller.
      function renderSettingsTable(container, headers, rows, emptyText, wide) {
        if (!container) return;
        container.textContent = '';
        if (!rows || !rows.length) {
          var empty = document.createElement('p');
          empty.className = 'settings-usage-detail-empty';
          empty.textContent = emptyText;
          container.appendChild(empty);
          return;
        }
        var table = document.createElement('table');
        table.className = 'settings-usage-table' + (wide ? ' settings-usage-table--wide' : '');
        var thead = document.createElement('thead');
        var headRow = document.createElement('tr');
        headers.forEach(function (header) {
          var th = document.createElement('th');
          th.textContent = header.label;
          if (header.num) th.className = 'is-num';
          headRow.appendChild(th);
        });
        thead.appendChild(headRow);
        table.appendChild(thead);
        var tbody = document.createElement('tbody');
        rows.forEach(function (row) {
          var tr = document.createElement('tr');
          if (row && row.className) tr.className = row.className;
          var cells = (row && row.cells) || [];
          cells.forEach(function (cell, index) {
            var td = document.createElement('td');
            if (headers[index] && headers[index].num) td.className = 'is-num';
            else if (index === 0) td.className = 'is-primary';
            if (cell && typeof cell === 'object' && cell.nodeType) td.appendChild(cell);
            else td.textContent = cell == null ? '' : String(cell);
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });
        table.appendChild(tbody);
        container.appendChild(table);
      }

      function appendUsageStat(label, value, titleValue) {
        if (!usageStatsContainer) return;
        var card = document.createElement('div');
        card.className = 'settings-usage-stat';
        var strong = document.createElement('strong');
        strong.textContent = value;
        if (titleValue && titleValue !== value) strong.setAttribute('title', titleValue);
        var span = document.createElement('span');
        span.textContent = label;
        card.appendChild(strong);
        card.appendChild(span);
        usageStatsContainer.appendChild(card);
      }

      // Abbreviate the big number while keeping the full value available on
      // hover, so compact cards never hide the exact count.
      function setCompactStat(element, value) {
        if (!element) return;
        var number = Math.max(0, Number(value) || 0);
        var compact = formatCompactNumber(number);
        var exact = formatTokenCount(number);
        element.textContent = compact;
        if (exact !== compact) element.setAttribute('title', exact);
        else element.removeAttribute('title');
      }

      function updateIdentityStats(account, usage) {
        var chatsEl = document.getElementById('settings-stat-chats');
        var messagesEl = document.getElementById('settings-stat-messages');
        var tokensEl = document.getElementById('settings-stat-tokens');
        var sinceEl = document.getElementById('settings-member-since');
        if (account) {
          setCompactStat(chatsEl, account.conversationCount || 0);
          setCompactStat(messagesEl, account.messageCount || 0);
        }
        if (usage) setCompactStat(tokensEl, usageTotal(usage));
        if (sinceEl && account && account.memberSince) {
          sinceEl.textContent = translate('identity.memberSince', { date: formatUsageDate(account.memberSince) });
        }
      }

      function usageTaskLabel(kind) {
        if (kind === 'answer') return translate('usage.answers');
        if (kind === 'title') return translate('usage.titles');
        return translate('usage.otherTasks');
      }

      function usageTaskGroup(kind) {
        return kind === 'answer' || kind === 'title' ? kind : 'other';
      }

      function groupedUsageTasks(byTaskDetailed, byTask) {
        var source = byTaskDetailed.length ? byTaskDetailed : byTask;
        var groups = {};
        source.forEach(function (entry) {
          if (!entry) return;
          var kind = usageTaskGroup(entry.kind);
          if (!groups[kind]) {
            groups[kind] = {
              kind: kind,
              label: usageTaskLabel(kind),
              count: 0,
              inputTokens: 0,
              toolTokens: 0,
              outputTokens: 0,
              thinkingTokens: 0,
              totalTokens: 0
            };
          }
          var counts = usageCategories(entry);
          groups[kind].count += Math.max(0, Number(entry.count) || 0);
          groups[kind].inputTokens += counts.input;
          groups[kind].toolTokens += counts.tool;
          groups[kind].outputTokens += counts.output;
          groups[kind].thinkingTokens += counts.thinking;
          groups[kind].totalTokens += counts.total;
        });
        var ordered = [];
        ['answer', 'title'].forEach(function (key) {
          if (groups[key]) ordered.push(groups[key]);
        });
        if (groups.other) ordered.push(groups.other);
        return ordered;
      }

      function usageModelLabel(entry) {
        if (!entry) return translate('usage.unknownModel');
        var providerLabel = entry.providerLabel || entry.provider || '';
        var modelName = entry.model || translate('usage.unknownModel');
        return entry.label || (providerLabel && providerLabel !== 'Legacy cloud'
          ? providerLabel + ' · ' + modelName
          : modelName);
      }

      function syncUsageFilters(byModel, taskGroups) {
        if (usageFilterModel) {
          var currentModel = usageFilterModel.value || 'all';
          usageFilterModel.textContent = '';
          var allModels = document.createElement('option');
          allModels.value = 'all';
          allModels.textContent = translate('usage.filterAllModels');
          usageFilterModel.appendChild(allModels);
          var seenModels = {};
          byModel.forEach(function (entry) {
            if (!entry || !entry.model || seenModels[entry.model]) return;
            seenModels[entry.model] = true;
            var option = document.createElement('option');
            option.value = entry.model;
            option.textContent = usageModelLabel(entry);
            usageFilterModel.appendChild(option);
          });
          usageFilterModel.value = seenModels[currentModel] ? currentModel : 'all';
        }
        if (usageFilterTask) {
          var currentTask = usageFilterTask.value || 'all';
          var available = {};
          taskGroups.forEach(function (group) { available[group.kind] = true; });
          usageFilterTask.textContent = '';
          var allTasks = document.createElement('option');
          allTasks.value = 'all';
          allTasks.textContent = translate('usage.filterAllTasks');
          usageFilterTask.appendChild(allTasks);
          ['answer', 'title', 'other'].forEach(function (kind) {
            if (!available[kind]) return;
            var option = document.createElement('option');
            option.value = kind;
            option.textContent = usageTaskLabel(kind);
            usageFilterTask.appendChild(option);
          });
          usageFilterTask.value = available[currentTask] ? currentTask : 'all';
        }
      }

      function usageRangeRows(activity, daily, rangeDays) {
        var source = activity.length ? activity : daily;
        var byDate = {};
        source.forEach(function (entry) {
          if (entry && entry.date) byDate[entry.date] = entry;
        });
        var rows = [];
        var now = new Date();
        for (var offset = rangeDays - 1; offset >= 0; offset--) {
          var day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - offset));
          var key = day.toISOString().slice(0, 10);
          var counts = usageCategories(byDate[key] || {});
          rows.push({
            date: key,
            label: offset === 0
              ? translate('usage.today')
              : day.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }),
            count: Math.max(0, Number(byDate[key] && byDate[key].count) || 0),
            input: counts.input,
            tool: counts.tool,
            output: counts.output,
            thinking: counts.thinking,
            total: counts.total
          });
        }
        return rows;
      }

      function sumUsageRows(rows) {
        var totals = { input: 0, tool: 0, output: 0, thinking: 0, total: 0, tasks: 0, activeDays: 0 };
        rows.forEach(function (row) {
          totals.input += row.input;
          totals.tool += row.tool;
          totals.output += row.output;
          totals.thinking += row.thinking;
          totals.total += row.total;
          totals.tasks += row.count;
          if (row.count > 0 || row.total > 0) totals.activeDays += 1;
        });
        return totals;
      }

      function usageDetailTooltip(counts) {
        return translate('usage.inputTokensShort') + ': ' + formatCompactNumber(counts.inputTokens) +
          ' · ' + translate('usage.toolTokensShort') + ': ' + formatCompactNumber(counts.toolTokens) +
          ' · ' + translate('usage.outputTokensShort') + ': ' + formatCompactNumber(counts.outputTokens) +
          ' · ' + translate('usage.thinkingTokensShort') + ': ' + formatCompactNumber(counts.thinkingTokens);
      }

      function renderUsageStats(data) {
        lastUsageStats = data || null;
        var account = (data && data.account) || null;
        var usage = (data && data.usage) || {};
        var byModel = Array.isArray(usage.byModel) ? usage.byModel : [];
        var byTask = Array.isArray(usage.byTask) ? usage.byTask : [];
        var byTaskDetailed = Array.isArray(usage.byTaskDetailed) ? usage.byTaskDetailed : [];
        var daily = Array.isArray(usage.daily) ? usage.daily : [];
        var activity = Array.isArray(usage.activity) ? usage.activity : [];
        var totalTokens = usageTotal(usage);
        var allCategories = usageCategories(usage);
        var taskGroups = groupedUsageTasks(byTaskDetailed, byTask);
        var answerTask = byTask.find(function (entry) { return entry.kind === 'answer'; }) || null;
        var answerCount = answerTask ? Math.max(0, Number(answerTask.count) || 0) : 0;

        syncUsageFilters(byModel, taskGroups);
        updateIdentityStats(account, usage);

        if (usageStatsContainer) {
          usageStatsContainer.innerHTML = '';
          var averageTokens = answerCount ? Math.round(totalTokens / answerCount) : 0;
          appendUsageStat(translate('usage.memberSince'), account ? formatUsageDate(account.memberSince) : '—');
          appendUsageStat(
            translate('usage.chats'),
            account ? formatCompactNumber(account.conversationCount) : '—',
            account ? formatTokenCount(account.conversationCount) : ''
          );
          appendUsageStat(
            translate('usage.messages'),
            account ? formatCompactNumber(account.messageCount) : '—',
            account ? formatTokenCount(account.messageCount) : ''
          );
          appendUsageStat(
            translate('usage.aiTasks'),
            account ? formatCompactNumber(account.activityCount) : '—',
            account ? formatTokenCount(account.activityCount) : ''
          );
          appendUsageStat(
            translate('usage.totalTokens'),
            formatCompactNumber(totalTokens),
            formatTokenCount(totalTokens)
          );
          appendUsageStat(
            translate('usage.averagePerAnswer'),
            formatCompactNumber(averageTokens),
            formatTokenCount(averageTokens)
          );
          appendUsageStat(
            translate('usage.inputTokensShort'),
            formatCompactNumber(allCategories.input),
            formatTokenCount(allCategories.input)
          );
          appendUsageStat(
            translate('usage.toolTokensShort'),
            formatCompactNumber(allCategories.tool),
            formatTokenCount(allCategories.tool)
          );
          appendUsageStat(
            translate('usage.outputTokensShort'),
            formatCompactNumber(allCategories.output),
            formatTokenCount(allCategories.output)
          );
          appendUsageStat(
            translate('usage.thinkingTokensShort'),
            formatCompactNumber(allCategories.thinking),
            formatTokenCount(allCategories.thinking)
          );
        }

        if (usageUpdated) {
          usageUpdated.textContent = usage.updatedAt || totalTokens
            ? translate('usage.updated', { time: (parseServerDate(usage.updatedAt) || new Date()).toLocaleString() })
            : translate('usage.noActivity');
        }

        var rangeDays = usageFilterRange ? Math.max(1, Math.min(371, parseInt(usageFilterRange.value, 10) || 14)) : 14;
        var selectedCategory = usageFilterCategory ? usageFilterCategory.value : 'all';
        var selectedModel = usageFilterModel ? usageFilterModel.value : 'all';
        var selectedTask = usageFilterTask ? usageFilterTask.value : 'all';
        var rangeRows = usageRangeRows(activity, daily, rangeDays);
        var rangeTotals = sumUsageRows(rangeRows);
        var rangeLabel = rangeDays === 365
          ? translate('usage.range365')
          : translate('usage.lastNDays', { n: formatTokenCount(rangeDays) });
        var rangeMeta = translate('usage.rangeSummary', {
          range: rangeLabel,
          active: formatTokenCount(rangeTotals.activeDays),
          tasks: formatTokenCount(rangeTotals.tasks)
        });

        // --- Task details. Named kinds keep the server's count ordering;
        // every other kind is folded into one "Other" row.
        var visibleTasks = selectedTask === 'all'
          ? taskGroups
          : taskGroups.filter(function (group) { return group.kind === selectedTask; });
        var taskTableRows = visibleTasks.map(function (group) {
          return {
            cells: [
              group.label,
              formatTokenCount(group.count),
              formatTokenCount(group.inputTokens),
              formatTokenCount(group.toolTokens),
              formatTokenCount(group.outputTokens),
              formatTokenCount(group.thinkingTokens),
              formatTokenCount(group.totalTokens)
            ]
          };
        });
        renderSettingsTable(usageTaskTable, [
          { label: translate('usage.tableTask') },
          { label: translate('usage.tableCount'), num: true },
          { label: translate('usage.inputTokensShort'), num: true },
          { label: translate('usage.toolTokensShort'), num: true },
          { label: translate('usage.outputTokensShort'), num: true },
          { label: translate('usage.thinkingTokensShort'), num: true },
          { label: translate('usage.tableTotal'), num: true }
        ], taskTableRows, translate('usage.noTaskRows'), true);

        // --- Model details.
        var visibleModels = byModel.filter(function (entry) {
          return entry && (selectedModel === 'all' || entry.model === selectedModel);
        });
        var modelTableRows = visibleModels.map(function (entry) {
          var counts = usageCategories(entry);
          return {
            cells: [
              usageModelLabel(entry),
              formatTokenCount(counts.input),
              formatTokenCount(counts.tool),
              formatTokenCount(counts.output),
              formatTokenCount(counts.thinking),
              formatTokenCount(counts.total)
            ]
          };
        });
        renderSettingsTable(usageModelTable, [
          { label: translate('usage.tableModel') },
          { label: translate('usage.inputTokensShort'), num: true },
          { label: translate('usage.toolTokensShort'), num: true },
          { label: translate('usage.outputTokensShort'), num: true },
          { label: translate('usage.thinkingTokensShort'), num: true },
          { label: translate('usage.tableTotal'), num: true }
        ], modelTableRows, translate('usage.noModelRows'), true);

        // --- Daily details within the selected range and category.
        var detailRows = rangeRows.slice().reverse().filter(function (row) {
          if (!(row.count > 0 || row.total > 0)) return false;
          if (selectedCategory !== 'all' && !(row[selectedCategory] > 0)) return false;
          return true;
        }).map(function (row) {
          return {
            cells: [
              row.label,
              formatTokenCount(row.count),
              formatTokenCount(row.input),
              formatTokenCount(row.tool),
              formatTokenCount(row.output),
              formatTokenCount(row.thinking),
              formatTokenCount(row.total)
            ]
          };
        });
        renderSettingsTable(usageDailyTable, [
          { label: translate('usage.tableDate') },
          { label: translate('usage.tableTasks'), num: true },
          { label: translate('usage.inputTokensShort'), num: true },
          { label: translate('usage.toolTokensShort'), num: true },
          { label: translate('usage.outputTokensShort'), num: true },
          { label: translate('usage.thinkingTokensShort'), num: true },
          { label: translate('usage.tableTotal'), num: true }
        ], detailRows, translate('usage.noDailyRows'), true);

        if (usageSplitMeta) usageSplitMeta.textContent = rangeMeta;
        if (usageDailyMeta) usageDailyMeta.textContent = rangeMeta;

        if (!window.InitiumCharts) {
          [usageDailyChart, usageSplitChart, usageTaskChart, usageModelChart, usageActivityChart].forEach(function (el) {
            if (el) el.textContent = translate('usage.loading');
          });
          return;
        }

        // --- Yearly activity calendar: one square per day, shaded by the
        // number of AI tasks the account recorded that day.
        window.InitiumCharts.contributionGraph(usageActivityChart, {
          days: activity.map(function (entry) {
            if (!entry) return null;
            var tokens = usageTotal(entry);
            return {
              date: entry.date,
              value: Math.max(0, Number(entry.count) || 0),
              detail: tokens > 0
                ? formatCompactNumber(tokens) + ' ' + translate('usage.tokensSuffix')
                : ''
            };
          }),
          formatter: formatCompactNumber,
          unitLabel: translate('usage.aiTasks'),
          noValueText: translate('usage.activityNone'),
          lessLabel: translate('usage.activityLess'),
          moreLabel: translate('usage.activityMore'),
          ariaLabel: translate('usage.activityAria'),
          emptyText: translate('usage.empty')
        });

        // --- Tokens over the selected range. When one category is selected
        // the chart shows just that series so it is easy to read on its own.
        if (usageDailyTitle) {
          usageDailyTitle.textContent = rangeDays === 365
            ? translate('usage.tokensOverYear')
            : translate('usage.tokensOverRange', { n: formatTokenCount(rangeDays) });
        }
        if (usageDailyLegend) {
          usageDailyLegend.querySelectorAll('[data-category]').forEach(function (item) {
            item.hidden = selectedCategory !== 'all'
              && item.getAttribute('data-category') !== selectedCategory;
          });
        }
        var seriesDefs = selectedCategory === 'all'
          ? USAGE_CATEGORY_DEFS
          : USAGE_CATEGORY_DEFS.filter(function (def) { return def.key === selectedCategory; });
        if (!seriesDefs.length) seriesDefs = USAGE_CATEGORY_DEFS;
        var dailySeries = seriesDefs.map(function (def) {
          return {
            name: translate(def.labelKey),
            values: rangeRows.map(function (row) { return row[def.key]; }),
            color: def.color
          };
        });
        window.InitiumCharts.stackedBars(usageDailyChart, {
          labels: rangeRows.map(function (row) { return row.label; }),
          series: dailySeries,
          formatter: formatCompactNumber,
          totalLabel: translate('usage.total'),
          ariaLabel: rangeDays === 365 ? translate('usage.tokensOverYear') : translate('usage.tokensOverRange', { n: formatTokenCount(rangeDays) }),
          emptyText: translate('usage.rangeEmpty')
        });

        // --- Cumulative token breakdown for the selected range, matching the
        // four slices of the context popover.
        var splitSegments = USAGE_CATEGORY_DEFS.map(function (def) {
          return {
            label: translate(def.labelKey),
            value: rangeTotals[def.key],
            color: def.color
          };
        });
        window.InitiumCharts.donut(usageSplitChart, {
          segments: splitSegments,
          centerValue: formatCompactNumber(rangeTotals.total),
          centerLabel: translate('usage.totalTokens'),
          formatter: formatCompactNumber,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('usage.breakdownAria', {
            input: formatTokenCount(rangeTotals.input),
            tool: formatTokenCount(rangeTotals.tool),
            output: formatTokenCount(rangeTotals.output),
            thinking: formatTokenCount(rangeTotals.thinking)
          }),
          emptyText: translate('usage.rangeEmpty')
        });

        // --- Task mix chart.
        var taskItems = visibleTasks
          .filter(function (row) { return row.totalTokens > 0; })
          .map(function (row, index) {
            return {
              label: row.label,
              value: row.totalTokens,
              color: index === 0 ? 'var(--accent)' : 'var(--accent-text)',
              detail: formatCompactNumber(row.count) + ' ' + translate('usage.aiTasks'),
              tooltipDetail: usageDetailTooltip(row) + ' · ' + translate('usage.tableCount') + ': ' + formatTokenCount(row.count)
            };
          });
        window.InitiumCharts.horizontalBars(usageTaskChart, {
          items: taskItems,
          formatter: formatCompactNumber,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('usage.byTaskTitle'),
          emptyText: selectedTask === 'all' ? translate('usage.empty') : translate('usage.noTaskRows')
        });

        // --- Model mix chart.
        var modelItems = visibleModels
          .filter(function (entry) { return usageTotal(entry) > 0; })
          .map(function (entry, index) {
            var counts = usageCategories(entry);
            return {
              label: usageModelLabel(entry),
              value: counts.total,
              color: index === 0 ? 'var(--accent)' : (index === 1 ? 'var(--accent-text)' : 'var(--fg-muted)'),
              detail: formatCompactNumber(counts.input) + ' / ' + formatCompactNumber(counts.output),
              tooltipDetail: usageDetailTooltip(entry)
            };
          });
        window.InitiumCharts.horizontalBars(usageModelChart, {
          items: modelItems,
          formatter: formatCompactNumber,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('usage.byModelTitle'),
          emptyText: selectedModel === 'all' ? translate('usage.empty') : translate('usage.noModelRows')
        });
      }

      function refreshUsageStats() {
        if (!usageStatsContainer && !usageDailyChart) return Promise.resolve();
        // Throttle accidental bursts (opening the page, switching language,
        // switching category) while still letting the user see fresh data.
        if (usageInFlight) return usageInFlight;
        if (Date.now() - usageRequestedAt < 4000 && lastUsageStats) {
          renderUsageStats(lastUsageStats);
          return Promise.resolve();
        }
        usageRequestedAt = Date.now();
        usageInFlight = fetch('/api/chat/stats')
          .then(function (response) {
            if (response.ok) return response.json();
            throw new Error('stats_unavailable');
          })
          .catch(function () {
            // Older server: keep the page useful with the original usage
            // endpoint rather than showing nothing.
            return fetch('/api/chat/usage')
              .then(function (response) { return response.ok ? response.json() : Promise.reject(new Error('usage_unavailable')); })
              .then(function (data) {
                var cloud = (data.usage && data.usage.cloud) || {};
                return {
                  account: null,
                  usage: {
                    inputTokens: cloud.inputTokens || 0,
                    toolTokens: 0,
                    outputTokens: cloud.outputTokens || 0,
                    thinkingTokens: 0,
                    totalTokens: cloud.totalTokens || 0,
                    updatedAt: data.updatedAt || null,
                    byModel: (data.usage && data.usage.byModel) || [],
                    byTask: [],
                    byTaskDetailed: [],
                    daily: [],
                    activity: []
                  }
                };
              });
          })
          .then(function (data) {
            usageInFlight = null;
            renderUsageStats(data);
          })
          .catch(function () {
            usageInFlight = null;
            if (usageUpdated) usageUpdated.textContent = translate('usage.unavailable');
            if (usageStatsContainer) {
              usageStatsContainer.innerHTML = '';
              appendUsageStat(translate('usage.totalTokens'), translate('usage.unavailableCell'));
            }
            [usageDailyChart, usageSplitChart, usageTaskChart, usageModelChart, usageActivityChart].forEach(function (el) {
              if (el) el.textContent = translate('usage.unavailable');
            });
          });
        return usageInFlight;
      }

      [usageFilterRange, usageFilterCategory, usageFilterModel, usageFilterTask].forEach(function (select) {
        if (!select) return;
        select.addEventListener('change', function () {
          if (lastUsageStats) renderUsageStats(lastUsageStats);
          else refreshUsageStats();
        });
      });
      refreshUsageStats();

      // Storage panel: the sizes are estimated from the account's saved text
      // payload (messages, activity, titles, profile image) rather than the raw
      // database file, which is shared by every account.
      var storageStatsContainer = document.getElementById('settings-storage-stats');
      var storageUpdated = document.getElementById('settings-storage-updated');
      var storageTypeChart = document.getElementById('storage-type-chart');
      var storageDailyChart = document.getElementById('storage-daily-chart');
      var storageChatsChart = document.getElementById('storage-chats-chart');
      var storageDailyTitle = document.getElementById('storage-daily-title');
      var storageDailyMeta = document.getElementById('storage-daily-meta');
      var storageComponentsTable = document.getElementById('storage-components-table');
      var storageDailyTable = document.getElementById('storage-daily-table');
      var storageFilterRange = document.getElementById('storage-filter-range');
      var storageFilterType = document.getElementById('storage-filter-type');
      var storageFilterChatSort = document.getElementById('storage-filter-chat-sort');
      var storageFilterChatLimit = document.getElementById('storage-filter-chat-limit');
      var storageFilterChatSearch = document.getElementById('storage-filter-chat-search');
      var storageRequestedAt = 0;
      var storageRequestedDays = 14;
      var storageInFlight = null;
      var lastStorageStats = null;

      function formatStorageBytes(value) {
        var size = Math.max(0, Number(value) || 0);
        var units = ['B', 'KB', 'MB', 'GB', 'TB'];
        var unit = 0;
        while (size >= 1024 && unit < units.length - 1) {
          size /= 1024;
          unit += 1;
        }
        if (unit === 0) return formatTokenCount(size) + ' B';
        var digits = size >= 100 ? 0 : (size >= 10 ? 1 : 2);
        var text = size.toFixed(digits);
        if (text.indexOf('.') !== -1) text = text.replace(/0+$/, '').replace(/\.$/, '');
        return text + ' ' + units[unit];
      }

      function appendStorageStat(label, value) {
        if (!storageStatsContainer) return;
        var card = document.createElement('div');
        card.className = 'settings-usage-stat';
        var strong = document.createElement('strong');
        strong.textContent = value;
        var span = document.createElement('span');
        span.textContent = label;
        card.appendChild(strong);
        card.appendChild(span);
        storageStatsContainer.appendChild(card);
      }

      function storageBreakdownBytes(breakdown, key) {
        for (var i = 0; i < breakdown.length; i++) {
          if (breakdown[i] && breakdown[i].key === key) {
            return Math.max(0, Number(breakdown[i].bytes) || 0);
          }
        }
        return 0;
      }

      function storageBreakdownLabel(key) {
        if (key === 'messages') return translate('storage.messages');
        if (key === 'activity') return translate('storage.activity');
        if (key === 'conversations') return translate('storage.conversations');
        if (key === 'profile') return translate('storage.profile');
        if (key === 'other') return translate('storage.other');
        return key;
      }

      function storageComponentLabel(key) {
        if (key === 'account') return translate('storage.accountRow');
        if (key === 'sessions') return translate('storage.sessions');
        if (key === 'usage') return translate('storage.usageRows');
        if (key === 'settings') return translate('storage.settings');
        return storageBreakdownLabel(key);
      }

      function storagePartLabel(key) {
        var labels = {
          content: 'storage.part.content',
          images: 'storage.part.images',
          toolCalls: 'storage.part.toolCalls',
          generationTimes: 'storage.part.generationTimes',
          trace: 'storage.part.trace',
          question: 'storage.part.question',
          labels: 'storage.part.labels',
          details: 'storage.part.details',
          title: 'storage.part.title',
          titleSource: 'storage.part.titleSource',
          profileImage: 'storage.part.profileImage',
          username: 'storage.part.username',
          passwordHash: 'storage.part.passwordHash',
          accountType: 'storage.part.accountType',
          sessionId: 'storage.part.sessionId',
          sessionExpiry: 'storage.part.sessionExpiry',
          modelUsage: 'storage.part.modelUsage',
          settings: 'storage.part.settings'
        };
        return labels[key] ? translate(labels[key]) : key;
      }

      function storageComponents(data) {
        var details = data && data.details;
        var components = details && Array.isArray(details.components) ? details.components : [];
        if (components.length) return components;
        var breakdown = Array.isArray(data && data.breakdown) ? data.breakdown : [];
        return breakdown.map(function (entry) {
          return {
            key: entry.key,
            bytes: Math.max(0, Number(entry.bytes) || 0),
            count: Math.max(0, Number(entry.count) || 0),
            parts: []
          };
        });
      }

      function storageComponentByKey(components, key) {
        for (var i = 0; i < components.length; i++) {
          if (components[i] && components[i].key === key) return components[i];
        }
        return null;
      }

      function storageTypeColor(key) {
        if (key === 'messages') return 'var(--context-input)';
        if (key === 'activity') return 'var(--context-tool)';
        if (key === 'conversations') return 'var(--context-output)';
        if (key === 'profile') return 'var(--context-thinking)';
        return 'var(--fg-muted)';
      }

      function storagePartColor(index) {
        var colors = [
          'var(--context-input)',
          'var(--context-tool)',
          'var(--context-output)',
          'var(--context-thinking)',
          'var(--accent-text)',
          'var(--fg-muted)'
        ];
        return colors[index % colors.length];
      }

      function storageLabelNode(kind, text) {
        var wrap = document.createElement('span');
        var swatch = document.createElement('span');
        swatch.className = 'settings-usage-swatch';
        swatch.setAttribute('data-kind', kind || 'other');
        swatch.setAttribute('aria-hidden', 'true');
        wrap.appendChild(swatch);
        wrap.appendChild(document.createTextNode(text));
        return wrap;
      }

      function storageDayLabel(value) {
        var date = parseServerDate(value + 'T00:00:00Z');
        if (!date || isNaN(date.getTime())) return value;
        if (value === new Date().toISOString().slice(0, 10)) return translate('usage.today');
        return date.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
      }

      function storageCellSizeCount(bytes, count) {
        return translate('storage.sizeAndCount', {
          size: formatStorageBytes(bytes),
          n: formatTokenCount(count)
        });
      }

      function storageComponentRows(components, breakdown, filterType, totalBytes) {
        var rows = [];

        function pushComponent(component, className, shareBase) {
          if (!component) return;
          var bytes = Math.max(0, Number(component.bytes) || 0);
          var kind = component.key === 'profile' ? 'profile' : component.key;
          rows.push({
            className: className || '',
            cells: [
              storageLabelNode(kind, storageComponentLabel(component.key)),
              formatStorageBytes(bytes),
              formatSharePercent(bytes, shareBase),
              component.count > 0 ? formatTokenCount(component.count) : '—'
            ]
          });
          var parts = Array.isArray(component.parts) ? component.parts : [];
          if (parts.length === 1 && parts[0] && Math.max(0, Number(parts[0].bytes) || 0) === bytes) return;
          parts.forEach(function (part) {
            var partBytes = Math.max(0, Number(part && part.bytes) || 0);
            if (!partBytes) return;
            rows.push({
              className: 'is-part',
              cells: [
                storageLabelNode('part', storagePartLabel(part.key)),
                formatStorageBytes(partBytes),
                formatSharePercent(partBytes, bytes || totalBytes),
                '—'
              ]
            });
          });
        }

        if (filterType === 'all') {
          breakdown.forEach(function (entry) {
            if (!entry) return;
            if (entry.key === 'other') {
              var otherBytes = Math.max(0, Number(entry.bytes) || 0);
              rows.push({
                cells: [
                  storageLabelNode('other', storageBreakdownLabel('other')),
                  formatStorageBytes(otherBytes),
                  formatSharePercent(otherBytes, totalBytes),
                  '—'
                ]
              });
              ['account', 'sessions', 'usage', 'settings'].forEach(function (key) {
                pushComponent(storageComponentByKey(components, key), 'is-part', totalBytes);
              });
            } else {
              var component = storageComponentByKey(components, entry.key) || {
                key: entry.key,
                bytes: entry.bytes,
                count: entry.count,
                parts: []
              };
              pushComponent(component, '', totalBytes);
            }
          });
        } else if (filterType === 'other') {
          ['account', 'sessions', 'usage', 'settings'].forEach(function (key) {
            pushComponent(storageComponentByKey(components, key), '', totalBytes);
          });
        } else {
          var selected = storageComponentByKey(components, filterType) || {
            key: filterType,
            bytes: storageBreakdownBytes(breakdown, filterType),
            count: 0,
            parts: []
          };
          pushComponent(selected, '', totalBytes);
        }
        return rows;
      }

      function renderStorageStats(data) {
        lastStorageStats = data || null;
        var totalBytes = Math.max(0, Number(data && data.totalBytes) || 0);
        var counts = (data && data.counts) || {};
        var breakdown = Array.isArray(data && data.breakdown) ? data.breakdown : [];
        var components = storageComponents(data || {});
        var topChats = Array.isArray(data && data.topConversations) ? data.topConversations : [];
        var daily = Array.isArray(data && data.daily) ? data.daily : [];
        var selectedType = storageFilterType ? storageFilterType.value : 'all';

        if (storageStatsContainer) {
          storageStatsContainer.innerHTML = '';
          appendStorageStat(translate('storage.totalStored'), formatStorageBytes(totalBytes));
          appendStorageStat(translate('storage.chats'), formatTokenCount(counts.conversations));
          appendStorageStat(translate('storage.messages'), formatTokenCount(counts.messages));
          appendStorageStat(translate('storage.activityLog'), formatTokenCount(counts.activity));
          appendStorageStat(translate('storage.messageBytes'), formatStorageBytes(storageBreakdownBytes(breakdown, 'messages')));
          appendStorageStat(translate('storage.activityBytes'), formatStorageBytes(storageBreakdownBytes(breakdown, 'activity')));
          appendStorageStat(translate('storage.conversationBytes'), formatStorageBytes(storageBreakdownBytes(breakdown, 'conversations')));
          appendStorageStat(translate('storage.profilePhoto'), formatStorageBytes(storageBreakdownBytes(breakdown, 'profile')));
          appendStorageStat(translate('storage.accountSettings'), formatStorageBytes(storageBreakdownBytes(breakdown, 'other')));
        }

        if (storageUpdated) {
          if (totalBytes > 0) {
            var stamp = parseServerDate(data && data.generatedAt) || new Date();
            storageUpdated.textContent = translate('storage.updated', { time: stamp.toLocaleString() });
          } else {
            storageUpdated.textContent = translate('storage.empty');
          }
        }

        // --- Storage breakdown table, filtered by the selected data type.
        renderSettingsTable(storageComponentsTable, [
          { label: translate('storage.componentsTableType') },
          { label: translate('storage.componentsTableSize'), num: true },
          { label: translate('storage.componentsTableShare'), num: true },
          { label: translate('storage.componentsTableItems'), num: true }
        ], storageComponentRows(components, breakdown, selectedType, totalBytes), translate('storage.empty'), true);

        // --- Largest chats: filtered by search, sorted and capped by the chat
        // filters so the list can show more or fewer conversations.
        var chatQuery = storageFilterChatSearch ? storageFilterChatSearch.value.trim().toLowerCase() : '';
        var chatSort = storageFilterChatSort ? storageFilterChatSort.value : 'size';
        var chatLimit = storageFilterChatLimit ? Math.max(1, parseInt(storageFilterChatLimit.value, 10) || 8) : 8;
        var visibleChats = topChats.filter(function (entry) {
          if (!entry) return false;
          if (!chatQuery) return true;
          return String(entry.title || '').toLowerCase().indexOf(chatQuery) !== -1;
        });
        visibleChats.sort(function (a, b) {
          if (chatSort === 'messages') {
            return (Math.max(0, Number(b.messageCount) || 0) - Math.max(0, Number(a.messageCount) || 0))
              || (Math.max(0, Number(b.totalBytes) || 0) - Math.max(0, Number(a.totalBytes) || 0));
          }
          if (chatSort === 'activity') {
            return (Math.max(0, Number(b.activityCount) || 0) - Math.max(0, Number(a.activityCount) || 0))
              || (Math.max(0, Number(b.totalBytes) || 0) - Math.max(0, Number(a.totalBytes) || 0));
          }
          if (chatSort === 'recent') {
            return String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''));
          }
          return (Math.max(0, Number(b.totalBytes) || 0) - Math.max(0, Number(a.totalBytes) || 0))
            || (Math.max(0, Number(b.messageCount) || 0) - Math.max(0, Number(a.messageCount) || 0));
        });
        visibleChats = visibleChats.slice(0, chatLimit);

        // --- Daily addition feed metadata.
        var days = Math.max(1, Number(data && data.rangeDays) || daily.length || 14);
        var dailyActive = daily.filter(function (entry) {
          return entry && (Number(entry.totalBytes) > 0 || Number(entry.messageCount) > 0 ||
            Number(entry.activityCount) > 0 || Number(entry.conversationCount) > 0);
        });
        var dailyTotalBytes = 0;
        daily.forEach(function (entry) {
          if (!entry) return;
          var total = Number(entry.totalBytes);
          if (!Number.isFinite(total)) {
            total = Math.max(0, Number(entry.messageBytes) || 0)
              + Math.max(0, Number(entry.activityBytes) || 0)
              + Math.max(0, Number(entry.conversationBytes) || 0);
          }
          dailyTotalBytes += Math.max(0, total);
        });
        if (storageDailyMeta) {
          storageDailyMeta.textContent = translate('storage.rangeSummary', {
            days: formatTokenCount(dailyActive.length),
            bytes: formatStorageBytes(dailyTotalBytes)
          });
        }

        // --- Daily additions table (newest first).
        var dailyTableRows = daily.filter(function (entry) {
          return entry && (Number(entry.totalBytes) > 0 || Number(entry.messageCount) > 0 ||
            Number(entry.activityCount) > 0 || Number(entry.conversationCount) > 0);
        }).slice().reverse().map(function (entry) {
          var messageBytes = Math.max(0, Number(entry.messageBytes) || 0);
          var activityBytes = Math.max(0, Number(entry.activityBytes) || 0);
          var conversationBytes = Math.max(0, Number(entry.conversationBytes) || 0);
          var totalEntry = Number(entry.totalBytes);
          if (!Number.isFinite(totalEntry)) totalEntry = messageBytes + activityBytes + conversationBytes;
          return {
            cells: [
              storageDayLabel(entry.date),
              storageCellSizeCount(messageBytes, entry.messageCount),
              storageCellSizeCount(activityBytes, entry.activityCount),
              storageCellSizeCount(conversationBytes, entry.conversationCount),
              formatStorageBytes(totalEntry)
            ]
          };
        });
        renderSettingsTable(storageDailyTable, [
          { label: translate('storage.dailyTableDate') },
          { label: translate('storage.dailyTableMessages'), num: true },
          { label: translate('storage.dailyTableActivity'), num: true },
          { label: translate('storage.dailyTableChats'), num: true },
          { label: translate('storage.tableTotal'), num: true }
        ], dailyTableRows, translate('storage.noDailyEntries'), true);

        if (!window.InitiumCharts) {
          [storageTypeChart, storageDailyChart, storageChatsChart].forEach(function (el) {
            if (el) el.textContent = translate('storage.loading');
          });
          return;
        }

        // --- Storage by type: the full account split, or the sub-components
        // of the selected data type.
        var typeSegments = [];
        var typeCenterValue = formatStorageBytes(totalBytes);
        var typeCenterLabel = translate('storage.totalStored');
        var typeAria = translate('storage.byTypeTitle');
        if (selectedType !== 'all') {
          if (selectedType === 'other') {
            ['account', 'sessions', 'usage', 'settings'].forEach(function (key, index) {
              var component = storageComponentByKey(components, key);
              var componentBytes = component ? Math.max(0, Number(component.bytes) || 0) : 0;
              if (!(componentBytes > 0)) return;
              typeSegments.push({
                label: storageComponentLabel(key),
                value: componentBytes,
                color: storagePartColor(index)
              });
            });
            if (!typeSegments.length) {
              var otherBytes = storageBreakdownBytes(breakdown, 'other');
              if (otherBytes > 0) {
                typeSegments.push({
                  label: storageBreakdownLabel('other'),
                  value: otherBytes,
                  color: storageTypeColor('other')
                });
              }
            }
            var otherTotal = typeSegments.reduce(function (total, segment) { return total + segment.value; }, 0);
            typeCenterValue = formatStorageBytes(otherTotal);
            typeCenterLabel = storageBreakdownLabel('other');
          } else {
            var selectedComponent = storageComponentByKey(components, selectedType);
            var selectedBytes = selectedComponent
              ? Math.max(0, Number(selectedComponent.bytes) || 0)
              : storageBreakdownBytes(breakdown, selectedType);
            var selectedParts = selectedComponent && Array.isArray(selectedComponent.parts)
              ? selectedComponent.parts.filter(function (part) { return part && Number(part.bytes) > 0; })
              : [];
            if (selectedParts.length > 1) {
              typeSegments = selectedParts.map(function (part, index) {
                return {
                  label: storagePartLabel(part.key),
                  value: Math.max(0, Number(part.bytes) || 0),
                  color: storagePartColor(index)
                };
              });
            } else if (selectedBytes > 0) {
              typeSegments.push({
                label: storageBreakdownLabel(selectedType),
                value: selectedBytes,
                color: storageTypeColor(selectedType)
              });
            }
            typeCenterValue = formatStorageBytes(selectedBytes);
            typeCenterLabel = storageBreakdownLabel(selectedType);
          }
          typeAria = typeCenterLabel + ' · ' + translate('storage.byTypeTitle');
        } else {
          typeSegments = breakdown
            .filter(function (entry) { return entry && Number(entry.bytes) > 0; })
            .map(function (entry) {
              return {
                label: storageBreakdownLabel(entry.key),
                value: Math.max(0, Number(entry.bytes) || 0),
                color: storageTypeColor(entry.key)
              };
            });
        }
        window.InitiumCharts.donut(storageTypeChart, {
          segments: typeSegments,
          centerValue: typeCenterValue,
          centerLabel: typeCenterLabel,
          formatter: formatStorageBytes,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: typeAria,
          emptyText: translate('storage.empty')
        });

        // --- Largest chats: message content plus activity payload and titles.
        var chatItems = visibleChats
          .filter(function (entry) { return entry && Number(entry.totalBytes) > 0; })
          .map(function (entry, index) {
            var breakdownText = translate('storage.chatBytes', {
              messages: formatStorageBytes(entry.messageBytes),
              activity: formatStorageBytes(entry.activityBytes),
              titles: formatStorageBytes(entry.titleBytes)
            });
            var updatedText = entry.updatedAt
              ? translate('storage.chatUpdated', { time: formatUsageDate(entry.updatedAt) })
              : '';
            return {
              label: entry.title || translate('storage.unknownChat'),
              value: Math.max(0, Number(entry.totalBytes) || 0),
              color: storagePartColor(index),
              detail: translate('storage.chatDetail', { n: formatTokenCount(entry.messageCount) }),
              tooltipDetail: updatedText ? updatedText + ' · ' + breakdownText : breakdownText
            };
          });
        window.InitiumCharts.horizontalBars(storageChatsChart, {
          items: chatItems,
          formatter: formatStorageBytes,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('storage.chatsTitle'),
          emptyText: chatQuery ? translate('storage.noChatMatches') : translate('storage.empty')
        });

        // --- Additions over the selected range, split into messages, the
        // activity log and chat titles. The server pads the window so the
        // bars always line up.
        if (storageDailyTitle) {
          storageDailyTitle.textContent = days === 365
            ? translate('storage.dataAddedYear')
            : translate('storage.dataAddedRange', { n: formatTokenCount(days) });
        }
        var labels = [];
        var messageValues = [];
        var activityValues = [];
        var conversationValues = [];
        daily.forEach(function (entry) {
          if (!entry) return;
          labels.push(storageDayLabel(entry.date));
          messageValues.push(Math.max(0, Number(entry.messageBytes) || 0));
          activityValues.push(Math.max(0, Number(entry.activityBytes) || 0));
          conversationValues.push(Math.max(0, Number(entry.conversationBytes) || 0));
        });
        window.InitiumCharts.stackedBars(storageDailyChart, {
          labels: labels,
          series: [
            { name: translate('storage.messages'), values: messageValues, color: 'var(--context-input)' },
            { name: translate('storage.activity'), values: activityValues, color: 'var(--context-tool)' },
            { name: translate('storage.conversations'), values: conversationValues, color: 'var(--context-output)' }
          ],
          formatter: formatStorageBytes,
          totalLabel: translate('storage.totalStored'),
          ariaLabel: days === 365 ? translate('storage.dataAddedYear') : translate('storage.dataAddedRange', { n: formatTokenCount(days) }),
          emptyText: translate('storage.noRecent')
        });
      }

      function refreshStorageStats(force) {
        if (!storageStatsContainer && !storageTypeChart) return Promise.resolve();
        var days = storageFilterRange
          ? Math.max(1, Math.min(371, parseInt(storageFilterRange.value, 10) || 14))
          : 14;
        if (storageInFlight) {
          if (!force) return storageInFlight;
          return storageInFlight.then(function () {
            return refreshStorageStats(true);
          }, function () {
            return refreshStorageStats(true);
          });
        }
        if (!force && days === storageRequestedDays && Date.now() - storageRequestedAt < 4000 && lastStorageStats) {
          renderStorageStats(lastStorageStats);
          return Promise.resolve();
        }
        storageRequestedAt = Date.now();
        storageRequestedDays = days;
        storageInFlight = fetch('/api/chat/storage?days=' + encodeURIComponent(days) + '&limit=50', { cache: 'no-store' })
          .then(function (response) {
            if (response.ok) return response.json();
            throw new Error('storage_unavailable');
          })
          .then(function (data) {
            storageInFlight = null;
            renderStorageStats(data);
          })
          .catch(function () {
            storageInFlight = null;
            if (storageUpdated) storageUpdated.textContent = translate('storage.unavailable');
            if (storageStatsContainer) {
              storageStatsContainer.innerHTML = '';
              appendStorageStat(translate('storage.totalStored'), translate('usage.unavailableCell'));
            }
            [storageTypeChart, storageDailyChart, storageChatsChart].forEach(function (el) {
              if (el) el.textContent = translate('storage.unavailable');
            });
            if (storageComponentsTable) storageComponentsTable.textContent = translate('storage.unavailable');
            if (storageDailyTable) storageDailyTable.textContent = translate('storage.unavailable');
          });
        return storageInFlight;
      }

      if (storageFilterRange) {
        storageFilterRange.addEventListener('change', function () {
          refreshStorageStats(true);
        });
      }
      [storageFilterType, storageFilterChatSort, storageFilterChatLimit].forEach(function (select) {
        if (!select) return;
        select.addEventListener('change', function () {
          if (lastStorageStats) renderStorageStats(lastStorageStats);
          else refreshStorageStats();
        });
      });
      if (storageFilterChatSearch) {
        storageFilterChatSearch.addEventListener('input', function () {
          if (lastStorageStats) renderStorageStats(lastStorageStats);
          else refreshStorageStats();
        });
      }

      // Service status, adapted from Simplicity's status page. The server
      // caches checks for 30 seconds, so the UI never polls faster than the
      // cache can change.
      var statusBanner = document.getElementById('settings-status-banner');
      var statusBannerState = document.getElementById('settings-status-banner-state');
      var statusRows = document.getElementById('settings-status-rows');
      var statusRowDatabase = document.getElementById('settings-status-row-database');
      var statusRowModel = document.getElementById('settings-status-row-model');
      var statusChecked = document.getElementById('settings-status-checked');
      var statusRefreshBtn = document.getElementById('settings-status-refresh');
      var statusLastCheckedAt = null;
      var STATUS_GLYPH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 12.5l5 5 10-11"/></svg>';
      var STATUS_KEYS = {
        operational: 'status.operational',
        degraded: 'status.degraded',
        not_operational: 'status.not_operational',
        unknown: 'status.unknown'
      };

      function statusWord(state) {
        return translate(STATUS_KEYS[state] || 'status.unknown');
      }

      function setStatusGlyphs() {
        [statusBanner, statusRowDatabase, statusRowModel].forEach(function (element) {
          if (!element) return;
          var glyph = element.querySelector('.settings-status-glyph');
          if (glyph) glyph.innerHTML = STATUS_GLYPH;
        });
      }
      setStatusGlyphs();

      function setStatusRow(row, component) {
        if (!row) return;
        var state = component && component.status && STATUS_KEYS[component.status] ? component.status : 'unknown';
        row.setAttribute('data-state', state);
        var word = row.querySelector('.settings-status-state');
        if (word) word.textContent = statusWord(state);
      }

      function statusAgo(iso) {
        var then = new Date(iso).getTime();
        if (isNaN(then)) return '';
        var seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
        if (seconds < 10) return translate('status.checkedNow');
        if (seconds < 60) return translate('status.checkedSeconds', { n: seconds });
        var minutes = Math.round(seconds / 60);
        return minutes === 1 ? translate('status.checkedMinute') : translate('status.checkedMinutes', { n: minutes });
      }

      function tickStatusChecked() {
        if (!statusChecked || !statusLastCheckedAt) return;
        statusChecked.textContent = statusAgo(statusLastCheckedAt);
      }

      function renderStatus(data) {
        statusLastCheckedAt = data.checkedAt;
        var overall = STATUS_KEYS[data.overall] ? data.overall : 'unknown';
        if (statusBanner) statusBanner.className = 'settings-status-banner state-' + overall;
        if (statusBannerState) statusBannerState.textContent = statusWord(overall);
        if (statusRows) statusRows.hidden = false;
        var database = null;
        var model = null;
        (data.components || []).forEach(function (component) {
          if (component.id === 'database') database = component;
          if (component.id === 'model') model = component;
        });
        setStatusRow(statusRowDatabase, database);
        setStatusRow(statusRowModel, model);
        if (statusRefreshBtn) statusRefreshBtn.disabled = false;
        tickStatusChecked();
      }

      function renderStatusUnreachable() {
        statusLastCheckedAt = null;
        if (statusBanner) statusBanner.className = 'settings-status-banner state-unknown';
        if (statusBannerState) statusBannerState.textContent = statusWord('unknown');
        if (statusRows) statusRows.hidden = true;
        if (statusRefreshBtn) statusRefreshBtn.disabled = false;
        if (statusChecked) statusChecked.textContent = translate('status.unreachable');
      }

      function refreshServiceStatus() {
        if (!statusBanner) return;
        if (statusRefreshBtn) statusRefreshBtn.disabled = true;
        return fetch('/api/health', { cache: 'no-store' })
          .then(function (response) { return response.ok ? response.json() : Promise.reject(new Error('Health check failed.')); })
          .then(function (data) {
            if (!data || !data.status) throw new Error('Unexpected response.');
            renderStatus(data.status);
          })
          .catch(renderStatusUnreachable);
      }

      if (statusRefreshBtn) {
        statusRefreshBtn.addEventListener('click', refreshServiceStatus);
      }
      setInterval(tickStatusChecked, 5000);
      // Background tabs do not poll; the next regular interval catches up.
      // Background tabs and closed settings do not poll; the next open or
      // manual check catches up.
      setInterval(function () {
        if (document.visibilityState === 'visible' &&
            settingsOverlay && settingsOverlay.classList.contains('is-visible') &&
            activeSettingsCategory === 'status') {
          refreshServiceStatus();
        }
      }, 31000);

      function setTheme(theme) {
        /* Belt-and-braces: only light/dark are real themes. Anything else
           (null from a stray data-* read, a typo in a new button) would write
           data-theme="<junk>", which matches neither html[data-theme="light"]
           nor html[data-theme="dark"] and silently drops the whole page onto
           the :root light palette. */
        if (theme !== 'light' && theme !== 'dark') return;
        document.documentElement.setAttribute('data-theme', theme);
        themeChoices.forEach(function (choice) {
          choice.setAttribute('aria-pressed', choice.getAttribute('data-theme-option') === theme ? 'true' : 'false');
        });
        if (window.initiumSetThemeCookie) window.initiumSetThemeCookie(theme);
      }

      themeChoices.forEach(function (choice) {
        choice.addEventListener('click', function () {
          setTheme(choice.getAttribute('data-theme-option'));
        });
      });
      setTheme(document.documentElement.getAttribute('data-theme') || 'light');

      if (settingsLogoutBtn) {
        settingsLogoutBtn.addEventListener('click', function () {
          fetch('/api/auth/logout', { method: 'POST' }).then(function () {
            window.location.href = '/login.html';
          });
        });
      }

      var LAST_CONVERSATION_COOKIE = 'initium-last-conversation';

      function setLastConversationCookie(conversationId) {
        var date = new Date();
        date.setTime(date.getTime() + 30 * 24 * 60 * 60 * 1000);
        document.cookie = LAST_CONVERSATION_COOKIE + '=' + encodeURIComponent(conversationId) + '; expires=' + date.toUTCString() + '; path=/; SameSite=Lax';
      }

      function getLastConversationCookie() {
        var match = document.cookie.match(new RegExp('(?:^|; )' + LAST_CONVERSATION_COOKIE + '=([^;]*)'));
        return match ? decodeURIComponent(match[1]) : null;
      }

      function clearLastConversationCookie() {
        document.cookie = LAST_CONVERSATION_COOKIE + '=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; SameSite=Lax';
      }

      function getConversationIdFromUrl() {
        var match = window.location.pathname.match(/^\/chat\/([^/]+)\/?$/);
        return match ? decodeURIComponent(match[1]) : null;
      }

      // The overlay's dead step is still the current one: a URL update
      // consumes it, so a closed overlay never leaves a step in the history.
      function overlayConsumeStaleEntry() {
        if (overlayEntryState !== 'stale') return false;
        overlayEntryState = 'none';
        overlayEntryToken = null;
        return true;
      }

      function updateUrlForConversation(conversationId, pushState) {
        var url = '/chat/' + conversationId;
        /* An overlay that closed itself (the drawer, when a conversation is
           opened) leaves its step current; converting this push into a
           replace consumes that step, so Back returns to the previous
           conversation instead of to a leftover overlay step. */
        var stale = overlayConsumeStaleEntry();
        var replaceInsteadOfPush = pushState && stale;
        if (window.location.pathname === url) {
          // Already there - but the leftover overlay step still gets scrubbed
          // so a later Back press does not land on overlay state.
          if (replaceInsteadOfPush || stale) window.history.replaceState({ conversationId: conversationId }, '', url);
          return;
        }
        if (replaceInsteadOfPush || !pushState) {
          window.history.replaceState({ conversationId: conversationId }, '', url);
        } else {
          window.history.pushState({ conversationId: conversationId }, '', url);
        }
      }

      function updateUrlForNewChat(pushState) {
        var stale = overlayConsumeStaleEntry();
        var replaceInsteadOfPush = pushState && stale;
        if (window.location.pathname === '/chat.html' || window.location.pathname === '/chat') {
          if (replaceInsteadOfPush || stale) window.history.replaceState({ conversationId: null }, '', '/chat.html');
          return;
        }
        if (replaceInsteadOfPush || !pushState) {
          window.history.replaceState({ conversationId: null }, '', '/chat.html');
        } else {
          window.history.pushState({ conversationId: null }, '', '/chat.html');
        }
      }

      function historyTitleFor(conversationId) {
        // Prefer the title store: the sidebar row is only a mirror of it, and
        // it can be missing for a conversation that was never listed.
        var stored = currentTitleFor(conversationId);
        if (stored) return stored;
        var item = historyList.querySelector('.history-item[data-id="' + conversationId + '"] .history-item-title');
        if (!item) return null;
        // The sidebar title holds two marquee copies; read only the first.
        var firstText = item.querySelector('.history-item-title-text');
        return firstText ? firstText.textContent : item.textContent;
      }

      window.addEventListener('popstate', function (event) {
        /* The overlay manager runs first and says whether this pop closed an
           overlay (the drawer, the chat options popup, a dialog, the
           settings panel) or was a real navigation. An overlay pop restores
           the view that was already showing, so it must not be read as one. */
        if (overlayPopConsumed) { overlayPopConsumed = false; return; }
        var urlConversationId = (event.state && event.state.conversationId) || getConversationIdFromUrl();
        if (urlConversationId) {
          if (urlConversationId !== currentConversationId) openConversation(urlConversationId, { pushState: false, title: historyTitleFor(urlConversationId) });
        } else if (currentConversationId !== null) {
          startNewChat({ pushState: false });
        }
      });

      var urlConversationId = getConversationIdFromUrl();
      setChatLoading(true);
      loadHistoryList(urlConversationId);
      if (urlConversationId) openConversation(urlConversationId, { pushState: false });
      else setChatLoading(false);

      // Keeps the sidebar's working dots honest for turns running in another
      // tab or started before this page loaded. Background tabs skip the poll
      // and catch up as soon as they are visible again.
      setInterval(function () {
        if (document.visibilityState === 'visible') syncActiveTurns();
      }, ACTIVE_TURNS_POLL_MS);
      document.addEventListener('visibilitychange', function () {
        if (document.visibilityState === 'visible') syncActiveTurns();
      });
    })();
