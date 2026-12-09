/* Each game has one looping music element. Retry blocked playback on real input. */
window.GameMusic = (() => {
  const duckedLevel = .25;
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const levels = new WeakMap();
  let musicContext = null;
  let music = null;
  let active = null;
  let pending = null;
  let rejected = false;
  let leaving = false;
  let voiceActive = false;
  let voiceNeedsSilence = false;
  let musicSuspension = null;

  function getVolume(audio) {
    return levels.get(audio)?.volume ?? audio.volume;
  }

  function syncVolume(audio) {
    const mix = levels.get(audio);
    if (!mix) return;
    const volume = mix.volume * (voiceActive && audio === music ? duckedLevel : 1);
    if (mix.gain) mix.gain.gain.value = volume;
    else audio.volume = volume;
  }

  function setVolume(audio, volume) {
    const mix = levels.get(audio);
    if (mix) mix.volume = volume;
    else levels.set(audio, { volume, gain: null });
    syncVolume(audio);
  }

  function prepareMusicGain(audio) {
    const mix = levels.get(audio);
    if (!ios || !mix || mix.gain || location.protocol === 'file:') return;
    // iOS Safari controls media-element volume in hardware. Set the mix in Web Audio.
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) return;
    try {
      musicContext ??= new Context();
      const gain = musicContext.createGain();
      gain.connect(musicContext.destination);
      musicContext.createMediaElementSource(audio).connect(gain);
      mix.gain = gain;
      audio.volume = 1;
    } catch (_) {
      // Leave native playback available if Web Audio cannot route this element.
    }
  }

  function setVoiceActive(on, pauseForSpeech = false) {
    const wasPausedForSpeech = voiceNeedsSilence;
    voiceActive = on;
    voiceNeedsSilence = on && pauseForSpeech;
    if (music) syncVolume(music);
    if (voiceNeedsSilence && !wasPausedForSpeech && music) {
      // Only iOS system speech needs the audio session. Recordings can keep mixing.
      pending = null;
      if (!music.paused) music.pause();
      if (musicContext && musicContext.state !== 'closed') {
        musicSuspension = musicContext.suspend().catch(() => {});
      }
    } else if (wasPausedForSpeech && !voiceNeedsSilence && active) {
      play(active);
    }
    if (!voiceNeedsSilence) musicSuspension = null;
    return musicSuspension;
  }

  function play(audio) {
    if (leaving || document.hidden) return;
    const previous = music;
    music = audio;
    if (previous && previous !== audio) syncVolume(previous);
    if (active !== audio) {
      active = audio;
      pending = null;
      rejected = false;
    }
    if (voiceNeedsSilence) return;
    prepareMusicGain(audio);
    syncVolume(audio);
    if (levels.get(audio)?.gain && musicContext.state !== 'running') {
      musicContext.resume().catch(() => {});
    }
    if (pending || (!audio.paused && !audio.error && !rejected)) return;
    if (audio.error) audio.load();
    rejected = false;
    const request = audio.play();
    if (!request) return;
    pending = request;
    request.then(() => {
      if (pending === request) pending = null;
    }, () => {
      if (pending !== request) return;
      pending = null;
      rejected = true;
    });
  }

  function cancelRetry(audio) {
    if (active !== audio) return;
    active = null;
    pending = null;
    rejected = false;
  }

  function pause(audio) {
    cancelRetry(audio);
    audio.pause();
  }

  function stopMusic() {
    // The last music element may still be fading after its retry was cancelled.
    if (music) pause(music);
  }

  function stopForNavigation() {
    leaving = true;
    stopMusic();
  }

  function leave(url) {
    stopForNavigation();
    window.WordAudio?.stop(true);
    location.href = url;
  }

  function retryAfterInput(event) {
    if (!active || !event.isTrusted || event.repeat || event.key === 'Escape') return;
    play(active);
  }

  for (const type of ['click', 'touchend', 'keydown']) {
    window.addEventListener(type, retryAfterInput, { capture: true, passive: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopMusic();
  });
  window.addEventListener('pagehide', stopForNavigation);
  window.addEventListener('pageshow', () => { leaving = false; }, true);

  return { play, pause, cancelRetry, leave, getVolume, setVolume, setVoiceActive,
    hasActiveMusic: () => !!active };
})();
