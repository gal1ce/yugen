/*
 * What a finger is on, marked as it lands (data-pressed; index.css has every
 * active: style answer to it as well as to :active).
 *
 * Chromium on a phone holds :active back until it is sure a touch is a tap and
 * not the start of a scroll, and a tap quicker than that gets its :active only
 * as it lifts, for a frame or none - a button that never visibly took the
 * press, or took it after the screen had already changed. So the press is
 * marked here instead: a moment after the finger lands (a scroll that sets
 * off at once never lights the row it started on), at once when it lifts
 * before that, and held long enough to be seen.
 */
const PRESSABLE = 'button, a[href], [role="button"], [role="tab"], [role="menuitem"], [role="option"], label, summary'
// a finger that has not moved this long is pressing, not setting off a scroll
const SETTLE = 60
// how long a quick tap's press stays up, so it is seen at all
const SHOWN = 110
const SLOP = 10

let node: HTMLElement | null = null
let from = { x: 0, y: 0, at: 0, id: -1 }
let mark = 0
let lift = 0

function clear() {
    clearTimeout(mark)
    clearTimeout(lift)
    mark = lift = 0
    node?.removeAttribute('data-pressed')
    node = null
}

function pressable(target: EventTarget | null) {
    const found = target instanceof Element ? target.closest<HTMLElement>(PRESSABLE) : null
    if (!found) return null
    if (found.matches(':disabled, [aria-disabled="true"], [inert] *')) return null
    return found
}

export function watch_presses() {
    if (!window.matchMedia('(pointer: coarse)').matches) return

    document.addEventListener(
        'pointerdown',
        (e) => {
            clear()
            if (e.pointerType === 'mouse') return
            const found = pressable(e.target)
            if (!found) return
            node = found
            from = { x: e.clientX, y: e.clientY, at: e.timeStamp, id: e.pointerId }
            mark = window.setTimeout(() => {
                mark = 0
                node?.setAttribute('data-pressed', '')
            }, SETTLE)
        },
        { capture: true, passive: true },
    )

    document.addEventListener(
        'pointermove',
        (e) => {
            if (!node || e.pointerId !== from.id) return
            if (Math.abs(e.clientX - from.x) > SLOP || Math.abs(e.clientY - from.y) > SLOP) clear()
        },
        { capture: true, passive: true },
    )

    const up = (e: PointerEvent) => {
        if (!node || e.pointerId !== from.id) return
        const held = node
        // lifted before the mark went up: up now, and for long enough to see
        if (mark) {
            clearTimeout(mark)
            mark = 0
            held.setAttribute('data-pressed', '')
        }
        const left = Math.max(0, SHOWN - (e.timeStamp - from.at))
        lift = window.setTimeout(() => {
            held.removeAttribute('data-pressed')
            if (node === held) node = null
        }, left)
    }

    document.addEventListener('pointerup', up, { capture: true, passive: true })
    // the browser took the touch for a scroll
    document.addEventListener('pointercancel', clear, { capture: true, passive: true })
    document.addEventListener('scroll', () => node && mark && clear(), { capture: true, passive: true })
}
