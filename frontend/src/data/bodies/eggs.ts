// Hidden "easter eggs" on the body pages, revealed by a query-string trigger such as ?answer=42.
//
// To add or change an egg:
//  1. Add an entry to EGGS (one per body slug). The first trigger is the primary one, the rest are aliases.
//  2. Add its copy under `bodyInfo.eggs.<slug>` in en-GB.json and en-US.json: `title`, one key per entry in
//     `paragraphs`, `note` (if the egg has a note) and one key per link. Paragraphs that are jokes in one
//     language only (e.g. a pronunciation gag) should stay in their own key so other locales can omit them.
//  3. Regenerate the dev-only pseudo-locale with `python research/generate_reversed_locale.py`.
//  4. Check every link loads and that every claim is sourced before merging.
import { BODY_SLUGS } from './schema';

export type EggCategory = 'fiction' | 'realScience' | 'historyMyth' | 'culture' | 'history';

export interface EggTrigger {
  param: string;
  value: string;
}

export interface EggLink {
  /** Locale key under `bodyInfo.eggs.<slug>`. */
  key: string;
  url: string;
}

export interface BodyEgg {
  slug: (typeof BODY_SLUGS)[number];
  triggers: EggTrigger[];
  category: EggCategory;
  /** Locale keys under `bodyInfo.eggs.<slug>`, rendered in order. */
  paragraphs: string[];
  /** Marked aside shown after the paragraphs; the locale text is under `bodyInfo.eggs.<slug>.note`. */
  note?: 'scienceCheck' | 'grounding';
  links: EggLink[];
}

const t = (param: string, value: string): EggTrigger => ({ param, value });

export const EGGS: BodyEgg[] = [
  {
    slug: 'earth',
    triggers: [t('answer', '42')],
    category: 'fiction',
    paragraphs: ['p1'],
    links: [{ key: 'link1', url: 'https://hitchhikers.fandom.com/wiki/Earth' }]
  },
  {
    slug: 'mars',
    triggers: [t('speaker', 'ogilvy'), t('author', 'ogilvy'), t('odds', '1000000'), t('odds', '1,000,000')],
    category: 'fiction',
    paragraphs: ['p1'],
    links: [
      { key: 'link1', url: 'https://en.wikisource.org/wiki/The_War_of_the_Worlds_(1898)/Book_1/Chapter_1' }
    ]
  },
  {
    slug: 'saturn',
    triggers: [t('hexagon', 'bestagon'), t('shape', 'hexagon'), t('bestagon', 'true')],
    category: 'realScience',
    paragraphs: ['p1', 'p2'],
    links: [
      { key: 'link1', url: 'https://science.nasa.gov/mission/cassini/science/saturn/hexagon-in-motion/' },
      { key: 'link2', url: 'https://en.wikipedia.org/wiki/Saturn%27s_hexagon' }
    ]
  },
  {
    slug: 'venus',
    triggers: [t('morning', 'evening'), t('hesperus', 'phosphorus')],
    category: 'historyMyth',
    paragraphs: ['p1', 'p2'],
    links: [
      { key: 'link1', url: 'https://en.wikipedia.org/wiki/Phosphorus_(morning_star)' },
      { key: 'link2', url: 'https://en.wikipedia.org/wiki/Venus_tablet_of_Ammisaduqa' }
    ]
  },
  {
    slug: 'mercury',
    triggers: [t('message', 'relativity'), t('precession', '43'), t('vulcan', 'nowhere')],
    category: 'realScience',
    paragraphs: ['p1', 'p2', 'p3', 'p4'],
    links: [
      { key: 'link1', url: 'https://en.wikipedia.org/wiki/Tests_of_general_relativity' },
      { key: 'link2', url: 'https://einsteinpapers.press.princeton.edu/' }
    ]
  },
  {
    slug: 'sun',
    triggers: [t('wings', 'melt'), t('icarus', 'fell'), t('fly', 'middle')],
    category: 'fiction',
    paragraphs: ['p1', 'p2'],
    note: 'scienceCheck',
    links: [
      { key: 'link1', url: 'https://en.wikipedia.org/wiki/Icarus' },
      {
        key: 'link2',
        url: 'https://www.perseus.tufts.edu/hopper/text?doc=Perseus:text:1999.02.0028:book=8:card=183'
      }
    ]
  },
  {
    slug: 'moon',
    triggers: [t('man', 'moon'), t('believe', 'moon'), t('andy', 'kaufman')],
    category: 'culture',
    paragraphs: ['p1', 'p2'],
    note: 'grounding',
    links: [
      { key: 'link1', url: 'https://en.wikipedia.org/wiki/Man_on_the_Moon_(R.E.M._song)' },
      { key: 'link2', url: 'https://science.nasa.gov/moon/exploration/' },
      {
        key: 'link3',
        url: 'https://www.nasa.gov/missions/apollo/apollo-11/the-apollo-experiment-that-keeps-on-giving/'
      }
    ]
  },
  {
    slug: 'jupiter',
    triggers: [t('notebook', 'galileo'), t('kernel', 'io'), t('cell', 'run')],
    category: 'culture',
    paragraphs: ['p1', 'p2'],
    links: [
      { key: 'link1', url: 'https://en.wikipedia.org/wiki/Project_Jupyter' },
      { key: 'link2', url: 'https://jupyter.org/about' },
      { key: 'link3', url: 'https://en.wikipedia.org/wiki/Galilean_moons' }
    ]
  },
  {
    slug: 'uranus',
    triggers: [
      t('name', 'george'),
      t('pronounce', 'oo-ran-us'),
      t('pronounce', 'yoor-uh-nus'),
      t('herschel', 'sidus')
    ],
    category: 'history',
    paragraphs: ['p1', 'pronunciation', 'hawaiian'],
    links: [
      { key: 'link1', url: 'https://en.wikipedia.org/wiki/Uranus' },
      { key: 'link2', url: 'https://herschelmuseum.org.uk/' }
    ]
  },
  {
    slug: 'neptune',
    triggers: [t('troy', 'sack'), t('poseidon', 'wrath'), t('home', 'delayed')],
    category: 'historyMyth',
    paragraphs: ['p1', 'p2'],
    links: [
      { key: 'link1', url: 'https://en.wikipedia.org/wiki/Neptune_(mythology)' },
      { key: 'link2', url: 'https://classics.mit.edu/Homer/odyssey.5.v.html' },
      { key: 'link3', url: 'https://classics.mit.edu/Virgil/aeneid.1.i.html' }
    ]
  }
];

export const EGGS_BY_SLUG: ReadonlyMap<string, BodyEgg> = new Map(EGGS.map(egg => [egg.slug, egg]));

type QueryValue = string | null | undefined | (string | null | undefined)[];

const normalise = (value: string) => value.trim().toLowerCase();

/** Returns the egg for `slug` if the query satisfies one of its triggers (keys and values are case-insensitive). */
export function matchEgg(slug: string, query: Record<string, QueryValue>): BodyEgg | undefined {
  const egg = EGGS_BY_SLUG.get(slug);
  if (!egg) return undefined;
  const seen = new Map<string, Set<string>>();
  for (const [key, raw] of Object.entries(query)) {
    const values = (Array.isArray(raw) ? raw : [raw]).filter((v): v is string => typeof v === 'string');
    const bucket = seen.get(normalise(key)) ?? new Set<string>();
    values.forEach(v => bucket.add(normalise(v)));
    seen.set(normalise(key), bucket);
  }
  return egg.triggers.some(trigger => seen.get(trigger.param)?.has(trigger.value)) ? egg : undefined;
}
