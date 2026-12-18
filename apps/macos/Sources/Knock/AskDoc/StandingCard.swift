import SwiftUI

/// The words of the "Stands" and "Replaced" marks (WAG-436). Pure, so the copy is unit-tested. The daemon
/// decides the state; this only says it.
enum StandingCopy {
    /// "11 Dec".
    static func day(_ iso: String?, calendar: Calendar = .current) -> String? {
        guard let iso, let date = KnockDateFormat.date(from: iso) else { return nil }
        let f = DateFormatter()
        f.calendar = calendar
        f.timeZone = calendar.timeZone
        f.setLocalizedDateFormatFromTemplate("d MMM")
        return f.string(from: date)
    }

    /// The status line of the card: "Stands since 11 Dec", "Replaced on 11 Dec".
    static func status(_ standing: Standing, calendar: Calendar = .current) -> String {
        switch standing.state {
        case .stands:
            return day(standing.decidedAt, calendar: calendar).map { "Stands since \($0)" } ?? "Stands"
        case .replaced:
            return day(standing.replacedBy?.decidedAt, calendar: calendar).map { "Replaced on \($0)" } ?? "Replaced"
        }
    }

    /// The short mark of the project log: "Stands" or "Replaced".
    static func mark(_ state: StandingState) -> String { state == .stands ? "Stands" : "Replaced" }

    static let currentButton = "Open the current decision"
    static let historyHeading = "How it got here"
    static let thisOne = "This decision"
    static let openLink = "Open"

    static func replacedLine(_ title: String) -> String { "This replaced \(title)" }
    static func byLine(_ title: String) -> String { "By \(title)" }

    /// "1 earlier decision" / "3 earlier decisions".
    static func earlierCount(_ n: Int) -> String { n == 1 ? "1 earlier decision" : "\(n) earlier decisions" }
}

/// The mark on an answered decision (WAG-436, design "Living decision"): Stands or Replaced, the link to the
/// current decision or to the one this replaced, and "How it got here" when the chain holds two or more.
struct StandingCard: View {
    let standing: Standing
    let caseId: String
    var onOpenCase: (String) -> Void

    private var stands: Bool { standing.state == .stands }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            card
            if standing.history.count >= 2 { history }
        }
        .padding(.bottom, 16)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("standing-card")
    }

    private var card: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Circle().fill(stands ? Theme.Colors.ok : Theme.Colors.ink3.opacity(0.7)).frame(width: 8, height: 8)
                Text(StandingCopy.status(standing))
                    .font(.custom(Theme.FontFamily.sans, size: 14).weight(.semibold))
                    .foregroundColor(stands ? Theme.Colors.okText : Theme.Colors.ink2)
            }
            if let by = standing.replacedBy, !stands {
                Text(StandingCopy.byLine(by.title))
                    .font(.custom(Theme.FontFamily.sans, size: 13.5))
                    .foregroundColor(Theme.Colors.ink2)
                    .fixedSize(horizontal: false, vertical: true)
                StandingButton(label: StandingCopy.currentButton) { onOpenCase(by.caseId) }
                    .padding(.top, 4)
            }
            if let earlier = standing.replaced {
                StandingLink(label: StandingCopy.replacedLine(earlier.title)) { onOpenCase(earlier.caseId) }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(stands ? Theme.Colors.win : Theme.Colors.list)
        .clipShape(RoundedRectangle(cornerRadius: 14))
        .overlay(RoundedRectangle(cornerRadius: 14).stroke(stands ? Theme.Colors.ok : Theme.Colors.line2, lineWidth: 1.5))
    }

    private var history: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(StandingCopy.historyHeading)
                .font(.custom(Theme.FontFamily.sans, size: 13).weight(.semibold))
                .foregroundColor(Theme.Colors.ink)
                .padding(.top, 14)
            VStack(alignment: .leading, spacing: 0) {
                ForEach(Array(standing.history.enumerated()), id: \.element.caseId) { index, ref in
                    historyRow(ref, isCurrent: index == standing.history.count - 1, isLast: index == standing.history.count - 1)
                }
            }
        }
    }

    private func historyRow(_ ref: DecisionRef, isCurrent: Bool, isLast: Bool) -> some View {
        let isThis = ref.caseId == caseId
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
                Text(ref.title)
                    .font(.custom(Theme.FontFamily.sans, size: 13.5).weight(isCurrent ? .semibold : .regular))
                    .foregroundColor(isCurrent ? Theme.Colors.ink : Theme.Colors.ink3)
                    .strikethrough(!isCurrent, color: Theme.Colors.ink3)
                    .fixedSize(horizontal: false, vertical: true)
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

private struct StandingLink: View {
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
