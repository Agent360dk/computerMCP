import AppKit
import Foundation

/// Hvem skal haendelsen leveres til?
///
/// Uden `--app` gaar den i den globale HID-stroem: den flytter den rigtige
/// markoer og rammer det forreste program. Med `--app` lægges den i dét
/// programs egen koe, og mennesket maerker intet.
///
/// Findes et program ikke, er det en FEJL og ikke en stille tilbagefalden til
/// den globale stroem: et tastetryk der lander et andet sted end agenten bad
/// om, er praecis den slags der goer at man ikke kan lade den koere alene.
func modtager(_ args: Args) -> pid_t? {
    guard let navn = args.str("app") else { return nil }
    // Kun Navne-reglen (R16): en ekstra sammenligning her med Swifts egne regler
    // kunne levere til et program porten aldrig vurderede.
    guard let app = AX.app(bundleId: navn) else {
        Out.fail("'\(navn)' is not running, so there is no queue to deliver to",
                 code: "app-not-found")
    }
    return app.processIdentifier
}


let HELPER_VERSION = "0.4.1"

/// ⛔ 9/10 (F1 paa Gustavs Mac): `--app` blev sammenlignet med programnavne paa
///    tyve steder hver for sig (find, vinduer, skaermbilleder, sloering, levering).
///    «\u{200E}WhatsApp» passede ingen af dem, saa `find --app WhatsApp` fandt intet.
///    Nu oversaettes et navn ÉN gang, her, til det bundle-id Navne-reglen vaelger
///    blandt de koerende programmer - samme program som serverens port vurderede.
///    Koerer programmet ikke, eller passer flere, staar argumentet uroert.
guard let oversatArgv = Navne.oversaet(CommandLine.arguments, slaaOp: { AX.app(bundleId: $0).map { Navne.id(bundleId: $0.bundleIdentifier, pid: $0.processIdentifier) } },
                                      findesPraecist: { id in AX.allApps().contains { $0.bundleIdentifier == id } }) else {
    Out.fail("the app the gate judged is no longer running - nothing was done", code: "app-gone")
}
AX.kunPraecistId = oversatArgv.bundet
let args = Args(oversatArgv.argv)

// ⛔ FUNDET AF SIKKERHEDSREVIEWET 20/9. `contains` og `title` gik som
//    ARGUMENTER, og `ps` viser hele kommandolinjen for enhver proces med samme
//    bruger. MAALT: `--contains MIN-ADGANGSKODE-42` stod ordret i
//    procestabellen. Det er praecis den laekvej vi lukkede for den SKREVNE
//    tekst 18/9 - og vores egen revisionslog fingeraftrykker de samme to
//    felter, netop fordi de baerer hemmeligheder ("vent til feltet indeholder
//    <min adgangskode>"). Loggen behandlede dem som hemmelige; kaldet gjorde
//    ikke.
//
//    Med --match-stdin kommer de paa stdin som JSON i stedet. De gamle flag
//    virker stadig, saa et menneske kan koere hjaelperen i haanden - men
//    serveren bruger altid stdin.
struct Soegning {
    var title: String?
    var contains: String?
    /// `set-value` skal bruge BAADE en soegning og en tekst. De kan ikke hver
    /// laese stdin, saa de deler én blok.
    var text: String?
}

func laesSoegning(_ a: Args) -> Soegning {
    if a.flag("match-stdin") {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        if let t = String(data: data, encoding: .utf8),
           let d = try? JSONSerialization.jsonObject(with: Data(t.utf8)) as? [String: Any] {
            return Soegning(title: d["title"] as? String,
                            contains: d["contains"] as? String,
                            text: d["text"] as? String)
        }
        return Soegning(title: nil, contains: nil, text: nil)
    }
    return Soegning(title: a.str("title"), contains: a.str("contains"), text: nil)
}

func denySet(_ a: Args) -> Set<String> {
    guard let raw = a.str("deny") else { return [] }
    return Set(raw.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty })
}

/// Vælg ét træf. --index N er nummeret i den liste, find (og en tvetydig fejl) viste.
/// Uden --index: præcis ét træf, eller --first når kaldet må gætte (press).
func vaelgTraef(_ hits: [AX.Match], _ args: Args, maaGaette: Bool) -> AX.Match {
    switch valgEfterSoegning(antal: hits.count, stoppedeTidligt: AX.stoppedeTidligt, index: args.int("index"), maaGaette: maaGaette, first: args.flag("first")) {
    case .vaelg(let i):
        return hits[i]
    case .ufuldstaendig:
        // R7 (Astra): «stopped after N seconds» var forkert, naar grenen blev sprunget pga. en ulaeselig rolle - samme skel som find/inspect.
        let hvorfor = AX.tidSlut
            ? "the search stopped after \(Int(AX.tidsgraense)) seconds before it had seen the whole app"
            : "part of this browser's tree could not be read (a role lookup failed, or a page's address could not be read to rule out a password manager), so the search did not see the whole app"
        // Foer npm (kvittering 1105-162257): var en adgangskode-side ogsaa sprunget over, skal det siges her som ved not-found (A6) -
        //    ellers leder agenten videre i ring efter noget den aldrig maa naa.
        var ekstra: [String: Any] = ["matches": hits.map(\.dict), "count": hits.count, "stopped_early": true]
        let sprungne = Array(Set(AX.vaultSprunget)).sorted()
        if !sprungne.isEmpty { ekstra["skipped_password_pages"] = sprungne }
        let vaultTekst = sprungne.isEmpty ? "" : " \(sprungne.count) password manager page(s) were not searched either; an agent does not act there."
        Out.fail("\(hvorfor), so another matching element cannot be ruled out - nothing was done.\(vaultTekst) Narrow the search (role, subrole, title or a lower depth), or pick one with index from computer_find.",
                 code: "search-incomplete", extra: ekstra)
    case .udenforListen:
        Out.fail("there is no match number \(args.int("index") ?? -1); there are \(hits.count)", code: "not-found",
                 extra: ["matches": hits.map(\.dict), "count": hits.count])
    case .ingen:
        // R9 (Astra/Opus A6): var en adgangskode-side sprunget over, siges det - ellers leder agenten videre i ring.
        if !AX.vaultSprunget.isEmpty {
            Out.fail("nothing matched - \(Set(AX.vaultSprunget).count) password manager page(s) were not searched; like password manager apps, an agent does not act there. Ask the person with computer_ask_user.",
                     code: "not-found", extra: ["count": 0, "skipped_password_pages": Array(Set(AX.vaultSprunget)).sorted()])
        }
        Out.fail("nothing matched", code: "not-found", extra: ["count": 0])
    case .tvetydigOverskriver:
        Out.fail("found \(hits.count) matches, and this action overwrites text, so it does not guess - pick one with index (its number in matches) or narrow with subrole",
                 code: "ambiguous", extra: ["matches": hits.map(\.dict), "count": hits.count])
    case .tvetydig:
        Out.fail("found \(hits.count) matches - narrow the search, pick one with index, or pass --first",
                 code: "ambiguous", extra: ["matches": hits.map(\.dict), "count": hits.count])
    }
}

