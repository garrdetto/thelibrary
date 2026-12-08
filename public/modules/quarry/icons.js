(() => {
  const NAMES = ['Hand Digging', 'Excavation', 'Hauling', 'Loading', 'Grading', 'Drilling', 'Blasting', 'Road Building', 'Rail Haulage', 'Conveyors', 'Surveying', 'Safety'];
  const img = (src, alt) => `<img class="qicon" src="${src}" alt="${alt}" draggable="false" decoding="async">`;
  window.QIcons = {
    skill: NAMES.map((n, i) => img(`img/skill-${i}.webp`, '')),
    ui: { skills: img('img/ui-skills.webp', ''), keys: img('img/ui-keys.webp', ''), crew: img('img/ui-crew.webp', ''), chat: img('img/ui-chat.webp', '') },
  };
  for (let i = 0; i < 12; i++) { const p = new Image(); p.src = `img/skill-${i}.webp`; }
})();
