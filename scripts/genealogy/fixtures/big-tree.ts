import type { Edge, LifeEvent, Person, Place, TreeSnapshot } from '../../../src/lib/genealogy/types'

const GIVEN_M = ['Johann', 'Michael', 'Joseph', 'Georg', 'Anton', 'Franz', 'Peter', 'Jakob', 'Wilhelm', 'Karl', 'Heinrich', 'August', 'Frank', 'John', 'William', 'Henry']
const GIVEN_F = ['Anna', 'Maria', 'Katharina', 'Elisabeth', 'Theresia', 'Barbara', 'Margaretha', 'Rosa', 'Josephine', 'Clara', 'Emma', 'Mary', 'Martha', 'Helen']
const SURNAMES = ['Stoegbauer', 'Weber', 'Schmitt', 'Bauer', 'Hoffmann', 'Kraus', 'Lang', 'Fischer', 'Becker', 'Wolf', 'Huber', 'Mayer']
const TOWNS: [string, string, string, number, number][] = [['Beaver Dam', 'Dodge', 'Wisconsin', 43.457, -88.837], ['Juneau', 'Dodge', 'Wisconsin', 43.405, -88.705], ['Appleton', 'Outagamie', 'Wisconsin', 44.262, -88.415], ['Milwaukee', 'Milwaukee', 'Wisconsin', 43.039, -87.906], ['Passau', 'Niederbayern', 'Bavaria', 48.574, 13.462], ['Chicago', 'Cook', 'Illinois', 41.878, -87.63]]

/**
 * A deterministic tree of about `size` people over seven generations, with a home person in the middle generation, for
 * layout tests and the Playwright smoke of /genealogy. Everyone born before 1925 is deceased; later births are living.
 */
export function bigTree(size = 500, seed = 7): TreeSnapshot {
  let state = seed
  const rand = () => { state = (state * 1103515245 + 12345) >>> 0; return state / 2 ** 32 }
  const pick = <T>(items: readonly T[]) => items[Math.floor(rand() * items.length)]
  const persons: Person[] = []
  const edges: Edge[] = []
  const events: LifeEvent[] = []
  const places: Place[] = TOWNS.map(([city, county, stateName, lat, lon], i) => ({ id: `pl_${i}`, city, county, state: stateName, country: i === 4 ? 'Germany' : 'USA', lat, lon }))
  let edgeCount = 0
  const make = (sex: 'M' | 'F', surname: string, birthYear: number) => {
    const id = `p_${persons.length}`
    const living = birthYear >= 1925
    const deathYear = living ? null : Math.min(birthYear + 50 + Math.floor(rand() * 40), 2020)
    persons.push({ id, treeId: 'tree_big', sex, birthYear, birthYearEst: false, deathYear, living, status: rand() < 0.85 ? 'confirmed' : 'candidate', knownFor: living ? null : rand() < 0.3 ? `Farmed near ${pick(TOWNS)[0]} and served on the town board.` : null, photoKey: null, names: [{ id: `nm_${id}`, kind: 'birth', given: sex === 'M' ? pick(GIVEN_M) : pick(GIVEN_F), middle: null, surname, folded: '', dmCodes: '', mpCodes: '' }] })
    if (!living) {
      const town = pick(places)
      events.push({ id: `ev_b_${id}`, personId: id, kind: 'birth', year: birthYear, dateText: null, placeId: town.id, detail: null, sourceId: null })
      events.push({ id: `ev_d_${id}`, personId: id, kind: 'death', year: deathYear, dateText: null, placeId: pick(places).id, detail: null, sourceId: null })
    }
    return id
  }
  const edge = (fromId: string, toId: string, kind: 'parent_of' | 'spouse_of') => edges.push({ id: `ed_${edgeCount++}`, treeId: 'tree_big', fromId, toId, kind, confidence: rand() < 0.1 ? 0.5 : 1, status: rand() < 0.08 ? 'candidate' : 'confirmed' })
  const couple = (husband: string, wife: string) => edge(husband, wife, 'spouse_of')
  const root = make('M', 'Stoegbauer', 1950)
  const grow = (id: string, depth: number) => {
    if (depth >= 6 || persons.length >= size) return
    const child = persons.find(person => person.id === id)!
    const surname = child.names[0].surname ?? pick(SURNAMES)
    const born = (child.birthYear ?? 1900) - 24 - Math.floor(rand() * 10)
    const father = make('M', surname, born)
    const mother = make('F', pick(SURNAMES), born + 2)
    couple(father, mother)
    edge(father, id, 'parent_of')
    edge(mother, id, 'parent_of')
    const siblings = 1 + Math.floor(rand() * 3)
    for (let i = 0; i < siblings && persons.length < size; i++) {
      const sibling = make(rand() < 0.5 ? 'M' : 'F', surname, (child.birthYear ?? 1900) + Math.floor(rand() * 8) - 4)
      edge(father, sibling, 'parent_of')
      edge(mother, sibling, 'parent_of')
      if (depth < 3 && persons.length < size) {
        const spouse = make(rand() < 0.5 ? 'M' : 'F', pick(SURNAMES), (child.birthYear ?? 1900) + 1)
        couple(sibling, spouse)
        for (let k = 0; k < 2 && persons.length < size; k++) {
          const cousin = make(rand() < 0.5 ? 'M' : 'F', surname, (child.birthYear ?? 1900) + 26 + k * 2)
          edge(sibling, cousin, 'parent_of')
          edge(spouse, cousin, 'parent_of')
        }
      }
    }
    grow(father, depth + 1)
    grow(mother, depth + 1)
  }
  grow(root, 0)
  const wife = make('F', 'Weber', 1952)
  couple(root, wife)
  for (let i = 0; i < 3 && persons.length < size + 20; i++) {
    const kid = make(i % 2 ? 'F' : 'M', 'Stoegbauer', 1975 + i * 3)
    edge(root, kid, 'parent_of')
    edge(wife, kid, 'parent_of')
  }
  while (persons.length < size) {
    const anchor = pick(persons.filter(person => person.birthYear != null && person.birthYear < 1900))
    const kid = make(rand() < 0.5 ? 'M' : 'F', anchor.names[0].surname ?? 'Bauer', (anchor.birthYear ?? 1880) + 28)
    edge(anchor.id, kid, 'parent_of')
  }
  return {
    tree: { id: 'tree_big', name: 'Fixture', rootPersonId: root, createdAt: 0, updatedAt: 0 },
    persons, edges, events, places, sources: [], evidence: [], matches: [], jobs: { queued: 0, running: 0, done: 0, failed: 0 },
  }
}
