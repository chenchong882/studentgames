(() => {
  'use strict';
  const el = id => document.getElementById(id);
  const showFailure = message => { el('fault').textContent = message; el('fault').hidden = false; };
  if (![window.THREE, window.ClassicCourses, window.ClassicLandscapes, window.ClassicExtraWorlds,
        window.ClassicCity, window.ClassicDrive, window.ClassicRivals, window.ClassicKartArt,
        window.ClassicGates, window.ClassicKartListening, window.RoundReview, window.GameData, window.WORD_BANK].every(Boolean)) {
    showFailure('賽道資料未載入完整，請重新整理。');
    return;
  }
  const drive = ClassicDrive, tracks = ClassicCity.tracks, cfg = drive.config;
  const stage = el('stage'), view = el('view');
  let track = ClassicCity.track, scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(52, 1, .12, 1100);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: view, antialias: true, powerPreference: 'high-performance', alpha: false });
  }
  catch (_) {
    showFailure('瀏覽器無法開啟 WebGL。請開啟硬體加速，再重新整理賽道。');
    return;
  }
  ClassicCity.build(scene, track);
  let gates = ClassicGates.build(scene, track);
  const racers = new THREE.Group();
  scene.add(racers);
  const model = ClassicKartArt.create(racers);
  const LAPS = 3, step = cfg.fixedStep;
  const lapLabels = ['第一圈', '第二圈', '最後一圈'];
  const reverseLimit = 3, reverseMinSpeed = .8, recoveryDuration = 1.25;
  const finishWait = 10;
  const activePhases = ['matching', 'countdown', 'race', 'finishing'];
  const rivalGroup = new THREE.Group();
  const rivalViews = new Map(), orderRows = new Map();
  racers.add(rivalGroup);
  rivalGroup.visible = false;
  let rivals = [], displayedOrder = '';
  let playerFinishedAt = null, finishDeadline = null;
  const difficultyNames = { normal: '普通', hard: '困難' };
  const courseChoice = el('course-choice');
  for (const course of tracks) courseChoice.add(new Option(course.level ? course.level + "・" + course.name : course.name, course.id));
  let courseBag = [], lastCourse = null;
  let matchElapsed = 0, arrivalTimes = [], joined = 0;
  const matchConfirmationTime = 1.35;

  function drawCourse() {
    const specified = tracks.find(course => course.id === courseChoice.value);
    if (specified) {
      courseBag = [];
      lastCourse = specified;
      return specified;
    }
    if (!courseBag.length) courseBag = tracks.filter(course => !course.level);
    const candidates = courseBag.filter(course => course !== lastCourse);
    const options = candidates.length ? candidates : courseBag;
    lastCourse = options[Math.floor(Math.random() * options.length)];
    courseBag.splice(courseBag.indexOf(lastCourse), 1);
    return lastCourse;
  }

  function changeCourse(next) {
    if (next === track) return;
    scene.remove(racers);
    const resources = new Set([scene.background]);
    scene.traverse(object => {
      if (object.isInstancedMesh) resources.add(object);
      if (object.geometry) resources.add(object.geometry);
      if (!object.material) return;
      for (const material of [].concat(object.material)) {
        if (resources.has(material)) continue;
        resources.add(material);
        for (const value of Object.values(material)) {
          if (value?.isTexture) resources.add(value);
        }
      }
    });
    for (const resource of resources) resource?.dispose?.();
    scene.clear();
    renderer.renderLists.dispose();
    scene = new THREE.Scene();
    track = next;
    ClassicCity.build(scene, track);
    gates = ClassicGates.build(scene, track);
    scene.add(racers);
    rebuildMap();
  }
  const boostLabels = { launch: '起步衝刺', mini: '小噴', tank: '氮氣' };
  const launchButton = el('launch-button'), driftButton = el('drift-button');
  let difficulty = 'normal', launchArmed = false, launchUsed = false;
  let car = drive.create(track.sample(0)), renderCar = { ...car }, previousPose = { x: car.x, z: car.z, yaw: car.yaw };
  let phase = 'grid', beforePause = 'grid', modalKind = '', elapsed = 0, countdown = 3;
  let progress = 0, projection = track.project(car.x, car.z, 0), gateIndex = 0, deck = [], correct = 0;
  let question = null, feedbackTime = 0, goTime = 0, cameraMode = 0, dirty = true, accum = 0, last = 0;
  let reverseTime = 0, recoveryTime = 0, announcedLap = 0, lapAnnouncementTime = 0;
  const recoveryNotice = el('recovery-notice'), lapAnnouncement = el('lap-announcement');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const textMode = document.querySelector('input[name="question-mode"][value="text"]');
  const pictureMode = el('question-mode-listening'), questionModeNote = el('question-mode-note');
  const questionPanel = el('question'), questionCap = el('question-cap'), prompt = el('prompt');
  const choiceLabels = [...el('choices').children], replayWord = el('replay-word');
  const textQuestionHint = '開進正確的英文門，答對得氮氣';
  const pictureQuestionHint = '聽單字，開進對應的圖片門';
  let questionMode = 'text';
  const maxRatio = Math.min(window.devicePixelRatio || 1, 2);
  let pixelLimit = Math.min(maxRatio, 1.5), slowFrames = 0, smoothTime = 0;
  const keys = new Set(), pointers = new Map(), inputs = { autoMini: true }, requested = {}, inputEvents = [];
  const steeringPad = document.querySelector('.touch-steering');
  const steeringButtons = { left: steeringPad.querySelector('[data-drive="left"]'), right: steeringPad.querySelector('[data-drive="right"]') };
  const steeringSources = new Map();
  let steeringDirection = null;
  const touchInputs = { autoThrottle: true }, touchLayout = matchMedia('(any-pointer:coarse),(max-width:700px)');
  let touchDriving = matchMedia('(pointer:coarse),(max-width:700px)').matches;
  const phoneInPortrait = GameOrientation.blocked;
  const keyMap = { ArrowUp: 'throttle', ArrowDown: 'brake', ArrowLeft: 'left', ArrowRight: 'right',
    ShiftLeft: 'drift', ShiftRight: 'drift', ControlLeft: 'nitro', ControlRight: 'nitro' };
  const pressed = name => steeringButtons[name] ? name === steeringDirection :
    Object.keys(keyMap).some(key => keyMap[key] === name && keys.has(key)) || [...pointers.values()].some(b => b.dataset.drive === name);

  // The latest direction wins. Lifting that finger/key restores any direction still held.
  // A pointer in the middle stays captured with a null direction until it moves or lifts.
  function setSteering(source, direction) {
    if (steeringSources.get(source) === direction) return;
    steeringSources.delete(source);
    if (direction !== undefined) steeringSources.set(source, direction);
    const previous = steeringDirection;
    steeringDirection = null;
    for (const held of steeringSources.values()) {
      if (held) steeringDirection = held;
    }
    if (steeringDirection === previous) return;
    if (previous) {
      steeringButtons[previous].classList.remove('held');
      recordInput(previous);
    }
    if (steeringDirection) {
      steeringButtons[steeringDirection].classList.add('held');
      recordInput(steeringDirection);
    }
  }

  function holdButton(source, button) {
    const before = pointers.get(source);
    if (button === before) return;
    if (button) pointers.set(source, button);
    else pointers.delete(source);
    for (const b of [before, button]) {
      if (!b) continue;
      b.classList.toggle('held', [...pointers.values()].includes(b));
      recordInput(b.dataset.drive);
    }
  }

  function recordInput(name) {
    if (!name)
      return;
    const down = pressed(name);
    if (down === !!requested[name])
      return;
    requested[name] = down;
    if (phase === 'countdown' && name === 'throttle')
      launchArmed = down && countdown <= cfg.launchLead;
    if (phase === 'race')
      inputEvents.push({ name, down, time: performance.now() });
  }
  // Preserve a quick throttle lift or Shift tap even when both DOM events land
  // between two renders. Each edge reaches a distinct 120 Hz physics tick.

  function readInputs(wallTime) {
    if (!inputEvents.length || inputEvents[0].time > wallTime)
      return;
    const consumed = new Set();
    let throttlePressed = false;
    for (const event of inputEvents) {
      if (event.time > wallTime || consumed.has(event.name))
        break;
      inputs[event.name] = event.down;
      if (event.name === 'throttle' && event.down)
        throttlePressed = true;
      consumed.add(event.name);
    }
    inputEvents.splice(0, consumed.size);
    if (throttlePressed && elapsed <= cfg.launchGrace)
      tryLaunch();
  }

  function clearInputs() {
    launchArmed = false;
    keys.clear();
    pointers.clear();
    steeringSources.clear();
    steeringDirection = null;
    inputEvents.length = 0;
    for (const name of Object.values(keyMap))
      inputs[name] = requested[name] = false;
    document.querySelectorAll('#touch .held').forEach(b => b.classList.remove('held'));
  }
  let words = ClassicGates.prepare(WORD_BANK.getWords());
  let nextPayload, hasNextPayload = false;

  function syncQuestionModes() {
    const meanings = new Set();
    const uniqueMeanings = words.filter(entry => {
      const meaning = entry.chinese.toLocaleLowerCase();
      if (meanings.has(meaning)) return false;
      meanings.add(meaning);
      return true;
    });
    const pictures = ClassicGates.pictureWords(words);
    textMode.disabled = uniqueMeanings.length < 3;
    pictureMode.disabled = pictures.length < 3;
    if (textMode.disabled && !pictureMode.disabled) pictureMode.checked = true;
    if (pictureMode.disabled && !textMode.disabled) textMode.checked = true;
    questionModeNote.textContent = pictureMode.disabled ? '聽音選圖需要至少 3 個可辨識圖案。'
      : textMode.disabled ? '中文選字需要至少 3 種不同的中文意思。' : '';
    questionModeNote.hidden = !questionModeNote.textContent;
    return textMode.disabled ? (pictureMode.disabled ? uniqueMeanings : pictures) : words;
  }

  function applyLesson(raw) {
    if (phase !== 'grid' && phase !== 'finished') {
      nextPayload = raw;
      hasNextPayload = true;
      return;
    }
    hasNextPayload = false;
    nextPayload = undefined;
    const payload = GameData.prepare(raw);
    words = ClassicGates.prepare(payload.words);
    GameData.report(payload, syncQuestionModes(), 3, '#lesson', '每座門有 3 個不同選項。');
    el('start').disabled = !GameData.ready();
    if (raw) {
      el('hub').href = '../index.html#lessonData=' + encodeURIComponent(JSON.stringify(raw));
    }
  }
  const incoming = new URLSearchParams(location.hash.slice(1)).get('lessonData');
  if (incoming !== null) {
    try {
      applyLesson(JSON.parse(incoming));
    }
    catch (_) {
      applyLesson(null);
    }
  }
  window.addEventListener('message', e => {
    if (e.data?.type === 'KART_DATA' || e.data?.type === 'CLASSIC_KART_DATA')
      applyLesson(e.data.payload);
  });
  const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
  const wrapAngle = n => Math.atan2(Math.sin(n), Math.cos(n));
  const timeText = t => {
    const n = Math.floor(t * 100);
    return Math.floor(n / 6000) + ':' + String(Math.floor(n / 100) % 60).padStart(2, '0') + '.' + String(n % 100).padStart(2, '0');
  };
  const music = el('race-music'), musicLevel = .16;
  const duckedEngineLevel = .24;
  const lobbyMusic = music.getAttribute('src');
  const courseMusic = {
    dunes: ['../assets/music/Desert Dash 2000.mp3'],
    metro: ['../assets/music/Neon City Dash.mp3'],
    giant: ['../assets/music/Toy Kart Adventure.mp3'],
    beach: ['../assets/music/Neon Kart Dreams.mp3', '../assets/music/Neon Kart Dreams (1).mp3']
  };
  const remainingSongs = new Map();
  let raceMusic = lobbyMusic;
  GameMusic.setVolume(music, musicLevel);
  let ctx = null, motor = null, audioRequested = false, questionDucked = false;
  let leaving = false;
  const listening = ClassicKartListening.create({ setDucked: setQuestionDucked });
  WordAudio.mountVoicePicker(el('voice-picker'));
  RoundReview.setAudioContext(() => ctx);

  function setQuestionDucked(active) {
    questionDucked = active;
    motor?.setVolume(active ? duckedEngineLevel : 1);
  }

  function canPlayAudio() {
    return audioRequested && !leaving && !document.hidden && !phoneInPortrait();
  }

  function resumeAudioContext() {
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed' || WordAudio.holdsContext()) return;
    ctx.resume().catch(() => { });
  }

  function unlock() {
    if (leaving) return;
    audioRequested = true;
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio)
        return;
      ctx ??= new Audio();
      resumeAudioContext();
    }
    catch (_) { }
  }

  function drawRaceMusic(courseId) {
    const songs = courseMusic[courseId];
    if (!songs) return lobbyMusic;
    if (songs.length === 1) return songs[0];
    let bag = remainingSongs.get(courseId);
    if (!bag?.length) {
      bag = songs.slice();
      remainingSongs.set(courseId, bag);
    }
    return bag.splice(Math.floor(Math.random() * bag.length), 1)[0];
  }

  function playMusic(src) {
    if (leaving) return;
    if (music.getAttribute('src') !== src) {
      GameMusic.pause(music);
      music.setAttribute('src', src);
    }
    GameMusic.play(music);
  }

  function syncAudio() {
    const audible = canPlayAudio();
    const driving = phase === 'countdown' || phase === 'race';
    if (audible && (phase === 'grid' || activePhases.includes(phase))) {
      resumeAudioContext();
      playMusic(phase === 'grid' ? lobbyMusic : raceMusic);
    } else {
      GameMusic.pause(music);
    }
    if (!audible || !ctx || !driving) {
      if (motor)
        motor.stop();
      motor = null;
      return;
    }
    if (!motor) {
      motor = KartDriveAudio.create(ctx);
      motor.setVolume(questionDucked ? duckedEngineLevel : 1);
    }
  }

  function stopPageAudio() {
    if (leaving) return;
    leaving = true;
    audioRequested = false;
    listening.stop();
    motor?.stop();
    motor = null;
    if (ctx && ctx.state !== 'closed') ctx.suspend().catch(() => { });
  }

  function beep(hz, duration, delay = 0) {
    if (leaving || !ctx || ctx.state !== 'running')
      return;
    const osc = ctx.createOscillator(), volume = ctx.createGain(), t = ctx.currentTime + delay;
    osc.type = 'triangle';
    osc.frequency.value = hz;
    volume.gain.setValueAtTime(.0001, t);
    volume.gain.exponentialRampToValueAtTime(.095, t + .01);
    volume.gain.exponentialRampToValueAtTime(.0001, t + duration);
    osc.connect(volume);
    volume.connect(ctx.destination);
    osc.onended = () => { osc.disconnect(); volume.disconnect(); };
    osc.start(t);
    osc.stop(t + duration + .01);
  }
  document.addEventListener('click', event => {
    if (!event.isTrusted || phase !== 'grid' || audioRequested || leaving ||
      event.target.closest?.('#hub, #grid-hub, #orientation-hub, #race-confirm')) return;
    unlock();
    syncAudio();
  });

  function retryAudioAfterInput(event) {
    // Driving gestures may still unlock audio after the initial resume was blocked.
    if (!event.isTrusted || event.repeat || event.key === 'Escape' ||
      !activePhases.includes(phase) || !canPlayAudio()) return;
    resumeAudioContext();
  }
  for (const type of ['click', 'touchend', 'keydown']) {
    window.addEventListener(type, retryAudioAfterInput, { capture: true, passive: true });
  }

  function syncLaunchButton() {
    const available = phase === 'race' && goTime > 0 && !launchUsed;
    launchButton.hidden = !available;
    driftButton.hidden = available;
    driftButton.disabled = phase !== 'race';
  }

  function phaseTo(value) {
    if (phase === 'race' && value !== 'race') {
      listening.stop();
      reverseTime = 0;
    }
    if (value === 'finishing' || value === 'finished') {
      recoveryTime = lapAnnouncementTime = 0;
      recoveryNotice.hidden = lapAnnouncement.hidden = true;
    }
    phase = value;
    document.body.dataset.phase = value;
    const onGrid = value === 'grid';
    rivalGroup.visible = !onGrid;
    el('grid-card').hidden = !onGrid;
    el('grid-hub').hidden = !onGrid;
    el('match-card').hidden = value !== 'matching';
    const beforeGrid = value === 'matching' || (value === 'paused' && beforePause === 'matching');
    el('hud').hidden = onGrid || beforeGrid;
    el('recover').disabled = value !== 'race';
    el('camera-button').hidden = onGrid || beforeGrid || value === 'finished' || playerFinishedAt !== null;
    el('pause').hidden = !activePhases.includes(value) && value !== 'paused';
    const showTour = onGrid && courseChoice.value === 'random';
    el('choice-map').hidden = !onGrid || showTour;
    el('footer-english').textContent = showTour ? 'CIRCUIT TOUR' : track.english.toUpperCase();
    el('footer-course').textContent = showTour ? '單字巡迴賽' : track.name;
    el('touch').hidden = !['countdown', 'race'].includes(value);
    syncLaunchButton();
    if (!['race', 'countdown'].includes(value))
      document.body.classList.remove('boosting');
    syncAudio();
    if (value === 'race') playQuestion();
    dirty = true;
  }

  const wraps=el('wraps'), wrapKey='classic-kart-wrap';
  const liveries=new Map([['original','經典'],['blaze','烈焰'],['frost','冰晶'],['sakura','櫻花'],['nova','星雲']]);
  const owned=new Set(['original']), wrapHint=el('wrap-hint');
  const unlockKey=id=>wrapKey+'-owned-'+id;
  let selectedWrap='original', prize=null, saved=true;
  function readUnlocks(){
    try {
      for(const id of liveries.keys()) if(localStorage.getItem(unlockKey(id))==='1') owned.add(id);
    } catch { saved=false; }
  }
  readUnlocks();
  try {
    const last=localStorage.getItem(wrapKey);
    if(owned.has(last)) selectedWrap=last;
  } catch { saved=false; }

  function refreshWraps(){
    for(const item of wraps.children){
      const locked=!owned.has(item.value);
      item.classList.toggle('locked',locked);
      item.setAttribute('aria-pressed',String(item.value===selectedWrap));
      item.setAttribute('aria-label',liveries.get(item.value)+(locked?'，僅供預覽':'，可裝備'));
    }
    wrapHint.textContent=owned.size===liveries.size ? '塗裝已全數集齊！' :
      '進階以上賽道拿第 1 名，隨機解鎖一款（'+(owned.size-1)+'/4）';
    if(!saved) wrapHint.textContent+='・目前只能暫存於本頁';
  }
  function equipWrap(){
    const button=Array.from(wraps.children).find(item=>item.value===selectedWrap);
    model.setWrap(button.disabled ? null : button.querySelector('img'));
    refreshWraps();
    dirty=true;
  }
  for(const [id,label] of liveries){
    const button=document.createElement('button');
    button.type='button';
    button.value=id;
    const swatch=document.createElement(id==='original' ? 'i' : 'img');
    if(id!=='original'){
      button.disabled=true;
      swatch.alt='';
      swatch.onload=()=>{
        button.disabled=false;
        if(selectedWrap===id) equipWrap();
      };
      swatch.onerror=()=>button.hidden=true;
      swatch.src='./classic-kart/wrap-'+id+'.jpg';
    }
    button.append(swatch,label);
    button.onclick=()=>{
      readUnlocks();
      if(!owned.has(id)){
        model.setWrap(swatch);
        wrapHint.textContent='預覽「'+label+'」・出賽使用「'+liveries.get(selectedWrap)+'」';
        dirty=true;
        return;
      }
      selectedWrap=id;
      try { localStorage.setItem(wrapKey,id); } catch { saved=false; }
      equipWrap();
    };
    wraps.append(button);
  }
  refreshWraps();

  function drawWrap(){
    readUnlocks();
    const pool=Array.from(liveries.keys()).filter(id=>!owned.has(id));
    if(!pool.length) return '4 款塗裝已全數集齊！';
    const id=pool[Math.floor(Math.random()*pool.length)];
    owned.add(id);
    try { localStorage.setItem(unlockKey(id),'1'); } catch { saved=false; }
    return '抽中「'+liveries.get(id)+'」塗裝！'+(saved?'回到起跑頁即可裝備':'僅本頁有效，瀏覽器無法儲存');
  }

  function introCamera() {
    const w = stage.clientWidth, h = stage.clientHeight, portrait = w / h < .95;
    const origin = track.sample(0);
    camera.position.set(origin.x + 3.35, 2.05, origin.z + 5.05);
    camera.fov = portrait ? 54 : 41;
    camera.lookAt(origin.x, .92, origin.z - .55);
    camera.setViewOffset(w, h, portrait ? -.06 * w : -.205 * w, portrait ? -.19 * h : -.052 * h, w, h);
    camera.updateProjectionMatrix();
  }

  function resize() {
    let w = stage.clientWidth, h = stage.clientHeight;
    if (!w || !h)
      return;
    renderer.setPixelRatio(pixelLimit);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    if (phase === 'grid')
      introCamera();
    else {
      camera.clearViewOffset();
      camera.updateProjectionMatrix();
    }
    dirty = true;
  }
  window.addEventListener('resize', resize);
  if (window.ResizeObserver)
    new ResizeObserver(resize).observe(stage);

  function resetPose() {
    Object.assign(previousPose, { x: car.x, z: car.z, yaw: car.yaw });
    Object.assign(renderCar, car);
    renderCar.cameraState = null;
    renderCar.altitude = track.height ? track.height(track.project(car.x,car.z).s) : 0;
    renderCar.slopeX = renderCar.slopeZ = 0;
    ClassicKartArt.reset(model);
  }

  function resetOnRoad(automatic = false) {
    if (phase !== 'countdown' && phase !== 'race') return;
    const onGrid = phase === 'countdown';
    drive.reset(car, onGrid ? ClassicRivals.playerStart(track) : drive.recoveryPose(track, projection));
    projection = track.project(car.x, car.z, projection.s);
    resetPose();
    drive.camera(camera, renderCar, 0, cameraMode, true, onGrid ? 1 : 0);
    reverseTime = 0;
    recoveryTime = recoveryDuration;
    recoveryNotice.textContent = automatic ? '逆向行駛，已回到賽道' : '已回到賽道';
    recoveryNotice.hidden = false;
    dirty = true;
  }
  el('recover').onclick = () => resetOnRoad();

  function lineUpRivals() {
    rivals = ClassicRivals.create(track, LAPS, difficulty);
    for (const view of rivalViews.values()) view.model.root.visible = false;
    el('field-order').replaceChildren();
    displayedOrder = '';
  }

  function standings() {
    const player = { id: 'player', name: '你', color: '#ff7254', progress, finishedAt: playerFinishedAt };
    return [player, ...rivals].sort((a, b) => {
      if (a.finishedAt !== null || b.finishedAt !== null)
        return (a.finishedAt ?? Infinity) - (b.finishedAt ?? Infinity);
      return b.progress - a.progress;
    });
  }

  function levelAtStart() {
    return elapsed < 1 && Math.abs(progress) < .1 && rivals.every(r => Math.abs(r.progress) < .1);
  }

  function updateOrder() {
    const field = standings(), tied = levelAtStart();
    const key = (tied ? '=' : '') + field.map(r => r.id + (r.finishedAt !== null ? '✓' : '')).join('/');
    if (key === displayedOrder) return;
    displayedOrder = key;
    const list = el('field-order');
    list.classList.toggle('level-start', tied);
    list.setAttribute('aria-label', tied ? '八位車手並排起跑' : '車手即時排名');
    for (const [i, driver] of field.entries()) {
      if (!orderRows.has(driver.id)) {
        const row = el('driver-row').content.firstElementChild.cloneNode(true);
        row.style.setProperty('--driver-color', driver.color);
        row.querySelector('.driver-name').textContent = driver.name;
        if (driver.id === 'player') {
          row.className = 'your-row';
          row.firstElementChild.id = 'place';
        }
        orderRows.set(driver.id, row);
      }
      const row = orderRows.get(driver.id);
      row.firstElementChild.textContent = tied ? '–' : i + 1;
      row.querySelector('.finish-check').hidden = driver.finishedAt === null;
      list.append(row);
    }
  }

  function resetRace(pose) {
    RoundReview.reset();
    car = drive.create(pose);
    resetPose();
    projection = track.project(car.x, car.z, 0);
    gateIndex = 0;
    progress = elapsed = correct = 0;
    playerFinishedAt = finishDeadline = null;
    launchUsed = false;
    feedbackTime = goTime = 0;
    reverseTime = recoveryTime = announcedLap = lapAnnouncementTime = 0;
    recoveryNotice.hidden = lapAnnouncement.hidden = true;
    el('feedback').hidden = true;
    setQuestion(null);
  }

  function returnToGrid() {
    closeModal();
    clearInputs();
    phaseTo('grid');
    resetRace(track.sample(0));
    equipWrap();
    rivals = [];
    track.gates.forEach((_, i) => gates.set(i, null));
    if (hasNextPayload)
      applyLesson(nextPayload);
    document.querySelector('input[name="difficulty"]:checked').focus({ preventScroll: true });
  }

  function returnToHub() {
    stopPageAudio();
    GameMusic.leave(el('hub').href);
  }

  courseChoice.addEventListener('change', () => {
    if (phase !== 'grid') return;
    const preview = tracks.find(course => course.id === courseChoice.value);
    if (preview) {
      changeCourse(preview);
      resetRace(track.sample(0));
    }
    phaseTo('grid');
  });

  function prepareMatch() {
    matchElapsed = 0;
    joined = 0;
    let arrival = 0;
    arrivalTimes = rivals.map(() => {
      arrival += .36 + Math.random() * .18;
      return arrival;
    });
    el('match-name').textContent = track.name;
    el('match-english').textContent = track.english;
    el('match-level').textContent = difficultyNames[difficulty];
    el('match-card').dataset.ready = 'false';
    el('match-status').textContent = '配對中，請稍候';
    el('match-count').textContent = '對手 0 / ' + rivals.length;
    el('skip-match').textContent = '略過等待';
    el('match-rivals').replaceChildren(...rivals.map(() => {
      const item = document.createElement('li'), number = document.createElement('b');
      number.textContent = '··';
      number.setAttribute('aria-hidden', 'true');
      const name = document.createElement('span');
      name.textContent = '等待加入';
      item.append(number, name);
      return item;
    }));
  }

  function advanceMatch(time) {
    matchElapsed = time;
    while (joined < rivals.length && time >= arrivalTimes[joined]) {
      const rival = rivals[joined], slot = el('match-rivals').children[joined];
      slot.firstChild.textContent = rival.number;
      slot.style.setProperty('--driver-color', rival.color);
      slot.lastChild.textContent = rival.name;
      slot.classList.add('joined');
      let view = rivalViews.get(rival.id);
      if (!view) {
        view = { model: ClassicKartArt.createRival(rivalGroup, rival), pose: {} };
        rivalViews.set(rival.id, view);
      }
      view.model.root.visible = true;
      joined++;
      el('match-count').textContent = '對手 ' + joined + ' / ' + rivals.length;
      if (joined === rivals.length) {
        el('match-card').dataset.ready = 'true';
        el('match-status').textContent = '配對完成';
        el('skip-match').textContent = '開始倒數';
        beep(580, .09);
        beep(780, .13, .09);
      }
    }
    if (time >= arrivalTimes[rivals.length - 1] + matchConfirmationTime) startCountdown();
  }

  function begin(replayCourse) {
    if (phoneInPortrait()) return;
    if (hasNextPayload)
      returnToGrid();
    if (!GameData.ready() || words.length < 3)
      return;
    questionMode = pictureMode.checked && !pictureMode.disabled ? pictureMode.value : 'text';
    prize=null;
    equipWrap();
    const nextCourse = replayCourse || drawCourse();
    raceMusic = drawRaceMusic(nextCourse.id === 'subway' ? 'metro' : nextCourse.theme || nextCourse.id);
    unlock();
    playMusic(raceMusic);
    if (questionMode === 'listen-picture') listening.unlock();
    clearInputs();
    closeModal();
    el('tuning').hidden = true;
    el('tune').setAttribute('aria-expanded', 'false');
    changeCourse(nextCourse);
    resetRace(ClassicRivals.playerStart(track));
    deck = ClassicGates.questions(words, LAPS * track.gates.length, questionMode);
    difficulty = document.querySelector('input[name="difficulty"][value="hard"]:checked') ? 'hard' : 'normal';
    lineUpRivals();
    track.gates.forEach((_, i) => gates.set(i, deck[i]));
    prepareMatch();
    countdown = 3;
    accum = 0;
    last = 0;
    phaseTo('matching');
    camera.clearViewOffset();
    drive.camera(camera, renderCar, 0, cameraMode, true, 1);
    el('countdown').hidden = true;
    el('skip-match').focus({ preventScroll: true });
  }

  function startCountdown() {
    if (phase !== 'matching') return;
    phaseTo('countdown');
    el('skip-match').blur();
    el('countdown').textContent = '3';
    delete el('countdown').dataset.launch;
    el('launch-cue').textContent = touchDriving && touchLayout.matches ? '等 GO! 再點衝刺' : '按住油門';
    el('countdown').hidden = false;
    beep(460, .12);
    hud();
  }
  el('start').onclick = () => begin();
  el('skip-match').onclick = () => {
    if (phase !== 'matching') return;
    if (joined === rivals.length) startCountdown();
    else advanceMatch(arrivalTimes[rivals.length - 1]);
  };

  function tryLaunch() {
    if (phase !== 'race' || goTime <= 0 || launchUsed || requested.brake) return;
    launchUsed = true;
    syncLaunchButton();
    drive.launch(car);
    el('countdown').dataset.launch = 'boost';
    el('launch-cue').textContent = '起步衝刺！';
    goTime = .72;
    dirty = true;
  }

  function playQuestion() {
    if (phase !== 'race' || !question?.picture) return;
    const current = question;
    questionCap.textContent = pictureQuestionHint;
    listening.play(current.answer.word, current, () => question === current && phase === 'race', () => {
      if (question === current && phase === 'race')
        questionCap.textContent = '點喇叭重播，再開進對應的圖片門';
    });
  }

  WordAudio.bindReplay(replayWord, () => {
    if (phase !== 'race' || !question?.picture) return;
    listening.replay(question.answer.word);
  });

  function setQuestion(q) {
    if (q === question)
      return;
    if (question?.picture) listening.stop();
    question = q;
    questionPanel.hidden = !q;
    if (!q) return;
    const picture = !!q.picture;
    questionPanel.classList.toggle('picture-question', picture);
    questionCap.textContent = picture ? pictureQuestionHint : textQuestionHint;
    prompt.hidden = picture;
    prompt.textContent = picture ? '' : q.answer.chinese;
    replayWord.hidden = !picture;
    choiceLabels.forEach((label, i) => { label.textContent = picture ? q.choices[i].emoji : q.choices[i].word; });
    playQuestion();
  }

  function notify(msg, wrong = false, seconds = 1.4, answer = null) {
    const tag = el('feedback');
    tag.textContent = msg;
    if (answer) {
      const spelling = document.createElement('span');
      spelling.lang = 'en';
      spelling.textContent = answer.word;
      tag.prepend(spelling, ' ＝ ' + answer.chinese + ' · ');
    }
    tag.classList.toggle('wrong', wrong);
    tag.classList.toggle('picture-feedback', !!answer);
    tag.hidden = false;
    feedbackTime = seconds;
  }

  function scoreGate(index, lane) {
    const q = deck[index], hit = lane === q.correctLane, selected = q.choices[lane];
    const revealedAnswer = q.picture ? q.answer : null;
    setQuestion(null);
    const record = { answer: q.answer.word, meaning: q.answer.chinese, emoji: q.answer.emoji, picture: q.picture ? q.answer.emoji : '' };
    if (hit) {
      RoundReview.correct(record);
      correct++;
      const stored = drive.awardQuizNitro(car);
      notify(stored ? '答對！氮氣 +1（' + car.stock + '/' + cfg.slots + '）' : '答對！兩瓶氮氣已滿', false, q.picture ? 2.2 : 1.4, revealedAnswer);
      beep(740, .13);
      beep(990, .16, .08);
    }
    else {
      RoundReview.wrong({ ...record, chosen: selected.word });
      drive.penalize(car);
      notify(q.picture ? '答錯' : q.answer.chinese + ' ＝ ' + q.answer.word, true, 2.2, revealedAnswer);
      beep(245, .18);
      beep(175, .18, .10);
    }
    gateIndex++;
    // Leave the gate the driver just answered intact until it disappears behind the camera.
  }

  function announceLap(lap) {
    if (lap <= announcedLap) return;
    announcedLap = lap;
    lapAnnouncement.textContent = lapLabels[lap - 1];
    lapAnnouncement.classList.toggle('final-lap', lap === LAPS);
    lapAnnouncement.hidden = false;
    lapAnnouncementTime = 1.5;
  }

  function solve(dt, wallTime) {
    const previous = projection, from = progress;
    drive.slopeForce(track,previous,car);
    const watching = phase === 'finishing';
    if (finishDeadline !== null) dt = Math.min(dt, finishDeadline - elapsed);
    Object.assign(previousPose, { x: car.x, z: car.z, yaw: car.yaw });
    if (watching) {
      // Let the kart roll clear of the stripe without engaging reverse once it stops.
      const forward = car.vx * Math.sin(car.yaw) - car.vz * Math.cos(car.yaw);
      if (forward > cfg.lowSpeedCrossover) drive.step(car, { brake: true }, dt);
      else car.speed = car.vx = car.vz = 0;
    } else {
      readInputs(wallTime);
      if (touchDriving && touchLayout.matches) {
        Object.assign(touchInputs, inputs);
        touchInputs.throttle = !inputs.brake;
        drive.step(car, touchInputs, dt);
      } else drive.step(car, inputs, dt);
    }
    projection = track.project(car.x, car.z, previous.s);
    projection = drive.constrainToTrack(car, track, projection, dt);
    let ds = projection.s - previous.s;
    if (ds > track.length / 2)
      ds -= track.length;
    if (ds < -track.length / 2)
      ds += track.length;
    if (!watching) drive.crossPad(track,car,previous,projection,ds);
    progress += ds;
    elapsed += dt;
    ClassicRivals.step(rivals, track, car, progress, dt, elapsed);
    if (watching) {
      if (rivals.every(rival => rival.finishedAt !== null) || elapsed >= finishDeadline) finish();
      return;
    }
    const target = gateIndex < deck.length ? ClassicGates.stationFor(track, gateIndex) : Infinity;
    const remaining = target - progress;
    // Once a question is on screen, braking cannot make it flicker off during approach.
    const pictureLead = 640;
    const readingDistance = questionMode === 'listen-picture'
      ? (question ? pictureLead : clamp(75 + car.speed * 5.65, 175, pictureLead))
      : (question ? 335 : clamp(45 + car.speed * 3.65, 140, 325));
    const lane = ClassicGates.crossingLane(track, target, from, progress, previousPose, car);
    if (lane !== null) {
      scoreGate(gateIndex, lane);
    }
    else if (remaining >= 0 && remaining <= readingDistance)
      setQuestion(deck[gateIndex]);
    else
      setQuestion(null);
    const lap = Math.floor(progress / track.length), oldLap = Math.floor(from / track.length);
    if (lap > oldLap && lap > 0 && lap < LAPS) {
      track.gates.forEach((_, i) => gates.set(i, deck[lap * track.gates.length + i]));
      announceLap(lap + 1);
    }
    const crossedFinish = progress >= track.length * LAPS && gateIndex === deck.length;
    if (crossedFinish) {
      const fraction = ds > 0 ? clamp((track.length * LAPS - from) / ds, 0, 1) : 1;
      playerFinishedAt = elapsed - dt + fraction * dt;
    }
    if (finishDeadline === null && (crossedFinish ||
        (difficulty === 'hard' && rivals.some(rival => rival.finishedAt !== null)))) {
      // Use the crossing times from both the player and the rivals in this step.
      const winner = standings()[0];
      if (difficulty === 'hard' || winner.id === 'player') {
        finishDeadline = winner.finishedAt + finishWait;
        dirty = true;
      }
    }
    if ((finishDeadline !== null && elapsed >= finishDeadline) || (crossedFinish && finishDeadline === null)) {
      finish();
      return;
    }
    if (crossedFinish) {
      if (rivals.every(rival => rival.finishedAt !== null)) {
        finish();
        return;
      }
      clearInputs();
      setQuestion(null);
      el('feedback').hidden = true;
      phaseTo('finishing');
      // From beyond the stripe the approaching karts and their crossing are both visible.
      const line = track.sample(0);
      camera.position.set(line.x + 22 * line.tx - 9 * line.tz, 7, line.z + 22 * line.tz + 9 * line.tx);
      camera.lookAt(line.x - 9 * line.tx, 1, line.z - 9 * line.tz);
      return;
    }
    if (feedbackTime > 0 && (feedbackTime -= dt) <= 0)
      el('feedback').hidden = true;
    if (goTime > 0 && (goTime -= dt) <= 0) {
      el('countdown').hidden = true;
      syncLaunchButton();
      announceLap(1);
    }
    const roadSpeed = car.vx * projection.tx + car.vz * projection.tz;
    reverseTime = roadSpeed < -reverseMinSpeed ? reverseTime + dt : 0;
    if (reverseTime >= reverseLimit) resetOnRoad(true);
  }

  function hideTuning() { el('tuning').hidden = true; el('tune').setAttribute('aria-expanded', 'false'); }
  const action = (label, handler, main = false) => { const b = document.createElement('button'); b.className = main ? 'primary' : 'secondary'; b.textContent = label; b.onclick = handler; el('dialog-actions').appendChild(b); return b; };
  const modal = el('modal'), confirmation = el('race-confirm');
  let focusBack;

  function confirmRaceAction(label, onConfirm) {
    if (confirmation.open) return;
    if (activePhases.includes(phase)) pauseRace();
    const title = label + '？';
    const message = phase === 'paused' ? '本場比賽的進度將清除。' :
      phase === 'finished' ? '目前的完賽成績將關閉。' : '';
    if (typeof confirmation.showModal !== 'function') {
      if (window.confirm(message ? title + '\n\n' + message : title)) onConfirm();
      return;
    }
    el('race-confirm-title').textContent = title;
    const description = el('race-confirm-message');
    description.textContent = message;
    description.hidden = !message;
    el('race-confirm-accept').onclick = () => {
      confirmation.close();
      onConfirm();
    };
    confirmation.showModal();
  }

  function confirmableAction(label, handler, main = false) {
    return action(label, () => confirmRaceAction(label, handler), main);
  }

  function confirmHubLink(event) {
    event.preventDefault();
    confirmRaceAction('返回遊戲大廳', returnToHub);
  }
  el('race-confirm-cancel').onclick = () => confirmation.close();
  el('hub').addEventListener('click', confirmHubLink);
  el('grid-hub').addEventListener('click', confirmHubLink);
  el('orientation-hub')?.addEventListener('click', confirmHubLink);

  function openModal(kind, title) {
    if (modal.hidden)
      focusBack = document.activeElement;
    modalKind = kind;
    modal.dataset.kind = kind;
    hideTuning();
    el('dialog-title').textContent = title;
    el('dialog-course').textContent = phase === 'grid' ? 'CIRCUIT TOUR' : track.name + ' / ' + track.english;
    el('dialog-content').replaceChildren();
    el('dialog-actions').replaceChildren();
    modal.hidden = false;
    modal.firstElementChild.scrollTop = 0;
  }

  function closeModal() { modal.hidden = true; modalKind = ''; if (focusBack?.isConnected && !focusBack.closest('[hidden]'))
    focusBack.focus({ preventScroll: true }); }

  function resume() {
    if (phoneInPortrait()) return;
    closeModal();
    clearInputs();
    if (questionMode === 'listen-picture') listening.unlock();
    unlock();
    phaseTo(beforePause);
    last = 0;
    accum = 0;
  }

  function stopRace() {
    if (activePhases.includes(phase)) {
      beforePause = phase;
      clearInputs();
      phaseTo('paused');
      return true;
    }
    return phase === 'paused';
  }

  function pauseRace() {
    if (phase === 'paused') {
      resume();
      return;
    }
    if (!stopRace())
      return;
    openModal('pause', '比賽暫停');
    const a = action('繼續比賽', resume, true);
    confirmableAction('重新開始', () => begin(track));
    confirmableAction('返回主畫面', returnToGrid);
    confirmableAction('返回遊戲大廳', returnToHub);
    a.focus();
  }

  function help() {
    if (!el('modal').hidden)
      return;
    const interrupted = stopRace();
    openModal('help', '駕駛操作');
    const content = el('dialog-content');
    const list = document.createElement('dl');
    const controls = touchLayout.matches ? [
      ['衝刺', '看到 GO! 時，右下的 DRIFT 會變成「衝刺」。點一下就能衝刺起跑，每場限一次。起跑後自動踩油門。'],
      ['‹ ›', '按住箭頭轉向。拇指滑到兩鍵中間就回正，繼續滑到另一側就反打。'],
      ['DRIFT', '按住方向鍵和 DRIFT 甩尾。外側後輪亮藍光就能收尾，出彎可獲得一次小噴。點淡藍火焰立即噴，等約 0.8 秒會自動噴。'],
      ['踏板', '按住煞車，放開恢復加速。停下後繼續按住可倒車。'],
      ['N₂O', '答對一題得一瓶氮氣，最多存兩瓶。點 DRIFT 上方亮起的瓶子就能衝刺。'],
      ['回正', '點排名下方的回轉箭頭，回到賽道中央。']
    ] : [['↑ / ↓', '油門／煞車。倒數到 1 時按住油門可衝刺起跑，停下後按煞車可倒車。'], ['← / →', '轉向，甩尾中按反方向拉正'], ['Shift', '配合方向鍵甩尾。出彎後點火焰或鬆開再踩油門可立即小噴，等約 0.8 秒會自動噴。'], ['Ctrl', '使用一瓶答題拿到的氮氣衝刺，也可以直接點亮起的瓶子。'], ['R / C', '回到賽道中央／切換跟車鏡頭'], ['Esc / T', '暫停／即時調校']];
    for (const [key, label] of controls) {
      const term = document.createElement('dt'), desc = document.createElement('dd'), k = document.createElement('kbd');
      k.textContent = key;
      term.appendChild(k);
      desc.textContent = label;
      list.append(term, desc);
    }
    content.appendChild(list);
    const p = document.createElement('p');
    p.textContent = (pictureMode.checked ? '聽單字，開進對應的圖片門。想再聽一次，可以點題目旁的喇叭。' : '讀上方的中文，開進對應的英文門。') + '氮氣已滿時答對仍計分，答錯會短暫緩速。';
    content.appendChild(p);
    action(interrupted ? '回到比賽' : '回到起跑線', interrupted ? resume : closeModal, true).focus();
  }

  function showRaceStats() {
    const c = el('dialog-content');
    if (playerFinishedAt !== null) {
      const time = document.createElement('div'), timeLabel = document.createElement('span');
      time.className = 'result-time';
      timeLabel.textContent = '完賽時間';
      time.append(timeLabel, timeText(playerFinishedAt));
      c.append(time);
    }
    const stats = document.createElement('div');
    stats.className = 'result-stats';
    const accuracy = gateIndex ? Math.round(100 * correct / gateIndex) + '%' : '—';
    for (const [label, value] of [['AI 難度', difficultyNames[difficulty]], ['答對', correct], ['答錯', gateIndex - correct], ['正確率', accuracy]]) {
      const col = document.createElement('span'), v = document.createElement('b');
      col.textContent = label;
      v.textContent = value;
      col.append(v);
      stats.append(col);
    }
    c.append(stats);
    if(prize){
      const reward=document.createElement('p');
      reward.className='result-perfect';
      reward.textContent=prize;
      c.append(reward);
    }
    if (correct === deck.length) {
      const perfect = document.createElement('p');
      perfect.className = 'result-perfect';
      perfect.textContent = '單字全對！';
      c.append(perfect);
    }
  }

  function showRaceResult(title) {
    openModal('result', title);
    showRaceStats();
    const list = document.createElement('ol');
    list.className = 'result-order';
    list.setAttribute('aria-label', '最終排名');
    for (const driver of standings()) {
      const row = document.createElement('li');
      row.textContent = driver.name;
      if (driver.finishedAt !== null) {
        const check = el('driver-row').content.querySelector('.finish-check').cloneNode(true);
        check.hidden = false;
        row.append(' ', check);
      }
      list.append(row);
    }
    el('dialog-content').append(list);
    confirmableAction(courseChoice.value === 'random' ? '下一場隨機賽' : '重新開始', () => begin(), true).focus();
    confirmableAction('更換比賽設定', returnToGrid);
    confirmableAction('返回遊戲大廳', returnToHub);
  }

  function finish() {
    phaseTo('finished');
    clearInputs();
    setQuestion(null);
    el('feedback').hidden = true;
    el('countdown').hidden = true;
    const place = playerFinishedAt === null ? null : standings().findIndex(driver => driver.id === 'player') + 1;
    if(place===1 && ['進階','高手','極限'].includes(track.level) && prize===null)
      prize=drawWrap();
    const resultTitle = place === null ? '未完賽' : '第 ' + place + ' 名衝線！';
    const backToResult = () => showRaceResult(resultTitle);
    const podiumTitles = ['冠軍！第 1 名', '亞軍！第 2 名', '季軍！第 3 名'];
    const title = place === null ? '時間到，未完賽' : (podiumTitles[place - 1] ?? resultTitle);
    openModal('celebration', title);
    showRaceStats();
    RoundReview.offer('卡丁車本局學習回顧', {
      offerMount: el('dialog-actions'),
      onStart() { listening.unlock(); closeModal(); },
      onSkip: backToResult,
      onComplete: backToResult,
      completeLabel: '查看完賽成績'
    });
    beep(660, .18);
    beep(880, .22, .16);
    hud();
  }

  function switchCamera() { if (phase !== 'grid') {
    cameraMode = 1 - cameraMode;
    dirty = true;
  } }
  el('camera-button').onclick = switchCamera;
  el('pause').onclick = pauseRace;
  el('help').onclick = help;

  function toggleTune() { if (!el('modal').hidden)
    return; const open = el('tuning').hidden; el('tuning').hidden = !open; el('tune').setAttribute('aria-expanded', String(open)); }
  el('tune').onclick = toggleTune;
  el('close-tune').onclick = hideTuning;
  const groups = new Map(), ranges = [];
  for (const spec of drive.sliders) {
    if (!groups.has(spec.group)) {
      const d = document.createElement('details'), s = document.createElement('summary');
      s.textContent = spec.group;
      d.open = groups.size === 0;
      d.append(s);
      el('sliders').append(d);
      groups.set(spec.group, d);
    }
    const l = document.createElement('label'), o = document.createElement('output'), r = document.createElement('input');
    l.textContent = spec.label;
    r.type = 'range';
    r.min = spec.min;
    r.max = spec.max;
    r.step = spec.step;
    r.value = cfg[spec.key];
    const initial = cfg[spec.key];
    function read() { cfg[spec.key] = Number(r.value); o.textContent = r.value + ' ' + spec.unit; dirty = true; }
    r.oninput = read;
    read();
    ranges.push(() => { r.value = initial; read(); });
    l.append(o, r);
    groups.get(spec.group).append(l);
  }
  el('defaults').onclick = () => ranges.forEach(f => f());
  document.addEventListener('focusin', e => {
    if (phase === 'finished' && !confirmation.open && !phoneInPortrait() && !modal.hidden && !modal.contains(e.target))
      el('dialog-actions').querySelector('.primary')?.focus();
  });
  modal.addEventListener('keydown', e => {
    if (e.key !== 'Tab')
      return;
    const controls = [...modal.querySelectorAll('button:not([disabled]):not([hidden]),[tabindex="0"]')];
    const first = controls[0], lastControl = controls[controls.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      lastControl.focus();
    }
    if (!e.shiftKey && document.activeElement === lastControl) {
      e.preventDefault();
      first.focus();
    }
  });
  window.addEventListener('keydown', e => {
    if (confirmation.open || phoneInPortrait()) return;
    if (e.code === 'Escape') {
      e.preventDefault();
      if (e.repeat)
        return;
      if (!el('tuning').hidden)
        hideTuning();
      else if (modalKind === 'help')
        phase === 'paused' ? resume() : closeModal();
      else
        pauseRace();
      return;
    }
    if (e.code === 'KeyT' && !e.repeat) {
      toggleTune();
      return;
    }
    if (e.target.matches?.('input') || modalKind || !['countdown', 'race'].includes(phase) || e.metaKey || e.altKey)
      return;
    if (keyMap[e.code]) {
      e.preventDefault();
      if (e.repeat) return;
      if (e.code === 'ArrowUp') touchDriving = false;
      if (steeringButtons[keyMap[e.code]]) {
        setSteering(e.code, keyMap[e.code]);
        return;
      }
      keys.add(e.code);
      recordInput(keyMap[e.code]);
    }
    else if (!e.repeat && ['KeyC', 'KeyR'].includes(e.code)) {
      e.preventDefault();
      if (e.code === 'KeyC')
        switchCamera();
      else
        resetOnRoad();
    }
  });
  window.addEventListener('keyup', e => {
    setSteering(e.code, undefined);
    if (pointers.has(e.code)) holdButton(e.code, null);
    keys.delete(e.code);
    recordInput(keyMap[e.code]);
  });

  function away() {
    if (activePhases.includes(phase)) pauseRace();
    clearInputs();
  }

  GameOrientation.onChange(blocked => {
    if (blocked) {
      if (confirmation.open) confirmation.close();
      away();
    }
    syncAudio();
  });
  window.addEventListener('blur', away);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) away();
    syncAudio();
  });
  window.addEventListener('pagehide', () => {
    stopPageAudio();
    GameMusic.pause(music);
    away();
  });
  window.addEventListener('pageshow', () => {
    leaving = false;
    syncAudio();
  });
  // Drive buttons act on Pointer Events. On iPad also cancel the native tap
  // that follows them, while leaving click-based HUD buttons and sheets usable.
  function preventDriveGesture(e) {
    if (!e.cancelable || (phase !== 'countdown' && phase !== 'race')) return;
    const target = e.target instanceof Element ? e.target : e.target.parentElement;
    if (!target || target.closest('#tuning, #modal')) return;
    if (e.type === 'touchend' && target.closest('button:not([data-drive]), a, input, select')) return;
    e.preventDefault();
  }
  if (navigator.maxTouchPoints > 0 || matchMedia('(any-pointer:coarse)').matches) {
    for (const type of ['touchend', 'dblclick', 'selectstart', 'contextmenu', 'gesturestart']) {
      stage.addEventListener(type, preventDriveGesture, { passive: false });
    }
  }
  stage.addEventListener('pointerdown', e => {
    if (e.pointerType === 'touch' && ['grid', 'matching'].includes(phase)) touchDriving = true;
  });
  function steerAt(source, e) {
    const bounds = steeringPad.getBoundingClientRect();
    const offset = e.clientX - (bounds.left + bounds.width / 2);
    const neutral = clamp(bounds.width * .045, 5, 12);
    const inside = e.clientX >= bounds.left && e.clientX <= bounds.right && e.clientY >= bounds.top && e.clientY <= bounds.bottom;
    setSteering(source, !inside || Math.abs(offset) <= neutral ? null : offset < 0 ? 'left' : 'right');
  }
  // Safari can lose a pointer release. Use one event stream per finger and
  // reconcile with the live touch list even when the next tap is outside the pad.
  const touchSteering = 'ontouchstart' in window;
  const touchSource = touch => 'touch:' + touch.identifier;
  const isTouchSource = source => typeof source === 'string' && source.startsWith('touch:');
  function syncSteeringTouches(e) {
    const starting = e.type === 'touchstart';
    if (steeringSources.size) {
      const active = new Set(Array.from(e.touches, touchSource));
      for (const source of steeringSources.keys()) {
        if (isTouchSource(source) && !active.has(source)) setSteering(source, undefined);
      }
    }
    if (!starting && e.type !== 'touchmove') return;
    for (const touch of e.changedTouches) {
      const source = touchSource(touch);
      if (starting) {
        // An identifier may be reused after an interrupted gesture.
        setSteering(source, undefined);
        if (!steeringPad.contains(touch.target) || (phase !== 'countdown' && phase !== 'race')) continue;
        touchDriving = true;
      } else if (!steeringSources.has(source)) continue;
      steerAt(source, touch);
    }
  }
  if (touchSteering) {
    for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel'])
      window.addEventListener(type, syncSteeringTouches, { capture: true, passive: true });
  }
  steeringPad.addEventListener('pointerdown', e => {
    if (e.button !== 0 || (touchSteering && e.pointerType === 'touch')) return;
    e.preventDefault();
    touchDriving = true;
    steeringPad.setPointerCapture(e.pointerId);
    steerAt(e.pointerId, e);
  });
  steeringPad.addEventListener('pointermove', e => {
    if (steeringSources.has(e.pointerId)) steerAt(e.pointerId, e);
  });
  const releaseSteering = e => setSteering(e.pointerId, undefined);
  for (const event of ['pointerup', 'pointercancel'])
    window.addEventListener(event, releaseSteering, true);
  steeringPad.addEventListener('lostpointercapture', e => {
    if (e.target === steeringPad) releaseSteering(e);
  });
  window.addEventListener('orientationchange', () => {
    for (const source of steeringSources.keys()) {
      if (typeof source === 'number' || isTouchSource(source)) setSteering(source, undefined);
    }
  });
  for (const b of document.querySelectorAll('[data-drive]')) {
    if (['launch', 'mini', 'nitro'].includes(b.dataset.drive)) {
      const activate = () => {
        if (phase !== 'race' || b.hidden || b.disabled) return;
        if (b.dataset.drive === 'launch') {
          touchDriving = true;
          tryLaunch();
        } else if (b.dataset.drive === 'mini') {
          if (!requested.brake && drive.useMini(car)) hud();
        } else if (car.stock >= Number(b.dataset.slot) && drive.useNitro(car)) hud();
      };
      b.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        activate();
      });
      // Pointer presses already activated the button. Keyboard and assistive clicks have zero detail.
      b.addEventListener('click', e => {
        if (e.detail === 0) activate();
      });
      continue;
    }
    b.addEventListener('keydown', e => {
      if (e.code !== 'Space' && e.code !== 'Enter') return;
      e.preventDefault();
      if (e.repeat) return;
      touchDriving = true;
      if (steeringButtons[b.dataset.drive]) setSteering(e.code, b.dataset.drive);
      else holdButton(e.code, b);
    });
    if (steeringButtons[b.dataset.drive]) continue;
    b.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      touchDriving = true;
      b.setPointerCapture(e.pointerId);
      holdButton(e.pointerId, b);
    });
    const release = e => holdButton(e.pointerId, null);
    b.addEventListener('lostpointercapture', release);
    b.addEventListener('pointerup', release);
    b.addEventListener('pointercancel', release);
  }

  function drawDial() {
    const dial = el('dial'), NS = 'http://www.w3.org/2000/svg';
    const path = (d, stroke, width, fill = 'none') => { const p = document.createElementNS(NS, 'path'); for (const [k, v] of Object.entries({ d, stroke, 'stroke-width': width, fill }))
      p.setAttribute(k, v); dial.append(p); return p; };
    path('M8 112 A87 87 0 1 1 182 112 Z', '#f4e5c2', 2.5, '#173249');
    const polar = (a, r) => [95 + Math.cos(a) * r, 96 + Math.sin(a) * r].join(' ');
    for (let i = 0; i <= 28; i++) {
      const a = (-180 + i * 180 / 28) * Math.PI / 180;
      path('M' + polar(a, i % 4 === 0 ? 65 : 72) + ' L' + polar(a, 79), i >= 21 ? '#ff8654' : '#d7e9e6', i % 4 === 0 ? 3 : 2);
    }
    const needle = path('M95 15 L89 28 L101 28 Z', 'none', 0, '#ffd05d');
    return v => needle.setAttribute('transform', 'rotate(' + (-90 + clamp(v / 300, 0, 1) * 180) + ' 95 96)');
  }
  const gauge = drawDial();
  // Seven-segment strokes run clockwise from the top, followed by the middle bar.
  const segments = [
    'M2 0h14l2 1.5-3 1.5H4z', 'M16 4l3-2v9l-2 2-1-2z',
    'M17 14l2 2v8l-3-2v-6z', 'M2 25l2-2h11l3 2-2 1H3z',
    'M0 16l2-2 1 2v6l-3 2z', 'M0 2l3 2v7l-1 2-2-2z', 'M2 13l2-1.5h11l2 1.5-2 1.5H4z'
  ];
  const digitPaths = ['012345', '12', '01346', '01236', '1256', '02356', '023456', '012', '0123456', '012356']
    .map(digit => Array.from(digit, segment => segments[segment]).join(' '));
  const digitNodes = el('speed-digits').querySelectorAll('path');
  let lastSpeed = '';
  function updateSpeed(kmh) {
    const reading = kmh.toFixed(1);
    if (reading === lastSpeed) return;
    lastSpeed = reading;
    el('speed').textContent = reading;
    gauge(kmh);
    const digits = reading.replace('.', '').padStart(4, ' ');
    digitNodes.forEach((path, i) => path.setAttribute('d', digitPaths[digits[i]] || ''));
  }
  const map = el('map'), mc = map.getContext('2d'), base = document.createElement('canvas');
  base.width = map.width;
  base.height = map.height;
  let mx, my;
  function rebuildMap() {
    const points = Array.from({ length: 420 }, (_, i) => track.sample(track.length * i / 420));
    const xs = points.map(p => p.x), zs = points.map(p => p.z), minX = Math.min(...xs), minZ = Math.min(...zs), dx = Math.max(...xs) - minX, dz = Math.max(...zs) - minZ;
    const mapScale = Math.min((map.width - 18) / dx, (map.height - 14) / dz);
    mx = x => (x - minX - dx / 2) * mapScale + map.width / 2;
    my = z => (z - minZ - dz / 2) * mapScale + map.height / 2;
    const bg = base.getContext('2d');
    bg.clearRect(0, 0, base.width, base.height);
    bg.beginPath();
    points.forEach((p, i) => i ? bg.lineTo(mx(p.x), my(p.z)) : bg.moveTo(mx(p.x), my(p.z)));
    bg.closePath();
    bg.lineJoin = 'round';
    bg.lineWidth = 8;
    bg.strokeStyle = '#132d3e';
    bg.stroke();
    bg.lineWidth = 4;
    bg.strokeStyle = '#f5efcf';
    bg.stroke();
    track.gates.forEach(s => { const p = track.sample(s); bg.fillStyle = '#ffc354'; bg.fillRect(mx(p.x) - 2.5, my(p.z) - 2.5, 5, 5); });
    const start = points[0];
    for (const id of ['match-map', 'choice-map']) {
      const preview = el(id).getContext('2d');
      preview.clearRect(0, 0, base.width, base.height);
      preview.drawImage(base, 0, 0);
      preview.save();
      preview.translate(mx(start.x), my(start.z));
      preview.rotate(Math.atan2(start.tx, -start.tz));
      preview.beginPath();
      preview.moveTo(0, -7);
      preview.lineTo(5.5, 5);
      preview.lineTo(-5.5, 5);
      preview.closePath();
      preview.fillStyle = '#ff7955';
      preview.fill();
      preview.restore();
    }
    el('map-name').textContent = track.english.toUpperCase();
  }
  rebuildMap();
  const bottles = document.querySelectorAll('[data-drive="nitro"]');
  const flames = document.querySelectorAll('.mini-boost');
  const chargeMeter = el('charge'), chargeFill = el('fill');
  let lastCharge = -1, lastStock = -1, lastCanUse = false;
  function updateNitro() {
    const charge = Math.floor(drive.miniCharge(car) * 100);
    const changeStock = lastStock !== car.stock;
    if (charge !== lastCharge) {
      chargeFill.style.transform = 'scaleX(' + charge / 100 + ')';
      chargeMeter.setAttribute('aria-valuenow', charge);
      lastCharge = charge;
    }
    const canUse = phase === 'race' && car.penalty <= 0;
    const miniDisabled = !canUse || !!requested.brake || car.miniReady <= 0;
    for (const flame of flames) {
      if (flame.disabled !== miniDisabled) flame.disabled = miniDisabled;
    }
    if (!changeStock && canUse === lastCanUse) return;
    bottles.forEach(button => {
      const full = Number(button.dataset.slot) <= car.stock;
      button.classList.toggle('full', full);
      button.disabled = !full || !canUse;
    });
    lastStock = car.stock;
    lastCanUse = canUse;
  }

  function hud() {
    updateOrder();
    updateSpeed(car.speed * 3.6);
    updateNitro();
    el('time').textContent = timeText(playerFinishedAt ?? elapsed);
    const finishCountdown = el('finish-countdown');
    const showFinishCountdown = finishDeadline !== null && (phase === 'race' || phase === 'finishing');
    finishCountdown.hidden = !showFinishCountdown;
    if (showFinishCountdown)
      finishCountdown.firstElementChild.textContent = Math.ceil(finishDeadline - elapsed);
    const lap = String(clamp(Math.floor(progress / track.length) + 1, 1, LAPS));
    if (el('lap').textContent !== lap) {
      el('lap').textContent = lap;
      el('lap-caption').textContent = Number(lap) === LAPS ? '最後一圈' : '圈次';
    }
    el('hits').textContent = correct;
    el('misses').textContent = gateIndex - correct;
    const mode = car.penalty ? '緩速' : car.boosting ? boostLabels[car.boostKind] : car.miniReady ? '補油小噴' : ({ entry: '甩尾', slide: '甩尾', counter: '反打', recover: '回抓' })[car.phase] || '';
    el('drive-status').textContent = mode;
    document.body.classList.toggle('boosting', phase === 'race' && car.boosting);
    mc.clearRect(0, 0, map.width, map.height);
    mc.drawImage(base, 0, 0);
    for (const rival of rivals) {
      mc.beginPath();
      mc.arc(mx(rival.car.x), my(rival.car.z), 4, 0, 2 * Math.PI);
      mc.fillStyle = rival.color;
      mc.strokeStyle = '#132d3e';
      mc.lineWidth = 1.5;
      mc.fill();
      mc.stroke();
    }
    mc.save();
    mc.translate(mx(car.x), my(car.z));
    mc.rotate(car.yaw);
    mc.fillStyle = '#ff6d4c';
    mc.strokeStyle = '#fffbea';
    mc.lineWidth = 2;
    mc.beginPath();
    mc.moveTo(0, -8);
    mc.lineTo(5, 5);
    mc.lineTo(0, 3);
    mc.lineTo(-5, 5);
    mc.closePath();
    mc.fill();
    mc.stroke();
    mc.restore();
  }
  const lines = document.createElement('div');
  lines.className = 'streaks';
  lines.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 10; i++) {
    const line = document.createElement('i');
    line.style.setProperty('--angle', (i * 36 + 9) + 'deg');
    lines.append(line);
  }
  stage.insertBefore(lines, el('hud'));
  let hudAge = 0;

  function interpolatePose(target, car, previous, fraction) {
    Object.assign(target, car);
    target.x = previous.x + (car.x - previous.x) * fraction;
    target.z = previous.z + (car.z - previous.z) * fraction;
    target.yaw = previous.yaw + wrapAngle(car.yaw - previous.yaw) * fraction;
  }

  function seatOnRoad(root, pose, hint) {
    root.rotation.set(0,-pose.yaw,0,'YXZ');
    if (!track.height) { pose.altitude=pose.slopeX=pose.slopeZ=0; return; }
    const p=track.project(pose.x,pose.z,hint);
    pose.altitude=track.height(p.s);
    const grade=track.grade(p);
    pose.slopeX=grade*p.tx;
    pose.slopeZ=grade*p.tz;
    root.rotation.x=Math.atan(pose.slopeX*Math.sin(pose.yaw)-pose.slopeZ*Math.cos(pose.yaw));
    root.rotation.z=Math.atan(pose.slopeX*Math.cos(pose.yaw)+pose.slopeZ*Math.sin(pose.yaw));
  }

  function frame(now) {
    requestAnimationFrame(frame);
    const raw = last ? (now - last) / 1000 : 0, dt = clamp(raw, 0, .18);
    last = now;
    if (document.hidden || phoneInPortrait())
      return;
    const moving = activePhases.includes(phase);
    if (!moving && !dirty)
      return;
    if (moving && raw > 0) {
      slowFrames = raw > .048 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
      // Restore detail after a demanding section, with headroom for slower devices.
      smoothTime = raw < .023 ? smoothTime + raw : Math.max(0, smoothTime - .25);
      if ((slowFrames > 24 && pixelLimit > .72) || (smoothTime > 5 && pixelLimit < maxRatio)) {
        pixelLimit = slowFrames > 24 ? Math.max(.72, pixelLimit * .80) : Math.min(maxRatio, pixelLimit + .25);
        slowFrames = smoothTime = 0;
        resize();
      }
    }
    if (phase === 'matching') {
      advanceMatch(matchElapsed + dt);
    }
    else if (phase === 'countdown') {
      const tick = Math.ceil(countdown);
      countdown = Math.max(0, countdown - dt);
      if (Math.ceil(countdown) !== tick) {
        el('countdown').textContent = Math.ceil(countdown) || 'GO!';
        if (countdown && countdown <= cfg.launchLead)
          el('countdown').dataset.launch = 'ready';
        beep(countdown ? 460 : 870, countdown ? .1 : .28);
      }
      if (!countdown) {
        Object.assign(inputs, requested);
        goTime = 1;
        phaseTo('race');
        ClassicRivals.launchPack(rivals);
        delete el('countdown').dataset.launch;
        if (launchArmed && inputs.throttle) tryLaunch();
        launchArmed = false;
        accum = 0;
      }
    }
    else if (phase === 'race' || phase === 'finishing') {
      accum += dt;
      while (accum >= step && (phase === 'race' || phase === 'finishing')) {
        solve(step, now - (accum - step) * 1000);
        accum -= step;
      }
    }
    if (moving) {
      if (lapAnnouncementTime > 0 && (lapAnnouncementTime -= dt) <= 0)
        lapAnnouncement.hidden = true;
      if (recoveryTime > 0 && (recoveryTime -= dt) <= 0)
        recoveryNotice.hidden = true;
    }
    if (phase === 'grid') {
      introCamera();
      ClassicKartArt.update(model, car, 0);
      model.root.rotation.set(0,-car.yaw,0);
    }
    else {
      const rig = renderCar.cameraState;
      const f = clamp(accum / step, 0, 1);
      interpolatePose(renderCar, car, previousPose, f);
      renderCar.cameraState = rig;
      const recoveryOpacity = recoveryTime > 0 && !reducedMotion.matches
        ? 1 - .58 * Math.sin(recoveryTime * 2 * Math.PI) ** 2 : 1;
      seatOnRoad(model.root, renderCar, projection.s);
      ClassicKartArt.update(model, renderCar, moving ? dt : 0, recoveryOpacity);
      for (const rival of rivals) {
        const view = rivalViews.get(rival.id);
        if (!view || !view.model.root.visible) continue;
        interpolatePose(view.pose, rival.car, rival.previousPose, f);
        seatOnRoad(view.model.root, view.pose, rival.projection.s);
        ClassicKartArt.updateRival(view.model, view.pose, moving ? dt : 0);
      }
      const gridView = 1 - clamp(elapsed / cfg.gridViewSeconds, 0, 1);
      if (playerFinishedAt === null) drive.camera(camera, renderCar, dt, cameraMode, false, gridView);
      hudAge += dt;
      if (hudAge >= .04 || dirty) {
        hud();
        hudAge = 0;
      }
      if (motor)
        motor.update({ elapsed, speed: car.speed * 3.6, boost: car.boosting ? Math.max(car.miniTimer, car.tankTimer, car.launchTimer) : 0,
          drifting: car.skidding, driftCharge: Math.min(1, Math.abs(car.slip)), skid: car.penalty });
    }
    renderer.render(scene, camera);
    dirty = false;
  }
  window.ClassicRace = { telemetry: () => ({ phase, elapsed, difficulty, trackId: track.id, launchUsed, car: { ...car, cameraState: undefined }, progress, projection: { ...projection },
      place: levelAtStart() ? null : standings().findIndex(r => r.id === 'player') + 1,
      rivals: rivals.map(r => ({ id: r.id, name: r.name, x: r.car.x, z: r.car.z, speed: r.car.speed, progress: r.progress, finishedAt: r.finishedAt })),
      gateIndex, question: question ? { correctLane: question.correctLane, choices: question.choices.map(w => w.word), meaning: question.answer.chinese } : null,
      correct, wrong: gateIndex - correct, vocabCount: words.length, cameraMode, fov: camera.fov, drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles }) };
  view.addEventListener('webglcontextlost', () => { away(); showFailure('3D 顯示已中斷，請重新整理以載入賽道。'); });
  syncQuestionModes();
  el('start').disabled = !GameData.ready();
  el('start').innerHTML = '開始競速 <svg aria-hidden="true"><use href="#arrow"/></svg>';
  resize();
  requestAnimationFrame(frame);
})();
