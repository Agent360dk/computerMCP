import AppKit
import ApplicationServices
import Foundation

struct Rect: Codable {
    var x: Double, y: Double, w: Double, h: Double
    var dict: [String: Any] { ["x": x, "y": y, "w": w, "h": h] }
    var cg: CGRect { CGRect(x: x, y: y, width: w, height: h) }
}

enum AX {
    /// ⛔ MAALT 21/9-2026: Electron-apps saa TOMME ud, og vi var ved at konkludere
    ///    at vi manglede en syns-model som konkurrenterne har. Det var forkert.
    ///
    ///    Chromium bygger sit tilgaengeligheds-trae DOVENT. Indtil nogen beder om
    ///    det, svarer appen med naesten ingenting. `AXManualAccessibility` er den
    ///    kontakt hjaelpe-teknologi bruger til at bede om det.
    ///
    ///    Maalt paa en VS Code-fork med to vinduer:
    ///      foer:  computer_find role=AXButton -> 0 traeffere
    ///      efter: 728 knapper i de samme to vinduer, med rigtige navne
    ///        ("Send message", "Show command menu", "Copy response to clipboard")
    ///
    ///    Det er forskellen paa at vaere blind og at kunne se i Slack, VS Code,
    ///    Discord, Notion, Teams og WhatsApp - der hvor folk arbejder.
    ///
    ///    ⛔ RETTET 22/9, fordi den her kommentar loej. Der stod: «Vi saetter
    ///    den KUN for de programmer vi bliver spurgt om, og kun én gang pr.
    ///    proces.» Ingen af delene var sandt.
    ///
    ///    `secureRects` - som koerer ved HVERT skaermbillede - kalder
    ///    `taendTrae` paa HVER synlig app. Og `traeTaendt` lever i
    ///    hjaelper-processen, som startes forfra ved hvert kald, saa
    ///    dedupliken har aldrig virket paa tvaers af kald.
    ///
    ///    Og det ER rigtigt at goere. Uden traeet kan vi ikke finde
    ///    adgangskodefelter i Slack, Notion eller Discord - og saa lover
    ///    forsiden en sloering den ikke kan levere netop der hvor folk
    ///    skriver deres adgangskoder. Det er ikke en bivirkning vi taaler;
    ///    det er prisen for produktets vigtigste loefte.
    ///
    ///    Prisen er aerlig og staar i dokumentationen: den app vi peger paa
    ///    bygger og vedligeholder et tilgaengeligheds-trae den ellers ikke
    ///    ville have. Den der ikke vil betale den, saetter
    ///    CMCP_INGEN_ELECTRON=1 - og faar saa en sloering der er blind i
    ///    Electron. Begge valg er sande; vi skjuler ingen af dem.
    private static var traeTaendt = Set<pid_t>()
    // Saet CMCP_INGEN_ELECTRON=1 for at lade vaere. To grunde til at den findes:
    //
    //  1. Paastanden skal kunne falsificeres af andre end os. «0 knapper foer,
    //     728 efter» er marketing hvis ingen kan koere foer-tallet selv. Med
    //     flaget er det to kommandoer paa en hvilken som helst Mac.
    //  2. Det koster i den app vi peger paa - den bygger og vedligeholder et
    //     tilgaengeligheds-trae den ellers ikke ville have. Den der ikke vil
    //     betale det, skal kunne lade vaere.
    //
    // Standarden er uaendret: traeet taendes.
    static let taendTraeSlaaetFra = ProcessInfo.processInfo.environment["CMCP_INGEN_ELECTRON"] == "1"

    /// ⛔ MAALT 4/11-2026: Google Chrome KENDER IKKE `AXManualAccessibility`.
    ///    System Events: «Kan ikke hente attribute "AXManualAccessibility" of
    ///    application process "Google Chrome"» (-1728). Kontakten ovenfor er en
    ///    Electron-opfindelse; vi satte den paa Chrome ved hvert kald, og Chrome
    ///    ignorerede den. Resultatet var et vindue uden web-omraade: 185 elementer
    ///    laest i to Chrome-vinduer - faner, adresselinje, knapper - og NUL fra selve
    ///    siderne. Saa kunne vi hverken taste i en side (computer_type: focus-unknown)
    ///    eller se et adgangskodefelt i den, og det sidste betyder at sloeringen
    ///    af kodeord i Chrome-sider ikke kunne holde, hvad forsiden lover.
    ///
    ///    Chromes egen kontakt er `AXEnhancedUserInterface` - den VoiceOver saetter.
    ///    Maalt paa en engangs-profil af Chrome 156 med en testside:
    ///      foer:  computer_find «CMCPAXTEST» -> 0 traeffere (titlen fandtes, siden ikke)
    ///      efter: 6 - overskrift, link, tekstfelt MED sin vaerdi, og kodefeltet som
    ///             AXSecureTextField, secure: true
    ///    Og kun dér: den anden Chrome-proces paa maskinen stod uroert paa false.
    ///
    ///    Den saettes KUN paa Chromium-browsere. Paa almindelige AppKit-programmer har
    ///    den en kendt bivirkning (vinduesflytninger animeres), og dem ser vi i
    ///    forvejen uden den. Kun Google Chrome er maalt; de andre er samme motor.
    static let chromiumBrowsere: Set<String> = [
        "com.google.Chrome", "com.google.Chrome.beta", "com.google.Chrome.dev", "com.google.Chrome.canary",
        "org.chromium.Chromium",
        "com.brave.Browser", "com.brave.Browser.beta", "com.brave.Browser.nightly",
        "com.microsoft.edgemac", "com.microsoft.edgemac.Beta", "com.microsoft.edgemac.Dev", "com.microsoft.edgemac.Canary",
        "com.vivaldi.Vivaldi", "company.thebrowser.Browser", "com.operasoftware.Opera",
        // Foer npm (Opus R11-O5): id'erne fra Homebrew cask-dataens praeference-/container-stier 6/11 (bevis/browser-ids-2026-11-06).
        "com.operasoftware.OperaGX", "ai.perplexity.comet", "company.thebrowser.dia",
    ]

    /// ⛔ MAALT 4/11: Chrome bygger web-traeet ASYNKRONT efter kontakten. Det kald der
    ///    taendte den, saa 0 (0,15 s); traeet kom 3-15 s senere (maalt fire gange, vinduet paa
    ///    en slukket skaerm). En agent der faar «0» i det foerste kald, konkluderer at siden
    ///    er tom. Svaret skal derfor sige det, naar netop DETTE kald taendte kontakten.
    static var chromeTaendtNu = false

    /// ⛔ REVIEW 5/11 (Opus, F7): en ren navneliste lod Chrome for Testing (`com.google.chrome.for.testing`,
    ///    den README'ens egen maaling fra 23/9 brugte) og Chromes kanaler fail-open. Praefikset fanger dem.
    ///    PWA-skaller (`com.google.Chrome.app.<id>`) og hjaelpeprocessen (`com.google.Chrome.helper`) holdes
    ///    ude: om skallerne ejer vinduer med et web-omraade er UMAALT, og en port paa et vindue der aldrig
    ///    viser et, ville svaerte det for altid. Andre Chromium-browsere end listen er ikke daekket.
    static func erChromium(_ bundleId: String?) -> Bool {
        guard let id = bundleId else { return false }
        if chromiumBrowsere.contains(id) { return true }
        // ⛔ R2 5/11 (Opus N4, MAALT i app-bundtet): som tekst-praefiks matchede reglen ogsaa
        //    `com.google.Chrome.helper.renderer` og `com.google.Chrome.framework.AlertNotificationService` -
        //    og `com.google.chromeremotedesktop` ville have passet. Nu paa SEGMENTER: de tre foerste skal vaere
        //    com.google.chrome, og intet senere segment maa vaere app (PWA-skaller), helper eller framework.
        let seg = id.lowercased().split(separator: ".").map(String.init)
        guard seg.count >= 3, Array(seg[0..<3]) == ["com", "google", "chrome"] else { return false }
        return !seg.dropFirst(3).contains(where: { ["app", "helper", "framework"].contains($0) })
    }

