/**
 * Boot: render registered chapters, build the table of contents, wire up
 * scroll-spy, the reading progress bar and the mobile menu.
 *
 * Chapters are initialized lazily: only chapters near the viewport run init()
 * (which creates WebGL contexts). When a chapter scrolls far away, its demos
 * are disposed and its DOM is replaced by a height-preserving placeholder, so
 * the page never exceeds the browser's WebGL context limit. Scrolling back
 * re-renders and re-initializes the chapter from scratch.
 */
(function () {
  'use strict';

  var T = window.GfxTutorial;
  var chaptersEl = document.getElementById('chapters');
  var tocEl = document.getElementById('toc');

  var chapters = T.chapters.slice().sort(function (a, b) {
    return String(a.num).localeCompare(String(b.num));
  });

  // Group chapters for the sidebar.
  var groups = [];
  chapters.forEach(function (ch) {
    var name = ch.group || '基础';
    var last = groups[groups.length - 1];
    if (!last || last.name !== name) {
      last = { name: name, items: [] };
      groups.push(last);
    }
    last.items.push(ch);
  });

  tocEl.innerHTML = groups.map(function (g) {
    return (
      '<div class="toc-group">' +
      '<div class="toc-group-title">' + T.escapeHtml(g.name) + '</div>' +
      g.items.map(function (ch) {
        return (
          '<a href="#ch-' + ch.id + '" data-ch="' + ch.id + '">' +
          '<span class="toc-num">' + T.escapeHtml(ch.num) + '</span>' +
          '<span>' + T.escapeHtml(ch.title) + '</span>' +
          '</a>'
        );
      }).join('') +
      '</div>'
    );
  }).join('');

  function chapterHtml(ch) {
    return (
      '<div class="chapter-head">' +
      '<span class="chapter-num">' + T.escapeHtml(ch.num) + '</span>' +
      '<div>' +
      '<h2>' + T.escapeHtml(ch.title) + '</h2>' +
      '<p class="chapter-sub">' + T.escapeHtml(ch.subtitle || '') + '</p>' +
      '</div>' +
      '</div>' +
      ch.render()
    );
  }

  // Render every chapter section first (static HTML, no demos yet) so the
  // page height and scrollbar are correct from the start.
  var chapterById = {};
  chapters.forEach(function (ch) {
    var section = document.createElement('section');
    section.className = 'chapter';
    section.id = 'ch-' + ch.id;
    section.innerHTML = chapterHtml(ch);
    chaptersEl.appendChild(section);
    ch._el = section;
    ch._active = false;
    ch._rendered = true;
    chapterById[ch.id] = ch;
  });

  function activate(ch) {
    if (!ch || ch._active) return;
    ch._active = true;
    if (!ch._rendered) {
      ch._el.style.minHeight = '';
      ch._el.innerHTML = chapterHtml(ch);
      ch._rendered = true;
    }
    try {
      if (ch.init) ch.init(ch._el);
    } catch (err) {
      console.error('[tutorial] chapter init failed: ' + ch.id, err);
    }
  }

  function deactivate(ch) {
    if (!ch || !ch._active) return;
    ch._active = false;
    T._disposeWithin(ch._el);
    // Keep the section's height so clearing the DOM does not jump the scroll.
    var h = ch._el.offsetHeight;
    ch._el.style.minHeight = h + 'px';
    ch._el.innerHTML = '';
    ch._rendered = false;
  }

  // Activate chapters within a generous margin around the viewport. The margin
  // keeps the current chapter and its neighbours alive while reading, but
  // releases contexts once the reader moves several screens away.
  var CHAPTER_MARGIN = 1200;
  var chapterObserver = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var id = e.target.id.replace(/^ch-/, '');
      var ch = chapterById[id];
      if (!ch) return;
      if (e.isIntersecting) activate(ch);
      else deactivate(ch);
    });
  }, { rootMargin: CHAPTER_MARGIN + 'px 0px ' + CHAPTER_MARGIN + 'px 0px', threshold: 0 });
  chapters.forEach(function (ch) { chapterObserver.observe(ch._el); });

  // Activate the chapters already near the viewport immediately (the observer
  // callback is asynchronous, and we do not want a flash of empty canvases).
  chapters.forEach(function (ch) {
    var r = ch._el.getBoundingClientRect();
    if (r.bottom > -CHAPTER_MARGIN && r.top < window.innerHeight + CHAPTER_MARGIN) {
      activate(ch);
    }
  });

  // Scroll-spy.
  var links = Array.prototype.slice.call(tocEl.querySelectorAll('a'));
  var visible = new Set();
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) {
      var id = e.target.id.replace(/^ch-/, '');
      if (e.isIntersecting) visible.add(id);
      else visible.delete(id);
    });
    var active = null;
    for (var i = 0; i < chapters.length; i++) {
      if (visible.has(chapters[i].id)) { active = chapters[i].id; break; }
    }
    if (active) {
      links.forEach(function (a) {
        a.classList.toggle('active', a.getAttribute('data-ch') === active);
      });
    }
  }, { rootMargin: '-8% 0px -72% 0px', threshold: 0 });
  chapters.forEach(function (ch) { io.observe(ch._el); });

  // Reading progress.
  var bar = document.getElementById('progress-bar');
  function onScroll() {
    var doc = document.documentElement;
    var max = doc.scrollHeight - window.innerHeight;
    var p = max > 0 ? window.scrollY / max : 0;
    bar.style.width = (T.clamp(p, 0, 1) * 100).toFixed(2) + '%';
  }
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();

  // Mobile menu.
  var sidebar = document.getElementById('sidebar');
  var menuBtn = document.getElementById('menu-btn');
  menuBtn.addEventListener('click', function () {
    sidebar.classList.toggle('open');
  });
  tocEl.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a');
    if (!link) return;
    sidebar.classList.remove('open');
    // Activate the target chapter before the browser scrolls to it, so the
    // section has its real height and its demos are ready.
    var id = link.getAttribute('data-ch');
    if (id && chapterById[id]) activate(chapterById[id]);
  });

  // Three-backend shader tabs (delegated click handler).
  document.addEventListener('click', function (e) {
    var tab = e.target.closest && e.target.closest('.shader-tab');
    if (!tab) return;
    var wrap = tab.closest('.shader-tabs');
    if (!wrap) return;
    var lang = tab.getAttribute('data-lang');
    Array.prototype.forEach.call(wrap.querySelectorAll('.shader-tab'), function (t) {
      t.classList.toggle('active', t === tab);
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('.shader-pane'), function (p) {
      p.classList.toggle('active', p.getAttribute('data-lang') === lang);
    });
  });

  // Deep link: activate the target chapter before scrolling to it.
  if (location.hash) {
    var targetId = location.hash.slice(1).replace(/^ch-/, '');
    var targetCh = chapterById[targetId];
    if (targetCh) {
      activate(targetCh);
      setTimeout(function () { targetCh._el.scrollIntoView(); }, 60);
    }
  }
})();
