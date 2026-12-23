import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useDismiss } from '../../hooks/dismiss'
import { cn } from '../../lib/cn'
import { useClock } from '../../lib/clock'
import { fx } from '../../lib/fx'
import { collate } from '../../lib/names'
import { SHUFFLES, SORTS } from '../../lib/prefs'
import { useStore } from '../../lib/store'
import { useThumb } from '../../lib/thumbs'
import { tip } from '../../lib/tip'
import { own_order, playlist_names_of, useArtists, useListed } from '../../state/derive'
import { album_of, artist_of, fetch_songs, library, title_of, toggle_like } from '../../state/library'
import { useMixes } from '../../state/mixes'
import { change_volume, play_from, play_listing, player, set_sharing, shuffle_into, skip, toggle_loop, toggle_pause } from '../../state/player'
import { new_playlist } from '../../state/playlists'
import { context, leave_page, open_group, open_lyrics, open_menu, open_own, open_page, open_playlist, open_view, set_pref, ui } from '../../state/ui'
import { Queue } from '../layout/NowPanel'
import { Progress } from '../layout/PlayerBar'
import { SearchBox } from '../layout/TopBar'
import { TrackLine } from '../media/Track'
import { ProfilePage } from '../pages/Profile'
import { SettingsPage } from '../pages/Settings'
import { Empty, Range } from '../ui/Controls'
import { HoverGlass } from '../ui/HoverGlass'
import { MenuItem, MenuPanel, MenuSep, Submenu } from '../ui/Menu'
import { Scroll } from '../ui/Scroll'
import { SPOTS, grain, matches_of, records_of, type Sleeve } from './pile'

/*
 * The other look of the window (settings > appearance, Layout): the library as
 * records left on a table, seen from above. The one playing is in the middle,
 * large, half out of its sleeve and turning; press another and it slides over
 * while the last goes back to its place. What can be done is said in words
 * along the foot. Everything here reads and sets the same stores as the
 * classic window, so changing between the two loses nothing.
 */

type Size = { w: number; h: number }
type Drawer = 'songs' | 'queue'

// ---------- the records ----------

// a paper of its own for a sleeve with no picture, the same one every time
const hue_of = (name: string) => [...name].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 360, 7)

type Place = { x: number; y: number; scale: number; turn: number; z: number }

function Record({ sleeve, place, big, on, dim, listed }: { sleeve: Sleeve; place: Place; big: number; on: boolean; dim: boolean; listed: boolean }) {
    const url = useThumb(sleeve.cover, on ? 'lg' : 'md')
    const { songs } = sleeve
    const first = songs[0]
    const label = songs.length > 1 ? `${songs.map(title_of).slice(0, 4).join(', ')}${songs.length > 4 ? ` and ${songs.length - 4} more` : ''}` : `${title_of(first)}, ${artist_of(first)}`

    const press = () => {
        if (!on) return void play_from(first, null)

        // the record already out: its next song, or a pause when it holds one
        const { current } = player.get()
        if (songs.length < 2 || !listed) return void toggle_pause()
        void play_from(songs[(songs.indexOf(current ?? '') + 1) % songs.length], null)
    }

    return (
        <button
            type='button'
            {...tip(label)}
            onClick={press}
            onContextMenu={context(on || songs.length < 2 ? { kind: 'song', song: on ? (player.get().current ?? first) : first } : { kind: 'group', title: sleeve.cover ? album_of(first) : title_of(first), tracks: songs })}
            className='table-sleeve absolute top-0 left-0 block'
            style={{
                width: big,
                height: big,
                zIndex: place.z,
                opacity: dim ? 0.2 : 1,
                transform: `translate(${place.x - big / 2}px, ${place.y - big / 2}px) rotate(${place.turn}deg) scale(${place.scale})`,
            }}
        >
            <span className='table-card relative block size-full overflow-hidden bg-(--surface-3)'>
                {url ? (
                    <img src={url} alt='' decoding='async' className='size-full object-cover' />
                ) : (
                    // a sleeve with no picture has its name written on it
                    <span className='flex size-full flex-col justify-end p-[9%] text-left' style={{ fontSize: big * 0.09, backgroundColor: `color-mix(in oklab, hsl(${hue_of(sleeve.key)} 60% 50%) 32%, var(--surface-3))` }}>
                        <span className='line-clamp-4 leading-[1.05] font-semibold tracking-[-0.03em] text-fg'>{title_of(first)}</span>
                        <span className='mt-[0.4em] truncate text-[0.6em] text-fg-2'>{artist_of(first)}</span>
                    </span>
                )}
                <span aria-hidden className={cn('table-shade absolute inset-0 transition-opacity duration-500', on && 'opacity-0')} />
            </span>
        </button>
    )
}

