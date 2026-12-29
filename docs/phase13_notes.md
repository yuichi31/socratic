# Phase 13 notes: one room

Branch `utilitarian`, 2026-12-29. Yunqi looked at phase 12 and asked for ten times better. What held it back: home was a table with a statue bolted on, a lesson was a slide and a chat with a small statue in a corner, and tree, map, home and lesson each drew their own picture. Rules from phases 11 and 12 stand.

## The idea

The app is a place. One canvas lies behind every screen (`frontend/src/world/`), and screens are words in the air before it. Going into a lesson, the camera walks up to its sculpture; nothing is wiped.

What you don't know is raw stone. **You** are the big bust, freed as far as everything you know adds up to. Every topic has a sculpture in a rock of its own, in the marble of its folder. Get something right and pieces break off, fall, lie there and sink. A mistake that was put right stays as a gold seam; one still open is a dark crack. In the dark all of it is obsidian: black, amber where it is thin or the sun is behind it.

## How it is made

| File | Owns |
|---|---|
| `World.tsx` | The canvas, the colours of the page for it, `useWorld()`, `useView()` |
| `scene.ts` | Who stands where, camera, time. An element with `data-stands="id"` says where on the page something stands |
| `room.ts`, `shaders.ts`, `gl.ts` | One picture: shadows, what the floor mirrors, how thick the glass is, then everything. Raw WebGL2, no library |
| `forms.ts`, `surface.ts` | A form from a title (ten families, Plato's solids), and its skin |
| `boulder.ts`, `block.ts` | The rock round a topic: a few dozen planes as near to it as they fit, each a piece; the quarried block round the bust |
| `carving.ts`, `dust.ts`, `sound.ts` | What came off, what is falling, light in the cracks; dust; the chisel |
| `works.ts`, `maker.ts`, `works.worker.ts` | The long sums, in a worker; on the page itself where there can't be one |
| `mason.ts`, `overlook.ts` | Terraces, plinths, inlaid lines, small blocks; the camera for a place seen from above |
| `bust.ts`, `bust.bin`, `bust-relief.webp` | Built into a script of its own, because not every server hands out a `.bin`. "Marble Bust 01" by Poly Haven, CC0, made small by `scripts/prepare_bust.py` |

* Light in the cracks (`promise`) says what comes next: while you type a question, while a lecture is built, on the next skill of a tree. Breaking (`strike`) is only for something you did.
* The skill tree (`tree/hill.ts`) and the map (`map/garden.ts`) hand the room a `Place` every frame. The flat sums that put names on the page (`grove.ts`, `view.ts`) and the camera agree to a tenth of a pixel; a test holds them to it. The place is turned, not the camera, so the light stays where it is.
* Nothing is drawn while nothing moves. Fewer pixels, not fewer frames, when a card is slow.
* **Without WebGL2**, on a card that is only pretended, or with Sculptures off, there is no room and every screen still works: home is a list, the map is flat, the tree is the drawing.

## Screens

* Home: the question, one thing to go on with, and the row of sculptures. Folders are chips you can drop a topic on. The list is one click away and is remembered (`home.view`). On a phone: bust, question, list.
* Lesson: new standard layout **Stage**: slide, what is said about it in large type or the open question with its answers, and the sculpture at full height with how much is known. Side by side and Conversation are as before. Whoever still had the old standard gets the new one once (`sanitize`).
* The end of a sitting: the lesson steps back, and the last pieces fall.
* The opening: the block rises, its cracks light up, it breaks open. Once per tab, never in the way, a setting.
* New settings: Sound of the stone; sculptures or a list on home.

## Changed underneath

* `ProjectSummary.mended_misconceptions`: how many were put right. Counted, not stored.
* `frontend/src/sculpt/` is gone.
* No new packages.

## Not tested

The real models, voice, and frame rates on a real graphics card (here everything runs in software, a frame or two a second).
