import Combine
import Foundation

/// One page of the Settings sidebar window (HAIL-50). Nine pages, existing
/// behaviour only - see the story's Contract for what each page shows and,
/// just as deliberately, what it leaves out for a later release.
enum SettingsPage: String, CaseIterable, Identifiable, Equatable {
    case agents
    case notifications
    case artifacts
    case asks
    case phone
    case screenshots
    case experimental
    case account
    case updates
    case data
    case help

    var id: String { rawValue }

    /// The pages the sidebar shows. Experimental holds the Sharing switch (operator decision 11 Dec): hidden only
    /// while the daemon says Sharing is not available (SHARING_AVAILABLE). Account shows only while Sharing is on:
    /// nothing else needs an account.
    static func visible(sharingAvailable: Bool, sharingOn: Bool = false) -> [SettingsPage] {
        allCases.filter { page in
            switch page {
            case .experimental: sharingAvailable
            case .account: sharingAvailable && sharingOn
            default: true
            }
        }
    }

    var title: String {
        switch self {
        case .agents: "Agents"
        case .notifications: "Notifications"
        case .screenshots: "Screenshots"
        case .artifacts: "Artifacts"
        case .asks: "Requests"
        case .phone: "Phone"
        case .experimental: "Experimental"
        case .account: "Account"
        case .updates: "Updates"
        case .data: "Data & privacy"
        case .help: "Help"
        }
    }

    var subtitle: String {
        switch self {
        case .agents: "Connect your agents so they ask you here, not in the terminal."
        case .notifications: "Waggle tells you the moment an agent has a decision for you, even when it isn't in front."
        case .screenshots: "Send a screenshot you took to an agent that is running. Optional, and off until you turn it on."
        case .artifacts: "How your agents build the pages and screenshots they send you, and how they show in a decision."
        case .asks: "What your agents bring you in Waggle, and how often."
        case .phone: "Get new decisions on your phone and answer them there. Optional, and off until you connect it."
        case .experimental: "New features we are still trying out. Each one is off until you turn it on."
        case .account: "Your Waggle account. Only sharing a case needs it. Local use never does."
        case .updates: "Waggle checks for a new version every hour."
        case .data: "Everything stays on this Mac. The exceptions are Telegram or Slack, if you connect one on the Phone page, and a case you share, if you turn on Sharing in Experimental."
        case .help: "Something not working? Start here."
        }
    }

    /// A 15pt SF Symbol for the sidebar row (contract: "15 pt SF Symbol").
    var symbolName: String {
        switch self {
        case .agents: "terminal"
        case .notifications: "bell"
        case .screenshots: "camera.viewfinder"
        case .artifacts: "square.stack"
        case .asks: "bubble.left.and.bubble.right"
        case .phone: "iphone"
        case .experimental: "flask"
        case .account: "person.crop.circle"
        case .updates: "arrow.down.circle"
        case .data: "folder"
        case .help: "questionmark.circle"
        }
    }

    /// Names of pages that no longer exist, and the page that holds their settings now (task 5 of the
    /// 2026-11-11 UI audit). Previews moved into Artifacts. Ask less moved into Requests. Sharing moved into
    /// Experimental (11 Dec).
    static func page(named raw: String) -> SettingsPage? {
        switch raw {
        case "previews": .artifacts
        case "askLess": .asks
        case "sharing": .experimental
        default: SettingsPage(rawValue: raw)
        }
    }

    /// `KNOCK_SETTINGS_PAGE=<agents|notifications|screenshots|artifacts|asks|phone|experimental|account|updates|data|help>`
    /// (`previews` opens Artifacts, `askLess` opens Requests and `sharing` opens Experimental)
    /// (contract): an evidence hook so the orchestrator can open a page
    /// without a click. An unset or unrecognised value falls back to
    /// `.agents`, the first row.
    static func initial(environment: [String: String] = ProcessInfo.processInfo.environment) -> SettingsPage {
        guard let raw = environment["KNOCK_SETTINGS_PAGE"], let page = SettingsPage.page(named: raw) else {
            return .agents
        }
        return page
    }
}

/// Holds the sidebar's current selection. A separate `ObservableObject`
/// rather than plain `@State` on `SettingsView` so `SettingsPage.initial`'s
/// environment read has one obvious, testable seam.
@MainActor
final class SettingsNavigationModel: ObservableObject {
    @Published var selected: SettingsPage {
        didSet { if selected != oldValue { reportPage() } }
    }

    /// One `settings_page_opened` for the page that shows (WAG-366): on a change, and when the window opens.
    func reportPage() {
        UsageReporter.current?.record(.settingsPageOpened, variantName: selected.rawValue)
    }

    /// Hidden until the daemon says Sharing is available, so the pages never flash in and out.
    @Published private(set) var sharingAvailable = false
    /// Whether the Sharing switch is on. Account shows only then.
    @Published private(set) var sharingOn = false

    var visiblePages: [SettingsPage] { SettingsPage.visible(sharingAvailable: sharingAvailable, sharingOn: sharingOn) }

    /// Asks the daemon. With no answer the pages stay hidden. Runs again when Sharing changes. A page that is
    /// no longer shown falls back: Account to Experimental (its switch was just turned off), else Agents.
    func loadSharing(_ get: () async throws -> SharingState) async {
        guard let state = try? await get() else { return }
        sharingAvailable = state.available
        sharingOn = state.available && state.enabled
        if !visiblePages.contains(selected) {
            selected = selected == .account && sharingAvailable ? .experimental : .agents
        }
    }

    private var showAgents: AnyCancellable?
    private var showPage: AnyCancellable?

    init(environment: [String: String] = ProcessInfo.processInfo.environment) {
        selected = SettingsPage.initial(environment: environment)
        // The queue's "All sessions in Settings" (HAIL-59) lands on Agents even
        // when the window is already open on another page.
        showAgents = NotificationCenter.default.publisher(for: .knockShowAgentsSettings)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.selected = .agents }
        // The getting started list opens a page by name (WAG-338).
        showPage = NotificationCenter.default.publisher(for: .knockShowSettingsPage)
            .receive(on: DispatchQueue.main)
            .sink { [weak self] note in
                // A name string works too, so an old link to "askLess" or "previews" lands in the new place.
                let page = (note.object as? SettingsPage) ?? (note.object as? String).flatMap(SettingsPage.page(named:))
                if let page { self?.selected = page }
            }
    }
}

extension Notification.Name {
    static let knockShowAgentsSettings = Notification.Name("knockShowAgentsSettings")
}
