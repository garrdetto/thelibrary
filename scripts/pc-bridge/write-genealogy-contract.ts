import { writeFileSync } from 'node:fs'
import { workerContract } from '../../src/lib/genealogy/bridge-schema'

writeFileSync(new URL('./genealogy-contract.json', import.meta.url), `${JSON.stringify(workerContract(), null, 2)}\n`)
