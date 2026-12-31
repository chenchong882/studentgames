// Quiz data and the physical portals share one lane ordering, from the driver's left to right.
(() => {
  'use strict';

  function shuffle(items) {
    const result = items.slice();
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }

  function prepare(words) {
    return GameData.uniqueWords(words.filter(w => w.word && w.chinese));
  }

  function pictureWords(words) {
    // The same emoji can arrive with or without an explicit presentation selector.
    const emojiGlyph = /^(?:[#*0-9]\u20e3|[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\u200d\u{e0020}-\u{e007f}]+)$/u;
    const pictures = words.flatMap(entry => {
      const emoji = entry.emoji?.replace(/[\uFE0E\uFE0F]/g, '');
      return emoji && emojiGlyph.test(emoji) ? [{ entry, emoji }] : [];
    });
    return GameData.picturePool(pictures).map(({ entry }) => entry);
  }

  function questions(words, count, mode = 'text') {
    const picture = mode === 'listen-picture';
    const pool = picture ? pictureWords(words) : words;
    if (pool.length < 3) return [];
    const choiceKey = picture ? entry => entry.emoji : entry => entry.chinese.toLocaleLowerCase();
    const deck = [];
    const questionLimit = GameData.createWordQuestionLimit();
    while (deck.length < count) {
      const answer = questionLimit.draw(pool);
      if (!answer) break;
      const distractors = [], used = new Set([choiceKey(answer)]);
      for (const candidate of shuffle(pool)) {
        const key = choiceKey(candidate);
        if (candidate.word === answer.word || used.has(key))
          continue;
        used.add(key);
        distractors.push(candidate);
        if (distractors.length === 2)
          break;
      }
      const choices = shuffle([answer, ...distractors]);
      deck.push({ answer, choices, correctLane: choices.indexOf(answer), picture });
    }
    return deck;
  }

  function build(scene, track) {
    const T = THREE;
    const navy = new T.MeshLambertMaterial({ color: 0x21425c });
    const paint = new T.MeshLambertMaterial({ color: 0xffc75a });
    const foot = new T.MeshLambertMaterial({ color: 0xf4efe3 });
    const roadPaint = new T.MeshBasicMaterial({ color: 0xffe7a4, polygonOffset: true, polygonOffsetFactor: -3 });
    const unitBox = new T.BoxGeometry(), plates = [], transforms = new Map();
    const mover = new T.Object3D();
    const plane = new T.PlaneGeometry(track.halfWidth * 2 / 3 - .24, 2.5);
    for (const distance of track.gates) {
      const { x, z, tx, tz } = track.sample(distance), yaw = Math.atan2(tx, -tz);
      const base=track.height ? track.height(distance) : 0;
      function addBox(material, right, up, along, w, h, d) {
        mover.position.set(x - tz * right + tx * along, base + up, z + tx * right + tz * along);
        mover.rotation.set(0, -yaw, 0);
        mover.scale.set(w, h, d);
        mover.updateMatrix();
        if (!transforms.has(material))
          transforms.set(material, []);
        transforms.get(material).push(mover.matrix.clone());
      }
      const width = track.halfWidth * 2 / 3;
      // Intermediate posts end overhead. A kart can change lanes all the way to the timing line.
      for (const side of [-1, 1]) {
        addBox(navy, side * (track.halfWidth + .62), 3, 0, .62, 6, .62);
        addBox(foot, side * (track.halfWidth + .62), .55, 0, 1.06, 1.1, 1);
        addBox(paint, side * (track.halfWidth + .62), 2.4, 0, .7, .42, .7);
      }
      addBox(navy, 0, 5.85, 0, track.halfWidth * 2 + 1.25, 2.75, .50);
      addBox(paint, 0, 7.24, 0, track.halfWidth * 2 + 1.35, .17, .59);
      addBox(roadPaint, 0, .038, 0, track.halfWidth * 2, .018, .26);
      for (const side of [-1, 1]) {
        addBox(paint, side * width / 2, 4.1, 0, .30, 1.4, .42);
        for (let dash = 0; dash < 7; dash++)
          addBox(roadPaint, side * width / 2, .034, -2 - dash * 3.5, .11, .02, 2);
      }
      const panels = [];
      for (let lane = 0; lane < 3; lane++) {
        const lateral = (lane - 1) * width, canvas = document.createElement('canvas');
        canvas.width = 768;
        canvas.height = 212;
        const tex = new T.CanvasTexture(canvas);
        tex.colorSpace = T.SRGBColorSpace;
        tex.anisotropy = 2;
        const panel = new T.Mesh(plane, new T.MeshBasicMaterial({ map: tex }));
        panel.position.set(x - tz * lateral - tx * .265, base + 5.85, z + tx * lateral - tz * .265);
        panel.rotation.y = -yaw;
        scene.add(panel);
        panels.push({ c: canvas.getContext('2d'), tex });
      }
      plates.push(panels);
    }
    for (const [material, matrices] of transforms) {
      const parts = new T.InstancedMesh(unitBox, material, matrices.length);
      matrices.forEach((m, i) => parts.setMatrixAt(i, m));
      scene.add(parts);
    }
    function paintLane({ c, tex }, lane, value, picture) {
      c.fillStyle = '#255d70';
      c.fillRect(0, 0, 768, 212);
      c.fillStyle = '#174254';
      c.fillRect(0, 0, 768, 50);
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      c.fillStyle = '#ffdf8d';
      c.font = 'bold 30px Arial';
      c.fillText(['◀   LEFT', '◆   CENTER', 'RIGHT   ▶'][lane], 384, 26);
      c.fillStyle = '#fff8e6';
      if (picture) {
        c.fillRect(262, 58, 244, 146);
        c.fillStyle = '#174254';
        c.font = '126px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
        c.fillText(value, 384, 132, 220);
      } else {
        c.font = 'bold 79px Arial';
        c.fillText(value, 384, 132, 722);
      }
      tex.needsUpdate = true;
    }
    function set(index, question) {
      const picture = question?.picture;
      plates[index].forEach((p, lane) => {
        const choice = question?.choices[lane];
        paintLane(p, lane, (picture ? choice?.emoji : choice?.word) || '◇', picture);
      });
    }
    plates.forEach((_, i) => set(i, null));
    return { set };
  }
  // Chassis bounds in metres, including the bumpers and outer wheels in kart.js.
  const front = 1.50, rear = 1.38, side = 1.01;
  const reach = Math.hypot(front, side);
  function footprint(pose, gate) {
    const dx = pose.x - gate.x, dz = pose.z - gate.z;
    const along = dx * gate.tx + dz * gate.tz, across = -dx * gate.tz + dz * gate.tx;
    const yaw = pose.yaw - Math.atan2(gate.tx, -gate.tz);
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    return {
      leading: along + Math.max(front * cos, -rear * cos) + side * Math.abs(sin),
      left: across + Math.min(front * sin, -rear * sin) - side * Math.abs(cos),
      right: across + Math.max(front * sin, -rear * sin) + side * Math.abs(cos)
    };
  }

  function answerLane(left, right, halfWidth, approach) {
    const width = halfWidth * 2 / 3;
    let best = 0, most = -1;
    for (let lane = 0; lane < 3; lane++) {
      const start = lane * width - halfWidth;
      const overlap = Math.max(0, Math.min(right, start + width) - Math.max(left, start));
      // An exact split keeps the approach side. Never consult the correct answer.
      if (overlap > most + 1e-9 || (Math.abs(overlap - most) <= 1e-9 && approach > start)) {
        best = lane;
        most = overlap;
      }
    }
    return best;
  }

  function stationFor(track, gateIndex) {
    const count = track.gates.length;
    return Math.floor(gateIndex / count) * track.length + track.gates[gateIndex % count];
  }

  function crossingLane(track, station, from, to, previousPose, pose) {
    if (to <= from || to + reach < station || from >= station) return null;
    const gate = track.sample(station), end = footprint(pose, gate);
    if (end.leading < 0 && to < station) return null;
    // Interpolate both edges at first contact, before a late turn can change the answer.
    const start = footprint(previousPose, gate);
    const t = start.leading >= 0 ? 0 : end.leading <= 0 ? 1 : -start.leading / (end.leading - start.leading);
    return answerLane(start.left + (end.left - start.left) * t,
      start.right + (end.right - start.right) * t, track.halfWidth, (start.left + start.right) / 2);
  }

  window.ClassicGates = { prepare, pictureWords, questions, build, answerLane, stationFor, crossingLane };
})();
