import SwiftUI

/// The agent's answer to a question the human asked in a reply (waggle_update `answer`).
enum AnswerCardModel {
    /// The newest agent message that carries an `answer`, with the question it answers: the note of the reply whose
    /// id is `answersReplyId`. `question` is nil when that reply is not in the detail (or has no note).
    static func latest(in detail: CaseDetail) -> (question: String?, answer: String)? {
        let answered = detail.messages.enumerated()
            .filter { $0.element.role == .agent && !($0.element.answer ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .max { lhs, rhs in
                let l = KnockDateFormat.date(from: lhs.element.createdAt) ?? .distantPast
                let r = KnockDateFormat.date(from: rhs.element.createdAt) ?? .distantPast
                return l == r ? lhs.offset < rhs.offset : l < r
            }?.element
        guard let message = answered, let answer = message.answer else { return nil }
        return (question(for: message, in: detail.replies), answer)
    }

    /// The note of the reply a message answers; nil when it names none, the reply is gone or the note is empty.
    static func question(for message: Message, in replies: [Reply]) -> String? {
        guard let replyId = message.answersReplyId,
              let note = replies.first(where: { $0.id == replyId })?.message?
                .trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty else { return nil }
        return note
    }
}

/// "Answer to your question": a white card with the question on one line and the answer under it. The answer goes
/// through the safe agent-text renderer: no links, no images, no HTML.
struct AnswerCard: View {
    let question: String?
    let answer: String

    static let title = "Answer to your question"
    /// Card radius (cells W: cards 16) and the 1 px line colour; the fill is the window white.
    static let radius: CGFloat = 16

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(Self.title)
                .knockTextStyle(Theme.Typography.sidebarRow13w600)
                .foregroundColor(Theme.Colors.ink)
            if let question, !question.isEmpty {
                Text(AgentMarkdown.singleLine(question))
                    .knockTextStyle(Theme.Typography.body12_5w400)
                    .foregroundColor(Theme.Colors.ink3)
                    .lineLimit(1)
                    .truncationMode(.tail)
            }
            AgentMarkdownText(text: answer, style: Theme.Typography.body13w400)
                .padding(.top, 2)
        }
        .padding(EdgeInsets(top: 14, leading: 16, bottom: 14, trailing: 16))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.win)
        .clipShape(RoundedRectangle(cornerRadius: Self.radius))
        .overlay(RoundedRectangle(cornerRadius: Self.radius).stroke(Theme.Colors.line, lineWidth: 1))
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("answer-card")
    }
}