switch args.command {

case "version", "--version", "-v":
    // Evner, ikke kun et versionsnummer: «0.2.0» var ens for gammel og ny binaer,
    // og saa kunne en kalder ikke vide om `--plan` fandtes, foer den proevede -
    // og proeven tog et billede. Spoerg her, foer du kalder screenshot.
    Out.ok(["version": HELPER_VERSION,
            "capabilities": ["screenshot-plan", "screenshot-strict-flags", "capture-excludes-denied-apps",
                             "redaction-fails-closed", "resolve-app", "record",
                             // R2 (Opus N11): gammel og ny hjaelper svarede ens - nu kan en chat maale hvilken den koerer.
                             // Over 15 tegn MED VILJE: Swift gemmer kortere strenge i koden, ikke i strengtabellen,
                             // og saa kan claims-offline ikke se den i binaeren.
                             "chrome-page-redaction",
                             // R4/R5 (Opus N11/R4-12): vault-porten - saa en chat kan maale at den koerer med den.
                             "browser-password-pages"]])

case "permissions":
    Out.ok(Perms.report())

case "apps":
    // ⛔ `--all` tilfoejet 22/9, fundet af et e2e-forloeb gennem hele kaeden.
    //    Porten slog programmer op her - kun ALMINDELIGE programmer - mens
    //    leveringen (`modtager()`) faldt tilbage til ALLE. Et baggrunds- eller
    //    menulinje-program var derfor usynligt for porten og naaeligt for
    //    leveringen. Med fail-closed blev det «ukendt maal», og hver skrivning
    //    til det blev afvist. Suiterne saa det aldrig: de kalder hjaelperen
    //    direkte, uden om porten.
    //    `computer_apps` (vaerktoejet mennesket ser) bruger stadig den korte
    //    liste. Kun opslaget bag porten bruger den lange.
    let kilde = args.flag("all") ? AX.allApps() : AX.runningApps()
    let apps = kilde.map { a -> [String: Any] in
        [
            "name": a.localizedName ?? "",
            "bundleId": a.bundleIdentifier ?? "",
            "pid": a.processIdentifier,
            "active": a.isActive
        ]
    }
    Out.ok(["apps": apps, "count": apps.count])

case "windows":
    Perms.require(accessibility: true)
    var out: [[String: Any]] = []
    // ⛔ 23/9: spurgte man om ÉT program, sogte vi stadig kun i `.regular` -
    //    saa et menulinje-programs vinduer fandtes ikke. Spoerger man ved navn,
    //    leder vi i alt der koerer. UDEN `--app` er listen stadig de
    //    almindelige programmer: oversigten skal ikke pludselig remse hver
    //    baggrundshjaelpers vinduer op, naar ingen har spurgt om dem.
    let kilde = args.str("app") != nil ? AX.allApps() : AX.runningApps()
    var ulaeselige: [String] = []
    for a in kilde {
        if let scope = args.str("app"), !AX.passer(a, scope) { continue }   // navnet er oversat ved indgangen
        let svar = AX.windowsMed(of: a)
        // ⛔ 24/9: et program der ikke svarede, maa ikke se ud som et program
        //    uden vinduer. Se `windowsMed` for hvordan de to blev blandet.
        if svar.fejl != nil { ulaeselige.append(a.localizedName ?? a.bundleIdentifier ?? "?") }
        for w in svar.vinduer {
            var d: [String: Any] = ["app": a.localizedName ?? "", "bundleId": a.bundleIdentifier ?? ""]
            d["title"] = AX.string(w, kAXTitleAttribute as String) ?? ""
            if let f = AX.frame(w) { d["frame"] = f.dict }
            // Et ark tager alt input i programmet indtil nogen svarer. Det maa
            // ikke vaere noget man skal vide at man skal lede efter.
            if let ark = AX.arkPaa(w) { d["blocked_by_sheet"] = ark }
            out.append(d)
        }
    }
    // Spurgte nogen om ÉT program, og vi ikke kunne laese det, er et tomt svar
    // en usandhed. Sig det i stedet. Uden `--app` er det en oversigt, og saa
    // staar de ulaeselige ved siden af i stedet for at vaelte hele svaret.
    if let scope = args.str("app"), !ulaeselige.isEmpty {
        Out.fail("the accessibility layer did not answer for '\(scope)', so this is not an empty window list - it is an unknown one. Try again, or run 'permissions'.",
                 code: "windows-unreadable", extra: ["unreadable": ulaeselige])
    }
    var svarW: [String: Any] = ["windows": out, "count": out.count]
    if !ulaeselige.isEmpty {
        svarW["unreadable"] = ulaeselige
        svarW["note"] = "these apps did not answer, so their windows are unknown - not zero"
    }
    Out.ok(svarW)

case "activate":
    guard let bid = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    guard let a = AX.app(bundleId: bid) else { Out.fail("the app '\(bid)' is not running", code: "not-running") }
    a.activate(options: [])
    Out.ok(["activated": a.localizedName ?? bid])

case "secure-rects":
    Perms.require(accessibility: true)
    let rects = AX.secureRects(scopeBundleId: args.str("app"), extraDeny: denySet(args))
    // R2 5/11: HVORFOR et vindue blev svaertet helt - saa en proeve kan kraeve den rigtige grund, ikke bare et rektangel.
    Out.ok(["rects": rects.map(\.dict), "count": rects.count, "whole_window": AX.sloeringStoppede, "windows_scanned": AX.sloeringVinduer])

case "screenshot":
    // ⛔ 24/9: et ukendt flag paa DENNE kommando skal afvises, ikke ignoreres.
    //    Her kan et tavst droppet flag betyde at der tages et billede af noget
    //    der ikke skulle tages. Et fejlstavet `--plna` maa aldrig optage skaermen.
    let unknownFlags = args.ukendte(["out", "app", "no-redact", "deny", "max-width", "display", "display-id", "plan"])
    if !unknownFlags.isEmpty {
        Out.fail("unknown flag(s) for screenshot: \(unknownFlags.map { "--" + $0 }.joined(separator: ", ")) - refused rather than ignored, because an ignored flag here can mean a picture that should not have been taken",
                 code: "bad-args")
    }
    guard let out = args.str("out") else { Out.fail("--out is missing", code: "bad-args") }
    Capture.run(
        outPath: out,
        bundleId: args.str("app"),
        redact: !args.flag("no-redact"),
        extraDeny: denySet(args),
        maxWidth: args.int("max-width"),
        displayIndex: args.int("display"),
        displayId: args.int("display-id"),
        plan: args.flag("plan")
    )

case "space":
    guard let r = args.str("direction"), r == "left" || r == "right" else {
        Out.fail("--direction must be left or right", code: "bad-args")
    }
    Perms.require(accessibility: true)
    let sp = AX.skiftSpace(hoejre: r == "right")
    if !sp.ok { Out.fail(sp.why, code: "space-failed") }
    var svar: [String: Any] = ["direction": r, "result": sp.why]
    if let a = sp.aendret { svar["verified"] = a }
    Out.ok(svar)

case "record":
    // Skaermoptagelse til en fil (25/9). Strenge flag som `screenshot`: et flag
    // hjaelperen ikke kender, maa aldrig ignoreres i stilhed paa en optagelse.
    let extraRecFlags = args.ukendte(["out", "seconds", "deny", "display-id", "plan"])
    if !extraRecFlags.isEmpty { Out.fail("unknown flag(s): \(extraRecFlags.joined(separator: " "))", code: "bad-args") }
    guard let recOut = args.str("out"), !recOut.isEmpty else { Out.fail("--out is missing", code: "bad-args") }
    guard let recSek = args.int("seconds"), recSek >= 1, recSek <= 3600 else {
        Out.fail("--seconds must be between 1 and 3600", code: "bad-args")
    }
    // Et skaerm-id er et 32-bit tal. -1 fik `UInt32(-1)` til at stoppe hjaelperen
    // med et crash i stedet for en fejl (Fable 25/9).
    let recSkaerm = args.int("display-id")
    if let d = recSkaerm, d < 0 || d > Int(UInt32.max) {
        Out.fail("--display-id must be a display id from 'displays'", code: "bad-args")
    }
    Record.run(outPath: recOut, maxSeconds: recSek, extraDeny: denySet(args),
               displayId: recSkaerm, plan: args.flag("plan"))

case "resolve-app":
    // Starter INTET. Svarer med det bundle-id `launch` ville starte, saa
    // serveren kan spoerge porten om det rigtige program foer starten.
    guard let hvad = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    let extraFlags = args.ukendte(["app"])
    if !extraFlags.isEmpty { Out.fail("unknown flag(s): \(extraFlags.joined(separator: " "))", code: "bad-args") }
    let maal = AX.launchMaal(hvad)
    guard let bid = maal.bundleId else { Out.fail("could not find '\(hvad)'", code: "not-found") }
    var svarR: [String: Any] = ["app": hvad, "bundleId": bid, "running": maal.koerer]
    // Stien, saa en kalder kan se fx kvarantaene-maerket paa selve programmet (27/9).
    if let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bid) { svarR["path"] = u.path }
    Out.ok(svarR)

case "launch":
    guard let hvad = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    // --background starter programmet uden at hente det frem.
    let stille = args.flag("background")
    let foerL = Skaerm.stand()
    let l = AX.launchApp(hvad, stille: stille)
    if !l.ok { Out.fail(l.why, code: "launch-failed") }
    var ls: [String: Any] = ["app": hvad, "result": l.why]
    if let b = l.bundleId { ls["bundleId"] = b }
    // ⛔ MAALT 22/9: uden --background sagde feltet `took_screen: false`, fordi
    //    et program ikke naar at komme frem paa 300 ms. Maalingen var sand om
    //    oejeblikket og falsk om handlingen.
    //
    //    Vi beder SELV om aktiveringen, saa den skal ikke observeres - den skal
    //    erklaeres. Kun den stille vej fortjener en maaling, for der er det et
    //    aabent spoergsmaal om programmet selv hiver sig frem.
    if stille {
        // ⛔ MAALT 27/9 paa en fremmed Mac (koersel 5): seks af otte programmer
        //    startet med --background hentede sig selv frem - Skak, Safari,
        //    Kontakter, Lommeregner, Noter, Photo Booth. `hide()` naar foerst
        //    frem bagefter, og indtil da lander menneskets tastetryk i det nye
        //    program. Det kunne ikke ses foer, for maalingen var blind (se
        //    `Skaerm.forrestLige`). Nu gives forgrunden straks tilbage.
        let g = Skaerm.givTilbage(foer: foerL, tilPid: { AX.sidstStartetPid ?? AX.app(bundleId: l.bundleId ?? hvad)?.processIdentifier },
                                  ventMs: 4000)   // Kontakter kom frem efter 1,5 s (koersel 7)
        // 1/10: «observed» = et program der koerte i forvejen kom frem; det er ikke os, og
        // svaret skal sige det i stedet for skaermens raa skift (giv-tilbage case 4 paa CI).
        if (g["took_screen"] as? Bool) == true || g["observed"] != nil { for (k, v) in g { ls[k] = v } }
        else { for (k, v) in Skaerm.udfald(foer: foerL) { ls[k] = v } }
        // Skjul det NYE program foerst nu: forgrunden er givet tilbage, saa en
        // skjulning kan ikke laengere sende den videre til et tredje program.
        if l.why == "launched in the background", let p = AX.sidstStartetPid {
            NSRunningApplication(processIdentifier: p)?.hide()
        }
    } else {
        ls["took_screen"] = true
        ls["why"] = "launching without --background brings the app to the front. Pass --background to start it behind what the person is doing."
    }
    Out.ok(ls)

case "open-url":
    // Doeren: aabn en app's EGEN indgang bagfra (spotify:track:, whatsapp://chat)
    // uden at aktivere. Serveren bygger URL'en af en fast skabelon og validerer
    // hver parameter; helperen dobbelt-tjekker mod en HAARDKODET scheme-allowlist,
    // saa selv en fejl i serveren aldrig kan aabne file:/shortcuts:/osascript.
    guard let raw = args.str("url"), let url = URL(string: raw), let scheme = url.scheme?.lowercased() else {
        Out.fail("--url is missing or is not a valid URL", code: "bad-args")
    }
    // Kun de schemes et intent faktisk bygger (play_track -> spotify:, open_chat ->
    //  whatsapp://). 29/9 (Fable-review): 'claude' var på listen uden at noget intent
    //  byggede den - en død flade. Væk. Tilføj igen NÅR et intent bruger den.
    let tilladteSchemes: Set<String> = ["spotify", "whatsapp"]
    let schemeListe = tilladteSchemes.sorted().joined(separator: ", ")
    guard tilladteSchemes.contains(scheme) else {
        Out.fail("the scheme '\(scheme)' is not one of this door's app schemes (\(schemeListe))", code: "scheme-not-allowed")
    }
    let foerU = Skaerm.stand()
    let cfg = NSWorkspace.OpenConfiguration()
    cfg.activates = false
    let sem = DispatchSemaphore(value: 0)
    var aabenFejl: Error? = nil
    NSWorkspace.shared.open(url, configuration: cfg) { _, error in aabenFejl = error; sem.signal() }
    // ⛔ 29/9 (Astra, luknings-review): FOER stod `_ = sem.wait(...)` - resultatet
    //    blev smidt vaek, saa en TIMEOUT (callbacken kom aldrig) faldt igennem til
    //    Out.ok og rapporterede «aabnet» uden bekraeftelse. Nu er en timeout en fejl.
    if sem.wait(timeout: .now() + 10) == .timedOut {
        Out.fail("opening the \(scheme) door timed out with no response from the system", code: "open-timeout")
    }
    if let e = aabenFejl { Out.fail("opening the \(scheme) door failed: \(e.localizedDescription)", code: "open-failed") }
    var uu: [String: Any] = ["opened_scheme": scheme]
    // Kan hente sig selv frem trods activates:false - giv forgrunden straks tilbage.
    let gu = Skaerm.givTilbage(foer: foerU, tilPid: { NSWorkspace.shared.frontmostApplication?.processIdentifier }, ventMs: 4000)
    for (k, v) in gu { uu[k] = v }
    Out.ok(uu)

