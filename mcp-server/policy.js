import { execFile } from 'child_process';
import { spoergIkonet } from './godkend.js';

/// Tre niveauer. Inddelingen er ikke kosmetisk - den afgoer hvad der kan ske
/// mens mennesket ikke kigger.
export const TIER = { READ: 'read', WRITE: 'write', DANGER: 'danger' };

/// Programmer hvor ENHVER handling spoerger, hver gang, uanset tilstand.
///
/// To slags: dem der opbevarer hemmeligheder, og dem hvor et tastetryk ER en
/// kommando. Et klik i en terminal er ikke et klik i en tekstbehandler - det
/// kan slette et helt hjemmebibliotek. Vores egen analyse fra juni pegede
/// praecis paa den vej: en prompt-indsproejtning under "research" der bliver
/// til en fysisk handling i et terminalvindue.
/// ⛔ DELT I TO 22/9-2026, efter at Gustav sagde ja til begge dele af et valg
///    der kun giver mening samlet.
///
///    Foer i dag var der ÉN liste, og den spurgte ved HVER handling. MAALT i
///    hans egen revisionslog: 283 dialoger paa to dage, alle med Terminal som
///    maal, alle i `allow`. Han saa dem og troede det var samtykke-porten der
///    var i stykker. Det var den ikke - det var den her liste, der virkede
///    efter hensigten og var uudholdelig.
///
///    Og listen manglede det sted agenten FAKTISK koerer: Cursor, VS Code og
///    hans egen IDE. Et tastetryk i en integreret terminal ER en kommando, og
///    forsiden lover «no shell execution». Det loefte var sandt om serveren og
///    usandt om resultatet.
///
///    De to ting kunne ikke rettes hver for sig: at saette IDE'erne paa en
///    liste der spoerger hver gang, ville have gjort produktet ubrugeligt
///    praecis der hvor det bruges mest.

/// Spoerger HVER gang, i hver tilstand. Ingen session-rabat.
///
/// Det her er forskellen paa «jeg gav agenten lov til at arbejde» og «jeg gav
/// agenten min adgangskode». Et samtykke der daekker resten af sessionen, maa
/// aldrig daekke et adgangskode-program.
export const ALWAYS_ASK_APPS = new Set([
  'com.apple.keychainaccess', 'com.apple.Passwords',
  'com.agilebits.onepassword', 'com.agilebits.onepassword7', 'com.1password.1password',
  'com.bitwarden.desktop', 'com.lastpass.LastPass', 'com.dashlane.Dashlane',
  'com.maxgoedjen.Secretive.Host',
  // 0.4.2 (review-team F2.3): kun id'er laest i leverandoerens egen kilde (test/app-lister.mjs KILDER).
  //    Strongbox, Keeper og NordPass mangler, fordi deres id ikke kunne citeres derfra.
  'org.keepassxc.keepassxc', 'me.proton.pass.electron', 'in.sinew.Enpass-Desktop.App',
  // 0.4.2 r2 (uafhaengigt review 20/11, F5): Enpass fra Mac App Store har et andet id end pakken fra
  //    enpass.io, og sammenligningen er eksakt. Kilde i test/app-lister.mjs KILDER.
  'in.sinew.Enpass-Desktop'
]);

/// Spoerger ÉN gang pr. program pr. session.
///
/// Et sted hvor en kommando kan koere. Samme beskyttelse - mennesket skal
/// sige ja foer agenten roerer det - men uden at spoerge 283 gange om det
/// samme program paa to dage.
///
/// ⛔ Editorer hoerer til her, ikke udenfor. Det er DER agenten koerer, og en
///    integreret terminal ser ud som et hvilket som helst tekstfelt i traeet.
export const SPOERG_PR_SESSION = new Set([
  'com.apple.Terminal', 'com.googlecode.iterm2',
  'dev.warp.Warp-Stable', 'dev.warp.Warp-Preview',
  'co.zeit.hyper', 'net.kovidgoyal.kitty', 'io.alacritty',
  'org.alacritty',                            // 0.4.2: Alacritty's egen Info.plist; io.alacritty bliver staaende
  'com.vscodium', 'com.vscodium.VSCodiumInsiders',
  'com.mitchellh.ghostty', 'com.github.wez.wezterm', 'org.tabby',
  'com.microsoft.VSCode', 'com.microsoft.VSCodeInsiders',
  'com.todesktop.230313mzl4w4u92',            // Cursor
  'com.agent360.ide', 'dev.zed.Zed', 'com.exafunction.windsurf',
  'com.jetbrains.intellij', 'com.jetbrains.pycharm', 'com.jetbrains.WebStorm',
  // 0.4.2: Community-udgaverne (intellij-community's egne byggefiler). GoLand, Rider, CLion,
  //    PhpStorm og Android Studio mangler: deres id kunne ikke citeres fra en leverandoerkilde.
  'com.jetbrains.intellij.ce', 'com.jetbrains.pycharm.ce'
]);

/// Hvilke programmer har mennesket allerede sagt ja til i DENNE session?
/// Kun i hukommelsen: lukkes serveren, er samtykket vaek.
const sessionGodkendte = new Set();
export function glemSessionsProgrammer() { sessionGodkendte.clear(); }
export function sessionsProgrammer() { return [...sessionGodkendte]; }

/// Menupunkter der ALTID spoerger, ogsaa i `allow`.
///
/// ⛔ Det her er en HEURISTIK, og det siges ogsaa til mennesket i dialogen.
///    Huset har en regel om at danske ord ikke kan baere en regel - otte
///    substring-fejl i een fil, fordi "slet" ogsaa staar i "sletning af
///    markering". Den regel gaelder stadig, OG asymmetrien er en anden her:
///    en falsk positiv koster een dialog, en falsk negativ kan koste en
///    browserhistorik eller en postkasse. Derfor er listen bred med vilje,
///    og dialogen viser HELE stien, saa mennesket - ikke listen - afgoer det.
///
///    Dansk og engelsk, fordi menulinjen er paa systemets sprog: Gustavs
///    Chrome siger "Slet browserdata…", ikke "Clear browsing data…".
const FARLIGE_MENUORD = [
  'slet', 'delete', 'ryd', 'clear', 'erase', 'fjern', 'remove',
  'nulstil', 'reset', 'papirkurv', 'trash', 'afslut', 'quit',
  'log ud', 'sign out', 'log out', 'deaktiver', 'deactivate',
  'afinstaller', 'uninstall', 'formater', 'format disk'
];

