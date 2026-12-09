(() => {
  const SKILLS = 13;
  const img = (src) => `<img class="qicon" src="${src}" alt="" draggable="false" decoding="async">`;
  window.QIcons = {
    skill: Array.from({ length: SKILLS }, (_, i) => img(`img/skill-${i}.webp`)),
    ui: Object.fromEntries(['skills', 'plant', 'company', 'keys', 'crew', 'chat'].map(k => [k, img(`img/ui-${k}.webp`)])),
  };
  for (let i = 0; i < SKILLS; i++) { const p = new Image(); p.src = `img/skill-${i}.webp`; }
})();
