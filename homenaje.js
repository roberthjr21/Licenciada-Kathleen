const motion = matchMedia('(prefers-reduced-motion: reduce)');

function assembleTitle() {
  if (motion.matches || !Element.prototype.animate) return;
  const faces = ['👧🏽', '👦🏻', '👧🏿', '👦🏽', '👧🏻', '👦🏾', '🧒🏼', '👧🏾'];
  const colors = ['#9b5878', '#427871', '#b45f45', '#656e9a', '#8a6075'];
  const letters = [];
  const animations = [];
  document.querySelectorAll('.title-word').forEach(word => {
    const characters = [...word.textContent];
    word.replaceChildren(...characters.map(character => {
      const letter = document.createElement('i');
      letter.className = 'motion-letter';
      letter.textContent = character;
      letters.push(letter);
      return letter;
    }));
  });
  const positions = letters.map(letter => letter.getBoundingClientRect());
  letters.forEach((letter, index) => {
    const actor = document.createElement('span');
    actor.className = 'carrier';
    actor.style.setProperty('--shirt', colors[index % colors.length]);
    for (const part of ['face', 'shirt', 'shoes']) {
      const piece = document.createElement('span');
      piece.className = part;
      if (part === 'face') piece.textContent = faces[index % faces.length];
      actor.append(piece);
    }
    letter.append(actor);
    const position = positions[index];
    const distance = index % 2 ? innerWidth - position.left + 24 : -position.right - 24;
    const delay = index * 69;
    const travel = letter.animate([
      {transform: `translate(${distance}px, 18px)`, opacity: 0, easing: 'cubic-bezier(.24,.7,.25,1)'},
      {opacity: 1, offset: .16},
      {transform: 'translate(0, 2px)', offset: .78},
      {transform: 'translate(0, -4px)', offset: .9},
      {transform: 'translate(0, 0)'}
    ], {duration: 960, delay, fill: 'backwards'});
    animations.push(travel);
    travel.onfinish = () => {
      actor.classList.add('placed');
      const exit = actor.animate([
        {transform: 'translateX(0)', opacity: 1},
        {transform: `translate(${distance}px, 12px)`, opacity: 0}
      ], {duration: 470, delay: 230, easing: 'ease-in'});
      animations.push(exit);
      exit.onfinish = () => actor.remove();
    };
  });
  motion.addEventListener('change', () => {
    if (!motion.matches) return;
    animations.forEach(animation => animation.cancel());
    document.querySelectorAll('.carrier').forEach(actor => actor.remove());
  }, {once: true});
}

assembleTitle();

const scene = document.querySelector('#scene');
const envelope = document.querySelector('#abrir-carta');
const envelopeWrap = document.querySelector('#env-wrap');
const letterWrap = document.querySelector('#contenido-carta');

function revealLetter() {
  envelopeWrap.hidden = true;
  letterWrap.hidden = false;
  letterWrap.querySelector('article').focus();
}

envelope.addEventListener('click', () => {
  if (scene.classList.contains('opening')) return;
  scene.classList.add('opening');
  envelope.setAttribute('aria-expanded', 'true');
  if (motion.matches) revealLetter();
  else setTimeout(revealLetter, 820);
});

document.querySelector('#guardar-carta').addEventListener('click', () => {
  scene.classList.remove('opening');
  envelope.setAttribute('aria-expanded', 'false');
  letterWrap.hidden = true;
  envelopeWrap.hidden = false;
  envelope.focus();
});
