import SwiftUI

/// The words of the "Stands" and "Replaced" marks (WAG-436). Pure, so the copy is unit-tested. The daemon
/// decides the state; this only says it.
enum StandingCopy {
    /// "11 Dec".
    static func day(_ iso: String?, calendar: Calendar = .current, locale: Locale = .current) -> String? {
        guard let iso, let date = KnockDateFormat.date(from: iso) else { return nil }
        let f = DateFormatter()
        f.calendar = calendar
        f.locale = locale
        f.timeZone = calendar.timeZone
        f.setLocalizedDateFormatFromTemplate("d MMM")
        return f.string(from: date)
    }

    /// The status line of the card: "Stands since 11 Dec", "Replaced on 11 Dec".
    static func status(_ standing: Standing, calendar: Calendar = .current, locale: Locale = .current) -> String {
        switch standing.state {
        case .stands:
            return day(standing.decidedAt, calendar: calendar, locale: locale).map { "Stands since \($0)" } ?? "Stands"
        case .replaced:
            return day(standing.replacedBy?.decidedAt, calendar: calendar, locale: locale).map { "Replaced on \($0)" } ?? "Replaced"
        }
    }

    /// The short mark of the project log: "Stands" or "Replaced".
    static func mark(_ state: StandingState) -> String { state == .stands ? "Stands" : "Replaced" }

    static let currentButton = "Open the current decision"
    static let historyHeading = "How it got here"
    static let thisOne = "This decision"
    static let openLink = "Open"

    static let youWrote = "You wrote"
    static let byPrefix = "By"
    static let replacedPrefix = "This replaced"
    static func replacedLine(_ title: String) -> String { "\(replacedPrefix) \(title)" }
    static func byLine(_ title: String) -> String { "\(byPrefix) \(title)" }
    /// "By Compact on 11 Dec" for the line under a replaced row.
    static func byLineShort(_ pick: String, on day: String?) -> String { day.map { "\(byPrefix) \(pick) on \($0)" } ?? "\(byPrefix) \(pick)" }

    /// "1 earlier decision" / "3 earlier decisions".
    static func earlierCount(_ n: Int) -> String { n == 1 ? "1 earlier decision" : "\(n) earlier decisions" }
}

/// The mark card of an answered decision (WAG-436, design "Living decision"): the mark, the pick, "You wrote" with
/// the person's note, and "Open the current decision" when it was replaced. It sits under the title. A replaced
/// pick is not struck through here: the card says it is replaced.
struct StandingCard: View {
    let standing: Standing
    var onOpenCase: (String) -> Void

    private var stands: Bool { standing.state == .stands }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Circle().fill(stands ? Theme.Colors.ok : Theme.Colors.ink3.opacity(0.7)).frame(width: 8, height: 8)
                Text(StandingCopy.status(standing))
                    .font(.custom(Theme.FontFamily.sans, size: 14).weight(.semibold))
                    .foregroundColor(stands ? Theme.Colors.okText : Theme.Colors.ink2)
            }
            if let pick = standing.pick, !pick.isEmpty {
                Text(AgentMarkdown.plainText(pick))
                    .font(.custom(Theme.FontFamily.sans, size: 19).weight(.semibold))
                    .foregroundColor(stands ? Theme.Colors.ink : Theme.Colors.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                    .accessibilityIdentifier("standing-pick")
            }
            if let note = standing.note {
                VStack(alignment: .leading, spacing: 2) {
                    Text(StandingCopy.youWrote)
                        .font(.custom(Theme.FontFamily.sans, size: 12.5))
                        .foregroundColor(Theme.Colors.ink3)
                    Text(note)
                        .font(.custom(Theme.FontFamily.sans, size: 14))
                        .foregroundColor(Theme.Colors.ink)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
                .padding(.leading, 12)
                .overlay(alignment: .leading) { Rectangle().fill(Theme.Colors.honey500).frame(width: 3) }
                .accessibilityElement(children: .combine)
            }
            if let by = standing.replacedBy, !stands {
                StandingRefLine(prefix: StandingCopy.byPrefix, ref: by, struck: false, onOpen: nil)
                StandingButton(label: StandingCopy.currentButton) { onOpenCase(by.caseId) }
                    .padding(.top, 4)
            }
            if let earlier = standing.replaced {
                StandingRefLine(prefix: StandingCopy.replacedPrefix, ref: earlier, struck: true) { onOpenCase(earlier.caseId) }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(stands ? Theme.Colors.win : Theme.Colors.list)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(stands ? Theme.Colors.ok : Theme.Colors.line2, lineWidth: 1.5))
        .padding(.vertical, 6)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("standing-card")
    }
}

/// "This replaced <pick>" or "By <pick>": the pick is the main text, struck through when that decision is replaced,
/// with the question as the small line when it differs. A tap opens it when `onOpen` is set.
struct StandingRefLine: View {
    let prefix: String
    let ref: DecisionRef
    let struck: Bool
    var onOpen: (() -> Void)?