    static func taendTrae(_ pid: pid_t) {
        guard !taendTraeSlaaetFra else { return }
        guard !traeTaendt.contains(pid) else { return }
        traeTaendt.insert(pid)
        let program = AXUIElementCreateApplication(pid)
        AXUIElementSetAttributeValue(program, "AXManualAccessibility" as CFString, kCFBooleanTrue)
        if erChromium(NSRunningApplication(processIdentifier: pid)?.bundleIdentifier) {
            var nu: CFTypeRef?
            let varTaendt = AXUIElementCopyAttributeValue(program, "AXEnhancedUserInterface" as CFString, &nu) == .success
                && (nu as? Bool) == true
            if !varTaendt {
                AXUIElementSetAttributeValue(program, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
                chromeTaendtNu = true
            }
        }
    }

    /// Har dette Chromium-vindue et web-omraade MED indhold? Maalt 4/11: med traeet
    /// slukket har vinduet ingen AXWebArea (185 elementer, 0 web); mens det bygges, kan
    /// omraadet staa tomt. Begge dele betyder at sloeringen ikke kan se et kodefelt.
    /// Bredde-foerst og stopper ved foerste fund. ⛔ MAALT 4/11: omraadet ligger i DYBDE 8
    /// (inspect --format json, Chrome 156) - foerste udgave gik 6 niveauer ned, fandt det aldrig og
    /// svaertede derfor ALLE Chrome-vinduer, ogsaa dem med bygget indhold. 12 giver luft.
    /// ⛔ MAALT 5/11 kl. ~02: med Chromes tilgaengelighed langsom (System Events kunne ikke hente
    ///    vinduernes navne) HANG den udrullede hjaelper i over 40 s paa et Chrome-skan, mens den
    ///    oprindelige ramte sit loft paa 10 s og gik videre. Denne soegning havde ingen frist. Nu har
    ///    den: er fristen naaet, kan vi ikke staa inde for vinduet, og svaret er «ikke laesbart» -
    ///    saa svaertes det, som resten af sloeringen goer ved et loft.
    static func harWebIndhold(_ win: AXUIElement, frist: Date = .distantFuture) -> Bool {
        // ⛔ REVIEW 5/11 (Opus, F1): foerste udgave svarede ja ved det FOERSTE web-omraade med indhold.
        //    Et sidepanel eller en dokket DevTools er sit eget web-indhold og kan vaere bygget foer
        //    siden - saa slap vinduet gennem porten med en ubygget side. Nu skal ALLE web-omraader
        //    paa topniveau have indhold (de indlejrede - iframes - gaar vi ikke ned i).
        // ⛔ R2 5/11 (Astra, LÆST og efterprøvet): løkken så kun niveau 0-11. Lå et bygget panel i dybde 8 og
        //    en TOM hovedside i dybde 12, godkendtes vinduet på panelet alene. Og et opslag der løb tør for tid
        //    (`children` tomt i stilhed) skjulte en gren. Nu kræves en FULDSTÆNDIG søgning: når den ikke til
        //    ende inden for dybden, eller løb et opslag tør undervejs, kan vi ikke stå inde for vinduet.
        //    Og fristen tjekkes EFTER sidste opslag, så et sent svar ikke godkendes.
        let uvisseFoer = uvisseOpslag
        var lag = [win]
        var omraader: [AXUIElement] = []
        var fuldstaendig = false
        for _ in 0..<16 {
            var naeste: [AXUIElement] = []
            for el in lag {
                if Date() > frist { return false }
                if string(el, kAXRoleAttribute as String) == "AXWebArea" { omraader.append(el); continue }
                naeste.append(contentsOf: children(el))
            }
            if naeste.isEmpty { fuldstaendig = true; break }
            lag = naeste
        }
        guard fuldstaendig, !omraader.isEmpty else { return false }
        // R3 (Astra): fristen FOER hvert opslag (ingen ventetid efter fristen) og EFTER (intet sent svar godkendes).
        let alleHarIndhold = omraader.allSatisfy { Date() <= frist && !children($0).isEmpty }
        return alleHarIndhold && Date() <= frist && uvisseOpslag == uvisseFoer
    }


    /// Har vinduet et web-omraade overhovedet? Til de vinduer der IKKE er almindelige browser-vinduer
    /// (bobler, udvidelses-popups). Kan vi ikke svare fuldt - dybden naaet, et opslag svarede «ved ikke»,
    /// fristen naaet - er svaret ja: saa skal porten kraeve indhold (R2, Opus N3).
    static func harWebOmraade(_ win: AXUIElement, frist: Date) -> Bool {
        let uvisseFoer = uvisseOpslag
        var lag = [win]
        for _ in 0..<16 {
            var naeste: [AXUIElement] = []
            for el in lag {
                if Date() > frist { return true }
                if string(el, kAXRoleAttribute as String) == "AXWebArea" { return true }
                naeste.append(contentsOf: children(el))
            }
            // R3 (Astra): et sent svar efter fristen er ikke et «nej».
            if naeste.isEmpty { return uvisseOpslag != uvisseFoer || Date() > frist }
            lag = naeste
        }
        return true
    }

    /// Er der et Chrome-vindue med side-stoerrelse, hvis side ikke kan laeses endnu?
    /// ⛔ REVIEW 5/11 (Opus) + adfaerdsproeven: `tree_building` kom kun paa det ENE kald der vendte
    ///    kontakten - og kun hvis det fik 0. Proevens foerste opslag (vinduets titel) vendte den, og
    ///    det naeste tomme opslag var stumt. En agent konkluderer saa «tom side». Signalet skal
    ///    afspejle tilstanden, ikke hvem der trykkede.
    static func chromeSideUlaeselig(scope: String?) -> Bool {
        guard !taendTraeSlaaetFra else { return false }
        let frist = Date().addingTimeInterval(3)
        for app in allApps() where erChromium(app.bundleIdentifier) {
            // R2 (Opus N5): fristen tjekkes ogsaa mellem programmer - et program uden vinduer naaede aldrig et tjek.
            if Date() > frist { return true }
            if let s = scope, !passer(app, s) { continue }
            // ⛔ R2 5/11 (Astra): `.fejl` blev kasseret - et vinduesopslag der ikke fik svar, gav en tom liste,
            //    fristen blev aldrig tjekket, og svaret var «alt læsbart». Samme regel som porten: ved ingen
            //    svar kan vi ikke stå inde for siden. Og en ulæselig ramme/underrolle er et sidevindue (F2).
            let opslag = windowsMed(of: app)
            if opslag.fejl != nil { return true }
            for win in opslag.vinduer {
                if Date() > frist { return true }
                let vf = frame(win), vsub = string(win, kAXSubroleAttribute as String)
                let sidevindue = vf == nil || vsub == nil
                    || (vf!.w >= 200 && vf!.h >= 120)     // uanset underrolle (R3, Astra)
                    || harWebOmraade(win, frist: frist)   // ogsaa en lille popup med en side (Opus N3)
                if sidevindue, !harWebIndhold(win, frist: frist) { return true }
            }
        }
        // R3 (Astra): et sidste, sent, tomt vinduessvar efter fristen er heller ikke et «alt laesbart».
        return Date() > frist
    }

    /// Den ene saetning alle laesende svar bruger, naar svaret kan vaere tomt alene fordi
    /// Chrome stadig bygger sit trae.
    static let chromeByggerNote = "A Chrome window's page is not readable yet: Chrome builds it in the background after its accessibility is switched on (measured 3 to 15 seconds), or the page is empty. If the page itself is missing from this answer, read again in a few seconds before concluding it is empty."

    // MARK: - Lavniveau

    /// ⛔ MAALT 23/9: med en svarfrist paa programmet gik Finder fra 39,5 sek
    ///    til 0,8 - men ogsaa fra 1.500 noder til 105, TAVST. En hurtig
    ///    ufuldstaendig laesning er ikke bedre end en langsom, hvis svaret ikke
    ///    siger at noget mangler. Vi taeller de opslag der loeb toer for tid.
    static var langsommeOpslag = 0
    /// Opslag der svarede «ved ikke» (tidsudloeb, ugyldigt element, fejl). Chrome-reglerne bruger denne.
    static var uvisseOpslag = 0

    /// Hvor et gennemloeb starter i et program. EEN funktion for sloering, find og
    /// inspect - de tre stod som kopier, og en rettelse der kun ramte find, ville
    /// faa sloeringen til at se noget andet end agenten (arkitektur-reviewet 25/9).
    ///
    /// ⛔ MAALT 19/9: Dock'en og menulinjens statusikoner har NUL vinduer - deres
    ///    indhold haenger direkte paa programmet. Har det ingen vinduer, gaar vi
    ///    ned fra programmet selv.
    /// ⛔ MAALT 24/9: med et panel aabent (Kontrolcenters Bluetooth) har programmet
    ///    ET vindue, og alle statusikonerne forsvandt. Statusikon-bjaelken er en egen
    ///    rod - ikke hele programmets menulinje, som ville goere hvert opslag dyrere.
    static func roedder(_ axApp: AXUIElement, _ wins: [AXUIElement]) -> [AXUIElement] {
        if wins.isEmpty { return [axApp] }
        if let ekstra = attr(axApp, "AXExtrasMenuBar"), CFGetTypeID(ekstra) == AXUIElementGetTypeID() {
            return wins + [ekstra as! AXUIElement]
        }
        return wins
    }

    /// Foer npm (B7, Opus R11-O4): et klik paa TEKSTEN i en knap rammer et AXStaticText uden navn - knappen selv (fx «Send»)
    /// var usynlig for sende-dommen. Er punktet tekst, et billede eller en gruppe, gaar vi hoejst 4 led op og giver den foerste
    /// trykbare forfader (rolle + navn). Et vindue, et web-omraade eller programmet stopper soegningen.
    static func knapForfader(_ el: AXUIElement) -> [String: String]? {
        let selv = string(el, kAXRoleAttribute as String) ?? ""
        guard ["AXStaticText", "AXImage", "AXGroup", ""].contains(selv) else { return nil }
        var cur = el
        for _ in 0..<4 {
            guard let p = attr(cur, kAXParentAttribute as String), CFGetTypeID(p) == AXUIElementGetTypeID() else { return nil }
            let pe = p as! AXUIElement
            let r = string(pe, kAXRoleAttribute as String) ?? ""
            if ["AXButton", "AXLink", "AXMenuItem", "AXMenuButton", "AXPopUpButton", "AXCheckBox", "AXRadioButton"].contains(r) {
                return ["role": r, "title": string(pe, kAXTitleAttribute as String) ?? "", "description": string(pe, kAXDescriptionAttribute as String) ?? ""]
            }
            if ["AXWindow", "AXWebArea", "AXApplication"].contains(r) { return nil }
            cur = pe
        }
        return nil
    }

    static func attr(_ el: AXUIElement, _ name: String) -> CFTypeRef? {
        var value: CFTypeRef?
        let fejl = AXUIElementCopyAttributeValue(el, name as CFString, &value)
        if fejl == .cannotComplete { langsommeOpslag += 1 }
        // R2 5/11 (Opus N2): kun tidsudloeb blev talt. `.invalidUIElement` (Chrome genopbygger en gren midt i
        // scanningen) og `.failure` gav ogsaa et tomt svar i stilhed. «Der er ingen vaerdi» (.noValue,
        // .attributeUnsupported) er et svar; de tre her er «vi ved det ikke».
        if fejl == .cannotComplete || fejl == .invalidUIElement || fejl == .failure { uvisseOpslag += 1 }
        guard fejl == .success else { return nil }
        return value
    }

    static func string(_ el: AXUIElement, _ name: String) -> String? {
        attr(el, name) as? String
    }

    /// Lukker en aaben menu i programmet med AXCancel. Samme vej som rullemenuen, som paa
    /// Fremmed Mac 46405677313 lukkede med «accessibility cancel» (7b) mens Escape i
    /// menunettet ikke gjorde (5a, menu_closed falsk). 0,05 s var for kort: mens menuen
    /// spores, svarer traeet ikke saa hurtigt paa en belastet maskine. 0,35 s er den
    /// frist elementerne arver (R31 F7), og gennemgangen stopper efter 0,8 s.
    static func annullerAabneMenuer(pid: pid_t) {
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.35)
        let app = AXUIElementCreateApplication(pid)
        let start = Date()
        func rolle(_ e: AXUIElement) -> String? {
            var r: CFTypeRef?
            guard AXUIElementCopyAttributeValue(e, kAXRoleAttribute as CFString, &r) == .success else { return nil }
            return r as? String
        }
        func boern(_ e: AXUIElement) -> [AXUIElement] {
            if Date().timeIntervalSince(start) > 0.8 { return [] }
            var v: CFTypeRef?
            guard AXUIElementCopyAttributeValue(e, kAXChildrenAttribute as CFString, &v) == .success else { return [] }
            return (v as? [AXUIElement]) ?? []
        }
        func annuller(_ e: AXUIElement) -> Bool {
            guard rolle(e) == "AXMenu" else { return false }
            return AXUIElementPerformAction(e, kAXCancelAction as CFString) == .success
        }
        var f: CFTypeRef?
        if AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &f) == .success,
           let raw = f, CFGetTypeID(raw) == AXUIElementGetTypeID() {
            let el = raw as! AXUIElement
            if annuller(el) { return }
            for b in boern(el).prefix(6) { if annuller(b) { return } }
            var foraelder: CFTypeRef?
            if AXUIElementCopyAttributeValue(el, kAXParentAttribute as CFString, &foraelder) == .success,
               let praw = foraelder, CFGetTypeID(praw) == AXUIElementGetTypeID() {
                let pe = praw as! AXUIElement
                if annuller(pe) { return }
                for b in boern(pe).prefix(4) { if annuller(b) { return } }
            }
        }
        // Klikkets menu er et barn af rulleknappen, ikke altid det fokuserede element.
        var wins: CFTypeRef?
        guard Date().timeIntervalSince(start) < 0.8,
              AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &wins) == .success,
              let vinduer = wins as? [AXUIElement] else { return }
        for w in vinduer.prefix(6) {
            if Date().timeIntervalSince(start) > 0.8 { return }
            for c in boern(w).prefix(30) {
                if Date().timeIntervalSince(start) > 0.8 { return }
                if annuller(c) { return }
                let r = rolle(c)
                if r == "AXPopUpButton" || r == "AXMenuButton" || r == "AXComboBox" {
                    for g in boern(c).prefix(4) { if annuller(g) { return } }
                }
            }
        }
    }

    static func children(_ el: AXUIElement) -> [AXUIElement] {
        (attr(el, kAXChildrenAttribute as String) as? [AXUIElement]) ?? []
    }

    static func frame(_ el: AXUIElement) -> Rect? {
        guard let posRef = attr(el, kAXPositionAttribute as String),
              let sizeRef = attr(el, kAXSizeAttribute as String) else { return nil }
        var pos = CGPoint.zero, size = CGSize.zero
        // swiftlint:disable:next force_cast
        guard AXValueGetValue(posRef as! AXValue, .cgPoint, &pos),
              AXValueGetValue(sizeRef as! AXValue, .cgSize, &size) else { return nil }
        guard size.width > 0, size.height > 0 else { return nil }
        return Rect(x: pos.x, y: pos.y, w: size.width, h: size.height)
    }

    /// Programmets AX-vindue, hvis ramme er lig `ramme` (vinduesserverens ramme for det vindue,
    /// klikket leveres til). Nul eller flere med samme ramme = tvetydigt → nil.
    static func vindueMedRamme(pid: pid_t, _ ramme: CGRect) -> AXUIElement? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 1.0)
        let ens = ((attr(app, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []).filter { w in
            guard let r = frame(w)?.cg else { return false }
            return abs(r.minX - ramme.minX) <= 1 && abs(r.minY - ramme.minY) <= 1
                && abs(r.width - ramme.width) <= 1 && abs(r.height - ramme.height) <= 1
        }
        return ens.count == 1 ? ens[0] : nil
    }

    /// Hoerer elementet til programmet `pid` og til vinduet med rammen `vindue`? (R28: porten maa
    /// kun doemme et element i det vindue, klikket leveres til.)
    static func tilhoerer(_ el: AXUIElement, pid: pid_t, vindue: CGRect) -> Bool {
        var p: pid_t = 0
        guard AXUIElementGetPid(el, &p) == .success, p == pid else { return false }
        let w: AXUIElement? = (string(el, kAXRoleAttribute as String) == (kAXWindowRole as String))
            ? el : (attr(el, kAXWindowAttribute as String)).map { $0 as! AXUIElement }
        guard let vin = w, let r = frame(vin)?.cg else { return false }
        return abs(r.minX - vindue.minX) <= 1 && abs(r.minY - vindue.minY) <= 1
            && abs(r.width - vindue.width) <= 1 && abs(r.height - vindue.height) <= 1
    }

    /// Elementet under punktet i ét bestemt vindue - reserve for macOS' hit-test, der ikke
    /// svarer for vinduer uden for skaermen (R27, maalt -25208).
    ///
    /// ⛔ R28 (Astra 1, Opus A5): foer valgte den det MINDSTE element i ALLE programmets vinduer
    ///    og returnerede det bedste indtil da, naar tiden loeb ud. Saa kunne porten doemme en
    ///    harmloes knap i et andet vindue - eller en gruppe over en «Send»-knap - mens klikket
    ///    landede andetsteds. Maalt i proevemaalet: tekstfeltet ligger oven paa rullemenuen, et
    ///    klik dér rammer feltet, og opslaget doemte rullemenuen. Nu: kun vinduet med `vindue`s
    ///    ramme; tidsudloeb, for dybt træ eller to elementer der daekker punktet uden at ligge i
    ///    hinanden giver nil - porten gaetter ikke.
    static func mindsteVedPunkt(pid: pid_t, x: Double, y: Double, vindue: CGRect, maxDybde: Int = 30, frist: Double = 3) -> AXUIElement? {
        let pt = CGPoint(x: x, y: y)
        guard let vin = vindueMedRamme(pid: pid, vindue) else { return nil }
        let start = Date()
        var traef: [(el: AXUIElement, r: CGRect, forfaedre: Set<AXUIElement>)] = []
        var stak: [(AXUIElement, Int, Set<AXUIElement>)] = [(vin, 0, [])]
        var set = Set<AXUIElement>()
        while let (el, d, ff) = stak.popLast() {
            if Date().timeIntervalSince(start) > frist { return nil }
            guard set.insert(el).inserted else { continue }
            guard let r = frame(el)?.cg, r.contains(pt) else { continue }
            guard d < maxDybde else { return nil }
            traef.append((el, r, ff))
            for c in children(el) { stak.append((c, d + 1, ff.union([el]))) }
        }
        guard let mindst = traef.min(by: { $0.r.width * $0.r.height < $1.r.width * $1.r.height }) else { return nil }
        // Alle andre traef skal ligge paa samme linje som det mindste: dets forfaedre eller dets boern.
        for t in traef where !CFEqual(t.el, mindst.el) {
            if mindst.forfaedre.contains(t.el) || t.forfaedre.contains(mindst.el) { continue }
            return nil
        }
        return mindst.el
    }

    // MARK: - Apps og vinduer

    /// Til visning: kun programmer med et ikon i Dock.
    static func runningApps() -> [NSRunningApplication] {
        NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular }
    }

    /// Til sikkerhedsscanning: ALT der koerer.
    ///
    /// MAALT 18/9-2026: her stod `runningApps()`, som kun giver .regular-programmer.
    /// En adgangskode-dialog rejst af en baggrundsproces - `osascript ... with hidden
    /// answer`, en menulinje-hjaelper, en systemprompt - er .accessory og blev derfor
    /// ALDRIG scannet. Sloeringen missede praecis den slags vindue der oftest beder om
    /// en adgangskode. Proeven `secure-rects finder en dialog fra en baggrundsproces`
    /// findes for at holde denne linje paa plads.
    static func allApps() -> [NSRunningApplication] {
        NSWorkspace.shared.runningApplications.filter { $0.activationPolicy != .prohibited || $0.bundleIdentifier != nil }
    }

    /// Slaar ét navngivet program op. Den leder i ALT der koerer.
    ///
    /// ⛔ MAALT 23/9-2026, og det er TREDJE gang samme fejl rammer denne fil.
    ///    Her stod `runningApps()`, som kun giver `.regular`-programmer - dem
    ///    med et Dock-ikon. Et menulinje-program (`LSUIElement`, altsaa
    ///    `.accessory`) var dermed usynligt for **seks** veje paa én gang:
    ///    `menus`, `menu`, `window`, `launch`, `quit` og `activate`.
    ///
    ///    Maalt paa en engangs-attrap med `LSUIElement`:
    ///      inspect --app <bid>  -> 8 noder, foerste er AXWindow
    ///      windows --app <bid>  -> {"count":0}
    ///      quit    --app <bid>  -> "the app '<bid>' is not running"
    ///    Traeet var der hele tiden. Det var opslaget der ikke kunne se det.
    ///
    ///    Linje 115 i denne fil beskriver PRAECIS samme fejl, fundet 18/9 i
    ///    sloeringen: «en adgangskode-dialog rejst af en baggrundsproces blev
    ///    ALDRIG scannet». Dengang blev det ene sted rettet. Moenstret blev
    ///    ikke. Det er derfor `allApps()` findes - og derfor den bruges her nu.
    ///
    ///    Det udvider ikke hvad der maa rammes: `main.swift`s faelles opslag
    ///    faldt allerede tilbage paa `allApps()`, saa porten kunne i forvejen
    ///    navngive et menulinje-program. Det var kun DE SEKS veje der ikke kunne.
    static func app(bundleId: String) -> NSRunningApplication? { appOpslag(bundleId).app }

    /// Passer et program til et --app der allerede er oversat ved indgangen (id eller «pid:<n>»)?
    static func passer(_ a: NSRunningApplication, _ scope: String) -> Bool {
        Navne.id(bundleId: a.bundleIdentifier, pid: a.processIdentifier) == scope
    }

    /// Id'et eller navnet slaaet op efter Navne-reglen - samme regel som serverens port.
    /// `tvetydig`: flere passer kun uden usynlige tegn; saa vaelges intet, og opstarten
    /// falder heller ikke tilbage paa disken (R16, Astra).
    /// Saat ved indgangen naar serverens port bandt maalet (`--app =<id>`): kun det praecise id.
    nonisolated(unsafe) static var kunPraecistId = false

    static func appOpslag(_ hvad: String) -> (app: NSRunningApplication?, tvetydig: Bool) {
        let alle = allApps()
        // Et bundet maal: kun det praecise id - aldrig navne, aldrig store/smaa (R18, Astra).
        if kunPraecistId { return (alle.first { $0.bundleIdentifier == hvad }, false) }
        // Et program uden id, allerede oversat til sin proces: kun den proces.
        if hvad.hasPrefix("pid:") { return (alle.first { Navne.id(bundleId: $0.bundleIdentifier, pid: $0.processIdentifier) == hvad }, false) }
        switch Navne.vaelgApp(ids: alle.map { $0.bundleIdentifier }, navne: alle.map { $0.localizedName }, want: hvad) {
        case .fundet(let i): return (alle[i], false)
        case .tvetydig: return (nil, true)
        case .intet: return (nil, false)
        }
    }

    /// ⛔ ARKET DER STOPPER EN UBEVOGTET KOERSEL (22/9-2026)
    ///
    ///    Et «vil du gemme?» laegger sig over vinduet og tager ALT input i
    ///    programmet, indtil nogen svarer. For en agent der koerer om natten
    ///    er det ikke en fejl - det er en tavshed. Den proever igen, faar
    ///    ingenting, og staar der til nogen opdager det.
    ///
    ///    ⛔ OG EN RETTELSE AF MIN EGEN BEGRUNDELSE, samme dag.
    ///    Her stod: «MAALT foer i dag: AXSheet fandtes NUL gange i hele
    ///    kodebasen». Det var falsk. Jeg havde grep'et i TO mapper - helper/
    ///    og mcp-server/ - og skrevet resultatet ned som «hele kodebasen».
    ///    Repoet har det i fem filer, og `test/claims.mjs:1103` proever
    ///    allerede `find --role AXSheet`. Et modstander-review fandt det.
    ///
    ///    Samme fejlklasse som huset har betalt for hele dagen: et tal maalt
    ///    paa en delmaengde, rapporteret som helheden.
    ///
    ///    ARKET KUNNE ALTSAA FINDES I FORVEJEN - med `computer_find
    ///    --role AXSheet` og `computer_press`. Det reelle delta er mindre og
    ///    stadig aegte: **man skulle vide at man skulle lede.** En agent der
    ///    faar tavshed fra et program, proever igen; den spoerger ikke af sig
    ///    selv om der ligger et ark. Nu staar det i svaret fra `windows`, saa
    ///    tavsheden bliver til en tilstand uden at nogen skal gaette.
    ///
    ///    Det er et FELT, ikke et nyt vaerktoej. Svaret gives med
    ///    `computer_press`, som allerede fandtes.
    static func arkPaa(_ vindue: AXUIElement) -> [String: Any]? {
        guard let ark = children(vindue).first(where: {
            (attr($0, kAXRoleAttribute as String) as? String) == (kAXSheetRole as String)
        }) else { return nil }

        var d: [String: Any] = [:]

        // Det mennesket ville laese. Hoejst faa linjer: et ark er kort.
        var tekst: [String] = []
        func saml(_ e: AXUIElement, _ dybde: Int) {
            if dybde > 6 || tekst.count >= 4 { return }
            if let r = attr(e, kAXRoleAttribute as String) as? String, r == "AXStaticText",
               let v = attr(e, kAXValueAttribute as String) as? String,
               !v.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                tekst.append(v)
            }
            for b in children(e) { saml(b, dybde + 1) }
        }
        saml(ark, 0)
        if !tekst.isEmpty { d["says"] = tekst }

        // Knapperne, saa svaret kan gives uden at lede.
        var knapper: [String] = []
        func samlKnap(_ e: AXUIElement, _ dybde: Int) {
            if dybde > 6 { return }
            if let r = attr(e, kAXRoleAttribute as String) as? String, r == "AXButton",
               let t = attr(e, kAXTitleAttribute as String) as? String, !t.isEmpty {
                knapper.append(t)
            }
            for b in children(e) { samlKnap(b, dybde + 1) }
        }
        samlKnap(ark, 0)
        if !knapper.isEmpty { d["buttons"] = knapper }

        // macOS peger selv paa de to vigtigste - saa vi gaetter ikke.
        for (navn, felt) in [("default", kAXDefaultButtonAttribute as String),
                             ("cancel", kAXCancelButtonAttribute as String)] {
            if let raa = attr(ark, felt) {
                let knap = raa as! AXUIElement
                if let t = attr(knap, kAXTitleAttribute as String) as? String, !t.isEmpty { d[navn] = t }
            }
        }

        d["note"] = "This sheet is taking every keystroke in the app until someone answers it. "
                  + "Answer it with computer_press on one of the buttons above, then carry on."
        return d
    }

    /// ⛔ MAALT 24/9: «INGEN VINDUER» OG «JEG FIK IKKE SVAR» VAR SAMME SVAR.
    ///
    ///    Her stod `?? []`, saa ENHVER fejl fra tilgaengeligheds-laget blev til
    ///    en tom liste. `computer_windows` svarede `{"count":0,"windows":[]}`
    ///    uanset om programmet ikke havde vinduer, eller om opslaget aldrig fik
    ///    svar. De to er ikke det samme, og en agent kan ikke se forskel.
    ///
    ///    Sadan blev det maalt: under en fuld suite-koersel svarede tre paa
    ///    hinanden foelgende opslag «0 vinduer» om attrappen - mens programmet
    ///    beviseligt levede (`quit` lykkedes med exitCode 0 lige bagefter), og
    ///    samme proeve alene var groen. Proeven konkluderede at vinduet var
    ///    vaek. Det var det ikke; svaret var bare tomt.
    ///
    ///    Det er husets egen tilbagevendende fejlklasse: et tomt svar der
    ///    laeses som et faktum. `computer_inspect` melder selv `stopped_early`
    ///    naar den ikke naaede igennem. Det her gjorde ikke.
    ///
    ///    `.noValue` og `.attributeUnsupported` betyder FAKTISK ingen vinduer -
    ///    Dock'en og menulinje-ikoner har nul, og det er sandt. Alt andet
    ///    betyder at vi ikke ved det, og saa skal vi sige det.
    static func windowsMed(of app: NSRunningApplication) -> (vinduer: [AXUIElement], fejl: AXError?) {
        AX.taendTrae(app.processIdentifier)
        let axApp = AXUIElementCreateApplication(app.processIdentifier)
        AXUIElementSetMessagingTimeout(axApp, 2.0)
        var value: CFTypeRef?
        let f = AXUIElementCopyAttributeValue(axApp, kAXWindowsAttribute as CFString, &value)
        if f == .success { return ((value as? [AXUIElement]) ?? [], nil) }
        if f == .noValue || f == .attributeUnsupported { return ([], nil) }
        if f == .cannotComplete { langsommeOpslag += 1 }
        return ([], f)
    }

    static func windows(of app: NSRunningApplication) -> [AXUIElement] {
        windowsMed(of: app).vinduer
    }

    // MARK: - Hemmelighedsfinder
    //
    // Det her er produktets kerne. Vi gaar traeet igennem og finder alt der
    // per definition indeholder noget mennesket ikke ville vise en fremmed:
    //
    //   1. AXSecureTextField - adgangskodefelter. macOS markerer dem selv.
    //   2. Vinduer i spaerrede programmer - 1Password, Noeglering osv.
    //
    // Vi kigger IKKE paa indholdet. Vi behoever ikke at vide hvad der staar;
    // vi behoever kun at vide hvor det staar, saa det kan sloeres foer billedet
    // findes. Et sloeringsfilter der selv skal laese teksten for at beslutte,
    // har allerede tabt.

    /// Roller der altid sloeres.
    ///
    /// Et native felt har ROLLEN AXSecureTextField. Et adgangskodefelt paa en
    /// webside har rollen AXTextField og UNDERROLLEN AXSecureTextField. Tjekkes
    /// kun rollen, sloeres native felter og webfelter slippes igennem - og
    /// webfelter er dem folk bruger. Begge skal tjekkes, hver gang.
    static let secureRoles: Set<String> = ["AXSecureTextField"]

    /// ⛔ Runde 3 30/9 (Fable R3): rettet i ÉT sted, ikke syv. `isSecure` tabte en
    ///    fejl paa underrollen (`string()` -> nil -> «ikke sikkert»), og den bruges af
    ///    set_value, sloeringen, focused og inspect. Nu er ukendt = sikkert (fejl lukket)
    ///    for alle kaldesteder. `role` genbruges, saa sloeringens skanning ikke faar et
    ///    ekstra opslag pr. element.
    static func isSecure(_ el: AXUIElement, role: String) -> Bool {
        sikkerStatus(el, kendtRolle: role) != false
    }

    /// Staar tastaturfokus i et sikkert felt? I programmet `pid`, eller hvor
    /// fokus er paa maskinen, naar intet program er navngivet.
    ///
    /// ⛔ Findes fordi panelet 29/9 (Astra + Fable) fandt at kun `set_value`
    ///    naegtede kodeordsfelter. `type` faldt tilbage til tastetryk - og
    ///    tastede i kodeordsfeltet. Et fokus vi ikke kan slaa op, er ikke et
    ///    kendt sikkert felt; svaret siger allerede at tastetryk ikke er
    ///    efterproevet.
    ///
    /// ⛔ Runde 1 30/9 (Astra 6): her stod `false` naar fokus eller rolle ikke kunne
    ///    laeses - «ukendt» blev til «ikke et kodeordsfelt». Nu er ukendt `nil`, og
    ///    skrivningen stopper: vi kan ikke udelukke at teksten lander i et kodeord.
    /// Er elementet et sikkert felt? `nil` = kunne ikke afgoeres: et opslag FEJLEDE.
    /// ⛔ Runde 2 30/9 (Astra 2): `isSecure` brugte `string()`, som taber fejlen - en
    ///    underrolle der ikke kunne laeses, blev til «ikke sikker». Kun «findes ikke»
    ///    (noValue / attributeUnsupported) betyder ingen underrolle.
    static func sikkerStatus(_ el: AXUIElement, kendtRolle: String? = nil) -> Bool? {
        let rolle: String
        if let k = kendtRolle, !k.isEmpty {
            rolle = k
        } else {
            var rv: CFTypeRef?
            guard AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &rv) == .success,
                  let r = rv as? String, !r.isEmpty else { return nil }
            rolle = r
        }
        if secureRoles.contains(rolle) { return true }
        var sv: CFTypeRef?
        switch AXUIElementCopyAttributeValue(el, kAXSubroleAttribute as CFString, &sv) {
        case .success: return (sv as? String).map { secureRoles.contains($0) } ?? false
        case .noValue, .attributeUnsupported: return false
        default: return nil
        }
    }

    /// Titlen paa det vindue elementet ligger i - sende-porten kraever at Send-knappen
    /// hoerer til den samtale mennesket faar vist (runde 2, Astra 3).
    static func vinduesTitel(_ el: AXUIElement) -> String? {
        guard let w = attr(el, kAXWindowAttribute as String), CFGetTypeID(w) == AXUIElementGetTypeID() else { return nil }
        // swiftlint:disable:next force_cast
        return string(w as! AXUIElement, kAXTitleAttribute as String)
    }

    /// Rollen paa det element, der har fokus i programmet `pid` (nil = ukendt).
    static func fokusRolle(pid: pid_t) -> String? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 1.0)
        var r: CFTypeRef?
        guard AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &r) == .success,
              let raw = r, CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        // swiftlint:disable:next force_cast
        return string(raw as! AXUIElement, kAXRoleAttribute as String)
    }

    static func fokusErSikkert(pid: pid_t?) -> Bool? {
        // Vault-porten (5/11): et felt inde i en adgangskode-side behandles som et kodeordsfelt -
        // computer_type og indsaet skriver ikke der.
        guard let pid else {
            guard let f = focused() else { return nil }
            if iVaultSide(f.el) != nil { return true }
            return sikkerStatus(f.el)
        }
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 1.0)
        var r: CFTypeRef?
        guard AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &r) == .success,
              let raw = r, CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        // swiftlint:disable:next force_cast
        let el = raw as! AXUIElement
        if iVaultSide(el) != nil { return true }
        return sikkerStatus(el)
    }

    /// Hvilket element har tastaturfokus lige nu - paa tvaers af programmer.
    ///
    /// ⛔ Findes fordi panelet 19/9 fandt hullet: `computer_ask_user` kan sige
    /// HVILKET PROGRAM teksten lander i, men ikke om markoeren staar i et
    /// sikkert felt. Og `computer_set_value` kan slet ikke bygges forsvarligt
    /// uden - uden dette opslag ville den kunne skrive i en adgangskodeboks
    /// uden at nogen saa det.
    ///
    /// Systemets eget system-wide element svarer paa spoergsmaalet uden at vi
    /// skal gaette hvilket program der er forrest.
    static func focused() -> (el: AXUIElement, dict: [String: Any])? {
        // ⛔ MAALT 19/9: det system-wide element ALENE svarede ikke - hverken i
        // et almindeligt felt eller i et kodeordsfelt. Den vej der virker gaar
        // gennem det fokuserede PROGRAM foerst, og falder tilbage paa det
        // forreste program hvis ogsaa dét svigter. Tre forsoeg, ikke ét.
        func copyFocused(_ from: AXUIElement) -> AXUIElement? {
            var r: CFTypeRef?
            guard AXUIElementCopyAttributeValue(from, kAXFocusedUIElementAttribute as CFString, &r) == .success,
                  let raw = r else { return nil }
            // swiftlint:disable:next force_cast
            return (raw as! AXUIElement)
        }
        let sys = AXUIElementCreateSystemWide()
        var el: AXUIElement? = copyFocused(sys)
        if el == nil {
            var appRef: CFTypeRef?
            if AXUIElementCopyAttributeValue(sys, kAXFocusedApplicationAttribute as CFString, &appRef) == .success,
               let raw = appRef {
                // swiftlint:disable:next force_cast
                el = copyFocused(raw as! AXUIElement)
            }
        }
        if el == nil, let front = NSWorkspace.shared.frontmostApplication {
            AX.taendTrae(front.processIdentifier)
            el = copyFocused(AXUIElementCreateApplication(front.processIdentifier))
        }
        guard let el else { return nil }
        let role = string(el, kAXRoleAttribute as String) ?? ""
        // Vault-porten (5/11): staar fokus inde i en adgangskode-side, siges kun DET - og feltet behandles
        // som sikkert, saa computer_type afviser at skrive der.
        if let g = iVaultSide(el) {
            return (el, ["role": role, "secure": true, "denied": true,
                         "note": "The focus is inside \(g); nothing from it is returned."])
        }
        var d: [String: Any] = ["role": role, "secure": isSecure(el, role: role)]
        if let sub = string(el, kAXSubroleAttribute as String), !sub.isEmpty { d["subrole"] = sub }
        if let t = string(el, kAXTitleAttribute as String), !t.isEmpty { d["title"] = t }
        if let ph = string(el, kAXPlaceholderValueAttribute as String), !ph.isEmpty { d["placeholder"] = ph }
        if let f = frame(el) { d["frame"] = f.dict }
        var pid: pid_t = 0
        if AXUIElementGetPid(el, &pid) == .success,
           let app = NSWorkspace.shared.runningApplications.first(where: { $0.processIdentifier == pid }) {
            d["app"] = app.localizedName ?? ""
            d["bundleId"] = app.bundleIdentifier ?? ""
        }
        return (el, d)
    }

    /// Programmer hvis vinduer altid sloeres, uanset indhold.
    /// Kan udvides af brugeren via --deny.
    static let defaultDenyBundles: Set<String> = [
        "com.apple.keychainaccess",
        // ⛔ FUNDET AF KONSULENTEN 22/9: de to naeste stod paa serverens
        //    «spoerg hver gang»-liste, men IKKE her. Et program kan altsaa
        //    have vaeret vigtigt nok til at spoerge om - og alligevel staa
        //    usloeret paa et skaermbillede og aabent i traeet. To lister der
        //    skal sige det samme, driver fra hinanden hver gang nogen retter
        //    den ene. `test/claims.mjs` sammenligner dem nu.
        "com.agilebits.onepassword",          // 1Password 6, aeldre bundle-ID
        "com.maxgoedjen.Secretive.Host",      // SSH-noegler i Secure Enclave
        "com.agilebits.onepassword7",
        "com.1password.1password",
        "com.bitwarden.desktop",
        "com.lastpass.LastPass",
        "com.dashlane.Dashlane",
        "com.apple.Passwords"
    ]

    /// ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9: et hul i produktets FOERSTE loefte.
    /// Spaerre-listen gjaldt KUN skaermbilleder - `inspect` og `find` havde nul
    /// tjek. Et skaermbillede maler 1Passwords vindue helt sort, mens traeet
    /// afleverede det samme vindues indhold i klartekst. Laesende, uden
    /// samtykke, ogsaa i readonly og i baggrunds-tilstand.
    ///
    /// Alt der ikke er markeret AXSecureTextField kom med: et afsloeret kodeord
    /// i et statisk felt, en TOTP-kode, en sikker note, hvert brugernavn.
    ///
    /// Spaerringen hoerer til HER, i gennemloebet - ikke i serveren. Hjaelperen
    /// maa aldrig DANNE vaerdierne; goer den det, ligger de allerede i en
    /// proces' hukommelse, og saa er den eneste beskyttelse at nogen husker at
    /// filtrere dem fra.
    static func erSpaerret(_ app: NSRunningApplication, _ ekstra: Set<String> = []) -> Bool {
        guard let bid = app.bundleIdentifier?.lowercased() else { return false }
        return defaultDenyBundles.union(ekstra).contains { $0.lowercased() == bid }
    }

    // MARK: - Adgangskode-sider INDE i en browser (vault-porten, 5/11-2026)
    //
    // ⛔ R1+R2 (Opus Q2.5/Q4, Astra Q4): da Chrome-sider blev laeselige, blev ogsaa 1Password- og Bitwarden-
    //    popups, web-hvaelv og Chromes egen kodeordsside laeselige SOM TEKST. Afvisningslisten ovenfor kender
    //    kun programmer, og «Chrome» paa den ville slukke alle sider. Gustav 5/11: «kør e2e også password
    //    programmer i chrome». Porten sidder paa WEB-OMRAADET (AXWebArea), ikke vinduet: Bitwardens og
    //    1Passwords forslagsmenuer er indlejrede rammer (chrome-extension://...) inde i almindelige sider.
    //    Adressen er metadata, ikke indhold - vi laeser den for at vide hvad vi IKKE maa laese.

    /// Udvidelses-id'er, hver slaaet op i Chrome Web Store 5/11-2026 (sidens titel i parentes).
    static let vaultUdvidelser: Set<String> = [
        "aeblfdkhhhdcdjpifhhbdiojplfjncoa",   // 1Password – Password Manager
        "nngceckbapebfimnlniiiahkandclblb",   // Bitwarden Password Manager
        "hdokiejnpimakedhajhdlcegeplioahd",   // LastPass: Free Password Manager
        "fdjamakpfbbddfjaooikfcpapjohcfmg",   // Dashlane — Password Manager
        "ghmbeldphafepmbegfdlkpapadhbakde",   // Proton Pass: Free Password Manager
        "bfogiafebfohielmmehodmfbbebbbpei",   // Keeper® Password Manager & Digital Vault
        "fooolghllnmhmmndgjiamiiodkpenpbb",   // NordPass® (legacy) - den nye udgaves id kunne ikke bekraeftes
        "pnlccmojcmeohlpggmfnbbiapkmbliob",   // RoboForm Password Manager
        "kmcfomidfpdkfieipokbalgegidffkal",   // Enpass Password Manager
        "pejdijmoenmkgeppbflobdenhhabjlaj",   // iCloud Passwords
        "admmjipmmciaobhojoghlmleefbicajg",   // Norton Password Manager
        "caljgklbbfbcjjanaijlacgncafpegll",   // Avira Password Manager
        // R4 (Astra) - hver bekraeftet 5/11: Chrome Web Store-titel / Edge Add-ons (getproductdetailsbycrxid)
        "eiaeiblijfjekdanodkjadfinkhbfgcd",   // NordPass® Password Manager & Digital Vault (den nye)
        "jbkfoedolllekgbhcbcoahefnbanhhlh",   // Edge: Bitwarden Password Manager
        "dppgmdbiimibapkepcbdbmkaabgiofem",   // Edge: 1Password – Password Manager
        "bbcinlkgjjkejfdpemiealijmmooekmp",   // Edge: LastPass
        "gehmmocbbkpblljhkekmfhjpfbkclbph",   // Edge: Dashlane
        "lfochlioelphaglamdcakfjemolpichk",   // Edge: Keeper
    ]
    /// Browserens egne kodeordssider (adresserne er ens paa alle sprog).
    static let vaultInterne = ["chrome://password-manager", "chrome://settings/passwords",
                               "edge://wallet", "edge://settings/passwords", "edge://settings/autofill/passwords",
                               "brave://password-manager", "brave://settings/passwords", "opera://settings/passwords",
                               "vivaldi://settings/passwords", "vivaldi://password-manager",
                               // R5 (Opus R5-O7): Firefox' egen kodeordsside
                               "about:logins"]
    /// Web-hvaelv: vaerter der ALTID er et hvaelv (hver svarede 5/11; Dashlane 403 = bot-vaern, siden findes).
    static let vaultVaerter: Set<String> = ["vault.bitwarden.com", "vault.bitwarden.eu", "app.dashlane.com", "pass.proton.me",
                                            "app.nordpass.com", "passwords.google.com", "online.roboform.com",
                                            "passwords.avira.com", "govcloud.keepersecurity.us"]
    /// 1Password: holdets egen undervaert (agent360.1password.eu) - undtagen markedsfoering og hjaelp.
    static let enPasswordIkkeHvaelv: Set<String> = ["", "www", "support", "blog", "developer", "releases", "status", "community"]

    static func erVaultAdresse(_ url: String) -> Bool {
        let lav = url.lowercased()
        // R5 (vault-adresse.mjs): praefikset skal ende ved en graense - «chrome://password-manager-ikke» er ikke siden.
        if vaultInterne.contains(where: { p in lav == p || ["/", "?", "#"].contains(where: { lav.hasPrefix(p + $0) }) }) { return true }
        // R5 (Opus R5-O7): Edge viser udvidelser som extension://<id>; samme id'er.
        for skema in ["chrome-extension://", "extension://"] where lav.hasPrefix(skema) {
            // R6 (Astra): id'et skal efterfoelges af en graense - «<id>.example» er ikke udvidelsen.
            let rest = lav.dropFirst(skema.count)
            let efter = rest.dropFirst(32).first
            return vaultUdvidelser.contains(String(rest.prefix(32))) && (efter == nil || "/?#".contains(efter!))
        }
        guard let u = URL(string: url), var vaert = u.host?.lowercased() else { return false }
        // R9 (Opus R7-O15): «vault.bitwarden.com.» (fuldt navn med punktum) og «lastpass.com//vault/» er samme sider.
        while vaert.hasSuffix(".") { vaert.removeLast() }
        let sti = u.path.lowercased().replacingOccurrences(of: "/{2,}", with: "/", options: .regularExpression)
        // Googles offentlige velkomstside er ikke et hvaelv (R4, Astra).
        let paaSti = { (p: String) in sti == p || sti.hasPrefix(p + "/") }   // R6 (Astra): «/intro-private», «/vaulting» er ikke stien
        if vaert == "passwords.google.com", paaSti("/intro") { return false }
        if vaultVaerter.contains(vaert) { return true }
        let udenWww = vaert.hasPrefix("www.") ? String(vaert.dropFirst(4)) : vaert
        if ["lastpass.com", "lastpass.eu", "keepersecurity.com", "keepersecurity.eu", "keepersecurity.com.au",
            "keepersecurity.ca", "keepersecurity.jp"].contains(udenWww), paaSti("/vault") { return true }
        for d in [".1password.com", ".1password.eu", ".1password.ca"] where vaert.hasSuffix(d) {
            return !enPasswordIkkeHvaelv.contains(String(vaert.dropLast(d.count)))
        }
        return false
    }

    /// Adressen paa et web-omraade (AXURL er en CFURL; nogle browsere giver en streng).
    static func webAdresse(_ el: AXUIElement) -> String? {
        guard let v = attr(el, "AXURL") else { return nil }
        if CFGetTypeID(v) == CFURLGetTypeID() { return (v as! URL).absoluteString }
        return v as? String
    }

    /// Navne der kun bruges, naar et web-omraades adresse IKKE kan laeses (saa ved vi ikke - og gaetter lukket).
    static let vaultNavne = ["1password", "bitwarden", "lastpass", "dashlane", "proton pass", "keeper", "nordpass",
                             "roboform", "enpass", "password manager", "adgangskodeadministrator", "passwords",
                             "adgangskoder", "avira", "norton", "icloud"]

    /// Ligger elementet (eller et af dets forfaedre) i en adgangskode-side? Svarer grunden, ellers nil.
    /// Bruges af alt der skriver eller svarer om FOKUS: computer_type, indsaet, set_value uden maal, focused.
    static func iVaultSide(_ el: AXUIElement) -> String? {
        // ⛔ R4 (Astra): et fejlet forfaedre-opslag eller 80 niveauer gav «ikke vault». Nu skelnes der: naaede vi
        //    vinduet (eller programmet) uden et hvaelv, er svaret nej; brast kaeden foer, ved vi det ikke - og i en
        //    BROWSER behandles «ved ikke» som et hvaelv (fail-closed). Uden for browsere findes der ingen web-hvaelv.
        var op: AXUIElement? = el
        var ukendt = true
        for _ in 0..<80 {
            guard let cur = op else { break }
            // ⛔ R5 (Astra, LAEST): en ulaeselig ROLLE blev til "" - et vault-omraade med ulaeselig rolle blev aldrig
            //    genkendt, og kaeden naaede vinduet og sagde «nej». Nu er en ulaeselig rolle «ved ikke».
            guard let r = string(cur, kAXRoleAttribute as String) else { break }
            if let g = vaultGrund(cur, rolle: r) { return g }
            if r == "AXWindow" || r == "AXApplication" { ukendt = false; break }
            guard let p = attr(cur, kAXParentAttribute as String), CFGetTypeID(p) == AXUIElementGetTypeID() else { break }
            op = (p as! AXUIElement)
        }
        guard ukendt else { return nil }
        // R5 (Astra): kan programmet ikke slaas op, ved vi heller ikke om det er en browser - lukket.
        var pid: pid_t = 0
        guard AXUIElementGetPid(el, &pid) == .success, let app = NSRunningApplication(processIdentifier: pid) else {
            return "an element whose app and page could not be checked"
        }
        // R6 (Astra): et program uden bundle-id kan heller ikke udelukkes som browser.
        guard let bid = app.bundleIdentifier else { return "an element whose app could not be identified, so its page could not be checked" }
        return erBrowser(bid) ? "an element in a browser whose page could not be checked" : nil
    }
    static let andreBrowsere: Set<String> = ["com.apple.safari", "com.apple.safaritechnologypreview", "org.mozilla.firefox",
                                             "org.mozilla.firefoxdeveloperedition", "org.mozilla.nightly",
                                             // Foer npm (Opus R11-O5): Orion og DuckDuckGo (WebKit), Zen (Gecko) - samme kilde som ovenfor.
                                             "com.kagi.kagimacos", "com.duckduckgo.macos.browser", "app.zen-browser.zen", "org.mozilla.com.zen.browser"]
    static func erBrowser(_ bid: String?) -> Bool { erChromium(bid) || andreBrowsere.contains((bid ?? "").lowercased()) }

    /// Er dette element et web-omraade med en adgangskode-side? Svarer grunden, ellers nil.
    static func vaultGrund(_ el: AXUIElement, rolle: String) -> String? {
        guard rolle == "AXWebArea" else { return nil }
        // ⛔ R4 (Astra): en ulaeselig adresse sluttede i «ikke vault», og en TOM adresse sprang titlen over.
        //    Nu: ulaeselig = kan ikke afgoeres = holdes ude (fail-closed); tom = titlen afgoer.
        guard let u = webAdresse(el) else { return vaultUkendtGrund }
        if !u.isEmpty { return erVaultAdresse(u) ? "a password manager page" : nil }
        let titel = (string(el, kAXTitleAttribute as String) ?? "").lowercased()
        return vaultNavne.contains(where: { titel.contains($0) }) ? "a page that looks like a password manager (it has no address)" : nil
    }
    /// Grunden naar adressen ikke kunne laeses: holdes ude af laesningen; i skaermbilledet svaertes OMRAADET, ikke hele vinduet.
    static let vaultUkendtGrund = "a page whose address could not be read, so it could not be ruled out as a password manager"
    /// R6 (Astra): en ulaeselig ROLLE i en browser har sin egen grund - ikke «adressen».
    /// R9 (Astra R8-4): grundene gives pr. PROGRAM, og to Chrome-processer hedder begge «Google Chrome». Procesnummeret
    /// binder en grund til sin proces - saa en proeve (og en agent) kan se, HVILKEN Chrome den kom fra.
    static func etiket(_ app: NSRunningApplication, _ bid: String) -> String {
        "\(app.localizedName ?? bid) [pid \(app.processIdentifier)]"
    }
    static let vaultRolleGrund = "a browser element whose role could not be read, so it could not be ruled out as a password manager page"

    /// Find alle rektangler der skal sloeres. Dybden er bevidst begraenset:
    /// et AX-trae kan vaere uendeligt i en web-visning, og en hjaelper der
    /// haenger, er en hjaelper der fejler aabent.
    /// ⛔ MAALT 23/9: et skaermbillede tog 86 sekunder. Ikke optagelsen -
    ///    SLOERINGEN. Den gennemgik hvert synligt programs trae for at finde
    ///    adgangskodefelter, og IDE'en alene (Electron, to store vinduer) tog
    ///    54 af de 79 sekunder. Chrome tog 1,2. macOS' egen soege-API
    ///    (AXUIElementsForSearchPredicate) er ikke understoettet af dem
    ///    (fejl -25213), saa den vej var lukket.
    ///
    ///    Det der virker, er at huske hvad billedet faktisk daekker: vi
    ///    behoever kun sloere det der ER med paa billedet. Vinduer der ikke
    ///    overlapper det optagede omraade, gaas ikke igennem.
    ///    Loeber tiden alligevel ud, sloerer vi HELE det program vi ikke naaede
    ///    - aldrig et billede med et ugennemgaaet vindue paa.
    static var sloeringStoppede: [String] = []
    /// Foer npm (Astra R14-2): hvor mange vinduer sloeringen faktisk naaede (gennemgaaet eller svaertet med en grund) - saa en
    /// maaler kan skelne «0 felter fundet» fra «0 vinduer set».
    static var sloeringVinduer = 0
    /// Adgangskode-sider som `find` sprang over i dette kald (vault-porten).
    static var vaultSprunget: [String] = []

    static func secureRects(scopeBundleId: String?, extraDeny: Set<String>,
                            maxDepth: Int = 40, indenfor: Rect? = nil) -> [Rect] {
        var out: [Rect] = []
        sloeringStoppede = []
        sloeringVinduer = 0
        let start = Date()
        let deny = defaultDenyBundles.union(extraDeny)
        let visible = onScreenPIDs()
        let apps = allApps().filter { a in
            // Tom maengde = vi kunne ikke spoerge vinduesserveren; saa tager vi alle.
            if !visible.isEmpty && !visible.contains(a.processIdentifier) { return false }
            guard let scope = scopeBundleId else { return true }
            return AX.passer(a, scope)   // navnet er oversat til id ved indgangen (Navne.oversaet)
        }

        // ⛔ MAALT 24/9: BUDGETTET BANDT IKKE DET DET HED EFTER.
        //
        //    Tidsgraensen laa KUN inde i vindues-loekken, og den brugte
        //    `continue`. Naar de 10 sekunder var brugt, blev vi ved med at
        //    spoerge hvert RESTERENDE program om dets vinduer - og hvert af de
        //    opslag kan tage op til 2 sekunder paa et program der haenger.
        //    Tre maalinger af `secure-rects` med standardbudgettet paa 10:
        //      13,76 s · 13,88 s · 21,25 s
        //    Serveren giver skaermbilledet 45 s, saa paa en travl maskine
        //    ryger hele kaldet i en tidsgraense og agenten faar INTET billede.
        //
        //    ⛔ OG DEN NAERLIGGENDE RETTELSE VAR FORKERT: at bryde loekken ville
        //    springe de resterende programmer HELT over, saa deres vinduer
        //    aldrig blev sloeret. Det ville lave en langsomheds-fejl om til en
        //    privatlivs-fejl. Den rettelse blev forkastet, ikke shippet.
        //
        //    I stedet foelger vi produktets EGEN regel ét niveau op. Den siger
        //    allerede: «naaede vi ikke igennem vinduet i tide, sloerer vi hele
        //    vinduet». Saa: naaede vi ikke igennem programlisten i tide,
        //    sloerer vi hele billedet. Det er strengt MERE sloering end foer,
        //    ikke mindre, og det er bundet i tid.
        if !apps.isEmpty && Date().timeIntervalSince(start) > sloeringsGraense {
            sloeringStoppede.append("(the scan ran out of time before it began - the whole image is redacted)")
            return [indenfor ?? heleSkaermen()]
        }
        for app in apps {
            // Samme regel, maalt pr. program: er tiden brugt, stopper vi med at
            // spoerge - og sloerer alt i stedet for at springe noget over.
            if Date().timeIntervalSince(start) > sloeringsGraense {
                sloeringStoppede.append("(the scan ran out of time - the whole image is redacted, not just what it found)")
                return [indenfor ?? heleSkaermen()]
            }
            let bid = (app.bundleIdentifier ?? "").lowercased()
            let isDenied = deny.contains(where: { $0.lowercased() == bid })
            AX.taendTrae(app.processIdentifier)
            // ⛔ MAALT 4/11: Chrome bygger sit web-trae 3-15 s EFTER kontakten. I de
            //    sekunder fandt sloeringen 0 sikre felter paa en side med et synligt
            //    kodefelt. Et Chromium-vindue hvis web-indhold ikke er bygget endnu, kan vi
            //    derfor ikke staa inde for - det svaertes helt, som afviste programmer.
            //    (Med CMCP_INGEN_ELECTRON=1 er traeet slaaet fra med vilje; saa gaelder den
            //    dokumenterede pris, ikke denne faldbag.)
            let erChromium = !AX.taendTraeSlaaetFra && AX.erChromium(app.bundleIdentifier)
            var chromeNoteSat = false
            let axApp = AXUIElementCreateApplication(app.processIdentifier)
            // Et enkelt haengende opslag maa ikke kunne spise hele budgettet.
            AXUIElementSetMessagingTimeout(axApp, 2.0)
            let opslag = windowsMed(of: app)
            // ⛔ A3, FUNDET AF SIKKERHEDSGENNEMGANGEN 24/9 - og samme dag som jeg
            //    rettede PRAECIS denne fejlklasse i `computer_windows`. Jeg rettede
            //    laeseren og lod sikkerhedsstien ligge.
            //    Her stod `?? []`: et program hvis vinduesopslag ikke fik svar (optaget,
            //    haengende - fx midt i en login-dialog), blev laest som «ingen vinduer».
            //    Saa blev `wins = [axApp]`, `frame(axApp)` er nil, gennemgangen timede
            //    ogsaa ud: NUL rektangler og ingen note. Dialogen kom igennem usloeret.
            //    Nu: fik vi ikke svar, spoerger vi vinduesserveren i stedet. Den ved
            //    hvor programmets vinduer staar uden at spoerge programmet, og den
            //    svarer i samme koordinatrum som optagelsen. Vi svaerter dem hele.
            if opslag.fejl != nil {
                let cg = cgRammer(pid: app.processIdentifier)
                    .filter { r in indenfor.map { r.cg.intersects($0.cg) } ?? true }
                // ⛔ B2 (sikkerhedsgennemgang 24/9): gav vinduesserveren INTET, blev
                //    intet svaertet - mens noten nedenfor paastod det modsatte. Samme
                //    faldbag som de to andre steder: kender vi ikke rammerne, svaertes
                //    hele omraadet. Rettelsen kom paa to af tre steder foerste gang.
                out.append(contentsOf: cg.isEmpty ? [indenfor ?? heleSkaermen()] : cg)
                sloeringStoppede.append(etiket(app, bid) + " (did not answer - its windows were blacked out whole)")
                continue
            }
            var wins = opslag.vinduer
            // ⛔ MAALT 19/9: Dock'en og menulinjens statusikoner har NUL
            //    vinduer - deres indhold haenger direkte paa programmet.
            //    Dock: 0 vinduer, 32 AXDockItem under en AXList.
            //    Kontrolcenter: 0 vinduer, 9 AXMenuBarItem under en AXMenuBar.
            //    Saa laenge vi kun gik ned gennem vinduer, var alt uden for et
            //    vindue usynligt for agenten - og det er wifi, uret, batteriet
            //    og hvert eneste program i Dock'en.
            //
            //    Faldbagen er billig og kan ikke skade: har programmet vinduer,
            //    aendrer intet sig. Har det ingen, gaar vi ned fra programmet
            //    selv i stedet for at returnere tomt.
            wins = roedder(axApp, wins)   // samme rødder i sløring, find og inspect

            for win in wins {
                // Kun det billedet daekker. Et vindue paa en anden skaerm kan
                // ikke vaere paa billedet, og behoever derfor ikke gennemgaas.
                if let omr = indenfor, let f = frame(win), !f.cg.intersects(omr.cg) { continue }
                // Naaede vi ikke igennem i tide, sloerer vi hele vinduet.
                //
                // ⛔ RETTET 24/9 EFTER EN SIKKERHEDSGENNEMGANG - og det var MIN fejl.
                //    Commit 589fac5 flyttede dette tjek fra `tidsgraense` (10) til
                //    `sloeringsGraense` (30) og skrev «strengt MERE sloering end
                //    foer, aldrig mindre». Det var falsk. Vinduer der naas mellem
                //    10 og 30 sek - og paa en travl Mac tager scanningen 13-21 -
                //    fik en praecis gennemgang i stedet for at blive svaertet helt,
                //    og den gennemgang kan misse et felt i tavshed (et `children()`
                //    der timer ud giver [], alt under dybde 40 naas aldrig).
                //    Vindues-niveauet er tilbage paa 10, som i foraelderen. 30 bruges
                //    KUN til programniveauets hele-billedet-faldbag, som er ny.
                if Date().timeIntervalSince(start) > tidsgraense {
                    // ⛔ A4: kunne rammen ikke laeses, blev INTET tilfoejet - mens
                    //    `sloeringStoppede` paastod at vinduet var svaertet.
                    let hele = frame(win).map { [$0] } ?? cgRammer(pid: app.processIdentifier)
                    out.append(contentsOf: hele.isEmpty ? [indenfor ?? heleSkaermen()] : hele)
                    // R2 (Astra): noten sagde «ran out of time» om ALLE grunde - nu baerer hver post sin egen.
                    sloeringStoppede.append(etiket(app, bid) + " (the scan ran out of time)")
                    continue
                }
                sloeringVinduer += 1
                // ⛔ MAALT 4/11: Chrome har ogsaa titelloese hjaelpe-vinduer (fanelinje og
                //    vaerktoejslinje som strimler paa 41-47 punkters hoejde, og et paa 13 i
                //    bredden). De har aldrig et web-omraade, og foerste udgave svaertede dem i
                //    HVERT billede. Reglen gaelder kun vinduer der kan rumme en side.
                // ⛔ REVIEW 5/11 (Opus, F2): en ULAESELIG ramme sprang porten over - og under samme belastning
                //    svarer children() tomt, saa intet blev fundet. Kan rammen eller underrollen ikke laeses,
                //    behandles vinduet som et sidevindue. Og Chromes egne bobler (adresse-forslag, gem-kodeord,
                //    tilladelser) er ikke AXStandardWindow; de har aldrig et web-omraade og blev svaertet i
                //    hvert billede med en falsk note. De gennemgaas nu som foer.
                // ⛔ R2 5/11 (Astra, LÆST og efterprøvet): basislinjen for F5 blev sat EFTER portens egen
                //    søgning, så et opslag der løb tør under porten, aldrig talte. Nu før - for hvert vindue.
                let uvisseFoer = uvisseOpslag
                // Kun Chromium betaler for ramme- og underrolle-opslaget (R2, Astra: før gjaldt det alle programmer).
                var sidevindue = false
                if erChromium {
                    let vf = frame(win), vsub = string(win, kAXSubroleAttribute as String)
                    // ⛔ R2 5/11 (Opus N3): underrollen var en tilladelsesliste paa ét element. En udvidelses-
                    //    popup (1Password, Bitwarden) er ikke AXStandardWindow - den har web-indhold og sprang
                    //    porten over. Nu gaelder porten ogsaa (a) ethvert vindue, naar DETTE kald lige taendte
                    //    Chromes trae (saa er intet bygget endnu), og (b) ethvert vindue der HAR et web-omraade.
                    //    Chromes egne bobler har intet web-omraade og gennemgaas som foer.
                    // ⛔ R3 5/11 (Astra): et popup med en anden underrolle, hvis web-omraade endnu ikke er OPRETTET,
                    //    slap igennem (harWebOmraade = false). Nu gaar ethvert vindue paa mindst 200x120 gennem
                    //    porten, uanset underrolle - prisen er at Chromes egne store bobler svaertes mens de er
                    //    aabne (med en aerlig note). Valgt bevidst: over-sloering frem for et hul. Smaa vinduer
                    //    (vaerktoejslinjens strimler) kun hvis de har et web-omraade, eller kaldet lige taendte Chrome.
                    sidevindue = vf == nil || vsub == nil
                        || (vf!.w >= 200 && vf!.h >= 120)
                        || AX.chromeTaendtNu
                        || AX.harWebOmraade(win, frist: start.addingTimeInterval(tidsgraense))
                }
                if erChromium, sidevindue, !AX.harWebIndhold(win, frist: start.addingTimeInterval(tidsgraense)) {
                    let hele = frame(win).map { [$0] } ?? cgRammer(pid: app.processIdentifier)
                    out.append(contentsOf: hele.isEmpty ? [indenfor ?? heleSkaermen()] : hele)
                    if !chromeNoteSat {
                        sloeringStoppede.append(etiket(app, bid) + " (its page could not be checked - still being built, empty, not fully readable, or a browser panel that never has a page - so the window was blacked out whole)")
                        chromeNoteSat = true
                    }
                    continue
                }
                if isDenied {
                    // Hele vinduet ud. Vi gaar ikke ind i det - at gaa ind i en
                    // adgangskode-boks for at finde ud af hvad der skal sloeres,
                    // er selve den fejl vi undgaar.
                    //
                    // ⛔ 24/9: her stod `if let f = frame(win) { out.append(f) }`. Kunne
                    //    rammen ikke laeses - fx et program uden AX-vinduer, hvor
                    //    `wins = [axApp]` og `frame(axApp)` er nil - blev INTET af
                    //    adgangskode-manageren svaertet. Samme fejl som A4, fundet af
                    //    sikkerhedsgennemgangen - her paa den ene sti hvor den er vaerst.
                    let hele = frame(win).map { [$0] } ?? cgRammer(pid: app.processIdentifier)
                    out.append(contentsOf: hele.isEmpty ? [indenfor ?? heleSkaermen()] : hele)
                    continue
                }
                // ⛔ 24/9: tidsloftet var kun en PORT foer hvert vindue. Selve
                //    gennemgangen af ét vindue havde intet loft, saa et langsomt
                //    vindue kunne blokere forbi serverens 45 sek - og saa kom der
                //    INTET billede. Maalt alene: ét svigt paa 82 sek, én succes paa 27.
                //    Nu stopper gennemgangen ved loftet, og vinduet svaertes HELT.
                //    Det er samme regel som porten ovenfor - bare ogsaa midt i et vindue.
                gennemgangFrist = start.addingTimeInterval(tidsgraense)
                gennemgangOverskred = false
                dybdeRamt = false
                var vaultHer: String? = nil
                walk(win, depth: 0, maxDepth: maxDepth) { el, role in
                    if isSecure(el, role: role), let f = frame(el) { out.append(f) }
                    if vaultHer == nil, let g = vaultGrund(el, rolle: role) {
                        // R4: en side der ikke kunne afgoeres, svaertes som OMRAADE (fx en reklame-ramme uden adresse);
                        // et kendt hvaelv tager hele vinduet.
                        if g == vaultUkendtGrund { if let f = frame(el) { out.append(f) } else { vaultHer = g } } else { vaultHer = g }
                    }
                }
                gennemgangFrist = nil
                // Vault-porten (5/11): en adgangskode-side et sted i vinduet - ogsaa en indlejret forslagsmenu -
                // og hele vinduet ud. Gaelder alle programmer med web-omraader, ikke kun Chrome.
                if let g = vaultHer {
                    let hele = frame(win).map { [$0] } ?? cgRammer(pid: app.processIdentifier)
                    out.append(contentsOf: hele.isEmpty ? [indenfor ?? heleSkaermen()] : hele)
                    sloeringStoppede.append(etiket(app, bid) + " (\(g) - window blacked out whole)")
                    continue
                }
                // ⛔ REVIEW 5/11 (Opus, F5) - og MAALT: et kodefelt under 45 indlejrede grupper laa dybere end
                //    loftet (40), blev ikke fundet, og vinduet blev ikke svaertet: 0 rektangler. Et opslag der
                //    loeb toer for tid giver ogsaa et tomt svar i stilhed. I Chrome-sider kan vi derfor ikke
                //    staa inde for en gennemgang der ramte loftet eller tiden - hele vinduet ud.
                if erChromium && !gennemgangOverskred && (dybdeRamt || uvisseOpslag > uvisseFoer) {
                    let hele = frame(win).map { [$0] } ?? cgRammer(pid: app.processIdentifier)
                    out.append(contentsOf: hele.isEmpty ? [indenfor ?? heleSkaermen()] : hele)
                    sloeringStoppede.append(etiket(app, bid) + (dybdeRamt ? " (its page went deeper than the scan reaches - window blacked out whole)" : " (a lookup in its page failed or timed out - window blacked out whole)"))
                    continue
                }
                if gennemgangOverskred {
                    let hele = frame(win).map { [$0] } ?? cgRammer(pid: app.processIdentifier)
                    out.append(contentsOf: hele.isEmpty ? [indenfor ?? heleSkaermen()] : hele)
                    sloeringStoppede.append(etiket(app, bid) + " (walk ran out of time - window blacked out whole)")
                }
            }
        }
        return out
    }

    /// Fristen for den gennemgang der koerer lige nu - sat af `secureRects`.
    static var gennemgangFrist: Date? = nil
    /// Blev fristen overskredet midt i gennemgangen?
    static var gennemgangOverskred = false

    /// Naaede gennemgangen sit dybdeloft med noget under sig? Saettes af `walk`.
    static var dybdeRamt = false

    private static func walk(_ el: AXUIElement, depth: Int, maxDepth: Int, _ visit: (AXUIElement, String) -> Void) {
        guard depth < maxDepth else { dybdeRamt = true; return }
        if let f = gennemgangFrist, Date() > f { gennemgangOverskred = true; return }
        let role = string(el, kAXRoleAttribute as String) ?? ""
        visit(el, role)
        for child in children(el) {
            walk(child, depth: depth + 1, maxDepth: maxDepth, visit)
        }
    }

    // MARK: - Inspektion

    /// Læsbart traeudtraek, som en agent kan navigere efter uden at gaette paa pixels.
    /// ⛔ MAALT 23/9: Finder tog 39,5 sekunder for 1.500 noder - og 8,5 sekunder
    ///    allerede ved dybde 6 for 732. IDE'en klarer 1.500 paa 1,7. Det er ikke
    ///    maengden; hvert AX-opslag i Finder er langsomt. Serveren giver op efter
    ///    30 sekunder, saa et helt almindeligt opslag fejlede med «hjaelperen
    ///    svarede ikke». Nu stopper gennemgangen ved en tidsgraense og SIGER det,
    ///    i stedet for at loebe ind i muren. Samme aerlighed som tekst-loftet.
    static var stoppedeTidligt = false
    /// R6: stoppede soegningen paa TIDEN (ikke kun fordi en gren ikke kunne laeses)? Styrer noten.
    static var tidSlut = false
    static let tidsgraense: Double = Double(ProcessInfo.processInfo.environment["CMCP_BUDGET_SEK"] ?? "") ?? 10

    /// Sloeringens EGET loft - adskilt fra `tidsgraense` med vilje.
    ///
    /// ⛔ MAALT 24/9: de to delte ét tal, og det tal passede kun til det ene.
    ///    10 sekunder blev sat for `inspect` (Finder-sagen: 39,5 sek). Sloeringen
    ///    respekterede aldrig tallet - den loeb videre - saa ingen opdagede at
    ///    det var for stramt til DENS job. Da den begyndte at respektere det,
    ///    blev hvert fuldskaerms-billede paa en travl Mac HELT sort:
    ///    scanningen tog 12,75 sek og ramte loftet hver gang.
    ///
    ///    Loftets formaal er at forhindre et HAENG, ikke at begraense normal drift.
    ///    Serveren giver skaermbilledet 45 sek. Scanningen + ét langsomt program
    ///    (maalt overskud ~2,75 sek) + optagelse + kodning skal kunne naa det.
    ///    30 giver plads. Maalte normale scanninger her: 13-21 sek - de bliver
    ///    praecise; et program der haenger, bliver bundet og sloeret helt.
    static let sloeringsGraense: Double = {
        // ⛔ A6: `Double("nan")` og `Double("inf")` parser, og `x > nan` er altid
        //    falsk - saa faldbagen ville aldrig fyre. Kun endelige tal >= 0.
        if let v = Double(ProcessInfo.processInfo.environment["CMCP_REDACT_BUDGET_SEK"] ?? ""),
           v.isFinite, v >= 0 { return v }
        return 30
    }()

    static func inspect(bundleId: String?, maxDepth: Int, maxNodes: Int,
                        ekstraDeny: Set<String> = []) -> [[String: Any]] {
        let start = Date()
        stoppedeTidligt = false; tidSlut = false
        langsommeOpslag = 0
        var nodes: [[String: Any]] = []
        let apps = allApps().filter { a in
            guard let scope = bundleId else { return true }
            return AX.passer(a, scope)   // navnet er oversat til id ved indgangen (Navne.oversaet)
        }
        outer: for app in apps {
            // Et spaerret program afleverer KUN at det findes - aldrig indhold.
            if erSpaerret(app, ekstraDeny) {
                nodes.append([
                    "app": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "",
                    "role": "AXApplication", "depth": 0, "denied": true,
                    "note": "This app is on the always-redact list. Its window is blacked out in screenshots, so its accessibility tree is not returned either - otherwise the tree would hand over exactly what the image hides."
                ])
                continue
            }
            // R9 (Opus R7-O8): et program uden bundle-id kan ikke udelukkes som browser - samme regel som fokus-vejen (iVaultSide).
            let erBrowserApp = app.bundleIdentifier == nil || erBrowser(app.bundleIdentifier)
            AX.taendTrae(app.processIdentifier)
            let axApp = AXUIElementCreateApplication(app.processIdentifier)
            var wins = (attr(axApp, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
            // ⛔ MAALT 19/9: Dock'en og menulinjens statusikoner har NUL
            //    vinduer - deres indhold haenger direkte paa programmet.
            //    Dock: 0 vinduer, 32 AXDockItem under en AXList.
            //    Kontrolcenter: 0 vinduer, 9 AXMenuBarItem under en AXMenuBar.
            //    Saa laenge vi kun gik ned gennem vinduer, var alt uden for et
            //    vindue usynligt for agenten - og det er wifi, uret, batteriet
            //    og hvert eneste program i Dock'en.
            //
            //    Faldbagen er billig og kan ikke skade: har programmet vinduer,
            //    aendrer intet sig. Har det ingen, gaar vi ned fra programmet
            //    selv i stedet for at returnere tomt.
            wins = roedder(axApp, wins)   // samme rødder i sløring, find og inspect
            // ⛔ MAALT 22/9 i Chrome: fire vinduer (fanelinje, vaerktoejslinje,
            //    oplysningsbjaelke, indhold) peger ind i SAMME trae. `find` gav
            //    10 svar, hvoraf 4 var forskellige - samme fane talt op til fire
            //    gange, og en graense paa 10 blev brugt op paa gentagelser.
            //    Hvert element besoeges nu hoejst én gang pr. program.
            var besoegt = Set<AXUIElement>()
            for win in wins {
                var stack: [(AXUIElement, Int)] = [(win, 0)]
                while let (el, d) = stack.popLast() {
                    if nodes.count >= maxNodes { break outer }
                    if Date().timeIntervalSince(start) > tidsgraense { stoppedeTidligt = true; tidSlut = true; break outer }
                    guard besoegt.insert(el).inserted else { continue }
                    guard d < maxDepth else { continue }
                    // R5 (Astra): samme regel som find - en ulaeselig rolle i en browser er «ved ikke».
                    guard let role = string(el, kAXRoleAttribute as String) ?? (erBrowserApp ? nil : "") else {
                        stoppedeTidligt = true   // R6 (Astra): svaret er ikke fuldstaendigt
                        nodes.append(["app": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "depth": d, "denied": true,
                                      "note": "This element's role could not be read in a browser, so it could not be ruled out as a password manager page; it was not opened."])
                        continue
                    }
                    // Vault-porten (5/11): kun AT der er en adgangskode-side - aldrig hvad der staar paa den.
                    if let g = vaultGrund(el, rolle: role) {
                        nodes.append(["app": app.localizedName ?? "", "bundleId": app.bundleIdentifier ?? "", "pid": Int(app.processIdentifier),
                                      "role": role, "depth": d, "denied": true,
                                      "note": "This is \(g). Like a password manager app, its content is not returned, and screenshots black it out."])
                        if g == vaultUkendtGrund { stoppedeTidligt = true }   // R9: som i find
                        continue
                    }
                    let isSecure = isSecure(el, role: role)
                    var n: [String: Any] = [
                        "app": app.localizedName ?? "",
                        "bundleId": app.bundleIdentifier ?? "",
                        "role": role,
                        "depth": d
                    ]
                    if let t = string(el, kAXTitleAttribute as String), !t.isEmpty { n["title"] = t }
                    if let d2 = string(el, kAXDescriptionAttribute as String), !d2.isEmpty { n["desc"] = d2 }
                    // Vaerdien af et adgangskodefelt forlader ALDRIG hjaelperen.
                    if !isSecure, let v = string(el, kAXValueAttribute as String), !v.isEmpty {
                        // ⛔ FUNDET AF KONSULENTEN 22/9: her blev klippet TAVST.
                        //    Samme dag kostede det mig selv en forkert maaling
                        //    («40 tegn tabt» - de var klippet). Et svar der blev
                        //    kappet, skal sige det: det er browser-mcp's egen
                        //    regel, og den er hele grunden til at vi kopierer den.
                        if v.count > 200 {
                            n["value"] = String(v.prefix(200))
                            n["value_cut"] = true
                            n["value_chars"] = v.count
                        } else {
                            n["value"] = v
                        }
                    }
                    if isSecure { n["secure"] = true }
                    if let f = frame(el) { n["frame"] = f.dict }
                    nodes.append(n)
                    // ⛔ `.reversed()` ER rettelsen, fundet af et modstander-review 22/9.
                    //    Stakken tages med popLast(), saa boern lagt i raekkefoelge
                    //    besoeges BAGFRA. `find` svarede i omvendt laeseretning, og
                    //    `press`, `set_value` og `wait_for` bruger alle `hits.first`
                    //    - altsaa det SIDSTE element i laeseretning. En agent der bad
                    //    om «den foerste Gem-knap» trykkede den sidste.
                    //    Det ramte skrivende kald, ikke kun visningen.
                    for c in children(el).reversed() { stack.append((c, d + 1)) }
                }
            }
        }
        return nodes
    }
}

// MARK: - Semantisk soegning
//
// Det her er den storste enkeltforbedring i traefsikkerhed.
//
// Et skaermbillede fortaeller en model hvor noget SER UD til at vaere. Modellen
// regner en pixelkoordinat ud, og rammer ved siden af naar vinduet er flyttet,
// skaermen har en anden skala, eller knappen er rykket to pixels. Tilgaengeligheds-
// traeet ved derimod praecis hvor "Log ind" er, og hvad den hedder. At soege paa
// navn og trykke paa elementet er baade mere praecist og laeseligt bagefter:
// "tryk paa Log ind" kan revideres, "klik paa 812, 460" kan ikke.

extension AX {
    struct Match {
        let el: AXUIElement
        let dict: [String: Any]
    }

    static func find(
        bundleId: String?, role: String?, title: String?, contains: String?,
        subrole: String? = nil,
        maxDepth: Int, limit: Int, ekstraDeny: Set<String> = []
    ) -> [Match] {
        var out: [Match] = []
        let start = Date()
        stoppedeTidligt = false; tidSlut = false
        vaultSprunget = []
        let wantRole = role?.lowercased()
        let wantTitle = title?.lowercased()
        let wantContains = contains?.lowercased()
        // Undertypen (fx AXSearchField) udpeger et felt uden navn. Finders søgefelt
        // og filnavnsfelt er begge AXTextField; kun undertypen skiller dem ad (27/9).
        let wantSubrole = subrole?.lowercased()

        let apps = allApps().filter { a in
            guard let scope = bundleId else { return true }
            return AX.passer(a, scope)   // navnet er oversat til id ved indgangen (Navne.oversaet)
        }

        outer: for app in apps {
            // Samme spaerring som inspect: et spaerret program giver INGEN
            // traeffere. En soegning der kan finde "brugernavn" i 1Password er
            // den samme laek, bare med et filter paa.
            if erSpaerret(app, ekstraDeny) { continue }
            // R9 (Opus R7-O8): et program uden bundle-id kan ikke udelukkes som browser - samme regel som fokus-vejen (iVaultSide).
            let erBrowserApp = app.bundleIdentifier == nil || erBrowser(app.bundleIdentifier)
            AX.taendTrae(app.processIdentifier)
            let axApp = AXUIElementCreateApplication(app.processIdentifier)
            var wins = (attr(axApp, kAXWindowsAttribute as String) as? [AXUIElement]) ?? []
            // ⛔ MAALT 19/9: Dock'en og menulinjens statusikoner har NUL
            //    vinduer - deres indhold haenger direkte paa programmet.
            //    Dock: 0 vinduer, 32 AXDockItem under en AXList.
            //    Kontrolcenter: 0 vinduer, 9 AXMenuBarItem under en AXMenuBar.
            //    Saa laenge vi kun gik ned gennem vinduer, var alt uden for et
            //    vindue usynligt for agenten - og det er wifi, uret, batteriet
            //    og hvert eneste program i Dock'en.
            //
            //    Faldbagen er billig og kan ikke skade: har programmet vinduer,
            //    aendrer intet sig. Har det ingen, gaar vi ned fra programmet
            //    selv i stedet for at returnere tomt.
            wins = roedder(axApp, wins)   // samme rødder i sløring, find og inspect
            // ⛔ MAALT 22/9 i Chrome: fire vinduer (fanelinje, vaerktoejslinje,
            //    oplysningsbjaelke, indhold) peger ind i SAMME trae. `find` gav
            //    10 svar, hvoraf 4 var forskellige - samme fane talt op til fire
            //    gange, og en graense paa 10 blev brugt op paa gentagelser.
            //    Hvert element besoeges nu hoejst én gang pr. program.
            var besoegt = Set<AXUIElement>()
            for win in wins {
                var stack: [(AXUIElement, Int)] = [(win, 0)]
                while let (el, d) = stack.popLast() {
                    if out.count >= limit { break outer }
                    if Date().timeIntervalSince(start) > tidsgraense { stoppedeTidligt = true; tidSlut = true; break outer }
                    guard besoegt.insert(el).inserted else { continue }
                    guard d < maxDepth else { continue }
                    // ⛔ `.reversed()` ER rettelsen, fundet af et modstander-review 22/9.
                    //    Stakken tages med popLast(), saa boern lagt i raekkefoelge
                    //    besoeges BAGFRA. `find` svarede i omvendt laeseretning, og
                    //    `press`, `set_value` og `wait_for` bruger alle `hits.first`
                    //    - altsaa det SIDSTE element i laeseretning. En agent der bad
                    //    om «den foerste Gem-knap» trykkede den sidste.
                    //    Det ramte skrivende kald, ikke kun visningen.
                    // R5 (Astra): i en browser kan en ulaeselig rolle vaere et vault-omraade - saa gaar vi ikke ned i den.
                    guard let r = string(el, kAXRoleAttribute as String) ?? (erBrowserApp ? nil : "") else {
                        // R6 (Astra): en sprunget gren kan rumme et felt med samme navn - saa er svaret ikke fuldstaendigt,
                        // og en skrivning maa ikke vaelge «det eneste» fund (Skrivevagt ser stoppedeTidligt).
                        stoppedeTidligt = true
                        vaultSprunget.append("\(etiket(app, app.bundleIdentifier ?? "")): \(vaultRolleGrund)"); continue
                    }
                    // Vault-porten (5/11): intet fra en adgangskode-side - hverken den eller noget under den.
                    if let g = vaultGrund(el, rolle: r) {
                        vaultSprunget.append("\(etiket(app, app.bundleIdentifier ?? "")): \(g)")
                        // R9 (Astra R8-5): en side hvis adresse ikke kunne laeses, er ikke udelukket - svaret er ufuldstaendigt,
                        //    saa en skrivning aldrig vaelger det ene traef der er tilbage (samme regel som rollevejen).
                        if g == vaultUkendtGrund { stoppedeTidligt = true }
                        continue
                    }
                    for c in children(el).reversed() { stack.append((c, d + 1)) }

                    if let wr = wantRole, r.lowercased() != wr, "ax" + wr != r.lowercased() { continue }
                    if let ws = wantSubrole {
                        let sr = (string(el, kAXSubroleAttribute as String) ?? "").lowercased()
                        if sr != ws && "ax" + ws != sr { continue }
                    }

                    // Et element kan baere sit navn fire forskellige steder alt
                    // efter hvem der har bygget det. Kigger man kun paa title,
                    // er halvdelen af alle knapper usynlige.
                    let names = [
                        string(el, kAXTitleAttribute as String),
                        string(el, kAXDescriptionAttribute as String),
                        string(el, "AXLabel"),
                        isSecure(el, role: r) ? nil : string(el, kAXValueAttribute as String)
                    ].compactMap { $0 }.filter { !$0.isEmpty }

                    if let wt = wantTitle, !names.contains(where: { $0.lowercased() == wt }) { continue }
                    if let wc = wantContains, !names.contains(where: { $0.lowercased().contains(wc) }) { continue }
                    if wantRole == nil && wantTitle == nil && wantContains == nil && wantSubrole == nil { continue }

                    var dict: [String: Any] = [
                        "app": app.localizedName ?? "",
                        "bundleId": app.bundleIdentifier ?? "",
                        "role": r
                    ]
                    if let sub = string(el, kAXSubroleAttribute as String), !sub.isEmpty { dict["subrole"] = sub }
                    if let n = names.first { dict["name"] = n }
                    if names.count > 1 { dict["names"] = names }
                    if isSecure(el, role: r) { dict["secure"] = true }
                    if let f = frame(el) {
                        dict["frame"] = f.dict
                        // Midtpunktet, saa en agent kan klikke hvis press ikke virker.
                        dict["center"] = ["x": f.x + f.w / 2, "y": f.y + f.h / 2]
                    }
                    dict["pressable"] = canPress(el)
                    out.append(Match(el: el, dict: dict))
                }
            }
        }
        return out
    }

    /// Skriver en vaerdi direkte i et element - uden fokus, uden musen.
    ///
    /// ⛔ Kalderen SKAL have afvist sikre felter foerst. Denne funktion tjekker
    /// det ikke selv, fordi den ikke kender rollen; det goer main.swift, som
    /// ogsaa er der hvor afvisningen kan formuleres for et menneske.
    static func setValue(_ el: AXUIElement, _ text: String) -> Bool {
        AXUIElementSetAttributeValue(el, kAXValueAttribute as CFString, text as CFTypeRef) == .success
    }

    /// ⛔ MAALT 14/10 (Gustav: «den burde jo kunne alt uden at skulle laane skaermen»): en rullemenus
    ///    vaerdi kan hverken saettes eller traedes op/ned (AXValue ignoreres, AXIncrement findes ikke),
    ///    og lukket har den ingen punkter. Den eneste vej er menneskets: aabn den og vaelg punktet. Menuen
    ///    staar saa ~0,15 s paa skaermen. Derfor KUN naar mennesket ikke har rørt mus eller tastatur i
    ///    2 s (et tastetryk i det oejeblik ville ramme menuen), og menuen lukkes igen, hvis punktet ikke
    ///    findes. Svarer nil ved succes, ellers en fejlkode og en besked.
    /// R31 (Opus + Astra): svaret baerer menuens lukning som den faktisk gik - aldrig «lukket» uden bevis.
    struct RulleSvar { var kode: String?; var besked: String; var punkter: [String]; var ekstra: [String: Any] }

    static func vaelgIRullemenu(_ el: AXUIElement, pid: pid_t, _ punkt: String) -> RulleSvar {
        let altInput = CGEventType(rawValue: ~0)!
        let stille = { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: altInput) }
        let indgang = Date()
        let roIgen = stille()
        if roIgen < 2 {
            return RulleSvar(kode: "person-active", besked: "the person is using the keyboard or mouse right now, and choosing in a pop-up shows its menu for a moment - nothing was chosen. Call it again in a few seconds; if the person keeps working, ask them with computer_ask_user instead.", punkter: [], ekstra: ["idle_seconds": (roIgen * 10).rounded() / 10])
        }
        // R31 F7 (Opus): ventetiden paa system-wide er standarden for ALLE elementer i denne kortlivede
        // proces - sat paa programmet galdt den ingen af de elementer der faktisk blev spurgt.
        AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.5)
        let foer = Skaerm.menuer(pid)
        // Kun rullemenuens EGNE punkter (el -> AXMenu -> AXMenuItem), hele menuen: dubletter skal ses (R31 F3)
        // og et punkt i en undermenu vaelges ikke (F4). En lukket rullemenu har ingen punkter.
        let laesPunkter = { () -> [(t: String, e: AXUIElement)] in
            var ud: [(t: String, e: AXUIElement)] = []
            for m in children(el) where string(m, kAXRoleAttribute as String) == "AXMenu" {
                for p in children(m) where string(p, kAXRoleAttribute as String) == "AXMenuItem" {
                    if let t = string(p, kAXTitleAttribute as String), !t.isEmpty { ud.append((t, p)) }
                }
            }
            return ud
        }
        let menuEl = { children(el).first { string($0, kAXRoleAttribute as String) == "AXMenu" } }
        // Er menuen aaben? To vidner, og hvert taeller KUN naar det kan se (R33, Opus - maalt i simulering):
        // - AX: en aaben AppKit-rullemenu har punkter, en lukket ingen. Men en webknap kan vise sine punkter
        //   ogsaa lukket, og et fejlet opslag ligner «tomt». AX er derfor kun vidne, naar den LUKKEDE knap
        //   ingen punkter viste og den aabne viste dem, og et fejlet opslag er ukendt.
        // - Vinduelisten (kun paa skaermen): blind for en menu fra et vindue uden for skaermen, paa et andet
        //   skrivebord eller i et skjult program (maalt 14/10: proevemaalets menu @ -20002; 20 af 23 normale
        //   vinduer var ikke i listen). Den er kun vidne, naar knappens eget vindue staar i listen.
        // Lukket kun naar et gyldigt vidne siger det; ellers ukendt.
        let listeVidne: Bool = {
            guard let w = attr(el, kAXWindowAttribute as String), CFGetTypeID(w) == AXUIElementGetTypeID(),
                  let r = frame(w as! AXUIElement)?.cg,
                  let l = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] else { return false }
            return l.contains { v in
                guard (v[kCGWindowOwnerPID as String] as? Int32) == pid, let b = v[kCGWindowBounds as String] as? [String: Any],
                      let rr = CGRect(dictionaryRepresentation: b as CFDictionary) else { return false }
                return abs(rr.minX - r.minX) <= 1 && abs(rr.minY - r.minY) <= 1 && abs(rr.width - r.width) <= 1 && abs(rr.height - r.height) <= 1
            }
        }()
        // R34 (Opus): AX er vidne for «lukket» kun naar AX SELV har set menuen aaben (axSaa), og et fejlet
        // rolleopslag er ukendt - ikke «ikke en menu».
        var axSaa = false
        func rolle(_ e: AXUIElement) -> String?? {
            var r: CFTypeRef?
            if AXUIElementCopyAttributeValue(e, kAXRoleAttribute as CFString, &r) != .success { return String??.none }
            return .some(r as? String)
        }
        let aabenAX = { () -> Bool? in
            var v: CFTypeRef?
            let fejl = AXUIElementCopyAttributeValue(el, kAXChildrenAttribute as CFString, &v)
            if fejl == .noValue { return false }
            guard fejl == .success, let boern = v as? [AXUIElement] else { return nil }
            for m in boern {
                guard let rm = rolle(m) else { return nil }
                if rm != "AXMenu" { continue }
                var mv: CFTypeRef?
                let mf = AXUIElementCopyAttributeValue(m, kAXChildrenAttribute as CFString, &mv)
                if mf == .noValue { continue }
                guard mf == .success, let pk = mv as? [AXUIElement] else { return nil }
                for p in pk { guard let rp = rolle(p) else { return nil }; if rp == "AXMenuItem" { return true } }
            }
            return false
        }
        // Den LUKKEDE knap: viser den punkter (en webknap kan) eller fejler opslaget, er AX ikke vidne.
        let axFoerAaben = aabenAX()
        let aabenNu = { () -> Bool? in
            var ax: Bool? = nil
            if axFoerAaben == false {
                let a = aabenAX()
                if a == true { axSaa = true }
                ax = (a == true || axSaa) ? a : nil
            }
            if ax == true { return true }
            var liste: Bool? = nil
            if listeVidne, let foer, let nu = Skaerm.menuer(pid) { liste = !nu.subtracting(foer).isEmpty }
            if liste == true { return true }
            if ax == false || liste == false { return false }
            return nil
        }
        // R32 N1 (Opus): et travlt program kan aabne menuen EFTER at vi er gaaet. Svarer det langsomt
        // allerede nu, aabnes intet.
        let t0 = Date()
        _ = string(el, kAXRoleAttribute as String)
        if Date().timeIntervalSince(t0) > 0.2 {
            return RulleSvar(kode: "app-busy", besked: "that app is answering slowly right now, and a pop-up's menu could open after this call returned and stay on the person's screen - nothing was opened. Try again later, or ask the person with computer_ask_user.", punkter: [], ekstra: ["menu_opened": false])
        }
        // R34 (Opus): opslagene foer trykket tager tid (ved en webknap ~2 opslag pr. punkt) - kom der input
        // siden indgangen, aabnes intet.
        if stille() < Date().timeIntervalSince(indgang) {
            return RulleSvar(kode: "person-active", besked: "the person started using the keyboard or mouse just now - nothing was opened. Call it again in a few seconds; if the person keeps working, ask them with computer_ask_user instead.", punkter: [], ekstra: ["idle_seconds": (stille() * 10).rounded() / 10, "menu_opened": false])
        }
        let start = Date()
        DispatchQueue.global().async { _ = AXUIElementPerformAction(el, kAXPressAction as CFString) }
        var punkter: [(t: String, e: AXUIElement)] = []
        while punkter.isEmpty && Date().timeIntervalSince(start) < 0.6 {
            usleep(30_000)
            punkter = laesPunkter()
        }
        // R32: et langt punkt-liste-svar afkortes af serveren, og statusfelterne forsvandt (maalt ved 60-80
        // punkter). Hoejst 25 punkter i svaret; antallet staar i items_total.
        // R33 (Astra, maalt): 25 lange navne skubbede stadig statusfelterne ud - loftet er ogsaa 400 tegn.
        if axFoerAaben == false && !punkter.isEmpty { axSaa = true }
        var alle: [String] = [], tegn = 0
        for t in punkter.map(\.t) { if alle.count >= 25 || tegn + t.count > 400 { break }; alle.append(t); tegn += t.count }
        let traef = punkter.filter { $0.t == punkt }
        var kode: String? = nil, besked = ""
        var ekstraFoer: [String: Any] = [:]
        if punkter.isEmpty {
            // R32 N1: ingen punkter set = menuen er ikke set aaben. Aldrig «lukket» paa det grundlag.
            // R33 R3 (Opus): et nyt forsoeg ville blinke menuen igen - spoerg i stedet.
            kode = "menu-not-seen"; besked = "the pop-up's menu did not show its items within 0.6 s - nothing was chosen. Its items cannot be read here: do not retry, ask the person with computer_ask_user."
        } else if traef.isEmpty {
            kode = "no-such-item"; besked = "the pop-up has no item called '\(punkt)' - nothing was chosen."
        } else if traef.count > 1 {
            kode = "ambiguous"; besked = "the pop-up has \(traef.count) items called '\(punkt)' - nothing was chosen, because choosing one of them would be a guess. Ask the person with computer_ask_user."
        } else if let til = attr(traef[0].e, kAXEnabledAttribute as String) as? Bool, !til {
            kode = "disabled"; besked = "the item '\(punkt)' is greyed out in that pop-up - nothing was chosen."
        } else if stille() < Date().timeIntervalSince(start) {
            ekstraFoer["idle_seconds"] = (stille() * 10).rounded() / 10
            // R31 F6: kom der input, mens menuen stod, trykkes intet - det kunne vaere menneskets eget valg.
            // R32 N3: et nyt forsoeg ville blinke menuen igen, mens han arbejder - spoerg i stedet.
            kode = "person-active"; besked = "the person started using the keyboard or mouse while the menu was open - nothing was chosen. They are working now: ask them with computer_ask_user rather than trying again."
        } else {
            _ = AXUIElementPerformAction(traef[0].e, kAXPressAction as CFString)
        }
        // Lukningen. Efter et valg lukker menuen selv (med en kort udtoning): vent paa DET, foer noget
        // sendes - ellers kan Escape ramme programmets vindue i stedet for menuen (R31 F2). Er den
        // der stadig: AXCancel paa menuens eget element, og Escape kun hvis den STADIG staar.
        var ekstra: [String: Any] = ekstraFoer
        var lukketAf: String? = nil, ukendt = false
        // Set aaben? Punkterne er set, eller (ved menu-not-seen) menuen dukker op i de naeste 1,5 s.
        var setAaben = !punkter.isEmpty
        let ventLukket = { (sek: Double) -> Bool? in
            let t = Date()
            while Date().timeIntervalSince(t) < sek {
                guard let a = aabenNu() else { return nil }
                if !a { return true }
                usleep(40_000)
            }
            return false
        }
        if !setAaben {
            let t = Date()
            while Date().timeIntervalSince(t) < 1.5 {
                // R33 R2: ukendt = bliv ved med at kigge, ikke stop.
                guard let a = aabenNu() else { ukendt = true; usleep(50_000); continue }
                if a { setAaben = true; ukendt = false; break } else { ukendt = false }
                usleep(50_000)
            }
        }
        if !setAaben {
            ekstra["menu_opened"] = false
            if ukendt { ekstra["menu_check"] = "unknown" }
            ekstra["why"] = ukendt ? "whether the pop-up's menu opened could not be checked - it may be open on the person's screen"
                                   : "no menu from that pop-up was seen on the person's screen within 1.5 s"
            ekstra["value_now"] = string(el, kAXValueAttribute as String) ?? NSNull()
            return RulleSvar(kode: kode ?? "menu-not-seen", besked: besked + " " + (ekstra["why"] as? String ?? ""), punkter: alle, ekstra: ekstra)
        }
        ekstra["menu_opened"] = true; ekstra["took_screen"] = true
        switch ventLukket(kode == nil ? 0.6 : 0.05) {
        case .some(true): lukketAf = kode == nil ? "the choice" : "itself"
        case nil: ukendt = true
        case .some(false):
            if let m = menuEl() { _ = AXUIElementPerformAction(m, kAXCancelAction as CFString) }
            switch ventLukket(0.3) {
            case .some(true): lukketAf = "accessibility cancel"
            case nil: ukendt = true
            case .some(false):
                // R32 (Astra): et nyt opslag LIGE foer Escape - lukkede menuen i mellemtiden, sendes intet.
                var escSendt = false
                if aabenNu() == true {
                    for ned in [true, false] { Input.post(CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: ned), pid); usleep(20_000) }
                    escSendt = true
                }
                switch ventLukket(0.6) {
                // R33 (Astra): «Escape» kun hvis Escape faktisk blev sendt.
                case .some(true): lukketAf = escSendt ? "Escape" : "accessibility cancel"
                case nil: ukendt = true
                case .some(false): break
                }
            }
        }
        if let af = lukketAf {
            ekstra["menu_closed"] = true; ekstra["closed_by"] = af
            ekstra["why"] = "the pop-up's menu was on the person's screen for \(Int(Date().timeIntervalSince(start) * 1000)) ms and closed again (by \(af))."
        } else {
            ekstra["menu_closed"] = false
            if ukendt { ekstra["menu_check"] = "unknown" }
            ekstra["why"] = ukendt ? "whether the pop-up's menu closed again could not be checked - it may still be open on the person's screen"
                                   : "the pop-up's menu did not close again - it may still be open on the person's screen and hold their mouse and keyboard"
        }
        if stille() < Date().timeIntervalSince(start) { ekstra["input_during_menu"] = true }
        // R32 N4: hvad rullemenuen viser nu, paa ALLE svar efter aabningen - et klik fra mennesket kan have valgt.
        ekstra["value_now"] = string(el, kAXValueAttribute as String) ?? NSNull()
        if punkter.count > alle.count { ekstra["items_total"] = punkter.count }
        if let k = kode { return RulleSvar(kode: k, besked: besked + " " + (ekstra["why"] as? String ?? ""), punkter: alle, ekstra: ekstra) }
        // R33 (Astra): value_now laeses igen ved det verificerede svar - ikke en vaerdi fra foer ventetiden.
        for _ in 0..<10 { if string(el, kAXValueAttribute as String) == punkt { ekstra["value_now"] = punkt; return RulleSvar(kode: nil, besked: "", punkter: alle, ekstra: ekstra) }; usleep(50_000) }
        ekstra["value_now"] = string(el, kAXValueAttribute as String) ?? NSNull()
        return RulleSvar(kode: "set-ignored", besked: "'\(punkt)' was pressed in the menu, but the pop-up does not show it afterwards - read value_now for what it shows.", punkter: alle, ekstra: ekstra)
    }

    /// ⛔ MAALT 14/10 (WebKit, Safaris motor, i et program bagved): et webfelt svarer «success» paa
    ///    en ny vaerdi og aendrer intet - det tager kun imod vaerdien, naar det har fokus. Fokus i
    ///    SAMME felt (inde i programmet; intet kommer frem), vaerdien igen, og laes efter.
    ///    Kalderen har allerede afvist sikre felter; feltet her er det samme element.
    static func fokuserOgSaet(_ el: AXUIElement, _ text: String) -> Bool {
        var kan: DarwinBoolean = false
        guard AXUIElementIsAttributeSettable(el, kAXFocusedAttribute as CFString, &kan) == .success, kan.boolValue,
              AXUIElementSetAttributeValue(el, kAXFocusedAttribute as CFString, kCFBooleanTrue) == .success,
              setValue(el, text) else { return false }
        for _ in 0..<10 {
            if string(el, kAXValueAttribute as String) == text { return true }
            usleep(50_000)
        }
        return false
    }

    /// Skriv tekst ind ved markøren i det felt, ét bestemt program selv har fokus på,
    /// gennem tilgængeligheds-laget: ingen tastetryk, og programmet behøver ikke være forrest.
    ///
    /// ⛔ 27/9 (chat 88, P2): `type --app` sendte tastetryk til programmets egen kø og
    ///    meldte «skrevet». Et program der ikke er forrest, har ofte intet nøglevindue,
    ///    og så forsvinder tastetrykkene i stilhed (Finders søgefelt: 0 træf efter 20 s).
    ///
    /// Svarer nil, når feltet ikke tager imod den vej (kalderen sender så tastetryk som før),
    /// ellers om teksten kunne læses tilbage i feltet. Et sikkert felt tager aldrig denne vej.
    static func indsaetIFokus(pid: pid_t, _ text: String) -> (laestTilbage: Bool, rolle: String)? {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 2.0)
        var r: CFTypeRef?
        guard AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &r) == .success,
              let raw = r, CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        // swiftlint:disable:next force_cast
        let el = raw as! AXUIElement
        let rolle = string(el, kAXRoleAttribute as String) ?? ""
        // Runde 2 (Astra 2): ogsaa AX-vejen skriver kun naar feltet VIDES ikke at vaere sikkert.
        guard sikkerStatus(el) == false else { return nil }
        // ⛔ R4 (Astra, LAEST): computer_type --app skrev her FOER tastetryks-vagten - uden vault-porten.
        //    nil sender kaldet videre til tastetryksvejen, hvis vagt (fokusErSikkert) saa naegter.
        guard iVaultSide(el) == nil else { return nil }
        var kan: DarwinBoolean = false
        guard AXUIElementIsAttributeSettable(el, kAXSelectedTextAttribute as CFString, &kan) == .success,
              kan.boolValue else { return nil }
        let antal = { (s: String) in s.components(separatedBy: text).count - 1 }
        let foer = antal(string(el, kAXValueAttribute as String) ?? "")
        // R50 (Astra): sidste kontrol lige foer teksten saettes - efter opslagene ovenfor. Et stop her giver nil,
        // og tastetryksvejen ser stoppet foer foerste tegn (0 tegn, «screen-taken-back»).
        guard !Input.stopVenter else { return nil }
        guard AXUIElementSetAttributeValue(el, kAXSelectedTextAttribute as CFString, text as CFTypeRef) == .success else { return nil }
        for _ in 0..<20 {
            if antal(string(el, kAXValueAttribute as String) ?? "") > foer { return (true, rolle) }
            usleep(50_000)
        }
        return (false, rolle)
    }

    static func canPress(_ el: AXUIElement) -> Bool {
        var names: CFArray?
        guard AXUIElementCopyActionNames(el, &names) == .success,
              let list = names as? [String] else { return false }
        return list.contains(kAXPressAction as String)
    }

    /// Trykker elementet via dets egen handling i stedet for at simulere et klik
    /// paa en koordinat. Virker ogsaa naar vinduet ligger bag et andet, og
    /// efterlader ingen musebevaegelse hos brugeren.
    static func press(_ m: Match) -> Bool {
        AXUIElementPerformAction(m.el, kAXPressAction as CFString) == .success
    }
}

