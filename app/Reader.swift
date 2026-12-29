// Manifest Reader: finds things in other apps for the board, and does things in them, when the person asks for it.
//
// Two ways, kept apart on purpose. To look something up ("read", "watch") it opens an app, goes to a page in it, searches, and tells the board which words
// the window shows. There it is made not to do things: `mayPress` lets a button through only when its name is known to lead somewhere, refuses whatever
// sends, buys, changes or deletes, and it types only into search boxes. No mouse moves and no key is pressed.
//
// To do something ("act", "serve") it can use an app as the person can: press any button, tick, write into any box, use keys and the right-click menu. That can
// send, change and delete things. It happens only for a task the person gave the board, step by step, and the board (server/) asks them before it sends,
// pays or deletes; this file does not know what a step means and cannot ask. It asks the app first, which moves nothing. When that does not work, and
// for keys, a double click or a drag, it brings the window forward and uses the mouse or the keyboard for a moment. It stops when the person uses them,
// and a drag is then let go where it began. A sign on the screen says that it is working.
//
// With "serve" it stays and does one step after the other in a window that lies beneath the board. That window is never brought forward, and the pointer
// is left alone: what the app does not do when it is asked goes as a click or a key straight to that one window. See "Staying".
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
/// Of those, the ones that hold a secret: saved passwords, cards and addresses, and whatever an extension shows. When it stays, the reader leaves out only these, and works in the others as in any page.
func isSecret(page url: URL) -> Bool {
    if isNever(page: url) { return true }; guard isBrowsersOwn(url) || url.scheme == "about" else { return false }
    if ["chrome-extension", "moz-extension", "safari-web-extension", "extension", "devtools", "view-source"].contains(url.scheme ?? "") { return true }
    let said = Set(wordsIn([url.host, url.path, url.query, url.fragment].compactMap { $0 }.joined(separator: " "))); return !said.isDisjoint(with: secretPages) || url.absoluteString.lowercased().contains("password")
}
let secretPages = setOf("password passwords passkey passkeys payment payments autofill autofillprivate addresses logins login credentials wallet certificates cards creditcards")
func isNever(page url: URL) -> Bool { let host = (url.host ?? "").lowercased(); return neverSites.contains { host == $0 || host.hasSuffix("." + $0) } }

// MARK: What may be pressed

/// Apps where a press can change the Mac itself, run something, call somebody or pay. They are read when they are open, and never opened or pressed.
let neverPressed = ["com.apple.systempreferences", "com.apple.terminal", "com.googlecode.iterm2", "dev.warp", "com.mitchellh.ghostty", "net.kovidgoyal.kitty", "org.alacritty", "io.alacritty", "com.github.wez.wezterm", "co.zeit.hyper", "org.tabby", "com.apple.activitymonitor", "com.apple.diskutility", "com.apple.installer", "com.apple.migrateassistant", "com.apple.wallet", "com.apple.scripteditor2", "com.apple.automator", "com.apple.shortcuts", "com.apple.appstore", "com.apple.mobilephone", "com.apple.facetime", "com.apple.home", "com.parallels", "com.vmware", "com.utmapp", "com.ledger", "io.trezor"]
/// What the reader that stays never works in either: these install something, move a whole Mac, or hold money. In the others the board asks before a risky step (server/careful.mjs).
let neverHands = ["com.apple.installer", "com.apple.migrateassistant", "com.apple.wallet", "com.ledger", "io.trezor"]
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
final class Count { var asked = 0, spent = 0.0, menus: [AXUIElement] = [], secret: [Int] = []; private var seen: [String: Int] = [:]; func next(_ role: String, _ name: String) -> Int { let key = role + " " + name; let n = seen[key] ?? 0; seen[key] = n + 1; return n } }
struct Thing { let role: String; let name: String; let nth: Int; let types: Bool; let element: AXUIElement; var now = false; var web = false; var listed = false; var near = ""; var sign: Sign?; var isByValue = false }
/// By what a thing is known again without reading the whole window: the elements that gave it its name, and the words in them.
struct Sign { let parts: [AXUIElement], words: [String]; var isAlone = false } // `isAlone`: without what stands beside it, so only good for a name that nothing else has
/// An element as something that can be looked up. macOS says which two are the same.
struct Ref: Hashable { let element: AXUIElement; init(_ element: AXUIElement) { self.element = element }; static func == (a: Ref, b: Ref) -> Bool { return CFEqual(a.element, b.element) }; func hash(into hasher: inout Hasher) { hasher.combine(CFHash(element)) } }
/// What each element can do, for as long as the reader stays: asking all of them again takes most of the time of a look.
var kinds: [Ref: (kind: String?, at: Double)] = [:], keepsKinds = false

let most = (nodes: 24_000, letters: 160_000, depth: 250)
let wanted = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXURLAttribute, kAXChildrenAttribute, "AXARIACurrent", kAXSelectedAttribute, kAXEnabledAttribute] as [String]
let skipped: Set<String> = ["AXMenuBar", "AXScrollBar", "AXColumn", "AXSecureTextField", "AXGrowArea", "AXSplitter", "AXRuler"]
let nowhere = URL(string: "about:blank")!
var quiet = false, inBrowser = false, webMade = false // an app where nothing is pressed; one that opens web pages; one that is made like that
var sawPrivate = false, sawBlocked = false, sawSlow = false // what the last look came across. `sawSlow`: there may be more than it says

var hands = false, menuOpen = false // "act": everything that can be used is marked. And whether a menu is left open for the next step
final class Walk {
    var drafts: [(role: String, element: AXUIElement, types: Bool, web: Bool)] = [], own = false, hasMenu = false // for "act"
    var all: [AXUIElement] = [], hidden: [AXUIElement] = [], pageElement: AXUIElement? // everything it came across; what holds a secret; the first page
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
    init(until: Date, count: Count, setup: Bool = false, within: URL? = nil) { self.until = until; self.count = count; self.setup = setup; area = within }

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
        if role == "AXSecureTextField" || subrole == "AXSecureTextField" { hidden.append(element) }
        if skipped.contains(role) || skipped.contains(subrole) || (role == "AXMenu" && area == nil && !hands) { return nil }
        if hands && role == "AXMenu" && area == nil { if frame(element) == nil { return nil }; count.menus.append(element); hasMenu = true } // one that is not open has no place
        let link = all[5] as? URL
        if ["AXTextField", "AXTextArea", "AXComboBox"].contains(role) { let said = wordsIn((words(all[2], 200) ?? "") + " " + (words(all[3], 200) ?? "")); if !secrets.isDisjoint(with: said) || holds(said, secretPhrases) { hidden.append(element); return nil } }
        let outer = area, tongue = foreign, chosen = setup
        if role == "AXWebArea" {
            if stays { if let link, isSecret(page: link) { hidden.append(element); if area == nil && pageElement == nil { own = true; pageElement = element }; return nil } } // only the page. What is around it, such as the tabs, can be used
            else if let link, isBrowsersOwn(link) { own = true; return nil }
            else if let link, isNever(page: link) { blocked = true; return nil }
            if address == nil { address = link; pageElement = element }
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
        if stays, isGreyed(role, enabled: all[9]) { node["off"] = true }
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
            if inBrowser && !inPage && !inDialog && !stays { return nil } // the address of a browser: whole other pages, and scripts, start there. The reader that stays knows how to go somewhere
            return canSet(element, kAXValueAttribute) || canSet(element, kAXFocusedAttribute) ? "type" : nil
        }
        if usable.contains(role) { return "press" }
        if keepsKinds, let was = kinds[Ref(element)], awake() - was.at < 30 { return isInGrip ? nil : was.kind }
        // Pages often make buttons out of plain boxes and pictures. Each one has to be asked, so there is an end to it: a page must still read in about two seconds.
        guard isInGrip == false, loose.contains(role), inPage || role != "AXStaticText", count.asked < 4000, count.spent < 1.2 else { return nil }
        let start = Date(); defer { count.asked += 1; count.spent += Date().timeIntervalSince(start) }
        let kind = role == "AXGroup" && inPage && canSet(element, kAXValueAttribute) ? "type" : actions(element).contains("AXPress") ? "press" : nil // the first is a part of a page that can be written in. The frames of Chrome around the page say the same of themselves
        if keepsKinds { kinds[Ref(element)] = (kind, awake()) }
        return kind
    }
    func draft(_ given: [String: Any], _ element: AXUIElement, _ role: String, _ subrole: String, _ kind: String?, _ all: [AnyObject], _ inPage: Bool, _ kids: [[String: Any]]) -> [String: Any]? {
        var node = given; let quiet = node["t"] == nil && node["d"] == nil
        node["@"] = self.all.count; self.all.append(element)
        if let kind {
            if kind == "type" {
                let hint = value(element, kAXPlaceholderValueAttribute) as? String ?? "", said = wordsIn(hint); if !secrets.isDisjoint(with: said) || holds(said, secretPhrases) { hidden.append(element); return nil }
                if !hint.isEmpty { node["h"] = hint }
                if inBrowser && !inPage, let text = node["v"] as? String, let cut = text.firstIndex(where: { "?#".contains($0) }), !text.contains(" "), text[..<cut].contains(where: { "./:".contains($0) }) { node["v"] = String(text[..<cut]) } // the rest of an address may hold a key to an account
                if all[4] is NSNumber && ["AXTextArea", "AXGroup"].contains(role) { node["v"] = nil } // a heading that can be written in says which level it is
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
        var tree = tree
        if !webMade && pageElement == nil && area == nil, let whole = (tree["@"] as? Int).flatMap({ frame(all[$0]) }) {
            let own = drawn(tree, drafts.count) { at, role in
                guard let box = frame(self.all[at]), whole.contains(box), box.width * box.height < whole.width * whole.height / 2 else { return nil }
                self.drafts.append(("AX" + role, self.all[at], false, false)); return self.drafts.count - 1
            }
            if let own { tree = withPlaces(own, in: whole) { frame(self.all[$0]) } }
        }
        let top = Part(tree); top.call(); count.secret = []
        if let whole = (tree["@"] as? Int).flatMap({ frame(all[$0]) }) { // a button that says nothing about itself
            var bare: [(part: Part, box: CGRect, said: String)] = []
            func look(_ part: Part) {
                if let at = part.at, part.name.isEmpty, !part.types, !drafts[at].web, ["AXButton", "AXMenuButton", "AXPopUpButton", "AXRadioButton", "AXCheckBox", "AXSwitch"].contains(drafts[at].role), let box = frame(drafts[at].element), whole.contains(CGPoint(x: box.midX, y: box.midY)) {
                    let it = drafts[at].element, subrole = value(it, kAXSubroleAttribute) as? String ?? ""
                    if !frames.contains(subrole) { let said = tidy(value(it, kAXRoleDescriptionAttribute) as? String ?? ""), usual = NSAccessibility.Role(rawValue: drafts[at].role).description(with: subrole.isEmpty ? nil : NSAccessibility.Subrole(rawValue: subrole)) ?? ""; bare.append((part, box, said == usual ? "" : said)) }
                }
                part.kids.forEach(look)
            }
            look(top); for (one, name) in zip(bare, placed(bare.map { ($0.said, $0.box) }, in: whole)) { one.part.name = name }
        }
        let done = top.mark(count) { part, name, nth, near in
            let it = self.drafts[part.at!], from = part.signs.compactMap { ($0.node["@"] as? Int).map { self.all[$0] } }
            let isSmall = from.count == part.signs.count && part.signs.allSatisfy { $0.size <= 300 }, byItself = part.size <= 300 && !tidy(part.own).isEmpty
            let sign = isSmall ? Sign(parts: from, words: part.signs.map { $0.sign(byValue: part.isByValue) }) : byItself ? Sign(parts: [it.element], words: [part.sign()], isAlone: true) : nil
            self.things.append(Thing(role: it.role, name: name, nth: nth, types: it.types, element: it.element, web: it.web, near: near, sign: sign, isByValue: part.isByValue))
        }
        hidden += count.secret.map { drafts[$0].element }; return done
    }
}

struct Window { let title: String; let page: URL?; let tree: [String: Any]; let letters: Int; let inner: Int; let cut: Bool; let loading: Bool; let things: [Thing]; let places: [Thing]; let element: AXUIElement; var shut = false, secret = false, isMenu = false, hasMenu = false; var hidden: [AXUIElement] = [], all: [AXUIElement] = [], pageElement: AXUIElement? }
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
    if stays && wakes.wake(window) { return }
    var corner = CGPoint.zero, size = CGSize.zero, hit: AXUIElement?
    guard let a = value(window, kAXPositionAttribute), let b = value(window, kAXSizeAttribute), CFGetTypeID(a) == AXValueGetTypeID(), CFGetTypeID(b) == AXValueGetTypeID() else { return }
    AXValueGetValue(a as! AXValue, .cgPoint, &corner); AXValueGetValue(b as! AXValue, .cgSize, &size)
    AXUIElementCopyElementAtPosition(app, Float(corner.x + size.width / 2), Float(corner.y + size.height / 2), &hit)
}
var stays = false // whether this is the reader that stays
var known: [AXUIElement] = [] // the windows of the last look. An app on another desktop does not list them, but they still answer

/// The window in front first, then the others. At most five, or those that `pick` takes.
func windows(of app: AXUIElement, until: Date, pick: (([AXUIElement]) -> [AXUIElement])? = nil) -> [Window] {
    var list: [AXUIElement] = []
    for name in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] { if let w = value(app, name), CFGetTypeID(w) == AXUIElementGetTypeID() { list.append(w as! AXUIElement) } }
    list += value(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    if list.isEmpty { list = known }
    var seen: [AXUIElement] = []
    for w in list where !seen.contains(where: { CFEqual($0, w) }) { seen.append(w) }
    let count = Count(); known = Array(seen.prefix(5))
    if let pick { // the menu could be that of a private window, also of one that is left out
        if seen.contains(where: { w in let title = (value(w, kAXTitleAttribute) as? String ?? "").lowercased(); return privateWindow.contains { title.contains($0) } }) { sawPrivate = true }
        known = pick(seen)
    }
    var out = known.compactMap { w -> Window? in
        let title = value(w, kAXTitleAttribute) as? String ?? ""
        if privateWindow.contains(where: { title.lowercased().contains($0) }) { sawPrivate = true; return nil }
        let walk = Walk(until: until, count: count, setup: wordsIn(title).contains(where: { ["settings", "preferences"].contains($0) }))
        let found = walk.take(w); if walk.blocked { sawBlocked = true }; if webMade { nudge(app, w) }
        // A window without a word is there all the same: its page may come, or it draws everything itself.
        guard var tree = found ?? (stays && !walk.cut && value(w, kAXRoleAttribute) != nil ? ["r": "Window"] : nil) else { return nil }; if hands { tree = walk.marked(tree) }
        return Window(title: String(title.prefix(300)), page: walk.address, tree: tree, letters: walk.letters, inner: walk.inner, cut: walk.cut, loading: walk.loading, things: walk.things, places: walk.places, element: w, shut: !stays && (walk.blocked || walk.own), secret: stays && walk.own, hasMenu: walk.hasMenu, hidden: walk.hidden, all: walk.all, pageElement: walk.pageElement)
    }
    if !hands || sawPrivate { return out } // the menu could be that of a private window
    // A menu that is open belongs to the app and to no window. Nothing else can be used until it is closed.
    for menu in value(app, kAXChildrenAttribute) as? [AXUIElement] ?? [] where value(menu, kAXRoleAttribute) as? String == "AXMenu" && !count.menus.contains(where: { CFEqual($0, menu) }) {
        let walk = Walk(until: until, count: count); guard let tree = walk.take(menu) else { continue }
        out.append(Window(title: "", page: nil, tree: walk.marked(tree), letters: walk.letters, inner: 0, cut: walk.cut, loading: false, things: walk.things, places: [], element: menu, isMenu: true, hidden: walk.hidden, all: walk.all))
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
/// Whether an app only has the engine of a browser with it and is not made like one itself. It may draw its window on its own and never show a page.
func isMaybeWebMade(_ app: URL) -> Bool { return !["AtomApplication", "BrowserCrApplication"].contains(Bundle(url: app)?.object(forInfoDictionaryKey: "NSPrincipalClass") as? String ?? "") }
/// How many things in a window have words of their own.
func spoken(_ tree: [String: Any]) -> Int { return (["t", "d", "v"].contains { tree[$0] != nil } ? 1 : 0) + (tree["k"] as? [[String: Any]] ?? []).reduce(0) { $0 + spoken($1) } }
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
    var node: [String: Any]; let kids: [Part]; unowned(unsafe) var over: Part?; let at: Int?, types: Bool, role: String; var name = "", near = "", size = 1, isByValue = false
    lazy var signs: [Part] = [self] // where its name and the words beside it come from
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
                for j in ["CheckBox", "RadioButton"].contains(role) ? [i + 1, i - 1] : [i - 1, i + 1] where over.kids.indices.contains(j) && !over.kids[j].has(role) { let text = over.kids[j].text(free: true); if !text.isEmpty { signs = [self, over.kids[j]]; return text } }
                return ""
            }
            let text = over.text(skip: child, free: true, top: true); if !text.isEmpty { signs = [over]; return text }
            let any = over.text(skip: child, top: true); if !any.isEmpty { signs = [over]; return any }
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
        if name.isEmpty { name = tidy(node["v"] as? String ?? ""); isByValue = !name.isEmpty }
        if hasState && ["0", "1", "2"].contains(name) { name = "" }
        if isLoose && holdsMarked(name) { name = "" } // the same thing once more, around itself
    }
    /// The words in it by which it is known again. What somebody typed, and whether something is ticked, may change meanwhile.
    func sign(byValue: Bool = false) -> String {
        let own = unclassed(self.own), said = types ? [own, node["h"] as? String ?? "", byValue ? node["v"] as? String ?? "" : ""] : hasState ? [own] : [own, unclassed(node["v"] as? String ?? "")] // it is read once more as the app says it
        return ([role] + said + (types ? [] : kids.map { $0.sign(byValue: byValue) })).filter { !$0.isEmpty && $0 != "Group" }.joined(separator: "\n")
    }
    /// Gives the marks out, in the order in which it is read, and says which thing got which.
    func mark(_ count: Count, _ found: (Part, String, Int, String) -> Void) -> [String: Any] {
        var out = node; for key in ["#", "x", "h", "now", "@"] { out[key] = nil }
        if types { let said = wordsIn(name); if !secrets.isDisjoint(with: said) || holds(said, secretPhrases) { out["v"] = nil; out["k"] = nil; if let at { count.secret.append(at) }; return out } } // a secret, by the words beside it
        if at != nil, !name.isEmpty {
            let nth = count.next(role, name); out["p"] = name; out["n"] = nth; if types { out["a"] = "type" }; if node["now"] != nil { out["c"] = name }
            found(self, name, nth, near)
        }
        if !kids.isEmpty { out["k"] = kids.map { $0.mark(count, found) } }
        if out["f"] != nil && !["t", "d", "v", "p"].contains(where: { out[$0] != nil }) { out["f"] = nil }; return out
    }
}
/// The buttons and bars that macOS puts around a window. They have no words, and nobody needs them by a number.
let frames: Set<String> = ["AXCloseButton", "AXMinimizeButton", "AXZoomButton", "AXFullScreenButton", "AXToolbarButton", "AXIncrementArrow", "AXDecrementArrow", "AXIncrementPage", "AXDecrementPage"]
/// Names for buttons that have none: what they say they are, or else "no name", and where they lie, so that they can be told apart and found in the picture.
/// The same ones in the same places get the same names in every look.
func placed(_ all: [(said: String, box: CGRect)], in whole: CGRect) -> [String] {
    let part = { (at: CGFloat, from: CGFloat, size: CGFloat) in min(2, max(0, Int((at - from) / max(1, size) * 3))) }
    let start = all.map { one -> String in
        let y = part(one.box.midY, whole.minY, whole.height), x = part(one.box.midX, whole.minX, whole.width), spot = y == 1 && x == 1 ? ["middle"] : [["top", "", "bottom"][y], ["left", x == 1 && y != 1 ? "middle" : "", "right"][x]].filter { !$0.isEmpty }
        return (one.said.isEmpty ? "no name" : one.said) + ", " + spot.joined(separator: " ")
    }
    let order = all.indices.sorted { a, b in let (p, q) = (all[a].box, all[b].box); return abs(p.midY - q.midY) > 0.5 ? p.midY < q.midY : p.midX < q.midX } // as one reads
    return all.indices.map { i in
        let same = order.filter { start[$0] == start[i] }; if same.count == 1 { return start[i] }; let n = same.firstIndex(of: i)! + 1
        return start[i] + ", \(n)" + (n % 100 / 10 == 1 ? "th" : [1: "st", 2: "nd", 3: "rd"][n % 10] ?? "th")
    }
}
/// Some apps draw everything themselves and give their buttons out as plain words. When fewer things can be pressed than there are words, pictures and groups with
/// a name of their own outside of them, those get a mark too, and a press on one is a real click in its middle. An ordinary app gives its labels a value and no name.
/// `mark` gives the number for one of them, or nil when it is no place to click.
func withWords(_ tree: [String: Any], _ pressable: Int, _ mark: (Int, String) -> Int?) -> [String: Any] { return drawn(tree, pressable, mark) ?? tree }
/// The same, and nil for an ordinary app.
func drawn(_ tree: [String: Any], _ pressable: Int, _ mark: (Int, String) -> Int?) -> [String: Any]? {
    let isWord = { (node: [String: Any]) in ["StaticText", "Image", "Group"].contains(node["r"] as? String ?? "") && (node["t"] ?? node["d"]) != nil }, kids = { (node: [String: Any]) in node["k"] as? [[String: Any]] ?? [] }
    func words(_ node: [String: Any]) -> Int { return node["#"] != nil ? 0 : (isWord(node) ? 1 : 0) + kids(node).reduce(0) { $0 + words($1) } }
    if words(tree) <= pressable { return nil }
    func go(_ node: [String: Any]) -> [String: Any] {
        if node["#"] != nil { return node }; var out = node; if isWord(node), let at = node["@"] as? Int, let number = mark(at, node["r"] as? String ?? "") { out["#"] = number; out["x"] = "press" }
        if !kids(node).isEmpty { out["k"] = kids(node).map(go) }; return out
    }
    return go(tree)
}
/// Such an app also says where its things lie, and for the clips of a film that says more than any word. So everything in it that has a name or a value gets its place, `box` says which.
/// A name comes without the class that the programmer wrote before it.
func withPlaces(_ tree: [String: Any], in whole: CGRect, _ box: (Int) -> CGRect?) -> [String: Any] {
    func go(_ node: [String: Any], _ isTop: Bool) -> [String: Any] {
        var out = node; if let kids = node["k"] as? [[String: Any]] { out["k"] = kids.map { go($0, false) } }; if isTop { return out }
        for key in node["x"] as? String == "type" ? ["t", "d"] : ["t", "d", "v"] { if let text = node[key] as? String { out[key] = unclassed(text) } } // what stands in a box is somebody's own
        if node["t"] != nil || node["d"] != nil || node["v"] != nil || node["#"] != nil, let at = node["@"] as? Int, let its = box(at) { out["f"] = part(its, of: whole) }; return out
    }
    return go(tree, true)
}
/// Where a thing lies in its window, as parts of it and cut to it. Nothing for what lies outside.
func part(_ box: CGRect, of whole: CGRect) -> [NSDecimalNumber]? {
    let its = box.intersection(whole); if its.isNull || its.width <= 0 || its.height <= 0 || whole.width <= 0 || whole.height <= 0 { return nil }
    return [(its.minX - whole.minX) / whole.width, (its.minY - whole.minY) / whole.height, its.width / whole.width, its.height / whole.height].map { NSDecimalNumber(string: String(format: "%.4f", locale: Locale(identifier: "en_US_POSIX"), Double($0))) }
}
/// While such an app lays its buttons out anew, it says for a moment that they all lie where the first one does. A click there would go to that one: "undo" instead of "split".
func isPiled(_ all: [(name: String, box: CGRect)]) -> Bool {
    var there: [String: Set<String>] = [:]; for one in all { there["\(one.box)", default: []].insert(one.name) }; return there.values.contains { $0.count > 3 }
}
/// "MTLSTextP:Two" is "Two". "TODO: call", "Note: x" and an address stay as they are.
func unclassed(_ text: String) -> String { return text.replacingOccurrences(of: "^[A-Z]{2}[A-Za-z]*:(?=[^\\s/])", with: "", options: .regularExpression) }
func tidy(_ text: String) -> String { return String(text.split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(300)) }

