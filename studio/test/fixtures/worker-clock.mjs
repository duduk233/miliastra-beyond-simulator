// Run the real play Worker with a controllable clock. Busy time passes inside
// a synchronous request (including the structured clone), so no timer fires
// until the reply. Idle time runs the normal interval between requests.
import { parentPort } from 'node:worker_threads'
import { mock } from 'node:test'

let busy = 0, elapsed = 0
parentPort.on('message', message => {
  if (message.idle) mock.timers.tick(message.idle)
  busy = message.busy ?? 0
})
await import('../../host/worker.js')
mock.timers.enable({ apis: ['setInterval', 'Date'] })
mock.method(performance, 'now', () => Date.now() + elapsed)
const send = parentPort.postMessage.bind(parentPort)
mock.method(parentPort, 'postMessage', (...args) => {
  elapsed += busy
  busy = 0
  return send(...args)
})
send('ready')