// MARK: - Kun det der faktisk er paa skaermen
//
// MAALT 18/9: et skaermbillede tog 2,5 sekunder, og 2,0 af dem var sloeringen.
// Den gik HVER koerende apps fulde traeer igennem - ogsaa de ni ud af ti der
// ikke havde et eneste vindue fremme.
//
// Det var ikke bare langsomt, det var ogsaa forkert. Et adgangskodefelt i et
// vindue paa en ANDEN Space kan ikke vaere paa billedet, men dets koordinater
// kan udmaerket ramme noget harmloest paa den Space der ER fremme - og saa
// malede vi en sort kasse hen over noget tilfaeldigt.
//
// Vinduesserveren ved praecis hvem der er fremme. Vi spoerger den foerst.
extension AX {
    /// Processer med mindst ét vindue paa skaermen lige nu.
    static func onScreenPIDs() -> Set<pid_t> {
        let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else {
            // Kan vi ikke spoerge, antager vi at alle er fremme. Hellere
            // langsom og fuldstaendig end hurtig og med huller i sloeringen.
            return []
        }
        var pids = Set<pid_t>()
        for w in list {
            if let p = w[kCGWindowOwnerPID as String] as? pid_t { pids.insert(p) }
        }
        return pids
    }

    /// Skaermens samlede omraade i punkter. Bruges til at kassere rektangler
    /// der ligger uden for billedet.
    static func screenBounds() -> CGRect {
        NSScreen.screens.reduce(CGRect.null) { $0.union($1.frame) }
    }

