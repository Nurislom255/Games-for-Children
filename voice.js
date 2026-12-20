/* KidVoice: plays the recorded neural voice for every phrase the games say.
   Clips live in voice/<lang>/<id>.mp3 (made by voice/make_voice.py), their ids in voice/index.js.
   KidVoice.say(what, lang, done)
     what: a phrase, or a list of phrases and {name:'Ali'} parts (names are typed by grown-ups,
           so they are read by the device's own voice, the rest by the recording)
     lang: 'en', 'ru', 'uz' (or 'en-US', 'uz-UZ', ...)
     done: optional, called when speaking ends
   A phrase without a recording is split into sentences; any sentence still missing is read by the
   device's voice (an Uzbek one, or a Turkish one reading Turkish spelling, as before). */
(function () {
  if (window.KidVoice) return;
  var BASE = (document.currentScript && document.currentScript.src || '').replace(/voice\.js(\?.*)?$/, '') || '../';
  var IDS = {}, ready = null, game = (location.pathname.match(/\/([^\/]+)\/(index\.html)?$/) || [])[1] || 'home';

  function loadIds() {
    if (ready) return ready;
    ready = new Promise(function (ok) {
      if (window.KID_VOICE_IDS) return ok();
      var s = document.createElement('script');
      s.src = BASE + 'voice/index.js?v=' + (window.KID_VOICE_V || '1');
      s.onload = s.onerror = function () { ok(); };
      document.head.appendChild(s);
    }).then(function () {
      var all = window.KID_VOICE_IDS || {};
      for (var l in all) { IDS[l] = {}; all[l].forEach(function (h) { IDS[l][h] = 1; }); }
    });
    return ready;
  }
  loadIds();

  var norm = function (t) { return String(t).replace(/\s+/g, ' ').trim(); };
  var enc = window.TextEncoder ? new TextEncoder() : null;
  function fnv(s) {
    var b = enc ? enc.encode(s) : unescape(encodeURIComponent(s)).split('').map(function (c) { return c.charCodeAt(0); });
    var h = 0x811c9dc5;
    for (var i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return ('0000000' + h.toString(16)).slice(-8);
  }
  var lc = function (l) { return String(l || 'en').slice(0, 2).toLowerCase(); };
  function idOf(t, l) { var h = fnv(l + '|' + norm(t)); return IDS[l] && IDS[l][h] ? h : null; }

  /* ---- Web Audio: works on phones after the first tap, also for speech that starts later ---- */
  var ac = null;
  function ctx() {
    if (!ac) { try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; } }
    return ac;
  }
  function unlock() {
    var c = ctx(); if (!c) return;
    if (c.state !== 'running') { try { c.resume(); } catch (e) {} }
    try { var b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0); } catch (e) {}
  }
  ['pointerdown', 'touchend', 'mousedown', 'keydown'].forEach(function (ev) {
    addEventListener(ev, function () {
      unlock();
      // the home page's timer also speaks: wake its audio with the same tap
      try { if (window.parent !== window && window.parent.KidVoice) window.parent.KidVoice.unlock(); } catch (e) {}
    }, true);
  });

  var bufs = {};
  function load(l, h) {
    if (!bufs[l + h]) {
      bufs[l + h] = fetch(BASE + 'voice/' + l + '/' + h + '.mp3')
        .then(function (r) { if (!r.ok) throw 0; return r.arrayBuffer(); })
        .then(function (a) {
          var c = ctx(); if (!c) throw 0;
          return new Promise(function (ok, no) { c.decodeAudioData(a, ok, no); });
        })
        .catch(function () { delete bufs[l + h]; return null; });
    }
    return bufs[l + h];
  }

  /* fetch this game's clips for the chosen language in the background, a few at a time */
  var warmed = {};
  function warm(l) {
    if (warmed[l]) return; warmed[l] = 1;
    loadIds().then(function () {
      var per = (window.KID_VOICE_GAMES || {})[game], list = per && per[l] ? per[l] : [];
      var i = 0, next = function () { if (i < list.length) load(l, list[i++]).then(next); };
      setTimeout(function () { for (var k = 0; k < 3; k++) next(); }, 400);
    });
  }

  /* ---- the device's own voice, for names and anything not recorded ---- */
  var voices = [];
  var loadV = function () { try { voices = speechSynthesis.getVoices(); } catch (e) {} };
  try { loadV(); speechSynthesis.addEventListener('voiceschanged', loadV); } catch (e) {}
  var voiceFor = function (l) {
    var v = voices.filter(function (x) { return x.lang && x.lang.toLowerCase().indexOf(l) === 0; });
    return v.filter(function (x) { return /female|samantha|karen|tessa|google us|milena|alena|anna|madina/i.test(x.name); })[0] || v[0] || null;
  };
  var toTr = function (t) {
    return t.replace(/[‘’'`ʻʼ]/g, '').replace(/sh/gi, function (m) { return m[0] === 'S' ? 'Ş' : 'ş'; })
      .replace(/ch/gi, function (m) { return m[0] === 'C' ? 'Ç' : 'ç'; }).replace(/j/g, 'c').replace(/J/g, 'C')
      .replace(/q/g, 'k').replace(/Q/g, 'K').replace(/x/g, 'h').replace(/X/g, 'H');
  };
  function device(text, l, done) {
    var s = window.speechSynthesis; if (!s) { setTimeout(done, 300); return; }
    try {
      var u = new SpeechSynthesisUtterance(text), v = voiceFor(l), code = l;
      if (l === 'uz' && !v) { var t = voiceFor('tr'); if (t) { v = t; code = 'tr'; u.text = toTr(text); } }
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = code;
      u.rate = .9; u.pitch = 1.15;
      var fin = false, end = function () { if (!fin) { fin = true; done(); } };
      u.onend = u.onerror = end;
      setTimeout(end, 1200 + text.length * 120);
      s.speak(u);
    } catch (e) { done(); }
  }

  /* ---- speaking ---- */
  var run = 0, src = null, pending = null;
  function stop() {
    run++;
    // like the device voice, an interrupted phrase still reports that it ended
    if (pending) { var p = pending; pending = null; setTimeout(p, 0); }
    if (src) { try { src.onended = null; src.stop(); } catch (e) {} src = null; }
    try { window.speechSynthesis && speechSynthesis.cancel(); } catch (e) {}
  }
  var split = function (t) { return (norm(t).match(/[^.!?…]+[.!?…]*/g) || []).map(norm).filter(Boolean); };

  function plan(what, l) {
    var out = [];
    [].concat(what).forEach(function (p) {
      if (p == null || p === '') return;
      if (typeof p === 'object') { if (p.name) out.push({ tts: String(p.name) }); return; }
      var h = idOf(p, l);
      if (h) { out.push({ id: h }); return; }
      split(p).forEach(function (s) { var k = idOf(s, l); out.push(k ? { id: k } : { tts: s }); });
    });
    return out;
  }

  function say(what, lang, done) {
    var l = lc(lang), my;
    stop(); my = run;
    var cb = typeof done === 'function' ? done : null;
    pending = cb;
    done = function () { if (pending === cb) pending = null; if (cb) cb(); };
    warm(l);
    loadIds().then(function () {
      if (my !== run) return;
      var steps = plan(what, l), i = 0;
      steps.forEach(function (s) { if (s.id) load(l, s.id); });
      var next = function () {
        if (my !== run) return;
        if (i >= steps.length) { done(); return; }
        var s = steps[i++];
        if (s.tts) { device(s.tts, l, function () { if (my === run) setTimeout(next, 60); }); return; }
        load(l, s.id).then(function (b) {
          if (my !== run) return;
          var c = ctx();
          if (!b || !c) { next(); return; }
          if (c.state !== 'running') { try { c.resume(); } catch (e) {} }
          var n = c.createBufferSource(), fin = false;
          var end = function () { if (fin) return; fin = true; if (src === n) src = null; if (my === run) setTimeout(next, 90); };
          n.buffer = b; n.connect(c.destination); n.onended = end;
          setTimeout(end, b.duration * 1000 + 700); // in case audio is still asleep (no tap yet)
          src = n; n.start(0);
        });
      };
      next();
    });
    return true;
  }

  window.KidVoice = { say: say, stop: stop, unlock: unlock, has: function (t, l) { return !!idOf(t, lc(l)); }, ready: loadIds };
})();
