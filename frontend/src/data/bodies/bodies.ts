import type {
  BodyInfo,
  BodySlug,
  Dispute,
  Feature,
  FactStatus,
  NotableMoon,
  NumericFact,
  TextFact,
  Unit
} from './schema';

const NSSDCA = '2026-11-13';
const JPL = '2026-11-30';
const NASA = '2026-11-30';

const key = (slug: BodySlug, rest: string) => `bodyInfo.bodies.${slug}.${rest}`;
const ANTIQUITY = 'bodyInfo.antiquity';

interface NumOpts {
  asOf?: string;
  derived?: boolean;
  qualifierKey?: string;
  dispute?: Dispute;
  alternates?: NumericFact['alternates'];
}

const num = (
  value: number | null,
  unit: Unit,
  status: FactStatus,
  sources: string[],
  opts: NumOpts = {}
): NumericFact => ({
  kind: 'number',
  value,
  unit,
  status,
  sources,
  asOf: opts.asOf ?? NSSDCA,
  ...(opts.derived ? { derived: true } : {}),
  ...(opts.qualifierKey ? { qualifierKey: opts.qualifierKey } : {}),
  ...(opts.dispute ? { dispute: opts.dispute } : {}),
  ...(opts.alternates ? { alternates: opts.alternates } : {})
});

const text = (
  textKey: string | null,
  status: FactStatus,
  sources: string[],
  extra: Partial<TextFact> = {}
): TextFact => ({ kind: 'text', textKey, status, sources, asOf: NASA, ...extra });

const feature = (
  slug: BodySlug,
  id: string,
  status: FactStatus,
  sources: string[],
  extra: Partial<Feature> = {}
): Feature => ({
  id,
  titleKey: key(slug, `features.${id}.title`),
  textKey: key(slug, `features.${id}.text`),
  asOf: NASA,
  status,
  sources,
  ...extra
});

const moon = (
  slug: BodySlug,
  id: string,
  status: FactStatus,
  sources: string[],
  extra: Partial<NotableMoon> = {}
): NotableMoon => ({
  id,
  titleKey: key(slug, `moons.${id}.title`),
  textKey: key(slug, `moons.${id}.text`),
  asOf: NASA,
  status,
  sources,
  ...extra
});

const satelliteCount = (
  value: number,
  status: FactStatus,
  nssdca: number,
  extra: Partial<NumOpts> = {}
): NumericFact =>
  num(value, 'count', status, ['jpl-sats', 'nssdca-planets'], {
    asOf: JPL,
    alternates: [{ value: nssdca, sourceId: 'nssdca-planets', asOf: NSSDCA }],
    ...(value !== nssdca
      ? { dispute: { noteKey: 'bodyInfo.satellitesNote', furtherReading: ['jpl-sats', 'nssdca-planets'] } }
      : {}),
    ...extra
  });

const ancient = (extra: Partial<TextFact> = {}): TextFact =>
  text(ANTIQUITY, 'well-supported', ['nasa-saturn', 'nasa-venus'], { year: null, discoverers: [], ...extra });

const GAS_GIANT_DIAMETER = { qualifierKey: 'bodyInfo.qualifier.oneBar' };