// the part of the disc that shows past the sleeve, in degrees from the top:
// the ring runs along that, so it is seen from the first second to the last
const RING = { from: 16, sweep: 148 }
const TURN_SECONDS = 7

/*
 * The disc, out of the right of its sleeve. Its label turns and its ring grows
 * straight from the clock: no css animation, which would keep the compositor
 * busy with nothing playing (lib/clock stops with the music), and only a step
 * that can be seen is written.
 */
function Disc({ cover, size, left, top }: { cover?: string; size: number; left: number; top: number }) {
    const url = useThumb(cover, 'md')
    const length = useStore(player, (s) => s.length)
    const label = useRef<HTMLDivElement>(null)
    const ring = useRef<SVGCircleElement>(null)
    const drawn = useRef({ turn: NaN, share: NaN })

    useClock((seconds) => {
        const { motion, covered } = fx.get()
        // under the lyrics nothing of this is seen
        if (covered) return

        const turn = motion === 'off' ? 0 : Math.round((((seconds / TURN_SECONDS) * 360) % 360) / 0.8) * 0.8
        if (turn !== drawn.current.turn && label.current) {
            drawn.current.turn = turn
            label.current.style.transform = `rotate(${turn}deg)`
        }

        // half a pixel of the ring at a time
        const share = length ? Math.round(Math.min(seconds / length, 1) * size * 2.6) / (size * 2.6) : 0
        if (share !== drawn.current.share && ring.current) {
            drawn.current.share = share
            ring.current.style.strokeDasharray = `${(share * RING.sweep) / 3.6} 100`
        }
    })

    return (
        <div aria-hidden className='table-disc pointer-events-none absolute z-40 rounded-full' style={{ width: size, height: size, left, top }}>
            <svg viewBox='0 0 100 100' className='absolute inset-0 will-change-transform'>
                <g fill='none' strokeWidth='1.1' strokeLinecap='round' transform={`rotate(${RING.from - 90} 50 50)`}>
                    <circle cx='50' cy='50' r='48.4' pathLength='100' stroke='rgb(255 255 255 / 0.12)' strokeDasharray={`${RING.sweep / 3.6} 100`} />
                    <circle ref={ring} cx='50' cy='50' r='48.4' pathLength='100' stroke='var(--accent)' strokeDasharray='0 100' />
                </g>
            </svg>
            <div ref={label} className='absolute inset-[33%] overflow-hidden rounded-full bg-(--surface-3) will-change-transform'>
                {url && <img src={url} alt='' className='size-full object-cover' />}
            </div>
            <div className='absolute inset-[48.8%] rounded-full bg-bg' />
        </div>
    )
}

// ---------- the words ----------

function Word({ on, className, children, ...rest }: React.ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
    return (
        <button type='button' className={cn('table-word', on && 'text-accent', className)} {...rest}>
            {children}
        </button>
    )
}

// a word that opens a menu over itself
function WordMenu({ label, on, children, onContextMenu }: { label: string; on?: boolean; children: ReactNode; onContextMenu?: (e: React.MouseEvent) => void }) {
    const [open, set_open] = useState(false)
    const close = useCallback(() => set_open(false), [])

    useDismiss(open, close)

    return (
        <div className='relative min-w-0'>
            <Word on={on} aria-haspopup='menu' aria-expanded={open} onClick={() => set_open(!open)} onContextMenu={onContextMenu} className='max-w-64 truncate'>
                {label}
            </Word>
            {open && <MenuPanel className='absolute right-0 bottom-full mb-1 w-60 origin-bottom-right'>{children}</MenuPanel>}
        </div>
    )
}

const Long = ({ children }: { children: ReactNode }) => <Scroll className='max-h-[50vh]'>{children}</Scroll>

