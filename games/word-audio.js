/* Shared word recordings, browser speech, and question replays. */
(function () {
  'use strict';

  const audioRoot = new URL('../assets/word-audio/', document.currentScript.src);
  const unlockURL = new URL('unlock.wav', audioRoot).href;
  const library = window.WORD_AUDIO_PROFILES;
  const profileFiles = new Set(library?.files);
  const accentNames = {
    google: '預設（Google）', us: '美式', gb: '英式', au: '澳式', in: '印度口音'
  };
  const storageKey = 'sgWordAudioProfile';
  const hint = '用 Google 英文發音。裝置未提供 Google 語音時，會用內建英文語音。';
  const player = document.createElement('audio');
  player.preload = 'auto';
  player.setAttribute('playsinline', '');
  const synth = window.speechSynthesis;
  const Utterance = window.SpeechSynthesisUtterance;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const maxQuestionReads = 3;
  const questionProgress = new WeakMap();
  const url = new URL(location.href);
  const validProfile = value => value === 'google' || /^(us|gb|au|in)-(male|female)$/.test(value);
  const inURL = url.searchParams.get('voice');
  let profile = validProfile(inURL) ? inURL : 'google';
  if (!validProfile(inURL)) {
    try {
      const stored = localStorage.getItem(storageKey);
      if (validProfile(stored)) profile = stored;
    } catch (_) {}
  }

  let current = null, repetition = null, primer = null, unlocked = false;
  let voices = [], speechPrimed = false, warmup = null, lastCancel = -Infinity;
  let gameContext = () => null, voiceGain = null;
  const wordKey = value => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const has = (obj, key) => !!obj && Object.prototype.hasOwnProperty.call(obj, key);

  function loadVoices() {
    try { voices = synth?.getVoices() || []; } catch (_) {}
  }
  loadVoices();
  synth?.addEventListener('voiceschanged', loadVoices);

  function setProfile(value) {
    if (!validProfile(value) || value === profile) return;
    stop();
    profile = value;
    try { localStorage.setItem(storageKey, value); } catch (_) {}
    // Keep a direct game link and its reloads consistent with changes in the setup screen.
    const here = new URL(location.href);
    if (here.searchParams.has('voice')) {
      here.searchParams.set('voice', value);
      try { history.replaceState(history.state, '', here); } catch (_) {}
    }
  }

  function mountVoicePicker(host) {
    const details = document.createElement('details');
    details.className = 'sg-voice-picker';
    const summary = document.createElement('summary');
    const controls = document.createElement('div');
    controls.className = 'sg-voice-controls';
    function makeSelect(label, choices) {
      const field = document.createElement('label');
      const select = document.createElement('select');
      field.append(label, select);
      for (const [value, text] of choices) select.add(new Option(text, value));
      controls.append(field);
      return select;
    }
    const accent = makeSelect('口音', Object.entries(accentNames));
    accent.options[0].title = hint;
    const gender = makeSelect('聲音', [['female', '女聲'], ['male', '男聲']]);
    const [initialAccent, initialGender] = profile.split('-');
    accent.value = initialAccent;
    gender.value = initialGender || 'female';
    function sync() {
      gender.disabled = accent.value === 'google';
      summary.textContent = '題目發音 · ' + accentNames[accent.value] +
        (gender.disabled ? '' : gender.selectedOptions[0].text);
    }
    controls.addEventListener('change', () => {
      setProfile(accent.value === 'google' ? 'google' : accent.value + '-' + gender.value);
      sync();
    });
    sync();
    details.append(summary, controls);
    host.append(details);
  }

  function clearPlayer() {
    player.onended = player.onerror = player.onplaying = player.onwaiting = null;
    player.pause();
  }

  function cancelSpeech() {
    if (!synth || (!synth.speaking && !synth.pending)) return;
    lastCancel = performance.now();
    try { synth.cancel(); } catch (_) {}
  }

  function unlock() {
    if (!speechPrimed && synth && Utterance) {
      try {
        warmup = new Utterance(' ');
        warmup.lang = 'en-US';
        warmup.volume = 0;
        const silent = warmup;
        warmup.onend = () => { if (warmup === silent) warmup = null; };
        warmup.onerror = event => {
          if (warmup !== silent) return;
          warmup = null;
          if (event.error === 'not-allowed') speechPrimed = false;
        };
        synth.resume();
        synth.speak(warmup);
        speechPrimed = true;
      } catch (_) { warmup = null; }
    }
    if (unlocked || current || primer) return;
    const id = {};
    primer = id;
    clearPlayer();
    player.src = unlockURL;
    player.playbackRate = 1;
    function release(success) {
      if (primer !== id) return;
      primer = null;
      if (success) unlocked = true;
    }
    player.onplaying = () => release(true);
    player.onerror = () => release(false);
    try { player.play()?.then(() => release(true), () => release(false)); }
    catch (_) { release(false); }
  }

  function clipURL(word, voiceProfile) {
    const manifest = window.WORD_AUDIO_MANIFEST;
    if (!has(manifest?.words, word)) return null;
    const file = manifest.words[word];
    const variant = has(library?.profiles, voiceProfile) && profileFiles.has(file) && library.profiles[voiceProfile];
    if (voiceProfile !== 'us-female' && !variant) return null;
    const url = new URL((variant ? variant.directory : 'marin/') + file, audioRoot);
    url.searchParams.set('v', variant ? variant.version : manifest.version);
    return url.href;
  }

  function boostRecording(louder) {
    const ctx = gameContext();
    // Leave iOS and file previews on the native player. Connecting the media element
    // can otherwise put Safari's speech engine and the recorded player in the same session.
    if (!voiceGain && louder && !ios && location.protocol !== 'file:' && ctx?.state === 'running') {
      try {
        const gain = ctx.createGain();
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -3;
        limiter.knee.value = 0;
        limiter.ratio.value = 20;
        gain.connect(limiter).connect(ctx.destination);
        ctx.createMediaElementSource(player).connect(gain);
        voiceGain = gain;
      } catch (_) {}
    }
    if (voiceGain) voiceGain.gain.value = louder ? 1.45 : 1;
  }

  function startClip(request, url, done, timeout) {
    primer = null;
    clearPlayer();
    boostRecording(request.options.louder || !!request.round);
    player.volume = 1;
    let timer, started = false;
    const cleanup = () => { clearTimeout(timer); clearPlayer(); };
    const result = success => { if (request.cleanup === cleanup) done(success); };
    const watch = delay => {
      clearTimeout(timer);
      timer = setTimeout(() => result(false), delay);
    };
    request.cleanup = cleanup;
    player.onended = () => {
      if (player.ended && player.currentSrc === url) result(started && player.currentTime > 0);
    };
    player.onerror = () => { if (player.error && player.src === url) result(false); };
    player.onplaying = () => {
      if (current !== request || player.currentSrc !== url) return;
      started = unlocked = true;
      window.GameMusic?.setVoiceActive(true);
      const remaining = (player.duration - player.currentTime) * 1000;
      watch(request.word && Number.isFinite(remaining) ? Math.max(1500, remaining + 1800) : timeout);
    };
    player.onwaiting = () => { if (request.word && started) watch(1800); };
    player.src = url;
    // Word recordings already have the intended reading speed baked into the file.
    player.playbackRate = 1;
    watch(timeout);
    try { player.play()?.catch(() => result(false)); }
    catch (_) { result(false); }
  }

  function speak(request, voice, done, musicSuspension) {
    const text = request.options.speechText ?? request.word;
    let timer, delay, utterance, started = false, ended = false;
    const cleanup = () => {
      clearTimeout(timer);
      clearTimeout(delay);
      if (utterance) {
        utterance.onstart = utterance.onend = utterance.onerror = null;
        if (!ended) cancelSpeech();
      }
    };
    const result = success => {
      if (request.cleanup !== cleanup) return;
      ended = success;
      done(success);
    };
    request.cleanup = cleanup;
    const ctx = gameContext();
    function say() {
      if (request.cleanup !== cleanup) return;
      try {
        utterance = new Utterance(text);
        utterance.lang = 'en-US';
        utterance.rate = request.options.rate ?? .85;
        utterance.volume = 1;
        if (voice) utterance.voice = voice;
        utterance.onstart = () => {
          started = true;
          if (!ios) window.GameMusic?.setVoiceActive(true);
          clearTimeout(timer);
          timer = setTimeout(() => result(false), Math.max(4000, text.length * 120));
        };
        utterance.onend = event => result(started || event.elapsedTime > 0);
        utterance.onerror = event => {
          if (event.error === 'not-allowed') speechPrimed = false;
          result(false);
        };
        synth.resume();
        synth.speak(utterance);
      } catch (_) { result(false); }
    }
    function queue() {
      if (request.cleanup !== cleanup) return;
      // WebKit can swallow speak() immediately after cancelling a previous request.
      const wait = 80 - (performance.now() - lastCancel);
      if (wait > 0) delay = setTimeout(say, wait);
      else say();
    }
    timer = setTimeout(() => result(false), 2400);
    request.usingSpeech = ios;
    if (ios && ctx && ctx.state !== 'closed' && !request.suspended) {
      // Keep the session free while switching from Google to device speech.
      request.context = ctx;
      request.suspended = ctx.suspend().catch(() => {});
    }
    if (musicSuspension || request.suspended) {
      Promise.all([musicSuspension, request.suspended]).then(queue);
    } else {
      queue();
    }
  }

  function releaseSpeechContext(request) {
    request.usingSpeech = false;
    const ctx = request.context;
    request.context = request.suspended = null;
    if (ctx && ctx.state !== 'closed') ctx.resume().catch(() => {});
  }

  function releaseAttempt(request) {
    const cleanup = request.cleanup;
    request.cleanup = null;
    cleanup?.();
  }

  function finish(request, reason) {
    if (current !== request) return;
    current = null;
    releaseAttempt(request);
    releaseSpeechContext(request);
    window.GameMusic?.setVoiceActive(false);
    request.options.onActive?.(false);
    const round = request.round;
    if (round && repetition === round) {
      if (reason === 'ended') {
        if (round.progress.reads < maxQuestionReads) round.progress.reads++;
        if (round.progress.reads < maxQuestionReads) {
          round.timer = setTimeout(() => playRound(round), 1000);
        }
      } else if (reason === 'error') {
        round.failed.clear(); // A later manual click can retry after a temporary outage.
      }
    }
    request.options.onend?.(reason);
  }

  function stop(force = false) {
    clearTimeout(repetition?.timer);
    repetition = null;
    if (current) finish(current, 'cancelled');
    if (force) {
      primer = null;
      clearPlayer();
      warmup = null;
      cancelSpeech();
    }
  }

  function canPlay(round) {
    return !document.hidden && (!round?.options.isCurrent || round.options.isCurrent());
  }

  function startWord(word, options, round = null) {
    if (!word || !canPlay(round)) return false;
    const key = wordKey(word);
    const selected = options.profile || profile;
    const recording = clipURL(key, selected);
    const builtin = clipURL(key, 'us-female');
    // iOS system speech interrupts the mix. Prefer a playable recording during a game.
    const preferBuiltin = ios && window.GameMusic?.hasActiveMusic?.();
    const failed = round?.failed || new Set();
    const request = {word, options, round, cleanup: null};
    current = request;
    options.onActive?.(true);

    function tryNext() {
      if (current !== request) return;
      if (!canPlay(round)) { finish(request, 'cancelled'); return; }
      if (recording && !failed.has('recording')) {
        attempt('recording', recording, null);
        return;
      }
      if (preferBuiltin && builtin && builtin !== recording && !failed.has('builtin')) {
        attempt('builtin', builtin, null);
        return;
      }
      if (synth && Utterance) {
        // Voice lists may be empty on initial load and arrive later on voiceschanged.
        const english = voices.filter(voice => /^en(?:[-_]|$)/i.test(voice.lang));
        const google = english.find(voice => /^Google US English$/i.test(voice.name));
        const local = english.filter(voice => voice !== google && voice.localService);
        const device = local.find(voice => /^en[-_]US$/i.test(voice.lang)) || local[0] ||
          english.find(voice => voice !== google && /^en[-_]US$/i.test(voice.lang));
        if (google && !failed.has('google')) { attempt('google', null, google); return; }
        if (!failed.has('device') && (device || !google)) { attempt('device', null, device); return; }
      }
      if (builtin && builtin !== recording && !failed.has('builtin')) {
        attempt('builtin', builtin, null);
        return;
      }
      finish(request, 'error');
    }

    function attempt(source, url, voice) {
      options.onSource?.(source);
      const needsSilence = ios && !url;
      const musicSuspension = window.GameMusic?.setVoiceActive(needsSilence, needsSilence);
      function complete(success) {
        if (current !== request) return;
        releaseAttempt(request);
        if (success) finish(request, 'ended');
        else {
          failed.add(source);
          tryNext();
        }
      }
      if (url) {
        releaseSpeechContext(request);
        startClip(request, url, complete, 2200);
      } else {
        speak(request, voice, complete, musicSuspension);
      }
    }

    tryNext();
    return true;
  }

  function play(word, options = {}) {
    stop();
    return startWord(String(word ?? '').trim(), options);
  }

  function playRound(round, manual = false) {
    if (repetition !== round) return;
    if (!canPlay(round)) { stop(); return; }
    if (!manual && round.progress.reads >= maxQuestionReads) return;
    startWord(round.word, round.options, round);
  }

  function question(word, options = {}) {
    stop();
    const key = options.key;
    let progress = key && questionProgress.get(key);
    if (!progress) {
      progress = { reads: 0 };
      if (key) questionProgress.set(key, progress);
    }
    const round = { word: String(word ?? '').trim(), options: {...options, profile}, progress, failed: new Set(), timer: null };
    repetition = round;
    if (progress.reads >= maxQuestionReads) return;
    if (options.delay) round.timer = setTimeout(() => playRound(round), options.delay);
    else playRound(round);
  }

  function replay(word, options = {}) {
    const round = repetition;
    if (round && wordKey(round.word) === wordKey(word) && canPlay(round)) {
      clearTimeout(round.timer);
      if (current) finish(current, 'cancelled');
      playRound(round, true);
    } else {
      play(word, {...options, louder: true});
    }
  }

  // Word and sentence recordings share playback permission and interrupt each other.
  function playClip(url, options = {}, timeout = 15000) {
    stop();
    const request = {options, cleanup: null};
    current = request;
    startClip(request, url, success => finish(request, success ? 'ended' : 'error'), timeout);
    return true;
  }

  function bindReplay(button,replay,{maxTouchMovement=8,allowMovingTarget=false}={}){
    button.addEventListener('click',replay);
    const touches=new Map();
    const moved=(touch,start)=>Math.hypot(touch.clientX-start.x,touch.clientY-start.y)>maxTouchMovement;
    button.addEventListener('touchstart',event=>{
      for(const touch of event.changedTouches){
        if(button.contains(touch.target)){
          touches.set(touch.identifier,{x:touch.clientX,y:touch.clientY,multiple:event.touches.length>1,moved:false});
        }
      }
    },{passive:true});
    button.addEventListener('touchmove',event=>{
      for(const touch of event.changedTouches){
        const start=touches.get(touch.identifier);
        if(start&&moved(touch,start))start.moved=true;
      }
    },{passive:true});
    button.addEventListener('touchend',event=>{
      const multipleTouches=event.touches.length+event.changedTouches.length>1;
      let shouldReplay=false;
      for(const touch of event.changedTouches){
        const start=touches.get(touch.identifier);
        touches.delete(touch.identifier);
        if(!start||(!start.multiple&&!multipleTouches))continue;
        // 多指操作可能沒有 click。取消預設動作，避免同一個手勢重播兩次。
        if(event.cancelable)event.preventDefault();
        if(start.moved||moved(touch,start))continue;
        if(allowMovingTarget||button.contains(document.elementFromPoint(touch.clientX,touch.clientY)))shouldReplay=true;
      }
      if(shouldReplay&&button.isConnected&&!button.disabled)replay(event);
    },{passive:false});
    button.addEventListener('touchcancel',event=>{
      for(const touch of event.changedTouches)touches.delete(touch.identifier);
    },{passive:true});
  }
  // Capture reaches real buttons even where game handlers stop propagation.
  document.addEventListener('click', event => {
    if (event.isTrusted && event.target instanceof Element && event.target.closest('button')) unlock();
  }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) stop(true); });
  document.addEventListener('game-data-ready', () => stop());
  window.addEventListener('pagehide', () => stop(true));
  window.WordAudio = {
    play, playClip, question, replay, stop, unlock, bindReplay, mountVoicePicker, setProfile,
    get profile() { return profile; },
    setAudioContext(getter) { gameContext = getter; },
    holdsContext: () => !!current?.usingSpeech,
    isPlaying: () => current !== null
  };
})();
