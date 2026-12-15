/* ============================================================
   animate-ui.js — Klipdraw-Animate-style shell for JM Drill Draw
   Loads AFTER app.js. It never forks the engine; it wraps it.

   Provides:
     • File / Edit / View menus driving the engine's own buttons
     • A left tool rail with a contextual panel (Players / Objects / Tool)
     • A right Properties / Surface / Notes panel
     • A real keyframe timeline: one track per moving piece, bars you can
       drag to retime, diamonds for each puck pass, a draggable playhead.
   ============================================================ */
(function () {
  'use strict';

  var $ = function (i) { return document.getElementById(i); };
  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };

  // ---------------------------------------------------------
  // 1. Top-bar menus
  // ---------------------------------------------------------
  var menus = [].slice.call(document.querySelectorAll('[data-menu]'));
  function closeMenus() { menus.forEach(function (m) { m.classList.remove('open'); }); }
  menus.forEach(function (m) {
    m.querySelector('button').addEventListener('click', function (e) {
      e.stopPropagation();
      var was = m.classList.contains('open');
      closeMenus();
      if (!was) m.classList.add('open');
    });
  });
  document.addEventListener('click', closeMenus);

  // Menu items simply click the engine's own (hidden) buttons, so there is
  // exactly one implementation of every action.
  function relay(menuId, targetId) {
    var b = $(menuId);
    if (b) b.addEventListener('click', function () { closeMenus(); $(targetId).click(); });
  }
  relay('mFileNew', 'clearBtn');
  relay('mFileOpen', 'importBtn');
  relay('mFileAdd',  'addDrillBtn');
  relay('mFileSave', 'exportBtn');
  relay('mFileJpg', 'imgExportBtn');
  relay('mFileRec', 'recBtn');
  relay('mFilePrint', 'printBtn');
  relay('mFileDemo', 'demoBtn');
  relay('mEditUndo', 'undoBtn');
  relay('mEditRedo', 'redoBtn');
  relay('mEditStagger', 'staggerBtn');
  relay('mEditClear', 'clearBtn');
  relay('mViewFit', 'zfit');
  relay('mViewIn', 'zin');
  relay('mViewOut', 'zout');
  relay('mViewTheme', 'darkIceBtn');
  relay('mViewImg', 'imgBtn');

  // ---------------------------------------------------------
  // 2. Right panel tabs
  // ---------------------------------------------------------
  var rtabs = [].slice.call(document.querySelectorAll('.kd-rtabs button'));
  rtabs.forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.dataset.rtab;
      rtabs.forEach(function (x) { x.classList.toggle('on', x === b); });
      document.querySelectorAll('.kd-rtab').forEach(function (p) {
        p.classList.toggle('on', p.dataset.rtab === k);
      });
    });
  });
  function showPropsTab() {
    var b = document.querySelector('.kd-rtabs button[data-rtab="props"]');
    if (b && !b.classList.contains('on')) b.click();
  }

  // ---------------------------------------------------------
  // 3. Tool rail — add Players / Objects, keep panel in sync
  // ---------------------------------------------------------
  var railHost = $('tools');
  var panelTitle = $('kdPanelTitle');
  var toolName = $('kdToolName');
  var toolTip = $('kdToolTip');

  function railBtn(k, label, svg) {
    var b = document.createElement('button');
    b.className = 'tool';
    b.dataset.k = k;
    b.type = 'button';
    b.innerHTML = '<svg viewBox="0 0 24 24">' + svg + '</svg>' + label;
    return b;
  }

  var bPlayers = railBtn('players', 'Players',
    '<circle cx="9" cy="8" r="3.2" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M3.5 20c0-3.3 2.5-5.5 5.5-5.5s5.5 2.2 5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>' +
    '<circle cx="17.5" cy="9" r="2.4" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M15 20c0-2.6 1.6-4.3 3.6-4.3S22 17.4 22 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>');
  var bObjects = railBtn('objects', 'Objects',
    '<rect x="3" y="13" width="8" height="8" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<circle cx="17.5" cy="17" r="4" fill="none" stroke="currentColor" stroke-width="2"/>' +
    '<path d="M8 3l5 8H3z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>');
  var div1 = document.createElement('div'); div1.className = 'kd-raildiv';

  railHost.insertBefore(div1, railHost.firstChild);
  railHost.insertBefore(bObjects, railHost.firstChild);
  railHost.insertBefore(bPlayers, railHost.firstChild);

  // a second divider after Select, so Select reads as its own group
  var selBtn = railHost.querySelector('.tool[data-k="select"]');
  if (selBtn && selBtn.nextSibling) {
    var div2 = document.createElement('div'); div2.className = 'kd-raildiv';
    railHost.insertBefore(div2, selBtn.nextSibling);
  }

  // the rail is icon-first, so every button gets a tooltip
  railHost.querySelectorAll('.tool').forEach(function (b) {
    if (!b.title) b.title = b.textContent.trim();
  });

  var TIPS = {
    select: 'Click to pick one piece. <b>Drag a box</b> over empty ice to grab several, <b>Shift-click</b> to add or remove. Drag any selected piece to move the whole group.',
    motion: 'The animation tool. <b>Drag from a piece</b> to draw where it travels, or click to add turns. Double-click or Enter to finish. Every route becomes a bar on the timeline.',
    skate: 'Draws a skating route. Diagram only — it does not move anything.',
    skateback: 'Draws a puck-carry route. Diagram only.',
    skaterev: 'Draws a backwards-skating route. Diagram only.',
    pass: 'Click to start a pass, click again to add a redirect, double-click or Enter to finish. Diagram only.',
    shot: 'Draws a shot line. Diagram only.',
    arrow: 'Draws a straight arrow. Diagram only.',
    web: 'Click each player (or each corner of a space), then Enter to close it. Joins every point to every other with hairlines over a faint blanket. <b>Dense mesh = bunched up. Sparse = space available.</b> Red for a problem, green for a chance.',
    cover: 'Circle one player, then circle who they cover — a thin line joins the two and follows them if you move either ring. Click a ring you already drew to link that one instead. <b>Esc</b> cancels a half-made pair.',
    ring: 'Drag a box to drop a hollow ring. Wide and short gives the flattened ellipse that sits right on the ice — put it under a player or on open space.',
    bar: 'Drag a straight line — always straight, however you move the mouse. No arrowhead. Thickness, colour and solid/dashed/dotted come from the panel on the left.',
    pen: 'Freehand draw anywhere — the fat lasso for circling an area of the ice.',
    text: 'Click anywhere — on or off the ice — to drop a label. Double-click a label to edit it.',
    pan: 'Drag to move the view around. Scroll or use the zoom buttons to change scale.',
    erase: 'Click any piece or line to delete it.',
    players: 'Pick a team colour, then a skater or position. Click the ice to place it — it keeps stamping until you press Esc. Type a <b>jersey number</b> first to use your own numbers; retype it between clicks to number a whole line-up.',
    objects: 'Nets, pucks, cones, tires, bumpers, dots. Click one, then click the ice to place it.'
  };
  var LABELS = { players: 'Players', objects: 'Objects' };
  TOOLS.forEach(function (t) { LABELS[t.k] = t.n; });

  // The palette you last picked STAYS UP while you use a tool. It used to be
  // replaced by the tool's own section, so choosing Arrow made the whole
  // equipment grid vanish - and the panel still said OBJECTS at the top, which
  // reads as "your objects are gone" rather than "you are on a tool now". Jay
  // lost the cones exactly that way.
  //
  // The tool section is appended BELOW rather than instead of, so the panel
  // shows what you are placing and what you are drawing with at the same time,
  // the way DrillChange stacks Players / Move / Objects / Tools.
  var lastPalette = 'players';
  function showPanel(k) {
    var isPalette = (k === 'players' || k === 'objects');
    if (isPalette) lastPalette = k;
    document.querySelectorAll('.kd-sec').forEach(function (s) {
      var d = s.dataset.sec;
      // On footage the players and objects palettes are rarely used, so they show
      // only when their own button is pressed; a drawing tool gets its tip and,
      // right under it, the colour and weight that are used on every mark.
      s.classList.toggle('on', isPalette ? d === k : d === 'tool');
    });
    // Safety net for the other half of the problem: the panel scrolls, so even a
    // visible section can be below the fold. Picking a palette brings it back
    // into view rather than leaving you to find it.
    if (isPalette) {
      var panel = document.querySelector('.kd-panel');
      var target = document.querySelector('.kd-sec[data-sec="' + k + '"]');
      if (panel && target) {
        try { panel.scrollTop = Math.max(0, target.offsetTop - panel.offsetTop - 8); } catch (e) {}
      }
    } else {
      var pnl = document.querySelector('.kd-panel');
      if (pnl) pnl.scrollTop = 0;
    }
    // The marks footer is sticky to the bottom of the panel, so it sits on top
    // of whatever is scrolled behind it — which was already burying Positions,
    // and the jersey-number box made the squeeze worse. None of it (mark
    // colour, weight, opacity, freeze) applies while you are placing players,
    // who take their colour from Team colour above. Objects still need it for
    // the mark palette, so it only steps aside here.
    var pfoot = document.querySelector('.kd-pfoot');
    if (pfoot) pfoot.style.display = (k === 'players') ? 'none' : '';
    // Name BOTH when they differ, so the header stops claiming you are on
    // Objects when you are actually drawing an arrow.
    panelTitle.textContent = isPalette
      ? (LABELS[k] || 'Tool')
      : (LABELS[k] || 'Tool');
    if (!isPalette) {
      toolName.textContent = LABELS[k] || 'Tool';
      toolTip.innerHTML = TIPS[k] || '';
    }
  }

  // Colour, weight and opacity live in the tool rail under Erase: they are
  // used on every mark, so they sit beside the tools rather than in a panel
  // that changes with what you pick. Moved, not copied, so every control
  // keeps its id and its handlers.
  (function () {
    var foot = document.querySelector('.kd-pfoot');
    var rail = document.querySelector('.kd-rail');
    var cw = foot && foot.querySelector('.kd-cwrap');
    if (!rail || !cw) return;
    var box = document.createElement('div');
    box.className = 'kd-railmarks';
    var kids = [].slice.call(foot.children);
    var from = kids.indexOf(cw) - 1;                 // the "Colour" label
    var stop = kids.findIndex(function (el) { return el.id === 'markModes'; }) - 1; // "While the mark is up"
    kids.slice(from, stop).forEach(function (el) { box.appendChild(el); });
    rail.appendChild(box);
  })();

  function pickPalette(k) {
    setTool('select');
    railHost.querySelectorAll('.tool').forEach(function (b) {
      b.classList.toggle('on', b.dataset.k === k);
    });
    showPanel(k);
  }
  bPlayers.addEventListener('click', function () { pickPalette('players'); });
  bObjects.addEventListener('click', function () { pickPalette('objects'); });

  // ---------------------------------------------------------
  // 3a. Jersey number — put a chosen number on the next skater
  // ---------------------------------------------------------
  // Read at placement time rather than when the tool is armed, so a number
  // typed between two clicks applies to the second one. That means a line-up
  // goes: click Skater once, then type 17 · click, type 9 · click, type 4 ·
  // click — without re-arming anything.
  var numBox = $('playerNum'), numRow = numBox.parentNode;
  function numMark() { numRow.classList.toggle('set', !!numBox.value.trim()); }
  numBox.addEventListener('input', numMark);
  numBox.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { this.blur(); }
    if (e.key === 'Escape') { this.value = ''; numMark(); this.blur(); }
  });
  $('playerNumAuto').addEventListener('click', function () {
    numBox.value = ''; numMark(); numBox.focus();
  });

  var _addPiece = addPiece;
  addPiece = function (type, at, opts) {
    // Only a plain skater takes the typed number. The Positions buttons carry
    // their own label (F, C, LD…) and a paste carries the number it copied —
    // neither should be overwritten by whatever is sitting in the box.
    if (type === 'player' && (!opts || opts.num == null)) {
      var n = numBox.value.trim();
      if (n) { opts = Object.assign({}, opts || {}); opts.num = n; }
    }
    return _addPiece(type, at, opts);
  };

  // Wrap setTool so panel + rail stay in sync however the tool changed
  // (rail click, keyboard shortcut v/s/p/a, or the engine itself).
  // On footage, only what is ON SCREEN can be clicked. Marks and labels from
  // other points are invisible here but were still being hit, so a click on
  // bare ice picked up a label from minutes earlier instead of playing.
  function onScreenOnly(fn, which) {
    return function () {
      if (rinkConfig !== 'video') return fn.apply(this, arguments);
      var keep = which === 'paths' ? paths : pieces;
      var vis = keep.filter(function (p) { return p.delay == null && !p.owner ? !p.hidden : markVisible(p); });
      if (which === 'paths') paths = vis; else pieces = vis;
      try { return fn.apply(this, arguments); }
      finally { if (which === 'paths') paths = keep; else pieces = keep; }
    };
  }
  pieceAt = onScreenOnly(pieceAt, 'pieces');
  nearestPiece = onScreenOnly(nearestPiece, 'pieces');
  pathAt = onScreenOnly(pathAt, 'paths');
  var _finalizeMarquee = finalizeMarquee;
  finalizeMarquee = function () {
    if (rinkConfig !== 'video') return _finalizeMarquee.apply(this, arguments);
    var kp = pieces, ka = paths;
    pieces = kp.filter(function (p) { return p.delay == null ? !p.hidden : markVisible(p); });
    paths = ka.filter(function (p) { return markVisible(p); });
    try { return _finalizeMarquee.apply(this, arguments); } finally { pieces = kp; paths = ka; }
  };

  var _setTool = setTool;
  setTool = function (k) {
    _setTool(k);
    showPanel(k);
    // the palette closes when a tool is picked, so its button stops lighting up
    railHost.querySelectorAll('.tool[data-k="players"], .tool[data-k="objects"]').forEach(function (b) {
      b.classList.remove('on');
    });
  };

  // ---------------------------------------------------------
  // 3b. Mark colour + weight
  //
  // Colours and weights taken from the Klipdraw exports: saturated, fat, no
  // fills. Diagram hairlines vanish over footage.
  // ---------------------------------------------------------
  var MARK_COLOURS = [
    ['Black', '#111111'], ['Green', '#19CC4C'], ['Yellow', '#FFD100'],
    ['Sky blue', '#22A0E0'], ['Navy', '#1B3A9B'], ['Red', '#E8313A'],
    ['Orange', '#F2811D'], ['Magenta', '#D6259B'], ['White', '#FFFFFF']
  ];

  // The right-hand panel (editing a picked mark or label) had its own nine
  // colours, and its blue was not this blue. One palette, both sides.
  colorBtns = function (cur) {
    return '<div style="display:flex;gap:6px;flex-wrap:wrap">' + MARK_COLOURS.map(function (c) {
      var hex = c[1];
      return '<div data-col="' + hex + '" title="' + c[0] + '" style="width:24px;height:24px;border-radius:6px;background:' + hex +
        ';cursor:pointer;' + (hex === '#FFFFFF' || hex === '#111111' ? 'border:1px solid #3d444e;' : '') +
        (String(cur).toUpperCase() === hex.toUpperCase() ? 'outline:2px solid #B9E60C;outline-offset:1px;' : '') + '"></div>';
    }).join('') + '</div>';
  };
  var cChip = $('colourChip'), cName = $('colourName'), cMenu = $('colourMenu');

  // A visible grid, not a dropdown: one click per colour instead of two.
  function paintColourMenu() {
    cMenu.innerHTML = MARK_COLOURS.map(function (c) {
      return '<button type="button" class="kd-sw' + (activeColor === c[1] ? ' on' : '') +
        '" data-col="' + c[1] + '" title="' + c[0] + '" style="background:' + c[1] + '"></button>';
    }).join('');
    cMenu.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        setMarkColour(b.dataset.col);
      });
    });
  }

  // Recently used colours, most recent first. Persisted so the row is still
  // useful next time the app opens; storage can throw in some contexts, so
  // every access is guarded and the row simply starts empty if it fails.
  var recent = [];
  try {
    var saved = localStorage.getItem('kd.recentColours');
    if (saved) recent = JSON.parse(saved).slice(0, 8);
  } catch (e) { recent = []; }

  function paintRecent() {
    var el = $('recentColours');
    $('recentLbl').style.display = recent.length ? '' : 'none';
    el.style.display = recent.length ? '' : 'none';
    el.innerHTML = recent.map(function (hex) {
      var name = (MARK_COLOURS.filter(function (c) { return c[1] === hex; })[0] || [hex])[0];
      return '<button type="button" class="kd-sw' + (activeColor === hex ? ' on' : '') +
        '" data-col="' + hex + '" title="' + name + '" style="background:' + hex + '"></button>';
    }).join('');
    el.querySelectorAll('button').forEach(function (b) {
      b.addEventListener('click', function (e) { e.stopPropagation(); setMarkColour(b.dataset.col); });
    });
  }

  function noteRecent(hex) {
    recent = [hex].concat(recent.filter(function (c) { return c !== hex; })).slice(0, 8);
    try { localStorage.setItem('kd.recentColours', JSON.stringify(recent)); } catch (e) { }
  }

  function setMarkColour(hex) {
    if (selSet.length) {
      // recolour what's selected rather than arming a colour nobody asked for
      pushUndo();
      selPieces().forEach(function (p) { p.color = hex; });
      selPaths().forEach(function (pa) { pa.color = hex; });
      render(); updateInspector();
    }
    activeColor = hex;
    var found = MARK_COLOURS.filter(function (c) { return c[1] === hex; })[0];
    cChip.style.background = hex;
    cName.textContent = found ? found[0] : hex;
    noteRecent(hex);
    paintColourMenu(); paintRecent();
    fillTray('equip', EQUIP); fillTray('positions', POSITIONS);
  }


  var wSlider = $('markWeight'), wPrev = $('markWPrev');
  var wDirty = false;   // one undo entry per drag, not one per pixel

  function applyWeight(v) {
    markW = v;
    wPrev.style.height = Math.max(2, v * 1.6).toFixed(1) + 'px';
    var ps = selPaths();
    if (ps.length) {
      // Apply live while dragging. Committing only on release made the slider
      // look broken: you'd drag it and nothing on the ice would move.
      if (!wDirty) { pushUndo(); wDirty = true; }
      ps.forEach(function (pa) { pa.w = v; });
      render();
      updateInspector();
    }
  }
  wSlider.addEventListener('pointerdown', function () { wDirty = false; });
  wSlider.addEventListener('keydown', function () { wDirty = false; });
  wSlider.addEventListener('input', function () { applyWeight(parseFloat(this.value)); });
  wSlider.addEventListener('change', function () { wDirty = false; });

  var oSlider = $('markOpacity'), oVal = $('markOpVal');
  var oDirty = false;
  function applyOpacity(pct) {
    markOp = pct / 100;
    oVal.textContent = Math.round(pct) + '%';
    var ps = selPaths();
    if (ps.length) {
      if (!oDirty) { pushUndo(); oDirty = true; }
      ps.forEach(function (pa) { pa.op = markOp; });
      render(); updateInspector();
    }
  }
  // How long a newly drawn mark stays up. Applies to the selection too, so you
  // can shorten a mark you've already drawn without hunting for its bar edge.
  var holdBtns = [].slice.call(document.querySelectorAll('#markHolds button'));
  holdBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      markHold = b.dataset.hold ? parseInt(b.dataset.hold, 10) : null;
      holdBtns.forEach(function (x) { x.classList.toggle('on', x === b); });
      var ps = selPaths().filter(function (p) { return !(p.motion || p.owner); });
      if (ps.length) {
        pushUndo();
        ps.forEach(function (p) {
          var rest = T - p.delay;
          p.dur = Math.max(300, markHold == null ? rest : Math.min(markHold, rest));
        });
        lastSig = ''; render(); updateInspector();
      }
    });
  });

  function setHold(ms) {
    markHold = ms;
    holdBtns.forEach(function (b) {
      var v = b.dataset.hold ? parseInt(b.dataset.hold, 10) : null;
      b.classList.toggle('on', v === ms);
    });
  }

  // Plays-on vs pauses, as a visible two-way choice. This was a checkbox at the
  // bottom of a long panel and simply wasn't being found.
  var modeBtns = [].slice.call(document.querySelectorAll('#markModes button'));
  function setFreezeMode(on, applyToSel) {
    markFreeze = !!on;
    $('markFreezeChk').checked = markFreeze;
    modeBtns.forEach(function (b) { b.classList.toggle('on', (b.dataset.freeze === '1') === markFreeze); });
    $('holdLbl').textContent = markFreeze ? 'Clip pauses for' : 'Mark stays up for';
    // "Rest" means "to the end of the clip" — as a pause that's a ten-second
    // hang that reads as a crash, so it's not offered while pausing.
    var restBtn = document.querySelector('#markHolds [data-hold=""]');
    restBtn.disabled = markFreeze;
    restBtn.style.display = markFreeze ? 'none' : '';
    if (markFreeze && markHold == null) {
      markHold = 2000;
      holdBtns.forEach(function (b) { b.classList.toggle('on', b.dataset.hold === '2000'); });
    }
    if (applyToSel) {
      var ps = selPaths().filter(function (p) { return !(p.motion || p.owner); });
      if (ps.length) {
        pushUndo();
        ps.forEach(function (p) {
          p.freeze = markFreeze;
          if (markFreeze && p.dur > 5000) p.dur = markHold || 2000;
        });
        lastSig = ''; render(); updateInspector();
      }
    }
  }
  modeBtns.forEach(function (b) {
    b.addEventListener('click', function () { setFreezeMode(b.dataset.freeze === '1', true); });
  });

  oSlider.addEventListener('pointerdown', function () { oDirty = false; });
  oSlider.addEventListener('keydown', function () { oDirty = false; });
  oSlider.addEventListener('input', function () { applyOpacity(parseFloat(this.value)); });
  oSlider.addEventListener('change', function () { oDirty = false; });

  // Keeping a newly drawn mark selected is the right default — it's how every
  // vector editor works and it lets you tweak what you just made. The hazard is
  // that these same controls double as "settings for the next mark", so changing
  // one silently edits the mark you just drew. Rather than remove the behaviour,
  // label which mode you're in and mirror the selected mark's own values here.
  function syncPanelToSelection() {
    var head = $('editHead');
    var ps = selPaths().filter(function (p) { return !(p.motion || p.owner); });
    if (!ps.length) {
      head.textContent = 'New marks';
      head.classList.remove('on');
      // Restore the controls to the NEW-MARK defaults. Without this they keep
      // showing whatever the last selected mark had, so the freeze box could
      // read unchecked while markFreeze was still true (and the reverse) —
      // you'd draw a mark whose settings did not match the panel.
      setFreezeMode(markFreeze, false);
      wSlider.value = markW;
      wPrev.style.height = Math.max(2, markW * 1.6).toFixed(1) + 'px';
      oSlider.value = Math.round(markOp * 100);
      oVal.textContent = Math.round(markOp * 100) + '%';
      holdBtns.forEach(function (b) {
        var v = b.dataset.hold ? parseInt(b.dataset.hold, 10) : null;
        b.classList.toggle('on', v === markHold);
      });
      return;
    }
    head.textContent = ps.length === 1
      ? 'Editing ' + (TYPE_LABEL[ps[0].type] || ps[0].type)
      : 'Editing ' + ps.length + ' marks';
    head.classList.add('on');

    // reflect the mark's own settings, without firing the input handlers
    var p = ps[0];
    wSlider.value = p.w || 1;
    wPrev.style.height = Math.max(2, (p.w || 1) * 1.6).toFixed(1) + 'px';
    var pct = Math.round((p.op == null ? 1 : p.op) * 100);
    oSlider.value = pct; oVal.textContent = pct + '%';
      setFreezeMode(!!p.freeze, false);
    var rest = T - (p.delay || 0);
    holdBtns.forEach(function (b) {
      var v = b.dataset.hold ? parseInt(b.dataset.hold, 10) : null;
      var match = v == null ? (p.dur >= rest - 60) : Math.abs(p.dur - Math.min(v, rest)) < 60;
      b.classList.toggle('on', match);
    });
    if (p.color) {
      cChip.style.background = p.color;
      var f = MARK_COLOURS.filter(function (c) { return c[1] === p.color; })[0];
      cName.textContent = f ? f[0] : p.color;
    }
  }

  var _updateInspector = updateInspector;
  updateInspector = function () {
    _updateInspector.apply(this, arguments);
    try { syncPanelToSelection(); } catch (e) { }
    // One wrapper only. A second `var _updateInspector` would be the SAME
    // hoisted variable, so the first wrapper would end up calling the second
    // and the two would recurse until the stack gave out.
    try { addStyleToInspector(); } catch (e) { }
  };

  // ---------------------------------------------------------
  // 4. Timeline
  // ---------------------------------------------------------
  var grid = $('kdGrid');
  var ruler = $('kdRuler');
  var tracksEl = $('kdTracks');
  var namesEl = $('kdNames');
  var playhead = $('kdPlayhead');
  var trackInfo = $('kdTrackInfo');

  var ROW = 26;
  var rows = [];        // [{kind:'path'|'puck', path?, piece?}]
  var lastSig = '';
  var lastW = 0;
  var lastT = 0;

  // A five-minute clip squeezed into one screen width is about 250ms per pixel,
  // so isolating a few seconds means dragging a twelve-pixel gap and the two
  // trim handles sit on top of each other. The timeline has its own zoom: the
  // content is gridW() * tlZoom wide and the grid scrolls to it.
  var tlZoom = 1;
  function gridW() { return grid.clientWidth || 1; }
  function contentW() { return Math.max(gridW(), Math.round(gridW() * tlZoom)); }
  function maxZoom() { return Math.max(1, Math.min(120, 40000 / gridW())); }
  function msToX(ms) { return (ms / T) * contentW(); }
  function xToMs(x) { return (x / contentW()) * T; }
  // x measured against the content, so it stays right once the grid is scrolled
  function eventMs(e) {
    var x = e.clientX - grid.getBoundingClientRect().left + grid.scrollLeft;
    return xToMs(clamp(x, 0, contentW()));
  }
  function setZoom(z, anchorMs) {
    z = clamp(z, 1, maxZoom());
    if (Math.abs(z - tlZoom) < 0.001) return;
    var W = gridW();
    if (anchorMs == null) anchorMs = tNow;
    var heldAt = msToX(anchorMs) - grid.scrollLeft;      // where it sits on screen
    if (heldAt < 0 || heldAt > W) heldAt = W / 2;        // off screen: centre it
    tlZoom = z;
    syncTimeline(true);
    grid.scrollLeft = clamp(msToX(anchorMs) - heldAt, 0, Math.max(0, contentW() - W));
    movePlayhead(); layoutTrim();
  }

  // Every path gets a track now, not just the moving ones: a motion bar means
  // "the piece travels here", a mark's bar means "this drawing is on screen".
  function motionPaths() {
    return paths.slice();
  }
  function isMotion(p) { return !!(p.motion || p.owner); }

  var TYPE_LABEL = {
    ring: 'Ring', link: 'Cover', web: 'Web', bar: 'Line', pen: 'Freehand', arrow: 'Arrow',
    pass: 'Pass', shot: 'Shot', skate: 'Skate', skateback: 'Puck carry',
    skaterev: 'Backwards', text: 'Text'
  };
  function puckPieces() {
    return pieces.filter(function (p) {
      return (p.type === 'puck' || p.type === 'ball') && p.legs && p.legs.length;
    });
  }

  // Marks within HOLD_GROUP of each other are one teaching point — the same
  // rule the freeze hold uses, so what the timeline shows and what the clip
  // does are the same grouping.
  // Marks that carry timing: the drawn shapes, plus any label written on the
  // footage. A label belongs to the point it was written for, so it groups,
  // holds and disappears with it.
  function timedMarks() {
    var out = paths.filter(function (p) { return !isMotion(p); });
    pieces.forEach(function (p) { if (p.delay != null) out.push(p); });
    return out;
  }
  function teachingPoints() {
    var marks = timedMarks();
    marks.sort(function (a, b) { return (a.delay || 0) - (b.delay || 0); });
    var out = [];
    marks.forEach(function (p) {
      var last = out[out.length - 1];
      if (last && Math.abs((p.delay || 0) - last.at) <= HOLD_GROUP) { last.paths.push(p); return; }
      out.push({ at: p.delay || 0, paths: [p] });
    });
    return out;
  }
  // A mark drawn while a point's marks are on screen joins that point. Paused,
  // a point shows within 250ms of its instant, so parking by eye near it and
  // adding a missed line used to land a few frames off: it showed with the
  // others but held on its own, a second pause after the first.
  var _markStart = window.markStart;
  window.markStart = function () {
    var t = _markStart();
    if (rinkConfig !== 'video' || playing) return t;
    var best = null;
    teachingPoints().forEach(function (g) {
      var d = Math.abs(g.at - t);
      if (d <= 250 && (best === null || d < Math.abs(best - t))) best = g.at;
    });
    return best === null ? t : best;
  };

  function rowLabel(r) {
    if (r.kind === 'puck') return prettyType(r.piece.type);
    var p = r.path;
    // Every point is numbered the same way the ticks are, so "Point 3" on the
    // clip track and "Point 3" in the list are the same thing. The count badge
    // only appears when there is more than one mark in it.
    if (r.group) {
      var n = rows.filter(function (x) { return x.group; }).indexOf(r) + 1;
      return 'Point ' + n +
        (r.group.length > 1 ? ' <b class="kd-xn">&times;' + r.group.length + '</b>' : '');
    }
    if (!isMotion(p)) return TYPE_LABEL[p.type] || p.type;
    var owner = p.owner ? getPiece(p.owner) : null;
    if (!owner) return 'Motion';
    var n = (owner.num || '').toString().trim();
    return prettyType(owner.type) + (n ? ' ' + n : '');
  }
  function rowColor(r) {
    if (r.kind === 'puck') return r.piece.color || '#111418';
    return r.path.color || 'var(--accent)';
  }

  function signature() {
    // inMs/outMs belong here: without them, dragging a trim handle left the
    // track rebuild — and so the "N marks · … out" readout — showing stale
    // numbers that disagreed with the trim.
    // The clip's name is in here because the track is labelled with it:
    // switching to a clip of the same length left the old game's name sitting
    // over the new clip's track.
    var s = vidName + '|' + T + '|' + Math.round(inMs) + '|' + Math.round(outMs) + '|' +
      (sel ? sel.kind + sel.id : '-') + '|';
    motionPaths().forEach(function (p) {
      s += p.id + ',' + p.delay + ',' + p.dur + ',' + p.owner + ',' + p.color + ',' + (p.hidden ? 1 : 0) + ',' + (p.freeze ? 1 : 0) + ';';
    });
    s += '#';
    puckPieces().forEach(function (p) {
      s += p.id + ',' + p.legs.map(function (l) { return l.type + l.s; }).join('.') + ';';
    });
    return s;
  }

  // A 5-second drill and a 3-minute video clip both have to read well, so the
  // tick spacing is chosen from the total length rather than hard-coded.
  var STEPS = [100, 250, 500, 1000, 2000, 5000, 10000, 15000, 30000, 60000, 120000, 300000];
  function niceStep() {
    var want = clamp(Math.floor(contentW() / 110), 4, 400);
    var raw = T / want;
    for (var i = 0; i < STEPS.length; i++) if (STEPS[i] >= raw) return STEPS[i];
    return STEPS[STEPS.length - 1];
  }
  function fmtT(ms) {
    if (T < 60000) return (ms / 1000).toFixed(ms % 1000 ? 1 : 0) + 's';
    var s = Math.round(ms / 1000);
    return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2);
  }

  function buildRuler() {
    var W = contentW();
    ruler.style.width = W + 'px';
    var major = niceStep();
    var minor = major / 2;
    var h = '';
    for (var ms = 0; ms <= T + 1; ms += minor) {
      var x = (ms / T) * W;
      var isMajor = Math.abs(ms % major) < 1;
      h += '<div class="kd-tick' + (isMajor ? '' : ' minor') + '" style="left:' + x.toFixed(1) + 'px"></div>';
      if (isMajor) h += '<div class="kd-tlab" style="left:' + x.toFixed(1) + 'px">' + fmtT(ms) + '</div>';
    }
    ruler.innerHTML = h;
  }

  // Total real time the freezes add inside the trim window.
  // Time the pauses add to the export. Per teaching POINT, not per mark: three
  // lines on one play stop the clip once, so summing each mark's duration
  // triple-counted the pause and overstated the finished length.
  // Is this moment in what the export will contain — the reel's segments when
  // there is a reel, otherwise the in/out window.
  function inExport(ms) {
    if (onReel()) return segments.some(function (s) { return ms >= s.in && ms <= s.out; });
    return ms >= inMs && ms <= outMs;
  }
  function holdTotal() {
    var total = 0;
    teachingPoints().forEach(function (g) {
      if (!inExport(g.at)) return;
      var held = g.paths.filter(function (p) { return p.freeze && !p.hidden; });
      if (held.length) total += Math.max.apply(null, held.map(function (p) { return p.dur || 0; }));
    });
    return total;
  }

  function buildTracks() {
    var W = contentW();
    tracksEl.style.width = W + 'px';
    rows = [];
    rows.push({ kind: 'clip' });                       // the clip itself, always on top
    // A teaching point is the unit, not a mark. Three lines drawn on the same
    // play are one point and take one row, the way KlipDraw shows one track
    // with a count on it — a row per mark buried a six-moment breakdown.
    teachingPoints().forEach(function (g) {
      rows.push({ kind: 'path', path: g.paths[0], group: g.paths, at: g.at });
    });
    puckPieces().forEach(function (p) { rows.push({ kind: 'puck', piece: p }); });

    var nPts = rows.filter(function (r) { return r.group; }).length;
    var holds = holdTotal();
    // With a reel, the export is the reel — counting the in/out window here
    // said "0:31 out" beside a 2:54 reel. Points that fall outside every
    // segment are left out of the file, so say how many.
    var base = onReel() ? reelTotal() : trimSpan();
    var left = teachingPoints().filter(function (g) { return !inExport(g.at); }).length;
    trackInfo.textContent = nPts + (nPts === 1 ? ' point' : ' points') +
      (left ? ' (' + left + ' not in export)' : '') + ' · ' +
      (holds
        ? fmtT(base) + ' + ' + (holds / 1000).toFixed(1) + 's holds = ' + fmtT(base + holds) + ' out'
        : fmtT(base) + ' out');


    // gridlines on the same beat as the ruler
    var major = niceStep();
    var lines = '';
    for (var ms = major; ms < T; ms += major) {
      lines += '<div class="kd-gline" style="left:' + ((ms / T) * W).toFixed(1) + 'px"></div>';
    }

    var nh = '', th = '';
    rows.forEach(function (r, i) {
      if (r.kind === 'clip') {
        // The clip's own track. Its bar is the trim window; each freeze shows
        // as a stop marker, since on a clip-time axis a pause takes no clip
        // time at all — it just holds there for N seconds of real time.
        var cname = vidName ? vidName.replace(/\.[^.]+$/, '') : 'Drill';
        nh += '<div class="kd-name kd-cliprow"><span class="kd-chip" style="background:var(--accent)"></span>' +
          '<span class="kd-nm">' + cname + '</span></div>';
        var cl = (inMs / T) * W, cw = Math.max(4, ((outMs - inMs) / T) * W);
        // Each segment of the reel, numbered, so a six-cut breakdown reads at
        // a glance instead of living in the export.
        var segs = '';
        segments.forEach(function (s, i) {
          var x = (s.in / T) * W, ww = Math.max(3, ((s.out - s.in) / T) * W);
          // The × is the only part that takes clicks; the bar itself lets them
          // through, so the clip track still scrubs underneath it.
          segs += '<div class="kd-seg" style="left:' + x.toFixed(1) + 'px;width:' + ww.toFixed(1) + 'px"' +
            ' title="Segment ' + (i + 1) + ' — ' + fmtT(s.in) + ' to ' + fmtT(s.out) +
            ' (' + fmtT(s.out - s.in) + ')' + (s.label ? ': ' + s.label.replace(/"/g, '&quot;') : '') + '"><b>' + (i + 1) + (s.label ? ' ✎' : '') + '</b>' +
            '<i class="kd-segh l" data-seg="' + i + '" data-end="in" title="Drag to change where segment ' + (i + 1) + ' starts"></i>' +
            '<i class="kd-segh r" data-seg="' + i + '" data-end="out" title="Drag to change where segment ' + (i + 1) + ' ends"></i>' +
            '<i class="kd-segx" data-seg="' + i + '" title="Remove segment ' + (i + 1) + ' from the reel">&times;</i></div>';
        });
        // A tick for every teaching point, across the WHOLE clip rather than
        // only inside the trim: on a two-minute breakdown this is the map of
        // where the work is.
        var stops = '';
        teachingPoints().forEach(function (g, gi) {
          var live = g.paths.filter(function (p) { return !p.hidden; });
          // Every mark in it hidden: still a point — ] stops there and it is
          // counted — so it gets a faint tick. Leaving it off the map made ]
          // land on bare footage with nothing to say why.
          if (!live.length) {
            stops += '<div class="kd-stop hid" style="left:' + ((g.at / T) * W).toFixed(1) + 'px"' +
              ' title="Point ' + (gi + 1) + ' is hidden (' + g.paths.length +
              (g.paths.length === 1 ? ' mark' : ' marks') + '). Show it with its eye in the list, or Delete point removes it"><b>hidden</b></div>';
            return;
          }
          var pause = live.filter(function (p) { return p.freeze; });
          var secs = pause.length ? Math.max.apply(null, pause.map(function (p) { return p.dur || 0; })) / 1000 : 0;
          stops += '<div class="kd-stop' + (pause.length ? '' : ' nopause') +
            '" style="left:' + ((g.at / T) * W).toFixed(1) + 'px"' +
            ' title="Point ' + (gi + 1) + ' — ' + live.length + (live.length === 1 ? ' mark' : ' marks') +
            (pause.length ? ', clip pauses ' + secs.toFixed(1) + 's' : ', clip plays on') +
            '"><b>' + (pause.length ? secs.toFixed(1) + 's' : '' + live.length) + '</b></div>';
        });
        th += '<div class="kd-track kd-cliptrack">' + lines +
          '<div class="kd-clipbar" style="left:' + cl.toFixed(1) + 'px;width:' + cw.toFixed(1) + 'px"></div>' +
          segs + stops + '</div>';
        return;
      }
      var selected = sel && ((r.kind === 'path' && sel.kind === 'path' && sel.id === r.path.id) ||
        (r.kind === 'puck' && sel.kind === 'piece' && sel.id === r.piece.id));
      var hid = r.kind === 'path' && r.path.hidden;
      nh += '<div class="kd-name' + (selected ? ' on' : '') + (hid ? ' off' : '') + '" data-row="' + i + '">' +
        '<button class="kd-eye" data-eye="' + i + '" title="Show / hide this mark">' +
        (hid ? '&#9663;' : '&#9679;') + '</button>' +
        '<span class="kd-chip" style="background:' + rowColor(r) + '"></span>' +
        '<span class="kd-nm">' + rowLabel(r) + '</span>' +
        '<button class="kd-del" data-del="' + i + '" title="Delete this mark">&times;</button></div>';

      var inner = '';
      if (r.kind === 'path') {
        var p = r.path;
        var left = (p.delay / T) * W;
        var w = Math.max(10, (p.dur / T) * W);
        if (p.freeze) {
          // A pause takes no clip time, so it gets a marker at its instant —
          // not a bar, which would imply it covers that much footage.
          inner = '<div class="kd-frzmark' + (selected ? ' sel' : '') + '" data-row="' + i + '"' +
            ' style="left:' + left.toFixed(1) + 'px;background:' + (p.color || '#B9E60C') + '"' +
            ' title="Clip pauses ' + (p.dur / 1000).toFixed(1) + 's here — drag to move the moment">' +
            '<b>&#9208; ' + (p.dur / 1000).toFixed(1) + 's</b></div>';
        } else {
          inner = '<div class="kd-bar' + (selected ? ' sel' : '') + '" data-row="' + i + '"' +
            ' style="left:' + left.toFixed(1) + 'px;width:' + w.toFixed(1) + 'px;background:' +
            (p.color || '#B9E60C') + '">' +
            '<span class="kd-bt">' + (p.dur / 1000).toFixed(1) + 's</span>' +
            '<div class="kd-hand l" data-edge="l"></div><div class="kd-hand r" data-edge="r"></div></div>';
        }
      } else {
        r.piece.legs.forEach(function (l, li) {
          inner += '<div class="kd-key' + (selected ? ' sel' : '') + '" data-row="' + i + '" data-leg="' + li + '"' +
            ' title="' + (l.type === 'pass' ? 'Pass' : 'Carry') + ' at ' + (l.s / 1000).toFixed(1) + 's"' +
            ' style="left:' + ((l.s / T) * W).toFixed(1) + 'px;background:' +
            (l.type === 'pass' ? 'var(--accent)' : '#6d747d') + '"></div>';
        });
      }
      th += '<div class="kd-track" data-row="' + i + '">' + lines + inner + '</div>';
    });
    namesEl.innerHTML = nh;
    tracksEl.innerHTML = th;
    playhead.style.height = (22 + rows.length * ROW) + 'px';

    namesEl.querySelectorAll('.kd-name').forEach(function (el) {
      el.addEventListener('click', function () { selectRow(+el.dataset.row); });
    });
    namesEl.querySelectorAll('.kd-eye').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var r = rows[+b.dataset.eye];
        if (!r || r.kind !== 'path') return;
        pushUndo();
        var hide = !r.path.hidden;                 // the whole point, not one line
        (r.group || [r.path]).forEach(function (q) { q.hidden = hide; });
        lastSig = ''; render();
      });
    });
    namesEl.querySelectorAll('.kd-del').forEach(function (b) {
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        var r = rows[+b.dataset.del];
        if (!r || r.kind !== 'path') return;
        pushUndo();
        var gone = r.group || [r.path];            // deleting a point takes all of it
        paths = paths.filter(function (x) { return gone.indexOf(x) < 0; });
        scenes[currentScene].paths = paths;
        // A label in the point goes with it — it is a piece, not a path, and
        // was left behind as a lone point with nothing visible but its tick.
        pieces = pieces.filter(function (x) { return gone.indexOf(x) < 0; });
        scenes[currentScene].pieces = pieces;
        selOne(null); updateInspector();
        lastSig = ''; render();
      });
    });
  }

  function selectRow(i) {
    var r = rows[i];
    if (!r) return;
    if (r.kind === 'path') {
      // Picking a point picks every mark in it, so the colour, weight, pause
      // and hold controls act on the whole teaching point at once. Selecting
      // one of three meant a board made before the pause default had to be
      // fixed a line at a time.
      selOne('path', r.path.id);
      if (r.group && r.group.length > 1) {
        selSet = r.group.map(function (q) { return { kind: 'path', id: q.id }; });
        sel = selSet[selSet.length - 1];
      }
      // A freeze exists at a single instant, so park the playhead on it —
      // otherwise you select the mark and cannot see what you're editing.
      if (r.path.freeze && !isMotion(r.path)) { tNow = r.path.delay; syncScrub(); }
      else if (r.at != null) { tNow = r.at; syncScrub(); }
    }
    else selOne('piece', r.piece.id);
    showPropsTab();
    updateInspector();
    render();
  }

  function movePlayhead() {
    var x = msToX(tNow);
    playhead.style.left = x.toFixed(1) + 'px';
    // Zoomed in, the playhead runs off the end of the view within a second or
    // two. Keep it in frame without fighting a scroll the user is doing.
    if (tlZoom > 1 && playing) {
      var W = gridW(), L = grid.scrollLeft;
      if (x < L + 40 || x > L + W - 40) {
        grid.scrollLeft = clamp(x - W * 0.35, 0, Math.max(0, contentW() - W));
      }
    }
  }

  // ---- timeline zoom controls ----
  [].slice.call($('kdZoom').querySelectorAll('button')).forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.dataset.z;
      if (k === 'fit') { setZoom(1, 0); grid.scrollLeft = 0; }
      else setZoom(tlZoom * (k === 'in' ? 1.7 : 1 / 1.7), tNow);
    });
  });
  grid.addEventListener('wheel', function (e) {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setZoom(tlZoom * (e.deltaY < 0 ? 1.25 : 1 / 1.25), eventMs(e));
    } else if (e.shiftKey && contentW() > gridW()) {
      e.preventDefault();
      grid.scrollLeft = clamp(grid.scrollLeft + e.deltaY, 0, contentW() - gridW());
    }
  }, { passive: false });

  // Setting the in/out at the playhead beats dragging a handle to the pixel,
  // and on a long clip it is the only practical way to cut a few seconds out.
  // Setting one end past the other takes the other with it rather than being
  // clamped back. Cutting a second segment later in the game means pressing I
  // beyond the previous out, and clamping made that silently pick the wrong
  // moment — the window snapped back to where the last cut ended.
  function markIn() {
    inMs = clamp(tNow, 0, T - 200);
    // A new in past the old out opens the window to the end of the clip, so
    // the play can run on until O closes it. Squeezing it to 0.2s after the in
    // meant the next Play stopped almost at once — you could never watch
    // forward to find where the second play ended.
    if (outMs < inMs + 200) outMs = T;
    syncTimeline(true); render(); trimChanged();
  }
  function markOut() {
    outMs = clamp(tNow, 200, T);
    if (inMs > outMs - 200) inMs = Math.max(0, outMs - 200);
    syncTimeline(true); render(); trimChanged();
  }
  // The yellow line fences the export, so every number that describes the
  // export has to move with it — otherwise the reel still reads 27.1s while
  // the file comes out 20.1s, which is how you lose faith in the thing.
  function trimChanged() { paintReelInfo(); paintList(); autosaveSoon(); }
  // Jump between teaching points. On a two-minute clip with six of them,
  // scrubbing to find each one by eye is the slow part of the job.
  // Is a key press going into a box you type in? Only then do the shortcuts
  // stand aside. Any INPUT used to count, so after opening a clip (the file
  // picker keeps focus) or touching a slider, [ ] I O M silently did nothing.
  // A clicked button, checkbox or slider keeps the keyboard. Then Space
  // presses it again instead of playing: after "Play reel" it restarted the
  // reel at segment 1, after "Add to reel" it added the play twice, and after
  // Loop it switched Loop on, so the next play jumped back to the in point.
  // The arrows moved whatever slider was last touched. Hand the keys back to
  // the film as soon as the mouse lets go. Text boxes keep them.
  function releaseKeys(e) {
    var el = e.target && e.target.closest
      ? e.target.closest('button, select, input[type=checkbox], input[type=radio], input[type=range]')
      : null;
    if (el) setTimeout(function () { try { el.blur(); } catch (x) { } }, 0);
  }
  document.addEventListener('pointerup', releaseKeys, true);

  // The Delete key takes ONE mark off the footage: the one you clicked, or
  // with none clicked (or a whole point picked from the list) the most
  // recently drawn mark at this point. It used to take the whole point — four
  // lines to lose one. The "Delete point" button still clears a whole point.
  document.addEventListener('keydown', function (e) {
    // Esc puts the emoji away, the same key that cancels everything else here.
    if (e.key === 'Escape' && armed && !typing(e)) { armEmoji(null); return; }
    if (e.key !== 'Delete' && e.key !== 'Backspace') return;
    if (typing(e) || rinkConfig !== 'video' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (selSet.length === 1) return;              // one mark clicked: the engine deletes it
    var pts = teachingPoints(), g = null;
    if (selSet.length > 1) {
      var ids = selSet.map(function (s) { return s.id; });
      pts.forEach(function (p) { if (p.paths.some(function (q) { return ids.indexOf(q.id) >= 0; })) g = g || p; });
    } else {
      var best = null;
      pts.forEach(function (p) {
        var d = Math.abs(p.at - tNow);
        if (d <= 1500 && (best === null || d < best)) { best = d; g = p; }
      });
    }
    e.preventDefault(); e.stopPropagation();
    if (!g) { toast('No mark here. Click a mark to pick it, or [ ] jumps to a point'); return; }
    var last = g.paths.reduce(function (a, b) { return (+b.id > +a.id) ? b : a; });
    pushUndo();
    paths = paths.filter(function (x) { return x !== last; });
    scenes[currentScene].paths = paths;
    pieces = pieces.filter(function (x) { return x !== last; });
    scenes[currentScene].pieces = pieces;
    selOne(null); updateInspector(); lastSig = ''; render();
    var left = g.paths.length - 1;
    toast('Deleted the last mark' + (left ? ' (' + left + ' left at this point)' : '') + '. Ctrl+Z brings it back');
  }, true);
  document.addEventListener('change', releaseKeys, true);
  function typing(e) {
    var t = e.target;
    if (!t || !t.tagName) return false;
    if (t.tagName === 'TEXTAREA' || t.isContentEditable) return true;
    if (t.tagName !== 'INPUT') return false;
    return /^(text|search|number|email|password|url|tel)$/i.test(t.type || 'text');
  }
  function gotoPoint(dir) {
    var pts = teachingPoints().map(function (g) { return g.at; });
    if (!pts.length) { toast('No marks yet'); return; }
    var here = tNow, target = null;
    if (dir > 0) { for (var i = 0; i < pts.length; i++) if (pts[i] > here + 40) { target = pts[i]; break; } }
    else { for (var j = pts.length - 1; j >= 0; j--) if (pts[j] < here - 40) { target = pts[j]; break; } }
    if (target === null) {
      toast(dir > 0 ? 'No more points after this: [ goes back'
        : 'No points before this: ] goes forward');
      return;
    }
    playing = false; setPlayUI();
    if (target < tNow) rearmHoldsFrom(target);   // so replaying it stops again
    tNow = clamp(target, 0, T);
    syncScrub(); render();
    if (tlZoom > 1) {
      var x = msToX(tNow), Wv = gridW();
      grid.scrollLeft = clamp(x - Wv * 0.4, 0, Math.max(0, contentW() - Wv));
    }
    var n = pts.indexOf(target) + 1;
    var allHidden = teachingPoints()[n - 1].paths.every(function (p) { return p.hidden; });
    toast('Point ' + n + ' of ' + pts.length + ' — ' + fmtT(target) +
      (allHidden ? ' (hidden: nothing on screen. Delete point removes it)' : ''));
  }
  // Delete the point the playhead is parked on. The list of points under
  // TIMELINE only shows as many rows as the panel is tall, so on a short
  // window most of their x buttons were out of sight.
  function deletePointHere() {
    // The nearest point within a second and a half, not just a frame or two:
    // a playhead dragged there by hand is rarely dead on, and a stray mark
    // with nothing visible gives no way to tell you're close.
    var pts = teachingPoints(), hit = -1, near = -1;
    for (var i = 0; i < pts.length; i++) {
      if (near < 0 || Math.abs(pts[i].at - tNow) < Math.abs(pts[near].at - tNow)) near = i;
    }
    if (near >= 0 && Math.abs(pts[near].at - tNow) <= 1500) hit = near;
    if (hit < 0) {
      toast(near < 0 ? 'No points to delete'
        : 'No point here. Nearest is Point ' + (near + 1) + ' at ' + fmtT(pts[near].at) + ': [ or ] jumps to it');
      return;
    }
    var gone = pts[hit].paths;
    var nLabels = gone.filter(function (x) { return x.type === 'text'; }).length;
    pushUndo();
    paths = paths.filter(function (x) { return gone.indexOf(x) < 0; });
    scenes[currentScene].paths = paths;
    pieces = pieces.filter(function (x) { return gone.indexOf(x) < 0; });
    scenes[currentScene].pieces = pieces;
    selOne(null); updateInspector();
    lastSig = ''; render();
    var nLines = gone.length - nLabels;
    toast('Point ' + (hit + 1) + ' at ' + fmtT(pts[hit].at) + ' deleted: ' +
      nLines + (nLines === 1 ? ' mark' : ' marks') +
      (nLabels ? ', ' + nLabels + (nLabels === 1 ? ' label' : ' labels') : '') +
      ' (Ctrl+Z brings it back)');
  }
  [].slice.call($('kdPoints').querySelectorAll('button')).forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.pt === 'del') { deletePointHere(); return; }
      gotoPoint(b.dataset.pt === 'next' ? 1 : -1);
    });
  });
  window.addEventListener('keydown', function (e) {
    if (typing(e)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // 'm' for mark a segment — not 'a', which app.js already uses to pick the
    // arrow tool. Both handlers are on window, so 'a' did each of them.
    if (e.key === 'm' || e.key === 'M') { e.preventDefault(); addSegment(); }
    else if (e.key === ']') { e.preventDefault(); gotoPoint(1); }
    else if (e.key === '[') { e.preventDefault(); gotoPoint(-1); }
    // Delete with nothing picked deletes the point you are parked on — the
    // key is what a coach reaches for, not a button in the transport.
    // (the Delete key is handled above: one mark at a time)
  });

  // Every clip, whole, in one go. Twenty-five clips that are already the plays
  // you want need no cutting at all — they need joining, with the card between
  // them. Doing that by hand is a tab click and an M, fifty times.
  function durationOf(file) {
    return new Promise(function (resolve) {
      var v = document.createElement('video'), u = URL.createObjectURL(file);
      var done = function (ms) { URL.revokeObjectURL(u); resolve(ms); };
      v.preload = 'metadata';
      v.addEventListener('loadedmetadata', function () { done(Math.max(1000, Math.round(v.duration * 1000))); }, { once: true });
      v.addEventListener('error', function () { done(0); }, { once: true });
      setTimeout(function () { done(0); }, 8000);
      v.src = u;
    });
  }
  async function addAllClips() {
    var ready = clips.filter(function (c) { return !!c.file; });
    if (!ready.length) { toast('No clips loaded'); return; }
    var added = 0, had = 0;
    $('kdAddAll').disabled = true;
    for (var i = 0; i < ready.length; i++) {
      var c = ready[i];
      if ((c.segments || []).length) { had++; continue; }   // leave cuts you made alone
      var T0 = c.T || await durationOf(c.file);
      if (!T0) continue;
      c.T = T0;
      c.segments = [{ in: 0, out: T0 }];
      if (clips.indexOf(c) === clipAt) segments = c.segments;
      added++;
      $('kdAddAll').textContent = '… ' + added;
    }
    $('kdAddAll').disabled = false;
    $('kdAddAll').innerHTML = '&#43;&#43; All clips';
    paintReelInfo(); paintList(); paintClips(); lastSig = ''; render(); autosaveSoon();
    toast(added
      ? added + ' clip' + (added === 1 ? '' : 's') + ' added whole' +
        (had ? ' · ' + had + ' already had cuts' : '') + ' — reel is ' + fmtT(reelTotal())
      : 'Every clip already has cuts on the reel');
  }
  // ---------------------------------------------------------
  // Emoji marks. A tick, a cross or a pair of eyes says in one glyph what a
  // label needs a sentence for, and it still reads on a phone at arm's
  // length. Underneath they are ordinary text pieces, so the pause, the
  // drag, the corner handle, Delete, undo and the autosave all already work
  // on them — nothing in the drawing engine had to learn about emoji.
  // ---------------------------------------------------------
  var EMOJI_GROUPS = [
    { t: 'Calls', e: ['➕', '➖', '✅', '❌', '⚠️', '\u{1F440}', '\u{1F3AF}', '\u{1F6D1}',
                      '❗', '❓', '⭐', '\u{1F525}', '\u{1F4AA}', '\u{1F9E0}',
                      '\u{1F44D}', '\u{1F44E}', '⏱️', '\u{1F504}', '⬆️',
                      '⬇️', '\u{1F945}', '\u{1F3C6}', '\u{1F3D2}', '\u{1F9F1}'] },
    { t: 'Faces', e: ['\u{1F62D}', '\u{1F622}', '\u{1F602}', '\u{1F621}', '\u{1F92C}', '\u{1F92F}',
                      '\u{1F633}', '\u{1F926}', '\u{1F937}', '\u{1F644}', '\u{1F624}', '\u{1F62E}',
                      '\u{1F976}', '\u{1F480}', '\u{1FAE1}', '\u{1F60E}', '\u{1F4A9}', '\u{1F34E}', '\u{1F355}', '\u{1F366}', '\u{1F9C1}', '\u{1F381}', '\u{1F423}'] }
  ];
  // The crest goes on as a picture, not a glyph. _src is the file's path, not
  // a data URL: the autosave lives in localStorage and a PNG baked into every
  // save would fill it. The path rehydrates the same way on load, and the
  // file is already in the offline cache, so it works on a plane too.
  // Phrases he says on the bench often enough to want them one click away.
  // Add to this list and they turn up in the picker; nothing else to change.
  var SAYINGS = ['Handle it'];
  // Pictures that drop like a glyph does. _src is the file's path, not a data
  // URL: the autosave lives in localStorage and a PNG baked into every save
  // would fill it. These are in the offline cache, so they work on a plane.
  var IMAGE_MARKS = [
    { src: 'images/logo-krakenS.png', name: 'the Kraken S', label: 'Kraken S', size: 1.1 },
    { src: 'images/muffin.png',       name: 'a muffin',     label: 'Muffin',   size: 1.1 },
    { src: 'images/apple-pie.png',    name: 'apple pie',    label: 'Apple pie', size: 1.1 },
    { src: 'images/stop-sign.png',    name: 'a stop sign',  label: 'STOP',     size: 1.0 },
    { src: 'images/door-handle.png',  name: 'a door handle', label: 'Handle',  size: 0.9 }
  ];
  IMAGE_MARKS.forEach(function (m) { m.img = loadMarkImage(m.src); });

  // app.js draws a dark box for a picture mark whose image has not arrived.
  // Normally the file is already cached and you never see it, but the FIRST
  // fetch of a new picture can stall - and a stalled request never fires load
  // or error, so the box would sit there with nothing to clear it. Repaint
  // when it lands, and if it has not landed in five seconds, ask again with a
  // fresh URL so the stalled one is not reused.
  function loadMarkImage(src, onReady) {
    var im = new Image(), done = false, tried = false;
    function ok() {
      if (done) return;
      done = true;
      try { lastSig = ''; render(); } catch (e) { }
      if (onReady) onReady(im);
    }
    im.onload = ok;
    im.onerror = retry;
    setTimeout(retry, 5000);
    function retry() {
      if (done || tried) return;
      if (im.complete && im.naturalWidth > 0) { ok(); return; }
      tried = true;
      im.onload = ok;
      im.onerror = function () { };
      im.src = src + (src.indexOf('?') < 0 ? '?' : '&') + 'retry=' + Date.now();
    }
    im.src = src;
    return im;
  }

  var armed = null;              // {kind:'emoji', v} | {kind:'image', src, name}

  function paintEmoji() {
    var b = $('kdEmoji'), pop = $('kdEmojiPop');
    if (!b) return;
    b.classList.toggle('on', !!armed);
    b.innerHTML = armed
      ? (armed.kind === 'emoji' ? armed.v
         : armed.kind === 'say' ? String(armed.v).replace(/[<>&]/g, '')
         : '<img src="' + armed.src + '" alt="" class="kd-emojicrest">') +
        ' <span class="kd-hk">click the frame</span>'
      : '+ \u{1F600} Emoji';
    if (pop && !pop.innerHTML) {
      var h = '';
      EMOJI_GROUPS.forEach(function (g) {
        h += '<div class="kd-emojiHd">' + g.t + '</div>';
        h += g.e.map(function (e) {
          return '<button type="button" data-e="' + e + '">' + e + '</button>';
        }).join('');
      });
      h += '<div class="kd-emojiHd">Sayings</div>';
      h += SAYINGS.map(function (s) {
        return '<button type="button" class="kd-emojisay" data-say="' +
          s.replace(/"/g, '&quot;') + '" title="Drop &quot;' + s.replace(/"/g, '&quot;') +
          '&quot; on the play">' + s.replace(/[<>&]/g, '') + '</button>';
      }).join('');
      h += '<div class="kd-emojiHd">Pictures</div>';
      h += IMAGE_MARKS.map(function (m) {
        return '<button type="button" class="kd-emojikr" data-img="' + m.src +
          '" title="Drop ' + m.name + ' on the play">' +
          '<img src="' + m.src + '" alt="">' + m.label + '</button>';
      }).join('');
      h += '<button type="button" class="kd-emojioff" data-e="">Stop</button>';
      pop.innerHTML = h;
    }
  }
  function armEmoji(e) {
    armed = e || null;
    $('kdEmojiPop').hidden = true;
    paintEmoji();
    if (armed) toast('Click the frame to drop ' +
      (armed.kind === 'emoji' ? armed.v : armed.name) + ' — Esc when you are done');
  }
  // The panel is position:fixed, so it has to be told where to go. Above the
  // button by preference, below it when there is no room above, and never off
  // either edge of the window.
  function placeEmojiPop() {
    var pop = $('kdEmojiPop'), b = $('kdEmoji').getBoundingClientRect();
    pop.style.visibility = 'hidden'; pop.hidden = false;      // measure it first
    var w = pop.offsetWidth, h = pop.offsetHeight, gap = 6;
    var top = b.top - h - gap;
    if (top < 8) top = Math.min(b.bottom + gap, innerHeight - h - 8);
    pop.style.top = Math.max(8, top) + 'px';
    pop.style.left = Math.round(Math.max(8, Math.min(b.left, innerWidth - w - 8))) + 'px';
    pop.style.visibility = '';
  }
  $('kdEmoji').onclick = function () {
    if (armed) { armEmoji(null); return; }          // armed: this click puts it away
    paintEmoji();
    var pop = $('kdEmojiPop');
    if (pop.hidden) placeEmojiPop(); else pop.hidden = true;
  };
  // A click anywhere else, or Esc, puts the panel away.
  document.addEventListener('pointerdown', function (e) {
    var pop = $('kdEmojiPop');
    if (pop.hidden) return;
    if (e.target.closest && e.target.closest('.kd-emojiwrap')) return;
    pop.hidden = true;
  });
  window.addEventListener('resize', function () {
    if (!$('kdEmojiPop').hidden) placeEmojiPop();
  });
  $('kdEmojiPop').addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('button') : null;
    if (!b) return;
    if (b.dataset.img) {
      var m = IMAGE_MARKS.filter(function (x) { return x.src === b.dataset.img; })[0];
      if (m) armEmoji({ kind: 'image', src: m.src, name: m.name, size: m.size });
      return;
    }
    if (b.dataset.say) { armEmoji({ kind: 'say', v: b.dataset.say, name: '"' + b.dataset.say + '"' }); return; }
    armEmoji(b.dataset.e ? { kind: 'emoji', v: b.dataset.e } : null);
  });

  // On the document in CAPTURE, not on the canvas: at the target element the
  // engine's own pointerdown would run first whatever order we ask for, and
  // the click would start a drawing before we ever saw it.
  document.addEventListener('pointerdown', function (e) {
    if (!armed || e.button !== 0) return;
    if (e.target !== $('cv')) return;
    e.preventDefault(); e.stopPropagation();
    var m = drawnXY(e.offsetX, e.offsetY), w = S2W(m[0], m[1]);
    pushUndo();
    var p;
    if (armed.kind === 'image') {
      // A crest is a picture piece. _src is the path, so the autosave stays
      // small and the file comes back from the offline cache on a plane.
      // Paint again when the file lands. Without this the mark is drawn once,
      // immediately, and app.js draws a dark box for an image that has not
      // arrived yet - so placing a picture before its download finished left
      // that box on the ice for good, with nothing to trigger a repaint.
      var im = loadMarkImage(armed.src);
      p = { id: id(), type: 'image', x: w[0], y: w[1], size: armed.size || 1.1, rot: 0,
            color: null, num: '', label: '', img: im, _src: armed.src };
    } else {
      // A glyph wants to be big; a phrase at that size covers the play.
      var isGlyph = armed.kind === 'emoji';
      p = { id: id(), type: 'text', x: w[0], y: w[1], text: armed.v,
            color: '#11181f', size: isGlyph ? 2.2 : 1.4, rot: 0 };
      if (isGlyph) p.emoji = true;
    }
    // Same timing as any mark on footage: it comes up with the play it
    // belongs to and holds the clip if Clip pauses is on.
    if (rinkConfig === 'video') { p.delay = markStart(); p.dur = markSpan(); p.freeze = markFreeze; }
    pieces.push(p);
    selOne('piece', p.id); updateInspector();
    lastSig = ''; render(); syncTimeline(true); autosaveSoon();
  }, true);
  paintEmoji();

  $('kdAddAll').onclick = addAllClips;
  $('kdAddSeg').onclick = addSegment;
  $('kdLabelSeg').onclick = labelSegment;
  [].slice.call($('kdSegJump').querySelectorAll('button')).forEach(function (b) {
    b.addEventListener('click', function () { gotoSegEdge(+b.dataset.sj); });
  });
  $('kdClearSegs').onclick = clearSegments;
  $('kdPlayReel').onclick = function () {
    if (!onReel()) { toast('Add a segment to the reel first'); return; }
    if (playing) { playing = false; setPlayUI(); if (vid) vid.pause(); }
    reelPreview = true; reelAt = -1; breakUntil = 0; reelSwitching = false;
    reelSeq = reelList();            // the running order is fixed for this pass
    resetHolds();
    var first = reelSeq[0];
    if (first.ci < 0 || first.ci === clipAt) { tNow = first.seg.in; syncScrub(); }
    togglePlay();
  };
  function setBreak(ms) {
    breakMs = ms || 0;
    [].slice.call($('kdBreak').querySelectorAll('button')).forEach(function (x) {
      x.classList.toggle('on', (parseInt(x.dataset.br, 10) || 0) === breakMs);
    });
    paintReelInfo();
  }
  // What the break card shows. A standing preference, not part of a reel:
  // it is kept in its own key so Clear all on a new game does not reset it.
  var cardStyle = 'krakenS', cardImg = null;
  function paintCard() {
    [].slice.call($('kdCard').querySelectorAll('button')).forEach(function (x) {
      x.classList.toggle('on', x.dataset.card === cardStyle);
    });
  }
  function saveCard(src) {
    try { localStorage.setItem('kd.card', JSON.stringify({ style: cardStyle, src: src || null })); } catch (e) {
      toast('That picture is too big to remember; it works until you reload');
    }
  }
  function useCardSrc(src, save) {
    var im = new Image();
    im.onload = function () { cardImg = im; cardStyle = 'custom'; paintCard(); if (save) saveCard(src); lastSig = ''; render(); };
    im.src = src;
  }
  [].slice.call($('kdCard').querySelectorAll('button')).forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.card === 'custom') { $('cardFile').click(); return; }
      cardStyle = b.dataset.card; paintCard(); saveCard(null);
      toast(cardStyle === 'black' ? 'Break card: plain black' : 'Break card: Kraken S');
    });
  });
  $('cardFile').addEventListener('change', function (e) {
    var f = e.target.files[0]; e.target.value = '';
    try { e.target.blur(); } catch (x) { }
    if (!f) return;
    var rd = new FileReader();
    rd.onload = function () {
      // shrink it first: a phone photo would not fit in the browser's storage
      var src = new Image();
      src.onload = function () {
        var k = Math.min(1, 900 / Math.max(src.naturalWidth, src.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.round(src.naturalWidth * k); c.height = Math.round(src.naturalHeight * k);
        c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
        useCardSrc(c.toDataURL('image/png'), true);
        toast('Break card: your picture');
      };
      src.src = rd.result;
    };
    rd.readAsDataURL(f);
  });
  try {
    var ck = JSON.parse(localStorage.getItem('kd.card') || 'null');
    if (ck && ck.style === 'custom' && ck.src) useCardSrc(ck.src, false);
    else if (ck && ck.style === 'black') { cardStyle = 'black'; paintCard(); }
  } catch (e) { }
  [].slice.call($('kdBreak').querySelectorAll('button')).forEach(function (b) {
    b.addEventListener('click', function () { setBreak(parseInt(b.dataset.br, 10) || 0); });
  });
  $('kdMarkIn').onclick = markIn;
  $('kdMarkOut').onclick = markOut;
  // The still and the video belong beside each other. The image export was
  // buried in the File menu while the video export was the big button in the
  // transport, so there was nothing to suggest the still existed at all.
  $('kdImage').onclick = function () { $('imgExportBtn').click(); };

  // A still off a clip has the same problem the video export had: it was
  // grabbing the stage, so the picture came out at whatever size the window
  // happened to be, with black around the frame. Borrow the export's native
  // view for the one frame, and name the file after the clip and the moment.
  var _exportImage = exportImage;
  exportImage = function (fmt) {
    if (vid && vid.videoWidth) {
      // A frame off a clip is photographic: JPG, at the clip's own resolution.
      var restore = !!useNativeView();
      imgNameHint = (vidName ? vidName.replace(/\.[^.]+$/, '') : 'clip') +
                    '_' + (tNow / 1000).toFixed(1) + 's';
      try { _exportImage(fmt); }
      finally { imgNameHint = null; if (restore) restoreView(); }
      return;
    }
    // A drill board is line art: PNG, cropped to the boards, transparent
    // around them, so it drops into a practice plan without a white slab.
    var r = useBoundsView();
    if (!r) return _exportImage(fmt);
    try {
      var a = document.createElement('a');
      a.href = cv.toDataURL('image/png');
      a.download = safeFileName((scenes[currentScene] || {}).name) + '.png';
      a.click();
      toast('Saved ' + r.w + '×' + r.h + ' PNG, see-through background');
    } finally { restoreView(); }
  };

  // Straight to the clipboard, so it can be pasted rather than saved first.
  function copyStill() {
    if (!cv.toBlob || !navigator.clipboard || !window.ClipboardItem) {
      toast('This browser cannot copy pictures — use Image to save one');
      return;
    }
    var onClip = !!(vid && vid.videoWidth);
    var r = onClip ? useNativeView() : useBoundsView();
    // ClipboardItem accepts a promise, and write() has to be called inside the
    // click's activation window. Building the blob first and writing after the
    // callback loses that window and the paste is refused.
    var blobP = new Promise(function (res, rej) {
      cv.toBlob(function (b) { b ? res(b) : rej(new Error('no image')); }, 'image/png');
    });
    var putBack = function () { if (r) restoreView(); };
    blobP.then(putBack, putBack);          // only once the canvas has been read
    navigator.clipboard.write([new ClipboardItem({ 'image/png': blobP })]).then(
      function () { toast('Copied — paste it straight into your plan'); },
      function () { toast('Copy was blocked — use Image to save a file instead'); }
    );
  }
  $('kdCopy').onclick = copyStill;
  window.addEventListener('keydown', function (e) {
    if (typing(e)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'i' || e.key === 'I') { e.preventDefault(); markIn(); }
    else if (e.key === 'o' || e.key === 'O') { e.preventDefault(); markOut(); }
  });

  function syncTimeline(force) {
    var w = gridW();
    // the ruler depends on both the pixel width and the total length
    if (force || w !== lastW || T !== lastT) { lastW = w; lastT = T; buildRuler(); lastSig = ''; }
    var sig = signature();
    if (sig !== lastSig) { lastSig = sig; buildTracks(); }
    movePlayhead();
    layoutTrim();
    enforceOut();
  }

  // keep the name column scrolled with the track column
  grid.addEventListener('scroll', function () {
    namesEl.style.transform = 'translateY(' + (-grid.scrollTop) + 'px)';
  });

  // ---------------------------------------------------------
  // 5. Timeline dragging
  // ---------------------------------------------------------
  var drag = null;

  function localX(e) {
    return clamp(e.clientX - grid.getBoundingClientRect().left + grid.scrollLeft, 0, contentW());
  }

  grid.addEventListener('pointerdown', function (e) {
    // the × on a reel segment removes just that one
    var sx = e.target.closest ? e.target.closest('.kd-segx') : null;
    if (sx) { e.preventDefault(); e.stopPropagation(); removeSegment(+sx.dataset.seg); return; }
    // an end of a reel segment stretches or shortens it. Its neighbours are
    // fixed walls, so a stretched segment can never swallow the next play or
    // change the order the reel runs in.
    var sh = e.target.closest ? e.target.closest('.kd-segh') : null;
    if (sh) {
      var si = +sh.dataset.seg, sg = segments[si];
      if (!sg) return;
      if (playing) { playing = false; setPlayUI(); if (vid) vid.pause(); }
      reelPreview = false;
      drag = {
        mode: 'seg', seg: sg, end: sh.dataset.end, n: si + 1,
        lo: si > 0 ? segments[si - 1].out : 0,
        hi: si < segments.length - 1 ? segments[si + 1].in : T
      };
      try { grid.setPointerCapture(e.pointerId); } catch (err) { }
      onDrag(e); e.preventDefault(); e.stopPropagation();
      return;
    }
    var bar = e.target.closest ? e.target.closest('.kd-bar') : null;
    var key = e.target.closest ? e.target.closest('.kd-key') : null;
    var frz = e.target.closest ? e.target.closest('.kd-frzmark') : null;
    var x = localX(e);

    // a freeze marker only moves — its length is real time, not clip time,
    // so there is no edge to stretch here
    if (frz) {
      var fr = rows[+frz.dataset.row];
      pushUndo();
      drag = { mode: 'move', path: fr.path, group: fr.group, grabMs: xToMs(x) - fr.path.delay,
               d0: fr.path.delay, u0: fr.path.dur };
      selOne('path', fr.path.id); showPropsTab(); updateInspector();
      try { grid.setPointerCapture(e.pointerId); } catch (err) { }
      onDrag(e); e.preventDefault();
      return;
    }

    if (key) {
      var kr = rows[+key.dataset.row];
      pushUndo();
      drag = { mode: 'key', piece: kr.piece, leg: +key.dataset.leg };
      selOne('piece', kr.piece.id); showPropsTab(); updateInspector();
    } else if (bar) {
      var br = rows[+bar.dataset.row];
      var edge = e.target.dataset ? e.target.dataset.edge : null;
      pushUndo();
      drag = {
        mode: edge === 'r' ? 'dur' : edge === 'l' ? 'lead' : 'move',
        path: br.path, grabMs: xToMs(x) - br.path.delay,
        d0: br.path.delay, u0: br.path.dur
      };
      selOne('path', br.path.id); showPropsTab(); updateInspector();
    } else {
      drag = { mode: 'scrub' };
      playing = false; setPlayUI();
    }
    // capture is a convenience; if the browser refuses it the drag must still run
    try { grid.setPointerCapture(e.pointerId); } catch (err) { }
    onDrag(e);
    e.preventDefault();
  });

  function onDrag(e) {
    if (!drag) return;
    var ms = xToMs(localX(e));

    if (drag.mode === 'scrub') {
      tNow = clamp(ms, 0, T);
      // Move the playhead off the mouse, not off the video. Seeking a
      // half-hour clip decodes from a keyframe that can be ten seconds back,
      // and Chrome has no fastSeek, so the seek owns the main thread and the
      // rAF loop that draws the playhead never gets a turn — the marker sits
      // still while the mouse keeps going. The marker and the readout are two
      // cheap DOM writes and must never wait on the decoder.
      movePlayhead();
      $('timeLbl').textContent = (T >= 60000)
        ? fmtT(tNow) + ' / ' + fmtT(T)
        : (tNow / 1000).toFixed(1) + 's / ' + (T / 1000).toFixed(1) + 's';
      seekSoon();
    } else if (drag.mode === 'move') {
      // a freeze can sit anywhere in the clip — its duration costs no clip time,
      // so the usual "must finish before the end" clamp doesn't apply
      var hi = drag.path.freeze ? T : Math.max(0, T - drag.path.dur);
      var was = drag.path.delay;
      drag.path.delay = Math.round(clamp(ms - drag.grabMs, 0, hi) / 50) * 50;
      // the rest of the point travels with it, or the group splits apart
      if (drag.group) { var dd = drag.path.delay - was;
        drag.group.forEach(function (q) { if (q !== drag.path) q.delay = Math.max(0, q.delay + dd); }); }
      // dragging a freeze scrubs with it, so you see the frame you're landing on
      if (drag.path.freeze) { tNow = drag.path.delay; syncScrub(); }
    } else if (drag.mode === 'dur') {
      drag.path.dur = Math.round(clamp(ms - drag.path.delay, 300, T - drag.path.delay) / 50) * 50;
    } else if (drag.mode === 'lead') {
      var end = drag.d0 + drag.u0;
      var nd = Math.round(clamp(ms, 0, end - 300) / 50) * 50;
      drag.path.delay = nd;
      drag.path.dur = end - nd;
    } else if (drag.mode === 'seg') {
      var s = drag.seg, v = Math.round(ms / 50) * 50;
      if (drag.end === 'in') s.in = clamp(v, drag.lo, s.out - 300);
      else s.out = clamp(v, s.in + 300, drag.hi);
      // the playhead rides the edge, so the video shows the frame the
      // segment will now start or end on
      tNow = drag.end === 'in' ? s.in : s.out;
      movePlayhead(); seekSoon();
      $('timeLbl').textContent = fmtT(tNow) + ' / ' + fmtT(T);
      toast('Segment ' + drag.n + ': ' + fmtT(s.in) + ' to ' + fmtT(s.out) + ' (' + fmtT(s.out - s.in) + ')');
    } else if (drag.mode === 'key') {
      var legs = drag.piece.legs;
      legs[drag.leg].s = Math.round(clamp(ms, 0, T) / 50) * 50;
      // keep the possession chain in order, the same rule the inspector uses
      for (var k = 1; k < legs.length; k++) {
        if (legs[k].s <= legs[k - 1].s) legs[k].s = legs[k - 1].s + 100;
      }
    }
    if (drag.mode !== 'scrub') lastSig = '';
    render();
  }

  grid.addEventListener('pointermove', onDrag);
  grid.addEventListener('pointerup', function () {
    var wasScrub = drag && drag.mode === 'scrub';
    var wasSeg = drag && drag.mode === 'seg';
    drag = null;
    if (wasSeg) {
      clearTimeout(seekTimer); lastSeekAt = 0;
      paintReelInfo(); syncScrub(); lastSig = ''; render();
      autosaveSoon();
    }
    // land on the exact frame now the mouse has stopped, and drop any seek
    // still queued from mid-drag so it cannot overwrite where you let go
    if (wasScrub) {
      clearTimeout(seekTimer); lastSeekAt = 0;
      rearmHoldsFrom(tNow);        // scrubbing back re-arms the points behind you
      syncScrub(); render();
    }
    updateInspector();
  });
  grid.addEventListener('pointercancel', function () { drag = null; });

  // ---------------------------------------------------------
  // 6. Transport extras
  // ---------------------------------------------------------
  $('kdToStart').onclick = function () {
    playing = false; setPlayUI(); tNow = 0; syncScrub(); render();
  };
  $('kdToEnd').onclick = function () {
    playing = false; setPlayUI(); tNow = T; syncScrub(); render();
  };

  // Frame-step. Browsers don't expose a clip's real frame rate, so this assumes
  // 30fps — close enough to land on a moment, which is the whole point.
  var FRAME = 1000 / 30;
  var stepMs = FRAME;          // how far one press moves; 1f until you change it
  // A point only fires once per pass, so jumping backwards has to put the ones
  // you have just rewound past back on the table — otherwise replaying a moment
  // to look at it again runs straight through without stopping.
  function rearmHoldsFrom(ms) {
    holdDone = holdDone.filter(function (id) {
      var p = getPath(id) || getPiece(id);   // labels are pieces: getPath alone re-armed every one
      return p && (p.delay || 0) < ms - 1;
    });
    spendHoldsBefore(ms);   // and nothing behind the new spot may fire
  }
  function step(n, ms) {
    var to = clamp(tNow + n * (ms || stepMs), 0, T);
    var back = to < tNow;
    tNow = to;
    // Stepping while it plays skips and carries on, the way every player
    // does it. Stopping the clip to move two seconds made the arrows useless
    // for following a shift.
    if (playing && vid) {
      try { vid.currentTime = tNow / 1000; } catch (e) { }
      if (back) rearmHoldsFrom(tNow);
      // Stepping while it rolls seeks too, and a seek shows the keyframe
      // first: the same backwards flash, just harder to catch.
      holdWhileSeeking();
    } else {
      playing = false; setPlayUI();
      if (back) rearmHoldsFrom(tNow);
      // Hold the frame that is already on screen until the decoder has landed
      // on the new one. Without this every press flashed whatever half-decoded
      // picture the seek passed through, which on a run of presses reads as a
      // strobe.
      holdWhileSeeking();
    }
    syncScrub(); render();
  }
  // Paint the last good frame until 'seeked' says the new one is there. A
  // 500ms cap, so a seek that never reports back cannot freeze the picture.
  // Waiting on the 'seeked' EVENT was not enough: one left over from an
  // earlier jump fires straight away and lets the keyframe through, which is
  // the backwards jump you see. Wait for an actual new FRAME instead
  // (requestVideoFrameCallback), and while the element says it is seeking.
  var holdFrame = false, seekGuard = null;
  function holdWhileSeeking() {
    if (!vid) return;
    holdFrame = true;
    clearTimeout(seekGuard);
    // While it rolls, a long hold reads as a stall, so give up sooner there.
    seekGuard = setTimeout(release, playing ? 400 : 900);
    if (vid.requestVideoFrameCallback) {
      // The first frame the browser presents after a seek is often the
      // KEYFRAME it decodes from, seconds earlier — that is the backwards
      // jump. Keep waiting until the frame on offer is the one asked for.
      var want = tNow / 1000, tries = 0;
      var wait = function (now, meta) {
        var at = meta && meta.mediaTime != null ? meta.mediaTime : vid.currentTime;
        if (Math.abs(at - want) <= 0.15 || ++tries > 12) return release();
        vid.requestVideoFrameCallback(wait);
      };
      vid.requestVideoFrameCallback(wait);
    } else {
      vid.addEventListener('seeked', function () { setTimeout(release, 30); }, { once: true });
    }
  }
  function release() { clearTimeout(seekGuard); holdFrame = false; lastCache = 0; render(); }
  function isSeeking() { return holdFrame || !!(vid && vid.seeking); }
  $('kdPrevF').onclick = function () { step(-1); };
  $('kdNextF').onclick = function () { step(1); };

  // A single frame is right for finding the exact moment of a tip-in and far
  // too slow for crossing a shift. The size is a choice, and it drives the
  // buttons and the arrow keys together.
  var stepBtns = [].slice.call($('kdStepSize').querySelectorAll('button'));
  function setStep(ms) {
    stepMs = ms || FRAME;
    var picked = null;
    stepBtns.forEach(function (x) {
      var on = (parseFloat(x.dataset.ms) || FRAME) === stepMs;
      x.classList.toggle('on', on);
      if (on) picked = x;
    });
    var lbl = picked ? picked.textContent.trim() : '1f';
    $('kdPrevF').title = 'Back ' + lbl + ' (←)';
    $('kdNextF').title = 'Forward ' + lbl + ' (→)';
  }
  stepBtns.forEach(function (b) {
    b.addEventListener('click', function () { setStep(parseFloat(b.dataset.ms) || FRAME); });
  });
  window.addEventListener('keydown', function (e) {
    if (typing(e)) return;
    // Shift always gives a single frame, whatever the step is set to, so you
    // can jump close and then walk in without touching the control.
    if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1, e.shiftKey ? FRAME : 0); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); step(1, e.shiftKey ? FRAME : 0); }
  });

  // ---------------------------------------------------------
  // 6b. Video markup mode
  //
  // The engine dispatches surface backgrounds as
  //   kind==='field' ? drawFieldBg : kind==='iceplex' ? drawIceplexBg : drawRinkBg
  // so an unknown kind falls through to drawRinkBg. Wrapping that one function
  // is enough to add a whole new surface without touching app.js. ctx.drawImage
  // takes a <video> exactly like an <img>, and tick() already calls render()
  // every frame, so the clip animates with no changes to the render loop.
  // ---------------------------------------------------------
  var vid = null;        // the <video> element, or null
  var vidURL = null;     // object URL to revoke
  var vidName = '';
  var VW = 200, VH = 112.5;   // clip size in world units (16:9 default)

  // The last frame we managed to decode, kept so a seek does not blank the
  // stage. Refreshed a few times a second — it is only ever seen during the
  // gap in a seek, so it does not need to be current to the frame.
  var frameCache = null, frameCtx = null, seenFrame = false, lastCache = 0;
  var stalledSince = 0;       // how long the clip has had nothing to show
  function keepFrame() {
    if (!vid || !vid.videoWidth) return;
    // The cache covers the gap in a seek — including a seek made WHILE the
    // clip rolls, which is why it is kept up to date during playback too,
    // just less often. A stale cache would mean holding an old picture.
    var now = performance.now();
    if (now - lastCache < (playing ? 250 : 180)) return;
    lastCache = now;
    if (!frameCache) { frameCache = document.createElement('canvas'); frameCtx = frameCache.getContext('2d'); }
    if (frameCache.width !== vid.videoWidth) { frameCache.width = vid.videoWidth; frameCache.height = vid.videoHeight; }
    try { frameCtx.drawImage(vid, 0, 0); } catch (e) { }
  }

  CONFIGS.video = { label: 'Video clip', panels: [{ ox: 0, oy: 0, kind: 'video' }] };

  var _panelW = panelW, _panelH = panelH;
  panelW = function (k) { return k === 'video' ? VW : _panelW(k); };
  panelH = function (k) { return k === 'video' ? VH : _panelH(k); };

  var _drawRinkBg = drawRinkBg;
  drawRinkBg = function (p) {
    if (p.kind !== 'video') return _drawRinkBg(p);
    var a = W2S(p.ox, p.oy), b = W2S(p.ox + VW, p.oy + VH);
    var w = b[0] - a[0], h = b[1] - a[1];
    ctx.save();
    // The break card: black with the crest, so a jump to another part of the
    // game reads as a new clip rather than a glitch.
    if (breakUntil) {
      ctx.fillStyle = '#05070a';
      ctx.fillRect(a[0], a[1], w, h);
      // Always the Kraken S. It followed the Centre logo dropdown, which
      // defaults to the Anchorage camp crest — and on footage that dropdown
      // does nothing else, so there was no reason to go looking for it.
      var crest = cardStyle === 'black' ? null
        : cardStyle === 'custom' && cardImg ? cardImg
        : (LOGO_IMG.krakenS || LOGO_IMG[centerLogo]);
      if (crest && crest.complete && crest.naturalWidth) {
        // a picture of your own can fill more of the card than a crest
        var ch = h * (cardStyle === 'custom' ? 0.6 : 0.34), cw2 = ch * (crest.naturalWidth / crest.naturalHeight);
        if (cw2 > w * 0.5) { cw2 = w * 0.5; ch = cw2 / (crest.naturalWidth / crest.naturalHeight); }
        ctx.globalAlpha = 0.95;
        ctx.drawImage(crest, a[0] + (w - cw2) / 2, a[1] + (h - ch) / 2, cw2, ch);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = '#343A43'; ctx.lineWidth = 1;
      ctx.strokeRect(a[0], a[1], w, h);
      ctx.restore();
      return;
    }
    var drew = false;
    // mid-step: the frame on screen stays put rather than flickering through
    // the seek
    if (isSeeking() && seenFrame && frameCache) {
      try { ctx.drawImage(frameCache, a[0], a[1], w, h); drew = true; } catch (e) { }
    }
    if (!drew && vid && vid.readyState >= 2) {
      // Fit, never stretch: on a reel the picture keeps the size the first
      // clip set, so a clip shot in another shape is boxed inside it rather
      // than squashed to fit.
      var vr = (vid.videoWidth / vid.videoHeight) || (w / h), br = w / h;
      var dw = w, dh = h, dx = a[0], dy = a[1];
      if (Math.abs(vr - br) > 0.01) {
        ctx.fillStyle = '#000'; ctx.fillRect(a[0], a[1], w, h);
        if (vr > br) { dh = w / vr; dy = a[1] + (h - dh) / 2; }
        else { dw = h * vr; dx = a[0] + (w - dw) / 2; }
      }
      try { ctx.drawImage(vid, dx, dy, dw, dh); drew = true; seenFrame = true; keepFrame(); }
      catch (e) { }
    }
    // Every play, pause and seek drops the decoder below "has a current frame"
    // for a moment, and on a long clip that moment is visible. Blanking to
    // "Loading clip…" each time made the picture flash black on every space
    // bar. Hold the last frame instead; only an empty stage says loading.
    if (!drew && seenFrame && frameCache) {
      try { ctx.drawImage(frameCache, a[0], a[1], w, h); drew = true; } catch (e) { }
    }
    if (!drew) {
      ctx.fillStyle = '#000';
      ctx.fillRect(a[0], a[1], w, h);
      ctx.fillStyle = '#8B929C';
      ctx.font = '600 14px system-ui,Segoe UI,sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(vid ? 'Loading clip…' : 'No clip loaded — File ▸ Open video…',
        a[0] + w / 2, a[1] + h / 2);
      ctx.textAlign = 'start';
    }
    // The segment's caption, top right — the way a pro breakdown names each
    // clip ("Replacement", "CBO"). It is burned into the export with the rest.
    var capSeg = null;
    for (var ci = 0; ci < segments.length; ci++) {
      if (segments[ci].label && tNow >= segments[ci].in - 1 && tNow <= segments[ci].out + 1) { capSeg = segments[ci]; break; }
    }
    if (drew && capSeg) {
      var fs = Math.max(12, Math.round(h * 0.045));
      ctx.font = '600 ' + fs + 'px system-ui,Segoe UI,sans-serif';
      var tw = ctx.measureText(capSeg.label).width, pad = fs * 0.45;
      // Top of the picture: a LiveBarn frame is mostly roof up there, while
      // the bottom is the near boards and the play. Right, not left, because
      // the score bug sits in the left corner of this footage.
      var bw2 = tw + pad * 2;
      var bx2 = a[0] + w - bw2, by2 = a[1] + h * 0.03;
      ctx.fillStyle = 'rgba(10,12,16,.72)';
      ctx.fillRect(bx2, by2, bw2, fs * 1.6);
      ctx.fillStyle = '#fff';
      ctx.textBaseline = 'middle';
      ctx.fillText(capSeg.label, bx2 + pad, by2 + fs * 0.8);
      ctx.textBaseline = 'alphabetic';
    }
    // Holding the last frame stopped the picture flashing black on every play
    // and pause, but it also hid a clip that is still reading off disk: a big
    // file looked frozen instead of loading. Say so once it has been stuck for
    // a moment, so a slow file is not mistaken for a hang.
    if (vid && playing && vid.readyState < 3) {
      if (!stalledSince) stalledSince = performance.now();
      if (performance.now() - stalledSince > 400) {
        var bw = 132, bh = 30, bx = a[0] + w / 2 - bw / 2, by = a[1] + h - bh - 14;
        ctx.fillStyle = 'rgba(5,7,10,.78)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = '#B9E60C';
        ctx.font = '700 12px system-ui,Segoe UI,sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('Buffering the clip…', a[0] + w / 2, by + 19);
        ctx.textAlign = 'start';
      }
    } else stalledSince = 0;
    ctx.strokeStyle = '#343A43';
    ctx.lineWidth = 1;
    ctx.strokeRect(a[0], a[1], w, h);
    ctx.restore();
  };

  var _viewPresets = viewPresets;
  viewPresets = function () {
    if (rinkConfig !== 'video') return _viewPresets();
    return [
      { k: 'frame', t: 'Frame', r: { x: 0, y: 0, w: VW, h: VH } },
      { k: 'vleft', t: 'Left', r: { x: 0, y: 0, w: VW * 0.6, h: VH } },
      { k: 'vright', t: 'Right', r: { x: VW * 0.4, y: 0, w: VW * 0.6, h: VH } }
    ];
  };
  var _defaultView = defaultView;
  defaultView = function () { return rinkConfig === 'video' ? 'frame' : _defaultView(); };

  // --- clock: the clip is the master while it plays, the slave while you scrub
  var lastSeekAt = 0;      // throttles seeks while a scrub drag is running
  var seekTimer = null;
  // One seek in flight at a time, and one more queued for where the mouse
  // ended up. Firing a seek per pointermove stacks requests the decoder cannot
  // service and the whole tab stops responding.
  function seekSoon() {
    if (!vid || !vid.duration) return;
    var now = performance.now();
    if (now - lastSeekAt > 220) {
      lastSeekAt = now;
      try { vid.currentTime = tNow / 1000; } catch (e) { }
      return;
    }
    clearTimeout(seekTimer);
    seekTimer = setTimeout(function () {
      lastSeekAt = performance.now();
      try { vid.currentTime = tNow / 1000; } catch (e) { }
    }, 220);
  }
  var _syncScrub = syncScrub;
  syncScrub = function () {
    // The engine stops playback when the clock reaches the end of the clip.
    // On a reel that is not the end of anything: whole-clip segments finish
    // exactly at T, so the reel died after the first clip and the export came
    // out one clip long. While a running order is still going, carry on.
    if (!playing && (exporting || reelPreview) && reelSeq && reelAt >= 0 && reelAt < reelSeq.length) {
      playing = true; setPlayUI();
    }
    // On a reel the CLIP is the clock. The engine adds elapsed wall time to
    // tNow every frame, and while a clip is loading there is no video to
    // correct it against, so the clock ran on by itself — segments ended
    // early and a 36-second reel came out at 16. Read the clip when it is
    // ready, and hold still when it is not.
    if (reelActive() && playing) {
      if (clipLoading || reelSwitching) {
        // mid-swap: tNow was set to the new segment's in-point and nothing
        // read off the old clip may overwrite it
      } else if (vid && vid.duration && !vid.seeking && !vid.paused) {
        reelClock = tNow = clamp(vid.currentTime * 1000, 0, T);
      } else if (reelClock != null) {
        tNow = reelClock;
      }
    } else reelClock = null;
    // runs first: a hold pins tNow before anything else reads it
    if (typeof checkFreeze === 'function') checkFreeze();
    // then the reel: while a card is up the clip is paused and its clock must
    // not be read back over tNow
    var onCard = advanceReel();
    if (onCard) { _syncScrub(); return; }
    if (vid && vid.duration) {
      if (!vid.paused && !vid.ended) {
        tNow = clamp(vid.currentTime * 1000, 0, T);
      } else if (!playing) {
        // Only correct the clip's position when playback is stopped. While
        // playing, the clip is the master — and a resume takes a moment during
        // which vid.paused is still true. Seeking in that window cancelled the
        // play request, which asked for another seek, which cancelled the next
        // play: the reel sat on its second segment forever.
        var want = tNow / 1000;
        if (Math.abs(vid.currentTime - want) > 0.04) {
          // A scrub drag does its own throttled seeking in seekSoon(); this is
          // every other case, where one exact seek is what is wanted.
          lastSeekAt = performance.now();
          try { vid.currentTime = want; } catch (e) { }
        }
      }
    }
    _syncScrub();
    if (T >= 60000) {
      $('timeLbl').textContent = fmtT(tNow) + ' / ' + fmtT(T);
    }
  };

  var _togglePlay = togglePlay;
  togglePlay = function () {
    _togglePlay();
    if (!vid) return;
    if (playing) {
      try { vid.currentTime = tNow / 1000; } catch (e) { }
      var pr = vid.play();
      // autoplay policy can still refuse with sound; fall back to muted
      if (pr && pr.catch) pr.catch(function () { vid.muted = true; updateVideoPanel(); vid.play().catch(function () { }); });
    } else {
      vid.pause();
    }
  };

  // app.js does `playBtn.onclick = togglePlay`, which captured the ORIGINAL
  // function by value before the wrapper above existed — so the button would
  // bypass it while the Space key (which resolves the name at call time) would
  // not. Rebind to pick up the wrapper. Same story for the demo drill.
  $('playBtn').onclick = togglePlay;

  var _loadDemo = loadDemo;
  loadDemo = function () {
    // a rink drill and a clip are different contexts; don't leave both loaded
    if (vid) { disposeVideo(); rinkConfig = 'full'; scenes[currentScene].rinkType = 'full'; }
    _loadDemo();
    lastT = 0; updateVideoPanel();
  };
  $('demoBtn').onclick = loadDemo;

  $('loopChk').addEventListener('change', function () { if (vid) vid.loop = this.checked; });

  function openVideo() { $('vidFile').click(); }

  // ---------------------------------------------------------
  // Clips: several videos open at once. One session, one reel, several games.
  //
  // Each clip keeps its OWN marks, points, in/out and segments, because they
  // are all positions inside that file. Switching clips parks the current
  // set and brings back the other one's. The browser cannot hold on to a file
  // across a reload, so the marks are saved and the files are asked for again.
  // ---------------------------------------------------------
  var clips = [];        // [{id, name, file, url, T, VW, VH, paths, pieces, segments, inMs, outMs, tNow}]
  var clipAt = -1;       // which one is loaded
  var clipUid = 1;

  function stashClip() {
    var c = clips[clipAt];
    if (!c) return;
    c.paths = paths; c.pieces = pieces; c.segments = segments;
    c.inMs = inMs; c.outMs = outMs; c.tNow = tNow;
    if (T > 1000) { c.T = T; c.VW = VW; c.VH = VH; }
  }
  function clipByName(n) {
    for (var i = 0; i < clips.length; i++) if (clips[i].name === n) return clips[i];
    return null;
  }
  // bulk: a whole folder arriving at once. Loading each file as it lands makes
  // twenty-five video loads fight each other and only the last one survives,
  // so a bulk add fills the rows and leaves the loading to one switchClip at
  // the end.
  function addClip(file, quiet, bulk) {
    var have = clipByName(file.name);
    if (have) {                       // same file again: give it its marks back
      have.file = file; have.missing = false;
      if (bulk) return have;
      switchClip(clips.indexOf(have));
      if (!quiet) toast('Reopened ' + file.name + ' with its marks');
      return have;
    }
    // Added to the strip, NOT loaded: loading each file in turn cancelled the
    // one before it, and only the last clip survived.
    var c = { id: clipUid++, name: file.name, file: file, url: null, T: 0,
              paths: [], pieces: [], segments: [], inMs: 0, outMs: 0, tNow: 0 };
    clips.push(c);
    if (!bulk) paintClips();          // a folder drop paints once at the end
    return c;
  }
  function switchClip(i) {
    var c = clips[i];
    if (!c) return;
    if (i !== clipAt) stashClip();
    if (playing) { playing = false; setPlayUI(); }
    reelPreview = false; reelAt = -1; breakUntil = 0;
    clipAt = i;
    // its own marks come back on the board
    paths = c.paths; pieces = c.pieces;
    scenes[currentScene].paths = paths; scenes[currentScene].pieces = pieces;
    segments = c.segments;
    selOne(null); updateInspector();
    if (!c.file) {                    // saved marks, file not picked yet
      paintClips(); paintReelInfo(); lastSig = ''; render();
      toast('Pick the file for ' + c.name + ' to see it');
      return;
    }
    loadVideoFile(c.file, c);
  }
  function removeClip(i) {
    var c = clips[i];
    if (!c) return;
    var n = (c.paths ? c.paths.length : 0) + (c.segments ? c.segments.length : 0);
    if (n && !window.confirm('Close ' + c.name + '? Its ' + n + ' marks and segments go with it.')) return;
    clips.splice(i, 1);
    if (clipAt === i) {
      clipAt = -1;
      if (clips.length) switchClip(Math.min(i, clips.length - 1));
      else { disposeVideo(); paths = []; pieces = []; segments = [];
             scenes[currentScene].paths = paths; scenes[currentScene].pieces = pieces;
             paintClips(); paintReelInfo(); updateVideoPanel(); lastSig = ''; render(); }
    } else {
      if (clipAt > i) clipAt--;
      paintClips();
    }
    autosaveSoon();
    toast('Closed ' + c.name);
  }
  // ---------------------------------------------------------
  // The folder the game files live in, remembered between sessions.
  //
  // A browser may not keep a FILE across a reload, but it may keep a handle to
  // a FOLDER you pointed it at, and ask once to use it again. With 25 clips in
  // a breakdown that is the difference between one click and twenty-five trips
  // through the file dialog.
  // ---------------------------------------------------------
  var folderHandle = null;
  function idb(fn) {
    return new Promise(function (resolve) {
      var rq = indexedDB.open('filmroom', 1);
      rq.onupgradeneeded = function () { rq.result.createObjectStore('kv'); };
      rq.onsuccess = function () {
        var db = rq.result, tx = db.transaction('kv', 'readwrite'), st = tx.objectStore('kv');
        var out = fn(st);
        // the REQUEST's result, or nothing. Returning the request itself when
        // there was no stored value made "no folder" look like a folder, so
        // Reconnect appeared and then did nothing at all.
        tx.oncomplete = function () { db.close(); resolve(out && 'result' in out ? (out.result || null) : null); };
        tx.onerror = function () { db.close(); resolve(null); };
      };
      rq.onerror = function () { resolve(null); };
    });
  }
  function saveFolder(h) {
    // A real folder handle stores fine; anything else (an old browser, a test
    // stand-in) must not take the rest of the feature down with it.
    return idb(function (st) { try { return st.put(h, 'clipFolder'); } catch (e) { return null; } });
  }
  function loadFolder() { return idb(function (st) { return st.get('clipFolder'); }); }

  // A dragged file arrives with a Windows handle attached, and a handle is one
  // of the few things that CAN be kept across a reload. Keeping them by name
  // means a reload costs nothing when Chrome still counts the grant as live,
  // and one click when it does not - with no folder to point at, which is the
  // whole point when the clips are loose in Downloads.
  var clipHandles = null;
  function saveHandles(m) {
    return idb(function (st) { try { return st.put(m, 'clipHandles'); } catch (e) { return null; } });
  }
  function loadHandles() { return idb(function (st) { return st.get('clipHandles'); }); }
  async function rememberHandles(map) {
    var keep = clipHandles || {};
    for (var k in map) if (map[k]) keep[k] = map[k];
    clipHandles = keep;
    try { await saveHandles(keep); } catch (e) { }
  }
  function handlesWaiting() {
    if (!clipHandles) return 0;
    return clips.filter(function (c) { return !c.file && clipHandles[c.name]; }).length;
  }

  // ask=false on boot (take only what is already granted, silently);
  // ask=true from the button, where a real click lets Chrome prompt.
  async function reconnectFromHandles(ask) {
    if (!clipHandles) return 0;
    var n = 0, refused = 0;
    for (var i = 0; i < clips.length; i++) {
      var c = clips[i];
      if (c.file) continue;
      var h = clipHandles[c.name];
      if (!h || typeof h.queryPermission !== 'function') continue;
      var perm = 'denied';
      try {
        perm = await h.queryPermission({ mode: 'read' });
        if (perm !== 'granted' && ask) perm = await h.requestPermission({ mode: 'read' });
      } catch (e) { continue; }
      if (perm !== 'granted') { refused++; continue; }
      try {
        var f = await h.getFile();
        if (await canRead(f)) { c.file = f; c.missing = false; n++; }
      } catch (e) { }
    }
    if (n) {
      paintClips(); paintReelInfo(); paintList();
      if (clipAt < 0) switchClip(clips.findIndex(function (c) { return !!c.file; }));
      else { lastSig = ''; render(); }
      toast('Reopened ' + n + ' clip' + (n === 1 ? '' : 's') + ' with their marks' +
            (refused ? ' · ' + refused + ' still need permission' : ''));
    } else if (ask) {
      toast('Windows would not reopen those files — pick them again');
    }
    return n;
  }

  // Hand every waiting clip its file out of the folder, by name.
  async function reconnectFromFolder(h) {
    if (!h || typeof h.getFileHandle !== 'function') {
      folderHandle = null; paintClips();
      toast('No folder remembered yet — use Folder… to point at your clips');
      return 0;
    }
    try {
      var perm = await h.queryPermission({ mode: 'read' });
      if (perm !== 'granted') perm = await h.requestPermission({ mode: 'read' });
      if (perm !== 'granted') { toast('Folder not allowed'); return 0; }
    } catch (e) { toast('Could not open that folder — use Folder… to pick it again'); return 0; }
    var n = 0, missing = [];
    for (var i = 0; i < clips.length; i++) {
      var c = clips[i];
      if (c.file) continue;
      try {
        var fh = await h.getFileHandle(c.name);
        c.file = await fh.getFile();
        c.missing = false;
        n++;
      } catch (e) { missing.push(c.name); }
    }
    folderHandle = h;
    paintClips(); paintReelInfo(); paintList();
    if (n && clipAt < 0) switchClip(clips.findIndex(function (c) { return !!c.file; }));
    else if (n) lastSig = '', render();
    toast(n
      ? 'Reconnected ' + n + ' clip' + (n === 1 ? '' : 's') +
        (missing.length ? ' · ' + missing.length + ' not in that folder' : '')
      : 'None of those clips are in that folder');
    return n;
  }
  async function pickFolder() {
    if (!window.showDirectoryPicker) { toast('This browser cannot remember folders — use Pick the files'); return; }
    try {
      var h = await window.showDirectoryPicker({ id: 'filmRoomClips', mode: 'read' });
      await saveFolder(h);
      await reconnectFromFolder(h);
    } catch (e) {
      // Chrome refuses the well-known Windows folders outright - Downloads,
      // Desktop, Documents - saying they "contain system files". A folder
      // INSIDE one is fine, and that refusal looked identical to pressing
      // Cancel, which left you staring at a dialog that told you nothing.
      if (e && e.name === 'AbortError') return;                // really cancelled
      toast('Chrome will not open Downloads or Desktop themselves — make a folder inside one and pick that');
    }
  }
  // On load: if clips are waiting and a folder is remembered, offer one click.
  loadFolder().then(function (h) {
    if (!h) return;
    folderHandle = h; paintClips(); tryAutoReconnect();
  });
  loadHandles().then(function (m) {
    if (!m) return;
    clipHandles = m; paintClips(); tryAutoReconnect();
  });

  // A reload always loses the open FILES: a page is not allowed to hold a
  // handle on your disk across one, or any site you visited could carry on
  // reading it. Nothing here can change that. The FOLDER does survive, and
  // when Chrome still counts it as granted there is nothing to ask — so the
  // clips come back on their own and a reload costs only the wait. The
  // Reconnect button is the fallback for when the grant has lapsed, because
  // re-granting needs a real click. Either way it is one action for every
  // clip, never one per clip.
  //
  // Called from both ends, because the folder comes out of IndexedDB and the
  // clips out of the autosave, and either can land first.
  var autoTried = false;
  async function tryAutoReconnect() {
    if (autoTried) return;
    var h = folderHandle;
    if (!clips.length) return;
    if (!h && !clipHandles) return;
    if (!clips.some(function (c) { return !c.file; })) return;   // nothing waiting
    autoTried = true;
    // Handles first: they cover loose files, which a folder cannot.
    var did = await reconnectFromHandles(false);
    if (did && !clips.some(function (c) { return !c.file; })) return;
    if (!h) return;
    var ok = false;
    try { ok = (await h.queryPermission({ mode: 'read' })) === 'granted'; } catch (e) { ok = false; }
    if (ok) reconnectFromFolder(h);
  }

  // Start the session over: every clip closed, the reel empty, the board
  // clean. One question first, because it cannot be undone.
  function clearAllClips() {
    var cuts = allSegments().length, marks = 0;
    clips.forEach(function (c) { marks += (c.paths || []).length + (c.pieces || []).length; });
    var what = clips.length + ' clip' + (clips.length === 1 ? '' : 's') +
      (cuts ? ', ' + cuts + ' cut' + (cuts === 1 ? '' : 's') : '') +
      (marks ? ' and ' + marks + ' mark' + (marks === 1 ? '' : 's') : '');
    if (!window.confirm('Clear everything?\n\n' + what + ' go. Your video files and anything you have exported are untouched.')) return;
    if (playing) { playing = false; setPlayUI(); }
    disposeVideo();
    clips = []; clipAt = -1; segments = []; reelSeq = null; reelAt = -1;
    breakUntil = 0; reelPreview = false; pendingPick = -1;
    paths = []; pieces = [];
    scenes[currentScene].paths = paths; scenes[currentScene].pieces = pieces;
    selOne(null); updateInspector();
    inMs = 0; outMs = 0;
    paintClips(); paintReelInfo(); paintList(); updateVideoPanel();
    lastSig = ''; render();
    try { localStorage.removeItem(AKEY); } catch (e) { }
    lastSaved = '';
    toast('Cleared — open a video to start');
  }

  // A blank canvas from the File menu, where anyone would look for it —
  // the Clear all button lives at the far end of a strip that scrolls.
  if ($('mFileFresh')) $('mFileFresh').onclick = function () {
    if (!clips.length) { toast('Already a clean board — File ▸ Open video to start'); return; }
    clearAllClips();
  };

  function paintClips() {
    var bar = $('kdClips');
    if (!bar) return;
    var h = '';
    clips.forEach(function (c, i) {
      var n = (c.segments ? c.segments.length : 0);
      h += '<button type="button" draggable="true" class="kd-clip' + (i === clipAt ? ' on' : '') + (c.file ? '' : ' need') +
        '" data-clip="' + i + '" title="' + c.name.replace(/[<>&"]/g, '') +
        (c.file ? (n ? ' — ' + n + ' on the reel' : ' — no segments yet') : ' — file not picked yet: click to pick it') +
        ' · drag to reorder the reel">' +
        '<b>' + (i + 1) + '</b>' + shortName(c.name) +
        (n ? '<i class="kd-clipn">' + n + '</i>' : '') +
        '<i class="kd-clipx" data-close="' + i + '" title="Close this clip">&times;</i></button>';
    });
    h += '<button type="button" class="kd-clipadd" id="kdClipAdd" title="Open another video. Each clip keeps its own marks and segments">&#43; Clip</button>';
    if (clips.length) {
      h += '<button type="button" class="kd-clipadd wipe" id="kdClearClips" title="Close every clip and empty the reel — start the session over">&#10005; Clear all</button>';
    }
    // After a reload every clip is waiting for its file. Picking them one at a
    // time is four trips through the file dialog; this takes them all in one,
    // matching each file to its clip by name.
    var need = clips.filter(function (c) { return !c.file; }).length;
    if (need) {
      // One click when the files themselves are remembered - no folder needed,
      // which is the case when they were dragged in loose.
      var hw = handlesWaiting();
      if (hw) {
        h += '<button type="button" class="kd-clipadd go" id="kdReopen" title="Reopen the ' + hw +
          ' clip' + (hw === 1 ? '' : 's') + ' you had open last time, straight from where they live on disk">' +
          '&#8635; Reopen ' + hw + ' clip' + (hw === 1 ? '' : 's') + '</button>';
      }
      // One click when the folder is already known, which is the usual case.
      if (!hw && folderHandle && window.showDirectoryPicker) {
        h += '<button type="button" class="kd-clipadd go" id="kdReconnect" title="Fetch all ' + need +
          ' waiting clips out of the folder you used last time">&#8635; Reconnect ' + need + ' clip' +
          (need === 1 ? '' : 's') + '</button>';
      }
      h += '<button type="button" class="kd-clipadd need" id="kdPickAll" title="Pick the game files for the ' +
        need + ' clip' + (need === 1 ? '' : 's') + ' waiting. Select them all at once; each one finds its own marks by file name">' +
        '&#9888; ' + need + ' waiting — pick the file' + (need === 1 ? '' : 's') + '</button>';
      if (window.showDirectoryPicker) {
        h += '<button type="button" class="kd-clipadd" id="kdPickFolder" title="Point at the folder your game files live in. Film Room remembers it, so next time one click brings every clip back">&#128193; Folder&hellip;</button>';
      }
    }
    bar.innerHTML = h;
    // the strip takes a row of its own out of the timeline block, so the block
    // grows to pay for it rather than squeezing the timeline
    document.body.classList.toggle('has-clips', clips.length > 0);
    // the strip scrolls sideways now, so keep the clip you are on in view
    var on = bar.querySelector('.kd-clip.on');
    if (on && on.scrollIntoView) {
      try { on.scrollIntoView({ block: 'nearest', inline: 'nearest' }); } catch (e) { }
    }
  }
  function shortName(n) {
    n = String(n).replace(/\.[^.]+$/, '');
    return n.length > 18 ? n.slice(0, 17) + '…' : n;
  }
  // ---------------------------------------------------------
  // Drag a clip along the strip to change the running order. The reel plays
  // clips in strip order, so this IS the order of the exported video.
  // ---------------------------------------------------------
  var dragFrom = -1;
  function clearInsertMarks() {
    [].slice.call($('kdClips').querySelectorAll('.kd-clip')).forEach(function (b) {
      b.classList.remove('kd-insA', 'kd-insB', 'kd-lift');
    });
  }
  // `before` is a slot between clips: 0 is in front of clip 1, clips.length is
  // the far end. Splicing out first shifts everything after it down one.
  function moveClip(from, before) {
    if (from < 0 || from >= clips.length) return;
    var at = before > from ? before - 1 : before;
    if (at === from) return;
    var hereObj = clips[clipAt] || null;     // follow the clip, not its number
    var c = clips.splice(from, 1)[0];
    clips.splice(at, 0, c);
    clipAt = hereObj ? clips.indexOf(hereObj) : -1;
    // the running order changed under it, so any reel in progress is stale
    reelSeq = null; reelAt = -1; breakUntil = 0; reelPreview = false;
    paintClips(); paintReelInfo(); paintList(); autosaveSoon();
    toast(shortName(c.name) + ' is now clip ' + (at + 1));
  }
  $('kdClips').addEventListener('dragstart', function (e) {
    // Pressing the x and moving a pixel used to start a reorder instead of a
    // close, so the clip you meant to drop just shuffled along the strip.
    if (e.target.closest && e.target.closest('.kd-clipx')) { e.preventDefault(); return; }
    var b = e.target.closest ? e.target.closest('.kd-clip') : null;
    if (!b) return;
    dragFrom = +b.dataset.clip;
    b.classList.add('kd-lift');
    try {
      // A private type, so the window's file-drop overlay ignores this drag.
      e.dataTransfer.setData('application/x-kd-clip', String(dragFrom));
      e.dataTransfer.effectAllowed = 'move';
    } catch (x) { }
  });
  $('kdClips').addEventListener('dragover', function (e) {
    if (dragFrom < 0) return;
    var b = e.target.closest ? e.target.closest('.kd-clip') : null;
    if (!b) return;
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'move'; } catch (x) { }
    var r = b.getBoundingClientRect(), after = (e.clientX - r.left) > r.width / 2;
    clearInsertMarks();
    $('kdClips').querySelector('.kd-clip[data-clip="' + dragFrom + '"]').classList.add('kd-lift');
    b.classList.add(after ? 'kd-insA' : 'kd-insB');
  });
  $('kdClips').addEventListener('drop', function (e) {
    if (dragFrom < 0) return;
    var b = e.target.closest ? e.target.closest('.kd-clip') : null;
    if (!b) return;
    e.preventDefault(); e.stopPropagation();
    var r = b.getBoundingClientRect(), after = (e.clientX - r.left) > r.width / 2;
    var onto = +b.dataset.clip, from = dragFrom;
    dragFrom = -1; clearInsertMarks();
    moveClip(from, onto + (after ? 1 : 0));
  });
  $('kdClips').addEventListener('dragend', function () { dragFrom = -1; clearInsertMarks(); });

  $('kdClips').addEventListener('click', function (e) {
    var x = e.target.closest ? e.target.closest('.kd-clipx') : null;
    if (x) { e.stopPropagation(); removeClip(+x.dataset.close); return; }
    if (e.target.closest('#kdClearClips')) { clearAllClips(); return; }
    if (e.target.closest('#kdReopen')) { reconnectFromHandles(true); return; }
    if (e.target.closest('#kdReconnect')) { reconnectFromFolder(folderHandle); return; }
    if (e.target.closest('#kdPickFolder')) { pickFolder(); return; }
    if (e.target.closest('#kdClipAdd') || e.target.closest('#kdPickAll')) { pendingPick = -1; openVideo(); return; }
    var b = e.target.closest ? e.target.closest('.kd-clip') : null;
    if (!b) return;
    var i = +b.dataset.clip;
    if (clips[i] && !clips[i].file) { pendingPick = i; openVideo(); return; }
    switchClip(i);
  });
  var pendingPick = -1;   // a saved clip waiting for its file to be picked again

  function loadVideoFile(file, restore) {
    disposeVideo();
    vidURL = URL.createObjectURL(file);
    vidName = file.name;
    vid = document.createElement('video');
    vid.preload = 'auto';
    vid.playsInline = true;
    vid.loop = !!$('loopChk').checked;
    vid.muted = !!$('vidMute').checked;

    vid.addEventListener('loadedmetadata', function () {
      VW = 200;
      VH = 200 * ((vid.videoHeight / vid.videoWidth) || 0.5625);
      T = Math.max(1000, Math.round(vid.duration * 1000));
      pushUndo();
      rinkConfig = 'video';
      scenes[currentScene].rinkType = 'video';
      currentView = 'frame';
      buildLayoutSeg(); buildViewSeg();
      applyView(viewPresets()[0]);
      tNow = 0; playing = false; setPlayUI();
      lastT = 0;               // force the ruler to rebuild at the new length
      inMs = 0; outMs = T;     // trim spans the whole clip until you drag it in
      // Coming back to a clip already open in this session: its in/out, its
      // playhead and its segments are part of that clip, not of the board.
      if (restore) {
        restore.T = T; restore.VW = VW; restore.VH = VH; restore.missing = false;
        if (restore.outMs > 0) {
          inMs = clamp(restore.inMs, 0, T);
          outMs = clamp(restore.outMs, inMs + 100, T);
        }
        tNow = clamp(restore.tNow || 0, 0, T);
        segments = restore.segments;
      }
      // On footage, a mark IS a teaching point: stop the clip, hold it, carry
      // on. Defaulting to "plays on" for the rest of the clip meant every mark
      // had to be reset by hand, and a missed one just smeared across the play.
      // The reel is kept or cleared by the keep-or-clear prompt, not here —
      // but a segment past the end of THIS clip cannot be played, so drop it.
      segments = segments.filter(function (s) { return s.out <= T + 50; });
      if (restore) restore.segments = segments;
      // A clip opened any other way (the first one, or File ▸ Open video) joins
      // the strip too, so there is one list and one rule for all of them.
      if (!restore) {
        var c0 = clipByName(vidName);
        if (!c0) { c0 = { id: clipUid++, name: vidName, file: file, segments: segments }; clips.push(c0); }
        c0.file = file; c0.missing = false; c0.T = T; c0.VW = VW; c0.VH = VH;
        c0.paths = paths; c0.pieces = pieces; c0.segments = segments;
        c0.inMs = inMs; c0.outMs = outMs; c0.tNow = tNow;
        clipAt = clips.indexOf(c0);
      }
      reelAt = -1; breakUntil = 0; reelPreview = false; paintReelInfo(); paintClips();
      autosaveSoon();
      setFreezeMode(true, false); setHold(3000);
      // One frame at a time is right for landing on a tip-in and hopeless for
      // crossing a half-hour game. Start at 2s on a clip; Shift+arrow is still
      // a single frame whenever the exact moment matters.
      setStep(2000);
      syncScrub(); updateVideoPanel(); render();
      toast('Loaded ' + vidName + ' — ' + fmtT(T) + ' · marks pause the clip 3s');
    }, { once: true });

    vid.addEventListener('error', function () {
      var n = shortName(vidName);
      // Say which of the three it is. "Try MP4 (H.264)" on a file that already
      // IS H.264 sends you off rewrapping a clip that was never the problem;
      // the usual cause is the file going out from under us, not its format.
      var c = (vid.error && vid.error.code) || 0;
      var why = c === 4 ? n + ' is a format this browser will not play — MP4 (H.264) and WebM always work'
              : c === 3 ? n + ' is damaged part-way in — the download may have been cut short'
              : c === 2 ? 'Lost hold of ' + n + ' — if it is in OneDrive or on a drive that slept, open it once in Explorer and drop it again'
              :           'Could not read ' + n;
      disposeVideo(); updateVideoPanel(); render();
      toast(why);
    }, { once: true });

    vid.src = vidURL;
    updateVideoPanel();
  }

  // Click the picture to start or stop it, the way any player behaves. Only
  // with Select, and only on a click that neither drew nor picked anything —
  // with a drawing tool a click is a mark, and on a mark it is a selection.
  // A click that clears a selection counts as the clear; the next one plays.
  var clickStart = null;
  cv.addEventListener('pointerdown', function (e) {
    // capture phase: read the selection and the clock before app.js touches them
    clickStart = { x: e.clientX, y: e.clientY, had: selSet.length,
                   at: performance.now(), wasPlaying: playing };
    // app.js stops the clock on any press on the ice so you can edit, but it
    // never pauses the video element — so the clip kept rolling underneath a
    // stopped playhead. Keep the two together.
    if (playing && vid) { try { vid.pause(); } catch (err) { } }
  }, true);
  cv.addEventListener('pointerup', function (e) {
    var c = clickStart; clickStart = null;
    if (!c || e.button || !vid || rinkConfig !== 'video') return;
    if (tool !== 'select') return;
    if (Math.hypot(e.clientX - c.x, e.clientY - c.y) > 5) return;  // a drag
    if (performance.now() - c.at > 500) return;                    // a press
    if (selSet.length || c.had) return;                            // picked or cleared
    // Pressing already stopped it, so a click while playing IS the pause.
    // Only a click on a stopped clip has anything left to do.
    if (!c.wasPlaying) togglePlay();
  });

  function disposeVideo() {
    if (vid) {
      try { vid.pause(); } catch (e) { }
      vid.removeAttribute('src');
      try { vid.load(); } catch (e) { }
    }
    if (vidURL) { URL.revokeObjectURL(vidURL); vidURL = null; }
    vid = null; vidName = '';
    seenFrame = false; lastCache = 0;   // or the old clip's last frame lingers
  }

  function removeVideo() {
    if (!vid && rinkConfig !== 'video') { toast('No clip loaded'); return; }
    disposeVideo();
    if (rinkConfig === 'video') {
      pushUndo();
      rinkConfig = 'full';
      scenes[currentScene].rinkType = 'full';
      currentView = defaultView();
      buildLayoutSeg(); buildViewSeg();
      applyView(viewPresets()[0]);
    }
    T = 5000; $('speed').value = 9;
    tNow = 0; playing = false; setPlayUI();
    lastT = 0; inMs = 0; outMs = T;
    syncScrub(); updateVideoPanel(); render();
    toast('Clip removed');
  }

  // Drawings are tied to timestamps, not to a file — so opening a different
  // game used to drop the last clip's marks onto the new one at the same
  // times. Ask first. "Keep" is there for reopening the same clip.
  var pendingClip = null;
  function drawingCount() {
    return paths.length + pieces.filter(function (p) { return p.delay != null; }).length;
  }
  var pendingClipIdx = -1;
  function openClipAsked(idx) {
    var c = clips[idx];
    if (!c || !c.file) return;
    pendingClipIdx = idx;
    // Marks and segments left on the board by an older session are tied to
    // times, so they only make sense on the same footage: carry them onto this
    // clip, or start it clean. A clip's own marks never come into this.
    var n = drawingCount(), s = segments.length;
    if (!n && !s) { switchClip(idx); return; }
    var what = [];
    if (n) what.push('<b>' + n + (n === 1 ? ' drawing' : ' drawings') + '</b>');
    if (s) what.push('<b>' + s + (s === 1 ? ' reel segment' : ' reel segments') + '</b>');
    $('keepMsg').innerHTML = 'You have ' + what.join(' and ') + ' on the board from before. ' +
      'They are tied to times in the clip, so kept ones land on <b>' +
      c.name.replace(/[<>&]/g, '') + '</b> at the same timestamps.' +
      '<br><br>Keep them if this is the same clip they were drawn on.';
    $('keepClear').textContent = s && n ? 'Clear all' : (s ? 'Clear reel' : 'Clear drawings');
    $('keepModal').classList.add('show');
  }
  function closeKeep() { $('keepModal').classList.remove('show'); }
  $('keepCancel').onclick = function () { closeKeep(); pendingClipIdx = -1; };
  $('keepKeep').onclick = function () {
    var i = pendingClipIdx; closeKeep(); pendingClipIdx = -1;
    var c = clips[i];
    if (!c) return;
    // the board's marks become that clip's marks
    c.paths = paths; c.pieces = pieces; c.segments = segments;
    switchClip(i);
  };
  $('keepClear').onclick = function () {
    var i = pendingClipIdx; closeKeep(); pendingClipIdx = -1;
    pushUndo();
    paths = []; pieces = [];
    scenes[currentScene].paths = paths; scenes[currentScene].pieces = pieces;
    segments = []; reelAt = -1; breakUntil = 0; reelPreview = false; paintReelInfo();
    selOne(null); updateInspector(); lastSig = '';
    if (clips[i]) { clips[i].paths = []; clips[i].pieces = []; clips[i].segments = []; switchClip(i); }
    toast('Cleared — starting fresh on the new clip');
  };

  $('vidFile').addEventListener('change', function (e) {
    var fs = [].slice.call(e.target.files || []);
    e.target.value = '';
    try { e.target.blur(); } catch (x) { }   // or the picker keeps the keys
    if (!fs.length) return;
    // A saved clip waiting for its file: this pick belongs to that row.
    if (pendingPick >= 0 && clips[pendingPick]) {
      var c = clips[pendingPick], want = pendingPick; pendingPick = -1;
      if (fs[0].name !== c.name &&
          !window.confirm('That clip was ' + c.name + '. Use ' + fs[0].name + ' instead?\n\n' +
                          'Its marks are timestamps, so they only land right on the same footage.')) return;
      c.file = fs[0]; c.missing = false;
      switchClip(want);
      return;
    }
    pendingPick = -1;
    var wasEmpty = !clips.length, first = clips.length;
    fs.forEach(function (f) { addClip(f, true); });
    autosaveSoon();
    if (fs.length > 1) toast('Added ' + fs.length + ' clips');
    // Marks on the board from before any clip existed (an older session) are
    // still the keep-or-clear question. Otherwise each clip owns its own marks
    // and there is nothing to ask.
    if (wasEmpty && (drawingCount() || segments.length)) { openClipAsked(first); return; }
    if (!vid && clips[first]) switchClip(first);
  });
  // ---------------------------------------------------------
  // Drag and drop. Twenty-five clips out of a folder was twenty-five trips
  // through the file dialog; dropping the folder is one.
  //
  // A dropped FOLDER is also kept as the reconnect folder, so after a reload
  // one click fetches every clip back. Loose files cannot do that — the
  // browser hands over a folder handle only for a folder — so that drop says
  // so rather than leaving a Reconnect button that would come up empty.
  // ---------------------------------------------------------
  var VID_RE = /\.(mp4|m4v|mov|webm|mkv|avi|m2ts|mts|ogv)$/i;
  function isVideoFile(f) { return !!f && (VID_RE.test(f.name) || /^video\//.test(f.type || '')); }

  function intakeClips(files, note) {
    files = files.filter(isVideoFile)
                 .sort(function (a, b) { return a.name.localeCompare(b.name, undefined, { numeric: true }); });
    if (!files.length) { toast('No video files in that drop'); return; }
    var wasEmpty = !clips.length, first = clips.length, fresh = 0, refilled = 0;
    files.forEach(function (f) {
      var have = clipByName(f.name);
      if (!have) fresh++;
      else if (!have.file) refilled++;       // a row that was waiting for its file
      addClip(f, true, true);
    });
    paintClips(); paintReelInfo(); paintList(); autosaveSoon();
    var said = [];
    if (fresh) said.push(fresh + ' clip' + (fresh === 1 ? '' : 's') + ' added');
    if (refilled) said.push(refilled + ' reconnected');
    if (!said.length) said.push('Those clips were already open');
    toast(said.join(' · ') + (note ? ' · ' + note : ''));
    // Marks on the board from before any clip existed are still the
    // keep-or-clear question; otherwise every clip owns its own marks.
    if (wasEmpty && (drawingCount() || segments.length)) { openClipAsked(first); return; }
    if (!vid) {
      var go = clips[first] && clips[first].file ? first
             : clips.findIndex(function (c) { return !!c.file; });
      if (go >= 0) switchClip(go);
    }
  }

  // One level down as well: a folder of folders is how a game often arrives.
  async function filesInFolder(dir, out, depth) {
    out = out || []; depth = depth || 0;
    for await (var ent of dir.values()) {
      if (ent.kind === 'file') {
        try { var f = await ent.getFile(); if (isVideoFile(f)) out.push(f); } catch (x) { }
      } else if (ent.kind === 'directory' && depth < 1) {
        try { await filesInFolder(ent, out, depth + 1); } catch (x) { }
      }
    }
    return out;
  }

  // Verify the bytes are really there, swapping in the drag's own copy when
  // they are not. Returns only the files that can actually be read.
  var lostReported = false;
  async function readableOnly(files, plain) {
    var ok = [], lost = [];
    lostReported = false;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (await canRead(f)) { ok.push(f); continue; }
      var alt = null;
      for (var j = 0; j < (plain || []).length; j++) {
        if (plain[j].name === f.name) { alt = plain[j]; break; }
      }
      if (alt && await canRead(alt)) ok.push(alt);
      else lost.push(f.name);
    }
    if (lost.length) {
      lostReported = true;
      toast(lost.length === 1
        ? 'Could not read ' + shortName(lost[0]) + ' — if it lives in OneDrive, open it once in Explorer so Windows downloads it'
        : lost.length + ' files would not open — if they live in OneDrive, open them once in Explorer first');
    }
    return ok;
  }
  async function canRead(f) {
    try { await f.slice(0, 1).arrayBuffer(); return true; } catch (x) { return false; }
  }

  async function takeDrop(jobs, plain) {
    var files = [], folder = null, loose = 0, grabbed = {};
    var handles = [];
    try { handles = await Promise.all(jobs); } catch (x) { handles = []; }
    for (var i = 0; i < handles.length; i++) {
      var h = handles[i];
      if (!h) continue;
      if (h.kind === 'directory') {
        folder = folder || h;
        try { await filesInFolder(h, files); } catch (x) { }
      } else {
        try {
          var f = await h.getFile();
          if (isVideoFile(f)) { files.push(f); loose++; grabbed[f.name] = h; }
        } catch (x) { }
      }
    }
    if (!files.length) {                       // older browser, or handles refused
      files = plain.filter(isVideoFile); loose = files.length;
    }
    // A handle can hand back a File whose BYTES still will not come: a
    // OneDrive file that is online-only, one that moved since the drag, one
    // the scanner has locked. Nothing fails until the video element tries to
    // decode it, and then the only clue is "could not read" on a file that is
    // perfectly good. Touch one byte of each now, and where that fails take
    // the plain copy the drag carries alongside the handle.
    files = await readableOnly(files, plain);
    // readableOnly has already named the files and said what to do about
    // them; a vaguer line after it would only paint over the useful one.
    if (!files.length) {
      if (!lostReported) toast('Windows would not hand those files over — see File ▸ Open video');
      return;
    }
    if (!files.length) { toast('Nothing to open there — drop video files or a folder of them'); return; }
    var note = '';
    if (folder) {
      folderHandle = folder;
      try { await saveFolder(folder); } catch (x) { }
      note = 'folder remembered, so Reconnect works after a reload';
    } else if (loose) {
      note = 'remembered, so a reload brings them back';
    }
    if (loose) await rememberHandles(grabbed);
    intakeClips(files, note);
  }

  function dragHasFiles(e) {
    var t = e.dataTransfer && e.dataTransfer.types;
    if (!t) return false;
    for (var i = 0; i < t.length; i++) if (t[i] === 'Files') return true;
    return false;
  }
  var dragDepth = 0;
  function dropHint(on) {
    if (!on) dragDepth = 0;
    document.body.classList.toggle('kd-dropping', !!on);
  }
  window.addEventListener('dragenter', function (e) {
    if (!dragHasFiles(e)) return;
    e.preventDefault(); dragDepth++; dropHint(true);
  });
  window.addEventListener('dragover', function (e) {
    if (!dragHasFiles(e)) return;
    // Without this Chrome leaves Film Room and just plays the dropped file.
    e.preventDefault();
    try { e.dataTransfer.dropEffect = 'copy'; } catch (x) { }
  });
  window.addEventListener('dragleave', function (e) {
    if (!dragHasFiles(e)) return;
    if (--dragDepth <= 0) dropHint(false);
  });
  window.addEventListener('drop', function (e) {
    if (!dragHasFiles(e)) return;
    e.preventDefault(); dropHint(false);
    if (exporting) { toast('Finish the export first'); return; }
    var dt = e.dataTransfer; if (!dt) return;
    // The DataTransfer dies the moment this handler yields, so ask for
    // everything NOW and sort out the answers afterwards.
    var jobs = [];
    [].slice.call(dt.items || []).forEach(function (it) {
      if (it.kind === 'file' && it.getAsFileSystemHandle) jobs.push(it.getAsFileSystemHandle());
    });
    takeDrop(jobs, [].slice.call(dt.files || []));
  });

  $('vidOpen').onclick = openVideo;
  $('vidRemove').onclick = removeVideo;
  $('vidMute').addEventListener('change', function () { if (vid) vid.muted = this.checked; });
  relay('mFileVideo', 'vidOpen');
  relay('mFileVideoOff', 'vidRemove');

  // Picking "Video clip" in the Surface list with nothing loaded opens the picker.
  // The engine's own onchange has already run by the time this fires.
  $('rinkSel').addEventListener('change', function () {
    if (this.value === 'video' && !vid) openVideo();
    updateVideoPanel();
  });

  function updateVideoPanel() {
    var loaded = !!(vid && vid.duration);
    $('vidName').textContent = loaded ? vidName : (vid ? 'Loading…' : 'No clip loaded');
    $('vidMeta').textContent = loaded
      ? vid.videoWidth + '×' + vid.videoHeight + ' · ' + fmtT(T)
      : 'MP4 (H.264) or WebM';
    $('vidRemove').disabled = !vid;
    $('vidMute').checked = vid ? !!vid.muted : false;
    // While a clip is loaded the timeline length IS the clip length, and
    // Stagger only means something for pieces travelling on a drill board.
    // Taking both out of the way also buys back the width the transport needs
    // for Step, Zoom, Set in/out, Image and Export on a 1280 screen.
    $('kdSpeedWrap').style.display = loaded ? 'none' : '';
    $('staggerBtn').style.display = loaded ? 'none' : '';
    var sp = $('speed');
    sp.disabled = loaded;
    sp.parentNode.title = loaded ? 'Length is set by the video clip' : '';
  }

  // ---------------------------------------------------------
  // 6c. In / out trim + clip export
  //
  // Drag the two handles to pick the window you want (5s, 25s, whatever),
  // then Export records the canvas from in to out with the marks burned in.
  // Audio is pulled off the clip when the browser allows it.
  // ---------------------------------------------------------
  var inMs = 0, outMs = 0;      // outMs 0 == "not set yet", filled from T
  var exporting = false;
  // The live MediaRecorder, held where the button can reach it. Without this the
  // only reference lived inside exportClip(), so once a capture started there was
  // nothing in scope that could stop it.
  var activeRec = null;
  var shadeL = $('kdShadeL'), shadeR = $('kdShadeR'), hIn = $('kdIn'), hOut = $('kdOut');

  function trimSpan() { return Math.max(0, outMs - inMs); }

  function clampTrim() {
    if (!outMs || outMs > T) outMs = T;
    if (inMs > T - 200) inMs = Math.max(0, T - 200);
    if (outMs <= inMs + 200) outMs = Math.min(T, inMs + 200);
  }

  function layoutTrim() {
    clampTrim();
    var W = contentW(), h = 22 + rows.length * ROW;
    var a = (inMs / T) * W, b = (outMs / T) * W;
    shadeL.style.left = '0px'; shadeL.style.width = a.toFixed(1) + 'px'; shadeL.style.height = h + 'px';
    shadeR.style.left = b.toFixed(1) + 'px'; shadeR.style.width = Math.max(0, W - b).toFixed(1) + 'px';
    shadeR.style.height = h + 'px';
    hIn.style.left = a.toFixed(1) + 'px'; hIn.style.height = h + 'px';
    hOut.style.left = b.toFixed(1) + 'px'; hOut.style.height = h + 'px';
    $('kdSelInfo').textContent = 'Clip ' + fmtT(trimSpan());
  }

  function trimDrag(handle, which) {
    handle.addEventListener('pointerdown', function (e) {
      e.stopPropagation(); e.preventDefault();
      // capture is a nicety, not a requirement — listen on window so the drag
      // survives the pointer leaving the handle either way
      try { handle.setPointerCapture(e.pointerId); } catch (err) { }
      var move = function (ev) {
        var ms = eventMs(ev);
        if (which === 'in') inMs = clamp(ms, 0, outMs - 200);
        else outMs = clamp(ms, inMs + 200, T);
        layoutTrim();
        // rebuild so the "N marks · … out" readout tracks the drag; without a
        // render it sat on the old numbers until something else redrew
        render();
      };
      var up = function () {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        trimChanged();           // the fence moved: reel length and clip list follow
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }
  trimDrag(hIn, 'in');
  trimDrag(hOut, 'out');

  $('kdSelAll').onclick = function () { inMs = 0; outMs = T; layoutTrim(); };

  // Playback respects the trim window: start at `in`, stop (or loop) at `out`.
  // Points behind the playhead are spent; only the ones still ahead may fire.
  // Re-arming everything on Play meant a moment drawn at 0:05 fired the instant
  // you pressed play at 0:25 and dragged the clip back to it.
  function spendHoldsBefore(ms) {
    timedMarks().forEach(function (p) {
      if (p.freeze && (p.delay || 0) < ms - 1 && holdDone.indexOf(p.id) < 0) holdDone.push(p.id);
    });
  }

  var _togglePlay2 = togglePlay;
  togglePlay = function () {
    if (!playing) {
      // Space and a click play the FILM, from wherever the playhead is. Only
      // with Loop on does Play mean "go round the in/out window" — that was
      // the old single-clip behaviour, and applied to everything it yanked
      // you back to the in-point whenever you pressed play outside it.
      if (loop && (tNow < inMs || tNow >= outMs - 30)) { tNow = inMs; syncScrub(); }
      holdNow = null; _holdIds = null; holdDone = [];
      spendHoldsBefore(tNow);
    }
    _togglePlay2();
  };
  $('playBtn').onclick = togglePlay;

  // --- freeze holds ----------------------------------------------------
  // A freeze mark stops the clip on its frame for `dur` of REAL time, then
  // lets it run on without the mark. The video clock stands still during the
  // hold while wall-clock advances, so the two can't share a timer.
  var holdNow = null;      // {ids, at, endsAt}
  var holdDone = [];       // ids already held this pass, so it fires once
  var HOLD_GROUP = 150;    // marks this close together are one teaching point

  function resetHolds() {
    if (holdNow && vid && playing) { try { vid.play(); } catch (e) { } }
    holdNow = null; _holdIds = null; holdDone = [];
  }

  function checkFreeze() {
    // Mid-swap the marks belong to the incoming clip and the clock does not:
    // while the card is up, advanceReel deliberately parks tNow at the END of
    // the clip just finished. Judged against that, every mark on the incoming
    // clip looks long past and gets struck off as already shown — which is
    // why every clip after the first exported with no drawings on it.
    // reelSwitching stays true until the new clip's seek has landed, so it is
    // the one that covers the whole gap.
    if (clipLoading || reelSwitching) return;
    if (!playing) { if (holdNow) { holdNow = null; _holdIds = null; } return; }
    if (holdNow) {
      if (performance.now() >= holdNow.endsAt) {
        holdNow.ids.forEach(function (id) { holdDone.push(id); });
        holdNow = null; _holdIds = null;
        if (vid) vid.play().catch(function () { });
      } else {
        tNow = holdNow.at;               // clock stands still
        return;
      }
    }
    // Everything drawn at the same moment is ONE teaching point, so it holds
    // as one: three lines on the same play stop the clip once and all three
    // are on screen for it. Holding a single path meant they queued up — three
    // separate pauses, one line each.
    var first = null;
    var pool = timedMarks();          // shapes and labels alike
    for (var i = 0; i < pool.length; i++) {
      var p = pool[i];
      if (!p.freeze || p.hidden || isMotion(p)) continue;
      if (holdDone.indexOf(p.id) >= 0) continue;
      var d = p.delay || 0;
      // A pause fires as the playhead reaches it, never from far behind: one
      // left armed minutes back yanked the clip there on the next frame.
      if (tNow - d > 1500) { if (tNow >= d) holdDone.push(p.id); continue; }
      if (tNow >= d && (first === null || d < first)) first = d;
    }
    if (first === null) return;
    var ids = [], span = 0;
    pool.forEach(function (q) {
      if (!q.freeze || q.hidden || isMotion(q)) return;
      if (holdDone.indexOf(q.id) >= 0) return;
      if (Math.abs((q.delay || 0) - first) <= HOLD_GROUP) {
        ids.push(q.id);
        span = Math.max(span, q.dur || 2000);   // the longest one sets the pause
      }
    });
    holdNow = { ids: ids, at: first, endsAt: performance.now() + span };
    _holdIds = ids;
    tNow = first;
    if (vid) {
      vid.pause();
      // Land on the exact frame the mark was drawn on. The check runs once a
      // frame, so the clip is always a little past the instant by the time it
      // fires — and if the tab ever hitches it can be a long way past. Without
      // this the held frame is not the frame the coach drew on, and the clip
      // then replays the gap when it resumes.
      try { if (Math.abs(vid.currentTime - first / 1000) > 0.03) vid.currentTime = first / 1000; } catch (e) { }
    }
  }

  // ---------------------------------------------------------
  // The reel: several segments cut from one long game clip, played and
  // exported back to back with a crest card between them. Two plays five
  // minutes apart look like a jump cut otherwise — the card says "new clip".
  // ---------------------------------------------------------
  var segments = [];          // [{in, out}] in the order they play
  var breakMs = 3000;
  var reelAt = -1;            // which segment is running; -1 = not on the reel
  var breakUntil = 0;         // wall-clock end of the card, 0 = not showing one
  var lastNudge = 0;          // throttles the resume retry
  var cardAt = 0;             // where the clock waits while the card is up
  // The reel runs across every clip in the session, in strip order and then in
  // time order inside each clip. A clip whose file has not been picked again
  // is skipped: its segments cannot be played or written.
  // The yellow in/out handles are a fence, not a suggestion: nothing outside
  // them is recorded. A cut keeps the times it was made with, so pulling the
  // yellow line in afterwards used to change nothing and the export ran on
  // past it. Now the fence is applied when the reel is built, so moving the
  // line takes effect straight away and moving it back out restores the cut
  // — the cut itself is never rewritten.
  // The in/out window is the TOOL you cut with, not a filter over the cuts you
  // already made. It used to fence them: every segment of a clip was clipped
  // to wherever the yellow handles happened to be sitting. Since the handles
  // end up around the LAST cut you took - set in, set out, Add to reel, and
  // the window stays there - every earlier cut on that clip fell outside it
  // and was thrown out of the reel. Eight cuts on a clip, one in the export,
  // and the badge on the tab still said 8 because the badge counts what you
  // cut while the reel counted what survived the fence. A cut is a cut now:
  // in/out only decides the export when there are no cuts at all.
  function reelList() {
    var out = [];
    if (!clips.length) {
      segments.forEach(function (s) {
        if (s.off) return;
        out.push({ ci: -1, seg: s });
      });
      return out;
    }
    clips.forEach(function (c, ci) {
      if (!c.file) return;
      var segs = (ci === clipAt ? segments : c.segments) || [];
      segs.slice().sort(function (a, b) { return a.in - b.in; }).forEach(function (s) {
        if (s.off) return;                // unticked in the clip list: not in this export
        out.push({ ci: ci, seg: s, name: c.name });
      });
    });
    return out;
  }
  // ---------------------------------------------------------
  // The clip list: every cut in the session, in the order the reel plays them,
  // with its times and its caption — and a tick that says whether it goes in
  // the next export. Untick three of eight and Export writes the other five.
  // ---------------------------------------------------------
  function allSegments() {          // every cut, ticked or not
    var out = [];
    if (!clips.length) {
      segments.forEach(function (s, i) { out.push({ ci: -1, si: i, seg: s, name: vidName || 'clip' }); });
      return out;
    }
    clips.forEach(function (c, ci) {
      var segs = (ci === clipAt ? segments : c.segments) || [];
      segs.forEach(function (s, si) { out.push({ ci: ci, si: si, seg: s, name: c.name, noFile: !c.file }); });
    });
    return out;
  }
  function paintList() {
    var el = $('kdList');
    if (!el) return;
    var rows = allSegments(), on = 0, total = 0, waiting = 0;
    // Narrow panel, so the clip is a number with its name on hover and the
    // caption — the part worth reading — gets what is left.
    var h = '<tr><th></th><th>#</th><th>Clip</th><th>In</th><th>Len</th><th>Caption</th></tr>';
    rows.forEach(function (e, i) {
      var s = e.seg, use = s.off !== true;
      var fz = s, len = s.out - s.in, cut = false;
      if (use) { on++; total += Math.max(0, len); }
      if (e.noFile) waiting++;
      h += '<tr class="' + (use ? '' : 'off') + (e.noFile ? ' needfile' : '') +
        (e.ci === clipAt ? ' here' : '') + '" data-row="' + i + '">' +
        '<td><input type="checkbox" data-tick="' + i + '"' + (s.off ? '' : ' checked') +
        (e.noFile ? ' title="Ticked, but this clip is still waiting for its file"' : '') + '></td>' +
        '<td>' + (i + 1) + '</td>' +
        '<td class="nm" title="' + String(e.name).replace(/[<>&"]/g, '') +
        (e.noFile ? ' — waiting for its file; click to pick it' : '') + '">' +
        (e.ci >= 0 ? 'C' + (e.ci + 1) : '–') + '</td>' +
        '<td title="' + fmtT(s.in) + ' to ' + fmtT(s.out) + '">' + fmtT(fz ? fz.in : s.in) + '</td>' +
        '<td' + (cut ? ' class="fenced" title="' + (len
            ? 'The yellow line shortens this cut: it was ' + fmtT(s.out - s.in) + ', the export writes ' + fmtT(len)
            : 'The yellow line excludes this cut — nothing of it is exported') + '"' : '') + '>' +
        (len ? fmtT(len) : '—') + (cut ? ' <b>✂</b>' : '') + '</td>' +
        '<td class="cap" data-cap="' + i + '" title="' + (s.label ? String(s.label).replace(/[<>&"]/g, '') : 'Click to name this cut') + '">' +
        (s.label ? String(s.label).replace(/[<>&]/g, '') : '<i>add…</i>') + '</td></tr>';
    });
    el.innerHTML = h;
    $('kdListSum').textContent = rows.length
      ? on + ' of ' + rows.length + ' ticked · ' + fmtT(total + Math.max(0, on - 1) * breakMs) + ' of video' +
        (waiting ? ' · ' + waiting + ' waiting for a file' : '')
      : 'No cuts yet';
  }
  function listRow(i) { return allSegments()[i]; }

  // Play ONE cut, start to finish, and stop. Deciding whether a cut is worth
  // keeping means watching it, not parking the playhead on its first frame.
  // It runs through the reel engine with a one-entry running order, so the
  // clip swap, the pauses and the end are all handled the way they already are.
  function playCut(e, n) {
    if (playing) { playing = false; setPlayUI(); if (vid) vid.pause(); }
    reelSeq = [{ ci: e.ci, seg: e.seg, name: e.name }];
    reelAt = -1; breakUntil = 0; reelSwitching = false; reelPreview = true;
    resetHolds();
    if (e.ci >= 0 && e.ci !== clipAt) {
      // load it through the reel's own loader, which says when the clip has
      // landed on the frame — a timer guessed, and usually guessed too early.
      // reelPreview goes on after the load, so the picture takes this clip's
      // own shape rather than keeping the last one's.
      reelPreview = false;
      reelLoadClip(e.ci, e.seg.in, function (ok) {
        if (!ok) { toast('Could not open ' + e.name); return; }
        reelPreview = true;
        if (!playing) togglePlay();
        paintList();
      });
    } else {
      tNow = clamp(e.seg.in, 0, T); syncScrub();
      togglePlay();
    }
    paintList();
    toast('Cut ' + n + (e.seg.label ? ' — ' + e.seg.label : '') + ' · ' + fmtT(e.seg.out - e.seg.in));
  }
  $('kdList').addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-tick]') : null;
    if (t) {
      var r = listRow(+t.dataset.tick);
      if (r) { if (t.checked) delete r.seg.off; else r.seg.off = true; paintList(); paintReelInfo(); lastSig = ''; render(); autosaveSoon(); }
      return;
    }
    // The clip badge is the one place that asks for a file, and only when the
    // clip has none.
    var nm = e.target.closest ? e.target.closest('td.nm') : null;
    if (nm) {
      var rn = listRow(+nm.parentNode.dataset.row);
      if (rn && rn.ci >= 0) {
        if (!clips[rn.ci].file) { pendingPick = rn.ci; toast('Pick the file for ' + rn.name); openVideo(); }
        else switchClip(rn.ci);
      }
      return;
    }
    var cap = e.target.closest ? e.target.closest('[data-cap]') : null;
    if (cap) {
      var rc = listRow(+cap.dataset.cap);
      if (!rc) return;
      var v = window.prompt('Caption for this cut (shows top right while it plays):', rc.seg.label || '');
      if (v === null) return;
      v = v.trim(); if (v) rc.seg.label = v; else delete rc.seg.label;
      paintList(); lastSig = ''; render(); autosaveSoon();
      return;
    }
    var row = e.target.closest ? e.target.closest('[data-row]') : null;
    if (!row) return;
    var rr = listRow(+row.dataset.row);
    if (!rr) return;
    // A cut whose clip has no file loaded cannot be played. Say so and stop —
    // opening the file picker on a plain row click put a Windows dialog in
    // front of someone who only wanted to watch a cut.
    if (rr.noFile) {
      toast(rr.name + ' is not loaded. Click its C' + (rr.ci + 1) + ' here, or its tab below, to pick the file');
      return;
    }
    playCut(rr, +row.dataset.row + 1);
  });
  $('kdListAll').onclick = function () {
    allSegments().forEach(function (e) { delete e.seg.off; });
    paintList(); paintReelInfo(); autosaveSoon();
  };
  $('kdListNone').onclick = function () {
    allSegments().forEach(function (e) { e.seg.off = true; });
    paintList(); paintReelInfo(); autosaveSoon();
  };
  $('kdListCopy').onclick = function () {
    var out = ['#\tClip\tIn\tOut\tLength\tCaption\tIn export'];
    allSegments().forEach(function (e, i) {
      out.push([i + 1, e.name, fmtT(e.seg.in), fmtT(e.seg.out), fmtT(e.seg.out - e.seg.in),
                e.seg.label || '', (e.seg.off || e.noFile) ? 'no' : 'yes'].join('\t'));
    });
    var txt = out.join('\n');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () { toast('Table copied — paste it into Excel'); },
        function () { toast('Could not copy'); });
    } else toast('Could not copy');
  };

  function reelClipCount() {
    var seen = {};
    reelList().forEach(function (e) { seen[e.ci] = 1; });
    return Object.keys(seen).length;
  }
  function onReel() { return reelList().length > 0; }
  // Building a reel and watching one are different jobs. Having segments must
  // not take over ordinary playback: finding where the next play ends means
  // watching forward from the playhead, and a reel that grabbed every Play
  // and jumped back to segment 1 made the second cut impossible to finish.
  // The reel drives playback only when asked (Play reel) or when exporting.
  var reelPreview = false;
  var reelSeq = null;        // the running order, fixed while a reel plays
  var reelClock = null;      // last clock reading taken from the clip itself
  var reelSwitching = false; // a clip is loading behind the card
  // True from the moment a clip's marks go live until its file is ready and
  // the clock has been moved to match. See reelLoadClip for what went wrong
  // without it.
  var clipLoading = false;
  // A single cut played from the clip list has its own one-entry running
  // order, so it counts as a reel even when nothing is ticked.
  function reelActive() {
    return (reelPreview || exporting) && (onReel() || !!(reelSeq && reelSeq.length));
  }
  function reelTotal() {
    var list = reelList(), t = 0;
    list.forEach(function (e) { t += Math.max(0, e.seg.out - e.seg.in); });
    return t + Math.max(0, list.length - 1) * breakMs;
  }
  function paintReelInfo() {
    var n = reelList().length, cn = reelClipCount();
    // Say when cuts are being left out, or this count and the clip list's own
    // count disagree with nothing to explain the gap.
    var waiting = allSegments().filter(function (e) { return e.noFile && !e.seg.off; }).length;
    $('kdReelInfo').textContent = n
      ? n + (n === 1 ? ' segment' : ' segments') +
        (cn > 1 ? ' from ' + cn + ' clips' : '') + ' → one video, ' + fmtT(reelTotal()) +
        (waiting ? ' · ' + waiting + ' more need their file' : '')
      : (waiting ? waiting + ' cuts waiting for their files — click a clip to pick one'
                 : 'reel empty — Export uses in/out');
    $('kdClearSegs').disabled = !segments.length;
    $('kdPlayReel').disabled = !n;
    paintClips();
    paintList();
  }
  function addSegment() {
    if (!vid) { toast('Open a clip first'); return; }
    if (outMs - inMs < 300) { toast('Set in and out around a play first'); return; }
    // The same window twice is added, not refused — Josh decides. Showing a
    // play twice can be on purpose; the toast flags it and the × on the bar
    // takes it off.
    var a = Math.round(inMs), b = Math.round(outMs), dup = -1;
    for (var k = 0; k < segments.length; k++) {
      if (Math.abs(segments[k].in - a) < 150 && Math.abs(segments[k].out - b) < 150) { dup = k; break; }
    }
    segments.push({ in: a, out: b });
    segments.sort(function (a, b) { return a.in - b.in; });
    paintReelInfo(); lastSig = ''; render();
    toast(dup >= 0
      ? 'Added again — same play as segment ' + (dup + 1) + '. Click its × to take one off'
      : 'Segment ' + segments.length + ' added — ' + fmtT(outMs - inMs));
    autosaveSoon();
  }
  // One segment off the reel. Clear reel was the only way to take anything
  // off, so a play added twice by mistake meant rebuilding the whole reel.
  function removeSegment(i) {
    var s = segments[i];
    if (!s) return;
    segments.splice(i, 1);
    reelAt = -1; breakUntil = 0;
    paintReelInfo(); lastSig = ''; render();
    toast('Removed segment ' + (i + 1) + ' (' + fmtT(s.in) + '–' + fmtT(s.out) + ')');
    autosaveSoon();
  }
  // Name the finished export before it is written. The recording ends minutes
  // after the click, so the save has to wait for a fresh click here — the
  // folder picker only opens off a click. Discard asks first: the recording
  // exists nowhere else.
  var pendingVideo = null;
  function askVideoName(blob, ext, suggested, info) {
    pendingVideo = { blob: blob, ext: ext, info: info };
    $('nameMsg').textContent = 'The export is ready: ' + info + '. Give it a name your players will recognise.';
    $('nameInput').value = suggested;
    $('nameModal').classList.add('show');
    setTimeout(function () { $('nameInput').focus(); $('nameInput').select(); }, 30);
  }
  function cleanName(s) {
    return (s || '').replace(/[\\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'film-room-clip';
  }
  function downloadVideo(v, name) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(v.blob);
    a.download = name + '.' + v.ext;
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    toast('Saved "' + name + '.' + v.ext + '" to your downloads');
  }
  $('nameSave').onclick = async function () {
    var v = pendingVideo; if (!v) return;
    var name = cleanName($('nameInput').value);
    $('nameModal').classList.remove('show');
    if (window.showSaveFilePicker) {
      try {
        var mime = 'video/' + v.ext;
        var types = {}; types[mime] = ['.' + v.ext];
        var handle = await window.showSaveFilePicker({
          id: 'filmRoomVideos', suggestedName: name + '.' + v.ext,
          types: [{ description: 'Video', accept: types }]
        });
        var w = await handle.createWritable();
        await w.write(v.blob); await w.close();
        pendingVideo = null;
        toast('Saved "' + handle.name + '"');
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') {
          // cancelling the folder picker must not lose the video
          $('nameModal').classList.add('show');
          toast('Not saved yet. Save again, or Discard');
          return;
        }
      }
    }
    downloadVideo(v, name);
    pendingVideo = null;
  };
  $('nameInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); $('nameSave').click(); }
  });
  $('nameDiscard').onclick = function () {
    if (!window.confirm('Throw this export away? You would have to export it again.')) return;
    pendingVideo = null;
    $('nameModal').classList.remove('show');
    toast('Export discarded');
  };
  // Jump to the previous / next start or end of a reel segment. [ and ] walk
  // the drawings; these walk the cuts, so trimming a play is two keys away.
  function gotoSegEdge(dir) {
    if (!segments.length) { toast('No segments on the reel yet'); return; }
    var edges = [];
    segments.forEach(function (s, i) {
      edges.push({ at: s.in, n: i + 1, what: 'start' });
      edges.push({ at: s.out, n: i + 1, what: 'end' });
    });
    edges.sort(function (a, b) { return a.at - b.at; });
    var t = null;
    if (dir > 0) { for (var i = 0; i < edges.length; i++) if (edges[i].at > tNow + 40) { t = edges[i]; break; } }
    else { for (var j = edges.length - 1; j >= 0; j--) if (edges[j].at < tNow - 40) { t = edges[j]; break; } }
    if (!t) { toast(dir > 0 ? 'No more segments after this: , goes back' : 'No segments before this: . goes forward'); return; }
    playing = false; setPlayUI(); if (vid) vid.pause();
    if (t.at < tNow) rearmHoldsFrom(t.at);
    tNow = clamp(t.at, 0, T);
    syncScrub(); render();
    if (tlZoom > 1) {
      var x = msToX(tNow), Wv = gridW();
      grid.scrollLeft = clamp(x - Wv * 0.4, 0, Math.max(0, contentW() - Wv));
    }
    toast('Segment ' + t.n + ' ' + t.what + ' — ' + fmtT(t.at));
  }
  window.addEventListener('keydown', function (e) {
    if (typing(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ',') { e.preventDefault(); gotoSegEdge(-1); }
    else if (e.key === '.') { e.preventDefault(); gotoSegEdge(1); }
  });
  // Caption the segment the playhead is in. Empty text takes the caption off.
  function labelSegment() {
    var i = -1;
    for (var k = 0; k < segments.length; k++) if (tNow >= segments[k].in && tNow <= segments[k].out) { i = k; break; }
    if (i < 0) { toast(segments.length ? 'Park the playhead inside a segment first' : 'Add a segment to the reel first'); return; }
    var s = segments[i];
    var v = window.prompt('Caption for segment ' + (i + 1) + ' (shows top right while it plays; leave empty to remove):', s.label || '');
    if (v === null) return;
    v = v.trim();
    if (v) s.label = v; else delete s.label;
    lastSig = ''; render(); paintList();
    toast(v ? 'Segment ' + (i + 1) + ' captioned "' + v + '"' : 'Caption removed from segment ' + (i + 1));
    autosaveSoon();
  }
  function clearSegments() {
    segments = []; reelAt = -1; breakUntil = 0; reelPreview = false;
    paintReelInfo(); lastSig = ''; render();
    toast('Reel emptied');
    autosaveSoon();
  }

  // Runs every frame while playing: holds the card, then moves to the next
  // segment. Wall-clock for the card, the clip's own clock for the footage —
  // the same split the freeze hold uses, for the same reason.
  // Swap the loaded video for another clip's, mid-reel, behind the card. The
  // clip's own marks come with it. The picture stays the size the export
  // started at, so clips of different resolutions do not resize the canvas
  // half way through a recording.
  function reelLoadClip(ci, seekMs, done) {
    var c = clips[ci];
    if (!c || !c.file) { done && done(false); return; }
    stashClip();
    clipAt = ci;
    paths = c.paths; pieces = c.pieces;
    scenes[currentScene].paths = paths; scenes[currentScene].pieces = pieces;
    segments = c.segments; inMs = c.inMs || 0; outMs = c.outMs || 0;
    selOne(null);
    resetHolds();
    // The new clip's marks are live from the line above, but the clock still
    // reads the END of the clip we just left, and the file has not loaded yet.
    // checkFreeze would run in that gap, see a mark at 0:03 with the playhead
    // at 2:30, judge it long past and strike it off as already shown — so
    // every clip after the first exported with no drawings on it at all.
    // Move the clock first, and keep the freeze logic out until the file is
    // ready and the real seek has landed.
    clipLoading = true;
    // reelClock holds the last reading taken from the CLIP. It belonged to the
    // clip we are leaving, and the block in syncScrub falls back to it whenever
    // there is no video to read - which is the whole of this load. So for the
    // length of the switch the clock read the END of the previous clip, every
    // segment of the new one looked already finished, and the reel skipped
    // forward through them until only the last cut of the clip survived.
    reelClock = null;
    tNow = Math.max(0, seekMs || 0);
    var keepW = VW, keepH = VH, fixed = (exporting || reelPreview);
    disposeVideo();
    vidURL = URL.createObjectURL(c.file);
    vidName = c.name;
    vid = document.createElement('video');
    vid.preload = 'auto'; vid.playsInline = true;
    vid.muted = !!$('vidMute').checked;
    vid.addEventListener('loadedmetadata', function () {
      T = Math.max(1000, Math.round(vid.duration * 1000));
      if (fixed) { VW = keepW; VH = keepH; }
      else { VW = 200; VH = 200 * ((vid.videoHeight / vid.videoWidth) || 0.5625); }
      c.T = T;
      if (!outMs) { inMs = 0; outMs = T; }
      lastT = 0; lastSig = '';
      tNow = clamp(seekMs, 0, T);
      spendHoldsBefore(tNow);
      clipLoading = false;             // clock and marks agree again
      vid.addEventListener('seeked', function () { done && done(true); }, { once: true });
      try { vid.currentTime = tNow / 1000; } catch (e) { done && done(true); }
      paintClips(); updateVideoPanel(); syncScrub();
    }, { once: true });
    vid.addEventListener('error', function () { clipLoading = false; done && done(false); }, { once: true });
    vid.src = vidURL;
  }

  function advanceReel() {
    if (!reelActive() || !playing) return false;
    if (reelSwitching || clipLoading) { tNow = cardAt; return true; }   // card stays up while the next clip loads
    if (breakUntil) {
      // card is up: hold the clock where the last segment ended, or the tick
      // loop crawls the playhead across the footage being skipped
      if (performance.now() < breakUntil) { tNow = cardAt; return true; }
      breakUntil = 0;
      var e = (reelSeq || reelList())[reelAt];
      var next = e && e.seg;
      if (!next) { playing = false; setPlayUI(); if (vid) vid.pause(); return false; }
      // a segment from another clip: load that clip first, still behind the card
      if (e.ci >= 0 && e.ci !== clipAt) {
        reelSwitching = true;
        breakUntil = performance.now() + 60;   // keep the card painted
        reelLoadClip(e.ci, next.in, function (ok) {
          reelSwitching = false; breakUntil = 0;
          if (!ok) { playing = false; setPlayUI(); return; }
          if (playing && vid) vid.play().catch(function () { });
        });
        return true;
      }
      tNow = next.in; spendHoldsBefore(next.in);   // skipped footage stays skipped
      // Seek, THEN play once the seek has landed. Asking for both in the same
      // tick lets the seek abort the play request: the clip stayed paused at
      // the segment's in-point, our own code kept re-seeking it there, and the
      // reel sat on segment two forever.
      if (vid) {
        try {
          vid.addEventListener('seeked', function once() { vid.play().catch(function () { }); }, { once: true });
          vid.currentTime = next.in / 1000;
        } catch (e) { }
      }
      return false;
    }
    var list = reelSeq || (reelSeq = reelList());
    if (reelAt < 0) {                       // first frame of a reel playback
      reelAt = 0;
      var f = list[0];
      if (!f) { playing = false; setPlayUI(); return false; }
      if (f.ci >= 0 && f.ci !== clipAt) {   // the reel starts on another clip
        reelSwitching = true; cardAt = tNow;
        reelLoadClip(f.ci, f.seg.in, function (ok) {
          reelSwitching = false;
          if (!ok) { playing = false; setPlayUI(); return; }
          if (playing && vid) vid.play().catch(function () { });
        });
        return true;
      }
      tNow = f.seg.in; spendHoldsBefore(tNow);
      if (vid) { try { vid.currentTime = f.seg.in / 1000; } catch (e) { } }
      return false;
    }
    var here = list[reelAt];
    var seg = here && here.seg;
    if (!seg) return false;
    // Belt and braces: if the reel thinks it is rolling but the clip is not,
    // ask again. A refused or interrupted play() would otherwise strand it.
    // Never during a freeze hold — the clip is paused there on purpose, and
    // restarting it ran the footage on underneath the teaching point.
    if (!holdNow && vid && vid.paused && !vid.ended && performance.now() - lastNudge > 300) {
      lastNudge = performance.now();
      try { vid.play().catch(function () { }); } catch (e) { }
    }
    // "Reached the end" has to include the clip actually ending. A segment
    // that runs to the end of its clip asks for a moment the file never
    // reaches — the duration is rounded up by a few milliseconds — so the reel
    // sat on the last frame of clip one waiting for it.
    if (tNow >= seg.out - 40 || (vid && vid.ended)) {
      reelAt++;
      if (reelAt >= list.length) {          // reel finished
        if (loop && !exporting) { reelAt = -1; resetHolds(); return false; }
        playing = false; setPlayUI(); if (vid) vid.pause();
        reelPreview = false;                // back to ordinary playback
        reelSeq = null;
        tNow = seg.out; syncScrub();
        return false;
      }
      var nxt = list[reelAt];
      // Between clips the card is not optional: without it the picture would
      // jump from one game to another mid-flow with nothing to mark the cut.
      var crossing = nxt && nxt.ci >= 0 && nxt.ci !== here.ci;
      if (breakMs > 0 || crossing) {        // hold the card, then carry on
        breakUntil = performance.now() + (breakMs || 1200); cardAt = seg.out;
        if (vid) { try { vid.pause(); } catch (e) { } }
        return true;
      }
      tNow = nxt.seg.in; spendHoldsBefore(tNow);
      if (vid) { try { vid.currentTime = tNow / 1000; } catch (e) { } }
    }
    return false;
  }

  function enforceOut() {
    if (reelActive()) return;      // the reel decides where playback ends
    if (!playing) return;
    // The in/out window says what gets cut; it only fences playback when Loop
    // is on (play the window round) or during an export. Otherwise playing on
    // past the out point is just watching the rest of the game.
    if (!loop && !exporting) return;
    if (tNow >= outMs) {
      if (loop && !exporting) {
        // Seek the CLIP as well, not just the clock. While playing, the video
        // is the master and tNow is pulled from vid.currentTime every frame —
        // so setting tNow alone was overwritten a frame later and playback ran
        // straight past the out point to the end of the clip.
        tNow = inMs;
        if (vid) { try { vid.currentTime = inMs / 1000; } catch (e) { } }
        resetHolds();                 // freezes re-arm for the next pass round
        syncScrub();
      }
      else { tNow = outMs; playing = false; setPlayUI(); if (vid) vid.pause(); syncScrub(); }
    }
  }

  // --- export ---------------------------------------------------------
  // MP4/H.264 first so clips play on a phone without converting; WebM is the
  // fallback. Pairing matters: MP4 needs AAC, WebM needs Opus.
  function pickMime() {
    var opts = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4',
      'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'
    ];
    for (var i = 0; i < opts.length; i++) if (MediaRecorder.isTypeSupported(opts[i])) return opts[i];
    return 'video/webm';
  }

  // The clip's audio, rebuilt through WebAudio.
  //
  // Taking vid.captureStream().getAudioTracks() and bolting that track onto the
  // canvas stream makes the MP4 muxer emit zero bytes and hang on stop (WebM
  // tolerates it). Re-originating the audio through a MediaStreamDestination
  // yields a track MP4 accepts. createMediaElementSource can only be called
  // once per element and reroutes its output, so it's cached and reconnected to
  // ctx.destination to keep local playback audible.
  var audioCtx = null, srcNode = null, srcFor = null;
  function clipAudioTrack() {
    if (!vid) return null;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      if (srcFor !== vid) {
        srcNode = audioCtx.createMediaElementSource(vid);
        srcNode.connect(audioCtx.destination);
        srcFor = vid;
      }
      var dest = audioCtx.createMediaStreamDestination();
      srcNode.connect(dest);
      return dest.stream.getAudioTracks()[0] || null;
    } catch (e) { return null; }
  }

  // Recording the visible canvas meant the clip was re-encoded at whatever size
  // the stage happened to be: a 1280x720 source came out 576x324, a fifth of
  // the pixels, and every export looked soft. For the length of the recording
  // the canvas backing store is resized to the clip's own resolution and the
  // camera is pointed straight at the video panel, so what MediaRecorder sees
  // is full size. The stage looks stretched while it records — the CSS box has
  // not moved and the browser scales the bigger backing store into it — but the
  // file is correct.
  var savedView = null;
  var capTrack = null, capFrames = 0, capStarted = 0;
  // Export size, best to smallest. A full-quality 1080p reel ran past a
  // gigabyte, over Slack's limit and slow on a phone. Phone is the default.
  // Chrome's encoder overshoots the rate it is given, so these targets are
  // set from measured files, not from the arithmetic.
  var SIZES = {
    full:  { capW: 0,    rate: 0,       say: 'Full: the clip\'s own resolution, biggest file' },
    sharp: { capW: 1280, rate: 3500000, say: 'Sharp: 720p, high quality' },
    // Hockey from a fixed wide camera is about the hardest thing to compress:
    // the whole frame moves and the ice is a flat field where blocking shows.
    // 1.5 Mbps held up for a few seconds and then fell apart into squares, so
    // Phone and Quick both carry more now. Still a fraction of Full.
    phone: { capW: 1280, rate: 2800000, say: 'Phone: 720p, made for sending to players' },
    quick: { capW: 960,  rate: 1400000, say: 'Quick: 540p, the smallest and fastest to send' }
  };
  var exportSize = 'phone';
  try {
    var es = localStorage.getItem('kd.exportSize');
    if (SIZES[es]) exportSize = es;
  } catch (e) { }
  function paintSize() {
    [].slice.call($('kdSize').querySelectorAll('button')).forEach(function (b) {
      b.classList.toggle('on', b.dataset.size === exportSize);
    });
  }
  [].slice.call($('kdSize').querySelectorAll('button')).forEach(function (b) {
    b.addEventListener('click', function () {
      exportSize = b.dataset.size; paintSize();
      try { localStorage.setItem('kd.exportSize', exportSize); } catch (e) { }
      toast('Export size: ' + SIZES[exportSize].say);
    });
  });
  paintSize();

  function useNativeView(capW) {
    if (!vid || !vid.videoWidth) return null;
    var MAXW = capW || 1920;              // 4K would be a 33MP canvas per frame
    var w = vid.videoWidth, h = vid.videoHeight;
    if (w > MAXW) { h = Math.round(h * MAXW / w); w = MAXW; }
    w -= w % 2; h -= h % 2;                // H.264 will not take odd dimensions
    savedView = { dpr: DPR, s: cam.s, tx: cam.tx, ty: cam.ty, rot: camRot };
    cv.width = w; cv.height = h;
    DPR = 1; camRot = 0;
    // Fit the panel inside the canvas rather than keying off the width alone.
    // Rounding both sides down to even can leave the painted height a pixel
    // over the canvas, and on a 2704x1520 clip that shaved the bottom row and
    // shifted the aspect by 0.1%. Scaling to the tighter side keeps the shape
    // exact and costs at most one row of black.
    cam.s = Math.min(w / VW, h / VH);
    cam.tx = (w - VW * cam.s) / 2;
    cam.ty = (h - VH * cam.s) / 2;
    render();
    return { w: w, h: h };
  }
  function restoreView() {
    if (!savedView) return;
    DPR = savedView.dpr; camRot = savedView.rot || 0;
    cam.s = savedView.s; cam.tx = savedView.tx; cam.ty = savedView.ty;
    savedView = null;
    resize();                              // puts the backing store back
    render();
  }

  // A still of a drill board framed to the boards rather than to the window.
  // Exporting the stage gave a near-square picture with 300px of white above
  // and below a 2.35:1 rink — which reads as stretched even though the rink
  // itself is true. Sizing the canvas to the rink crops it, and since clear()
  // starts transparent and nothing paints outside the boards, a PNG comes out
  // with the surround already see-through.
  function useBoundsView() {
    var b = worldBounds();
    if (!b || !b.w || !b.h) return null;
    var pad = 1.5;                                    // room for the board stroke
    var x = b.x - pad, y = b.y - pad, w = b.w + pad * 2, h = b.h + pad * 2;
    var scale = Math.min(8, Math.max(2, 2400 / w));   // ~2400px on the long side
    var W = Math.round(w * scale), H = Math.round(h * scale);
    savedView = { dpr: DPR, s: cam.s, tx: cam.tx, ty: cam.ty, rot: camRot };
    cv.width = W; cv.height = H;
    DPR = 1; camRot = 0;
    cam.s = scale; cam.tx = -x * scale; cam.ty = -y * scale;
    render();
    return { w: W, h: H };
  }

  function exportClip() {
    if (exporting) return;
    if (!onReel() && trimSpan() < 200) { toast('Set in and out around a play, or build a reel'); return; }

    var sz = SIZES[exportSize] || SIZES.phone;
    var small = !!sz.rate;
    var native = useNativeView(sz.capW);
    // captureStream(0) emits a frame only when asked, so the recording follows
    // the render loop instead of a fixed 30 — a 60fps clip kept every second
    // frame before this. If a browser will not give a requestFrame track, fall
    // back to a timed capture at 60 rather than the old 30.
    var stream = null, vtrack = null;
    try {
      stream = cv.captureStream(0);
      vtrack = stream.getVideoTracks()[0];
      if (!vtrack || typeof vtrack.requestFrame !== 'function') vtrack = null;
    } catch (e) { stream = null; }
    if (!stream || !vtrack) { stream = cv.captureStream(60); vtrack = null; }
    var withAudio = false;
    var atrack = clipAudioTrack();
    if (atrack) { stream.addTrack(atrack); withAudio = true; }

    var mime = pickMime();
    var ext = mime.indexOf('mp4') >= 0 ? 'mp4' : 'webm';
    var rec, chunks = [];
    // Bitrate has to follow the resolution, or the extra pixels just get spent
    // on compression artefacts. Budget for 60fps: a 30fps source repeats each
    // frame, and a repeated frame costs the encoder almost nothing, so the
    // headroom is close to free on the way down.
    var px = native ? native.w * native.h : cv.width * cv.height;
    var rate = small ? sz.rate : Math.max(8000000, Math.round(px * 60 * 0.12));
    try {
      rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: rate });
    } catch (e) { restoreView(); toast('This browser cannot record — try Chrome'); return; }

    activeRec = rec;
    rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    rec.onstop = function () {
      var blob = new Blob(chunks, { type: 'video/' + ext });
      var secs = (Date.now() - capStarted) / 1000;
      var fps = (capTrack && secs > 0.2) ? Math.round(capFrames / secs) : 0;
      capTrack = null;
      activeRec = null;
      restoreView();
      exporting = false;
      $('kdExport').classList.remove('rec');
      $('kdExport').textContent = '⬇ Export clip';
      // A muxer that fails silently produces a zero-byte file. Say so rather
      // than dropping an unplayable download in the user's folder.
      if (!blob.size) {
        toast('Export failed — the ' + ext.toUpperCase() + ' encoder produced no data. Try again, or mute the clip.');
        return;
      }
      var base = (vidName ? vidName.replace(/\.[^.]+$/, '') : 'drill');
      var suggested = onReel()
        ? base + '_reel_' + reelList().length + '-clips'
        : base + '_marked_' + Math.round(inMs / 100) / 10 + 's-' + Math.round(outMs / 100) / 10 + 's';
      var info = ext.toUpperCase() +
        (native ? ' at ' + native.w + '×' + native.h : '') +
        (fps ? ' · ' + fps + 'fps' : '') +
        (withAudio ? ' with audio' : ' (no audio)');
      // Rewrap the recording into an ordinary MP4 before it is handed over:
      // Chrome records a streaming MP4 that WhatsApp, Clipchamp and iPhone
      // Photos will not open. Nothing is re-encoded. If the repack cannot do
      // it, the original file is offered rather than nothing.
      toast('Packing the video for sharing…');
      var ready = (typeof repackMp4 === 'function') ? repackMp4(blob) : Promise.resolve(blob);
      ready.then(function (out) {
        var fixed = out !== blob && out.size > 0;
        askVideoName(out && out.size ? out : blob, ext, suggested,
          info + (fixed ? ' · plays in WhatsApp too' : ''));
      });
    };

    exporting = true;
    $('kdExport').classList.add('rec');
    $('kdExport').textContent = '⏹ Recording…';

    // park on the in-point, let the clip actually seek, then roll.
    // Holds are re-armed so every freeze fires into the recording.
    resetHolds();
    reelAt = -1; breakUntil = 0; reelSwitching = false;   // a reel export starts at segment 1
    reelSeq = onReel() ? reelList() : null;
    playing = false; setPlayUI();
    var firstSeg = reelSeq && reelSeq[0];
    // A reel that starts on another clip loads it before recording rolls.
    var startAt = firstSeg ? firstSeg.seg.in : inMs;
    tNow = startAt;
    spendHoldsBefore(tNow);                  // nothing before the start may fire
    syncScrub(); render();

    var begin = function () {
      rec.start(100);
      capFrames = 0; capStarted = Date.now(); capTrack = vtrack;
      playing = true; lastTs = 0; setPlayUI();
      if (vid) { try { vid.currentTime = startAt / 1000; } catch (e) { } vid.play().catch(function () { }); }
      if (onReel()) reelAt = 0;
      // Read the clip's own clock rather than tNow: tNow is advanced by the
      // rAF render loop, which the browser throttles when the tab isn't
      // visible, and a stuck watcher would record forever.
      var watch = setInterval(function () {
        // On a reel, advanceReel() decides when it is over — it walks the
        // segments and holds the cards, and stops playback at the last one.
        if (onReel()) {
          if (!playing) {
            clearInterval(watch);
            render();
            setTimeout(function () { if (rec.state !== 'inactive') rec.stop(); }, 160);
          }
          return;
        }
        var at = (vid && vid.duration) ? vid.currentTime * 1000 : tNow;
        if (at >= outMs || !playing) {
          clearInterval(watch);
          playing = false; setPlayUI();
          if (vid) vid.pause();
          tNow = outMs; syncScrub(); render();
          setTimeout(function () { if (rec.state !== 'inactive') rec.stop(); }, 120);
        }
      }, 40);
    };
    // Don't start recording on a timer — wait until the clip has actually
    // landed on the in-point, or the head of the export is padded with
    // whatever frame happened to be showing.
    var started = false;
    var go = function () { if (!started) { started = true; begin(); } };
    if (firstSeg && firstSeg.ci >= 0 && firstSeg.ci !== clipAt) {
      // the reel opens on a different clip: load that one before rolling
      reelLoadClip(firstSeg.ci, startAt, function () { go(); });
      setTimeout(go, 6000);
    } else if (vid) {
      vid.addEventListener('seeked', go, { once: true });
      try { vid.currentTime = startAt / 1000; } catch (e) { }
      setTimeout(go, 1200);                 // fallback if 'seeked' never fires
    } else begin();
  }

  // The button says "Recording…" with a stop glyph, so it has to STOP. It used to
  // evaluate to null while exporting - a control that looks like a stop button and
  // does nothing when pressed. Jay found it stuck on "Recording…" with no way out
  // of it but a reload.
  $('kdExport').onclick = function () {
    if (!exporting) { exportClip(); return; }

    // Normal case: a capture is running. Stopping the clock lets the watcher
    // clear itself, and rec.onstop does the rest - restore the view, reset the
    // button, save what was captured.
    if (activeRec && activeRec.state !== 'inactive') {
      playing = false; setPlayUI();
      try { activeRec.stop(); } catch (e) { }
      toast('Stopped — saving what was recorded');
      return;
    }

    // No live recorder but the flag is still set: the capture died without its
    // onstop ever running. Nothing to save, so just give the button back rather
    // than leaving the app looking busy forever.
    exporting = false;
    activeRec = null;
    try { restoreView(); } catch (e) { }
    $('kdExport').classList.remove('rec');
    $('kdExport').textContent = '⬇ Export clip';
    toast('That recording had already stopped — button reset');
  };

  // ---------------------------------------------------------
  // 7. Hook the engine's render loop
  // ---------------------------------------------------------
  // The engine repaints on every animation frame whether or not anything has
  // changed. Parked on a frame, that is a 3440x1440 canvas and a 1080p video
  // redrawn sixty times a second for nothing, which on a laptop shows up as
  // everything feeling rough. While nothing is moving, paint about twelve
  // times a second instead; the moment something IS moving — playing, a drag,
  // a seek, the break card, a recording — it goes back to every frame.
  var idlePaint = 0, pressed = false;
  document.addEventListener('pointerdown', function () { pressed = true; }, true);
  document.addEventListener('pointerup', function () { pressed = false; }, true);
  document.addEventListener('pointercancel', function () { pressed = false; }, true);

  // ---------------------------------------------------------
  // Drag the corner dot to size an emoji, a crest or a label.
  //
  // A piece is scaled by ONE number, so this can only ever scale evenly —
  // there is no way to drag it out of shape, which is what was asked for.
  // The Size slider in the panel still does the same job for a fine nudge.
  // ---------------------------------------------------------


  // ---- colouring an emoji mark ---------------------------------------------
  // A colour emoji is painted by the FONT, which ignores fillStyle - so the
  // colour swatches did nothing to an emoji mark and Josh got a purple plus he
  // could not turn blue. Nothing in our code to fix: the glyph has to be
  // redrawn as a silhouette in the chosen colour.
  //
  // Only when he has actually picked a colour. Left at the default an emoji
  // keeps its own colours, so a face stays a face instead of a blob.
  var EMOJI_DEFAULT = '#11181f';
  var _tintCache = {}, _tintKeys = [];

  function wantsTint(p) {
    return !!(p && p.emoji && p.color &&
              String(p.color).toLowerCase() !== EMOJI_DEFAULT);
  }

  function glyphIn(text, fs, colour, w, h) {
    var cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    var g = cv.getContext('2d');
    g.font = '700 ' + fs + 'px Inter,system-ui,sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, w / 2, h / 2);
    g.globalCompositeOperation = 'source-in';   // keep the glyph's shape, swap its paint
    g.fillStyle = colour;
    g.fillRect(0, 0, w, h);
    return cv;
  }

  function tintGlyph(text, fs, colour) {
    fs = Math.max(7, Math.round(fs));
    var key = text + '|' + fs + '|' + colour;
    if (_tintCache[key]) return _tintCache[key];
    var pad = Math.ceil(fs * 0.5);
    var w = Math.ceil(fs * 1.7) + pad * 2, h = w;
    var fill = glyphIn(text, fs, colour, w, h);
    var rimCol = needsRim(colour) ? 'rgba(8,16,24,.9)' : 'rgba(255,255,255,.95)';
    var rim = glyphIn(text, fs, rimCol, w, h);
    var out = document.createElement('canvas');
    out.width = w; out.height = h;
    var o = out.getContext('2d');
    var r = Math.max(1.5, fs * 0.07);
    for (var a = 0; a < 8; a++) {
      o.drawImage(rim, Math.cos(a * Math.PI / 4) * r, Math.sin(a * Math.PI / 4) * r);
    }
    o.drawImage(fill, 0, 0);
    var made = { cv: out, w: w, h: h };
    _tintCache[key] = made;
    _tintKeys.push(key);
    if (_tintKeys.length > 160) { delete _tintCache[_tintKeys.shift()]; }
    return made;
  }

  // ---- picture marks never show as a grey box -------------------------------
  // app.js draws a dark placeholder for an image piece whose file has not
  // arrived. That is a debug artefact, not something Josh should ever see, and
  // it has now survived two fixes aimed at the loading itself. So stop drawing
  // it at all, and repair the piece instead: if its image is missing or came
  // back broken, ask for the file again from the path the piece carries.
  var _picTries = {};
  function bareSrc(u) { return String(u || '').split('?')[0]; }

  var _drawPieceShape = drawPieceShape;
  drawPieceShape = function (c, p, scale, thumb) {
    if (p && p.type === 'text' && wantsTint(p)) {
      var fs = Math.max(7, (p.size || 1) * (rinkConfig === 'video' ? 3 : 5) * scale);
      var g = tintGlyph(String(p.text || ''), fs, p.color);
      c.save();
      if (p.rot) c.rotate(p.rot * Math.PI / 180);
      c.drawImage(g.cv, -g.w / 2, -g.h / 2);
      c.restore();
      // app.js sets these from measureText; the resize dot and the hit box read
      // them, so they have to keep meaning the same thing.
      p._wft = (fs * 1.1) / scale; p._hft = (fs * 1.2) / scale;
      return;
    }
    if (p && p.type === 'image') {
      var im = p.img;
      var usable = im && im.complete && im.naturalWidth > 0;
      if (!usable) {
        var broken = !im || (im.complete && !im.naturalWidth);
        var src = bareSrc(p._src || (im && im.src));
        if (broken && src) {
          var n = _picTries[p.id] || 0;
          if (n < 3) {
            _picTries[p.id] = n + 1;
            p.img = loadMarkImage(src + '?fix=' + Date.now());
          } else if (n === 3) {
            _picTries[p.id] = 4;
            toast('Could not load the picture for one mark - it is still there, just not drawn');
          }
        }
        return;        // draw NOTHING rather than the placeholder
      }
    }
    return _drawPieceShape.apply(this, arguments);
  };

  var HANDLE_R = 7;
  // A mark with a time on it is only drawn inside its own window. The grab
  // dots were ignoring that, so a text mark set to appear later still put a
  // lime dot on the ice with nothing under it.
  function markShowing(q) {
    if (!q) return false;
    if (q.delay == null) return true;
    try { return markVisible(q); } catch (e) { return true; }
  }

  function sizedPiece() {
    if (!sel || sel.kind !== 'piece') return null;
    var p = null;
    for (var i = 0; i < pieces.length; i++) if (pieces[i].id === sel.id) { p = pieces[i]; break; }
    if (!p) return null;
    if (!markShowing(p)) return null;
    return (p.type === 'text' || p.type === 'image') ? p : null;
  }
  function pieceBox(p) {
    if (p.type === 'text') return [(p._wft || 10), (p._hft || 4)];
    var w = 8 * (p.size || 1);
    return [w, w * ((p.img && p.img.height && p.img.height / p.img.width) || 0.62)];
  }
  // Top-right of the box, carried round by the piece's own rotation so the
  // dot sits on the corner you can actually see.
  function handleXY(p) {
    var b = pieceBox(p), dx = b[0] / 2, dy = -b[1] / 2;
    var a = (p.rot || 0) * Math.PI / 180, cs = Math.cos(a), sn = Math.sin(a);
    return W2S(p.x + dx * cs - dy * sn, p.y + dx * sn + dy * cs);
  }
  function sizeLimits(p) {
    return p.type === 'image' ? [1, 30] : [0.4, 6];
  }
  // A selected line gets a grab dot at each end. Shortening a line meant
  // deleting it and drawing it again, which is a lot of work to move one end
  // thirty pixels.
  // Every shape that is a route or a stroke gets end grabs. Ring, Web and
  // Cover are left out: their points are generated from a box or a pairing,
  // so moving one would not mean anything - they have their own handles.
  var NO_ENDS = { ring: 1, web: 1, link: 1, cover: 1 };
  function endPath() {
    if (!sel || sel.kind !== 'path') return null;
    for (var i = 0; i < paths.length; i++) {
      var q = paths[i];
      if (q.id !== sel.id) continue;
      if (NO_ENDS[q.type] || !markShowing(q)) return null;
      // A curved skate route is driven by its anchors; the drawn points are
      // just the smoothed result, so the anchors are what has to move.
      var list = (q.anchors && q.anchors.length >= 2) ? q.anchors : q.pts;
      return (list && list.length >= 2) ? q : null;
    }
    return null;
  }
  function endList(q) {
    return (q.anchors && q.anchors.length >= 2) ? q.anchors : q.pts;
  }
  function endXY(q, which) {
    var L = endList(q), pt = which ? L[L.length - 1] : L[0];
    return W2S(pt.x, pt.y);
  }
  function drawEndHandles() {
    if (exporting || playing || reelPreview || breakUntil) return;
    var q = endPath(); if (!q) return;
    var c = cv.getContext('2d');
    c.save();
    for (var i = 0; i < 2; i++) {
      var h = endXY(q, i);
      c.beginPath(); c.arc(h[0], h[1], HANDLE_R, 0, 6.2832);
      c.fillStyle = '#B9E60C';
      c.strokeStyle = 'rgba(8,16,24,.85)'; c.lineWidth = 2;
      c.fill(); c.stroke();
    }
    c.restore();
  }
  function onEndHandle(e) {
    var q = endPath(); if (!q || exporting || playing) return null;
    var m = drawnXY(e.offsetX, e.offsetY);
    for (var i = 0; i < 2; i++) {
      var h = endXY(q, i);
      if (Math.hypot(m[0] - h[0], m[1] - h[1]) <= HANDLE_R + 5) return { q: q, i: i };
    }
    return null;
  }
  var dragEnd = null;
  document.addEventListener('pointerdown', function (e) {
    if (armed || e.button !== 0 || e.target !== cv) return;
    var hit = onEndHandle(e); if (!hit) return;
    e.preventDefault(); e.stopPropagation();
    pushUndo();
    dragEnd = hit;
    try { cv.setPointerCapture(e.pointerId); } catch (x) { }
  }, true);
  window.addEventListener('pointermove', function (e) {
    if (!dragEnd) return;
    var r = cv.getBoundingClientRect();
    var m = drawnXY(e.clientX - r.left, e.clientY - r.top);
    var w = S2W(m[0], m[1]);
    var q = dragEnd.q, L = endList(q);
    var at = dragEnd.i ? L.length - 1 : 0;
    L[at] = { x: w[0], y: w[1] };
    // A straight line is only ever its two ends, so keep the drawn points in
    // step when the anchors are what moved.
    if (L !== q.pts && q.pts && q.pts.length === L.length) q.pts[at] = { x: w[0], y: w[1] };
    else if (L !== q.pts && q.type === 'bar') q.pts = [L[0], L[L.length - 1]];
    lastSig = ''; render();
  });
  window.addEventListener('pointerup', function () {
    if (!dragEnd) return;
    dragEnd = null; autosaveSoon();
  });

  function drawSizeHandle() {
    // Never while the recorder is running: this is editing furniture, and it
    // would be burned into the video the players watch.
    if (exporting || playing || reelPreview || breakUntil) return;
    var p = sizedPiece(); if (!p) return;
    var h = handleXY(p), c = cv.getContext('2d');
    c.save();
    c.beginPath(); c.arc(h[0], h[1], HANDLE_R, 0, 6.2832);
    c.fillStyle = '#B9E60C';
    c.strokeStyle = 'rgba(8,16,24,.85)'; c.lineWidth = 2;
    c.fill(); c.stroke();
    c.restore();
  }
  function onHandle(e) {
    var p = sizedPiece(); if (!p) return null;
    if (exporting || playing) return null;
    var m = drawnXY(e.offsetX, e.offsetY), h = handleXY(p);
    return Math.hypot(m[0] - h[0], m[1] - h[1]) <= HANDLE_R + 5 ? p : null;
  }
  var sizing = null;
  document.addEventListener('pointerdown', function (e) {
    if (armed || e.button !== 0 || e.target !== cv) return;
    var p = onHandle(e); if (!p) return;
    e.preventDefault(); e.stopPropagation();
    var m = drawnXY(e.offsetX, e.offsetY), o = W2S(p.x, p.y);
    var d0 = Math.hypot(m[0] - o[0], m[1] - o[1]);
    if (d0 < 4) return;                       // on top of the centre: no ratio to take
    pushUndo();
    sizing = { p: p, d0: d0, s0: p.size || 1 };
    try { cv.setPointerCapture(e.pointerId); } catch (x) { }
  }, true);
  window.addEventListener('pointermove', function (e) {
    if (!sizing) {
      // let the pointer say the dot is grabbable before it is grabbed
      if (e.target === cv && !armed) {
        cv.style.cursor = onHandle(e) ? 'nwse-resize' : (onEndHandle(e) ? 'move' : '');
      }
      return;
    }
    var r = cv.getBoundingClientRect();
    var m = drawnXY(e.clientX - r.left, e.clientY - r.top);
    var o = W2S(sizing.p.x, sizing.p.y);
    var lim = sizeLimits(sizing.p);
    var s = sizing.s0 * (Math.hypot(m[0] - o[0], m[1] - o[1]) / sizing.d0);
    sizing.p.size = Math.max(lim[0], Math.min(lim[1], s));
    lastSig = ''; render();
  });
  window.addEventListener('pointerup', function () {
    if (!sizing) return;
    sizing = null;
    updateInspector();               // the Size slider follows the drag
    autosaveSoon();
  });

  // ---------------------------------------------------------
  // Line style: solid, dashed, dotted.
  //
  // The engine already knows how to dash - the Pass tool paints round dots
  // that way - but nothing exposed it. The tool itself was renamed Line in
  // the engine; only the dashing lives here.
  // ---------------------------------------------------------
  var DASHABLE = { bar: 1, pen: 1 };
  var lineDash = '';     // '', 'dash', 'dot', 'double' or 'wavy'

  // The five the engine can actually draw. Thin and thick are not here on
  // purpose: that is the Weight slider sitting directly above, and a second
  // way to set the same thing is how you end up with two that disagree.
  var LINE_STYLES = [
    { k: '',       n: 'Solid',  svg: 'M2 6h56' },
    { k: 'dash',   n: 'Dashed', svg: 'M2 6h56', da: '9 6' },
    { k: 'dot',    n: 'Dotted', svg: 'M2 6h56', da: '0 7', cap: 'round' },
    { k: 'double', n: 'Double', svg: 'M2 3.4h56M2 8.6h56' },
    { k: 'wavy',   n: 'Wavy',   svg: 'M2 6q3.5-4 7 0t7 0t7 0t7 0t7 0t7 0t7 0t7 0' }
  ];
  function styleListHTML(cur) {
    return LINE_STYLES.map(function (st) {
      return '<button type="button" data-dash="' + st.k + '"' +
        (st.k === cur ? ' class="on"' : '') + ' title="' + st.n + ' line">' +
        '<svg viewBox="0 0 60 12" aria-hidden="true"><path d="' + st.svg +
        '" fill="none" stroke="currentColor" stroke-width="2"' +
        (st.da ? ' stroke-dasharray="' + st.da + '"' : '') +
        (st.cap ? ' stroke-linecap="' + st.cap + '"' : '') + '/></svg>' +
        '<span>' + st.n + '</span></button>';
    }).join('');
  }

  // The same width the engine is about to choose for itself, so the gaps stay
  // in proportion at every zoom and every weight.
  function dashFor(kind) {
    var w = Math.max(1.2, 0.4 * cam.s * _wmul);
    return kind === 'dot' ? [0, w * 2.2] : [w * 3.2, w * 2.6];
  }
  // Double and wavy are drawn by RESHAPING the points and handing them back
  // to the engine, rather than painting them here: that way the dark rim, the
  // opacity, the weight and the selection glow all keep working untouched.
  function perpOffset(scr, d) {
    if (!scr || scr.length < 2) return scr;
    var out = [];
    for (var i = 0; i < scr.length; i++) {
      var a = scr[Math.max(0, i - 1)], b = scr[Math.min(scr.length - 1, i + 1)];
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      out.push([scr[i][0] - dy / L * d, scr[i][1] + dx / L * d]);
    }
    return out;
  }
  function wavify(scr) {
    if (!scr || scr.length < 2) return scr;
    var amp = Math.max(2.5, 0.9 * cam.s), wl = Math.max(9, 3 * cam.s);
    var out = [], run = 0;
    for (var i = 1; i < scr.length; i++) {
      var a = scr[i - 1], b = scr[i];
      var dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      var nx = -dy / L, ny = dx / L;
      var steps = Math.max(2, Math.round(L / 2));
      for (var k = (i === 1 ? 0 : 1); k <= steps; k++) {
        var t = k / steps, d = run + L * t;
        // ends sit flat on the line so it still starts and stops where you put it
        var ease = Math.min(1, Math.min(d, (run + L) - d) / Math.max(1, wl * 0.5));
        var off = Math.sin(d / wl * Math.PI * 2) * amp * ease;
        out.push([a[0] + dx * t + nx * off, a[1] + dy * t + ny * off]);
      }
      run += L;
    }
    return out;
  }

  var _paintMark = paintMark;
  paintMark = function (p, scr, col) {
    var kind = (p && DASHABLE[p.type])
      ? (p.dash || (p === liveDrawing() ? lineDash : '')) : '';
    // A line is always straight, whatever the drag did.
    if (p && p.type === 'bar' && scr && scr.length > 2) scr = [scr[0], scr[scr.length - 1]];

    if (kind === 'wavy') { _paintMark.call(this, p, wavify(scr), col); return; }
    if (kind === 'double') {
      var gap = Math.max(1.5, 0.4 * cam.s * _wmul) * 1.25;
      _paintMark.call(this, p, perpOffset(scr, gap), col);
      _paintMark.call(this, p, perpOffset(scr, -gap), col);
      return;
    }
    if (kind) { ctx.lineCap = 'round'; ctx.setLineDash(dashFor(kind)); }
    _paintMark.call(this, p, scr, col);
    if (kind) ctx.setLineDash([]);
  };
  function liveDrawing() {
    try { return drawing || null; } catch (e) { return null; }
  }

  function paintLineStyle() {
    [$('lineStyle'), $('lineStyleProp')].forEach(function (box) {
      if (!box) return;
      if (!box.firstChild) box.innerHTML = styleListHTML(lineDash);
      [].slice.call(box.querySelectorAll('button')).forEach(function (b) {
        b.classList.toggle('on', (b.dataset.dash || '') === lineDash);
      });
    });
  }

  // The picker in the properties panel, beside the selected line's colour and
  // weight - where it was asked for, and where you look when you want to
  // change the line you just clicked.
  function addStyleToInspector() {
    var hit = selectedDashable();
    if (!hit) return;
    var body = $('inspBody'); if (!body || $('lineStyleProp')) return;
    var wrap = document.createElement('div');
    wrap.innerHTML = '<div class="kd-lbl" style="margin-top:8px">Line style</div>' +
                     '<div class="kd-modes kd-stylelist" id="lineStyleProp"></div>';
    var del = body.querySelector('.del');
    if (del) body.insertBefore(wrap, del); else body.appendChild(wrap);
    var box = $('lineStyleProp');
    box.innerHTML = styleListHTML(hit.dash || '');
    box.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('button') : null;
      if (!b) return;
      var k = b.dataset.dash || '';
      pushUndo();
      if (k) hit.dash = k; else delete hit.dash;
      lineDash = k;                       // the next line follows the last pick
      [].slice.call(box.querySelectorAll('button')).forEach(function (x) {
        x.classList.toggle('on', (x.dataset.dash || '') === k);
      });
      paintLineStyle();
      lastSig = ''; render(); autosaveSoon();
    });
  }

  function selectedDashable() {
    if (!sel || sel.kind !== 'path') return null;
    for (var i = 0; i < paths.length; i++) {
      if (paths[i].id === sel.id && DASHABLE[paths[i].type]) return paths[i];
    }
    return null;
  }

  // Stamp the chosen style onto the line that was just drawn - and ONLY that
  // one. Stamping every line that had no style yet meant picking Dashed went
  // back and re-dashed the solid lines already on the ice.
  var drawnFrom = -1;
  window.addEventListener('pointerdown', function () { drawnFrom = paths.length; }, true);
  window.addEventListener('pointerup', function () {
    var from = drawnFrom; drawnFrom = -1;
    setTimeout(function () { stampNewLines(from); }, 0);
  });
  // The engine keeps every point of the drag and only collapses it to a
  // straight segment when the drag happened to stay within 3 units of one -
  // sensible for Arrow, wrong for a tool called LINE. Trace the boards with
  // it and you got the tracing. A line is now always start to end.
  function straightenNewLines(from) {
    for (var i = from; i < paths.length; i++) {
      var q = paths[i];
      if (q.type === 'bar' && q.pts && q.pts.length > 2) {
        q.pts = [q.pts[0], q.pts[q.pts.length - 1]];
        if (q.anchors && q.anchors.length > 2) q.anchors = [q.anchors[0], q.anchors[q.anchors.length - 1]];
        lastSig = '';
      }
    }
  }

  function stampNewLines(from) {
    if (from < 0 || from >= paths.length) return;
    straightenNewLines(from);
    if (!lineDash) return;
    var n = 0;
    for (var i = from; i < paths.length; i++) {
      var q = paths[i];
      if (DASHABLE[q.type] && q.dash === undefined) { q.dash = lineDash; n++; }
    }
    if (n) { lastSig = ''; render(); autosaveSoon(); }
  }
  paintLineStyle();

  var _render = render;
  render = function () {
    if (!playing && !pressed && !exporting && !breakUntil && !isSeeking()) {
      var now = performance.now();
      if (now - idlePaint < 80) return;
      idlePaint = now;
    } else idlePaint = performance.now();
    // Stopping a reel preview part-way (space, a click, the play button)
    // hands playback back to the playhead; the next Play is an ordinary one.
    if (reelPreview && !playing && !breakUntil) { reelPreview = false; reelAt = -1; }
    _render.apply(this, arguments);
    drawSizeHandle();
    drawEndHandles();
    syncTimeline(false);
    // While recording, hand the freshly painted canvas to the encoder. Driving
    // the capture from the render loop rather than a fixed rate is what lets a
    // 60fps clip keep all of its frames — and it keeps frames flowing during a
    // freeze hold, when the video is paused and would otherwise emit none.
    if (capTrack) { try { capTrack.requestFrame(); capFrames++; } catch (e) { } }
  };

  if (window.ResizeObserver) {
    new ResizeObserver(function () { syncTimeline(true); }).observe(grid);
  }
  window.addEventListener('resize', function () { syncTimeline(true); });

  // ---------------------------------------------------------
  // 7b. Autosave — a reload should never cost you a board
  // ---------------------------------------------------------
  // The board lived only in the tab: a refresh, a crash, or a stray Ctrl-W and
  // an hour of work was gone. This keeps the current state in localStorage and
  // puts it back on the next load. It is a safety net, not a filing system —
  // File ▸ Save is still how a drill gets a name and a home.
  // Film Room keeps its own autosave (clips, cuts, captions, drawings) and has
  // no use for the drill board's. Two of them running meant the engine's
  // "You have an unsaved board — Restore it" bar turning up over a video
  // breakdown, offering six drills. Its key is already separate per app; here
  // the thing is switched off outright.
  (function () {
    var bar = document.getElementById('kdRestoreBar');
    if (bar) bar.remove();
    // window.*, not the bare names: Film Room has its own autosaveNow further
    // down this file, and assigning the bare name would switch off the save
    // that carries the clips.
    if (typeof window.autosave === 'function') window.autosave = function () { };
    if (typeof window.autosaveNow === 'function') window.autosaveNow = function () { };
  })();

  var AKEY = 'kd.autosave';
  function boardData() {
    syncScene();
    return {
      v: 2, showTrap: showTrap, centerLogo: centerLogo,
      customLogo: LOGO_SRC.custom || null,
      currentScene: currentScene,
      scenes: scenes.map(function (s) {
        return {
          name: s.name, rinkType: s.rinkType || 'full',
          pieces: s.pieces.map(function (p) {
            var q = Object.assign({}, p); q.img = undefined; q._src = p._src || null; return q;
          }),
          paths: s.paths.map(function (p) {
            var q = Object.assign({}, p); q._lut = undefined; return q;
          })
        };
      }),
      // The reel is tied to timestamps exactly as the drawings are, so it is
      // kept the same way. A reload used to bring the lines back and lose
      // every segment.
      reel: { segments: segments.slice(), breakMs: breakMs },
      // Every clip in the session: its marks, its segments, its in/out. The
      // FILE cannot be saved — no browser may keep one across a reload — so
      // the name is saved and the file is asked for again.
      clips: clipsData()
    };
  }
  // Save drill offers the clip's own name, so the .json and the video it
  // belongs to end up named the same and sit together in the folder. On
  // several clips it is the first one's name plus how many more.
  var _saveBtn = $('exportBtn');
  if (_saveBtn) {
    _saveBtn.addEventListener('click', function () {
      var inp = $('drillNameInput');
      // "Drill 1" is the engine's placeholder, not a name anyone chose, so it
      // gives way to the clip's name. A real name you typed stands.
      var now = (inp ? inp.value : '').trim();
      if (!inp || (now && !/^drill\s*\d*$/i.test(now))) return;
      var base = clips.length ? clips[0].name : vidName;
      if (!base) return;
      base = base.replace(/\.[^.]+$/, '');
      if (clips.length > 1) base += ' +' + (clips.length - 1);
      inp.value = base;
      setTimeout(function () { inp.select(); }, 90);
    });
  }

  // File ▸ Save drill wrote the marks of the board and nothing else, so a
  // saved file quietly lost every clip, segment and caption. Same shape as the
  // autosave, so one restore reads both.
  var _buildDrillData = buildDrillData;
  buildDrillData = function () {
    var d = _buildDrillData.apply(this, arguments);
    if (clips.length || segments.length) {
      d.reel = { segments: segments.slice(), breakMs: breakMs };
      d.clips = clipsData();
    }
    return d;
  };
  var _loadData = loadData;
  loadData = function (o) {
    var r = _loadData.apply(this, arguments);
    try { if (o && (o.clips || o.reel)) restoreReelAndClips(o); } catch (e) { }
    return r;
  };

  function clipsData() {
    stashClip();
    return {
      at: clipAt,
      list: clips.map(function (c) {
        return {
          name: c.name, T: c.T || 0, inMs: c.inMs || 0, outMs: c.outMs || 0, tNow: c.tNow || 0,
          segments: (c.segments || []).slice(),
          pieces: (c.pieces || []).map(function (p) { var q = Object.assign({}, p); q.img = undefined; q._src = p._src || null; return q; }),
          paths: (c.paths || []).map(function (p) { var q = Object.assign({}, p); q._lut = undefined; return q; })
        };
      })
    };
  }
  var lastSaved = '';
  function autosaveNow() {
    try {
      var d = boardData();
      // a reel with no drawings is still work worth keeping
      var empty = !segments.length && !clips.length && d.scenes.every(function (s) { return !s.pieces.length && !s.paths.length; });
      // An empty board is never a reason to DELETE the save. If a restore ever
      // fails — a bad record, a change to the format — the board comes up
      // empty, and deleting here turned that into the loss of every clip, cut
      // and caption. Write nothing and leave what is on disk alone.
      if (empty) { lastSaved = ''; return; }
      var json = JSON.stringify(d);
      if (json === lastSaved) return;
      localStorage.setItem(AKEY, JSON.stringify({ at: Date.now(), data: d }));
      lastSaved = json;
    } catch (e) { /* private mode or quota — File ▸ Save still works */ }
  }
  var saveTimer = null;
  function autosaveSoon() { clearTimeout(saveTimer); saveTimer = setTimeout(autosaveNow, 700); }

  // pushUndo runs just before every change the engine considers undoable, and
  // the debounce means the write happens after the change has landed.
  var _pushUndo = pushUndo;
  pushUndo = function () { _pushUndo.apply(this, arguments); autosaveSoon(); };
  // A backstop for edits that never touch the undo stack — inspector sliders,
  // retiming a bar on the timeline.
  setInterval(autosaveNow, 4000);
  window.addEventListener('beforeunload', autosaveNow);

  function restoreAutosave() {
    var raw = null;
    // film-room.html?fresh starts an empty session on purpose: nothing is
    // brought back and the save is dropped. Clearing it from the console does
    // not work, because leaving the page saves the live board again on the way
    // out.
    if (/[?&]fresh\b/.test(location.search)) {
      try { localStorage.removeItem(AKEY); } catch (e) { }
      toast('Started fresh — nothing restored');
      return;
    }
    try { raw = localStorage.getItem(AKEY); } catch (e) { return; }
    if (!raw) return;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { return; }
    if (!o || !o.data || !o.data.scenes) return;
    if (pieces.length || paths.length) return;   // never clobber a live board
    try {
      loadData(o.data);      // the wrapper brings back the reel and the clips
      if (!clips.length) toast('Picked up where you left off — File ▸ New to start fresh');
    } catch (e) { }
  }

  // The reel and the clips, out of an autosave or out of a saved drill file.
  function restoreReelAndClips(d) {
    var r = d.reel;
    if (r && r.segments && r.segments.length) {
      // keep the caption: this copied only in/out, so a reload lost every caption
      segments = r.segments.map(function (s) { var q = { in: +s.in, out: +s.out }; if (s.label) q.label = String(s.label); return q; });
      if (r.breakMs != null) setBreak(r.breakMs);
      paintReelInfo();
    }
    var ck = d.clips;
    if (!ck || !ck.list || !ck.list.length) return;
    clips = ck.list.map(function (c) {
      return { id: clipUid++, name: c.name, file: null, url: null, missing: true,
               T: c.T || 0, inMs: c.inMs || 0, outMs: c.outMs || 0, tNow: c.tNow || 0,
               segments: (c.segments || []), pieces: (c.pieces || []), paths: (c.paths || []) };
    });
    clipAt = -1;
    paintClips(); paintReelInfo();
    toast(clips.length === 1
      ? 'Your clip and its marks are here — click it to pick the file again'
      : clips.length + ' clips and their marks are here — click one to pick its file again');
  }

  // ---------------------------------------------------------
  // 8. Boot
  // ---------------------------------------------------------
  // Speed slider 2..12 maps to T=(14-v)*1000, so 9 == the engine's default 5s.
  $('speed').value = 9;
  showPanel('select');
  showPropsTab();
  updateVideoPanel();
  setMarkColour('#111111');            // black by default; all colours stay in the palette
  applyWeight(parseFloat(wSlider.value));
  applyOpacity(parseFloat(oSlider.value));
  paintRecent();
  paintReelInfo();
  restoreAutosave();
  tryAutoReconnect();        // clips are back; fetch their files if we may
  syncTimeline(true);
  setTimeout(function () { syncTimeline(true); }, 300);
})();