// what is on the table: the listings the classic window keeps in its sidebar
function Scope() {
    const view = useStore(ui, (s) => s.view)
    const selection = useStore(ui, (s) => s.selection)
    const playlists = useStore(library, (s) => s.playlists)
    const pins = useStore(ui, (s) => s.pins)
    const names = playlist_names_of(playlists, pins)
    const artists = useArtists()
    const mixes = useMixes()

    const everything = !selection && (view === 'library' || view === 'songs' || view === 'albums' || view === 'artists')
    const label = selection ?? (view === 'liked' ? 'Liked songs' : view === 'top' ? 'Most played' : view === 'played' ? 'History' : 'All songs')

    return (
        <WordMenu label={label} onContextMenu={view === 'playlist' && selection ? context({ kind: 'playlist', playlist: selection }) : undefined}>
            <MenuItem checked={everything} onClick={() => open_view('songs')}>
                All songs
            </MenuItem>
            <MenuItem checked={view === 'liked'} onClick={() => open_view('liked')}>
                Liked songs
            </MenuItem>
            <MenuItem checked={view === 'top'} onClick={() => open_own('top')}>
                Most played
            </MenuItem>
            <MenuItem checked={view === 'played'} onClick={() => open_own('played')}>
                History
            </MenuItem>
            <MenuSep />
            {names.length > 0 && (
                <Submenu label='Playlists'>
                    <Long>
                        {names.map((name) => (
                            <MenuItem key={name} checked={view === 'playlist' && selection === name} onClick={() => open_playlist(name)} onContextMenu={context({ kind: 'playlist', playlist: name })}>
                                {name}
                            </MenuItem>
                        ))}
                    </Long>
                </Submenu>
            )}
            {artists.size > 0 && (
                <Submenu label='Artists'>
                    <Long>
                        {[...artists.keys()].sort(collate).map((name) => (
                            <MenuItem key={name} checked={view === 'artists' && selection === name} onClick={() => open_group('artists', name)}>
                                {name}
                            </MenuItem>
                        ))}
                    </Long>
                </Submenu>
            )}
            {mixes.length > 0 && (
                <Submenu label='Mixes'>
                    <Long>
                        {mixes.map((mix) => (
                            <MenuItem key={mix.name} checked={view === 'mix' && selection === mix.name} onClick={() => open_own('mix', mix.name)}>
                                {mix.name}
                            </MenuItem>
                        ))}
                    </Long>
                </Submenu>
            )}
            <MenuSep />
            <MenuItem onClick={() => void new_playlist()}>New playlist</MenuItem>
            {view === 'playlist' && selection && (
                // over the word it came from, once this menu has gone
                <MenuItem onClick={(e) => { const { clientX: x, clientY: y } = e; setTimeout(() => open_menu({ kind: 'playlist', playlist: selection }, x, y)) }}>Edit {selection}</MenuItem>
            )}
        </WordMenu>
    )
}

function SortWord() {
    const sort = useStore(ui, (s) => s.sort)
    const fixed = useStore(ui, (s) => own_order(s.view))
    if (fixed) return null

    return (
        <WordMenu label={sort === 'added' ? 'newest first' : `by ${sort}`}>
            {SORTS.map((option) => (
                <MenuItem key={option.id} checked={sort === option.id} onClick={() => set_pref('sort', option.id)}>
                    {option.label}
                </MenuItem>
            ))}
        </WordMenu>
    )
}

function ShuffleWord() {
    const mode = useStore(player, (s) => s.shuffle_mode)

    return (
        <WordMenu label={mode === 'off' ? 'Shuffle' : mode === 'all' ? 'Shuffling everything' : 'Shuffling'} on={mode !== 'off'}>
            {SHUFFLES.map((option) => (
                <MenuItem key={option.id} checked={mode === option.id} onClick={() => void shuffle_into(option.id)}>
                    {option.label}
                </MenuItem>
            ))}
        </WordMenu>
    )
}

function MoreWord() {
    const share = useStore(ui, (s) => s.share_dc)

    return (
        <WordMenu label='More'>
            <MenuItem onClick={() => open_page('profile')}>Profile</MenuItem>
            <MenuItem onClick={() => open_page('settings')}>Settings</MenuItem>
            <MenuItem onClick={() => void fetch_songs()}>Rescan library</MenuItem>
            <MenuItem
                checked={share}
                onClick={() => {
                    void set_sharing(!share)
                    set_pref('share_dc', !share)
                }}
            >
                Share on Discord
            </MenuItem>
            <MenuSep />
            <MenuItem onClick={() => set_pref('window_look', 'classic')}>Classic layout</MenuItem>
        </WordMenu>
    )
}

