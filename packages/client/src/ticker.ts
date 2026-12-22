// A steady clock in a worker. Browsers stop animation frames and slow down page timers when the
// window is hidden or covered, but not a worker's timers, so the village keeps living meanwhile.
setInterval(() => postMessage(0), 100);
