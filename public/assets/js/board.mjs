/* Leader board: live data, paging, and the projector controls. */
import { store, toast, takeFragment, keepAwake, ordinal } from './ui.mjs';
import { parseLink } from './core/links.mjs';
import { BoardClient, rowOf } from './core/client.mjs';
import { display } from './core/alias.mjs';
import { Transport } from './transport.mjs';
import { applyTheme as applyCustomTheme } from './theme-ui.mjs';
import * as db from './db.mjs';

{
  const LB = { store, toast, cfg: { idleResetMs: 60000, pageSize: 0, autoAdvanceMs: 0 } };
  var paging = window.LB.paging;

  var boardEl     = document.getElementById('board');
  var rowsEl      = document.getElementById('rows');
  var headEl      = document.getElementById('grid-head');
  var podiumEl    = document.getElementById('podium');
  var titleEl     = document.getElementById('board-title');
  var messageEl   = document.getElementById('board-message');
  var pagerEl     = document.getElementById('pager');
  var pageIndEl   = document.getElementById('page-indicator');
  var idleRuleEl  = document.getElementById('idle-rule');
  var idleFillEl  = document.getElementById('idle-fill');
  var connEl      = document.getElementById('conn');
  var settingsEl  = document.getElementById('settings');
  var columnsBtn  = document.getElementById('btn-columns');

  var MIN_SCALE = 0.8, MAX_SCALE = 2.0, SCALE_STEP = 0.1;
  var IDLE_WARN_MS = 10000;   // the countdown rule appears this long before the jump
  var CHROME_HIDE_MS = 5000;

  var state = {
    data: null,
    page: 0,
    pageSize: 0,          // rows per page actually in use (0 before first layout)
    pageCount: 1,
    podiumVisible: false,
    columns: 1,           // 2 only while it is switched on and there is room
    seenCompletions: {},  // participant id -> array of challenge numbers, for flashes
    seenAwards: {},
    autoSuspended: false
  };

  var settings = {
    pageSize: firstNumber(LB.store('board.pageSize'), LB.cfg.pageSize, 0),
    podium: firstBool(LB.store('board.podium'), true),
    autoAdvance: firstBool(LB.store('board.autoAdvance'), LB.cfg.autoAdvanceMs > 0),
    twoColumns: firstBool(LB.store('board.twoColumns'), false),
    scale: firstNumber(LB.store('board.scale'), 1, 1),
    dark: firstBool(LB.store('board.dark'), false)
  };

  function firstNumber() {
    for (var i = 0; i < arguments.length; i++) {
      var v = arguments[i];
      if (typeof v === 'number' && !isNaN(v)) { return v; }
    }
    return 0;
  }
  function firstBool() {
    for (var i = 0; i < arguments.length; i++) {
      if (typeof arguments[i] === 'boolean') { return arguments[i]; }
    }
    return false;
  }

  /* ---------------------------------------------------------------- data */

  var client = null;

  /** Converts the received board into the rows this page draws. */
  function fromBoard(b) {
    var rows = b.rows.map(rowOf).map(function (r) {
      return { participant_id: r.alias, display_name: display(r.alias), completed: r.done, completed_count: r.done.length,
               rank: r.rank, award_place: r.place || null, award_tied: r.tied };
    });
    return { competition: { title: b.title, challenge_count: b.tasks.length, challenge_labels: b.tasks }, rows: rows,
             awards: rows.filter(function (r) { return r.award_place; }) };
  }

  function setConn() {
    var s = client ? client.status : 'offline';
    var label = { live: 'Live', waiting: 'Waiting for the instructor app', offline: 'Not connected' }[s];
    connEl.className = 'conn conn-' + { live: 'ok', waiting: 'warn', offline: 'bad' }[s];
    connEl.title = label + (client && client.heard ? ' · updated ' + new Date(client.heard).toLocaleTimeString() : '');
    connEl.setAttribute('aria-label', label);
    if (!state.data) { messageEl.textContent = s === 'offline' ? 'Connecting…' : 'Waiting for the instructor app…'; }
  }

  function showMessage(text) { messageEl.hidden = false; messageEl.textContent = text; }

  async function begin() {
    var link = parseLink(takeFragment());
    if (link && link.kind === 'ta') { showMessage('This is the code for assistants. Open it on the assistant\u2019s phone, and use the view-only code for a display.'); return; }
    var id = link ? link.eventId : new URLSearchParams(window.location.search).get('e');
    var rec = id ? await db.get('views', id) : (await db.all('views')).sort(function (a, b) { return b.opened - a.opened; })[0];
    if (link && (!rec || rec.fp !== link.fp)) { rec = { id: link.eventId }; }
    if (link) { Object.assign(rec, { secret: link.secret, fp: link.fp, relays: link.relays }); }
    if (!rec) { showMessage('No event is open. Open the board from the instructor app, or scan its view-only code.'); return; }
    rec.opened = Date.now();
    await db.put('views', rec);
    window.history.replaceState(null, '', '?e=' + rec.id);

    client = new BoardClient({
      rec: rec,
      transport: new Transport({ relays: rec.relays, mode: 'one' }),
      store: { save: function (r) { return db.put('views', r); } },
      onchange: function (what) {
        if (what === 'board') { apply(fromBoard(rec.board)); }
        if (what === 'board' || what === 'theme') { applyCustomTheme(rec.theme); }
        setConn();
      }
    });
    showMessage('Connecting…');
    applyCustomTheme(rec.theme);
    if (rec.board) { apply(fromBoard(rec.board)); }
    await client.start();
    setConn();
  }

  function apply(data) {
    state.data = data;
    messageEl.hidden = true;
    titleEl.textContent = data.competition.title;
    document.title = data.competition.title + ' - Leader Board';
    boardEl.style.setProperty('--challenge-count', String(data.competition.challenge_count));
    layout();
  }

  function renderHead(competition) {
    headEl.textContent = '';
    for (var i = 0; i < state.columns; i++) { headEl.appendChild(buildHead(competition)); }
  }

  function buildHead(competition) {
    var labels = competition.challenge_labels || [];
    var frag = cellDiv('grid-head', '');
    frag.appendChild(cellDiv('col-rank', '#'));
    frag.appendChild(cellDiv('col-name', 'Participant'));
    for (var i = 1; i <= competition.challenge_count; i++) {
      var head = cellDiv('col-c', labels[i - 1] ? labels[i - 1] : String(i));
      head.title = head.textContent;
      frag.appendChild(head);
    }
    frag.appendChild(cellDiv('col-total', 'Done'));
    return frag;
  }

  function cellDiv(cls, text) {
    var d = document.createElement('div');
    d.className = cls;
    d.textContent = text;
    return d;
  }

  /* -------------------------------------------------------------- layout */

  /**
   * Decides how many rows fit, then renders the current page.
   * Auto-fit measures a real row at the live scale rather than assuming a
   * height, because the font stepper and fullscreen both change it.
   */
  function layout() {
    if (!state.data || !state.data.competition) { return; }
    var all = state.data.rows || [];
    var awards = (state.data.awards || []).length;
    setColumns(all);
    renderHead(state.data.competition);

    // Pass 1: how many fit with no podium band?
    setPodium(false, all);
    var sizeNoBand = computePageSize(all);
    var needsPaging = settings.pageSize !== paging.ALL && all.length > sizeNoBand;

    // Pass 2: with the band in place, if it is warranted.
    var wantBand = needsPaging && settings.podium && awards > 0;
    setPodium(wantBand, all);
    var paged = wantBand ? all.filter(notAwarded) : all;
    var size = computePageSize(paged);

    state.pageSize = Math.max(1, size);
    state.pageCount = settings.pageSize === paging.ALL
      ? 1
      : paging.pageCount(paged.length, state.pageSize);
    state.page = paging.clampPage(state.page, state.pageCount);

    rowsEl.classList.toggle('scrolling', settings.pageSize === paging.ALL);
    pagerEl.hidden = state.pageCount <= 1;

    renderPage(paged);
    updatePageIndicator();
  }

  /** Two columns need room for every task and the longest name, twice. */
  function setColumns(rows) {
    var fits = rows.length > 1 && 2 * columnWidth(rows) + rem('--column-gap') <= roomForRows();
    state.columns = fits && settings.twoColumns ? 2 : 1;
    boardEl.classList.toggle('two-columns', state.columns === 2);
    columnsBtn.disabled = !fits;
    columnsBtn.setAttribute('aria-pressed', String(state.columns === 2));
    columnsBtn.title = fits ? 'Two columns (C)' : 'Not enough room for two columns. Try smaller text or a wider window.';
  }

  /** A length in rem from the style sheet, in pixels at the current text size. */
  function rem(value) {
    var n = typeof value === 'number' ? value : parseFloat(window.getComputedStyle(document.body).getPropertyValue(value));
    return n * settings.scale * parseFloat(window.getComputedStyle(document.documentElement).fontSize);
  }
  function roomForRows() { return document.body.clientWidth - rem(2); }

  /** The width at which nothing in a row is cut off, except names over 18rem. */
  function columnWidth(rows) {
    var probe = cellDiv('row', '');
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.width = 'max-content';
    probe.style.gridTemplateColumns = 'max-content';
    rows.forEach(function (row) { probe.appendChild(fillName(cellDiv('name', ''), row)); });
    boardEl.appendChild(probe);
    var name = Math.min(rem(18), probe.getBoundingClientRect().width);
    probe.remove();
    var n = state.data.competition.challenge_count;
    return rem(3.2 + 4.2 + 2.6 * n + 0.4 * (n + 2)) + name + 8;
  }

  function setLines(el, count) { el.style.setProperty('--lines', String(Math.max(1, Math.ceil(count / 2)))); }

  function notAwarded(row) { return row.award_place === null || row.award_place === undefined; }

  function computePageSize(rows) {
    var size = paging.rowsPerPage(
      rowsEl.clientHeight,
      settings.pageSize > 0 ? 0 : measureRowHeight(rows),
      settings.pageSize,
      rows.length
    );
    return settings.pageSize === paging.AUTO ? size * state.columns : size;
  }

  /** Renders one off-screen probe row with the live styles and measures it. */
  function measureRowHeight(rows) {
    var sample = rows[0] || { participant_id: -1, display_name: 'Ag', completed: [],
                              completed_count: 0, rank: 1, award_place: null };
    var probe = buildRow(sample);
    probe.style.position = 'absolute';
    probe.style.visibility = 'hidden';
    probe.style.pointerEvents = 'none';
    rowsEl.appendChild(probe);
    var rect = probe.getBoundingClientRect();
    var style = window.getComputedStyle(probe);
    var height = rect.height + (parseFloat(style.marginBottom) || 0);
    probe.remove();
    return height;
  }

  function setPodium(visible, all) {
    state.podiumVisible = visible;
    podiumEl.hidden = !visible;
    podiumEl.textContent = '';
    if (!visible) { return; }
    setLines(podiumEl, all.length - all.filter(notAwarded).length);
    all.filter(function (r) { return !notAwarded(r); })
       .sort(function (a, b) { return a.award_place - b.award_place; })
       .forEach(function (row) { podiumEl.appendChild(buildRow(row)); });
  }

  /* --------------------------------------------------------------- rows */

  var rowEls = Object.create(null);

  function buildRow(row) {
    var el = document.createElement('div');
    el.className = 'row';
    el.setAttribute('role', 'row');
    el.dataset.id = String(row.participant_id);

    var rank = document.createElement('div');
    rank.className = 'rank';
    el.appendChild(rank);

    var name = document.createElement('div');
    name.className = 'name';
    el.appendChild(name);

    var n = state.data && state.data.competition ? state.data.competition.challenge_count : 7;
    for (var i = 1; i <= n; i++) {
      var cell = document.createElement('div');
      cell.className = 'cell';
      cell.dataset.no = String(i);
      el.appendChild(cell);
    }

    var total = document.createElement('div');
    total.className = 'total';
    el.appendChild(total);

    fillRow(el, row, true);
    return el;
  }

  function checkSvg() {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 12.5 L9.5 18 L20 6');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  function fillName(name, row) {
    name.textContent = '';
    if (row.award_place) {
      var label = document.createElement('span');
      label.className = 'place-label';
      label.textContent = (row.award_tied ? 'T-' : '') + ordinal(row.award_place);
      if (row.award_tied) { label.title = 'Tied for ' + ordinal(row.award_place) + ' place'; }
      name.appendChild(label);
    }
    name.appendChild(document.createTextNode(row.display_name));
    return name;
  }

  function fillRow(el, row, silent) {
    var n = state.data.competition.challenge_count;
    el.children[0].textContent = row.rank ? String(row.rank) : '';

    fillName(el.children[1], row);

    var previous = state.seenCompletions[row.participant_id] || null;
    for (var i = 1; i <= n; i++) {
      var cell = el.children[1 + i];
      if (!cell) { continue; }
      var done = row.completed.indexOf(i) !== -1;
      var wasDone = previous ? previous.indexOf(i) !== -1 : done;
      cell.className = 'cell' + (done ? ' done' : '');
      cell.textContent = '';
      if (done) {
        cell.appendChild(checkSvg());
        if (!silent && !wasDone) { flash(cell); }
      }
      cell.setAttribute('aria-label',
        'Challenge ' + i + (done ? ' completed' : ' not completed'));
    }

    el.children[1 + n + 1].textContent = row.completed_count + '/' + n;

    el.className = 'row'
      + (row.award_place ? ' awarded award-' + row.award_place : '');
    if (row.award_place && !silent && !state.seenAwards[row.participant_id]) {
      el.classList.add('new-award');
      window.setTimeout(function () { el.classList.remove('new-award'); }, 2100);
    }
    el.setAttribute('aria-label',
      (row.rank ? 'Rank ' + row.rank + ', ' : '') + row.display_name + ', '
      + row.completed_count + ' of ' + n + ' challenges'
      + (row.award_place
          ? ', ' + (row.award_tied ? 'tied for ' : '') + ordinal(row.award_place) + ' place' : ''));
  }

  function flash(cell) {
    cell.classList.remove('flash');
    void cell.offsetWidth;            // restart the animation
    cell.classList.add('flash');
    window.setTimeout(function () { cell.classList.remove('flash'); }, 1200);
  }

  function renderPage(paged) {
    var visible = paging.sliceFor(paged, state.page, state.pageSize,
                                 settings.pageSize === paging.ALL);

    // FLIP: remember where the rows that are already on screen sit.
    var before = {};
    Array.prototype.forEach.call(rowsEl.children, function (child) {
      before[child.dataset.id] = child.getBoundingClientRect();
    });

    if (state.cells !== state.data.competition.challenge_count) {
      state.cells = state.data.competition.challenge_count;
      rowEls = Object.create(null);
    }
    var frag = document.createDocumentFragment();
    visible.forEach(function (row) {
      var el = rowEls[row.participant_id];
      if (!el) {
        el = buildRow(row);
        rowEls[row.participant_id] = el;
      } else {
        fillRow(el, row, false);
      }
      frag.appendChild(el);
    });
    rowsEl.textContent = '';
    setLines(rowsEl, visible.length);
    rowsEl.appendChild(frag);

    // Remember what we have now, so the next update knows what is new.
    (state.data.rows || []).forEach(function (row) {
      state.seenCompletions[row.participant_id] = row.completed.slice();
      if (row.award_place) { state.seenAwards[row.participant_id] = row.award_place; }
    });

    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { return; }
    Array.prototype.forEach.call(rowsEl.children, function (child) {
      var previous = before[child.dataset.id];
      if (previous === undefined) {
        child.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
        return;
      }
      var now = child.getBoundingClientRect(), dx = previous.left - now.left, dy = previous.top - now.top;
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) { return; }
      child.animate(
        [{ transform: 'translate(' + dx + 'px,' + dy + 'px)' }, { transform: 'none' }],
        { duration: 420, easing: 'cubic-bezier(.2,.7,.3,1)' }
      );
    });
  }

  function updatePageIndicator() {
    pageIndEl.textContent = (state.page + 1) + ' / ' + state.pageCount;
    pageIndEl.setAttribute('aria-label', 'Page ' + (state.page + 1) + ' of ' + state.pageCount);
  }

  /* --------------------------------------------------------------- paging */

  function goToPage(index) {
    var next = paging.wrapPage(index, state.pageCount);   // wraps in both directions
    if (next === state.page) { return; }
    state.page = next;
    layout();
  }

  function nextPage() { goToPage(state.page + 1); }
  function prevPage() { goToPage(state.page - 1); }

  /* ------------------------------------------------- idle return to top */

  var idleAt = 0;

  function markActivity() {
    idleAt = Date.now() + LB.cfg.idleResetMs;
    state.autoSuspended = true;
    idleRuleEl.hidden = true;
    idleFillEl.style.width = '0';
  }

  function idleTick() {
    if (!LB.cfg.idleResetMs) { return; }
    var remaining = idleAt - Date.now();
    if (state.page === 0 && !settings.autoAdvance) {
      idleRuleEl.hidden = true;
      return;
    }
    if (remaining <= 0) {
      idleRuleEl.hidden = true;
      state.autoSuspended = false;
      idleAt = Date.now() + LB.cfg.idleResetMs;
      if (state.page !== 0) { goToPage(0); }
      return;
    }
    if (remaining <= IDLE_WARN_MS && state.page !== 0) {
      idleRuleEl.hidden = false;
      idleFillEl.style.width = (100 - (remaining / IDLE_WARN_MS) * 100).toFixed(1) + '%';
    } else {
      idleRuleEl.hidden = true;
    }
  }

  /* ----------------------------------------------------- auto-advance */

  var autoAt = 0;

  function autoTick() {
    if (!settings.autoAdvance || state.autoSuspended || state.pageCount <= 1) { return; }
    var interval = LB.cfg.autoAdvanceMs || 20000;
    if (Date.now() >= autoAt) {
      autoAt = Date.now() + interval;
      nextPage();
    }
  }

  /* -------------------------------------------------------- projector UI */

  function setScale(value) {
    settings.scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, Math.round(value * 10) / 10));
    document.body.style.setProperty('--board-scale', String(settings.scale));
    LB.store('board.scale', settings.scale);
    layout();                 // the row height just changed, so re-fit the page
  }

  function toggleColumns() {
    if (columnsBtn.disabled) { return; }
    settings.twoColumns = !settings.twoColumns;
    LB.store('board.twoColumns', settings.twoColumns);
    state.page = 0;
    layout();
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else if (document.documentElement.requestFullscreen) {
      // The whole page, because the background and the messages are outside #board.
      document.documentElement.requestFullscreen().catch(function () {
        LB.toast('Fullscreen was refused by the browser.', 'error');
      });
    }
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', settings.dark ? 'dark' : 'light');
  }

  function saveSettings() {
    LB.store('board.pageSize', settings.pageSize);
    LB.store('board.podium', settings.podium);
    LB.store('board.autoAdvance', settings.autoAdvance);
    LB.store('board.dark', settings.dark);
  }

  /* ----------------------------------------------------------- wiring */

  document.getElementById('page-next').addEventListener('click', nextPage);
  document.getElementById('page-prev').addEventListener('click', prevPage);
  document.getElementById('btn-fullscreen').addEventListener('click', toggleFullscreen);
  columnsBtn.addEventListener('click', toggleColumns);
  document.getElementById('btn-larger').addEventListener('click', function () { setScale(settings.scale + SCALE_STEP); });
  document.getElementById('btn-smaller').addEventListener('click', function () { setScale(settings.scale - SCALE_STEP); });

  var btnSettings = document.getElementById('btn-settings');
  btnSettings.addEventListener('click', function () {
    settingsEl.hidden = !settingsEl.hidden;
    btnSettings.setAttribute('aria-expanded', String(!settingsEl.hidden));
  });

  var selPageSize = document.getElementById('set-pagesize');
  selPageSize.value = String(settings.pageSize);
  selPageSize.addEventListener('change', function () {
    settings.pageSize = parseInt(selPageSize.value, 10);
    state.page = 0;
    saveSettings();
    layout();
  });

  var chkPodium = document.getElementById('set-podium');
  chkPodium.checked = settings.podium;
  chkPodium.addEventListener('change', function () {
    settings.podium = chkPodium.checked;
    saveSettings();
    layout();
  });

  var chkAuto = document.getElementById('set-autoadvance');
  chkAuto.checked = settings.autoAdvance;
  chkAuto.addEventListener('change', function () {
    settings.autoAdvance = chkAuto.checked;
    autoAt = Date.now() + (LB.cfg.autoAdvanceMs || 20000);
    saveSettings();
  });

  var chkDark = document.getElementById('set-dark');
  chkDark.checked = settings.dark;
  chkDark.addEventListener('change', function () {
    settings.dark = chkDark.checked;
    applyTheme();
    saveSettings();
  });

  document.addEventListener('keydown', function (e) {
    if (e.target && /^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName)) { return; }
    if (e.ctrlKey || e.metaKey || e.altKey) { return; }   // leave browser shortcuts alone
    switch (e.key) {
      case 'PageDown': case 'ArrowRight': case ' ': nextPage(); e.preventDefault(); break;
      case 'PageUp':   case 'ArrowLeft':           prevPage(); e.preventDefault(); break;
      case 'Home': goToPage(0); e.preventDefault(); break;
      case 'End':  goToPage(state.pageCount - 1); e.preventDefault(); break;
      case '+': case '=': setScale(settings.scale + SCALE_STEP); break;
      case '-': case '_': setScale(settings.scale - SCALE_STEP); break;
      case 'f': case 'F': toggleFullscreen(); break;
      case 'c': case 'C': toggleColumns(); break;
      case 's': case 'S': btnSettings.click(); break;
      default: break;
    }
  });

  ['keydown', 'click', 'pointerdown', 'touchstart', 'wheel'].forEach(function (type) {
    document.addEventListener(type, markActivity, { passive: true });
  });

  // Fullscreen chrome: fades after 5 s of stillness, returns on movement.
  var chromeTimer = null;
  document.addEventListener('mousemove', function () {
    document.body.classList.remove('hide-chrome');
    clearTimeout(chromeTimer);
    chromeTimer = setTimeout(function () {
      if (document.fullscreenElement) { document.body.classList.add('hide-chrome'); }
    }, CHROME_HIDE_MS);
  });
  document.addEventListener('fullscreenchange', function () {
    document.body.classList.remove('hide-chrome');
    layout();
  });

  var resizeTimer = null;
  if (window.ResizeObserver) {
    var sizes = new window.ResizeObserver(function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(layout, 150);       // debounced: re-fit, not re-fetch
    });
    sizes.observe(rowsEl);
    sizes.observe(document.body);                    // the rows stop growing on wide screens
  } else {
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(layout, 150);
    });
  }

  document.getElementById('idle-seconds').textContent =
    String(Math.round((LB.cfg.idleResetMs || 0) / 1000));

  applyTheme();
  document.body.style.setProperty('--board-scale', String(settings.scale));
  markActivity();
  window.setInterval(function () { idleTick(); autoTick(); }, 250);

  keepAwake();
  window.addEventListener('hashchange', function () { window.location.reload(); });
  begin().catch(function (err) { showMessage(err.message); });
}