    var body: some View {
        let content = VStack(alignment: .leading, spacing: 1) {
            (Text(prefix + " ").foregroundColor(Theme.Colors.ink2)
                + Text(AgentMarkdown.plainText(ref.mainText))
                .foregroundColor(struck ? Theme.Colors.ink3 : Theme.Colors.ink)
                .strikethrough(struck, color: Theme.Colors.ink3))
                .font(.custom(Theme.FontFamily.sans, size: 13.5))
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
            if let small = ref.smallLine {
                Text(AgentMarkdown.plainText(small))
                    .font(.custom(Theme.FontFamily.sans, size: 12.5))
                    .foregroundColor(Theme.Colors.ink3)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        if let onOpen {
            Button(action: onOpen) { content.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle()) }
                .buttonStyle(.plain).pointerCursor()
        } else {
            content.frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}

/// "How it got here" (design): the chain, oldest first. The pick is the main text, struck through when replaced,
/// with the question as the small line when it differs. It comes after the pick and what supports it.
struct StandingHistoryView: View {
    let standing: Standing
    let caseId: String
    var itemId: String?
    var onOpenCase: (String) -> Void

    var body: some View {
        if standing.history.count >= 2 {
            VStack(alignment: .leading, spacing: 8) {
                Text(StandingCopy.historyHeading)
                    .font(.custom(Theme.FontFamily.sans, size: 15).weight(.semibold))
                    .foregroundColor(Theme.Colors.ink)
                    .padding(.top, 14)
                VStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(standing.history.enumerated()), id: \.element.id) { index, ref in
                        historyRow(ref, isCurrent: index == standing.history.count - 1, isLast: index == standing.history.count - 1)
                    }
                }
            }
            .padding(.bottom, 16)
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("standing-history")
        }
    }

    private func historyRow(_ ref: DecisionRef, isCurrent: Bool, isLast: Bool) -> some View {
        let isThis = ref.caseId == caseId && ref.itemId == itemId
        return HStack(alignment: .top, spacing: 10) {
            Text(StandingCopy.day(ref.decidedAt) ?? "")
                .font(.custom(Theme.FontFamily.sans, size: 12.5))
                .foregroundColor(Theme.Colors.ink3)
                .frame(width: 48, alignment: .leading)
                .padding(.top, 1)
            VStack(spacing: 0) {
                Circle().fill(isCurrent ? Theme.Colors.ok : Theme.Colors.line2).frame(width: 10, height: 10).padding(.top, 4)
                if !isLast { Rectangle().fill(Theme.Colors.line).frame(width: 2).frame(maxHeight: .infinity) }
            }
            .frame(width: 10)
            VStack(alignment: .leading, spacing: 2) {
                Text(AgentMarkdown.plainText(ref.mainText))
                    .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(isCurrent ? .semibold : .regular))
                    .foregroundColor(isCurrent ? Theme.Colors.ink : Theme.Colors.ink3)
                    .strikethrough(!isCurrent, color: Theme.Colors.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                if let small = ref.smallLine {
                    Text(AgentMarkdown.plainText(small))
                        .font(.custom(Theme.FontFamily.sans, size: 12.5))
                        .foregroundColor(Theme.Colors.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if isThis {
                    Text(StandingCopy.thisOne).font(.custom(Theme.FontFamily.sans, size: 12.5)).foregroundColor(Theme.Colors.ink3)
                } else {
                    StandingLink(label: StandingCopy.openLink) { onOpenCase(ref.caseId) }
                }
            }
            .padding(.bottom, isLast ? 0 : 12)
            Spacer(minLength: 0)
        }
    }
}

/// The mark on one answered row of an ask with several decisions (WAG-436): Stands is quiet, Replaced is clear
/// with its link to the decision that replaced it.
struct StandingRowMark: View {
    let standing: Standing
    var onOpenCase: (String) -> Void

    var body: some View {
        if standing.state == .replaced, let by = standing.replacedBy {
            HStack(spacing: 8) {
                Text(StandingCopy.mark(.replaced))
                    .font(.custom(Theme.FontFamily.sans, size: 12.5).weight(.semibold))
                    .foregroundColor(Theme.Colors.ink2)
                    .padding(.horizontal, 9).frame(height: 22)
                    .background(Capsule().fill(Theme.Colors.side))
                Text(StandingCopy.byLineShort(by.mainText, on: StandingCopy.day(by.decidedAt)))
                    .font(.custom(Theme.FontFamily.sans, size: 12.5))
                    .foregroundColor(Theme.Colors.ink3)
                    .lineLimit(1)
                StandingLink(label: StandingCopy.openLink) { onOpenCase(by.caseId) }
                Spacer(minLength: 0)
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("standing-row-replaced")
        }
    }
}

/// The quiet "Stands" word in the status area of an answered row.
struct StandingRowStands: View {
    var body: some View {
        HStack(spacing: 5) {
            Circle().fill(Theme.Colors.ok).frame(width: 6, height: 6)
            Text(StandingCopy.mark(.stands))
                .font(.custom(Theme.FontFamily.sans, size: 12.5))
                .foregroundColor(Theme.Colors.ink3)
        }
        .accessibilityLabel("Stands")
    }
}

struct StandingLink: View {
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.custom(Theme.FontFamily.sans, size: 13).weight(.medium))
                .foregroundColor(Theme.Colors.ds)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain).pointerCursor()
    }
}

private struct StandingButton: View {
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Text(label)
                .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(.semibold))
                .foregroundColor(Theme.Colors.onFill)
                .padding(.horizontal, 16).padding(.vertical, 9)
                .background(Theme.Colors.ink)
                .clipShape(RoundedRectangle(cornerRadius: 10))
        }
        .buttonStyle(.plain).pointerCursor()
    }
}
