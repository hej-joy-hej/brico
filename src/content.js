// Everything a visitor reads about the rollator lives in this file.
// Keys match the part/subassembly keys in public/models/manifest.json
// (the Fusion component name, lower-cased with dashes).
//
// group decides which colour picker controls a part (metal: true gives a fixed part a bare-metal finish):
//   'tubes'   -> the tube colour picker
//   'printed' -> the 3D-printed parts colour picker
//   'fixed'   -> keeps its Fusion appearance colour (fasteners, off-the-shelf parts)
//
// Lines marked TODO are drafts or guesses from the CAD. Fusion lists every custom
// part as "Steel" because no physical material was assigned, so materials are typed here.

export const site = {
  title: 'Brico',
  intro:
    'A rollator frame designed as a platform: drilled tube walls take well nuts, so accessories bolt onto the frame instead of being strapped around it. Rotate the model, open a subassembly, or pick any part to download its STEP and Fusion files.',
};

export const colourGroups = {
  tubes: {
    label: 'Tubes',
    default: '#808e36',
    swatches: ['#808e36', '#2f4f6f', '#b5452f', '#e0b23a', '#d9d6cf', '#222222'],
  },
  printed: {
    label: '3D-printed parts',
    default: '#a8a0d9',
    swatches: ['#a8a0d9', '#f28c6b', '#5fb7a6', '#f2d16b', '#ffffff', '#333333'],
  },
};

export const subassemblies = {
  'front-tubes-assembly': {
    name: 'Front tube assembly',
    description:
      'One side of the frame: the bent side tube, the telescoping handle tube, the hinge slot plates for the fold bracket, and the printed caster fork at the foot. The rollator uses a left and a right copy.',
  },
  'cross-tubes-assembly': {
    name: 'Cross tube assembly',
    description:
      'A straight cross tube with a printed saddle end nut at each end. The saddle ends sit against the side tubes and a through-bolt clamps them in place. The rollator uses three.',
  },
  'fold-bracket-l': {
    name: 'Fold bracket, left',
    description:
      'Two linked plates that pivot on a single bolt. Bracket A bolts to the front tube and bracket B to the rear side tube; rotating the pivot is how the frame folds.',
  },
  'fold-bracket-r': {
    name: 'Fold bracket, right',
    description: 'Mirror of the left fold bracket.',
  },
};

