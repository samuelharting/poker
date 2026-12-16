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
  // Government corruption
  { tag: 'BREAKING', text: 'CITY COUNCIL MEMBERS INDICTED IN KICKBACK PROBE', sub: 'Prosecutors say contracts were steered to donors', scene: 'capitol' },
  { tag: 'DEVELOPING', text: 'STATE AUDIT CANNOT ACCOUNT FOR $40 MILLION', sub: 'Lawmakers call for an independent review', scene: 'capitol' },
  { tag: 'BREAKING', text: 'ETHICS PANEL OPENS INQUIRY INTO NO-BID DEALS', sub: 'Hearings expected to start next month', scene: 'capitol' },

  // Inflation
  { tag: 'MARKETS', text: 'INFLATION TICKS UP AGAIN AS GROCERY BILLS CLIMB', sub: 'Consumer prices rose 0.4% last month', scene: 'chart' },
  { tag: 'MARKETS', text: 'CENTRAL BANK HOLDS RATES STEADY', sub: 'Officials say they will watch the data', scene: 'chart' },
  { tag: 'YOUR MONEY', text: 'EGG PRICES HIT A NEW RECORD HIGH', sub: 'Shoppers report empty shelves in some stores', scene: 'chart' },

  // 9/11
  { tag: 'REMEMBERING', text: 'NATION PAUSES TO REMEMBER 9/11 VICTIMS', sub: 'Moments of silence held at memorial sites', scene: 'memorial' },
  { tag: 'LIVE', text: 'TRIBUTE IN LIGHT RETURNS TO THE NYC SKYLINE', sub: 'Twin beams visible for miles', scene: 'memorial' },
  { tag: 'REMEMBERING', text: 'FIRST RESPONDERS HONORED AT ANNUAL CEREMONY', sub: 'Names of the fallen read aloud', scene: 'memorial' },

  // Israel
  { tag: 'WORLD', text: 'ISRAEL CEASEFIRE TALKS RESUME IN CAIRO', sub: 'Mediators report slow progress', scene: 'map' },
  { tag: 'WORLD', text: 'UN SECURITY COUNCIL MEETS ON ISRAEL AND GAZA', sub: 'Members discuss aid access and hostages', scene: 'map' },
  { tag: 'WORLD', text: 'AID CONVOYS CROSS AS DIPLOMATS PUSH FOR CALM', sub: 'Relief groups ask for more crossings', scene: 'map' },

  // Mundane
  { tag: 'WEATHER', text: 'COLD FRONT BRINGS SNOW TO THE REGION TONIGHT', sub: 'Up to 6 inches possible by morning', scene: 'weather' },
  { tag: 'TRAFFIC', text: 'HIGHWAY LANE CLOSURES EXTENDED THROUGH FRIDAY', sub: 'Drivers urged to find other routes', scene: 'city' },
  { tag: 'LOCAL', text: 'LIBRARY EXTENDS WEEKEND HOURS', sub: 'New hours start the first of the month', scene: 'city' },
  { tag: 'LOCAL', text: 'MAN SWEARS HE HAD THE NUTS, SHOWS SEVEN HIGH', sub: 'Witnesses describe the scene as awkward', scene: 'studio' },
  { tag: 'LOCAL', text: 'BASEMENT POKER GAME RUNS PAST 2 AM, AGAIN', sub: 'Spouses not available for comment', scene: 'studio' },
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
