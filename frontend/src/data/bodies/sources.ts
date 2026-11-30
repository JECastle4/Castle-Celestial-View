import type { Source } from './schema';

const R = '2026-11-30';

const s = (
  id: string,
  title: string,
  publisher: string,
  url: string,
  verification: Source['verification'] = 'read',
  primary = true
): Source => ({ id, title, publisher, url, retrievedOn: R, verification, primary });

export const SOURCES: Source[] = [
  s('nssdca-planets', 'Planetary Fact Sheet - Metric', 'NASA NSSDCA', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/'),
  s('nssdca-sun', 'Sun Fact Sheet', 'NASA NSSDCA', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/sunfact.html'),
  s('nssdca-moon', 'Moon Fact Sheet', 'NASA NSSDCA', 'https://nssdc.gsfc.nasa.gov/planetary/factsheet/moonfact.html'),
  s('jpl-sats', 'Planetary Satellite Discovery Circumstances', 'NASA/JPL Solar System Dynamics', 'https://ssd.jpl.nasa.gov/sats/discovery.html'),
  s('nasa-sun', 'Sun Facts', 'NASA Science', 'https://science.nasa.gov/sun/facts/'),
  s('nasa-moon', 'Moon Facts', 'NASA Science', 'https://science.nasa.gov/moon/facts/'),
  s('nasa-mercury', 'Mercury Facts', 'NASA Science', 'https://science.nasa.gov/mercury/facts/'),
  s('nasa-venus', 'Venus Facts', 'NASA Science', 'https://science.nasa.gov/venus/facts/'),
  s('nasa-earth', 'Earth Facts', 'NASA Science', 'https://science.nasa.gov/earth/facts/'),
  s('nasa-mars', 'Mars Facts', 'NASA Science', 'https://science.nasa.gov/mars/facts/'),
  s('nasa-jupiter', 'Jupiter Facts', 'NASA Science', 'https://science.nasa.gov/jupiter/facts/'),
  s('nasa-saturn', 'Saturn Facts', 'NASA Science', 'https://science.nasa.gov/saturn/facts/'),
  s('nasa-uranus', 'Uranus Facts', 'NASA Science', 'https://science.nasa.gov/uranus/facts/'),
  s('nasa-neptune', 'Neptune Facts', 'NASA Science', 'https://science.nasa.gov/neptune/neptune-facts/'),
  s(
    'nobili-will-1986',
    "The real value of Mercury's perihelion advance",
    'Nature 320, 39-41 (1986)',
    'https://www.nature.com/articles/320039a0',
    'snippet'
  ),
  s(
    'sanchez-lavega-2024',
    "The Origin of Jupiter's Great Red Spot",
    'Geophysical Research Letters (2024), doi:10.1029/2024GL108993',
    'https://agupubs.onlinelibrary.wiley.com/doi/10.1029/2024GL108993',
    'snippet'
  ),
  s(
    'agu-grs-2024-release',
    "Jupiter's great red spot is not the same one Cassini observed in 1600s",
    'AGU / EurekAlert!',
    'https://www.eurekalert.org/news-releases/1048686',
    'snippet',
    false
  ),
  s(
    'photojournal-pia19648',
    'New Changes in Jupiter Great Red Spot',
    'NASA/JPL Photojournal',
    'https://photojournal.jpl.nasa.gov/catalog/PIA19648',
    'snippet'
  ),
  s(
    'jpl-saturn-rings-2019',
    "NASA's Cassini Data Show Saturn's Rings Relatively New",
    'NASA/JPL',
    'https://www.jpl.nasa.gov/news/nasas-cassini-data-show-saturns-rings-relatively-new/',
    'snippet'
  ),
  s(
    'quanta-saturn-rings-2019',
    "Are Saturn's Rings Really as Young as the Dinosaurs?",
    'Quanta Magazine',
    'https://www.quantamagazine.org/are-saturns-rings-really-as-young-as-the-dinosaurs-20191121/',
    'snippet',
    false
  ),
  s(
    'aas-neptune-2017',
    'This Month in Astronomical History: The Discovery of Neptune',
    'American Astronomical Society',
    'https://aas.org/posts/story/2017/09/month-astronomical-history-discovery-neptune',
    'snippet',
    false
  ),
  s(
    'astronomy-neptune',
    "Neptune's discovery",
    'Astronomy magazine',
    'https://www.astronomy.com/science/neptunes-discovery/',
    'snippet',
    false
  ),
  s(
    'kowal-drake-1980',
    "Galileo's observations of Neptune",
    'Nature 287, 311-313 (1980)',
    'https://www.nature.com/articles/287311a0',
    'snippet'
  ),
  s(
    'astronomy-galilean-priority',
    "Who really discovered Jupiter's four large moons?",
    'Astronomy magazine',
    'https://www.astronomy.com/science/who-really-discovered-jupiters-four-large-moons/',
    'snippet',
    false
  ),
  s(
    'britannica-galilean',
    'Jupiter: the Galilean satellites',
    'Encyclopaedia Britannica',
    'https://www.britannica.com/place/Jupiter-planet/The-Galilean-satellites',
    'snippet',
    false
  ),
  s(
    'mpc-jupiter-trojans',
    'List of Jupiter Trojans',
    'IAU Minor Planet Center',
    'https://minorplanetcenter.net/iau/lists/JupiterTrojans.html',
    'read'
  ),
  s(
    'nasa-webb-s2025u1',
    'New Moon Discovered Orbiting Uranus Using NASA\u2019s Webb Telescope',
    'NASA Webb blog',
    'https://science.nasa.gov/blogs/webb/2025/08/19/new-moon-discovered-orbiting-uranus-using-nasas-webb-telescope/',
    'snippet'
  )
];

export const SOURCES_BY_ID: ReadonlyMap<string, Source> = new Map(SOURCES.map((x) => [x.id, x]));