case "quit":
    guard let hvad = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    // ⛔ Den her maaling er ikke pynt. Et program med ugemt arbejde svarer paa
    //    «afslut» med et «vil du gemme?»-ark - og et program der rejser et ark,
    //    kan hive sig selv frem paa menneskets skaerm. Det er programmets valg,
    //    ikke vores, men det skal STAA i svaret og i loggen. Et loefte om at
    //    vi ikke tog skaermen, kan ikke gives paa et programs vegne.
    let foerQ = Skaerm.stand()
    let q = AX.quitApp(hvad)
    if !q.ok { Out.fail(q.why, code: "quit-failed", extra: Skaerm.udfald(foer: foerQ)) }
    usleep(400_000)
    var sq: [String: Any] = ["app": hvad, "result": q.why]
    for (k, v) in Skaerm.udfald(foer: foerQ) { sq[k] = v }
    Out.ok(sq)

case "paste":
    // ⛔ Efterkontrol runde 5 (Astra): en Dispatch-callback saetter flaget SENERE end
    //    signalet ankommer - et stop-tjek kunne overhale den (maalt 30/30). Nu BLOKERES
    //    SIGUSR1 som det allerfoerste: signalet bliver liggende som ventende, og foer
    //    Cmd+V spoerges `sigpending()` synkront. Intet vindue mellem modtaget og tjekket.
    //    Kommer signalet foer blokeringen, doer processen - foer noget er roert.
    AX.blokerPasteStop()
    // Teksten kommer paa stdin, ikke som argument - samme grund som `type`:
    // et argument staar i procestabellen, hvor enhver bruger paa maskinen
    // kan laese det med `ps`.
    Perms.require(accessibility: true)
    var ind = ""
    while let l = readLine(strippingNewline: false) { ind += l }
    if ind.isEmpty { Out.fail("no text on stdin", code: "bad-args") }
    // ⛔ R23 (Astra): indsaet havde intet feltvaern - samme regel som `type`. Cmd+V lander
    //    i det forreste programs fokus, saa det er DET felt der doemmes.
    switch skriveDom(fokusSikkert: AX.fokusErSikkert(pid: NSWorkspace.shared.frontmostApplication?.processIdentifier),
                     sikkerIndtastning: macosSikkerIndtastning()) {
    case .maa: break
    case .ukendtFokus:
        Out.fail("could not see where the keyboard focus is, so a password field cannot be ruled out; nothing was pasted. Use computer_find + computer_set_value, or ask the person.", code: "focus-unknown")
    case .sikkertFelt:
        Out.fail("the keyboard focus is in a password field - we do not paste into password fields; nothing was pasted. Ask the person to type it themselves with computer_ask_user.", code: "secure-field")
    }
    let r = AX.pasteText(ind, restore: !args.flag("no-restore"))
    if !r.ok { Out.fail(r.why, code: AX.pasteStop ? "screen-taken-back" : "paste-failed") }
    Out.ok(["pasted": true, "chars": ind.count, "restored": r.restored, "note": r.why])

case "window-set":
    guard let bid = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    Perms.require(accessibility: true)
    // ⛔ FABLE (23/9): «hverken window-set, window-button eller quit baerer
    //    took_screen» - og README:172 indroemmer det selv. Feltet er produktets
    //    maade at sige «jeg tog ikke skaermen» paa en maade man kan efterproeve
    //    pr. kald. Tre skrivende veje svarede slet ikke paa spoergsmaalet, og
    //    revisionsloggen kunne derfor ikke goere det op for dem.
    //    Samme maaling som `launch --background` bruger, og den er bevist.
    // ⛔ MAALT 23/9: uden et eneste geometri-flag svarede den
    //    {"did":[],"ok":true,"result":"sat"} - altsaa «gjort» om et no-op.
    //    Serveren afviser det nu ogsaa, men hjaelperen er et vaerktoej i sin
    //    egen ret, og den maa ikke sige at den gjorde noget den ikke gjorde.
    if args.int("x") == nil && args.int("y") == nil
       && args.int("width") == nil && args.int("height") == nil {
        Out.fail("nothing to change - give --x/--y to move, --width/--height to resize",
                 code: "bad-args")
    }
    let foerW = Skaerm.stand()
    let ws = AX.windowSet(bundleId: bid, title: args.str("title"), index: args.int("index"),
                          x: args.int("x"), y: args.int("y"), w: args.int("width"), h: args.int("height"))
    usleep(150_000)
    // ⛔ 23/9: her stod `Out.fail(ws.why, ...)` alene, og saa forsvandt baade
    //    rammen og det der FAKTISK blev skrevet. Et halvt udfoert kald skal
    //    baere sin halvdel med - ellers er revisionssporet ikke helt.
    var ramme: [String: Any]? = nil
    if let f = ws.frame { ramme = ["x": Int(f.x), "y": Int(f.y), "w": Int(f.w), "h": Int(f.h)] }
    if !ws.ok {
        var ekstra: [String: Any] = ["did": ws.gjort]
        if let r = ramme { ekstra["frame"] = r }
        // Ogsaa naar kaldet fejlede halvvejs: tog vi skaermen undervejs?
        for (k, v) in Skaerm.udfald(foer: foerW) { ekstra[k] = v }
        Out.fail(ws.why, code: "window-failed", extra: ekstra)
    }
    var svar: [String: Any] = ["app": bid, "result": ws.why, "did": ws.gjort]
    if let r = ramme { svar["frame"] = r }
    for (k, v) in Skaerm.udfald(foer: foerW) { svar[k] = v }
    Out.ok(svar)

case "window-button":
    guard let bid = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    guard let hvilken = args.str("button"), hvilken == "close" || hvilken == "minimize" else {
        Out.fail("--button must be close or minimize", code: "bad-args")
    }
    Perms.require(accessibility: true)
    let foerB = Skaerm.stand()
    let wb = AX.windowButton(bundleId: bid, title: args.str("title"), index: args.int("index"), which: hvilken)
    if !wb.ok { Out.fail(wb.why, code: "window-failed", extra: Skaerm.udfald(foer: foerB)) }
    usleep(150_000)
    var sb: [String: Any] = ["app": bid, "did": wb.why]
    for (k, v) in Skaerm.udfald(foer: foerB) { sb[k] = v }
    Out.ok(sb)

case "menus":
    guard let bid = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    Perms.require(accessibility: true)
    let punkter = AX.menuPaths(bundleId: bid, maxDepth: args.int("depth") ?? 5)
    if punkter.isEmpty {
        Out.fail("no menu bar read for '\(bid)' - is the app running, and is that the right bundle id?",
                 code: "no-menubar")
    }
    Out.ok(["items": punkter, "count": punkter.count, "app": bid])

case "menu-click":
    guard let bid = args.str("app") else { Out.fail("--app is missing", code: "bad-args") }
    guard let sti = args.str("path") else { Out.fail("--path is missing, e.g. \"File > Export\"", code: "bad-args") }
    Perms.require(accessibility: true)
    var r: (ok: Bool, why: String) = (false, "")
    // 2 s: Finder hentede sig selv frem efter mere end 0,8 s af «New Finder Window» (koersel 8).
    let menuMaal = Skaerm.handletOgGivetTilbage(tilPid: AX.app(bundleId: bid)?.processIdentifier ?? -1, ventMs: 2000) {
        r = AX.menuClick(bundleId: bid, path: sti)
    }
    if r.ok { Out.ok(["clicked": sti, "app": bid].merging(menuMaal) { a, _ in a }) }
    // ⛔ 28/9: App Store og Kontakter graaner menupunkter, naar de ikke er forrest,
    //    og svaret «the app does not allow it in this state» fik agenten til at give
    //    op med en forkert grund. Sig den rigtige grund og det naeste skridt.
    if r.why.contains("greyed out"), let mapp = AX.app(bundleId: bid), Skaerm.stand().forrestPid != mapp.processIdentifier {
        let navn = mapp.localizedName ?? bid
        Out.fail("'\(sti)' is greyed out because \(navn) is not the front app - some apps (App Store, Contacts) switch their menus off until they are. That cannot be done without taking the person's screen: ask them to bring \(navn) forward, then call again.",
                 code: "menu-needs-front", extra: menuMaal)
    }
    Out.fail(r.why, code: "menu-failed", extra: menuMaal)

case "displays":
    Capture.listDisplays()

case "redact":
    guard let inp = args.str("in"), let outp = args.str("out") else {
        Out.fail("--in and --out are missing", code: "bad-args")
    }
    guard let raw = args.str("rects") else { Out.fail("--rects is missing (x,y,w,h;x,y,w,h)", code: "bad-args") }
    let parsed: [Rect] = raw.split(separator: ";").compactMap { part in
        let n = part.split(separator: ",").compactMap { Double($0.trimmingCharacters(in: .whitespaces)) }
        guard n.count == 4 else { return nil }
        return Rect(x: n[0], y: n[1], w: n[2], h: n[3])
    }
    guard !parsed.isEmpty else { Out.fail("could not parse --rects", code: "bad-args") }
    Capture.redactFile(inPath: inp, outPath: outp, rects: parsed,
                       scale: args.dbl("scale") ?? 1.0,
                       origin: CGPoint(x: args.dbl("origin-x") ?? 0, y: args.dbl("origin-y") ?? 0))