export const parts = {
  'side-tubes': {
    name: 'Side tube',
    group: 'tubes',
    kind: 'Bent tube',
    material: 'Aluminum tube, 1 in OD', // TODO confirm alloy and wall
    description:
      'Bent tube that forms one leg and side rail of the frame. The drilled holes along its length take well nuts, so accessories and the cross tubes bolt directly to it.',
  },
  'cross-tubes': {
    name: 'Cross tube',
    group: 'tubes',
    kind: 'Cut tube',
    material: 'Aluminum tube, 1 in OD', // TODO confirm alloy and wall
    description:
      'Straight tube that connects the left and right sides of the frame. Its drilled holes work the same way as the side tubes, so it is also a mounting rail.',
  },
  'handle-tubes': {
    name: 'Handle tube',
    group: 'fixed',
    metal: true, // bare metal: keeps a metallic finish, doesn't follow the tube colour
    kind: 'Bent tube',
    material: 'Aluminum tube, 7/8 in OD', // TODO confirm
    description:
      'Telescoping tube that carries the handle grip. It slides inside the frame tube and a bicycle seat-post clamp holds it at the chosen height.', // TODO confirm clamp detail
  },
  'flat-end': {
    name: 'Flat end nut',
    group: 'printed',
    kind: '3D printed',
    material: '3D-printed plastic', // TODO filament
    description:
      'Printed insert that plugs the end of a tube and holds a nut, so a bolt can fasten into the open tube end.',
  },
  'saddle-end': {
    name: 'Saddle end nut',
    group: 'printed',
    kind: '3D printed',
    material: '3D-printed plastic', // TODO filament
    description:
      'Printed insert for the end of a cross tube. Its curved face matches the outside of the side tube it butts against, and the captured nut takes the through-bolt that holds the joint together.',
  },
  'wheel-forks': {
    name: 'Front caster fork',
    group: 'printed',
    kind: '3D printed',
    material: '3D-printed plastic', // TODO filament
    description:
      'Fork that holds a front wheel and swivels on the bottom of the front tube. Printed as a stand-in for an injection-moulded part, since off-the-shelf rollator fork listings rarely give their thread specs.',
  },
  'configuration-1': {
    name: 'Wheel',
    group: 'fixed',
    kind: 'Off-the-shelf',
    material: 'Plastic wheel', // TODO
    description: 'Off-the-shelf 6 in rollator wheel, imported into Fusion as a STEP file.', // TODO supplier
  },
  handle: {
    name: 'Handle grip',
    group: 'fixed',
    kind: 'Off-the-shelf', // TODO confirm
    material: 'Rubber',
    description: 'Grip at the top of each handle tube.',
  },
  'hinge-slot': {
    name: 'Hinge slot plate',
    group: 'tubes',
    kind: 'Sheet metal', // TODO confirm process
    material: 'Steel sheet, 1.6 mm', // TODO confirm
    description: 'Flat plate with a slot that guides the fold bracket bolt as the frame folds.',
  },
  'bracket-a-l': {
    name: 'Fold bracket A, left',
    group: 'fixed',
    kind: 'Sheet metal', // TODO confirm process
    material: 'Steel plate, 6.4 mm', // TODO confirm
    description: 'Longer link of the left fold bracket. One end bolts to the front tube; the other end pivots on bracket B.',
  },
  'bracket-a-r': {
    name: 'Fold bracket A, right',
    group: 'fixed',
    kind: 'Sheet metal', // TODO confirm process
    material: 'Steel plate, 6.4 mm', // TODO confirm
    description: 'Mirror of fold bracket A, left.',
  },
  'bracket-b': {
    name: 'Fold bracket B',
    group: 'fixed',
    kind: 'Sheet metal', // TODO confirm process
    material: 'Steel sheet, 1.6 mm', // TODO confirm
    description: 'Shorter link of each fold bracket. Bolts to the rear side tube and pivots on bracket A.',
  },
  // ---- fasteners: grouped by size in the parts lists, largest first (size, then order within it)
  'hex-bolt-ansi-b18-2-1-3-8-16-unc-x-1-5-steel-grade-2-plain': { name: 'Hex bolt 3/8-16 x 1.5', size: '3/8 in', order: 1 },
  'chamfered-bottom-hex-machine-screw-nut-asme-b18-6-3-3-8-16-steel-grade-2h-plain': { name: 'Hex nut 3/8-16', size: '3/8 in', order: 2 },
  'plain-washer-asme-b18-22m-12-n-steel-100-hv-plain': {
    name: 'Washer 3/8',
    size: '3/8 in',
    order: 3,
    description: 'Flat washer for the 3/8 in bolts. The model uses the closest washer in the Fusion library (ASME B18.22M 12 N); the prototype uses 3/8 in washers.',
  },
  'hex-bolt-ansi-b18-2-1-1-4-20-unc-x-3-steel-grade-2-plain': { name: 'Hex bolt 1/4-20 x 3', size: '1/4 in', order: 1 },
  'hex-bolt-ansi-b18-2-1-1-4-20-unc-x-0-5-steel-grade-2-plain': { name: 'Hex bolt 1/4-20 x 0.5', size: '1/4 in', order: 2 },
  'chamfered-bottom-hex-machine-screw-nut-asme-b18-6-3-1-4-20-steel-grade-2h-plain': { name: 'Hex nut 1/4-20', size: '1/4 in', order: 3 },
  'washer-din-433-1-6-4-a-steel-100-hv-plain': {
    name: 'Washer 1/4',
    size: '1/4 in',
    order: 4,
    description: 'Flat washer for the 1/4 in bolts. The model uses the closest washer in the Fusion library (DIN 433-1 6.4 A); the prototype uses 1/4 in washers.',
  },
};

// Fasteners from the Fusion library don't need an entry: anything whose Fusion name
// starts with Hex Bolt / Nut / Washer is shown as a fastener with a shortened name.
export function fallbackPart(fusionName) {
  const isFastener = /bolt|nut|washer|screw/i.test(fusionName);
  const short = fusionName
    .replace(/Chamfered Bottom Hex Machine Screw Nut/i, 'Hex nut')
    .replace(/\s+(Steel|Stainless).*$/i, '')
    .replace(/\s+ANSI B18\.2\.1|\s+ASME B18\.\d+(\.\d+)?M?|\s+DIN 433-1/gi, '')
    .replace(/\s+-\s+/g, ' ')
    .trim();
  const grade = (fusionName.match(/(Steel[^]*)$/i) || [])[1];
  return {
    name: short,
    group: 'fixed',
    kind: isFastener ? 'Fastener' : 'Part',
    material: grade ? grade.replace(/\s+Plain$/i, ', plain finish') : '',
    description: isFastener ? `Standard ${short.split(' ')[0].toLowerCase()} from the Fusion fastener library (${fusionName}).` : '',
  };
}

