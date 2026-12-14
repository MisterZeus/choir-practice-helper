// One-shot timers for the granular scheduler in script.js (see `grainTimer` there).
// A Worker's timers are not slowed down when the page is in the background, as some browsers do to the page's own timers.
const timers = new Map()

self.onmessage = ({ data }) => {
    if (data.type === 'set') {
        timers.set(data.id, setTimeout(() => {
            timers.delete(data.id)
            self.postMessage(data.id)
        }, data.delayMs))
    } else if (data.type === 'clear') {
        clearTimeout(timers.get(data.id))
        timers.delete(data.id)
    }
}
