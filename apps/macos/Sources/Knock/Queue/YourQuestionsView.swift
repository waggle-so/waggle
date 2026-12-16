import SwiftUI

/// WAG-431: the questions the person asked in replies, split by whether the agent answered. Pure, so the split is
/// unit-tested without a window. Each side is newest first.
struct YourQuestionsSections: Equatable {
    let waiting: [ReplyQuestion]
    let answered: [ReplyQuestion]

    init(questions: [ReplyQuestion]) {
        func newestFirst(_ list: [ReplyQuestion]) -> [ReplyQuestion] {
            list.sorted { Self.asked($0) > Self.asked($1) }
        }
        waiting = newestFirst(questions.filter { $0.answer == nil })
        answered = newestFirst(questions.filter { $0.answer != nil })
    }

    private static func asked(_ question: ReplyQuestion) -> Date {
        KnockDateFormat.date(from: question.askedAt) ?? .distantPast
    }

    /// The question as one plain line. Agent text goes through the safe single-line helper: no links, images or HTML.
    static func questionLine(_ question: ReplyQuestion) -> String {
        let line = AgentMarkdown.singleLine(question.note ?? "")
        return line.isEmpty ? "A question" : line
    }

    /// The first line of the answer, as plain text.
    static func answerLine(_ answer: String) -> String {
        let first = answer.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
            .first { !$0.trimmingCharacters(in: .whitespaces).isEmpty } ?? ""
        return AgentMarkdown.singleLine(first)
    }

    static let emptyText = "Questions you ask in a reply show up here."
}

/// The sidebar row "Your questions · N" (N counts the waiting ones). Quiet by default: shown only with questions.
struct YourQuestionsSidebarRow: View {
    @ObservedObject var model: AppModel

    var body: some View {
        if !model.replyQuestions.isEmpty {
            let waiting = YourQuestionsSections(questions: model.replyQuestions).waiting.count
            Button {
                model.openYourQuestions()
            } label: {
                HStack(spacing: 8) {
                    Text("Your questions")
                        .knockTextStyle(Theme.AskDoc.Chrome.rowTitleDone)
                        .foregroundColor(Theme.Colors.ink)
                    Spacer(minLength: 0)
                    if waiting > 0 {
                        Text("\(waiting)")
                            .knockTextStyle(Theme.AskDoc.Chrome.rowMeta)
                            .foregroundColor(Theme.AskDoc.Colors.quiet)
                    }
                }
                .padding(Theme.AskDoc.Chrome.rowInset)
                .background(model.showsYourQuestions ? Theme.AskDoc.Chrome.selectedFill : Color.clear)
                .overlay(alignment: .leading) {
                    if model.showsYourQuestions {
                        Rectangle().fill(Theme.AskDoc.Chrome.selectedBar).frame(width: Theme.AskDoc.Chrome.selectedBarWidth)
                    }
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain).pointerCursor()
            .accessibilityIdentifier("your-questions-row")
        }
    }
}

/// The list itself: "Waiting for an answer" and "Answered". A row opens its case. Light look in dark mode.
struct YourQuestionsView: View {
    let questions: [ReplyQuestion]
    let now: Date
    let onBack: () -> Void
    let onOpenCase: (String) -> Void

    var body: some View {
        let sections = YourQuestionsSections(questions: questions)
        VStack(alignment: .leading, spacing: 0) {
            VStack(alignment: .leading, spacing: 6) {
                Button(action: onBack) {
                    Text("← Back")
                        .font(.custom(Theme.FontFamily.sans, size: 12).weight(.medium))
                        .foregroundColor(Theme.Colors.ink3)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain).pointerCursor()
                .padding(.bottom, 4)
                Text("Your questions")
                    .font(.custom(Theme.FontFamily.sans, size: 28).weight(.semibold))
                    .tracking(-0.8)
                    .foregroundColor(Theme.Colors.ink)
            }
            .padding(EdgeInsets(top: 22, leading: 28, bottom: 14, trailing: 28))
            if questions.isEmpty {
                Text(YourQuestionsSections.emptyText)
                    .font(.custom(Theme.FontFamily.sans, size: 13.5))
                    .foregroundColor(Theme.Colors.ink3)
                    .padding(.horizontal, 28)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .accessibilityIdentifier("your-questions-empty")
            } else {
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        section("Waiting for an answer", sections.waiting, answered: false)
                        section("Answered", sections.answered, answered: true)
                    }
                    .frame(maxWidth: 720, alignment: .leading)
                    .padding(.horizontal, 28).padding(.bottom, 24)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(Theme.Colors.win)
        .environment(\.colorScheme, .light)
    }

    @ViewBuilder
    private func section(_ title: String, _ list: [ReplyQuestion], answered: Bool) -> some View {
        if !list.isEmpty {
            ChromeSectionLabel(text: SidebarSections.sectionTitle(title, count: list.count))
                .padding(.top, 14).padding(.bottom, 6)
            ForEach(list) { question in
                YourQuestionRow(question: question, answered: answered, now: now) { onOpenCase(question.caseId) }
            }
        }
    }
}

private struct YourQuestionRow: View {
    let question: ReplyQuestion
    let answered: Bool
    let now: Date
    let action: () -> Void
    @State private var hovering = false

    private var time: String {
        let stamp = answered ? (question.answeredAt ?? question.askedAt) : question.askedAt
        return KnockDateFormat.date(from: stamp).map { CaseTimes.agoLabel(since: $0, now: now) } ?? ""
    }

    var body: some View {
        Button(action: action) {
            VStack(alignment: .leading, spacing: 3) {
                Text(YourQuestionsSections.questionLine(question))
                    .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.medium))
                    .foregroundColor(Theme.Colors.ink)
                    .lineLimit(2)
                if answered, let answer = question.answer {
                    Text(YourQuestionsSections.answerLine(answer))
                        .font(.custom(Theme.FontFamily.sans, size: 13))
                        .foregroundColor(Theme.Colors.ink2)
                        .lineLimit(1)
                }
                Text([question.caseTitle, time].filter { !$0.isEmpty }.joined(separator: " · "))
                    .font(.custom(Theme.FontFamily.sans, size: 11.5))
                    .foregroundColor(Theme.AskDoc.Colors.quiet)
                    .lineLimit(1)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 12).padding(.vertical, 9)
            .background(RoundedRectangle(cornerRadius: 12).fill(hovering ? Theme.Colors.hover : Color.clear))
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
        .onHover { hovering = $0 }
        .animation(.easeOut(duration: 0.12), value: hovering)
        .accessibilityIdentifier("your-question-row")
    }
}
