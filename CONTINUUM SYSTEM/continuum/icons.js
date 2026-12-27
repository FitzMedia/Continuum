"use strict";
/*
 * Interface icons. Line icons from Tabler Icons (MIT, see THIRD_PARTY_NOTICES.md),
 * plus studio pictures drawn for Continuum.
 *
 * Buttons used text symbols, which look different on every computer. This swaps
 * the symbol inside each button for a drawn icon and leaves the button itself
 * (id, label, handler) alone.
 */
(function (global) {
  const doc = global.document;
  const PATHS = {
    "eye": "<path d=\"M10 12a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\"/><path d=\"M21 12c-2.4 4 -5.4 6 -9 6c-3.6 0 -6.6 -2 -9 -6c2.4 -4 5.4 -6 9 -6c3.6 0 6.6 2 9 6\"/>",
    "eye-off": "<path d=\"M10.585 10.587a2 2 0 0 0 2.829 2.828\"/><path d=\"M16.681 16.673a8.717 8.717 0 0 1 -4.681 1.327c-3.6 0 -6.6 -2 -9 -6c1.272 -2.12 2.712 -3.678 4.32 -4.674m2.86 -1.146a9.055 9.055 0 0 1 1.82 -.18c3.6 0 6.6 2 9 6c-.666 1.11 -1.379 2.067 -2.138 2.87\"/><path d=\"M3 3l18 18\"/>",
    "lock": "<path d=\"M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2v-6\"/><path d=\"M11 16a1 1 0 1 0 2 0a1 1 0 0 0 -2 0\"/><path d=\"M8 11v-4a4 4 0 1 1 8 0v4\"/>",
    "lock-open": "<path d=\"M5 13a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v6a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -6\"/><path d=\"M11 16a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M8 11v-5a4 4 0 0 1 8 0\"/>",
    "search": "<path d=\"M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0\"/><path d=\"M21 21l-6 -6\"/>",
    "copy": "<path d=\"M7 9.667a2.667 2.667 0 0 1 2.667 -2.667h8.666a2.667 2.667 0 0 1 2.667 2.667v8.666a2.667 2.667 0 0 1 -2.667 2.667h-8.666a2.667 2.667 0 0 1 -2.667 -2.667l0 -8.666\"/><path d=\"M4.012 16.737a2.005 2.005 0 0 1 -1.012 -1.737v-10c0 -1.1 .9 -2 2 -2h10c.75 0 1.158 .385 1.5 1\"/>",
    "device-floppy": "<path d=\"M6 4h10l4 4v10a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2\"/><path d=\"M10 14a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M14 4l0 4l-6 0l0 -4\"/>",
    "printer": "<path d=\"M17 17h2a2 2 0 0 0 2 -2v-4a2 2 0 0 0 -2 -2h-14a2 2 0 0 0 -2 2v4a2 2 0 0 0 2 2h2\"/><path d=\"M17 9v-4a2 2 0 0 0 -2 -2h-6a2 2 0 0 0 -2 2v4\"/><path d=\"M7 15a2 2 0 0 1 2 -2h6a2 2 0 0 1 2 2v4a2 2 0 0 1 -2 2h-6a2 2 0 0 1 -2 -2l0 -4\"/>",
    "clipboard": "<path d=\"M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2\"/><path d=\"M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2\"/>",
    "focus-2": "<path d=\"M11.5 12a.5 .5 0 1 0 1 0a.5 .5 0 1 0 -1 0\" fill=\"currentColor\"/><path d=\"M5 12a7 7 0 1 0 14 0a7 7 0 1 0 -14 0\"/><path d=\"M12 3l0 2\"/><path d=\"M3 12l2 0\"/><path d=\"M12 19l0 2\"/><path d=\"M19 12l2 0\"/>",
    "grid-lines": "<path d=\"M4 4h16v16h-16zM4 9.300h16M4 14.700h16M9.300 4v16M14.700 4v16\"/>",
    "pointer": "<path d=\"M7.904 17.563a1.2 1.2 0 0 0 2.228 .308l2.09 -3.093l4.907 4.907a1.067 1.067 0 0 0 1.509 0l1.047 -1.047a1.067 1.067 0 0 0 0 -1.509l-4.907 -4.907l3.113 -2.09a1.2 1.2 0 0 0 -.309 -2.228l-13.582 -3.904l3.904 13.563\"/>",
    "plus": "<path d=\"M12 5l0 14\"/><path d=\"M5 12l14 0\"/>",
    "arrows-move": "<path d=\"M18 9l3 3l-3 3\"/><path d=\"M15 12h6\"/><path d=\"M6 9l-3 3l3 3\"/><path d=\"M3 12h6\"/><path d=\"M9 18l3 3l3 -3\"/><path d=\"M12 15v6\"/><path d=\"M15 6l-3 -3l-3 3\"/><path d=\"M12 3v6\"/>",
    "rotate": "<path d=\"M19.95 11a8 8 0 1 0 -.5 4m.5 5v-5h-5\"/>",
    "resize": "<path d=\"M4 11v8a1 1 0 0 0 1 1h8m-9 -14v-1a1 1 0 0 1 1 -1h1m5 0h2m5 0h1a1 1 0 0 1 1 1v1m0 5v2m0 5v1a1 1 0 0 1 -1 1h-1\"/><path d=\"M4 12h7a1 1 0 0 1 1 1v7\"/>",
    "ruler-measure": "<path d=\"M19.875 12c.621 0 1.125 .512 1.125 1.143v5.714c0 .631 -.504 1.143 -1.125 1.143h-15.875a1 1 0 0 1 -1 -1v-5.857c0 -.631 .504 -1.143 1.125 -1.143h15.75\"/><path d=\"M9 12v2\"/><path d=\"M6 12v3\"/><path d=\"M12 12v3\"/><path d=\"M18 12v3\"/><path d=\"M15 12v2\"/><path d=\"M3 3v4\"/><path d=\"M3 5h18\"/><path d=\"M21 3v4\"/>",
    "pencil": "<path d=\"M4 20h4l10.5 -10.5a2.828 2.828 0 1 0 -4 -4l-10.5 10.5v4\"/><path d=\"M13.5 6.5l4 4\"/>",
    "cube": "<path d=\"M21 16.008v-8.018a1.98 1.98 0 0 0 -1 -1.717l-7 -4.008a2.016 2.016 0 0 0 -2 0l-7 4.008c-.619 .355 -1 1.01 -1 1.718v8.018c0 .709 .381 1.363 1 1.717l7 4.008a2.016 2.016 0 0 0 2 0l7 -4.008c.619 -.355 1 -1.01 1 -1.718\"/><path d=\"M12 22v-10\"/><path d=\"M12 12l8.73 -5.04\"/><path d=\"M3.27 6.96l8.73 5.04\"/>",
    "circle-dot": "<path d=\"M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\"/>",
    "grid-dots": "<path d=\"M4 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M11 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M18 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M4 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M11 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M18 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/>",
    "magnet": "<path d=\"M4 13v-8a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v8a2 2 0 0 0 6 0v-8a2 2 0 0 1 2 -2h1a2 2 0 0 1 2 2v8a8 8 0 0 1 -16 0\"/><path d=\"M4 8l5 0\"/><path d=\"M15 8l4 0\"/>",
    "maximize": "<path d=\"M4 8v-2a2 2 0 0 1 2 -2h2\"/><path d=\"M4 16v2a2 2 0 0 0 2 2h2\"/><path d=\"M16 4h2a2 2 0 0 1 2 2v2\"/><path d=\"M16 20h2a2 2 0 0 0 2 -2v-2\"/>",
    "marquee-2": "<path d=\"M4 6v-1a1 1 0 0 1 1 -1h1m5 0h2m5 0h1a1 1 0 0 1 1 1v1m0 5v2m0 5v1a1 1 0 0 1 -1 1h-1m-5 0h-2m-5 0h-1a1 1 0 0 1 -1 -1v-1m0 -5v-2\"/>",
    "lasso": "<path d=\"M4.028 13.252c-.657 -.972 -1.028 -2.078 -1.028 -3.252c0 -3.866 4.03 -7 9 -7s9 3.134 9 7s-4.03 7 -9 7c-1.913 0 -3.686 -.464 -5.144 -1.255\"/><path d=\"M3 15a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M5 17c0 1.42 .316 2.805 1 4\"/>",
    "crop": "<path d=\"M8 5v10a1 1 0 0 0 1 1h10\"/><path d=\"M5 8h10a1 1 0 0 1 1 1v10\"/>",
    "color-picker": "<path d=\"M11 7l6 6\"/><path d=\"M4 16l11.7 -11.7a1 1 0 0 1 1.4 0l2.6 2.6a1 1 0 0 1 0 1.4l-11.7 11.7h-4v-4\"/>",
    "brush": "<path d=\"M3 21v-4a4 4 0 1 1 4 4h-4\"/><path d=\"M21 3a16 16 0 0 0 -12.8 10.2\"/><path d=\"M21 3a16 16 0 0 1 -10.2 12.8\"/><path d=\"M10.6 9a9 9 0 0 1 4.4 4.4\"/>",
    "eraser": "<path d=\"M19 20h-10.5l-4.21 -4.3a1 1 0 0 1 0 -1.41l10 -10a1 1 0 0 1 1.41 0l5 5a1 1 0 0 1 0 1.41l-9.2 9.3\"/><path d=\"M18 13.3l-6.3 -6.3\"/>",
    "wand": "<path d=\"M6 21l15 -15l-3 -3l-15 15l3 3\"/><path d=\"M15 6l3 3\"/><path d=\"M9 3a2 2 0 0 0 2 2a2 2 0 0 0 -2 2a2 2 0 0 0 -2 -2a2 2 0 0 0 2 -2\"/><path d=\"M19 13a2 2 0 0 0 2 2a2 2 0 0 0 -2 2a2 2 0 0 0 -2 -2a2 2 0 0 0 2 -2\"/>",
    "gradienter": "<path d=\"M3.227 14c.917 4 4.497 7 8.773 7c4.277 0 7.858 -3 8.773 -7\"/><path d=\"M20.78 10a9 9 0 0 0 -8.78 -7a8.985 8.985 0 0 0 -8.782 7\"/><path d=\"M10 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/>",
    "bucket-droplet": "<path d=\"M5 16l1.465 1.638a2 2 0 1 1 -3.015 .099l1.55 -1.737\"/><path d=\"M13.737 9.737c2.299 -2.3 3.23 -5.095 2.081 -6.245c-1.15 -1.15 -3.945 -.217 -6.244 2.082c-2.3 2.299 -3.231 5.095 -2.082 6.244c1.15 1.15 3.946 .218 6.245 -2.081\"/><path d=\"M7.492 11.818c.362 .362 .768 .676 1.208 .934l6.895 4.047c1.078 .557 2.255 -.075 3.692 -1.512c1.437 -1.437 2.07 -2.614 1.512 -3.692c-.372 -.718 -1.72 -3.017 -4.047 -6.895a6.015 6.015 0 0 0 -.934 -1.208\"/>",
    "rubber-stamp": "<path d=\"M21 17.85h-18c0 -4.05 1.421 -4.05 3.79 -4.05c5.21 0 1.21 -4.59 1.21 -6.8a4 4 0 1 1 8 0c0 2.21 -4 6.8 1.21 6.8c2.369 0 3.79 0 3.79 4.05\"/><path d=\"M5 21h14\"/>",
    "bandage": "<path d=\"M14 12l0 .01\"/><path d=\"M10 12l0 .01\"/><path d=\"M12 10l0 .01\"/><path d=\"M12 14l0 .01\"/><path d=\"M4.5 12.5l8 -8a4.94 4.94 0 0 1 7 7l-8 8a4.94 4.94 0 0 1 -7 -7\"/>",
    "blur": "<path d=\"M12 21a9.01 9.01 0 0 0 2.32 -.302a9 9 0 0 0 1.74 -16.733a9 9 0 1 0 -4.06 17.035\"/><path d=\"M12 3v17\"/><path d=\"M12 12h9\"/><path d=\"M12 9h8\"/><path d=\"M12 6h6\"/><path d=\"M12 18h6\"/><path d=\"M12 15h8\"/>",
    "triangle": "<path d=\"M10.363 3.591l-8.106 13.534a1.914 1.914 0 0 0 1.636 2.871h16.214a1.914 1.914 0 0 0 1.636 -2.87l-8.106 -13.536a1.914 1.914 0 0 0 -3.274 0\"/>",
    "sun": "<path d=\"M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0\"/><path d=\"M3 12h1m8 -9v1m8 8h1m-9 8v1m-6.4 -15.4l.7 .7m12.1 -.7l-.7 .7m0 11.4l.7 .7m-12.1 -.7l-.7 .7\"/>",
    "flame": "<path d=\"M12 10.941c2.333 -3.308 .167 -7.823 -1 -8.941c0 3.395 -2.235 5.299 -3.667 6.706c-1.43 1.408 -2.333 3.294 -2.333 5.588c0 3.704 3.134 6.706 7 6.706c3.866 0 7 -3.002 7 -6.706c0 -1.712 -1.232 -4.403 -2.333 -5.588c-2.084 3.353 -3.257 3.353 -4.667 2.235\"/>",
    "bubble": "<path d=\"M12.4 3a5.34 5.34 0 0 1 4.906 3.239a5.333 5.333 0 0 1 -1.195 10.6a4.26 4.26 0 0 1 -5.28 1.863l-3.831 2.298v-3.134a2.668 2.668 0 0 1 -1.795 -3.773a4.8 4.8 0 0 1 2.908 -8.933a5.33 5.33 0 0 1 4.287 -2.16\"/>",
    "vector-bezier-2": "<path d=\"M3 4a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -2\"/><path d=\"M17 18a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -2\"/><path d=\"M7 5l7 0\"/><path d=\"M10 19l7 0\"/><path d=\"M8 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M14 5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M7 5.5a5 6.5 0 0 1 5 6.5a5 6.5 0 0 0 5 6.5\"/>",
    "line": "<path d=\"M4 18a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M16 6a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M7.5 16.5l9 -9\"/>",
    "square": "<path d=\"M3 5a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-14\"/>",
    "circle": "<path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\"/>",
    "typography": "<path d=\"M4 20l3 0\"/><path d=\"M14 20l7 0\"/><path d=\"M6.9 15l6.9 0\"/><path d=\"M10.2 6.3l5.8 13.7\"/><path d=\"M5 20l6 -16l2 0l7 16\"/>",
    "hand-stop": "<path d=\"M8 13v-7.5a1.5 1.5 0 0 1 3 0v6.5\"/><path d=\"M11 5.5v-2a1.5 1.5 0 1 1 3 0v8.5\"/><path d=\"M14 5.5a1.5 1.5 0 0 1 3 0v6.5\"/><path d=\"M17 7.5a1.5 1.5 0 0 1 3 0v8.5a6 6 0 0 1 -6 6h-2h.208a6 6 0 0 1 -5.012 -2.7a69.74 69.74 0 0 1 -.196 -.3c-.312 -.479 -1.407 -2.388 -3.286 -5.728a1.5 1.5 0 0 1 .536 -2.022a1.867 1.867 0 0 1 2.28 .28l1.47 1.47\"/>",
    "zoom-in": "<path d=\"M3 10a7 7 0 1 0 14 0a7 7 0 1 0 -14 0\"/><path d=\"M7 10l6 0\"/><path d=\"M10 7l0 6\"/><path d=\"M21 21l-6 -6\"/>",
    "arrow-back-up": "<path d=\"M9 14l-4 -4l4 -4\"/><path d=\"M5 10h11a4 4 0 1 1 0 8h-1\"/>",
    "arrow-forward-up": "<path d=\"M15 14l4 -4l-4 -4\"/><path d=\"M19 10h-11a4 4 0 1 0 0 8h1\"/>",
    "trash": "<path d=\"M4 7l16 0\"/><path d=\"M10 11l0 6\"/><path d=\"M14 11l0 6\"/><path d=\"M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12\"/><path d=\"M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3\"/>",
    "home": "<path d=\"M5 12l-2 0l9 -9l9 9l-2 0\"/><path d=\"M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-7\"/><path d=\"M9 21v-6a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2v6\"/>",
    "box": "<path d=\"M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5\"/><path d=\"M12 12l8 -4.5\"/><path d=\"M12 12l0 9\"/><path d=\"M12 12l-8 -4.5\"/>",
    "ruler-2": "<path d=\"M17 3l4 4l-14 14l-4 -4l14 -14\"/><path d=\"M16 7l-1.5 -1.5\"/><path d=\"M13 10l-1.5 -1.5\"/><path d=\"M10 13l-1.5 -1.5\"/><path d=\"M7 16l-1.5 -1.5\"/>",
    "photo": "<path d=\"M15 8h.01\"/><path d=\"M3 6a3 3 0 0 1 3 -3h12a3 3 0 0 1 3 3v12a3 3 0 0 1 -3 3h-12a3 3 0 0 1 -3 -3v-12\"/><path d=\"M3 16l5 -5c.928 -.893 2.072 -.893 3 0l5 5\"/><path d=\"M14 14l1 -1c.928 -.893 2.072 -.893 3 0l3 3\"/>",
    "scan": "<path d=\"M5 12h14\"/><path d=\"M3 7v-2a2 2 0 0 1 2 -2h2\"/><path d=\"M3 17v2a2 2 0 0 0 2 2h2\"/><path d=\"M17 3h2a2 2 0 0 1 2 2v2\"/><path d=\"M17 21h2a2 2 0 0 0 2 -2v-2\"/>",
    "layers-intersect": "<path d=\"M8 6a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -8\"/><path d=\"M4 10a2 2 0 0 1 2 -2h8a2 2 0 0 1 2 2v8a2 2 0 0 1 -2 2h-8a2 2 0 0 1 -2 -2l0 -8\"/>",
    "mesh": "<path d=\"M3 9h18\"/><path d=\"M3 15h18\"/><path d=\"M8 4c.485 .445 3.5 3.312 3.5 8c0 .663 -.07 4.848 -3.5 8\"/><path d=\"M15 4a17 17 0 0 1 2.004 8c0 1.51 -.201 4.628 -2.004 8\"/><path d=\"M18.778 20h-13.556a2.22 2.22 0 0 1 -2.222 -2.222v-11.556c0 -1.227 .995 -2.222 2.222 -2.222h13.556c1.227 0 2.222 .995 2.222 2.222v11.556a2.22 2.22 0 0 1 -2.222 2.222\"/>",
    "vector-spline": "<path d=\"M17 4a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -2\"/><path d=\"M3 18a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -2\"/><path d=\"M17 5c-6.627 0 -12 5.373 -12 12\"/>",
    "cylinder": "<path d=\"M5 6a7 3 0 1 0 14 0a7 3 0 1 0 -14 0\"/><path d=\"M5 6v12c0 1.657 3.134 3 7 3s7 -1.343 7 -3v-12\"/>",
    "sphere": "<path d=\"M3 12c0 1.657 4.03 3 9 3s9 -1.343 9 -3\"/><path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\"/>",
    "cone": "<path d=\"M21 17.998v-.5l-8.13 -14.99a1 1 0 0 0 -1.74 0l-8.13 14.989v.5c0 1.659 4.03 3.003 9 3.003s9 -1.344 9 -3.002\"/>",
    "rectangle": "<path d=\"M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2v-10\"/>",
    "circle-dashed": "<path d=\"M8.56 3.69a9 9 0 0 0 -2.92 1.95\"/><path d=\"M3.69 8.56a9 9 0 0 0 -.69 3.44\"/><path d=\"M3.69 15.44a9 9 0 0 0 1.95 2.92\"/><path d=\"M8.56 20.31a9 9 0 0 0 3.44 .69\"/><path d=\"M15.44 20.31a9 9 0 0 0 2.92 -1.95\"/><path d=\"M20.31 15.44a9 9 0 0 0 .69 -3.44\"/><path d=\"M20.31 8.56a9 9 0 0 0 -1.95 -2.92\"/><path d=\"M15.44 3.69a9 9 0 0 0 -3.44 -.69\"/>",
    "ripple": "<path d=\"M3 7c3 -2 6 -2 9 0s6 2 9 0\"/><path d=\"M3 17c3 -2 6 -2 9 0s6 2 9 0\"/><path d=\"M3 12c3 -2 6 -2 9 0s6 2 9 0\"/>",
    "circles-relation": "<path d=\"M9.183 6.117a6 6 0 1 0 4.511 3.986\"/><path d=\"M14.813 17.883a6 6 0 1 0 -4.496 -3.954\"/>",
    "layout-grid": "<path d=\"M4 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4\"/><path d=\"M14 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4\"/><path d=\"M4 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4\"/><path d=\"M14 15a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v4a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1l0 -4\"/>",
    "contrast": "<path d=\"M3 12a9 9 0 1 0 18 0a9 9 0 1 0 -18 0\"/><path d=\"M12 17a5 5 0 0 0 0 -10v10\"/>",
    "external-link": "<path d=\"M12 6h-6a2 2 0 0 0 -2 2v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-6\"/><path d=\"M11 13l9 -9\"/><path d=\"M15 4h5v5\"/>",
    "background": "<path d=\"M4 8l4 -4\"/><path d=\"M14 4l-10 10\"/><path d=\"M4 20l16 -16\"/><path d=\"M20 10l-10 10\"/><path d=\"M20 16l-4 4\"/>",
    "dots": "<path d=\"M4 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M11 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/><path d=\"M18 12a1 1 0 1 0 2 0a1 1 0 1 0 -2 0\"/>",
    "chevron-down": "<path d=\"M6 9l6 6l6 -6\"/>",
    "arrow-up-right": "<path d=\"M17 7l-10 10\"/><path d=\"M8 7l9 0l0 9\"/>",
    "upload": "<path d=\"M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2\"/><path d=\"M7 9l5 -5l5 5\"/><path d=\"M12 4l0 12\"/>",
    "cube-3d-sphere": "<path d=\"M6 17.6l-2 -1.1v-2.5\"/><path d=\"M4 10v-2.5l2 -1.1\"/><path d=\"M10 4.1l2 -1.1l2 1.1\"/><path d=\"M18 6.4l2 1.1v2.5\"/><path d=\"M20 14v2.5l-2 1.12\"/><path d=\"M14 19.9l-2 1.1l-2 -1.1\"/><path d=\"M12 12l2 -1.1\"/><path d=\"M18 8.6l2 -1.1\"/><path d=\"M12 12l0 2.5\"/><path d=\"M12 18.5l0 2.5\"/><path d=\"M12 12l-2 -1.12\"/><path d=\"M6 8.6l-2 -1.1\"/>",
    "badge-3d": "<path d=\"M3 7a2 2 0 0 1 2 -2h14a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-14a2 2 0 0 1 -2 -2l0 -10\"/><path d=\"M7 9h1.5a1.5 1.5 0 0 1 0 3h-.5h.5a1.5 1.5 0 0 1 0 3h-1.5\"/><path d=\"M14 9v6h1a2 2 0 0 0 2 -2v-2a2 2 0 0 0 -2 -2l-1 0\"/>",
    "hexagon-3d": "<path d=\"M19 6.844a2.007 2.007 0 0 1 1 1.752v6.555c0 .728 -.394 1.399 -1.03 1.753l-6 3.844a2 2 0 0 1 -1.942 0l-6 -3.844a2.007 2.007 0 0 1 -1.029 -1.752v-6.556c0 -.729 .394 -1.4 1.029 -1.753l6 -3.583a2.05 2.05 0 0 1 2 0l6 3.584h-.03l.002 0\"/><path d=\"M12 16.5v4.5\"/><path d=\"M4.5 7.5l3.5 2.5\"/><path d=\"M16 10l4 -2.5\"/><path d=\"M12 7.5v4.5l-4 2\"/><path d=\"M12 12l4 2\"/><path d=\"M12 16.5l4 -2.5v-4l-4 -2.5l-4 2.5v4l4 2.5\"/>",
    "polygon": "<path d=\"M10 5a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M17 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M3 11a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M13 19a2 2 0 1 0 4 0a2 2 0 1 0 -4 0\"/><path d=\"M6.5 9.5l3.5 -3\"/><path d=\"M14 5.5l3 1.5\"/><path d=\"M18.5 10l-2.5 7\"/><path d=\"M13.5 17.5l-7 -5\"/>",
    "oval": "<path d=\"M6 12a6 9 0 1 0 12 0a6 9 0 1 0 -12 0\"/>",
    "pentagon": "<path d=\"M13.163 2.168l8.021 5.828c.694 .504 .984 1.397 .719 2.212l-3.064 9.43a1.978 1.978 0 0 1 -1.881 1.367h-9.916a1.978 1.978 0 0 1 -1.881 -1.367l-3.064 -9.43a1.978 1.978 0 0 1 .719 -2.212l8.021 -5.828a1.978 1.978 0 0 1 2.326 0\"/>",
    "point": "<path d=\"M8 12a4 4 0 1 0 8 0a4 4 0 1 0 -8 0\"/>",
    "scissors": "<path d=\"M3 7a3 3 0 1 0 6 0a3 3 0 1 0 -6 0\"/><path d=\"M3 17a3 3 0 1 0 6 0a3 3 0 1 0 -6 0\"/><path d=\"M8.6 8.6l10.4 10.4\"/><path d=\"M8.6 15.4l10.4 -10.4\"/>",
    "arrow-bar-to-right": "<path d=\"M14 12l-10 0\"/><path d=\"M14 12l-4 4\"/><path d=\"M14 12l-4 -4\"/><path d=\"M20 4l0 16\"/>",
    "letter-case": "<path d=\"M14 15.5a3.5 3.5 0 1 0 7 0a3.5 3.5 0 1 0 -7 0\"/><path d=\"M3 19v-10.5a3.5 3.5 0 0 1 7 0v10.5\"/><path d=\"M3 13h7\"/><path d=\"M21 12v7\"/>",
    "trash-x": "<path d=\"M4 7h16\"/><path d=\"M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12\"/><path d=\"M9 7v-3a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v3\"/><path d=\"M10 12l4 4m0 -4l-4 4\"/>",
    "x": "<path d=\"M18 6l-12 12\"/><path d=\"M6 6l12 12\"/>",
    "capsule-horizontal": "<path d=\"M3 12a6 6 0 0 1 6 -6h6a6 6 0 0 1 6 6a6 6 0 0 1 -6 6h-6a6 6 0 0 1 -6 -6\"/>",
    "ruler": "<path d=\"M5 4h14a1 1 0 0 1 1 1v5a1 1 0 0 1 -1 1h-7a1 1 0 0 0 -1 1v7a1 1 0 0 1 -1 1h-5a1 1 0 0 1 -1 -1v-14a1 1 0 0 1 1 -1\"/><path d=\"M4 8l2 0\"/><path d=\"M4 12l3 0\"/><path d=\"M4 16l2 0\"/><path d=\"M8 4l0 2\"/><path d=\"M12 4l0 3\"/><path d=\"M16 4l0 2\"/>",
    "sketching": "<path d=\"M4 15c2 -4.97 7.356 -11 9 -11c4.25 0 -5.5 11.958 -3 13s5.65 -6.678 7.4 -5.902c1.75 .777 -1.05 7.589 -.3 8.63s3.15 -.897 3.9 -2.728\"/>",
    "angle": "<path d=\"M21 19h-18l9 -15\"/><path d=\"M20.615 15.171h.015\"/><path d=\"M19.515 11.771h.015\"/><path d=\"M17.715 8.671h.015\"/><path d=\"M15.415 5.971h.015\"/>",
    "route": "<path d=\"M3 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0\"/><path d=\"M19 7a2 2 0 1 0 0 -4a2 2 0 0 0 0 4\"/><path d=\"M11 19h5.5a3.5 3.5 0 0 0 0 -7h-8a3.5 3.5 0 0 1 0 -7h4.5\"/>",
    "message-chatbot": "<path d=\"M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12\"/><path d=\"M9.5 9h.01\"/><path d=\"M14.5 9h.01\"/><path d=\"M9.5 13a3.5 3.5 0 0 0 5 0\"/>",
    "send-2": "<path d=\"M4.698 4.034l16.302 7.966l-16.302 7.966a.503 .503 0 0 1 -.546 -.124a.555 .555 0 0 1 -.12 -.568l2.468 -7.274l-2.468 -7.274a.555 .555 0 0 1 .12 -.568a.503 .503 0 0 1 .546 -.124\"/><path d=\"M6.5 12h14.5\"/>"
  };

  const svg = name => PATHS[name] ? `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${PATHS[name]}</svg>` : "";

  // Button selector -> icon. The symbol element inside it is what gets replaced.
  const RAIL = {
    toolHome: "home", toolSelect: "pointer", toolAdd: "plus", toolMove: "arrows-move", toolRotate: "rotate", toolScale: "resize", toolMeasure: "ruler-measure",
    toolStudio3D: "mesh", toolGeometryCore: "vector-spline", toolSketch: "pencil", toolSolid: "layers-intersect", toolHole: "circle-dot", toolPattern: "grid-dots",
    toolSnap: "magnet", toolFit: "maximize", toolGrid: "grid-lines"
  };
  const DRAW = {
    select: "pointer", marquee: "marquee-2", "ellipse-marquee": "circle-dashed", lasso: "lasso", crop: "crop", eyedropper: "color-picker", brush: "brush", pencil: "pencil",
    eraser: "eraser", "background-eraser": "background", "magic-eraser": "wand", gradient: "gradienter", fill: "bucket-droplet", clone: "rubber-stamp", heal: "bandage",
    "blur-brush": "blur", "sharpen-brush": "triangle", dodge: "sun", burn: "flame", sponge: "bubble", pen: "vector-bezier-2", line: "line", rect: "square", ellipse: "circle",
    text: "typography", hand: "hand-stop", zoom: "zoom-in"
  };
  const SHAPES = { box: "cube", cylinder: "cylinder", sphere: "sphere", cone: "cone", plate: "rectangle", tube: "circle-dot", wedge: "triangle" };
  const SKETCH = { select: "pointer", line: "line", rectangle: "rectangle", circle: "circle", arc: "route", spline: "vector-spline", pen: "vector-bezier-2", polygon: "polygon", slot: "capsule-horizontal", ellipse: "oval", point: "point", trim: "scissors", extend: "arrow-bar-to-right" };
  const TABS = { home: "home", model: "cube", draw: "brush", sketch: "ruler-2", blueprint: "ruler-measure", scan: "scan", forge: "photo" };

  function put(holder, name) {
    if (!holder || !PATHS[name] || holder.dataset.icon === name) return;
    holder.dataset.icon = name;
    holder.innerHTML = svg(name);
  }
  function lead(button, name) {
    if (!button || !PATHS[name] || button.querySelector(":scope>.ico")) return;
    button.insertAdjacentHTML("afterbegin", svg(name));
  }
  function apply() {
    for (const [id, name] of Object.entries(RAIL)) put(doc.querySelector(`#${id} .toolIcon`), name);
    for (const [tool, name] of Object.entries(DRAW)) put(doc.querySelector(`.drawingTool[data-drawing-tool="${tool}"] i`), name);
    for (const [shape, name] of Object.entries(SHAPES)) put(doc.querySelector(`[data-add-primitive="${shape}"] .shapeGlyph`), name);
    for (const [tool, name] of Object.entries(SKETCH)) lead(doc.querySelector(`[data-studio-tool="${tool}"]`), name);
    for (const [tab, name] of Object.entries(TABS)) lead(doc.querySelector(`[data-studio-tab="${tab}"]`), name);
    for (const button of doc.querySelectorAll(".drawingToolRail .drawingTool:not([data-drawing-tool]) i")) {
      const label = `${button.parentElement.id} ${button.parentElement.textContent}`.toLowerCase();
      put(button, label.includes("undo") ? "arrow-back-up" : label.includes("redo") ? "arrow-forward-up" : label.includes("delete") ? "trash" : "");
    }
    put(doc.querySelector("#drawingPopOut i, #drawingPopOut span"), "external-link");
  }

  // Studio pictures for the home screen, 120 x 84, drawn in one line weight.
  const PICTURES = {
    model: '<path d="M22 58l28 14 28-14V40L50 54 22 40z"/><path d="M22 40l28-14 28 14-28 14z"/><path class="move" d="M36 33V19l14-7 14 7v14M36 19l14 7 14-7M50 26v14"/><path class="move" d="M98 44V14M92 20l6-6 6 6"/>',
    draw: '<path d="M14 64C30 14 58 14 62 44s30 32 44-16"/><path d="M14 64l14-38M106 28L92 62" stroke-dasharray="3 4"/><path d="M10 60h8v8h-8zM102 24h8v8h-8zM58 40h8v8h-8z" class="fillin"/><circle cx="28" cy="26" r="3.4" class="fillin"/><circle cx="92" cy="62" r="3.4" class="fillin"/>',
    sketch: '<path d="M24 58V24h42a17 17 0 0 1 0 34z"/><circle cx="66" cy="41" r="7"/><path d="M24 72h42M24 68v8M66 68v8M12 24v34M8 24h8M8 58h8"/><path d="M66 41l26-22h14"/>',
    blueprint: '<path d="M12 12h40v26H12zM68 12h40v26H68zM12 50h40v22H12z"/><path d="M24 12v26M40 12v26M80 24h16M12 61h40"/><path d="M60 8v68M8 44h104" stroke-dasharray="7 3 2 3"/><circle cx="88" cy="61" r="11"/><path d="M88 46v30M73 61h30" stroke-dasharray="3 3"/>',
    scan: '<path d="M46 20h28l8 34H38z"/><path d="M50 20v-6h20v6"/><ellipse cx="60" cy="62" rx="44" ry="11"/><path class="move" d="M26 38h68" stroke-dasharray="2 4"/><path d="M14 22v-8h8M106 22v-8h-8"/>',
    forge: '<path d="M10 16h42v42H10z"/><path d="M10 48l12-13 10 10 7-6 13 12"/><circle cx="40" cy="27" r="4"/><path d="M60 37h10M66 33l4 4-4 4"/><path d="M78 30l16-8 16 8v20l-16 8-16-8zM78 30l16 8 16-8M94 38v20"/>'
  };
  const picture = id => `<svg class="studioPicture" viewBox="0 0 120 84" aria-hidden="true" focusable="false">${PICTURES[id]}</svg>`;

  global.ContinuumIcons = { svg, picture, apply, names: Object.keys(PATHS) };
})(window);