    /// Hele skaermfladen som en sloerings-rektangel - faldbagen naar scanningen
    /// ikke naaede igennem i tide. Hellere et sort billede end et der viser
    /// noget vi ikke naaede at kigge efter.
    ///
    /// ⛔ RETTET 24/9: foerste udgave byggede paa `NSScreen.frame` - Cocoa-rummet,
    ///    hvor y vender OPAD fra hovedskaermens bund. Alt andet her (AX-rammer,
    ///    optagelsens omraade) er CG-rummet, hvor y vender NEDAD fra toppen. Paa
    ///    Gustavs opsaetning ramte de hinanden ved et tilfaelde (skaermene er
    ///    bund-justeret). En skaerm placeret OVER hovedskaermen ville vaere
    ///    sprunget helt over. CGDisplayBounds svarer i det rigtige rum.
    static func heleSkaermen() -> Rect {
        var ids = [CGDirectDisplayID](repeating: 0, count: 32)
        var n: UInt32 = 0
        var u = CGRect.null
        if CGGetActiveDisplayList(32, &ids, &n) == .success {
            for i in 0..<Int(n) { u = u.union(CGDisplayBounds(ids[i])) }
        }
        if u.isNull { u = CGDisplayBounds(CGMainDisplayID()) }
        return Rect(x: Double(u.origin.x), y: Double(u.origin.y), w: Double(u.width), h: Double(u.height))
    }

