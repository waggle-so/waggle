import AppKit
import SwiftUI

/// WAG-435: the artifact of each row of a decision list. It finds, for every row, the tab (and the image of a
/// set) the row points to, with the same rule the live box and full size use (`DecisionArtifactRule`), and makes
/// the small thumbnail a closed row shows. A tab that no row points to is listed apart: it sits above the list.
@MainActor
final class RowArtifactsModel: ObservableObject {
    /// What a closed row shows of its artifact.
    struct Thumb: Equatable {
        var tabId: String
        var title: String
        var kind: ArtifactKind?
        /// `nil` while the snapshot is made, or for a kind with no picture (a markdown write-up).
        var image: NSImage?

        static func == (a: Thumb, b: Thumb) -> Bool {
            a.tabId == b.tabId && a.title == b.title && a.kind == b.kind && (a.image === b.image)
        }

        /// The symbol shown when there is no picture.
        var symbol: String {
            switch kind {
            case .markdown: return "doc.text"
            case .diagram: return "point.3.connected.trianglepath.dotted"
            case .screenshot, .screenshots: return "photo"
            default: return "macwindow"
            }
        }
    }

    /// By question id. A row with no entry has no artifact.
    @Published private(set) var thumbs: [String: Thumb] = [:]
    /// The tabs no row points to, once every row is resolved. They sit above the list.
    @Published private(set) var unlinked: [Thumb] = []
    @Published private(set) var isResolved = false

    private struct Info {
        let kind: ArtifactKind
        let root: String
        let items: [ScreenshotItem]
    }

    private var infos: [Int: Info] = [:]
    private var snapshots: [Int: NSImage] = [:]
    private var snapshotLoads: [Int: Task<Void, Never>] = [:]
    private var token = 0

    /// Resolves every row again. A new call drops the one still running.
    func refresh(request: Case, doc: QuestionsDocModel, tabs: [ArtifactTab], client: KnockClient) {
        token += 1
        let mine = token
        revisionByTab = Dictionary(tabs.map { ($0.id, $0.revision) }, uniquingKeysWith: { _, last in last })
        guard doc.isList, doc.usesItems, !tabs.isEmpty else {
            thumbs = [:]
            unlinked = []
            isResolved = tabs.isEmpty
            return
        }
        Task { await resolve(request: request, doc: doc, tabs: tabs, client: client, token: mine) }
    }

    private func resolve(request: Case, doc: QuestionsDocModel, tabs: [ArtifactTab], client: KnockClient, token mine: Int) async {
        var found: [String: Thumb] = [:]
        let current = tabs.last?.id
        for question in doc.questions {
            guard let focus = DecisionFocus.make(case: request, doc: doc, question: question) else { continue }
            let target = await DecisionArtifactRule.resolve(
                for: focus, tabs: tabs, current: { current },
                prepare: { [weak self] tab in await self?.load(tab, request: request, client: client) },
                captions: { [weak self] id in self?.captions(of: id, tabs: tabs) },
                items: { [weak self] id in self?.itemIds(of: id, tabs: tabs) })
            guard mine == token else { return }
            guard let target, let tabId = target.tabId ?? current, let tab = tabs.first(where: { $0.id == tabId }) else { continue }
            await load(tab, request: request, client: client)
            guard mine == token else { return }
            found[question.id] = thumb(for: tab, image: target.image ?? target.group?.first)
        }
        guard mine == token else { return }
        let used = Set(found.values.map(\.tabId))
        thumbs = found
        unlinked = tabs.filter { !used.contains($0.id) }.map { thumb(for: $0, image: nil) }
        isResolved = true
        // The pictures of html pages and diagrams take a moment: the rows show a symbol, then the picture.
        for tab in tabs where tab.kind == .htmlBundle || tab.kind == .diagram {
            startSnapshot(tab, request: request, client: client)
        }
    }

    private func load(_ tab: ArtifactTab, request: Case, client: KnockClient) async {
        guard infos[tab.revision] == nil,
              let result = try? await client.artifactPath(caseId: request.id, revision: tab.revision) else { return }
        infos[tab.revision] = Info(kind: result.kind, root: result.root, items: result.items ?? [])
    }

