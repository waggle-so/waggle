import SwiftUI

/// WAG-435: an ask with two or more decisions is one list. Closed rows show the number or a check, the question,
/// the recommendation (or the pick) and one line of why. One row is open at a time, with its options and its
/// artifact. "Take N as recommended" and Send are in the bottom bar.
struct DecisionListView: View {
    @Binding var doc: QuestionsDocModel
    @ObservedObject var composer: ComposerViewModel
    @ObservedObject var rowArtifacts: RowArtifactsModel
    /// The answer is locked or in flight: the rows only show.
    /// The title of the ask. A group with this same title shows no heading (it would repeat the page title).
    var caseTitle: String?
    /// WAG-436: the state of each answered decision, by item id. The daemon works it out.
    var standings: [String: Standing] = [:]
    var onOpenCase: (String) -> Void = { _ in }
    var isLocked = false
    /// The figure of the open row (`stacked`: above the options, short). `nil` shows no artifact in rows.
    var artifactBox: ((_ stacked: Bool) -> AnyView)?
    /// "Ask for more detail" sends a `more_detail` reply about the open row.
    let onAskForDetail: (_ about: String?) -> Void
    let onAskForDetailFormat: (_ format: ReplyFormat, _ about: String?) -> Void
    /// The thumbnail of a row, or an artifact above the list, was clicked: full size.
    var onOpenArtifact: () -> Void = {}

    @Environment(\.scrollToDecisionRow) private var scrollToRow
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    /// The scroll id of a row. The page scrolls the open row into view when the person opens it.
    static func rowId(_ question: Question) -> String { "decision-row-\(question.id)" }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            progress
            if showsArtifacts, !rowArtifacts.unlinked.isEmpty { unlinkedArtifacts }
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(doc.questions.enumerated()), id: \.element.id) { index, question in
                    if let heading = groupHeadings[question.id] { groupHeading(heading, isFirst: index == 0) }
                    DecisionRowView(
                        index: index, question: question, doc: $doc, composer: composer,
                        standing: standings[question.id], onOpenCase: onOpenCase,
                        thumb: showsArtifacts ? rowArtifacts.thumbs[question.id] : nil,
                        isLocked: isLocked, artifactBox: showsArtifacts ? artifactBox : nil,
                        onAskForDetail: onAskForDetail, onAskForDetailFormat: onAskForDetailFormat,
                        onOpenArtifact: onOpenArtifact)
                    .id(Self.rowId(question))
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: doc.openRevision) { _, _ in scrollOpenRowIntoView() }
        // WAG-436: full size opened from a lower row builds this list again with that row already open. The column
        // starts at its top, so the open row is scrolled into view, as the case pane does when a row opens.
        .onAppear { if Self.rowToShowOnAppear(doc) != nil { scrollOpenRowIntoView() } }
    }

    /// The scroll id of the row that is open when the list appears, or `nil` when no row is open.
    static func rowToShowOnAppear(_ doc: QuestionsDocModel) -> String? {
        doc.openQuestion.map(rowId)
    }

    /// A person opened a row. The new height does not exist until the rows have laid out again (the old row closes,
    /// the new one grows), so the scroll waits one short beat, then puts the row header at the top. A row near the
    /// end scrolls as far as the page goes; the header stays in view because the page is taller than the row.
    private func scrollOpenRowIntoView() {
        guard let scrollToRow, let question = doc.openQuestion else { return }
        let id = Self.rowId(question)
        let animated = !reduceMotion
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(60))
            scrollToRow(id, animated)
        }
    }

    private var groupHeadings: [String: String] { DecisionListLogic.groupHeadings(doc.questions, caseTitle: caseTitle) }

    private func groupHeading(_ title: String, isFirst: Bool) -> some View {
        Text(title)
            .knockTextStyle(Theme.Typography.body13w400)
            .fontWeight(.semibold)
            .foregroundColor(Theme.Colors.ink2)
            .lineLimit(1)
            .padding(.top, isFirst ? 0 : 10)
            .padding(.leading, 2)
            .accessibilityAddTraits(.isHeader)
    }

    private var showsArtifacts: Bool { artifactBox != nil }

    /// "2 of 6 decided" with one small bar per row.
    private var progress: some View {
        HStack(spacing: 10) {
            HStack(spacing: 3) {
                ForEach(doc.questions) { question in
                    RoundedRectangle(cornerRadius: 2)
                        .fill(doc.isDecided(question) ? Theme.Colors.ok : Theme.Colors.line)
                        .frame(height: 4)
                }
            }
            .frame(maxWidth: 180)
            Text(doc.progressText)
                .knockTextStyle(Theme.Typography.body13w400)
                .foregroundColor(Theme.Colors.ink3)
                .monospacedDigit()
            Spacer(minLength: 0)
        }
        .padding(.bottom, 12)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(doc.progressText)
    }

    /// An artifact no decision points to sits above the list.
    private var unlinkedArtifacts: some View {
        HStack(spacing: 8) {
            ForEach(rowArtifacts.unlinked, id: \.tabId) { thumb in
                Button(action: onOpenArtifact) {
                    HStack(spacing: 8) {
                        RowThumbnailView(thumb: thumb)
                        Text(thumb.title)
                            .knockTextStyle(Theme.Typography.body13w400)
                            .foregroundColor(Theme.Colors.ink2)
                            .lineLimit(1)
                    }
                    .padding(6)
                    .overlay(RoundedRectangle(cornerRadius: 10).stroke(Theme.Colors.line, lineWidth: 1))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor()
                .accessibilityLabel("Open \(thumb.title) at full size")
            }
            Spacer(minLength: 0)
        }
        .padding(.bottom, 12)
    }
}