/// ⛔ 0.4.2 (review-team 19/11, F2.2, MAALT mod 12a997f): listen ovenfor kendte ikke de
///    knapper der koster arbejde uden at «slette» noget: «Discard All Changes» og «Discard
///    All 3 Files» (VS Code, GitHub Desktop), «Empty Bin» og «Move to Bin» (britisk Finder),
///    «Forkast ændringer», «Kassér», «Papierkorb entleeren», «Replace», «Erstat», «Revert»,
///    «Wipe». For en KNAP (computer_press/computer_click) er ordene alt porten har - der er
///    ingen genvej at falde tilbage paa, som for menuerne. README lovede «Anything that
///    deletes or clears asks every time», og det holdt ikke for dem.
///
///    HELE ord her, ikke delstrenge: «bin» staar i «Combine», «tøm» i «Tømrer», «erstat» i
///    «Erstatning». Sammenlignes uden accenter og i smaa bogstaver («Kassér» = «kasser»,
///    «Löschen» = «loschen»), og ’ er '. Engelsk, dansk og tysk.
///    Valgt med vilje, fordi et spoergsmaal for meget er billigere end tabt arbejde:
///    - «Replace»/«Erstat»/«Ersetzen» spoerger ogsaa i en soegelinjes «Replace All», og
///      «Find and Replace…» i en menu - en erstatning i et helt dokument er en skrivning.
///    - «Don't Save»/«Gem ikke»/«Nicht sichern» i en gem-dialog kasserer ugemt arbejde.
///    - «Empty» og «Bin» alene, fordi bekraeftelsesboksen kan hedde bare «Empty».
/// ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F1, MAALT i AppKits egne oversaettelser paa macOS 26.4,
///    Document.loctable og MenuCommands.loctable): macOS' EGNE knapper paa dansk og tysk slap
///    igennem, mens README lovede dansk og tysk. «Discard Changes» hedder «Annuller ændringer»,
///    knappen «Revert» hedder «Vend tilbage» og «Letzte Version», og menuen «Revert To» hedder
///    «Tilbage til». Kun som HELE fraser: «Annuller» alene er Cancel, «Tilbage» alene er Back.
///    test/farlige-ord.mjs 6 maaler listen mod AppKits tabeller, ogsaa paa den Mac den koerer paa.
///    «Vend tilbage», «Tilbage til» og «Letzte Version» staar i HELE_NAVNE nedenfor (D1).
const FARLIGE_HELE_ORD = [
  'discard', 'revert', 'wipe', 'replace', 'overwrite', 'empty', 'bin', 'purge', 'destroy',
  "don't save", 'dont save',
  'forkast', 'kassér', 'erstat', 'overskriv', 'tøm', 'gem ikke',
  'annuller ændringer',
  'verwerfen', 'löschen', 'entfernen', 'papierkorb', 'entleeren', 'leeren', 'ersetzen',
  'überschreiben', 'zurücksetzen', 'beenden', 'abmelden', 'deinstallieren', 'nicht sichern',
  'nicht speichern', 'schließen'
];
/// ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F4, MAALT paa 0f4e76e): de engelske ord i boejet form gik
///    igennem - «Discarding…», «Discarded», «Reverting», «Replacing», «Wiped», «Overwriting», «Purging»,
///    «Destroying» - og det gjorde «Do Not Save», den lange form af «Don't Save». Hele ord ligesom listen
///    ovenfor, saa «Replacement», «Purgatory» og «Reversed» gaar fri. Samme normalisering (navneUdgaver).
///    Dansk og tysk er IKKE boejet (VURDERET): knapperne staar i bydeform/navneform, og de boejede former
///    rammer almindelige ord («tømmer» = traelast, «kasserer» = kassemedarbejder, «entfernt» = fjern).
/// ⛔ Delta-review 21/11 (D2, MAALT paa e28a59c): formerne med -s er navneord eller 3. person, aldrig en knaps
///    bydeform, og de spurgte i «Baby Wipes», «Add Wet Wipes to cart», «Replaces part #123», «Empties return» og
///    «Discards pile». De er fjernet. «Replaced», «Overwritten» og «Destroyed» spurgte i statustekst og titler
///    («Replaced 3 occurrences», «Overwritten by sync», «Destroyed (film)») og staar nu i HELE_NAVNE: de spoerger
///    kun som hele navnet. Resten af boejningen er uaendret.
const BOEJEDE_FORMER = [
  'discarding', 'discarded', 'reverting', 'reverted',
  'wiping', 'wiped', 'replacing',
  'overwriting', 'overwrote', 'emptying', 'emptied',
  'purging', 'purged', 'destroying',
  'do not save'
];
/// ⛔ Delta-review 21/11 (D1, MAALT paa 6f2b5c3): «tilbage til», «vend tilbage» og «letzte version» stod i listen
///    ovenfor og spurgte HVOR SOM HELST i navnet. Saa spurgte almindelig navigation hver gang: «Tilbage til forsiden»,
///    «Gå tilbage til login», «Vend tilbage til appen», «Letzte Version herunterladen» - og macOS' egne menupunkter
///    «Flyt vindue tilbage til Mac» og «Skift tilbage til …». AppKits knapper og menupunkt hedder PRAECIS frasen
///    (Document.loctable og MenuCommands.loctable, test/farlige-ord.mjs 6g), saa disse spoerger nu kun, naar frasen er
///    HELE navnet eller et helt led i menustien («Arkiv > Tilbage til > Sidst gemte»), med eller uden «…» bagefter.
///    Samme normalisering som resten (navneUdgaver). En falsk negativ her er en knap der hedder mere end frasen.
///
/// ⛔ Release-review 25/11 (R4, MAALT paa cf7b99a mod 5.363 menu- og knaptitler i denne Macs egne oversaettelsestabeller): D1 slap
///    dermed ogsaa macOS' EGNE «Revert»-kommandoer fri paa dansk, for de hedder MERE end frasen: «Tilbage til gemt» (TextEdit,
///    Terminal, Grapher, Billedfremviser), «Tilbage til original» (Fotos), «Vend tilbage til snapshot…» (Diskvaerktoej) m.fl. De
///    spurgte paa 6f2b5c3, og de engelske titler spoerger. Hver titel staar nu her som HELT navn - ogsaa de tyske, som aldrig har
///    spurgt («Zurück zur letzten Version», «Zurück zum Original»). test/farlige-ord.mjs 6j laeser titlerne fra programmernes egne
///    tabeller paa den Mac proeven koerer paa, saa en ny titel fra Apple goer proeven roed. Kendt graense: hvor Apple oversaetter
///    «Revert» til «Tilbage», «Zurück», «Abbrechen» eller «Standard» alene, kan ingen liste skelne det fra Back, Cancel og Default.
const HELE_NAVNE = [
  'vend tilbage', 'tilbage til', 'letzte version',
  'tilbage til gemt', 'tilbage til original', 'tilbage til originalt mærke', 'tilbage til oprindelig lokalitet',
  'tilbage til standard', 'tilbage til standarder', 'vend tilbage til snapshot', 'vend tilbage til sidst gemte version',
  'tilbagestil',
  // Genlaesningen R5 1-B (25/11, MAALT i Noter og AppKits Bindings.loctable): knappen «Discard Change» hedder PRAECIS «Annuller
  // ændring». Som helt ORD spurgte den ogsaa inde i Noters «Annuller ændring af rækkefølge på kolonne» - det er Cancel reorder column.
  'annuller ændring',
  'zurück zur letzten version', 'zurück zum original', 'originalbeschriftung wiederherstellen', 'ursprünglichen ort wiederherstellen',
  'replaced', 'overwritten', 'destroyed'
];
const udenAccenter = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[’‘`´ʼ]/g, "'");
const somMoenster = (o) => udenAccenter(o).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const HELE_ORD_RE = new RegExp('(^|[^\\p{L}\\p{N}])('
  + [...FARLIGE_HELE_ORD, ...BOEJEDE_FORMER].map(somMoenster).join('|')
  + ')(?=[^\\p{L}\\p{N}]|$)', 'u');
// Hele leddet: frasen, intet andet. Et «…» bagefter (NFKC har gjort det til «...») tager udenKanter nedenfor, foer leddet sammenlignes
// (genlaesningen R5, 25/11: regexens egen ellipse-del kunne derfor aldrig goere en forskel). «Log <navn> ud» er Apple-menuens Log Out paa dansk
// («Log %@ ud…», AppKit): 'log ud' i listen ovenfor finder den ikke, fordi navnet staar imellem. Et navn, der begynder med «ind»
// eller «på» som et helt ord, er et login («Log ind for at tjekke ud» paa en dansk betalingsside; genlaesningen R5 1-C, 25/11).
// Navnet sammenlignes uden accenter, saa «på» staar her som «pa».
const HELT_NAVN_RE = new RegExp('^(?:' + HELE_NAVNE.map(somMoenster).join('|') + '|log (?!ind\\b|pa\\b).{1,80} ud)$', 'u');
// Tegn der hverken er bogstaver eller tal i leddets ender taeller ikke med: «Vend tilbage.», «"Vend tilbage"» og «Tilbage til gemt …»
// er stadig HELE navnet (release-review 25/11, 3b). Det der staar INDE i navnet, goer det til et andet navn («Tilbage til forsiden»).
const udenKanter = (led) => led.trim().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');

/// Navnet som ordene sammenlignes med - i de udgaver et menneske ville laese som det samme.
///
/// ⛔ 0.4.2 r2 (uafhaengigt review 20/11, F2+F3, MAALT paa 0f4e76e): «Gem<U+00A0>ikke»,
///    «Don’t<U+00A0>Save», «Nicht<U+00A0>sichern» og «Gem  ikke» (to mellemrum) gik igennem, og
///    det gjorde «Dis<U+200B>card», «Re<U+200D>vert», «ＤＩＳＣＡＲＤ» og fra den gamle liste
///    «De<U+200B>lete» og «Sl<U+200B>et» ogsaa. AppKit bruger selv U+00A0 i tyske knaptekster
///    («Alte Versionen löschen<U+00A0>…»), saa formen findes i macOS - resten kraever en side der
///    navngiver sin knap saadan med vilje. Derfor, foer noget sammenlignes:
///    1. NFKC: fuld bredde, faste mellemrum og ligaturer bliver til de almindelige tegn.
///    2. Usynlige tegn (Unicode Default_Ignorable_Code_Point: U+200B-200F, U+00AD, U+2060-206F,
///       U+FEFF, variantvaelgere …) proeves BAADE fjernet og som mellemrum. Fjernes de kun, kan en
///       ordgraense forsvinde («Gem<U+200B>ikke» bliver «Gemikke») - laeren fra R22.
///    3. Alle mellemrum, ogsaa flere i traek og tabulatorer, bliver ét.
///    Er EN af udgaverne farlig, er navnet farligt: en falsk positiv koster ét spoergsmaal.
///    Kendt graense (VURDERET): bogstaver fra et andet alfabet der ligner latinske (kyrillisk «с» i
///    «Disсard») foldes ikke. Det kraever en forvekslingstabel, og ordlisten er stadig en heuristik.
const USYNLIGE_TEGN = /\p{Default_Ignorable_Code_Point}/gu;
const MELLEMRUM = /[\s\p{Z}]+/gu;
function navneUdgaver(navn) {
  const n = String(navn || '').normalize('NFKC');
  return [...new Set([n.replace(USYNLIGE_TEGN, ''), n.replace(USYNLIGE_TEGN, ' ')]
    .map((u) => u.replace(MELLEMRUM, ' ')))];
}

function navnErFarligt(udgave) {
  const p = udgave.toLowerCase();
  if (HELE_ORD_RE.test(udenAccenter(p))) return true;
  // Hvert led i en menusti for sig (et knapnavn er ét led): «Arkiv > Tilbage til > Sidst gemte».
  if (udenAccenter(p).split('>').some((led) => HELT_NAVN_RE.test(udenKanter(led)))) return true;
  return FARLIGE_MENUORD.some(o => p.includes(o)) || LUKKE_ORD.test(p);
}

/// Ser stien farlig ud? Sammenlignes i smaa bogstaver, paa HELE stien - saa
/// "Arkiv > Slet browserdata" fanges, og det goer "Rediger > Slet" ogsaa.
export function menuSerFarlig(path) {
  return navneUdgaver(path).some(navnErFarligt);
}

/// ⛔ 1/10 (konsulent-panelet, maalt paa Gustavs Mac): Skaks danske menu siger
///    «Slut Skak», ikke «Afslut». Ingen ord paa listen matchede, og et ugemt parti
///    blev lukket uden at nogen blev spurgt. Det samme gjaldt «Luk» og
///    Aktivitetsovervaagnings «Slut proces». Hele ord, saa «Slutdato» og
///    «Genaabn lukkede faner» gaar fri. Ordene er kun et gulv: GENVEJEN afgoer det
///    (`menuGenvejErFarlig` i index.js), for Cmd+Q er Cmd+Q paa alle sprog.
const LUKKE_ORD = /(^|[^\p{L}])(slut|luk|close)(?=[^\p{L}]|$)/u;

/// ⛔ FUNDET AF MODSTANDER-REVIEWET 21/9: en ugatet slettekanal.
///
///    Forsiden lover: «Anything that deletes or clears asks every time,
///    recognised from the words in the action itself». Den genkendelse er
///    `menuSerFarlig` - og den bruges KUN paa `computer_menu`.
///
///    `computer_key {combo: "cmd+q"}` goer det samme som `computer_quit`,
///    som er alwaysAsk OG skjult i baggrund. Tastetrykket er ingen af delene.
///    `cmd+shift+delete` toemmer papirkurven i en browser. Begge gik lige
///    igennem i `allow`, som er standarden.
///
///    Samme ord, samme konsekvens, to forskellige regler. Nu én.
const FARLIGE_TASTER = new Set([
  'cmd+q', 'cmd+w', 'cmd+delete', 'cmd+backspace',
  'cmd+shift+delete', 'cmd+shift+backspace',
  'ctrl+c', 'ctrl+d',              // afbryd / luk en terminal-session
  'cmd+shift+q',                   // log ud
]);

/// Ser tastetrykket ud som noget der lukker, sletter eller toemmer?
///
/// ⛔ Sammenlignes paa den NORMALISEREDE hele kombination, aldrig paa en
///    delstreng: «cmd+shift+delete» indeholder «delete», og en delstreng-regel
///    ville ogsaa faelde «forwarddelete» og «cmd+shift+d». Huset har betalt
///    for den fejlklasse otte gange paa én fil.
/// ⛔ SENDE-PORTEN (29/9, dommen 28/9 D4 + trin 7).
///    Programmer hvor én handling kan sende noget til et andet menneske. En
///    besked til et rigtigt menneske kan ikke kaldes tilbage, saa HVER
///    afsendelse spoerger - én gang pr. besked, med modtager og tekst laest fra
///    skaermen af serveren, aldrig af modellen. Kun computer-mcp's egne kald:
///    browser-mcp og `osascript` gaar uden om (se SECURITY.md).
// ⛔ Runde 1 30/9 (Astra 1, Fable F3/F7/F8/P3): chat og mail er ikke det samme.
//    I en chat SENDER Return og et linjeskift; i mail er de en ny linje, og
//    cmd+Return / cmd+shift+D sender. Og webchat/webmail i en browser er ogsaa
//    en afsendelse - genkendt paa vinduets titel. FaceTime er ude: et opkald er
//    ikke en besked, og porten lover ikke at fange det.
export const CHAT_APPS = new Set([
  'net.whatsapp.WhatsApp', 'desktop.WhatsApp', 'com.apple.MobileSMS',
  'com.tinyspeck.slackmacgap', 'ru.keepcoder.Telegram', 'org.telegram.desktop',
  'org.whispersystems.signal-desktop', 'com.hnc.Discord', 'com.microsoft.teams2', 'com.microsoft.teams',
  'com.facebook.archon.developerID', 'com.skype.skype', 'us.zoom.xos', 'com.viber.osx',
  'com.automattic.beeper.desktop'
]);
export const MAIL_APPS = new Set([
  'com.apple.mail', 'com.microsoft.Outlook', 'com.readdle.smartemail-Mac', 'com.superhuman.electron',
  'org.mozilla.thunderbird'
]);
export const BESKED_APPS = new Set([...CHAT_APPS, ...MAIL_APPS]);
// ⛔ R10c (Opus R10-O6, MAALT): listen var kortere end hjaelperens (Accessibility.swift chromiumBrowsere + andreBrowsere), saa
//    en webchat-Send i Chrome Beta blev klikket uden spoergsmaal. Nu de samme id'er, sammenlignet uden store/smaa bogstaver,
//    plus Chromes kanaler efter segmentreglen (com.google.chrome.*). test/claims-offline.mjs holder de to lister i takt.
export const BROWSERE = new Set([
  'com.apple.Safari', 'com.apple.SafariTechnologyPreview', 'com.google.Chrome', 'com.google.Chrome.beta',
  'com.google.Chrome.dev', 'com.google.Chrome.canary', 'com.google.chrome.for.testing',
  'org.chromium.Chromium', 'company.thebrowser.Browser', 'com.microsoft.edgemac', 'com.microsoft.edgemac.Beta',
  'com.microsoft.edgemac.Dev', 'com.microsoft.edgemac.Canary', 'org.mozilla.firefox',
  'org.mozilla.firefoxdeveloperedition', 'org.mozilla.nightly', 'com.brave.Browser', 'com.brave.Browser.beta',
  'com.brave.Browser.nightly', 'com.operasoftware.Opera', 'com.vivaldi.Vivaldi',
  // Foer npm (Opus R11-O5): Opera GX, Comet, Dia, Orion, DuckDuckGo, Zen - id'erne fra Homebrew cask-dataen 6/11.
  'com.operasoftware.OperaGX', 'ai.perplexity.comet', 'company.thebrowser.dia', 'com.kagi.kagimacOS',
  'com.duckduckgo.macos.browser', 'app.zen-browser.zen', 'org.mozilla.com.zen.browser'
]);
const BROWSERE_LAV = new Set([...BROWSERE].map((b) => b.toLowerCase()));
// ⛔ Runde 2 30/9 (Astra 4, Fable 7): «Signal processing - Wikipedia» og «Teams of the
//    year» blev chat, «Google Chat» blev det ikke, og «Gmail - Slack» blev mail. Nu
//    forankrede navne, chat foerst (dér sender Return), og signal ude (ingen webklient).
export const WEBCHAT = /(^|[\s|·—–-])(whatsapp|messenger|slack|microsoft teams|telegram( web)?|discord|linkedin|instagram|facebook|google chat|messages \/ x|x\.com)([\s|·—–-]|$)/i;
export const WEBMAIL = /(^|[\s|·—–-])(gmail|outlook|proton ?mail|yahoo mail|icloud mail|fastmail|hey)([\s|·—–-]|$)/i;

/// Er programmet et sted hvor en handling kan sende? 'chat' | 'mail' | 'browser' | null.
export function beskedSlags(bid) {
  if (!bid) return null;
  if (CHAT_APPS.has(bid)) return 'chat';
  if (MAIL_APPS.has(bid)) return 'mail';
  const lav = String(bid).toLowerCase();
  if (BROWSERE_LAV.has(lav) || /^com\.google\.chrome(\.|$)/.test(lav)) return 'browser';
  return null;
}

/// Ord der navngiver en afsendelse, paa en knap eller et menupunkt - paa de
/// sprog en Mac typisk koerer. JS' \b kender ikke æøå/é, saa graensen er et
/// bogstav-tjek. «Besvar»/«Afsend» slap igennem i runde 1 (Astra 1).
export const SENDE_ORD = /(^|[^\p{L}])(send|resend|sende|afsend|indsend|reply|svar|besvar|post|submit|skicka|svara|senden|antworten|absenden|envoyer|r[ée]pondre|enviar|responder|invia|rispondi|verzend|verzenden|beantwoorden)([^\p{L}]|$)/iu;

/// Er en tast en afsendelse? I en chat: Return/Enter med ENHVER modifikator (vi
/// gaetter ikke om shift+return er et linjeskift). I mail: cmd+Return og
/// cmd+shift+D - et almindeligt Return er en ny linje. Samme normalisering som
/// tastevagten.
export function tastSender(combo, slags = 'chat') {
  const dele = String(combo || '').toLowerCase().split('+').map(x => x.trim()).filter(Boolean);
  if (!dele.length) return false;
  const tast = dele[dele.length - 1];
  const mods = new Set(dele.slice(0, -1).map(m => ({ command: 'cmd', meta: 'cmd', control: 'ctrl' }[m] || m)));
  if (tast === 'return' || tast === 'enter') return slags === 'chat' || mods.has('cmd') || mods.has('ctrl');
  return tast === 'd' && mods.has('cmd') && mods.has('shift');
}

export function tastSerFarlig(combo) {
  // ⛔ ASTRA, 25/9 (Critical): vagten sammenlignede en STRENG, hjaelperen
  //    (Input.swift hotkey) laver et SAET af flag. `cmd+cmd+q` og `fn+cmd+q`
  //    matchede ingen streng paa listen - og hjaelperen sendte Cmd+Q. Nu samme
  //    normalisering som hjaelperen, som et saet, og en farlig kombination er
  //    farlig uanset hvilke modifikatorer der ELLERS er trykket ned
  //    (cmd+option+q afslutter ogsaa). Saa kan listen ikke omgaas med ekstra.
  const dele = String(combo || '').toLowerCase().split('+').map(x => x.trim()).filter(Boolean);
  if (!dele.length) return false;
  const tast = dele[dele.length - 1];
  const navn = { cmd: 'cmd', command: 'cmd', meta: 'cmd', shift: 'shift', alt: 'alt', option: 'alt',
                 opt: 'alt', ctrl: 'ctrl', control: 'ctrl', fn: 'fn' };
  const mods = new Set(dele.slice(0, -1).map(m => navn[m] || m));
  for (const farlig of FARLIGE_TASTER) {
    const f = farlig.split('+');
    if (f[f.length - 1] === tast && f.slice(0, -1).every(m => mods.has(m))) return true;
  }
  return false;
}

export const MODES = new Set(['readonly', 'ask', 'allow']);

/// Hvilken tilstand koerer serveren i, og var vaerdien til at forstaa?
///
/// ⛔ 0.4.2 (review-team 19/11, F2.1, MAALT mod 12a997f): `MODES.has(m) ? m : 'allow'`
///    uden trim gjorde «read-only», «readonly » og «ask » til `allow` - fuld styring, og
///    intet sagde det. En bruger der bad om at agenten kun maatte kigge, fik det modsatte.
///    Nu som CMCP_BACKGROUND: en tastefejl slaar ikke beskyttelsen fra. Tom eller ikke sat =
///    standarden (`allow`); en ukendt vaerdi fejler LUKKET til `readonly`, og det siges paa
///    stderr, i computer_permissions og i instruktionerne til modellen (`tilstandAdvarsel`).
export function tilstandOpslag() {
  const raa = process.env.CMCP_MODE;
  const m = String(raa ?? '').trim().toLowerCase();
  if (m === '') return { mode: 'allow', ugyldig: null };
  if (MODES.has(m)) return { mode: m, ugyldig: null };
  return { mode: 'readonly', ugyldig: String(raa) };
}

export function currentMode() {
  return tilstandOpslag().mode;
}

/// Én saetning til mennesket og modellen, naar CMCP_MODE ikke kunne forstaas. Ellers null.
export function tilstandAdvarsel() {
  const { ugyldig } = tilstandOpslag();
  if (ugyldig === null) return null;
  return `CMCP_MODE=${JSON.stringify(ugyldig)} is not a mode, so this server runs read-only: only the tools that look are offered. `
    + 'Valid values: readonly, ask, allow (allow when unset). Fix the value in the client config and restart the client.';
}

/// Hjaelperens tidsbudget (CMCP_BUDGET_SEK): standard og loft - de samme tal som
/// Accessibility.swift `tidsgraense` (test/budget-graense.mjs 3b holder dem i takt).
/// Loftet er serverens standardfrist for et hjaelperkald (helper.js `callHelper`, 30 s).
export const BUDGET_STANDARD_SEK = 10;
export const BUDGET_LOFT_SEK = 30;

/// ⛔ 0.4.2 (GODKENDELSE-0.4.1 F8): vaerdien gik uset videre til hjaelperen. «nan» og «inf»
///    slog vinduets faldbag i sloeringen fra (`x > nan` er altid falsk), og et kaempetal
///    gjorde det samme. Renses her ved start, saa ALLE hjaelperkald arver en ren vaerdi
///    (de arver process.env): et decimaltal fra 0 og op; over loftet bliver det loftet; alt
///    andet fjernes, saa hjaelperen bruger sin standard. Returnerer en linje til stderr, eller null.
///    0 er gyldigt: saa svaertes hvert vindue helt - den sikre retning.
/// ⛔ 0.4.2 r2 (koordinatoren 21/11, MAALT i budget-graense 2b): `trim()` og Swifts `CharacterSet.whitespaces`
///    er ikke det samme saet - Swift tog U+200B med, JavaScript tog U+FEFF med. «3<U+200B>» gav standarden her og
///    3 hos hjaelperen. Nu trimmes kun disse tegn, skrevet ud i begge sprog (Budget.swift `mellemrum`), og et
///    usynligt tegn et hvilket som helst sted goer vaerdien ugyldig: standarden og en linje paa stderr, i begge.
export const BUDGET_MELLEMRUM = '\t\n\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000';
const BUDGET_TRIM = new RegExp(`^[${BUDGET_MELLEMRUM}]+|[${BUDGET_MELLEMRUM}]+$`, 'g');
export function rensBudget(env = process.env) {
  if (env.CMCP_BUDGET_SEK === undefined) return null;
  const raa = String(env.CMCP_BUDGET_SEK);
  const t = raa.replace(BUDGET_TRIM, '');
  if (t === '') { delete env.CMCP_BUDGET_SEK; return null; }
  const v = /^(\d+(\.\d*)?|\.\d+)$/.test(t) ? Number(t) : NaN;
  if (!Number.isFinite(v)) {
    delete env.CMCP_BUDGET_SEK;
    return `CMCP_BUDGET_SEK=${JSON.stringify(raa)} is not a number of seconds from 0 up, so the default (${BUDGET_STANDARD_SEK} s) is used.`;
  }
  if (v > BUDGET_LOFT_SEK) {
    env.CMCP_BUDGET_SEK = String(BUDGET_LOFT_SEK);
    return `CMCP_BUDGET_SEK=${JSON.stringify(raa)} is above the ${BUDGET_LOFT_SEK} s a helper call may take, so ${BUDGET_LOFT_SEK} s is used.`;
  }
  // ⛔ 0.4.2 r2 (F10): den TRIMMEDE tekst, ikke String(v). String(0.0000001) er «1e-7», og hjaelperen godtager nu
  //    praecis dette moenster - en eksponent ville blive til standarden (10 s) i stedet for det strengere tal.
  env.CMCP_BUDGET_SEK = t;
  return null;
}

/// Baggrunds-tilstand: serveren maa ALDRIG tage skaermen.
///
/// ⛔ Gustav, 20/9: "sikre den altid koerer i baggrunden og aldrig tager
///    opmaerksomheden paa skaermen". Det er ikke en vane man kan love sig til -
///    det er en egenskab der skal kunne naegtes med.
///
/// Med CMCP_BACKGROUND=1 afvises alt der:
///   - flytter den rigtige markoer eller sender tastetryk
///   - henter et program frem, starter eller afslutter et
///   - skifter skrivebord
///   - rejser vores EGEN dialog
///
/// Tilbage staar den stille vej: se, og handle gennem tilgaengeligheds-API'et
/// paa et vindue der ligger bagved. Den flytter ingenting mennesket kigger paa.
///
/// ⚠️ Og det aerlige forbehold: vi lover kun noget om det VI goer. Trykker
/// agenten paa en knap i et program, kan programmet selv aabne et vindue. Det
/// er programmets valg, ikke vores - og det staar paa sitet i samme aandedrag.
///
/// Fordi dialogen ogsaa er noget der tager skaermen, kan en skrivende handling
/// i denne tilstand ikke spoerge. Den afvises i ask, og udfoeres kun i allow.
/// At lade den gaa igennem tavst ville vaere et samtykke ingen har givet.
export function baggrund() {
  // ⛔ HISTORIEN, saa ingen vender den tilbage uden at kende den.
  //
  //    20/9 valgte Gustav baggrund som STANDARD efter 283 dialoger paa to dage.
  //    Rigtig reflex, forkert mekanisme. MAALT 21/9: de 283 var ikke
  //    samtykke-porten. 81 var `computer_ask_user` - agenten der SELV valgte at
  //    spoerge. 176 kom i mode=allow, som slet ikke skal spoerge. Og memory fra
  //    samme dag: «intet fra produktet» - de kom fra testkoersler.
  //    Samtykke-porten koster ÉN dialog pr. session (sessionGranted).
  //
  //    Baggrund som standard kostede til gengaeld produktet: 15 af 28
  //    vaerktoejer tilbudt, alle fire skrivende afvist, og `computer_ask_user`
  //    spaerret - saa agenten kunne ikke engang raekke ud til mennesket.
  //
  //    21/9 sagde Gustav retningen tre gange og gav saa ordet: «autonom».
  //    Standarden er derfor FRA. Den der vil koere uovervaaget slaar den til.
  //    Tilbage staar de to porte der faktisk beskytter noget: adgangskode-
  //    programmer og destruktive handlinger spoerger HVER gang, ogsaa i allow.
  //
  //    21/9 SENT: vendt igen, og denne gang uden at koste noget.
  //    Gustav har sagt retningen tre gange, sidst ordret: «det skal koere i
  //    baggrunden, kunne det samme som browsermcp bare paa tvaers af
  //    computeren, og ikke disturbe».
  //
  //    Grunden til at den blev slaaet FRA tidligere paa dagen var at
  //    baggrund skjulte alle tretten skaerm-tagende vaerktoejer. Den grund
  //    findes ikke mere: porten doemmer nu KALDET, ikke navnet, saa type,
  //    key, scroll og click tilbydes med et `app`.
  //
  //    MAALT lige foer skiftet: 19 af 28 vaerktoejer tilbydes i baggrund,
  //    heraf SYV skrivende (menu, set_value, press, click, scroll, type, key).
  //    Foer i dag var tallet 15 og tre.
  //
  //    Den der vil have de ni sidste - move, activate, launch, quit, space,
  //    window, drag, paste, ask_user - slaar baggrund fra med
  //    CMCP_BACKGROUND=0. En tastefejl slaar den IKKE fra: kun de ord der
  //    staar herunder taeller som et nej.
  //
  //    29/9: SKAERM-LAANET (panelet). Er intet sat, ejer mennesket kontakten -
  //    i menulinje-ikonet, med Touch ID, for én agent og hoejst 15 minutter.
  //    Er CMCP_BACKGROUND sat til ja, er det et LOFT: intet laan kommer forbi.
  const v = String(process.env.CMCP_BACKGROUND ?? '').trim().toLowerCase();
  if (v === '') return !laanAktivt();
  return !['0', 'false', 'no', 'off', 'nej', 'fra'].includes(v);
}

let laanTil = 0;
/// Laanet gaelder til `til` (ms). 0 = intet laan.
// Runde 5 (Astra 1): hver aendring af laanet taeller generationen op - saa «intet
// laan -> laan -> intet laan» under ét kald ikke ligner «uaendret».
let laanGen = 0;
export function saetLaan(til) { laanTil = Number(til) || 0; laanGen++; }
/// Laanets tilstand som ét oejebliksbillede: generation + om det er aktivt lige nu.
export function laanOejeblik() { return `${laanGen}:${laanAktivt() ? 1 : 0}`; }
export function laanAktivt() { return Date.now() < laanTil; }
export function laanTilTid() { return laanAktivt() ? laanTil : 0; }
/// Har mennesket laast serveren til baggrund? Saa kan skaermen ikke laanes.
export function baggrundLaast() {
  const v = String(process.env.CMCP_BACKGROUND ?? '').trim().toLowerCase();
  return v !== '' && !['0', 'false', 'no', 'off', 'nej', 'fra'].includes(v);
}

/// De vaerktoejer der ikke kan holdes i baggrunden.
export const TAGER_SKAERMEN = new Set([
  'computer_click', 'computer_move', 'computer_scroll', 'computer_type',
  'computer_key', 'computer_drag', 'computer_paste',
  'computer_activate', 'computer_launch', 'computer_quit',
  'computer_space', 'computer_window', 'computer_ask_user'
]);

/// ⛔ De fire der IKKE laengere behoever at tage skaermen (21/9-2026).
///
///    Indtil i dag var «tager skaermen» en egenskab ved vaerktoejets NAVN.
///    Det var forkert: det der tager skaermen er LEVERINGSKANALEN. De her
///    fire kan nu faa et `app`, og saa gaar haendelsen i dét programs egen
///    koe i stedet for i den globale stroem - markoeren bliver staaende, og
///    intet kommer frem.
///
///    MAALT gennem produktet, mens mennesket arbejdede i en anden app:
///    teksten ankom, markoeren stod stille, forgrunden skiftede ikke, og
///    svaret sagde selv `took_screen: false`.
///
///    De resterende ni kan ikke endnu, og nogle kan aldrig: `move` ER
///    markoeren, `activate` og `space` har som JOB at flytte mennesket, og
///    `ask_user` er en dialog. `drag`, `paste`, `launch`, `quit` og `window`
///    er ikke bygget om endnu - og indtil de er, staar de her som larmende.
/// ⛔ 22/9: `computer_launch` kom til - men den bliver stille af et ANDET felt.
///    De fire input-vaerktoejer er stille naar de navngiver et program;
///    `launch` er stille naar den faar `background: true`. En maengde af navne
///    kunne ikke baere den forskel, saa hvert vaerktoej siger selv hvad der
///    goer DETTE kald stille.
const STILLE_NAAR = {
  computer_type:   (a) => !!a.app,
  computer_key:    (a) => !!a.app,
  computer_scroll: (a) => !!a.app,
  computer_click:  (a) => !!a.app,
  computer_launch: (a) => a.background === true,
  // 29/9: i baggrund spoerger den via menulinje-ikonet, aldrig med en dialog.
  computer_ask_user: () => true,
};

export const KAN_STILLES = new Set(Object.keys(STILLE_NAAR));

/// Hvad mangler kaldet for at blive stille? Bruges i afvisningen, saa
/// modellen faar at vide hvad den skal gøre - ikke bare at den fik nej.
export const MANGLER_FOR_STILLE = {
  computer_type:   'app',
  computer_key:    'app',
  computer_scroll: 'app',
  computer_click:  'app',
  computer_launch: 'background: true',
};

/// Tager DETTE kald skaermen? Ikke vaerktoejet - kaldet.
///
/// Det er hele skiftet: en haandskreven navneliste er en hensigt, og den kan
/// ikke se forskel paa `computer_type` der lander i menneskets vindue og
/// `computer_type --app Slack` der lander i Slacks koe.
export function tagerSkaermen(name, args) {
  if (!TAGER_SKAERMEN.has(name)) return false;
  const stille = STILLE_NAAR[name];
  if (stille && args && stille(args)) return false;
  return true;
}

/// Er DETTE kald den stille udgave af et vaerktoej der ellers tager skaermen?
export function kaldErStille(name, args) {
  const f = STILLE_NAAR[name];
  return !!(f && args && f(args));
}


/// Sessionens samtykke. Bevidst kun i hukommelsen: lukkes serveren, er
/// samtykket vaek. Et samtykke der overlever paa disken, er et samtykke
/// brugeren ikke kan huske at have givet.
let sessionGranted = false;
export function resetSession() { sessionGranted = false; }
export function isSessionGranted() { return sessionGranted; }

/// Spoerger mennesket med en aegte macOS-dialog.
///
/// Svarer ingen inden for tidsgraensen, er svaret NEJ. Det er den eneste
/// forsvarlige standard: en dialog der ender med "ja" fordi ingen saa den,
/// er ikke et samtykke - saa havde vi lige saa godt kunnet lade vaere at spoerge.
/// Hvem viser dialogen?
///
/// ⛔ FUNDET AF RAADGIVEREN 19/9. Spoergeren var haardkodet til
/// `/usr/bin/osascript`, og derfor kunne INGEN proeve paa samtykke-porten koere
/// uden at vise en aegte hvid boks paa menneskets skaerm. MAALT i den rigtige
/// revisionslog: 323 gange paa to dage blev et menneske spurgt, 274 af dem
/// udloeb ubesvaret. Naesten alle kom fra proevekoersler.
///
/// Med denne ene linje kan proeverne saette en attrap ind, koere HELE vejen
/// gennem den rigtige beslutningskode og den rigtige svar-tolkning, og stadig
/// ikke roere skaermen.
///
/// Giver den nogen ny magt til en angriber? Nej. Den der kan saette denne
/// variabel, kan ogsaa saette CMCP_MODE=allow - og saa spoerges der slet ikke.
/// Seam'en aabner intet der ikke allerede var aabent samme vej.
export function spoergerKommando() {
  return process.env.CMCP_OSASCRIPT || '/usr/bin/osascript';
}

export function askTimeout() {
  const v = Number(process.env.CMCP_ASK_TIMEOUT);
  return Number.isFinite(v) && v > 0 ? v : 60;
}

/// ⛔ 1/10 (skaerm-koe-panelet, Astra + Opus 5.5 enige): et skaerm-laan brugte det
///    almindelige 60 s-spoergsmaals-vindue. MAALT i Gustavs egen chat-historik:
///    11 af 12 udloebne skaerm-anmodninger kom INDEN FOR 3 minutter efter at han
///    havde sagt «klar»/«fortsaet» i samme chat - han var der, men naaede ikke
///    at svare paa 60 sekunder. Skaerm-anmodninger faar derfor deres eget,
///    laengere vindue: 5 minutter som standard, 20 minutter som loft (under
///    stdio-graensen paa 30 min for lange MCP-kald i Claude Code - saa kaldet
///    aldrig selv afbrydes af klienten mens det venter).
/// ⛔ 2/11 (Gustav: «fjern det der med, at den skal spoerge om lov til at faa adgang til skaermen. Det skal den bare
///    goere, blive ved med, indtil den har det, hvis det endelig skal»): CMCP_SCREEN_ASK=0 beder ikonet give laanet
///    STRAKS, uden boks og uden Touch ID. Alt andet ved laanet er det samme: én agent ad gangen (ikonets koe), hvert
///    skridt venter mens mennesket bruger tastatur eller mus, og Esc / ⌃⌥⌘. / «Take the screen back now» tager den
///    tilbage. Kun de ord der siger nej, slaar spoergsmaalet fra - en tastefejl beholder det (samme regel som
///    CMCP_BACKGROUND). Giver det en agent ny magt? Nej: den der kan saette variablen, kan ogsaa saette
///    CMCP_BACKGROUND=0, som giver forgrunden helt uden laan - og uden at vente paa mennesket.
export function skaermUdenSpoergsmaal() {
  const v = String(process.env.CMCP_SCREEN_ASK ?? '').trim().toLowerCase();
  return ['0', 'false', 'no', 'off', 'nej', 'fra'].includes(v);
}

export function skaermVentetid() {
  const v = Number(process.env.CMCP_SCREEN_WAIT);
  const sek = Number.isFinite(v) && v > 0 ? v : 300;
  return Math.min(sek, 1200);
}

export function askHuman(title, body, timeoutSec = askTimeout()) {
  return new Promise((resolve) => {
    const script = [
      'display dialog',
      JSON.stringify(body),
      'with title', JSON.stringify(title),
      'buttons {"No", "Yes"} default button "No"',
      `giving up after ${timeoutSec}`
    ].join(' ');
    execFile(spoergerKommando(), ['-e', script], { timeout: (timeoutSec + 10) * 1000 }, (err, stdout) => {
      if (err) return resolve(false);
      const out = String(stdout);
      if (/gave up:true/.test(out)) return resolve(false);
      resolve(/button returned:Yes/.test(out));
    });
  });
}

/// Beder mennesket goere noget selv - og returnerer KUN om det blev gjort.
///
/// ⛔ Den returnerer aldrig tekst. Det er hele pointen. Panelet 19/9 (Fable +
/// sikkerhedsgennemgangen) landede uafhaengigt af hinanden paa samme udgave:
/// agenten saetter fokus i feltet, mennesket taster paa sit EGET tastatur, og
/// vi faar en boolean tilbage. Ingen kodesti i produktet holder nogensinde en
/// hemmelighed - heller ikke i hukommelsen, heller ikke i tyve millisekunder.
///
/// Soesterproduktet goer det modsatte: `browser_ask_user` har et
/// `type: password`-felt og sender vaerdien til modellen. Det er ikke en
/// praecedens vi foelger - det er en aaben fejl vi ikke kopierer.
///
/// `hvor` skrives af SERVEREN, ikke af modellen. Uden den linje kan en
/// prompt-indsproejtning faa dialogen frem paa et falsk paaskud og faa
/// mennesket til at taste i et felt agenten selv har valgt.
export function askHumanToDo(message, hvor, timeoutSec = askTimeout()) {
  const body = [
    String(message).slice(0, 400),
    '',
    hvor ? `What you type goes into: ${hvor}` : 'We could not work out where this lands. Check for yourself before you type.',
    '',
    'Computer MCP does not see what you type, and it is not written to the log.'
  ].join('\n');
  return new Promise((resolve) => {
    const script = [
      'display dialog', JSON.stringify(body),
      'with title', JSON.stringify('Computer MCP'),
      'buttons {"Cancel", "Done"} default button "Done"',
      `giving up after ${timeoutSec}`
    ].join(' ');
    execFile(spoergerKommando(), ['-e', script], { timeout: (timeoutSec + 10) * 1000 }, (err, stdout) => {
      if (err) return resolve(false);
      const out = String(stdout);
      if (/gave up:true/.test(out)) return resolve(false);
      resolve(/button returned:Done/.test(out));
    });
  });
}

/// Afgoer hvad der skal ske med ét kald. Returnerer {allow, reason, asked}.
export async function decide({ tier, targetBundleId, describe, alwaysAsk = false, hvorfor = null, ikon = null, aldrigViaIkonet = false }) {
  const mode = currentMode();

  // ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9, og det var en Critical i netop den
  //    egenskab Gustav bad om. Porten i index.js afviste kun de tretten
  //    vaerktoejer der SELV tager skaermen - men `decide()` kendte slet ikke
  //    baggrunds-tilstanden, saa press, set_value, menu og et usloeret
  //    skaermbillede naaede stadig HERIND og rejste dialogen.
  //
  //    MAALT gennem attrappen, foer rettelsen: seks af otte tilfaelde gav et
  //    dialog-forsoeg. Paa en rigtig maskine er hvert af dem en hvid boks - i
  //    den ene tilstand hvis hele loefte er at der ikke kommer nogen.
  //
  //    En dialog er ogsaa noget der tager skaermen. Derfor: naar vi staar over
  //    for at skulle spoerge, og vi er i baggrunds-tilstand, AFVISER vi i
  //    stedet. At lade den gaa igennem tavst ville vaere et samtykke ingen har
  //    givet; at spoerge ville braende loeftet af.
  const naegtIStedetForAtSpoerge = (hvorfor) => ({
    allow: false, asked: false, koe: true,
    reason: 'background mode: this would need a dialog, and a dialog takes the screen'
          + (hvorfor ? ` (${hvorfor})` : '')
  });

  // ⛔ 22/9: i stedet for at afvise kan porten nu spoerge menulinje-ikonet -
  //    et spoergsmaal der venter paa mennesket i stedet for at afbryde ham.
  //    Kun hvor et menneske KAN vide hvad han godkender. Aldrig:
  //      - adgangskode-programmer: han ville se «Type 12 characters» og intet
  //        andet, og kan ikke vide hvad der skrives i hans boks
  //      - et ukendt maal: fejl lukket, som foer
  //      - et usloeret skaermbillede (`aldrigViaIkonet`)
  //    Og aldrig uden et ikon der koerer: saa er det en afvisning, som foer.
  const viaIkonet = async ({ omfang, maaIkke }) => {
    if (maaIkke || !ikon) return naegtIStedetForAtSpoerge(maaIkke || null);
    const svar = await spoergIkonet({ ...ikon, text: describe, scope: omfang, target: targetBundleId }, askTimeout());
    if (svar.ikkeSpurgt) return naegtIStedetForAtSpoerge(svar.grund);
    return svar.ok
      ? { allow: true, asked: true, asker: 'menubar', reason: svar.grund }
      : { allow: false, asked: true, asker: 'menubar', koe: true, reason: `background mode: ${svar.grund}` };
  };


  if (tier === TIER.READ) return { allow: true, reason: 'read-only action', asked: false };

  if (mode === 'readonly') {
    return {
      allow: false, asked: false,
      reason: tilstandAdvarsel()
        || 'CMCP_MODE=readonly: only read tools are allowed. Set CMCP_MODE=ask to let the agent drive the machine.'
    };
  }

  const dangerousApp = targetBundleId && ALWAYS_ASK_APPS.has(targetBundleId);
  // Et program der spoerger én gang pr. session - og som IKKE har faaet sit ja endnu.
  const nytSessionsProgram = targetBundleId
    && SPOERG_PR_SESSION.has(targetBundleId)
    && !sessionGodkendte.has(targetBundleId);

  /// Kunne vi ikke afgoere HVILKET program handlingen rammer, ved vi heller
  /// ikke om det er en terminal eller en adgangskode-boks. Saa spoerger vi.
  ///
  /// ⛔ MAALT 18/9: `frontmostBundleId()` giver `null` naar opslaget fejler
  /// eller tager over fem sekunder - og samme aften tog hjaelperen 23-38
  /// sekunder fordi maskinen stod paa load 143. Foer denne linje svarede
  /// porten da `allow=true, asked=false`: et klik eller et tastetryk i en
  /// terminal gik igennem uden dialog, praecis naar maskinen var mest presset.
  ///
  /// Et produkt hvis princip er at fejle LUKKET, maa ikke fejle aabent paa
  /// sin egen hovedspaerre. Et ukendt maal er et farligt maal.
  const unknownTarget = !targetBundleId;

  // Farlige programmer spoerger HVER gang - ogsaa i allow-tilstand, og ogsaa
  // selvom sessionen allerede har givet samtykke. Det er hele forskellen paa
  // "jeg gav agenten lov til at arbejde" og "jeg gav agenten min adgangskode".
  // `alwaysAsk` saettes af kalderen naar handlingen selv ser farlig ud - i dag
  // et menupunkt der hedder noget med slet, ryd eller afslut. Den kan kun
  // TILFOEJE til denne kaede, aldrig fjerne noget fra den.
  if (tier === TIER.DANGER || dangerousApp || nytSessionsProgram || unknownTarget || alwaysAsk) {
    if (baggrund()) {
      const v = await viaIkonet({
        // ⛔ FABLE 25/9 (runde 2): grunden stod kun i dialogen. I standardtilstanden
        //    - den produktet skibes i - saa mennesket aldrig at kodeordsfelter IKKE
        //    sloeres i en film. Samme grund, begge flader.
        omfang: nytSessionsProgram && !alwaysAsk && !dangerousApp
          ? `If you allow it, the agent may work in ${targetBundleId} for the rest of this session.`
          : `${alwaysAsk && hvorfor ? hvorfor + ' ' : ''}If you allow it, this one action only.`,
        maaIkke: dangerousApp ? 'a password app can never be approved from the menu bar'
               : unknownTarget ? 'the app it lands in is unknown, so it cannot be approved from the menu bar'
               : aldrigViaIkonet ? 'this can never be approved from the menu bar'
               : null
      });
      if (v.allow && nytSessionsProgram && !alwaysAsk && !dangerousApp) sessionGodkendte.add(targetBundleId);
      return v;
    }
    // ⛔ 29/9 (panelet, «ét samtykke-spor»): ogsaa i forgrunden spoerges ikonet
    //    foerst. En osascript-boks kan enhver anden agent med osascript klikke
    //    «Yes» i; Touch ID kan den ikke. Boksen er kun faldbag naar ikonet ikke
    //    koerer - og for det ikonet aldrig maa godkende (adgangskode-programmer,
    //    ukendt maal), hvor mennesket i forgrunden stadig kan svare i boksen.
    if (ikon && !dangerousApp && !unknownTarget && !aldrigViaIkonet) {
      const svar = await spoergIkonet({ ...ikon, text: describe, target: targetBundleId,
        scope: nytSessionsProgram && !alwaysAsk
          ? `If you allow it, the agent may work in ${targetBundleId} for the rest of this session.`
          : `${alwaysAsk && hvorfor ? hvorfor + ' ' : ''}If you allow it, this one action only.` }, askTimeout());
      // ⛔ Runde 1 30/9 (Astra 7 + Fable F1): boksen var faldbag for ALLE «ikke
      //    spurgt» - ogsaa pausen efter et nej, teksten over loftet og et
      //    spoergsmaal der allerede venter. Under et skaerm-laan er serveren i
      //    forgrund, saa et nej i ikonet kunne omgaas med en boks. Nu KUN naar
      //    ikonet ikke koerer; ellers er svaret nej.
      if (!svar.ikkeKoerer) {
        if (svar.ok && nytSessionsProgram && !alwaysAsk) sessionGodkendte.add(targetBundleId);
        return svar.ok ? { allow: true, asked: true, asker: 'menubar', reason: svar.grund }
                       : { allow: false, asked: !svar.ikkeSpurgt, asker: 'menubar', koe: true, reason: svar.grund };
      }
    }
    const ok = await askHuman(
      'Computer MCP',
      alwaysAsk
        // ⛔ FABLE 25/9: teksten her sagde «This looks like it deletes or clears
        //    something» om ALT der spoerger hver gang - ogsaa en skaermoptagelse,
        //    et Space-skift og et usloeret billede. Et samtykke til en grund der
        //    ikke er den rigtige, er ikke et samtykke. Kalderen giver nu grunden.
        ? `${describe}\n\n${hvorfor || 'This kind of action asks every time, even when the session already has consent.'}\n\nAllow this one action?`
        : nytSessionsProgram
        ? `${describe}\n\nThis happens in ${targetBundleId}, where a keystroke can be a command.\n\nAllow the agent to work in this app for the rest of this session?`
        : targetBundleId
        ? `${describe}\n\nThis happens in ${targetBundleId}, which always asks.\n\nAllow this one action?`
        : `${describe}\n\nWe could NOT work out which app this lands in, so we cannot tell whether it is a terminal or a password box.\n\nAllow this one action?`
    );
    // Et ja til et session-program gaelder resten af sessionen for DET program.
    // Aldrig for et adgangskode-program: de staar paa den anden liste.
    // ⛔ ASTRA, runde 1 (23/9): `!alwaysAsk` manglede HER, men stod i
    //    baggrunds-grenen. Dialogen sagde «Allow this one action?» om et
    //    farligt menupunkt eller et cmd+w - og et ja aabnede alligevel hele
    //    sessionen i terminalen. Teksten og virkningen sagde ikke det samme,
    //    og det er den vaerste slags samtykke.
    if (ok && nytSessionsProgram && !dangerousApp && !alwaysAsk) sessionGodkendte.add(targetBundleId);
    return { allow: ok, asked: true,
             reason: ok ? (nytSessionsProgram ? `the person allowed this session in ${targetBundleId}` : 'the person said yes')
                        : 'the person said no, or did not answer' };
  }

  if (mode === 'allow') return { allow: true, reason: 'CMCP_MODE=allow', asked: false };
  if (sessionGranted) return { allow: true, reason: 'this session already has consent', asked: false };

  if (baggrund()) {
    // 0.4.1 (C19, panel R1 24/10): i baggrund afvises adgangskode-programmer (maaIkke) - de spoerger ikke. :631 (forgrund) er sand.
    const v = await viaIkonet({ omfang: 'If you allow it, the agent may click and type for the rest of this session. Password apps stay refused while it works in the background.' });
    if (v.allow) sessionGranted = true;
    return v;
  }

  // Ét samtykke-spor (29/9): ikonet foerst, boksen kun naar ikonet ikke koerer.
  if (ikon && targetBundleId) {
    const svar = await spoergIkonet({ ...ikon, text: describe, target: targetBundleId,
      scope: 'If you allow it, the agent may click and type for the rest of this session. Password apps still always ask.' }, askTimeout());
    if (!svar.ikkeKoerer) {
      if (svar.ok) sessionGranted = true;
      return { allow: svar.ok, asked: !svar.ikkeSpurgt, asker: 'menubar', ...(svar.ok ? {} : { koe: true }), reason: svar.grund };
    }
  }
  const ok = await askHuman(
    'Computer MCP',
    // ⛔ 24/9: her stod «apps like 1Password and Terminal ask every single time».
    //    Terminaler spoerges EN gang pr. program pr. session siden fd8206e (22/9) -
    //    Gustavs beslutning, «uden at spoerge 283 gange om det samme program».
    //    Teksten var ikke fulgt med, og det var den brugeren laeste i samme
    //    oejeblik han sagde ja. Adgangskode-managere spoerges stadig hver gang.
    `An agent wants to control your Mac.\n\nFirst action: ${describe}\n\nIf you say yes, it may click and type for the rest of this session. Password fields are always blacked out. Password managers like 1Password ask every single time; terminals and editors ask once per session.\n\nAllow for this session?`
  );
  if (ok) sessionGranted = true;
  return { allow: ok, asked: true, reason: ok ? 'the session was granted consent' : 'the person said no, or did not answer' };
}
