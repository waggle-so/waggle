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

    /// "HH:MM" of any date, in the given zone.
    static func clock(_ date: Date?, timeZone: TimeZone = .current) -> String? {
        guard let date else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = timeZone
        formatter.dateFormat = "HH:mm"
        return formatter.string(from: date)
    }

    /// "Decided in the chat · Claude Code · 10:47". Parts that are unknown drop out.
    static func decidedHeader(for item: Case, timeZone: TimeZone = .current) -> String {
        [decidedTitle, item.runtimeLabel, timeLabel(for: item, timeZone: timeZone)]
            .compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }

    /// The overtaken body line. Without the newer ask's time it leaves the time out.
    static func overtakenBody(newerAskedAt: Date?, timeZone: TimeZone = .current) -> String {
        let when = clock(newerAskedAt, timeZone: timeZone).map { " at \($0)" } ?? ""
        return "The agent asked again\(when), so this ask no longer needs you. Nothing was picked here."
    }

    /// "NEWER ASK · 10:48", or "NEWER ASK" when the time is unknown.
    static func newerKicker(newerAskedAt: Date?, timeZone: TimeZone = .current) -> String {
        ["NEWER ASK", clock(newerAskedAt, timeZone: timeZone)].compactMap { $0 }.joined(separator: " · ")
    }

    /// The lines of `chat_next`: split on newlines, empty lines dropped.
    static func nextLines(for item: Case) -> [String] {
        (item.chatNext ?? "").split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }
    }

    /// The time a closed case closed: the chat decision, else its last update (an overtaken case).
    static func closedAt(_ item: Case) -> Date? {
        item.chatClosedAtDate ?? KnockDateFormat.date(from: item.updatedAt)
    }

    /// The page header line of a closed case: "Arrived 10:41 · decided 10:47" or "· closed 10:48". It has no
    /// "waiting" part, so the toolbar shows no Waiting pill.
    static func headerMeta(for item: Case, now: Date, timeZone: TimeZone = .current) -> String {
        let arrived = "Arrived \(KnockDateFormat.dateTime(from: item.createdAtDate ?? now, now: now))"
        let verb = item.closedReason == .decidedInChat ? "decided" : "closed"
        guard let time = clock(closedAt(item), timeZone: timeZone) else { return arrived }
        return "\(arrived) · \(verb) \(time)"
    }

    /// An option as two lines: the agent's short title, then the full text. With no title, the text is the title.
    static func optionRow(_ option: Option) -> (title: String, detail: String?) {
        let title = (option.title ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if title.isEmpty || title == option.label { return (option.label, nil) }
        return (title, option.label)
    }

    /// The newer ask box shows only when the app knows the newer case.
    static func showsNewerBox(_ newer: Case?) -> Bool { newer != nil }

    /// The first options block shows when the case had options.
    static func showsFirstOptions(_ item: Case) -> Bool { !item.options.isEmpty }
}

enum ClosedPalette {
    static let green = Color(hex: 0x18A058)
    static let greenText = Color(hex: 0x0F7A42)
    static let honey = Color(hex: 0xF2B01E)
    static let greyBox = Color(hex: 0xFAFAFA)
    static let boxLine = Color(hex: 0xE6E6E6)
    static let buttonLine = Color(hex: 0xD8D8D8)
    static let pillFill = Color(hex: 0xF3F3F3)
    static let optionText = Color(hex: 0x9A9A9A)
    static let blueFill = Color(hex: 0xF2F5FE)
    static let blueLine = Color(hex: 0xC9D5FB)
    static let blue = Color(hex: 0x2B59F0)
    static let blueText = Color(hex: 0x1F43C0)
    static let blueBoxLine = Color(hex: 0xDCE3FA)
    static let dotGrey = Color(hex: 0xBDBDBD)
}

/// The sidebar pill: "Decided in chat" (green) or "Overtaken" (grey, with a hairline so it shows on the sidebar).
struct ClosedCasePill: View {
    let pill: ClosedCaseDisplay.Pill

    var body: some View {
        let decided = pill == .decidedInChat
        Text(pill.text)
            .font(.custom(Theme.FontFamily.sans, size: 11.5).weight(.medium))
            .foregroundColor(decided ? ClosedPalette.greenText : Theme.Colors.ink3)
            .padding(.horizontal, 9)
            .padding(.vertical, 3)
            .background(Capsule().fill(decided ? Theme.Colors.okSoft : ClosedPalette.pillFill))
            .overlay { if !decided { Capsule().stroke(ClosedPalette.boxLine, lineWidth: 1) } }
            .fixedSize()
    }
}

