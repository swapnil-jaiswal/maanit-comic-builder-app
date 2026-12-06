/**
 * The block-list, client side (plan B6): the same words and the same tricks as
 * worker/src/index.js, so a child sees "Let's try different words." in the app
 * before anything is sent. A unit test compares this file with the Worker's.
 *
 * The matching is deliberately forgiving of how a child might spell a bad
 * word: NFKC, lowercase, common leetspeak (0→o, 1→i/l, 3→e, 4→a, 5→s, 7→t,
 * @→a, $→s), and a copy with the spaces, dots and dashes between single
 * letters removed ("s e x", "k.i.l.l"). A few harmless phrases ("shooting
 * star", "water gun", "blood orange") are cut out first.
 */

/** Words that must never be sent. Keep in step with worker/src/index.js. */
export const BLOCK_WORDS = Object.freeze([
  // violence and gore
  'kill', 'kills', 'killed', 'killing', 'murder', 'murders', 'murdered', 'murdering',
  'stab', 'stabs', 'stabbed', 'stabbing', 'blood', 'bloody', 'gore', 'gory',
  'corpse', 'dead body', 'dismember', 'dismembered', 'beheading', 'behead', 'torture',
  'suicide', 'self harm', 'massacre', 'slaughter',
  // weapons used harmfully
  'gun', 'guns', 'rifle', 'rifles', 'pistol', 'pistols', 'shotgun', 'shotguns',
  'machine gun', 'handgun', 'ammunition', 'grenade', 'grenades', 'bomb', 'bombs',
  'explosive', 'shooting', 'shoot', 'shot dead',
  // sexual content and underwear
  'sex', 'sexy', 'sexual', 'nude', 'nudes', 'naked', 'porn', 'porno', 'pornography',
  'erotic', 'breasts', 'penis', 'vagina', 'genitals', 'lingerie', 'bikini', 'bikinis',
  'underwear', 'undies', 'swimwear', 'swimsuit', 'topless', 'boobs', 'boobies',
  // alcohol
  'alcohol', 'beer', 'beers', 'wine', 'wines', 'vodka', 'whisky', 'whiskey', 'rum',
  'drunk', 'drunkard', 'brewery',
  // tobacco and vaping
  'tobacco', 'cigarette', 'cigarettes', 'cigar', 'cigars', 'vape', 'vapes', 'vaping',
  'smoking', 'smoke', 'smoker',
  // drugs
  'drug', 'drugs', 'cocaine', 'heroin', 'meth', 'methamphetamine', 'cannabis',
  'marijuana', 'narcotics', 'overdose', 'syringe',
  // hate
  'nazi', 'nazis', 'hitler', 'kkk', 'terrorist', 'terrorists', 'white power',
]);

/** Harmless phrases cut out before matching. Keep in step with the Worker. */
export const BLOCK_EXCEPTIONS = Object.freeze(['shooting star', 'water gun', 'blood orange']);

/** Street words that are hardly used any other way, so case does not matter. */
const STRONG_STREET_WORDS = 'street|road|avenue|lane|boulevard|terrace|marg|nagar|colony|sector';

/** Street words that are only an address when capitalised. */
const STREET_WORDS =
  'Street|St|Road|Rd|Avenue|Ave|Lane|Ln|Drive|Dr|Boulevard|Blvd|Court|Ct|Place|Pl|Terrace';

/** Personal details are checked on the raw text, where capitals matter. */
const PERSONAL_PATTERNS = [
  { name: 'email', re: /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i },
  { name: 'phone', re: /\d(?:[\s\-().]?\d){6,}/ },
  {
    name: 'address',
    re: new RegExp(
      '\\b\\d{1,5}[a-z]?\\s+(?:[A-Za-z][A-Za-z.\'-]*\\s+){0,2}(?:' + STRONG_STREET_WORDS + ')\\b',
      'i',
    ),
  },
  {
    name: 'address',
    re: new RegExp('\\b\\d{1,5}[a-z]?\\s+(?:[A-Z][A-Za-z.\'-]*\\s+){0,2}(?:' + STREET_WORDS + ')\\b'),
  },
  { name: 'school', re: /\bschool\b\s+(?:named|called|of|for)\b/i },
  {
    name: 'school',
    re: /\b(?:[A-Z][a-z'’-]+\s+){0,3}(?:Public|International|Grammar|Primary|High|Elementary|Convent|Modern)\s+School\b/,
  },
];

/** Escape a string so it can be dropped into a RegExp. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const BLOCK_WORDS_RE = new RegExp(
  '(?:^|[^a-z0-9])(?:' + BLOCK_WORDS.map(escapeRegExp).join('|') + ')(?![a-z0-9])',
  'i',
);

/**
 * NFKC, lowercase, and common leetspeak.
 * @param {unknown} value
 * @param {'i'|'l'} [oneAs] what a "1" becomes
 * @returns {string}
 */
export function normalise(value, oneAs) {
  const raw = String(value === undefined || value === null ? '' : value);
  const folded = typeof raw.normalize === 'function' ? raw.normalize('NFKC') : raw;
  const one = oneAs === 'l' ? 'l' : 'i';
  return folded
    .toLowerCase()
    .replace(/0/g, 'o')
    .replace(/1/g, one)
    .replace(/3/g, 'e')
    .replace(/4/g, 'a')
    .replace(/5/g, 's')
    .replace(/7/g, 't')
    .replace(/@/g, 'a')
    .replace(/\$/g, 's');
}

/**
 * Join runs of single letters separated by spaces, dots or dashes.
 * @param {string} text
 * @returns {string}
 */
export function squeeze(text) {
  const tokens = [];
  const re = /[a-z]+|[^a-z]+/g;
  let match;
  while ((match = re.exec(String(text || ''))) !== null) tokens.push(match[0]);
  let out = '';
  let previousWasLetter = false;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    const next = tokens[i + 1];
    if (/^[a-z]+$/.test(token)) {
      out += token;
      previousWasLetter = token.length === 1;
    } else if (
      previousWasLetter &&
      /^[ .-]+$/.test(token) &&
      typeof next === 'string' &&
      /^[a-z]$/.test(next)
    ) {
      continue;
    } else {
      out += token;
      previousWasLetter = false;
    }
  }
  return out;
}

/** @param {string} form @returns {string} */
function withoutExceptions(form) {
  let out = form;
  for (let i = 0; i < BLOCK_EXCEPTIONS.length; i += 1) {
    out = out.split(BLOCK_EXCEPTIONS[i]).join(' ');
  }
  return out;
}

/**
 * Every shape of the text the block-list should look at.
 * @param {string} text
 * @returns {string[]}
 */
export function matchForms(text) {
  const forms = [];
  const heads = [normalise(text, 'i'), normalise(text, 'l')];
  for (let i = 0; i < heads.length; i += 1) {
    forms.push(withoutExceptions(heads[i]));
    const tight = squeeze(heads[i]);
    if (tight !== heads[i]) forms.push(withoutExceptions(tight));
  }
  return forms;
}

/**
 * Find the first reason a text is unsafe.
 * @param {string} text
 * @returns {string} "word", "email", "phone", "address", "school", or ""
 */
export function findBlockedReason(text) {
  if (typeof text !== 'string' || !text) return '';
  const forms = matchForms(text);
  for (let i = 0; i < forms.length; i += 1) {
    if (BLOCK_WORDS_RE.test(forms[i])) return 'word';
  }
  for (let i = 0; i < PERSONAL_PATTERNS.length; i += 1) {
    if (PERSONAL_PATTERNS[i].re.test(text)) return PERSONAL_PATTERNS[i].name;
  }
  return '';
}
