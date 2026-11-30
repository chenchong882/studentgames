/* Each game has one looping music element. Retry blocked playback on real input. */
window.GameMusic = (() => {
  let active = null;
  let pending = null;
  let rejected = false;

  function play(audio) {
    if (document.hidden) return;
    if (active !== audio) {
      active = audio;
      pending = null;
      rejected = false;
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

  function retryAfterInput(event) {
    if (!active || !event.isTrusted || event.repeat || event.key === 'Escape') return;
    play(active);
  }

  for (const type of ['click', 'touchend', 'keydown']) {
    window.addEventListener(type, retryAfterInput, { capture: true, passive: true });
  }

  return { play, pause, cancelRetry };
})();