function Foot({ listed, drawer, set_drawer, pile }: { listed: string[]; drawer: Drawer | null; set_drawer: (next: Drawer | null) => void; pile: ReactNode }) {
    const current = useStore(player, (s) => s.current)
    const paused = useStore(player, (s) => s.paused)
    const looped = useStore(player, (s) => s.looped)
    const volume = useStore(player, (s) => s.volume)
    const liked = useStore(library, (s) => (current ? s.liked.has(current) : false))
    const loading = useStore(library, (s) => s.loading)
    const finding = useStore(ui, (s) => s.search_open)
    useStore(library, (s) => (current ? s.meta[current] : undefined))

    const title = current ? title_of(current) : loading ? 'Laying them out' : listed.length ? 'Pick a record' : 'An empty table'
    const open = (next: Drawer) => {
        ui.set({ search_open: false })
        set_drawer(drawer === next && !finding ? null : next)
    }

    return (
        <section aria-label='Now playing' className='table-foot absolute inset-x-9 bottom-5 z-70 flex flex-wrap items-end justify-between gap-x-10 gap-y-1'>
            <div className='min-w-0 flex-[1_1_22rem]'>
                <h1
                    onContextMenu={current ? context({ kind: 'song', song: current }) : undefined}
                    className={cn('line-clamp-2 pb-[0.08em] font-semibold tracking-[-0.045em]', title.length < 16 ? 'text-[min(4.5rem,6vw)] leading-none' : title.length < 30 ? 'text-[min(3.25rem,4vw)] leading-none' : 'text-[min(2.25rem,3.4vw)] leading-[1.05]')}
                >
                    {title}
                </h1>
                {current ? (
                    <>
                        <button type='button' {...tip('Track info')} onClick={() => ui.set({ info_open: true, info_face: 'about' })} className='mt-1.5 block max-w-full truncate text-left text-[1.1875rem] hover:underline'>
                            {artist_of(current)}
                        </button>
                        <div className='mt-1.5 -ml-3 max-w-96'>
                            <Progress />
                        </div>
                    </>
                ) : (
                    <p className='mt-1.5 text-[1.1875rem] text-fg-2'>{listed.length ? `${listed.length} songs on the table` : loading ? 'Reading your music folder' : 'Press Find to look for something'}</p>
                )}
                <div className='flex flex-wrap gap-x-5'>
                    {current ? (
                        <>
                            <Word onClick={() => void toggle_pause()}>{paused ? 'Play' : 'Pause'}</Word>
                            <Word onClick={() => skip(-1)}>Previous</Word>
                            <Word onClick={() => skip(1)}>Next</Word>
                            <Word on={liked} aria-pressed={liked} onClick={() => void toggle_like(current)}>
                                {liked ? 'Liked' : 'Like'}
                            </Word>
                        </>
                    ) : (
                        listed.length > 0 && <Word onClick={() => void play_listing(listed)}>Play</Word>
                    )}
                </div>
            </div>

            <div className='flex min-w-0 flex-col items-end'>
                <div className='flex max-w-full flex-wrap items-center justify-end gap-x-5'>
                    {pile}
                    <Scope />
                    <SortWord />
                    <Word on={drawer === 'songs' && !finding} aria-expanded={drawer === 'songs'} onClick={() => open('songs')}>
                        Songs
                    </Word>
                    <Word on={finding} aria-expanded={finding} onClick={() => ui.set({ search_open: !finding })}>
                        Find
                    </Word>
                </div>
                <div className='flex max-w-full flex-wrap items-center justify-end gap-x-5'>
                    <Word disabled={!current} onClick={() => open_lyrics()}>
                        Lyrics
                    </Word>
                    <Word on={drawer === 'queue' && !finding} aria-expanded={drawer === 'queue'} onClick={() => open('queue')}>
                        Queue
                    </Word>
                    <ShuffleWord />
                    <Word on={looped} aria-pressed={looped} onClick={() => void toggle_loop()}>
                        {looped ? 'Repeating' : 'Repeat'}
                    </Word>
                    <label className='flex h-10 items-center gap-2.5 text-[1.0625rem] font-medium'>
                        Volume
                        <Range value={volume} min={0} max={1} step={0.01} aria-label='Volume' on_change={change_volume} className='w-24' />
                    </label>
                    <MoreWord />
                </div>
            </div>
        </section>
    )
}