    /// Et programs vinduer paa skaermen, som VINDUESSERVEREN ser dem - uden at
    /// spoerge programmet. Bruges naar programmet ikke svarer: saa ved vi ikke
    /// hvad der staar i vinduerne, men vi ved hvor de er. CG-rum, samme som optagelsen.
    static func cgRammer(pid: pid_t) -> [Rect] {
        let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return [] }
        return list.compactMap { w in
            guard (w[kCGWindowOwnerPID as String] as? pid_t) == pid,
                  let b = w[kCGWindowBounds as String] as? [String: Any],
                  let r = CGRect(dictionaryRepresentation: b as CFDictionary) else { return nil }
            return Rect(x: Double(r.origin.x), y: Double(r.origin.y), w: Double(r.width), h: Double(r.height))
        }
    }

    /// Hvilke programmers vinduer ligger over et punkt, forfra - til og med det
    /// foerste uigennemsigtige almindelige vindue, som et klik ikke kan falde
    /// igennem.
    ///
    /// ⛔ Fable, runde 2 (24/9): `at` spoerger tilgaengeligheds-laget hvem der
    ///    ejer punktet; klikket rammes af vindues-serveren. Et usynligt vindue
    ///    der lader klik falde igennem kan faa de to til at vaere uenige, og saa
    ///    vurderede porten ét program mens klikket landede i et andet. Nu faar
    ///    porten ALLE kandidater og vurderer den farligste. Programmer uden
    ///    bundle-id (vindues-serveren selv) springes over.
    static func programmerUnderPunkt(x: Double, y: Double) -> [String] {
        let opts: CGWindowListOption = [.optionOnScreenOnly, .excludeDesktopElements]
        guard let list = CGWindowListCopyWindowInfo(opts, kCGNullWindowID) as? [[String: Any]] else { return [] }
        var ud: [String] = []
        for w in list {
            guard let b = w[kCGWindowBounds as String] as? [String: Any],
                  let r = CGRect(dictionaryRepresentation: b as CFDictionary),
                  r.contains(CGPoint(x: x, y: y)),
                  let pid = w[kCGWindowOwnerPID as String] as? pid_t else { continue }
            if let bid = NSRunningApplication(processIdentifier: pid)?.bundleIdentifier, !ud.contains(bid) {
                ud.append(bid)
            }
            let alpha = (w[kCGWindowAlpha as String] as? Double) ?? 1
            let lag = (w[kCGWindowLayer as String] as? Int) ?? 0
            if lag == 0 && alpha >= 1 { break }
        }
        return ud
    }
}