/// One row of the list.
private struct DecisionRowView: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    let index: Int
    let question: Question
    @Binding var doc: QuestionsDocModel
    @ObservedObject var composer: ComposerViewModel
    let standing: Standing?
    let onOpenCase: (String) -> Void
    let thumb: RowArtifactsModel.Thumb?
    let isLocked: Bool
    let artifactBox: ((_ stacked: Bool) -> AnyView)?
    let onAskForDetail: (String?) -> Void
    let onAskForDetailFormat: (ReplyFormat, String?) -> Void
    let onOpenArtifact: () -> Void

    @State private var isHovering = false
    @State private var openWidth: CGFloat = 0

    private var point: QuestionPoint? { question.points.first }
    private var isOpen: Bool { doc.isOpen(question) }
    private var isDecided: Bool { doc.isDecided(question) }
    /// The figure is beside the options when the row is wide enough (`DecisionFigureLayout`), else above them.
    private var sideBySide: Bool { DecisionFigureLayout.isBeside(rowWidth: openWidth) }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            if let standing, standing.state == .replaced {
                StandingRowMark(standing: standing, onOpenCase: onOpenCase)
                    .padding(EdgeInsets(top: 0, leading: 48, bottom: 12, trailing: 14))
            }
            if isOpen { openContent }
        }
        .background(Theme.Colors.win)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(isOpen ? Theme.Colors.line2 : Theme.Colors.line, lineWidth: 1))
        .accessibilityElement(children: .contain)
    }

    // MARK: Header

    private var header: some View {
        Button {
            ReducedMotion.animate(reduceMotion: reduceMotion, .easeOut(duration: 0.15)) { doc.toggleOpen(question) }
        } label: {
            HStack(alignment: .top, spacing: 12) {
                mark
                texts
                Spacer(minLength: 8)
                status
                if !isOpen, let thumb { RowThumbnailView(thumb: thumb) }
                Image(systemName: "chevron.right")
                    .font(.system(size: 10, weight: .semibold))
                    .foregroundColor(Theme.Colors.ink3)
                    .rotationEffect(.degrees(isOpen ? 90 : 0))
                    .frame(height: 22)
            }
            .padding(EdgeInsets(top: 13, leading: 14, bottom: 13, trailing: 14))
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(isHovering && !isOpen ? Theme.Colors.list : Color.clear)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .pointerCursor()
        .onHover { isHovering = $0 }
        .accessibilityLabel(accessibilityTitle)
        .accessibilityValue(isOpen ? "open" : "closed")
        .accessibilityAddTraits(isOpen ? .isSelected : [])
    }

    private var accessibilityTitle: String {
        let title = "Decision \(index + 1): \(AgentMarkdown.singleLine(question.title))"
        guard !isOpen else { return title }
        if let pick = doc.pickSummary(question) { return "\(title). Your pick: \(pick)" }
        return title
    }

    private var mark: some View {
        ZStack {
            if isDecided {
                Circle().fill(Theme.Colors.ok)
                Image(systemName: "checkmark")
                    .font(.system(size: 10, weight: .bold))
                    .foregroundColor(Theme.Colors.onFill)
            } else {
                Circle().stroke(Theme.Colors.line2, lineWidth: 1.5)
                Text("\(index + 1)")
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundColor(Theme.Colors.ink3)
            }
        }
        .frame(width: 22, height: 22)
    }

    private var texts: some View {
        VStack(alignment: .leading, spacing: 3) {
            if isOpen {
                SourcedText(
                    text: question.title, style: Theme.AskDoc.Typography.pointText14_5, color: Theme.Colors.ink,
                    target: AskCommentTarget(.question, itemId: question.id), weight: .semibold)
                    .textSelection(.enabled)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text(AgentMarkdown.singleLine(question.title))
                    .knockTextStyle(Theme.Typography.body13w400)
                    .foregroundColor(Theme.Colors.ink3)
                    .lineLimit(2)
                answerLine
                if !isDecided, let why = point?.recommendationWhy.map(AgentMarkdown.singleLine), !why.isEmpty {
                    Text(why)
                        .knockTextStyle(Theme.Typography.body13w400)
                        .foregroundColor(Theme.Colors.ink3)
                        .lineLimit(1)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// The pick, else the recommendation with its honey mark, else nothing yet.
    @ViewBuilder
    private var answerLine: some View {
        if let pick = doc.pickSummary(question) {
            Text(pick)
                .knockTextStyle(Theme.Typography.cardTitle15w650)
                .foregroundColor(Theme.Colors.ink)
                .lineLimit(2)
        } else if let recommended = point.flatMap({ RecommendationText.line(for: $0) }) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text("✦")
                    .knockTextStyle(Theme.Typography.cardTitle15w650)
                    .foregroundColor(Theme.Colors.recommendedTagText)
                Text(recommended)
                    .knockTextStyle(Theme.Typography.cardTitle15w650)
                    .foregroundColor(Theme.Colors.ink)
                    .lineLimit(2)
            }
        } else if let marks = Optional(doc.markLines(question)), !marks.isEmpty {
            Text(marks.joined(separator: " · "))
                .knockTextStyle(Theme.Typography.cardTitle15w650)
                .foregroundColor(Theme.Colors.ink2)
        } else {
            Text("Not decided yet")
                .knockTextStyle(Theme.Typography.cardTitle15w650)
                .foregroundColor(Theme.Colors.ink3)
        }
    }

    private var status: some View {
        HStack(spacing: 6) {
            if !isDecided, let reason = point?.lookFirst {
                Text(reason)
                    .knockTextStyle(Theme.AskDoc.Typography.chip12_5)
                    .foregroundColor(Theme.Colors.lookFirstText)
                    .lineLimit(1)
                    .padding(.horizontal, 9)
                    .frame(height: 22)
                    .background(Capsule().fill(Theme.Colors.honeySoft))
                    .accessibilityLabel("Look first: \(reason)")
            }
            if doc.isYourPick(question) {
                Text("Your pick")
                    .knockTextStyle(Theme.AskDoc.Typography.chip12_5)
                    .foregroundColor(Theme.Colors.ink2)
                    .padding(.horizontal, 9)
                    .frame(height: 22)
                    .background(Capsule().fill(Theme.Colors.side))
            }
            if standing?.state == .stands, isDecided { StandingRowStands() }
        }
    }

    // MARK: Open row

    @ViewBuilder
    private var openContent: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let lines = question.now, !lines.isEmpty {
                QuestionSectionView(
                    question: question, doc: $doc, cards: [], selectedCardId: nil,
                    lastTarget: { _ in .fullSize }, onOpen: { _, _ in },
                    showsHeader: false, showsPoints: false, showsPicks: false)
            }
            if question.variants?.count ?? 0 > 1 {
                VariantChipsView(question: question, selectedId: doc.selectedVariant(for: question)) {
                    doc.selectVariant($0, question: question.id)
                }
            }
            if composer.isAskingForDetail {
                let about = AgentMarkdown.singleLine(question.title)
                AskForDetailPanelView(
                    composer: composer, onSend: { onAskForDetail(about) },
                    onSendFormat: { onAskForDetailFormat($0, about) })
                .modifier(AskForPanelCard(isCard: true))
            } else if let artifactBox, thumb != nil {
                if sideBySide {
                    // Beside: the top of the figure is on the line of the first option.
                    HStack(alignment: .top, spacing: 14) {
                        artifactBox(false)
                            .frame(width: DecisionFigureLayout.besideFigureWidth(contentWidth: openWidth - 64))
                        options.frame(maxWidth: .infinity)
                    }
                } else {
                    // Above: short, so the first options stay in view.
                    VStack(alignment: .leading, spacing: 12) {
                        artifactBox(true)
                        options
                    }
                }
            } else {
                options
            }
        }
        .padding(EdgeInsets(top: 0, leading: 50, bottom: 14, trailing: 14))
        .frame(maxWidth: .infinity, alignment: .leading)
        .onGeometryChange(for: CGFloat.self, of: { $0.size.width }) { openWidth = $0 }
        .transition(reduceMotion ? .identity : .opacity)
    }

    @ViewBuilder
    private var options: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(Array(question.points.enumerated()), id: \.element.id) { number, point in
                ItemRowsView(
                    number: number + 1, point: point, questionId: question.id, pointCount: question.points.count,
                    doc: $doc, inBar: true)
            }
        }
    }
}

