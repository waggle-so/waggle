import SwiftUI

/// A case that closed with no reply (docs/protocol-mvp.md "Chat decides, Waggle follows"): the human decided in the
/// chat and the agent told Waggle, or a newer ask from the same session took its place. Pure words and rules here,
/// so the view models are unit-tested without a window.
enum ClosedCaseDisplay {
    static let decidedTitle = "Decided in the chat"
    static let nextLabel = "What the agent does now"
    static let firstOptionsTitle = "The first options"
    static let notUsed = "Not used"
    static let gotIt = "Got it"
    static let notWhatISaid = "That is not what I said"
    static let send = "Send"
    static let notePlaceholder = "What did you mean? The agent reads this next."
    static let overtakenLine = "A newer ask from this session took its place"
    static let openNewerAsk = "Open the newer ask"
    static let decidedPill = "Decided in chat"
    static let overtakenPill = "Overtaken"

    /// The note field starts at one line and grows to four, then scrolls.
    static let noteLines = 1...4

    enum Pill: Equatable {
        case decidedInChat
        case overtaken

        var text: String {
            switch self {
            case .decidedInChat: ClosedCaseDisplay.decidedPill
            case .overtaken: ClosedCaseDisplay.overtakenPill
            }
        }
    }

    /// The pill the sidebar row carries, or nil for a case that did not close this way.
    static func pill(for item: Case) -> Pill? {
        switch item.closedReason {
        case .decidedInChat: .decidedInChat
        case .overtaken: .overtaken
        case nil: nil
        }
    }

    /// An overtaken row is greyed: mute text.
    static func isGreyed(_ item: Case) -> Bool { item.closedReason == .overtaken }

    /// The human's words in quotes. Empty words give nil.
    static func quote(_ said: String?) -> String? {
        let text = (said ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : "\u{201C}\(text)\u{201D}"
    }

    /// "What the agent does now" shows only when `chat_next` is set.
    static func next(for item: Case) -> String? {
        let text = (item.chatNext ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    /// "10:47", in the person's time zone. Nil when the daemon sent no time.
    static func timeLabel(for item: Case, timeZone: TimeZone = .current) -> String? {
        guard let date = item.chatClosedAtDate else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    /// The note sent with "That is not what I said": trimmed, nil when empty (the note is optional).
    static func note(from draft: String) -> String? {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        return text.isEmpty ? nil : text
    }

    /// The old options, each marked "Not used". Their titles stay readable.
    static func firstOptionTitles(for item: Case) -> [String] {
        item.options.map(\.label)
    }

    /// Whether "Open the newer ask" has a target.
    static func canOpenNewer(_ item: Case) -> Bool { item.overtakenByCaseId != nil }
}

/// The small pill of a sidebar row: "Decided in chat" (green) or "Overtaken" (grey).
struct ClosedCasePill: View {
    let pill: ClosedCaseDisplay.Pill

    var body: some View {
        Text(pill.text)
            .font(.custom(Theme.FontFamily.sans, size: 10.5).weight(.semibold))
            .foregroundColor(pill == .decidedInChat ? Theme.Colors.ok : Theme.Colors.ink3)
            .padding(.horizontal, 7)
            .padding(.vertical, 2)
            .background(Capsule().fill(pill == .decidedInChat ? Theme.Colors.okSoft : Theme.Colors.side))
            .fixedSize()
    }
}

/// The pane of a closed case: the decided card, or the quiet overtaken card.
struct ClosedCasePane: View {
    @ObservedObject var model: AppModel
    let item: Case

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(item.title)
                    .font(.custom(Theme.FontFamily.sans, size: 22).weight(.semibold))
                    .foregroundColor(Theme.Colors.ink)
                    .fixedSize(horizontal: false, vertical: true)
                switch item.closedReason {
                case .decidedInChat:
                    ChatDecidedCard(
                        item: item,
                        onGotIt: { Task { await model.dismiss(caseId: item.id) } },
                        onSendNote: { note in Task { await model.reopenChatDecision(caseId: item.id, note: note) } })
                case .overtaken:
                    OvertakenCard(item: item, onOpenNewer: { Task { await model.openNewerAsk(of: item) } })
                case nil:
                    EmptyView()
                }
            }
            .padding(EdgeInsets(top: 28, leading: 32, bottom: 28, trailing: 32))
            .frame(maxWidth: 640, alignment: .leading)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .background(Theme.Colors.win)
    }
}

/// "Decided in the chat": white card, soft green header strip, the human's words, what the agent does now, the first
/// options folded, and two buttons.
struct ChatDecidedCard: View {
    let item: Case
    let onGotIt: () -> Void
    let onSendNote: (String?) -> Void

    @State private var optionsOpen = false
    @State private var noteOpen = false
    @State private var draft = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            VStack(alignment: .leading, spacing: 14) {
                if let words = ClosedCaseDisplay.quote(item.chatSaid) {
                    Text(words)
                        .font(.custom(Theme.FontFamily.sans, size: 15))
                        .lineSpacing(15 * 0.5)
                        .foregroundColor(Theme.Colors.ink)
                        .textSelection(.enabled)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let next = ClosedCaseDisplay.next(for: item) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text(ClosedCaseDisplay.nextLabel.uppercased())
                            .font(.custom(Theme.FontFamily.mono, size: 11))
                            .foregroundColor(Theme.Colors.ink3)
                        Text(next)
                            .font(.custom(Theme.FontFamily.sans, size: 13.5))
                            .lineSpacing(13.5 * 0.5)
                            .foregroundColor(Theme.Colors.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                firstOptions
                buttons
                if noteOpen { noteField }
            }
            .padding(16)
        }
        .background(RoundedRectangle(cornerRadius: 16).fill(Color.white))
        .clipShape(RoundedRectangle(cornerRadius: 16))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.Colors.ok.opacity(0.35), lineWidth: 1))
    }

