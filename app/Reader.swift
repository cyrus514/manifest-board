// Manifest Reader: finds things in other apps for the board, and does things in them, when the person asks for it.
//
// Two ways, kept apart on purpose. To look something up ("read", "watch") it opens an app, goes to a page in it, searches, and tells the board which words
// the window shows. There it is made not to do things: `mayPress` lets a button through only when its name is known to lead somewhere, refuses whatever
// sends, buys, changes or deletes, and it types only into search boxes. No mouse moves and no key is pressed.
//
// To do something ("act") it can use an app as the person can: press any button, tick, write into any box, use keys and the right-click menu. That can
// send, change and delete things. It happens only for a task the person gave the board, step by step, and the board (server/) asks them before it sends,
// pays or deletes; this file does not know what a step means and cannot ask. It asks the app first, which moves nothing. When that does not work, and
// for keys, a double click or a drag, it brings the window forward and uses the mouse or the keyboard for a moment. It stops when the person uses them,
// and a drag is then let go where it began. A sign on the screen says that it is working.
//
// Password boxes, password managers, private browser windows, a browser's own pages and the apps in `neverPressed` are left out here in both ways, before
// anything reaches the board. It works only after the person turns it on: System Settings, Privacy & Security, Accessibility.
//
// It is its own small app so that the permission belongs to this file alone and stays valid when the board is updated.
// Change it only when you must: every new build has to be allowed again. What the words mean is worked out in server/screen.mjs.
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import IOKit

// MARK: What is never read

let neverApps = ["com.1password", "com.agilebits", "com.bitwarden", "com.lastpass", "com.dashlane", "com.apple.passwords", "com.apple.keychainaccess", "org.keepassxc", "com.keepassium", "com.markmcguill.strongbox", "me.proton.pass", "com.nordpass", "com.nordsec.nordpass", "com.callpod", "com.keepersecurity", "in.sinew.enpass", "com.sinew.enpass", "com.roboform", "com.siber.roboform", "com.authy", "com.twofas", "com.apple.securityagent", "com.apple.localauthentication", "local.manifest", "com.apple.screencontinuity", "com.apple.screensharing", "com.apple.remotedesktop", "com.teamviewer", "com.philandro.anydesk", "com.carriez.rustdesk"] // the last ones show another device
let neverSites = ["passwords.google.com", "bitwarden.com", "bitwarden.eu", "1password.com", "1password.ca", "1password.eu", "lastpass.com", "dashlane.com", "pass.proton.me", "keepersecurity.com", "keepersecurity.eu", "nordpass.com", "enpass.io", "roboform.com", "vault.zoho.com"]
let privateWindow = ["(incognito)", "(private)", "(inprivate)", "private browsing", "private window"]
/// Boxes that hold a secret, also when the page shows it in plain letters.
let secrets = setOf("password passwords passcode passphrase passkey passkeys cvv cvc otp secret secrets credential credentials")
let secretPhrases = ["security code", "verification code", "recovery code", "recovery codes", "card number", "account number", "routing number", "private key", "seed phrase", "api key", "api keys", "refresh token"]

func setOf(_ words: String) -> Set<String> { return Set(words.split(separator: " ").map(String.init)) }
func among(_ ids: [String], _ id: String?) -> Bool { let id = (id ?? "").lowercased(); return ids.contains { id == $0 || id.hasPrefix($0 + ".") || id.hasPrefix($0 + "-") } }
func isNever(app id: String?) -> Bool { return among(neverApps, id) }
/// A browser's own pages, such as its settings and saved passwords, and the pages of extensions. Apps made like a browser use other names.
func isBrowsersOwn(_ url: URL) -> Bool {
    if url.scheme == "about" { return !["about:blank", "about:srcdoc"].contains(url.absoluteString) }
    return ["chrome", "chrome-untrusted", "helium", "brave", "edge", "arc", "dia", "vivaldi", "opera", "orion", "chrome-extension", "moz-extension", "safari-web-extension", "extension", "devtools", "view-source"].contains(url.scheme ?? "")
}
func isNever(page url: URL) -> Bool { let host = (url.host ?? "").lowercased(); return neverSites.contains { host == $0 || host.hasSuffix("." + $0) } }

// MARK: What may be pressed

/// Apps where a press can change the Mac itself, run something, call somebody or pay. They are read when they are open, and never opened or pressed.
let neverPressed = ["com.apple.systempreferences", "com.apple.terminal", "com.googlecode.iterm2", "dev.warp", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "org.alacritty", "io.alacritty", "com.github.wez.wezterm", "co.zeit.hyper", "org.tabby", "com.apple.activitymonitor", "com.apple.diskutility", "com.apple.installer", "com.apple.migrateassistant", "com.apple.wallet", "com.apple.scripteditor2", "com.apple.automator", "com.apple.shortcuts", "com.apple.appstore", "com.apple.mobilephone", "com.apple.facetime", "com.apple.home", "com.parallels", "com.vmware", "com.utmapp", "com.ledger", "io.trezor"]
/// Words that do something, wherever they stand in the name of a button. With "un" or "re" before them they still do.
let acts = setOf("send submit publish buy purchase pay checkout preorder prepay subscribe donate tip gift give transfer withdraw deposit sell bid stake swap mint reserve rent hire apply enroll enrol register delete remove erase wipe purge clear trash archive discard empty reset restore export import print download install upgrade downgrade upload save keep confirm accept approve allow agree decline deny reject authorize authorise grant revoke enable disable activate deactivate turn block mute deafen join joins leave invite ban kick hang start stop pause resume retry generate interrupt cancel close quit exit end abort kill terminate destroy reboot shutdown logout signout logoff login signin signup connect disconnect push deploy create add compose write edit rename replace move copy paste cut duplicate sync react respond retweet quote upvote downvote dislike vote ok okay done proceed continue redeem claim renew extend eject mark snooze settle wake woke hide assign switch toggle try get take make choose select pick use using manage lock freeze arm increase decrease boost promote notify remind enter launch visit watch listen shuffle repeat poke wave clap kudos cheers endorse undo redo insert attach bold italic underline highlight bookmark place complete finish finalize verify validate resolve escalate acknowledge dispute appeal favorite favourite dial ring skip dismiss ignore void ship fulfill fulfil capture convert sweep migrate rotate reveal trigger execute configure cycle dark light lights always forget "
    // The same in the languages that pages most often have. In these a button also needs a word from `leads`.
    + "senden löschen entfernen kaufen bezahlen bestellen speichern abbrechen abmelden anmelden bestätigen akzeptieren ablehnen weiter beitreten verlassen hinzufügen anrufen teilen antworten envoyer supprimer acheter payer commander enregistrer annuler confirmer accepter refuser continuer rejoindre quitter ajouter appeler partager répondre valider enviar eliminar borrar comprar pagar pedir guardar cancelar confirmar aceptar rechazar continuar unirse salir añadir agregar llamar compartir responder invia elimina acquista paga ordina salva annulla conferma accetta rifiuta excluir apagar salvar aceitar recusar sair adicionar verzenden verwijderen kopen betalen bestellen opslaan annuleren bevestigen")
/// Words that name a thing as often as a deed: "Order" buys, "Your order" and "Order history" do not.
let both = setOf("order post reply comment share forward call answer play record book trade follow like love pin star tag flag report update change set run commit merge release return refund request stream message text email charge bill fund link test review schedule")
let records = setOf("order return refund call purchase transfer trade charge bill commit release test") // "Order details", "Call log"
let logs = setOf("run play watch edit update change merge report comment") // only "Watch history", because "Edit details" is a deed
let about = setOf("history details detail summary overview log settings info information activity status results")
let before = setOf("view see show open go to back jump your my our recent latest last past next previous each every per full track") // may stand before "order" when it is a thing
let firsts = setOf("no yes new log rsvp") // only when it comes first
let talk = setOf("thanks thank sounds sure great perfect got i we let lets please sorry congrats congratulations haha lol cool awesome nice good hi hey hello") // begins a ready-made answer
let phrases = ["log out", "log off", "log in", "log on", "sign out", "sign off", "sign in", "sign up", "sign on", "check out", "check in", "clock in", "clock out", "opt in", "opt out", "set up", "top up", "cash out", "shut down", "take over", "read aloud", "thumbs up", "thumbs down", "not interested", "show interest", "open in", "open on", "open with", "click to", "view on", "in browser", "on github", "open account", "open an", "full screen", "place your order", "get started"]
let calling = ["joins", "voice channel", "stage channel", "huddle", "audio call", "video call", "voice call", "voice chat", "go live", "meet now", "facetime"] // opening one of these can join it
/// A button is pressed only when its name begins with a word that leads somewhere. A word nobody put here, or in another language, is left alone.
let leads = setOf("view show see expand collapse sort filter search browse explore discover refresh more less older newer newest oldest latest recent earlier home inbox sent drafts spam messages chats threads channels mentions notifications activity feed timeline history library queue lyrics usage limits limit quota cost costs spend spending tokens credits billing invoices receipts payments transactions statements balance portfolio performance storage memory account accounts profile settings preferences options general appearance privacy security shortcuts plans people members friends contacts followers calendar agenda events links calls tests downloads updates reviews bills trades tags today tomorrow yesterday day days week weeks month months year years hour hours daily weekly monthly yearly orders returns purchases cart bag wishlist details info information about overview summary statistics stats metrics analytics insights results files folders documents photos tasks projects issues reports news replies comments posts menu navigation sidebar help")
let paired = setOf("open past last rate user main member friend keyboard direct pinned saved liked next previous prev total full advanced detailed pull api model my your our the other old version all jump archived shared") // need another of these words after them
let after: [String: [String]] = ["go": ["to", "back", "forward"], "return": ["to"], "read": ["more"], "learn": ["more"], "load": ["more", "older", "earlier"]]
let nouns = setOf("page pages list panel tab view present requests items songs videos channels period metric period date message order schedule")
let dates = setOf("january february march april may june july august september october november december jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday sunday mon tue wed thu fri sat sun")
let deeds = setOf("logout signout logoff delete remove unsubscribe subscribe deactivate confirm checkout buy purchase pay transfer send submit authorize oauth oauth2 approve accept reset revoke cancel follow unfollow vote upvote downvote unlike join leave invite add create compose intent donate redeem claim renew publish download export install uninstall enable disable activate restart rerun watch shorts embed") // in an address. The last ones start to play
let buttons: Set<String> = ["AXButton", "AXMenuButton", "AXPopUpButton", "AXMenuItem", "AXDisclosureTriangle"]
let english = (Locale.preferredLanguages.first ?? "en").lowercased().hasPrefix("en")
func wordsIn(_ text: String) -> [String] { return text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init) }
func isNumber(_ word: String) -> Bool { return word.first?.isNumber ?? false }
func holds(_ said: [String], _ list: [String]) -> Bool { let low = " " + said.joined(separator: " ") + " "; return list.contains { low.contains(" " + $0 + " ") } }