/// The words of a recommendation on a closed row: the option's title, or the labels joined; the suggested reply
/// text for a reply item.
enum RecommendationText {
    static func line(for point: QuestionPoint) -> String? {
        let items = point.recommended.map(AgentMarkdown.singleLine).filter { !$0.isEmpty }
        return items.isEmpty ? nil : items.joined(separator: ", ")
    }
}

/// WAG-435: the page scrolls a decision row (by its scroll id) to the top of the visible area. The scroll view of
/// the case pane and of full size set it; the list calls it after a row opens.
extension EnvironmentValues {
    @Entry var scrollToDecisionRow: ((_ id: String, _ animated: Bool) -> Void)? = nil
}

/// WAG-435: hovering or focusing an option shows that option's artifact or anchor in the open row's box.
/// The list sets it; `ItemRowsView` calls it with the item and the 1-based position, or `nil` when it ends.
extension EnvironmentValues {
    @Entry var optionPeek: ((_ itemId: String, _ position: Int?) -> Void)? = nil
}

/// WAG-435: what the list shows above its rows.
enum DecisionListLogic {
    /// The group title above the first row of each group, once. With one group whose title is the ask's title there
    /// is no heading at all. Keyed by the id of the first question of the group.
    static func groupHeadings(_ questions: [Question], caseTitle: String?) -> [String: String] {
        var seen = Set<String>()
        var result: [String: String] = [:]
        let groups = Set(questions.compactMap { $0.groupId })
        let askTitle = caseTitle.map(AgentMarkdown.singleLine)?.lowercased()
        for question in questions {
            guard let gid = question.groupId, !seen.contains(gid) else { continue }
            seen.insert(gid)
            guard let title = question.groupTitle.map(AgentMarkdown.singleLine), !title.isEmpty else { continue }
            if groups.count == 1, title.lowercased() == askTitle { continue }
            result[question.id] = title
        }
        return result
    }
}
