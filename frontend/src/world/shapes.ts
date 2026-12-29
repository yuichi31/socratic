// Everything that can be in the stone, by name: what the student picks from, and what a topic gets when nobody picks.
// Pure. How a form is worked out: forms.ts; where the figures come from: figures.ts; their pictures: Pictures.tsx.

import { chance } from "../tree/grow";

export interface Shape { id: string; name: string }
const named = (all: Record<string, string>): Shape[] => Object.entries(all).map(([id, name]) => ({ id, name }));

/** In the order of forms.ts. */
export const FORMS = named({ hollow: "Hollow", knot: "Knot", band: "Band", pillar: "Pillar", pebbles: "Pebbles", lattice: "Lattice", links: "Links", flame: "Flame", cube: "Cube and ball", sail: "Sail" });
/** Plato's, in the order of the Timaeus: fire, earth, air, water, and the whole sky. */
export const SOLIDS = named({ tetrahedron: "Tetrahedron", hexahedron: "Cube", octahedron: "Octahedron", icosahedron: "Icosahedron", dodecahedron: "Dodecahedron" });

export interface Figure extends Shape {
  /** How the big one stands: so much of its height is under the floor, and it looks this way (radians; less than 0 is to the left). */
  sink: number; yaw: number;
  /** So much of its place it fills: what is broad or comes towards you looks bigger than it is. */
  fills: number;
  /** Where its face is, round and up: the stone comes off there first. */
  face: readonly [angle: number, height: number];
}
const figure = (id: string, name: string, sink: number, yaw: number, fills: number, face: Figure["face"]): Figure => ({ id, name, sink, yaw, fills, face });
export const FIGURES: readonly Figure[] = [
  figure("philosopher", "Philosopher", 0.185, -0.35, 1, [0.1, 0.62]),
  figure("lion", "Lion", 0.1, -0.42, 0.97, [0, 0.25]),
  figure("horse", "Horse", 0.03, 0.42, 0.94, [-1.3, 0.6]),
  figure("cat", "Cat", 0.02, -0.5, 0.86, [0, 0.55]),
  figure("bull", "Bull", 0.05, -0.55, 0.95, [0, 0.1]),
  figure("duck", "Duck", 0.03, -0.62, 0.84, [0, 0.45]),
];

export const SHAPES: readonly Shape[] = [...FIGURES, ...FORMS, ...SOLIDS];
const KNOWN = new Map(SHAPES.map((s, i) => [s.id, i]));
export const isShape = (id: unknown): id is string => typeof id === "string" && KNOWN.has(id);
/** Which picture of them all is its own. */
export const placeOf = (id: string): number => KNOWN.get(id) ?? 0;
export const figureOf = (id: string): Figure | undefined => FIGURES.find((f) => f.id === id);

/** Who the big one can be. None: only the sun. */
export const NOBODY = "none";
export const GREAT: readonly Shape[] = [...FIGURES, FORMS[0], FORMS[1]];
/** How the big one stands, whatever it is. */
export const stance = (id: string): Pick<Figure, "sink" | "yaw" | "fills" | "face"> => figureOf(id) ?? { sink: id === NOBODY ? 0 : 0.03, yaw: -0.3, fills: 0.95, face: [0.1, 0.5] };

export const KINDS = ["forms", "solids", "figures"] as const;
export interface Wish { /** What topics get by themselves. */ shapes: (typeof KINDS)[number]; /** What was picked, by the topic's id. */ own: Readonly<Record<string, string>> }

const AMONG_SOLIDS = 3, AMONG_FORMS = 5, AMONG_FIGURES = 11; // which draw decides
/** The solid of a goal. */
export const solidFor = (title: string): string => drawn(SOLIDS, title, AMONG_SOLIDS);
const drawn = (of: readonly Shape[], title: string, n: number): string => of[Math.floor(chance(title.trim().toLowerCase(), n) * of.length)].id;

/** What a topic is: what was picked for it, or always the same one for the same name. */
export function shapeFor(topic: { id: string; title: string; tree: boolean; small?: boolean }, wish: Wish): string {
  if (isShape(wish.own[topic.id])) return wish.own[topic.id];
  if (topic.tree || wish.shapes === "solids") return solidFor(topic.title);
  return wish.shapes === "figures" && !topic.small ? drawn(FIGURES, topic.title, AMONG_FIGURES) : drawn(FORMS, topic.title, AMONG_FORMS); // a hill of thirty figures would be a zoo
}
