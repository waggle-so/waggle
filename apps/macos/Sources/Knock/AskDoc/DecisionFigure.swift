import AppKit
import SwiftUI

/// WAG-435: the pictures of the figure in an open row of the decision list. A screenshot or an image of a set is
/// read from the case's capture store (the box and full size share it). An html_bundle or a diagram is a snapshot,
/// made once per page and anchor and kept.
@MainActor
final class DecisionFigureModel: ObservableObject {
    @Published private(set) var snapshots: [String: NSImage] = [:]
    private var loading: Set<String> = []

    static func key(revision: Int, anchor: String?) -> String { "\(revision)|\(anchor ?? "")" }

    func image(revision: Int, anchor: String?) -> NSImage? { snapshots[Self.key(revision: revision, anchor: anchor)] }

    /// Makes the snapshot of a page or a diagram, unless it is made or on its way.
    func ensure(tab: ArtifactTab, anchor: String?, caseId: String, caseKind: Case.Kind, client: KnockClient) async {
        guard tab.kind == .htmlBundle || tab.kind == .diagram else { return }
        let anchor = tab.kind == .htmlBundle ? anchor : nil
        let key = Self.key(revision: tab.revision, anchor: anchor)
        guard snapshots[key] == nil, !loading.contains(key) else { return }
        loading.insert(key)
        defer { loading.remove(key) }
        let loader = ArtifactPreviewLoader(client: client)
        var image: NSImage?
        if tab.kind == .htmlBundle {
            image = await loader.figureHTML(caseId: caseId, revision: tab.revision, anchor: anchor)
        } else {
            await loader.load(caseId: caseId, revision: tab.revision, caseKind: caseKind, cardWidth: 720)
            if case .diagramSnapshot(let picture) = loader.state { image = picture }
        }
        if let image { snapshots[key] = image }
    }
}

/// What the figure needs to know of one option: the number on its button and whether it has its own picture.
struct FigureOption: Equatable {
    var position: Int
    var title: String
    var hasPicture: Bool
}

/// The sizes of the figure. Pure, so a test can read them.
enum DecisionFigureLayout {
    /// The row is this wide, or wider: the figure sits beside the options (the pane column is 560 pt and more).
    static let besideWidth: CGFloat = 520
    /// Beside: the figure takes about 46% of the row width.
    static let besideShare: CGFloat = 0.46
    /// Above the options: the picture is at most this tall, so the first options stay in view.
    static let stackedMaxHeight: CGFloat = 180
    static let besideMaxHeight: CGFloat = 260
    static let besideMinHeight: CGFloat = 140

    static func isBeside(rowWidth: CGFloat) -> Bool { rowWidth >= besideWidth }

    /// The width of the figure beside the options, in a row `rowWidth` wide with the 50 and 14 pt paddings and a gap.
    static func besideFigureWidth(contentWidth: CGFloat) -> CGFloat { (contentWidth * besideShare).rounded() }

    /// The height of the picture area: 16:9 of its width, held between the limits.
    static func pictureHeight(width: CGFloat, stacked: Bool) -> CGFloat {
        if stacked { return stackedMaxHeight }
        return min(max((width * 9 / 16).rounded(), besideMinHeight), besideMaxHeight)
    }
}

/// One clean, whole picture of the artifact of the open decision, with a caption bar and a number button for each
/// option that has its own picture. A click on the picture opens full size.
struct DecisionFigureView: View {
    @ObservedObject var model: LiveArtifactModel
    @ObservedObject var figures: DecisionFigureModel
    let caseId: String
    let caseKind: Case.Kind
    let client: KnockClient
    let options: [FigureOption]
    /// The 1-based position of the option whose picture shows (hover, focus, a number button), else `nil`.
    let shownPosition: Int?
    let stacked: Bool
    let onShow: (Int) -> Void
    let onOpen: () -> Void

