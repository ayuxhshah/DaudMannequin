import * as THREE from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { EXRLoader } from "three/addons/loaders/EXRLoader.js"
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js"

/* =========================================================
   BASIC SETUP
========================================================= */

const canvas = document.getElementById("heroCanvas")

// Phones and tablets: render at up to 1.5x instead of 2x (about 45% fewer
// pixels per frame, hard to see on a small screen, big win for battery/heat)
const IS_TOUCH = window.matchMedia("(pointer: coarse)").matches
const MAX_DPR = IS_TOUCH ? 1.5 : 2

// Let the page scroll through the canvas on touch screens (iOS)
canvas.style.touchAction = "pan-y"

const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
})

renderer.setPixelRatio(
    Math.min(window.devicePixelRatio, MAX_DPR)
)

renderer.setSize(
    window.innerWidth,
    window.innerHeight
)

renderer.outputColorSpace = THREE.SRGBColorSpace

renderer.toneMapping =
    THREE.ACESFilmicToneMapping

renderer.toneMappingExposure = 0.65

/* =========================================================
   SCENE
========================================================= */

const scene = new THREE.Scene()

/*
    Keep the background transparent.
    The HDRI is used for lighting only.
*/

scene.background = null

/* =========================================================
   RECT AREA LIGHT SUPPORT
========================================================= */

RectAreaLightUniformsLib.init()

/* =========================================================
   WEBGL LIGHTING
========================================================= */

/*
    We are intentionally NOT using:

    - lightMap
    - baked lighting
    - Mannequin_Lightmap.png

    Everything below is real-time WebGL lighting.
*/

/* ---------------------------------------------------------
   SOFT KEY
--------------------------------------------------------- */

const keyLight = new THREE.RectAreaLight(
    0xffffff,
    2.1,
    450,
    450
)

keyLight.position.set(
    -120,
    220,
    180
)

keyLight.lookAt(
    0,
    80,
    0
)

scene.add(keyLight)

/* ---------------------------------------------------------
   SOFT FRONT / FILL
--------------------------------------------------------- */

const fillLight = new THREE.RectAreaLight(
    0xffffff,
    1.5,
    250,
    250
)

fillLight.position.set(
    120,
    130,
    180
)

fillLight.lookAt(
    0,
    70,
    0
)

scene.add(fillLight)

/* ---------------------------------------------------------
   SOFT BACK / RIM
--------------------------------------------------------- */

const rimLight = new THREE.RectAreaLight(
    0xffffff,
    2.0,
    300,
    300
)

rimLight.position.set(
    -100,
    180,
    -180
)

rimLight.lookAt(
    0,
    90,
    0
)

scene.add(rimLight)

/* ---------------------------------------------------------
   VERY SOFT AMBIENT FILL
--------------------------------------------------------- */

const ambientLight =
    new THREE.HemisphereLight(
        0xffffff,
        0x181818,
        0.2
    )

scene.add(ambientLight)

/* =========================================================
   INTRO REVEAL  (plays once, then hands off to scroll)
   ---------------------------------------------------------
   Mixed-media burst, like layered torn paper:
   1. Camera starts wide + orbited, pushes into Camera_Hero
   2. From the chest, ragged rings grow out over the body:
      a pink rim, a charcoal / white finish-line checker,
      a charcoal band, and finally the real material.
      Above the pink rim the model is still invisible.

   The hover effect (further down) is the same paper,
   in small spots. Both share the look in PAPER below.

   Tuning: change values in INTRO and PAPER below.
   Sizes are a share of the model's height.
   Debug in the URL:
     ?intro=0.4   freeze the intro at 40% (0 → 1)
     ?intro=off   skip the intro
========================================================= */

const INTRO = {
    duration: 3.4, // seconds, whole intro
    reveal: [0.08, 0.92], // when the paper burst runs (fractions of duration)
    originHeight: 0.62, // where the burst starts: 0 = feet, 1 = top of head

    // paper rings
    leadWidth: 0.05, // pink rim
    checkerWidth: 0.08, // finish-line checker
    trailWidth: 0.05, // charcoal band, then the material
    edgeRoughness: 0.05, // how torn the edges are
    tearFrequency: 6, // how many big tears around the body
    shadowWidth: 0.015, // soft shadow under each paper edge

    // camera start pose, relative to Camera_Hero
    pullBack: 1.9, // distance multiplier
    orbitDeg: -38, // swing around the model (degrees)
    rise: 35, // extra height at start (scene units)
    fovBoost: 6, // extra FOV at start (degrees)

    // false = once per page load
    // true  = once per browser tab session (skips on reload)
    oncePerSession: false,

    // When embedded in Framer, wait for the preloader to say
    // "start" before playing. Opened directly (not in an
    // iframe) it plays as soon as it's ready.
    waitForPreloader: true,
    // safety net: if no start signal arrives this many
    // seconds after the 3D is ready, play anyway
    startSignalTimeout: 20,
}

// the paper itself, shared by the intro and the hover
const PAPER = {
    pink: "#F3AFD0",
    charcoal: "#303030",
    white: "#FFFFFF",
    checkerSize: 14, // CSS pixels, flat on screen like a collage
    core: "halftone", // hover centre layer: halftone | lanes | pink | white
    shading: 0.55, // how much light shows on the paper (0 = flat)
    shadow: 0.35, // shadow each paper layer casts on the one below
}

const introParam =
    new URLSearchParams(
        window.location.search
    ).get("intro")

const introDebugT =
    introParam !== null &&
    !isNaN(parseFloat(introParam))
        ? THREE.MathUtils.clamp(
              parseFloat(introParam),
              0,
              1
          )
        : null

let introSkip = introParam === "off"

if (INTRO.oncePerSession && !introSkip) {
    try {
        introSkip =
            sessionStorage.getItem(
                "daudIntroPlayed"
            ) === "1"
    } catch (e) {}
}

/* ---------------------------------------------------------
   Shared uniforms for the paper shader
--------------------------------------------------------- */

function toOutputColor(hex) {
    // gl_FragColor is written after tone mapping / sRGB,
    // so feed raw sRGB values to match the hex exactly
    return new THREE.Color(hex)
        .convertLinearToSRGB()
}

/* =========================================================
   HOVER: MIXED-MEDIA TEAR  (after the intro)
   ---------------------------------------------------------
   Wherever the cursor touches the mannequin, its surface
   tears open into the same paper as the intro, with a pink
   halftone in the middle. Each spot holds while the cursor
   stays, then heals back to the real material.

   The canvas sits behind Framer and ignores the mouse, so
   Framer forwards the pointer:
     Framer → 3D:  daud3d:pointer {x, y}  (0–1 inside the embed)
                   daud3d:pointerleave
   Opened directly (not in an iframe) it listens to the mouse
   itself.

   Sizes are a share of the model's height.
   Debug in the URL:  ?hover=off
========================================================= */

const HOVER = {
    enabled:
        new URLSearchParams(location.search).get("hover") !== "off",

    radius: 0.1, // brush size
    grow: 0.35, // seconds to tear open
    hold: 0.6, // seconds it stays open after the cursor leaves the spot
    heal: 0.9, // seconds to heal back
    spacing: 0.03, // distance between brush stamps along a stroke
    keep: false, // true = never heals (paint mode)
    opacity: 0.55, // how strongly the paper covers the material (1 = solid)

    leadWidth: 0.014, // pink rim
    checkerWidth: 0.02, // finish-line checker
    trailWidth: 0.012, // charcoal band, then the halftone
    edgeRoughness: 0.027,
    tearFrequency: 16.5,
    shadowWidth: 0.0106,
}