/// Whether a name says that something happens. Of a long link or row only the first `most` words count, because the rest is a title or a
/// subject that may hold any word, and a word from `both` counts only in a name of at most `short` words: "book-club" is a channel.
func does(_ said: [String], _ most: Int = 1000, _ short: Int = 1000) -> Bool {
    guard let first = said.first else { return true }; let start = Array(said.prefix(most))
    if firsts.contains(first) || holds(said, calling) || holds(start, phrases) || holds(start, secretPhrases) { return true }
    var thing = true // only words such as "your" so far
    for i in 0..<start.count {
        let word = start[i], next = i + 1 < said.count ? said[i + 1] : ""
        if (records.contains(word) && about.contains(next)) || (logs.contains(word) && ["history", "log"].contains(next)) || (word == "return" && next == "to") { continue }
        if acts.contains(word) || secrets.contains(word) { return true }
        if both.contains(word) { if said.count <= short && (i == 0 || !thing) { return true } }
        else if word.hasPrefix("un") || word.hasPrefix("re") { let rest = String(word.dropFirst(2)); if acts.contains(rest) || (both.contains(rest) && said.count <= short) { return true } }
        if !before.contains(word) && !isNumber(word) { thing = false }
    }
    return false
}
/// Whether the name of a button says that it leads somewhere. `loose` is for English web pages, where "Grades" and "December 26" do too.
func knows(_ said: [String], _ loose: Bool) -> Bool {
    guard let first = said.first, let last = said.last, !talk.contains(first) else { return false }
    let second = said.count > 1 ? said[1] : ""
    if first == "back" { return second.isEmpty || second == "to" } else if first == "page" { return isNumber(second) } // "Back this project" pays
    if let more = after[first] { return more.contains(second) }
    if leads.contains(first) || said == ["all"] || (said.count <= 4 && about.contains(last)) { return true }
    if (paired.contains(first) || isNumber(first)) && said.dropFirst().contains(where: { leads.contains($0) || nouns.contains($0) }) { return true }
    if !loose { return false }
    for i in 0..<said.count where dates.contains(said[i]) { if said.count == 1 || (i + 1 < said.count && isNumber(said[i + 1])) { return true } }
    // "Grades" and "Assignments", but not "Process" or "Deletes".
    if said.count > 4 || first.count < 5 || !first.hasSuffix("s") || ["ss", "us", "is"].contains(String(first.suffix(2))) { return false }
    return first.allSatisfy { $0.isASCII } && !does([String(first.dropLast())])
}
/// A name like "Fix the reader, working, school": a chat in a list, with how it stands. Chats that are done say so.
func isTitle(_ name: String) -> Bool {
    if !name.contains(", ") || name.contains(where: { $0.isLetter && !$0.isASCII }) { return false }
    let said = wordsIn(name.lowercased().replacingOccurrences(of: ", done", with: ""))
    return said.count >= 2 && !talk.contains(said[0]) && !does(said)
}

/// "shop.example.com" and "www.example.com" are one site; "co.uk" is not.
func site(_ host: String?) -> String { let parts = (host ?? "").lowercased().split(separator: "."); let short = parts.count > 2 && parts[parts.count - 1].count == 2 && parts[parts.count - 2].count <= 3; return parts.suffix(short ? 3 : 2).joined(separator: ".") }
/// An address that does something when it is opened, starts to play, or is a file to download.
func isDeed(_ link: URL) -> Bool {
    if ["zip", "dmg", "pkg", "exe", "msi", "iso", "csv", "ics", "xlsx", "docx"].contains(link.pathExtension.lowercased()) { return true }
    var parts = (link.path + "/" + (link.fragment ?? "")).split(separator: "/").map(String.init)
    let query = link.query ?? ""
    for pair in (query.removingPercentEncoding ?? query).split(separator: "&").map(String.init) { if !["q=", "k=", "query=", "search=", "keywords=", "utm_", "ref"].contains(where: { pair.hasPrefix($0) }) { parts.append(pair) } }
    return parts.contains { (part: String) -> Bool in let said = wordsIn(part); return said.count <= 4 && said.contains(where: { deeds.contains($0) }) }
}

/// Whether something in a window only leads to where information is shown. When in doubt it says no.
func mayPress(_ role: String, _ subrole: String, _ name: String, _ link: URL?, _ page: URL?) -> Bool {
    let said = wordsIn(name), most = said.count <= 3 ? 3 : 2
    if said.isEmpty || name.count > (role == "AXLink" || role == "AXRow" ? 300 : 160) { return false }
    switch role {
    case "AXLink":
        // Without an address, or with the one of this same page, it is a button that looks like a link.
        guard let link, (link.fragment ?? "") != "" || link.query != page?.query || plainAddress(link) != plainAddress(page) else { return !does(said) && knows(said, page != nil) }
        if does(said, most, 2) || isDeed(link) || said.contains("viewers") { return false } // a live stream would start to play
        guard ["http", "https"].contains(link.scheme ?? "") else { return link.scheme == page?.scheme }
        return page?.host != nil && site(link.host) == site(page?.host) // never off to another site
    case "AXRow": return page == nil ? !holds(said, calling) : !does(said, most, 0) // outside a web page a row is only selected
    case "AXRadioButton": return subrole == "AXTabButton" && !does(said, most, 2)
    default: return buttons.contains(role) && !does(said) && knows(said, page != nil)
    }
}
/// Names of the few ways to show one page, such as "Cost" beside "Limits". Only with these does a switch of views count as looking:
/// "Low" beside "High", or "Light" beside "Dark", would change a setting.
let views = setOf("day days week weeks month months quarter year years hour hours today yesterday hourly daily weekly monthly yearly d w m y h all overview limits usage cost costs tokens spend summary activity history recent latest newest oldest top list table chart graph grid details stats statistics unread mentions following followers live offline upcoming past completed active inbox channels videos posts threads orders returns files messages people photos events tasks favorites favourites model models provider providers project projects show by per view last this")
func isViewName(_ name: String) -> Bool {
    let said = wordsIn(name); guard !said.isEmpty, said.count <= 4, said.contains(where: { $0.count > 1 || views.contains($0) }) else { return false }
    return said.allSatisfy { views.contains($0) || (isNumber($0) && $0.count <= 4) || ($0.count == 1 && said.count > 1) }
}
let settingPages = setOf("settings preferences notifications checkout billing pricing plans subscribe") // where a choice is not a view
/// One of two to eight buttons side by side, all with such names, of which exactly one is on. "Daily" beside "Never" is a setting.
func isView(_ element: AXUIElement, _ role: String, _ subrole: String, _ name: String) -> Bool {
    let toggle = role == "AXCheckBox" && ["AXToggleButton", "AXToggle"].contains(subrole)
    guard toggle || (role == "AXRadioButton" && subrole != "AXTabButton"), isViewName(name), let over = value(element, kAXParentAttribute), CFGetTypeID(over) == AXUIElementGetTypeID() else { return false }
    let beside = (value(over as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement] ?? []).filter { value($0, kAXRoleAttribute) as? String == role }
    guard (2...8).contains(beside.count), beside.allSatisfy({ isViewName(called($0)) }) else { return false }
    return beside.filter { (value($0, kAXValueAttribute) as? NSNumber)?.intValue == 1 }.count == 1
}
func called(_ element: AXUIElement) -> String { let title = value(element, kAXTitleAttribute) as? String ?? ""; let about = value(element, kAXDescriptionAttribute) as? String ?? ""; return title.isEmpty ? about : title }
/// The way back to what an app showed before the board went into it. The board asks for it by itself, never Claude, and only for
/// something that was marked as the current one then, such as a chat in a list. So the name of a chat may say anything.
func mayReturn(_ thing: Thing) -> Bool {
    let said = wordsIn(thing.name); if said.isEmpty || holds(said, calling) { return false }
    return (thing.listed && thing.name.contains(", ")) || !does(said) || (said.count > 3 && (thing.listed || !buttons.contains(thing.role)))
}
/// How much of two names is the same. A chat in a list may be called "Notes, working" first and "Notes, done" later.
func alike(_ a: String, _ b: String) -> Double { let x = Set(wordsIn(a)), y = Set(wordsIn(b)); return x.isEmpty || y.isEmpty ? 0 : Double(x.intersection(y).count) / Double(max(x.count, y.count)) }
let pressable = buttons.union(["AXLink", "AXRow", "AXRadioButton"])
/// Only a one-line search box. A box for messages, an address or a command is never typed in, whatever it is called.
let noSearch = setOf("address url website smart command commands ask run code replace add invite send message to recipient recipients amount reply comment post")
func mayType(_ role: String, _ subrole: String, _ name: String) -> Bool {
    let said = Set(wordsIn(name)); if !said.isDisjoint(with: noSearch) || !said.isDisjoint(with: secrets) { return false }
    return subrole == "AXSearchField" || (["AXTextField", "AXComboBox"].contains(role) && name.count <= 40 && !said.isDisjoint(with: ["search", "find", "filter"]))
}

// MARK: Reading a window

/// How many things of one kind and name came before, over all windows of the app.
final class Count { var asked = 0, spent = 0.0, menus: [AXUIElement] = []; private var seen: [String: Int] = [:]; func next(_ role: String, _ name: String) -> Int { let key = role + " " + name; let n = seen[key] ?? 0; seen[key] = n + 1; return n } }
struct Thing { let role: String; let name: String; let nth: Int; let types: Bool; let element: AXUIElement; var now = false; var web = false; var listed = false; var near = "" }

let most = (nodes: 24_000, letters: 160_000, depth: 250)
let wanted = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXURLAttribute, kAXChildrenAttribute, "AXARIACurrent", kAXSelectedAttribute] as [String]
let skipped: Set<String> = ["AXMenuBar", "AXScrollBar", "AXColumn", "AXSecureTextField", "AXGrowArea", "AXSplitter", "AXRuler"]
let nowhere = URL(string: "about:blank")!
var quiet = false, inBrowser = false, webMade = false // an app where nothing is pressed; one that opens web pages; one that is made like that
var sawPrivate = false, sawBlocked = false, sawSlow = false // what the last look came across. `sawSlow`: there may be more than it says

var hands = false, menuOpen = false // "act": everything that can be used is marked. And whether a menu is left open for the next step
final class Walk {
    var drafts: [(role: String, element: AXUIElement, types: Bool, web: Bool)] = [], own = false, hasMenu = false // for "act"
    private var grips = 0 // how many buttons and the like this is inside of
    var nodes = 0, letters = 0, inner = 0, cut = false, loading = false, blocked = false // `inner` counts what a web page says
    var address: URL? // of the first page in the window
    var latest = "" // the name of the last thing that can be pressed
    var things: [Thing] = [], places: [Thing] = [] // what the board may press, and everything with a name that could be a way back
    private var area: URL? // the page that is being read. Outside it are a browser's own buttons, or an ordinary Mac app
    private var foreign = !english // a language it does not read
    private var setup: Bool // settings, where a choice is not a view
    private var lists = 0, asks = 0, alerts = 0, choices = 0, slow = 0 // how many lists, dialogs and so on this is inside of
    let until: Date, count: Count
    init(until: Date, count: Count, setup: Bool = false) { self.until = until; self.count = count; self.setup = setup }

    var isInGrip: Bool { return grips > 0 }
    private func words(_ value: Any?, _ limit: Int) -> String? {
        let text: String
        if let s = value as? String { text = s } else if let a = value as? NSAttributedString { text = a.string } else if let n = value as? NSNumber { text = n.stringValue } else { return nil }
        let short = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return short.isEmpty ? nil : String(short.prefix(limit))
    }