// MARK: - Menulinjen
//
// ⛔ MAALT 19/9: dette var det stoerste hul mellem "hvad et menneske kan" og
//    "hvad agenten kan". En stor del af macOS har INGEN knap paa skaermen -
//    Arkiv > Eksportér, Rediger > Søg, Format > Skrifttype. Uden menuer kan en
//    agent se dem og ikke naa dem.
//
//    Og det er tilgaengeligheds-API, ikke pixels: ligesom `press` virker det paa
//    et program hvis vindue ligger BAG et andet, og det flytter ikke markoeren.
extension AX {

    /// Menulinjen for et program, fladet ud til stier: "Arkiv > Eksportér som…"
    ///
    /// Apples egen menu (den med aeblet) springes over: den hoerer til systemet,
    /// ikke til programmet, og den er ens overalt.
    static func menuPaths(bundleId: String, maxDepth: Int = 5) -> [[String: Any]] {
        guard let app = AX.app(bundleId: bundleId) else { return [] }
        AX.taendTrae(app.processIdentifier)
            let axApp = AXUIElementCreateApplication(app.processIdentifier)
        guard let bar = attr(axApp, "AXMenuBar") else { return [] }
        // swiftlint:disable:next force_cast
        let barEl = bar as! AXUIElement

        var ud: [[String: Any]] = []
        for (i, menu) in children(barEl).enumerated() {
            if i == 0 { continue }  // Apple-menuen
            let navn = string(menu, kAXTitleAttribute as String) ?? ""
            if navn.isEmpty { continue }
            saml(menu, sti: [navn], dybde: 0, maxDepth: maxDepth, ud: &ud)
        }
        return ud
    }

