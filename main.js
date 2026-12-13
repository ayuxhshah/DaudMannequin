import * as THREE from "three"
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js"
import { EXRLoader } from "three/addons/loaders/EXRLoader.js"
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js"

/* =========================================================
   BASIC SETUP
========================================================= */

const canvas = document.getElementById("heroCanvas")

const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: true,
    antialias: true,
})

renderer.setPixelRatio(
    Math.min(window.devicePixelRatio, 2)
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
   1. Camera starts wide + orbited, pushes into Camera_Hero
   2. A glowing pink wire grid climbs the body bottom → top,
      filled with a soft pink haze
   3. A band of pink pixel blocks sweeps up over the
      wireframe and reveals the real material behind it

   Tuning: change values in INTRO below.
   Debug in the URL:
     ?intro=0.4   freeze the intro at 40% (0 → 1)
     ?intro=off   skip the intro
========================================================= */

const INTRO = {
    duration: 3.4, // seconds, whole intro

    // timing windows, as fractions of duration (0 → 1)
    wireScan: [0.0, 0.62], // pink wire grid climbs up
    solidScan: [0.24, 0.98], // pink pixel blocks + material follow

    // camera start pose, relative to Camera_Hero
    pullBack: 1.9, // distance multiplier
    orbitDeg: -38, // swing around the model (degrees)
    rise: 35, // extra height at start (scene units)
    fovBoost: 6, // extra FOV at start (degrees)

    // look
    wireColor: "#ff2e93", // grid lines
    fillColor: "#ff9fd2", // haze inside the wireframe
    fillOpacity: 0.28, // haze strength (0 = lines only)
    rimGlow: 0.7, // extra glow on the silhouette edges
    gridSize: 3.2, // wire grid cell size (scene units)
    wireFade: 26, // how softly the wires fade in at the top
    edgeNoise: 9, // how wavy the wire front is (0 = flat)

    // pink pixel blocks that reveal the material
    blockColor: "#ff2e93",
    blockSize: 4.5, // size of each pixel block (scene units)
    blockBand: 16, // height of the band of blocks
    blockJitter: 18, // how ragged the block front is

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
   Shared uniforms for the reveal shader
--------------------------------------------------------- */

function toOutputColor(hex) {
    // gl_FragColor is written after tone mapping / sRGB,
    // so feed raw sRGB values to match the hex exactly
    return new THREE.Color(hex)
        .convertLinearToSRGB()
}

const revealUniforms = {
    uWireHeight: { value: -1e6 }, // world Y of the wire front
    uSolidHeight: { value: -1e6 }, // world Y of the material front
    uGrid: { value: INTRO.gridSize },
    uWireFade: { value: INTRO.wireFade },
    uBlock: { value: INTRO.blockSize },
    uBand: { value: INTRO.blockBand },
    uJitter: { value: INTRO.blockJitter },
    uEdgeNoise: { value: INTRO.edgeNoise },
    uFillOpacity: { value: INTRO.fillOpacity },
    uRimGlow: { value: INTRO.rimGlow },
    uWireColor: { value: toOutputColor(INTRO.wireColor) },
    uFillColor: { value: toOutputColor(INTRO.fillColor) },
    uBlockColor: { value: toOutputColor(INTRO.blockColor) },
}

function setRevealComplete() {
    revealUniforms.uWireHeight.value = 1e6
    revealUniforms.uSolidHeight.value = 1e6
}

if (introSkip) {
    setRevealComplete()
}

/* =========================================================
   HOVER: MIXED-MEDIA TEAR  (after the intro)
   ---------------------------------------------------------
   Wherever the cursor touches the mannequin, its surface
   tears open into layered paper: a pink rim, a charcoal /
   white finish-line checker, a charcoal band, and a pink
   halftone in the middle. Each spot holds while the cursor
   stays, then heals back to the real material.

   The canvas sits behind Framer and ignores the mouse, so
   Framer forwards the pointer:
     Framer → 3D:  daud3d:pointer {x, y}  (0–1 inside the embed)
                   daud3d:pointerleave
   Opened directly (not in an iframe) it listens to the mouse
   itself.

   Sizes are in "prototype units" (the mannequin is ~3.3 tall)
   and get scaled to the real model when it loads.
   Debug in the URL:  ?hover=off
========================================================= */

const HOVER = {
    enabled:
        new URLSearchParams(location.search).get("hover") !== "off",

    radius: 0.42, // brush size
    grow: 0.35, // seconds to tear open
    hold: 0.6, // seconds it stays open after the cursor leaves the spot
    heal: 0.9, // seconds to heal back
    spacing: 0.1, // distance between brush stamps along a stroke
    keep: false, // true = never heals (paint mode)

    leadWidth: 0.06, // pink rim
    checkerWidth: 0.09, // finish-line checker band
    trailWidth: 0.05, // charcoal band
    edgeRoughness: 0.09,
    tearFrequency: 5,
    checkerSize: 14, // CSS pixels, flat on screen like a collage
    core: "halftone", // centre layer: halftone | lanes | pink | white
    shading: 0.55, // how much light shows on the paper (0 = flat)
    shadow: 0.35, // shadow each paper layer casts on the one below

    pink: "#F3AFD0",
    charcoal: "#303030",
    white: "#FFFFFF",

    modelHeight: 3.3, // height of the prototype figure, for scaling
}

const HOVER_MAX = 24 // stamps alive at once (shader array size)

const hoverPoints = []
for (let i = 0; i < HOVER_MAX; i++) {
    hoverPoints.push(new THREE.Vector4(0, 0, 0, -1e6))
}

const hoverUniforms = {
    uHovPts: { value: hoverPoints },
    uHovOn: { value: 0 },
    uHovW1: { value: 0 },
    uHovW2: { value: 0 },
    uHovW3: { value: 0 },
    uHovAmp: { value: 0 },
    uHovFreq: { value: 1 },
    uHovShadowW: { value: 0 },
    uHovCheck: { value: HOVER.checkerSize },
    uHovCore: {
        value: ["halftone", "lanes", "pink", "white"].indexOf(HOVER.core),
    },
    uHovLit: { value: HOVER.shading },
    uHovShadow: { value: HOVER.shadow },
    uHovDpr: { value: 1 },
    uHovPink: { value: toOutputColor(HOVER.pink) },
    uHovChar: { value: toOutputColor(HOVER.charcoal) },
    uHovWhite: { value: toOutputColor(HOVER.white) },
}

// set once the model is loaded, from its real height
function setHoverScale(modelHeight) {
    const k = modelHeight / HOVER.modelHeight
    hover.scale = k
    hoverUniforms.uHovW1.value = HOVER.leadWidth * k
    hoverUniforms.uHovW2.value = HOVER.checkerWidth * k
    hoverUniforms.uHovW3.value = HOVER.trailWidth * k
    hoverUniforms.uHovAmp.value = HOVER.edgeRoughness * k
    hoverUniforms.uHovFreq.value = HOVER.tearFrequency / k
    hoverUniforms.uHovShadowW.value = 0.035 * k
}

const HOVER_FRAG_HEAD = `
    uniform vec4 uHovPts[ ${HOVER_MAX} ];
    uniform float uHovOn, uHovW1, uHovW2, uHovW3, uHovAmp, uHovFreq, uHovShadowW;
    uniform float uHovCheck, uHovCore, uHovLit, uHovShadow, uHovDpr;
    uniform vec3 uHovPink, uHovChar, uHovWhite;

    float hovFbm( vec3 p ) {
        float v = 0.0, a = 0.5;
        for ( int i = 0; i < 4; i++ ) { v += a * revealNoise( p ); p = p * 2.07 + 11.3; a *= 0.5; }
        return v;
    }
    // ragged paper edge, different for each layer (k)
    float hovEdge( float k ) {
        vec3 p = vRevealWorld * uHovFreq;
        return ( hovFbm( p + k * 5.37 ) - 0.5 ) * 2.0 * uHovAmp
             + ( revealNoise( p * 7.0 + k * 2.1 ) - 0.5 ) * 0.35 * uHovAmp;
    }
`

// runs at the very end, after tone mapping + sRGB, so the
// colours land exactly on the brand hex values
const HOVER_FRAG_BODY = `
    if ( uHovOn > 0.5 ) {
        float hf = -1e6;
        for ( int i = 0; i < ${HOVER_MAX}; i++ ) {
            vec4 q = uHovPts[ i ];
            hf = max( hf, q.w - distance( vRevealWorld, q.xyz ) );
        }
        if ( hf > -( uHovW1 + uHovW2 + uHovW3 + uHovAmp * 2.0 + uHovShadowW ) ) {
            float e0 = hf + hovEdge( 1.0 );
            float e1 = hf + hovEdge( 2.0 ) - uHovW1;
            float e2 = hf + hovEdge( 3.0 ) - uHovW1 - uHovW2;
            float e3 = hf + hovEdge( 4.0 ) - uHovW1 - uHovW2 - uHovW3;

            vec2 sp = gl_FragCoord.xy / uHovDpr;
            vec2 cc = floor( sp / uHovCheck );
            vec3 chk = mod( cc.x + cc.y, 2.0 ) < 1.0 ? uHovChar : uHovWhite;

            vec3 core;
            if ( uHovCore < 0.5 ) {
                vec2 g = mod( sp, 9.0 ) - 4.5;
                core = length( g ) < 3.0 ? uHovPink : uHovChar;
            } else if ( uHovCore < 1.5 ) {
                core = mod( vRevealWorld.y * 28.0 / ( uHovW1 / 0.06 ), 2.0 ) < 0.35 ? uHovWhite : uHovPink;
            } else if ( uHovCore < 2.5 ) {
                core = uHovPink;
            } else {
                core = uHovWhite;
            }

            vec3 pc = vec3( 0.0 );
            float top = -1.0;
            if ( e0 > 0.0 ) { pc = uHovPink; top = 0.0; }
            if ( e1 > 0.0 ) { pc = chk; top = 1.0; }
            if ( e2 > 0.0 ) { pc = uHovChar; top = 2.0; }
            if ( e3 > 0.0 ) { pc = core; top = 3.0; }

            float hs = 0.0;
            if ( top < 0.0 ) hs = max( hs, 1.0 - smoothstep( 0.0, uHovShadowW, -e0 ) );
            if ( top < 1.0 ) hs = max( hs, 1.0 - smoothstep( 0.0, uHovShadowW, -e1 ) );
            if ( top < 2.0 ) hs = max( hs, 1.0 - smoothstep( 0.0, uHovShadowW, -e2 ) );
            if ( top < 3.0 ) hs = max( hs, 1.0 - smoothstep( 0.0, uHovShadowW, -e3 ) );

            if ( top >= 0.0 ) {
                float l = 0.55 + 0.6 * max( dot( normal, normalize( vec3( 0.4, 0.6, 0.8 ) ) ), 0.0 );
                gl_FragColor = vec4( pc * mix( 1.0, l, uHovLit ), 1.0 );
            }
            gl_FragColor.rgb *= 1.0 - uHovShadow * hs;
        }
    }
`

const hover = {
    scale: 1,
    meshes: [],
    stamps: [],
    pointer: null, // latest pointer in NDC, or null when away
    pointerDirty: false,
    raycaster: new THREE.Raycaster(),
    ndc: new THREE.Vector2(),
}

function setHoverPointer(x01, y01) {
    if (!HOVER.enabled) return
    hover.pointer = { x: x01 * 2 - 1, y: -(y01 * 2 - 1) }
    hover.pointerDirty = true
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
    window.addEventListener("pointermove", (e) =>
        setHoverPointer(
            e.clientX / window.innerWidth,
            e.clientY / window.innerHeight
        )
    )
    window.addEventListener("pointerdown", (e) =>
        setHoverPointer(
            e.clientX / window.innerWidth,
            e.clientY / window.innerHeight
        )
    )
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
    if (!HOVER.enabled || !intro.done || hover.meshes.length === 0) {
        hoverUniforms.uHovOn.value = 0
        return
    }

    const now = performance.now() / 1000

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
        if (hit) addHoverStamp(hit.point, now)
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

    hoverUniforms.uHovOn.value = hover.stamps.length > 0 ? 1 : 0
    hoverUniforms.uHovDpr.value = renderer.getPixelRatio()
}

function applyRevealShader(material) {
    material.onBeforeCompile = (shader) => {
        Object.assign(
            shader.uniforms,
            revealUniforms,
            hoverUniforms
        )

        shader.vertexShader =
            "varying vec3 vRevealWorld;\n" +
            shader.vertexShader.replace(
                "#include <project_vertex>",
                `#include <project_vertex>
                vRevealWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;`
            )

        shader.fragmentShader =
            `varying vec3 vRevealWorld;
            uniform float uWireHeight;
            uniform float uSolidHeight;
            uniform float uGrid;
            uniform float uWireFade;
            uniform float uBlock;
            uniform float uBand;
            uniform float uJitter;
            uniform float uEdgeNoise;
            uniform float uFillOpacity;
            uniform float uRimGlow;
            uniform vec3 uWireColor;
            uniform vec3 uFillColor;
            uniform vec3 uBlockColor;

            float revealHash( vec3 p ) {
                p = fract( p * 0.3183099 + 0.1 );
                p *= 17.0;
                return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) );
            }

            // smooth value noise, keeps the fronts wavy, not blocky
            float revealNoise( vec3 p ) {
                vec3 i = floor( p );
                vec3 f = fract( p );
                f = f * f * ( 3.0 - 2.0 * f );
                return mix(
                    mix( mix( revealHash( i ), revealHash( i + vec3( 1, 0, 0 ) ), f.x ),
                         mix( revealHash( i + vec3( 0, 1, 0 ) ), revealHash( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
                    mix( mix( revealHash( i + vec3( 0, 0, 1 ) ), revealHash( i + vec3( 1, 0, 1 ) ), f.x ),
                         mix( revealHash( i + vec3( 0, 1, 1 ) ), revealHash( i + vec3( 1, 1, 1 ) ), f.x ), f.y ),
                    f.z );
            }
            ` +
            HOVER_FRAG_HEAD +
            shader.fragmentShader
                .replace(
                    "void main() {",
                    `void main() {
                    float rWave = ( revealNoise( vRevealWorld * 0.06 ) - 0.5 ) * uEdgeNoise;
                    // > 0 means this point is below the front
                    float rWire = uWireHeight - vRevealWorld.y + rWave;

                    // material front moves in pixel blocks, each block
                    // with its own random offset for a ragged edge
                    vec3 rCell = floor( vRevealWorld / uBlock );
                    float rRand = revealHash( rCell );
                    float rSolid = uSolidHeight
                        - ( rCell.y + 0.5 ) * uBlock
                        + ( rRand - 0.5 ) * uJitter;

                    if ( rSolid < 0.0 ) {
                        // ---- not solid yet: pink wireframe + haze ----
                        float rWireVis = smoothstep( 0.0, uWireFade, rWire );
                        if ( rWireVis < 0.003 ) discard;

                        // grid that wraps the surface (triplanar, world space)
                        vec3 rG = vRevealWorld / uGrid;
                        vec3 rD = abs( fract( rG - 0.5 ) - 0.5 ) / max( fwidth( rG ), vec3( 1e-4 ) );
                        vec3 rN = abs( inverseTransformDirection( normalize( vNormal ), viewMatrix ) );
                        rN = pow( rN, vec3( 4.0 ) );
                        rN /= ( rN.x + rN.y + rN.z );
                        float rLine =
                            ( 1.0 - clamp( min( rD.y, rD.z ) - 0.2, 0.0, 1.0 ) ) * rN.x +
                            ( 1.0 - clamp( min( rD.x, rD.z ) - 0.2, 0.0, 1.0 ) ) * rN.y +
                            ( 1.0 - clamp( min( rD.x, rD.y ) - 0.2, 0.0, 1.0 ) ) * rN.z;

                        // glow on the silhouette edges, like a hologram
                        float rFacing = abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) );
                        float rRim = pow( 1.0 - rFacing, 2.0 ) * uRimGlow;

                        float rFillA = uFillOpacity + rRim;
                        vec3 rCol = mix( uFillColor, uWireColor, rLine );
                        float rA = max( rLine, rFillA );

                        rA = clamp( rA * rWireVis, 0.0, 1.0 );
                        // premultiplied, canvas is transparent
                        gl_FragColor = vec4( rCol * rA, rA );
                        return;
                    }

                    if ( rSolid < uBand ) {
                        // ---- the pink pixel blocks ----
                        float rFlick = 0.82 + 0.36 * rRand;
                        gl_FragColor = vec4( min( uBlockColor * rFlick, vec3( 1.0 ) ), 1.0 );
                        return;
                    }
                    `
                )
                .replace(
                    "#include <dithering_fragment>",
                    HOVER_FRAG_BODY +
                        "\n#include <dithering_fragment>"
                )
    }

    material.customProgramCacheKey =
        () => "daud-reveal-hover"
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
    /* ------------- reveal shader ------------- */

    const wireT = easeInOutSine(
        windowT(t, INTRO.wireScan)
    )

    const solidT = easeInOutSine(
        windowT(t, INTRO.solidScan)
    )

    const pad =
        INTRO.edgeNoise +
        INTRO.blockJitter * 0.5 +
        INTRO.blockBand +
        INTRO.blockSize

    // wire front travels further so the grid is fully
    // faded in at the top before the material catches up
    revealUniforms.uWireHeight.value =
        THREE.MathUtils.lerp(
            intro.minY - pad,
            intro.maxY + pad + INTRO.wireFade,
            wireT
        )

    revealUniforms.uSolidHeight.value =
        THREE.MathUtils.lerp(
            intro.minY - pad,
            intro.maxY + pad,
            solidT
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
        setHoverScale(bounds.max.y - bounds.min.y)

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
   Tune: PORTRAIT_FIT.aspect
     higher = smaller model, more room around it
     lower  = bigger model, more gets cut off
   Debug in the URL: ?fit=0.8
========================================================= */

const PORTRAIT_FIT = {
    aspect: 0.62,
    center: 1.0, // 1 = model centred left/right on phones, 0 = as framed in Blender
}

{
    const f = parseFloat(
        new URLSearchParams(location.search).get("fit")
    )
    if (!isNaN(f)) PORTRAIT_FIT.aspect = f
}

const _fwd = new THREE.Vector3()
const _toFocus = new THREE.Vector3()

// pull the camera back along its own view direction
function portraitDolly() {
    const aspect = renderCamera.aspect
    if (aspect >= PORTRAIT_FIT.aspect) return
    if (!intro.focus) return
    const k = PORTRAIT_FIT.aspect / aspect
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
    renderCamera.projectionMatrix.elements[8] +=
        _centerV.x * PORTRAIT_FIT.center
    renderCamera.projectionMatrixInverse
        .copy(renderCamera.projectionMatrix)
        .invert()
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
    portraitDolly()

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
            2
        )
    )

    renderCamera.aspect =
        width / height

    renderCamera.updateProjectionMatrix()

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

function animate() {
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

    /* ---------- hover tear ---------- */
    updateHover()

    renderer.render(
        scene,
        renderCamera
    )
}

animate()