    private func inside(_ node: [String: Any]) -> String {
        var out: [String] = []
        for kid in node["k"] as? [[String: Any]] ?? [] { if out.count > 12 { break }; if let text = (kid["v"] ?? kid["t"] ?? kid["d"]) as? String { out.append(text) } else { let more = inside(kid); if !more.isEmpty { out.append(more) } } }
        return out.joined(separator: " ")
    }
    /// One thing in a window with everything inside it. Nil when it holds no words.
    func take(_ element: AXUIElement, _ depth: Int = 0) -> [String: Any]? {
        if slow > 2 || Date() > until { sawSlow = true; cut = true; return nil }
        if nodes >= most.nodes || letters >= most.letters || depth > most.depth { cut = true; return nil }
        nodes += 1; var found: CFArray?
        let got = AXUIElementCopyMultipleAttributeValues(element, wanted as CFArray, AXCopyMultipleAttributeOptions(), &found)
        if got == .cannotComplete { slow += 1; sawSlow = true } // an app that hangs is not asked again and again
        guard got == .success, let all = found as? [AnyObject], all.count == wanted.count else { return nil }
        let role = all[0] as? String ?? "", subrole = all[1] as? String ?? ""
        if skipped.contains(role) || skipped.contains(subrole) || (role == "AXMenu" && area == nil && !hands) { return nil }
        if hands && role == "AXMenu" && area == nil { if frame(element) == nil { return nil }; count.menus.append(element); hasMenu = true } // one that is not open has no place
        let link = all[5] as? URL
        if ["AXTextField", "AXTextArea", "AXComboBox"].contains(role) { let said = wordsIn((words(all[2], 200) ?? "") + " " + (words(all[3], 200) ?? "")); if !secrets.isDisjoint(with: said) || holds(said, secretPhrases) { return nil } }
        let outer = area, tongue = foreign, chosen = setup
        if role == "AXWebArea" {
            if let link, isBrowsersOwn(link) { own = true; return nil }
            if let link, isNever(page: link) { blocked = true; return nil }
            if address == nil { address = link }
            if area == nil {
                let language = (value(element, "AXLanguage") as? String ?? "").lowercased(); foreign = !english || !(language.isEmpty || language.hasPrefix("en"))
                area = link ?? nowhere; if !settingPages.isDisjoint(with: wordsIn((link?.path ?? "") + " " + (link?.fragment ?? ""))) { setup = true }
            }
            var loaded: CFTypeRef?
            if AXUIElementCopyAttributeValue(element, "AXLoaded" as CFString, &loaded) == .success, let done = loaded as? Bool, !done { loading = true }
        }
        let page = area
        var node: [String: Any] = ["r": role.hasPrefix("AX") ? String(role.dropFirst(2)) : role]
        if subrole.hasPrefix("AXLandmark") { node["s"] = String(subrole.dropFirst(2)) }
        for (key, at, limit) in [("t", 2, 600), ("d", 3, 600), ("v", 4, 20_000)] { if let text = words(all[at], limit) { node[key] = text; letters += text.count; if page != nil { inner += text.count } } }
        // Where a link goes, without the part that may hold a key to somebody's account.
        if role == "AXLink", let link, var parts = URLComponents(url: link, resolvingAgainstBaseURL: true), ["http", "https"].contains(parts.scheme ?? "") { parts.query = nil; parts.fragment = nil; parts.user = nil; parts.password = nil; if let text = parts.string { node["u"] = String(text.prefix(200)) } }
        else if role == "AXLink", let link, let page, link.scheme == page.scheme, link.path.count > 1 { node["u"] = String(link.path.prefix(200)) } // inside an app made like a browser
        let isAlert = role == "AXSheet" || ["AXSystemDialog", "AXApplicationAlert", "AXApplicationAlertDialog"].contains(subrole)
        let isAsk = subrole == "AXDialog" || subrole == "AXApplicationDialog", isChoice = role == "AXPopUpButton"
        let isList = ["AXList", "AXOutline", "AXTable"].contains(role) || subrole == "AXLandmarkNavigation"
        if isAlert { alerts += 1 }; if isAsk { asks += 1 }; if isList { lists += 1 }; if isChoice { choices += 1 }
        let kind = hands ? use(element, role, subrole, page != nil, isAlert || alerts > 0 || asks > 0) : nil, grip = kind == "press" && !loose.contains(role) && role != "AXRow"
        if grip { grips += 1 }
        let kids = (all[6] as? [AXUIElement] ?? []).compactMap { take($0, depth + 1) }; if !kids.isEmpty { node["k"] = kids }
        if grip { grips -= 1 }
        if isAlert { alerts -= 1 }; if isAsk { asks -= 1 }; if isList { lists -= 1 }; if isChoice { choices -= 1 }
        if hands { area = outer; foreign = tongue; setup = chosen; return draft(node, element, role, subrole, kind, all, page != nil, kids) }
        // What can be pressed or searched gets the name the board will ask for it by.
        let own = (node["t"] as? String) ?? (node["d"] as? String) ?? ""
        let isMenu = role == "AXPopUpButton" || role == "AXMenuButton"
        // Never in a message that waits for an answer, and of a browser itself only its tabs and the way back. A choice from a list is a setting, and the menu of a Mac app would stay open on the screen.
        var shut = quiet || alerts > 0 || (role == "AXMenuItem" && choices > 0) || (isChoice && node["v"] != nil)
        if page == nil && !["back", "go back"].contains(own.lowercased()) && (isMenu || (inBrowser && subrole != "AXTabButton")) { shut = true }
        let types = !shut && mayType(role, subrole, own)
        let named = types || pressable.contains(role) || role == "AXCheckBox"
        let name = !named ? "" : String((own.isEmpty && !types ? inside(node) : own).split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(300))
        let said = wordsIn(name); if named { latest = name }
        // In a dialog, and in a language it does not read, a button needs a word that is known for sure.
        if buttons.contains(role) && !isMenu && (asks > 0 || foreign) && !knows(said, false) { shut = true }
        if role == "AXMenuItem" && all[4] is NSNumber && !isViewName(name) { shut = true } // one that is ticked or not
        if foreign && name.contains("(") { shut = true } // "Allgemein (Sprachkanal)" joins a call
        if pressable.contains(role) && !name.isEmpty && !quiet && alerts == 0 {
            let current = all[7] as? String
            let now = (current != nil && !["", "false"].contains(current!)) || (role == "AXRow" && all[8] as? Bool == true) || (subrole == "AXTabButton" && (all[4] as? NSNumber)?.intValue == 1)
            places.append(Thing(role: role, name: name, nth: 0, types: false, element: element, now: now, web: page != nil, listed: lists > 0)); if now { node["c"] = name }
        }
        let isShown = named && !types && !shut && !setup && asks == 0 && isView(element, role, subrole, name); if isShown { node["g"] = "view" }
        // On a web page a menu only opens, whoever it is named after, and a chat in a list only shows.
        let opens = page != nil && ((isMenu && !does(said)) || (role == "AXButton" && lists > 0 && asks == 0 && !foreign && !setup && isTitle(name)))
        let shows = isShown || opens
        if !shut { if types || shows || mayPress(role, subrole, name, link, page) {
            let nth = count.next(role, name)
            things.append(Thing(role: role, name: name, nth: nth, types: types, element: element, web: page != nil))
            node["p"] = name; node["n"] = nth; if types { node["a"] = "type" }
        } }
        area = outer; foreign = tongue; setup = chosen
        let speaks = node["t"] != nil || node["d"] != nil || node["v"] != nil || types
        if !speaks && kids.isEmpty { return nil }; if !speaks && kids.count == 1 && role == "AXGroup" && node["s"] == nil { return kids[0] }
        return node
    }
}

/// For "act": what can be used, and how. Its name comes later, from the whole tree: see `Part`.
let usable = pressable.union(["AXCheckBox", "AXSwitch", "AXColorWell"]), boxes: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSlider", "AXIncrementor"]
let loose: Set<String> = ["AXGroup", "AXImage", "AXStaticText", "AXHeading", "AXCell", "AXUnknown"]
extension Walk {
    func use(_ element: AXUIElement, _ role: String, _ subrole: String, _ inPage: Bool, _ inDialog: Bool) -> String? {
        if boxes.contains(role) {
            if inBrowser && !inPage && !inDialog { return nil } // the address of a browser: whole other pages, and scripts, start there
            return canSet(element, kAXValueAttribute) || canSet(element, kAXFocusedAttribute) ? "type" : nil
        }
        if usable.contains(role) { return "press" }
        // Pages often make buttons out of plain boxes and pictures. Each one has to be asked, so there is an end to it: a page must still read in about two seconds.
        guard isInGrip == false, loose.contains(role), inPage || role != "AXStaticText", count.asked < 4000, count.spent < 1.2 else { return nil }
        let start = Date(); defer { count.asked += 1; count.spent += Date().timeIntervalSince(start) }
        if role == "AXGroup" && canSet(element, kAXValueAttribute) { return "type" } // a part of a page that can be written in
        return actions(element).contains("AXPress") ? "press" : nil
    }
    func draft(_ given: [String: Any], _ element: AXUIElement, _ role: String, _ subrole: String, _ kind: String?, _ all: [AnyObject], _ inPage: Bool, _ kids: [[String: Any]]) -> [String: Any]? {
        var node = given; let quiet = node["t"] == nil && node["d"] == nil
        if let kind {
            if kind == "type" {
                let hint = value(element, kAXPlaceholderValueAttribute) as? String ?? "", said = wordsIn(hint); if !secrets.isDisjoint(with: said) || holds(said, secretPhrases) { return nil }
                if !hint.isEmpty { node["h"] = hint }
                if node["v"] == nil { let text = kids.map { Part($0).text() }.joined(separator: "\n"); if !text.isEmpty { node["v"] = text } }
            } else if quiet, let help = value(element, kAXHelpAttribute) as? String, !help.isEmpty { node["h"] = help }
            node["#"] = drafts.count; node["x"] = kind; drafts.append((role, element, kind == "type", inPage))
            let current = all[7] as? String ?? ""; if !["", "false"].contains(current) || (role == "AXRow" && all[8] as? Bool == true) || (subrole == "AXTabButton" && (all[4] as? NSNumber)?.intValue == 1) { node["now"] = true }
            return node
        }
        let speaks = !quiet || node["v"] != nil
        if !speaks && kids.isEmpty { return nil }; if !speaks && kids.count == 1 && role == "AXGroup" && node["s"] == nil { return kids[0] }
        return node
    }
    /// The finished tree, with a name and a number on everything that can be used.
    func marked(_ tree: [String: Any]) -> [String: Any] {
        let top = Part(tree); top.call()
        return top.mark(count) { at, name, nth, near in let it = self.drafts[at]; self.things.append(Thing(role: it.role, name: name, nth: nth, types: it.types, element: it.element, web: it.web, near: near)) }
    }
}

struct Window { let title: String; let page: URL?; let tree: [String: Any]; let letters: Int; let inner: Int; let cut: Bool; let loading: Bool; let things: [Thing]; let places: [Thing]; let element: AXUIElement; var shut = false, isMenu = false, hasMenu = false }
/// Where a page is, without the part that may hold a key to somebody's account. Only which video it is stays, as in "/watch?v=...".
func spot(_ w: Window) -> String {
    guard let p = w.page, var parts = URLComponents(url: p, resolvingAgainstBaseURL: true) else { return "" }
    var video: [URLQueryItem] = []
    if parts.path == "/watch" { for item in parts.queryItems ?? [] { if item.name == "v" && video.isEmpty { video.append(item) } } }
    parts.query = nil; parts.fragment = nil; parts.user = nil; parts.password = nil
    if !video.isEmpty { parts.queryItems = video }
    return String((parts.string ?? "").prefix(300))
}

func value(_ element: AXUIElement, _ name: String) -> CFTypeRef? { var v: CFTypeRef?; let got = AXUIElementCopyAttributeValue(element, name as CFString, &v); if got == .cannotComplete { sawSlow = true }; return got == .success ? v : nil }
/// A page in a window that is covered no longer says what changed on it, until something asks it a question it has to work out. So it is
/// asked what is in the middle of the window. That only reads, and the answer does not matter: the next look sees what is new.
func nudge(_ app: AXUIElement, _ window: AXUIElement) {
    var corner = CGPoint.zero, size = CGSize.zero, hit: AXUIElement?
    guard let a = value(window, kAXPositionAttribute), let b = value(window, kAXSizeAttribute), CFGetTypeID(a) == AXValueGetTypeID(), CFGetTypeID(b) == AXValueGetTypeID() else { return }
    AXValueGetValue(a as! AXValue, .cgPoint, &corner); AXValueGetValue(b as! AXValue, .cgSize, &size)
    AXUIElementCopyElementAtPosition(app, Float(corner.x + size.width / 2), Float(corner.y + size.height / 2), &hit)
}
var known: [AXUIElement] = [] // the windows of the last look. An app on another desktop does not list them, but they still answer

