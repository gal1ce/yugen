import { useState } from 'react'
import { useStore } from '../../lib/store'
import { clear_import, importer, start_import, stop_import } from '../../state/importer'
import { open_playlist } from '../../state/ui'
import { Button } from '../ui/Button'
import { Dialog, DialogActions } from '../ui/Dialog'
import { Spin } from '../ui/Spin'
import { Download, LoaderCircle, X } from '../ui/icons'

const field = 'field h-11 w-full px-3 text-[0.9375rem] text-fg outline-none placeholder:text-muted'

// a link in, a playlist out
export function ImportDialog() {
    const error = useStore(importer, (s) => s.error)
    const [url, set_url] = useState('')
    const [busy, set_busy] = useState(false)
    const close = () => importer.set({ open: false, error: '' })

    const go = async () => {
        if (!url.trim() || busy) return
        set_busy(true)
        await start_import(url)
        set_busy(false)
    }

    // a link copied from a share sheet often comes with words around it
    const paste = async () => {
        try {
            const text = await navigator.clipboard.readText()
            const link = text.match(/(https?:\/\/\S+|spotify:\S+)/)?.[1]
            if (link) set_url(link)
        } catch {
            // no clipboard access: the field is still there to paste into
        }
    }

    return (
        <Dialog title='Import a playlist' sub='Spotify, YouTube Music, YouTube or SoundCloud' busy={busy} on_close={close}>
            <input
                autoFocus
                inputMode='url'
                value={url}
                placeholder='Paste the playlist link'
                onChange={(e) => {
                    set_url(e.currentTarget.value)
                    if (error) importer.set({ error: '' })
                }}
                onKeyDown={(e) => e.key === 'Enter' && void go()}
                className={field}
            />
            <p className='mt-2.5 text-[0.8125rem] text-muted'>
                {error || 'Its tracks are downloaded into your library and kept in a playlist of the same name. Songs you already have are not downloaded again.'}
            </p>
            <DialogActions>
                <Button variant='ghost' onClick={() => void paste()}>
                    Paste
                </Button>
                <Button disabled={!url.trim() || busy} onClick={() => void go()}>
                    {busy ? 'Starting' : 'Import'}
                </Button>
            </DialogActions>
        </Dialog>
    )
}

// how far it has got, at the head of the library while it runs and once after
export function ImportCard() {
    const job = useStore(importer, (s) => s.job)
    if (!job) return null

    const running = job.state === 'reading' || job.state === 'fetching'
    const done = job.landed + job.missed
    const share = job.total ? done / job.total : 0

    const head =
        job.state === 'reading'
            ? 'Reading the playlist'
            : running
              ? `Importing ${job.name}`
              : job.state === 'failed'
                ? 'The import stopped'
                : job.state === 'stopped'
                  ? `Stopped ${job.name}`
                  : `Imported ${job.name}`

    const line =
        job.state === 'failed'
            ? job.error
            : job.state === 'reading'
              ? 'Getting the track list'
              : running
                ? job.current || `${done} of ${job.total}`
                : `${job.landed} of ${job.total} tracks${job.owned ? `, ${job.owned} already yours` : ''}${job.missed ? `, ${job.missed} not found` : ''}`

    return (
        <div className='float thin on-page relative mb-4 overflow-hidden rounded-2xl'>
            <div className='flex items-center gap-3 py-3 pr-1.5 pl-3.5'>
                <span className='grid size-10 shrink-0 place-items-center rounded-full bg-surface-3 text-fg-2'>
                    {running ? (
                        <Spin on>
                            <LoaderCircle size={18} />
                        </Spin>
                    ) : (
                        <Download size={18} />
                    )}
                </span>
                <button
                    type='button'
                    disabled={!job.name || job.state === 'failed'}
                    onClick={() => open_playlist(job.name)}
                    className='min-w-0 flex-1 text-left'
                >
                    <span className='block truncate text-[0.9375rem] font-medium'>{head}</span>
                    <span className='block truncate text-[0.8125rem] text-muted'>{line}</span>
                </button>
                {running && job.total > 0 && <span className='shrink-0 font-mono text-[0.75rem] text-muted'>{`${done}/${job.total}`}</span>}
                <button
                    type='button'
                    aria-label={running ? 'Stop importing' : 'Dismiss'}
                    onClick={() => (running ? stop_import() : void clear_import())}
                    className='grid size-11 shrink-0 place-items-center rounded-full text-fg-2 active:bg-surface-2'
                >
                    <X size={18} />
                </button>
            </div>
            {running && (
                <span className='absolute inset-x-0 bottom-0 h-0.5 bg-surface-3'>
                    <span className='block h-full origin-left bg-accent transition-transform duration-500' style={{ transform: `scaleX(${share})` }} />
                </span>
            )}
        </div>
    )
}
