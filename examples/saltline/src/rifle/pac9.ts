/**
 * PAC-9 Longshore rifle geometry — port of the original `src/weapons/geometry.js`.
 *
 * Every part is built in weapon-local space (forward is -Z, up is +Y) and
 * merged per material. The original's vertex-colour noise is dropped because
 * the Rasen `<Surface>` materials carry their own baked detail; the silhouette
 * and proportions are unchanged.
 */

import {
  applyWorldUV,
  beveledBox,
  capsuleOutline,
  chamferRect,
  extrudeX,
  extrudeZ,
  latheGeometry,
  mergeGeos,
  roundedCylinder,
  tubeGeometry,
  type Geo,
} from './geometry.ts'

/** Dimensions and attachment points of the PAC-9 Longshore rifle (weapon-local metres). */
export const PAC9_SPEC = {
  name: 'PAC-9 Longshore',
  muzzle: [0, 0, -0.531] as [number, number, number],
  eject: [0.023, 0.004, -0.028] as [number, number, number],
  sightY: 0.069,
  lensF: 0.0285,
  window: [
    [-0.016, 0.057],
    [0.016, 0.057],
    [0.016, 0.0772],
    [0.0122, 0.081],
    [-0.0122, 0.081],
    [-0.016, 0.0772],
  ] as [number, number][],
  magPos: [0, -0.02, -0.0665] as [number, number, number],
  boltTravel: 0.062,
  railTop: 0.0435,
  grip: [0, -0.1, 0.073] as [number, number, number],
  handguard: [0, 0, -0.255] as [number, number, number],
  handguardR: 0.021,
  handlePos: [-0.026, 0.007, -0.078] as [number, number, number],
  squeeze: 0.86,
}

/** Per-material geometry groups that make up the PAC-9 model. */
export interface Pac9Parts {
  ano: Geo
  gun: Geo
  poly: Geo
  plain: Geo
  bolt: Geo
  mag: Geo
  round: Geo
}

/**
 * Builds the complete PAC-9 rifle model, grouped by material (anodised,
 * gunmetal, polymer, plain, bolt, magazine, rounds) and merged into one
 * geometry per group.
 *
 * @returns The merged geometry parts
 */