/// The window in front first, then the others. At most five.
func windows(of app: AXUIElement, until: Date) -> [Window] {
    var list: [AXUIElement] = []
    for name in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] { if let w = value(app, name), CFGetTypeID(w) == AXUIElementGetTypeID() { list.append(w as! AXUIElement) } }
    list += value(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    if list.isEmpty { list = known }
    var seen: [AXUIElement] = []
    for w in list where !seen.contains(where: { CFEqual($0, w) }) { seen.append(w) }
    let count = Count(); known = Array(seen.prefix(5))
    var out = known.compactMap { w -> Window? in
        let title = value(w, kAXTitleAttribute) as? String ?? ""
        if privateWindow.contains(where: { title.lowercased().contains($0) }) { sawPrivate = true; return nil }
        let walk = Walk(until: until, count: count, setup: wordsIn(title).contains(where: { ["settings", "preferences"].contains($0) }))
        let found = walk.take(w); if walk.blocked { sawBlocked = true }; if webMade { nudge(app, w) }
        guard var tree = found else { return nil }; if hands { tree = walk.marked(tree) }
        return Window(title: String(title.prefix(300)), page: walk.address, tree: tree, letters: walk.letters, inner: walk.inner, cut: walk.cut, loading: walk.loading, things: walk.things, places: walk.places, element: w, shut: walk.blocked || walk.own, hasMenu: walk.hasMenu)
    }
    if !hands || sawPrivate { return out } // the menu could be that of a private window
    // A menu that is open belongs to the app and to no window. Nothing else can be used until it is closed.
    for menu in value(app, kAXChildrenAttribute) as? [AXUIElement] ?? [] where value(menu, kAXRoleAttribute) as? String == "AXMenu" && !count.menus.contains(where: { CFEqual($0, menu) }) {
        let walk = Walk(until: until, count: count); guard let tree = walk.take(menu) else { continue }
        out.append(Window(title: "", page: nil, tree: walk.marked(tree), letters: walk.letters, inner: 0, cut: walk.cut, loading: false, things: walk.things, places: [], element: menu, isMenu: true))
    }
    return out
}

// MARK: The small label that says a read is going on

func label(_ text: String) -> NSPanel {
    let words = NSTextField(labelWithString: text); words.font = .systemFont(ofSize: 13, weight: .medium); words.sizeToFit()
    let size = NSSize(width: words.frame.width + 32, height: 34)
    let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let back = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
    back.material = .hudWindow; back.state = .active; back.wantsLayer = true; back.layer?.cornerRadius = 17; back.layer?.masksToBounds = true; words.frame.origin = NSPoint(x: 16, y: (size.height - words.frame.height) / 2); back.addSubview(words)
    panel.contentView = back; panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = true; panel.level = .statusBar; panel.ignoresMouseEvents = true; panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
    if let screen = NSScreen.main { panel.setFrameOrigin(NSPoint(x: screen.visibleFrame.midX - size.width / 2, y: screen.visibleFrame.maxY - size.height - 8)) }
    panel.orderFrontRegardless(); return panel
}

// MARK: Pressing, searching, scrolling

func actions(_ element: AXUIElement) -> [String] { var names: CFArray?; return AXUIElementCopyActionNames(element, &names) == .success ? names as? [String] ?? [] : [] }
/// Asks the app to do what a click on this would do. No mouse, no keys, and the window stays where it is.
func press(_ thing: Thing) -> Bool {
    // Apps use one place for different things as a list moves on. It is pressed only while it still has the name it was chosen by.
    let again = Walk(until: Date().addingTimeInterval(2), count: Count()); _ = again.take(thing.element)
    if again.latest != thing.name { return false }
    let can = actions(thing.element).contains("AXPress")
    if thing.role == "AXRow" && !(thing.web && can) { return AXUIElementSetAttributeValue(thing.element, kAXSelectedAttribute as CFString, kCFBooleanTrue) == .success } // in the Finder or in Mail: selected, never opened
    guard can else { return false }
    let result = AXUIElementPerformAction(thing.element, "AXPress" as CFString)
    return result == .success || result == .cannotComplete // it may answer late
}
func type(_ text: String, into thing: Thing) -> Bool {
    guard thing.types else { return false }
    AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    guard AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, text as CFString) == .success else { return false }
    if actions(thing.element).contains("AXConfirm") { AXUIElementPerformAction(thing.element, "AXConfirm" as CFString) }
    return true
}
func changed(_ before: [Window], _ after: [Window]) -> Bool {
    let names = { (all: [Window]) in Set(all.flatMap { $0.things.map { $0.name } }) }; let size = { (all: [Window]) in all.reduce(0) { $0 + $1.letters } }
    return names(before).symmetricDifference(names(after)).count > 1 || abs(size(before) - size(after)) > max(20, size(before) / 50) || before.first?.title != after.first?.title
}
func reveal(_ thing: Thing) -> Bool { AXUIElementPerformAction(thing.element, "AXScrollToVisible" as CFString) == .success }

/// How long nobody has touched the mouse or the keyboard, in seconds. macOS keeps the time; what was pressed is not known here.
func untouched() -> Double {
    let system = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("IOHIDSystem")); if system == 0 { return 999 }
    let time = IORegistryEntryCreateCFProperty(system, "HIDIdleTime" as CFString, kCFAllocatorDefault, 0); IOObjectRelease(system)
    guard let number = time?.takeRetainedValue() as? NSNumber else { return 999 }; return number.doubleValue / 1_000_000_000
}

// MARK: Which apps are open

let anyPage = URL(string: "https://example.com")!
func openApps() -> [NSRunningApplication] { NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !isNever(app: $0.bundleIdentifier) } }
/// Apps on this Mac that are not open, so that one can be opened when it is asked for.
func otherApps(than open: Set<String>) -> [[String: Any]] {
    let files = FileManager.default; let home = files.homeDirectoryForCurrentUser
    let places = [URL(fileURLWithPath: "/Applications"), URL(fileURLWithPath: "/Applications/Utilities"), URL(fileURLWithPath: "/System/Applications"), home.appendingPathComponent("Applications")]
    return places.flatMap { (try? files.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil)) ?? [] }.filter { $0.pathExtension == "app" }.compactMap { at in
        guard let id = Bundle(url: at)?.bundleIdentifier, !open.contains(id), !isNever(app: id) else { return nil }
        return ["name": at.deletingPathExtension().lastPathComponent, "id": id]
    }
}
/// Browsers, and apps made like one, describe their page only a few seconds after something that reads asks for it.
func isWebMade(_ app: URL) -> Bool {
    let main = Bundle(url: app)?.object(forInfoDictionaryKey: "NSPrincipalClass") as? String ?? ""
    let engine = app.appendingPathComponent("Contents/Frameworks/Chromium Embedded Framework.framework").path
    return main == "AtomApplication" || main == "BrowserCrApplication" || FileManager.default.fileExists(atPath: engine)
}
func browsers() -> Set<String> { Set(NSWorkspace.shared.urlsForApplications(toOpen: anyPage).compactMap { Bundle(url: $0)?.bundleIdentifier }) }

// MARK: Doing it

let given = CommandLine.arguments
let command = given.count > 1 ? given[1] : ""
func option(_ name: String) -> String? { guard let at = given.firstIndex(of: name), at + 1 < given.count else { return nil }; return given[at + 1] }

let once = NSLock() // the first answer counts
var leave: () -> Void = {} // puts everything back as it was found, whichever way this ends
/// The answer goes to a file the board made for it, which nobody else can open, or to the terminal.
func answer(_ result: [String: Any]) -> Never {
    once.lock(); leave(); if command == "watch" { if let path = option("--out") { _ = put(result, path) }; exit(0) }
    let data = (try? JSONSerialization.data(withJSONObject: result)) ?? Data("{}".utf8)
    guard let path = option("--out") else { FileHandle.standardOutput.write(data); exit(0) }
    let file = Darwin.open(path, O_WRONLY | O_TRUNC | O_NOFOLLOW); guard file >= 0 else { exit(2) }
    var about = stat()
    guard fstat(file, &about) == 0, about.st_uid == getuid(), about.st_mode & 0o077 == 0 else { exit(2) }
    FileHandle(fileDescriptor: file).write(data); close(file); exit(0)
}
/// While it follows an app, each answer is written to a new file that only this person can open, and then takes the place of the last one.
/// So the board never reads half of one.
func put(_ result: [String: Any], _ path: String) -> Bool {
    guard let data = try? JSONSerialization.data(withJSONObject: result) else { return false }
    let fresh = path + ".new"; unlink(fresh)
    let file = Darwin.open(fresh, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600); if file < 0 { return false }
    var whole = true
    do { try FileHandle(fileDescriptor: file).write(contentsOf: data) } catch { whole = false }
    close(file)
    return whole && rename(fresh, path) == 0
}
func problem(_ code: String, _ more: [String: Any] = [:]) -> Never { answer(["ok": false, "problem": code].merging(more) { a, _ in a }) }

/// The page that was asked for, wherever its address says "www." or carries more than was asked.
func isSame(_ shown: URL?, _ asked: URL) -> Bool { plainAddress(shown) == plainAddress(asked) && (asked.query == nil || shown?.query == asked.query) }
/// Or a part of it that the site went to by itself, as from "following" to "following/live".
func isWithin(_ shown: URL?, _ asked: URL) -> Bool { isSame(shown, asked) || (asked.path.count > 1 && plainAddress(shown).hasPrefix(plainAddress(asked) + "/")) }
func plainAddress(_ url: URL?) -> String { guard let url else { return "" }; let host = (url.host ?? "").replacingOccurrences(of: "www.", with: ""); return host + (url.path == "/" ? "" : url.path) }

/// Opens an app, or a page in it. It stays behind the others unless `front` says otherwise.
func open(_ app: URL, _ page: URL? = nil, front: Bool = false, wait: Double) {
    let how = NSWorkspace.OpenConfiguration(); how.activates = front; how.addsToRecentItems = false; let done = DispatchSemaphore(value: 0)
    if let page { NSWorkspace.shared.open([page], withApplicationAt: app, configuration: how) { _, _ in done.signal() } }
    else { NSWorkspace.shared.openApplication(at: app, configuration: how) { _, _ in done.signal() } }
    _ = done.wait(timeout: .now() + wait)
}