case "inspect":
    Perms.require(accessibility: true)
    let nodes = AX.inspect(
        bundleId: args.str("app"),
        maxDepth: args.int("depth") ?? 12,
        maxNodes: args.int("limit") ?? 400,
        ekstraDeny: denySet(args)
    )
    var svar: [String: Any] = ["nodes": nodes, "count": nodes.count]
    if AX.langsommeOpslag > 0 {
        svar["slow_lookups"] = AX.langsommeOpslag
        svar["note"] = "\(AX.langsommeOpslag) lookups in this app timed out after 2 seconds each, so part of the tree is MISSING from this answer - the app is answering slowly, it is not empty. Finder does this with a large desktop. Ask again, or narrow it with find."
    }
    if AX.stoppedeTidligt {
        svar["stopped_early"] = true
        svar["note"] = AX.tidSlut
            ? "The walk stopped after \(Int(AX.tidsgraense)) seconds - this app answers slowly, so this is PART of the tree, not all of it. Narrow it with find, or a lower depth."
            : "Part of this browser's tree could not be read (a role lookup failed, or a page's address could not be read to rule out a password manager), so it was left out; this is PART of the tree, not all of it."
    }
    // R2 (Opus N7): inspect havde intet signal for en Chrome-side der stadig bygges - samme som find.
    if AX.chromeTaendtNu || AX.chromeSideUlaeselig(scope: args.str("app")) {
        svar["tree_building"] = true
        svar["note"] = [svar["note"] as? String, AX.chromeByggerNote].compactMap { $0 }.joined(separator: " ")
    }
    Out.ok(svar)

case "find":
    let _soeg = laesSoegning(args)
    Perms.require(accessibility: true)
    let hits = AX.find(
        bundleId: args.str("app"),
        role: args.str("role"),
        title: _soeg.title,
        contains: _soeg.contains,
        subrole: args.str("subrole"),
        maxDepth: args.int("depth") ?? 24,
        limit: args.int("limit") ?? 25,
        ekstraDeny: denySet(args)
    )
    var fundSvar: [String: Any] = ["matches": hits.map(\.dict), "count": hits.count]
    // Vault-porten (5/11): sig AT en adgangskode-side blev sprunget over, saa et tomt svar ikke laeses som «findes ikke».
    if !AX.vaultSprunget.isEmpty {
        fundSvar["skipped_password_pages"] = Array(Set(AX.vaultSprunget)).sorted()
        fundSvar["note"] = "Password manager pages were not searched (\(Set(AX.vaultSprunget).count)) - like password manager apps, their content is never returned."
    }
    // ⛔ R23 (Astra): et tidsudloeb lignede et tomt program ({count: 0}). Nu siges det.
    if AX.stoppedeTidligt {
        fundSvar["stopped_early"] = true
        fundSvar["note"] = [fundSvar["note"] as? String, AX.tidSlut
            ? "The search stopped after \(Int(AX.tidsgraense)) seconds - this app answers slowly, so these are the matches in PART of it, not all. Narrow it with role, subrole, title or a lower depth."
            : "Part of this browser's tree could not be read (a role lookup failed, or a page's address could not be read to rule out a password manager) and was left out, so these are not all matches; a write will not pick one on its own."].compactMap { $0 }.joined(separator: " ")
    }
    // ⛔ MAALT 4/11: kaldet der taendte Chromes web-trae, saa 0 - traeet kom 3-15 s senere.
    if hits.isEmpty && (AX.chromeTaendtNu || AX.chromeSideUlaeselig(scope: args.str("app"))) {
        fundSvar["tree_building"] = true
        // R2 (Opus N6): noten overskrev stopped_early-noten, mens flaget blev staaende. Begge siges nu.
        fundSvar["note"] = [fundSvar["note"] as? String, AX.chromeByggerNote].compactMap { $0 }.joined(separator: " ")
    }
    Out.ok(fundSvar)

case "set-value":
    // Et flag hjaelperen ikke kender, maa ikke ignoreres i stilhed: --subrole blev
    // tidligere slugt, og kaldet ramte et andet felt end det, agenten bad om (27/9).
    let unknownSetValueFlags = args.ukendte(Set(["match-stdin", "app", "role", "subrole", "title", "contains", "first", "index", "depth", "text", "stdin"]))
    if !unknownSetValueFlags.isEmpty { Out.fail("unknown flag(s): \(unknownSetValueFlags.joined(separator: " "))", code: "bad-args") }
    let _soeg = laesSoegning(args)
    // Skriv i et felt der ligger BAG et andet vindue, uden at flytte musen.
    //
    // ⛔ SPAERREN ER HELE POINTEN. Et sikkert felt afvises, hver gang, uanset
    // hvad der bliver bedt om. Uden den har vi bygget en tavs vej til at
    // skrive i en adgangskodeboks - og det er praecis det produktets foerste
    // loefte siger ikke kan lade sig goere.
    //
    // Teksten kommer paa stdin, aldrig som argument: `ps` viser hele
    // kommandolinjen for enhver proces med samme bruger.
    Perms.require(accessibility: true)
    let sv: String
    if let fraBlok = _soeg.text {
        sv = fraBlok
    } else if args.flag("stdin") {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        guard let t = String(data: data, encoding: .utf8) else {
            Out.fail("could not read the text from stdin", code: "bad-args")
        }
        sv = t
    } else if let t = args.str("text") {
        sv = t
    } else {
        Out.fail("--text or --stdin is missing", code: "bad-args")
    }

    // Enten et navngivet element, eller det der har fokus.
    var target: (el: AXUIElement, dict: [String: Any])?
    var fokusVej = false
    if args.str("app") != nil || args.str("role") != nil || args.str("subrole") != nil || _soeg.title != nil || _soeg.contains != nil {
        let hits = AX.find(bundleId: args.str("app"), role: args.str("role"),
                           title: _soeg.title, contains: _soeg.contains, subrole: args.str("subrole"),
                           maxDepth: args.int("depth") ?? 24, limit: 25)
        // ⛔ 27/9 (chat 88): Finders søgefelt har intet navn, så den eneste vej var
        //    --first, og det første tekstfelt var et FILNAVN. set_value overskriver
        //    tekst; den gætter derfor aldrig. Flere træf kræver --index eller --subrole.
        let valgt = vaelgTraef(hits, args, maaGaette: false)
        target = (valgt.el, valgt.dict)
    } else {
        guard let f = AX.focused() else {
            Out.fail("no element has keyboard focus, and none was named",
                     code: "no-target")
        }
        target = f
        fokusVej = true
    }
    guard let t = target else { Out.fail("intet maal", code: "no-target") }

    let role = (t.dict["role"] as? String) ?? ""
    // R24 (Astra): paa FOKUS-vejen kan macOS' adgangskodesignal se et felt AX ikke kan.
    // Vault-porten (5/11): paa fokus-vejen kan feltet ligge i en adgangskode-side; find springer dem over, fokus goer ikke.
    // R9 (Opus R5-O6): fokus i en adgangskode-side - eller en side der ikke kunne afgoeres - er ikke «a secure field».
    //    Svaret siger hvad det er; koden er den samme, saa serverens behandling er uaendret.
    if fokusVej, let g = AX.iVaultSide(t.el) {
        Out.fail("the keyboard focus is inside \(g) - like a password manager app, an agent never writes there. Ask the person to type it themselves with computer_ask_user.",
                 code: "secure-field", extra: ["element": t.dict])
    }
    if AX.isSecure(t.el, role: role)
        || (fokusVej && skriveDom(fokusSikkert: false, sikkerIndtastning: macosSikkerIndtastning()) == .sikkertFelt) {
        Out.fail("this is a secure field - we do not write into password fields. Ask the person to type it themselves with computer_ask_user.",
                 code: "secure-field", extra: ["element": t.dict])
    }
    // 14/10: en rullemenu vaelges som et menneske goer - aabnes et oejeblik, punktet trykkes (AX.vaelgIRullemenu).
    if role == "AXPopUpButton" {
        var rulPid: pid_t = 0
        AXUIElementGetPid(t.el, &rulPid)
        let rs = AX.vaelgIRullemenu(t.el, pid: rulPid, sv)
        if let k = rs.kode {
            Out.fail(rs.besked, code: k, extra: (["element": t.dict, "items": rs.punkter] as [String: Any]).merging(rs.ekstra) { a, _ in a })
        }
        Out.ok((["set": true, "verified": true, "length": sv.count, "element": t.dict, "chosen_in_popup": true] as [String: Any]).merging(rs.ekstra) { a, _ in a })
    }
    guard AX.setValue(t.el, sv) else {
        Out.fail("the element did not accept a value", code: "set-failed", extra: ["element": t.dict])
    }
    // ⛔ FUNDET 22/9: macOS svarer «success» paa at saette en vaerdi paa et
    //    element der IKKE kan skrives - og aendrer intet. Maalt paa en
    //    rullemenu: AXValue skrivbar=false, kaldet svarede success, vaerdien
    //    stod uaendret. Vi returnerede `set: true` paa den oplysning.
    //
    //    Produktets andet loefte er «It does not pretend». Saa vi laeser
    //    efter. Et element der svarer ja og ikke flytter sig, er et nej.
    usleep(80_000)
    var efter = AX.string(t.el, kAXValueAttribute as String)
    // 14/10: et webfelt (WebKit) tager kun imod vaerdien med fokus - se AX.fokuserOgSaet.
    if let e = efter, e != sv, AX.fokuserOgSaet(t.el, sv) {
        efter = AX.string(t.el, kAXValueAttribute as String)
    }
    if let e = efter, e != sv {
        Out.fail("the element said yes and did not change - it now reads '\(e.prefix(60))'. Some controls (pop-up menus, read-only fields) accept the call and ignore it.",
                 code: "set-ignored", extra: ["element": t.dict])
    }
    // Kan vi slet ikke laese den tilbage, siger vi det i stedet for at paastaa.
    Out.ok(["set": true, "verified": efter != nil, "length": sv.count, "element": t.dict])

