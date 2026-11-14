import { useEffect, useRef } from 'react'
import { next_beat } from './fx'

/*
 * Where the track is. The backend is polled once a second, far too coarse to
 * move a progress bar or land a lyric on its line, so the gaps are filled in
 * here - and none of it is react state. As state it rendered the whole app
 * every second to move a bar that is painted straight into the dom anyway.
 *
 * The count is anchored to the last poll or seek rather than to its own last
 * guess, so it can never drift further than one poll away from the backend.
 */
type Clock = { at: number; from: number; running: boolean }

let clock: Clock = { at: 0, from: 0, running: false }

// what a drag on the bar is pointing at, while it lasts: the bar shows the
// pointer rather than the track
let held: number | null = null

const painters = new Set<(seconds: number) => void>()
let frame = 0

export const position = (now = performance.now()) =>
    clock.running ? clock.at + (now - clock.from) / 1000 : clock.at

// what is drawn: the drag if there is one, the track otherwise
export const shown_position = (now?: number) => held ?? position(now)

function paint(now?: number) {
    const at = shown_position(now)
    for (const painter of painters) painter(at)
}

// out of sight (the window hidden) nothing is drawn, so nothing is counted
// up either: the page's timers are kept whole while hidden, so the music can
// go on to the next track, and this would otherwise go on at the display's rate
const due = () => clock.running && painters.size > 0 && !document.hidden

// on the painters' beat where there is one (a phone's thirty a second): the
// bar moves a pixel every second or so, and a frame asked for at the
// display's rate only to find it had not was a main frame of the page's each
function loop(now: number) {
    paint(now)
    frame = due() ? next_beat(loop, now) : 0
}

function wake() {
    if (!frame && due()) frame = next_beat(loop, 0)
    if (!clock.running) paint()
}

document.addEventListener('visibilitychange', wake)

export function set_position(seconds: number) {
    clock = { ...clock, at: seconds, from: performance.now() }
    wake()
}

// a pause freezes the count where it had got to and a resume starts it again
// from there, so neither jumps back to the last poll
export function set_running(running: boolean) {
    if (clock.running === running) return

    const now = performance.now()
    clock = { at: position(now), from: now, running }
    wake()
}

export function hold_position(seconds: number | null) {
    held = seconds
    paint()
}

// a painter writes the figure into the dom itself. nothing here is a render,
// and nothing is scheduled at all unless something is playing and in sight
export function useClock(painter: (seconds: number) => void) {
    const current = useRef(painter)

    useEffect(() => {
        current.current = painter
    })

    useEffect(() => {
        const draw = (seconds: number) => current.current(seconds)

        painters.add(draw)
        draw(shown_position())
        wake()

        return () => {
            painters.delete(draw)
        }
    }, [])
}