    private static func saml(_ el: AXUIElement, sti: [String], dybde: Int,
                             maxDepth: Int, ud: inout [[String: Any]]) {
        if dybde > maxDepth || ud.count > 800 { return }
        for barn in children(el) {
            let rolle = string(barn, kAXRoleAttribute as String) ?? ""
            if rolle == "AXMenu" {
                saml(barn, sti: sti, dybde: dybde + 1, maxDepth: maxDepth, ud: &ud)
                continue
            }
            let titel = string(barn, kAXTitleAttribute as String) ?? ""
            // En skillelinje har ingen titel. Den er ikke et punkt man kan vaelge.
            if titel.isEmpty { continue }
            let nySti = sti + [titel]
            let underMenuer = children(barn).filter {
                (string($0, kAXRoleAttribute as String) ?? "") == "AXMenu"
            }
            if underMenuer.isEmpty {
                var punkt: [String: Any] = [
                    "path": nySti.joined(separator: " > "),
                    "title": titel,
                    "enabled": (attr(barn, kAXEnabledAttribute as String) as? Bool) ?? true
                ]
                // Genvejen er det et menneske faktisk bruger. Den hoerer med, saa
                // agenten kan vaelge computer_key i stedet naar det er hurtigere.
                // ⛔ MAALT 22/9 i Finder: genvejen kom UDEN taster foran.
                //    «Toem papirkurv…» og «Toem papirkurv» stod begge som «\b»,
                //    «Nyt Findervindue» og «Ny mappe» begge som «N». En agent der
                //    tog genvejen til computer_key, kunne ikke skelne dem - og
                //    den ene sletter uden at spoerge. Nu i computer_key's eget
                //    format, med ALLE taster: «cmd+shift+backspace».
                if let cmd = string(barn, kAXMenuItemCmdCharAttribute as String), !cmd.isEmpty {
                    let maske = (attr(barn, kAXMenuItemCmdModifiersAttribute as String) as? Int) ?? 0
                    punkt["shortcut"] = AX.genvej(tegn: cmd, maske: maske)
                }
                ud.append(punkt)
            } else {
                for m in underMenuer {
                    saml(m, sti: nySti, dybde: dybde + 1, maxDepth: maxDepth, ud: &ud)
                }
            }
        }
    }

    /// Vaelg et menupunkt ved dets sti. Returnerer hvad der skete, saa kalderen
    /// kan sige det praecist videre.
    ///
    /// ⛔ Vi vaelger paa HELE stien, aldrig paa titlen alene. "Slet" findes i
    ///    flere menuer, og at ramme den forkerte er ikke en detalje.
    static func menuClick(bundleId: String, path: String) -> (ok: Bool, why: String) {
        guard let app = AX.app(bundleId: bundleId) else {
            return (false, "the app '\(bundleId)' is not running")
        }
        AX.taendTrae(app.processIdentifier)
            let axApp = AXUIElementCreateApplication(app.processIdentifier)
        guard let bar = attr(axApp, "AXMenuBar") else {
            return (false, "this app publishes no menu bar we can read")
        }
        // swiftlint:disable:next force_cast
        var nuvaerende = bar as! AXUIElement
        let led = path.components(separatedBy: ">").map {
            $0.trimmingCharacters(in: .whitespaces)
        }.filter { !$0.isEmpty }
        guard !led.isEmpty else { return (false, "tom sti") }

        for (i, oensket) in led.enumerated() {
            var fundet: AXUIElement?
            var kandidater = children(nuvaerende)
            // Under et menupunkt ligger selve menuen som et ekstra lag.
            if i > 0 {
                for k in kandidater where (string(k, kAXRoleAttribute as String) ?? "") == "AXMenu" {
                    kandidater = children(k); break
                }
            }
            for k in kandidater {
                if (string(k, kAXTitleAttribute as String) ?? "") == oensket { fundet = k; break }
            }
            guard let naeste = fundet else {
                return (false, "could not find '\(oensket)' in '\(path)' - run 'menus' to see what is there")
            }
            if i == led.count - 1 {
                if let enabled = attr(naeste, kAXEnabledAttribute as String) as? Bool, !enabled {
                    return (false, "'\(path)' is greyed out right now - the app does not allow it in this state")
                }
                let r = AXUIElementPerformAction(naeste, kAXPressAction as CFString)
                return (r == .success, r == .success ? "valgt" : "AXPress fejlede (\(r.rawValue))")
            }
            nuvaerende = naeste
        }
        return (false, "stien slap op")
    }
}

// MARK: - Vinduer
//
// ⛔ MAALT 19/9: dette manglede, og det kostede en hel dags maaling. Proeven
//    for sloeringen skulle lægge sin egen side paa en skaerm hvor intet dækkede
//    den. Uden et vaerktoej til det maatte jeg bede Chromes AppleScript, som
//    klemte vinduet tilbage paa hovedskaermen - og proeven kunne aldrig
//    gennemfoeres. Et menneske flytter et vindue uden at taenke over det.
extension AX {

    /// Svarede programmet ikke, da `findWindow` sidst spurgte? Saa er «intet vindue»
    /// ikke sandt - det er «ingen ved det». Kalderne siger det i stedet.
    static var vinduesOpslagSvaredeIkke = false

    /// ⛔ 24/9: her stod `windows(of: app)`, som goer ENHVER fejl til en tom liste.
    ///    Samme fejlklasse jeg rettede i `computer_windows` samme morgen - og ikke
    ///    foerte hertil. Under en fuld suite svarede et travlt program ikke, og
    ///    `computer_window` sagde «could not find that window» om et vindue der
    ///    fandtes (tjek 1c havde lige set det). Nu: proev igen kort, og svarer det
    ///    stadig ikke, sig DET.
    private static func findWindow(bundleId: String, title: String?, index: Int?) -> AXUIElement? {
        guard let app = AX.app(bundleId: bundleId) else { return nil }
        var opslag = windowsMed(of: app)
        for _ in 0..<3 where opslag.fejl != nil { usleep(300_000); opslag = windowsMed(of: app) }
        vinduesOpslagSvaredeIkke = opslag.fejl != nil
        let vinduer = opslag.vinduer
        if let t = title, !t.isEmpty {
            // ⛔ MAALT 25/9 under load 57: en titel der ikke kunne LAESES blev til
            //    "" - og vinduet blev meldt «could not find» selv om det fandtes.
            //    Travlhed er ikke fravaer. Kun .noValue/.attributeUnsupported
            //    betyder ingen titel; alt andet proeves igen og siges hoejt.
            for forsoeg in 0..<4 {
                var ulaeselig = false
                for w in vinduer {
                    var v: CFTypeRef?
                    let fejl = AXUIElementCopyAttributeValue(w, kAXTitleAttribute as CFString, &v)
                    if fejl == .success, let titel = v as? String {
                        if titel.contains(t) { return w }
                    } else if fejl != .noValue && fejl != .attributeUnsupported {
                        ulaeselig = true
                    }
                }
                if !ulaeselig { return nil }
                if forsoeg < 3 { usleep(300_000) } else { vinduesOpslagSvaredeIkke = true }
            }
            return nil
        }
        let i = index ?? 0
        return i >= 0 && i < vinduer.count ? vinduer[i] : nil
    }

    /// Flyt og/eller aendr et vindue. Koordinater er GLOBALE punkter, samme rum
    /// som computer_click - saa en negativ x er en skaerm til venstre.
    /// ⛔ MAALT 23/9-2026: ET HALVT UDFOERT KALD BLEV MELDT SOM EN REN FEJL.
    ///
    ///    Flyt-og-aendr-stoerrelse er TO skrivninger. Attrappens vindue er
    ///    `.borderless` og har ingen `AXSize`, saa flytningen lykkedes og
    ///    stoerrelsen fejlede med -25200. Svaret var «could not resize», og
    ///    revisionsloggen skrev:
    ///        {"tool":"computer_window","outcome":"error", ...}
    ///    Vinduet var paa det tidspunkt MAALT flyttet fra x=-20000 til x=-19000.
    ///
    ///    Produktets andet loefte er at revisionssporet er helt. En mutation
    ///    der skete, og en log der siger at intet skete, er praecis det loefte
    ///    brudt - og det er vaerre end en fejl, fordi ingen gaar og leder.
    ///
    ///    Derfor baerer svaret nu `gjort`: hvad der faktisk blev skrevet, ogsaa
    ///    naar resten fejlede. Kaldet er stadig en FEJL - den der bad om begge
    ///    dele fik kun den ene - men den er ikke laengere tavs.
    static func windowSet(bundleId: String, title: String?, index: Int?,
                          x: Int?, y: Int?, w: Int?, h: Int?) -> (ok: Bool, why: String, frame: Rect?, gjort: [String]) {
        var gjort: [String] = []
        guard let win = findWindow(bundleId: bundleId, title: title, index: index) else {
            return (false, vinduesOpslagSvaredeIkke
                ? "the app did not answer when asked for its windows - it may be busy. Nothing was changed; try again"
                : "could not find that window - run 'windows --app \(bundleId)' to see which ones exist", nil, gjort)
        }
        if x != nil || y != nil {
            // ⛔ ASTRA 23/9: her stod `nu?.x ?? 0`. Kunne vinduets nuvaerende
            //    ramme ikke laeses, GAETTEDE vi paa 0 for den koordinat der
            //    ikke var opgivet - og 0 er hovedskaermens hjoerne. Et kald med
            //    kun `y` kunne altsaa flytte et vindue fra et sted uden for
            //    skaermen og IND paa den. Produktets hele loefte er at det ikke
            //    roerer menneskets skaerm; et gaet der defaulter til midt i
            //    synsfeltet er det daarligst mulige gaet.
            //    Kan vi ikke laese rammen, ved vi ikke hvor vinduet er. Saa
            //    flytter vi det ikke.
            guard let nu = frame(win) else {
                return (false, "could not read the window's current position, so a partial move would have to guess - give both x and y, or try again", nil, gjort)
            }
            var p = CGPoint(x: CGFloat(x ?? Int(nu.x)), y: CGFloat(y ?? Int(nu.y)))
            if let v = AXValueCreate(.cgPoint, &p) {
                let r = AXUIElementSetAttributeValue(win, kAXPositionAttribute as CFString, v)
                if r != .success { return (false, "could not move the window (\(r.rawValue)) - some apps do not allow it", frame(win), gjort) }
                gjort.append("moved")
            }
        }
        if w != nil || h != nil {
            // Samme grund: en stoerrelse gaettet til 0 er et usynligt vindue.
            guard let nu = frame(win) else {
                return (false, "could not read the window's current size, so a partial resize would have to guess - give both width and height, or try again", frame(win), gjort)
            }
            var s = CGSize(width: CGFloat(w ?? Int(nu.w)), height: CGFloat(h ?? Int(nu.h)))
            if let v = AXValueCreate(.cgSize, &s) {
                let r = AXUIElementSetAttributeValue(win, kAXSizeAttribute as CFString, v)
                if r != .success { return (false, "could not resize the window (\(r.rawValue))", frame(win), gjort) }
                gjort.append("resized")
            }
        }
        return (true, "sat", frame(win), gjort)
    }

    /// Luk eller minimér. ⛔ At lukke kan tabe ugemt arbejde - derfor gaar den
    /// gennem porten hver gang, som et destruktivt menupunkt.
    static func windowButton(bundleId: String, title: String?, index: Int?,
                             which: String) -> (ok: Bool, why: String) {
        guard let win = findWindow(bundleId: bundleId, title: title, index: index) else {
            return (false, "could not find that window")
        }
        let attr = which == "close" ? kAXCloseButtonAttribute : kAXMinimizeButtonAttribute
        guard let knap = AX.attr(win, attr as String) else {
            return (false, "the window has no \(which) button")
        }
        // swiftlint:disable:next force_cast
        let r = AXUIElementPerformAction(knap as! AXUIElement, kAXPressAction as CFString)
        return (r == .success, r == .success ? which : "AXPress fejlede (\(r.rawValue))")
    }
}

// MARK: - Udklipsholderen
//
// ⛔ KUN INDSAET. Der er med vilje ingen "laes udklipsholderen" i dette produkt.
//    Et menneske kopierer sin adgangskode ud af 1Password; et enkelt
//    laese-kald ville levere den i klartekst til modellen, forbi HELE
//    sloeringen. Det er det farligste enkeltkald der kan bygges her, og det
//    fortjener sin egen runde foer det overhovedet skrives.
//
// ⛔ MEN DEN HER LAESER ALLIGEVEL - og det skal siges praecist, ikke skjules:
//    for at lægge menneskets eget indhold TILBAGE bagefter, skal det foerst
//    laeses. Den vaerdi forlader aldrig processen: den returneres ikke, den
//    logges ikke, og den findes kun i hukommelsen i de faa millisekunder
//    indsaettelsen tager. Alternativet var at efterlade vores tekst i
//    udklipsholderen, hvor mennesket saa selv finder den senere.
extension AX {