const HOVER_MAX = 24 // stamps alive at once (shader array size)

const hoverPoints = []
for (let i = 0; i < HOVER_MAX; i++) {
    hoverPoints.push(new THREE.Vector4(0, 0, 0, -1e6))
}

const paperUniforms = {
    // intro burst
    uIntroOn: { value: 1 },
    uIntroR: { value: -1e6 }, // radius of the burst (world units)
    uIntroC: { value: new THREE.Vector3() }, // where it starts
    uIntroW: { value: new THREE.Vector4() }, // widths: lead, checker, trail, shadow
    uIntroE: { value: new THREE.Vector2(0, 1) }, // edge: roughness, frequency

    // hover
    uHovPts: { value: hoverPoints },
    uHovOn: { value: 0 },
    uHovW: { value: new THREE.Vector4() },
    uHovE: { value: new THREE.Vector2(0, 1) },
    uHovMix: { value: HOVER.opacity },
    uDaudExposure: { value: renderer.toneMappingExposure },

    // shared look
    uPaperCheck: { value: PAPER.checkerSize },
    uPaperCore: {
        value: ["halftone", "lanes", "pink", "white"].indexOf(PAPER.core),
    },
    uPaperLit: { value: PAPER.shading },
    uPaperShadow: { value: PAPER.shadow },
    uPaperDpr: { value: 1 },
    uPaperPink: { value: toOutputColor(PAPER.pink) },
    uPaperChar: { value: toOutputColor(PAPER.charcoal) },
    uPaperWhite: { value: toOutputColor(PAPER.white) },
}

function setRevealComplete() {
    paperUniforms.uIntroOn.value = 0
    paperUniforms.uIntroR.value = 1e6
}

if (introSkip) {
    setRevealComplete()
}

// set once the model is loaded, from its real height
function setPaperScale(H) {
    hover.scale = H
    paperUniforms.uIntroW.value.set(
        INTRO.leadWidth * H,
        INTRO.checkerWidth * H,
        INTRO.trailWidth * H,
        INTRO.shadowWidth * H
    )
    paperUniforms.uIntroE.value.set(
        INTRO.edgeRoughness * H,
        INTRO.tearFrequency / H
    )
    paperUniforms.uHovW.value.set(
        HOVER.leadWidth * H,
        HOVER.checkerWidth * H,
        HOVER.trailWidth * H,
        HOVER.shadowWidth * H
    )
    paperUniforms.uHovE.value.set(
        HOVER.edgeRoughness * H,
        HOVER.tearFrequency / H
    )
}

const PAPER_FRAG_HEAD = `
    varying vec3 vRevealWorld;
    uniform float uIntroOn, uIntroR;
    uniform vec3 uIntroC;
    uniform vec4 uIntroW;
    uniform vec2 uIntroE;
    uniform vec4 uHovPts[ ${HOVER_MAX} ];
    uniform float uHovOn;
    uniform vec4 uHovW;
    uniform vec2 uHovE;
    uniform float uHovMix;
    uniform float uPaperCheck, uPaperCore, uPaperLit, uPaperShadow, uPaperDpr;
    uniform vec3 uPaperPink, uPaperChar, uPaperWhite;

    float paperHash( vec3 p ) {
        p = fract( p * 0.3183099 + 0.1 );
        p *= 17.0;
        return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
    }
    float paperNoise( vec3 p ) {
        vec3 i = floor( p );
        vec3 f = fract( p );
        f = f * f * ( 3.0 - 2.0 * f );
        return mix(
            mix( mix( paperHash( i ), paperHash( i + vec3( 1, 0, 0 ) ), f.x ),
                 mix( paperHash( i + vec3( 0, 1, 0 ) ), paperHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
            mix( mix( paperHash( i + vec3( 0, 0, 1 ) ), paperHash( i + vec3( 1, 0, 1 ) ), f.x ),
                 mix( paperHash( i + vec3( 0, 1, 1 ) ), paperHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
            f.z );
    }
    float paperFbm( vec3 p ) {
        float v = 0.0, a = 0.5;
        for ( int i = 0; i < 4; i++ ) { v += a * paperNoise( p ); p = p * 2.07 + 11.3; a *= 0.5; }
        return v;
    }
    // ragged paper edge, different for each layer (k).
    // e = ( roughness, frequency )
    float paperEdge( float k, vec2 e ) {
        vec3 p = vRevealWorld * e.y;
        return ( paperFbm( p + k * 5.37 ) - 0.5 ) * 2.0 * e.x
             + ( paperNoise( p * 7.0 + k * 2.1 ) - 0.5 ) * 0.35 * e.x;
    }
    // f > 0 inside the burst / brush. w = ( lead, checker, trail, shadow width )
    // returns the paper colour in rgb and the top layer in a:
    // -1 outside, 0 pink, 1 checker, 2 charcoal, 3 centre
    vec4 paperLayers( float f, vec4 w, vec2 e, out float shade ) {
        float e0 = f + paperEdge( 1.0, e );
        float e1 = f + paperEdge( 2.0, e ) - w.x;
        float e2 = f + paperEdge( 3.0, e ) - w.x - w.y;
        float e3 = f + paperEdge( 4.0, e ) - w.x - w.y - w.z;

        vec2 cc = floor( gl_FragCoord.xy / uPaperDpr / uPaperCheck );
        vec3 chk = mod( cc.x + cc.y, 2.0 ) < 1.0 ? uPaperChar : uPaperWhite;

        vec3 c = vec3( 0.0 );
        float top = -1.0;
        if ( e0 > 0.0 ) { c = uPaperPink; top = 0.0; }
        if ( e1 > 0.0 ) { c = chk; top = 1.0; }
        if ( e2 > 0.0 ) { c = uPaperChar; top = 2.0; }
        if ( e3 > 0.0 ) { top = 3.0; }

        // each inner layer sits on top and casts a soft shadow
        float s = 0.0;
        if ( top < 0.0 ) s = max( s, 1.0 - smoothstep( 0.0, w.w, -e0 ) );
        if ( top < 1.0 ) s = max( s, 1.0 - smoothstep( 0.0, w.w, -e1 ) );
        if ( top < 2.0 ) s = max( s, 1.0 - smoothstep( 0.0, w.w, -e2 ) );
        if ( top < 3.0 ) s = max( s, 1.0 - smoothstep( 0.0, w.w, -e3 ) );
        shade = s;
        return vec4( c, top );
    }
    vec3 paperCore() {
        vec2 sp = gl_FragCoord.xy / uPaperDpr;
        if ( uPaperCore < 0.5 ) {
            vec2 g = mod( sp, 9.0 ) - 4.5;
            return length( g ) < 3.0 ? uPaperPink : uPaperChar;
        }
        if ( uPaperCore < 1.5 ) return mod( ( sp.x + sp.y ) / 6.0, 2.0 ) < 0.5 ? uPaperWhite : uPaperPink;
        if ( uPaperCore < 2.5 ) return uPaperPink;
        return uPaperWhite;
    }
    vec3 paperLit( vec3 c, vec3 n ) {
        float l = 0.55 + 0.6 * max( dot( n, normalize( vec3( 0.4, 0.6, 0.8 ) ) ), 0.0 );
        return c * mix( 1.0, l, uPaperLit );
    }
`

// first thing in main(): skip what the burst hasn't reached
const PAPER_FRAG_START = `
    if ( uIntroOn > 0.5 &&
         uIntroR - distance( vRevealWorld, uIntroC ) + paperEdge( 1.0, uIntroE ) <= 0.0 ) discard;
`