export const BODIES: BodyInfo[] = [
  {
    slug: 'sun',
    type: 'star',
    imageId: 'sun',
    imageAltKey: key('sun', 'imageAlt'),
    commonFacts: {
      // 2 x volumetric mean radius (695,700 km)
      diameter: num(1391400, 'km', 'established', ['nssdca-sun'], {
        derived: true,
        qualifierKey: 'bodyInfo.qualifier.sunDiameter'
      }),
      rotationPeriod: num(609.12, 'h', 'established', ['nssdca-sun'], {
        qualifierKey: 'bodyInfo.qualifier.sunLatitude'
      }),
      axialTilt: num(7.25, 'deg', 'established', ['nssdca-sun']),
      composition: text(key('sun', 'composition'), 'well-supported', ['nasa-sun', 'nasa-jupiter']),
      discovery: ancient()
    },
    features: [
      feature('sun', 'spectralType', 'established', ['nssdca-sun'], { asOf: NSSDCA }),
      feature('sun', 'differentialRotation', 'established', ['nssdca-sun'], { asOf: NSSDCA })
    ],
    notableMoons: []
  },
  {
    slug: 'moon',
    type: 'moon',
    imageId: 'moon',
    imageAltKey: key('moon', 'imageAlt'),
    commonFacts: {
      diameter: num(3475, 'km', 'established', ['nssdca-planets']),
      rotationPeriod: num(655.7, 'h', 'established', ['nssdca-planets']),
      solarDay: num(708.7, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(27.3, 'd', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.moonOrbit'
      }),
      axialTilt: num(6.68, 'deg', 'established', ['nssdca-moon'], {
        qualifierKey: 'bodyInfo.qualifier.moonTilt'
      }),
      satellites: num(0, 'count', 'established', ['nssdca-planets']),
      composition: text(key('moon', 'composition'), 'well-supported', ['nasa-moon']),
      discovery: ancient()
    },
    features: [
      feature('moon', 'recession', 'established', ['nssdca-moon'], {
        asOf: NSSDCA,
        value: 3.8,
        unit: 'cm/yr'
      })
    ],
    notableMoons: []
  },
  {
    slug: 'mercury',
    type: 'planet',
    imageId: 'mercury',
    imageAltKey: key('mercury', 'imageAlt'),
    commonFacts: {
      diameter: num(4879, 'km', 'established', ['nssdca-planets']),
      rotationPeriod: num(1407.6, 'h', 'established', ['nssdca-planets']),
      solarDay: num(4222.6, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(88.0, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(0.034, 'deg', 'well-supported', ['nssdca-planets', 'nasa-mercury'], {
        qualifierKey: 'bodyInfo.qualifier.mercuryTilt'
      }),
      satellites: satelliteCount(0, 'established', 0),
      composition: text(key('mercury', 'composition'), 'well-supported', ['nasa-mercury', 'nasa-earth']),
      discovery: ancient()
    },
    features: [
      feature('mercury', 'relativisticPrecession', 'established', ['nobili-will-1986'], {
        asOf: '1986-07-03',
        value: 43,
        unit: 'arcsec/century'
      }),
      feature('mercury', 'solarDay', 'established', ['nasa-mercury', 'nssdca-planets'], {
        value: 176,
        unit: 'd'
      }),
      feature('mercury', 'polarIce', 'well-supported', ['nasa-mercury']),
      feature('mercury', 'largeCore', 'well-supported', ['nasa-mercury'], { value: 85, unit: '%' })
    ],
    notableMoons: []
  },
  {
    slug: 'venus',
    type: 'planet',
    imageId: 'venus',
    imageAltKey: key('venus', 'imageAlt'),
    commonFacts: {
      diameter: num(12104, 'km', 'established', ['nssdca-planets']),
      rotationPeriod: num(-5832.5, 'h', 'established', ['nssdca-planets']),
      solarDay: num(2802.0, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(224.7, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(177.4, 'deg', 'established', ['nssdca-planets']),
      satellites: satelliteCount(0, 'established', 0),
      composition: text(key('venus', 'composition'), 'well-supported', ['nasa-venus']),
      discovery: ancient()
    },
    features: [
      feature('venus', 'runawayGreenhouse', 'well-supported', ['nasa-venus', 'nssdca-planets'], {
        value: 464,
        unit: 'C'
      }),
      feature('venus', 'retrogradeRotation', 'established', ['nssdca-planets'], { asOf: NSSDCA }),
      feature('venus', 'cloudStreaks', 'unknown', ['nasa-venus'])
    ],
    notableMoons: []
  },
  {
    slug: 'earth',
    type: 'planet',
    imageId: 'earth',
    imageAltKey: key('earth', 'imageAlt'),
    commonFacts: {
      diameter: num(12756, 'km', 'established', ['nssdca-planets']),
      rotationPeriod: num(23.9, 'h', 'established', ['nssdca-planets']),
      solarDay: num(24.0, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(365.2, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(23.4, 'deg', 'established', ['nssdca-planets']),
      satellites: satelliteCount(1, 'established', 1),
      composition: text(key('earth', 'composition'), 'well-supported', ['nasa-earth'])
    },
    features: [feature('earth', 'layers', 'established', ['nasa-earth'])],
    notableMoons: []
  },
  {
    slug: 'mars',
    type: 'planet',
    imageId: 'mars',
    imageAltKey: key('mars', 'imageAlt'),
    commonFacts: {
      diameter: num(6792, 'km', 'established', ['nssdca-planets']),
      rotationPeriod: num(24.6, 'h', 'established', ['nssdca-planets']),
      solarDay: num(24.7, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(687.0, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(25.2, 'deg', 'established', ['nssdca-planets']),
      satellites: satelliteCount(2, 'established', 2),
      composition: text(key('mars', 'composition'), 'well-supported', ['nasa-mars']),
      discovery: ancient()
    },
    features: [
      feature('mars', 'waterHistory', 'well-supported', ['nasa-mars']),
      feature('mars', 'astrobiology', 'unknown', ['nasa-mars'])
    ],
    notableMoons: [
      moon('mars', 'phobos', 'well-supported', ['jpl-sats', 'nasa-mars'], {
        year: 1877,
        discoverers: ['Asaph Hall']
      }),
      moon('mars', 'deimos', 'well-supported', ['jpl-sats', 'nasa-mars'], {
        year: 1877,
        discoverers: ['Asaph Hall']
      })
    ]
  },
  {
    slug: 'jupiter',
    type: 'planet',
    imageId: 'jupiter',
    imageAltKey: key('jupiter', 'imageAlt'),
    commonFacts: {
      diameter: num(142984, 'km', 'established', ['nssdca-planets'], GAS_GIANT_DIAMETER),
      rotationPeriod: num(9.9, 'h', 'established', ['nssdca-planets']),
      solarDay: num(9.9, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(4331, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(3.1, 'deg', 'established', ['nssdca-planets']),
      satellites: satelliteCount(115, 'well-supported', 95),
      composition: text(key('jupiter', 'composition'), 'well-supported', ['nasa-jupiter']),
      discovery: ancient()
    },
    features: [
      feature('jupiter', 'greatRedSpot', 'contested', ['nasa-jupiter', 'sanchez-lavega-2024'], {
        dispute: {
          noteKey: key('jupiter', 'features.greatRedSpot.dispute'),
          furtherReading: ['sanchez-lavega-2024', 'agu-grs-2024-release', 'nasa-jupiter']
        }
      }),
      feature('jupiter', 'greatRedSpotSize', 'well-supported', ['photojournal-pia19648'], { asOf: '2015-12-08' }),
      feature('jupiter', 'jetStreams', 'well-supported', ['nasa-jupiter'], { value: 3200, unit: 'km' }),
      feature('jupiter', 'trojans', 'unknown', ['mpc-jupiter-trojans'], { value: null, unit: 'count' })
    ],
    notableMoons: [
      moon('jupiter', 'galilean', 'contested', ['jpl-sats', 'nasa-jupiter', 'astronomy-galilean-priority'], {
        year: 1610,
        discoverers: ['Galileo Galilei', 'Simon Marius'],
        dispute: {
          noteKey: key('jupiter', 'moons.galilean.dispute'),
          furtherReading: ['astronomy-galilean-priority', 'britannica-galilean', 'jpl-sats']
        }
      }),
      moon('jupiter', 'io', 'established', ['nasa-jupiter']),
      moon('jupiter', 'europa', 'unknown', ['nasa-jupiter']),
      moon('jupiter', 'ganymede', 'established', ['nasa-jupiter', 'nssdca-planets'])
    ]
  },
  {
    slug: 'saturn',
    type: 'planet',
    imageId: 'saturn',
    imageAltKey: key('saturn', 'imageAlt'),
    commonFacts: {
      diameter: num(120536, 'km', 'established', ['nssdca-planets'], GAS_GIANT_DIAMETER),
      rotationPeriod: num(10.7, 'h', 'established', ['nssdca-planets']),
      solarDay: num(10.7, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(10747, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(26.7, 'deg', 'established', ['nssdca-planets', 'nasa-saturn']),
      satellites: satelliteCount(293, 'well-supported', 274, {
        qualifierKey: 'bodyInfo.ringsNotMoons'
      }),
      composition: text(key('saturn', 'composition'), 'well-supported', ['nasa-saturn']),
      discovery: ancient()
    },
    features: [
      feature('saturn', 'rings', 'well-supported', ['nasa-saturn']),
      feature('saturn', 'ringAge', 'contested', ['jpl-saturn-rings-2019', 'quanta-saturn-rings-2019'], {
        dispute: {
          noteKey: key('saturn', 'features.ringAge.dispute'),
          furtherReading: ['jpl-saturn-rings-2019', 'quanta-saturn-rings-2019']
        }
      }),
      feature('saturn', 'cassiniDivision', 'established', ['nasa-saturn'], { value: 4700, unit: 'km' }),
      feature('saturn', 'northHexagon', 'established', ['nasa-saturn'], { value: 30000, unit: 'km' })
    ],
    notableMoons: [
      moon('saturn', 'titan', 'unknown', ['jpl-sats', 'nasa-saturn'], { year: 1655, discoverers: ['Christiaan Huygens'] }),
      moon('saturn', 'enceladus', 'unknown', ['jpl-sats', 'nasa-saturn'], { year: 1789, discoverers: ['William Herschel'] }),
      moon('saturn', 'cassiniMoons', 'established', ['jpl-sats'], {
        year: 1671,
        discoverers: ['Giovanni Domenico Cassini']
      })
    ]
  },
  {
    slug: 'uranus',
    type: 'planet',
    imageId: 'uranus',
    imageAltKey: key('uranus', 'imageAlt'),
    commonFacts: {
      diameter: num(51118, 'km', 'established', ['nssdca-planets'], GAS_GIANT_DIAMETER),
      rotationPeriod: num(-17.2, 'h', 'established', ['nssdca-planets']),
      solarDay: num(17.2, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(30589, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(97.8, 'deg', 'established', ['nssdca-planets', 'nasa-uranus']),
      satellites: satelliteCount(29, 'well-supported', 28),
      composition: text(key('uranus', 'composition'), 'well-supported', ['nasa-uranus']),
      discovery: text('bodyInfo.discovery.herschelUranus', 'well-supported', ['nasa-uranus'], {
        year: 1781,
        discoverers: ['William Herschel']
      })
    },
    features: [
      feature('uranus', 'tilt', 'established', ['nasa-uranus', 'nssdca-planets'], { value: 97.77, unit: 'deg' }),
      feature('uranus', 'tiltOrigin', 'unknown', ['nasa-uranus']),
      feature('uranus', 'greatDarkSpot', 'established', ['nasa-uranus']),
      feature('uranus', 'rings', 'well-supported', ['nasa-uranus'], { value: 13, unit: 'count' }),
      feature('uranus', 'prediscovery', 'unknown', [], { value: null })
    ],
    notableMoons: [
      moon('uranus', 'major', 'established', ['jpl-sats'], {
        year: 1787,
        discoverers: ['William Herschel', 'William Lassell', 'Gerard Kuiper']
      }),
      moon('uranus', 's2025u1', 'well-supported', ['nasa-webb-s2025u1', 'jpl-sats'], {
        year: 2025,
        discoverers: ['NASA Webb Space Telescope']
      })
    ]
  },
  {
    slug: 'neptune',
    type: 'planet',
    imageId: 'neptune',
    imageAltKey: key('neptune', 'imageAlt'),
    commonFacts: {
      diameter: num(49528, 'km', 'established', ['nssdca-planets'], GAS_GIANT_DIAMETER),
      rotationPeriod: num(16.1, 'h', 'established', ['nssdca-planets']),
      solarDay: num(16.1, 'h', 'established', ['nssdca-planets'], {
        qualifierKey: 'bodyInfo.qualifier.solarDay'
      }),
      orbitalPeriod: num(59800, 'd', 'established', ['nssdca-planets']),
      axialTilt: num(28.3, 'deg', 'established', ['nssdca-planets']),
      satellites: satelliteCount(16, 'established', 16),
      composition: text(key('neptune', 'composition'), 'well-supported', ['nasa-neptune']),
      discovery: text(key('neptune', 'discoveryNote'), 'contested', ['nasa-neptune', 'aas-neptune-2017'], {
        year: 1846,
        discoverers: ['Urbain Le Verrier', 'Johann Gottfried Galle', 'John Couch Adams'],
        dispute: {
          noteKey: key('neptune', 'dispute'),
          furtherReading: ['aas-neptune-2017', 'astronomy-neptune', 'nasa-neptune']
        }
      })
    },
    features: [
      feature('neptune', 'winds', 'well-supported', ['nasa-neptune'], { value: 1200, unit: 'mi/h' }),
      feature('neptune', 'greatDarkSpot', 'established', ['nasa-neptune']),
      feature('neptune', 'ringArcs', 'unknown', ['nasa-neptune']),
      feature('neptune', 'galileoObservation', 'well-supported', ['kowal-drake-1980', 'aas-neptune-2017'])
    ],
    notableMoons: [
      moon('neptune', 'triton', 'well-supported', ['jpl-sats', 'nasa-neptune'], {
        year: 1846,
        discoverers: ['William Lassell']
      })
    ]
  }
];

export const BODIES_BY_SLUG: ReadonlyMap<BodySlug, BodyInfo> = new Map(BODIES.map((b) => [b.slug, b]));

export const getBodyInfo = (slug: string): BodyInfo | undefined =>
  BODIES_BY_SLUG.get(slug as BodySlug);