    /// Saettes af SIGUSR1 (runde 4, Astra 4): skaerm-laanet sluttede. Et paste der
    /// endnu ikke har trykket Cmd+V, stopper og laegger personens udklipsholder
    /// tilbage. Et der HAR trykket, bliver faerdigt - saa gendannelsen ikke tabes.
    /// Bloker SIGUSR1 i denne traad, saa et stop bliver liggende som VENTENDE i
    /// stedet for at draebe processen eller forsvinde.
    /// ⛔ FORUDSAETNING (efterkontrol 30/9, Astra maalte): ingen traad i paste-stien maa
    ///    have SIGUSR1 ublokeret. Nye traade arver blokeringen, og Dispatch-traade
    ///    blokerer den ogsaa - men en traad der OPHAEVER den, kan faa signalet i stedet,
    ///    og sigpending() her ser det saa ikke (35/200 i Astras forsoeg). Opret derfor
    ///    ikke en saadan traad foer Cmd+V - og kald denne FOER alt andet.
    static func blokerPasteStop() {
        var s = sigset_t(); sigemptyset(&s); sigaddset(&s, SIGUSR1)
        pthread_sigmask(SIG_BLOCK, &s, nil)
    }
    /// Er et stop modtaget? Synkront: laeser de ventende signaler, ingen callback.
    static var pasteStop: Bool {
        var s = sigset_t(); sigemptyset(&s)
        sigpending(&s)
        return sigismember(&s, SIGUSR1) == 1
    }

    /// Laeg tekst i udklipsholderen, tryk Cmd+V, og laeg det gamle tilbage.
    static func pasteText(_ text: String, restore: Bool) -> (ok: Bool, why: String, restored: Bool) {
        let pb = NSPasteboard.general

        // Gemmes KUN for at kunne laegges tilbage. Se noten ovenfor.
        var gammel: [NSPasteboardItem] = []
        if restore {
            for item in pb.pasteboardItems ?? [] {
                let kopi = NSPasteboardItem()
                for t in item.types {
                    if let d = item.data(forType: t) { kopi.setData(d, forType: t) }
                }
                gammel.append(kopi)
            }
        }

        if pasteStop { return (false, "stopped before anything changed: the screen loan ended", false) }
        pb.clearContents()
        guard pb.setString(text, forType: .string) else {
            return (false, "could not write to the clipboard", false)
        }

        // Cmd+V gennem den samme vej som computer_key.
        let src = CGEventSource(stateID: .combinedSessionState)
        let vKode: CGKeyCode = 9  // 'v' paa ethvert layout: det er en FYSISK tast
        guard let ned = CGEvent(keyboardEventSource: src, virtualKey: vKode, keyDown: true),
              let op  = CGEvent(keyboardEventSource: src, virtualKey: vKode, keyDown: false) else {
            return (false, "could not build the key event", false)
        }
        ned.flags = .maskCommand; op.flags = .maskCommand
        // Sidste stop-tjek, synkront, lige foer tastetrykket.
        if pasteStop {
            if restore { pb.clearContents(); if !gammel.isEmpty { pb.writeObjects(gammel) } }
            return (false, "stopped before pasting: the screen loan ended" + (restore ? ", and your own clipboard was put back" : ""), restore)
        }
        Input.post(ned)
        Input.post(op)

        guard restore else { return (true, "pasted", false) }

        // Programmet skal naa at laese udklipsholderen foer vi skifter den.
        // ⛔ MAALT: uden pausen fik modtageren af og til det GAMLE indhold
        //    tilbage, fordi vi havde naaet at gendanne foer Cmd+V blev laest.
        Thread.sleep(forTimeInterval: 0.35)
        pb.clearContents()
        if !gammel.isEmpty { pb.writeObjects(gammel) }
        return (true, "pasted, and your own clipboard was put back", true)
    }
}

// MARK: - Start og afslut programmer
//
// ⛔ MAALT 19/9: `activate` bruger NSRunningApplication.activate, som kun kan
//    hente et program der ALLEREDE koerer frem. Et menneske kan aabne et
//    lukket program; agenten kunne ikke.
//
// ⛔ Og de to handlinger er IKKE lige farlige. At starte et program kan intet
//    tabe. At afslutte det kan tabe ugemt arbejde - derfor gaar `quit` gennem
//    porten hver gang, og `launch` goer ikke.
extension AX {

    /// ⛔ `stille` (22/9): start programmet UDEN at hente det frem.
    ///
    ///    Foer i dag gjorde `launch` to ting paa én gang: startede programmet
    ///    OG aktiverede det. Derfor stod den paa listen over vaerktoejer der
    ///    tager skaermen - ikke fordi en start kraever det, men fordi koden
    ///    gjorde begge dele. `NSWorkspace.OpenConfiguration.activates = false`
    ///    starter det bagved, og `hide()` holder det ude af vejen.
    ///
    ///    Og «koerte allerede» maa saa heller ikke hente det frem: det ville
    ///    vaere `computer_activate`, som er et andet vaerktoej med en anden
    ///    port.
    /// Hvor ligger programmet paa disken? Én funktion, brugt af BAADE starten
    /// og `resolve-app`, saa porten vurderer det program der faktisk startes.
    static func programURL(_ hvad: String) -> URL? {
        if let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: hvad) { return u }
        // ⛔ Sikkerhedsgennemgangen runde 2 (24/9): navnet blev hængt paa
        //    /Applications/, saa «../../Users/x/Downloads/Y» fandt en vilkaarlig
        //    .app paa disken - og en hjemmelavet app kan paastaa hvilket
        //    bundle-id den vil, ogsaa et porten stoler paa. Et programnavn har
        //    aldrig en skraastreg; har det, er det en sti, og den slaas ikke op.
        if hvad.contains("/") || hvad.hasPrefix(".") { return nil }
        // Ogsaa et almindeligt navn skal virke: mennesket siger "Notes",
        // ikke "com.apple.Notes".
        let mapper = ["/Applications", "/System/Applications", NSHomeDirectory() + "/Applications"]
        for m in mapper {
            let k = URL(fileURLWithPath: m).appendingPathComponent(hvad + ".app")
            if FileManager.default.fileExists(atPath: k.path) { return k }
        }
        // ⛔ 9/10: «/Applications/\u{200E}WhatsApp.app» - et usynligt tegn i filnavnet.
        //    Samme regel som navnet paa et koerende program (Navne.swift), kun i de
        //    samme tre mapper, og kun naar praecis ét program passer.
        var fund: [URL] = []
        for m in mapper {
            for f in (try? FileManager.default.contentsOfDirectory(atPath: m)) ?? [] where f.hasSuffix(".app") {
                fund.append(URL(fileURLWithPath: m).appendingPathComponent(f))
            }
        }
        guard case .fundet(let i) = Navne.vaelg(fund.map { $0.deletingPathExtension().lastPathComponent }, hvad) else { return nil }
        return fund[i]
    }

    /// ⛔ FABLE 24/9: `computer_launch` af et LUKKET program blev afvist i
    ///    standardtilstanden. Serveren slog navnet op blandt KOERENDE
    ///    programmer, fandt intet, og porten kaldte det «ukendt maal» - som
    ///    ikke kan godkendes fra menulinjen. Vaerktoejet hvis eneste formaal er
    ///    at starte noget lukket, kunne altsaa ikke starte noget lukket.
    ///    Svaret her er det bundle-id som `launchApp` ville starte - samme
    ///    raekkefoelge, samme opslag - uden at starte noget.
    static func launchMaal(_ hvad: String) -> (bundleId: String?, koerer: Bool) {
        let o = appOpslag(hvad)
        if let k = o.app { return (k.bundleIdentifier, true) }
        // Tvetydigt, eller et bundet maal der ikke koerer mere: aldrig disken (R18).
        if o.tvetydig || kunPraecistId { return (nil, false) }
        guard let u = programURL(hvad) else { return (nil, false) }
        return (Bundle(url: u)?.bundleIdentifier, false)
    }

    /// Den proces `launchApp` sidst startede eller bad vise sig. ⛔ 27/9: listen
    /// over koerende programmer er ogsaa en gemt vaerdi i en hjaelper uden
    /// koersels-loekke - et nyss startet program stod ikke i den, og forgrunden
    /// blev derfor aldrig givet tilbage. Starten selv siger hvilken proces det er.
    nonisolated(unsafe) static var sidstStartetPid: pid_t?

    static func launchApp(_ hvad: String, stille: Bool = false) -> (ok: Bool, why: String, bundleId: String?) {
        // Samme opslag og samme raekkefoelge som launchMaal, saa porten vurderede det der startes.
        let opslag = appOpslag(hvad)
        if kunPraecistId && opslag.app == nil {
            return (false, "the app the gate judged is no longer running - nothing was started", nil)
        }
        if opslag.tvetydig {
            return (false, "more than one running app is called '\(hvad)' once invisible characters are ignored - name it by bundle id", nil)
        }
        // Allerede i gang? Saa er "start" bare "hent frem", og det siger vi.
        if let k = opslag.app {
            // ⛔ MAALT 27/9 paa Gustavs Mac: Aktivitetsovervaagning og Spotify koerte,
            //    men mennesket havde lukket vinduerne - og «left where it was» efterlod
            //    intet at naa. Et menneske klikker paa Dock-ikonet. Vi beder programmet
            //    om det samme («vis dig») uden at aktivere det; maalt paa attrappen:
            //    vinduet kom, programmet blev ikke aktivt, forreste program uaendret.
            //    Har det et vindue - eller svarer det ikke - roeres det ikke.
            sidstStartetPid = k.processIdentifier
            if stille {
                let v = windowsMed(of: k)
                guard v.fejl == nil, v.vinduer.isEmpty, let u = k.bundleURL else {
                    return (true, "was already running - left where it was", k.bundleIdentifier)
                }
                let cfg = NSWorkspace.OpenConfiguration()
                cfg.activates = false
                cfg.addsToRecentItems = false
                let sem = DispatchSemaphore(value: 0)
                NSWorkspace.shared.openApplication(at: u, configuration: cfg) { _, _ in sem.signal() }
                _ = sem.wait(timeout: .now() + 10)
                for _ in 0..<30 {
                    if !windowsMed(of: k).vinduer.isEmpty {
                        return (true, "was running without a window - asked it to open one, in the background", k.bundleIdentifier)
                    }
                    usleep(100_000)
                }
                return (true, "was running without a window - asked it to open one, but none appeared", k.bundleIdentifier)
            }
            k.activate(options: [])
            return (true, "koerte allerede - hentet frem i stedet", k.bundleIdentifier)
        }
        let ws = NSWorkspace.shared
        guard let u = programURL(hvad) else {
            return (false, "could not find '\(hvad)' - neither as a bundle id nor as an app name in /Applications", nil)
        }
        // ⛔ SAMME FEJL SOM `listDisplays` havde, og den ville have holdt CI roed
        //    alene: svaret laa i en almindelig `var` som en anden traad skrev i.
        //    Min egen Swift lod det passere; GitHubs runner kalder det en fejl.
        //    Et laast rum i stedet - og saa er der ingen forskel paa de to
        //    oversaettere.
        final class Svar: @unchecked Sendable {
            private let laas = NSLock()
            private var v: (Bool, String, String?) = (false, "start gav intet svar", nil)
            func set(_ ny: (Bool, String, String?)) { laas.lock(); v = ny; laas.unlock() }
            private var p: pid_t?
            func saetPid(_ ny: pid_t?) { laas.lock(); p = ny; laas.unlock() }
            var pid: pid_t? { laas.lock(); defer { laas.unlock() }; return p }
            var vaerdi: (Bool, String, String?) { laas.lock(); defer { laas.unlock() }; return v }
        }
        let sem = DispatchSemaphore(value: 0)
        let svar = Svar()
        let cfg = NSWorkspace.OpenConfiguration()
        cfg.activates = !stille
        cfg.addsToRecentItems = !stille
        ws.openApplication(at: u, configuration: cfg) { app, err in
            if let e = err { svar.set((false, "could not launch: \(e.localizedDescription)", nil)) }
            else {
                // ⛔ 27/9 (koersel 8): hide() lige efter starten brød kæden - programmet
                //    hentede sig selv frem, skjulningen sendte forgrunden videre til et
                //    TREDJE program (Kontakter), og giv-tilbage saa aldrig maalprogrammet.
                //    Skjulningen sker nu i `launch`, EFTER at forgrunden er givet tilbage.
                svar.saetPid(app?.processIdentifier)
                svar.set((true, stille ? "launched in the background" : "launched", app?.bundleIdentifier))
            }
            sem.signal()
        }
        _ = sem.wait(timeout: .now() + 25)
        sidstStartetPid = svar.pid
        return svar.vaerdi
    }

    /// ⛔ Afslutter PAENT (samme vej som Cmd+Q), saa programmet faar lov at
    ///    spoerge om ugemt arbejde. Vi draeber aldrig en proces: et menneske
    ///    der trykker Cmd+Q faar en dialog, og det skal agenten ogsaa udloese
    ///    frem for at omgaa.
    static func quitApp(_ hvad: String) -> (ok: Bool, why: String) {
        guard let k = AX.app(bundleId: hvad) else {
            return (false, "the app '\(hvad)' is not running")
        }
        let navn = k.localizedName ?? hvad
        return k.terminate()
            ? (true, "asked '\(navn)' to quit - it may still ask you about unsaved work")
            : (false, "'\(navn)' refused to quit")
    }
}

// MARK: - Skriveborde (Spaces)
//
// ⛔ macOS har INGEN offentlig API til at skifte Space. Den aerlige vej er den
//    samme som menneskets: systemets egen tastaturgenvej. Men den kan vaere
//    slaaet fra - MAALT paa Gustavs maskine 19/9: "flyt til Space til venstre"
//    var DEAKTIVERET, mens hoejre var slaaet til.
//
//    Et vaerktoej der bare sender tastetrykket, ville fejle TAVST paa hans
//    maskine. Saa det her laeser opsaetningen FOERST og naegter med en
//    begrundelse - og efterproever bagefter om skiftet faktisk skete, ved at
//    se om vinduerne paa skaermen aendrede sig.
extension AX {

    /// Er systemets genvej til at skifte Space slaaet til?
    /// 79 = til venstre, 81 = til hoejre (Apples egne id'er).
    static func spaceGenvejAktiv(_ hoejre: Bool) -> Bool? {
        guard let d = UserDefaults(suiteName: "com.apple.symbolichotkeys"),
              let alle = d.dictionary(forKey: "AppleSymbolicHotKeys") else { return nil }
        let id = hoejre ? "81" : "79"
        guard let post = alle[id] as? [String: Any] else { return nil }  // ikke rørt = standard = til
        return (post["enabled"] as? Bool) ?? ((post["enabled"] as? Int).map { $0 != 0 })
    }

    // ⛔ TREDJE UDGAVE, og de to foerste var forkerte paa hver sin maade:
    //
    //    1. Jeg taalte AX-vinduer. STOEJ: uden at skifte noget gik antallet
    //       10 -> 10 -> 9 -> 8 -> 10 over fire maalinger. AX lister ALLE et
    //       programs vinduer uanset hvilken Space de staar paa, saa saettet
    //       aendrer sig af sig selv. Den rapporterede "verified" om noget den
    //       ikke kunne se.
    //    2. Saa lyttede jeg efter NSWorkspace.activeSpaceDidChangeNotification.
    //       Den er aegte - den er tavs naar intet skifter, maalt - men den naar
    //       ikke en kortlivet kommandolinje-proces uden app-loekke. Resultatet
    //       var "kan ikke bekraefte" hver gang, ogsaa naar skiftet skete.
    //
    //    Det der VIRKER er CoreGraphics' egen liste over vinduer paa skaermen:
    //    den daekker kun den Space der er fremme. MAALT foer den blev brugt:
    //    31 vinduer, NUL forskel over fire maalinger med et sekund imellem.
    //    Denne gang maalte jeg instrumentet foer jeg byggede paa det.
    private static func paaDenneSpace() -> Set<Int> {
        guard let l = CGWindowListCopyWindowInfo(
                [.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
                as? [[String: Any]] else { return [] }
        return Set(l.compactMap { $0[kCGWindowNumber as String] as? Int })
    }

    static func skiftSpace(hoejre: Bool) -> (ok: Bool, why: String, aendret: Bool?) {
        // ⛔ nil betyder "no such entry", og det ER standard-tilstanden:
        //    macOS skriver kun i plisten naar nogen har aendret noget.
        if spaceGenvejAktiv(hoejre) == false {
            let retning = hoejre ? "right" : "left"
            return (false, "the system shortcut for moving one Space to the \(retning) is switched OFF on this Mac. "
                         + "Turn it on in System Settings > Keyboard > Keyboard Shortcuts > Mission Control, "
                         + "or switch desktop yourself. We do not send a key press that does nothing.", nil)
        }
        let foer = paaDenneSpace()
        let src = CGEventSource(stateID: .combinedSessionState)
        let pil: CGKeyCode = hoejre ? 124 : 123   // hoejre / venstre piletast
        guard let ned = CGEvent(keyboardEventSource: src, virtualKey: pil, keyDown: true),
              let op  = CGEvent(keyboardEventSource: src, virtualKey: pil, keyDown: false) else {
            return (false, "could not build the key event", nil)
        }
        ned.flags = .maskControl; op.flags = .maskControl
        Input.post(ned); Input.post(op)

        // Overgangen er animeret; uden pausen maaler vi den gamle Space.
        Thread.sleep(forTimeInterval: 1.2)
        let efter = paaDenneSpace()
        let skiftet = foer != efter
        return (true,
                skiftet
                ? "switched desktop - \(foer.subtracting(efter).count) windows went away, "
                  + "\(efter.subtracting(foer).count) appeared"
                : "the key press was sent, but the same windows are still on screen. "
                  + "There is probably no desktop in that direction. We are not claiming it worked.",
                skiftet)
    }
}

extension AX {
    /// Menupunktets genvej i computer_key's format. Masken er macOS' egen:
    /// 1 = shift, 2 = option, 4 = control, 8 = INGEN cmd (cmd er ellers med).
    static func genvej(tegn: String, maske: Int) -> String {
        var dele: [String] = []
        if maske & 4 != 0 { dele.append("ctrl") }
        if maske & 2 != 0 { dele.append("option") }
        if maske & 1 != 0 { dele.append("shift") }
        if maske & 8 == 0 { dele.append("cmd") }
        let navne: [UInt32: String] = [
            0x08: "backspace", 0x0D: "return", 0x09: "tab", 0x1B: "escape", 0x20: "space",
            0xF700: "up", 0xF701: "down", 0xF702: "left", 0xF703: "right",
        ]
        if let u = tegn.unicodeScalars.first, tegn.unicodeScalars.count == 1, let navn = navne[u.value] {
            dele.append(navn)
        } else {
            dele.append(tegn.lowercased())
        }
        return dele.joined(separator: "+")
    }
}
