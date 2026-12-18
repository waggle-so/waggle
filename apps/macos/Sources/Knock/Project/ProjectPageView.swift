import SwiftUI

/// The project page (WAG-260, Pen frame `dR3q0`): the decision log on the left, the operator's
/// themes on the right. Light look in dark mode: every colour is explicit.
struct ProjectPageView: View {
    @StateObject private var page: ProjectPageModel
    let now: Date
    let onBack: () -> Void
    let onOpenCase: (String) -> Void

    init(project: String, client: KnockClient, now: Date, onBack: @escaping () -> Void, onOpenCase: @escaping (String) -> Void) {
        _page = StateObject(wrappedValue: ProjectPageModel(project: project, client: client))
        self.now = now
        self.onBack = onBack
        self.onOpenCase = onOpenCase
    }

    /// A page with a model that already loaded (the render test, WAG-437).
    init(model: ProjectPageModel, now: Date, onBack: @escaping () -> Void, onOpenCase: @escaping (String) -> Void) {
        _page = StateObject(wrappedValue: model)
        self.now = now
        self.onBack = onBack
        self.onOpenCase = onOpenCase
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            top
            HStack(alignment: .top, spacing: 28) {
                decisionLog
                themes.frame(width: 320)
            }
            .padding(EdgeInsets(top: 8, leading: 28, bottom: 24, trailing: 28))
            .frame(maxHeight: .infinity, alignment: .top)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.Colors.win)
        .environment(\.colorScheme, .light)
        .task { await page.load() }
    }

    // MARK: Header

    private var top: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button(action: onBack) {
                Text("← Back")
                    .font(.custom(Theme.FontFamily.sans, size: 12).weight(.medium))
                    .foregroundColor(Theme.Colors.ink3)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .padding(.bottom, 4)
            label("PROJECT")
            Text(page.name)
                .font(.custom(Theme.FontFamily.sans, size: 28).weight(.semibold))
                .tracking(-0.8)
                .foregroundColor(Theme.Colors.ink)
                .lineLimit(1)
            if let info = page.info {
                Text(ProjectPageLogic.statsLine(
                    decisions: info.decisions, comments: info.comments,
                    lastDecisionAt: info.lastDecisionAt.flatMap(KnockDateFormat.date(from:)), now: now))
                    .font(.custom(Theme.FontFamily.sans, size: 13))
                    .foregroundColor(Theme.Colors.ink3)
            }
        }
        .padding(EdgeInsets(top: 22, leading: 28, bottom: 14, trailing: 28))
    }

    private func label(_ text: String) -> some View {
        Text(text)
            .font(.custom(Theme.FontFamily.mono, size: 10.5))
            .tracking(0.6)
            .foregroundColor(Theme.AskDoc.Colors.quiet)
    }

    // MARK: Decision log

    private var decisionLog: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                label("DECISION LOG")
                Spacer(minLength: 0)
                HStack(spacing: 6) {
                    ProjectSwitch(isOn: page.info?.repoRecords ?? false, label: ProjectPageLogic.repoSwitchLabel) { on in
                        Task { await page.setRepoRecords(on) }
                    }
                    Text(ProjectPageLogic.repoSwitchLabel)
                        .font(.custom(Theme.FontFamily.sans, size: 12))
                        .foregroundColor(Theme.Colors.ink2)
                }
            }
            StandingFilter(showsEverything: $page.showsEverything)
            ScrollView {
                LazyVStack(spacing: 8) {
                    ForEach(ProjectPageLogic.visible(page.decisions, showAll: page.showsEverything)) { decision in
                        DecisionRecordRow(decision: decision, now: now, showsMark: page.showsEverything, onOpenCase: onOpenCase) { onOpenCase(decision.caseId) }
                    }
                    if page.hasMore {
                        Button {
                            Task { await page.loadMore() }
                        } label: {
                            Text(page.loadingMore ? "Loading" : "Show more")
                                .font(.custom(Theme.FontFamily.sans, size: 12).weight(.medium))
                                .foregroundColor(Theme.Colors.ink2)
                                .padding(.vertical, 8)
                                .frame(maxWidth: .infinity)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain).pointerCursor()
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
    }

    // MARK: Themes

    private var themes: some View {
        VStack(alignment: .leading, spacing: 8) {
            label(ProjectPageLogic.themesLabel(comments: page.info?.comments ?? 0))
            if let info = page.info, !info.themes.isEmpty {
                ScrollView {
                    VStack(spacing: 8) {
                        ForEach(info.themes) { theme in
                            ThemeCard(theme: theme) { on in Task { await page.setTheme(theme, enabled: on) } }
                        }
                    }
                }
            } else if page.loaded {
                Text(ProjectPageLogic.themesEmpty)
                    .font(.custom(Theme.FontFamily.sans, size: 12))
                    .foregroundColor(Theme.Colors.ink3)
            }
            Text(ProjectPageLogic.themesHint)
                .font(.custom(Theme.FontFamily.sans, size: 12))
                .foregroundColor(Theme.Colors.ink3)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxHeight: .infinity, alignment: .topLeading)
    }
}

/// The "Stands | Everything" switch of the log (WAG-436).
private struct StandingFilter: View {
    @Binding var showsEverything: Bool

    var body: some View {
        HStack(spacing: 2) {
            segment(ProjectPageLogic.standsFilter, selected: !showsEverything) { showsEverything = false }
            segment(ProjectPageLogic.everythingFilter, selected: showsEverything) { showsEverything = true }
        }
        .padding(3)
        .background(Theme.Colors.side)
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .fixedSize()
    }

    private func segment(_ label: String, selected: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label)
                .font(.custom(Theme.FontFamily.sans, size: 12.5).weight(.medium))
                .foregroundColor(selected ? Theme.Colors.ink : Theme.Colors.ink3)
                .padding(.horizontal, 12).padding(.vertical, 5)
                .background(selected ? Theme.Colors.win : Color.clear)
                .clipShape(RoundedRectangle(cornerRadius: 7))
                .shadow(color: selected ? Color.black.opacity(0.12) : .clear, radius: 1, y: 1)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .accessibilityAddTraits(selected ? .isSelected : [])
    }
}

