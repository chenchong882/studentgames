(() => {
  'use strict';

  function create({ setDucked }) {
    return {
      unlock: WordAudio.unlock,
      play(word, key, isCurrent, onError) {
        WordAudio.question(word, {
          key,
          isCurrent,
          onActive: setDucked,
          onend: reason => { if (reason === 'error') onError(); }
        });
      },
      replay(word) { WordAudio.replay(word, {onActive: setDucked}); },
      stop: WordAudio.stop
    };
  }

  window.ClassicKartListening = { create };
})();