case "at":
    // ⛔ HVEM ER UNDER DET PUNKT? Tilfoejet 23/9 efter Fables fund: vagten mod
    //    at roere vores egen kontrolflade saa paa `--app` eller det FORRESTE
    //    program. Et koordinatklik navngiver intet program, og et statusikon
    //    er aldrig forrest - saa et klik paa ikonets egen menu gik udenom.
    //    macOS kan svare paa hvem der ejer et punkt; det er det svar porten
    //    skal bruge, ikke et gaet.
    Perms.require(accessibility: true)
    // --pointer: hvor markoeren staar NU. Et rul uden program lander under
    // markoeren, saa det er dens ejer porten skal vurdere (sikkerhedsgennemgangen
    // runde 2, 24/9). Et rent opslag - markoeren flyttes ikke.
    let vedMarkoer = args.flag("pointer")
    let markoer = vedMarkoer ? CGEvent(source: nil)?.location : nil
    guard let x = markoer.map({ Double($0.x) }) ?? args.dbl("x"),
          let y = markoer.map({ Double($0.y) }) ?? args.dbl("y") else {
        Out.fail("--x and --y (or --pointer) are required", code: "bad-args")
    }
    var el: AXUIElement?
    // ⛔ R27 (MAALT): opslaget paa hele systemet svarer det OEVERSTE vindue paa punktet.
    //    Med `--app` slaas punktet op I maalprogrammet - det element et klik til programmets
    //    koe faktisk rammer, ogsaa naar programmet ligger bag et andet.
    let appPid = modtager(args)
    var vinduesNr: Int? = nil
    if let pid = appPid {
        vinduesNr = Input.vindueVedPunkt(pid: pid, x: x, y: y)
        if vinduesNr == nil {
            Out.ok(["found": false, "under": [] as [String], "why": "the point is not inside any window of that app"])
        }
    }
    let sys = appPid.map { AXUIElementCreateApplication($0) } ?? AXUIElementCreateSystemWide()
    AXUIElementSetMessagingTimeout(sys, 2.0)
    var fejl = AXUIElementCopyElementAtPosition(sys, Float(x), Float(y), &el)
    // Reserve med `--app`: macOS' hit-test svarer ikke for et vindue uden for skaermen
    // (maalt: -25208). Saa gaar vi programmets egne elementer igennem og tager det
    // MINDSTE element, hvis ramme daekker punktet - det et klik ville ramme.
    let vinduesRamme = vinduesNr.flatMap { Input.vindueRamme($0) }
    if appPid != nil && vinduesRamme == nil {
        Out.ok(["found": false, "under": [] as [String], "why": "the window at that point could not be read, so what is under the point is unknown"])
    }
    if let pid = appPid, let ramme = vinduesRamme, fejl != .success || el == nil {
        if let m = AX.mindsteVedPunkt(pid: pid, x: x, y: y, vindue: ramme) {
            el = m; fejl = .success
        } else {
            Out.ok(["found": false, "under": [] as [String],
                    "why": "what is under that point is ambiguous or could not be read in time (more than one element covers it, or the search ran out), so it is not guessed"])
        }
    }
    // R28 (Astra): ogsaa macOS' eget svar skal vaere fra programmet og fra det vindue, klikket leveres til.
    if let pid = appPid, let ramme = vinduesRamme, !AX.tilhoerer(el!, pid: pid, vindue: ramme) {
        Out.ok(["found": false, "under": [] as [String],
                "why": "the element at that point is not in the window the click would go to, so it is not judged"])
    }
    let under = AX.programmerUnderPunkt(x: x, y: y)
    if fejl != .success || el == nil {
        Out.ok(["found": false, "under": under,
                "why": "the accessibility layer did not say who owns that point (error \(fejl.rawValue))"])
    }
    var pid: pid_t = 0
    AXUIElementGetPid(el!, &pid)
    let app = NSRunningApplication(processIdentifier: pid)
    // ⛔ R4 (Astra): punktet kunne laese en adgangskode-sides elementer et for et (titel, beskrivelse, vindue).
    //    Ligger punktet i en adgangskode-side, siges kun DET - og serveren afviser klikket som ved et adgangskode-program.
    if let g = AX.iVaultSide(el!) {
        Out.ok(["found": true, "pid": Int(pid), "app": app?.localizedName ?? "", "bundleId": app?.bundleIdentifier ?? "",
                // R5 (Opus R5-O9): tom rolle - en AELDRE server kender ikke password_page og ville doemme klikket
                // paa rollen; uden rolle og navn fejler den lukket (spoerger) i stedet for at klikke.
                "role": "", "title": "", "description": "", "window": "",
                "frame": AX.frame(el!)?.dict ?? [:], "window_number": vinduesNr as Any, "under": under,
                "password_page": true, "note": "The point is inside \(g); nothing from it is returned."])
    }
    Out.ok([
        "found": true,
        "pid": Int(pid),
        "app": app?.localizedName ?? "",
        "bundleId": app?.bundleIdentifier ?? "",
        "role": AX.string(el!, kAXRoleAttribute as String) ?? "",
        // Navnet paa det der ligger under punktet - sende-porten skal kunne se
        // at et klik rammer en send-knap (29/9).
        "title": AX.string(el!, kAXTitleAttribute as String) ?? "",
        "description": AX.string(el!, kAXDescriptionAttribute as String) ?? "",
        "window": AX.vinduesTitel(el!) ?? "",
        "frame": AX.frame(el!)?.dict ?? [:],
        "window_number": vinduesNr as Any,
        "under": under,
        "control": AX.knapForfader(el!) as Any   // foer npm (B7): den trykbare forfader til en tekst i en knap, ellers null
    ])

case "vault-url":
    // R4/R5 (Opus R4-9, Astra): adresse-reglen som ren funktion - saa listerne kan proeves uden Chrome
    // (test/vault-adresse.mjs). Et rent opslag: ingen tilgaengelighed, intet netvaerk.
    guard let u = args.str("url") else { Out.fail("--url is missing", code: "bad-args") }
    Out.ok(["url": u, "password_page": AX.erVaultAdresse(u)])

case "idle":
    // Hvor laenge siden der sidst kom tastatur- eller museinput? Skaerm-laanet
    // (29/9) pauser, naar mennesket selv bruger maskinen. Serveren sammenligner
    // med sin EGEN sidste handling, saa vores egne tastetryk ikke taeller.
    // Rent opslag.
    let typer: [CGEventType] = [.keyDown, .flagsChanged, .leftMouseDown, .rightMouseDown, .otherMouseDown, .mouseMoved, .scrollWheel]
    let idle = typer.map { CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) }.min() ?? 9999
    Out.ok(["idle": idle])

