/**
 * Life Sim's page: Montello and Lake Montello (`boot.ts`). With `?hd=1` the C++ / WebGPU HD renderer draws Montello
 * instead (`hd/main.ts`), and falls back to the regular page when the browser has no WebGPU.
 */
import { bootMontello } from './boot'

if (new URLSearchParams(location.search).get('hd') === '1') void import('./hd/main').then((hd) => hd.startHd(bootMontello))
else bootMontello()
