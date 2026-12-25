// The web apps people call by name, and what counts as the address of one. Pure, no DOM: the page, the server and the tests run this file.

const SITES = [
  ['Gmail', 'https://mail.google.com/', 'google mail|g mail|gee mail'], ['Google Calendar', 'https://calendar.google.com/', 'gcal|google cal'], ['Google Docs', 'https://docs.google.com/document/', 'google doc|gdocs'],
  ['Google Sheets', 'https://docs.google.com/spreadsheets/', 'google sheet|gsheets'], ['Google Slides', 'https://docs.google.com/presentation/', 'google slide'], ['Google Drive', 'https://drive.google.com/', 'gdrive|g drive'],
  ['Google Maps', 'https://www.google.com/maps', 'google map'], ['Google Photos', 'https://photos.google.com/', ''], ['Google Meet', 'https://meet.google.com/', ''], ['Google Keep', 'https://keep.google.com/', ''], ['Google Translate', 'https://translate.google.com/', ''],
  ['Google Classroom', 'https://classroom.google.com/', ''], ['Google News', 'https://news.google.com/', ''], ['Google', 'https://www.google.com/', 'google search'], ['Gemini', 'https://gemini.google.com/', 'google gemini'],
  ['YouTube', 'https://www.youtube.com/', 'you tube|yt'], ['YouTube Music', 'https://music.youtube.com/', 'you tube music|yt music'], ['Spotify', 'https://open.spotify.com/', 'spotifi'], ['SoundCloud', 'https://soundcloud.com/', 'sound cloud'], ['Apple Music', 'https://music.apple.com/', ''],
  ['Twitch', 'https://www.twitch.tv/', ''], ['Netflix', 'https://www.netflix.com/', 'net flix'], ['Disney Plus', 'https://www.disneyplus.com/', 'disney\\+'], ['Hulu', 'https://www.hulu.com/', ''], ['Prime Video', 'https://www.primevideo.com/', 'amazon prime video'],
  ['Discord', 'https://discord.com/app', 'dis cord'], ['Slack', 'https://app.slack.com/client', ''], ['WhatsApp', 'https://web.whatsapp.com/', "whats app|what's app|whatsapp web"], ['Telegram', 'https://web.telegram.org/', ''], ['Messenger', 'https://www.messenger.com/', 'facebook messenger'],
  ['Microsoft Teams', 'https://teams.microsoft.com/', 'ms teams|teams'], ['Outlook', 'https://outlook.live.com/mail/', 'hotmail|microsoft outlook|out look'], ['OneDrive', 'https://onedrive.live.com/', 'one drive'], ['Yahoo Mail', 'https://mail.yahoo.com/', ''], ['Proton Mail', 'https://mail.proton.me/', 'protonmail'], ['iCloud', 'https://www.icloud.com/', 'i cloud'],
  ['Notion', 'https://www.notion.so/', ''], ['Trello', 'https://trello.com/', ''], ['Asana', 'https://app.asana.com/', ''], ['Linear', 'https://linear.app/', ''], ['Airtable', 'https://airtable.com/', 'air table'], ['Todoist', 'https://app.todoist.com/', ''], ['ClickUp', 'https://app.clickup.com/', 'click up'], ['Miro', 'https://miro.com/app/', ''],
  ['Figma', 'https://www.figma.com/', 'fig ma'], ['Canva', 'https://www.canva.com/', ''], ['Photopea', 'https://www.photopea.com/', ''], ['Excalidraw', 'https://excalidraw.com/', ''], ['Dropbox', 'https://www.dropbox.com/', 'drop box'],
  ['GitHub', 'https://github.com/', 'git hub'], ['GitLab', 'https://gitlab.com/', 'git lab'], ['Vercel', 'https://vercel.com/', ''], ['Supabase', 'https://supabase.com/dashboard', ''], ['Replit', 'https://replit.com/', 'repl it'], ['Stack Overflow', 'https://stackoverflow.com/', ''], ['Hacker News', 'https://news.ycombinator.com/', ''],
  ['ChatGPT', 'https://chatgpt.com/', 'chat gpt|chat g p t|chatgbt|chat gbt'], ['Claude', 'https://claude.ai/', 'claude ai|claude web'], ['Perplexity', 'https://www.perplexity.ai/', ''], ['Grok', 'https://grok.com/', ''],
  ['Reddit', 'https://www.reddit.com/', 'read it'], ['X', 'https://x.com/', 'twitter|x twitter'], ['Instagram', 'https://www.instagram.com/', 'insta'], ['Facebook', 'https://www.facebook.com/', 'face book'], ['TikTok', 'https://www.tiktok.com/', 'tick tock|tik tok'], ['LinkedIn', 'https://www.linkedin.com/', 'linked in'],
  ['Pinterest', 'https://www.pinterest.com/', ''], ['Snapchat', 'https://web.snapchat.com/', ''], ['Bluesky', 'https://bsky.app/', 'blue sky'], ['Threads', 'https://www.threads.com/', ''], ['Substack', 'https://substack.com/', ''], ['Medium', 'https://medium.com/', ''],
  ['Amazon', 'https://www.amazon.com/', ''], ['eBay', 'https://www.ebay.com/', 'e bay'], ['Etsy', 'https://www.etsy.com/', ''], ['Uber Eats', 'https://www.ubereats.com/', ''], ['DoorDash', 'https://www.doordash.com/', 'door dash'], ['Airbnb', 'https://www.airbnb.com/', 'air bnb|air b and b'],
  ['Wikipedia', 'https://www.wikipedia.org/', 'wiki'], ['The New York Times', 'https://www.nytimes.com/', 'new york times|ny times|nyt'], ['BBC News', 'https://www.bbc.com/news', 'bbc|the bbc'], ['Canvas', 'https://canvas.instructure.com/', ''], ['Quizlet', 'https://quizlet.com/', ''], ['Duolingo', 'https://www.duolingo.com/', 'duo lingo'], ['Khan Academy', 'https://www.khanacademy.org/', ''],
  ['Robinhood', 'https://robinhood.com/', 'robin hood'], ['PayPal', 'https://www.paypal.com/', 'pay pal'], ['Shopify', 'https://admin.shopify.com/', ''], ['Stripe', 'https://dashboard.stripe.com/', ''], ['Zillow', 'https://www.zillow.com/', ''], ['Chess.com', 'https://www.chess.com/', 'chess'],
];
/** Plain words that mean one of them, unless something on the board is called that. */
const WEAK = { email: 'Gmail', 'e-mail': 'Gmail', emails: 'Gmail', mail: 'Gmail', inbox: 'Gmail', calendar: 'Google Calendar', maps: 'Google Maps', docs: 'Google Docs', sheets: 'Google Sheets', slides: 'Google Slides', drive: 'Google Drive', translate: 'Google Translate' };
const WEAK_TITLES = new Set(['X', 'Medium', 'Threads', 'Linear', 'Canvas', 'Messenger', 'Grok', 'Chess.com', 'Google Keep', 'Wikipedia']); // also ordinary words, or said about other things
const BY = new Map(); for (const [title, url, more] of SITES) for (const name of [title.toLowerCase(), ...more.split('|').filter(Boolean).map((n) => n.replace('\\+', '+'))]) BY.set(name, { title, url });