// last thing in main(), after tone mapping + sRGB, so the
// colours land exactly on the brand hex values
const PAPER_FRAG_END = `
    if ( uIntroOn > 0.5 ) {
        float pShade;
        vec4 pl = paperLayers( uIntroR - distance( vRevealWorld, uIntroC ), uIntroW, uIntroE, pShade );
        // layer 3 is the real material
        if ( pl.a >= 0.0 && pl.a < 2.5 ) gl_FragColor = vec4( paperLit( pl.rgb, normal ), 1.0 );
        gl_FragColor.rgb *= 1.0 - uPaperShadow * pShade;
    }
    if ( uHovOn > 0.5 ) {
        float hf = -1e6;
        for ( int i = 0; i < ${HOVER_MAX}; i++ ) {
            vec4 q = uHovPts[ i ];
            hf = max( hf, q.w - distance( vRevealWorld, q.xyz ) );
        }
        if ( hf > -( uHovW.x + uHovW.y + uHovW.z + uHovW.w + uHovE.x * 2.0 ) ) {
            float hShade;
            vec4 hl = paperLayers( hf, uHovW, uHovE, hShade );
            if ( hl.a > 2.5 ) hl.rgb = paperCore();
            if ( hl.a >= 0.0 ) gl_FragColor = vec4( mix( gl_FragColor.rgb, paperLit( hl.rgb, normal ), uHovMix ), 1.0 );
            gl_FragColor.rgb *= 1.0 - uPaperShadow * hShade * uHovMix;
        }
    }
`

// touch screens have no hover: a finger's position only counts for a
// moment after it moves, or the last spot it touched would keep tearing
// the paper while the camera glides on scroll
const TOUCH_SCREEN =
    typeof matchMedia === "function" && matchMedia("(hover: none)").matches
const TOUCH_POINTER_LIFE = 0.3 // seconds

const hover = {
    scale: 1,
    meshes: [],
    stamps: [],
    pointer: null, // latest pointer in NDC, or null when away
    pointerTime: 0, // when it last moved (s)
    raycaster: new THREE.Raycaster(),
    ndc: new THREE.Vector2(),
}

function setHoverPointer(x01, y01) {
    if (!HOVER.enabled) return
    hover.pointer = { x: x01 * 2 - 1, y: -(y01 * 2 - 1) }
    hover.pointerTime = performance.now() / 1000
}

function clearHoverPointer() {
    hover.pointer = null
}

window.addEventListener("message", (event) => {
    const data = event.data
    if (!data || typeof data.type !== "string") return
    if (
        data.type === "daud3d:pointer" &&
        typeof data.x === "number" &&
        typeof data.y === "number"
    ) {
        setHoverPointer(data.x, data.y)
    }
    if (data.type === "daud3d:pointerleave") clearHoverPointer()
})

// opened directly: listen to the mouse ourselves
if (window.parent === window) {
    const onPointer = (e) =>
        setHoverPointer(
            e.clientX / window.innerWidth,
            e.clientY / window.innerHeight
        )
    window.addEventListener("pointermove", onPointer, { passive: true })
    window.addEventListener("pointerdown", onPointer, { passive: true })
    document.addEventListener("pointerleave", clearHoverPointer)
}

const _hovEaseOut = (t) => 1 - Math.pow(1 - t, 3)
const _hovEaseIn = (t) => t * t * t

function addHoverStamp(point, now) {
    const last = hover.stamps[hover.stamps.length - 1]
    if (
        last &&
        last.p.distanceTo(point) < HOVER.spacing * hover.scale
    ) {
        last.touch = now
        return
    }
    hover.stamps.push({ p: point.clone(), born: now, touch: now, r: 0 })
    if (hover.stamps.length > HOVER_MAX) hover.stamps.shift()
}

// once per frame, after the camera is final
function updateHover() {
    paperUniforms.uPaperDpr.value = renderer.getPixelRatio()

    if (!HOVER.enabled || !intro.done || hover.meshes.length === 0) {
        paperUniforms.uHovOn.value = 0
        return
    }

    const now = performance.now() / 1000

    // phones: forget the finger once it stops moving
    if (
        TOUCH_SCREEN &&
        hover.pointer &&
        now - hover.pointerTime > TOUCH_POINTER_LIFE
    ) {
        hover.pointer = null
    }

    // one raycast a frame while the pointer is over the embed,
    // so the tear also follows when the camera glides on scroll;
    // a still pointer keeps its spot open
    if (hover.pointer) {
        renderCamera.updateMatrixWorld()
        hover.ndc.set(hover.pointer.x, hover.pointer.y)
        hover.raycaster.setFromCamera(hover.ndc, renderCamera)
        const hit = hover.raycaster.intersectObjects(
            hover.meshes,
            false
        )[0]
        if (hit) {
            addHoverStamp(hit.point, now)
            stirLiquid(hover.pointer.x, hover.pointer.y, hover.dt || 0.016)
        } else {
            stopStirring()
        }
    } else {
        stopStirring()
    }

    const R = HOVER.radius * hover.scale
    for (let i = hover.stamps.length - 1; i >= 0; i--) {
        const s = hover.stamps[i]
        let r = R * _hovEaseOut(Math.min(1, (now - s.born) / HOVER.grow))
        if (!HOVER.keep) {
            const start =
                Math.max(s.born + HOVER.grow, s.touch) + HOVER.hold
            if (now > start) {
                const k = (now - start) / HOVER.heal
                if (k >= 1) {
                    hover.stamps.splice(i, 1)
                    continue
                }
                r *= 1 - _hovEaseIn(k)
            }
        }
        s.r = r
    }

    for (let i = 0; i < HOVER_MAX; i++) {
        const s = hover.stamps[i]
        if (s) hoverPoints[i].set(s.p.x, s.p.y, s.p.z, s.r)
        else hoverPoints[i].set(0, 0, 0, -1e6)
    }

    paperUniforms.uHovOn.value = hover.stamps.length > 0 ? 1 : 0
}

/* =========================================================
   LIQUID SWIRL  (on the mannequin only)
   ---------------------------------------------------------
   Like Framer's "Fluid Image": moving the cursor over the
   mannequin stirs a small fluid, and the rendered mannequin
   is smeared and swirled along it, with a trail that fades.

   How: the 3D scene renders into a texture (sceneTarget),
   a low-res velocity field is updated each frame (stirred
   only while the cursor is on the body), and a full-screen
   pass draws the scene texture displaced by that field.
   The canvas is transparent, so only the mannequin moves.

   Tuning: LIQUID below.  Debug in the URL:  ?liquid=off
========================================================= */

const LIQUID = {
    enabled:
        new URLSearchParams(location.search).get("liquid") !== "off",

    strength: 0.035, // how far pixels get pushed (seconds of flow)
    maxShift: 0.06, // cap on the push, share of the screen
    radius: 0.07, // size of the stir around the cursor, share of screen height
    force: 1.0, // how hard the cursor stirs
    swirl: 1.6, // how much the flow curls into eddies (0 = straight smears)
    persistence: 0.94, // how long the trail lasts (per frame at 60fps, 0–1)
    resolution: 160, // fluid grid height in cells (higher = finer, slower)

    // film grain on the mannequin (the background stays clean)
    grain: 0.045, // strength (0 = off)
    grainFps: 24, // how often the grain pattern changes (0 = still)
}

// every material draws into this, then the liquid pass puts
// it on screen. Materials do their own tone mapping + sRGB
// (see applyRevealShader), so the colours are unchanged.
const sceneTarget = new THREE.WebGLRenderTarget(1, 1, {
    samples: 4,
})

const _fsGeo = new THREE.PlaneGeometry(2, 2)
const _fsCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
const _fsVert = `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }
`

