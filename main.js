// Framer code component: forwards the mouse to the Daud 3D embed.
//
// The mannequin canvas sits behind the Framer page and can't
// see the cursor, so this posts the pointer position into the
// embed's iframe. Drop it anywhere on the page (it renders
// nothing). It finds the embed by a piece of its URL.
//
//   Framer → 3D:  daud3d:pointer {x, y}   0–1 inside the embed
//                 daud3d:pointerleave

import { useEffect } from "react"
import { addPropertyControls, ControlType } from "framer"

export default function SendPointer({ embedUrl }) {
    useEffect(() => {
        let frame = 0
        let last: { x: number; y: number } | null = null
        let wasInside = false

        const findFrames = () =>
            Array.from(document.querySelectorAll("iframe")).filter((f) =>
                (f.getAttribute("src") || "").includes(embedUrl)
            )

        const send = () => {
            frame = 0
            for (const f of findFrames()) {
                const r = f.getBoundingClientRect()
                const target = f.contentWindow
                if (!target || !r.width || !r.height) continue

                const inside =
                    last &&
                    last.x >= r.left &&
                    last.x <= r.right &&
                    last.y >= r.top &&
                    last.y <= r.bottom

                if (inside) {
                    target.postMessage(
                        {
                            type: "daud3d:pointer",
                            x: (last.x - r.left) / r.width,
                            y: (last.y - r.top) / r.height,
                        },
                        "*"
                    )
                } else if (wasInside) {
                    target.postMessage({ type: "daud3d:pointerleave" }, "*")
                }
                wasInside = !!inside
            }
        }

        const onMove = (e: PointerEvent) => {
            last = { x: e.clientX, y: e.clientY }
            if (!frame) frame = requestAnimationFrame(send)
        }
        const onLeave = () => {
            last = null
            if (!frame) frame = requestAnimationFrame(send)
        }

        window.addEventListener("pointermove", onMove, { passive: true })
        window.addEventListener("pointerdown", onMove, { passive: true })
        document.documentElement.addEventListener("pointerleave", onLeave)
        window.addEventListener("blur", onLeave)

        return () => {
            cancelAnimationFrame(frame)
            window.removeEventListener("pointermove", onMove)
            window.removeEventListener("pointerdown", onMove)
            document.documentElement.removeEventListener("pointerleave", onLeave)
            window.removeEventListener("blur", onLeave)
        }
    }, [embedUrl])

    return <div style={{ display: "none" }} />
}

SendPointer.defaultProps = { embedUrl: "daud-mannequin.vercel.app" }

addPropertyControls(SendPointer, {
    embedUrl: {
        type: ControlType.String,
        title: "Embed URL",
        defaultValue: "daud-mannequin.vercel.app",
    },
})