    var body: some View {
        let tab = model.selectedTab
        VStack(spacing: 0) {
            Button(action: onOpen) {
                picture(tab)
                    .frame(maxWidth: .infinity)
                    .frame(height: pictureHeight)
                    .background(Theme.Colors.list)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .pointerCursor()
            .help("Open full size")
            .accessibilityLabel("Open \(tab.map(ArtifactLayoutTitle.title) ?? "the artifact") at full size")
            caption(tab)
        }
        .background(Theme.Colors.win)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.Colors.line, lineWidth: 1))
        .task(id: loadKey(tab)) { await load(tab) }
    }

    @State private var width: CGFloat = 270
    private var pictureHeight: CGFloat { DecisionFigureLayout.pictureHeight(width: width, stacked: stacked) }

    // MARK: Picture

    @ViewBuilder
    private func picture(_ tab: ArtifactTab?) -> some View {
        Group {
            if let tab, tab.kind == .markdown {
                documentCard(tab)
            } else if let image = currentImage(tab) {
                Image(nsImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fit)
                    .padding(1)
            } else {
                // A quiet placeholder while the picture renders.
                Image(systemName: symbol(tab))
                    .font(.system(size: 20, weight: .regular))
                    .foregroundColor(Theme.Colors.ink3.opacity(0.6))
            }
        }
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { width = $0 }
    }

    private func documentCard(_ tab: ArtifactTab) -> some View {
        VStack(spacing: 8) {
            Image(systemName: "doc.text")
                .font(.system(size: 22, weight: .regular))
                .foregroundColor(Theme.Colors.ink3)
            Text(ArtifactLayoutTitle.title(tab))
                .knockTextStyle(Theme.Typography.body13w400)
                .fontWeight(.semibold)
                .foregroundColor(Theme.Colors.ink)
                .lineLimit(2)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 20).padding(.vertical, 14)
        .frame(maxWidth: 220)
        .background(Theme.Colors.win)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.Colors.line, lineWidth: 1))
    }

    private func symbol(_ tab: ArtifactTab?) -> String {
        switch tab?.kind {
        case .diagram: return "point.3.connected.trianglepath.dotted"
        case .screenshot, .screenshots: return "photo"
        default: return "macwindow"
        }
    }

    private func currentImage(_ tab: ArtifactTab?) -> NSImage? {
        guard let tab else { return nil }
        switch tab.kind {
        case .screenshot, .screenshots:
            guard let store = model.commentsStore, let still = store.shownStill(revision: tab.revision) else { return nil }
            return store.imagesByCaptureId[still.id]
        case .htmlBundle:
            return figures.image(revision: tab.revision, anchor: model.shownAnchor)
        default:
            return figures.image(revision: tab.revision, anchor: nil)
        }
    }

    private func loadKey(_ tab: ArtifactTab?) -> String {
        guard let tab else { return "" }
        return "\(tab.id)@\(tab.revision)|\(tab.kind == .htmlBundle ? model.shownAnchor ?? "" : "")"
    }

    private func load(_ tab: ArtifactTab?) async {
        guard let tab else { return }
        switch tab.kind {
        case .screenshot, .screenshots: await model.loadStills(for: tab)
        default: await figures.ensure(tab: tab, anchor: model.shownAnchor, caseId: caseId, caseKind: caseKind, client: client)
        }
    }

    // MARK: Caption

    private func caption(_ tab: ArtifactTab?) -> some View {
        HStack(spacing: 4) {
            Text(captionText(tab))
                .knockTextStyle(Theme.Typography.body13w400)
                .foregroundColor(Theme.Colors.ink2)
                .lineLimit(1)
                .truncationMode(.tail)
                .frame(maxWidth: .infinity, alignment: .leading)
            ForEach(options.filter(\.hasPicture), id: \.position) { option in
                numberButton(option)
            }
        }
        .padding(EdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 6))
        .background(Theme.Colors.win)
        .overlay(alignment: .top) { Rectangle().fill(Theme.Colors.line).frame(height: 1) }
    }

    private func captionText(_ tab: ArtifactTab?) -> String {
        let name = tab.map(ArtifactLayoutTitle.title) ?? "Artifact"
        if let shownPosition, let option = options.first(where: { $0.position == shownPosition }) {
            return "\(name): \(AgentMarkdown.singleLine(option.title))"
        }
        if let tab, tab.kind == .screenshot || tab.kind == .screenshots,
           let store = model.commentsStore, let still = store.shownStill(revision: tab.revision),
           let line = store.captionsByCaptureId[still.id], !line.isEmpty {
            return "\(name): \(AgentMarkdown.singleLine(line))"
        }
        return name
    }

    private func numberButton(_ option: FigureOption) -> some View {
        let isShown = shownPosition == option.position
        return Button { onShow(option.position) } label: {
            Text("\(option.position)")
                .font(.system(size: 12.5, weight: .semibold))
                .monospacedDigit()
                .foregroundColor(isShown ? Theme.Colors.ink : Theme.Colors.ink3)
                .frame(minWidth: 28, minHeight: 28)
                .background(RoundedRectangle(cornerRadius: 7).fill(isShown ? Theme.Colors.side : Color.clear))
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerCursor()
        .accessibilityLabel("Show \(AgentMarkdown.singleLine(option.title))")
        .accessibilityAddTraits(isShown ? .isSelected : [])
    }
}