function makeVelTarget() {
    return new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        depthBuffer: false,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
    })
}

const liquid = {
    read: makeVelTarget(),
    write: makeVelTarget(),
    mouse: new THREE.Vector2(0.5, 0.5),
    prevMouse: null,
    mouseVel: new THREE.Vector2(),
    lastStir: -1e6,
    time: 0,
}

const simMaterial = new THREE.ShaderMaterial({
    uniforms: {
        uVel: { value: null },
        uMouse: { value: liquid.mouse },
        uMouseVel: { value: liquid.mouseVel },
        uDt: { value: 0 },
        uDecay: { value: 1 },
        uRadius: { value: LIQUID.radius },
        uAspect: { value: 1 },
        uSwirl: { value: LIQUID.swirl },
        uTime: { value: 0 },
    },
    vertexShader: _fsVert,
    fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uVel;
        uniform vec2 uMouse, uMouseVel;
        uniform float uDt, uDecay, uRadius, uAspect, uSwirl, uTime;

        float lh( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
        float ln( vec2 p ) {
            vec2 i = floor( p ), f = fract( p );
            f = f * f * ( 3.0 - 2.0 * f );
            return mix( mix( lh( i ), lh( i + vec2( 1, 0 ) ), f.x ),
                        mix( lh( i + vec2( 0, 1 ) ), lh( i + vec2( 1, 1 ) ), f.x ), f.y );
        }

        void main() {
            // carry the flow along itself
            vec2 v = texture2D( uVel, vUv ).xy;
            vec2 nv = texture2D( uVel, vUv - v * uDt ).xy * uDecay;

            // turn it a little, differently in each area,
            // so it curls into eddies instead of straight smears
            float a = ( ln( vUv * vec2( uAspect, 1.0 ) * 5.0 + uTime * 0.25 ) - 0.5 ) * uSwirl * uDt * 12.0;
            float c = cos( a ), s = sin( a );
            nv = mat2( c, s, -s, c ) * nv;

            // stir around the cursor
            vec2 d = vUv - uMouse;
            d.x *= uAspect;
            nv += uMouseVel * exp( -dot( d, d ) / ( uRadius * uRadius ) );

            gl_FragColor = vec4( nv, 0.0, 1.0 );
        }
    `,
    depthTest: false,
    depthWrite: false,
})

const compositeMaterial = new THREE.ShaderMaterial({
    uniforms: {
        uScene: { value: sceneTarget.texture },
        uVel: { value: null },
        uStrength: { value: LIQUID.strength },
        uMax: { value: LIQUID.maxShift },
        uOn: { value: 0 },
        uGrain: { value: LIQUID.grain },
        uGrainSeed: { value: 0 },
    },
    vertexShader: _fsVert,
    fragmentShader: `
        varying vec2 vUv;
        uniform sampler2D uScene, uVel;
        uniform float uStrength, uMax, uOn, uGrain, uGrainSeed;
        float gh( vec2 p ) {
            vec3 q = fract( vec3( p.xyx ) * 0.1031 );
            q += dot( q, q.yzx + 33.33 );
            return fract( ( q.x + q.y ) * q.z );
        }
        void main() {
            vec2 shift = vec2( 0.0 );
            if ( uOn > 0.5 ) {
                shift = texture2D( uVel, vUv ).xy * uStrength;
                float l = length( shift );
                if ( l > uMax ) shift *= uMax / l;
            }
            // already tone mapped + sRGB, premultiplied: pass straight through
            vec4 c = texture2D( uScene, vUv - shift );

            // grain, scaled by alpha so it only sits on the mannequin
            float n = gh( gl_FragCoord.xy + uGrainSeed * 97.0 ) - 0.5;
            c.rgb = clamp( c.rgb + n * uGrain * c.a, 0.0, c.a );

            gl_FragColor = c;
        }
    `,
    blending: THREE.NoBlending,
    depthTest: false,
    depthWrite: false,
})

const simScene = new THREE.Scene()
simScene.add(new THREE.Mesh(_fsGeo, simMaterial))
const compositeScene = new THREE.Scene()
compositeScene.add(new THREE.Mesh(_fsGeo, compositeMaterial))

function resizeLiquid() {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2())
    sceneTarget.setSize(size.x, size.y)
    const aspect = size.x / Math.max(1, size.y)
    const h = LIQUID.resolution
    const w = Math.max(1, Math.round(h * aspect))
    liquid.read.setSize(w, h)
    liquid.write.setSize(w, h)
    simMaterial.uniforms.uAspect.value = aspect
}

// called by updateHover with the cursor (NDC) when it is on the body
function stirLiquid(ndcX, ndcY, dt) {
    const x = ndcX * 0.5 + 0.5
    const y = ndcY * 0.5 + 0.5
    if (liquid.prevMouse && dt > 0) {
        // cursor speed in screen widths/heights per second
        const vx = (x - liquid.prevMouse.x) / dt
        const vy = (y - liquid.prevMouse.y) / dt
        liquid.mouseVel.set(vx * LIQUID.force * dt * 6, vy * LIQUID.force * dt * 6)
    }
    liquid.prevMouse = { x, y }
    liquid.mouse.set(x, y)
    liquid.lastStir = performance.now()
    liquid.stirred = true
}

function stopStirring() {
    liquid.prevMouse = null
}

// draws the frame: scene into sceneTarget, fluid step, then to screen
function renderFrame(dt) {
    renderer.setRenderTarget(sceneTarget)
    renderer.render(scene, renderCamera)

    // the fluid only runs while it still has motion in it
    const active =
        LIQUID.enabled &&
        performance.now() - liquid.lastStir < 6000

    if (active) {
        liquid.time += dt
        const u = simMaterial.uniforms
        if (!liquid.stirred) liquid.mouseVel.set(0, 0)
        liquid.stirred = false
        u.uVel.value = liquid.read.texture
        u.uDt.value = dt
        u.uDecay.value = Math.pow(LIQUID.persistence, dt * 60)
        u.uRadius.value = LIQUID.radius
        u.uSwirl.value = LIQUID.swirl
        u.uTime.value = liquid.time

        renderer.setRenderTarget(liquid.write)
        renderer.render(simScene, _fsCam)
        const t = liquid.read
        liquid.read = liquid.write
        liquid.write = t
    }

    compositeMaterial.uniforms.uVel.value = liquid.read.texture
    compositeMaterial.uniforms.uOn.value = active ? 1 : 0
    compositeMaterial.uniforms.uStrength.value = LIQUID.strength
    compositeMaterial.uniforms.uMax.value = LIQUID.maxShift
    compositeMaterial.uniforms.uGrain.value = LIQUID.grain
    compositeMaterial.uniforms.uGrainSeed.value =
        LIQUID.grainFps > 0
            ? Math.floor((performance.now() / 1000) * LIQUID.grainFps) % 1000
            : 0
    renderer.setRenderTarget(null)
    renderer.render(compositeScene, _fsCam)

    // leave the scene target bound, so shaders compiled at
    // load time (compileAsync / warm-up) match this setup
    renderer.setRenderTarget(sceneTarget)
}

resizeLiquid()
renderer.setRenderTarget(sceneTarget)

// tone mapping + sRGB done in the material itself, because
// three.js skips both when drawing into a render target
const PAPER_FRAG_TONE = `
    uniform float uDaudExposure;
    vec3 daudRRT( vec3 v ) {
        vec3 a = v * ( v + 0.0245786 ) - 0.000090537;
        vec3 b = v * ( 0.983729 * v + 0.4329510 ) + 0.238081;
        return a / b;
    }
    vec3 daudACES( vec3 color ) {
        const mat3 inM = mat3( vec3( 0.59719, 0.07600, 0.02840 ), vec3( 0.35458, 0.90834, 0.13383 ), vec3( 0.04823, 0.01566, 0.83777 ) );
        const mat3 outM = mat3( vec3( 1.60475, -0.10208, -0.00327 ), vec3( -0.53108, 1.10813, -0.07276 ), vec3( -0.07367, -0.00605, 1.07602 ) );
        color *= uDaudExposure / 0.6;
        color = inM * color;
        color = daudRRT( color );
        color = outM * color;
        return clamp( color, 0.0, 1.0 );
    }
    vec3 daudSRGB( vec3 c ) {
        return mix( pow( c, vec3( 0.41666 ) ) * 1.055 - vec3( 0.055 ), c * 12.92, vec3( lessThanEqual( c, vec3( 0.0031308 ) ) ) );
    }
`

function applyRevealShader(material) {
    material.onBeforeCompile = (shader) => {
        Object.assign(shader.uniforms, paperUniforms)

        shader.vertexShader =
            "varying vec3 vRevealWorld;\n" +
            shader.vertexShader.replace(
                "#include <project_vertex>",
                `#include <project_vertex>
                vRevealWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`
            )

        shader.fragmentShader =
            PAPER_FRAG_HEAD +
            PAPER_FRAG_TONE +
            shader.fragmentShader
                .replace(
                    "#include <tonemapping_fragment>",
                    `#include <tonemapping_fragment>
                    #ifndef TONE_MAPPING
                    gl_FragColor.rgb = daudACES( gl_FragColor.rgb );
                    #endif`
                )
                .replace(
                    "#include <colorspace_fragment>",
                    `#include <colorspace_fragment>
                    gl_FragColor.rgb = daudSRGB( gl_FragColor.rgb );`
                )
                .replace(
                    "void main() {",
                    "void main() {\n" + PAPER_FRAG_START
                )
                .replace(
                    "#include <dithering_fragment>",
                    PAPER_FRAG_END + "\n#include <dithering_fragment>"
                )
    }

    material.customProgramCacheKey =
        () => "daud-paper-liquid"
}