/// Reads an app once, after a step in it if there is one. With "act" it does what it was told to: see `work`. With "watch" it stays, and tells every change until the board has seen enough.
func read() -> Never {
    let born = Date(), follows = command == "watch" // that only looks: it opens, presses and brings forward nothing
    guard let id = option("--app") else { problem("no app") }
    if isNever(app: id) { problem("never") }
    let steps = hands ? stepsIn(option("--steps") ?? "[]") : []; guard let steps else { problem("no steps") }
    let page: URL? = follows || hands ? nil : option("--open").flatMap { URL(string: $0) }
    if let page, page.scheme != "https" || isNever(page: page) { problem("never") }
    guard AXIsProcessTrusted() else { problem("not allowed") }
    let find = { NSRunningApplication.runningApplications(withBundleIdentifier: id).first }
    guard let place = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { problem("not there") }
    let act: String? = follows || hands ? nil : option("--do"); quiet = among(neverPressed, id); if (act != nil || hands) && quiet { problem("not here") }
    // The board waits 75 seconds, and 30 for the way back. An app that hangs must not outlast that.
    let limit: Double = act == "back" ? 22 : hands ? 58 : 62
    if !follows { DispatchQueue.main.asyncAfter(deadline: .now() + limit) { problem("slow", did.isEmpty ? [:] : ["did": did]) } }
    let before = NSWorkspace.shared.frontmostApplication; var launched = false
    if find() == nil {
        if act != nil || quiet || follows || hands { problem("not open") }
        launched = true; open(place, page, wait: 15)
        for _ in 0..<40 where find() == nil { usleep(250_000) }
        usleep(1_500_000)
    }
    guard let app = find() else { problem("not open") }
    let name = app.localizedName ?? id, target = option("--name") ?? ""; var shown: NSPanel?
    if follows { DispatchQueue.main.async { let sign = label("Manifest is following \(name)"); DispatchQueue.main.asyncAfter(deadline: .now() + 3) { sign.orderOut(nil) } } }
    else { DispatchQueue.main.sync { shown = label(hands ? "Manifest is working in \(name)" : act == nil ? "Manifest is reading \(name)" : act == "type" ? "Manifest is searching in \(name)" : act == "back" ? "Manifest is going back in \(name)" : "Manifest is opening \(target.count > 40 ? String(target.prefix(40)) + "…" : target) in \(name)") } }
    _ = shown

    AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 2.5) // for everything that is asked, not for one element only
    let element = AXUIElementCreateApplication(app.processIdentifier)
    inBrowser = browsers().contains(id); webMade = inBrowser || isWebMade(place); let web = webMade
    // Browsers, and apps made like one, describe their pages only when something that reads asks them to. Put back afterwards, unless it was on:
    // then something else reads this app too. When that one ends first, the pages go silent, and it is asked for once more.
    let asks = ["AXManualAccessibility", "AXEnhancedUserInterface"]
    let were = asks.contains(where: { value(element, $0) as? Bool ?? false }); var mine = !were, asked = Date.distantPast
    func listen() {
        if Date().timeIntervalSince(asked) < 5 { return } // asking again within two seconds starts their own wait again
        if asked != Date.distantPast { mine = true }
        asked = Date(); for a in asks { AXUIElementSetAttributeValue(element, a as CFString, kCFBooleanTrue) }
    }
    var fronted = false, away = launched || page != nil // it was brought forward; the person's own app may be behind it
    func giveBack() {
        if menuOpen { return } // it would close
        guard away, let before, let front = NSWorkspace.shared.frontmostApplication, before.processIdentifier != app.processIdentifier else { return }
        let now = front.processIdentifier
        if now == app.processIdentifier || (fronted && now == before.processIdentifier) { away = false; if let its = before.bundleURL { open(its, front: true, wait: 5) } } // not when they went elsewhere
    }
    leave = { if mine { for a in asks { AXUIElementSetAttributeValue(element, a as CFString, kCFBooleanFalse) } }; giveBack() }
    listen()
    /// Never while somebody types or moves the mouse: what they type would land in this app.
    func comeForward() { if !fronted && untouched() > 3 { fronted = true; away = true; if let its = app.bundleURL { open(its, front: true, wait: 5) } } }

    let host = option("--site")
    let here = { (all: [Window]) -> [Window] in guard let host else { return all }; let mine = all.filter { site($0.page?.host) == site(host) }; return mine.isEmpty ? Array(all.prefix(1)) : mine }
    if hands { work(app, element, id, name, host, here, listen, born, steps) { fronted = true; away = true; if let its = app.bundleURL { open(its, front: true, wait: 3) } } }
    if follows { follow(app, element, id, name, host, here, listen) }

    let start = Date(); let gone = { Date().timeIntervalSince(start) }
    let room: Double = (page == nil ? 16 : 28) + (launched ? 12 : 0) + (act == nil ? 0 : 10)
    let end = min(start.addingTimeInterval(room), born.addingTimeInterval(54))
    if let page, !launched {
        var opened = false // the page may be on screen already. Then it is read where it is
        while gone() < 5 { let all = windows(of: element, until: Date().addingTimeInterval(1.5)); opened = all.contains { isSame($0.page, page) }; if opened || all.contains(where: { $0.inner > 0 }) { break }; usleep(400_000) }
        if !opened { open(place, page, wait: 10) }
    }
    // A step that was chosen from the last read: the same thing is looked up again by its name, and checked again here. And only while the
    // app still shows the page it was chosen on. When the person went elsewhere meanwhile, it stays there.
    let left = option("--still"); let there = { (all: [Window]) -> Bool in all.contains { left == ($0.page == nil ? $0.title : spot($0)) } }
    var stood: [Window]? // how it looked before the press
    if act == "back" {
        var all: [Window] = []
        while true { all = windows(of: element, until: Date().addingTimeInterval(6)); if !web || gone() > 8 || all.contains(where: { $0.inner > 0 }) { break }; listen(); usleep(400_000) }
        if !there(all) { answer(["ok": true, "app": name, "windows": [], "back": "moved on"]) }
        var match: Thing?; var much: Double = 0.59
        for t in all.flatMap({ $0.places }) where t.role == option("--role") && mayReturn(t) { let same: Double = t.name == target ? 2 : alike(t.name, target); if same > much { match = t; much = same } }
        guard let near = match else { problem("gone", ["app": name]) }
        let did = near.now || press(near); usleep(600_000)
        answer(["ok": did, "problem": "did not work", "app": name, "windows": [], "back": near.now ? "there already" : "pressed"])
    }
    if let act {
        let role = option("--role") ?? "", nth = Int(option("--nth") ?? "0") ?? 0
        var match: Thing?; var all: [Window] = []; var moved = false
        while match == nil && gone() < 9 {
            all = here(windows(of: element, until: Date().addingTimeInterval(6))); moved = left != nil && !there(all)
            if !moved { match = all.flatMap { $0.things }.first { $0.role == role && $0.name == target && $0.nth == nth } } // never another one of the same name
            if match == nil { if web && !all.contains(where: { $0.inner > 0 }) { listen() }; usleep(500_000) }
        }
        guard let thing = match else { problem(moved ? "moved on" : "gone", ["app": name]) }
        let text = (option("--text") ?? "").components(separatedBy: .newlines).joined(separator: " ")
        let did = act == "press" ? !thing.types && press(thing) : act == "type" ? type(String(text.prefix(80)), into: thing) : act == "scroll" ? reveal(thing) : false
        if !did { problem("did not work", ["app": name]) }
        if act == "press" { stood = all }; usleep(900_000)
    }

    let from = Date(); let waited = { Date().timeIntervalSince(from) }; var best: [Window] = []; var last = -1; var steady = 0
    while Date() < end {
        if fronted && away && untouched() < 1 { giveBack() } // they are back at the keyboard
        var now = windows(of: element, until: min(end, Date().addingTimeInterval(9)))
        if let page {
            let home = plainAddress(URL(string: "https://\(page.host ?? "")"))
            // Sites send people on to another address. It is taken as the answer only when the one that was asked for does not come:
            // first another page of the same site, then whatever is in front, such as a page to sign in.
            if let exact = now.first(where: { isWithin($0.page, page) }) { now = [exact] }
            else if waited() > 6, let near = now.first(where: { plainAddress($0.page).hasPrefix(home) }) { now = [near] }
            else { now = waited() > 9 ? Array(now.prefix(1)) : [] }
        }
        else { now = here(now) }
        let inner = now.reduce(0) { $0 + $1.inner }; let whole = now.reduce(0) { $0 + $1.letters }
        let letters = web && waited() < 7 ? inner : whole // the tabs of a browser are there long before its page
        if !now.isEmpty { best = now }; if web && inner == 0 { listen() }
        steady = last > 0 && abs(letters - last) <= last / 50 ? steady + 1 : 0; last = letters // counters and chats never stand quite still
        if sawBlocked && inner == 0 && waited() > 3 && page == nil { problem("never", ["app": name]) }
        // A window behind others may not draw what the press opened. If nothing seems to happen, it comes forward for a moment.
        let still = stood.map { !changed($0, now) } ?? false
        if still && waited() < 7 { if waited() > 3 { comeForward() }; usleep(600_000); continue }
        let enough = letters > (act == nil ? 300 : 60) && !now.contains { $0.loading }
        if enough && steady >= 1 && waited() > (page == nil ? 1.5 : 3) { break }
        // A window that is covered, or on another desktop, may not draw itself. It comes forward for a moment, and goes back.
        if waited() > (page == nil ? 5 : 9) && letters <= (act == nil ? 300 : 60) { comeForward() }
        if waited() > (page == nil ? 11 : 20) + (launched ? 10 : 0) { break }
        usleep(700_000)
    }
    if best.isEmpty { problem(sawBlocked ? "never" : sawPrivate ? "private" : "no window", ["app": name]) }
    answer(["ok": true, "app": name, "id": id, "windows": told(best)])
}
/// What the board gets of a window. Of one that is `hidden` only where it is.
func told(_ all: [Window], hidden: Bool = false) -> [[String: Any]] {
    return all.map { w -> [String: Any] in
        var out: [String: Any] = ["title": w.title, "tree": w.tree, "cut": w.cut]; if w.page != nil { out["page"] = spot(w) }
        if hidden { out["title"] = ""; out["tree"] = ["r": "Window"] }
        return out
    }
}

// MARK: Following an app

func awake() -> Double { return ProcessInfo.processInfo.systemUptime } // in seconds. The time the Mac sleeps does not count
func isLocked() -> Bool { return (CGSessionCopyCurrentDictionary() as? [String: Any])?["CGSSessionScreenIsLocked"] as? Bool ?? false }
/// The board has seen enough. Nothing of what the app showed is left behind, also when the board is no longer there to tidy up.
func finish() -> Never { once.lock(); leave(); if let file = option("--out") { unlink(file); unlink(file + ".new") }; exit(0) }
var kept: [Any] = [] // must stay as long as the app runs

/// Looks at an app about once a second, for hours, and writes down what it shows when that has changed. A plain loop: which changes apps
/// tell about by themselves is different in every app.
func follow(_ app: NSRunningApplication, _ element: AXUIElement, _ id: String, _ name: String, _ host: String?, _ here: @escaping ([Window]) -> [Window], _ listen: @escaping () -> Void) -> Never {
    guard let file = option("--out") else { problem("no file") }
    let wish: Double = Double(option("--every") ?? "1000") ?? 1000
    let every: Double = max(500, wish) / 1000
    signal(SIGTERM, SIG_IGN); let asked = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main); asked.setEventHandler { finish() }; asked.resume()
    // Without this macOS slows down an app that has no window. The Mac may still go to sleep.
    kept = [asked, ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Following an app")]

    var beat = 0, heard = awake()
    /// The board touches a file every three seconds for as long as it wants to know.
    func isWanted() -> Bool {
        var about = stat()
        if lstat(file + ".on", &about) != 0 { return beat == 0 && awake() - heard < 12 }
        if about.st_mtimespec.tv_sec != beat { beat = about.st_mtimespec.tv_sec; heard = awake() }
        return awake() - heard < 12
    }
    var sent = Data(), n = 0, unsure = 0.0, took = 0.0
    func look() {
        if app.isTerminated { problem("not open", ["app": name]) }; if !AXIsProcessTrusted() { problem("not allowed", ["app": name]) }
        if isLocked() { return } // nobody is looking, and pages stand still
        let start = awake(); sawPrivate = false; sawBlocked = false; sawSlow = false
        let all = windows(of: element, until: Date().addingTimeInterval(9)); let now = here(all); took = awake() - start
        let inner = now.reduce(0) { $0 + $1.inner }; let blocked = sawBlocked && inner == 0; let blank = webMade && inner == 0 && !blocked && !sawPrivate
        // An app that hangs, or a page that is loading, shows less than there is. That is believed only when it stays so.
        if blank { listen() }; if !sawSlow && !blank && !now.contains(where: { $0.loading }) { unsure = 0 } else if unsure == 0 { unsure = awake() }
        if unsure > 0 && awake() - unsure < 10 { return }
        // Where the person goes meanwhile is theirs: of a page on another site the board only gets to know that it is another one.
        let elsewhere = host != nil && !now.contains { site($0.page?.host) == site(host) }
        let why = blocked ? "never" : sawPrivate ? "private" : sawSlow ? "slow" : "no window"
        var out: [String: Any] = ["ok": true, "app": name, "id": id, "windows": told(now, hidden: elsewhere)]
        if now.isEmpty || blocked { out = ["ok": false, "app": name, "problem": why] } // not the end: the window may come back
        out["front"] = NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier
        guard let data = try? JSONSerialization.data(withJSONObject: out, options: [.sortedKeys]), data != sent else { return }
        n += 1; out["n"] = n; out["at"] = Int(Date().timeIntervalSince1970 * 1000)
        once.lock(); if put(out, file) { sent = data }; once.unlock()
    }
    while true {
        autoreleasepool { look() } // or hours of looking would fill the memory
        // Never more than a third of the time, however big the window is.
        let next = awake() + max(every - took, took * 2)
        while awake() < next { if !isWanted() { finish() }; usleep(100_000) }
    }
}

// MARK: Acting