export function buildPac9Parts(): Pac9Parts {
  // Geometry buckets, one per material group.
  const anoParts: Geo[] = [] // anodized
  const gunParts: Geo[] = [] // gunmetal / phosphate
  const polyParts: Geo[] = [] // polymer
  const boltParts: Geo[] = [] // bolt
  const magParts: Geo[] = [] // magazine
  const roundParts: Geo[] = [] // rounds
  const plainParts: Geo[] = [] // matte / plain

  // Vertex-colour palette from the original `w_()`.
  const colAno: [number, number, number] = [1, 1, 1]
  const colGun: [number, number, number] = [1, 1, 1]
  const colGunBright: [number, number, number] = [5.5, 5.5, 5.7]
  const colGunDark: [number, number, number] = [0.4, 0.4, 0.42]
  const colPoly: [number, number, number] = [1, 1, 1]
  const colPlain: [number, number, number] = [0.022, 0.022, 0.023]
  const bumpAno = 9
  const bumpGun = 5
  const bumpPoly = 0.6
  const colLens: [number, number, number] = [0.012, 0.012, 0.013]
  const colRoundTip: [number, number, number] = [1.25, 0.72, 0.5]

  const g: [number, number][] = [
    [-0.1, -0.02],
    [0.1, -0.02],
    [0.1, 0.027],
    [0.093, 0.034],
    [-0.088, 0.034],
    [-0.1, 0.024],
  ]

  anoParts.push(extrudeX(g, 0, 0.0205, 0.0014, [chamferRect(-0.012, -0.01, 0.06, 0.012, 0.003)], colAno, bumpAno))
  anoParts.push(extrudeX(g, -0.0205, 0, 0.0014, [capsuleOutline(0.032, 0.007, 0.112, 0.0075, 4)], colAno, bumpAno))

  gunParts.push(beveledBox(0.004, 0.036, 0.19, 5e-4, -0.0135, 0.006, 0, undefined, colGunDark))
  gunParts.push(beveledBox(0.004, 0.012, 0.19, 5e-4, 0.0145, 0.022, 0, undefined, colGunDark))
  gunParts.push(beveledBox(0.004, 0.008, 0.19, 5e-4, 0.0145, -0.014, 0, undefined, colGunDark))
  gunParts.push(
    latheGeometry(
      [
        [0, 0.058],
        [0.0128, 0.058],
        [0.0128, 0.099],
        [0, 0.099],
      ],
      16,
      [0.8, 0.8, 0.82]
    )
  )

  anoParts.push(beveledBox(0.009, 0.02, 0.018, 0.003, 0.0225, 0.004, -0.026, [0, -0.35, 0], colAno, bumpAno))
  anoParts.push(
    latheGeometry(
      [
        [0, -0.086],
        [0.0062, -0.086],
        [0.0072, -0.084],
        [0.0072, -0.06],
        [0.0045, -0.057],
        [0, -0.057],
      ],
      12,
      colAno,
      bumpAno,
      0.0215,
      0.012
    )
  )
  gunParts.push(
    latheGeometry(
      [
        [0, -0.094],
        [0.0048, -0.094],
        [0.0055, -0.092],
        [0.0055, -0.086],
        [0, -0.086],
      ],
      12,
      colGunBright,
      0,
      0.0215,
      0.012
    )
  )

  anoParts.push(beveledBox(0.004, 0.012, 0.05, 0.0015, -0.0212, -0.006, -0.055, undefined, colAno, bumpAno))
  anoParts.push(beveledBox(0.004, 0.006, 0.15, 0.0015, -0.0212, 0.0215, 0.012, undefined, colAno, bumpAno))
  anoParts.push(beveledBox(0.003, 0.01, 0.03, 0.001, 0.0212, 0.022, 0.075, undefined, colAno, bumpAno))
  anoParts.push(
    extrudeZ(
      [
        [-0.0078, 0.0335],
        [0.0078, 0.0335],
        [0.0106, 0.0402],
        [-0.0106, 0.0402],
      ],
      -0.096,
      0.397,
      5e-4,
      [],
      colAno,
      0
    )
  )

  const x: [number, number][] = [
    [-0.0102, 0.0398],
    [0.0102, 0.0398],
    [0.0106, 0.0408],
    [0.0084, 0.0435],
    [-0.0084, 0.0435],
    [-0.0106, 0.0408],
  ]
  for (let F = 0; F < 49; F++) {
    const X = -0.094 + F * 0.01
    anoParts.push(extrudeZ(x, X, X + 0.0048, 8e-4, [], colAno, bumpAno))
  }

  const y: [number, number][] = [
    [-0.1, -0.021],
    [0.099, -0.021],
    [0.101, -0.03],
    [0.098, -0.088],
    [0.036, -0.082],
    [0.031, -0.058],
    [-0.03, -0.058],
    [-0.04, -0.066],
    [-0.078, -0.055],
    [-0.1, -0.044],
  ]
  polyParts.push(extrudeX(y, -0.019, 0.019, 0.0014, [], colPoly, bumpPoly))
  polyParts.push(beveledBox(0.043, 0.01, 0.066, 0.002, 0, -0.0835, 0.0668, [-0.095, 0, 0], colPoly, bumpPoly))
  polyParts.push(beveledBox(0.0405, 0.052, 0.005, 8e-4, 0, -0.052, 0.0975, undefined, colPoly, bumpPoly))
  polyParts.push(beveledBox(0.0405, 0.04, 0.005, 8e-4, 0, -0.048, 0.0345, undefined, colPoly, bumpPoly))

  gunParts.push(roundedCylinder(0.0038, 0.0396, 0, -0.031, -0.086, 12, colGunBright))
  gunParts.push(roundedCylinder(0.0038, 0.0396, 0, -0.029, 0.087, 12, colGunBright))
  gunParts.push(roundedCylinder(0.0022, 0.0392, 0, -0.04, -0.012, 8, colGunBright))
  gunParts.push(roundedCylinder(0.0022, 0.0392, 0, -0.032, -0.032, 8, colGunBright))

  for (const F of [-1, 1]) {
    gunParts.push(roundedCylinder(0.0068, 0.004, F * 0.0205, -0.036, -0.048, 14, colGun, bumpGun))
    gunParts.push(beveledBox(0.004, 0.006, 0.024, 0.0015, F * 0.0228, -0.036, -0.036, [0.5, 0, 0], colGun, bumpGun))
  }
  gunParts.push(beveledBox(0.0045, 0.024, 0.013, 0.0015, -0.0212, -0.03, 0.022, undefined, colGun, bumpGun))
  for (let F = 0; F < 4; F++) {
    gunParts.push(beveledBox(0.0012, 0.002, 0.012, 5e-4, -0.0238, -0.021 - F * 0.0045, 0.022, undefined, colGun, bumpGun))
  }

  gunParts.push(roundedCylinder(0.0058, 0.005, 0.0205, -0.042, 0.016, 12, colGun, bumpGun))
  polyParts.push(beveledBox(0.004, 0.004, 0.026, 8e-4, 0.0205, -0.051, 0.016, undefined, colPoly, bumpPoly))
  polyParts.push(beveledBox(0.004, 0.02, 0.004, 8e-4, 0.0205, -0.043, 0.027, undefined, colPoly, bumpPoly))
  polyParts.push(
    extrudeX(
      [
        [0.033, -0.056],
        [0.033, -0.093],
        [0.024, -0.1005],
        [-0.031, -0.1005],
        [-0.041, -0.09],
        [-0.041, -0.06],
      ],
      -0.0085,
      0.0085,
      8e-4,
      [
        [
          [0.028, -0.059],
          [0.028, -0.091],
          [0.022, -0.096],
          [-0.029, -0.096],
          [-0.036, -0.088],
          [-0.036, -0.061],
        ],
      ]
    )
  )
  gunParts.push(
    extrudeX(
      [
        [-0.006, -0.057],
        [0.004, -0.057],
        [0.003, -0.069],
        [0.0065, -0.079],
        [0.01, -0.086],
        [0.0065, -0.088],
        [0.001, -0.081],
        [-0.004, -0.07],
      ],
      -0.0032,
      0.0032,
      8e-4
    )
  )
  polyParts.push(
    extrudeX(
      [
        [-0.038, -0.05],
        [-0.045, -0.074],
        [-0.049, -0.086],
        [-0.049, -0.1],
        [-0.054, -0.112],
        [-0.057, -0.13],
        [-0.064, -0.158],
        [-0.11, -0.152],
        [-0.102, -0.112],
        [-0.096, -0.082],
        [-0.095, -0.064],
        [-0.103, -0.046],
        [-0.08, -0.044],
      ],
      -0.0165,
      0.0165,
      0.005,
      [],
      colPoly,
      bumpPoly
    )
  )

  for (let F = 0; F < 9; F++) {
    const X = -0.078 - F * 0.0082
    const slotZ = -0.073 + (X + 0.078) * 0.26
    polyParts.push(beveledBox(0.0345, 0.0028, 0.03, 0.001, 0, X, slotZ, [-0.25, 0, 0], colPoly, bumpPoly))
  }
  for (let F = 0; F < 7; F++) {
    const X = -0.078 - F * 0.01
    const slotZ = -0.098 + (X + 0.078) * 0.14
    polyParts.push(beveledBox(0.022, 0.0045, 0.006, 0.0015, 0, X, slotZ, [-0.14, 0, 0], colPoly, bumpPoly))
  }
  polyParts.push(beveledBox(0.035, 0.006, 0.05, 0.002, 0, -0.157, -0.087, [0.13, 0, 0], colPoly, bumpPoly))
  gunParts.push(roundedCylinder(0.003, 0.034, 0, -0.15, -0.085, 8, colGunBright))

  const b = PAC9_SPEC.handguardR
  const m = 0.00885
  const A = 0.0028
  const _ = 0.101
  const M = 0.398
  const E: [number, number][] = [
    [_, -m],
    [M, -m],
    [M, m],
    [_, m],
  ]
  for (let F = 0; F < 8; F++) {
    const X: [number, number][][] = []
    if (F === 0 || F === 4 || F === 6) {
      for (let $ = 0; $ < 6; $++) X.push(capsuleOutline(0.13 + $ * 0.047, 0, 0.032, 0.007, 4))
    } else if (F !== 2) {
      for (let $ = 0; $ < 10; $++) {
        const slotX = 0.124 + $ * 0.027
        if (!(F === 3 && slotX > 0.3)) X.push(capsuleOutline(slotX, 0, 0.013, 0.0052, 3))
      }
    }
    const panelGeo = extrudeX(E, b - A, b, 9e-4, X, colAno, bumpAno)
    // rotateZ around the weapon axis
    const cos = Math.cos((F * Math.PI) / 4)
    const sin = Math.sin((F * Math.PI) / 4)
    const v = panelGeo.vertices
    for (let i = 0; i < v.length; i += 3) {
      const px = v[i]
      const py = v[i + 1]
      v[i] = px * cos - py * sin
      v[i + 1] = px * sin + py * cos
    }
    const nrm = panelGeo.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const px = nrm[i]
        const py = nrm[i + 1]
        nrm[i] = px * cos - py * sin
        nrm[i + 1] = px * sin + py * cos
      }
    }
    anoParts.push(panelGeo)
    const spokeAngle = ((F + 0.5) * Math.PI) / 4
    anoParts.push(
      latheGeometry(
        [
          [0, _],
          [0.003, _],
          [0.003, M],
          [0, M],
        ],
        8,
        colAno,
        0,
        Math.cos(spokeAngle) * 0.0197,
        Math.sin(spokeAngle) * 0.0197
      )
    )
  }

  anoParts.push(
    extrudeZ(
      [
        [-0.0088, 0.02],
        [0.0088, 0.02],
        [0.0106, 0.029],
        [0.0082, 0.0338],
        [-0.0082, 0.0338],
        [-0.0106, 0.029],
      ],
      0.1012,
      0.3978,
      0.0012,
      [],
      colAno,
      bumpAno
    )
  )
  anoParts.push(
    latheGeometry(
      [
        [0.016, 0.096],
        [0.0238, 0.096],
        [0.0243, 0.0966],
        [0.0243, 0.106],
        [0.0232, 0.1075],
        [0.016, 0.1075],
      ],
      24,
      colAno,
      bumpAno
    )
  )
  anoParts.push(
    latheGeometry(
      [
        [0.018, 0.3985],
        [0.0224, 0.3985],
        [0.0224, 0.4003],
        [0.0218, 0.401],
        [0.018, 0.401],
        [0.018, 0.3985],
      ],
      8,
      colAno,
      bumpAno
    )
  )

  for (const F of [-1, 1]) {
    for (const X of [0.112, 0.126]) {
      gunParts.push(roundedCylinder(0.0024, 0.0024, F * 0.0212, -0.004, X, 10, colGunBright))
    }
  }
  for (const F of [0.115, 0.215, 0.3, 0.385]) {
    for (const X of [-1, 1]) {
      const geo = latheGeometry(
        [
          [0, -8e-4],
          [0.0017, -8e-4],
          [0.002, -4e-4],
          [0.002, 6e-4],
          [0, 6e-4],
        ],
        8,
        colGunBright,
        0
      )
      // rotateX(PI/2) then translate
      const v = geo.vertices
      for (let i = 0; i < v.length; i += 3) {
        const py = v[i + 1]
        const pz = v[i + 2]
        v[i + 1] = py * Math.cos(Math.PI / 2) - pz * Math.sin(Math.PI / 2)
        v[i + 2] = py * Math.sin(Math.PI / 2) + pz * Math.cos(Math.PI / 2)
        v[i] += X * 0.0098
        v[i + 1] += 0.0312
        v[i + 2] += -F
      }
      const nrm = geo.normals
      if (nrm) {
        for (let i = 0; i < nrm.length; i += 3) {
          const py = nrm[i + 1]
          const pz = nrm[i + 2]
          nrm[i + 1] = py * Math.cos(Math.PI / 2) - pz * Math.sin(Math.PI / 2)
          nrm[i + 2] = py * Math.sin(Math.PI / 2) + pz * Math.cos(Math.PI / 2)
        }
      }
      gunParts.push(geo)
    }
  }

  {
    const X: Geo[] = [
      extrudeZ(
        [
          [-0.0078, 0.0206],
          [0.0078, 0.0206],
          [0.0106, 0.0242],
          [-0.0106, 0.0242],
        ],
        0.318,
        0.396,
        5e-4,
        [],
        colAno,
        0
      ),
    ]
    for (let bladeGeo = 0; bladeGeo < 8; bladeGeo++) {
      const bladeZ = 0.319 + bladeGeo * 0.01
      X.push(
        extrudeZ(
          x.map(($) => [$[0], $[1] - 0.016] as [number, number]),
          bladeZ,
          bladeZ + 0.0048,
          5e-4,
          [],
          colAno,
          bumpAno
        )
      )
    }
    for (const bladeGeo of X) {
      const cos = Math.cos(Math.PI / 4)
      const sin = Math.sin(Math.PI / 4)
      const v = bladeGeo.vertices
      for (let i = 0; i < v.length; i += 3) {
        const px = v[i]
        const py = v[i + 1]
        v[i] = px * cos - py * sin
        v[i + 1] = px * sin + py * cos
      }
      const nrm = bladeGeo.normals
      if (nrm) {
        for (let i = 0; i < nrm.length; i += 3) {
          const px = nrm[i]
          const py = nrm[i + 1]
          nrm[i] = px * cos - py * sin
          nrm[i + 1] = px * sin + py * cos
        }
      }
      anoParts.push(bladeGeo)
    }
  }
  {
    const F: Geo[] = []
    for (let X = 0; X < 4; X++) {
      const bladeGeo = 0.352 + X * 0.01
      F.push(
        extrudeZ(
          x.map((bladeZ) => [bladeZ[0], bladeZ[1] - 0.016] as [number, number]),
          bladeGeo,
          bladeGeo + 0.0048,
          5e-4
        )
      )
    }
    F.push(
      extrudeZ(
        [
          [-0.0078, 0.0206],
          [0.0078, 0.0206],
          [0.0106, 0.0242],
          [-0.0106, 0.0242],
        ],
        0.35,
        0.392,
        5e-4,
        [],
        colAno,
        0
      )
    )
    for (const X of F) {
      const cos = Math.cos(Math.PI)
      const sin = Math.sin(Math.PI)
      const v = X.vertices
      for (let i = 0; i < v.length; i += 3) {
        const px = v[i]
        const py = v[i + 1]
        v[i] = px * cos - py * sin
        v[i + 1] = px * sin + py * cos
      }
      const nrm = X.normals
      if (nrm) {
        for (let i = 0; i < nrm.length; i += 3) {
          const px = nrm[i]
          const py = nrm[i + 1]
          nrm[i] = px * cos - py * sin
          nrm[i + 1] = px * sin + py * cos
        }
      }
      anoParts.push(X)
    }
  }

  polyParts.push(
    extrudeX(
      [
        [0.35, -0.026],
        [0.392, -0.026],
        [0.388, -0.036],
        [0.372, -0.05],
        [0.362, -0.05],
        [0.354, -0.036],
      ],
      -0.011,
      0.011,
      0.003,
      [],
      colPoly,
      bumpPoly
    )
  )
  polyParts.push(
    extrudeX(
      [
        [0.2395, -0.0215],
        [0.2725, -0.0215],
        [0.2725, -0.03],
        [0.27, -0.092],
        [0.2665, -0.0965],
        [0.2455, -0.0975],
        [0.242, -0.093],
        [0.2395, -0.03],
      ],
      -0.014,
      0.014,
      0.0045,
      [],
      colPoly,
      bumpPoly
    )
  )
  for (let F = 0; F < 6; F++) {
    polyParts.push(beveledBox(0.0292, 0.0022, 0.0315, 8e-4, 0, -0.04 - F * 0.0085, 0.256 - F * 3e-4, undefined, colPoly, bumpPoly))
  }
  polyParts.push(beveledBox(0.03, 0.005, 0.04, 0.0015, 0, -0.024, 0.256, undefined, colPoly, bumpPoly))
  gunParts.push(roundedCylinder(0.003, 0.031, 0, -0.025, 0.256, 10, colGunBright))

  gunParts.push(
    latheGeometry(
      [
        [0.0115, 0.095],
        [0.0115, 0.15],
        [0.0095, 0.153],
        [0.0095, 0.285],
        [0.009, 0.288],
        [0.009, 0.322],
        [0.0086, 0.326],
        [0.0086, 0.435],
        [0.0092, 0.437],
        [0.0092, 0.453],
        [0.0075, 0.455],
        [0.0075, 0.461],
      ],
      20,
      colGun,
      bumpGun
    )
  )
  gunParts.push(
    latheGeometry(
      [
        [0.0092, 0.286],
        [0.0135, 0.286],
        [0.0142, 0.2875],
        [0.0142, 0.3165],
        [0.0135, 0.318],
        [0.0092, 0.318],
      ],
      16,
      colGun,
      bumpGun
    )
  )
  gunParts.push(beveledBox(0.014, 0.009, 0.03, 0.002, 0, 0.0145, 0.302, undefined, colGun, bumpGun))
  gunParts.push(
    latheGeometry(
      [
        [0, 0.1],
        [0.0026, 0.1],
        [0.0026, 0.3],
        [0, 0.3],
      ],
      8,
      colGunBright,
      0,
      0,
      0.0172
    )
  )
  gunParts.push(roundedCylinder(0.002, 0.0145, 0, 0.012, 0.308, 6, colGunBright))
  gunParts.push(
    latheGeometry(
      [
        [0.0075, 0.459],
        [0.0108, 0.459],
        [0.0116, 0.4605],
        [0.0116, 0.477],
        [0.011, 0.478],
        [0.0052, 0.478],
      ],
      20,
      colGun,
      bumpGun
    )
  )
  gunParts.push(
    latheGeometry(
      [
        [0.0052, 0.477],
        [0.0052, 0.517],
      ],
      12,
      colGunDark
    )
  )
  for (const F of [0.4865, 0.4965, 0.5065]) {
    gunParts.push(
      latheGeometry(
        [
          [0.0052, F - 0.0019],
          [0.011, F - 0.0019],
          [0.0116, F - 0.0012],
          [0.0116, F + 0.0012],
          [0.011, F + 0.0019],
          [0.0052, F + 0.0019],
        ],
        20,
        colGun,
        bumpGun
      )
    )
  }
  gunParts.push(
    latheGeometry(
      [
        [0.0052, 0.5145],
        [0.011, 0.5145],
        [0.0116, 0.5155],
        [0.0116, 0.527],
        [0.0102, 0.5305],
        [0.0048, 0.5305],
        [0.0036, 0.526],
        [0.0036, 0.495],
      ],
      20,
      colGun,
      bumpGun,
      0,
      0,
      (F, _axial, baseColor) => (F < 0.0047 ? [0.25, 0.25, 0.25] : baseColor)
    )
  )
  for (const F of [-1, 1]) {
    gunParts.push(beveledBox(0.0125, 0.0042, 0.042, 0.0012, 0, F * 0.0096, 0.496, undefined, colGun, bumpGun))
  }
  for (let F = 0; F < 3; F++) {
    gunParts.push(roundedCylinder(0.0016, 0.0236, 0, 0, 0.4675 + F * 0.0035, 6, colGunDark))
  }

  anoParts.push(
    latheGeometry(
      [
        [0, -0.292],
        [0.0142, -0.292],
        [0.0148, -0.2905],
        [0.0148, -0.1],
      ],
      20,
      colAno,
      bumpAno
    )
  )
  anoParts.push(
    latheGeometry(
      [
        [0.0148, -0.122],
        [0.0185, -0.122],
        [0.0195, -0.1205],
        [0.0195, -0.1115],
        [0.0185, -0.11],
        [0.0148, -0.11],
      ],
      12,
      colAno,
      bumpAno * 1.5
    )
  )

  {
    const F: [number, number][] = [
      [-0.019, -0.024],
      [0.019, -0.024],
      [0.021, -0.018],
      [0.021, 0.018],
      [0.016, 0.024],
      [-0.016, 0.024],
      [-0.021, 0.018],
      [-0.021, 0.006],
      [-0.036, 0.004],
      [-0.04, -0.002],
      [-0.04, -0.014],
      [-0.034, -0.02],
      [-0.021, -0.02],
    ]
    const X: [number, number][] = [
      [-0.025, -0.014],
      [-0.025, -0.002],
      [-0.033, -5e-4],
      [-0.036, -0.004],
      [-0.036, -0.012],
      [-0.032, -0.016],
    ]
    gunParts.push(extrudeZ(F, -0.1095, -0.1045, 8e-4, [X]))
  }

  polyParts.push(
    extrudeX(
      [
        [-0.146, 0.024],
        [-0.3, 0.024],
        [-0.331, 0.014],
        [-0.334, -0.086],
        [-0.318, -0.101],
        [-0.29, -0.096],
        [-0.232, -0.04],
        [-0.146, -0.024],
      ],
      -0.019,
      0.019,
      0.004,
      [
        [
          [-0.262, -0.036],
          [-0.306, -0.036],
          [-0.306, -0.074],
          [-0.292, -0.074],
        ],
      ]
    )
  )
  polyParts.push(beveledBox(0.033, 0.016, 0.118, 0.006, 0, 0.031, -0.232))
  for (const F of [-0.196, -0.268]) {
    gunParts.push(roundedCylinder(0.0032, 0.035, 0, 0.03, F, 8))
  }
  polyParts.push(beveledBox(0.012, 0.012, 0.04, 0.003, 0, -0.033, -0.19, [0.2, 0, 0]))
  plainParts.push(beveledBox(0.037, 0.12, 0.011, 0.004, 0, -0.04, -0.3395, undefined, colPlain, 0))
  for (let F = 0; F < 9; F++) {
    plainParts.push(beveledBox(0.031, 0.004, 0.003, 0.001, 0, 0.004 - F * 0.011, -0.3455, undefined, colPlain, 0))
  }
  for (const F of [-1, 1]) {
    gunParts.push(roundedCylinder(0.0065, 0.003, F * 0.0195, -0.06, -0.318, 12, colGunBright))
  }

  const sightY = PAC9_SPEC.sightY
  const windowPts = PAC9_SPEC.window
  anoParts.push(beveledBox(0.03, 0.0092, 0.04, 0.0016, 0, 0.048, 0.021, undefined, colAno, bumpAno))
  anoParts.push(beveledBox(0.0045, 0.0085, 0.034, 0.001, -0.0162, 0.0452, 0.021, undefined, colAno, bumpAno))
  for (const F of [0.009, 0.033]) {
    gunParts.push(roundedCylinder(0.004, 0.0042, -0.02, 0.0452, F, 6, colGunBright))
    gunParts.push(roundedCylinder(0.003, 0.0022, 0.016, 0.0452, F, 10, colGunBright))
  }
  const sightHousingProfile: [number, number][] = [
    [-0.0192, 0.0525],
    [0.0192, 0.0525],
    [0.0192, 0.0788],
    [0.0138, 0.0842],
    [-0.0138, 0.0842],
    [-0.0192, 0.0788],
  ]
  anoParts.push(extrudeZ(sightHousingProfile, 0.008, 0.034, 0.001, [windowPts], colAno, bumpAno))
  plainParts.push(
    extrudeZ(
      windowPts.map((F) => [F[0] * 1.004, (F[1] - sightY) * 1.004 + sightY] as [number, number]),
      0.0078,
      0.0342,
      0,
      [windowPts.map((F) => [F[0] * 0.982, (F[1] - sightY) * 0.982 + sightY] as [number, number])],
      colLens,
      0
    )
  )
  const railProfile: [number, number][] = [
    [-0.0204, 0.06],
    [-0.0204, 0.0792],
    [-0.0143, 0.0854],
    [0.0143, 0.0854],
    [0.0204, 0.0792],
    [0.0204, 0.06],
    [0.0193, 0.06],
    [0.0193, 0.0788],
    [0.0138, 0.0843],
    [-0.0138, 0.0843],
    [-0.0193, 0.0788],
    [-0.0193, 0.06],
  ]
  anoParts.push(extrudeZ(railProfile, 0.029, 0.038, 3e-4, [], colAno, bumpAno))
  {
    const geo = latheGeometry(
      [
        [0, -0.006],
        [0.0052, -0.006],
        [0.0058, -0.0054],
        [0.0058, 0.0036],
        [0.0052, 0.0042],
        [0, 0.0042],
      ],
      14,
      colGun,
      bumpGun
    )
    // rotateY(PI/2) then translate
    const v = geo.vertices
    for (let i = 0; i < v.length; i += 3) {
      const px = v[i]
      const pz = v[i + 2]
      v[i] = pz
      v[i + 2] = -px
      v[i] += 0.0222
      v[i + 1] += 0.0625
      v[i + 2] += -0.021
    }
    const nrm = geo.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const px = nrm[i]
        const pz = nrm[i + 2]
        nrm[i] = pz
        nrm[i + 2] = -px
      }
    }
    gunParts.push(geo)
  }
  for (const point of [0.0165, 0.0245]) {
    plainParts.push(beveledBox(0.0022, 0.0055, 0.0055, 9e-4, -0.0196, 0.064, point, undefined, colPlain, 0))
  }
  for (const point of [0.012, 0.03]) {
    for (const X of [-1, 1]) {
      gunParts.push(roundedCylinder(0.0016, 0.0012, X * 0.0195, 0.0555, point, 8, colGunBright))
    }
  }
  plainParts.push(beveledBox(0.009, 0.0026, 0.006, 6e-4, 0, 0.058, 0.0115, undefined, colLens, 0))
  for (const [point, X] of [
    [0.0128, 0.0548],
    [-0.0128, 0.0548],
  ]) {
    const geo = latheGeometry(
      [
        [0, -6e-4],
        [0.0019, -6e-4],
        [0.0022, -2e-4],
        [0.0022, 7e-4],
        [0, 7e-4],
      ],
      10,
      colGunBright,
      0,
      point,
      X
    )
    const v = geo.vertices
    for (let i = 0; i < v.length; i += 3) v[i + 2] += -0.008 + 1e-4
    gunParts.push(geo)
  }
  {
    const geo = latheGeometry(
      [
        [0, -0.001],
        [0.0026, -0.001],
        [0.003, -5e-4],
        [0.003, 0.0012],
        [0, 0.0012],
      ],
      12,
      colGunBright,
      0
    )
    const v = geo.vertices
    for (let i = 0; i < v.length; i += 3) {
      const py = v[i + 1]
      const pz = v[i + 2]
      v[i + 1] = py * Math.cos(Math.PI / 2) - pz * Math.sin(Math.PI / 2)
      v[i + 2] = py * Math.sin(Math.PI / 2) + pz * Math.cos(Math.PI / 2)
      v[i] += 0.009
      v[i + 1] += 0.0842
      v[i + 2] += -0.014
    }
    const nrm = geo.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const py = nrm[i + 1]
        const pz = nrm[i + 2]
        nrm[i + 1] = py * Math.cos(Math.PI / 2) - pz * Math.sin(Math.PI / 2)
        nrm[i + 2] = py * Math.sin(Math.PI / 2) + pz * Math.cos(Math.PI / 2)
      }
    }
    gunParts.push(geo)
  }
  plainParts.push(beveledBox(0.0012, 2e-4, 0.0044, 5e-5, 0.009, 0.0855, 0.014, undefined, colLens, 0))
  plainParts.push(
    extrudeZ(
      windowPts,
      0.0304,
      0.0318,
      0,
      [windowPts.map((point) => [point[0] * 0.955, (point[1] - sightY) * 0.955 + sightY] as [number, number])],
      colLens,
      0
    )
  )

  for (const [F, X] of [
    [-0.03, 1],
    [0.372, -1],
  ]) {
    gunParts.push(beveledBox(0.021, 0.0075, 0.03, 0.0015, 0, 0.0472, F, undefined, colGun, bumpGun))
    gunParts.push(beveledBox(0.0125, 0.004, 0.036, 0.001, 0, 0.0527, F + X * 0.004, undefined, colGun, bumpGun))
    gunParts.push(roundedCylinder(0.0028, 0.024, 0, 0.0505, F - X * 0.013, 8, colGun))
    gunParts.push(beveledBox(0.004, 0.006, 0.006, 0.001, X * 0.0125, 0.0475, F, undefined, colGun, bumpGun))
    gunParts.push(roundedCylinder(0.0042, 0.0045, -0.0125, 0.0475, F + 0.006, 8, colGunBright))
  }
  {
    const geo = latheGeometry(
      [
        [0.0016, -0.0012],
        [0.0034, -0.0012],
        [0.0038, -8e-4],
        [0.0038, 8e-4],
        [0.0034, 0.0012],
        [0.0016, 0.0012],
        [0.0016, -0.0012],
      ],
      12,
      colGun,
      bumpGun
    )
    const v = geo.vertices
    for (let i = 0; i < v.length; i += 3) {
      const py = v[i + 1]
      const pz = v[i + 2]
      v[i + 1] = py * Math.cos(Math.PI / 2) - pz * Math.sin(Math.PI / 2)
      v[i + 2] = py * Math.sin(Math.PI / 2) + pz * Math.cos(Math.PI / 2)
      v[i + 1] += 0.0553
      v[i + 2] += 0.016
    }
    const nrm = geo.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const py = nrm[i + 1]
        const pz = nrm[i + 2]
        nrm[i + 1] = py * Math.cos(Math.PI / 2) - pz * Math.sin(Math.PI / 2)
        nrm[i + 2] = py * Math.sin(Math.PI / 2) + pz * Math.cos(Math.PI / 2)
      }
    }
    gunParts.push(geo)
  }
  gunParts.push(roundedCylinder(0.0048, 0.005, 0.015, 0.049, -0.036, 12, colGun, bumpGun))
  for (let F = 0; F < 6; F++) {
    gunParts.push(
      beveledBox(
        0.0044,
        0.001,
        0.001,
        3e-4,
        0.015,
        0.049 + Math.sin(F * 1.047) * 0.0046,
        -0.036 + Math.cos(F * 1.047) * 0.0046,
        undefined,
        colGun,
        bumpGun
      )
    )
  }
  anoParts.push(beveledBox(0.016, 0.005, 0.02, 0.0012, 0, 0.0355, -0.098, undefined, colAno, bumpAno))
  gunParts.push(beveledBox(0.01, 0.003, 0.008, 8e-4, 0, 0.0392, -0.0985, undefined, colGun, bumpGun))
  for (let F = 0; F < 4; F++) {
    gunParts.push(beveledBox(0.0092, 8e-4, 0.001, 3e-4, 0, 0.0409, -0.0958 - F * 0.0018, undefined, colGun, bumpGun))
  }

  const bracketX = -0.0267
  const bracketY = 0.0267
  gunParts.push(
    latheGeometry(
      [
        [0, 0.308],
        [0.0095, 0.308],
        [0.0108, 0.3095],
        [0.0108, 0.322],
        [0.0118, 0.323],
        [0.0118, 0.378],
        [0.0128, 0.38],
        [0.0142, 0.382],
        [0.0142, 0.404],
        [0.0136, 0.406],
        [0.0142, 0.408],
        [0.0142, 0.412],
        [0.0128, 0.4135],
        [0.0118, 0.4135],
        [0.0112, 0.409],
      ],
      18,
      colGun,
      bumpGun,
      bracketX,
      bracketY
    )
  )
  gunParts.push(
    latheGeometry(
      [
        [0.0112, 0.409],
        [0, 0.409],
      ],
      18,
      [0.35, 0.4, 0.45],
      0,
      bracketX,
      bracketY
    )
  )
  for (let F = 0; F < 5; F++) {
    gunParts.push(
      latheGeometry(
        [
          [0.0118, 0.33 + F * 0.008],
          [0.0124, 0.3305 + F * 0.008],
          [0.0124, 0.3335 + F * 0.008],
          [0.0118, 0.334 + F * 0.008],
        ],
        18,
        colGun,
        bumpGun,
        bracketX,
        bracketY
      )
    )
  }
  {
    const F = beveledBox(0.02, 0.008, 0.04, 0.0012, 0, 0.028, 0.352, undefined, colGun, bumpGun)
    const cos = Math.cos(Math.PI / 4)
    const sin = Math.sin(Math.PI / 4)
    const v = F.vertices
    for (let i = 0; i < v.length; i += 3) {
      const px = v[i]
      const py = v[i + 1]
      v[i] = px * cos - py * sin
      v[i + 1] = px * sin + py * cos
    }
    const nrm = F.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const px = nrm[i]
        const py = nrm[i + 1]
        nrm[i] = px * cos - py * sin
        nrm[i + 1] = px * sin + py * cos
      }
    }
    gunParts.push(F)
  }
  {
    const F = roundedCylinder(0.004, 0.006, 0.0135, 0.028, 0.352, 8, colGunBright)
    const cos = Math.cos(Math.PI / 4)
    const sin = Math.sin(Math.PI / 4)
    const v = F.vertices
    for (let i = 0; i < v.length; i += 3) {
      const px = v[i]
      const py = v[i + 1]
      v[i] = px * cos - py * sin
      v[i + 1] = px * sin + py * cos
    }
    const nrm = F.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const px = nrm[i]
        const py = nrm[i + 1]
        nrm[i] = px * cos - py * sin
        nrm[i + 1] = px * sin + py * cos
      }
    }
    gunParts.push(F)
  }
  plainParts.push(beveledBox(0.0185, 0.0065, 0.07, 0.0025, 0, 0.0468, 0.214, undefined, colPlain, 0))
  for (let F = 0; F < 6; F++) {
    plainParts.push(beveledBox(0.014, 0.0012, 0.004, 5e-4, 0, 0.0503, 0.192 + F * 0.009, undefined, colPlain, 0))
  }

  const slingTube = tubeGeometry(
    [
      [bracketX, bracketY, -0.308],
      [bracketX - 0.001, bracketY + 0.002, -0.296],
      [-0.0265, 0.0235, -0.284],
      [-0.0255, 0.0215, -0.272],
      [-0.0235, 0.027, -0.262],
      [-0.016, 0.04, -0.256],
      [-0.007, 0.0465, -0.252],
      [-0.002, 0.047, -0.247],
    ],
    0.0018,
    6,
    colPlain
  )
  plainParts.push(slingTube)
  for (const F of [
    [-0.0262, 0.0228, 0.28],
    [-0.0242, 0.0255, 0.265],
  ]) {
    const X = beveledBox(0.0065, 0.0026, 0.0035, 8e-4, 0, 0, 0, undefined, [0.03, 0.03, 0.03], 0)
    const cos = Math.cos(Math.PI / 4)
    const sin = Math.sin(Math.PI / 4)
    const v = X.vertices
    for (let i = 0; i < v.length; i += 3) {
      const px = v[i]
      const py = v[i + 1]
      v[i] = px * cos - py * sin
      v[i + 1] = px * sin + py * cos
      v[i] += F[0]
      v[i + 1] += F[1]
      v[i + 2] += -F[2]
    }
    const nrm = X.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const px = nrm[i]
        const py = nrm[i + 1]
        nrm[i] = px * cos - py * sin
        nrm[i + 1] = px * sin + py * cos
      }
    }
    plainParts.push(X)
  }

  boltParts.push(
    latheGeometry(
      [
        [0, -0.058],
        [0.0118, -0.058],
        [0.0124, -0.057],
        [0.0124, -0.01],
        [0.0116, -0.008],
        [0.0116, -0.002],
        [0.0124, 0],
        [0.0124, 0.046],
        [0.0105, 0.048],
        [0.0105, 0.056],
        [0.0062, 0.056],
        [0.0062, 0.06],
        [0, 0.06],
      ],
      16,
      [7, 7, 7.2],
      0,
      0,
      0.001
    )
  )
  for (let F = 0; F < 5; F++) {
    boltParts.push(beveledBox(0.0015, 0.008, 0.003, 5e-4, 0.0122, 0.001, 0.01 + F * 0.007, undefined, [1.2, 1.2, 1.2], 0))
  }
  boltParts.push(beveledBox(0.012, 0.0055, 0.014, 0.0015, -0.0165, 0.007, 0.078, undefined, colGun, bumpGun))
  {
    const F = latheGeometry(
      [
        [0, -0.009],
        [0.0045, -0.009],
        [0.0056, -0.0078],
        [0.0056, -0.003],
        [0.0048, -0.002],
        [0.0048, 0.002],
        [0.0056, 0.003],
        [0.0056, 0.0078],
        [0.0045, 0.009],
        [0, 0.009],
      ],
      12,
      colGun,
      bumpGun
    )
    const v = F.vertices
    for (let i = 0; i < v.length; i += 3) {
      const px = v[i]
      const pz = v[i + 2]
      v[i] = pz
      v[i + 2] = -px
      v[i] += -0.031
      v[i + 1] += 0.007
      v[i + 2] += -0.078
    }
    const nrm = F.normals
    if (nrm) {
      for (let i = 0; i < nrm.length; i += 3) {
        const px = nrm[i]
        const pz = nrm[i + 2]
        nrm[i] = pz
        nrm[i + 2] = -px
      }
    }
    boltParts.push(F)
  }

  const D = (F: number) => 1.5 * Math.pow(Math.max(0, F - 0.07), 2)
  const C = (F: number) => 3 * Math.max(0, F - 0.07)
  const j: [number, number][] = []
  const N = 0.212
  const Q = 12
  for (let F = 0; F <= Q; F++) {
    const X = -0.004 + ((N + 0.004) * F) / Q
    j.push([D(X) + 0.0298, -X])
  }
  for (let F = Q; F >= 0; F--) {
    const X = -0.004 + ((N + 0.004) * F) / Q
    j.push([D(X) - 0.0298, -X])
  }
  magParts.push(extrudeX(j, -0.0113, 0.0113, 0.002, [], [1, 1, 1], 0.25))
  for (let F = 0; F < 8; F++) {
    const X = 0.082 + F * 0.0155
    magParts.push(beveledBox(0.0246, 0.0058, 0.05, 0.0016, 0, -X, D(X), [Math.atan(C(X)), 0, 0], [1, 1, 1], 0.3))
  }
  for (let F = 0; F < 10; F++) {
    const X = 0.078 + F * 0.013
    magParts.push(beveledBox(0.012, 0.011, 0.004, 0.001, 0, -X, D(X) + 0.0302, [Math.atan(C(X)), 0, 0], [1, 1, 1], 0.3))
  }
  magParts.push(beveledBox(0.027, 0.009, 0.068, 0.003, 0, -N - 0.003, D(N) + 0.001, [Math.atan(C(N)), 0, 0], [1, 1, 1], 0.3))
  magParts.push(beveledBox(0.01, 0.004, 0.012, 0.001, 0, -N - 0.008, D(N) - 0.01, [Math.atan(C(N)), 0, 0], [0.6, 0.6, 0.6], 0))
  magParts.push(beveledBox(0.003, 0.006, 0.04, 0.001, -0.0085, 0.0045, 0.004, undefined, [1, 1, 1], 0.3))
  magParts.push(beveledBox(0.003, 0.006, 0.04, 0.001, 0.0085, 0.0045, 0.004, undefined, [1, 1, 1], 0.3))

  roundParts.push(
    latheGeometry(
      [
        [0, -0.02],
        [0.004, -0.02],
        [0.0047, -0.019],
        [0.0047, 0.01],
        [0.0034, 0.014],
        [0.0034, 0.018],
      ],
      12,
      [1, 1, 1],
      0,
      0.002,
      0.0062
    )
  )
  roundParts.push(
    latheGeometry(
      [
        [0.003, 0.018],
        [0.0029, 0.024],
        [0.0022, 0.03],
        [0.001, 0.0345],
        [0, 0.0352],
      ],
      12,
      colRoundTip,
      0,
      0.002,
      0.0062
    )
  )
  roundParts.push(
    latheGeometry(
      [
        [0, -0.02],
        [0.004, -0.02],
        [0.0047, -0.019],
        [0.0047, 0.01],
      ],
      10,
      [0.8, 0.8, 0.8],
      0,
      -0.003,
      5e-4
    )
  )

  const parts: Pac9Parts = {
    ano: mergeGeos(anoParts),
    gun: mergeGeos(gunParts),
    poly: mergeGeos(polyParts),
    plain: mergeGeos(plainParts),
    bolt: mergeGeos(boltParts),
    mag: mergeGeos(magParts),
    round: mergeGeos(roundParts),
  }

  // Narrow the grip area (the original's squeeze pass).
  for (const key of ['ano', 'gun', 'poly', 'plain', 'bolt'] as const) {
    const geo = parts[key]
    const v = geo.vertices
    for (let i = 0; i < v.length; i += 3) {
      if (v[i + 2] > -0.1002 && v[i + 1] < 0.0341) {
        v[i] *= PAC9_SPEC.squeeze
      }
    }
  }

  for (const key of ['ano', 'gun', 'poly', 'plain', 'bolt', 'mag', 'round'] as const) {
    applyWorldUV(parts[key])
  }

  return parts
}
