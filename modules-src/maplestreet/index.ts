// Fox Plains: the classic three.js view, or with ?hd=1 the C++ / WebGPU HD renderer (hd/main.ts), which falls back to
// the classic view when the browser has no WebGPU.
if (new URLSearchParams(location.search).get('hd') === '1') void import('./hd/main.ts');
else void import('./src/main.ts');