/* ---------------------------------------------------------
   Intro state
--------------------------------------------------------- */

const intro = {
    ready: { gltf: false, hdri: false },
    preparing: false,
    prepared: false, // loaded + compiled + on the GPU
    startRequested: false, // preloader said "start"
    started: false,
    done: introSkip,
    startTime: 0,
    focus: new THREE.Vector3(),
    origin: new THREE.Vector3(), // where the paper burst starts
    reach: 1, // how far the burst must grow
    minY: 0,
    maxY: 1,
    progress: 0,
}

/* ---------------------------------------------------------
   PRELOADER ↔ 3D HANDSHAKE  (postMessage with Framer)

   3D → Framer:  daud3d:progress {value 0–1}
                 daud3d:ready     everything loaded + warmed up
                 daud3d:started   intro is playing
                 daud3d:introDone intro finished
   Framer → 3D:  daud3d:ping      "are you ready?"
                 daud3d:start     "play the intro now"
--------------------------------------------------------- */

const isEmbedded = window.parent !== window

const waitForStart =
    INTRO.waitForPreloader &&
    isEmbedded &&
    introParam === null // debug URLs never wait

function postToParent(message) {
    if (!isEmbedded) return
    try {
        window.parent.postMessage(message, "*")
    } catch (e) {}
}

function reportProgress(value) {
    intro.progress = Math.max(intro.progress, value)
    postToParent({
        type: "daud3d:progress",
        value: intro.progress,
    })
}

// counts every file the loaders fetch (gltf, bin,
// textures, HDRI) → 0–90%. The last 10% is GPU warm-up.
THREE.DefaultLoadingManager.onProgress = (
    url,
    loaded,
    total
) => {
    reportProgress(0.9 * (loaded / Math.max(total, 1)))
}

window.addEventListener("message", (event) => {
    const data = event.data

    if (
        !data ||
        typeof data.type !== "string" ||
        !data.type.startsWith("daud3d:")
    ) {
        return
    }

    if (data.type === "daud3d:ping") {
        reportProgress(intro.progress)
        if (intro.prepared) {
            postToParent({ type: "daud3d:ready" })
        }
        if (intro.done && intro.started) {
            postToParent({ type: "daud3d:introDone" })
        }
    }

    if (data.type === "daud3d:start") {
        intro.startRequested = true
        tryStartIntro()
    }
})

/* ---------------------------------------------------------
   Upload every texture to the GPU up front, so nothing
   heavy happens while the intro is playing
--------------------------------------------------------- */

function uploadTexturesToGPU(root) {
    const seen = new Set()

    root.traverse((object) => {
        if (!object.isMesh) return

        const materials = Array.isArray(object.material)
            ? object.material
            : [object.material]

        materials.forEach((material) => {
            if (!material) return
            for (const key in material) {
                const value = material[key]
                if (
                    value &&
                    value.isTexture &&
                    !seen.has(value)
                ) {
                    seen.add(value)
                    renderer.initTexture(value)
                }
            }
        })
    })

    console.log(`Uploaded ${seen.size} textures to GPU`)
}

function markReady(what) {
    intro.ready[what] = true

    if (
        !intro.ready.gltf ||
        !intro.ready.hdri ||
        intro.preparing
    ) {
        return
    }

    intro.preparing = true

    // compile shaders + upload textures + one warm-up
    // frame, all before telling Framer we're ready
    const prepared = () => {
        uploadTexturesToGPU(scene)
        renderer.render(scene, renderCamera)

        intro.prepared = true
        reportProgress(1)
        postToParent({ type: "daud3d:ready" })
        console.log("3D ready")

        if (waitForStart) {
            setTimeout(() => {
                if (!intro.started) {
                    console.warn(
                        "No start signal from preloader, playing intro anyway"
                    )
                    intro.startRequested = true
                    tryStartIntro()
                }
            }, INTRO.startSignalTimeout * 1000)
        }

        tryStartIntro()
    }

    if (renderer.compileAsync) {
        renderer
            .compileAsync(scene, renderCamera)
            .then(prepared, prepared)
    } else {
        prepared()
    }
}

function tryStartIntro() {
    if (!intro.prepared || intro.started) return
    if (waitForStart && !intro.startRequested) return

    intro.started = true
    postToParent({ type: "daud3d:started" })

    if (intro.done) {
        // intro skipped (?intro=off or once-per-session)
        postToParent({ type: "daud3d:introDone" })
        return
    }

    intro.startTime = performance.now()
    console.log("Intro reveal started")
}

const easeInOutCubic = (t) =>
    t < 0.5
        ? 4 * t * t * t
        : 1 - Math.pow(-2 * t + 2, 3) / 2

const easeInOutSine = (t) =>
    -(Math.cos(Math.PI * t) - 1) / 2

const easeOutCubic = (t) =>
    1 - Math.pow(1 - t, 3)

const windowT = (t, [a, b]) =>
    THREE.MathUtils.clamp(
        (t - a) / (b - a),
        0,
        1
    )

const _lookMatrix = new THREE.Matrix4()
const _up = new THREE.Vector3(0, 1, 0)

function lookQuaternion(from, to, target) {
    _lookMatrix.lookAt(from, to, _up)
    return target.setFromRotationMatrix(
        _lookMatrix
    )
}

const _target = {
    position: new THREE.Vector3(),
    quaternion: new THREE.Quaternion(),
    fov: 35,
}
const _offset = new THREE.Vector3()
const _sphStart = new THREE.Spherical()
const _sphTarget = new THREE.Spherical()
const _lookQ = new THREE.Quaternion()
const _localQ = new THREE.Quaternion()