// ---------- the drawer ----------

// plain rather than glass: the disc turns behind it, and glass would be
// worked out again for every step of that
function Side({ title, on_close, children }: { title: string; on_close: () => void; children: ReactNode }) {
    return (
        <aside aria-label={title} className='table-side absolute top-4 right-4 bottom-32 z-80 flex w-[26rem] max-w-[calc(100%-2rem)] flex-col rounded-(--r-panel) bg-(--surface) p-3'>
            <div className='mb-2 flex items-center justify-between pr-1 pl-2'>
                <h2 className='text-[1.1875rem] font-semibold tracking-[-0.02em]'>{title}</h2>
                <Word onClick={on_close}>Close</Word>
            </div>
            {children}
        </aside>
    )
}

const Lines = ({ names }: { names: string[] }) => (
    <div className='relative'>
        <HoverGlass className='rounded-[min(var(--r-control),1.25rem)]' />
        {names.map((name, i) => (
            <TrackLine key={name} name={name} index={i} />
        ))}
    </div>
)

const SHOWN_MATCHES = 8

function FindSide({ matches, on_close }: { matches: string[]; on_close: () => void }) {
    return (
        <Side title='Find' on_close={on_close}>
            <Scroll className='flex-1' inner='pb-3'>
                <SearchBox inline>
                    {matches.length > 0 && (
                        <div className='mb-5'>
                            <p className='mb-1 px-2 text-[0.8125rem] text-muted'>
                                {matches.length} in your library{matches.length > SHOWN_MATCHES ? ', on the table' : ''}
                            </p>
                            <Lines names={matches.slice(0, SHOWN_MATCHES)} />
                        </div>
                    )}
                </SearchBox>
            </Scroll>
        </Side>
    )
}

// settings and the profile, laid over the table; each has its own way back
function Sheet() {
    const page = useStore(ui, (s) => s.page)

    useEffect(() => {
        if (!page) return

        const on_key = (e: KeyboardEvent) => {
            // whatever is open over the page goes first
            if (e.key !== 'Escape' || document.querySelector('[role="menu"], [role="dialog"]')) return
            leave_page()
        }

        window.addEventListener('keydown', on_key)
        return () => window.removeEventListener('keydown', on_key)
    }, [page])

    if (page !== 'settings' && page !== 'profile') return null

    return (
        <div key={page} className='table-side absolute inset-4 z-90 overflow-hidden rounded-(--r-panel) bg-(--surface)'>
            <Scroll className='h-full'>
                <div className='mx-auto max-w-[1480px] px-8 pt-8 pb-16'>{page === 'settings' ? <SettingsPage /> : <ProfilePage />}</div>
            </Scroll>
        </div>
    )
}

// ---------- the table ----------