/** The first ones to offer where people choose with a press. */
export const OFTEN = ['Gmail', 'Google Calendar', 'Google Docs', 'YouTube', 'Spotify', 'WhatsApp', 'Discord', 'Notion', 'ChatGPT', 'GitHub', 'Instagram', 'Google Maps'];
const plainly = (text) => String(text || '').toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim();
/** The web app with this name, or null. `weak` says that the name is also an ordinary word. */
export function siteCalled(name) {
  const said = plainly(name); const site = BY.get(said) || BY.get(said.replace(/^(?:the|my|our) /, '')); if (site) return { ...site, weak: WEAK_TITLES.has(site.title) && said !== 'twitter' };
  const other = WEAK[said.replace(/^(?:the|my|our) /, '')]; return other ? { ...BY.get(other.toLowerCase()), weak: true } : null;
}

/** Only https, only a name on the internet: never this Mac, a machine at home, or a bare number. Gives the address as it is loaded, or null. */
export function webAddress(text) {
  let url; try { url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (url.protocol === 'http:') url.protocol = 'https:'; const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2000 || /[\s"'<>\\]/.test(url.href)) return null;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:[a-z]{2,24}|xn--[a-z0-9-]+)$/.test(host) || /(?:^|\.)(?:localhost|local|internal|home|lan|test|invalid|example|onion|arpa)$/.test(host)) return null;
  return url.href;
}
/* What is said after a dot and is no file or sentence. "report.pdf" and "etc.then" are none. */
const ENDS = 'com|org|net|edu|gov|io|tv|co|app|dev|ai|so|me|ly|gg|fm|us|uk|ca|au|de|fr|es|it|nl|be|ch|at|se|no|dk|fi|pl|pt|gr|ie|cz|ro|tr|ru|ua|jp|cn|kr|in|br|mx|ar|cl|za|eg|ma|ae|sa|il|ir|nz|sg|hk|tw|id|th|vn|ph|my|pk|ng|ke|info|biz|xyz|online|site|store|shop|blog|news|live|cloud|tech|design|studio|space|world|page|link|wiki|art|music|games?|video|social|chat|to|is|cc|eu|asia|academy|school|health|finance|bank|travel|museum|int|mil';
const ADDRESS = new RegExp(`^(?:https?://)?(?:[a-z0-9-]+\\.)+(?:${ENDS})(?:[/?#]\\S*)?$`, 'i');
/** "nytimes.com", "www.bbc.co.uk/news", and said out loud "ny times dot com". */
export function addressIn(text) {
  const said = String(text || '').trim().replace(/ (?:dot|point) (?=[a-z])/gi, '.').replace(/ slash /gi, '/').replace(/[.,!?]+$/, ''); const dotted = said !== String(text || '').trim().replace(/[.,!?]+$/, '');
  const word = dotted ? said.replace(/\s+/g, '') : said; if (!ADDRESS.test(word)) return null;
  const url = webAddress(word); return url && { url, title: new URL(url).hostname.replace(/^www\./, '') };
}
const FRONT = '(?:www|m|app|web|mail|docs|play|open|en|de|fr|es|it|news|blog)'; const TWO = '(?:co|com|org|ac|gov|net|edu)\\.[a-z]{2}';
/** An address with nothing of anybody's in it: no path, no question, no part in front that could be a message. All that Claude may open by itself. */
export function isBareAddress(url) { const u = new URL(url); return u.pathname === '/' && !u.search && !u.hash && new RegExp(`^(?:${FRONT}\\.)?[a-z0-9-]{1,30}\\.(?:${TWO}|[a-z]{2,12})$`).test(u.hostname); }
/** Where to look something up, by the name of the place. */
const LOOKUP = { google: 'https://www.google.com/search?q=', youtube: 'https://www.youtube.com/results?search_query=', amazon: 'https://www.amazon.com/s?k=', wikipedia: 'https://en.wikipedia.org/w/index.php?search=', reddit: 'https://www.reddit.com/search/?q=', 'google maps': 'https://www.google.com/maps/search/?api=1&query=', maps: 'https://www.google.com/maps/search/?api=1&query=', spotify: 'https://open.spotify.com/search/', ebay: 'https://www.ebay.com/sch/i.html?_nkw=', github: 'https://github.com/search?q=' };
export const LOOKS = Object.keys(LOOKUP).sort((a, b) => b.length - a.length).join('|');
export function lookup(place, what) { const start = LOOKUP[plainly(place)]; const site = siteCalled(place); return start && site ? { title: `${site.title}: ${what}`.slice(0, 200), url: start + encodeURIComponent(what) } : null; }
export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