function applyIntro(t) {
    /* ------------- paper burst ------------- */

    const H = intro.maxY - intro.minY
    const revealT = easeInOutCubic(windowT(t, INTRO.reveal))

    paperUniforms.uIntroC.value.copy(intro.origin)

    // start just short of the origin (nothing shows), end past
    // the farthest point of the model plus every paper ring
    const rings =
        (INTRO.leadWidth +
            INTRO.checkerWidth +
            INTRO.trailWidth +
            INTRO.edgeRoughness * 1.5 +
            INTRO.shadowWidth) *
        H

    paperUniforms.uIntroR.value = THREE.MathUtils.lerp(
        -INTRO.edgeRoughness * 1.5 * H,
        intro.reach + rings,
        revealT
    )

    /* ------------- camera push ------------- */

    // where the scroll system wants the camera right now
    _target.position.copy(renderCamera.position)
    _target.quaternion.copy(renderCamera.quaternion)
    _target.fov = renderCamera.fov

    const camT = easeInOutSine(t)

    // orbit in spherical coords around the model
    _offset
        .copy(_target.position)
        .sub(intro.focus)
    _sphTarget.setFromVector3(_offset)

    _sphStart.copy(_sphTarget)
    _sphStart.radius *= INTRO.pullBack
    _sphStart.theta += THREE.MathUtils.degToRad(
        INTRO.orbitDeg
    )
    _sphStart.phi = Math.max(
        0.05,
        _sphStart.phi -
            Math.atan2(
                INTRO.rise,
                _sphStart.radius
            )
    )

    const sph = new THREE.Spherical(
        THREE.MathUtils.lerp(
            _sphStart.radius,
            _sphTarget.radius,
            camT
        ),
        THREE.MathUtils.lerp(
            _sphStart.phi,
            _sphTarget.phi,
            camT
        ),
        THREE.MathUtils.lerp(
            _sphStart.theta,
            _sphTarget.theta,
            camT
        )
    )

    renderCamera.position
        .setFromSpherical(sph)
        .add(intro.focus)

    // keep the target camera's framing (its offset from
    // looking straight at the model) the whole way in
    lookQuaternion(
        _target.position,
        intro.focus,
        _lookQ
    )
    _localQ
        .copy(_lookQ)
        .invert()
        .multiply(_target.quaternion)

    lookQuaternion(
        renderCamera.position,
        intro.focus,
        renderCamera.quaternion
    ).multiply(_localQ)

    renderCamera.fov =
        _target.fov +
        INTRO.fovBoost * (1 - camT)

    renderCamera.updateProjectionMatrix()
}

function finishIntro() {
    intro.done = true
    setRevealComplete()
    updateCamera(scrollProgress)

    if (INTRO.oncePerSession) {
        try {
            sessionStorage.setItem(
                "daudIntroPlayed",
                "1"
            )
        } catch (e) {}
    }

    postToParent({ type: "daud3d:introDone" })
    console.log("Intro reveal finished")
}

/* =========================================================
   HDRI ENVIRONMENT
========================================================= */

const pmremGenerator =
    new THREE.PMREMGenerator(renderer)

pmremGenerator.compileEquirectangularShader()

const exrLoader =
    new EXRLoader()

exrLoader.load(
    "./studio_small_05_4k.exr",

    (exrTexture) => {
        console.log(
            "HDRI loaded successfully"
        )

        exrTexture.mapping =
            THREE.EquirectangularReflectionMapping

        const environmentMap =
            pmremGenerator.fromEquirectangular(
                exrTexture
            ).texture

        scene.environment =
            environmentMap

        /*
            We don't want the HDRI visible
            behind the mannequin.
        */

        scene.background = null

        exrTexture.dispose()

        pmremGenerator.dispose()

        markReady("hdri")
    },

    undefined,

    (error) => {
        console.error(
            "Failed to load studio HDRI:",
            error
        )

        // don't block the intro if the HDRI fails
        markReady("hdri")
    }
)

/* =========================================================
   CAMERA SYSTEM
   DO NOT CHANGE
========================================================= */

const cameraOrder = [
    "Camera_Hero",
    "Camera_Service",
    "Camera_About",
    "Camera_Project",
    "Camera_Testimonials",
    "Camera_FAQ",
    "Camera_Contact",
]

const renderCamera =
    new THREE.PerspectiveCamera(
        35,
        window.innerWidth /
            window.innerHeight,
        0.1,
        5000
    )

let cameraStates = []

let scrollProgress = 0

/* =========================================================
   LOAD GLTF
========================================================= */

const loader = new GLTFLoader()

loader.load(
    "./DaudHeroWithCameras_WebGL.gltf",

    (gltf) => {
        console.log(
            "GLTF loaded"
        )

        /* -------------------------------------------------
           ADD MODEL
        ------------------------------------------------- */

        scene.add(gltf.scene)

        /* -------------------------------------------------
           MATERIAL SETUP
        ------------------------------------------------- */

        gltf.scene.traverse(
            (object) => {
                if (!object.isMesh) {
                    return
                }

                const materials =
                    Array.isArray(
                        object.material
                    )
                        ? object.material
                        : [
                              object.material,
                          ]

                materials.forEach(
                    (material) => {
                        if (!material) {
                            return
                        }

                        /*
                            Completely remove
                            baked lightmap usage.
                        */

                        // socks: black, to match the tee and shorts
                        if (material.name === "Sports Socks") {
                            material.color.setRGB(0.012, 0.012, 0.012)
                        }

                        material.lightMap =
                            null

                        material.lightMapIntensity =
                            0

                        /*
                            Let the HDRI contribute
                            to the PBR material.
                        */

                        if (
                            "envMapIntensity" in
                            material
                        ) {
                            material.envMapIntensity =
                                0.8
                        }

                        /*
                            Make sure Three.js
                            recompiles the material.
                        */

                        material.needsUpdate =
                            true

                        /*
                            Intro reveal shader
                        */

                        applyRevealShader(
                            material
                        )
                    }
                )
            }
        )

        console.log(
            "Real-time WebGL lighting enabled"
        )

        /* =================================================
           CAMERA EXTRACTION
        ================================================= */

        cameraStates =
            cameraOrder
                .map(
                    (cameraName) => {
                        const camera =
                            gltf.cameras.find(
                                (cam) =>
                                    cam.name ===
                                    cameraName
                            )

                        if (!camera) {
                            console.error(
                                `Camera not found: ${cameraName}`
                            )

                            return null
                        }

                        const position =
                            new THREE.Vector3()

                        const quaternion =
                            new THREE.Quaternion()

                        camera.getWorldPosition(
                            position
                        )

                        camera.getWorldQuaternion(
                            quaternion
                        )

                        return {
                            name:
                                camera.name,

                            position,

                            quaternion,

                            fov:
                                camera.fov,

                            near:
                                camera.near,

                            far:
                                camera.far,
                        }
                    }
                )
                .filter(Boolean)

        console.log(
            "Camera states:",
            cameraStates
        )

        /* =================================================
           INITIAL CAMERA
        ================================================= */

        if (
            cameraStates.length >
            0
        ) {
            renderCamera.position.copy(
                cameraStates[0].position
            )

            renderCamera.quaternion.copy(
                cameraStates[0].quaternion
            )

            renderCamera.fov =
                cameraStates[0].fov

            renderCamera.near =
                cameraStates[0].near

            renderCamera.far =
                cameraStates[0].far

            renderCamera.updateProjectionMatrix()
        }

        /* =================================================
           INITIAL SCROLL
        ================================================= */

        updateCamera(
            scrollProgress
        )

        console.log(
            "Daud mannequin ready."
        )

        /* =================================================
           INTRO: model bounds for the scan + camera orbit
        ================================================= */

        gltf.scene.updateMatrixWorld(true)

        const bounds =
            new THREE.Box3().setFromObject(
                gltf.scene,
                true
            )

        bounds.getCenter(intro.focus)
        intro.minY = bounds.min.y
        intro.maxY = bounds.max.y

        /* =================================================
           HOVER: meshes to raycast + scale to the model
        ================================================= */

        gltf.scene.traverse((object) => {
            if (object.isMesh) hover.meshes.push(object)
        })
        setPaperScale(bounds.max.y - bounds.min.y)

        // where the intro burst starts, and how far it must
        // grow to cover the whole model
        intro.origin.set(
            intro.focus.x,
            THREE.MathUtils.lerp(bounds.min.y, bounds.max.y, INTRO.originHeight),
            intro.focus.z
        )
        intro.reach = 0
        for (let i = 0; i < 8; i++) {
            const corner = new THREE.Vector3(
                i & 1 ? bounds.max.x : bounds.min.x,
                i & 2 ? bounds.max.y : bounds.min.y,
                i & 4 ? bounds.max.z : bounds.min.z
            )
            intro.reach = Math.max(intro.reach, corner.distanceTo(intro.origin))
        }

        markReady("gltf")
    },

    undefined,

    (error) => {
        console.error(
            "Failed to load GLTF:",
            error
        )
    }
)

