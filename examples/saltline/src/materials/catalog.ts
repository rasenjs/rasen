/**
 * The original material catalog (`src/render/materials/catalog.js`):
 * texture-set definitions (`SET_DEFS`) and the named materials (`MATERIALS`)
 * that point at them with a tint, roughness/metalness scale and the wetness /
 * macro-variation parameters the surface shader consumes.
 */

/** Definition of one procedural surface texture set. */
export interface SurfaceSetDef {
  /** Surface shader function name (key into `SURFACE_FNS`). */
  shader: string
  /** bake resolution scale */
  size: number
  /** world-space tile size, in metres */
  tile: number | [number, number]
  /** normal-map height scale */
  bump: number
  /** Shader parameters packed into the `uP` vec4 uniform. */
  params?: number[]
  seed?: number
  hero?: boolean
}

/** Definition of one named catalog material (consumed by `getMaterial`). */
export interface MaterialDef {
  set: string
  /** 0 = textured, 1 = tinted by colour, 2 = tinted + weathered, 3 = alpha cut */
  tint: number
  color: number
  rough: number
  metal: number
  /** wetness: [amount, roughness scale, sheen, puddle] */
  wet: number[]
  /** macro variation: [amount, scale, frequency, vertical stretch] */
  macro: number[]
  nrm: number
  transparent?: boolean
  alphaCut?: boolean
  side?: number
}

/** Procedural texture-set definitions keyed by set name. */
export const SET_DEFS: Record<string, SurfaceSetDef> = {
  "asphalt": {
    "shader": "asphalt",
    "size": 1,
    "tile": 2,
    "bump": 1.6,
    "hero": true
  },
  "concrete": {
    "shader": "concrete",
    "size": 1,
    "tile": 3,
    "bump": 2.5
  },
  "brick": {
    "shader": "brick",
    "size": 0.5,
    "tile": 1.8,
    "bump": 6
  },
  "epoxy": {
    "shader": "epoxy",
    "size": 0.5,
    "tile": 4,
    "bump": 3
  },
  "paint": {
    "shader": "paint",
    "size": 1,
    "tile": 2.5,
    "bump": 2.5,
    "params": [
      0.5
    ]
  },
  "hull": {
    "shader": "hull",
    "size": 0.5,
    "tile": 4,
    "bump": 12
  },
  "galv": {
    "shader": "galv",
    "size": 0.5,
    "tile": 1,
    "bump": 0.8
  },
  "metal": {
    "shader": "metal",
    "size": 0.5,
    "tile": 1,
    "bump": 0.5,
    "params": [
      1
    ]
  },
  "brushed": {
    "shader": "brushed",
    "size": 0.5,
    "tile": 0.5,
    "bump": 0.4
  },
  "rust": {
    "shader": "rust",
    "size": 0.5,
    "tile": 1.2,
    "bump": 3
  },
  "diamond": {
    "shader": "diamond",
    "size": 0.5,
    "tile": 0.5,
    "bump": 2
  },
  "corrugated": {
    "shader": "corrugated",
    "size": 0.5,
    "tile": [
      0.762,
      2.286
    ],
    "bump": 19
  },
  "chainlink": {
    "shader": "chainlink",
    "size": 0.5,
    "tile": 0.5,
    "bump": 5
  },
  "hazard": {
    "shader": "hazard",
    "size": 0.5,
    "tile": 1,
    "bump": 2.5
  },
  "gunmetal": {
    "shader": "gunmetal",
    "size": 0.5,
    "tile": 0.25,
    "bump": 0.3,
    "params": [
      0.6
    ]
  },
  "anodized": {
    "shader": "gunmetal",
    "size": 0.5,
    "tile": 0.25,
    "bump": 0.25,
    "params": [
      0.2
    ],
    "seed": 11
  },
  "polymer": {
    "shader": "polymer",
    "size": 0.25,
    "tile": 0.1,
    "bump": 0.4
  },
  "carbon": {
    "shader": "carbon",
    "size": 0.25,
    "tile": 0.05,
    "bump": 0.5
  },
  "fabric": {
    "shader": "fabric",
    "size": 0.25,
    "tile": 0.05,
    "bump": 0.4
  },
  "armor": {
    "shader": "armor",
    "size": 0.5,
    "tile": 0.5,
    "bump": 0.8
  },
  "wood": {
    "shader": "wood",
    "size": 0.5,
    "tile": 1.2,
    "bump": 2.6
  },
  "plastic": {
    "shader": "plastic",
    "size": 0.5,
    "tile": 1,
    "bump": 1
  },
  "tarp": {
    "shader": "tarp",
    "size": 0.5,
    "tile": 1.5,
    "bump": 20
  },
  "cardboard": {
    "shader": "cardboard",
    "size": 0.5,
    "tile": 1,
    "bump": 0.8
  },
  "rope": {
    "shader": "rope",
    "size": 0.25,
    "tile": 0.1,
    "bump": 4
  },
  "tire": {
    "shader": "tire",
    "size": 0.5,
    "tile": [
      0.5,
      0.3
    ],
    "bump": 7
  },
  "glass": {
    "shader": "glass",
    "size": 0.5,
    "tile": 1.5,
    "bump": 1.5,
    "params": [
      0.3
    ]
  },
  "glass_dirty": {
    "shader": "glass",
    "size": 0.5,
    "tile": 1.5,
    "bump": 1.5,
    "params": [
      1
    ],
    "seed": 40
  },
  "water": {
    "shader": "water",
    "size": 0.25,
    "tile": 4,
    "bump": 30
  }
}

