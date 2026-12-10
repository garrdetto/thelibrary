(() => {
  const SKILLS = 13;
  const img = (src) => `<img class="qicon" src="${src}" alt="" draggable="false" decoding="async">`;
  // two sets of skill icons: 'hd' (one scene per skill, img/skill-hd-N.webp) and 'classic' (the machine badges,
  // img/skill-N.webp). The owner picks the site's set in the admin console (Quarry Works → Settings → Page colours);
  // a player can choose their own in Options when the owner allows it.
  const file = (set, i) => set === 'classic' ? `img/skill-${i}.webp` : `img/skill-hd-${i}.webp`;
  const listeners = [];
  const QIcons = {
    set: 'hd',
    skill: [],
    src: (i) => file(QIcons.set, i),
    ui: Object.fromEntries(['skills', 'plant', 'company', 'keys', 'crew', 'chat', 'options'].map(k => [k, img(`img/ui-${k}.webp`)])),
    use(set) {
      set = set === 'classic' ? 'classic' : 'hd';
      const changed = set !== QIcons.set || !QIcons.skill.length;
      QIcons.set = set;
      QIcons.skill = Array.from({ length: SKILLS }, (_, i) => img(file(set, i)));
      if (changed) {
        for (let i = 0; i < SKILLS; i++) { const p = new Image(); p.src = file(set, i); }
        for (const f of listeners) try { f(set); } catch (e) {}
      }
    },
    onChange(f) { listeners.push(f); },
  };
  window.QIcons = QIcons;
  QIcons.use('hd');
})();