/* =========================================================
   PORTRAIT FIT  (phones)
   ---------------------------------------------------------
   The Blender cameras are framed for a wide screen, so on a
   tall phone screen only the middle of the shot shows. When
   the screen is narrower than PORTRAIT_FIT.aspect, the camera
   is pulled straight back (same lens, so no fish-eye) to show
   more of the model, and the model is centred left/right.
   Tune: PORTRAIT_FIT.aspect (every section after the hero)
         PORTRAIT_FIT.heroAspect (the hero only)
     higher = smaller model, more room around it
     lower  = bigger model, more gets cut off
   The hero eases into the normal fit as you scroll to the
   next section, so there's no jump.
   Debug in the URL: ?fit=0.8  ?herofit=0.8
========================================================= */

// phones: nudge particular shots after the fit
//   down: how far the model slides down (0.5 = a quarter of the screen)
//   zoom: how much bigger it gets (1.12 = 12%)
const PHONE_SHOT = {
    // FAQ: lower and a bit bigger, closer to the accordion
    Camera_Contact: { down: 0.26, zoom: 1.12 },
}

const PORTRAIT_FIT = {
    aspect: 0.62,
    heroAspect: 0.74, // hero on phones: further out than the rest
    center: 1.0, // 1 = model centred left/right on phones, 0 = as framed in Blender
}

{
    const q = new URLSearchParams(location.search)
    const f = parseFloat(q.get("fit"))
    if (!isNaN(f)) PORTRAIT_FIT.aspect = f
    const h = parseFloat(q.get("herofit"))
    if (!isNaN(h)) PORTRAIT_FIT.heroAspect = h
}

const _fwd = new THREE.Vector3()
const _toFocus = new THREE.Vector3()

// pull the camera back along its own view direction
// (shaped = camera progress, 0 at the hero → 1 at the next section)
function portraitDolly(shaped = 1) {
    const aspect = renderCamera.aspect
    const heroMix = 1 - Math.max(0, Math.min(1, shaped))
    const fit = THREE.MathUtils.lerp(
        PORTRAIT_FIT.aspect,
        PORTRAIT_FIT.heroAspect,
        heroMix
    )
    if (aspect >= fit) return
    if (!intro.focus) return
    const k = fit / aspect
    _fwd.set(0, 0, -1).applyQuaternion(renderCamera.quaternion)
    _toFocus.copy(intro.focus).sub(renderCamera.position)
    const dist = _toFocus.dot(_fwd)
    if (dist <= 0) return
    renderCamera.position.addScaledVector(_fwd, -dist * (k - 1))
    if (renderCamera.far < dist * k * 2) {
        renderCamera.far = dist * k * 2
    }
}

const _centerV = new THREE.Vector3()

// slide the shot sideways so the model sits in the middle
// of a tall screen (runs every frame, just before render)
function centerOnPortrait() {
    renderCamera.updateProjectionMatrix()
    if (renderCamera.aspect >= PORTRAIT_FIT.aspect) return
    if (!intro.focus || cameraStates.length === 0) return
    renderCamera.updateMatrixWorld()
    _centerV.copy(intro.focus).project(renderCamera)
    if (_centerV.z > 1) return // behind the camera
    const m = renderCamera.projectionMatrix.elements
    m[8] += _centerV.x * PORTRAIT_FIT.center
    for (const name in PHONE_SHOT) {
        const w = cameraWeight(name)
        if (w <= 0) continue
        const shot = PHONE_SHOT[name]
        const z = 1 + ((shot.zoom || 1) - 1) * w
        m[0] *= z
        m[5] *= z
        m[9] += (shot.down || 0) * w // + moves the picture down
    }
    renderCamera.projectionMatrixInverse
        .copy(renderCamera.projectionMatrix)
        .invert()
}

/* =========================================================
   TEXT CLEAR  (make room for text over the model)
   ---------------------------------------------------------
   A Framer section can ask the 3D to step out of the way of
   its text:  daud3d:clear {amount 0–1, layout "phone"|"desktop"}
   The "What the f*ck is DAUD?" section sends it while it's
   pinned. Everything is a lens shift, so the perspective
   doesn't change:
   - phone: the lines sit in the top of the screen, so the
     shot slides down and pulls back a touch. The How to join
     camera also slides left to bring the head into the shot.
   - desktop: the lines sit in the left half, so the shot
     slides right (the back view most, the end shot a little).
   Tune: TEXT_CLEAR below.
   Debug in the URL: ?clear=1 (phone) or ?clear=1&layout=desktop
========================================================= */

// shift:  how far the model slides down (0.5 = a quarter of the screen)
// shrink: how much smaller it gets (0.12 = 12%)
// pan:    per camera, how far the picture slides left (+) or right (−)
//         (1 = half the screen width)
const TEXT_CLEAR = {
    speed: 5, // how fast it eases in and out
    phone: {
        shift: 0.55,
        shrink: 0.12,
        pan: { Camera_Project: 1.1 },
    },
    desktop: {
        shift: 0.1,
        shrink: 0.1,
        pan: { Camera_About: -0.9, Camera_Project: -0.25 },
    },
}

// which cameras the shot is between right now (set by updateCamera)
const camBlend = { index: 0, nextIndex: 0, t: 0 }

function cameraWeight(name) {
    const i = cameraOrder.indexOf(name)
    if (i < 0) return 0
    let w = 0
    if (camBlend.index === i) w += 1 - camBlend.t
    if (camBlend.nextIndex === i) w += camBlend.t
    return Math.min(1, w)
}

const textClear = { target: 0, value: 0, layout: "phone" }

{
    const q = new URLSearchParams(location.search)
    const c = parseFloat(q.get("clear"))
    if (!isNaN(c)) textClear.target = textClear.value = c
    if (q.get("layout") === "desktop") textClear.layout = "desktop"
}

window.addEventListener("message", (event) => {
    const data = event.data
    if (
        data &&
        data.type === "daud3d:clear" &&
        typeof data.amount === "number"
    ) {
        textClear.target = Math.max(0, Math.min(1, data.amount))
        if (data.layout === "desktop" || data.layout === "phone") {
            textClear.layout = data.layout
        }
    }
})

