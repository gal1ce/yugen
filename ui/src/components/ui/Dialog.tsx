import { useEffect, type ReactNode } from 'react'
import { motion, useIsPresent } from 'motion/react'
import { leave, spring } from '../../lib/motion'
import { X } from './icons'
import { cn } from '../../lib/cn'
import { IconButton } from './Button'
import { tip } from '../../lib/tip'

/*
 * A window over the app. The scrim is a plain dark fill: a blur behind a
 * dialog is one more full-window layer to paint, and the dialog is what is
 * being looked at anyway. Escape and a click on the scrim both close it,
 * unless something inside is busy.
 */
export function Dialog({
    title,
    sub,
    on_close,
    busy,
    className,
    children,
}: {
    title?: ReactNode
    sub?: ReactNode
    on_close: () => void
    busy?: boolean
    className?: string
    children: ReactNode
}) {

    useEffect(() => {
        const on_key = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !busy) {
                e.stopPropagation()
                on_close()
            }
        }

        window.addEventListener('keydown', on_key)
        return () => window.removeEventListener('keydown', on_key)
    }, [on_close, busy])

    // on its way out (Overlays' AnimatePresence) it is only a picture of itself:
    // a tap goes through to what it is leaving
    const present = useIsPresent()

    return (
        <motion.div
            className='fixed inset-0 z-60 grid place-items-center bg-[var(--scrim)] p-6'
            initial={{ opacity: 0 }}
            animate={{ opacity: 1, transition: { duration: 0.16 } }}
            exit={{ opacity: 0, transition: leave.fade }}
            style={{ pointerEvents: present ? undefined : 'none' }}
            onClick={busy ? undefined : on_close}
            onContextMenu={(e) => e.preventDefault()}
        >
            <motion.div
                role='dialog'
                initial={{ opacity: 0, scale: 0.94, y: 12 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.97, y: 6, transition: leave.fade }}
                transition={spring.smooth}
                className={cn('[zoom:var(--z-menus,1)] float relative w-full max-w-md rounded-(--r-menu) p-6', className)}
                onClick={(e) => e.stopPropagation()}
            >
                {title && (
                    <div className='mb-5 flex items-start gap-3'>
                        <div className='min-w-0 flex-1'>
                            <h3 className='text-[1rem] font-medium'>{title}</h3>
                            {sub && <p className='mt-1 text-[0.8125rem] text-muted'>{sub}</p>}
                        </div>
                        <IconButton size='sm' {...tip('Close')} disabled={busy} onClick={on_close} className='-mt-1.5 -mr-2'>
                            <X size={16} />
                        </IconButton>
                    </div>
                )}
                {children}
            </motion.div>
        </motion.div>
    )
}

export const DialogActions = ({ children }: { children: ReactNode }) => (
    <div className='mt-6 flex justify-end gap-2'>{children}</div>
)
