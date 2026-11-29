(() => {
  'use strict';

  function create({ getContext, setDucked }) {
    const synth = window.speechSynthesis;
    const Utterance = window.SpeechSynthesisUtterance;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let active = null, primed = false, voices = [], cancelledAt = -Infinity;

    function loadVoices() {
      voices = synth.getVoices();
    }
    if (synth) {
      loadVoices();
      synth.addEventListener('voiceschanged', loadVoices);
    }

    // Both players must be primed from a real button click before the race.
    function unlock() {
      window.WordAudio?.unlock();
      if (!synth || !Utterance || primed) return;
      try {
        const warmup = new Utterance(' ');
        warmup.lang = 'en-US';
        warmup.volume = 0;
        synth.resume();
        synth.speak(warmup);
        primed = true;
      } catch (_) { }
    }

    function cancelSpeech() {
      if (!synth || !synth.speaking && !synth.pending) return;
      cancelledAt = performance.now();
      synth.cancel();
    }

    function finish(request, reason) {
      if (active !== request) return;
      active = null;
      clearTimeout(request.watchdog);
      if (request.utterance) {
        request.utterance.onend = request.utterance.onerror = null;
        if (reason !== 'ended') cancelSpeech();
      }
      if (request.context && request.context.state !== 'closed')
        request.context.resume().catch(() => { });
      setDucked(false);
      if (reason === 'error') request.onError?.();
    }

    function stop() {
      const request = active;
      if (!request) return;
      finish(request, 'cancelled');
      if (request.recording) window.WordAudio?.stop();
    }

    function playSpeech(request) {
      if (active !== request) return;
      if (!synth || !Utterance) {
        finish(request, 'error');
        return;
      }

      function speak() {
        if (active !== request) return;
        try {
          const utterance = new Utterance(request.word);
          const voice = voices.find(v => /^en[-_]US/i.test(v.lang)) || voices.find(v => /^en/i.test(v.lang));
          if (voice) utterance.voice = voice;
          utterance.lang = 'en-US';
          utterance.rate = .85;
          utterance.onend = () => finish(request, 'ended');
          utterance.onerror = () => finish(request, 'error');
          request.utterance = utterance;
          synth.resume();
          synth.speak(utterance);
        } catch (_) {
          finish(request, 'error');
        }
      }

      function queueSpeech() {
        if (active !== request) return;
        // Safari may drop an utterance started immediately after cancellation.
        const delay = 80 - (performance.now() - cancelledAt);
        if (delay > 0) setTimeout(speak, delay);
        else speak();
      }

      request.watchdog = setTimeout(() => finish(request, 'error'), 6000);
      const ctx = getContext();
      if (ios && ctx && ctx.state !== 'closed') {
        // Free the iOS audio session for system speech. Recorded clips can mix normally.
        request.context = ctx;
        ctx.suspend().then(queueSpeech, queueSpeech);
      } else {
        queueSpeech();
      }
    }

    function play(word, onError) {
      stop();
      cancelSpeech();
      const request = { word, onError, recording: true };
      active = request;
      setDucked(true);
      const onend = reason => {
        if (active !== request) return;
        request.recording = false;
        if (reason === 'error' && !document.hidden) playSpeech(request);
        else finish(request, reason);
      };
      if (!window.WordAudio?.play(word, { onend })) {
        request.recording = false;
        playSpeech(request);
      }
    }

    return { unlock, play, stop,
      needsExclusiveAudio: () => ios && active !== null && !active.recording };
  }

  window.ClassicKartListening = { create };
})();
