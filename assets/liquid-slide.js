/* Brief v2.7.5 — Liquid Glass Slide Bubble Controller + Live Mode Mic FLIP Transition */
(function () {
  'use strict';

  var attached = new WeakSet();
  var activeTrackers = [];

  function attachLiquidScrollbar(el) {
    if (!el || attached.has(el)) return;
    attached.add(el);
    el.classList.add('has-liquid-scroll');

    var track = document.createElement('div');
    track.className = 'liquid-scroll-track';
    var bubble = document.createElement('div');
    bubble.className = 'liquid-scroll-bubble';
    track.appendChild(bubble);
    document.body.appendChild(track);

    var idleTimer = null;
    var fadeTimer = null;
    var lastTop = el.scrollTop || 0;
    var lastTs = performance.now();
    var dragging = false;
    var dragStartY = 0;
    var dragStartTop = 0;

    function layoutBubble() {
      var rect = el.getBoundingClientRect();
      var sh = el.scrollHeight;
      var ch = el.clientHeight;
      if (rect.width < 40 || rect.height < 60 || sh <= ch + 4) {
        track.classList.remove('is-visible');
        return false;
      }
      var pad = 6;
      var trackH = Math.max(40, rect.height - pad * 2);
      track.style.top = (rect.top + pad) + 'px';
      track.style.left = (rect.right - 15) + 'px';
      track.style.height = trackH + 'px';

      var ratio = ch / sh;
      var bubH = Math.max(38, Math.min(trackH * 0.65, trackH * ratio));
      var maxScroll = Math.max(1, sh - ch);
      var progress = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
      var yPos = progress * Math.max(0, trackH - bubH);
      bubble.style.height = bubH + 'px';
      bubble.style.setProperty('--liq-y', yPos.toFixed(1) + 'px');
      return true;
    }

    function onScroll() {
      if (!layoutBubble()) return;
      var now = performance.now();
      var dt = Math.max(8, now - lastTs);
      var vel = Math.abs((el.scrollTop || 0) - lastTop) / dt;
      lastTop = el.scrollTop || 0;
      lastTs = now;

      var stretchY = Math.min(1.24, 1 + vel * 0.14);
      var scaleX = Math.max(0.84, 1 - vel * 0.08);
      bubble.style.setProperty('--liq-sy', stretchY.toFixed(3));
      bubble.style.setProperty('--liq-sx', scaleX.toFixed(3));

      bubble.classList.remove('is-wiggling');
      track.classList.add('is-visible');

      clearTimeout(idleTimer);
      clearTimeout(fadeTimer);
      if (!dragging) {
        idleTimer = setTimeout(function () {
          bubble.style.setProperty('--liq-sy', '1');
          bubble.style.setProperty('--liq-sx', '1');
          bubble.classList.remove('is-wiggling');
          void bubble.offsetWidth;
          bubble.classList.add('is-wiggling');
          fadeTimer = setTimeout(function () {
            if (!dragging) track.classList.remove('is-visible');
            bubble.classList.remove('is-wiggling');
          }, 500);
        }, 150);
      }
    }

    bubble.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      dragStartY = e.clientY;
      dragStartTop = el.scrollTop;
      track.classList.add('is-dragging', 'is-visible');
      bubble.classList.remove('is-wiggling');
      clearTimeout(idleTimer);
      clearTimeout(fadeTimer);
      try { bubble.setPointerCapture(e.pointerId); } catch (_) {}
    });

    bubble.addEventListener('pointermove', function (e) {
      if (!dragging) return;
      var trackH = Math.max(1, track.getBoundingClientRect().height - bubble.getBoundingClientRect().height);
      var maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
      var dy = e.clientY - dragStartY;
      el.scrollTop = dragStartTop + (dy / trackH) * maxScroll;
      layoutBubble();
    });

    function endDrag() {
      if (!dragging) return;
      dragging = false;
      track.classList.remove('is-dragging');
      bubble.classList.remove('is-wiggling');
      void bubble.offsetWidth;
      bubble.classList.add('is-wiggling');
      fadeTimer = setTimeout(function () {
        track.classList.remove('is-visible');
        bubble.classList.remove('is-wiggling');
      }, 520);
    }

    bubble.addEventListener('pointerup', endDrag);
    bubble.addEventListener('pointercancel', endDrag);
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', function () {
      if (track.classList.contains('is-visible')) layoutBubble();
    }, { passive: true });

    activeTrackers.push({ el: el, track: track, layout: layoutBubble });
  }

  function bindEffortSliderBubble(trackId) {
    var tr = document.getElementById(trackId);
    if (!tr || tr.dataset.liquidBound) return;
    tr.dataset.liquidBound = '1';
    var settleTimer = null;
    tr.addEventListener('pointerdown', function () {
      clearTimeout(settleTimer);
      tr.classList.remove('is-liquid-settle');
      tr.classList.add('is-liquid-sliding');
    });
    function release() {
      if (!tr.classList.contains('is-liquid-sliding')) return;
      tr.classList.remove('is-liquid-sliding');
      tr.classList.remove('is-liquid-settle');
      void tr.offsetWidth;
      tr.classList.add('is-liquid-settle');
      clearTimeout(settleTimer);
      settleTimer = setTimeout(function () {
        tr.classList.remove('is-liquid-settle');
      }, 480);
    }
    tr.addEventListener('pointerup', release);
    tr.addEventListener('pointercancel', release);
  }

  function scanContainers() {
    var selectors = ['#messages', '#sidebar-list', '#brief-exam-body', '.modal-body'];
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) attachLiquidScrollbar(list[j]);
    }
    bindEffortSliderBubble('effort-analog-track');
    bindEffortSliderBubble('mc-effort-analog-track');
  }

  /* Live Mode — Smooth Chat Bar Fade + Mic FLIP Glide (Enter & Exit) */
  function createMicGhost(fromRect, sourceEl) {
    var ghost = document.createElement('div');
    ghost.className = 'live-mic-morph-ghost';
    ghost.style.left = fromRect.left + 'px';
    ghost.style.top = fromRect.top + 'px';
    ghost.style.width = Math.max(32, fromRect.width) + 'px';
    ghost.style.height = Math.max(32, fromRect.height) + 'px';
    var svg = sourceEl && sourceEl.querySelector ? sourceEl.querySelector('svg') : null;
    if (svg) {
      ghost.appendChild(svg.cloneNode(true));
    } else {
      ghost.innerHTML = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2.5" width="6" height="11" rx="3"></rect><path d="M5 10a7 7 0 0 0 14 0"></path><line x1="12" y1="17" x2="12" y2="21"></line></svg>';
    }
    document.body.appendChild(ghost);
    return ghost;
  }

  function animateGhostFlip(ghost, fromRect, toRect, targetEl, durationMs) {
    var dx = toRect.left - fromRect.left;
    var dy = toRect.top - fromRect.top;
    var sx = Math.max(0.5, toRect.width / Math.max(1, fromRect.width));
    var sy = Math.max(0.5, toRect.height / Math.max(1, fromRect.height));
    if (targetEl) targetEl.style.opacity = '0';

    var cleanup = function () {
      if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
      if (targetEl) {
        targetEl.style.opacity = '';
        targetEl.classList.remove('live-mic-land-settle');
        void targetEl.offsetWidth;
        targetEl.classList.add('live-mic-land-settle');
        setTimeout(function () { targetEl.classList.remove('live-mic-land-settle'); }, 360);
      }
    };

    if (typeof ghost.animate === 'function') {
      var anim = ghost.animate([
        { transform: 'translate3d(0,0,0) scale(1,1)', opacity: 1 },
        { transform: 'translate3d(' + (dx * 0.55).toFixed(1) + 'px,' + (dy * 0.55 - 12).toFixed(1) + 'px,0) scale(' + ((1 + sx) * 0.54).toFixed(3) + ',' + ((1 + sy) * 0.54).toFixed(3) + ')', opacity: 1 },
        { transform: 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(' + sx.toFixed(3) + ',' + sy.toFixed(3) + ')', opacity: 0.96 }
      ], {
        duration: durationMs || 430,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards'
      });
      anim.onfinish = cleanup;
      setTimeout(cleanup, (durationMs || 430) + 120);
    } else {
      ghost.style.transition = 'transform ' + (durationMs || 430) + 'ms cubic-bezier(0.22, 1, 0.36, 1)';
      requestAnimationFrame(function () {
        ghost.style.transform = 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0) scale(' + sx.toFixed(3) + ',' + sy.toFixed(3) + ')';
      });
      setTimeout(cleanup, (durationMs || 430) + 40);
    }
  }

  function enterLiveTransition(opts) {
    opts = opts || {};
    var src = opts.sourceMicEl;
    var dst = opts.targetMicEl;
    var dock = opts.composerDockEl;
    var srcRect = src && src.getBoundingClientRect ? src.getBoundingClientRect() : null;
    if (dock) {
      dock.classList.remove('live-composer-returning');
      dock.classList.add('live-composer-exiting');
    }
    if (!srcRect || srcRect.width < 8 || !dst) return;
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        var dstRect = dst.getBoundingClientRect();
        if (!dstRect || dstRect.width < 8) return;
        var ghost = createMicGhost(srcRect, src);
        animateGhostFlip(ghost, srcRect, dstRect, dst, 440);
      });
    });
  }

  function exitLiveTransition(opts) {
    opts = opts || {};
    var src = opts.sourceMicEl;
    var dst = opts.targetMicEl;
    var dock = opts.composerDockEl;
    var srcRect = src && src.getBoundingClientRect ? src.getBoundingClientRect() : null;
    if (dock) {
      dock.classList.remove('live-composer-exiting');
      dock.classList.remove('live-composer-returning');
      void dock.offsetWidth;
      dock.classList.add('live-composer-returning');
      setTimeout(function () { dock.classList.remove('live-composer-returning'); }, 440);
    }
    if (!srcRect || srcRect.width < 8 || !dst) return;
    requestAnimationFrame(function () {
      var dstRect = dst.getBoundingClientRect();
      if (!dstRect || dstRect.width < 8) return;
      var ghost = createMicGhost(srcRect, src);
      animateGhostFlip(ghost, srcRect, dstRect, dst, 420);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanContainers);
  } else {
    scanContainers();
  }
  var mo = null;
  try {
    mo = new MutationObserver(function () {
      scanContainers();
    });
    if (document.body) mo.observe(document.body, { childList: true, subtree: true });
    else document.addEventListener('DOMContentLoaded', function () {
      if (document.body) mo.observe(document.body, { childList: true, subtree: true });
    });
  } catch (_) {}

  window.BriefLiquidSlide = {
    attach: attachLiquidScrollbar,
    scan: scanContainers
  };
  window.BriefLiveTransition = {
    enter: enterLiveTransition,
    exit: exitLiveTransition
  };
})();