struct Step { let act: String, role: String, name: String, nth: Int, text: String, add: Bool, key: String, with: [String], way: String, mouse: Bool, twice: Bool, to: [Step]; var right = false, asked = false; var x = Double.nan, y = Double.nan; var url = "", tab = false, path: [String] = []; var line: [[Double]] = [], times = 1, drive = false } // `to`: where a drag ends, one or none
func stepsIn(_ json: String) -> [Step]? {
    guard let all = (try? JSONSerialization.jsonObject(with: Data(json.utf8))) as? [[String: Any]], all.count <= 40 else { return nil }
    return all.map(stepOf)
}
func stepOf(_ s: [String: Any]) -> Step {
    return Step(act: s["do"] as? String ?? "", role: s["role"] as? String ?? "", name: s["name"] as? String ?? "", nth: (s["nth"] as? NSNumber)?.intValue ?? 0, text: s["text"] as? String ?? "", add: s["add"] as? Bool ?? false, key: (s["key"] as? String ?? "").lowercased(), with: s["with"] as? [String] ?? [], way: s["way"] as? String ?? "", mouse: s["by"] as? String == "mouse", twice: s["twice"] as? Bool ?? false, to: (s["to"] as? [String: Any]).map { [stepOf($0)] } ?? [], right: s["right"] as? Bool ?? false, asked: s["asked"] as? Bool ?? false, x: (s["x"] as? NSNumber)?.doubleValue ?? .nan, y: (s["y"] as? NSNumber)?.doubleValue ?? .nan, url: s["url"] as? String ?? "", tab: s["tab"] as? Bool ?? false, path: (s["path"] as? [String] ?? []).prefix(8).map { String($0.prefix(200)) },
        line: (s["line"] as? [[NSNumber]] ?? []).prefix(240).map { $0.map { $0.doubleValue } }, times: repeats.contains((s["key"] as? String ?? "").lowercased()) ? min(100, max(1, (s["times"] as? NSNumber)?.intValue ?? 1)) : 1, drive: s["drive"] as? Bool ?? false)
}
/// Keys that may be pressed several times in one step: they only go somewhere, or take back letters.
let repeats: Set<String> = ["up", "down", "left", "right", "pageup", "pagedown", "tab", "delete"]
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

let keyCodes: [String: CGKeyCode] = ["return": 36, "tab": 48, "space": 49, "delete": 51, "escape": 53, "left": 123, "right": 124, "down": 125, "up": 126, "home": 115, "end": 119, "pageup": 116, "pagedown": 121,
    "f1": 122, "f2": 120, "f3": 99, "f4": 118, "f5": 96, "f6": 97, "f7": 98, "f8": 100, "f9": 101, "f10": 109, "f11": 103, "f12": 111]
/// Which key gives a letter depends on the keyboard: "a" is somewhere else on a French one.
func keyCode(_ key: String) -> CGKeyCode? {
    if let code = keyCodes[key] { return code }
    guard key.count == 1, let letter = key.first?.asciiValue, letter > 32, letter < 127 else { return nil }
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
var mouse = Mouse()
/// The small steps of a drag. An app takes a jump for no drag at all.
func way(_ a: CGPoint, _ b: CGPoint) -> [CGPoint] { return (1...12).map { let part = CGFloat($0) / 12; return CGPoint(x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part) } }
/// The same along a line of places, and how long to wait after each point: the whole line takes two seconds at most.
func way(along line: [CGPoint]) -> (points: [CGPoint], pause: Double) {
    if line.count < 2 { return (line, 0.016) }; if line.count == 2 { return (way(line[0], line[1]), 0.016) }
    let pairs = line.count - 1, each = max(1, min(4, 120 / pairs)), points = zip(line, line.dropFirst()).flatMap { a, b in (1...each).map { let part = CGFloat($0) / CGFloat(each); return CGPoint(x: a.x + (b.x - a.x) * part, y: a.y + (b.y - a.y) * part) } }
    return (points, min(0.016, 1.4 / Double(points.count)))
}
/// Whether a menu bar is worth keeping. An app that has only just started may have no more than the menu with its name, and gets the others a moment later.
func isWhole(_ menus: Int) -> Bool { return menus >= 3 }
/// Where one clip is taken and let go when it is put on another one of the same row: by the same end of both, so that it comes to lie where the other one begins, or ends when it goes to the right.
/// By their middles a long one would stick out over the beginning of the row, and is put behind the first one instead of before it. Nil for what lies in no row.
func grips(_ a: CGRect, _ b: CGRect) -> (CGFloat, CGFloat)? {
    if min(a.maxY, b.maxY) - max(a.minY, b.minY) < min(a.height, b.height) * 0.8 || max(a.height, b.height) > min(a.height, b.height) * 1.5 || min(a.width, b.width) < 30 { return nil }
    let inside = min(20, min(a.width, b.width) / 3); return a.minX > b.minX ? (a.minX + inside, b.minX + inside) : (a.maxX - inside, b.maxX - inside)
}
/// How far the wheel turns, up and down, and to the sides.
func wheel(_ way: String, _ size: CGSize) -> (Int32, Int32)? {
    switch way { case "up": return (Int32(size.height), 0); case "down": return (-Int32(size.height), 0); case "left": return (0, Int32(size.width)); case "right": return (0, -Int32(size.width)); default: return nil }
}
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

/// What is watched while the real pointer is borrowed. The person comes first: as soon as they touch the mouse or a key, it is theirs.
final class Watch {
    var mine: [CGPoint], used: UInt32; let pointer: () -> CGPoint, count: () -> UInt32, isBusy: () -> Bool, isThere: () -> Bool, isStopped: () -> Bool, sent: () -> Void
    init(at: CGPoint, used: UInt32, pointer: @escaping () -> CGPoint, count: @escaping () -> UInt32, isBusy: @escaping () -> Bool, isThere: @escaping () -> Bool, isStopped: @escaping () -> Bool, sent: @escaping () -> Void) { mine = [at]; self.used = used; self.pointer = pointer; self.count = count; self.isBusy = isBusy; self.isThere = isThere; self.isStopped = isStopped; self.sent = sent }
    func went(_ to: CGPoint) { mine = [to, mine[0]]; sent() }
    var wrong: String? { return isStopped() ? "stopped" : isElsewhere(pointer(), mine) || count() != used || isBusy() ? "person" : isThere() ? nil : "gone" }
}
/// One gesture of the real pointer. When anything is not as it was, the button goes up where it went down, and only once.
func gesture(_ act: String, _ line: [CGPoint], _ path: (points: [CGPoint], pause: Double), right: Bool, twice: Bool, back: CGPoint, _ watch: Watch, pace: Double = 1, wheel: (Int) -> Bool) -> String? {
    guard let a = line.first, let b = line.last else { return "gone" }; let rest = { (seconds: Double) -> Void in usleep(UInt32(seconds * pace * 1_000_000)) }
    // Letting go takes the pointer to where the button went down. After that the person has it where they had it.
    let quit = { (bad: String) -> String in let now = watch.pointer(), isTheirs = isElsewhere(now, watch.mine); if mouse.up() { watch.sent(); rest(0.03); if bad == "person" { mouse.put(isTheirs ? now : back) } }; return bad }
    if let bad = watch.wrong { return bad }
    if act == "hover" { for part in [CGFloat(4), 2, 0] { if let bad = watch.wrong { return bad }; let to = CGPoint(x: a.x - part, y: a.y); mouse.move(to: to); watch.went(to); rest(0.03) }; rest(0.4); return watch.wrong }
    mouse.move(to: a); watch.went(a); rest(0.04); if let bad = watch.wrong { return bad }
    if act == "scroll" { var i = 0; while wheel(i) { i += 1; watch.sent(); rest(0.015); watch.used = watch.count(); if let bad = watch.wrong { return bad } }; return nil }
    if act != "drag" {
        for times in twice ? [1, 2] : [1] {
            if let bad = watch.wrong { return bad }; guard mouse.down(a, back: back, right: right, times: times) else { return "stopped" }
            watch.sent(); rest(0.03); if let bad = watch.wrong { return quit(bad) }; guard mouse.up(a) else { return "stopped" }; watch.sent(); rest(0.04)
        }
        return nil
    }
    guard mouse.down(a, back: back) else { return "stopped" }; watch.sent(); rest(line.count == 2 ? 0.15 : 0.03)
    for point in path.points + Array(repeating: b, count: line.count == 2 ? 4 : 1) { // the last ones are the rest over it
        if let bad = watch.wrong { return quit(bad) }; guard mouse.drag(to: point) else { return "stopped" }; watch.went(point); rest(point == b ? 0.06 : path.pause)
    }
    if let bad = watch.wrong { return quit(bad) }; guard mouse.up(b) else { return "stopped" }; watch.sent(); rest(0.06); return nil
}
/// Held while a key is down, so that nothing ends in between.
let keying = NSLock()
/// Whether a menu that macOS draws is open in an app. It is a window of its own, above all others.
func showsMenu(_ pid: pid_t) -> Bool { return (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).contains { $0[kCGWindowOwnerPID as String] as? Int == Int(pid) && $0[kCGWindowLayer as String] as? Int == Int(CGWindowLevelForKey(.popUpMenuWindow)) } }

/// Who is in front for the steps with `drive`, and who was there before them. The app stays there for a moment, so that the next such step finds it there and nothing jumps
/// back and forth. Then what was in front comes back: when the board says so, when it is stopped, when the reader ends, or when no such step came for a while.
/// Whoever turned to something else meanwhile keeps that.
final class Stage {
    var most = 4.0 // so long after a step
    var front: () -> pid_t? = { NSWorkspace.shared.frontmostApplication?.processIdentifier }, isOpen: (pid_t) -> Bool = showsMenu
    var close: (pid_t) -> Void = { pid in for down in [true, false] { let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: 53, keyDown: down); event?.flags = []; event?.postToPid(pid); usleep(12_000) } }
    var give: (pid_t, pid_t) -> Void = { was, from in returnTo(NSRunningApplication(processIdentifier: was), from: from) }
    private let lock = NSCondition(); private var lent: (was: pid_t, to: pid_t)?, until = 0.0, isWorking = false, isGoing = false, isAsked = false
    /// Whether this app is in front only for such steps.
    func holds(_ pid: pid_t) -> Bool { lock.lock(); let to = lent?.to; lock.unlock(); return to == pid && front() == pid }
    /// Around every step: nothing goes back in the middle of one, and none begins while something goes back.
    func begin() { lock.lock(); while isGoing { lock.wait() }; isWorking = true; isAsked = false; lock.unlock() }
    func end() { lock.lock(); isWorking = false; if isAsked { until = 0 }; lock.broadcast(); lock.unlock() }
    /// Before an app comes to the front. What was there first is what comes back, also after steps in several apps.
    func take(_ pid: pid_t) {
        let now = front(); lock.lock(); defer { lock.unlock() }
        if let lent, now == lent.to { self.lent = lent.was == pid ? nil : (lent.was, pid) } else { lent = now.flatMap { $0 == pid ? nil : ($0, pid) } }
    }
    /// After such a step. When the person is there, or it was stopped, it goes back at once.
    func hold(_ bad: String?) { lock.lock(); until = ["person", "stopped"].contains(bad ?? "") ? 0 : awake() + most; lock.unlock() }
    func back() { lock.lock(); until = 0; isAsked = isWorking; lock.broadcast(); lock.unlock() }
    /// Waits until it is time, for as long as the reader is there.
    func keep() {
        while true {
            lock.lock(); while lent == nil || isWorking || awake() < until { if lent == nil || isWorking { lock.wait() } else { _ = lock.wait(until: Date().addingTimeInterval(until - awake() + 0.005)) } }
            let it = lent!; lent = nil; isGoing = true; lock.unlock(); go(it); lock.lock(); isGoing = false; lock.broadcast(); lock.unlock()
        }
    }
    /// The reader ends, whatever goes on.
    func leave() { lock.lock(); let it = lent; lent = nil; lock.unlock(); if let it { go(it) } }
    private func go(_ it: (was: pid_t, to: pid_t)) {
        for _ in 0..<4 where front() == it.to && isOpen(it.to) { close(it.to); _ = soon(0.6) { !isOpen(it.to) } } // one that fades away is still there for a moment, and the app itself has to hear no Escape
        if front() == it.to { give(it.was, it.to) }
    }
}
let stage = Stage()

