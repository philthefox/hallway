/**
 * Names of things that come as lists and not as sentences: the parts of a figure (render/art.ts)
 * and the furniture of the catalogue (packages/shared, by id). English is what those lists carry
 * themselves. German is here, and a test says so when a part or a piece has no German name.
 */
import type { Lang } from './index.ts';

export const PARTS_DE: Record<'hair' | 'topStyle' | 'bottomStyle' | 'hat' | 'glasses' | 'beard', string[]> = {
  hair: ['Kurz', 'Keine', 'Lang', 'Dutt', 'Stachelig', 'Bob', 'Pferdeschwanz', 'Locken', 'Irokese', 'Afro', 'Zöpfe', 'Seitenscheitel'],
  topStyle: ['T-Shirt', 'Kapuzenpulli', 'Hemd', 'Sakko', 'Gestreift'],
  bottomStyle: ['Hose', 'Kurze Hose', 'Rock'],
  hat: ['Keine', 'Kappe', 'Mütze', 'Zylinder', 'Kopfhörer', 'Krone', 'Partyhut'],
  glasses: ['Keine', 'Brille', 'Sonnenbrille'],
  beard: ['Keiner', 'Stoppeln', 'Vollbart'],
};

export const CATEGORIES_DE: Record<string, string> = {
  Desks: 'Schreibtische', Seating: 'Sitzmöbel', Tables: 'Tische', Meeting: 'Besprechung', Storage: 'Stauraum', Kitchen: 'Küche',
  Leisure: 'Freizeit', Plants: 'Pflanzen', Decor: 'Dekoration', Outdoor: 'Draußen', Seasonal: 'Saisonales', 'Office life': 'Büro-Leben',
};

export const FURNITURE_DE: Record<string, string> = {
  desk: 'Schreibtisch', 'standing-desk': 'Stehpult', partition: 'Trennwand mit Notizen',
  'chair-up': 'Bürostuhl, von hinten', 'chair-down': 'Bürostuhl, von vorn', 'chair-left': 'Bürostuhl, nach links', 'chair-right': 'Bürostuhl, nach rechts',
  'wood-chair-up': 'Holzstuhl, von hinten', 'wood-chair-down': 'Holzstuhl, von vorn', 'wood-chair-left': 'Holzstuhl, nach links', 'wood-chair-right': 'Holzstuhl, nach rechts',
  stool: 'Hocker', beanbag: 'Sitzsack', armchair: 'Sessel', 'couch-2': 'Sofa für zwei', couch: 'Sofa für drei', bench: 'Bank',
  'table-s': 'Kleiner Tisch', 'table-m': 'Tisch', 'table-l': 'Konferenztisch', 'table-round': 'Runder Tisch', 'coffee-table': 'Couchtisch', 'bar-table': 'Stehtisch',
  whiteboard: 'Whiteboard', flipchart: 'Flipchart', 'projector-screen': 'Leinwand', tv: 'Bildschirm auf einem Sideboard', podium: 'Rednerpult', speaker: 'Lautsprecher',
  shelf: 'Bücherregal', 'filing-cabinet': 'Aktenschrank', locker: 'Spinde', sideboard: 'Sideboard', printer: 'Drucker', 'server-rack': 'Serverschrank', 'coat-rack': 'Garderobe', boxes: 'Umzugskartons',
  coffee: 'Kaffeebar', counter: 'Theke mit Mikrowelle', sink: 'Spüle', fridge: 'Kühlschrank', 'water-cooler': 'Wasserspender', vending: 'Snackautomat', 'snack-table': 'Snacktisch', bins: 'Wertstofftonnen',
  foosball: 'Tischkicker', pingpong: 'Tischtennis', arcade: 'Spielautomat', dartboard: 'Dartscheibe', piano: 'Klavier', guitar: 'Gitarre', aquarium: 'Aquarium',
  plant: 'Topfpflanze', 'plant-tall': 'Palme', cactus: 'Kaktus', flowers: 'Blumen', planter: 'Pflanzkübel',
  rug: 'Teppich', 'rug-round': 'Runder Teppich', 'rug-long': 'Läufer', 'lamp-floor': 'Stehlampe', globe: 'Globus', cat: 'Bürokatze', dog: 'Bürohund',
  pond: 'Teich', fountain: 'Brunnen', tree: 'Blütenbaum', cherry: 'Kirschbaum in Blüte', pine: 'Kiefer', bush: 'Busch', rock: 'Stein', flowerbed: 'Blumenbeet', 'park-bench': 'Parkbank',
  'picnic-table': 'Picknicktisch', 'street-lamp': 'Straßenlaterne', 'bike-rack': 'Fahrradständer', mailbox: 'Briefkasten', campfire: 'Lagerfeuer',
  'fir-tree': 'Geschmückte Tanne', gifts: 'Geschenke', pumpkin: 'Kürbis', snowman: 'Schneemann',
  reception: 'Empfangstheke', 'couch-back': 'Sofa für drei, von hinten', 'table-3x1': 'Schmaler Tisch', 'table-1x3': 'Schmaler Tisch, längs',
  'table-3x2': 'Tisch für sechs', 'table-2x3': 'Tisch für sechs, längs', 'table-3x3': 'Quadratischer Tisch', 'shelf-side': 'Bücherregal an der Seitenwand',
  'pool-table': 'Billardtisch', 'planter-side': 'Pflanzkübel, längs', 'koi-pond': 'Koiteich',
  gong: 'Deal-Gong', 'pipeline-board': 'Pipeline-Tafel', 'lead-mailbox': 'Briefkasten für neue Leads', scoreboard: 'Dart-Anzeigetafel', 'event-board': 'Event-Pinnwand',
  'okr-thermometer': 'OKR-Thermometer', 'sprint-board': 'Sprint-Tafel', 'ticker-frame': 'Flurfunk-Ticker', 'launch-pad': 'Startrampe',
};

export const partName = (l: Lang, part: keyof typeof PARTS_DE, index: number, english: string): string => (l === 'de' ? PARTS_DE[part][index] ?? english : english);
export const categoryName = (l: Lang, english: string): string => (l === 'de' ? CATEGORIES_DE[english] ?? english : english);
export const furnitureName = (l: Lang, id: string, english: string): string => (l === 'de' ? FURNITURE_DE[id] ?? english : english);
