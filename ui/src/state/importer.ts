import { bridge, type ImportJob } from '../lib/bridge'
import { create_store } from '../lib/store'
import { fetch_songs, sync_playlists } from './library'

/*
 * A playlist brought in from Spotify, YouTube (Music) or SoundCloud. The phone
 * does the work (mobile/src/native/importer) and keeps going with the page
 * asleep; the page starts it, asks how far it has got while it runs, and
 * rereads the library as new files land.
 */
export const importer = create_store<{ open: boolean; job: ImportJob | null; error: string }>({ open: false, job: null, error: '' })

export const can_import = () => typeof bridge().import_playlist === 'function'

let timer = 0
let seen_fresh = 0
let last_reread = 0

const running = (job: ImportJob | null) => !!job && (job.state === 'reading' || job.state === 'fetching')

async function poll() {
    timer = 0
    const job = await bridge().import_status!().catch(() => null)
    importer.set({ job })
    if (!job) return

    // the library is reread as tracks land, not on every one: a reread is a
    // full scan and every row redrawn
    const now = Date.now()
    if (job.fresh !== seen_fresh && (!running(job) || now - last_reread > 8000)) {
        seen_fresh = job.fresh
        last_reread = now
        await fetch_songs()
    }
    if (job.landed) void sync_playlists()

    if (running(job)) timer = window.setTimeout(() => void poll(), document.hidden ? 5000 : 1200)
}

// on launch: an import from before the page was reloaded is still shown
export function watch_import() {
    if (!can_import() || timer) return
    void poll()
}

export async function start_import(url: string) {
    const error = await bridge().import_playlist!(url.trim()).catch((e) => String(e))
    if (error) return void importer.set({ error })

    seen_fresh = 0
    importer.set({ open: false, error: '' })
    if (timer) window.clearTimeout(timer)
    void poll()
}

export const stop_import = () => void bridge().import_stop?.()

export async function clear_import() {
    await bridge().import_clear?.()
    importer.set({ job: null })
}