/// "Stands" or "Replaced" on a log row: the same value the decision page shows, from the same daemon code.
private struct StandingPill: View {
    let state: StandingState

    var body: some View {
        Text(StandingCopy.mark(state))
            .font(.custom(Theme.FontFamily.sans, size: 12).weight(.medium))
            .foregroundColor(state == .stands ? Theme.Colors.okText : Theme.Colors.ink2)
            .padding(.horizontal, 9).padding(.vertical, 2)
            .background(state == .stands ? Theme.Colors.okSoft : Theme.Colors.side)
            .clipShape(Capsule())
            .fixedSize()
    }
}

private struct DecisionRecordRow: View {
    let decision: ProjectDecision
    let now: Date
    var showsMark = false
    var onOpenCase: (String) -> Void = { _ in }
    let onOpen: () -> Void
    @State private var earlierOpen = false

    var body: some View {
        VStack(spacing: 0) {
            row
            if !showsMark, !decision.earlier.isEmpty { earlierBlock }
        }
        .background(Theme.Colors.win)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.Colors.line, lineWidth: 1))
    }

    private var earlierBlock: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button { earlierOpen.toggle() } label: {
                Text(ProjectPageLogic.earlierToggle(count: decision.earlier.count, open: earlierOpen))
                    .font(.custom(Theme.FontFamily.sans, size: 12.5).weight(.medium))
                    .foregroundColor(Theme.Colors.ink3)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .accessibilityValue(earlierOpen ? "Shown" : "Hidden")
            if earlierOpen {
                ForEach(decision.earlier) { ref in
                    Button { onOpenCase(ref.caseId) } label: {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("\(AgentMarkdown.plainText(ref.mainText)) · \(StandingCopy.day(ref.decidedAt) ?? "")")
                                .font(.custom(Theme.FontFamily.sans, size: 13))
                                .foregroundColor(Theme.Colors.ink3)
                                .strikethrough(true, color: Theme.Colors.ink3)
                            if let small = ref.smallLine {
                                Text(AgentMarkdown.plainText(small))
                                    .font(.custom(Theme.FontFamily.sans, size: 12))
                                    .foregroundColor(Theme.Colors.ink3)
                            }
                        }
                        .multilineTextAlignment(.leading)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain).pointerCursor()
                }
            }
        }
        .padding(EdgeInsets(top: 8, leading: 14 + 86 + 14, bottom: 10, trailing: 14))
        .overlay(alignment: .top) { Rectangle().fill(Theme.Colors.line).frame(height: 1) }
    }

    private var row: some View {
        Button(action: onOpen) {
            HStack(alignment: .top, spacing: 14) {
                Text(KnockDateFormat.date(from: decision.decidedAt).map { ProjectPageLogic.dateLabel($0, now: now) } ?? "")
                    .font(.custom(Theme.FontFamily.sans, size: 12))
                    .foregroundColor(Theme.AskDoc.Colors.quiet)
                    .frame(width: 86, alignment: .leading)
                VStack(alignment: .leading, spacing: 3) {
                    if let small = ProjectPageLogic.smallQuestion(question: decision.question, pick: decision.pick) {
                        Text(AgentMarkdown.plainText(small))
                            .font(.custom(Theme.FontFamily.sans, size: 13))
                            .foregroundColor(Theme.Colors.ink3)
                            .multilineTextAlignment(.leading)
                            .accessibilityIdentifier("decision-question")
                    }
                    Text(AgentMarkdown.plainText(decision.pick))
                        .font(.custom(Theme.FontFamily.sans, size: 15).weight(.semibold))
                        .foregroundColor(decision.standing == .replaced ? Theme.Colors.ink3 : Theme.Colors.ink)
                        .strikethrough(decision.standing == .replaced, color: Theme.Colors.ink3)
                        .multilineTextAlignment(.leading)
                    if !decision.why.isEmpty {
                        Text(AgentMarkdown.plainText(decision.why))
                            .font(.custom(Theme.FontFamily.sans, size: 12.5))
                            .foregroundColor(Theme.Colors.ink3)
                            .lineSpacing(2)
                            .multilineTextAlignment(.leading)
                            .lineLimit(3)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .trailing, spacing: 6) {
                    if showsMark { StandingPill(state: decision.standing) }
                    Text(ProjectPageLogic.tag(optionCount: decision.optionCount, artifactKind: decision.artifactKind))
                        .font(.custom(Theme.FontFamily.sans, size: 11.5))
                        .foregroundColor(Theme.AskDoc.Colors.quiet)
                }
            }
            .padding(EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
    }
}

private struct ThemeCard: View {
    let theme: ProjectTheme
    let onToggle: (Bool) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
                Text(theme.text)
                    .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.semibold))
                    .foregroundColor(theme.enabled ? Theme.Colors.ink : Theme.Colors.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
                ProjectSwitch(isOn: theme.enabled, label: theme.text, action: onToggle)
            }
            Text(ProjectPageLogic.evidenceLine(count: theme.evidenceCount, quote: theme.quotes.first))
                .font(.custom(Theme.FontFamily.sans, size: 12))
                .foregroundColor(Theme.AskDoc.Colors.quiet)
                .lineLimit(2)
        }
        .padding(EdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 12))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(theme.enabled ? Theme.Colors.win : Theme.Colors.list)
        .clipShape(RoundedRectangle(cornerRadius: 12))
        .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.Colors.line, lineWidth: 1))
        .animation(.easeOut(duration: 0.15), value: theme.enabled)
    }
}

/// The 26 x 15 switch of the Pen frame: ink track when on, grey when off, a 11 pt white knob.
struct ProjectSwitch: View {
    let isOn: Bool
    let label: String
    let action: (Bool) -> Void

    var body: some View {
        Button { action(!isOn) } label: {
            Capsule()
                .fill(isOn ? Theme.Colors.ink : Theme.Colors.switchOff)
                .frame(width: 26, height: 15)
                .overlay(alignment: isOn ? .trailing : .leading) {
                    Circle().fill(isOn ? Theme.Colors.onFill : Theme.Colors.switchOffKnob).frame(width: 11, height: 11).padding(2)
                }
                .animation(.easeOut(duration: 0.15), value: isOn)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .accessibilityLabel(label)
        .accessibilityValue(isOn ? "On" : "Off")
    }
}
