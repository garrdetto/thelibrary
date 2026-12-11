import type { KinEdge, KinPerson } from '../../../src/lib/genealogy/kinship'

/**
 * A fixture family of about 60 people: two deep lines from one founding couple (3rd cousins twice removed), a
 * remarriage with half- and step-siblings, double first cousins (two brothers married two sisters) and a first-cousin
 * marriage with pedigree collapse.
 */
const people: [string, 'M' | 'F'][] = []
const edges: KinEdge[] = []
const person = (id: string, sex: 'M' | 'F') => { people.push([id, sex]); return id }
const parent = (parentId: string, childId: string, confidence = 1) => edges.push({ id: `pc-${parentId}-${childId}`, fromId: parentId, toId: childId, kind: 'parent_of', confidence })
const marry = (a: string, b: string) => edges.push({ id: `sp-${a}-${b}`, fromId: a, toId: b, kind: 'spouse_of', confidence: 1 })
const couple = (father: string, mother: string, ...children: string[]) => { marry(father, mother); for (const child of children) { parent(father, child); parent(mother, child) } }

person('G0', 'M'); person('G0w', 'F')
person('L1', 'M'); person('R1', 'F')
couple('G0', 'G0w', 'L1', 'R1')
person('L1w', 'F'); person('L2', 'M'); couple('L1', 'L1w', 'L2')
person('L2w', 'F'); person('L3', 'F'); person('L3b', 'M'); couple('L2', 'L2w', 'L3', 'L3b')
person('L3h', 'M'); person('X', 'M'); person('Xs', 'F'); couple('L3h', 'L3', 'X', 'Xs')
person('R1h', 'M'); person('R2', 'M'); couple('R1h', 'R1', 'R2')
person('R2w', 'F'); person('R3', 'M'); couple('R2', 'R2w', 'R3')
person('R3w', 'F'); person('R4', 'F'); couple('R3', 'R3w', 'R4')
person('R4h', 'M'); person('R5', 'M'); couple('R4h', 'R4', 'R5')
person('R5w', 'F'); person('Y', 'F'); couple('R5', 'R5w', 'Y')

person('P', 'M'); person('W1', 'F'); person('W2', 'F'); person('Z', 'M')
person('H1', 'F'); person('H2', 'M'); person('S1', 'F')
couple('P', 'W1', 'H1')
couple('P', 'W2', 'H2')
couple('Z', 'W2', 'S1')
parent('L3b', 'P', 0.6)

person('DA', 'M'); person('DB', 'F'); person('D1', 'M'); person('D2', 'M')
person('EA', 'M'); person('EB', 'F'); person('E1', 'F'); person('E2', 'F')
couple('DA', 'DB', 'D1', 'D2')
couple('EA', 'EB', 'E1', 'E2')
person('K1', 'F'); person('K2', 'M'); person('K1b', 'M')
couple('D1', 'E1', 'K1', 'K1b')
couple('D2', 'E2', 'K2')

person('GA', 'M'); person('GB', 'F'); person('M1', 'M'); person('M2', 'F')
couple('GA', 'GB', 'M1', 'M2')
person('M1w', 'F'); person('M2h', 'M'); person('C1', 'M'); person('C2', 'F')
couple('M1', 'M1w', 'C1')
couple('M2h', 'M2', 'C2')
person('CC', 'F'); couple('C1', 'C2', 'CC')
person('CCh', 'M'); person('CC2', 'M'); couple('CCh', 'CC', 'CC2')

person('Xw', 'F'); person('X1', 'M'); person('X2', 'F'); couple('X', 'Xw', 'X1', 'X2')
person('X1w', 'F'); person('X11', 'M'); couple('X1', 'X1w', 'X11')
person('Ys', 'M'); couple('R5', 'R5w', 'Ys')
person('Yh', 'M'); person('Y1', 'M'); couple('Yh', 'Y', 'Y1')
person('Lone', 'F')
person('Xsh', 'M'); marry('Xsh', 'Xs')
person('XshB', 'M'); person('XshP', 'M'); person('XshPw', 'F'); couple('XshP', 'XshPw', 'Xsh', 'XshB')

export const kinshipPersons: KinPerson[] = people.map(([id, sex]) => ({ id, sex }))
export const kinshipEdges: KinEdge[] = edges

/** Expected label of `to` relative to `from`. */
export const expectedLabels: [from: string, to: string, label: string][] = [
  ['X', 'L3', 'mother'], ['X', 'L2', 'grandfather'], ['X', 'L1', 'great-grandfather'], ['X', 'G0', 'great-great-grandfather'],
  ['G0', 'X', 'great-great-grandson'], ['G0', 'Y', '4× great-granddaughter'], ['X', 'Xs', 'sister'], ['X', 'L3b', 'uncle'],
  ['Xs', 'L3b', 'uncle'], ['L3b', 'X', 'nephew'], ['L2', 'X', 'grandson'], ['L1', 'X', 'great-grandson'], ['R2', 'L2', '1st cousin'],
  ['L2', 'R3', '1st cousin once removed'], ['R3', 'L3', '2nd cousin'], ['X', 'R4', '3rd cousin'], ['X', 'R5', '3rd cousin once removed'],
  ['X', 'Y', '3rd cousin twice removed'], ['Y', 'X', '3rd cousin twice removed'], ['X1', 'Y', '4th cousin once removed'], ['X11', 'Y', '5th cousin'],
  ['X11', 'Y1', '5th cousin once removed'], ['X', 'P', '1st cousin'], ['X', 'H1', '1st cousin once removed'], ['L1', 'R1', 'sister'], ['R2', 'L1', 'uncle'], ['L1', 'R3', 'grandnephew'], ['L1', 'R4', 'great-grandniece'],
  ['L1', 'R2', 'nephew'], ['R3', 'L1', 'great-uncle'], ['R4', 'L1', 'great-great-uncle'], ['Y', 'Ys', 'brother'],
  ['H1', 'H2', 'half-brother'], ['H2', 'H1', 'half-sister'], ['H2', 'S1', 'half-sister'], ['H1', 'S1', 'stepsister'], ['H1', 'W2', 'stepmother'],
  ['W2', 'H1', 'stepdaughter'], ['P', 'S1', 'stepdaughter'], ['S1', 'P', 'stepfather'], ['P', 'W2', 'wife'], ['W2', 'P', 'husband'],
  ['K1', 'K2', '1st cousin'], ['K2', 'K1', '1st cousin'], ['K1', 'K1b', 'brother'], ['K1', 'D2', 'uncle'], ['K1', 'E2', 'aunt'], ['E2', 'K1', 'niece'],
  ['D1', 'E2', 'sister-in-law'], ['E1', 'D2', 'brother-in-law'], ['D1', 'EA', 'father-in-law'], ['EB', 'D1', 'son-in-law'], ['EA', 'DA', 'co-father-in-law'],
  ['C1', 'C2', 'wife'], ['CC', 'GA', 'great-grandfather'], ['CC', 'M2', 'grandmother'], ['CC2', 'C2', 'grandmother'], ['CC', 'CCh', 'husband'],
  ['Xs', 'Xsh', 'husband'], ['X', 'Xsh', 'brother-in-law'], ['X', 'XshP', 'father of the spouse of the sister of the home person'],
  ['X', 'Lone', ''],
]