/** Named catalog materials keyed by material name. */
export const MATERIALS: Record<string, MaterialDef> = {
  "asphalt": {
    "set": "asphalt",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.45,
      0.3,
      0.5,
      0
    ],
    "macro": [
      0.22,
      0.12,
      0.35,
      0.35
    ],
    "nrm": 1
  },
  "concrete": {
    "set": "concrete",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.42,
      0.38,
      0.5,
      0
    ],
    "macro": [
      0.22,
      0.12,
      0.35,
      0.35
    ],
    "nrm": 1
  },
  "concrete_dirty": {
    "set": "concrete",
    "tint": 0,
    "color": 13616822,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.42,
      0.38,
      0.5,
      0
    ],
    "macro": [
      0.3,
      0.15,
      0.35,
      0.9
    ],
    "nrm": 1
  },
  "concrete_painted": {
    "set": "concrete",
    "tint": 2,
    "color": 9343638,
    "rough": 0.9,
    "metal": 1,
    "wet": [
      0.15,
      0.55,
      0.6,
      0.3
    ],
    "macro": [
      0.14,
      0.1,
      0.5,
      0.3
    ],
    "nrm": 1
  },
  "brick": {
    "set": "brick",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.42,
      0.38,
      0.5,
      0
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "floor_epoxy": {
    "set": "epoxy",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.04,
      0.75,
      0.4,
      0
    ],
    "macro": [
      0.12,
      0.2,
      0.45,
      0.25
    ],
    "nrm": 1
  },
  "paint_red": {
    "set": "paint",
    "tint": 1,
    "color": 8200729,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "paint_blue": {
    "set": "paint",
    "tint": 1,
    "color": 2047846,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "paint_green": {
    "set": "paint",
    "tint": 1,
    "color": 2906692,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "paint_yellow": {
    "set": "paint",
    "tint": 1,
    "color": 12159516,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "paint_orange": {
    "set": "paint",
    "tint": 1,
    "color": 11751962,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "paint_white": {
    "set": "paint",
    "tint": 1,
    "color": 12172214,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "paint_grey": {
    "set": "paint",
    "tint": 1,
    "color": 5922920,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "paint_teal": {
    "set": "paint",
    "tint": 1,
    "color": 2055523,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.2,
      0.16,
      0.4,
      0.45
    ],
    "nrm": 1
  },
  "steel_galv": {
    "set": "galv",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "steel_dark": {
    "set": "metal",
    "tint": 1,
    "color": 4014406,
    "rough": 1.15,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "steel_worn": {
    "set": "metal",
    "tint": 1,
    "color": 9080466,
    "rough": 0.9,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "steel_bare": {
    "set": "brushed",
    "tint": 1,
    "color": 11843771,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.07,
      0.06,
      3,
      0
    ],
    "nrm": 1
  },
  "steel_rust": {
    "set": "rust",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.3,
      0.6,
      0.55,
      0
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "diamond_plate": {
    "set": "diamond",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "corrugated_roof": {
    "set": "corrugated",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "chainlink": {
    "set": "chainlink",
    "tint": 3,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      1,
      0,
      0
    ],
    "macro": [
      0,
      0,
      1,
      0
    ],
    "nrm": 1,
    "alphaCut": true,
    "side": 2
  },
  "aluminium": {
    "set": "brushed",
    "tint": 1,
    "color": 12896459,
    "rough": 1.15,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.07,
      0.06,
      3,
      0
    ],
    "nrm": 1
  },
  "brass": {
    "set": "brushed",
    "tint": 1,
    "color": 12753477,
    "rough": 0.9,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.55,
      0.5
    ],
    "macro": [
      0.1,
      0.08,
      20,
      0
    ],
    "nrm": 1
  },
  "hazard_stripes": {
    "set": "hazard",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "gunmetal": {
    "set": "gunmetal",
    "tint": 1,
    "color": 2764081,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.75,
      0.6,
      0.5
    ],
    "macro": [
      0.08,
      0.06,
      6,
      0
    ],
    "nrm": 1
  },
  "anodized_black": {
    "set": "anodized",
    "tint": 1,
    "color": 1184790,
    "rough": 0.72,
    "metal": 0.9,
    "wet": [
      0,
      0.75,
      0.6,
      0.5
    ],
    "macro": [
      0.06,
      0.05,
      6,
      0
    ],
    "nrm": 1
  },
  "polymer_black": {
    "set": "polymer",
    "tint": 1,
    "color": 1513498,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.6,
      0.5
    ],
    "macro": [
      0.06,
      0.06,
      6,
      0
    ],
    "nrm": 1
  },
  "polymer_tan": {
    "set": "polymer",
    "tint": 1,
    "color": 7299144,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.7,
      0.6,
      0.5
    ],
    "macro": [
      0.06,
      0.06,
      6,
      0
    ],
    "nrm": 1
  },
  "rubber": {
    "set": "polymer",
    "tint": 1,
    "color": 1052688,
    "rough": 1.4,
    "metal": 1,
    "wet": [
      0.05,
      0.6,
      0.6,
      0.4
    ],
    "macro": [
      0.06,
      0.06,
      6,
      0
    ],
    "nrm": 1
  },
  "carbon": {
    "set": "carbon",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      0.8,
      0.6,
      0.5
    ],
    "macro": [
      0.05,
      0.05,
      6,
      0
    ],
    "nrm": 1
  },
  "glove_fabric": {
    "set": "fabric",
    "tint": 1,
    "color": 2303530,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.3,
      0.7,
      0.6,
      0
    ],
    "macro": [
      0.08,
      0.04,
      8,
      0
    ],
    "nrm": 1
  },
  "armor_white": {
    "set": "armor",
    "tint": 1,
    "color": 11449528,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.08,
      0.08,
      2.5,
      0.15
    ],
    "nrm": 1
  },
  "armor_orange": {
    "set": "armor",
    "tint": 1,
    "color": 12670234,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.08,
      0.08,
      2.5,
      0.15
    ],
    "nrm": 1
  },
  "wood_pallet": {
    "set": "wood",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.4,
      0.5,
      0.6,
      0
    ],
    "macro": [
      0.2,
      0.1,
      0.9,
      0.4
    ],
    "nrm": 1
  },
  "wood_dark": {
    "set": "wood",
    "tint": 0,
    "color": 9074794,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.4,
      0.5,
      0.6,
      0
    ],
    "macro": [
      0.2,
      0.1,
      0.9,
      0.4
    ],
    "nrm": 1
  },
  "plastic_blue": {
    "set": "plastic",
    "tint": 1,
    "color": 1920134,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.08,
      0.62,
      0.6,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "plastic_red": {
    "set": "plastic",
    "tint": 1,
    "color": 9314074,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.08,
      0.62,
      0.6,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "plastic_grey": {
    "set": "plastic",
    "tint": 1,
    "color": 4935508,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.08,
      0.62,
      0.6,
      0.5
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "tarp": {
    "set": "tarp",
    "tint": 1,
    "color": 3885626,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.08,
      0.62,
      0.6,
      0.5
    ],
    "macro": [
      0.1,
      0.1,
      1.2,
      0.2
    ],
    "nrm": 1
  },
  "cardboard": {
    "set": "cardboard",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.4,
      0.75,
      0.6,
      0
    ],
    "macro": [
      0.14,
      0.1,
      0.8,
      0.2
    ],
    "nrm": 1
  },
  "rope": {
    "set": "rope",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.42,
      0.38,
      0.5,
      0
    ],
    "macro": [
      0.07,
      0.06,
      3,
      0
    ],
    "nrm": 1
  },
  "tire": {
    "set": "tire",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.1,
      0.6,
      0.6,
      0.3
    ],
    "macro": [
      0.07,
      0.06,
      3,
      0
    ],
    "nrm": 1
  },
  "glass": {
    "set": "glass",
    "tint": 3,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      1,
      0,
      0
    ],
    "macro": [
      0,
      0,
      1,
      0
    ],
    "nrm": 1,
    "transparent": true
  },
  "glass_dirty": {
    "set": "glass_dirty",
    "tint": 3,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      1,
      0,
      0
    ],
    "macro": [
      0,
      0,
      1,
      0
    ],
    "nrm": 1,
    "transparent": true
  },
  "hull_paint": {
    "set": "hull",
    "tint": 1,
    "color": 1778219,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.22,
      0.12,
      0.35,
      0.35
    ],
    "nrm": 1
  },
  "hull_red": {
    "set": "hull",
    "tint": 1,
    "color": 6233880,
    "rough": 1,
    "metal": 1,
    "wet": [
      0.05,
      0.62,
      0.65,
      0.7
    ],
    "macro": [
      0.22,
      0.12,
      0.35,
      0.35
    ],
    "nrm": 1
  },
  "water_dark": {
    "set": "water",
    "tint": 0,
    "color": 16777215,
    "rough": 1,
    "metal": 1,
    "wet": [
      0,
      1,
      0,
      0
    ],
    "macro": [
      0,
      0,
      1,
      0
    ],
    "nrm": 1
  }
}

/** Material used when `getMaterial` receives an unknown catalog name. */
export const FALLBACK_MATERIAL: MaterialDef = {
  "set": "metal",
  "tint": 1,
  "color": 8027520,
  "rough": 1,
  "metal": 1,
  "wet": [
    0,
    0.7,
    0.55,
    0.5
  ],
  "macro": [
    0.14,
    0.1,
    0.8,
    0.2
  ],
  "nrm": 1
}
