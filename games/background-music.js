/* Each game has one looping music element. Retry blocked playback on real input. */
window.GameMusic = (() => {
  let music = null;
  let active = null;
  let pending = null;
  let rejected = false;
  let leaving = false;
  let voiceActive = false;
  let voiceNeedsSilence = false;
  let mutedMusic = null;
  let previousMute = false;

  function syncMute() {
    const next = voiceActive ? music : null;
    if (next === mutedMusic) return;
    if (mutedMusic) mutedMusic.muted = previousMute;
    mutedMusic = next;
    if (mutedMusic) {
      previousMute = mutedMusic.muted;
      mutedMusic.muted = true;
    }
  }

  function setVoiceActive(on, pauseForSpeech = false) {
    const wasPausedForSpeech = voiceNeedsSilence;
    voiceActive = on;
    voiceNeedsSilence = on && pauseForSpeech;
    syncMute();
    if (voiceNeedsSilence && !wasPausedForSpeech && music) {
      // iOS system speech needs the audio session. Keep the game's retry intent.
      pending = null;
      if (!music.paused) music.pause();
    } else if (wasPausedForSpeech && !voiceNeedsSilence && active) {
      play(active);
    }
  }

  function play(audio) {
    if (leaving || document.hidden) return;
    music = audio;
    if (active !== audio) {
      active = audio;
      pending = null;
      rejected = false;
    }
    syncMute();
    if (voiceNeedsSilence) return;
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

  return { play, pause, cancelRetry, leave, setVoiceActive };
})();
