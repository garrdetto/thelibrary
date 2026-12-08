// Skill and panel icons: flat multi-tone vector art (no gradients, so a copy inside a hidden pane still draws),
// 32 x 32, outlined for a crisp read at small sizes. window.QIcons.skill[i] follows the skill order in ui.js.
(() => {
  const C = { steel: '#cfd6dd', steelD: '#8b96a3', steelK: '#5b6570', dark: '#262a30', tread: '#1b1e22', wood: '#b9824c', woodD: '#7a4f28',
    yel: '#f4c24a', yelD: '#d6961c', yelL: '#ffe08a', org: '#ff8a2a', red: '#e0503a', redD: '#b8361f', glass: '#86c8f4', rock: '#a48a68', rockD: '#6f5a42',
    road: '#3d4248', white: '#f6f2e8', green: '#6fbf4a', dirt: '#7a5a3a' };
  const svg = (inner, size) => `<svg viewBox="0 0 32 32" width="${size || '100%'}" height="${size || '100%'}" aria-hidden="true" focusable="false"><g stroke="#0b0c0e" stroke-width=".7" stroke-linejoin="round" stroke-linecap="round">${inner}</g></svg>`;
  const wheel = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${C.tread}"/><circle cx="${x}" cy="${y}" r="${r * 0.45}" fill="${C.steelD}"/><circle cx="${x}" cy="${y}" r="${r * 0.15}" fill="${C.dark}" stroke="none"/>`;
  const skill = [
    // Hand Digging: crossed pickaxe and shovel
    `<path d="M7.6 27.6 L20.6 8.6" stroke="${C.woodD}" stroke-width="3.2"/><path d="M7.6 27.6 L20.6 8.6" stroke="${C.wood}" stroke-width="2" fill="none"/>
     <path d="M9 7.6 Q20.5 1.6 30.4 11.6 L28.6 13.2 Q20.6 6.8 10.2 9.8 Z" fill="${C.steel}"/><path d="M20.4 4.6 L22.6 3.6 L23.2 6.6 L21 7.4 Z" fill="${C.steelK}"/>
     <path d="M10.4 7.2 L24.4 21.2" stroke="${C.woodD}" stroke-width="3" fill="none"/><path d="M10.4 7.2 L24.4 21.2" stroke="${C.wood}" stroke-width="1.8" fill="none"/>
     <path d="M6.8 5.2 L10.8 3.8 L12.6 8.6 L8.6 10 Z" fill="${C.dark}"/>
     <path d="M22.2 20.4 L25.8 16.8 L30.6 21.6 Q31.6 26.8 29.4 28.6 Q25.4 30.6 21.4 26 Z" fill="${C.steelD}"/><path d="M25.6 18.6 L29.6 22.4 Q30.2 25.6 28.8 27" fill="none" stroke="${C.steel}" stroke-width="1.1"/>`,
    // Excavation: excavator on tracks, boom, stick and bucket
    `<rect x="2.6" y="22.6" width="18.4" height="6" rx="3" fill="${C.tread}"/>${[5.8, 11.6, 17.6].map(x => `<circle cx="${x}" cy="25.6" r="1.7" fill="${C.steelK}"/>`).join('')}
     <path d="M4 22.6 V14 H13 L16.4 17.6 V22.6 Z" fill="${C.yel}"/><path d="M4 18.6 H16.4" stroke="${C.yelD}" fill="none"/><path d="M9.6 15.2 H12.4 L14.8 18 H9.6 Z" fill="${C.glass}"/>
     <path d="M2.4 16 H4 V21 H2.4 Z" fill="${C.yelD}"/>
     <path d="M14.6 18.4 L22.4 6.4 L25.6 7.8 L17.8 20 Z" fill="${C.yelD}"/><path d="M22.6 6.6 L29.4 13.6 L27.6 15.4 L21.6 9 Z" fill="${C.yel}"/>
     <path d="M27 13.4 L31.4 16 L29.6 21.6 L25 19.4 Z" fill="${C.steelK}"/><path d="M25 19.4 L24.2 21 M27 20.4 L26.4 22 M29 21.2 L28.6 22.8" stroke="${C.steel}" fill="none"/>
     <circle cx="22.8" cy="7.6" r="1" fill="${C.dark}"/>`,
    // Hauling: dump truck with a heaped load
    `<path d="M3.4 9.6 Q7 3.6 11 7 Q14.4 3 19 8 L19.6 10.4 H3 Z" fill="${C.rock}"/><circle cx="8" cy="7.6" r="1.4" fill="${C.rockD}"/><circle cx="14.6" cy="6.8" r="1.2" fill="${C.rockD}"/>
     <path d="M1.6 10 H21 L19 20.2 H3.6 Z" fill="${C.yel}"/><path d="M6.6 11 L7.2 19.4 M11.6 11 L11.8 19.4 M16.6 11 L16.2 19.4" stroke="${C.yelD}" fill="none"/>
     <path d="M20 12.4 H25.6 L30.4 18 V22.4 H20 Z" fill="${C.yel}"/><path d="M21.6 13.8 H25 L28.2 17.8 H21.6 Z" fill="${C.glass}"/>
     <rect x="2.8" y="20.2" width="27.6" height="3" fill="${C.dark}"/>${wheel(8, 24.4, 4.2)}${wheel(24.6, 24.4, 4.2)}`,
    // Loading: wheel loader with a raised, full bucket
    `<path d="M12 12 H23 L25.6 16 V22.4 H12 Z" fill="${C.yel}"/><path d="M14 5.2 H22 V12 H14 Z" fill="${C.dark}"/><path d="M15.2 6.4 H20.8 V11 H15.2 Z" fill="${C.glass}"/>
     <path d="M23.6 12.6 H26.4 V9" stroke="${C.dark}" stroke-width="1.4" fill="none"/>
     <path d="M12.6 16 L5.6 9.6 L7.4 7.6 L14.2 13.6 Z" fill="${C.yelD}"/>
     <path d="M3.4 4.2 Q6 2 8.4 4 L8.6 4.6 H2.8 Z" fill="${C.rock}"/><path d="M1.4 4.6 L9 4 L8.8 11.4 Q4.6 12.4 1.4 9.4 Z" fill="${C.steelK}"/><path d="M1.4 9.4 L0.8 10.8" stroke="${C.steel}" fill="none"/>
     ${wheel(11.6, 24.4, 4.6)}${wheel(23.4, 24.4, 4.6)}`,
    // Grading: dozer with blade and tracks
    `<path d="M9 13.4 H23.6 V21.6 H9 Z" fill="${C.yel}"/><path d="M12 6.6 H20.6 V13.4 H12 Z" fill="${C.dark}"/><path d="M13.2 7.8 H19.4 V12.4 H13.2 Z" fill="${C.glass}"/>
     <rect x="22" y="7" width="1.6" height="6.4" fill="${C.steelK}"/><path d="M9 17 H23.6" stroke="${C.yelD}" fill="none"/>
     <rect x="7.6" y="21" width="20" height="7.4" rx="3.7" fill="${C.tread}"/>${[11, 15.4, 19.8, 24.2].map(x => `<circle cx="${x}" cy="24.7" r="1.5" fill="${C.steelK}"/>`).join('')}
     <path d="M9 18.6 L5.2 20" stroke="${C.yelD}" stroke-width="2" fill="none"/>
     <path d="M2.4 11.4 Q5.6 10.4 6.8 11 L7.6 27.4 Q4.4 28.4 1.8 28 Q0 20 2.4 11.4 Z" fill="${C.steelD}"/><path d="M6.4 12 L7 27" stroke="${C.steel}" stroke-width="1.1" fill="none"/>`,
    // Drilling: drill rig mast, bit biting into rock
    `<path d="M0.8 26.6 H31.2 V31.4 H0.8 Z" fill="${C.dirt}"/><path d="M4 28.6 L6 27.6 M24 29.6 L27 28.4" stroke="${C.rockD}" fill="none"/>
     <rect x="15.6" y="1.4" width="4.8" height="22" fill="none" stroke="${C.yelD}" stroke-width="1.6"/><path d="M15.6 4 L20.4 8 L15.6 12 L20.4 16 L15.6 20 L20.4 23.4" fill="none" stroke="${C.yel}" stroke-width="1.1"/>
     <path d="M16.8 23.4 H19.2 V28.6 L18 30.6 L16.8 28.6 Z" fill="${C.steel}"/><path d="M16.8 25.4 L19.2 26.4 M16.8 27.4 L19.2 28.4" stroke="${C.steelK}" fill="none"/>
     <path d="M3 15.4 H14.6 V23.4 H3 Z" fill="${C.yel}"/><path d="M5 11 H11.4 V15.4 H5 Z" fill="${C.dark}"/><path d="M6 12 H10.4 V14.6 H6 Z" fill="${C.glass}"/>
     <rect x="2" y="22.4" width="14" height="4.2" rx="2.1" fill="${C.tread}"/><circle cx="24.4" cy="24.6" r="1" fill="${C.rock}" stroke="none"/><circle cx="12.6" cy="25.4" r=".8" fill="${C.rock}" stroke="none"/>`,
    // Blasting: dynamite bundle with a lit fuse
    `<rect x="5.4" y="13.2" width="6.6" height="16.4" rx="2" fill="${C.redD}"/><rect x="12.4" y="12.2" width="6.6" height="17.4" rx="2" fill="${C.red}"/><rect x="19.4" y="13.2" width="6.6" height="16.4" rx="2" fill="${C.redD}"/>
     <path d="M7 14.6 H10.4 M14 13.6 H17.4 M21 14.6 H24.4" stroke="#ff9a85" stroke-width="1.1" fill="none"/>
     <rect x="4.6" y="19.6" width="22.2" height="3.4" rx="1" fill="${C.dark}"/>
     <path d="M15.6 12.2 Q15.4 6.4 21.4 5.6" stroke="#d8c39a" stroke-width="1.5" fill="none"/>
     <path d="M24 1.2 L25.2 4.2 L28.4 3.4 L26.2 5.8 L28.8 8 L25.6 7.6 L24.8 10.6 L23.4 7.8 L20.4 8.8 L22.2 6.2 L20 3.8 L23 4.2 Z" fill="${C.yelL}"/><circle cx="24.4" cy="6.2" r="1.6" fill="${C.org}" stroke="none"/>`,
    // Road Building: graded road with centre line and a cone
    `<path d="M11.4 3.6 H20.6 L30.4 30.4 H1.6 Z" fill="${C.road}"/><path d="M11.4 3.6 L1.6 30.4 M20.6 3.6 L30.4 30.4" stroke="${C.white}" stroke-width="1.1" fill="none"/>
     <path d="M15.6 5.4 H16.4 L16.6 9 H15.4 Z M15.2 12 H16.8 L17.1 17 H14.9 Z M14.6 20.4 H17.4 L17.8 27.4 H14.2 Z" fill="${C.yel}" stroke="none"/>
     <path d="M24.6 14 H26.6 L29.6 25.6 H21.6 Z" fill="${C.org}"/><path d="M23.6 18.6 H27.6 L28.3 21.4 H22.9 Z" fill="${C.white}" stroke="none"/><rect x="20.4" y="25.2" width="10.4" height="2.2" rx=".6" fill="${C.org}"/>`,
    // Rail Haulage: ore cart on track
    `<rect x="0.8" y="28.4" width="30.4" height="1.6" fill="${C.steelK}"/>${[3, 9, 15, 21, 27].map(x => `<rect x="${x}" y="29.6" width="3.2" height="2" fill="${C.woodD}"/>`).join('')}
     <path d="M5.6 9.6 Q10 4.6 14.4 7.6 Q18.6 4 26 9.6 Z" fill="${C.rock}"/><circle cx="12" cy="7.4" r="1.4" fill="${C.rockD}"/><circle cx="20" cy="7.2" r="1.2" fill="#c9b08a"/>
     <path d="M3 9.6 H29 L25.6 22.6 H6.4 Z" fill="${C.steelD}"/><path d="M4.4 13 H27.6" stroke="${C.steelK}" fill="none"/>${[8, 13.3, 18.7, 24].map(x => `<circle cx="${x}" cy="17.6" r=".8" fill="${C.steel}"/>`).join('')}
     <rect x="5.6" y="22.6" width="20.8" height="2" fill="${C.dark}"/>${wheel(10.4, 25.6, 3)}${wheel(21.6, 25.6, 3)}`,
    // Conveyors: inclined belt carrying rock up to a stockpile
    `<path d="M20.4 30.6 Q26 17.6 31.6 30.6 Z" fill="${C.rock}"/><path d="M24 24.6 L25.6 23.4 M27.6 26 L29 25" stroke="${C.rockD}" fill="none"/>
     <path d="M6.6 21.4 V30.4 M14 17.4 V30.4" stroke="${C.yelD}" stroke-width="1.8" fill="none"/><path d="M6.6 30.4 L14 21.6" stroke="${C.yelD}" stroke-width="1.1" fill="none"/>
     <path d="M1.8 22.6 L23.8 9.6 L25.6 12.6 L3.6 25.6 Z" fill="${C.steelD}"/><path d="M2.6 23.6 L24.4 10.6" stroke="${C.steel}" stroke-width="1" fill="none"/>
     <circle cx="2.8" cy="24.2" r="2.6" fill="${C.dark}"/><circle cx="24.6" cy="11.2" r="2.6" fill="${C.dark}"/><circle cx="2.8" cy="24.2" r="1" fill="${C.steel}" stroke="none"/><circle cx="24.6" cy="11.2" r="1" fill="${C.steel}" stroke="none"/>
     <path d="M6.4 19.6 Q7.4 16.8 9.8 17.6 L10.2 18.2 Z" fill="${C.rock}"/><path d="M12 16.4 Q13.4 13.2 16.2 14.2 L16.4 14.8 Z" fill="#c9b08a"/><path d="M17.8 12.8 Q19 10.2 21.6 10.8 L21.8 11.6 Z" fill="${C.rock}"/>
     <path d="M26.4 13.2 Q27.2 16 26.4 19.2 M28 13 Q29.2 16.4 28.4 20" stroke="${C.rock}" stroke-width="1.2" stroke-dasharray="1.2 1.4" fill="none"/>`,
    // Surveying: total station on a tripod
    `<path d="M16 17 L7.4 30.6 M16 17 L24.6 30.6 M16 17 V30.6" stroke="${C.woodD}" stroke-width="2.2" fill="none"/><path d="M16 17 L7.4 30.6 M16 17 L24.6 30.6" stroke="${C.wood}" stroke-width="1" fill="none"/>
     <path d="M11 14.6 H21 V17.6 H11 Z" fill="${C.dark}"/>
     <path d="M11.6 7.4 H20.4 V14.6 H11.6 Z" fill="${C.yel}"/><rect x="13" y="10" width="6" height="3" rx=".6" fill="${C.dark}"/><path d="M13.8 11 H15.6 M16.4 11 H18.2" stroke="${C.green}" fill="none"/>
     <rect x="8.4" y="3.2" width="15.2" height="4.4" rx="2.2" fill="${C.dark}"/><circle cx="8.8" cy="5.4" r="1.6" fill="${C.glass}"/><path d="M23.6 5.4 H25.4" stroke="${C.dark}" stroke-width="1.6" fill="none"/>`,
    // Safety: hard hat with a reflective band
    `<path d="M5 20.6 Q4.4 7.6 16 7.4 Q27.6 7.6 27 20.6 Z" fill="${C.yel}"/><path d="M13.8 7.8 Q16 6.8 18.2 7.8 V20.6 H13.8 Z" fill="${C.yelL}"/>
     <path d="M8.4 12 Q10 9.6 12.4 8.8" stroke="#fff6cf" stroke-width="1.2" fill="none"/>
     <path d="M5.4 16.4 H26.6 V18.8 H5.4 Z" fill="${C.steel}"/><path d="M7 17.6 H25" stroke="#ffffff" stroke-width=".8" fill="none"/>
     <path d="M1.6 20.4 H30.4 Q30.8 24 27 24 H5 Q1.2 24 1.6 20.4 Z" fill="${C.yelD}"/>`,
  ].map(i => svg(i));
  const ui = {
    skills: svg(`<path d="M5 25 L17 9" stroke="${C.woodD}" stroke-width="3" fill="none"/><path d="M5 25 L17 9" stroke="${C.wood}" stroke-width="1.8" fill="none"/><path d="M6.6 8.4 Q17.6 2 27.4 12 L25.6 13.6 Q17.6 7 7.8 10.6 Z" fill="${C.steel}"/>`),
    keys: svg(`<rect x="2" y="8" width="28" height="17" rx="3" fill="${C.dark}"/>${[5, 10, 15, 20, 25].map(x => `<rect x="${x}" y="11" width="3.4" height="3.2" rx=".7" fill="${C.steel}" stroke="none"/>`).join('')}${[6.6, 11.6, 16.6, 21.6].map(x => `<rect x="${x}" y="15.6" width="3.4" height="3.2" rx=".7" fill="${C.steelD}" stroke="none"/>`).join('')}<rect x="9" y="20.2" width="14" height="2.6" rx=".7" fill="${C.yel}" stroke="none"/>`),
    crew: svg(`<path d="M6 30 Q6 20 16 20 Q26 20 26 30 Z" fill="${C.org}"/><path d="M12 20.6 L13.6 30 M20 20.6 L18.4 30" stroke="${C.steel}" stroke-width="1.4" fill="none"/><circle cx="16" cy="14.6" r="5" fill="#e6b594"/><path d="M9.6 12.6 Q9.6 4.6 16 4.6 Q22.4 4.6 22.4 12.6 Z" fill="${C.yel}"/><path d="M8 12.4 H24 V13.8 H8 Z" fill="${C.yelD}"/>`),
    chat: svg(`<path d="M3 6 H29 V21 H13 L7 27 V21 H3 Z" fill="${C.yel}"/><path d="M8 11 H24 M8 15.6 H19" stroke="${C.dark}" stroke-width="1.6" fill="none"/>`),
  };
  window.QIcons = { skill, ui, svg };
})();