    private func captions(of id: String, tabs: [ArtifactTab]) -> [String?]? {
        guard let tab = tabs.first(where: { $0.id == id }), tab.kind == .screenshots, let info = infos[tab.revision] else { return nil }
        return info.items.map(\.caption)
    }

    private func itemIds(of id: String, tabs: [ArtifactTab]) -> [String?]? {
        guard let tab = tabs.first(where: { $0.id == id }), tab.kind == .screenshots, let info = infos[tab.revision] else { return nil }
        return info.items.map(\.item)
    }

    private func thumb(for tab: ArtifactTab, image index: Int?) -> Thumb {
        var image: NSImage?
        if let info = infos[tab.revision] {
            switch info.kind {
            case .screenshot: image = Self.loadImage(info.root)
            case .screenshots:
                let items = info.items
                if !items.isEmpty { image = Self.loadImage(items[min(max(index ?? 0, 0), items.count - 1)].path) }
            default: image = snapshots[tab.revision]
            }
        }
        return Thumb(tabId: tab.id, title: ArtifactLayoutTitle.title(tab), kind: tab.kind, image: image)
    }

    private static func loadImage(_ path: String) -> NSImage? {
        guard let image = NSImage(contentsOfFile: path) else { return nil }
        return image
    }

    /// One snapshot per revision: the whole page as the person would see it, small.
    private func startSnapshot(_ tab: ArtifactTab, request: Case, client: KnockClient) {
        guard snapshots[tab.revision] == nil, snapshotLoads[tab.revision] == nil else { return }
        let revision = tab.revision
        snapshotLoads[revision] = Task { [weak self] in
            let loader = ArtifactPreviewLoader(client: client)
            guard let self else { return }
            if tab.kind == .htmlBundle {
                // The whole page at its own width, as the figure shows it (aspect fit in the thumbnail).
                if let image = await loader.figureHTML(caseId: request.id, revision: revision, anchor: nil) { self.snapshots[revision] = image }
            } else {
                await loader.load(caseId: request.id, revision: revision, caseKind: request.kind, cardWidth: 720)
                if case .diagramSnapshot(let image) = loader.state { self.snapshots[revision] = image }
            }
            self.snapshotLoads[revision] = nil
            self.republish(revision: revision)
        }
    }

    /// A snapshot is ready: the rows that point to this revision get their picture.
    private func republish(revision: Int) {
        guard let image = snapshots[revision] else { return }
        for (key, value) in thumbs where value.image == nil && matches(value, revision: revision) {
            var updated = value
            updated.image = image
            thumbs[key] = updated
        }
        unlinked = unlinked.map { value in
            guard value.image == nil, matches(value, revision: revision) else { return value }
            var updated = value
            updated.image = image
            return updated
        }
    }

    private var revisionByTab: [String: Int] = [:]

    private func matches(_ thumb: Thumb, revision: Int) -> Bool { revisionByTab[thumb.tabId] == revision }
}

/// The name of a tab on a thumbnail.
enum ArtifactLayoutTitle {
    static func title(_ tab: ArtifactTab) -> String { AskLayout.foldTitle(tab) }
}

/// The small picture of a row's artifact: 64 by 36, a 1 pt ring, radius 6.
struct RowThumbnailView: View {
    let thumb: RowArtifactsModel.Thumb

    static let size = CGSize(width: 64, height: 36)

    var body: some View {
        ZStack {
            Theme.Colors.imageWell
            if let image = thumb.image {
                Image(nsImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .frame(width: Self.size.width, height: Self.size.height)
            } else {
                Image(systemName: thumb.symbol)
                    .font(.system(size: 14, weight: .regular))
                    .foregroundColor(Theme.Colors.ink3)
            }
        }
        .frame(width: Self.size.width, height: Self.size.height)
        .clipShape(RoundedRectangle(cornerRadius: 6))
        .overlay(RoundedRectangle(cornerRadius: 6).stroke(Theme.Colors.line, lineWidth: 1))
        .accessibilityLabel("Artifact: \(thumb.title)")
    }
}