private struct ClosedButton: View {
    let title: String
    let primary: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .font(.custom(Theme.FontFamily.sans, size: 13).weight(.medium))
                .foregroundColor(primary ? .white : Theme.Colors.ink)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .background(RoundedRectangle(cornerRadius: 10).fill(primary ? Theme.Colors.ink : Color.white))
                .overlay { if !primary { RoundedRectangle(cornerRadius: 10).stroke(ClosedPalette.buttonLine, lineWidth: 1) } }
                .contentShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain)
        .pointerCursor()
    }
}

/// The closed part of the case pane: the card where the options and the answer box sit for an open case, then the
/// first options, greyed. The case pane keeps its own top (breadcrumb, kicker, title) and artifacts.
struct ClosedCaseSection: View {
    let item: Case
    /// The newer ask of an overtaken case, when the app has it listed.
    let newer: Case?
    let onGotIt: () -> Void
    let onSendNote: (String?) -> Void
    let onOpenNewer: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            switch item.closedReason {
            case .decidedInChat:
                ChatDecidedCard(item: item, onGotIt: onGotIt, onSendNote: onSendNote)
            case .overtaken:
                OvertakenCard(item: item, newer: newer, onOpenNewer: onOpenNewer, onGotIt: onGotIt)
            case nil:
                EmptyView()
            }
            if ClosedCaseDisplay.showsFirstOptions(item) { FirstOptionsBlock(options: item.options) }
        }
    }
}

/// "Decided in the chat": green card, the human's words, what the agent does now, two buttons, the note field.
struct ChatDecidedCard: View {
    let item: Case
    let onGotIt: () -> Void
    let onSendNote: (String?) -> Void

    @State private var noteOpen = false
    @State private var draft = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                Circle().fill(ClosedPalette.green).frame(width: 8, height: 8)
                Text(ClosedCaseDisplay.decidedHeader(for: item))
                    .font(.custom(Theme.FontFamily.sans, size: 13).weight(.semibold))
                    .foregroundColor(ClosedPalette.greenText)
            }
            if let words = ClosedCaseDisplay.quote(item.chatSaid) {
                HStack(alignment: .top, spacing: 12) {
                    RoundedRectangle(cornerRadius: 2).fill(ClosedPalette.honey).frame(width: 3)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("You wrote")
                            .font(.custom(Theme.FontFamily.sans, size: 12))
                            .foregroundColor(Theme.Colors.ink3)
                        Text(words)
                            .font(.custom(Theme.FontFamily.sans, size: 15).weight(.medium))
                            .lineSpacing(15 * 0.45 - 2)
                            .foregroundColor(Theme.Colors.ink)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
            }
            let lines = ClosedCaseDisplay.nextLines(for: item)
            if !lines.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    Text(ClosedCaseDisplay.nextLabel)
                        .font(.custom(Theme.FontFamily.sans, size: 12))
                        .foregroundColor(Theme.Colors.ink3)
                    ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                        Text(line)
                            .font(.custom(Theme.FontFamily.sans, size: 13.5))
                            .foregroundColor(Theme.Colors.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14))
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12).fill(ClosedPalette.greyBox))
            }
            HStack(spacing: 8) {
                ClosedButton(title: ClosedCaseDisplay.gotIt, primary: true, action: onGotIt)
                ClosedButton(title: ClosedCaseDisplay.notWhatISaid, primary: false) { noteOpen.toggle() }
            }
            if noteOpen { noteField }
        }
        .padding(EdgeInsets(top: 16, leading: 18, bottom: 16, trailing: 18))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16).fill(Color.white))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(ClosedPalette.green, lineWidth: 1.5))
    }

    private var noteField: some View {
        VStack(alignment: .leading, spacing: 8) {
            TextField(ClosedCaseDisplay.notePlaceholder, text: $draft, axis: .vertical)
                .textFieldStyle(.plain)
                .lineLimit(ClosedCaseDisplay.noteLines)
                .font(.custom(Theme.FontFamily.sans, size: 13.5))
                .foregroundColor(Theme.Colors.ink)
                .padding(10)
                .background(RoundedRectangle(cornerRadius: 10).fill(Color.white))
                .overlay(RoundedRectangle(cornerRadius: 10).stroke(ClosedPalette.buttonLine, lineWidth: 1))
            ClosedButton(title: ClosedCaseDisplay.send, primary: true) { onSendNote(ClosedCaseDisplay.note(from: draft)) }
        }
    }
}

