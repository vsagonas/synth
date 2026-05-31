/* V·SAG Synth — Web Audio engine, playable keyboard, and a chord teacher.
   Vanilla JS, no dependencies. The whole instrument is generated live. */
(function () {
  "use strict";

  // ---------- constants ----------
  var NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
  var BLACK = { 1: 1, 3: 1, 6: 1, 8: 1, 10: 1 };
  var WK = 44, BK = 28;          // key widths — keep in sync with synth.css
  var RANGE = 24;                // two octaves shown
  var $ = function (id) { return document.getElementById(id); };

  function midiToName(m) { return NOTE_NAMES[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1); }
  function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

  // ---------- synth parameters ----------
  var P = {
    wave: "sawtooth", attack: 0.01, decay: 0.20, sustain: 0.70, release: 0.30,
    filterType: "lowpass", cutoff: 2600, q: 8, space: 0.18, volume: 0.8
  };
  var startMidi = 48;            // C3 — left edge of the visible keyboard

  // ---------- audio graph ----------
  var ctx = null, master = null, analyser = null, delay = null, delaySend = null;
  var voices = {};               // midi -> voice node bundle

  function ensureCtx() {
    if (!ctx) {
      var AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      master = ctx.createGain(); master.gain.value = P.volume;
      analyser = ctx.createAnalyser(); analyser.fftSize = 2048;
      // a little stereo-ish delay for that neon "space"
      delay = ctx.createDelay(1.0); delay.delayTime.value = 0.27;
      delaySend = ctx.createGain(); delaySend.gain.value = P.space;
      var fb = ctx.createGain(); fb.gain.value = 0.34;
      master.connect(analyser); analyser.connect(ctx.destination);
      master.connect(delaySend); delaySend.connect(delay);
      delay.connect(ctx.destination); delay.connect(fb); fb.connect(delay);
      startScope();
    }
    if (ctx.state === "suspended") ctx.resume();
    var h = $("audioHint"); if (h) h.classList.add("gone");
  }

  function noteOn(midi, vel) {
    ensureCtx();
    if (voices[midi]) noteOff(midi, true);
    vel = vel == null ? 0.9 : vel;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator(); osc.type = P.wave; osc.frequency.value = midiToFreq(midi);
    var osc2 = ctx.createOscillator(); osc2.type = P.wave; osc2.frequency.value = midiToFreq(midi); osc2.detune.value = -8;
    var filter = ctx.createBiquadFilter(); filter.type = P.filterType;
    filter.frequency.value = P.cutoff; filter.Q.value = P.q;
    var g = ctx.createGain(); g.gain.value = 0.0001;
    osc.connect(filter); osc2.connect(filter); filter.connect(g); g.connect(master);

    var peak = Math.max(0.0008, vel * 0.20);
    var sus = Math.max(0.0001, peak * P.sustain);
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.max(0.001, P.attack));
    g.gain.linearRampToValueAtTime(sus, t + Math.max(0.001, P.attack) + Math.max(0.001, P.decay));
    osc.start(t); osc2.start(t);
    voices[midi] = { osc: osc, osc2: osc2, filter: filter, g: g };
    setKeyState(midi, "active", true);
  }

  function noteOff(midi, immediate) {
    var v = voices[midi]; if (!v) return;
    delete voices[midi];
    var t = ctx.currentTime;
    var rel = immediate ? 0.02 : Math.max(0.02, P.release);
    try {
      v.g.gain.cancelScheduledValues(t);
      v.g.gain.setValueAtTime(Math.max(v.g.gain.value, 0.0001), t);
      v.g.gain.linearRampToValueAtTime(0.0001, t + rel);
      v.osc.stop(t + rel + 0.03); v.osc2.stop(t + rel + 0.03);
    } catch (e) { /* node already stopped */ }
    setKeyState(midi, "active", false);
  }

  // play a chord (array of midis), auto-release after `hold` seconds
  function playChord(midis, hold) {
    midis.forEach(function (m) { noteOn(m, 0.85); });
    var ms = (hold || 1.6) * 1000;
    setTimeout(function () { midis.forEach(function (m) { noteOff(m); }); }, ms);
  }
  function arpeggiate(midis) {
    midis.forEach(function (m, i) {
      setTimeout(function () { noteOn(m, 0.9); setTimeout(function () { noteOff(m); }, 520); }, i * 360);
    });
  }

  // ---------- oscilloscope ----------
  function startScope() {
    var cv = $("scope"); if (!cv) return;
    var g = cv.getContext("2d");
    var buf = new Uint8Array(analyser.fftSize);
    (function loop() {
      requestAnimationFrame(loop);
      var w = cv.width, h = cv.height;
      analyser.getByteTimeDomainData(buf);
      g.clearRect(0, 0, w, h);
      g.lineWidth = 2; g.strokeStyle = "#05d9e8"; g.shadowBlur = 12; g.shadowColor = "#05d9e8";
      g.beginPath();
      for (var i = 0; i < buf.length; i++) {
        var x = (i / buf.length) * w;
        var y = (buf[i] / 255) * h;
        if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
      }
      g.stroke();
    })();
  }

  // ---------- keyboard ----------
  var keyEls = {};               // midi -> element
  function buildKeyboard() {
    var kb = $("keyboard");
    kb.innerHTML = "";
    keyEls = {};
    var inner = document.createElement("div"); inner.className = "keys";
    var whiteCount = 0;
    for (var midi = startMidi; midi <= startMidi + RANGE; midi++) {
      var s = ((midi % 12) + 12) % 12;
      var el = document.createElement("div");
      el.className = "key " + (BLACK[s] ? "black" : "white");
      el.setAttribute("data-midi", String(midi));
      if (BLACK[s]) {
        el.style.left = (whiteCount * WK - BK / 2) + "px";
      } else {
        el.style.left = (whiteCount * WK) + "px";
        whiteCount++;
      }
      var lbl = document.createElement("span"); lbl.className = "lbl"; lbl.textContent = midiToName(midi);
      el.appendChild(lbl);
      inner.appendChild(el);
      keyEls[midi] = el;
    }
    inner.style.width = (whiteCount * WK) + "px";
    kb.appendChild(inner);
    $("octRead").textContent = midiToName(startMidi) + " – " + midiToName(startMidi + RANGE);
    populateRootSelect();
    applyShowNames();
    repaintChordHints();
  }

  function setKeyState(midi, cls, on) {
    var el = keyEls[midi]; if (!el) return;
    el.classList.toggle(cls, !!on);
  }
  function applyShowNames() {
    $("keyboard").classList.toggle("hide-names", !$("showNames").checked);
  }

  // pointer handling on the keyboard (mouse + touch, with glide)
  var pointerDown = false;
  function midiFromEvent(e) {
    var t = e.target.closest ? e.target.closest(".key") : null;
    return t ? parseInt(t.getAttribute("data-midi"), 10) : null;
  }
  function pressKey(midi) {
    if (midi == null) return;
    if ($("harmonize").checked) {
      var ch = chordFrom(midi, currentQuality());
      ch.midis.forEach(function (m) { noteOn(m, 0.85); });
      heldGroups[midi] = ch.midis;
      showReadout(ch);
      paintChord(ch);
    } else {
      noteOn(midi, 0.9);
      heldGroups[midi] = [midi];
    }
  }
  function releaseKey(midi) {
    if (midi == null) return;
    var grp = heldGroups[midi];
    if (grp) { grp.forEach(function (m) { noteOff(m); }); delete heldGroups[midi]; }
    else noteOff(midi);
  }
  var heldGroups = {};

  function wireKeyboard() {
    var kb = $("keyboard");
    kb.addEventListener("pointerdown", function (e) {
      var m = midiFromEvent(e); if (m == null) return;
      e.preventDefault(); pointerDown = true; pressKey(m);
    });
    kb.addEventListener("pointerover", function (e) {
      if (!pointerDown) return; var m = midiFromEvent(e); if (m != null) pressKey(m);
    });
    kb.addEventListener("pointerout", function (e) {
      if (!pointerDown) return; var m = midiFromEvent(e); if (m != null) releaseKey(m);
    });
    window.addEventListener("pointerup", function () {
      if (!pointerDown) return; pointerDown = false;
      Object.keys(heldGroups).forEach(function (k) { releaseKey(parseInt(k, 10)); });
    });
  }

  // ---------- computer keyboard ----------
  var KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14, p: 15, ";": 16 };
  var downKeys = {};
  function wireComputerKeys() {
    window.addEventListener("keydown", function (e) {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      var tag = (e.target.tagName || "").toLowerCase();
      if (tag === "input" || tag === "select" || tag === "textarea") return;
      var off = KEYMAP[e.key.toLowerCase()];
      if (off == null || downKeys[e.key]) return;
      downKeys[e.key] = startMidi + off;
      pressKey(startMidi + off);
    });
    window.addEventListener("keyup", function (e) {
      var midi = downKeys[e.key];
      if (midi == null) return;
      delete downKeys[e.key];
      releaseKey(midi);
    });
  }

  // ---------- chord theory ----------
  function currentQuality() {
    var on = document.querySelector("#quality button.on");
    return on ? on.getAttribute("data-qual") : "major";
  }
  function chordFrom(root, quality) {
    var third = quality === "minor" ? 3 : 4;
    var midis = [root, root + third, root + 7];
    return {
      root: root, quality: quality, midis: midis,
      thirdSemis: third
    };
  }
  function repaintChordHints() {
    // refresh role highlights against the currently selected root (static, not playing)
    paintChord(chordFrom(selectedRoot(), currentQuality()), true);
  }
  function clearRoles() {
    Object.keys(keyEls).forEach(function (m) {
      keyEls[m].classList.remove("role1", "role3", "role5");
    });
  }
  function paintChord(ch, staticOnly) {
    clearRoles();
    setRole(ch.midis[0], "role1");
    setRole(ch.midis[1], "role3");
    setRole(ch.midis[2], "role5");
  }
  function setRole(midi, cls) { var el = keyEls[midi]; if (el) el.classList.add(cls); }

  function selectedRoot() {
    var v = parseInt($("rootSelect").value, 10);
    return isNaN(v) ? startMidi : v;
  }
  function populateRootSelect() {
    var sel = $("rootSelect");
    var prev = sel.value;
    sel.innerHTML = "";
    // offer one octave of roots so the full triad stays on-screen
    for (var m = startMidi; m <= startMidi + 12; m++) {
      var o = document.createElement("option");
      o.value = String(m); o.textContent = midiToName(m);
      sel.appendChild(o);
    }
    // keep previous if still valid, else default to the C in the middle-ish
    if (prev && sel.querySelector('option[value="' + prev + '"]')) sel.value = prev;
    else sel.value = String(startMidi);
  }

  function showReadout(ch) {
    var names = ch.midis.map(midiToName);
    var qual = ch.quality;
    var thirdLabel = qual === "minor" ? "Minor 3rd · +3 semitones" : "Major 3rd · +4 semitones";
    var verdict = qual === "major"
      ? "<b>" + names[0] + " major</b> sounds <b>bright, open, resolved</b>. Its third (<b>" + names[1] +
        "</b>) sits 4 semitones above the root."
      : "<b>" + names[0] + " minor</b> sounds <b>darker, heavier, pensive</b>. Its third (<b>" + names[1] +
        "</b>) sits 3 semitones above the root — one semitone lower than major.";
    var other = qual === "major" ? "minor" : "major";
    var otherThird = midiToName(ch.root + (qual === "major" ? 3 : 4));
    verdict += " Move that one note to <b>" + otherThird + "</b> and the same chord becomes <b>" +
      names[0] + " " + other + "</b>. The root and the 5th never change.";

    $("readout").innerHTML =
      card("ro-r1", "1st · root", names[0], "0 semitones — the note you chose. It names the chord.") +
      card("ro-r3", "3rd · the mood", names[1], thirdLabel + " — this note decides bright vs dark.") +
      card("ro-r5", "5th · the anchor", names[2], "Perfect 5th · +7 semitones — identical in major & minor.") +
      '<div class="ro-verdict">' + verdict + "</div>";
  }
  function card(cls, role, note, desc) {
    return '<div class="ro-card ' + cls + '"><div class="role">' + role +
      '</div><div class="note">' + note + '</div><div class="desc">' + desc + "</div></div>";
  }

  function currentTheoryChord() { return chordFrom(selectedRoot(), currentQuality()); }

  // ---------- presets ----------
  var PRESETS = [
    { id: "neon-lead", label: "Neon Lead", note: "cutting saw", wave: "sawtooth", attack: 0.01, decay: 0.15, sustain: 0.7, release: 0.25, filterType: "lowpass", cutoff: 2800, q: 9, space: 0.18 },
    { id: "synthwave-pad", label: "Synthwave Pad", note: "slow & lush", wave: "sawtooth", attack: 0.6, decay: 0.4, sustain: 0.85, release: 1.2, filterType: "lowpass", cutoff: 1500, q: 3, space: 0.42 },
    { id: "deep-bass", label: "Deep Bass", note: "sub & punchy", wave: "square", attack: 0.005, decay: 0.12, sustain: 0.5, release: 0.18, filterType: "lowpass", cutoff: 700, q: 6, space: 0.05 },
    { id: "glass-pluck", label: "Glass Pluck", note: "short & bright", wave: "triangle", attack: 0.002, decay: 0.28, sustain: 0.0, release: 0.3, filterType: "highpass", cutoff: 600, q: 2, space: 0.28 },
    { id: "hollow-bell", label: "Hollow Bell", note: "ringing", wave: "sine", attack: 0.005, decay: 0.6, sustain: 0.2, release: 0.9, filterType: "bandpass", cutoff: 1300, q: 10, space: 0.5 },
    { id: "acid-buzz", label: "Acid Buzz", note: "screaming resonance", wave: "sawtooth", attack: 0.005, decay: 0.1, sustain: 0.4, release: 0.12, filterType: "lowpass", cutoff: 1100, q: 19, space: 0.12 }
  ];
  function buildPresets() {
    var box = $("presets");
    box.innerHTML = "";
    PRESETS.forEach(function (p) {
      var b = document.createElement("button");
      b.className = "preset"; b.setAttribute("data-id", p.id);
      b.innerHTML = "<span>" + p.label + "</span><small>" + p.note + "</small>";
      b.addEventListener("click", function () { applyPreset(p); });
      box.appendChild(b);
    });
  }
  function applyPreset(p) {
    ensureCtx();
    P.wave = p.wave; P.attack = p.attack; P.decay = p.decay; P.sustain = p.sustain;
    P.release = p.release; P.filterType = p.filterType; P.cutoff = p.cutoff; P.q = p.q; P.space = p.space;
    // reflect in the UI
    setActive("#waveGrid .wave", "data-wave", P.wave);
    setActive("#filterType button", "data-ft", P.filterType);
    setSlider("attack", P.attack); setSlider("decay", P.decay); setSlider("sustain", P.sustain);
    setSlider("release", P.release); setSlider("cutoff", P.cutoff); setSlider("q", P.q); setSlider("space", P.space);
    if (delaySend) delaySend.gain.value = P.space;
    document.querySelectorAll("#presets .preset").forEach(function (b) {
      b.classList.toggle("on", b.getAttribute("data-id") === p.id);
    });
    refreshLabels();
  }
  function setActive(sel, attr, val) {
    document.querySelectorAll(sel).forEach(function (b) {
      b.classList.toggle("on", b.getAttribute(attr) === val);
    });
  }
  function setSlider(id, val) { var el = $(id); if (el) el.value = val; }

  // ---------- control wiring ----------
  function refreshLabels() {
    $("vAttack").textContent = (+P.attack).toFixed(2) + "s";
    $("vDecay").textContent = (+P.decay).toFixed(2) + "s";
    $("vSustain").textContent = (+P.sustain).toFixed(2);
    $("vRelease").textContent = (+P.release).toFixed(2) + "s";
    $("vCutoff").textContent = Math.round(P.cutoff) + " Hz";
    $("vQ").textContent = (+P.q).toFixed(1);
    $("vSpace").textContent = (+P.space).toFixed(2);
    $("vVol").textContent = (+P.volume).toFixed(2);
  }
  function clearPresetSelection() {
    document.querySelectorAll("#presets .preset.on").forEach(function (b) { b.classList.remove("on"); });
  }
  function wireControls() {
    // waveforms
    document.querySelectorAll("#waveGrid .wave").forEach(function (b) {
      b.addEventListener("click", function () {
        P.wave = b.getAttribute("data-wave");
        setActive("#waveGrid .wave", "data-wave", P.wave);
        clearPresetSelection(); ensureCtx();
      });
    });
    // filter type
    document.querySelectorAll("#filterType button").forEach(function (b) {
      b.addEventListener("click", function () {
        P.filterType = b.getAttribute("data-ft");
        setActive("#filterType button", "data-ft", P.filterType);
        clearPresetSelection();
      });
    });
    // ADSR + filter sliders
    var sliders = ["attack", "decay", "sustain", "release", "cutoff", "q", "space"];
    sliders.forEach(function (id) {
      $(id).addEventListener("input", function () {
        var key = id === "cutoff" ? "cutoff" : id;
        P[key] = parseFloat(this.value);
        if (id === "space" && delaySend) delaySend.gain.value = P.space;
        clearPresetSelection(); refreshLabels();
      });
    });
    // master volume
    $("volume").addEventListener("input", function () {
      P.volume = parseFloat(this.value);
      if (master) master.gain.setTargetAtTime(P.volume, ctx.currentTime, 0.01);
      refreshLabels();
    });
    // octave shift
    $("octDown").addEventListener("click", function () { shiftOctave(-12); });
    $("octUp").addEventListener("click", function () { shiftOctave(12); });
    $("showNames").addEventListener("change", applyShowNames);

    // theory controls
    document.querySelectorAll("#quality button").forEach(function (b) {
      b.addEventListener("click", function () {
        setActive("#quality button", "data-qual", b.getAttribute("data-qual"));
        repaintChordHints();
      });
    });
    $("rootSelect").addEventListener("change", repaintChordHints);
    $("playChord").addEventListener("click", function () {
      var ch = currentTheoryChord(); showReadout(ch); paintChord(ch); playChord(ch.midis, 1.8);
    });
    $("arpChord").addEventListener("click", function () {
      var ch = currentTheoryChord(); showReadout(ch); paintChord(ch); arpeggiate(ch.midis);
    });
  }
  function shiftOctave(delta) {
    var next = startMidi + delta;
    if (next < 12 || next > 96) return;        // keep within sane MIDI range
    startMidi = next;
    buildKeyboard();
  }

  // ---------- boot ----------
  function init() {
    buildKeyboard();
    buildPresets();
    wireKeyboard();
    wireComputerKeys();
    wireControls();
    refreshLabels();
    // first paint of the readout so the lesson isn't empty
    showReadout(currentTheoryChord());
    repaintChordHints();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