/// What the board may use is marked here, and only for "act". Names come from what a thing says itself, then from its hint, from the words in it, and last
/// from the words beside it, because "tick Buy milk" is what people say. It works on the tree alone, so that a test can check it.
final class Part {
    var node: [String: Any]; let kids: [Part]; unowned(unsafe) var over: Part?; let at: Int?, types: Bool, role: String; var name = "", near = "", size = 1
    init(_ node: [String: Any]) {
        self.node = node; kids = (node["k"] as? [[String: Any]] ?? []).map(Part.init); at = node["#"] as? Int; types = node["x"] as? String == "type"; role = node["r"] as? String ?? ""
        for kid in kids { kid.over = self; size += kid.size }
    }
    var own: String { return (node["t"] as? String) ?? (node["d"] as? String) ?? "" }
    var isLoose: Bool { return ["Group", "Image", "StaticText", "Heading", "Cell", "Unknown"].contains(role) } // it can be pressed, but nothing about it says so
    var hasState: Bool { return ["CheckBox", "Switch", "RadioButton", "Slider", "Incrementor"].contains(role) } // its value is no words
    /// The words in it, without those of `skip`. `free`: also without the names of buttons and the like.
    func words(_ out: inout [String], skip: Part? = nil, free: Bool = false, top: Bool = false) {
        if self === skip || out.count > 12 { return }
        if !top {
            if free && at != nil && !types && !isLoose && role != "Row" { return }
            if let text = types ? node["v"] as? String : hasState ? own : (node["v"] as? String) ?? own, !text.isEmpty { out.append(text); return }
        }
        for kid in kids { kid.words(&out, skip: skip, free: free) }
    }
    func text(skip: Part? = nil, free: Bool = false, top: Bool = false) -> String { var out: [String] = []; words(&out, skip: skip, free: free, top: top); return tidy(out.joined(separator: " ")) }
    func has(_ kind: String) -> Bool { return (at != nil && role == kind) || kids.contains { $0.has(kind) } }
    func holdsMarked(_ name: String) -> Bool { return kids.contains { ($0.at != nil && $0.name == name) || $0.holdsMarked(name) } }

    /// The words beside a thing: of its row, or of the label next to it when there are several of its kind. Never those of another row.
    func beside() -> String {
        var child = self
        for _ in 0..<8 {
            guard let over = child.over, let i = over.kids.firstIndex(where: { $0 === child }) else { return "" }
            let wide = ["Window", "Sheet", "Dialog", "WebArea", "List", "Outline", "Table", "ScrollArea", "SplitGroup", "Menu", "TabGroup", "Toolbar"].contains(over.role)
            if wide || over.kids.contains(where: { $0 !== child && $0.has(role) }) {
                if wide && ["Row", "Cell"].contains(child.role) { return "" }
                for j in ["CheckBox", "RadioButton"].contains(role) ? [i + 1, i - 1] : [i - 1, i + 1] where over.kids.indices.contains(j) && !over.kids[j].has(role) { let text = over.kids[j].text(free: true); if !text.isEmpty { return text } }
                return ""
            }
            let text = over.text(skip: child, free: true, top: true); if !text.isEmpty { return text }
            let any = over.text(skip: child, top: true); if !any.isEmpty { return any }
            child = over
        }
        return ""
    }
    func call() {
        for kid in kids { kid.call() }
        guard at != nil else { return }
        let hint = node["h"] as? String ?? ""; near = beside()
        name = tidy(own); if name.isEmpty { name = tidy(hint) }
        if name.isEmpty && !types && !(isLoose && size > 60) { name = role == "PopUpButton" ? near : text(top: true) }
        if name.isEmpty && !(isLoose && size > 60) { name = near }
        if name.isEmpty { name = tidy(node["v"] as? String ?? "") }
        if hasState && ["0", "1", "2"].contains(name) { name = "" }
        if isLoose && holdsMarked(name) { name = "" } // the same thing once more, around itself
    }
    /// Gives the marks out, in the order in which it is read, and says which thing got which.
    func mark(_ count: Count, _ found: (Int, String, Int, String) -> Void) -> [String: Any] {
        var out = node; for key in ["#", "x", "h", "now"] { out[key] = nil }
        if types { let said = wordsIn(name); if !secrets.isDisjoint(with: said) || holds(said, secretPhrases) { out["v"] = nil; out["k"] = nil; return out } } // a secret, by the words beside it
        if let at, !name.isEmpty {
            let nth = count.next(role, name); out["p"] = name; out["n"] = nth; if types { out["a"] = "type" }; if node["now"] != nil { out["c"] = name }
            found(at, name, nth, near)
        }
        if !kids.isEmpty { out["k"] = kids.map { $0.mark(count, found) } }
        return out
    }
}
func tidy(_ text: String) -> String { return String(text.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(300)) }

struct Step { let act: String, role: String, name: String, nth: Int, text: String, add: Bool, key: String, with: [String], way: String, mouse: Bool, twice: Bool, to: [Step] } // `to`: where a drag ends, one or none
func stepsIn(_ json: String) -> [Step]? {
    guard let all = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [[String: Any]], all.count <= 40 else { return nil }
    return all.map(stepOf)
}
func stepOf(_ s: [String: Any]) -> Step {
    return Step(act: s["do"] as? String ?? "", role: s["role"] as? String ?? "", name: s["name"] as? String ?? "", nth: (s["nth"] as? NSNumber)?.intValue ?? 0, text: s["text"] as? String ?? "", add: s["add"] as? Bool ?? false, key: (s["key"] as? String ?? "").lowercased(), with: s["with"] as? [String] ?? [], way: s["way"] as? String ?? "", mouse: s["by"] as? String == "mouse", twice: s["twice"] as? Bool ?? false, to: (s["to"] as? [String: Any]).map { [stepOf($0)] } ?? [])
}
/// The thing a step means, looked up again. A step before it may have changed the list: a tick box goes away or gets another name, and the second one
/// is the first now. So it goes by which one it was at the start (`was`, one of `many` with that name) and what stood beside it. When in doubt it is gone.
func again(_ step: Step, _ was: (thing: Thing, many: Int)?, _ now: [Thing]) -> Thing? {
    let all = now.filter { $0.role == step.role && $0.name == step.name }
    guard let was else { return all.first { $0.nth == step.nth } }
    if all.count == 1 && was.many == 1 { return all[0] }
    let near = all.filter { $0.near == was.thing.near }
    if let it = near.first(where: { CFEqual($0.element, was.thing.element) }) { return it }
    if near.count == 1 && (!was.thing.near.isEmpty || all.count == was.many) { return near[0] }
    return all.count == was.many ? near.first { $0.nth == step.nth } : nil
}
/// Whether the person used the mouse or the keyboard just now. What was sent from here counts as use for macOS too, so that is left out.
func isPerson(idle: Double, sinceOwn: Double) -> Bool { return idle < 0.7 && idle + 0.1 < sinceOwn }

let keyCodes: [String: CGKeyCode] = ["return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53, "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121]
/// Which key gives a letter depends on the keyboard: "a" is somewhere else on a French one.
func keyCode(_ key: String) -> CGKeyCode? {
    if let code = keyCodes[key] { return code }
    guard key.count == 1, let letter = key.first, letter.isASCII, letter.isLetter || letter.isNumber else { return nil }
    let look = { () -> CGKeyCode? in
        guard let source = TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue(), let raw = TISGetInputSourceProperty(source, kTISPropertyUnicodeKeyLayoutData) else { return nil }
        let data = Unmanaged<CFData>.fromOpaque(raw).takeUnretainedValue() as Data
        return data.withUnsafeBytes { bytes -> CGKeyCode? in
            guard let layout = bytes.bindMemory(to: UCKeyboardLayout.self).baseAddress else { return nil }
            for shift in [UInt32(0), 2] { for code in UInt16(0)..<UInt16(51) { // digits need the shift key on some keyboards
                var dead: UInt32 = 0, chars = [UniChar](repeating: 0, count: 4), n = 0
                if UCKeyTranslate(layout, code, UInt16(kUCKeyActionDown), shift, UInt32(LMGetKbdType()), OptionBits(kUCKeyTranslateNoDeadKeysMask), &dead, 4, &n, &chars) == noErr, n == 1, String(utf16CodeUnits: chars, count: 1) == key { return code }
            } }
            return nil
        }
    }
    return Thread.isMainThread ? look() : DispatchQueue.main.sync(execute: look) // macOS allows this only there
}
func flags(_ with: [String]) -> CGEventFlags { var all: CGEventFlags = []; for (name, flag) in [("cmd", CGEventFlags.maskCommand), ("shift", .maskShift), ("alt", .maskAlternate), ("ctrl", .maskControl)] where with.contains(name) { all.insert(flag) }; return all }
func isSecret(_ element: AXUIElement) -> Bool {
    if value(element, kAXSubroleAttribute) as? String == "AXSecureTextField" || value(element, kAXRoleAttribute) as? String == "AXSecureTextField" { return true }
    let said = wordsIn([kAXTitleAttribute, kAXDescriptionAttribute, kAXPlaceholderValueAttribute].compactMap { value(element, $0) as? String }.joined(separator: " ")); return !secrets.isDisjoint(with: said) || holds(said, secretPhrases)
}
func frame(_ element: AXUIElement) -> CGRect? {
    var at = CGPoint.zero, size = CGSize.zero
    guard let a = value(element, kAXPositionAttribute), let b = value(element, kAXSizeAttribute), CFGetTypeID(a) == AXValueGetTypeID(), CFGetTypeID(b) == AXValueGetTypeID(), AXValueGetValue(a as! AXValue, .cgPoint, &at), AXValueGetValue(b as! AXValue, .cgSize, &size), size.width > 0, size.height > 0 else { return nil }
    return CGRect(origin: at, size: size)
}
func element(_ from: AXUIElement, _ name: String) -> AXUIElement? { guard let v = value(from, name), CFGetTypeID(v) == AXUIElementGetTypeID() else { return nil }; return (v as! AXUIElement) }
/// Whether `one` is `other` or lies in it.
func isIn(_ one: AXUIElement, _ other: AXUIElement) -> Bool { var now: AXUIElement? = one; for _ in 0..<40 { guard let it = now else { return false }; if CFEqual(it, other) { return true }; now = element(it, kAXParentAttribute) }; return false }
func canSet(_ element: AXUIElement, _ name: String) -> Bool { var can = DarwinBoolean(false); return AXUIElementIsAttributeSettable(element, name as CFString, &can) == .success && can.boolValue }

/// The one mouse button. Whoever ends this, also the time limit on another thread, lets it go first, and after that nothing presses it again.
final class Mouse {
    /// Sends one event. A test puts its own in here.
    var send: (CGEventType, CGPoint, Int) -> Void = { kind, at, times in
        let event = CGEvent(mouseEventSource: CGEventSource(stateID: .privateState), mouseType: kind, mouseCursorPosition: at, mouseButton: [.rightMouseDown, .rightMouseUp].contains(kind) ? .right : .left)
        event?.flags = []; if kind != .mouseMoved { event?.setIntegerValueField(.mouseEventClickState, value: Int64(times)) }; event?.post(tap: .cghidEventTap)
    }
    var put: (CGPoint) -> Void = { CGWarpMouseCursorPosition($0) }
    private let lock = NSLock(); private var start: CGPoint?, back = CGPoint.zero, right = false, times = 1, moved = false, over = false
    func move(to: CGPoint) { lock.lock(); defer { lock.unlock() }; if !over && start == nil { send(.mouseMoved, to, 0) } }
    func down(_ at: CGPoint, back: CGPoint, right: Bool = false, times: Int = 1) -> Bool {
        lock.lock(); defer { lock.unlock() }; if over || start != nil { return false }
        start = at; self.back = back; self.right = right; self.times = times; moved = false; send(right ? .rightMouseDown : .leftMouseDown, at, times); return true
    }
    func drag(to: CGPoint) -> Bool { lock.lock(); defer { lock.unlock() }; if start == nil { return false }; moved = true; send(.leftMouseDragged, to, times); return true }
    /// Lets go at `at`, or where it went down: then nothing is dropped anywhere. False when it was let go already.
    @discardableResult func up(_ at: CGPoint? = nil) -> Bool {
        lock.lock(); defer { lock.unlock() }; guard let from = start else { return false }
        if at == nil && moved { send(.leftMouseDragged, from, times); usleep(20_000) }
        send(right ? .rightMouseUp : .leftMouseUp, at ?? from, times); start = nil; return true
    }
    func end() { let held = up(); lock.lock(); over = true; lock.unlock(); if held { usleep(30_000); put(back) } }
}
let mouse = Mouse()
/// The small steps of a drag. An app takes a jump for no drag at all.
func way(_ a: CGPoint, _ b: CGPoint) -> [CGPoint] { return (1...12).map { let part = CGFloat($0) / 12; return CGPoint(x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part) } }
/// Whether the pointer is where nothing from here has put it. The last event may still be on its way, so the place before it counts too.
func isElsewhere(_ now: CGPoint, _ mine: [CGPoint]) -> Bool { return !mine.contains { hypot($0.x - now.x, $0.y - now.y) < 4 } }
/// Which window of which app lies at a point. macOS says so itself, also while the app is busy with a drag and answers nothing.
func windowAt(_ point: CGPoint) -> [Int] {
    for w in CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? [] {
        guard w[kCGWindowLayer as String] as? Int == 0, let raw = w[kCGWindowBounds as String] as? [String: Any], let box = CGRect(dictionaryRepresentation: raw as CFDictionary), box.contains(point) else { continue }
        return [w[kCGWindowNumber as String] as? Int ?? 0, w[kCGWindowOwnerPID as String] as? Int ?? 0]
    }
    return []
}
/// How often a key or the wheel was used. During a drag nothing from here does that, so more of it is the person.
func otherUse() -> UInt32 { return [CGEventType.keyDown, .flagsChanged, .scrollWheel].reduce(0) { $0 &+ CGEventSource.counterForEventType(.combinedSessionState, eventType: $1) } }