/// "A newer ask from this session took its place": blue card, the newer ask, two buttons.
struct OvertakenCard: View {
    let item: Case
    let newer: Case?
    let onOpenNewer: () -> Void
    let onGotIt: () -> Void

    var body: some View {
        let newerAt = newer?.createdAtDate
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 8) {
                Circle().fill(ClosedPalette.blue).frame(width: 8, height: 8)
                Text(ClosedCaseDisplay.overtakenLine)
                    .font(.custom(Theme.FontFamily.sans, size: 14).weight(.semibold))
                    .foregroundColor(ClosedPalette.blueText)
            }
            Text(ClosedCaseDisplay.overtakenBody(newerAskedAt: newerAt))
                .font(.custom(Theme.FontFamily.sans, size: 13.5))
                .foregroundColor(Theme.Colors.ink2)
                .fixedSize(horizontal: false, vertical: true)
            if let newer, ClosedCaseDisplay.showsNewerBox(newer) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(ClosedCaseDisplay.newerKicker(newerAskedAt: newerAt))
                        .font(.custom(Theme.FontFamily.mono, size: 11))
                        .tracking(0.6)
                        .foregroundColor(Theme.Colors.ink3)
                    Text(newer.title)
                        .font(.custom(Theme.FontFamily.sans, size: 14.5).weight(.semibold))
                        .foregroundColor(Theme.Colors.ink)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14))
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 12).fill(Color.white))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(ClosedPalette.blueBoxLine, lineWidth: 1))
            }
            HStack(spacing: 8) {
                if ClosedCaseDisplay.canOpenNewer(item) {
                    ClosedButton(title: ClosedCaseDisplay.openNewerAsk, primary: true, action: onOpenNewer)
                }
                ClosedButton(title: ClosedCaseDisplay.gotIt, primary: !ClosedCaseDisplay.canOpenNewer(item), action: onGotIt)
            }
        }
        .padding(EdgeInsets(top: 16, leading: 18, bottom: 16, trailing: 18))
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(RoundedRectangle(cornerRadius: 16).fill(ClosedPalette.blueFill))
        .overlay(RoundedRectangle(cornerRadius: 16).stroke(ClosedPalette.blueLine, lineWidth: 1))
    }
}

/// The options the agent asked, greyed and always visible. Not clickable, no strike-through.
struct FirstOptionsBlock: View {
    let options: [Option]

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Text(ClosedCaseDisplay.firstOptionsTitle)
                    .font(.custom(Theme.FontFamily.sans, size: 12.5).weight(.medium))
                    .foregroundColor(Theme.Colors.ink3)
                Text(ClosedCaseDisplay.notUsed)
                    .font(.custom(Theme.FontFamily.sans, size: 11.5).weight(.medium))
                    .foregroundColor(Theme.Colors.ink3)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 3)
                    .background(Capsule().fill(ClosedPalette.pillFill))
                    .fixedSize()
            }
            ForEach(options, id: \.id) { option in
                VStack(alignment: .leading, spacing: 4) {
                    let row = ClosedCaseDisplay.optionRow(option)
                    Text(row.title)
                        .font(.custom(Theme.FontFamily.sans, size: 14).weight(.semibold))
                        .foregroundColor(Theme.Colors.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                    if let detail = row.detail {
                        Text(detail)
                            .font(.custom(Theme.FontFamily.sans, size: 13))
                            .foregroundColor(ClosedPalette.optionText)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .padding(EdgeInsets(top: 12, leading: 14, bottom: 12, trailing: 14))
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(RoundedRectangle(cornerRadius: 14).fill(ClosedPalette.greyBox))
                .overlay(RoundedRectangle(cornerRadius: 14).stroke(ClosedPalette.boxLine, lineWidth: 1))
            }
        }
        .padding(.top, 4)
        .accessibilityElement(children: .contain)
    }
}
