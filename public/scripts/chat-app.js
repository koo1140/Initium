(function () {
      var form = document.getElementById('chat-form');
      var input = document.getElementById('chat-input');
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

      /* ---------- Operation counter (the header pill) ----------
         The pill on the right of the header shows what the assistant is
         doing and how much work the open chat has had, both at once while
         anything is running:

           working:  "[loader] 2 Tasks  [check-check] 4"
           done:     "[check-check] 4"

         An "operation" is one piece of assistant work: the answer itself
         (which now carries its highlight and follow-up chips) and the
         generated chat title. The counter is kept per chat and stored with
         the chat, so it travels with the conversation - switching chats
         shows that chat's own number, and coming back to it shows the same
         number again.

         Two things are at work here:
           - the total, one per operation, kept per chat (opsTotals)
           - the list of operations running right now (opsActive). It is
             what the pill counts ("2 Tasks") and what the floating menu
             it opens lists, one spinner and name per operation.
         The loader and the tasks label sit on screen while that list has
         members and are gone again as soon as the last one fades out;
         with no chat open the whole pill steps out of the way. */
      var activityToggle = document.getElementById('activity-toggle');
      var activityLabel = document.getElementById('activity-label');
      var activityLoader = document.getElementById('activity-loader');
      var activityContext = document.getElementById('activity-context');
      var activityContextRingSlices = activityContext
        ? activityContext.querySelectorAll('.chat-top-activity-ring-track[data-context-kind]')
        : [];
      var activityContextTokens = document.getElementById('activity-context-tokens');
      var activityContextPercent = document.getElementById('activity-context-percent');
      var activityContextHeadValue = document.getElementById('activity-context-head-value');
      var activityContextChart = document.getElementById('activity-context-chart');
      var activityContextLegend = document.getElementById('activity-context-legend');
      var activityMenu = document.getElementById('activity-menu');
      var activityActiveList = document.getElementById('activity-active-list');
      var activityHistoryList = document.getElementById('activity-history-list');
      var activityEmpty = document.getElementById('activity-empty');
      var activityHistoryEmpty = document.getElementById('activity-history-empty');
      var activityDetail = document.getElementById('activity-detail');
      // The popup lives in the page shell, but an older cached shell may not
      // contain it. Build it when absent so a new script never becomes a
      // silent no-op just because the HTML around it is a version behind.
      if (!activityDetail && document.body) {
        activityDetail = document.createElement('div');
        activityDetail.className = 'activity-detail-overlay';
        activityDetail.id = 'activity-detail';
        activityDetail.hidden = true;
        activityDetail.style.display = 'none';
        activityDetail.innerHTML =
          '<div class="activity-detail-card" role="dialog" aria-modal="true" aria-labelledby="activity-detail-title">' +
            '<div class="activity-detail-head">' +
              '<div class="activity-detail-heading">' +
                '<p class="activity-detail-kicker" id="activity-detail-kicker">Activity</p>' +
                '<h2 class="activity-detail-title" id="activity-detail-title">Details</h2>' +
              '</div>' +
              '<button class="activity-detail-close" id="activity-detail-close" type="button" aria-label="Close activity details">' +
                '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2l12 12M14 2L2 14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>' +
              '</button>' +
            '</div>' +
            '<div class="activity-detail-status-row">' +
              '<span class="activity-detail-status" id="activity-detail-status" data-status="success">Completed</span>' +
              '<span class="activity-detail-stamp" id="activity-detail-stamp"></span>' +
            '</div>' +
            '<div class="activity-detail-body" id="activity-detail-body"></div>' +
          '</div>';
        document.body.appendChild(activityDetail);
      }
      var activityDetailClose = document.getElementById('activity-detail-close');
      var activityDetailKicker = document.getElementById('activity-detail-kicker');
      var activityDetailTitle = document.getElementById('activity-detail-title');
      var activityDetailStatus = document.getElementById('activity-detail-status');
      var activityDetailStamp = document.getElementById('activity-detail-stamp');
      var activityDetailBody = document.getElementById('activity-detail-body');

      // The message-level activity popup. It is the pill's menu narrowed to
      // one turn: same surface, same rows, same detail popup - only the list
      // is filtered to the assistant message the "View activity" button sits
      // under. It is built on demand and parked in chatMain, where the pill's
      // own menu lives, so both popups share one positioning system.
      var turnActivityMenu = null;
      var turnActivityMenuOpen = false;
      var turnActivityAnchor = null;
      var turnActivityRow = null;
      var turnActivityPaint = '';

      // The two header pills are moved out of the 66px header strip and into
      // the chat main box, so they can be snapped to any corner of the
      // conversation area. The header stays as a spacer; the pills float
      // above the content and can travel to the bottom without the header
      // box clipping them.
      if (chatMain) {
        [chatTopLeftPill, activityToggle].forEach(function (pill) {
          if (!pill || pill.parentElement === chatMain) return;
          chatMain.appendChild(pill);
          pill.classList.add('chat-corner-pill');
        });
        if (activityMenu && activityMenu.parentElement !== chatMain) {
          chatMain.appendChild(activityMenu);
        }
        if (chatTopLeftPill) chatTopLeftPill.setAttribute('data-pill', 'left');
        if (activityToggle) activityToggle.setAttribute('data-pill', 'activity');
      }

      // ---------- Movable header pills ----------
      // Each pill can live in any of the four corners of the chat area. The
      // order array only matters when both share a corner: the first one is
      // the one nearest the corner. The choice is local to this browser.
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

      // Hide an element with the hidden attribute. The loader is an SVG
      // element, and an SVG element has no .hidden property - setting one
      // on it would leave the icon on screen for good. The attribute is
      // the only thing that hides it.
      function setHidden(element, hidden) {
        if (!element) return;
        if (hidden) element.setAttribute('hidden', '');
        else element.removeAttribute('hidden');
      }

      var opsTotals = {};         // conversationId -> operations run for it
      var opsOrphanTotal = 0;     // operations run before the chat existed
      var opsSaveTimers = {};     // conversationId -> pending save timer
      // The context window the meter divides by. The conversation response
      // carries the server's current budget; activity rows repeat it for the
      // turn that produced them. The fallback matches the server default so
      // a brand-new chat has a sane denominator before its first answer.
      var contextWindowTokens = 1000000;
      // The operations running right now, in the order they started. They
      // are what the pill counts and what its menu lists: each carries its
      // own row, and a finished one drifts out rather than vanishing.
      var opsActive = [];
      var opsNextId = 1;          // ids handed to those operations
      var opsMenuOpen = false;    // the floating menu is showing
      var opsMenuPaint = '';      // the list shape the menu was last drawn with
      // Completed work, newest first, kept per conversation. The activity
      // panel shows this below the running tasks; it survives switching
      // chats because the key is the conversation the work belonged to.
      var opsHistory = {};
      var opsHistoryLimit = 40;
      var opsOrphanHistoryKey = '__orphan';
      var OPS_HISTORY_KEY = 'initium-activity-history';
      var opsHistorySaveTimer = null;
      try {
        var storedHistory = JSON.parse(localStorage.getItem(OPS_HISTORY_KEY) || 'null');
        if (storedHistory && typeof storedHistory === 'object' && !Array.isArray(storedHistory)) {
          Object.keys(storedHistory).forEach(function (key) {
            if (Array.isArray(storedHistory[key])) opsHistory[key] = storedHistory[key].slice(0, opsHistoryLimit);
          });
        }
      } catch (error) {
        // A corrupt history is just dropped; the menu still works live.
      }

      // localStorage is only a cache of what the server already owns. Long
      // model output is compacted here so a chatty account cannot exhaust the
      // browser's storage and silently lose the timestamps as well.
      function opsStorableDetails(value, depth) {
        if (value == null) return value;
        if (typeof value === 'string') {
          return value.length > 600 ? value.slice(0, 600) + '…' : value;
        }
        if (typeof value !== 'object' || depth > 4) return value;
        if (Array.isArray(value)) {
          return value.slice(0, 12).map(function (item) { return opsStorableDetails(item, depth + 1); });
        }
        var result = {};
        Object.keys(value).slice(0, 40).forEach(function (key) {
          result[key] = opsStorableDetails(value[key], depth + 1);
        });
        return result;
      }

      function saveOpsHistory() {
        if (opsHistorySaveTimer) clearTimeout(opsHistorySaveTimer);
        opsHistorySaveTimer = setTimeout(function () {
          opsHistorySaveTimer = null;
          try {
            var stored = {};
            Object.keys(opsHistory).forEach(function (key) {
              stored[key] = (opsHistory[key] || []).slice(0, opsHistoryLimit).map(function (entry) {
                var copy = {};
                Object.keys(entry).forEach(function (field) { copy[field] = entry[field]; });
                copy.details = opsStorableDetails(entry.details, 0);
                return copy;
              });
            });
            localStorage.setItem(OPS_HISTORY_KEY, JSON.stringify(stored));
          } catch (error) {
            // Storage is best-effort.
          }
        }, 250);
      }

      // The names a menu row reads. One entry per kind of assistant work.
      var opsLabels = {
        answer: 'AI response',
        suggestions: 'Follow-up suggestions',
        highlight: 'Highlight pass',
        title: 'Title generation',
        retry: 'Retry',
      };

      function opsTotalFor(conversationId) {
        if (conversationId) return opsTotals[conversationId] || 0;
        return opsOrphanTotal;
      }

      // What the pill says. The context meter is the resting state; while
      // work is running the loader and the task count sit in front of it:
      //
      //   working:  "[loader] 2 Tasks  [ring] 82k 31.2%"
      //   done:     "[ring] 82k 31.2%"
      //
      // With no chat open there is nothing to measure at all, so the whole
      // pill steps out of the way until a new chat has a first message to
      // work on - and a pill with nothing to say is no menu trigger either,
      // so it stops being one (see setOpsMenuOpen). The meter itself is
      // painted by paintContextUsage().
      function paintOpsLabel() {
        if (!activityToggle) return;
        var busy = opsActive.length > 0;
        var hasChat = contextMeterHasChat();
        var nothing = !busy && !hasChat;
        setHidden(activityToggle, nothing);
        if (nothing && opsMenuOpen) setOpsMenuOpen(false);
        setHidden(activityLoader, !busy);
        setHidden(activityLabel, !busy);
        setHidden(activityContext, !hasChat);
        activityLabel.textContent = busy
          ? opsActive.length + ' Task' + (opsActive.length === 1 ? '' : 's')
          : '';
        if (typeof layoutPills === 'function') layoutPills();
      }

      // The floating menu's rows. Drawn only when the list's shape changes
      // - the tally can tick every 160ms, but the rows do not follow that;
      // they follow operations starting and ending. A row that has finished
      // keeps its place for a beat (is-ending fades it) before it is taken
      // out for good, so the menu never stutters while one job hands over
      // to the next.
      function opsHistoryFor(conversationId) {
        var key = conversationId || opsOrphanHistoryKey;
        if (!opsHistory[key]) opsHistory[key] = [];
        return opsHistory[key];
      }

      function opsFormatDuration(ms) {
        var value = Math.max(0, Number(ms) || 0);
        // Sub-second work is common for the enhancement passes; showing "0s"
        // would hide the difference between a fast title and a slow one.
        if (value < 1000) return Math.round(value) + 'ms';
        var seconds = value / 1000;
        if (seconds < 10) return (Math.round(seconds * 10) / 10) + 's';
        var whole = Math.round(seconds);
        if (whole < 60) return whole + 's';
        var minutes = Math.floor(whole / 60);
        return minutes + 'm ' + (whole % 60) + 's';
      }

      // Every activity row now carries a real timestamp. The server sends ISO
      // strings; local fallback rows use millisecond numbers. Both go through
      // the same parser so a clock in the popup matches the chat's own times.
      function opsAsDate(value) {
        if (value == null) return null;
        if (value instanceof Date) return isNaN(value.getTime()) ? null : value;
        if (typeof value === 'number') {
          var fromNumber = new Date(value);
          return isNaN(fromNumber.getTime()) ? null : fromNumber;
        }
        return parseServerDate(value);
      }

      function opsFormatClock(value) {
        var date = opsAsDate(value);
        if (!date) return '';
        return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      }

      function opsFormatStamp(value) {
        var date = opsAsDate(value);
        if (!date) return '';
        return date.toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' });
      }

      var ACTIVITY_STATUS_FALLBACK = {
        success: 'Completed',
        failed: 'Failed',
        rejected: 'Rejected',
        empty: 'No result',
        retried: 'Retried',
        requested: 'Retry requested',
        skipped: 'Skipped',
        question: 'Question',
        running: 'Running',
      };

      function activityStatusLabel(status) {
        var key = 'activity.status.' + (status || 'success');
        var translated = translate(key);
        return translated === key
          ? (ACTIVITY_STATUS_FALLBACK[status] || ACTIVITY_STATUS_FALLBACK.success)
          : translated;
      }

      function activityStatusIcon(status) {
        if (status === 'failed' || status === 'rejected') {
          return '<svg class="activity-check" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
            ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M12 9v4"/><path d="M12 17h.01"/>' +
            '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"/></svg>';
        }
        if (status === 'empty' || status === 'skipped') {
          return '<svg class="activity-check" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
            ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></svg>';
        }
        if (status === 'retried' || status === 'requested') {
          return '<svg class="activity-check" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
            ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
            '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
        }
        return '<svg class="activity-check" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
          ' stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg>';
      }

      // Server rows and local fallbacks share one shape. A local row (the
      // stream died before the server's record arrived) still has a status
      // and timestamps, but its token fields stay null rather than pretending
      // a zero.
      function opsNormalizeActivity(record) {
        if (!record || !record.kind) return null;
        var startedAt = record.startedAt || record.started_at || null;
        var finishedAt = record.finishedAt || record.finished_at || null;
        var rawInput = record.inputTokens != null ? record.inputTokens : record.input_tokens;
        var rawOutput = record.outputTokens != null ? record.outputTokens : record.output_tokens;
        var durationMs = Number(record.durationMs != null ? record.durationMs : record.duration_ms);
        if (!isFinite(durationMs)) {
          var startDate = opsAsDate(startedAt);
          var endDate = opsAsDate(finishedAt);
          durationMs = startDate && endDate ? Math.max(0, endDate.getTime() - startDate.getTime()) : 0;
        }
        // Older answer rows were written before the message id had its own
        // column, but the same id is already inside their details. Fall back
        // to it so a reloaded turn can still find its activity.
        var detailMessageId = record.details && typeof record.details === 'object'
          ? record.details.messageId
          : null;
        var details = {};
        if (record.details && typeof record.details === 'object') {
          Object.keys(record.details).forEach(function (key) { details[key] = record.details[key]; });
        }
        // The server keeps the context window snapshot in its own column so
        // long tool traces cannot truncate it away. Fold it back into details
        // for every existing consumer and expose it directly too.
        var context = record.context && typeof record.context === 'object'
          ? record.context
          : (details.context && typeof details.context === 'object' ? details.context : null);
        if (context) details.context = context;
        return {
          id: String(record.id || ('activity-' + Date.now() + '-' + Math.random().toString(36).slice(2))),
          conversationId: record.conversationId || record.conversation_id || null,
          messageId: record.messageId || record.message_id || detailMessageId || null,
          kind: record.kind,
          label: record.label || opsLabels[record.kind] || record.kind,
          status: record.status || 'success',
          inputTokens: rawInput == null || rawInput === '' ? null : Math.max(0, Number(rawInput) || 0),
          outputTokens: rawOutput == null || rawOutput === '' ? null : Math.max(0, Number(rawOutput) || 0),
          startedAt,
          finishedAt,
          durationMs: Math.max(0, durationMs),
          details,
          context,
          source: record.source || null,
        };
      }

      // ---------- Context window meter ----------
      // The pill answers one question: how full is the chat model's context
      // window for the current (or last) request? The latest answer is the
      // best reading we have: its context.windowInput/windowTool come from the
      // provider's usage report for the last round of that turn, and
      // windowOutput is that round's output. Those are window contents, not
      // the turn's token cost (which is what inputTokens/outputTokens store),
      // so the meter stays on the prompt size instead of growing with every
      // round in the turn. Tool payloads are carved out of the prompt total so
      // the chart can show them as their own slice without double-counting.
      // Title generation is a separate model call and is not part of this
      // window, so its tokens never enter this meter.
      //
      // A new turn can legitimately read smaller than the previous one: the
      // server sends saved message text on the next turn, not the previous
      // turn's tool calls/results. Tool payloads are transient prompt material.
      var CONTEXT_PARTS = ['input', 'output', 'tool'];
      // The system prompt and tool schemas travel with every chat request and
      // are part of the provider's prompt count, but they are not messages.
      // This is the observed overhead for a minimal request; the first real
      // usage reading replaces the estimate as soon as the round completes.
      var PROMPT_OVERHEAD_TOKENS = 2200;

      function contextEstimateTokens(value) {
        var text;
        try {
          text = typeof value === 'string' ? value : JSON.stringify(value == null ? '' : value);
        } catch (error) {
          text = '';
        }
        if (!text) return 0;
        return Math.max(1, Math.ceil(text.length / 4));
      }

      // Newer answer rows carry the server's estimate directly. Older rows
      // are estimated here from the tool trace stored with them, using the
      // same one-token-per-four-characters rule the server uses.
      function contextToolTokens(entry) {
        var details = entry && entry.details;
        if (!details || typeof details !== 'object') return 0;
        var reported = Number(details.toolTokens);
        if (isFinite(reported) && reported >= 0) return reported;
        if (!Array.isArray(details.tools)) return 0;
        return details.tools.reduce(function (total, tool) {
          return total + contextEstimateTokens({ args: tool && tool.args, result: tool && tool.result });
        }, 0);
      }

      function contextLimitFor(answer) {
        // A running turn reports the window it is actually sending against.
        // An older answer's stored budget must not keep the denominator stale
        // for the rest of the turn.
        if (liveContext && liveContext.prompt && liveContext.prompt.max > 0) {
          return liveContext.prompt.max;
        }
        var answerContext = answer && (answer.context || (answer.details && answer.details.context));
        var fromAnswer = answerContext ? Number(answerContext.maxTokens) : NaN;
        if (isFinite(fromAnswer) && fromAnswer > 0) return fromAnswer;
        var fromConversation = Number(contextWindowTokens);
        return isFinite(fromConversation) && fromConversation > 0 ? fromConversation : 100000;
      }

      // Usage totals on an answer are the sum of every model call in the turn.
      // That is the cost, not the window. Newer rows also store the last prompt
      // the meter painted, so the pill does not jump when the reply lands.
      // Older rows have no snapshot and keep the usage-based reading.
      function contextWindowReading(answer) {
        var context = answer && (answer.context || (answer.details && answer.details.context));
        if (!context || typeof context !== 'object') return null;
        var input = Number(context.windowInput);
        var tool = Number(context.windowTool);
        if (!isFinite(input) && !isFinite(tool)) return null;
        return {
          input: Math.max(0, isFinite(input) ? input : 0),
          tool: Math.max(0, isFinite(tool) ? tool : 0),
          output: isFinite(Number(context.windowOutput)) ? Math.max(0, Number(context.windowOutput)) : null,
        };
      }

      // Older activity rows kept the window snapshot inside `details`, and
      // some of those rows were truncated before the snapshot moved to its
      // own column. When there is no reading at all, estimate the prompt from
      // the transcript that is already loaded instead of presenting the
      // turn's cumulative token cost as if it fit in the window.
      function estimateMessageContext(message, includeContent) {
        var input = includeContent ? contextEstimateTokens(message && message.content) : 0;
        var tool = 0;
        var trace = message && Array.isArray(message.trace) ? message.trace : null;
        if (trace) {
          trace.forEach(function (entry) {
            if (!entry) return;
            if (entry.type === 'tool' && entry.call) {
              tool += contextEstimateTokens({ args: entry.call.args, result: entry.call.result });
            } else if (entry.type === 'text' && entry.content) {
              input += contextEstimateTokens(entry.content);
            }
          });
        } else if (message && Array.isArray(message.toolCalls)) {
          message.toolCalls.forEach(function (call) {
            tool += contextEstimateTokens({ args: call && call.args, result: call && call.result });
          });
        }
        return { input: input, tool: tool };
      }

      function estimatedConversationContext() {
        var messages = conversationMessageSnapshots[currentConversationId];
        if (!Array.isArray(messages) || !messages.length) return null;
        var latestAnswer = -1;
        for (var i = messages.length - 1; i >= 0; i--) {
          if (messages[i] && messages[i].role === 'assistant') {
            latestAnswer = i;
            break;
          }
        }
        if (latestAnswer < 0) return null;
        // The system prompt and tool schemas travel with every request but are
        // not messages. A small constant keeps the estimate from starting at
        // zero; it is not meant to be exact.
        var input = 500;
        var tool = 0;
        // Older turns enter the prompt as their saved text only; the server
        // does not replay their tool results in a later turn's history.
        for (i = 0; i < latestAnswer; i++) {
          input += contextEstimateTokens(messages[i] && messages[i].content);
        }
        // The latest answer's own trace and intermediate prose were part of
        // its final prompt. Its finished content is output, not input.
        var finalParts = estimateMessageContext(messages[latestAnswer], false);
        input += finalParts.input;
        tool += finalParts.tool;
        var output = contextEstimateTokens(messages[latestAnswer].content || '');
        return { input: input, tool: tool, output: output };
      }

      // What the next chat request will actually contain before any tool
      // round: the system prompt and tool schemas, the saved message text
      // (tool payloads are not replayed in a later turn), and the new message.
      // This is used only until the provider's first usage reading arrives.
      function estimateNextPromptInput(message, includeMessage) {
        var messages = conversationMessageSnapshots[currentConversationId];
        var budget = Number(contextWindowTokens) > 0 ? Number(contextWindowTokens) : 1000000;
        var used = 0;
        if (Array.isArray(messages)) {
          for (var i = messages.length - 1; i >= 0; i--) {
            var tokens = contextEstimateTokens(messages[i] && messages[i].content);
            if (used > 0 && used + tokens > budget) break;
            used += tokens;
          }
        }
        if (includeMessage) used += contextEstimateTokens(message);
        return PROMPT_OVERHEAD_TOKENS + used;
      }

      // The turn that is running right now. The meter's base reading is the
      // newest finished answer, so without this it would sit perfectly still
      // while the tool trace under the last message grew, and only jump once
      // the reply landed. These live numbers are the server's own reading of
      // the prompt it is about to send, plus the text still streaming into the
      // bubble.
      var liveContext = null;
      var liveContextFrame = null;
      // The reading has two sources, and they never overlap:
      //   - `prompt` is the provider's real usage report for the round that
      //     just finished (a `context` event). It is absolute, so the meter
      //     lands on the exact prompt size as soon as the API reports it,
      //     including every earlier message and every finished tool result.
      //   - the characters still streaming into the bubble, which no prompt
      //     contains yet. A new prompt reading starts them over, because by
      //     then the previous round's text is part of that prompt.
      // Until the first `context` event arrives - or against a server that
      // never sends one - the input and tool numbers are estimated locally
      // with the same one-token-per-four-characters rule the server uses.
      function setLiveContextPrompt(context) {
        if (!liveContext || !context || typeof context !== 'object') return;
        var inputTokens = Number(context.inputTokens);
        var toolTokens = Number(context.toolTokens);
        var outputTokens = Number(context.outputTokens);
        var hasInput = isFinite(inputTokens);
        var hasTool = isFinite(toolTokens);
        var hasOutput = isFinite(outputTokens);
        // A reading with no numbers must not wipe the text already streaming.
        if (!hasInput && !hasTool && !hasOutput) return;
        var nextInput = Math.max(0, hasInput ? inputTokens : 0);
        var nextTool = Math.max(0, hasTool ? toolTokens : 0);
        var nextOutput = Math.max(0, hasOutput ? outputTokens : 0);
        var maxTokens = Number(context.maxTokens);
        var nextMax = isFinite(maxTokens) && maxTokens > 0 ? maxTokens : 0;
        if (nextMax) contextWindowTokens = nextMax;
        var previous = liveContext.prompt;
        // A repeated reading (the server skipped a duplicate, or a replay
        // arrived late) is the same prompt. Restarting the stream count would
        // drop characters that are not in that prompt yet.
        var changed = !previous || previous.input !== nextInput || previous.tool !== nextTool;
        liveContext.prompt = {
          input: nextInput,
          tool: nextTool,
          max: nextMax || (previous && previous.max) || 0,
        };
        // The reading describes the prompt plus the output that call
        // produced, so the reported output replaces the local character
        // count instead of stacking on it. This also keeps the number from
        // dipping when a later round's reading arrives.
        if (hasOutput) {
          liveContext.output = nextOutput;
          liveContext.outputChars = nextOutput * 4;
        } else if (changed) {
          liveContext.output = 0;
          liveContext.outputChars = 0;
        }
        scheduleLiveContextPaint();
      }

      // The reading belongs to one view: a stream that outlives its chat (the
      // user moved on while it was still running) must not keep feeding - or
      // clear - the meter of the chat that is on screen now. Until the
      // provider reports the first prompt, the meter shows an estimate of that
      // exact next request: the system prompt and tool schemas plus the saved
      // message text. Previous tool payloads are not part of it.
      function beginLiveContext(message, options) {
        options = options || {};
        liveContext = {
          generation: viewGeneration,
          input: estimateNextPromptInput(message, options.includeSource !== false),
          tool: 0,
          output: 0,
          outputChars: 0,
          counted: {},
          prompt: null,
        };
        scheduleLiveContextPaint();
      }

      function clearLiveContext(generation) {
        if (!liveContext) return;
        if (generation != null && liveContext.generation !== generation) return;
        liveContext = null;
        scheduleLiveContextPaint();
      }

      // A tool step just finished: its call and its result both end up in the
      // next prompt, so they are context the moment the trace row is closed.
      // The key guards against a replayed tool_done (a reconnect resends the
      // turn) counting the same call twice.
      function addLiveContextTool(call, key) {
        if (!liveContext || !call) return;
        if (key) {
          if (liveContext.counted[key]) return;
          liveContext.counted[key] = true;
        }
        liveContext.tool += contextEstimateTokens({ args: call.args, result: call.result });
        scheduleLiveContextPaint();
      }

      // Streaming text is context too, one token per four characters of it.
      function addLiveContextOutput(piece) {
        if (!liveContext || piece == null || piece === '') return;
        liveContext.outputChars += String(piece).length;
        liveContext.output = Math.ceil(liveContext.outputChars / 4);
        scheduleLiveContextPaint();
      }

      // Some streams send the answer so far instead of the new piece.
      function setLiveContextOutputText(text) {
        if (!liveContext || text == null) return;
        liveContext.outputChars = String(text).length;
        liveContext.output = Math.ceil(liveContext.outputChars / 4);
        scheduleLiveContextPaint();
      }

      // Tokens arrive in bursts, so the meter is repainted at most once per
      // frame - the same budget the streamed markdown render gets.
      function scheduleLiveContextPaint() {
        if (liveContextFrame !== null) return;
        liveContextFrame = requestAnimationFrame(function () {
          liveContextFrame = null;
          paintContextUsage();
        });
      }

      // A brand-new chat has no id until the server answers, but a turn is
      // already running and its trace is already growing: the meter is worth
      // showing exactly then, so the pill is not hidden until the first reply.
      function contextMeterHasChat() {
        return Boolean(currentConversationId) || Boolean(liveContext);
      }

      function contextUsage() {
        var history = opsHistoryFor(currentConversationId);
        var answer = null;
        var answerFallback = null;
        var windowAnswer = null;
        function activityHasTokens(entry) {
          return (Number(entry && entry.inputTokens) || 0) + (Number(entry && entry.outputTokens) || 0) > 0;
        }
        for (var i = 0; i < history.length; i++) {
          var entry = history[i];
          if (entry.kind === 'answer') {
            if (!answerFallback) answerFallback = entry;
            // A failed turn can record zero usage and no window snapshot. It
            // must not wipe the last real reading and leave the meter at 0 -
            // the conversation still has everything that came before it.
            if (!answer && (contextWindowReading(entry) || activityHasTokens(entry))) answer = entry;
            if (!windowAnswer && contextWindowReading(entry)) windowAnswer = entry;
          }
          if (answer && windowAnswer) break;
        }
        // A stream that died before its server record arrived can leave a
        // local row with unknown tokens on top. Prefer the newest row that
        // actually has numbers, and only fall back to the blank one when the
        // chat has nothing better.
        answer = answer || answerFallback;

        var inputTotal = answer && answer.inputTokens != null
          ? Math.max(0, Number(answer.inputTokens) || 0)
          : 0;
        var output = answer && answer.outputTokens != null
          ? Math.max(0, Number(answer.outputTokens) || 0)
          : 0;
        // The tool result lands in the next prompt, so its tokens are already
        // inside inputTotal. Pulling them out keeps the stacked bar honest.
        var tool = answer ? Math.min(inputTotal, contextToolTokens(answer)) : 0;
        var input = Math.max(0, inputTotal - tool);
        // Prefer the newest answer that still carries a window snapshot. It
        // is the last real prompt reading, even when the newest answer's
        // details were truncated by a long tool trace. Falling back to that
        // row's cumulative turn cost would paint every model round as if it
        // were still sitting in the window.
        var windowReading = contextWindowReading(windowAnswer || answer);
        if (windowReading) {
          input = windowReading.input;
          tool = windowReading.tool;
          if (windowReading.output != null) output = windowReading.output;
        } else {
          // No stored reading anywhere in this chat. Estimate the last prompt
          // from the transcript rather than using the old row's cumulative
          // turn cost, which can be many times the window.
          var estimated = estimatedConversationContext();
          if (estimated) {
            input = estimated.input;
            tool = estimated.tool;
            output = estimated.output;
          }
        }
        // While a turn runs the meter follows the live reading instead. The
        // provider's report for the last finished round already contains the
        // conversation up to that round's output, so it replaces the answer
        // row rather than being added to it. Only text streaming into the
        // next round sits outside that reading, which is why it stays on top.
        if (liveContext && liveContext.prompt) {
          input = liveContext.prompt.input;
          tool = liveContext.prompt.tool;
          output = liveContext.output;
        } else if (liveContext) {
          // No provider reading yet. This estimate is the whole next prompt,
          // not a delta on the last turn's window: old tool payloads are not
          // resent, so adding the new message to the previous reading would
          // overstate the request and then appear to collapse a moment later.
          input = liveContext.input;
          tool = liveContext.tool;
          output = liveContext.output;
        }
        // Title generations are separate model calls. Their tokens are not
        // part of this conversation's context window and are not counted here.
        var total = input + output + tool;
        var max = contextLimitFor(windowAnswer || answer);
        // An answer with no snapshot at all can only offer its cumulative
        // turn cost, which counts every round. Do not let that paint more
        // than a full window: that is not a context reading, and it makes
        // the meter look like it exploded on long agentic turns.
        if (!windowReading && !(liveContext && liveContext.prompt) && max > 0 && total > max) {
          var scale = max / total;
          input = Math.floor(input * scale);
          output = Math.floor(output * scale);
          tool = Math.floor(tool * scale);
          total = input + output + tool;
        }
        var percent = max > 0 ? (total / max) * 100 : 0;

        return {
          input: input,
          output: output,
          tool: tool,
          total: total,
          max: max,
          percent: percent,
        };
      }

      function contextPercentText(value) {
        var percent = Number(value);
        if (!isFinite(percent) || percent < 0) percent = 0;
        return percent.toFixed(1) + '%';
      }

      function contextPartLabel(key) {
        return translate('activity.context.' + key);
      }

      function paintContextUsage() {
        var hasChat = contextMeterHasChat();
        setHidden(activityContext, !hasChat);
        if (!hasChat) return;

        var usage = contextUsage();
        var usedText = formatCompactNumber(usage.total);
        var maxText = formatCompactNumber(usage.max);
        var percentText = contextPercentText(usage.percent);
        // One scale drives both the tiny ring and the bar: the colored area
        // is tokens / window, and the gray remainder is the free window. If
        // the estimated total ever runs past the window, the total becomes
        // the scale so the bar fills instead of overflowing.
        var scale = Math.max(usage.total, usage.max, 1);

        if (activityContextTokens) activityContextTokens.textContent = usedText;
        if (activityContextPercent) activityContextPercent.textContent = percentText;
        if (activityToggle) {
          activityToggle.setAttribute('aria-label', translate('activity.context.usageLabel', {
            used: formatTokenCount(usage.total),
            max: formatTokenCount(usage.max),
            percent: percentText,
          }));
        }

        if (activityContextHeadValue) {
          activityContextHeadValue.textContent = usedText + ' / ' + maxText + ' · ' + percentText;
        }

        // The ring is a miniature of the bar: each category paints its own
        // arc, starting where the previous one ended, so the colored total is
        // the window fill and the gray track is what remains.
        var ringStart = 0;
        activityContextRingSlices.forEach(function (slice) {
          var key = slice.getAttribute('data-context-kind');
          var tokens = usage[key] || 0;
          var length = tokens > 0 ? (tokens / scale * 100) : 0;
          // Inline style beats the stylesheet's initial 0 100 dash; the
          // value is read in percentage points thanks to pathLength="100".
          slice.style.strokeDasharray = length + ' ' + (100 - length);
          slice.style.strokeDashoffset = String(-ringStart);
          slice.style.opacity = length > 0 ? '1' : '0';
          ringStart += length;
        });

        if (activityContextChart) {
          activityContextChart.setAttribute('aria-label', translate('activity.context.chartLabel', {
            input: formatTokenCount(usage.input),
            output: formatTokenCount(usage.output),
            tool: formatTokenCount(usage.tool),
          }));
          var segments = activityContextChart.querySelectorAll('[data-context-kind]');
          segments.forEach(function (segment) {
            var key = segment.getAttribute('data-context-kind');
            var tokens = usage[key] || 0;
            segment.hidden = tokens <= 0;
            segment.style.width = tokens > 0 ? (tokens / scale * 100) + '%' : '0%';
            if (tokens > 0) {
              // Keep hover text to a glance: name and compact token count.
              segment.setAttribute('title', contextPartLabel(key) + ' · ' + formatCompactNumber(tokens));
            } else {
              segment.removeAttribute('title');
            }
          });
        }

        if (activityContextLegend) {
          activityContextLegend.textContent = '';
          CONTEXT_PARTS.forEach(function (key) {
            var tokens = usage[key] || 0;
            var item = document.createElement('span');
            item.className = 'activity-context-legend-item' + (tokens > 0 ? '' : ' is-empty');
            item.setAttribute('data-context-kind', key);
            var dot = document.createElement('span');
            dot.className = 'activity-context-legend-dot';
            dot.setAttribute('aria-hidden', 'true');
            var label = document.createElement('span');
            label.className = 'activity-context-legend-label';
            label.textContent = contextPartLabel(key);
            var value = document.createElement('span');
            value.className = 'activity-context-legend-value';
            value.textContent = formatCompactNumber(tokens);
            item.appendChild(dot);
            item.appendChild(label);
            item.appendChild(value);
            if (tokens > 0) {
              item.setAttribute('title', label.textContent + ' · ' + formatCompactNumber(tokens));
            }
            activityContextLegend.appendChild(item);
          });
        }
      }

      // Add or replace one decision in the chat's history. The server's id is
      // the identity, so an op_done record and a later conversation reload
      // update the same row instead of duplicating it.
      function opsRecordActivity(record) {
        var entry = opsNormalizeActivity(record);
        if (!entry) return null;
        entry.source = 'live';
        var target = entry.conversationId || currentConversationId;
        var history = opsHistoryFor(target);
        var replaced = false;
        for (var i = 0; i < history.length; i++) {
          if (history[i].id === entry.id) {
            history[i] = entry;
            replaced = true;
            break;
          }
        }
        if (!replaced) history.unshift(entry);
        if (history.length > opsHistoryLimit) history.length = opsHistoryLimit;
        saveOpsHistory();
        if (target === currentConversationId) paintOpsMenu();
        return entry;
      }

      // A chat's stored activity arrives with its messages. The server list is
      // authoritative, so it replaces whatever this browser had cached for
      // that chat; records that arrived live after the cached conversation
      // was fetched are merged back by id.
      function opsSetActivity(conversationId, records) {
        if (!conversationId || !Array.isArray(records)) return;
        var normalized = records.map(opsNormalizeActivity).filter(Boolean);
        normalized.forEach(function (entry) { entry.source = 'server'; });
        var byId = {};
        normalized.forEach(function (entry) { byId[entry.id] = true; });
        var live = (opsHistory[conversationId] || []).filter(function (entry) {
          return !byId[entry.id] && entry.source === 'live';
        });
        opsHistory[conversationId] = normalized.concat(live).slice(0, opsHistoryLimit);
        saveOpsHistory();
        opsMenuPaint = '';
        paintOpsMenu();
      }

      function appendDetailField(label, value) {
        if (!activityDetailBody) return;
        var field = document.createElement('div');
        field.className = 'activity-detail-field';
        var name = document.createElement('span');
        name.className = 'activity-detail-label';
        name.textContent = label;
        var text = document.createElement('span');
        text.className = 'activity-detail-value';
        text.textContent = value;
        field.appendChild(name);
        field.appendChild(text);
        activityDetailBody.appendChild(field);
      }

      function appendDetailBlock(title, text, className) {
        if (!activityDetailBody || text == null || text === '') return;
        var section = document.createElement('section');
        section.className = 'activity-detail-section';
        if (title) {
          var heading = document.createElement('p');
          heading.className = 'activity-detail-section-title';
          heading.textContent = title;
          section.appendChild(heading);
        }
        var block = document.createElement('pre');
        block.className = 'activity-detail-block' + (className ? ' ' + className : '');
        block.textContent = String(text);
        section.appendChild(block);
        activityDetailBody.appendChild(section);
      }

      function appendDetailList(title, items, renderItem) {
        if (!activityDetailBody || !items || !items.length) return;
        var section = document.createElement('section');
        section.className = 'activity-detail-section';
        var heading = document.createElement('p');
        heading.className = 'activity-detail-section-title';
        heading.textContent = title;
        section.appendChild(heading);
        var list = document.createElement('ol');
        list.className = 'activity-detail-list';
        items.forEach(function (item, index) {
          var li = document.createElement('li');
          if (renderItem) renderItem(li, item, index);
          else li.textContent = String(item);
          list.appendChild(li);
        });
        section.appendChild(list);
        activityDetailBody.appendChild(section);
      }

      function detailSourceText(source) {
        if (!source || typeof source !== 'object') return '';
        var parts = [];
        if (source.user) parts.push('User: ' + source.user);
        if (source.assistant) parts.push('Assistant: ' + source.assistant);
        return parts.join('\n\n');
      }

      function appendDetailChecks(checks) {
        if (!checks || typeof checks !== 'object') return;
        if (typeof checks.sequenceMatch === 'number') {
          appendDetailField(translate('activity.detail.sequence'), Math.round(checks.sequenceMatch * 1000) / 10 + '%');
        }
        if (typeof checks.lengthRatio === 'number') {
          appendDetailField(translate('activity.detail.lengthRatio'), Math.round(checks.lengthRatio * 1000) / 1000 + '×');
        }
        if (typeof checks.markersAdded === 'boolean') {
          appendDetailField(translate('activity.detail.markers'), checks.markersAdded ? translate('activity.value.yes') : translate('activity.value.no'));
        }
      }

      function openActivityDetail(entry) {
        if (!activityDetail || !activityDetailBody || !entry) return;
        var record = opsNormalizeActivity(entry);
        if (!record) return;
        var details = record.details || {};
        var status = record.status || 'success';
        if (activityDetailKicker) activityDetailKicker.textContent = translate('activity.detail.kicker');
        if (activityDetailTitle) activityDetailTitle.textContent = record.label || opsLabels[record.kind] || record.kind;
        if (activityDetailStatus) {
          activityDetailStatus.textContent = activityStatusLabel(status);
          activityDetailStatus.setAttribute('data-status', status);
        }
        if (activityDetailStamp) {
          activityDetailStamp.textContent = record.startedAt
            ? translate('activity.detail.startedStamp', { time: opsFormatStamp(record.startedAt) })
            : '';
        }

        activityDetailBody.textContent = '';
        var grid = document.createElement('div');
        grid.className = 'activity-detail-grid';
        activityDetailBody.appendChild(grid);

        function addGridField(label, value) {
          if (value == null || value === '') return;
          var field = document.createElement('div');
          field.className = 'activity-detail-field';
          var name = document.createElement('span');
          name.className = 'activity-detail-label';
          name.textContent = label;
          var text = document.createElement('span');
          text.className = 'activity-detail-value';
          text.textContent = String(value);
          field.appendChild(name);
          field.appendChild(text);
          grid.appendChild(field);
        }

        addGridField(translate('activity.detail.finished'), record.finishedAt ? opsFormatStamp(record.finishedAt) : (status === 'running' ? translate('activity.value.running') : '—'));
        if (record.finishedAt || record.startedAt) {
          addGridField(translate('activity.detail.duration'), opsFormatDuration(record.durationMs));
        }
        addGridField(translate('activity.detail.input'), record.inputTokens == null ? '—' : formatTokenCount(record.inputTokens));
        addGridField(translate('activity.detail.output'), record.outputTokens == null ? '—' : formatTokenCount(record.outputTokens));
        if (record.inputTokens != null || record.outputTokens != null) {
          addGridField(translate('activity.detail.total'), formatTokenCount((record.inputTokens || 0) + (record.outputTokens || 0)));
        }
        if (details.retry && details.retry.requested) {
          addGridField(translate('activity.detail.retry'), translate('activity.value.retried'));
        }
        if (details.statusCode) {
          addGridField(translate('activity.detail.code'), details.statusCode);
        }

        if (details.error) {
          appendDetailBlock(translate('activity.detail.error'), details.error, 'activity-detail-error');
        }

        if (record.kind === 'answer') {
          if (details.question && details.questions && details.questions.length) {
            appendDetailList(translate('activity.detail.questions'), details.questions, function (li, question) {
              li.textContent = question && question.question ? question.question : String(question);
            });
          }
          appendDetailBlock(translate('activity.detail.reply'), stripHighlightMarkers(details.reply));
          if (details.highlighted) {
            appendDetailBlock(translate('activity.detail.highlighted'), details.highlighted, 'activity-detail-passage');
          }
          if (details.suggestions && details.suggestions.length) {
            appendDetailList(translate('activity.detail.suggestions'), details.suggestions);
          }
          if (details.retry && details.retry.requested) {
            appendDetailBlock(translate('activity.detail.retryOf'), details.retry.of || translate('activity.value.previousReply'));
          }
          if (details.context) {
            var contextBits = [];
            if (details.context.messages != null) contextBits.push(translate('activity.detail.messages', { n: details.context.messages }));
            if (details.context.omitted != null) contextBits.push(translate('activity.detail.omitted', { n: details.context.omitted }));
            if (details.context.maxTokens != null) contextBits.push(translate('activity.detail.budget', { n: details.context.maxTokens }));
            appendDetailBlock(translate('activity.detail.context'), contextBits.join('\n'));
          }
          if (details.tools && details.tools.length) {
            appendDetailList(translate('activity.detail.tools'), details.tools, function (li, tool) {
              li.textContent = (tool.name || 'tool') +
                (tool.durationMs != null ? ' · ' + opsFormatDuration(tool.durationMs) : '') +
                (tool.result && tool.result.error ? ' · ' + tool.result.error : '');
            });
          }
        } else if (record.kind === 'title') {
          appendDetailBlock(translate('activity.detail.title'), details.title);
          if (details.modelOutput && details.modelOutput !== details.title) {
            appendDetailBlock(translate('activity.detail.modelOutput'), details.modelOutput);
          }
          appendDetailBlock(translate('activity.detail.source'), detailSourceText(details.source));
        } else if (record.kind === 'highlight') {
          appendDetailBlock(translate('activity.detail.highlighted'), details.selectedPassage || details.candidatePassage, 'activity-detail-passage');
          if (details.reason) appendDetailBlock(translate('activity.detail.reason'), details.reason);
          appendDetailBlock(translate('activity.detail.modelOutput'), details.output);
          appendDetailChecks(details.checks);
        } else if (record.kind === 'suggestions') {
          if (details.suggestions && details.suggestions.length) {
            appendDetailList(translate('activity.detail.suggestions'), details.suggestions);
          } else if (status !== 'failed') {
            appendDetailBlock(translate('activity.detail.suggestions'), translate('activity.value.none'));
          }
          if (details.discarded && details.discarded.length) {
            appendDetailList(translate('activity.detail.discarded'), details.discarded, function (li, item) {
              li.textContent = (item && item.text ? item.text : String(item)) +
                (item && item.reason ? ' — ' + item.reason : '');
            });
          }
          appendDetailBlock(translate('activity.detail.modelOutput'), details.rawOutput);
        } else if (record.kind === 'retry') {
          appendDetailBlock(translate('activity.detail.retriedMessage'), details.message);
          appendDetailBlock(translate('activity.detail.retryOf'), details.retryOf || translate('activity.value.previousReply'));
        }

        if (details.source && record.kind !== 'title') {
          appendDetailBlock(translate('activity.detail.source'), detailSourceText(details.source));
        }

        activityDetail.removeAttribute('hidden');
        activityDetail.style.display = 'flex';
        if (activityDetailClose) activityDetailClose.focus();
        // Moving focus into the dialog would otherwise pop the close
        // button's tooltip the moment the popup appears.
        hideChatTooltip();
      }

      var lastActivityFocus = null;
      function closeActivityDetail() {
        if (!activityDetail || activityDetail.hasAttribute('hidden')) return;
        activityDetail.setAttribute('hidden', '');
        activityDetail.style.display = 'none';
        if (lastActivityFocus && lastActivityFocus.isConnected) lastActivityFocus.focus();
        hideChatTooltip();
        lastActivityFocus = null;
      }

      if (activityDetailClose) {
        activityDetailClose.addEventListener('click', closeActivityDetail);
      }
      if (activityDetail) {
        activityDetail.addEventListener('click', function (event) {
          if (event.target === activityDetail) closeActivityDetail();
        });
      }

      // One running operation as a menu row. Shared by the pill's full-chat
      // menu and the per-turn popup under an assistant message.
      function createActiveActivityRow(op) {
        var row = document.createElement('div');
        row.className = 'activity-item is-active' + (op.ended ? ' is-ending' : '');
        row.setAttribute('data-status', 'running');
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', '0');
        // Lucide's loader-circle, same spinner the pill itself carries.
        row.innerHTML =
          '<svg class="activity-spin" viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
          ' stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>';
        var name = document.createElement('span');
        name.className = 'activity-name';
        name.textContent = op.label;
        var meta = document.createElement('span');
        meta.className = 'activity-meta';
        var time = document.createElement('span');
        time.className = 'activity-time';
        time.textContent = opsFormatClock(op.startedAt);
        meta.appendChild(time);
        row.appendChild(name);
        row.appendChild(meta);
        row.setAttribute('aria-label', op.label + ' · ' + activityStatusLabel('running'));
        row.setAttribute('title', translate('activity.detail.open'));
        row.addEventListener('click', function () {
          lastActivityFocus = row;
          openActivityDetail({
            id: op.activityId || op.id,
            kind: op.kind,
            label: op.label,
            status: 'running',
            startedAt: new Date(op.startedAt).toISOString(),
            finishedAt: null,
            inputTokens: null,
            outputTokens: null,
            details: {},
          });
        });
        row.addEventListener('keydown', function (event) {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          row.click();
        });
        return row;
      }

      // One archived operation as a menu row. Also shared by both popups.
      function createHistoryActivityRow(entry) {
        var row = document.createElement('button');
        row.type = 'button';
        row.className = 'activity-item is-history';
        row.setAttribute('data-status', entry.status || 'success');
        row.innerHTML = activityStatusIcon(entry.status || 'success');
        var name = document.createElement('span');
        name.className = 'activity-name';
        name.textContent = entry.label;
        var meta = document.createElement('span');
        meta.className = 'activity-meta';
        var time = document.createElement('span');
        time.className = 'activity-time';
        time.textContent = opsFormatClock(entry.startedAt);
        meta.appendChild(time);
        var duration = document.createElement('span');
        duration.className = 'activity-duration';
        duration.textContent = opsFormatDuration(entry.durationMs);
        meta.appendChild(duration);
        row.appendChild(name);
        row.appendChild(meta);
        row.setAttribute('aria-label', entry.label + ' · ' + activityStatusLabel(entry.status || 'success') + ' · ' + opsFormatStamp(entry.startedAt));
        row.setAttribute('title', translate('activity.detail.open'));
        row.setAttribute('aria-haspopup', 'dialog');
        row.addEventListener('click', function () {
          lastActivityFocus = row;
          openActivityDetail(entry);
        });
        return row;
      }

      // The per-turn popup is built once and refilled on demand. It shares
      // .activity-menu with the pill's menu (surface, width, scrolling,
      // animation) and adds a single "Activity log" heading above the rows.
      function ensureTurnActivityMenu() {
        if (turnActivityMenu && turnActivityMenu.isConnected) return turnActivityMenu;
        if (!chatMain) return null;
        turnActivityMenu = document.createElement('div');
        turnActivityMenu.className = 'activity-menu activity-turn-menu';
        turnActivityMenu.id = 'activity-turn-menu';
        turnActivityMenu.hidden = true;
        turnActivityMenu.setAttribute('role', 'dialog');
        turnActivityMenu.innerHTML =
          '<p class="activity-turn-heading" id="activity-turn-heading"></p>' +
          '<div class="activity-list" id="activity-turn-list"></div>' +
          '<p class="activity-empty" id="activity-turn-empty"></p>';
        chatMain.appendChild(turnActivityMenu);
        return turnActivityMenu;
      }

      function turnActivityMatches(entry, messageId) {
        return Boolean(messageId && entry && entry.messageId &&
          String(entry.messageId) === String(messageId));
      }

      // Everything the popup lists belongs to one assistant message: the
      // answer record, the title job and any retry record all carry its id.
      // A still-running operation is matched by the row it belongs to (the
      // answer has no message id until the server has saved it).
      function paintTurnActivityMenu() {
        if (!turnActivityMenuOpen || !turnActivityRow) return;
        var menu = ensureTurnActivityMenu();
        if (!menu) return;
        var messageId = turnActivityRow.getAttribute('data-assistant-message-id');
        var active = opsActive.filter(function (op) {
          if (op.ended) return false;
          if (op.row === turnActivityRow) return true;
          return turnActivityMatches({ messageId: op.messageId }, messageId);
        });
        var history = messageId
          ? opsHistoryFor(currentConversationId).filter(function (entry) {
              return turnActivityMatches(entry, messageId);
            })
          : [];
        var signature = (messageId || '') + '|' + active.map(function (op) {
          return op.id + ':' + op.kind + ':' + op.startedAt + ':' + (op.activityId || '');
        }).join('|') + '#' + history.map(function (entry) {
          return entry.id + ':' + entry.status + ':' + entry.startedAt + ':' + entry.finishedAt +
            ':' + entry.inputTokens + ':' + entry.outputTokens;
        }).join('|');
        if (signature === turnActivityPaint) {
          positionTurnActivityMenu();
          return;
        }
        turnActivityPaint = signature;

        var heading = menu.querySelector('#activity-turn-heading');
        var list = menu.querySelector('#activity-turn-list');
        var empty = menu.querySelector('#activity-turn-empty');

        if (heading) heading.textContent = translate('activity.turn.title');
        setHidden(empty, active.length > 0 || history.length > 0);
        if (empty) empty.textContent = translate('activity.turn.empty');

        if (list) {
          list.textContent = '';
          active.forEach(function (op) {
            list.appendChild(createActiveActivityRow(op));
          });
          history.forEach(function (entry) {
            list.appendChild(createHistoryActivityRow(entry));
          });
        }
        positionTurnActivityMenu();
      }

      // Anchor the turn popup under its button, flipping above it when the
      // bottom of the chat area is near, and keeping it inside the chat box.
      function positionTurnActivityMenu() {
        if (!turnActivityMenuOpen || !turnActivityMenu || !turnActivityAnchor || !chatMain) return;
        if (!turnActivityAnchor.isConnected) {
          closeTurnActivityMenu(false);
          return;
        }
        var mainRect = chatMain.getBoundingClientRect();
        var anchorRect = turnActivityAnchor.getBoundingClientRect();
        // A message scrolled out of the chat area has no button to point at,
        // so its popup goes away instead of pinning itself to an edge.
        if (anchorRect.bottom < mainRect.top || anchorRect.top > mainRect.bottom) {
          closeTurnActivityMenu(false);
          return;
        }
        turnActivityMenu.style.maxHeight = Math.max(160, Math.min(440, chatMain.clientHeight - 24)) + 'px';
        var menuWidth = turnActivityMenu.offsetWidth || 280;
        var menuHeight = turnActivityMenu.offsetHeight || 0;
        var left = anchorRect.left - mainRect.left;
        if (left + menuWidth > chatMain.clientWidth - 12) {
          left = Math.max(12, chatMain.clientWidth - menuWidth - 12);
        }
        left = Math.max(12, left);
        var top = anchorRect.bottom - mainRect.top + 8;
        if (top + menuHeight > chatMain.clientHeight - 12) {
          top = Math.max(12, anchorRect.top - mainRect.top - menuHeight - 8);
        }
        turnActivityMenu.style.left = left + 'px';
        turnActivityMenu.style.top = top + 'px';
        turnActivityMenu.style.right = 'auto';
      }

      function closeTurnActivityMenu(restoreFocus) {
        if (!turnActivityMenuOpen) return;
        var anchor = turnActivityAnchor;
        var row = turnActivityRow;
        var focusInside = turnActivityMenu && turnActivityMenu.contains(document.activeElement);
        turnActivityMenuOpen = false;
        turnActivityAnchor = null;
        turnActivityRow = null;
        turnActivityPaint = '';
        if (anchor) anchor.setAttribute('aria-expanded', 'false');
        // Keep the message controls visible while its popup is open, even
        // when the pointer leaves the message to reach the menu.
        if (row) row.classList.remove('is-activity-open');
        if (turnActivityMenu) setHidden(turnActivityMenu, true);
        if (restoreFocus !== false && focusInside && anchor && anchor.isConnected) {
          anchor.focus({ preventScroll: true });
        }
      }

      function openTurnActivityMenu(row, anchor) {
        var menu = ensureTurnActivityMenu();
        if (!menu) return;
        if (turnActivityMenuOpen && turnActivityAnchor === anchor) {
          closeTurnActivityMenu(false);
          return;
        }
        closeTurnActivityMenu(false);
        turnActivityRow = row;
        turnActivityAnchor = anchor;
        turnActivityMenuOpen = true;
        turnActivityPaint = '';
        if (row) row.classList.add('is-activity-open');
        menu.setAttribute('aria-label', translate('activity.turn.title'));
        paintTurnActivityMenu();
        setHidden(menu, false);
        if (anchor) anchor.setAttribute('aria-expanded', 'true');
        menu.scrollTop = 0;
        positionTurnActivityMenu();
        var firstRow = menu.querySelector('.activity-item');
        if (firstRow) firstRow.focus({ preventScroll: true });
      }

      // Scroll and resize move the button, so the popup follows it instead of
      // drifting away from the message it belongs to.
      chatWrap.addEventListener('scroll', positionTurnActivityMenu);
      window.addEventListener('resize', positionTurnActivityMenu);

      // The floating menu: running tasks at the top, completed work below,
      // newest first. The whole panel scrolls when a turn has run many jobs,
      // so the active section never gets pushed off the top.
      function paintOpsMenu() {
        // Keep an open per-turn popup live while the turn is still working.
        paintTurnActivityMenu();
        // The context chart is part of the same surface. It is repainted
        // here because this runs whenever an activity row changes, even
        // when the menu is closed and only the pill's meter is visible.
        paintContextUsage();
        if (!activityActiveList && !activityHistoryList) return;
        var history = opsHistoryFor(currentConversationId);
        var signature = currentConversationId + '|' + opsActive.map(function (op) {
          return op.id + (op.ended ? '!' : '') + ':' + op.startedAt + ':' + (op.activityId || '');
        }).join('|') + '#' + history.slice(0, opsHistoryLimit).map(function (entry) {
          return entry.id + ':' + entry.status + ':' + entry.startedAt + ':' + entry.finishedAt +
            ':' + entry.inputTokens + ':' + entry.outputTokens;
        }).join('|');
        if (signature === opsMenuPaint) return;
        opsMenuPaint = signature;

        if (activityActiveList) {
          activityActiveList.textContent = '';
          opsActive.forEach(function (op) {
            activityActiveList.appendChild(createActiveActivityRow(op));
          });
        }
        setHidden(activityEmpty, opsActive.length > 0);

        if (activityHistoryList) {
          activityHistoryList.textContent = '';
          var previousStartedAt = null;
          history.slice(0, opsHistoryLimit).forEach(function (entry) {
            var startedAt = opsAsDate(entry.startedAt);
            // Work sessions: when two neighbouring tasks start more than
            // half an hour apart, a rule marks the break, so a long list
            // reads as groups of related work rather than one run-on block.
            if (previousStartedAt && startedAt &&
                Math.abs(previousStartedAt.getTime() - startedAt.getTime()) > 30 * 60 * 1000) {
              var separator = document.createElement('div');
              separator.className = 'activity-separator';
              separator.setAttribute('role', 'separator');
              activityHistoryList.appendChild(separator);
            }
            previousStartedAt = startedAt;
            activityHistoryList.appendChild(createHistoryActivityRow(entry));
          });
        }
        setHidden(activityHistoryEmpty, history.length > 0);
        if (opsMenuOpen) positionActivityMenu();
      }

      function renderOpsState() {
        if (!activityToggle) return;
        paintOpsLabel();
        paintOpsMenu();
      }

      // One operation ran. The total is still kept per chat (the history's
      // stat rows use it), even though the pill itself now shows context
      // usage rather than the operation tally. The chat it belongs to can be
      // named, because an operation that was started for one chat still
      // counts for that chat even if the user has moved on to another one.
      function opsCount(count, conversationId) {
        var amount = Number(count) || 0;
        if (amount <= 0) return 0;
        var target = conversationId || currentConversationId;
        if (target) {
          opsTotals[target] = (opsTotals[target] || 0) + amount;
        } else {
          opsOrphanTotal += amount;
        }
        saveOpsState(target);
        // Every new operation repaints the pill, so the loader and task
        // label appear as a burst of jobs lands - not all at once when the
        // last of them finishes.
        renderOpsState();
        return amount;
      }

      // An operation announces itself: it lands in the pill's menu with its
      // own row, and it is counted towards the chat it belongs to (which
      // can be named from behind, because an operation that was started
      // for one chat still counts for that chat even if the user has
      // moved on to another one since). The id it returns is what closes
      // it again.
      function opsBegin(kind, conversationId, meta) {
        meta = meta || {};
        var startedAt = meta.startedAt ? Date.parse(meta.startedAt) : NaN;
        var op = {
          id: 'ops-' + (opsNextId++),
          activityId: meta.activityId || null,
          kind: kind,
          label: opsLabels[kind] || kind,
          startedAt: isNaN(startedAt) ? Date.now() : startedAt,
          conversationId: conversationId || currentConversationId || null,
          // The assistant message this work belongs to, when it is known.
          // The answer operation learns its row before the server has named
          // the saved message; the title and retry jobs arrive with an id.
          messageId: meta.messageId || null,
          row: meta.row || null,
        };
        // The row joins the list before the count is bumped, so the repaint
        // inside opsCount sees the work as running and shows the loader and
        // task label rather than briefly painting the pill as idle.
        opsActive.push(op);
        // A resumed turn was already counted when it started. Show it as
        // running, but do not count it a second time.
        if (meta.count !== false) opsCount(1, conversationId);
        renderOpsState();
        return op.id;
      }

      // One operation finished. Its row stays in the menu for a beat while
      // it fades out, and the loader and task label come down only once it
      // is really gone - a new job starting inside that beat therefore never
      // dips the pill to zero in between. Calling it on an operation that is
      // already gone changes nothing.
      //
      // The server's activity record is passed in whenever one exists. It is
      // archived first, with its tokens, status and timestamps; only a stream
      // that died without a record falls back to a minimal local row.
      function opsEnd(id, record) {
        for (var i = 0; i < opsActive.length; i++) {
          if (opsActive[i].id !== id || opsActive[i].ended) continue;
          var op = opsActive[i];
          op.ended = true;
          if (!op.historyRecorded) {
            op.historyRecorded = true;
            var savedRecord = record ? opsRecordActivity(record) : null;
            var history = opsHistoryFor(op.conversationId || currentConversationId);
            var recordId = savedRecord ? savedRecord.id : (op.activityId || op.id);
            var alreadyRecorded = history.some(function (entry) { return entry.id === recordId; });
            if (!alreadyRecorded) {
              var finishedAt = new Date();
              history.unshift({
                id: recordId,
                conversationId: op.conversationId || currentConversationId || null,
                messageId: op.messageId ||
                  (op.row && op.row.getAttribute('data-assistant-message-id')) || null,
                kind: op.kind,
                label: op.label,
                status: 'success',
                inputTokens: null,
                outputTokens: null,
                startedAt: new Date(op.startedAt || Date.now()).toISOString(),
                finishedAt: finishedAt.toISOString(),
                durationMs: Math.max(0, finishedAt.getTime() - (op.startedAt || finishedAt.getTime())),
                details: {},
                source: 'local',
              });
              if (history.length > opsHistoryLimit) history.length = opsHistoryLimit;
              saveOpsHistory();
            }
            paintOpsMenu();
          }
          setTimeout(function (gone) {
            var index = opsActive.indexOf(gone);
            if (index >= 0) {
              opsActive.splice(index, 1);
              renderOpsState();
            }
          }, 300, op);
          renderOpsState();
          return;
        }
      }

      // Done by kind of work, for streams that report each job ending.
      function opsEndByKind(kind) {
        for (var i = 0; i < opsActive.length; i++) {
          if (opsActive[i].kind === kind && !opsActive[i].ended) {
            opsEnd(opsActive[i].id);
            return true;
          }
        }
        return false;
      }

      // Close a whole list of ids - a stream that died part-way must not
      // leave its jobs spinning in the menu for ever.
      function opsEndAll(ids) {
        ids.forEach(function (id) { opsEnd(id); });
      }

      // The view changed under a running turn (another chat opened, a new
      // one started): everything on the list is taken off at once and
      // without the fade, because the work it stood for no longer belongs
      // on this screen. The totals counted so far stay where they are.
      function opsDropAll() {
        // The live reading belongs to the turn on this screen; the meter is
        // repainted without it as soon as the view moves on.
        clearLiveContext();
        if (!opsActive.length) {
          // Even with no running jobs the pill has to learn that the chat
          // went away (new chat / switched view), so repaint unconditionally.
          renderOpsState();
          return;
        }
        opsActive = [];
        renderOpsState();
      }

      // A brand-new chat only gets its id once the server has answered, so
      // the operations that ran before that moment are moved over to it.
      function opsAdoptConversation(conversationId) {
        if (!conversationId) return;
        if (!opsTotals[conversationId]) opsTotals[conversationId] = 0;
        var orphanHistory = opsHistory[opsOrphanHistoryKey] || [];
        if (orphanHistory.length) {
          opsHistory[conversationId] = (opsHistory[conversationId] || []).concat(orphanHistory);
          if (opsHistory[conversationId].length > opsHistoryLimit) {
            opsHistory[conversationId].length = opsHistoryLimit;
          }
          opsHistory[opsOrphanHistoryKey] = [];
        }
        if (!opsOrphanTotal) {
          saveOpsHistory();
          paintOpsMenu();
          return;
        }
        opsTotals[conversationId] += opsOrphanTotal;
        opsOrphanTotal = 0;
        saveOpsHistory();
        renderOpsState();
        saveOpsState();
      }

      // The number that came back with the chat. The local count is never
      // overwritten by a smaller one - the counter only ever goes up.
      function opsSetTotal(conversationId, total) {
        if (!conversationId) return;
        var count = Number(total);
        if (!isFinite(count) || count < 0) return;
        opsTotals[conversationId] = Math.max(opsTotals[conversationId] || 0, Math.round(count));
        renderOpsState();
      }

      // Store the count with the chat. Debounced, so a burst of operations
      // costs one request, and one timer per chat, so switching chats never
      // drops the number another chat was still saving.
      function saveOpsState(conversationId) {
        var target = conversationId || currentConversationId;
        if (!target) return;
        var total = opsTotals[target] || 0;
        if (opsSaveTimers[target]) clearTimeout(opsSaveTimers[target]);
        opsSaveTimers[target] = setTimeout(function () {
          delete opsSaveTimers[target];
          fetch('/api/chat/operations', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversationId: target, operations: total }),
          }).catch(function () {
            // The count is a progress note, not something the chat depends
            // on - a failed save is not worth interrupting the user for.
          });
        }, 250);
      }

      // The pill starts out with nothing to do.
      renderOpsState();

      // The menu itself: open and close. The pill carries aria-expanded for
      // assistive technology; its hover fill is pointer-driven only.
      function setOpsMenuOpen(open) {
        opsMenuOpen = open;
        setHidden(activityMenu, !open);
        if (activityToggle) {
          activityToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
        }
        if (open) {
          // The meter can have changed while the menu was closed (the title
          // job, for example, usually finishes after the menu was dismissed).
          paintContextUsage();
          activityMenu.scrollTop = 0;
          positionActivityMenu();
        }
      }

      // Clicking the pill opens (or closes) the menu. Because the pill is
      // what toggles, a click that lands on it is left alone by the
      // outside-click check below: the first click opens, a second on the
      // pill closes. Anything else clicked on the page closes it, and so
      // does Escape. The details popup is part of the activity surface:
      // clicking in it (including its close button) must not also take the
      // menu away behind it.
      if (activityToggle) {
        activityToggle.addEventListener('click', function () {
          setOpsMenuOpen(!opsMenuOpen);
        });
      }
      document.addEventListener('click', function (event) {
        // The per-turn popup has its own anchor (the message's button) and
        // shares the detail popup, so it answers to the same outside-click
        // rules as the pill menu.
        if (turnActivityMenuOpen) {
          var insideTurnMenu = turnActivityMenu && turnActivityMenu.contains(event.target);
          var insideTurnAnchor = turnActivityAnchor && turnActivityAnchor.contains(event.target);
          var insideTurnDetail = activityDetail && activityDetail.contains(event.target);
          if (!insideTurnMenu && !insideTurnAnchor && !insideTurnDetail) {
            closeTurnActivityMenu(false);
          }
        }
        if (!opsMenuOpen) return;
        var insideMenu = activityMenu && activityMenu.contains(event.target);
        var insidePill = activityToggle && activityToggle.contains(event.target);
        var insideDetail = activityDetail && activityDetail.contains(event.target);
        if (!insideMenu && !insidePill && !insideDetail) setOpsMenuOpen(false);
      });
      document.addEventListener('keydown', function (event) {
        // Close the details card first: it hands focus back to the row that
        // opened it, so closing the menu underneath can then restore focus
        // to the button the row was reached from.
        if (event.key === 'Escape' && activityDetail && !activityDetail.hasAttribute('hidden')) closeActivityDetail();
        if (event.key === 'Escape' && turnActivityMenuOpen) closeTurnActivityMenu();
        if (event.key === 'Escape' && opsMenuOpen) setOpsMenuOpen(false);
      });

      // ---------- Corner-snapping pills ----------
      function pillElement(name) {
        return name === 'left' ? chatTopLeftPill : activityToggle;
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

      // The activity menu belongs to the activity pill, so it follows it to
      // whichever corner it was dropped in and flips above the pill when
      // there is no room below.
      function positionActivityMenu() {
        if (!opsMenuOpen || !activityMenu || !activityToggle || !chatMain) return;
        var mainRect = chatMain.getBoundingClientRect();
        var pillRect = activityToggle.getBoundingClientRect();
        activityMenu.style.maxHeight = Math.max(160, Math.min(440, chatMain.clientHeight - 24)) + 'px';
        var menuWidth = activityMenu.offsetWidth || 240;
        var menuHeight = activityMenu.offsetHeight || 0;
        var left = pillRect.left - mainRect.left;
        if (left + menuWidth > chatMain.clientWidth - 12) {
          left = Math.max(12, chatMain.clientWidth - menuWidth - 12);
        }
        var top = pillRect.bottom - mainRect.top + 8;
        if (top + menuHeight > chatMain.clientHeight - 12) {
          top = Math.max(12, pillRect.top - mainRect.top - menuHeight - 8);
        }
        activityMenu.style.left = left + 'px';
        activityMenu.style.top = top + 'px';
        activityMenu.style.right = 'auto';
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

      if (chatMain && chatTopLeftPill && activityToggle) {
        [chatTopLeftPill, activityToggle].forEach(function (pill) {
          pill.addEventListener('pointerdown', function (event) {
            if (event.button !== 0 || !desktopPillLayout()) return;
            if (chatMain.classList.contains('is-settings-open')) return;
            // An overflowing title keeps its own horizontal gesture; the
            // rest of the pill - including the sidebar button - is a drag
            // handle. A click without movement still reaches the button,
            // because the drag only suppresses the click after it moves.
            if (event.target.closest('.chat-top-title.is-scrollable')) return;
            if (pillDrag) return;
            if (opsMenuOpen) setOpsMenuOpen(false);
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

      function scheduleHistoryClose() {
        cancelHistoryClose();
        historyCloseTimer = setTimeout(function () {
          historyCloseTimer = null;
          if (!openHistoryMenu) return;
          if (openHistoryMenu.item.matches(':hover') || openHistoryMenu.menu.matches(':hover')) return;
          closeHistoryMenu();
        }, 180);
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

      function buildHistoryItem(conversation) {
        var item = document.createElement('div');
        item.className = 'history-item';
        item.setAttribute('data-id', conversation.id);
        item.setAttribute('role', 'button');
        item.setAttribute('tabindex', '0');
        // Hovering a row now opens its options instead of a title tooltip.
        item.setAttribute('data-no-tooltip', '');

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
          // On a narrow window the popup cannot sit beside the sidebar; it
          // would cover the row that is being hovered and swallow the click.
          // There the context menu (or keyboard) remains the way to open it.
          if (!historyMenuCanFloat()) return;
          cancelHistoryClose();
          if (historyHoverTimer) clearTimeout(historyHoverTimer);
          historyHoverTimer = setTimeout(function () {
            historyHoverTimer = null;
            if (!item.isConnected || !item.matches(':hover')) return;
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
        // The row no longer carries its own options button, so a right-click
        // (or a touch long-press) opens the same popup.
        item.addEventListener('contextmenu', function (event) {
          event.preventDefault();
          openHistoryMenuFor(item, actionMenu, false);
        });
        item.addEventListener('click', function (event) {
          if (event.target.closest('button')) return;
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

      function appendHistoryItems(list) {
        (list || []).forEach(function (conversation) {
          // Seed the title store from the server, but never overwrite a
          // title this session already set: a rename that landed after
          // this request went out is newer than what the list returns.
          if (!conversationTitles[conversation.id]) conversationTitles[conversation.id] = conversation.title;
          var group = historyGroupFor(conversation);
          if (group && group.key !== historyListState.lastGroupKey) {
            historyListState.lastGroupKey = group.key;
            historyList.appendChild(buildHistoryGroupSeparator(group, 'sidebar'));
          }
          var item = buildHistoryItem(conversation);
          if (group) item.setAttribute('data-group', group.key);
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
              if (!activeId) setChatLoading(false);
              return;
            }
            appendHistoryItems(list);
            renderHistoryLoadMore();
            if (activeId) setActiveHistoryItem(activeId);
            if (!activeId) setChatLoading(false);
            maybeLoadMoreHistoryItems();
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

      function toolLabel(call) {
        var label = TOOL_LABELS[call.name] || call.name;
        if (call.name === 'get_time' && call.result && call.result.time) {
          label += ' → ' + call.result.time;
        }
        if (call.name === 'run_command') {
          var command = (call.args && call.args.command) || (call.result && call.result.command) || '';
          command = String(command).split('\n')[0];
          if (command) label += ' → ' + (command.length > 70 ? command.slice(0, 69) + '…' : command);
        }
        if (toolCallFailed(call)) label += ' · Failed';
        return label;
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
        label.textContent = isActive ? (TOOL_LABELS[call.name] || call.name) + '...' : toolLabel(call);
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
          var userRow = addBubble(msg.content, 'user', parseServerDate(msg.createdAt));
          if (userRow && msg.id) userRow.setAttribute('data-message-id', msg.id);
          return;
        }
        if (msg.role !== 'assistant') return;

        enteractivity();
        var date = parseServerDate(msg.createdAt);
        var deferred = deferredUsers || {};
        var segment = null;
        var actionsSinceSimplification = 0;

        function ensureSegment() {
          if (segment) return segment;
          segment = createBotShell(msg.id, sourceMessage, msg.id);
          segment.trace = null;
          messages.appendChild(segment.row);
          return segment;
        }

        function ensureTraceGroupFor(seg) {
          if (seg.trace) return seg.trace;
          seg.trace = document.createElement('div');
          seg.trace.className = 'tool-trace';
          seg.timeline.appendChild(seg.trace);
          return seg.trace;
        }

        function appendTextBlock(seg, text) {
          var bubble = document.createElement('div');
          bubble.className = 'chat-bubble bot';
          bubble.innerHTML = renderMarkdown(text);
          seg.trace = null;
          seg.timeline.appendChild(bubble);
        }

        function appendGenerationLabel(seg, seconds, actions) {
          var label = document.createElement('div');
          label.className = 'thinking-indicator generation-time-label';
          var count = Number(actions) || 0;
          label.textContent = translate('chat.simplified') + ' ' + formatElapsed(seconds) + ' · ' + count + ' ' + translate(count === 1 ? 'chat.action' : 'chat.actions');
          ensureTraceGroupFor(seg).appendChild(label);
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
          (msg.toolCalls || []).forEach(function (toolCall) {
            traceEntries.push({ type: 'tool', call: toolCall });
          });
          (msg.generationTimes || []).forEach(function (seconds, index) {
            traceEntries.push({
              type: 'simplified',
              seconds: seconds,
              actions: index === 1 ? (msg.toolCalls || []).length : 0,
            });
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
              var steerRow = addBubble(steerMessage.content, 'user', parseServerDate(steerMessage.createdAt));
              if (steerRow && steerMessage.id) steerRow.setAttribute('data-message-id', steerMessage.id);
              if (steerRow) steerRow.setAttribute('data-inline-steer', 'true');
              delete deferred[String(steerMessage.id)];
            }
            segment = null;
            actionsSinceSimplification = 0;
            return;
          }
          if (entry.type === 'text' && entry.content) {
            appendTextBlock(ensureSegment(), entry.content);
            return;
          }
          if (entry.type === 'tool' && entry.call) {
            ensureTraceGroupFor(ensureSegment()).appendChild(createToolStep(entry.call, false));
            actionsSinceSimplification++;
            return;
          }
          if (entry.type === 'simplified') {
            appendGenerationLabel(
              ensureSegment(),
              entry.seconds,
              entry.actions === undefined ? actionsSinceSimplification : entry.actions,
            );
            actionsSinceSimplification = 0;
          }
        });

        if (msg.content) {
          appendTextBlock(ensureSegment(), msg.content);
        }
        if (segment) {
          segment.content.appendChild(makeMeta(msg.content || '', formatTime(date), true, segment.row));
        }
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
        // The chat comes with the number of operations that were run for
        // it and the context window the server trims against, and whatever
        // was running for the previous chat is dropped.
        var windowTokens = Number(data.contextWindow);
        if (isFinite(windowTokens) && windowTokens > 0) contextWindowTokens = windowTokens;
        opsDropAll();
        opsSetTotal(data.id, data.operations);
        // The stored decisions (tokens, title, highlight, suggestions,
        // failures and retries) come back with the conversation.
        opsSetActivity(data.id, data.activity);
        resetChatView();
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
            var botRows = messages.querySelectorAll('.bot-row');
            if (botRows.length) showFollowup(botRows[botRows.length - 1]);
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
        refreshChatActionAvailability();
        var requestGeneration = viewGeneration;
        isResponding = false;
        followOutput = false;
        // Whatever was running belongs to the chat that is being left.
        opsDropAll();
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
      var queue = [];
      // Set by the running turn so a steer can cut the assistant timeline at
      // the moment the user sent it, not only when the server injects it.
      var activeAssistantSplit = null;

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

      function enqueueMessage(text, row) {
        queue.push({ text: text, row: row && row.isConnected ? row : null });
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
          handleUserMessage(next.text, { row: next.row });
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
        form.classList.toggle('has-draft', Boolean(input.value.trim()));
        // Every path that writes the textarea - typing, dictation, queue edit,
        // a new chat - passes through here, so the slash command strip is kept
        // in step from this one place. The function is declared further down;
        // declarations hoist, and it no-ops until the strip exists.
        if (typeof syncSlashCommand === 'function') syncSlashCommand();
      }

      input.addEventListener('input', autosizeInput);

      input.addEventListener('keydown', function (e) {
        // A leading "/" turns the composer into a command line: the strip
        // above then takes Enter and the arrow keys, so they pick an action
        // instead of sending the text. slashCommandKeydown() is defined
        // further down; function declarations hoist, so it is reachable here.
        if (slashCommandKeydown(e)) return;
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          form.requestSubmit();
        }
      });

      var emptyInner = empty ? empty.innerHTML : '';

      document.addEventListener('click', function (event) {
        var target = event.target;
        var promptButton = target && target.closest ? target.closest('[data-welcome-prompt]') : null;
        if (!promptButton) return;
        var value = promptButton.getAttribute('data-welcome-prompt');
        if (!value) return;
        input.value = value;
        autosizeInput();
        input.focus();
        input.setSelectionRange(value.length, value.length);
      });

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
        closeTurnActivityMenu(false);
        hideFollowup();
        if (typeof questionDock !== 'undefined' && questionDock) {
          questionDock.classList.remove('is-active');
          questionDock.innerHTML = '';
        }
        queue = [];
        renderQueue();
        input.value = '';
        autosizeInput();
        input.focus();
        followOutput = false;
        if (followTimer) {
          clearInterval(followTimer);
          followTimer = null;
        }
        chatWrap.scrollTop = 0;
        updateScrollBtn();
      }

      function startNewChat(options) {
        if (settingsOpen) closeSettings();
        var pushState = !options || options.pushState !== false;
        viewGeneration++;
        abortPendingResumeStream();
        // New chat is purely local — never show the loader here, and clear
        // any loader left behind by an in-flight conversation fetch.
        isResponding = false;
        setComposerToolLock(false);
        setChatLoading(false);
        currentConversationId = null;
        refreshChatActionAvailability();
        // No chat is loaded, so there is nothing to count: the pill goes
        // empty - it only shows itself once a chat exists - and any
        // operation that was still running for the previous chat is
        // dropped.
        opsDropAll();
        // No chat is loaded, so there is no title to show: the pill keeps
        // only the sidebar toggle until a conversation is opened.
        if (chatTopTitle) chatTopTitle.textContent = '';
        document.title = 'Chat — Initium';
        resetChatView();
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

      // ---------- Chat actions / model picker ----------
      var modelPicker = document.getElementById('model-picker');
      var modelPickerTrigger = document.getElementById('model-picker-trigger');
      var chatActionsPanel = document.getElementById('chat-actions-panel');
      var chatActionNew = document.getElementById('chat-action-new');
      var chatActionModel = document.getElementById('chat-action-model');
      var chatActionModelLabel = document.getElementById('chat-action-model-label');
      var chatActionHistory = document.getElementById('chat-action-history');
      var chatActionRename = document.getElementById('chat-action-rename');
      var chatActionRenameDetail = document.getElementById('chat-action-rename-detail');
      var chatActionDelete = document.getElementById('chat-action-delete');
      var chatActionDeleteDetail = document.getElementById('chat-action-delete-detail');
      var chatActionSettings = document.getElementById('chat-action-settings');
      var chatActionsTrack = document.getElementById('chat-actions-track');
      var modelPickerPanel = document.getElementById('model-picker-panel');

      var chatActionCards = Array.prototype.slice.call(
        chatActionsTrack.querySelectorAll('.chat-action-card'));
      // Each card carries its full title and detail visibly; the shared
      // tooltip would repeat them and cover the card the keyboard is on.
      chatActionCards.forEach(function (card) { card.setAttribute('data-no-tooltip', ''); });
      var actionProgress = 0;
      var actionIndex = 0;
      var actionAnimating = false;
      var actionDrag = null;
      var actionWheelAccum = 0;
      var actionSuppressClickUntil = 0;
      var actionLiveStatus = document.createElement('span');
      actionLiveStatus.className = 'chat-actions-status';
      actionLiveStatus.setAttribute('role', 'status');
      actionLiveStatus.setAttribute('aria-live', 'polite');
      chatActionsPanel.appendChild(actionLiveStatus);
      var actionAnnouncedIndex = -1;

      function actionViewport() {
        return chatActionsTrack.parentElement;
      }

      function actionStep() {
        var viewport = actionViewport();
        var width = viewport ? viewport.clientWidth : 560;
        return Math.min(126, Math.max(92, width * 0.22));
      }

      function wrapActionProgress(value) {
        var count = chatActionCards.length;
        if (!count) return 0;
        return ((value % count) + count) % count;
      }

      // Coverflow, but restrained: a few degrees of rotation, a small drop
      // in scale, and transparency for the cards behind. The index is
      // circular, so wheel/drag never hit an edge - the strip loops.
      function renderChatActionCarousel(animate) {
        if (!chatActionCards.length) return;
        var count = chatActionCards.length;
        var step = actionStep();
        var currentIndex = Math.round(wrapActionProgress(actionProgress)) % count;
        chatActionCards.forEach(function (card, index) {
          var difference = ((index - actionProgress + count / 2) % count + count) % count - count / 2;
          var distance = Math.abs(difference);
          var x = difference * step;
          var y = distance * 6;
          var rotation = difference * 4.2;
          var scale = 1 - Math.min(0.2, distance * 0.07);
          var opacity = Math.max(0.38, 1 - distance * 0.28);
          var isCurrent = distance < 0.5;
          card.style.transition = animate ? '' : 'none';
          card.style.zIndex = String(100 - Math.round(distance * 10));
          card.style.opacity = String(opacity);
          card.style.pointerEvents = distance > 2.35 ? 'none' : '';
          card.style.transform = 'translate3d(calc(-50% + ' + x + 'px), ' + y +
            'px, 0) rotate(' + rotation + 'deg) scale(' + scale + ')';
          card.classList.toggle('is-current', isCurrent);
          // Roving tabindex: the strip is one tab stop. Arrows move the
          // carousel and move focus with it, so every card is reachable
          // without tabbing through the off-screen stack.
          card.tabIndex = isCurrent ? 0 : -1;
          card.setAttribute('aria-posinset', String(index + 1));
          card.setAttribute('aria-setsize', String(count));
          if (isCurrent) card.setAttribute('aria-current', 'true');
          else card.removeAttribute('aria-current');
        });
        if (actionLiveStatus && actionAnnouncedIndex !== currentIndex) {
          actionAnnouncedIndex = currentIndex;
          var currentCard = chatActionCards[currentIndex];
          var currentTitle = currentCard && currentCard.querySelector('.chat-action-card-title');
          actionLiveStatus.textContent = translate('actions.cardPosition', {
            current: currentIndex + 1,
            total: count
          }) + (currentTitle ? ' — ' + currentTitle.textContent : '');
        }
      }

      function settleActionCarousel(target) {
        actionAnimating = true;
        actionProgress = target;
        renderChatActionCarousel(true);
        window.setTimeout(function () {
          actionProgress = Math.round(wrapActionProgress(actionProgress));
          actionIndex = actionProgress;
          renderChatActionCarousel(false);
          actionAnimating = false;
        }, 480);
      }

      function moveChatActionCarousel(direction, shouldFocus) {
        if (actionAnimating) return;
        var base = Math.round(actionProgress);
        settleActionCarousel(base + direction);
        if (shouldFocus) {
          var card = chatActionCards[Math.round(wrapActionProgress(actionProgress)) % chatActionCards.length];
          if (card) card.focus({ preventScroll: true });
        }
      }

      renderChatActionCarousel(false);
      window.addEventListener('resize', function () {
        if (!chatActionsPanel.hidden) renderChatActionCarousel(false);
      });

      // options.focusCard === false     - open without taking the caret (a
      //                                   slash command is typed in the box).
      // options.focusTrigger === false  - close without parking focus on the
      //                                   "+" button.
      function setActionPanelOpen(isOpen, options) {
        if (!modelPicker || !chatActionsPanel) return;
        options = options || {};
        if (isOpen) setModelPickerOpen(false);
        if (!isOpen && slashCommandActive) {
          // Closed from outside the slash logic: the command is over, but the
          // typed text is left alone.
          slashCommandActive = false;
          slashCommandOpenedPanel = false;
          slashCommandQuery = '';
          slashCommandCard = null;
        }
        var wasOpen = !chatActionsPanel.hidden;
        chatActionsPanel.hidden = !isOpen;
        if (chatInputArea) chatInputArea.classList.toggle('is-actions-open', isOpen);
        modelPicker.classList.toggle('is-open', isOpen);
        modelPickerTrigger.setAttribute('aria-expanded', String(isOpen));
        if (isOpen) {
          requestAnimationFrame(function () {
            actionProgress = wrapActionProgress(actionProgress);
            renderChatActionCarousel(false);
            if (options.focusCard === false) return;
            var card = chatActionCards[Math.round(actionProgress) % chatActionCards.length];
            if (card) card.focus({ preventScroll: true });
          });
        } else if (wasOpen && chatActionsPanel.contains(document.activeElement)) {
          if (options.focusTrigger === false) {
            if (input) input.focus({ preventScroll: true });
          } else {
            modelPickerTrigger.focus();
          }
        }
      }

      function setModelPickerOpen(isOpen) {
        if (!modelPicker) return;
        if (isOpen) {
          setActionPanelOpen(false);
          setComputerPickerOpen(false);
        }
        modelPicker.classList.toggle('is-open', isOpen);
        modelPickerPanel.hidden = !isOpen;
        if (chatActionModel) chatActionModel.setAttribute('aria-expanded', String(isOpen));
      }

      function refreshChatActionAvailability() {
        var hasConversation = Boolean(currentConversationId);
        if (chatActionRename) {
          chatActionRename.disabled = !hasConversation;
          chatActionRename.title = hasConversation ? 'Rename current chat' : 'Open a chat to rename it';
        }
        if (chatActionRenameDetail) {
          chatActionRenameDetail.textContent = hasConversation
            ? translate('actions.renameCurrentDesc')
            : translate('actions.openToRename');
        }
        if (chatActionDelete) {
          chatActionDelete.disabled = !hasConversation;
          chatActionDelete.title = hasConversation ? 'Delete current chat' : 'Open a chat to delete it';
        }
        if (chatActionDeleteDetail) {
          chatActionDeleteDetail.textContent = hasConversation
            ? translate('actions.deleteCurrentDesc')
            : translate('actions.openToDelete');
        }
      }

      function refreshModelPickerLabel() {
        if (!modelPickerTrigger) return;
        modelPickerTrigger.title = 'Chat actions';
        modelPickerTrigger.setAttribute('aria-label', 'Open chat actions');
        var label = 'Initium Cloud';
        if (modelSettingsState && modelSettingsState.jobs && modelSettingsState.jobs.chat && modelSettingsState.jobs.chat.modelId) {
          label = modelSettingsState.jobs.chat.modelId;
        }
        if (chatActionModelLabel) chatActionModelLabel.textContent = label;
      }

      if (modelPickerTrigger && modelPicker) {
        modelPickerTrigger.addEventListener('click', function (event) {
          event.stopPropagation();
          setActionPanelOpen(chatActionsPanel.hidden);
          if (!chatActionsPanel.hidden) renderChatActionCarousel();
        });
        var actionViewportEl = chatActionsTrack.parentElement;

        // Keyboard parity with the carousel. The cards are real buttons in a
        // menu, so Enter/Space already activate them; arrows, Home and End
        // move the strip and focus together, and Escape returns to the "+"
        // trigger that opened it.
        chatActionsPanel.addEventListener('keydown', function (event) {
          if (event.key === 'Escape') {
            event.preventDefault();
            setActionPanelOpen(false);
            return;
          }
          var direction = 0;
          if (event.key === 'ArrowRight' || event.key === 'ArrowDown') direction = 1;
          else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') direction = -1;
          if (direction) {
            event.preventDefault();
            moveChatActionCarousel(direction, true);
            return;
          }
          if (event.key === 'Home' || event.key === 'End') {
            event.preventDefault();
            settleActionCarousel(event.key === 'Home' ? 0 : chatActionCards.length - 1);
            var card = chatActionCards[event.key === 'Home' ? 0 : chatActionCards.length - 1];
            if (card) card.focus({ preventScroll: true });
          }
        });

        // The cards are positioned by renderChatActionCarousel(), so a drag
        // changes the float index rather than scrollLeft. No pointer capture:
        // capturing on the viewport swallows the card's click event, which is
        // why the actions stopped responding.
        actionViewportEl.addEventListener('pointerdown', function (event) {
          if (event.button !== 0) return;
          actionDrag = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startProgress: actionProgress,
            lastX: event.clientX,
            lastTime: performance.now(),
            velocity: 0,
            moved: false,
          };
          actionViewportEl.classList.add('is-dragging');
        });

        document.addEventListener('pointermove', function (event) {
          if (!actionDrag || event.pointerId !== actionDrag.pointerId) return;
          var dx = event.clientX - actionDrag.startX;
          if (!actionDrag.moved && Math.abs(dx) > 6) actionDrag.moved = true;
          if (!actionDrag.moved) return;
          var now = performance.now();
          var elapsed = Math.max(1, now - actionDrag.lastTime);
          actionDrag.velocity = (event.clientX - actionDrag.lastX) / elapsed * 1000;
          actionDrag.lastX = event.clientX;
          actionDrag.lastTime = now;
          actionProgress = actionDrag.startProgress - dx / actionStep();
          renderChatActionCarousel(false);
        });

        function endActionDrag(event) {
          if (!actionDrag || (event && event.pointerId !== actionDrag.pointerId)) return;
          var drag = actionDrag;
          actionDrag = null;
          actionViewportEl.classList.remove('is-dragging');
          if (!drag.moved) {
            renderChatActionCarousel(true);
            return;
          }
          actionSuppressClickUntil = Date.now() + 320;
          var endX = event && typeof event.clientX === 'number' ? event.clientX : drag.lastX;
          var shift = Math.max(-3, Math.min(3,
            Math.round(-(endX - drag.startX) / actionStep() - drag.velocity / 900)));
          settleActionCarousel(Math.round(drag.startProgress) + shift);
        }

        document.addEventListener('pointerup', endActionDrag);
        document.addEventListener('pointercancel', endActionDrag);

        // The wheel loops through the cards. Both axes count, so a plain
        // mouse wheel and a trackpad both work.
        actionViewportEl.addEventListener('wheel', function (event) {
          var delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
          if (!delta) return;
          event.preventDefault();
          actionWheelAccum += delta;
          if (Math.abs(actionWheelAccum) < 38) return;
          var direction = actionWheelAccum > 0 ? 1 : -1;
          actionWheelAccum = 0;
          moveChatActionCarousel(direction);
        }, { passive: false });

        document.addEventListener('click', function (event) {
          if (Date.now() >= actionSuppressClickUntil) return;
          event.preventDefault();
          event.stopImmediatePropagation();
          actionSuppressClickUntil = 0;
        }, true);
        if (chatActionNew) {
          chatActionNew.addEventListener('click', function () {
            setActionPanelOpen(false);
            startNewChat();
          });
        }
        if (chatActionModel) {
          chatActionModel.addEventListener('click', function () {
            setModelPickerOpen(true);
          });
        }
        if (chatActionHistory) {
          chatActionHistory.addEventListener('click', function () {
            setActionPanelOpen(false);
            openHistoryNavigator();
          });
        }
        if (chatActionRename) {
          chatActionRename.addEventListener('click', function () {
            if (!currentConversationId) return;
            setActionPanelOpen(false);
            renameConversation(currentConversationId);
          });
        }
        if (chatActionDelete) {
          chatActionDelete.addEventListener('click', function () {
            if (!currentConversationId) return;
            setActionPanelOpen(false);
            deleteConversation(currentConversationId);
          });
        }
        if (chatActionSettings) {
          chatActionSettings.addEventListener('click', function () {
            setActionPanelOpen(false);
            openSettings();
          });
        }
        document.addEventListener('click', function (event) {
          if (modelPicker.contains(event.target) || chatActionsPanel.contains(event.target)) return;
          setModelPickerOpen(false);
          // While a command is being typed the strip belongs to the composer,
          // so a click that only moves the caret leaves it up.
          if (slashCommandActive && chatInputArea && chatInputArea.contains(event.target)) return;
          // Anywhere else dismisses it. The typed text stays: the draft is
          // ordinary text again once the strip is gone.
          if (slashCommandActive) {
            slashCommandDismiss();
            return;
          }
          setActionPanelOpen(false);
        });
        document.addEventListener('keydown', function (event) {
          if (event.key === 'Escape') {
            setModelPickerOpen(false);
            setActionPanelOpen(false);
          }
        });
        var cloudOptionBtn = modelPicker.querySelector('.model-picker-option[data-mode="cloud"]');
        if (cloudOptionBtn) {
          cloudOptionBtn.addEventListener('click', function () {
            setModelPickerOpen(false);
          });
        }
      }

      /* ---------- Slash commands ("/" in the composer) ----------
         Typing "/" as the first character of a message opens the chat
         actions strip above the composer. What follows the slash is matched
         against the cards - their titles, their details and the words in
         their ids, so a translated title still answers to the English
         command - and the best match is carried to the middle of the strip
         while the user types ("/mod" walks it to Select model, "/re" to
         Rename chat).

         Enter runs the card in the middle and clears the command text, so
         the slash never ends up in the sent message. Escape backs out and
         empties the composer. This is a second way into the same strip the
         "+" button opens, not a second menu: the cards, their disabled
         states and their click handlers are shared. */
      var slashCommandActive = false;       // the draft starts with "/"
      var slashCommandOpenedPanel = false;  // this slash put the strip up
      var slashCommandQuery = '';           // the word after the slash
      var slashCommandCard = null;          // what Enter would run

      // Only a draft that *starts* with "/" is a command: a slash inside a
      // sentence ("/usr/local", "and/or") is ordinary text. A space ends the
      // token, so "/new now please" is the "new" command followed by prose.
      function slashCommandToken(value) {
        var text = String(value == null ? '' : value);
        if (text.charAt(0) !== '/') return null;
        // Shift+Enter turns the draft into a multi-line message: from there on
        // the slash is just text.
        if (text.indexOf('\n') !== -1) return null;
        var rest = text.slice(1);
        var end = rest.search(/\s/);
        return end === -1 ? rest : rest.slice(0, end);
      }

      // What one card answers to, and how much each part counts. The id words
      // are the stable English command ("/new", "/model", "/settings") even
      // when the visible title is translated; the title is what the user
      // reads; the detail line is descriptive prose, so a hit there scores
      // lower than a real name ("/c" is not Rename because its detail happens
      // to start with "Change").
      function slashCommandKeywords(card) {
        if (!card) return [];
        var words = [];
        if (card.id && card.id.indexOf('chat-action-') === 0) {
          words.push({ text: card.id.slice('chat-action-'.length).replace(/-/g, ' '), weight: 1 });
        }
        var title = card.querySelector('.chat-action-card-title');
        if (title) words.push({ text: title.textContent, weight: 1 });
        var detail = card.querySelector('.chat-action-card-detail');
        if (detail) words.push({ text: detail.textContent, weight: 0.6 });
        return words.map(function (word) {
          return {
            text: String(word.text).toLowerCase().replace(/\s+/g, ' ').trim(),
            weight: word.weight,
          };
        }).filter(function (word) { return Boolean(word.text); });
      }

      // How well one keyword matches the typed token. Higher wins, 0 is no
      // match. A whole-word or prefix hit beats a substring, and the letters
      // appearing in order is the last resort, so a guessed abbreviation
      // ("/st" for settings) still lands on something sensible.
      function slashCommandScore(keyword, query) {
        if (!keyword || !query) return 0;
        var compact = keyword.replace(/[^a-z0-9]/g, '');
        if (!compact) return 0;
        if (keyword === query) return 100;
        if (compact === query) return 96;
        if (keyword.indexOf(query) === 0 || compact.indexOf(query) === 0) {
          return 90 - Math.min(20, compact.length - query.length);
        }
        var at = keyword.indexOf(query);
        if (at > 0) return 60 - Math.min(20, at);
        at = compact.indexOf(query);
        if (at > 0) return 55 - Math.min(20, at);
        var index = 0;
        var gaps = 0;
        for (var i = 0; i < compact.length && index < query.length; i++) {
          if (compact.charAt(i) === query.charAt(index)) index += 1;
          else if (index > 0) gaps += 1;
        }
        if (index === query.length) return Math.max(1, 30 - gaps);
        return 0;
      }

      // The card the typed token points at. Disabled cards never win - the
      // strip greys them out, and Enter must not run one. With an empty token
      // the card in the middle stays the choice, or the next one that can run
      // if the middle is greyed out (Rename and Delete with no chat open).
      function slashCommandMatch(query) {
        var count = chatActionCards.length;
        if (!count) return null;
        var current = Math.round(wrapActionProgress(actionProgress)) % count;
        if (!query) {
          for (var step = 0; step < count; step += 1) {
            var candidate = chatActionCards[(current + step) % count];
            if (candidate && !candidate.disabled) return candidate;
          }
          return null;
        }
        var best = null;
        var bestScore = 0;
        chatActionCards.forEach(function (card, index) {
          if (card.disabled) return;
          var score = 0;
          slashCommandKeywords(card).forEach(function (keyword) {
            score = Math.max(score, slashCommandScore(keyword.text, query) * keyword.weight);
          });
          if (!score) return;
          // An equal score keeps the card already in the middle, so the strip
          // does not flicker between two equally good matches.
          if (score > bestScore || (score === bestScore && best && index === current)) {
            best = card;
            bestScore = score;
          }
        });
        return best;
      }

      // Carry a card to the middle of the strip by the shortest way round.
      // This writes the target straight into actionProgress: the cards'
      // transition animates it, and there is no 480ms settle lock to fight
      // with, so typing a whole word slides the strip instead of stuttering.
      function slashCommandFocus(card) {
        var count = chatActionCards.length;
        if (!card || !count) return;
        var target = chatActionCards.indexOf(card);
        if (target < 0) return;
        var current = Math.round(wrapActionProgress(actionProgress)) % count;
        if (target === current && actionProgress === current) return;
        var delta = ((target - current + count / 2) % count + count) % count - count / 2;
        actionProgress = current + delta;
        actionIndex = Math.round(wrapActionProgress(actionProgress));
        renderChatActionCarousel(true);
      }

      // Arrows step the strip one enabled card at a time, skipping the ones
      // that cannot run right now.
      function slashCommandStep(direction) {
        var count = chatActionCards.length;
        if (!count) return;
        var from = Math.round(wrapActionProgress(actionProgress)) % count;
        for (var step = 1; step <= count; step += 1) {
          var index = ((from + direction * step) % count + count) % count;
          var card = chatActionCards[index];
          if (!card || card.disabled) continue;
          slashCommandCard = card;
          slashCommandFocus(card);
          return;
        }
      }

      // Enter: the command is consumed, not sent. The text is cleared before
      // the card runs, so a card that opens a dialog (rename, delete) does
      // not sit behind a half-typed message.
      function slashCommandRun(card) {
        if (!card) return;
        input.value = '';
        autosizeInput();
        slashCommandActive = false;
        slashCommandOpenedPanel = false;
        slashCommandQuery = '';
        slashCommandCard = null;
        setActionPanelOpen(false, { focusTrigger: false });
        card.click();
      }

      // Escape: the whole command goes away, text included.
      function slashCommandCancel() {
        slashCommandActive = false;
        slashCommandOpenedPanel = false;
        slashCommandQuery = '';
        slashCommandCard = null;
        if (input) {
          input.value = '';
          autosizeInput();
          input.focus({ preventScroll: true });
        }
        setActionPanelOpen(false, { focusTrigger: false });
      }

      // The command is over without the text being touched: a click
      // elsewhere, or a token that names no action.
      function slashCommandDismiss() {
        slashCommandActive = false;
        slashCommandOpenedPanel = false;
        slashCommandQuery = '';
        slashCommandCard = null;
        setActionPanelOpen(false, { focusTrigger: false });
      }

      // Keeps the strip in step with the composer: open on "/", follow the
      // token as it is typed, close again once the slash is gone.
      function syncSlashCommand() {
        if (!input || !chatActionsPanel) return;
        var token = slashCommandToken(input.value);
        if (token === null) {
          slashCommandActive = false;
          slashCommandQuery = '';
          slashCommandCard = null;
          if (slashCommandOpenedPanel) {
            slashCommandOpenedPanel = false;
            setActionPanelOpen(false, { focusTrigger: false });
          }
          return;
        }
        slashCommandQuery = token.toLowerCase().replace(/\s+/g, '');
        slashCommandCard = slashCommandMatch(slashCommandQuery);
        // A slash that names no action is prose again ("/usr/local bin"),
        // not a menu: the strip goes away and Enter sends the message.
        if (!slashCommandCard) {
          slashCommandDismiss();
          return;
        }
        slashCommandActive = true;
        if (chatActionsPanel.hidden) {
          slashCommandOpenedPanel = true;
          setActionPanelOpen(true, { focusCard: false });
        }
        slashCommandFocus(slashCommandCard);
      }

      // True when the event was consumed by the command line, so the normal
      // Enter-sends and the strip's own keys stay out of the way.
      function slashCommandKeydown(event) {
        if (!slashCommandActive) return false;
        if (event.key === 'Escape') {
          // Swallow it: the composer's own Escape handlers (collapse the
          // expanded box, close the pickers) must not fire as well.
          event.preventDefault();
          event.stopPropagation();
          slashCommandCancel();
          return true;
        }
        if (event.key === 'Enter' && !event.shiftKey) {
          event.preventDefault();
          event.stopPropagation();
          // A token that matches nothing keeps the message intact: the user
          // can finish typing, or press Escape to clear it.
          if (slashCommandCard) slashCommandRun(slashCommandCard);
          return true;
        }
        if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') &&
            input.value.indexOf('\n') === -1) {
          event.preventDefault();
          slashCommandStep(event.key === 'ArrowDown' ? 1 : -1);
          return true;
        }
        return false;
      }

      if (chatActionsPanel) {
        // A card clicked with the mouse while a command is typed spends that
        // command the same way Enter does. The card's own click handler runs
        // next; this only clears the text behind it first.
        chatActionsPanel.addEventListener('click', function (event) {
          if (!slashCommandActive) return;
          var target = event.target;
          var card = target && target.closest ? target.closest('.chat-action-card') : null;
          if (!card) return;
          input.value = '';
          autosizeInput();
          slashCommandActive = false;
          slashCommandOpenedPanel = false;
          slashCommandQuery = '';
          slashCommandCard = null;
        }, true);
      }

      refreshModelPickerLabel();
      // Translation table is assigned near the bottom of this file; the
      // detail lines use it, so run the first paint after the current script
      // turn instead of before the table exists.
      window.setTimeout(refreshChatActionAvailability, 0);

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
        for (var i = 0; i < area.children.length; i++) {
          var child = area.children[i];
          if (child === scrollBtn || child.hidden || child.offsetParent === null) continue;
          if (!child.offsetHeight) continue;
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

      // Minimal markdown renderer for AI replies. Input is escaped to plain
      // text FIRST, then markdown syntax is layered on top — so nothing the
      // model outputs (or a prompt-injected instruction) can ever produce a
      // live tag; every literal "<" in the reply stays inert text.
      //
      // The reply is walked line by line for block structure (fences,
      // headings, lists, tables, quotes, rules) and only the prose that is
      // left over is handed to inline(). inline() resolves its own
      // placeholders before returning, so a table cell, list item or quote
      // paragraph can never be left holding an internal BLOCK token.
      function renderMarkdown(raw) {
        var blocks = [];
        var text = escapeHtml(raw == null ? '' : String(raw)).replace(/\r\n?/g, '\n');

        // \u0000 delimits the placeholders below. Drop it from the input up
        // front so the model cannot forge a token and have renderer
        // internals spliced into its own reply.
        text = text.replace(/\u0000/g, '');

        // Reserve a placeholder; the value is spliced back in by inline().
        function stash(html) {
          blocks.push(html);
          return '\u0000' + (blocks.length - 1) + '\u0000';
        }

        // Inline pass, run on the prose of one block only. Order matters:
        // inline code and backslash escapes are pulled out first so no later
        // rule can see inside them, images/links claim their URLs next (so
        // emphasis can never rewrite something inside an href), then
        // emphasis and the ==highlight== house convention.
        function inline(s) {
          s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, function (m, ticks, code) {
            return stash('<code class="md-inline-code">' + highlightInline(code) + '</code>');
          });

          // Backslash escape — \* \_ \[ \] \| ... so a literal marker in the
          // reply is not read as syntax by the rules below.
          s = s.replace(/\\([\\`*_{}[\]()#+\-.!>|])/g, function (m, ch) {
            return stash(ch);
          });
          // The same thing for the already-escaped forms of < > &.
          s = s.replace(/\\(&gt;|&lt;|&amp;)/g, function (m, ch) {
            return stash(ch);
          });

          // Images before links, otherwise "![alt](url)" keeps a stray "!".
          s = s.replace(/!\[([^\]\n]*)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))*)\)/g, function (m, alt, url) {
            return stash('<img class="md-img" src="' + url + '" alt="' + alt +
              '" loading="lazy" referrerpolicy="no-referrer">');
          });

          // Links: only the URL is stashed, the label stays in the text so
          // emphasis and highlighting still apply to what the user reads.
          s = s.replace(/\[([^\]\n]*)\]\((https?:\/\/(?:[^()\s]|\([^()\s]*\))*)\)/g, function (m, label, url) {
            return '[' + label + '](' + stash(url) + ')';
          });

          // Emphasis accepts * and _ alike. The leading [^\w*_] guard keeps
          // intraword foo_bar_baz and a bare "a *** b" untouched, and the
          // runs may not cross a line break, so an unclosed marker on one
          // line can never pair up with one several paragraphs away. The
          // strong runs may contain the single-marker form so **a *b* c**
          // nests, and the em run may not, so a bare * cannot pair with the
          // half of a ** that strong already declined.
          s = s
            .replace(/(^|[^\w*_])\*\*\*(\S[^\n]*?)\*\*\*(?!\*)/g, '$1<strong><em>$2</em></strong>')
            .replace(/(^|[^\w*_])\*\*(\S[^\n]*?)\*\*/g, '$1<strong>$2</strong>')
            .replace(/(^|[^\w*_])\*([^*\s][^*\n]*?)\*(?!\*)/g, '$1<em>$2</em>')
            .replace(/(^|[^\w*_])___(\S[^_\n]*?)___(?!_)/g, '$1<strong><em>$2</em></strong>')
            .replace(/(^|[^\w*_])__(\S[^_\n]*?)__(?!_)/g, '$1<strong>$2</strong>')
            .replace(/(^|[^\w*_])_([^_\s][^_\n]*?)_(?!_)/g, '$1<em>$2</em>');

          // Links are turned into anchors before the highlight runs, so a
          // ==highlighted link== keeps working.
          s = s.replace(/\[([^\]\n]+)\]\(\u0000(\d+)\u0000\)/g, function (m, label, id) {
            var url = blocks[Number(id)];
            return '<a href="' + url + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
          });

          // Non-standard, house convention: ==text== marks an important
          // line/passage with a soft yellow highlight. No official markdown
          // spec covers this, so the model is told about it explicitly in
          // the system prompt. <span> is what the .md-hl rule expects
          // (display:inline + box-decoration-break, so the highlight wraps
          // across a line break instead of being torn apart by a block).
          s = s.replace(/==([\s\S]+?)==/g, function (m, inner) {
            return stash('<span class="md-hl">' + inner + '</span>');
          });

          // Resolve placeholders — a highlight or a link can wrap inline
          // code, so one pass is not enough — then fold the paragraph's own
          // line breaks into <br>.
          for (var pass = 0; pass < 8 && s.indexOf('\u0000') !== -1; pass++) {
            s = s.replace(/\u0000(\d+)\u0000/g, function (m, id) {
              var value = blocks[Number(id)];
              return value === undefined ? '' : value;
            });
          }
          return s.replace(/\u0000\d*\u0000/g, '').replace(/\n/g, '<br>').replace(/\u0000/g, '');
        }

        function isBlank(line) {
          return /^\s*$/.test(line);
        }

        // Splits a table row on its pipes, honouring "a \| b" and leaving any
        // pipe that sits inside an inline code span alone.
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

        // "- x", "* x", "+ x", "1. x" and "1) x" all open a list item. The
        // marker must be followed by whitespace or end the line, which is
        // what keeps "---" a horizontal rule and "***" a rule too.
        function listMatchAt(line) {
          return /^([ \t]*)([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/.exec(line.replace(/^[ \t]*/, ''));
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

        // One <ul>/<ol> with at most one nested level inside it. Descending
        // opens the sub-list *inside* the item we are already in, so the
        // markup stays <li>text<ul>...</ul></li> and not a stray sibling.
        // Nesting is measured from the indent of the first item, so a list
        // that is itself indented still nests correctly.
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

        // Every row is padded or clipped to the header's column count, or a
        // short row leaves ragged cells behind and a long one spills out
        // through the rounded border of .md-table-wrap.
        function rowCells(row, tag, aligns) {
          var html = '';
          for (var c = 0; c < aligns.length; c++) {
            var style = aligns[c] ? ' style="text-align:' + aligns[c] + '"' : '';
            html += '<' + tag + style + '>' + inline(row[c] || '') + '</' + tag + '>';
          }
          return html;
        }

        // The copy button that sits on a code block and on a table. The
        // click is handled once, on the body, and the text is read from
        // the DOM at the moment of the click - the reply is re-rendered on
        // every frame while it types, so a listener per button would be
        // thrown away with it.
        function copyButton(label) {
          return '<button class="md-copy" type="button" data-md-copy aria-label="' + label +
            '" data-tooltip="' + label + '">' +
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" aria-hidden="true">' +
            '<rect x="5" y="3" width="8" height="10" rx="1.5" stroke="currentColor"/>' +
            '<path d="M3 10V2.8A.8.8 0 0 1 3.8 2H10" stroke="currentColor"/></svg>' +
            '<span>' + translate('chat.copy') + '</span></button>';
        }

        // Splices the parsed blocks together. A <br> is only emitted
        // between two runs of prose — never next to a block element, whose
        // CSS margin already provides the spacing and would otherwise be
        // stacked on top of a line break. Inside a blockquote the runs are
        // wrapped in their own <p> instead.
        function itemsHtml(items, wrapPara) {
          var html = '';
          var prevBlock = true;
          for (var i = 0; i < items.length; i++) {
            var item = items[i];
            if (i > 0 && !wrapPara && !prevBlock && !item.block) html += '<br>';
            html += item.block ? item.html : (wrapPara ? '<p>' + item.html + '</p>' : item.html);
            prevBlock = !!item.block;
          }
          return html;
        }

        function renderBlocks(src) {
          var items = [];
          var para = [];
          var i = 0;

          function flushPara() {
            if (!para.length) return;
            items.push({ block: false, html: inline(para.join('\n')) });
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

            // Fenced code first: its contents must survive every other rule
            // below untouched. The fence is matched on its own length, so a
            // 4-backtick fence can wrap a 3-backtick one, and a fence that
            // is never closed still runs to the end of the reply instead of
            // dumping "# comment" into the page as a live <h1>.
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
              // The fence's info string (```css) is a HINT, not a decision:
              // it is used when it names a language the highlighter knows,
              // and ignored when it does not, so a model that writes
              // ```cssstyle still gets sensible colours instead of none.
              var painted = highlightBlock(code.join('\n'), fence[1]);
              items.push({
                block: true,
                html: '<div class="md-code-frame">' +
                  '<div class="md-code-head">' +
                    '<span class="md-lang">' + painted.label + '</span>' +
                    copyButton('Copy code') +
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
              items.push({ block: true, html: '<h' + level + ' class="md-h' + level + '">' + inline(heading[2]) + '</h' + level + '>' });
              i++;
              continue;
            }

            // Header row + "---|---" separator, then every following piped
            // line is a data row.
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
                block: true,
                html: '<div class="md-table-frame">' +
                  '<div class="md-table-head">' +
                    '<span class="md-lang">Table</span>' +
                    copyButton('Copy table') +
                  '</div>' +
                  '<div class="md-table-wrap"><table class="md-table"><thead><tr>' +
                  rowCells(splitTableRow(line), 'th', aligns) + '</tr></thead><tbody>' +
                  body.map(function (row) { return '<tr>' + rowCells(row, 'td', aligns) + '</tr>'; }).join('') +
                  '</tbody></table></div></div>'
              });
              i = scan;
              continue;
            }

            // Setext heading. Handled before the horizontal rule so the
            // "===" underline is not eaten by the ==highlight== rule.
            if (para.length && /^=+[ \t]*$/.test(rest)) {
              var setext = inline(para.join('\n'));
              para = [];
              items.push({ block: true, html: '<h1 class="md-h1">' + setext + '</h1>' });
              i++;
              continue;
            }
            if (para.length && /^-{2,}[ \t]*$/.test(rest)) {
              var setext2 = inline(para.join('\n'));
              para = [];
              items.push({ block: true, html: '<h2 class="md-h2">' + setext2 + '</h2>' });
              i++;
              continue;
            }

            if (/^(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(rest)) {
              flushPara();
              items.push({ block: true, html: '<hr class="md-hr">' });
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
                  // A blank line between two items of the same list keeps
                  // the list together; anything else ends it.
                  var resumes = isBlank(src[i]) && listMatchAt(src[i + 1] || '\u0000');
                  if (!resumes || (/\d/.test(listMatchAt(src[i + 1])[2]) ? 'ol' : 'ul') !== type) break;
                  i++;
                  continue;
                }
                var itemIndent = /^[ \t]*/.exec(src[i])[0].length;
                if (type === 'ol' && i === 0) {
                  var first = parseInt(item[2], 10);
                  if (first !== 1) startAttr = ' start="' + first + '"';
                }
                list.push({ indent: itemIndent, html: inline(item[4]) });
                i++;
              }
              items.push({ block: true, html: buildList(list, type, startAttr) });
              continue;
            }

            // Blockquote. escapeHtml() has already turned ">" into "&gt;"
            // by this point. Consecutive lines stay in one paragraph — the
            // .md-blockquote p margin would otherwise open a gap between
            // every line of a continuous quote — and a bare ">" starts the
            // next one.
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
              items.push({ block: true, html: '<blockquote class="md-blockquote">' +
                itemsHtml(renderBlocks(quoted), true) + '</blockquote>' });
              continue;
            }

            para.push(line);
            i++;
          }
          flushPara();
          return items;
        }

        return itemsHtml(renderBlocks(text.split('\n')), false);
      }

      function copyText(text, btn) {
        function done() {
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
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(done).catch(done);
        } else {
          var ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); } catch (e) {}
          document.body.removeChild(ta);
          done();
        }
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

      function showFollowup(targetRow) {
        hideFollowup();
        if (!currentSuggestions.length) return;
        var rows = messages.querySelectorAll('.bot-row');
        if (!rows.length) return;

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

        var target = targetRow && targetRow.isConnected ? targetRow : rows[rows.length - 1];
        var content = target.querySelector('.bot-content') || target;
        content.appendChild(followupRow);
        if (followOutput) scrollPageBottom(false);
      }

      // The only post-answer enhancement left is the chat title for a brand
      // new chat. It now runs on the same OpenCode Go plan as the answer.
      // Highlights and follow-ups ride inside that answer, so there are no
      // extra model jobs to track here.
      function requestTitle(options) {
        // A stream that dies on the way out must not leave the title job
        // spinning in the menu for ever, so every survivor is closed when
        // the request settles, one way or the other.
        var tracked = [];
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
              if (event.type === 'activity') {
                opsRecordActivity(event.activity);
                return;
              }
              if (event.type === 'op_start') {
                if (options.requestGeneration === viewGeneration) {
                  tracked.push({
                    kind: event.kind,
                    id: opsBegin(event.kind, options.conversationId, {
                      activityId: event.activityId,
                      startedAt: event.startedAt,
                      messageId: options.assistantMessageId,
                    }),
                    activityId: event.activityId,
                    completed: false,
                  });
                } else {
                  opsCount(1, options.conversationId);
                }
                return;
              }
              if (event.type === 'op_done') {
                var matched = null;
                for (var i = 0; i < tracked.length; i++) {
                  if (tracked[i].kind === event.kind && !tracked[i].completed) {
                    matched = tracked[i];
                    break;
                  }
                }
                if (event.activity) opsRecordActivity(event.activity);
                if (matched && options.requestGeneration === viewGeneration) {
                  matched.completed = true;
                  opsEnd(matched.id, event.activity);
                }
                return;
              }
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
          .then(function () {
            tracked.forEach(function (entry) {
              if (!entry.completed) opsEnd(entry.id);
            });
          })
          .catch(function (error) {
            console.error('Title generation failed:', error);
            tracked.forEach(function (entry) {
              if (!entry.completed) opsEnd(entry.id);
            });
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

      // Time, copy and (on the latest reply) retry are laid out directly
      // under the message - there is no options menu to open. Assistant
      // messages also get a "View activity" button that opens the same
      // activity menu, narrowed to the work that produced this message.
      function makeMeta(text, time, stripHighlights, row) {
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
        if (row) {
          var activityBtn = makeMetaButton(
            'meta-activity',
            translate('activity.turn.open'),
            META_ACTIVITY_ICON,
            function () {
              openTurnActivityMenu(row, activityBtn);
            });
          activityBtn.setAttribute('aria-haspopup', 'dialog');
          activityBtn.setAttribute('aria-expanded', 'false');
          activityBtn.setAttribute('aria-controls', 'activity-turn-menu');
          meta.appendChild(activityBtn);
        }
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
          bubble.textContent = value;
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
        get_time: 'Checking the time',
        ask_question: 'Asking a question',
        run_command: 'Running a command',
        list_files: 'Listing files',
        read_file: 'Reading a file',
        write_file: 'Writing a file',
        edit_file: 'Editing a file'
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

      function addBubble(text, who, messageDate) {
        enteractivity();
        var date = messageDate instanceof Date ? messageDate : (parseServerDate(messageDate) || new Date());
        var time = formatTime(date);
        var wrap = document.createElement('div');
        wrap.className = 'msg-user';
        var userDiv = document.createElement('div');
        userDiv.className = 'chat-bubble user';
        userDiv.textContent = text;
        wrap.appendChild(userDiv);
        wrap.appendChild(makeMeta(text, time));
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

        container.innerHTML = '';
        container.classList.add('is-active');
        var card = document.createElement('div');
        card.className = 'question-card';
        card.setAttribute('tabindex', '-1');
        container.appendChild(card);
        if (followOutput) scrollPageBottom(false);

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
        beginLiveContext(sourceMessage, {
          includeSource: !resumeRequest && !retryRequest && !editRequest,
        });
        var wasNewConversation = !currentConversationId;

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
        var activeTrace = null;     // current run of tool steps/labels
        var activeThinking = null;  // waiting indicator, reused by the next prose
        var pendingSteerSplitRow = null;
        var streamRenderFrame = null;
        var currentRound = 1;
        var textBlocks = [];

        function createThinkingBlock() {
          var el = document.createElement('div');
          el.className = 'chat-bubble bot';
          el.innerHTML = '<span class="thinking-indicator"><span class="thinking-phase">Thinking...</span><span class="thinking-elapsed">0 sec</span></span>';
          timeline.appendChild(el);
          activeThinking = el;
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
          // A prose block ends the current run of tools; a later tool starts
          // a fresh trace group below this text.
          activeTrace = null;
          activeText = { el: el, text: '', round: currentRound, dirty: false };
          textBlocks.push(activeText);
          streamedAnswer = '';
          return activeText;
        }

        function closeTextBlock() {
          activeText = null;
        }

        function ensureTraceGroup() {
          if (activeTrace) return activeTrace;
          activeTrace = document.createElement('div');
          activeTrace.className = 'tool-trace';
          activeTrace.setAttribute('aria-live', 'polite');
          timeline.appendChild(activeTrace);
          return activeTrace;
        }

        function closeTraceGroup() {
          activeTrace = null;
        }

        createThinkingBlock();
        requestAnimationFrame(function () {
          if (!responseSettled) logo.classList.add('is-generating');
        });
        chatWrap.scrollTop = chatWrap.scrollHeight;

        var thinkingStartedAt = Date.now();
        var thinkingTimer = setInterval(function () {
          if (requestGeneration !== viewGeneration) {
            clearInterval(thinkingTimer);
            return;
          }
          if (!activeThinking) return;
          var elapsedEl = activeThinking.querySelector('.thinking-elapsed');
          if (elapsedEl) elapsedEl.textContent = formatElapsed((Date.now() - thinkingStartedAt) / 1000);
        }, 1000);
        function stopThinking() {
          clearInterval(thinkingTimer);
        }
        function setThinkingPhase(label) {
          if (!activeThinking) return;
          var phaseEl = activeThinking.querySelector('.thinking-phase');
          if (phaseEl) phaseEl.textContent = label + '...';
        }

        // The server injected the user's steer into the next round. Keep the
        // assistant's earlier output above the user row and continue in a new
        // row below it, so the transcript stays chronological.
        function splitAssistantAt(steerRow) {
          if (!steerRow || !steerRow.parentNode) return;
          if (!(row.compareDocumentPosition(steerRow) & Node.DOCUMENT_POSITION_FOLLOWING)) return;
          removeThinkingBlock();
          closeTextBlock();
          closeTraceGroup();
          logo.classList.remove('is-generating');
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
          // The per-turn activity menu follows the last row of the answer.
          opsActive.forEach(function (op) {
            if (op.id === answerOpId) op.row = nextRow;
          });
          nextLogo.classList.add('is-generating');
          createThinkingBlock();
          chatWrap.scrollTop = chatWrap.scrollHeight;
        }

        var toolSteps = {};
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

        // The answer itself is the first operation of the turn: it lands in
        // the menu with its own spinner and counts towards the chat. A title
        // job may follow for a new chat, and this one fades out the moment
        // the reply itself is in.
        var answerOpId = opsBegin('answer', null, { row: row, count: !resumeRequest });
        var answerOpOpen = true;
        var answerActivityRecord = null;
        function closeAnswerOp(record) {
          if (!answerOpOpen) return;
          answerOpOpen = false;
          // The turn is over: whatever it was estimating is settled now.
          clearLiveContext(requestGeneration);
          opsEnd(answerOpId, record || answerActivityRecord);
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
          releaseSteerSplitHandler();
          releaseResumeStream();
          stopThinking();
          removeThinkingBlock();
          logo.classList.remove('is-generating');
          // Make sure an unpainted text block is on screen before the row is
          // judged empty. Replays can finish before their animation frame.
          paintDirtyTextBlocks();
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
          var label = document.createElement('div');
          label.className = 'thinking-indicator generation-time-label';
          actions = Number(actions) || 0;
          label.textContent = translate('chat.simplified') + ' ' + formatElapsed(seconds) + ' · ' + actions + ' ' + translate(actions === 1 ? 'chat.action' : 'chat.actions');
          // The round's label belongs above the prose it timed, which is
          // already on screen when this event arrives. Tools from the same
          // round still go below that prose.
          if (activeText && activeText.el.parentNode === timeline) {
            var group = document.createElement('div');
            group.className = 'tool-trace';
            group.setAttribute('aria-live', 'polite');
            timeline.insertBefore(group, activeText.el);
            group.appendChild(label);
            activeTrace = null;
            return;
          }
          ensureTraceGroup().appendChild(label);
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
          refreshChatActionAvailability();
          opsAdoptConversation(conversationId);
          applyConversationTitle(conversationId, deriveTitle(sourceMessage));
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
          if (event.type === 'resume') {
            // The server's turn clock started before this view attached, so
            // the elapsed indicator keeps counting from the real start.
            var resumedAt = event.startedAt ? parseServerDate(event.startedAt) : null;
            if (resumedAt) thinkingStartedAt = resumedAt.getTime();
            if (event.truncated) {
              var truncatedNote = document.createElement('div');
              truncatedNote.className = 'tool-details-meta';
              truncatedNote.textContent = 'Earlier progress was too large to replay; continuing live from here.';
              timeline.appendChild(truncatedNote);
            }
            return;
          }
          if (event.type === 'thinking') {
            currentRound = Number(event.phase) > 0 ? Number(event.phase) : currentRound + 1;
            closeTextBlock();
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
            closeTextBlock();
            removeThinkingBlock();
            setComposerToolLock(true);
            if (event.name === 'ask_question' && chatInputArea) chatInputArea.classList.add('is-asking');
            setThinkingPhase(TOOL_LABELS[event.name] || event.name);
            var key = String(event.round || 1) + ':' + String(event.index || 0);
            var call = { name: event.name, args: event.args || {} };
            var step = createToolStep(call, true);
            toolSteps[key] = step;
            ensureTraceGroup().appendChild(step);
            if (followOutput) scrollPageBottom(false);
            return;
          }
          if (event.type === 'tool_done') {
            var doneKey = String(event.round || 1) + ':' + String(event.index || 0);
            var doneStep = toolSteps[doneKey];
            if (!doneStep) {
              doneStep = createToolStep(event, false);
              toolSteps[doneKey] = doneStep;
              ensureTraceGroup().appendChild(doneStep);
            } else {
              finishToolStep(doneStep, event);
            }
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
            noteMessageTime(new Date(), 'assistant');
            logo.classList.remove('is-generating');
            if (event.activity) {
              answerActivityRecord = event.activity;
              opsRecordActivity(event.activity);
              // The server's record carries the real token counts now, so the
              // estimates gathered during the stream are dropped rather than
              // added on top of them.
              clearLiveContext(requestGeneration);
            }
            ensureSimplifiedLabels(event.generationTimes);
            assistantMessageId = event.assistantMessageId || null;
            if (assistantMessageId) {
              row.setAttribute('data-assistant-message-id', assistantMessageId);
            }
            if (event.conversationId && event.conversationId !== currentConversationId) {
              currentConversationId = event.conversationId;
              refreshChatActionAvailability();
              // The operations of this turn belong to the chat that has just
              // been created, so they move over to it.
              opsAdoptConversation(event.conversationId);
              applyConversationTitle(event.conversationId, deriveTitle(sourceMessage));
              loadHistoryList(currentConversationId);
              setLastConversationCookie(currentConversationId);
              updateUrlForConversation(currentConversationId, true);
            }
            if (event.toolCalls && event.toolCalls.length && !Object.keys(toolSteps).length) {
              // The stream dropped the tool events (reconnect): rebuild the
              // trace before the answer instead of after it.
              var fallbackTrace = document.createElement('div');
              fallbackTrace.className = 'tool-trace';
              fallbackTrace.setAttribute('aria-live', 'polite');
              if (activeText && activeText.el.parentNode === timeline) {
                timeline.insertBefore(fallbackTrace, activeText.el);
              } else {
                timeline.appendChild(fallbackTrace);
              }
              activeTrace = fallbackTrace;
              event.toolCalls.forEach(function (toolCall, index) {
                var fallbackStep = createToolStep(toolCall, false);
                toolSteps['fallback:' + index] = fallbackStep;
                fallbackTrace.appendChild(fallbackStep);
              });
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
            noteMessageTime(new Date(), 'assistant');
            if (event.activity) {
              answerActivityRecord = event.activity;
              opsRecordActivity(event.activity);
              clearLiveContext();
            }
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
              activeTrace = questionTrace;
              event.toolCalls.forEach(function (toolCall, index) {
                var questionStep = createToolStep(toolCall, false);
                toolSteps['question:' + index] = questionStep;
                questionTrace.appendChild(questionStep);
              });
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
              maybeShowFollowup();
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
            // The answer is over the moment the stream has delivered it:
            // this row fades out of the menu now, and the title job behind it
            // brings its own up if this was a brand-new chat.
            settleSteerMarkers();
            closeAnswerOp();
            // The cached copy was read before the reply existed; the next
            // visit should come back to the saved transcript instead.
            if (resumeRequest && event.conversationId) delete conversationCache[event.conversationId];
            if (wasNewConversation && assistantMessageId && event.conversationId) {
              requestTitle({
                conversationId: event.conversationId,
                assistantMessageId: assistantMessageId,
                message: sourceMessage,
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
              // A failed attempt is an activity row too, even when the client
              // immediately reconnects and the next attempt succeeds.
              if (error && error.activity) opsRecordActivity(error.activity);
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
            logo.classList.remove('is-generating');
            if (error && error.activity) {
              answerActivityRecord = error.activity;
              opsRecordActivity(error.activity);
            }
            closeAnswerOp(error && error.activity ? error.activity : answerActivityRecord);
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

      function steerActiveTurn(text, marker) {
        if (!currentConversationId) {
          enqueueMessage(text, marker && marker.row);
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
          body: JSON.stringify({ conversationId: currentConversationId, message: text }),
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
                handleUserMessage(text, { row: marker && marker.row });
              } else {
                enqueueMessage(text, marker && marker.row);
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
              enqueueMessage(text, marker.row);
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
        if (isResponding) {
          // Steer the running turn: show the message now and inject it into
          // the model context on the next round/tool step.
          var sentAtNow = new Date();
          noteMessageTime(sentAtNow, 'user');
          var steerRow = addBubble(value, 'user', sentAtNow);
          steerRow.setAttribute('data-inline-steer', 'true');
          // Cut the live assistant timeline now, so everything the model
          // writes after this point appears below the user's message.
          if (activeAssistantSplit) activeAssistantSplit(steerRow);
          var marker = { row: steerRow, content: value, messageId: null, delivered: false, settled: false };
          steerMarkers.push(marker);
          setSteerStatus(steerRow, 'sending');
          refreshEdit();
          input.value = '';
          autosizeInput();
          scrollPageBottom(false);
          updateScrollBtn();
          hideFollowup();
          steerActiveTurn(value, marker);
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
          : addBubble(value, 'user', sentAt);
        // A row that was waiting in the local queue is being sent for real
        // now: the steering status no longer applies to it.
        var staleStatus = row.querySelector('.msg-steer-status');
        if (staleStatus) staleStatus.remove();
        row.removeAttribute('data-steer-state');
        row.removeAttribute('data-inline-steer');
        refreshEdit();
        input.value = '';
        autosizeInput();
        scrollPageBottom(false);
        updateScrollBtn();
        hideFollowup();
        questionDock.classList.remove('is-active');
        questionDock.innerHTML = '';
        if (chatInputArea) chatInputArea.classList.remove('is-asking');
        sendBotReply(value);
      }

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        // A live slash command takes the send: the Send button, like Enter,
        // runs the highlighted action rather than posting "/new" as a
        // message. With no command the text is sent as usual.
        if (slashCommandActive) {
          if (slashCommandCard) slashCommandRun(slashCommandCard);
          return;
        }
        var value = input.value.trim();
        if (!value) return;
        handleUserMessage(value);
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
      var cropImage = null;
      var cropObjectUrl = null;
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
        cropOffsetX = Math.max(-(boundWidth - canvasSize) / 2, Math.min((boundWidth - canvasSize) / 2, cropOffsetX));
        cropOffsetY = Math.max(-(boundHeight - canvasSize) / 2, Math.min((boundHeight - canvasSize) / 2, cropOffsetY));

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

      function hideProfileCrop() {
        cropOpen = false;
        if (cropOverlay) {
          cropOverlay.classList.remove('is-visible');
          cropOverlay.hidden = true;
        }
        cropImage = null;
        cropPointer = null;
        if (cropObjectUrl) URL.revokeObjectURL(cropObjectUrl);
        cropObjectUrl = null;
        if (cropSaveBtn) cropSaveBtn.disabled = true;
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
        saveProfileImage(cropCanvas.toDataURL('image/jpeg', 0.88))
          .then(function () {
            closeProfileCrop();
            if (profileImageStatus) profileImageStatus.textContent = translate('identity.photoSaved');
          })
          .catch(function () { cropSaveBtn.disabled = false; });
      });
      function saveProfileImage(image) {
        setCropStatus(translate('identity.saving'));
        return fetch('/api/auth/profile-image', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profileImage: image }),
        }).then(function (response) {
          if (!response.ok) return response.json().then(function (data) { throw new Error(data.error || translate('identity.photoSaveError')); });
          return response.json();
        }).then(function (data) {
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
        if (opsMenuOpen) setOpsMenuOpen(false);
        if (typeof setActionPanelOpen === 'function') setActionPanelOpen(false);
        if (typeof setModelPickerOpen === 'function') setModelPickerOpen(false);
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
          'pull.newChat': 'New chat',
          'loading.title': 'Loading your chat',
          'loading.subtitle': 'Getting things ready',
          'composer.placeholder': 'Message Initium…',
          'composer.messageLabel': 'Message',
          'composer.send': 'Send message',
          'composer.voice': 'Voice input',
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
          'usage.desc': 'Estimated token totals from your conversations.',
          'usage.model': 'Model',
          'usage.input': 'Input tokens',
          'usage.output': 'Output tokens',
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
          'usage.outputTokensShort': 'Output',
          'usage.averagePerAnswer': 'Avg. per answer',
          'usage.last14Days': 'Tokens over the last 14 days',
          'usage.splitTitle': 'Input vs output',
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
          'storage.desc': 'Estimated space used by the data saved to your account.',
          'storage.totalStored': 'Total stored',
          'storage.chats': 'Chats',
          'storage.messages': 'Messages',
          'storage.activityLog': 'Activity log',
          'storage.messageBytes': 'Message data',
          'storage.profilePhoto': 'Profile photo',
          'storage.byTypeTitle': 'Storage by type',
          'storage.activity': 'Activity log',
          'storage.conversations': 'Chat titles',
          'storage.profile': 'Profile photo',
          'storage.other': 'Account & settings',
          'storage.dailyTitle': 'Data added over the last 14 days',
          'storage.chatsTitle': 'Largest chats',
          'storage.chatDetail': '{n} messages',
          'storage.chatUpdated': 'Last updated {time}',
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
          'historyNav.lastActive': 'Last active {time}',
          'historyNav.loadMore': 'Load more chats',
          'historyNav.loadingMore': 'Loading more chats…',
          'historyGroups.today': 'Today',
          'historyGroups.yesterday': 'Yesterday',
          'historyGroups.thisWeek': 'This week',
          'historyGroups.lastWeek': 'Last week',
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
          'settings.languageAuto': 'Auto Detect'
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
        // The context meter builds its legend and labels in script, so it
        // needs a repaint after a language switch like the static labels get
        // from translateElement().
        if (typeof paintContextUsage === 'function') paintContextUsage();
        if (autoLanguageOption) autoLanguageOption.textContent = translate('settings.languageAuto');
        var typeLabel = accountType === 'Premium ultra' ? translate('account.premiumUltra') : translate('account.standard');
        if (settingsAccountTypeEl) settingsAccountTypeEl.textContent = typeLabel;
        if (accountTypeEl) accountTypeEl.textContent = typeLabel;
        if (typeof tickStatusChecked === 'function') tickStatusChecked();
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
      var usageRequestedAt = 0;
      var usageInFlight = null;
      var lastUsageStats = null;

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

      function usageTotal(entry) {
        if (!entry) return 0;
        return Math.max(0, Number(entry.totalTokens != null ? entry.totalTokens : (Number(entry.inputTokens) || 0) + (Number(entry.outputTokens) || 0)) || 0);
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

      function renderUsageStats(data) {
        lastUsageStats = data || null;
        var account = (data && data.account) || null;
        var usage = (data && data.usage) || {};
        var byModel = Array.isArray(usage.byModel) ? usage.byModel : [];
        var byTask = Array.isArray(usage.byTask) ? usage.byTask : [];
        var daily = Array.isArray(usage.daily) ? usage.daily : [];
        var activity = Array.isArray(usage.activity) ? usage.activity : [];
        var inputTokens = Math.max(0, Number(usage.inputTokens) || 0);
        var outputTokens = Math.max(0, Number(usage.outputTokens) || 0);
        var totalTokens = Math.max(0, Number(usage.totalTokens) || (inputTokens + outputTokens));
        var answerTask = byTask.find(function (entry) { return entry.kind === 'answer'; }) || null;
        var answerCount = answerTask ? Math.max(0, Number(answerTask.count) || 0) : 0;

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
        }

        if (usageUpdated) {
          usageUpdated.textContent = usage.updatedAt || totalTokens
            ? translate('usage.updated', { time: (parseServerDate(usage.updatedAt) || new Date()).toLocaleString() })
            : translate('usage.noActivity');
        }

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

        // --- Last 14 days: stack input and output. The server may return an
        // empty series, so the window is padded with zeroes and today is
        // always the last bar.
        var dayMap = {};
        daily.forEach(function (entry) {
          if (entry && entry.date) dayMap[entry.date] = entry;
        });
        var labels = [];
        var inputValues = [];
        var outputValues = [];
        for (var i = 13; i >= 0; i--) {
          var day = new Date();
          day.setUTCHours(0, 0, 0, 0);
          day.setUTCDate(day.getUTCDate() - i);
          var key = day.toISOString().slice(0, 10);
          var dayEntry = dayMap[key] || null;
          labels.push(i === 0 ? translate('usage.today') : day.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' }));
          inputValues.push(dayEntry ? Math.max(0, Number(dayEntry.inputTokens) || 0) : 0);
          outputValues.push(dayEntry ? Math.max(0, Number(dayEntry.outputTokens) || 0) : 0);
        }
        window.InitiumCharts.stackedBars(usageDailyChart, {
          labels: labels,
          series: [
            { name: translate('usage.inputTokensShort'), values: inputValues, color: 'var(--accent)' },
            { name: translate('usage.outputTokensShort'), values: outputValues, color: 'var(--accent-text)' }
          ],
          formatter: formatCompactNumber,
          totalLabel: translate('usage.total'),
          ariaLabel: translate('usage.last14Days'),
          emptyText: translate('usage.empty')
        });

        // --- Input vs output ring.
        window.InitiumCharts.donut(usageSplitChart, {
          segments: [
            { label: translate('usage.inputTokensShort'), value: inputTokens, color: 'var(--accent)' },
            { label: translate('usage.outputTokensShort'), value: outputTokens, color: 'var(--accent-text)' }
          ],
          centerValue: formatCompactNumber(totalTokens),
          centerLabel: translate('usage.totalTokens'),
          formatter: formatCompactNumber,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('usage.splitTitle'),
          emptyText: translate('usage.empty')
        });

        // --- Task mix. Only answers and titles get their own row; every
        // other kind (retries, highlights, suggestions, and any future kinds)
        // is folded into one "Other" row instead of repeating the label once
        // per kind.
        var taskLabels = {
          answer: translate('usage.answers'),
          title: translate('usage.titles')
        };
        var taskRows = {};
        byTask.forEach(function (entry) {
          if (!entry) return;
          var isNamed = !!taskLabels[entry.kind];
          var key = isNamed ? entry.kind : 'other';
          if (!taskRows[key]) {
            taskRows[key] = {
              label: isNamed ? taskLabels[entry.kind] : translate('usage.otherTasks'),
              value: 0,
              count: 0
            };
          }
          taskRows[key].value += usageTotal(entry);
          taskRows[key].count += Math.max(0, Number(entry.count) || 0);
        });
        // Named kinds keep the server's count ordering; "Other" comes last.
        var taskItems = Object.keys(taskRows)
          .filter(function (key) { return key !== 'other'; })
          .map(function (key) { return taskRows[key]; });
        if (taskRows.other) taskItems.push(taskRows.other);
        taskItems = taskItems
          .filter(function (row) { return row.value > 0; })
          .map(function (row, index) {
            return {
              label: row.label,
              value: row.value,
              color: index === 0 ? 'var(--accent)' : 'var(--accent-text)',
              detail: formatCompactNumber(row.count) + ' ' + translate('usage.aiTasks')
            };
          });
        window.InitiumCharts.horizontalBars(usageTaskChart, {
          items: taskItems,
          formatter: formatCompactNumber,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('usage.byTaskTitle'),
          emptyText: translate('usage.empty')
        });

        // --- Model mix. model_usage rows can predate per-model keys; those
        // legacy rows arrive under the provider label "Legacy cloud".
        var modelItems = byModel
          .filter(function (entry) { return entry && usageTotal(entry) > 0; })
          .map(function (entry, index) {
            var providerLabel = entry.providerLabel || entry.provider || '';
            var modelName = entry.model || translate('usage.unknownModel');
            var label = entry.label || (providerLabel && providerLabel !== 'Legacy cloud'
              ? providerLabel + ' · ' + modelName
              : modelName);
            return {
              label: label,
              value: usageTotal(entry),
              color: index === 0 ? 'var(--accent)' : (index === 1 ? 'var(--accent-text)' : 'var(--fg-muted)'),
              detail: formatCompactNumber(entry.inputTokens) + ' / ' + formatCompactNumber(entry.outputTokens),
              tooltipDetail: translate('usage.inputTokensShort') + ': ' + formatCompactNumber(entry.inputTokens) +
                ' · ' + translate('usage.outputTokensShort') + ': ' + formatCompactNumber(entry.outputTokens)
            };
          });
        window.InitiumCharts.horizontalBars(usageModelChart, {
          items: modelItems,
          formatter: formatCompactNumber,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('usage.byModelTitle'),
          emptyText: translate('usage.empty')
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
                    outputTokens: cloud.outputTokens || 0,
                    totalTokens: cloud.totalTokens || 0,
                    updatedAt: data.updatedAt || null,
                    byModel: (data.usage && data.usage.byModel) || [],
                    byTask: [],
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
      refreshUsageStats();

      // Storage panel: the sizes are estimated from the account's saved text
      // payload (messages, activity, titles, profile image) rather than the raw
      // database file, which is shared by every account.
      var storageStatsContainer = document.getElementById('settings-storage-stats');
      var storageUpdated = document.getElementById('settings-storage-updated');
      var storageTypeChart = document.getElementById('storage-type-chart');
      var storageDailyChart = document.getElementById('storage-daily-chart');
      var storageChatsChart = document.getElementById('storage-chats-chart');
      var storageRequestedAt = 0;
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

      function storageDayLabel(value) {
        var date = parseServerDate(value + 'T00:00:00Z');
        if (!date || isNaN(date.getTime())) return value;
        if (value === new Date().toISOString().slice(0, 10)) return translate('usage.today');
        return date.toLocaleDateString([], { month: 'short', day: 'numeric', timeZone: 'UTC' });
      }

      function renderStorageStats(data) {
        lastStorageStats = data || null;
        var totalBytes = Math.max(0, Number(data && data.totalBytes) || 0);
        var counts = (data && data.counts) || {};
        var breakdown = Array.isArray(data && data.breakdown) ? data.breakdown : [];
        var topChats = Array.isArray(data && data.topConversations) ? data.topConversations : [];
        var daily = Array.isArray(data && data.daily) ? data.daily : [];

        if (storageStatsContainer) {
          storageStatsContainer.innerHTML = '';
          appendStorageStat(translate('storage.totalStored'), formatStorageBytes(totalBytes));
          appendStorageStat(translate('storage.chats'), formatTokenCount(counts.conversations));
          appendStorageStat(translate('storage.messages'), formatTokenCount(counts.messages));
          appendStorageStat(translate('storage.activityLog'), formatTokenCount(counts.activity));
          appendStorageStat(translate('storage.messageBytes'), formatStorageBytes(storageBreakdownBytes(breakdown, 'messages')));
          appendStorageStat(translate('storage.profilePhoto'), formatStorageBytes(storageBreakdownBytes(breakdown, 'profile')));
        }

        if (storageUpdated) {
          if (totalBytes > 0) {
            var stamp = parseServerDate(data && data.generatedAt) || new Date();
            storageUpdated.textContent = translate('storage.updated', { time: stamp.toLocaleString() });
          } else {
            storageUpdated.textContent = translate('storage.empty');
          }
        }

        if (!window.InitiumCharts) {
          [storageTypeChart, storageDailyChart, storageChatsChart].forEach(function (el) {
            if (el) el.textContent = translate('storage.loading');
          });
          return;
        }

        // --- Storage by type: how the saved payload splits between messages,
        // the activity log, chat titles, the profile photo and account rows.
        var typeSegments = breakdown
          .filter(function (entry) { return entry && Number(entry.bytes) > 0; })
          .map(function (entry) {
            return {
              label: storageBreakdownLabel(entry.key),
              value: Math.max(0, Number(entry.bytes) || 0)
            };
          });
        window.InitiumCharts.donut(storageTypeChart, {
          segments: typeSegments,
          centerValue: formatStorageBytes(totalBytes),
          centerLabel: translate('storage.totalStored'),
          formatter: formatStorageBytes,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('storage.byTypeTitle'),
          emptyText: translate('storage.empty')
        });

        // --- Largest chats: message content plus their activity payload.
        var chatItems = topChats
          .filter(function (entry) { return entry && Number(entry.totalBytes) > 0; })
          .map(function (entry) {
            return {
              label: entry.title || translate('storage.unknownChat'),
              value: Math.max(0, Number(entry.totalBytes) || 0),
              detail: translate('storage.chatDetail', { n: formatTokenCount(entry.messageCount) }),
              tooltipDetail: entry.updatedAt
                ? translate('storage.chatUpdated', { time: formatUsageDate(entry.updatedAt) })
                : ''
            };
          });
        window.InitiumCharts.horizontalBars(storageChatsChart, {
          items: chatItems,
          formatter: formatStorageBytes,
          percentOfTotal: translate('usage.percentOfTotal'),
          ariaLabel: translate('storage.chatsTitle'),
          emptyText: translate('storage.empty')
        });

        // --- The last two weeks of additions, split into messages and the
        // activity log. The server pads the window so the bars always line up.
        var labels = [];
        var messageValues = [];
        var activityValues = [];
        daily.forEach(function (entry) {
          if (!entry) return;
          labels.push(storageDayLabel(entry.date));
          messageValues.push(Math.max(0, Number(entry.messageBytes) || 0));
          activityValues.push(Math.max(0, Number(entry.activityBytes) || 0));
        });
        window.InitiumCharts.stackedBars(storageDailyChart, {
          labels: labels,
          series: [
            { name: translate('storage.messages'), values: messageValues, color: 'var(--accent)' },
            { name: translate('storage.activity'), values: activityValues, color: 'var(--accent-text)' }
          ],
          formatter: formatStorageBytes,
          totalLabel: translate('storage.totalStored'),
          ariaLabel: translate('storage.dailyTitle'),
          emptyText: translate('storage.noRecent')
        });
      }

      function refreshStorageStats() {
        if (!storageStatsContainer && !storageTypeChart) return Promise.resolve();
        if (storageInFlight) return storageInFlight;
        if (Date.now() - storageRequestedAt < 4000 && lastStorageStats) {
          renderStorageStats(lastStorageStats);
          return Promise.resolve();
        }
        storageRequestedAt = Date.now();
        storageInFlight = fetch('/api/chat/storage', { cache: 'no-store' })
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
          });
        return storageInFlight;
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
    })();