/// Does the steps of one task in one app. First by asking the app, which moves nothing. A real click or key only when that does not work or the step asks for it, only in the window
/// that was read, and never while the person uses the mouse or the keyboard. What an app has taken is not done a second time: it may have sent something.
final class Hands {
    let pid: pid_t, app: AXUIElement, web: Bool, forward: () -> Void
    private static var last = Date.distantPast // what was sent from here, also in the step before: that was no person
    var own: Date { get { Hands.last } set { Hands.last = newValue } }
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
    func click(_ thing: Thing, _ window: Window, right: Bool = false, twice: Bool = false) -> Bad? {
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

    func state(_ thing: Thing) -> Int? { return (value(thing.element, kAXValueAttribute) as? NSNumber)?.intValue }
    /// Waits until a tick box or the like stands differently, or is gone from the list, which is what many lists do with what is done.
    func turned(_ thing: Thing, from: Int?, in window: Window? = nil) -> Bool {
        for i in 0..<140 { usleep(15_000); if thing.web, i % 4 == 3, let window { nudge(app, window.element) }; var now: CFTypeRef?; let got = AXUIElementCopyAttributeValue(thing.element, kAXValueAttribute as CFString, &now); if got == .invalidUIElement || (got == .success && (now as? NSNumber)?.intValue != from) { return true } }
        return false
    }
    /// `isThere`: whether it is still in the list. A list may give the place of a thing that is done to the next one, and that one must not be clicked.
    func press(_ thing: Thing, _ window: Window, mouse: Bool = false, twice: Bool = false, _ isThere: () -> Bool) -> Bad? {
        let ticks = ["AXCheckBox", "AXSwitch"].contains(thing.role) // these are read back, and a second click would undo the first
        if (mouse || twice) && !ticks { return (value(thing.element, kAXEnabledAttribute) as? Bool) == false ? "did not work" : click(thing, window, twice: twice) }
        if thing.types && !["AXComboBox", "AXTextField", "AXTextArea"].contains(thing.role) { return "did not work" }
        if (value(thing.element, kAXEnabledAttribute) as? Bool) == false { return "did not work" }
        if thing.types { AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue); return soon(0.15) { hasFocus(thing) } ? nil : click(thing, window) }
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
            AXUIElementSetAttributeValue(thing.element, kAXSelectedAttribute as CFString, kCFBooleanTrue)
            if soon(0.15, { value(thing.element, kAXSelectedAttribute) as? Bool == true }) { return nil }
        }
        if can { let result = AXUIElementPerformAction(thing.element, kAXPressAction as CFString); if result == .success || result == .cannotComplete { return nil }; if result == .invalidUIElement { return "gone" } } // it may answer late, as with a menu that is open now
        return click(thing, window)
    }
    func menu(_ thing: Thing, _ window: Window, _ isOpen: () -> Bool) -> Bad? {
        if actions(thing.element).contains(kAXShowMenuAction) { AXUIElementPerformAction(thing.element, kAXShowMenuAction as CFString); usleep(500_000); if isOpen() { return nil } }
        return click(thing, window, right: true)
    }

    func hasFocus(_ thing: Thing) -> Bool { guard let now = element(app, kAXFocusedUIElementAttribute) else { return false }; return isIn(now, thing.element) }
    func said(_ thing: Thing) -> String { let v = value(thing.element, kAXValueAttribute); return (v as? String) ?? (v as? NSAttributedString)?.string ?? "" }
    static func plain(_ text: String) -> String { return text.unicodeScalars.filter { !["\u{200B}", "\u{FEFF}"].contains($0) }.reduce(into: "") { $0.unicodeScalars.append($1) }.split(whereSeparator: \.isWhitespace).filter { $0 != "•" }.joined(separator: " ") }
    /// Whether a box says now what it should.
    static func took(_ now: String, _ was: String, _ text: String, add: Bool) -> Bool { let now = plain(now), text = plain(text); return add ? now != plain(was) && now.hasSuffix(text) : now == text }
    func slide(_ given: String, _ thing: Thing) -> Bad? {
        guard let number = Double(given) else { return "did not work" }
        AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, number as CFNumber)
        return soon(0.25) { abs(((value(thing.element, kAXValueAttribute) as? NSNumber)?.doubleValue ?? .infinity) - number) < 0.51 } ? nil : "did not work"
    }
    /// Asks a box to take a text. Nil when it did not take any of it, and false when it took a part: once more would be too much then.
    func put(_ text: String, _ was: String, add: Bool, _ thing: Thing) -> Bool? {
        AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue); _ = soon(0.08) { hasFocus(thing) }
        let done = { soon(0.5) { Hands.took(self.said(thing), was, text, add: add) } }
        // At the end, what is there already stays as it is, with its links and its bold words. Only a plain box is written as a whole.
        if add && !Hands.plain(was).isEmpty {
            var end = CFRange(location: was.utf16.count, length: 0)
            if let range = AXValueCreate(.cfRange, &end), AXUIElementSetAttributeValue(thing.element, kAXSelectedTextRangeAttribute as CFString, range) == .success, AXUIElementSetAttributeValue(thing.element, kAXSelectedTextAttribute as CFString, text as CFString) == .success, done() { return true }
            if said(thing) == was && !(thing.web && thing.role == "AXTextArea") && AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, (was + text) as CFString) == .success && done() { return true }
        } else if AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, text as CFString) == .success && done() { return true }
        return add && said(thing) != was ? false : nil
    }
    func type(_ given: String, add: Bool, into thing: Thing, _ window: Window) -> Bad? {
        guard thing.types, !isSecret(thing.element) else { return "did not work" }
        if ["AXSlider", "AXIncrementor"].contains(thing.role) { return slide(given, thing) }
        let text = thing.role == "AXTextArea" ? given : given.components(separatedBy: .newlines).joined(separator: " "), was = said(thing); if add && text.isEmpty { return nil }
        if let done = put(text, was, add: add, thing) { return done ? nil : "did not work" }
        let done = { soon(0.5) { Hands.took(self.said(thing), was, text, add: add) } }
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
        if let now = element(app, kAXFocusedUIElementAttribute) { if isSecret(now) { return "did not work" }; if !step.asked, runs(step, isTerminal: isTerminal(now)) { return "runs" } }
        return key(code, flags(step.with)) ? nil : "did not work"
    }
    /// About one page further. By the bar at the side when there is one, else with the wheel of the mouse over the middle of the window.
    func slideBar(up: Bool, _ window: Window) -> Bool {
        var best: (bar: AXUIElement, by: Double, size: CGFloat)?, line = [window.element], seen = 0
        while !line.isEmpty && seen < 500 {
            let one = line.removeFirst(); seen += 1; let role = value(one, kAXRoleAttribute) as? String ?? ""; if ["AXRow", "AXWebArea", "AXMenu"].contains(role) { continue }
            let kids = value(one, kAXChildrenAttribute) as? [AXUIElement] ?? []; line += kids
            if role == "AXScrollArea", let bar = element(one, kAXVerticalScrollBarAttribute), let box = frame(one), let all = kids.compactMap({ frame($0)?.height }).max(), all > box.height + 2, box.width * box.height > best?.size ?? 0 { best = (bar, Double(box.height * 0.85 / (all - box.height)), box.width * box.height) }
        }
        if let best, let was = (value(best.bar, kAXValueAttribute) as? NSNumber)?.doubleValue {
            let to = max(0, min(1, was + (up ? -best.by : best.by))); if abs(to - was) < 0.0001 { return true } // at the end already
            AXUIElementSetAttributeValue(best.bar, kAXValueAttribute as CFString, to as CFNumber)
            if soon(0.15, { abs(((value(best.bar, kAXValueAttribute) as? NSNumber)?.doubleValue ?? was) - was) > 0.0001 }) { return true }
        }
        return false
    }
    // MARK: For a card, when the person has allowed it

    /// Brings one window to the front for a step, unless it is there. Afterwards it stays for a moment (`Stage`). Nothing is held down when this returns.
    func borrow(_ window: Window, _ isStopped: () -> Bool, _ work: () -> Bad?) -> Bad? {
        if isStopped() { return "stopped" }; let isOpen = stage.holds(pid) && showsMenu(pid); stage.take(pid)
        let bad = (isOpen ? (isCalm() ? nil : "person") : bring(window)) ?? (isStopped() ? "stopped" : work()); stage.hold(bad); return bad // to raise the window would close its menu
    }
    /// Whether this very window is what a click at a point would go to, whatever app lies over it.
    func isOnTop(_ point: CGPoint, _ number: UInt32) -> Bool {
        var hit: AXUIElement?, whose: pid_t = 0; guard windowAt(point) == [Int(number), Int(pid)] else { return false }
        return AXUIElementCopyElementAtPosition(AXUIElementCreateSystemWide(), Float(point.x), Float(point.y), &hit) == .success && hit.map { AXUIElementGetPid($0, &whose) == .success && whose == pid } ?? false
    }
    /// The real pointer for one step: along `line`, or to its only place. It comes back to where it was, unless the person has it.
    func steer(_ step: Step, _ line: [CGPoint], turn: (Int32, Int32) = (0, 0), _ window: Window, _ isStopped: @escaping () -> Bool) -> Bad? {
        guard let b = line.last, let back = CGEvent(source: nil)?.location else { return "gone" }; let held = flags(step.with), post = mouse.send
        if !held.isEmpty { mouse.send = { kind, at, times in let event = CGEvent(mouseEventSource: CGEventSource(stateID: .privateState), mouseType: kind, mouseCursorPosition: at, mouseButton: [.rightMouseDown, .rightMouseUp].contains(kind) ? .right : .left); event?.flags = held; if kind != .mouseMoved { event?.setIntegerValueField(.mouseEventClickState, value: Int64(times)) }; event?.post(tap: .cghidEventTap) } }
        defer { mouse.send = post }
        let watch = Watch(at: back, used: otherUse(), pointer: { CGEvent(source: nil)?.location ?? back }, count: otherUse, isBusy: { self.isBusy }, isThere: { self.isFront && self.has(window) }, isStopped: isStopped, sent: { self.own = Date() })
        let bad = gesture(step.act, line, way(along: line), right: step.right, twice: step.twice, back: back, watch) { i in
            guard let event = CGEvent(scrollWheelEvent2Source: CGEventSource(stateID: .privateState), units: .pixel, wheelCount: 2, wheel1: turn.0 / 10, wheel2: turn.1 / 10, wheel3: 0), i < 8 else { return false }
            event.location = b; event.flags = held; event.post(tap: .cghidEventTap); return true
        }
        if bad == "person" { return bad }; if bad != nil { usleep(40_000) } // the button that was let go may still be on its way, and takes the pointer along
        for _ in 0..<4 where !isElsewhere(watch.pointer(), watch.mine + line.prefix(1)) { mouse.put(back); own = Date(); usleep(bad == nil ? 0 : 60_000) }; return bad
    }
    /// A key, or letters, while this window is in front. Each one is up again before anything else happens.
    func tap(_ code: CGKeyCode, _ with: CGEventFlags, _ said: String = "", _ window: Window, _ isStopped: () -> Bool) -> Bad? {
        if isStopped() { return "stopped" }; if isBusy { return "person" }; guard isFront, has(window) else { return "gone" }
        keying.lock(); defer { keying.unlock() }; let all = Array(said.utf16)
        for down in [true, false] { let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: code, keyDown: down); event?.flags = with; if !all.isEmpty { event?.keyboardSetUnicodeString(stringLength: all.count, unicodeString: all) }; _ = send(event); usleep(12_000) }
        return nil
    }
    func scroll(up: Bool, _ window: Window) -> Bad? {
        if slideBar(up: up, window) { return nil }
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

/// What was in front before an app came there by itself. Once more when the app does it twice, as long as nobody turned to something else.
func returnTo(_ was: NSRunningApplication?, from pid: pid_t) {
    let front = { NSWorkspace.shared.frontmostApplication?.processIdentifier }; guard let was, was.processIdentifier != pid, !was.isTerminated else { return }
    for tried in 0..<6 where front() == pid {
        if tried % 2 == 0 { was.activate() } else if let its = was.bundleURL { open(its, front: true, wait: 1) }
        if soon(0.3, { front() == was.processIdentifier }) { _ = soon(0.4) { front() == pid } }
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

// MARK: Staying
//
// "serve": one reader stays for as long as the board holds the line open, and works in windows that lie beneath the board. It asks the app first, like
// "act". What the app does not do then goes as an event straight to that one window. macOS sends such an event to no other app, does not move the pointer
// for it, and leaves the order of the windows alone. So it does not matter here what the person does meanwhile.

/// The line to the board: one JSON value on each line, both ways.
final class Line {
    private var file: Int32 = -1; private let lock = NSLock()
    /// Only a socket of this same person. The board made it in a folder that nobody else can open.
    func connect(_ path: String) -> Bool {
        var about = stat(), to = sockaddr_un(); to.sun_family = sa_family_t(AF_UNIX)
        guard lstat(path, &about) == 0, about.st_mode & S_IFMT == S_IFSOCK, about.st_uid == getuid(), path.utf8.count < MemoryLayout.size(ofValue: to.sun_path) else { return false }
        withUnsafeMutableBytes(of: &to.sun_path) { $0.copyBytes(from: path.utf8) }
        file = socket(AF_UNIX, SOCK_STREAM, 0); if file < 0 { return false }
        var on: Int32 = 1, uid = uid_t.max, gid = gid_t.max; setsockopt(file, SOL_SOCKET, SO_NOSIGPIPE, &on, socklen_t(MemoryLayout<Int32>.size))
        let size = socklen_t(MemoryLayout<sockaddr_un>.size)
        return withUnsafePointer(to: &to) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(file, $0, size) } } == 0 && getpeereid(file, &uid, &gid) == 0 && uid == getuid()
    }
    func tell(_ news: [String: Any]) {
        guard var data = try? JSONSerialization.data(withJSONObject: news) else { return }; data.append(10)
        lock.lock(); defer { lock.unlock() }
        data.withUnsafeBytes { all in var at = 0; while at < all.count { let n = write(file, all.baseAddress! + at, all.count - at); if n < 0 && errno == EINTR { continue }; if n <= 0 { return }; at += n } }
    }
    /// Hands over every line until the other end closes it.
    func hear(_ each: ([String: Any]) -> Void) {
        var rest = Lines(), bytes = [UInt8](repeating: 0, count: 65_536)
        while true {
            let n = Darwin.read(file, &bytes, bytes.count); if n < 0 && errno == EINTR { continue }; if n <= 0 { return }
            for one in rest.add(Data(bytes[0..<n])) { each(one) }
        }
    }
}
/// Puts lines together again that came in pieces. What is no JSON object is left out.
struct Lines {
    private var rest = Data()
    mutating func add(_ more: Data) -> [[String: Any]] {
        rest.append(more); var out: [[String: Any]] = []
        while let stop = rest.firstIndex(of: 10) { let one = rest[rest.startIndex..<stop]; if let it = (try? JSONSerialization.jsonObject(with: one)) as? [String: Any] { out.append(it) }; rest = Data(rest[rest.index(after: stop)...]) }
        return out
    }
}

/// Whether an app stands still, by when the last step in it began, when something last changed, and when it last drew something new. After a step it gets a moment to begin.
/// Another title, another focus or a letter that was just typed is not yet what the step was for: many apps show that at once, and the page a moment later.
func isSettled(now: Double, acted: Double, changed: Double, drawn: Double) -> Bool { return now - changed >= 0.1 && (drawn >= acted || now - acted >= 0.3) }
/// Asks again and again in small steps, at most for so many seconds.
func soon(_ most: Double, _ isDone: () -> Bool) -> Bool { let end = awake() + most; while true { if isDone() { return true }; if awake() >= end { return false }; usleep(15_000) } }
/// A place in a window as parts of it, from 0 to 1.
func parts(_ given: CGRect, of window: CGRect) -> [Double] { let seen = given.intersection(window), box = seen.isNull ? given : seen; return [(box.minX - window.minX) / window.width, (box.minY - window.minY) / window.height, box.width / window.width, box.height / window.height].map { (Double($0) * 10_000).rounded() / 10_000 } }
/// And back. Nil when it is no place in it.
func point(_ x: Double, _ y: Double, in window: CGRect) -> CGPoint? { return (0...1).contains(x) && (0...1).contains(y) ? CGPoint(x: window.minX + min(window.width - 1, window.width * x), y: window.minY + min(window.height - 1, window.height * y)) : nil }

/// The windows that a card's steps may use, out of all that its app has: what a step opened, the newest first, then the card's own, then the dialogs. None when its own is gone.
/// Never another one that was there before, whatever it shows. `before`: those that were there when the task began, and the highest number then. `since`: how long after a step of ours a window came, if one came before it.
struct Its { let number: UInt32, isDialog: Bool; var since: Double? = nil, isTold = false }
struct Before { var windows: Set<UInt32> = [], highest: UInt32 = 0 }
func chosen(_ all: [Its], card: UInt32, before: Before) -> [UInt32] {
    guard all.contains(where: { $0.number == card }) else { return [] }
    let fresh = all.filter { w in !w.isDialog && w.number != card && w.number != 0 && !before.windows.contains(w.number) && (w.number > before.highest || w.isTold) && w.since.map { (0...10).contains($0) } ?? false }
    return fresh.map { $0.number }.sorted(by: >).prefix(3) + [card] + all.filter { $0.isDialog && $0.number != card }.prefix(4).map { $0.number }
}

func parent(_ of: AXUIElement) -> AXUIElement? { return element(of, kAXParentAttribute) }

/// Parts of macOS that no header names. Each may be missing, then what needs it says so.
enum Inner {
    private static let from = dlopen("/System/Library/PrivateFrameworks/SkyLight.framework/SkyLight", RTLD_LAZY)
    private static func find<T>(_ name: String, _ as_: T.Type) -> T? { _ = from; return dlsym(UnsafeMutableRawPointer(bitPattern: -2), name).map { unsafeBitCast($0, to: T.self) } }
    static let number = find("_AXUIElementGetWindow", (@convention(c) (AXUIElement, UnsafeMutablePointer<UInt32>) -> Int32).self)
    static let post = find("SLEventPostToPid", (@convention(c) (pid_t, CGEvent) -> Void).self)
    static let place = find("CGEventSetWindowLocation", (@convention(c) (CGEvent, CGPoint) -> Void).self)
    static let token = find("_AXUIElementCreateWithRemoteToken", (@convention(c) (CFData) -> Unmanaged<AXUIElement>?).self)
    static let process = find("GetProcessForPID", (@convention(c) (pid_t, UnsafeMutableRawPointer) -> Int32).self)
    static let record = find("SLPSPostEventRecordTo", (@convention(c) (UnsafeRawPointer, UnsafeRawPointer) -> Int32).self)
}
/// What macOS itself sends to an app when a window of it gets the keyboard. Kind 13 says that the app is in use (`more` 1) or not any more (2).
/// 1 and 2 are a press that only makes the window the one with the keyboard. Sent to that app alone it changes nothing on the screen.
func record(_ kind: UInt8, _ window: UInt32, _ more: UInt8 = 0) -> [UInt8] {
    var out = [UInt8](repeating: 0, count: 0xF8); out[4] = 0xF8; out[8] = kind; for i in 0..<4 { out[0x3C + i] = UInt8(truncatingIfNeeded: window >> UInt32(8 * i)) }
    if kind == 13 { out[0x8A] = more } else { out[0x3A] = 0x10; for i in 0x20..<0x30 { out[i] = 0xFF } }
    return out
}

/// The number of a window, as macOS counts them.
func numbered(_ window: AXUIElement) -> UInt32? { var out: UInt32 = 0; if let get = Inner.number, get(window, &out) == 0, out != 0 { return out }; return nil }
/// Whether nothing of a window can be seen: it is on no screen, or others cover all of it. A window that lets a little through, such as the board, covers nothing.
func isUnseen(_ frame: CGRect, beneath: [CGRect]) -> Bool {
    let steps = (0..<12).map { (CGFloat($0) + 0.5) / 12 }
    return steps.allSatisfy { x in steps.allSatisfy { y in let at = CGPoint(x: frame.minX + frame.width * x, y: frame.minY + frame.height * y); return beneath.contains { $0.contains(at) } } }
}
/// Which window an event at a point is for: the topmost one there that is the card's own or hangs on it, such as a question or a list. `all`: those of the app, from front to back.
/// Another document that merely lies there is passed over. The picture on the card does not show it either.
struct Lies { let number: UInt32, frame: CGRect, hangs: Bool }
func topmost(_ all: [Lies], card: UInt32, at point: CGPoint) -> Lies? { for one in all where one.frame.contains(point) && (one.hangs || one.number == card) { return one }; return nil }
/// Whether what lies at a point may count as a part of the window that is on top there. `named`: it says so itself.
func isPart(_ named: Bool, ofAnother other: Bool, isOnScreen: Bool) -> Bool { return named || (isOnScreen && !other) }
/// What lies at a point of a window, asked of that window alone, also when another one of the same app lies over it. From the window down to the innermost thing.
func dig(_ window: AXUIElement, _ point: CGPoint) -> [AXUIElement] {
    var line = [window], asked = 0
    while line.count < 250 {
        guard let next = (value(line[line.count - 1], kAXChildrenAttribute) as? [AXUIElement] ?? []).reversed().first(where: { asked += 1; return asked < 3000 && frame($0)?.contains(point) ?? false }) else { break }
        line.append(next)
    }
    return line
}
/// A page that nobody can see does not even answer `nudge`: its description stays as it was, for as long as it is hidden. But it does bring it up to date when it
/// is told to do something. So it is told to show a thing that is in view already, and that moves nothing.
final class Wakes {
    private var hidden: [UInt32: (at: Double, is: Bool)] = [:], told: [UInt32: Double] = [:], things: [UInt32: AXUIElement] = [:]
    /// Whether the usual question does not reach this window.
    func isHidden(_ window: AXUIElement) -> Bool {
        guard let number = numbered(window) else { return false }; if let was = hidden[number], awake() - was.at < 0.25 { return was.is }
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? [], box = { (w: [String: Any]) in (w[kCGWindowBounds as String] as? [String: Any]).flatMap { CGRect(dictionaryRepresentation: $0 as CFDictionary) } }
        var out = true
        if let i = list.firstIndex(where: { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == number }), let its = box(list[i]), CGDisplayIsAsleep(CGMainDisplayID()) == 0 {
            let over = list[..<i], owner = list[i][kCGWindowOwnerPID as String] as? Int, middle = CGPoint(x: its.midX, y: its.midY)
            out = isUnseen(its, beneath: over.filter { ($0[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1 >= 1 }.compactMap(box)) || over.contains { $0[kCGWindowOwnerPID as String] as? Int == owner && box($0)?.contains(middle) ?? false }
        }
        hidden[number] = (awake(), out); return out
    }
    /// Whether its page may say what was true a while ago, because it is hidden and could not be told.
    func isOld(_ window: AXUIElement) -> Bool { return isHidden(window) && numbered(window).flatMap { things[$0] } == nil }
    /// The next one is told at once, however short ago it was.
    func again() { told = [:] }
    /// True when it was hidden and has been told.
    func wake(_ window: AXUIElement) -> Bool {
        guard isHidden(window), let number = numbered(window) else { return false }; if let was = told[number], awake() - was < 0.04 { return true }
        guard let thing = things[number].flatMap({ isInView($0) ? $0 : nil }) ?? find(window) else { things[number] = nil; return false }
        things[number] = thing; told[number] = awake(); return AXUIElementPerformAction(thing, "AXScrollToVisible" as CFString) == .success
    }
    private func find(_ window: AXUIElement) -> AXUIElement? {
        guard let whole = frame(window) else { return nil }; let isPage = { (e: AXUIElement) in value(e, kAXRoleAttribute) as? String == "AXWebArea" }
        for (x, y) in [(0.5, 0.5), (0.5, 0.35), (0.3, 0.5)] {
            let line = dig(window, CGPoint(x: whole.minX + whole.width * x, y: whole.minY + whole.height * y))
            if let page = line.lastIndex(where: isPage), let thing = line[(page + 1)...].last(where: isInView) { return thing }
        }
        var rest = [(window, false)], i = 0 // a page with little on it: one after the other
        while i < rest.count, i < 1500 { let (it, isInside) = rest[i]; i += 1; if isInside, isInView(it) { return it }; let inside = isInside || isPage(it); rest += (value(it, kAXChildrenAttribute) as? [AXUIElement] ?? []).map { ($0, inside) } }
        return nil
    }
    /// Whether all of it lies within everything that it is a part of, so that nothing has to move to show it.
    private func isInView(_ thing: AXUIElement) -> Bool {
        guard let box = frame(thing), box.width > 1, box.height > 1 else { return false }; var now = element(thing, kAXParentAttribute), steps = 0
        while let it = now, steps < 250 { if value(it, kAXRoleAttribute) as? String == kAXApplicationRole { return true }; if let around = frame(it), around.width > 0, !around.insetBy(dx: -1, dy: -1).contains(box) { return false }; now = element(it, kAXParentAttribute); steps += 1 }
        return steps > 0
    }
}
let wakes = Wakes()

/// One app that the board works in.
final class Seat {
    let app: NSRunningApplication, top: AXUIElement, pid: pid_t, id: String, name: String, browser: Bool; private(set) var web: Bool; private let isMaybe: Bool
    var shown: [Window] = [], base: [Window] = [] // the last look, and the last one that the board knows
    var all: Set<Ref> = [], hidden: Set<Ref> = [], wrote: Set<Ref> = [], lifted: Set<Ref> = [] // what the last look came across; what of it holds a secret; the boxes that were written in from here; what opens a menu of the Mac
    var acted = -1.0, began = -1.0, used = awake(), born = awake(), print = [[Int]](), looked = false
    var keyed: UInt32? // the window that was given the keyboard, though the app is not in front
    private(set) var leaps: Bool // it comes to the front by itself as soon as it hears that it is in use
    private var sent = -1.0, isWatched = false, leapt = false, cleared: Set<UInt32> = [] // whether it did so once, and the windows where it turned out to be something else
    private let lock = NSLock(); private var moved = -1.0, drew = -1.0, menus = 0, observer: AXObserver?
    // The card's window that the requests are about now, 0 without one; what was there when its task began; and what the last look at each card came across.
    private(set) var card: UInt32 = 0; private var before: [UInt32: Before] = [:], looks: [UInt32: Look] = [:], elements: [UInt32: AXUIElement] = [:], came: [UInt32: (since: Double?, isTold: Bool)] = [:]
    private struct Look { let shown: [Window], base: [Window], all: Set<Ref>, hidden: Set<Ref> }
    private var asked = -100.0, mine = false; private let asks = ["AXManualAccessibility", "AXEnhancedUserInterface"]
    init(_ app: NSRunningApplication, _ id: String, _ pid: pid_t) { // the number comes along, because an app that started itself anew may still be listed without one
        self.app = app; self.id = id; self.pid = pid; leaps = Seat.leaps(id); top = AXUIElementCreateApplication(pid); name = app.localizedName ?? id
        browser = browsers().contains(id); web = browser || (app.bundleURL.map(isWebMade) ?? false); isMaybe = web && !browser && (app.bundleURL.map(isMaybeWebMade) ?? false)
        mine = !asks.contains { value(top, $0) as? Bool ?? false }; watch()
    }
    var changed: Double { lock.lock(); defer { lock.unlock() }; return moved }
    var opened: Int { lock.lock(); defer { lock.unlock() }; return menus } // how many menus have opened
    var drawn: Double { lock.lock(); defer { lock.unlock() }; return drew }
    func stir(drawn: Bool, menu: Bool = false) { lock.lock(); moved = awake(); if drawn { drew = moved }; if menu { menus += 1 }; lock.unlock() }
    private static let small = [kAXFocusedUIElementChangedNotification, kAXFocusedWindowChangedNotification, kAXMenuClosedNotification, kAXValueChangedNotification, kAXTitleChangedNotification, kAXSelectedChildrenChangedNotification, kAXSelectedRowsChangedNotification, kAXApplicationDeactivatedNotification, "AXExpandedChanged"]
    /// Lets the app tell by itself when something in it changes. Not every app does, so `glance` looks as well.
    private func watch() {
        let told: AXObserverCallback = { _, it, what, me in
            let seat = Unmanaged<Seat>.fromOpaque(me!).takeUnretainedValue(), what = what as String
            if what == kAXWindowCreatedNotification, let number = seat.number(it) { seat.comes(number, isTold: true) }
            if what == kAXApplicationDeactivatedNotification { seat.keyed = nil }; seat.stir(drawn: !Seat.small.contains(what), menu: what == kAXMenuOpenedNotification)
        }
        guard AXObserverCreate(pid, told, &observer) == .success, let observer else { return }
        for what in [kAXFocusedUIElementChangedNotification, kAXFocusedWindowChangedNotification, kAXWindowCreatedNotification, kAXSheetCreatedNotification, kAXMenuOpenedNotification, kAXMenuClosedNotification, kAXValueChangedNotification, kAXTitleChangedNotification, kAXSelectedChildrenChangedNotification, kAXSelectedRowsChangedNotification, kAXRowCountChangedNotification, kAXUIElementDestroyedNotification, kAXCreatedNotification, kAXLayoutChangedNotification, kAXApplicationDeactivatedNotification, "AXLoadComplete", "AXLiveRegionChanged", "AXExpandedChanged"] { AXObserverAddNotification(observer, top, what as CFString, Unmanaged.passUnretained(self).toOpaque()) }
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes)
    }
    /// Asks an app that is made like a browser to describe its page. Asking again too soon starts its own wait again.
    /// Some of them, such as Spotify, only listen while they are in use, and later take it for an old story. Then the app is told that it is in use and asked afresh; on the screen nothing changes.
    func listen() {
        if !web || awake() - asked < (isAsleep ? 2.5 : 5) { return }
        if mine, isAsleep, let window = shown.first(where: { !$0.isMenu }) { _ = give(window.element); for a in asks { AXUIElementSetAttributeValue(top, a as CFString, kCFBooleanFalse) }; usleep(30_000) }
        asked = awake(); for a in asks { AXUIElementSetAttributeValue(top, a as CFString, kCFBooleanTrue) }
    }
    private var isAsleep: Bool { return !browser && asked > 0 && looked && !shown.contains { $0.pageElement != nil } }
    /// Its page describes itself. One with nothing on it, such as a new tab, does that too: then its place in the window is there and stays empty for a moment.
    var isWarm: Bool { return looked && (!web || knew || isSilent || shown.contains { $0.inner > 0 || $0.secret }) }
    /// A new tab of a browser: nothing stands in its address bar, so there is no page to wait for. A browser takes two seconds until it describes the first one.
    var isEmptyTab: Bool {
        guard browser, let window = shown.first(where: { !$0.isMenu }), window.pageElement == nil else { return false }
        let bars = window.things.filter { !$0.web && ["AXTextField", "AXComboBox"].contains($0.role) }; guard let bar = bars.max(by: { frame($0.element)?.width ?? 0 < frame($1.element)?.width ?? 0 }) else { return false }
        return (value(bar.element, kAXValueAttribute) as? String ?? "").isEmpty
    }
    /// An app that only has the engine of a browser with it is taken for an ordinary one when its window says enough without a page, and for a web one as soon as a page is there. True when that has changed.
    func weigh() -> Bool {
        if !isMaybe { return false }; let was = web; web = shown.contains { $0.pageElement != nil } || !shown.contains { !$0.isMenu && spoken($0.tree) > 8 }; return was != web
    }
    var isSilent = false // it was waited for long enough, and it describes no page
    private var knew = false, blank = -1.0
    /// After a look: whether there is a page, and since when it has had nothing to say.
    private func learn() {
        if shown.contains(where: { $0.inner > 0 }) { knew = true; return }
        guard shown.contains(where: { $0.pageElement != nil && !$0.loading }) else { blank = -1; return }
        if blank < 0 { blank = awake() } else if awake() - blank > 0.35 { knew = true }
    }
    /// Everything back as it was found.
    func letGo() {
        rest(); if let observer { CFRunLoopRemoveSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(observer), .commonModes) }; observer = nil
        if mine && asked > 0 { for a in asks { AXUIElementSetAttributeValue(top, a as CFString, kCFBooleanFalse) } }
    }

    // MARK: Looking

    var isFront: Bool { return NSWorkspace.shared.frontmostApplication?.processIdentifier == pid }
    func number(_ window: AXUIElement) -> UInt32? {
        if let out = numbered(window) { return out }
        guard let box = frame(window) else { return nil } // by its place, when only one lies there
        let same = (CGWindowListCopyWindowInfo([.excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []).filter { w in w[kCGWindowOwnerPID as String] as? Int == Int(pid) && (w[kCGWindowBounds as String] as? [String: Any]).flatMap { CGRect(dictionaryRepresentation: $0 as CFDictionary) } == box }
        return same.count == 1 ? same[0][kCGWindowNumber as String] as? UInt32 : nil
    }
    /// The page of a window, without reading the window.
    private func page(_ window: AXUIElement) -> URL? {
        var line = [window], seen = 0
        while !line.isEmpty && seen < 300 { let one = line.removeFirst(); seen += 1; if value(one, kAXRoleAttribute) as? String == "AXWebArea" { return value(one, kAXURLAttribute) as? URL }; line += value(one, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
        return nil
    }
    /// Notes when a window came, counted from our last step. What the person opens themselves meanwhile is theirs.
    private func comes(_ number: UInt32, isTold: Bool) { let since = acted < 0 ? nil : awake() - acted; lock.lock(); if came[number].map({ isTold && !$0.isTold }) ?? true { came[number] = (since, isTold) }; lock.unlock() }
    /// Whether a window came that no look has shown yet.
    func hasNew() -> Bool {
        guard card != 0, let known = before[card] else { return false }; let seen = Set(shown.compactMap { number($0.element) })
        return listed().contains { w in number(w).map { $0 != 0 && $0 != card && !known.windows.contains($0) && !seen.contains($0) } ?? false }
    }
    private func listed() -> [AXUIElement] { return value(top, kAXWindowsAttribute) as? [AXUIElement] ?? [] }
    /// Turns to the window of a card. Two cards can show windows of the same app, and each keeps what was seen in it.
    func turn(to number: UInt32, begin: Bool) {
        if number != card { looks[card] = Look(shown: shown, base: base, all: all, hidden: hidden); card = number; let was = looks[number]; shown = was?.shown ?? []; base = was?.base ?? []; all = was?.all ?? []; hidden = was?.hidden ?? []; print = shown.isEmpty ? [] : glance() }
        if number == 0 || !(begin || before[number] == nil) { return }
        let now = listed().compactMap(self.number); before[number] = Before(windows: Set(now), highest: max(now.max() ?? 0, Seat.numbers().max() ?? 0))
    }
    private static func numbers() -> [UInt32] { return (CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []).compactMap { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value } }
    /// The app a window belongs to. Nil when there is no such window any more.
    static func owner(of number: UInt32) -> pid_t? { // all of them, because one that is minimised is not found by its number alone
        return ((CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []).first { ($0[kCGWindowNumber as String] as? NSNumber)?.uint32Value == number }?[kCGWindowOwnerPID as String] as? NSNumber)?.int32Value
    }
    /// A window that the app does not list, because it is on another desktop. It still answers to who knows it, so it is looked for by its number.
    private func far(_ number: UInt32) -> AXUIElement? {
        if let it = elements[number], self.number(it) == number, value(it, kAXRoleAttribute) != nil { return it }
        guard Seat.owner(of: number) == pid, let make = Inner.token else { return nil }; let end = awake() + 1
        for i in UInt64(0)..<3000 where awake() < end {
            var token = Data(count: 20); token.withUnsafeMutableBytes { $0.storeBytes(of: pid, toByteOffset: 0, as: pid_t.self); $0.storeBytes(of: 0x636f636f, toByteOffset: 8, as: Int32.self); $0.storeBytes(of: UInt32(i), toByteOffset: 12, as: UInt32.self) }
            if let it = make(token as CFData)?.takeRetainedValue(), self.number(it) == number, value(it, kAXRoleAttribute) as? String == kAXWindowRole { return it }
        }
        return nil
    }
    /// The windows that a request with a number may use.
    private func pick(_ given: [AXUIElement]) -> [AXUIElement] {
        var all = given.compactMap { w in number(w).map { (number: $0, element: w) } }
        if !all.contains(where: { $0.number == card }), let it = far(card) { all.append((card, it)) }
        for w in all { elements[w.number] = w.element; if before[card]?.windows.contains(w.number) != true { comes(w.number, isTold: false) } }
        lock.lock(); let came = self.came; lock.unlock()
        let take = chosen(all.map { Its(number: $0.number, isDialog: isDialog($0.element), since: came[$0.number]?.since, isTold: came[$0.number]?.isTold ?? false) }, card: card, before: before[card] ?? Before())
        let mine = take.compactMap { n in all.first { $0.number == n }?.element }, isBox = { (e: AXUIElement) in boxes.contains(value(e, kAXRoleAttribute) as? String ?? "") }
        return mine.filter { !isBox($0) } + mine.filter(isBox) // a box that lies over a window is no window to work in
    }
    /// Whether this is not the card's window itself but one that came with it.
    func isBeside(_ window: AXUIElement) -> Bool { return card != 0 && number(window) != card }
    /// Every window that lies in the Dock, and every one of an app that is hidden, calls itself a dialog. That does not make it one.
    private func isDialog(_ w: AXUIElement) -> Bool {
        if value(w, kAXModalAttribute) as? Bool == true { return true }
        return ["AXDialog", "AXSystemDialog"].contains(value(w, kAXSubroleAttribute) as? String ?? "") && !isSmall(w) && value(top, kAXHiddenAttribute) as? Bool != true
    }
    /// Whether it lies in the Dock. There it can be read, but takes no key and no click.
    func isSmall(_ w: AXUIElement) -> Bool { return value(w, kAXMinimizedAttribute) as? Bool == true }
    /// The windows that belong to a card: the one in front, or the first that shows the site, and the dialogs of the app.
    private func pick(_ all: [AXUIElement], _ host: String?) -> [AXUIElement] {
        if self.card != 0 { return pick(all) }
        let some = all.filter { !isDialog($0) }, plain = some.filter { !isSmall($0) } + some.filter(isSmall); let main = plain.first { host == nil || site(page($0)?.host) == site(host) } ?? plain.first
        return (main.map { [$0] } ?? []) + all.filter(isDialog).prefix(4)
    }
    private var isAgain = false // it is read once more, because it turned out to be of another kind
    /// Reads the windows.
    func look(card: Bool, host: String?, _ most: Double = 6) {
        began = awake(); sawPrivate = false; sawBlocked = false; sawSlow = false; hands = true; quiet = false; inBrowser = browser; webMade = web; keepsKinds = true
        if kinds.count > 80_000 { kinds = [:] }
        known = shown.filter { !$0.isMenu }.map { $0.element }
        shown = windows(of: top, until: Date().addingTimeInterval(most), pick: card || self.card != 0 ? { self.pick($0, host) } : nil)
        all = Set(shown.flatMap { $0.all }.map(Ref.init)); hidden = Set(shown.flatMap { $0.hidden }.map(Ref.init)); looked = true; learn(); if weigh() { kinds = [:]; if !isAgain { isAgain = true; defer { isAgain = false }; return look(card: card, host: host, most) } }; print = glance()
    }
    /// A few things that are cheap to ask: when these stay the same and the app tells of no change, it stands still. First what is there and where, then what it says.
    func glance() -> [[Int]] {
        var out: [Int] = [], says: [Int] = []; let plain = shown.filter { !$0.isMenu }
        if web { for w in plain { nudge(top, w.element) } }
        let one = { (element: AXUIElement, from: CGPoint, isFocus: Bool) in
            var found: CFArray?; let got = AXUIElementCopyMultipleAttributeValues(element, [kAXTitleAttribute, kAXValueAttribute, kAXURLAttribute, kAXPositionAttribute, "AXLoaded"] as CFArray, AXCopyMultipleAttributeOptions(), &found)
            guard got == .success, let all = found as? [AnyObject] else { if isFocus { says.append(Int(got.rawValue)) } else { out.append(Int(got.rawValue)) }; return }
            for it in all { // where it lies counts from the corner of its window: the board may move that
                var at = CGPoint.zero; if CFGetTypeID(it) != AXValueGetTypeID() { says.append("\(it)".hashValue); continue }
                let place = AXValueGetValue(it as! AXValue, .cgPoint, &at) ? Int(at.x - from.x) &* 100_000 &+ Int(at.y - from.y) : 0; if isFocus { says.append(place) } else { out.append(place) }
            }
        }
        out.append((value(top, kAXWindowsAttribute) as? [AXUIElement])?.count ?? -1); out.append((value(top, kAXChildrenAttribute) as? [AXUIElement])?.count ?? -1)
        for (i, w) in plain.enumerated() {
            let corner = frame(w.element)?.origin ?? .zero, step = max(1, w.things.count / 24); if i == 0, let now = element(top, kAXFocusedUIElementAttribute) { says.append(Int(bitPattern: CFHash(now))); one(now, corner, true) }
            for it in [w.pageElement].compactMap({ $0 }) + stride(from: 0, to: w.things.count, by: step).map({ w.things[$0].element }) { one(it, corner, false) }
        }
        return [out, says]
    }
    /// Whether nobody can see a page of it now.
    var isHidden: Bool { return shown.contains { !$0.isMenu && $0.pageElement != nil && wakes.isHidden($0.element) } }
    /// A page tells of a change a moment after it was asked. So before a read it is asked, and gets that moment.
    func freshen() {
        if !web { return }; let plain = shown.filter { !$0.isMenu }.map { $0.element }; if plain.isEmpty { return }
        wakes.again(); let from = awake(); _ = soon(0.2) { for w in plain { nudge(top, w) }; return awake() - from >= 0.04 && awake() - changed >= 0.03 }
    }
    /// Waits until the app stands still. False when it did not in that time.
    func settle(_ most: Double, _ isStopped: () -> Bool) -> Bool {
        let from = awake()
        while !isStopped() {
            let now = glance(); if now != print { let isDrawn = now.first != print.first; print = now; stir(drawn: isDrawn) }
            if isSettled(now: awake(), acted: acted, changed: changed, drawn: drawn) { return true }
            if awake() - from >= most { return false }; usleep(15_000)
        }
        return false
    }

    // MARK: The menu bar

    struct Item { let name: String, element: AXUIElement, isOn: Bool, letter: String, code: Int?, with: Int }
    private var bar: (items: [Item], at: Double)?, shortcuts: (items: [Item], at: Double)?
    private static let about = [kAXTitleAttribute, kAXEnabledAttribute, kAXMenuItemCmdCharAttribute, kAXMenuItemCmdVirtualKeyAttribute, kAXMenuItemCmdModifiersAttribute] as CFArray
    private func item(_ element: AXUIElement) -> Item {
        var found: CFArray?; AXUIElementCopyMultipleAttributeValues(element, Seat.about, AXCopyMultipleAttributeOptions(), &found); let all = found as? [AnyObject] ?? []
        func at<T>(_ i: Int, _ as_: T.Type) -> T? { return i < all.count ? all[i] as? T : nil }
        return Item(name: tidy(at(0, String.self) ?? ""), element: element, isOn: at(1, NSNumber.self)?.boolValue ?? true, letter: (at(2, String.self) ?? "").lowercased(), code: at(3, NSNumber.self)?.intValue, with: at(4, NSNumber.self)?.intValue ?? 8)
    }
    /// The menus of the app, without the one with the apple: that belongs to the Mac.
    func menuBar() -> [Item] {
        if let bar, awake() - bar.at < 20, isWhole(bar.items.count) { return bar.items }
        let kids = element(top, kAXMenuBarAttribute).flatMap { value($0, kAXChildrenAttribute) as? [AXUIElement] } ?? [], items = kids.dropFirst().map(item).filter { !$0.name.isEmpty }
        bar = (items, awake()); return items
    }
    /// What is in a menu, or in the menu that an item opens. Nothing has to be open for that.
    func items(in item: Item) -> [Item] {
        let menus = (value(item.element, kAXChildrenAttribute) as? [AXUIElement] ?? []).filter { value($0, kAXRoleAttribute) as? String == kAXMenuRole }
        return menus.flatMap { value($0, kAXChildrenAttribute) as? [AXUIElement] ?? [] }.map(self.item).filter { !$0.name.isEmpty }
    }
    /// The item that a shortcut stands for. `with` counts as the menu does: 1 Shift, 2 Option, 4 Control.
    func item(for key: String, code: CGKeyCode, with: Int) -> Item? {
        let isIt = { (one: Item) in one.with == with && (one.letter == key || (one.letter.isEmpty && one.code == Int(code))) }
        // Some menus, such as that of the history, are made anew all the time, and then another item stands at the old place.
        if let old = shortcuts, awake() - old.at < 60 { guard let was = old.items.first(where: isIt) else { return nil }; let now = item(was.element); if isIt(now), now.name == was.name { return now } }
        do {
            var all: [Item] = [], line = menuBar(), depth = 0; let end = awake() + 1
            while !line.isEmpty, depth < 3, awake() < end { let next = line.flatMap(items(in:)); all += next.filter { $0.with & 8 == 0 && (!$0.letter.isEmpty || $0.code != nil) }; line = next.filter { $0.letter.isEmpty && $0.code == nil }; depth += 1 }
            shortcuts = (all, isWhole(menuBar().count) ? awake() : -100)
        }
        return shortcuts?.items.first(where: isIt)
    }

    // MARK: Straight to the window

    /// Some apps lay a box that is written in over their window, as a part of none: the Finder does it with the name of a file.
    static func isOver(_ now: AXUIElement, _ window: AXUIElement) -> Bool {
        var it = now, steps = 0; while let next = parent(it), value(next, kAXRoleAttribute) as? String != kAXApplicationRole, steps < 40 { it = next; steps += 1 }
        guard boxes.contains(value(it, kAXRoleAttribute) as? String ?? ""), let its = frame(it), let whole = frame(window) else { return false }; return whole.insetBy(dx: -2, dy: -2).contains(its)
    }
    static func has(_ window: AXUIElement, _ now: AXUIElement) -> Bool { return isIn(now, window) || isOver(now, window) }
    /// The apps that do so, such as CapCut's editor. Over the board that window would lie on top of everything, so these are not told. The mouse works in them all the
    /// same, and letters in a box that was clicked into. Only what is a shortcut of the whole window waits until it is really in front.
    /// Any other app is noticed the first time it does it, and is known from then on.
    static func leaps(_ id: String, _ kept: UserDefaults = .standard) -> Bool { let id = id.lowercased(); return id == "com.lemon.lvoverseas" || (kept.stringArray(forKey: "leaps") ?? []).contains(id) }
    static func learn(_ id: String, _ kept: UserDefaults = .standard) { let id = id.lowercased(); if !leaps(id, kept) { kept.set((kept.stringArray(forKey: "leaps") ?? []) + [id], forKey: "leaps") } }
    /// Looks for a moment whether the app comes to the front now that it was told. Then what was in front comes back at once.
    private func watchLeap(_ was: NSRunningApplication?) {
        lock.lock(); let isOn = isWatched; isWatched = true; lock.unlock(); if isOn { return }
        Thread.detachNewThread { [self] in
            let came = soon(0.8) { self.isFront } && !isPerson(idle: untouched(), sinceOwn: awake() - sent); if came { returnTo(was, from: pid) }
            lock.lock(); isWatched = false; if came { leapt = true }; lock.unlock()
        }
    }
    var isSuspect: Bool { lock.lock(); defer { lock.unlock() }; return leapt || isWatched }
    /// What came after a step may have come from the step. So it is told once more with nothing else going on: only when it comes to the front again it is one of these.
    func prove() {
        lock.lock(); let isOpen = leapt && !isWatched; if isOpen { leapt = false }; lock.unlock(); guard isOpen, !leaps, !isFront, let window = shown.first(where: { !$0.isMenu })?.element, let number = number(window) else { return }
        rest(); usleep(150_000); let from = awake(), was = NSWorkspace.shared.frontmostApplication; if isFront { return }; cleared.insert(number) // so that nothing else watches now
        guard give(window) else { return }; let came = soon(0.8) { self.isFront }; if untouched() < awake() - from { cleared.remove(number); return } // it was the person, or cannot be told
        if came { leaps = true; keyed = nil; Seat.learn(id); returnTo(was, from: pid) }
    }
    /// Whether a window takes the mouse now.
    func takesMouse(_ window: AXUIElement) -> Bool { return leaps && !isFront ? number(window) != nil : give(window) }
    /// Gives a window the keyboard within its app, as far as that app knows. On the screen nothing changes, and the person's own app keeps theirs.
    func give(_ window: AXUIElement) -> Bool {
        guard let to = number(window) else { return false }
        let has = { () -> Bool in guard let now = element(self.top, kAXFocusedWindowAttribute) else { return element(self.top, kAXFocusedUIElementAttribute).map { Seat.isOver($0, window) } ?? false }; return isIn(now, window) }
        if (isFront || keyed == to) && has() { return true }; if leaps { return false }
        guard let post = Inner.record, let find = Inner.process else { return false }
        var who = [UInt8](repeating: 0, count: 8); if find(pid, &who) != 0 { return false }
        let was = cleared.contains(to) || isFront ? nil : NSWorkspace.shared.frontmostApplication // it may be there before this has ended
        if let old = element(top, kAXFocusedWindowAttribute).flatMap(number), old != to { _ = post(who, record(13, old, 2)); usleep(20_000) }
        for _ in 0..<2 { if post(who, record(13, to, 1)) == 0, post(who, record(1, to)) == 0, post(who, record(2, to)) == 0, soon(0.25, has) { keyed = to; if was != nil { watchLeap(was) }; return true } }
        return false
    }
    /// The app learns that it is not in use any more. Not when it really is by now.
    func rest() {
        guard let was = keyed else { return }; keyed = nil; if isFront { return }
        var who = [UInt8](repeating: 0, count: 8); if let post = Inner.record, let find = Inner.process, find(pid, &who) == 0 { _ = post(who, record(13, was, 2)) }
    }
    func send(_ event: CGEvent?) { guard let event else { return }; sent = awake(); if let post = Inner.post { event.setIntegerValueField(CGEventField(rawValue: 40)!, value: Int64(pid)); post(pid, event) } else { event.postToPid(pid) } }
    private static var gesture = Int64(getpid())
    /// A mouse whose events go to one window only. The real pointer stays where it is.
    func mouse(_ window: UInt32, _ frame: CGRect, with held: CGEventFlags = []) -> Mouse {
        let mouse = Mouse(); Seat.gesture += 1; let gesture = Seat.gesture; mouse.put = { _ in }
        mouse.send = { [self] kind, at, times in
            guard let event = CGEvent(mouseEventSource: CGEventSource(stateID: .privateState), mouseType: kind, mouseCursorPosition: at, mouseButton: [.rightMouseDown, .rightMouseUp].contains(kind) ? .right : .left) else { return }
            aim(event, window, CGPoint(x: at.x - frame.minX, y: at.y - frame.minY)); event.flags = held; event.setIntegerValueField(.mouseEventClickState, value: Int64(kind == .mouseMoved ? 0 : times))
            event.setIntegerValueField(CGEventField(rawValue: 58)!, value: gesture); send(event)
        }
        return mouse
    }
    /// Says for which window an event is, and where in it.
    func aim(_ event: CGEvent, _ window: UInt32, _ at: CGPoint) { event.flags = []; Inner.place?(event, at); for field in [UInt32(51), 91, 92] { event.setIntegerValueField(CGEventField(rawValue: field)!, value: Int64(window)) } }
}

/// One step in a window that may lie beneath another one. `card`: it never comes to the front, whatever happens.
final class Reach {
    typealias Bad = String // nil: it is done
    let seat: Seat, card: Bool, isStopped: () -> Bool, show: ([Double]) -> Void; private(set) var how = "ax", isBlind = false, isIgnored = false, asksNew = false, moved: Bool?; private var pointed = false, begun: () -> Void = {}
    lazy var hand = Hands(pid: seat.pid, app: seat.top, web: seat.web) { [seat] in if let its = seat.app.bundleURL { open(its, front: true, wait: 3) } }
    init(_ seat: Seat, card: Bool, isStopped: @escaping () -> Bool, show: @escaping ([Double]) -> Void) { self.seat = seat; self.card = card; self.isStopped = isStopped; self.show = show }

    /// Tells the board where it is about to act, once in a step.
    private func at(_ box: CGRect?, _ window: Window) { if pointed { return }; guard let box, let whole = frame(window.element) else { return }; pointed = true; show(parts(box, of: whole)) }
    private func at(_ thing: Thing, _ window: Window) { if pointed { return }; bringIntoView(thing, window); at(frame(thing.element), window) }
    private func isInView(_ thing: Thing, _ window: Window) -> Bool { guard let box = frame(thing.element), let whole = frame(window.element) else { return false }; return whole.contains(CGPoint(x: box.midX, y: box.midY)) }
    private func bringIntoView(_ thing: Thing, _ window: Window) { if isInView(thing, window) { return }; AXUIElementPerformAction(thing.element, "AXScrollToVisible" as CFString); _ = soon(0.3) { isInView(thing, window) } }
    /// Asks the app to do something. An app that shows a menu answers only when that is closed again, so the menu itself is answer enough.
    private func ask(_ element: AXUIElement, _ action: String) -> AXError {
        final class Box { var result: AXError? }; let box = Box(), done = DispatchSemaphore(value: 0), menus = seat.opened
        Thread.detachNewThread { box.result = AXUIElementPerformAction(element, action as CFString); done.signal() }
        for _ in 0..<200 { if done.wait(timeout: .now() + 0.015) == .success { return box.result ?? .failure }; if seat.opened != menus { return .success } }
        return .cannotComplete
    }

    /// Where an event at a point of the window has to go: to this window, or to one that hangs on it and lies over it there.
    struct Aim { let number: UInt32, frame: CGRect, element: AXUIElement?, isOwn: Bool, isOnScreen: Bool }
    private func aim(_ point: CGPoint, _ window: Window) -> Aim? {
        guard let card = seat.number(window.element), let own = frame(window.element) else { return nil }
        let listed = (value(seat.top, kAXWindowsAttribute) as? [AXUIElement] ?? []).compactMap { w in seat.number(w).map { ($0, w) } }; var all: [Lies] = [], isOnScreen = false
        for w in CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? [] where w[kCGWindowOwnerPID as String] as? Int == Int(seat.pid) && (w[kCGWindowAlpha as String] as? NSNumber)?.doubleValue ?? 1 > 0 {
            guard let number = (w[kCGWindowNumber as String] as? NSNumber)?.uint32Value, let box = (w[kCGWindowBounds as String] as? [String: Any]).flatMap({ CGRect(dictionaryRepresentation: $0 as CFDictionary) }) else { continue }; if number == card { isOnScreen = true; break } // what lies beneath it hides nothing
            // A document says that it is one. What the app does not even list is a sheet, a list or a hint, and smaller than the window it belongs to.
            let its = listed.first { $0.0 == number }?.1, hangs = its.map { value($0, kAXSubroleAttribute) as? String != kAXStandardWindowSubrole as String } ?? (box.width <= own.width + 40 && box.height <= own.height + 40 && box.intersects(own))
            all.append(Lies(number: number, frame: box, hangs: hangs))
        }
        guard let top = topmost(all + [Lies(number: card, frame: own, hangs: false)], card: card, at: point) else { return nil }
        return top.number == card ? Aim(number: card, frame: own, element: window.element, isOwn: true, isOnScreen: isOnScreen) : Aim(number: top.number, frame: top.frame, element: listed.first { $0.0 == top.number }?.1, isOwn: false, isOnScreen: true)
    }

    // MARK: What must not be touched

    /// The same for one window: another one of this app may lie over it, and would answer instead.
    private func hit(_ point: CGPoint, _ window: Window) -> AXUIElement? {
        let now = hit(point); if let now { guard !isIn(now, window.element), let over = above(now).first(where: { value($0, kAXRoleAttribute) as? String == kAXWindowRole }), value(over, kAXSubroleAttribute) as? String == kAXStandardWindowSubrole, !CFEqual(over, window.element) else { return now } }
        return dig(window.element, point).last
    }
    /// What of this app lies at a point of its window. A page says at first what lay there before, so it is asked until two answers are the same.
    private func hit(_ point: CGPoint) -> AXUIElement? {
        var last: AXUIElement?
        for _ in 0..<5 { var now: AXUIElement?; if AXUIElementCopyElementAtPosition(seat.top, Float(point.x), Float(point.y), &now) != .success { return nil }; if let now, let last, CFEqual(now, last) { return now }; last = now; if seat.web { usleep(8_000) } }
        return last
    }
    private func above(_ element: AXUIElement) -> [AXUIElement] { var out: [AXUIElement] = [], now: AXUIElement? = element; while let it = now, out.count < 250 { out.append(it); now = parent(it) }; return out }
    private func hit(_ point: CGPoint, _ window: Window, _ aim: Aim) -> AXUIElement? {
        if aim.isOwn { return hit(point, window) }; let now = hit(point); guard let its = aim.element, !(now.map { isIn($0, its) } ?? false) else { return now }; return dig(its, point).last
    }
    /// What speaks against using what lies at a point: it does not belong to this window or to what hangs on it, or it holds a secret, or lies in a page that does.
    private func isBarred(_ point: CGPoint, _ window: Window) -> Bad? {
        guard let aim = aim(point, window) else { return "gone" }
        var whose: pid_t = 0; guard let hit = hit(point, window, aim), AXUIElementGetPid(hit, &whose) == .success, whose == seat.pid else { return "gone" }
        let line = above(hit), isPage = { (e: AXUIElement) in value(e, kAXRoleAttribute) as? String == "AXWebArea" }
        // Some apps name no way from a thing up to its window. macOS has said that this window is on top there, so only a thing that names another window is in the way.
        let others = (value(seat.top, kAXWindowsAttribute) as? [AXUIElement] ?? []).filter { w in !(aim.element.map { CFEqual($0, w) } ?? false) }
        guard isPart(line.contains { it in aim.element.map { CFEqual($0, it) } ?? false }, ofAnother: line.contains { it in others.contains { CFEqual($0, it) } }, isOnScreen: aim.isOnScreen) else { return "gone" }
        if line.contains(where: { seat.hidden.contains(Ref($0)) }) || line.prefix(4).contains(where: isSecret) { return "secret" }
        if seat.hidden.contains(where: { frame($0.element)?.contains(point) ?? false }) { return "secret" }
        return line.contains { isPage($0) && (value($0, kAXURLAttribute) as? URL).map(isSecret(page:)) ?? false } ? "secret" : nil
    }
    /// What has the keyboard in this app now, when it may be typed into. A box that the last look did not come across is looked at first.
    private func focus(_ window: Window, look: () -> Void) -> (element: AXUIElement?, isFree: Bool, isAddress: Bool) {
        guard let now = element(seat.top, kAXFocusedUIElementAttribute) else { return (nil, !window.secret, false) }; if isSecret(now) { return (now, false, false) }
        let line = above(now), role = value(now, kAXRoleAttribute) as? String ?? "", isBox = boxes.contains(role) || canSet(now, kAXValueAttribute)
        let page = line.last { value($0, kAXRoleAttribute) as? String == "AXWebArea" }, isAddress = seat.browser && isBox && page == nil && !line.contains { value($0, kAXRoleAttribute) as? String == kAXSheetRole }
        if let at = page.flatMap({ value($0, kAXURLAttribute) as? URL }), isSecret(page: at) { return (now, false, false) }
        if isAddress { return (now, true, true) }
        if isBox && !seat.all.contains(Ref(now)) { look() }
        if line.contains(where: { seat.hidden.contains(Ref($0)) }) || (isBox && !seat.all.contains(Ref(now))) { return (now, false, false) }
        return (now, page != nil || !window.secret || !CFEqual(now, window.element), false) // the window itself has it: then keys go to its page
    }
    /// What stands in the address bar goes somewhere with Return. An address that runs something or opens a file is never confirmed there, whoever wants it.
    private func isBadAddress(_ box: AXUIElement) -> Bool { return (value(box, kAXValueAttribute) as? String).map(isDangerous) ?? false }

    // MARK: Events for one window

    /// The mouse for one gesture. `stop` lets its button go.
    private func mouse(_ window: Window, _ aim: Aim? = nil, with held: CGEventFlags = []) -> Mouse? {
        guard Inner.place != nil, aim?.isOwn == false && aim?.element.map(seat.takesMouse) == true || seat.takesMouse(window.element), let number = aim?.number ?? seat.number(window.element), let box = aim?.frame ?? frame(window.element) else { return nil }
        let mouse = seat.mouse(number, box, with: held); return pressing.take(mouse, unless: isStopped) ? mouse : nil
    }
    private func click(_ at: CGPoint, _ window: Window, _ aim: Aim? = nil, right: Bool, twice: Bool, with held: CGEventFlags = []) -> Bad? {
        guard let mouse = mouse(window, aim, with: held) else { return isStopped() ? "stopped" : "did not work" }; defer { pressing.drop() }
        how = "event"; mouse.move(to: at); usleep(15_000)
        for times in twice ? [1, 2] : [1] { guard mouse.down(at, back: at, right: right, times: times) else { return "stopped" }; usleep(20_000); mouse.up(at); if twice && times == 1 { usleep(40_000) } }
        return nil
    }
    private func middle(_ thing: Thing, _ window: Window) -> CGPoint? {
        if !seat.web, loose.contains(thing.role) { // only what draws itself has such things
            _ = soon(2) { guard let its = frame(thing.element) else { return true }; return isStopped() || !isPiled(window.things.filter { loose.contains($0.role) }.compactMap { one in frame(one.element).flatMap { $0 == its ? (one.name, $0) : nil } }) }
        }
        for tried in 0..<2 {
            guard let box = frame(thing.element) else { return nil }; let point = CGPoint(x: box.midX, y: box.midY)
            if isInView(thing, window), let hit = hit(point, window) {
                if isIn(hit, thing.element) { return point }
                // An app that draws everything itself may answer with the window, or with what the thing lies in.
                if !seat.web, isIn(thing.element, hit), aim(point, window)?.isOwn == true, isBarred(point, window) == nil { return point }
            }
            if tried == 0 { AXUIElementPerformAction(thing.element, "AXScrollToVisible" as CFString); usleep(120_000) }
        }
        return nil
    }
    /// A click on a thing: straight to the window, and by the real pointer only when that cannot be done and the window may come forward.
    private func click(_ thing: Thing, _ window: Window, right: Bool = false, twice: Bool = false) -> Bad? {
        if frame(thing.element) == nil { return "gone" }
        if let point = middle(thing, window) { let bad = click(point, window, right: right, twice: twice); if bad == nil || bad == "stopped" { return bad } }
        if card || isStopped() { return isStopped() ? "stopped" : "did not work" }
        how = "front"; return hand.click(thing, window, right: right, twice: twice)
    }
    private func key(_ code: CGKeyCode, _ with: CGEventFlags = [], _ said: String = "") {
        for down in [true, false] {
            let event = CGEvent(keyboardEventSource: CGEventSource(stateID: .privateState), virtualKey: code, keyDown: down); event?.flags = with
            if !said.isEmpty { let all = Array(said.utf16); event?.keyboardSetUnicodeString(stringLength: all.count, unicodeString: all) }
            seat.send(event); usleep(4_000)
        }
    }
    /// Types letters, as long as `isMine` says that they still go where they should.
    private func keys(_ text: String, atOnce: Int = 12, _ isMine: () -> Bool) -> Bad? {
        for (i, line) in text.components(separatedBy: "\n").enumerated() {
            if i > 0 { if isStopped() { return "stopped" }; if !isMine() { return "no keyboard" }; key(36, .maskShift, "\r") } // alone, this key sends the message in a chat
            var rest = Substring(line); while !rest.isEmpty { if isStopped() { return "stopped" }; if !isMine() { return "no keyboard" }; key(0, [], String(rest.prefix(atOnce))); rest = rest.dropFirst(atOnce) }
        }
        return nil
    }

    // MARK: The steps

    func press(_ thing: Thing, _ window: Window, mouse: Bool, twice: Bool, _ isThere: () -> Bool) -> Bad? {
        if isOff(thing.role, web: thing.web, enabled: value(thing.element, kAXEnabledAttribute)) { return "disabled" }
        if let box = choice(around: thing.element) { at(thing, window); return isStopped() ? "stopped" : take(box, thing.role == "AXMenuItem" ? thing.name : nil, window) }
        if lifts(thing) { return "front" }; at(thing, window); if isStopped() { return "stopped" }
        let ticks = ["AXCheckBox", "AXSwitch"].contains(thing.role) // these are read back, and a second click would undo the first
        if (mouse || twice) && !ticks { return click(thing, window, twice: twice) }
        if thing.types {
            guard ["AXComboBox", "AXTextField", "AXTextArea"].contains(thing.role) || thing.web else { return "did not work" }
            return takeFocus(thing, window)
        }
        let can = actions(thing.element).contains("AXPress")
        if thing.role == "AXRadioButton", seat.browser, !thing.web { return turn(to: thing, window) }
        if ticks || thing.role == "AXRadioButton", let from = hand.state(thing) {
            if thing.role == "AXRadioButton" && from == 1 { return nil }
            if can {
                let result = ask(thing.element, kAXPressAction); if hand.turned(thing, from: from, in: window) || !isThere() || hand.state(thing) != from { return nil }
                // It is busy, and may still do it; and a page took it, but does not say so while nobody can see it. A second time would undo it.
                if result == .cannotComplete || (thing.web && result == .success) { return "did not work" }
            }
            if let bad = click(thing, window) { return bad }
            return hand.turned(thing, from: from, in: window) || !isThere() ? nil : "did not work"
        }
        if thing.role == "AXRow" && !(thing.web && can) {
            AXUIElementSetAttributeValue(thing.element, kAXSelectedAttribute as CFString, kCFBooleanTrue)
            if soon(0.15, { value(thing.element, kAXSelectedAttribute) as? Bool == true }) { return nil }
        }
        if can { let result = ask(thing.element, kAXPressAction); if result == .success || result == .cannotComplete { return nil }; if result == .invalidUIElement { return "gone" } }
        return click(thing, window)
    }
    /// Another tab of a browser. Some take a press on it only for a place to put the keyboard, so it counts only once the window shows it.
    private func turn(to tab: Thing, _ window: Window) -> Bad? {
        let isOn = { () -> Bool in (value(tab.element, kAXValueAttribute) as? NSNumber)?.intValue == 1 || value(tab.element, kAXSelectedAttribute) as? Bool == true }; if isOn() { return nil }
        let was = page(window.element), hasTurned = { () -> Bool in if isOn() { return true }; let now = self.page(window.element); return now.title != was.title && now.url != was.url }
        if actions(tab.element).contains("AXPress") { _ = ask(tab.element, kAXPressAction); if soon(0.25, hasTurned) { return nil } }
        for (name, to) in [(kAXValueAttribute, 1 as CFNumber as CFTypeRef), (kAXSelectedAttribute, kCFBooleanTrue as CFTypeRef)] where canSet(tab.element, name) { if AXUIElementSetAttributeValue(tab.element, name as CFString, to) == .success, soon(0.2, hasTurned) { return nil } }
        if isStopped() { return "stopped" }; let bad = click(tab, window); if bad == "stopped" { return bad }; if bad == nil, soon(0.6, hasTurned) { return nil }
        // In the menu of its tabs each one has a line.
        let name = Reach.plain(tab.name); guard isMain(window) else { return "no keyboard" }
        for menu in seat.menuBar().reversed() { let same = seat.items(in: menu).filter { $0.isOn && $0.name.count > 3 && name.hasPrefix(Reach.plain($0.name)) }; if same.count == 1 { how = "menu"; _ = ask(same[0].element, kAXPressAction); if soon(0.6, hasTurned) { return nil } } }
        return "did not work"
    }
    /// The box that has the keyboard in an app that is not told that it is in use. A click put it there, and letters go to it without more.
    private func box(in window: Window) -> AXUIElement? {
        guard seat.leaps, let now = element(seat.top, kAXFocusedUIElementAttribute), boxes.contains(value(now, kAXRoleAttribute) as? String ?? ""), canSet(now, kAXValueAttribute), Seat.has(window.element, now) else { return nil }; return now
    }
    /// Puts the keyboard into a box.
    private func takeFocus(_ thing: Thing, _ window: Window) -> Bad? {
        if seat.leaps && !seat.isFront { return click(thing, window) ?? (soon(0.4) { hand.hasFocus(thing) } ? nil : "no keyboard") } // asked for it, the box only says that it has it
        let given = seat.give(window.element); if !given && card { return "no keyboard" }
        if hand.hasFocus(thing) { return nil }
        AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue); if soon(0.2, { hand.hasFocus(thing) }) { return nil }
        // One line of a larger box, such as a point in a list, never has the keyboard itself. After a click on it the box around it does.
        if let bad = click(thing, window) { return bad }; let isAround = { () -> Bool in guard thing.web, let now = element(self.seat.top, kAXFocusedUIElementAttribute), value(now, kAXRoleAttribute) as? String != "AXWebArea" else { return false }; return isIn(thing.element, now) }
        return soon(0.4) { hand.hasFocus(thing) || isAround() } ? nil : "no keyboard"
    }
    func menu(_ thing: Thing, _ window: Window, _ isOpen: () -> Bool) -> Bad? {
        if lifts(thing, isMenu: true) { return "front" }; at(thing, window); if isStopped() { return "stopped" }
        if actions(thing.element).contains(kAXShowMenuAction) {
            let menus = seat.opened, result = ask(thing.element, kAXShowMenuAction)
            if thing.web && result == .success { return liftedBy(thing) ? "front" : nil } // the page was told. A second time could close its menu again
            if soon(0.25, { seat.opened != menus }) || isOpen() { return nil }
        }
        return click(thing, window, right: true) ?? (liftedBy(thing) ? "front" : nil)
    }

    // MARK: Menus of the Mac

    /// A menu that macOS draws, not the page, takes the keyboard from the person's app and brings its window to the front. Nothing can keep it from
    /// that, so for a card it is not opened: the menus of Mac apps, and a choice in a page. A page's own menu buttons have no value.
    private func lifts(_ thing: Thing, isMenu: Bool = false) -> Bool {
        if !card || stage.holds(seat.pid) { return false }; if isMenu { return !thing.web || seat.lifted.contains(Ref(thing.element)) }; if thing.role == "AXMenuButton" { return !thing.web }
        return thing.role == "AXPopUpButton" && (!thing.web || !((value(thing.element, kAXValueAttribute) as? String) ?? "").isEmpty)
    }
    /// The choice box of a page that this is, or lies in, when it may not open its menu. Such a box holds its choices, a page's own menu button does not.
    private func choice(around element: AXUIElement?) -> AXUIElement? {
        guard card, !stage.holds(seat.pid), let element else { return nil }; let line = above(element); guard let i = line.prefix(4).firstIndex(where: { value($0, kAXRoleAttribute) as? String == "AXPopUpButton" }) else { return nil }
        let box = line[i], kids = value(box, kAXChildrenAttribute) as? [AXUIElement] ?? []; guard line[i...].contains(where: { value($0, kAXRoleAttribute) as? String == "AXWebArea" }) else { return nil }
        return kids.contains { ["AXMenuItem", "AXMenu"].contains(value($0, kAXRoleAttribute) as? String ?? "") } || !((value(box, kAXValueAttribute) as? String) ?? "").isEmpty ? box : nil
    }
    /// Gives a choice box the keyboard and leaves its menu shut. Letters then choose, as they do for somebody who does not use the mouse.
    private func take(_ box: AXUIElement, _ name: String?, _ window: Window) -> Bad? {
        guard seat.give(window.element) else { return "no keyboard" }; let has = { () -> Bool in element(self.seat.top, kAXFocusedUIElementAttribute).map { CFEqual($0, box) } ?? false }
        if !has() { AXUIElementSetAttributeValue(box, kAXFocusedAttribute as CFString, kCFBooleanTrue); if !soon(0.4, has) { return "no keyboard" } }
        return name.flatMap { $0 == chosen(box) ? nil : choose($0, box) }
    }
    private func chosen(_ box: AXUIElement) -> String { return tidy(value(box, kAXValueAttribute) as? String ?? "") }
    private func choose(_ text: String, _ box: AXUIElement) -> Bad? {
        let want = tidy(text).lowercased(); if want.isEmpty { return "did not work" }; how = "event"
        for letter in want { if isStopped() { return "stopped" }; guard element(seat.top, kAXFocusedUIElementAttribute).map({ CFEqual($0, box) }) ?? false else { return "did not work" }; key(0, [], String(letter)) }
        return soon(1) { nudge(seat.top, box); return chosen(box).lowercased().hasPrefix(want) } ? nil : "did not work"
    }
    /// Whether such a menu came all the same, as on a page that has none of its own at that place. It is closed, and the window that was in front comes back.
    private func liftedBy(_ thing: Thing?) -> Bool {
        if !card || stage.holds(seat.pid) || !soon(0.35, { showsMenu(seat.pid) }) { return false }; if let thing { seat.lifted.insert(Ref(thing.element)) }
        key(53); _ = soon(0.5) { !showsMenu(seat.pid) }
        if let front = NSWorkspace.shared.frontmostApplication?.processIdentifier, front != seat.pid, let its = element(AXUIElementCreateApplication(front), kAXFocusedWindowAttribute) { AXUIElementPerformAction(its, kAXRaiseAction as CFString) }
        return true
    }
    func type(_ given: String, add: Bool, into thing: Thing, _ window: Window, look: () -> Void) -> Bad? {
        guard thing.types else { return "did not work" }; if isSecret(thing.element) || seat.hidden.contains(Ref(thing.element)) { return "secret" }
        at(thing, window); if isStopped() { return "stopped" }; if given.contains(where: { $0.isNewline }), isTerminal(thing.element) { return "one line" }
        if ["AXSlider", "AXIncrementor"].contains(thing.role) { return hand.slide(given, thing) }
        let text = thing.role == "AXTextArea" || thing.role == "AXGroup" ? given : given.components(separatedBy: .newlines).joined(separator: " "), was = said(thing); if add && text.isEmpty { return nil }
        seat.wrote.insert(Ref(thing.element))
        // A page takes a text that is put into it often only by looks, and forgets it. So there real keys come first.
        // CapCut does the same with its own boxes.
        if !thing.web && !seat.leaps { if let done = hand.put(text, was, add: add, thing) { return done ? nil : "not typed" } }
        if let bad = takeFocus(thing, window) { if thing.web, bad != "stopped", let done = hand.put(text, was, add: add, thing) { return done ? nil : "not typed" }; return bad }
        guard focus(window, look: look).isFree else { return "secret" }; guard let box = element(seat.top, kAXFocusedUIElementAttribute) else { return "did not work" }
        how = "event"; let isMine = { element(self.seat.top, kAXFocusedUIElementAttribute).map { CFEqual($0, box) && !isSecret($0) } ?? false }, isWhole = isIn(box, thing.element), all = Hands.plain(was)
        if !all.isEmpty {
            // Only what stands in this box may be written over, so what is marked is read first. Some editors mark the whole page.
            let isMarked = { () -> Bool in if thing.web { nudge(self.seat.top, window.element) }; return Hands.plain(value(box, kAXSelectedTextAttribute) as? String ?? "") == all }
            let mark = { (from: Int, count: Int) -> Bool in var range = CFRange(location: from, length: count); guard isWhole, let it = AXValueCreate(.cfRange, &range) else { return false }; return AXUIElementSetAttributeValue(box, kAXSelectedTextRangeAttribute as CFString, it) == .success }
            if add { if !mark(was.utf16.count, 0) || !soon(0.1, { self.caret(box) == was.utf16.count }) { if isWhole { key(125, .maskCommand) }; key(124, .maskCommand) } }
            else {
                let byKeys = { (keys: [(CGKeyCode, CGEventFlags)]) -> Bool in for (code, with) in keys { self.key(code, with) }; return soon(0.6, isMarked) }, both: CGEventFlags = [.maskCommand, .maskShift]
                let line: [(CGKeyCode, CGEventFlags)] = isWhole ? [(CGKeyCode(126), CGEventFlags.maskCommand), (CGKeyCode(125), both)] : [(CGKeyCode(123), CGEventFlags.maskCommand), (CGKeyCode(124), both)]
                guard (mark(0, was.utf16.count) && soon(0.3, isMarked)) || byKeys(line) else { key(124); return "not typed" }
                if text.isEmpty { key(51) }
            }
        }
        if let bad = keys(text, isMine) { return bad }
        // An editor may make something else of what is typed, such as a tick box of "[] ", or draw the box anew. The last word is there all the same.
        let word = Hands.plain(text).split(separator: " ").last.map(String.init) ?? ""
        let isDone = { () -> Bool in
            nudge(self.seat.top, window.element); if value(thing.element, kAXRoleAttribute) == nil { return !word.isEmpty && (value(box, kAXValueAttribute) as? String ?? "").contains(word) }
            let now = self.said(thing); return Hands.took(now, was, text, add: add) || (thing.web && now != was && !word.isEmpty && Hands.plain(now).hasSuffix(word))
        }
        if soon(1.5, isDone) { return nil }
        if said(thing) != was || !all.isEmpty { return "not typed" } // half of it may be there. Once more would be too much
        if !seat.leaps { how = "ax"; if let done = hand.put(text, was, add: add, thing) { return done ? nil : "not typed" } }
        if card { return "not typed" }; how = "front"; return hand.type(given, add: add, into: thing, window)
    }
    /// Where the next letter goes, when nothing is marked.
    private func caret(_ box: AXUIElement) -> Int? { var range = CFRange(); guard let it = value(box, kAXSelectedTextRangeAttribute), CFGetTypeID(it) == AXValueGetTypeID(), AXValueGetValue(it as! AXValue, .cfRange, &range), range.length == 0 else { return nil }; return range.location }
    /// What stands in a box. Some parts of a page that can be written in have no value of their own, only the words in them.
    private func said(_ thing: Thing) -> String {
        let own = hand.said(thing); if !own.isEmpty || !thing.web { return own }
        func words(_ e: AXUIElement, _ depth: Int) -> [String] { if depth > 12 { return [] }; if value(e, kAXRoleAttribute) as? String == "AXStaticText" { return [value(e, kAXValueAttribute) as? String ?? ""] }; return (value(e, kAXChildrenAttribute) as? [AXUIElement] ?? []).flatMap { words($0, depth + 1) } }
        return words(thing.element, 0).joined(separator: "\n")
    }
    /// Types into whatever has the keyboard now.
    func write(_ given: String, _ window: Window, look: () -> Void) -> Bad? {
        guard seat.give(window.element) || box(in: window) != nil else { return "no keyboard" }
        var (now, isFree, isAddress) = focus(window, look: look); let isReady = { isFree && now.map { Seat.has(window.element, $0) } ?? false }
        if now.map({ !isSecret($0) }) ?? true { _ = soon(0.5) { if isReady() || isStopped() { return true }; (now, isFree, isAddress) = focus(window, look: look); return isReady() } } // after Return the line is drawn anew, and for a moment nothing has the keyboard
        // Something new in a list gets its name right there, in a box that opens a moment later. Until then the list has the keyboard, and would jump to whatever begins with these letters.
        let role = { () -> String in now.flatMap { value($0, kAXRoleAttribute) as? String } ?? "" }
        if !seat.web, isListing(role()) {
            var since = 0.0, last: AXUIElement?
            _ = soon(0.8) {
                if isStopped() { return true }; (now, isFree, isAddress) = focus(window, look: look); guard isReady(), let box = now, !isListing(role()) else { last = nil; return false }
                if last.map({ CFEqual($0, box) }) != true { last = box; since = awake() }; return awake() - since >= 0.12 // it is there, and takes the first letter a moment after that
            }
        }
        if isStopped() { return "stopped" }; guard isFree else { return "secret" }
        // Some apps never say what has the keyboard, or name only their window: what they draw themselves, terminals, games. Their window has it, so the letters go there unseen.
        guard let now, Seat.has(window.element, now), !CFEqual(now, window.element) else {
            if IsSecureEventInputEnabled() { return "secret" }; if now != nil && !Seat.has(window.element, now!) { return "no keyboard" }
            isBlind = true; how = "event"; at(frame(window.element), window); return keys(given, atOnce: 1) { !IsSecureEventInputEnabled() && (self.seat.isFront || self.seat.keyed == self.seat.number(window.element)) }
        }
        if asksForSecret(now) { return "secret" }; if given.contains(where: { $0.isNewline }), isTerminal(now) { return "one line" }
        // A button or a tick box has the keyboard: nothing can be written there, and every space would press it.
        if isPressed(bySpace: value(now, kAXRoleAttribute) as? String ?? "") && !canSet(now, kAXValueAttribute) && choice(around: now) == nil { return "no keyboard" }
        let text = isAddress ? given.components(separatedBy: .newlines).joined(separator: " ") : given // there a new line would go somewhere
        if let box = choice(around: now) { at(frame(now), window); return choose(text, box) }
        at(frame(now), window); how = "event"; let was = value(now, kAXValueAttribute) as? String; seat.wrote.insert(Ref(now))
        // What is no box, such as the cells of a drawn table, listens to one key at a time.
        if let bad = keys(text, atOnce: canSet(now, kAXValueAttribute) ? 12 : 1, { element(self.seat.top, kAXFocusedUIElementAttribute).map { !isSecret($0) && Seat.has(window.element, $0) } ?? false }) { return bad }
        guard let was, canSet(now, kAXValueAttribute) else { // nothing that could be read back, but perhaps it says something else now
            isBlind = !text.isEmpty && !soon(0.4) { nudge(seat.top, window.element); return (value(now, kAXValueAttribute) as? String ?? "") != (was ?? "") }; return nil
        }
        return text.isEmpty || soon(1) { nudge(seat.top, window.element); if (value(now, kAXValueAttribute) as? String) != was { return true }
            guard let other = element(seat.top, kAXFocusedUIElementAttribute), !CFEqual(other, now), !isSecret(other), Seat.has(window.element, other) else { return false } // the app may have drawn the line anew
            return Hands.plain(value(other, kAXValueAttribute) as? String ?? "").contains(Hands.plain(text))
        } ? nil : seat.web ? unseen() : "not typed" // an editor in a page may never say what is in it. Once more would be too much then
    }
    private func unseen() -> Bad? { isBlind = true; return nil }
    /// A terminal shows its question for a password in plain words, in the last line of all its text.
    private func asksForSecret(_ box: AXUIElement) -> Bool {
        guard seat.browser == false, value(box, kAXRoleAttribute) as? String == "AXTextArea", let text = value(box, kAXValueAttribute) as? String else { return false }
        let last = String(text.suffix(400)).trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n").last ?? ""
        return last.range(of: "(password|passphrase|passcode|passwort|\\bpin\\b|verification code)[^:]{0,60}:\\s*$", options: [.regularExpression, .caseInsensitive]) != nil
    }
    /// Keys that only lead away from a page: another tab, the address, back, or close. These also work where a page is left out.
    static func leads(_ step: Step) -> Bool { return step.with.contains("cmd") && !step.with.contains("ctrl") && !step.with.contains("alt") && (["t", "l", "w", "n", "r", "[", "]", "left", "right"].contains(step.key) || step.key.first.map(isDigit) ?? false) }
    private static func isDigit(_ c: Character) -> Bool { return ("0"..."9").contains(c) }
    func key(_ step: Step, _ window: Window, look: () -> Void) -> Bad? {
        guard let code = keyCode(step.key) else { return "did not work" }
        let straight = !seat.isFront && box(in: window) != nil; guard straight || seat.give(window.element) else { if card { isIgnored = !seat.isFront; return "no keyboard" }; how = "front"; return hand.key(step, window) }
        let (now, isFree, isAddress) = focus(window, look: look); if !isFree && !Reach.leads(step) { return "secret" }; if ["up", "down", "space"].contains(step.key) && choice(around: now) != nil { return "front" }
        if !step.asked, runs(step, isTerminal: now.map(isTerminal) ?? false) { return "runs" }; asksNew = step.with == ["cmd"] && isNew(step.key, with: 0)
        if isAddress, step.key == "return", let now, isBadAddress(now) { return "no address" }; at(now.flatMap(frame), window); if isStopped() { return "stopped" }
        // A command goes by its menu: that works also while another app has the keys.
        if !straight, step.with.contains("cmd"), let item = seat.item(for: step.key, code: code, with: (step.with.contains("shift") ? 1 : 0) + (step.with.contains("alt") ? 2 : 0) + (step.with.contains("ctrl") ? 4 : 0)), item.isOn {
            _ = isMain(window); let result = ask(item.element, kAXPressAction); if result == .success || result == .cannotComplete { how = "menu"; return nil }
        }
        how = "event"
        for i in 0..<step.times { if i > 0 { usleep(12_000); if isStopped() { return "stopped" } }; key(code, flags(step.with), step.with.isEmpty ? ["return": "\r", "tab": "\t"][step.key] ?? "" : "") }; return nil
    }
    /// The address bar of a browser's window: the widest box above its page.
    private func address(_ window: AXUIElement) -> AXUIElement? {
        var line = [window], seen = 0, best: (box: AXUIElement, wide: CGFloat)?
        while !line.isEmpty && seen < 600 {
            let one = line.removeFirst(), role = value(one, kAXRoleAttribute) as? String ?? ""; seen += 1; if ["AXWebArea", kAXSheetRole, "AXMenu"].contains(role) { continue }
            if ["AXTextField", "AXComboBox"].contains(role), let box = frame(one), box.width > best?.wide ?? 0, !isSecret(one), canSet(one, kAXValueAttribute) { best = (one, box.width) }
            line += value(one, kAXChildrenAttribute) as? [AXUIElement] ?? []
        }
        return best?.box
    }
    /// The page that a window shows now: its element, its address, and its title.
    private func page(_ window: AXUIElement) -> (element: AXUIElement?, url: URL?, title: String) {
        var line = [window], seen = 0; let title = value(window, kAXTitleAttribute) as? String ?? ""
        while !line.isEmpty && seen < 400 { let one = line.removeFirst(); seen += 1; if value(one, kAXRoleAttribute) as? String == "AXWebArea" { return (one, value(one, kAXURLAttribute) as? URL, title) }; line += value(one, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
        return (nil, nil, title)
    }
    /// Goes to a page as a person does: by the address bar, in this window or in a new tab of it. It is done once the window shows another page.
    func go(_ step: Step, _ window: Window) -> Bad? {
        guard seat.browser else { return "no address" }; let url = step.url.isEmpty ? nil : URL(string: step.url), words = tidy(step.url.isEmpty ? step.text : step.url)
        guard !words.isEmpty, step.url.isEmpty || ["http", "https"].contains(url?.scheme?.lowercased() ?? ""), !isDangerous(words) else { return "no address" }
        guard isMain(window) else { return "no keyboard" }; let its = window.element
        if step.tab {
            let was = page(its), count = tabs(its); guard let t = keyCode("t") else { return "did not work" }
            if let item = seat.item(for: "t", code: t, with: 0), item.isOn { _ = ask(item.element, kAXPressAction) } else { key(t, .maskCommand) }
            guard soon(2, { let now = page(its); return tabs(its) != count || now.title != was.title || now.url != was.url }) else { return "did not work" }; usleep(60_000)
        }
        let from = page(its), there = { (url: URL?) -> String in url.map { $0.absoluteString } ?? "" }
        let hasGone = { () -> Bool in
            nudge(self.seat.top, its); let now = self.page(its); if there(now.url) != there(from.url) { return true }
            if now.title != from.title && !now.title.isEmpty { return true }
            return url != nil && plainAddress(now.url) == plainAddress(url) && now.url?.query == url?.query && !(now.element.flatMap { value($0, "AXLoaded") as? Bool } ?? true) // the same page once more
        }
        var bad: Bad? = "no page"
        for _ in 0..<2 {
            if isStopped() { return "stopped" }; guard let box = address(its) else { bad = "no address"; break }; at(frame(box), window)
            if !(element(seat.top, kAXFocusedUIElementAttribute).map { CFEqual($0, box) } ?? false) { AXUIElementSetAttributeValue(box, kAXFocusedAttribute as CFString, kCFBooleanTrue) }
            guard soon(0.4, { element(self.seat.top, kAXFocusedUIElementAttribute).map { isIn($0, box) } ?? false }) else { bad = "no keyboard"; continue }
            AXUIElementSetAttributeValue(box, kAXValueAttribute as CFString, words as CFString)
            guard soon(0.4, { tidy(value(box, kAXValueAttribute) as? String ?? "").lowercased().contains(words.lowercased().replacingOccurrences(of: "https://", with: "")) }) else { bad = "not typed"; continue }
            if isBadAddress(box) { return "no address" }; if isStopped() { return "stopped" }
            how = "event"; key(36, [], "\r"); if soon(1.5, hasGone) { return nil }
            if url != nil, plainAddress(page(its).url) == plainAddress(url) { return nil } // it was there already, and has only loaded it again
            bad = "no page"; break
        }
        // Then the browser is handed the address, as when a link in another app is pressed. Not when it runs twice: macOS would choose one of them.
        guard let url, let app = seat.app.bundleURL, NSWorkspace.shared.runningApplications.filter({ $0.bundleIdentifier == seat.app.bundleIdentifier }).count == 1, isMain(window) else { return bad }
        how = "open"; open(app, url, wait: 2); return soon(2.5, hasGone) ? nil : "no page"
    }
    private func tabs(_ window: AXUIElement) -> Int {
        var line = [window], seen = 0, count = 0
        while !line.isEmpty && seen < 400 { let one = line.removeFirst(), role = value(one, kAXRoleAttribute) as? String ?? ""; seen += 1; if role == "AXWebArea" { continue }; if role == kAXRadioButtonRole { count += 1 }; line += value(one, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
        return count
    }
    /// The window of the card becomes the one that a command of the app is for. The app stays where it is.
    private func isMain(_ window: Window) -> Bool {
        let given = seat.give(window.element); if value(window.element, kAXMainAttribute) as? Bool != true { AXUIElementSetAttributeValue(window.element, kAXMainAttribute as CFString, kCFBooleanTrue) }
        return given || soon(0.4) { value(window.element, kAXMainAttribute) as? Bool == true || element(self.seat.top, kAXMainWindowAttribute).map { isIn($0, window.element) } ?? false }
    }
    private static func plain(_ name: String) -> String { return tidy(name.replacingOccurrences(of: "…", with: "").replacingOccurrences(of: "...", with: "")).lowercased() }
    /// A command of the app's own menu bar, without opening a menu. `items`: what is in the menu where the way ended, when it did not lead to a command.
    /// `drive`: a command is chosen in front. For what is only in a menu nothing has to come there.
    func pick(_ path: [String], _ window: Window, drive: Bool = false, begun: @escaping () -> Void = {}) -> (bad: Bad?, items: [String]?) {
        var level = seat.menuBar(); guard !level.isEmpty else { return ("no menu", nil) }; let names = { (all: [Seat.Item]) -> [String] in var out: [String] = []; for item in all where item.isOn && !out.contains(item.name) { out.append(item.name) }; return Array(out.prefix(60)) }
        guard drive || isMain(window) else { return ("no keyboard", nil) }
        for (i, name) in path.enumerated() {
            let same = level.filter { Reach.plain($0.name) == Reach.plain(name) }; guard let item = same.first(where: { $0.isOn }) ?? same.first else { return ("no menu", names(level)) }
            let inside = seat.items(in: item); if !inside.isEmpty || i == 0 { level = inside; if i == path.count - 1 { return (nil, names(level)) }; continue }
            if i < path.count - 1 { return ("no menu", names(level)) }
            if drive { self.begun = begun; return (front(window) { self.pick(path, window).bad }, nil) } // some only know in front whether it can be used
            let isDeaf = card && seat.leaps && !seat.isFront; if isDeaf, item.with & 8 == 0, !item.letter.isEmpty || item.code != nil { isIgnored = true; return ("no keyboard", nil) } // what has a shortcut is as deaf as that, and may be grey only because of it
            if !item.isOn, !(stage.holds(seat.pid) && soon(0.6) { value(item.element, kAXEnabledAttribute) as? Bool == true }) { return ("disabled", nil) }
            if window.secret && !["t", "l", "w", "n", "r", "[", "]"].contains(item.letter) && !item.letter.isEmpty { return ("secret", nil) } // not Copy, Print or Save in a page that holds one
            how = how == "drive" ? how : "menu"; asksNew = isNew(item.letter, with: item.with); let was = isDeaf ? Trace(seat, window, nil) : nil, result = ask(item.element, kAXPressAction)
            if let was, result == .success, !soon(1, { [seat] in Trace(seat, window, nil) != was }) { return ("no keyboard", nil) } // it says yes to every command, and while it is not in front it does none of those that edit
            return (result == .success || result == .cannotComplete ? nil : result == .invalidUIElement ? "gone" : "did not work", nil)
        }
        return ("no menu", names(level))
    }
    /// A place without a name, such as in a picture.
    func click(_ step: Step, _ window: Window) -> Bad? {
        guard let whole = frame(window.element), let place = point(step.x, step.y, in: whole) else { return "gone" }; if let bad = isBarred(place, window) { return bad }; guard let aim = aim(place, window) else { return "gone" }
        if !step.right, let box = choice(around: hit(place, window, aim)) { at(CGRect(origin: place, size: .zero), window); return isStopped() ? "stopped" : take(box, nil, window) }
        if card && step.right && window.pageElement == nil && !stage.holds(seat.pid) { return "front" }
        at(CGRect(origin: place, size: .zero), window); if isStopped() { return "stopped" }; let bad = click(place, window, aim, right: step.right, twice: step.twice, with: flags(step.with))
        return bad ?? (step.right && liftedBy(nil) ? "front" : nil)
    }
    /// Where a thing is taken and let go when it is put on another one.
    private func ends(_ a: CGPoint, _ b: CGPoint, _ thing: Thing, _ to: Thing, _ window: Window) -> (CGPoint, CGPoint) {
        guard !seat.web, loose.contains(thing.role), loose.contains(to.role), let from = frame(thing.element), let there = frame(to.element), let (x, y) = grips(from, there) else { return (a, b) }
        let ends = [CGPoint(x: x, y: a.y), CGPoint(x: y, y: b.y)]; return ends.allSatisfy { aim($0, window)?.isOwn == true && isBarred($0, window) == nil } ? (ends[0], ends[1]) : (a, b)
    }
    func drag(_ thing: Thing, _ window: Window, to: Thing, _ other: Window) -> Bad? {
        if CFEqual(thing.element, to.element) || !CFEqual(window.element, other.element) { return front(thing, window, to, other) }
        at(thing, window); guard var a = middle(thing, window), var b = middle(to, window), let now = middle(thing, window), now == a else { return "gone" } // not both in view
        (a, b) = ends(a, b, thing, to, window)
        guard let mouse = mouse(window) else { return isStopped() ? "stopped" : front(thing, window, to, other) }; defer { pressing.drop() }
        how = "event"; mouse.move(to: a); usleep(15_000); guard mouse.down(a, back: a) else { return "stopped" }; usleep(120_000)
        let looks = { [seat] in (seat.glance(), [thing, to].map { "\(frame($0.element) ?? .zero) \(called($0.element))" }) }, before = looks(), began = awake()
        for point in way(a, b) + [b, b, b, b] { guard mouse.drag(to: point) else { return "stopped" }; usleep(point == b ? 60_000 : 16_000) } // the last ones are the rest over it
        if !mouse.up(b) { return "stopped" }
        // Some apps hand a drag over to macOS, and that one follows the real mouse and ends at once. Then nothing in the window has changed.
        return soon(0.8) { [seat] in if seat.changed > began { return true }; let now = looks(); return now.0 != before.0 || now.1 != before.1 } ? nil : "did not work"
    }
    /// The same between places without a name, or along a line of them, as somebody draws. Whether anything came of it is seen as after any other step.
    func drag(_ line: [[Double]], _ window: Window, with held: CGEventFlags) -> Bad? {
        guard let whole = frame(window.element) else { return "gone" }; let places = line.compactMap { $0.count == 2 ? point($0[0], $0[1], in: whole) : nil }
        guard places.count == line.count, places.count > 1, let a = places.first, let b = places.last else { return "gone" }; if let bad = isBarred(a, window) ?? isBarred(b, window) { return bad }
        at(CGRect(origin: a, size: .zero), window); if isStopped() { return "stopped" }
        guard let mouse = mouse(window, aim(a, window), with: held) else { return isStopped() ? "stopped" : "did not work" }; defer { pressing.drop() }
        how = "event"; mouse.move(to: a); usleep(15_000); guard mouse.down(a, back: a) else { return "stopped" }; usleep(places.count == 2 ? 120_000 : 30_000); let (points, pause) = way(along: places)
        for point in points { if isStopped() || !mouse.drag(to: point) { return "stopped" }; usleep(UInt32(pause * 1_000_000)) }
        for _ in 0..<(places.count == 2 ? 4 : 1) { if isStopped() || !mouse.drag(to: b) { return "stopped" }; usleep(60_000) } // the rest over it
        return mouse.up(b) ? nil : "stopped"
    }
    /// Only holds the pointer there. The real one stays where it is.
    func hover(_ step: Step, _ window: Window) -> Bad? {
        guard let whole = frame(window.element), let place = point(step.x, step.y, in: whole) else { return "gone" }; if let bad = isBarred(place, window) { return bad }
        at(CGRect(origin: place, size: .zero), window); guard let mouse = mouse(window, aim(place, window)) else { return isStopped() ? "stopped" : "did not work" }; defer { pressing.drop() }
        how = "event"; for part in [CGFloat(4), 2, 0] { mouse.move(to: CGPoint(x: place.x - part, y: place.y)); usleep(15_000) }; return nil // some only notice a pointer that moves
    }
    /// The wheel over one place, for a part of the window that scrolls by itself. Whether it moved is told by what lies there afterwards.
    func scroll(_ step: Step, _ window: Window) -> Bad? {
        guard let whole = frame(window.element), let place = step.x.isNaN ? CGPoint(x: whole.midX, y: whole.midY) : point(step.x, step.y, in: whole) else { return "gone" }; if let bad = isBarred(place, window) { return bad }; guard let aim = aim(place, window) else { return "gone" }
        let line = hit(place, window, aim).map(above) ?? [], around = line.first { ["AXScrollArea", "AXWebArea", "AXList", "AXTable", "AXOutline"].contains(value($0, kAXRoleAttribute) as? String ?? "") }
        let size = around.flatMap(frame).map { $0.intersection(aim.frame).size } ?? CGSize(width: aim.frame.width / 2, height: aim.frame.height / 2); guard let far = wheel(step.way, size) else { return "did not work" }
        at(CGRect(origin: place, size: .zero), window); if isStopped() { return "stopped" }
        guard seat.takesMouse(window.element) else { return "did not work" }; how = "event"
        let bars = [kAXVerticalScrollBarAttribute, kAXHorizontalScrollBarAttribute].compactMap { name in around.flatMap { element($0, name) } }
        let looks = { () -> [String] in nudge(self.seat.top, window.element); let now = self.hit(place, window, aim); return bars.map { "\(value($0, kAXValueAttribute) ?? 0 as CFNumber)" } + line.prefix(4).map { "\(frame($0) ?? .zero)" } + [now.map { "\(CFHash($0)) \(value($0, kAXValueAttribute).map { "\($0)".hashValue } ?? 0)" } ?? ""] }, before = looks()
        for _ in 0..<8 {
            if isStopped() { return "stopped" }
            if let event = CGEvent(scrollWheelEvent2Source: CGEventSource(stateID: .privateState), units: .pixel, wheelCount: 2, wheel1: far.0 / 10, wheel2: far.1 / 10, wheel3: 0) { event.location = place; seat.aim(event, aim.number, CGPoint(x: place.x - aim.frame.minX, y: place.y - aim.frame.minY)); seat.send(event); usleep(8_000) }
        }
        moved = soon(0.5) { looks() != before }; return nil
    }
    private func front(_ thing: Thing, _ window: Window, _ to: Thing, _ other: Window) -> Bad? { if card { return "did not work" }; how = "front"; return hand.drag(thing, window, to: to, other) }
    /// About one page further: by the bar at the side, else by asking for something that lies a page away, else with the wheel.
    func scroll(up: Bool, _ window: Window) -> Bad? {
        guard let whole = frame(window.element) else { return "gone" }; at(whole, window); if isStopped() { return "stopped" }
        if hand.slideBar(up: up, window) { moved = true; return nil }
        // A page gives no place to what is out of view, only its order. So what comes a little after the last thing in view is asked to come into the middle.
        // Only the part of the window where the page shows counts: the bars around it stay where they are.
        let view = window.pageElement.map { [$0, parent($0)].compactMap { $0.flatMap(frame) }.reduce(whole) { $0.intersection($1) } }.flatMap { $0.isEmpty ? nil : $0 } ?? whole
        let all = window.all, step = max(1, all.count / 400), place = { (e: AXUIElement) -> CGFloat? in guard let box = frame(e), box.minX <= whole.midX, box.maxX >= whole.midX, box.height < whole.height / 2, view.intersects(box) else { return nil }; return box.minY }
        let seen = stride(from: 0, to: all.count, by: step).filter { place(all[$0]) != nil }, few = seen.count < 4 // too little lies in the middle: then all that can be used in the page tells
        let marks = few ? window.things.filter { $0.web }.prefix(60).compactMap { thing in frame(thing.element).map { (thing.element, $0.minY) } } : seen.map { (all[$0], place(all[$0]) ?? 0) }
        let hasMoved = { () -> Bool in nudge(self.seat.top, window.element); return marks.filter { mark, was in guard let now = few ? frame(mark)?.minY : place(mark) else { return true }; return up ? now > was + 4 : now < was - 4 }.count * 2 > marks.count }
        if window.pageElement != nil, let first = seen.first, let last = seen.last {
            let far = max(step, (last - first) / 3), aim = up ? first - far : last + far
            for i in [aim, aim + 1, aim - 1, aim + 2, aim - 2] where all.indices.contains(i) { if AXUIElementPerformAction(all[i], "AXScrollToVisible" as CFString) == .success { if soon(0.3, hasMoved) { moved = true; return nil }; break } }
        }
        if isStopped() { return "stopped" }
        if seat.takesMouse(window.element), let number = seat.number(window.element) {
            how = "event"; let middle = CGPoint(x: whole.midX, y: whole.midY), inside = CGPoint(x: whole.width / 2, y: whole.height / 2)
            for _ in 0..<8 { if let event = CGEvent(scrollWheelEvent2Source: CGEventSource(stateID: .privateState), units: .pixel, wheelCount: 1, wheel1: Int32(whole.height * 0.1) * (up ? 1 : -1), wheel2: 0, wheel3: 0) { event.location = middle; seat.aim(event, number, inside); seat.send(event); usleep(8_000) } }
            moved = soon(0.5, hasMoved); if moved == true || card { return nil } // at the end of a page nothing moves
        }
        if card { return "did not work" }; how = "front"; return hand.scroll(up: up, window)
    }

    // MARK: In front, when the person has allowed it

    /// The same step with the real pointer and the real keys, in front of everything for that moment. Only when the board asks for it, never because something else did not work.
    /// What may not be used stays barred, and is asked again once the window is there. `begun`: it is there now, and what changes from here on came of the step.
    func drive(_ step: Step, _ thing: Thing?, to: Thing?, _ window: Window, look: () -> Void, begun: @escaping () -> Void) -> Bad? {
        how = "drive"; guard ["press", "menu", "click", "drag", "scroll", "hover", "key", "write"].contains(step.act), step.act != "menu" || thing != nil else { return "did not work" }
        if let thing, isSecret(thing.element) || seat.hidden.contains(Ref(thing.element)) { return "secret" }; self.begun = begun
        if let thing, ["press", "menu"].contains(step.act), isOff(thing.role, web: thing.web, enabled: value(thing.element, kAXEnabledAttribute)) { return "disabled" }
        var step = step; if step.act == "menu" { step.right = true }
        return front(window) {
            if ["key", "write"].contains(step.act) { return tap(step, window, look: look) }
            if step.act == "press", let thing, thing.role == "AXMenuItem" { // a line of a menu that is open. That may be larger than the window
                at(frame(thing.element), window); if isStopped() { return "stopped" }; let result = ask(thing.element, kAXPressAction); return result == .success || result == .cannotComplete ? nil : result == .invalidUIElement ? "gone" : "did not work"
            }
            guard let whole = frame(window.element) else { return "gone" }; var line: [CGPoint] = []
            if let thing { for one in [thing, to].compactMap({ $0 }) { guard let at = middle(one, window) else { return "gone" }; line.append(at) }; if let to { let (a, b) = ends(line[0], line[1], thing, to, window); line = [a, b] } }
            else if step.act == "drag" { line = step.line.compactMap { $0.count == 2 ? point($0[0], $0[1], in: whole) : nil }; if line.count != step.line.count { return "gone" } }
            else if step.act == "scroll", step.x.isNaN { line = [CGPoint(x: whole.midX, y: whole.midY)] } else { line = [point(step.x, step.y, in: whole)].compactMap { $0 } }
            guard let first = line.first, let last = line.last, step.act != "drag" || line.count > 1 else { return "gone" }
            for place in line.count > 1 ? [first, last] : [first] { if let bad = isBarred(place, window) { return bad }; guard let aim = aim(place, window), soon(0.5, { self.hand.isOnTop(place, aim.number) }) else { return "gone" } } // macOS lays it on top a moment after it has said so
            var turn: (Int32, Int32) = (0, 0); if step.act == "scroll" { guard let far = wheel(step.way, CGSize(width: whole.width / 2, height: whole.height / 2)) else { return "did not work" }; turn = far }
            at(CGRect(origin: first, size: .zero), window); return hand.steer(step, line, turn: turn, window, isStopped)
        }
    }
    private func front(_ window: Window, _ work: () -> Bad?) -> Bad? {
        let was = stage.holds(seat.pid); return hand.borrow(window, isStopped) { how = "drive"; if !was { usleep(60_000) }; begun(); return work() }
    }
    private func tap(_ step: Step, _ window: Window, look: () -> Void) -> Bad? {
        let (now, isFree, isAddress) = focus(window, look: look); guard isFree || (step.act == "key" && Reach.leads(step)) else { return "secret" }; if IsSecureEventInputEnabled() { return "secret" }
        if let now { if !Seat.has(window.element, now) { return "no keyboard" }; at(frame(now), window) }
        if step.act == "key" {
            guard let code = keyCode(step.key) else { return "did not work" }; if !step.asked, runs(step, isTerminal: now.map(isTerminal) ?? false) { return "runs" }
            if isAddress, step.key == "return", let now, isBadAddress(now) { return "no address" }; asksNew = step.with == ["cmd"] && isNew(step.key, with: 0)
            for _ in 0..<step.times { if let bad = hand.tap(code, flags(step.with), step.with.isEmpty ? ["return": "\r", "tab": "\t"][step.key] ?? "" : "", window, isStopped) { return bad } }; return nil
        }
        if let now { if asksForSecret(now) { return "secret" }; if step.text.contains(where: { $0.isNewline }), isTerminal(now) { return "one line" }; if isPressed(bySpace: value(now, kAXRoleAttribute) as? String ?? "") && !canSet(now, kAXValueAttribute) { return "no keyboard" }; seat.wrote.insert(Ref(now)) }
        isBlind = now.map { CFEqual($0, window.element) || !canSet($0, kAXValueAttribute) } ?? true
        for (i, line) in (isAddress ? step.text.components(separatedBy: .newlines).joined(separator: " ") : step.text).components(separatedBy: "\n").enumerated() {
            if i > 0, let bad = hand.tap(36, .maskShift, "\r", window, isStopped) { return bad } // alone, this key sends the message in a chat
            var rest = Substring(line); while !rest.isEmpty { if IsSecureEventInputEnabled() || element(seat.top, kAXFocusedUIElementAttribute).map(isSecret) ?? false { return "secret" }; if let bad = hand.tap(0, [], String(rest.prefix(12)), window, isStopped) { return bad }; rest = rest.dropFirst(12) }
        }
        return nil
    }
}
/// What is cheap to ask around a step: when all of it stays the same, nothing came of the step that could be told for sure.
struct Trace: Equatable {
    var all: [Int] = []
    init(_ seat: Seat, _ window: Window, _ thing: AXUIElement?) {
        func add(_ it: AXUIElement, _ names: [String]) { var found: CFArray?; if AXUIElementCopyMultipleAttributeValues(it, names as CFArray, AXCopyMultipleAttributeOptions(), &found) == .success, let v = found as? [AnyObject] { for (i, one) in v.enumerated() { all.append(CFGetTypeID(one) == AXValueGetTypeID() ? 0 : (names[i] == kAXChildrenAttribute as String ? "\((one as? [AnyObject])?.count ?? -1)" : "\(one)").hashValue) } } else { all.append(-1) } }
        all.append((value(seat.top, kAXWindowsAttribute) as? [AXUIElement])?.count ?? -1); all.append(seat.opened)
        add(window.element, [kAXTitleAttribute, kAXChildrenAttribute]); if let page = window.pageElement { add(page, [kAXURLAttribute, kAXTitleAttribute, kAXChildrenAttribute]) }
        if let now = element(seat.top, kAXFocusedUIElementAttribute), Seat.has(window.element, now) { all.append(Int(bitPattern: CFHash(now))); if !isSecret(now) { add(now, [kAXRoleAttribute, kAXValueAttribute, kAXSelectedTextRangeAttribute, kAXSelectedTextAttribute]) }
            for name in [kAXSelectedRowsAttribute, kAXSelectedChildrenAttribute] { all += (value(now, name) as? [AXUIElement] ?? []).prefix(60).map { Int(bitPattern: CFHash($0)) } } // which ones of a list are marked
        } else { all.append(0) }
        if seat.leaps { // its clips have no value, only a place and a length, and after every step they are made anew. So it is not those of the last look that are asked
            for it in (value(window.element, kAXChildrenAttribute) as? [AXUIElement] ?? []).prefix(800) where !window.hidden.contains(where: { CFEqual($0, it) }) { all.append(frame(it).map { "\($0)".hashValue } ?? -1); if !boxes.contains(value(it, kAXRoleAttribute) as? String ?? "") { all.append((value(it, kAXDescriptionAttribute) as? String ?? "").hashValue) } }
        }
        else if !seat.web && window.all.count <= 160 { for it in window.all { all.append((value(it, kAXValueAttribute) as? String ?? "").hashValue) } } // a small window, such as a calculator: all that it says
        // Of a page, what lies around the thing and a few places all over it: what they say, and where they lie, which tells of scrolling and of another size.
        if seat.web, !window.all.isEmpty {
            let many = window.all.count, at = thing.flatMap { it in window.all.firstIndex { CFEqual($0, it) } }, corner = frame(window.element)?.origin ?? .zero
            for i in Set(stride(from: 0, to: many, by: max(1, many / 40))).union(at.map { max(0, $0 - 12)..<min(many, $0 + 13) } ?? 0..<0).sorted() where !window.hidden.contains(where: { CFEqual($0, window.all[i]) }) {
                add(window.all[i], [kAXTitleAttribute, kAXValueAttribute]); all.append(frame(window.all[i]).map { Int($0.minX - corner.x) &* 100_000 &+ Int($0.minY - corner.y) } ?? -1)
            }
        }
        var line = thing, steps = 0; while let it = line, steps < 5 { add(it, steps == 0 ? [kAXRoleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXEnabledAttribute, kAXSelectedAttribute, "AXExpanded", kAXChildrenAttribute] : [kAXRoleAttribute, kAXChildrenAttribute]); if value(it, kAXRoleAttribute) as? String == "AXWebArea" { break }; line = parent(it); steps += 1 }
    }
}
/// The gesture that is under way, so that `stop` can let the button go from another thread.
final class Pressing {
    private let lock = NSLock(); private var now: Mouse?
    func take(_ mouse: Mouse, unless isStopped: () -> Bool) -> Bool { lock.lock(); defer { lock.unlock() }; if isStopped() { return false }; now = mouse; return true }
    func drop() { lock.lock(); let was = now; now = nil; lock.unlock(); was?.up() }
    func end() { lock.lock(); let was = now; lock.unlock(); was?.end() }
}
let pressing = Pressing()

/// What waits to be done. A stop ends everything that came before it, also what has not begun.
final class Jobs {
    private let lock = NSCondition(); private var all: [([String: Any], Int)] = [], round = 0
    func add(_ one: [String: Any]) { lock.lock(); all.append((one, round)); lock.signal(); lock.unlock() }
    func stop() { lock.lock(); round += 1; lock.unlock() }
    func isStopped(_ mine: Int) -> Bool { lock.lock(); defer { lock.unlock() }; return mine != round }
    func next(_ most: Double) -> ([String: Any], Int)? { lock.lock(); defer { lock.unlock() }; if all.isEmpty { _ = lock.wait(until: Date().addingTimeInterval(most)) }; return all.isEmpty ? nil : all.removeFirst() }
}

/// An app that runs now. What macOS lists for a program that stays can be old for half a minute when an app was closed and opened again: then it still names
/// the process that is gone, or none. So one counts only while its process is there, and is looked for among all of them before it counts as not open.
func running(_ id: String) -> (app: NSRunningApplication, pid: pid_t)? {
    let isThere = { (app: NSRunningApplication) in app.processIdentifier > 0 && (kill(app.processIdentifier, 0) == 0 || errno == EPERM) }
    if let app = NSRunningApplication.runningApplications(withBundleIdentifier: id).first(where: { !$0.isTerminated && isThere($0) }) { return (app, app.processIdentifier) }
    var pids = [pid_t](repeating: 0, count: Int(max(0, proc_listallpids(nil, 0))) + 64); let count = Int(proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size)))
    for pid in pids.prefix(max(0, count)).sorted(by: >) where pid > 0 { if let app = NSRunningApplication(processIdentifier: pid), app.bundleIdentifier?.lowercased() == id.lowercased(), app.activationPolicy != .prohibited { return (app, pid) } }
    return nil
}
/// A control that is there and cannot be used now. Whoever chooses what to press has to know that. Plain words and groups often say they are off and mean nothing by it.
func isGreyed(_ role: String, enabled: Any?) -> Bool { return (enabled as? Bool) == false && ["AXButton", "AXCheckBox", "AXRadioButton", "AXSwitch", "AXMenuButton", "AXPopUpButton", "AXMenuItem", "AXTextField", "AXTextArea", "AXComboBox", "AXSlider"].contains(role) }
/// Whether a press on it is refused. A mere word of a Mac app that is clicked for want of a button says that it is off, and is not.
func isOff(_ role: String, web: Bool, enabled: Any?) -> Bool { return (enabled as? Bool) == false && (web || !["AXStaticText", "AXImage", "AXGroup"].contains(role)) }
/// The box of a terminal inside another app, such as an editor: what is written there runs with Return. Apps made of web pages all draw it with the same part, and that gives its box this class.
func isTerminal(_ box: AXUIElement) -> Bool { return isTerminal(classes: value(box, "AXDOMClassList") as? [String] ?? []) }
func isTerminal(classes: [String]) -> Bool { return classes.contains { $0.hasPrefix("xterm") } }
/// Whether a key runs something there. The person is asked before that, and then the step comes again with `asked`.
func runs(_ step: Step, isTerminal: Bool) -> Bool { return isTerminal && step.act == "key" && (step.key == "return" || (step.with.contains("ctrl") && ["j", "m"].contains(step.key))) }
/// Whether a command is the one for something new, whatever it is called in the language of the app.
func isNew(_ letter: String, with: Int) -> Bool { return letter == "n" && with == 0 }
/// What jumps to an entry when letters are typed, and writes nothing.
func isListing(_ role: String) -> Bool { return ["AXOutline", "AXTable", "AXList", "AXBrowser", "AXRow", "AXCell", "AXGrid"].contains(role) }
/// Whether a space presses it, so that nothing may be written while it has the keyboard.
func isPressed(bySpace role: String) -> Bool { return ["AXButton", "AXCheckBox", "AXRadioButton", "AXSwitch", "AXLink", "AXMenuButton", "AXDisclosureTriangle"].contains(role) }
/// An address that is no page: a script, data, a file, or a place in the browser itself.
func isDangerous(_ text: String) -> Bool {
    let plain = String(String.UnicodeScalarView(text.unicodeScalars.filter { $0.value > 32 && $0.value != 127 && !$0.properties.isWhitespace && $0.properties.generalCategory != .format })).lowercased()
    return ["javascript:", "data:", "file:", "vbscript:", "blob:", "filesystem:", "view-source:"].contains { plain.hasPrefix($0) } || URL(string: String(plain.prefix(300))).map { isBrowsersOwn($0) } ?? false || plain.range(of: "^(chrome|helium|brave|edge|about|opera|vivaldi|arc|dia|orion|devtools|[a-z-]*extension):", options: .regularExpression) != nil
}
/// The app that a request is about, or why it is left alone.
func why(not id: String?) -> String? { guard let id, !id.isEmpty else { return "no app" }; return isNever(app: id) ? "never" : among(neverHands, id) ? "not here" : nil }

final class Desk {
    let line: Line, jobs = Jobs(); private var seats: [pid_t: Seat] = [:]; private let lock = NSLock(); private var sign: NSPanel?, signs = 0
    init(_ line: Line) { self.line = line }
    /// For as long as the board is there. When it goes, everything is put back, and that may not take long.
    func leave() -> Never {
        Thread.detachNewThread { usleep(700_000); _exit(0) }
        jobs.stop(); pressing.end(); mouse.end(); keying.lock(); stage.leave(); AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 0.2)
        lock.lock(); let all = Array(seats.values); lock.unlock(); for seat in all { seat.letGo() }; _exit(0)
    }
    func hear(_ said: [String: Any]) {
        let n = said["n"] as? Int ?? 0
        switch said["do"] as? String ?? "" {
        case "stop": jobs.stop(); pressing.end(); mouse.end(); stage.back(); line.tell(["n": n, "ok": true])
        case "back": stage.back()
        case "warm": if let bad = why(not: said["app"] as? String) { line.tell(["n": n, "ok": false, "problem": bad]) } else { line.tell(["n": n, "ok": true]); jobs.add(said) }
        case "see", "act": jobs.add(said)
        default: line.tell(["n": n, "ok": false, "problem": "unknown"])
        }
    }
    func work() -> Never {
        while true { autoreleasepool {
            guard let (said, round) = jobs.next(seats.values.contains { $0.isSuspect } ? 0.5 : 5) else { for seat in seats.values { seat.prove() }; tidyUp(); return }
            let n = said["n"] as? Int ?? 0, from = awake(), isAct = said["do"] as? String == "act"; if isAct { stage.begin() }; var out = isAct ? act(said, n, round) : see(said, round); if isAct { stage.end() }
            if said["do"] as? String == "warm" { return }; out["n"] = n; out["took"] = Int((awake() - from) * 1000); line.tell(out); for seat in seats.values { seat.prove() }
        } }
    }
    /// An app that has not been worked in for a while is told that it is not in use, and later it need not describe its page any more.
    private func tidyUp() {
        for (pid, seat) in seats { if seat.app.isTerminated { drop(pid) } else if awake() - seat.used > 300 { seat.letGo(); drop(pid) } else if awake() - seat.used > 60 { seat.rest() } }
    }
    private func drop(_ pid: pid_t) { lock.lock(); seats[pid] = nil; lock.unlock() }
    private func seat(_ said: [String: Any]) -> (Seat?, String) {
        let id = said["app"] as? String; if let bad = why(not: id) { return (nil, bad) }; guard AXIsProcessTrusted() else { return (nil, "not allowed") }
        // The same app may run twice, so with a window it is the one that this belongs to.
        let window = (said["window"] as? NSNumber)?.uint32Value ?? 0, its = window == 0 ? nil : Seat.owner(of: window).flatMap { pid in NSRunningApplication(processIdentifier: pid).map { (app: $0, pid: pid) } }
        guard let id, let (app, pid) = window == 0 ? running(id) : its, app.bundleIdentifier?.lowercased() == id.lowercased() else { return (nil, window != 0 && id.flatMap(running) != nil ? "no window" : "not open") }
        let seat = seats[pid] ?? Seat(app, id, pid); lock.lock(); seats[seat.pid] = seat; lock.unlock(); seat.used = awake()
        if said["do"] as? String != "warm" { seat.turn(to: window, begin: said["begin"] as? Bool ?? false) }; if !seat.isWarm { seat.listen() }; return (seat, "")
    }
    private func no(_ problem: String, _ seat: Seat? = nil) -> [String: Any] { return ["ok": false, "problem": problem].merging(seat.map { ["app": $0.name] } ?? [:]) { a, _ in a } }

    /// The first look at an app. One that is made like a browser needs a moment before it describes its page.
    private func meet(_ seat: Seat, _ card: Bool, _ host: String?, _ isStopped: () -> Bool) {
        let from = awake()
        while !isStopped() { seat.look(card: card, host: host); if !seat.web || (seat.isWarm && !seat.shown.contains { $0.loading }) || awake() - from > max(1, 9 - (from - seat.born)) || seat.isEmptyTab { if awake() - from > 1.5, !isStopped() { seat.isSilent = !seat.isWarm && !seat.isEmptyTab }; break }; seat.listen(); usleep(60_000) }
    }
    private func see(_ said: [String: Any], _ round: Int) -> [String: Any] {
        let (found, bad) = seat(said); guard let seat = found else { return no(bad) }; if said["do"] as? String == "warm" { return [:] }
        let card = said["card"] as? Bool ?? false, host = said["site"] as? String, isStopped = { self.jobs.isStopped(round) }, most = min(10_000, max(0, (said["settle"] as? NSNumber)?.doubleValue ?? 0)) / 1000
        var quiet = true, isRead = false
        if !seat.isWarm { meet(seat, card, host, isStopped); isRead = true }
        let was = seat.print; if most > 0 { quiet = seat.settle(most, isStopped) } else { seat.freshen() }; isRead = isRead && was == seat.print && seat.changed < seat.began && !seat.isHidden // a hidden page has only now been told to say what is new
        if isStopped() { return no("stopped", seat) }
        if !isRead { seat.look(card: card, host: host); if !seat.isWarm { meet(seat, card, host, isStopped) } }
        let isMoving = { seat.shown.contains { w in !seat.web && isPiled(w.things.filter { loose.contains($0.role) }.compactMap { one in frame(one.element).map { (one.name, $0) } }) } }
        for _ in 0..<8 where isMoving() { if isStopped() { return no("stopped", seat) }; usleep(200_000); seat.look(card: card, host: host) }
        let all = seat.shown; if all.isEmpty { return no(sawBlocked ? "never" : sawPrivate ? "private" : sawSlow ? "slow" : "no window", seat) }
        if sawBlocked && all.allSatisfy({ $0.inner == 0 }) { return no("never", seat) }
        seat.base = all; seat.wrote = []; let mine = belonging(all, host, seat), shown = mine.isEmpty ? Array(all.prefix(1)) : mine
        let windows = zip(told(shown), shown).map { out, w -> [String: Any] in
            var out = out; if let box = frame(w.element) { out["frame"] = [box.minX, box.minY, box.width, box.height].map { Double($0) } }; if !w.isMenu, let number = seat.number(w.element) { out["number"] = Int(number) }; if w.pageElement != nil, wakes.isOld(w.element) { out["old"] = true }; if !w.isMenu, seat.isSmall(w.element) { out["small"] = true }; if w.secret { out["secret"] = true }; return out
        }
        return ["ok": true, "app": seat.name, "id": seat.id, "quiet": quiet, "windows": windows, "menus": seat.menuBar().map { $0.name }].merging(windows.lazy.compactMap { $0["number"] }.first.map { ["window": $0] } ?? [:]) { a, _ in a }
    }
    /// Only where a step belongs: never in a window that shows another site. With the number of the card's window this counts for that one, and what a step opened may show another.
    private func belonging(_ all: [Window], _ host: String?, _ seat: Seat) -> [Window] { guard let host else { return all }; return all.filter { site($0.page?.host) == site(host) || ($0.isMenu && $0.page == nil) || seat.isBeside($0.element) } }
    /// Where a window is now, asked without reading it again. A window without a page may change its title by what was typed in it, so there it is the window that counts.
    private func stands(_ window: Window, _ left: String?, _ host: String?) -> Bool {
        guard let page = window.pageElement else { return left == nil || (left == window.title && value(window.element, kAXRoleAttribute) != nil) }
        guard let now = value(page, kAXURLAttribute) as? URL else { return false }; var w = window; w = Window(title: w.title, page: now, tree: [:], letters: 0, inner: 0, cut: false, loading: false, things: [], places: [], element: w.element)
        return (left == nil || spot(w) == left) && (host == nil || site(now.host) == site(host)) && isSecret(page: now) == window.secret
    }
    /// Whether a thing is still the one that the board means: it is alive, and the same words are in it and beside it.
    private func isSame(_ thing: Thing, _ window: Window, _ seat: Seat) -> Bool {
        guard let sign = thing.sign, value(thing.element, kAXRoleAttribute) as? String == thing.role else { return false }
        return zip(sign.parts, sign.words).allSatisfy { part, words in
            let walk = Walk(until: Date().addingTimeInterval(0.5), count: Count(), within: thing.web ? window.page ?? nowhere : nil); guard let tree = walk.take(part) else { return false }
            return walk.hidden.isEmpty && (Part(tree).sign(byValue: thing.isByValue) == words || (thing.isByValue && seat.wrote.contains(Ref(thing.element))))
        }
    }
    private func act(_ said: [String: Any], _ n: Int, _ round: Int) -> [String: Any] {
        let (found, bad) = seat(said); guard let seat = found else { return no(bad) }
        let card = said["card"] as? Bool ?? false, host = said["site"] as? String, left = said["still"] as? String, step = stepOf(said["step"] as? [String: Any] ?? [:]), isStopped = { self.jobs.isStopped(round) }
        sawPrivate = false; hands = true; quiet = false; inBrowser = seat.browser; webMade = seat.web; keepsKinds = true; if isStopped() { return no("stopped", seat) }; mouse = Mouse()
        if !card { say(seat) }
        let look = { seat.look(card: card, host: host, 3) }
        if seat.shown.isEmpty || !seat.isWarm { meet(seat, card, host, isStopped); seat.base = seat.shown }
        if seat.shown.isEmpty { return no(sawPrivate ? "private" : sawBlocked ? "never" : "no window", seat) }
        if seat.isHidden { seat.freshen() }
        let isHere = { (seat.base + seat.shown).contains { !$0.isMenu && self.stands($0, left, seat.isBeside($0.element) ? nil : host) } }
        if !isHere() { look(); if !isHere() { return no("moved on", seat) } }
        let same = { (all: [Window], step: Step) -> [(Thing, Window)] in self.belonging(all, host, seat).flatMap { w in w.things.filter { $0.role == step.role && $0.name == step.name }.map { ($0, w) } } }
        let find = { (step: Step) -> (Thing, Window)? in
            let old = same(seat.base, step), was = old.first { $0.0.nth == step.nth }
            if let (thing, window) = was, thing.sign?.isAlone != true || old.count == 1, self.isSame(thing, window, seat) { return (thing, window) }
            let from = awake()
            while !isStopped() { // it may come with the step before
                let began = awake(); look(); let all = same(seat.shown, step)
                if let thing = again(step, was.map { ($0.0, old.count) }, all.map { $0.0 }), let it = all.first(where: { CFEqual($0.0.element, thing.element) }) { return it }
                if awake() - from > 4 { return nil }; _ = soon(0.3) { seat.changed > began || isStopped() }
            }
            return nil
        }
        let reach = Reach(seat, card: card, isStopped: isStopped) { [line] in line.tell(["n": n, "at": $0]) }
        let had = element(seat.top, kAXFocusedUIElementAttribute) // what had the keyboard before
        let near = { self.belonging(seat.shown, host, seat).filter { !$0.isMenu } }; var bad2: String?, items: [String]?
        var before: (Trace, Window, AXUIElement?)?; let notes = { (window: Window, thing: AXUIElement?) in if step.act != "wait" { before = (Trace(seat, window, thing), window, thing) } }
        if step.act == "wait" { seat.acted = awake(); _ = seat.settle(1, isStopped) }
        else if !step.role.isEmpty || !step.name.isEmpty {
            let target = step.to.first.map(find); guard let (thing, window) = find(step), target == nil || target! != nil else { return no(isStopped() ? "stopped" : "gone", seat) }
            guard let main = window.isMenu ? near().first : window else { return no("moved on", seat) }; let count = same(seat.shown, step).filter { $0.0.near == thing.near }.count
            seat.acted = awake(); notes(main, thing.element)
            switch step.act {
            case _ where step.drive: bad2 = target != nil && !CFEqual(main.element, target!!.1.element) ? "did not work" : reach.drive(step, thing, to: target??.0, main, look: look) { notes(main, thing.element) }
            case "press": bad2 = reach.press(thing, main, mouse: step.mouse, twice: step.twice) { look(); return seat.shown.isEmpty || same(seat.shown, step).filter { $0.0.near == thing.near }.count >= count }
            case "type": bad2 = reach.type(step.text, add: step.add, into: thing, main, look: look)
            case "drag": if let to = target?.map({ $0 }) { bad2 = reach.drag(thing, main, to: to.0, to.1) } else { bad2 = "did not work" }
            case "scroll": bad2 = reveal(thing) ? nil : "did not work"
            case "menu": let before = seat.shown; bad2 = reach.menu(thing, main) { look(); return seat.shown.contains { $0.isMenu || $0.hasMenu } || changed(before, seat.shown) }
            default: bad2 = "did not work"
            }
        } else if let window = { if seat.hasNew() { look() }; return near().first }() { // what came with the step before is worked in now, not what lies behind it
            seat.acted = awake(); if !step.drive, ["key", "write", "click", "pick", "go", "drag", "hover"].contains(step.act) { _ = seat.give(window.element) }; notes(window, nil) // that alone changes what has the keyboard
            switch step.act {
            case "pick": let got = reach.pick(step.path, window, drive: step.drive) { notes(window, nil) }; bad2 = got.bad; items = got.items
            case _ where step.drive: bad2 = reach.drive(step, nil, to: nil, window, look: look) { notes(window, nil) }
            case "key": bad2 = reach.key(step, window, look: look)
            case "go": bad2 = reach.go(step, window)
            case "click": bad2 = reach.click(step, window)
            case "write": bad2 = reach.write(step.text, window, look: look)
            case "drag": bad2 = reach.drag(step.line, window, with: flags(step.with))
            case "hover": bad2 = reach.hover(step, window)
            case "scroll" where !step.x.isNaN || ["left", "right"].contains(step.way): bad2 = reach.scroll(step, window)
            case "scroll" where ["up", "down"].contains(step.way): bad2 = reach.scroll(up: step.way == "up", window)
            default: bad2 = "did not work"
            }
        } else { bad2 = "moved on" }
        // A new document comes a moment later, in a window of its own or in this one. The words for it are often on their way already, and would land in the one that was open.
        if bad2 == nil, reach.asksNew, card, let (_, window, _) = before {
            let isOther = { () -> Bool in guard let now = element(seat.top, kAXFocusedUIElementAttribute), Seat.has(window.element, now) else { return false }; return had.map { !CFEqual($0, now) } ?? true }
            if soon(1.5, { seat.hasNew() || isOther() || isStopped() }), seat.hasNew() { look() }
        }
        var out: [String: Any] = bad2.map { no(isStopped() ? "stopped" : $0, seat) } ?? ["ok": true, "how": reach.how]; if let items { out["items"] = items }; if reach.isBlind { out["blind"] = true }
        if bad2 != nil, reach.isIgnored { out["ignored"] = true } // nothing was sent: the app hears it only in front
        let hasChanged = { () -> Bool in guard let (was, window, thing) = before else { return false }; if seat.web { nudge(seat.top, window.element) }; return Trace(seat, window, thing) != was }
        out["changed"] = bad2 == nil && reach.moved != nil && !(seat.leaps && reach.moved == false) ? reach.moved : items != nil && bad2 == nil ? false : bad2 == nil ? soon(seat.leaps ? 1 : seat.web ? 0.6 : 0.3, hasChanged) : hasChanged()
        return out
    }
    /// The sign that it works in an app whose window is no card on the board. It takes no click and no key.
    private func say(_ seat: Seat) {
        DispatchQueue.main.async { [self] in signs += 1; let mine = signs; if sign == nil { sign = label("Manifest is working in \(seat.name)") }; DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [self] in if signs == mine { sign?.orderOut(nil); sign = nil } } }
    }
}
func stay(_ line: Line) {
    stays = true; AXUIElementSetMessagingTimeout(AXUIElementCreateSystemWide(), 2.5); let desk = Desk(line)
    // Without this macOS slows down an app that has no window. The Mac may still go to sleep.
    kept = [desk, ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Working for the board")]
    var allowed = AXIsProcessTrusted(); line.tell(["hello": 2, "allowed": allowed])
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in let now = AXIsProcessTrusted(); if now != allowed { allowed = now; line.tell(["allowed": now]) } }
    let work = Thread { desk.work() }; work.stackSize = 32 << 20; work.qualityOfService = .userInteractive; work.start() // pages can be nested very deep
    Thread.detachNewThread { stage.keep() }
    Thread.detachNewThread { line.hear { desk.hear($0) }; desk.leave() }
}

// MARK: Starting

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
switch command {
case "list":
    let web = browsers(); let usual = NSWorkspace.shared.urlForApplication(toOpen: anyPage).flatMap { Bundle(url: $0)?.bundleIdentifier }
    answer(["ok": true, "others": otherApps(than: Set(NSWorkspace.shared.runningApplications.compactMap { $0.bundleIdentifier })), "apps": openApps().map { a -> [String: Any] in ["name": a.localizedName ?? "", "file": a.bundleURL?.deletingPathExtension().lastPathComponent ?? "", "id": a.bundleIdentifier ?? "", "browser": web.contains(a.bundleIdentifier ?? ""), "usual": a.bundleIdentifier == usual] }])
case "check":
    answer(["ok": true, "allowed": AXIsProcessTrusted()])
case "ask":
    // Shows macOS's own question, then waits a while for the person to turn it on.
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    if AXIsProcessTrustedWithOptions(options) { answer(["ok": true, "allowed": true]) }
    let until = Date().addingTimeInterval(240)
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in if AXIsProcessTrusted() || Date() > until { answer(["ok": true, "allowed": AXIsProcessTrusted()]) } }
    app.run()
case "serve":
    guard let path = option("--to") else { exit(2) }
    let line = Line(); guard line.connect(path) else { exit(1) }
    stay(line)
    app.run()
case "read", "watch", "act":
    hands = command == "act"
    // Pages can be nested very deep, so this gets more room than a thread usually has.
    let work = Thread { read() }; work.stackSize = 32 << 20; work.qualityOfService = command == "watch" ? .utility : .userInitiated; work.start()
    app.run()
default:
    print("This small app belongs to Manifest. It reads other apps' windows when you ask the board to."); exit(0)
}