// runs every frame, after centerOnPortrait()
function applyTextClear(dt) {
    textClear.value +=
        (textClear.target - textClear.value) *
        (1 - Math.exp(-TEXT_CLEAR.speed * dt))
    const a = smootherstep(textClear.value)
    if (a < 0.0005) return
    const L = TEXT_CLEAR[textClear.layout] || TEXT_CLEAR.phone
    const m = renderCamera.projectionMatrix.elements
    const s = 1 - L.shrink * a
    m[0] *= s
    m[5] *= s
    m[9] += L.shift * a // + moves the picture down
    let pan = 0
    for (const name in L.pan) {
        pan += L.pan[name] * cameraWeight(name)
    }
    m[8] += pan * a // + moves the picture left
    renderCamera.projectionMatrixInverse.copy(renderCamera.projectionMatrix).invert()
}

/* =========================================================
   CAMERA FLOW  (scroll → camera, smooth + magnetic)
   ---------------------------------------------------------
   Framer sends progress: 0 = top of Hero, 1 = top of Tagline …
   (one whole number per section, see SendScrollProgress).

   1. MAGNET   near each whole number the camera stays parked
               on that section's Blender camera, and only
               travels in the middle of the scroll between two
               sections. Eased in and out, so it settles.
   2. GLIDE    the camera chases the scroll with a little lag,
               so it keeps gliding after you stop scrolling.
   3. ORBIT    between two cameras it swings around the model
               (keeping its distance) instead of cutting
               straight through it.

   Tuning: CAMERA_FLOW below.
========================================================= */

const CAMERA_FLOW = {
    hold: 0.2, // 0 → 0.45: share of each section's scroll where the camera stays parked (each end)
    follow: 4.5, // how fast the camera catches up with the scroll (lower = floatier)
    orbit: true, // swing around the model between cameras
}

let smoothProgress = 0

function smootherstep(x) {
    x = Math.max(0, Math.min(1, x))
    return x * x * x * (x * (x * 6 - 15) + 10)
}

// scroll progress → camera progress with a parked zone at each section
function magnet(progress) {
    const i = Math.floor(progress)
    const f = progress - i
    const h = CAMERA_FLOW.hold
    return i + smootherstep((f - h) / (1 - 2 * h))
}

const _offA = new THREE.Vector3()
const _offB = new THREE.Vector3()
const _sphA = new THREE.Spherical()
const _sphB = new THREE.Spherical()

function orbitLerp(a, b, t, out) {
    _offA.copy(a).sub(intro.focus)
    _offB.copy(b).sub(intro.focus)
    _sphA.setFromVector3(_offA)
    _sphB.setFromVector3(_offB)

    let dTheta = _sphB.theta - _sphA.theta
    if (dTheta > Math.PI) dTheta -= Math.PI * 2
    if (dTheta < -Math.PI) dTheta += Math.PI * 2

    _sphA.radius = THREE.MathUtils.lerp(_sphA.radius, _sphB.radius, t)
    _sphA.phi = THREE.MathUtils.lerp(_sphA.phi, _sphB.phi, t)
    _sphA.theta = _sphA.theta + dTheta * t

    return out.setFromSpherical(_sphA).add(intro.focus)
}

function updateCamera(progress) {
    if (cameraStates.length === 0) {
        return
    }

    const maxProgress = cameraStates.length - 1

    const shaped = magnet(
        Math.max(0, Math.min(progress, maxProgress))
    )

    const index = Math.min(Math.floor(shaped), maxProgress)
    const nextIndex = Math.min(index + 1, maxProgress)
    const t = shaped - index

    const current = cameraStates[index]
    const next = cameraStates[nextIndex]
    camBlend.index = index
    camBlend.nextIndex = nextIndex
    camBlend.t = t

    /* ---------- position ---------- */

    if (CAMERA_FLOW.orbit && intro.ready.gltf) {
        orbitLerp(current.position, next.position, t, renderCamera.position)
    } else {
        renderCamera.position.lerpVectors(current.position, next.position, t)
    }

    /* ---------- rotation ---------- */

    renderCamera.quaternion.slerpQuaternions(
        current.quaternion,
        next.quaternion,
        t
    )

    /* ---------- lens ---------- */

    renderCamera.fov = THREE.MathUtils.lerp(current.fov, next.fov, t)
    renderCamera.near = THREE.MathUtils.lerp(current.near, next.near, t)
    renderCamera.far = THREE.MathUtils.lerp(current.far, next.far, t)

    // phones: step back instead of cropping
    portraitDolly(shaped)

    renderCamera.updateProjectionMatrix()
}

/* =========================================================
   FRAMER → THREE.JS SCROLL BRIDGE
========================================================= */

window.addEventListener(
    "message",
    (event) => {
        if (!event.data) {
            return
        }

        if (
            event.data.type !==
            "scroll"
        ) {
            return
        }

        if (
            typeof event.data.progress !==
            "number"
        ) {
            return
        }

        scrollProgress =
            Math.max(
                0,
                Math.min(
                    event.data.progress,
                    cameraStates.length >
                        0
                        ? cameraStates.length -
                              1
                        : 6
                )
            )

        // before the intro is done, jump straight there
        if (!intro.done) {
            smoothProgress = scrollProgress
        }
    }
)

/* =========================================================
   RESIZE
========================================================= */

function handleResize() {
    const width =
        window.innerWidth

    const height =
        window.innerHeight

    renderer.setSize(
        width,
        height
    )

    renderer.setPixelRatio(
        Math.min(
            window.devicePixelRatio,
            MAX_DPR
        )
    )

    renderCamera.aspect =
        width / height

    renderCamera.updateProjectionMatrix()

    resizeLiquid()

    // re-fit for the new screen shape
    updateCamera(smoothProgress)
}

window.addEventListener(
    "resize",
    handleResize
)

/* =========================================================
   RENDER LOOP
========================================================= */

let lastFrameTime = performance.now()

// Stop drawing while the tab is hidden; pick up again when it comes back
let running = false

function startLoop() {
    if (running || document.hidden) return
    running = true
    lastFrameTime = performance.now()
    requestAnimationFrame(animate)
}

document.addEventListener("visibilitychange", () => {
    if (!document.hidden) startLoop()
})

function animate() {
    if (document.hidden) {
        running = false
        return
    }

    requestAnimationFrame(
        animate
    )

    const now = performance.now()
    const dt = Math.min(0.1, (now - lastFrameTime) / 1000)
    lastFrameTime = now

    /* ---------- camera glide ---------- */

    if (intro.done && cameraStates.length > 0) {
        const gap = scrollProgress - smoothProgress

        if (Math.abs(gap) > 0.00005) {
            smoothProgress +=
                gap * (1 - Math.exp(-CAMERA_FLOW.follow * dt))
            updateCamera(smoothProgress)
        }
    }

    /* ---------- intro reveal ---------- */

    if (!intro.done && cameraStates.length > 0) {
        // start from wherever scroll wants the camera
        smoothProgress = scrollProgress
        updateCamera(scrollProgress)

        if (introDebugT !== null) {
            applyIntro(introDebugT)
        } else if (intro.started && !intro.done) {
            const t =
                (performance.now() -
                    intro.startTime) /
                (INTRO.duration * 1000)

            if (t >= 1) {
                finishIntro()
            } else {
                applyIntro(t)
            }
        } else {
            // still loading: keep everything hidden
            applyIntro(0)
        }
    }

    centerOnPortrait()
    applyTextClear(dt)

    /* ---------- hover tear + liquid ---------- */
    hover.dt = dt
    updateHover()

    renderFrame(dt)
}

running = true
animate()