export function Table() {
    const box = useRef<HTMLDivElement>(null)
    const [size, set_size] = useState<Size | null>(null)
    const [drawer, set_drawer] = useState<Drawer | null>(null)
    const [heap, set_heap] = useState({ of: '', at: 0 })

    const listed = useListed()
    const songs = useStore(library, (s) => s.songs)
    const meta = useStore(library, (s) => s.meta)
    const covers = useStore(library, (s) => s.covers)
    const current = useStore(player, (s) => s.current)
    const finding = useStore(ui, (s) => s.search_open)
    const query = useStore(ui, (s) => s.query)
    const where = useStore(ui, (s) => `${s.view}:${s.selection}`)

    const matches = matches_of(songs, meta, finding ? query : '')
    // what is being looked for lies on the table while it is looked for; with
    // nothing here by that name the records stay, stepped back
    const searching = finding && query.trim() !== ''
    const lost = searching && !matches.length
    const records = records_of(searching && matches.length ? matches : listed, meta, covers)

    // more records than the table holds are in heaps, and it starts over on
    // the first with another listing
    const of = searching ? `find:${query}` : where
    const heaps = Math.max(1, Math.ceil(records.length / SPOTS.length))
    const at = heap.of === of ? Math.min(heap.at, heaps - 1) : 0
    const from = at * SPOTS.length
    const shown = records.slice(from, from + SPOTS.length)
    const turn_heap = (step: number) => set_heap({ of, at: (at + step + heaps) % heaps })

    const close_find = useCallback(() => ui.set({ search_open: false }), [])

    useLayoutEffect(() => {
        const node = box.current
        if (!node) return

        const measure = () => set_size({ w: node.clientWidth, h: node.clientHeight })
        measure()

        const watch = new ResizeObserver(measure)
        watch.observe(node)
        return () => watch.disconnect()
    }, [])

    useEffect(() => {
        if (!drawer) return

        const on_key = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !ui.get().page && !document.querySelector('[role="menu"], [role="dialog"]')) set_drawer(null)
        }

        window.addEventListener('keydown', on_key)
        return () => window.removeEventListener('keydown', on_key)
    }, [drawer])

    // the wheel goes through the heaps, one to a push however long it is
    const wheeled = useRef(0)
    const on_wheel = (e: React.WheelEvent) => {
        if (heaps < 2 || Math.abs(e.deltaY) < 8) return
        const now = performance.now()
        const rested = now - wheeled.current > 350
        wheeled.current = now
        if (rested) turn_heap(Math.sign(e.deltaY))
    }

    const { w, h } = size ?? { w: 0, h: 0 }
    const big = Math.round(Math.min(h * 0.5, w * 0.42))
    const middle = { x: w * 0.46, y: h * 0.38 }

    const playing = current ? records.find((record) => record.songs.includes(current)) : undefined
    // what plays is always on the table, also when it is from another listing
    const alone: Sleeve | undefined = current && !playing ? { key: current, cover: covers[current], songs: [current] } : undefined
    const out = playing ?? alone
    const laid = out && !shown.includes(out) ? [...shown, out] : shown

    const place_of = (sleeve: Sleeve): Place => {
        if (sleeve === out) return { ...middle, scale: 1, turn: -3, z: 50 }
        const i = shown.indexOf(sleeve)
        const [x, y, share, turn] = SPOTS[i]
        return { x: x * w, y: y * h, scale: Math.min((share * h * 0.86) / big, 0.8), turn, z: ((i * 7) % 17) + 1 }
    }

    return (
        <div ref={box} className='table-room absolute inset-0 isolate overflow-hidden text-fg'>
            <div aria-hidden className='table-grain absolute inset-0' style={{ backgroundImage: grain() }} />

            {size && big > 0 && (
                <div className='absolute inset-0' onWheel={on_wheel}>
                    {/* drawn in the order of their names, not of the listing: a
                        node moved in the page would start its slide over */}
                    {[...laid]
                        .sort((a, b) => (a.key < b.key ? -1 : 1))
                        .map((sleeve) => (
                            <Record key={sleeve.key} sleeve={sleeve} place={place_of(sleeve)} big={big} on={sleeve === out} dim={lost && sleeve !== out} listed={sleeve !== alone} />
                        ))}
                    {out && <Disc key={out.key} cover={out.cover} size={Math.round(big * 0.96)} left={Math.round(middle.x - big * 0.08)} top={Math.round(middle.y - big * 0.49)} />}
                </div>
            )}

            <div aria-hidden className='table-fall pointer-events-none absolute inset-x-0 bottom-0 z-60 h-72' />

            <Foot
                listed={listed}
                drawer={drawer}
                set_drawer={set_drawer}
                pile={
                    heaps > 1 && (
                        <Word {...tip('The next heap of records, or turn the wheel')} onClick={() => turn_heap(1)}>
                            Heap {at + 1} of {heaps}
                        </Word>
                    )
                }
            />

            {finding ? (
                <FindSide matches={matches} on_close={close_find} />
            ) : drawer === 'songs' ? (
                <Side title='Songs' on_close={() => set_drawer(null)}>
                    <Scroll className='flex-1' inner='pb-3'>
                        {listed.length ? <Lines names={listed} /> : <Empty title='Nothing here yet' />}
                    </Scroll>
                </Side>
            ) : (
                drawer === 'queue' && (
                    <Side title='Queue' on_close={() => set_drawer(null)}>
                        <Queue />
                    </Side>
                )
            )}

            <Sheet />
        </div>
    )
}