/// Does the steps of one task in one app. First by asking the app, which moves nothing. A real click or key only when that does not work or the step asks for it, only in the window
/// that was read, and never while the person uses the mouse or the keyboard. What an app has taken is not done a second time: it may have sent something.
final class Hands {
    let pid: pid_t, app: AXUIElement, web: Bool, forward: () -> Void
    var own = Date.distantPast
    init(pid: pid_t, app: AXUIElement, web: Bool, forward: @escaping () -> Void) { self.pid = pid; self.app = app; self.web = web; self.forward = forward }
    typealias Bad = String // nil: it is done

    private var isBusy: Bool { return isPerson(idle: untouched(), sinceOwn: Date().timeIntervalSince(own)) }
    private func isCalm() -> Bool { for _ in 0..<20 { if !isBusy { return true }; usleep(150_000) }; return false }
    private var isFront: Bool { return NSWorkspace.shared.frontmostApplication?.processIdentifier == pid }
    private func has(_ window: Window) -> Bool { guard let now = element(app, kAXFocusedWindowAttribute) else { return false }; return CFEqual(now, window.element) || isIn(now, window.element) } // or a sheet on it
    /// The window in front, with the keyboard in it. Not one with a page nobody may use.
    private func bring(_ window: Window) -> Bad? {
        if window.shut { return "did not work" }; if !isCalm() { return "person" }
        if !isFront || !has(window) {
            AXUIElementSetAttributeValue(window.element, kAXMainAttribute as CFString, kCFBooleanTrue); AXUIElementPerformAction(window.element, kAXRaiseAction as CFString)
            if !isFront { forward() }
            for _ in 0..<15 where !isFront || !has(window) { usleep(100_000) }
        }
        return isBusy ? "person" : isFront && has(window) ? nil : "did not work"
    }
    private func send(_ event: CGEvent?) -> Bool { guard let event else { return false }; event.postToPid(pid); own = Date(); return true } // to this app and to no other
    private func key(_ code: CGKeyCode, _ with: CGEventFlags) -> Bool {
        let source = CGEventSource(stateID: .privateState); var good = true
        for down in [true, false] { let event = CGEvent(keyboardEventSource: source, virtualKey: code, keyDown: down); event?.flags = with; good = send(event) && good; usleep(15_000) }
        return good
    }
    /// The middle of a thing, once it is sure that this very thing is there and nothing lies over it.
    private func middle(_ thing: Thing) -> CGPoint? {
        guard let box = frame(thing.element) else { return nil }
        let middle = CGPoint(x: box.midX, y: box.midY); var hit: AXUIElement?
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(middle.x), Float(middle.y), &hit) == .success, let hit, isIn(hit, thing.element) else { return nil }
        return middle
    }
    /// Clicks on the middle of a thing and puts the pointer back.
    private func click(_ thing: Thing, _ window: Window, right: Bool = false, twice: Bool = false) -> Bad? {
        if let bad = bring(window) { return bad }
        AXUIElementPerformAction(thing.element, "AXScrollToVisible" as CFString); usleep(150_000)
        if frame(thing.element) == nil { return "gone" }
        guard let middle = middle(thing) else { return "did not work" }
        if isBusy { return "person" }; guard isFront, has(window), let back = CGEvent(source: nil)?.location else { return "did not work" }
        mouse.move(to: middle); own = Date(); usleep(30_000)
        for times in twice ? [1, 2] : [1] {
            guard mouse.down(middle, back: back, right: right, times: times) else { return "did not work" }
            own = Date(); usleep(30_000); mouse.up(middle); own = Date(); usleep(30_000)
        }
        mouse.put(back); own = Date(); return nil
    }
    /// Takes one thing to another. When anything is not as it was, it lets go where it began.
    func drag(_ thing: Thing, _ window: Window, to: Thing, _ other: Window) -> Bad? {
        if other.shut || CFEqual(thing.element, to.element) { return "did not work" }
        if let bad = bring(window) { return bad }
        if middle(thing) == nil || middle(to) == nil { for one in [thing, to] { AXUIElementPerformAction(one.element, "AXScrollToVisible" as CFString); usleep(200_000) } }
        guard let a = middle(thing), let b = middle(to) else { return "gone" } // not both in view
        let under = [windowAt(a), windowAt(b)]; guard under.allSatisfy({ $0.last == Int(pid) }) else { return "did not work" }
        if isBusy { return "person" }; guard isFront, has(window), let back = CGEvent(source: nil)?.location else { return "did not work" }
        mouse.move(to: a); own = Date(); usleep(60_000)
        var mine = [a, back], used = otherUse()
        let wrong = { () -> Bad? in
            let now = CGEvent(source: nil)?.location ?? a
            if isElsewhere(now, mine) || otherUse() != used || self.isBusy { return "person" }
            return self.isFront && [windowAt(a), windowAt(b)] == under ? nil : "did not work"
        }
        if let bad = wrong() { return bad }
        used = otherUse(); guard mouse.down(a, back: back) else { return "did not work" }
        own = Date(); usleep(150_000)
        /// Back to the start. The pointer goes where the person has it, when it was them.
        let stop = { (bad: Bad) -> Bad in let now = CGEvent(source: nil)?.location ?? back; mouse.up(); self.own = Date(); usleep(30_000); mouse.put(bad == "person" && isElsewhere(now, mine) ? now : back); self.own = Date(); return bad }
        for point in way(a, b) + [b, b, b, b] { // the last ones are the rest over it: many lists make room only then
            if let bad = wrong() { return stop(bad) }
            guard mouse.drag(to: point) else { return "did not work" }
            own = Date(); mine = [point, mine[0]]; usleep(point == b ? 100_000 : 25_000)
        }
        if let bad = wrong() { return stop(bad) }
        guard mouse.up(b) else { return "did not work" }
        own = Date(); usleep(60_000); mouse.put(back); own = Date(); return nil
    }

    private func state(_ thing: Thing) -> Int? { return (value(thing.element, kAXValueAttribute) as? NSNumber)?.intValue }
    /// Waits until a tick box or the like stands differently, or is gone from the list, which is what many lists do with what is done.
    private func turned(_ thing: Thing, from: Int?) -> Bool {
        for _ in 0..<14 { usleep(150_000); var now: CFTypeRef?; let got = AXUIElementCopyAttributeValue(thing.element, kAXValueAttribute as CFString, &now); if got == .invalidUIElement || (got == .success && (now as? NSNumber)?.intValue != from) { return true } }
        return false
    }
    /// `isThere`: whether it is still in the list. A list may give the place of a thing that is done to the next one, and that one must not be clicked.
    func press(_ thing: Thing, _ window: Window, mouse: Bool = false, twice: Bool = false, _ isThere: () -> Bool) -> Bad? {
        let ticks = ["AXCheckBox", "AXSwitch"].contains(thing.role) // these are read back, and a second click would undo the first
        if (mouse || twice) && !ticks { return (value(thing.element, kAXEnabledAttribute) as? Bool) == false ? "did not work" : click(thing, window, twice: twice) }
        if thing.types && !["AXComboBox", "AXTextField", "AXTextArea"].contains(thing.role) { return "did not work" }
        if (value(thing.element, kAXEnabledAttribute) as? Bool) == false { return "did not work" }
        if thing.types { AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue); usleep(150_000); return hasFocus(thing) ? nil : click(thing, window) }
        let can = actions(thing.element).contains("AXPress")
        if ["AXCheckBox", "AXSwitch", "AXRadioButton"].contains(thing.role), let from = state(thing) {
            if thing.role == "AXRadioButton" && from == 1 { return nil }
            if can {
                let result = AXUIElementPerformAction(thing.element, kAXPressAction as CFString)
                if turned(thing, from: from) || !isThere() { return nil }
                if result == .cannotComplete { return "did not work" } // it is busy, and may still do it. A second time would undo it
            }
            if let bad = click(thing, window) { return bad }
            return turned(thing, from: from) || !isThere() ? nil : "did not work"
        }
        if thing.role == "AXRow" && !(thing.web && can) {
            AXUIElementSetAttributeValue(thing.element, kAXSelectedAttribute as CFString, kCFBooleanTrue); usleep(150_000)
            if value(thing.element, kAXSelectedAttribute) as? Bool == true { return nil }
        }
        if can { let result = AXUIElementPerformAction(thing.element, kAXPressAction as CFString); if result == .success || result == .cannotComplete { return nil }; if result == .invalidUIElement { return "gone" } } // it may answer late, as with a menu that is open now
        return click(thing, window)
    }
    func menu(_ thing: Thing, _ window: Window, _ isOpen: () -> Bool) -> Bad? {
        if actions(thing.element).contains(kAXShowMenuAction) { AXUIElementPerformAction(thing.element, kAXShowMenuAction as CFString); usleep(500_000); if isOpen() { return nil } }
        return click(thing, window, right: true)
    }

    private func hasFocus(_ thing: Thing) -> Bool { guard let now = element(app, kAXFocusedUIElementAttribute) else { return false }; return isIn(now, thing.element) }
    private func said(_ thing: Thing) -> String { let v = value(thing.element, kAXValueAttribute); return (v as? String) ?? (v as? NSAttributedString)?.string ?? "" }
    static func plain(_ text: String) -> String { return text.unicodeScalars.filter { !["\u{200B}", "\u{FEFF}"].contains($0) }.reduce(into: "") { $0.unicodeScalars.append($1) }.split(whereSeparator: \.isWhitespace).joined(separator: " ") }
    /// Whether a box says now what it should.
    static func took(_ now: String, _ was: String, _ text: String, add: Bool) -> Bool { let now = plain(now), text = plain(text); return add ? now != plain(was) && now.hasSuffix(text) : now == text }
    func type(_ given: String, add: Bool, into thing: Thing, _ window: Window) -> Bad? {
        guard thing.types, !isSecret(thing.element) else { return "did not work" }
        if ["AXSlider", "AXIncrementor"].contains(thing.role) {
            guard let number = Double(given) else { return "did not work" }
            AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, number as CFNumber); usleep(250_000)
            return abs(((value(thing.element, kAXValueAttribute) as? NSNumber)?.doubleValue ?? .infinity) - number) < 0.51 ? nil : "did not work"
        }
        let text = thing.role == "AXTextArea" ? given : given.components(separatedBy: .newlines).joined(separator: " "), was = said(thing); if add && text.isEmpty { return nil }
        AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue); usleep(80_000)
        let done = { () -> Bool in for _ in 0..<4 { usleep(120_000); if Hands.took(self.said(thing), was, text, add: add) { return true } }; return false }
        // At the end, what is there already stays as it is, with its links and its bold words. Only a plain box is written as a whole.
        if add && !Hands.plain(was).isEmpty {
            var end = CFRange(location: was.utf16.count, length: 0)
            if let range = AXValueCreate(.cfRange, &end), AXUIElementSetAttributeValue(thing.element, kAXSelectedTextRangeAttribute as CFString, range) == .success, AXUIElementSetAttributeValue(thing.element, kAXSelectedTextAttribute as CFString, text as CFString) == .success, done() { return nil }
            if said(thing) == was && !(thing.web && thing.role == "AXTextArea") && AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, (was + text) as CFString) == .success && done() { return nil }
        } else if AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, text as CFString) == .success && done() { return nil }
        if add && said(thing) != was { return "did not work" } // half of it is there. Once more would be too much
        // With real keys, once the box surely has the keyboard.
        if let bad = bring(window) { return bad }
        if !hasFocus(thing) { AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue); usleep(200_000) }
        if !hasFocus(thing) { if let bad = click(thing, window) { return bad }; usleep(200_000) }
        let mine = { () -> Bad? in self.isBusy ? "person" : self.isFront && self.has(window) && self.hasFocus(thing) ? nil : "did not work" }
        if let bad = mine() { return bad }
        if add { _ = key(125, .maskCommand); _ = key(124, .maskCommand) } else if let a = keyCode("a") { _ = key(a, .maskCommand); if text.isEmpty { _ = key(51, []) } }
        for (i, line) in text.components(separatedBy: "\n").enumerated() {
            if i > 0 { if let bad = mine() { return bad }; _ = key(36, .maskShift) } // alone, this key sends the message in a chat
            var rest = Substring(line)
            while !rest.isEmpty {
                if let bad = mine() { return bad }
                let part = Array(String(rest.prefix(12)).utf16); rest = rest.dropFirst(12)
                for down in [true, false] { let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: 0, keyDown: down); event?.flags = []; event?.keyboardSetUnicodeString(stringLength: part.count, unicodeString: part); _ = send(event) }
                usleep(20_000)
            }
        }
        return done() ? nil : "did not work"
    }
    func key(_ step: Step, _ window: Window) -> Bad? {
        guard let code = keyCode(step.key) else { return "did not work" }
        if let bad = bring(window) { return bad }
        if let now = element(app, kAXFocusedUIElementAttribute), isSecret(now) { return "did not work" }
        return key(code, flags(step.with)) ? nil : "did not work"
    }
    /// About one page further. By the bar at the side when there is one, else with the wheel of the mouse over the middle of the window.
    func scroll(up: Bool, _ window: Window) -> Bad? {
        var best: (bar: AXUIElement, by: Double, size: CGFloat)?, line = [window.element], seen = 0
        while !line.isEmpty && seen < 500 {
            let one = line.removeFirst(); seen += 1; let role = value(one, kAXRoleAttribute) as? String ?? ""; if ["AXRow", "AXWebArea", "AXMenu"].contains(role) { continue }
            let kids = value(one, kAXChildrenAttribute) as? [AXUIElement] ?? []; line += kids
            if role == "AXScrollArea", let bar = element(one, kAXVerticalScrollBarAttribute), let box = frame(one), let all = kids.compactMap({ frame($0)?.height }).max(), all > box.height + 2, box.width * box.height > best?.size ?? 0 { best = (bar, Double(box.height * 0.85 / (all - box.height)), box.width * box.height) }
        }
        if let best, let was = (value(best.bar, kAXValueAttribute) as? NSNumber)?.doubleValue {
            let to = max(0, min(1, was + (up ? -best.by : best.by))); if abs(to - was) < 0.0001 { return nil } // at the end already
            AXUIElementSetAttributeValue(best.bar, kAXValueAttribute as CFString, to as CFNumber); usleep(150_000)
            if abs(((value(best.bar, kAXValueAttribute) as? NSNumber)?.doubleValue ?? was) - was) > 0.0001 { return nil }
        }
        if let bad = bring(window) { return bad }
        guard let box = frame(window.element), let back = CGEvent(source: nil)?.location else { return "did not work" }
        let middle = CGPoint(x: box.midX, y: box.midY); var hit: AXUIElement?, whose: pid_t = 0
        guard AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(middle.x), Float(middle.y), &hit) == .success, let hit, AXUIElementGetPid(hit, &whose) == .success, whose == pid else { return "did not work" }
        if isBusy { return "person" }
        CGWarpMouseCursorPosition(middle); own = Date(); usleep(40_000)
        for _ in 0..<8 { let event = CGEvent(scrollWheelEvent2Source: CGEventSource(stateID: .privateState), units: .pixel, wheelCount: 1, wheel1: Int32(box.height * 0.1) * (up ? 1 : -1), wheel2: 0, wheel3: 0); event?.location = middle; event?.post(tap: .cghidEventTap); own = Date(); usleep(15_000) }
        CGWarpMouseCursorPosition(back); own = Date(); return nil
    }
}

