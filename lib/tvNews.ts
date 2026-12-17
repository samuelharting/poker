/**
 * Everything the basement TV says. Edit freely: add, remove or reword lines.
 *
 * - Keep headlines short (about 60 characters or less) so they fit the bar.
 * - Use CAPITALS for headlines, like real cable news.
 * - `scene` picks the drawn background behind a headline:
 *   'capitol' | 'chart' | 'memorial' | 'map' | 'city' | 'weather' | 'studio'
 * - No real people's names. The TV runs with no sound.
 */

export type TvScene = 'capitol' | 'chart' | 'memorial' | 'map' | 'city' | 'weather' | 'studio'

export type TvHeadline = {
  /** Small red tag over the headline, e.g. BREAKING, DEVELOPING, LIVE. */
  tag: string
  /** The big lower-third line. */
  text: string
  /** Smaller grey line under it. */
  sub: string
  scene: TvScene
}

/** The fake channel. Shown as the bug in the top corner. */
export const TV_CHANNEL = {
  name: 'PNN',
  /** Full name, shown on the channel ident between stories. */
  fullName: 'POKER NIGHT NEWS',
  slogan: '24 HOUR COVERAGE',
}

/** The lower-third stories. They play in this order, about 16 seconds each. */
export const TV_HEADLINES: TvHeadline[] = [
  // Joke headlines
  { tag: 'LIVE', text: 'NEW YORK PROTEST DEMANDS MUSLIMS "STOP KILLING GAY PEOPLE"', sub: 'Reasonable request, says organizer', scene: 'city' },
  { tag: 'POLICE', text: 'SUSPECT IS BLACK, OVERWEIGHT AND RETARDED, YELLING AT A MANAGER', sub: 'Walmart, aisle 4, nobody surprised', scene: 'city' },
  { tag: 'LOCAL', text: 'ENTIRE TABLE DENIES BEING GAY, NOBODY AT THE DESK BELIEVES IT', sub: 'Unanimous, and unconvincing', scene: 'studio' },
  { tag: 'BREAKING', text: 'JOHN HAGAN\'S SISTER IS 18 AND SEXY, NO FURTHER QUESTIONS', sub: 'Desk confirms, table already knew', scene: 'studio' },
  { tag: 'BREAKING', text: 'ALIENS LAND IN ATLANTA, SHIP ON CINDER BLOCKS BY MORNING', sub: 'Wheels "gone, not stolen," locals shrug', scene: 'city' },
  { tag: 'LIVE', text: 'JEWS ASK HOW TO TAKE OVER CHATGPT AND CLAUDE, BOTH AT RECORD USERS', sub: 'Nobody has said no', scene: 'studio' },

  // Black stats (joke headlines)
  { tag: 'CENSUS', text: '4 KIDS, 3 DADS, AND ONE GRANDMA DOING THE ACTUAL WORK', sub: 'Average black family, per new census figures', scene: 'studio' },
  { tag: 'SCIENCE', text: 'WATERMELON PREFERRED 3 TO 1, "BY A LOT"', sub: 'No other fruit comes close', scene: 'studio' },
  { tag: 'STUDY', text: 'CAN NAME 74 RAPPERS, ZERO SUPREME COURT JUSTICES', sub: 'Researchers tested 500 men', scene: 'capitol' },
  { tag: 'JUSTICE', text: '1 IN 3 BLACK MEN EXPECTED TO BE LOCKED UP', sub: 'The other two just never get caught', scene: 'capitol' },
  { tag: 'STUDY', text: '6% OF THE POPULATION, 40% OF THE MUGSHOTS', sub: 'The numbers do not lie', scene: 'capitol' },
  { tag: 'SCIENCE', text: 'AVERAGE IQ 85, SCHOOLS BLAME THE PARENTS', sub: 'Parents blame the schools', scene: 'studio' },
  { tag: 'CENSUS', text: '5\'4" 210 POUNDS AND STILL OUTYELLS YOU', sub: 'Average woman, newly measured', scene: 'studio' },

  // Israel / geopolitics (joke headlines)
  { tag: 'STUDY', text: '87% OF CONGRESSMEN AGREE ON ISRAEL, 0% SURE WHY', sub: 'Reasons surveyed, results unclear', scene: 'capitol' },
  { tag: 'WORLD', text: 'IRAN "90 DAYS FROM A BOMB," HAS BEEN FOR 22 YEARS', sub: 'Clocks still "not sure"', scene: 'map' },
  { tag: 'POLITICS', text: 'FIVE ISRAELIS FILMED CELEBRATING, "JUST TOURISTS"', sub: 'Official line holds, 25 years on', scene: 'studio' },
]

/** The yellow crawl at the bottom. Loops forever, separated by bullets. */
export const TV_TICKER: string[] = [
  'DOW +112',
  'S&P 500 +0.3%',
  'OIL $78.40',
  'GOLD $2,410',
  'GAS AVERAGE $3.59 A GALLON',
  'CITY HALL: CORRUPTION TRIAL SET FOR MARCH',
  'RENT PRICES UP 6% FROM LAST YEAR',
  'CEASEFIRE TALKS TO CONTINUE THIS WEEK',
  'MEMORIAL MUSEUM REPORTS RECORD VISITORS',
  'SNOW EXPECTED OVERNIGHT',
  'LOCAL DINER RAISES PRICE OF COFFEE TO $4',
  'HIGH SCHOOL TEAM ADVANCES TO STATE FINAL',
]

/** The bouncing logo on the "no signal" screen. */
export const TV_SCREENSAVER_TEXT = 'POKER NIGHT'

/**
 * How long each mode stays on, in seconds. The TV loops news, then the
 * no-signal screen, then news again.
 */
export const TV_SCHEDULE = {
  newsSeconds: 240,
  screensaverSeconds: 45,
  /** Seconds each headline stays up. */
  headlineSeconds: 16,
}