    private var header: some View {
        HStack {
            Text(ClosedCaseDisplay.decidedTitle)
                .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.semibold))
                .foregroundColor(Theme.Colors.ink)
            Spacer(minLength: 8)
            if let time = ClosedCaseDisplay.timeLabel(for: item) {
                Text(time)
                    .font(.custom(Theme.FontFamily.sans, size: 13.5))
                    .foregroundColor(Theme.Colors.ink3)
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.Colors.okSoft)
    }

    @ViewBuilder private var firstOptions: some View {
        if !item.options.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Button { optionsOpen.toggle() } label: {
                    HStack(spacing: 6) {
                        Image(systemName: optionsOpen ? "chevron.down" : "chevron.right")
                            .font(.system(size: 10, weight: .semibold))
                        Text(ClosedCaseDisplay.firstOptionsTitle)
                            .font(.custom(Theme.FontFamily.sans, size: 13.5))
                    }
                    .foregroundColor(Theme.Colors.ink3)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerCursor()
                .accessibilityValue(optionsOpen ? "open" : "folded")
                if optionsOpen {
                    ForEach(item.options, id: \.id) { option in
                        HStack(alignment: .firstTextBaseline, spacing: 8) {
                            Text(option.label)
                                .font(.custom(Theme.FontFamily.sans, size: 13.5))
                                .strikethrough(true, color: Theme.Colors.ink3)
                                .foregroundColor(Theme.Colors.ink3)
                                .fixedSize(horizontal: false, vertical: true)
                            Text(ClosedCaseDisplay.notUsed)
                                .font(.custom(Theme.FontFamily.sans, size: 10.5).weight(.medium))
                                .foregroundColor(Theme.Colors.ink3)
                                .padding(.horizontal, 7)
                                .padding(.vertical, 2)
                                .background(Capsule().fill(Theme.Colors.side))
                                .fixedSize()
                        }
                    }
                }
            }
        }
    }

    private var buttons: some View {
        HStack(spacing: 8) {
            Button(action: onGotIt) {
                Text(ClosedCaseDisplay.gotIt)
                    .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 16)
                    .frame(height: 36)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Theme.Colors.ink))
                    .contentShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .pointerCursor()
            Button { noteOpen.toggle() } label: {
                Text(ClosedCaseDisplay.notWhatISaid)
                    .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.medium))
                    .foregroundColor(Theme.Colors.ink)
                    .padding(.horizontal, 16)
                    .frame(height: 36)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Color.white))
                    .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.Colors.line, lineWidth: 1))
                    .contentShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .pointerCursor()
        }
    }

    private var noteField: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(ClosedCaseDisplay.notePlaceholder, text: $draft, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(ClosedCaseDisplay.noteLines)
                .font(.custom(Theme.FontFamily.sans, size: 13.5))
                .foregroundColor(Theme.Colors.ink)
                .padding(10)
                .background(RoundedRectangle(cornerRadius: 12).fill(Color.white))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(Theme.Colors.line, lineWidth: 1))
            Button { onSendNote(ClosedCaseDisplay.note(from: draft)) } label: {
                Text(ClosedCaseDisplay.send)
                    .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, 16)
                    .frame(height: 32)
                    .background(RoundedRectangle(cornerRadius: 12).fill(Theme.Colors.ink))
                    .contentShape(RoundedRectangle(cornerRadius: 12))
            }
            .buttonStyle(.plain)
            .pointerCursor()
        }
    }
}

/// The quiet card of an overtaken case: a newer ask took its place, with a link to it.
struct OvertakenCard: View {
    let item: Case
    let onOpenNewer: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(ClosedCaseDisplay.overtakenLine)
                .font(.custom(Theme.FontFamily.sans, size: 13.5))
                .foregroundColor(Theme.Colors.ink2)
            if ClosedCaseDisplay.canOpenNewer(item) {
                Button(action: onOpenNewer) {
                    Text(ClosedCaseDisplay.openNewerAsk)
                        .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.medium))
                        .foregroundColor(Theme.Colors.link)
                        .underline()
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .pointerCursor()
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16).fill(Theme.Colors.side))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(Theme.Colors.line, lineWidth: 1))
    }
}