// How the frame moves. Paths are Fusion occurrence names (see manifest.json "path"/"top").
// The front frame (front tube assemblies, front wheels, cross tubes 2 and 3) stays still.
export const mechanism = {
  fold: {
    // Fold-bracket joint angle, as in Fusion (bracket A relative to bracket B), degrees
    max: 120,
    // Hinge bolt at the top where the rear side tubes meet the front tubes (x, z in mm)
    hinge: [229.8456, 448.9042],
    // Which way the bracket knee breaks: 1 = upward, -1 = downward
    knee: 1,
    // Everything that swings with the rear side tubes. A top-level subassembly brings all its parts.
    rear: [
      'Side Tubes:1',
      'Side Tubes:2',
      'Configuration 1:3',
      'Configuration 1:4',
      'Hex Bolt ANSI B18.2.1 - 1/4-20 UNC x 3 Steel Grade 2 Plain:4',
      'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:5',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 1/4-20 Steel Grade 2H Plain:3',
      'Hex Bolt ANSI B18.2.1 - 1/4-20 UNC x 3 Steel Grade 2 Plain:5',
      'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:6',
      'Hex Bolt ANSI B18.2.1 - 3/8-16 UNC x 1.5 Steel Grade 2 Plain:7',
      'Hex Bolt ANSI B18.2.1 - 3/8-16 UNC x 1.5 Steel Grade 2 Plain:8',
      'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:7',
      'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:9',
      'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:10',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 1/4-20 Steel Grade 2H Plain:4',
      'Cross Tubes Assembly:1',
    ],
    // Bolts and nuts that travel with bracket A (front-tube bolt and the centre pivot)
    bracketAHardware: [
      'Hex Bolt ANSI B18.2.1 - 3/8-16 UNC x 1.5 Steel Grade 2 Plain:10',
      'Hex Bolt ANSI B18.2.1 - 1/4-20 UNC x 0.5 Steel Grade 2 Plain:1',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 3/8-16 Steel Grade 2H Plain:5',
      'Hex Bolt ANSI B18.2.1 - 3/8-16 UNC x 1.5 Steel Grade 2 Plain:12',
      'Hex Bolt ANSI B18.2.1 - 1/4-20 UNC x 0.5 Steel Grade 2 Plain:2',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 1/4-20 Steel Grade 2H Plain:7',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 1/4-20 Steel Grade 2H Plain:6',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 3/8-16 Steel Grade 2H Plain:8',
    ],
    // Bolts and nuts that travel with bracket B (rear-tube bolt)
    bracketBHardware: [
      'Hex Bolt ANSI B18.2.1 - 3/8-16 UNC x 1.5 Steel Grade 2 Plain:9',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 3/8-16 Steel Grade 2H Plain:6',
      'Hex Bolt ANSI B18.2.1 - 3/8-16 UNC x 1.5 Steel Grade 2 Plain:11',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 1/4-20 Steel Grade 2H Plain:5',
      'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 3/8-16 Steel Grade 2H Plain:7',
    ],
  },
  // Front casters: drag a front wheel or fork in the viewer to swivel it about the front tube.
  casters: [
    {
      pivot: [0.0, 0.0], // swivel axis (x, y in mm); vertical in Fusion
      members: [
        'Front Tubes Assembly:1+Wheel Forks:1',
        'Configuration 1:1',
        'Hex Bolt ANSI B18.2.1 - 1/4-20 UNC x 3 Steel Grade 2 Plain:3',
        'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 1/4-20 Steel Grade 2H Plain:1',
        'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:1',
        'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:2',
      ],
    },
    {
      pivot: [0.0, -489.712], // swivel axis (x, y in mm); vertical in Fusion
      members: [
        'Front Tubes Assembly:2+Wheel Forks:1',
        'Configuration 1:2',
        'Hex Bolt ANSI B18.2.1 - 1/4-20 UNC x 3 Steel Grade 2 Plain:2',
        'Chamfered Bottom Hex Machine Screw Nut ASME B18.6.3 - 1/4-20 Steel Grade 2H Plain:2',
        'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:3',
        'Washer DIN 433-1 - 6.4 - A Steel 100 HV Plain:4',
      ],
    },
  ],
  // Cross tubes can be moved to any free pair of facing holes in the side tubes. Holes are found
  // from the side tube model itself (through-holes along its local y axis, radius in mm below).
  crossTubes: {
    assembly: 'Cross Tubes Assembly',
    tube: 'cross-tubes',
    saddle: 'saddle-end',
    rails: ['side-tubes'],
    hole: { rMin: 4, rMax: 6.5 },
  },
  handle: {
    // Handle tubes and grips slide along the front tube. Travel in mm from the modelled position.
    min: -100, // TODO set to the real travel
    max: 100,
    axis: [0.5, 0, 0.866025],
    parts: ['handle-tubes', 'handle'],
  },
};
