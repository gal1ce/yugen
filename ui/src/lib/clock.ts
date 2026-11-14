import { useEffect, useRef } from 'react'
import { next_beat, on_beat } from './fx'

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

// each painter, and how many times a second it wants the figure (0: every
// frame, or every beat where there is one)
const painters = new Map<(seconds: number) => void, number>()
let frame = 0
// a slow painter's wait, when only slow ones are left
let timer = 0

export const position = (now = performance.now()) =>
    clock.running ? clock.at + (now - clock.from) / 1000 : clock.at

// what is drawn: the drag if there is one, the track otherwise
export const shown_position = (now?: number) => held ?? position(now)

function paint(now?: number) {
    const at = shown_position(now)
    for (const painter of painters.keys()) painter(at)
}

// out of sight (the window hidden) nothing is drawn, so nothing is counted
// up either: the page's timers are kept whole while hidden, so the music can
// go on to the next track, and this would otherwise go on at the display's rate
const due = () => clock.running && painters.size > 0 && !document.hidden

// the gap the slowest wanted pace allows, or 0 when anything wants every frame
function gap() {
    let most = 0
    for (const fps of painters.values()) {
        if (!fps) return 0
        most = Math.max(most, fps)
    }
    return 1000 / most
}

/*
 * On the painters' beat where there is one (a phone's thirty a second), and
 * where nothing wants that - the dock's hairline moves a pixel every second or
 * so - on a timer a few times a second, with no frame asked for at all. A
 * phone's webview draws the whole window again for every frame asked for,
 * changed or not: the hairline alone kept it drawing thirty times a second.
 */
function loop(now: number) {
    frame = 0
    if (on_beat(now)) paint(now)
    schedule()
}

function tick() {
    timer = 0
    paint()
    schedule()
}

function schedule() {
    if (frame || timer || !due()) return
    const wait = gap()
    if (wait) timer = window.setTimeout(tick, wait)
    else frame = next_beat(loop)
}

function wake() {
    // something faster than the timer's pace may have come: it goes on the beat
    if (timer && !gap()) {
        clearTimeout(timer)
        timer = 0
    }
    schedule()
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
export function useClock(painter: (seconds: number) => void, fps = 0) {
    const current = useRef(painter)

    useEffect(() => {
        current.current = painter
    })

    useEffect(() => {
        const draw = (seconds: number) => current.current(seconds)

        painters.set(draw, fps)
        draw(shown_position())
        wake()

        return () => {
            painters.delete(draw)
        }
    }, [])
}