case "samtale":
    // ⛔ SENDE-PORTEN (29/9, dommen 28/9 D4): hvem gaar en besked til, og hvad
    //    staar der? Laeses af SERVEREN fra skaermen - aldrig af modellen - saa
    //    mennesket godkender det der faktisk sendes, ikke det agenten paastaar.
    //    Rent opslag: intet flyttes, intet trykkes, et kodeordsfelt laeses aldrig.
    Perms.require(accessibility: true)
    guard let sPid = modtager(args) else { Out.fail("--app is missing", code: "bad-args") }
    let sApp = AXUIElementCreateApplication(sPid)
    AXUIElementSetMessagingTimeout(sApp, 2.0)
    var sVindue: AXUIElement?
    if let w = AX.attr(sApp, kAXFocusedWindowAttribute as String), CFGetTypeID(w) == AXUIElementGetTypeID() {
        // swiftlint:disable:next force_cast
        sVindue = (w as! AXUIElement)
    }
    // --title-only: kun vinduets titel. Sende-porten skal kende en browsers side foer
    // hvert klik; hele traeet (op til 4.000 elementer) for det var for dyrt (runde 3).
    if args.flag("title-only") {
        Out.ok(["window": sVindue.flatMap { AX.string($0, kAXTitleAttribute as String) } ?? ""])
    }
    var sUd: [String: Any] = [:]
    // Feltet foerst: modtageren laeses i SAMME KOLONNE som feltet, over det.
    // ⛔ Runde 1 30/9 (Fable P4): de oeverste navne i hele vinduet kunne vaere
    //    sidebarens chatliste - et FORKERT navn vist som modtager er vaerre end intet.
    var feltRamme: Rect?
    if let f = AX.attr(sApp, kAXFocusedUIElementAttribute as String), CFGetTypeID(f) == AXUIElementGetTypeID() {
        // swiftlint:disable:next force_cast
        let fel = f as! AXUIElement
        let r = AX.string(fel, kAXRoleAttribute as String) ?? ""
        var felt: [String: Any] = ["role": r]
        if let sub = AX.string(fel, kAXSubroleAttribute as String), !sub.isEmpty { felt["subrole"] = sub }
        // Kun hvis det VIDES ikke at vaere sikkert, laeses vaerdien (runde 2, Astra 2).
        if AX.sikkerStatus(fel) != false { felt["secure"] = true } else if let v = AX.string(fel, kAXValueAttribute as String) { felt["value"] = v }
        feltRamme = AX.frame(fel)
        if let fr = feltRamme { felt["frame"] = fr.dict }
        sUd["field"] = felt
    }
    // ⛔ 1/10 (MAALT i Gustavs rigtige WhatsApp 30/9-1/10): Catalyst-programmer giver
    //    fokus til en beholder (AXGroup «iOSContentGroup», hele vinduet), ikke til
    //    skrivefeltet - saa porten saa intet felt og afviste ALLE afsendelser. Har
    //    vinduet praecis ÉT tekstomraade, er det feltet. Flere: ukendt, intet gaettes.
    let fokusRolle = ((sUd["field"] as? [String: Any])?["role"] as? String) ?? ""
    if fokusRolle != "AXTextArea" && fokusRolle != "AXTextField", let v = sVindue {
        var omr: [AXUIElement] = []
        var koeF: [(AXUIElement, Int)] = [(v, 0)]
        var setF = 0
        while !koeF.isEmpty && setF < 4000 {
            let (el, d) = koeF.removeFirst(); setF += 1
            if (AX.string(el, kAXRoleAttribute as String) ?? "") == "AXTextArea" { omr.append(el) }
            if d < 14 { for b in AX.children(el) { koeF.append((b, d + 1)) } }
        }
        if omr.count == 1 {
            let fel = omr[0]
            var felt: [String: Any] = ["role": "AXTextArea", "found": "the window's only text area (the app gave focus to a container)"]
            if AX.sikkerStatus(fel) != false { felt["secure"] = true } else if let val = AX.string(fel, kAXValueAttribute as String) { felt["value"] = val }
            feltRamme = AX.frame(fel)
            if let fr = feltRamme { felt["frame"] = fr.dict }
            sUd["field"] = felt
        }
    }
    if let v = sVindue {
        sUd["window"] = AX.string(v, kAXTitleAttribute as String) ?? ""
        var fundne: [(y: Double, tekst: String)] = []
        var koe: [(AXUIElement, Int)] = [(v, 0)]
        let vy = AX.frame(v)?.y ?? 0
        var besoegt = 0
        while !koe.isEmpty && besoegt < 4000 {
            let (el, d) = koe.removeFirst(); besoegt += 1
            let r = AX.string(el, kAXRoleAttribute as String) ?? ""
            if r == "AXStaticText" || r == "AXHeading" {
                let t = (AX.string(el, kAXValueAttribute as String) ?? AX.string(el, kAXTitleAttribute as String) ?? "")
                    .trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty, let fr = AX.frame(el), fr.y > vy + 20 {
                    // Med et felt: kun tekst over feltet, der overlapper dets kolonne.
                    if let fe = feltRamme {
                        let overlapper = fr.x < fe.x + fe.w && fr.x + fr.w > fe.x
                        if overlapper && fr.y + fr.h <= fe.y { fundne.append((fr.y, String(t.prefix(120)))) }
                    } else {
                        fundne.append((fr.y, String(t.prefix(120))))
                    }
                }
            }
            if d < 14 { for b in AX.children(el) { koe.append((b, d + 1)) } }
        }
        sUd["headings"] = fundne.sorted { $0.y < $1.y }.prefix(3).map { $0.tekst }
        sUd["column"] = feltRamme != nil
        // ⛔ 1/10 (MAALT i WhatsApp): samtalens navn er en KNAP oeverst i feltets kolonne
        //    (ikke en overskrift), og overskrifterne over feltet er datoer. Modtageren er
        //    den bredeste knap i kolonnens top, hvis SAMME tekst ogsaa staar i en raekke i
        //    chatlisten til venstre for kolonnen - saa er det navnet mennesket selv ser
        //    begge steder. Ellers: ingen modtager (porten afviser, som foer).
        if let fe = feltRamme, let vr = AX.frame(v) {
            var top: [(w: Double, t: String)] = []
            var liste: [String] = []
            var koeN: [(AXUIElement, Int)] = [(v, 0)]
            var setN = 0
            while !koeN.isEmpty && setN < 4000 {
                let (el, d) = koeN.removeFirst(); setN += 1
                let r = AX.string(el, kAXRoleAttribute as String) ?? ""
                let t = (AX.string(el, kAXTitleAttribute as String) ?? AX.string(el, kAXDescriptionAttribute as String)
                         ?? AX.string(el, kAXValueAttribute as String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                if !t.isEmpty, let fr = AX.frame(el) {
                    if fr.x + fr.w <= fe.x - 20 { liste.append(t) }
                    else if r == "AXButton" && fr.y < vr.y + 90 && fr.x < fe.x + fe.w && fr.x + fr.w > fe.x - 60 && t.count >= 2 {
                        top.append((fr.w, String(t.prefix(120))))
                    }
                }
                if d < 14 { for b in AX.children(el) { koeN.append((b, d + 1)) } }
            }
            let kandidater = top.filter { k in liste.contains { $0.contains(k.t) } }.sorted { $0.w > $1.w }
            if let navn = kandidater.first, kandidater.count == 1 || navn.w > kandidater[1].w * 2 {
                sUd["recipient"] = navn.t
            }
        }
    }
    Out.ok(sUd)

case "focused":
    // Laesende: hvad har tastaturfokus, og er det et sikkert felt?
    Perms.require(accessibility: true)
    if let f = AX.focused() {
        Out.ok(["focused": true, "element": f.dict])
    } else {
        Out.ok(["focused": false,
                "hint": (AX.chromeTaendtNu || AX.chromeSideUlaeselig(scope: NSWorkspace.shared.frontmostApplication?.bundleIdentifier))
                    ? "no element has keyboard focus yet. " + AX.chromeByggerNote
                    : "no element has keyboard focus - click or press into the field first"])
    }

case "wait-for":
    let _soeg = laesSoegning(args)
    // Vent paa at noget dukker op, i stedet for at tage skaermbilleder i ring.
    //
    // Uden den maa en agent pollet med `screenshot` - og et skaermbillede koster
    // baade tid og en billedbeskrivelse i modellens kontekst. Tyve forsoeg er
    // tyve billeder. Her er det ét kald, og svaret er enten elementet eller en
    // aerlig timeout.
    //
    // Den er LAESENDE: den observerer, den aendrer intet. Derfor ingen
    // samtykke-port - der er intet at give lov til.
    Perms.require(accessibility: true)
    let deadline = Date().addingTimeInterval(Double(args.int("timeout") ?? 15))
    let pollMs = max(100, args.int("poll") ?? 400)
    var attempts = 0
    while true {
        attempts += 1
        let hits = AX.find(
            bundleId: args.str("app"),
            role: args.str("role"),
            title: _soeg.title,
            contains: _soeg.contains,
            subrole: args.str("subrole"),
            maxDepth: args.int("depth") ?? 24,
            limit: 5
        )
        if let first = hits.first {
            Out.ok(["found": true, "waitedSeconds": (Double(attempts) * Double(pollMs) / 1000.0),
                    "attempts": attempts, "match": first.dict, "count": hits.count])
        }
        if Date() >= deadline { break }
        usleep(UInt32(pollMs) * 1000)
    }
    // En timeout er et svar, ikke en fejl i opsaetningen. Beskeden siger hvad
    // der blev ledt efter, saa agenten kan indsnaevre i stedet for at gentage.
    // R9 (A6): et element inde i en adgangskode-side dukker aldrig op her - sig det, saa agenten ikke venter igen.
    let ventVault = Array(Set(AX.vaultSprunget)).sorted()
    Out.fail(ventVault.isEmpty ? "no element appeared within the time limit"
             : "no element appeared within the time limit - \(ventVault.count) password manager page(s) were not searched; their content is never returned",
             code: "wait-timeout",
             extra: ["found": false, "attempts": attempts, "skipped_password_pages": ventVault,
                     "soegte": ["app": args.str("app") ?? "alle",
                                "role": args.str("role") ?? "-",
                                "title": _soeg.title ?? "-",
                                "contains": _soeg.contains ?? "-"]])

case "press":
    // Et flag hjaelperen ikke kender, maa ikke ignoreres i stilhed: --subrole blev
    // tidligere slugt, og kaldet ramte et andet felt end det, agenten bad om (27/9).
    let unknownPressFlags = args.ukendte(Set(["match-stdin", "app", "role", "subrole", "title", "contains", "first", "index", "depth", "dry", "menu-vagt"]))
    if !unknownPressFlags.isEmpty { Out.fail("unknown flag(s): \(unknownPressFlags.joined(separator: " "))", code: "bad-args") }
    let _soeg = laesSoegning(args)
    Perms.require(accessibility: true)
    let hits = AX.find(
        bundleId: args.str("app"),
        role: args.str("role"),
        title: _soeg.title,
        contains: _soeg.contains,
        subrole: args.str("subrole"),
        maxDepth: args.int("depth") ?? 24,
        limit: 25
    )
    // Flere traef = tvetydigt. Vi gaetter ikke; agenten faar kandidaterne og
    // vaelger selv med --index. At trykke paa det foerste tilfaeldige traef er
    // praecis den slags naesten-rigtige handling der er svaer at opdage bagefter.
    let first = vaelgTraef(hits, args, maaGaette: true)
    // --dry: HVILKET element ville blive trykket? Samme soegning og samme valg
    // som trykket selv - sende-porten doemmer det, foer noget sker (29/9).
    if args.flag("dry") {
        var d = first.dict
        if let w = AX.vinduesTitel(first.el) { d["window"] = w }
        Out.ok(["would_press": d])
    }
    var pressPid: pid_t = -1
    AXUIElementGetPid(first.el, &pressPid)
    // R28 R4: i baggrunden uden laan (--menu-vagt fra serveren) trykkes en menurolle ikke - menuen
    // ville staa paa menneskets skaerm og fange mus og tastatur (fund 6, maalt i 0.2.2).
    let pressMenuVagt = args.flag("menu-vagt")
    if pressMenuVagt, let rolle = first.dict["role"] as? String, Skaerm.menuRoller.contains(rolle) {
        Out.fail("pressing this \(rolle) opens a menu on the person's screen - nothing was pressed. Ask for the screen with computer_request_screen first.", code: "menu-in-background")
    }
    // 14/10 MAALT: «Save» i et Gem-ark i et program bagved er slaaet fra (AXEnabled=0) - og trykket
    // svarede alligevel ok. Et graat element trykkes ikke, og svaret siger det.
    if let til = AX.attr(first.el, kAXEnabledAttribute as String) as? Bool, !til {
        Out.fail("this \((first.dict["role"] as? String) ?? "element") is disabled (greyed out) right now - nothing was pressed. (Measured: Save in a save panel of an app behind stayed disabled.) Ask the person with computer_ask_user, or ask for the screen with computer_request_screen.",
                 code: "disabled", extra: ["match": first.dict])
    }
    let pressMenuerFoer = pressMenuVagt ? Skaerm.menuer(pressPid) : nil
    var trykket = false
    var pressMaal = Skaerm.handletOgGivetTilbage(tilPid: pressPid) { trykket = AX.press(first) }
    if pressMenuVagt, let menu = Skaerm.lukNyMenu(pid: pressPid, foer: pressMenuerFoer) { pressMaal.merge(menu) { _, ny in ny } }
    guard trykket else {
        Out.fail("the element could not be pressed", code: "press-failed",
                 extra: ["match": first.dict].merging(pressMaal) { a, _ in a })
    }
    Out.ok(["pressed": first.dict].merging(pressMaal) { a, _ in a })

case "click":
    Input.blokerStop()   // S2b: et stop venter, til knappen er oppe
    Perms.require(accessibility: true)
    guard let x = args.dbl("x"), let y = args.dbl("y") else { Out.fail("--x and --y are missing", code: "bad-args") }
    let klikPid = modtager(args)
    // ⛔ R27: et klik til et programs koe skal baere det vindue, det lander i - og det
    //    skal vaere det vindue porten doemte (`--window` fra `at --app`). Er det ikke
    //    laengere programmets vindue paa punktet, sendes intet.
    var klikVindue: Int? = nil
    if let pid = klikPid {
        guard let v = Input.vindueVedPunkt(pid: pid, x: x, y: y) else {
            Out.fail("the point is not inside any window of that app, so there is nothing to click - nothing was sent", code: "not-in-window")
        }
        if let bundet = args.int("window"), bundet != v {
            Out.fail("the window at that point is no longer the one the gate judged (was \(bundet), now \(v)) - nothing was sent", code: "target-moved")
        }
        klikVindue = v
    }
    // R28 R5: nettet kun naar serveren siger det (--menu-vagt = baggrund uden laan).
    let klikMenuVagt = args.flag("menu-vagt")
    let menuerFoer = klikMenuVagt ? klikPid.flatMap { Skaerm.menuer($0) } : nil
    let klikFoer = Skaerm.stand()
    let klikAntal = max(1, args.int("count") ?? 1)
    var klikGjort = 0
    // ⛔ 29/11 (Fremmed Mac 46265601092): maalingen bagefter (forrestLige) kan vente 1 s.
    //    Den ventetid maa ikke loebe, mens menuen staar aaben. Menuen lukkes foer maalingen.
    klikGjort = Input.click(x: x, y: y, button: args.str("button") ?? "left",
                            count: klikAntal, tilPid: klikPid, vindue: klikVindue)
    // R51 (Opus M2): et stop foer FOERSTE klik - intet er sket, saa nettene koeres ikke (en menu nu er menneskets).
    if klikGjort == 0 {
        Out.fail("stopped before the click (the screen loan ended or the person pressed Stop all agents now) - no click was sent",
                 code: "screen-taken-back", extra: ["did": [] as [String]])
    }
    var klikMaal: [String: Any] = [:]
    // Aabnede klikket bagved en menu paa menneskets skaerm, lukkes den igen (Skaerm.lukNyMenu).
    if klikMenuVagt, let pid = klikPid, let menu = Skaerm.lukNyMenu(pid: pid, foer: menuerFoer) {
        klikMaal.merge(menu) { _, ny in ny }
    } else {
        usleep(120_000)   // samme ventetid som Skaerm.maalt, saa et program der henter sig frem naar at blive maalt
    }
    // Menuens felter vinder over maalingen (took_screen, why). Maalingen fylder resten ud.
    klikMaal.merge(Skaerm.svar(tilPid: klikPid, flyttedeMarkoer: klikPid == nil, foer: klikFoer)) { a, _ in a }
    // ⛔ R28 R6 (Opus A4): nu hvor et klik lander bagved, kan det ramme et link eller en knap, der
    //    henter programmet frem - og svaret sagde took_screen:false. Samme regel som et tryk: kom
    //    programmet frem af klikket, gives forgrunden tilbage, og svaret siger det.
    if let pid = klikPid {
        let tilbage = Skaerm.givTilbage(foer: klikFoer, tilPid: { pid }, ventMs: 240)
        if (tilbage["took_screen"] as? Bool) == true { klikMaal.merge(tilbage) { _, ny in ny } }
        // ⛔ R29 (Opus): et ANDET program, der koerte i forvejen, kom frem lige efter klikket - som
        //    browseren, naar et link i Mail klikkes. Det gives ikke tilbage (det kunne vaere mennesket,
        //    der skiftede), men kom intet tastetryk eller klik fra mennesket imellem, var det klikket:
        //    svaret skal sige, at skaermen blev taget.
        else if let obs = tilbage["observed"] as? [String: Any], let hvem = obs["frontmost_changed_to"] as? String,
                !Skaerm.menneskeRoerteNetop() {
            klikMaal["took_screen"] = true
            klikMaal["gave_back"] = false
            klikMaal["why"] = "\(hvem) came to the front right after the click, with no click, modifier key, scroll or trackpad gesture from the person in the last 1.5 s - most likely because of the click (a link opens the browser). It was already running, so the front was left with it; if the person did not expect this, tell them."
            klikMaal["observed"] = obs
        }
    }
    // S2b/R49 (Opus R2): et stop foer eller mellem klikkene er ikke «ok» - svaret siger hvor mange der naaede ud.
    // R50 (Opus N2): EFTER nettene ovenfor (menu lukket, forgrund givet tilbage), og maalingen kommer med.
    if klikGjort < klikAntal {
        Out.fail("stopped after \(klikGjort) of \(klikAntal) clicks (the screen loan ended or the person pressed Stop all agents now)",
                 code: "screen-taken-back",
                 extra: ["did": klikGjort > 0 ? ["clicked \(klikGjort) of \(klikAntal) times"] : [] as [String]].merging(klikMaal) { a, _ in a })
    }
    Out.ok(["clicked": ["x": x, "y": y], "window_number": klikVindue as Any].merging(klikMaal) { a, _ in a })

case "move":
    Perms.require(accessibility: true)
    guard let x = args.dbl("x"), let y = args.dbl("y") else { Out.fail("--x and --y are missing", code: "bad-args") }
    Input.move(x: x, y: y)
    Out.ok(["moved": ["x": x, "y": y]])

case "release-mouse":
    // R49 (Astra): kun serveren kalder den - efter at have maattet draebe et traek med SIGKILL.
    // R50/R51 (Opus N3, M1): kun hvis knappen ER nede i sessionen - ved trækkets startpunkt. Om det er mennesket
    // selv, der holder den, kan ikke skelnes (kendt grænse, CHANGELOG).
    Perms.require(accessibility: true)
    let slipStart = (args.dbl("from-x"), args.dbl("from-y"))
    let sluppet = Input.slipVenstreKnap(start: slipStart.0.flatMap { x in slipStart.1.map { CGPoint(x: x, y: $0) } })
    Out.ok(["released": sluppet ? "left" : "nothing was held down"])

case "drag":
    Input.blokerStop()   // S2b: et stop slipper knappen, foer processen gaar
    Perms.require(accessibility: true)
    guard let fx = args.dbl("from-x"), let fy = args.dbl("from-y"),
          let tx = args.dbl("to-x"), let ty = args.dbl("to-y") else {
        Out.fail("--from-x --from-y --to-x --to-y are missing", code: "bad-args")
    }
    switch Input.drag(fromX: fx, fromY: fy, toX: tx, toY: ty,
                      steps: args.int("steps") ?? 24, holdMs: args.int("hold-ms") ?? 120) {
    case .faerdig: break
    case .ikkeBegyndt:
        Out.fail("stopped before the drag began (the screen loan ended or the person pressed Stop all agents now) - nothing was pressed", code: "screen-taken-back")
    case .stoppet:
        Out.fail("the drag was stopped part way (the screen loan ended or the person pressed Stop all agents now); it was moved back to where it began and released there", code: "screen-taken-back")
    }
    Out.ok(["from": ["x": fx, "y": fy], "to": ["x": tx, "y": ty],
            "note": "The drag was sent. Whether anything accepted it can only be told from a screenshot or a fresh look at the tree - we are not claiming it worked."])

case "scroll":
    Perms.require(accessibility: true)
    let rulPid = modtager(args)
    // 10/10: med et program og et punkt lander rullet i programmets vindue paa punktet (felt 51/58).
    var rulPunkt: CGPoint? = nil, rulVindue: Int? = nil
    if let x = args.dbl("x"), let y = args.dbl("y") {
        rulPunkt = CGPoint(x: x, y: y)
        if let pid = rulPid {
            guard let v = Input.vindueVedPunkt(pid: pid, x: x, y: y) else {
                Out.fail("the point is not inside any window of that app, so there is nothing to scroll - nothing was sent", code: "not-in-window")
            }
            rulVindue = v
        }
    } else if args.dbl("x") != nil || args.dbl("y") != nil {
        Out.fail("--x and --y go together", code: "bad-args")
    } else if rulPid != nil {
        // R28 (Astra): uden punkt baerer rullet menneskets markoerplads og lander ikke bagved.
        Out.fail("--app needs --x and --y: without a point the scroll would go where the person's pointer is - nothing was sent", code: "bad-args")
    }
    let rulMaal = Skaerm.maalt(tilPid: rulPid) {
        Input.scroll(dx: args.int("dx") ?? 0, dy: args.int("dy") ?? 0, tilPid: rulPid, punkt: rulPunkt, vindue: rulVindue)
    }
    Out.ok(rulMaal)

case "type":
    Input.blokerStop()   // S2b: et stop mellem to tegn, aldrig midt i ét
    Perms.require(accessibility: true)
    // --stdin er den rigtige vej og den eneste vej for hemmeligheder.
    //
    // Gives teksten som --text, staar den i procestabellen: `ps aux` viser
    // hele kommandolinjen for ALLE brugere paa maskinen, saa et kodeord paa
    // vej ind i et felt ville kunne laeses af enhver anden proces mens det
    // skrives. Det er ikke en teoretisk laek; det er en et-linjes kommando.
    // --text beholdes til almindelig tekst, hvor det er praktisk at kunne se
    // kaldet i loggen.
    let typeText: String
    if args.flag("stdin") {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        guard let t = String(data: data, encoding: .utf8) else {
            Out.fail("could not read the text from stdin", code: "bad-args")
        }
        typeText = t
    } else if let t = args.str("text") {
        typeText = t
    } else {
        Out.fail("--text or --stdin is missing", code: "bad-args")
    }
    let skrivPid = modtager(args)
    let skrivMenuVagt = args.flag("menu-vagt") && skrivPid != nil
    if skrivMenuVagt, let pid = skrivPid, let rolle = AX.fokusRolle(pid: pid), Skaerm.menuRoller.contains(rolle) {
        Out.fail("the focus in that app is on a \(rolle) - a key there opens its menu on the person's screen, so nothing was typed. Ask for the screen with computer_request_screen first.", code: "menu-focus")
    }
    let skrivMenuerFoer = skrivMenuVagt ? skrivPid.flatMap { Skaerm.menuer($0) } : nil
    // ⛔ R23: macOS' adgangskodesignal er taendt - et kodeordsfelt har fokus et sted.
    //    Intet skrives, hverken gennem tilgaengeligheds-laget eller som tastetryk.
    if skriveDom(fokusSikkert: false, sikkerIndtastning: macosSikkerIndtastning()) == .sikkertFelt {
        Out.fail("a password field has the keyboard focus (macOS secure input is on) - we do not type into password fields. Ask the person to type it themselves with computer_ask_user.",
                 code: "secure-field", extra: ["typed": 0, "did": [] as [String]])
    }
    // Med et navngivet program: skriv først direkte i det felt, programmet selv har
    // fokus på, og læs det tilbage. Tager feltet ikke imod den vej, sendes tastetryk
    // som før - og så siger svaret, at ankomsten ikke er efterprøvet (P2, 27/9).
    // R49 (Opus R1): et stop under opslagene ovenfor - intet skrives, heller ikke gennem tilgaengeligheds-laget.
    if Input.stopVenter {
        Out.fail("stopped before anything was typed (the screen loan ended or the person pressed Stop all agents now)", code: "screen-taken-back", extra: ["typed": 0, "did": [] as [String]])
    }
    if let pid = skrivPid, args.flag("keystrokes") == false {
        var indsat: (laestTilbage: Bool, rolle: String)?
        let axMaal = Skaerm.maalt(tilPid: pid) { indsat = AX.indsaetIFokus(pid: pid, typeText) }
        if let i = indsat {
            Out.ok(["typed": typeText.count, "method": "accessibility", "verified": i.laestTilbage, "role": i.rolle]
                   .merging(axMaal) { a, _ in a })
        }
    }
    // ⛔ Kodeordsfelter faar heller ikke tastetryk (29/9, panelet): foer kunne kun
    //    `set_value` sige nej, og `type` tastede videre. Tjekket foer hvert tegn,
    //    saa et fokus der flytter ind i et kodeordsfelt undervejs stopper dér.
    var sendtTegn = 0
    var ramteSikkert = false
    var ukendtFokus = false
    var skrivMaal = Skaerm.maalt(tilPid: skrivPid) {
        sendtTegn = Input.type(typeText, cps: args.int("cps") ?? 240, tilPid: skrivPid) {
            switch skriveDom(fokusSikkert: AX.fokusErSikkert(pid: skrivPid), sikkerIndtastning: macosSikkerIndtastning()) {
            case .maa: return false
            case .ukendtFokus: ukendtFokus = true; return true
            case .sikkertFelt: ramteSikkert = true; return true
            }
        }
    }
    // R29 (Astra): nettet FOER hver retur - ogsaa de delvise fejl. (Vejen gennem tilgaengeligheds-
    // laget ovenfor saetter en vaerdi og kan ikke aabne en menu; den har ikke brug for nettet.)
    if skrivMenuVagt, let pid = skrivPid, let menu = Skaerm.lukNyMenu(pid: pid, foer: skrivMenuerFoer) { skrivMaal.merge(menu) { _, ny in ny } }
    if ukendtFokus {
        Out.fail("could not see where the keyboard focus is, so a password field cannot be ruled out; stopped after \(sendtTegn) of \(typeText.count) characters. Use computer_find + computer_set_value, or ask the person.",
                 code: "focus-unknown",
                 extra: ["typed": sendtTegn, "did": sendtTegn > 0 ? ["typed \(sendtTegn) characters"] : []].merging(skrivMaal) { a, _ in a })
    }
    if ramteSikkert {
        Out.fail(sendtTegn == 0
                 ? "the keyboard focus is in a secure field - we do not type into password fields. Ask the person to type it themselves with computer_ask_user."
                 : "the focus moved into a secure field while typing; stopped after \(sendtTegn) of \(typeText.count) characters, and nothing was typed there",
                 code: "secure-field",
                 extra: ["typed": sendtTegn, "did": sendtTegn > 0 ? ["typed \(sendtTegn) characters"] : []].merging(skrivMaal) { a, _ in a })
    }
    // S2b: stoppet af serveren (laanet sluttede / Stop all) mellem to tegn.
    if sendtTegn < typeText.count && Input.stopVenter {
        Out.fail("stopped after \(sendtTegn) of \(typeText.count) characters (the screen loan ended or the person pressed Stop all agents now)",
                 code: "screen-taken-back",
                 extra: ["typed": sendtTegn, "did": sendtTegn > 0 ? ["typed \(sendtTegn) characters"] : []].merging(skrivMaal) { a, _ in a })
    }
    // Stoppede den undervejs, fordi modtageren skiftede, er det en FEJL - og det
    // halve der naaede frem, staar i `did`, saa loggen kan skrive det ned.
    if sendtTegn < typeText.count {
        Out.fail("the app receiving the keystrokes changed (or could not be confirmed) while typing; stopped after \(sendtTegn) of \(typeText.count) characters",
                 code: "target-changed",
                 extra: ["typed": sendtTegn, "did": sendtTegn > 0 ? ["typed \(sendtTegn) characters"] : []].merging(skrivMaal) { a, _ in a })
    }
    // Laengden, aldrig indholdet. Tastetryk kvitteres ikke af programmet.
    Out.ok(["typed": typeText.count, "method": "keystrokes", "verified": false].merging(skrivMaal) { a, _ in a })

case "key":
    Input.blokerStop()   // S2b: et stop foer tasten sendes den ikke; en sendt tast slippes altid (30 ms)
    Perms.require(accessibility: true)
    guard let combo = args.str("combo") else { Out.fail("--combo is missing", code: "bad-args") }
    let tastPid = modtager(args)
    let tastMenuVagt = args.flag("menu-vagt") && tastPid != nil
    if tastMenuVagt, let pid = tastPid, let rolle = AX.fokusRolle(pid: pid), Skaerm.menuRoller.contains(rolle) {
        Out.fail("the focus in that app is on a \(rolle) - '\(combo)' there can open its menu on the person's screen, so it was not sent. Ask for the screen with computer_request_screen first.", code: "menu-focus")
    }
    let tastMenuerFoer = tastMenuVagt ? tastPid.flatMap { Skaerm.menuer($0) } : nil
    // ⛔ R24 (Astra + Opus): «a», «shift+a» og cmd+v skriver tekst - samme regel som `type`.
    if kombiSkriverTekst(combo) {
        let fokusPid = tastPid ?? NSWorkspace.shared.frontmostApplication?.processIdentifier
        switch skriveDom(fokusSikkert: AX.fokusErSikkert(pid: fokusPid), sikkerIndtastning: macosSikkerIndtastning()) {
        case .maa: break
        case .ukendtFokus:
            Out.fail("could not see where the keyboard focus is, so a password field cannot be ruled out - '\(combo)' writes text, so it was not sent. Use computer_find + computer_set_value, or ask the person.", code: "focus-unknown")
        case .sikkertFelt:
            Out.fail("the keyboard focus is in a password field (or macOS secure input is on) - '\(combo)' writes text, so it was not sent. Ask the person to type it themselves with computer_ask_user.", code: "secure-field")
        }
    }
    // R49 (Opus R1): et stop under opslagene ovenfor - tasten sendes ikke.
    if Input.stopVenter { Out.fail("stopped before the key was sent (the screen loan ended or the person pressed Stop all agents now) - nothing was sent", code: "screen-taken-back") }
    var tastOk = false, tastStoppet = false
    // R50 (Astra): kontrollen ogsaa INDE i maalingen - efter dens opslag (Skaerm.stand), lige foer tasten.
    var tastMaal = Skaerm.maalt(tilPid: tastPid) {
        if Input.stopVenter { tastStoppet = true; return }
        tastOk = Input.hotkey(combo, tilPid: tastPid)
    }
    if tastStoppet { Out.fail("stopped before the key was sent (the screen loan ended or the person pressed Stop all agents now) - nothing was sent", code: "screen-taken-back") }
    guard tastOk else { Out.fail("unknown key combination '\(combo)'", code: "bad-key") }
    // R29 (Opus, maalt +0,5 s pr. tast): nettet kun for taster, der kan aabne en menu.
    if tastMenuVagt, Skaerm.tastKanAabneMenu(combo), let pid = tastPid, let menu = Skaerm.lukNyMenu(pid: pid, foer: tastMenuerFoer) { tastMaal.merge(menu) { _, ny in ny } }
    Out.ok(["key": combo].merging(tastMaal) { a, _ in a })

default:
    Out.fail(
        "unknown command '\(args.command)'",
        code: "bad-command",
        extra: ["commands": ["version", "permissions", "apps", "windows", "activate", "secure-rects", "wait-for", "focused", "samtale", "idle", "set-value",
                            "screenshot", "redact", "inspect", "find", "at", "press", "click", "move", "scroll", "type", "key"]]
    )
}