var did: [[String: Any]] = [] // how each step went
/// Reads an app, does the steps one after the other, and answers with how each one went and what the app shows then.
func work(_ app: NSRunningApplication, _ element: AXUIElement, _ id: String, _ name: String, _ host: String?, _ here: ([Window]) -> [Window], _ listen: () -> Void, _ born: Date, _ steps: [Step], _ forward: @escaping () -> Void) -> Never {
    let hand = Hands(pid: app.processIdentifier, app: element, web: webMade, forward: forward), end = born.addingTimeInterval(50)
    /// What the app shows, once its page is there. `first`: a page describes itself only a few seconds after it is asked to.
    func look(_ patience: Double, first: Bool = false) -> [Window] {
        let from = Date(); var last = -1
        while true {
            if app.isTerminated { problem("not open", ["app": name]) }
            sawPrivate = false; sawBlocked = false; sawSlow = false
            let all = windows(of: element, until: min(born.addingTimeInterval(56), Date().addingTimeInterval(6))), inner = all.reduce(0) { $0 + $1.inner }, letters = all.reduce(0) { $0 + $1.letters }
            let steady = !first || (last >= 0 && abs(letters - last) <= last / 50); last = letters
            if !all.isEmpty && (!webMade || inner > 0 || sawBlocked) && steady && !all.contains(where: { $0.loading }) { return all }
            if Date().timeIntervalSince(from) > patience || Date() > end { return all }
            if webMade && inner == 0 { listen() }; usleep(300_000)
        }
    }
    /// Only where the step belongs: never in a window that shows another site.
    func mine(_ all: [Window]) -> [Window] { guard let host else { return all }; return all.filter { site($0.page?.host) == site(host) || ($0.isMenu && $0.page == nil) } }
    var all = look(9, first: true)
    if all.isEmpty { problem(sawBlocked ? "never" : sawPrivate ? "private" : sawSlow ? "slow" : "no window", ["app": name]) }
    if sawBlocked && all.allSatisfy({ $0.inner == 0 }) { problem("never", ["app": name]) }
    let start = mine(all).flatMap { $0.things }
    let first = { (step: Step) -> (thing: Thing, many: Int)? in let same = start.filter { $0.role == step.role && $0.name == step.name }; return same.first { $0.nth == step.nth }.map { ($0, same.count) } }
    let was = steps.map(first), ends = steps.map { $0.to.first.flatMap(first) }
    let before = leave; leave = { mouse.end(); before() } // whatever ends this, no button stays down
    signal(SIGTERM, SIG_IGN); let asked = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main); asked.setEventHandler { once.lock(); leave(); exit(1) }; asked.resume() // also when the board ends it
    var fresh = true, last: AXUIElement? // the window of the step before
    for (i, step) in steps.enumerated() {
        if Date() > end { break } // what is not in the answer was not tried
        var bad: String?
        if i == 0, let left = option("--still"), !all.contains(where: { left == ($0.page == nil ? $0.title : spot($0)) }) { bad = "moved on" }
        else if step.act == "wait" { usleep(1_000_000) }
        else {
            let from = Date(); var found: (Thing, Window)?, target: (Thing, Window)?; let named = !step.role.isEmpty || !step.name.isEmpty
            while true {
                if !fresh { all = look(3) }; fresh = false
                if !named { break }
                let find = { (step: Step, was: (thing: Thing, many: Int)?) -> (Thing, Window)? in
                    guard let thing = again(step, was, mine(all).flatMap { $0.things }), let window = mine(all).first(where: { $0.things.contains { CFEqual($0.element, thing.element) } }) else { return nil }
                    return (thing, window)
                }
                found = find(step, was[i]); target = step.to.first.flatMap { find($0, ends[i]) }
                if found != nil && (step.act != "drag" || step.to.isEmpty || target != nil) { break }
                if Date().timeIntervalSince(from) > 4 || Date() > end { break }; usleep(300_000)
            }
            let near = mine(all).filter { !$0.isMenu }, window = near.first { w in last.map { CFEqual($0, w.element) } ?? false } ?? near.first
            if mine(all).isEmpty { bad = "moved on" }
            else if named { if let (thing, window) = found {
                let host = window.isMenu ? near.first ?? window : window; last = host.element
                switch step.act {
                case "press":
                    let same = { (all: [Window]) -> Int in mine(all).flatMap { $0.things }.filter { $0.role == thing.role && $0.name == thing.name && $0.near == thing.near }.count }, before = same(all)
                    bad = hand.press(thing, host, mouse: step.mouse, twice: step.twice) { let now = look(1); return now.isEmpty || same(now) >= before }
                case "type": bad = hand.type(step.text, add: step.add, into: thing, host)
                case "drag": if let (to, other) = target { bad = hand.drag(thing, host, to: to, other) } else { bad = step.to.isEmpty ? "did not work" : "gone" }
                case "scroll": bad = reveal(thing) ? nil : "did not work"
                case "menu": let before = all; bad = hand.menu(thing, host) { let now = look(1); return now.contains { $0.isMenu || $0.hasMenu } || changed(before, now) }
                default: bad = "did not work"
                }
            } else { bad = "gone" } }
            else if let window { bad = step.act == "key" ? hand.key(step, window) : step.act == "scroll" && ["up", "down"].contains(step.way) ? hand.scroll(up: step.way == "up", window) : "did not work" }
            else { bad = "moved on" }
            usleep(300_000)
        }
        fresh = false
        did.append(bad == nil ? ["ok": true] : ["ok": false, "problem": bad!]); if bad != nil { break }
    }
    if !did.isEmpty { all = look(3) }
    menuOpen = all.contains { $0.isMenu || $0.hasMenu }
    if all.isEmpty && did.isEmpty { problem("no window", ["app": name]) }
    answer(["ok": true, "app": name, "id": id, "windows": told(mine(all).isEmpty ? here(all) : mine(all)), "did": did])
}

// MARK: Starting

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
switch command {
case "list":
    let web = browsers(); let usual = NSWorkspace.shared.urlForApplication(toOpen: anyPage).flatMap { Bundle(url: $0)?.bundleIdentifier }
    answer(["ok": true, "others": otherApps(than: Set(NSWorkspace.shared.runningApplications.compactMap { $0.bundleIdentifier })), "apps": openApps().map { a -> [String: Any] in ["name": a.localizedName ?? "", "id": a.bundleIdentifier ?? "", "browser": web.contains(a.bundleIdentifier ?? ""), "usual": a.bundleIdentifier == usual] }])
case "check":
    answer(["ok": true, "allowed": AXIsProcessTrusted()])
case "ask":
    // Shows macOS's own question, then waits a while for the person to turn it on.
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    if AXIsProcessTrustedWithOptions(options) { answer(["ok": true, "allowed": true]) }
    let until = Date().addingTimeInterval(240)
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in if AXIsProcessTrusted() || Date() > until { answer(["ok": true, "allowed": AXIsProcessTrusted()]) } }
    app.run()
case "read", "watch", "act":
    hands = command == "act"
    // Pages can be nested very deep, so this gets more room than a thread usually has.
    let work = Thread { read() }; work.stackSize = 32 << 20; work.qualityOfService = command == "watch" ? .utility : .userInitiated; work.start()
    app.run()
default:
    print("This small app belongs to Manifest. It reads other apps' windows when you ask the board to."); exit(0)
}
